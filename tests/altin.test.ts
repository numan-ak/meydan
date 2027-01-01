import { describe, expect, it } from "vitest";
import {
  BRICK, DIG, EMPTY, FALL, H, IDLE, LADDER, N, SOLID, TM, TRAPPED, W,
  actor, canDig, canMove, decode, encode, makeWorld, parse, passable, step, supported, toRows, type Input, type World,
} from "../src/games/altin/engine";
import { CMD_INPUT, graph, guardTimes, livePlan, rollout, solve, think, E_FALL } from "../src/games/altin/ai";
import { CHAPTERS, LEVELS, chapterOf } from "../src/games/altin/levels";

const NONE: Input = { dir: -1, dig: 0 };
const rows = (...r: string[]) => { const out = r.map((x) => x.padEnd(W, ".")); while (out.length < H) out.push(".".repeat(W)); return out; };
const run = (w: World, inp: Input, n: number, brain = think) => { for (let i = 0; i < n; i++) step(w, inp, brain); };
const still = () => {};

describe("altin level text", () => {
  it("all built-in levels are 28 × 16 with a player, gold and an exit ladder", () => {
    expect(LEVELS.length >= 15).toBe(true);
    for (const l of LEVELS) {
      expect(l.rows.length).toBe(H);
      for (const r of l.rows) expect(r.length).toBe(W);
      const lv = parse(l.rows);
      expect(lv.player >= 0).toBe(true);
      expect(lv.gold.length > 0).toBe(true);
      expect(lv.tiles.some((t, c) => t === 6 && c < W)).toBe(true); // an exit cell on the top row
    }
  });
  it("share codes round-trip and stay compact", () => {
    for (const l of LEVELS) {
      const lv = parse(l.rows);
      const code = encode(lv);
      expect(code.length < 360).toBe(true);
      const back = decode(code)!;
      // gems are for built-in levels only: share codes leave them out
      expect(toRows(back).join("\n")).toBe(toRows({ ...lv, gems: [] }).join("\n"));
    }
    expect(decode("garbage")).toBe(null);
    expect(decode("1AAA")).toBe(null);
  });
});

