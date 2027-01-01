// Kelime: rules and the information-theory solver. Pure (no DOM), shared by the view and the AI worker.
import * as EN from "./words-en";
import * as TR from "./words-tr";

export type WL = "tr" | "en";
export const ROWS = 6;
export const LEN = 5;
/** Marks per letter: 0 absent (grey), 1 present elsewhere (yellow), 2 right place (green). */
export type Mark = 0 | 1 | 2;
export const ALPHA: Record<WL, string> = { tr: "abcçdefgğhıijklmnoöprsştuüvyz", en: "abcdefghijklmnopqrstuvwxyz" };
const LOCALE: Record<WL, string> = { tr: "tr-TR", en: "en-US" };
export const upper = (s: string, wl: WL): string => s.toLocaleUpperCase(LOCALE[wl]);
export const lower = (s: string, wl: WL): string => s.toLocaleLowerCase(LOCALE[wl]);
/** Letters of a word (Turkish letters are single code points in NFC, but be safe). */
export const chars = (w: string): string[] => [...w.normalize("NFC")];

export interface Dict {
  wl: WL;
  /** answers first, then the extra guesses: an index below `nAns` is a possible answer */
  words: string[];
  nAns: number;
  index: Map<string, number>;
}
const cache: Partial<Record<WL, Dict>> = {};
export function dict(wl: WL): Dict {
  const c = cache[wl];
  if (c) return c;
  const src = wl === "tr" ? TR : EN;
  const ans = src.ANSWERS.split(" "), extra = src.EXTRA.split(" ");
  const words = ans.concat(extra);
  const d: Dict = { wl, words, nAns: ans.length, index: new Map(words.map((w, i) => [w, i])) };
  cache[wl] = d;
  return d;
}
export const answers = (wl: WL): string[] => dict(wl).words.slice(0, dict(wl).nAns);
export const isWord = (w: string, wl: WL): boolean => dict(wl).index.has(w);

/** Marks a guess against the answer, with the usual rule for repeated letters (greens first, then yellows left to right). */
export function mark(guess: string, answer: string): Mark[] {
  const g = chars(guess), a = chars(answer);
  const m: Mark[] = [0, 0, 0, 0, 0];
  const left = new Map<string, number>();
  for (let i = 0; i < LEN; i++) {
    if (g[i] === a[i]) m[i] = 2;
    else left.set(a[i], (left.get(a[i]) ?? 0) + 1);
  }
  for (let i = 0; i < LEN; i++) {
    if (m[i] === 2) continue;
    const n = left.get(g[i]) ?? 0;
    if (n > 0) { m[i] = 1; left.set(g[i], n - 1); }
  }
  return m;
}
/** A pattern as one number 0..242 (base 3). 242 = all green. */
export const code = (m: readonly number[]): number => m.reduce((s, v, i) => s + v * 3 ** i, 0);
export const decode = (c: number): Mark[] => Array.from({ length: LEN }, (_, i) => (Math.floor(c / 3 ** i) % 3) as Mark);
export const WIN = 242;

/** Hard mode: every revealed hint must be used. Returns the broken rule, or null if the guess is fine. */
export type HardBreak = { kind: "green"; pos: number; letter: string } | { kind: "yellow"; letter: string };
export function hardBreak(guess: string, rows: { w: string; m: readonly number[] }[]): HardBreak | null {
  const g = chars(guess);
  for (const r of rows) {
    const w = chars(r.w);
    for (let i = 0; i < LEN; i++) if (r.m[i] === 2 && g[i] !== w[i]) return { kind: "green", pos: i, letter: w[i] };
    const need = new Map<string, number>();
    for (let i = 0; i < LEN; i++) if (r.m[i] > 0) need.set(w[i], (need.get(w[i]) ?? 0) + 1);
    for (const [ch, n] of need) if (g.filter((x) => x === ch).length < n) return { kind: "yellow", letter: ch };
  }
  return null;
}

/** Best known state of each letter for the keyboard: 2 green, 1 yellow, 0 grey (absent from the map: unused). */
export function keyStates(rows: { w: string; m: readonly number[] }[]): Map<string, Mark> {
  const k = new Map<string, Mark>();
  for (const r of rows) chars(r.w).forEach((ch, i) => { const v = r.m[i] as Mark; if (!k.has(ch) || v > k.get(ch)!) k.set(ch, v); });
  return k;
}

// ------------------------------------------------------------------ seeded picks

