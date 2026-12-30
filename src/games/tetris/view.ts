import { think, type Job } from "../../core/ai";
import { h, hiDpi, segmented } from "../../core/dom";
import { L, fmt } from "../../core/i18n";
import type { Host } from "../../core/shell";
import { sfx } from "../../core/sfx";
import { touchPad } from "../../core/touch";
import { best as record, load, record as rec, save } from "../../core/store";
import { bars, spark, stats } from "../../core/viz";
import { DEFAULT_WEIGHTS, best, type GenInfo, type Placement, type Weights } from "./ai";
import { COLS, ROWS, SCORE, SHAPES, bag, cells, dropY, fits, lock, rotate, spawn, type Kind, type Piece } from "./engine";
import "./tetris.css";

type Mode = "ai" | "play";
const CELL = 30;
const COLORS = ["#22e4ff", "#ffd23f", "#b06cff", "#7dff6a", "#ff4d6d", "#4d7dff", "#ff8a3d"];
// Handling, in milliseconds: delayed auto shift, auto repeat rate, lock delay and how many moves may reset it.
const DAS = 150, ARR = 40, SOFT = 30, LOCK = 500, LOCK_RESETS = 15;
const EVO = { generations: 10, population: 14, pieces: 200, ceiling: 8, seeds: 3 };

