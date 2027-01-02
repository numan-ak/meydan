// Pis Yedili tasks for the AI worker: the bots' move and the console's reading of the rivals.
import { choose, readTable, type Knowledge, type Level } from "./ai";

type Handler = (data: any, progress: (d: unknown) => void) => unknown;

export const yediliTasks: Record<string, Handler> = {
  "yedili.play": (d: { k: Knowledge; level: Level; seed?: number }) => choose(d.k, d.level, d.seed),
  "yedili.read": (d: { k: Knowledge }) => readTable(d.k),
};
