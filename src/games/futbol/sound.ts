// Football foley: a five-a-side match in a small stadium with boarded sides.
//
// Everything is synthesised (no samples) on Meydan's shared kit, so it follows the same mute switch,
// volume, iOS unlock and limiter as every other effect. What each sound is modelled on:
//
//  ball      an inflated leather ball: a low body thump from the contact force (boot contact ~7–14 ms),
//            the shell/cavity ring (first acoustic modes of a 22 cm sphere ≈ 1.0 and 2.2 kHz, heavily
//            damped), a leather "slap" transient (boot laces on panel) and a brush of grass.
//            pass < shot in force, brightness (shorter effective contact) and ring; touches are soft.
//  bounce    grass: dull thud + blade rustle.  board: the ball's thump plus the panel's low modes
//            (170–1250 Hz, T60 ~0.1 s) and a short rattle of the board in its frame.
//  post/bar  a hollow aluminium goal frame: free-beam bending modes (1 : 2.76 : 5.40 : 8.93) with
//            slightly detuned pairs that beat, T60 ≈ 0.7 s, struck softly by the ball (low modes win).
//  net       nylon mesh: a bright 1.5–7 kHz swish with irregular snap grains, the ball's thud in the
//            net and a few metal hook rattles.
//  whistle   an Acme-style pea whistle: ~3 kHz carrier, the pea's 25–35 Hz (irregular) trill as deep AM
//            plus ±120 Hz FM, breath noise, weak 2nd/3rd harmonics, a tongued onset with a pitch rise,
//            stands' slap echoes. Short for kick-off/fouls, one long for half-time, short-short-long at
//            full time.
//  keeper    catch = two latex-palm slaps a few ms apart closing on the ball's thump; parry = one hard
//            glove/fist thwack with shell ring.
//  tackles   slide: body thud + a 0.5 s decelerating turf scrape (band sweep down, grass-tear crackles);
//            poke: boot-on-ball + shin knock.
//  crowd     many synthetic voices through vowel formants (see core/foley.ts): a murmur bed of babbling
//            talkers, an "excitement" layer of sustained shouting that swells as play nears a goal,
//            "ooh" on near misses (vowel /u/, pitch rises then falls), a goal roar (shouted /a/→/e/,
//            f0 250–380 Hz) melting into applause, fans' finger whistles + boos for jeers, and sparse
//            individual shouts and claps scheduled at random so the bed never repeats audibly.
//            Crowd layers sit under ~3 kHz and duck briefly under ball sounds, so the ball always reads.
import { soundLab, soundOn } from "../../core/sfx";
import {
  Bed, StereoBank, add, adExp, applause2, between, burst, contact, crowd, crowd2, debris, dcBlock, echoes, edges, fdn, filt, len, shape,
  gain, impact, layer, norm, onePole, pink, place, resonate, rng, seamless, white, zeros, type Mono, type Stereo, type Vowel,
} from "../../core/foley";

const kit = soundLab.kit;

// ---------------------------------------------------------------------------
// Ball

interface BallHit { tc: number; body: number; shell: number; slap: number; slapF: number; grass: number; sec: number; seed: number }
/**
 * One ball contact. body: the ball's low "pong" (≈200–300 Hz, where a phone speaker still plays) with a
 * sub-octave thump for headphones; shell: the cavity/panel ring; slap: the leather transient; grass: blades.
 */
function ballHit(sr: number, o: BallHit): Mono {
  const r = rng(o.seed), b = o.body * between(r, 0.94, 1.06);
  // the contact pulse's own spectrum would roll the pong off; its length is carried by the mode weights instead
  const soft = Math.min(1, o.tc / 0.013);
  const body = norm(resonate(contact(sr, 0.0015), sr, [[b, 0.04, 1], [b * 0.5, 0.05, 0.3 + 0.25 * soft], [b * 1.93, 0.025, 0.4 * (1.2 - soft)]], o.sec), 1);
  const shell = norm(impact(sr, 0.0006, [[1030, 0.05, 1], [1690, 0.035, 0.6], [2230, 0.04, 0.8], [2950, 0.025, 0.35], [3600, 0.02, 0.2]], o.sec, r, 0.04), 1);
  const slap = norm(burst(sr, r, 0.012, "bp", o.slapF, 0.9, 0.0002, 0.0012), 1);
  const grass = norm(filt(burst(sr, r, 0.14, "hp", 1800, 0.7, 0.004, 0.03), sr, "lp", 6500), 1);
  const out = layer(sr, [[body, 0, 1], [shell, 0.0005, o.shell], [slap, 0, o.slap], [grass, 0, o.grass]]);
  return edges(dcBlock(out, sr, 40), sr, 0.0002, 0.01);
}
const pass = (i: number) => (sr: number) => ballHit(sr, { tc: 0.009, body: 235 + i * 14, shell: 0.4, slap: 0.35, slapF: 2300, grass: 0.05, sec: 0.16, seed: 11 + i });
const shot = (i: number) => (sr: number) => {
  const d = ballHit(sr, { tc: 0.0065, body: 215 + i * 12, shell: 0.8, slap: 0.85, slapF: 2800, grass: 0.07, sec: 0.2, seed: 31 + i });
  // a hard strike is heard off the stands
  return echoes(d, sr, [[0.095, 0.12], [0.2, 0.06]], 1800);
};
const touch = (i: number) => (sr: number) => ballHit(sr, { tc: 0.013, body: 250 + i * 15, shell: 0.12, slap: 0.1, slapF: 1500, grass: 0.06, sec: 0.11, seed: 51 + i });
const header = (i: number) => (sr: number) => ballHit(sr, { tc: 0.008, body: 280 + i * 15, shell: 0.55, slap: 0.3, slapF: 1400, grass: 0, sec: 0.16, seed: 61 + i });
const grassBounce = (i: number) => (sr: number) => ballHit(sr, { tc: 0.012, body: 190 + i * 12, shell: 0.15, slap: 0.06, slapF: 1200, grass: 0.12, sec: 0.14, seed: 71 + i });

