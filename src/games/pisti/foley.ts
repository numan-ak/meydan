// Pişti's sound recipes (pure: no Web Audio, so they can be rendered and measured in tests).
// Pişti at the café table: the same deck and cloth as Batak (core/foley-table.ts), plus the sounds that
// belong to this game: the pile raked in across the cloth, and the pişti itself: the card slapped down
// on the lone card, two knuckle raps on the table top and a short "ooh" from the people around it.
//
// Models: the rake is paper-on-felt friction (band-passed noise with stick-slip roughness) whose length
// grows with the pile, edge ticks as cards catch, and the stack squared on the table (wood modes through
// cloth, long contact time). The slap is a broad noise burst with a strong low table thump. Knuckles are
// short-contact strikes of the table top's modes. The "ooh" is four or five voices: each a glottal
// harmonic series (f0 150–260 Hz, a slow rise and fall, a little vibrato) through the /u/ formants
// (~320 Hz, ~800 Hz), mixed with breath noise through the same formants, kept quiet and short.
import { BATAK, Tape, filt, finish, noise, rng, strike, tone, type Def, type Mode } from "../../core/foley-table";

export const TABLE: Mode[] = [[105, 1, 0.13], [185, 0.8, 0.1], [315, 0.55, 0.08], [540, 0.35, 0.06], [880, 0.2, 0.04]];
export const decay = (k: number) => (x: number) => Math.exp(-k * x);
export const swell = (a: number, r = 0.3) => (x: number) => (x < a ? x / a : x > 1 - r ? Math.max(0, (1 - x) / r) : 1);
export const hump = (p = 1) => (x: number) => Math.pow(Math.sin(Math.PI * x), p);
export const clickEnv = (x: number) => (x < 0.08 ? x / 0.08 : Math.exp(-(x - 0.08) * 7));
export const between = (r: () => number, a: number, b: number) => a + (b - a) * r();
export const variants = (n: number, seed: number, fn: (T: (dur: number) => Tape, r: () => number, i: number) => Float32Array) =>
  Array.from({ length: n }, (_, i) => (sr: number) => { const r = rng(seed * 7919 + i * 104729 + 17); return fn((dur) => new Tape(sr, dur, r), r, i); });

/** The pile raked across the cloth towards the taker and squared up. `size` 0..1 (a few cards … a fat pile). */
function rake(tp: Tape, r: () => number, size: number) {
  const d = 0.22 + 0.25 * size;
  noise(tp, 0, d, 0.22 + 0.1 * size, swell(0.15, 0.45), [["bp", [2400, 1500], 0.55], ["lp", 5200]], [60, 0.75]);
  noise(tp, 0, d, 0.08, swell(0.2, 0.4), [["lp", 700]], [12, 0.5]); // the hand's heel on the felt
  const ticks = 3 + Math.round(6 * size);
  for (let k = 0; k < ticks; k++) noise(tp, between(r, 0.03, d), 0.003, between(r, 0.15, 0.35), decay(5), [["hp", 2400]]);
  // squared against the table: two soft taps
  for (const dt of [0.04, 0.13]) { strike(tp, d + dt, TABLE, 0.28 + 0.1 * size, 0.0022, 0.05); noise(tp, d + dt, 0.01, 0.25, clickEnv, [["bp", 1600, 0.6]]); }
}
/** A small group's "ooh": voiced /u/ with breath, each voice its own pitch and timing. */
export function ooh(tp: Tape, r: () => number, t0: number, gain: number, voices = 5) {
  const { sr } = tp;
  for (let v = 0; v < voices; v++) {
    const dur = between(r, 0.42, 0.62), at = t0 + between(r, 0, 0.09);
    const f0 = between(r, 150, 260), vib = between(r, 4.5, 6.5), rise = between(r, 1.08, 1.2);
    const x = new Tape(sr, dur + 0.05, r);
    // glottal source: harmonics falling ~ −12 dB/oct
    tone(x, 0, dur, (p) => f0 * (1 + (rise - 1) * Math.sin(Math.PI * Math.min(1, p * 1.4))) * (1 + 0.012 * Math.sin(2 * Math.PI * vib * p * dur)),
      (p) => Math.pow(Math.sin(Math.PI * Math.min(1, p * 1.05)), 1.6) * (p < 0.1 ? p / 0.1 : 1), [1, 0.45, 0.22, 0.12, 0.07, 0.04, 0.025, 0.015]);
    noise(x, 0, dur, 0.12, hump(1.5), [["hp", 200]]);
    const y = x.d.slice();
    const f1 = filt(x.d.slice(), [["bp", between(r, 300, 360), 4]], sr), f2 = filt(y, [["bp", between(r, 760, 880), 5]], sr);
    const g = gain * between(r, 0.6, 1);
    const i0 = Math.round(at * sr);
    for (let i = 0; i < f1.length && i0 + i < tp.d.length; i++) tp.d[i0 + i] += g * (f1[i] + 0.55 * f2[i]);
  }
}

export const PISTI: Record<string, Def> = {
  "pi.play": BATAK["bt.play"], "pi.lift": BATAK["bt.lift"], "pi.flip": BATAK["bt.flip"], "pi.deal": BATAK["bt.deal"], "pi.shuffle": BATAK["bt.shuffle"],
  "pi.take": { loud: -20, s: variants(3, 51, (T, r) => { const tp = T(0.75); rake(tp, r, 0.25); return finish(tp); }) },
  "pi.takebig": { loud: -19, s: variants(2, 52, (T, r) => { const tp = T(0.95); rake(tp, r, 1); return finish(tp); }) },
  // the slap on the lone card, knuckles on the table, the table's "ooh"
  "pi.pisti": { loud: -15, s: variants(2, 53, (T, r) => {
    const tp = T(1.2);
    noise(tp, 0, 0.02, 1, clickEnv, [["bp", 1500, 0.4], ["lp", 7000]]);
    noise(tp, 0, 0.005, 0.6, decay(6), [["hp", 2500]]);
    strike(tp, 0, TABLE, 0.9, 0.0016, 0.05);
    for (const dt of [0.2, 0.33]) strike(tp, dt + between(r, -0.01, 0.01), TABLE, 0.55, 0.0007, 0.05, 0.8, 1.15);
    ooh(tp, r, 0.18, 0.05, 5);
    return finish(tp, 0.2);
  }) },
  "pi.vale": { loud: -14, s: variants(2, 54, (T, r) => {
    const tp = T(1.5);
    noise(tp, 0, 0.022, 1, clickEnv, [["bp", 1400, 0.4], ["lp", 7000]]);
    strike(tp, 0, TABLE, 1, 0.0015, 0.05);
    for (const dt of [0.18, 0.3, 0.42]) strike(tp, dt + between(r, -0.01, 0.01), TABLE, 0.6, 0.0007, 0.05, 0.8, 1.15);
    ooh(tp, r, 0.15, 0.06, 6);
    ooh(tp, r, 0.55, 0.035, 3);
    return finish(tp, 0.22);
  }) },
};

