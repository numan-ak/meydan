// Batak (İhaleli Batak): four players, 52 cards, 13 each, bidding for the number of tricks. Pure rules, no DOM.
//
// Cards are 0..51: suit = c / 13 (0 spades ♠ maça, 1 hearts ♥ kupa, 2 diamonds ♦ karo, 3 clubs ♣ sinek),
// rank = c % 13 (0 = 2 … 8 = 10, 9 = J, 10 = Q, 11 = K, 12 = A). Seats 0..3; play goes counter-clockwise,
// that is to the right: the next seat is (s + 1) % 4.
//
// Rules used here (the most common İhaleli Batak; variants noted in the view's Rules section):
// - Bidding starts at the dealer's right and goes round. A bid is 5..13 tricks and must beat the last bid;
//   a pass is final. The auction ends when three have passed after a bid (or someone bids 13). If all four
//   pass, the first to speak is forced to play a contract of 4.
// - The winner names trump (koz) and leads the first trick.
// - Follow suit if you can, and if no trump is in the trick you must beat the highest card of the led suit
//   if you can (yükseltme zorunluluğu). Void in the led suit: you must trump, and overtrump a trump already
//   in the trick if you can. With neither, play anything.
// - Trump may not be led until trump has been played to an earlier trick (koz kırılması), unless you only
//   hold trumps.
// - Scoring per hand: the bidder scores the tricks taken if they reach the bid, otherwise minus the bid.
//   The others score their tricks; one who takes no trick at all "goes batak" and scores minus the bid.

export type Card = number;
export type Phase = "bid" | "trump" | "play" | "over";
export interface Play { s: number; c: Card }
export interface Trick { lead: number; plays: Play[]; win: number }
export type Act = { a: "bid"; b: number } | { a: "trump"; s: number } | { a: "play"; c: Card };

export const MIN_BID = 5;
export const FORCED_BID = 4;
export const suitOf = (c: Card): number => (c / 13) | 0;
export const rankOf = (c: Card): number => c % 13;
export const card = (suit: number, rank: number): Card => suit * 13 + rank;
export const RANKS = ["2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K", "A"];
export const SUITS = ["♠", "♥", "♦", "♣"];
export const isRed = (suit: number): boolean => suit === 1 || suit === 2;
export const next = (s: number): number => (s + 1) % 4;

export interface Round {
  dealer: number;
  hands: Card[][];
  /** the 13 cards each seat was dealt (for the end-of-hand reveal) */
  dealt: Card[][];
  phase: Phase;
  turn: number;
  /** per seat: -1 not spoken yet, 0 passed, n = their last bid */
  bids: number[];
  bidLog: { s: number; b: number }[];
  high: number;
  bidder: number;
  forced: boolean;
  trump: number;
  broken: boolean;
  trick: Play[];
  done: Trick[];
  tricks: number[];
}

export function shuffled(rng: () => number): Card[] {
  const d = Array.from({ length: 52 }, (_, i) => i);
  for (let i = 51; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [d[i], d[j]] = [d[j], d[i]]; }
  return d;
}

/** Sort for display: suits alternate colour (♠ ♥ ♣ ♦), trump first once named, high to low. */
export function sortHand(hand: Card[], trump = -1): Card[] {
  const order = [0, 1, 3, 2];
  const key = (c: Card) => {
    const s = suitOf(c);
    const so = s === trump ? -1 : order.indexOf(s);
    return so * 100 - rankOf(c);
  };
  return hand.slice().sort((a, b) => key(a) - key(b));
}

export function deal(dealer: number, rng: () => number, deck?: Card[]): Round {
  const d = deck ?? shuffled(rng);
  const hands: Card[][] = [[], [], [], []];
  // one at a time, starting at the dealer's right
  for (let i = 0; i < 52; i++) hands[(dealer + 1 + i) % 4].push(d[i]);
  return {
    dealer, hands, dealt: hands.map((h) => h.slice()), phase: "bid", turn: next(dealer),
    bids: [-1, -1, -1, -1], bidLog: [], high: 0, bidder: -1, forced: false,
    trump: -1, broken: false, trick: [], done: [], tricks: [0, 0, 0, 0],
  };
}

/** The smallest bid the seat to speak may make (MIN_BID or one more than the high bid). */
export const minBid = (r: Round): number => Math.max(MIN_BID, r.high + 1);

/** Index in `plays` of the card winning the trick so far. */
export function winnerIdx(plays: Play[], trump: number): number {
  if (!plays.length) return -1;
  const led = suitOf(plays[0].c);
  let w = 0;
  for (let i = 1; i < plays.length; i++) {
    const c = plays[i].c, b = plays[w].c;
    const cs = suitOf(c), bs = suitOf(b);
    if (cs === bs) { if (rankOf(c) > rankOf(b)) w = i; }
    else if (cs === trump && bs !== trump) w = i;
    else if (cs !== led && cs !== trump) { /* a discard never wins */ }
  }
  return w;
}

export type Why = "" | "follow" | "beat" | "trump" | "overtrump" | "broken" | "notin";

