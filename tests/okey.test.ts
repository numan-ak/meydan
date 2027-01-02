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

// ------------------------------------------------------------------ 101 Okey
import {
  act1, addTo, bestCover, bestOpening, book1, checkOpen, deal1, leaders1, newMatch1, pairsOf, readMeld, readPair, readRun, readSet,
  swapAt, usable, type R1, type TMeld,
} from "../src/games/okey/engine101";
import { botAct1, chooseDrop, coach1, openPlan, view1, wantTake } from "../src/games/okey/ai101";

/** A hand of 101 with seat 0 to play, the given rack and table, okey = red 5. */
function r101(rack: Tile[], opts: Partial<R1> = {}): R1 {
  const r = deal1(0, () => 0.42);
  // take the named tiles out of everywhere, then hand them to seat 0
  const all = new Set(rack);
  const strip = (q: Tile[]) => q.filter((t) => !all.has(t));
  r.pile = strip(r.pile);
  r.racks = r.racks.map(strip);
  r.racks[0] = rack.slice();
  r.okey = OK;
  r.indicator = T(0, 4, 1);
  // rivals hold no okeys unless a test gives them one (an okey held costs 101 at the end)
  for (let s = 1; s < 4; s++) r.racks[s] = r.racks[s].filter((t) => kindOf(t) !== OK);
  Object.assign(r, opts);
  return r;
}
const M = (id: number, owner: number, type: TMeld["type"], tiles: Tile[]): TMeld => {
  const rd = type === "pair" ? readPair(tiles, OK)! : readMeld(tiles, OK)!;
  return { id, owner, type: rd.type, tiles: rd.tiles, faces: rd.faces };
};

describe("101: melds", () => {
  it("deals 22 to the starter and 21 to the others; 20 stay in the pile", () => {
    for (let f = 0; f < 4; f++) {
      const r = deal1(f, Math.random);
      expect(r.racks.map((x) => x.length)).toEqual([0, 1, 2, 3].map((s) => (s === f ? 22 : 21)));
      expect(r.pile.length).toBe(20);
      expect(new Set([...r.racks.flat(), ...r.pile, r.indicator]).size).toBe(106);
      expect(r.phase).toBe("play");
    }
  });
  it("runs: one colour, consecutive, 1 only low; okeys fill gaps; values are the numbers", () => {
    expect(readRun([T(1, 3), T(1, 4), T(1, 5)], OK)!.value).toBe(12);
    expect(readRun([T(1, 12), T(1, 13), T(1, 1)], OK)).toBe(null);
    expect(readRun([T(1, 1), T(1, 2), T(1, 3)], OK)!.value).toBe(6);
    expect(readRun([T(1, 3), T(2, 4), T(1, 5)], OK)).toBe(null);
    // okey in a gap counts as the tile it stands for
    const g = readRun([T(1, 9), W, T(1, 11)], OK)!;
    expect(g.value).toBe(30);
    expect(g.faces[1]).toBe(kindAt(1, 10));
    // a spare okey goes on top when it fits, below when the top is 13
    expect(readRun([T(1, 9), T(1, 10), W], OK)!.value).toBe(30);
    expect(readRun([T(1, 12), T(1, 13), W], OK)!.value).toBe(36);
    // the given order is kept: okey first means it stands below
    expect(readRun([W, T(1, 9), T(1, 10)], OK)!.value).toBe(27);
    // the false joker is a plain red 5
    expect(readRun([T(0, 4), FJ, T(0, 6)], OK)!.value).toBe(15);
    expect(readRun([T(1, 4), FJ, T(1, 6)], OK)).toBe(null);
    // duplicates are not a run
    expect(readRun([T(1, 4), T(1, 4, 1), T(1, 5)], OK)).toBe(null);
  });
  it("sets: 3 or 4 different colours of one number; okey fills a missing colour", () => {
    expect(readSet([T(0, 8), T(1, 8), T(2, 8)], OK)!.value).toBe(24);
    expect(readSet([T(0, 8), T(1, 8), T(2, 8), T(3, 8)], OK)!.value).toBe(32);
    expect(readSet([T(0, 8), T(0, 8, 1), T(2, 8)], OK)).toBe(null);
    expect(readSet([T(0, 8), W, T(2, 8)], OK)!.value).toBe(24);
    expect(readSet([T(0, 8), T(1, 8), T(2, 8), T(3, 8), W], OK)).toBe(null);
    // okey + okey + 7 reads as the better meld (a run 7-8-9 = 24 beats 7-7-7 = 21)
    expect(readMeld([T(2, 7), W, W2], OK)!.value).toBe(24);
  });
  it("pairs: identical tiles, or an okey with anything", () => {
    expect(readPair([T(1, 6), T(1, 6, 1)], OK)).toBeTruthy();
    expect(readPair([T(1, 6), T(2, 6)], OK)).toBe(null);
    expect(readPair([T(1, 6), W], OK)).toBeTruthy();
    expect(readPair([FJ, FJ2], OK)).toBeTruthy();
  });
  it("işleme: runs grow at either end (not past 13 or below 1), sets up to four colours", () => {
    const run = M(1, 1, "run", [T(1, 11), T(1, 12), T(1, 13)]);
    expect(addTo(run, T(1, 10), OK)).toBeTruthy();
    expect(addTo(run, T(1, 1), OK)).toBe(null);
    expect(addTo(run, T(2, 10), OK)).toBe(null);
    expect(addTo(run, W, OK)!.faces[0]).toBe(kindAt(1, 10));
    const set = M(2, 1, "set", [T(0, 8), T(1, 8), T(2, 8)]);
    expect(addTo(set, T(3, 8), OK)).toBeTruthy();
    expect(addTo(set, T(1, 8, 1), OK)).toBe(null);
    const full = M(3, 1, "set", [T(0, 8), T(1, 8), T(2, 8), T(3, 8)]);
    expect(addTo(full, W, OK)).toBe(null);
    expect(addTo(M(4, 1, "pair", [T(1, 6), T(1, 6, 1)]), T(1, 6), OK)).toBe(null);
    const table = [run, set];
    expect(usable(table, T(3, 8), OK)).toBe(true);
    expect(usable(table, T(3, 9), OK)).toBe(false);
    expect(usable(table, W, OK)).toBe(false); // an okey has its own penalty
  });
  it("swap: a real tile takes the okey's place; in a set any missing colour", () => {
    const run = M(1, 1, "run", [T(1, 9), W, T(1, 11)]);
    expect(swapAt(run, T(1, 10), OK)).toBe(1);
    expect(swapAt(run, T(1, 12), OK)).toBe(-1);
    const set = M(2, 1, "set", [T(0, 8), T(1, 8), W]);
    expect(swapAt(set, T(3, 8), OK)).toBe(2);
    expect(swapAt(set, T(2, 8), OK)).toBe(2);
    expect(swapAt(set, T(0, 8, 1), OK)).toBe(-1);
  });
});

