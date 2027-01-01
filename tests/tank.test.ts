import { describe, expect, it } from "vitest";
import { Brain, P, dangerMap, dijkstra, passCost, pidx, ray, runAI } from "../src/games/tank/ai";
import { Cell, DIRS, ENEMY_TEAM, N, PHASE, SPEC, advance, boxFree, canFire, create, enemiesLeft, fire, nextStage, setFort, step, turn, type World } from "../src/games/tank/engine";
import { BASE, ENEMY_SPAWNS, PLAYER_SPAWNS, RING, STAGES, VERSUS_SPAWNS, generate, order, parseMap, playable, stageTraits, waveMix } from "../src/games/tank/maps";
import { applySnapshot, readInput, snapshot } from "../src/games/tank/net";

const empty = (w: World) => { w.grid.fill(Cell.Empty); w.gridVer++; };
const solo = (mode: "coop" | "versus" = "coop", seats: ("human" | "bot" | "")[] = ["human", "", "", ""]) => {
  const w = create({ mode, level: "normal", seats, seed: 7 });
  w.phase = PHASE.Play; w.phaseT = 0;
  return w;
};
const run = (w: World, secs: number, brain = new Brain(), bots = (t: World["tanks"][number]) => !t.human) => {
  for (let i = 0; i < secs * 60; i++) { runAI(w, 1 / 60, brain, bots); step(w, 1 / 60); if (w.phase === PHASE.Clear && w.phaseT <= 0) nextStage(w); }
};

describe("tank maps", () => {
  it("every handcrafted map is 13 × 13 and keeps spawns and the base clear", () => {
    for (const s of STAGES) {
      expect(s.map.length).toBe(13);
      for (const r of s.map) expect(r.length).toBe(13);
      for (const [x, y] of [...ENEMY_SPAWNS, ...PLAYER_SPAWNS]) expect(s.map[y][x]).toBe(".");
      for (const [x, y] of [[5, 11], [6, 11], [7, 11], [5, 12], [6, 12], [7, 12]]) expect(s.map[y][x]).toBe(".");
      expect(s.mix.reduce((a, b) => a + b, 0)).toBe(20);
      expect(playable(parseMap(s.map), false)).toBe(true);
    }
  });
  it("half bricks fill half a tile", () => {
    const g = parseMap(["l", "", "", "", "", "", "", "", "", "", "", "", ""], false);
    expect(g[0]).toBe(Cell.Brick); expect(g[N]).toBe(Cell.Brick); expect(g[1]).toBe(Cell.Empty); expect(g[N + 1]).toBe(Cell.Empty);
  });
  it("puts a brick ring around the base", () => {
    const g = parseMap(STAGES[0].map);
    for (const [x, y] of RING) expect(g[y * N + x]).toBe(Cell.Brick);
    expect(g[BASE.y * N + BASE.x]).toBe(Cell.Empty);
  });
  it("generated maps are playable, mirrored and seeded", () => {
    for (let s = 1; s < 30; s++) {
      const m = generate(s * 13, s);
      expect(playable(parseMap(m), false)).toBe(true);
      for (const r of m) expect(r).toBe([...r].reverse().join(""));
      expect(generate(s * 13, s)).toEqual(m);
      const v = generate(s * 31, 2, true);
      expect(playable(parseMap(v, false), true)).toBe(true);
      for (const [x, y] of VERSUS_SPAWNS) expect(v[y][x]).toBe(".");
    }
  });
  it("waves have 20 tanks and get tougher", () => {
    for (let s = 0; s < 14; s++) expect(waveMix(s).reduce((a, b) => a + b, 0)).toBe(20);
    expect(waveMix(10)[3]).toBeGreaterThan(waveMix(0)[3]);
    const o = order([10, 0, 0, 10], () => 0.3);
    expect(o.length).toBe(20);
    expect(o.slice(0, 3)).not.toContain("armour");
  });
});

