// Barikat AI: alpha-beta negamax over whole turns (a pawn move plus a wall), iterative deepening.
// The evaluation is the race: each side's shortest path to the goal (breadth-first search from the goal squares,
// both pawns), in turns and in steps, plus walls in hand. A turn has ~25 pawn moves times ~200 legal walls, so the
// walls are pruned to the ones that cut an edge of the opponent's shortest paths (plus a couple of harmless
// "parking" walls, since a wall must be placed every turn), and only the best-looking combinations are searched.
import {
  GX, GY, N, allPawnMoves, connected, distField, goalsOf, setWall, turnsFor, wallFits, wallId, wallO, wallsLeft,
  col, row, step, type BState, type Side, type Turn, MAX_PLY,
} from "./engine";

export interface Cand { t: Turn; v: number; bound: "" | "<="; stat: number }
export interface BarikatResult {
  best: Turn;
  score: number;
  depth: number;
  nodes: number;
  ms: number;
  cands: Cand[];
  /** Expected line of play from the root. */
  pv: Turn[];
  /** Candidate walls this position had, before pruning to the best few. */
  wallCands: number;
  done: boolean;
}
export interface SearchOpts { ms: number; maxDepth: number; noise?: number; seed?: number; rootWidth?: number; width?: number }

export const WIN = 100000;
const INF = 1e9;

// ---- evaluation ----
function pawnDists(f: Uint8Array, pawns: number[]): [number, number] {
  const a = pawns[0] >= 0 ? f[pawns[0]] : 255, b = pawns[1] >= 0 ? f[pawns[1]] : 255;
  return a <= b ? [a, b] : [b, a];
}
/** Score from p's point of view, p to move. */
export function evalRace(dMe: [number, number], dOp: [number, number], wMe: number, wOp: number): number {
  const tm = turnsFor(dMe[0]), to = turnsFor(dOp[0]);
  return 100 * (to - tm) + 50 + 12 * (dOp[0] - dMe[0]) + 2 * (Math.min(dOp[1], 40) - Math.min(dMe[1], 40)) + 8 * (wMe - wOp);
}
const F0 = new Uint8Array(N), F1 = new Uint8Array(N);
export function evaluate(s: BState): number {
  const p = s.turn, o = (1 - p) as Side;
  distField(s, p, F0);
  distField(s, o, F1);
  return evalRace(pawnDists(F0, s.pawns[p]), pawnDists(F1, s.pawns[o]), wallsLeft(s, p), wallsLeft(s, o));
}

// ---- move generation ----
/** Edges on any shortest path from `from` to p's goal, as wall slots that would cut them. */
function cutters(s: BState, goal: Uint8Array, from: number, out: Set<number>): void {
  const d0 = goal[from];
  if (d0 >= 255) return;
  // walk the shortest-path DAG forward from the pawn
  const seen = new Uint8Array(N);
  const q = [from];
  seen[from] = 1;
  while (q.length) {
    const i = q.pop()!;
    if (goal[i] === 0) continue;
    for (let d = 0; d < 4; d++) {
      const j = step(s, i, d);
      if (j < 0 || goal[j] !== goal[i] - 1) continue;
      edgeWalls(i, j, out);
      if (!seen[j]) { seen[j] = 1; q.push(j); }
    }
  }
}
/** The two wall slots that block the edge between neighbours a and b. */
export function edgeWalls(a: number, b: number, out: Set<number>): void {
  if (a > b) [a, b] = [b, a];
  const x = col(a), y = row(a);
  if (b === a + 1) {
    // vertical walls in the groove right of a, covering row y and y+1 or y-1 and y
    if (y < GY) out.add(wallId(x, y, 1));
    if (y > 0) out.add(wallId(x, y - 1, 1));
  } else {
    if (x < GX) out.add(wallId(x, y, 0));
    if (x > 0) out.add(wallId(x - 1, y, 0));
  }
}

interface WallInfo { w: number; fMe: Uint8Array; dOp: [number, number]; gain: number }
let PARK: number[] = [];
function parkOrder(): number[] {
  if (PARK.length) return PARK;
  // edges of the board first: walls along the rim rarely matter
  const all: { w: number; k: number }[] = [];
  for (let y = 0; y < GY; y++) for (let x = 0; x < GX; x++) for (let o = 0; o < 2; o++) {
    const edge = Math.min(x, GX - 1 - x, y, GY - 1 - y);
    all.push({ w: wallId(x, y, o), k: edge * 100 + ((x * 7 + y * 13 + o * 5) % 17) });
  }
  PARK = all.sort((a, b) => a.k - b.k).map((a) => a.w);
  return PARK;
}

