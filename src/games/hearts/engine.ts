// Hearts: four players, each for themselves, 52 cards, 13 each. Pure rules, no DOM.
//
// Rules used here (the standard game, pagat.com "Hearts"; variants noted in the view's Rules section):
// - Before each hand everyone passes three cards: to the left, then to the right, then across, then the
//   fourth hand is kept; the cycle repeats. In this engine "left" is the next seat, (s + 1) % 4, and play
//   also goes to the next seat (the view draws it clockwise).
// - The holder of 2♣ leads it to the first trick. Follow suit if you can; otherwise play anything, except
//   that on the first trick no heart and not the queen of spades may be played unless you hold nothing else.
// - Hearts may not be led until a heart has been played (hearts are "broken"), unless you hold only hearts.
// - Every heart taken is 1 point, the queen of spades 13. Taking all 26 is "shooting the moon": the shooter
//   scores 0 and everyone else 26.
// - The game ends when someone reaches the target (100) at the end of a hand; the lowest total wins.
import { next, shuffled, sortHand, suitOf, type Card } from "../batak/engine";
import { Q_S, TWO_C, baseRules, legalT, whyT, winnerT, withMoon, type Play, type Rules, type TState, type Trick, type WhyT } from "../king/trick";

export { next, sortHand, suitOf, TWO_C, Q_S };
export type { Card, Play, Trick, WhyT };

export type Dir = 0 | 1 | 2 | 3; // left, right, across, keep
export const dirOf = (no: number): Dir => (no % 4) as Dir;
/** Who receives the cards `s` passes. */
export const passTo = (s: number, d: Dir): number => (d === 0 ? (s + 1) % 4 : d === 1 ? (s + 3) % 4 : d === 2 ? (s + 2) % 4 : s);
/** Who passes to `s`. */
export const passFrom = (s: number, d: Dir): number => (d === 0 ? (s + 3) % 4 : d === 1 ? (s + 1) % 4 : d === 2 ? (s + 2) % 4 : s);

export const RULES: Rules = (() => {
  const R = baseRules();
  for (let r = 0; r < 13; r++) R.val[13 + r] = -1;
  R.val[Q_S] = -13;
  R.heartsLock = true; R.clean1 = true; R.lead2c = true; R.moon = true;
  return R;
})();
export const pointsOf = (c: Card): number => -RULES.val[c];

export type Phase = "pass" | "play" | "over";
export type Act = { a: "pass"; cs: Card[] } | { a: "play"; c: Card };

export interface Round {
  no: number;
  dir: Dir;
  hands: Card[][];
  /** as dealt, before the pass */
  dealt: Card[][];
  phase: Phase;
  /** per seat: the three cards chosen to pass (null: not yet) */
  pass: (Card[] | null)[];
  /** per seat: the cards received in the pass */
  got: Card[][];
  turn: number;
  hb: boolean;
  trick: Play[];
  done: Trick[];
  /** points taken so far this hand */
  pts: number[];
  /** point cards taken, per seat */
  pens: Card[][];
}

export function deal(no: number, rng: () => number, deck?: Card[]): Round {
  const d = deck ?? shuffled(rng);
  const hands: Card[][] = [[], [], [], []];
  const dealer = no % 4;
  for (let i = 0; i < 52; i++) hands[(dealer + 1 + i) % 4].push(d[i]);
  const dir = dirOf(no);
  const r: Round = {
    no, dir, hands, dealt: hands.map((x) => x.slice()), phase: "pass", pass: [null, null, null, null], got: [[], [], [], []],
    turn: -1, hb: false, trick: [], done: [], pts: [0, 0, 0, 0], pens: [[], [], [], []],
  };
  if (dir === 3) startPlay(r);
  return r;
}
function startPlay(r: Round) {
  r.phase = "play";
  r.turn = r.hands.findIndex((hh) => hh.includes(TWO_C));
}

export const tstate = (r: Round): TState => ({ trick: r.trick, hb: r.hb, tb: false, first: r.done.length === 0 });
export const legal = (r: Round, s: number): Card[] => (r.phase === "play" ? legalT(r.hands[s], tstate(r), RULES) : []);
export const why = (r: Round, s: number, c: Card): WhyT => whyT(r.hands[s], tstate(r), RULES, c);

/** Applies an action; returns an error code, or "" when done. Passing is simultaneous (no turn). */
export function act(r: Round, s: number, x: Act): string {
  if (r.phase === "over") return "over";
  if (x.a === "pass") {
    if (r.phase !== "pass") return "phase";
    if (r.pass[s]) return "passed";
    const cs = [...new Set(x.cs.map((c) => Math.floor(c)))];
    if (cs.length !== 3 || !cs.every((c) => r.hands[s].includes(c))) return "three";
    r.pass[s] = cs;
    if (r.pass.every((p) => p)) {
      for (let q = 0; q < 4; q++) r.hands[q] = r.hands[q].filter((c) => !r.pass[q]!.includes(c));
      for (let q = 0; q < 4; q++) { const to = passTo(q, r.dir); r.got[to] = r.pass[q]!.slice(); r.hands[to].push(...r.pass[q]!); }
      startPlay(r);
    }
    return "";
  }
  if (r.phase !== "play") return "phase";
  if (s !== r.turn) return "turn";
  const w = why(r, s, x.c);
  if (w) return w;
  const hand = r.hands[s];
  hand.splice(hand.indexOf(x.c), 1);
  r.trick.push({ s, c: x.c });
  if (suitOf(x.c) === 1) r.hb = true;
  if (r.trick.length < 4) { r.turn = next(s); return ""; }
  const win = r.trick[winnerT(r.trick, -1)].s;
  for (const p of r.trick) { const v = pointsOf(p.c); if (v) { r.pts[win] += v; r.pens[win].push(p.c); } }
  r.done.push({ lead: r.trick[0].s, plays: r.trick, win });
  r.trick = [];
  r.turn = win;
  if (r.done.length === 13) r.phase = "over";
  return "";
}

/** Points for the finished hand (moon applied). */
export function handPoints(r: Round): number[] {
  return withMoon(RULES, r.pts.map((p) => -p), r.pts).map((v) => 0 - v || 0);
}
export const moonOf = (r: Round): number => (r.phase === "over" ? r.pts.findIndex((p) => p === 26) : -1);

// ---------- a match: hands until someone reaches the target ----------
export interface HandRecord { no: number; dir: Dir; pts: number[]; delta: number[]; moon: number }
export interface Match { target: number; scores: number[]; history: HandRecord[] }
export const newMatch = (target = 100): Match => ({ target, scores: [0, 0, 0, 0], history: [] });
export function book(m: Match, r: Round): boolean {
  const delta = handPoints(r);
  m.history.push({ no: r.no, dir: r.dir, pts: r.pts.slice(), delta, moon: moonOf(r) });
  m.scores = m.scores.map((v, i) => v + delta[i]);
  return matchOver(m);
}
export const matchOver = (m: Match): boolean => m.scores.some((v) => v >= m.target);
/** The seats with the lowest total. */
export const leaders = (m: Match): number[] => { const lo = Math.min(...m.scores); return [0, 1, 2, 3].filter((q) => m.scores[q] === lo); };
