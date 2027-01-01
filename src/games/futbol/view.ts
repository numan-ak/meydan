// Five-a-side football (Futbol): the screen, controls, online play, drawing and the tactics console.
import { h, hiDpi, segmented } from "../../core/dom";
import { L } from "../../core/i18n";
import { partyPanel, type SeatInfo } from "../../core/party";
import type { Host } from "../../core/shell";
import { sfx } from "../../core/sfx";
import { bump, load, record, save } from "../../core/store";
import { isTouch } from "../../core/touch";
import { evalBar, stats } from "../../core/viz";
import { floatStick } from "../bomber/kit/float";
import { newSeed, seeded } from "../bomber/kit/rng";
import { sideways } from "../bomber/kit/sideways";
import { endCard, ICON } from "../chess/kit";
import { LEVELS, context, newBrains, passEval, runBots, slot, type Act, type Brain, type Ctx, type Level, type LevelCfg } from "./ai";
import {
  ACC, BOX_D, BOX_W, CIRCLE, DRIBBLE, DT, EV, GOAL_D, GOAL_W, HUMAN_SKILL, N, PL, PW, RUN, afterGoal, newWorld, secondHalf, step,
  type Ev, type Player, type World,
} from "./engine";
import { applySnap, positions, readInput, readSnap, snapshot, type Input, type Snap } from "./net";
import { drivePilots, moment, newPilot, type Pilot } from "./pilot";
import "./futbol.css";

type Mode = "ai" | "duo" | "watch";
type Role = "solo" | "host" | "guest";
type Btn = "pass" | "sd" | "su" | "sw";

const S = 16, M = 2.2;                       // px per metre (logical), margin around the pitch in metres
const LWL = (PL + 2 * M) * S, LHL = (PW + 2 * M) * S;
const R = 0.82;                              // drawn player radius (m)
const LENS = [60, 90, 150];
const LEVEL_KEYS: Level[] = ["easy", "normal", "hard"];
const TEAM = [
  { col: "#4f9dff", deep: "#183a6e", gk: "#ffd23f", name: () => L("Mavi", "Blue"), short: () => L("MAV", "BLU") },
  { col: "#ff6b5e", deep: "#6a211c", gk: "#c39bff", name: () => L("Mercan", "Coral"), short: () => L("MER", "COR") },
];
const ACT_NAME: Record<Act, () => string> = {
  shoot: () => L("Şut", "Shoot"), pass: () => L("Pas", "Pass"), lob: () => L("Havadan", "Lob"), dribble: () => L("Sür", "Dribble"),
  clear: () => L("Uzaklaştır", "Clear"), press: () => L("Baskı", "Press"), tackle: () => L("Müdahale", "Tackle"), slide: () => L("Kayarak", "Slide"),
  mark: () => L("Markaj", "Mark"), cover: () => L("Alan", "Cover"), support: () => L("Destek", "Support"), run: () => L("Koşu", "Run"),
  chase: () => L("Topa koş", "Chase"), receive: () => L("Karşıla", "Receive"), hold: () => L("Pozisyon", "Hold"), keep: () => L("Kaleyi tut", "Guard"),
  dive: () => L("Uçuş", "Dive"), distribute: () => L("Oyuna sok", "Distribute"), rest: () => "—",
};
const ROLE_NAME = { gk: () => L("KL", "GK"), def: () => L("DF", "DF"), mid: () => L("OS", "MF"), fwd: () => L("FV", "FW") };

interface Ring { x: number; y: number; r0: number; r1: number; t: number; max: number; col: string }
interface Bit { x: number; y: number; vx: number; vy: number; t: number; max: number; col: string }