describe("tank movement", () => {
  it("drives until a wall and stops flush against it", () => {
    const w = solo(); empty(w);
    const t = w.tanks[0];
    t.x = 0; t.y = 10; t.dir = 1; t.spawn = 0;
    w.grid[10 * N + 7] = Cell.Steel;
    advance(w, t, 20);
    expect(t.x).toBe(5);
  });
  it("water blocks tanks, bushes and ice do not", () => {
    const w = solo(); empty(w);
    w.grid[10 * N + 6] = Cell.Water; w.grid[11 * N + 6] = Cell.Water;
    expect(boxFree(w, 5, 10)).toBe(false);
    w.grid[10 * N + 6] = Cell.Bush; w.grid[11 * N + 6] = Cell.Ice;
    expect(boxFree(w, 5, 10)).toBe(true);
  });
  it("turning snaps to the half-tile grid; a human gets the other line if the nearest is blocked", () => {
    const w = solo(); empty(w);
    const t = w.tanks[0];
    t.spawn = 0; t.x = 4.3; t.y = 10; t.dir = 1;
    turn(w, t, 0);
    expect(t.x).toBe(4);
    // a corridor at x = 5..6 only: the nearest line (4) runs into a wall, 5 goes in
    for (let y = 0; y < 10; y++) for (let x = 0; x < N; x++) if (x < 5 || x > 6) w.grid[y * N + x] = Cell.Steel;
    t.x = 4.4; t.dir = 1; t.y = 10;
    turn(w, t, 0);
    expect(t.x).toBe(5);
  });
  it("tanks block each other", () => {
    const w = solo("versus", ["human", "human", "", ""]); empty(w);
    const [a, b] = w.tanks;
    a.spawn = b.spawn = 0;
    a.x = 0; a.y = 10; a.dir = 1; b.x = 6; b.y = 10;
    advance(w, a, 10);
    expect(a.x).toBeLessThanOrEqual(4);
    expect(a.x).toBeGreaterThan(3.7);
  });
});

