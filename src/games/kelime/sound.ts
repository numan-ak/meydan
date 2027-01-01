// Kelime: soft keyboard taps (press and release; wide keys with a stabiliser rattle) and letter tiles
// flipping over onto the table; a wrong word rattles the row of tiles. See core/foley-table.ts.
import { soundLab, soundOn } from "../../core/sfx";
import { KELIME, makeBank } from "../../core/foley-table";

const b = makeBank(soundLab.kit, soundOn, KELIME);
export const kelimeS = {
  warm: b.warm,
  key: (pan = 0) => b.play("kl.key", 0.4, { pan, gap: 25, vary: 0.04 }),
  bigKey: () => b.play("kl.keyBig", 0.45, { gap: 40 }),
  /** col 0..4: each tile a little further right */
  flip: (col = 2) => b.play("kl.flip", 0.45, { pan: (col - 2) * 0.12, gap: 30, vary: 0.05 }),
  shake: () => b.play("kl.shake", 0.4, { gap: 250 }),
};
