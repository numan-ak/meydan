import { describe, expect, it } from "vitest";
import {
  act, book, canPass, deal, handPenalty, handScore, isSpecial, leaders, legal, matchOver, newMatch, next, type Card, type Round,
} from "../src/games/yedili/engine";
import { bestSuit, candidates, choose, infer, knowledge, quickAct, readTable, sample, unseen } from "../src/games/yedili/ai";
import { seeded } from "../src/games/bomber/kit/rng";

const R: Record<string, number> = { "2": 0, "3": 1, "4": 2, "5": 3, "6": 4, "7": 5, "8": 6, "9": 7, T: 8, J: 9, Q: 10, K: 11, A: 12 };
const S: Record<string, number> = { s: 0, h: 1, d: 2, c: 3 };
const C = (x: string): Card => S[x[1]] * 13 + R[x[0]];
const H = (xs: string): Card[] => xs.split(" ").filter(Boolean).map(C);
const SP = 0, HE = 1;

function at(o: Partial<Round> & { hands: Card[][] }): Round {
  const n = o.hands.length;
  const pile = o.pile ?? H("5h");
  return {
    n, dealer: n - 1, stock: H("2s 3s 4s 5s 6s 9s Ts Qs Ks 2d 3d 4d"), pile, suit: Math.floor(pile[pile.length - 1] / 13), dir: 1, turn: 0, pending: 0, drawn: -1, drew: false,
    phase: "play", winner: -1, stuck: 0, seed: 1, log: [], start: pile[0], reshuffles: 0, ...o,
  };
}

describe("deal", () => {
  it("7 each, a start card that is no 7, 8, A or J, the dealer's right starts", () => {
    for (let i = 0; i < 300; i++) {
      const n = 2 + (i % 3);
      const r = deal(n, i % n, seeded(i + 1));
      expect(r.hands.every((x) => x.length === 7)).toBe(true);
      expect(isSpecial(r.pile[0])).toBe(false);
      expect(r.suit).toBe(Math.floor(r.pile[0] / 13));
      expect(new Set([...r.hands.flat(), ...r.stock, ...r.pile]).size).toBe(52);
      expect(r.turn).toBe(((i % n) + 1) % n);
    }
  });
});

