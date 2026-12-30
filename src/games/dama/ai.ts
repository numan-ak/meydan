// Minimax with alpha-beta pruning and iterative deepening for Turkish draughts.
import { QUIET_DRAW, clone, moves, notation, play, type DMove, type DState } from "./engine";

/** Score from the side to move's point of view. */
export function evaluate(s: DState): number {
  let score = 0;
  const b = s.b;
  for (let i = 0; i < 64; i++) {
    const v = b[i];
    if (!v) continue;
    const r = i >> 3, c = i & 7;
    let val: number;
    if (Math.abs(v) === 2) val = 330;
    else {
      const adv = v > 0 ? 7 - r : r; // rows advanced
      val = 100 + adv * adv * 1.6 + (c === 0 || c === 7 ? 3 : 0);
    }
    score += v > 0 ? val : -val;
  }
  return Math.round(s.side === 1 ? score : -score);
}

/** True when the rules already call this position a draw (see result() in the engine). */
function drawn(s: DState, capturing: boolean): boolean {
  if (s.quiet >= QUIET_DRAW) return true;
  if (capturing) return false;
  let w = 0, bl = 0, king = false;
  for (const v of s.b) { if (v > 0) w++; else if (v < 0) bl++; if (v === 2 || v === -2) king = true; if (w > 1 || bl > 1) return false; }
  return w === 1 && bl === 1 && king;
}

export interface DamaResult { best: DMove | null; score: number; depth: number; nodes: number; ms: number; pv: string[]; root: { move: string; score: number }[]; /** share of nodes answered by the transposition table */ tt?: number }

// Zobrist keys (two 32-bit halves) for each square and piece value -2..2, plus the side to move.
const ZL = new Uint32Array(64 * 5 + 1), ZH = new Uint32Array(64 * 5 + 1);
{
  let x = 0x2545f491;
  const rnd = () => { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; return x >>> 0; };
  for (let i = 0; i < ZL.length; i++) { ZL[i] = rnd(); ZH[i] = rnd(); }
}
const ZSIDE = 64 * 5;
const zk = (sq: number, v: number) => sq * 5 + v + 2;
export function hash(s: DState): [number, number] {
  let lo = 0, hi = 0;
  for (let i = 0; i < 64; i++) if (s.b[i]) { lo ^= ZL[zk(i, s.b[i])]; hi ^= ZH[zk(i, s.b[i])]; }
  if (s.side === -1) { lo ^= ZL[ZSIDE]; hi ^= ZH[ZSIDE]; }
  return [lo >>> 0, hi >>> 0];
}
/** Hash of the position after m is played in s (s itself is not changed). */
export function hashAfter(lo: number, hi: number, s: DState, m: DMove): [number, number] {
  const from = m.path[0], to = m.path[m.path.length - 1], v = s.b[from];
  const flip = (k: number) => { lo ^= ZL[k]; hi ^= ZH[k]; };
  flip(zk(from, v));
  flip(zk(to, m.promote ? 2 * Math.sign(v) : v));
  for (const c of m.caps) flip(zk(c, s.b[c]));
  flip(ZSIDE);
  return [lo >>> 0, hi >>> 0];
}
const TT_BITS = 19, TT_MASK = (1 << TT_BITS) - 1;
const ttKey = new Uint32Array(1 << TT_BITS), ttScore = new Int32Array(1 << TT_BITS), ttMove = new Int32Array(1 << TT_BITS);
const ttDepth = new Int8Array(1 << TT_BITS), ttFlag = new Uint8Array(1 << TT_BITS); // 0 empty, 1 exact, 2 lower, 3 upper
const packMove = (m: DMove) => m.path[0] | (m.path[m.path.length - 1] << 6) | (m.caps.length << 12) | (m.path.length << 17);

