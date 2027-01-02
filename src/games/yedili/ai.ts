// Pis Yedili bots: a model of the rivals' hands, then Monte Carlo rollouts.
//
// 1. Opponent hand modelling. Everything that happened at the table is in the log: each time a rival drew
//    instead of playing, it had no card that fitted (no card of the suit to follow, none of the top card's
//    rank, no jack), and one who took the 7s' stack had no 7. Those facts hold for the cards it held then,
//    until it plays them away; cards drawn later are free. So each rival gets "k of its cards avoid this
//    set", and the unseen cards (not in my hand, not in the discard pile) are dealt to the rivals and the
//    stock many times, in ways that respect those facts.
// 2. Rollouts. On every such deal, each candidate (every playable card, a jack with each sensible suit,
//    drawing) is played and the hand is played out to the end by a quick expert policy for everyone (shed
//    the costly cards, keep jacks for the end, punish a rival about to go out with 7s and 8s, follow the
//    suit you hold most). A candidate's worth is the average of (the rivals' average penalty − mine) at the
//    end, and how often I went out first.
// easy: the quick policy with mistakes. normal: 80 deals. hard: 500 deals and a second suit choice per jack.
import { seeded } from "../bomber/kit/rng";
import {
  ACE, EIGHT, JACK, SEVEN, act, canDraw, cardPenalty, fits, handPenalty, legal, next, rankOf, suitOf, type Act, type Card, type Ev, type Round,
} from "./engine";

export type Level = "easy" | "normal" | "hard";

export interface Knowledge {
  n: number; me: number; hand: Card[]; pile: Card[]; suit: number; dir: 1 | -1; pending: number; drew: boolean; drawn: Card;
  cnt: number[]; stockN: number; log: Ev[]; start: Card; dealer: number;
}
export function knowledge(r: Round, s: number): Knowledge {
  return {
    n: r.n, me: s, hand: r.hands[s].slice(), pile: r.pile.slice(), suit: r.suit, dir: r.dir, pending: r.pending, drew: r.drew && r.turn === s, drawn: r.turn === s ? r.drawn : -1,
    cnt: r.hands.map((h) => h.length), stockN: r.stock.length, log: r.log.slice(), start: r.start, dealer: r.dealer,
  };
}

/** Per seat: cards known to be missing from the oldest `k` cards of its hand. */
export interface Belief { mask: boolean[]; k: number }
export function infer(k: Knowledge): Belief[] {
  const bel: Belief[] = Array.from({ length: k.n }, () => ({ mask: Array(52).fill(false), k: 0 }));
  // hand sizes at the start of the hand, worked back from now
  const size = k.cnt.slice();
  for (const e of k.log) { if (e.k === "play") size[e.s]++; else if (e.k === "draw" || e.k === "take") size[e.s] -= e.n ?? 0; }
  let top = k.start, suit = suitOf(k.start), pending = 0;
  for (let i = 0; i < k.log.length; i++) {
    const e = k.log[i];
    if (e.k === "play" && e.c !== undefined) {
      top = e.c; suit = e.suit ?? suitOf(e.c);
      if (rankOf(e.c) === SEVEN) pending += 2;
      size[e.s]--;
      bel[e.s].k = Math.min(bel[e.s].k, size[e.s]);
    } else if (e.k === "draw" || e.k === "take") {
      // drew at the start of the turn (the previous event wasn't this seat's own draw)
      const X: boolean[] = Array(52).fill(false);
      if (e.k === "take") for (let sx = 0; sx < 4; sx++) X[sx * 13 + SEVEN] = true;
      else for (let c = 0; c < 52; c++) if (rankOf(c) === JACK || suitOf(c) === suit || rankOf(c) === rankOf(top)) X[c] = true;
      const b = bel[e.s];
      if (b.k >= size[e.s] && b.k > 0) b.mask = b.mask.map((v, c) => v || X[c]);
      else b.mask = X;
      b.k = size[e.s];
      size[e.s] += e.n ?? 0;
      if (e.k === "take") pending = 0;
    }
  }
  void pending;
  return bel;
}

/** Cards whose place I don't know: not in my hand, not in the discard pile. */
export function unseen(k: Knowledge): Card[] {
  const known = new Set<Card>([...k.hand, ...k.pile]);
  const out: Card[] = [];
  for (let c = 0; c < 52; c++) if (!known.has(c)) out.push(c);
  return out;
}

