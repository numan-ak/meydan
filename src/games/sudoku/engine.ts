// Sudoku: the grid, candidates, a human-style logical solver, a backtracking solver and a generator.
//
// The logical solver only ever uses rules a person can follow and explains each step. When those
// rules run out, the backtracking solver takes over (fewest-candidates cell first) and counts its guesses.
// Puzzles are graded by the hardest rule they need, not by how many numbers are given.

export type Grid = number[]; // 81 cells, 0 = empty
export type Tech = "nakedSingle" | "hiddenSingle" | "nakedPair" | "pointing" | "claiming" | "nakedTriple" | "hiddenPair" | "hiddenTriple" | "xWing" | "xyWing" | "swordfish";
export type Level = "easy" | "mid" | "hard" | "expert";

export interface Step {
  tech: Tech;
  /** Cells the rule looks at (highlighted). */
  cells: number[];
  /** The house (row/column/box) involved, for the explanation. */
  house?: string;
  digits: number[];
  place?: [number, number];
  elim: [number, number][];
}

export const ALL = 0x3fe; // bits 1..9
export const bit = (d: number): number => 1 << d;
export const has = (m: number, d: number): boolean => (m & (1 << d)) !== 0;
export const count = (m: number): number => { let n = 0; while (m) { m &= m - 1; n++; } return n; };
export const digitsOf = (m: number): number[] => { const o: number[] = []; for (let d = 1; d <= 9; d++) if (m & (1 << d)) o.push(d); return o; };
export const rowOf = (i: number): number => (i / 9) | 0;
export const colOf = (i: number): number => i % 9;
export const boxOf = (i: number): number => ((rowOf(i) / 3) | 0) * 3 + ((colOf(i) / 3) | 0);
export const cellName = (i: number): string => "ABCDEFGHI"[rowOf(i)] + (colOf(i) + 1);

/** The 27 houses: 9 rows, 9 columns, 9 boxes, each a list of 9 cell indexes. */
export const HOUSES: number[][] = (() => {
  const out: number[][] = [];
  for (let r = 0; r < 9; r++) out.push(Array.from({ length: 9 }, (_, c) => r * 9 + c));
  for (let c = 0; c < 9; c++) out.push(Array.from({ length: 9 }, (_, r) => r * 9 + c));
  for (let b = 0; b < 9; b++) {
    const r0 = ((b / 3) | 0) * 3, c0 = (b % 3) * 3;
    out.push(Array.from({ length: 9 }, (_, k) => (r0 + ((k / 3) | 0)) * 9 + c0 + (k % 3)));
  }
  return out;
})();
/** Every cell's 20 peers. */
export const PEERS: number[][] = Array.from({ length: 81 }, (_, i) => {
  const s = new Set<number>();
  for (const h of HOUSES) if (h.includes(i)) for (const j of h) if (j !== i) s.add(j);
  return [...s];
});
export const houseName = (h: number, tr: boolean): string =>
  h < 9 ? (tr ? `${"ABCDEFGHI"[h]} satırı` : `row ${"ABCDEFGHI"[h]}`) : h < 18 ? (tr ? `${h - 8}. sütun` : `column ${h - 8}`) : (tr ? `${h - 17}. kutu` : `box ${h - 17}`);

/** Candidates for every empty cell from the placed digits alone. */
export function candidates(g: Grid): number[] {
  const c = new Array<number>(81).fill(0);
  for (let i = 0; i < 81; i++) {
    if (g[i]) continue;
    let m = ALL;
    for (const p of PEERS[i]) if (g[p]) m &= ~bit(g[p]);
    c[i] = m;
  }
  return c;
}

/** Places a digit and removes it from its peers' candidates. */
export function place(g: Grid, c: number[], i: number, d: number): void {
  g[i] = d;
  c[i] = 0;
  for (const p of PEERS[i]) c[p] &= ~bit(d);
}

export function conflicts(g: Grid): Set<number> {
  const bad = new Set<number>();
  for (const h of HOUSES) {
    const seen = new Map<number, number>();
    for (const i of h) {
      const d = g[i];
      if (!d) continue;
      if (seen.has(d)) { bad.add(i); bad.add(seen.get(d)!); } else seen.set(d, i);
    }
  }
  return bad;
}

