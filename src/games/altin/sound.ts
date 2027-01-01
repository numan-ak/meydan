// Gold Rush foley, synthesised on Meydan's shared kit.
//
//  dig      a steel pick into brick: the pick's bright ring (≈2.4/3.9/5.6 kHz, short), the brick cracking,
//           a chunk's thud and chips falling; when the hole opens, a little rubble settles.
//  steps    boots on a stone floor: heel thud (≈140 Hz) + leather scuff (1–3 kHz), four variants,
//           alternating feet slightly louder/softer.
//  ladder   a wooden rung taking the weight: short wood modes (≈620/1450/2600 Hz) + a hand's pat.
//  bar      hand over hand on a rope: fibre creak (a short friction squeal, band-limited) + a soft grip pat.
//  land     dropping onto the floor after a fall: a heavier thud and a puff of grit.
//  gold     nuggets and coins clinking into a pouch: small gold/brass discs (modes 1 : 2.3 : 3.9 at
//           3–4.5 kHz, long ring) a few ms apart, then the pouch's leather thump.
//  gem      a crystal tapped: a high glassy ring (≈5 kHz, long) with a softer octave.
//  guards   falling into a hole: a body thud and a short grunt (one voice through /ʌ/ formants);
//           crushed by the refilling brick: a crunch and a muffled groan; respawn: a landing thump.
//  refill   the brick growing back: a grinding stone scrape (~0.7 s, band 300–1500 Hz, rough AM),
//           closing with a solid stone thunk.
//  exit     the exit ladder dropping into place: a quick clatter of rungs settling.
import { soundLab, soundOn } from "../../core/sfx";
import {
  add, between, bounces, burst, contact, crowd, crumble, dcBlock, debris, edges, filt, impact, layer, norm, pink, resonate, rng, zeros,
  type Mono,
} from "../../core/foley";

const kit = soundLab.kit;

