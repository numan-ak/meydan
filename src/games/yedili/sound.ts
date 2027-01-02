// Pis Yedili's sounds on the shared kit (recipes in foley.ts).
import { soundLab, soundOn } from "../../core/sfx";
import { makeBank, seatPan } from "../../core/foley-table";
import { YEDILI } from "./foley";

const b = makeBank(soundLab.kit, soundOn, YEDILI);
let lastShuffle = -1e9;
export const yediliS = {
  warm: b.warm,
  play: (rel: number) => b.play("ye.play", rel === 0 ? 0.6 : 0.45, { pan: seatPan(rel), gap: 60 }),
  seven: (rel: number) => b.play("ye.seven", 0.55, { pan: seatPan(rel), when: 0.28, gap: 120 }),
  lift: () => b.play("ye.lift", 0.3, { gap: 40 }),
  flip: () => b.play("ye.flip", 0.45, { gap: 200 }),
  draw: (rel: number) => b.play("ye.draw", rel === 0 ? 0.55 : 0.4, { pan: seatPan(rel), gap: 80 }),
  take: (rel: number, n: number) => b.play(n >= 4 ? "ye.take4" : "ye.take2", 0.5, { pan: seatPan(rel), gap: 300 }),
  knock: (rel: number) => b.play("ye.knock", 0.45, { pan: seatPan(rel), gap: 200 }),
  out: () => b.play("ye.out", 0.55, { when: 0.28, gap: 800 }),
  shuffle: (when = 0) => { lastShuffle = performance.now() + when * 1000; b.play("ye.shuffle", 0.5, { when, gap: 1500, vary: 0.01 }); },
  deal: () => {
    const sh = performance.now() - lastShuffle >= 20000;
    if (sh) yediliS.shuffle();
    b.play("ye.deal", 0.45, { when: sh ? 1.6 : 0, gap: 1000, vary: 0.01 });
  },
};
