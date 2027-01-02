// Pasyans: Klondike and Spider (Örümcek) solitaire. Pure, no DOM.
//
// Every physical card has a unique id (uid): Klondike 0..51, Spider 0..103. rank = uid % 13 (0 = A .. 12 = K),
// suit = floor(uid / 13) % nsuit (0 ♠, 1 ♥, 2 ♦, 3 ♣: the same suit order as Batak's card art). Spider with one
// suit has eight runs of spades, with two suits four of spades and four of hearts, with four suits two of each.
//
// Piles: 0..9 tableau; WASTE (Klondike's turned cards); F0 + suit (Klondike foundations, one per suit).
// Moves are primitive and reversible only through history (the view keeps snapshots for undo).

export type Kind = "k" | "s";
export type Card = number;

export const WASTE = 20;
export const F0 = 30;
export const isF = (p: number): boolean => p >= F0 && p < F0 + 4;

export interface St {
  kind: Kind;
  /** Klondike: cards turned per draw (1 or 3) */
  draw: 1 | 3;
  /** Spider: 1, 2 or 4 suits (Klondike: 4) */
  suits: 1 | 2 | 4;
  /** tableau piles, index 0 at the bottom */
  t: Card[][];
  /** face-down cards at the bottom of each tableau pile */
  down: number[];
  /** Klondike stock / Spider's undealt cards; the top is the last element */
  stock: Card[];
  /** Klondike's turned cards; the top is the last element */
  waste: Card[];
  /** Klondike: cards on each suit's foundation (0..13) */
  f: number[];
  /** Spider: the suit of each finished K→A run, in order */
  runs: number[];
  /** Klondike: how many times the waste has gone back to the stock */
  passes: number;
  moves: number;
}

export type Move =
  | { k: "draw" }
  | { k: "deal" }
  | { k: "mv"; a: number; b: number; n: number };

export const rankOf = (c: Card): number => c % 13;
export const suitOf = (st: { suits: number }, c: Card): number => Math.floor(c / 13) % st.suits;
export const isRed = (s: number): boolean => s === 1 || s === 2;
export const redOf = (st: St, c: Card): boolean => isRed(suitOf(st, c));
export const RANK = ["A", "2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K"];

