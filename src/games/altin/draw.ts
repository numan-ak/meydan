// Gold Rush drawing: the cached tile layer, holes, gold and the little figures. Tiles are drawn at whole
// device pixels (the tile size is an integer), so bricks stay crisp at any screen size.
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
  player: "#eaf6ff", playerAcc: "#3fd8ff",
  guards: ["#ff4d6d", "#ff9a3d", "#b07cff"],
  cavity: "#07060c",
};

// ---------- tiles ----------
function brick(g: CanvasRenderingContext2D, x: number, y: number, t: number, base: string, hi: string, mortar: string): void {
  const u = Math.max(1, Math.round(t / 14));
  g.fillStyle = mortar; g.fillRect(x, y, t, t);
  const half = Math.floor(t / 2);
  const courses: [number, number, number[]][] = [[y, half, [0, half, t]], [y + half, t - half, [0, Math.floor(t / 4), Math.floor((3 * t) / 4), t]]];
  for (const [ry, rh, cuts] of courses) {
    for (let k = 0; k < cuts.length - 1; k++) {
      const bx = x + cuts[k] + (k ? u : 0), bwid = cuts[k + 1] - cuts[k] - (k ? u : 0);
      if (bwid <= 0 || rh - u <= 0) continue;
      g.fillStyle = base; g.fillRect(bx, ry, bwid, rh - u);
      g.fillStyle = hi; g.fillRect(bx, ry, bwid, u);
    }
  }
}
function solid(g: CanvasRenderingContext2D, x: number, y: number, t: number): void {
  const u = Math.max(1, Math.round(t / 12));
  g.fillStyle = COL.solidLo; g.fillRect(x, y, t, t);
  g.fillStyle = COL.solid; g.fillRect(x + u, y + u, t - 2 * u, t - 2 * u);
  g.fillStyle = COL.solidHi; g.fillRect(x + u, y + u, t - 2 * u, u); g.fillRect(x + u, y + u, u, t - 2 * u);
  g.fillStyle = COL.solidLo;
  const r = Math.max(1, Math.round(t / 12));
  for (const [a, b] of [[0.25, 0.3], [0.75, 0.3], [0.25, 0.75], [0.75, 0.75]]) g.fillRect(x + Math.round(t * a) - (r >> 1), y + Math.round(t * b) - (r >> 1), r, r);
}
export function ladder(g: CanvasRenderingContext2D, x: number, y: number, t: number, col = COL.ladder): void {
  const u = Math.max(1, Math.round(t / 11));
  g.fillStyle = col;
  g.fillRect(x + Math.round(t * 0.2), y, u, t);
  g.fillRect(x + Math.round(t * 0.8) - u, y, u, t);
  for (const k of [0.25, 0.75]) g.fillRect(x + Math.round(t * 0.2), y + Math.round(t * k) - (u >> 1), Math.round(t * 0.6), u);
}
function bar(g: CanvasRenderingContext2D, x: number, y: number, t: number): void {
  const u = Math.max(1, Math.round(t / 12));
  g.fillStyle = COL.bar;
  g.fillRect(x, y + Math.round(t * 0.16), t, u);
  g.fillStyle = "rgba(170,180,196,.35)";
  g.fillRect(x + Math.round(t * 0.5), y + Math.round(t * 0.16) + u, u, u);
}
/** One tile at device pixels (also used for the editor palette). */
export function tile(g: CanvasRenderingContext2D, k: number, x: number, y: number, t: number, editor = false): void {
  if (k === BRICK) brick(g, x, y, t, COL.brick, COL.brickHi, COL.mortar);
  else if (k === TRAP) brick(g, x, y, t, COL.trap, COL.trapHi, COL.trapMortar);
  else if (k === SOLID) solid(g, x, y, t);
  else if (k === LADDER) ladder(g, x, y, t);
  else if (k === BAR) bar(g, x, y, t);
  else if (k === EXIT && editor) ladder(g, x, y, t, "rgba(255,211,77,.55)");
  if (k === TRAP && editor) {
    g.strokeStyle = "rgba(255,240,220,.7)"; g.lineWidth = Math.max(1, t / 14);
    g.beginPath(); g.moveTo(x + t * 0.3, y + t * 0.3); g.lineTo(x + t * 0.7, y + t * 0.7); g.moveTo(x + t * 0.7, y + t * 0.3); g.lineTo(x + t * 0.3, y + t * 0.7); g.stroke();
  }
}

