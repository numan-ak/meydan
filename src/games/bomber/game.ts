// A Bomberman-style arena for four players (humans or AI bots).
// Bots read a "danger map" (which cells will burn, from when until when) and search through space and time
// to escape, collect power-ups and corner opponents. After SHRINK_AT seconds the arena closes in.

export const GW = 15, GH = 13;
export const T = { Empty: 0, Wall: 1, Box: 2 } as const;
export type Power = "bomb" | "range" | "speed" | "kick";
export type Level = "easy" | "normal" | "hard";
export interface Agent {
  id: number; x: number; y: number; tx: number; ty: number; alive: boolean; bombs: number; range: number; speed: number;
  human: boolean; intent: string; path: number[]; color: string; name: string; dieAt?: number;
  /** can kick bombs (a power-up; only players use it, bots walk around bombs) */
  kick: boolean;
  /** who set off the flame that got this agent: an agent id, or -1 for the closing arena */
  killer?: number; kills: number; level: Level;
  /** bots: seconds until they think again (slower reactions on easier levels) */
  wait: number;
}
export interface Bomb {
  x: number; y: number; t: number; range: number; owner: number;
  /** a kicked bomb slides in this direction (0-3) until something stops it; sT is time since its last cell */
  slide?: number; sT?: number;
}
/** cells per second for a kicked bomb */
export const SLIDE = 9;
export interface Flame { cell: number; t: number; owner?: number }
export interface World {
  grid: Uint8Array; power: Map<number, Power>; agents: Agent[]; bombs: Bomb[]; flames: Flame[]; time: number;
  /** seconds until each cell starts burning (Infinity if safe) */
  danger: Float32Array;
  /** seconds until it stops burning (Infinity for cells the closing arena will fill) */
  dangerEnd: Float32Array;
  /** how many cells of the closing spiral are done, and when the next one falls */
  shrunk: number; nextFall: number;
  /** bumps whenever the grid changes (for network snapshots) */
  gridVer: number;
}

export const idx = (x: number, y: number) => y * GW + x;
export const DIRS = [[0, -1], [1, 0], [0, 1], [-1, 0]];
export const FUSE = 2.3, FLAME = 0.55, SHRINK_AT = 75, FALL_EVERY = 0.4;
export const COLORS = ["#22e4ff", "#ff3fd8", "#7dff6a", "#ff8a3d"];
const SPAWNS = [[1, 1], [GW - 2, GH - 2], [GW - 2, 1], [1, GH - 2]];

/** Inner cells from the outer ring inwards: the order in which the arena closes. */
export const SPIRAL: number[] = (() => {
  const out: number[] = [];
  let x0 = 1, y0 = 1, x1 = GW - 2, y1 = GH - 2;
  while (x0 <= x1 && y0 <= y1) {
    for (let x = x0; x <= x1; x++) out.push(idx(x, y0));
    for (let y = y0 + 1; y <= y1; y++) out.push(idx(x1, y));
    if (y1 > y0) for (let x = x1 - 1; x >= x0; x--) out.push(idx(x, y1));
    if (x1 > x0) for (let y = y1 - 1; y > y0; y--) out.push(idx(x0, y));
    x0++; y0++; x1--; y1--;
  }
  return out;
})();

/** `humans`: how many of the first seats are human, or one flag per seat. */
export function create(humans: number | boolean[], rand = Math.random, level: Level = "normal"): World {
  const grid = new Uint8Array(GW * GH);
  const keep = new Set<number>();
  for (const [sx, sy] of SPAWNS) for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [-1, 0], [0, -1]]) keep.add(idx(sx + dx, sy + dy));
  for (let y = 0; y < GH; y++) for (let x = 0; x < GW; x++) {
    if (x === 0 || y === 0 || x === GW - 1 || y === GH - 1 || (x % 2 === 0 && y % 2 === 0)) grid[idx(x, y)] = T.Wall;
    else if (!keep.has(idx(x, y)) && rand() < 0.62) grid[idx(x, y)] = T.Box;
  }
  const power = new Map<number, Power>();
  // Extra bombs and range are the power-ups that matter; speed is rarer so the arena stays readable.
  for (let i = 0; i < grid.length; i++) if (grid[i] === T.Box && rand() < 0.3) { const r = rand(); power.set(i, r < 0.36 ? "bomb" : r < 0.72 ? "range" : r < 0.88 ? "speed" : "kick"); }
  const human = (i: number) => (typeof humans === "number" ? i < humans : !!humans[i]);
  let bot = 0;
  const agents: Agent[] = SPAWNS.map(([x, y], i) => ({
    id: i, x, y, tx: x, ty: y, alive: true, bombs: 1, range: 2, speed: 4, kick: false, human: human(i), intent: "", path: [], color: COLORS[i],
    name: human(i) ? "P" + (i + 1) : "Bot " + "ABCD"[bot++], kills: 0, level, wait: 0,
  }));
  const w: World = { grid, power, agents, bombs: [], flames: [], time: 0, danger: new Float32Array(GW * GH), dangerEnd: new Float32Array(GW * GH), shrunk: 0, nextFall: SHRINK_AT, gridVer: 0 };
  refreshDanger(w);
  return w;
}

