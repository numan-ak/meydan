// The Battleship AI: a probability-density hunter. Pure: no DOM.
//
// For every unknown cell it counts how many legal placements of the ships still afloat would cover it, given
// the misses, the hits and the sunk ships (with the no-touch rule a placement may not even brush a hit it does
// not include). While some hit is unexplained it only counts placements through a hit, so "hunt" and "target"
// fall out of the same count. It fires at the highest count.
// - easy: counts only the biggest ship while hunting, adds noise and now and then shoots at random;
// - normal: the full count;
// - hard: samples whole fleets consistent with everything seen (ships crowd each other out), and while hunting
//   breaks near-ties in favour of a parity grid that every remaining ship must cross.
import { N, CELLS, HIT, U, afloat, colOf, halo, inBounds, rowOf, type Board, type Ship } from "./engine";

export type Level = "easy" | "normal" | "hard";
export interface Stage { label: string; heat: number[] }
export interface Aim {
  pick: number;
  mode: "hunt" | "target";
  heat: number[];
  /** Legal placements counted (normal, easy) or fleets sampled (hard). */
  total: number;
  samples: number;
  per: { len: number; n: number }[];
  /** Runner-up cell and its value. */
  second: number;
  /** Parity grid used (modulus), or 0. */
  parity: number;
  random: boolean;
  stages: Stage[];
  ms: number;
}

/** Can a ship of the remaining fleet lie here, given what the attacker knows? */
export function legal(b: Board, sh: Ship): boolean {
  if (!inBounds(sh)) return false;
  const p = placementsOf(sh.len).find((q) => q.sh.c === sh.c && q.sh.v === sh.v);
  // No touching: a hit next to this ship would belong to a ship touching it.
  return !!p && legalP(b, p);
}
interface P { len: number; sh: Ship; cells: number[]; ring: number[] }
/** Every placement on an empty sea, by length, with its cells and the ring of cells it touches. */
const ALL = new Map<number, P[]>();
for (const len of [1, 2, 3, 4, 5]) {
  const list: P[] = [];
  for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) for (const v of [false, true]) {
    if (len === 1 && v) continue;
    const sh = { c: r * N + c, len, v };
    if (!inBounds(sh)) continue;
    const cs: number[] = [];
    for (let k = 0; k < len; k++) cs.push(v ? sh.c + k * N : sh.c + k);
    list.push({ len, sh, cells: cs, ring: halo(sh).filter((y) => !cs.includes(y)) });
  }
  ALL.set(len, list);
}
const placementsOf = (len: number): P[] => ALL.get(len) ?? [];
const legalP = (b: Board, p: P) => p.cells.every((x) => b.s[x] === U || b.s[x] === HIT) && p.ring.every((y) => b.s[y] !== HIT);

/** Placement counts per cell for the given ship lengths. */
export function density(b: Board, lens: number[]): { heat: number[]; per: { len: number; n: number }[]; total: number; target: boolean; layers: number[][] } {
  const hits: number[] = [];
  for (let i = 0; i < CELLS; i++) if (b.s[i] === HIT) hits.push(i);
  const target = hits.length > 0;
  const heat = new Array(CELLS).fill(0);
  const per: { len: number; n: number }[] = [];
  const layers: number[][] = [];
  let total = 0;
  for (const len of lens) {
    let n = 0;
    for (const p of placementsOf(len)) {
      if (!legalP(b, p)) continue;
      if (target && !p.cells.some((x) => b.s[x] === HIT)) continue;
      n++;
      for (const x of p.cells) if (b.s[x] === U) heat[x]++;
    }
    per.push({ len, n });
    total += n;
    layers.push(heat.slice());
  }
  return { heat, per, total, target, layers };
}

