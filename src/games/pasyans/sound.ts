// Pasyans on the café table: the same real deck as Batak (riffle and bridge, dealing flicks, cards landing on
// the cloth) plus what patience does with it: a card slid along the cloth and set on a pile, a card snapped
// onto a foundation (stiffer, it lands on cards rather than cloth), the stock card peeled off and turned, the
// waste gathered and turned back over, ten cards dealt in a row (Spider), a finished run swept off the table.
// Each is a small physical model (see core/foley-table.ts): paper slaps are band-passed noise bursts (1.4–2.4 kHz
// body, a short >2.6 kHz edge), friction on felt is noise with a slow rough AM, the table under the cloth is a
// few low wooden modes (105–880 Hz) struck through a soft contact (1.5–3 ms).
import { soundLab, soundOn } from "../../core/sfx";
import { BATAK, Tape, finish, makeBank, noise, rng, strike, type Def, type Mode } from "../../core/foley-table";
import type { Synth } from "../../core/soundkit";

const TABLE: Mode[] = [[105, 1, 0.13], [185, 0.8, 0.1], [315, 0.55, 0.08], [540, 0.35, 0.06], [880, 0.2, 0.04]];
const decay = (k: number) => (x: number) => Math.exp(-k * x);
const hump = (p = 1) => (x: number) => Math.pow(Math.sin(Math.PI * x), p);
const swell = (a: number, r = 0.3) => (x: number) => (x < a ? x / a : x > 1 - r ? Math.max(0, (1 - x) / r) : 1);
const clickEnv = (x: number) => (x < 0.08 ? x / 0.08 : Math.exp(-(x - 0.08) * 7));
const between = (r: () => number, a: number, b: number) => a + (b - a) * r();

const variants = (n: number, seed: number, fn: (T: (dur: number) => Tape, r: () => number) => Float32Array): Synth[] =>
  Array.from({ length: n }, (_, i) => (sr: number) => { const r = rng(seed * 7919 + i * 104729 + 23); return fn((d) => new Tape(sr, d, r), r); });

/** A card set down: on cloth (soft, table thump) or on other cards (crisper, less table). */
function land(tp: Tape, t: number, g: number, onCards: boolean): void {
  const r = tp.r;
  noise(tp, t, 0.016, g * 0.9, clickEnv, [["bp", between(r, onCards ? 1900 : 1400, onCards ? 2600 : 2100), 0.5], ["lp", onCards ? 8000 : 6500]]);
  noise(tp, t, 0.004, g * (onCards ? 0.75 : 0.45), decay(6), [["hp", onCards ? 3200 : 2600]]);
  strike(tp, t, TABLE, g * (onCards ? 0.08 : 0.18), 0.003, 0.05);
}
/** Paper on felt: a slide of dur seconds. */
function slide(tp: Tape, t: number, dur: number, g: number, f0 = 2400, f1 = 1800): void {
  noise(tp, t, dur, g, swell(0.25, 0.35), [["bp", [f0, f1], 0.7], ["lp", 6000]], [80, 0.6]);
}

