import { describe, expect, it } from "vitest";
import { DEFAULT_WEIGHTS, best, evolve, features, simulate } from "../src/games/tetris/ai";
import { COLS, ROWS, SHAPES, bag, cells, clearPoints, fits, fullRows, lock, rotate, spawn, type Piece } from "../src/games/tetris/engine";
import { seeded } from "../src/games/bomber/kit/rng";

describe("tetris", () => {
  it("every rotation has four cells", () => {
    for (const k of SHAPES) for (const r of k) expect(r.length).toBe(4);
  });
  it("clears a full line", () => {
    const b = new Uint8Array(COLS * ROWS);
    for (let x = 0; x < 6; x++) b[(ROWS - 1) * COLS + x] = 1;
    const p = { ...spawn(0), y: ROWS - 2, x: 6 }; // horizontal I fills columns 6..9 on the last row
    expect(cells(p).every(([, y]) => y === ROWS - 1)).toBe(true);
    expect(lock(b, p)).toBe(1);
    expect([...b].every((v) => v === 0)).toBe(true);
  });
  it("counts holes and heights", () => {
    const b = new Uint8Array(COLS * ROWS);
    b[(ROWS - 2) * COLS] = 1; // a block with an empty cell below it
    const f = features(b, 0);
    expect(f.holes).toBe(1);
    expect(f.height).toBe(2);
  });
  it("the AI fills an obvious gap", () => {
    const b = new Uint8Array(COLS * ROWS);
    for (let x = 0; x < COLS; x++) if (x !== 4) { b[(ROWS - 1) * COLS + x] = 1; b[(ROWS - 2) * COLS + x] = 1; }
    const r = best(b, 0, DEFAULT_WEIGHTS);
    expect(r.best!.f.lines).toBe(2); // vertical I in the gap
  });
  it("plays a long game with the default weights", () => {
    expect(simulate(DEFAULT_WEIGHTS, 400, 42)).toBeGreaterThan(100);
  });
  it("SRS: a vertical I against the left wall kicks right when it turns flat", () => {
    const b = new Uint8Array(COLS * ROWS);
    const p: Piece = { kind: 0, rot: 1, x: -2, y: 5 }; // column 2 of the box = column 0 of the well
    expect(cells(p).every(([x]) => x === 0)).toBe(true);
    const q = rotate(b, p, 1)!;
    expect(q.rot).toBe(2);
    expect(cells(q).map(([x]) => x).sort()).toEqual([0, 1, 2, 3]);
  });
  it("SRS: rotation is reversible in open space and O never moves", () => {
    const b = new Uint8Array(COLS * ROWS);
    for (let k = 0; k < 7; k++) for (let r = 0; r < 4; r++) {
      const p: Piece = { kind: k as Piece["kind"], rot: r, x: 3, y: 8 };
      const there = rotate(b, p, 1)!, back = rotate(b, there, -1)!;
      expect(back).toEqual(p);
      if (k === 1) expect(cells(there).sort()).toEqual(cells(p).sort());
    }
  });
  it("SRS: a T rotates down into a slot under an overhang", () => {
    // Classic T-spin double setup: the slot is at column 1 of the bottom two rows with an overhang at row ROWS-3.
    const b = new Uint8Array(COLS * ROWS);
    const fill = (x: number, y: number) => { b[y * COLS + x] = 1; };
    for (let x = 0; x < COLS; x++) { if (x < 0 || x > 2) { fill(x, ROWS - 1); fill(x, ROWS - 2); } }
    fill(0, ROWS - 1); fill(2, ROWS - 1); fill(0, ROWS - 2); // row ROWS-1: slot at x=1; row ROWS-2: slot at x=1..2
    fill(0, ROWS - 3); // overhang on the left
    // T pointing right (state R) hovering above the slot, rotated clockwise to point down into it
    const t: Piece = { kind: 2, rot: 1, x: 0, y: ROWS - 4 };
    expect(fits(b, t)).toBe(true);
    const r = rotate(b, t, 1);
    expect(r).not.toBe(null);
    expect(fits(b, r!)).toBe(true);
  });
  it("a short well ends games early and separates good weights from bad", () => {
    const good = simulate(DEFAULT_WEIGHTS, 300, 7, 8), bad = simulate([-0.1, 0.1, -0.1, -0.98], 300, 7, 8);
    expect(simulate(DEFAULT_WEIGHTS, 300, 7, 8)).toBe(good); // deterministic for a seed
    expect(good).toBeGreaterThan(bad);
  });
  it("evolution reports every generation and returns unit-length weights", () => {
    const seen: number[] = [];
    const r = evolve({ generations: 2, population: 4, pieces: 40, ceiling: 8, seeds: 1 }, (g) => seen.push(g.gen));
    expect(seen).toEqual([1, 2]);
    expect(Math.abs(Math.hypot(...r.weights) - 1)).toBeLessThan(1e-9);
  });
  it("knows which rows a piece will complete, without touching the board", () => {
    const b = new Uint8Array(COLS * ROWS);
    for (let x = 0; x < COLS - 1; x++) { b[(ROWS - 1) * COLS + x] = 1; b[(ROWS - 2) * COLS + x] = 1; }
    const i: Piece = { kind: 0, rot: 1, x: COLS - 3, y: ROWS - 4 }; // vertical I in the last column
    expect(cells(i).every(([x]) => x === COLS - 1)).toBe(true);
    const before = b.slice();
    expect(fullRows(b, i)).toEqual([ROWS - 2, ROWS - 1]);
    expect(b).toEqual(before);
    expect(lock(b, i)).toBe(2);
  });
  it("the same seed deals the same pieces (races)", () => {
    const a = bag(seeded(5)), c = bag(seeded(5));
    const xs = Array.from({ length: 21 }, a);
    expect(Array.from({ length: 21 }, c)).toEqual(xs);
    expect(new Set(xs.slice(0, 7)).size).toBe(7);
  });
  it("combos add a bonus", () => {
    expect(clearPoints(4, 1, 0)).toBe(800);
    expect(clearPoints(1, 2, 3)).toBe(200 + 300);
  });
});
