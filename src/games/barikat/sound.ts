// Barikat (Quoridor) in wood: turned pawns set down on the grooved board, thin wall slats slid into
// the grooves, the slat touched and turned in the fingers while choosing. See core/foley-table.ts.
import { soundLab, soundOn } from "../../core/sfx";
import { BARIKAT, makeBank } from "../../core/foley-table";

const b = makeBank(soundLab.kit, soundOn, BARIKAT);
export const barikatS = {
  warm: b.warm,
  pawn: (pan = 0) => b.play("bk.pawn", 0.6, { pan, gap: 50 }),
  wall: (pan = 0) => b.play("bk.wall", 0.6, { pan, gap: 80 }),
  touch: (pan = 0) => b.play("bk.touch", 0.35, { pan, gap: 70 }),
  turn: () => b.play("bk.turn", 0.4, { gap: 60 }),
};
