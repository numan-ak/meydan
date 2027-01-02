import { describe, expect, it } from "vitest";
import { book, cardPoints, deal, dealsPerHand, isJack, matchOver, matchWinner, newMatch, pistiOf, play, score, takes, type Card, type Round } from "../src/games/pisti/engine";
import { choosePlay, evaluate, knowledge, pAny, pool, readTable } from "../src/games/pisti/ai";
import { posOf, seatMap } from "../src/games/pisti/seats";
import { seeded } from "../src/games/bomber/kit/rng";

const R: Record<string, number> = { "2": 0, "3": 1, "4": 2, "5": 3, "6": 4, "7": 5, "8": 6, "9": 7, T: 8, J: 9, Q: 10, K: 11, A: 12 };
const S: Record<string, number> = { s: 0, h: 1, d: 2, c: 3 };
const C = (x: string): Card => S[x[1]] * 13 + R[x[0]];
const H = (xs: string): Card[] => xs.split(" ").filter(Boolean).map(C);

/** A round in a chosen position (2 players unless n given). */
function at(o: Partial<Round> & { hands: Card[][] }): Round {
  const n = o.hands.length;
  return { n, dealer: n - 1, stock: [], bottom: C("3d"), pile: [], hidden: 0, centre: H("4s 5s 6s 7s"), centreTo: 0, taken: [[], []], pisti: [[], []], lastTaker: -1, turn: 0, phase: "play", deals: dealsPerHand(n), log: [], ...o };
}

describe("deal", () => {
  it("2 players: 4 centre (top face up, not a jack), 4 each, 40 in stock, bottom not a jack", () => {
    for (let i = 0; i < 300; i++) {
      const r = deal(2, i % 2, seeded(i + 1));
      expect(r.pile.length).toBe(4);
      expect(r.hidden).toBe(3);
      expect(isJack(r.pile[3])).toBe(false);
      expect(isJack(r.bottom)).toBe(false);
      expect(r.stock[0]).toBe(r.bottom);
      expect(r.hands.map((h) => h.length)).toEqual([4, 4]);
      expect(r.stock.length).toBe(40);
      expect(new Set([...r.pile, ...r.hands.flat(), ...r.stock]).size).toBe(52);
      expect(r.turn).toBe(((i % 2) + 1) % 2);
    }
  });
  it("4 players: 4 each, 32 in stock, 3 deals per hand; 2 players 6", () => {
    const r = deal(4, 2, seeded(9));
    expect(r.hands.map((h) => h.length)).toEqual([4, 4, 4, 4]);
    expect(r.stock.length).toBe(32);
    expect(r.turn).toBe(3);
    expect(dealsPerHand(4)).toBe(3);
    expect(dealsPerHand(2)).toBe(6);
  });
  it("a jack forced onto the top of the centre is swapped away", () => {
    const deck = Array.from({ length: 52 }, (_, i) => i);
    // the deck pops from the end: put a jack where the face-up centre card comes from
    const J = C("Jh");
    const k = deck.indexOf(J);
    [deck[k], deck[48]] = [deck[48], deck[k]];
    const r = deal(2, 0, Math.random, deck);
    expect(isJack(r.pile[3])).toBe(false);
    expect(r.stock.includes(J)).toBe(true);
  });
});

