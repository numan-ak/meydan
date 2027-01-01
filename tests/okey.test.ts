import { describe, expect, it } from "vitest";
import {
  act, arrange, arrangePairs, book, canShow, coverage, deal, finishes, handLoss, kindAt, kindOf, leftTop, newMatch, okeyOf,
  pairCount, toCounts, winKind, type Round, type Tile,
} from "../src/games/okey/engine";
import { botAct, chooseDiscard, chooseDraw, danger, knowledge, model, value } from "../src/games/okey/ai";

// colours: 0 red, 1 blue, 2 black, 3 yellow. A tile id for colour c, number n, copy 0/1.
const T = (c: number, n: number, copy = 0): Tile => kindAt(c, n) + 52 * copy;
const FJ = 104, FJ2 = 105;
// okey = red 5 when the indicator is red 4
const OK = kindAt(0, 5);
const W = T(0, 5), W2 = T(0, 5, 1); // the two real okeys (wild)

describe("okey tiles", () => {
  it("106 tiles, okey is the next number of the indicator's colour, 13 wraps to 1", () => {
    const r = deal(0, Math.random);
    const all = [...r.racks.flat(), ...r.pile, r.indicator];
    expect(all.length).toBe(106);
    expect(new Set(all).size).toBe(106);
    expect(okeyOf(kindAt(2, 4))).toBe(kindAt(2, 5));
    expect(okeyOf(kindAt(3, 13))).toBe(kindAt(3, 1));
  });
  it("deals 15 to the first player and 14 to the others, 48 left in the pile", () => {
    for (let f = 0; f < 4; f++) {
      const r = deal(f, Math.random);
      expect(r.racks.map((x) => x.length)).toEqual([0, 1, 2, 3].map((s) => (s === f ? 15 : 14)));
      expect(r.pile.length).toBe(48);
      expect(kindOf(r.indicator) === 52).toBe(false);
      expect(r.turn).toBe(f);
      expect(r.phase).toBe("discard");
    }
  });
});

