// The trick-taking core shared by King and Hearts: the play rules of one hand, a fast open-card simulator,
// and the bots' search (Information Set Monte Carlo Tree Search by determinization). Pure, no DOM.
//
// Cards are 0..51 as in Batak: suit = c / 13 (0 ♠, 1 ♥, 2 ♦, 3 ♣), rank = c % 13 (0 = 2 … 12 = A).
// Seats 0..3; the next seat to play is (s + 1) % 4 (the views decide whether that is to the right or left).
//
// A hand is described by Rules: what each card is worth to whoever takes it, what a trick is worth, the last
// two tricks, the trump suit and which of the play restrictions apply:
//  - heartsLock: hearts may not be led until a heart has been played (unless only hearts are left);
//  - trumpLock: the same for trumps;
//  - mustTrump: void in the led suit, you must trump if you can (no need to beat a trump already in);
//  - dump (King's penalty contracts): a penalty card of the led suit that is lower than the highest card
//    already in the trick must be played, and void in the led suit you must discard a penalty card;
//  - clean1 (Hearts): no point card on the first trick unless you hold nothing else;
//  - lead2c (Hearts): the two of clubs leads the first trick;
//  - stop: the hand ends as soon as every penalty card has been taken;
//  - moon (Hearts): whoever takes every point card scores nothing and everyone else takes them all.
import { seeded } from "../bomber/kit/rng";
import { rankOf, suitOf, type Card } from "../batak/engine";

export type { Card };
export interface Play { s: number; c: Card }
export interface Trick { lead: number; plays: Play[]; win: number }
export type Level = "easy" | "normal" | "hard";

export const TWO_C = 39; // 3 * 13 + 0
export const Q_S = 10;   // 0 * 13 + 10
export const K_H = 24;   // 1 * 13 + 11

export interface Rules {
  /** −1: no trump */
  trump: number;
  /** what each card is worth to the seat that takes it (≤ 0: a penalty card when < 0) */
  val: number[];
  /** each trick taken is worth this */
  trickVal: number;
  /** each of the last two tricks is worth this */
  lastTwo: number;
  heartsLock: boolean;
  trumpLock: boolean;
  mustTrump: boolean;
  dump: boolean;
  clean1: boolean;
  lead2c: boolean;
  stop: boolean;
  moon: boolean;
}
export const baseRules = (): Rules => ({
  trump: -1, val: new Array(52).fill(0), trickVal: 0, lastTwo: 0,
  heartsLock: false, trumpLock: false, mustTrump: false, dump: false, clean1: false, lead2c: false, stop: false, moon: false,
});
export const isPen = (R: Rules, c: Card): boolean => R.val[c] < 0;
/** The total at stake in one hand (for scaling utilities). */
export const stake = (R: Rules): number => Math.max(1, R.val.reduce((a, v) => a + Math.abs(v), 0) + 13 * Math.abs(R.trickVal) + 2 * Math.abs(R.lastTwo));
const penCount = (R: Rules): number => R.val.filter((v) => v < 0).length;

/** What the play rules need to know about the hand so far. */
export interface TState { trick: Play[]; hb: boolean; tb: boolean; first: boolean }

/** Index in `plays` of the card winning the trick so far. */
export function winnerT(plays: Play[], trump: number): number {
  if (!plays.length) return -1;
  let w = 0;
  for (let i = 1; i < plays.length; i++) {
    const c = plays[i].c, b = plays[w].c, cs = suitOf(c), bs = suitOf(b);
    if (cs === bs) { if (rankOf(c) > rankOf(b)) w = i; }
    else if (cs === trump) w = i;
  }
  return w;
}

export type WhyT = "" | "notin" | "follow" | "under" | "trump" | "pen" | "hearts" | "trumplock" | "twoc" | "clean";

