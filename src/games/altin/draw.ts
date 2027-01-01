// Gold Rush drawing: the cached tile layer (with a painted backdrop and the chapter's look), holes, gold,
// gems, lights and the figures. Tiles are drawn at whole device pixels (the tile size is an integer), so
// bricks stay crisp at any screen size. Everything static is painted once; lights flicker on top.
import {
  BAR, BRICK, CLIMB, DEAD, DIG, EMPTY, EXIT, FALL, H, IDLE, LADDER, OUT, SOLID, TM, TRAP, TRAPPED, W, WALK,
  kind, pos, type Actor, type Env, type Hole,
} from "./engine";

export const TILE = 24, HUD = 28;
export const CW = W * TILE, CH = H * TILE + HUD;

export interface Frame { bw: number; bh: number; tp: number; ox: number; oy: number; hud: number; s: number }
/** Fits the board into a backing store of bw × bh device pixels with an integer tile size. */
export function frame(bw: number, bh: number): Frame {
  const s0 = bw / CW;
  const hud = Math.round(HUD * s0);
  const tp = Math.max(4, Math.min(Math.floor(bw / W), Math.floor((bh - hud) / H)));
  const ox = Math.floor((bw - tp * W) / 2), oy = hud + Math.floor((bh - hud - tp * H) / 2);
  return { bw, bh, tp, ox, oy, hud, s: tp / TILE };
}

export const COL = {
  bg0: "#0a0b14", bg1: "#141024",
  brick: "#9a5233", brickHi: "#c06d45", mortar: "#3b1d12",
  trap: "#a8694c", trapHi: "#c58a6c", trapMortar: "#4a2a1d",
  solid: "#5d6472", solidHi: "#8a93a3", solidLo: "#323743",
  ladder: "#d9c497", bar: "#aab4c4",
  gold: "#ffd34d", goldLo: "#d8901a", goldHi: "#fff4c2",
  gem: "#5ff0ff",
  player: "#eaf6ff", playerAcc: "#3fd8ff",
  guards: ["#ff4d6d", "#ff9a3d", "#b07cff"],
  cavity: "#07060c",
};

/** The look of a chapter: backdrop, bricks, concrete, ladders and the colour of its lights. */
export interface Theme {
  bg: [string, string, string]; rock: [string, string]; brick: [string, string, string]; trap: [string, string, string];
  solid: [string, string, string]; ladder: string; bar: string; light: string; lamp: "torch" | "brazier" | "crystal";
}
export const THEMES: Theme[] = [
  // the old mine: warm timber, rust-red brick, torches
  { bg: ["#120c0a", "#1b1210", "#0a0707"], rock: ["#24181380", "#2f201a60"], brick: ["#9a5233", "#c06d45", "#3b1d12"], trap: ["#a8694c", "#c58a6c", "#4a2a1d"],
    solid: ["#5d6472", "#8a93a3", "#323743"], ladder: "#d9b27a", bar: "#b3b9c4", light: "255,170,80", lamp: "torch" },
  // the buried temple: sandstone, teal tiles, braziers
  { bg: ["#0b1214", "#12201f", "#070c0d"], rock: ["#1a2b2a80", "#22383560"], brick: ["#b08a4e", "#d4ae6a", "#4a3418"], trap: ["#b89a62", "#d8bc80", "#524020"],
    solid: ["#3f6f6a", "#6aa39b", "#203a37"], ladder: "#e2c98a", bar: "#c9d3c8", light: "255,200,110", lamp: "brazier" },
  // the crystal caves: slate brick, violet light, glowing crystals
  { bg: ["#0b0b1c", "#14122c", "#07060f"], rock: ["#1e1b3880", "#2a244c60"], brick: ["#5b5d8e", "#8386bd", "#25244a"], trap: ["#67699a", "#8f92c4", "#2c2b52"],
    solid: ["#4b5572", "#7d8aab", "#272c3f"], ladder: "#b7c4e6", bar: "#c4cbe6", light: "140,200,255", lamp: "crystal" },
];
let th: Theme = THEMES[0];
export function setTheme(i: number): Theme { th = THEMES[Math.max(0, Math.min(THEMES.length - 1, i))]; return th; }
export const theme = () => th;