describe("101: the solver", () => {
  it("finds the highest opening and the fullest arrangement", () => {
    const hand = [T(1, 10), T(1, 11), T(1, 12), T(1, 13), T(0, 13), T(2, 13), T(3, 13), T(2, 9), T(2, 10), T(2, 11), T(3, 1), T(0, 2), T(1, 7)];
    const b = bestOpening(hand, OK);
    // 10-11-12 (33) + 13×4 (52) + black 9-10-11 (30) = 115, or 10-11-12-13 (46) + 13×3 (39) + 30 = 115
    expect(b.value).toBe(115);
    for (const m of b.melds) expect(readMeld(m, OK)).toBeTruthy();
    const c = bestCover(hand, OK);
    expect(c.cov).toBe(10);
    expect(c.rest.length).toBe(3);
  });
  it("uses okeys for the value: an okey on top of a high run", () => {
    const hand = [T(2, 11), T(2, 12), W, T(3, 2), T(0, 3)];
    expect(bestOpening(hand, OK).value).toBe(36);
  });
  it("is exact on random hands: every meld reads, tiles are disjoint and from the hand", () => {
    let seed = 5;
    const rng = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let g = 0; g < 40; g++) {
      const r = deal1(0, rng);
      const hand = r.racks[0];
      for (const f of [bestOpening, bestCover]) {
        const b = f(hand, r.okey);
        const flat = b.melds.flat();
        expect(new Set(flat).size).toBe(flat.length);
        for (const t of flat) expect(hand).toContain(t);
        let v = 0;
        for (const m of b.melds) { const rd = readMeld(m, r.okey); expect(rd).toBeTruthy(); v += rd!.value; }
        expect(v).toBeGreaterThanOrEqual(b.value);
      }
      expect(bestOpening(hand, r.okey).value).toBeGreaterThanOrEqual(bestCover(hand, r.okey).value - 0);
    }
  });
  it("pairs arrangement pairs okeys with the highest singles", () => {
    const p = pairsOf([T(1, 6), T(1, 6, 1), T(2, 13), T(3, 2), W], OK);
    expect(p.pairs.length).toBe(2);
    expect(p.pairs[1]).toEqual([T(2, 13), W]);
    expect(p.rest).toEqual([T(3, 2)]);
  });
});

