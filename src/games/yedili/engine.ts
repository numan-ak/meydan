// Pis Yedili ("dirty seven"): the Turkish Crazy Eights. 2–4 players, 52 cards, get rid of your hand.
// Pure rules, no DOM; the state is plain JSON (the stock reshuffle uses a seed kept in the state).
//
// Cards are 0..51 as in Batak: suit = c / 13 (0 ♠, 1 ♥, 2 ♦, 3 ♣), rank = c % 13 (0 = 2 … 5 = 7, 6 = 8,
// 8 = 10, 9 = J, 10 = Q, 11 = K, 12 = A).
//
// Rules (the common Turkish table; see the view's Rules section):
// - Seven cards each; one card turned up to start the discard pile (a 7, 8, A or J is put back into the
//   stock and another turned). The player at the dealer's right starts; play goes to the right.
// - Play a card of the same suit or the same rank as the top card. A jack (vale) can go on anything and
//   names the suit to follow.
// - 7: the next player draws two, unless they answer with a 7: then the one after draws four, and so on.
// - 8: the next player misses their turn (with two players you play again).
// - A: the direction changes (with two players it works like a skip: you play again).
// - Can't play (or don't want to)? Draw one card. If it fits you may play it, otherwise your turn ends.
//   Under a 7 you either answer with a 7 or draw the whole stack and your turn ends.
// - The stock runs out: the discard pile except its top card is shuffled into a new stock.
// - First to empty their hand wins the hand. The others score their cards: 2–10 face value, Q and K 10,
//   A 11, J 25; doubled if the winner went out with a jack. After the chosen number of hands the lowest
//   total wins. If nobody can play or draw any more, the hand ends and everyone scores their own cards.

import { rankOf, suitOf, shuffled, type Card } from "../batak/engine";
export { rankOf, suitOf, type Card } from "../batak/engine";

export const SEVEN = 5, EIGHT = 6, TEN = 8, JACK = 9, ACE = 12;
export const HAND = 7;
export const isSpecial = (c: Card): boolean => [SEVEN, EIGHT, JACK, ACE].includes(rankOf(c));

export type Phase = "play" | "over";
export type Act = { a: "play"; c: Card; suit?: number } | { a: "draw" } | { a: "pass" };
export interface Ev { s: number; k: "play" | "draw" | "pass" | "take" | "skip"; c?: Card; n?: number; suit?: number }

export interface Round {
  n: number;
  dealer: number;
  hands: Card[][];
  /** stock, last = top */
  stock: Card[];
  /** discard pile, last = top */
  pile: Card[];
  /** the suit to follow (a jack's choice, otherwise the top card's suit) */
  suit: number;
  dir: 1 | -1;
  turn: number;
  /** cards the player to move must draw unless they answer with a 7 */
  pending: number;
  /** the card drawn this turn (only it may still be played), -1 if none */
  drawn: Card;
  /** true once the player to move has drawn this turn */
  drew: boolean;
  phase: Phase;
  winner: number;
  /** consecutive turns where nothing could be played or drawn */
  stuck: number;
  seed: number;
  log: Ev[];
  /** the card turned up to start */
  start: Card;
  reshuffles: number;
}