export function search(start: DState, opts: { ms: number; maxDepth: number }, progress?: (r: DamaResult) => void): DamaResult {
  const t0 = performance.now();
  let nodes = 0, hits = 0, stop = false;
  const WIN = 100000;
  ttFlag.fill(0);
  const pvTable: DMove[][] = [];
  function negamax(s: DState, lo: number, hi: number, depth: number, alpha: number, beta: number, ply: number): number {
    nodes++;
    pvTable[ply] = [];
    if ((nodes & 1023) === 0 && performance.now() - t0 > opts.ms) stop = true;
    const ms = moves(s);
    if (!ms.length) return -WIN + ply;
    if (drawn(s, ms[0].caps.length > 0)) return 0;
    // Keep searching while captures are pending so the evaluation is quiet.
    if (depth <= 0 && (!ms[0].caps.length || ply > 30)) return evaluate(s);
    const slot = lo & TT_MASK;
    let first = -1;
    if (ttFlag[slot] && ttKey[slot] === hi) {
      first = ttMove[slot];
      if (ttDepth[slot] >= depth) {
        let v = ttScore[slot];
        if (v > WIN - 500) v -= ply; else if (v < -WIN + 500) v += ply;
        const f = ttFlag[slot];
        if (f === 1 || (f === 2 && v >= beta) || (f === 3 && v <= alpha)) { hits++; return f === 2 ? beta : f === 3 ? alpha : v; }
      }
    }
    const key = (m: DMove) => (packMove(m) === first ? 1000 : 0) + m.caps.length * 10 + Number(m.promote);
    ms.sort((a, b) => key(b) - key(a));
    const alpha0 = alpha;
    let best: DMove | null = null, n = 0;
    for (const m of ms) {
      const [clo, chi] = hashAfter(lo, hi, s, m);
      const c = clone(s);
      play(c, m);
      let v: number;
      // Principal variation search: later moves only need to prove they are no better.
      if (n === 0) v = -negamax(c, clo, chi, depth - 1, -beta, -alpha, ply + 1);
      else {
        v = -negamax(c, clo, chi, depth - 1, -alpha - 1, -alpha, ply + 1);
        if (!stop && v > alpha && v < beta) v = -negamax(c, clo, chi, depth - 1, -beta, -alpha, ply + 1);
      }
      n++;
      if (stop) return alpha;
      if (v >= beta) { store(slot, hi, depth, beta, 2, m, ply); return beta; }
      if (v > alpha) { alpha = v; best = m; pvTable[ply] = [m, ...(pvTable[ply + 1] ?? [])]; }
    }
    store(slot, hi, depth, alpha, alpha > alpha0 ? 1 : 3, best, ply);
    return alpha;
  }
  function store(slot: number, hi: number, depth: number, v: number, flag: number, m: DMove | null, ply: number) {
    if (depth < 0) depth = 0;
    if (ttFlag[slot] && ttDepth[slot] > depth && ttKey[slot] !== hi) return;
    if (v > WIN - 500) v += ply; else if (v < -WIN + 500) v -= ply;
    ttKey[slot] = hi; ttScore[slot] = v; ttDepth[slot] = depth; ttFlag[slot] = flag; ttMove[slot] = m ? packMove(m) : -1;
  }
  const root = moves(start);
  const [rlo, rhi] = hash(start);
  let res: DamaResult = { best: root[0] ?? null, score: 0, depth: 0, nodes: 0, ms: 0, pv: [], root: [] };
  if (root.length <= 1) return { ...res, depth: 1, pv: root.map(notation), root: root.map((m) => ({ move: notation(m), score: 0 })) };
  let order = root.slice();
  for (let depth = 1; depth <= opts.maxDepth; depth++) {
    const scored: { m: DMove; v: number; line: DMove[]; exact: boolean }[] = [];
    let alpha = -WIN - 1;
    for (const m of order) {
      const n = clone(start);
      const [clo, chi] = hashAfter(rlo, rhi, start, m);
      play(n, m);
      // Full window for the first few moves (real scores for the console), then a null window and a re-search.
      const full = scored.length < 4;
      let v = full ? -negamax(n, clo, chi, depth - 1, -WIN - 1, WIN + 1, 1) : -negamax(n, clo, chi, depth - 1, -alpha - 1, -alpha, 1);
      let exact = full;
      if (!full && !stop && v > alpha) { v = -negamax(n, clo, chi, depth - 1, -WIN - 1, WIN + 1, 1); exact = true; }
      if (stop) break;
      scored.push({ m, v, line: [m, ...(pvTable[1] ?? [])], exact });
      if (v > alpha) alpha = v;
    }
    // An iteration cut short by the clock is dropped (its few scores would hide the full list from the last depth).
    if (stop && (res.depth > 0 || !scored.length)) break;
    // A move that only failed the null window has an upper bound, not a score: rank it after the scored ones.
    scored.sort((a, b) => Number(b.exact) - Number(a.exact) || b.v - a.v);
    order = [...scored.map((x) => x.m), ...order.filter((m) => !scored.some((x) => x.m === m))];
    res = { best: scored[0].m, score: scored[0].v, depth, nodes, ms: Math.round(performance.now() - t0), pv: scored[0].line.map(notation), root: scored.filter((x) => x.exact).slice(0, 5).map((x) => ({ move: notation(x.m), score: x.v })), tt: hits / nodes };
    progress?.(res);
    if (stop || Math.abs(res.score) > WIN - 100) break;
  }
  res.nodes = nodes;
  res.ms = Math.round(performance.now() - t0);
  res.tt = nodes ? hits / nodes : 0;
  return res;
}
