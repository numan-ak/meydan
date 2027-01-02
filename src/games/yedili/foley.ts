// Pis Yedili's sound recipes (pure, measured in tests).
// Pis Yedili at the café table: the Batak deck and cloth (core/foley-table.ts) plus this game's own moves.
// - draw: a card slid off the top of the stock (paper-on-paper friction, the edge leaving the deck) and
//   snapped into the hand;
// - take: the 7s' punishment, two or four (or more) cards pulled one after another;
// - seven: the 7 slapped down hard (broad paper burst, strong table thump through the cloth);
// - knock: passing by rapping the knuckles twice on the table top (short-contact strikes of its modes);
// - out: the last card slapped down and the table's "ooh" (the voiced /u/ crowd from Pişti's sound).
import { BATAK, finish, noise, strike, type Def, type Tape } from "../../core/foley-table";
import { TABLE, between, clickEnv, decay, hump, ooh, variants } from "../pisti/foley";

function pull(tp: Tape, t: number, g: number) {
  noise(tp, t, 0.07, 0.2 * g, hump(1.2), [["bp", [3300, 2400], 0.8]], [140, 0.55]); // off the top of the stock
  noise(tp, t + 0.065, 0.003, 0.5 * g, decay(5), [["hp", 2800], ["bp", 4300, 1.1]]); // the edge leaves the deck
  noise(tp, t + 0.16, 0.05, 0.16 * g, hump(1), [["bp", 2800, 0.8]], [120, 0.5]); // slid in among the others
  noise(tp, t + 0.2, 0.003, 0.3 * g, decay(5), [["hp", 2500]]);
}
function slap(tp: Tape, t: number, g: number) {
  noise(tp, t, 0.02, g, clickEnv, [["bp", 1500, 0.4], ["lp", 7000]]);
  noise(tp, t, 0.005, 0.6 * g, decay(6), [["hp", 2500]]);
  strike(tp, t, TABLE, 0.85 * g, 0.0016, 0.05);
}

export const YEDILI: Record<string, Def> = {
  "ye.play": BATAK["bt.play"], "ye.lift": BATAK["bt.lift"], "ye.flip": BATAK["bt.flip"], "ye.deal": BATAK["bt.deal"], "ye.shuffle": BATAK["bt.shuffle"],
  "ye.draw": { loud: -21, s: variants(3, 61, (T, r) => { const tp = T(0.35); pull(tp, 0, between(r, 0.85, 1)); return finish(tp); }) },
  "ye.take2": { loud: -20, s: variants(2, 62, (T, r) => { const tp = T(0.75); pull(tp, 0, 1); pull(tp, 0.3 + between(r, -0.02, 0.02), 0.9); return finish(tp); }) },
  "ye.take4": { loud: -20, s: variants(2, 63, (T, r) => { const tp = T(1.3); for (let k = 0; k < 4; k++) pull(tp, k * 0.27 + between(r, -0.02, 0.02), between(r, 0.75, 1)); return finish(tp); }) },
  "ye.seven": { loud: -16, s: variants(3, 64, (T, r) => { const tp = T(0.4); slap(tp, 0.003, between(r, 0.85, 1)); return finish(tp); }) },
  "ye.knock": { loud: -19, s: variants(3, 65, (T, r) => {
    const tp = T(0.35);
    for (const dt of [0, between(r, 0.11, 0.14)]) { strike(tp, dt, TABLE, between(r, 0.6, 0.8), 0.0007, 0.05, 0.8, 1.15); noise(tp, dt, 0.006, 0.15, decay(6), [["bp", 1900, 0.7]]); }
    return finish(tp);
  }) },
  "ye.out": { loud: -15, s: variants(2, 66, (T, r) => { const tp = T(1.2); slap(tp, 0, 1); ooh(tp, r, 0.14, 0.055, 5); return finish(tp, 0.2); }) },
};

