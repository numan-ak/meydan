// Tank: the rules. A 26 × 26 cell arena (13 × 13 tiles), tanks 2 × 2 cells, bullets with swept collision.
// "coop": players defend the base against waves of 20 enemies. "versus": every tank for itself, rounds.
// Pure: no DOM. The AI (ai.ts) only sets each tank's `want`, `lim` and `fire`; this file moves things.
import { seeded } from "../bomber/kit/rng";
import { BASE, Cell, ENEMY_SPAWNS, KINDS, N, PLAYER_SPAWNS, RING, STAGES, VERSUS_SPAWNS, endlessMix, generate, order, parseMap, stageTraits, waveMix, type Kind } from "./maps";

export { Cell, N, KINDS, type Kind };
export type Mode = "coop" | "versus";
export type Level = "easy" | "normal" | "hard";
export type TKind = Kind | "player" | "boss";
/** What waits in the spawn queue: the four enemy kinds and the titan. */
export type QKind = Kind | "boss";
export type Power = "star" | "shield" | "fort" | "freeze" | "life" | "blast";
export const POWERS: Power[] = ["star", "shield", "fort", "freeze", "life", "blast"];
export const DIRS: [number, number][] = [[0, -1], [1, 0], [0, 1], [-1, 0]];
export const ENEMY_TEAM = 9;
export const PHASE = { Intro: 0, Play: 1, Clear: 2, Over: 3, Round: 4, Match: 5 } as const;
export const INTRO = 1.8, CLEAR = 3.2, ROUND_END = 3.2;
export const WINS_TO_TAKE = 3, ROUND_TIME = 100;
export const SEAT_COLORS = ["#22e4ff", "#ff3fd8", "#7dff6a", "#ff8a3d"];

export interface Spec { speed: number; hp: number; shot: number; points: number; reload: number }
export const SPEC: Record<TKind, Spec> = {
  player: { speed: 6, hp: 1, shot: 15, points: 0, reload: 0.28 },
  basic: { speed: 3.6, hp: 1, shot: 12, points: 100, reload: 0.9 },
  fast: { speed: 7.5, hp: 1, shot: 14, points: 200, reload: 0.8 },
  gunner: { speed: 4.6, hp: 1, shot: 22, points: 300, reload: 0.45 },
  armour: { speed: 3.3, hp: 4, shot: 14, points: 400, reload: 0.8 },
  boss: { speed: 2.7, hp: 12, shot: 16, points: 5000, reload: 0.7 },
};
/** The titan's barrage: once it is down to half armour it fires all four ways this often (seconds). */
export const BARRAGE = 4.2;

export interface Tank {
  id: number; kind: TKind; team: number;
  /** player seat 0-3, or -1 for an enemy */
  seat: number;
  human: boolean;
  x: number; y: number; dir: number; hp: number; alive: boolean;
  /** shot level 0-3 (players): 1 faster shells, 2 two shells at once, 3 breaks steel */
  power: number;
  shield: number; frozen: number; spawn: number; carrier: boolean; reload: number;
  /** spare lives (players, co-op) and seconds until the next one rolls in */
  lives: number; respawn: number;
  /** wanted direction (-1 none), how far it may go this frame, and whether to fire */
  want: number; lim: number; fire: boolean;
  moving: boolean; odo: number;
  /** ice: distance left to slide after a human lets go */
  slide: number;
  kills: number;
  /** armour at full health (the titan's health bar) */
  maxHp: number;
  /** the titan: seconds to its next barrage; enraged once below half armour */
  sp: number; rage: boolean;
  // AI state (bots and enemies)
  role: string; intent: string; target: number; path: number[]; goal: number; think: number; aimT: number; stuck: number; level: Level;
  /** remembered for the next think: a recently blocked position */
  avoid: number;
}
export interface Bullet { id: number; x: number; y: number; dir: number; speed: number; owner: number; team: number; steel: boolean; dead?: boolean }
export interface PowerUp { kind: Power; x: number; y: number; t: number }
/** Something for the view to show once: explosions, sparks, brick dust, pickups. */
export interface Fx { id: number; k: "boom" | "big" | "hit" | "brick" | "steel" | "spark" | "pick" | "base" | "fire" | "titan" | "rage"; x: number; y: number; c: number }