/** The legal cards of `hand`. */
export function legalT(hand: Card[], st: TState, R: Rules): Card[] {
  return legalWhy(hand, st, R).cards;
}
function legalWhy(hand: Card[], st: TState, R: Rules): { cards: Card[]; rule: WhyT } {
  if (!st.trick.length) {
    if (R.lead2c && st.first && hand.includes(TWO_C)) return { cards: [TWO_C], rule: "twoc" };
    const hl = R.heartsLock && !st.hb, tl = R.trumpLock && !st.tb && R.trump >= 0;
    const ok = hand.filter((c) => !(hl && suitOf(c) === 1) && !(tl && suitOf(c) === R.trump));
    if (ok.length && ok.length < hand.length) return { cards: ok, rule: hl && hand.some((c) => suitOf(c) === 1) ? "hearts" : "trumplock" };
    if (!ok.length && hl && tl) {
      // only hearts and trumps left: lead either
      return { cards: hand.slice(), rule: "" };
    }
    return { cards: hand.slice(), rule: "" };
  }
  const led = suitOf(st.trick[0].c);
  const same = hand.filter((c) => suitOf(c) === led);
  if (same.length) {
    if (R.dump) {
      let hi = -1;
      for (const p of st.trick) if (suitOf(p.c) === led) hi = Math.max(hi, rankOf(p.c));
      const under = same.filter((c) => R.val[c] < 0 && rankOf(c) < hi);
      if (under.length) return { cards: under, rule: "under" };
    }
    return { cards: same, rule: same.length < hand.length ? "follow" : "" };
  }
  if (R.mustTrump && R.trump >= 0) {
    const tr = hand.filter((c) => suitOf(c) === R.trump);
    if (tr.length) return { cards: tr, rule: tr.length < hand.length ? "trump" : "" };
  }
  if (R.dump) {
    const pens = hand.filter((c) => R.val[c] < 0);
    if (pens.length) return { cards: pens, rule: pens.length < hand.length ? "pen" : "" };
  }
  if (R.clean1 && st.first) {
    const clean = hand.filter((c) => R.val[c] === 0);
    if (clean.length) return { cards: clean, rule: clean.length < hand.length ? "clean" : "" };
  }
  return { cards: hand.slice(), rule: "" };
}
/** Why a card may not be played ("" if it may). */
export function whyT(hand: Card[], st: TState, R: Rules, c: Card): WhyT {
  if (!hand.includes(c)) return "notin";
  const { cards, rule } = legalWhy(hand, st, R);
  if (cards.includes(c)) return "";
  return rule || "follow";
}

/** Final values of a finished hand, with the moon. `pts` are the point cards' totals taken per seat. */
export function withMoon(R: Rules, v: number[], pts: number[]): number[] {
  if (!R.moon) return v;
  const tot = R.val.reduce((a, x) => a - x, 0);
  const sh = pts.findIndex((p) => p === tot);
  if (sh < 0 || tot <= 0) return v;
  return v.map((_, q) => (q === sh ? 0 : -tot));
}

