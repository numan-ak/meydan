// Okey on a café table: bakelite tiles clacking into the wooden rack, slid off the stack, set down on
// the cloth, the karıştırma (all 106 tiles swirled face down) at each new hand. See core/foley-table.ts.
import { soundLab, soundOn } from "../../core/sfx";
import { OKEY, makeBank, seatPan } from "../../core/foley-table";

const b = makeBank(soundLab.kit, soundOn, OKEY);
/** rel: seat relative to the viewer (0 me, 1 right, 2 across, 3 left): the others are further away. */
const at = (rel: number) => ({ pan: seatPan(rel), far: rel === 0 ? 1 : rel === 2 ? 0.55 : 0.7 });
export const okeyS = {
  warm: b.warm,
  /** a tile drawn from the pile into a rack (lands ~0.36 s later, when the flight ends) */
  draw: (rel: number) => { const a = at(rel); b.play("ok.draw", 0.55 * a.far, { pan: a.pan }); },
  /** the left discard taken */
  take: (rel: number) => { const a = at(rel); b.play("ok.take", 0.55 * a.far, { pan: a.pan }); },
  /** a tile thrown onto the cloth */
  discard: (rel: number) => { const a = at(rel); b.play("ok.discard", 0.6 * a.far, { pan: a.pan }); },
  show: (rel: number) => { const a = at(rel); b.play("ok.show", 0.5 * a.far, { pan: a.pan }); },
  /** the winning tile slapped down */
  finish: (rel: number) => { const a = at(rel); b.play("ok.finish", 0.7 * a.far, { pan: a.pan, gap: 400 }); },
  /** moving a tile along my rack */
  nudge: () => b.play("ok.nudge", 0.4, { gap: 50 }),
  /** lifting a tile (select) */
  lift: () => b.play("ok.lift", 0.3, { gap: 40 }),
  /** sorting the whole rack */
  sort: () => b.play("ok.sort", 0.45, { gap: 300 }),
  /** a new hand: the tiles swirled on the table, then the racks filling */
  shuffle: () => { b.play("ok.shuffle", 0.5, { gap: 1500, vary: 0.01 }); b.play("ok.sort", 0.3, { when: 1.5, gap: 0 }); },
};