export interface World {
  mode: Mode; level: Level; stage: number; endless: boolean; seed: number;
  grid: Uint8Array; gridVer: number;
  tanks: Tank[]; bullets: Bullet[]; powers: PowerUp[];
  base: { alive: boolean } | null;
  fort: number; freeze: number; freezeTeam: number;
  time: number; phase: number; phaseT: number;
  queue: QKind[]; spawnT: number; spawnAt: number; spawned: number; maxField: number;
  fx: Fx[]; fxSeq: number; seq: number;
  /** per seat: points, kills by enemy kind */
  score: number[]; tally: number[][];
  /** versus */
  round: number; wins: number[]; roundWinner: number; matchWinner: number;
  /** this stage: titans it brings, whether it is a night stage, player tanks lost (stars) */
  boss: number; night: boolean; lost: number;
  /** what happened this frame (sounds) */
  ev: {
    shot: number[]; brick: number; steel: number; boom: number; hit: number; pick: number; drop: number; baseLost: boolean; died: number[]; fort: boolean; freeze: boolean; life: boolean;
    /** enemies killed by each seat's shells this frame (hit-stop), titan hit / enraged / down, titan arrived */
    killedBy: number[]; titanHit: boolean; rage: boolean; titanDown: boolean; titanIn: boolean;
  };
  rnd: () => number;
}

export const TANK_RADIUS = 1;
const EPS = 1e-6;
export const cellAt = (w: World, x: number, y: number) => (x < 0 || y < 0 || x >= N || y >= N ? Cell.Steel : w.grid[y * N + x]);
const solidForTank = (c: number) => c === Cell.Brick || c === Cell.Steel || c === Cell.Water;
const solidForShell = (c: number) => c === Cell.Brick || c === Cell.Steel;

function blankEv(): World["ev"] {
  return { shot: [], brick: 0, steel: 0, boom: 0, hit: 0, pick: 0, drop: 0, baseLost: false, died: [], fort: false, freeze: false, life: false, killedBy: [], titanHit: false, rage: false, titanDown: false, titanIn: false };
}

function newTank(w: World, kind: TKind, seat: number, team: number, x: number, y: number, dir: number, human: boolean, id = seat): Tank {
  return {
    id, kind, team, seat, human, x, y, dir, hp: SPEC[kind].hp, alive: true, power: 0,
    shield: seat >= 0 ? 3 : 0, frozen: 0, spawn: seat >= 0 ? 0.5 : 0.9, carrier: false, reload: 0, lives: 2, respawn: 0,
    want: -1, lim: Infinity, fire: false, moving: false, odo: 0, slide: 0, kills: 0, maxHp: SPEC[kind].hp, sp: BARRAGE, rage: false,
    role: "", intent: "spawn", target: -1, path: [], goal: -1, think: 0, aimT: 0, stuck: 0, level: w.level, avoid: -1,
  };
}

export interface Setup {
  mode: Mode; level: Level;
  /** per seat: "human", "bot" or "" (empty) */
  seats: ("human" | "bot" | "")[];
  stage?: number; endless?: boolean; seed?: number;
}

export function create(s: Setup): World {
  const seed = s.seed ?? ((Math.random() * 2 ** 31) >>> 0);
  const w: World = {
    mode: s.mode, level: s.level, stage: s.stage ?? 0, endless: !!s.endless, seed,
    grid: new Uint8Array(N * N), gridVer: 0, tanks: [], bullets: [], powers: [], base: null, fort: 0, freeze: 0, freezeTeam: -1,
    time: 0, phase: PHASE.Intro, phaseT: INTRO, queue: [], spawnT: 0.6, spawnAt: 0, spawned: 0, maxField: 4,
    fx: [], fxSeq: 0, seq: 0, score: [0, 0, 0, 0], tally: [0, 1, 2, 3].map(() => [0, 0, 0, 0]),
    round: 1, wins: [0, 0, 0, 0], roundWinner: -1, matchWinner: -1, boss: 0, night: false, lost: 0, ev: blankEv(), rnd: seeded(seed),
  };
  s.seats.forEach((k, seat) => {
    if (!k) return;
    const t = newTank(w, "player", seat, s.mode === "coop" ? 0 : seat, 0, 0, 0, k === "human");
    // bot allies play one level sharper than the enemies, so they pull their weight
    if (s.mode === "coop") t.level = s.level === "easy" ? "normal" : "hard";
    w.tanks.push(t);
  });
  setupStage(w);
  return w;
}

