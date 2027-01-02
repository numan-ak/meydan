// King (Turkish King, Rıfkı): four players, each for themselves, 52 cards, 20 hands. Pure rules, no DOM.
//
// Rules used here (pagat.com "Rıfkı", Turkish tables; variants noted in the view's Rules section):
// - The holder of 2♦ chooses the first hand's game; after that the choice passes to the right (the next seat).
//   The chooser (declarer) plays first. Play goes to the right, counter-clockwise, as in Batak.
// - Six penalty games (cezalar), each may be chosen at most twice in a match, and the trump game (koz),
//   eight times in all. Every player chooses five times: three penalty games and two trump games.
//     El almaz   −50 a trick (−650)          Kupa almaz  −30 a heart (−390)
//     Erkek almaz −60 a king or jack (−480)  Kız almaz   −100 a queen (−400)
//     Son iki    −180 for each of the last two tricks (−360)
//     Rıfkı      −320 for the king of hearts
//     Koz        +50 a trick (+650); the chooser names trump; no notrump.
//   The penalties of the 12 penalty hands and the gains of the 8 trump hands add up to zero.
// - Follow suit. In a penalty game a penalty card of the led suit that is lower than the highest card
//   already in the trick must be played, and a player out of the led suit must discard a penalty card if
//   they hold one. In the trump game a player out of the led suit must trump (beating a trump already in
//   is not required).
// - Kupa almaz and Rıfkı: hearts may not be led until a heart has been played, unless you hold only hearts.
//   Koz: trump may not be led until a trump has been played, unless you hold only trumps.
// - A penalty game with penalty cards (kupa, erkek, kız, rıfkı) ends as soon as the last one is taken.
import { next, shuffled, sortHand, suitOf, type Card } from "../batak/engine";
import { baseRules, legalT, whyT, winnerT, withMoon, type Play, type Rules, type TState, type Trick, type WhyT } from "./trick";

export { next, sortHand, suitOf };
export type { Card, Play, Trick, WhyT };
export type Contract = "koz" | "elalmaz" | "kupa" | "erkek" | "kiz" | "soniki" | "rifki";
export const CEZALAR: Contract[] = ["elalmaz", "kupa", "erkek", "kiz", "soniki", "rifki"];
export const HANDS = 20;
export const KOZ_EACH = 2;
export const CEZA_EACH = 3;
export const CEZA_MAX = 2;
/** The total at stake in each game (negative for penalties). */
export const TOTAL: Record<Contract, number> = { koz: 650, elalmaz: -650, kupa: -390, erkek: -480, kiz: -400, soniki: -360, rifki: -320 };
export const TWO_D = 26;

/** The rules of one hand. */
export function rulesOf(k: Contract, trump = -1): Rules {
  const R = baseRules();
  if (k === "koz") { R.trump = trump; R.trickVal = 50; R.mustTrump = true; R.trumpLock = true; return R; }
  R.dump = true;
  if (k === "elalmaz") R.trickVal = -50;
  else if (k === "soniki") R.lastTwo = -180;
  else if (k === "kupa") { for (let r = 0; r < 13; r++) R.val[13 + r] = -30; R.heartsLock = true; R.stop = true; }
  else if (k === "erkek") { for (let s = 0; s < 4; s++) { R.val[s * 13 + 9] = -60; R.val[s * 13 + 11] = -60; } R.stop = true; }
  else if (k === "kiz") { for (let s = 0; s < 4; s++) R.val[s * 13 + 10] = -100; R.stop = true; }
  else if (k === "rifki") { R.val[24] = -320; R.heartsLock = true; R.stop = true; }
  return R;
}

export type Phase = "choose" | "play" | "over";
export type Act = { a: "choose"; k: Contract; s?: number } | { a: "play"; c: Card };

export interface Round {
  no: number;
  dealer: number;
  declarer: number;
  hands: Card[][];
  dealt: Card[][];
  phase: Phase;
  turn: number;
  contract: Contract | null;
  trump: number;
  hb: boolean;
  tb: boolean;
  trick: Play[];
  done: Trick[];
  /** value taken so far this hand, per seat */
  val: number[];
  /** penalty cards taken, per seat (for the table) */
  pens: Card[][];
  tricks: number[];
}

export interface HandRecord { no: number; declarer: number; k: Contract; trump: number; tricks: number[]; delta: number[]; early: boolean }
export interface Match {
  scores: number[];
  history: HandRecord[];
  /** who chooses the next hand (−1: the holder of 2♦) */
  nextDecl: number;
  /** per seat: trump games and penalty games already chosen */
  koz: number[];
  ceza: number[];
  /** how often each penalty game has been played */
  used: Record<string, number>;
}
export const newMatch = (): Match => ({ scores: [0, 0, 0, 0], history: [], nextDecl: -1, koz: [0, 0, 0, 0], ceza: [0, 0, 0, 0], used: Object.fromEntries(CEZALAR.map((k) => [k, 0])) });
export const matchOver = (m: Match): boolean => m.history.length >= HANDS;