function blastCells(w: World, b: Bomb): number[] {
  const cells = [idx(b.x, b.y)];
  for (const [dx, dy] of DIRS) for (let r = 1; r <= b.range; r++) {
    const c = idx(b.x + dx * r, b.y + dy * r);
    if (w.grid[c] === T.Wall) break;
    cells.push(c);
    if (w.grid[c] === T.Box) break;
  }
  return cells;
}

/** When each cell starts and stops burning, including chain reactions, flames and the closing arena. */
export function hazards(w: World, extra?: Bomb): { start: Float32Array; end: Float32Array } {
  const bombs = extra ? [...w.bombs, extra] : w.bombs;
  const timers = bombs.map((b) => b.t);
  const blasts = bombs.map((b) => blastCells(w, b));
  // Chain reactions: a bomb inside another blast goes off at the earlier time.
  for (let changed = true; changed;) {
    changed = false;
    bombs.forEach((b, i) => blasts.forEach((cells, j) => {
      if (i !== j && timers[j] < timers[i] && cells.includes(idx(b.x, b.y))) { timers[i] = timers[j]; changed = true; }
    }));
  }
  const start = new Float32Array(GW * GH).fill(Infinity), end = new Float32Array(GW * GH).fill(-Infinity);
  const mark = (c: number, s: number, e: number) => { start[c] = Math.min(start[c], s); end[c] = Math.max(end[c], e); };
  blasts.forEach((cells, i) => { for (const c of cells) mark(c, Math.max(0, timers[i]), Math.max(0, timers[i]) + FLAME); });
  for (const f of w.flames) mark(f.cell, 0, f.t);
  // The next few cells of the closing spiral: deadly from when they fall, for good.
  if (w.time + 3 >= SHRINK_AT) {
    let t = Math.max(w.nextFall, SHRINK_AT);
    for (let k = w.shrunk; k < SPIRAL.length && t - w.time < 3; k++) {
      const c = SPIRAL[k];
      if (w.grid[c] === T.Wall) continue;
      mark(c, Math.max(0, t - w.time), Infinity);
      t += FALL_EVERY;
    }
  }
  return { start, end };
}
/** Seconds until each cell burns (Infinity if safe). */
export const dangerMap = (w: World, extra?: Bomb): Float32Array => hazards(w, extra).start;
export function refreshDanger(w: World): void { const z = hazards(w); w.danger = z.start; w.dangerEnd = z.end; }

const hasBomb = (w: World, c: number) => w.bombs.some((b) => idx(b.x, b.y) === c);
const walkable = (w: World, c: number) => w.grid[c] === T.Empty && !hasBomb(w, c);
/** Is cell c burning at any moment in [t0, t1], widened by margin m? */
const burns = (z: { start: Float32Array; end: Float32Array }, c: number, t0: number, t1: number, m: number) => z.start[c] !== Infinity && z.start[c] < t1 + m && z.end[c] > t0 - m;

/**
 * Search through space and time for a way to a cell that will never burn. A bot may also stand still for a
 * moment, letting a flame die out before it walks through. Returns the path (cells, with repeats for waits)
 * or null when there is no way out.
 */
