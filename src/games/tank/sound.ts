// Tank foley, synthesised on Meydan's shared kit (mute switch, volume, iOS unlock, limiter are shared).
//
//  engine    the player's tank: a diesel's firing pulses (≈28 Hz at idle, pitched up by playback rate when
//            moving: each pulse a short low chug of 80/165 Hz resonances plus exhaust noise), a gear whine
//            and, while moving, the tracks: link impacts at ~14/s (small steel plate modes) with the odd
//            squeak. Both are seamless loops driven live (level, rate) by the tank's motion.
//  cannon    muzzle blast: a broadband crack, a low 60–250 Hz boom, a short down-sweeping roar, the breech
//            clanking ~60 ms later, and the battlefield's slapback echo. Enemy guns: the same, further away
//            (duller, no crack, more echo).
//  impacts   brick: crack + chunk thud + chips and gravel + dust (core/foley `crumble`). steel: ricochet —
//            inharmonic steel-plate ring, sparks and sometimes a whine. armour hit: a heavier, lower plate.
//  blasts    tanks: `blast` (crack, 45–55 Hz body, rumble, down-sweeping fireball, metal debris landing);
//            the base and the titan: a bigger, longer one.
//  pick-ups  grounded but still "game": an ammo-crate latch and a short bright ping; an extra life adds a
//            third note; the shovel (fortify) is three steel plates dropped into place; the freeze is a
//            crackle of ice (granular glassy clicks) over a soft low whump; a power-up appearing is a
//            two-blip radio call; the titan's arrival is a horn klaxon, its rage an engine roaring up.
import { soundLab, soundOn } from "../../core/sfx";
import {
  Bed, add, adExp, between, blast, brown, burst, contact, crumble, dcBlock, debris, echoes, edges, filt, impact, layer, norm, onePole,
  pickupChime, pink, resonate, rng, seamless, soft, steelHit, white, zeros, type Mono,
} from "../../core/foley";

const kit = soundLab.kit;

