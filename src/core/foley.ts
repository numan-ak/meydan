// Foley: realistic, physically-modelled building blocks for Meydan's game sounds.
//
// Everything here renders into plain Float32Arrays (mono) or [L, R] pairs (stereo), once, and is then
// replayed from AudioBuffers with a little random variation. The models, in short:
//
//  - impacts:   a contact-force pulse (half sine; its duration Tc is the contact time — 0.3 ms for hard
//               plastic, ~9 ms for a football on a boot) drives a bank of two-pole modal resonators
//               (frequency, T60, amplitude). A short contact rolls the high modes off by itself, exactly
//               like a real soft/hard hit, so "brightness" comes from the physics, not from EQ.
//  - surfaces:  shaped noise (white/pink/brown through RBJ biquads with envelopes and sweeps): grass, cloth,
//               air, fuses, dust;
//  - debris:    granular streams of tiny impacts (brick chunks, gravel, coins, rattles) whose density and
//               pitch follow a physical-ish law (bounce intervals shrinking by the restitution, etc.);
//  - voices:    crowds as many glottal-pulse voices (random f0, jitter, vibrato, staggered onsets) through
//               time-varying vowel formants (Peterson & Barney values) plus breath noise;
//  - applause:  hundreds of clappers (each ~4 Hz, 3–8 ms cupped-hand bursts with a 0.9–2.5 kHz resonance);
//  - spaces:    a small feedback-delay-network reverb (stadium stands, rooms) and slap echoes, baked in.
//
// Runtime helpers: `Bed` (a looping ambience with live gain / filter / rate, which fades out by itself
// when the game stops feeding it) and `StereoBank` (wide one-shots such as a crowd's roar).
import { loudNorm, type SoundKit } from "./soundkit";

export type Mono = Float32Array;
export type Stereo = [Float32Array, Float32Array];

// ---------------------------------------------------------------------------
// Random numbers (seeded, so variants are reproducible and tests are deterministic)

