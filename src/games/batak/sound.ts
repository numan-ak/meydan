// Batak with a real deck on a cloth: riffle shuffle and bridge, dealing flicks, cards snapped onto the
// felt, the trick swept in, the trump turned over. See core/foley-table.ts.
import { soundLab, soundOn } from "../../core/sfx";
import { BATAK, makeBank, seatPan } from "../../core/foley-table";

const b = makeBank(soundLab.kit, soundOn, BATAK);
let lastShuffle = -1e9;
export const batakS = {
  warm: b.warm,
  /** a card played by seat rel (0 me, 1 right, 2 across, 3 left); it lands ~0.3 s later */
  play: (rel: number) => b.play("bt.play", rel === 0 ? 0.6 : 0.45, { pan: seatPan(rel), gap: 60 }),
  /** the trick gathered (after the fourth card has been seen) */
  sweep: (rel: number, when = 0.9) => b.play("bt.sweep", 0.45, { pan: seatPan(rel) * 0.6, when, gap: 300 }),
  /** trump revealed: a card turned over */
  flip: () => b.play("bt.flip", 0.45, { gap: 200 }),
  /** picking a card up out of the fan */
  lift: () => b.play("bt.lift", 0.3, { gap: 40 }),
  /** riffle, bridge and square the deck (after a hand, or before the first) */
  shuffle: (when = 0) => { lastShuffle = performance.now() + when * 1000; b.play("bt.shuffle", 0.5, { when, gap: 1500, vary: 0.01 }); },
  /** a new hand dealt; shuffles first unless the deck was just shuffled */
  deal: () => {
    const fresh = performance.now() - lastShuffle < 20000;
    if (!fresh) batakS.shuffle();
    b.play("bt.deal", 0.45, { when: fresh ? 0 : 1.6, gap: 1000, vary: 0.01 });
  },
};