export function mount(host: Host): void {
  let mode: Mode = "ai";
  let stepEvery = 0.03; // seconds per AI move; 0 = turbo
  let hint = true;
  let weights: Weights = load<Weights>("tetris.weights", DEFAULT_WEIGHTS);
  let board = new Uint8Array(COLS * ROWS);
  let next = bag();
  let queue: Kind[] = [];
  let cur: Piece = spawn(0);
  let hold: Kind | null = null, canHold = true, holds = 0;
  let target: Placement | null = null;
  let aiHold = false; // the AI's plan for this piece starts with a hold
  let top: Placement[] = [];
  let over = false, paused = false;
  let lines = 0, score = 0, pieces = 0;
  let gravityT = 0, aiT = 0, lockT = 0, lockResets = 0;
  let dasDir = 0, dasT = 0, arrT = 0, soft = false;
  const held = { left: false, right: false };
  let evo: GenInfo | null = null;
  let evoJob: Job<GenInfo> | null = null;
  let flash: number[] = [];

  const canvas = h("canvas", { class: "arena tetris" });
  const g = hiDpi(canvas, COLS * CELL, ROWS * CELL);
  const holdCanvas = h("canvas", { class: "holdc" });
  const hg = hiDpi(holdCanvas, 120, 72);
  const nextCanvas = h("canvas", { class: "nextc" });
  const ng = hiDpi(nextCanvas, 120, 300);
  const scoreEl = h("div", { class: "t-score" });
  const side = h("div", { class: "t-side" }, h("small", {}, L("TUT", "HOLD")), holdCanvas, h("small", {}, L("SIRADAKİ", "NEXT")), nextCanvas, scoreEl);
  host.stage.append(h("div", { class: "tetris-col" }, h("div", { class: "arena-wrap t-wrap" }, canvas), side));
  host.stage.append(h("div", { class: "hint t-hint" },
    h("span", { class: "kbd" }, "← →"), L(" kaydır · ", " move · "), h("span", { class: "kbd" }, "↑ X"), " / ", h("span", { class: "kbd" }, "Z"), L(" döndür · ", " rotate · "),
    h("span", { class: "kbd" }, "↓"), L(" hızlı · ", " soft drop · "), h("span", { class: "kbd" }, "Space"), L(" bırak · ", " hard drop · "),
    h("span", { class: "kbd" }, "C"), L(" tut · ", " hold · "), h("span", { class: "kbd" }, "P"), L(" duraklat", " pause")));
  const pad = touchPad([
    { code: "ArrowLeft", label: "◀", area: "left" }, { code: "ArrowRight", label: "▶", area: "right" },
    { code: "ArrowDown", label: "▼", area: "down" }, { code: "ArrowUp", label: "⟳", area: "up" },
    { code: "KeyC", label: L("TUT", "HOLD"), area: "b", wide: true },
    { code: "Space", label: L("BIRAK", "DROP"), area: "a", wide: true },
  ]);
  pad.classList.add("t-pad");
  host.stage.append(pad);
  host.stage.append(h("div", { class: "hint t-touchhint" }, L("Tahtada: sürükle = kaydır · dokun = döndür · aşağı fırlat = bırak · yukarı fırlat = tut", "On the board: drag = move · tap = rotate · flick down = drop · flick up = hold")));

  host.controls.append(
    segmented<Mode>([["ai", L("AI oynasın", "AI plays")], ["play", L("Sen oyna", "You play")]], mode, (m) => { mode = m; reset(); }),
    segmented<string>([["0.25", L("Yavaş", "Slow")], ["0.08", L("Normal", "Normal")], ["0.03", L("Hızlı", "Fast")], ["0", L("Turbo", "Turbo")]], "0.03", (v) => { stepEvery = Number(v); }),
    segmented<string>([["on", L("AI ipucu açık", "AI hint on")], ["off", L("Kapalı", "Off")]], "on", (v) => { hint = v === "on"; }),
    h("button", { class: "btn pri", onclick: () => reset() }, L("Yeniden başla", "Restart")),
  );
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

  const W_NAMES = () => [L("Toplam yükseklik", "Aggregate height"), L("Silinen satır", "Lines cleared"), L("Boşluk", "Holes"), L("Pürüzlülük", "Bumpiness")];
  function paintWeights() {
    const max = Math.max(...weights.map(Math.abs));
    wEl.innerHTML = bars(weights.map((w, i) => ({ label: W_NAMES()[i], value: Math.abs(w) / max, text: (w >= 0 ? "+" : "") + w.toFixed(2), hot: w > 0 })), "wide") +
      `<p class="hint" style="text-align:left;margin:8px 0 0">${L("Her yerleşim bu dört özelliğin ağırlıklı toplamıyla puanlanır. Eksi ağırlık o özellikten kaçındığı anlamına gelir.", "Each placement is scored by a weighted sum of these features. A negative weight means it avoids that feature.")}</p>`;
  }

  function reset() {
    board = new Uint8Array(COLS * ROWS);
    next = bag();
    queue = [next(), next(), next()];
    hold = null; canHold = true; holds = 0;
    over = false; paused = mode === "play";
    lines = 0; score = 0; pieces = 0; flash = [];
    dasDir = 0; soft = false; held.left = held.right = false;
    newPiece(queue.shift()!);
    host.status(mode === "ai" ? L("Yapay zekâ oynuyor", "The AI is playing") : L("Başlamak için bir tuşa bas", "Press any key to start"));
  }
  function newPiece(k: Kind) {
    queue.push(next());
    cur = spawn(k);
    gravityT = 0; lockT = 0; lockResets = 0;
    if (!fits(board, cur)) return end();
    replan();
  }
  /** Plans the current piece, and also what holding would give if a hold is allowed. */
  function replan() {
    if (over) return;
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
    sfx.rotate();
    if (hold === null) { hold = k; newPiece(queue.shift()!); return true; }
    const swap = hold;
    hold = k;
    cur = spawn(swap);
    gravityT = 0; lockT = 0; lockResets = 0;
    if (!fits(board, cur)) end(); else replan();
    return true;
  }
  function end() {
    over = true;
    sfx.lose();
    const isRec = mode === "play" && score > 0 && record("tetris", score);
    host.status(`${L("Oyun bitti", "Game over")} · ${fmt(lines)} ${L("satır", "lines")} · ${fmt(score)}${isRec ? " · " + L("yeni rekor!", "new record!") : ""}`, "bad");
    if (mode === "ai") setTimeout(() => { if (!host.closed && mode === "ai" && over) reset(); }, 2500);
  }
  function place() {
    const n = lock(board, cur);
    pieces++;
    canHold = true;
    if (n < 0) return end();
    if (n) { lines += n; score += SCORE[n] * level(n); sfx.clear(n); flash = [performance.now()]; } else sfx.lock();
    newPiece(queue.shift()!);
  }
  // Level counts from the lines before this clear, so the multiplier matches the speed you played it at.
  const level = (justCleared = 0) => 1 + Math.floor((lines - justCleared) / 10);
  const grounded = () => !fits(board, { ...cur, y: cur.y + 1 });

  function aiStep() {
    if (aiHold && canHold) { doHold(); return; }
    if (!target) { cur = { ...cur, y: dropY(board, cur) }; place(); return; }
    if (cur.rot !== target.piece.rot) { const r = rotate(board, cur, 1); if (r) { cur = r; return; } }
    if (cur.x < target.piece.x && fits(board, { ...cur, x: cur.x + 1 })) { cur = { ...cur, x: cur.x + 1 }; return; }
    if (cur.x > target.piece.x && fits(board, { ...cur, x: cur.x - 1 })) { cur = { ...cur, x: cur.x - 1 }; return; }
    cur = { ...cur, y: dropY(board, cur) };
    place();
  }

  // ---- player moves ----
  /** Tries a move; a successful move on the ground restarts the lock timer (a limited number of times). */
  function tryMove(p: Piece | null, sound: () => void = sfx.shift): boolean {
    if (!p || !fits(board, p)) return false;
    const wasGround = grounded();
    cur = p;
    sound();
    if (wasGround || grounded()) { if (lockResets < LOCK_RESETS) { lockT = 0; lockResets++; } }
    return true;
  }
  const shift = (d: number) => tryMove({ ...cur, x: cur.x + d });
  function hardDrop() {
    const y = dropY(board, cur);
    score += 2 * (y - cur.y);
    cur = { ...cur, y };
    sfx.drop();
    place();
  }
  function start() {
    if (paused) { paused = false; host.status(L("Sen oynuyorsun", "You're playing")); return true; }
    return false;
  }
  function pause() {
    if (mode !== "play" || over || paused) return;
    paused = true; dasDir = 0; soft = false; held.left = held.right = false;
    host.status(L("Duraklatıldı · devam için bir tuşa bas", "Paused · press any key to go on"));
  }

  function paintFeat() {
    if (!target) return;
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
    // Current vs the best AI so far, both normalised the same way, so you can see what evolution changed.
    const n = (w: Weights) => { const m = Math.hypot(...w) || 1; return w.map((x) => x / m); };
    const a = n(weights), b = n(evo.weights);
    const same = a.every((x, i) => Math.abs(x - b[i]) < 1e-6);
    evoCmp.innerHTML = `<table class="t-cmp"><tr><th></th><th>${L("Şu an", "Now")}</th><th>${L("Evrilmiş", "Evolved")}</th></tr>` +
      W_NAMES().map((nm, i) => `<tr><td>${nm}</td><td>${a[i].toFixed(2)}</td><td class="${Math.abs(b[i]) > Math.abs(a[i]) ? "up" : "down"}">${b[i].toFixed(2)}</td></tr>`).join("") + "</table>" +
      (same ? `<p class="hint" style="text-align:left;margin:6px 0 0">${L("Bu ağırlıklar şu an kullanılıyor.", "These weights are in use now.")}</p>` : "");
    spark(evoChart, [{ data: evo.history.map((x) => x.best), color: "#ffd23f" }, { data: evo.history.map((x) => x.avg), color: "#8b6cff" }]);
  }

  // ---- drawing ----
  function drawCell(ctx: CanvasRenderingContext2D, x: number, y: number, kind: number, alpha = 1, size = CELL) {
    const c = COLORS[kind];
    ctx.globalAlpha = alpha;
    ctx.fillStyle = c;
    ctx.shadowColor = c;
    ctx.shadowBlur = 10;
    ctx.beginPath();
    ctx.roundRect(x * size + 2, y * size + 2, size - 4, size - 4, 5);
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.fillStyle = "rgba(255,255,255,.25)";
    ctx.fillRect(x * size + 5, y * size + 5, size - 14, 3);
    ctx.globalAlpha = 1;
  }
  function mini(ctx: CanvasRenderingContext2D, k: Kind, oy: number, alpha: number) {
    const shape = SHAPES[k][0];
    const xs = shape.map((c) => c[0]), ys = shape.map((c) => c[1]);
    const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
    const ox = (120 / 22 - (maxX - minX + 1)) / 2 - minX, oyy = (72 / 22 - (maxY - minY + 1)) / 2 - minY;
    ctx.save(); ctx.translate(0, oy);
    for (const [x, y] of shape) drawCell(ctx, x + ox, y + oyy, k, alpha, 22);
    ctx.restore();
  }
  function draw(now: number) {
    g.fillStyle = "#07060f";
    g.fillRect(0, 0, COLS * CELL, ROWS * CELL);
    g.strokeStyle = "rgba(139,108,255,.07)";
    for (let x = 1; x < COLS; x++) { g.beginPath(); g.moveTo(x * CELL, 0); g.lineTo(x * CELL, ROWS * CELL); g.stroke(); }
    for (let y = 1; y < ROWS; y++) { g.beginPath(); g.moveTo(0, y * CELL); g.lineTo(COLS * CELL, y * CELL); g.stroke(); }
    for (let i = 0; i < board.length; i++) if (board[i]) drawCell(g, i % COLS, Math.floor(i / COLS), board[i] - 1);
    if (!over) {
      // AI target (outline); in play mode only when the hint is on and it is for the piece in hand
      if (target && (mode === "ai" || (hint && !aiHold))) {
        g.strokeStyle = "#ffd23f"; g.lineWidth = 2; g.setLineDash([4, 4]);
        for (const [x, y] of cells(target.piece)) if (y >= 0) g.strokeRect(x * CELL + 3, y * CELL + 3, CELL - 6, CELL - 6);
        g.setLineDash([]);
      }
      if (mode === "play") for (const [x, y] of cells({ ...cur, y: dropY(board, cur) })) if (y >= 0) drawCell(g, x, y, cur.kind, 0.18);
      // A piece resting on the stack dims as its lock timer runs out.
      const fade = mode === "play" && grounded() ? 1 - 0.45 * Math.min(1, lockT / LOCK) : 1;
      for (const [x, y] of cells(cur)) if (y >= 0) drawCell(g, x, y, cur.kind, fade);
    }
    if (flash.length && now - flash[0] < 220 && (mode === "play" || stepEvery > 0)) { g.fillStyle = `rgba(255,255,255,${0.18 * (1 - (now - flash[0]) / 220)})`; g.fillRect(0, 0, COLS * CELL, ROWS * CELL); }
    if (over || paused) {
      g.fillStyle = "rgba(7,6,15,.6)"; g.fillRect(0, 0, COLS * CELL, ROWS * CELL);
      g.fillStyle = "#f2efff"; g.font = "800 24px system-ui"; g.textAlign = "center";
      g.fillText(over ? L("OYUN BİTTİ", "GAME OVER") : pieces ? L("DURAKLADI", "PAUSED") : L("HAZIR", "READY"), (COLS * CELL) / 2, (ROWS * CELL) / 2);
    }
    hg.clearRect(0, 0, 120, 72);
    if (hold !== null) mini(hg, hold, 0, canHold ? 1 : 0.35);
    ng.clearRect(0, 0, 120, 300);
    queue.forEach((k, i) => mini(ng, k, i * 96 + 4, i ? 0.55 : 1));
    scoreEl.innerHTML = `<small>${L("SATIR", "LINES")}</small><b>${fmt(lines)}</b><small>${L("SKOR", "SCORE")}</small><b>${fmt(score)}</b>`;
  }

  // ---- input ----
  host.on("keydown", (e) => {
    if (mode !== "play") return;
    const code = e.code;
    if (!["ArrowLeft", "ArrowRight", "ArrowDown", "ArrowUp", "KeyX", "KeyZ", "KeyC", "ShiftLeft", "ShiftRight", "ControlLeft", "Space", "Enter", "KeyP", "Escape"].includes(code)) return;
    e.preventDefault();
    if (e.repeat) return; // auto repeat is our own (DAS/ARR), not the keyboard's
    if (over) { if (code === "Space" || code === "Enter") reset(); return; }
    if (start()) return;
    switch (code) {
      case "ArrowLeft": held.left = true; dasDir = -1; dasT = 0; arrT = 0; shift(-1); break;
      case "ArrowRight": held.right = true; dasDir = 1; dasT = 0; arrT = 0; shift(1); break;
      case "ArrowDown": soft = true; gravityT = Math.max(gravityT, SOFT); break;
      case "ArrowUp": case "KeyX": tryMove(rotate(board, cur, 1), sfx.rotate); break;
      case "KeyZ": case "ControlLeft": tryMove(rotate(board, cur, -1), sfx.rotate); break;
      case "KeyC": case "ShiftLeft": case "ShiftRight": doHold(); break;
      case "Space": hardDrop(); break;
      case "KeyP": case "Escape": pause(); break;
    }
  });
  host.on("keyup", (e) => {
    if (e.code === "ArrowLeft") { held.left = false; if (dasDir === -1) { dasDir = held.right ? 1 : 0; dasT = 0; } }
    else if (e.code === "ArrowRight") { held.right = false; if (dasDir === 1) { dasDir = held.left ? -1 : 0; dasT = 0; } }
    else if (e.code === "ArrowDown") soft = false;
  });
  // Leaving the tab or window pauses a game you are playing.
  const away = () => { if (document.hidden) pause(); };
  document.addEventListener("visibilitychange", away);
  host.on("blur", () => pause());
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
    // a slow drag downwards soft-drops (a quick flick is a hard drop, handled on release)
    if (performance.now() - t0 > 180) while (e.clientY - ty > step * 1.2) { ty += step * 1.2; if (!grounded()) { cur = { ...cur, y: cur.y + 1 }; score += 1; } moved = true; }
  });
  canvas.addEventListener("pointerup", (e) => {
    if (e.pointerId !== tid) return;
    tid = -1;
    if (mode !== "play") return;
    if (over) { reset(); return; }
    if (start()) return;
    const dt = performance.now() - t0, dx = e.clientX - x0, dy = e.clientY - y0;
    if (!moved && dt < 280 && Math.hypot(dx, dy) < 14) { tryMove(rotate(board, cur, 1), sfx.rotate); return; }
    if (dt < 320 && Math.abs(dy) > 45 && Math.abs(dy) > Math.abs(dx) * 1.5) { if (dy > 0) hardDrop(); else doHold(); }
  });
  canvas.addEventListener("pointercancel", () => { tid = -1; });

  let panelT = 0;
  host.loop((dt, now) => {
    if (!over && !paused) {
      if (mode === "ai") {
        aiT += dt;
        let n = 0;
        while (aiT >= stepEvery && n++ < (stepEvery === 0 ? 60 : 4) && !over) { aiStep(); aiT -= stepEvery || aiT; }
      } else {
        const ms = dt * 1000;
        // horizontal auto repeat
        if (dasDir) {
          dasT += ms;
          if (dasT >= DAS) { arrT += ms; while (arrT >= ARR) { arrT -= ARR; if (!shift(dasDir)) { arrT = 0; break; } } }
        }
        // gravity (soft drop is just faster gravity that also scores)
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
    draw(now);
    if (now - panelT > 250) { panelT = now; paintStats(); }
  });
  host.onExit(() => evoJob?.cancel());
  paintWeights();
  reset();
}
