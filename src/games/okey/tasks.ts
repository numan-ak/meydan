// Okey tasks for the AI worker: bot moves and the console's analysis, so phones never stutter.
import { botAct, coach, type Knowledge, type Level } from "./ai";
import type { Round } from "./engine";
import { botAct1, coach1, type View1 } from "./ai101";
import type { R1 } from "./engine101";

type Handler = (data: any, progress: (d: unknown) => void) => unknown;

export const okeyTasks: Record<string, Handler> = {
  "okey.bot": (d: { r: Round; s: number; level: Level }) => {
    const a = botAct(d.r, d.s, d.level);
    return a.a === "drop" || a.a === "finish" ? { a: a.a, t: a.t } : { a: a.a };
  },
  "okey.coach": (d: { k: Knowledge }) => coach(d.k),
  "okey.bot101": (d: { r: R1; s: number; level: Level }) => botAct1(d.r, d.s, d.level),
  "okey.coach101": (d: { v: View1 }) => coach1(d.v),
};
