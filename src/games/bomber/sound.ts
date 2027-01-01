// Blast (bomber) foley, synthesised on Meydan's shared kit.
//
//  place    a cast-iron bomb set down on a stone floor: the ball's short metallic modes (≈420, 1150,
//           2050 Hz, quickly damped by the floor) over a floor thud, and the fuse catching (a match-strike
//           rasp with a few sparks).
//  fuse     a burning fuse, live: broadband hiss peaking 3–6 kHz with random crackle pops; its level
//           follows how many bombs are ticking (capped), so a crowded arena fizzes louder.
//  boom     core/foley `blast` at size 0.8 with stone debris, plus the flame jets: a whoosh (pink noise
//           with a 25 ms rise, band 500–3000 Hz) running down the corridors.
//  crumble  a soft block breaking: crack, chunk thud, chips and gravel, dust (core/foley `crumble`).
//  pickup   a latch click and a short bright ping (grounded, still readable as a power-up).
//  slam     sudden death: a stone block dropped into place — a deep thud, a crack and a puff of dust.
import { soundLab, soundOn } from "../../core/sfx";
import {
  Bed, adExp, blast, burst, contact, crumble, debris, dcBlock, edges, filt, impact, layer, norm, pickupChime, pink, resonate, rng,
  seamless, white, type Mono,
} from "../../core/foley";

const kit = soundLab.kit;

const place = (seed: number) => (sr: number): Mono => {
  const r = rng(seed);
  const iron = norm(impact(sr, 0.0006, [[420, 0.05, 1], [1150, 0.04, 0.7], [2050, 0.03, 0.5], [3300, 0.02, 0.25]], 0.12, r, 0.05), 1);
  const floor = norm(resonate(contact(sr, 0.003), sr, [[120, 0.06, 1], [260, 0.04, 0.4]], 0.15), 1);
  const rasp = norm(burst(sr, r, 0.2, "bp", (k) => 3000 + 2500 * k, 0.8, 0.004, 0.05), 1);
  const sparks = norm(debris(sr, r, 0.25, 10, (u) => 0.03 + u * 0.2, 3500, 8000, 3, 0.002), 1);
  return edges(dcBlock(layer(sr, [[floor, 0, 0.8], [iron, 0, 0.6], [rasp, 0.05, 0.1], [sparks, 0.05, 0.08]]), sr, 50), sr);
};
const boom = (seed: number) => (sr: number): Mono => {
  const r = rng(seed);
  const b = blast(sr, { size: 0.8, debris: "stone", seed });
  const jet = pink(Math.floor(0.6 * sr), r);
  filt(jet, sr, "bp", (k) => 2600 - 2000 * k, 0.5);
  for (let i = 0; i < jet.length; i++) { const t = i / sr; jet[i] *= Math.min(1, t / 0.025) * Math.exp(-t / 0.2); }
  return layer(sr, [[b, 0, 1], [norm(jet, 1), 0.005, 0.35]]);
};
const slam = (seed: number) => (sr: number): Mono => {
  const r = rng(seed);
  const thud = norm(resonate(contact(sr, 0.004), sr, [[62, 0.18, 1], [130, 0.1, 0.6], [250, 0.05, 0.3]], 0.45), 1);
  const crack = norm(impact(sr, 0.0004, [[700, 0.03, 0.8], [1500, 0.02, 0.6], [2900, 0.015, 0.3]], 0.08, r, 0.08), 1);
  const dust = pink(Math.floor(0.5 * sr), r);
  filt(dust, sr, "bp", 1200, 0.5);
  adExp(dust, sr, 0.02, 0.15);
  return edges(dcBlock(layer(sr, [[thud, 0, 1], [crack, 0, 0.5], [norm(dust, 1), 0.01, 0.25]]), sr, 30), sr);
};
/** A burning fuse: 3 s seamless loop of hiss and crackle. */
function fuse(sr: number): Mono {
  const r = rng(101), sec = 3.5, n = Math.floor(sec * sr);
  const hiss = white(n, r);
  filt(hiss, sr, "bp", 4200, 0.6);
  for (let i = 0, g = 1; i < n; i++) { if ((i & 255) === 0) g = 0.7 + 0.3 * r(); hiss[i] *= g; }
  const pops = debris(sr, r, sec, 90, (u) => u * sec, 1800, 7000, 2, 0.002);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = hiss[i] * 0.6 + pops[i] * 0.9;
  return seamless(out, sr, 0.4);
}

let defined = false;
const fizz = new Bed(kit, soundOn, (sr) => [() => fuse(sr)], { sr: 32000 });
function define(): void {
  if (defined) return;
  defined = true;
  kit.define("bm.place", [0, 1, 2].map((i) => place(11 + i)), { loud: -16 });
  kit.define("bm.boom", [0, 1, 2, 3].map((i) => boom(21 + i)), { loud: -11 });
  kit.define("bm.crumble", [0, 1, 2].map((i) => (sr: number) => crumble(sr, 31 + i, 1)), { loud: -16 });
  kit.define("bm.pickup", [(sr) => pickupChime(sr, 41, [1397, 2093]), (sr) => pickupChime(sr, 42, [1568, 2349])], { loud: -17 });
  kit.define("bm.slam", [0, 1].map((i) => slam(51 + i)), { loud: -14 });
}
const play = (name: string, vol: number, gap = 60, vary = 0.06, pan = 0) => {
  if (!soundOn()) return;
  define();
  kit.play(name, { vol, rate: 1 + (Math.random() - 0.5) * vary, pan, send: 0.3 }, gap);
};
export const bms = {
  place: () => play("bm.place", 0.55, 60),
  /** n: bombs that went off this frame (a chain sounds bigger, not longer). */
  boom: (n = 1) => play("bm.boom", Math.min(0.95, 0.65 + 0.1 * (n - 1)), 90, 0.1),
  crumble: (n = 1) => play("bm.crumble", Math.min(0.7, 0.4 + 0.08 * n), 60, 0.12),
  pickup: () => play("bm.pickup", 0.5, 100, 0),
  slam: () => play("bm.slam", 0.5, 120, 0.08),
  /** Every frame: how many bombs are burning. */
  fuses: (n: number, level = 1) => { if (soundOn()) fizz.update(n > 0 ? level * Math.min(0.2, 0.08 + 0.04 * n) : 0, { tc: 0.05, rate: 1 + Math.min(0.08, n * 0.015) }); },
  stop: () => fizz.stop(0.05),
  warm: () => { if (!soundOn() || !kit.ctx) return; define(); kit.warmIdle(["bm.place", "bm.boom", "bm.crumble", "bm.pickup", "bm.slam"]); fizz.warm(); },
};
export const bomberLab = { place, boom, slam, fuse };
