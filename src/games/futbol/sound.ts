// Stadium sounds for Futbol, synthesised once on Meydan's shared sound kit (same mute switch, volume,
// ducking and iOS unlock as every other effect): the thud of a kick, the referee's whistle, the crowd's
// "ooh" and the roar after a goal. Kept soft and short, under the game's usual effects.
import { soundLab, soundOn } from "../../core/sfx";
import { glide, noiseBurst, puff, seq, soften, type Synth } from "../../core/soundkit";

const kit = soundLab.kit;

/** A pea whistle: a high tone with the pea's fast flutter, short and rounded. */
const whistle = (len: number, f = 2850): Synth => (sr) => {
  const n = Math.floor(len * sr), out = new Float32Array(n);
  let ph = 0;
  for (let i = 0; i < n; i++) {
    const t = i / sr, k = i / n;
    const trill = 0.55 + 0.45 * Math.sin(2 * Math.PI * 34 * t);
    ph += (2 * Math.PI * (f + 40 * Math.sin(2 * Math.PI * 34 * t))) / sr;
    const env = Math.min(1, t / 0.015) * (k > 0.8 ? (1 - k) / 0.2 : 1);
    out[i] = Math.sin(ph) * trill * env * 0.6 + Math.sin(ph * 2) * 0.08 * env;
  }
  return out;
};

let defined = false;
function define(): void {
  if (defined) return;
  defined = true;
  kit.define("fb.kick", [0, 1, 2].map((i) => soften(seq([[glide(170 - i * 12, 70, 0.11, 0.03, 0.3, 0.002), 0, 1], [noiseBurst(0.03, 900 + i * 90, 1.1), 0, 0.35]]), 1600)), { loud: -17 });
  kit.define("fb.shot", [0, 1].map((i) => soften(seq([[glide(150 - i * 10, 55, 0.16, 0.045, 0.4, 0.002), 0, 1], [noiseBurst(0.05, 1300, 0.9), 0, 0.5]]), 2200)), { loud: -14 });
  kit.define("fb.post", soften(seq([[glide(720, 690, 0.5, 0.16, 0.25, 0.001), 0, 1], [glide(1150, 1120, 0.35, 0.1, 0, 0.001), 0, 0.35]]), 3600), { loud: -15 });
  kit.define("fb.whistle", soften(whistle(0.32), 5200), { loud: -20 });
  kit.define("fb.whistle3", soften(seq([[whistle(0.26), 0, 1], [whistle(0.26), 0.36, 1], [whistle(0.62), 0.72, 1]]), 5200), { loud: -20 });
  kit.define("fb.ooh", soften(seq([[puff(1.3, 520, 360, 0.32), 0, 1], [puff(1.1, 900, 600, 0.3), 0.05, 0.4]]), 1500), { loud: -21 });
  kit.define("fb.roar", soften(seq([[puff(2.8, 700, 420, 0.12), 0, 1], [puff(2.2, 1300, 700, 0.1), 0.05, 0.55], [noiseBurst(2.4, 2200, 0.5, 1200), 0.1, 0.18]]), 2600), { loud: -17 });
  kit.define("fb.net", soften(puff(0.35, 1800, 700, 0.08), 2400), { loud: -19 });
}

const play = (name: string, vol: number, gap = 60, rate = 1, pan = 0) => {
  if (!soundOn()) return;
  define();
  kit.play(name, { vol, rate: rate * (1 + (Math.random() - 0.5) * 0.06), pan, send: 0.6 }, gap);
};

export const fbs = {
  kick: (v: number, pan = 0) => play("fb.kick", Math.min(0.55, 0.22 + v * 0.02), 45, 1, pan),
  shot: (pan = 0) => play("fb.shot", 0.6, 80, 1, pan),
  post: () => play("fb.post", 0.5, 150),
  whistle: () => play("fb.whistle", 0.42, 400),
  fullTime: () => play("fb.whistle3", 0.42, 1500),
  ooh: () => play("fb.ooh", 0.5, 1500),
  roar: () => play("fb.roar", 0.62, 2500),
  net: () => play("fb.net", 0.4, 200),
  /** renders the buffers ahead of time, so the first goal doesn't stutter */
  warm: () => { if (!soundOn() || !kit.ctx) return; define(); for (const n of ["fb.kick", "fb.shot", "fb.whistle", "fb.roar", "fb.ooh"]) kit.buffer(n, 0); },
};
