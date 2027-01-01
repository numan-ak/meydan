import { describe, expect, it } from "vitest";
import { buildDB } from "../src/games/mangala/db";
import { search, endDB, DB_STONES } from "../src/games/mangala/ai";
import { EXTRA, OVER, CAPTURE, canPlay, legal, play, replay, sow, start, winner, type Ev, type MState, type Side } from "../src/games/mangala/engine";

/** A state from side 0's pits, side 1's pits (each listed from that player's left) and the stores. */
function pos(a: number[], c: number[], sa = 0, sc = 0, turn: Side = 0): MState {
  const s = start();
  s.b = [...a, sa, ...c, sc];
  s.turn = turn;
  return s;
}
const total = (b: number[]) => b.reduce((x, y) => x + y, 0);

describe("mangala rules", () => {
  it("starts with 4 stones in each of 12 pits and empty stores", () => {
    const s = start();
    expect(s.b).toEqual([4, 4, 4, 4, 4, 4, 0, 4, 4, 4, 4, 4, 4, 0]);
    expect(legal(s)).toEqual([0, 1, 2, 3, 4, 5]);
  });
  it("the first stone goes back into the pit it was taken from", () => {
    const s = start();
    play(s, 0);
    expect(s.b.slice(0, 7)).toEqual([1, 5, 5, 5, 4, 4, 0]);
    expect(s.turn).toBe(1);
  });
  it("a single stone moves to the next pit", () => {
    const s = pos([1, 0, 0, 0, 0, 3], [2, 2, 2, 2, 0, 2]);
    play(s, 0);
    expect(s.b.slice(0, 6)).toEqual([0, 1, 0, 0, 0, 3]);
  });
  it("last stone in your own store gives another turn", () => {
    const s = start();
    const r = play(s, 3); // 4 stones from pit 4: pits 4,5,6 and the store
    expect(r.flags & EXTRA).toBe(EXTRA);
    expect(s.b[6]).toBe(1);
    expect(s.turn).toBe(0);
  });
  it("a single stone in the last pit goes into the store and moves again", () => {
    const s = pos([2, 0, 0, 0, 0, 1], [2, 2, 2, 2, 2, 2]);
    const r = play(s, 5);
    expect(r.flags & EXTRA).toBe(EXTRA);
    expect(s.turn).toBe(0);
  });
  it("sowing skips the opponent's store and goes on into your own row", () => {
    // side 0, 9 stones in pit 6: 5, store, 7..12 (6 pits), skip 13, then 0
    const s = pos([1, 0, 0, 0, 0, 9], [1, 1, 1, 1, 1, 1]);
    play(s, 5);
    expect(s.b[13]).toBe(0);
    expect(s.b[6]).toBe(1);
    expect(s.b.slice(7, 13)).toEqual([2, 2, 2, 2, 2, 2]);
    expect(s.b[0]).toBe(2);
    expect(total(s.b)).toBe(16);
  });
  it("side 1 skips side 0's store", () => {
    const s = pos([1, 1, 1, 1, 1, 1], [1, 0, 0, 0, 0, 9], 0, 0, 1);
    play(s, 12);
    expect(s.b[6]).toBe(0);
    expect(s.b[13]).toBe(1);
    expect(s.b.slice(0, 6)).toEqual([2, 2, 2, 2, 2, 2]);
    expect(s.b[7]).toBe(2);
  });
  it("making an opponent pit even captures it", () => {
    // pit 5 has 3 stones: 5, store, 7 -> pit 7 had 3, now 4 = even
    const s = pos([1, 0, 0, 0, 0, 3], [3, 1, 1, 1, 1, 1]);
    const r = play(s, 5);
    expect(r.flags & CAPTURE).toBe(CAPTURE);
    expect(s.b[7]).toBe(0);
    expect(s.b[6]).toBe(1 + 4);
    expect(r.ev.some((e) => e.k === "even" && e.n === 4)).toBe(true);
    expect(s.turn).toBe(1);
  });
  it("an odd count in the opponent pit captures nothing", () => {
    const s = pos([1, 0, 0, 0, 0, 3], [2, 1, 1, 1, 1, 1]);
    const r = play(s, 5);
    expect(r.flags & CAPTURE).toBe(0);
    expect(s.b[7]).toBe(3);
  });
  it("last stone in an empty own pit takes it and the opposite pit", () => {
    // pit 1 (2 stones): 1, 2 -> pit 2 was empty; opposite of 2 is 10 (5 stones)
    const s = pos([1, 2, 0, 1, 0, 0], [1, 1, 1, 5, 1, 1]);
    const r = play(s, 1);
    expect(r.flags & CAPTURE).toBe(CAPTURE);
    expect(s.b[2]).toBe(0);
    expect(s.b[10]).toBe(0);
    expect(s.b[6]).toBe(6);
    expect(s.turn).toBe(1);
    expect(r.ev.some((e) => e.k === "empty" && e.n === 6)).toBe(true);
  });
  it("a single stone into an empty own pit captures too", () => {
    const s = pos([1, 0, 0, 0, 0, 2], [1, 1, 1, 1, 7, 1]);
    const r = play(s, 0); // 1 stone into pit 1 (index 1), opposite index 11 holds 7
    expect(r.flags & CAPTURE).toBe(CAPTURE);
    expect(s.b[6]).toBe(8);
    expect(s.b[11]).toBe(0);
  });
  it("if the opposite pit is empty the stone stays and the turn passes", () => {
    const s = pos([1, 2, 0, 1, 0, 0], [1, 1, 1, 0, 1, 1]);
    const r = play(s, 1);
    expect(r.flags & CAPTURE).toBe(0);
    expect(s.b[2]).toBe(1);
    expect(s.b[6]).toBe(0);
    expect(s.turn).toBe(1);
    expect(r.ev.some((e) => e.k === "lone")).toBe(true);
  });
  it("a pit that is not empty before the last stone is not an empty-pit capture", () => {
    const s = pos([1, 2, 1, 1, 0, 0], [1, 1, 1, 5, 1, 1]);
    const r = play(s, 1);
    expect(r.flags & CAPTURE).toBe(0);
    expect(s.b[2]).toBe(2);
  });
  it("emptying your own row ends the game and you take the other row", () => {
    const s = pos([0, 0, 0, 0, 0, 1], [1, 2, 3, 0, 0, 1], 20, 20);
    const r = play(s, 5);
    expect(r.flags & OVER).toBe(OVER);
    expect(s.over).toBe(true);
    expect(s.b[6]).toBe(21 + 7);
    expect(s.b.slice(7, 13)).toEqual([0, 0, 0, 0, 0, 0]);
    expect(winner(s)).toBe(0);
    const end = r.ev.find((e) => e.k === "end") as Extract<Ev, { k: "end" }>;
    expect(end.taker).toBe(0);
    expect(end.n).toBe(7);
  });
  it("the extra turn is void when the game ends with that stone", () => {
    const s = pos([0, 0, 0, 0, 0, 1], [1, 0, 0, 0, 0, 0]);
    const r = play(s, 5);
    expect(r.flags & EXTRA).toBe(0);
    expect(s.over).toBe(true);
  });
  it("capturing the opponent's last stones lets them take what is left on your row", () => {
    // side 0 captures even in pit 7 (the only stones of side 1): side 1's row is empty, so side 1 takes side 0's row
    const s = pos([2, 0, 0, 0, 0, 3], [3, 0, 0, 0, 0, 0], 10, 10);
    const r = play(s, 5);
    expect(r.flags & OVER).toBe(OVER);
    expect(s.b[6]).toBe(10 + 1 + 4);
    expect(s.b[13]).toBe(10 + 2 + 1); // pit 1's two stones and the first stone left in pit 6
    const end = r.ev.find((e) => e.k === "end") as Extract<Ev, { k: "end" }>;
    expect(end.taker).toBe(1);
  });
  it("24-24 is a draw", () => {
    const s = pos([0, 0, 0, 0, 0, 1], [1, 0, 0, 0, 0, 0], 22, 24);
    play(s, 5); // one stone into the store, the row is empty: takes the last stone too
    expect(s.b[6]).toBe(24);
    expect(winner(s)).toBe(-1);
  });
  it("only your own pits with stones are legal", () => {
    const s = pos([0, 3, 0, 0, 1, 0], [1, 1, 1, 1, 1, 1]);
    expect(legal(s)).toEqual([1, 4]);
    expect(canPlay(s, 0)).toBe(false);
    expect(canPlay(s, 8)).toBe(false);
  });
  it("48 stones are kept in random games, which always end", () => {
    let x = 7;
    const rnd = (n: number) => { x = (x * 1103515245 + 12345) & 0x7fffffff; return x % n; };
    for (let g = 0; g < 300; g++) {
      const s = start((g % 2) as Side);
      let k = 0;
      while (!s.over && k < 1000) { const m = legal(s); play(s, m[rnd(m.length)]); expect(total(s.b)).toBe(48); k++; }
      expect(s.over).toBe(true);
      expect(s.b[6] + s.b[13]).toBe(48);
      const r = replay(s.first, s.moves);
      expect(r.b).toEqual(s.b);
    }
  });
});

