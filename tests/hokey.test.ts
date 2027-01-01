import { describe, expect, it } from "vitest";
import { seeded } from "../src/games/bomber/kit/rng";
import {
  ACTIONS, A, Agent, BODY, NX, NY, STATES, encode, epsilon, examine, heat, newBrain, packQ, playPoint, scripted, target, toWorld, train, unpackQ, view,
} from "../src/games/hokey/brain";
import { STAGES } from "../src/games/hokey/brains";
import { DT, GOAL, H, MAX_PUCK, PAD_R, PUCK_R, W, clampPad, movePad, newWorld, placePuck, predictX, serve, step, type Vec, type World } from "../src/games/hokey/engine";
import { readInput, readSnap, snapshot } from "../src/games/hokey/net";

const still = (w: World): [Vec, Vec] => [{ x: w.pads[0].x, y: w.pads[0].y }, { x: w.pads[1].x, y: w.pads[1].y }];
const parked = (w: World) => { w.pads[0].x = 40; w.pads[0].y = H - 40; w.pads[1].x = 40; w.pads[1].y = 40; };

describe("hockey physics", () => {
  it("bounces off the side walls with some energy lost", () => {
    const w = newWorld(); parked(w);
    w.puck = { x: W - 60, y: H / 2, vx: 900, vy: 0 };
    let bounced = false;
    for (let i = 0; i < 60; i++) { const e = step(w, still(w), [0, 0]); if (e.walls.length) bounced = true; }
    expect(bounced).toBeTruthy();
    expect(w.puck.vx).toBeLessThan(0);
    expect(Math.abs(w.puck.vx)).toBeLessThan(900);
    expect(w.puck.x).toBeLessThanOrEqual(W - PUCK_R);
  });
  it("never tunnels through a wall, even at top speed", () => {
    const w = newWorld(); parked(w);
    for (let k = 0; k < 200; k++) {
      const a = (k / 200) * Math.PI * 2;
      w.puck = { x: W / 2, y: H / 2, vx: Math.cos(a) * MAX_PUCK, vy: Math.sin(a) * MAX_PUCK * 0.3 };
      for (let i = 0; i < 40; i++) {
        step(w, still(w), [0, 0]);
        expect(w.puck.x).toBeGreaterThanOrEqual(PUCK_R - 1e-6);
        expect(w.puck.x).toBeLessThanOrEqual(W - PUCK_R + 1e-6);
      }
    }
  });
  it("a fast puck can't pass through a paddle (swept collision)", () => {
    const w = newWorld();
    w.pads[0].x = W / 2; w.pads[0].y = H - 200;
    w.pads[1].x = 40; w.pads[1].y = 40;
    // in one step the puck would travel ~14.6 units; start it right above the paddle, aimed at it
    w.puck = { x: W / 2 + 5, y: H - 200 - PAD_R - PUCK_R - 5, vx: 0, vy: MAX_PUCK };
    let hit = false;
    for (let i = 0; i < 10; i++) { const e = step(w, still(w), [0, 0]); if (e.hits.length) hit = true; }
    expect(hit).toBeTruthy();
    expect(w.puck.vy).toBeLessThan(0);
    expect(w.puck.y).toBeLessThan(H - 200);
  });
  it("a moving paddle hits harder than a still one", () => {
    const hitWith = (move: boolean) => {
      const w = newWorld(); w.pads[1].x = 40; w.pads[1].y = 40;
      w.puck = { x: W / 2, y: H / 2 + 60, vx: 0, vy: 0 };
      w.pads[0].x = W / 2; w.pads[0].y = H / 2 + 60 + PUCK_R + PAD_R + 40;
      for (let i = 0; i < 30; i++) step(w, [{ x: W / 2, y: move ? H / 2 : w.pads[0].y }, still(w)[1]], [2600, 0]);
      return -w.puck.vy;
    };
    expect(hitWith(true)).toBeGreaterThan(800);
    expect(hitWith(false)).toBeLessThan(1);
  });
  it("puck speed is capped", () => {
    const w = newWorld(); w.pads[1].x = 40; w.pads[1].y = 40;
    w.puck = { x: W / 2, y: H / 2 + 40, vx: 0, vy: -1500 };
    w.pads[0].x = W / 2; w.pads[0].y = H / 2 + 40 + PUCK_R + PAD_R + 30;
    for (let i = 0; i < 10; i++) step(w, [{ x: W / 2, y: H / 2 }, still(w)[1]], [2600, 0]);
    expect(Math.hypot(w.puck.vx, w.puck.vy)).toBeLessThanOrEqual(MAX_PUCK + 1e-6);
  });
  it("scores through the goal mouth, not through the wall beside it", () => {
    const w = newWorld(); parked(w);
    w.puck = { x: W / 2, y: 100, vx: 0, vy: -1200 };
    let goal = -1;
    for (let i = 0; i < 60 && goal < 0; i++) goal = step(w, still(w), [0, 0]).goal;
    expect(goal).toBe(0);
    expect(w.score).toEqual([1, 0]);
    const w2 = newWorld(); parked(w2);
    w2.puck = { x: W / 2 - GOAL / 2 - 40, y: H - 100, vx: 0, vy: 1200 };
    goal = -1;
    for (let i = 0; i < 60 && goal < 0; i++) goal = step(w2, still(w2), [0, 0]).goal;
    expect(goal).toBe(-1);
    expect(w2.puck.vy).toBeLessThan(0);
  });
  it("friction slows the puck down to a stop", () => {
    const w = newWorld(); parked(w);
    w.puck = { x: W / 2, y: H / 2, vx: 30, vy: 20 };
    for (let i = 0; i < 120 * 30; i++) step(w, still(w), [0, 0]);
    expect(Math.hypot(w.puck.vx, w.puck.vy)).toBe(0);
  });
  it("paddles stay inside their own half and obey the speed limit", () => {
    const p = { x: W / 2, y: H - 60, vx: 0, vy: 0 };
    movePad(0, p, { x: W / 2, y: 0 }, 1200);
    expect(H - 60 - p.y).toBeCloseTo(1200 * DT, 6);
    for (let i = 0; i < 200; i++) movePad(0, p, { x: -100, y: 0 }, 1200);
    expect(p.y).toBe(H / 2);
    expect(p.x).toBe(PAD_R);
    expect(clampPad(1, { x: 500, y: 600 })).toEqual({ x: W - PAD_R, y: H / 2 });
  });
  it("a paddle with inertia accelerates gradually", () => {
    const p = { x: W / 2, y: H - 60, vx: 0, vy: 0 };
    movePad(0, p, { x: W / 2, y: H / 2 }, 900, 5000);
    expect(Math.hypot(p.vx, p.vy)).toBeLessThanOrEqual(5000 * DT + 1e-6);
  });
  it("a puck pinned between paddle and wall is pushed out, not lost", () => {
    const w = newWorld(); w.pads[1].x = 40; w.pads[1].y = 40;
    w.puck = { x: PUCK_R + 1, y: H - 200, vx: 0, vy: 0 };
    w.pads[0].x = PUCK_R + PAD_R + 20; w.pads[0].y = H - 200;
    for (let i = 0; i < 60; i++) step(w, [{ x: 0, y: H - 200 }, still(w)[1]], [2600, 0]);
    expect(w.puck.x).toBeGreaterThanOrEqual(PUCK_R - 1e-6);
    expect(Math.hypot(w.puck.x - w.pads[0].x, w.puck.y - w.pads[0].y)).toBeGreaterThanOrEqual(PUCK_R + PAD_R - 0.5);
  });
  it("serve and placePuck put a still puck on the right side", () => {
    const w = newWorld();
    serve(w, 0); expect(w.puck.y).toBeGreaterThan(H / 2); expect(w.puck.vx).toBe(0);
    w.pads[0].x = 77; placePuck(w, 1); expect(w.puck.y).toBeLessThan(H / 2); expect(w.pads[0].x).toBe(77);
  });
  it("predicts where the puck crosses a line, with wall bounces", () => {
    const r = predictX({ x: W / 2, y: H / 2, vx: 0, vy: 500 }, H - 100)!;
    expect(r.x).toBeCloseTo(W / 2, 6);
    expect(r.t).toBeCloseTo((H / 2 - 100) / 500, 6);
    const b = predictX({ x: W - PUCK_R - 10, y: H / 2, vx: 300, vy: 300 }, H / 2 + 100)!;
    expect(b.x).toBeCloseTo(W - PUCK_R - 90, 6); // 100 to the right, 10 to the wall then 90 back
    expect(predictX({ x: 10, y: 10, vx: 0, vy: -300 }, H - 100)).toBe(null);
  });
});

