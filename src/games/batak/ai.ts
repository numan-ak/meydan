// Batak AI: Information Set Monte Carlo Tree Search by determinization.
//
// A bot only knows what its seat sees: its own cards, the bids, the trump and every card played so far.
// 1. Inference. Replaying the tricks gives hard facts: a player who did not follow suit is void in it; one
//    who could not trump is out of trumps; one who followed low when the rules force you to beat the
//    highest card holds nothing higher in that suit ("caps").
// 2. Sampling. It deals the unseen cards to the other seats many times, each deal consistent with those
//    caps and hand sizes. Bids are soft evidence: deals where a bidder looks too weak for the bid, or a
//    passer too strong to pass, are kept less often (importance resampling with a quick hand estimate).
// 3. Search. On each deal (now a game with open cards) it runs a UCT tree search over the rest of the hand,
//    with quick rule-of-thumb playouts. The visit counts of every candidate card are summed over all deals,
//    and the card with the most visits is played.
// Bidding: for each trump suit it deals the other 39 cards at random many times, plays the hand out with
// the playout policy, and counts its tricks. That gives a trick distribution; it bids the highest contract
// it expects to make with good odds.
import { seeded } from "../bomber/kit/rng";
import { FORCED_BID, MIN_BID, handScore, legal, rankOf, suitOf, winnerIdx, type Card, type Play, type Trick } from "./engine";

export type Level = "easy" | "normal" | "hard";

/** What one seat knows. */
export interface Knowledge {
  me: number;
  hand: Card[];
  trump: number;
  broken: boolean;
  trick: Play[];
  done: Trick[];
  bidder: number;
  high: number;
  bidLog: { s: number; b: number }[];
  cnt: number[];
  dealer: number;
}

// ---------- 1. inference ----------
/** caps[p][s]: the highest rank p can still hold in suit s (-1 = void, 12 = no limit). */
export function inferCaps(k: Knowledge): number[][] {
  const caps = [0, 1, 2, 3].map(() => [12, 12, 12, 12]);
  let broken = false;
  const tricks: Play[][] = [...k.done.map((t) => t.plays), k.trick];
  for (const plays of tricks) {
    for (let i = 0; i < plays.length; i++) {
      const { s, c } = plays[i];
      const cs = suitOf(c);
      if (i === 0) {
        // leading trump before it was broken means only trumps were left
        if (k.trump >= 0 && cs === k.trump && !broken) for (let x = 0; x < 4; x++) if (x !== k.trump) caps[s][x] = -1;
      } else {
        const sofar = plays.slice(0, i);
        const led = suitOf(sofar[0].c);
        const w = sofar[winnerIdx(sofar, k.trump)].c;
        const trumped = suitOf(w) === k.trump && led !== k.trump;
        if (cs !== led) {
          caps[s][led] = -1;
          if (k.trump >= 0 && cs !== k.trump) caps[s][k.trump] = -1;
          else if (trumped && cs === k.trump && rankOf(c) < rankOf(w)) caps[s][k.trump] = Math.min(caps[s][k.trump], rankOf(w));
        } else if (!trumped && rankOf(c) < rankOf(w)) {
          caps[s][led] = Math.min(caps[s][led], rankOf(w));
        }
      }
      if (cs === k.trump) broken = true;
    }
  }
  return caps;
}

/** Cards nobody has shown: not in my hand, not played. */
export function unseen(k: Knowledge): Card[] {
  const gone = new Set<Card>([...k.hand, ...k.trick.map((p) => p.c), ...k.done.flatMap((t) => t.plays.map((p) => p.c))]);
  const out: Card[] = [];
  for (let c = 0; c < 52; c++) if (!gone.has(c)) out.push(c);
  return out;
}

