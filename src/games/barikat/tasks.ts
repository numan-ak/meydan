// Worker tasks for Barikat.
import { search } from "./ai";

type Handler = (data: any, progress: (d: unknown) => void) => unknown;

export const barikatTasks: Record<string, Handler> = {
  "barikat.search": (d, progress) => search(d.state, { ms: d.ms, maxDepth: d.maxDepth, noise: d.noise, seed: d.seed, rootWidth: d.rootWidth, width: d.width }, progress),
};
