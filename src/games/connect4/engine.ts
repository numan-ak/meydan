// Connect Four: 7 columns, 6 rows. Index = row * 7 + col, row 0 at the top.
import type { MctsGame } from "../mcts";

export const COLS = 7, ROWS = 6;
export interface C4 { b: Int8Array; side: 1 | -1; last: number; count: number }
export const start = (): C4 => ({ b: new Int8Array(42), side: 1, last: -1, count: 0 });
export const clone = (s: C4): C4 => ({ b: s.b.slice(), side: s.side, last: s.last, count: s.count });
export const canDrop = (s: C4, c: number): boolean => s.b[c] === 0;
export const moves = (s: C4): number[] => [3, 2, 4, 1, 5, 0, 6].filter((c) => canDrop(s, c));

export function drop(s: C4, c: number): number {
  for (let r = ROWS - 1; r >= 0; r--) {
    const i = r * COLS + c;
    if (!s.b[i]) { s.b[i] = s.side; s.last = i; s.count++; s.side = -s.side as 1 | -1; return i; }
  }
  return -1;
}

/** Cells of the winning line through `i`, or null. */
export function line(b: Int8Array, i: number): number[] | null {
  const v = b[i];
  if (!v) return null;
  const r = Math.floor(i / COLS), c = i % COLS;
  for (const [dr, dc] of [[0, 1], [1, 0], [1, 1], [1, -1]]) {
    const cells = [i];
    for (const sgn of [1, -1]) {
      let rr = r + dr * sgn, cc = c + dc * sgn;
      while (rr >= 0 && rr < ROWS && cc >= 0 && cc < COLS && b[rr * COLS + cc] === v) { cells.push(rr * COLS + cc); rr += dr * sgn; cc += dc * sgn; }
    }
    if (cells.length >= 4) return cells;
  }
  return null;
}
/** True when the disc at `i` is part of four in a row. Allocation-free: this runs inside every playout. */
export function four(b: Int8Array, i: number): boolean {
  const v = b[i];
  if (!v) return false;
  const r = (i / COLS) | 0, c = i - r * COLS;
  for (let d = 0; d < 4; d++) {
    const dr = d === 0 ? 0 : 1, dc = d === 1 ? 0 : d === 3 ? -1 : 1;
    let n = 1;
    for (let rr = r + dr, cc = c + dc; rr >= 0 && rr < ROWS && cc >= 0 && cc < COLS && b[rr * COLS + cc] === v; rr += dr, cc += dc) n++;
    for (let rr = r - dr, cc = c - dc; rr >= 0 && rr < ROWS && cc >= 0 && cc < COLS && b[rr * COLS + cc] === v; rr -= dr, cc -= dc) n++;
    if (n >= 4) return true;
  }
  return false;
}
export function winner(s: C4): number | null {
  if (s.last >= 0 && four(s.b, s.last)) return s.b[s.last];
  return s.count === 42 ? 0 : null;
}

export const game: MctsGame<C4, number> = {
  moves,
  play: (s, m) => { const n = clone(s); drop(n, m); return n; },
  toMove: (s) => s.side,
  winner,
  rollout(s) {
    // Light heuristic: win at once, else block the opponent's immediate win, else a random column.
    // Works in place on one copy of the board with a column-height table (no cloning per try).
    const b = s.b.slice();
    const top = new Int8Array(COLS); // lowest empty row per column, -1 when full
    for (let c = 0; c < COLS; c++) { let r = ROWS - 1; while (r >= 0 && b[r * COLS + c]) r--; top[c] = r; }
    if (s.last >= 0 && four(b, s.last)) return b[s.last];
    let side: number = s.side, count = s.count;
    const open: number[] = [];
    const wins = (c: number, who: number): boolean => { const i = top[c] * COLS + c; b[i] = who; const ok = four(b, i); b[i] = 0; return ok; };
    for (;;) {
      if (count === 42) return 0;
      open.length = 0;
      for (let c = 0; c < COLS; c++) if (top[c] >= 0) open.push(c);
      let pick = -1;
      for (const c of open) if (wins(c, side)) { pick = c; break; }
      if (pick >= 0) return side;
      for (const c of open) if (wins(c, -side)) { pick = c; break; }
      if (pick < 0) pick = open[Math.floor(Math.random() * open.length)];
      const i = top[pick] * COLS + pick;
      b[i] = side; top[pick]--; count++;
      if (four(b, i)) return side;
      side = -side;
    }
  },
};