function shuffle<T>(a: T[], rng: () => number): T[] {
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
/** One deal of the unseen cards consistent with the beliefs: rivals' hands and the stock. */
export function sample(k: Knowledge, bel: Belief[], rng: () => number): { hands: Card[][]; stock: Card[] } {
  const pool = shuffle(unseen(k), rng);
  const taken = new Set<Card>();
  const hands: Card[][] = Array.from({ length: k.n }, () => []);
  hands[k.me] = k.hand.slice();
  const opp = Array.from({ length: k.n }, (_, s) => s).filter((s) => s !== k.me).sort((a, b) => bel[b].k - bel[a].k);
  // constrained cards first
  for (const s of opp) {
    const need = Math.min(bel[s].k, k.cnt[s]);
    for (const c of pool) { if (hands[s].length >= need) break; if (!taken.has(c) && !bel[s].mask[c]) { hands[s].push(c); taken.add(c); } }
  }
  for (const s of opp) for (const c of pool) { if (hands[s].length >= k.cnt[s]) break; if (!taken.has(c)) { hands[s].push(c); taken.add(c); } }
  const stock = pool.filter((c) => !taken.has(c));
  return { hands, stock };
}

// ---------- the quick expert policy (rollouts, easy bots, the timer) ----------
/** The suit a jack should name: the one I hold most of (after playing it), ties to the rival's weak suit. */
export function bestSuit(hand: Card[], without: Card = -1): number {
  const n = [0, 0, 0, 0];
  for (const c of hand) if (c !== without && rankOf(c) !== JACK) n[suitOf(c)] += 1 + cardPenalty(c) / 40;
  let b = 0;
  for (let s = 1; s < 4; s++) if (n[s] > n[b]) b = s;
  return b;
}
function scoreCard(r: Round, s: number, c: Card): number {
  const hand = r.hands[s];
  const nx = next(r, s);
  const danger = r.hands[nx].length <= 2;
  const rk = rankOf(c);
  let v = cardPenalty(c) * 0.35;
  const after = rk === JACK ? bestSuit(hand, c) : suitOf(c);
  v += 2.2 * hand.filter((x) => x !== c && suitOf(x) === after && rankOf(x) !== JACK).length;
  if (rk === SEVEN) v += 4 + (danger ? 10 : 0);
  if (rk === EIGHT || (rk === ACE && r.n === 2)) v += 3 + (danger ? 8 : 0);
  if (rk === ACE && r.n > 2) v += danger ? 6 : 1;
  if (rk === JACK) v -= hand.length > 2 ? 14 : 0;
  if (hand.length === 2 && rk !== JACK && hand.some((x) => rankOf(x) === JACK)) v += 6; // keep the jack to go out
  return v;
}
export function quickAct(r: Round, s: number, rng: () => number, eps = 0): Act {
  const leg = legal(r, s);
  if (!leg.length) return canDraw(r, s) ? { a: "draw" } : { a: "pass" };
  let best = leg[0], bv = -1e9;
  if (eps > 0 && rng() < eps) best = leg[Math.floor(rng() * leg.length)];
  else for (const c of leg) { const v = scoreCard(r, s, c) + rng() * 0.3; if (v > bv) { bv = v; best = c; } }
  return rankOf(best) === JACK ? { a: "play", c: best, suit: bestSuit(r.hands[s], best) } : { a: "play", c: best };
}

// ---------- rollouts ----------
function world(k: Knowledge, hands: Card[][], stock: Card[], rng: () => number): Round {
  return {
    n: k.n, dealer: k.dealer, hands, stock, pile: k.pile.slice(), suit: k.suit, dir: k.dir, turn: k.me, pending: k.pending,
    drawn: k.drawn, drew: k.drew, phase: "play", winner: -1, stuck: 0, seed: (rng() * 2 ** 31) | 0, log: [], start: k.start, reshuffles: 0,
  };
}
function utility(r: Round, me: number): number {
  const pen = r.hands.map(handPenalty);
  if (r.winner >= 0) {
    const last = r.log.filter((e) => e.k === "play").pop();
    const mult = last && last.c !== undefined && rankOf(last.c) === JACK ? 2 : 1;
    for (let i = 0; i < pen.length; i++) pen[i] = i === r.winner ? 0 : pen[i] * mult;
  }
  let o = 0;
  for (let i = 0; i < pen.length; i++) if (i !== me) o += pen[i];
  return o / (pen.length - 1) - pen[me];
}
function rollout(r: Round, me: number, rng: () => number): void {
  let steps = 0;
  while (r.phase === "play" && steps++ < 400) {
    const s = r.turn;
    const x = quickAct(r, s, rng, 0.06);
    if (act(r, s, x)) act(r, s, canDraw(r, s) ? { a: "draw" } : { a: "pass" });
  }
  void me;
}

export interface Cand { key: string; a: Act; n: number; u: number; win: number; pen: number }
export interface PlayResult { best: Act; cands: Cand[]; samples: number; ms: number }
export const LEVELS: Record<Level, { samples: number; eps: number }> = {
  easy: { samples: 0, eps: 0.25 },
  normal: { samples: 80, eps: 0 },
  hard: { samples: 500, eps: 0 },
};
const keyOf = (a: Act) => (a.a === "play" ? `${a.c}${a.suit !== undefined ? ":" + a.suit : ""}` : a.a);

/** The candidate actions of the seat to move. */
export function candidates(k: Knowledge, hard: boolean): Act[] {
  const r = world(k, [], [], () => 0.5);
  r.hands = Array.from({ length: k.n }, (_, s) => (s === k.me ? k.hand.slice() : []));
  r.stock = Array(k.stockN).fill(0);
  const leg = legal(r, k.me);
  const out: Act[] = [];
  for (const c of leg) {
    if (rankOf(c) === JACK) {
      const order = [0, 1, 2, 3].sort((a, b) => k.hand.filter((x) => x !== c && suitOf(x) === b).length - k.hand.filter((x) => x !== c && suitOf(x) === a).length);
      for (const su of order.slice(0, hard ? 2 : 1)) out.push({ a: "play", c, suit: su });
    } else out.push({ a: "play", c });
  }
  if (!k.drew) out.push({ a: "draw" });
  else if (!out.length || k.drew) out.push({ a: "pass" });
  return out;
}

export function choose(k: Knowledge, level: Level, seed = (Math.random() * 2 ** 31) >>> 0): PlayResult {
  const t0 = Date.now();
  const rng = seeded(seed);
  const cands = candidates(k, level === "hard");
  const stats: Cand[] = cands.map((a) => ({ key: keyOf(a), a, n: 0, u: 0, win: 0, pen: 0 }));
  const lv = LEVELS[level];
  if (cands.length === 1) return { best: cands[0], cands: stats, samples: 0, ms: 0 };
  if (lv.samples === 0) {
    // easy: the quick policy straight, with slips
    const r = world(k, Array.from({ length: k.n }, (_, s) => (s === k.me ? k.hand.slice() : Array(k.cnt[s]).fill(0))), Array(k.stockN).fill(0), rng);
    const a = quickAct(r, k.me, rng, lv.eps);
    return { best: a, cands: stats, samples: 0, ms: Date.now() - t0 };
  }
  const bel = infer(k);
  for (let i = 0; i < lv.samples; i++) {
    const d = sample(k, bel, rng);
    for (const st of stats) {
      const r = world(k, d.hands.map((h) => h.slice()), d.stock.slice(), rng);
      if (act(r, k.me, st.a)) continue;
      // after a voluntary draw, play the drawn card if the quick policy likes it
      if (st.a.a === "draw" && r.phase === "play" && r.turn === k.me) {
        const x = quickAct(r, k.me, rng, 0);
        if (act(r, k.me, x)) act(r, k.me, { a: "pass" });
      }
      rollout(r, k.me, rng);
      st.n++;
      st.u += utility(r, k.me);
      st.win += r.winner === k.me ? 1 : 0;
      st.pen += handPenalty(r.hands[k.me]) * (r.winner >= 0 && r.winner !== k.me ? 1 : 1);
    }
  }
  for (const st of stats) if (st.n) { st.u /= st.n; st.win /= st.n; st.pen /= st.n; }
  stats.sort((a, b) => b.u - a.u);
  return { best: stats[0].a, cands: stats, samples: lv.samples, ms: Date.now() - t0 };
}

// ---------- the console: what the bot believes each rival holds ----------
export interface Read { suits: number[][]; p7: number[]; pJ: number[]; lacks: number[][]; samples: number }
export function readTable(k: Knowledge, n = 150, seed = 11): Read {
  const rng = seeded(seed);
  const bel = infer(k);
  const suits = Array.from({ length: k.n }, () => [0, 0, 0, 0]);
  const p7 = Array(k.n).fill(0), pJ = Array(k.n).fill(0);
  for (let i = 0; i < n; i++) {
    const d = sample(k, bel, rng);
    for (let s = 0; s < k.n; s++) {
      if (s === k.me) continue;
      const h = d.hands[s];
      for (const c of h) suits[s][suitOf(c)]++;
      if (h.some((c) => rankOf(c) === SEVEN)) p7[s]++;
      if (h.some((c) => rankOf(c) === JACK)) pJ[s]++;
    }
  }
  // the suits a rival is known to lack among its older cards
  const lacks = bel.map((b, s) => (s === k.me || b.k === 0 ? [] : [0, 1, 2, 3].filter((su) => Array.from({ length: 13 }, (_, r) => su * 13 + r).every((c) => b.mask[c] || rankOf(c) === JACK))));
  return { suits: suits.map((x) => x.map((v) => v / n)), p7: p7.map((v) => v / n), pJ: pJ.map((v) => v / n), lacks, samples: n };
}
export { fits };
