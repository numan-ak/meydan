import { h, hiDpi, segmented } from "../../core/dom";
import { L, fmt } from "../../core/i18n";
import { raceRoom } from "../../core/race";
import type { Host } from "../../core/shell";
import { sfx } from "../../core/sfx";
import { sns } from "./sound";
import { isTouch } from "../../core/touch";
import { best, record } from "../../core/store";
import { spark, stats } from "../../core/viz";
import { floatStick } from "../bomber/kit/float";
import { newSeed, seeded } from "../bomber/kit/rng";
import { sideways } from "../bomber/kit/sideways";
import { DIRS, plan, type Plan, type Snake } from "./ai";
import { placeFood, playSpeed } from "./rules";
import "./snake.css";

type Mode = "auto" | "play";
const W = 20, H = 20, CELL = 30, TOP = 46; // the HUD band above the grid
const CW = W * CELL, CH = H * CELL + TOP;
/** A race lasts this long; the longest snake when time runs out (or when everyone has crashed) wins. */
const RACE_MS = 120_000;
const AUTO_SPEEDS: Record<string, number> = { "1": 8, "2": 14, "3": 30, "4": 90 };

interface Spark { x: number; y: number; vx: number; vy: number; life: number; max: number; col: string }
interface Pop { x: number; y: number; t0: number; text: string }

