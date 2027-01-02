// The card table's sounds for King and Hearts: the Batak deck and cloth (riffle and bridge, dealing flicks,
// cards snapped onto the felt, the trick swept in) from core/foley-table.ts, plus three of their own in
// foley.ts (passing three cards, a heavy sweep of penalty cards, fanning the received cards into the hand).
import { soundLab, soundOn } from "../../core/sfx";
import { BATAK, makeBank, seatPan } from "../../core/foley-table";
import { CARD_FX } from "./foley";

const b = makeBank(soundLab.kit, soundOn, { ...BATAK, ...CARD_FX });
let lastShuffle = -1e9;
export const cardS = {
  warm: b.warm,
  /** a card played by seat rel (0 me, 1 right, 2 across, 3 left); it lands ~0.3 s later */
  play: (rel: number) => b.play("bt.play", rel === 0 ? 0.6 : 0.45, { pan: seatPan(rel), gap: 60 }),
  /** the trick gathered; heavier when it holds penalty cards */
  sweep: (rel: number, heavy: boolean, when = 0.9) => b.play(heavy ? "kg.take" : "bt.sweep", 0.45, { pan: seatPan(rel) * 0.6, when, gap: 300 }),
  /** a game named: a card turned over (trump shown) */
  flip: () => b.play("bt.flip", 0.45, { gap: 200 }),
  lift: () => b.play("bt.lift", 0.3, { gap: 40 }),
  /** three cards pushed to a neighbour */
  pass: (rel: number) => b.play("kg.pass", 0.5, { pan: seatPan(rel) * 0.7, gap: 400 }),
  /** the received cards fanned into the hand */
  fan: (when = 0) => b.play("kg.fan", 0.45, { when, gap: 600 }),
  shuffle: (when = 0) => { lastShuffle = performance.now() + when * 1000; b.play("bt.shuffle", 0.5, { when, gap: 1500, vary: 0.01 }); },
  deal: () => {
    const fresh = performance.now() - lastShuffle < 20000;
    if (!fresh) cardS.shuffle();
    b.play("bt.deal", 0.45, { when: fresh ? 0 : 1.6, gap: 1000, vary: 0.01 });
  },
};