// ---------------------------------------------------------------- logical rules, easiest first

/** Finds the easiest rule that makes progress, or null when none applies. */
export function findStep(g: Grid, c: number[], maxRank = 4): Step | null {
  return nakedSingle(g, c) ?? hiddenSingle(g, c)
    ?? (maxRank >= 2 ? nakedSubset(g, c, 2) ?? pointing(c) ?? claiming(c) : null)
    ?? (maxRank >= 3 ? hiddenPair(g, c) ?? nakedSubset(g, c, 3) ?? hiddenTriple(g, c) ?? xWing(c) : null)
    ?? (maxRank >= 4 ? xyWing(g, c) ?? swordfish(c) : null);
}

function nakedSingle(g: Grid, c: number[]): Step | null {
  for (let i = 0; i < 81; i++) if (!g[i] && count(c[i]) === 1) {
    const d = digitsOf(c[i])[0];
    return { tech: "nakedSingle", cells: [i], digits: [d], place: [i, d], elim: [] };
  }
  return null;
}

function hiddenSingle(g: Grid, c: number[]): Step | null {
  // Boxes first: that is where people look first.
  const order = [...HOUSES.keys()].sort((a, b) => (b >= 18 ? 1 : 0) - (a >= 18 ? 1 : 0));
  for (const hi of order) {
    const h = HOUSES[hi];
    for (let d = 1; d <= 9; d++) {
      if (h.some((i) => g[i] === d)) continue;
      const spots = h.filter((i) => !g[i] && has(c[i], d));
      if (spots.length === 1) return { tech: "hiddenSingle", cells: h, house: String(hi), digits: [d], place: [spots[0], d], elim: [] };
    }
  }
  return null;
}

function nakedSubset(g: Grid, c: number[], n: 2 | 3): Step | null {
  for (let hi = 0; hi < 27; hi++) {
    const empty = HOUSES[hi].filter((i) => !g[i] && count(c[i]) >= 2 && count(c[i]) <= n);
    const pick = (start: number, chosen: number[]): Step | null => {
      if (chosen.length === n) {
        const m = chosen.reduce((a, i) => a | c[i], 0);
        if (count(m) !== n) return null;
        const elim: [number, number][] = [];
        for (const j of HOUSES[hi]) if (!g[j] && !chosen.includes(j)) for (const d of digitsOf(m)) if (has(c[j], d)) elim.push([j, d]);
        return elim.length ? { tech: n === 2 ? "nakedPair" : "nakedTriple", cells: chosen, house: String(hi), digits: digitsOf(m), elim } : null;
      }
      for (let k = start; k < empty.length; k++) { const r = pick(k + 1, [...chosen, empty[k]]); if (r) return r; }
      return null;
    };
    const r = pick(0, []);
    if (r) return r;
  }
  return null;
}

/** A digit confined to one row or column inside a box can be removed from the rest of that line. */
function pointing(c: number[]): Step | null {
  for (let b = 18; b < 27; b++) for (let d = 1; d <= 9; d++) {
    const spots = HOUSES[b].filter((i) => has(c[i], d));
    if (spots.length < 2) continue;
    for (const [same, line] of [[rowOf, (i: number) => rowOf(i)], [colOf, (i: number) => 9 + colOf(i)]] as const) {
      if (spots.every((i) => same(i) === same(spots[0]))) {
        const h = line(spots[0]);
        const elim = HOUSES[h].filter((j) => boxOf(j) !== b - 18 && has(c[j], d)).map((j): [number, number] => [j, d]);
        if (elim.length) return { tech: "pointing", cells: spots, house: String(b), digits: [d], elim };
      }
    }
  }
  return null;
}

/** A digit confined to one box inside a row or column can be removed from the rest of that box. */
function claiming(c: number[]): Step | null {
  for (let hi = 0; hi < 18; hi++) for (let d = 1; d <= 9; d++) {
    const spots = HOUSES[hi].filter((i) => has(c[i], d));
    if (spots.length < 2 || !spots.every((i) => boxOf(i) === boxOf(spots[0]))) continue;
    const box = 18 + boxOf(spots[0]);
    const elim = HOUSES[box].filter((j) => !HOUSES[hi].includes(j) && has(c[j], d)).map((j): [number, number] => [j, d]);
    if (elim.length) return { tech: "claiming", cells: spots, house: String(hi), digits: [d], elim };
  }
  return null;
}