export interface Gen { turns: { t: Turn; stat: number }[]; wallCands: number }
/** Candidate turns for the side to move, best-looking first. */
export function generate(s: BState, pawnW = 7, wallW = 9, width = 40): Gen {
  const p = s.turn, o = (1 - p) as Side;
  const moves = allPawnMoves(s);
  const goals = goalsOf(p);
  for (const [f, t] of moves) if (goals.includes(t)) return { turns: [{ t: { f, t, w: -1 }, stat: WIN }], wallCands: 0 };
  const fMe = distField(s, p), fOp = distField(s, o);
  const dOp = pawnDists(fOp, s.pawns[o]);
  const myW = wallsLeft(s, p), opW = wallsLeft(s, o);

  // pawn moves, ranked by the mover's best distance afterwards
  const pm = (moves.length ? moves : [[-1, -1] as [number, number]]).map(([f, t]) => {
    const pos = s.pawns[p].map((x) => (x === f ? t : x));
    return { f, t, pos, k: f < 0 ? 0 : pawnDists(fMe, pos)[0] * 4 + pawnDists(fMe, pos)[1] * 0.1 };
  }).sort((a, b) => a.k - b.k).slice(0, pawnW);

  const walls: WallInfo[] = [];
  let wallCands = 0;
  if (myW > 0) {
    const set = new Set<number>();
    for (const op of s.pawns[o]) if (op >= 0 && fOp[op] <= dOp[0] + 2) cutters(s, fOp, op, set);
    const tryWall = (w: number): WallInfo | null => {
      if (!wallFits(s, w) || s.left[p][wallO(w)] <= 0) return null;
      setWall(s, w, 1);
      let info: WallInfo | null = null;
      if (connected(s)) {
        const fm = distField(s, p, new Uint8Array(N));
        const fo = distField(s, o, F1);
        const d = pawnDists(fo, s.pawns[o]);
        const me = pawnDists(fm, s.pawns[p]);
        const base = pawnDists(fMe, s.pawns[p]);
        info = { w, fMe: fm, dOp: d, gain: 3 * (d[0] - dOp[0]) + 0.3 * (Math.min(d[1], 40) - Math.min(dOp[1], 40)) - 3 * (me[0] - base[0]) - 0.3 * (Math.min(me[1], 40) - Math.min(base[1], 40)) };
      }
      setWall(s, w, 0);
      return info;
    };
    for (const w of set) { const i = tryWall(w); if (i) walls.push(i); }
    wallCands = walls.length;
    walls.sort((a, b) => b.gain - a.gain);
    // harmless parking walls, for when every cut hurts the mover too
    let harmless = walls.filter((x) => x.gain >= 0).length, tried = 0;
    if (harmless < 2) {
      for (const w of parkOrder()) {
        if (harmless >= 2 || tried > 60) break;
        if (set.has(w)) continue;
        tried++;
        const i = tryWall(w);
        if (i && i.gain >= 0) { walls.push(i); harmless++; }
      }
    }
    walls.sort((a, b) => b.gain - a.gain);
    walls.length = Math.min(walls.length, wallW);
  }

  const turns: { t: Turn; stat: number }[] = [];
  if (!walls.length) {
    for (const m of pm) turns.push({ t: { f: m.f, t: m.t, w: -1 }, stat: -evalRace(dOp, pawnDists(fMe, m.pos), opW, myW) });
  } else {
    for (const m of pm) for (const wi of walls) {
      turns.push({ t: { f: m.f, t: m.t, w: wi.w }, stat: -evalRace(wi.dOp, pawnDists(wi.fMe, m.pos), opW, myW - 1) });
    }
  }
  turns.sort((a, b) => b.stat - a.stat);
  if (turns.length > width) turns.length = width;
  return { turns, wallCands };
}

// ---- make / unmake ----
interface Undo { f: number; t: number; w: number; k: number; cap: number; turn: Side; over: boolean; winner: Side | -1 }
function make(s: BState, t: Turn): Undo {
  const p = s.turn, o = (1 - p) as Side;
  const u: Undo = { f: t.f, t: t.t, w: t.w, k: -1, cap: -1, turn: p, over: s.over, winner: s.winner };
  if (t.f >= 0) {
    u.k = s.pawns[p].indexOf(t.f);
    s.pawns[p][u.k] = t.t;
    u.cap = s.pawns[o].indexOf(t.t);
    if (u.cap >= 0) s.pawns[o][u.cap] = -1;
    if (goalsOf(p).includes(t.t)) { s.over = true; s.winner = p; }
  }
  if (t.w >= 0 && !s.over) { s.walls[t.w] = p + 1; setWall(s, t.w, 1); s.left[p][wallO(t.w)]--; }
  s.ply++;
  s.turn = o;
  return u;
}
function unmake(s: BState, u: Undo): void {
  s.turn = u.turn;
  s.ply--;
  const p = u.turn, o = (1 - p) as Side;
  if (u.w >= 0 && s.walls[u.w]) { s.walls[u.w] = 0; setWall(s, u.w, 0); s.left[p][wallO(u.w)]++; }
  if (u.k >= 0) { s.pawns[p][u.k] = u.f; if (u.cap >= 0) s.pawns[o][u.cap] = u.t; }
  s.over = u.over;
  s.winner = u.winner;
}

