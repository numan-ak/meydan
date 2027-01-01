// Worker task: a chunk of self-play training on the hockey brain the page sends over.
import { seeded } from "../bomber/kit/rng";
import { train, type Brain } from "./brain";

type Handler = (data: any, progress: (d: unknown) => void) => unknown;

export const hokeyTasks: Record<string, Handler> = {
  "hokey.train": (d: { q: Float32Array; n: Uint16Array; episodes: number; count: number; exam: number; seed: number }) => {
    const brain: Brain = { q: d.q, n: d.n, episodes: d.episodes };
    const r = train(brain, d.count, seeded(d.seed), d.exam);
    return { ...r, q: brain.q, n: brain.n };
  },
};