/** Two digits that fit only the same two cells of a house: those cells hold nothing else. */
function hiddenPair(g: Grid, c: number[]): Step | null {
  for (let hi = 0; hi < 27; hi++) {
    const h = HOUSES[hi];
    const where = (d: number) => h.filter((i) => !g[i] && has(c[i], d));
    for (let a = 1; a <= 9; a++) for (let b = a + 1; b <= 9; b++) {
      const wa = where(a), wb = where(b);
      if (wa.length !== 2 || wb.length !== 2 || wa[0] !== wb[0] || wa[1] !== wb[1]) continue;
      const keep = bit(a) | bit(b);
      const elim: [number, number][] = [];
      for (const i of wa) for (const d of digitsOf(c[i] & ~keep)) elim.push([i, d]);
      if (elim.length) return { tech: "hiddenPair", cells: wa, house: String(hi), digits: [a, b], elim };
    }
  }
  return null;
}

/** X-Wing: a digit that fits exactly two cells in each of two rows, in the same two columns. */
function xWing(c: number[]): Step | null {
  for (const rows of [true, false]) for (let d = 1; d <= 9; d++) {
    const lines: [number, number[]][] = [];
    for (let k = 0; k < 9; k++) {
      const h = HOUSES[rows ? k : 9 + k];
      const spots = h.filter((i) => has(c[i], d));
      if (spots.length === 2) lines.push([k, spots.map(rows ? colOf : rowOf)]);
    }
    for (let x = 0; x < lines.length; x++) for (let y = x + 1; y < lines.length; y++) {
      const [ka, pa] = lines[x], [kb, pb] = lines[y];
      if (pa[0] !== pb[0] || pa[1] !== pb[1]) continue;
      const elim: [number, number][] = [];
      for (const p of pa) for (const j of HOUSES[rows ? 9 + p : p]) {
        const k = rows ? rowOf(j) : colOf(j);
        if (k !== ka && k !== kb && has(c[j], d)) elim.push([j, d]);
      }
      if (elim.length) {
        const at = (k: number, p: number) => (rows ? k * 9 + p : p * 9 + k);
        return { tech: "xWing", cells: [at(ka, pa[0]), at(ka, pa[1]), at(kb, pb[0]), at(kb, pb[1])], digits: [d], elim, house: rows ? "rows" : "cols" };
      }
    }
  }
  return null;
}

/** Hidden triple: three digits that fit only within the same three cells of a house; those cells drop every other candidate. */
function hiddenTriple(g: Grid, c: number[]): Step | null {
  for (let hi = 0; hi < 27; hi++) {
    const h = HOUSES[hi];
    const where: number[][] = [];
    for (let d = 1; d <= 9; d++) where[d] = h.some((i) => g[i] === d) ? [] : h.filter((i) => !g[i] && has(c[i], d));
    const ok = (d: number) => where[d].length >= 2 && where[d].length <= 3;
    for (let a = 1; a <= 9; a++) if (ok(a)) for (let b = a + 1; b <= 9; b++) if (ok(b)) for (let e = b + 1; e <= 9; e++) if (ok(e)) {
      const cells = [...new Set([...where[a], ...where[b], ...where[e]])].sort((x, y) => x - y);
      if (cells.length !== 3) continue;
      const keep = bit(a) | bit(b) | bit(e);
      const elim: [number, number][] = [];
      for (const i of cells) for (const d of digitsOf(c[i] & ~keep)) elim.push([i, d]);
      if (elim.length) return { tech: "hiddenTriple", cells, house: String(hi), digits: [a, b, e], elim };
    }
  }
  return null;
}