describe("hockey learner", () => {
  it("both sides see the table from their own end", () => {
    const w = newWorld();
    w.puck = { x: 100, y: 200, vx: 50, vy: -80 };
    const v1 = view(w, 1);
    expect(v1.px).toBe(W - 100); expect(v1.py).toBe(H - 200); expect(v1.vy).toBe(80);
    expect(toWorld(1, { x: v1.px, y: v1.py })).toEqual({ x: 100, y: 200 });
  });
  it("encodes every view into a valid state", () => {
    const r = seeded(3);
    const seen = new Set<number>();
    for (let i = 0; i < 4000; i++) {
      const v = { px: r() * W, py: r() * H, vx: (r() - 0.5) * 3000, vy: (r() - 0.5) * 3000, mx: r() * W, my: r() * H, ox: r() * W, oy: r() * H };
      const s = encode(v);
      expect(s >= 0 && s < STATES).toBeTruthy();
      seen.add(s);
    }
    expect(seen.size).toBeGreaterThan(STATES * 0.6);
  });
  it("every move gives a target on the table", () => {
    const v = { px: 150, py: 500, vx: 100, vy: 300, mx: 200, my: 640, ox: 200, oy: 60 };
    for (let a = 0; a < ACTIONS; a++) {
      const t = target(a, v);
      expect(Number.isFinite(t.x) && Number.isFinite(t.y)).toBeTruthy();
    }
    // block goes to where the puck will cross its line
    const b = target(A.BLOCK, { ...v, py: 300, vx: 0 });
    expect(b.x).toBeCloseTo(150, 6);
  });
  it("exploration starts high and settles low", () => {
    expect(epsilon(0)).toBeGreaterThan(0.8);
    expect(epsilon(100000)).toBe(0.05);
  });
  it("Monte Carlo update moves values toward the result", () => {
    const b = newBrain(), r = seeded(1);
    const ag = new Agent(b, 0, true, () => 0, r);
    const v = { px: 200, py: 500, vx: 0, vy: 0, mx: 200, my: 640, ox: 200, oy: 60 };
    const a = ag.decide(v), s = encode(v);
    ag.reward({ hits: [], walls: [], goal: 0 });
    ag.end();
    expect(b.q[s * ACTIONS + a]).toBeGreaterThan(0.5);
    expect(b.n[s * ACTIONS + a]).toBe(1);
    const a2 = ag.decide(v);
    ag.reward({ hits: [], walls: [], goal: 1 });
    ag.end();
    if (a2 === a) expect(b.q[s * ACTIONS + a]).toBeLessThan(0.5);
    else expect(b.q[s * ACTIONS + a2]).toBeLessThan(0);
  });
  it("forget() drops a point without learning", () => {
    const b = newBrain(), ag = new Agent(b, 0, true, () => 1, seeded(2));
    ag.decide({ px: 200, py: 500, vx: 0, vy: 0, mx: 200, my: 640, ox: 200, oy: 60 });
    ag.forget(); ag.end();
    expect(b.n.reduce((s, x) => s + x, 0)).toBe(0);
  });
  it("plays whole points to a goal or a time-out", () => {
    const r = seeded(5), w = newWorld();
    let decided = 0;
    for (let i = 0; i < 20; i++) { const p = playPoint(w, [scripted, scripted], [BODY, BODY], r); if (p.winner >= 0) decided++; }
    expect(decided).toBeGreaterThan(5);
  });
  it("learns: training beats the untrained table against the benchmark bot", () => {
    const zero = examine(newBrain(), 200, seeded(9));
    const b = newBrain();
    train(b, 2500, seeded(10), 0);
    const trained = examine(b, 200, seeded(9));
    expect(b.episodes).toBe(2500);
    expect(trained).toBeGreaterThan(zero + 0.05);
  });
  it("tables survive packing (int8, ×100)", () => {
    const b = newBrain(), r = seeded(4);
    for (let i = 0; i < b.q.length; i++) b.q[i] = Math.round((r() * 2 - 1) * 100) / 100;
    const q = unpackQ(packQ(b.q));
    for (let i = 0; i < q.length; i += 97) expect(q[i]).toBeCloseTo(b.q[i], 4);
  });
  it("ships trained stages, the master stage beating the untrained table", () => {
    expect(STAGES.length).toBe(3);
    expect(STAGES[0].episodes < STAGES[1].episodes && STAGES[1].episodes < STAGES[2].episodes).toBeTruthy();
    const q = unpackQ(STAGES[2].q);
    expect(q.length).toBe(STATES * ACTIONS);
    const master = examine({ q, n: newBrain().n, episodes: 0 }, 200, seeded(12));
    const zero = examine(newBrain(), 200, seeded(12));
    expect(master).toBeGreaterThan(zero);
  });
  it("heat map covers the table", () => {
    const hm = heat(newBrain().q, newBrain().n);
    expect(hm.v.length).toBe(NX * NY);
    expect(hm.seen.every((x) => x === 0)).toBeTruthy();
  });
});