export function escape(w: World, a: Agent, z: { start: Float32Array; end: Float32Array }, m: number): number[] | null {
  const tile = 1 / a.speed, K = Math.ceil(5 / tile), N = GW * GH;
  const start = idx(a.tx, a.ty);
  if (z.start[start] === Infinity) return [];
  const prev = new Int32Array(N * (K + 1)).fill(-2);
  prev[start] = -1;
  let layer = [start];
  for (let k = 0; k < K && layer.length; k++) {
    const next: number[] = [];
    const t0 = k * tile;
    for (const c of layer) {
      for (let d = 0; d <= 4; d++) {
        const n = d === 4 ? c : c + DIRS[d][0] + DIRS[d][1] * GW;
        if (d < 4 && !walkable(w, n)) continue;
        const id = (k + 1) * N + n;
        if (prev[id] !== -2) continue;
        // Leaving c takes half a tile; waiting keeps us in c for the whole step.
        if (d < 4 ? burns(z, c, t0, t0 + tile / 2, m) || burns(z, n, t0 + tile / 2, t0 + tile, m) : burns(z, c, t0, t0 + tile, m)) continue;
        prev[id] = k * N + c;
        if (d < 4 && z.start[n] === Infinity) {
          const path: number[] = [];
          for (let s = id; s >= N; s = prev[s]) path.unshift(s % N);
          return path;
        }
        next.push(n);
      }
    }
    layer = next;
  }
  return null;
}

/** Breadth-first search from the agent over cells that are safe when it would pass them. */
function bfs(w: World, a: Agent, z: { start: Float32Array; end: Float32Array }, m: number) {
  const start = idx(a.tx, a.ty);
  const dist = new Int32Array(GW * GH).fill(-1), prev = new Int32Array(GW * GH).fill(-1);
  dist[start] = 0;
  const q = [start];
  const tile = 1 / a.speed;
  for (let qi = 0; qi < q.length; qi++) {
    const c = q[qi];
    for (const [dx, dy] of DIRS) {
      const n = c + dx + dy * GW;
      if (dist[n] >= 0 || !walkable(w, n)) continue;
      const arrive = (dist[c] + 1) * tile;
      if (burns(z, n, arrive - tile / 2, arrive + tile / 2, m)) continue;
      dist[n] = dist[c] + 1;
      prev[n] = c;
      q.push(n);
    }
  }
  return { dist, prev };
}
const pathTo = (prev: Int32Array, goal: number): number[] => { const p: number[] = []; for (let c = goal; prev[c] >= 0; c = prev[c]) p.unshift(c); return p; };

/**
 * Is there still a way out after dropping `bomb`? Careful bots also assume that each enemy close by answers
 * with a bomb of its own where it stands (the usual way to get sandwiched in a corridor).
 */
export function canEscape(w: World, a: Agent, bomb: Bomb, m = 0.15, careful = false): boolean {
  if (escape(w, a, hazards(w, bomb), m) === null) return false;
  if (!careful) return true;
  for (const e of w.agents) {
    if (!e.alive || e.id === a.id || Math.abs(e.tx - a.tx) + Math.abs(e.ty - a.ty) > 4) continue;
    if (w.bombs.filter((b) => b.owner === e.id).length >= e.bombs || hasBomb(w, idx(e.tx, e.ty))) continue;
    const saved = w.bombs;
    w.bombs = [...saved, bomb];
    const z = hazards(w, { x: e.tx, y: e.ty, t: FUSE, range: e.range, owner: e.id });
    const ok = escape(w, a, z, m) !== null;
    w.bombs = saved;
    if (!ok) return false;
  }
  return true;
}
/** Order in which the closing arena reaches each cell (higher = later, the centre is last). */
const FALL_RANK = (() => { const r = new Float32Array(GW * GH); SPIRAL.forEach((c, i) => (r[c] = i / SPIRAL.length)); return r; })();

const AGGRO: Record<Level, number> = { easy: 0.4, normal: 1, hard: 1.6 };
const DELAY: Record<Level, number> = { easy: 0.32, normal: 0.1, hard: 0 };

