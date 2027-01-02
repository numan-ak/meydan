import { describe, expect, it } from "vitest";
import {
  Q_S, TWO_C, act, book, deal, dirOf, handPoints, leaders, legal, matchOver, moonOf, newMatch, passFrom, passTo, why, type Card, type Round,
} from "../src/games/hearts/engine";
import { choosePlay, danger, evalPass, quickPass, readTable, type Knowledge } from "../src/games/hearts/ai";
import { heartsTasks } from "../src/games/hearts/tasks";
import { RULES } from "../src/games/hearts/engine";
import { Sim, inferForbid, legalT, policy } from "../src/games/king/trick";
import { seeded } from "../src/games/bomber/kit/rng";
import { card } from "../src/games/batak/engine";

const R_: Record<string, number> = { "2": 0, "3": 1, "4": 2, "5": 3, "6": 4, "7": 5, "8": 6, "9": 7, T: 8, J: 9, Q: 10, K: 11, A: 12 };
const S_: Record<string, number> = { s: 0, h: 1, d: 2, c: 3 };
const C = (x: string): Card => card(S_[x[1]], R_[x[0]]);
const H = (xs: string): Card[] => xs.split(" ").filter(Boolean).map(C);
const same = (a: Card[], b: Card[]) => expect(a.slice().sort((x, y) => x - y)).toEqual(b.slice().sort((x, y) => x - y));
const st = (trick: { s: number; c: Card }[], hb = false, first = false) => ({ trick, hb, tb: false, first });

describe("passing", () => {
  it("left, right, across, keep, and round again", () => {
    expect([0, 1, 2, 3, 4].map(dirOf)).toEqual([0, 1, 2, 3, 0]);
    expect(passTo(0, 0)).toBe(1); expect(passTo(0, 1)).toBe(3); expect(passTo(0, 2)).toBe(2); expect(passTo(0, 3)).toBe(0);
    for (let d = 0; d < 4; d++) for (let s = 0; s < 4; s++) expect(passFrom(passTo(s, d as 0), d as 0)).toBe(s);
  });
  it("three cards of your own; the exchange happens when all four have chosen, then 2♣ leads", () => {
    const r = deal(0, seeded(1));
    expect(r.phase).toBe("pass");
    expect(act(r, 0, { a: "pass", cs: r.hands[0].slice(0, 2) })).toBe("three");
    expect(act(r, 0, { a: "pass", cs: [r.hands[0][0], r.hands[0][0], r.hands[0][1]] })).toBe("three");
    expect(act(r, 0, { a: "pass", cs: r.hands[1].slice(0, 3) })).toBe("three");
    const gave = r.hands.map((hh) => hh.slice(0, 3));
    for (let s = 0; s < 4; s++) expect(act(r, s, { a: "pass", cs: gave[s] })).toBe("");
    expect(r.phase).toBe("play");
    for (let s = 0; s < 4; s++) { expect(r.hands[s].length).toBe(13); for (const c of gave[s]) expect(r.hands[passTo(s, 0)]).toContain(c); same(r.got[passTo(s, 0)], gave[s]); }
    expect(r.hands[r.turn]).toContain(TWO_C);
    expect(legal(r, r.turn)).toEqual([TWO_C]);
  });
  it("the fourth hand is kept: play starts at once", () => {
    const r = deal(3, seeded(2));
    expect(r.phase).toBe("play");
  });
});

describe("play rules", () => {
  it("no points on the first trick unless that's all you have", () => {
    same(legalT(H("Qs 5h 9d"), st([{ s: 1, c: TWO_C }], false, true), RULES), H("9d"));
    same(legalT(H("Qs 5h"), st([{ s: 1, c: TWO_C }], false, true), RULES), H("Qs 5h"));
    same(legalT(H("Qs 5h 9d"), st([{ s: 1, c: C("3c") }], false, false), RULES), H("Qs 5h 9d"));
  });
  it("hearts can't be led until broken, unless only hearts", () => {
    same(legalT(H("2h Qs 9d"), st([]), RULES), H("Qs 9d"));
    same(legalT(H("2h Qs 9d"), st([], true), RULES), H("2h Qs 9d"));
    same(legalT(H("2h 5h"), st([]), RULES), H("2h 5h"));
  });
  it("follow suit; no obligation to beat", () => {
    same(legalT(H("2s Ks 5h"), st([{ s: 1, c: C("9s") }], true), RULES), H("2s Ks"));
  });
  it("why explains a refused card", () => {
    const r = deal(3, seeded(4));
    const s = r.turn;
    const other = r.hands[s].find((c) => c !== TWO_C)!;
    expect(why(r, s, other)).toBe("twoc");
  });
  it("the fast simulator agrees with the rules", () => {
    const rng = seeded(8);
    const buf = new Int8Array(13);
    for (let g = 0; g < 120; g++) {
      const r = deal(3, rng);
      const sim = Sim.from(RULES, r.hands, [], [], r.turn, false, false);
      while (r.phase === "play") {
        const want = legal(r, r.turn);
        same(Array.from(buf.subarray(0, sim.legal(buf))), want);
        const c = g % 2 ? want[Math.floor(rng() * want.length)] : policy(sim, rng, 0.2);
        expect(act(r, r.turn, { a: "play", c })).toBe("");
        sim.play(c);
      }
      expect(Array.from(sim.scores()).map((v) => -v || 0)).toEqual(handPoints(r));
    }
  });
});

