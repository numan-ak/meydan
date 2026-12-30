// The pipe course: where each gap goes. Pure, so it can be tested.

/**
 * The centre of the next gap. It stays within [min, max] and never moves more than `jump` from the previous
 * one, so every course is flyable (a bird climbs about 60 px per flap).
 */
export function nextGap(prev: number | undefined, min: number, max: number, jump: number, rand = Math.random): number {
  const lo = prev === undefined ? min : Math.max(min, prev - jump), hi = prev === undefined ? max : Math.min(max, prev + jump);
  return lo + rand() * (hi - lo);
}
