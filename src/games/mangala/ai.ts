// Mangala AI: iterative-deepening alpha-beta (negamax) with a transposition table, and the endgame database below a
// few stones. Values are "stones I will still gain over the opponent from what is in the pits"; the final margin is
// that plus the store difference. An extra turn keeps the same side to move, so its value is added, not negated.
import { buildDB, type EndDB } from "./db";
import { BASE, EXTRA, OVER, STORE, sow, type Side } from "./engine";

export const DB_STONES = 10;

let db: EndDB | null = null;
export function endDB(progress?: (done: number, total: number) => void): EndDB {
  db ??= buildDB(DB_STONES, progress);
  return db;
}
export const dbReady = (): boolean => db !== null;

export interface MoveVal { pit: number; v: number }
export interface MangalaResult {
  best: number;
  /** Final margin (stones) for the side to move after each root move, best first. */
  values: MoveVal[];
  depth: number;
  nodes: number;
  ms: number;
  dbHits: number;
  /** True when the values are exact (the whole tree ended in finished games or database positions). */
  exact: boolean;
  /** True when the root itself was in the database. */
  inDB: boolean;
  dbN: number;
  dbSize: number;
  dbMs: number;
  final?: boolean;
}

export interface SearchOpts { ms: number; maxDepth: number; useDB: boolean; noise?: number; seed?: number }

const TT_BITS = 20, TT_SIZE = 1 << TT_BITS, TT_MASK = TT_SIZE - 1;
const ttKey = new Int32Array(TT_SIZE), ttVal = new Int16Array(TT_SIZE), ttDepth = new Int8Array(TT_SIZE), ttFlag = new Uint8Array(TT_SIZE), ttMove = new Int8Array(TT_SIZE);
const EXACT = 1, LOWER = 2, UPPER = 3, SOLVED = 4; // low bits: bound type; SOLVED: no horizon leaf below
const INF = 1000;

class Abort extends Error {}

