// Pişti's sounds on the shared kit (recipes in foley.ts).
import { soundLab, soundOn } from "../../core/sfx";
import { makeBank, seatPan } from "../../core/foley-table";
import { PISTI } from "./foley";

const b = makeBank(soundLab.kit, soundOn, PISTI);
let lastShuffle = -1e9;
export const pistiS = {
  warm: b.warm,
  /** a card played by seat rel (0 me, 1 right, 2 across, 3 left); lands ~0.3 s later */
  play: (rel: number) => b.play("pi.play", rel === 0 ? 0.6 : 0.45, { pan: seatPan(rel), gap: 60 }),
  lift: () => b.play("pi.lift", 0.3, { gap: 40 }),
  flip: () => b.play("pi.flip", 0.45, { gap: 200 }),
  /** the pile raked in by seat rel; big for a fat pile */
  take: (rel: number, n: number, when = 0.35) => b.play(n >= 8 ? "pi.takebig" : "pi.take", 0.5, { pan: seatPan(rel) * 0.6, when, gap: 250 }),
  pisti: (vale: boolean, when = 0.3) => b.play(vale ? "pi.vale" : "pi.pisti", 0.55, { when, gap: 600, vary: 0.02 }),
  shuffle: (when = 0) => { lastShuffle = performance.now() + when * 1000; b.play("pi.shuffle", 0.5, { when, gap: 1500, vary: 0.01 }); },
  deal: (fresh = false) => {
    const sh = !fresh && performance.now() - lastShuffle >= 20000;
    if (sh) pistiS.shuffle();
    b.play("pi.deal", 0.45, { when: sh ? 1.6 : 0, gap: 1000, vary: 0.01 });
  },
};
