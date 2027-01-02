// King tasks for the AI worker: choosing the game, choosing a card and the console's reading of the table.
import { choosePlay, evalChoice, readTable, type Knowledge, type Level } from "./ai";
import type { Card, Contract } from "./engine";

type Handler = (data: any, progress: (d: unknown) => void) => unknown;

export const kingTasks: Record<string, Handler> = {
  "king.choose": (d: { hand: Card[]; allow: Contract[]; level: Level; seed?: number }) => evalChoice(d.hand, d.allow, d.level, d.seed),
  "king.play": (d: { k: Knowledge; level: Level; seed?: number }, progress) => choosePlay(d.k, d.level, d.seed, progress),
  "king.read": (d: { k: Knowledge }) => readTable(d.k),
};