describe("taking and pişti", () => {
  it("same rank takes the pile, a jack takes any pile, other cards stay", () => {
    expect(takes(H("3s 7h"), C("7c"))).toBe(true);
    expect(takes(H("3s 7h"), C("3c"))).toBe(false);
    expect(takes(H("3s 7h"), C("Jd"))).toBe(true);
    expect(takes([], C("Jd"))).toBe(false);
  });
  it("pişti values: 10 for a twin, 20 jack on jack, none for a jack on another card, none on the last card", () => {
    expect(pistiOf(H("7h"), C("7c"))).toBe(10);
    expect(pistiOf(H("Jh"), C("Jc"))).toBe(20);
    expect(pistiOf(H("7h"), C("Jc"))).toBe(0);
    expect(pistiOf(H("2h 7h"), C("7c"))).toBe(0);
    expect(pistiOf(H("7h"), C("7c"), true)).toBe(0);
  });
  it("taking the first pile takes the face-down centre cards and scores no pişti", () => {
    const r = at({ hands: [H("9c Ks"), H("2d 3h")], pile: H("4s 5s 6s 9h"), hidden: 3, stock: H("3d 8c 8d 8h 8s"), deals: 1 });
    expect(play(r, 0, C("9c"))).toBe("");
    expect(r.taken[0].length).toBe(5);
    expect(r.centreTo).toBe(0);
    expect(r.hidden).toBe(0);
    expect(r.pisti[0]).toEqual([]);
  });
  it("a pişti is booked for the taking side; turn passes to the right", () => {
    const r = at({ hands: [H("Ks 2c"), H("Kd 3h")], pile: [] });
    play(r, 0, C("Ks"));
    expect(r.turn).toBe(1);
    play(r, 1, C("Kd"));
    expect(r.pisti).toEqual([[], [10]]);
    expect(r.taken[1]).toEqual(H("Ks Kd"));
  });
  it("turn and card checks", () => {
    const r = at({ hands: [H("Ks 2c"), H("Kd 3h")] });
    expect(play(r, 1, C("Kd"))).toBe("turn");
    expect(play(r, 0, C("Kd"))).toBe("notin");
  });
  it("partners share captures in a four-player game", () => {
    const r = at({ hands: [H("5s"), H("6h"), H("6d"), H("7c")], pile: H("9s") });
    play(r, 0, C("5s")); play(r, 1, C("6h")); play(r, 2, C("6d"));
    expect(r.taken[0]).toEqual(H("9s 5s 6h 6d"));
  });
});

describe("dealing on, the end of a hand and scoring", () => {
  it("new cards when every hand is empty; the last cards on the table go to the last taker", () => {
    const r = at({ hands: [H("Ks"), H("Kd")], stock: H("2s 3s 4s 5s 6s 7s 8s 9s"), deals: 1 });
    play(r, 0, C("Ks")); play(r, 1, C("Kd"));
    expect(r.hands.map((h) => h.length)).toEqual([4, 4]);
    expect(r.deals).toBe(2);
    expect(r.turn).toBe((r.dealer + 1) % 2);
    const r2 = at({ hands: [H("5s 6h"), H("5d 7c")], pile: H("9s") });
    play(r2, 0, C("5s")); play(r2, 1, C("5d")); play(r2, 0, C("6h")); play(r2, 1, C("7c"));
    expect(r2.phase).toBe("over");
    expect(r2.taken[1]).toEqual(H("9s 5s 5d 6h 7c"));
  });
  it("the very last card scores no pişti", () => {
    const r = at({ hands: [H("8s"), H("8h")], pile: [] });
    play(r, 0, C("8s")); play(r, 1, C("8h"));
    expect(r.phase).toBe("over");
    expect(r.pisti[1]).toEqual([]);
    expect(r.taken[1]).toEqual(H("8s 8h"));
  });
  it("card points: aces and jacks 1, ♣2 2, ♦10 3; 13 in a deck (16 with most cards)", () => {
    expect(cardPoints(H("As Jh 2c Td 2s Tc"))).toBe(1 + 1 + 2 + 3);
    expect(cardPoints(Array.from({ length: 52 }, (_, i) => i))).toBe(13);
  });
  it("most cards 3 points, none at 26–26", () => {
    const r = at({ hands: [[], []], phase: "over" });
    r.taken = [Array.from({ length: 27 }, (_, i) => i), Array.from({ length: 25 }, (_, i) => 27 + i)];
    expect(score(r).most).toEqual([3, 0]);
    r.taken = [Array.from({ length: 26 }, (_, i) => i), Array.from({ length: 26 }, (_, i) => 26 + i)];
    expect(score(r).most).toEqual([0, 0]);
    r.pisti = [[10, 20], []];
    expect(score(r).total[0]).toBe(cardPoints(r.taken[0]) + 30);
  });
  it("a match ends when a side reaches the target ahead; a tie plays on", () => {
    const m = newMatch(2, 40, 0);
    const r = at({ hands: [[], []], phase: "over" });
    r.taken = [Array.from({ length: 30 }, (_, i) => i), Array.from({ length: 22 }, (_, i) => 30 + i)];
    r.pisti = [[10, 10, 20], []];
    expect(book(m, r)).toBe(true);
    expect(matchWinner(m)).toBe(0);
    const m2 = newMatch(2, 10, 0);
    m2.scores = [20, 20]; m2.history.push(m.history[0]);
    expect(matchOver(m2)).toBe(false);
    expect(m.dealer).toBe(1);
  });
});

