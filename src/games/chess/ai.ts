// Alpha-beta search with iterative deepening, principal variation search, a transposition table
// (Zobrist hashing), null-move pruning, late-move reductions, quiescence search, MVV-LVA move
// ordering, killer moves and piece-square tables. Repetitions and the fifty-move rule count as draws.
import { B, K, N, P, Q, R, WHITE, fromFen, inCheck, legal, make, pseudo, sqName, unmake, type Move, type Position, type Undo } from "./engine";

const VAL = [0, 100, 320, 330, 500, 900, 0];
// Piece-square tables from white's point of view, a8..h1 (index = rank*8 + file).
const PST: number[][] = [
  [],
  [0, 0, 0, 0, 0, 0, 0, 0, 50, 50, 50, 50, 50, 50, 50, 50, 10, 10, 20, 30, 30, 20, 10, 10, 5, 5, 10, 25, 25, 10, 5, 5, 0, 0, 0, 20, 20, 0, 0, 0, 5, -5, -10, 0, 0, -10, -5, 5, 5, 10, 10, -20, -20, 10, 10, 5, 0, 0, 0, 0, 0, 0, 0, 0],
  [-50, -40, -30, -30, -30, -30, -40, -50, -40, -20, 0, 0, 0, 0, -20, -40, -30, 0, 10, 15, 15, 10, 0, -30, -30, 5, 15, 20, 20, 15, 5, -30, -30, 0, 15, 20, 20, 15, 0, -30, -30, 5, 10, 15, 15, 10, 5, -30, -40, -20, 0, 5, 5, 0, -20, -40, -50, -40, -30, -30, -30, -30, -40, -50],
  [-20, -10, -10, -10, -10, -10, -10, -20, -10, 0, 0, 0, 0, 0, 0, -10, -10, 0, 5, 10, 10, 5, 0, -10, -10, 5, 5, 10, 10, 5, 5, -10, -10, 0, 10, 10, 10, 10, 0, -10, -10, 10, 10, 10, 10, 10, 10, -10, -10, 5, 0, 0, 0, 0, 5, -10, -20, -10, -10, -10, -10, -10, -10, -20],
  [0, 0, 0, 0, 0, 0, 0, 0, 5, 10, 10, 10, 10, 10, 10, 5, -5, 0, 0, 0, 0, 0, 0, -5, -5, 0, 0, 0, 0, 0, 0, -5, -5, 0, 0, 0, 0, 0, 0, -5, -5, 0, 0, 0, 0, 0, 0, -5, -5, 0, 0, 0, 0, 0, 0, -5, 0, 0, 0, 5, 5, 0, 0, 0],
  [-20, -10, -10, -5, -5, -10, -10, -20, -10, 0, 0, 0, 0, 0, 0, -10, -10, 0, 5, 5, 5, 5, 0, -10, -5, 0, 5, 5, 5, 5, 0, -5, 0, 0, 5, 5, 5, 5, 0, -5, -10, 5, 5, 5, 5, 5, 0, -10, -10, 0, 5, 0, 0, 0, 0, -10, -20, -10, -10, -5, -5, -10, -10, -20],
  [-30, -40, -40, -50, -50, -40, -40, -30, -30, -40, -40, -50, -50, -40, -40, -30, -30, -40, -40, -50, -50, -40, -40, -30, -30, -40, -40, -50, -50, -40, -40, -30, -20, -30, -30, -40, -40, -30, -30, -20, -10, -20, -20, -20, -20, -20, -20, -10, 20, 20, 0, 0, 0, 0, 20, 20, 20, 30, 10, 0, 0, 10, 30, 20],
];
const KING_END = [-50, -40, -30, -20, -20, -30, -40, -50, -30, -20, -10, 0, 0, -10, -20, -30, -30, -10, 20, 30, 30, 20, -10, -30, -30, -10, 30, 40, 40, 30, -10, -30, -30, -10, 30, 40, 40, 30, -10, -30, -30, -10, 20, 30, 30, 20, -10, -30, -30, -30, 0, 0, 0, 0, -30, -30, -50, -30, -30, -30, -30, -30, -30, -50];