// ---------- the fast open-card simulator (hands as 13-bit masks per suit) ----------
export class Sim {
  m = new Int32Array(16);
  tc = new Int8Array(4);
  ts = new Int8Array(4);
  v = new Float64Array(4);   // value taken so far per seat
  pts = new Float64Array(4); // point cards taken (for the moon)
  tricks = new Int8Array(4);
  wins = new Int8Array(13);
  pm = new Int32Array(4);    // penalty-card masks per suit
  val = new Float64Array(52);
  n = 0; winI = 0; turn = 0; left = 13; idx = 0; penLeft = 0; hb = 0; tb = 0;
  R: Rules = baseRules();
  copyFrom(o: Sim): void {
    this.m.set(o.m); this.tc.set(o.tc); this.ts.set(o.ts); this.v.set(o.v); this.pts.set(o.pts); this.tricks.set(o.tricks); this.wins.set(o.wins);
    this.pm.set(o.pm); this.val.set(o.val);
    this.n = o.n; this.winI = o.winI; this.turn = o.turn; this.left = o.left; this.idx = o.idx; this.penLeft = o.penLeft; this.hb = o.hb; this.tb = o.tb; this.R = o.R;
  }
  /**
   * A position: every hand (open), the tricks done so far (`done`, for values and counts), the trick on the
   * table, whose turn it is and the broken flags.
   */
  static from(R: Rules, hands: Card[][], done: Trick[], trick: Play[], turn: number, hb: boolean, tb: boolean): Sim {
    const s = new Sim();
    s.R = R;
    for (let c = 0; c < 52; c++) { s.val[c] = R.val[c]; if (R.val[c] < 0) s.pm[suitOf(c)] |= 1 << rankOf(c); }
    for (let p = 0; p < 4; p++) for (const c of hands[p]) s.m[p * 4 + suitOf(c)] |= 1 << rankOf(c);
    s.penLeft = penCount(R);
    for (const t of done) {
      const i = s.idx;
      let sum = R.trickVal + (i >= 11 ? R.lastTwo : 0), pp = 0;
      for (const p of t.plays) { sum += R.val[p.c]; if (R.val[p.c] < 0) { s.penLeft--; pp -= R.val[p.c]; } }
      s.v[t.win] += sum; s.pts[t.win] += pp; s.tricks[t.win]++; s.wins[i] = t.win;
      s.idx++; s.left--;
    }
    if (R.stop && s.penLeft <= 0 && done.length) s.left = 0;
    s.hb = hb ? 1 : 0; s.tb = tb ? 1 : 0;
    for (const pl of trick) { s.turn = pl.s; s.place(pl.c); }
    s.turn = turn;
    return s;
  }
  private place(c: number): void {
    const su = (c / 13) | 0;
    this.tc[this.n] = c; this.ts[this.n] = this.turn;
    if (this.n === 0) this.winI = 0;
    else {
      const w = this.tc[this.winI], ws = (w / 13) | 0;
      if (su === ws) { if (c > w) this.winI = this.n; }
      else if (su === this.R.trump) this.winI = this.n;
    }
    if (su === 1) this.hb = 1;
    if (su === this.R.trump) this.tb = 1;
    this.n++;
  }
  /** legal cards into out; returns the count */
  legal(out: Int8Array): number {
    const p = this.turn * 4, m = this.m, R = this.R, t = R.trump;
    let k = 0;
    const all = (s: number, mask: number) => { for (let r = 0; r < 13; r++) if (mask & (1 << r)) out[k++] = s * 13 + r; };
    if (this.n === 0) {
      if (R.lead2c && this.idx === 0 && (m[p + 3] & 1)) { out[0] = TWO_C; return 1; }
      const hl = R.heartsLock && !this.hb, tl = R.trumpLock && !this.tb && t >= 0;
      for (let s = 0; s < 4; s++) if (m[p + s] && !(hl && s === 1) && !(tl && s === t)) all(s, m[p + s]);
      if (k) return k;
      for (let s = 0; s < 4; s++) all(s, m[p + s]);
      return k;
    }
    const led = (this.tc[0] / 13) | 0;
    const L = m[p + led];
    if (L) {
      if (R.dump) {
        let hi = -1;
        for (let i = 0; i < this.n; i++) { const c = this.tc[i]; if (((c / 13) | 0) === led) hi = Math.max(hi, c % 13); }
        const under = L & this.pm[led] & ((1 << hi) - 1);
        if (hi > 0 && under) { all(led, under); return k; }
      }
      all(led, L);
      return k;
    }
    if (R.mustTrump && t >= 0 && m[p + t]) { all(t, m[p + t]); return k; }
    if (R.dump) {
      for (let s = 0; s < 4; s++) if (m[p + s] & this.pm[s]) all(s, m[p + s] & this.pm[s]);
      if (k) return k;
    }
    if (R.clean1 && this.idx === 0) {
      for (let s = 0; s < 4; s++) if (m[p + s] & ~this.pm[s]) all(s, m[p + s] & ~this.pm[s]);
      if (k) return k;
    }
    for (let s = 0; s < 4; s++) all(s, m[p + s]);
    return k;
  }
  play(c: number): void {
    this.m[this.turn * 4 + ((c / 13) | 0)] &= ~(1 << (c % 13));
    this.place(c);
    if (this.n < 4) { this.turn = (this.turn + 1) & 3; return; }
    const w = this.ts[this.winI];
    let sum = this.R.trickVal + (this.idx >= 11 ? this.R.lastTwo : 0), pp = 0;
    for (let i = 0; i < 4; i++) { const x = this.val[this.tc[i]]; sum += x; if (x < 0) { this.penLeft--; pp -= x; } }
    this.v[w] += sum; this.pts[w] += pp;
    this.tricks[w]++;
    this.wins[this.idx] = w;
    this.idx++;
    this.left--;
    if (this.R.stop && this.penLeft <= 0) this.left = 0;
    this.n = 0;
    this.turn = w;
  }
  /** would c take the lead in the current trick */
  beats(c: number): boolean {
    if (this.n === 0) return true;
    const w = this.tc[this.winI], ws = (w / 13) | 0, su = (c / 13) | 0;
    if (su === ws) return c > w;
    return su === this.R.trump;
  }
  /** true when no other seat holds a higher card of c's suit */
  master(c: number): boolean {
    const s = (c / 13) | 0, above = ~((2 << (c % 13)) - 1) & 0x1fff;
    for (let q = 0; q < 4; q++) if (q !== this.turn && (this.m[q * 4 + s] & above)) return false;
    return true;
  }
  /** what the current trick is worth to its taker so far (cards in it, the trick itself) */
  trickWorth(): number {
    let sum = this.R.trickVal + (this.idx >= 11 ? this.R.lastTwo : 0);
    for (let i = 0; i < this.n; i++) sum += this.val[this.tc[i]];
    return sum;
  }
  scores(): number[] { return withMoon(this.R, Array.from(this.v), Array.from(this.pts)); }
}

