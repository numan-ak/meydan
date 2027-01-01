// Amiral Battı: the guns and the shells, not sonar pings. A distant naval gun, the incoming whistle, then a
// splash with droplets falling back (miss), an explosion with the hull plate ringing and debris (hit), or
// the hull groaning, creaking and sinking with bubbles (sunk). See core/foley-table.ts.
import { soundLab, soundOn } from "../../core/sfx";
import { AMIRAL, makeBank } from "../../core/foley-table";

const b = makeBank(soundLab.kit, soundOn, AMIRAL);
export const amiralS = {
  warm: b.warm,
  fire: (pan = 0) => b.play("am.fire", 0.45, { pan: pan * 0.5, gap: 120 }),
  /** r: 0 miss, 1 hit, 2 sunk; the shell arrives ~0.6 s later */
  result: (r: number, pan = 0) => b.play(r === 0 ? "am.miss" : r === 1 ? "am.hit" : "am.sunk", r === 0 ? 0.5 : 0.6, { pan, gap: 150, vary: 0.04 }),
};
