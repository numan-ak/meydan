// Worker tasks for Amiral Battı.
import { aim } from "./ai";

export const amiralTasks: Record<string, (data: any, progress: (d: unknown) => void) => unknown> = {
  "amiral.aim": (d) => aim(d.board, d.level),
};
