import { describe, expect, it } from "vitest";
import { chord, create, deduce, neighbors, reveal, seeded, solve, startCell, type MState } from "../src/games/mines/engine";

function fixed(w: number, h: number, mines: number[]): MState {
  const s = create(w, h, mines.length);
  mines.forEach((m) => (s.mine[m] = 1));
  for (let i = 0; i < w * h; i++) s.n[i] = neighbors(s, i).filter((j) => s.mine[j]).length;
  s.started = true;
  return s;
}

describe("minesweeper", () => {
  it("a seeded board is the same for the same seed, with the middle already open", () => {
    const a = seeded(16, 16, 40, 12345), b = seeded(16, 16, 40, 12345), c = seeded(16, 16, 40, 999);
    expect([...a.mine].join("")).toBe([...b.mine].join(""));
    expect([...a.open].join("")).toBe([...b.open].join(""));
    expect([...a.mine].join("") === [...c.mine].join("")).toBe(false);
    expect(a.open[startCell(16, 16)]).toBe(1);
    expect(a.lost).toBe(false);
    expect(a.mine.reduce((x, v) => x + v, 0)).toBe(40);
  });
  it("first click is safe and opens an area", () => {
    const s = create(16, 16, 40);
    const opened = reveal(s, 100);
    expect(s.lost).toBe(false);
    expect(opened.length).toBeGreaterThan(0);
  });
  it("solver finds a certain mine and certain safe cells (1-1 pattern)", () => {
    // 3x2 board, single mine in the corner (top-left). Open the bottom row.
    const s = fixed(3, 2, [0]);
    reveal(s, 3); reveal(s, 4); reveal(s, 5);
    const r = solve(s);
    expect(r.prob[0]).toBeCloseTo(1);
    expect(r.mines).toEqual([0]);
    // Cell 1 is either already opened by the flood fill or certainly safe.
    for (const c of [1, 2]) expect(s.open[c] === 1 || r.safe.includes(c)).toBe(true);
  });
  it("50/50 when the numbers cannot decide", () => {
    // 2x2 board with one mine on top; the bottom row shows 1 and 1.
    const s = fixed(2, 2, [0]);
    reveal(s, 2); reveal(s, 3);
    const r = solve(s);
    expect(r.prob[0]).toBeCloseTo(0.5);
    expect(r.prob[1]).toBeCloseTo(0.5);
  });
  it("probabilities of closed cells add up to the mine count", () => {
    const s = create(16, 16, 40);
    reveal(s, 120);
    const r = solve(s);
    let sum = 0;
    for (let i = 0; i < 256; i++) if (!s.open[i]) sum += r.prob[i];
    expect(sum).toBeCloseTo(40, 4);
  });
  it("clicking a flagged cell before the first move does nothing (and places no mines)", () => {
    const s = create(9, 9, 10);
    s.flag[40] = 1;
    expect(reveal(s, 40)).toEqual([]);
    expect(s.started).toBe(false);
  });
  it("chording opens the other neighbours once the flags match the number", () => {
    const s = fixed(3, 3, [0]);
    reveal(s, 4); // the centre shows 1
    expect(chord(s, 4)).toEqual([]); // no flag yet: nothing happens
    s.flag[0] = 1;
    const opened = chord(s, 4);
    expect(opened.length).toBe(7);
    expect(s.won).toBe(true);
  });
  it("chording with a wrong flag loses", () => {
    const s = fixed(3, 3, [0]);
    reveal(s, 4);
    s.flag[8] = 1;
    chord(s, 4);
    expect(s.lost).toBe(true);
  });
  it("the subset rule and single-number rules settle a 1-1-1-1 row", () => {
    // Mines at the two top corners of a 4x2 board; the bottom row shows 1 1 1 1.
    const s = fixed(4, 2, [0, 3]);
    for (const i of [4, 5, 6, 7]) reveal(s, i);
    const k = deduce(s);
    // {A,B} inside {A,B,C} with the same count: C is safe. The rest follows from single numbers.
    expect(k.get(2)?.mine).toBe(false);
    expect(k.get(2)?.rule).toBe("subset");
    expect(k.get(2)?.needs).toEqual([1, 1, 0]);
    expect(k.get(1)?.mine).toBe(false);
    expect(k.get(0)?.mine).toBe(true);
    expect(k.get(3)?.mine).toBe(true);
    const r = solve(s);
    expect(r.safe.sort()).toEqual([1, 2]);
    expect(r.mines.sort()).toEqual([0, 3]);
    expect(r.why.get(2)?.from.length).toBe(2);
  });
  it("a cut-short count never claims a cell is certain unless a sound rule proved it", () => {
    for (let seed = 0; seed < 30; seed++) {
      const s = create(24, 16, 75);
      reveal(s, 200);
      if (s.lost || s.won) continue;
      const r = solve(s, 3); // tiny budget forces the estimate path
      for (const i of r.safe) expect(s.mine[i]).toBe(0);
      for (const i of r.mines) expect(s.mine[i]).toBe(1);
      for (let i = 0; i < 384; i++) if (!s.open[i]) { expect(r.prob[i] >= 0 && r.prob[i] <= 1).toBe(true); }
    }
  });
  it("the AI's certain moves are always right over whole games", () => {
    let wrong = 0;
    for (let g = 0; g < 15; g++) {
      const s = create(16, 16, 40);
      reveal(s, 136);
      while (!s.lost && !s.won) {
        const r = solve(s);
        for (const i of r.safe) if (s.mine[i]) wrong++;
        for (const i of r.mines) if (!s.mine[i]) wrong++;
        let pick = r.safe[0] ?? -1;
        if (pick < 0) { let b = 2; for (let i = 0; i < 256; i++) if (!s.open[i] && r.prob[i] < b) { b = r.prob[i]; pick = i; } }
        reveal(s, pick);
      }
    }
    expect(wrong).toBe(0);
  });
  it("the human rules are sound and the shared-cells rule really gets used", () => {
    const rules: Record<string, number> = {};
    let wrong = 0;
    for (let g = 0; g < 40; g++) {
      const s = create(16, 16, 40);
      reveal(s, 136);
      while (!s.lost && !s.won) {
        const k = deduce(s);
        k.forEach((w) => { rules[w.rule] = (rules[w.rule] ?? 0) + 1; if (w.mine !== (s.mine[w.cell] === 1)) wrong++; });
        const r = solve(s);
        let pick = r.safe[0] ?? -1;
        if (pick < 0) { let b = 2; for (let i = 0; i < 256; i++) if (!s.open[i] && r.prob[i] < b) { b = r.prob[i]; pick = i; } }
        reveal(s, pick);
      }
    }
    expect(wrong).toBe(0);
    expect(rules.overlap ?? 0).toBeGreaterThan(0);
    expect(rules.subset ?? 0).toBeGreaterThan(0);
  });
});
