// Table foley for Meydan's board, card and paper games: one café table, many real objects.
//
// Every sound here is a small physical model rendered once into a buffer (and varied at playback):
//  - impacts are MODAL: a sum of exponentially decaying partials (frequency, level, T60) per object,
//    measured-like for each material (bakelite tiles, boxwood pieces with felt bases, beech checkers,
//    cellulose dice, glass beads, polystyrene discs, ship steel). The CONTACT TIME of the hit shapes
//    the spectrum (a half-sine force pulse of length tc: |cos(πf·tc)/(1−(2f·tc)²)|), so a felt-bottomed
//    chess piece (tc ≈ 1.5 ms) thocks while a tile on a wooden rack (tc ≈ 0.25 ms) clacks;
//  - two bodies ring at once (the object and what it lands on: rack, board, café table top);
//  - friction, paper, cloth, soil and water are noise shaped by filters, envelopes and a "roughness"
//    amplitude modulation (paper grain, felt nap, tile-on-table stick-slip);
//  - dense events (tile shuffle, card riffle, dice tumble, stones pouring, soil) are granular:
//    hundreds of individually modelled micro-impacts with random strength (log-normal-ish), timing and
//    pitch, bounces that follow a restitution law (interval and height shrink geometrically);
//  - everything goes through the SAME small room (a café: early reflections from the table top and
//    near walls, then a ~0.3 s diffuse tail), so all twelve games sound like one table.
// This module is pure (no Web Audio, no DOM): renders are deterministic per seed, so they can be
// measured in tests. Game sound files register the recipes on the shared kit with makeBank().
import type { SoundKit, Synth } from "./soundkit";

// ---------------------------------------------------------------------------------------------
// DSP core

export type Rng = () => number;
/** mulberry32: small, fast, deterministic. */
export function rng(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const TAU = Math.PI * 2;
const between = (r: Rng, a: number, b: number) => a + (b - a) * r();
/** Random hit strength: most hits medium, a few strong (like real handling). */
const force = (r: Rng, lo = 0.25) => lo + (1 - lo) * Math.pow(r(), 1.8);

/** A mono output buffer being written; `r` is its seeded random source. */
export class Tape {
  readonly d: Float32Array;
  constructor(readonly sr: number, dur: number, readonly r: Rng) { this.d = new Float32Array(Math.max(1, Math.ceil(dur * sr))); }
}

/** [frequency Hz, relative level, T60 seconds] */
export type Mode = [number, number, number];

/**
 * A modal impact at time t. `tc` is the contact time (s): longer contact (felt, skin, cloth) removes the
 * upper partials exactly as a half-sine force pulse does. `spread` detunes the partials per hit,
 * `tscale`/`fscale` scale all decays / frequencies (size, damping).
 */
export function strike(tp: Tape, t: number, modes: Mode[], gain: number, tc = 0.0003, spread = 0.03, tscale = 1, fscale = 1): void {
  const { d, sr, r } = tp;
  const i0 = Math.max(0, Math.round(t * sr));
  if (i0 >= d.length || gain <= 0) return;
  for (const [f0, a, t60] of modes) {
    const f = f0 * fscale * (1 + (r() * 2 - 1) * spread);
    if (f > sr * 0.45) continue;
    const x = 2 * f * tc;
    const cw = Math.abs(1 - x * x) < 1e-3 ? Math.PI / 4 : Math.abs(Math.cos(Math.PI * f * tc) / (1 - x * x));
    const A = a * gain * cw * (0.85 + 0.3 * r());
    if (A < 1e-5) continue;
    const T = Math.max(0.002, t60 * tscale * (0.9 + 0.2 * r()));
    const n = Math.min(d.length - i0, Math.ceil(T * sr));
    const q = Math.exp(-6.9078 / (T * sr)), w = (TAU * f) / sr;
    const k = 2 * q * Math.cos(w), q2 = q * q;
    let y2 = 0, y1 = A * q * Math.sin(w);
    if (n > 1) d[i0 + 1] += y1;
    for (let i = 2; i < n; i++) {
      const y = k * y1 - q2 * y2;
      d[i0 + i] += y;
      y2 = y1; y1 = y;
    }
  }
}

type FKind = "lp" | "hp" | "bp" | "peak";
/** [kind, frequency (or [from, to] exponential sweep over the segment), Q, gain dB for peak] */
export type Filt = [FKind, number | [number, number], number?, number?];

function coef(kind: FKind, f: number, q: number, db: number, sr: number): number[] {
  const w = (TAU * Math.min(Math.max(f, 10), sr * 0.45)) / sr, cs = Math.cos(w), sn = Math.sin(w), al = sn / (2 * q);
  let b0: number, b1: number, b2: number, a0: number, a1: number, a2: number;
  if (kind === "lp") { b0 = (1 - cs) / 2; b1 = 1 - cs; b2 = b0; a0 = 1 + al; a1 = -2 * cs; a2 = 1 - al; }
  else if (kind === "hp") { b0 = (1 + cs) / 2; b1 = -(1 + cs); b2 = b0; a0 = 1 + al; a1 = -2 * cs; a2 = 1 - al; }
  else if (kind === "bp") { b0 = al; b1 = 0; b2 = -al; a0 = 1 + al; a1 = -2 * cs; a2 = 1 - al; }
  else { const A = Math.pow(10, db / 40); b0 = 1 + al * A; b1 = -2 * cs; b2 = 1 - al * A; a0 = 1 + al / A; a1 = -2 * cs; a2 = 1 - al / A; }
  return [b0 / a0, b1 / a0, b2 / a0, a1 / a0, a2 / a0];
}
/** Runs biquads over x in place (swept ones update every 16 samples). */
export function filt(x: Float32Array, specs: Filt[], sr: number): Float32Array {
  const n = x.length;
  for (const [kind, f, q = 0.707, db = 0] of specs) {
    const sweep = Array.isArray(f);
    let c = coef(kind, sweep ? f[0] : f, q, db, sr);
    let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    for (let i = 0; i < n; i++) {
      if (sweep && (i & 15) === 0) c = coef(kind, f[0] * Math.pow(f[1] / f[0], i / n), q, db, sr);
      const x0 = x[i];
      const y = c[0] * x0 + c[1] * x1 + c[2] * x2 - c[3] * y1 - c[4] * y2;
      x2 = x1; x1 = x0; y2 = y1; y1 = y;
      x[i] = y;
    }
  }
  return x;
}

/**
 * Shaped noise: white noise through `filters`, normalised to unit RMS (so `gain` is its level whatever
 * the bandwidth), times env(0..1 over the segment) and an optional roughness — a random amplitude
 * modulation of bandwidth rough[0] Hz and depth rough[1] (paper grain, felt nap, stick-slip).
 */
export function noise(tp: Tape, t: number, dur: number, gain: number, env: (x: number) => number, filters: Filt[] = [], rough?: [number, number]): void {
  const { d, sr, r } = tp;
  const i0 = Math.max(0, Math.round(t * sr));
  const n = Math.min(d.length - i0, Math.ceil(dur * sr));
  if (n <= 4 || gain <= 0) return;
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) x[i] = r() * 2 - 1;
  filt(x, filters, sr);
  let e = 0;
  for (let i = 0; i < n; i++) e += x[i] * x[i];
  const norm = e > 0 ? 1 / Math.sqrt(e / n) : 0;
  let m = 0;
  const mc = rough ? 1 - Math.exp((-TAU * rough[0]) / sr) : 0;
  const mnorm = rough ? Math.sqrt((2 - mc) / mc) * Math.sqrt(3) : 0;
  for (let i = 0; i < n; i++) {
    let a = 1;
    if (rough) { m += mc * (r() * 2 - 1 - m); a = Math.exp(rough[1] * m * mnorm * 0.6 - rough[1] * rough[1] * 0.18); }
    d[i0 + i] += gain * norm * env(i / n) * a * x[i];
  }
}

