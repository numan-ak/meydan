import { describe, expect, it } from "vitest";
import {
  F0, WASTE, apply, autoDest, canAutoFinish, clone, deal, finishKlondike, fits, hidden, home, legalMoves, movable, nextSafe, rankOf, safeHome, suitOf, top, total, why, won,
  type Move, type St,
} from "../src/games/pasyans/engine";
import { choose, determinize, edges, flat, key, primitive, score, shorten, solve, talon, unseen } from "../src/games/pasyans/solver";
import { findWinnable, pasyansTasks } from "../src/games/pasyans/tasks";
import { rng } from "../src/games/pasyans/engine";

// Klondike uid = suit * 13 + rank (0 ♠, 1 ♥, 2 ♦, 3 ♣; rank 0 = A .. 12 = K)
const K = (su: number, r: number) => su * 13 + r;
const SP = 0, HE = 1, DI = 2, CL = 3;
/** a hand-made Klondike position */
function kpos(t: number[][], down: number[], o: Partial<St> = {}): St {
  return { kind: "k", draw: 1, suits: 4, t, down, stock: [], waste: [], f: [0, 0, 0, 0], runs: [], passes: 0, moves: 0, ...o };
}
const replay = (s: St, ms: Move[]) => { for (const m of ms) s = apply(s, m).s; return s; };
const sorted = (a: number[]) => a.slice().sort((x, y) => x - y);

