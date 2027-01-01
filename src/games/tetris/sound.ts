// Tetris foley: the pieces as solid plastic blocks in a tactile little machine.
//  shift   a key-switch-like click: hard plastic, contact ~0.15 ms, modes ≈3.2/5.1 kHz (15 ms) over a
//          900 Hz body. rotate: a two-part ratchet click-clack 12 ms apart. hold: a slide and a click.
//  lock    the block seating: a firm "thock" — plastic modes ≈480/1100/2300 Hz (T60 ~50 ms) + the well's
//          150 Hz thump. hard drop: a short downward swish and a heavier thock (the lock after it is skipped).
//  clear   the row's blocks knocked loose: a cascade of small plastic ticks sweeping across the row, with a
//          short bright chime (kept for the reward), bigger for 2–4 lines; a tetris adds a low thump.
import { soundLab, soundOn } from "../../core/sfx";
import { add, burst, contact, dcBlock, edges, impact, layer, norm, resonate, rng, zeros, type Mono } from "../../core/foley";

const kit = soundLab.kit;
const click = (sr: number, r: () => number, f = 3200, body = 900) => layer(sr, [
  [norm(impact(sr, 0.00015, [[f, 0.015, 1], [f * 1.6, 0.012, 0.6], [f * 2.3, 0.008, 0.3]], 0.04, r, 0.05), 1), 0, 0.7],
  [norm(resonate(contact(sr, 0.0006), sr, [[body, 0.02, 1]], 0.04), 1), 0, 0.22],
]);
const shift = (seed: number) => (sr: number) => edges(click(sr, rng(seed)), sr, 0.0001, 0.005);
const rotate = (seed: number) => (sr: number) => { const r = rng(seed); return edges(layer(sr, [[click(sr, r, 2800, 800), 0, 0.8], [click(sr, r, 3600, 1050), 0.012, 0.6]]), sr, 0.0001, 0.005); };
const thock = (sr: number, r: () => number, heavy: number) => layer(sr, [
  [norm(impact(sr, 0.0006 + heavy * 0.0004, [[480, 0.05, 1], [1100, 0.04, 0.7], [2300, 0.03, 0.4], [3700, 0.015, 0.2]], 0.15, r, 0.04), 1), 0, 0.8],
  [norm(resonate(contact(sr, 0.003), sr, [[180, 0.05 + heavy * 0.04, 1], [360, 0.04, 0.4]], 0.2), 1), 0, 0.3 + heavy * 0.35],
]);
const lock = (seed: number) => (sr: number) => edges(dcBlock(thock(sr, rng(seed), 0), sr, 50), sr);
const drop = (seed: number) => (sr: number) => {
  const r = rng(seed);
  const swish = norm(burst(sr, r, 0.09, "bp", (k) => 3200 - 2400 * k, 0.8, 0.02, 0.03), 1);
  return edges(dcBlock(layer(sr, [[swish, 0, 0.3], [thock(sr, r, 1), 0.06, 1]]), sr, 40), sr);
};
const hold = (seed: number) => (sr: number) => { const r = rng(seed); return edges(layer(sr, [[norm(burst(sr, r, 0.1, "bp", 1800, 0.7, 0.03, 0.03), 1), 0, 0.3], [click(sr, r, 2600, 700), 0.07, 0.8]]), sr); };
const clear = (n: number) => (sr: number): Mono => {
  const r = rng(40 + n), sec = 0.5 + n * 0.12, out = zeros(sr, sec);
  const span = 0.13 + 0.03 * n;
  for (let row = 0; row < n; row++) for (let c = 0; c < 10; c++) add(out, click(sr, r, 2600 + 900 * r(), 700 + 400 * r()), sr, (c / 10) * span + row * 0.025 + r() * 0.01, 0.5 + 0.3 * r());
  const notes = [[1568], [1568, 2093], [1568, 2093, 2637], [1319, 1568, 2093, 2637]][n - 1];
  notes.forEach((f, k) => add(out, norm(resonate(contact(sr, 0.0004), sr, [[f, 0.4, 1], [f * 2, 0.15, 0.2], [f * 3.01, 0.06, 0.06]], 0.5), 1), sr, span * 0.6 + k * 0.06, 0.32));
  if (n === 4) add(out, norm(resonate(contact(sr, 0.006), sr, [[70, 0.25, 1], [140, 0.15, 0.5]], 0.5), 1), sr, 0, 0.6);
  return edges(out, sr, 0.0001, 0.05);
};
let defined = false, dropAt = 0;
function define(): void {
  if (defined) return;
  defined = true;
  kit.define("tt.shift", [0, 1, 2].map((i) => shift(11 + i)), { loud: -24 });
  kit.define("tt.rotate", [0, 1].map((i) => rotate(21 + i)), { loud: -22 });
  kit.define("tt.lock", [0, 1, 2].map((i) => lock(31 + i)), { loud: -18 });
  kit.define("tt.drop", [0, 1].map((i) => drop(41 + i)), { loud: -15 });
  kit.define("tt.hold", [hold(51)], { loud: -21 });
  for (let n = 1; n <= 4; n++) kit.define(`tt.clear${n}`, clear(n), { loud: -15 + n * 0.5 });
}
const play = (name: string, vol: number, gap: number, vary = 0.04) => { if (!soundOn()) return; define(); kit.play(name, { vol, rate: 1 + (Math.random() - 0.5) * vary, send: 0.15 }, gap); };
export const tts = {
  shift: () => play("tt.shift", 0.45, 35),
  rotate: () => play("tt.rotate", 0.5, 40),
  hold: () => play("tt.hold", 0.5, 100),
  lock: () => { if (performance.now() - dropAt > 80) play("tt.lock", 0.55, 50); },
  drop: () => { dropAt = performance.now(); play("tt.drop", 0.7, 60); },
  clear: (n: number) => play(`tt.clear${Math.max(1, Math.min(4, n))}`, 0.62, 120, 0),
  warm: () => { if (soundOn() && kit.ctx) { define(); kit.warmIdle(["tt.shift", "tt.rotate", "tt.lock", "tt.drop", "tt.hold", "tt.clear1", "tt.clear2", "tt.clear3", "tt.clear4"]); } },
};
export const tetrisLab = { shift, rotate, lock, drop, hold, clear };
