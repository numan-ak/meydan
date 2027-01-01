// Dama with flat wooden discs (no felt): a short slide and a bright "tak"; a capture hop, the taken disc
// tossed onto the table where it wobbles to a stop; crowning stacks a second disc. See core/foley-table.ts.
import { soundLab, soundOn } from "../../core/sfx";
import { DAMA, makeBank } from "../../core/foley-table";

const b = makeBank(soundLab.kit, soundOn, DAMA);
export const damaS = {
  warm: b.warm,
  move: (pan = 0) => b.play("dm.move", 0.6, { pan, gap: 50 }),
  hop: (pan = 0) => b.play("dm.hop", 0.6, { pan, gap: 120 }),
  crown: (pan = 0) => b.play("dm.crown", 0.5, { pan, when: 0.08, gap: 100 }),
};
