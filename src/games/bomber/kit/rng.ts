// A small seeded random number generator (mulberry32). Races give every player the same seed, so the same
// food, pieces and pipes come up for everyone. Pure: no DOM.

export function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A fresh random seed for a single-player game. */
export const newSeed = (): number => (Math.random() * 2 ** 31) >>> 0;