/** Ball against the pitch boards: thump + panel modes + frame rattle. */
const board = (i: number) => (sr: number) => {
  const r = rng(91 + i);
  const thump = ballHit(sr, { tc: 0.008, body: 220, shell: 0.45, slap: 0.55, slapF: 1900, grass: 0, sec: 0.2, seed: 95 + i });
  const panel = norm(impact(sr, 0.0012, [[172, 0.14, 0.7], [291, 0.12, 0.8], [463, 0.1, 0.8], [780, 0.08, 0.6], [1240, 0.05, 0.4], [1900, 0.035, 0.25], [2700, 0.02, 0.1]], 0.3, r, 0.05), 1);
  const rattle = norm(debris(sr, r, 0.12, 9, (u) => 0.004 + u * 0.07, 1800, 4200, 20, 0.006), 1);
  return edges(layer(sr, [[thump, 0, 0.8], [panel, 0.001, 0.75], [rattle, 0.003, 0.14]]), sr);
};

/** Aluminium goal frame, struck by the ball. */
const post = (i: number) => (sr: number) => {
  const r = rng(101 + i), f = 640 + i * 45;
  const modes: [number, number, number][] = [
    [f, 0.75, 1], [f * 1.007, 0.7, 0.6], [f * 2.756, 0.55, 0.7], [f * 2.756 * 1.005, 0.5, 0.35],
    [f * 5.404, 0.32, 0.5], [f * 5.404 * 1.004, 0.3, 0.25], [f * 8.933, 0.18, 0.3], [f * 1.87, 0.3, 0.2],
  ];
  const ring = norm(impact(sr, 0.0005, modes, 1.1, r, 0.01), 1);
  const thump = ballHit(sr, { tc: 0.006, body: 230, shell: 0.5, slap: 0.6, slapF: 2600, grass: 0, sec: 0.2, seed: 105 + i });
  return edges(echoes(layer(sr, [[thump, 0, 0.9], [ring, 0.0008, 0.75]]), sr, [[0.11, 0.1]], 2500), sr, 0.0002, 0.05);
};

/** Ball into the net. */
const net = (i: number) => (sr: number) => {
  const r = rng(121 + i), n = Math.floor(0.5 * sr);
  const swish = white(n, r);
  filt(swish, sr, "bp", (k) => 4200 - 2000 * k, 0.6);
  // the mesh snaps taut cell by cell: irregular amplitude grains at ~25–60 Hz
  let g = 0, next = 0;
  for (let j = 0; j < n; j++) {
    if (j >= next) { g = 0.35 + 0.65 * r(); next = j + Math.floor(sr * between(r, 0.012, 0.03)); }
    swish[j] *= g;
  }
  adExp(swish, sr, 0.012, 0.11);
  const thud = ballHit(sr, { tc: 0.014, body: 190, shell: 0.2, slap: 0.1, slapF: 1500, grass: 0, sec: 0.15, seed: 125 + i });
  const hooks = debris(sr, r, 0.35, 7, (u) => 0.03 + u * 0.25, 3000, 6000, 25, 0.01);
  return edges(layer(sr, [[norm(swish, 1), 0, 0.7], [thud, 0.005, 0.55], [norm(hooks, 1), 0, 0.12]]), sr);
};

// ---------------------------------------------------------------------------
// Players and keeper

