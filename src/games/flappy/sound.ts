// Flap foley, synthesised on Meydan's shared kit.
//  flap   a wing's downstroke: a low-mid push of air (noise low-passed, sweeping 1200 → 350 Hz, 15 ms rise,
//         ~90 ms fall) with the feathers' rustle (tiny grains, 3–7 kHz) on top.
//  point  passing a pipe: a small, clear bell (a 1.57 kHz modal ring with a soft octave), quiet.
//  crash  into a pipe: a hollow steel tube's "bonk" (tube modes ≈320/880/1700/2800 Hz) with a body thud and a
//         puff of feathers; into the ground: a dull thud on earth and the feathers.
import { soundLab, soundOn } from "../../core/sfx";
import { contact, dcBlock, debris, edges, impact, layer, norm, pink, resonate, rng, filt, adExp } from "../../core/foley";

const kit = soundLab.kit;
const feathers = (sr: number, r: () => number, sec: number, n: number) => norm(debris(sr, r, sec, n, (u) => u * sec * 0.8, 3000, 7000, 1.5, 0.002, (t) => Math.exp(-t / (sec * 0.4))), 1);
const flap = (seed: number) => (sr: number) => {
  const r = rng(seed), n = Math.floor(0.14 * sr), air = pink(n, r);
  filt(air, sr, "lp", (k) => 1900 * Math.pow(0.28, k), 0.8, 0, 2);
  filt(air, sr, "hp", 180);
  for (let i = 0; i < n; i++) { const t = i / sr; air[i] *= Math.min(1, t / 0.015) * Math.exp(-Math.max(0, t - 0.015) / 0.04); }
  return edges(dcBlock(layer(sr, [[norm(air, 1), 0, 1], [feathers(sr, r, 0.1, 30), 0.005, 0.25]]), sr, 50), sr);
};
const point = (sr: number) => edges(norm(resonate(contact(sr, 0.0004), sr, [[1568, 0.5, 1], [3136, 0.2, 0.2], [4710, 0.08, 0.06]], 0.6), 1), sr, 0.0001, 0.05);
const pipe = (seed: number) => (sr: number) => {
  const r = rng(seed);
  const tube = norm(impact(sr, 0.001, [[320, 0.35, 1], [880, 0.3, 0.7], [1700, 0.22, 0.5], [2800, 0.14, 0.3], [326, 0.33, 0.5]], 0.7, r, 0.02), 1);
  const body = norm(resonate(contact(sr, 0.004), sr, [[140, 0.06, 1], [300, 0.04, 0.5]], 0.15), 1);
  return edges(dcBlock(layer(sr, [[tube, 0, 0.8], [body, 0, 0.6], [feathers(sr, r, 0.3, 50), 0.01, 0.2]]), sr, 40), sr);
};
const ground = (seed: number) => (sr: number) => {
  const r = rng(seed);
  const thud = norm(resonate(contact(sr, 0.006), sr, [[90, 0.08, 1], [200, 0.05, 0.5]], 0.2), 1);
  const dirt = norm(adExp(filt(pink(Math.floor(0.2 * sr), r), sr, "bp", 900, 0.6), sr, 0.002, 0.04), 1);
  return edges(dcBlock(layer(sr, [[thud, 0, 1], [dirt, 0, 0.35], [feathers(sr, r, 0.3, 50), 0.01, 0.2]]), sr, 30), sr);
};
let defined = false;
function define(): void {
  if (defined) return;
  defined = true;
  kit.define("fl.flap", [0, 1, 2, 3].map((i) => flap(11 + i)), { loud: -19 });
  kit.define("fl.point", point, { loud: -20 });
  kit.define("fl.pipe", [pipe(21), pipe(22)], { loud: -14 });
  kit.define("fl.ground", [ground(31)], { loud: -14 });
}
const play = (name: string, vol: number, gap: number, vary = 0.06) => { if (!soundOn()) return; define(); kit.play(name, { vol, rate: 1 + (Math.random() - 0.5) * vary, send: 0.2 }, gap); };
export const fls = {
  flap: () => play("fl.flap", 0.5, 60),
  point: () => play("fl.point", 0.4, 90, 0),
  crash: (pipeHit: boolean) => play(pipeHit ? "fl.pipe" : "fl.ground", 0.7, 300),
  warm: () => { if (soundOn() && kit.ctx) { define(); kit.warmIdle(["fl.flap", "fl.point", "fl.pipe", "fl.ground"]); } },
};
export const flappyLab = { flap, point, pipe, ground };