const dig = (seed: number) => (sr: number): Mono => {
  const r = rng(seed);
  const pick = norm(impact(sr, 0.00015, [[2400, 0.08, 1], [3900, 0.06, 0.8], [5600, 0.04, 0.5], [1300, 0.05, 0.3]], 0.14, r, 0.04), 1);
  return edges(layer(sr, [[pick, 0, 0.6], [crumble(sr, seed + 5, 0.6), 0.002, 0.9]]), sr);
};
const settle = (seed: number) => (sr: number): Mono => {
  const r = rng(seed), sec = 0.4;
  return edges(norm(debris(sr, r, sec, 30, (u) => Math.pow(u, 1.6) * (sec - 0.05), 500, 2600, 3, 0.006, (t) => Math.exp(-t / 0.15)), 1), sr);
};
const step = (seed: number) => (sr: number): Mono => {
  const r = rng(seed);
  const heel = norm(resonate(contact(sr, 0.0025), sr, [[between(r, 125, 160), 0.04, 1], [between(r, 300, 380), 0.03, 0.5], [900, 0.015, 0.2]], 0.1), 1);
  const scuff = norm(burst(sr, r, 0.06, "bp", between(r, 900, 1700), 0.8, 0.004, 0.012), 1);
  const grit = norm(debris(sr, r, 0.05, 5, (u) => u * 0.04, 2500, 6000, 2, 0.002), 1);
  return edges(dcBlock(layer(sr, [[heel, 0, 1], [scuff, 0.008, 0.2], [grit, 0.01, 0.05]]), sr, 50), sr);
};
const rung = (seed: number) => (sr: number): Mono => {
  const r = rng(seed);
  const wood = norm(impact(sr, 0.0009, [[between(r, 580, 660), 0.06, 1], [1450, 0.04, 0.6], [2600, 0.025, 0.3]], 0.12, r, 0.05), 1);
  const pat = norm(burst(sr, r, 0.02, "bp", 1400, 0.9, 0.0005, 0.004), 1);
  return edges(layer(sr, [[wood, 0, 0.8], [pat, 0, 0.35]]), sr);
};
const bar = (seed: number) => (sr: number): Mono => {
  const r = rng(seed), n = Math.floor(0.12 * sr), sq = new Float32Array(n);
  let ph = 0;
  const f0 = between(r, 700, 1100);
  for (let i = 0; i < n; i++) { const k = i / n; ph += (f0 * (1 + 0.2 * k) * (1 + 0.03 * (r() - 0.5))) / sr; sq[i] = (ph % 1 < 0.5 ? 1 : -1) * Math.sin(Math.PI * k); }
  filt(sq, sr, "bp", 1400, 1.5);
  const fibre = norm(burst(sr, r, 0.1, "bp", 2200, 0.8, 0.01, 0.03), 1);
  const pat = norm(burst(sr, r, 0.02, "bp", 900, 0.9, 0.0005, 0.005), 1);
  return edges(layer(sr, [[norm(sq, 1), 0, 0.15], [fibre, 0, 0.35], [pat, 0, 0.5]]), sr);
};
const land = (seed: number) => (sr: number): Mono => {
  const r = rng(seed);
  const thud = norm(resonate(contact(sr, 0.004), sr, [[95, 0.08, 1], [210, 0.05, 0.6], [520, 0.02, 0.2]], 0.2), 1);
  const grit = norm(debris(sr, r, 0.15, 12, (u) => u * 0.12, 1500, 5000, 2, 0.003), 1);
  return edges(dcBlock(layer(sr, [[thud, 0, 1], [grit, 0.005, 0.2]]), sr, 40), sr);
};
const coin = (sr: number, r: () => number, f: number) => impact(sr, 0.0002, [[f, 0.45, 1], [f * 2.31, 0.3, 0.6], [f * 3.92, 0.18, 0.35], [f * 5.1, 0.1, 0.15]], 0.5, r, 0.02);
const gold = (seed: number) => (sr: number): Mono => {
  const r = rng(seed), out = zeros(sr, 0.7);
  let t = 0;
  for (let k = 0; k < 4; k++) { add(out, norm(coin(sr, r, between(r, 3000, 4500)), 1), sr, t, 0.8 * Math.pow(0.75, k)); t += between(r, 0.025, 0.06); }
  const pouch = norm(resonate(contact(sr, 0.006), sr, [[180, 0.05, 1], [420, 0.03, 0.4]], 0.15), 1);
  add(out, pouch, sr, t + 0.01, 0.5);
  return edges(out, sr, 0.0001, 0.04);
};
const gem = (seed: number) => (sr: number): Mono => {
  const r = rng(seed);
  const glass = norm(impact(sr, 0.0002, [[5200, 0.7, 1], [2600, 0.5, 0.5], [7900, 0.3, 0.3], [11300, 0.15, 0.1]], 0.9, r, 0.01), 1);
  return edges(layer(sr, [[glass, 0, 0.8], [norm(coin(sr, r, 3300), 1), 0.05, 0.4]]), sr, 0.0001, 0.08);
};
/** A short vocal grunt: one voice through /ʌ/, pitch falling. */
const grunt = (sr: number, seed: number, sec = 0.22, f: [number, number] = [115, 140]) => {
  const d = crowd(sr, {
    sec, voices: 1, groups: 1, f0: f, spread: 0, breath: 0.6, bright: 1300, seed,
    pitch: (t) => 1.12 - 0.3 * Math.min(1, t / sec),
    vowel: () => ["uh", "o", 0.3], env: (t) => Math.min(1, t / 0.015) * Math.max(0, Math.min(1, (sec - t) / 0.06)),
  });
  return filt(d, sr, "lp", 3500);
};
const trap = (seed: number) => (sr: number): Mono => {
  const thud = land(seed)(sr);
  return edges(layer(sr, [[thud, 0, 0.8], [norm(grunt(sr, seed + 1), 1), 0.03, 0.45]]), sr);
};
const crushed = (seed: number) => (sr: number): Mono => {
  const r = rng(seed);
  const crunch = crumble(sr, seed + 3, 0.7);
  const groan = filt(grunt(sr, seed + 1, 0.45, [95, 110]), sr, "lp", 900); // muffled under the brick
  const thunk = norm(resonate(contact(sr, 0.003), sr, [[85, 0.1, 1], [180, 0.06, 0.5]], 0.25), 1);
  return edges(layer(sr, [[thunk, 0, 0.8], [crunch, 0, 0.6], [norm(groan, 1), 0.02, 0.3 * between(r, 0.9, 1)]]), sr);
};
const spawn = (seed: number) => (sr: number): Mono => {
  const r = rng(seed);
  const cloth = norm(burst(sr, r, 0.15, "bp", 1800, 0.6, 0.03, 0.04), 1);
  return edges(layer(sr, [[cloth, 0, 0.35], [land(seed + 1)(sr), 0.08, 0.8]]), sr);
};
/** The brick growing back: grinding scrape that slows, then the thunk of the block seating. */
const refill = (seed: number) => (sr: number): Mono => {
  const r = rng(seed), sec = 0.72, n = Math.floor(sec * sr);
  const g = pink(n, r);
  filt(g, sr, "bp", (k) => 1400 - 900 * k, 0.9);
  let a = 1, next = 0;
  for (let i = 0; i < n; i++) {
    if (i >= next) { a = 0.3 + 0.7 * r(); next = i + Math.floor(sr * between(r, 0.008, 0.03)); } // stone catching and slipping
    g[i] *= a * Math.min(1, i / (0.05 * sr));
  }
  const out = zeros(sr, sec + 0.25);
  add(out, norm(g, 1), sr, 0, 0.45);
  add(out, norm(resonate(contact(sr, 0.003), sr, [[110, 0.08, 1], [260, 0.05, 0.6], [640, 0.02, 0.3]], 0.2), 1), sr, sec - 0.02, 0.8);
  add(out, norm(debris(sr, r, 0.2, 8, (u) => u * 0.15, 800, 3000, 3, 0.005), 1), sr, sec - 0.01, 0.2);
  return edges(dcBlock(out, sr, 40), sr);
};
const carry = (seed: number) => (sr: number): Mono => { const r = rng(seed); return edges(norm(coin(sr, r, between(r, 3200, 4000)), 1), sr, 0.0001, 0.05); };
const drop = (seed: number) => (sr: number): Mono => {
  const r = rng(seed), out = zeros(sr, 0.6);
  bounces(0.07, 0.5, 5).forEach((t, k) => add(out, norm(coin(sr, r, between(r, 3000, 4200)), 1), sr, t, 0.7 * Math.pow(0.6, k)));
  return edges(out, sr, 0.0001, 0.04);
};
const exitLadder = (seed: number) => (sr: number): Mono => {
  const r = rng(seed), out = zeros(sr, 0.9);
  for (let k = 0; k < 7; k++) add(out, rung(seed + k)(sr), sr, k * 0.055 + (r() - 0.5) * 0.01, 0.55 + 0.05 * k);
  add(out, land(seed + 9)(sr), sr, 0.42, 0.6);
  return edges(out, sr);
};