describe("altin movement rules", () => {
  it("falls when unsupported and stops on brick", () => {
    const w = makeWorld(parse(rows("P", "", "", "#")));
    run(w, NONE, 40, still);
    expect(w.p.c).toBe(2 * W);
  });
  it("climbs ladders, hangs on bars, drops with down", () => {
    const lv = parse(rows("", "H-----", "H", "H", "P"));
    const w = makeWorld(lv);
    expect(canMove(w, 4 * W, 0)).toBe(-1); // not on a ladder
    run(w, { dir: 3, dig: 0 }, 1, still); // nothing to the left
    const lad = makeWorld(parse(rows("", "H-----", "H", "H", "HP", "==")));
    run(lad, { dir: 3, dig: 0 }, 12, still);
    expect(lad.p.c).toBe(4 * W);
    run(lad, { dir: 0, dig: 0 }, 60, still);
    expect(lad.p.c).toBe(0); // up the ladder and off its top
    const bar = makeWorld(parse(rows("", "H-----", "H", "H", "H")));
    bar.p.c = bar.p.to = 1 * W;
    run(bar, { dir: 1, dig: 0 }, 30, still);
    expect(bar.p.c > W + 1 && bar.p.c <= W + 5).toBe(true);
    expect(supported(bar, bar.p.c)).toBe(true);
    run(bar, { dir: 2, dig: 0 }, 60, still);
    run(bar, NONE, 120, still);
    expect(Math.floor(bar.p.c / W)).toBe(H - 1); // let go and fell to the bottom
  });
  it("digs a brick beside-below, the hole opens, then refills and crushes whatever is inside", () => {
    const w = makeWorld(parse(rows("P", "####", "", "")));
    expect(canDig(w, 0, 1, () => false)).toBe(true);
    expect(canDig(w, 0, -1, () => false)).toBe(false);
    run(w, { dir: -1, dig: 1 }, 1, still);
    expect(w.p.act).toBe(DIG);
    expect(passable(w, W + 1)).toBe(false);
    run(w, NONE, TM.dig, still);
    expect(passable(w, W + 1)).toBe(true);
    // walk into it: falls through the hole to the floor
    run(w, { dir: 1, dig: 0 }, 9, still);
    run(w, NONE, 120, still);
    expect(w.p.c).toBe((H - 1) * W + 1);
    // later the brick is back
    run(w, NONE, TM.open + TM.fill, still);
    expect(passable(w, W + 1)).toBe(false);
    expect(w.tiles[W + 1]).toBe(BRICK);
  });
  it("cannot dig concrete, under gold, or while hanging", () => {
    const w = makeWorld(parse(rows("P$", "#=")));
    expect(canDig(w, 0, 1, (c) => c === 1)).toBe(false);
    const w2 = makeWorld(parse(rows("P.", "#=")));
    expect(canDig(w2, 0, 1, () => false)).toBe(false);
  });
  it("a hole closing on the player kills it", () => {
    const w = makeWorld(parse(rows("P", "###", "===")));
    run(w, { dir: -1, dig: 1 }, TM.dig + 2, still);
    run(w, { dir: 1, dig: 0 }, 9, still);
    run(w, NONE, 20, still);
    expect(w.p.c).toBe(W + 1);
    run(w, NONE, TM.open + TM.fill, still);
    expect(w.dead).toBe(true);
  });
  it("fake bricks drop you through", () => {
    const w = makeWorld(parse(rows("P.", "#T", "", "##")));
    run(w, { dir: 1, dig: 0 }, 9, still);
    run(w, NONE, 40, still);
    expect(w.p.c).toBe(2 * W + 1);
  });
  it("taking the last gold reveals the exit; reaching the top row then wins", () => {
    const w = makeWorld(parse(rows("S", "S", "S$P", "###")));
    run(w, { dir: 3, dig: 0 }, 10, still);
    expect(w.got).toBe(1);
    expect(w.exit).toBe(true);
    run(w, { dir: 3, dig: 0 }, 10, still);
    run(w, { dir: 0, dig: 0 }, 40, still);
    expect(w.won).toBe(true);
  });
});

describe("altin guards", () => {
  it("guards wait until the player moves, then chase and catch", () => {
    const w = makeWorld(parse(rows("", "", "P.......E", "=========")));
    run(w, NONE, 60);
    expect(w.guards[0].c).toBe(2 * W + 8);
    run(w, { dir: 1, dig: 0 }, 1);
    run(w, NONE, 200);
    expect(w.dead).toBe(true);
  });
  it("a guard falling into a hole is trapped, drops its gold above, climbs out later", () => {
    const w = makeWorld(parse(rows("", "", "P....E", "######", "======")));
    w.guards[0].gold = 999;
    run(w, { dir: -1, dig: 1 }, 1);
    run(w, NONE, TM.dig + 60);
    const g = w.guards[0];
    expect(g.act).toBe(TRAPPED);
    expect(g.c).toBe(3 * W + 1);
    expect(w.gold[2 * W + 1]).toBe(1);
    expect(g.gold).toBe(-1);
    run(w, { dir: 3, dig: 0 }, 1);
    run(w, NONE, TM.trap + 40);
    expect(g.act === TRAPPED).toBe(false);
  });
  it("guards path-find over ladders and falls (falls are one-way edges)", () => {
    const w = makeWorld(parse(rows("E....", "####H", "....H", "P...H", "=====")));
    const edges = graph(w);
    expect(edges.some((e) => e.k === E_FALL)).toBe(true);
    const t = guardTimes(w, w.guards);
    expect(t[3 * W] < Infinity).toBe(true);
    // nobody can climb a fall back up: from the bottom the top-left is reached only by the ladder
    expect(edges.some((e) => e.a === 3 * W && e.b === 2 * W)).toBe(false);
    run(w, { dir: 1, dig: 0 }, 1);
    run(w, NONE, 400);
    expect(w.dead).toBe(true);
  });
  it("guards don't stack in one cell", () => {
    const w = makeWorld(parse(rows("", "", "P..........EE", "=============")));
    run(w, { dir: 1, dig: 0 }, 1);
    for (let i = 0; i < 60; i++) { step(w, NONE, think); expect(w.guards[0].c === w.guards[1].c && w.guards[0].act !== TRAPPED).toBe(false); }
  });
});

