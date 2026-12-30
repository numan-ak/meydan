import { describe, expect, it } from "vitest";
import { ALL, applyStep, bit, candidates, conflicts, findStep, generate, levelOf, parse, search, solveLogic } from "../src/games/sudoku/engine";

const CLASSIC = parse("53..7....6..195....98....6.8...6...34..8.3..17...2...6.6....28....419..5....8..79");
const INKALA = parse("8..........36......7..9.2...5...7.......457.....1...3...1....68..85...1..9....4..");

describe("sudoku", () => {
  it("a fixed number of tries gives the same puzzle for the same seed (races)", () => {
    for (const lv of ["mid", "hard"] as const) {
      const a = generate(lv, 4242, 0, 300), b = generate(lv, 4242, 99999, 300);
      expect(a.puzzle.join("")).toBe(b.puzzle.join(""));
      expect(search(a.puzzle, 2).solutions).toBe(1);
    }
  });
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
  it("finds a hidden triple", () => {
    // Row A: 1, 2 and 3 fit only in A1, A5 and A9 (three different boxes, so no box/line rule applies first).
    const g = new Array(81).fill(0), c = new Array(81).fill(ALL);
    for (let i = 0; i < 9; i++) if (i % 4) c[i] &= ~(bit(1) | bit(2) | bit(3));
    const s = findStep(g, c)!;
    expect(s.tech).toBe("hiddenTriple");
    expect(s.cells).toEqual([0, 4, 8]);
    expect(s.elim.length).toBe(18);
  });
  it("finds an XY-Wing and removes the shared digit only where both pincers are seen", () => {
    const g = new Array(81).fill(0), c = new Array(81).fill(ALL);
    c[0] = bit(1) | bit(2); // pivot A1
    c[4] = bit(1) | bit(3); // pincer A5
    c[36] = bit(2) | bit(3); // pincer E1
    const s = findStep(g, c)!;
    expect(s.tech).toBe("xyWing");
    expect(s.elim).toEqual([[40, 3]]);
  });
  it("finds a Swordfish", () => {
    const g = new Array(81).fill(0), c = new Array(81).fill(ALL);
    for (const r of [0, 3, 6]) for (let col = 0; col < 9; col++) if (col % 3) c[r * 9 + col] &= ~bit(1);
    const s = findStep(g, c)!;
    expect(s.tech).toBe("swordfish");
    expect(s.elim.length).toBe(18); // 1 leaves columns 1, 4 and 7 in the six other rows
    expect(s.elim.every(([i]) => [0, 3, 6].includes(i % 9) && ![0, 3, 6].includes((i / 9) | 0))).toBe(true);
  });
  it("respects maxRank", () => {
    const g = new Array(81).fill(0), c = new Array(81).fill(ALL);
    c[0] = bit(1) | bit(2); c[4] = bit(1) | bit(3); c[36] = bit(2) | bit(3);
    expect(findStep(g, c, 3)).toBe(null);
  });
  it("every rule is sound: no step removes or contradicts the true digit", () => {
    let bad = 0, steps = 0;
    for (let k = 1; k <= 40; k++) {
      const p = generate(k % 2 ? "hard" : "expert", k * 7919, 3000);
      const g = p.puzzle.slice(), c = candidates(g);
      for (let s = findStep(g, c); s; s = findStep(g, c)) {
        steps++;
        for (const [i, d] of s.elim) if (p.solution[i] === d) bad++;
        if (s.place && p.solution[s.place[0]] !== s.place[1]) bad++;
        applyStep(g, c, s);
      }
    }
    expect(steps).toBeGreaterThan(500);
    expect(bad).toBe(0);
  });
  it("makes hard puzzles that need a level-3 rule and no more", () => {
    const p = generate("hard", 99, 8000);
    const r = solveLogic(p.puzzle);
    expect(p.level).toBe("hard");
    expect(r.solved).toBe(true);
    expect(r.hardest).toBe(3);
  });
});