/** Cannon: far = 0 (yours) … 1 (across the map). */
const cannon = (seed: number, far: number) => (sr: number): Mono => {
  const r = rng(seed);
  const crack = norm(burst(sr, r, 0.02, "hp", 1200, 0.7, 0.0001, 0.0018), 1);
  const boom = norm(resonate(contact(sr, 0.002), sr, [[62, 0.22, 1], [118, 0.16, 0.8], [240, 0.08, 0.5]], 0.5), 1);
  const roar = pink(Math.floor(0.4 * sr), r);
  filt(roar, sr, "bp", (k) => 1800 * Math.exp(-k * 3.5) + 180, 0.6);
  adExp(roar, sr, 0.002, 0.07);
  const breech = norm(impact(sr, 0.0003, [[1850, 0.1, 1], [2900, 0.08, 0.7], [4100, 0.05, 0.4], [960, 0.08, 0.5]], 0.2, r), 1);
  let d = layer(sr, [[crack, 0, 0.9 * (1 - far)], [boom, 0, 1], [norm(roar, 1), 0, 0.8], [breech, between(r, 0.05, 0.07), 0.25 * (1 - far)]]);
  d = soft(norm(d, 1), 1.4);
  if (far) onePole(d, sr, 2600);
  return edges(dcBlock(echoes(d, sr, [[0.17, 0.12 + 0.12 * far], [0.36, 0.06 + 0.06 * far]], 900), sr, 35), sr, 0.0001, 0.05);
};
/** Shell on armour that holds: a thick plate, lower and shorter than a steel wall. */
const armour = (seed: number) => (sr: number): Mono => {
  const r = rng(seed);
  const plate = norm(impact(sr, 0.0004, [[420, 0.22, 1], [690, 0.2, 0.8], [1130, 0.15, 0.6], [1780, 0.1, 0.45], [2600, 0.07, 0.3]], 0.35, r, 0.04), 1);
  const thump = norm(resonate(contact(sr, 0.003), sr, [[95, 0.12, 1], [180, 0.08, 0.5]], 0.25), 1);
  const spark = norm(debris(sr, r, 0.1, 25, (u) => u * u * 0.08, 4000, 8000, 2, 0.002), 1);
  return edges(dcBlock(layer(sr, [[plate, 0, 1], [thump, 0, 0.7], [spark, 0, 0.2]]), sr, 40), sr);
};
/** Shovel: three steel plates dropped into place around the base. */
const fortify = (seed: number) => (sr: number): Mono => {
  const r = rng(seed), out = zeros(sr, 0.8);
  [0, 0.13, 0.27].forEach((t, k) => add(out, steelHit(sr, seed + k, between(r, 700, 900), 0.22), sr, t, 0.8 - k * 0.1));
  return out;
};
/** Freeze: ice crackling over a soft low whump, then a glassy shimmer fading. */
const freeze = (seed: number) => (sr: number): Mono => {
  const r = rng(seed), sec = 1.1;
  const whump = norm(resonate(contact(sr, 0.01), sr, [[110, 0.2, 1], [230, 0.12, 0.4]], 0.4), 1);
  const ice = norm(debris(sr, r, sec, 140, (u) => Math.pow(u, 1.6) * (sec - 0.1), 2500, 9000, 12, 0.004, (t) => Math.exp(-t / 0.35)), 1);
  const air = white(Math.floor(sec * sr), r);
  filt(air, sr, "bp", (k) => 7000 - 4000 * k, 1.2);
  adExp(air, sr, 0.03, 0.25);
  return edges(layer(sr, [[whump, 0, 0.6], [ice, 0, 0.7], [norm(air, 1), 0, 0.15]]), sr);
};
/** A power-up appears: a two-blip radio call through a small speaker. */
const radio = (seed: number) => (sr: number): Mono => {
  const r = rng(seed), out = zeros(sr, 0.35);
  for (const [t, f] of [[0, 1320], [0.11, 1660]] as [number, number][]) {
    const n = Math.floor(0.07 * sr), b = new Float32Array(n);
    for (let i = 0; i < n; i++) b[i] = (Math.sin((2 * Math.PI * f * i) / sr) > 0 ? 1 : -1) * Math.min(1, i / 40, (n - i) / 80);
    add(out, b, sr, t, 0.5);
  }
  const hiss = white(out.length, r);
  filt(hiss, sr, "bp", 2500, 0.7);
  adExp(hiss, sr, 0.005, 0.12);
  add(out, hiss, sr, 0, 0.08);
  filt(out, sr, "bp", 1500, 0.9); // the radio's little speaker
  return edges(out, sr);
};
/** The titan arrives: three honks of a vehicle klaxon (buzzing reed through a horn). */
const klaxon = (seed: number) => (sr: number): Mono => {
  const r = rng(seed), out = zeros(sr, 1.6);
  for (let k = 0; k < 3; k++) {
    const n = Math.floor(0.36 * sr), b = new Float32Array(n);
    let ph = 0;
    for (let i = 0; i < n; i++) {
      const t = i / sr, f = 310 * (1 + 0.05 * Math.min(1, t / 0.05)) * (1 + 0.004 * (r() - 0.5));
      ph += f / sr; if (ph >= 1) ph -= 1;
      b[i] = (ph < 0.3 ? 1 : -0.43) * Math.min(1, t / 0.02) * Math.min(1, (0.36 - t) / 0.04);
    }
    filt(b, sr, "peak", 950, 2, 9); filt(b, sr, "peak", 2100, 2.5, 6); filt(b, sr, "lp", 5000);
    add(out, b, sr, k * 0.46, 0.5);
  }
  return edges(echoes(out, sr, [[0.22, 0.15]], 1500), sr);
};
/** Titan's rage: its engine roaring up (a low sawtooth firing rate sweeping 35 → 85 Hz, gritty). */
const roarUp = (seed: number) => (sr: number): Mono => {
  const r = rng(seed), sec = 1.3, n = Math.floor(sec * sr), d = new Float32Array(n);
  let ph = 0;
  for (let i = 0; i < n; i++) { const k = i / n, f = 35 + 50 * Math.sin((Math.PI / 2) * Math.min(1, k * 1.4)); ph += f / sr; if (ph >= 1) ph -= 1; d[i] = (2 * ph - 1) * (1 + 0.3 * (r() - 0.5)); }
  filt(d, sr, "lp", 1600);
  const ex = brown(n, r); filt(ex, sr, "lp", 300);
  const out = layer(sr, [[norm(d, 1), 0, 1], [norm(ex, 1), 0, 0.5]]);
  for (let i = 0; i < n; i++) out[i] *= Math.min(1, i / (0.08 * sr)) * Math.min(1, (n - i) / (0.35 * sr));
  return edges(soft(out, 2.2), sr);
};

