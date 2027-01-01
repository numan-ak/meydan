// Tank AI. Every bot reads two maps over the 25 × 25 positions a tank can stand on:
//  - danger: where hostile guns point (each tank's four firing lanes, weakened behind bricks, stopped by
//    steel) and, much stronger, where shells already flying will pass in the next second;
//  - influence: who controls the ground (friendly tanks push it up, hostile tanks down, fading with
//    walking distance).
// A role picks the goal: "base" (a spot with a line of fire on the base), "hunt" (a spot in line with the
// nearest hostile tank), "flank" (the same, but never in front of its gun and through ground the enemy
// doesn't hold) or "guard" (ally bots: stay between the base and the closest threat). Dijkstra finds the
// cheapest way there; bricks cost extra (they must be shot through), danger costs as much as the level is
// careful. Before shooting a bot checks what its shell would hit first: never a team-mate, never steel.
// Pure: no DOM.
import { BASE } from "./maps";
import { Cell, DIRS, ENEMY_TEAM, N, boxFree, canFire, canStand, cellAt, shellSpeed, type Level, type Tank, type World } from "./engine";

export const P = N - 1;
export const pidx = (x: number, y: number) => y * P + x;

export interface Skill { react: number; aim: number; shoot: number; danger: number; dodge: number; lead: number; potshot: number; range: number; base: number; roles: [number, number, number, number] }
/** reaction time, delay before a shot, chance to take it, danger weight, dodge chance, lead shots, random shots/s, how far it looks for a shot, how close it must be to shoot at the base, role weights base/hunt/flank/wander */
export const SKILL: Record<Level, Skill> = {
  easy: { react: 0.65, aim: 0.7, shoot: 0.4, danger: 0.6, dodge: 0.1, lead: 0, potshot: 0.45, range: 8, base: 7, roles: [0.5, 0.25, 0.05, 0.2] },
  normal: { react: 0.32, aim: 0.38, shoot: 0.7, danger: 2.2, dodge: 0.45, lead: 0.35, potshot: 0.3, range: 12, base: 9, roles: [0.45, 0.33, 0.2, 0.02] },
  hard: { react: 0.13, aim: 0.12, shoot: 1, danger: 4.5, dodge: 0.92, lead: 0.9, potshot: 0.15, range: 18, base: 12, roles: [0.4, 0.3, 0.3, 0] },
};

// ---------- maps ----------
const BRICK = 2.2;
/** Cost to stand on each position: 1, plus extra for each brick cell to shoot through; Infinity if blocked. */
export function passCost(w: World): Float32Array {
  const c = new Float32Array(P * P);
  for (let y = 0; y < P; y++) for (let x = 0; x < P; x++) {
    let v = 1;
    for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) {
      const k = w.grid[(y + dy) * N + x + dx];
      if (k === Cell.Steel || k === Cell.Water) v = Infinity;
      else if (k === Cell.Brick) v += BRICK;
    }
    if (w.base && x > BASE.x - 2 && x < BASE.x + 2 && y > BASE.y - 2 && y < BASE.y + 2) v = Infinity;
    c[pidx(x, y)] = v;
  }
  return c;
}

const hostile = (a: Tank, b: Tank) => a.team !== b.team;
const live = (t: Tank) => t.alive && t.spawn <= 0;