function shuffle<T>(a: T[], rng: () => number): T[] {
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

/** Placements that fit what is known, prepared once for many samples. */
export interface Prep { lens: number[]; hits: number[]; byLen: Map<number, P[]>; byHit: Map<number, P[]> }
export function prep(b: Board, lens: number[]): Prep {
  const hits: number[] = [];
  for (let i = 0; i < CELLS; i++) if (b.s[i] === HIT) hits.push(i);
  const byLen = new Map<number, P[]>(), byHit = new Map<number, P[]>();
  for (const len of new Set(lens)) byLen.set(len, placementsOf(len).filter((p) => legalP(b, p)));
  for (const h of hits) byHit.set(h, [...byLen.values()].flat().filter((p) => p.cells.includes(h)));
  return { lens, hits, byLen, byHit };
}

/** One whole fleet (the ships still afloat) consistent with the board, as the cells it covers; or null. */
export function sampleFleet(b: Board, lens: number[], rng: () => number, pp: Prep = prep(b, lens)): number[] | null {
  const busy = new Uint8Array(CELLS); // cells covered or touched by ships placed so far
  const cover = new Uint8Array(CELLS);
  const left = lens.slice().sort((a, c) => c - a);
  let budget = 200;
  const free = (p: P) => p.cells.every((x) => !busy[x]);
  const put = (p: P, d: 1 | -1) => {
    for (const x of p.cells) { busy[x] += d; cover[x] += d; }
    for (const y of p.ring) busy[y] += d;
  };
  const rec = (): boolean => {
    if (--budget < 0) return false;
    const h = pp.hits.find((x) => !cover[x]);
    if (h !== undefined) {
      const cand = (pp.byHit.get(h) ?? []).filter((p) => left.includes(p.len) && free(p));
      for (const p of shuffle(cand, rng)) {
        const li = left.indexOf(p.len);
        left.splice(li, 1); put(p, 1);
        if (rec()) return true;
        put(p, -1); left.splice(li, 0, p.len);
      }
      return false;
    }
    if (!left.length) return true;
    const len = left[0];
    const all = pp.byLen.get(len) ?? [];
    if (!all.length) return false;
    for (let t = 0; t < 3; t++) {
      // a few blind draws first; the full filter only when the sea is crowded
      let p: P | undefined;
      for (let d = 0; d < 24 && !p; d++) { const q = all[Math.floor(rng() * all.length)]; if (free(q)) p = q; }
      if (!p) { const cand = all.filter(free); if (!cand.length) return false; p = cand[Math.floor(rng() * cand.length)]; }
      left.shift(); put(p, 1);
      if (rec()) return true;
      put(p, -1); left.unshift(len);
    }
    return false;
  };
  if (!rec()) return null;
  const out: number[] = [];
  for (let i = 0; i < CELLS; i++) if (cover[i]) out.push(i);
  return out;
}

function best(heat: number[], b: Board, rng: () => number, allow?: (i: number) => boolean): [number, number] {
  let top = -1, second = -1, ties: number[] = [];
  for (let i = 0; i < CELLS; i++) {
    if (b.s[i] !== U || (allow && !allow(i))) continue;
    if (heat[i] > top) { if (top >= 0) second = Math.max(second, top); top = heat[i]; ties = [i]; }
    else if (heat[i] === top) ties.push(i);
    else second = Math.max(second, heat[i]);
  }
  if (!ties.length) return [-1, -1];
  return [ties[Math.floor(rng() * ties.length)], ties.length > 1 ? top : second];
}

export const TUNE = { mc: true, parity: true, soft: 0.99 };
/** Where to fire on board `b` (the damage the AI has done so far). */
export function aim(b: Board, level: Level, rng: () => number = Math.random, samples = 2400): Aim {
  const t0 = Date.now();
  const lens = afloat(b);
  const unknown: number[] = [];
  for (let i = 0; i < CELLS; i++) if (b.s[i] === U) unknown.push(i);
  const full = density(b, lens);
  const mode = full.target ? "target" : "hunt";
  const stages: Stage[] = [];
  let heat = full.heat, total = full.total, per = full.per, parity = 0, random = false, used = 0;

  if (level === "easy") {
    // Partial and noisy: while hunting it only pictures the biggest ship left.
    const part = full.target ? full : density(b, [Math.max(...lens)]);
    per = part.per;
    total = part.total;
    heat = part.heat.map((v) => Math.round(v * (0.35 + 1.3 * rng())));
    part.layers.forEach((l, k) => stages.push({ label: `${part.per[k].len}`, heat: l }));
    stages.push({ label: "noise", heat });
    if (rng() < (full.target ? 0.3 : 0.55)) random = true;
  } else if (level === "normal") {
    full.layers.forEach((l, k) => stages.push({ label: `${full.per[k].len}`, heat: l }));
  } else if (TUNE.mc) {
    // Whole fleets, so ships crowd each other out the way they really do.
    const acc = new Array(CELLS).fill(0);
    const marks = [0.08, 0.2, 0.4, 0.7, 1].map((f) => Math.round(f * samples));
    let tries = 0;
    const pp = prep(b, lens);
    for (let k = 0; k < marks.length; k++) {
      while (used < marks[k] && tries < samples * 3) {
        tries++;
        const occ = sampleFleet(b, lens, rng, pp);
        if (!occ) continue;
        used++;
        for (const x of occ) if (b.s[x] === U) acc[x]++;
      }
      stages.push({ label: `${used}`, heat: acc.slice() });
    }
    if (used >= 60) { heat = acc; total = used; }
    else stages.length = 0;
  }
  if (level === "hard" && TUNE.parity && !full.target) {
    // While hunting, only a grid every remaining ship must cross: stripes (row + column) mod the smallest length.
    const m = Math.min(...lens);
    if (m >= 2) {
      let bestK = 0, bestSum = -1;
      for (let k = 0; k < m; k++) {
        let s = 0;
        for (const i of unknown) if ((rowOf(i) + colOf(i)) % m === k) s += heat[i];
        if (s > bestSum) { bestSum = s; bestK = k; }
      }
      const top = Math.max(...unknown.map((i) => heat[i]));
      const masked = heat.map((v, i) => ((rowOf(i) + colOf(i)) % m === bestK || v < TUNE.soft * top ? v : 0));
      if (masked.some((v, i) => v > 0 && b.s[i] === U)) { heat = masked; parity = m; stages.push({ label: "parity", heat }); }
    }
  }
  if (!stages.length) full.layers.forEach((l, k) => stages.push({ label: `${full.per[k].len}`, heat: l }));

  let pick: number, second: number;
  if (random) { pick = unknown[Math.floor(rng() * unknown.length)]; second = -1; }
  else {
    [pick, second] = best(heat, b, rng);
    if (pick < 0 || heat[pick] <= 0) [pick, second] = best(full.heat, b, rng);
    if (pick < 0) pick = unknown[Math.floor(rng() * unknown.length)] ?? 0;
  }
  return { pick, mode, heat, total, samples: used, per, second, parity, random, stages, ms: Date.now() - t0 };
}
