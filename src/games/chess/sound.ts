// Chess with weighted, felt-based boxwood pieces on a wooden board: a soft slide, a "thock" (heavier
// pieces lower), a capture with the two pieces knocking and the taken one set aside. See core/foley-table.ts.
import { soundLab, soundOn } from "../../core/sfx";
import { CHESS, makeBank } from "../../core/foley-table";

const b = makeBank(soundLab.kit, soundOn, CHESS);
/** piece type 1..6 (P N B R Q K) → light / medium / heavy */
const w = (type: number) => (type <= 1 ? "L" : type >= 5 ? "H" : "M");
export const chessS = {
  warm: b.warm,
  /** slid: the piece glides (~0.2 s, the board's animation) before it is set down */
  move: (type: number, slid: boolean, pan = 0) => b.play(`ch.${slid ? "slide" : "set"}${w(type)}`, 0.6, { pan, gap: 50 }),
  capture: (pan = 0) => b.play("ch.capture", 0.65, { pan, gap: 80 }),
  castle: (pan = 0) => b.play("ch.castle", 0.6, { pan, gap: 80 }),
  promo: (pan = 0) => b.play("ch.promo", 0.6, { pan, gap: 80 }),
};
