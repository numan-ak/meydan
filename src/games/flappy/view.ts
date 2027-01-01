import { h, hiDpi, segmented } from "../../core/dom";
import { isTouch } from "../../core/touch";
import { L, fmt } from "../../core/i18n";
import { raceRoom } from "../../core/race";
import type { Host } from "../../core/shell";
import { sfx } from "../../core/sfx";
import { fls } from "./sound";
import { best as record, load, save } from "../../core/store";
import { spark, stats } from "../../core/viz";
import { newSeed, seeded } from "../bomber/kit/rng";
import { sideways } from "../bomber/kit/sideways";
import { awayGuard } from "../bomber/kit/away";
import { nextGap } from "./course";
import { HID, IN, cloneNet, forward, nextGeneration, randomNet, type Net } from "./neat";
import "./flappy.css";

type Mode = "evolve" | "play";
// The world is always 640 tall, so the physics is the same everywhere; only how far ahead you see changes
// with the screen's shape (480 wide upright, up to 1140 on a phone held sideways).
const H = 640, GAP = 160, SPACING = 230, SPEED = 2.8, GRAV = 0.42, FLAP = -7.2, BX = 110, POP = 80, GROUND = H - 40, PW = 60;
const MIN_GAP = 110, MAX_GAP = GROUND - 110 - GAP / 2, MAX_JUMP = 170;

interface Bird { y: number; vy: number; alive: boolean; fit: number; net?: Net; pipes: number; human?: boolean; out?: number; hidden?: number[]; inputs?: number[]; diedAt?: number }
interface Pipe { x: number; gap: number; passed: Set<Bird>; hit?: number }
interface Puff { x: number; y: number; vx: number; vy: number; life: number; max: number; col: string; r: number }