describe("101: the hand", () => {
  const OPEN = [[T(1, 11), T(1, 12), T(1, 13)], [T(0, 13), T(2, 13), T(3, 13)], [T(2, 9), T(2, 10), T(2, 11)]]; // 36+39+30 = 105
  const rest = [T(3, 1), T(0, 2), T(1, 7), T(2, 3), T(3, 4), T(0, 7), T(1, 2), T(3, 6), T(2, 6), T(0, 9), T(0, 10), T(3, 11), T(0, 1)];
  it("opening needs 101 (or 5 pairs); the table shows the melds", () => {
    const r = r101([...OPEN.flat(), ...rest]);
    expect(checkOpen(r.racks[0], OK, OPEN.slice(0, 2)).ok).toBe(false);
    expect(act1(r, 0, { a: "open", melds: OPEN.slice(0, 2) })).toBe("under101");
    expect(act1(r, 0, { a: "open", melds: [[T(1, 11), T(1, 12)]] })).toBe("badmeld");
    expect(act1(r, 0, { a: "open", melds: OPEN })).toBe("");
    expect(r.opened[0]).toBe("run");
    expect(r.openVal[0]).toBe(105);
    expect(r.table.length).toBe(3);
    expect(r.racks[0].length).toBe(13);
    // after opening: a new meld and işleme in the same turn
    expect(act1(r, 0, { a: "meld", tiles: [T(0, 7), T(1, 7), T(2, 7, 0)].filter((t) => r.racks[0].includes(t)) })).toBe("badmeld");
    const runId = r.table[0].id;
    expect(act1(r, 0, { a: "add", t: T(0, 1), m: runId })).toBe("noadd");
    const setId = r.table[2].id;
    expect(act1(r, 0, { a: "add", t: T(3, 11), m: setId })).toBe("noadd");
  });
  it("pairs opening: five pairs; afterwards only pairs go down as new melds", () => {
    const pairs = [[T(1, 6), T(1, 6, 1)], [T(2, 3), T(2, 3, 1)], [T(0, 9), T(0, 9, 1)], [T(3, 12), T(3, 12, 1)], [T(1, 1), W]];
    const others = [T(2, 8), T(2, 9), T(2, 10), T(0, 2), T(3, 5), T(3, 6), T(1, 13), T(0, 11), T(2, 12), T(2, 12, 1), T(3, 3), T(0, 13)];
    const r = r101([...pairs.flat(), ...others]);
    expect(act1(r, 0, { a: "open", melds: pairs.slice(0, 4) })).toBe("fewpairs");
    expect(act1(r, 0, { a: "open", melds: pairs })).toBe("");
    expect(r.opened[0]).toBe("pairs");
    expect(act1(r, 0, { a: "meld", tiles: [T(2, 8), T(2, 9), T(2, 10)] })).toBe("badmeld");
    expect(act1(r, 0, { a: "meld", tiles: [T(2, 12), T(2, 12, 1)] })).toBe("");
  });
  it("a taken discard must go down this turn, or be put back for a pile tile", () => {
    const r = r101([...OPEN.flat(), ...rest.slice(0, 11)]);
    r.turn = 0; r.phase = "draw";
    r.discards[3] = [T(1, 10)];
    expect(act1(r, 0, { a: "left" })).toBe("");
    expect(r.taken).toBe(T(1, 10));
    expect(act1(r, 0, { a: "drop", t: T(3, 1) })).toBe("mustuse");
    // put it back: it returns to the left pile and a pile tile comes instead
    const pile = r.pile.length;
    expect(act1(r, 0, { a: "undo" })).toBe("");
    expect(r.discards[3]).toEqual([T(1, 10)]);
    expect(r.pile.length).toBe(pile - 1);
    expect(r.racks[0]).not.toContain(T(1, 10));
    // take it and use it in the opening
    const r2 = r101([...OPEN.flat(), ...rest.slice(0, 11)]);
    r2.turn = 0; r2.phase = "draw"; r2.discards[3] = [T(1, 10)];
    act1(r2, 0, { a: "left" });
    expect(act1(r2, 0, { a: "open", melds: [[T(1, 10), T(1, 11), T(1, 12), T(1, 13)], OPEN[1], OPEN[2]] })).toBe("");
    expect(act1(r2, 0, { a: "drop", t: T(3, 1) })).toBe("");
  });
  it("throwing an okey or a tile that fits a table meld costs 101", () => {
    const r = r101([...OPEN.flat(), ...rest, W]);
    act1(r, 0, { a: "open", melds: OPEN });
    expect(act1(r, 0, { a: "drop", t: T(1, 10 - 0) === T(1, 10) ? T(0, 10) : T(0, 10) })).toBe("");
    expect(r.pen[0]).toBe(0);
    // seat 1's turn: it throws the black 12 that fits black 9-10-11
    r.racks[1].push(T(2, 12));
    r.phase = "play";
    expect(act1(r, 1, { a: "drop", t: T(2, 12) })).toBe("");
    expect(r.pen[1]).toBe(101);
    r.racks[2].push(W2); r.phase = "play";
    expect(act1(r, 2, { a: "drop", t: W2 })).toBe("");
    expect(r.pen[2]).toBe(101);
  });
  it("finishing: lay everything but one, throw it; scores as the table rules say", () => {
    // seat 0 opened earlier and has two tiles left: a 12 of black lays off, the last is thrown
    const r = r101([T(2, 12), T(3, 5)]);
    r.table = [M(1, 0, "run", [T(2, 9), T(2, 10), T(2, 11)]), M(2, 1, "set", [T(0, 8), T(1, 8), T(2, 8)])];
    r.opened = ["run", "run", "", "pairs"];
    r.wasOpen = true;
    r.racks[1] = [T(1, 3), T(0, 13), W2];        // 3 + 13 = 16, plus an okey
    r.racks[2] = r.racks[2].filter((t) => kindOf(t) !== OK).slice(0, 20); // never opened
    r.racks[3] = [T(3, 9), T(3, 10)];            // opened with pairs: 19 doubled
    r.pen = [0, 101, 0, 0];
    expect(act1(r, 0, { a: "add", t: T(2, 12), m: 1 })).toBe("");
    expect(act1(r, 0, { a: "add", t: T(3, 5), m: 2 })).toBe("keepone");
    expect(act1(r, 0, { a: "drop", t: T(3, 5) })).toBe("");
    expect(r.phase).toBe("over");
    const rows = r.result!.rows;
    expect(rows[0].total).toBe(-101);
    expect(rows[1].total).toBe(16 + 101 + 101);
    expect(rows[2].total).toBe(202);
    expect(rows[3].total).toBe(38);
  });
  it("finishing with the okey doubles; straight from the hand doubles again", () => {
    const hand = [T(1, 1), T(1, 2), T(1, 3), T(0, 4), T(1, 4), T(2, 4), W];
    const r = r101(hand);
    r.opened = ["", "run", "", ""];
    r.racks[1] = [T(0, 10)];
    r.racks[2] = r.racks[2].filter((t) => kindOf(t) !== OK).slice(0, 20);
    // everything but the okey goes down in one turn: under 101 is fine when it finishes
    expect(act1(r, 0, { a: "open", melds: [[T(1, 1), T(1, 2), T(1, 3)], [T(0, 4), T(1, 4), T(2, 4)]] })).toBe("");
    expect(act1(r, 0, { a: "drop", t: W })).toBe("");
    const res = r.result!;
    expect(res.okeyFin).toBe(true);
    expect(res.direct).toBe(true);
    expect(res.rows[0].total).toBe(-404);
    expect(res.rows[1].total).toBe(40);
    expect(res.rows[2].total).toBe(808);
  });
  it("the pile running out ends the hand: unopened 202, opened their points, no score if nobody opened", () => {
    const r = r101([T(1, 5), T(2, 6)]);
    r.pile = [];
    r.opened = ["run", "", "", ""];
    r.turn = 1; r.phase = "draw";
    expect(act1(r, 1, { a: "pile" })).toBe("");
    expect(r.phase).toBe("over");
    expect(r.result!.winner).toBe(-1);
    expect(r.result!.rows.map((x) => x.total)).toEqual([11, 202, 202, 202]);
    const r2 = r101([T(1, 5)]);
    r2.pile = []; r2.turn = 1; r2.phase = "draw"; r2.pen = [0, 0, 101, 0];
    act1(r2, 1, { a: "pile" });
    expect(r2.result!.rows.map((x) => x.total)).toEqual([0, 0, 101, 0]);
  });
  it("a match is a fixed number of hands; lowest total wins", () => {
    const m = newMatch1(0, 2);
    const r = r101([T(1, 5)]);
    r.pile = []; r.turn = 1; r.phase = "draw"; r.opened = ["run", "", "", ""];
    act1(r, 1, { a: "pile" });
    expect(book1(m, r)).toBe(false);
    expect(book1(m, r)).toBe(true);
    expect(m.totals).toEqual([10, 404, 404, 404]);
    expect(leaders1(m.totals)).toEqual([0]);
  });
});