describe("hand evaluation", () => {
  it("runs and sets cover a 14-tile winning hand", () => {
    const hand = [T(1, 1), T(1, 2), T(1, 3), T(1, 4), T(2, 7), T(1, 7), T(3, 7), T(0, 9), T(0, 10), T(0, 11), T(3, 2), T(2, 2), T(0, 2), T(1, 2, 1)];
    expect(winKind(hand, OK)).toBe("run");
  });
  it("12-13-1 is a run but 13-1-2 is not", () => {
    const base = [T(1, 4), T(1, 5), T(1, 6), T(2, 4), T(2, 5), T(2, 6), T(3, 8), T(3, 9), T(3, 10), T(3, 11), T(2, 10), T(2, 11)];
    const a = [...base, T(2, 12), T(2, 13), T(2, 1)].slice(0, 15);
    // 15 tiles: drop the 2-10 and 2-11 to make 14
    const h1 = [T(1, 4), T(1, 5), T(1, 6), T(2, 4), T(2, 5), T(2, 6), T(3, 8), T(3, 9), T(3, 10), T(3, 11), T(2, 12), T(2, 13), T(2, 1), T(3, 12)];
    expect(winKind(h1, OK)).toBe("run");
    const h2 = [T(1, 4), T(1, 5), T(1, 6), T(2, 4), T(2, 5), T(2, 6), T(3, 8), T(3, 9), T(3, 10), T(3, 11), T(2, 13), T(2, 1), T(2, 2), T(3, 12)];
    expect(winKind(h2, OK)).toBe("");
    expect(a.length).toBe(15);
  });
  it("a set needs different colours; 3 or 4 tiles", () => {
    const set3 = toCounts([T(0, 8), T(1, 8), T(2, 8)], OK);
    expect(coverage(set3)).toBe(3);
    const dup = toCounts([T(0, 8), T(0, 8, 1), T(2, 8)], OK);
    expect(coverage(dup)).toBe(0);
    const set4 = toCounts([T(0, 8), T(1, 8), T(2, 8), T(3, 8)], OK);
    expect(coverage(set4)).toBe(4);
  });
  it("the okey is wild in runs and sets", () => {
    expect(coverage(toCounts([T(1, 9), W, T(1, 11)], OK))).toBe(3);
    expect(coverage(toCounts([T(1, 9), T(2, 9), W], OK))).toBe(3);
    expect(coverage(toCounts([T(3, 13), W, W2], OK))).toBe(3);
    // two okeys plus one tile, and an okey extending a run
    const hand = [T(1, 1), T(1, 2), T(1, 3), W, T(2, 7), T(1, 7), T(3, 7), T(0, 9), T(0, 10), T(0, 11), T(3, 2), T(2, 2), T(0, 2), W2];
    expect(winKind(hand, OK)).toBe("run");
  });
  it("the false joker plays as the okey's face (red 5), not as a wild", () => {
    expect(coverage(toCounts([T(0, 3), T(0, 4), FJ], OK))).toBe(3); // red 3-4-5
    expect(coverage(toCounts([T(1, 3), T(1, 4), FJ], OK))).toBe(0); // not blue 5
    expect(coverage(toCounts([T(1, 5), T(2, 5), FJ], OK))).toBe(3); // set of 5s with red 5
    expect(coverage(toCounts([T(0, 6), T(0, 7), FJ, FJ2], OK))).toBe(3); // both are red 5: only one fits
  });
  it("finds the best partial arrangement", () => {
    const hand = [T(1, 1), T(1, 2), T(1, 3), T(2, 7), T(1, 7), T(0, 12), T(3, 4), T(2, 9), T(2, 10), T(2, 11), T(2, 12), T(0, 1), T(3, 13), T(1, 13)];
    const a = arrange(hand, OK);
    expect(a.cov).toBe(7);
    expect(a.melds.length).toBe(2);
    expect(a.rest.length).toBe(7);
    expect([...a.melds.flat(), ...a.rest].sort((x, y) => x - y)).toEqual(hand.slice().sort((x, y) => x - y));
  });
  it("prefers the split that uses every tile (a 4-run plus a set beats a greedy 5-run)", () => {
    // blue 3-4-5-6-7 and 7s in red/yellow: best is 3-4-5-6 + 7-7-7
    const c = toCounts([T(1, 3), T(1, 4), T(1, 5), T(1, 6), T(1, 7), T(0, 7), T(3, 7)], OK);
    expect(coverage(c)).toBe(7);
  });
  it("seven pairs; an okey pairs with anything", () => {
    const p = [T(0, 1), T(0, 1, 1), T(1, 3), T(1, 3, 1), T(2, 9), T(2, 9, 1), T(3, 4), T(3, 4, 1), T(0, 8), T(0, 8, 1), T(1, 12), T(1, 12, 1), T(2, 2), W];
    expect(pairCount(toCounts(p, OK))).toBe(7);
    expect(winKind(p, OK)).toBe("pairs");
    const notPair = [...p.slice(0, 12), T(2, 2), T(2, 3)];
    expect(winKind(notPair, OK)).toBe("");
    expect(arrangePairs(p, OK).pairs.length).toBe(7);
  });
  it("finishes() lists the discards that leave a winning hand", () => {
    const rack = [T(1, 1), T(1, 2), T(1, 3), T(1, 4), T(2, 7), T(1, 7), T(3, 7), T(0, 9), T(0, 10), T(0, 11), T(3, 2), T(2, 2), T(0, 2), T(1, 2, 1), T(3, 11)];
    const f = finishes(rack, OK);
    expect(f.map((x) => x.tile)).toContain(T(3, 11));
    // throwing the okey to finish
    const rack2 = [...rack.slice(0, 14), W];
    expect(finishes(rack2, OK).some((x) => x.tile === W)).toBe(true);
  });
  it("is exact on random hands: every reported arrangement is made of valid melds", () => {
    let seed = 7;
    const rng = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let g = 0; g < 200; g++) {
      const r = deal(0, rng);
      const a = arrange(r.racks[1], r.okey);
      expect(a.melds.flat().length).toBe(a.cov);
      for (const m of a.melds) expect(coverage(toCounts(m, r.okey))).toBe(m.length);
    }
  });
});