export function mount(host: Host): void {
  // ---------- settings ----------
  let mode: Mode = load<Mode>("futbol.mode", "ai");
  if (!["ai", "duo", "watch"].includes(mode)) mode = "ai";
  if (/[?&]mod=iki\b/.test(location.hash)) { mode = "duo"; history.replaceState(null, "", "#/futbol"); }
  let level: Level = load<Level>("futbol.level", "normal");
  if (!LEVEL_KEYS.includes(level)) level = "normal";
  let halfLen = load<number>("futbol.len", 90);
  if (!LENS.includes(halfLen)) halfLen = 90;
  let showTac = load<boolean>("futbol.tac", !isTouch());
  let showMap = load<boolean>("futbol.map", false);

  // ---------- state ----------
  let rand = seeded(newSeed());
  let w: World = newWorld(halfLen);
  let brains: Brain[] = newBrains();
  let ctx: Ctx = context(w);
  let pilots: Pilot[] = [];
  let role: Role = "solo";
  let mySeat = 0;
  let humans = [true, false, false, false];
  let acc = 0, finished = false, skipHalf = false, matchNo = 0;

  // ---------- layout ----------
  const canvas = h("canvas", { class: "arena futbol", role: "img", "aria-label": L("Futbol sahası", "Football pitch") });
  let g = hiDpi(canvas, LWL, LHL);
  const ov = [h("div", { class: "fb-ov fb-ov1" }), h("div", { class: "fb-ov fb-ov2" })];
  const wrap = h("div", { class: "arena-wrap fb-wrap" }, canvas, ...ov);
  const card = endCard(wrap);

  const keyBtn = (cls: string, kids: (Node | string)[], down: () => void, up?: () => void) => {
    const b = h("button", { class: "ak " + cls, type: "button" }, ...kids);
    b.addEventListener("pointerdown", (e) => { e.preventDefault(); b.setPointerCapture?.(e.pointerId); b.classList.add("on"); navigator.vibrate?.(8); down(); });
    const rel = () => { if (b.classList.contains("on")) { b.classList.remove("on"); up?.(); } };
    for (const ev of ["pointerup", "pointercancel", "lostpointercapture"] as const) b.addEventListener(ev, rel);
    b.addEventListener("contextmenu", (e) => e.preventDefault());
    return b;
  };
  interface Pad { el: HTMLElement; zone: HTMLElement; pass: HTMLButtonElement; shot: HTMLButtonElement; passSub: HTMLElement; shotSub: HTMLElement; passLbl: HTMLElement; shotLbl: HTMLElement }
  function makePad(i: number): Pad {
    const zone = h("div", { class: "fb-zone" });
    const passLbl = h("b", {}, L("PAS", "PASS")), passSub = h("small", {}, "");
    const shotLbl = h("b", {}, L("ŞUT", "SHOOT")), shotSub = h("small", {}, "");
    const sw = keyBtn("round fb-sw", ["⇄", h("small", {}, L("DEĞİŞ", "SWITCH"))], () => press(i, "sw"));
    const pass = keyBtn("round big fb-pass", [passLbl, passSub], () => press(i, "pass"));
    const shot = keyBtn("round big fb-shot", [shotLbl, shotSub], () => press(i, "sd"), () => press(i, "su"));
    const el = h("div", { class: `ak-pad fb-pad fb-p${i + 1}` }, h("div", { class: "ak-l" }, zone), h("div", { class: "ak-r" }, sw, shot, pass));
    return { el, zone, pass, shot, passSub, shotSub, passLbl, shotLbl };
  }
  const pads = [makePad(0), makePad(1)];
  const col = h("div", { class: "arena-col futbol-col sw-col" }, pads[1].el, wrap,
    h("div", { class: "hint" }, h("span", { class: "kbd" }, "← ↑ → ↓"), " / ", h("span", { class: "kbd" }, "WASD"), L(" koş · ", " run · "),
      h("span", { class: "kbd" }, "J"), L(" pas · ", " pass · "), h("span", { class: "kbd" }, "K"), L(" şut (basılı tut) · ", " shoot (hold) · "),
      h("span", { class: "kbd" }, "L"), L(" oyuncu değiştir", " switch player")),
    h("div", { class: "hint fb-duohint" }, L("İki kişi: ", "Two players: "), h("span", { class: "kbd" }, "WASD F G R"), L(" mavi · ", " blue · "), h("span", { class: "kbd" }, "← ↑ → ↓ J K L"), L(" mercan", " coral")),
    pads[0].el);
  host.stage.append(col);

  const touchVec: [number, number][] = [[0, 0], [0, 0]];
  const sticks = [0, 1].map((i) => floatStick([pads[i].zone, ov[i]], {
    vec: (x, y) => { touchVec[i] = [x, y]; },
    accept: () => canSteer(i),
    tap: () => { if (w.phase === "half") press(i, "pass"); },
  }));
  sticks.forEach((s, i) => { s.rest(pads[i].zone, L("koş", "run")); document.body.append(s.el); host.onExit(() => s.el.remove()); });

  // ---------- controls row ----------
  const modeSeg = segmented<Mode>([["ai", L("Yapay zekâya karşı", "Against the AI")], ["duo", L("İki kişi, tek ekran", "Two players, one screen")], ["watch", L("YZ'yi izle", "Watch the AI")]], mode, (m) => { mode = m; save("futbol.mode", m); newMatch(); });
  const levelSeg = segmented<Level>([["easy", L("Kolay", "Easy")], ["normal", L("Normal", "Normal")], ["hard", L("Zor", "Hard")]], level, (v) => { level = v; save("futbol.level", v); if (role === "solo") newMatch(); });
  const lenSeg = segmented<string>(LENS.map((s) => [String(s), L(`2 × ${s} sn`, `2 × ${s} s`)] as [string, string]), String(halfLen), (v) => { halfLen = Number(v); save("futbol.len", halfLen); if (role === "solo") newMatch(); });
  const tacSeg = segmented<string>([["on", L("Taktik katmanı", "Tactics layer")], ["off", L("Kapalı", "Off")]], showTac ? "on" : "off", (v) => { showTac = v === "on"; save("futbol.tac", showTac); });
  const mapSeg = segmented<string>([["on", L("Pas haritası", "Pass map")], ["off", L("Kapalı", "Off")]], showMap ? "on" : "off", (v) => { showMap = v === "on"; save("futbol.map", showMap); });
  const newBtn = h("button", { class: "btn pri", "data-keep": true, onclick: () => newMatch() }, L("Yeni maç", "New match"));
  host.controls.append(modeSeg, levelSeg, lenSeg, tacSeg, mapSeg, newBtn);
  const sw = sideways(host, { id: "futbol", ratio: LWL / LHL, restart: () => { if (role === "solo") newMatch(); else if (role === "host") party.restart(); }, restartLabel: () => L("Yeni maç", "New match") });

  // ---------- console ----------
  const boardBox = host.section(L("Taktik tahtası", "Tactics board"));
  const board = h("canvas", { class: "fb-board" });
  const bg = hiDpi(board, 300, 196);
  boardBox.append(board, h("p", { class: "fb-cap" }, L(
    "Çizgiler her takımın dizilişi: savunma, orta saha ve forvet yuvaları topla birlikte kayar, top kimdeyse öne ya da geriye çekilir. Yeşil kareler top sahibinin oraya atacağı bir pasın değeri: ne kadar parlaksa pas o kadar güvenli ve tehlikeli.",
    "Lines show each team's shape: the defence, midfield and forward slots slide with the ball and step up or drop off with possession. Green cells are what a pass there would be worth to the player on the ball: brighter is safer and more dangerous.")));
  const decEl = host.section(L("Kararlar", "Decisions"));
  const statEl = host.section(L("Maç", "Match"), "keep");

  // ---------- online ----------
  interface Buf { t: number; s: Snap }
  let snaps: Buf[] = [];
  let lastSnap: Snap | null = null;
  let evSeq = 0, evSeen = 0;
  let evBuf: { seq: number; d: number[]; sent: number }[] = [];
  const lastIn: Input[] = [0, 1, 2, 3].map(() => ({ m: [0, 0], pd: 0, sd: 0, su: 0, sw: 0, pw: 60, hs: 0 }));
  const gin = { pd: 0, sd: 0, su: 0, sw: 0, pw: 60 };
  let gCharging = false, gCharge = 0, sentKey = "", sentT = 0, sendT = 0;
  let pred = { id: -1, x: 0, y: 0, vx: 0, vy: 0 };

  const hooks = {
    start(seats: SeatInfo[], me: number, isHost: boolean) {
      role = isHost ? "host" : "guest";
      mySeat = me;
      humans = seats.map((s) => s.human && (s.on || s.seat === me));
      for (let s = 0; s < 4; s++) lastIn[s] = { m: [0, 0], pd: 0, sd: 0, su: 0, sw: 0, pw: 60, hs: 0 };
      Object.assign(gin, { pd: 0, sd: 0, su: 0, sw: 0, pw: 60 });
      snaps = []; lastSnap = null; evSeen = 0; pred.id = -1;
      if (isHost) newMatch();
      else { w = newWorld(halfLen); brains = newBrains(); finished = false; card.hide(); fit(true); host.status(L("Oda sahibinden maç bekleniyor…", "Waiting for the host's match…")); }
      paintControls();
    },
    roster(seats: SeatInfo[]) {
      if (role === "solo") { if (party.active && !party.isHost) hooks.start(seats, party.mySeat, false); return; }
      humans = seats.map((s) => s.human && (s.on || s.seat === mySeat));
      if (role === "host") syncPilots();
    },
    input(seat: number, d: unknown) {
      const i = readInput(d);
      const pl = pilots.find((p) => p.seat === seat);
      if (!i || !pl) return;
      const prev = lastIn[seat];
      if (i.pd < prev.pd || i.sd < prev.sd || i.su < prev.su || i.sw < prev.sw) { lastIn[seat] = i; return; } // the guest reloaded
      pl.mx = i.m[0] / 100; pl.my = i.m[1] / 100;
      if (i.pd > prev.pd) pl.pass = true;
      if (i.sd > prev.sd) pl.sDown = true;
      if (i.su > prev.su) { pl.sUp = true; pl.power = i.pw / 100; }
      if (i.sw > prev.sw) pl.sw = true;
      lastIn[seat] = i;
    },
    state(d: unknown) { receive(d); },
    exit() { role = "solo"; mySeat = 0; newMatch(); paintControls(); },
  };
  const party = partyPanel(host, "futbol", hooks, {
    intro: () => L("Deneysel: iki ile dört kişi, her biri kendi telefonunda (1'e 1 ya da 2'ye 2). Oda kur, kodu gönder; boş koltuklarda botlar oynar. Maçı senin tarayıcın yönetir; arkadaşların kendi oyuncusunu hemen sürer ama top ekranlarına biraz gecikmeyle gelir.",
      "Experimental: two to four players, each on their own phone (1 v 1 or 2 v 2). Open a room and send the code; bots play the empty seats. Your browser runs the match; friends steer their own player at once, but the ball reaches their screen with a short delay."),
  });

  function syncPilots() {
    const want = humans.map((hu, s) => (hu ? s : -1)).filter((s) => s >= 0);
    pilots = pilots.filter((p) => want.includes(p.seat));
    for (const s of want) if (!pilots.some((p) => p.seat === s)) pilots.push(newPilot(s, (s % 2) as 0 | 1));
  }

  // ---------- geometry ----------
  const portMq = matchMedia("(max-width: 700px) and (orientation: portrait)");
  let port = false;
  const LW = () => (port ? LHL : LWL), LH = () => (port ? LWL : LHL);
  const myTeam = (): number => role === "guest" || role === "host" ? mySeat % 2 : mode === "ai" ? 0 : -1;
  const flipped = () => role === "guest" && mySeat % 2 === 1;
  function mat(): [number, number, number, number, number, number] {
    const f = flipped();
    if (!port) return f ? [-S, 0, 0, -S, (M + PL) * S, (M + PW) * S] : [S, 0, 0, S, M * S, M * S];
    return f ? [0, S, -S, 0, (M + PW) * S, M * S] : [0, -S, S, 0, M * S, (M + PL) * S];
  }
  const toScreen = (x: number, y: number): [number, number] => { const [a, b, c, d, e, f] = mat(); return [a * x + c * y + e, b * x + d * y + f]; };
  function fit(force = false) {
    const want = portMq.matches;
    if (!force && want === port && canvas.width) return;
    port = want;
    g = hiDpi(canvas, LW(), LH());
    col.classList.toggle("port", port);
  }
  host.on("resize", () => fit());
  fit(true);
  const localDuo = () => role === "solo" && mode === "duo";
  function paintControls() {
    const root = document.documentElement;
    root.classList.toggle("fb-duo", localDuo());
    root.classList.toggle("fb-watch", role === "solo" && mode === "watch");
    levelSeg.hidden = role === "guest";
    lenSeg.hidden = role !== "solo";
    modeSeg.hidden = role !== "solo";
    newBtn.hidden = role !== "solo";
    const t0 = localDuo() ? 0 : Math.max(0, myTeam());
    pads[0].el.style.setProperty("--accent", TEAM[t0].col);
    pads[1].el.style.setProperty("--accent", TEAM[1].col);
  }
  host.onExit(() => document.documentElement.classList.remove("fb-duo", "fb-watch"));

  // ---------- input ----------
  const keys = new Set<string>();
  function canSteer(i: number): boolean {
    if (role !== "solo") return i === 0;
    if (mode === "watch") return false;
    return mode === "duo" || i === 0;
  }
  function keyVec(i: number): [number, number] {
    const duo = localDuo();
    const has = (a: string, b: string) => (duo ? keys.has(i === 0 ? b : a) : keys.has(a) || keys.has(b)) ? 1 : 0;
    let x = has("ArrowRight", "KeyD") - has("ArrowLeft", "KeyA"), y = has("ArrowDown", "KeyS") - has("ArrowUp", "KeyW");
    const n = Math.hypot(x, y);
    if (n > 0) { x /= n; y /= n; }
    return [x, y];
  }
  /** pilot i's stick in world axes */
  function stickWorld(i: number): [number, number] {
    let [sx, sy] = touchVec[i];
    const kb = keyVec(i);
    if (kb[0] || kb[1]) [sx, sy] = kb;
    const [a, b, c, d] = mat();
    return [(a * sx + b * sy) / S, (c * sx + d * sy) / S];
  }
  const KEYS_SOLO: Record<string, [number, "pass" | "shoot" | "sw"]> = { KeyJ: [0, "pass"], KeyK: [0, "shoot"], KeyL: [0, "sw"], Space: [0, "shoot"] };
  const KEYS_DUO: Record<string, [number, "pass" | "shoot" | "sw"]> = { KeyF: [0, "pass"], KeyG: [0, "shoot"], KeyR: [0, "sw"], KeyJ: [1, "pass"], KeyK: [1, "shoot"], KeyL: [1, "sw"] };
  const MOVE = ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "KeyW", "KeyA", "KeyS", "KeyD"];
  host.on("keydown", (e) => {
    const el = e.target as HTMLElement | null;
    if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA")) return;
    if (MOVE.includes(e.code)) { keys.add(e.code); e.preventDefault(); return; }
    const b = (localDuo() ? KEYS_DUO : KEYS_SOLO)[e.code];
    if (!b) return;
    e.preventDefault();
    if (e.repeat) return;
    press(b[0], b[1] === "shoot" ? "sd" : b[1]);
  });
  host.on("keyup", (e) => {
    keys.delete(e.code);
    const b = (localDuo() ? KEYS_DUO : KEYS_SOLO)[e.code];
    if (b && b[1] === "shoot") press(b[0], "su");
  });
  host.on("blur", () => { keys.clear(); sticks.forEach((s) => s.cancel()); });

  function localPilot(i: number): Pilot | undefined {
    if (role === "solo") return pilots[i];
    if (role === "host") return i === 0 ? pilots.find((p) => p.seat === 0) : undefined;
    return undefined;
  }
  function press(i: number, what: Btn) {
    if (!canSteer(i) && w.phase !== "half") return;
    if (w.phase === "half") { if (role !== "guest" && what !== "su" && w.phaseT > 0.6) skipHalf = true; return; }
    if (role === "guest") {
      if (i !== 0) return;
      if (what === "pass") gin.pd++;
      else if (what === "sd") { gin.sd++; gCharging = true; gCharge = 0; }
      else if (what === "su") { if (!gCharging) return; gin.su++; gin.pw = Math.round(Math.max(0.2, gCharge) * 100); gCharging = false; gCharge = 0; }
      else gin.sw++;
      guestSend(true);
      return;
    }
    const pl = localPilot(i);
    if (!pl) return;
    if (what === "pass") pl.pass = true;
    else if (what === "sd") pl.sDown = true;
    else if (what === "su") pl.sUp = true;
    else pl.sw = true;
  }

  // ---------- match ----------
  const cfgOf = (team: number): LevelCfg => {
    if (role === "solo" && mode === "ai" && team === 0) return LEVELS[level === "easy" ? "normal" : level];
    return LEVELS[level];
  };
  const controlled = (p: Player) => pilots.some((pl) => pl.ctl === p.id);
  const skillOf = (p: Player) => (controlled(p) ? HUMAN_SKILL : cfgOf(p.team).skill);

  function newMatch() {
    card.hide();
    rand = seeded(newSeed());
    w = newWorld(halfLen);
    brains = newBrains();
    ctx = context(w);
    finished = false; skipHalf = false; acc = 0; matchNo++;
    if (role === "solo") pilots = mode === "ai" ? [newPilot(0, 0)] : mode === "duo" ? [newPilot(0, 0), newPilot(1, 1)] : [];
    else { pilots = []; syncPilots(); }
    rings = []; bits = []; trail = []; nets.forEach((n) => { n.d.fill(0); n.v.fill(0); }); flash = 0; shake = 0;
    paintControls();
    statusLine();
    if (role === "host") sendState();
  }

  function tick() {
    if (role !== "guest") for (let i = 0; i < 2; i++) { const pl = localPilot(i); if (pl) { const [x, y] = stickWorld(i); pl.mx = x; pl.my = y; } }
    ctx = context(w);
    if (w.phase === "play" || w.phase === "kickoff") drivePilots(w, pilots, ctx, rand);
    runBots(w, brains, (p) => !controlled(p), cfgOf, rand, ctx);
    step(w, rand, skillOf);
    for (const e of w.ev) onEvent(e);
    w.ev.length = 0;
    if (w.phase === "goal" && w.phaseT > 2.6) afterGoal(w);
    else if (w.phase === "half" && (w.phaseT > 6 || skipHalf)) { skipHalf = false; secondHalf(w); }
    else if (w.phase === "full" && !finished) finish();
  }

  function onEvent(e: Ev) {
    fx(e);
    if (role === "host") evBuf.push({ seq: ++evSeq, d: [e.k, Math.round(e.x * 10), Math.round(e.y * 10), Math.round(e.v), e.team], sent: 0 });
  }

  function finish() {
    finished = true;
    const [a, b] = w.score, st = w.stats;
    const sub = `${a} – ${b} · ${L("Şut", "Shots")} ${st.shots[0]}–${st.shots[1]} · ${L("Topla oynama", "Possession")} ${possPct(0)}%`;
    const mine = myTeam();
    const again = { label: L("Rövanş", "Rematch"), pri: true, onclick: () => (role === "host" ? party.restart() : newMatch()) };
    if (role === "solo" && mode === "ai") {
      const res = a > b ? "w" : a < b ? "l" : "d";
      bump("futbol", res);
      res === "w" ? sfx.win() : res === "l" ? sfx.lose() : sfx.draw();
      const acts = [again];
      const idx = LEVEL_KEYS.indexOf(level);
      if (res === "w" && idx < 2) acts.push({ label: L("Bir üst seviye", "Next level"), pri: false, onclick: () => { (levelSeg.querySelector(`[data-v="${LEVEL_KEYS[idx + 1]}"]`) as HTMLButtonElement | null)?.click(); } });
      const r = record("futbol");
      card.show({ title: res === "w" ? L("Kazandın!", "You win!") : res === "l" ? L("Yapay zekâ kazandı", "The AI wins") : L("Berabere", "A draw"), sub: `${sub} · ${L("Rekorun", "Your record")} ${r.w}–${r.d}–${r.l}`, tone: res === "w" ? "good" : res === "l" ? "bad" : "warn", icon: res === "w" ? ICON.trophy : res === "l" ? ICON.cross : ICON.even, actions: acts });
    } else if (mine < 0) {
      sfx.win();
      const title = a === b ? L("Berabere", "A draw") : L(`${TEAM[a > b ? 0 : 1].name()} kazandı`, `${TEAM[a > b ? 0 : 1].name()} win`);
      card.show({ title, sub, tone: a === b ? "warn" : "good", icon: a === b ? ICON.even : ICON.trophy, actions: [again] });
    } else {
      const my = w.score[mine], th = w.score[1 - mine];
      my > th ? sfx.win() : my < th ? sfx.lose() : sfx.draw();
      card.show({
        title: my > th ? L("Kazandınız!", "You win!") : my < th ? L("Kaybettiniz", "You lost") : L("Berabere", "A draw"),
        sub: role === "guest" ? `${sub} · ${L("Rövanşı oda sahibi başlatır.", "The host starts a rematch.")}` : sub,
        tone: my > th ? "good" : my < th ? "bad" : "warn", icon: my > th ? ICON.trophy : my < th ? ICON.cross : ICON.even, actions: role === "host" ? [again] : [],
      });
    }
    statusLine();
  }

  const possPct = (t: number) => { const s = w.stats.poss[0] + w.stats.poss[1]; return s > 0 ? Math.round((w.stats.poss[t] / s) * 100) : 50; };
  const clockText = () => { const left = Math.max(0, Math.ceil(w.halfLen - w.clock)); return `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`; };
  function statusLine() {
    const [a, b] = w.score;
    const what = w.phase === "goal" ? " · " + L("GOL!", "GOAL!") : w.phase === "half" ? " · " + L("Devre arası", "Half time") : w.phase === "full" ? " · " + L("Maç bitti", "Full time") : `<span class="fb-clk"> · ${w.half}${L("Y", "H")} ${clockText()}</span>`;
    const tone = w.phase === "full" && myTeam() >= 0 ? (w.score[myTeam()] > w.score[1 - myTeam()] ? "good" : w.score[myTeam()] < w.score[1 - myTeam()] ? "bad" : "warn") : "";
    host.status(`<span style="color:${TEAM[0].col}">${TEAM[0].short()}</span> <b>${a}</b> – <b>${b}</b> <span style="color:${TEAM[1].col}">${TEAM[1].short()}</span>${what}`, tone);
  }

  // ---------- online: host ----------
  function sendState() {
    const list = evBuf.filter((e) => e.sent < 3);
    const ctl = [0, 1, 2, 3].map((s) => pilots.find((p) => p.seat === s)?.ctl ?? -1);
    const ch = [0, 1, 2, 3].map((s) => { const p = pilots.find((q) => q.seat === s); return p && p.charging ? p.charge : 0; });
    party.sendState(snapshot(w, brains, ctl, list.flatMap((e) => e.d), list.length ? list[0].seq : evSeq + 1, ch));
    list.forEach((e) => e.sent++);
    evBuf = evBuf.filter((e) => e.sent < 3);
  }

  // ---------- online: guest ----------
  function receive(d: unknown) {
    if (role !== "guest") return;
    const s = readSnap(d, 2 * N);
    if (!s) return;
    if (lastSnap && s.t < lastSnap.t - 100) snaps = []; // a new match
    snaps.push({ t: performance.now(), s });
    if (snaps.length > 24) snaps.shift();
    const wasPhase = w.phase;
    applySnap(w, s, brains);
    halfLen = s.hl;
    for (let j = 0; j * 5 < s.e.length; j++) {
      const seq = s.en + j;
      if (seq <= evSeen) continue;
      evSeen = seq;
      fx({ k: s.e[j * 5], x: s.e[j * 5 + 1] / 10, y: s.e[j * 5 + 2] / 10, v: s.e[j * 5 + 3], team: s.e[j * 5 + 4] });
    }
    if (w.phase === "full" && !finished) finish();
    else if (w.phase !== "full" && finished) { finished = false; card.hide(); }
    if (!lastSnap || wasPhase !== w.phase) statusLine();
    lastSnap = s;
  }
  function guestSend(force = false) {
    const now = performance.now();
    const [x, y] = stickWorld(0);
    const m = [Math.round(x * 100), Math.round(y * 100)];
    const key = `${m[0]},${m[1]},${gin.pd},${gin.sd},${gin.su},${gin.sw}`;
    if (!force && (now - sentT < 40 || (key === sentKey && now - sentT < 300))) return;
    sentKey = key; sentT = now;
    party.sendInput({ m, pd: gin.pd, sd: gin.sd, su: gin.su, sw: gin.sw, pw: gin.pw, hs: gCharging ? 1 : 0 } satisfies Input);
  }
  function guestFrame(dt: number, now: number) {
    guestSend();
    if (gCharging) gCharge = Math.min(1, gCharge + dt / 0.85);
    if (!snaps.length || !lastSnap) return;
    // draw the world ~110 ms in the past, between two snapshots
    const rt = now - 110;
    let a = snaps[0], b = snaps[snaps.length - 1];
    for (let i = 0; i < snaps.length - 1; i++) if (snaps[i].t <= rt && snaps[i + 1].t >= rt) { a = snaps[i]; b = snaps[i + 1]; break; }
    const k = b.t > a.t ? Math.max(0, Math.min(1, (rt - a.t) / (b.t - a.t))) : 1;
    const A = positions(a.s, 2 * N), B = positions(b.s, 2 * N);
    w.players.forEach((p, i) => {
      const jump = Math.hypot(B.px[i] - A.px[i], B.py[i] - A.py[i]) > 4;
      p.x = jump ? B.px[i] : A.px[i] + (B.px[i] - A.px[i]) * k;
      p.y = jump ? B.py[i] : A.py[i] + (B.py[i] - A.py[i]) * k;
    });
    const bj = Math.hypot(B.bx - A.bx, B.by - A.by) > 7;
    w.ball.x = bj ? B.bx : A.bx + (B.bx - A.bx) * k; w.ball.y = bj ? B.by : A.by + (B.by - A.by) * k; w.ball.z = bj ? B.bz : A.bz + (B.bz - A.bz) * k;
    w.ball.vx = lastSnap.b[3] / 10; w.ball.vy = lastSnap.b[4] / 10;
    // my own player runs on my input at once; the host's position pulls it back if they drift apart
    const ctl = lastSnap.ct[mySeat] ?? -1;
    if (ctl >= 0 && (w.phase === "play")) {
      const p = w.players[ctl];
      const Lp = positions(lastSnap, 2 * N);
      const hx = Lp.px[ctl] + p.vx * 0.12, hy = Lp.py[ctl] + p.vy * 0.12;
      if (pred.id !== ctl) pred = { id: ctl, x: hx, y: hy, vx: p.vx, vy: p.vy };
      const [sx, sy] = stickWorld(0);
      const top = (w.ball.owner === ctl ? DRIBBLE : RUN) * (p.state === "run" || p.state === "hold" ? 1 : 0);
      let ax = (sx * top - pred.vx) / dt, ay = (sy * top - pred.vy) / dt;
      const am = Math.hypot(ax, ay);
      if (am > ACC) { ax *= ACC / am; ay *= ACC / am; }
      if (p.state === "run") { pred.vx += ax * dt; pred.vy += ay * dt; } else { pred.vx = p.vx; pred.vy = p.vy; }
      pred.x = Math.max(0.5, Math.min(PL - 0.5, pred.x + pred.vx * dt));
      pred.y = Math.max(0.5, Math.min(PW - 0.5, pred.y + pred.vy * dt));
      const err = Math.hypot(hx - pred.x, hy - pred.y);
      if (err > 3.2) { pred.x = hx; pred.y = hy; }
      else { const c = Math.min(1, dt * (2 + err * 2)); pred.x += (hx - pred.x) * c; pred.y += (hy - pred.y) * c; }
      p.x = pred.x; p.y = pred.y;
      if (Math.hypot(sx, sy) > 0.2) { const n = Math.hypot(sx, sy); p.fx = sx / n; p.fy = sy / n; }
      if (w.ball.owner === ctl) { w.ball.x = p.x + p.fx * 0.9; w.ball.y = p.y + p.fy * 0.9; w.ball.z = 0; }
    } else pred.id = -1;
    if (w.phase === "play" && now - statusT > 500) { statusT = now; statusLine(); }
  }
  let statusT = 0;

  // ---------- effects ----------
  let rings: Ring[] = [], bits: Bit[] = [], trail: { x: number; y: number; z: number }[] = [];
  let flash = 0, flashTeam = 0, shake = 0;
  const NN = 12;
  const nets = [0, 1].map(() => ({ d: new Float32Array(NN), v: new Float32Array(NN) }));
  const ring = (x: number, y: number, r1: number, col: string, max = 0.35) => { if (rings.length < 40) rings.push({ x, y, r0: 0.3, r1, t: 0, max, col }); };
  function fx(e: Ev) {
    const mine = myTeam();
    switch (e.k) {
      case EV.KICK: sfx.move(); ring(e.x, e.y, 1.1, "rgba(255,255,255,.55)"); break;
      case EV.SHOT: sfx.capture(); ring(e.x, e.y, 2, "rgba(255,255,255,.8)", 0.45); shake = Math.max(shake, 0.25); if (e.team === mine) navigator.vibrate?.(14); break;
      case EV.BOUNCE: if (e.v > 7) sfx.tick(); break;
      case EV.POST: sfx.lock(); ring(e.x, e.y, 1.6, "#ffffff", 0.4); shake = Math.max(shake, 0.5); break;
      case EV.TACKLE:
        sfx.flip();
        for (let i = 0; i < 8; i++) { const a = Math.random() * Math.PI * 2, v = 2 + Math.random() * 4; bits.push({ x: e.x, y: e.y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, t: 0, max: 0.35 + Math.random() * 0.3, col: i % 2 ? "#3c8a52" : "#9fd9a8" }); }
        if (e.team === mine) navigator.vibrate?.(18);
        break;
      case EV.SAVE: sfx.flag(); ring(e.x, e.y, 1.8, TEAM[e.team]?.gk ?? "#fff", 0.45); break;
      case EV.CATCH: sfx.shift(); break;
      case EV.TOUCH: if (e.v > 9) sfx.shift(); break;
      case EV.NET: { const gI = e.x < PL / 2 ? 0 : 1; const idx = Math.max(0, Math.min(NN - 1, Math.round(((e.y - (PW / 2 - GOAL_W / 2)) / GOAL_W) * (NN - 1)))); nets[gI].v[idx] += Math.min(14, e.v) * 0.9; break; }
      case EV.GOAL: {
        flash = 1; flashTeam = e.team; shake = 1;
        const gI = e.team === 0 ? 1 : 0;
        const idx = Math.max(0, Math.min(NN - 1, Math.round(((e.y - (PW / 2 - GOAL_W / 2)) / GOAL_W) * (NN - 1))));
        nets[gI].v[idx] += Math.min(16, e.v) * 0.8;
        if (mine < 0) sfx.clear(3);
        else if (e.team === mine) { sfx.clear(3); navigator.vibrate?.([30, 40, 60]); }
        else { sfx.drop(); navigator.vibrate?.(60); }
        statusLine();
        break;
      }
      case EV.WHISTLE: sfx.point(); statusLine(); break;
    }
  }
  function stepNets(dt: number) {
    for (const n of nets) {
      for (let i = 0; i < NN; i++) {
        const lap = (i > 0 ? n.d[i - 1] : 0) + (i < NN - 1 ? n.d[i + 1] : 0) - 2 * n.d[i];
        n.v[i] += (-70 * n.d[i] + 40 * lap - 5 * n.v[i]) * dt;
      }
      for (let i = 0; i < NN; i++) n.d[i] = Math.max(-0.2, Math.min(1.4, n.d[i] + n.v[i] * dt * 0.1));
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
  // The pitch, drawn once in world units (metres × S), with the margin.
  const pitch = layer(LWL, LHL, (c) => {
    c.fillStyle = "#06100b"; c.fillRect(0, 0, LWL, LHL);
    c.scale(S, S); c.translate(M, M);
    // boards around the cage
    c.fillStyle = "#0b1712"; c.beginPath(); c.roundRect(-0.9, -0.9, PL + 1.8, PW + 1.8, 1.4); c.fill();
    // grass with mowing stripes
    c.save(); c.beginPath(); c.roundRect(0, 0, PL, PW, 0.9); c.clip();
    for (let i = 0; i * 4 < PL; i++) { c.fillStyle = i % 2 ? "#0f3823" : "#11402a"; c.fillRect(i * 4, 0, 4, PW); }
    const vg = c.createRadialGradient(PL / 2, PW / 2, 4, PL / 2, PW / 2, PL * 0.62);
    vg.addColorStop(0, "rgba(120,255,170,.05)"); vg.addColorStop(1, "rgba(0,0,0,.32)");
    c.fillStyle = vg; c.fillRect(0, 0, PL, PW);
    c.restore();
    // lines
    c.strokeStyle = "rgba(235,255,240,.5)"; c.lineWidth = 0.12;
    c.beginPath(); c.roundRect(0.06, 0.06, PL - 0.12, PW - 0.12, 0.85); c.stroke();
    c.beginPath(); c.moveTo(PL / 2, 0); c.lineTo(PL / 2, PW); c.stroke();
    c.beginPath(); c.arc(PL / 2, PW / 2, CIRCLE, 0, Math.PI * 2); c.stroke();
    c.fillStyle = "rgba(235,255,240,.6)"; c.beginPath(); c.arc(PL / 2, PW / 2, 0.18, 0, Math.PI * 2); c.fill();
    for (const side of [0, 1]) {
      const x0 = side ? PL : 0, dir = side ? -1 : 1;
      // the keeper's area: a D around the goal
      c.beginPath();
      const r = 3.2;
      c.moveTo(x0, PW / 2 - BOX_W / 2);
      c.lineTo(x0 + dir * (BOX_D - r), PW / 2 - BOX_W / 2);
      c.arcTo(x0 + dir * BOX_D, PW / 2 - BOX_W / 2, x0 + dir * BOX_D, PW / 2 - BOX_W / 2 + r, r);
      c.lineTo(x0 + dir * BOX_D, PW / 2 + BOX_W / 2 - r);
      c.arcTo(x0 + dir * BOX_D, PW / 2 + BOX_W / 2, x0 + dir * (BOX_D - r), PW / 2 + BOX_W / 2, r);
      c.lineTo(x0, PW / 2 + BOX_W / 2);
      c.stroke();
      c.beginPath(); c.arc(x0 + dir * 6, PW / 2, 0.14, 0, Math.PI * 2); c.fill();
      c.fillStyle = "rgba(235,255,240,.6)";
    }
    // corner arcs
    c.strokeStyle = "rgba(235,255,240,.4)";
    for (const [x, y, a] of [[0, 0, 0], [PL, 0, Math.PI / 2], [PL, PW, Math.PI], [0, PW, -Math.PI / 2]] as const) { c.beginPath(); c.arc(x, y, 1, a, a + Math.PI / 2); c.stroke(); }
    // the boards' light strip
    c.strokeStyle = "rgba(130,255,190,.16)"; c.lineWidth = 0.09;
    c.beginPath(); c.roundRect(-0.5, -0.5, PL + 1, PW + 1, 1.2); c.stroke();
    // goal mouths: dark holes in the boards
    for (const side of [0, 1]) {
      const x0 = side ? PL : -GOAL_D;
      c.fillStyle = "#040806"; c.fillRect(x0, PW / 2 - GOAL_W / 2, GOAL_D, GOAL_W);
    }
  });
  const glows = new Map<string, HTMLCanvasElement>();
  const glow = (col: string) => {
    let c = glows.get(col);
    if (!c) { c = layer(64, 64, (x) => { const gr = x.createRadialGradient(32, 32, 0, 32, 32, 32); gr.addColorStop(0, col); gr.addColorStop(1, "rgba(0,0,0,0)"); x.fillStyle = gr; x.fillRect(0, 0, 64, 64); }); glows.set(col, c); }
    return c;
  };

  function setWorld(ox = 0, oy = 0) {
    const [a, b, c, d, e, f] = mat();
    g.setTransform(a * dpr, b * dpr, c * dpr, d * dpr, (e + ox) * dpr, (f + oy) * dpr);
  }
  function drawNet(side: number) {
    const n = nets[side], x0 = side ? PL : 0, dir = side ? 1 : -1;
    const y0 = PW / 2 - GOAL_W / 2;
    g.strokeStyle = "rgba(230,240,255,.32)"; g.lineWidth = 0.05;
    const back = (i: number) => x0 + dir * (GOAL_D + n.d[i] * 0.5);
    for (const k of [0.33, 0.66, 1]) {
      g.beginPath();
      for (let i = 0; i < NN; i++) { const x = x0 + (back(i) - x0) * k, y = y0 + (GOAL_W * i) / (NN - 1); i ? g.lineTo(x, y) : g.moveTo(x, y); }
      g.stroke();
    }
    for (let i = 0; i < NN; i++) { const y = y0 + (GOAL_W * i) / (NN - 1); g.beginPath(); g.moveTo(x0, y); g.lineTo(back(i), y); g.stroke(); }
  }
  function drawGoalFrame(side: number) {
    const x0 = side ? PL : 0;
    g.strokeStyle = "#f4f7ff"; g.lineWidth = 0.16; g.lineCap = "round";
    g.beginPath(); g.moveTo(x0, PW / 2 - GOAL_W / 2); g.lineTo(x0, PW / 2 + GOAL_W / 2); g.stroke();
    g.fillStyle = "#ffffff";
    for (const y of [PW / 2 - GOAL_W / 2, PW / 2 + GOAL_W / 2]) { g.beginPath(); g.arc(x0, y, 0.16, 0, Math.PI * 2); g.fill(); }
  }

  /** Text upright on screen at a world point. */
  function label(txt: string, x: number, y: number, size: number, col: string, dy = 0, bgCol?: string) {
    const [sx, sy] = toScreen(x, y);
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.font = `700 ${size}px ui-monospace, Menlo, monospace`; g.textAlign = "center"; g.textBaseline = "middle";
    if (bgCol) { const tw = g.measureText(txt).width + size * 0.8; g.fillStyle = bgCol; g.beginPath(); g.roundRect(sx - tw / 2, sy + dy - size * 0.72, tw, size * 1.44, size * 0.72); g.fill(); }
    g.fillStyle = col; g.fillText(txt, sx, sy + dy);
  }

  // pass-value map for the player on the ball, refreshed a few times a second
  const MAPX = 16, MAPY = 10;
  let passMap: Float32Array | null = null, passMapT = 0, passMapOwner = -1;
  function refreshPassMap(now: number) {
    const o = w.ball.owner;
    if (o < 0) { passMap = null; passMapOwner = -1; return; }
    if (now - passMapT < 160 && o === passMapOwner && passMap) return;
    passMapT = now; passMapOwner = o;
    const p = w.players[o];
    passMap = new Float32Array(MAPX * MAPY);
    for (let j = 0; j < MAPY; j++) for (let i = 0; i < MAPX; i++) {
      const x = ((i + 0.5) / MAPX) * PL, y = ((j + 0.5) / MAPY) * PW;
      passMap[j * MAPX + i] = Math.hypot(x - p.x, y - p.y) < 2.5 ? NaN : passEval(w, p, null, x, y, false).score;
    }
  }

  function marks(): { id: number; text: string; col: string; charge: number; team: number }[] {
    const out: { id: number; text: string; col: string; charge: number; team: number }[] = [];
    if (role === "guest") {
      if (!lastSnap) return out;
      lastSnap.ct.forEach((id, seat) => { if (id >= 0) out.push({ id, team: seat % 2, text: seat === mySeat ? L("SEN", "YOU") : "P" + (seat + 1), col: seat === mySeat ? "#ffffff" : TEAM[seat % 2].col, charge: seat === mySeat ? (gCharging ? gCharge : 0) : (lastSnap!.ch[seat] ?? 0) / 100 }); });
      return out;
    }
    for (const pl of pilots) {
      if (pl.ctl < 0) continue;
      const text = role === "host" ? (pl.seat === 0 ? L("SEN", "YOU") : "P" + (pl.seat + 1)) : mode === "duo" ? "P" + (pl.seat + 1) : L("SEN", "YOU");
      out.push({ id: pl.ctl, team: pl.team, text, col: role === "host" && pl.seat !== 0 ? TEAM[pl.team].col : "#ffffff", charge: pl.charging ? pl.charge : 0 });
    }
    return out;
  }

  function draw(now: number, dt: number) {
    const scale = (canvas.clientWidth || LW()) / LW();
    const fz = (px: number) => Math.max(px, px * 0.75 / Math.max(0.35, scale), 9.5 / Math.max(0.35, scale));
    let ox = 0, oy = 0;
    if (shake > 0) { shake = Math.max(0, shake - dt * 2.4); ox = (Math.random() - 0.5) * 7 * shake; oy = (Math.random() - 0.5) * 7 * shake; }
    stepNets(dt);
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = "#06100b"; g.fillRect(0, 0, LW(), LH());
    setWorld(ox, oy);
    g.drawImage(pitch, -M, -M, PL + 2 * M, PW + 2 * M);
    drawNet(0); drawNet(1);

    // pass map
    if (showMap) {
      refreshPassMap(now);
      if (passMap) {
        const cw = PL / MAPX, ch = PW / MAPY;
        for (let j = 0; j < MAPY; j++) for (let i = 0; i < MAPX; i++) {
          const v = passMap[j * MAPX + i];
          if (!(v === v)) continue;
          const k = Math.max(-1, Math.min(1, v * 3.2));
          g.fillStyle = k >= 0 ? `rgba(110,255,160,${0.04 + 0.42 * k})` : `rgba(255,80,110,${0.03 + 0.16 * -k})`;
          g.fillRect(i * cw + 0.08, j * ch + 0.08, cw - 0.16, ch - 0.16);
        }
      }
    }
    // tactics layer: each team's shape and the bots' targets
    const playing = w.phase === "play" || w.phase === "kickoff";
    if (showTac && playing) {
      for (const t of [0, 1]) {
        const poss = ctx.poss[t];
        const sl = w.players.filter((p) => p.team === t).map((p) => slot(w, p, poss));
        g.strokeStyle = TEAM[t].col + "66"; g.lineWidth = 0.09; g.setLineDash([0.5, 0.45]);
        g.beginPath(); g.moveTo(sl[1].x, sl[1].y); g.lineTo(sl[2].x, sl[2].y); g.lineTo(sl[3].x, sl[3].y); g.lineTo(sl[1].x, sl[1].y); g.moveTo(sl[3].x, sl[3].y); g.lineTo(sl[4].x, sl[4].y); g.stroke();
        g.setLineDash([]);
        g.fillStyle = TEAM[t].col + "55";
        for (const s of sl.slice(1)) { g.beginPath(); g.arc(s.x, s.y, 0.28, 0, Math.PI * 2); g.fill(); }
      }
      if (role !== "guest") for (const p of w.players) {
        if (controlled(p)) continue;
        const br = brains[p.id];
        if (!["support", "run", "mark", "cover", "press", "chase", "receive", "dribble", "hold"].includes(br.act)) continue;
        g.strokeStyle = TEAM[p.team].col + "70"; g.lineWidth = 0.06; g.setLineDash([0.25, 0.35]);
        g.beginPath(); g.moveTo(p.x, p.y); g.lineTo(br.tx, br.ty); g.stroke(); g.setLineDash([]);
      }
    }

    // players: shadows first
    g.fillStyle = "rgba(0,0,0,.35)";
    for (const p of w.players) { g.beginPath(); g.ellipse(p.x + 0.22, p.y + 0.28, R * 1.02, R * 0.8, 0, 0, Math.PI * 2); g.fill(); }
    const mk = marks();
    const b = w.ball;
    // the carrier's halo
    if (b.owner >= 0) { const p = w.players[b.owner]; g.drawImage(glow(TEAM[p.team].col + "55"), p.x - 2.2, p.y - 2.2, 4.4, 4.4); }
    for (const p of w.players) drawPlayer(p, mk.find((m) => m.id === p.id));
    // ball: shadow on the grass, a trail when it flies, the ball lifted by its height
    const sp = Math.hypot(b.vx, b.vy);
    if (playing || w.phase === "goal") { trail.push({ x: b.x, y: b.y, z: b.z }); if (trail.length > 10) trail.shift(); }
    g.fillStyle = "rgba(0,0,0,.4)";
    g.beginPath(); g.ellipse(b.x + 0.12 + b.z * 0.35, b.y + 0.16 + b.z * 0.45, 0.3, 0.24, 0, 0, Math.PI * 2); g.fill();
    if (sp > 9 && b.owner < 0 && trail.length > 2) {
      g.lineCap = "round";
      for (let i = 1; i < trail.length; i++) {
        const k = i / trail.length;
        g.strokeStyle = `rgba(255,255,255,${0.28 * k})`; g.lineWidth = 0.42 * k;
        g.beginPath(); g.moveTo(trail[i - 1].x, trail[i - 1].y - trail[i - 1].z * 0.25); g.lineTo(trail[i].x, trail[i].y - trail[i].z * 0.25); g.stroke();
      }
    }
    const br = 0.42 * (1 + b.z * 0.16);
    const bx = b.x, by = b.y - b.z * 0.25;
    g.drawImage(glow("rgba(255,255,255,.35)"), bx - br * 2.6, by - br * 2.6, br * 5.2, br * 5.2);
    g.fillStyle = "#f7f9ff"; g.beginPath(); g.arc(bx, by, br, 0, Math.PI * 2); g.fill();
    g.fillStyle = "#1b2230";
    const spin = (w.time * sp * 0.9) % (Math.PI * 2);
    for (let i = 0; i < 3; i++) { const a = spin + (i * Math.PI * 2) / 3; g.beginPath(); g.arc(bx + Math.cos(a) * br * 0.5, by + Math.sin(a) * br * 0.5, br * 0.26, 0, Math.PI * 2); g.fill(); }
    g.strokeStyle = "rgba(0,0,0,.35)"; g.lineWidth = 0.04; g.beginPath(); g.arc(bx, by, br, 0, Math.PI * 2); g.stroke();
    drawGoalFrame(0); drawGoalFrame(1);
    // rings and bits
    for (const r of rings) {
      r.t += dt;
      const k = r.t / r.max;
      g.globalAlpha = Math.max(0, 1 - k);
      g.strokeStyle = r.col; g.lineWidth = 0.08;
      g.beginPath(); g.arc(r.x, r.y, r.r0 + (r.r1 - r.r0) * Math.sqrt(k), 0, Math.PI * 2); g.stroke();
    }
    g.globalAlpha = 1;
    rings = rings.filter((r) => r.t < r.max);
    for (const q of bits) { q.t += dt; q.x += q.vx * dt; q.y += q.vy * dt; q.vx *= 0.9; q.vy *= 0.9; g.globalAlpha = Math.max(0, 1 - q.t / q.max); g.fillStyle = q.col; g.fillRect(q.x - 0.07, q.y - 0.07, 0.14, 0.14); }
    g.globalAlpha = 1;
    bits = bits.filter((q) => q.t < q.max);
    // goal flash at the net
    if (flash > 0) {
      flash = Math.max(0, flash - dt * 0.7);
      const gx = flashTeam === 0 ? PL : 0;
      g.globalAlpha = flash * 0.9;
      g.drawImage(glow(TEAM[flashTeam].col), gx - 9, PW / 2 - 9, 18, 18);
      g.globalAlpha = 1;
    }

    // ---- screen-space text ----
    const small = scale < 0.7;
    for (const p of w.players) {
      const m = mk.find((x) => x.id === p.id);
      if (!small || p.role === "gk") label(String(p.num), p.x, p.y, fz(10), p.role === "gk" ? "#14161f" : "rgba(255,255,255,.92)", 0.5);
      if (m) label(m.text, p.x, p.y, fz(10), "#07060f", -(R * S + fz(10) * 0.9), m.col);
      else if (showTac && playing && !small && p.role !== "gk") label(ACT_NAME[brains[p.id].act]().toUpperCase(), p.x, p.y, fz(8.5), TEAM[p.team].col, -(R * S + 9), "rgba(5,10,8,.66)");
    }
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (!port) scoreBug(fz);
    phaseCards(now, fz);
  }

  function drawPlayer(p: Player, mark?: { text: string; col: string; charge: number }) {
    const t = TEAM[p.team];
    const body = p.role === "gk" ? t.gk : t.col;
    g.save();
    g.translate(p.x, p.y);
    const ang = Math.atan2(p.fy, p.fx);
    g.rotate(ang);
    if (p.state === "down" || p.state === "slide" || p.state === "dive") g.scale(1.35, 0.72);
    if (mark) {
      g.strokeStyle = mark.col; g.lineWidth = 0.11;
      g.beginPath(); g.arc(0, 0, R + 0.32, 0, Math.PI * 2); g.stroke();
      // a pointer showing where you face
      g.fillStyle = mark.col; g.beginPath(); g.moveTo(R + 0.62, 0); g.lineTo(R + 0.34, -0.26); g.lineTo(R + 0.34, 0.26); g.fill();
      if (mark.charge > 0) {
        g.strokeStyle = "#ffd23f"; g.lineWidth = 0.22;
        g.beginPath(); g.arc(0, 0, R + 0.62, -Math.PI / 2 - ang, -Math.PI / 2 - ang + Math.PI * 2 * mark.charge); g.stroke();
      }
    }
    // shirt
    g.fillStyle = body;
    g.beginPath(); g.ellipse(0, 0, R * 0.86, R, 0, 0, Math.PI * 2); g.fill();
    g.strokeStyle = p.role === "gk" ? "rgba(0,0,0,.35)" : t.deep; g.lineWidth = 0.1; g.stroke();
    // shoulders' shading and the head
    g.fillStyle = "rgba(255,255,255,.18)"; g.beginPath(); g.ellipse(-0.08, -0.18, R * 0.5, R * 0.42, 0, 0, Math.PI * 2); g.fill();
    g.fillStyle = "#151a24"; g.beginPath(); g.arc(0.08, 0, R * 0.36, 0, Math.PI * 2); g.fill();
    g.fillStyle = "rgba(255,255,255,.14)"; g.beginPath(); g.arc(0.0, -0.07, R * 0.16, 0, Math.PI * 2); g.fill();
    // a small nose of colour where he faces
    g.fillStyle = p.role === "gk" ? t.col : "#ffffff";
    g.beginPath(); g.arc(R * 0.78, 0, 0.13, 0, Math.PI * 2); g.fill();
    g.restore();
  }

  function scoreBug(fz: (px: number) => number) {
    const fs = fz(13);
    const [a, b] = w.score;
    const t0 = TEAM[0].short(), t1 = TEAM[1].short();
    g.font = `800 ${fs}px ui-monospace, Menlo, monospace`; g.textBaseline = "middle"; g.textAlign = "left";
    const parts = [t0, ` ${a}–${b} `, t1, `  ${w.half}${L("Y", "H")} ${clockText()}`];
    const ws = parts.map((s) => g.measureText(s).width);
    const pad = fs * 0.6, chip = fs * 0.5;
    const tw = ws.reduce((s, x) => s + x, 0) + pad * 2 + chip * 2 + 8;
    const x0 = 8, y0 = 6, hh = fs * 1.7;
    g.fillStyle = "rgba(4,8,6,.78)"; g.beginPath(); g.roundRect(x0, y0, tw, hh, hh / 2); g.fill();
    g.strokeStyle = "rgba(255,255,255,.1)"; g.lineWidth = 1; g.stroke();
    let x = x0 + pad;
    const cy = y0 + hh / 2;
    g.fillStyle = TEAM[0].col; g.beginPath(); g.arc(x + chip / 2, cy, chip / 2, 0, Math.PI * 2); g.fill(); x += chip + 4;
    g.fillStyle = TEAM[0].col; g.fillText(t0, x, cy); x += ws[0];
    g.fillStyle = "#f4f7ff"; g.fillText(parts[1], x, cy); x += ws[1];
    g.fillStyle = TEAM[1].col; g.fillText(t1, x, cy); x += ws[2] + 4;
    g.beginPath(); g.arc(x + chip / 2, cy, chip / 2, 0, Math.PI * 2); g.fill(); x += chip;
    g.fillStyle = w.clock > w.halfLen - 10 && w.phase === "play" ? "#ffd23f" : "rgba(244,247,255,.72)"; g.fillText(parts[3], x, cy);
  }

  function band(title: string, sub: string, col: string, alpha: number, fz: (px: number) => number, big = 46) {
    const cx = LW() / 2, cy = LH() / 2;
    g.globalAlpha = alpha;
    const hh = fz(big) * 2.3;
    const gr = g.createLinearGradient(0, cy - hh / 2, 0, cy + hh / 2);
    gr.addColorStop(0, "rgba(4,8,6,0)"); gr.addColorStop(0.25, "rgba(4,8,6,.82)"); gr.addColorStop(0.75, "rgba(4,8,6,.82)"); gr.addColorStop(1, "rgba(4,8,6,0)");
    g.fillStyle = gr; g.fillRect(0, cy - hh / 2, LW(), hh);
    g.fillStyle = col; g.fillRect(cx - 40, cy - hh * 0.34, 80, 2);
    g.textAlign = "center"; g.textBaseline = "middle";
    g.font = `900 ${fz(big)}px system-ui, sans-serif`; g.fillStyle = "#f6f8ff"; g.fillText(title, cx, cy - fz(big) * 0.12);
    g.font = `700 ${fz(13)}px ui-monospace, Menlo, monospace`; g.fillStyle = col; g.fillText(sub, cx, cy + fz(big) * 0.68);
    g.globalAlpha = 1;
  }
  function phaseCards(now: number, fz: (px: number) => number) {
    if (w.phase === "goal") {
      const t = w.phaseT, a = Math.min(1, t / 0.2) * (t > 2.25 ? Math.max(0, (2.6 - t) / 0.35) : 1);
      const lg = w.lastGoal, by = lg.by >= 0 ? w.players[lg.by] : null;
      const own = by && by.team !== lg.team;
      const who = by ? (own ? L(`Kendi kalesine · #${by.num}`, `Own goal · #${by.num}`) : `#${by.num} · ${TEAM[lg.team].name()}`) : TEAM[lg.team].name();
      band(L("GOL", "GOAL"), `${who.toUpperCase()}  ${w.score[0]}–${w.score[1]}`, TEAM[Math.max(0, lg.team)].col, a, fz, 52 + 8 * Math.max(0, 1 - t * 3));
    } else if (w.phase === "half") {
      const st = w.stats;
      band(L("DEVRE ARASI", "HALF TIME"), `${w.score[0]}–${w.score[1]} · ${L("TOP", "POSS")} ${possPct(0)}–${possPct(1)}% · ${L("ŞUT", "SHOTS")} ${st.shots[0]}–${st.shots[1]}`, "#ffd23f", Math.min(1, w.phaseT / 0.3), fz, 36);
      if (role !== "guest" && w.phaseT > 0.8) {
        g.globalAlpha = 0.55 + 0.3 * Math.sin(now / 300);
        g.font = `600 ${fz(12)}px system-ui, sans-serif`; g.fillStyle = "#e8f6ee"; g.textAlign = "center";
        g.fillText(isTouch() ? L("devam için dokun", "tap to continue") : L("devam için J ya da Space", "J or Space to continue"), LW() / 2, LH() / 2 + fz(36) * 1.6);
        g.globalAlpha = 1;
      }
    } else if (w.phase === "kickoff") {
      const first = w.half === 1 && w.score[0] + w.score[1] === 0;
      const txt = w.half === 2 && w.clock < 0.01 ? L("2. YARI", "2ND HALF") : L("BAŞLAMA", "KICK-OFF");
      g.globalAlpha = Math.max(0, Math.min(1, (0.9 - w.phaseT) / 0.3));
      label(txt, PL / 2, PW / 2, fz(12), "#07060f", -fz(30), "rgba(244,247,255,.92)");
      g.globalAlpha = 1;
      if (first && role === "solo" && mode !== "watch" && matchNo <= 1) {
        g.setTransform(dpr, 0, 0, dpr, 0, 0);
        g.font = `600 ${fz(12)}px system-ui, sans-serif`; g.fillStyle = "rgba(232,246,238,.85)"; g.textAlign = "center";
        g.fillText(isTouch() ? L("koşmak için sürükle · PAS · ŞUT'u basılı tut, bırak", "drag to run · PASS · hold SHOOT, release") : L("yön tuşları koş · J pas · K'yi basılı tut, bırak: şut", "arrows run · J pass · hold K, release: shoot"), LW() / 2, LH() - fz(14) * 1.6);
      }
    }
  }

  // ---------- console ----------
  function panel() {
    // tactics board: always the same way round, Blue attacking right
    const BW = 300, BH = 196, m = 8, sx = (BW - 2 * m) / PL, sy = (BH - 2 * m) / PW;
    const X = (x: number) => m + x * sx, Y = (y: number) => m + y * sy;
    bg.setTransform(dpr, 0, 0, dpr, 0, 0);
    bg.fillStyle = "#0b1a12"; bg.fillRect(0, 0, BW, BH);
    bg.fillStyle = "#0f2c1c"; bg.beginPath(); bg.roundRect(m, m, BW - 2 * m, BH - 2 * m, 6); bg.fill();
    bg.strokeStyle = "rgba(235,255,240,.25)"; bg.lineWidth = 1; bg.stroke();
    bg.beginPath(); bg.moveTo(X(PL / 2), Y(0)); bg.lineTo(X(PL / 2), Y(PW)); bg.stroke();
    bg.beginPath(); bg.arc(X(PL / 2), Y(PW / 2), CIRCLE * sx, 0, Math.PI * 2); bg.stroke();
    bg.strokeRect(X(0), Y(PW / 2 - BOX_W / 2), BOX_D * sx, BOX_W * sy); bg.strokeRect(X(PL - BOX_D), Y(PW / 2 - BOX_W / 2), BOX_D * sx, BOX_W * sy);
    refreshPassMap(performance.now());
    if (passMap) {
      const cw = (BW - 2 * m) / MAPX, ch = (BH - 2 * m) / MAPY;
      for (let j = 0; j < MAPY; j++) for (let i = 0; i < MAPX; i++) {
        const v = passMap[j * MAPX + i];
        if (!(v === v)) continue;
        const k = Math.max(-1, Math.min(1, v * 3.2));
        bg.fillStyle = k >= 0 ? `rgba(110,255,160,${0.05 + 0.55 * k})` : `rgba(255,80,110,${0.04 + 0.2 * -k})`;
        bg.fillRect(m + i * cw + 1, m + j * ch + 1, cw - 2, ch - 2);
      }
    }
    for (const t of [0, 1]) {
      const sl = w.players.filter((p) => p.team === t).map((p) => slot(w, p, ctx.poss[t]));
      bg.strokeStyle = TEAM[t].col + "aa"; bg.lineWidth = 1.5; bg.setLineDash([4, 3]);
      bg.beginPath(); bg.moveTo(X(sl[1].x), Y(sl[1].y)); bg.lineTo(X(sl[2].x), Y(sl[2].y)); bg.lineTo(X(sl[3].x), Y(sl[3].y)); bg.lineTo(X(sl[1].x), Y(sl[1].y)); bg.moveTo(X(sl[3].x), Y(sl[3].y)); bg.lineTo(X(sl[4].x), Y(sl[4].y)); bg.stroke();
      bg.setLineDash([]);
      for (const s of sl.slice(1)) { bg.strokeStyle = TEAM[t].col + "88"; bg.beginPath(); bg.arc(X(s.x), Y(s.y), 3.5, 0, Math.PI * 2); bg.stroke(); }
    }
    for (const p of w.players) {
      bg.fillStyle = p.role === "gk" ? TEAM[p.team].gk : TEAM[p.team].col;
      bg.beginPath(); bg.arc(X(p.x), Y(p.y), 4.5, 0, Math.PI * 2); bg.fill();
      if (controlled(p) || (role === "guest" && lastSnap?.ct.includes(p.id))) { bg.strokeStyle = "#fff"; bg.lineWidth = 1.5; bg.beginPath(); bg.arc(X(p.x), Y(p.y), 6.5, 0, Math.PI * 2); bg.stroke(); }
    }
    bg.fillStyle = "#fff"; bg.beginPath(); bg.arc(X(w.ball.x), Y(w.ball.y), 2.6, 0, Math.PI * 2); bg.fill();

    // decisions
    const hum = (p: Player) => controlled(p) || (role === "guest" && !!lastSnap?.ct.includes(p.id));
    const rows: string[] = [];
    for (const t of [0, 1]) {
      rows.push(`<div class="fb-th" style="color:${TEAM[t].col}">${TEAM[t].name()} <small>${cfgName(t)}</small></div>`);
      for (const p of w.players.filter((q) => q.team === t)) {
        const br = brains[p.id];
        const who = `<span class="fb-n" style="--c:${TEAM[t].col}">${p.num}<i>${ROLE_NAME[p.role]()}</i></span>`;
        if (hum(p)) { rows.push(`<div class="fb-row">${who}<b class="fb-you">${L("İnsan oyuncu", "Human player")}</b></div>`); continue; }
        const opts = role === "guest" ? [] : br.options.slice(0, 3);
        const hi = Math.max(0.01, ...opts.map((o) => o.score));
        const lo = Math.min(0, ...opts.map((o) => o.score));
        const chips = opts.map((o, i) => {
          const pct = Math.round(((o.score - lo) / Math.max(0.01, hi - lo)) * 100);
          const to = o.to >= 0 && (o.act === "pass" || o.act === "lob" || o.act === "mark") ? `→${w.players[o.to].num}` : "";
          return `<span class="fb-o${i === 0 ? " on" : ""}"><em>${ACT_NAME[o.act]()}${to}</em><u style="width:${Math.max(4, pct)}%"></u><s>${o.score.toFixed(2).replace(/^(-?)0\./, "$1.")}</s></span>`;
        }).join("");
        rows.push(`<div class="fb-row">${who}<b>${ACT_NAME[br.act]()}</b>${chips}</div>`);
      }
    }
    decEl.innerHTML = `<div class="fb-dec">${rows.join("")}</div>`;

    // match stats
    const st = w.stats, pa = (t: number) => (st.passes[t] ? Math.round((st.passOk[t] / st.passes[t]) * 100) + "%" : "—");
    statEl.innerHTML = evalBar((possPct(0) - 50) / 50, `${TEAM[0].name()} ${L("topla oynama", "possession")}`, TEAM[1].name()) + stats([
      [L("Skor", "Score"), `${w.score[0]} – ${w.score[1]}`],
      [L("Şut (isabet)", "Shots (on target)"), `${st.shots[0]} (${st.onT[0]}) – ${st.shots[1]} (${st.onT[1]})`],
      [L("Gol beklentisi", "Expected goals"), `${st.xg[0].toFixed(2)} – ${st.xg[1].toFixed(2)}`],
      [L("Pas (tutan)", "Passes (completed)"), `${st.passes[0]} (${pa(0)}) – ${st.passes[1]} (${pa(1)})`],
      [L("Top kapma", "Tackles won"), `${st.tackles[0]} – ${st.tackles[1]}`],
      [L("Kurtarış", "Saves"), `${st.saves[0]} – ${st.saves[1]}`],
    ]);
    // button labels follow the moment
    for (let i = 0; i < 2; i++) {
      const pd = pads[i];
      let mo: "attack" | "support" | "defend" = "attack";
      const pl = localPilot(i);
      if (pl) mo = moment(w, pl);
      else if (role === "guest" && i === 0 && lastSnap) {
        const ctl = lastSnap.ct[mySeat] ?? -1, b = w.ball, myT = mySeat % 2;
        const t = b.owner >= 0 ? w.players[b.owner].team : -1;
        mo = b.owner === ctl ? "attack" : t === myT ? "support" : t >= 0 ? "defend" : "attack";
      }
      pd.passSub.textContent = mo === "defend" ? L("müdahale", "tackle") : mo === "support" ? L("iste", "call") : "";
      pd.shotSub.textContent = mo === "defend" ? L("kayarak", "slide") : L("basılı tut", "hold");
      pd.el.classList.toggle("def", mo === "defend");
    }
  }
  const cfgName = (t: number) => {
    const lv = role === "solo" && mode === "ai" && t === 0 ? (level === "easy" ? "normal" : level) : level;
    const nm = { easy: L("kolay", "easy"), normal: L("normal", "normal"), hard: L("zor", "hard") }[lv];
    const humanTeam = role === "guest" ? (lastSnap?.ct.some((id, s) => id >= 0 && s % 2 === t) ?? false) : pilots.some((p) => p.team === t);
    return humanTeam ? L(`insan + ${nm} botlar`, `human + ${nm} bots`) : L(`${nm} yapay zekâ`, `${nm} AI`);
  };

  // ---------- loop ----------
  let panelT = 0;
  const paused = () => role === "solo" && (sw.sheetOpen || document.hidden);
  host.loop((dt, now) => {
    if (role === "guest") guestFrame(dt, now);
    else if (!paused()) {
      acc = Math.min(acc + dt, DT * 8);
      while (acc >= DT) { tick(); acc -= DT; }
      if (role === "host" && now - sendT > 66) { sendT = now; sendState(); }
      if (w.phase === "play" && now - statusT > 500) { statusT = now; statusLine(); }
    }
    // the shoot buttons show the charge
    const c0 = role === "guest" ? (gCharging ? gCharge : 0) : (localPilot(0)?.charging ? localPilot(0)!.charge : 0);
    pads[0].shot.style.setProperty("--ch", String(c0));
    const c1 = localPilot(1)?.charging ? localPilot(1)!.charge : 0;
    pads[1].shot.style.setProperty("--ch", String(c1));
    draw(now, dt);
    if (now - panelT > 250) { panelT = now; panel(); }
  });
  // Hosting in a background tab: keep the match running for the guests.
  let lastBg = performance.now();
  const bgTimer = window.setInterval(() => {
    const now = performance.now();
    if (!document.hidden || role !== "host") { lastBg = now; return; }
    let left = Math.min(1, (now - lastBg) / 1000);
    lastBg = now;
    while (left > 0) { tick(); left -= DT; }
    sendState();
  }, 66);
  host.onExit(() => clearInterval(bgTimer));
  // space / J also continue from half time on desktop
  host.on("keydown", (e) => { if (e.code === "Space" && w.phase === "half" && role !== "guest") skipHalf = w.phaseT > 0.6; });

  paintControls();
  if (!party.active) newMatch();
}
