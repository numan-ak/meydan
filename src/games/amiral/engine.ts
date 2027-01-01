// Amiral Battı (Battleship) rules. Pure: no DOM.
//
// A 10×10 sea, a fleet of 5-4-3-3-2. Ships lie straight and may not touch, not even at a corner (the classic
// Turkish rule), so a sunk ship also tells you the water around it. A hit earns another shot; a miss passes
// the turn. The first to sink the whole enemy fleet wins.
//
// A game is a list of entries (the same list the online mode sends): two "r" (ready) entries, then shots "s"
// each answered by the defender with "a". `apply` replays that list identically on every device.

export const N = 10;
export const FLEET = [5, 4, 3, 3, 2] as const;
export const CELLS = N * N;

export interface Ship { c: number; len: number; v: boolean }
/** One sea as the attacker knows it: 0 unknown, 1 miss, 2 hit, 3 sunk ship, 4 water next to a sunk ship. */
export interface Board { s: number[]; sunk: number[][] }

export const U = 0, MISS = 1, HIT = 2, SUNK = 3, WATER = 4;
export type Result = 0 | 1 | 2; // miss, hit, sunk

export const rowOf = (i: number) => Math.floor(i / N);
export const colOf = (i: number) => i % N;
export const coord = (i: number) => "ABCDEFGHIJ"[colOf(i)] + (rowOf(i) + 1);

export function cells(sh: Ship): number[] {
  const out: number[] = [];
  for (let k = 0; k < sh.len; k++) out.push(sh.v ? sh.c + k * N : sh.c + k);
  return out;
}
export function inBounds(sh: Ship): boolean {
  const r = rowOf(sh.c), c = colOf(sh.c);
  if (sh.c < 0 || sh.c >= CELLS) return false;
  return sh.v ? r + sh.len <= N : c + sh.len <= N;
}
/** The cell and its eight neighbours that are on the board. */
export function around(i: number): number[] {
  const r = rowOf(i), c = colOf(i), out: number[] = [];
  for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
    const rr = r + dr, cc = c + dc;
    if (rr >= 0 && rr < N && cc >= 0 && cc < N) out.push(rr * N + cc);
  }
  return out;
}
/** Every cell a ship covers or touches (its "halo"). */
export function halo(sh: Ship): number[] {
  const set = new Set<number>();
  for (const x of cells(sh)) for (const y of around(x)) set.add(y);
  return [...set];
}

/** Can `sh` go here next to `others` (no overlap, no touching)? */
export function fits(others: (Ship | null)[], sh: Ship): boolean {
  if (!inBounds(sh)) return false;
  const busy = new Set<number>();
  for (const o of others) if (o) for (const x of halo(o)) busy.add(x);
  return cells(sh).every((x) => !busy.has(x));
}
/** A complete, legal fleet: the five lengths, all on the board, none overlapping or touching. */
export function validFleet(f: (Ship | null)[]): f is Ship[] {
  if (f.length !== FLEET.length || f.some((s) => !s)) return false;
  const lens = (f as Ship[]).map((s) => s.len).sort((a, b) => b - a);
  if (lens.join() !== [...FLEET].join()) return false;
  for (let i = 0; i < f.length; i++) if (!fits(f.filter((_, j) => j !== i), f[i]!)) return false;
  return true;
}
/** A random legal fleet, in FLEET order. */
export function randomFleet(rng: () => number = Math.random): Ship[] {
  for (;;) {
    const out: Ship[] = [];
    let ok = true;
    for (const len of FLEET) {
      let placed = false;
      for (let t = 0; t < 200 && !placed; t++) {
        const v = rng() < 0.5;
        const r = Math.floor(rng() * (v ? N - len + 1 : N)), c = Math.floor(rng() * (v ? N : N - len + 1));
        const sh = { c: r * N + c, len, v };
        if (fits(out, sh)) { out.push(sh); placed = true; }
      }
      if (!placed) { ok = false; break; }
    }
    if (ok) return out;
  }
}

export const newBoard = (): Board => ({ s: new Array(CELLS).fill(U), sunk: [] });
export const cloneBoard = (b: Board): Board => ({ s: b.s.slice(), sunk: b.sunk.map((x) => x.slice()) });