describe("tank shells", () => {
  const shoot = (w: World, x: number, y: number, dir: number, secs = 1) => {
    const t = w.tanks[0];
    t.spawn = 0; t.shield = 0; t.x = x; t.y = y; t.dir = dir; t.reload = 0;
    expect(fire(w, t)).toBe(true);
    for (let i = 0; i < secs * 60; i++) step(w, 1 / 60);
  };
  it("breaks a two-cell strip of bricks per shot", () => {
    const w = solo(); empty(w); w.base = null;
    for (let y = 4; y < 8; y++) for (let x = 4; x < 8; x++) w.grid[y * N + x] = Cell.Brick;
    shoot(w, 4, 12, 0);
    expect(w.grid[7 * N + 4]).toBe(Cell.Empty);
    expect(w.grid[7 * N + 5]).toBe(Cell.Empty);
    expect(w.grid[7 * N + 6]).toBe(Cell.Brick);
    expect(w.grid[6 * N + 4]).toBe(Cell.Brick);
  });
  it("steel stops shells unless the shot is upgraded three times", () => {
    const w = solo(); empty(w); w.base = null;
    w.grid[5 * N + 4] = Cell.Steel;
    shoot(w, 4, 12, 0);
    expect(w.grid[5 * N + 4]).toBe(Cell.Steel);
    w.tanks[0].power = 3;
    shoot(w, 4, 12, 0);
    expect(w.grid[5 * N + 4]).toBe(Cell.Empty);
  });
  it("shells fly over water and through bushes", () => {
    const w = solo(); empty(w); w.base = null;
    for (let x = 0; x < N; x++) { w.grid[6 * N + x] = Cell.Water; w.grid[4 * N + x] = Cell.Bush; }
    w.grid[1 * N + 4] = Cell.Brick;
    shoot(w, 4, 12, 0);
    expect(w.grid[1 * N + 4]).toBe(Cell.Empty);
  });
  it("a fast shell never skips a thin wall (swept)", () => {
    const w = solo(); empty(w); w.base = null;
    w.grid[10 * N + 12] = Cell.Brick;
    const t = w.tanks[0];
    t.power = 1;
    shoot(w, 2, 9, 1, 0.05);
    for (let i = 0; i < 10; i++) step(w, 0.05);
    expect(w.grid[10 * N + 12]).toBe(Cell.Empty);
  });
  it("shells from opposite sides cancel out", () => {
    const w = solo(); empty(w); w.base = null;
    const p = w.tanks[0];
    p.spawn = 0; p.x = 4; p.y = 20; p.dir = 0; p.shield = 0;
    w.tanks.push({ ...p, id: 50, kind: "basic", team: ENEMY_TEAM, seat: -1, human: false, x: 4, y: 0, dir: 2, shield: 0, path: [] });
    fire(w, p); fire(w, w.tanks[1]);
    for (let i = 0; i < 60; i++) step(w, 1 / 60);
    expect(w.tanks.every((t) => t.alive)).toBe(true);
    expect(w.bullets.length).toBe(0);
  });
  it("a hit on the base ends the game", () => {
    const w = solo(); empty(w);
    shoot(w, 12, 10, 2);
    expect(w.base?.alive).toBe(false);
    expect(w.phase).toBe(PHASE.Over);
  });
  it("level 2 shot fires two shells at once", () => {
    const w = solo(); empty(w); w.base = null;
    const t = w.tanks[0];
    t.spawn = 0; t.x = 4; t.y = 20; t.dir = 0; t.power = 2;
    expect(fire(w, t)).toBe(true);
    t.reload = 0;
    expect(fire(w, t)).toBe(true);
    t.reload = 0;
    expect(canFire(w, t)).toBe(false);
  });
  it("armour takes four hits; a carrier drops a power-up when hit", () => {
    const w = solo(); empty(w); w.base = null;
    const p = w.tanks[0];
    w.tanks.push({ ...p, id: 50, kind: "armour", team: ENEMY_TEAM, seat: -1, human: false, x: 4, y: 2, dir: 2, hp: 4, shield: 0, carrier: true, path: [], spawn: 0 });
    const e = w.tanks[1];
    for (let k = 0; k < 3; k++) { shoot(w, 4, 20, 0, 1.3); expect(e.alive).toBe(true); }
    expect(w.powers.length).toBe(1);
    shoot(w, 4, 20, 0, 1.3);
    expect(e.alive).toBe(false);
    expect(w.score[0]).toBe(400);
  });
  it("the fort turns the ring to steel and back to brick", () => {
    const w = solo();
    setFort(w, 1);
    for (const [x, y] of RING) expect(w.grid[y * N + x]).toBe(Cell.Steel);
    for (let i = 0; i < 70; i++) step(w, 1 / 60);
    for (const [x, y] of RING) expect(w.grid[y * N + x]).toBe(Cell.Brick);
  });
});

describe("tank waves", () => {
  it("spawns at most maxField enemies and counts down", () => {
    const w = solo();
    w.tanks[0].shield = 1e9;
    for (let i = 0; i < 60 * 30; i++) step(w, 1 / 60);
    const on = w.tanks.filter((t) => t.alive && t.team === ENEMY_TEAM).length;
    expect(on).toBeLessThanOrEqual(w.maxField);
    expect(on).toBeGreaterThan(0);
    expect(enemiesLeft(w)).toBe(20);
  });
  it("clears the stage when all 20 are gone", () => {
    const w = solo();
    w.queue = [];
    step(w, 1 / 60);
    expect(w.phase).toBe(PHASE.Clear);
    w.phaseT = 0;
    nextStage(w);
    expect(w.stage).toBe(1);
    expect(w.queue.length).toBe(20);
  });
  it("losing every life ends the game", () => {
    const w = solo();
    w.tanks[0].lives = 0; w.tanks[0].alive = false;
    step(w, 1 / 60);
    expect(w.phase).toBe(PHASE.Over);
  });
});