/** Builds the map and resets everything for the current stage (co-op) or round (versus). */
export function setupStage(w: World): void {
  const versus = w.mode === "versus";
  const rows = versus ? generate(w.seed + w.round * 101, w.round, true)
    : w.endless ? generate(w.seed + w.stage * 977, w.stage) : w.stage < STAGES.length ? STAGES[w.stage].map : generate(w.seed + w.stage * 977, w.stage);
  w.grid = parseMap(rows, !versus);
  w.gridVer++;
  w.base = versus ? null : { alive: true };
  w.bullets = []; w.powers = []; w.fort = 0; w.freeze = 0;
  w.tanks = w.tanks.filter((t) => t.seat >= 0);
  const players = w.tanks.length;
  for (const t of w.tanks) {
    const [tx, ty] = (versus ? VERSUS_SPAWNS : PLAYER_SPAWNS)[t.seat];
    t.x = tx * 2; t.y = Math.min(N - 2, ty * 2); t.dir = versus ? (ty === 0 ? 2 : 0) : 0;
    t.shield = 3; t.frozen = 0; t.spawn = 0.5; t.reload = 0; t.path = []; t.intent = "spawn"; t.want = -1; t.slide = 0;
    if (versus) { t.alive = true; t.hp = 1; t.power = 0; t.kills = 0; }
    else if (!t.alive && t.lives > 0) { t.alive = true; t.lives--; t.hp = 1; t.power = 0; t.respawn = 0; }
  }
  const tr = versus ? { boss: 0, night: false } : stageTraits(w.stage, w.endless);
  w.boss = tr.boss; w.night = tr.night; w.lost = 0;
  if (!versus) {
    const mix = w.endless ? endlessMix(w.stage) : waveMix(w.stage);
    w.queue = order(mix, w.rnd);
    // titans roll in mid-wave: the first after nine tanks, a second one after fifteen
    if (w.boss >= 1) w.queue.splice(9, 0, "boss");
    if (w.boss >= 2) w.queue.splice(16, 0, "boss");
    w.spawned = 0;
    w.spawnT = 1.2;
    const lv = w.level === "easy" ? 3 : w.level === "normal" ? 4 : 5;
    w.maxField = Math.min(7, lv + Math.max(0, players - 2));
    w.spawnAt = Math.max(1.1, 3.1 - w.stage * 0.09 - (players - 1) * 0.35 - (w.level === "hard" ? 0.5 : 0));
  } else w.queue = [];
  w.phase = PHASE.Intro; w.phaseT = INTRO;
  w.roundWinner = -1;
}

// ---------- geometry ----------
/** Do two 2 × 2 boxes with top-left corners (ax, ay) and (bx, by) overlap? */
export const boxesOverlap = (ax: number, ay: number, bx: number, by: number) => ax < bx + 2 - EPS && bx < ax + 2 - EPS && ay < by + 2 - EPS && by < ay + 2 - EPS;
/** Is the 2 × 2 box at (x, y) free of walls, water and the base? */
export function boxFree(w: World, x: number, y: number): boolean {
  if (x < -EPS || y < -EPS || x > N - 2 + EPS || y > N - 2 + EPS) return false;
  const x0 = Math.floor(x + EPS), y0 = Math.floor(y + EPS), x1 = Math.ceil(x + 2 - EPS) - 1, y1 = Math.ceil(y + 2 - EPS) - 1;
  for (let cy = y0; cy <= y1; cy++) for (let cx = x0; cx <= x1; cx++) if (solidForTank(cellAt(w, cx, cy))) return false;
  if (w.base && boxesOverlap(x, y, BASE.x, BASE.y)) return false;
  return true;
}
const active = (t: Tank) => t.alive && t.spawn <= 0;
/** Another tank in the way (tanks already overlapping each other may move apart). */
function tankBlocks(w: World, t: Tank, x: number, y: number): boolean {
  for (const o of w.tanks) {
    if (o === t || !o.alive) continue;
    if (!boxesOverlap(x, y, o.x, o.y)) continue;
    if (boxesOverlap(t.x, t.y, o.x, o.y)) continue;
    return true;
  }
  return false;
}
export const canStand = (w: World, t: Tank, x: number, y: number) => boxFree(w, x, y) && !tankBlocks(w, t, x, y);

/**
 * Turns a tank. Turning onto the other axis snaps it to the half-tile grid; for a human, if the nearest
 * line is blocked the other one (up to TURN_GRACE away) is tried, so a slightly early or late turn into a
 * corridor still goes in.
 */
