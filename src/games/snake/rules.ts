// Snake rules shared by the view and the tests. Pure: no DOM.
import type { Snake } from "./ai";

/**
 * The next food cell. A seeded `rand` gives everyone in a race the same food sequence: it picks a cell, and if
 * the snake is lying there it takes the next free cell after it (so the sequence only differs where bodies do).
 */
export function placeFood(s: Snake, rand: () => number): number {
  const n = s.w * s.h;
  if (s.body.length >= n) return -1;
  const occ = new Set(s.body);
  const start = Math.floor(rand() * n);
  for (let i = 0; i < n; i++) { const c = (start + i) % n; if (!occ.has(c)) return c; }
  return -1;
}

const BASE: Record<string, number> = { "1": 6.5, "2": 9, "3": 12, "4": 15 };
/** Steps per second when a person plays: it starts gentle and speeds up a little with every bite. */
export function playSpeed(pace: string, eaten: number): number {
  return (BASE[pace] ?? 9) + Math.min(7, eaten * 0.14);
}