/** A tone whose frequency and level follow curves over the segment (harm: levels of harmonics 1, 2, 3…). */
export function tone(tp: Tape, t: number, dur: number, freq: (x: number) => number, amp: (x: number) => number, harm: number[] = [1]): void {
  const { d, sr } = tp;
  const i0 = Math.max(0, Math.round(t * sr));
  const n = Math.min(d.length - i0, Math.ceil(dur * sr));
  let ph = 0;
  for (let i = 0; i < n; i++) {
    const x = i / n;
    ph += (TAU * freq(x)) / sr;
    let s = 0;
    for (let h = 0; h < harm.length; h++) if (harm[h]) s += harm[h] * Math.sin(ph * (h + 1));
    d[i0 + i] += amp(x) * s;
  }
}

// envelope shapes over 0..1
const decay = (k: number) => (x: number) => Math.exp(-k * x);
const swell = (a: number, r = 0.3) => (x: number) => (x < a ? x / a : x > 1 - r ? Math.max(0, (1 - x) / r) : 1);
const hump = (p = 1) => (x: number) => Math.pow(Math.sin(Math.PI * x), p);
const clickEnv = (x: number) => (x < 0.08 ? x / 0.08 : Math.exp(-(x - 0.08) * 7));

/**
 * The café: early reflections (table top at ~2 ms, near walls and ceiling up to ~26 ms) and a short
 * diffuse tail (four damped combs and two allpasses, RT60 ≈ rt). The room is the same for every game.
 */
export function room(x: Float32Array, sr: number, wet = 0.16, rt = 0.32, tail = 0.34): Float32Array {
  const n = x.length + Math.floor(tail * sr);
  const y = new Float32Array(n);
  y.set(x);
  if (wet <= 0) return y;
  const src = new Float32Array(n);
  src.set(x);
  // early reflections, darkened a little (absorption)
  const er = new Float32Array(n);
  const ER: [number, number][] = [[0.0023, 0.3], [0.0049, 0.2], [0.0087, 0.17], [0.0126, 0.14], [0.0171, 0.11], [0.0214, 0.09], [0.0262, 0.07]];
  for (const [dt, g] of ER) { const k = Math.round(dt * sr); for (let i = k; i < n; i++) er[i] += g * src[i - k]; }
  filt(er, [["lp", 5200, 0.6]], sr);
  // late tail
  const late = new Float32Array(n);
  for (const ms of [29.7, 37.1, 41.1, 43.7]) {
    const k = Math.round((ms / 1000) * sr), g = Math.pow(10, (-3 * ms) / 1000 / rt);
    const buf = new Float32Array(k);
    let p = 0, lp = 0;
    for (let i = 0; i < n; i++) {
      const o = buf[p];
      lp += 0.42 * (o - lp); // high frequencies die first
      buf[p] = src[i] + lp * g;
      late[i] += o * 0.25;
      p = (p + 1) % k;
    }
  }
  for (const [ms, g] of [[5.0, 0.6], [1.7, 0.6]] as const) {
    const k = Math.round((ms / 1000) * sr), buf = new Float32Array(k);
    let p = 0;
    for (let i = 0; i < n; i++) {
      const b = buf[p], v = late[i] + g * b;
      buf[p] = v;
      late[i] = b - g * v;
      p = (p + 1) % k;
    }
  }
  for (let i = 0; i < n; i++) y[i] += wet * (er[i] + 0.55 * late[i]);
  return y;
}

/** Finishes a render: DC/rumble filter, the café room, a short fade at the very end. */
export function finish(tp: Tape, wet = 0.16, hp = 40): Float32Array {
  const x = filt(tp.d, [["hp", hp, 0.6]], tp.sr);
  let y = wet > 0 ? room(x, tp.sr, wet) : x;
  // trim the silent end (below −66 dB of the peak), so voices free up as soon as they are inaudible
  let pk = 0;
  for (let i = 0; i < y.length; i++) pk = Math.max(pk, Math.abs(y[i]));
  let end = y.length;
  while (end > 1 && Math.abs(y[end - 1]) < pk * 5e-4) end--;
  y = y.subarray(0, Math.min(y.length, end + Math.round(0.01 * tp.sr)));
  const f = Math.min(y.length, Math.round(0.006 * tp.sr));
  for (let i = 0; i < f; i++) y[y.length - 1 - i] *= i / f;
  return y;
}

/** n seeded variants of a recipe. */
const variants = (n: number, seed: number, fn: (tp: (dur: number) => Tape, r: Rng, i: number) => Float32Array): Synth[] =>
  Array.from({ length: n }, (_, i) => (sr: number) => {
    const r = rng(seed * 7919 + i * 104729 + 17);
    return fn((dur) => new Tape(sr, dur, r), r, i);
  });

// ---------------------------------------------------------------------------------------------
// Materials (partials measured-like: small hard objects ring high and short, boards low and longer)

const MAT = {
  /** okey tile: melamine/bakelite block ~ 26 × 37 × 9 mm */
  tile: [[2150, 1, 0.032], [3420, 0.75, 0.026], [4780, 0.55, 0.02], [6200, 0.38, 0.014], [8350, 0.22, 0.009]] as Mode[],
  /** the wooden okey rack (ıstaka) */
  rack: [[340, 1, 0.07], [760, 0.7, 0.05], [1390, 0.45, 0.035], [2250, 0.25, 0.025]] as Mode[],
  /** café table top (wood, 2–3 cm, on legs) */
  table: [[105, 1, 0.13], [185, 0.8, 0.1], [315, 0.55, 0.08], [540, 0.35, 0.06], [880, 0.2, 0.04]] as Mode[],
  /** tavla checker: beech/plastic disc 36 × 9 mm */
  checker: [[1850, 1, 0.03], [3150, 0.6, 0.022], [4600, 0.35, 0.015], [6400, 0.18, 0.01]] as Mode[],
  /** the tavla box: thin walnut panel over a hollow case (strong low-mid body) */
  tbox: [[175, 1, 0.11], [290, 0.8, 0.09], [455, 0.65, 0.07], [720, 0.45, 0.05], [1120, 0.3, 0.04], [1650, 0.16, 0.03]] as Mode[],
  /** a 16 mm cellulose die */
  die: [[4100, 1, 0.016], [6050, 0.6, 0.012], [7900, 0.35, 0.009], [2600, 0.3, 0.01]] as Mode[],
  /** solid chess board */
  cboard: [[210, 1, 0.07], [400, 0.75, 0.06], [680, 0.5, 0.045], [1040, 0.3, 0.035], [1580, 0.18, 0.025]] as Mode[],
  /** weighted boxwood chess piece */
  piece: [[880, 1, 0.03], [1580, 0.55, 0.022], [2550, 0.3, 0.016], [3700, 0.15, 0.01]] as Mode[],
  /** flat dama disc (wood, no felt) */
  disc: [[1650, 1, 0.03], [2850, 0.6, 0.022], [4200, 0.35, 0.015], [5900, 0.18, 0.01]] as Mode[],
  /** a mangala pit (carved hardwood) and the long store */
  pit: [[300, 1, 0.06], [650, 0.7, 0.045], [1120, 0.45, 0.035], [1800, 0.25, 0.025]] as Mode[],
  store: [[210, 1, 0.08], [470, 0.7, 0.06], [840, 0.5, 0.045], [1400, 0.3, 0.03]] as Mode[],
  /** a glass bead / small stone */
  glass: [[5200, 1, 0.06], [7700, 0.6, 0.045], [10400, 0.35, 0.03], [13300, 0.15, 0.02]] as Mode[],
  /** Connect Four disc (polypropylene) and the hollow polystyrene frame */
  c4disc: [[1250, 1, 0.028], [2350, 0.6, 0.022], [3750, 0.35, 0.015], [5400, 0.2, 0.01]] as Mode[],
  c4frame: [[240, 1, 0.09], [510, 0.7, 0.07], [880, 0.45, 0.05], [1350, 0.25, 0.035]] as Mode[],
  /** ship hull plate (inharmonic, long) */
  steel: [[168, 1, 0.9], [412, 0.8, 0.7], [757, 0.6, 0.5], [1186, 0.45, 0.38], [1731, 0.32, 0.28], [2447, 0.2, 0.2], [3310, 0.12, 0.14]] as Mode[],
  /** Quoridor: turned-wood pawn, grooved board, a thin wall slat (free-free beam: 1, 2.76, 5.40, 8.93) */
  pawn: [[1100, 1, 0.028], [2150, 0.55, 0.02], [3350, 0.3, 0.014]] as Mode[],
  qboard: [[230, 1, 0.07], [470, 0.7, 0.055], [810, 0.45, 0.04], [1290, 0.25, 0.03]] as Mode[],
  slat: [[1150, 1, 0.05], [3170, 0.5, 0.03], [6215, 0.25, 0.018], [10270, 0.1, 0.01]] as Mode[],
  /** a soft keyboard key: keycap/plunger and the case */
  key: [[1900, 1, 0.012], [3300, 0.5, 0.009], [5200, 0.25, 0.006]] as Mode[],
  kcase: [[320, 1, 0.03], [620, 0.6, 0.025], [1100, 0.35, 0.02]] as Mode[],
  /** a word-game tile (thick card/wood) */
  wtile: [[1500, 1, 0.02], [2750, 0.5, 0.015], [4300, 0.25, 0.01]] as Mode[],
  /** a wooden flag stick */
  stick: [[420, 1, 0.04], [1150, 0.5, 0.03], [2400, 0.2, 0.02]] as Mode[],
};