/** The games `seat` may choose now. */
export function allowed(m: Match, seat: number): Contract[] {
  const out: Contract[] = [];
  if (m.ceza[seat] < CEZA_EACH) for (const k of CEZALAR) if ((m.used[k] ?? 0) < CEZA_MAX) out.push(k);
  if (m.koz[seat] < KOZ_EACH) out.push("koz");
  return out;
}

export function deal(m: Match, rng: () => number, deck?: Card[]): Round {
  const d = deck ?? shuffled(rng);
  let declarer = m.nextDecl;
  // the first hand: dealer anywhere, the holder of 2♦ chooses
  let dealer = declarer >= 0 ? (declarer + 3) % 4 : Math.floor(rng() * 4);
  const hands: Card[][] = [[], [], [], []];
  for (let i = 0; i < 52; i++) hands[(dealer + 1 + i) % 4].push(d[i]);
  if (declarer < 0) declarer = hands.findIndex((hh) => hh.includes(TWO_D));
  return {
    no: m.history.length, dealer, declarer, hands, dealt: hands.map((x) => x.slice()), phase: "choose", turn: declarer,
    contract: null, trump: -1, hb: false, tb: false, trick: [], done: [], val: [0, 0, 0, 0], pens: [[], [], [], []], tricks: [0, 0, 0, 0],
  };
}

export const tstate = (r: Round): TState => ({ trick: r.trick, hb: r.hb, tb: r.tb, first: r.done.length === 0 });
export const rulesOfRound = (r: Round): Rules => rulesOf(r.contract ?? "elalmaz", r.trump);
export function legal(r: Round, s: number): Card[] {
  if (r.phase !== "play" || !r.contract) return [];
  return legalT(r.hands[s], tstate(r), rulesOfRound(r));
}
export function why(r: Round, s: number, c: Card): WhyT {
  return whyT(r.hands[s], tstate(r), rulesOfRound(r), c);
}

/** Applies an action; returns an error code, or "" when done. `m` is needed to check the choice. */
export function act(m: Match, r: Round, s: number, x: Act): string {
  if (r.phase === "over") return "over";
  if (s !== r.turn) return "turn";
  if (x.a === "choose") {
    if (r.phase !== "choose") return "phase";
    if (!allowed(m, s).includes(x.k)) return "contract";
    if (x.k === "koz" && !(typeof x.s === "number" && x.s >= 0 && x.s < 4)) return "suit";
    r.contract = x.k;
    r.trump = x.k === "koz" ? Math.floor(x.s!) : -1;
    r.phase = "play";
    r.turn = r.declarer;
    return "";
  }
  if (r.phase !== "play") return "phase";
  const R = rulesOfRound(r);
  const w = whyT(r.hands[s], tstate(r), R, x.c);
  if (w) return w;
  const hand = r.hands[s];
  hand.splice(hand.indexOf(x.c), 1);
  r.trick.push({ s, c: x.c });
  if (suitOf(x.c) === 1) r.hb = true;
  if (suitOf(x.c) === r.trump) r.tb = true;
  if (r.trick.length < 4) { r.turn = next(s); return ""; }
  const win = r.trick[winnerT(r.trick, r.trump)].s;
  const i = r.done.length;
  let v = R.trickVal + (i >= 11 ? R.lastTwo : 0);
  for (const p of r.trick) { v += R.val[p.c]; if (R.val[p.c] < 0) r.pens[win].push(p.c); }
  r.val[win] += v;
  r.tricks[win]++;
  r.done.push({ lead: r.trick[0].s, plays: r.trick, win });
  r.trick = [];
  r.turn = win;
  const penLeft = R.val.filter((x) => x < 0).length - r.pens.reduce((a, p) => a + p.length, 0);
  if (r.done.length === 13 || (R.stop && penLeft <= 0)) r.phase = "over";
  return "";
}

/** Books a finished hand; returns true when the match is over. */
export function book(m: Match, r: Round): boolean {
  const k = r.contract!;
  const delta = withMoon(rulesOfRound(r), r.val.slice(), [0, 0, 0, 0]);
  m.history.push({ no: r.no, declarer: r.declarer, k, trump: r.trump, tricks: r.tricks.slice(), delta, early: r.done.length < 13 });
  m.scores = m.scores.map((v, i) => v + delta[i]);
  if (k === "koz") m.koz[r.declarer]++;
  else { m.ceza[r.declarer]++; m.used[k] = (m.used[k] ?? 0) + 1; }
  m.nextDecl = next(r.declarer);
  return matchOver(m);
}

/** Sort for display: suits alternate colour, trump first once named, high to low. */
export const sortKing = (hand: Card[], trump = -1): Card[] => sortHand(hand, trump);
