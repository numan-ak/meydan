// Pişti bots: card counting and the expected value of what is left on the table.
//
// A bot sees what its seat sees: its hand, every card played so far, the pile, the shown bottom card of the
// stock (which the dealer will get with the last deal) and, if its side took the first pile, the three
// face-down centre cards. Everything else is the "unseen pool": the rivals' hands, the stock and the centre
// cards nobody on its side has seen. From the pool it works out, for every rank, how many are still out
// and the chance that the next player holds one (hypergeometric: 1 − C(U−k, h) / C(U, h)).
//
// normal: one-ply expected value. Taking the pile scores its points (+ pişti) and a share of the "most cards"
//   bonus; a card left on the pile is weighed by what the next rival would take with it (rank match or
//   jack) times the chance they hold one, and in partnerships by the partner's chance to take it back.
//   Jacks are worth keeping, so spending one costs a little unless the pile is fat.
// hard: the same counting to sample the rivals' hands (determinization), then every candidate card is
//   played out to the end of the deal (or of the hand, on the last deal) against rivals that also count,
//   averaging the score difference over a few hundred deals.
// easy: takes what it sees, otherwise plays something cheap, and now and then just anything.
import { seeded } from "../bomber/kit/rng";
import { JACK, cardValue, isJack, pistiOf, rankOf, takes, team, type Card, type Round } from "./engine";

export type Level = "easy" | "normal" | "hard";
const MOST = 3 / 27; // a card's share of the "most cards" bonus

export interface Knowledge {
  n: number; me: number; hand: Card[]; pile: Card[]; hidden: number;
  /** cards played so far, in order */
  played: Card[];
  /** the centre cards if my side has seen them */
  centre: Card[] | null;
  bottom: Card; stock: number; dealer: number; cnt: number[];
  /** cards taken per team so far (for the "most cards" bonus) */
  takenN: number[];
  /** the hand's very last card is mine to play */
  last: boolean;
}

export function knowledge(r: Round, s: number): Knowledge {
  return {
    n: r.n, me: s, hand: r.hands[s].slice(), pile: r.pile.slice(), hidden: r.hidden, played: r.log.map((m) => m.c),
    centre: r.centreTo === team(s) ? r.centre.slice() : null, bottom: r.bottom, stock: r.stock.length, dealer: r.dealer,
    cnt: r.hands.map((x) => x.length), takenN: r.taken.map((x) => x.length),
    last: r.stock.length === 0 && r.hands.reduce((a, h) => a + h.length, 0) === 1,
  };
}

/** Where the bottom card is: -1 still in the stock, or the seat holding it (only ever the dealer). */
function bottomAt(k: Knowledge): number {
  if (k.played.includes(k.bottom) || k.hand.includes(k.bottom)) return -2;
  return k.stock === 0 ? k.dealer : -1;
}
/** The unseen pool: cards whose place this seat doesn't know (rivals' hands, stock, unseen centre cards). */
export function pool(k: Knowledge): Card[] {
  const known = new Set<Card>([...k.hand, ...k.played, ...k.pile.slice(k.hidden), ...(k.centre ?? [])]);
  if (bottomAt(k) !== -2) known.add(k.bottom);
  const out: Card[] = [];
  for (let c = 0; c < 52; c++) if (!known.has(c)) out.push(c);
  return out;
}

/** P(a hand of h cards drawn from a pool of U holds at least one of k special cards). */
export function pAny(U: number, k: number, h: number): number {
  if (k <= 0 || h <= 0 || U <= 0) return 0;
  if (h >= U) return 1;
  let p = 1;
  for (let i = 0; i < h; i++) p *= Math.max(0, U - k - i) / (U - i);
  return 1 - p;
}