const hash = (x: number, y: number, k = 0) => {
  let n = (x * 374761393 + y * 668265263 + k * 1442695041) | 0;
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
};

// ---------- tiles ----------
function brick(g: CanvasRenderingContext2D, x: number, y: number, t: number, c: [string, string, string], cx = 0, cy = 0): void {
  const u = Math.max(1, Math.round(t / 14));
  g.fillStyle = c[2]; g.fillRect(x, y, t, t);
  const half = Math.floor(t / 2);
  const courses: [number, number, number[]][] = [[y, half, [0, half, t]], [y + half, t - half, [0, Math.floor(t / 4), Math.floor((3 * t) / 4), t]]];
  let n = 0;
  for (const [ry, rh, cuts] of courses) {
    for (let k = 0; k < cuts.length - 1; k++) {
      const bx = x + cuts[k] + (k ? u : 0), bwid = cuts[k + 1] - cuts[k] - (k ? u : 0);
      if (bwid <= 0 || rh - u <= 0) continue;
      const v = hash(cx * 4 + k, cy * 2 + n++, 3);
      g.fillStyle = c[0]; g.fillRect(bx, ry, bwid, rh - u);
      // a little variety brick to brick
      g.fillStyle = v < 0.33 ? "rgba(0,0,0,.14)" : v > 0.75 ? "rgba(255,255,255,.07)" : "rgba(0,0,0,0)"; g.fillRect(bx, ry, bwid, rh - u);
      g.fillStyle = c[1]; g.fillRect(bx, ry, bwid, u);
      g.fillStyle = "rgba(0,0,0,.25)"; g.fillRect(bx, ry + rh - 2 * u, bwid, u);
    }
  }
}
function solid(g: CanvasRenderingContext2D, x: number, y: number, t: number): void {
  const u = Math.max(1, Math.round(t / 12));
  const [mid, hi, lo] = th.solid;
  g.fillStyle = lo; g.fillRect(x, y, t, t);
  const gr = g.createLinearGradient(x, y, x + t, y + t);
  gr.addColorStop(0, hi); gr.addColorStop(0.5, mid); gr.addColorStop(1, lo);
  g.fillStyle = gr; g.fillRect(x + u, y + u, t - 2 * u, t - 2 * u);
  g.fillStyle = "rgba(255,255,255,.28)"; g.fillRect(x + u, y + u, t - 2 * u, u); g.fillRect(x + u, y + u, u, t - 2 * u);
  g.fillStyle = "rgba(0,0,0,.35)";
  const r = Math.max(1, Math.round(t / 12));
  for (const [a, b] of [[0.25, 0.3], [0.75, 0.3], [0.25, 0.75], [0.75, 0.75]]) g.fillRect(x + Math.round(t * a) - (r >> 1), y + Math.round(t * b) - (r >> 1), r, r);
}
export function ladder(g: CanvasRenderingContext2D, x: number, y: number, t: number, col = th.ladder): void {
  const u = Math.max(1, Math.round(t / 11));
  g.fillStyle = "rgba(0,0,0,.35)";
  g.fillRect(x + Math.round(t * 0.2) + u, y, u, t); g.fillRect(x + Math.round(t * 0.8), y, u, t);
  g.fillStyle = col;
  g.fillRect(x + Math.round(t * 0.2), y, u, t);
  g.fillRect(x + Math.round(t * 0.8) - u, y, u, t);
  for (const k of [0.25, 0.75]) g.fillRect(x + Math.round(t * 0.2), y + Math.round(t * k) - (u >> 1), Math.round(t * 0.6), u);
}
function bar(g: CanvasRenderingContext2D, x: number, y: number, t: number): void {
  const u = Math.max(1, Math.round(t / 12));
  const yy = y + Math.round(t * 0.16);
  g.fillStyle = "rgba(0,0,0,.35)"; g.fillRect(x, yy + u, t, u);
  g.fillStyle = th.bar; g.fillRect(x, yy, t, u);
  g.fillStyle = "rgba(255,255,255,.5)"; g.fillRect(x, yy, t, Math.max(1, u >> 1));
  g.fillStyle = "rgba(170,180,196,.35)"; g.fillRect(x + Math.round(t * 0.5), yy + u, u, u * 2);
}
/** One tile at device pixels (also used for the editor palette). */
export function tile(g: CanvasRenderingContext2D, k: number, x: number, y: number, t: number, editor = false, cx = 0, cy = 0): void {
  if (k === BRICK) brick(g, x, y, t, th.brick, cx, cy);
  else if (k === TRAP) {
    brick(g, x, y, t, th.brick, cx, cy);
    // the give-away: a hairline seam a sharp eye can spot
    g.fillStyle = "rgba(0,0,0,.35)"; g.fillRect(x + Math.round(t * 0.5), y + 1, 1, t - 2);
  }
  else if (k === SOLID) solid(g, x, y, t);
  else if (k === LADDER) ladder(g, x, y, t);
  else if (k === BAR) bar(g, x, y, t);
  else if (k === EXIT && editor) ladder(g, x, y, t, "rgba(255,211,77,.55)");
  if (k === TRAP && editor) {
    g.strokeStyle = "rgba(255,240,220,.7)"; g.lineWidth = Math.max(1, t / 14);
    g.beginPath(); g.moveTo(x + t * 0.3, y + t * 0.3); g.lineTo(x + t * 0.7, y + t * 0.7); g.moveTo(x + t * 0.7, y + t * 0.3); g.lineTo(x + t * 0.3, y + t * 0.7); g.stroke();
  }
}