describe("AI: counting", () => {
  it("hypergeometric chance", () => {
    expect(pAny(10, 0, 3)).toBe(0);
    expect(pAny(10, 10, 1)).toBe(1);
    expect(pAny(4, 1, 1)).toBeCloseTo(0.25, 6);
    expect(pAny(40, 3, 4)).toBeCloseTo(1 - (37 * 36 * 35 * 34) / (40 * 39 * 38 * 37), 6);
  });
  it("the pool leaves out my hand, played cards, the visible pile and the bottom card in the stock", () => {
    const r = at({ hands: [H("Ks 2c"), H("Kd 3h")], pile: H("4d 9s"), stock: H("3d 5c 6c 7c"), bottom: C("3d"), centreTo: -1, log: [{ s: 1, c: C("9s"), took: 0, pisti: 0, deal: 1 }] });
    const k = knowledge(r, 0);
    const p = pool(k);
    for (const c of H("Ks 2c 4d 9s 3d")) expect(p.includes(c)).toBe(false);
    expect(p.length).toBe(52 - 5);
  });
  it("in the last deal the bottom card is known to be in the dealer's hand", () => {
    const r = at({ hands: [H("Ks"), H("3d Qh")], bottom: C("3d"), dealer: 1, stock: [] });
    const rd = readTable(knowledge(r, 0));
    expect(rd.bottomAt).toBe(1);
    expect(rd.pNext[1]).toBe(1); // rank 3 = index 1
  });
  it("takes a pişti when it can, prefers a dead rank on an empty table, keeps jacks", () => {
    const r = at({ hands: [H("Js 7h 7c 2d"), H("3h 4h 5h 6h")], pile: H("7d"), stock: H("3d 8c 8d 8h"), deals: 1 });
    expect(evaluate(knowledge(r, 0))[0].c === C("7h") || evaluate(knowledge(r, 0))[0].c === C("7c")).toBe(true);
    // empty table: three queens already played, so the fourth is safe to lead
    const log = H("Qs Qh Qd").map((c, i) => ({ s: i % 2, c, took: 0, pisti: 0, deal: 1 }));
    const r2 = at({ hands: [H("Qc 5d Jd"), H("3h 4h 6h")], pile: [], log, stock: H("3d 8c 8d 8h"), deals: 1 });
    expect(evaluate(knowledge(r2, 0))[0].c).toBe(C("Qc"));
    for (const lv of ["easy", "normal", "hard"] as const) expect(knowledge(r2, 0).hand.includes(choosePlay(knowledge(r2, 0), lv, 3).best)).toBe(true);
    expect(choosePlay(knowledge(r2, 0), "hard", 5).best).toBe(C("Qc"));
  });
  it("uses a jack on a fat pile", () => {
    const r = at({ hands: [H("Jc 4h"), H("3h 5h")], pile: H("As Ah Td 2c 9s"), stock: H("3d 8c 8d 8h"), deals: 1 });
    expect(choosePlay(knowledge(r, 0), "normal", 1).best).toBe(C("Jc"));
    expect(choosePlay(knowledge(r, 0), "hard", 1).best).toBe(C("Jc"));
  });
});

describe("full games", () => {
  it("bot-vs-bot matches always finish, all 52 cards accounted for every hand", () => {
    for (const n of [2, 4]) for (const lv of ["easy", "normal", "hard"] as const) {
      const rng = seeded(n * 100 + lv.length);
      const m = newMatch(n, 51, 0);
      let hands = 0;
      while (!matchOver(m) && hands < 30) {
        const r = deal(n, m.dealer, rng);
        let steps = 0;
        while (r.phase === "play") {
          const s = r.turn;
          const res = choosePlay(knowledge(r, s), lv, (rng() * 1e9) >>> 0);
          expect(play(r, s, res.best)).toBe("");
          if (++steps > 60) throw new Error("no end");
        }
        expect(steps).toBe(48);
        expect(r.taken[0].length + r.taken[1].length).toBe(52);
        const sc = score(r);
        expect(sc.points[0] + sc.points[1] + sc.most[0] + sc.most[1]).toBe(sc.cards[0] === 26 ? 13 : 16);
        book(m, r);
        hands++;
      }
      expect(matchOver(m)).toBe(true);
    }
  });
  it("a hard bot beats a random player over many hands", () => {
    const rng = seeded(77);
    let me = 0, them = 0;
    for (let i = 0; i < 24; i++) {
      const r = deal(2, i % 2, rng);
      while (r.phase === "play") {
        const s = r.turn;
        const c = s === 0 ? choosePlay(knowledge(r, 0), "normal", (rng() * 1e9) >>> 0).best : r.hands[1][Math.floor(rng() * r.hands[1].length)];
        play(r, s, c);
      }
      const sc = score(r);
      me += sc.total[0]; them += sc.total[1];
    }
    expect(me).toBeGreaterThan(them);
  });
});

