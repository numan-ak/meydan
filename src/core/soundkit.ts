// SoundKit: small, dependency-free interface sound engine.
//
// Every sound is synthesized once into an AudioBuffer (physical-style models:
// felt mallets, soft wood, Karplus-Strong strings, filtered noise), normalized
// to a common LOUDNESS (not peak), and replayed through one master chain:
//
//   effect voice -> pan -> fx bus ----------------\
//                     \-> reverb send (small room) -> master gain -> tone (gentle top shelf) -> limiter -> out
//   music voices  -> music bus -> duck gain -------/
//
// Ear-friendliness is built into the engine rather than left to callers:
//  - every buffer is loudness-matched, so the whole palette sits at one level;
//  - a limiter keeps stacked sounds from clipping (the tone stage only tilts the very top: realism needs the air);
//  - fast repeats are rate-limited, thinned (per-sound and global voice caps) and get
//    progressively quieter, so AI-vs-AI play or bomb chains never become a buzz;
//  - each play gets a little random pitch/level variation, and sounds may have several
//    rendered variants, so repeats never sound like a machine gun;
//  - effects briefly duck the music bus.
//
// iOS: audio can only start inside a user gesture (touchend / click / keydown),
// and a silent buffer has to be played in that gesture to unlock the context.
// `navigator.audioSession` (Safari 17+) chooses whether the ring/silent switch
// mutes us ("ambient", the default here, mixes with other apps) or not ("playback").

export type Synth = (sr: number) => Float32Array;
export interface PlayOpts {
  vol?: number; pan?: number; rate?: number; when?: number; send?: number;
  /** Music ducking depth for this effect, 0..1 (default: scaled by vol). */
  duck?: number;
  /** How long the duck holds, in seconds (default 0.12). */
  hold?: number;
  /** Sounds sharing a group share the rate limit (e.g. the win/lose/draw stingers). */
  group?: string;
  /** Skips voice caps and density thinning (stingers). */
  force?: boolean;
}
export interface KitOptions {
  storageKey: string; volume?: number; session?: "ambient" | "playback"; reverb?: number;
  /** Most effect voices sounding at once (default 10). */
  maxVoices?: number;
  /** Most voices of one sound at once (default 3). */
  maxPerSound?: number;
}
export interface DefineOpts {
  /** Target loudness (loudest 50 ms RMS, dBFS) after normalization. Default -18. */
  loud?: number;
  /** Keep the synth's own level (no loudness matching). */
  raw?: boolean;
}

const LOUD_DEFAULT = -14;

export class SoundKit {
  ctx: AudioContext | null = null;
  private master!: GainNode;
  private fxBus!: GainNode;
  private musicBus!: GainNode;
  private duckGain!: GainNode;
  private verb!: GainNode;
  private buffers = new Map<string, AudioBuffer[]>();
  private synths = new Map<string, { s: Synth[]; o: DefineOpts }>();
  private last = new Map<string, number>();
  private lastVariant = new Map<string, number>();
  private recent = new Map<string, number[]>();
  private recentAll: number[] = [];
  private recentLong: number[] = [];
  private active = new Map<string, number>();
  private voices = 0;
  private unlocked = false;
  private vol: number;
  private hideTimer = 0;
  enabled: boolean;
  onUnlock: (() => void) | null = null;
  /** Called when the page is hidden (true) or shown again (false), after the context is resumed. */
  onVisibility: ((hidden: boolean) => void) | null = null;

  constructor(private opts: KitOptions) {
    let v = true;
    let vol = opts.volume ?? 0.7;
    try {
      v = localStorage.getItem(opts.storageKey) !== "0";
      const sv = parseFloat(localStorage.getItem(opts.storageKey + ".vol") ?? "");
      if (sv >= 0 && sv <= 1) vol = sv;
    } catch { /* private mode */ }
    this.enabled = v;
    this.vol = vol;
    const gesture = () => this.unlock();
    // touchend/click/keydown count as user activation on iOS; pointerdown/touchstart do not always.
    for (const ev of ["touchend", "click", "keydown", "pointerup"]) window.addEventListener(ev, gesture, { capture: true, passive: true });
    document.addEventListener("visibilitychange", () => this.visibility());
  }