describe("okey round", () => {
  const setup = (): Round => {
    const r = deal(0, Math.random);
    return r;
  };
  it("turn order: discard to the right, the next player draws or takes it", () => {
    const r = setup();
    const t = r.racks[0][0];
    expect(act(r, 1, { a: "drop", t: r.racks[1][0] })).toBe("turn");
    expect(act(r, 0, { a: "pile" })).toBe("phase");
    expect(act(r, 0, { a: "drop", t })).toBe("");
    expect(r.turn).toBe(1);
    expect(leftTop(r, 1)).toBe(t);
    expect(act(r, 1, { a: "left" })).toBe("");
    expect(r.racks[1].includes(t)).toBe(true);
    expect(r.racks[1].length).toBe(15);
    expect(act(r, 1, { a: "drop", t: r.racks[1][0] })).toBe("");
    const before = r.pile.length;
    expect(act(r, 2, { a: "pile" })).toBe("");
    expect(r.pile.length).toBe(before - 1);
  });
  it("finishing needs a winning hand; scoring doubles for an okey finish and seven pairs", () => {
    const r = setup();
    r.okey = OK;
    r.racks[0] = [T(1, 1), T(1, 2), T(1, 3), T(1, 4), T(2, 7), T(1, 7), T(3, 7), T(0, 9), T(0, 10), T(0, 11), T(3, 2), T(2, 2), T(0, 2), T(1, 2, 1), W];
    const keep = r.racks[0].slice();
    r.racks[0][14] = T(3, 13);
    expect(act(r, 0, { a: "finish", t: T(1, 1) })).toBe("nowin");
    expect(act(r, 0, { a: "finish", t: T(0, 9) })).toBe("nowin");
    r.racks[0] = keep;
    expect(act(r, 0, { a: "finish", t: W })).toBe("");
    expect(r.result!.okeyDiscard).toBe(true);
    expect(r.result!.loss).toEqual([0, 4, 4, 4]);
    expect(handLoss("run", false)).toBe(2);
    expect(handLoss("pairs", false)).toBe(4);
    expect(handLoss("pairs", true)).toBe(8);
    const m = newMatch();
    book(m, r);
    expect(m.scores).toEqual([20, 16, 16, 16]);
  });
  it("showing the indicator's twin costs every rival one point", () => {
    const r = setup();
    const twin = r.indicator < 52 ? r.indicator + 52 : r.indicator - 52;
    // put the twin in seat 0's rack
    for (const q of [r.pile, ...r.racks]) { const i = q.indexOf(twin); if (i >= 0) q.splice(i, 1); }
    r.racks[0][0] = twin;
    expect(canShow(r, 0)).toBe(twin);
    expect(act(r, 0, { a: "show" })).toBe("");
    expect(canShow(r, 0)).toBe(-1);
    r.result = { winner: -1, kind: "", okeyDiscard: false, finishTile: -1, loss: [0, 0, 0, 0], racks: [] };
    const m = newMatch();
    book(m, r);
    expect(m.scores).toEqual([20, 19, 19, 19]);
  });
  it("match length: everyone starts with the chosen points; the match ends at zero", () => {
    const m = newMatch(2, 10);
    expect(m.scores).toEqual([10, 10, 10, 10]);
    expect(m.start).toBe(10);
    expect(m.first).toBe(2);
    let over = false, hands = 0;
    while (!over && hands < 20) {
      const r = setup();
      r.result = { winner: 0, kind: "run", okeyDiscard: true, finishTile: -1, loss: [0, 4, 4, 4], racks: [] };
      over = book(m, r);
      hands++;
    }
    expect(hands).toBe(3); // 10 → 6 → 2 → −2
    expect(m.scores).toEqual([10, -2, -2, -2]);
    expect(newMatch().start).toBe(20);
  });
  it("the hand ends without a score when the pile runs out", () => {
    const r = setup();
    r.pile = [r.pile[0]];
    act(r, 0, { a: "drop", t: r.racks[0][0] });
    act(r, 1, { a: "pile" });
    act(r, 1, { a: "drop", t: r.racks[1][0] });
    expect(r.phase).toBe("over");
    expect(r.result!.winner).toBe(-1);
  });
});

