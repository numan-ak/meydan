import { describe, expect, it } from "vitest";
import { GW, T, botThink, create, dangerMap, idx, moveAgents, placeBomb, step, tryMove } from "../src/games/bomber/game";
import { dirFrom, follow } from "../src/games/bomber/stick";
import { seeded } from "../src/games/bomber/kit/rng";

const flat = () => {
  const w = create(0, () => 0.99); // no boxes, no power-ups
  return w;
};

describe("bomber arena", () => {
  it("builds walls on the border and pillars on even cells", () => {
    const w = flat();
    expect(w.grid[idx(0, 0)]).toBe(T.Wall);
    expect(w.grid[idx(2, 2)]).toBe(T.Wall);
    expect(w.grid[idx(1, 1)]).toBe(T.Empty);
  });
  it("danger map follows the blast and stops at walls", () => {
    const w = flat();
    w.bombs.push({ x: 1, y: 1, t: 2, range: 3, owner: 0 });
    const d = dangerMap(w);
    expect(d[idx(1, 1)]).toBe(2);
    expect(d[idx(4, 1)]).toBe(2);
    expect(d[idx(5, 1)]).toBe(Infinity);
    expect(d[idx(2, 2)]).toBe(Infinity); // pillar
  });
  it("chain reactions take the earliest timer", () => {
    const w = flat();
    w.bombs.push({ x: 1, y: 1, t: 0.5, range: 2, owner: 0 }, { x: 3, y: 1, t: 2, range: 2, owner: 1 });
    const d = dangerMap(w);
    expect(d[idx(5, 1)]).toBe(0.5);
  });
  it("a bot standing on its own bomb runs to safety", () => {
    const w = flat();
    const a = w.agents[1];
    placeBomb(w, a);
    w.danger = dangerMap(w);
    const r = botThink(w, a);
    expect(r.dir).toBeGreaterThanOrEqual(0);
    expect(a.intent).toBe("flee");
  });
  it("bombs destroy boxes and kill agents in the blast", () => {
    const w = flat();
    w.grid[idx(3, 1)] = T.Box;
    const a = w.agents[0];
    placeBomb(w, a);
    for (let i = 0; i < 40; i++) step(w, 0.1);
    expect(w.grid[idx(3, 1)]).toBe(T.Empty);
    expect(a.alive).toBe(false);
    expect(GW).toBe(15);
  });
});

import { SPIRAL, canEscape, escape, hazards, runBots, GH } from "../src/games/bomber/game";
import { applySnapshot, readInput, snapshot } from "../src/games/bomber/net";