/** Where the lamps hang (board cells); filled by paintStatic. */
export let lights: number[] = [];

/** The static layer: backdrop, lamps' brackets, every tile except holes and the hidden exit. */
export function paintStatic(f: Frame, tiles: Uint8Array, editor = false): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = f.bw; c.height = f.bh;
  const g = c.getContext("2d")!;
  const bg = g.createLinearGradient(0, 0, 0, f.bh);
  bg.addColorStop(0, th.bg[0]); bg.addColorStop(0.6, th.bg[1]); bg.addColorStop(1, th.bg[2]);
  g.fillStyle = bg; g.fillRect(0, 0, f.bw, f.bh);
  const t = f.tp;
  if (!editor) {
    // a rock wall behind the level: big soft boulders, then a few cracks and strata
    for (let k = 0; k < 46; k++) {
      const x = hash(k, 1, 7) * f.bw, y = f.hud + hash(k, 2, 7) * (f.bh - f.hud), r = t * (1.2 + hash(k, 3, 7) * 3.2);
      g.fillStyle = th.rock[k & 1];
      g.beginPath(); g.ellipse(x, y, r * 1.3, r, hash(k, 4, 7) * 3, 0, Math.PI * 2); g.fill();
    }
    g.strokeStyle = "rgba(255,255,255,.035)"; g.lineWidth = Math.max(1, t / 14);
    for (let k = 0; k < 9; k++) {
      const y = f.hud + hash(k, 5, 9) * (f.bh - f.hud);
      g.beginPath(); g.moveTo(0, y);
      for (let x = 0; x <= f.bw; x += t * 2) g.lineTo(x, y + Math.sin(x / (t * 3) + k) * t * 0.4);
      g.stroke();
    }
    if (th.lamp === "brazier") {
      // temple: faint carved columns
      g.fillStyle = "rgba(255,230,170,.025)";
      for (let x = 2; x < W; x += 6) g.fillRect(f.ox + x * t, f.oy, t, H * t);
    }
  }
  // faint dots on the open cells (a grid that is there only if you look)
  g.fillStyle = editor ? "rgba(255,255,255,.07)" : "rgba(255,255,255,.03)";
  const d = Math.max(1, Math.round(t / 14));
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (tiles[y * W + x] === EMPTY || tiles[y * W + x] === EXIT) g.fillRect(f.ox + x * t + (t >> 1), f.oy + y * t + (t >> 1), d, d);
  // soft shadow under every ledge, on the open cell below
  if (!editor) {
    for (let y = 0; y < H - 1; y++) for (let x = 0; x < W; x++) {
      const k = tiles[y * W + x], b = tiles[(y + 1) * W + x];
      if ((k === BRICK || k === SOLID || k === TRAP) && (b === EMPTY || b === EXIT || b === LADDER || b === BAR)) {
        const sg = g.createLinearGradient(0, f.oy + (y + 1) * t, 0, f.oy + (y + 1) * t + t * 0.5);
        sg.addColorStop(0, "rgba(0,0,0,.45)"); sg.addColorStop(1, "rgba(0,0,0,0)");
        g.fillStyle = sg; g.fillRect(f.ox + x * t, f.oy + (y + 1) * t, t, t * 0.5);
      }
    }
  }
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) tile(g, tiles[y * W + x], f.ox + x * t, f.oy + y * t, t, editor, x, y);
  // the top of each run of brick catches the light
  if (!editor) {
    for (let y = 1; y < H; y++) for (let x = 0; x < W; x++) {
      const k = tiles[y * W + x], a = tiles[(y - 1) * W + x];
      if ((k === BRICK || k === TRAP) && a !== BRICK && a !== SOLID && a !== TRAP) { g.fillStyle = "rgba(255,240,210,.16)"; g.fillRect(f.ox + x * t, f.oy + y * t, t, Math.max(1, Math.round(t / 12))); }
    }
  }
  // lamps: on open cells under a ledge, spread out
  lights = [];
  if (!editor) {
    for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
      const cc = y * W + x;
      const above = tiles[cc - W];
      if (tiles[cc] !== EMPTY || !(above === BRICK || above === SOLID)) continue;
      if (hash(x, y, 31) > 0.11) continue;
      if (lights.some((l) => Math.abs((l % W) - x) + Math.abs(((l / W) | 0) - y) < 7)) continue;
      lights.push(cc);
    }
    for (const l of lights) {
      const x = f.ox + (l % W) * t + t / 2, y = f.oy + ((l / W) | 0) * t;
      g.fillStyle = "rgba(0,0,0,.5)";
      if (th.lamp === "torch") { g.fillRect(x - t * 0.06, y, t * 0.12, t * 0.42); g.fillStyle = "#6b4a2a"; g.fillRect(x - t * 0.05, y + t * 0.05, t * 0.1, t * 0.36); }
      else if (th.lamp === "brazier") { g.fillStyle = "#8a6a3a"; g.fillRect(x - t * 0.02, y, t * 0.04, t * 0.3); g.beginPath(); g.moveTo(x - t * 0.18, y + t * 0.3); g.lineTo(x + t * 0.18, y + t * 0.3); g.lineTo(x + t * 0.1, y + t * 0.45); g.lineTo(x - t * 0.1, y + t * 0.45); g.fill(); }
      else { g.fillStyle = "#4a5a9a"; g.beginPath(); g.moveTo(x, y + t * 0.5); g.lineTo(x - t * 0.12, y + t * 0.1); g.lineTo(x + t * 0.12, y + t * 0.1); g.fill(); }
    }
  }
  // HUD band
  g.fillStyle = "rgba(0,0,0,.45)"; g.fillRect(0, 0, f.bw, f.hud);
  g.fillStyle = "rgba(255,211,77,.2)"; g.fillRect(0, f.hud - 1, f.bw, 1);
  return c;
}