/** The static layer: background and every tile except holes and the hidden exit. */
export function paintStatic(f: Frame, tiles: Uint8Array, editor = false): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = f.bw; c.height = f.bh;
  const g = c.getContext("2d")!;
  const bg = g.createLinearGradient(0, 0, 0, f.bh);
  bg.addColorStop(0, COL.bg0); bg.addColorStop(1, COL.bg1);
  g.fillStyle = bg; g.fillRect(0, 0, f.bw, f.bh);
  // faint grid dots on the playfield
  g.fillStyle = editor ? "rgba(255,255,255,.07)" : "rgba(255,255,255,.035)";
  const d = Math.max(1, Math.round(f.tp / 14));
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (tiles[y * W + x] === EMPTY || tiles[y * W + x] === EXIT) g.fillRect(f.ox + x * f.tp + (f.tp >> 1), f.oy + y * f.tp + (f.tp >> 1), d, d);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) tile(g, tiles[y * W + x], f.ox + x * f.tp, f.oy + y * f.tp, f.tp, editor);
  // HUD band
  g.fillStyle = "rgba(0,0,0,.35)"; g.fillRect(0, 0, f.bw, f.hud);
  g.fillStyle = "rgba(255,211,77,.18)"; g.fillRect(0, f.hud - 1, f.bw, 1);
  return c;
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

// ---------- gold ----------
export function drawGold(g: CanvasRenderingContext2D, cx: number, by: number, sz: number, now: number, seed: number, sparkle = true): void {
  // an ingot: a trapezoid sitting on the floor of its cell; (cx, by) = centre bottom, sz = tile size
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
  return { lean: 0, armL: [-3, 2], armR: [3, 2], legL: [-2.2, 10], legR: [2.2, 10], dy: 0 };
}

/** Draws a figure; the context is in board units (one tile = 24). */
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
  g.strokeStyle = body; g.lineWidth = 2.6;
  g.beginPath();
  g.moveTo(hip[0], hip[1]); g.lineTo(p.legL[0], p.legL[1]);
  g.moveTo(hip[0], hip[1]); g.lineTo(p.legR[0], p.legR[1]);
  g.moveTo(neck[0], neck[1]); g.lineTo(neck[0] + p.armL[0] * 0.9, p.armL[1] < -4 ? p.armL[1] : neck[1] + 6 + p.armL[1] * 0.2);
  g.moveTo(neck[0], neck[1]); g.lineTo(neck[0] + p.armR[0] * 0.9, p.armR[1] < -4 ? p.armR[1] : neck[1] + 6 + p.armR[1] * 0.2);
  g.stroke();
  g.lineWidth = 4;
  g.beginPath(); g.moveTo(hip[0], hip[1]); g.lineTo(neck[0], neck[1]); g.stroke();
  // head
  g.fillStyle = body;
  g.beginPath(); g.arc(neck[0] + 0.3, -7.6, 3.6, 0, Math.PI * 2); g.fill();
  if (guard) {
    g.fillStyle = "#14070c"; g.fillRect(neck[0] - 0.4, -9, 4.2, 2.2);
    g.fillStyle = acc; g.fillRect(neck[0] + 1.6, -8.6, 1.6, 1.4);
  } else {
    g.fillStyle = acc; g.fillRect(neck[0] - 3.2, -5, 5.2, 1.6); // scarf
    g.fillStyle = "#0d1a24"; g.fillRect(neck[0] + 1.6, -8.6, 1.4, 1.4);
  }
  if (a.act === DIG) {
    // the pick
    g.strokeStyle = "#cfd6e0"; g.lineWidth = 1.6;
    const sw = Math.sin((a.t / TM.dig) * Math.PI * 2) * 2;
    g.beginPath(); g.moveTo(neck[0] + 7, 2 + sw); g.lineTo(neck[0] + 11, 7 + sw); g.moveTo(neck[0] + 9, 4 + sw); g.lineTo(neck[0] + 12, 3 + sw); g.stroke();
  }
  g.restore();
}

/** A tiny ingot over a guard that carries gold. */
export function carried(g: CanvasRenderingContext2D, a: Actor, now: number): void {
  const [px, py] = pos(a);
  const bob = Math.sin(now / 180) * 0.8;
  drawGold(g, px * TILE + TILE / 2, py * TILE - 1 + bob, 14, now, a.id, false);
}