  private visibility() {
    const c = this.ctx;
    if (!c) return;
    clearTimeout(this.hideTimer);
    if (document.hidden) {
      // Fade out instead of cutting mid-note, then suspend: no work, no battery drain.
      this.onVisibility?.(true);
      this.ramp(this.master.gain, 0, 0.05);
      this.hideTimer = window.setTimeout(() => { if (document.hidden) void c.suspend().catch(() => {}); }, 260);
    } else if (this.enabled) {
      void c.resume().catch(() => {}).then(() => {
        this.ramp(this.master.gain, this.vol, 0.12);
        this.onVisibility?.(false);
      });
    }
  }

  private ramp(p: AudioParam, to: number, tc: number) {
    const c = this.ctx!;
    const t = c.currentTime;
    p.cancelScheduledValues(t);
    p.setValueAtTime(p.value, t);
    p.setTargetAtTime(to, t, tc);
  }

  /** Defines a sound. Pass an array to give it several variants (picked at random, never twice in a row). */
  define(name: string, synth: Synth | Synth[], o: DefineOpts = {}): this {
    this.synths.set(name, { s: Array.isArray(synth) ? synth : [synth], o });
    this.buffers.delete(name);
    return this;
  }

  setEnabled(v: boolean): void {
    this.enabled = v;
    try { localStorage.setItem(this.opts.storageKey, v ? "1" : "0"); } catch { /* ignore */ }
    if (v) this.unlock();
  }

  /** Master volume 0..1 (stored). */
  get volume(): number { return this.vol; }
  setVolume(v: number): void {
    this.vol = Math.max(0, Math.min(1, v));
    try { localStorage.setItem(this.opts.storageKey + ".vol", String(Math.round(this.vol * 100) / 100)); } catch { /* ignore */ }
    if (this.ctx) this.ramp(this.master.gain, this.vol, 0.05);
  }

  setSession(type: "ambient" | "playback"): void {
    this.opts.session = type;
    const s = (navigator as Navigator & { audioSession?: { type: string } }).audioSession;
    if (s) try { s.type = type; } catch { /* unsupported */ }
  }