// ---------- the playout policy: an expert's rules of thumb with some randomness ----------
const buf = new Int8Array(13);
const rk = (c: number) => c % 13;
const su = (c: number) => (c / 13) | 0;
export function policy(s: Sim, rng: () => number, eps: number): number {
  const n = s.legal(buf);
  if (n === 1) return buf[0];
  if (rng() < eps) return buf[Math.floor(rng() * n)];
  const R = s.R, t = R.trump;
  if (R.trickVal > 0) {
    // a trump contract: take tricks (Batak-style)
    if (s.n === 0) {
      let best = -1;
      for (let i = 0; i < n; i++) if (s.master(buf[i])) { if (best < 0 || su(buf[best]) === t) best = i; }
      if (best >= 0) return buf[best];
      let lo = 0;
      for (let i = 1; i < n; i++) { const c = buf[i], l = buf[lo]; if ((su(l) === t && su(c) !== t) || (su(l) === t) === (su(c) === t) && rk(c) < rk(l)) lo = i; }
      return rng() < 0.75 ? buf[lo] : buf[Math.floor(rng() * n)];
    }
    const last = s.n === 3;
    let loWin = -1, loMaster = -1, lo = -1;
    for (let i = 0; i < n; i++) {
      const c = buf[i], r = rk(c), isT = su(c) === t;
      if (s.beats(c)) {
        if (loWin < 0 || r < rk(buf[loWin])) loWin = i;
        if (!last && s.master(c) && (loMaster < 0 || r < rk(buf[loMaster]))) loMaster = i;
      }
      if (lo < 0) lo = i;
      else { const l = buf[lo], lT = su(l) === t; if ((lT && !isT) || (lT === isT && r < rk(l))) lo = i; }
    }
    // partners don't exist: never waste a winner on a trick a later player will take anyway unless it's a master
    if (loWin >= 0) return buf[loMaster >= 0 ? loMaster : loWin];
    return buf[lo];
  }
  // a penalty hand: avoid taking what hurts, shed danger
  const worth = s.trickWorth();
  const danger = (c: number) => -s.val[c] * 4 + rk(c); // how much we want rid of a card
  if (s.n === 0) {
    // lead low in a suit where someone else is likely to go over; avoid leading penalty cards and masters
    let best = -1, bv = Infinity;
    for (let i = 0; i < n; i++) {
      const c = buf[i];
      let v = rk(c) * 2 - s.val[c] * 6 + (s.master(c) ? 8 : 0);
      if (R.lastTwo && s.idx < 11) v = -rk(c); // son iki: early on, clear high cards
      v += rng() * 3;
      if (v < bv) { bv = v; best = i; }
    }
    return buf[best];
  }
  const last = s.n === 3;
  const bad = worth < 0 || (!last && (R.trickVal < 0 || (R.lastTwo < 0 && s.idx >= 11))) || (!last && s.penLeft > 0);
  let duck = -1, win = -1, winLo = -1;
  for (let i = 0; i < n; i++) {
    const c = buf[i];
    if (!s.beats(c)) { if (duck < 0 || danger(c) > danger(buf[duck])) duck = i; }
    else {
      if (win < 0 || (s.val[c] >= s.val[buf[win]] && rk(c) > rk(buf[win]))) win = i;
      if (winLo < 0 || rk(c) < rk(buf[winLo])) winLo = i;
    }
  }
  if (duck >= 0 && (bad || s.val[buf[duck]] < 0)) return buf[duck];
  if (win >= 0) {
    // forced to win (or it's safe): take it with the highest card that isn't itself a penalty card
    if (bad && !last) return buf[winLo];
    return buf[win];
  }
  return buf[duck];
}

