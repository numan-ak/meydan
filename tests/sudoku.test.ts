import { describe, expect, it } from "vitest";
import { candidates, conflicts, findStep, generate, levelOf, parse, search, solveLogic } from "../src/games/sudoku/engine";

const CLASSIC = parse("53..7....6..195....98....6.8...6...34..8.3..17...2...6.6....28....419..5....8..79");
const INKALA = parse("8..........36......7..9.2...5...7.......457.....1...3...1....68..85...1..9....4..");

describe("sudoku", () => {
  it("finds the obvious single first", () => {
    const s = findStep(CLASSIC, candidates(CLASSIC));
    expect(s?.tech).toBe("nakedSingle");
  });
  it("solves an easy puzzle with singles only", () => {
    const r = solveLogic(CLASSIC);
    expect(r.solved).toBe(true);
    expect(levelOf(r)).toBe("easy");
    const end = CLASSIC.slice();
    for (const st of r.steps) if (st.place) end[st.place[0]] = st.place[1];
    expect(conflicts(end).size).toBe(0);
    expect(end.every((v) => v > 0)).toBe(true);
  });
  it("grades a puzzle the rules cannot finish as expert, and search still finds its one solution", () => {
    expect(levelOf(solveLogic(INKALA))).toBe("expert");
    const s = search(INKALA, 2);
    expect(s.solutions).toBe(1);
  });
  it("generates puzzles with exactly one solution at the asked level", () => {
    for (const lv of ["easy", "mid"] as const) {
      const p = generate(lv, 42, 4000);
      expect(search(p.puzzle, 2).solutions).toBe(1);
      expect(p.level).toBe(lv);
      expect(p.puzzle.every((v, i) => !v || v === p.solution[i])).toBe(true);
    }
  });
});