/** XY-Wing: a two-candidate pivot {x,y} sees pincers {x,z} and {y,z}. One pincer must be z, so z leaves every cell that sees both. */
function xyWing(g: Grid, c: number[]): Step | null {
  const sees = (a: number, b: number) => a !== b && (rowOf(a) === rowOf(b) || colOf(a) === colOf(b) || boxOf(a) === boxOf(b));
  for (let p = 0; p < 81; p++) {
    if (g[p] || count(c[p]) !== 2) continue;
    const [x, y] = digitsOf(c[p]);
    const wings = PEERS[p].filter((i) => !g[i] && count(c[i]) === 2 && count(c[i] & c[p]) === 1);
    for (const a of wings) for (const b of wings) {
      if (!has(c[a], x) || !has(c[b], y) || has(c[a], y) || has(c[b], x)) continue;
      const za = c[a] & ~bit(x), zb = c[b] & ~bit(y);
      if (za !== zb) continue;
      const z = digitsOf(za)[0];
      const elim: [number, number][] = [];
      for (let j = 0; j < 81; j++) if (!g[j] && j !== p && j !== a && j !== b && has(c[j], z) && sees(j, a) && sees(j, b)) elim.push([j, z]);
      if (elim.length) return { tech: "xyWing", cells: [p, a, b], digits: [x, y, z], elim };
    }
  }
  return null;
}

/** Swordfish: a digit whose places in three rows all fall in the same three columns (or the other way round). */
function swordfish(c: number[]): Step | null {
  for (const rows of [true, false]) for (let d = 1; d <= 9; d++) {
    const lines: [number, number][] = []; // line index, bitmask of positions
    for (let k = 0; k < 9; k++) {
      let m = 0;
      for (const i of HOUSES[rows ? k : 9 + k]) if (has(c[i], d)) m |= 1 << (rows ? colOf(i) : rowOf(i));
      const n = count(m);
      if (n >= 2 && n <= 3) lines.push([k, m]);
    }
    for (let x = 0; x < lines.length; x++) for (let y = x + 1; y < lines.length; y++) for (let z = y + 1; z < lines.length; z++) {
      const m = lines[x][1] | lines[y][1] | lines[z][1];
      if (count(m) !== 3) continue;
      const ks = [lines[x][0], lines[y][0], lines[z][0]];
      const elim: [number, number][] = [], cells: number[] = [];
      for (let p = 0; p < 9; p++) if (m & (1 << p)) for (const j of HOUSES[rows ? 9 + p : p]) {
        const k = rows ? rowOf(j) : colOf(j);
        if (!has(c[j], d)) continue;
        if (ks.includes(k)) cells.push(j); else elim.push([j, d]);
      }
      if (elim.length) return { tech: "swordfish", cells: cells.sort((a, b) => a - b), digits: [d], elim, house: rows ? "rows" : "cols" };
    }
  }
  return null;
}

/** Applies a step to the grid and candidates. */
export function applyStep(g: Grid, c: number[], s: Step): void {
  if (s.place) place(g, c, s.place[0], s.place[1]);
  for (const [i, d] of s.elim) c[i] &= ~bit(d);
}

export const RANK: Record<Tech, number> = { nakedSingle: 1, hiddenSingle: 1, nakedPair: 2, pointing: 2, claiming: 2, hiddenPair: 3, nakedTriple: 3, hiddenTriple: 3, xWing: 3, xyWing: 4, swordfish: 4 };

export interface LogicResult { steps: Step[]; solved: boolean; grid: Grid; used: Partial<Record<Tech, number>>; hardest: number }

/** Solves as far as the human rules reach (only rules up to `maxRank`). */
export function solveLogic(start: Grid, limit = 400, maxRank = 4): LogicResult {
  const g = start.slice(), c = candidates(g), steps: Step[] = [], used: Partial<Record<Tech, number>> = {};
  let hardest = 0;
  while (steps.length < limit) {
    if (g.every((v) => v)) break;
    const s = findStep(g, c, maxRank);
    if (!s) break;
    applyStep(g, c, s);
    steps.push(s);
    used[s.tech] = (used[s.tech] ?? 0) + 1;
    hardest = Math.max(hardest, RANK[s.tech]);
  }
  return { steps, solved: g.every((v) => v), grid: g, used, hardest };
}

// ---------------------------------------------------------------- backtracking

export interface SearchResult { solutions: number; solution: Grid | null; guesses: number; nodes: number }