export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const perms: Partial<Record<WL, number[]>> = {};
/** A fixed shuffle of the answers, so the daily words go through the whole list before repeating. */
function perm(wl: WL): number[] {
  if (perms[wl]) return perms[wl]!;
  const n = dict(wl).nAns, r = rng(wl === "tr" ? 0x6b656c : 0x776f72), p = Array.from({ length: n }, (_, i) => i);
  for (let i = n - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [p[i], p[j]] = [p[j], p[i]]; }
  return (perms[wl] = p);
}
const EPOCH = Date.UTC(2026, 0, 1);
/** Day number of a local calendar date (1 = 1 January 2026). */
export const dayNumber = (d: Date): number => Math.floor((Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) - EPOCH) / 864e5) + 1;
export function dailyWord(wl: WL, day: number): string {
  const p = perm(wl);
  return dict(wl).words[p[(((day - 1) % p.length) + p.length) % p.length]];
}
/** The race word: the same for everyone with the same seed. */
export const seededWord = (wl: WL, seed: number): string => dict(wl).words[Math.floor(rng(seed ^ 0x51ed)() * dict(wl).nAns)];

/** The share text: emoji squares only, no letters. */
export function shareGrid(rows: readonly (readonly number[])[], won: boolean, title: string, hard: boolean): string {
  const sq = ["⬛", "🟨", "🟩"];
  return `${title} ${won ? rows.length : "X"}/${ROWS}${hard ? "*" : ""}\n\n${rows.map((m) => m.map((v) => sq[v]).join("")).join("\n")}`;
}

// ------------------------------------------------------------------ solver

export interface Ranked { w: string; bits: number; cand: boolean }
export interface Step {
  w: string;
  /** pattern code against the answer */
  c: number;
  /** possible answers before and after this guess */
  before: number;
  after: number;
  /** expected information of this guess (bits) and what it actually gave */
  bits: number;
  got: number;
  /** the best guess at this point and its expected bits */
  best: Ranked;
  /** the top guesses at this point */
  top: Ranked[];
}

/** Work budget per ranking: (guesses tried) × (answers left). Keeps a phone under ~50 ms. */
const BUDGET = 900_000;

/**
 * The entropy solver over one dictionary. `uni` is the set of words the hidden word may be
 * ("a": the answer list, "all": every allowed word, for a secret typed by the player).
 */
export class Solver {
  readonly d: Dict;
  private E: Uint8Array;
  private cnt = new Int32Array(32);
  private hist = new Int32Array(243);
  readonly uni: number[];
  private opener: Ranked[] | null = null;

  constructor(wl: WL, uni: "a" | "all" = "a") {
    this.d = dict(wl);
    const alpha = ALPHA[wl];
    this.E = new Uint8Array(this.d.words.length * LEN);
    this.d.words.forEach((w, i) => chars(w).forEach((ch, k) => { this.E[i * LEN + k] = alpha.indexOf(ch); }));
    const n = uni === "a" ? this.d.nAns : this.d.words.length;
    this.uni = Array.from({ length: n }, (_, i) => i);
  }

  /** Pattern code of guess g against answer a (indices into d.words). */
  pat(g: number, a: number): number {
    const E = this.E, cnt = this.cnt, gb = g * LEN, ab = a * LEN;
    let res = 0, greens = 0;
    for (let i = 0; i < LEN; i++) {
      if (E[gb + i] === E[ab + i]) greens |= 1 << i;
      else cnt[E[ab + i]]++;
    }
    for (let i = 0, p = 1; i < LEN; i++, p *= 3) {
      if (greens & (1 << i)) res += 2 * p;
      else { const l = E[gb + i]; if (cnt[l] > 0) { cnt[l]--; res += p; } }
    }
    for (let i = 0; i < LEN; i++) cnt[E[ab + i]] = 0;
    return res;
  }

  filter(rem: number[], g: number, c: number): number[] {
    return rem.filter((a) => this.pat(g, a) === c);
  }
  /** The answers still possible after these rows. */
  remaining(rows: { w: string; c: number }[]): number[] {
    let rem = this.uni;
    for (const r of rows) {
      const g = this.d.index.get(r.w);
      if (g === undefined) continue;
      rem = this.filter(rem, g, r.c);
    }
    return rem;
  }

  /** Expected information (Shannon entropy of the pattern distribution) of guess g over rem. */
  entropy(g: number, rem: number[]): number {
    const H = this.hist, n = rem.length;
    if (n <= 1) return 0;
    const seen: number[] = [];
    for (const a of rem) { const c = this.pat(g, a); if (H[c]++ === 0) seen.push(c); }
    let e = 0;
    for (const c of seen) { const p = H[c] / n; e -= p * Math.log2(p); H[c] = 0; }
    return e;
  }