/** Latex palm slap: a short broadband crack with a body around 1.5–2.5 kHz. */
const palm = (sr: number, r: () => number, f: number) => layer(sr, [
  [norm(burst(sr, r, 0.03, "bp", f, 0.8, 0.0002, 0.004), 1), 0, 1],
  [norm(burst(sr, r, 0.006, "hp", 5000, 0.7, 0.0001, 0.0006), 1), 0, 0.35],
]);
const keeperCatch = (i: number) => (sr: number) => {
  const r = rng(141 + i);
  const thud = ballHit(sr, { tc: 0.007, body: 240, shell: 0.3, slap: 0.25, slapF: 1500, grass: 0, sec: 0.14, seed: 145 + i });
  return edges(layer(sr, [[thud, 0, 0.8], [palm(sr, r, 1700 + i * 150), 0, 0.8], [palm(sr, r, 2100 + i * 100), between(r, 0.006, 0.012), 0.65]]), sr);
};
const parry = (i: number) => (sr: number) => {
  const r = rng(161 + i);
  const thud = ballHit(sr, { tc: 0.005, body: 230, shell: 0.8, slap: 0.8, slapF: 2600, grass: 0, sec: 0.18, seed: 165 + i });
  return edges(echoes(layer(sr, [[thud, 0, 0.8], [palm(sr, r, 1900), 0, 1]]), sr, [[0.1, 0.1]], 2000), sr);
};
/** Slide tackle: body on turf, then a decelerating scrape. */
const slide = (i: number) => (sr: number) => {
  const r = rng(181 + i), sec = 0.55 + i * 0.06, n = Math.floor(sec * sr);
  const scrape = white(n, r);
  filt(scrape, sr, "bp", (k) => 2600 * Math.pow(0.35, k), 0.9, 0, 2);
  // decelerating body: loud start, grass tears stop coming as the player slows
  for (let j = 0; j < n; j++) { const k = j / n; scrape[j] *= Math.min(1, j / (0.02 * sr)) * Math.pow(1 - k, 1.6); }
  const tears = debris(sr, r, sec, 60, (u) => Math.pow(u, 1.8) * sec * 0.85, 2200, 6500, 6, 0.004);
  const thud = norm(resonate(contact(sr, 0.01), sr, [[90, 0.08, 1], [210, 0.05, 0.7], [420, 0.03, 0.3]], 0.25), 1);
  return edges(layer(sr, [[thud, 0, 0.8], [norm(scrape, 1), 0.01, 0.8], [norm(tears, 1), 0.01, 0.25]]), sr);
};
const poke = (i: number) => (sr: number) => {
  const r = rng(201 + i);
  const ball = ballHit(sr, { tc: 0.01, body: 230, shell: 0.3, slap: 0.4, slapF: 2000, grass: 0.2, sec: 0.14, seed: 205 + i });
  const shin = norm(impact(sr, 0.0025, [[640, 0.06, 1], [1480, 0.04, 0.5], [2600, 0.02, 0.2]], 0.1, r), 1);
  const scuff = norm(burst(sr, r, 0.16, "bp", 1800, 0.7, 0.01, 0.04), 1);
  return edges(layer(sr, [[ball, 0, 0.8], [shin, 0.018, 0.4], [scuff, 0.005, 0.3]]), sr);
};
/** Throw-in: two hands letting the ball go (a soft double pat) and the arms' swish. */
const throwIn = (i: number) => (sr: number) => {
  const r = rng(221 + i);
  const swish = norm(filt(adExp(white(Math.floor(0.2 * sr), r), sr, 0.08, 0.04), sr, "bp", 900, 0.8), 1);
  return edges(layer(sr, [[swish, 0, 0.35], [palm(sr, r, 1300), 0.09, 0.45], [palm(sr, r, 1200), 0.1, 0.35]]), sr);
};

// ---------------------------------------------------------------------------
// Referee's pea whistle

function pea(sr: number, sec: number, seed: number, f0 = 3050): Mono {
  const r = rng(seed), n = Math.floor(sec * sr), out = new Float32Array(n);
  const br = white(n, r);
  filt(br, sr, "bp", f0 * 1.2, 0.7);
  let ph = 0, pp = 0, rate = between(r, 26, 34), depth = 0;
  const att = 0.018, rel = 0.05;
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    // the pea rattles irregularly: its rate wanders
    if ((i & 511) === 0) rate = Math.max(22, Math.min(38, rate + (r() - 0.5) * 3));
    pp += rate / sr; if (pp >= 1) pp -= 1;
    const pea = Math.sin(2 * Math.PI * pp);
    const blow = Math.min(1, t / att) * Math.min(1, (sec - t) / rel);
    depth = 0.55 + 0.1 * Math.sin(t * 7);
    const rise = 1 - 0.08 * Math.exp(-t / 0.03) - 0.04 * Math.max(0, 1 - (sec - t) / rel);
    const f = f0 * rise + 120 * pea;
    ph += f / sr; if (ph >= 1) ph -= 1;
    const am = 1 - depth * (0.5 + 0.5 * Math.sign(pea) * Math.pow(Math.abs(pea), 0.6));
    const s = Math.sin(2 * Math.PI * ph) + 0.08 * Math.sin(4 * Math.PI * ph) + 0.025 * Math.sin(6 * Math.PI * ph);
    out[i] = (s * am + br[i] * 0.34 * (0.6 + 0.4 * am)) * blow;
  }
  // tongued onset: "t" of breath
  add(out, gain(burst(sr, r, 0.02, "hp", 3500, 0.7, 0.0005, 0.004), 0.5), sr, 0);
  return out;
}
const whistle = (parts: [number, number][], seed: number, f0 = 3050) => (sr: number) => {
  const sec = Math.max(...parts.map(([at, d]) => at + d)) + 0.05;
  const out = zeros(sr, sec);
  parts.forEach(([at, d], k) => add(out, pea(sr, d, seed + k, f0), sr, at));
  return edges(echoes(out, sr, [[0.11, 0.18], [0.24, 0.09], [0.41, 0.04]], 3500), sr, 0.0005, 0.03);
};