const glows = new Map<string, HTMLCanvasElement>();
/** A cached soft round glow of one colour (rgb triplet, "255,200,100"). */
export function glow(rgb: string): HTMLCanvasElement {
  let c = glows.get(rgb);
  if (!c) {
    c = document.createElement("canvas"); c.width = c.height = 64;
    const x = c.getContext("2d")!;
    const gr = x.createRadialGradient(32, 32, 0, 32, 32, 32);
    gr.addColorStop(0, `rgba(${rgb},.9)`); gr.addColorStop(0.35, `rgba(${rgb},.35)`); gr.addColorStop(1, `rgba(${rgb},0)`);
    x.fillStyle = gr; x.fillRect(0, 0, 64, 64);
    glows.set(rgb, c);
  }
  return c;
}
/** The lamps' flames and their pools of light (drawn every frame, additive). */
export function drawLights(g: CanvasRenderingContext2D, f: Frame, now: number, still: boolean): void {
  const t = f.tp;
  g.globalCompositeOperation = "lighter";
  for (const l of lights) {
    const x = f.ox + (l % W) * t + t / 2, y = f.oy + ((l / W) | 0) * t + t * 0.05;
    const fl = still ? 1 : 0.85 + 0.15 * Math.sin(now / 90 + l) * Math.sin(now / 53 + l * 3);
    const r = t * 3.2 * fl;
    g.globalAlpha = 0.33;
    g.drawImage(glow(th.light), x - r, y - r, r * 2, r * 2);
    g.globalAlpha = 0.95;
    const fr = t * 0.42 * fl;
    g.drawImage(glow(th.lamp === "crystal" ? "170,220,255" : "255,220,140"), x - fr, y - fr * 1.2, fr * 2, fr * 2);
  }
  g.globalAlpha = 1; g.globalCompositeOperation = "source-over";
}

