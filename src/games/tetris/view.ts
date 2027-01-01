import { think, type Job } from "../../core/ai";
import { h, hiDpi, segmented } from "../../core/dom";
import { L, fmt } from "../../core/i18n";
import { raceRoom } from "../../core/race";
import type { Host } from "../../core/shell";
import { sfx } from "../../core/sfx";
import { tts } from "./sound";
import { isTouch } from "../../core/touch";
import { best as record, load, record as rec, save } from "../../core/store";
import { bars, spark, stats } from "../../core/viz";
import { newSeed, seeded } from "../bomber/kit/rng";
import { sideways } from "../bomber/kit/sideways";
import { DEFAULT_WEIGHTS, best, type GenInfo, type Placement, type Weights } from "./ai";
import { COLS, ROWS, SHAPES, bag, cells, clearPoints, dropY, fits, fullRows, lock, rotate, spawn, type Kind, type Piece } from "./engine";
import "./tetris.css";

type Mode = "ai" | "play";
const CELL = 30, BW = COLS * CELL, BH = ROWS * CELL;
const COLORS = ["#22e4ff", "#ffd23f", "#b06cff", "#7dff6a", "#ff4d6d", "#4d7dff", "#ff8a3d"];
// Handling, in milliseconds: delayed auto shift, auto repeat rate, lock delay and how many moves may reset it.
const DAS = 150, ARR = 40, SOFT = 30, LOCK = 500, LOCK_RESETS = 15;
const EVO = { generations: 10, population: 14, pieces: 200, ceiling: 8, seeds: 3 };
/** A race lasts three minutes: most points wins (or when everyone has topped out). */
const RACE_MS = 180_000;
const CLEAR_NAME = () => ["", L("TEK", "SINGLE"), L("ÇİFT", "DOUBLE"), L("ÜÇLÜ", "TRIPLE"), "TETRIS"];

interface Fx { t0: number; rows: number[]; snap: Uint8Array }
interface Part { x: number; y: number; vx: number; vy: number; life: number; max: number; k: number }