// ---------------------------------------------------------------------------
// Crowd (stereo; rendered at 24 kHz — a stadium crowd has little above 10 kHz)

const CSR = 22050;
/** Adds the stands: a big diffuse FDN tail (t60 ~2 s) fed from the mid signal. */
function stadium([dl, dr]: Stereo, sr: number, wet = 0.5, t60 = 1.9, keepLength = false): Stereo {
  const sum = new Float32Array(dl.length);
  for (let i = 0; i < sum.length; i++) sum[i] = 0.5 * (dl[i] + dr[i]);
  const rv = fdn(sum, sr, t60, 2.6, 3200, keepLength ? 0 : 0.8);
  const n = keepLength ? dl.length : rv[0].length, L = new Float32Array(n), R = new Float32Array(n);
  L.set(dl.subarray(0, n)); R.set(dr.subarray(0, n));
  for (let i = 0; i < n; i++) { L[i] += rv[0][i] * wet; R[i] += rv[1][i] * wet; }
  return [L, R];
}
const mixS = (sr: number, parts: [Stereo, number, number][]): Stereo => [layer(sr, parts.map(([s, at, g]) => [s[0], at, g])), layer(sr, parts.map(([s, at, g]) => [s[1], at, g]))];
const darkS = (x: Stereo, sr: number, f: number): Stereo => [onePole(x[0], sr, f), onePole(x[1], sr, f)];

/** "Ooh": a near miss. Vowel /oo/→/u/, pitch up then down (disappointment), ~1.8 s. */
const ooh = (v: number) => (sr: number): Stereo => {
  const d = crowd2(sr, {
    sec: 2.2, voices: 9, groups: 8, f0: [120, 230], spread: 0.12, breath: 0.35, bright: 1100, seed: 300 + v * 13,
    pitch: (t) => (t < 0.25 ? 0.92 + 0.6 * t : 1.07 - 0.16 * Math.min(1, (t - 0.25) / 1.3)),
    vowel: (t) => ["oo", "u", Math.min(1, t / 0.6)],
    env: (t) => Math.min(1, t / 0.14) * Math.exp(-Math.max(0, t - 0.35) / 0.55),
  });
  return stadium(darkS(d, sr, 3200), sr, 0.5);
};
/** The goal roar: an explosion of shouting (/a/ → /e/), a second surge, then applause. */
const roar = (v: number) => (sr: number): Stereo => {
  const sec = 6.2, s = 400 + v * 17;
  const d = crowd2(sr, {
    sec, voices: 7, groups: 8, f0: [230, 380], spread: 0.18, breath: 0.6, bright: 1900, seed: s,
    pitch: (t) => 1 + 0.08 * Math.exp(-t / 0.6) - 0.1 * Math.min(1, t / 4),
    vowel: (t, g) => (t < 1.4 + g * 0.2 ? ["a", "ae", Math.min(1, t / 1.5)] : ["ae", "e", Math.min(1, (t - 1.4) / 1)]),
    env: (t) => Math.min(1, t / 0.12) * (t < 1.3 ? 1 : t < 2.3 ? 0.9 + 0.1 * Math.sin((t - 1.3) * 3) : 0.9 * Math.exp(-(t - 2.3) / 0.9)),
  });
  const clap = applause2(sr, sec, 240, (t) => (t < 0.9 ? 0 : t < 2.4 ? (t - 0.9) / 1.5 : Math.max(0, 1 - (t - 2.4) / 3.8)), s + 3);
  const rumble = filt(adExp(pink(Math.floor(sec * sr), rng(s + 5)), sr, 0.1, 1.6), sr, "lp", 500);
  return stadium(mixS(sr, [[darkS(d, sr, 3600), 0, 1], [clap, 0, 0.45], [[rumble, rumble], 0, 0.3]]), sr, 0.55, 2.1);
};
/** Applause with a few cheers: saves, kick-off, the end. */
const clapping = (v: number) => (sr: number): Stereo =>
  stadium(applause2(sr, 3.4, 180, (t) => Math.min(1, t / 0.3) * Math.max(0, 1 - Math.max(0, t - 1.2) / 2.1), 500 + v * 11), sr, 0.5);
