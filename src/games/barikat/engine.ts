// Barikat: the rules of the 1975 board game "Blockade" (Philip Slater), as printed on the Lakeside rule sheet.
// The board is 11 columns by 14 rows. Cell id = row * W + col, row 0 at the top.
// Player 0 starts at the bottom (row 10) and races to player 1's home squares (row 3), and the other way round.
//
// A wall is two squares long and sits in a groove, centred on a grid point (x, y) between columns x, x+1 and
// rows y, y+1 (x 0..9, y 0..12). Wall id = (y * (W - 1) + x) * 2 + o, with o = 0 horizontal, 1 vertical.

export const W = 11, H = 14, N = W * H;
export const GX = W - 1, GY = H - 1; // grid points between cells
export const NW = GX * GY * 2; // 260 wall slots
export const WALLS = 9; // per orientation per player
export type Side = 0 | 1;
export const HORZ = 0, VERT = 1;

export const cell = (c: number, r: number) => r * W + c;
export const col = (i: number) => i % W;
export const row = (i: number) => (i / W) | 0;
export const wallId = (x: number, y: number, o: number) => (y * GX + x) * 2 + o;
export const wallX = (w: number) => (w >> 1) % GX;
export const wallY = (w: number) => ((w >> 1) / GX) | 0;
export const wallO = (w: number) => w & 1;

/** Home squares: where a player's pawns start; the other player's goal. */
export const HOMES: [number[], number[]] = [[cell(3, 10), cell(7, 10)], [cell(3, 3), cell(7, 3)]];
export const goalsOf = (p: Side) => HOMES[1 - p];

export interface BState {
  pawns: [number[], number[]];
  /** Walls left per player: [horizontal, vertical]. */
  left: [number[], number[]];
  /** Owner + 1 of each wall slot, 0 when empty. */
  walls: Int8Array;
  /** blockR[i]: the edge between i and i+1 is walled. blockD[i]: the edge between i and i+W. */
  blockR: Uint8Array;
  blockD: Uint8Array;
  turn: Side;
  first: Side;
  winner: Side | -1;
  over: boolean;
  /** Turns played. */
  ply: number;
}

/** One turn: a pawn step (from -> to, or -1 when no pawn can move) and a wall (-1 for none). */
export interface Turn { f: number; t: number; w: number }

/** A long stalemate (both sides refusing to race) ends as a draw. */
export const MAX_PLY = 400;

export function start(first: Side = 0): BState {
  return {
    pawns: [HOMES[0].slice(), HOMES[1].slice()],
    left: [[WALLS, WALLS], [WALLS, WALLS]],
    walls: new Int8Array(NW),
    blockR: new Uint8Array(N),
    blockD: new Uint8Array(N),
    turn: first,
    first,
    winner: -1,
    over: false,
    ply: 0,
  };
}

export function clone(s: BState): BState {
  return {
    pawns: [s.pawns[0].slice(), s.pawns[1].slice()],
    left: [s.left[0].slice(), s.left[1].slice()],
    walls: s.walls.slice(),
    blockR: s.blockR.slice(),
    blockD: s.blockD.slice(),
    turn: s.turn, first: s.first, winner: s.winner, over: s.over, ply: s.ply,
  };
}

// ---- edges ----
// Directions: 0 up, 1 right, 2 down, 3 left.
export const DC = [0, 1, 0, -1], DR = [-1, 0, 1, 0];
/** The neighbour of i in direction d, or -1 off the board or through a wall. */
export function step(s: { blockR: Uint8Array; blockD: Uint8Array }, i: number, d: number): number {
  const c = i % W;
  switch (d) {
    case 0: return i >= W && !s.blockD[i - W] ? i - W : -1;
    case 1: return c < W - 1 && !s.blockR[i] ? i + 1 : -1;
    case 2: return i < N - W && !s.blockD[i] ? i + W : -1;
    default: return c > 0 && !s.blockR[i - 1] ? i - 1 : -1;
  }
}

// ---- pawn moves ----
const occupied = (s: BState, i: number) => s.pawns[0].includes(i) || s.pawns[1].includes(i);

