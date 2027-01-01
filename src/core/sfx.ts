// Sound for Meydan: effects and a generative soundtrack, all synthesized at runtime by SoundKit.
//
// The shared palette below (soft wood and felt mallets, tuned to the A-minor pentatonic of the music)
// covers the interface and the stingers; each arcade game has its own physically modelled foley in
// src/games/<game>/sound.ts built on core/foley.ts, and the table games on core/foley-table.ts. Effects are
// short, warm, loudness-matched and quiet by default; the engine thins and softens fast
// repeats, varies each hit a little, ducks the music under effects and limits the sum.
import {
  SoundKit, chime, felt, glide, loudNorm, modal, note, pad, pluck, puff, seq, soften, softWood, type Synth,
} from "./soundkit";
import { load, save } from "./store";

// ---------- settings ----------
let fxOn = load("sound", true);
// Music starts OFF for new players; a stored choice (either way) is kept.
let musicOn = load("music", false);
export const soundOn = (): boolean => fxOn;
export const musicEnabled = (): boolean => musicOn;

// 14 voices: the arcade games layer realistic foley (a kick under a whistle under a crowd reaction);
// beds (crowds, engines, blowers) run outside the voice count (core/foley `Bed`).
const kit = new SoundKit({ storageKey: "meydan.audio", volume: 0.8, reverb: 0.14, session: musicOn ? "playback" : "ambient", maxVoices: 14, maxPerSound: 3 });
kit.onUnlock = () => {
  kit.warmIdle(FX_NAMES);
  if (musicOn) startMusic();
};
kit.onVisibility = (hidden) => { if (hidden) pauseMusic(); else if (musicOn) startMusic(); };

/** Master volume 0..1 (stored; default 0.8). */
export const volume = (): number => kit.volume;
export function setVolume(v: number): void { kit.setVolume(v); }

export function toggleSound(): boolean {
  fxOn = !fxOn;
  save("sound", fxOn);
  kit.unlock();
  if (fxOn) sfx.click();
  emit();
  return fxOn;
}
export function toggleMusic(): boolean {
  musicOn = !musicOn;
  save("music", musicOn);
  // With music on, Meydan behaves like a game app (plays even when the phone is on silent);
  // with music off, effects follow the silent switch ("ambient").
  kit.setSession(musicOn ? "playback" : "ambient");
  kit.unlock();
  if (musicOn) whenRunning(startMusic); else stopMusic();
  emit();
  return musicOn;
}
function whenRunning(fn: () => void): void {
  const c = kit.ctx;
  if (!c) return; // onUnlock starts it
  if (c.state === "running") fn();
  else void c.resume().then(fn).catch(() => {});
}
/** Fired on `window` whenever sound or music is switched, so every toggle on screen can follow. */
export const AUDIO_EVENT = "meydan:audio";
function emit(): void { try { window.dispatchEvent(new Event(AUDIO_EVENT)); } catch { /* ignore */ } }

// ---------- effect palette ----------
const N = note;
// A-minor pentatonic, the key of the music.
const arp = (notes: number[], gap: number, len = 0.8, bright = 0.3): Synth =>
  seq(notes.map((n, i) => [felt(N(n), len, bright), i * gap, 1 - i * 0.07] as [Synth, number, number]));
const knock = (f: number, len = 0.13) => softWood(f, len, 0.0028, 2400);
const dice = (spacing: number[]): Synth =>
  soften(seq(spacing.map((t, i) => [softWood(950 + ((i * 173) % 420), 0.06, 0.0015, 3000), t, 1 - i * 0.13] as [Synth, number, number])), 3000);
const thump = (f0: number, f1: number, dur: number) => soften(glide(f0, f1, dur, dur / 3.5, 0.25, 0.004), 900);