class Timeout extends Error {}

// small deterministic rng for the easy level's noise
function rng(seed: number) {
  let a = seed >>> 0 || 1;
  return () => { a ^= a << 13; a >>>= 0; a ^= a >>> 17; a ^= a << 5; a >>>= 0; return a / 4294967296; };
}

export function search(s0: BState, o: SearchOpts, progress?: (r: BarikatResult) => void): BarikatResult {
  const s: BState = { ...s0, pawns: [s0.pawns[0].slice(), s0.pawns[1].slice()], left: [s0.left[0].slice(), s0.left[1].slice()], walls: Int8Array.from(s0.walls), blockR: Uint8Array.from(s0.blockR), blockD: Uint8Array.from(s0.blockD) };
  const t0 = performance.now();
  const deadline = t0 + o.ms;
  let nodes = 0;
  const width = o.width ?? 12;
  const rand = rng(o.seed ?? 1);

  const root = generate(s, 8, 10, o.rootWidth ?? 48);
  const noise = new Map<Turn, number>();
  for (const r of root.turns) noise.set(r.t, o.noise ? (rand() - 0.5) * 2 * o.noise : 0);

  // principal variation table: best reply found per depth from the root line
  function negamax(depth: number, alpha: number, beta: number, ply: number, pv: Turn[]): number {
    nodes++;
    if ((nodes & 63) === 0 && performance.now() > deadline) throw new Timeout();
    if (s.over) return s.winner === -1 ? 0 : s.winner === s.turn ? WIN - ply : -(WIN - ply);
    if (s.ply >= MAX_PLY) return 0;
    if (depth <= 0) return evaluate(s);
    const g = generate(s, 6, 8, width);
    if (!g.turns.length) return evaluate(s);
    let best = -INF;
    const line: Turn[] = [];
    for (const { t } of g.turns) {
      const u = make(s, t);
      const v = -negamax(depth - 1, -beta, -alpha, ply + 1, line);
      unmake(s, u);
      if (v > best) { best = v; pv.length = 0; pv.push(t, ...line); }
      line.length = 0;
      if (v > alpha) alpha = v;
      if (alpha >= beta) break;
    }
    return best;
  }

  let result: BarikatResult = {
    best: root.turns[0]?.t ?? { f: -1, t: -1, w: -1 }, score: root.turns[0]?.stat ?? 0, depth: 0, nodes: 0, ms: 0,
    cands: root.turns.slice(0, 8).map((r) => ({ t: r.t, v: r.stat, bound: "", stat: r.stat })), pv: [], wallCands: root.wallCands, done: false,
  };
  if (root.turns.length <= 1) { result.done = true; result.depth = 1; result.nodes = 1; result.ms = Math.round(performance.now() - t0); return result; }
  let order = root.turns.map((r) => r.t);
  for (let depth = 1; depth <= o.maxDepth; depth++) {
    try {
      let alpha = -INF;
      const vals: { t: Turn; v: number; bound: "" | "<=" }[] = [];
      let bestPv: Turn[] = [];
      for (const t of order) {
        const u = make(s, t);
        const line: Turn[] = [];
        // the first move gets a full window; later ones a null-ish window above the best so far
        const raw = -negamax(depth - 1, -INF, -alpha, 1, line);
        unmake(s, u);
        const v = raw + (noise.get(t) ?? 0);
        const bound: "" | "<=" = vals.length && raw <= alpha - (noise.get(t) ?? 0) ? "<=" : "";
        vals.push({ t, v, bound });
        if (v > alpha) { alpha = v; bestPv = [t, ...line]; }
      }
      vals.sort((a, b) => b.v - a.v);
      order = vals.map((x) => x.t);
      const stat = new Map(root.turns.map((r) => [r.t, r.stat] as const));
      result = {
        best: vals[0].t, score: Math.round(vals[0].v), depth, nodes, ms: Math.round(performance.now() - t0),
        cands: vals.slice(0, 8).map((x) => ({ t: x.t, v: Math.round(x.v), bound: x.bound, stat: stat.get(x.t) ?? 0 })),
        pv: bestPv, wallCands: root.wallCands, done: false,
      };
      progress?.(result);
      if (Math.abs(vals[0].v) > WIN / 2) break; // a forced result was found
    } catch (e) {
      if (e instanceof Timeout) break;
      throw e;
    }
  }
  result.nodes = nodes;
  result.ms = Math.round(performance.now() - t0);
  result.done = true;
  return result;
}