// ---------- 1. inference and sampling ----------
/** What one seat knows. */
export interface TKnow {
  me: number;
  hand: Card[];
  trick: Play[];
  done: Trick[];
  cnt: number[];
  hb: boolean;
  tb: boolean;
  /** cards known to be in another seat's hand (Hearts: the cards I passed), by seat */
  known?: Card[][];
  /** soft evidence: a seat that chose trump t is likely long in it */
  declarer?: number;
}

/** forbid[p][c]: seat p cannot hold card c (from the play so far). */
export function inferForbid(k: TKnow, R: Rules): boolean[][] {
  const f = [0, 1, 2, 3].map(() => new Array<boolean>(52).fill(false));
  const suitOff = (p: number, s: number) => { for (let r = 0; r < 13; r++) f[p][s * 13 + r] = true; };
  let hb = false, tb = false, first = true;
  for (const plays of [...k.done.map((t) => t.plays), k.trick]) {
    for (let i = 0; i < plays.length; i++) {
      const { s: p, c } = plays[i];
      const cs = suitOf(c);
      if (i === 0) {
        if (!(R.lead2c && first && c === TWO_C)) {
          const hl = R.heartsLock && !hb, tl = R.trumpLock && !tb && R.trump >= 0;
          if (hl && cs === 1) for (let s = 0; s < 4; s++) if (s !== 1 && !(tl && s === R.trump)) suitOff(p, s);
          if (tl && cs === R.trump) for (let s = 0; s < 4; s++) if (s !== R.trump && !(hl && s === 1)) suitOff(p, s);
        }
      } else {
        const led = suitOf(plays[0].c);
        if (cs !== led) {
          suitOff(p, led);
          if (R.mustTrump && R.trump >= 0 && cs !== R.trump) suitOff(p, R.trump);
          if (R.dump && R.val[c] >= 0) for (let x = 0; x < 52; x++) if (R.val[x] < 0) f[p][x] = true;
          if (R.clean1 && first && R.val[c] < 0) for (let x = 0; x < 52; x++) if (R.val[x] === 0) f[p][x] = true;
        } else if (R.dump) {
          let hi = -1;
          for (let j = 0; j < i; j++) if (suitOf(plays[j].c) === led) hi = Math.max(hi, rankOf(plays[j].c));
          const forced = R.val[c] < 0 && rankOf(c) < hi;
          if (!forced) for (let r = 0; r < hi; r++) if (R.val[led * 13 + r] < 0) f[p][led * 13 + r] = true;
        }
      }
      if (cs === 1) hb = true;
      if (cs === R.trump) tb = true;
    }
    if (plays.length === 4) first = false;
  }
  return f;
}

export function unseenT(k: TKnow): Card[] {
  const gone = new Set<Card>([...k.hand, ...k.trick.map((p) => p.c), ...k.done.flatMap((t) => t.plays.map((p) => p.c))]);
  const out: Card[] = [];
  for (let c = 0; c < 52; c++) if (!gone.has(c)) out.push(c);
  return out;
}

/** One deal of the unseen cards to the other seats, consistent with what is known. */
export function sampleT(k: TKnow, forbid: boolean[][], rng: () => number, pool = unseenT(k)): Card[][] {
  const out0: Card[][] = [[], [], [], []];
  const fixed = new Set<Card>();
  if (k.known) for (let q = 0; q < 4; q++) if (q !== k.me) for (const c of k.known[q] ?? []) if (pool.includes(c) && out0[q].length < k.cnt[q]) { out0[q].push(c); fixed.add(c); }
  const free = pool.filter((c) => !fixed.has(c));
  const need0 = k.cnt.map((n, q) => (q === k.me ? 0 : n - out0[q].length));
  for (let attempt = 0; attempt < 40; attempt++) {
    const relax = attempt >= 30;
    const cards = free.slice();
    for (let i = cards.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [cards[i], cards[j]] = [cards[j], cards[i]]; }
    const el = new Map<Card, number[]>(cards.map((c) => [c, [0, 1, 2, 3].filter((q) => q !== k.me && (relax || !forbid[q][c]))]));
    cards.sort((a, b) => el.get(a)!.length - el.get(b)!.length);
    const rem = need0.slice();
    const out: Card[][] = out0.map((x) => x.slice());
    let ok = true;
    for (const c of cards) {
      const cand = el.get(c)!.filter((q) => rem[q] > 0);
      if (!cand.length) { ok = false; break; }
      let tot = 0;
      for (const q of cand) tot += rem[q];
      let x = rng() * tot, pick = cand[cand.length - 1];
      for (const q of cand) { x -= rem[q]; if (x < 0) { pick = q; break; } }
      out[pick].push(c);
      rem[pick]--;
    }
    if (ok) return out;
  }
  const out: Card[][] = out0.map((x) => x.slice());
  let i = 0;
  for (let q = 0; q < 4; q++) for (let n = 0; n < need0[q]; n++) out[q].push(free[i++]);
  return out;
}