const PASYANS: Record<string, Def> = {
  // a card picked up, carried a little and set on a tableau pile
  "ps.place": { loud: -19, s: variants(4, 71, (T, r) => { const tp = T(0.3); slide(tp, 0, between(r, 0.05, 0.08), 0.12); land(tp, between(r, 0.07, 0.1), between(r, 0.75, 1), true); return finish(tp); }) },
  // a run of cards moved together: a thicker slap and a short shuffle of edges
  "ps.run": { loud: -18, s: variants(3, 72, (T, r) => {
    const tp = T(0.35);
    slide(tp, 0, 0.09, 0.16, 2200, 1700);
    land(tp, 0.1, 0.95, true);
    for (let k = 0; k < 3; k++) noise(tp, 0.1 + between(r, 0.004, 0.02), 0.003, 0.25, decay(5), [["hp", 2800]]);
    return finish(tp);
  }) },
  // onto a foundation: a firm snap, squared with a fingertip
  "ps.home": { loud: -17, s: variants(4, 73, (T, r) => {
    const tp = T(0.3);
    noise(tp, 0, 0.003, 0.6, decay(5), [["hp", 3200], ["bp", 4600, 1.1]]); // leaves the fingers
    land(tp, between(r, 0.045, 0.06), 1, true);
    noise(tp, 0.12, 0.008, 0.12, clickEnv, [["bp", 2200, 0.8]]);
    return finish(tp);
  }) },
  // the stock: a card peeled off the top, turned over in the air and laid face up
  "ps.draw": { loud: -20, s: variants(4, 74, (T, r) => {
    const tp = T(0.3);
    noise(tp, 0, 0.03, 0.18, hump(1), [["bp", 3200, 0.8]], [150, 0.5]); // off the top of the stock
    noise(tp, 0.03, 0.07, 0.14, hump(1.3), [["bp", [800, 1600], 0.7]]); // swung over
    land(tp, between(r, 0.1, 0.12), 0.8, true);
    return finish(tp);
  }) },
  // three at once (draw 3): one thicker turn
  "ps.draw3": { loud: -19, s: variants(3, 75, (T, r) => {
    const tp = T(0.32);
    noise(tp, 0, 0.035, 0.22, hump(1), [["bp", 3000, 0.7]], [150, 0.5]);
    noise(tp, 0.035, 0.08, 0.18, hump(1.3), [["bp", [700, 1500], 0.7]]);
    land(tp, 0.12, 0.9, true);
    for (let k = 0; k < 2; k++) noise(tp, 0.12 + between(r, 0.006, 0.02), 0.003, 0.2, decay(5), [["hp", 2600]]);
    return finish(tp);
  }) },
  // the waste gathered up, turned face down and set back as the stock
  "ps.recycle": { loud: -20, s: variants(2, 76, (T, r) => {
    const tp = T(0.6);
    slide(tp, 0, 0.18, 0.2, 2600, 1800);
    noise(tp, 0.2, 0.09, 0.16, hump(1.2), [["bp", [700, 1400], 0.7]]); // the packet turned over
    land(tp, 0.3, 0.9, false);
    strike(tp, 0.42 + between(r, 0, 0.02), TABLE, 0.25, 0.002, 0.05); // squared on the table
    noise(tp, 0.42, 0.01, 0.25, clickEnv, [["bp", 1700, 0.6]]);
    return finish(tp);
  }) },
  // Spider: ten cards dealt in a row, one on every pile
  "ps.deal10": { loud: -20, s: variants(2, 77, (T, r) => {
    const tp = T(1.05);
    for (let k = 0; k < 10; k++) {
      const t = k * 0.075 + between(r, -0.008, 0.008);
      noise(tp, t, 0.025, 0.16, hump(1), [["bp", 3200, 0.8]], [150, 0.5]);
      noise(tp, t + 0.025, 0.003, between(r, 0.3, 0.45), decay(5), [["hp", 3000], ["bp", 4500, 1.2]]);
      land(tp, t + between(r, 0.08, 0.11), between(r, 0.4, 0.6), true);
    }
    return finish(tp);
  }) },
  // Spider: a finished K→A run swept off the pile and squared
  "ps.sweep": { loud: -19, s: variants(2, 78, (T, r) => {
    const tp = T(0.7);
    slide(tp, 0, 0.35, 0.24, 2800, 1700);
    for (let k = 0; k < 6; k++) noise(tp, between(r, 0.03, 0.3), 0.003, 0.3, decay(5), [["hp", 2600]]);
    land(tp, 0.38, 0.7, false);
    strike(tp, 0.5, TABLE, 0.2, 0.002, 0.05);
    return finish(tp);
  }) },
  // a card slid back when the move isn't allowed
  "ps.back": { loud: -24, s: variants(2, 79, (T) => { const tp = T(0.2); slide(tp, 0, 0.1, 0.12, 2000, 2400); land(tp, 0.1, 0.35, true); return finish(tp); }) },
};

const b = makeBank(soundLab.kit, soundOn, { ...BATAK, ...PASYANS });
export const pasyansS = {
  warm: b.warm,
  place: (pan = 0) => b.play("ps.place", 0.5, { pan, gap: 45 }),
  run: (pan = 0) => b.play("ps.run", 0.55, { pan, gap: 60 }),
  home: (pan = 0) => b.play("ps.home", 0.5, { pan, gap: 45 }),
  draw: (three: boolean, pan = -0.3) => b.play(three ? "ps.draw3" : "ps.draw", 0.45, { pan, gap: 50 }),
  recycle: (pan = -0.3) => b.play("ps.recycle", 0.45, { pan, gap: 300 }),
  flip: (pan = 0) => b.play("bt.flip", 0.35, { pan, gap: 60, when: 0.08 }),
  deal10: () => b.play("ps.deal10", 0.45, { gap: 600, vary: 0.01 }),
  sweep: (pan = 0) => b.play("ps.sweep", 0.5, { pan, gap: 400 }),
  back: (pan = 0) => b.play("ps.back", 0.35, { pan, gap: 80 }),
  lift: (pan = 0) => b.play("bt.lift", 0.3, { pan, gap: 40 }),
  /** the layout dealt (the cards fly out as it plays) */
  deal: () => b.play("bt.deal", 0.4, { gap: 900, vary: 0.01 }),
  /** riffle and bridge: the cards gathered after a win */
  shuffle: (when = 0) => b.play("bt.shuffle", 0.4, { when, gap: 1500, vary: 0.01 }),
};