/** Static evaluation in centipawns from the side to move's point of view. */
export function evaluate(p: Position): number {
  let score = 0, material = 0;
  const b = p.board;
  for (let s = 0; s < 128; s++) {
    if (s & 0x88) { s += 7; continue; }
    const v = b[s];
    if (v && Math.abs(v) !== K && Math.abs(v) !== P) material += VAL[Math.abs(v)];
  }
  const endgame = material <= 2600;
  for (let s = 0; s < 128; s++) {
    if (s & 0x88) { s += 7; continue; }
    const v = b[s];
    if (!v) continue;
    const t = Math.abs(v);
    const idx = v > 0 ? (s >> 4) * 8 + (s & 7) : (7 - (s >> 4)) * 8 + (s & 7);
    const pst = t === K && endgame ? KING_END[idx] : PST[t][idx];
    score += (v > 0 ? 1 : -1) * (VAL[t] + pst);
  }
  return p.side === WHITE ? score : -score;
}

const MATE = 100000;
export interface SearchInfo { depth: number; score: number; pv: string[]; nodes: number; ms: number; root: { move: string; score: number }[]; /** share of nodes answered by the transposition table, 0..1 */ tt?: number }
export interface SearchResult extends SearchInfo { best: Move | null }
export interface SearchOpts {
  ms: number;
  maxDepth: number;
  /** FENs of earlier positions in the game (oldest first); a return to one of them is scored as a draw. */
  hist?: string[];
  /** Easy play: pick at random among root moves scoring within this many centipawns of the best. */
  noise?: number;
}

// Zobrist keys: two 32-bit halves per (square, piece), plus side, castling rights and en-passant file.
const ZL = new Uint32Array(128 * 13 + 16 + 8 + 1), ZH = new Uint32Array(ZL.length);
{
  let x = 0x9e3779b9 | 0;
  const rnd = () => { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; return x >>> 0; };
  for (let i = 0; i < ZL.length; i++) { ZL[i] = rnd(); ZH[i] = rnd(); }
}
const Z_CASTLE = 128 * 13, Z_EP = Z_CASTLE + 16, Z_SIDE = Z_EP + 8;
/** 64-bit position hash as [low, high]. */
export function hash(p: Position): [number, number] {
  let lo = 0, hi = 0;
  const b = p.board;
  for (let s = 0; s < 128; s++) {
    if (s & 0x88) { s += 7; continue; }
    const v = b[s];
    if (v) { const k = s * 13 + v + 6; lo ^= ZL[k]; hi ^= ZH[k]; }
  }
  lo ^= ZL[Z_CASTLE + p.castle]; hi ^= ZH[Z_CASTLE + p.castle];
  if (p.ep >= 0) { lo ^= ZL[Z_EP + (p.ep & 7)]; hi ^= ZH[Z_EP + (p.ep & 7)]; }
  if (p.side !== WHITE) { lo ^= ZL[Z_SIDE]; hi ^= ZH[Z_SIDE]; }
  return [lo >>> 0, hi >>> 0];
}

const zk = (s: number, v: number) => s * 13 + v + 6;
/** Hash after playing m, given the castling rights and en-passant square before and after it. */
export function hashAfter(lo: number, hi: number, m: Move, castleBefore: number, epBefore: number, castleAfter: number): [number, number] {
  const flip = (k: number) => { lo ^= ZL[k]; hi ^= ZH[k]; };
  flip(zk(m.from, m.piece));
  flip(zk(m.to, m.promo || m.piece));
  if (m.flags & 1) flip(zk(m.to + (m.piece > 0 ? 16 : -16), -m.piece));
  else if (m.captured) flip(zk(m.to, m.captured));
  if (m.flags & 2) {
    const rook = m.piece > 0 ? R : -R;
    const [a, b] = m.to > m.from ? [m.from + 3, m.from + 1] : [m.from - 4, m.from - 1];
    flip(zk(a, rook)); flip(zk(b, rook));
  }
  if (castleAfter !== castleBefore) { flip(Z_CASTLE + castleBefore); flip(Z_CASTLE + castleAfter); }
  if (epBefore >= 0) flip(Z_EP + (epBefore & 7));
  if (m.flags & 4) flip(Z_EP + (m.from & 7));
  flip(Z_SIDE);
  return [lo >>> 0, hi >>> 0];
}