export const TURN_GRACE = 0.75;
export function turn(w: World, t: Tank, dir: number): void {
  if (dir === t.dir) return;
  const vertical = dir === 0 || dir === 2;
  const was = t.dir === 0 || t.dir === 2;
  t.dir = dir;
  t.slide = 0;
  if (vertical === was) return;
  const key = vertical ? "x" : "y";
  const v = t[key];
  const near = Math.round(v);
  const options = [near];
  if (t.human) { const other = v < near ? near - 1 : near + 1; if (Math.abs(other - v) <= TURN_GRACE) options.push(other); }
  const [dx, dy] = DIRS[dir];
  const at = (o: number): [number, number] => (key === "x" ? [o, t.y] : [t.x, o]);
  // first a line the tank can drive along, then any line it fits on, then the nearest line regardless of tanks
  for (const o of options) { const [nx, ny] = at(o); if (canStand(w, t, nx, ny) && canStand(w, t, nx + dx * 0.5, ny + dy * 0.5)) { t[key] = o; return; } }
  for (const o of options) { const [nx, ny] = at(o); if (canStand(w, t, nx, ny)) { t[key] = o; return; } }
  const [nx, ny] = at(near);
  if (boxFree(w, nx, ny)) t[key] = near;
}

/** Moves a tank up to `dist` cells in its direction; stops at walls and tanks. Returns the distance moved. */
export function advance(w: World, t: Tank, dist: number): number {
  const [dx, dy] = DIRS[t.dir];
  let moved = 0;
  // small steps so a tank never tunnels into a wall or another tank
  while (dist - moved > EPS) {
    const s = Math.min(0.25, dist - moved);
    const nx = t.x + dx * s, ny = t.y + dy * s;
    if (canStand(w, t, nx, ny)) { t.x = nx; t.y = ny; moved += s; continue; }
    // up to the edge of what blocks: the next whole-cell line
    const ex = dx > 0 ? Math.ceil(t.x - EPS) : dx < 0 ? Math.floor(t.x + EPS) : t.x;
    const ey = dy > 0 ? Math.ceil(t.y - EPS) : dy < 0 ? Math.floor(t.y + EPS) : t.y;
    const gap = Math.abs(ex - t.x) + Math.abs(ey - t.y);
    if (gap > EPS && gap <= s + EPS && canStand(w, t, ex, ey)) { moved += gap; t.x = ex; t.y = ey; }
    break;
  }
  // tidy float error on the axis we move along
  if (Math.abs(t.x - Math.round(t.x)) < 1e-4) t.x = Math.round(t.x);
  if (Math.abs(t.y - Math.round(t.y)) < 1e-4) t.y = Math.round(t.y);
  return moved;
}

const onIce = (w: World, t: Tank) => {
  const cx = Math.floor(t.x + 1), cy = Math.floor(t.y + 1);
  return cellAt(w, cx, cy) === Cell.Ice || cellAt(w, cx - 1, cy - 1) === Cell.Ice;
};

// ---------- shooting ----------
export const shellSpeed = (t: Tank) => t.kind === "player" ? (t.power >= 1 ? 22 : SPEC.player.shot) : SPEC[t.kind].shot * (t.rage ? 1.2 : 1);
export const maxShells = (t: Tank) => (t.kind === "player" && t.power >= 2 ? 2 : t.kind === "boss" ? 6 : 1);
/** The titan drives faster once enraged. */
export const speedOf = (t: Tank) => SPEC[t.kind].speed * (t.rage ? 1.35 : 1);
/** Where a shell leaves the barrel: the middle of the tank's front edge. */
export function muzzle(t: Tank): [number, number] {
  const [dx, dy] = DIRS[t.dir];
  return [t.x + 1 + dx * 1.05, t.y + 1 + dy * 1.05];
}
export function canFire(w: World, t: Tank): boolean {
  if (!active(t) || t.reload > 0 || t.frozen > 0) return false;
  if (frozenByPower(w, t)) return false;
  return w.bullets.filter((b) => b.owner === t.id && !b.dead).length < maxShells(t);
}
export function fire(w: World, t: Tank): boolean {
  if (!canFire(w, t)) return false;
  const [mx, my] = muzzle(t);
  if (t.kind === "boss") {
    // twin cannons, side by side; titan shells break steel
    const [dx, dy] = DIRS[t.dir];
    for (const o of [-0.5, 0.5]) w.bullets.push({ id: w.seq++, x: mx + dy * o, y: my + dx * o, dir: t.dir, speed: shellSpeed(t), owner: t.id, team: t.team, steel: true });
  } else w.bullets.push({ id: w.seq++, x: mx, y: my, dir: t.dir, speed: shellSpeed(t), owner: t.id, team: t.team, steel: t.kind === "player" && t.power >= 3 });
  t.reload = t.kind === "player" ? (maxShells(t) > 1 ? 0.12 : SPEC.player.reload) : SPEC[t.kind].reload * (t.rage ? 0.7 : 1);
  w.ev.shot.push(t.id);
  addFx(w, "fire", mx, my, t.dir);
  return true;
}
const frozenByPower = (w: World, t: Tank) => w.freeze > 0 && (w.mode === "coop" ? t.team === ENEMY_TEAM : t.team !== w.freezeTeam);