// Each entry: [synth (or variants), loudness dBFS]. Loudness matching makes the family consistent;
// the per-call levels in `sfx` below set the hierarchy.
const PALETTE: Record<string, Synth | Synth[]> = {
  tap: [knock(1180, 0.05), knock(1240, 0.05), knock(1120, 0.05)],
  shift: [knock(880, 0.045), knock(930, 0.045)],
  move: [knock(540), knock(575), knock(510)],
  capture: [seq([[knock(640, 0.1), 0, 0.8], [knock(420, 0.18), 0.06, 1]]), seq([[knock(610, 0.1), 0, 0.8], [knock(400, 0.18), 0.06, 1]])],
  flip: [seq([[puff(0.09, 900, 2200, 0.45), 0, 0.5], [knock(880, 0.06), 0.035, 1]])],
  dice: [dice([0, 0.031, 0.067, 0.09, 0.128]), dice([0, 0.024, 0.059, 0.1, 0.118]), dice([0, 0.04, 0.062, 0.097, 0.135])],
  // Snake: each bite is a note of the pentatonic, so eating plays a little tune.
  eat: [69, 72, 74, 76, 79].map((m) => seq([[soften(glide(N(m) * 0.75, N(m), 0.07, 0.03, 0, 0.004), 2400), 0, 0.5], [felt(N(m), 0.35, 0.25), 0.02, 1]])),
  point: chime(N(88), 0.6),
  flap: [puff(0.12, 450, 1100, 0.3), puff(0.12, 480, 1200, 0.3)],
  rotate: [knock(1300, 0.05), knock(1360, 0.05)],
  lock: seq([[thump(220, 120, 0.16), 0, 1], [knock(260, 0.12), 0, 0.6]]),
  clear1: arp([76, 81], 0.07),
  clear2: arp([72, 76, 81], 0.065),
  clear3: arp([69, 72, 76, 81], 0.06),
  clear4: seq([[arp([69, 72, 76, 81, 84], 0.055, 0.9), 0, 1], [chime(N(88), 1.1), 0.24, 0.22]]),
  reveal: [softWood(1420, 0.03, 0.0018, 2800), softWood(1500, 0.03, 0.0018, 2800), softWood(1580, 0.03, 0.0018, 2800)],
  flag: soften(pluck(N(76), 0.35, 0.3), 2600),
  drop: seq([[thump(260, 120, 0.17), 0, 1], [knock(300, 0.08), 0, 0.5]]),
  pickup: seq([[arp([81, 84, 88], 0.045, 0.4, 0.35), 0, 1], [chime(N(93), 0.5), 0.1, 0.18]]),
  // A soft "whump": a low thump with a dark breath of air, no crack and no sub-rumble.
  boom: [0, 1, 2].map((i) => soften(seq([[glide(125 - i * 8, 46, 0.42, 0.11, 0.2, 0.006), 0, 1], [puff(0.5, 950 - i * 80, 140, 0.05), 0.005, 0.55]]), 1500)),
  win: seq([[arp([72, 76, 79, 84], 0.095, 1.0), 0, 1], [chime(N(88), 1.1), 0.33, 0.22]]),
  lose: soften(arp([76, 72, 69], 0.15, 0.9, 0.15), 2000),
  draw: arp([72, 79, 76], 0.13, 0.8, 0.2),
};
const LOUD: Record<string, number> = { boom: -12, lock: -13, drop: -13 };
for (const [name, s] of Object.entries(PALETTE)) kit.define(name, s, { loud: LOUD[name] ?? -14 });
const FX_NAMES = Object.keys(PALETTE);

/**
 * level: 0..1 per-call gain; gap: minimum ms between plays (rate limit);
 * vary: ± pitch variation; group: shares the rate limit with other sounds.
 */
const fx = (name: string, level: number, gap: number, vary = 0.03, o: { group?: string; force?: boolean; duck?: number; hold?: number; pan?: number } = {}) => () => {
  if (!fxOn) return;
  kit.play(name, {
    vol: level, rate: 1 + (Math.random() * 2 - 1) * vary, pan: o.pan ?? (Math.random() - 0.5) * 0.16,
    send: 0.8, group: o.group, force: o.force, duck: o.duck, hold: o.hold,
  }, gap);
};
const sting = (name: string, level: number) => fx(name, level, 1500, 0, { group: "sting", force: true, duck: 0.6, hold: 1.1, pan: 0 });

