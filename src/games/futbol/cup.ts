// The Meydan Cup: eight clubs, two groups of four (three matches each, a league table), the top two of each
// group go to the semi-finals, then the final. Knock-out draws go to penalties. You play your own matches;
// the others are simulated from the clubs' ratings. Pure, no DOM, serialisable (kept in localStorage).
import { seeded } from "../bomber/kit/rng";
import { CLUBS, type Club } from "./kits";

export type Stage = "group" | "semi" | "final" | "done";
export interface CupTeam extends Club { me?: boolean }
export interface Fix {
  a: number; b: number; stage: Exclude<Stage, "done">; round: number;
  played: boolean; ga: number; gb: number;
  /** penalty shoot-out score (knock-outs that ended level) */ pa?: number; pb?: number;
}
export interface Cup {
  v: 1; seed: number; level: number;
  teams: CupTeam[]; fixtures: Fix[];
  stage: Stage; round: number;
  /** team index of the winner (−1 until the final is played) */ champion: number;
  /** you were knocked out */ out: boolean;
}
export interface Row { t: number; p: number; w: number; d: number; l: number; gf: number; ga: number; pts: number }

/** Group A holds teams 0–3 (you are 0), group B 4–7. */
export const groupOf = (t: number) => (t < 4 ? 0 : 1);
const PAIRS: [number, number][][] = [[[0, 1], [2, 3]], [[0, 2], [1, 3]], [[0, 3], [1, 2]]];

export function newCup(seed: number, level: number, myKit: number, myName = "Meydan"): Cup {
  const r = seeded(seed);
  const pool = CLUBS.map((c, i) => ({ c, k: r() + i * 0 }));
  pool.sort((a, b) => a.k - b.k);
  const others = pool.slice(0, 7).map((x) => ({ ...x.c }));
  const teams: CupTeam[] = [{ name: myName, short: myName.slice(0, 3).toUpperCase(), kit: myKit, rating: 0.5, me: true }, ...others];
  const fixtures: Fix[] = [];
  for (let round = 0; round < 3; round++) for (const g of [0, 4]) for (const [a, b] of PAIRS[round]) fixtures.push({ a: g + a, b: g + b, stage: "group", round, played: false, ga: 0, gb: 0 });
  return { v: 1, seed, level, teams, fixtures, stage: "group", round: 0, champion: -1, out: false };
}

/** A loaded cup, or null if it doesn't look like one. */
export function readCup(o: unknown): Cup | null {
  const c = o as Cup;
  if (!c || c.v !== 1 || !Array.isArray(c.teams) || c.teams.length !== 8 || !Array.isArray(c.fixtures)) return null;
  if (!["group", "semi", "final", "done"].includes(c.stage)) return null;
  return c;
}

export function table(c: Cup, group: number): Row[] {
  const rows: Row[] = [];
  for (let t = group * 4; t < group * 4 + 4; t++) rows.push({ t, p: 0, w: 0, d: 0, l: 0, gf: 0, ga: 0, pts: 0 });
  const row = (t: number) => rows[t - group * 4];
  for (const f of c.fixtures) {
    if (f.stage !== "group" || !f.played || groupOf(f.a) !== group) continue;
    const A = row(f.a), B = row(f.b);
    A.p++; B.p++; A.gf += f.ga; A.ga += f.gb; B.gf += f.gb; B.ga += f.ga;
    if (f.ga > f.gb) { A.w++; B.l++; A.pts += 3; } else if (f.ga < f.gb) { B.w++; A.l++; B.pts += 3; } else { A.d++; B.d++; A.pts++; B.pts++; }
  }
  return rows.sort((x, y) => y.pts - x.pts || (y.gf - y.ga) - (x.gf - x.ga) || y.gf - x.gf || c.teams[y.t].rating - c.teams[x.t].rating || x.t - y.t);
}

/** Your next match, if the cup is still going for you. */
export function nextFix(c: Cup): number {
  if (c.out || c.stage === "done") return -1;
  return c.fixtures.findIndex((f) => !f.played && (c.teams[f.a].me || c.teams[f.b].me));
}