export function addFx(w: World, k: Fx["k"], x: number, y: number, c = 0): void {
  w.fx.push({ id: ++w.fxSeq, k, x, y, c });
  if (w.fx.length > 80) w.fx.splice(0, w.fx.length - 80);
}

/** Breaks the bricks (and steel, for a level-3 shell) in a strip two cells wide across the shell's path. */
function blast(w: World, b: Bullet, cx: number, cy: number): void {
  const vertical = b.dir === 0 || b.dir === 2;
  const centre = vertical ? b.x : b.y;
  const lo = Math.floor(centre - 1 + EPS), hi = Math.ceil(centre + 1 - EPS) - 1;
  let broke = false, ping = false;
  for (let k = lo; k <= hi; k++) {
    const x = vertical ? k : cx, y = vertical ? cy : k;
    if (x < 0 || y < 0 || x >= N || y >= N) continue;
    const c = w.grid[y * N + x];
    if (c === Cell.Brick || (c === Cell.Steel && b.steel)) { w.grid[y * N + x] = Cell.Empty; broke = true; if (c === Cell.Steel) ping = true; }
    else if (c === Cell.Steel) ping = true;
  }
  if (broke) { w.gridVer++; w.ev.brick++; addFx(w, ping ? "steel" : "brick", b.x, b.y, b.dir); }
  else if (ping) { w.ev.steel++; addFx(w, "steel", b.x, b.y, b.dir); }
}

const SHELL_R = 0.22;
/** Which solid cell does a shell at (x, y) touch, if any? */
function shellHitsGrid(w: World, b: Bullet): [number, number] | null {
  const x0 = Math.floor(b.x - SHELL_R), x1 = Math.floor(b.x + SHELL_R - EPS), y0 = Math.floor(b.y - SHELL_R), y1 = Math.floor(b.y + SHELL_R - EPS);
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) if (solidForShell(cellAt(w, x, y))) return [x, y];
  return null;
}
const shellInBox = (b: Bullet, x: number, y: number) => b.x > x - SHELL_R && b.x < x + 2 + SHELL_R && b.y > y - SHELL_R && b.y < y + 2 + SHELL_R;

function hitTank(w: World, b: Bullet, t: Tank): void {
  const shooter = w.tanks.find((o) => o.id === b.owner);
  if (w.mode === "coop" && t.team === b.team) {
    // a team-mate's shell stuns for a moment; enemies' shells pass harmlessly into each other
    if (t.team === 0) { t.frozen = Math.max(t.frozen, 1.4); addFx(w, "hit", b.x, b.y); }
    return;
  }
  if (t.shield > 0) { addFx(w, "spark", b.x, b.y); w.ev.steel++; return; }
  if (t.carrier) { t.carrier = false; dropPower(w); }
  t.hp--;
  if (t.kind === "boss") { w.ev.titanHit = true; if (t.hp > 0) enrage(w, t); }
  if (t.hp > 0) { w.ev.hit++; addFx(w, "hit", b.x, b.y); return; }
  kill(w, t, shooter);
}
/** Half its armour gone, the titan gets angry: faster, quicker to reload, a barrage, and it calls two raiders. */
function enrage(w: World, t: Tank): void {
  if (t.rage || t.hp > t.maxHp / 2) return;
  t.rage = true; t.sp = 0.6;
  w.ev.rage = true;
  addFx(w, "rage", t.x + 1, t.y + 1);
  w.queue.unshift("fast", "fast");
}
function kill(w: World, t: Tank, by: Tank | undefined, points = true): void {
  t.alive = false; t.path = [];
  w.ev.boom++; w.ev.died.push(t.id);
  addFx(w, t.kind === "player" ? "big" : t.kind === "boss" ? "titan" : "boom", t.x + 1, t.y + 1, t.seat >= 0 ? t.seat : 9);
  if (t.kind === "boss") w.ev.titanDown = true;
  if (by && by.id !== t.id) {
    by.kills++;
    if (by.seat >= 0 && t.kind !== "player" && points) {
      w.score[by.seat] += SPEC[t.kind].points;
      const k = KINDS.indexOf(t.kind as Kind);
      if (k >= 0) w.tally[by.seat][k]++;
      w.ev.killedBy.push(by.seat);
    }
  }
  if (t.kind === "player") {
    if (w.mode === "coop") w.lost++;
    t.power = 0;
    if (w.mode === "coop" && t.lives > 0) t.respawn = 1.4;
  }
}

