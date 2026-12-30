// Minesweeper with a probability solver. The solver only looks at what a
// player can see (revealed numbers), splits the unknown border into independent
// groups, enumerates every consistent mine layout and weights them by how
// many ways the remaining mines fit elsewhere.

export interface MState { w: number; h: number; mines: number; mine: Uint8Array; open: Uint8Array; flag: Uint8Array; n: Uint8Array; started: boolean; lost: boolean; won: boolean }

export function create(w = 16, h = 16, mines = 40): MState {
  const z = () => new Uint8Array(w * h);
  return { w, h, mines, mine: z(), open: z(), flag: z(), n: z(), started: false, lost: false, won: false };
}
export function neighbors(s: { w: number; h: number }, i: number): number[] {
  const x = i % s.w, y = Math.floor(i / s.w), out: number[] = [];
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
    if (!dx && !dy) continue;
    const nx = x + dx, ny = y + dy;
    if (nx >= 0 && ny >= 0 && nx < s.w && ny < s.h) out.push(ny * s.w + nx);
  }
  return out;
}
/** Mines are placed after the first click so the first click is always safe (and opens an area). */
export function place(s: MState, first: number, rand = Math.random): void {
  const banned = new Set([first, ...neighbors(s, first)]);
  let left = s.mines;
  while (left) {
    const i = Math.floor(rand() * s.w * s.h);
    if (banned.has(i) || s.mine[i]) continue;
    s.mine[i] = 1;
    left--;
  }
  for (let i = 0; i < s.mine.length; i++) s.n[i] = neighbors(s, i).filter((j) => s.mine[j]).length;
  s.started = true;
}
/** A small seeded random generator (mulberry32). */
export function rng(seed: number): () => number {
  let a = seed >>> 0 || 1;
  return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
/** The cell every race starts from: the middle of the board. */
export const startCell = (w: number, h: number): number => Math.floor(h / 2) * w + Math.floor(w / 2);
/**
 * A board that is the same for everyone with the same seed (races): the mines are placed from the seed around a
 * fixed safe start in the middle, and that start is already opened, so nobody gets a luckier first click.
 */
export function seeded(w: number, h: number, mines: number, seed: number): MState {
  const s = create(w, h, mines);
  const first = startCell(w, h);
  place(s, first, rng(seed));
  reveal(s, first);
  return s;
}

/** Reveals a cell (flood-filling zeros). Returns the cells opened. */
export function reveal(s: MState, i: number): number[] {
  if (s.open[i] || s.flag[i] || s.lost || s.won) return [];
  if (!s.started) place(s, i);
  if (s.mine[i]) { s.open[i] = 1; s.lost = true; return [i]; }
  const opened: number[] = [];
  const stack = [i];
  while (stack.length) {
    const c = stack.pop()!;
    if (s.open[c] || s.flag[c]) continue;
    s.open[c] = 1;
    opened.push(c);
    if (s.n[c] === 0) for (const j of neighbors(s, c)) if (!s.open[j] && !s.mine[j]) stack.push(j);
  }
  const closed = s.open.reduce((a, v) => a + (v ? 0 : 1), 0);
  if (closed === s.mines) s.won = true;
  return opened;
}

/**
 * Chording: on an opened number whose flags already match it, opens every other closed neighbour at once.
 * A wrong flag makes this lose, exactly as in the classic game. Returns the cells opened.
 */
export function chord(s: MState, i: number): number[] {
  if (!s.open[i] || s.mine[i] || !s.n[i] || s.lost || s.won) return [];
  const nb = neighbors(s, i);
  if (nb.filter((j) => s.flag[j]).length !== s.n[i]) return [];
  const out: number[] = [];
  for (const j of nb) if (!s.open[j] && !s.flag[j]) { out.push(...reveal(s, j)); if (s.lost) { if (!out.includes(j)) out.push(j); break; } }
  return out;
}

const comb = (() => {
  const memo = new Map<string, number>();
  return (n: number, k: number): number => {
    if (k < 0 || k > n) return 0;
    k = Math.min(k, n - k);
    const key = n + "," + k;
    if (memo.has(key)) return memo.get(key)!;
    let r = 1;
    for (let i = 1; i <= k; i++) r = (r * (n - k + i)) / i;
    memo.set(key, r);
    return r;
  };
})();

/** Why a closed cell is certain: the rule and the opened numbers it reads. */
export interface Why {
  cell: number;
  mine: boolean;
  /** clear: a number already has all its mines; full: a number has exactly as many closed cells as missing mines;
   *  subset: one number's cells sit inside another's; overlap: two numbers share cells and the shared part is forced;
   *  count: only the full layout count (often with the mine total) shows it. */
  rule: "clear" | "full" | "subset" | "overlap" | "count";
  from: number[];
  /** subset/overlap: mines the first and second number still miss (after the mines already settled around them),
   *  and how many closed cells the first has outside the second. */
  needs?: [number, number, number];
}

export interface Solve {
  prob: Float64Array; safe: number[]; mines: number[]; exact: boolean; components: number; layouts: number;
  /** Reason for every certain cell (safe and mines). */
  why: Map<number, Why>;
  /** Closed cells next to an opened number. */
  frontier: Set<number>;
  /** Mine probability of a closed cell that touches no number. */
  interior: number;
}

interface Con { at: number; cells: number[]; need: number }

/** Constraints from every opened number that touches closed cells. */
function constraints(s: MState): Con[] {
  const cons: Con[] = [];
  for (let i = 0; i < s.w * s.h; i++) {
    if (!s.open[i] || s.mine[i]) continue;
    const cells = neighbors(s, i).filter((j) => !s.open[j]);
    if (cells.length) cons.push({ at: i, cells, need: s.n[i] });
  }
  return cons;
}

/**
 * The rules a person uses, repeated until nothing changes: a satisfied number clears its other cells, a number
 * with exactly as many closed cells as missing mines fills them, and the subset rule between two numbers.
 * Every conclusion is sound, so it is also the fallback when the full count would take too long.
 */
export function deduce(s: MState, cons = constraints(s)): Map<number, Why> {
  const known = new Map<number, Why>();
  const byCell = new Map<number, number[]>();
  cons.forEach((c, k) => c.cells.forEach((x) => byCell.set(x, [...(byCell.get(x) ?? []), k])));
  const rest = (c: Con) => {
    const u: number[] = [];
    let r = c.need;
    for (const x of c.cells) { const k = known.get(x); if (!k) u.push(x); else if (k.mine) r--; }
    return { u, r };
  };
  const mark = (cells: number[], mine: boolean, rule: Why["rule"], from: number[], needs?: [number, number, number]) => {
    let any = false;
    for (const x of cells) if (!known.has(x)) { known.set(x, { cell: x, mine, rule, from, ...(needs ? { needs } : {}) }); any = true; }
    return any;
  };
  for (let guard = 0; guard < 500; guard++) {
    let progress = false;
    for (const c of cons) {
      const { u, r } = rest(c);
      if (!u.length) continue;
      if (r === 0) progress = mark(u, false, "clear", [c.at]) || progress;
      else if (r === u.length) progress = mark(u, true, "full", [c.at]) || progress;
    }
    if (progress) continue;
    // Two numbers that share cells. If A still needs more mines than it has cells outside B, the rest sit in the
    // shared cells; when that already fills B, B's other cells are safe and A's outside cells are all mines.
    // (When A's cells all lie inside B this is the classic subset rule.)
    outer: for (let a = 0; a < cons.length; a++) {
      const A = rest(cons[a]);
      if (!A.u.length) continue;
      const seen = new Set<number>();
      for (const x of A.u) for (const b of byCell.get(x) ?? []) {
        if (b === a || seen.has(b)) continue;
        seen.add(b);
        const B = rest(cons[b]);
        const onlyA = A.u.filter((y) => !B.u.includes(y)), onlyB = B.u.filter((y) => !A.u.includes(y));
        if (A.r - onlyA.length !== B.r || (!onlyA.length && !onlyB.length)) continue;
        const rule = onlyA.length ? "overlap" : "subset";
        const from = [cons[a].at, cons[b].at], needs: [number, number, number] = [A.r, B.r, onlyA.length];
        progress = mark(onlyA, true, rule, from, needs) || progress;
        progress = mark(onlyB, false, rule, from, needs) || progress;
        if (progress) break outer;
      }
    }
    if (!progress) break;
  }
  return known;
}

/** Probability that each closed cell holds a mine, from the visible board only. */
export function solve(s: MState, budget = 300000): Solve {
  const N = s.w * s.h;
  const prob = new Float64Array(N).fill(-1);
  const why = new Map<number, Why>();
  const frontier = new Set<number>();
  if (!s.started) { prob.fill(s.mines / N); return { prob, safe: [], mines: [], exact: true, components: 0, layouts: 0, why, frontier, interior: s.mines / N }; }
  const cons = constraints(s);
  cons.forEach((c) => c.cells.forEach((x) => frontier.add(x)));
  // Simple rules first: they settle most cells and split the rest of the border into small groups.
  const known = deduce(s, cons);
  known.forEach((w, c) => why.set(c, w));
  let knownMines = 0;
  known.forEach((w) => { if (w.mine) knownMines++; });
  const res: Con[] = [];
  for (const c of cons) {
    const cells = c.cells.filter((x) => !known.has(x));
    if (cells.length) res.push({ at: c.at, cells, need: c.need - c.cells.filter((x) => known.get(x)?.mine).length });
  }
  const open = new Set<number>();
  res.forEach((c) => c.cells.forEach((x) => open.add(x)));

  // Group the undecided border cells that share constraints.
  const parent = new Map<number, number>();
  const find = (x: number): number => { while (parent.get(x) !== x) { parent.set(x, parent.get(parent.get(x)!)!); x = parent.get(x)!; } return x; };
  open.forEach((c) => parent.set(c, c));
  for (const c of res) for (let k = 1; k < c.cells.length; k++) parent.set(find(c.cells[k]), find(c.cells[0]));
  const groups = new Map<number, number[]>();
  open.forEach((c) => { const r = find(c); groups.set(r, [...(groups.get(r) ?? []), c]); });

  const closedCount = s.open.reduce((a, v) => a + (v ? 0 : 1), 0);
  const unconstrained = closedCount - frontier.size;
  const M = s.mines - knownMines;
  let exact = true, layouts = 0;
  const comps: { cells: number[]; ways: number[]; per: Map<number, number[]>; exact: boolean }[] = [];
  for (const cells of groups.values()) {
    const myCons = res.filter((c) => open.has(c.cells[0]) && find(c.cells[0]) === find(cells[0]));
    // Visit cells in breadth-first order along shared constraints, so constraints close (and prune) early.
    const cellCons = new Map<number, number[]>(cells.map((c) => [c, []]));
    myCons.forEach((c, k) => c.cells.forEach((x) => cellCons.get(x)!.push(k)));
    const order: number[] = [], seen = new Set<number>([cells[0]]);
    for (let q = [cells[0]]; q.length;) {
      const x = q.shift()!;
      order.push(x);
      for (const k of cellCons.get(x)!) for (const y of myCons[k].cells) if (!seen.has(y)) { seen.add(y); q.push(y); }
    }
    const mines = new Int16Array(myCons.length), free = new Int16Array(myCons.map((c) => c.cells.length));
    const set = new Uint8Array(order.length);
    const ways: number[] = [];
    const per = new Map<number, number[]>(cells.map((c) => [c, []]));
    let left = budget, compExact = true;
    const rec = (k: number, m: number) => {
      if (--left < 0) { compExact = false; return; }
      if (k === order.length) {
        ways[m] = (ways[m] ?? 0) + 1;
        layouts++;
        for (let t = 0; t < order.length; t++) if (set[t]) { const a = per.get(order[t])!; a[m] = (a[m] ?? 0) + 1; }
        return;
      }
      const ks = cellCons.get(order[k])!;
      for (const v of [0, 1]) {
        if (v && m + 1 > M) break;
        let ok = true;
        for (const c of ks) {
          free[c]--; mines[c] += v;
          if (mines[c] > myCons[c].need || mines[c] + free[c] < myCons[c].need) ok = false;
        }
        set[k] = v;
        if (ok) rec(k + 1, m + v);
        for (const c of ks) { free[c]++; mines[c] -= v; }
        if (left < 0) break;
      }
      set[k] = 0;
    };
    rec(0, 0);
    if (!compExact) exact = false;
    comps.push({ cells, ways, per, exact: compExact });
  }
  // Combine groups: distribution of total border mines, then weight by C(unconstrained, rest).
  const conv = (a: number[], b: number[]) => { const r: number[] = []; a.forEach((x, i) => { if (x) b.forEach((y, j) => { if (y) r[i + j] = (r[i + j] ?? 0) + x * y; }); }); return r; };
  const all = comps.reduce((acc, c) => conv(acc, c.ways), [1] as number[]);
  let total = 0, uncMines = 0;
  all.forEach((w, t) => { if (!w) return; const c = comb(unconstrained, M - t) * w; total += c; uncMines += c * (M - t); });
  for (let ci = 0; ci < comps.length; ci++) {
    const others = comps.reduce((acc, c, j) => (j === ci ? acc : conv(acc, c.ways)), [1] as number[]);
    for (const cell of comps[ci].cells) {
      let num = 0;
      comps[ci].per.get(cell)!.forEach((cnt, k) => { if (!cnt) return; others.forEach((w, t) => { if (w) num += cnt * w * comb(unconstrained, M - k - t); }); });
      let p = total ? num / total : 0.5;
      // A cut-short count is only an estimate: never let it claim certainty.
      if (!comps[ci].exact) p = Math.min(0.99, Math.max(0.01, p));
      prob[cell] = p;
    }
  }
  known.forEach((w, c) => { prob[c] = w.mine ? 1 : 0; });
  const interior = unconstrained && total ? uncMines / total / unconstrained : 0;
  for (let i = 0; i < N; i++) if (!s.open[i] && !frontier.has(i)) prob[i] = exact || !unconstrained ? interior : Math.min(0.99, Math.max(0.01, interior));
  const safe: number[] = [], mines: number[] = [];
  for (let i = 0; i < N; i++) if (!s.open[i]) {
    const p = prob[i];
    if (p < 1e-9 || p > 1 - 1e-9) {
      const mine = p > 0.5;
      (mine ? mines : safe).push(i);
      if (!why.has(i)) why.set(i, { cell: i, mine, rule: "count", from: [] });
    }
  }
  return { prob, safe, mines, exact, components: comps.length, layouts, why, frontier, interior };
}