/** Danger to `team` at every position (0 safe; about 1 under a gun; above 1.5 a shell is on its way). */
export function dangerMap(w: World, team: number): Float32Array {
  const d = new Float32Array(P * P);
  const mark = (x: number, y: number, v: number) => { if (x >= 0 && y >= 0 && x < P && y < P) { const i = pidx(x, y); if (v > d[i]) d[i] = v; } };
  for (const h of w.tanks) {
    if (!live(h) || h.team === team) continue;
    const cx = h.x + 1, cy = h.y + 1;
    const still = h.frozen > 0 || (w.freeze > 0 && (w.mode === "coop" ? h.team === ENEMY_TEAM : h.team !== w.freezeTeam));
    for (let dir = 0; dir < 4; dir++) {
      let v = (dir === h.dir ? 1 : 0.45) * (still ? 0.25 : 1);
      const [dx, dy] = DIRS[dir];
      const vert = dir === 0 || dir === 2;
      const lane = Math.round(vert ? cx : cy);
      let k = vert ? (dy < 0 ? Math.floor(h.y) - 1 : Math.floor(h.y) + 2) : (dx < 0 ? Math.floor(h.x) - 1 : Math.floor(h.x) + 2);
      for (let n = 0; k >= 0 && k < N && n < N; n++, k += vert ? dy : dx) {
        let steel = false;
        const lc = vert ? cx : cy, lo = Math.floor(lc - 0.22), hi = Math.floor(lc + 0.22 - 1e-6);
        for (let m = lo; m <= hi; m++) {
          const c = vert ? cellAt(w, m, k) : cellAt(w, k, m);
          if (c === Cell.Steel) steel = true; else if (c === Cell.Brick) v *= 0.55;
        }
        if (steel || v < 0.04) break;
        const fade = v / (1 + n / 18);
        for (const off of [-2, -1, 0]) {
          const s = off === -1 ? fade : fade * 0.55;
          if (vert) { mark(lane + off, k - 1, s); mark(lane + off, k, s); }
          else { mark(k - 1, lane + off, s); mark(k, lane + off, s); }
        }
      }
    }
  }
  // shells in flight: strong, and stronger the sooner they arrive
  for (const b of w.bullets) {
    if (b.team === team) continue;
    const [dx, dy] = DIRS[b.dir];
    const vert = b.dir === 0 || b.dir === 2;
    const lane = Math.round(vert ? b.x : b.y);
    for (let s = 0; s < b.speed * 1.2; s += 0.5) {
      const x = b.x + dx * s, y = b.y + dy * s;
      const cx = Math.floor(x), cy = Math.floor(y);
      if (cx < 0 || cy < 0 || cx >= N || cy >= N) break;
      const c = cellAt(w, cx, cy);
      if (c === Cell.Steel || (c === Cell.Brick && !b.steel)) break;
      const v = 1.5 + 1.5 * (1 - s / (b.speed * 1.2));
      for (const off of [-2, -1, 0]) {
        if (vert) { mark(lane + off, cy - 1, v); mark(lane + off, cy, v); }
        else { mark(cx - 1, lane + off, v); mark(cx, lane + off, v); }
      }
    }
  }
  return d;
}

/** Walking distance (in positions) from (x, y), with bricks counted as passable. */
function walkDist(pass: Float32Array, x: number, y: number, max: number): Int16Array {
  const dist = new Int16Array(P * P).fill(-1);
  const sx = Math.max(0, Math.min(P - 1, Math.round(x))), sy = Math.max(0, Math.min(P - 1, Math.round(y)));
  const q = [pidx(sx, sy)];
  dist[q[0]] = 0;
  for (let i = 0; i < q.length; i++) {
    const c = q[i], cx = c % P, cy = (c / P) | 0;
    if (dist[c] >= max) continue;
    for (const [dx, dy] of DIRS) {
      const nx = cx + dx, ny = cy + dy;
      if (nx < 0 || ny < 0 || nx >= P || ny >= P) continue;
      const n = pidx(nx, ny);
      if (dist[n] >= 0 || pass[n] === Infinity) continue;
      dist[n] = dist[c] + 1; q.push(n);
    }
  }
  return dist;
}

/** Influence for `team`: positive where its tanks are near, negative where hostile tanks are. */
export function influenceMap(w: World, team: number, pass: Float32Array): Float32Array {
  const f = new Float32Array(P * P);
  for (const t of w.tanks) {
    if (!live(t)) continue;
    const sign = t.team === team ? 1 : -1;
    const d = walkDist(pass, t.x, t.y, 18);
    for (let i = 0; i < d.length; i++) if (d[i] >= 0) f[i] += sign * Math.exp(-d[i] / 5);
  }
  if (w.base?.alive) {
    // the base is the players' ground in co-op
    const sign = team === ENEMY_TEAM ? -0.6 : 0.6;
    for (let y = 16; y < P; y++) for (let x = 6; x < 19; x++) f[pidx(x, y)] += sign * Math.exp(-(Math.abs(x - 12) + Math.abs(y - 23)) / 5);
  }
  return f;
}

