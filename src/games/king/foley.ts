// King's and Hearts' own card sounds, modelled like the Batak deck in core/foley-table.ts (pure, no Web Audio,
// so the tests can render and measure them):
//  - "kg.pass": three cards squared in the hand (the packet's edge tapped twice on the table), then pushed face
//    down across the cloth to a neighbour (band-passed cloth friction ~1.5 → 2.5 kHz) and settling;
//  - "kg.take": a trick with penalty cards gathered and laid face up by its taker: a slower, heavier sweep
//    ending in a flat slap of several cards;
//  - "kg.fan": picking up the received cards and fanning them into the hand (soft card-on-card slides,
//    ~25 ms each, rising a little in pitch as the fan opens).
import { Tape, finish, noise, rng, strike, type Def, type Mode } from "../../core/foley-table";

const TABLE: Mode[] = [[105, 1, 0.13], [185, 0.8, 0.1], [315, 0.55, 0.08], [540, 0.35, 0.06], [880, 0.2, 0.04]];
const decay = (k: number) => (x: number) => Math.exp(-k * x);
const swell = (a: number, r = 0.3) => (x: number) => (x < a ? x / a : x > 1 - r ? Math.max(0, (1 - x) / r) : 1);
const hump = (p = 1) => (x: number) => Math.pow(Math.sin(Math.PI * x), p);
const clickEnv = (x: number) => (x < 0.08 ? x / 0.08 : Math.exp(-(x - 0.08) * 7));
const between = (r: () => number, a: number, b: number) => a + (b - a) * r();
/** a card (or a few) landing flat on the cloth: the air, the paper slap, a little table thump */
function land(tp: Tape, t: number, g: number): void {
  noise(tp, t, 0.016, g * 0.9, clickEnv, [["bp", between(tp.r, 1400, 2200), 0.5], ["lp", 6500]]);
  noise(tp, t, 0.004, g * 0.5, decay(6), [["hp", 2600]]);
  strike(tp, t, TABLE, g * 0.18, 0.003, 0.05);
}
const variants = (n: number, seed: number, fn: (tp: (dur: number) => Tape, r: () => number) => Float32Array) =>
  Array.from({ length: n }, (_, i) => (sr: number) => { const r = rng(seed * 7919 + i * 104729 + 17); return fn((dur) => new Tape(sr, dur, r), r); });

export const CARD_FX: Record<string, Def> = {
  "kg.pass": { loud: -20, s: variants(3, 61, (T, r) => {
    const tp = T(0.75);
    // squared: the packet's edge tapped twice on the table
    for (const t of [0, 0.09]) { strike(tp, t, TABLE.slice(1, 4), 0.25, 0.0015, 0.05); noise(tp, t, 0.008, 0.3, clickEnv, [["bp", 1900, 0.7]]); }
    // pushed across the cloth
    const t0 = 0.2, d = between(r, 0.28, 0.36);
    noise(tp, t0, d, 0.22, swell(0.25, 0.45), [["bp", [1500, 2500], 0.6], ["lp", 6000]], [80, 0.7]);
    land(tp, t0 + d - 0.02, 0.35);
    return finish(tp);
  }) },
  "kg.take": { loud: -20, s: variants(3, 62, (T, r) => {
    const tp = T(0.7);
    noise(tp, 0, 0.38, 0.25, swell(0.25, 0.4), [["bp", [2300, 1500], 0.6], ["lp", 4800]], [60, 0.75]);
    for (let k = 0; k < 4; k++) noise(tp, between(r, 0.05, 0.3), 0.003, 0.3, decay(5), [["hp", 2400]]);
    land(tp, 0.42, 0.55);
    land(tp, 0.445, 0.3);
    return finish(tp);
  }) },
  "kg.fan": { loud: -23, s: variants(2, 63, (T, r) => {
    const tp = T(0.55);
    let t = 0;
    for (let k = 0; k < 7; k++) {
      const d = between(r, 0.02, 0.032);
      noise(tp, t, d, 0.14, hump(1), [["bp", 2600 + k * 160, 0.9]], [140, 0.5]);
      t += d + between(r, 0.02, 0.045);
    }
    return finish(tp, 0.12);
  }) },
};