/** mulberry32 */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function shuffled(n: number, seed: number): Card[] {
  const r = rng(seed);
  const a = Array.from({ length: n }, (_, i) => i);
  for (let i = n - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

export interface Opts { kind: Kind; draw?: 1 | 3; suits?: 1 | 2 | 4 }

/** A new deal from a seed (the same seed and options always give the same deal). */
export function deal(o: Opts, seed: number): St {
  if (o.kind === "k") {
    const d = shuffled(52, seed);
    const t: Card[][] = [], down: number[] = [];
    let k = 0;
    for (let i = 0; i < 7; i++) { t.push(d.slice(k, k + i + 1)); k += i + 1; down.push(i); }
    return { kind: "k", draw: o.draw ?? 1, suits: 4, t, down, stock: d.slice(k), waste: [], f: [0, 0, 0, 0], runs: [], passes: 0, moves: 0 };
  }
  const d = shuffled(104, seed);
  const t: Card[][] = [], down: number[] = [];
  let k = 0;
  for (let i = 0; i < 10; i++) { const n = i < 4 ? 6 : 5; t.push(d.slice(k, k + n)); k += n; down.push(n - 1); }
  return { kind: "s", draw: 1, suits: o.suits ?? 1, t, down, stock: d.slice(k), waste: [], f: [0, 0, 0, 0], runs: [], passes: 0, moves: 0 };
}

export const clone = (s: St): St => ({ ...s, t: s.t.map((p) => p.slice()), down: s.down.slice(), stock: s.stock.slice(), waste: s.waste.slice(), f: s.f.slice(), runs: s.runs.slice() });

export const top = <T>(a: T[]): T | undefined => a[a.length - 1];
export const won = (s: St): boolean => (s.kind === "k" ? s.f[0] + s.f[1] + s.f[2] + s.f[3] === 52 : s.runs.length === 8);
/** Cards home: Klondike foundation cards, Spider cards in finished runs. */
export const home = (s: St): number => (s.kind === "k" ? s.f[0] + s.f[1] + s.f[2] + s.f[3] : s.runs.length * 13);
export const total = (s: St): number => (s.kind === "k" ? 52 : 104);
export const hidden = (s: St): number => s.down.reduce((a, b) => a + b, 0);

/** Face-up cards a pile can move as a unit from its top: Klondike any face-up tail; Spider same-suit descending run. */
export function movable(s: St, p: number): number {
  const pile = s.t[p], up = pile.length - s.down[p];
  if (up <= 0) return 0;
  if (s.kind === "k") return up;
  let n = 1;
  for (let i = pile.length - 1; i > s.down[p] && n < up; i--) {
    const a = pile[i], b = pile[i - 1];
    if (rankOf(b) !== rankOf(a) + 1 || suitOf(s, a) !== suitOf(s, b)) break;
    n++;
  }
  return n;
}

/** Can card c go on top of tableau pile p? */
export function fits(s: St, c: Card, p: number): boolean {
  const t = top(s.t[p]);
  if (t === undefined) return s.kind === "s" || rankOf(c) === 12;
  if (s.t[p].length <= s.down[p]) return false;
  if (rankOf(t) !== rankOf(c) + 1) return false;
  return s.kind === "s" || redOf(s, t) !== redOf(s, c);
}

export type Why = "" | "rule" | "king" | "run" | "found" | "empty" | "none";

/** Why a move is illegal ("" = legal). */
export function why(s: St, m: Move): Why {
  if (m.k === "draw") return s.kind === "k" && (s.stock.length || s.waste.length) ? "" : "none";
  if (m.k === "deal") {
    if (s.kind !== "s" || !s.stock.length) return "none";
    return s.t.some((p) => !p.length) ? "empty" : "";
  }
  const { a, b, n } = m;
  if (n < 1 || a === b) return "none";
  let c: Card;
  if (a === WASTE) { if (s.kind !== "k" || n !== 1 || !s.waste.length) return "none"; c = top(s.waste)!; }
  else if (isF(a)) { if (s.kind !== "k" || n !== 1 || !s.f[a - F0]) return "none"; c = (a - F0) * 13 + s.f[a - F0] - 1; }
  else if (a >= 0 && a < s.t.length) { if (n > movable(s, a)) return s.kind === "s" && n <= s.t[a].length - s.down[a] ? "run" : "none"; c = s.t[a][s.t[a].length - n]; }
  else return "none";
  if (isF(b)) {
    if (s.kind !== "k" || n !== 1 || isF(a)) return "none";
    const su = suitOf(s, c);
    return b - F0 === su && s.f[su] === rankOf(c) ? "" : "found";
  }
  if (b < 0 || b >= s.t.length) return "none";
  if (!s.t[b].length) return s.kind === "k" && rankOf(c) !== 12 ? "king" : "";
  return fits(s, c, b) ? "" : "rule";
}

/** What happened in a move (for sound and motion). */
export interface Fx { flipped: number[]; run: number; recycled: boolean; dealt: boolean; cards: Card[] }

/** Applies a legal move to a copy and returns it with what happened. Throws on an illegal move. */
export function apply(s0: St, m: Move): { s: St; fx: Fx } {
  const w = why(s0, m);
  if (w) throw new Error("illegal move " + JSON.stringify(m) + " " + w);
  const s = clone(s0);
  const fx: Fx = { flipped: [], run: -1, recycled: false, dealt: false, cards: [] };
  s.moves++;
  if (m.k === "draw") {
    if (s.stock.length) {
      const k = Math.min(s.draw, s.stock.length);
      for (let i = 0; i < k; i++) { const c = s.stock.pop()!; s.waste.push(c); fx.cards.push(c); }
    } else {
      s.stock = s.waste.reverse(); s.waste = []; s.passes++; fx.recycled = true;
    }
    return { s, fx };
  }
  if (m.k === "deal") {
    for (let i = 0; i < s.t.length; i++) { const c = s.stock.pop()!; s.t[i].push(c); fx.cards.push(c); }
    fx.dealt = true;
    for (let i = 0; i < s.t.length; i++) completeRun(s, i, fx);
    return { s, fx };
  }
  const { a, b, n } = m;
  let cards: Card[];
  if (a === WASTE) cards = [s.waste.pop()!];
  else if (isF(a)) { const su = a - F0; cards = [su * 13 + s.f[su] - 1]; s.f[su]--; }
  else cards = s.t[a].splice(s.t[a].length - n, n);
  fx.cards = cards;
  if (isF(b)) s.f[b - F0]++;
  else s.t[b].push(...cards);
  if (a < s.t.length) flip(s, a, fx);
  if (s.kind === "s" && b < s.t.length) completeRun(s, b, fx);
  return { s, fx };
}
function flip(s: St, p: number, fx: Fx) {
  if (s.down[p] > 0 && s.t[p].length === s.down[p]) { s.down[p]--; fx.flipped.push(p); }
}
function completeRun(s: St, p: number, fx: Fx) {
  const pile = s.t[p];
  if (pile.length - s.down[p] < 13) return;
  const L = pile.length;
  if (rankOf(pile[L - 1]) !== 0) return;
  const su = suitOf(s, pile[L - 1]);
  for (let i = 0; i < 13; i++) { const c = pile[L - 1 - i]; if (rankOf(c) !== i || suitOf(s, c) !== su) return; }
  pile.splice(L - 13, 13);
  s.runs.push(su);
  fx.run = p;
  flip(s, p, fx);
}

/** All legal primitive moves (used by the easy AI, the hint's fallback and tests). */
export function legalMoves(s: St): Move[] {
  const out: Move[] = [];
  const N = s.t.length;
  if (s.kind === "k") {
    if (s.stock.length || s.waste.length) out.push({ k: "draw" });
    const srcs: [number, number][] = [];
    if (s.waste.length) srcs.push([WASTE, 1]);
    for (let p = 0; p < N; p++) for (let n = 1; n <= movable(s, p); n++) srcs.push([p, n]);
    for (let su = 0; su < 4; su++) if (s.f[su]) srcs.push([F0 + su, 1]);
    for (const [a, n] of srcs) {
      if (n === 1 && !isF(a)) { const m: Move = { k: "mv", a, b: F0 + suitOf(s, a === WASTE ? top(s.waste)! : top(s.t[a])!), n: 1 }; if (!why(s, m)) out.push(m); }
      for (let b = 0; b < N; b++) { const m: Move = { k: "mv", a, b, n }; if (!why(s, m)) out.push(m); }
    }
  } else {
    if (!why(s, { k: "deal" })) out.push({ k: "deal" });
    for (let a = 0; a < N; a++) for (let n = 1; n <= movable(s, a); n++) for (let b = 0; b < N; b++) { const m: Move = { k: "mv", a, b, n }; if (!why(s, m)) out.push(m); }
  }
  return out;
}

/** Klondike: the card can go home without ever being needed in the tableau (both opposite-colour cards one lower are home). */
export function safeHome(s: St, c: Card): boolean {
  const r = rankOf(c), su = suitOf(s, c);
  if (s.f[su] !== r) return false;
  if (r <= 1) return true;
  const opp = isRed(su) ? [0, 3] : [1, 2];
  return s.f[opp[0]] >= r && s.f[opp[1]] >= r;
}

/** Klondike: the next safe move home (tableau tops, then the waste top), or null. */
export function nextSafe(s: St): Move | null {
  if (s.kind !== "k") return null;
  for (let p = 0; p < s.t.length; p++) { const c = top(s.t[p]); if (c !== undefined && s.t[p].length > s.down[p] && safeHome(s, c)) return { k: "mv", a: p, b: F0 + suitOf(s, c), n: 1 }; }
  const w = top(s.waste);
  if (w !== undefined && safeHome(s, w)) return { k: "mv", a: WASTE, b: F0 + suitOf(s, w), n: 1 };
  return null;
}

/** Auto-complete is offered once nothing is face down (Klondike) / nothing is face down and the stock is empty (Spider). */
export const canAutoFinish = (s: St): boolean => !won(s) && hidden(s) === 0 && (s.kind === "k" || s.stock.length === 0);

/**
 * Klondike auto-finish: with every tableau card face up, play cards home (lowest first), turning the stock
 * when nothing fits. Returns the moves, or null if it got stuck (never happens with unlimited redeals).
 */
export function finishKlondike(s0: St): Move[] | null {
  let s = s0;
  const out: Move[] = [];
  let idle = 0;
  while (!won(s)) {
    let best: Move | null = null, br = 99;
    for (let p = 0; p < s.t.length; p++) { const c = top(s.t[p]); if (c !== undefined && s.f[suitOf(s, c)] === rankOf(c) && rankOf(c) < br) { br = rankOf(c); best = { k: "mv", a: p, b: F0 + suitOf(s, c), n: 1 }; } }
    const w = top(s.waste);
    if (w !== undefined && s.f[suitOf(s, w)] === rankOf(w) && rankOf(w) < br) best = { k: "mv", a: WASTE, b: F0 + suitOf(s, w), n: 1 };
    if (!best) {
      if (!s.stock.length && !s.waste.length) return null;
      best = { k: "draw" };
      if (++idle > 3 * (s.stock.length + s.waste.length) + 6) return null;
    } else idle = 0;
    s = apply(s, best).s;
    out.push(best);
    if (out.length > 2000) return null;
  }
  return out;
}

/** Where a tapped card should go: home first, then a pile that builds well, then an empty pile. null if nowhere. */
export function autoDest(s: St, a: number, n: number): number | null {
  const c = a === WASTE ? top(s.waste) : isF(a) ? undefined : s.t[a][s.t[a].length - n];
  if (c === undefined) {
    if (isF(a)) { for (let b = 0; b < s.t.length; b++) if (!why(s, { k: "mv", a, b, n: 1 })) return b; }
    return null;
  }
  if (s.kind === "k" && n === 1 && !isF(a)) { const b = F0 + suitOf(s, c); if (!why(s, { k: "mv", a, b, n })) return b; }
  let best = -1, bs = -1e9;
  for (let b = 0; b < s.t.length; b++) {
    if (b === a || why(s, { k: "mv", a, b, n })) continue;
    const t = top(s.t[b]);
    let sc = 0;
    if (t === undefined) sc = a < s.t.length && s.t[a].length === n && s.down[a] === 0 ? -100 : -5; // an empty pile is a last resort
    else sc = 10 + (s.kind === "s" && suitOf(s, t) === suitOf(s, c) ? 20 : 0) + s.t[b].length * 0.1;
    if (sc > bs) { bs = sc; best = b; }
  }
  return best >= 0 && bs > -100 ? best : null;
}