/** What a shot at `i` does to this fleet, given the damage already on `b`. */
export function resolve(fleet: Ship[], b: Board, i: number): { r: Result; ship?: number[] } {
  const sh = fleet.find((s) => cells(s).includes(i));
  if (!sh) return { r: 0 };
  const cs = cells(sh);
  const sunk = cs.every((x) => x === i || b.s[x] === HIT || b.s[x] === SUNK);
  return sunk ? { r: 2, ship: cs } : { r: 1 };
}
/** Marks a shot's result on the board. A sunk ship turns its cells to SUNK and the water around to WATER. */
export function mark(b: Board, i: number, r: Result, ship?: number[]): void {
  if (r === 0) { b.s[i] = MISS; return; }
  b.s[i] = HIT;
  if (r === 2 && ship) {
    for (const x of ship) b.s[x] = SUNK;
    for (const x of ship) for (const y of around(x)) if (b.s[y] === U) b.s[y] = WATER;
    b.sunk.push(ship.slice());
  }
}
/** Lengths still afloat on this board. */
export function afloat(b: Board): number[] {
  const left: number[] = [...FLEET];
  for (const s of b.sunk) { const k = left.indexOf(s.length); if (k >= 0) left.splice(k, 1); }
  return left;
}
export const allSunk = (b: Board) => b.sunk.length >= FLEET.length;
export const shots = (b: Board) => b.s.filter((x) => x === MISS || x === HIT || x === SUNK).length;
export const hitsOn = (b: Board) => b.s.filter((x) => x === HIT || x === SUNK).length;

// ---------------------------------------------------------------- the game as a list of entries

export interface Reveal { fleet: Ship[]; salt: string }
export type Entry =
  | { t: "r"; h: string }
  | { t: "s"; c: number }
  | { t: "a"; c: number; r: Result; ship?: number[]; rv?: Reveal }
  | { t: "v"; rv: Reveal };

export interface Match {
  /** Commitment hashes of the two fleets, seat 0 (shoots first) then seat 1. */
  ready: [string | null, string | null];
  /** Seat to shoot. */
  turn: 0 | 1;
  /** Damage on each seat's fleet. */
  boards: [Board, Board];
  /** A shot waiting for its answer, or -1. */
  pending: number;
  winner: -1 | 0 | 1;
  reveal: [Reveal | null, Reveal | null];
  n: number;
}

export const newMatch = (): Match => ({ ready: [null, null], turn: 0, boards: [newBoard(), newBoard()], pending: -1, winner: -1, reveal: [null, null], n: 0 });
export const playing = (m: Match) => m.ready[0] !== null && m.ready[1] !== null && m.winner < 0;

/** Applies one entry; returns false (and changes nothing) when it does not fit the game. */
export function apply(m: Match, e: Entry): boolean {
  if (!e || typeof e !== "object") return false;
  if (e.t === "r") {
    if (typeof e.h !== "string") return false;
    if (m.ready[0] === null) m.ready[0] = e.h;
    else if (m.ready[1] === null) m.ready[1] = e.h;
    else return false;
  } else if (e.t === "s") {
    const b = m.boards[1 - m.turn];
    if (!playing(m) || m.pending >= 0 || !Number.isInteger(e.c) || e.c < 0 || e.c >= CELLS || b.s[e.c] !== U) return false;
    m.pending = e.c;
  } else if (e.t === "a") {
    if (m.pending < 0 || e.c !== m.pending || ![0, 1, 2].includes(e.r)) return false;
    const def = (1 - m.turn) as 0 | 1;
    if (e.r === 2 && (!Array.isArray(e.ship) || !e.ship.includes(e.c))) return false;
    mark(m.boards[def], e.c, e.r, e.ship);
    m.pending = -1;
    if (allSunk(m.boards[def])) { m.winner = m.turn; if (e.rv) m.reveal[def] = e.rv; }
    else if (e.r === 0) m.turn = def;
  } else if (e.t === "v") {
    if (m.winner < 0 || !e.rv) return false;
    m.reveal[m.winner as 0 | 1] = e.rv;
  } else return false;
  m.n++;
  return true;
}
export function replay(log: Entry[]): Match {
  const m = newMatch();
  for (const e of log) apply(m, e);
  return m;
}

// ---------------------------------------------------------------- fleet commitment (online)

/** A short hash of the fleet and a secret salt, sent when ready and checked when the fleet is revealed. */
export function commit(fleet: Ship[], salt: string): string {
  const txt = salt + "|" + fleet.map((s) => `${s.c}.${s.len}.${s.v ? 1 : 0}`).join(",");
  let h1 = 0x811c9dc5, h2 = 0x01000193 ^ 0x5bd1e995;
  for (let i = 0; i < txt.length; i++) {
    const ch = txt.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ ch, 0x5bd1e995) >>> 0;
    h2 ^= h2 >>> 13;
  }
  return h1.toString(16).padStart(8, "0") + (h2 >>> 0).toString(16).padStart(8, "0");
}
/** Did the revealed fleet match the hash, and was every answer given against it true? */
export function honest(rv: Reveal, hash: string | null, b: Board): boolean {
  if (!rv || !Array.isArray(rv.fleet) || !validFleet(rv.fleet) || commit(rv.fleet, rv.salt) !== hash) return false;
  const occ = new Set(rv.fleet.flatMap(cells));
  for (let i = 0; i < CELLS; i++) {
    const v = b.s[i];
    if ((v === MISS || v === WATER) && occ.has(i)) return false;
    if ((v === HIT || v === SUNK) && !occ.has(i)) return false;
  }
  return true;
}