export function mount(host: Host): void {
  let mode: Mode = isTouch() ? "play" : "evolve";
  let steps = 1;
  let W = 480;
  let birds: Bird[] = [];
  let pipes: Pipe[] = [];
  let gen = 1, frame = 0, bestEver = load("flappy.bestGen", 0);
  let history: number[] = [];
  const rawChamp = load<{ w1: number[]; b1: number[]; w2: number[]; b2: number; score?: number } | null>("flappy.champ", null);
  let champion: Net | null = rawChamp ? { w1: Float32Array.from(rawChamp.w1), b1: Float32Array.from(rawChamp.b1), w2: Float32Array.from(rawChamp.w2), b2: rawChamp.b2 } : null;
  let champScore = rawChamp ? rawChamp.score ?? bestEver : 0;
  let acc = 0;
  let started = false;
  let rand = seeded(newSeed());
  let dist = 0; // px flown this round (for the record line)
  let bestDist = load("flappy.bestDist", 0);
  let puffs: Puff[] = [], flash = 0, shake = 0, scoreBump = 0, diedAt = 0, newRecord = false;

  // ---------- layout ----------
  const canvas = h("canvas", { class: "arena flappy", role: "img", "aria-label": L("Kanat oyun alanı", "Flap play area") });
  let g = hiDpi(canvas, W, H);
  const cta = h("button", { class: "ak-cta", type: "button", onclick: () => setMode("play") }, h("i", {}), L("Sen oyna", "Play"), h("small", {}, L("evrim sürüyor", "evolution running")));
  const wrap = h("div", { class: "arena-wrap ak-box fl-wrap" }, canvas, cta);
  host.stage.append(h("div", { class: "arena-col flappy-col sw-col" }, wrap,
    h("div", { class: "hint" }, h("span", { class: "kbd" }, "Space"), " / ", h("span", { class: "kbd" }, "↑"), " / ", h("span", { class: "kbd" }, L("tıkla", "click")), L(" ile kanat çırp", " to flap"))));
  const modeSeg = segmented<Mode>([["play", L("Sen oyna", "You play")], ["evolve", L("Evrimi izle", "Watch evolution")]], mode, (m) => { mode = m; reset(true); });
  host.controls.append(
    modeSeg,
    segmented<string>([["1", "x1"], ["5", "x5"], ["25", "x25"], ["100", "x100"]], "1", (v) => { steps = Number(v); }),
    h("button", { class: "btn", onclick: () => { history = []; gen = 1; bestEver = 0; save("flappy.bestGen", 0); reset(true, true); } }, L("Sıfırdan evrimleştir", "Restart evolution")),
  );
  const sw = sideways(host, { id: "flappy", ratio: W / H, restart: () => reset(true) });
  const setMode = (m: Mode) => { (modeSeg.querySelector(`[data-v="${m}"]`) as HTMLButtonElement | null)?.click(); };
  const statEl = host.section(L("Nesil", "Generation"));
  const netBox = host.section(L("En iyi kuşun beyni", "Best bird's brain"));
  const netCanvas = h("canvas", { class: "netc" });
  const nc = hiDpi(netCanvas, 300, 190);
  netBox.append(netCanvas, h("div", { class: "legend" }, h("span", {}, h("i", { style: "background:#22e4ff" }), L("pozitif katkı", "positive push")), h("span", {}, h("i", { style: "background:#ff3fd8" }), L("negatif katkı", "negative push"))));
  const chartBox = host.section(L("Nesillere göre en iyi skor", "Best score per generation"));
  const chart = h("canvas", { class: "chart" });
  chartBox.append(chart);
  host.section(L("Girdiler", "Inputs")).innerHTML = `<p class="hint" style="text-align:left;margin:0">${L("Her kuşun 5 girdili, 6 gizli nöronlu küçük bir sinir ağı var: yüksekliği, hızı, borulara uzaklığı, boşluğun üst ve alt kenarı. Çıkış 0,5'ten büyükse kanat çırpar. Eğitim geri yayılımla değil, evrimle olur: en uzağa uçanların ağırlıkları karışır ve biraz mutasyona uğrar.", "Each bird has a tiny neural network: 5 inputs (height, speed, distance to the pipe, gap top and bottom) and 6 hidden neurons. It flaps when the output is above 0.5. Training uses evolution, not backpropagation: the birds that fly furthest mix their weights and mutate a little.")}</p>`;

  const race = raceRoom(host, "flappy", {
    kind: "score",
    unit: () => L("boru", "pipes"),
    settings: () => ({}),
    start(seed) {
      mode = "play";
      (modeSeg.querySelector('[data-v="play"]') as HTMLElement | null)?.classList.add("on");
      (modeSeg.querySelector('[data-v="evolve"]') as HTMLElement | null)?.classList.remove("on");
      reset(true, false, seed);
      started = true; // the countdown was the "get ready"
      birds[0].vy = FLAP;
      race.report({ score: 0, done: false });
      host.status(L("Yarış! En çok boruyu geçen kazanır", "Race! Most pipes wins"));
    },
    exit() { reset(true); },
  });

  // ---------- size: how wide the world is depends on the screen's shape ----------
  const sideMq = matchMedia("(orientation: landscape) and (max-height: 520px)");
  function fit() {
    let w = 480;
    if (isTouch() && sideMq.matches) w = (innerWidth - 16) / (innerHeight - 12) * H;
    else if (isTouch() && innerWidth < 700) w = Math.min(innerWidth - 20, 640) / Math.max(300, innerHeight - 250) * H;
    w = Math.round(Math.max(380, Math.min(1400, w)));
    if (w === W && canvas.width) return;
    W = w;
    g = hiDpi(canvas, W, H);
    sw.ratio(W / H);
    paintLayers();
    fillPipes();
  }
  host.on("resize", () => fit());

  // ---------- rules ----------
  function spawnPipe(x: number, prev?: number): Pipe {
    return { x, gap: nextGap(prev, MIN_GAP, MAX_GAP, MAX_JUMP, rand), passed: new Set() };
  }
  /** keeps pipes coming until just past the right edge (a wider screen simply sees more of the same course) */
  function fillPipes() {
    if (!pipes.length) pipes.push(spawnPipe(Math.max(W, 480) + 40));
    while (pipes[pipes.length - 1].x < W + SPACING) pipes.push(spawnPipe(pipes[pipes.length - 1].x + SPACING, pipes[pipes.length - 1].gap));
  }
  function reset(full = false, fresh = false, seed = newSeed()) {
    rand = seeded(seed);
    pipes = [];
    // the first pipe always starts at the same distance, whatever the screen width, so races are fair
    pipes.push(spawnPipe(520));
    fillPipes();
    frame = 0; dist = 0; puffs = []; flash = 0; shake = 0; newRecord = false;
    started = mode === "evolve";
    cta.hidden = mode !== "evolve" || race.active;
    if (mode === "evolve") {
      const nets = fresh || full || !birds.length || !birds[0].net ? (fresh || !champion ? Array.from({ length: POP }, randomNet) : [cloneNet(champion), ...Array.from({ length: POP - 1 }, randomNet)]) : nextGeneration(birds.map((b) => ({ net: b.net!, fitness: b.fit })), POP);
      birds = nets.map((net) => ({ y: H / 2, vy: 0, alive: true, fit: 0, net, pipes: 0 }));
      host.status(`${L("Nesil", "Generation")} ${gen}`);
    } else {
      birds = [{ y: H / 2 - 30, vy: 0, alive: true, fit: 0, pipes: 0, human: true }];
      if (champion && !race.active) birds.push({ y: H / 2 - 30, vy: 0, alive: true, fit: 0, pipes: 0, net: cloneNet(champion) });
      const go = isTouch() ? L("Başlamak için dokun", "Tap to start") : L("Space ile başla", "Press Space");
      host.status(race.active ? L("Yarış başlıyor…", "Race starting…") : champion ? `${L("Şampiyon yapay zekâya karşı uç!", "Race the champion AI!")} ${go}` : go);
    }
  }

  function inputs(b: Bird): number[] {
    const p = pipes.find((q) => q.x + PW > BX - 14) ?? pipes[0];
    return [b.y / H, b.vy / 10, (p.x - BX) / 480, (p.gap - GAP / 2) / H, (p.gap + GAP / 2) / H];
  }
  function step() {
    if (!started) return;
    // after you crash the world stops (unless the champion is still flying); your bird tumbles to the ground
    if (mode === "play" && !birds.some((b) => b.alive)) { const me = birds[0]; if (me.y < GROUND - 12) { me.vy = Math.min(12, me.vy + GRAV); me.y = Math.min(GROUND - 12, me.y + me.vy); } return; }
    frame++; dist += SPEED;
    for (const p of pipes) p.x -= SPEED;
    if (pipes[0].x < -PW - 20) pipes.shift();
    fillPipes();
    for (const b of birds) {
      if (!b.alive) {
        // a crashed bird tumbles down to the ground
        if (b.human && b.y < GROUND - 12) { b.vy = Math.min(12, b.vy + GRAV); b.y = Math.min(GROUND - 12, b.y + b.vy); }
        continue;
      }
      if (b.net) {
        const x = inputs(b);
        const r = forward(b.net, x);
        b.out = r.out; b.hidden = r.hidden; b.inputs = x;
        if (r.out > 0.5) b.vy = FLAP;
      }
      b.vy = Math.min(10, b.vy + GRAV);
      b.y += b.vy;
      b.fit++;
      for (const p of pipes) {
        if (!p.passed.has(b) && p.x + PW < BX - 14) {
          p.passed.add(b); b.pipes++;
          if (b.human) { fls.point(); scoreBump = 1; ring(p); if (race.racing) race.report({ score: b.pipes, done: false }); }
        }
        const inX = BX + 13 > p.x && BX - 13 < p.x + PW;
        if (inX && (b.y - 11 < p.gap - GAP / 2 || b.y + 11 > p.gap + GAP / 2)) { b.alive = false; if (b.human) p.hit = performance.now(); }
      }
      if (b.y > GROUND - 12 || b.y < 0) { b.alive = false; b.y = Math.min(b.y, GROUND - 12); }
      if (!b.alive) {
        b.diedAt = performance.now();
        const p = pipes.find((q) => q.x + PW > BX - 14) ?? pipes[0];
        b.fit -= Math.abs(b.y - p.gap) * 0.5;
        if (b.human) end(b);
      }
    }
    if (mode === "evolve" && birds.some((b) => b.alive && b.pipes >= 300)) birds.forEach((b) => (b.alive = false));
    if (mode === "evolve" && !birds.some((b) => b.alive)) generationDone();
  }
  function generationDone() {
    const top = birds.reduce((a, b) => (b.fit > a.fit ? b : a));
    history.push(top.pipes);
    if (history.length > 60) history.shift();
    if (top.pipes > bestEver) { bestEver = top.pipes; save("flappy.bestGen", bestEver); }
    if (!champion || top.pipes >= champScore) {
      champion = cloneNet(top.net!); champScore = top.pipes;
      save("flappy.champ", { w1: [...champion.w1], b1: [...champion.b1], w2: [...champion.w2], b2: champion.b2, score: champScore });
    }
    gen++;
    reset();
  }
  function end(me: Bird) {
    diedAt = performance.now();
    flash = 1; shake = 1;
    fls.crash(me.y < GROUND - 13);
    setTimeout(() => sfx.lose(), 260);
    navigator.vibrate?.([30, 30, 80]);
    for (let i = 0; i < 16; i++) { const a = Math.random() * Math.PI * 2, v = 1 + Math.random() * 3; puffs.push({ x: BX, y: me.y, vx: Math.cos(a) * v - 1, vy: Math.sin(a) * v - 1, life: 0, max: 40 + Math.random() * 30, col: i % 2 ? "#ffd23f" : "#fff3c4", r: 2 + Math.random() * 2 }); }
    if (race.active) { race.report({ score: me.pipes, done: true }); host.status(`${L("Düştün", "You crashed")} · ${me.pipes} ${L("boru", "pipes")} · ${L("diğerleri bekleniyor", "waiting for the others")}`, "bad"); return; }
    newRecord = me.pipes > 0 && record("flappy", me.pipes);
    if (dist > bestDist) { bestDist = dist; save("flappy.bestDist", bestDist); }
    host.status(`${L("Düştün", "You crashed")} · ${me.pipes} ${L("boru", "pipes")}${newRecord ? " · " + L("yeni rekor!", "new record!") : ""}`, "bad");
  }
  function ring(p: Pipe) { puffs.push({ x: p.x + PW / 2, y: p.gap, vx: 0, vy: 0, life: 0, max: 26, col: "ring", r: 0 }); }
  const flap = () => {
    if (mode !== "play" || sw.sheetOpen) return;
    const me = birds[0];
    if (!me.alive) { if (!race.active && performance.now() - diedAt > 600) reset(); return; }
    if (race.active && !race.racing) return;
    if (!started) { started = true; host.status(L("Uç!", "Fly!")); }
    me.vy = FLAP;
    fls.flap();
    for (let i = 0; i < 4; i++) puffs.push({ x: BX - 12, y: me.y + 6, vx: -1.5 - Math.random() * 1.5, vy: 0.6 + Math.random() * 1.2, life: 0, max: 18 + Math.random() * 10, col: "rgba(255,255,255,.55)", r: 1.5 + Math.random() * 1.5 });
  };
  host.on("keydown", (e) => {
    const el = e.target as HTMLElement | null;
    if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA")) return;
    if (e.code === "Space" || e.code === "ArrowUp") { e.preventDefault(); if (!e.repeat) flap(); }
  });
  canvas.addEventListener("pointerdown", (e) => { e.preventDefault(); flap(); });
  // Sideways, the whole screen around the arena flaps too (except the buttons).
  host.stage.addEventListener("pointerdown", (e) => { const t = e.target as HTMLElement; if (t === canvas || t.closest("button, a, input")) return; if (sideMq.matches && isTouch()) flap(); });

  // ---------- drawing: static layers drawn once per size ----------
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const layer = (w: number, hh: number, paint: (c: CanvasRenderingContext2D) => void) => {
    const c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(w * dpr)); c.height = Math.max(1, Math.round(hh * dpr));
    const x = c.getContext("2d")!; x.scale(dpr, dpr); paint(x);
    return c;
  };
  let sky: HTMLCanvasElement, stars: HTMLCanvasElement;
  const CITY_W = 720;
  const city = (far: boolean) => layer(CITY_W, 220, (c) => {
    const r = seeded(far ? 11 : 23);
    let x = 0;
    while (x < CITY_W) {
      const bw = 26 + r() * (far ? 40 : 54), bh = (far ? 50 : 30) + r() * (far ? 120 : 110);
      c.fillStyle = far ? "#1a0f3a" : "#120a2a";
      c.fillRect(x, 220 - bh, bw, bh);
      if (!far) {
        c.fillStyle = "rgba(255,63,216,.25)"; c.fillRect(x, 220 - bh, bw, 1.5);
        for (let wy = 220 - bh + 8; wy < 214; wy += 11) for (let wx = x + 5; wx < x + bw - 6; wx += 9) if (r() < 0.16) { c.fillStyle = r() < 0.5 ? "rgba(255,210,63,.55)" : "rgba(34,228,255,.45)"; c.fillRect(wx, wy, 3, 4); }
      } else if (r() < 0.4) { c.fillStyle = "rgba(255,63,216,.6)"; c.fillRect(x + bw / 2, 220 - bh - 8, 1.5, 8); }
      x += bw + (far ? 2 : 6) + r() * 8;
    }
  });
  const cityFar = city(true), cityNear = city(false);
  const ground = layer(64, H - GROUND, (c) => {
    const gr = c.createLinearGradient(0, 0, 0, H - GROUND);
    gr.addColorStop(0, "#1d0b2e"); gr.addColorStop(1, "#0a0514");
    c.fillStyle = gr; c.fillRect(0, 0, 64, H - GROUND);
    c.strokeStyle = "rgba(255,63,216,.28)"; c.lineWidth = 1;
    c.beginPath(); c.moveTo(64, 0); c.lineTo(32, H - GROUND); c.stroke();
    c.beginPath(); c.moveTo(0, 16.5); c.lineTo(64, 16.5); c.stroke();
  });
  const PIPE_BODY = layer(PW, H, (c) => {
    const gr = c.createLinearGradient(0, 0, PW, 0);
    gr.addColorStop(0, "#0b3946"); gr.addColorStop(0.3, "#16a6c4"); gr.addColorStop(0.45, "#7ff2ff"); gr.addColorStop(0.6, "#15a0bd"); gr.addColorStop(1, "#08303c");
    c.fillStyle = gr; c.fillRect(0, 0, PW, H);
    c.fillStyle = "rgba(0,0,0,.18)"; for (let y = 0; y < H; y += 24) c.fillRect(0, y, PW, 1);
  });
  const CAP_W = PW + 10, CAP_H = 22;
  const PIPE_CAP = layer(CAP_W, CAP_H, (c) => {
    const gr = c.createLinearGradient(0, 0, CAP_W, 0);
    gr.addColorStop(0, "#0e4554"); gr.addColorStop(0.35, "#22d4f0"); gr.addColorStop(0.5, "#b6f8ff"); gr.addColorStop(0.65, "#1fc5e2"); gr.addColorStop(1, "#0a3542");
    c.fillStyle = gr; c.beginPath(); c.roundRect(0, 0, CAP_W, CAP_H, 5); c.fill();
    c.strokeStyle = "rgba(160,250,255,.9)"; c.lineWidth = 1.5; c.beginPath(); c.roundRect(0.75, 0.75, CAP_W - 1.5, CAP_H - 1.5, 5); c.stroke();
  });
  const birdSprite = new Map<string, HTMLCanvasElement[]>();
  const birdFrames = (col: string) => {
    let f = birdSprite.get(col);
    if (f) return f;
    f = [-7, 0, 6].map((wing) => layer(44, 40, (c) => {
      c.translate(22, 20);
      const body = c.createRadialGradient(-4, -5, 2, 0, 0, 16);
      body.addColorStop(0, "#ffffff"); body.addColorStop(0.25, col); body.addColorStop(1, "rgba(0,0,0,.35)");
      c.fillStyle = col; c.beginPath(); c.ellipse(0, 0, 14, 11, 0, 0, Math.PI * 2); c.fill();
      c.fillStyle = body; c.beginPath(); c.ellipse(0, 0, 14, 11, 0, 0, Math.PI * 2); c.fill();
      c.fillStyle = "#ff8a3d"; c.beginPath(); c.moveTo(12, -1); c.lineTo(19, 2); c.lineTo(12, 5); c.closePath(); c.fill();
      c.fillStyle = "#fff"; c.beginPath(); c.arc(6, -4, 4, 0, Math.PI * 2); c.fill();
      c.fillStyle = "#07060f"; c.beginPath(); c.arc(7.2, -4, 2.1, 0, Math.PI * 2); c.fill();
      c.fillStyle = "rgba(255,255,255,.85)"; c.beginPath(); c.moveTo(-8, 1); c.quadraticCurveTo(-14, wing - 2, -18, wing); c.quadraticCurveTo(-10, wing + 6, -2, 4); c.closePath(); c.fill();
    }));
    birdSprite.set(col, f);
    return f;
  };
  const glowDot = layer(64, 64, (c) => { const gr = c.createRadialGradient(32, 32, 0, 32, 32, 32); gr.addColorStop(0, "rgba(255,210,63,.45)"); gr.addColorStop(1, "rgba(255,210,63,0)"); c.fillStyle = gr; c.fillRect(0, 0, 64, 64); });
  function paintLayers() {
    sky = layer(W, GROUND, (c) => {
      const gr = c.createLinearGradient(0, 0, 0, GROUND);
      gr.addColorStop(0, "#070417"); gr.addColorStop(0.55, "#1a0838"); gr.addColorStop(1, "#3a0c4a");
      c.fillStyle = gr; c.fillRect(0, 0, W, GROUND);
      const moon = c.createRadialGradient(W * 0.78, 120, 0, W * 0.78, 120, 140);
      moon.addColorStop(0, "rgba(255,140,200,.22)"); moon.addColorStop(1, "rgba(255,140,200,0)");
      c.fillStyle = moon; c.fillRect(0, 0, W, GROUND);
      c.fillStyle = "rgba(255,214,236,.9)"; c.beginPath(); c.arc(W * 0.78, 120, 26, 0, Math.PI * 2); c.fill();
      c.fillStyle = "rgba(58,12,74,.5)"; for (let i = 0; i < 4; i++) c.fillRect(W * 0.78 - 30, 108 + i * 8, 60, 2.5);
    });
    stars = layer(W, GROUND - 120, (c) => {
      const r = seeded(5);
      for (let i = 0; i < W / 6; i++) { const s = r() * 1.6 + 0.3; c.fillStyle = `rgba(255,255,255,${0.15 + r() * 0.5})`; c.fillRect(r() * W, r() * (GROUND - 160), s, s); }
    });
  }

  function draw(dtf: number, now: number) {
    const lead = birds.filter((b) => b.alive).sort((a, b) => b.fit - a.fit)[0];
    let ox = 0, oy = 0;
    if (shake > 0) { shake = Math.max(0, shake - dtf * 0.06); ox = (Math.random() - 0.5) * 12 * shake; oy = (Math.random() - 0.5) * 12 * shake; }
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.drawImage(sky, 0, 0, W, GROUND);
    const scroll = frame * SPEED;
    const tile = (img: HTMLCanvasElement, w: number, y: number, hh: number, speed: number) => {
      const off = (scroll * speed) % w;
      for (let x = -off; x < W; x += w) g.drawImage(img, x, y, w, hh);
    };
    tile(stars, W, 0, GROUND - 120, 0.03);
    tile(cityFar, CITY_W, GROUND - 230, 220, 0.12);
    tile(cityNear, CITY_W, GROUND - 180, 220, 0.3);
    g.save(); g.translate(ox, oy);
    // the record line: where your best run ended
    if (mode === "play" && bestDist > 0 && !race.active) {
      const x = BX + (bestDist - dist);
      if (x > -10 && x < W + 10) {
        g.strokeStyle = "rgba(255,210,63,.55)"; g.setLineDash([6, 8]); g.lineWidth = 2;
        g.beginPath(); g.moveTo(x, 0); g.lineTo(x, GROUND); g.stroke(); g.setLineDash([]);
        g.fillStyle = "#ffd23f"; g.font = "800 11px ui-monospace, monospace"; g.textAlign = "center"; g.fillText(L("REKOR", "BEST"), x, GROUND - 10);
      }
    }
    for (const p of pipes) {
      if (p.x > W + 10 || p.x + CAP_W < -10) continue;
      const top = p.gap - GAP / 2, bot = p.gap + GAP / 2;
      g.drawImage(PIPE_BODY, 0, 0, PW * dpr, Math.max(1, top * dpr), p.x, 0, PW, top);
      g.drawImage(PIPE_BODY, 0, 0, PW * dpr, Math.max(1, (GROUND - bot) * dpr), p.x, bot, PW, GROUND - bot);
      g.drawImage(PIPE_CAP, p.x - 5, top - CAP_H, CAP_W, CAP_H);
      g.drawImage(PIPE_CAP, p.x - 5, bot, CAP_W, CAP_H);
      if (p.hit && now - p.hit < 400) { g.fillStyle = `rgba(255,77,109,${0.5 * (1 - (now - p.hit) / 400)})`; g.fillRect(p.x - 5, 0, CAP_W, top); g.fillRect(p.x - 5, bot, CAP_W, GROUND - bot); }
    }
    tile(ground, 64, GROUND, H - GROUND, 1);
    g.fillStyle = "rgba(255,63,216,.7)"; g.fillRect(0, GROUND, W, 2);
    // puffs and gap rings
    for (const p of puffs) { p.life += dtf; p.x += p.vx * dtf - (started ? SPEED * dtf * 0.5 : 0); p.y += p.vy * dtf; p.vy += 0.08 * dtf; }
    puffs = puffs.filter((p) => p.life < p.max);
    for (const p of puffs) {
      const a = 1 - p.life / p.max;
      if (p.col === "ring") { g.strokeStyle = `rgba(255,210,63,${a * 0.8})`; g.lineWidth = 2; g.beginPath(); g.ellipse(p.x - (started ? p.life * SPEED : 0), p.y, 10 + p.life * 1.2, (GAP / 2) * (0.4 + p.life / p.max * 0.6), 0, 0, Math.PI * 2); g.stroke(); continue; }
      g.globalAlpha = a; g.fillStyle = p.col; g.beginPath(); g.arc(p.x, p.y, p.r, 0, Math.PI * 2); g.fill(); g.globalAlpha = 1;
    }
    // birds (back to front: the crowd, then the leader / champion, then you)
    const order = [...birds].sort((a, b) => (a.human ? 2 : a === lead ? 1 : 0) - (b.human ? 2 : b === lead ? 1 : 0));
    for (const b of order) {
      if (!b.alive && !b.human) continue;
      const isLead = b === lead && mode === "evolve";
      const col = b.human ? "#ffd23f" : mode === "play" ? "#ff3fd8" : isLead ? "#7dff6a" : "#ff3fd8";
      const fr = birdFrames(col);
      const idle = !started && b.human ? Math.sin(now / 260) * 6 : 0;
      const wing = !b.alive ? 1 : b.vy < -2 ? 0 : Math.floor(now / 90) % 3;
      g.globalAlpha = b.human || isLead ? 1 : mode === "play" ? 0.55 : 0.28;
      g.save(); g.translate(BX, b.y + idle); g.rotate(b.alive ? Math.max(-0.45, Math.min(1.1, b.vy / 9)) : 1.4);
      if (b.human && b.alive) g.drawImage(glowDot, -32, -32, 64, 64);
      g.drawImage(fr[wing], -22, -20, 44, 40);
      g.restore();
    }
    g.globalAlpha = 1;
    g.restore();
    if (flash > 0) { g.fillStyle = `rgba(255,255,255,${flash * 0.55})`; g.fillRect(0, 0, W, H); flash = Math.max(0, flash - dtf * 0.08); }

    // HUD: the score, big, with a little bump on each pipe
    const me = mode === "play" ? birds[0] : lead;
    const sc = me?.pipes ?? 0;
    scoreBump = Math.max(0, scoreBump - dtf * 0.06);
    g.save(); g.translate(W / 2, 84); g.scale(1 + scoreBump * 0.18, 1 + scoreBump * 0.18);
    g.textAlign = "center"; g.font = "900 54px system-ui, sans-serif";
    g.fillStyle = "rgba(0,0,0,.35)"; g.fillText(String(sc), 2, 3);
    g.fillStyle = "#fff6e0"; g.fillText(String(sc), 0, 0);
    g.restore();
    g.textAlign = "left"; g.font = "700 15px ui-monospace, monospace";
    if (mode === "play" && birds[1]) { g.fillStyle = "#ff7ae6"; g.fillText(`${L("ŞAMPİYON AI", "CHAMPION AI")}  ${birds[1].pipes}${birds[1].alive ? "" : " ✕"}`, 14, H - 14); }
    if (mode === "evolve") { g.fillStyle = "rgba(255,255,255,.75)"; g.fillText(`${L("NESİL", "GEN")} ${gen}  ·  ${birds.filter((b) => b.alive).length}/${POP}`, 14, H - 14); }
    // cards
    if (mode === "play" && !started && birds[0].alive) {
      const pw = 330, ph = 92, px = W / 2 - pw / 2, py = H / 2 + 34;
      g.fillStyle = "rgba(14,8,30,.78)"; g.strokeStyle = "rgba(255,138,61,.5)"; g.lineWidth = 1.2;
      g.beginPath(); g.roundRect(px, py, pw, ph, 22); g.fill(); g.stroke();
      g.textAlign = "center"; g.fillStyle = "#fff6e0"; g.font = "800 30px system-ui, sans-serif";
      g.fillText(isTouch() ? L("Dokun ve uç", "Tap to fly") : L("Space ile uç", "Space to fly"), W / 2, py + 42);
      g.fillStyle = "rgba(255,246,224,.72)"; g.font = "600 18px system-ui, sans-serif";
      g.fillText(L("her dokunuş bir kanat çırpışı", "every tap is one flap"), W / 2, py + 72);
    }
    if (mode === "play" && !birds[0].alive && !race.active) {
      const k = Math.min(1, (now - diedAt) / 400);
      g.globalAlpha = k;
      const cw = 320, chh = 240, x0 = W / 2 - cw / 2, y0 = H / 2 - chh / 2 - 20;
      g.fillStyle = "rgba(14,8,30,.9)"; g.strokeStyle = "rgba(255,138,61,.45)"; g.lineWidth = 1.2;
      g.beginPath(); g.roundRect(x0, y0, cw, chh, 18); g.fill(); g.stroke();
      g.textAlign = "center";
      g.fillStyle = "rgba(255,230,210,.6)"; g.font = "700 16px ui-monospace, monospace"; g.fillText(L("DÜŞTÜN", "CRASHED"), W / 2, y0 + 34);
      g.fillStyle = "#fff6e0"; g.font = "900 64px system-ui, sans-serif"; g.fillText(String(sc), W / 2, y0 + 104);
      g.fillStyle = "rgba(255,230,210,.6)"; g.font = "600 17px system-ui, sans-serif"; g.fillText(`${L("boru", "pipes")} · ${L("rekor", "best")} ${Math.max(sc, load<{ best: number }>("rec.flappy", { best: 0 }).best)}`, W / 2, y0 + 134);
      const tier = sc >= 50 ? ["#ffd23f", L("ALTIN", "GOLD")] : sc >= 25 ? ["#d9e2ff", L("GÜMÜŞ", "SILVER")] : sc >= 10 ? ["#ff9a5a", L("BRONZ", "BRONZE")] : null;
      if (newRecord) { g.fillStyle = "#ffd23f"; g.font = "800 17px ui-monospace, monospace"; g.fillText(L("★ YENİ REKOR", "★ NEW RECORD"), W / 2, y0 + 170); }
      else if (tier) { g.fillStyle = tier[0]; g.font = "800 17px ui-monospace, monospace"; g.fillText(`◆ ${tier[1]}`, W / 2, y0 + 170); }
      if (now - diedAt > 600) { g.fillStyle = "rgba(255,246,224,.75)"; g.font = "600 17px system-ui, sans-serif"; g.fillText(isTouch() ? L("tekrar için dokun", "tap to try again") : L("tekrar için Space", "Space to try again"), W / 2, y0 + 212); }
      g.globalAlpha = 1;
    }
    return lead;
  }
  function drawNet(b: Bird | undefined) {
    nc.clearRect(0, 0, 300, 190);
    if (!b?.net) { nc.fillStyle = "#7d76a3"; nc.font = "12px system-ui"; nc.textAlign = "center"; nc.fillText(race.active ? L("yarışta yapay zekâ yok", "no AI in a race") : "—", 150, 95); return; }
    const n = b.net, xs = [36, 136, 224];
    const yIn = (i: number) => 22 + i * ((190 - 44) / (IN - 1)), yH = (j: number) => 16 + j * ((190 - 32) / (HID - 1));
    const xin = b.inputs ?? new Array(IN).fill(0), hid = b.hidden ?? new Array(HID).fill(0);
    const edge = (x0: number, y0: number, x1: number, y1: number, wgt: number, signal: number) => {
      const push = wgt * signal, col = push >= 0 ? "34,228,255" : "255,63,216";
      nc.strokeStyle = "rgba(125,118,163,.14)"; nc.lineWidth = Math.min(3, Math.abs(wgt) * 1.2);
      nc.beginPath(); nc.moveTo(x0, y0); nc.lineTo(x1, y1); nc.stroke();
      nc.strokeStyle = `rgba(${col},${Math.min(0.95, Math.abs(push) / 1.2)})`; nc.lineWidth = Math.min(3.5, 0.5 + Math.abs(push) * 2);
      nc.beginPath(); nc.moveTo(x0, y0); nc.lineTo(x1, y1); nc.stroke();
    };
    for (let j = 0; j < HID; j++) for (let i = 0; i < IN; i++) edge(xs[0], yIn(i), xs[1], yH(j), n.w1[j * IN + i], xin[i]);
    for (let j = 0; j < HID; j++) edge(xs[1], yH(j), xs[2], 95, n.w2[j], hid[j]);
    const node = (x: number, y: number, a: number, label?: string) => {
      nc.fillStyle = `rgba(${a > 0 ? "34,228,255" : "255,63,216"},${0.25 + Math.min(0.75, Math.abs(a))})`;
      nc.strokeStyle = "#f2efff"; nc.lineWidth = 1;
      nc.beginPath(); nc.arc(x, y, 8, 0, Math.PI * 2); nc.fill(); nc.stroke();
      if (label) { nc.fillStyle = "#7d76a3"; nc.font = "10px ui-monospace, monospace"; nc.textAlign = x < 100 ? "right" : "left"; nc.fillText(label, x + (x < 100 ? -12 : 12), y + 3); }
    };
    const names = L("y,hız,uzak,üst,alt", "y,vel,dist,top,bot").split(",");
    (b.inputs ?? [0, 0, 0, 0, 0]).forEach((v, i) => node(xs[0], yIn(i), v, names[i]));
    (b.hidden ?? new Array(HID).fill(0)).forEach((v, j) => node(xs[1], yH(j), v));
    node(xs[2], 95, (b.out ?? 0.5) * 2 - 1, `${(b.out ?? 0) > 0.5 ? L("ÇIRP", "FLAP") : L("SÜZÜL", "GLIDE")} ${Math.round((b.out ?? 0) * 100)}%`);
  }

  let panelT = 0;
  const away = awayGuard(host, () => mode === "play" && started && !!birds[0]?.alive && !race.active);
  host.loop((dt) => {
    const now = performance.now();
    // Fixed 60 Hz physics: the same game on 60, 90 and 120 Hz screens.
    if (!(sw.sheetOpen && !race.active) && !away.held(now)) {
      acc = Math.min(acc + dt * 60, 4);
      while (acc >= 1) { acc -= 1; for (let i = 0; i < (mode === "evolve" ? steps : 1); i++) step(); }
    }
    const lead = draw(dt * 60, now);
    away.draw(g, W, H, now, "#fff6e0");
    if (now - panelT > 120) {
      panelT = now;
      drawNet(mode === "evolve" ? lead : birds[1]);
      const alive = birds.filter((b) => b.alive).length;
      statEl.innerHTML = mode === "evolve"
        ? stats([[L("Nesil", "Generation"), gen], [L("Hayatta", "Alive"), `${alive} / ${POP}`], [L("Bu nesil", "This gen"), lead?.pipes ?? 0], [L("En iyi", "Best ever"), bestEver], [L("Son 10 nesil ort.", "Avg, last 10 gens"), history.length ? fmt(Math.round(history.slice(-10).reduce((x, y) => x + y, 0) / Math.min(10, history.length))) : "—"], [L("Kayıtlı şampiyon", "Saved champion"), champion ? fmt(champScore) + " " + L("boru", "pipes") : "—"]])
        : stats([[L("Senin skorun", "Your score"), birds[0].pipes], [L("Şampiyon", "Champion"), birds[1]?.pipes ?? "—"], [L("Şampiyonun rekoru", "Champion's best"), champion ? fmt(champScore) + " " + L("boru", "pipes") : "—"], [L("Rekor", "Record"), load<{ best: number }>("rec.flappy", { best: 0 }).best]]);
      spark(chart, [{ data: history, color: "#7dff6a" }]);
    }
  });
  paintLayers();
  fit();
  reset(true);
}