/** Chooses the next step for a bot standing on a tile centre. Returns a direction index or -1 to wait. */
export function botThink(w: World, a: Agent, rand = Math.random): { dir: number; bomb: boolean } {
  const here = idx(a.tx, a.ty);
  const z = { start: w.danger, end: w.dangerEnd };
  const dirTo = (path: number[]) => { if (!path.length) return -1; const n = path[0]; return DIRS.findIndex(([dx, dy]) => here + dx + dy * GW === n); };
  // 1. In danger: plan through space and time to a cell that will not burn.
  if (z.start[here] !== Infinity) {
    a.intent = "flee";
    const p = escape(w, a, z, 0.12) ?? escape(w, a, z, 0);
    if (p) { a.path = p; return { dir: dirTo(p), bomb: false }; }
    // No clean way out: step to the neighbour that burns last.
    let best = -1, bt = z.start[here];
    for (const [dx, dy] of DIRS) { const n = here + dx + dy * GW; if (walkable(w, n) && z.start[n] > bt) { bt = z.start[n]; best = n; } }
    a.path = best >= 0 ? [best] : [];
    return { dir: dirTo(a.path), bomb: false };
  }
  const { dist, prev } = bfs(w, a, z, 0.2);
  const enemies = w.agents.filter((o) => o.alive && o.id !== a.id);
  const cellsOf = (e: Agent) => [idx(e.tx, e.ty), idx(Math.round(e.x), Math.round(e.y))];
  const placed = w.bombs.filter((b) => b.owner === a.id).length;
  const aggro = AGGRO[a.level];
  // 2. Drop a bomb if it would hit a box or an enemy and there is a way out.
  if (placed < a.bombs && !hasBomb(w, here)) {
    const bomb: Bomb = { x: a.tx, y: a.ty, t: FUSE, range: a.range, owner: a.id };
    let boxes = 0, hitsEnemy = false;
    for (const c of blastCells(w, bomb)) {
      if (enemies.some((e) => cellsOf(e).includes(c))) hitsEnemy = true;
      if (w.grid[c] === T.Box) boxes++;
    }
    // Trap: a bomb here leaves a nearby enemy with no way out (normal and hard bots look for this).
    if (a.level !== "easy") {
      const z2 = hazards(w, bomb);
      if (enemies.some((e) => Math.abs(e.tx - a.tx) + Math.abs(e.ty - a.ty) <= 4 && e.x === e.tx && e.y === e.ty && z2.start[idx(e.tx, e.ty)] !== Infinity && escape(w, e, z2, a.level === "hard" ? 0 : 0.15) === null)) hitsEnemy = true;
    }
    if (a.level === "easy" && hitsEnemy && rand() < 0.5) hitsEnemy = false;
    if ((boxes || hitsEnemy) && canEscape(w, a, bomb, 0.15, a.level !== "easy")) { a.intent = hitsEnemy ? "attack" : "bomb"; a.path = []; return { dir: -1, bomb: true }; }
  }
  // 3. Otherwise walk to the most useful reachable cell. The fewer boxes are left, the more bots hunt each other.
  let boxesLeft = 0;
  for (let c = 0; c < w.grid.length; c++) if (w.grid[c] === T.Box) boxesLeft++;
  const hunt = aggro * (boxesLeft < 12 ? 2 : 0.6);
  let goal = -1, goalScore = -Infinity;
  for (let c = 0; c < dist.length; c++) {
    if (dist[c] < 0 || z.start[c] !== Infinity) continue;
    let score = -dist[c] * 0.9;
    if (w.power.has(c) && w.grid[c] === T.Empty) score += 14;
    let boxes = 0;
    for (const [dx, dy] of DIRS) if (w.grid[c + dx + dy * GW] === T.Box) boxes++;
    score += boxes * 3.5;
    if (enemies.length) {
      const near = Math.min(...enemies.map((e) => Math.abs(e.tx - (c % GW)) + Math.abs(e.ty - Math.floor(c / GW))));
      score += Math.max(0, 9 - near) * hunt;
      if (near === 0) score -= 4; // stand beside an enemy, not on it
    }
    // Keep away from the closing edge once the arena starts to shrink.
    if (w.time > SHRINK_AT - 8) score += FALL_RANK[c] * 30;
    if (a.level === "easy") score += rand() * 6;
    if (score > goalScore) { goalScore = score; goal = c; }
  }
  if (goal >= 0 && goal !== here) {
    a.path = pathTo(prev, goal);
    a.intent = w.power.has(goal) ? "power" : enemies.some((e) => Math.abs(e.tx - (goal % GW)) + Math.abs(e.ty - Math.floor(goal / GW)) <= 2) ? "hunt" : "dig";
    return { dir: dirTo(a.path), bomb: false };
  }
  a.intent = "wait";
  a.path = [];
  return { dir: -1, bomb: false };
}

/** Lets every bot standing on a tile centre decide and act. `isBot(a)` picks who the AI plays. */
export function runBots(w: World, dt: number, isBot: (a: Agent) => boolean = (a) => !a.human, rand = Math.random): number {
  let dropped = 0;
  for (const a of w.agents) {
    if (!a.alive || !isBot(a) || a.x !== a.tx || a.y !== a.ty) continue;
    if (a.wait > 0) { a.wait -= dt; continue; }
    const r = botThink(w, a, rand);
    if (r.bomb && placeBomb(w, a)) dropped++;
    tryMove(w, a, r.dir);
    a.wait = DELAY[a.level];
  }
  return dropped;
}