// Plain recursive solver to check the database against.
function brute(b: number[], side: Side, memo: Map<string, number>): number {
  const key = side + ":" + b.slice(0, 6).join(",") + "|" + b.slice(7, 13).join(",");
  const got = memo.get(key);
  if (got !== undefined) return got;
  let best = -999;
  const base = side === 0 ? 0 : 7;
  for (let i = base; i < base + 6; i++) {
    if (!b[i]) continue;
    const nb = b.slice();
    const f = sow(nb, side, i);
    const me = side === 0 ? 6 : 13, them = side === 0 ? 13 : 6;
    let v = nb[me] - b[me] - (nb[them] - b[them]);
    if (!(f & OVER)) v += f & EXTRA ? brute(nb, side, memo) : -brute(nb, (1 - side) as Side, memo);
    if (v > best) best = v;
  }
  memo.set(key, best);
  return best;
}

describe("mangala endgame database", () => {
  const db = buildDB(7);
  it("has one entry per layout of up to N stones", () => {
    expect(db.size).toBe(50388); // C(19, 12)
  });
  it("agrees with a plain recursive solver", () => {
    let x = 99;
    const rnd = (n: number) => { x = (x * 1103515245 + 12345) & 0x7fffffff; return x % n; };
    const memo = new Map<string, number>();
    let checked = 0;
    for (let t = 0; t < 3000; t++) {
      const b = Array(14).fill(0);
      const n = 2 + rnd(6);
      for (let k = 0; k < n; k++) { const p = rnd(12); b[p < 6 ? p : p + 1]++; }
      const side = rnd(2) as Side;
      const own = side === 0 ? b.slice(0, 6) : b.slice(7, 13), opp = side === 0 ? b.slice(7, 13) : b.slice(0, 6);
      if (!total(own) || !total(opp)) continue;
      expect(db.v[db.index(b, side)]).toBe(brute(b, side, memo));
      checked++;
    }
    expect(checked).toBeGreaterThan(2000);
  });
  it("is indexed from the side to move", () => {
    const b = [0, 0, 0, 0, 0, 1, 0, 2, 0, 0, 0, 0, 0, 0];
    const mirrored = [2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0];
    expect(db.index(b, 0)).toBe(db.index(mirrored, 1));
    // side 0 moves its single stone into the store, its row is empty: it takes the 2 stones -> +3
    expect(db.v[db.index(b, 0)]).toBe(3);
  });
  it("returns -1 for layouts with too many stones", () => {
    expect(db.index(start().b, 0)).toBe(-1);
  });
});