describe("tank titans and stage traits", () => {
  const titanStage = () => { const w = create({ mode: "coop", level: "normal", seats: ["human", "", "", ""], stage: 4, seed: 3 }); w.phase = PHASE.Play; w.phaseT = 0; return w; };
  it("ten stages; stage 5 and 10 bring titans, stage 7 is at night; generated ones follow a rhythm", () => {
    expect(STAGES.length).toBe(10);
    expect(stageTraits(4, false)).toEqual({ boss: 1, night: false });
    expect(stageTraits(9, false).boss).toBe(2);
    expect(stageTraits(6, false).night).toBe(true);
    expect(stageTraits(14, false).boss).toBe(1);
    expect(stageTraits(19, true).boss).toBe(2);
  });
  it("a titan waits in the queue mid-wave and arrives with extra armour", () => {
    const w = titanStage();
    expect(w.boss).toBe(1);
    expect(w.queue.length).toBe(21);
    expect(w.queue.indexOf("boss")).toBe(9);
    w.queue = ["boss"]; w.spawnT = 0;
    w.tanks[0].shield = 1e9;
    step(w, 1 / 60);
    const t = w.tanks.find((o) => o.kind === "boss")!;
    expect(t).toBeTruthy();
    expect(t.hp).toBe(SPEC.boss.hp);
    expect(t.maxHp).toBe(t.hp);
  });
  it("fires twin shells that break steel; enrages at half armour and calls raiders; a blast only dents it", () => {
    const w = titanStage(); empty(w);
    w.queue = [];
    w.queue = ["boss"]; w.spawnT = 0; step(w, 1 / 60);
    const b = w.tanks.find((o) => o.kind === "boss")!;
    b.spawn = 0; b.x = 12; b.y = 6; b.dir = 2;
    expect(fire(w, b)).toBe(true);
    const shells = w.bullets.filter((s) => s.owner === b.id);
    expect(shells.length).toBe(2);
    expect(shells.every((s) => s.steel)).toBe(true);
    w.bullets = [];
    b.hp = Math.floor(b.maxHp / 2) + 1;
    const p = w.tanks[0]; p.spawn = 0; p.shield = 0; p.x = 12; p.y = 14; p.dir = 0; p.reload = 0;
    w.grid.fill(Cell.Empty);
    fire(w, p);
    for (let i = 0; i < 60 && !b.rage; i++) step(w, 1 / 60);
    expect(b.rage).toBe(true);
    expect(w.queue.slice(0, 2)).toEqual(["fast", "fast"]);
    const hp = b.hp;
    w.powers = [{ kind: "blast", x: p.x, y: p.y, t: 10 }];
    step(w, 1 / 60);
    expect(b.alive).toBe(true);
    expect(b.hp).toBeLessThan(hp);
  });
  it("counts player tanks lost this stage (for the stars)", () => {
    const w = solo();
    const p = w.tanks[0]; p.spawn = 0; p.shield = 0;
    w.bullets.push({ id: 999, x: p.x + 1, y: p.y + 1, dir: 2, speed: 10, owner: 77, team: ENEMY_TEAM, steel: false });
    step(w, 1 / 60);
    expect(w.lost).toBe(1);
  });
});

