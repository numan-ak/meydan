// Endgame database for Mangala, built by retrograde analysis.
//
// What is stored: for every way to lay out at most N stones in the 12 pits (stores do not matter), with the side to
// move written first, the exact number of stones the side to move will gain over the opponent from the stones still
// in the pits, with perfect play by both. The final margin of a game is then (my store - their store) + value.
//
// Why it can be built bottom-up without iterating: stones never come back out of a store, so a move either lowers
// the number of stones in the pits (a store drop, a capture or the end sweep) or keeps it. A move that keeps it
// cannot have reached a store, so its stones only slid towards the mover's own store inside the mover's row. With
// the "potential" P = sum over both rows of stones × pit position (0..5 from each owner's left), such a move always
// raises P, and swapping the side to move keeps P. So positions are solved layer by layer (fewer stones first) and
// inside a layer from the highest P down: every successor has already been solved when a position is reached.
import { sow, EXTRA, OVER } from "./engine";

const K = 12; // parts: 6 own pits then 6 opponent pits

export interface EndDB {
  n: number;
  size: number;
  ms: number;
  v: Int8Array;
  /** Index of the pit layout seen from `side` (side to move), or -1 when it holds more than n stones. */
  index(b: ArrayLike<number>, side: 0 | 1): number;
}

function tables(n: number) {
  // cnt[m][r] = number of ways to put at most r stones into m pits = C(r + m, m)
  const cnt: number[][] = [];
  for (let m = 0; m <= K; m++) {
    cnt.push([]);
    for (let r = 0; r <= n; r++) cnt[m].push(m === 0 ? 1 : cnt[m - 1][r] + (r > 0 ? cnt[m][r - 1] : 0));
  }
  // acc[(m * (n+1) + r) * (n+2) + a] = sum over v < a of cnt[m][r - v]: the rank offset for a part of size a
  const W = n + 2;
  const acc = new Int32Array((K + 1) * (n + 1) * W);
  for (let m = 0; m <= K; m++) for (let r = 0; r <= n; r++) {
    let s = 0;
    for (let a = 0; a <= r + 1 && a < W; a++) { acc[(m * (n + 1) + r) * W + a] = s; if (a <= r) s += cnt[m][r - a]; }
  }
  return { cnt, acc, W };
}

export function buildDB(n: number, progress?: (done: number, total: number) => void): EndDB {
  const t0 = Date.now();
  const { cnt, acc, W } = tables(n);
  const size = cnt[K][n];
  const v = new Int8Array(size);
  const N1 = n + 1;

  const index = (b: ArrayLike<number>, side: 0 | 1): number => {
    let r = n, idx = 0;
    const own = side === 0 ? 0 : 7, opp = side === 0 ? 7 : 0;
    for (let k = 0; k < K; k++) {
      const a = b[k < 6 ? own + k : opp + k - 6];
      if (a > r) return -1;
      idx += acc[((K - 1 - k) * N1 + r) * W + a];
      r -= a;
    }
    return idx;
  };

  // Enumerate each layer (exactly t stones) into buckets by potential, then solve from high potential down.
  const parts = new Uint8Array(K);
  const b = new Uint8Array(14), tmp = new Uint8Array(14);
  let done = 0, told = 0;
  for (let t = 0; t <= n; t++) {
    const maxP = 5 * t;
    const buckets: number[][] = Array.from({ length: maxP + 1 }, () => []);
    const gen = (k: number, left: number, P: number) => {
      if (k === K - 1) {
        parts[k] = left;
        const p = P + left * 5;
        // rank of parts
        let r = n, idx = 0;
        for (let j = 0; j < K; j++) { idx += acc[((K - 1 - j) * N1 + r) * W + parts[j]]; r -= parts[j]; }
        buckets[p].push(idx);
        return;
      }
      const pos = k % 6;
      for (let a = 0; a <= left; a++) { parts[k] = a; gen(k + 1, left - a, P + a * pos); }
    };
    gen(0, t, 0);
    for (let P = maxP; P >= 0; P--) {
      const list = buckets[P];
      for (let q = 0; q < list.length; q++) {
        const idx = list[q];
        // unrank into b (side 0 to move)
        let r = n, rest = idx;
        for (let k = 0; k < K; k++) {
          const base = ((K - 1 - k) * N1 + r) * W;
          let a = 0;
          while (a < r && acc[base + a + 1] <= rest) a++;
          rest -= acc[base + a];
          b[k < 6 ? k : k + 1] = a;
          r -= a;
        }
        b[6] = 0; b[13] = 0;
        v[idx] = solve(b, tmp, index, v);
        done++;
      }
      if (progress && done - told > 60000) { told = done; progress(done, size); }
    }
  }
  return { n, size, ms: Date.now() - t0, v, index };
}

/** Best gain for side 0 to move on b (pits only), using already solved successors. */
function solve(b: Uint8Array, tmp: Uint8Array, index: (b: ArrayLike<number>, s: 0 | 1) => number, v: Int8Array): number {
  let own = 0, opp = 0;
  for (let i = 0; i < 6; i++) { own += b[i]; opp += b[7 + i]; }
  // Positions with an empty row never occur with a move to make; score them by the end rule for completeness.
  if (own === 0) return opp;
  if (opp === 0) return -own;
  let best = -128;
  for (let i = 0; i < 6; i++) {
    if (!b[i]) continue;
    tmp.set(b);
    const f = sow(tmp, 0, i);
    let val = tmp[6] - tmp[13];
    if (!(f & OVER)) {
      tmp[6] = 0; tmp[13] = 0;
      val += f & EXTRA ? v[index(tmp, 0)] : -v[index(tmp, 1)];
    }
    if (val > best) best = val;
  }
  return best;
}