/** Goals for a simulated match: Poisson-ish from the ratings. */
export function simScore(ra: number, rb: number, rand: () => number): [number, number] {
  const pois = (lam: number) => { let k = 0, p = Math.exp(-lam), s = p; const u = rand(); while (u > s && k < 9) { k++; p *= lam / k; s += p; } return k; };
  const d = ra - rb;
  return [pois(Math.max(0.3, 1.5 + 1.8 * d)), pois(Math.max(0.3, 1.5 - 1.8 * d))];
}
function simPens(ra: number, rb: number, rand: () => number): [number, number] {
  let a = 0, b = 0;
  for (let i = 0; i < 5; i++) { if (rand() < 0.72 + 0.1 * (ra - rb)) a++; if (rand() < 0.72 + 0.1 * (rb - ra)) b++; }
  while (a === b) { if (rand() < 0.72) a++; if (rand() < 0.72) b++; }
  return [a, b];
}

/** Winner of a played knock-out fixture. */
export const winner = (f: Fix): number => (f.ga > f.gb ? f.a : f.ga < f.gb ? f.b : (f.pa ?? 0) > (f.pb ?? 0) ? f.a : f.b);

/**
 * Enters your result, simulates the other matches of the same round and moves the cup on when the round is
 * complete (into the semis, the final, or done). Returns the cup (mutated).
 */
export function report(c: Cup, i: number, ga: number, gb: number, pens?: [number, number]): Cup {
  const f = c.fixtures[i];
  if (!f || f.played) return c;
  Object.assign(f, { played: true, ga, gb });
  if (pens) { f.pa = pens[0]; f.pb = pens[1]; }
  simulateRound(c, f.stage, f.round);
  advance(c);
  return c;
}

function simulateRound(c: Cup, stage: Stage, round: number): void {
  const rand = seeded(c.seed * 31 + c.fixtures.filter((x) => x.played).length * 7919 + round);
  for (const f of c.fixtures) {
    if (f.played || f.stage !== stage || f.round !== round) continue;
    if (c.teams[f.a].me || c.teams[f.b].me) continue;
    const [ga, gb] = simScore(c.teams[f.a].rating, c.teams[f.b].rating, rand);
    Object.assign(f, { played: true, ga, gb });
    if (stage !== "group" && ga === gb) { const [pa, pb] = simPens(c.teams[f.a].rating, c.teams[f.b].rating, rand); f.pa = pa; f.pb = pb; }
  }
}

function advance(c: Cup): void {
  for (;;) {
    const open = c.fixtures.filter((f) => !f.played && f.stage === c.stage && f.round === c.round);
    if (open.length) {
      // only simulated matches left in this round (you are out): play them
      if (open.every((f) => !c.teams[f.a].me && !c.teams[f.b].me)) { simulateRound(c, c.stage, c.round); continue; }
      return;
    }
    if (c.stage === "group" && c.round < 2) { c.round++; continue; }
    if (c.stage === "group") {
      const A = table(c, 0), B = table(c, 1);
      c.fixtures.push({ a: A[0].t, b: B[1].t, stage: "semi", round: 0, played: false, ga: 0, gb: 0 });
      c.fixtures.push({ a: B[0].t, b: A[1].t, stage: "semi", round: 0, played: false, ga: 0, gb: 0 });
      if (A[0].t !== 0 && A[1].t !== 0) c.out = true;
      c.stage = "semi"; c.round = 0;
      continue;
    }
    if (c.stage === "semi") {
      const semis = c.fixtures.filter((f) => f.stage === "semi");
      const w = semis.map(winner);
      if (!c.out && !w.includes(0)) c.out = true;
      c.fixtures.push({ a: w[0], b: w[1], stage: "final", round: 0, played: false, ga: 0, gb: 0 });
      c.stage = "final"; c.round = 0;
      continue;
    }
    if (c.stage === "final") {
      const f = c.fixtures.find((x) => x.stage === "final")!;
      c.champion = winner(f);
      if (c.champion !== 0) c.out = true;
      c.stage = "done";
    }
    return;
  }
}

/** How strong a club's bots are for this cup: the chosen level (0 easy … 2 hard) nudged by the club and the stage. */
export function strength(c: Cup, team: number, stage: Stage): number {
  const bump = stage === "final" ? 0.35 : stage === "semi" ? 0.2 : 0;
  return Math.max(0, Math.min(2, c.level + (c.teams[team].rating - 0.5) * 1.4 + bump));
}
