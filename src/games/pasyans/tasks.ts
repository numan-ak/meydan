// Pasyans tasks for the AI worker: the solver, the players and the search for a winnable deal.
import { deal, type Opts, type St } from "./engine";
import { choose, flat, solve, type Level } from "./solver";

type Handler = (data: any, progress: (d: unknown) => void) => unknown;

export interface Found { seed: number; status: "win" | "unknown"; len: number; nodes: number; tried: number }

/** Deals seed, seed+1, … until the solver proves one winnable (or gives up after a few). */
export function findWinnable(o: Opts, seed: number, progress?: (d: unknown) => void): Found {
  const spider = o.kind === "s";
  const tries = spider ? (o.suits === 4 ? 3 : 6) : 14;
  const budget = spider ? (o.suits === 4 ? 40000 : 90000) : 30000;
  let nodes = 0;
  for (let i = 0; i < tries; i++) {
    const sd = (seed + i * 7919) >>> 0;
    const r = solve(deal(o, sd), { nodes: budget });
    nodes += r.nodes;
    progress?.({ tried: i + 1, nodes });
    if (r.status === "win") return { seed: sd, status: "win", len: r.len, nodes, tried: i + 1 };
  }
  return { seed: seed >>> 0, status: "unknown", len: 0, nodes, tried: tries };
}

export const pasyansTasks: Record<string, Handler> = {
  "pasyans.solve": (d: { s: St; nodes?: number; ms?: number; prove?: boolean }, progress) => {
    const r = solve(d.s, { nodes: d.nodes ?? 300000, ms: d.ms ?? 8000, prove: d.prove ?? true, progress });
    return { status: r.status, line: flat(r.edges), len: r.len, nodes: r.nodes, ms: r.ms, best: r.best };
  },
  "pasyans.choose": (d: { s: St; level: Level; seed: number; seen?: number[] }, progress) => choose(d.s, d.level, d.seed, d.seen ?? [], progress),
  "pasyans.find": (d: { o: Opts; seed: number }, progress) => findWinnable(d.o, d.seed, progress),
};