// ---------- path finding ----------
/** Dijkstra from (sx, sy). `extra[i]` adds cost for entering position i. A typed-array heap keeps it garbage-free. */
const HEAP_N = new Int32Array(P * P * 4), HEAP_K = new Float32Array(P * P * 4);
const DX = [0, 1, 0, -1], DY = [-1, 0, 1, 0];
export function dijkstra(pass: Float32Array, sx: number, sy: number, extra: Float32Array | null): { dist: Float32Array; prev: Int16Array } {
  const dist = new Float32Array(P * P).fill(Infinity), prev = new Int16Array(P * P).fill(-1);
  const s = pidx(sx, sy);
  dist[s] = 0;
  let size = 0;
  const push = (n: number, k: number) => {
    let i = size++;
    while (i > 0) { const p = (i - 1) >> 1; if (HEAP_K[p] <= k) break; HEAP_N[i] = HEAP_N[p]; HEAP_K[i] = HEAP_K[p]; i = p; }
    HEAP_N[i] = n; HEAP_K[i] = k;
  };
  push(s, 0);
  while (size) {
    const c = HEAP_N[0], k = HEAP_K[0];
    // pop: move the last item down from the root
    const ln = HEAP_N[--size], lk = HEAP_K[size];
    let i = 0;
    for (;;) {
      const l = i * 2 + 1;
      if (l >= size) break;
      const m = l + 1 < size && HEAP_K[l + 1] < HEAP_K[l] ? l + 1 : l;
      if (HEAP_K[m] >= lk) break;
      HEAP_N[i] = HEAP_N[m]; HEAP_K[i] = HEAP_K[m]; i = m;
    }
    HEAP_N[i] = ln; HEAP_K[i] = lk;
    if (k > dist[c]) continue;
    const cx = c % P, cy = (c / P) | 0;
    for (let d = 0; d < 4; d++) {
      const nx = cx + DX[d], ny = cy + DY[d];
      if (nx < 0 || ny < 0 || nx >= P || ny >= P) continue;
      const n = ny * P + nx;
      const pc = pass[n];
      if (pc === Infinity) continue;
      const nd = k + pc + (extra ? extra[n] : 0);
      if (nd < dist[n]) { dist[n] = nd; prev[n] = c; if (size < HEAP_N.length) push(n, nd); }
    }
  }
  return { dist, prev };
}
export function pathTo(prev: Int16Array, start: number, goal: number): number[] {
  const p: number[] = [];
  for (let c = goal; c !== start && c >= 0; c = prev[c]) p.unshift(c);
  return p;
}

// ---------- lines of fire ----------
export interface Ray { what: "tank" | "base" | "brick" | "steel" | "edge"; dist: number; tank?: Tank; bricks: number }
/**
 * What a shell fired from tank position (x, y) along `dir` would hit first. With `through` it keeps going
 * past bricks (counting them) to see what lies behind.
 */
export function ray(w: World, me: Tank | null, x: number, y: number, dir: number, through = false, steelOk = false): Ray {
  const [dx, dy] = DIRS[dir];
  let bx = x + 1 + dx * 1.05, by = y + 1 + dy * 1.05, bricks = 0;
  let broken: number[] | null = null;
  for (let s = 0; s < N + 2; s += 0.25, bx += dx * 0.25, by += dy * 0.25) {
    if (bx < 0 || by < 0 || bx > N || by > N) return { what: "edge", dist: s, bricks };
    const x0 = Math.floor(bx - 0.22), x1 = Math.floor(bx + 0.22 - 1e-6), y0 = Math.floor(by - 0.22), y1 = Math.floor(by + 0.22 - 1e-6);
    for (let cy = y0; cy <= y1; cy++) for (let cx = x0; cx <= x1; cx++) {
      const c = cellAt(w, cx, cy), id = cy * N + cx;
      if (c === Cell.Steel && !steelOk) return { what: "steel", dist: s, bricks };
      if (c === Cell.Brick || c === Cell.Steel) {
        if (!through) return { what: "brick", dist: s, bricks: 1 };
        broken ??= [];
        if (!broken.includes(id)) { broken.push(id); bricks++; }
      }
    }
    if (w.base?.alive && bx > BASE.x - 0.22 && bx < BASE.x + 2.22 && by > BASE.y - 0.22 && by < BASE.y + 2.22) return { what: "base", dist: s, bricks };
    for (const t of w.tanks) {
      if (t === me || !live(t)) continue;
      if (bx > t.x - 0.22 && bx < t.x + 2.22 && by > t.y - 0.22 && by < t.y + 2.22) return { what: "tank", dist: s, tank: t, bricks };
    }
  }
  return { what: "edge", dist: N, bricks };
}