// ---------- holes ----------
export function drawHole(g: CanvasRenderingContext2D, f: Frame, h: Hole, now: number): void {
  const x = f.ox + (h.c % W) * f.tp, y = f.oy + Math.floor(h.c / W) * f.tp, t = f.tp;
  if (h.t < TM.dig) {
    // crumbling: the brick breaks up from the top
    const k = h.t / TM.dig;
    const n = 4, cell = t / n;
    g.fillStyle = COL.cavity;
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
      const r = ((i * 7 + j * 13 + h.c) % 10) / 10;
      if (r < k * 1.25 - j * 0.12) g.fillRect(Math.floor(x + i * cell), Math.floor(y + j * cell), Math.ceil(cell), Math.ceil(cell));
    }
    return;
  }
  g.fillStyle = COL.cavity; g.fillRect(x, y, t, t);
  g.fillStyle = "rgba(255,140,80,.08)"; g.fillRect(x, y, t, Math.max(1, Math.round(t / 10)));
  const fillFrom = TM.dig + TM.open;
  if (h.t >= fillFrom) {
    const k = (h.t - fillFrom) / TM.fill;
    const hh = Math.round(t * k);
    g.save(); g.beginPath(); g.rect(x, y + t - hh, t, hh); g.clip();
    tile(g, BRICK, x, y, t);
    g.restore();
  } else if (h.t > fillFrom - 60) {
    // about to close: a faint pulse
    const a = 0.12 + 0.1 * Math.sin(now / 70);
    g.fillStyle = `rgba(255,90,60,${a})`; g.fillRect(x, y + t - Math.max(1, Math.round(t / 8)), t, Math.max(1, Math.round(t / 8)));
  }
}