describe("scoring", () => {
  it("hearts 1, queen of spades 13, 26 in all", () => {
    const r = deal(3, seeded(5));
    playOut(r, seeded(6));
    expect(r.pts.reduce((a, b) => a + b, 0)).toBe(26);
    expect(r.pens.flat()).toContain(Q_S);
  });
  it("shooting the moon: 0 for the shooter, 26 for everyone else", () => {
    const r = deal(3, seeded(5));
    r.phase = "over"; r.pts = [0, 26, 0, 0];
    expect(handPoints(r)).toEqual([26, 0, 26, 26]);
    expect(moonOf(r)).toBe(1);
  });
  it("the match ends at the target; lowest wins", () => {
    const m = newMatch(100);
    m.scores = [40, 95, 60, 70];
    const r = deal(3, seeded(1)); r.phase = "over"; r.pts = [0, 6, 20, 0];
    expect(book(m, r)).toBe(true);
    expect(matchOver(m)).toBe(true);
    expect(leaders(m)).toEqual([0]);
  });
});

describe("bots", () => {
  it("the expert pass gets rid of the queen of spades when spades are short", () => {
    const hand = H("Qs 3s Ah Kh 2h 9d 8d 7d 6d 5c 4c 3c 2c");
    expect(quickPass(hand)).toContain(Q_S);
    expect(danger(hand, C("2c"))).toBeLessThan(danger(hand, C("Ah")));
    const ev = evalPass(hand, 0, 0, "normal", 3);
    expect(ev.best.length).toBe(3);
    expect(ev.cands.length).toBeGreaterThan(2);
    expect(ev.best).toContain(Q_S);
  });
  it("inference knows where my passed cards went", () => {
    const r = deal(0, seeded(11));
    const gave = r.hands.map((hh) => quickPass(hh));
    for (let s = 0; s < 4; s++) act(r, s, { a: "pass", cs: gave[s] });
    const k = know(r, 0, gave[0], passTo(0, 0));
    const rd = readTable(k);
    for (const c of gave[0]) { const x = rd.hold.find((y) => y.c === c); if (x) expect(x.p[1]).toBeCloseTo(1, 5); }
    void inferForbid;
  });
  it("normal bots score fewer points than random players", () => {
    let bot = 0, rnd = 0;
    const rng = seeded(5);
    for (let g = 0; g < 8; g++) {
      const r = deal(3, rng);
      while (r.phase === "play") {
        const s = r.turn;
        const l = legal(r, s);
        const c = s === 0 ? choosePlay(know(r, s, [], -1), "normal", g * 50 + r.done.length).best : l[Math.floor(rng() * l.length)];
        act(r, s, { a: "play", c });
      }
      const p = handPoints(r);
      bot += p[0]; rnd += (p[1] + p[2] + p[3]) / 3;
    }
    expect(bot).toBeLessThan(rnd);
  });
  it("a whole match with bots passing and playing ends with someone at 100", () => {
    const m = newMatch(100);
    const rng = seeded(12);
    let no = 0;
    for (; no < 60; no++) {
      const r = deal(no, rng);
      if (r.phase === "pass") for (let s = 0; s < 4; s++) expect(act(r, s, { a: "pass", cs: quickPass(r.hands[s]) })).toBe("");
      const sim = Sim.from(RULES, r.hands, [], [], r.turn, false, false);
      while (r.phase === "play") { const c = policy(sim, rng, 0.1); expect(act(r, r.turn, { a: "play", c })).toBe(""); sim.play(c); }
      if (book(m, r)) break;
    }
    expect(matchOver(m)).toBe(true);
    expect(m.history.length).toBe(no + 1);
    for (const hh of m.history) expect(hh.delta.reduce((a, b) => a + b, 0) === 26 || hh.delta.reduce((a, b) => a + b, 0) === 78).toBe(true);
  });
  it("worker tasks round-trip through JSON", () => {
    const r = deal(0, seeded(4));
    const ev = JSON.parse(JSON.stringify(heartsTasks["hearts.pass"]({ hand: r.hands[2], me: 2, dir: 0, level: "easy", seed: 1 }, () => {})));
    expect(ev.best.length).toBe(3);
    for (let s = 0; s < 4; s++) act(r, s, { a: "pass", cs: quickPass(r.hands[s]) });
    const res = JSON.parse(JSON.stringify(heartsTasks["hearts.play"]({ k: know(r, r.turn, [], -1), level: "easy", seed: 2 }, () => {})));
    expect(legal(r, r.turn)).toContain(res.best);
  });
});

function know(r: Round, s: number, passed: Card[], to: number): Knowledge {
  return { me: s, hand: r.hands[s].slice(), hb: r.hb, trick: r.trick.slice(), done: r.done.slice(), cnt: r.hands.map((x) => x.length), passed, to };
}
function playOut(r: Round, rng: () => number) {
  let n = 0;
  while (r.phase === "play" && n++ < 60) { const l = legal(r, r.turn); expect(act(r, r.turn, { a: "play", c: l[Math.floor(rng() * l.length)] })).toBe(""); }
}