// Transposition table, allocated once per worker.
const TT_BITS = 20, TT_MASK = (1 << TT_BITS) - 1;
const ttKey = new Uint32Array(1 << TT_BITS), ttScore = new Int32Array(1 << TT_BITS), ttMove = new Int32Array(1 << TT_BITS);
const ttDepth = new Int8Array(1 << TT_BITS), ttFlag = new Uint8Array(1 << TT_BITS); // flag 0 empty, 1 exact, 2 lower, 3 upper
const packMove = (m: Move) => m.from | (m.to << 8) | (Math.abs(m.promo) << 16);

export function search(p: Position, opts: SearchOpts, progress?: (i: SearchInfo) => void): SearchResult {
  const t0 = performance.now();
  let nodes = 0, ttHits = 0, stop = false;
  ttFlag.fill(0);
  const killers: Move[][] = [];
  const same = (a: Move | undefined, b: Move) => !!a && a.from === b.from && a.to === b.to && a.promo === b.promo;
  const order = (ms: Move[], ply: number, first?: Move | number) => {
    const sc = (m: Move) =>
      (first !== undefined && (typeof first === "number" ? packMove(m) === first : same(first, m)) ? 1e6 : 0) +
      (m.captured ? 10 * VAL[Math.abs(m.captured)] - VAL[Math.abs(m.piece)] + 1000 : 0) +
      (m.promo ? 800 + VAL[Math.abs(m.promo)] : 0) +
      (killers[ply]?.some((k) => same(k, m)) ? 500 : 0);
    return ms.sort((a, b) => sc(b) - sc(a));
  };
  const timeUp = () => (nodes & 1023) === 0 && performance.now() - t0 > opts.ms;

  // Hashes of the game so far (only positions since the last pawn move or capture can repeat) and of the search path.
  const past = (opts.hist ?? []).slice(-Math.max(0, p.half)).map((f) => hash(fromFen(f)));
  const pathLo: number[] = [], pathHi: number[] = [];
  const repeated = (lo: number, hi: number, half: number) => {
    // Walk back through positions with the same side to move, no further than the last irreversible move.
    // pathLo ends with the current position, so the same side last moved from index length - 3.
    for (let i = pathLo.length - 3, k = 2; i >= 0 && k <= half; i -= 2, k += 2) if (pathLo[i] === lo && pathHi[i] === hi) return true;
    for (const [l, h] of past) if (l === lo && h === hi) return true;
    return false;
  };
  const nonPawn = (side: number) => {
    for (let s = 0; s < 128; s++) {
      if (s & 0x88) { s += 7; continue; }
      const v = p.board[s] * side;
      if (v > P && v < K) return true;
    }
    return false;
  };

  function quiesce(alpha: number, beta: number, ply: number): number {
    nodes++;
    if (timeUp()) stop = true;
    const stand = evaluate(p);
    if (stand >= beta) return beta;
    if (stand > alpha) alpha = stand;
    if (ply > 40) return alpha;
    for (const m of order(pseudo(p, true), ply)) {
      const us = p.side;
      const u = make(p, m);
      if (inCheck(p, us)) { unmake(p, m, u); continue; }
      const s = -quiesce(-beta, -alpha, ply + 1);
      unmake(p, m, u);
      if (stop) return alpha;
      if (s >= beta) return beta;
      if (s > alpha) alpha = s;
    }
    return alpha;
  }

  // The current position's hash, kept up to date as moves are made and unmade.
  let curLo = 0, curHi = 0;
  const makeH = (m: Move) => {
    const lo = curLo, hi = curHi;
    const u = make(p, m);
    [curLo, curHi] = hashAfter(lo, hi, m, u.castle, u.ep, p.castle);
    return { u, lo, hi };
  };
  const unmakeH = (m: Move, x: { u: ReturnType<typeof make>; lo: number; hi: number }) => { unmake(p, m, x.u); curLo = x.lo; curHi = x.hi; };

  const pvTable: Move[][] = [];
  function negamax(depth: number, alpha: number, beta: number, ply: number, allowNull: boolean): number {
    pvTable[ply] = [];
    const lo = curLo, hi = curHi;
    pathLo.length = pathHi.length = ply;
    pathLo.push(lo); pathHi.push(hi);
    if (p.half >= 100 || repeated(lo, hi, p.half)) return 0;
    if (depth <= 0) return quiesce(alpha, beta, ply);
    nodes++;
    if (timeUp()) stop = true;

    const slot = lo & TT_MASK;
    let ttBest = -1;
    if (ttFlag[slot] && ttKey[slot] === hi) {
      ttBest = ttMove[slot];
      if (ttDepth[slot] >= depth) {
        let v = ttScore[slot];
        if (v > MATE - 500) v -= ply; else if (v < -MATE + 500) v += ply;
        const f = ttFlag[slot];
        if (f === 1 || (f === 2 && v >= beta) || (f === 3 && v <= alpha)) { ttHits++; return f === 2 ? beta : f === 3 ? alpha : v; }
      }
    }

    const check = inCheck(p);
    // Null move: if passing still keeps the score above beta, this line is too good to be allowed.
    if (allowNull && !check && depth >= 3 && beta < MATE - 500 && nonPawn(p.side) && evaluate(p) >= beta) {
      const ep = p.ep;
      if (ep >= 0) { curLo = (curLo ^ ZL[Z_EP + (ep & 7)]) >>> 0; curHi = (curHi ^ ZH[Z_EP + (ep & 7)]) >>> 0; }
      curLo = (curLo ^ ZL[Z_SIDE]) >>> 0; curHi = (curHi ^ ZH[Z_SIDE]) >>> 0;
      p.side = -p.side; p.ep = -1;
      const s = -negamax(depth - 3, -beta, -beta + 1, ply + 1, false);
      p.side = -p.side; p.ep = ep;
      curLo = lo; curHi = hi;
      if (stop) return alpha;
      if (s >= beta) return beta;
    }

    const alpha0 = alpha;
    let any = false, n = 0, best: Move | null = null;
    for (const m of order(pseudo(p), ply, ttBest >= 0 ? ttBest : undefined)) {
      const us = p.side;
      const u = makeH(m);
      if (inCheck(p, us)) { unmakeH(m, u); continue; }
      any = true;
      const ext = check && ply < 16 ? 1 : 0;
      let s: number;
      if (n === 0) s = -negamax(depth - 1 + ext, -beta, -alpha, ply + 1, true);
      else {
        // Late quiet moves are searched one ply shallower first; anything promising gets a full search.
        const quiet = !m.captured && !m.promo && !ext;
        const red = quiet && n >= 3 && depth >= 3 && !inCheck(p) ? (n >= 8 && depth >= 5 ? 2 : 1) : 0;
        s = -negamax(depth - 1 + ext - red, -alpha - 1, -alpha, ply + 1, true);
        if (!stop && s > alpha && (red || s < beta)) s = -negamax(depth - 1 + ext, -beta, -alpha, ply + 1, true);
      }
      unmakeH(m, u);
      n++;
      if (stop) return alpha;
      if (s >= beta) {
        if (!m.captured) killers[ply] = [m, ...(killers[ply] ?? []).filter((k) => !same(k, m))].slice(0, 2);
        store(slot, hi, depth, beta, 2, m, ply);
        return beta;
      }
      if (s > alpha) { alpha = s; best = m; pvTable[ply] = [m, ...(pvTable[ply + 1] ?? [])]; }
    }
    if (!any) return check ? -MATE + ply : 0;
    store(slot, hi, depth, alpha, alpha > alpha0 ? 1 : 3, best, ply);
    return alpha;
  }
  function store(slot: number, hi: number, depth: number, v: number, flag: number, m: Move | null, ply: number) {
    if (ttFlag[slot] && ttDepth[slot] > depth && ttKey[slot] !== hi) return;
    if (v > MATE - 500) v += ply; else if (v < -MATE + 500) v -= ply;
    ttKey[slot] = hi; ttScore[slot] = v; ttDepth[slot] = depth; ttFlag[slot] = flag;
    ttMove[slot] = m ? packMove(m) : -1;
  }

  /** Lengthens a PV cut short by a table hit, following stored best moves. */
  function extendPv(line: Move[], depth: number) {
    const done: { m: Move; u: Undo }[] = [];
    for (const m of line) done.push({ m, u: make(p, m) });
    while (line.length < depth) {
      const [lo, hi] = hash(p), slot = lo & TT_MASK;
      if (!ttFlag[slot] || ttKey[slot] !== hi || ttMove[slot] < 0) break;
      const m = legal(p).find((x) => packMove(x) === ttMove[slot]);
      if (!m) break;
      line.push(m);
      done.push({ m, u: make(p, m) });
    }
    for (let i = done.length - 1; i >= 0; i--) unmake(p, done[i].m, done[i].u);
  }

  let prevPv: Move[] = [];
  let result: SearchResult = { best: null, depth: 0, score: 0, pv: [], nodes: 0, ms: 0, root: [] };
  const rootMoves = legal(p);
  if (!rootMoves.length) return result;
  if (rootMoves.length === 1) return { ...result, best: rootMoves[0], depth: 1, pv: [name(rootMoves[0])], root: [{ move: name(rootMoves[0]), score: 0 }] };
  const [rlo, rhi] = hash(p);
  let ranked = order(rootMoves.slice(), 0);
  let pool: { m: Move; s: number }[] = [];

  for (let depth = 1; depth <= opts.maxDepth; depth++) {
    // Search root moves one by one so every candidate gets a score for the console.
    const scored: { m: Move; s: number; exact: boolean }[] = [];
    let alpha = -MATE - 1;
    for (const m of ranked) {
      pathLo.length = pathHi.length = 0;
      pathLo.push(rlo); pathHi.push(rhi);
      curLo = rlo; curHi = rhi;
      const u = makeH(m);
      // Full window for the first few moves (to show real scores), then a null window with a re-search.
      const full = scored.length < 5;
      let s = full ? -negamax(depth - 1, -MATE - 1, MATE + 1, 1, true) : -negamax(depth - 1, -alpha - 1, -alpha, 1, true);
      let exact = full;
      if (!full && !stop && s > alpha) { s = -negamax(depth - 1, -MATE - 1, MATE + 1, 1, true); exact = true; }
      const line = [m, ...(pvTable[1] ?? [])];
      unmakeH(m, u);
      if (stop) break;
      scored.push({ m, s, exact });
      if (s > alpha) { alpha = s; prevPv = line; }
    }
    // An iteration cut short by the clock is dropped (its few scores would hide the full list from the last depth).
    if (stop && (result.depth > 0 || scored.length === 0)) break;
    // Moves that only failed a null window have an upper bound, not a score: rank them after the scored ones.
    scored.sort((a, b) => Number(b.exact) - Number(a.exact) || b.s - a.s);
    ranked = [...scored.map((x) => x.m), ...ranked.filter((m) => !scored.some((x) => x.m === m))];
    const exactOnes = scored.filter((x) => x.exact);
    if (exactOnes.length >= Math.min(5, rootMoves.length)) pool = exactOnes.slice(0, 5);
    extendPv(prevPv, depth);
    result = {
      best: scored[0].m,
      depth,
      score: scored[0].s,
      pv: prevPv.map(name),
      nodes,
      ms: Math.round(performance.now() - t0),
      root: exactOnes.slice(0, 5).map((x) => ({ move: name(x.m), score: x.s })),
      tt: nodes ? ttHits / nodes : 0,
    };
    progress?.(result);
    if (stop || Math.abs(result.score) > MATE - 100) break;
  }
  if (opts.noise && pool.length && Math.abs(pool[0].s) < MATE - 500) {
    const near = pool.filter((x) => x.s >= pool[0].s - opts.noise!);
    const pick = near[Math.floor(Math.random() * near.length)];
    if (pick.m !== result.best) { result.best = pick.m; result.pv = [name(pick.m)]; }
  }
  result.nodes = nodes;
  result.ms = Math.round(performance.now() - t0);
  result.tt = nodes ? ttHits / nodes : 0;
  return result;
}

const name = (m: Move): string => sqName(m.from) + sqName(m.to) + (m.promo ? "nbrq"[[N, B, R, Q].indexOf(Math.abs(m.promo))] : "");
export const isMate = (score: number): boolean => Math.abs(score) > MATE - 200;
export const mateIn = (score: number): number => Math.ceil((MATE - Math.abs(score)) / 2);