// ---------- gold and gems ----------
export function drawGold(g: CanvasRenderingContext2D, cx: number, by: number, sz: number, now: number, seed: number, sparkle = true): void {
  // an ingot: a trapezoid sitting on the floor of its cell; (cx, by) = centre bottom, sz = tile size
  if (sparkle) {
    const p = 0.75 + 0.25 * Math.sin(now / 400 + seed);
    g.globalAlpha = 0.5 * p; g.drawImage(glow("255,200,70"), cx - sz * 0.75, by - sz * 0.95, sz * 1.5, sz * 1.3); g.globalAlpha = 1;
  }
  const w = sz * 0.62, hgt = sz * 0.3, top = w * 0.62;
  g.fillStyle = COL.goldLo;
  g.beginPath(); g.moveTo(cx - w / 2, by); g.lineTo(cx + w / 2, by); g.lineTo(cx + top / 2, by - hgt); g.lineTo(cx - top / 2, by - hgt); g.closePath(); g.fill();
  g.fillStyle = COL.gold;
  g.beginPath(); g.moveTo(cx - w / 2 + sz * 0.05, by - sz * 0.03); g.lineTo(cx + w / 2 - sz * 0.12, by - sz * 0.03); g.lineTo(cx + top / 2 - sz * 0.05, by - hgt + sz * 0.04); g.lineTo(cx - top / 2 + sz * 0.02, by - hgt + sz * 0.04); g.closePath(); g.fill();
  g.fillStyle = COL.goldHi; g.fillRect(cx - top / 2 + sz * 0.06, by - hgt + sz * 0.05, top * 0.45, Math.max(1, sz * 0.04));
  if (!sparkle) return;
  const ph = ((now / 1000 + seed * 0.37) % 2.6) / 2.6;
  if (ph < 0.18) {
    const k = Math.sin((ph / 0.18) * Math.PI), sx = cx + top * 0.3, sy = by - hgt - sz * 0.02, r = sz * 0.2 * k;
    g.strokeStyle = `rgba(255,250,225,${0.9 * k})`; g.lineWidth = Math.max(1, sz / 20);
    g.beginPath(); g.moveTo(sx - r, sy); g.lineTo(sx + r, sy); g.moveTo(sx, sy - r); g.lineTo(sx, sy + r); g.stroke();
  }
}
/** A cut gem floating over the floor of its cell; (cx, cy) its centre. */
export function drawGem(g: CanvasRenderingContext2D, cx: number, cy: number, sz: number, now: number, still = false): void {
  const bob = still ? 0 : Math.sin(now / 320) * sz * 0.05;
  const y = cy + bob, r = sz * 0.26;
  g.globalAlpha = 0.6 + (still ? 0 : 0.2 * Math.sin(now / 250));
  g.drawImage(glow("95,240,255"), cx - sz * 0.8, y - sz * 0.8, sz * 1.6, sz * 1.6);
  g.globalAlpha = 1;
  g.fillStyle = "#1aa6c9";
  g.beginPath(); g.moveTo(cx, y - r); g.lineTo(cx + r, y - r * 0.2); g.lineTo(cx, y + r * 1.1); g.lineTo(cx - r, y - r * 0.2); g.closePath(); g.fill();
  g.fillStyle = "#7ff4ff";
  g.beginPath(); g.moveTo(cx, y - r); g.lineTo(cx + r, y - r * 0.2); g.lineTo(cx, y - r * 0.05); g.lineTo(cx - r, y - r * 0.2); g.closePath(); g.fill();
  g.fillStyle = "#e6fdff";
  g.beginPath(); g.moveTo(cx - r * 0.2, y - r * 0.85); g.lineTo(cx + r * 0.25, y - r * 0.6); g.lineTo(cx - r * 0.1, y - r * 0.35); g.closePath(); g.fill();
  if (!still) {
    const ph = ((now / 1000) % 1.9) / 1.9;
    if (ph < 0.2) {
      const k = Math.sin((ph / 0.2) * Math.PI), s = sz * 0.22 * k;
      g.strokeStyle = `rgba(255,255,255,${0.9 * k})`; g.lineWidth = Math.max(1, sz / 22);
      g.beginPath(); g.moveTo(cx + r * 0.6 - s, y - r * 0.7); g.lineTo(cx + r * 0.6 + s, y - r * 0.7); g.moveTo(cx + r * 0.6, y - r * 0.7 - s); g.lineTo(cx + r * 0.6, y - r * 0.7 + s); g.stroke();
    }
  }
}

