// Connect Four: a polypropylene disc zips into the slot, brushes down the column and lands (on the
// bottom bar or another disc) in the hollow plastic frame, timed to the drop animation; at a new game
// the bottom bar is pulled and the discs clatter out onto the table. See core/foley-table.ts.
import { soundLab, soundOn } from "../../core/sfx";
import { CONNECT4, makeBank } from "../../core/foley-table";

const b = makeBank(soundLab.kit, soundOn, CONNECT4);
export const c4S = {
  warm: b.warm,
  /** row 0 = top … 5 = bottom (the fall, and so the landing time and strength, follow it) */
  drop: (row: number, pan = 0) => b.play(`c4.drop${Math.max(0, Math.min(5, row))}`, 0.6, { pan, gap: 60, vary: 0.02 }),
  /** the board emptied with `n` discs in it */
  release: (n: number) => { if (n > 0) b.play(n < 14 ? "c4.releaseS" : "c4.releaseL", 0.5, { gap: 1200, vary: 0.02 }); },
};
