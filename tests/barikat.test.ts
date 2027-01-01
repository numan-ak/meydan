import { describe, expect, it } from "vitest";
import {
  H, HOMES, N, NW, W, allPawnMoves, cell, clone, connected, distField, isLegal, legalWalls, pawnMoves, play, replay, setWall, start,
  turnsFor, wallFits, wallId, wallWhy, type BState, type Side,
} from "../src/games/barikat/engine";
import { evaluate, generate, search, WIN } from "../src/games/barikat/ai";

const C = cell;
/** A bare board: pawns where given, everything else empty. */
function board(p0: number[], p1: number[], turn: Side = 0): BState {
  const s = start(0);
  s.pawns = [p0, p1];
  s.turn = turn;
  return s;
}
function wall(s: BState, x: number, y: number, o: number, owner: Side = 1) {
  const w = wallId(x, y, o);
  s.walls[w] = owner + 1;
  setWall(s, w, 1);
  return w;
}
const sorted = (a: number[]) => a.slice().sort((x, y) => x - y);

describe("barikat board", () => {
  it("is 11 x 14 with 260 wall slots and the 1975 home squares", () => {
    expect(W).toBe(11);
    expect(H).toBe(14);
    expect(N).toBe(154);
    expect(NW).toBe(260);
    expect(HOMES[0]).toEqual([C(3, 10), C(7, 10)]);
    expect(HOMES[1]).toEqual([C(3, 3), C(7, 3)]);
    const s = start();
    expect(s.pawns).toEqual([[C(3, 10), C(7, 10)], [C(3, 3), C(7, 3)]]);
    expect(s.left).toEqual([[9, 9], [9, 9]]);
  });
});

describe("barikat pawn moves", () => {
  it("moves two squares straight or one diagonally (two steps with one turn)", () => {
    const s = board([C(5, 7), C(0, 13)], [C(0, 0), C(10, 0)]);
    expect(sorted(pawnMoves(s, C(5, 7)))).toEqual(sorted([C(5, 5), C(5, 9), C(3, 7), C(7, 7), C(4, 6), C(6, 6), C(4, 8), C(6, 8)]));
  });
  it("cannot leave the board", () => {
    const s = board([C(0, 13), C(5, 5)], [C(10, 0), C(9, 9)]);
    expect(sorted(pawnMoves(s, C(0, 13)))).toEqual(sorted([C(0, 11), C(2, 13), C(1, 12)]));
  });
  it("walls stop straight moves and diagonals need one open way round", () => {
    const s = board([C(5, 7), C(0, 13)], [C(0, 0), C(10, 0)]);
    wall(s, 5, 6, 0); // horizontal under row 6 at columns 5-6: blocks 5,7 -> 5,6
    const m = pawnMoves(s, C(5, 7));
    expect(m.includes(C(5, 5))).toBe(false);
    // up-right diagonal still possible by going right first, then up (6,7)->(6,6) is cut too
    expect(m.includes(C(6, 6))).toBe(false);
    // up-left: right... (4,7)->(4,6) is open
    expect(m.includes(C(4, 6))).toBe(true);
    // a vertical wall left of 5,7 at rows 6-7 closes the left way as well
    wall(s, 4, 6, 1);
    const m2 = pawnMoves(s, C(5, 7));
    expect(m2.includes(C(4, 6))).toBe(false);
    expect(m2.includes(C(3, 7))).toBe(false);
    expect(m2.includes(C(4, 8))).toBe(true); // down, then left
  });
  it("jumps over a pawn in the way", () => {
    const s = board([C(5, 7), C(0, 13)], [C(5, 6), C(10, 0)]);
    expect(pawnMoves(s, C(5, 7)).includes(C(5, 5))).toBe(true);
  });
  it("may move one square when a pawn stands two squares ahead, never onto a pawn", () => {
    const s = board([C(5, 7), C(0, 13)], [C(5, 5), C(10, 0)]);
    const m = pawnMoves(s, C(5, 7));
    expect(m.includes(C(5, 5))).toBe(false);
    expect(m.includes(C(5, 6))).toBe(true);
    // no other one-square moves
    expect(m.includes(C(6, 7))).toBe(false);
    expect(m.includes(C(5, 8))).toBe(false);
  });
  it("never lands on its own pawn", () => {
    const s = board([C(5, 7), C(5, 5)], [C(0, 0), C(10, 0)]);
    expect(pawnMoves(s, C(5, 7)).includes(C(5, 5))).toBe(false);
  });
  it("may finish with a single step onto a goal square", () => {
    const s = board([C(3, 4), C(0, 13)], [C(0, 0), C(10, 0)]);
    expect(pawnMoves(s, C(3, 4)).includes(C(3, 3))).toBe(true);
    expect(pawnMoves(s, C(3, 4)).includes(C(3, 5))).toBe(false);
  });
  it("may enter a goal held by an opponent pawn, which is removed, and wins", () => {
    const s = board([C(3, 5), C(0, 13)], [C(3, 3), C(10, 0)]);
    expect(pawnMoves(s, C(3, 5)).includes(C(3, 3))).toBe(true);
    const t = { f: C(3, 5), t: C(3, 3), w: -1 };
    expect(isLegal(s, t)).toBe(true);
    expect(play(s, t)).toBe(true);
    expect(s.winner).toBe(0);
    expect(s.over).toBe(true);
    expect(s.pawns[1][0]).toBe(-1);
  });
  it("does not win by reaching its own home", () => {
    const s = board([C(3, 8), C(0, 13)], [C(0, 0), C(10, 0)]);
    play(s, { f: C(3, 8), t: C(3, 10), w: wallId(0, 0, 0) });
    expect(s.over).toBe(false);
    expect(s.turn).toBe(1);
  });
});

