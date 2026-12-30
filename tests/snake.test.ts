import { describe, expect, it } from "vitest";
import { DIRS, astar, plan, space } from "../src/games/snake/ai";
import { placeFood, playSpeed } from "../src/games/snake/rules";
import { seeded } from "../src/games/bomber/kit/rng";

describe("snake autopilot", () => {
  it("A* finds the shortest path to the food", () => {
    const s = { w: 10, h: 10, body: [0], food: 33 };
    const r = astar(s, 0, 33, s.body)!;
    expect(r.path.length).toBe(6); // 3 right + 3 down
  });
  it("walks around its own body", () => {
    // A wall of body between head and food
    const body = [5 * 10 + 1, 4 * 10 + 1, 3 * 10 + 1, 2 * 10 + 1, 1 * 10 + 1, 1 * 10 + 2, 1 * 10 + 3, 1 * 10 + 4, 1 * 10 + 5];
    const s = { w: 10, h: 10, body, food: 5 * 10 + 0 };
    const p = plan(s);
    expect(p.path.length).toBeGreaterThan(0);
    expect(body).not.toContain(p.path[0]);
  });
  it("never moves into a dead end it cannot leave", () => {
    const s = { w: 6, h: 6, body: [7, 8, 9, 10, 16, 22, 21, 20, 19, 13], food: 14 };
    const p = plan(s);
    const next = p.path[0];
    expect(next).toBeDefined();
    expect(space(s, next, [next, ...s.body.slice(0, -1)])).toBeGreaterThan(1);
  });
  it("A* may enter a body cell on the very step it frees up", () => {
    // 3x2 board, cells 0 1 2 / 3 4 5. Head at 0 boxed in by its own body; the tail at 4 frees after one move.
    const s = { w: 3, h: 2, body: [0, 1, 2, 5, 4], food: 3 };
    expect(astar(s, 0, 3, s.body)!.path).toEqual([3]);
    const t = { w: 3, h: 2, body: [3, 0, 1, 2, 5, 4], food: -1 }; // only exit is the tail cell, free on step 1
    expect(astar(t, 3, 5, t.body)!.path).toEqual([4, 5]);
    // With the body frozen in place (the escape check) the same goal is still reachable through free cells only.
    expect(astar(t, 3, 4, t.body, false, true)!.path).toEqual([4]);
    expect(astar(t, 3, 5, t.body, false, true)).toBe(null);
  });
  it("never crashes on a small board: it wins or reports a loop", () => {
    for (let g = 0; g < 8; g++) {
      let st = g * 7919 + 1;
      const rand = () => { st = (st * 1664525 + 1013904223) >>> 0; return st / 2 ** 32; };
      const W = 8, s = { w: W, h: W, body: [27, 26, 25], food: 0 };
      const food = () => { const f: number[] = []; for (let i = 0; i < W * W; i++) if (!s.body.includes(i)) f.push(i); s.food = f.length ? f[Math.floor(rand() * f.length)] : -1; };
      food();
      let stall = 0, crashed = false;
      for (let t = 0; t < 20000 && stall < W * W * 4; t++) {
        const p = plan(s, stall, rand), head = s.body[0];
        const x = (head % W) + DIRS[p.dir][0], y = Math.floor(head / W) + DIRS[p.dir][1], nx = y * W + x;
        if (x < 0 || y < 0 || x >= W || y >= W || (s.body.includes(nx) && nx !== s.body[s.body.length - 1])) { crashed = true; break; }
        s.body.unshift(nx);
        if (nx === s.food) { if (s.body.length === W * W) break; food(); stall = 0; } else { s.body.pop(); stall++; }
      }
      expect(crashed).toBe(false);
      expect(s.body.length).toBeGreaterThan(W * W - 6);
    }
  });
  it("same seed, same food sequence (races)", () => {
    const run = (seed: number) => { const r = seeded(seed), s = { w: 10, h: 10, body: [44, 43, 42], food: -1 }; return [0, 1, 2, 3, 4].map(() => placeFood(s, r)); };
    expect(run(7)).toEqual(run(7));
    expect(JSON.stringify(run(7)) === JSON.stringify(run(8))).toBe(false);
  });
  it("food never lands on the snake", () => {
    const s = { w: 4, h: 1, body: [0, 1, 2], food: -1 };
    for (let i = 0; i < 20; i++) expect(placeFood(s, Math.random)).toBe(3);
    expect(placeFood({ w: 2, h: 1, body: [0, 1], food: -1 }, Math.random)).toBe(-1);
  });
  it("a person's snake speeds up with each bite, within limits", () => {
    expect(playSpeed("2", 10)).toBeGreaterThan(playSpeed("2", 0));
    expect(playSpeed("2", 1000)).toBeLessThanOrEqual(16);
  });
});