/** `n` deals, weighted by soft evidence (a trump declarer is likely long in trumps). */
export function sampleDealsT(k: TKnow, R: Rules, n: number, rng: () => number): Card[][][] {
  const forbid = inferForbid(k, R);
  const pool = unseenT(k);
  const d = k.declarer ?? -1;
  if (R.trump < 0 || d < 0 || d === k.me) return Array.from({ length: n }, () => sampleT(k, forbid, rng, pool));
  const played: Card[] = [...k.done.flatMap((t) => t.plays), ...k.trick].filter((p) => p.s === d).map((p) => p.c);
  const m = n * 3;
  const cands = Array.from({ length: m }, () => sampleT(k, forbid, rng, pool));
  const ws = cands.map((hs) => {
    const tl = [...hs[d], ...played].filter((c) => suitOf(c) === R.trump).length;
    return Math.pow(0.5, Math.max(0, 4 - tl)) + 1e-6;
  });
  const tot = ws.reduce((a, b) => a + b, 0);
  const out: Card[][][] = [];
  const step = tot / n;
  let x = rng() * step, acc = 0, i = 0;
  for (let j = 0; j < n; j++) {
    while (acc + ws[i] < x && i < m - 1) { acc += ws[i]; i++; }
    out.push(cands[i]);
    x += step;
  }
  return out;
}

// ---------- 2. determinized UCT ----------
interface Node { mv: number; who: number; n: number; w: number; kids: Node[]; untried: number[] | null }
const mk = (mv: number, who: number): Node => ({ mv, who, n: 0, w: 0, kids: [], untried: null });

function utilities(s: Sim, scale: number): number[] {
  const sc = s.scores();
  const tot = sc[0] + sc[1] + sc[2] + sc[3];
  return sc.map((v) => ((v - (tot - v) / 3) / scale) * 1.5);
}

export interface MoveStat {
  c: Card; n: number; u: number;
  /** chance this card takes the current trick */
  take: number;
  /** my expected value for the hand after it */
  val: number;
}
export interface PlayResult { best: Card; moves: MoveStat[]; exp: number; samples: number; iters: number; ms: number }
export const LEVELS: Record<Level, { samples: number; iters: number; ms: number; eps: number; sims: number; slip: number }> = {
  easy: { samples: 10, iters: 50, ms: 350, eps: 0.3, sims: 24, slip: 0.25 },
  normal: { samples: 32, iters: 160, ms: 900, eps: 0.15, sims: 70, slip: 0 },
  hard: { samples: 64, iters: 320, ms: 1800, eps: 0.1, sims: 140, slip: 0 },
};