// ---------- the brain ----------
export interface Maps { pass: Float32Array; danger: Map<number, Float32Array>; infl: Map<number, Float32Array>; t: number; ver: number }
/** Per-world cache: the maps are rebuilt at most ten times a second. */
export class Brain {
  maps: Maps | null = null;
  /** decisions worth showing in the console: tank id, text key, extra */
  log: { id: number; text: string; at: number }[] = [];
  get(w: World): Maps {
    const m = this.maps;
    if (m && w.time - m.t < 0.1 && w.time >= m.t && m.ver === w.gridVer) return m;
    const pass = m && m.ver === w.gridVer ? m.pass : passCost(w);
    this.maps = { pass, danger: new Map(), infl: new Map(), t: w.time, ver: w.gridVer };
    return this.maps;
  }
  danger(w: World, team: number): Float32Array { const m = this.get(w); let d = m.danger.get(team); if (!d) { d = dangerMap(w, team); m.danger.set(team, d); } return d; }
  infl(w: World, team: number): Float32Array { const m = this.get(w); let d = m.infl.get(team); if (!d) { d = influenceMap(w, team, m.pass); m.infl.set(team, d); } return d; }
  note(id: number, text: string, at: number) { this.log.unshift({ id, text, at }); if (this.log.length > 30) this.log.length = 30; }
}

const posOf = (t: Tank): [number, number] => [Math.max(0, Math.min(P - 1, Math.round(t.x))), Math.max(0, Math.min(P - 1, Math.round(t.y)))];

/** Picks a role for a new enemy: armour leans to the base, gunners hunt, fast tanks flank. */
export function pickRole(w: World, t: Tank): string {
  const sk = SKILL[t.level];
  if (t.team !== ENEMY_TEAM) return w.mode === "coop" ? "guard" : w.rnd() < 0.5 ? "hunt" : "flank";
  const kindW: Record<string, [number, number, number, number]> = {
    basic: [1.2, 1, 0.7, 1], fast: [0.6, 1, 2, 1], gunner: [0.8, 1.6, 1, 1], armour: [1.6, 0.8, 0.6, 1], boss: [1.4, 1.6, 0, 0.2],
  };
  const names = ["base", "hunt", "flank", "wander"];
  const kw = kindW[t.kind] ?? [1, 1, 1, 1];
  const count = (r: string) => w.tanks.filter((o) => o.alive && o.team === ENEMY_TEAM && o.role === r).length;
  const ws = names.map((r, i) => sk.roles[i] * kw[i] / (1 + count(r) * 0.6));
  let r = w.rnd() * ws.reduce((a, b) => a + b, 0);
  for (let i = 0; i < ws.length; i++) if ((r -= ws[i]) < 0) return names[i];
  return "base";
}

/** Is the shell lane from position (x, y) toward `dir` free of steel up to `len` cells, and how many bricks? */
function laneTo(w: World, x: number, y: number, dir: number, len: number): { bricks: number; steel: boolean } {
  const vert = dir === 0 || dir === 2;
  const step = vert ? DY[dir] : DX[dir];
  // a lane from a tank on whole cells covers the two cells either side of its centre line
  const c = (vert ? x : y) + 1, lo = Math.floor(c - 0.22), hi = Math.floor(c + 0.22 - 1e-6);
  let k = vert ? (step < 0 ? y - 1 : y + 2) : (step < 0 ? x - 1 : x + 2);
  let bricks = 0;
  for (let n = 0; n < len && k >= 0 && k < N; n++, k += step) {
    for (let m = lo; m <= hi; m++) {
      const v = vert ? cellAt(w, m, k) : cellAt(w, k, m);
      if (v === Cell.Steel) return { bricks, steel: true };
      if (v === Cell.Brick) bricks++;
    }
  }
  return { bricks, steel: false };
}

interface Goal { pos: number; aim: number; target: number; score: number }

function hostilesOf(w: World, t: Tank): Tank[] { return w.tanks.filter((o) => live(o) && hostile(t, o)); }