export function placeBomb(w: World, a: Agent, at?: number): boolean {
  if (!a.alive || w.bombs.filter((b) => b.owner === a.id).length >= a.bombs) return false;
  // The bomb goes on the cell the agent is mostly in (a human may press mid-step). An online guest says which
  // cell it saw itself on; the host accepts it if it is that cell or a neighbour (the host's copy lags a little).
  let x = Math.round(a.x), y = Math.round(a.y);
  if (at !== undefined && at >= 0 && at < GW * GH) {
    const ax = at % GW, ay = Math.floor(at / GW);
    if (Math.abs(ax - x) + Math.abs(ay - y) <= 1 && w.grid[at] === T.Empty) { x = ax; y = ay; }
  }
  if (hasBomb(w, idx(x, y)) || w.grid[idx(x, y)] !== T.Empty) return false;
  w.bombs.push({ x, y, t: FUSE, range: a.range, owner: a.id });
  refreshDanger(w); // everyone deciding later in the same frame sees the new bomb
  return true;
}

/** A sliding bomb stops before walls, boxes, other bombs and agents. */
function canSlideTo(w: World, c: number): boolean {
  if (w.grid[c] !== T.Empty || hasBomb(w, c)) return false;
  return !w.agents.some((a) => a.alive && (idx(Math.round(a.x), Math.round(a.y)) === c || idx(a.tx, a.ty) === c));
}

/** The direction an agent is moving in (0-3), or -1 when it stands on a tile centre. */
export function movingDir(a: Agent): number {
  if (a.tx > a.x) return 1;
  if (a.tx < a.x) return 3;
  if (a.ty > a.y) return 2;
  if (a.ty < a.y) return 0;
  return -1;
}

/**
 * Steers an agent. On a tile centre it starts a step in `dir`. While moving it can turn back at once, and a
 * turn pressed just after passing a crossing (within TURN_GRACE of the tile it left) goes back to that tile
 * so the turn still happens: a late press is forgiven instead of being swallowed.
 */
export const TURN_GRACE = 0.34;
export function tryMove(w: World, a: Agent, dir: number): void {
  if (dir < 0 || !a.alive) return;
  const m = movingDir(a);
  if (m < 0) {
    const nx = a.tx + DIRS[dir][0], ny = a.ty + DIRS[dir][1], c = idx(nx, ny);
    if (walkable(w, c)) { a.tx = nx; a.ty = ny; return; }
    // Walking into a bomb with the kick power-up sends it sliding.
    const b = a.kick ? w.bombs.find((o) => idx(o.x, o.y) === c && (o.slide ?? -1) < 0) : undefined;
    if (b && canSlideTo(w, idx(nx + DIRS[dir][0], ny + DIRS[dir][1]))) { b.slide = dir; b.sT = 0; }
    return;
  }
  if (dir === m) return;
  const fx = a.tx - DIRS[m][0], fy = a.ty - DIRS[m][1]; // the tile it came from
  const back = () => { if (w.grid[idx(fx, fy)] !== T.Wall) { a.tx = fx; a.ty = fy; } }; // it still overlaps that tile, so a bomb there doesn't block
  if (dir === (m + 2) % 4) { back(); return; }
  const gone = Math.abs(a.x - fx) + Math.abs(a.y - fy);
  if (gone <= TURN_GRACE && walkable(w, idx(fx + DIRS[dir][0], fy + DIRS[dir][1]))) back();
}

/**
 * Moves agents toward their target tile (also used by guests between snapshots). `steer` gives the direction
 * a human wants when it reaches a tile centre, so the rest of this frame's distance carries on into the next
 * tile instead of stopping for a frame at every centre.
 */
export function moveAgents(w: World, dt: number, steer?: (a: Agent) => number): void {
  for (const a of w.agents) {
    if (!a.alive) continue;
    let s = a.speed * dt;
    for (let k = 0; k < 2 && s > 1e-6; k++) {
      const d = Math.abs(a.tx - a.x) + Math.abs(a.ty - a.y);
      const go = Math.min(s, d);
      a.x += Math.sign(a.tx - a.x) * Math.min(go, Math.abs(a.tx - a.x));
      a.y += Math.sign(a.ty - a.y) * Math.min(go, Math.abs(a.ty - a.y));
      s -= go;
      if (Math.abs(a.x - a.tx) < 1e-3) a.x = a.tx;
      if (Math.abs(a.y - a.ty) < 1e-3) a.y = a.ty;
      if (a.x !== a.tx || a.y !== a.ty || !steer) break;
      const want = steer(a);
      if (want < 0) break;
      tryMove(w, a, want);
      if (a.x === a.tx && a.y === a.ty) break;
    }
  }
}