describe("barikat walls", () => {
  it("cover two squares and block exactly the two edges", () => {
    const s = board([C(0, 13), C(10, 13)], [C(0, 0), C(10, 0)]);
    wall(s, 4, 6, 0); // horizontal between rows 6 and 7, columns 4 and 5
    const f = distField(s, 0);
    expect(f.length).toBe(N);
    expect(s.blockD[C(4, 6)]).toBe(1);
    expect(s.blockD[C(5, 6)]).toBe(1);
    expect(s.blockD[C(6, 6)]).toBe(0);
    expect(s.blockD[C(3, 6)]).toBe(0);
    wall(s, 2, 2, 1); // vertical between columns 2 and 3, rows 2 and 3
    expect(s.blockR[C(2, 2)]).toBe(1);
    expect(s.blockR[C(2, 3)]).toBe(1);
    expect(s.blockR[C(2, 4)]).toBe(0);
  });
  it("may not overlap or cross", () => {
    const s = board([C(0, 13), C(10, 13)], [C(0, 0), C(10, 0)]);
    wall(s, 4, 6, 0);
    expect(wallFits(s, wallId(4, 6, 0))).toBe(false); // same slot
    expect(wallFits(s, wallId(3, 6, 0))).toBe(false); // overlaps half
    expect(wallFits(s, wallId(5, 6, 0))).toBe(false);
    expect(wallFits(s, wallId(4, 6, 1))).toBe(false); // crosses
    expect(wallFits(s, wallId(2, 6, 0))).toBe(true); // end to end is fine
    expect(wallFits(s, wallId(6, 6, 0))).toBe(true);
    expect(wallFits(s, wallId(3, 6, 1))).toBe(true); // touching, not crossing
    expect(wallFits(s, wallId(4, 5, 1))).toBe(true);
    wall(s, 4, 5, 1);
    expect(wallFits(s, wallId(4, 4, 1))).toBe(false);
    expect(wallFits(s, wallId(4, 6, 1))).toBe(false);
  });
  it("each player has nine of each orientation, and a turn must use one when possible", () => {
    const s = start();
    s.left[0] = [0, 1];
    expect(wallWhy(s, wallId(0, 0, 0))).toBe("none-left");
    expect(wallWhy(s, wallId(0, 0, 1))).toBe("ok");
    const t = { f: C(3, 10), t: C(3, 8), w: -1 };
    expect(isLegal(s, t)).toBe(false); // a wall is still in hand
    s.left[0] = [0, 0];
    expect(isLegal(s, t)).toBe(true);
    expect(legalWalls(s).length).toBe(0);
  });
  it("play spends the wall and passes the turn", () => {
    const s = start();
    const t = { f: C(3, 10), t: C(3, 8), w: wallId(5, 5, 1) };
    expect(isLegal(s, t)).toBe(true);
    play(s, t);
    expect(s.left[0]).toEqual([9, 8]);
    expect(s.walls[wallId(5, 5, 1)]).toBe(1);
    expect(s.turn).toBe(1);
    expect(isLegal(s, { f: C(3, 3), t: C(3, 5), w: wallId(5, 5, 1) })).toBe(false);
  });
  it("may never cut a pawn off completely", () => {
    // the corner pawn at 0,13: a horizontal wall over 0,13-1,13, then a vertical one right of 1,12-1,13 closes the pocket
    const s = board([C(0, 13), C(7, 10)], [C(3, 3), C(7, 3)]);
    wall(s, 0, 12, 0);
    expect(connected(s)).toBe(true);
    expect(wallWhy(s, wallId(1, 12, 1), 0)).toBe("blocks");
    expect(wallWhy(s, wallId(1, 12, 1), 1)).toBe("blocks");
    expect(isLegal(s, { f: C(7, 10), t: C(7, 8), w: wallId(1, 12, 1) })).toBe(false);
    // one row higher it leaves a way out
    expect(wallWhy(s, wallId(1, 11, 1), 0)).toBe("ok");
  });
  it("refuses a wall that walls in a home square, even an empty one", () => {
    const s = board([C(0, 13), C(10, 13)], [C(0, 0), C(10, 0)]);
    // surround home 3,10: top edge, bottom edge, left and right
    wall(s, 2, 9, 0); // over 2,9-3,10? horizontal between rows 9/10 at columns 2-3
    wall(s, 3, 10, 0); // between rows 10/11 at columns 3-4
    wall(s, 2, 10, 1); // vertical between columns 2/3, rows 10-11
    expect(connected(s)).toBe(true);
    expect(wallWhy(s, wallId(3, 9, 1), 0)).toBe("blocks"); // vertical right of column 3, rows 9-10 closes the box
  });
  it("finds a path around a long wall and the distance in turns", () => {
    const s = board([C(5, 10), C(0, 13)], [C(0, 0), C(10, 0)]);
    const f0 = distField(s, 0);
    expect(f0[C(3, 10)]).toBe(7);
    expect(turnsFor(7)).toBe(4);
    expect(turnsFor(8)).toBe(4);
    for (let x = 0; x < 10; x += 2) wall(s, x, 5, 0); // a fence under row 5 from column 0 to 9, gap at column 10
    const f = distField(s, 0);
    expect(f[C(3, 10)]).toBe(7 + 7 + 3);
    expect(connected(s)).toBe(true);
  });
});