/** The legal cards of `hand` for the current trick. */
export function legal(hand: Card[], trick: Play[], trump: number, broken: boolean): Card[] {
  if (!trick.length) {
    if (trump >= 0 && !broken) {
      const non = hand.filter((c) => suitOf(c) !== trump);
      if (non.length) return non;
    }
    return hand.slice();
  }
  const led = suitOf(trick[0].c);
  const w = trick[winnerIdx(trick, trump)].c;
  const trumped = suitOf(w) === trump && led !== trump;
  const same = hand.filter((c) => suitOf(c) === led);
  if (same.length) {
    if (trumped) return same;
    const higher = same.filter((c) => rankOf(c) > rankOf(w));
    return higher.length ? higher : same;
  }
  const trumps = trump >= 0 ? hand.filter((c) => suitOf(c) === trump) : [];
  if (trumps.length) {
    if (trumped) {
      const over = trumps.filter((c) => rankOf(c) > rankOf(w));
      return over.length ? over : trumps;
    }
    return trumps;
  }
  return hand.slice();
}

/** Why a card is not allowed (for a friendly message); "" if it is legal. */
export function why(hand: Card[], trick: Play[], trump: number, broken: boolean, c: Card): Why {
  if (!hand.includes(c)) return "notin";
  if (legal(hand, trick, trump, broken).includes(c)) return "";
  if (!trick.length) return "broken";
  const led = suitOf(trick[0].c);
  if (hand.some((x) => suitOf(x) === led)) return suitOf(c) === led ? "beat" : "follow";
  return suitOf(c) === trump ? "overtrump" : "trump";
}

/** Applies an action; returns an error code, or "" when done. */
export function act(r: Round, s: number, x: Act): string {
  if (r.phase === "over") return "over";
  if (s !== r.turn) return "turn";
  if (x.a === "bid") {
    if (r.phase !== "bid") return "phase";
    const b = Math.floor(x.b);
    if (b !== 0 && (b < minBid(r) || b > 13)) return "bid";
    r.bids[s] = b;
    r.bidLog.push({ s, b });
    if (b > 0) { r.high = b; r.bidder = s; }
    const passes = r.bids.filter((v) => v === 0).length;
    if (r.high === 13 || (r.bidder >= 0 && passes === 3)) { toTrump(r); return ""; }
    if (passes === 4) {
      r.bidder = next(r.dealer); r.high = FORCED_BID; r.forced = true;
      toTrump(r);
      return "";
    }
    let t = next(s);
    while (r.bids[t] === 0) t = next(t);
    r.turn = t;
    return "";
  }
  if (x.a === "trump") {
    if (r.phase !== "trump") return "phase";
    if (!(x.s >= 0 && x.s < 4)) return "suit";
    r.trump = Math.floor(x.s);
    r.phase = "play";
    r.turn = r.bidder;
    return "";
  }
  if (r.phase !== "play") return "phase";
  const hand = r.hands[s];
  const w = why(hand, r.trick, r.trump, r.broken, x.c);
  if (w) return w;
  hand.splice(hand.indexOf(x.c), 1);
  r.trick.push({ s, c: x.c });
  if (suitOf(x.c) === r.trump) r.broken = true;
  if (r.trick.length < 4) { r.turn = next(s); return ""; }
  const win = r.trick[winnerIdx(r.trick, r.trump)].s;
  r.done.push({ lead: r.trick[0].s, plays: r.trick, win });
  r.trick = [];
  r.tricks[win]++;
  r.turn = win;
  if (r.done.length === 13) r.phase = "over";
  return "";
}
function toTrump(r: Round) {
  r.phase = "trump";
  r.turn = r.bidder;
}

/** Points for one hand, given the tricks taken. */
export function handScore(tricks: number[], bidder: number, bid: number): number[] {
  return tricks.map((t, s) => (s === bidder ? (t >= bid ? t : -bid) : t > 0 ? t : -bid));
}
export const made = (r: Round): boolean => r.tricks[r.bidder] >= r.high;

// ---------- a match: N hands, the dealer moves to the right each hand ----------
export interface HandRecord { dealer: number; bidder: number; bid: number; trump: number; forced: boolean; tricks: number[]; delta: number[] }
export interface Match { hands: number; dealer: number; scores: number[]; history: HandRecord[] }

export const newMatch = (hands: number, dealer: number): Match => ({ hands, dealer, scores: [0, 0, 0, 0], history: [] });
/** Books a finished hand; returns true when the match is over. */
export function book(m: Match, r: Round): boolean {
  const delta = handScore(r.tricks, r.bidder, r.high);
  m.history.push({ dealer: r.dealer, bidder: r.bidder, bid: r.high, trump: r.trump, forced: r.forced, tricks: r.tricks.slice(), delta });
  m.scores = m.scores.map((v, i) => v + delta[i]);
  m.dealer = next(m.dealer);
  return m.history.length >= m.hands;
}
export const matchOver = (m: Match): boolean => m.history.length >= m.hands;