  /** Creates and unlocks the context. Must run inside a user gesture on iOS. */
  unlock(): void {
    if (!this.enabled) return;
    if (!this.ctx) {
      const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AC) return;
      this.setSession(this.opts.session ?? "ambient");
      try { this.ctx = new AC({ latencyHint: "interactive" }); } catch { return; }
      this.build();
    }
    const c = this.ctx;
    if (!this.unlocked) {
      // iOS needs a source started inside the gesture.
      const b = c.createBuffer(1, 1, c.sampleRate);
      const s = c.createBufferSource();
      s.buffer = b; s.connect(c.destination); s.start(0);
    }
    // iOS may leave the context "interrupted" (call, Siri): any later gesture resumes it.
    if (c.state !== "running" && !document.hidden) void c.resume().then(() => this.ready()).catch(() => {});
    else this.ready();
  }
  private ready() {
    if (this.unlocked || this.ctx?.state !== "running") return;
    this.unlocked = true;
    this.onUnlock?.();
  }

  private build() {
    const c = this.ctx!;
    const ch = masterChain(c, this.vol, this.opts.reverb ?? 0.14);
    this.master = ch.master; this.fxBus = ch.fx; this.musicBus = ch.music; this.duckGain = ch.duck; this.verb = ch.verb;
  }

  /** Destination for continuous sources (legacy name: the effect bus). */
  get out(): GainNode | null { return this.ctx ? this.fxBus : null; }
  /** Destination for music; it is ducked under effects. */
  get music(): GainNode | null { return this.ctx ? this.musicBus : null; }
  get send(): GainNode | null { return this.ctx ? this.verb : null; }
  get running(): boolean { return !!this.ctx && this.ctx.state === "running" && this.enabled; }

  /** The rendered buffer of a sound (a random variant when it has several). */
  buffer(name: string, variant = -1): AudioBuffer | null {
    const c = this.ctx;
    if (!c) return null;
    const def = this.synths.get(name);
    if (!def) return null;
    let list = this.buffers.get(name);
    if (!list) { list = []; this.buffers.set(name, list); }
    let i = variant;
    if (i < 0) {
      const n = def.s.length, prev = this.lastVariant.get(name) ?? -1;
      i = Math.floor(Math.random() * n);
      if (n > 1 && i === prev) i = (i + 1) % n;
      this.lastVariant.set(name, i);
    }
    i = Math.min(i, def.s.length - 1);
    let b = list[i];
    if (!b) {
      const data = render(def.s[i], c.sampleRate, def.o);
      b = c.createBuffer(1, data.length, c.sampleRate);
      b.copyToChannel(data as Float32Array<ArrayBuffer>, 0);
      list[i] = b;
    }
    return b;
  }
  /** True once every variant of a sound is rendered. */
  isReady(name: string): boolean {
    const def = this.synths.get(name), list = this.buffers.get(name);
    return !!def && !!list && def.s.every((_, i) => !!list[i]);
  }

  /** Plays a defined sound. `gapMs` stops rapid repeats from turning into a buzz. Returns whether it played. */
  play(name: string, o: PlayOpts = {}, gapMs = 35): boolean {
    if (!this.enabled) return false;
    if (!this.ctx) this.unlock();
    const c = this.ctx;
    if (!c || c.state !== "running") return false;
    const now = performance.now();
    const key = o.group ?? name;
    if (now - (this.last.get(key) ?? -1e9) < gapMs) return false;
    let vol = o.vol ?? 1;
    if (!o.force) {
      // Voice caps: drop extra voices rather than piling them up.
      if (this.voices >= (this.opts.maxVoices ?? 10) || (this.active.get(name) ?? 0) >= (this.opts.maxPerSound ?? 3)) return false;
      // Density thinning: the more often a sound (and the mix) fires, the softer each hit.
      // (normal play, a hit every 300 ms or more: about -1.5 dB; a 60 ms stream: about -9 dB)
      const r = (this.recent.get(name) ?? []).filter((t) => now - t < 450);
      this.recentAll = this.recentAll.filter((t) => now - t < 400);
      vol *= 1 / (1 + 0.22 * r.length) / Math.sqrt(1 + 0.15 * this.recentAll.length);
      // Listening fatigue: when effects keep coming (an AI demo, turbo play) for seconds on end,
      // the whole layer settles a few dB lower; sporadic play is not affected.
      this.recentLong = this.recentLong.filter((t) => now - t < 3000);
      vol /= 1 + Math.max(0, this.recentLong.length / 3 - 3) * 0.09;
      this.recentLong.push(now);
      r.push(now);
      this.recent.set(name, r);
      this.recentAll.push(now);
    }
    this.last.set(key, now);
    const b = this.buffer(name);
    if (!b) return false;
    const src = c.createBufferSource();
    src.buffer = b;
    src.playbackRate.value = o.rate ?? 1;
    const g = c.createGain();
    g.gain.value = vol * (1 + (Math.random() * 2 - 1) * 0.08); // ±0.7 dB
    let node: AudioNode = src.connect(g);
    if (o.pan && c.createStereoPanner) { const p = c.createStereoPanner(); p.pan.value = o.pan; node = node.connect(p); }
    node.connect(this.fxBus);
    if ((o.send ?? 1) > 0) { const sg = c.createGain(); sg.gain.value = o.send ?? 1; node.connect(sg).connect(this.verb); }
    const at = c.currentTime + (o.when ?? 0);
    src.start(at);
    this.voices++;
    this.active.set(name, (this.active.get(name) ?? 0) + 1);
    src.onended = () => { this.voices--; this.active.set(name, (this.active.get(name) ?? 1) - 1); g.disconnect(); };
    const depth = o.duck ?? Math.min(0.45, 0.35 * vol);
    if (depth > 0.02) this.duck(depth, o.hold ?? Math.min(0.3, b.duration * 0.5), at);
    return true;
  }

  /** Lowers the music bus by `depth` (0..1) for `hold` seconds, then lets it recover smoothly. */
  duck(depth: number, hold = 0.12, at = this.ctx?.currentTime ?? 0): void {
    const c = this.ctx;
    if (!c) return;
    const p = this.duckGain.gain;
    const now = Math.max(at, c.currentTime);
    const cur = p.value;
    const target = Math.min(cur, Math.max(0.2, 1 - depth)); // never shallower than a duck in progress
    p.cancelScheduledValues(now);
    p.setValueAtTime(cur, now);
    p.setTargetAtTime(target, now, 0.03);
    p.setTargetAtTime(1, now + hold, 0.35);
  }

  /** Like play(), but first waits for the context to be running (first tap on iOS). */
  async playSoon(name: string, o: PlayOpts = {}): Promise<void> {
    if (!this.enabled) return;
    this.unlock();
    const c = this.ctx;
    if (!c) return;
    if (c.state !== "running") await Promise.race([c.resume(), new Promise((r) => setTimeout(r, 300))]).catch(() => {});
    this.play(name, o, 0);
  }

  /** Pre-renders sounds so the first play has no delay. */
  warm(names: string[]): void { for (const n of names) { const d = this.synths.get(n); d?.s.forEach((_, i) => this.buffer(n, i)); } }

  /** Pre-renders sounds a few at a time in idle moments, so nothing stutters on slow phones. */
  warmIdle(names: string[], done?: () => void): void {
    const todo = names.filter((n) => !this.isReady(n));
    const step = () => {
      const t0 = performance.now();
      while (todo.length && performance.now() - t0 < 8) this.warm([todo.shift()!]);
      if (todo.length) setTimeout(step, 30); else done?.();
    };
    step();
  }
}