export interface StepEvents { exploded: number; died: Agent[]; picked: boolean; fell: number }

/** Advances the world; returns events for sound and effects. */
export function step(w: World, dt: number, steer?: (a: Agent) => number): StepEvents {
  w.time += dt;
  let exploded = 0, picked = false, fell = 0;
  const died: Agent[] = [];
  const kill = (a: Agent, by: number) => {
    if (!a.alive) return;
    a.alive = false; a.dieAt = w.time; a.killer = by; died.push(a);
    if (by >= 0 && by !== a.id) w.agents[by].kills++;
  };
  moveAgents(w, dt, steer);
  for (const a of w.agents) {
    if (!a.alive) continue;
    const c = idx(Math.round(a.x), Math.round(a.y));
    const pw = w.power.get(c);
    if (pw && w.grid[c] === T.Empty) {
      w.power.delete(c);
      picked = true;
      if (pw === "bomb") a.bombs = Math.min(5, a.bombs + 1);
      if (pw === "range") a.range = Math.min(6, a.range + 1);
      if (pw === "speed") a.speed = Math.min(6.4, a.speed + 0.6);
      if (pw === "kick") a.kick = true;
    }
  }
  for (const b of w.bombs) {
    b.t -= dt;
    if (b.slide === undefined || b.slide < 0) continue;
    b.sT = (b.sT ?? 0) + dt;
    while (b.slide >= 0 && b.sT >= 1 / SLIDE) {
      b.sT -= 1 / SLIDE;
      const nx = b.x + DIRS[b.slide][0], ny = b.y + DIRS[b.slide][1];
      if (canSlideTo(w, idx(nx, ny))) { b.x = nx; b.y = ny; } else { b.slide = -1; b.sT = 0; }
    }
  }
  w.flames = w.flames.filter((f) => (f.t -= dt) > 0);
  // Explode due bombs (and chains).
  for (let again = true; again;) {
    again = false;
    for (const b of [...w.bombs]) {
      if (b.t > 0) continue;
      w.bombs.splice(w.bombs.indexOf(b), 1);
      exploded++;
      const burn = (c: number) => {
        w.flames.push({ cell: c, t: FLAME, owner: b.owner });
        const other = w.bombs.find((o) => idx(o.x, o.y) === c);
        if (other) { other.t = 0; again = true; }
      };
      burn(idx(b.x, b.y));
      for (const [dx, dy] of DIRS) for (let r = 1; r <= b.range; r++) {
        const c = idx(b.x + dx * r, b.y + dy * r);
        if (w.grid[c] === T.Wall) break;
        if (w.grid[c] === T.Box) { w.grid[c] = T.Empty; w.gridVer++; burn(c); break; }
        if (w.power.has(c) && w.grid[c] === T.Empty) w.power.delete(c);
        burn(c);
      }
    }
  }
  // Sudden death: the arena closes in, one cell at a time, in a spiral.
  while (w.time >= w.nextFall && w.shrunk < SPIRAL.length) {
    const c = SPIRAL[w.shrunk++];
    if (w.grid[c] === T.Wall) continue;
    w.grid[c] = T.Wall; w.gridVer++; fell++;
    w.power.delete(c);
    w.bombs = w.bombs.filter((b) => idx(b.x, b.y) !== c);
    w.nextFall += FALL_EVERY;
    for (const a of w.agents) {
      if (!a.alive) continue;
      if (idx(Math.round(a.x), Math.round(a.y)) === c) kill(a, -1);
      else if (idx(a.tx, a.ty) === c) { a.tx = Math.round(a.x); a.ty = Math.round(a.y); }
    }
  }
  const burning = new Map(w.flames.map((f) => [f.cell, f.owner ?? -1]));
  for (const a of w.agents) {
    const k = burning.get(idx(Math.round(a.x), Math.round(a.y)));
    if (a.alive && k !== undefined) kill(a, k);
  }
  refreshDanger(w);
  return { exploded, died, picked, fell };
}