describe("barikat game", () => {
  it("replays a list of turns and stops at the first illegal one", () => {
    const t1 = { f: C(3, 10), t: C(3, 8), w: wallId(0, 0, 0) };
    const t2 = { f: C(3, 3), t: C(3, 5), w: wallId(9, 12, 0) };
    const bad = { f: C(3, 8), t: C(3, 2), w: wallId(2, 2, 0) };
    const s = replay(0, [t1, t2, bad]);
    expect(s.ply).toBe(2);
    expect(s.pawns[0][0]).toBe(C(3, 8));
  });
  it("gives the side to move all of both pawns' moves", () => {
    const s = start();
    expect(allPawnMoves(s).length).toBe(16);
  });
  it("clone is deep", () => {
    const s = start();
    const c = clone(s);
    play(c, { f: C(3, 10), t: C(3, 8), w: wallId(0, 0, 0) });
    expect(s.pawns[0][0]).toBe(C(3, 10));
    expect(s.walls[0]).toBe(0);
  });
});

describe("barikat ai", () => {
  it("evaluates the start as even apart from the move", () => {
    const s = start();
    expect(evaluate(s)).toBe(50);
  });
  it("takes an immediate win", () => {
    const s = board([C(3, 5), C(0, 13)], [C(5, 0), C(10, 0)]);
    const r = search(s, { ms: 300, maxDepth: 3 });
    expect(goal(r.best.t)).toBe(true);
    expect(r.best.w).toBe(-1);
  });
  it("blocks a pawn that would win next turn", () => {
    // player 1 stands two steps from player 0's home at 3,10; player 0 is far away
    const s = board([C(0, 13), C(10, 13)], [C(3, 8), C(10, 0)]);
    s.turn = 0;
    const r = search(s, { ms: 800, maxDepth: 3 });
    const after = clone(s);
    play(after, r.best);
    const f = distField(after, 1);
    expect(f[C(3, 8)] > 2).toBe(true);
  });
  it("only proposes legal turns", () => {
    const s = start();
    const g = generate(s);
    expect(g.turns.length > 10).toBe(true);
    for (const x of g.turns) expect(isLegal(s, x.t)).toBe(true);
    expect(g.wallCands > 0).toBe(true);
  });
  it("plays a whole legal game against itself", () => {
    const s = start();
    let guard = 0;
    while (!s.over && guard++ < 200) {
      const r = search(s, { ms: 40, maxDepth: 2 });
      expect(isLegal(s, r.best)).toBe(true);
      play(s, r.best);
    }
    expect(s.over).toBe(true);
    expect(s.winner === 0 || s.winner === 1).toBe(true);
  });
  it("reports a forced win as a win score", () => {
    const s = board([C(3, 5), C(0, 13)], [C(5, 0), C(10, 0)]);
    s.left = [[0, 0], [0, 0]];
    const r = search(s, { ms: 200, maxDepth: 2 });
    expect(r.score > WIN / 2 || r.cands.length <= 1).toBe(true);
  });
});
const goal = (t: number) => t === C(3, 3) || t === C(7, 3);