describe("bomber bots and sudden death", () => {
  it("a bot waits for a flame to die out instead of walking into it", () => {
    const w = flat();
    const a = w.agents[0]; // at (1,1); dead end to the left/top
    // A flame on (2,1) for a moment and a bomb about to cover (1,1) a bit later.
    w.flames.push({ cell: idx(2, 1), t: 0.2, owner: 3 });
    w.bombs.push({ x: 1, y: 3, t: 1.2, range: 2, owner: 3 });
    const z = hazards(w);
    const p = escape(w, a, z, 0.05);
    expect(p).not.toBe(null);
    expect(p![0]).toBe(idx(1, 1)); // first step is a wait
  });
  it("refuses a bomb with no way out", () => {
    const w = flat();
    const a = w.agents[0];
    w.grid[idx(2, 1)] = T.Box; w.grid[idx(1, 2)] = T.Box;
    expect(canEscape(w, a, { x: 1, y: 1, t: 2.3, range: 2, owner: 0 })).toBe(false);
  });
  it("careful bots expect a nearby enemy to answer with a bomb", () => {
    const w = flat();
    const a = w.agents[0];
    // Corridor: a at (1,1), only way out is down column 1; enemy stands at (1,4).
    w.grid[idx(2, 1)] = T.Box; w.grid[idx(3, 1)] = T.Box;
    for (let y = 2; y <= 6; y++) w.grid[idx(2, y)] = T.Wall;
    w.grid[idx(1, 7)] = T.Box;
    w.agents[3].x = w.agents[3].tx = 1; w.agents[3].y = w.agents[3].ty = 4;
    const bomb = { x: 1, y: 1, t: 2.3, range: 2, owner: 0 };
    expect(canEscape(w, a, bomb)).toBe(true);
    expect(canEscape(w, a, bomb, 0.15, true)).toBe(false);
  });
  it("the arena closes in a spiral and crushes whoever is there", () => {
    const w = flat();
    expect(SPIRAL[0]).toBe(idx(1, 1));
    expect(new Set(SPIRAL).size).toBe(SPIRAL.length);
    expect(SPIRAL.length).toBe((GW - 2) * (GH - 2));
    w.time = 74.95;
    step(w, 0.1);
    expect(w.grid[idx(1, 1)]).toBe(T.Wall);
    expect(w.agents[0].alive).toBe(false);
    expect(w.agents[0].killer).toBe(-1);
  });
  it("four bots finish a round (no endless stalemate)", () => {
    let seed = 7;
    const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const w = create(0, rand);
    while (w.time < 200 && w.agents.filter((a) => a.alive).length > 1) { runBots(w, 1 / 30, undefined, rand); step(w, 1 / 30); }
    expect(w.agents.filter((a) => a.alive).length).toBeLessThan(2);
  });
  it("kills are credited to the bomb's owner", () => {
    const w = flat();
    w.bombs.push({ x: 3, y: 1, t: 0.05, range: 2, owner: 2 });
    step(w, 0.1);
    expect(w.agents[0].alive).toBe(false);
    expect(w.agents[0].killer).toBe(2);
    expect(w.agents[2].kills).toBe(1);
  });
});