export const sfx = {
  click: fx("tap", 0.26, 45, 0.02),
  move: fx("move", 0.62, 60),
  capture: fx("capture", 0.7, 80),
  flip: fx("flip", 0.42, 60),
  dice: fx("dice", 0.55, 150, 0.04),
  eat: fx("eat", 0.48, 70, 0),
  point: fx("point", 0.3, 90, 0),
  flap: fx("flap", 0.3, 70, 0.05),
  shift: fx("shift", 0.22, 45, 0.02),
  rotate: fx("rotate", 0.3, 50, 0.02),
  lock: fx("lock", 0.45, 70),
  clear: (n = 1) => fx(`clear${Math.max(1, Math.min(4, n))}`, 0.5, 150, 0, { duck: 0.4, hold: 0.4 })(),
  reveal: fx("reveal", 0.26, 40, 0.03),
  flag: fx("flag", 0.42, 60, 0),
  drop: fx("drop", 0.5, 80),
  pickup: fx("pickup", 0.42, 90, 0),
  boom: fx("boom", 0.6, 120, 0.05),
  tick: fx("tap", 0.28, 60, 0.02),
  win: sting("win", 0.62),
  lose: sting("lose", 0.5),
  draw: sting("draw", 0.5),
};

// ---------- music ----------
// A slow generative piece in A minor / C major. Chords follow a weighted Markov chain (no fixed
// loop), a pentatonic melody is composed phrase by phrase (motifs come back varied, then rest),
// under a soft pad and a round bass. Three related moods share the key, so moving between the
// lobby, a board game and an arcade game never jars:
//   lobby: brighter chords, a little more melody;  calm (board games): darker, sparse, slow;
//   drive (arcade): a quicker gentle pulse (muted pluck ostinato, soft kick, quiet shaker).
export type Mood = "calm" | "drive" | "lobby";
let mood: Mood = "calm";
/** "calm" from the lobby becomes the lobby mood. */
export function setMood(m: Mood): void {
  const next: Mood = m === "calm" && typeof document !== "undefined" && document.body?.dataset.view === "hub" ? "lobby" : m;
  if (next === mood) return;
  mood = next;
  if (timer) moodChanged();
}

export type Inst = "pad" | "keys" | "bass" | "mel" | "pluck" | "kick" | "shaker";
export interface MusicEvent { inst: Inst; midi: number; t: number; vol: number; pan: number; len?: number; send?: number }
interface Chord { name: string; bass: number; keys: number[] }
const CHORDS: Chord[] = [
  { name: "Am", bass: 45, keys: [60, 64, 67, 71] },
  { name: "F", bass: 41, keys: [57, 60, 64, 67] },
  { name: "C", bass: 48, keys: [59, 62, 64, 67] },
  { name: "G", bass: 43, keys: [59, 62, 64, 69] },
  { name: "Dm", bass: 50, keys: [57, 60, 65, 69] },
  { name: "Em", bass: 40, keys: [55, 59, 62, 64] },
];
const NEXT: Record<string, Record<string, number>> = {
  Am: { F: 3, Dm: 2, C: 1, Em: 1, G: 1 },
  F: { C: 3, G: 2, Am: 2, Dm: 1 },
  C: { Am: 2, F: 2, G: 2, Em: 1, Dm: 1 },
  G: { Am: 3, C: 2, Em: 1, F: 1 },
  Dm: { G: 2, Am: 2, F: 1, Em: 1 },
  Em: { Am: 2, F: 2, Dm: 1, C: 1 },
};
const BIAS: Record<Mood, Record<string, number>> = {
  lobby: { C: 1.7, F: 1.6, G: 1.5 },
  calm: { Am: 1.5, Dm: 1.5, Em: 1.4 },
  drive: { Am: 1.3, F: 1.3, C: 1.3, G: 1.3, Dm: 0.6, Em: 0.6 },
};
const SCALE = [64, 67, 69, 72, 74, 76, 79, 81, 84, 86]; // A-minor pentatonic, E4..D6
const RHYTHMS = [[0, 2, 4, 7], [0, 1, 2, 4], [0, 3, 4, 6], [0, 2, 3, 6, 8], [0, 4, 6], [0, 1, 4, 5, 6], [0, 2, 6]];
const OSTINATO = [[1, 0, 1, 1, 0, 1, 1, 0], [1, 0, 0, 1, 0, 0, 1, 0], [1, 1, 0, 1, 1, 0, 1, 0], [1, 0, 1, 0, 1, 0, 1, 1]];
export const TEMPO: Record<Mood, number> = { lobby: 66, calm: 58, drive: 84 };
const LEVEL: Record<Mood, number> = { lobby: 1, calm: 0.95, drive: 0.85 };