let defined = false;
function define(): void {
  if (defined) return;
  defined = true;
  const v = (f: (s: number) => (sr: number) => Mono, base: number, n: number) => Array.from({ length: n }, (_, i) => f(base + i * 3));
  kit.define("al.dig", v(dig, 11, 3), { loud: -15 });
  kit.define("al.settle", v(settle, 21, 2), { loud: -24 });
  kit.define("al.step", v(step, 31, 4), { loud: -22 });
  kit.define("al.rung", v(rung, 41, 3), { loud: -22 });
  kit.define("al.bar", v(bar, 51, 3), { loud: -24 });
  kit.define("al.land", v(land, 61, 2), { loud: -19 });
  kit.define("al.gold", v(gold, 71, 3), { loud: -16 });
  kit.define("al.gem", v(gem, 81, 2), { loud: -16 });
  kit.define("al.trap", v(trap, 91, 3), { loud: -17 });
  kit.define("al.crushed", v(crushed, 101, 2), { loud: -16 });
  kit.define("al.spawn", v(spawn, 111, 2), { loud: -20 });
  kit.define("al.refill", v(refill, 121, 2), { loud: -20 });
  kit.define("al.carry", v(carry, 131, 2), { loud: -24 });
  kit.define("al.drop", v(drop, 141, 2), { loud: -20 });
  kit.define("al.exit", v(exitLadder, 151, 1), { loud: -16 });
}
const play = (name: string, vol: number, gap = 60, vary = 0.05) => {
  if (!soundOn()) return;
  define();
  kit.play(name, { vol, rate: 1 + (Math.random() - 0.5) * vary, pan: (Math.random() - 0.5) * 0.1, send: 0.35 }, gap);
};
let foot = 0;
export const als = {
  dig: () => play("al.dig", 0.6, 80),
  open: () => play("al.settle", 0.35, 100),
  step: () => { foot ^= 1; play("al.step", foot ? 0.42 : 0.34, 60, 0.08); },
  rung: () => play("al.rung", 0.4, 60, 0.08),
  bar: () => play("al.bar", 0.36, 60, 0.1),
  land: () => play("al.land", 0.5, 120),
  gold: () => play("al.gold", 0.6, 80, 0.03),
  gem: () => play("al.gem", 0.55, 120, 0.02),
  trap: () => play("al.trap", 0.55, 120),
  crushed: () => play("al.crushed", 0.6, 150),
  spawn: () => play("al.spawn", 0.45, 150),
  refill: () => play("al.refill", 0.4, 120),
  carry: () => play("al.carry", 0.3, 120),
  drop: () => play("al.drop", 0.4, 120),
  exit: () => play("al.exit", 0.6, 500, 0),
  warm: () => {
    if (!soundOn() || !kit.ctx) return;
    define();
    kit.warmIdle(["al.step", "al.dig", "al.rung", "al.bar", "al.land", "al.gold", "al.trap", "al.refill", "al.settle", "al.gem", "al.crushed", "al.spawn", "al.carry", "al.drop", "al.exit"]);
  },
};
export const altinLab = { dig, step, rung, bar, land, gold, gem, trap, crushed, refill, drop, exitLadder };