export function search(b0: ArrayLike<number>, side: Side, opt: SearchOpts, progress?: (r: MangalaResult) => void): MangalaResult {
  const t0 = Date.now();
  let deadline = t0 + opt.ms;
  const D = opt.useDB ? endDB() : null;
  const dn = D ? D.n : -1;
  let nodes = 0, dbHits = 0, horizon = 0;
  ttKey.fill(0); ttFlag.fill(0);
  const stack = Array.from({ length: 128 }, () => new Uint8Array(14));

  const pitSum = (b: Uint8Array) => { let t = 0; for (let i = 0; i < 6; i++) t += b[i] + b[7 + i]; return t; };
  const hashes = (b: Uint8Array, s: Side): [number, number] => {
    let h1 = 0x811c9dc5 ^ s, h2 = 0x2545f491 + s;
    for (let i = 0; i < 14; i++) {
      if (i === 6 || i === 13) continue;
      h1 = Math.imul(h1 ^ b[i], 0x01000193);
      h2 = Math.imul(h2 + b[i] + 1, 0x9e3779b1) ^ (h2 >>> 15);
    }
    return [h1 >>> 0, h2 | 1];
  };

  // moves in a good order: hash move, then extra-turn pits (rightmost first), then the rest from the right
  const order = (b: Uint8Array, s: Side, hm: number, out: number[]) => {
    out.length = 0;
    const base = BASE(s);
    if (hm >= 0 && b[hm]) out.push(hm);
    for (let r = 5; r >= 0; r--) { const i = base + r, n = b[i]; if (n && i !== hm && (n === 1 ? r + 1 : r + n - 1) === 6) out.push(i); }
    for (let r = 5; r >= 0; r--) { const i = base + r, n = b[i]; if (n && i !== hm && (n === 1 ? r + 1 : r + n - 1) !== 6) out.push(i); }
    return out;
  };
  const moveBufs = Array.from({ length: 128 }, () => [] as number[]);

  function neg(b: Uint8Array, s: Side, depth: number, alpha: number, beta: number, ply: number): number {
    nodes++;
    if ((nodes & 2047) === 0 && Date.now() > deadline) throw new Abort();
    if (D && pitSum(b) <= dn) { dbHits++; return D.v[D.index(b, s)]; }
    if (depth <= 0 || ply >= 120) { horizon++; return 0; }
    const [h1, h2] = hashes(b, s);
    const slot = h1 & TT_MASK;
    let hm = -1;
    if (ttFlag[slot] && ttKey[slot] === h2) {
      hm = ttMove[slot];
      const fl = ttFlag[slot], solved = (fl & SOLVED) !== 0, kind = fl & 3, tv = ttVal[slot];
      if (solved || ttDepth[slot] >= depth) {
        if (kind === EXACT || (kind === LOWER && tv >= beta) || (kind === UPPER && tv <= alpha)) { if (!solved) horizon++; return tv; }
      }
    }
    const a0 = alpha, h0 = horizon;
    let best = -INF, bm = -1;
    const nb = stack[ply];
    for (const m of order(b, s, hm, moveBufs[ply])) {
      nb.set(b);
      const f = sow(nb, s, m);
      const g = s === 0 ? nb[6] - b[6] - (nb[13] - b[13]) : nb[13] - b[13] - (nb[6] - b[6]);
      let v: number;
      if (f & OVER) v = g;
      else if (f & EXTRA) v = g + neg(nb, s, depth - 1, alpha - g, beta - g, ply + 1);
      else v = g - neg(nb, (1 - s) as Side, depth - 1, g - beta, g - alpha, ply + 1);
      if (v > best) { best = v; bm = m; }
      if (v > alpha) alpha = v;
      if (alpha >= beta) break;
    }
    ttKey[slot] = h2; ttVal[slot] = best; ttDepth[slot] = Math.min(127, depth); ttMove[slot] = bm;
    ttFlag[slot] = (best <= a0 ? UPPER : best >= beta ? LOWER : EXACT) | (horizon === h0 ? SOLVED : 0);
    return best;
  }

  const root = new Uint8Array(14);
  for (let i = 0; i < 14; i++) root[i] = b0[i];
  const storeDiff = root[STORE(side)] - root[STORE((1 - side) as Side)];
  const moves: number[] = [];
  for (let i = BASE(side); i < BASE(side) + 6; i++) if (root[i]) moves.push(i);
  const inDB = !!D && pitSum(root) <= dn;
  let result: MangalaResult | null = null;
  let prevOrder = moves.slice();
  const rb = new Uint8Array(14);
  for (let depth = 1; depth <= opt.maxDepth; depth++) {
    const vals: MoveVal[] = [];
    horizon = 0;
    try {
      for (const m of prevOrder) {
        rb.set(root);
        const f = sow(rb, side, m);
        const g = side === 0 ? rb[6] - root[6] - (rb[13] - root[13]) : rb[13] - root[13] - (rb[6] - root[6]);
        let v: number;
        if (f & OVER) v = g;
        else if (f & EXTRA) v = g + neg(rb, side, depth - 1, -INF, INF, 1);
        else v = g - neg(rb, (1 - side) as Side, depth - 1, -INF, INF, 1);
        vals.push({ pit: m, v: v + storeDiff });
      }
    } catch (e) {
      if (!(e instanceof Abort)) throw e;
      if (result) break;
      // not even depth 1 finished: finish it without a clock
      deadline = Infinity; depth--;
      continue;
    }
    vals.sort((a, c) => c.v - a.v);
    prevOrder = vals.map((x) => x.pit);
    result = { best: vals[0].pit, values: vals, depth, nodes, ms: Date.now() - t0, dbHits, exact: horizon === 0, inDB, dbN: dn, dbSize: D?.size ?? 0, dbMs: D?.ms ?? 0 };
    progress?.(result);
    if (horizon === 0) break;
    if (Date.now() > deadline) break;
  }
  const r = result!;
  r.ms = Date.now() - t0; r.nodes = nodes; r.dbHits = dbHits;
  // Easy level: a little noise on the move values, so it does not always find the best move.
  if (opt.noise) {
    let x = (opt.seed ?? Date.now()) >>> 0;
    const rnd = () => { x = (Math.imul(x ^ (x >>> 15), 0x2c1b3c6d) + 0x6d2b79f5) >>> 0; return x / 4294967296; };
    let bp = r.best, bv = -INF;
    for (const mv of r.values) { const nv = mv.v + (rnd() * 2 - 1) * opt.noise; if (nv > bv) { bv = nv; bp = mv.pit; } }
    r.best = bp;
  }
  r.final = true;
  return r;
}