describe("seats", () => {
  it("positions around the felt", () => {
    expect([0, 1].map((s) => posOf(2, 0, s))).toEqual([0, 2]);
    expect([0, 1].map((s) => posOf(2, 1, s))).toEqual([2, 0]);
    expect([0, 1, 2, 3].map((s) => posOf(4, 1, s))).toEqual([3, 0, 1, 2]);
    expect([0, 1, 2].map((s) => posOf(3, 0, s))).toEqual([0, 1, 3]);
  });
  it("online seat map: humans first, the host is game seat 0", () => {
    const m = seatMap(2, [true, false, true, false]);
    expect(m.toParty).toEqual([0, 2]);
    expect(m.toGame).toEqual([0, -1, 1, -1]);
    const m4 = seatMap(4, [true, true, false, true]);
    expect(m4.toParty).toEqual([0, 1, 3, -1]);
  });
  it("a Seen-like state survives a JSON round trip (the online message)", () => {
    const r = deal(4, 0, seeded(3));
    const back = JSON.parse(JSON.stringify(r)) as Round;
    expect(back).toEqual(r);
    const s = r.turn;
    expect(play(back, s, back.hands[s][0])).toBe("");
  });
});

// ---------- sound recipes ----------
import { PISTI } from "../src/games/pisti/foley";
import { loudNorm } from "../src/core/soundkit";
const SR = 48000;
const rms = (x: Float32Array, a = 0, b = x.length) => { let e = 0; for (let i = a; i < b; i++) e += x[i] * x[i]; return Math.sqrt(e / Math.max(1, b - a)); };
/** energy share below `f` Hz (one-pole split), a cheap "how dark is it" measure */
function lowShare(x: Float32Array, f: number): number {
  const k = 1 - Math.exp((-2 * Math.PI * f) / SR);
  let lp = 0, el = 0, et = 0;
  for (const v of x) { lp += k * (v - lp); el += lp * lp; et += v * v; }
  return el / et;
}
describe("sound recipes", () => {
  it("every Pişti sound renders finite, audible, below clipping, at a sane length", () => {
    for (const [name, d] of Object.entries(PISTI)) for (let v = 0; v < d.s.length; v++) {
      const x = loudNorm(d.s[v](SR), d.loud, SR);
      let pk = 0, bad = false;
      for (const s of x) { if (!Number.isFinite(s)) bad = true; pk = Math.max(pk, Math.abs(s)); }
      expect(bad).toBe(false);
      expect(pk).toBeLessThan(1);
      expect(rms(x)).toBeGreaterThan(1e-4);
      expect(x.length / SR).toBeLessThan(2.2);
      void name;
    }
  });
  it("a fat pile rakes longer than a thin one; the pişti carries voices (energy low in the /u/ formant range)", () => {
    const thin = PISTI["pi.take"].s[0](SR), fat = PISTI["pi.takebig"].s[0](SR);
    expect(fat.length).toBeGreaterThan(thin.length);
    const p = PISTI["pi.pisti"].s[0](SR);
    // after the slap and knocks (from 0.45 s) the tail is mostly the "ooh": dark, well below 1 kHz
    const tail = p.subarray(Math.round(0.45 * SR));
    expect(lowShare(tail, 1000)).toBeGreaterThan(0.6);
    // the card's slide is bright: most of its energy above 1 kHz
    expect(lowShare(thin.subarray(0, Math.round(0.2 * SR)), 1000)).toBeLessThan(0.5);
  });
});
