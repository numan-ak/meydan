// Pure helper for the touch stick (kept free of DOM code so it can be tested).

const DEAD = 12; // px of slack before a direction counts

/** Turns a thumb offset into one of four directions, preferring the current one near the diagonals. */
export function dirFrom(dx: number, dy: number, cur: number): number {
  if (Math.hypot(dx, dy) < DEAD) return -1;
  const horiz = Math.abs(dx) > Math.abs(dy);
  // Hysteresis: keep the current axis unless the other one is clearly stronger.
  if (cur === 0 || cur === 2) { if (Math.abs(dx) < Math.abs(dy) * 1.3) return dy < 0 ? 0 : 2; }
  if (cur === 1 || cur === 3) { if (Math.abs(dy) < Math.abs(dx) * 1.3) return dx > 0 ? 1 : 3; }
  return horiz ? (dx > 0 ? 1 : 3) : dy < 0 ? 0 : 2;
}