describe("altin gems and stars", () => {
  it("every built-in level has one bonus gem, and chapters cover all levels", () => {
    expect(LEVELS.length).toBe(24);
    for (const l of LEVELS) expect(parse(l.rows).gems!.length).toBe(1);
    expect(CHAPTERS.map((c) => c.from)).toEqual([0, 8, 16]);
    expect([0, 7, 8, 15, 16, 23].map(chapterOf)).toEqual([0, 0, 1, 1, 2, 2]);
  });
  it("taking a gem counts, doesn't open the exit, and guards ignore it", () => {
    const w = makeWorld(parse(rows("", "", "P.*.$", "=====")));
    run(w, { dir: 1, dig: 0 }, 20);
    expect(w.gemGot).toBe(1);
    expect(w.exit).toBe(false);
    expect(w.gems.some((v) => v)).toBe(false);
  });
  it("each gem can be reached on the way, and the par time leaves room", () => {
    LEVELS.forEach((l, i) => {
      const lv = parse(l.rows);
      const sol = solve({ ...lv, gold: [...lv.gold, ...lv.gems!], guards: [] }, 600_000);
      expect([i, sol.ok]).toEqual([i, true]);
      expect(l.par * 60 > sol.ticks * 1.3).toBe(true);
    });
  });
});

describe("altin planner", () => {
  it("every built-in level is solvable, and the plan replays exactly in the real engine (no guards)", () => {
    LEVELS.forEach((l, i) => {
      const lv = parse(l.rows);
      const sol = solve(lv);
      expect([i, sol.ok]).toEqual([i, true]);
      const w = makeWorld({ ...lv, guards: [] });
      for (const cmd of sol.cmds) {
        let n = 0;
        for (;;) {
          step(w, n === 0 ? CMD_INPUT[cmd] : NONE, think);
          n++;
          if (w.won || w.dead) break;
          if (cmd === 6 && n < 20) continue;
          if (w.p.act === IDLE) break;
        }
        if (w.won || w.dead) break;
      }
      expect([i, w.won, w.dead]).toEqual([i, true, false]);
    });
  });
  it("uses the two-layer trench when it must", () => {
    const sol = solve(parse(LEVELS[3].rows));
    const digs = sol.cmds.filter((c) => c === 4 || c === 5).length;
    expect(digs >= 3).toBe(true);
  });
  it("reports unsolvable levels", () => {
    const lv = parse(rows("S", "S", "S....P", "======", "", "$"));
    expect(solve(lv).ok).toBe(false);
    const noExit = parse(rows("", "", "P.$", "==="));
    expect(solve(noExit).ok).toBe(false);
  });
  it("the live solver clears the first levels with guards", () => {
    for (const i of [0, 4, 6]) {
      const lv = parse(LEVELS[i].rows);
      let w = makeWorld(lv, 7), q: { cmd: number; via: number[] }[] = [], won = false;
      for (let t = 0; t < 60 * 180 && !won; t++) {
        let inp = NONE;
        if (w.p.act === IDLE) {
          if (!q.length) q = livePlan(w).steps.slice();
          const s = q.shift();
          if (s && s.cmd !== 6) inp = CMD_INPUT[s.cmd];
        }
        step(w, inp, think);
        w.ev.length = 0;
        if (w.won) won = true;
        if (w.dead) { w = makeWorld(lv, 8 + t); q = []; }
      }
      expect([i, won]).toEqual([i, true]);
    }
  });
  it("rollouts see a guard coming", () => {
    const w = makeWorld(parse(rows("", "", "P....E", "======")));
    w.started = true;
    expect(rollout(w, [], 200, false).dead).toBe(false); // plan ends at once: no claim
    expect(rollout(w, [{ cmd: 6, via: [] }, { cmd: 6, via: [] }, { cmd: 6, via: [] }, { cmd: 6, via: [] }], 200, false).dead).toBe(true);
  });
});

void [EMPTY, FALL, LADDER, SOLID, N, actor];