/** Diesel idle: firing pulses at 28 Hz (exactly 56 per 2 s, so the loop is seamless), exhaust, gear whine. */
function diesel(sr: number): Mono {
  const r = rng(91), sec = 2, fire = 28, n = Math.floor(sec * sr), exc = new Float32Array(n);
  for (let k = 0; k < sec * fire; k++) {
    const i0 = Math.floor(((k + (r() - 0.5) * 0.08) / fire) * sr), a = 0.7 + 0.3 * r() * (k % 2 ? 0.8 : 1);
    for (let j = 0; j < 90 && i0 + j < n; j++) if (i0 + j >= 0) exc[i0 + j] += (r() * 2 - 1) * a * Math.exp(-j / 25) + a * 0.5 * Math.exp(-j / 12);
  }
  // each firing also knocks (diesel clatter ~1.2–2.5 kHz): what makes an engine audible on a small speaker
  const chug = resonate(exc, sr, [[82, 0.06, 1], [165, 0.04, 0.6], [330, 0.02, 0.25], [1250, 0.012, 0.35], [2400, 0.008, 0.2]], sec);
  const exhaust = pink(n, r); filt(exhaust, sr, "lp", 480);
  const whine = new Float32Array(n);
  for (let i = 0; i < n; i++) whine[i] = Math.sin((2 * Math.PI * 420 * i) / sr) * (0.8 + 0.2 * Math.sin((2 * Math.PI * 0.5 * i) / sr));
  const out = new Float32Array(n);
  const c = norm(chug, 1), e = norm(exhaust, 1);
  for (let i = 0; i < n; i++) out[i] = c[i] + e[i] * 0.35 + whine[i] * 0.03;
  // wrap the pulses' tails around the loop point
  return seamless(layer(sr, [[out, 0, 1], [out.slice(0, Math.floor(0.3 * sr)), sec, 1]]), sr, 0.3);
}
/** Tracks: link impacts (steel), sprocket grind, the odd squeak. 2 s loop. */
function tracks(sr: number): Mono {
  const r = rng(92), sec = 2.3, n = Math.floor(sec * sr), out = new Float32Array(n);
  const rate = 14;
  for (let t = 0; t < sec; t += 1 / rate) {
    const f = between(r, 1100, 1700);
    add(out, impact(sr, 0.0005, [[f, 0.05, 1], [f * 1.8, 0.04, 0.6], [f * 2.9, 0.03, 0.4], [f * 0.45, 0.04, 0.5]], 0.08, r), sr, t + (r() - 0.5) * 0.01, between(r, 0.4, 1));
  }
  const grind = pink(n, r); filt(grind, sr, "bp", 900, 0.7);
  for (let i = 0; i < n; i++) out[i] = out[i] * 0.7 + grind[i] * 0.5;
  for (let k = 0; k < 2; k++) {
    const at = between(r, 0.2, sec - 0.6), m = Math.floor(0.25 * sr), sq = new Float32Array(m);
    let ph = 0;
    const f0 = between(r, 900, 1400);
    for (let i = 0; i < m; i++) { const q = i / m; ph += (f0 * (1 + 0.15 * Math.sin(q * 9))) / sr; sq[i] = Math.sin(2 * Math.PI * ph) * Math.sin(Math.PI * q) * (0.7 + 0.3 * (r() - 0.5)); }
    add(out, sq, sr, at, 0.06);
  }
  return seamless(out, sr, 0.3);
}