describe("tank AI", () => {
  it("danger map marks a gun's lane and a shell's path, not behind steel", () => {
    const w = solo(); empty(w); w.base = null;
    const p = w.tanks[0];
    p.spawn = 0; p.x = 10; p.y = 20; p.dir = 0;
    w.grid[10 * N + 10] = Cell.Steel; w.grid[10 * N + 11] = Cell.Steel;
    const d = dangerMap(w, ENEMY_TEAM);
    expect(d[pidx(10, 14)]).toBeGreaterThan(0.5);
    expect(d[pidx(10, 5)]).toBe(0);
    expect(d[pidx(3, 3)]).toBe(0);
    fire(w, p);
    expect(dangerMap(w, ENEMY_TEAM)[pidx(10, 14)]).toBeGreaterThan(1.5);
  });
  it("dijkstra goes around steel and pays for bricks", () => {
    const w = solo(); empty(w); w.base = null;
    for (let y = 0; y < 20; y++) { w.grid[y * N + 12] = Cell.Steel; w.grid[y * N + 13] = Cell.Steel; }
    const { dist } = dijkstra(passCost(w), 0, 0, null);
    expect(dist[pidx(20, 0)]).toBeGreaterThan(40);
    expect(dist[pidx(20, 0)]).toBeLessThan(Infinity);
  });
  it("a ray sees the first thing a shell would hit", () => {
    const w = solo(); empty(w);
    const p = w.tanks[0];
    p.spawn = 0; p.x = 12; p.y = 4;
    expect(ray(w, p, 12, 4, 2).what).toBe("base");
    w.grid[12 * N + 12] = Cell.Brick;
    expect(ray(w, p, 12, 4, 2).what).toBe("brick");
    expect(ray(w, p, 12, 4, 2, true).what).toBe("base");
  });
  it("enemies take roles, show an intention and never shoot each other", () => {
    const w = solo();
    w.tanks[0].shield = 1e9;
    const brain = new Brain();
    const roles = new Set<string>(), intents = new Set<string>();
    for (let i = 0; i < 60 * 40; i++) {
      runAI(w, 1 / 60, brain, (t) => !t.human);
      step(w, 1 / 60);
      for (const t of w.tanks) if (t.team === ENEMY_TEAM && t.alive) { roles.add(t.role); intents.add(t.intent); }
    }
    expect(roles.size).toBeGreaterThan(1);
    expect(intents.size).toBeGreaterThan(2);
    expect(w.tanks.filter((t) => t.team === ENEMY_TEAM).every((t) => t.hp > 0 || !t.alive)).toBe(true);
  });
  it("enemies reach the base when nobody defends it", () => {
    let lost = 0;
    for (let s = 1; s <= 3; s++) {
      const w = create({ mode: "coop", level: "hard", seats: ["human", "", "", ""], seed: s });
      w.phase = PHASE.Play;
      w.tanks[0].alive = false; w.tanks[0].lives = 5; w.tanks[0].respawn = 1e9;
      run(w, 90);
      if (!w.base?.alive) lost++;
    }
    expect(lost).toBeGreaterThan(1);
  });
  it("bot allies defend and kill enemies", () => {
    const w = create({ mode: "coop", level: "normal", seats: ["bot", "bot", "", ""], seed: 3 });
    w.phase = PHASE.Play;
    run(w, 60);
    const kills = w.tanks.filter((t) => t.seat >= 0).reduce((s, t) => s + t.kills, 0);
    expect(kills).toBeGreaterThan(3);
  });
  it("versus bots finish rounds", () => {
    const w = create({ mode: "versus", level: "hard", seats: ["bot", "bot", "bot", "bot"], seed: 5 });
    w.phase = PHASE.Play;
    let rounds = 0;
    for (let i = 0; i < 60 * 240 && w.phase !== PHASE.Match; i++) {
      runAI(w, 1 / 60, new Brain(), () => true);
      step(w, 1 / 60);
      if (w.phase === PHASE.Round && w.phaseT <= 0) { rounds++; nextStage(w); w.phase = PHASE.Play; }
    }
    expect(rounds + (w.phase === PHASE.Match ? 1 : 0)).toBeGreaterThan(1);
  });
});

describe("tank net", () => {
  it("a snapshot round-trips the world", () => {
    const w = solo(); run(w, 5);
    const g = create({ mode: "coop", level: "normal", seats: ["human", "", "", ""], seed: 1 });
    const fx = applySnapshot(g, JSON.parse(JSON.stringify(snapshot(w, true, 0))), 0);
    expect(Array.from(g.grid)).toEqual(Array.from(w.grid));
    expect(g.tanks.length).toBe(w.tanks.length);
    expect(g.tanks[0].x).toBeCloseTo(w.tanks[0].x, 1);
    expect(g.queue.length).toBe(w.queue.length);
    expect(fx.length).toBeGreaterThanOrEqual(0);
  });
  it("reads guest input defensively", () => {
    expect(readInput({ d: 9, f: 3.7, h: 1 })).toEqual({ d: 4, f: 3, h: 1 });
    expect(readInput(null)).toBe(null);
    expect(readInput({ d: "x" })).toBe(null);
  });
  it("positions grid matches the cell grid", () => { expect(P).toBe(N - 1); expect(DIRS.length).toBe(4); });
});
