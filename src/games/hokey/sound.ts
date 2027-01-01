// Air hockey sounds, synthesised once on Meydan's shared sound kit (same mute switch, volume and iOS unlock as
// every other effect): the hard clack of puck on mallet (brighter the harder the hit), the dull knock of the
// rails, and the puck dropping into the goal chute.
import { soundLab, soundOn } from "../../core/sfx";
import { glide, noiseBurst, seq, soften, softWood, type Synth } from "../../core/soundkit";

const kit = soundLab.kit;
/** A short bright knock: plastic on plastic. */
const clack = (f: number): Synth => soften(seq([[softWood(f, 0.07, 0.0008, 5200), 0, 1], [noiseBurst(0.012, f * 2.4, 2), 0, 0.5]]), 6000);
let defined = false;
function define(): void {
  if (defined) return;
  defined = true;
  kit.define("hk.hit", [1350, 1420, 1290].map(clack), { loud: -15 });
  kit.define("hk.smash", [0, 1].map((i) => soften(seq([[softWood(1100 + i * 60, 0.09, 0.0006, 6500), 0, 1], [noiseBurst(0.03, 3600, 1.4), 0, 0.7], [glide(240, 120, 0.08, 0.03, 0.3), 0, 0.5]]), 7000)), { loud: -13 });
  kit.define("hk.rail", [560, 600, 530].map((f) => soften(seq([[softWood(f, 0.1, 0.002, 2400), 0, 1], [noiseBurst(0.02, 900, 1), 0, 0.3]]), 2600)), { loud: -17 });
  kit.define("hk.goal", soften(seq([[glide(300, 150, 0.18, 0.06, 0.3, 0.002), 0, 1], [softWood(420, 0.08), 0.12, 0.5], [softWood(380, 0.07), 0.2, 0.4], [softWood(340, 0.06), 0.26, 0.3]]), 2400), { loud: -14 });
  kit.define("hk.serve", soften(noiseBurst(0.35, 900, 0.7, 2400), 3000), { loud: -24 });
}
const play = (name: string, vol: number, gap: number, rate = 1, pan = 0) => {
  if (!soundOn()) return;
  define();
  kit.play(name, { vol, rate, pan, send: 0.4 }, gap);
};
export const hks = {
  /** v: impact speed (world units/s), pan −1..1 */
  hit: (v: number, pan = 0) => v > 1100 ? play("hk.smash", Math.min(0.8, 0.45 + v / 4000), 40, 0.96 + Math.random() * 0.08, pan) : play("hk.hit", Math.min(0.6, 0.18 + v / 2400), 35, 0.9 + Math.min(0.25, v / 5000), pan),
  rail: (v: number, pan = 0) => play("hk.rail", Math.min(0.5, 0.1 + v / 3000), 45, 0.95 + Math.random() * 0.1, pan),
  goal: () => play("hk.goal", 0.6, 300),
  serve: () => play("hk.serve", 0.3, 500),
  warm: () => { if (!soundOn() || !kit.ctx) return; define(); for (const n of ["hk.hit", "hk.smash", "hk.rail", "hk.goal"]) kit.buffer(n, 0); },
};
