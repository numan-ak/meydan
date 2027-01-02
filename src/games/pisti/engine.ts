// Pişti: the Turkish fishing game. Two players head to head, or four in two partnerships (partners sit
// across). Pure rules, no DOM; the state is plain JSON so it can go to the AI worker and over the network.
//
// Cards are 0..51 as in Batak: suit = c / 13 (0 ♠, 1 ♥, 2 ♦, 3 ♣), rank = c % 13 (0 = 2 … 8 = 10, 9 = J,
// 10 = Q, 11 = K, 12 = A). Seats 0..n-1, play goes to the right: the next seat is (s + 1) % n.
// Teams: seat % 2 (with two players each seat is its own team).
//
// Rules (pagat.com and the common Turkish table; see the view's Rules section):
// - Four cards go to the middle, three face down and one face up on top (never a jack: a jack there is
//   swapped for a card deeper in the stock). The bottom card of the stock is shown; it is never a jack and
//   it reaches the dealer with the last deal.
// - Four cards each, starting at the dealer's right; when everyone has played their four, four more each,
//   until the stock is gone (six deals with two players, three with four).
// - Play one card on the pile. A card of the same rank as the top card takes the whole pile; a jack takes
//   any pile. Otherwise the card stays on top.
// - Pişti: taking a pile of exactly one card with a card of the same rank: 10 points; a jack on a single
//   jack: 20 (vale pişti). A jack taking a single other card is not a pişti. The very last card of the hand
//   scores no pişti.
// - At the end the cards left on the table go to whoever took last.
// - Points: each ace 1, each jack 1, ♣2 2, ♦10 3, most cards 3 (none if 26–26), and the piştis.
// - A match goes to 151 (or 101 / 51): after a hand, the side at or over the target with more points wins;
//   equal totals play another hand.

import { rankOf, shuffled, type Card } from "../batak/engine";
export { rankOf, suitOf, type Card } from "../batak/engine";

export const JACK = 9;
export const C2 = 3 * 13 + 0; // ♣2
export const D10 = 2 * 13 + 8; // ♦10
export const isJack = (c: Card): boolean => rankOf(c) === JACK;
export const team = (s: number): number => s % 2;

export type Phase = "play" | "over";
export interface Move { s: number; c: Card; took: number; pisti: number; deal: number }
export interface Round {
  n: number;
  dealer: number;
  hands: Card[][];
  /** the stock; the last element is the top, element 0 the visible bottom card */
  stock: Card[];
  bottom: Card;
  /** the pile on the table, last = top */
  pile: Card[];
  /** face-down cards still at the bottom of the pile (the first three), 0 once taken */
  hidden: number;
  /** the four centre cards as dealt (for the end-of-hand reveal) */
  centre: Card[];
  /** which team took the centre cards (-1 not yet) */
  centreTo: number;
  taken: Card[][];
  pisti: number[][];
  lastTaker: number;
  turn: number;
  phase: Phase;
  deals: number;
  log: Move[];
}

/** Card points of a set of captured cards (without the majority bonus). */
export function cardPoints(cs: Card[]): number {
  let p = 0;
  for (const c of cs) {
    const r = rankOf(c);
    if (c === D10) p += 3;
    else if (c === C2) p += 2;
    else if (r === 12 || r === JACK) p += 1;
  }
  return p;
}
/** What a single card is worth when taken (used by the AI and the coach). */
export const cardValue = (c: Card): number => (c === D10 ? 3 : c === C2 ? 2 : rankOf(c) === 12 || rankOf(c) === JACK ? 1 : 0);