/**
 * Legal destinations of the pawn on `from`: two orthogonal steps (straight, or turning once, which lands
 * diagonally), never through a wall. The square passed over may hold a pawn (a jump). A single step is allowed
 * onto a goal square (the winning move may be one space) or when a pawn stands on the square two steps ahead.
 * Pawns never share a square, except that a goal square held by an opponent pawn may be entered to win.
 */
export function pawnMoves(s: BState, from: number): number[] {
  const p = s.pawns[0].includes(from) ? 0 : 1;
  const goals = goalsOf(p as Side);
  const free = (t: number) => t !== from && (!occupied(s, t) || (goals.includes(t) && !s.pawns[p].includes(t)));
  const out: number[] = [];
  for (let d1 = 0; d1 < 4; d1++) {
    const m = step(s, from, d1);
    if (m < 0) continue;
    for (let d2 = 0; d2 < 4; d2++) {
      if (d2 === (d1 + 2) % 4) continue;
      const t = step(s, m, d2);
      if (t >= 0 && free(t) && !out.includes(t)) out.push(t);
    }
    // one space: onto a goal, or when the straight two-step lands on a pawn
    const ahead = step(s, m, d1);
    if (free(m) && !out.includes(m) && (goals.includes(m) || (ahead >= 0 && occupied(s, ahead)))) out.push(m);
  }
  return out;
}

/** Every [from, to] pawn move of the side to move. */
export function allPawnMoves(s: BState): [number, number][] {
  const out: [number, number][] = [];
  for (const f of s.pawns[s.turn]) for (const t of pawnMoves(s, f)) out.push([f, t]);
  return out;
}

// ---- walls ----
/** Grooves the wall w covers or crosses are free, and the board has room for it. */
export function wallFits(s: BState, w: number): boolean {
  if (w < 0 || w >= NW || s.walls[w]) return false;
  const x = wallX(w), y = wallY(w), o = wallO(w);
  if (s.walls[w ^ 1]) return false; // a crossing wall on the same grid point
  if (o === HORZ) {
    if (x > 0 && s.walls[wallId(x - 1, y, HORZ)]) return false;
    if (x < GX - 1 && s.walls[wallId(x + 1, y, HORZ)]) return false;
  } else {
    if (y > 0 && s.walls[wallId(x, y - 1, VERT)]) return false;
    if (y < GY - 1 && s.walls[wallId(x, y + 1, VERT)]) return false;
  }
  return true;
}
/** The two edges a wall blocks, as [array, index] pairs. */
function edges(w: number): ["R" | "D", number, number] {
  const x = wallX(w), y = wallY(w);
  return wallO(w) === HORZ ? ["D", cell(x, y), cell(x + 1, y)] : ["R", cell(x, y), cell(x, y + 1)];
}
export function setWall(s: { blockR: Uint8Array; blockD: Uint8Array }, w: number, on: 0 | 1): void {
  const [k, a, b] = edges(w);
  const arr = k === "R" ? s.blockR : s.blockD;
  arr[a] = on;
  arr[b] = on;
}

const Q = new Int16Array(N);
const SEEN = new Uint8Array(N);
/** True when all four pawns and all four home squares lie in one connected area (pawns are ignored). */
export function connected(s: BState): boolean {
  SEEN.fill(0);
  const src = HOMES[0][0];
  let qh = 0, qt = 0;
  Q[qt++] = src; SEEN[src] = 1;
  while (qh < qt) {
    const i = Q[qh++];
    for (let d = 0; d < 4; d++) { const j = step(s, i, d); if (j >= 0 && !SEEN[j]) { SEEN[j] = 1; Q[qt++] = j; } }
  }
  for (const p of [...HOMES[0], ...HOMES[1], ...s.pawns[0], ...s.pawns[1]]) if (p >= 0 && !SEEN[p]) return false;
  return true;
}

export type WallWhy = "ok" | "taken" | "none-left" | "blocks";
/** Whether the side to move may place wall w now, and why not. */
export function wallWhy(s: BState, w: number, p: Side = s.turn): WallWhy {
  if (!wallFits(s, w)) return "taken";
  if (s.left[p][wallO(w)] <= 0) return "none-left";
  setWall(s, w, 1);
  const ok = connected(s);
  setWall(s, w, 0);
  return ok ? "ok" : "blocks";
}
export const wallOk = (s: BState, w: number, p: Side = s.turn) => wallWhy(s, w, p) === "ok";
export function legalWalls(s: BState, p: Side = s.turn): number[] {
  const out: number[] = [];
  if (s.left[p][0] + s.left[p][1] === 0) return out;
  for (let w = 0; w < NW; w++) if (wallOk(s, w, p)) out.push(w);
  return out;
}
export const wallsLeft = (s: BState, p: Side) => s.left[p][0] + s.left[p][1];

