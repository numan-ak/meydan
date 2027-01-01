// Gold Rush worker tasks: checking that a workshop level can be completed.
import { solve } from "./ai";
import { decode } from "./engine";

type Handler = (data: any, progress: (d: unknown) => void) => unknown;

export const altinTasks: Record<string, Handler> = {
  "altin.solve": (d: { code: string }) => {
    const lv = decode(d.code);
    if (!lv) return { ok: false, cmds: [], cells: [], ticks: 0, nodes: 0, why: "code" };
    return solve(lv, 600_000);
  },
};