export function deal(n: number, dealer: number, rng: () => number, deck?: Card[]): Round {
  const d = deck ? deck.slice() : shuffled(rng);
  // the bottom card (d[0]) is never a jack
  if (isJack(d[0])) { const j = d.findIndex((c, i) => i > 0 && !isJack(c)); [d[0], d[j]] = [d[j], d[0]]; }
  const stock = d;
  const centre = [stock.pop()!, stock.pop()!, stock.pop()!, stock.pop()!];
  // the face-up top card is never a jack: swap it with the first non-jack deeper in the stock
  if (isJack(centre[3])) {
    const j = stock.findIndex((c, i) => i > 0 && !isJack(c));
    [centre[3], stock[j]] = [stock[j], centre[3]];
  }
  const r: Round = {
    n, dealer, hands: Array.from({ length: n }, () => []), stock, bottom: stock[0], pile: centre.slice(), hidden: 3, centre,
    centreTo: -1, taken: [[], []], pisti: [[], []], lastTaker: -1, turn: (dealer + 1) % n, phase: "play", deals: 0, log: [],
  };
  dealMore(r);
  return r;
}
function dealMore(r: Round) {
  for (let k = 0; k < 4; k++) for (let i = 1; i <= r.n; i++) { const c = r.stock.pop(); if (c !== undefined) r.hands[(r.dealer + i) % r.n].push(c); }
  r.deals++;
  r.turn = (r.dealer + 1) % r.n;
}
/** Deals in a whole hand: 6 with two players, 3 with four. */
export const dealsPerHand = (n: number): number => Math.round(48 / (4 * n));
export const top = (r: { pile: Card[] }): Card => (r.pile.length ? r.pile[r.pile.length - 1] : -1);
/** Would card c take this pile? */
export const takes = (pile: Card[], c: Card): boolean => pile.length > 0 && (isJack(c) || rankOf(c) === rankOf(pile[pile.length - 1]));
/** The pişti bonus c would score on this pile (0, 10 or 20). `last`: the last card of the hand scores none. */
export function pistiOf(pile: Card[], c: Card, last = false): number {
  if (last || pile.length !== 1) return 0;
  const t = pile[0];
  if (rankOf(c) !== rankOf(t)) return 0;
  return isJack(c) ? 20 : 10;
}
/** The last card of the whole hand (the dealer's last card, nothing left anywhere)? */
export const isLastCard = (r: Round): boolean => r.stock.length === 0 && r.hands.reduce((a, h) => a + h.length, 0) === 1;

/** Plays card c for seat s; returns an error code or "". */
export function play(r: Round, s: number, c: Card): string {
  if (r.phase !== "play") return "over";
  if (s !== r.turn) return "turn";
  const h = r.hands[s];
  const i = h.indexOf(c);
  if (i < 0) return "notin";
  const last = isLastCard(r);
  h.splice(i, 1);
  const mv: Move = { s, c, took: 0, pisti: 0, deal: r.deals };
  if (takes(r.pile, c)) {
    const t = team(s);
    mv.pisti = pistiOf(r.pile, c, last);
    mv.took = r.pile.length;
    if (mv.pisti) r.pisti[t].push(mv.pisti);
    r.taken[t].push(...r.pile, c);
    if (r.hidden) { r.centreTo = t; r.hidden = 0; }
    r.pile = [];
    r.lastTaker = s;
  } else r.pile.push(c);
  r.log.push(mv);
  r.turn = (s + 1) % r.n;
  if (r.hands.every((x) => x.length === 0)) {
    if (r.stock.length) dealMore(r);
    else {
      // the rest of the table goes to the last taker
      if (r.pile.length) {
        const t = team(r.lastTaker >= 0 ? r.lastTaker : r.dealer);
        r.taken[t].push(...r.pile);
        if (r.hidden) { r.centreTo = t; r.hidden = 0; }
        r.pile = [];
      }
      r.phase = "over";
    }
  }
  return "";
}

export interface HandScore { cards: number[]; points: number[]; most: number[]; pisti: number[]; total: number[] }
/** The points of a finished (or running) hand per team. */
export function score(r: Round): HandScore {
  const cards = r.taken.map((x) => x.length);
  const points = r.taken.map(cardPoints);
  const most = cards[0] > cards[1] ? [3, 0] : cards[1] > cards[0] ? [3, 0].reverse() : [0, 0];
  if (r.phase !== "over") { most[0] = 0; most[1] = 0; }
  const pisti = r.pisti.map((x) => x.reduce((a, b) => a + b, 0));
  return { cards, points, most, pisti, total: [0, 1].map((t) => points[t] + most[t] + pisti[t]) };
}

// ---------- a match: hands until a side reaches the target ----------
export interface HandRecord { dealer: number; cards: number[]; points: number[]; most: number[]; pisti: number[]; piN: number[][]; delta: number[] }
export interface Match { n: number; target: number; dealer: number; scores: number[]; history: HandRecord[] }
export const newMatch = (n: number, target: number, dealer: number): Match => ({ n, target, dealer, scores: [0, 0], history: [] });
/** Books a finished hand; returns true when the match is over. */
export function book(m: Match, r: Round): boolean {
  const sc = score(r);
  m.history.push({ dealer: r.dealer, cards: sc.cards, points: sc.points, most: sc.most, pisti: sc.pisti, piN: r.pisti.map((x) => x.slice()), delta: sc.total });
  m.scores = m.scores.map((v, i) => v + sc.total[i]);
  m.dealer = (m.dealer + 1) % m.n;
  return matchOver(m);
}
export const matchOver = (m: Match): boolean => m.history.length > 0 && Math.max(...m.scores) >= m.target && m.scores[0] !== m.scores[1];
export const matchWinner = (m: Match): number => (matchOver(m) ? (m.scores[0] > m.scores[1] ? 0 : 1) : -1);
