// Hearts AI.
// Playing a card: Information Set Monte Carlo Tree Search (king/trick.ts). The bot knows its own cards, the
// cards it passed (and so where three of the unseen cards are), and every card played. Voids follow from the
// play; a player who led a heart before hearts were broken held nothing else, one who dropped points on the
// first trick held nothing but points. It deals the unseen cards many ways consistent with all of that,
// runs a UCT search with expert playouts on each deal (shooting the moon included) and sums the visits.
// Passing: an expert's danger score picks a handful of candidate triples (the queen of spades, the high
// spades that catch her, high hearts, the cards that make a void). Each candidate is then played out on the
// same set of random deals, where the rivals pass with the same expert rule, and the triple with the fewest
// expected points wins.
import { seeded } from "../bomber/kit/rng";
import { LEVELS, Sim, choosePlayT, readT, rollout, type Level, type PlayResult, type ReadT, type TKnow } from "../king/trick";
import { Q_S, RULES, passTo, type Card, type Dir, type Play, type Trick } from "./engine";

export type { Level, PlayResult, ReadT };

export interface Knowledge {
  me: number;
  hand: Card[];
  hb: boolean;
  trick: Play[];
  done: Trick[];
  cnt: number[];
  /** cards I passed and to whom (seat), if any */
  passed: Card[];
  to: number;
}
const tk = (k: Knowledge): TKnow => {
  const known: Card[][] = [[], [], [], []];
  if (k.to >= 0 && k.to !== k.me) known[k.to] = k.passed.slice();
  return { me: k.me, hand: k.hand, trick: k.trick, done: k.done, cnt: k.cnt, hb: k.hb, tb: false, known };
};
export const choosePlay = (k: Knowledge, level: Level, seed?: number, progress?: (d: unknown) => void): PlayResult => choosePlayT(tk(k), RULES, level, seed, progress);
export const readTable = (k: Knowledge): ReadT => readT(tk(k), RULES, [Q_S, 11, 12, 25, 24, 23], 160);

// ---------- passing ----------
const S = (c: Card) => (c / 13) | 0;
const Rk = (c: Card) => c % 13;
/** How much an expert wants a card gone (higher: pass it first). */
export function danger(hand: Card[], c: Card): number {
  const len = [0, 0, 0, 0];
  for (const x of hand) len[S(x)]++;
  const spadesLow = hand.filter((x) => S(x) === 0 && Rk(x) < 10).length;
  const hasQ = hand.includes(Q_S);
  const s = S(c), r = Rk(c);
  if (c === Q_S) return spadesLow >= 4 ? 4 : 30;
  if (s === 0 && r > 10) return hasQ ? (spadesLow >= 4 ? 3 : 22) : spadesLow >= 3 ? 5 : 18; // A♠ K♠ catch the queen
  let v = r * 1.2;
  if (s === 1) v += 4 + (r >= 9 ? 6 : 0);
  // short clubs and diamonds: passing them makes a void to drop points into
  if ((s === 2 || s === 3) && len[s] <= 3) v += (4 - len[s]) * 3;
  if (s === 3 && r === 0) v -= 6; // 2♣ leads the first trick: harmless
  return v;
}
/** The expert's three cards (no search). */
export function quickPass(hand: Card[]): Card[] {
  return hand.slice().sort((a, b) => danger(hand, b) - danger(hand, a)).slice(0, 3);
}

export interface PassEval { best: Card[]; cands: { cs: Card[]; exp: number; moon: number }[]; sims: number }

/** Candidate triples scored by playing the hand out on the same random deals. */
export function evalPass(hand: Card[], me: number, dir: Dir, level: Level, seed = (Math.random() * 2 ** 31) >>> 0): PassEval {
  const L = LEVELS[level];
  const rng = seeded(seed);
  const order = hand.slice().sort((a, b) => danger(hand, b) - danger(hand, a));
  // candidates: the expert's choice and variations on it among the 6 most dangerous cards
  const top = order.slice(0, 6);
  const seen = new Set<string>();
  const cands: Card[][] = [];
  const add = (cs: Card[]) => { const key = cs.slice().sort((a, b) => a - b).join(","); if (!seen.has(key)) { seen.add(key); cands.push(cs); } };
  add(order.slice(0, 3));
  for (let i = 0; i < top.length && cands.length < 8; i++) for (let j = i + 1; j < top.length && cands.length < 8; j++) for (let k = j + 1; k < top.length && cands.length < 8; k++) add([top[i], top[j], top[k]]);
  // voiding a short suit outright
  for (let s = 1; s < 4; s++) { const suit = hand.filter((c) => S(c) === s); if (suit.length > 0 && suit.length <= 3) add([...suit, ...order.filter((c) => S(c) !== s)].slice(0, 3)); }
  if (level === "easy") cands.splice(3);
  const rest: Card[] = [];
  for (let c = 0; c < 52; c++) if (!hand.includes(c)) rest.push(c);
  const sims = Math.max(12, Math.round(L.sims * 0.6));
  const deals: Card[][][] = [];
  for (let i = 0; i < sims; i++) {
    for (let j = rest.length - 1; j > 0; j--) { const x = Math.floor(rng() * (j + 1)); [rest[j], rest[x]] = [rest[x], rest[j]]; }
    const hs: Card[][] = [[], [], [], []];
    let p = 0;
    for (let q = 0; q < 4; q++) if (q !== me) { hs[q] = rest.slice(p, p + 13); p += 13; }
    deals.push(hs);
  }
  const out = cands.map((cs) => {
    let sum = 0, moon = 0;
    for (const d of deals) {
      const hs = d.map((x) => x.slice());
      hs[me] = hand.slice();
      const give = hs.map((hh, q) => (q === me ? cs : quickPass(hh)));
      for (let q = 0; q < 4; q++) hs[q] = hs[q].filter((c) => !give[q].includes(c));
      for (let q = 0; q < 4; q++) hs[passTo(q, dir)].push(...give[q]);
      const lead = hs.findIndex((hh) => hh.includes(39));
      const s = Sim.from(RULES, hs, [], [], lead, false, false);
      const v = rollout(s, rng, 0.1);
      sum += -v[me];
      if (v[me] === 0 && v.every((x, q) => q === me || x === -26)) moon++;
    }
    return { cs, exp: sum / deals.length, moon: moon / deals.length };
  });
  out.sort((a, b) => a.exp - b.exp);
  return { best: out[0].cs, cands: out, sims };
}
