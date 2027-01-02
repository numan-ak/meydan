// King AI.
// Playing a card: Information Set Monte Carlo Tree Search (see trick.ts). The bot knows only its own cards,
// the game and trump, and every card played. It infers what the rules reveal (a player who didn't follow
// is void; one who discarded a harmless card when out of the suit holds no penalty card at all; one who
// followed the suit with a harmless card holds no penalty card of that suit below the highest card in the trick), deals the unseen cards
// to the rivals many ways consistent with that (a trump chooser is more likely long in trumps), searches
// each deal with UCT and expert playouts, and sums the visits.
// Choosing the game: for every game it may still choose (and every trump suit) it deals the 39 unseen cards
// at random many times and plays the hand out with the expert policy. The game with the best result
// compared to what an average hand gets in that game (its par) is chosen: a hand that is only a little
// bad for Kız but terrible for El almaz should pick Kız now and keep El almaz for a better hand.
import { seeded } from "../bomber/kit/rng";
import { CEZALAR, TOTAL, rulesOf, type Contract } from "./engine";
import { LEVELS, Sim, choosePlayT, readT, rollout, type Level, type PlayResult, type ReadT, type TKnow } from "./trick";
import type { Card, Play, Trick } from "./trick";

export type { Level, PlayResult, ReadT };

/** What one seat knows during play. */
export interface Knowledge {
  me: number;
  hand: Card[];
  k: Contract;
  trump: number;
  declarer: number;
  hb: boolean;
  tb: boolean;
  trick: Play[];
  done: Trick[];
  cnt: number[];
}
const tk = (k: Knowledge): TKnow => ({ me: k.me, hand: k.hand, trick: k.trick, done: k.done, cnt: k.cnt, hb: k.hb, tb: k.tb, declarer: k.k === "koz" ? k.declarer : -1 });

export function choosePlay(k: Knowledge, level: Level, seed?: number, progress?: (d: unknown) => void): PlayResult {
  return choosePlayT(tk(k), rulesOf(k.k, k.trump), level, seed, progress);
}

/** The penalty cards worth watching in each game (the console shows who holds them). */
export function watchCards(k: Contract): Card[] {
  if (k === "rifki") return [24];
  if (k === "kiz") return [10, 23, 36, 49];
  if (k === "erkek") return [11, 24, 37, 50, 9, 22, 35, 48];
  if (k === "kupa") return [25, 24, 23, 22, 21];
  return [];
}
export function readTable(k: Knowledge): ReadT {
  return readT(tk(k), rulesOf(k.k, k.trump), watchCards(k.k), 160);
}

// ---------- choosing the game ----------
/**
 * Par: what the chooser's seat gets on average in each game with a random hand (measured with the same
 * playouts over 20 000 random deals per game; a trump chooser picks the best suit for the hand). See the tests.
 */
export const PAR: Record<Contract, number> = { koz: 222, elalmaz: -168, kupa: -106, erkek: -127, kiz: -108, soniki: -87, rifki: -89 };

export interface Option { k: Contract; trump: number; exp: number; adv: number; dist: number[] }
export interface ChoiceEval { options: Option[]; best: Option; perTrump: number[]; sims: number }

/** Simulates each allowed game (and each trump suit) with the chooser leading; picks the best against par. */
export function evalChoice(hand: Card[], allow: Contract[], level: Level, seed = (Math.random() * 2 ** 31) >>> 0): ChoiceEval {
  const L = LEVELS[level];
  const rng = seeded(seed);
  const rest: Card[] = [];
  for (let c = 0; c < 52; c++) if (!hand.includes(c)) rest.push(c);
  const sims = L.sims;
  // the same deals for every game (common random numbers: the comparison is fairer)
  const deals: Card[][][] = [];
  for (let i = 0; i < sims; i++) {
    for (let j = rest.length - 1; j > 0; j--) { const x = Math.floor(rng() * (j + 1)); [rest[j], rest[x]] = [rest[x], rest[j]]; }
    deals.push([hand, rest.slice(0, 13), rest.slice(13, 26), rest.slice(26)]);
  }
  const run = (k: Contract, t: number) => {
    const R = rulesOf(k, t);
    let sum = 0;
    const dist = new Array(14).fill(0);
    for (const hs of deals) {
      const s = Sim.from(R, hs, [], [], 0, false, false);
      const v = rollout(s, rng, 0.08)[0];
      sum += v;
      dist[Math.max(0, Math.min(13, Math.round(Math.abs(v) / (k === "koz" ? 50 : Math.abs(TOTAL[k]) / 13))))]++;
    }
    return { exp: sum / deals.length, dist: dist.map((x) => x / deals.length) };
  };
  const perTrump = [0, 1, 2, 3].map((t) => (allow.includes("koz") ? run("koz", t).exp : 0));
  const options: Option[] = [];
  if (allow.includes("koz")) {
    let bt = 0;
    for (let t = 1; t < 4; t++) if (perTrump[t] > perTrump[bt]) bt = t;
    const r = run("koz", bt);
    options.push({ k: "koz", trump: bt, exp: r.exp, adv: r.exp - PAR.koz, dist: r.dist });
  }
  for (const k of CEZALAR) if (allow.includes(k)) { const r = run(k, -1); options.push({ k, trump: -1, exp: r.exp, adv: r.exp - PAR[k], dist: r.dist }); }
  options.sort((a, b) => b.adv - a.adv);
  let best = options[0];
  if (level === "easy" && options.length > 1 && rng() < 0.3) best = options[1];
  return { options, best, perTrump, sims };
}