export function choosePlayT(k: TKnow, R: Rules, level: Level, seed = (Math.random() * 2 ** 31) >>> 0, progress?: (d: unknown) => void): PlayResult {
  const t0 = Date.now();
  const L = LEVELS[level];
  const rng = seeded(seed);
  const st: TState = { trick: k.trick, hb: k.hb, tb: k.tb, first: k.done.length === 0 };
  const mine = legalT(k.hand, st, R);
  const stats = new Map<Card, MoveStat>(mine.map((c) => [c, { c, n: 0, u: 0, take: 0, val: 0 }]));
  // a forced card is still played out a little, so the console can say what it is likely to bring
  const iterCap = mine.length === 1 ? Math.max(12, L.iters >> 3) : L.iters;
  let iters = 0, samples = 0, expSum = 0;
  const rootTrick = k.done.length;
  const scale = stake(R);
  const deals = sampleDealsT(k, R, L.samples, rng);
  const work = new Sim();
  for (const hs of deals) {
    if (samples >= 4 && Date.now() - t0 > L.ms) break;
    samples++;
    hs[k.me] = k.hand.slice();
    const base = Sim.from(R, hs, k.done, k.trick, k.me, k.hb, k.tb);
    const root = mk(-1, -1);
    root.untried = mine.slice();
    for (let it = 0; it < iterCap; it++) {
      work.copyFrom(base);
      let node = root;
      const path: Node[] = [root];
      for (;;) {
        if (node.untried === null) { const n = work.left > 0 ? work.legal(buf2) : 0; node.untried = Array.from(buf2.subarray(0, n)); }
        if (node.untried.length) {
          const i = Math.floor(rng() * node.untried.length);
          const mv = node.untried[i];
          node.untried[i] = node.untried[node.untried.length - 1]; node.untried.pop();
          const ch = mk(mv, work.turn);
          node.kids.push(ch);
          work.play(mv);
          path.push(ch);
          break;
        }
        if (!node.kids.length) break;
        const lnN = Math.log(node.n + 1);
        let best = node.kids[0], bv = -Infinity;
        for (const ch of node.kids) {
          const v = ch.w / (ch.n + 1e-9) + 0.7 * Math.sqrt(lnN / (ch.n + 1e-9));
          if (v > bv) { bv = v; best = ch; }
        }
        work.play(best.mv);
        node = best;
        path.push(best);
      }
      while (work.left > 0) work.play(policy(work, rng, L.eps));
      const u = utilities(work, scale);
      for (const nd of path) { nd.n++; if (nd.who >= 0) nd.w += u[nd.who]; }
      const stt = stats.get(path[1].mv)!;
      const my = work.scores()[k.me];
      stt.take += work.idx > rootTrick && work.wins[rootTrick] === k.me ? 1 : 0;
      stt.val += my;
      expSum += my;
      iters++;
    }
    for (const ch of root.kids) { const stt = stats.get(ch.mv)!; stt.n += ch.n; stt.u += ch.w; }
    if (progress && samples % 8 === 0) progress({ samples, iters });
  }
  // take/val were summed per playout through that first move; n counts the same playouts
  const moves = [...stats.values()].map((m) => ({ c: m.c, n: m.n, u: m.n ? m.u / m.n : 0, take: m.n ? m.take / m.n : 0, val: m.n ? m.val / m.n : 0 }));
  moves.sort((a, b) => b.n - a.n || b.u - a.u);
  let best = moves[0]?.c ?? mine[0];
  if (L.slip > 0 && mine.length > 1 && rng() < L.slip) best = mine[Math.floor(rng() * mine.length)];
  return { best, moves, exp: iters ? expSum / iters : 0, samples, iters, ms: Date.now() - t0 };
}
const buf2 = new Int8Array(13);

/** Plays a whole hand out from a position with the policy; returns the values. */
export function rollout(s: Sim, rng: () => number, eps: number): number[] {
  while (s.left > 0) s.play(policy(s, rng, eps));
  return s.scores();
}

// ---------- 3. reading the rivals (console) ----------
export interface ReadT {
  /** void[p][suit] */
  void: boolean[][];
  /** expected cards per suit for every seat */
  len: number[][];
  /** chance each seat holds each of the watched cards */
  hold: { c: Card; p: number[] }[];
  samples: number;
}
/** Sampled beliefs about the other hands: suit lengths, voids and who holds the cards that matter. */
export function readT(k: TKnow, R: Rules, watch: Card[], n = 160, seed = 7): ReadT {
  const rng = seeded(seed);
  const forbid = inferForbid(k, R);
  const deals = sampleDealsT(k, R, n, rng);
  const len = [0, 1, 2, 3].map(() => [0, 0, 0, 0]);
  const gone = new Set<Card>([...k.trick.map((p) => p.c), ...k.done.flatMap((t) => t.plays.map((p) => p.c))]);
  const live = watch.filter((c) => !gone.has(c));
  const hold = live.map((c) => ({ c, p: [0, 0, 0, 0] }));
  for (const hs of deals) {
    for (let q = 0; q < 4; q++) {
      if (q === k.me) continue;
      for (const c of hs[q]) len[q][suitOf(c)]++;
    }
    for (const x of hold) { if (k.hand.includes(x.c)) x.p[k.me] += 1; else for (let q = 0; q < 4; q++) if (hs[q].includes(x.c)) x.p[q] += 1; }
  }
  const N = deals.length || 1;
  const voids = [0, 1, 2, 3].map((q) => [0, 1, 2, 3].map((s) => q !== k.me && [...Array(13).keys()].every((r) => forbid[q][s * 13 + r])));
  return { void: voids, len: len.map((r) => r.map((v) => v / N)), hold: hold.map((x) => ({ c: x.c, p: x.p.map((v) => v / N) })), samples: N };
}
