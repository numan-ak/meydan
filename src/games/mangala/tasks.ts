// Worker tasks for Mangala. The endgame database is built on first use and kept for the life of the worker.
import { dbReady, endDB, search, DB_STONES } from "./ai";

type Handler = (data: any, progress: (d: unknown) => void) => unknown;

const ensureDB = (progress: (d: unknown) => void) => {
  if (dbReady()) return endDB();
  progress({ phase: "db", done: 0, total: 1, n: DB_STONES });
  return endDB((done, total) => progress({ phase: "db", done, total, n: DB_STONES }));
};

export const mangalaTasks: Record<string, Handler> = {
  "mangala.db": (_d, progress) => { const db = ensureDB(progress); return { n: db.n, size: db.size, ms: db.ms }; },
  "mangala.search": (d, progress) => {
    if (d.useDB) ensureDB(progress);
    return search(d.b, d.side, { ms: d.ms, maxDepth: d.maxDepth, useDB: d.useDB, noise: d.noise, seed: d.seed }, (r) => progress({ phase: "search", ...r }));
  },
};