describe("bomber snapshots", () => {
  it("round-trips the world and stays small", () => {
    const w = create(1);
    placeBomb(w, w.agents[0]);
    w.agents[1].x = 12.5; w.agents[1].tx = 12;
    for (let i = 0; i < 30; i++) step(w, 0.1);
    const s = snapshot(w, true);
    expect(JSON.stringify(s).length).toBeLessThan(1500);
    expect(JSON.stringify(snapshot(w, false)).length).toBeLessThan(800);
    const g = create(1);
    expect(applySnapshot(g, JSON.parse(JSON.stringify(s)))).toBe(true);
    expect(Array.from(g.grid)).toEqual(Array.from(w.grid));
    expect(g.agents.map((a) => a.alive)).toEqual(w.agents.map((a) => a.alive));
    expect(g.agents[1].x).toBeCloseTo(w.agents[1].x, 2);
    expect(g.flames.length).toBe(w.flames.length);
    expect([...g.power.keys()].every((c) => w.grid[c] === T.Empty)).toBe(true);
  });
  it("a diff without the grid is flagged when the guest's grid is stale", () => {
    const w = create(1), g = create(1);
    applySnapshot(g, snapshot(w, true));
    w.gridVer++;
    expect(applySnapshot(g, snapshot(w, false))).toBe(false);
  });
  it("sanitises guest input", () => {
    expect(readInput({ d: 9, b: 3.7 })).toEqual({ d: 4, b: 3 });
    expect(readInput("x")).toBe(null);
  });

  it("turns back at once while moving", () => {
    const w = flat(), a = w.agents[0]; // spawn (1,1)
    tryMove(w, a, 1); // right, toward (2,1)
    moveAgents(w, 0.1); // 0.4 tiles
    tryMove(w, a, 3); // left
    expect([a.tx, a.ty]).toEqual([1, 1]);
  });
  it("forgives a turn pressed just after passing a crossing", () => {
    const w = flat(), a = w.agents[0];
    a.x = a.tx = 3; a.y = a.ty = 1; // (3,1): (3,2) below is open
    tryMove(w, a, 1); // toward (4,1)
    moveAgents(w, 0.05); // 0.2 tiles past (3,1)
    tryMove(w, a, 2); // down: goes back to (3,1) to take the turn
    expect([a.tx, a.ty]).toEqual([3, 1]);
    moveAgents(w, 0.2, () => 2);
    expect(a.tx).toBe(3);
    expect(a.ty).toBe(2);
  });
  it("ignores a late turn far past the crossing", () => {
    const w = flat(), a = w.agents[0];
    a.x = a.tx = 3; a.y = a.ty = 1;
    tryMove(w, a, 1);
    moveAgents(w, 0.15); // 0.6 tiles
    tryMove(w, a, 2);
    expect([a.tx, a.ty]).toEqual([4, 1]);
  });
  it("carries the rest of a step into the next tile when a direction is held", () => {
    const w = flat(), a = w.agents[0];
    tryMove(w, a, 1);
    moveAgents(w, 0.3, () => 1); // 1.2 tiles of travel in one go
    expect(a.x).toBeCloseTo(2.2, 5);
    expect(a.tx).toBe(3);
  });
  it("reads the thumb stick with a dead zone and hysteresis", () => {
    expect(dirFrom(4, 3, -1)).toBe(-1);
    expect(dirFrom(40, 5, -1)).toBe(1);
    expect(dirFrom(-5, -40, -1)).toBe(0);
    expect(dirFrom(30, 34, 1)).toBe(1); // near the diagonal it keeps going right
    expect(dirFrom(10, 40, 1)).toBe(2);
    expect(dirFrom(7, 0, -1, 6)).toBe(1); // the floating stick's smaller dead zone
    expect(dirFrom(5, 0, -1, 6)).toBe(-1);
  });
  it("drags the floating stick's base behind a thumb that runs past the radius", () => {
    expect(follow(0, 0, 20, 0)).toEqual({ ox: 0, oy: 0, dx: 20, dy: 0 });
    const f = follow(0, 0, 100, 0, 44);
    expect(f.ox).toBe(56); expect(f.dx).toBe(44);
    // reversing after a long run needs only a short slide back
    const g = follow(f.ox, f.oy, 40, 0, 44);
    expect(g.dx).toBeLessThan(0);
  });
  it("seeded random numbers repeat for the same seed", () => {
    const a = seeded(42), b = seeded(42), c = seeded(43);
    const xs = [a(), a(), a()];
    expect([b(), b(), b()]).toEqual(xs);
    expect(c()).not.toBe(xs[0]);
    expect(xs.every((x) => x >= 0 && x < 1)).toBe(true);
  });
  it("kicks a bomb with the kick power-up and stops it before an agent", () => {
    const w = flat(), a = w.agents[0];
    a.kick = true;
    w.bombs.push({ x: 2, y: 1, t: 9, range: 1, owner: 1 });
    tryMove(w, a, 1);
    expect(w.bombs[0].slide).toBe(1);
    expect([a.tx, a.ty]).toEqual([1, 1]); // the kicker stays put
    for (let i = 0; i < 40; i++) step(w, 0.05);
    expect(w.bombs[0].x).toBe(12); // agent 2 spawns at (13,1)
    expect(w.bombs[0].slide).toBe(-1);
  });
  it("does not kick without the power-up", () => {
    const w = flat(), a = w.agents[0];
    w.bombs.push({ x: 2, y: 1, t: 9, range: 1, owner: 1 });
    tryMove(w, a, 1);
    expect(w.bombs[0].slide).toBe(undefined);
  });
  it("places a guest's bomb on the cell it asked for when that is next to the host's copy", () => {
    const w = flat(), a = w.agents[0];
    a.x = 1.6; a.tx = 2; // host sees it between (1,1) and (2,1)
    expect(placeBomb(w, a, idx(3, 1))).toBe(true);
    expect([w.bombs[0].x, w.bombs[0].y]).toEqual([3, 1]);
    const w2 = flat(), b = w2.agents[0];
    expect(placeBomb(w2, b, idx(5, 1))).toBe(true); // too far: falls back to its own cell
    expect([w2.bombs[0].x, w2.bombs[0].y]).toEqual([1, 1]);
  });
});

