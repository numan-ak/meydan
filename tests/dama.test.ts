import { describe, expect, it } from "vitest";
import { hash, hashAfter, search } from "../src/games/dama/ai";
import { QUIET_DRAW, moves, notation, play, result, start, type DState } from "../src/games/dama/engine";
import { marks, none, step } from "../src/games/dama/pick";

const empty = (side: 1 | -1 = 1): DState => ({ b: new Int8Array(64), side, quiet: 0 });
const at = (n: string) => (8 - Number(n[1])) * 8 + n.charCodeAt(0) - 97;

describe("dama rules", () => {
  it("has 16 men each and white's opening moves", () => {
    const s = start();
    expect([...s.b].filter((v) => v === 1).length).toBe(16);
    // Only the front row (rank 3) can move: 8 forward moves; sideways is blocked.
    expect(moves(s).length).toBe(8);
  });
  it("men cannot capture backwards", () => {
    const s = empty();
    s.b[at("d4")] = 1; s.b[at("d3")] = -1;
    expect(moves(s).every((m) => m.caps.length === 0)).toBe(true);
  });
  it("forces the sequence that captures the most pieces", () => {
    const s = empty();
    s.b[at("a2")] = 1;
    s.b[at("a3")] = -1; s.b[at("a5")] = -1; // two in a row up the a-file
    s.b[at("b2")] = -1; // a single sideways capture is also possible
    s.b[at("h8")] = -1;
    const ms = moves(s);
    expect(ms.length).toBe(1);
    expect(ms[0].caps.length).toBe(2);
  });
  it("kings fly and capture from a distance", () => {
    const s = empty();
    s.b[at("a1")] = 2; s.b[at("a6")] = -1; s.b[at("h8")] = -1;
    const ms = moves(s);
    expect(ms.every((m) => m.caps.length === 1)).toBe(true);
    expect(ms.map((m) => m.path[1]).sort()).toEqual([at("a7"), at("a8")].sort());
  });
  it("promotes on the last row", () => {
    const s = empty();
    s.b[at("c7")] = 1; s.b[at("h1")] = -1;
    const m = moves(s).find((x) => x.path[1] === at("c8"))!;
    expect(m.promote).toBe(true);
    play(s, m);
    expect(s.b[at("c8")]).toBe(2);
  });
  it("a side with no pieces loses", () => {
    const s = empty();
    s.b[at("c3")] = 1;
    expect(result(s)).toEqual({ over: true, winner: 1 });
  });
});

describe("dama AI", () => {
  it("takes a free piece", () => {
    const s = empty();
    s.b[at("d4")] = 1; s.b[at("d5")] = -1; s.b[at("a8")] = -1; s.b[at("h1")] = 1;
    const r = search(s, { ms: 1500, maxDepth: 4 });
    expect(r.best?.caps.length).toBe(1);
  });
});