/** Jeers: fans' finger whistles (2–3.6 kHz, glides) over a low "boo". */
const jeer = (v: number) => (sr: number): Stereo => {
  const s = 600 + v * 19, r = rng(s), sec = 2.6;
  const boo = crowd2(sr, { sec, voices: 8, groups: 6, f0: [95, 150], spread: 0.25, breath: 0.3, seed: s, vowel: () => ["u", "oo", 0.3], env: (t) => Math.min(1, t / 0.3) * Math.exp(-Math.max(0, t - 0.9) / 0.7) });
  const wh: Stereo = [zeros(sr, sec), zeros(sr, sec)];
  for (let k = 0; k < 10; k++) {
    const at = between(r, 0, 0.9), d = between(r, 0.35, 1.2), f0 = between(r, 2000, 3600), n = Math.floor(d * sr), up = r() < 0.5;
    const one = new Float32Array(n);
    let ph = 0;
    for (let j = 0; j < n; j++) {
      const k2 = j / n, f = f0 * (up ? 0.85 + 0.25 * Math.sin(Math.PI * k2) : 1.08 - 0.18 * k2) * (1 + 0.004 * Math.sin((j / sr) * 2 * Math.PI * 6));
      ph += f / sr; if (ph >= 1) ph -= 1;
      one[j] = Math.sin(2 * Math.PI * ph) * Math.sin(Math.PI * k2) * (0.9 + 0.1 * (r() * 2 - 1));
    }
    add(wh[k & 1], one, sr, at, between(r, 0.15, 0.4));
  }
  return stadium(mixS(sr, [[darkS(boo, sr, 2500), 0, 1], [wh, 0, 0.22]]), sr, 0.6);
};
/** One fan shouting somewhere in the stands ("hey!", "hadi!"). */
const SHOUTS: [Vowel, Vowel][] = [["e", "i"], ["a", "i"], ["a", "a"], ["o", "u"], ["e", "a"], ["uh", "a"]];
const shout = (v: number) => (sr: number): Stereo => {
  const r = rng(700 + v * 7), sec = between(r, 0.35, 0.6), [v0, v1] = SHOUTS[v % SHOUTS.length];
  const d = crowd(sr, {
    sec, voices: 1, groups: 1, f0: [220, 320], spread: 0, breath: 0.5, bright: 1700, seed: 700 + v,
    pitch: (t) => 1 + 0.15 * Math.sin(Math.PI * Math.min(1, t / sec)),
    vowel: (t) => [v0, v1, Math.min(1, t / sec)], env: (t) => Math.min(1, t / 0.03) * Math.max(0, Math.min(1, (sec - t) / 0.08)),
  });
  const dry = onePole(d, sr, 2600);
  const rv = fdn(dry, sr, 1.8, 2.6, 2800, 0.8);
  return place(dry, rv, 0.9, between(r, -0.8, 0.8));
};
/** A handful of fans clapping in time (encouragement), 2–3 s. */
const rhythm = (v: number) => (sr: number): Stereo => {
  const r = rng(800 + v * 5), sec = 2.8, out: Stereo = [zeros(sr, sec), zeros(sr, sec)], beat = between(r, 0.42, 0.5);
  for (let p = 0; p < 14; p++) for (let t = 0; t < sec - 0.1; t += beat) {
    const c = gain(burst(sr, r, 0.03, "bp", between(r, 900, 2200), 1.3, 0.0002, 0.005), between(r, 0.3, 1));
    add(out[p & 1], c, sr, t + between(r, -0.02, 0.02), Math.min(1, t / 0.6) * Math.max(0, 1 - Math.max(0, t - 1.8) / 1));
  }
  return stadium(out, sr, 0.8);
};

/**
 * Murmur bed: babbling talkers (vowels changing at syllable rate, 3–5 Hz per talker group), the stands'
 * low rumble and a diffuse stadium tail. Rendered as separate jobs (left talkers, right talkers, rumble,
 * reverb) so no single frame stalls; every layer is made loopable the same way, so their sum loops too.
 */