export function mount(host: Host): void {
  let mode: Mode = isTouch() ? "play" : "auto";
  let pace = "2";
  let showAI = mode === "auto";
  let s: Snake;
  let dir = 1, queued: number[] = [];
  let alive = true, paused = false, steps = 0, eaten = 0;
  let pl: Plan | null = null;
  let acc = 0;
  let lengths: number[] = [];
  let totalNodes = 0;
  let stall = 0;
  let seen = new Map<string, number>();
  let rand = seeded(newSeed());
  let lastTail = -1; // the cell the tail left on the last step (for smooth drawing)
  let deadAt = 0, foodAt = 0, shake = 0, raceEnd = 0, timeUp = false, newRecord = false;
  let sparks: Spark[] = [], pops: Pop[] = [], gulps: number[] = [];

  // ---------- layout ----------
  const canvas = h("canvas", { class: "arena snake", role: "img", "aria-label": L("Yılan oyun alanı", "Snake play area") });
  const g = hiDpi(canvas, CW, CH);
  const cta = h("button", { class: "ak-cta", type: "button", onclick: () => setMode("play") }, h("i", {}), L("Sen oyna", "Play"), h("small", {}, L("A* izliyorsun", "watching A*")));
  const zone = h("div", { class: "sn-zone" });
  const pauseBtn = h("button", { class: "ak round sn-pause", type: "button", "aria-label": L("Duraklat", "Pause") }, "❚❚");
  const pad = h("div", { class: "ak-pad sn-pad" }, h("div", { class: "ak-l" }, zone), h("div", { class: "ak-r" }, pauseBtn));
  host.stage.append(h("div", { class: "arena-col snake-col sw-col" },
    h("div", { class: "arena-wrap ak-box" }, canvas, cta),
    h("div", { class: "hint" }, h("span", { class: "kbd" }, "← ↑ → ↓"), " / ", h("span", { class: "kbd" }, "WASD"), L(" yön · ", " steer · "), h("span", { class: "kbd" }, "P"), L(" duraklat", " pause")),
    pad));
  const stick = floatStick([zone, canvas], {
    dir: (d) => { if (d >= 0) steer(d); },
    accept: () => mode === "play",
    tap: () => { if (mode === "play" && !alive && !race.racing && performance.now() - deadAt > 500) reset(); else if (paused && alive) resume(); },
  });
  stick.rest(zone, L("başparmağını koy, sürükle", "thumb down, drag"));
  document.body.append(stick.el);
  host.onExit(() => stick.el.remove());
  host.on("blur", () => stick.cancel());
  pauseBtn.addEventListener("pointerdown", (e) => { e.preventDefault(); if (paused) resume(); else pause(L("Duraklatıldı", "Paused")); });

  const modeSeg = segmented<Mode>([["play", L("Sen oyna", "You play")], ["auto", L("Otopilot (A*)", "Autopilot (A*)")]], mode, (m) => { mode = m; reset(); });
  host.controls.append(
    modeSeg,
    segmented<string>([["1", L("Yavaş", "Slow")], ["2", L("Normal", "Normal")], ["3", L("Hızlı", "Fast")], ["4", L("Turbo", "Turbo")]], pace, (v) => { pace = v; }),
    segmented<string>([["on", L("AI görünümü açık", "AI view on")], ["off", L("Kapalı", "Off")]], showAI ? "on" : "off", (v) => { showAI = v === "on"; }),
    h("button", { class: "btn pri", onclick: () => reset() }, L("Yeniden başla", "Restart")),
  );
  const sw = sideways(host, { id: "snake", ratio: CW / CH, restart: () => reset() });
  const setMode = (m: Mode) => { (modeSeg.querySelector(`[data-v="${m}"]`) as HTMLButtonElement | null)?.click(); };

  const statEl = host.section(L("Durum", "State"));
  const planEl = host.section(L("Plan", "Plan"));
  const chartBox = host.section(L("Uzunluk", "Length"));
  const chart = h("canvas", { class: "chart" });
  chartBox.append(chart);

  const race = raceRoom(host, "snake", {
    kind: "score",
    unit: () => L("uzunluk", "length"),
    settings: () => ({ pace: pace === "4" ? "3" : pace }),
    start(seed, set) {
      const p = (set as { pace?: string } | null)?.pace;
      if (p && p in AUTO_SPEEDS) pace = p;
      mode = "play";
      (modeSeg.querySelector('[data-v="play"]') as HTMLElement | null)?.classList.add("on");
      (modeSeg.querySelector('[data-v="auto"]') as HTMLElement | null)?.classList.remove("on");
      reset(seed);
      paused = false;
      raceEnd = performance.now() + RACE_MS;
      report();
      host.status(L("Yarış! En uzun yılan kazanır", "Race! The longest snake wins"));
    },
    exit() { raceEnd = 0; reset(); },
  });

  // ---------- rules ----------
  function reset(seed = newSeed()) {
    rand = seeded(seed);
    const mid = Math.floor(H / 2) * W + 4;
    s = { w: W, h: H, body: [mid, mid - 1, mid - 2], food: 0 };
    s.food = placeFood(s, rand);
    dir = 1; queued = []; alive = true; paused = mode === "play"; steps = 0; eaten = 0; acc = 0; lengths = [3]; totalNodes = 0; stall = 0; seen = new Map();
    pl = null; lastTail = s.body[2]; deadAt = 0; foodAt = performance.now(); timeUp = false; newRecord = false;
    sparks = []; pops = []; gulps = [];
    if (!race.racing) raceEnd = 0;
    cta.hidden = mode !== "auto" || race.active;
    host.status(mode === "auto" ? L("Otopilot sürüyor", "Autopilot driving") : isTouch() ? L("Başlamak için sürükle", "Drag to start") : L("Başlamak için bir yön tuşuna bas", "Press an arrow key to start"));
    updatePanel();
  }
  const speed = () => mode === "auto" ? AUTO_SPEEDS[pace] : playSpeed(pace, eaten);

  function tick() {
    if (!alive || paused) return;
    if (mode === "auto") {
      pl = plan(s, stall, rand);
      totalNodes += pl.nodes;
      dir = pl.dir;
    } else {
      if (queued.length) dir = queued.shift()!;
      pl = showAI && !race.active ? plan(s, stall) : null;
    }
    const head = s.body[0];
    const x = (head % W) + DIRS[dir][0], y = Math.floor(head / W) + DIRS[dir][1];
    const nx = y * W + x;
    const tail = s.body[s.body.length - 1];
    if (x < 0 || y < 0 || x >= W || y >= H || (s.body.includes(nx) && nx !== tail)) return die();
    s.body.unshift(nx);
    if (nx === s.food) {
      eaten++;
      lastTail = s.body[s.body.length - 1];
      sns.eat(s.body.length);
      burst(nx);
      gulps.push(performance.now());
      if (s.body.length % 10 === 0) sfx.point();
      if (s.body.length >= W * H) { alive = false; deadAt = performance.now(); host.status(L("Tahta doldu! Mükemmel oyun", "Board filled! Perfect game"), "good"); sfx.win(); report(); return; }
      s.food = placeFood(s, rand);
      foodAt = performance.now();
      stall = 0; seen.clear();
      report();
    } else { lastTail = s.body.pop()!; stall++; }
    steps++;
    if (mode === "auto" && stall > s.body.length) {
      const key = s.body.join(",");
      const n = (seen.get(key) ?? 0) + 1;
      seen.set(key, n);
      if (n >= 3) return die(true);
    }
    if (steps % 5 === 0) { lengths.push(s.body.length); if (lengths.length > 200) lengths.shift(); }
  }
  function report() { if (race.racing) race.report({ score: s.body.length, done: !alive }); }
  function die(looped = false) {
    alive = false;
    deadAt = performance.now();
    shake = timeUp ? 0 : 1;
    if (!timeUp && !looped) sns.bump();
    sfx.lose();
    navigator.vibrate?.([40, 30, 90]);
    newRecord = mode === "play" && !race.active && s.body.length > 3 && best("snake", s.body.length);
    report();
    if (looped) host.status(`${L("Döngüde kaldı: yeme güvenle ulaşamıyor", "Stuck in a loop: no safe way to the food")} · ${L("uzunluk", "length")} ${s.body.length}`, "warn");
    else if (race.active) host.status(`${timeUp ? L("Süre doldu", "Time's up") : L("Çarptın", "You crashed")} · ${L("uzunluk", "length")} ${s.body.length} · ${L("diğerleri bekleniyor", "waiting for the others")}`, timeUp ? "good" : "bad");
    else host.status(`${L("Oyun bitti", "Game over")} · ${L("uzunluk", "length")} ${s.body.length}${newRecord ? " · " + L("yeni rekor!", "new record!") : ""}`, "bad");
    if (mode === "auto") setTimeout(() => { if (!host.closed && mode === "auto") reset(); }, 2400);
  }

  /** Queues a turn. Each turn is checked against the one before it, so quick double turns (up then left) work. */
  function steer(d: number) {
    if (mode !== "play") return;
    if (!alive) { if (race.active || performance.now() - deadAt < 500) return; reset(); }
    if (paused) resume();
    const last = queued.length ? queued[queued.length - 1] : dir;
    if (d === last || (d + 2) % 4 === last) return;
    if (queued.length < 3) queued.push(d);
  }
  function resume() {
    if (!alive || !paused) return;
    paused = false;
    host.status(race.active ? L("Yarış! En uzun yılan kazanır", "Race! The longest snake wins") : L("Yemeye git!", "Go eat!"));
  }
  function pause(why: string) {
    if (mode !== "play" || !alive || paused || race.racing || steps === 0) return;
    paused = true;
    host.status(why);
  }
  host.on("keydown", (e) => {
    if (mode !== "play") return;
    const el = e.target as HTMLElement | null;
    if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA")) return;
    const map: { [k: string]: number } = { ArrowUp: 0, KeyW: 0, ArrowRight: 1, KeyD: 1, ArrowDown: 2, KeyS: 2, ArrowLeft: 3, KeyA: 3 };
    if (e.code in map) { e.preventDefault(); if (!e.repeat) steer(map[e.code]); }
    else if (e.code === "Space" || e.code === "Enter") { e.preventDefault(); if (!alive && !race.active) reset(); else if (paused) resume(); }
    else if (e.code === "KeyP" || e.code === "Escape") { if (paused && alive) resume(); else pause(L("Duraklatıldı · devam için bir yön tuşu", "Paused · press an arrow to go on")); }
  });
  const away = () => { if (document.hidden) pause(L("Duraklatıldı", "Paused")); };
  document.addEventListener("visibilitychange", away);
  host.on("blur", () => pause(L("Duraklatıldı", "Paused")));
  host.onExit(() => document.removeEventListener("visibilitychange", away));

  // ---------- console ----------
  function updatePanel() {
    const fill = Math.round((s.body.length / (W * H)) * 100);
    statEl.innerHTML = stats([[L("Uzunluk", "Length"), s.body.length], [L("Hız", "Speed"), `${speed().toFixed(1)}/s`], [L("Adım", "Steps"), fmt(steps)], [L("Tahta doluluğu", "Board filled"), fill + "%"], [L("Yemsiz hamle", "Moves since food"), fmt(stall)], [L("Rekorun", "Your best"), fmt(record("snake").best)]]);
    const label = { food: L("Yeme git (güvenli)", "Go for food (safe)"), tail: L("Kuyruğu takip et", "Follow the tail"), space: L("En geniş alana kaç", "Flee to open space") };
    planEl.innerHTML = pl
      ? stats([[L("Strateji", "Strategy"), label[pl.strategy]], [L("Yol uzunluğu", "Path length"), pl.path.length], [L("A* düğüm (bu adım)", "A* nodes (this step)"), pl.nodes], [L("Toplam düğüm", "Total nodes"), fmt(totalNodes)]]) +
        `<p class="hint" style="text-align:left;margin:10px 0 0">${L("Yeme giden yolu bulduktan sonra, yedikten sonra kendi kuyruğuna boş hücrelerden ulaşıp ulaşamayacağını da kontrol eder. Ulaşamayacaksa riske girmez, kuyruğunu izler: kuyruğa giden yol açık kaldıkça ölmez. Tahta dolmaya yakınken bu kovalamaca bazen kapalı bir döngüye dönüşür; aynı konum üç kez tekrarlanırsa oyunu bitirir.", "After finding a path to the food it checks whether it could still reach its own tail through free cells after eating. If not, it doesn't take the risk and follows its tail: as long as that route stays open it cannot die. Near a full board the chase can turn into a closed loop; if the same position comes back three times it ends the game.")}</p>`
      : `<p class="hint" style="margin:0">${race.active ? L("Yarışta yapay zekâ yardımı kapalı.", "No AI help during a race.") : "—"}</p>`;
    spark(chart, [{ data: lengths, color: "#7dff6a" }]);
  }

  // ---------- drawing ----------
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const layer = (w: number, hh: number, paint: (c: CanvasRenderingContext2D) => void) => {
    const c = document.createElement("canvas");
    c.width = Math.round(w * dpr); c.height = Math.round(hh * dpr);
    const x = c.getContext("2d")!;
    x.scale(dpr, dpr);
    paint(x);
    return c;
  };
  // The static floor: drawn once.
  const floor = layer(CW, CH, (c) => {
    c.fillStyle = "#06080b"; c.fillRect(0, 0, CW, CH);
    const v = c.createRadialGradient(CW / 2, TOP + H * CELL / 2, 40, CW / 2, TOP + H * CELL / 2, CW * 0.75);
    v.addColorStop(0, "#0d1a14"); v.addColorStop(1, "#05070a");
    c.fillStyle = v; c.fillRect(0, TOP, CW, H * CELL);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      if ((x + y) % 2) { c.fillStyle = "rgba(125,255,106,.018)"; c.fillRect(x * CELL, TOP + y * CELL, CELL, CELL); }
      c.fillStyle = "rgba(160,255,190,.09)";
      c.fillRect(x * CELL + CELL / 2 - 1, TOP + y * CELL + CELL / 2 - 1, 2, 2);
    }
    c.strokeStyle = "rgba(125,255,106,.22)"; c.lineWidth = 1;
    c.strokeRect(0.5, TOP + 0.5, CW - 1, H * CELL - 1);
    const band = c.createLinearGradient(0, 0, 0, TOP);
    band.addColorStop(0, "#0b1110"); band.addColorStop(1, "#070a0b");
    c.fillStyle = band; c.fillRect(0, 0, CW, TOP);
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
  const cx = (c: number) => (c % W) * CELL + CELL / 2, cy = (c: number) => TOP + Math.floor(c / W) * CELL + CELL / 2;

  function burst(cell: number) {
    const x = cx(cell), y = cy(cell);
    for (let i = 0; i < 14; i++) {
      const a = (i / 14) * Math.PI * 2 + Math.random() * 0.4, v = 40 + Math.random() * 90;
      sparks.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 0, max: 0.35 + Math.random() * 0.3, col: i % 3 ? "rgba(255,90,220,.9)" : "rgba(255,240,250,.9)" });
    }
    pops.push({ x, y: y - 8, t0: performance.now(), text: String(s.body.length) });
  }

  const HEAD = ["#f4ffe9", "#c9ff9e"], BODY = [[125, 255, 106], [40, 220, 190]];
  const mix = (t: number, dead: number) => {
    const r = BODY[0][0] + (BODY[1][0] - BODY[0][0]) * t, gg = BODY[0][1] + (BODY[1][1] - BODY[0][1]) * t, b = BODY[0][2] + (BODY[1][2] - BODY[0][2]) * t;
    const grey = 90;
    return `rgb(${Math.round(r + (grey - r) * dead)},${Math.round(gg + (grey + 10 - gg) * dead)},${Math.round(b + (grey + 20 - b) * dead)})`;
  };

  function draw(now: number, dt: number) {
    const f = alive && !paused ? Math.min(1, acc) : 1;
    let ox = 0, oy = 0;
    if (shake > 0) { shake = Math.max(0, shake - dt * 3); ox = (Math.random() - 0.5) * 10 * shake; oy = (Math.random() - 0.5) * 10 * shake; }
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.drawImage(floor, 0, 0, CW, CH);
    g.save();
    g.translate(ox, oy);

    // AI view: explored cells and the planned path
    if (showAI && pl && !race.active) {
      g.fillStyle = "rgba(34,228,255,.06)";
      for (const c of pl.explored) g.fillRect((c % W) * CELL + 3, TOP + Math.floor(c / W) * CELL + 3, CELL - 6, CELL - 6);
      if (pl.path.length) {
        g.setLineDash([3, 7]); g.lineCap = "round";
        g.strokeStyle = pl.strategy === "food" ? "rgba(255,210,63,.75)" : "rgba(255,138,61,.75)";
        g.lineWidth = 2;
        g.beginPath(); g.moveTo(cx(s.body[0]), cy(s.body[0]));
        for (const c of pl.path) g.lineTo(cx(c), cy(c));
        g.stroke(); g.setLineDash([]);
      }
    }

    // food: a soft glowing orb that grows in, with a slow orbiting spark
    if (s.food >= 0) {
      const x = cx(s.food), y = cy(s.food);
      const k = Math.max(0, Math.min(1, (now - foodAt) / 260)), e = 1 - Math.pow(1 - k, 3);
      const r = CELL * (0.27 + 0.03 * Math.sin(now / 220)) * e;
      g.globalAlpha = 0.85 * e;
      g.drawImage(glow("rgba(255,63,216,.55)"), x - CELL * 1.2, y - CELL * 1.2, CELL * 2.4, CELL * 2.4);
      g.globalAlpha = 1;
      g.fillStyle = "#ff3fd8"; g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
      g.fillStyle = "rgba(255,255,255,.75)"; g.beginPath(); g.arc(x - r * 0.35, y - r * 0.35, r * 0.32, 0, Math.PI * 2); g.fill();
      const a = now / 600;
      g.fillStyle = "rgba(255,220,250,.8)"; g.beginPath(); g.arc(x + Math.cos(a) * CELL * 0.5, y + Math.sin(a) * CELL * 0.5, 1.6, 0, Math.PI * 2); g.fill();
    }

    // the snake: one continuous tube through the cell centres, the head and tail sliding between cells
    const b = s.body, n = b.length;
    const lerp = (a: number, c: number, t: number): [number, number] => [cx(a) + (cx(c) - cx(a)) * t, cy(a) + (cy(c) - cy(a)) * t];
    const pts: [number, number][] = [n > 1 ? lerp(b[1], b[0], f) : [cx(b[0]), cy(b[0])]];
    for (let i = 1; i < n; i++) pts.push([cx(b[i]), cy(b[i])]);
    if (alive && lastTail >= 0 && lastTail !== b[n - 1]) pts.push(lerp(lastTail, b[n - 1], f));
    const deadK = alive ? 0 : Math.min(1, (now - deadAt) / 700);
    const wide = CELL * 0.74;
    g.lineCap = "round"; g.lineJoin = "round";
    const path = (from: number, to: number) => { g.beginPath(); g.moveTo(pts[from][0], pts[from][1]); for (let i = from + 1; i <= to; i++) g.lineTo(pts[i][0], pts[i][1]); };
    // soft glow under the body (a wide faint stroke instead of shadowBlur)
    if (!deadK) { g.strokeStyle = "rgba(125,255,106,.08)"; g.lineWidth = wide * 1.9; path(0, pts.length - 1); g.stroke(); }
    // body in chunks, head colour to tail colour; dying, the colour drains from head to tail
    const K = Math.min(10, Math.max(1, pts.length - 1));
    for (let k = 0; k < K; k++) {
      const a = Math.floor((k / K) * (pts.length - 1)), c = Math.max(a + 1, Math.floor(((k + 1) / K) * (pts.length - 1)));
      if (a >= pts.length - 1) break;
      const drained = Math.max(0, Math.min(1, deadK * 1.6 - (k / K) * 0.6));
      g.strokeStyle = mix(k / K, drained);
      g.lineWidth = wide * (1 - (k / K) * 0.16);
      path(a, Math.min(c, pts.length - 1)); g.stroke();
    }
    if (pts.length === 1) { g.fillStyle = mix(0, deadK); g.beginPath(); g.arc(pts[0][0], pts[0][1], wide / 2, 0, Math.PI * 2); g.fill(); }
    // sheen along the top of the tube
    g.strokeStyle = `rgba(255,255,255,${0.11 * (1 - deadK)})`; g.lineWidth = wide * 0.16;
    g.save(); g.translate(-wide * 0.09, -wide * 0.11); path(0, pts.length - 1); g.stroke(); g.restore();
    // a gulp travels down the body after each bite
    gulps = gulps.filter((t0) => (now - t0) / 1000 * 30 < pts.length).slice(-3);
    for (const t0 of gulps) {
      const i = Math.max(0, Math.floor((now - t0) / 1000 * 30)), k = i / Math.max(1, pts.length);
      const p = pts[Math.min(pts.length - 1, i)];
      g.fillStyle = mix(Math.min(1, k), deadK);
      g.beginPath(); g.arc(p[0], p[1], wide * (0.5 + 0.14 * Math.sin(Math.PI * Math.min(1, k * 1.4))) * (1 - k * 0.2), 0, Math.PI * 2); g.fill();
    }
    // head with eyes looking where it goes
    const [hx, hy] = pts[0];
    const dd = alive && queued.length && f > 0.75 ? queued[0] : dir;
    const [dx, dy] = DIRS[dd];
    g.fillStyle = deadK ? mix(0, deadK) : HEAD[0];
    if (!deadK) g.drawImage(glow("rgba(180,255,150,.35)"), hx - CELL, hy - CELL, CELL * 2, CELL * 2);
    g.beginPath(); g.arc(hx, hy, wide * 0.56, 0, Math.PI * 2); g.fill();
    const blink = alive && (now % 3800) < 120;
    for (const side of [-1, 1]) {
      const ex = hx + dx * 5 + -dy * side * 6, ey = hy + dy * 5 + dx * side * 6;
      g.fillStyle = "#07110b";
      if (blink) g.fillRect(ex - 3, ey - 0.8, 6, 1.6);
      else if (deadK) { g.strokeStyle = "#07110b"; g.lineWidth = 1.6; g.beginPath(); g.moveTo(ex - 2.5, ey - 2.5); g.lineTo(ex + 2.5, ey + 2.5); g.moveTo(ex + 2.5, ey - 2.5); g.lineTo(ex - 2.5, ey + 2.5); g.stroke(); }
      else { g.beginPath(); g.arc(ex + dx * 1, ey + dy * 1, 2.6, 0, Math.PI * 2); g.fill(); g.fillStyle = "#fff"; g.beginPath(); g.arc(ex + dx * 1 - 0.8, ey + dy * 1 - 0.8, 0.9, 0, Math.PI * 2); g.fill(); }
    }
    // a quick tongue flick now and then
    if (alive && !paused && (now % 2600) < 160) {
      g.strokeStyle = "#ff4d6d"; g.lineWidth = 1.6;
      const tx = hx + dx * wide * 0.56, ty = hy + dy * wide * 0.56;
      g.beginPath(); g.moveTo(tx, ty); g.lineTo(tx + dx * 7, ty + dy * 7); g.lineTo(tx + dx * 10 - dy * 3, ty + dy * 10 + dx * 3); g.moveTo(tx + dx * 7, ty + dy * 7); g.lineTo(tx + dx * 10 + dy * 3, ty + dy * 10 - dx * 3); g.stroke();
    }

    // sparks and score pops
    for (const p of sparks) { p.life += dt; p.x += p.vx * dt; p.y += p.vy * dt; p.vx *= 0.92; p.vy *= 0.92; }
    sparks = sparks.filter((p) => p.life < p.max);
    for (const p of sparks) { const a = 1 - p.life / p.max; g.globalAlpha = a; g.drawImage(glow(p.col), p.x - 5, p.y - 5, 10, 10); }
    g.globalAlpha = 1;
    pops = pops.filter((p) => now - p.t0 < 700);
    g.textAlign = "center"; g.font = "800 20px ui-monospace, monospace";
    for (const p of pops) { const k = (now - p.t0) / 700; g.globalAlpha = 1 - k; g.fillStyle = "#f4ffe9"; g.fillText(p.text, p.x, p.y - k * 22); }
    g.globalAlpha = 1;
    g.restore();

    // HUD band
    g.textAlign = "left"; g.fillStyle = "rgba(200,255,210,.5)"; g.font = "700 13px ui-monospace, monospace";
    g.fillText(L("UZUNLUK", "LENGTH"), 14, 17);
    g.fillStyle = "#eaffe2"; g.font = "800 24px ui-monospace, monospace"; g.fillText(String(n), 14, 40);
    const bestN = record("snake").best;
    g.textAlign = "right";
    if (raceEnd && race.racing) {
      const left = Math.max(0, raceEnd - now);
      g.fillStyle = "rgba(200,255,210,.5)"; g.font = "700 13px ui-monospace, monospace"; g.fillText(L("SÜRE", "TIME"), CW - 14, 17);
      g.fillStyle = left < 15000 ? "#ff8a3d" : "#eaffe2"; g.font = "800 24px ui-monospace, monospace";
      g.fillText(`${Math.floor(left / 60000)}:${String(Math.floor((left % 60000) / 1000)).padStart(2, "0")}`, CW - 14, 40);
    } else {
      g.fillStyle = "rgba(200,255,210,.5)"; g.font = "700 13px ui-monospace, monospace"; g.fillText(mode === "auto" ? "A*" : L("REKOR", "BEST"), CW - 14, 17);
      g.fillStyle = "#eaffe2"; g.font = "800 24px ui-monospace, monospace"; g.fillText(mode === "auto" ? `${speed()}/s` : String(Math.max(bestN, 0) || "—"), CW - 14, 40);
    }
    // the speed meter in the middle of the band (play mode)
    if (mode === "play") {
      const sp = speed(), k = Math.min(1, (sp - 6) / 14);
      g.fillStyle = "rgba(125,255,106,.12)"; g.beginPath(); g.roundRect(CW / 2 - 70, 26, 140, 7, 4); g.fill();
      g.fillStyle = "#7dff6a"; g.beginPath(); g.roundRect(CW / 2 - 70, 26, 140 * k, 7, 4); g.fill();
      g.textAlign = "center"; g.fillStyle = "rgba(200,255,210,.45)"; g.font = "700 12px ui-monospace, monospace"; g.fillText(L("HIZ", "SPEED"), CW / 2, 17);
    }

    // centre cards
    if (mode === "play" && (paused || !alive)) {
      const k = alive ? 1 : Math.min(1, (now - deadAt) / 450);
      g.fillStyle = `rgba(4,6,8,${0.62 * k})`; g.fillRect(0, TOP, CW, H * CELL);
      g.globalAlpha = k; g.textAlign = "center";
      const my = TOP + H * CELL / 2;
      if (!alive) {
        g.fillStyle = "rgba(200,255,210,.6)"; g.font = "700 17px ui-monospace, monospace";
        g.fillText(timeUp ? L("SÜRE DOLDU", "TIME'S UP") : L("OYUN BİTTİ", "GAME OVER"), CW / 2, my - 58);
        g.fillStyle = "#f4ffe9"; g.font = "800 76px ui-monospace, monospace"; g.fillText(String(n), CW / 2, my + 12);
        g.fillStyle = "rgba(200,255,210,.55)"; g.font = "600 18px system-ui, sans-serif"; g.fillText(L("uzunluk", "length"), CW / 2, my + 40);
        if (newRecord) { g.fillStyle = "#ffd23f"; g.font = "800 18px ui-monospace, monospace"; g.fillText(L("★ YENİ REKOR", "★ NEW RECORD"), CW / 2, my + 72); }
        if (!race.active && now - deadAt > 500) { g.fillStyle = "rgba(242,239,255,.75)"; g.font = "600 19px system-ui, sans-serif"; g.fillText(isTouch() ? L("tekrar için dokun", "tap to play again") : L("tekrar için Space ya da bir yön", "Space or an arrow to play again"), CW / 2, my + 100); }
      } else {
        g.fillStyle = "#f4ffe9"; g.font = "800 40px system-ui, sans-serif";
        g.fillText(steps ? L("DURAKLADI", "PAUSED") : L("HAZIR", "READY"), CW / 2, my - 96);
        g.fillStyle = "rgba(200,255,210,.7)"; g.font = "600 20px system-ui, sans-serif";
        g.fillText(isTouch() ? L("yönlendirmek için herhangi bir yere sürükle", "drag anywhere to steer") : L("yön tuşlarıyla başla", "start with the arrow keys"), CW / 2, my - 62);
      }
      g.globalAlpha = 1;
    }
  }

  let panelT = 0;
  host.loop((dt, now) => {
    if (raceEnd && alive && now >= raceEnd && race.racing) { timeUp = true; die(); }
    if (!sw.sheetOpen || race.active) {
      acc += dt * speed();
      let k = 0;
      while (acc >= 1 && k++ < 20) { tick(); acc -= 1; }
    }
    draw(performance.now(), dt);
    if (now - panelT > 200) { panelT = now; updatePanel(); }
  });
  reset();
}