function dropPower(w: World): void {
  const pool: [Power, number][] = w.mode === "coop"
    ? [["star", 26], ["shield", 17], ["fort", 15], ["freeze", 14], ["life", 14], ["blast", 14]]
    : [["star", 40], ["shield", 30], ["freeze", 15], ["life", 15]];
  const tot = pool.reduce((s, [, n]) => s + n, 0);
  let r = w.rnd() * tot, kind: Power = "star";
  for (const [k, n] of pool) { if ((r -= n) < 0) { kind = k; break; } }
  // somewhere a tank could get to: not on steel or water, not on the base, not under a tank
  for (let tries = 0; tries < 60; tries++) {
    const x = Math.floor(w.rnd() * 12) * 2, y = Math.floor(w.rnd() * 12) * 2;
    let ok = true;
    for (let dy = 0; dy < 2 && ok; dy++) for (let dx = 0; dx < 2; dx++) { const c = cellAt(w, x + dx, y + dy); if (c === Cell.Steel || c === Cell.Water) ok = false; }
    if (!ok || (w.base && boxesOverlap(x, y, BASE.x - 1, BASE.y - 1))) continue;
    if (w.tanks.some((t) => t.alive && boxesOverlap(x, y, t.x, t.y))) continue;
    w.powers = [{ kind, x, y, t: 18 }];
    w.ev.drop++;
    return;
  }
}

function applyPower(w: World, t: Tank, p: PowerUp): void {
  w.ev.pick++;
  addFx(w, "pick", p.x + 1, p.y + 1, POWERS.indexOf(p.kind));
  if (t.seat >= 0) w.score[t.seat] += 500;
  switch (p.kind) {
    case "star": t.power = Math.min(3, t.power + 1); break;
    case "shield": t.shield = Math.max(t.shield, 10); break;
    case "fort": setFort(w, 18); w.ev.fort = true; break;
    case "freeze": w.freeze = w.mode === "coop" ? 9 : 3.5; w.freezeTeam = t.team; w.ev.freeze = true; break;
    case "life":
      if (w.mode === "coop") { t.lives++; w.ev.life = true; } else t.hp = Math.min(3, t.hp + 1);
      break;
    case "blast":
      for (const o of w.tanks) {
        if (!o.alive || o.team !== ENEMY_TEAM || o.spawn > 0) continue;
        // a titan shrugs off a blast: it only loses a quarter of its armour
        if (o.kind === "boss") { o.hp = Math.max(1, o.hp - Math.ceil(o.maxHp / 4)); w.ev.titanHit = true; enrage(w, o); addFx(w, "hit", o.x + 1, o.y + 1); }
        else kill(w, o, undefined, false);
      }
      break;
  }
}
/** Steel (or, when it runs out, fresh brick) around the base. */
export function setFort(w: World, seconds: number): void {
  w.fort = seconds;
  wall(w, Cell.Steel);
}
function wall(w: World, c: number): void {
  for (const [x, y] of RING) {
    if (w.tanks.some((t) => t.alive && t.x < x + 1 && t.x + 2 > x && t.y < y + 1 && t.y + 2 > y)) continue;
    w.grid[y * N + x] = c;
  }
  w.gridVer++;
}