describe("okey AI", () => {
  it("finishes when it can, with the okey when it can", () => {
    const r = deal(0, Math.random);
    r.okey = OK;
    r.racks[0] = [T(1, 1), T(1, 2), T(1, 3), T(1, 4), T(2, 7), T(1, 7), T(3, 7), T(0, 9), T(0, 10), T(0, 11), T(3, 2), T(2, 2), T(0, 2), T(1, 2, 1), W];
    const c = chooseDiscard(knowledge(r, 0), "hard");
    expect(c.finish).toBe(true);
    expect(c.tile).toBe(W);
  });
  it("never throws an okey when it isn't finishing, and throws the lone tile", () => {
    const r = deal(0, Math.random);
    r.okey = OK;
    r.racks[0] = [T(1, 1), T(1, 2), T(1, 3), T(2, 7), T(1, 7), T(3, 7), T(0, 9), T(0, 10), T(0, 11), T(3, 2), T(2, 2), T(0, 2), W, T(3, 10), T(2, 12)];
    for (const lv of ["normal", "hard"] as const) {
      const c = chooseDiscard(knowledge(r, 0), lv);
      expect(c.finish).toBe(false);
      expect(kindOf(c.tile) === OK).toBe(false);
      expect([T(3, 10), T(2, 12)]).toContain(c.tile);
    }
  });
  it("takes a discard that completes its hand", () => {
    const r = deal(3, Math.random);
    r.okey = OK;
    const need = T(3, 11);
    for (const q of [r.pile, ...r.racks]) { const i = q.indexOf(need); if (i >= 0) q.splice(i, 1); }
    r.racks[0] = [T(1, 1), T(1, 2), T(1, 3), T(2, 7), T(1, 7), T(3, 7), T(0, 9), T(0, 10), T(0, 11), T(3, 2), T(2, 2), T(0, 2), T(3, 9), T(3, 10)];
    r.discards[3] = [need];
    r.turn = 0; r.phase = "draw";
    expect(chooseDraw(knowledge(r, 0), "normal").take).toBe(true);
    expect(botAct(r, 0, "hard").a).toBe("left");
  });
  it("model: inference raises the weight of tiles near what a rival picked up", () => {
    const r = deal(0, Math.random);
    r.okey = OK;
    r.log = [{ s: 1, t: "take", k: T(1, 7) }];
    r.racks[1].push(T(1, 7));
    const m = model(knowledge(r, 0), true);
    expect(m.w[1][kindAt(1, 8)]).toBeGreaterThan(1.5);
    expect(m.held[1]).toEqual([T(1, 7)]);
    // probabilities of one copy add up to one over the rivals and the pile
    const k = kindAt(2, 3);
    const total = [1, 2, 3, 4].reduce((a, s) => a + m.where[s][k], 0);
    expect(total).toBeCloseTo(1, 5);
    // a tile next to what seat 1 collects is more dangerous to give it
    const m2 = model(knowledge(r, 0), true);
    expect(danger(T(1, 8), 1, OK, m2)).toBeGreaterThan(danger(T(3, 2), 1, OK, m2));
    expect(danger(W, 1, OK, m2)).toBe(1);
  });
  it("value counts waiting tiles: one-away hands list their winning tiles", () => {
    const r = deal(0, Math.random);
    r.okey = OK;
    const hand = [T(1, 1), T(1, 2), T(1, 3), T(2, 7), T(1, 7), T(3, 7), T(0, 9), T(0, 10), T(0, 11), T(3, 2), T(2, 2), T(0, 2), T(3, 9), T(3, 10)];
    r.racks[0] = hand;
    const m = model(knowledge(r, 0), false);
    const v = value(hand, OK, m, "hard", true);
    expect(v.cov).toBe(12);
    const wins = v.waits.filter((w) => w.win).map((w) => w.kind);
    expect(wins).toContain(kindAt(3, 11));
    expect(wins).toContain(kindAt(3, 8));
    expect(wins).toContain(OK); // the okey completes anything
  });
  it("bots play whole rounds to the end without breaking the rules", () => {
    let seed = 11;
    const rng = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    let wins = 0;
    for (let g = 0; g < 6; g++) {
      const r = deal(g % 4, rng);
      let steps = 0;
      while (r.phase !== "over" && steps++ < 600) {
        const s = r.turn;
        const lv = (["easy", "normal", "hard", "hard"] as const)[s];
        const a = botAct(r, s, lv, rng);
        const err = act(r, s, a.a === "drop" || a.a === "finish" ? { a: a.a, t: a.t } : { a: a.a });
        expect(err).toBe("");
        const sizes = r.racks.map((x) => x.length).sort();
        expect(sizes[3]).toBeLessThanOrEqual(15);
      }
      expect(r.phase).toBe("over");
      if (r.result!.winner >= 0) { wins++; expect(winKind(r.result!.racks[r.result!.winner], r.okey)).toBeTruthy(); }
    }
    expect(wins).toBeGreaterThan(0);
  });
  it("discards well: alone with the pile, the hard bot completes most hands quickly", () => {
    let won = 0, draws = 0;
    for (let g = 0; g < 20; g++) {
      let seed = 900 + g;
      const rng = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
      const r = deal(0, rng);
      let d = 0;
      while (d < 40 && r.pile.length) {
        if (finishes(r.racks[0], r.okey).length) { won++; break; }
        const c = chooseDiscard(knowledge(r, 0), "hard", rng);
        r.racks[0] = r.racks[0].filter((t) => t !== c.tile); r.discards[0].push(c.tile);
        r.racks[0].push(r.pile.shift()!); d++;
      }
      draws += d;
    }
    expect(won).toBeGreaterThanOrEqual(17);
    expect(draws / 20).toBeLessThan(24);
  });
});