export interface Read {
  /** per rank (0..12): how many are still unseen */
  out: number[];
  /** per rank: chance the next player holds at least one */
  pNext: number[];
  pool: number; next: number;
  /** the pile's worth right now (points, cards) */
  pileVal: number;
  bottomAt: number;
}
const others = (k: Knowledge) => Array.from({ length: k.n - 1 }, (_, i) => (k.me + 1 + i) % k.n);
export function readTable(k: Knowledge): Read {
  const p = pool(k);
  const out = Array(13).fill(0);
  for (const c of p) out[rankOf(c)]++;
  const nx = (k.me + 1) % k.n;
  const bAt = bottomAt(k);
  const U = p.length;
  const pNext = out.map((o, r) => {
    if (bAt === nx && rankOf(k.bottom) === r) return 1;
    const h = k.cnt[nx] - (bAt === nx ? 1 : 0);
    return pAny(U, o, h);
  });
  return { out, pNext, pool: U, next: nx, pileVal: pileWorth(k.pile), bottomAt: bAt };
}
const pileWorth = (pile: Card[]): number => pile.reduce((a, c) => a + cardValue(c), 0) + pile.length * MOST;

export interface MoveStat { c: Card; ev: number; take: number; risk: number; pisti: number }
export interface PlayResult { best: Card; moves: MoveStat[]; samples: number; ms: number; read: Read }

/** One-ply expected value of each card (the "normal" bot, and the prior of the hard one). */
export function evaluate(k: Knowledge): MoveStat[] {
  const rd = readTable(k);
  const nx = rd.next;
  const partner = k.n === 4 ? (k.me + 2) % 4 : -1;
  const U = rd.pool;
  const late = k.stock === 0; // the last deal: fewer chances left, jacks are worth less in hand
  const hold = (c: Card) => (isJack(c) ? (late ? 1.2 : 2.6) : 0);
  const pHas = (seat: number, rank: number) => {
    if (seat < 0) return 0;
    if (rd.bottomAt === seat && rankOf(k.bottom) === rank) return 1;
    return pAny(U, rd.out[rank] - (rd.bottomAt === seat && rankOf(k.bottom) === rank ? 1 : 0), k.cnt[seat] - (rd.bottomAt === seat ? 1 : 0));
  };
  return k.hand.map((c) => {
    if (takes(k.pile, c)) {
      const pi = pistiOf(k.pile, c, k.last);
      let gain = pileWorth(k.pile) + cardValue(c) + MOST + pi;
      // a jack on a thin pile is a waste unless the pile is worth it
      if (isJack(c) && rankOf(k.pile[k.pile.length - 1]) !== JACK) gain -= hold(c);
      // the table is empty after taking: the rival leads into my (or my partner's) hand next
      gain += 0.6;
      return { c, ev: gain, take: 1, risk: 0, pisti: pi };
    }
    const after = [...k.pile, c];
    const worth = pileWorth(after);
    const single = after.length === 1;
    // the next rival takes it with the same rank (pişti on a single card) or a jack
    const r = rankOf(c);
    const pR = pHas(nx, r);
    const jWorth = worth + (single && isJack(c) ? 20 : 0);
    const pJ = pHas(nx, JACK) * (jWorth >= 2.5 || after.length >= 4 ? 0.85 : 0.25) * (isJack(c) && !single ? 1 : 1);
    const pTake = Math.min(1, pR + (1 - pR) * pJ);
    let lossIf = worth + (single ? (isJack(c) ? 20 : 10) * (pR / Math.max(pTake, 1e-6)) : 0);
    if (k.last) lossIf = 0;
    let ev = -pTake * lossIf - cardValue(c) * 0.1 - hold(c);
    // partnerships: if the rival doesn't take, my partner may
    if (partner >= 0 && !k.last) ev += (1 - pTake) * pHas(partner, r) * (worth * 0.9 + (single ? 0 : 0));
    // a card whose rank is all out is safe to leave (card counting)
    if (rd.out[r] === 0 && !isJack(c)) ev += 0.35;
    return { c, ev, take: 0, risk: pTake, pisti: 0 };
  }).sort((a, b) => b.ev - a.ev);
}