export function rng(seed: number): () => number {
  let a = (seed * 2654435761) >>> 0 || 1;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
/** A value in [a, b). */
export const between = (r: () => number, a: number, b: number) => a + (b - a) * r();

// ---------------------------------------------------------------------------
// Filters (RBJ cookbook biquads)

export type FType = "lp" | "hp" | "bp" | "peak" | "ls" | "hs" | "notch";
export class BQ {
  b0 = 1; b1 = 0; b2 = 0; a1 = 0; a2 = 0;
  x1 = 0; x2 = 0; y1 = 0; y2 = 0;
  constructor(type?: FType, f?: number, q?: number, sr?: number, gainDb = 0) { if (type && f && q && sr) this.set(type, f, q, sr, gainDb); }
  set(type: FType, f: number, q: number, sr: number, gainDb = 0): this {
    const w = (2 * Math.PI * Math.max(10, Math.min(f, sr * 0.47))) / sr, cs = Math.cos(w), sn = Math.sin(w), al = sn / (2 * q);
    const A = Math.pow(10, gainDb / 40);
    let b0: number, b1: number, b2: number, a0: number, a1: number, a2: number;
    switch (type) {
      case "lp": b0 = (1 - cs) / 2; b1 = 1 - cs; b2 = b0; a0 = 1 + al; a1 = -2 * cs; a2 = 1 - al; break;
      case "hp": b0 = (1 + cs) / 2; b1 = -(1 + cs); b2 = b0; a0 = 1 + al; a1 = -2 * cs; a2 = 1 - al; break;
      case "bp": b0 = al; b1 = 0; b2 = -al; a0 = 1 + al; a1 = -2 * cs; a2 = 1 - al; break;
      case "notch": b0 = 1; b1 = -2 * cs; b2 = 1; a0 = 1 + al; a1 = -2 * cs; a2 = 1 - al; break;
      case "peak": b0 = 1 + al * A; b1 = -2 * cs; b2 = 1 - al * A; a0 = 1 + al / A; a1 = -2 * cs; a2 = 1 - al / A; break;
      case "ls": {
        const s = 2 * Math.sqrt(A) * al;
        b0 = A * (A + 1 - (A - 1) * cs + s); b1 = 2 * A * (A - 1 - (A + 1) * cs); b2 = A * (A + 1 - (A - 1) * cs - s);
        a0 = A + 1 + (A - 1) * cs + s; a1 = -2 * (A - 1 + (A + 1) * cs); a2 = A + 1 + (A - 1) * cs - s; break;
      }
      default: {
        const s = 2 * Math.sqrt(A) * al;
        b0 = A * (A + 1 + (A - 1) * cs + s); b1 = -2 * A * (A - 1 + (A + 1) * cs); b2 = A * (A + 1 + (A - 1) * cs - s);
        a0 = A + 1 - (A - 1) * cs + s; a1 = 2 * (A - 1 - (A + 1) * cs); a2 = A + 1 - (A - 1) * cs - s;
      }
    }
    this.b0 = b0 / a0; this.b1 = b1 / a0; this.b2 = b2 / a0; this.a1 = a1 / a0; this.a2 = a2 / a0;
    return this;
  }
  run(x: number): number {
    const y = this.b0 * x + this.b1 * this.x1 + this.b2 * this.x2 - this.a1 * this.y1 - this.a2 * this.y2;
    this.x2 = this.x1; this.x1 = x; this.y2 = this.y1; this.y1 = y;
    return y;
  }
}

/** Filters a buffer in place. `f` may be a function of time (0..1 across the buffer) for sweeps. */
export function filt(d: Mono, sr: number, type: FType, f: number | ((k: number) => number), q = 0.707, gainDb = 0, order = 1): Mono {
  for (let o = 0; o < order; o++) {
    const b = new BQ();
    const fixed = typeof f === "number";
    if (fixed) b.set(type, f, q, sr, gainDb);
    for (let i = 0; i < d.length; i++) {
      if (!fixed && (i & 63) === 0) b.set(type, (f as (k: number) => number)(i / d.length), q, sr, gainDb);
      d[i] = b.run(d[i]);
    }
  }
  return d;
}
/** One-pole low-pass in place (cheap darkening). */
export function onePole(d: Mono, sr: number, f: number): Mono {
  const a = Math.exp((-2 * Math.PI * f) / sr);
  let y = 0;
  for (let i = 0; i < d.length; i++) { y = d[i] + a * (y - d[i]); d[i] = y; }
  return d;
}

// ---------------------------------------------------------------------------
// Buffers, noise, envelopes

export const len = (sr: number, sec: number) => Math.max(1, Math.ceil(sr * sec));
export const zeros = (sr: number, sec: number) => new Float32Array(len(sr, sec));
/** Adds src into dst at a time offset (seconds), with a gain. Grows nothing: writes past the end are dropped. */
export function add(dst: Mono, src: Mono, sr: number, at = 0, g = 1): Mono {
  const o = Math.round(at * sr);
  const n = Math.min(src.length, dst.length - o);
  for (let i = Math.max(0, -o); i < n; i++) dst[o + i] += src[i] * g;
  return dst;
}
/** Mixes [synth, atSeconds, gain] layers into one buffer as long as the longest. */
export function layer(sr: number, parts: [Mono, number, number][]): Mono {
  const n = Math.max(...parts.map(([d, at]) => Math.round(at * sr) + d.length));
  const out = new Float32Array(n);
  for (const [d, at, g] of parts) add(out, d, sr, at, g);
  return out;
}
export function white(n: number, r: () => number): Mono {
  const d = new Float32Array(n);
  for (let i = 0; i < n; i++) d[i] = r() * 2 - 1;
  return d;
}
/** Pink noise (Paul Kellet's economical filter). */
export function pink(n: number, r: () => number): Mono {
  const d = new Float32Array(n);
  let b0 = 0, b1 = 0, b2 = 0;
  for (let i = 0; i < n; i++) {
    const w = r() * 2 - 1;
    b0 = 0.99765 * b0 + w * 0.099046; b1 = 0.963 * b1 + w * 0.2965164; b2 = 0.57 * b2 + w * 1.0526913;
    d[i] = (b0 + b1 + b2 + w * 0.1848) * 0.2;
  }
  return d;
}
/** Brown (red) noise: rumble. */
export function brown(n: number, r: () => number): Mono {
  const d = new Float32Array(n);
  let y = 0;
  for (let i = 0; i < n; i++) { y = (y + 0.02 * (r() * 2 - 1)) * 0.998; d[i] = y * 3.5; }
  return d;
}
/** Multiplies by an attack (raised cosine) + exponential decay envelope. `tau` is the 1/e time. */
export function adExp(d: Mono, sr: number, attack: number, tau: number, hold = 0): Mono {
  const a = Math.max(1, attack * sr), h = hold * sr;
  for (let i = 0; i < d.length; i++) {
    const e = i < a ? 0.5 - 0.5 * Math.cos((Math.PI * i) / a) : i < a + h ? 1 : Math.exp(-(i - a - h) / (tau * sr));
    d[i] *= e;
  }
  return d;
}
/** Multiplies by an arbitrary envelope e(tSeconds). */
export function shape(d: Mono, sr: number, e: (t: number) => number): Mono {
  for (let i = 0; i < d.length; i++) d[i] *= e(i / sr);
  return d;
}
export function gain(d: Mono, g: number): Mono { for (let i = 0; i < d.length; i++) d[i] *= g; return d; }
export function peak(d: Mono): number { let m = 0; for (let i = 0; i < d.length; i++) m = Math.max(m, Math.abs(d[i])); return m; }
export function norm(d: Mono, p = 0.9): Mono { const m = peak(d); return m > 0 ? gain(d, p / m) : d; }
/** Short fades at both ends (no clicks). */
export function edges(d: Mono, sr: number, fin = 0.0005, fout = 0.01): Mono {
  const a = Math.min(d.length >> 1, Math.floor(fin * sr)), b = Math.min(d.length >> 1, Math.floor(fout * sr));
  for (let i = 0; i < a; i++) d[i] *= i / a;
  for (let i = 0; i < b; i++) d[d.length - 1 - i] *= i / b;
  return d;
}
/** Smooth saturation for dense explosions (keeps crest factor sane). */
export function soft(d: Mono, drive = 1.5): Mono {
  const k = Math.tanh(drive);
  for (let i = 0; i < d.length; i++) d[i] = Math.tanh(d[i] * drive) / k;
  return d;
}
/** Removes DC and sub-sonic drift. */
export const dcBlock = (d: Mono, sr: number, f = 25) => filt(d, sr, "hp", f, 0.707);

// ---------------------------------------------------------------------------
// Impacts: contact pulse -> modal resonator bank

/** Half-sine contact force of duration Tc (seconds), unit area. */
export function contact(sr: number, tc: number, total = tc): Mono {
  const n = Math.max(1, Math.round(tc * sr)), d = new Float32Array(Math.max(n, Math.round(total * sr)));
  const k = Math.PI / (2 * n);
  for (let i = 0; i < n; i++) d[i] = k * Math.sin((Math.PI * (i + 0.5)) / n);
  return d;
}
/** A mode: [frequency Hz, T60 seconds, amplitude]. */
export type Mode = [number, number, number];
/** Drives a bank of two-pole resonators with an excitation; output length `sec`. */
export function resonate(exc: Mono, sr: number, modes: Mode[], sec: number): Mono {
  const n = len(sr, sec), out = new Float32Array(n);
  for (const [f, t60, a] of modes) {
    if (f >= sr * 0.45 || f <= 0) continue;
    const w = (2 * Math.PI * f) / sr, r = Math.exp(-6.9078 / (t60 * sr));
    // Zeros at DC and Nyquist (numerator 1 − z⁻²): the radiated sound follows the surface's velocity,
    // not the force itself, so a long contact pulse must not leak through as a DC bump.
    const a1 = 2 * r * Math.cos(w), a2 = r * r, g = a * 0.5;
    let y1 = 0, y2 = 0, x1 = 0, x2 = 0;
    for (let i = 0; i < n; i++) {
      const x = i < exc.length ? exc[i] : 0;
      const y = a1 * y1 - a2 * y2 + g * (x - x2);
      x2 = x1; x1 = x;
      y2 = y1; y1 = y;
      out[i] += y;
      if (i > exc.length && Math.abs(y) < 1e-7 && Math.abs(y2) < 1e-7) break;
    }
  }
  return out;
}
/** Modal impact: contact time tc (s), modes, rendered length. Partials get ±jit random detune per render. */
export function impact(sr: number, tc: number, modes: Mode[], sec: number, r?: () => number, jit = 0.02): Mono {
  const m = r ? modes.map(([f, t, a]) => [f * (1 + (r() * 2 - 1) * jit), t * (1 + (r() * 2 - 1) * 0.1), a * (1 + (r() * 2 - 1) * 0.15)] as Mode) : modes;
  return resonate(contact(sr, tc), sr, m, sec);
}
/** Noise burst: white noise, band-filtered, with attack + exponential decay. */
export function burst(sr: number, r: () => number, sec: number, type: FType, f: number | ((k: number) => number), q: number, attack: number, tau: number, order = 1): Mono {
  const d = white(len(sr, sec), r);
  filt(d, sr, type, f, q, 0, order);
  return adExp(d, sr, attack, tau);
}

/**
 * Granular debris: `count` tiny impacts scattered in time by `when(k)` (k = 0..1 uniform -> seconds),
 * each a noise grain of 1–`gdur` s ringing at a random frequency in [f0, f1] with quality q.
 */
export function debris(sr: number, r: () => number, sec: number, count: number, when: (u: number) => number, f0: number, f1: number, q: number, gdur: number, level: (t: number) => number = () => 1): Mono {
  const out = zeros(sr, sec);
  for (let i = 0; i < count; i++) {
    const t = when(r());
    if (t >= sec) continue;
    const f = f0 * Math.pow(f1 / f0, r());
    const d = Math.max(0.0015, gdur * (0.3 + 0.7 * r()));
    // A tiny modal ping driven by a noisy contact: sounds like a chip or pebble, not a beep.
    const t60 = Math.min(d * 3, (q * 2.2) / f + d); // q: how long the chip rings, in cycles
    const g = resonate(adExp(white(len(sr, 0.0012), r), sr, 0, 0.0004), sr, [[f, t60, 1], [f * (1.5 + r()), t60 * 0.6, 0.5 * r()]], d * 2.2);
    add(out, g, sr, t, level(t) * (0.35 + 0.65 * r()) * (r() < 0.5 ? -1 : 1));
  }
  return out;
}
/** Bounce train: n impacts whose intervals shrink by the restitution e (a dropped object settling). */
export function bounces(first: number, e: number, n: number): number[] {
  const ts: number[] = [];
  let t = 0, gap = first;
  for (let i = 0; i < n; i++) { ts.push(t); t += gap; gap *= e; if (gap < 0.006) break; }
  return ts;
}

// ---------------------------------------------------------------------------
// Spaces

/** A small 8-line feedback delay network. size ~1 = a room; ~3 = stadium stands. Returns a stereo wet pair. */
export function fdn(src: Mono, sr: number, t60: number, size = 1, damp = 4500, tail = t60): Stereo {
  const base = [0.0297, 0.0371, 0.0411, 0.0437, 0.0483, 0.0533, 0.0597, 0.0631];
  const L = base.map((b) => Math.max(2, Math.round(b * size * sr)));
  const lines = L.map((n) => new Float32Array(n));
  const idx = L.map(() => 0);
  const g = L.map((n) => Math.pow(10, (-3 * n) / (t60 * sr)));
  const a = Math.exp((-2 * Math.PI * damp) / sr);
  const lp = L.map(() => 0);
  const n = src.length + len(sr, tail);
  const out: Stereo = [new Float32Array(n), new Float32Array(n)];
  const y = new Float32Array(8);
  for (let i = 0; i < n; i++) {
    const x = i < src.length ? src[i] : 0;
    let s = 0;
    for (let k = 0; k < 8; k++) { y[k] = lines[k][idx[k]]; s += y[k]; }
    s *= 0.25; // Householder: y - 2/N * sum
    let l = 0, rr = 0;
    for (let k = 0; k < 8; k++) {
      let v = (y[k] - s) * g[k];
      lp[k] = v + a * (lp[k] - v); v = lp[k];
      lines[k][idx[k]] = v + x * 0.35;
      idx[k] = (idx[k] + 1) % L[k];
      if (k & 1) rr += y[k]; else l += y[k];
    }
    out[0][i] = l * 0.5; out[1][i] = rr * 0.5;
  }
  return out;
}
/** Adds slap echoes (stands, walls): [delay s, gain] pairs, each echo darker. */
export function echoes(d: Mono, sr: number, taps: [number, number][], dark = 2500): Mono {
  const extra = Math.max(...taps.map(([t]) => t));
  const out = new Float32Array(d.length + len(sr, extra));
  out.set(d);
  for (const [t, g] of taps) add(out, onePole(d.slice(), sr, dark), sr, t, g);
  return out;
}
/** Mono dry + stereo wet (from fdn) into a stereo pair, with a wet gain and a little width on the dry. */
export function place(dry: Mono, wet: Stereo | null, wetGain: number, pan = 0): Stereo {
  const n = Math.max(dry.length, wet ? wet[0].length : 0);
  const l = new Float32Array(n), r = new Float32Array(n);
  const gl = Math.cos(((pan + 1) * Math.PI) / 4), gr = Math.sin(((pan + 1) * Math.PI) / 4);
  for (let i = 0; i < dry.length; i++) { l[i] = dry[i] * gl * 1.41; r[i] = dry[i] * gr * 1.41; }
  if (wet) for (let i = 0; i < wet[0].length; i++) { l[i] += wet[0][i] * wetGain; r[i] += wet[1][i] * wetGain; }
  return [l, r];
}

// ---------------------------------------------------------------------------
// Voices and crowds

/** Vowel formants [F1, F2, F3] (adult male averages, Peterson & Barney 1952), Hz. */
export const VOWEL = {
  a: [730, 1090, 2440], o: [570, 840, 2410], u: [300, 870, 2240], e: [530, 1840, 2480], i: [270, 2290, 3010],
  ae: [660, 1720, 2410], uh: [520, 1190, 2390], oo: [440, 1020, 2240],
} as const;
export type Vowel = keyof typeof VOWEL;

export interface CrowdOpts {
  sec: number;
  /** Voices per formant group. */
  voices: number;
  /** Formant groups (different vocal tract lengths, timing). */
  groups: number;
  /** Fundamental range, Hz (speech ~100–220, shouting ~220–420). */
  f0: [number, number];
  /** f0 contour multiplier over time (seconds). */
  pitch?: (t: number) => number;
  /** Vowel over time: returns [vowel, nextVowel, mix 0..1]. */
  vowel: (t: number, g: number) => [Vowel, Vowel, number];
  /** Level over time for the whole group (0..1). */
  env: (t: number) => number;
  /** Per-voice onset spread, seconds. */
  spread?: number;
  /** Breath/aspiration noise relative to voice (0..1). Shouting ~0.5. */
  breath?: number;
  /** Glottal spectral tilt corner, Hz (speech ~900, shouting ~1800: a pressed voice is brighter). */
  bright?: number;
  /** Formants to model (2 is enough for a distant murmur; 3 for near voices). */
  formants?: 2 | 3;
  seed: number;
}
/**
 * Many voices through shared vowel formants. Each voice: band-limited-ish glottal pulse (sawtooth with a
 * -12 dB/oct tilt) with its own f0, 5–6 Hz vibrato, jitter and onset; each group has its own tract scale.
 */
export function crowd(sr: number, o: CrowdOpts): Mono { return crowdInto(sr, o, 1)[0]; }
/** The same crowd spread over two channels (alternate groups left/right): width for free. */
export function crowd2(sr: number, o: CrowdOpts): Stereo { return crowdInto(sr, o, 2) as Stereo; }
function crowdInto(sr: number, o: CrowdOpts, chans: number): Mono[] {
  const r = rng(o.seed), n = len(sr, o.sec), outs = Array.from({ length: chans }, () => new Float32Array(n));
  const src = new Float32Array(n), br = new Float32Array(n);
  const tilt = 1 - Math.exp((-2 * Math.PI * (o.bright ?? 900)) / sr);
  const envs = new Float32Array(Math.ceil(n / 64) + 1);
  for (let k = 0; k < envs.length; k++) envs[k] = o.env((k * 64) / sr);
  for (let g = 0; g < o.groups; g++) {
    src.fill(0);
    const scale = between(r, 0.92, 1.22); // men .. women
    const f0s = scale > 1.1 ? 1.6 : 1;
    for (let v = 0; v < o.voices; v++) {
      const f0 = between(r, o.f0[0], o.f0[1]) * f0s, on = (o.spread ?? 0.1) * r(), vib = between(r, 4.5, 6.5), vd = between(r, 0.006, 0.02);
      const amp = between(r, 0.4, 1), life = between(r, 0.7, 1.15);
      const fadeN = Math.floor(0.04 * sr); // each voice fades in over 40 ms from its own onset (no click)
      let ph = r(), lp = 0, jit = 0, inc = 0;
      const start = Math.floor(on * sr);
      for (let i = start; i < n; i++) {
        if (((i - start) & 31) === 0) {
          const t = i / sr, tl = (t - on) / life;
          if (((i - start) & 255) === 0) jit = jit * 0.6 + (r() * 2 - 1) * 0.008;
          inc = (f0 * (o.pitch ? o.pitch(tl) : 1) * (1 + vd * Math.sin(2 * Math.PI * vib * t) + jit)) / sr;
        }
        ph += inc; if (ph >= 1) ph -= 1;
        const saw = 2 * ph - 1;
        lp += tilt * (saw - lp);
        src[i] += lp * amp * (i - start < fadeN ? (i - start) / fadeN : 1);
      }
    }
    // breath (aspiration) through the same tract
    const bl = o.breath ?? 0.25;
    if (bl > 0) { const w = white(n, r); filt(w, sr, "hp", 400); for (let i = 0; i < n; i++) src[i] += w[i] * bl * 0.6 * Math.sqrt(o.voices) * 0.3; }
    // time-varying formants
    const F = [new BQ(), new BQ(), new BQ()], FG = [1, 0.7, 0.35], BW = [90, 110, 160], nf = o.formants ?? 3;
    for (let i = 0; i < n; i++) {
      if ((i & 63) === 0) {
        const t = i / sr, [v0, v1, k] = o.vowel(t, g);
        for (let j = 0; j < nf; j++) {
          const fr = (VOWEL[v0][j] * (1 - k) + VOWEL[v1][j] * k) * scale;
          F[j].set("bp", fr, fr / (BW[j] * scale), sr);
        }
      }
      const x = src[i];
      br[i] = nf === 3 ? F[0].run(x) * FG[0] + F[1].run(x) * FG[1] + F[2].run(x) * FG[2] : F[0].run(x) + F[1].run(x) * 0.8;
    }
    const out = outs[g % chans];
    for (let i = 0; i < n; i++) { const k = i / 64, k0 = k | 0, f = k - k0; out[i] += br[i] * (envs[k0] * (1 - f) + envs[k0 + 1] * f); }
  }
  return outs;
}

/**
 * Applause: `people` clappers, each at ~3.5–5 claps/s with jitter; every clap is a 3–8 ms noise burst
 * through a cupped-hand resonance (0.9–2.5 kHz). density(t) 0..1 says what share is clapping.
 */
export function applause(sr: number, sec: number, people: number, density: (t: number) => number, seed: number): Mono {
  const [l, r] = applause2(sr, sec, people, density, seed);
  for (let i = 0; i < l.length; i++) l[i] += r[i];
  return l;
}
/** Applause, with the clappers spread over two channels. */
export function applause2(sr: number, sec: number, people: number, density: (t: number) => number, seed: number): Stereo {
  const r = rng(seed), outs: Stereo = [zeros(sr, sec), zeros(sr, sec)];
  const G = 4, bank: Mono[] = Array.from({ length: G }, () => zeros(sr, sec)); // cupped .. flat hands
  for (let p = 0; p < people; p++) {
    const rate = between(r, 3.4, 5.2), amp = between(r, 0.3, 1), thr = r(), grp = p % G;
    let t = r() / rate;
    while (t < sec) {
      if (density(t) > thr) {
        const i0 = Math.floor(t * sr), dn = Math.floor(between(r, 0.003, 0.008) * sr), a = amp * between(r, 0.6, 1);
        const b = bank[grp];
        const k = Math.exp(-1 / dn);
        let e = a;
        for (let i = 0; i < dn * 3 && i0 + i < b.length; i++) { b[i0 + i] += (r() * 2 - 1) * e; e *= k; }
      }
      t += (1 / rate) * between(r, 0.85, 1.15);
    }
  }
  const FR = [950, 1350, 1800, 2400];
  bank.forEach((b, g) => { filt(b, sr, "bp", FR[g], 1.4); add(outs[g & 1], b, sr, 0, 1); });
  for (const o of outs) filt(o, sr, "hp", 300);
  return outs;
}

/** Makes a buffer loop seamlessly: renders `sec + fade`, then crossfades the extra tail onto the head. */
export function seamless(d: Mono, sr: number, fade: number): Mono {
  const f = len(sr, fade), n = d.length - f, out = d.slice(0, n);
  for (let i = 0; i < f; i++) {
    const k = i / f, a = Math.sin((k * Math.PI) / 2), b = Math.cos((k * Math.PI) / 2);
    out[i] = d[i] * a + d[n + i] * b;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Analysis (used by the verification harness)

export function rms(d: Mono, from = 0, to = d.length): number { let s = 0; for (let i = from; i < to; i++) s += d[i] * d[i]; return Math.sqrt(s / Math.max(1, to - from)); }
/** Spectral centroid via a Goertzel sweep over log-spaced bands (cheap, good enough for checks). */
export function centroid(d: Mono, sr: number, from = 0, to = d.length): number {
  let num = 0, den = 0;
  for (let f = 40; f < sr / 2.2; f *= 1.12) {
    const w = (2 * Math.PI * f) / sr, c = 2 * Math.cos(w);
    let s1 = 0, s2 = 0;
    for (let i = from; i < to; i++) { const s = d[i] + c * s1 - s2; s2 = s1; s1 = s; }
    const p = s1 * s1 + s2 * s2 - c * s1 * s2;
    num += f * p * f; den += p * f; // weight by bandwidth (∝ f for log spacing)
  }
  return den ? num / den : 0;
}

// ---------------------------------------------------------------------------
// Runtime: stereo one-shots and looping beds on the shared kit

/** Stereo one-shots (crowd reactions): rendered lazily, loudness-matched, played through the kit's effect bus. */
export class StereoBank {
  private defs = new Map<string, { make: ((sr: number) => Stereo)[]; loud: number; sr?: number }>();
  private bufs = new Map<string, AudioBuffer[]>();
  private last = new Map<string, number>();
  constructor(private kit: SoundKit, private on: () => boolean) {}
  /** `sr`: render rate (crowds are fine at 24 kHz and render twice as fast); default the context's. */
  define(name: string, make: ((sr: number) => Stereo) | ((sr: number) => Stereo)[], loud = -16, sr?: number): this {
    this.defs.set(name, { make: Array.isArray(make) ? make : [make], loud, sr });
    return this;
  }
  buffer(name: string, v = -1): AudioBuffer | null {
    const c = this.kit.ctx, d = this.defs.get(name);
    if (!c || !d) return null;
    let list = this.bufs.get(name);
    if (!list) { list = []; this.bufs.set(name, list); }
    const i = v >= 0 ? Math.min(v, d.make.length - 1) : Math.floor(Math.random() * d.make.length);
    if (!list[i]) {
      const rate = d.sr ?? c.sampleRate;
      const [l, r] = d.make[i](rate);
      // loudness from the mid signal, one gain for both sides
      const mid = new Float32Array(l.length);
      for (let k = 0; k < l.length; k++) mid[k] = 0.5 * (l[k] + r[k]);
      const p = Math.max(peak(l), peak(r)), m0 = peak(mid);
      loudNorm(mid, d.loud, rate);
      const g = Math.min(m0 ? peak(mid) / m0 : 1, 0.89 / (p || 1));
      const b = c.createBuffer(2, l.length, rate);
      b.copyToChannel(gain(l, g) as Float32Array<ArrayBuffer>, 0);
      b.copyToChannel(gain(r, g) as Float32Array<ArrayBuffer>, 1);
      list[i] = b;
    }
    return list[i];
  }
  warm(names: string[]): void {
    const todo: [string, number][] = [];
    for (const n of names) { const d = this.defs.get(n); d?.make.forEach((_, i) => todo.push([n, i])); }
    const step = () => { const t = todo.shift(); if (!t) return; this.buffer(t[0], t[1]); setTimeout(step, 40); };
    setTimeout(step, 30);
  }
  /** Plays a stereo one-shot. Returns the gain node (so callers may fade it), or null. */
  play(name: string, vol: number, o: { gap?: number; send?: number; rate?: number; when?: number } = {}): GainNode | null {
    const c = this.kit.ctx, out = this.kit.out;
    if (!this.on() || !c || !out || c.state !== "running") return null;
    const now = performance.now();
    if (now - (this.last.get(name) ?? -1e9) < (o.gap ?? 300)) return null;
    this.last.set(name, now);
    const b = this.buffer(name);
    if (!b) return null;
    const s = c.createBufferSource(), g = c.createGain();
    s.buffer = b;
    s.playbackRate.value = (o.rate ?? 1) * (1 + (Math.random() - 0.5) * 0.03);
    g.gain.value = vol;
    s.connect(g).connect(out);
    const send = this.kit.send;
    if (send && (o.send ?? 0) > 0) { const sg = c.createGain(); sg.gain.value = o.send!; g.connect(sg).connect(send); }
    s.start(c.currentTime + (o.when ?? 0));
    s.onended = () => g.disconnect();
    return g;
  }
}

export interface BedOpts {
  /** Render sample rate (beds are dark and long: 22050 saves time and memory). */
  sr?: number;
  /** Extra low-pass on the bed, Hz (live; `update` may move it). */
  lp?: number;
  send?: number;
}
/**
 * A looping ambience (crowd murmur, air-table blower, tank engine, burning fuse). The game calls
 * `update(level, {lp, rate})` every frame; the bed fades in/out smoothly, renders itself in idle time
 * (layer by layer, so no frame hitch), goes silent when sound is switched off, and stops by itself
 * when nobody has updated it for a while (the game was closed or paused).
 */
export class Bed {
  private src: AudioBufferSourceNode | null = null;
  private g: GainNode | null = null;
  private f: BiquadFilterNode | null = null;
  private buf: AudioBuffer | null = null;
  private rendering = false;
  private seen = 0;
  private timer = 0;
  private level = 0;
  private duckUntil = 0;
  constructor(private kit: SoundKit, private on: () => boolean, private layers: (sr: number) => (() => Stereo | Mono | null)[], private o: BedOpts = {}) {}

  private render(): void {
    if (this.rendering || this.buf) return;
    const c = this.kit.ctx;
    if (!c) return;
    this.rendering = true;
    const sr = this.o.sr ?? 22050;
    const jobs = this.layers(sr);
    const acc: Stereo[] = [];
    const step = () => {
      const j = jobs.shift();
      if (j) { const x = j(); if (x) acc.push(Array.isArray(x) ? x : [x, x]); setTimeout(step, 16); return; }
      const n = Math.min(...acc.map((a) => a[0].length));
      const b = c.createBuffer(2, n, sr);
      for (let ch = 0; ch < 2; ch++) {
        const d = new Float32Array(n);
        for (const a of acc) { const s = a[ch]; for (let i = 0; i < n; i++) d[i] += s[i]; }
        b.copyToChannel(d as Float32Array<ArrayBuffer>, ch);
      }
      this.buf = b;
      this.rendering = false;
    };
    setTimeout(step, 0);
  }
  /** Start rendering ahead of time (e.g. when the game's menu opens). */
  warm(): void { if (this.kit.ctx) this.render(); }
  get ready(): boolean { return !!this.buf; }

  /** level 0..1 (linear gain), lp: filter cutoff Hz, rate: playback rate (engine revs). */
  update(level: number, o: { lp?: number; rate?: number; tc?: number } = {}): void {
    const c = this.kit.ctx;
    this.seen = performance.now();
    if (!c || c.state !== "running" || !this.on()) { if (this.src) this.stop(0.08); return; }
    if (!this.buf) { this.render(); return; }
    if (!this.src) {
      if (level < 0.001) return;
      const s = c.createBufferSource(), g = c.createGain(), f = c.createBiquadFilter();
      s.buffer = this.buf; s.loop = true;
      f.type = "lowpass"; f.frequency.value = o.lp ?? this.o.lp ?? 12000; f.Q.value = 0.5;
      g.gain.value = 0;
      s.connect(f).connect(g).connect(this.kit.out!);
      const send = this.kit.send;
      if (send && (this.o.send ?? 0) > 0) { const sg = c.createGain(); sg.gain.value = this.o.send!; g.connect(sg).connect(send); }
      s.start(c.currentTime, Math.random() * this.buf.duration);
      this.src = s; this.g = g; this.f = f;
      this.level = 0;
      if (!this.timer) this.timer = window.setInterval(() => this.watch(), 250);
    }
    const t = c.currentTime, tc = o.tc ?? 0.12;
    const duck = t < this.duckUntil ? 0.7 : 1;
    if (Math.abs(level * duck - this.level) > 0.002) {
      this.level = level * duck;
      this.g!.gain.setTargetAtTime(this.level, t, tc);
    }
    if (o.lp !== undefined) this.f!.frequency.setTargetAtTime(o.lp, t, tc);
    if (o.rate !== undefined) this.src.playbackRate.setTargetAtTime(o.rate, t, tc);
  }
  /** Briefly lowers the bed (about −3 dB) so a foreground sound reads clearly. */
  duck(sec = 0.18): void {
    const c = this.kit.ctx;
    if (!c || !this.g) return;
    this.duckUntil = c.currentTime + sec;
    const t = c.currentTime;
    this.g.gain.cancelScheduledValues(t);
    this.g.gain.setValueAtTime(this.g.gain.value, t);
    this.g.gain.setTargetAtTime(this.level * 0.7, t, 0.02);
    this.g.gain.setTargetAtTime(this.level, t + sec, 0.15);
  }
  private watch(): void {
    if (performance.now() - this.seen > 400 || !this.on() || document.hidden) this.stop(0.25);
  }
  stop(tc = 0.2): void {
    const c = this.kit.ctx, s = this.src, g = this.g;
    clearInterval(this.timer); this.timer = 0;
    this.src = null; this.g = null; this.f = null; this.level = 0;
    if (!c || !s || !g) return;
    g.gain.cancelScheduledValues(c.currentTime);
    g.gain.setValueAtTime(g.gain.value, c.currentTime);
    g.gain.setTargetAtTime(0, c.currentTime, tc);
    try { s.stop(c.currentTime + tc * 6); } catch { /* already stopped */ }
    s.onended = () => g.disconnect();
  }
}

// ---------------------------------------------------------------------------
// Shared recipes (used by several games)

export interface BlastOpts {
  /** 0.5 small charge … 1 tank … 2 fortress. Scales length, depth and debris. */
  size: number;
  /** Debris kind: "metal" (armour plates, clanks), "stone" (brick, gravel), "none". */
  debris?: "metal" | "stone" | "none";
  /** Distance 0 (close) … 1 (far): less crack, darker, more echo. */
  far?: number;
  seed: number;
}
/**
 * An explosion, modelled on recordings of charges and vehicle blasts: a supersonic crack (very short,
 * broadband), the low body (a decaying 35–80 Hz thump with brown-noise rumble, long for big blasts), the
 * fireball roar (pink noise whose band sweeps down from ~2 kHz to ~200 Hz), falling debris afterwards,
 * outdoor slap echoes. Soft saturation keeps the crest factor sane.
 */
export function blast(sr: number, o: BlastOpts): Mono {
  const r = rng(o.seed), s = o.size, far = o.far ?? 0, sec = 0.9 + 1.0 * s;
  const n = len(sr, sec);
  const crack = norm(burst(sr, r, 0.03, "hp", 900, 0.7, 0.0002, 0.0025 + 0.002 * s), 1);
  const body = norm(resonate(contact(sr, 0.006 + 0.004 * s), sr, [[55 - 8 * s, 0.5 + 0.35 * s, 1], [95, 0.3 + 0.2 * s, 0.6], [170, 0.18, 0.35]], sec), 1);
  const rumble = brown(n, r);
  filt(rumble, sr, "lp", 140 + 40 * (1 - s));
  adExp(rumble, sr, 0.006, 0.22 + 0.35 * s);
  const roar = pink(n, r);
  filt(roar, sr, "bp", (k) => 200 + 1900 * Math.exp(-k * (4 / (0.6 + s * 0.5))), 0.55);
  adExp(roar, sr, 0.003, 0.09 + 0.16 * s);
  const parts: [Mono, number, number][] = [[crack, 0, 0.9 * (1 - 0.7 * far)], [body, 0, 1], [norm(rumble, 1), 0, 0.8], [norm(roar, 1), 0, 0.75]];
  if (o.debris === "metal") {
    const clanks = zeros(sr, sec);
    const count = Math.round(4 + 5 * s);
    for (let k = 0; k < count; k++) {
      const t = 0.18 + Math.pow(r(), 1.5) * (sec - 0.4), f = between(r, 900, 2400);
      add(clanks, impact(sr, 0.0004, [[f, 0.12, 1], [f * 1.73, 0.09, 0.7], [f * 2.61, 0.06, 0.5], [f * 3.9, 0.04, 0.3]], 0.2, r), sr, t, between(r, 0.2, 1) * Math.exp(-t / (0.5 + 0.3 * s)));
    }
    parts.push([norm(clanks, 1), 0, 0.22]);
    parts.push([norm(debris(sr, r, sec, Math.round(60 * s), (u) => 0.12 + Math.pow(u, 1.4) * (sec - 0.3), 500, 3000, 4, 0.006, (t) => Math.exp(-t / 0.6)), 1), 0, 0.2]);
  } else if (o.debris === "stone") {
    parts.push([norm(debris(sr, r, sec, Math.round(120 * s), (u) => 0.06 + Math.pow(u, 1.8) * (sec - 0.3), 350, 2600, 3, 0.008, (t) => Math.exp(-t / 0.45)), 1), 0, 0.32]);
  }
  let out = layer(sr, parts);
  out = soft(norm(out, 1), 1.6);
  if (far > 0) onePole(out, sr, 5000 - 3800 * far);
  out = echoes(out, sr, [[0.16 + 0.08 * s, 0.14 + 0.1 * far], [0.38 + 0.1 * s, 0.07 + 0.06 * far]], 900);
  return edges(dcBlock(out, sr, 28), sr, 0.0001, 0.08);
}

/** Brick / masonry breaking: a sharp crack, the chunk's thud, then chips and gravel falling, and dust. */
export function crumble(sr: number, seed: number, size = 1): Mono {
  const r = rng(seed), sec = 0.45 + 0.25 * size;
  const crack = norm(impact(sr, 0.0003, [[820, 0.03, 0.8], [1450, 0.03, 1], [2350, 0.02, 0.7], [3900, 0.015, 0.4]], 0.08, r, 0.08), 1);
  const thud = norm(resonate(contact(sr, 0.002), sr, [[140, 0.06, 1], [310, 0.04, 0.6]], 0.15), 1);
  const chips = norm(debris(sr, r, sec, Math.round(45 * size), (u) => 0.01 + Math.pow(u, 2) * (sec - 0.08), 700, 4200, 3, 0.005, (t) => Math.exp(-t / 0.18)), 1);
  const dust = pink(len(sr, sec), r);
  filt(dust, sr, "bp", 1800, 0.5);
  adExp(dust, sr, 0.01, 0.12);
  return edges(dcBlock(layer(sr, [[crack, 0, 0.8], [thud, 0, 0.7], [chips, 0.008, 0.55], [norm(dust, 1), 0.005, 0.18]]), sr, 40), sr);
}

/** A steel plate struck hard (ricochet, armour, steel walls): inharmonic plate modes + spark hiss. */
export function steelHit(sr: number, seed: number, f = 1280, ring = 0.35, whine = false): Mono {
  const r = rng(seed), sec = ring + 0.25;
  const plate = norm(impact(sr, 0.00018, [[f, ring, 1], [f * 1.74, ring * 0.85, 0.8], [f * 2.71, ring * 0.7, 0.6], [f * 3.83, ring * 0.5, 0.45], [f * 5.0, ring * 0.35, 0.3], [f * 0.52, ring * 0.6, 0.35]], sec, r, 0.03), 1);
  const spark = norm(debris(sr, r, 0.12, 40, (u) => u * u * 0.1, 4500, 9000, 2, 0.002), 1);
  const parts: [Mono, number, number][] = [[plate, 0, 1], [spark, 0, 0.25]];
  if (whine) {
    const n = len(sr, 0.35), w = new Float32Array(n);
    let ph = 0;
    const f0 = between(r, 2800, 3600);
    for (let i = 0; i < n; i++) { const k = i / n; ph += (f0 * (1 - 0.45 * k)) / sr; w[i] = Math.sin(2 * Math.PI * ph) * Math.sin(Math.PI * Math.min(1, k * 4)) * (1 - k); }
    parts.push([w, 0.02, 0.18]);
  }
  return edges(dcBlock(layer(sr, parts), sr, 60), sr, 0.0001, 0.03);
}

/** A small metal/plastic latch + a short bright confirmation ping: pick-ups that still read as "game". */
export function pickupChime(sr: number, seed: number, notes: number[] = [1760, 2637], gap = 0.07): Mono {
  const r = rng(seed);
  const latch = norm(impact(sr, 0.0003, [[2100, 0.03, 1], [3400, 0.02, 0.6], [5200, 0.015, 0.4]], 0.05, r), 1);
  const out = zeros(sr, 0.5 + notes.length * gap);
  add(out, latch, sr, 0, 0.6);
  notes.forEach((f, k) => add(out, norm(resonate(contact(sr, 0.0004), sr, [[f, 0.35, 1], [f * 2.0, 0.15, 0.25], [f * 3.01, 0.06, 0.08]], 0.45), 1), sr, 0.015 + k * gap, 0.55));
  return edges(out, sr, 0.0001, 0.05);
}
