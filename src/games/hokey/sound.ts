// Air hockey foley, synthesised on Meydan's shared kit (same mute switch, volume, iOS unlock, limiter).
//
//  air      the blower under the table: broadband jet hiss through hundreds of holes (pink noise shaped
//           with a broad 3–5 kHz hump), the motor's hum (~118 Hz + harmonics) and a faint blade-pass tone,
//           looped without a seam. It runs while the table is open, softer behind the menu.
//  clack    mallet on puck: two hard plastics (polycarbonate puck, ABS mallet). Contact time ~0.5 ms for a
//           push, ~0.2 ms for a smash — so faster hits are brighter as well as louder, from the physics.
//           Modes: the puck disc (≈3.1, 4.9, 7.2 kHz) and the hollow mallet dome (≈1.1, 1.6, 2.6 kHz),
//           plus the table top's thump. A smash also lifts the puck: it lands again a few ms later.
//  rail     puck on the rail: a duller knock — the rail/apron modes (≈240–2400 Hz) and the cabinet's boom.
//  goal     the puck strikes the back of the slot, drops into the chute (a bounce train that settles with
//           restitution ~0.45), rolls down the return channel (a rumble with a roll-rate flutter) and
//           knocks into the return tray.
//  serve    the puck set down on the air cushion: a light click and a short slide.
import { soundLab, soundOn } from "../../core/sfx";
import {
  Bed, add, between, bounces, burst, dcBlock, edges, filt, impact, layer, norm, pink, resonate, contact, rng, seamless, white,
  type Mono,
} from "../../core/foley";

const kit = soundLab.kit;

const PUCK: [number, number, number][] = [[3120, 0.05, 1], [4870, 0.035, 0.7], [7200, 0.02, 0.4]];
const MALLET: [number, number, number][] = [[1120, 0.03, 0.8], [1610, 0.025, 0.6], [2620, 0.02, 0.5]];

/** Mallet–puck clack; tc = contact time (s). */
const clack = (tc: number, seed: number, lift = false) => (sr: number): Mono => {
  const r = rng(seed);
  const hit = norm(impact(sr, tc, [...PUCK, ...MALLET], 0.12, r, 0.03), 1);
  const click = norm(burst(sr, r, 0.004, "hp", 4000, 0.7, 0.00005, 0.0004), 1);
  const table = norm(resonate(contact(sr, 0.002), sr, [[190, 0.05, 1], [410, 0.03, 0.5]], 0.1), 1);
  const parts: [Mono, number, number][] = [[hit, 0, 1], [click, 0, 0.25 + (0.0004 - tc) * 600], [table, 0, 0.12]];
  if (lift) parts.push([norm(impact(sr, 0.0004, PUCK, 0.05, r, 0.05), 1), between(r, 0.012, 0.02), 0.22]);
  return edges(dcBlock(layer(sr, parts), sr, 60), sr, 0.0001, 0.01);
};
/** Puck on the rail. */
const rail = (seed: number) => (sr: number): Mono => {
  const r = rng(seed);
  const knock = norm(impact(sr, 0.0005, [[240, 0.07, 0.9], [420, 0.06, 0.8], [760, 0.05, 0.6], [1380, 0.03, 0.4], [2400, 0.02, 0.25]], 0.16, r, 0.05), 1);
  const puck = norm(impact(sr, 0.0006, PUCK, 0.05, r, 0.03), 1);
  return edges(dcBlock(layer(sr, [[knock, 0, 1], [puck, 0, 0.3]]), sr, 60), sr, 0.0001, 0.01);
};
/** Goal: slot strike, drop, rattle, roll down the return, tray. */
const goal = (seed: number) => (sr: number): Mono => {
  const r = rng(seed), sec = 1.35;
  const out = new Float32Array(Math.ceil(sec * sr));
  add(out, norm(impact(sr, 0.0007, [[520, 0.06, 1], [980, 0.05, 0.6], [1900, 0.03, 0.4], ...PUCK.map(([f, t, a]) => [f, t, a * 0.4] as [number, number, number])], 0.15, r), 1), sr, 0, 0.9);
  // the drop into the chute and the settling bounces (each softer, closer together)
  bounces(0.055, 0.45, 7).forEach((t, k) => {
    const a = Math.pow(0.55, k);
    add(out, norm(impact(sr, 0.0008 + k * 0.0002, [[330, 0.05, 1], [760, 0.04, 0.7], [1500, 0.03, 0.4], [3100, 0.02, 0.3 * a]], 0.08, r, 0.06), 1), sr, 0.09 + t, 0.75 * a);
  });
  // rolling down the return channel: a rumble fluttering at the roll rate
  const n = Math.floor(0.6 * sr), roll = pink(n, r);
  filt(roll, sr, "bp", 700, 0.8);
  for (let i = 0; i < n; i++) { const t = i / sr; roll[i] *= (0.6 + 0.4 * Math.sin(2 * Math.PI * (14 - 6 * t) * t)) * Math.sin(Math.PI * Math.min(1, t / 0.6)); }
  add(out, norm(roll, 1), sr, 0.32, 0.22);
  add(out, norm(impact(sr, 0.001, [[260, 0.06, 1], [610, 0.04, 0.6], [1300, 0.03, 0.3]], 0.12, r), 1), sr, 0.98, 0.45);
  return edges(dcBlock(out, sr, 50), sr, 0.0002, 0.05);
};
/** Serve: the puck set down on the cushion. */
const serve = (seed: number) => (sr: number): Mono => {
  const r = rng(seed);
  const click = norm(impact(sr, 0.0008, [[180, 0.04, 0.7], ...PUCK.map(([f, t, a]) => [f, t * 0.6, a * 0.5] as [number, number, number])], 0.08, r), 1);
  const slide = norm(burst(sr, r, 0.25, "bp", 2600, 0.6, 0.02, 0.07), 1);
  return edges(layer(sr, [[click, 0, 0.8], [slide, 0.01, 0.2]]), sr);
};
/** The blower: jet hiss + motor hum + blade pass, a seamless 3 s loop. */
function blower(sr: number): Mono {
  const r = rng(77), sec = 3.6, n = Math.floor(sec * sr);
  const hiss = pink(n, r);
  filt(hiss, sr, "hp", 350);
  filt(hiss, sr, "peak", 3800, 0.6, 6);
  filt(hiss, sr, "lp", 11000);
  const hum = new Float32Array(n);
  const f0 = 118, blade = 406;
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    hum[i] = Math.sin(2 * Math.PI * f0 * t) * 0.5 + Math.sin(2 * Math.PI * f0 * 2 * t) * 0.3 + Math.sin(2 * Math.PI * f0 * 3 * t) * 0.12
      + Math.sin(2 * Math.PI * blade * t) * 0.06 * (1 + 0.3 * Math.sin(2 * Math.PI * 0.7 * t));
  }
  const w = white(n, r);
  filt(w, sr, "bp", 240, 3);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = hiss[i] * 1 + hum[i] * 0.05 + w[i] * 0.2;
  return seamless(out, sr, 0.6);
}