let defined = false;
const engine = new Bed(kit, soundOn, (sr) => [() => diesel(sr)], { sr: 22050 });
const treads = new Bed(kit, soundOn, (sr) => [() => tracks(sr)], { sr: 32000 });
function define(): void {
  if (defined) return;
  defined = true;
  kit.define("tk.fire", [0, 1, 2].map((i) => cannon(11 + i, 0)), { loud: -13 });
  kit.define("tk.fireFar", [0, 1, 2].map((i) => cannon(21 + i, 1)), { loud: -17 });
  kit.define("tk.brick", [0, 1, 2, 3].map((i) => (sr: number) => crumble(sr, 31 + i, 0.8)), { loud: -16 });
  kit.define("tk.steel", [0, 1, 2].map((i) => (sr: number) => steelHit(sr, 41 + i, 1250 + i * 90, 0.3, i === 1)), { loud: -17 });
  kit.define("tk.armour", [0, 1].map((i) => armour(51 + i)), { loud: -15 });
  kit.define("tk.boom", [0, 1, 2].map((i) => (sr: number) => blast(sr, { size: 1, debris: "metal", seed: 61 + i })), { loud: -11 });
  kit.define("tk.big", [0, 1].map((i) => (sr: number) => blast(sr, { size: 2, debris: "stone", seed: 71 + i })), { loud: -10 });
  kit.define("tk.pick", [(sr) => pickupChime(sr, 81)], { loud: -17 });
  kit.define("tk.life", [(sr) => pickupChime(sr, 82, [1568, 1976, 2637], 0.08)], { loud: -17 });
  kit.define("tk.radio", [radio(83)], { loud: -22 });
  kit.define("tk.fort", [fortify(84)], { loud: -16 });
  kit.define("tk.freeze", [freeze(85)], { loud: -17 });
  kit.define("tk.klaxon", [klaxon(86)], { loud: -17 });
  kit.define("tk.rage", [roarUp(87)], { loud: -14 });
}
const play = (name: string, vol: number, gap = 60, pan = 0, vary = 0.05) => {
  if (!soundOn()) return;
  define();
  kit.play(name, { vol, rate: 1 + (Math.random() - 0.5) * vary, pan, send: 0.2 }, gap);
};
export const tks = {
  fire: (pan = 0) => play("tk.fire", 0.62, 60, pan),
  fireFar: (pan = 0) => play("tk.fireFar", 0.3, 110, pan, 0.08),
  brick: (pan = 0) => play("tk.brick", 0.5, 50, pan, 0.1),
  steel: (pan = 0) => play("tk.steel", 0.45, 60, pan, 0.08),
  armour: (pan = 0) => play("tk.armour", 0.55, 60, pan),
  boom: (pan = 0) => play("tk.boom", 0.8, 90, pan, 0.08),
  big: () => play("tk.big", 0.95, 300, 0, 0.04),
  pick: () => play("tk.pick", 0.5, 120, 0, 0),
  life: () => play("tk.life", 0.5, 300, 0, 0),
  appear: () => play("tk.radio", 0.4, 300, 0, 0),
  fort: () => play("tk.fort", 0.55, 400, 0, 0.03),
  freeze: () => play("tk.freeze", 0.55, 400, 0, 0.03),
  klaxon: () => play("tk.klaxon", 0.5, 1500, 0, 0),
  rage: () => play("tk.rage", 0.7, 1500, 0, 0),
  /** Every frame: is the player's tank alive / moving (level 0 hides the engine). */
  motor: (alive: boolean, moving: boolean, level = 1) => {
    if (!soundOn()) return;
    engine.update(alive ? level * (moving ? 0.34 : 0.22) : 0, { rate: moving ? 1.32 : 1, lp: moving ? 2400 : 1500, tc: 0.15 });
    treads.update(alive && moving ? level * 0.16 : 0, { rate: 0.95 + Math.random() * 0.02, tc: 0.08 });
  },
  stop: () => { engine.stop(0.1); treads.stop(0.05); },
  warm: () => {
    if (!soundOn() || !kit.ctx) return;
    define();
    kit.warmIdle(["tk.fire", "tk.brick", "tk.steel", "tk.boom", "tk.fireFar", "tk.armour", "tk.pick", "tk.big", "tk.radio", "tk.fort", "tk.freeze", "tk.life", "tk.klaxon", "tk.rage"]);
    engine.warm(); treads.warm();
  },
};
export const tankLab = { cannon, armour, fortify, freeze, radio, klaxon, roarUp, diesel, tracks };