// ---------- the main step ----------
export function step(w: World, dt: number): void {
  w.ev = blankEv();
  w.time += dt;
  if (w.phase === PHASE.Intro) { w.phaseT -= dt; if (w.phaseT <= 0) { w.phase = PHASE.Play; w.phaseT = 0; } }
  else if (w.phase === PHASE.Clear || w.phase === PHASE.Round) { w.phaseT -= dt; }
  if (w.phase === PHASE.Over || w.phase === PHASE.Match || w.phase === PHASE.Round) { if (w.phase !== PHASE.Round) w.phaseT += dt; tickFxOnly(w); return; }
  const playing = w.phase === PHASE.Play || w.phase === PHASE.Clear;

  // timers
  if (w.fort > 0) { w.fort -= dt; if (w.fort <= 0) { w.fort = 0; wall(w, Cell.Brick); } }
  if (w.freeze > 0) w.freeze = Math.max(0, w.freeze - dt);
  for (const p of w.powers) p.t -= dt;
  w.powers = w.powers.filter((p) => p.t > 0);

  for (const t of w.tanks) {
    if (!t.alive) {
      if (t.respawn > 0 && w.mode === "coop") {
        t.respawn -= dt;
        if (t.respawn <= 0 && t.lives > 0) respawn(t);
      }
      continue;
    }
    t.reload = Math.max(0, t.reload - dt);
    t.shield = Math.max(0, t.shield - dt);
    t.frozen = Math.max(0, t.frozen - dt);
    if (t.spawn > 0) { t.spawn -= dt; if (t.spawn <= 0) t.spawn = 0; }
  }
  if (!playing) return;

  if (w.mode === "coop" && w.phase === PHASE.Play) spawnEnemies(w, dt);

  // movement
  for (const t of w.tanks) {
    t.moving = false;
    if (!active(t) || t.frozen > 0 || frozenByPower(w, t)) continue;
    if (w.phase !== PHASE.Play && t.team === ENEMY_TEAM) continue;
    let d = t.want;
    if (d < 0 && t.slide > 0 && t.human) d = t.dir;
    if (d < 0) continue;
    if (d !== t.dir) turn(w, t, d);
    const lim = Math.min(t.lim, d === t.want ? Infinity : t.slide);
    const speed = speedOf(t) * (t.want < 0 ? 0.7 : 1);
    const go = Math.min(speed * dt, lim);
    const m = go > 0 ? advance(w, t, go) : 0;
    if (t.want < 0) t.slide = Math.max(0, t.slide - Math.max(m, speed * dt * 0.5));
    else if (t.human && onIce(w, t)) t.slide = 1.6;
    else t.slide = 0;
    if (m > 0) { t.moving = true; t.odo += m; }
  }
  // firing
  for (const t of w.tanks) if (t.fire && (w.phase === PHASE.Play || t.team !== ENEMY_TEAM)) fire(w, t);
  // an enraged titan fires all four ways now and then
  for (const t of w.tanks) {
    if (t.kind !== "boss" || !t.rage || !active(t) || t.frozen > 0 || frozenByPower(w, t) || w.phase !== PHASE.Play) continue;
    t.sp -= dt;
    if (t.sp > 0) continue;
    t.sp = BARRAGE * (w.level === "hard" ? 0.75 : w.level === "easy" ? 1.3 : 1);
    const dir = t.dir;
    for (let d = 0; d < 4; d++) {
      t.dir = d;
      const [mx, my] = muzzle(t);
      w.bullets.push({ id: w.seq++, x: mx, y: my, dir: d, speed: shellSpeed(t) * 0.85, owner: t.id, team: t.team, steel: false });
      addFx(w, "fire", mx, my, d);
    }
    t.dir = dir;
    w.ev.shot.push(t.id);
  }

  moveShells(w, dt);

  // pick-ups: players only
  for (const p of [...w.powers]) {
    const t = w.tanks.find((o) => active(o) && o.kind === "player" && boxesOverlap(o.x, o.y, p.x, p.y));
    if (t) { w.powers.splice(w.powers.indexOf(p), 1); applyPower(w, t, p); }
  }

  checkEnd(w);
}

function tickFxOnly(w: World): void { w.bullets = []; }

function respawn(t: Tank): void {
  const [tx, ty] = PLAYER_SPAWNS[t.seat];
  t.x = tx * 2; t.y = ty * 2; t.dir = 0; t.alive = true; t.lives--; t.hp = 1; t.shield = 3; t.spawn = 0.5; t.frozen = 0; t.reload = 0; t.path = []; t.slide = 0;
}

function spawnEnemies(w: World, dt: number): void {
  if (!w.queue.length) return;
  const onField = w.tanks.filter((t) => t.alive && t.team === ENEMY_TEAM).length;
  w.spawnT -= dt;
  if (w.spawnT > 0 || onField >= w.maxField) return;
  for (let k = 0; k < ENEMY_SPAWNS.length; k++) {
    const [tx, ty] = ENEMY_SPAWNS[(w.spawned + k) % ENEMY_SPAWNS.length];
    const x = tx * 2, y = ty * 2;
    if (w.tanks.some((t) => t.alive && boxesOverlap(x, y, t.x, t.y))) continue;
    const kind = w.queue.shift()!;
    // enemy ids: 10 + 32 per stage + spawn number, so the console can call it "#n" and ids never repeat
    const t = newTank(w, kind, -1, ENEMY_TEAM, x, y, 2, false, 10 + (w.stage % 1000) * 32 + w.spawned);
    w.spawned++;
    t.carrier = kind !== "boss" && (w.spawned === 4 || w.spawned === 11 || w.spawned === 18);
    if (kind === "boss") {
      // armour grows with the number of players and the level
      const players = w.tanks.filter((o) => o.seat >= 0).length;
      t.hp = t.maxHp = SPEC.boss.hp + 4 * Math.max(0, players - 1) + (w.level === "hard" ? 4 : w.level === "easy" ? -4 : 0);
      t.spawn = 1.6;
      w.ev.titanIn = true;
    }
    w.tanks.push(t);
    w.spawnT = w.spawnAt;
    return;
  }
  w.spawnT = 0.3;
}