describe("playing", () => {
  it("same suit or rank fits; a jack fits anything and names the suit", () => {
    const r = at({ hands: [H("9h 5c Jd 2s"), H("3c")] });
    expect(legal(r, 0).sort()).toEqual(H("9h 5c Jd").sort());
    expect(act(r, 0, { a: "play", c: C("2s") })).toBe("fit");
    expect(act(r, 0, { a: "play", c: C("Jd") })).toBe("suit");
    expect(act(r, 0, { a: "play", c: C("Jd"), suit: SP })).toBe("");
    expect(r.suit).toBe(SP);
    expect(r.turn).toBe(1);
    expect(legal(r, 1)).toEqual([]);
  });
  it("7: the next draws two; answering with a 7 makes it four for the one after", () => {
    const r = at({ hands: [H("7h 2c"), H("7s 3d"), H("4c 5c")] });
    act(r, 0, { a: "play", c: C("7h") });
    expect(r.pending).toBe(2);
    expect(legal(r, 1)).toEqual(H("7s"));
    expect(act(r, 1, { a: "play", c: C("3d") })).toBe("seven");
    act(r, 1, { a: "play", c: C("7s") });
    expect(r.pending).toBe(4);
    expect(r.turn).toBe(2);
    expect(legal(r, 2)).toEqual([]);
    act(r, 2, { a: "draw" });
    expect(r.hands[2].length).toBe(6);
    expect(r.pending).toBe(0);
    expect(r.turn).toBe(0);
    // the 7 stays on top: normal play goes on
    expect(legal(r, 0)).toEqual([]);
    expect(r.log.map((e) => e.k)).toEqual(["play", "play", "take"]);
  });
  it("8 skips the next player; with two players you play again", () => {
    const r = at({ hands: [H("8h 2c"), H("3h"), H("4h")] });
    act(r, 0, { a: "play", c: C("8h") });
    expect(r.turn).toBe(2);
    const r2 = at({ hands: [H("8h 2c"), H("3h")] });
    act(r2, 0, { a: "play", c: C("8h") });
    expect(r2.turn).toBe(0);
  });
  it("an ace reverses the direction (two players: play again)", () => {
    const r = at({ hands: [H("2c"), H("Ah 2d"), H("4h"), H("6h")], turn: 1 });
    act(r, 1, { a: "play", c: C("Ah") });
    expect(r.dir).toBe(-1);
    expect(r.turn).toBe(0);
    expect(next(r, 0)).toBe(3);
    const r2 = at({ hands: [H("Ah 2c"), H("3h")] });
    act(r2, 0, { a: "play", c: C("Ah") });
    expect(r2.turn).toBe(0);
  });
  it("drawing: one card; only the drawn card may then be played, otherwise pass", () => {
    const r = at({ hands: [H("2c Kc"), H("3d")], stock: H("9s 6h") });
    expect(canPass(r, 0)).toBe(false);
    act(r, 0, { a: "draw" });
    expect(r.drawn).toBe(C("6h"));
    expect(legal(r, 0)).toEqual(H("6h"));
    expect(act(r, 0, { a: "draw" })).toBe("drew");
    expect(canPass(r, 0)).toBe(true);
    act(r, 0, { a: "play", c: C("6h") });
    expect(r.turn).toBe(1);
    const r2 = at({ hands: [H("2c"), H("3d")], stock: H("9s") });
    act(r2, 0, { a: "draw" });
    expect(legal(r2, 0)).toEqual([]);
    expect(act(r2, 0, { a: "pass" })).toBe("");
    expect(r2.turn).toBe(1);
  });
  it("an empty stock is refilled from the discards, keeping the top card", () => {
    const r = at({ hands: [H("2c"), H("3d")], stock: [], pile: H("9h Th Qh 5h") });
    act(r, 0, { a: "draw" });
    expect(r.pile).toEqual(H("5h"));
    expect(r.hands[0].length).toBe(2);
    expect(r.stock.length).toBe(2);
    expect(r.reshuffles).toBe(1);
  });
  it("blocked: nothing to draw and nothing fits for everyone → the hand closes", () => {
    const r = at({ hands: [H("2c"), H("3d")], stock: [], pile: H("5h") });
    act(r, 0, { a: "draw" }); act(r, 0, { a: "pass" });
    act(r, 1, { a: "draw" }); act(r, 1, { a: "pass" });
    expect(r.phase).toBe("over");
    expect(r.winner).toBe(-1);
    expect(handScore(r)).toEqual([2, 3]);
  });
  it("going out ends the hand; penalties: face value, Q K 10, A 11, J 25; doubled after a jack", () => {
    expect(handPenalty(H("2s Ts Qh Kd Ac Jh 7s"))).toBe(2 + 10 + 10 + 10 + 11 + 25 + 7);
    const r = at({ hands: [H("9h"), H("Qs 3c")] });
    act(r, 0, { a: "play", c: C("9h") });
    expect(r.phase).toBe("over");
    expect(r.winner).toBe(0);
    expect(handScore(r)).toEqual([0, 13]);
    const r2 = at({ hands: [H("Jc"), H("Qs 3c")] });
    act(r2, 0, { a: "play", c: C("Jc"), suit: HE });
    expect(handScore(r2)).toEqual([0, 26]);
  });
  it("turn checks", () => {
    const r = at({ hands: [H("9h"), H("Qh")] });
    expect(act(r, 1, { a: "play", c: C("Qh") })).toBe("turn");
    expect(act(r, 0, { a: "play", c: C("Qh") })).toBe("notin");
  });
  it("a match over N hands: lowest total wins", () => {
    const m = newMatch(3, 2, 0);
    const r = at({ hands: [[], H("Qs"), H("2c 3c")], winner: 0, phase: "over" });
    book(m, r);
    expect(m.scores).toEqual([0, 10, 5]);
    expect(matchOver(m)).toBe(false);
    book(m, r);
    expect(matchOver(m)).toBe(true);
    expect(leaders(m)).toEqual([0]);
    expect(m.dealer).toBe(2);
  });
});

