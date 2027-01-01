// Snake foley (kept subtle), synthesised on Meydan's shared kit.
//  eat    biting an apple: a crisp crunch (a dense burst of tiny cell-wall cracks, 2–7 kHz, ~60 ms) over a
//         soft juicy thud (~210 Hz); it lifts a little in pitch as the snake grows.
//  bump   the head hitting the wall or itself: a dull, short thud (before the lose stinger).
import { soundLab, soundOn } from "../../core/sfx";
import { contact, dcBlock, debris, edges, layer, norm, resonate, rng, burst } from "../../core/foley";

const kit = soundLab.kit;
const bite = (seed: number) => (sr: number) => {
  const r = rng(seed);
  const crunch = norm(debris(sr, r, 0.09, 55, (u) => Math.pow(u, 1.5) * 0.07, 2000, 7000, 2, 0.0025, (t) => Math.exp(-t / 0.035)), 1);
  const juice = norm(resonate(contact(sr, 0.004), sr, [[210, 0.04, 1], [460, 0.025, 0.4]], 0.1), 1);
  const wet = norm(burst(sr, r, 0.05, "bp", 1200, 1.2, 0.003, 0.012), 1);
  return edges(dcBlock(layer(sr, [[juice, 0, 0.55], [crunch, 0, 0.9], [wet, 0.02, 0.15]]), sr, 60), sr);
};
const bump = () => (sr: number) => edges(norm(resonate(contact(sr, 0.004), sr, [[120, 0.06, 1], [260, 0.04, 0.5], [610, 0.02, 0.2]], 0.18), 1), sr);
let defined = false;
function define(): void {
  if (defined) return;
  defined = true;
  kit.define("sn.eat", [0, 1, 2, 3].map((i) => bite(11 + i)), { loud: -19 });
  kit.define("sn.bump", [bump()], { loud: -17 });
}
export const sns = {
  eat: (len = 3) => { if (!soundOn()) return; define(); kit.play("sn.eat", { vol: 0.5, rate: (1 + Math.min(0.12, len * 0.002)) * (1 + (Math.random() - 0.5) * 0.06), send: 0.2 }, 60); },
  bump: () => { if (!soundOn()) return; define(); kit.play("sn.bump", { vol: 0.55, send: 0.2 }, 200); },
  warm: () => { if (soundOn() && kit.ctx) { define(); kit.warmIdle(["sn.eat", "sn.bump"]); } },
};
export const snakeLab = { bite, bump };