describe("hockey online messages", () => {
  it("snapshots round-trip and bad input is rejected", () => {
    const w = newWorld();
    w.puck = { x: 10.4, y: 20.6, vx: -3.2, vy: 4.9 };
    const s = readSnap(JSON.parse(JSON.stringify(snapshot(w, 1, 3, 812.3, 5, 0))))!;
    expect(s.p).toEqual([10, 21, -3, 5]);
    expect(s.ph).toBe(1); expect(s.h).toBe(3); expect(s.gs).toBe(0);
    expect(readSnap({ p: [1, 2], a: [] })).toBe(null);
    expect(readInput({ x: 1, y: 2 })).toEqual({ x: 1, y: 2 });
    expect(readInput({ x: "1", y: 2 })).toBe(null);
  });
});

import { PERSONAS, RIVALS } from "../src/games/hokey/career";
describe("spin and rivals", () => {
  it("a glancing hit spins the puck, and the spin kicks it sideways off a rail", () => {
    const w = newWorld(); w.pads[1].x = 40; w.pads[1].y = 40;
    w.puck = { x: W / 2, y: H / 2 + 150, vx: 0, vy: 400 };
    w.pads[0].x = W / 2 + 25; w.pads[0].y = H / 2 + 200;
    let spun = 0;
    for (let i = 0; i < 40; i++) { step(w, [{ x: W / 2 - 120, y: H / 2 + 200 }, { x: 40, y: 40 }], [1500, 0]); spun = Math.max(spun, Math.abs(w.puck.w ?? 0)); }
    expect(spun).toBeGreaterThan(1);
  });
  it("a still puck without spin bounces exactly as before", () => {
    const w = newWorld(); parked(w);
    w.puck = { x: W - 60, y: H / 2, vx: 900, vy: 0 };
    for (let i = 0; i < 60; i++) step(w, still(w), [0, 0]);
    expect(Math.abs(w.puck.vy)).toBeLessThan(1e-9);
  });
  it("every rival and personality has a bias for each of the ten moves", () => {
    for (const r of RIVALS) { expect(r.bias.length).toBe(ACTIONS); expect(r.stage >= 0 && r.stage < STAGES.length).toBeTruthy(); }
    for (const p of PERSONAS) expect(p.bias.length).toBe(ACTIONS);
  });
  it("a biased agent prefers the favoured move when the values are level", () => {
    const b = newBrain();
    const ag = new Agent(b, 1, false, () => 0, seeded(3));
    ag.bias = RIVALS[2].bias;
    const w = newWorld();
    const a = ag.decide(view(w, 1));
    expect(a === A.BANK_L || a === A.BANK_R).toBeTruthy();
  });
});
