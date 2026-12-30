import { describe, expect, it } from "vitest";
import { clone, drop, game, line, moves, start, winner } from "../src/games/connect4/engine";
import { mcts } from "../src/games/mcts";

describe("connect four", () => {
  it("detects a diagonal win", () => {
    const s = start();
    // 1:col0 2:col1 1:col1 2:col2 1:col2 2:col3 1:col2 2:col3 1:col3 2:col6 1:col3
    for (const c of [0, 1, 1, 2, 2, 3, 2, 3, 3, 6, 3]) drop(s, c);
    expect(winner(s)).toBe(1);
    expect(line(s.b, s.last)?.length).toBe(4);
  });
  it("MCTS takes an immediate win", () => {
    const s = start();
    for (const c of [0, 6, 1, 6, 2]) drop(s, c); // red has three in a row on the bottom
    s.side = 1;
    const r = mcts(game, s, { ms: 400 });
    expect(r.best).toBe(3);
  });
  it("MCTS blocks an immediate loss", () => {
    const s = start();
    for (const c of [6, 0, 6, 1, 5, 2]) drop(s, c); // yellow threatens col 3
    const r = mcts(game, s, { ms: 600 });
    expect(r.best).toBe(3);
  });
  it("the solver proves an immediate win and reports it", () => {
    const s = start();
    for (const c of [0, 6, 1, 6, 2]) drop(s, c);
    s.side = 1;
    const r = mcts(game, s, { ms: 2000 });
    expect(r.best).toBe(3);
    expect(r.proven).toBe(1); // the side to move wins by force
    expect(r.stats[0].proven).toBe(1);
    expect(r.ms < 1500).toBe(true); // the search stops once the root is proven
  });
  it("finds a win in two (a double threat on the bottom row)", () => {
    const s = start();
    // cyan on cols 2,3 of the bottom row with 1 and 4 and 5 open; pink stacked away on col 6
    for (const c of [2, 6, 3, 6]) drop(s, c);
    const r = mcts(game, s, { ms: 1500 });
    expect([1, 4]).toContain(r.best); // makes _XXX_ : two winning squares at once
    expect(r.stats.find((x) => x.move === r.best)?.proven).toBe(1);
  });
  it("does not play under the opponent's threat", () => {
    // Cyan (X) to move. Pink (O) needs row 3, col 3; if X drops in col 3 it lands just below and O wins on top.
    //   . . . . . . .
    //   . . . . . . .
    //   . . . . . . .
    //   O O O . . . .
    //   O X X . . . .
    //   X O X O . . .
    const s = start();
    const place = (r: number, c: number, v: 1 | -1) => { s.b[r * 7 + c] = v; s.count++; };
    place(5, 0, 1); place(5, 1, -1); place(5, 2, 1); place(5, 3, -1);
    place(4, 0, -1); place(4, 1, 1); place(4, 2, 1);
    place(3, 0, -1); place(3, 1, -1); place(3, 2, -1);
    s.side = 1;
    const loses = (m: number) => { const n = clone(s); drop(n, m); return moves(n).some((k) => { const t = clone(n); drop(t, k); return winner(t) === n.side; }); };
    expect(loses(3)).toBe(true);
    for (let k = 0; k < 3; k++) {
      const r = mcts(game, s, { ms: 400 });
      expect(r.best === 3).toBe(false);
      expect(r.stats.find((x) => x.move === 3)?.proven).toBe(-1);
    }
  });
  it("easy settings (few playouts, no solver) still run and return a legal move", () => {
    const s = start();
    const r = mcts(game, s, { ms: 1000, maxIter: 400, solver: false });
    expect(r.iterations).toBe(400);
    expect(moves(s)).toContain(r.best);
  });
  it("rollouts end in a legal result", () => {
    for (let k = 0; k < 200; k++) expect([1, -1, 0]).toContain(game.rollout(start()));
  });
});