/** Composes one chord's worth of events at a time. Pure: give it an RNG and it is deterministic. */
export class Composer {
  private chord = CHORDS[0];
  private prev = "";
  private melIdx = 5;
  private motif: { rhythm: number[]; steps: number[] } | null = null;
  private resting = 0;
  private energy = 0.9;
  constructor(private rng: () => number = Math.random) {}

  private pick<T>(xs: T[]): T { return xs[Math.floor(this.rng() * xs.length)]; }
  private nextChord(m: Mood): Chord {
    const opts = Object.entries(NEXT[this.chord.name]).filter(([n]) => n !== this.prev);
    const w = opts.map(([n, v]) => v * (BIAS[m][n] ?? 1));
    let r = this.rng() * w.reduce((a, b) => a + b, 0);
    let pick = opts[0][0];
    for (let i = 0; i < opts.length; i++) { r -= w[i]; if (r <= 0) { pick = opts[i][0]; break; } }
    this.prev = this.chord.name;
    return CHORDS.find((c) => c.name === pick)!;
  }

  /** The next chord: its length in seconds and its events (t in seconds from the chord's start). */
  next(m: Mood): { dur: number; chord: string; events: MusicEvent[] } {
    const rng = this.rng;
    this.chord = this.nextChord(m);
    const ch = this.chord;
    const beat = 60 / TEMPO[m];
    const beats = m === "drive" ? (rng() < 0.3 ? 8 : 4) : 8;
    const dur = beats * beat;
    const ev: MusicEvent[] = [];
    this.energy = Math.max(0.72, Math.min(1, this.energy + (rng() - 0.5) * 0.12));
    const e = this.energy;
    const breath = m !== "drive" && rng() < 0.15;

    // Pad: three lower voices, slightly overlapping into the next chord.
    ch.keys.slice(0, 3).forEach((k, i) => ev.push({ inst: "pad", midi: k, t: 0.02 * i, vol: 0.16 * e, pan: (i - 1) * 0.35, len: dur + 0.6, send: 0.9 }));
    // Bass: root, sometimes the fifth halfway.
    ev.push({ inst: "bass", midi: ch.bass, t: 0, vol: 0.3 * e, pan: 0, len: dur * (beats === 8 ? 0.5 : 1) + 0.3, send: 0.1 });
    if (beats === 8) ev.push({ inst: "bass", midi: rng() < 0.5 ? ch.bass + 7 : ch.bass, t: dur / 2, vol: 0.24 * e, pan: 0, len: dur / 2 + 0.3, send: 0.1 });
    // Keys: a soft rolled chord, sometimes a lighter re-strike.
    if (!breath) {
      const roll = m === "drive" ? 0.025 : 0.05;
      ch.keys.forEach((k, i) => ev.push({ inst: "keys", midi: k, t: i * roll + rng() * 0.01, vol: 0.1 * e, pan: (i - 1.5) * 0.2, send: 0.8 }));
      if (m !== "drive" && rng() < 0.45) ch.keys.slice(1, 3).forEach((k, i) => ev.push({ inst: "keys", midi: k, t: beat * (rng() < 0.5 ? 3 : 5) + i * 0.06, vol: 0.06 * e, pan: (i - 0.5) * 0.3, send: 0.9 }));
    }
    // Melody, phrase by phrase.
    const startP = m === "lobby" ? 0.6 : m === "calm" ? 0.5 : 0.6;
    if (!breath && (this.resting > 0 ? (this.resting--, false) : rng() < startP)) {
      const unit = m === "calm" ? beat : beat / 2; // calm moves in quarters, others in eighths
      const slots = Math.floor(dur / unit);
      const reuse = this.motif && rng() < 0.4;
      const rhythm = reuse ? this.motif!.rhythm : this.pick(RHYTHMS);
      const steps = reuse ? this.motif!.steps : rhythm.map(() => this.pick([-2, -1, -1, 1, 1, 2, 0]));
      const offset = this.pick([0, 2, 4].filter((o) => o + rhythm[rhythm.length - 1] < slots));
      // Start on (or next to) a chord tone.
      const tones = ch.keys.map((k) => k % 12).concat(ch.bass % 12);
      let idx = this.melIdx;
      for (let d = 0; d < SCALE.length; d++) {
        const up = Math.min(SCALE.length - 1, this.melIdx + d), dn = Math.max(0, this.melIdx - d);
        if (tones.includes(SCALE[up] % 12)) { idx = up; break; }
        if (tones.includes(SCALE[dn] % 12)) { idx = dn; break; }
      }
      rhythm.forEach((r, i) => {
        if (i > 0) idx += steps[i];
        if (idx < 1 || idx > SCALE.length - 2) idx = Math.max(1, Math.min(SCALE.length - 2, idx - 2 * steps[i]));
        const midi = SCALE[Math.max(0, Math.min(SCALE.length - 1, idx))];
        ev.push({ inst: "mel", midi, t: (offset + r) * unit + (rng() - 0.5) * 0.02, vol: (i === 0 ? 0.15 : 0.12 + rng() * 0.03) * e, pan: (rng() - 0.5) * 0.5, send: 1 });
      });
      this.melIdx = Math.max(1, Math.min(SCALE.length - 2, idx));
      this.motif = { rhythm, steps };
      if (rng() < 0.5) this.resting = 1 + Math.floor(rng() * 2);
    }
    // Arcade pulse.
    if (m === "drive") {
      const mask = this.pick(OSTINATO);
      const tones = [...ch.keys.slice(0, 3).map((k) => k - 12), ch.keys[1] - 12, ch.keys[2] - 12];
      for (let s = 0; s < beats * 2; s++) {
        if (mask[s % 8]) ev.push({ inst: "pluck", midi: tones[s % tones.length], t: s * beat / 2, vol: (s % 2 ? 0.065 : 0.09) * e, pan: s % 2 ? 0.2 : -0.1, send: 0.4 });
        if (s % 2 === 1 && rng() < 0.7) ev.push({ inst: "shaker", midi: 0, t: s * beat / 2 + 0.01, vol: 0.035 * e, pan: 0.3, send: 0.3 });
      }
      for (let b = 0; b < beats; b += 2) ev.push({ inst: "kick", midi: 0, t: b * beat, vol: 0.28 * e, pan: 0, send: 0 });
    }
    return { dur, chord: ch.name, events: ev.sort((a, b) => a.t - b.t) };
  }
}