  /**
   * Which guesses to score. All of them when it is cheap; otherwise the remaining answers plus the
   * guesses whose letters cover the most common letters among them (a cheap pre-score), up to the budget.
   */
  pool(rem: number[], hard: boolean): number[] {
    if (hard) return rem; // hard mode: guesses that fit every hint (the remaining answers are exactly those)
    const total = this.d.words.length;
    if (total * rem.length <= BUDGET) return Array.from({ length: total }, (_, i) => i);
    const k = Math.max(120, Math.floor(BUDGET / rem.length));
    const E = this.E, freq = new Float64Array(32), pos = new Float64Array(32 * LEN);
    for (const a of rem) {
      let seen = 0;
      for (let i = 0; i < LEN; i++) {
        const l = E[a * LEN + i];
        pos[l * LEN + i]++;
        if (!(seen & (1 << l))) { seen |= 1 << l; freq[l]++; }
      }
    }
    const n = rem.length;
    const pre = new Float64Array(total);
    for (let g = 0; g < total; g++) {
      let seen = 0, s = 0;
      for (let i = 0; i < LEN; i++) {
        const l = E[g * LEN + i];
        if (seen & (1 << l)) continue;
        seen |= 1 << l;
        const f = freq[l] / n;
        s += f * (1 - f) + 0.35 * (pos[l * LEN + i] / n);
      }
      pre[g] = s;
    }
    const idx = Array.from({ length: total }, (_, i) => i).sort((a, b) => pre[b] - pre[a]).slice(0, k);
    if (rem.length <= k) { const set = new Set(idx); for (const a of rem) if (!set.has(a)) idx.push(a); }
    return idx;
  }

  /**
   * Ranks guesses by expected bits. A guess that could itself be the answer gets a small bonus
   * (the chance to win at once), so between two equal splits the AI prefers one that might win.
   */
  rank(rem: number[], top = 8, hard = false): Ranked[] {
    if (rem.length === 0) return [];
    const remSet = new Set(rem);
    if (rem.length <= 2) return rem.map((i) => ({ w: this.d.words[i], bits: this.entropy(i, rem), cand: true }));
    const first = rem === this.uni && !hard;
    if (first && this.opener && this.opener.length >= top) return this.opener.slice(0, top);
    const scored: { i: number; bits: number; s: number }[] = [];
    for (const g of this.pool(rem, hard)) {
      const bits = this.entropy(g, rem);
      const cand = remSet.has(g);
      scored.push({ i: g, bits, s: bits + (cand ? Math.log2(rem.length) / rem.length : 0) });
    }
    scored.sort((a, b) => b.s - a.s || b.bits - a.bits);
    const out = scored.slice(0, Math.max(top, 1)).map((x) => ({ w: this.d.words[x.i], bits: x.bits, cand: remSet.has(x.i) }));
    if (first) this.opener = scored.slice(0, 12).map((x) => ({ w: this.d.words[x.i], bits: x.bits, cand: remSet.has(x.i) }));
    return out;
  }

  /** Expected bits of a given word (any allowed word) over rem. */
  bitsOf(w: string, rem: number[]): number {
    const g = this.d.index.get(w);
    return g === undefined ? 0 : this.entropy(g, rem);
  }

  /** How the AI solves `answer` from the start (or after the given rows). */
  solve(answer: string, hard = false, maxSteps = 10): Step[] {
    const a = this.d.index.get(answer);
    if (a === undefined) return [];
    const steps: Step[] = [];
    let rem = this.uni.includes(a) ? this.uni : this.uni.concat(a);
    for (let k = 0; k < maxSteps; k++) {
      const top = this.rank(rem, 6, hard && k > 0);
      if (!top.length) break;
      const best = top[0];
      const g = this.d.index.get(best.w)!;
      const c = this.pat(g, a);
      const next = this.filter(rem, g, c);
      steps.push({ w: best.w, c, before: rem.length, after: next.length, bits: best.bits, got: Math.log2(rem.length / Math.max(1, next.length)), best, top });
      if (c === WIN) break;
      rem = next;
    }
    return steps;
  }

  /** Reviews the player's rows: for each guess, what it was expected to give, what it gave, and the best guess then. */
  review(rows: { w: string; c: number }[], hard = false): Step[] {
    const out: Step[] = [];
    let rem = this.uni;
    rows.forEach((r, k) => {
      const g = this.d.index.get(r.w);
      const top = this.rank(rem, 6, hard && k > 0);
      const bits = g === undefined ? 0 : this.entropy(g, rem);
      const next = g === undefined ? rem : this.filter(rem, g, r.c);
      out.push({ w: r.w, c: r.c, before: rem.length, after: next.length, bits, got: Math.log2(rem.length / Math.max(1, next.length)), best: top[0] ?? { w: r.w, bits, cand: true }, top });
      rem = next;
    });
    return out;
  }
}