/** One deal of the unseen cards to the other seats, consistent with the caps. */
export function sampleHands(k: Knowledge, caps: number[][], rng: () => number, pool = unseen(k)): Card[][] {
  const need = k.cnt.map((n, q) => (q === k.me ? 0 : n));
  const elig = (c: Card) => { const r: number[] = []; for (let q = 0; q < 4; q++) if (q !== k.me && rankOf(c) <= caps[q][suitOf(c)]) r.push(q); return r; };
  for (let attempt = 0; attempt < 40; attempt++) {
    const relax = attempt >= 30;
    const cards = pool.slice();
    for (let i = cards.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [cards[i], cards[j]] = [cards[j], cards[i]]; }
    const el = new Map<Card, number[]>(cards.map((c) => [c, relax ? [0, 1, 2, 3].filter((q) => q !== k.me) : elig(c)]));
    cards.sort((a, b) => el.get(a)!.length - el.get(b)!.length);
    const rem = need.slice();
    const out: Card[][] = [[], [], [], []];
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
  // unreachable in practice: deal plainly
  const out: Card[][] = [[], [], [], []];
  const cards = pool.slice();
  for (let q = 0, i = 0; q < 4; q++) for (let n = 0; n < need[q]; n++) out[q].push(cards[i++]);
  return out;
}

/** A quick trick estimate of a 13-card hand with the given trump (used to weigh bids as evidence). */
export function strength(hand: Card[], trump: number): number {
  let v = 0;
  const len = [0, 0, 0, 0];
  for (const c of hand) len[suitOf(c)]++;
  for (let s = 0; s < 4; s++) {
    const rs = hand.filter((c) => suitOf(c) === s).map(rankOf);
    const L = len[s];
    if (rs.includes(12)) v += 1;
    if (rs.includes(11)) v += L >= 2 ? 0.8 : 0.25;
    if (rs.includes(10)) v += L >= 3 ? 0.5 : 0.1;
    if (rs.includes(9) && L >= 4) v += 0.25;
    if (s === trump) v += Math.max(0, L - 3) * 0.9;
    else {
      if (L >= 5) v += (L - 4) * 0.3;
      if (trump >= 0 && len[trump] >= 3 && L <= 1) v += (2 - L) * 0.45;
    }
  }
  return v;
}
export const bestStrength = (hand: Card[]): number => Math.max(...[0, 1, 2, 3].map((t) => strength(hand, t)));

/** How likely a deal is given the bids: soft evidence, 0..1. */
function bidLikelihood(k: Knowledge, hands: Card[][]): number {
  let w = 1;
  const played: Card[][] = [[], [], [], []];
  for (const p of [...k.done.flatMap((t) => t.plays), ...k.trick]) played[p.s].push(p.c);
  const sig = 1.3;
  for (let q = 0; q < 4; q++) {
    if (q === k.me) continue;
    const orig = [...hands[q], ...played[q]];
    if (orig.length !== 13) continue;
    let high = 0, last = -1, need = MIN_BID;
    for (const e of k.bidLog) {
      if (e.s === q) { last = e.b; if (e.b === 0) need = Math.max(MIN_BID, high + 1); }
      if (e.b > 0) high = e.b;
    }
    if (last < 0) continue;
    const est = q === k.bidder && k.trump >= 0 ? strength(orig, k.trump) : bestStrength(orig);
    if (last > 0 && !(k.high === FORCED_BID && q === k.bidder)) {
      const top = Math.max(...k.bidLog.filter((e) => e.s === q).map((e) => e.b));
      const deficit = top - 0.6 - est;
      if (deficit > 0) w *= Math.exp(-(deficit * deficit) / (2 * sig * sig));
    } else if (last === 0) {
      const excess = est - (need - 0.4);
      if (excess > 0) w *= Math.exp(-(excess * excess) / (2 * sig * sig));
    }
    if (q === k.bidder && k.trump >= 0) {
      const tl = orig.filter((c) => suitOf(c) === k.trump).length;
      if (tl < 4) w *= Math.pow(0.45, 4 - tl);
    }
  }
  return w;
}

/** `n` deals weighted by the bids (importance resampling from 3n candidates). */
export function sampleDeals(k: Knowledge, n: number, rng: () => number, useBids = true): Card[][][] {
  const caps = inferCaps(k);
  const pool = unseen(k);
  if (!useBids || !k.bidLog.length) return Array.from({ length: n }, () => sampleHands(k, caps, rng, pool));
  const m = n * 3;
  const cands = Array.from({ length: m }, () => sampleHands(k, caps, rng, pool));
  const ws = cands.map((hs) => bidLikelihood(k, hs) + 1e-6);
  const tot = ws.reduce((a, b) => a + b, 0);
  // systematic resampling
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

// ---------- 2. a fast open-card simulator (hands as 13-bit masks per suit) ----------
export class Sim {
  m = new Int32Array(16);
  tc = new Int8Array(4); // cards of the trick in order
  ts = new Int8Array(4); // their seats
  tricks = new Int8Array(4);
  wins = new Int8Array(13); // winner of trick i
  n = 0; winI = 0; turn = 0; left = 13; trump = -1; broken = 0; bidder = 0; bid = 5;
  copyFrom(o: Sim): void {
    this.m.set(o.m); this.tc.set(o.tc); this.ts.set(o.ts); this.tricks.set(o.tricks); this.wins.set(o.wins);
    this.n = o.n; this.winI = o.winI; this.turn = o.turn; this.left = o.left; this.trump = o.trump; this.broken = o.broken; this.bidder = o.bidder; this.bid = o.bid;
  }
  static from(hands: Card[][], trump: number, broken: boolean, trick: Play[], turn: number, tricks: number[], bidder: number, bid: number): Sim {
    const s = new Sim();
    for (let p = 0; p < 4; p++) for (const c of hands[p]) s.m[p * 4 + suitOf(c)] |= 1 << rankOf(c);
    s.trump = trump; s.broken = broken ? 1 : 0; s.bidder = bidder; s.bid = bid;
    for (let p = 0; p < 4; p++) s.tricks[p] = tricks[p];
    const played = tricks.reduce((a, b) => a + b, 0);
    s.left = 13 - played;
    s.turn = trick.length ? trick[0].s : turn;
    for (const pl of trick) { s.turn = pl.s; s.place(pl.c); }
    s.turn = turn;
    return s;
  }
  /** puts a card in the trick (no trick resolution) */
  private place(c: number): void {
    const su = (c / 13) | 0;
    this.tc[this.n] = c; this.ts[this.n] = this.turn;
    if (this.n === 0) this.winI = 0;
    else {
      const w = this.tc[this.winI], ws = (w / 13) | 0;
      if (su === ws) { if (c > w) this.winI = this.n; }
      else if (su === this.trump) this.winI = this.n;
    }
    if (su === this.trump) this.broken = 1;
    this.n++;
  }
  /** legal cards into out; returns the count */
  legal(out: Int8Array): number {
    const p = this.turn * 4, m = this.m, t = this.trump;
    let k = 0;
    const all = (s: number, mask: number) => { for (let r = 0; r < 13; r++) if (mask & (1 << r)) out[k++] = s * 13 + r; };
    if (this.n === 0) {
      let nonT = 0;
      for (let s = 0; s < 4; s++) if (s !== t) nonT |= m[p + s];
      for (let s = 0; s < 4; s++) if (m[p + s] && (s !== t || this.broken || !nonT)) all(s, m[p + s]);
      return k;
    }
    const led = (this.tc[0] / 13) | 0;
    const w = this.tc[this.winI], ws = (w / 13) | 0, wr = w % 13;
    const trumped = ws === t && led !== t;
    if (m[p + led]) {
      if (trumped) { all(led, m[p + led]); return k; }
      const hi = m[p + led] & ~((2 << wr) - 1);
      all(led, hi || m[p + led]);
      return k;
    }
    if (t >= 0 && m[p + t]) {
      if (trumped) { const hi = m[p + t] & ~((2 << wr) - 1); all(t, hi || m[p + t]); }
      else all(t, m[p + t]);
      return k;
    }
    for (let s = 0; s < 4; s++) all(s, m[p + s]);
    return k;
  }
  play(c: number): void {
    this.m[this.turn * 4 + ((c / 13) | 0)] &= ~(1 << (c % 13));
    this.place(c);
    if (this.n < 4) { this.turn = (this.turn + 1) & 3; return; }
    const w = this.ts[this.winI];
    this.tricks[w]++;
    this.wins[13 - this.left] = w;
    this.left--;
    this.n = 0;
    this.turn = w;
  }
  /** true when no other seat holds a higher card of c's suit */
  master(c: number): boolean {
    const s = (c / 13) | 0, above = ~((2 << (c % 13)) - 1) & 0x1fff;
    for (let q = 0; q < 4; q++) if (q !== this.turn && (this.m[q * 4 + s] & above)) return false;
    return true;
  }
  /** would c take the lead in the current trick */
  beats(c: number): boolean {
    if (this.n === 0) return true;
    const w = this.tc[this.winI], ws = (w / 13) | 0, su = (c / 13) | 0;
    if (su === ws) return c > w;
    return su === this.trump;
  }
  scores(): number[] { return handScore(Array.from(this.tricks), this.bidder, this.bid); }
}

const buf = new Int8Array(13);
/** The playout policy: cheap rules of thumb with some randomness. */
export function policy(s: Sim, rng: () => number, eps: number): number {
  const n = s.legal(buf);
  if (n === 1) return buf[0];
  if (rng() < eps) return buf[Math.floor(rng() * n)];
  const t = s.trump;
  if (s.n === 0) {
    // lead a sure winner (side suits first), else a low card
    let best = -1;
    for (let i = 0; i < n; i++) if (s.master(buf[i])) { if (best < 0 || ((buf[best] / 13) | 0) === t) best = i; }
    if (best >= 0) return buf[best];
    let lo = -1;
    for (let i = 0; i < n; i++) {
      const c = buf[i];
      if (lo < 0 || (c % 13) < (buf[lo] % 13) || (((buf[lo] / 13) | 0) === t && ((c / 13) | 0) !== t)) lo = i;
    }
    return lo >= 0 && rng() < 0.75 ? buf[lo] : buf[Math.floor(rng() * n)];
  }
  const last = s.n === 3;
  let loWin = -1, loMaster = -1, lo = -1;
  for (let i = 0; i < n; i++) {
    const c = buf[i], r = c % 13, isT = ((c / 13) | 0) === t;
    if (s.beats(c)) {
      if (loWin < 0 || r < buf[loWin] % 13) loWin = i;
      if (!last && s.master(c) && (loMaster < 0 || r < buf[loMaster] % 13)) loMaster = i;
    }
    if (lo < 0) lo = i;
    else {
      const lr = buf[lo] % 13, lT = ((buf[lo] / 13) | 0) === t;
      if ((lT && !isT) || (lT === isT && r < lr)) lo = i;
    }
  }
  if (loWin >= 0) return buf[loMaster >= 0 ? loMaster : loWin];
  return buf[lo];
}

function rollout(s: Sim, rng: () => number, eps: number): void {
  while (s.left > 0) s.play(policy(s, rng, eps));
}
function utilities(s: Sim): number[] {
  const sc = s.scores();
  const tot = sc[0] + sc[1] + sc[2] + sc[3];
  return sc.map((v) => (v - (tot - v) / 3) / 20);
}

// ---------- 3. determinized UCT ----------
interface Node { mv: number; who: number; n: number; w: number; kids: Node[]; untried: number[] | null }
const mk = (mv: number, who: number): Node => ({ mv, who, n: 0, w: 0, kids: [], untried: null });

export interface MoveStat { c: Card; n: number; u: number; win: number; tricks: number }
export interface PlayResult { best: Card; moves: MoveStat[]; dist: number[]; exp: number; samples: number; iters: number; ms: number }
export const LEVELS: Record<Level, { samples: number; iters: number; ms: number; eps: number; bidThr: number; bidSims: number; slip: number }> = {
  easy: { samples: 10, iters: 50, ms: 350, eps: 0.3, bidThr: 0.45, bidSims: 40, slip: 0.25 },
  normal: { samples: 32, iters: 160, ms: 900, eps: 0.15, bidThr: 0.5, bidSims: 90, slip: 0 },
  hard: { samples: 64, iters: 320, ms: 1800, eps: 0.1, bidThr: 0.5, bidSims: 160, slip: 0 },
};

export function choosePlay(k: Knowledge, level: Level, seed = (Math.random() * 2 ** 31) >>> 0, progress?: (d: unknown) => void): PlayResult {
  const t0 = Date.now();
  const L = LEVELS[level];
  const rng = seeded(seed);
  const mine = legal(k.hand, k.trick, k.trump, k.broken);
  const stats = new Map<Card, MoveStat>(mine.map((c) => [c, { c, n: 0, u: 0, win: 0, tricks: 0 }]));
  const dist = new Array(14).fill(0);
  let iters = 0, samples = 0;
  const rootTrick = k.done.length;
  const deals = sampleDeals(k, L.samples, rng);
  const work = new Sim();
  for (const hs of deals) {
    if (samples >= 4 && Date.now() - t0 > L.ms) break;
    samples++;
    hs[k.me] = k.hand.slice();
    const base = Sim.from(hs, k.trump, k.broken, k.trick, k.me, tricksOf(k), k.bidder, k.high);
    const root = mk(-1, -1);
    root.untried = mine.slice();
    for (let it = 0; it < L.iters; it++) {
      work.copyFrom(base);
      let node = root;
      const path: Node[] = [root];
      for (;;) {
        if (node.untried === null) { const n = work.left > 0 ? work.legal(buf) : 0; node.untried = Array.from(buf.subarray(0, n)); }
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
          const v = ch.w / (ch.n + 1e-9) + 0.75 * Math.sqrt(lnN / (ch.n + 1e-9));
          if (v > bv) { bv = v; best = ch; }
        }
        work.play(best.mv);
        node = best;
        path.push(best);
      }
      rollout(work, rng, L.eps);
      const u = utilities(work);
      for (const nd of path) { nd.n++; if (nd.who >= 0) nd.w += u[nd.who]; }
      const st = stats.get(path[1].mv)!;
      st.win += work.wins[rootTrick] === k.me ? 1 : 0;
      st.tricks += work.tricks[k.me];
      dist[work.tricks[k.me]]++;
      iters++;
    }
    for (const ch of root.kids) { const st = stats.get(ch.mv)!; st.n += ch.n; st.u += ch.w; }
    if (progress && samples % 8 === 0) progress({ samples, iters });
  }
  const moves = [...stats.values()].map((m) => ({ c: m.c, n: m.n, u: m.n ? m.u / m.n : 0, win: m.n ? m.win / m.n : 0, tricks: m.n ? m.tricks / m.n : 0 }));
  moves.sort((a, b) => b.n - a.n || b.u - a.u);
  let best = moves[0]?.c ?? mine[0];
  if (L.slip > 0 && mine.length > 1 && rng() < L.slip) best = mine[Math.floor(rng() * mine.length)];
  const tot = dist.reduce((a, b) => a + b, 0) || 1;
  const exp = dist.reduce((a, v, i) => a + v * i, 0) / tot;
  return { best, moves, dist: dist.map((v) => v / tot), exp, samples, iters, ms: Date.now() - t0 };
}
const tricksOf = (k: Knowledge): number[] => { const t = [0, 0, 0, 0]; for (const d of k.done) t[d.win]++; return t; };

// ---------- 4. bidding by simulated trick expectation ----------
export interface BidEval { exp: number[]; dist: number[][]; best: number; max: number; p: number[] }
/** Deals the 39 unseen cards at random many times per trump suit and plays each hand out. */
export function evalBid(hand: Card[], level: Level, seed = (Math.random() * 2 ** 31) >>> 0): BidEval {
  const L = LEVELS[level];
  const rng = seeded(seed);
  const rest: Card[] = [];
  for (let c = 0; c < 52; c++) if (!hand.includes(c)) rest.push(c);
  const exp: number[] = [], dist: number[][] = [];
  const s = new Sim();
  for (let t = 0; t < 4; t++) {
    const d = new Array(14).fill(0);
    for (let i = 0; i < L.bidSims; i++) {
      for (let j = rest.length - 1; j > 0; j--) { const x = Math.floor(rng() * (j + 1)); [rest[j], rest[x]] = [rest[x], rest[j]]; }
      const hs = [hand, rest.slice(0, 13), rest.slice(13, 26), rest.slice(26)];
      const base = Sim.from(hs, t, false, [], 0, [0, 0, 0, 0], 0, MIN_BID);
      s.copyFrom(base);
      rollout(s, rng, 0.08);
      d[s.tricks[0]]++;
    }
    const n = L.bidSims;
    dist.push(d.map((v) => v / n));
    exp.push(d.reduce((a, v, i) => a + v * i, 0) / n);
  }
  let best = 0;
  for (let t = 1; t < 4; t++) if (exp[t] > exp[best]) best = t;
  // P(tricks ≥ b) for the best trump
  const p = Array.from({ length: 14 }, (_, b) => dist[best].slice(b).reduce((a, v) => a + v, 0));
  let max = 0;
  for (let b = MIN_BID; b <= 13; b++) if (p[b] >= L.bidThr) max = b;
  if (level === "easy" && max > 0 && rng() < 0.3) max = Math.min(13, max + 1);
  return { exp, dist, best, max, p };
}
/** The bid a bot makes now (0 = pass) given its evaluation and the auction. */
export function bidFor(ev: BidEval, minNow: number): number {
  return ev.max >= minNow ? minNow : 0;
}

// ---------- 5. reading the rivals (console) ----------
export interface Read { caps: number[][]; len: number[][]; hi: number[][]; est: number[]; samples: number }
/** Expected suit lengths and honours (A, K, Q) of every other seat, from weighted deals. */
export function readTable(k: Knowledge, n = 160, seed = 7): Read {
  const rng = seeded(seed);
  const caps = inferCaps(k);
  const deals = sampleDeals(k, n, rng);
  const len = [0, 1, 2, 3].map(() => [0, 0, 0, 0]);
  const hi = [0, 1, 2, 3].map(() => [0, 0, 0, 0]);
  const est = [0, 0, 0, 0];
  const trump = k.trump >= 0 ? k.trump : -1;
  for (const hs of deals) {
    for (let q = 0; q < 4; q++) {
      if (q === k.me) continue;
      for (const c of hs[q]) { len[q][suitOf(c)]++; if (rankOf(c) >= 10) hi[q][suitOf(c)]++; }
      est[q] += trump >= 0 ? strength(hs[q], trump) : bestStrength(hs[q]);
    }
  }
  const N = deals.length || 1;
  return { caps, len: len.map((r) => r.map((v) => v / N)), hi: hi.map((r) => r.map((v) => v / N)), est: est.map((v) => v / N), samples: N };
}
