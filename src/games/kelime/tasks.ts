// Worker tasks for Kelime. Solvers are built once per dictionary and kept (the opener ranking is cached too).
import { Solver, type WL } from "./engine";

const solvers = new Map<string, Solver>();
const get = (wl: WL, uni: "a" | "all") => {
  const k = wl + uni;
  let s = solvers.get(k);
  if (!s) { s = new Solver(wl, uni); solvers.set(k, s); }
  return s;
};

export interface ReviewIn { wl: WL; uni?: "a" | "all"; rows: { w: string; c: number }[]; hard?: boolean; top?: number }
export interface SolveIn { wl: WL; uni?: "a" | "all"; answer: string; hard?: boolean }

export const kelimeTasks: Record<string, (data: any, progress: (d: unknown) => void) => unknown> = {
  /** The player's rows reviewed, plus what is left and the best next guesses. */
  "kelime.review": (d: ReviewIn) => {
    const t0 = performance.now();
    const s = get(d.wl, d.uni ?? "a");
    const steps = s.review(d.rows, !!d.hard);
    const rem = s.remaining(d.rows);
    const next = s.rank(rem, d.top ?? 8, !!d.hard && d.rows.length > 0);
    return { steps, rem: rem.length, sample: rem.slice(0, 24).map((i) => s.d.words[i]), next, ms: Math.round(performance.now() - t0) };
  },
  /** How the AI solves a word from scratch. */
  "kelime.solve": (d: SolveIn) => {
    const t0 = performance.now();
    const s = get(d.wl, d.uni ?? "a");
    return { steps: s.solve(d.answer, !!d.hard), ms: Math.round(performance.now() - t0) };
  },
};