// ---------- figures ----------
interface Pose { lean: number; armL: [number, number]; armR: [number, number]; legL: [number, number]; legR: [number, number]; dy: number }
function pose(a: Actor, env: Env, tick: number): Pose {
  const k = a.dur ? Math.min(1, a.t / a.dur) : 0;
  const cell = a.act === IDLE || a.act === DIG || a.act === TRAPPED ? a.c : k < 0.5 ? a.c : a.to;
  const onBar = kind(env, cell) === BAR && a.act !== FALL;
  const ph = Math.sin((a.act === WALK || a.act === CLIMB ? (a.c + k) : 0) * Math.PI);
  if (a.act === TRAPPED || a.act === OUT) {
    const wig = Math.sin(tick / 4) * 1.2;
    return { lean: 0, armL: [-5 + wig, -11], armR: [5 + wig, -11], legL: [-2, 10], legR: [2, 10], dy: a.act === TRAPPED ? 3 : 0 };
  }
  if (onBar) {
    const s = a.act === WALK ? ph * 2.5 : 0;
    return { lean: 0, armL: [-3 + s, -11], armR: [3 - s, -11], legL: [-2 - s * 0.4, 10], legR: [2 + s * 0.4, 10], dy: 2 };
  }
  if (a.act === FALL) return { lean: 0, armL: [-6, -9], armR: [6, -9], legL: [-4, 9], legR: [4, 9], dy: 0 };
  if (a.act === CLIMB || (a.act === IDLE && kind(env, a.c) === LADDER && kind(env, a.c + W) !== BRICK)) {
    const s = ph * 3;
    return { lean: 0, armL: [-4, -9 + s], armR: [4, -9 - s], legL: [-3, 9 - s * 0.6], legR: [3, 9 + s * 0.6], dy: 0 };
  }
  if (a.act === DIG) {
    const swing = Math.sin((a.t / TM.dig) * Math.PI * 2) * 2;
    return { lean: 1.5, armL: [7, 3 + swing], armR: [8, 1 + swing], legL: [-3, 10], legR: [3, 10], dy: 0 };
  }
  if (a.act === WALK) {
    const s = ph * 4;
    return { lean: 1, armL: [-s, 1], armR: [s, 1], legL: [-s, 10], legR: [s, 10], dy: Math.abs(ph) * -0.8 };
  }
  const breathe = Math.sin(tick / 20) * 0.3;
  return { lean: 0, armL: [-3, 2], armR: [3, 2], legL: [-2.2, 10], legR: [2.2, 10], dy: breathe };
}

function shade(hex: string, k: number): string {
  const n = parseInt(hex.slice(1), 16);
  const f = (v: number) => Math.max(0, Math.min(255, Math.round(k < 0 ? v * (1 + k) : v + (255 - v) * k)));
  return `rgb(${f(n >> 16)},${f((n >> 8) & 255)},${f(n & 255)})`;
}

/** Draws a figure; the context is in board units (one tile = 24). The player is a miner with a lamp on the
 *  helmet; guards wear a hood with two glowing eyes. */
