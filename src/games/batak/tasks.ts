// Batak tasks for the AI worker: bids, card choice and the console's reading of the table.
import { choosePlay, evalBid, readTable, type Knowledge, type Level } from "./ai";
import type { Card } from "./engine";

type Handler = (data: any, progress: (d: unknown) => void) => unknown;

export const batakTasks: Record<string, Handler> = {
  "batak.bid": (d: { hand: Card[]; level: Level; seed?: number }) => evalBid(d.hand, d.level, d.seed),
  "batak.play": (d: { k: Knowledge; level: Level; seed?: number }, progress) => choosePlay(d.k, d.level, d.seed, progress),
  "batak.read": (d: { k: Knowledge }) => readTable(d.k, 160),
};
