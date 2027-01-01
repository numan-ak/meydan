// Mines as a field: a trowel into soil for a cell (a bigger dig with soil sliding away when a whole
// area opens), a flag stick pushed into the ground (and pulled out), and a buried mine going off with
// soil and stones raining down. See core/foley-table.ts.
import { soundLab, soundOn } from "../../core/sfx";
import { MINES, makeBank } from "../../core/foley-table";

const b = makeBank(soundLab.kit, soundOn, MINES);
export const minesS = {
  warm: b.warm,
  dig: (n: number, pan = 0) => b.play(n > 6 ? "mn.digBig" : "mn.dig", 0.5, { pan, gap: 60, vary: 0.05 }),
  flag: (on: boolean, pan = 0) => b.play(on ? "mn.flag" : "mn.unflag", 0.5, { pan, gap: 50 }),
  boom: (pan = 0) => b.play("mn.boom", 0.7, { pan: pan * 0.5, gap: 500 }),
};