describe("101 AI", () => {
  it("opens with the best arrangement worth 101", () => {
    const r = r101([T(1, 10), T(1, 11), T(1, 12), T(1, 13), T(0, 13), T(2, 13), T(3, 13), T(2, 9), T(2, 10), T(2, 11), T(3, 1), T(0, 2), T(1, 7), T(3, 3), T(0, 6)]);
    const p = openPlan(view1(r, 0), "hard")!;
    expect(p.kind).toBe("run");
    expect(p.value).toBeGreaterThanOrEqual(101);
    const a = botAct1(r, 0, "hard");
    expect(a.a).toBe("open");
    expect(act1(r, 0, a)).toBe("");
  });
  it("takes a discard only when it can lay it this turn", () => {
    const r = r101([T(1, 11), T(1, 12), T(1, 13), T(0, 13), T(2, 13), T(3, 13), T(2, 9), T(2, 10), T(2, 11), T(3, 1), T(0, 2)]);
    r.turn = 0; r.phase = "draw";
    r.discards[3] = [T(1, 10)]; // 10-11-12-13 blue: 46 + 39 + 30 = 115 with it, 105 without — usable in the opening
    expect(wantTake(view1(r, 0), "hard").take).toBe(true);
    r.discards[3] = [T(3, 7)];
    expect(wantTake(view1(r, 0), "hard").take).toBe(false);
  });
  it("lays off, swaps okeys and never throws a 101 tile when it has another", () => {
    const r = r101([T(2, 12), T(1, 10), T(3, 2), T(0, 6)]);
    r.table = [M(1, 1, "run", [T(2, 9), T(2, 10), T(2, 11)]), M(2, 2, "run", [T(1, 9), W, T(1, 11)])];
    r.opened = ["run", "run", "run", ""];
    r.wasOpen = true;
    let a = botAct1(r, 0, "hard");
    expect(a.a).toBe("swap");
    expect(act1(r, 0, a)).toBe("");
    expect(r.racks[0]).toContain(W);
    // now the okey and the black 12 go on the table
    for (let i = 0; i < 4 && r.phase === "play" && r.turn === 0; i++) { a = botAct1(r, 0, "hard"); expect(act1(r, 0, a)).toBe(""); }
    expect(r.pen[0]).toBe(0);
  });
  it("chooseDrop avoids penalties", () => {
    const r = r101([T(2, 12), T(3, 2), T(0, 6), W]);
    r.table = [M(1, 1, "run", [T(2, 9), T(2, 10), T(2, 11)])];
    r.opened = ["", "run", "", ""];
    const c = chooseDrop(view1(r, 0), "hard", null);
    expect([T(3, 2), T(0, 6)]).toContain(c.tile);
  });
  it("bots play whole 101 hands to the end without breaking the rules", () => {
    let seed = 77;
    const rng = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    let finished = 0, opened = 0;
    const t0 = Date.now();
    for (let g = 0; g < 8; g++) {
      const r = deal1(g % 4, rng);
      let steps = 0;
      while (r.phase !== "over" && steps++ < 800) {
        const s = r.turn;
        const lv = (["easy", "normal", "hard", "hard"] as const)[s];
        const a = botAct1(r, s, lv, rng);
        const err = act1(r, s, a);
        expect(err).toBe("");
        // tiles are conserved
        const all = [...r.racks.flat(), ...r.pile, ...r.discards.flat(), ...r.table.flatMap((m) => m.tiles), r.indicator];
        expect(all.length).toBe(106 - (r.result && r.result.winner >= 0 ? 1 : 0));
        for (const m of r.table) expect(m.type === "pair" ? readPair(m.tiles, r.okey) : readMeld(m.tiles, r.okey)).toBeTruthy();
      }
      expect(r.phase).toBe("over");
      opened += r.opened.filter(Boolean).length;
      if (r.result!.winner >= 0) finished++;
      const tot = r.result!.rows.reduce((a, x) => a + x.total, 0);
      expect(Number.isFinite(tot)).toBe(true);
    }
    expect(opened).toBeGreaterThan(8);
    expect(finished).toBeGreaterThan(0);
    expect(Date.now() - t0).toBeLessThan(60000);
  });
  it("the coach reads a seat's view", () => {
    const r = deal1(0, () => 0.3);
    const c = coach1(view1(r, 0));
    expect(c.openValue).toBeGreaterThanOrEqual(0);
    expect(c.step).toBeTruthy();
    expect(c.reads.length).toBe(3);
  });
});