const SYL: Vowel[] = ["a", "e", "i", "o", "u", "uh", "ae", "oo"];
const BED_SEC = 13.5, BED_FADE = 1.5;
function talkers(sr: number, seed: number, groups = 6, voices = 2, f0: [number, number] = [95, 210]): Mono {
  const r = rng(seed), syl: Vowel[][] = [], rate: number[] = [];
  for (let g = 0; g < groups; g++) { syl.push(Array.from({ length: 80 }, () => SYL[Math.floor(r() * SYL.length)])); rate.push(between(r, 3.2, 5)); }
  const d = crowd(sr, {
    sec: BED_SEC + BED_FADE, voices, groups, f0, spread: 2, breath: 0.3, formants: 2, seed: seed + 1,
    vowel: (t, g) => { const p = t * rate[g], k = Math.floor(p) % 79; return [syl[g][k], syl[g][k + 1], Math.min(1, (p % 1) * 2)]; },
    env: (t) => 0.8 + 0.2 * Math.sin(t * 0.7 + seed),
  });
  return filt(d, sr, "lp", 2600);
}
const loopS = (x: Stereo, sr: number): Stereo => [seamless(dcBlock(x[0], sr), sr, BED_FADE), seamless(dcBlock(x[1], sr), sr, BED_FADE)];
function murmurJobs(sr: number): (() => Stereo | null)[] {
  let L: Mono, R: Mono;
  return [
    () => { L = talkers(sr, 1001); return loopS([L.slice(), new Float32Array(L.length)], sr); },
    () => { R = talkers(sr, 2002); return loopS([new Float32Array(R.length), R.slice()], sr); },
    () => {
      const r = rng(77), n = len(sr, BED_SEC + BED_FADE);
      const lo = (s: number) => { const p = filt(filt(pink(n, r), sr, "lp", 420), sr, "hp", 60); return shape(p, sr, (t) => 0.5 * (0.85 + 0.15 * Math.sin(t * 0.4 + s))); };
      return loopS([lo(0), lo(2)], sr);
    },
    () => { const w = stadium([L, R], sr, 0.5, 1.9, true); for (let i = 0; i < L.length; i++) { w[0][i] -= L[i]; w[1][i] -= R[i]; } return loopS(w, sr); },
  ];
}
/** Excitement layer: sustained collective shouting with slow swells, same job structure. */
function shouting(sr: number, seed: number): Mono {
  const d = crowd(sr, {
    sec: BED_SEC + BED_FADE, voices: 4, groups: 4, f0: [170, 330], spread: 1.2, breath: 0.55, bright: 1600, formants: 2, seed,
    pitch: (t) => 1 + 0.05 * Math.sin(t * 0.9 + seed),
    vowel: (t, g) => [g % 2 ? "a" : "o", g % 3 ? "ae" : "uh", 0.5 + 0.5 * Math.sin(t * 0.35 + g)],
    env: (t) => 0.8 + 0.2 * Math.sin(t * 1.3 + seed),
  });
  filt(d, sr, "lp", 3200);
  const hiss = filt(pink(d.length, rng(seed + 9)), sr, "bp", 1100, 0.6);
  for (let i = 0; i < d.length; i++) d[i] += hiss[i] * 0.2;
  return d;
}
function fervourJobs(sr: number): (() => Stereo | null)[] {
  let L: Mono, R: Mono;
  return [
    () => { L = shouting(sr, 3003); return loopS([L.slice(), new Float32Array(L.length)], sr); },
    () => { R = shouting(sr, 4004); return loopS([new Float32Array(R.length), R.slice()], sr); },
    () => { const w = stadium([L, R], sr, 0.5, 1.9, true); for (let i = 0; i < L.length; i++) { w[0][i] -= L[i]; w[1][i] -= R[i]; } return loopS(w, sr); },
  ];
}

/** Grass rolling: a soft, continuous blade rustle with tiny ticks. 4 s loop. */
function rolling(sr: number, seed: number): Mono {
  const r = rng(seed), sec = 4.6;
  const d = filt(pink(Math.floor(sec * sr), r), sr, "bp", 3200, 0.6);
  const ticks = debris(sr, r, sec, 260, (u) => u * sec, 2500, 7000, 8, 0.0025);
  for (let i = 0; i < d.length; i++) d[i] = d[i] * 0.6 + ticks[i] * 0.5;
  return seamless(d, sr, 0.6);
}

// ---------------------------------------------------------------------------
// Definitions and the public API

let defined = false;
const bank = new StereoBank(kit, soundOn);
const murmur = new Bed(kit, soundOn, murmurJobs, { sr: 22050 });
const fervourBed = new Bed(kit, soundOn, fervourJobs, { sr: 22050 });
const rollBed = new Bed(kit, soundOn, (sr) => [() => rolling(sr, 5005)], { sr: 32000 });

function define(): void {
  if (defined) return;
  defined = true;
  const v4 = (f: (i: number) => (sr: number) => Mono, n = 4) => Array.from({ length: n }, (_, i) => f(i));
  kit.define("fb.pass", v4(pass), { loud: -15 });
  kit.define("fb.shot", v4(shot, 3), { loud: -12 });
  kit.define("fb.touch", v4(touch), { loud: -19 });
  kit.define("fb.header", v4(header, 3), { loud: -15 });
  kit.define("fb.bounce", v4(grassBounce, 3), { loud: -19 });
  kit.define("fb.board", v4(board, 3), { loud: -15 });
  kit.define("fb.post", v4(post, 3), { loud: -13 });
  kit.define("fb.net", v4(net, 3), { loud: -16 });
  kit.define("fb.catch", v4(keeperCatch, 3), { loud: -15 });
  kit.define("fb.parry", v4(parry, 3), { loud: -13 });
  kit.define("fb.slide", v4(slide, 3), { loud: -17 });
  kit.define("fb.poke", v4(poke, 3), { loud: -17 });
  kit.define("fb.throw", v4(throwIn, 2), { loud: -20 });
  kit.define("fb.whistle", [whistle([[0, 0.34]], 1), whistle([[0, 0.3]], 2, 3120)], { loud: -17 });
  kit.define("fb.whistle2", [whistle([[0, 0.2], [0.3, 0.22]], 3)], { loud: -17 }); // foul: a sharp double
  kit.define("fb.whistleLong", whistle([[0, 1.15]], 4, 2980), { loud: -17 });
  kit.define("fb.whistle3", whistle([[0, 0.3], [0.5, 0.3], [1.0, 1.05]], 5), { loud: -17 });
  // crowd: rendered at CSR, so define through the bank with its own rate
  bank.define("ooh", [0, 1, 2].map(ooh), -17, CSR);
  bank.define("roar", [0, 1].map(roar), -14, CSR);
  bank.define("clap", [0, 1].map(clapping), -21, CSR);
  bank.define("jeer", [0, 1].map(jeer), -21, CSR);
  bank.define("shout", [0, 1, 2, 3, 4, 5].map(shout), -27, CSR);
  bank.define("rhythm", [0, 1].map(rhythm), -27, CSR);
}