/** The instruments (exported for offline measurement). */
export const INSTRUMENTS: Record<Inst, (midi: number) => Synth> = {
  pad: (m) => soften(pad(N(m), 10, 1.4), 1500),
  keys: (m) => soften(modal(N(m), [[1, 1, 1.3], [2, 0.2, 0.55], [3, 0.05, 0.25], [4.02, 0.025, 0.12]], 2.4, 0.007), 1900),
  bass: (m) => soften(modal(N(m), [[1, 1, 1.4], [2, 0.3, 0.6], [3, 0.06, 0.25]], 4, 0.015), 700),
  mel: (m) => felt(N(m), 1.4, 0.2, 0.007),
  pluck: (m) => soften(pluck(N(m), 0.5, 0.25, 0.993), 1800),
  kick: () => soften(glide(92, 48, 0.32, 0.08, 0.15, 0.005), 800),
  shaker: () => soften(puff(0.08, 3000, 2000, 0.45), 3400),
};
export const musicVoice = (inst: Inst, midi: number) => `${inst}${inst === "kick" || inst === "shaker" ? "" : midi}`;
const defined = new Set<string>();
function ensure(inst: Inst, midi: number): string {
  const name = musicVoice(inst, midi);
  if (!defined.has(name)) { defined.add(name); kit.define(name, INSTRUMENTS[inst](midi), { loud: -14 }); }
  return name;
}
/** Music bus level (before the master volume). Quiet on purpose: it sits under the effects. */
export const MUSIC_LEVEL = 0.5;

