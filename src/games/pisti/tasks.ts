// Pişti tasks for the AI worker: the bots' card choice and the console's counting.
import { choosePlay, readTable, type Knowledge, type Level } from "./ai";

type Handler = (data: any, progress: (d: unknown) => void) => unknown;

export const pistiTasks: Record<string, Handler> = {
  "pisti.play": (d: { k: Knowledge; level: Level; seed?: number }) => choosePlay(d.k, d.level, d.seed),
  "pisti.read": (d: { k: Knowledge }) => readTable(d.k),
};
