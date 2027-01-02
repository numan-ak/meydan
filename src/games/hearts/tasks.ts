// Hearts tasks for the AI worker: passing, choosing a card and the console's reading of the table.
import { choosePlay, evalPass, readTable, type Knowledge, type Level } from "./ai";
import type { Card, Dir } from "./engine";

type Handler = (data: any, progress: (d: unknown) => void) => unknown;

export const heartsTasks: Record<string, Handler> = {
  "hearts.pass": (d: { hand: Card[]; me: number; dir: Dir; level: Level; seed?: number }) => evalPass(d.hand, d.me, d.dir, d.level, d.seed),
  "hearts.play": (d: { k: Knowledge; level: Level; seed?: number }, progress) => choosePlay(d.k, d.level, d.seed, progress),
  "hearts.read": (d: { k: Knowledge }) => readTable(d.k),
};