/** Shells move in small sub-steps, so a fast shell never skips a thin wall, a tank or another shell. */
function moveShells(w: World, dt: number): void {
  const maxV = w.bullets.reduce((m, b) => Math.max(m, b.speed), 0);
  const n = Math.max(1, Math.ceil((maxV * dt) / 0.3));
  const h = dt / n;
  for (let s = 0; s < n; s++) {
    for (const b of w.bullets) {
      if (b.dead) continue;
      b.x += DIRS[b.dir][0] * b.speed * h;
      b.y += DIRS[b.dir][1] * b.speed * h;
      if (b.x < 0 || b.y < 0 || b.x > N || b.y > N) { b.dead = true; w.ev.steel++; addFx(w, "spark", Math.max(0, Math.min(N, b.x)), Math.max(0, Math.min(N, b.y)), b.dir); continue; }
      const cell = shellHitsGrid(w, b);
      if (cell) { b.dead = true; blast(w, b, cell[0], cell[1]); continue; }
      if (w.base?.alive && shellInBox(b, BASE.x, BASE.y)) {
        b.dead = true; w.base.alive = false; w.ev.baseLost = true; w.ev.boom++;
        addFx(w, "base", BASE.x + 1, BASE.y + 1);
        continue;
      }
      for (const t of w.tanks) {
        if (!active(t) || t.id === b.owner || !shellInBox(b, t.x, t.y)) continue;
        b.dead = true;
        hitTank(w, b, t);
        break;
      }
    }
    // shells of different sides that meet cancel each other out
    for (let i = 0; i < w.bullets.length; i++) {
      const a = w.bullets[i];
      if (a.dead) continue;
      for (let j = i + 1; j < w.bullets.length; j++) {
        const c = w.bullets[j];
        if (c.dead || c.team === a.team) continue;
        if (Math.abs(a.x - c.x) < 0.55 && Math.abs(a.y - c.y) < 0.55) { a.dead = c.dead = true; addFx(w, "spark", (a.x + c.x) / 2, (a.y + c.y) / 2); w.ev.steel++; break; }
      }
    }
  }
  w.bullets = w.bullets.filter((b) => !b.dead);
}

function checkEnd(w: World): void {
  if (w.mode === "coop") {
    const players = w.tanks.filter((t) => t.kind === "player");
    if (w.base && !w.base.alive) { w.phase = PHASE.Over; w.phaseT = 0; return; }
    if (players.length && players.every((t) => !t.alive && t.lives <= 0)) { w.phase = PHASE.Over; w.phaseT = 0; return; }
    if (w.phase === PHASE.Play && !w.queue.length && !w.tanks.some((t) => t.alive && t.team === ENEMY_TEAM)) { w.phase = PHASE.Clear; w.phaseT = CLEAR; }
    return;
  }
  // versus
  if (w.phase !== PHASE.Play) return;
  const alive = w.tanks.filter((t) => t.alive);
  const timeUp = w.time >= ROUND_TIME;
  if (alive.length <= 1 || timeUp) {
    let win = alive.length === 1 ? alive[0].seat : -1;
    if (timeUp && alive.length > 1) {
      const best = Math.max(...alive.map((t) => t.kills));
      const top = alive.filter((t) => t.kills === best);
      win = top.length === 1 ? top[0].seat : -1;
    }
    w.roundWinner = win;
    if (win >= 0) w.wins[win]++;
    if (win >= 0 && w.wins[win] >= WINS_TO_TAKE) { w.matchWinner = win; w.phase = PHASE.Match; w.phaseT = 0; }
    else { w.phase = PHASE.Round; w.phaseT = ROUND_END; }
  }
}

/** Co-op: the next stage, keeping lives, shot level and score. Versus: the next round. */
export function nextStage(w: World): void {
  if (w.mode === "coop") w.stage++;
  else w.round++;
  w.time = 0;
  setupStage(w);
}

/** Co-op: someone joins a running game; they roll in at their seat's spawn. */
export function addPlayer(w: World, seat: number, human: boolean): Tank {
  const t = newTank(w, "player", seat, w.mode === "coop" ? 0 : seat, 0, 0, 0, human);
  const [tx, ty] = (w.mode === "versus" ? VERSUS_SPAWNS : PLAYER_SPAWNS)[seat];
  t.x = tx * 2; t.y = ty * 2;
  if (w.mode === "versus") t.alive = false;
  w.tanks.push(t);
  return t;
}

/** Enemies still to come plus those on the field (co-op). */
export const enemiesLeft = (w: World) => w.queue.length + w.tanks.filter((t) => t.alive && t.team === ENEMY_TEAM).length;