describe("dama rules (more)", () => {
  it("removes captured pieces at once, so a piece cannot be jumped twice", () => {
    const s = empty();
    s.b[at("d1")] = 2; s.b[at("d3")] = -1; s.b[at("h8")] = -1;
    // After taking d3 the king may not come back through d-file to take it again.
    expect(moves(s).every((m) => m.caps.length === 1)).toBe(true);
  });
  it("kings may not turn 180 degrees inside a capture", () => {
    const s = empty();
    // King on d4 takes d6 landing d7/d8; turning back down would take d2 only by reversing.
    s.b[at("d4")] = 2; s.b[at("d6")] = -1; s.b[at("d2")] = -1;
    const ms = moves(s);
    expect(Math.max(...ms.map((m) => m.caps.length))).toBe(1);
  });
  it("a man that reaches the last row mid-capture finishes as a man and promotes at the end", () => {
    const s = empty();
    // c6 jumps c7 to c8 and must keep going sideways (as a man) over d8 to e8.
    s.b[at("c6")] = 1; s.b[at("c7")] = -1; s.b[at("d8")] = -1; s.b[at("h1")] = -1;
    const ms = moves(s);
    expect(ms.length).toBe(1);
    expect(notation(ms[0])).toBe("c6xc8xe8=D");
    play(s, ms[0]);
    expect(s.b[at("e8")]).toBe(2);
  });
  it("lone king against a single piece is a draw, unless it can be taken now", () => {
    const s = empty();
    s.b[at("a1")] = 2; s.b[at("h5")] = -1;
    expect(result(s)).toEqual({ over: true, winner: 0 });
    const t = empty();
    t.b[at("a1")] = 2; t.b[at("a5")] = -1;
    expect(result(t)).toEqual({ over: false });
  });
  it("sideways man moves count toward the draw, forward ones reset it", () => {
    const s = empty();
    s.b[at("d4")] = 1; s.b[at("h8")] = -2; s.quiet = 10;
    play(s, moves(s).find((m) => notation(m) === "d4-e4")!);
    expect(s.quiet).toBe(11);
    s.side = 1;
    play(s, moves(s).find((m) => notation(m) === "e4-e5")!);
    expect(s.quiet).toBe(0);
  });
  it("draws after the quiet-move limit", () => {
    const s = empty();
    s.b[at("a1")] = 2; s.b[at("c1")] = 1; s.b[at("h8")] = -2; s.b[at("g8")] = -1;
    s.quiet = QUIET_DRAW;
    expect(result(s)).toEqual({ over: true, winner: 0 });
  });
});

// King a1 against men a2 f3 g6 h2: a1xa3xh3xh1 and a1xa6xh6xh1 both take three and end on h1.
const twoWays = (): DState => {
  const s = empty();
  s.b[at("a1")] = 2; s.b[at("a2")] = -1; s.b[at("f3")] = -1; s.b[at("g6")] = -1; s.b[at("h2")] = -1;
  return s;
};
describe("dama move picking", () => {
  it("the test position has two different paths to h1", () => {
    const ms = moves(twoWays()).filter((m) => m.path[m.path.length - 1] === at("h1"));
    expect(ms.length).toBe(2);
    expect(ms.every((m) => m.caps.length === 3)).toBe(true);
  });
  it("a unique destination plays at once", () => {
    const ms = moves(twoWays());
    let r = step(ms, none(), at("a1"));
    expect(r.pick.sel).toEqual([at("a1")]);
    r = step(ms, r.pick, at("g8"));
    expect(r.move && notation(r.move)).toBe("a1xa3xg3xg8");
  });
  it("an ambiguous destination asks for the way, then plays the chosen path", () => {
    const ms = moves(twoWays());
    let r = step(ms, none(), at("a1"));
    r = step(ms, r.pick, at("h1"));
    expect(r.move === undefined).toBe(true);
    expect(r.pick.goal).toBe(at("h1"));
    const m = marks(ms, r.pick);
    expect([...m.hops].sort()).toEqual([at("a3"), at("a6")].sort());
    r = step(ms, r.pick, at("a6"));
    expect(r.move && notation(r.move)).toBe("a1xa6xh6xh1");
  });
  it("clicking elsewhere drops the selection", () => {
    const ms = moves(twoWays());
    const r = step(ms, { sel: [at("a1")], goal: -1 }, at("h8"));
    expect(r.pick).toEqual(none());
  });
});

describe("dama AI (more)", () => {
  it("incremental hashing matches a full recompute", () => {
    let seed = 3;
    const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    for (let g = 0; g < 30; g++) {
      const s = start();
      for (let i = 0; i < 80; i++) {
        const ms = moves(s);
        if (!ms.length) break;
        const m = ms[Math.floor(rnd() * ms.length)];
        const [lo, hi] = hash(s);
        const want = hashAfter(lo, hi, s, m);
        play(s, m);
        expect(hash(s)).toEqual(want);
      }
    }
  });
  it("does not trade into a drawn king-versus-piece ending when it can win more", () => {
    // White can take one black piece (leaving king v man, a draw) or wait; it must not grab and draw if a win exists.
    const s = empty();
    s.b[at("a1")] = 2; s.b[at("b1")] = 2; s.b[at("h6")] = -1;
    const r = search(s, { ms: 1500, maxDepth: 8 });
    expect(r.score).toBeGreaterThan(0);
  });
});
