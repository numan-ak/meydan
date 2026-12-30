// Choosing a move by clicking squares (no DOM). The player clicks a piece, then a destination; when
// several maximum-capture paths reach that destination, the player then clicks landing squares along
// the way until only one path is left.
import type { DMove } from "./engine";

export interface Pick {
  /** The piece's square, then any landing squares picked so far. */
  sel: number[];
  /** A destination reached by several paths, or -1. */
  goal: number;
}
export const none = (): Pick => ({ sel: [], goal: -1 });
const end = (m: DMove) => m.path[m.path.length - 1];

/** Moves that fit what has been picked so far. */
export function cands(ms: DMove[], p: Pick): DMove[] {
  if (!p.sel.length) return [];
  return ms.filter((m) => p.sel.every((q, k) => m.path[k] === q) && m.path.length > p.sel.length && (p.goal < 0 || end(m) === p.goal));
}

/** While a destination is chosen, step along the landing squares all remaining paths share. */
function follow(ms: DMove[], p: Pick): Pick {
  const sel = p.sel.slice();
  let c = cands(ms, { sel, goal: p.goal });
  while (c.length > 1 && c.every((m) => m.path[sel.length] === c[0].path[sel.length] && m.path.length > sel.length + 1)) {
    sel.push(c[0].path[sel.length]);
    c = cands(ms, { sel, goal: p.goal });
  }
  return { sel, goal: p.goal };
}

/** Handles a click on square i: either a finished move, or the new selection. */
export function step(ms: DMove[], p: Pick, i: number): { move?: DMove; pick: Pick } {
  if (p.sel.length) {
    const c = cands(ms, p);
    const ends = c.filter((m) => end(m) === i);
    if (ends.length === 1) return { move: ends[0], pick: none() };
    if (ends.length > 1) return { pick: follow(ms, { sel: p.sel, goal: i }) };
    if (c.some((m) => m.path[p.sel.length] === i)) {
      const next = { sel: [...p.sel, i], goal: p.goal };
      const left = cands(ms, next);
      if (left.length === 1) return { move: left[0], pick: none() };
      return { pick: follow(ms, next) };
    }
  }
  return { pick: ms.some((m) => m.path[0] === i) ? { sel: [i], goal: -1 } : none() };
}

/** What to highlight: destinations, the next landing squares to choose from, and pieces to be taken. */
export function marks(ms: DMove[], p: Pick): { dests: Set<number>; hops: Set<number>; caps: Set<number> } {
  const c = cands(ms, p);
  const dests = new Set(c.map(end));
  const hops = new Set(p.goal >= 0 || p.sel.length > 1 ? c.map((m) => m.path[p.sel.length]).filter((q) => !dests.has(q)) : []);
  return { dests, hops, caps: new Set(c.flatMap((m) => m.caps)) };
}