// ---------- determinized playouts (hard) ----------
function sampleHands(k: Knowledge, rng: () => number): Card[][] {
  const p = pool(k);
  for (let i = p.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [p[i], p[j]] = [p[j], p[i]]; }
  const hands: Card[][] = Array.from({ length: k.n }, () => []);
  hands[k.me] = k.hand.slice();
  const bAt = bottomAt(k);
  let at = 0;
  for (const s of others(k)) {
    const need = k.cnt[s];
    if (bAt === s) hands[s].push(k.bottom);
    while (hands[s].length < need && at < p.length) hands[s].push(p[at++]);
  }
  return hands;
}
/** A quick counting policy for the playouts: take when worth it, else leave the safest, cheapest card. */
function quick(hand: Card[], pile: Card[], seen: Int8Array, last: boolean): Card {
  let best = hand[0], bv = -1e9;
  for (const c of hand) {
    let v: number;
    if (takes(pile, c)) {
      v = pileWorth(pile) + cardValue(c) + pistiOf(pile, c, last) + 0.5;
      if (isJack(c) && rankOf(pile[pile.length - 1]) !== JACK) v -= 2.2;
    } else {
      const out = 4 - seen[rankOf(c)];
      v = -(pileWorth(pile) + cardValue(c) + (pile.length === 0 ? 8 : 0)) * (out / 4) * 0.8 - cardValue(c) * 0.2 - (isJack(c) ? 2.5 : 0);
    }
    if (v > bv) { bv = v; best = c; }
  }
  return best;
}
function playout(k: Knowledge, hands: Card[][], first: Card, rng: () => number): number {
  const seen = new Int8Array(13);
  for (const c of k.played) seen[rankOf(c)]++;
  for (const c of k.pile) seen[rankOf(c)]++;
  let pile = k.pile.slice();
  let s = k.me;
  const gain = [0, 0];
  let left = hands.reduce((a, h) => a + h.length, 0);
  const finalDeal = k.stock === 0;
  let lastTaker = -1;
  let c = first;
  for (;;) {
    const h = hands[s];
    h.splice(h.indexOf(c), 1);
    left--;
    const last = finalDeal && left === 0;
    seen[rankOf(c)]++;
    if (takes(pile, c)) {
      gain[team(s)] += pileWorth(pile) + cardValue(c) + MOST + pistiOf(pile, c, last);
      pile = [];
      lastTaker = s;
    } else pile.push(c);
    if (left === 0) break;
    s = (s + 1) % k.n;
    if (!hands[s].length) break;
    c = rng() < 0.08 ? hands[s][Math.floor(rng() * hands[s].length)] : quick(hands[s], pile, seen, finalDeal && left === 1);
  }
  if (finalDeal && pile.length && lastTaker >= 0) gain[team(lastTaker)] += pileWorth(pile);
  const me = team(k.me);
  return gain[me] - gain[1 - me];
}

export const LEVELS: Record<Level, { samples: number; slip: number }> = {
  easy: { samples: 0, slip: 0.35 },
  normal: { samples: 0, slip: 0.04 },
  hard: { samples: 320, slip: 0 },
};

export function choosePlay(k: Knowledge, level: Level, seed = (Math.random() * 2 ** 31) >>> 0): PlayResult {
  const t0 = Date.now();
  const rng = seeded(seed);
  const read = readTable(k);
  let moves = evaluate(k);
  let samples = 0;
  if (level === "hard" && k.hand.length > 1) {
    const tot = new Map<Card, number>(moves.map((m) => [m.c, 0]));
    const n = LEVELS.hard.samples;
    for (let i = 0; i < n; i++) {
      const hands = sampleHands(k, rng);
      for (const m of moves) tot.set(m.c, tot.get(m.c)! + playout(k, hands.map((h) => h.slice()), m.c, rng));
    }
    samples = n;
    // blend: the playouts' average with a little of the one-ply prior (it knows about jacks to come)
    moves = moves.map((m) => ({ ...m, ev: tot.get(m.c)! / n + 0.25 * m.ev })).sort((a, b) => b.ev - a.ev);
  }
  let best = moves[0].c;
  if (level === "easy") {
    const caps = moves.filter((m) => m.take);
    if (rng() < LEVELS.easy.slip) best = k.hand[Math.floor(rng() * k.hand.length)];
    else if (caps.length) best = caps.sort((a, b) => b.ev - a.ev)[0].c;
    else { const cheap = k.hand.filter((c) => !isJack(c) && cardValue(c) === 0); best = (cheap.length ? cheap : k.hand)[Math.floor(rng() * (cheap.length || k.hand.length))]; }
  } else if (level === "normal" && rng() < LEVELS.normal.slip && moves.length > 1 && moves[1].ev > moves[0].ev - 1) best = moves[1].c;
  return { best, moves, samples, ms: Date.now() - t0, read };
}