/** Positions with a line of fire on the base, and the direction to shoot from each. */
function baseGoal(w: World, dist: Float32Array, reach: number): Goal | null {
  if (!w.base?.alive) return null;
  let best: Goal | null = null;
  const consider = (x: number, y: number, aim: number, len: number) => {
    if (x < 0 || y < 0 || x >= P || y >= P) return;
    const i = pidx(x, y);
    if (dist[i] === Infinity) return;
    const l = laneTo(w, x, y, aim, len);
    if (l.steel) return;
    const score = dist[i] + l.bricks * 1.4 + len * 0.04;
    if (!best || score < best.score) best = { pos: i, aim, target: -1, score };
  };
  // only spots close enough to shoot from (the level decides how close), so a runner has to come down
  for (const x of [11, 12, 13]) for (let y = Math.max(0, BASE.y - 2 - reach); y <= 21; y++) consider(x, y, 2, BASE.y - (y + 2));
  for (const y of [23, 24]) {
    for (let x = Math.max(0, BASE.x - 2 - reach); x <= 9; x++) consider(x, y, 1, BASE.x - (x + 2));
    for (let x = 15; x < Math.min(P, BASE.x + 3 + reach); x++) consider(x, y, 3, x - (BASE.x + 2));
  }
  return best;
}

/** Positions in line with a hostile tank. `flank` refuses spots in front of its gun and prefers held ground. */
function huntGoal(w: World, t: Tank, dist: Float32Array, danger: Float32Array, infl: Float32Array | null, flank: boolean, guard: boolean): Goal | null {
  let foes = hostilesOf(w, t);
  if (guard && w.base) {
    // ally bots care most about whoever is closest to the base
    foes = foes.sort((a, b) => Math.abs(a.x - BASE.x) + Math.abs(a.y - BASE.y) - (Math.abs(b.x - BASE.x) + Math.abs(b.y - BASE.y))).slice(0, 2);
  }
  if (!foes.length) return null;
  const sk = SKILL[t.level];
  let best: Goal | null = null;
  for (const f of foes) {
    const fx = Math.round(f.x), fy = Math.round(f.y);
    const fd = Math.abs(f.x - t.x) + Math.abs(f.y - t.y);
    for (let off = -1; off <= 1; off++) {
      // vertical lines (shoot up or down) and horizontal lines (shoot left or right)
      for (const vert of [true, false]) {
        for (let s = 3; s <= 16; s++) for (const sgn of [-1, 1]) {
          const x = vert ? fx + off : fx + sgn * s, y = vert ? fy + sgn * s : fy + off;
          if (x < 0 || y < 0 || x >= P || y >= P) continue;
          const i = pidx(x, y);
          if (dist[i] === Infinity) continue;
          const aim = vert ? (sgn < 0 ? 2 : 0) : (sgn < 0 ? 1 : 3);
          const l = laneTo(w, x, y, aim, s - 2);
          if (l.steel) continue;
          let score = dist[i] + l.bricks * 1.6 + danger[i] * sk.danger * 1.5 + fd * 0.15 + (s < 5 ? 2 : 0) + Math.abs(off) * 0.5;
          if (flank) {
            const [ddx, ddy] = DIRS[f.dir];
            const inFront = vert ? ddx === 0 && Math.sign(y - fy) === ddy : ddy === 0 && Math.sign(x - fx) === ddx;
            if (inFront) continue;
            if (infl) score += Math.max(0, -infl[i]) * 4;
          }
          if (guard && w.base) score += (Math.abs(x - BASE.x) + Math.abs(y - BASE.y)) * 0.25;
          if (!best || score < best.score) best = { pos: i, aim, target: f.id, score };
        }
      }
    }
  }
  return best;
}

function wanderGoal(w: World, dist: Float32Array): Goal | null {
  for (let k = 0; k < 30; k++) {
    const i = Math.floor(w.rnd() * P * P);
    if (dist[i] < Infinity && dist[i] > 6) return { pos: i, aim: -1, target: -1, score: dist[i] };
  }
  return null;
}

