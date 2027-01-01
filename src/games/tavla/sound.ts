// Tavla in a wooden box: checkers slid and slapped down, a hit checker knocked onto the bar, bearing
// off into the tray, two dice shaken in the hand and thrown onto the board (bouncing and tumbling),
// and the box closed at the end. See core/foley-table.ts.
import { soundLab, soundOn } from "../../core/sfx";
import { TAVLA, makeBank } from "../../core/foley-table";

const b = makeBank(soundLab.kit, soundOn, TAVLA);
export const tavlaS = {
  warm: b.warm,
  move: (pan = 0) => b.play("tv.move", 0.6, { pan, gap: 50 }),
  hit: (pan = 0) => b.play("tv.hit", 0.65, { pan, gap: 80 }),
  off: (pan = 0) => b.play("tv.off", 0.55, { pan, gap: 50 }),
  dice: () => b.play("tv.dice", 0.6, { gap: 250, vary: 0.03 }),
  close: (when = 0) => b.play("tv.close", 0.5, { when, gap: 2000, vary: 0.01 }),
};