const play = (name: string, vol: number, gap = 60, pan = 0, rate = 1, send = 0.35) => {
  if (!soundOn()) return;
  define();
  if (kit.play(name, { vol, rate: rate * (1 + (Math.random() - 0.5) * 0.05), pan, send }, gap)) duckCrowd();
};
const crowdOn = (name: string, vol: number, gap: number, rate = 1) => { if (!soundOn()) return; define(); bank.play(name, vol, { gap, rate, send: 0.1 }); };

// ---------- crowd state ----------
let spike = 0; // event-driven excitement (shots, chances), decays
let excite = 0; // smoothed
let nextShout = 0, nextRhythm = 0;
function duckCrowd(): void { murmur.duck(0.16); fervourBed.duck(0.16); }

export interface Atmos {
  /** Ball position as a share of pitch length (0..1) and width (0..1). */
  x: number; y: number;
  /** Ball ground speed (m/s) and height (m). */
  speed: number; z: number;
  /** 0: silent, ~0.4: a demo behind the menu, 1: a live match. */
  level: number;
  /** Seconds since the last frame. */
  dt: number;
  /** Match phase (play, kickoff, goal, half, full…). */
  phase?: string;
}
/** Call every frame: drives the crowd bed, its swells and the ball's rolling. */
function atmos(a: Atmos): void {
  if (!soundOn() || !kit.ctx) return;
  define();
  const dt = Math.min(0.1, Math.max(0, a.dt));
  // the crowd rises as the ball nears either goal (and the more central it is)
  const toGoal = Math.max(0, Math.abs(a.x - 0.5) * 2 - 0.45) / 0.55;
  const central = 1 - Math.min(1, Math.abs(a.y - 0.5) * 2);
  const phaseBoost = a.phase === "goal" ? 0.5 : a.phase === "half" || a.phase === "full" ? -0.4 : 0;
  const target = Math.max(0, Math.min(1, Math.pow(toGoal, 1.4) * (0.55 + 0.45 * central) * 0.75 + spike + phaseBoost));
  excite += (target - excite) * Math.min(1, dt * (target > excite ? 2.2 : 0.6));
  spike = Math.max(0, spike - dt * 0.35);
  const L = a.level;
  murmur.update(L * (0.5 - 0.16 * excite), { lp: 2600 + 1200 * excite, tc: 0.4 });
  fervourBed.update(L * 0.62 * Math.pow(excite, 1.3), { lp: 1800 + 2400 * excite, tc: 0.25 });
  const onGround = a.z < 0.15 && a.speed > 0.6 && (a.phase === "play" || a.phase === "kickoff");
  rollBed.update(onGround ? L * Math.min(0.22, a.speed * 0.016) : 0, { rate: 0.85 + Math.min(0.4, a.speed * 0.02), tc: 0.06 });
  // sparse, random individual voices and claps, so the bed never sounds like a loop
  const now = performance.now();
  if (L > 0.3 && murmur.ready) {
    if (!nextShout) nextShout = now + 2000 + Math.random() * 4000;
    if (now > nextShout) { bank.play("shout", L * (0.35 + Math.random() * 0.4), { gap: 800, rate: 0.92 + Math.random() * 0.16 }); nextShout = now + 2500 + Math.random() * 7000 * (1 - excite * 0.6); }
    if (!nextRhythm) nextRhythm = now + 12000 + Math.random() * 15000;
    if (now > nextRhythm) { if (a.phase === "play" && excite < 0.35) bank.play("rhythm", L * 0.5, { gap: 5000 }); nextRhythm = now + 15000 + Math.random() * 25000; }
  }
}