function rngStep(r: Round): number {
  r.seed = (r.seed + 0x6d2b79f5) | 0;
  let t = Math.imul(r.seed ^ (r.seed >>> 15), 1 | r.seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

export const next = (r: { n: number; dir: number }, s: number, k = 1): number => (((s + r.dir * k) % r.n) + r.n) % r.n;

export function deal(n: number, dealer: number, rng: () => number, deck?: Card[]): Round {
  const d = deck ? deck.slice() : shuffled(rng);
  const hands: Card[][] = Array.from({ length: n }, () => []);
  for (let k = 0; k < HAND; k++) for (let i = 1; i <= n; i++) hands[(dealer + i) % n].push(d.pop()!);
  // the start card: no 7, 8, A or J (put back into the middle of the stock)
  let up = d.pop()!;
  let guard = 0;
  while (isSpecial(up) && guard++ < 60) { d.splice(Math.floor(d.length / 2), 0, up); up = d.pop()!; }
  return {
    n, dealer, hands, stock: d, pile: [up], suit: suitOf(up), dir: 1, turn: (dealer + 1) % n, pending: 0, drawn: -1, drew: false,
    phase: "play", winner: -1, stuck: 0, seed: (rng() * 2 ** 31) | 0, log: [], start: up, reshuffles: 0,
  };
}

export const top = (r: Round): Card => r.pile[r.pile.length - 1];
/** Does card c fit on the pile now (ignoring the drawn-card rule)? */
export function fits(r: Round, c: Card): boolean {
  if (r.pending > 0) return rankOf(c) === SEVEN;
  if (rankOf(c) === JACK) return true;
  return suitOf(c) === r.suit || rankOf(c) === rankOf(top(r));
}
/** The cards seat s may play now. */
export function legal(r: Round, s: number): Card[] {
  if (r.phase !== "play" || s !== r.turn) return [];
  if (r.drew) return r.drawn >= 0 && r.pending === 0 && fits(r, r.drawn) ? [r.drawn] : [];
  return r.hands[s].filter((c) => fits(r, c));
}
export const canDraw = (r: Round, s: number): boolean => r.phase === "play" && s === r.turn && !r.drew;
export const canPass = (r: Round, s: number): boolean => r.phase === "play" && s === r.turn && (r.drew || (r.stock.length + r.pile.length - 1 === 0 && legal(r, s).length === 0));

/** Takes one card from the stock, reshuffling the discards into it when it runs out. */
function drawOne(r: Round): Card {
  if (!r.stock.length && r.pile.length > 1) {
    const t = r.pile.pop()!;
    const d = r.pile;
    for (let i = d.length - 1; i > 0; i--) { const j = Math.floor(rngStep(r) * (i + 1)); [d[i], d[j]] = [d[j], d[i]]; }
    r.stock = d;
    r.pile = [t];
    r.reshuffles++;
  }
  return r.stock.length ? r.stock.pop()! : -1;
}
function endTurn(r: Round, s: number, steps = 1) {
  r.turn = next(r, s, steps);
  r.drawn = -1;
  r.drew = false;
}

/** Applies an action; returns an error code or "". */
export function act(r: Round, s: number, x: Act): string {
  if (r.phase !== "play") return "over";
  if (s !== r.turn) return "turn";
  const hand = r.hands[s];
  if (x.a === "draw") {
    if (r.drew) return "drew";
    if (r.pending > 0) {
      let got = 0;
      for (let i = 0; i < r.pending; i++) { const c = drawOne(r); if (c < 0) break; hand.push(c); got++; }
      r.log.push({ s, k: "take", n: got });
      r.pending = 0;
      r.stuck = 0;
      endTurn(r, s);
      return "";
    }
    const c = drawOne(r);
    r.drew = true;
    if (c < 0) { r.log.push({ s, k: "draw", n: 0 }); return ""; }
    hand.push(c);
    r.drawn = c;
    r.stuck = 0;
    r.log.push({ s, k: "draw", n: 1 });
    return "";
  }
  if (x.a === "pass") {
    if (!canPass(r, s)) return "pass";
    const blocked = r.drawn < 0;
    r.log.push({ s, k: "pass" });
    if (blocked) r.stuck++;
    endTurn(r, s);
    if (r.stuck >= r.n) { r.phase = "over"; r.winner = -1; }
    return "";
  }
  const c = x.c;
  if (!hand.includes(c)) return "notin";
  if (!legal(r, s).includes(c)) return r.pending > 0 ? "seven" : r.drew ? "drawn" : "fit";
  let suit = suitOf(c);
  if (rankOf(c) === JACK) {
    if (x.suit === undefined || !(x.suit >= 0 && x.suit < 4)) return "suit";
    suit = Math.floor(x.suit);
  }
  hand.splice(hand.indexOf(c), 1);
  r.pile.push(c);
  r.suit = suit;
  r.stuck = 0;
  r.log.push({ s, k: "play", c, suit: rankOf(c) === JACK ? suit : undefined });
  if (!hand.length) { r.phase = "over"; r.winner = s; r.drawn = -1; r.drew = false; return ""; }
  const rk = rankOf(c);
  if (rk === SEVEN) { r.pending += 2; endTurn(r, s); }
  else if (rk === EIGHT) { r.log.push({ s: next(r, s), k: "skip" }); endTurn(r, s, 2); }
  else if (rk === ACE) {
    if (r.n === 2) { r.log.push({ s: next(r, s), k: "skip" }); endTurn(r, s, 2); }
    else { r.dir = r.dir === 1 ? -1 : 1; endTurn(r, s); }
  } else endTurn(r, s);
  return "";
}

/** Penalty points of the cards in a hand. */
export const cardPenalty = (c: Card): number => { const r = rankOf(c); return r === JACK ? 25 : r === ACE ? 11 : r >= 10 ? 10 : r + 2; };
export const handPenalty = (h: Card[]): number => h.reduce((a, c) => a + cardPenalty(c), 0);

/** Points for a finished hand (penalties; the winner 0). */
export function handScore(r: Round): number[] {
  if (r.winner < 0) return r.hands.map(handPenalty);
  const last = r.log.filter((e) => e.k === "play").pop();
  const mult = last && last.c !== undefined && rankOf(last.c) === JACK ? 2 : 1;
  return r.hands.map((h, s) => (s === r.winner ? 0 : handPenalty(h) * mult));
}

// ---------- a match: N hands, lowest total wins ----------
export interface HandRecord { dealer: number; winner: number; delta: number[]; left: number[]; double: boolean }
export interface Match { n: number; hands: number; dealer: number; scores: number[]; history: HandRecord[] }
export const newMatch = (n: number, hands: number, dealer: number): Match => ({ n, hands, dealer, scores: Array(n).fill(0), history: [] });
export function book(m: Match, r: Round): boolean {
  const delta = handScore(r);
  const last = r.log.filter((e) => e.k === "play").pop();
  m.history.push({ dealer: r.dealer, winner: r.winner, delta, left: r.hands.map((h) => h.length), double: r.winner >= 0 && !!last && last.c !== undefined && rankOf(last.c) === JACK });
  m.scores = m.scores.map((v, i) => v + delta[i]);
  m.dealer = (m.dealer + 1) % m.n;
  return matchOver(m);
}
export const matchOver = (m: Match): boolean => m.history.length >= m.hands;
/** The seats with the lowest total. */
export const leaders = (m: Match): number[] => { const lo = Math.min(...m.scores); return m.scores.map((v, i) => (v === lo ? i : -1)).filter((i) => i >= 0); };