/** An incoming hostile shell that will hit (x, y) soon: its id, arrival time, and whether it comes head-on. */
function incoming(w: World, t: Tank, within: number): { t: number; dir: number } | null {
  let best: { t: number; dir: number } | null = null;
  for (const b of w.bullets) {
    if (b.team === t.team) continue;
    const vert = b.dir === 0 || b.dir === 2;
    const across = vert ? b.x - (t.x + 1) : b.y - (t.y + 1);
    if (Math.abs(across) > 1.25) continue;
    const along = vert ? (t.y + 1) - b.y : (t.x + 1) - b.x;
    const sgn = vert ? DIRS[b.dir][1] : DIRS[b.dir][0];
    if (along * sgn <= 0) continue;
    const time = (Math.abs(along) - 1) / b.speed;
    if (time > within) continue;
    const l = ray(w, null, b.x - 1 - DIRS[b.dir][0] * 1.05, b.y - 1 - DIRS[b.dir][1] * 1.05, b.dir);
    if (l.what !== "tank" || l.tank !== t) continue;
    if (!best || time < best.t) best = { t: time, dir: b.dir };
  }
  return best;
}

export interface AimState { dir: number }
const aimDir = new WeakMap<Tank, number>();

/** Re-plans one bot: dodge, take a shot that is on offer, or walk to its role's goal. */
export function think(w: World, t: Tank, brain: Brain): void {
  const sk = SKILL[t.level];
  aimDir.delete(t);
  if (t.frozen > 0 || (w.freeze > 0 && (w.mode === "coop" ? t.team === ENEMY_TEAM : t.team !== w.freezeTeam))) { t.intent = "frozen"; t.path = []; return; }
  const m = brain.get(w);
  const danger = brain.danger(w, t.team);
  const [sx, sy] = posOf(t);

  // 1. a shell is coming
  const inc = incoming(w, t, 0.9);
  if (inc && w.rnd() < sk.dodge) {
    if (inc.dir === (t.dir + 2) % 4 && canFire(w, t)) { aimDir.set(t, t.dir); t.intent = "dodge"; t.path = []; t.fire = true; return; }
    const vert = inc.dir === 0 || inc.dir === 2;
    let bestP = -1, bestV = Infinity;
    for (const s of [-2, -1, 1, 2]) {
      const x = vert ? sx + s : sx, y = vert ? sy : sy + s;
      if (x < 0 || y < 0 || x >= P || y >= P) continue;
      if (!canStand(w, t, x, y) || (Math.abs(s) === 2 && !canStand(w, t, vert ? sx + s / 2 : sx, vert ? sy : sy + s / 2))) continue;
      const v = danger[pidx(x, y)] + Math.abs(s) * 0.2;
      if (v < bestV) { bestV = v; bestP = pidx(x, y); }
    }
    if (bestP >= 0) {
      const bx = bestP % P, by = (bestP / P) | 0;
      t.path = []; for (let k = 1; k <= Math.abs(vert ? bx - sx : by - sy); k++) t.path.push(vert ? pidx(sx + Math.sign(bx - sx) * k, sy) : pidx(sx, sy + Math.sign(by - sy) * k));
      t.goal = bestP; t.intent = "dodge";
      brain.note(t.id, "dodge", w.time);
      return;
    }
  }

  // 2. a shot on offer: a hostile (or the base) in line with a clear lane, close enough
  const foes = hostilesOf(w, t);
  for (let d = 0; d < 4; d++) {
    const r = ray(w, t, t.x, t.y, d);
    const near = r.dist < (t.role === "base" ? Math.min(9, sk.range) : sk.range);
    if ((r.what === "tank" && r.tank && hostile(t, r.tank) && near) || (r.what === "base" && t.team === ENEMY_TEAM && r.dist < sk.base)) {
      aimDir.set(t, d); t.intent = r.what === "base" ? "base" : "aim"; t.target = r.tank?.id ?? -1; t.path = [];
      return;
    }
  }

  // 3. role
  if (t.team === ENEMY_TEAM) {
    // self-defence: a base runner swaps to hunting when a player gets close
    const close = foes.find((f) => Math.abs(f.x - t.x) + Math.abs(f.y - t.y) < 7);
    if (t.role === "base" && close && w.rnd() < 0.35) { t.role = "hunt"; brain.note(t.id, "turns", w.time); }
    else if (t.role === "hunt" && !close && t.kind === "armour" && w.rnd() < 0.2) t.role = "base";
    if (t.role === "base" && w.fort > 0) t.role = "hunt";
  } else if (w.mode === "coop") {
    const threat = foes.some((f) => Math.abs(f.x - BASE.x) + Math.abs(f.y - BASE.y) < 14);
    t.role = threat ? "guard" : "hunt";
  }
  const infl = t.role === "flank" ? brain.infl(w, t.team) : null;
  const allies = w.tanks.filter((o) => o !== t && o.alive && o.team === t.team);
  const extra = new Float32Array(P * P);
  for (let i = 0; i < extra.length; i++) extra[i] = danger[i] * sk.danger + (infl ? Math.max(0, -infl[i]) * 1.5 : 0);
  if (t.avoid >= 0) extra[t.avoid] += 30;
  for (const a of allies) {
    const ax = Math.round(a.x), ay = Math.round(a.y);
    for (let y = Math.max(0, ay - 1); y <= Math.min(P - 1, ay + 1); y++) for (let x = Math.max(0, ax - 1); x <= Math.min(P - 1, ax + 1); x++) extra[pidx(x, y)] += 3;
  }
  const { dist, prev } = dijkstra(m.pass, sx, sy, extra);
  let goal: Goal | null = null;
  if (t.role === "base") goal = baseGoal(w, dist, Math.floor(sk.base) - 1);
  if (!goal && (t.role === "hunt" || t.role === "flank" || t.role === "guard" || t.role === "base")) goal = huntGoal(w, t, dist, danger, infl, t.role === "flank", t.role === "guard");
  if (!goal && t.team !== ENEMY_TEAM && w.base?.alive) {
    // ally bots with nothing to shoot wait in front of the base
    let bi = -1, bd = Infinity;
    for (let y = 16; y <= 21; y++) for (let x = 8; x <= 16; x++) { const i = pidx(x, y); const v = dist[i] + Math.abs(x - (t.seat % 2 ? 15 : 9)); if (v < bd) { bd = v; bi = i; } }
    if (bi >= 0) goal = { pos: bi, aim: 0, target: -1, score: bd };
  }
  if (!goal) {
    // keep a wander goal until reached
    if (t.goal >= 0 && t.intent === "wander" && dist[t.goal] < Infinity && t.goal !== pidx(sx, sy)) goal = { pos: t.goal, aim: -1, target: -1, score: 0 };
    else goal = wanderGoal(w, dist);
  }
  if (!goal) { t.path = []; t.intent = "idle"; return; }
  t.goal = goal.pos; t.target = goal.target;
  t.path = pathTo(prev, pidx(sx, sy), goal.pos);
  t.intent = t.role === "wander" || goal.aim < 0 ? "wander" : goal.target < 0 && t.team !== ENEMY_TEAM ? "guard" : t.role;
  if (!t.path.length && goal.aim >= 0) aimDir.set(t, goal.aim);
}

