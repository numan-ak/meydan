import { think, type Job } from "../../core/ai";
import { h, hiDpi, segmented } from "../../core/dom";
import { L, fmt } from "../../core/i18n";
import { partyPanel, type SeatInfo } from "../../core/party";
import type { Host } from "../../core/shell";
import { sfx } from "../../core/sfx";
import { bump, load, record, save } from "../../core/store";
import { isTouch } from "../../core/touch";
import { bars, spark, stats } from "../../core/viz";
import { newSeed, seeded } from "../bomber/kit/rng";
import { sideways } from "../bomber/kit/sideways";
import { endCard, ICON } from "../chess/kit";
import { ACTIONS, A, Agent, BODY, Eyes, NX, NY, epsilon, heat, newBrain, target, toWorld, unpackQ, view, type Body, type Brain } from "./brain";
import { CURVE, STAGES } from "./brains";
import { DT, GOAL, H, HUMAN_SPEED, PAD_R, PUCK_R, W, WIN_SCORE, clampPad, movePad, newWorld, placePuck, serve, step, type Events, type Vec, type World } from "./engine";
import { readInput, readSnap, snapshot, type Snap } from "./net";
import "./hokey.css";

type Mode = "ai" | "duo";
type Level = "zero" | "s1" | "s2" | "s3";
type Phase = "play" | "goal" | "over";
type Role = "solo" | "host" | "guest" | "watch";

const M = 16;                          // rail width around the playing surface
const SIDE_COL = ["#22e4ff", "#ff3fd8"]; // bottom player, top player
const SEVEN = 7 * 120;                 // a puck may stay in one half this many steps
const GOAL_PAUSE = 1.15;               // seconds
const LEVELS: Level[] = ["zero", "s1", "s2", "s3"];
const MOVE_NAMES = (): string[] => [
  L("Sol direk", "Left post"), L("Kale ağzı", "Goal mouth"), L("Sağ direk", "Right post"), L("Sol kanat", "Left wing"), L("Sağ kanat", "Right wing"),
  L("Önünü kes", "Block"), L("Düz şut", "Straight shot"), L("Soldan bant", "Left bank"), L("Sağdan bant", "Right bank"), L("Üstüne git", "Rush"),
];
const MOVE_SHORT = (): string[] => [L("sol direk", "L post"), L("kale", "goal"), L("sağ direk", "R post"), L("sol kanat", "L wing"), L("sağ kanat", "R wing"), L("kes", "block"), L("şut", "shot"), L("sol bant", "L bank"), L("sağ bant", "R bank"), L("hücum", "rush")];

/** The AI plays from the far end: its left is the viewer's right, so its moves are named as you see them. */
const MIRROR = [2, 1, 0, 4, 3, 5, 6, 8, 7, 9];

// ---------- brain storage ----------
const b64 = (u: Uint8Array): string => { let s = ""; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(s); };
const unb64 = (s: string): Uint8Array => { const r = atob(s), u = new Uint8Array(r.length); for (let i = 0; i < r.length; i++) u[i] = r.charCodeAt(i); return u; };
interface SavedBrain { q: string; n: string; e: number; curve: number[] }
function loadOwn(): { brain: Brain; curve: number[] } {
  const s = load<SavedBrain | null>("hokey.brain", null);
  const fresh = newBrain();
  if (!s) return { brain: fresh, curve: [] };
  try {
    const q = new Float32Array(unb64(s.q).buffer), n = new Uint16Array(unb64(s.n).buffer);
    if (q.length !== fresh.q.length || n.length !== fresh.n.length) return { brain: fresh, curve: [] };
    return { brain: { q, n, episodes: s.e }, curve: Array.isArray(s.curve) ? s.curve.slice(-120) : [] };
  } catch { return { brain: fresh, curve: [] }; }
}
function saveOwn(b: Brain, curve: number[]): void {
  save("hokey.brain", { q: b64(new Uint8Array(b.q.buffer.slice(0))), n: b64(new Uint8Array(b.n.buffer.slice(0))), e: b.episodes, curve: curve.slice(-120) } satisfies SavedBrain);
}
function stageBrain(i: number): Brain {
  const st = STAGES[Math.min(i, STAGES.length - 1)];
  const n = new Uint16Array(newBrain().n.length).fill(st.episodes > 1000 ? 60 : 4);
  return { q: unpackQ(st.q), n, episodes: st.episodes };
}

interface Spark { x: number; y: number; vx: number; vy: number; life: number; max: number; col: string }