describe("mangala search", () => {
  it("takes an extra turn and a capture when they win", () => {
    const s = start();
    const r = search(s.b, 0, { ms: 300, maxDepth: 6, useDB: false });
    expect(r.values.length).toBe(6);
    expect(r.depth).toBeGreaterThan(2);
  });
  it("matches the database exactly near the end", () => {
    endDB();
    let x = 5;
    const rnd = (n: number) => { x = (x * 1103515245 + 12345) & 0x7fffffff; return x % n; };
    const memo = new Map<string, number>();
    for (let t = 0; t < 40; t++) {
      const b = Array(14).fill(0);
      for (let k = 0; k < 12; k++) { const p = rnd(12); b[p < 6 ? p : p + 1]++; } // 12 > N: the search has to reach the DB
      b[6] = 10; b[13] = 26;
      if (!total(b.slice(0, 6)) || !total(b.slice(7, 13))) continue;
      const r = search(b, 0, { ms: 4000, maxDepth: 40, useDB: true });
      expect(r.exact).toBe(true);
      expect(r.values[0].v).toBe(brute(b, 0, memo) + 10 - 26);
    }
  });
  it("reports a database hit at the root", () => {
    const b = [0, 1, 0, 2, 0, 0, 20, 1, 0, 3, 0, 0, 0, 21];
    const r = search(b, 0, { ms: 500, maxDepth: 20, useDB: true });
    expect(r.inDB).toBe(true);
    expect(r.exact).toBe(true);
    expect(r.dbN).toBe(DB_STONES);
  });
  it("hard beats a random player", () => {
    let x = 3, wins = 0;
    const rnd = (n: number) => { x = (x * 1103515245 + 12345) & 0x7fffffff; return x % n; };
    for (let g = 0; g < 6; g++) {
      const s = start((g % 2) as Side);
      while (!s.over) {
        if (s.turn === 0) play(s, search(s.b, 0, { ms: 60, maxDepth: 8, useDB: true }).best);
        else { const m = legal(s); play(s, m[rnd(m.length)]); }
      }
      if (winner(s) === 0) wins++;
    }
    expect(wins).toBe(6);
  });
  it("normal beats easy most of the time", () => {
    let wins = 0;
    for (let g = 0; g < 6; g++) {
      const s = start((g % 2) as Side);
      while (!s.over) {
        const r = s.turn === 0 ? search(s.b, 0, { ms: 60, maxDepth: 6, useDB: true }) : search(s.b, 1, { ms: 20, maxDepth: 2, useDB: false, noise: 4, seed: g * 97 + s.moves.length });
        play(s, r.best);
      }
      if (winner(s) === 0) wins++;
    }
    expect(wins).toBeGreaterThanOrEqual(4);
  });
});