/**
 * The master chain (exported so tests can measure it in an OfflineAudioContext).
 * The limiter's threshold is close to full scale so its automatic make-up gain stays small (< 2 dB).
 */
export function masterChain(c: BaseAudioContext, volume: number, reverb: number) {
  const master = c.createGain();
  master.gain.value = volume;
  // Tone: only a gentle tilt at the very top. The "air" of whistles, cards, paper, crowds and cymbal-like
  // debris lives at 5–12 kHz and has to come through for those sounds to read as real; harshness is
  // handled per sound (soft synths are low-passed where they are made), not by dulling the whole mix.
  // The low-pass only keeps aliasing hash above hearing out of small speakers.
  const shelf = c.createBiquadFilter();
  shelf.type = "highshelf"; shelf.frequency.value = 9000; shelf.gain.value = -1.5;
  const lp = c.createBiquadFilter();
  lp.type = "lowpass"; lp.frequency.value = 17000; lp.Q.value = 0.5;
  const lim = c.createDynamicsCompressor();
  lim.threshold.value = -4; lim.knee.value = 3; lim.ratio.value = 20; lim.attack.value = 0.002; lim.release.value = 0.15;
  master.connect(shelf).connect(lp).connect(lim).connect(c.destination);
  const fx = c.createGain();
  fx.connect(master);
  const music = c.createGain();
  const duck = c.createGain();
  music.connect(duck).connect(master);
  const conv = c.createConvolver();
  conv.buffer = roomIR(c, 1.3);
  const verbTone = c.createBiquadFilter();
  verbTone.type = "lowpass"; verbTone.frequency.value = 3000;
  const verb = c.createGain();
  verb.gain.value = reverb;
  verb.connect(conv).connect(verbTone).connect(master);
  return { master, fx, music, duck, verb, limiter: lim };
}

function render(s: Synth, sr: number, o: DefineOpts): Float32Array {
  const d = s(sr);
  return o.raw ? d : loudNorm(d, o.loud ?? LOUD_DEFAULT, sr);
}

/** Scales a sound so its loudest 50 ms has the given RMS (dBFS), never peaking above -1 dBFS. */
export function loudNorm(d: Float32Array, targetDb: number, sr: number): Float32Array {
  const w = Math.max(1, Math.floor(0.05 * sr));
  let acc = 0, best = 0, peak = 0;
  for (let i = 0; i < d.length; i++) {
    acc += d[i] * d[i];
    if (i >= w) acc -= d[i - w] * d[i - w];
    if (acc > best) best = acc;
    const a = Math.abs(d[i]);
    if (a > peak) peak = a;
  }
  const rms = Math.sqrt(best / Math.min(w, d.length));
  if (!rms || !peak) return d;
  const g = Math.min(Math.pow(10, targetDb / 20) / rms, 0.89 / peak);
  for (let i = 0; i < d.length; i++) d[i] *= g;
  return d;
}

// ---------------------------------------------------------------------------
// Synthesis helpers (all mono, return Float32Array at the context sample rate)

function roomIR(c: BaseAudioContext, sec: number): AudioBuffer {
  const len = Math.floor(c.sampleRate * sec);
  const b = c.createBuffer(2, len, c.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const d = b.getChannelData(ch);
    let lp = 0;
    for (let i = 0; i < len; i++) {
      const t = i / len;
      lp += 0.3 * ((Math.random() * 2 - 1) - lp); // darker tail
      d[i] = lp * Math.pow(1 - t, 2.8) * (i < c.sampleRate * 0.012 ? i / (c.sampleRate * 0.012) : 1);
    }
  }
  return b;
}