export function mount(host: Host): void {
  // the hub opens same-device play with ?mod=iki; deal with it before the party module looks at the link
  let mode: Mode = load<Mode>("hokey.mode", "ai");
  if (/[?&]mod=iki\b/.test(location.hash)) { mode = "duo"; history.replaceState(null, "", "#/hokey"); }
  let level: Level = load<Level>("hokey.level", "zero");
  if (!LEVELS.includes(level)) level = "zero";
  let selfTrain = load<boolean>("hokey.train", true);
  let showAI = load<boolean>("hokey.aiview", true);

  let w: World = newWorld();
  let phase: Phase = "play", phaseT = 0, lastScorer = -1;
  let role: Role = "solo";
  let guestOn = false;                  // host: is a guest in seat 1 connected?
  let acc = 0, halfSteps = 0, half = 0;
  let sparks: Spark[] = [], shake = 0, flash = 0, flashSide = -1, banner = "", bannerT = 0;
  const trail: Vec[] = [];
  const targets: [Vec, Vec] = [{ x: W / 2, y: H - 60 }, { x: W / 2, y: 60 }];

  // ---------- the AI ----------
  let own = loadOwn();
  let brain: Brain = own.brain;
  let examCurve: number[] = own.curve;  // smoothed share of exam points won, per worker chunk
  let vsYou: number[] = [];             // 1 if the AI won the point against you, 0 if you did
  let aiBody: Body = BODY;
  const rand = seeded(newSeed());
  let agent = new Agent(brain, 1, true, () => 0, rand);
  let eyes = new Eyes(BODY.delay);
  let aiAct = A.GOAL as number, aiErr = 0, learnedPoints = 0, explored = false;
  let job: Job<any> | null = null, trainTimer = 0, rate = 0;

  function setupAI() {
    if (level === "zero") { own = loadOwn(); brain = own.brain; examCurve = own.curve; }
    else brain = stageBrain(LEVELS.indexOf(level) - 1);
    aiBody = level === "s3" ? { ...BODY, err: 300 } : BODY;
    const learn = level === "zero";
    agent = new Agent(brain, 1, learn, () => (learn ? epsilon(brain.episodes) : level === "s1" ? 0.12 : 0.03), rand);
    eyes = new Eyes(aiBody.delay);
    eyes.reset(w.puck);
    stopTraining();
    if (learn && selfTrain) scheduleTraining(400);
  }
  const aiPlays = () => role === "solo" ? mode === "ai" : role === "host" && !guestOn;

  // Self-play in the worker: send a copy of the table, play a chunk of points there, merge the change back.
  function scheduleTraining(ms: number) { clearTimeout(trainTimer); trainTimer = window.setTimeout(trainChunk, ms); }
  function stopTraining() { clearTimeout(trainTimer); if (job) { job.cancel(); job = null; } }
  function trainChunk() {
    if (host.closed || level !== "zero" || !selfTrain || job || document.hidden) { if (!host.closed && level === "zero" && selfTrain) scheduleTraining(1500); return; }
    const q0 = brain.q.slice(), n0 = brain.n.slice(), e0 = brain.episodes, t0 = performance.now();
    const count = 40;
    job = think<{ q: Float32Array; n: Uint16Array; episodes: number; winVsBench: number }>("hokey.train", { q: q0.slice(), n: n0.slice(), episodes: e0, count, exam: 80, seed: newSeed() });
    const mine = job;
    mine.promise.then((r) => {
      if (job !== mine) return;
      job = null;
      if (level !== "zero") return;
      for (let i = 0; i < brain.q.length; i++) brain.q[i] += r.q[i] - q0[i];
      for (let i = 0; i < brain.n.length; i++) brain.n[i] = Math.min(65535, brain.n[i] + r.n[i] - n0[i]);
      brain.episodes += r.episodes - e0;
      // smoothed; an untrained table starts where the offline run measured it
      if (!examCurve.length) examCurve.push(e0 < 50 ? CURVE[0]?.[1] ?? 0.4 : r.winVsBench);
      examCurve.push(examCurve[examCurve.length - 1] * 0.75 + r.winVsBench * 0.25);
      if (examCurve.length > 120) examCurve.shift();
      rate = count / Math.max(0.05, (performance.now() - t0) / 1000);
      saveOwn(brain, examCurve);
      scheduleTraining(900);
    }).catch(() => { if (job === mine) job = null; });
  }
  host.onExit(() => { stopTraining(); if (level === "zero") saveOwn(brain, examCurve); });

  // ---------- layout ----------
  const canvas = h("canvas", { class: "arena hokey", role: "img", "aria-label": L("Hava hokeyi masası", "Air hockey table") });
  let g = hiDpi(canvas, W + 2 * M, H + 2 * M);
  const wrap = h("div", { class: "arena-wrap hk-wrap" }, canvas);
  host.stage.append(h("div", { class: "arena-col hokey-col sw-col" }, wrap,
    h("div", { class: "hint" }, L("Fareyle ya da parmağınla raketini sür · ", "Move your paddle with the mouse or a finger · "), h("span", { class: "kbd" }, "W A S D"), L(" ikinci oyuncu (iki kişi, masaüstü)", " second player (two players, desktop)"))));
  const card = endCard(wrap);

  const modeSeg = segmented<Mode>([["ai", L("Yapay zekâya karşı", "Against the AI")], ["duo", L("İki kişi, tek ekran", "Two players, one screen")]], mode, (m) => { mode = m; save("hokey.mode", m); newMatch(); paintControls(); });
  const levelSeg = segmented<Level>([["zero", L("Sıfırdan öğren", "Learn from zero")], ["s1", L("Çaylak", "Rookie")], ["s2", L("Gelişmiş", "Trained")], ["s3", L("Usta", "Master")]], level, (v) => { if (level === "zero") saveOwn(brain, examCurve); level = v; save("hokey.level", v); setupAI(); newMatch(); paintControls(); });
  const trainSeg = segmented<string>([["on", L("Kendi kendine antrenman", "Self-play training")], ["off", L("Kapalı", "Off")]], selfTrain ? "on" : "off", (v) => { selfTrain = v === "on"; save("hokey.train", selfTrain); if (selfTrain) scheduleTraining(100); else stopTraining(); });
  const viewSeg = segmented<string>([["on", L("YZ görünümü", "AI view")], ["off", L("Kapalı", "Off")]], showAI ? "on" : "off", (v) => { showAI = v === "on"; save("hokey.aiview", showAI); });
  const wipeBtn = h("button", { class: "btn", onclick: () => {
    if (!confirm(L("Öğrendiği her şey silinsin mi?", "Erase everything it has learnt?"))) return;
    stopTraining(); brain = newBrain(); examCurve = []; saveOwn(brain, examCurve); setupAI(); newMatch();
  } }, L("Beyni sıfırla", "Wipe the brain"));
  const newBtn = h("button", { class: "btn pri", onclick: () => newMatch() }, L("Yeni maç", "New match"));
  host.controls.append(modeSeg, levelSeg, trainSeg, viewSeg, wipeBtn, newBtn);
  function paintControls() {
    const ai = mode === "ai";
    levelSeg.hidden = !ai;
    trainSeg.hidden = !ai || level !== "zero";
    wipeBtn.hidden = !ai || level !== "zero";
    viewSeg.hidden = !ai;
  }
  paintControls();
  const sw = sideways(host, { id: "hokey", ratio: (H + 2 * M) / (W + 2 * M), restart: () => { if (role === "solo") newMatch(); else if (role === "host") party.restart(); }, restartLabel: () => L("Yeni maç", "New match") });

  // ---------- console ----------
  const brainEl = host.section(L("Beyin", "Brain"));
  const intentEl = host.section(L("Niyeti", "Intention"));
  const heatBox = host.section(L("Öğrendiği değer haritası", "What it has learnt"));
  const heatCanvas = h("canvas", { class: "hk-heat" });
  const hg = hiDpi(heatCanvas, 150, 262);
  heatBox.append(h("div", { class: "hk-heatrow" }, heatCanvas,
    h("p", { class: "hint hk-cap" }, L("Pul her karedeyken yapay zekânın beklediği sonuç, ortalamasına göre: turkuaz daha iyi (gol kokusu), pembe daha kötü (tehlike). Hiç görmediği kareler koyu kalır. Üstteki kale onun kalesi.", "What the AI expects with the puck in each cell, against its average: teal is better (a goal in the air), pink is worse (danger). Cells it has never seen stay dark. The top goal is its own."))));
  const curveBox = host.section(L("Öğrenme eğrisi", "Learning curve"));
  const chart = h("canvas", { class: "chart" });
  const curveNote = h("div", { class: "hk-cn" });
  curveBox.append(chart, h("div", { class: "legend" }, h("span", {}, h("i", { style: "background:#38f2d0" }), L("deneme botuna karşı kazandığı sayılar", "points won against the test bot")), h("span", {}, h("i", { style: "background:#ff3fd8" }), L("sana karşı", "against you"))), curveNote);

  // ---------- online ----------
  let snaps: { t: number; s: Snap }[] = [];
  let myPad = { x: W / 2, y: 60, vx: 0, vy: 0 };
  let sentT = 0, sentKey = "", stateT = 0, hitCount = 0, hitV = 0, wallCount = 0, seenHits = 0, seenWalls = 0, seenScore = "0-0", seenPh = 0;
  const hooks = {
    start(seats: SeatInfo[], me: number, isHost: boolean) {
      role = isHost ? "host" : me === 1 ? "guest" : "watch";
      guestOn = seats[1]?.human && seats[1]?.on;
      stopTraining();
      snaps = []; seenHits = 0; seenWalls = 0; seenScore = "0-0"; seenPh = 0;
      myPad = { x: W / 2, y: 60, vx: 0, vy: 0 };
      newMatch();
      host.status(role === "host" ? L("Çevrim içi maç: sen alttasın", "Online match: you're at the bottom") : role === "guest" ? L("Çevrim içi maç: oda sahibine karşı", "Online match against the host") : L("İzleyicisin: iki kişilik oyun", "You're watching: two-player game"));
    },
    roster(seats: SeatInfo[]) { guestOn = !!(seats[1]?.human && seats[1]?.on); },
    input(seat: number, d: unknown) { const i = readInput(d); if (i && seat === 1) targets[1] = clampPad(1, i); },
    state(d: unknown) { const s = readSnap(d); if (s) { snaps.push({ t: performance.now(), s }); if (snaps.length > 30) snaps.shift(); } },
    exit() { role = "solo"; setupAI(); newMatch(); },
  };
  const party = partyPanel(host, "hokey", hooks, {
    intro: () => L("Deneysel: iki kişi, iki cihaz. Oda kur, kodu gönder. Oyunu senin tarayıcın yönetir; arkadaşının raketi hemen tepki verir ama pul onun ekranına gecikmeyle gelir. Bağlantı yavaşsa vuruşlar geç kalır; en iyi deneyim için aynı cihazda iki kişi oynayın.",
      "Experimental: two players, two devices. Open a room and send the code. Your browser runs the game; your friend's paddle reacts at once, but the puck reaches their screen with a delay. On a slow connection hits land late; for the best feel, play two on one device."),
    empty: () => L("boş", "empty"),
  });
  const flipped = () => role === "guest";
  const mySide = () => (role === "guest" ? 1 : 0);

  // ---------- geometry ----------
  const sideMq = matchMedia("(orientation: landscape) and (max-height: 520px)");
  let landscape = false;
  const LW = () => (landscape ? H : W) + 2 * M, LH = () => (landscape ? W : H) + 2 * M;
  /** world → canvas (logical px) as a 2×2 matrix and offset */
  function mat(): [number, number, number, number, number, number] {
    const f = flipped();
    if (!landscape) return f ? [-1, 0, 0, -1, M + W, M + H] : [1, 0, 0, 1, M, M];
    return f ? [0, -1, 1, 0, M, M + W] : [0, 1, -1, 0, M + H, M];
  }
  function toWorldPt(cx: number, cy: number): Vec {
    const [a, b, c, d, e, f] = mat();
    const det = a * d - b * c, x = cx - e, y = cy - f;
    return { x: (d * x - c * y) / det, y: (-b * x + a * y) / det };
  }
  function fit() {
    const want = isTouch() && sideMq.matches;
    if (want === landscape && canvas.width) return;
    landscape = want;
    g = hiDpi(canvas, LW(), LH());
    sw.ratio(LW() / LH());
    canvas.classList.toggle("land", landscape);
  }
  host.on("resize", fit);
  fit();

  // ---------- input ----------
  const held = new Map<number, number>(); // pointer id → side it drives
  function pointerWorld(e: PointerEvent): Vec {
    const r = canvas.getBoundingClientRect();
    return toWorldPt(((e.clientX - r.left) / r.width) * LW(), ((e.clientY - r.top) / r.height) * LH());
  }
  function sideFor(p: Vec): number {
    if (role !== "solo") return role === "watch" ? -1 : mySide();
    if (mode === "ai") return 0;
    return p.y > H / 2 ? 0 : 1;
  }
  function aim(side: number, p: Vec) {
    if (side < 0) return;
    targets[side] = clampPad(side, p);
  }
  canvas.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    const p = pointerWorld(e), s = sideFor(p);
    if (s < 0) return;
    if (phase === "over" && role === "solo") return;
    for (const [, v] of held) if (v === s && mode === "duo" && role === "solo") return; // that paddle already has a finger
    held.set(e.pointerId, s);
    canvas.setPointerCapture?.(e.pointerId);
    aim(s, p);
  });
  canvas.addEventListener("pointermove", (e) => {
    const s = held.get(e.pointerId);
    if (s !== undefined) { aim(s, pointerWorld(e)); return; }
    // a mouse drives your paddle just by hovering
    if (e.pointerType === "mouse") { const p = pointerWorld(e); const side = sideFor(p); if (side >= 0 && (mode === "ai" || role !== "solo" || side === 0)) aim(side, p); }
  });
  const release = (e: PointerEvent) => { held.delete(e.pointerId); };
  canvas.addEventListener("pointerup", release);
  canvas.addEventListener("pointercancel", release);
  canvas.addEventListener("lostpointercapture", release);
  canvas.addEventListener("contextmenu", (e) => e.preventDefault());
  const keys = new Set<string>();
  host.on("keydown", (e) => {
    const el = e.target as HTMLElement | null;
    if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA")) return;
    if (["KeyW", "KeyA", "KeyS", "KeyD"].includes(e.code)) { keys.add(e.code); e.preventDefault(); }
    if (e.code === "Space" && phase === "over" && role === "solo") { e.preventDefault(); newMatch(); }
  });
  host.on("keyup", (e) => keys.delete(e.code));
  host.on("blur", () => { keys.clear(); held.clear(); });

  // ---------- match ----------
  function newMatch() {
    card.hide();
    w = newWorld();
    serve(w, mySide() === 0 ? 0 : 1);
    if (role === "solo" && mode === "duo") serve(w, rand() < 0.5 ? 0 : 1);
    phase = "play"; phaseT = 0; lastScorer = -1; halfSteps = 0;
    targets[0] = { x: W / 2, y: H - 60 }; targets[1] = { x: W / 2, y: 60 };
    sparks = []; trail.length = 0; flash = 0; banner = ""; hitCount = 0; wallCount = 0; learnedPoints = 0;
    agent.forget(); eyes.reset(w.puck);
    newBtn.hidden = role !== "solo";
    if (role === "solo") host.status(mode === "duo" ? L("İki kişi: her biri kendi yarısına dokunsun", "Two players: each touches their own half") : level === "zero" ? L("Sıfırdan öğreniyor: ilk sayılarda beceriksiz", "Learning from zero: clumsy at first") : L("Pul sende: vur!", "Your puck: hit it!"));
  }

  function aiStep() {
    const v = view(w, 1, eyes.seen);
    if (agent.due(v)) {
      aiAct = agent.decide(v);
      explored = agent.explored;
      aiErr = (rand() * 2 - 1) * aiBody.err;
    }
    v.err = aiErr;
    targets[1] = toWorld(1, target(aiAct, v));
  }

  const ev: Events = { hits: [], walls: [], goal: -1 };
  function tick() {
    if (phase === "goal") return;
    if (phase === "over") { w.puck.vx *= 0.98; w.puck.vy *= 0.98; }
    const ai = aiPlays();
    if (ai && phase === "play") aiStep();
    if (role === "solo" && mode === "duo" && keys.size) {
      const kx = (keys.has("KeyD") ? 1 : 0) - (keys.has("KeyA") ? 1 : 0), ky = (keys.has("KeyS") ? 1 : 0) - (keys.has("KeyW") ? 1 : 0);
      if (kx || ky) targets[1] = clampPad(1, { x: w.pads[1].x + kx * 1000 * DT * 1.5, y: w.pads[1].y + ky * 1000 * DT * 1.5 });
    }
    ev.hits.length = 0; ev.walls.length = 0; ev.goal = -1;
    const speeds: [number, number] = [HUMAN_SPEED, ai ? aiBody.speed : HUMAN_SPEED];
    const accs: [number, number] = [Infinity, ai ? aiBody.acc : Infinity];
    step(w, [targets[0], targets[1]], speeds, ev, accs);
    eyes.push(w.puck);
    if (ai) agent.reward(ev);
    for (const hh of ev.hits) { hitCount++; hitV = hh.v; hitFx(hh.v, hh.side); }
    for (const v of ev.walls) { wallCount++; if (v > 160) sfx.tick(); }
    // the seven-second rule: a puck kept in one half goes to the other player
    const nowHalf = w.puck.y > H / 2 ? 0 : 1;
    if (nowHalf === half) halfSteps++; else { half = nowHalf; halfSteps = 0; }
    if (phase === "play" && halfSteps > SEVEN && ev.goal < 0) {
      halfSteps = 0;
      placePuck(w, 1 - nowHalf, (rand() - 0.5) * 80);
      eyes.reset(w.puck);
      toast(L("7 saniye kuralı: pul karşıya", "Seven-second rule: puck to the other side"));
    }
    if (ev.goal >= 0 && phase === "play") goal(ev.goal);
  }

  function toast(t: string) { banner = t; bannerT = performance.now(); }

  function goal(by: number) {
    lastScorer = by;
    phase = "goal"; phaseT = 0;
    flash = 1; flashSide = 1 - by; shake = 1;
    if (aiPlays()) {
      const pts = agent.end();
      if (agent.learn && pts) { learnedPoints++; brain.episodes++; if (level === "zero" && brain.episodes % 4 === 0) saveOwn(brain, examCurve); }
      vsYou.push(by === 1 ? 1 : 0); if (vsYou.length > 200) vsYou.shift();
    }
    const me = mySide();
    if (role !== "solo" || mode === "ai") { if (by === me) sfx.clear(2); else sfx.drop(); }
    else sfx.clear(2);
    navigator.vibrate?.(by === me || mode === "duo" ? [30, 40, 60] : 60);
    goalBurst(by);
    statusLine();
  }

  function afterGoal() {
    if (w.score[0] >= WIN_SCORE || w.score[1] >= WIN_SCORE) return over();
    placePuck(w, 1 - lastScorer, (rand() - 0.5) * 60);
    eyes.reset(w.puck);
    trail.length = 0;
    phase = "play";
    halfSteps = 0;
  }

  function over() {
    phase = "over";
    w.puck.vx = 0; w.puck.vy = 0; w.puck.x = W / 2; w.puck.y = H / 2;
    const winner = w.score[0] >= WIN_SCORE ? 0 : 1, me = mySide();
    const sc = `${w.score[me]} – ${w.score[1 - me]}`;
    if (role === "solo" && mode === "duo") {
      sfx.win();
      card.show({ title: winner === 0 ? L("Alttaki oyuncu kazandı", "Bottom player wins") : L("Üstteki oyuncu kazandı", "Top player wins"), sub: `${w.score[0]} – ${w.score[1]}`, tone: "good", icon: ICON.trophy, actions: [{ label: L("Rövanş", "Rematch"), pri: true, onclick: () => newMatch() }] });
    } else if (role === "solo") {
      const won = winner === 0;
      bump("hokey", won ? "w" : "l");
      won ? sfx.win() : sfx.lose();
      const idx = LEVELS.indexOf(level);
      const acts = [{ label: L("Rövanş", "Rematch"), pri: true, onclick: () => newMatch() }];
      if (won && idx > 0 && idx < LEVELS.length - 1) acts.push({ label: L("Bir üst seviye", "Next level"), pri: false, onclick: () => { (levelSeg.querySelector(`[data-v="${LEVELS[idx + 1]}"]`) as HTMLButtonElement | null)?.click(); } });
      const sub = level === "zero"
        ? `${sc} · ${L(`Bu maçtan ${learnedPoints} sayı öğrendi; toplam ${fmt(brain.episodes)} sayı oynadı.`, `It learnt from ${learnedPoints} points in this match; ${fmt(brain.episodes)} points played in all.`)}`
        : `${sc} · ${L("Rekorun", "Your record")}: ${record("hokey").w}–${record("hokey").l}`;
      card.show({ title: won ? L("Kazandın!", "You win!") : L("Yapay zekâ kazandı", "The AI wins"), sub, tone: won ? "good" : "bad", icon: won ? ICON.trophy : ICON.cross, actions: acts });
    } else {
      const won = winner === me;
      if (role !== "watch") won ? sfx.win() : sfx.lose();
      const acts = role === "host" ? [{ label: L("Rövanş", "Rematch"), pri: true, onclick: () => party.restart() }] : [];
      card.show({ title: role === "watch" ? (winner === 0 ? L("Oda sahibi kazandı", "The host wins") : L("Misafir kazandı", "The guest wins")) : won ? L("Kazandın!", "You win!") : L("Kaybettin", "You lost"), sub: role === "guest" ? `${sc} · ${L("Rövanşı oda sahibi başlatır.", "The host starts a rematch.")}` : sc, tone: won ? "good" : "bad", icon: won ? ICON.trophy : ICON.cross, actions: acts });
    }
    statusLine();
  }

  function statusLine() {
    const me = mySide();
    const them = role === "solo" ? (mode === "ai" ? L("YZ", "AI") : L("Üst", "Top")) : role === "watch" ? L("Misafir", "Guest") : L("Rakip", "Rival");
    const you = role === "solo" && mode === "duo" ? L("Alt", "Bottom") : role === "watch" ? L("Oda sahibi", "Host") : L("Sen", "You");
    const a = role === "watch" ? w.score[0] : w.score[me], b = role === "watch" ? w.score[1] : w.score[1 - me];
    const tone = phase === "over" ? (a > b ? "good" : "bad") : "";
    host.status(`${you} <b>${a}</b> – <b>${b}</b> ${them}${phase === "goal" ? " · " + L("GOL!", "GOAL!") : ""}`, tone);
  }

  // ---------- guest side ----------
  function guestFrame(dt: number, now: number) {
    if (role === "guest") {
      movePad(1, myPad, targets[1], HUMAN_SPEED, Infinity, dt);
      const key = `${Math.round(targets[1].x)},${Math.round(targets[1].y)}`;
      if (now - sentT > 33 && (key !== sentKey || now - sentT > 500)) { party.sendInput({ x: Math.round(targets[1].x), y: Math.round(targets[1].y) }); sentKey = key; sentT = now; }
    }
    if (!snaps.length) return;
    const last = snaps[snaps.length - 1].s;
    // render ~90 ms in the past, between two snapshots
    const rt = now - 90;
    let a = snaps[0], b = snaps[snaps.length - 1];
    for (let i = 0; i < snaps.length - 1; i++) if (snaps[i].t <= rt && snaps[i + 1].t >= rt) { a = snaps[i]; b = snaps[i + 1]; break; }
    let k = b.t > a.t ? (rt - a.t) / (b.t - a.t) : 1;
    k = Math.max(0, Math.min(1, k));
    const jump = Math.hypot(b.s.p[0] - a.s.p[0], b.s.p[1] - a.s.p[1]) > 160;
    if (jump) k = 1;
    const lerp = (i: number, arr: "p" | "a") => a.s[arr][i] + (b.s[arr][i] - a.s[arr][i]) * k;
    w.puck.x = lerp(0, "p"); w.puck.y = lerp(1, "p"); w.puck.vx = b.s.p[2]; w.puck.vy = b.s.p[3];
    w.pads[0].x = lerp(0, "a"); w.pads[0].y = lerp(1, "a");
    if (role === "guest") { w.pads[1].x = myPad.x; w.pads[1].y = myPad.y; }
    else { w.pads[1].x = lerp(2, "a"); w.pads[1].y = lerp(3, "a"); }
    // events from counters
    if (last.h > seenHits) { if (seenHits) hitFx(last.hv, -1); seenHits = last.h; }
    if (last.wc > seenWalls) { if (seenWalls) sfx.tick(); seenWalls = last.wc; }
    const sk = last.s.join("-");
    if (sk !== seenScore) {
      w.score = [last.s[0], last.s[1]];
      if (last.gs >= 0 && sk !== "0-0") goal(last.gs); // plays the goal moment locally
      seenScore = sk;
    }
    if (last.ph !== seenPh) { if (last.ph === 2) over(); else if (seenPh === 2) { card.hide(); phase = "play"; } else if (last.ph === 0 && phase === "goal") phase = "play"; seenPh = last.ph; }
  }

  // ---------- effects ----------
  function hitFx(v: number, side: number) {
    if (v > 900) sfx.capture(); else sfx.move();
    if (side >= 0 && v > 700) navigator.vibrate?.(12);
    const n = Math.min(16, 4 + Math.floor(v / 120));
    const col = side >= 0 ? SIDE_COL[side] : "#ffffff";
    for (let i = 0; i < n; i++) {
      const ang = Math.random() * Math.PI * 2, sp = 60 + Math.random() * (v * 0.25);
      sparks.push({ x: w.puck.x, y: w.puck.y, vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp, life: 0, max: 0.25 + Math.random() * 0.25, col });
    }
  }
  function goalBurst(by: number) {
    const gy = by === 0 ? 0 : H;
    for (let i = 0; i < 36; i++) {
      const ang = (by === 0 ? Math.PI / 2 : -Math.PI / 2) + (Math.random() - 0.5) * 2.4, sp = 120 + Math.random() * 380;
      sparks.push({ x: W / 2 + (Math.random() - 0.5) * GOAL, y: gy, vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp, life: 0, max: 0.5 + Math.random() * 0.6, col: i % 3 ? SIDE_COL[by] : "#ffffff" });
    }
  }

  // ---------- drawing ----------
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const layer = (lw: number, lh: number, paint: (c: CanvasRenderingContext2D) => void) => {
    const c = document.createElement("canvas");
    c.width = Math.round(lw * dpr); c.height = Math.round(lh * dpr);
    const x = c.getContext("2d")!;
    x.scale(dpr, dpr);
    paint(x);
    return c;
  };
  // The table, drawn once in world units (plus the rails); rotated / flipped when drawn.
  const table = layer(W + 2 * M, H + 2 * M, (c) => {
    c.translate(M, M);
    // rails
    c.fillStyle = "#0a0d14"; c.fillRect(-M, -M, W + 2 * M, H + 2 * M);
    // surface
    const sf = c.createRadialGradient(W / 2, H / 2, 40, W / 2, H / 2, H * 0.7);
    sf.addColorStop(0, "#0f1b26"); sf.addColorStop(1, "#070c13");
    c.fillStyle = sf; c.beginPath(); c.roundRect(0, 0, W, H, 18); c.fill();
    // air holes
    c.fillStyle = "rgba(160,220,255,.07)";
    for (let y = 18; y < H; y += 22) for (let x = 18 + ((y / 22) % 2 ? 11 : 0); x < W; x += 22) { c.beginPath(); c.arc(x, y, 1.1, 0, Math.PI * 2); c.fill(); }
    // markings
    c.lineWidth = 2;
    c.strokeStyle = "rgba(255,255,255,.13)";
    c.beginPath(); c.moveTo(0, H / 2); c.lineTo(W, H / 2); c.stroke();
    c.beginPath(); c.arc(W / 2, H / 2, 58, 0, Math.PI * 2); c.stroke();
    c.fillStyle = "rgba(255,255,255,.18)"; c.beginPath(); c.arc(W / 2, H / 2, 4, 0, Math.PI * 2); c.fill();
    for (const [side, y, dir] of [[0, H, -1], [1, 0, 1]] as const) {
      c.strokeStyle = SIDE_COL[side] + "40";
      c.beginPath(); c.arc(W / 2, y, 92, dir < 0 ? Math.PI : 0, dir < 0 ? 2 * Math.PI : Math.PI); c.stroke();
      c.strokeStyle = SIDE_COL[side] + "22";
      c.beginPath(); c.moveTo(0, y + dir * H * 0.25); c.lineTo(W, y + dir * H * 0.25); c.stroke();
    }
    // neon rail edges, a colour per half
    c.lineWidth = 3;
    for (const side of [0, 1]) {
      c.strokeStyle = SIDE_COL[side];
      c.shadowColor = SIDE_COL[side]; c.shadowBlur = 10;
      const y0 = side === 0 ? H / 2 : 0, y1 = side === 0 ? H : H / 2;
      c.beginPath(); c.moveTo(-1.5, y0); c.lineTo(-1.5, y1); c.moveTo(W + 1.5, y0); c.lineTo(W + 1.5, y1); c.stroke();
      const ey = side === 0 ? H + 1.5 : -1.5;
      c.beginPath(); c.moveTo(-1.5, ey); c.lineTo((W - GOAL) / 2, ey); c.moveTo((W + GOAL) / 2, ey); c.lineTo(W + 1.5, ey); c.stroke();
    }
    c.shadowBlur = 0;
    // goal slots
    for (const side of [0, 1]) {
      const y = side === 0 ? H : -M;
      const gr = c.createLinearGradient(0, side === 0 ? H : 0, 0, side === 0 ? H + M : -M);
      gr.addColorStop(0, "#000"); gr.addColorStop(1, SIDE_COL[side] + "30");
      c.fillStyle = gr; c.fillRect((W - GOAL) / 2, y, GOAL, M);
    }
  });
  const glows = new Map<string, HTMLCanvasElement>();
  const glow = (col: string) => {
    let c = glows.get(col);
    if (!c) {
      c = layer(64, 64, (x) => { const gr = x.createRadialGradient(32, 32, 0, 32, 32, 32); gr.addColorStop(0, col); gr.addColorStop(1, "rgba(0,0,0,0)"); x.fillStyle = gr; x.fillRect(0, 0, 64, 64); });
      glows.set(col, c);
    }
    return c;
  };
  /** v is relative: how much better or worse than the table's average the AI thinks this cell is (-1..1) */
  const heatCol = (v: number, seen: boolean): string => {
    if (!seen) return "rgba(255,255,255,0.02)";
    const k = Math.max(-1, Math.min(1, v));
    return k >= 0 ? `rgba(56,242,208,${0.06 + 0.5 * k})` : `rgba(255,63,216,${0.06 + 0.5 * -k})`;
  };

  let tableHeat: string[] = [];
  function drawPaddle(x: number, y: number, col: string, active: boolean) {
    g.drawImage(glow(col + "66"), x - PAD_R * 2, y - PAD_R * 2, PAD_R * 4, PAD_R * 4);
    g.fillStyle = "#0b0f18"; g.beginPath(); g.arc(x, y, PAD_R, 0, Math.PI * 2); g.fill();
    g.lineWidth = 4; g.strokeStyle = col; g.beginPath(); g.arc(x, y, PAD_R - 2, 0, Math.PI * 2); g.stroke();
    g.lineWidth = 1.5; g.strokeStyle = col + "aa"; g.beginPath(); g.arc(x, y, PAD_R * 0.52, 0, Math.PI * 2); g.stroke();
    g.fillStyle = active ? col : col + "cc"; g.beginPath(); g.arc(x, y, PAD_R * 0.3, 0, Math.PI * 2); g.fill();
    g.fillStyle = "rgba(255,255,255,.35)"; g.beginPath(); g.arc(x - PAD_R * 0.1, y - PAD_R * 0.1, PAD_R * 0.11, 0, Math.PI * 2); g.fill();
  }

  /** Text upright for a viewer at the given side of the table (rotates with the table in landscape). */
  function worldText(txt: string, x: number, y: number, size: number, col: string, forSide: number, upright: boolean) {
    const [a, b, c, d, e, f] = mat();
    const sx = a * x + c * y + e, sy = b * x + d * y + f;
    g.save();
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.translate(sx, sy);
    // which way is "up" on screen for a player sitting at this side's end
    const uy = forSide === 0 ? -1 : 1;
    const sux = c * uy, suy = d * uy;
    if (!upright) g.rotate(Math.atan2(sux, -suy));
    g.fillStyle = col; g.font = `800 ${size}px ui-monospace, monospace`; g.textAlign = "center"; g.textBaseline = "middle";
    g.fillText(txt, 0, 0);
    g.restore();
  }

  function draw(now: number, dt: number) {
    const [a, b, c, d, e, f] = mat();
    let ox = 0, oy = 0;
    if (shake > 0) { shake = Math.max(0, shake - dt * 2.6); ox = (Math.random() - 0.5) * 9 * shake; oy = (Math.random() - 0.5) * 9 * shake; }
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = "#06080d"; g.fillRect(0, 0, LW(), LH());
    g.setTransform(a * dpr, b * dpr, c * dpr, d * dpr, (e + ox) * dpr, (f + oy) * dpr);
    g.drawImage(table, -M, -M, W + 2 * M, H + 2 * M);

    const aiOn = showAI && aiPlays() && role === "solo";
    // AI view: the learnt values on the table, the chosen move's target and aim
    if (aiOn) {
      const cw = W / NX, ch = H / NY;
      for (let cy = 0; cy < NY; cy++) for (let cx = 0; cx < NX; cx++) {
        const i = cy * NX + cx;
        if (!tableHeat[i]) continue;
        g.fillStyle = tableHeat[i];
        // the AI sits at the top: its own row 0 (far end) is our bottom row
        g.fillRect(W - (cx + 1) * cw + 1, H - (cy + 1) * ch + 1, cw - 2, ch - 2);
      }
      const t = targets[1], p = w.pads[1];
      g.setLineDash([4, 7]); g.lineWidth = 2; g.strokeStyle = "rgba(255,63,216,.55)";
      g.beginPath(); g.moveTo(p.x, p.y); g.lineTo(t.x, t.y); g.stroke();
      if (aiAct === A.SHOOT || aiAct === A.BANK_L || aiAct === A.BANK_R) {
        // aim line in the AI's view, turned back to the table; banks bounce off the wall
        const goalX = W / 2;
        const px = w.puck.x, py = w.puck.y;
        g.strokeStyle = "rgba(255,210,63,.5)";
        g.beginPath(); g.moveTo(px, py);
        if (aiAct === A.SHOOT) g.lineTo(goalX, H);
        else {
          // the AI's left is our right
          const wallX = aiAct === A.BANK_L ? W : 0;
          const tx = aiAct === A.BANK_L ? W + (W - goalX) : -goalX;
          const k = (wallX - px) / (tx - px);
          const by = py + (H - py) * k;
          g.lineTo(wallX, by); g.lineTo(goalX, H);
        }
        g.stroke();
      }
      g.setLineDash([]);
      g.fillStyle = "rgba(255,63,216,.6)"; g.beginPath(); g.arc(t.x, t.y, 4, 0, Math.PI * 2); g.fill();
    }

    // goal flash
    if (flash > 0) {
      flash = Math.max(0, flash - dt * 0.9);
      const gy = flashSide === 0 ? H : 0, col = SIDE_COL[1 - flashSide];
      g.globalAlpha = flash;
      g.drawImage(glow(col), W / 2 - GOAL * 1.4, gy - GOAL * 1.4, GOAL * 2.8, GOAL * 2.8);
      g.globalAlpha = 1;
    }

    // scores by the centre line, upright for each player
    const s0 = String(w.score[0]), s1 = String(w.score[1]);
    const duo = role === "solo" && mode === "duo";
    const pulse = (side: number) => (phase === "goal" && lastScorer === side ? 1 + 0.25 * Math.max(0, 1 - phaseT * 2) : 1);
    // one viewer: both numbers upright on screen; two players on one screen: each number faces its player
    worldText(s0, W - 34, H / 2 + 34, 30 * pulse(0), SIDE_COL[0] + "cc", 0, !duo);
    worldText(s1, W - 34, H / 2 - 34, 30 * pulse(1), SIDE_COL[1] + "cc", 1, !duo);
    g.setTransform(a * dpr, b * dpr, c * dpr, d * dpr, (e + ox) * dpr, (f + oy) * dpr);

    // puck trail
    const sp = Math.hypot(w.puck.vx, w.puck.vy);
    if (phase !== "goal") { trail.push({ x: w.puck.x, y: w.puck.y }); if (trail.length > 12) trail.shift(); }
    if (phase === "play" && sp > 350 && trail.length > 2) {
      g.lineCap = "round";
      for (let i = 1; i < trail.length; i++) {
        const k = i / trail.length;
        g.strokeStyle = `rgba(150,255,235,${0.22 * k})`;
        g.lineWidth = PUCK_R * 1.25 * k;
        g.beginPath(); g.moveTo(trail[i - 1].x, trail[i - 1].y); g.lineTo(trail[i].x, trail[i].y); g.stroke();
      }
    }
    // paddles
    const live = (s: number) => [...held.values()].includes(s);
    drawPaddle(w.pads[1].x, w.pads[1].y, SIDE_COL[1], live(1));
    drawPaddle(w.pads[0].x, w.pads[0].y, SIDE_COL[0], live(0));
    // puck
    if (phase !== "goal" || phaseT > GOAL_PAUSE - 0.15) {
      const px = w.puck.x, py = w.puck.y;
      g.drawImage(glow(sp > 900 ? "rgba(150,255,235,.7)" : "rgba(150,255,235,.4)"), px - PUCK_R * 2.6, py - PUCK_R * 2.6, PUCK_R * 5.2, PUCK_R * 5.2);
      g.fillStyle = "#e9fffb"; g.beginPath(); g.arc(px, py, PUCK_R, 0, Math.PI * 2); g.fill();
      g.strokeStyle = "#38f2d0"; g.lineWidth = 3; g.beginPath(); g.arc(px, py, PUCK_R - 4, 0, Math.PI * 2); g.stroke();
      g.fillStyle = "rgba(10,30,30,.25)"; g.beginPath(); g.arc(px, py, PUCK_R * 0.35, 0, Math.PI * 2); g.fill();
    }
    // sparks
    for (const s of sparks) { s.life += dt; s.x += s.vx * dt; s.y += s.vy * dt; s.vx *= 0.94; s.vy *= 0.94; }
    sparks = sparks.filter((s) => s.life < s.max);
    for (const s of sparks) { g.globalAlpha = 1 - s.life / s.max; g.drawImage(glow(s.col), s.x - 6, s.y - 6, 12, 12); }
    g.globalAlpha = 1;

    // screen-space overlays
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const cx = LW() / 2, cy = LH() / 2;
    if (phase === "goal") {
      const k = Math.min(1, phaseT / 0.25), fade = phaseT > GOAL_PAUSE - 0.3 ? Math.max(0, (GOAL_PAUSE - phaseT) / 0.3) : 1;
      g.globalAlpha = fade;
      g.textAlign = "center"; g.textBaseline = "middle";
      g.font = `900 ${Math.round(64 * (0.7 + 0.3 * k))}px system-ui, sans-serif`;
      g.fillStyle = SIDE_COL[lastScorer];
      g.drawImage(glow(SIDE_COL[lastScorer] + "55"), cx - 150, cy - 90, 300, 180);
      g.fillStyle = "#f4fffd"; g.fillText(L("GOL", "GOAL"), cx, cy - 6);
      g.font = "700 13px ui-monospace, monospace"; g.fillStyle = SIDE_COL[lastScorer];
      const who = role === "solo" ? (mode === "ai" ? (lastScorer === 0 ? L("SENİN", "YOURS") : L("YAPAY ZEKÂ", "THE AI'S")) : lastScorer === 0 ? L("ALT OYUNCU", "BOTTOM") : L("ÜST OYUNCU", "TOP")) : lastScorer === mySide() ? L("SENİN", "YOURS") : L("RAKİP", "RIVAL");
      g.fillText(`${who} · ${w.score[mySide()]} – ${w.score[1 - mySide()]}`, cx, cy + 34);
      g.globalAlpha = 1;
    }
    if (banner && now - bannerT < 1800) {
      const k = Math.min(1, (1800 - (now - bannerT)) / 300);
      g.globalAlpha = k; g.font = "600 13px system-ui, sans-serif"; g.textAlign = "center"; g.textBaseline = "middle";
      const tw = g.measureText(banner).width + 28;
      g.fillStyle = "rgba(6,8,13,.8)"; g.beginPath(); g.roundRect(cx - tw / 2, cy - 16, tw, 32, 16); g.fill();
      g.fillStyle = "#ffd23f"; g.fillText(banner, cx, cy);
      g.globalAlpha = 1;
    }
    // first touch hint
    if (role === "solo" && phase === "play" && w.t < 240 && w.score[0] + w.score[1] === 0 && !held.size) {
      g.globalAlpha = 0.6 + 0.3 * Math.sin(now / 300);
      g.font = "600 13px system-ui, sans-serif"; g.textAlign = "center"; g.fillStyle = "#cfeff0";
      const msg = mode === "duo" ? L("her biri kendi yarısına dokunsun", "each player touches their own half") : isTouch() ? L("raketini parmağınla sür", "drag your paddle with a finger") : L("raketini fareyle sür", "move your paddle with the mouse");
      if (landscape) g.fillText(msg, LW() * 0.72, cy + 70); else g.fillText(msg, cx, LH() * 0.8);
      g.globalAlpha = 1;
    }
  }

  // ---------- console painting ----------
  function panel() {
    const ai = aiPlays() || (role === "solo" && mode === "ai");
    const tried = brain.n.reduce((s, x) => s + (x > 0 ? 1 : 0), 0);
    const lvlName = { zero: L("Sıfırdan öğreniyor", "Learning from zero"), s1: L("Çaylak", "Rookie"), s2: L("Gelişmiş", "Trained"), s3: L("Usta", "Master") }[level];
    if (!ai) {
      brainEl.innerHTML = stats([[L("Mod", "Mode"), role === "solo" ? L("İki kişi", "Two players") : L("Çevrim içi", "Online")], [L("Skor", "Score"), `${w.score[0]} – ${w.score[1]}`]]) + `<p class="hint" style="text-align:left;margin:10px 0 0">${L("İki insan oynarken yapay zekâ dinleniyor. Konsolu canlı görmek için yapay zekâya karşı oyna.", "The AI rests while two people play. Play against it to see the console live.")}</p>`;
      intentEl.innerHTML = `<p class="hint" style="margin:0">—</p>`;
    } else {
      brainEl.innerHTML = stats([
        [L("Seviye", "Level"), lvlName],
        [L("Antrenman sayısı", "Training points"), fmt(brain.episodes)],
        [L("Keşif oranı (ε)", "Exploration (ε)"), Math.round(agent.eps() * 100) + "%"],
        [L("Denenen durum-hamle", "State-moves tried"), Math.round((tried / brain.n.length) * 100) + "%"],
        [L("Bu maçta öğrendiği", "Learnt this match"), level === "zero" ? `${learnedPoints} ${L("sayı", "pts")}` : L("dondurulmuş", "frozen")],
        [L("Kendi kendine", "Self-play"), level !== "zero" ? "—" : selfTrain ? (job ? `${fmt(rate)} ${L("sayı/sn", "pts/s")}` : L("bekliyor", "waiting")) : L("kapalı", "off")],
      ]);
      const q = agent.lastQ.length ? agent.lastQ : new Array(ACTIONS).fill(0);
      const lo = Math.min(...q), hi = Math.max(...q), span = Math.max(1e-6, hi - lo);
      const names = MOVE_SHORT();
      intentEl.innerHTML = `<div class="hk-int"><b style="color:${SIDE_COL[1]}">${MOVE_NAMES()[MIRROR[aiAct]]}</b>${explored ? `<em>${L("deniyor (keşif)", "trying (exploring)")}</em>` : `<em class="g">${L("bildiğini yapıyor", "doing what it knows")}</em>`}</div>` +
        bars(MIRROR.map((i, j) => ({ label: names[j], value: hi === lo ? 0.02 : (q[i] - lo) / span, text: (q[i] >= 0 ? "+" : "") + q[i].toFixed(2), hot: i === aiAct })), "hk-bars");
    }
    // heat map: the table from above, the AI's goal at the top
    const hmv = heat(brain.q, brain.n);
    {
      const seenV = hmv.v.filter((_, i) => hmv.seen[i] > 0);
      const mean = seenV.length ? seenV.reduce((a, b) => a + b, 0) / seenV.length : 0;
      const dev = Math.max(0.05, ...seenV.map((x) => Math.abs(x - mean)));
      hmv.v = hmv.v.map((x) => (x - mean) / dev);
    }
    // the same colours, fainter, for the overlay on the table (refreshed here, not every frame)
    tableHeat = hmv.v.map((v, i) => heatCol(v, hmv.seen[i] > 0).replace(/,([0-9.]+)\)$/, (_, al) => `,${(Number(al) * 0.32).toFixed(3)})`));
    hg.clearRect(0, 0, 150, 262);
    hg.fillStyle = "#070c13"; hg.beginPath(); hg.roundRect(0, 0, 150, 262, 8); hg.fill();
    const cw = 150 / NX, ch = 262 / NY;
    for (let cy = 0; cy < NY; cy++) for (let cx = 0; cx < NX; cx++) {
      const i = cy * NX + cx;
      hg.fillStyle = heatCol(hmv.v[i], hmv.seen[i] > 0);
      // AI view row 0 (the far end, our bottom) → bottom row; its left → our right
      hg.fillRect(150 - (cx + 1) * cw + 1, 262 - (cy + 1) * ch + 1, cw - 2, ch - 2);
    }
    hg.strokeStyle = "rgba(255,255,255,.18)"; hg.lineWidth = 1;
    hg.beginPath(); hg.moveTo(0, 131); hg.lineTo(150, 131); hg.stroke();
    hg.fillStyle = SIDE_COL[1]; hg.fillRect(75 - 24, 0, 48, 3);
    hg.fillStyle = SIDE_COL[0]; hg.fillRect(75 - 24, 259, 48, 3);
    const sx = 150 / W, sy = 262 / H;
    hg.fillStyle = "#e9fffb"; hg.beginPath(); hg.arc(w.puck.x * sx, w.puck.y * sy, 4, 0, Math.PI * 2); hg.fill();
    hg.strokeStyle = SIDE_COL[1]; hg.lineWidth = 2; hg.beginPath(); hg.arc(w.pads[1].x * sx, w.pads[1].y * sy, 6, 0, Math.PI * 2); hg.stroke();
    hg.strokeStyle = SIDE_COL[0]; hg.beginPath(); hg.arc(w.pads[0].x * sx, w.pads[0].y * sy, 6, 0, Math.PI * 2); hg.stroke();
    // curves
    const you: number[] = [];
    let m = 0.5;
    for (const x of vsYou) { m = m * 0.85 + x * 0.15; you.push(m); }
    if (level === "zero") {
      spark(chart, [{ data: examCurve.length ? examCurve : [0], color: "#38f2d0" }, { data: you.slice(-examCurve.length || -60), color: "#ff3fd8" }]);
      curveNote.textContent = examCurve.length
        ? L(`Deneme botuna karşı şu an %${Math.round(examCurve[examCurve.length - 1] * 100)} sayı alıyor (başta %${Math.round(examCurve[0] * 100)}).`, `It now wins ${Math.round(examCurve[examCurve.length - 1] * 100)}% of points against the test bot (it began at ${Math.round(examCurve[0] * 100)}%).`)
        : selfTrain ? L("İlk antrenman turu sürüyor…", "First training round running…") : L("Kendi kendine antrenman kapalı: yalnızca seninle oynayarak öğreniyor.", "Self-play is off: it learns only by playing you.");
    } else {
      const upto = STAGES[LEVELS.indexOf(level) - 1]?.episodes ?? 0;
      const pts = CURVE.filter(([ep]) => ep <= upto).map(([, x]) => x);
      spark(chart, [{ data: pts.length > 1 ? pts : [0, 0], color: "#38f2d0" }, { data: you.slice(-40), color: "#ff3fd8" }]);
      curveNote.textContent = L(`Bu beyin ${fmt(upto)} antrenman sayısının sonundaki hali; eğri o ana kadarki deneme sonuçları.`, `This brain is a snapshot after ${fmt(upto)} training points; the curve shows its test results up to then.`);
    }
  }

  // ---------- loop ----------
  let panelT = 0;
  const paused = () => role === "solo" && (sw.sheetOpen || document.hidden);
  host.loop((dt, now) => {
    if (role === "guest" || role === "watch") {
      guestFrame(dt, now);
      if (phase === "goal") { phaseT += dt; if (phaseT > GOAL_PAUSE) phase = "play"; }
    } else if (!paused()) {
      if (phase === "goal") { phaseT += dt; if (phaseT >= GOAL_PAUSE) afterGoal(); }
      acc = Math.min(acc + dt, DT * 12);
      while (acc >= DT) { tick(); acc -= DT; }
      if (role === "host" && now - stateT > 50) {
        stateT = now;
        party.sendState(snapshot(w, phase === "play" ? 0 : phase === "goal" ? 1 : 2, hitCount, hitV, wallCount, lastScorer));
      }
    }
    draw(now, dt);
    if (now - panelT > 220) { panelT = now; panel(); if (phase === "play") statusLine(); }
  });
  // Background tab while hosting: keep the world running for the guest.
  let lastBg = performance.now();
  const bg = window.setInterval(() => {
    const now = performance.now();
    if (!document.hidden || role !== "host") { lastBg = now; return; }
    let left = Math.min(1, (now - lastBg) / 1000);
    lastBg = now;
    if (phase === "goal") { phaseT += left; if (phaseT >= GOAL_PAUSE) afterGoal(); }
    while (left > 0) { tick(); left -= DT; }
    party.sendState(snapshot(w, phase === "play" ? 0 : phase === "goal" ? 1 : 2, hitCount, hitV, wallCount, lastScorer));
  }, 50);
  host.onExit(() => clearInterval(bg));
  const vis = () => { if (!document.hidden && level === "zero" && selfTrain && !job && role === "solo") scheduleTraining(300); };
  document.addEventListener("visibilitychange", vis);
  host.onExit(() => document.removeEventListener("visibilitychange", vis));

  if (!party.active) { setupAI(); newMatch(); }
}