describe("AI", () => {
  it("infers that a player who drew lacked the suit, the rank and jacks; one who took the 7s lacked 7s", () => {
    const r = at({ hands: [H("9h 2c"), H("Qs Kc 3d"), H("4d 5d")] });
    act(r, 0, { a: "play", c: C("9h") }); // top 9♥
    act(r, 1, { a: "draw" }); act(r, 1, { a: "pass" });
    const bel = infer(knowledge(r, 2));
    expect(bel[1].k).toBe(3);
    for (const c of H("2h Ah 9s 9c Js Jd")) expect(bel[1].mask[c]).toBe(true);
    expect(bel[1].mask[C("Qs")]).toBe(false);
    const rd = readTable(knowledge(r, 2), 80);
    expect(rd.lacks[1]).toEqual([HE]);
    // sampled hands respect it: of rival 1's four cards, three have no heart / 9 / jack
    const rng = seeded(3);
    for (let i = 0; i < 50; i++) {
      const d = sample(knowledge(r, 2), bel, rng);
      expect(d.hands[1].length).toBe(4);
      expect(d.hands[1].filter((c) => bel[1].mask[c]).length).toBeLessThanOrEqual(1);
      expect(new Set([...d.hands.flat(), ...d.stock]).size).toBe(unseen(knowledge(r, 2)).length + 2);
    }
    const r2 = at({ hands: [H("7h 2c"), H("Qs 3d"), H("4d")] });
    act(r2, 0, { a: "play", c: C("7h") });
    act(r2, 1, { a: "draw" });
    const b2 = infer(knowledge(r2, 2));
    for (const c of H("7s 7d 7c")) expect(b2[1].mask[c]).toBe(true);
    expect(b2[1].mask[C("9h")]).toBe(false);
  });
  it("candidates: every fitting card, a jack per suit, drawing", () => {
    const r = at({ hands: [H("9h Jd 5c 2s"), H("3c")] });
    const c = candidates(knowledge(r, 0), true);
    expect(c.filter((x) => x.a === "play" && x.c === C("Jd")).length).toBe(2);
    expect(c.some((x) => x.a === "draw")).toBe(true);
    expect(bestSuit(H("2s 3s Kh Jd"), C("Jd"))).toBe(SP);
  });
  it("stops a rival on one card with a 7 and answers a 7 with a 7", () => {
    const r = at({ hands: [H("7h 9h Kh 4h"), H("2c")] });
    for (const lv of ["normal", "hard"] as const) {
      const res = choose(knowledge(r, 0), lv, 5);
      expect(res.best).toEqual({ a: "play", c: C("7h") });
    }
    const r2 = at({ hands: [H("7s 2h"), H("3c 4c")], pile: H("7h"), pending: 2 });
    expect(choose(knowledge(r2, 0), "normal", 1).best).toEqual({ a: "play", c: C("7s") });
    expect(quickAct(r2, 0, seeded(1))).toEqual({ a: "play", c: C("7s") });
  });
  it("keeps the jack when it has other plays", () => {
    const r = at({ hands: [H("Jc 9h Kh 4s 5s"), H("2c 3c 4c 6d 9d")] });
    const res = choose(knowledge(r, 0), "hard", 2);
    expect(res.best.a === "play" && res.best.c !== C("Jc")).toBe(true);
  });
});