// ---------------------------------------------------------------------------------------------
// Building blocks

/** Something dragged across a surface: band-limited friction with stick-slip roughness. */
function slide(tp: Tape, t: number, dur: number, gain: number, centre: number, q = 0.7, rough = 0.7, bright = 7000): void {
  noise(tp, t, dur, gain, swell(0.18, 0.35), [["bp", [centre * 0.85, centre * 1.15], q], ["lp", bright, 0.7]], [90, rough]);
}
/** A card landing flat: the pushed-out air, the paper slap, a little table thump through the cloth. */
function cardLand(tp: Tape, t: number, g: number): void {
  const r = tp.r;
  noise(tp, t, 0.016, g * 0.9, clickEnv, [["bp", between(r, 1400, 2200), 0.5], ["lp", 6500]]);
  noise(tp, t, 0.004, g * 0.5, decay(6), [["hp", 2600]]);
  strike(tp, t, MAT.table, g * 0.18, 0.003, 0.05);
}
/** A card leaving the fingers: it bends and snaps flat (a crisp tick), then a little air while it flies. */
function cardFlick(tp: Tape, t: number, g: number, fly = 0.2): void {
  noise(tp, t, 0.003, g * 0.8, decay(5), [["hp", 3000], ["bp", 4500, 1.2]]);
  if (fly > 0) noise(tp, t + 0.004, fly, g * 0.08, hump(1.5), [["bp", [1800, 900], 0.8]]);
}
/** One card edge released in a riffle. */
function riffleClick(tp: Tape, t: number, g: number): void {
  noise(tp, t, 0.0035, g, decay(5), [["bp", between(tp.r, 2600, 4200), 1.3], ["hp", 1400]]);
}
/** A soil grain / pebble click. */
function grain(tp: Tape, t: number, g: number, lo = 500, hi = 3000): void {
  const r = tp.r, f = lo * Math.pow(hi / lo, r());
  strike(tp, t, [[f, 1, between(r, 0.003, 0.007)], [f * between(r, 1.4, 2.3), 0.5, 0.003]], g * 0.6, 0.0002, 0.1);
}
/** Bounces after a drop: intervals and heights shrink by the restitution e. */
function bounces(t0: number, first: number, e: number, n: number): [number, number][] {
  const out: [number, number][] = [];
  let t = t0, dt = first, a = 1;
  for (let i = 0; i < n; i++) { out.push([t, a]); t += dt; dt *= e; a *= e; }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Recipes. Each entry: the variants and the loudness target (loudest 50 ms RMS, dBFS).

export interface Def { s: Synth[]; loud: number }

// ----- Okey
function tileOnRack(tp: Tape, t: number, g: number): void {
  strike(tp, t, MAT.tile, g, 0.00011, 0.06);
  strike(tp, t, MAT.rack, g * 0.3, 0.0003, 0.05);
  noise(tp, t, 0.0015, g * 0.25, decay(5), [["hp", 3000]]);
  strike(tp, t + between(tp.r, 0.011, 0.018), MAT.tile, g * 0.22, 0.00012, 0.06, 0.7); // rocks into the groove
}
function tileOnFelt(tp: Tape, t: number, g: number): void {
  strike(tp, t, MAT.tile, g * 0.7, 0.0004, 0.06, 0.8);
  strike(tp, t, MAT.table, g * 0.22, 0.0016, 0.05);
  noise(tp, t, 0.012, g * 0.25, clickEnv, [["lp", 1500]]);
}
export const OKEY: Record<string, Def> = {
  "ok.rack": { loud: -17, s: variants(4, 11, (T, r) => { const tp = T(0.15); tileOnRack(tp, 0.002, between(r, 0.8, 1)); return finish(tp); }) },
  "ok.lift": { loud: -24, s: variants(3, 12, (T) => { const tp = T(0.06); strike(tp, 0.001, MAT.tile, 0.5, 0.0003, 0.06, 0.5); strike(tp, 0.001, MAT.rack, 0.3, 0.0005); return finish(tp); }) },
  "ok.nudge": { loud: -20, s: variants(3, 13, (T, r) => { const tp = T(0.2); const d = between(r, 0.05, 0.08); slide(tp, 0, d, 0.25, 2600, 0.8); tileOnRack(tp, d, 0.6); return finish(tp); }) },
  "ok.draw": { loud: -18, s: variants(3, 14, (T, r) => {
    const tp = T(0.55);
    slide(tp, 0.0, 0.06, 0.22, 2800, 0.8); // pulled off the top of the stack
    strike(tp, 0.055, MAT.tile, 0.35, 0.0003, 0.06, 0.6); // its edge leaves the tile below
    tileOnRack(tp, 0.36 + between(r, -0.01, 0.01), 0.95);
    return finish(tp);
  }) },
  "ok.take": { loud: -18, s: variants(3, 15, (T, r) => {
    const tp = T(0.55);
    noise(tp, 0.0, 0.02, 0.15, clickEnv, [["lp", 1400]]); // fingers on the cloth
    strike(tp, 0.01, MAT.tile, 0.2, 0.0006, 0.06, 0.6);
    tileOnRack(tp, 0.36 + between(r, -0.01, 0.01), 0.9);
    return finish(tp);
  }) },
  "ok.discard": { loud: -17, s: variants(4, 16, (T, r) => {
    const tp = T(0.5);
    strike(tp, 0.0, MAT.rack, 0.18, 0.0005); // leaves the rack
    tileOnFelt(tp, 0.33 + between(r, -0.01, 0.01), between(r, 0.85, 1));
    return finish(tp);
  }) },
  "ok.show": { loud: -19, s: variants(2, 17, (T) => { const tp = T(0.3); tileOnFelt(tp, 0.0, 0.5); tileOnFelt(tp, 0.11, 0.8); return finish(tp); }) },
  "ok.finish": { loud: -14, s: variants(2, 18, (T, r) => {
    const tp = T(0.5);
    strike(tp, 0, MAT.tile, 1, 0.00015, 0.06); // slapped down hard
    strike(tp, 0, MAT.table, 0.7, 0.0012, 0.05);
    noise(tp, 0, 0.02, 0.3, clickEnv, [["lp", 2500]]);
    for (let k = 0; k < 5; k++) strike(tp, between(r, 0.015, 0.08), MAT.tile, between(r, 0.05, 0.15), 0.0002, 0.08, 0.5); // racks rattle
    return finish(tp);
  }) },
  "ok.sort": { loud: -19, s: variants(2, 19, (T, r) => {
    const tp = T(0.7);
    let t = 0;
    for (let k = 0; k < 8; k++) { const d = between(r, 0.02, 0.05); slide(tp, t, d, 0.12, 2700, 0.8); tileOnRack(tp, t + d, between(r, 0.3, 0.7)); t += d + between(r, 0.02, 0.05); }
    return finish(tp);
  }) },
  // the karıştırma: 106 tiles swirled face down under both hands
  "ok.shuffle": { loud: -20, s: variants(2, 20, (T, r) => {
    const dur = 1.9, tp = T(dur + 0.1);
    const env = (t: number) => Math.min(1, t / 0.15) * Math.min(1, (dur - t) / 0.45);
    const swirl = (t: number) => 0.55 + 0.45 * Math.sin(TAU * 1.6 * t + 1) * Math.sin(TAU * 0.9 * t);
    noise(tp, 0, dur, 0.1, (x) => env(x * dur) * swirl(x * dur), [["bp", 2300, 0.55], ["lp", 7500]], [60, 0.8]);
    noise(tp, 0, dur, 0.05, (x) => env(x * dur), [["lp", 600]], [8, 0.6]); // palms on the cloth
    let t = 0.02;
    while (t < dur) {
      const e = env(t) * swirl(t);
      if (r() < 0.82) strike(tp, t, MAT.tile.slice(0, 3), force(r, 0.08) * e, between(r, 0.00012, 0.00025), 0.09, 0.6);
      else strike(tp, t, MAT.table.slice(1, 4), force(r) * e * 0.3, 0.001, 0.1);
      t += -Math.log(1 - r()) / (60 + 190 * e);
    }
    return finish(tp);
  }) },
};

// ----- Batak (cards)
export const BATAK: Record<string, Def> = {
  "bt.play": { loud: -18, s: variants(4, 30, (T, r) => { const tp = T(0.45); cardFlick(tp, 0, 0.6, 0.26); cardLand(tp, 0.3 + between(r, -0.015, 0.01), between(r, 0.8, 1)); return finish(tp); }) },
  "bt.land": { loud: -18, s: variants(3, 31, (T, r) => { const tp = T(0.1); cardLand(tp, 0.001, between(r, 0.8, 1)); return finish(tp); }) },
  "bt.lift": { loud: -26, s: variants(3, 32, (T) => { const tp = T(0.07); noise(tp, 0, 0.05, 0.3, hump(1.2), [["bp", 3000, 0.8]], [120, 0.6]); return finish(tp); }) },
  "bt.flip": { loud: -19, s: variants(2, 33, (T) => {
    const tp = T(0.3);
    noise(tp, 0, 0.09, 0.2, hump(1.3), [["bp", [700, 1600], 0.7]]); // the card swings over
    noise(tp, 0.085, 0.004, 0.6, decay(5), [["hp", 2200]]);
    cardLand(tp, 0.09, 0.8);
    return finish(tp);
  }) },
  "bt.deal": { loud: -20, s: variants(2, 34, (T, r) => {
    const tp = T(1.55);
    for (let k = 0; k < 16; k++) {
      const t = k * 0.082 + between(r, -0.01, 0.01);
      noise(tp, t, 0.03, 0.18, hump(1), [["bp", 3200, 0.8]], [150, 0.5]); // off the top of the deck
      cardFlick(tp, t + 0.028, between(r, 0.3, 0.5), 0);
      cardLand(tp, t + between(r, 0.1, 0.16), between(r, 0.35, 0.6));
    }
    return finish(tp);
  }) },
  // riffle (two halves interleaving, each card edge a click), bridge (the cascade back) and squaring up
  "bt.shuffle": { loud: -20, s: variants(2, 35, (T, r) => {
    const tp = T(1.9);
    noise(tp, 0, 0.12, 0.12, hump(1), [["bp", 2000, 0.6]], [80, 0.6]); // bending the halves
    let t = 0.1;
    for (let k = 0; k < 52; k++) {
      const p = k / 51, rate = 45 + 70 * Math.sin(Math.PI * Math.min(1, p * 1.15)); // speeds up, then slows
      riffleClick(tp, t, force(r, 0.35) * (0.6 + 0.4 * Math.sin(Math.PI * p)));
      t += (1 / rate) * between(r, 0.7, 1.3);
    }
    noise(tp, 0.1, t - 0.1, 0.05, swell(0.1, 0.2), [["bp", 3000, 0.7]], [50, 0.6]);
    t += 0.08;
    const b0 = t; // bridge: a fast smooth purr
    for (let k = 0; k < 52; k++) { riffleClick(tp, t, force(r, 0.2) * 0.45 * (1 - 0.5 * (k / 51))); t += (1 / 160) * between(r, 0.6, 1.4); }
    noise(tp, b0, t - b0, 0.12, swell(0.15, 0.5), [["bp", 2400, 0.6], ["lp", 6000]], [120, 0.4]);
    for (const dt of [0.14, 0.3]) { strike(tp, t + dt, MAT.table, 0.35, 0.002, 0.05); noise(tp, t + dt, 0.01, 0.35, clickEnv, [["bp", 1700, 0.6]]); }
    return finish(tp);
  }) },
  // the four cards of a trick swept across the cloth and squared
  "bt.sweep": { loud: -20, s: variants(3, 36, (T, r) => {
    const tp = T(0.55);
    noise(tp, 0, 0.3, 0.25, swell(0.2, 0.4), [["bp", [2600, 1800], 0.6], ["lp", 5000]], [70, 0.7]);
    for (let k = 0; k < 3; k++) noise(tp, between(r, 0.05, 0.25), 0.003, 0.35, decay(5), [["hp", 2500]]);
    cardLand(tp, 0.33, 0.5);
    return finish(tp);
  }) },
};

// ----- Tavla
function checkerDown(tp: Tape, t: number, g: number, stacked: boolean): void {
  strike(tp, t, MAT.checker, g, 0.00013, 0.05);
  strike(tp, t, MAT.tbox, g * 0.5, 0.0003, 0.04);
  if (stacked) strike(tp, t + 0.0015, MAT.checker, g * 0.5, 0.0002, 0.05, 0.8, 1.08);
  strike(tp, t + between(tp.r, 0.008, 0.014), MAT.checker, g * 0.15, 0.0003, 0.05, 0.6);
}
/** Dice: shaken in the hand, thrown, each die bouncing (restitution ~0.55) and tumbling on its edges. */
function diceThrow(tp: Tape, r: Rng, strength: number): void {
  // in the closed hand: two strokes of dice clicking against each other and the palm (muffled)
  for (let s = 0; s < 2; s++) {
    const t0 = s * 0.1;
    noise(tp, t0, 0.07, 0.05, hump(1), [["lp", 900]]);
    for (let k = 0; k < 5; k++) strike(tp, t0 + between(r, 0, 0.06), MAT.die, force(r) * 0.25, 0.0004, 0.08, 0.6);
  }
  const land = 0.24;
  for (let die = 0; die < 2; die++) {
    const t0 = land + die * between(r, 0.012, 0.045);
    const e = between(r, 0.5, 0.6);
    for (const [t, a] of bounces(t0, between(r, 0.07, 0.1), e, 6)) {
      const g = a * strength * between(r, 0.8, 1);
      strike(tp, t, MAT.die, g, 0.0001, 0.06);
      strike(tp, t, MAT.tbox, g * 0.35, 0.0003, 0.05);
      // tumbling: edges catching between bounces
      if (a > 0.2) for (let k = 0; k < 2; k++) strike(tp, t + between(r, 0.012, 0.04), MAT.die, g * 0.25, 0.0002, 0.08, 0.6);
    }
    // rolling to a stop: quick edge ticks
    let t = t0 + 0.32;
    for (let k = 0; k < 4; k++) { strike(tp, t, MAT.die, strength * 0.1 * (1 - k / 5), 0.00025, 0.1, 0.6); strike(tp, t, MAT.tbox, strength * 0.05, 0.0004); t += 0.03 + k * 0.012; }
  }
  if (r() < 0.6) strike(tp, land + between(r, 0.05, 0.15), MAT.die, strength * 0.45, 0.00015, 0.05, 0.8, 1.05); // die against die
  if (r() < 0.4) { const t = land + between(r, 0.1, 0.2); strike(tp, t, MAT.tbox, strength * 0.7, 0.0003); strike(tp, t, MAT.die, strength * 0.5, 0.0002); } // the side rail
}
export const TAVLA: Record<string, Def> = {
  "tv.move": { loud: -16, s: variants(4, 40, (T, r, i) => { const tp = T(0.32); const d = between(r, 0.05, 0.08); slide(tp, 0, d, 0.15, 1900, 0.8, 0.8, 5000); checkerDown(tp, d, between(r, 0.85, 1), i % 2 === 1); return finish(tp); }) },
  "tv.hit": { loud: -15, s: variants(3, 41, (T, r) => {
    const tp = T(0.75);
    checkerDown(tp, 0.04, 1, false);
    strike(tp, 0.16, MAT.checker, 0.5, 0.0002, 0.05, 0.8, 1.05); // picks up the hit checker against another
    for (const [t, a] of bounces(0.34, 0.05, 0.5, 4)) { strike(tp, t, MAT.checker, 0.65 * a, 0.0003, 0.05); strike(tp, t, MAT.tbox, 0.5 * a, 0.0004); } // onto the bar
    void r;
    return finish(tp);
  }) },
  "tv.off": { loud: -17, s: variants(3, 42, (T, r) => {
    const tp = T(0.3);
    strike(tp, 0, MAT.checker, 0.8, 0.00015, 0.05);
    strike(tp, 0, MAT.tbox, 0.55, 0.0004, 0.05, 1.2, 0.8); // into the tray: deeper, hollow
    if (r() < 0.7) strike(tp, 0.002, MAT.checker, 0.4, 0.0002, 0.05, 0.8, 1.06);
    return finish(tp);
  }) },
  "tv.dice": { loud: -15, s: variants(4, 43, (T, r) => { const tp = T(1.0); diceThrow(tp, r, between(r, 0.85, 1)); return finish(tp); }) },
  "tv.close": { loud: -15, s: variants(1, 44, (T, r) => {
    const tp = T(1.0);
    noise(tp, 0, 0.26, 0.08, (x) => x * x, [["lp", [500, 1400]]]); // the lid swinging over
    strike(tp, 0.26, MAT.tbox, 1.6, 0.0015, 0.03, 1.3, 0.85); // the halves meet
    noise(tp, 0.26, 0.03, 0.4, clickEnv, [["lp", 1800]]);
    for (let k = 0; k < 24; k++) { const t = 0.27 + Math.pow(r(), 1.6) * 0.42; strike(tp, t, MAT.checker, force(r) * 0.3 * (1 - (t - 0.27) / 0.5), 0.0003, 0.08, 0.6); }
    strike(tp, 0.78, [[2600, 1, 0.03], [5200, 0.5, 0.02]], 0.35, 0.0001); // the latch
    return finish(tp);
  }) },
};

// ----- Chess
/** Piece set down: felt base → long contact → dull "thock"; heavier pieces ring lower and longer. */
function pieceDown(tp: Tape, t: number, g: number, weight: number): void {
  const fs = 1.15 - 0.12 * weight;
  strike(tp, t, MAT.piece, g, 0.0007 + 0.0002 * weight, 0.05, 1, fs);
  strike(tp, t, MAT.cboard, g * (0.6 + 0.15 * weight), 0.001, 0.04);
  noise(tp, t, 0.01, g * 0.12, clickEnv, [["lp", 1800]]); // felt
}
const chessSet = (w: number, seed: number, slid: boolean): Def => ({
  loud: -17,
  s: variants(3, seed, (T, r) => {
    const tp = T(slid ? 0.42 : 0.22);
    let t = 0.001;
    if (slid) { noise(tp, 0, 0.2, 0.06, swell(0.2, 0.4), [["bp", 800, 0.6], ["lp", 2200]], [40, 0.5]); t = 0.2; }
    pieceDown(tp, t, between(r, 0.85, 1), w);
    return finish(tp);
  }),
});
export const CHESS: Record<string, Def> = {
  "ch.setL": chessSet(0, 50, false), "ch.setM": chessSet(1, 51, false), "ch.setH": chessSet(2, 52, false),
  "ch.slideL": chessSet(0, 53, true), "ch.slideM": chessSet(1, 54, true), "ch.slideH": chessSet(2, 55, true),
  "ch.capture": { loud: -16, s: variants(3, 56, (T, r) => {
    const tp = T(0.7);
    strike(tp, 0, MAT.piece, 0.55, 0.00025, 0.05, 0.8, 1.1); // the two pieces knock (bare wood)
    strike(tp, 0.012, MAT.piece, 0.3, 0.00025, 0.05, 0.8, 0.95);
    pieceDown(tp, 0.17 + between(r, -0.01, 0.01), 1, 1);
    pieceDown(tp, 0.42, 0.3, 0.5); // the taken piece set aside
    return finish(tp);
  }) },
  "ch.castle": { loud: -17, s: variants(2, 57, (T) => { const tp = T(0.6); pieceDown(tp, 0.2, 1, 2); pieceDown(tp, 0.36, 0.8, 1); return finish(tp); }) },
  "ch.promo": { loud: -17, s: variants(2, 58, (T) => { const tp = T(0.6); strike(tp, 0.0, MAT.piece, 0.3, 0.0004, 0.05, 0.6, 1.15); pieceDown(tp, 0.22, 1, 2); return finish(tp); }) },
};

// ----- Dama
function discDown(tp: Tape, t: number, g: number): void {
  strike(tp, t, MAT.disc, g, 0.0002, 0.05);
  strike(tp, t, MAT.cboard, g * 0.55, 0.0005, 0.04);
  strike(tp, t + between(tp.r, 0.006, 0.012), MAT.disc, g * 0.12, 0.0003, 0.05, 0.6);
}
export const DAMA: Record<string, Def> = {
  "dm.move": { loud: -17, s: variants(4, 60, (T, r) => { const tp = T(0.28); const d = between(r, 0.04, 0.07); slide(tp, 0, d, 0.1, 1700, 0.8, 0.7, 4500); discDown(tp, d, between(r, 0.85, 1)); return finish(tp); }) },
  "dm.hop": { loud: -16, s: variants(3, 61, (T, r) => {
    const tp = T(0.8);
    discDown(tp, 0.0, 1);
    strike(tp, 0.12, MAT.disc, 0.45, 0.0002, 0.05, 0.8, 1.05); // the taken disc picked up against another
    // tossed on the table: lands and wobbles like a coin, faster and faster, then stops
    strike(tp, 0.28, MAT.disc, 0.5, 0.0004, 0.05); strike(tp, 0.28, MAT.table, 0.35, 0.0008);
    let t = 0.33, dt = 0.05;
    for (let k = 0; k < 9; k++) { strike(tp, t, MAT.disc, 0.18 * (1 - k / 11), 0.0004, 0.06, 0.6); strike(tp, t, MAT.table, 0.08, 0.001); t += dt; dt *= 0.78; }
    void r;
    return finish(tp);
  }) },
  "dm.crown": { loud: -18, s: variants(2, 62, (T) => { const tp = T(0.25); strike(tp, 0, MAT.disc, 0.8, 0.0002, 0.05, 1, 1.04); strike(tp, 0.002, MAT.disc, 0.5, 0.0002, 0.05, 0.8, 0.98); return finish(tp); }) },
};

// ----- Mangala
function beadDrop(tp: Tape, t: number, g: number, under: number, store: boolean): void {
  const r = tp.r;
  const wood = store ? MAT.store : MAT.pit;
  if (under === 0) { // glass on bare wood: a woody tok with the bead ringing, one or two little bounces
    strike(tp, t, wood, g, 0.00025, 0.05);
    strike(tp, t, MAT.glass, g * 0.5, 0.00012, 0.05, 0.7);
    for (const [bt, a] of bounces(t + 0.03, 0.022, 0.5, 3).slice(1)) { strike(tp, bt, MAT.glass, g * 0.35 * a, 0.0001, 0.05, 0.5); strike(tp, bt, wood, g * 0.3 * a, 0.0003); }
  } else { // onto other beads: a glassy clink and the pile settling
    const w = Math.min(1, under / 6);
    strike(tp, t, MAT.glass, g * (0.8 + 0.2 * w), 0.0001, 0.06);
    strike(tp, t, wood, g * 0.45 * (1 - 0.5 * w), 0.0005, 0.05);
    const settle = 1 + Math.min(4, Math.round(under / 2));
    for (let k = 0; k < settle; k++) strike(tp, t + between(r, 0.006, 0.05), MAT.glass, g * between(r, 0.08, 0.25), 0.0001, 0.08, 0.5, between(r, 0.9, 1.15));
  }
}
const mgDrop = (under: number, store: boolean, seed: number): Def => ({ loud: -18, s: variants(4, seed, (T, r) => { const tp = T(0.16); beadDrop(tp, 0.001, between(r, 0.8, 1), under, store); return finish(tp); }) });
const mgPick = (n: number, seed: number): Def => ({
  loud: -21,
  s: variants(3, seed, (T, r) => {
    const tp = T(0.35), d = 0.1 + Math.min(0.18, n * 0.018);
    noise(tp, 0, d, 0.08, hump(1), [["bp", 1500, 0.6]], [60, 0.6]); // fingers scooping in the pit
    for (let k = 0; k < 2 + n * 2; k++) strike(tp, between(r, 0.01, d), MAT.glass, force(r) * 0.45, 0.00015, 0.1, 0.5, between(r, 0.9, 1.15));
    strike(tp, 0.005, MAT.pit, 0.2, 0.0008);
    return finish(tp);
  }),
});
const mgPour = (n: number, seed: number): Def => ({
  loud: -19,
  s: variants(2, seed, (T, r) => {
    const d = Math.min(0.45, 0.08 + n * 0.03), tp = T(d + 0.25);
    for (let k = 0; k < n; k++) beadDrop(tp, 0.02 + Math.pow(r(), 1.3) * d, force(r, 0.4) * 0.7, k === 0 ? 0 : 1 + k, true);
    return finish(tp);
  }),
});
export const MANGALA: Record<string, Def> = {
  "mg.drop0": mgDrop(0, false, 70), "mg.drop1": mgDrop(2, false, 71), "mg.drop2": mgDrop(6, false, 72),
  "mg.store0": mgDrop(0, true, 73), "mg.store1": mgDrop(3, true, 74), "mg.store2": mgDrop(10, true, 75),
  "mg.pick1": mgPick(1, 76), "mg.pick2": mgPick(3, 77), "mg.pick3": mgPick(7, 78), "mg.pick4": mgPick(13, 79),
  "mg.pour1": mgPour(3, 80), "mg.pour2": mgPour(7, 81), "mg.pour3": mgPour(14, 82),
};

// ----- Connect Four
/** A disc dropped into column row r (0 = top): it zips in, rattles down the slot, lands at .18 + .06(r+1) s. */
const c4Drop = (row: number, seed: number): Def => ({
  loud: -16,
  s: variants(3, seed, (T, r) => {
    const land = 0.18 + 0.06 * (row + 1), tp = T(land + 0.25);
    slide(tp, 0, 0.05, 0.2, 2300, 0.9, 0.9); // enters the slot
    strike(tp, 0.03, MAT.c4disc, 0.2, 0.0003, 0.06, 0.6);
    for (let k = 0; k < 2 + row; k++) strike(tp, between(r, 0.06, land - 0.02), MAT.c4disc, force(r) * 0.12, 0.0002, 0.08, 0.5); // brushing the walls
    const v = Math.sqrt((row + 1) / 6); // impact speed from the fall height
    const bottom = row === 5;
    strike(tp, land, MAT.c4disc, 0.9 * v, bottom ? 0.0003 : 0.0002, 0.05, 1, bottom ? 0.95 : 1.06);
    strike(tp, land, MAT.c4frame, (bottom ? 1 : 0.65) * v, 0.0004, 0.05);
    for (const [t, a] of bounces(land + 0.025, 0.015, 0.45, 3).slice(0, 2)) strike(tp, t, MAT.c4disc, 0.25 * a * v, 0.0002, 0.06, 0.7);
    return finish(tp);
  }),
});
const c4Release = (n: number, seed: number): Def => ({
  loud: -17,
  s: variants(2, seed, (T, r) => {
    const tp = T(1.3);
    slide(tp, 0, 0.14, 0.3, 1500, 0.8, 0.9); // the bottom bar pulled out
    strike(tp, 0.14, MAT.c4frame, 0.6, 0.0004);
    for (let k = 0; k < n; k++) { // the discs fall out onto the table and clatter
      const t = 0.16 + Math.pow(r(), 1.5) * 0.45, g = force(r, 0.3);
      strike(tp, t, MAT.c4disc, g * 0.6, 0.0003, 0.08);
      strike(tp, t, MAT.table, g * 0.3, 0.0008, 0.06);
      if (r() < 0.4) strike(tp, t + between(r, 0.01, 0.04), MAT.c4disc, g * 0.3, 0.0002, 0.08, 0.7, 1.05);
    }
    let t = 0.7, dt = 0.055; // the last one spinning down
    for (let k = 0; k < 10; k++) { strike(tp, t, MAT.c4disc, 0.2 * (1 - k / 12), 0.0004, 0.06, 0.6); t += dt; dt *= 0.8; }
    return finish(tp);
  }),
});
export const CONNECT4: Record<string, Def> = {
  ...Object.fromEntries([0, 1, 2, 3, 4, 5].map((r) => [`c4.drop${r}`, c4Drop(r, 90 + r)])),
  "c4.releaseS": c4Release(8, 97), "c4.releaseL": c4Release(24, 98),
};

// ----- Amiral (Battleship)
/** An incoming shell: a falling, slightly breathy whistle that ends at the impact. */
function shellWhistle(tp: Tape, t: number, dur: number): void {
  const f = (x: number) => 1650 - 900 * x * x;
  tone(tp, t, dur, f, (x) => 0.05 * x * x * (x > 0.97 ? (1 - x) / 0.03 : 1), [1, 0.08]);
  noise(tp, t, dur, 0.02, (x) => x * x * (x > 0.97 ? (1 - x) / 0.03 : 1), [["bp", [1600, 800], 5]]);
}
function explosion(tp: Tape, t: number, g: number, len = 0.9): void {
  noise(tp, t, 0.004, g * 1.4, decay(3), [["hp", 800]]); // the crack
  noise(tp, t, len, g * 0.9, (x) => Math.min(1, x * len / 0.006) * Math.exp(-x * 5), [["lp", [1400, 250], 0.7]]);
  tone(tp, t, 0.5, (x) => 75 - 35 * x, (x) => g * 0.35 * Math.min(1, x * 100) * Math.exp(-x * 6));
}
function splash(tp: Tape, t: number, g: number): void {
  const r = tp.r;
  noise(tp, t, 0.5, g, (x) => Math.min(1, x * 80) * Math.exp(-x * 5), [["lp", [7000, 1200], 0.6], ["hp", 180]]);
  tone(tp, t, 0.14, (x) => 80 - 30 * x, (x) => g * 0.25 * Math.exp(-x * 5));
  for (let k = 0; k < 60; k++) { // the plume falling back: droplets (small rising "plip"s)
    const dt = 0.12 + Math.pow(r(), 0.8) * 0.9, f0 = between(r, 900, 3200), a = g * between(r, 0.02, 0.09) * (1 - (dt - 0.1) / 1.1);
    tone(tp, t + dt, 0.012, (x) => f0 * (1 + 0.6 * x), (x) => a * Math.exp(-x * 5));
  }
  noise(tp, t + 0.1, 1.0, g * 0.12, (x) => Math.exp(-x * 3), [["bp", 3500, 0.5]], [40, 0.9]);
}
export const AMIRAL: Record<string, Def> = {
  "am.fire": { loud: -16, s: variants(2, 100, (T) => {
    const tp = T(1.3); // a naval gun some way off, and its echo off the water
    noise(tp, 0, 0.9, 1, (x) => Math.min(1, x * 300) * Math.exp(-x * 6), [["lp", [700, 160], 0.7]]);
    tone(tp, 0, 0.3, (x) => 58 - 18 * x, (x) => 0.4 * Math.min(1, x * 60) * Math.exp(-x * 5));
    noise(tp, 0.38, 0.8, 0.25, (x) => Math.min(1, x * 40) * Math.exp(-x * 5), [["lp", 350, 0.7]]);
    return finish(tp, 0.05, 30);
  }) },
  "am.miss": { loud: -17, s: variants(3, 101, (T) => { const tp = T(1.75); shellWhistle(tp, 0.12, 0.5); splash(tp, 0.62, 1); return finish(tp, 0.05, 30); }) },
  "am.hit": { loud: -15, s: variants(3, 102, (T, r) => {
    const tp = T(1.9);
    shellWhistle(tp, 0.12, 0.5);
    explosion(tp, 0.62, 1);
    strike(tp, 0.625, MAT.steel, 0.5, 0.0004, 0.04); // the hull plate rings
    for (let k = 0; k < 14; k++) strike(tp, 0.75 + Math.pow(r(), 0.7) * 1.0, MAT.steel.slice(3), between(r, 0.02, 0.08), 0.0002, 0.2, 0.15, between(r, 1.5, 3)); // debris pinging down
    return finish(tp, 0.05, 30);
  }) },
  "am.sunk": { loud: -15, s: variants(2, 103, (T, r) => {
    const tp = T(3.6);
    shellWhistle(tp, 0.12, 0.5);
    explosion(tp, 0.62, 1, 1.2);
    strike(tp, 0.625, MAT.steel, 0.5, 0.0004, 0.04);
    // the hull groans: a low stressed tone through the hull's resonances, with stick-slip creaks
    const g0 = 1.0, gl = 2.4;
    const x0 = new Tape(tp.sr, gl, r);
    tone(x0, 0, gl, (x) => 46 - 10 * x + 3 * Math.sin(TAU * 1.3 * x), (x) => 0.5 * hump(0.7)(x) * (0.7 + 0.3 * Math.sin(TAU * 3.1 * x)), [1, 0.7, 0.5, 0.35, 0.25, 0.18, 0.12, 0.08]);
    filt(x0.d, [["bp", 210, 2.5]], tp.sr);
    for (let c = 0; c < 3; c++) { // creaks: rapid impulse trains exciting the plate
      const ct = between(r, 0.2, 1.8), rate = between(r, 35, 70), len = between(r, 0.15, 0.35);
      for (let t = 0; t < len; t += 1 / rate) strike(x0, ct + t, MAT.steel.slice(1, 5), 0.05 * hump(1)(t / len), 0.0003, 0.02, 0.15, between(r, 0.98, 1.02));
    }
    for (let i = 0; i < x0.d.length && i + Math.round(g0 * tp.sr) < tp.d.length; i++) tp.d[i + Math.round(g0 * tp.sr)] += x0.d[i];
    noise(tp, 1.2, 2.2, 0.12, hump(0.8), [["lp", 700]], [6, 0.7]); // water rushing in
    for (let k = 0; k < 18; k++) { const bt = 1.4 + r() * 2, f0 = between(r, 120, 380); tone(tp, bt, 0.05, (x) => f0 * (1 + 0.8 * x), (x) => 0.08 * Math.exp(-x * 4)); } // big bubbles
    return finish(tp, 0.05, 30);
  }) },
};

// ----- Kelime
function keyTap(tp: Tape, t: number, g: number, big: boolean): void {
  strike(tp, t, MAT.key, g * 0.6, 0.0004, 0.08, 1, big ? 0.85 : 1);
  strike(tp, t, MAT.kcase, g, 0.0008, 0.06, 1, big ? 0.9 : 1);
  if (big) strike(tp, t + 0.003, MAT.key, g * 0.3, 0.0003, 0.1, 0.8, 1.3); // the stabiliser wire
  strike(tp, t + between(tp.r, 0.06, 0.09), MAT.key, g * 0.22, 0.0003, 0.08, 0.8, 1.15); // release
}
function tileFlip(tp: Tape, t: number, g: number): void {
  noise(tp, t, 0.07, g * 0.12, hump(1.4), [["bp", [1100, 2100], 0.8]]);
  strike(tp, t + 0.065, MAT.wtile, g, 0.0006, 0.06);
  strike(tp, t + 0.065, MAT.table, g * 0.25, 0.0012);
}
export const KELIME: Record<string, Def> = {
  "kl.key": { loud: -21, s: variants(5, 110, (T, r) => { const tp = T(0.13); keyTap(tp, 0.001, between(r, 0.8, 1), false); return finish(tp); }) },
  "kl.keyBig": { loud: -20, s: variants(2, 111, (T) => { const tp = T(0.14); keyTap(tp, 0.001, 1, true); return finish(tp); }) },
  "kl.flip": { loud: -19, s: variants(5, 112, (T, r) => { const tp = T(0.2); tileFlip(tp, 0, between(r, 0.8, 1)); return finish(tp); }) },
  "kl.shake": { loud: -20, s: variants(2, 113, (T, r) => {
    const tp = T(0.32);
    for (let k = 0; k < 10; k++) { const t = k * 0.026 + between(r, 0, 0.008); strike(tp, t, MAT.wtile, force(r) * 0.5, 0.0004, 0.1, 0.7); strike(tp, t, MAT.table, 0.1, 0.001); }
    return finish(tp);
  }) },
};

// ----- Sudoku (pencil and paper)
/** Graphite on paper: hiss with the paper's grain, following the stroke's speed. */
function pencil(tp: Tape, t: number, dur: number, g: number): void {
  noise(tp, t, dur, g, hump(0.6), [["hp", 1400, 0.7], ["bp", between(tp.r, 2600, 3400), 0.5], ["lp", 9000, 0.7]], [450, 0.9]);
  noise(tp, t, dur, g * 0.25, hump(0.8), [["bp", 900, 0.8]], [200, 0.7]); // the sheet and the table under it
}
const STROKES: Record<number, number[]> = { 1: [0.09], 2: [0.17], 3: [0.19], 4: [0.1, 0.08], 5: [0.07, 0.15], 6: [0.18], 7: [0.13], 8: [0.24], 9: [0.19] };
export const SUDOKU: Record<string, Def> = {
  ...Object.fromEntries(Object.entries(STROKES).map(([d, st]) => [`sd.d${d}`, {
    loud: -22,
    s: variants(2, 120 + +d, (T, r) => {
      const tp = T(0.5);
      let t = 0.002;
      for (const len of st) {
        noise(tp, t, 0.0015, 0.5, decay(4), [["hp", 2500]]); // the point lands
        strike(tp, t, MAT.table, 0.05, 0.002);
        pencil(tp, t + 0.003, len * between(r, 0.9, 1.1), between(r, 0.18, 0.24));
        t += len + between(r, 0.04, 0.07);
      }
      return finish(tp, 0.1);
    }),
  } as Def])),
  "sd.note": { loud: -26, s: variants(4, 130, (T, r) => { const tp = T(0.12); noise(tp, 0.001, 0.001, 0.4, decay(4), [["hp", 3000]]); pencil(tp, 0.003, between(r, 0.035, 0.055), 0.2); return finish(tp, 0.1); }) },
  // a rubber eraser: three quick back-and-forth rubs, lower and squeakier than graphite
  "sd.erase": { loud: -23, s: variants(2, 131, (T, r) => {
    const tp = T(0.42);
    const f = between(r, 7, 9);
    noise(tp, 0, 0.34, 0.25, (x) => Math.pow(Math.abs(Math.sin(Math.PI * f * 0.34 * x)), 0.7) * swell(0.05, 0.2)(x), [["bp", 1100, 0.9], ["peak", 2300, 3, 6]], [120, 0.8]);
    return finish(tp, 0.1);
  }) },
};

// ----- Mines (trowel, soil, a flag, a mine)
function crunch(tp: Tape, t: number, dur: number, g: number, density: number): void {
  const r = tp.r;
  noise(tp, t, dur, g * 0.3, (x) => Math.min(1, x * 20) * Math.exp(-x * 4), [["bp", 700, 0.6], ["lp", 2500]], [80, 0.9]);
  let k = t;
  while (k < t + dur) { const x = (k - t) / dur; grain(tp, k, g * force(r) * Math.exp(-x * 3)); k += -Math.log(1 - r()) / density; }
  tone(tp, t, 0.06, (x) => 110 - 40 * x, (x) => g * 0.15 * Math.exp(-x * 5));
}
export const MINES: Record<string, Def> = {
  "mn.dig": { loud: -20, s: variants(4, 140, (T, r) => { const tp = T(0.32); crunch(tp, 0.001, 0.12, between(r, 0.8, 1), 600); for (let k = 0; k < 10; k++) grain(tp, 0.12 + r() * 0.15, 0.15 * force(r), 1200, 4000); return finish(tp); }) },
  "mn.digBig": { loud: -19, s: variants(2, 141, (T, r) => {
    const tp = T(0.75);
    crunch(tp, 0.001, 0.14, 1, 700);
    let t = 0.08; // the ripple: soil shifting outward
    while (t < 0.55) { grain(tp, t, 0.4 * force(r) * (1 - t / 0.6), 600, 3500); t += -Math.log(1 - r()) / 260; }
    noise(tp, 0.05, 0.5, 0.08, swell(0.1, 0.5), [["bp", 1500, 0.6], ["lp", 3500]], [60, 0.9]);
    return finish(tp);
  }) },
  "mn.flag": { loud: -20, s: variants(3, 142, (T, r) => {
    const tp = T(0.4);
    crunch(tp, 0.001, 0.06, 0.6, 500); // the stick goes into the ground
    strike(tp, 0.001, MAT.stick, 0.6, 0.0006, 0.06);
    const fl = between(r, 14, 18);
    noise(tp, 0.05, 0.22, 0.2, (x) => hump(1)(x) * (0.55 + 0.45 * Math.sin(TAU * fl * 0.22 * x)), [["bp", 1700, 0.7], ["lp", 4500]], [25, 0.5]); // cloth flutter
    return finish(tp);
  }) },
  "mn.unflag": { loud: -22, s: variants(2, 143, (T) => { const tp = T(0.3); noise(tp, 0, 0.08, 0.3, swell(0.5, 0.3), [["bp", 900, 0.8], ["lp", 2500]], [60, 0.9]); strike(tp, 0.07, MAT.stick, 0.3, 0.0008); noise(tp, 0.08, 0.15, 0.12, hump(1), [["bp", 1700, 0.7]], [30, 0.6]); return finish(tp); }) },
  "mn.boom": { loud: -13, s: variants(2, 144, (T, r) => {
    const tp = T(2.0);
    explosion(tp, 0.001, 1, 1.1);
    for (let k = 0; k < 90; k++) { const t = 0.25 + Math.pow(r(), 0.7) * 1.4; grain(tp, t, 0.25 * force(r) * (1 - (t - 0.2) / 1.6), 500, 4000); } // soil raining down
    for (let k = 0; k < 8; k++) strike(tp, 0.35 + r() * 1.0, MAT.checker, between(r, 0.05, 0.15), 0.0003, 0.2, 0.5, between(r, 0.5, 1.2)); // stones
    return finish(tp, 0.08, 30);
  }) },
};

// ----- Barikat (Quoridor)
export const BARIKAT: Record<string, Def> = {
  "bk.pawn": { loud: -17, s: variants(4, 150, (T, r) => {
    const tp = T(0.22), g = between(r, 0.85, 1);
    strike(tp, 0.001, MAT.pawn, g, 0.00022, 0.05);
    strike(tp, 0.001, MAT.qboard, g * 0.55, 0.0005, 0.05);
    strike(tp, 0.012, MAT.pawn, g * 0.15, 0.0003, 0.05, 0.6);
    return finish(tp);
  }) },
  "bk.wall": { loud: -16, s: variants(3, 151, (T, r) => {
    const tp = T(0.35);
    slide(tp, 0, 0.07, 0.2, 2000, 0.8, 0.8, 6000); // into the groove
    strike(tp, 0.07, MAT.slat, 1, 0.0003, 0.05);
    strike(tp, 0.07, MAT.qboard, 0.8, 0.0005, 0.05);
    strike(tp, 0.07 + between(r, 0.01, 0.02), MAT.slat, 0.25, 0.0003, 0.06, 0.7); // settles
    return finish(tp);
  }) },
  "bk.touch": { loud: -27, s: variants(3, 152, (T) => { const tp = T(0.08); strike(tp, 0.001, MAT.slat, 0.5, 0.0005, 0.08, 0.5); return finish(tp); }) },
  "bk.turn": { loud: -24, s: variants(2, 153, (T) => { const tp = T(0.12); strike(tp, 0.001, MAT.slat, 0.5, 0.0004, 0.06, 0.5); strike(tp, 0.04, MAT.slat, 0.35, 0.0004, 0.06, 0.5, 1.03); return finish(tp); }) },
};

/** Every recipe, for tests and warming. */
export const TABLE_FX: Record<string, Record<string, Def>> = { OKEY, BATAK, TAVLA, CHESS, DAMA, MANGALA, CONNECT4, AMIRAL, KELIME, SUDOKU, MINES, BARIKAT };

// ---------------------------------------------------------------------------------------------
// Playback

export interface TableOpts {
  /** −1..1 stereo position (use panOf for an element on screen) */
  pan?: number;
  /** seconds from now */
  when?: number;
  /** minimum ms between plays of this sound */
  gap?: number;
  /** ± playback-rate variation (pitch and size of the object) */
  vary?: number;
  rate?: number;
}

/**
 * Registers a set of recipes on the shared kit (lazily, on first use) and plays them with a little
 * variation and a short send to the kit's room (the café is already baked into each render).
 */
export function makeBank(kit: SoundKit, on: () => boolean, defs: Record<string, Def>) {
  let defined = false, warmed = false;
  const define = () => { if (defined) return; defined = true; for (const [n, d] of Object.entries(defs)) kit.define(n, d.s, { loud: d.loud }); };
  const warm = () => {
    if (warmed || !on() || !kit.ctx) return;
    define();
    warmed = true;
    kit.warmIdle(Object.keys(defs));
  };
  return {
    warm,
    play(name: string, vol: number, o: TableOpts = {}): boolean {
      if (!on()) return false;
      define();
      const ok = kit.play(name, {
        vol, pan: Math.max(-1, Math.min(1, o.pan ?? (Math.random() - 0.5) * 0.12)), when: o.when,
        rate: (o.rate ?? 1) * (1 + (Math.random() * 2 - 1) * (o.vary ?? 0.025)), send: 0.15,
      }, o.gap ?? 40);
      warm();
      return ok;
    },
  };
}

/** Stereo position of something on screen (kept narrow: a table in front of you, not a stadium). */
export function panOf(el?: Element | null, width = 0.6): number {
  if (!el || typeof window === "undefined") return 0;
  const b = el.getBoundingClientRect();
  if (!b.width && !b.height) return 0;
  const w = window.innerWidth || 1;
  return Math.max(-1, Math.min(1, ((b.left + b.width / 2) / w) * 2 - 1)) * width;
}

/** Stereo position of a seat around the table (0 me, 1 right, 2 across, 3 left). */
export const seatPan = (rel: number): number => [0, 0.45, 0, -0.45][((rel % 4) + 4) % 4];