/** Counts solutions (up to `max`), always trying the cell with the fewest candidates first. */
export function search(start: Grid, max = 2, rand?: () => number): SearchResult {
  const g = start.slice();
  const c = candidates(g);
  if (conflicts(g).size) return { solutions: 0, solution: null, guesses: 0, nodes: 0 };
  let solutions = 0, guesses = 0, nodes = 0;
  let solution: Grid | null = null;
  const rec = (g: Grid, c: number[]): boolean => {
    nodes++;
    let best = -1, bestN = 10;
    for (let i = 0; i < 81; i++) if (!g[i]) {
      const n = count(c[i]);
      if (n === 0) return false;
      if (n < bestN) { bestN = n; best = i; if (n === 1) break; }
    }
    if (best < 0) { solutions++; if (!solution) solution = g.slice(); return solutions >= max; }
    const ds = digitsOf(c[best]);
    if (rand) for (let k = ds.length - 1; k > 0; k--) { const j = Math.floor(rand() * (k + 1)); [ds[k], ds[j]] = [ds[j], ds[k]]; }
    if (ds.length > 1) guesses++;
    for (const d of ds) {
      const g2 = g.slice(), c2 = c.slice();
      place(g2, c2, best, d);
      if (rec(g2, c2)) return true;
    }
    return false;
  };
  rec(g, c);
  return { solutions, solution, guesses, nodes };
}

// ---------------------------------------------------------------- generator

export function rng(seed: number): () => number {
  let a = seed >>> 0 || 1;
  return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/** Easy: singles only. Medium: pairs and box/line. Hard: triples, hidden pairs, X-Wing. Fiendish: XY-Wing, Swordfish or trial and error. */
export const levelOf = (r: LogicResult): Level => (!r.solved || r.hardest >= 4 ? "expert" : r.hardest <= 1 ? "easy" : r.hardest === 2 ? "mid" : "hard");

export const LEVELS: Level[] = ["easy", "mid", "hard", "expert"];

export interface Puzzle { puzzle: Grid; solution: Grid; level: Level; givens: number; tries: number; ms: number }

/**
 * Makes a puzzle with one solution, graded by the rules it needs.
 * With `maxTries` the search stops after that many grids instead of after `budgetMs`, so the same seed gives the
 * same puzzle on every device (races need that; a time budget depends on how fast the device is).
 */
export function generate(want: Level, seed = Date.now(), budgetMs = 2500, maxTries = 0): Puzzle {
  const t0 = Date.now();
  const r = rng(seed);
  let best: Puzzle | null = null;
  let tries = 0;
  const minGivens = { easy: 34, mid: 28, hard: 24, expert: 22 }[want];
  while (true) {
    tries++;
    const full = search(new Array(81).fill(0), 1, r).solution!;
    const puzzle = full.slice();
    // Remove cells in symmetric pairs, keeping the solution unique.
    const order = Array.from({ length: 41 }, (_, i) => i);
    for (let k = order.length - 1; k > 0; k--) { const j = Math.floor(r() * (k + 1)); [order[k], order[j]] = [order[j], order[k]]; }
    let givens = 81;
    for (const i of order) {
      if (givens <= minGivens) break;
      const j = 80 - i;
      const a = puzzle[i], b = puzzle[j];
      puzzle[i] = 0; puzzle[j] = 0;
      if (search(puzzle, 2).solutions !== 1) { puzzle[i] = a; puzzle[j] = b; continue; }
      givens -= i === j ? 1 : 2;
      // Below Fiendish, never remove a pair that pushes the puzzle past the wanted difficulty.
      if (want !== "expert") {
        if (!solveLogic(puzzle, 400, LEVELS.indexOf(want) + 1).solved) { puzzle[i] = a; puzzle[j] = b; givens += i === j ? 1 : 2; }
      }
    }
    const lv = levelOf(solveLogic(puzzle));
    const p: Puzzle = { puzzle, solution: full, level: lv, givens: puzzle.filter((v) => v).length, tries, ms: Date.now() - t0 };
    if (lv === want) return p;
    if (!best || Math.abs(LEVELS.indexOf(lv) - LEVELS.indexOf(want)) < Math.abs(LEVELS.indexOf(best.level) - LEVELS.indexOf(want))) best = p;
    if (maxTries ? tries >= maxTries : Date.now() - t0 > budgetMs) return { ...best, tries, ms: Date.now() - t0 };
  }
}

export const parse = (s: string): Grid => s.replace(/[^0-9.]/g, "").split("").map((ch) => (ch === "." ? 0 : Number(ch)));
