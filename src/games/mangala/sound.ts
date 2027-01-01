// Mangala with glass beads in a carved wooden board: a handful scooped up (rattle grows with the count),
// each bead dropped into a pit (woody "tok" when the pit is empty, a glassy clink on other beads), and
// captures poured into the store. See core/foley-table.ts.
import { soundLab, soundOn } from "../../core/sfx";
import { MANGALA, makeBank } from "../../core/foley-table";

const b = makeBank(soundLab.kit, soundOn, MANGALA);
export const mangalaS = {
  warm: b.warm,
  /** n beads picked up */
  pick: (n: number, pan = 0, when = 0) => b.play(`mg.pick${n <= 1 ? 1 : n <= 4 ? 2 : n <= 9 ? 3 : 4}`, 0.5, { pan, gap: 60, when }),
  /** one bead dropped into a pit that held `under` beads before */
  drop: (under: number, store: boolean, pan = 0) => b.play(`mg.${store ? "store" : "drop"}${under === 0 ? 0 : under <= 3 ? 1 : 2}`, 0.5, { pan, gap: 30, vary: 0.05 }),
  /** n beads poured into a store */
  pour: (n: number, pan = 0, when = 0) => b.play(`mg.pour${n <= 4 ? 1 : n <= 9 ? 2 : 3}`, 0.55, { pan, gap: 120, when }),
};