let seed = 12345;
const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff) * 2 - 1;

/** Sum of exponentially decaying sine partials: [freqRatio, amp, decaySeconds]. The attack is a smooth (raised-cosine) rise. */
export function modal(f: number, partials: [number, number, number][], dur: number, attack = 0.002): Synth {
  return (sr) => {
    const n = Math.floor(dur * sr), out = new Float32Array(n);
    for (const [r, a, d] of partials) {
      const w = (2 * Math.PI * f * r) / sr;
      if (f * r > sr / 2.2) continue;
      // Decaying rotating phasor: env * sin(w i) without a Math.sin call per sample.
      const k = Math.exp(-1 / (d * sr)), cw = Math.cos(w) * k, sw = Math.sin(w) * k;
      let x = a, y = 0;
      for (let i = 0; i < n; i++) { out[i] += y; const nx = x * cw - y * sw; y = x * sw + y * cw; x = nx; }
    }
    const att = Math.max(1, Math.floor(attack * sr));
    for (let i = 0; i < att && i < n; i++) out[i] *= 0.5 - 0.5 * Math.cos((Math.PI * i) / att);
    return normalize(out, 0.9);
  };
}

/** Mallet (marimba-like): fundamental + the bar's 4th and 10th harmonic modes. */
export const mallet = (f: number, len = 0.6) => modal(f, [[1, 1, len * 0.45], [3.93, 0.32, len * 0.09], [9.9, 0.1, len * 0.03], [2, 0.08, len * 0.2]], len, 0.0015);

/** Felt mallet: a mellow marimba/kalimba tone with a soft attack and almost no upper partials. */
export const felt = (f: number, len = 0.6, bright = 0.3, attack = 0.005) =>
  soften(modal(f, [[1, 1, len * 0.42], [2, 0.1 + 0.1 * bright, len * 0.18], [3.93, 0.18 * bright, len * 0.06], [6.1, 0.05 * bright, len * 0.03]], len, attack), 2400 + 2600 * bright);

/** Risset-style bell (inharmonic partials). */
export const bell = (f: number, len = 1.4) => modal(f, [
  [0.56, 0.55, len * 0.55], [0.92, 0.35, len * 0.4], [1, 0.6, len * 0.35], [1.19, 0.4, len * 0.25],
  [1.71, 0.3, len * 0.2], [2, 0.25, len * 0.15], [2.74, 0.2, len * 0.12], [3, 0.15, len * 0.1], [3.76, 0.1, len * 0.08],
], len, 0.001);

/** Soft glass/bell chime: a few gentle partials, slow-ish attack, rounded off. */
export const chime = (f: number, len = 1.2) =>
  soften(modal(f, [[1, 1, len * 0.4], [2.01, 0.22, len * 0.22], [3.02, 0.06, len * 0.1], [0.5, 0.12, len * 0.3]], len, 0.006), 3200);

/** Wooden knock: short inharmonic modes plus a filtered noise click. */
export function wood(f: number, len = 0.12, click = 0.5): Synth {
  const body = modal(f, [[1, 1, len * 0.45], [2.57, 0.45, len * 0.22], [4.21, 0.22, len * 0.12], [6.3, 0.08, len * 0.06]], len, 0.0005);
  return (sr) => mix(body(sr), noiseBurst(0.012, f * 3.2, 2.5)(sr), click);
}

/** Soft wood: a rounded knock (felt-tipped) without the bright click; `att` in seconds. */
export function softWood(f: number, len = 0.12, att = 0.0025, cutoff = 2600): Synth {
  const body = modal(f, [[1, 1, len * 0.45], [2.57, 0.3, len * 0.18], [4.21, 0.1, len * 0.08]], len, att);
  return soften((sr) => mix(body(sr), noiseBurst(0.01, Math.min(f * 2, 1600), 1.2)(sr), 0.12), cutoff);
}

/** Band-passed noise burst with exponential decay (clicks, rattles, air). */
export function noiseBurst(dur: number, freq: number, q = 1, sweepTo?: number, type: "bp" | "lp" | "hp" = "bp"): Synth {
  return (sr) => {
    const n = Math.floor(dur * sr), out = new Float32Array(n);
    const f = new Biquad();
    for (let i = 0; i < n; i++) {
      const t = i / n;
      if (i % 32 === 0) f.set(type, sweepTo ? freq * Math.pow(sweepTo / freq, t) : freq, q, sr);
      out[i] = f.run(rnd()) * Math.pow(1 - t, 2.2) * Math.min(1, i / (sr * 0.0008));
    }
    return normalize(out, 0.9);
  };
}