/** Every frame: steer along the path, turn to aim, and decide whether to pull the trigger. */
export function drive(w: World, t: Tank, dt: number): void {
  const sk = SKILL[t.level];
  t.want = -1; t.lim = Infinity;
  if (t.intent === "frozen") { t.fire = false; return; }
  const aim = aimDir.get(t);
  if (aim !== undefined && !t.path.length) {
    t.want = aim; t.lim = 0;
  } else {
    while (t.path.length) {
      const q = t.path[0], qx = q % P, qy = (q / P) | 0;
      if (Math.abs(t.x - qx) < 1e-3 && Math.abs(t.y - qy) < 1e-3) { t.x = qx; t.y = qy; t.path.shift(); continue; }
      let dir: number, lim: number;
      const ix = Math.abs(t.x - Math.round(t.x)) < 1e-3, iy = Math.abs(t.y - Math.round(t.y)) < 1e-3;
      if (Math.abs(t.x - qx) < 1e-3 || (!iy && ix && Math.abs(t.y - qy) > 1e-3)) { dir = qy < t.y ? 0 : 2; lim = Math.abs(qy - t.y); }
      else { dir = qx < t.x ? 3 : 1; lim = Math.abs(qx - t.x); }
      // a brick in the way: face it and shoot it
      const [dx, dy] = DIRS[dir];
      const nx = Math.abs(t.x - qx) < 1e-3 ? t.x : t.x + dx * Math.min(lim, 0.5), ny = Math.abs(t.y - qy) < 1e-3 ? t.y : t.y + dy * Math.min(lim, 0.5);
      if (!boxFree(w, nx, ny)) {
        t.want = dir; t.lim = 0; t.intent = "dig";
      } else if (!canStand(w, t, nx, ny)) {
        t.stuck += dt;
        t.want = dir; t.lim = 0;
        if (t.stuck > 0.6) { t.avoid = q; t.path = []; t.think = 0; t.stuck = 0; }
      } else { t.want = dir; t.lim = lim; t.stuck = 0; }
      break;
    }
  }
  // trigger
  t.fire = false;
  if (!canFire(w, t)) return;
  const r = ray(w, t, t.x, t.y, t.dir);
  let want = false, careful = false;
  if (r.what === "tank" && r.tank) {
    if (hostile(t, r.tank) && r.dist < sk.range + 4) { want = true; careful = true; }
  } else if (r.what === "base") want = t.team === ENEMY_TEAM && r.dist < sk.base;
  else if (r.what === "brick") {
    if (t.intent === "dig" && r.dist < 3) want = true;
    else if (aim === t.dir || (!t.path.length && t.goal >= 0)) {
      // aiming at the base or a tank behind bricks: shoot through them
      const behind = ray(w, t, t.x, t.y, t.dir, true);
      want = (behind.what === "base" && t.team === ENEMY_TEAM && behind.dist < sk.base) || (behind.what === "tank" && !!behind.tank && hostile(t, behind.tank) && behind.bricks <= 4);
    }
    if (!want && t.team === ENEMY_TEAM && r.dist < 6 && w.rnd() < sk.potshot * dt) want = true;
  }
  // a hostile shell head-on in my lane: shoot it down
  const inc = incoming(w, t, 1.2);
  if (inc && inc.dir === (t.dir + 2) % 4 && w.rnd() < sk.dodge) { want = true; careful = false; }
  // lead a tank crossing the lane
  if (!want && sk.lead > 0) {
    for (const f of hostilesOf(w, t)) {
      if (!f.moving) continue;
      const vert = t.dir === 0 || t.dir === 2;
      const fv = f.dir === 0 || f.dir === 2;
      if (fv === vert) continue;
      const [dx, dy] = DIRS[t.dir];
      const along = vert ? (f.y + 1 - (t.y + 1)) * dy : (f.x + 1 - (t.x + 1)) * dx;
      if (along < 2 || along > 14) continue;
      const tb = along / shellSpeed(t);
      const [fx, fy] = DIRS[f.dir];
      const spd = f.kind === "player" ? 6 : 4;
      const future = vert ? f.x + 1 + fx * spd * tb : f.y + 1 + fy * spd * tb;
      const lane = vert ? t.x + 1 : t.y + 1;
      if (Math.abs(future - lane) < 0.8 && w.rnd() < sk.lead * dt * 6) {
        const r2 = ray(w, t, t.x, t.y, t.dir);
        if (r2.what === "edge" || r2.dist > along - 1 || (r2.what === "tank" && r2.tank && hostile(t, r2.tank))) { want = true; break; }
      }
    }
  }
  if (!want) { t.aimT = 0; return; }
  if (careful) {
    t.aimT += dt;
    if (t.aimT < sk.aim) return;
    if (w.rnd() > sk.shoot) { t.aimT = sk.aim * 0.5; return; }
  }
  t.fire = true; t.aimT = 0;
}

/** Runs every bot: think on its own clock (reaction time), drive every frame. */
export function runAI(w: World, dt: number, brain: Brain, isBot: (t: Tank) => boolean): void {
  if (w.phase !== 1 && w.phase !== 2) { for (const t of w.tanks) if (isBot(t)) { t.want = -1; t.fire = false; } return; }
  for (const t of w.tanks) {
    if (!t.alive || !isBot(t)) continue;
    if (t.spawn > 0) { t.intent = "spawn"; continue; }
    if (!t.role) t.role = pickRole(w, t);
    t.think -= dt;
    if (t.think <= 0) {
      think(w, t, brain);
      t.think = SKILL[t.level].react * (0.8 + w.rnd() * 0.4);
    }
    drive(w, t, dt);
  }
}