let defined = false;
const air = new Bed(kit, soundOn, (sr) => [() => blower(sr)], { sr: 32000 });
function define(): void {
  if (defined) return;
  defined = true;
  kit.define("hk.hit", [0, 1, 2, 3].map((i) => clack(0.0003, 11 + i)), { loud: -15 });
  kit.define("hk.smash", [0, 1, 2].map((i) => clack(0.00014, 21 + i, true)), { loud: -12 });
  kit.define("hk.rail", [0, 1, 2, 3].map((i) => rail(31 + i)), { loud: -16 });
  kit.define("hk.goal", [goal(41), goal(42)], { loud: -14 });
  kit.define("hk.serve", [serve(51), serve(52)], { loud: -22 });
}
const play = (name: string, vol: number, gap: number, rate = 1, pan = 0) => {
  if (!soundOn()) return;
  define();
  kit.play(name, { vol, rate: rate * (1 + (Math.random() - 0.5) * 0.04), pan, send: 0.25 }, gap);
};
export const hks = {
  /** v: impact speed (world units/s), pan −1..1 */
  hit: (v: number, pan = 0) => v > 1100
    ? play("hk.smash", Math.min(0.95, 0.5 + v / 4000), 35, 0.98 + Math.random() * 0.05, pan)
    : play("hk.hit", Math.min(0.75, 0.15 + v / 1800), 30, 0.94 + Math.min(0.12, v / 9000), pan),
  rail: (v: number, pan = 0) => play("hk.rail", Math.min(0.7, 0.1 + v / 2200), 40, 0.96 + Math.random() * 0.08, pan),
  goal: () => play("hk.goal", 0.75, 300),
  serve: () => play("hk.serve", 0.45, 500),
  /** Call every frame while the table is open: 1 = in play, lower behind menus. */
  air: (level: number) => { if (soundOn()) air.update(level * 0.2, { tc: 0.3 }); },
  stop: () => air.stop(0.1),
  warm: () => { if (!soundOn() || !kit.ctx) return; define(); kit.warmIdle(["hk.hit", "hk.smash", "hk.rail", "hk.goal", "hk.serve"]); air.warm(); },
};
export const hockeyLab = { clack, rail, goal, serve, blower };