let composer = new Composer();
let timer = 0;
let musicGain: GainNode | null = null;
let musicWet: GainNode | null = null;
function fade(to: number, tc: number, at = kit.ctx!.currentTime): void {
  for (const g of [musicGain, musicWet]) {
    if (!g) continue;
    g.gain.cancelScheduledValues(at);
    g.gain.setValueAtTime(g.gain.value, at);
    g.gain.setTargetAtTime(to, at, tc);
  }
}
let queue: { e: MusicEvent; at: number }[] = [];
let chordAt = 0;
let held: { g: GainNode; end: number }[] = [];

function startMusic(): void {
  const c = kit.ctx;
  if (!c || timer || c.state !== "running" || !kit.music || document.hidden) return;
  musicGain = c.createGain();
  musicWet = c.createGain();
  musicGain.gain.value = musicWet.gain.value = 0;
  musicGain.connect(kit.music);
  if (kit.send) musicWet.connect(kit.send);
  fade(MUSIC_LEVEL * LEVEL[mood], 1.3, c.currentTime + 0.1); // ~4 s fade-in
  composer = new Composer();
  queue = [];
  held = [];
  chordAt = c.currentTime + 0.35;
  timer = window.setInterval(schedule, 120);
  schedule();
}
function stopMusic(tc = 0.5): void {
  if (!timer) return;
  clearInterval(timer);
  timer = 0;
  queue = [];
  const g = musicGain, w = musicWet, c = kit.ctx;
  if (!g || !w || !c) return;
  fade(0, tc);
  musicGain = musicWet = null;
  setTimeout(() => { g.disconnect(); w.disconnect(); }, tc * 7000 + 50);
}
/** Page hidden: stop scheduling (no timers, no battery use); the kit fades and suspends the context. */
function pauseMusic(): void { stopMusic(0.05); }

function moodChanged(): void {
  const c = kit.ctx;
  if (!c || !musicGain) return;
  const t = c.currentTime;
  // Let held pads and bass breathe out, drop the rest of the old chord, start the new mood soon.
  for (const h of held) if (h.end > t + 0.4) { h.g.gain.cancelScheduledValues(t); h.g.gain.setValueAtTime(h.g.gain.value, t); h.g.gain.setTargetAtTime(0, t, 0.7); }
  held = [];
  queue = [];
  chordAt = Math.min(chordAt, t + 0.8);
  fade(MUSIC_LEVEL * LEVEL[mood], 1.5, t);
}

function schedule(): void {
  const c = kit.ctx;
  if (!c || !musicGain) return;
  const now = c.currentTime;
  if (chordAt < now - 1) chordAt = now + 0.2; // after a stall, never play a burst of late notes
  if (chordAt < now + 1.5) {
    const { dur, events } = composer.next(mood);
    for (const e of events) queue.push({ e, at: chordAt + e.t });
    chordAt += dur;
    kit.warmIdle(events.map((e) => ensure(e.inst, e.midi)));
  }
  held = held.filter((h) => h.end > now);
  while (queue.length && queue[0].at < now + 0.4) {
    const { e, at } = queue.shift()!;
    if (at < now - 0.05) continue;
    hit(e, at);
  }
}

function hit(e: MusicEvent, at: number): void {
  const c = kit.ctx!, b = kit.buffer(ensure(e.inst, e.midi), 0);
  if (!b || !musicGain) return;
  const s = c.createBufferSource();
  s.buffer = b;
  const g = c.createGain();
  g.gain.value = e.vol;
  let n: AudioNode = s.connect(g);
  if (e.pan && c.createStereoPanner) { const p = c.createStereoPanner(); p.pan.value = e.pan; n = n.connect(p); }
  n.connect(musicGain);
  if (e.send && musicWet) { const sg = c.createGain(); sg.gain.value = e.send * 0.6; n.connect(sg).connect(musicWet); }
  s.start(at);
  if (e.len) {
    const end = at + e.len;
    g.gain.setValueAtTime(e.vol, end);
    g.gain.setTargetAtTime(0, end, 0.45);
    s.stop(Math.min(at + b.duration, end + 3));
    held.push({ g, end });
  }
  s.onended = () => g.disconnect();
}

/** For offline measurement and tests: the engine and the loudness normalizer. */
export const soundLab = { kit, loudNorm, FX_NAMES, PALETTE, LOUD, CHORDS, SCALE };