/** A soft breath of noise: low-passed, with a slow rise and fall (whooshes, puffs). */
export function puff(dur: number, from: number, to = from, rise = 0.3): Synth {
  return (sr) => {
    const n = Math.floor(dur * sr), out = new Float32Array(n);
    const f = new Biquad(), f2 = new Biquad();
    const r = Math.max(1, Math.floor(n * rise));
    for (let i = 0; i < n; i++) {
      const t = i / n;
      if (i % 32 === 0) { const fc = from * Math.pow(to / from, t); f.set("lp", fc, 0.6, sr); f2.set("lp", fc, 0.6, sr); }
      const env = i < r ? 0.5 - 0.5 * Math.cos((Math.PI * i) / r) : Math.pow(1 - (i - r) / (n - r), 1.8);
      out[i] = f2.run(f.run(rnd())) * env;
    }
    return normalize(out, 0.9);
  };
}

/** Karplus-Strong plucked string. `bright` 0..1 */
export function pluck(f: number, len = 1.2, bright = 0.5, decay = 0.996): Synth {
  return (sr) => {
    const n = Math.floor(len * sr), out = new Float32Array(n);
    const p = Math.max(2, Math.round(sr / f));
    const buf = new Float32Array(p);
    let lp = 0;
    for (let i = 0; i < p; i++) { lp += (1 - bright * 0.8) * (rnd() - lp); buf[i] = lp; }
    let idx = 0;
    for (let i = 0; i < n; i++) {
      const a = buf[idx], b = buf[(idx + 1) % p];
      const v = decay * 0.5 * (a + b);
      buf[idx] = v;
      out[i] = a;
      idx = (idx + 1) % p;
    }
    // remove DC, soften the very first samples and fade the tail
    let m = 0;
    for (let i = 0; i < n; i++) m += out[i];
    m /= n;
    const att = Math.floor(sr * 0.002);
    for (let i = 0; i < n; i++) out[i] = (out[i] - m) * (i > n - 2000 ? (n - i) / 2000 : 1) * (i < att ? i / att : 1);
    return normalize(out, 0.8);
  };
}

/** Sine with a pitch glide (bubbles, drops, thumps). */
export function glide(f0: number, f1: number, dur: number, decay = dur / 3, harm = 0, attack = 0.002): Synth {
  return (sr) => {
    const n = Math.floor(dur * sr), out = new Float32Array(n);
    let ph = 0;
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      const f = f0 * Math.pow(f1 / f0, i / n);
      ph += (2 * Math.PI * f) / sr;
      const env = Math.exp(-t / decay) * Math.min(1, i / (sr * attack));
      out[i] = env * (Math.sin(ph) + harm * Math.sin(2 * ph));
    }
    return normalize(out, 0.9);
  };
}

/** Warm pad note: detuned sines with a slow swell; it holds and fades over `len`. */
export function pad(f: number, len = 6, attack = 0.9): Synth {
  return (sr) => {
    const n = Math.floor(len * sr), out = new Float32Array(n);
    const parts: [number, number][] = [[1, 1], [1.003, 0.7], [0.997, 0.7], [2.001, 0.16], [3, 0.04]];
    for (const [r, a] of parts) {
      // Rotating phasor instead of Math.sin per sample: several times faster on phones.
      const w = (2 * Math.PI * f * r) / sr, cw = Math.cos(w), sw = Math.sin(w), ph = Math.random() * 6.28;
      let x = Math.cos(ph), y = Math.sin(ph);
      for (let i = 0; i < n; i++) { out[i] += a * y; const nx = x * cw - y * sw; y = x * sw + y * cw; x = nx; }
    }
    const at = Math.floor(attack * sr);
    for (let i = 0; i < n; i++) {
      const t = i / n;
      out[i] *= (i < at ? 0.5 - 0.5 * Math.cos((Math.PI * i) / at) : 1) * Math.pow(1 - t, 1.3);
    }
    return normalize(out, 0.9);
  };
}