const speedPan = (pan: number) => Math.max(-0.7, Math.min(0.7, pan));
export const fbs = {
  /** A pass / clearance; v = ball speed (m/s). */
  kick: (v: number, pan = 0) => play("fb.pass", Math.min(0.8, 0.3 + v * 0.028), 45, speedPan(pan), 1.06 - Math.min(0.1, v * 0.004)),
  /** A shot: the hardest strike; also lifts the crowd. */
  shot: (pan = 0) => { play("fb.shot", 0.85, 70, speedPan(pan), 0.97 + Math.random() * 0.06); spike = Math.max(spike, 0.55); },
  /** Dribble touch / first touch; v = ball speed. */
  touch: (v = 5, pan = 0) => play("fb.touch", Math.min(0.55, 0.16 + v * 0.025), 70, speedPan(pan)),
  header: (v = 10, pan = 0) => play("fb.header", Math.min(0.8, 0.35 + v * 0.025), 70, speedPan(pan)),
  /** A cross: a lofted strike (pass body, more air). */
  cross: (pan = 0) => { play("fb.pass", 0.7, 60, speedPan(pan), 0.95); spike = Math.max(spike, 0.3); },
  /** Ball bounce; board = it hit the side boards rather than the grass. */
  bounce: (v: number, pan = 0, boardHit = false) => boardHit
    ? play("fb.board", Math.min(0.75, 0.15 + v * 0.035), 60, speedPan(pan), 0.95 + Math.random() * 0.1)
    : play("fb.bounce", Math.min(0.5, 0.1 + v * 0.03), 60, speedPan(pan)),
  /** The ball hits the post or the bar; the crowd gasps. */
  post: (v = 12, pan = 0) => { play("fb.post", Math.min(0.9, 0.45 + v * 0.03), 150, speedPan(pan)); spike = Math.max(spike, 0.6); },
  net: (v = 12) => play("fb.net", Math.min(0.75, 0.35 + v * 0.02), 200),
  /** Keeper holds the ball. */
  catch: (pan = 0) => play("fb.catch", 0.62, 90, speedPan(pan)),
  /** Keeper parries / punches; v = shot speed. */
  save: (v = 12, pan = 0) => { play("fb.parry", Math.min(0.85, 0.4 + v * 0.025), 90, speedPan(pan)); },
  slide: (pan = 0) => play("fb.slide", 0.55, 200, speedPan(pan)),
  /** A poke / standing tackle. */
  tackle: (pan = 0) => play("fb.poke", 0.5, 120, speedPan(pan)),
  throwIn: (pan = 0) => play("fb.throw", 0.5, 300, speedPan(pan)),
  /** Kick-off / restart: one short blast. */
  whistle: () => play("fb.whistle", 0.6, 400, 0, 1, 0.5),
  kickoffWhistle: () => play("fb.whistle", 0.6, 400, 0, 1, 0.5),
  /** Foul / free kick: a sharp double blast. */
  foulWhistle: () => play("fb.whistle2", 0.62, 400, 0, 1, 0.5),
  /** Corner / goal kick: one short blast, a touch softer. */
  cornerWhistle: () => play("fb.whistle", 0.45, 400, 0, 1.02, 0.5),
  /** Half-time: one long blast. */
  halfTime: () => play("fb.whistleLong", 0.6, 1500, 0, 1, 0.5),
  /** Full time: short, short, long. */
  fullTime: () => { play("fb.whistle3", 0.6, 1500, 0, 1, 0.5); setTimeout(() => crowdOn("clap", 0.6, 3000), 1600); },
  // crowd
  ooh: () => { crowdOn("ooh", 0.75, 1400); spike = Math.max(spike, 0.35); },
  roar: () => { crowdOn("roar", 0.9, 2500); spike = 1; },
  applause: () => crowdOn("clap", 0.6, 1800),
  jeer: () => crowdOn("jeer", 0.5, 4000),
  /** The crowd senses a chance (through ball, cross, one-on-one): amount 0..1. */
  crowdBuildUp: (amount = 0.5) => { spike = Math.max(spike, Math.min(1, amount)); },
  /** Call every frame from the view. */
  atmos,
  /** Stops the beds at once (leaving the game). */
  stop: () => { murmur.stop(0.1); fervourBed.stop(0.1); rollBed.stop(0.05); spike = 0; excite = 0; nextShout = nextRhythm = 0; },
  /** Renders buffers ahead of time, so the first goal doesn't stutter. */
  warm: () => {
    if (!soundOn() || !kit.ctx) return;
    define();
    kit.warmIdle(["fb.pass", "fb.shot", "fb.touch", "fb.bounce", "fb.board", "fb.whistle", "fb.net", "fb.post", "fb.catch", "fb.parry", "fb.slide", "fb.poke", "fb.header", "fb.whistle3", "fb.whistleLong", "fb.whistle2"]);
    murmur.warm(); fervourBed.warm(); rollBed.warm();
    bank.warm(["ooh", "roar", "clap", "shout", "jeer", "rhythm"]);
  },
};

/** For the offline checks (tests/tools): the raw synth functions. */
export const footballLab = { pass, shot, touch, header, grassBounce, board, post, net, keeperCatch, parry, slide, poke, throwIn, whistle, ooh, roar, clapping, jeer, shout, murmurJobs, fervourJobs, rolling, CSR };
