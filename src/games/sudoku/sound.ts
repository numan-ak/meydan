// Sudoku on paper: a pencil writing each digit (as many strokes as the digit has), tiny ticks for
// pencil notes, and a rubber eraser for clearing and undo. See core/foley-table.ts.
import { soundLab, soundOn } from "../../core/sfx";
import { SUDOKU, makeBank } from "../../core/foley-table";

const b = makeBank(soundLab.kit, soundOn, SUDOKU);
export const sudokuS = {
  warm: b.warm,
  write: (d: number, pan = 0) => b.play(`sd.d${Math.max(1, Math.min(9, d))}`, 0.55, { pan, gap: 40, vary: 0.04 }),
  note: (pan = 0) => b.play("sd.note", 0.45, { pan, gap: 30, vary: 0.06 }),
  erase: (pan = 0) => b.play("sd.erase", 0.5, { pan, gap: 120 }),
};
