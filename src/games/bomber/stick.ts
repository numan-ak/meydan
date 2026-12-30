// Pure helpers for the touch stick (kept free of DOM code so they can be tested).

const DEAD = 12; // px of slack before a direction counts (fixed stick)
/** The floating stick: its base follows the thumb past this radius, and a smaller dead zone is enough. */
export const FLOAT_MAX = 44, FLOAT_DEAD = 6;

/** Turns a thumb offset into one of four directions, preferring the current one near the diagonals. */
export function dirFrom(dx: number, dy: number, cur: number, dead = DEAD): number {
  if (Math.hypot(dx, dy) < dead) return -1;
  const horiz = Math.abs(dx) > Math.abs(dy);
  // Hysteresis: keep the current axis unless the other one is clearly stronger.
  if (cur === 0 || cur === 2) { if (Math.abs(dx) < Math.abs(dy) * 1.3) return dy < 0 ? 0 : 2; }
  if (cur === 1 || cur === 3) { if (Math.abs(dy) < Math.abs(dx) * 1.3) return dx > 0 ? 1 : 3; }
  return horiz ? (dx > 0 ? 1 : 3) : dy < 0 ? 0 : 2;
}

/**
 * Floating stick: the thumb is at (x, y), the base at (ox, oy). When the thumb runs past `max` the base is
 * dragged along behind it, so reversing never needs a long slide back. Returns the new base and the knob offset.
 */
export function follow(ox: number, oy: number, x: number, y: number, max = FLOAT_MAX): { ox: number; oy: number; dx: number; dy: number } {
  let dx = x - ox, dy = y - oy;
  const d = Math.hypot(dx, dy);
  if (d > max) { ox = x - (dx / d) * max; oy = y - (dy / d) * max; dx = (dx / d) * max; dy = (dy / d) * max; }
  return { ox, oy, dx, dy };
}