describe("deal", () => {
  it("Klondike: 1..7 cards per column, the top one face up, 24 in the stock, all 52 once", () => {
    const s = deal({ kind: "k", draw: 1 }, 42);
    expect(s.t.map((p) => p.length)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(s.down).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(s.stock.length).toBe(24);
    expect(sorted([...s.t.flat(), ...s.stock])).toEqual(Array.from({ length: 52 }, (_, i) => i));
    expect(hidden(s)).toBe(21);
  });
  it("Spider: 6,6,6,6 then 5 per column, 50 in the stock, 104 cards; suits by the chosen count", () => {
    for (const suits of [1, 2, 4] as const) {
      const s = deal({ kind: "s", suits }, 7);
      expect(s.t.map((p) => p.length)).toEqual([6, 6, 6, 6, 5, 5, 5, 5, 5, 5]);
      expect(s.down).toEqual([5, 5, 5, 5, 4, 4, 4, 4, 4, 4]);
      expect(s.stock.length).toBe(50);
      const all = [...s.t.flat(), ...s.stock];
      expect(new Set(all).size).toBe(104);
      const per = [0, 0, 0, 0];
      for (const u of all) per[suitOf(s, u)]++;
      expect(per.filter((x) => x > 0).length).toBe(suits);
      expect(per.filter((x) => x > 0).every((x) => x === 104 / suits)).toBe(true);
    }
  });
  it("the same seed always gives the same deal (races rely on it), and survives JSON", () => {
    const a = deal({ kind: "k", draw: 3 }, 12345), b = deal({ kind: "k", draw: 3 }, 12345), c = deal({ kind: "k", draw: 3 }, 12346);
    expect(a).toEqual(b);
    expect(JSON.stringify(a.t) === JSON.stringify(c.t)).toBe(false);
    const moves = legalMoves(a).slice(0, 1);
    expect(replay(JSON.parse(JSON.stringify(a)), moves)).toEqual(replay(b, moves));
  });
});

describe("Klondike rules", () => {
  it("builds down in alternating colours; only a King goes to an empty column", () => {
    const s = kpos([[K(SP, 7)], [K(HE, 6)], [K(DI, 6)], [K(SP, 6)], [], [K(HE, 12)]], [0, 0, 0, 0, 0, 0]);
    expect(fits(s, K(HE, 6), 0)).toBe(true); // red 7 on black 8
    expect(fits(s, K(SP, 6), 0)).toBe(false); // black on black
    expect(why(s, { k: "mv", a: 3, b: 0, n: 1 })).toBe("rule");
    expect(why(s, { k: "mv", a: 1, b: 4, n: 1 })).toBe("king");
    expect(why(s, { k: "mv", a: 5, b: 4, n: 1 })).toBe("");
    expect(why(s, { k: "mv", a: 2, b: 0, n: 1 })).toBe("");
  });
  it("turns an uncovered face-down card automatically", () => {
    const s = kpos([[K(CL, 3), K(HE, 6)], [K(SP, 7)]], [1, 0]);
    const { s: s2, fx } = apply(s, { k: "mv", a: 0, b: 1, n: 1 });
    expect(s2.down[0]).toBe(0);
    expect(fx.flipped).toEqual([0]);
    expect(s2.t[1]).toEqual([K(SP, 7), K(HE, 6)]);
  });
  it("foundations take Ace up by suit; a top card may come back", () => {
    let s = kpos([[K(HE, 0)], [K(HE, 1)], [K(SP, 2)]], [0, 0, 0]);
    expect(why(s, { k: "mv", a: 1, b: F0 + HE, n: 1 })).toBe("found");
    s = apply(s, { k: "mv", a: 0, b: F0 + HE, n: 1 }).s;
    s = apply(s, { k: "mv", a: 1, b: F0 + HE, n: 1 }).s;
    expect(s.f[HE]).toBe(2);
    expect(why(s, { k: "mv", a: 2, b: F0 + HE, n: 1 })).toBe("found"); // wrong suit
    s = apply(s, { k: "mv", a: F0 + HE, b: 2, n: 1 }).s; // red 2 back on the black 3
    expect(s.f[HE]).toBe(1);
    expect(top(s.t[2])).toBe(K(HE, 1));
  });
  it("draw 1 and draw 3 turn the stock; an empty stock turns the waste back over, in order", () => {
    const base = kpos([], [], { stock: [1, 2, 3, 4, 5], draw: 3 });
    let s = apply(base, { k: "draw" }).s;
    expect(s.waste).toEqual([5, 4, 3]);
    s = apply(s, { k: "draw" }).s;
    expect(s.waste).toEqual([5, 4, 3, 2, 1]);
    expect(s.stock).toEqual([]);
    const r = apply(s, { k: "draw" });
    expect(r.fx.recycled).toBe(true);
    expect(r.s.stock).toEqual([1, 2, 3, 4, 5]);
    expect(r.s.passes).toBe(1);
    const one = apply({ ...base, draw: 1 }, { k: "draw" }).s;
    expect(one.waste).toEqual([5]);
    // only the waste's top card plays
    expect(why(kpos([[]], [0], { waste: [K(SP, 0), K(HE, 12)] }), { k: "mv", a: WASTE, b: 0, n: 1 })).toBe("");
    expect(why(kpos([[]], [0], { waste: [K(SP, 0), K(HE, 12)] }), { k: "mv", a: WASTE, b: F0 + SP, n: 1 })).toBe("found");
  });
  it("illegal moves are refused", () => {
    const s = deal({ kind: "k", draw: 1 }, 3);
    let threw = false;
    try { apply(s, { k: "mv", a: 6, b: 0, n: 7 }); } catch { threw = true; }
    expect(threw).toBe(true);
    expect(why(s, { k: "deal" })).toBe("none");
  });
  it("safe moves home: only when both opposite-colour cards one lower are home", () => {
    const s = kpos([], [], { f: [2, 1, 1, 2] }); // ♠ A2, ♥ A, ♦ A, ♣ A2
    expect(safeHome(s, K(HE, 1))).toBe(true); // a 2
    expect(safeHome(s, K(SP, 2))).toBe(false); // black 3 needs both red 2s home
    expect(safeHome({ ...s, f: [2, 2, 2, 2] }, K(SP, 2))).toBe(true);
    const t = kpos([[K(HE, 0)]], [0]);
    expect(nextSafe(t)).toEqual({ k: "mv", a: 0, b: F0 + HE, n: 1 });
  });
  it("auto-finish plays everything home once nothing is face down", () => {
    // four columns, each a descending run of one suit pair, plus a small talon
    const t: number[][] = [[], [], [], []];
    const f = [0, 0, 0, 0];
    for (let r = 12; r >= 2; r--) { t[0].push(K(r % 2 ? SP : HE, r)); t[1].push(K(r % 2 ? HE : SP, r)); t[2].push(K(r % 2 ? CL : DI, r)); t[3].push(K(r % 2 ? DI : CL, r)); }
    const s = kpos(t, [0, 0, 0, 0], { stock: [K(SP, 1), K(HE, 0)], waste: [K(SP, 0), K(HE, 1), K(DI, 0), K(DI, 1), K(CL, 0), K(CL, 1)], f });
    expect(canAutoFinish(s)).toBe(true);
    const ms = finishKlondike(s)!;
    expect(ms !== null).toBe(true);
    expect(won(replay(s, ms))).toBe(true);
  });
  it("a tap sends a card home first, then to the best column", () => {
    const s = kpos([[K(HE, 0)], [K(SP, 2)], [K(HE, 1)], [K(CL, 2)]], [0, 0, 0, 0]);
    expect(autoDest(s, 0, 1)).toBe(F0 + HE);
    expect([1, 3]).toContain(autoDest(s, 2, 1));
    expect(autoDest(kpos([[K(SP, 5)]], [0]), 0, 1)).toBe(null);
  });
});

describe("Spider rules", () => {
  // one suit: every card is a spade; uid u has rank u % 13
  const spos = (t: number[][], down: number[], o: Partial<St> = {}): St =>
    ({ kind: "s", draw: 1, suits: 1, t, down, stock: [], waste: [], f: [0, 0, 0, 0], runs: [], passes: 0, moves: 0, ...o });
  it("any card goes on one higher; only a run of one suit moves together", () => {
    const s: St = { ...deal({ kind: "s", suits: 2 }, 1) };
    // 2 suits: uid block 0 spades, block 1 hearts
    const sp = (r: number) => r, he = (r: number) => 13 + r;
    const x: St = { ...s, t: [[sp(7), he(6), sp(5)], [sp(8)], [he(7)], []], down: [0, 0, 0, 0], stock: [] };
    expect(movable(x, 0)).toBe(1); // ♥6 ♠5 are different suits
    expect(why(x, { k: "mv", a: 0, b: 2, n: 2 })).toBe("run");
    expect(why(x, { k: "mv", a: 0, b: 3, n: 1 })).toBe(""); // any card to an empty column
    const y: St = { ...x, t: [[sp(7), sp(6), sp(5)], [sp(8)], [he(7)], []] };
    expect(movable(y, 0)).toBe(3);
    expect(why(y, { k: "mv", a: 0, b: 1, n: 3 })).toBe("");
    expect(why(y, { k: "mv", a: 0, b: 2, n: 2 })).toBe(""); // ♠6♠5 onto ♥7: any suit
  });
  it("dealing needs every column filled and puts one card on each", () => {
    const s = deal({ kind: "s", suits: 1 }, 5);
    const d = apply(s, { k: "deal" }).s;
    expect(d.t.map((p) => p.length)).toEqual(s.t.map((p) => p.length + 1));
    expect(d.stock.length).toBe(40);
    const e = { ...clone(s), t: s.t.map((p, i) => (i === 3 ? [] : p.slice())), down: s.down.map((x, i) => (i === 3 ? 0 : x)) };
    expect(why(e, { k: "deal" })).toBe("empty");
  });
  it("a finished King→Ace run leaves the table and turns the card under it", () => {
    const run = Array.from({ length: 12 }, (_, i) => 12 - i); // K..2 of block 0
    const s = spos([[26 + 5, ...run], [0], [40]], [1, 0, 0]);
    const { s: s2, fx } = apply(s, { k: "mv", a: 1, b: 0, n: 1 });
    expect(s2.runs).toEqual([0]);
    expect(s2.t[0]).toEqual([31]);
    expect(s2.down[0]).toBe(0);
    expect(fx.run).toBe(0);
    expect(fx.flipped).toEqual([0]);
    expect(home(s2)).toBe(13);
  });
});

describe("solver", () => {
  it("the position key ignores column order, but not the cards", () => {
    const s = deal({ kind: "k", draw: 1 }, 9);
    const sw = { ...clone(s), t: [s.t[3], s.t[1], s.t[2], s.t[0], s.t[4], s.t[5], s.t[6]], down: [s.down[3], s.down[1], s.down[2], s.down[0], s.down[4], s.down[5], s.down[6]] };
    expect(key(sw)).toBe(key(s));
    const d = apply(s, { k: "draw" }).s;
    expect(key(d)).toBe(key(s)); // draw 1: where the talon cycle stands doesn't matter
    const d3 = deal({ kind: "k", draw: 3 }, 9);
    expect(key(apply(d3, { k: "draw" }).s)).not.toBe(key(d3)); // draw 3: it does
  });
  it("the talon lists every card the stock can bring up (draw 3 reaches only every third)", () => {
    const s = kpos([], [], { stock: [1, 2, 3, 4, 5, 6], draw: 3 });
    const t = talon(s);
    expect(sorted(t.map((x) => x.c))).toEqual([1, 4]);
    expect(t.find((x) => x.c === 4)!.d).toBe(1);
    const one = talon({ ...s, draw: 1 });
    expect(sorted(one.map((x) => x.c))).toEqual([1, 2, 3, 4, 5, 6]);
  });
  it("finds Klondike wins whose lines replay to a won game", () => {
    let wins = 0;
    for (const sd of [7919, 15838, 31676, 39595]) {
      const s = deal({ kind: "k", draw: 1 }, sd);
      const r = solve(s, { nodes: 30000 });
      if (r.status !== "win") continue;
      wins++;
      expect(won(replay(s, flat(r.edges)))).toBe(true);
      expect(r.len).toBe(flat(r.edges).length);
    }
    expect(wins).toBeGreaterThanOrEqual(3);
    const d3 = deal({ kind: "k", draw: 3 }, 7919 * 5);
    const r3 = solve(d3, { nodes: 30000 });
    if (r3.status === "win") expect(won(replay(d3, flat(r3.edges)))).toBe(true);
  });
  it("proves a loss when every position has been searched", () => {
    // ♦ and ♣ home, ♠ and ♥ up to the Jack; the two Queens lie under the other colour's King, and no column is free
    const s = kpos([[K(HE, 11), K(SP, 12)], [K(SP, 11), K(HE, 12)]], [1, 1], { f: [11, 11, 13, 13] });
    const r = solve(s, { nodes: 10000, prove: true });
    expect(r.status).toBe("lose");
    // one free column makes it winnable
    const w = solve({ ...s, t: [...s.t, []], down: [1, 1, 0] }, { nodes: 10000, prove: true });
    expect(w.status).toBe("win");
  });
  it("solves a one-suit Spider deal", () => {
    const s = deal({ kind: "s", suits: 1 }, 7919 * 4);
    const r = solve(s, { nodes: 60000 });
    expect(r.status).toBe("win");
    const end = replay(s, flat(r.edges));
    expect(won(end)).toBe(true);
    expect(end.runs.length).toBe(8);
  });
  it("shortening keeps the line winning", () => {
    const s = deal({ kind: "k", draw: 1 }, 7919);
    const r = solve(s, { nodes: 30000 });
    expect(r.status).toBe("win");
    const e = shorten(s, r.edges);
    expect(won(replay(s, flat(e)))).toBe(true);
    expect(flat(e).length).toBeLessThanOrEqual(flat(r.edges).length);
  });
  it("edges and primitive moves are all legal", () => {
    for (const s of [deal({ kind: "k", draw: 3 }, 11), deal({ kind: "s", suits: 2 }, 11)]) {
      for (const e of edges(s, false)) expect(replay(s, e).moves).toBe(e.length);
      for (const m of primitive(s)) expect(why(s, m)).toBe("");
    }
  });
});

describe("the fair players", () => {
  it("determinizing shuffles only the unseen cards", () => {
    const s = deal({ kind: "k", draw: 1 }, 21);
    const d = determinize(s, rng(3));
    expect(sorted(unseen(d))).toEqual(sorted(unseen(s)));
    for (let p = 0; p < 7; p++) expect(top(d.t[p])).toBe(top(s.t[p]));
    expect(unseen(s).length).toBe(21 + 24);
    // after one pass the stock is known
    let x = s;
    for (let i = 0; i < 25; i++) x = apply(x, { k: "draw" }).s;
    expect(x.passes).toBe(1);
    expect(unseen(x).length).toBe(21);
    expect(determinize(x, rng(1)).stock).toEqual(x.stock);
  });
  it("every level returns a legal move", () => {
    for (const s of [deal({ kind: "k", draw: 1 }, 5), deal({ kind: "s", suits: 1 }, 5)]) {
      for (const lv of ["easy", "normal", "hard"] as const) {
        const c = choose(s, lv, 1);
        expect(c.m !== null).toBe(true);
        expect(why(s, c.m!)).toBe("");
        if (lv === "hard" && c.line) expect(won(replay(s, c.line))).toBe(true);
      }
    }
  });
  it("full games by the easy and normal players always end", () => {
    for (const [lv, kind, sd] of [["easy", "k", 1], ["easy", "s", 2], ["normal", "k", 3]] as const) {
      let s = deal(kind === "k" ? { kind, draw: 1 } : { kind, suits: 1 }, sd);
      const seen = [key(s)];
      let best = -1e9, stall = 0, moves = 0;
      while (!won(s) && moves < 1200) {
        const c = choose(s, lv, moves, seen.slice(-400));
        if (!c.m) break;
        s = apply(s, c.m).s; moves++;
        seen.push(key(s));
        const sc = score(s);
        if (sc > best + 0.01) { best = sc; stall = 0; } else if (++stall > 90) break;
      }
      expect(moves).toBeLessThan(1200);
      expect(home(s)).toBeLessThanOrEqual(total(s));
    }
  });
  it("finds a winnable deal and the worker tasks answer", () => {
    const f = findWinnable({ kind: "k", draw: 1 }, 99);
    expect(f.status).toBe("win");
    expect(solve(deal({ kind: "k", draw: 1 }, f.seed), { nodes: 30000 }).status).toBe("win");
    const s = deal({ kind: "k", draw: 1 }, f.seed);
    const r = pasyansTasks["pasyans.solve"]({ s, nodes: 30000 }, () => {}) as { status: string; line: Move[] };
    expect(r.status).toBe("win");
    expect(won(replay(s, r.line))).toBe(true);
    // the messages survive structured cloning (the worker and race rooms send JSON-like data)
    const c = pasyansTasks["pasyans.choose"](JSON.parse(JSON.stringify({ s, level: "easy", seed: 1 })), () => {}) as { m: Move };
    expect(why(s, c.m)).toBe("");
  });
});

describe("moves stay consistent", () => {
  it("random legal play never loses or duplicates a card", () => {
    const r = rng(77);
    for (const o of [{ kind: "k" as const, draw: 3 as const }, { kind: "s" as const, suits: 4 as const }]) {
      let s = deal(o, 17);
      const n = total(s);
      for (let i = 0; i < 400; i++) {
        const ms = legalMoves(s);
        if (!ms.length) break;
        s = apply(s, ms[Math.floor(r() * ms.length)]).s;
        const inPlay = [...s.t.flat(), ...s.stock, ...s.waste];
        expect(new Set(inPlay).size).toBe(inPlay.length);
        expect(inPlay.length + home(s)).toBe(n);
        for (let p = 0; p < s.t.length; p++) expect(s.down[p]).toBeLessThanOrEqual(Math.max(0, s.t[p].length - (s.t[p].length ? 1 : 0)));
      }
      void rankOf;
    }
  });
});