/** Plays several synths in sequence/overlap: [synth, startSeconds, gain]. */
export function seq(parts: [Synth, number, number][]): Synth {
  return (sr) => {
    const rendered = parts.map(([s, at, g]) => [s(sr), Math.floor(at * sr), g] as const);
    const n = Math.max(...rendered.map(([d, at]) => at + d.length));
    const out = new Float32Array(n);
    for (const [d, at, g] of rendered) for (let i = 0; i < d.length; i++) out[at + i] += d[i] * g;
    return normalize(out, 0.9);
  };
}

export function mix(a: Float32Array, b: Float32Array, gb = 1): Float32Array {
  const out = new Float32Array(Math.max(a.length, b.length));
  for (let i = 0; i < a.length; i++) out[i] += a[i];
  for (let i = 0; i < b.length; i++) out[i] += b[i] * gb;
  return normalize(out, 0.9);
}

/** Gentle low-pass on a rendered sound (removes harshness). Two poles twice = a smooth 24 dB/oct slope. */
export function soften(s: Synth, cutoff: number): Synth {
  return (sr) => {
    const d = s(sr), f = new Biquad(), g = new Biquad();
    f.set("lp", cutoff, 0.6, sr);
    g.set("lp", cutoff * 1.2, 0.6, sr);
    for (let i = 0; i < d.length; i++) d[i] = g.run(f.run(d[i]));
    return normalize(d, 0.9);
  };
}

function normalize(d: Float32Array, peak: number): Float32Array {
  // Short fade at the end so a cut-off tail never clicks.
  const fade = Math.min(d.length >> 2, 900);
  for (let i = 0; i < fade; i++) d[d.length - 1 - i] *= i / fade;
  let m = 0;
  for (let i = 0; i < d.length; i++) m = Math.max(m, Math.abs(d[i]));
  if (m > 0) for (let i = 0; i < d.length; i++) d[i] *= peak / m;
  return d;
}

class Biquad {
  private b0 = 1; private b1 = 0; private b2 = 0; private a1 = 0; private a2 = 0;
  private x1 = 0; private x2 = 0; private y1 = 0; private y2 = 0;
  set(type: "bp" | "lp" | "hp", f: number, q: number, sr: number) {
    const w = (2 * Math.PI * Math.min(f, sr * 0.45)) / sr, cs = Math.cos(w), al = Math.sin(w) / (2 * q);
    let b0, b1, b2;
    if (type === "lp") { b0 = (1 - cs) / 2; b1 = 1 - cs; b2 = (1 - cs) / 2; }
    else if (type === "hp") { b0 = (1 + cs) / 2; b1 = -(1 + cs); b2 = (1 + cs) / 2; }
    else { b0 = al; b1 = 0; b2 = -al; }
    const a0 = 1 + al;
    this.b0 = b0 / a0; this.b1 = b1 / a0; this.b2 = b2 / a0; this.a1 = (-2 * cs) / a0; this.a2 = (1 - al) / a0;
  }
  run(x: number) {
    const y = this.b0 * x + this.b1 * this.x1 + this.b2 * this.x2 - this.a1 * this.y1 - this.a2 * this.y2;
    this.x2 = this.x1; this.x1 = x; this.y2 = this.y1; this.y1 = y;
    return y;
  }
}

export const note = (midi: number) => 440 * Math.pow(2, (midi - 69) / 12);

/** The shared interface palette used by the tool apps. */
export function uiSounds(kit: SoundKit): SoundKit {
  return kit
    .define("tap", (sr) => mix(noiseBurst(0.006, 3200, 1.2)(sr), glide(2400, 2100, 0.03, 0.008)(sr), 0.45))
    .define("select", mallet(note(88), 0.25))
    .define("success", seq([[mallet(note(84), 0.7), 0, 0.9], [mallet(note(91), 0.9), 0.085, 0.8], [bell(note(103), 0.9), 0.085, 0.12]]))
    .define("error", soften(seq([[mallet(note(64), 0.5), 0, 1], [mallet(note(60), 0.6), 0.11, 0.9]]), 1800))
    .define("notify", seq([[bell(note(96), 1.2), 0, 0.7], [mallet(note(84), 0.6), 0, 0.5]]))
    .define("start", seq([[mallet(note(79), 0.4), 0, 0.9], [mallet(note(86), 0.5), 0.07, 0.9]]))
    .define("stop", seq([[mallet(note(86), 0.4), 0, 0.9], [mallet(note(79), 0.6), 0.07, 0.9]]))
    .define("upload", (sr) => mix(noiseBurst(0.18, 600, 0.9, 4200)(sr), mallet(note(91), 0.3)(sr), 0.4));
}