export function mount(host: Host): void {
  let mode: Mode = isTouch() ? "play" : "ai";
  let stepEvery = 0.03;
  let hint = false;
  let weights: Weights = load<Weights>("tetris.weights", DEFAULT_WEIGHTS);
  let board = new Uint8Array(COLS * ROWS);
  let next = bag();
  let queue: Kind[] = [];
  let cur: Piece = spawn(0);
  let hold: Kind | null = null, canHold = true, holds = 0;
  let target: Placement | null = null;
  let aiHold = false;
  let top: Placement[] = [];
  let over = false, paused = false;
  let lines = 0, score = 0, pieces = 0, combo = -1;
  let gravityT = 0, aiT = 0, lockT = 0, lockResets = 0;
  let dasDir = 0, dasT = 0, arrT = 0, soft = false;
  const held = { left: false, right: false };
  let evo: GenInfo | null = null;
  let evoJob: Job<GenInfo> | null = null;
  // juice
  let clears: Fx[] = [], parts: Part[] = [], trail: { t0: number; xs: number[]; y0: number; y1: number; k: number } | null = null;
  let bump = 0, banner: { t0: number; big: string; small: string } | null = null, lockFlash: { t0: number; cells: [number, number][] } | null = null;
  let overAt = 0, raceEnd = 0, newRecord = false, shownScore = 0;

  // ---------- layout ----------
  const canvas = h("canvas", { class: "arena tetris", role: "img", "aria-label": L("Tetris kuyusu", "Tetris well") });
  const g = hiDpi(canvas, BW, BH);
  const holdCanvas = h("canvas", { class: "tt-mini" });
  const hg = hiDpi(holdCanvas, 96, 60);
  const nextCanvas = h("canvas", { class: "tt-next-c" });
  let ng = hiDpi(nextCanvas, 96, 220);
  let nextWide = false;
  const scoreEl = h("b", { class: "tt-score" }, "0");
  const levelEl = h("b", {}, "1"), linesEl = h("b", {}, "0"), timeEl = h("b", {}, "—");
  const timeBox = h("div", { class: "tt-k tt-time", hidden: true }, h("small", {}, L("SÜRE", "TIME")), timeEl);
  const cta = h("button", { class: "ak-cta", type: "button", onclick: () => setMode("play") }, h("i", {}), L("Sen oyna", "Play"), h("small", {}, L("AI oynuyor", "AI playing")));
  const key = (label: string, code: string, cls = "", sub?: string) => {
    const b = h("button", { class: "ak " + cls, type: "button", "data-code": code }, label, sub ? h("small", {}, sub) : null);
    b.addEventListener("pointerdown", (e) => { e.preventDefault(); b.setPointerCapture?.(e.pointerId); b.classList.add("on"); navigator.vibrate?.(6); press(code); });
    const up = () => { if (b.classList.contains("on")) { b.classList.remove("on"); release(code); } };
    for (const ev of ["pointerup", "pointercancel", "lostpointercapture"] as const) b.addEventListener(ev, up);
    b.addEventListener("contextmenu", (e) => e.preventDefault());
    return b;
  };
  const pad = h("div", { class: "ak-pad tt-pad" },
    h("div", { class: "ak-l" }, key("◀", "ArrowLeft"), key("▼", "ArrowDown"), key("▶", "ArrowRight")),
    h("div", { class: "ak-r" }, key(L("TUT", "HOLD"), "KeyC", "txt"), key("⟳", "ArrowUp", "round"), key("⤓", "Space", "round big", L("BIRAK", "DROP"))));
  const tt = h("div", { class: "tt" },
    h("div", { class: "tt-hold" }, h("small", {}, L("TUT", "HOLD")), holdCanvas),
    h("div", { class: "tt-info" },
      h("div", { class: "tt-k tt-main" }, h("small", {}, L("SKOR", "SCORE")), scoreEl),
      h("div", { class: "tt-row" }, h("div", { class: "tt-k" }, h("small", {}, L("SEVİYE", "LEVEL")), levelEl), h("div", { class: "tt-k" }, h("small", {}, L("SATIR", "LINES")), linesEl)),
      timeBox),
    h("div", { class: "arena-wrap tt-board ak-box" }, canvas, cta),
    h("div", { class: "tt-next" }, h("small", {}, L("SIRADAKİ", "NEXT")), nextCanvas));
  host.stage.append(h("div", { class: "tt-col" }, tt,
    h("div", { class: "hint t-hint" },
      h("span", { class: "kbd" }, "← →"), L(" kaydır · ", " move · "), h("span", { class: "kbd" }, "↑ X"), " / ", h("span", { class: "kbd" }, "Z"), L(" döndür · ", " rotate · "),
      h("span", { class: "kbd" }, "↓"), L(" hızlı · ", " soft drop · "), h("span", { class: "kbd" }, "Space"), L(" bırak · ", " hard drop · "),
      h("span", { class: "kbd" }, "C"), L(" tut · ", " hold · "), h("span", { class: "kbd" }, "P"), L(" duraklat", " pause")),
    pad));
  const portrait = matchMedia("(max-width: 700px) and (orientation: portrait)");
  const fitNext = () => {
    const wide = portrait.matches;
    if (wide === nextWide && ng) return;
    nextWide = wide;
    ng = wide ? hiDpi(nextCanvas, 200, 60) : hiDpi(nextCanvas, 96, 220);
  };
  nextWide = !portrait.matches; fitNext();
  const onOrient = () => fitNext();
  portrait.addEventListener("change", onOrient);
  host.onExit(() => portrait.removeEventListener("change", onOrient));

  const modeSeg = segmented<Mode>([["play", L("Sen oyna", "You play")], ["ai", L("AI oynasın", "AI plays")]], mode, (m) => { mode = m; reset(); });
  host.controls.append(
    modeSeg,
    segmented<string>([["0.25", L("Yavaş", "Slow")], ["0.08", L("Normal", "Normal")], ["0.03", L("Hızlı", "Fast")], ["0", L("Turbo", "Turbo")]], "0.03", (v) => { stepEvery = Number(v); }),
    segmented<string>([["off", L("İpucu kapalı", "Hint off")], ["on", L("AI ipucu", "AI hint")]], "off", (v) => { hint = v === "on"; }),
    h("button", { class: "btn pri", onclick: () => reset() }, L("Yeniden başla", "Restart")),
  );
  const sw = sideways(host, { id: "tetris", ratio: 0.5, restart: () => reset() });
  const setMode = (m: Mode) => { (modeSeg.querySelector(`[data-v="${m}"]`) as HTMLButtonElement | null)?.click(); };

  const statEl = host.section(L("Oyun", "Game"));
  const featEl = host.section(L("Seçilen yerleşim", "Chosen placement"));
  const wEl = host.section(L("Ağırlıklar", "Weights"));
  const evoBox = host.section(L("Evrim laboratuvarı", "Evolution lab"));
  const evoInfo = h("div", {});
  const evoCmp = h("div", {});
  const evoChart = h("canvas", { class: "chart" });
  const evoBtn = h("button", { class: "btn pri", onclick: () => runEvolution() }, L("Ağırlıkları evrimleştir", "Evolve weights"));
  const useBtn = h("button", { class: "btn", disabled: "", onclick: () => { if (evo) { weights = evo.weights; save("tetris.weights", weights); paintWeights(); paintEvo(true); replan(); host.status(L("Evrilmiş ağırlıklar kullanılıyor", "Now playing with the evolved weights"), "good"); } } }, L("Evrilmiş ağırlıkları kullan", "Use evolved weights"));
  const resetW = h("button", { class: "btn", onclick: () => { weights = DEFAULT_WEIGHTS; save("tetris.weights", weights); paintWeights(); if (evo) paintEvo(true); replan(); } }, L("Varsayılana dön", "Reset"));
  evoBox.append(h("p", { class: "hint", style: "text-align:left;margin:0 0 10px" },
    L(`Rastgele ağırlıklarla ${EVO.population} yapay zekâ oluşturur. Her biri aynı ${EVO.seeds} parça dizisini ${EVO.pieces}'er parça oynar; puanı silinen satır ortalamasıdır (en fazla ${EVO.pieces * 4 / 10}). Ayrışsınlar diye kuyu kısaltılmıştır: yığın ${EVO.ceiling} satıra ulaşınca oyun biter. En iyi yarısı kalır, çocukları iki ebeveynin puanla ağırlıklı ortalaması artı küçük bir mutasyondur. ${EVO.generations} nesil sürer (yarım dakika kadar); bitince ağırlıkları şu ankilerle karşılaştırıp kullanabilirsin.`,
      `Creates ${EVO.population} AIs with random weights. Each plays the same ${EVO.seeds} sequences of ${EVO.pieces} pieces; its score is the average lines cleared (at most ${EVO.pieces * 4 / 10}). To tell them apart the well is made short: a game ends once the stack is ${EVO.ceiling} rows high. The best half survive and their children are a score-weighted mix of two parents plus a little mutation. It runs ${EVO.generations} generations (about half a minute); then you can compare the weights with the current ones and use them.`)),
    h("div", { class: "row-btns" }, evoBtn, useBtn, resetW), evoInfo, evoCmp, evoChart, h("div", { class: "legend" }, h("span", {}, h("i", { style: "background:#ffd23f" }), L("en iyi", "best")), h("span", {}, h("i", { style: "background:#8b6cff" }), L("ortalama", "average"))));

  const race = raceRoom(host, "tetris", {
    kind: "score",
    unit: () => L("puan", "points"),
    settings: () => ({}),
    start(seed) {
      mode = "play";
      (modeSeg.querySelector('[data-v="play"]') as HTMLElement | null)?.classList.add("on");
      (modeSeg.querySelector('[data-v="ai"]') as HTMLElement | null)?.classList.remove("on");
      reset(seed);
      paused = false;
      raceEnd = performance.now() + RACE_MS;
      report();
      host.status(L("Yarış! 3 dakikada en çok puan", "Race! Most points in 3 minutes"));
    },
    exit() { raceEnd = 0; reset(); },
  });

  const W_NAMES = () => [L("Toplam yükseklik", "Aggregate height"), L("Silinen satır", "Lines cleared"), L("Boşluk", "Holes"), L("Pürüzlülük", "Bumpiness")];
  function paintWeights() {
    const max = Math.max(...weights.map(Math.abs));
    wEl.innerHTML = bars(weights.map((w, i) => ({ label: W_NAMES()[i], value: Math.abs(w) / max, text: (w >= 0 ? "+" : "") + w.toFixed(2), hot: w > 0 })), "wide") +
      `<p class="hint" style="text-align:left;margin:8px 0 0">${L("Her yerleşim bu dört özelliğin ağırlıklı toplamıyla puanlanır. Eksi ağırlık o özellikten kaçındığı anlamına gelir.", "Each placement is scored by a weighted sum of these features. A negative weight means it avoids that feature.")}</p>`;
  }

  // ---------- rules ----------
  function reset(seed = newSeed()) {
    board = new Uint8Array(COLS * ROWS);
    next = bag(seeded(seed));
    queue = [next(), next(), next()];
    hold = null; canHold = true; holds = 0;
    over = false; paused = mode === "play";
    lines = 0; score = 0; pieces = 0; combo = -1; shownScore = 0;
    dasDir = 0; soft = false; held.left = held.right = false;
    clears = []; parts = []; trail = null; banner = null; lockFlash = null; newRecord = false;
    if (!race.racing) raceEnd = 0;
    cta.hidden = mode !== "ai" || race.active;
    timeBox.hidden = !race.active;
    newPiece(queue.shift()!);
    host.status(mode === "ai" ? L("Yapay zekâ oynuyor", "The AI is playing") : isTouch() ? L("Başlamak için dokun", "Tap to start") : L("Başlamak için bir tuşa bas", "Press any key to start"));
  }
  function newPiece(k: Kind) {
    queue.push(next());
    cur = spawn(k);
    gravityT = 0; lockT = 0; lockResets = 0;
    if (!fits(board, cur)) return end();
    replan();
  }
  const aiOn = () => mode === "ai" || (hint && !race.active);
  function replan() {
    if (over) return;
    if (!aiOn()) { target = null; top = []; aiHold = false; return; }
    const r = best(board, cur.kind, weights, queue[0]);
    target = r.best; top = r.top; aiHold = false;
    if (canHold) {
      const alt = hold ?? queue[0];
      const altNext = hold === null ? queue[1] : queue[0];
      const a = best(board, alt, weights, altNext);
      if (a.best && (!target || a.best.score > target.score + 0.05)) { target = a.best; top = a.top; aiHold = true; }
    }
    paintFeat();
  }
  function doHold() {
    if (!canHold || over) return false;
    const k = cur.kind;
    canHold = false; holds++;
    tts.hold();
    if (hold === null) { hold = k; newPiece(queue.shift()!); return true; }
    const swap = hold;
    hold = k;
    cur = spawn(swap);
    gravityT = 0; lockT = 0; lockResets = 0;
    if (!fits(board, cur)) end(); else replan();
    return true;
  }
  function end() {
    if (over) return;
    over = true; overAt = performance.now();
    sfx.lose();
    navigator.vibrate?.([40, 30, 90]);
    newRecord = mode === "play" && !race.active && score > 0 && record("tetris", score);
    report();
    const timeUp = race.active && raceEnd && performance.now() >= raceEnd;
    host.status(`${timeUp ? L("Süre doldu", "Time's up") : L("Oyun bitti", "Game over")} · ${fmt(score)} ${L("puan", "points")}${newRecord ? " · " + L("yeni rekor!", "new record!") : ""}${race.active ? " · " + L("diğerleri bekleniyor", "waiting for the others") : ""}`, timeUp ? "good" : "bad");
    if (mode === "ai") setTimeout(() => { if (!host.closed && mode === "ai" && over) reset(); }, 2800);
  }
  function report() { if (race.racing) race.report({ score, done: over }); }
  function place(dropped = false) {
    const rows = fullRows(board, cur);
    const snap = rows.length ? board.slice() : null;
    const placed = cells(cur);
    const n = lock(board, cur);
    pieces++;
    canHold = true;
    if (n < 0) return end();
    const now = performance.now();
    lockFlash = { t0: now, cells: placed };
    if (n) {
      combo++;
      const lv = level(n);
      const pts = clearPoints(n, lv, combo);
      lines += n; score += pts;
      tts.clear(n);
      if (snap) { for (const [x, y] of placed) if (y >= 0) snap[y * COLS + x] = cur.kind + 1; clears.push({ t0: now, rows, snap }); }
      for (const y of rows) for (let x = 0; x < COLS; x++) if (Math.random() < 0.55) {
        parts.push({ x: x * CELL + CELL / 2, y: y * CELL + CELL / 2, vx: (Math.random() - 0.5) * 260, vy: -60 - Math.random() * 180, life: 0, max: 0.5 + Math.random() * 0.4, k: snap ? snap[y * COLS + x] - 1 : 0 });
      }
      bump = Math.min(1, 0.35 + n * 0.18);
      if (mode === "play" || stepEvery >= 0.08) {
        banner = { t0: now, big: CLEAR_NAME()[n], small: `+${fmt(pts)}${combo > 0 ? ` · ${L("kombo", "combo")} ×${combo}` : ""}` };
        if (level() > lv) banner = { t0: now, big: `${L("SEVİYE", "LEVEL")} ${level()}`, small: `${CLEAR_NAME()[n]} +${fmt(pts)}` };
      }
      if (n === 4) navigator.vibrate?.(30);
    } else {
      combo = -1;
      if (dropped) bump = Math.max(bump, 0.22);
      tts.lock();
    }
    report();
    newPiece(queue.shift()!);
  }
  const level = (justCleared = 0) => 1 + Math.floor((lines - justCleared) / 10);
  const grounded = () => !fits(board, { ...cur, y: cur.y + 1 });

  function aiStep() {
    if (aiHold && canHold) { doHold(); return; }
    if (!target) { const r = best(board, cur.kind, weights, queue[0]); target = r.best; }
    if (!target) { cur = { ...cur, y: dropY(board, cur) }; place(); return; }
    if (cur.rot !== target.piece.rot) { const r = rotate(board, cur, 1); if (r) { cur = r; return; } }
    if (cur.x < target.piece.x && fits(board, { ...cur, x: cur.x + 1 })) { cur = { ...cur, x: cur.x + 1 }; return; }
    if (cur.x > target.piece.x && fits(board, { ...cur, x: cur.x - 1 })) { cur = { ...cur, x: cur.x - 1 }; return; }
    hardDrop(false);
  }

  // ---------- player moves ----------
  function tryMove(p: Piece | null, sound: () => void = tts.shift): boolean {
    if (!p || !fits(board, p)) return false;
    const wasGround = grounded();
    cur = p;
    sound();
    if (wasGround || grounded()) { if (lockResets < LOCK_RESETS) { lockT = 0; lockResets++; } }
    return true;
  }
  const shift = (d: number) => tryMove({ ...cur, x: cur.x + d });
  function hardDrop(points = true) {
    const y = dropY(board, cur);
    if (points) score += 2 * (y - cur.y);
    if (y - cur.y > 1 && (mode === "play" || stepEvery >= 0.08)) {
      const xs = [...new Set(cells(cur).map(([x]) => x))];
      trail = { t0: performance.now(), xs, y0: Math.max(0, Math.min(...cells(cur).map(([, cy]) => cy))), y1: Math.max(...cells({ ...cur, y }).map(([, cy]) => cy)), k: cur.kind };
    }
    cur = { ...cur, y };
    if (points) tts.drop();
    place(true);
  }
  function start() {
    if (paused) { paused = false; host.status(race.active ? L("Yarış! 3 dakikada en çok puan", "Race! Most points in 3 minutes") : L("Sen oynuyorsun", "You're playing")); return true; }
    return false;
  }
  function pause() {
    if (mode !== "play" || over || paused || race.racing) return;
    paused = true; dasDir = 0; soft = false; held.left = held.right = false;
    host.status(L("Duraklatıldı · devam için bir tuşa bas", "Paused · press any key to go on"));
  }

  function paintFeat() {
    if (!target) { featEl.innerHTML = `<p class="hint" style="margin:0;text-align:left">${race.active ? L("Yarışta yapay zekâ ipucu kapalı.", "No AI hints during a race.") : L("AI ipucunu açınca ya da AI oynarken görünür.", "Shown while the AI plays or with the AI hint on.")}</p>`; return; }
    const f = target.f;
    featEl.innerHTML = stats([[L("Toplam yükseklik", "Agg. height"), f.height], [L("Silinen satır", "Lines"), f.lines], [L("Boşluk", "Holes"), f.holes], [L("Pürüzlülük", "Bumpiness"), f.bumpiness]]) +
      (aiHold ? `<p class="hint" style="text-align:left;margin:8px 0 0;color:var(--accent)">${L("Önce parçayı tutup diğerini oynamak daha iyi puan veriyor.", "Holding this piece and playing the other one scores better.")}</p>` : "") +
      `<div style="height:10px"></div>` + bars(top.map((p, i) => ({ label: `${"IOTSZJL"[p.piece.kind]} r${p.piece.rot} x${p.piece.x}`, value: Math.max(0.05, 1 - Math.min(1, (top[0].score - p.score) / 6)), text: p.score.toFixed(1), hot: i === 0 })), "wide");
  }
  function paintStats() {
    statEl.innerHTML = stats([[L("Satır", "Lines"), fmt(lines)], [L("Skor", "Score"), fmt(score)], [L("Parça", "Pieces"), fmt(pieces)], [L("Seviye", "Level"), level()], [L("Tutma", "Holds"), fmt(holds)], [L("Rekorun", "Your best"), fmt(rec("tetris").best)]]);
  }
  function runEvolution() {
    evoJob?.cancel();
    evoBtn.setAttribute("disabled", "");
    useBtn.setAttribute("disabled", "");
    evo = null; evoCmp.innerHTML = "";
    evoInfo.innerHTML = `<p class="hint" style="margin:8px 0"><span class="spin" style="display:inline-block;vertical-align:middle"></span> ${L("Nesiller yarışıyor…", "Generations competing…")}</p>`;
    evoJob = think<GenInfo>("tetris.evolve", EVO, (gi) => { evo = gi; paintEvo(); });
    evoJob.promise.then((gi) => { evo = gi; paintEvo(true); evoBtn.removeAttribute("disabled"); useBtn.removeAttribute("disabled"); }).catch(() => evoBtn.removeAttribute("disabled"));
  }
  function paintEvo(done = false) {
    if (!evo) return;
    const max = EVO.pieces * 4 / 10;
    evoInfo.innerHTML = stats([[L("Nesil", "Generation"), `${evo.gen} / ${EVO.generations}`], [L("En iyi (satır)", "Best (lines)"), `${fmt(evo.best, 1)} / ${max}`], [L("Ortalama", "Average"), fmt(evo.avg, 1)], [L("Durum", "Status"), done ? L("Bitti", "Done") : L("Çalışıyor", "Running")]]);
    const n = (w: Weights) => { const m = Math.hypot(...w) || 1; return w.map((x) => x / m); };
    const a = n(weights), b = n(evo.weights);
    const same = a.every((x, i) => Math.abs(x - b[i]) < 1e-6);
    evoCmp.innerHTML = `<table class="t-cmp"><tr><th></th><th>${L("Şu an", "Now")}</th><th>${L("Evrilmiş", "Evolved")}</th></tr>` +
      W_NAMES().map((nm, i) => `<tr><td>${nm}</td><td>${a[i].toFixed(2)}</td><td class="${Math.abs(b[i]) > Math.abs(a[i]) ? "up" : "down"}">${b[i].toFixed(2)}</td></tr>`).join("") + "</table>" +
      (same ? `<p class="hint" style="text-align:left;margin:6px 0 0">${L("Bu ağırlıklar şu an kullanılıyor.", "These weights are in use now.")}</p>` : "");
    spark(evoChart, [{ data: evo.history.map((x) => x.best), color: "#ffd23f" }, { data: evo.history.map((x) => x.avg), color: "#8b6cff" }]);
  }

  // ---------- drawing ----------
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const layer = (w: number, hh: number, paint: (c: CanvasRenderingContext2D) => void) => {
    const c = document.createElement("canvas");
    c.width = Math.round(w * dpr); c.height = Math.round(hh * dpr);
    const x = c.getContext("2d")!; x.scale(dpr, dpr); paint(x);
    return c;
  };
  const well = layer(BW, BH, (c) => {
    const bg = c.createLinearGradient(0, 0, 0, BH);
    bg.addColorStop(0, "#0b0a1c"); bg.addColorStop(1, "#07060f");
    c.fillStyle = bg; c.fillRect(0, 0, BW, BH);
    for (let x = 0; x < COLS; x++) { c.fillStyle = x % 2 ? "rgba(139,108,255,.018)" : "rgba(0,0,0,0)"; c.fillRect(x * CELL, 0, CELL, BH); }
    c.fillStyle = "rgba(176,108,255,.16)";
    for (let y = 1; y < ROWS; y++) for (let x = 1; x < COLS; x++) c.fillRect(x * CELL - 1, y * CELL - 1, 2, 2);
  });
  // One bevelled block per colour, drawn once: light from the top left, a soft inner glow.
  const block = (col: string, size: number) => layer(size, size, (c) => {
    const p = Math.max(1, size * 0.05), r = size * 0.16, s = size - 2 * p;
    const gr = c.createLinearGradient(0, 0, size, size);
    gr.addColorStop(0, "rgba(255,255,255,0)"); gr.addColorStop(1, "rgba(0,0,0,.75)");
    c.fillStyle = col; c.beginPath(); c.roundRect(p, p, s, s, r); c.fill();
    c.fillStyle = gr; c.globalAlpha = 0.55; c.beginPath(); c.roundRect(p, p, s, s, r); c.fill(); c.globalAlpha = 1;
    c.fillStyle = "rgba(255,255,255,.28)"; c.beginPath(); c.roundRect(p + s * 0.12, p + s * 0.1, s * 0.76, s * 0.16, s * 0.08); c.fill();
    c.strokeStyle = "rgba(255,255,255,.18)"; c.lineWidth = 1; c.beginPath(); c.roundRect(p + 0.5, p + 0.5, s - 1, s - 1, r); c.stroke();
    c.fillStyle = "rgba(0,0,0,.18)"; c.fillRect(p + s * 0.2, p + s * 0.82, s * 0.6, s * 0.06);
  });
  const BLOCKS = COLORS.map((c) => block(c, CELL)), MINI = COLORS.map((c) => block(c, 18));
  const GLOW = COLORS.map((col) => layer(CELL * 2, CELL * 2, (c) => { const gr = c.createRadialGradient(CELL, CELL, 0, CELL, CELL, CELL); gr.addColorStop(0, col + "55"); gr.addColorStop(1, col + "00"); c.fillStyle = gr; c.fillRect(0, 0, CELL * 2, CELL * 2); }));
  const GREY = block("#3a3656", CELL);
  const drawBlock = (ctx: CanvasRenderingContext2D, x: number, y: number, kind: number, alpha = 1) => {
    ctx.globalAlpha = alpha;
    ctx.drawImage(BLOCKS[kind], x * CELL, y * CELL, CELL, CELL);
    ctx.globalAlpha = 1;
  };
  function mini(ctx: CanvasRenderingContext2D, k: Kind, ox: number, oy: number, w: number, hh: number, alpha: number) {
    const shape = SHAPES[k][0], S = 18;
    const xs = shape.map((c) => c[0]), ys = shape.map((c) => c[1]);
    const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
    const px = ox + (w - (maxX - minX + 1) * S) / 2 - minX * S, py = oy + (hh - (maxY - minY + 1) * S) / 2 - minY * S;
    ctx.globalAlpha = alpha;
    for (const [x, y] of shape) ctx.drawImage(MINI[k], px + x * S, py + y * S, S, S);
    ctx.globalAlpha = 1;
  }

  function draw(now: number, dt: number) {
    bump = Math.max(0, bump - dt * 4);
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.drawImage(well, 0, 0, BW, BH);
    g.save();
    g.translate(0, Math.sin(bump * Math.PI) * 5 * bump);
    // danger: the stack is near the top
    let topRow = ROWS;
    for (let i = 0; i < board.length; i++) if (board[i]) { topRow = Math.floor(i / COLS); break; }
    if (topRow < 5 && !over) {
      const a = (0.1 + 0.08 * Math.sin(now / 180)) * (5 - topRow) / 5;
      const gr = g.createLinearGradient(0, 0, 0, CELL * 5);
      gr.addColorStop(0, `rgba(255,77,109,${a})`); gr.addColorStop(1, "rgba(255,77,109,0)");
      g.fillStyle = gr; g.fillRect(0, 0, BW, CELL * 5);
    }
    // the stack; on game over it greys out from the bottom up
    const greyTo = over ? ROWS - Math.floor(Math.min(1, (now - overAt) / 900) * ROWS) : ROWS;
    for (let i = 0; i < board.length; i++) if (board[i]) {
      const x = i % COLS, y = Math.floor(i / COLS);
      if (y >= greyTo) g.drawImage(GREY, x * CELL, y * CELL, CELL, CELL); else drawBlock(g, x, y, board[i] - 1);
    }
    // a piece that just locked flashes briefly
    if (lockFlash && now - lockFlash.t0 < 160) {
      g.fillStyle = `rgba(255,255,255,${0.35 * (1 - (now - lockFlash.t0) / 160)})`;
      for (const [x, y] of lockFlash.cells) if (y >= 0) { g.beginPath(); g.roundRect(x * CELL + 2, y * CELL + 2, CELL - 4, CELL - 4, 5); g.fill(); }
    }
    // cleared rows: the old row flashes white and squeezes to the middle
    clears = clears.filter((c) => now - c.t0 < 300);
    for (const c of clears) {
      const k = (now - c.t0) / 300;
      for (const y of c.rows) {
        const wdt = BW * (1 - k);
        g.fillStyle = `rgba(255,255,255,${0.85 * (1 - k)})`;
        g.fillRect((BW - wdt) / 2, y * CELL + 2 + k * CELL * 0.4, wdt, CELL - 4 - k * CELL * 0.8);
      }
    }
    if (!over) {
      if (target && aiOn() && !(mode === "play" && aiHold)) {
        g.strokeStyle = "rgba(255,210,63,.8)"; g.lineWidth = 1.5; g.setLineDash([4, 4]);
        for (const [x, y] of cells(target.piece)) if (y >= 0) g.strokeRect(x * CELL + 3.5, y * CELL + 3.5, CELL - 7, CELL - 7);
        g.setLineDash([]);
      }
      // ghost: where the piece will land
      const gy = dropY(board, cur);
      if (gy !== cur.y) {
        const col = COLORS[cur.kind];
        g.strokeStyle = col; g.globalAlpha = 0.55; g.lineWidth = 1.5;
        for (const [x, y] of cells({ ...cur, y: gy })) if (y >= 0) { g.beginPath(); g.roundRect(x * CELL + 3, y * CELL + 3, CELL - 6, CELL - 6, 5); g.stroke(); }
        g.globalAlpha = 0.08; g.fillStyle = col;
        for (const [x, y] of cells({ ...cur, y: gy })) if (y >= 0) g.fillRect(x * CELL + 3, y * CELL + 3, CELL - 6, CELL - 6);
        g.globalAlpha = 1;
      }
      // hard-drop streaks
      if (trail && now - trail.t0 < 180) {
        const k = (now - trail.t0) / 180, col = COLORS[trail.k];
        for (const x of trail.xs) {
          const gr = g.createLinearGradient(0, trail.y0 * CELL, 0, (trail.y1 + 1) * CELL);
          gr.addColorStop(0, col + "00"); gr.addColorStop(1, col + Math.round(0x66 * (1 - k)).toString(16).padStart(2, "0"));
          g.fillStyle = gr; g.fillRect(x * CELL + 4, trail.y0 * CELL, CELL - 8, (trail.y1 - trail.y0 + 1) * CELL);
        }
      }
      const fade = mode === "play" && grounded() ? 1 - 0.4 * Math.min(1, lockT / LOCK) : 1;
      for (const [x, y] of cells(cur)) if (y >= 0) { g.drawImage(GLOW[cur.kind], x * CELL - CELL / 2, y * CELL - CELL / 2); drawBlock(g, x, y, cur.kind, fade); }
    }
    // shards from cleared rows
    for (const p of parts) { p.life += dt; p.x += p.vx * dt; p.y += p.vy * dt; p.vy += 620 * dt; }
    parts = parts.filter((p) => p.life < p.max);
    for (const p of parts) { g.globalAlpha = 1 - p.life / p.max; g.drawImage(MINI[p.k], p.x - 5, p.y - 5, 10, 10); }
    g.globalAlpha = 1;
    g.restore();

    // banner: TETRIS / combo / level up
    if (banner && now - banner.t0 < 1100) {
      const k = (now - banner.t0) / 1100, a = k < 0.15 ? k / 0.15 : k > 0.7 ? (1 - k) / 0.3 : 1, sc = 1 + 0.12 * Math.max(0, 1 - k * 5);
      g.save(); g.globalAlpha = a; g.translate(BW / 2, BH * 0.38); g.scale(sc, sc); g.textAlign = "center";
      g.fillStyle = "#f6f2ff"; g.font = "900 34px system-ui, sans-serif"; g.shadowColor = "#b06cff"; g.shadowBlur = 18;
      g.fillText(banner.big, 0, 0); g.shadowBlur = 0;
      g.fillStyle = "#ffd23f"; g.font = "800 15px ui-monospace, monospace"; g.fillText(banner.small, 0, 26);
      g.restore();
    }
    // cards
    if (over || paused) {
      const k = over ? Math.min(1, (now - overAt) / 500) : 1;
      g.fillStyle = `rgba(6,5,14,${0.66 * k})`; g.fillRect(0, 0, BW, BH);
      g.globalAlpha = k; g.textAlign = "center";
      g.fillStyle = "rgba(14,11,32,.92)"; g.strokeStyle = "rgba(176,108,255,.35)"; g.lineWidth = 1;
      g.beginPath(); g.roundRect(12, BH / 2 - 120, BW - 24, 250, 16); g.fill(); g.stroke();
      if (over) {
        g.fillStyle = "rgba(220,210,255,.6)"; g.font = "700 16px ui-monospace, monospace"; g.fillText(race.active && raceEnd && now >= raceEnd ? L("SÜRE DOLDU", "TIME'S UP") : L("OYUN BİTTİ", "GAME OVER"), BW / 2, BH / 2 - 64);
        g.fillStyle = "#f6f2ff"; g.font = `800 ${score >= 100000 ? 40 : 50}px ui-monospace, monospace`; g.fillText(fmt(score), BW / 2, BH / 2 - 10);
        g.fillStyle = "rgba(220,210,255,.6)"; g.font = "600 17px system-ui, sans-serif"; g.fillText(`${fmt(lines)} ${L("satır", "lines")} · ${L("seviye", "level")} ${level()}`, BW / 2, BH / 2 + 22);
        if (newRecord) { g.fillStyle = "#ffd23f"; g.font = "800 17px ui-monospace, monospace"; g.fillText(L("★ YENİ REKOR", "★ NEW RECORD"), BW / 2, BH / 2 + 56); }
        if (mode === "play" && !race.active && now - overAt > 600) { g.fillStyle = "rgba(242,239,255,.75)"; g.font = "600 17px system-ui, sans-serif"; g.fillText(isTouch() ? L("tekrar için dokun", "tap to play again") : L("tekrar için Space", "Space to play again"), BW / 2, BH / 2 + 84); }
      } else {
        g.fillStyle = "#f6f2ff"; g.font = "800 34px system-ui, sans-serif"; g.fillText(pieces ? L("DURAKLADI", "PAUSED") : L("HAZIR", "READY"), BW / 2, BH / 2 - 56);
        g.fillStyle = "rgba(220,210,255,.75)"; g.font = "600 17px system-ui, sans-serif";
        const tips = isTouch()
          ? [L("sürükle: kaydır", "drag: move"), L("dokun: döndür", "tap: rotate"), L("aşağı fırlat: bırak", "flick down: drop"), L("yukarı fırlat: tut", "flick up: hold")]
          : [L("← →  kaydır", "← →  move"), L("↑  döndür", "↑  rotate"), L("Space  bırak", "Space  drop"), L("C  tut", "C  hold")];
        tips.forEach((t, i) => g.fillText(t, BW / 2, BH / 2 - 8 + i * 27));
      }
      g.globalAlpha = 1;
    }

    // race clock on the board (upright phones hide the side box)
    if (race.racing && raceEnd && nextWide) {
      const left = Math.max(0, raceEnd - now);
      g.textAlign = "right"; g.font = "800 15px ui-monospace, monospace"; g.fillStyle = left < 20000 ? "#ff8a3d" : "rgba(230,220,255,.7)";
      g.fillText(`${Math.floor(left / 60000)}:${String(Math.floor((left % 60000) / 1000)).padStart(2, "0")}`, BW - 8, 20);
    }
    // side panels
    hg.clearRect(0, 0, 96, 60);
    if (hold !== null) mini(hg, hold, 0, 0, 96, 60, canHold ? 1 : 0.3);
    if (nextWide) { ng.clearRect(0, 0, 200, 60); queue.forEach((k, i) => mini(ng, k, i * 66, 0, 66, 60, i ? 0.5 : 1)); }
    else { ng.clearRect(0, 0, 96, 220); queue.forEach((k, i) => mini(ng, k, 0, i * 72 + 4, 96, 64, i ? 0.5 : 1)); }
    // the score counts up instead of jumping
    shownScore += (score - shownScore) * Math.min(1, dt * 12);
    if (Math.abs(score - shownScore) < 1) shownScore = score;
    scoreEl.textContent = fmt(Math.round(shownScore));
    levelEl.textContent = String(level()); linesEl.textContent = fmt(lines);
    if (race.active && raceEnd) { const left = Math.max(0, raceEnd - now); timeEl.textContent = `${Math.floor(left / 60000)}:${String(Math.floor((left % 60000) / 1000)).padStart(2, "0")}`; timeEl.classList.toggle("low", left < 20000); }
  }

  // ---------- input (keyboard and the touch keys share it) ----------
  const GAME = ["ArrowLeft", "ArrowRight", "ArrowDown", "ArrowUp", "KeyX", "KeyZ", "KeyC", "ShiftLeft", "ShiftRight", "ControlLeft", "Space", "Enter", "KeyP", "Escape"];
  function press(code: string) {
    if (mode !== "play") return;
    if (over) { if ((code === "Space" || code === "Enter") && !race.active && performance.now() - overAt > 500) reset(); return; }
    if (sw.sheetOpen) return;
    if (start()) return;
    switch (code) {
      case "ArrowLeft": held.left = true; dasDir = -1; dasT = 0; arrT = 0; shift(-1); break;
      case "ArrowRight": held.right = true; dasDir = 1; dasT = 0; arrT = 0; shift(1); break;
      case "ArrowDown": soft = true; gravityT = Math.max(gravityT, SOFT); break;
      case "ArrowUp": case "KeyX": tryMove(rotate(board, cur, 1), tts.rotate); break;
      case "KeyZ": case "ControlLeft": tryMove(rotate(board, cur, -1), tts.rotate); break;
      case "KeyC": case "ShiftLeft": case "ShiftRight": doHold(); break;
      case "Space": hardDrop(); break;
      case "KeyP": case "Escape": pause(); break;
    }
  }
  function release(code: string) {
    if (code === "ArrowLeft") { held.left = false; if (dasDir === -1) { dasDir = held.right ? 1 : 0; dasT = 0; } }
    else if (code === "ArrowRight") { held.right = false; if (dasDir === 1) { dasDir = held.left ? -1 : 0; dasT = 0; } }
    else if (code === "ArrowDown") soft = false;
  }
  host.on("keydown", (e) => {
    if (mode !== "play" || !GAME.includes(e.code)) return;
    const el = e.target as HTMLElement | null;
    if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA")) return;
    e.preventDefault();
    if (!e.repeat) press(e.code);
  });
  host.on("keyup", (e) => release(e.code));
  const away = () => { if (document.hidden) pause(); };
  document.addEventListener("visibilitychange", away);
  host.on("blur", () => { pause(); held.left = held.right = false; dasDir = 0; soft = false; });
  host.onExit(() => document.removeEventListener("visibilitychange", away));

  // Touch gestures on the board: drag sideways moves cell by cell, a tap rotates, a quick flick down drops, up holds.
  let tid = -1, tx = 0, ty = 0, x0 = 0, y0 = 0, t0 = 0, moved = false;
  canvas.style.touchAction = "none";
  canvas.addEventListener("pointerdown", (e) => {
    if (e.pointerType === "mouse") return;
    tid = e.pointerId; tx = x0 = e.clientX; ty = y0 = e.clientY; t0 = performance.now(); moved = false;
  });
  canvas.addEventListener("pointermove", (e) => {
    if (e.pointerId !== tid || mode !== "play" || over || paused) return;
    const step = canvas.getBoundingClientRect().width / COLS;
    while (e.clientX - tx > step) { tx += step; shift(1); moved = true; }
    while (tx - e.clientX > step) { tx -= step; shift(-1); moved = true; }
    if (performance.now() - t0 > 180) while (e.clientY - ty > step * 1.2) { ty += step * 1.2; if (!grounded()) { cur = { ...cur, y: cur.y + 1 }; score += 1; } moved = true; }
  });
  canvas.addEventListener("pointerup", (e) => {
    if (e.pointerId !== tid) return;
    tid = -1;
    if (mode !== "play") return;
    if (over) { if (!race.active && performance.now() - overAt > 500) reset(); return; }
    if (start()) return;
    const dt = performance.now() - t0, dx = e.clientX - x0, dy = e.clientY - y0;
    if (!moved && dt < 280 && Math.hypot(dx, dy) < 14) { tryMove(rotate(board, cur, 1), tts.rotate); return; }
    if (dt < 320 && Math.abs(dy) > 45 && Math.abs(dy) > Math.abs(dx) * 1.5) { if (dy > 0) hardDrop(); else doHold(); }
  });
  canvas.addEventListener("pointercancel", () => { tid = -1; });

  let panelT = 0;
  host.loop((dt) => {
    const now = performance.now();
    if (race.racing && raceEnd && now >= raceEnd && !over) end();
    if (!over && !paused && !(sw.sheetOpen && !race.active)) {
      if (mode === "ai") {
        aiT += dt;
        let n = 0;
        while (aiT >= stepEvery && n++ < (stepEvery === 0 ? 60 : 4) && !over) { aiStep(); aiT -= stepEvery || aiT; }
      } else {
        const ms = dt * 1000;
        if (dasDir) {
          dasT += ms;
          if (dasT >= DAS) { arrT += ms; while (arrT >= ARR) { arrT -= ARR; if (!shift(dasDir)) { arrT = 0; break; } } }
        }
        const interval = soft ? SOFT : Math.max(70, 800 - (level() - 1) * 65);
        gravityT += ms;
        while (gravityT >= interval && !grounded()) { gravityT -= interval; cur = { ...cur, y: cur.y + 1 }; if (soft) score += 1; }
        if (grounded()) {
          gravityT = Math.min(gravityT, interval);
          lockT += ms;
          if (lockT >= LOCK) place();
        } else lockT = 0;
      }
    }
    draw(now, dt);
    if (now - panelT > 250) { panelT = now; paintStats(); }
  });
  host.onExit(() => evoJob?.cancel());
  paintWeights();
  reset();
}