// ---- distances ----
/** Steps from every cell to the nearest goal of player p (255 = unreachable), walls only. */
export function distField(s: { blockR: Uint8Array; blockD: Uint8Array }, p: Side, out = new Uint8Array(N)): Uint8Array {
  out.fill(255);
  let qh = 0, qt = 0;
  for (const g of goalsOf(p)) { out[g] = 0; Q[qt++] = g; }
  while (qh < qt) {
    const i = Q[qh++], nd = out[i] + 1;
    for (let d = 0; d < 4; d++) { const j = step(s, i, d); if (j >= 0 && out[j] === 255) { out[j] = nd; Q[qt++] = j; } }
  }
  return out;
}
/** Turns a pawn needs for `d` steps: two steps a turn, the last may be one. */
export const turnsFor = (d: number) => (d >= 255 ? 255 : Math.ceil(d / 2));

/** One shortest path (cells, pawn first) from `from` to the nearest goal of p, following a distance field. */
export function pathFrom(s: BState, field: Uint8Array, from: number): number[] {
  const out = [from];
  let i = from, guard = 0;
  while (field[i] > 0 && field[i] < 255 && guard++ < N) {
    let best = -1;
    // prefer going straight on, which keeps the drawn line calm
    for (let d = 0; d < 4; d++) { const j = step(s, i, d); if (j >= 0 && field[j] === field[i] - 1) { best = j; if (out.length > 1 && j - i === i - out[out.length - 2]) break; } }
    if (best < 0) break;
    out.push(best);
    i = best;
  }
  return out;
}

// ---- playing ----
export function isLegal(s: BState, t: Turn): boolean {
  if (s.over) return false;
  const moves = allPawnMoves(s);
  if (moves.length) {
    if (!s.pawns[s.turn].includes(t.f) || !pawnMoves(s, t.f).includes(t.t)) return false;
  } else if (t.f !== -1) return false;
  if (moves.length && goalsOf(s.turn).includes(t.t)) return t.w === -1; // the game ends at once
  const after = clone(s);
  if (t.f >= 0) after.pawns[s.turn][after.pawns[s.turn].indexOf(t.f)] = t.t;
  if (t.w === -1) return legalWalls(after).length === 0;
  return wallOk(after, t.w);
}

/** Plays a turn (assumed legal). Returns true when it won the game. */
export function play(s: BState, t: Turn): boolean {
  const p = s.turn;
  if (t.f >= 0) {
    const k = s.pawns[p].indexOf(t.f);
    s.pawns[p][k] = t.t;
    // the winner may remove an opponent pawn from the home square it enters
    const o = (1 - p) as Side;
    const hit = s.pawns[o].indexOf(t.t);
    if (hit >= 0) s.pawns[o][hit] = -1;
    if (goalsOf(p).includes(t.t)) { s.winner = p; s.over = true; s.ply++; return true; }
  }
  if (t.w >= 0) {
    s.walls[t.w] = p + 1;
    setWall(s, t.w, 1);
    s.left[p][wallO(t.w)]--;
  }
  s.ply++;
  s.turn = (1 - p) as Side;
  if (s.ply >= MAX_PLY) { s.over = true; s.winner = -1; }
  return false;
}

export function replay(first: Side, turns: Turn[]): BState {
  const s = start(first);
  for (const t of turns) { if (!isLegal(s, t)) break; play(s, t); }
  return s;
}

/** Square name, chess style: columns a..k from the left, rows 1..14 from the bottom. */
export const sqName = (i: number) => "abcdefghijk"[col(i)] + (H - row(i));
/** Wall name: its top-left square and a mark (— horizontal, | vertical). */
export const wallName = (w: number) => sqName(cell(wallX(w), wallY(w))) + (wallO(w) === HORZ ? "—" : "|");