export function figure(g: CanvasRenderingContext2D, a: Actor, env: Env, tick: number, body: string, acc: string, guard: boolean, alpha = 1): void {
  if (a.act === DEAD) return;
  const [px, py] = pos(a);
  const cx = px * TILE + TILE / 2, cy = py * TILE + TILE / 2;
  const p = pose(a, env, tick);
  g.save();
  g.globalAlpha = alpha;
  g.translate(Math.round(cx), Math.round(cy + p.dy));
  g.scale(a.face < 0 ? -1.14 : 1.14, 1.14);
  g.lineCap = "round"; g.lineJoin = "round";
  const hip: [number, number] = [p.lean * 0.3, 3], neck: [number, number] = [p.lean, -4];
  const dark = shade(body, -0.45);
  // back limbs darker, front limbs in the body colour
  const limb = (from: [number, number], to: [number, number], col: string, w: number) => { g.strokeStyle = col; g.lineWidth = w; g.beginPath(); g.moveTo(from[0], from[1]); g.lineTo(to[0], to[1]); g.stroke(); };
  const arm = (v: [number, number]): [number, number] => [neck[0] + v[0] * 0.9, v[1] < -4 ? v[1] : neck[1] + 6 + v[1] * 0.2];
  limb(hip, p.legL, dark, 2.8);
  limb(neck, arm(p.armL), dark, 2.4);
  // torso: a jacket (miner) or a cloak (guard)
  if (guard) {
    g.fillStyle = shade(body, -0.2);
    g.beginPath(); g.moveTo(neck[0] - 3, neck[1] - 1); g.lineTo(neck[0] + 3, neck[1] - 1); g.lineTo(hip[0] + 4.2, hip[1] + 3.5); g.lineTo(hip[0] - 4.2, hip[1] + 3.5); g.closePath(); g.fill();
  } else {
    g.strokeStyle = body; g.lineWidth = 5.2;
    g.beginPath(); g.moveTo(hip[0], hip[1]); g.lineTo(neck[0], neck[1]); g.stroke();
    g.strokeStyle = acc; g.lineWidth = 1.4; g.beginPath(); g.moveTo(hip[0] - 2.4, hip[1] - 0.5); g.lineTo(hip[0] + 2.4, hip[1] - 0.5); g.stroke(); // belt
  }
  limb(hip, p.legR, body, 2.8);
  // boots
  g.fillStyle = "#1b1410"; g.beginPath(); g.arc(p.legR[0] + 0.6, p.legR[1], 1.5, 0, Math.PI * 2); g.arc(p.legL[0] + 0.6, p.legL[1], 1.4, 0, Math.PI * 2); g.fill();
  limb(neck, arm(p.armR), body, 2.4);
  // head
  const hx = neck[0] + 0.3, hy = -7.6;
  g.fillStyle = guard ? shade(body, -0.3) : "#f1c9a5";
  g.beginPath(); g.arc(hx, hy, 3.5, 0, Math.PI * 2); g.fill();
  if (guard) {
    // hood and eyes
    g.fillStyle = shade(body, -0.15);
    g.beginPath(); g.moveTo(hx - 4.2, hy + 2.2); g.quadraticCurveTo(hx - 4.6, hy - 5.5, hx - 0.5, hy - 6.6); g.quadraticCurveTo(hx + 4, hy - 5, hx + 4.2, hy + 1); g.lineTo(hx + 2.6, hy + 1); g.lineTo(hx + 2.6, hy - 1.2); g.lineTo(hx - 1, hy - 1.2); g.closePath(); g.fill();
    g.fillStyle = "#12060a"; g.fillRect(hx - 1, hy - 1.4, 3.8, 2.8);
    g.fillStyle = acc; g.fillRect(hx + 0.2, hy - 0.6, 1.1, 1.1); g.fillRect(hx + 2, hy - 0.6, 1.1, 1.1);
  } else {
    // helmet with a brim and a lamp
    g.fillStyle = acc;
    g.beginPath(); g.arc(hx, hy - 0.6, 3.9, Math.PI, 0); g.fill();
    g.fillRect(hx - 4.6, hy - 1, 9.6, 1.3);
    g.fillStyle = "#fff7c8"; g.beginPath(); g.arc(hx + 3.4, hy - 2.2, 1.2, 0, Math.PI * 2); g.fill();
    g.fillStyle = "#1a1014"; g.fillRect(hx + 1.6, hy + 0.2, 1.1, 1.2);
  }
  if (a.act === DIG) {
    // the pick
    g.strokeStyle = "#8a6a44"; g.lineWidth = 1.5;
    const sw = Math.sin((a.t / TM.dig) * Math.PI * 2) * 2;
    g.beginPath(); g.moveTo(neck[0] + 6, 1 + sw); g.lineTo(neck[0] + 11, 7 + sw); g.stroke();
    g.strokeStyle = "#d7dde6"; g.lineWidth = 1.6;
    g.beginPath(); g.moveTo(neck[0] + 8, 8 + sw); g.quadraticCurveTo(neck[0] + 11, 5 + sw, neck[0] + 14, 6 + sw); g.stroke();
  }
  g.restore();
}

/** The miner's lamp: a soft cone of light ahead (board units, additive). */
export function lamp(g: CanvasRenderingContext2D, a: Actor): void {
  if (a.act === DEAD) return;
  const [px, py] = pos(a);
  const x = px * TILE + TILE / 2 + a.face * 4, y = py * TILE + TILE / 2 - 10;
  g.globalCompositeOperation = "lighter";
  g.globalAlpha = 0.18;
  g.drawImage(glow("255,240,200"), x - 30 + a.face * 18, y - 22, 60, 44);
  g.globalAlpha = 1; g.globalCompositeOperation = "source-over";
}

/** A tiny ingot over a guard that carries gold. */
export function carried(g: CanvasRenderingContext2D, a: Actor, now: number): void {
  const [px, py] = pos(a);
  const bob = Math.sin(now / 180) * 0.8;
  drawGold(g, px * TILE + TILE / 2, py * TILE - 1 + bob, 14, now, a.id, false);
}