describe("full games", () => {
  it("bot games always finish; cards are conserved", () => {
    for (const n of [2, 3, 4]) for (const lv of ["easy", "normal"] as const) {
      const rng = seeded(n * 31 + lv.length);
      const m = newMatch(n, 2, 0);
      while (!matchOver(m)) {
        const r = deal(n, m.dealer, rng);
        let steps = 0;
        while (r.phase === "play") {
          const s = r.turn;
          const res = lv === "easy" ? { best: quickAct(r, s, rng, 0.2) } : choose(knowledge(r, s), lv, (rng() * 1e9) >>> 0);
          const err = act(r, s, res.best);
          expect(err).toBe("");
          expect(r.hands.flat().length + r.stock.length + r.pile.length).toBe(52);
          if (++steps > 2000) throw new Error("no end");
        }
        book(m, r);
      }
      expect(m.history.length).toBe(2);
    }
  });
  it("many quick-policy hands all finish", () => {
    const rng = seeded(99);
    for (let i = 0; i < 300; i++) {
      const n = 2 + (i % 3);
      const r = deal(n, i % n, rng);
      let steps = 0;
      while (r.phase === "play") {
        const s = r.turn;
        expect(act(r, s, quickAct(r, s, rng, 0.1))).toBe("");
        if (++steps > 3000) throw new Error("no end");
      }
    }
  });
  it("a normal bot beats quick-policy rivals more often than chance", () => {
    const rng = seeded(7);
    let wins = 0;
    const N = 30;
    for (let i = 0; i < N; i++) {
      const r = deal(3, i % 3, rng);
      let steps = 0;
      while (r.phase === "play" && steps++ < 2000) {
        const s = r.turn;
        const x = s === 0 ? choose(knowledge(r, 0), "normal", (rng() * 1e9) >>> 0).best : quickAct(r, s, rng, 0.15);
        act(r, s, x);
      }
      if (r.winner === 0) wins++;
    }
    expect(wins / N).toBeGreaterThan(0.4);
  });
  it("the round survives a JSON round trip (the online message)", () => {
    const r = deal(4, 1, seeded(4));
    const back = JSON.parse(JSON.stringify(r)) as Round;
    expect(back).toEqual(r);
    const s = back.turn;
    expect(act(back, s, quickAct(back, s, seeded(2)))).toBe("");
  });
});

// ---------- sound recipes ----------
import { YEDILI } from "../src/games/yedili/foley";
import { loudNorm } from "../src/core/soundkit";
const SR = 48000;
/** onsets: 2 ms envelope jumps */
function onsets(x: Float32Array): number[] {
  const w = Math.round(0.002 * SR), env: number[] = [];
  for (let i = 0; i + w < x.length; i += w) { let m = 0; for (let j = i; j < i + w; j++) m = Math.max(m, Math.abs(x[j])); env.push(m); }
  const pk = Math.max(...env), out: number[] = [];
  let last = -100;
  for (let i = 0; i < env.length; i++) { const before = i ? Math.max(...env.slice(Math.max(0, i - 4), i)) : 0; if (env[i] > 0.3 * pk && env[i] > 1.5 * before && i - last > 20) { out.push((i * w) / SR); last = i; } }
  return out;
}
describe("sound recipes", () => {
  it("every Yedili sound renders finite, audible, below clipping", () => {
    for (const d of Object.values(YEDILI)) for (const s of d.s) {
      const x = loudNorm(s(SR), d.loud, SR);
      let pk = 0, bad = false;
      for (const v of x) { if (!Number.isFinite(v)) bad = true; pk = Math.max(pk, Math.abs(v)); }
      expect(bad).toBe(false);
      expect(pk).toBeLessThan(1);
      expect(pk).toBeGreaterThan(0.01);
    }
  });
  it("a knock is two raps ~0.11–0.14 s apart; taking four pulls is longer than taking two", () => {
    const k = YEDILI["ye.knock"].s[0](SR);
    const on = onsets(k);
    expect(on.length).toBe(2);
    expect(on[1] - on[0]).toBeGreaterThan(0.09);
    expect(on[1] - on[0]).toBeLessThan(0.16);
    expect(YEDILI["ye.take4"].s[0](SR).length).toBeGreaterThan(YEDILI["ye.take2"].s[0](SR).length);
  });
});
