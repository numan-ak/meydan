// Air hockey physics. Pure, no DOM: the same code runs in the page, in the AI worker (self-play) and in tests.
// The table is W × H world units, upright: side 0 defends the bottom goal (y = H), side 1 the top goal (y = 0).
// The world advances in fixed steps of DT. Every step the paddles move toward their targets (with a speed
// limit, inside their own half), then the puck is moved with swept collisions: the exact time of the first
// contact with a wall, a goal post or a moving paddle is solved for, the puck bounces there and travels on
// with the rest of the step. So nothing tunnels, however fast it goes.

export const W = 400, H = 700;
export const PUCK_R = 16, PAD_R = 27, GOAL = 150;
export const DT = 1 / 120;
export const MAX_PUCK = 1750;          // world units per second
export const HUMAN_SPEED = 2600;       // a finger can move a paddle this fast
export const WIN_SCORE = 7;
const WALL_E = 0.88, PAD_E = 0.92, POST_E = 0.7;
const DRAG = 0.22;                     // per second, air cushion friction
const GOAL_L = (W - GOAL) / 2, GOAL_R = (W + GOAL) / 2;

export interface Vec { x: number; y: number }
export interface Paddle { x: number; y: number; vx: number; vy: number }
/** `w`: spin (radians per second, + is clockwise on screen); a glancing hit gives it, a wall turns some of it into sideways speed */
export interface Puck { x: number; y: number; vx: number; vy: number; w?: number }
export interface World {
  puck: Puck;
  pads: [Paddle, Paddle];
  score: [number, number];
  /** steps since the last serve */
  t: number;
  /** who last touched the puck (-1 nobody) */
  last: number;
}
/** What happened during a step, for sounds and learning rewards. */
export interface Events {
  /** paddle hits: side and impact speed */
  hits: { side: number; v: number }[];
  /** wall / post bounces: impact speed */
  walls: number[];
  /** a goal was scored by this side (-1 none) */
  goal: number;
}

export const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);

export function newWorld(): World {
  const w: World = {
    puck: { x: W / 2, y: H / 2, vx: 0, vy: 0 },
    pads: [{ x: W / 2, y: H - 70, vx: 0, vy: 0 }, { x: W / 2, y: 70, vx: 0, vy: 0 }],
    score: [0, 0], t: 0, last: -1,
  };
  return w;
}

/** Puts the puck on the side that conceded (or the given side), still, and sends both paddles home. */
export function serve(w: World, side: number, offset = 0): void {
  placePuck(w, side, offset);
  w.pads[0].x = W / 2; w.pads[0].y = H - 60; w.pads[0].vx = w.pads[0].vy = 0;
  w.pads[1].x = W / 2; w.pads[1].y = 60; w.pads[1].vx = w.pads[1].vy = 0;
}

/** Puts the puck, still, on one side's half; the paddles stay where they are. */
export function placePuck(w: World, side: number, offset = 0): void {
  w.puck = { x: W / 2 + offset, y: side === 0 ? H * 0.68 : H * 0.32, vx: 0, vy: 0 };
  w.t = 0; w.last = -1;
}

/** Where a paddle of this side may be: inside the walls and its own half (its centre may reach the line). */
export function clampPad(side: number, p: Vec): Vec {
  const x = clamp(p.x, PAD_R, W - PAD_R);
  const y = side === 0 ? clamp(p.y, H / 2, H - PAD_R) : clamp(p.y, PAD_R, H / 2);
  return { x, y };
}

/**
 * Moves a paddle toward a target, no faster than `speed` units per second. With a finite `acc` the paddle
 * also has inertia (the AI's paddles do; a finger's paddle follows the finger at once).
 */
export function movePad(side: number, pad: Paddle, target: Vec, speed: number, acc = Infinity, dt = DT): void {
  const t = clampPad(side, target);
  let dx = t.x - pad.x, dy = t.y - pad.y;
  const d = Math.hypot(dx, dy);
  if (acc === Infinity) {
    const max = speed * dt;
    if (d > max) { dx *= max / d; dy *= max / d; }
    pad.vx = dx / dt; pad.vy = dy / dt;
    pad.x += dx; pad.y += dy;
    return;
  }
  const want = d > 1e-6 ? Math.min(speed, Math.sqrt(2 * acc * d) * 0.9, d / dt) : 0;
  const wx = d > 1e-6 ? (dx / d) * want : 0, wy = d > 1e-6 ? (dy / d) * want : 0;
  let ax = wx - pad.vx, ay = wy - pad.vy;
  const al = Math.hypot(ax, ay), amax = acc * dt;
  if (al > amax) { ax *= amax / al; ay *= amax / al; }
  pad.vx += ax; pad.vy += ay;
  const c = clampPad(side, { x: pad.x + pad.vx * dt, y: pad.y + pad.vy * dt });
  pad.vx = (c.x - pad.x) / dt; pad.vy = (c.y - pad.y) / dt;
  pad.x = c.x; pad.y = c.y;
}

/** Smallest s in [0, 1] with |p + s·d| = r, for a p outside the circle moving inward; -1 if none. */
function hitTime(px: number, py: number, dx: number, dy: number, r: number): number {
  const a = dx * dx + dy * dy;
  if (a < 1e-12) return -1;
  const b = 2 * (px * dx + py * dy);
  if (b >= 0) return -1; // moving apart
  const c = px * px + py * py - r * r;
  if (c <= 0) return 0;   // already touching
  const disc = b * b - 4 * a * c;
  if (disc < 0) return -1;
  const s = (-b - Math.sqrt(disc)) / (2 * a);
  return s >= 0 && s <= 1 ? s : -1;
}

function capSpeed(p: Puck): void {
  const s = Math.hypot(p.vx, p.vy);
  if (s > MAX_PUCK) { p.vx *= MAX_PUCK / s; p.vy *= MAX_PUCK / s; }
}

/**
 * One fixed step. `targets` are where each paddle wants to be, `speeds` their speed limits.
 * The paddles move first (from a to b); the puck is swept against their motion during the step.
 */
export function step(w: World, targets: [Vec, Vec], speeds: [number, number], ev?: Events, accs: [number, number] = [Infinity, Infinity]): Events {
  const e = ev ?? { hits: [], walls: [], goal: -1 };
  const from = w.pads.map((p) => ({ x: p.x, y: p.y }));
  movePad(0, w.pads[0], targets[0], speeds[0], accs[0]);
  movePad(1, w.pads[1], targets[1], speeds[1], accs[1]);
  const p = w.puck;
  // air drag
  const k = Math.exp(-DRAG * DT);
  p.vx *= k; p.vy *= k;
  if (p.w) { p.w *= Math.exp(-0.5 * DT); if (Math.abs(p.w) < 0.05) p.w = 0; }
  if (p.vx * p.vx + p.vy * p.vy < 4) { p.vx = 0; p.vy = 0; }

  let left = 1; // fraction of the step still to travel
  for (let iter = 0; iter < 6 && left > 1e-6; iter++) {
    const dx = p.vx * DT * left, dy = p.vy * DT * left;
    let best = 2, kind = 0, which = -1, nx = 0, ny = 0;
    // side walls
    if (dx < 0 && p.x + dx < PUCK_R) { const s = (PUCK_R - p.x) / dx; if (s < best) { best = Math.max(0, s); kind = 1; nx = 1; ny = 0; } }
    if (dx > 0 && p.x + dx > W - PUCK_R) { const s = (W - PUCK_R - p.x) / dx; if (s < best) { best = Math.max(0, s); kind = 1; nx = -1; ny = 0; } }
    // end walls, except at the goal mouths
    if (dy < 0 && p.y + dy < PUCK_R && p.y >= PUCK_R - 1e-6) {
      const s = (PUCK_R - p.y) / dy, x = p.x + dx * s;
      if ((x < GOAL_L || x > GOAL_R) && s < best) { best = Math.max(0, s); kind = 1; nx = 0; ny = 1; }
    }
    if (dy > 0 && p.y + dy > H - PUCK_R && p.y <= H - PUCK_R + 1e-6) {
      const s = (H - PUCK_R - p.y) / dy, x = p.x + dx * s;
      if ((x < GOAL_L || x > GOAL_R) && s < best) { best = Math.max(0, s); kind = 1; nx = 0; ny = -1; }
    }
    // goal posts (the four mouth corners)
    for (const [cx, cy] of [[GOAL_L, 0], [GOAL_R, 0], [GOAL_L, H], [GOAL_R, H]]) {
      const s = hitTime(p.x - cx, p.y - cy, dx, dy, PUCK_R);
      if (s >= 0 && s < best) {
        const hx = p.x + dx * s - cx, hy = p.y + dy * s - cy, l = Math.hypot(hx, hy) || 1;
        best = s; kind = 2; nx = hx / l; ny = hy / l;
      }
    }
    // paddles: relative motion during the rest of this step
    for (let i = 0; i < 2; i++) {
      const pad = w.pads[i];
      const sx = from[i].x + (pad.x - from[i].x) * (1 - left), sy = from[i].y + (pad.y - from[i].y) * (1 - left);
      const mdx = (pad.x - from[i].x) * left, mdy = (pad.y - from[i].y) * left;
      const s = hitTime(p.x - sx, p.y - sy, dx - mdx, dy - mdy, PUCK_R + PAD_R);
      if (s >= 0 && s < best) {
        const hx = p.x + dx * s - (sx + mdx * s), hy = p.y + dy * s - (sy + mdy * s), l = Math.hypot(hx, hy) || 1;
        best = s; kind = 3; which = i; nx = hx / l; ny = hy / l;
      }
    }
    if (best > 1) { p.x += dx; p.y += dy; break; }
    p.x += dx * best; p.y += dy * best;
    left *= 1 - best;
    if (kind === 3) {
      const pad = w.pads[which];
      const rvx = p.vx - pad.vx, rvy = p.vy - pad.vy, vn = rvx * nx + rvy * ny;
      if (vn < 0) {
        p.vx -= (1 + PAD_E) * vn * nx; p.vy -= (1 + PAD_E) * vn * ny;
        // a glancing blow spins the puck: the paddle's sideways speed at the contact
        const vt = rvx * -ny + rvy * nx;
        p.w = clamp((p.w ?? 0) * 0.5 - (vt / PUCK_R) * 0.35, -60, 60);
        capSpeed(p);
        e.hits.push({ side: which, v: -vn });
        w.last = which;
      }
      // keep a hair of separation so the next sweep starts outside
      p.x += nx * 0.01; p.y += ny * 0.01;
    } else {
      const vn = p.vx * nx + p.vy * ny;
      if (vn < 0) {
        const el = kind === 2 ? POST_E : WALL_E;
        p.vx -= (1 + el) * vn * nx; p.vy -= (1 + el) * vn * ny;
        if (p.w) {
          // the spinning rim grips the rail: part of the spin becomes speed along the wall
          const tx = -ny, ty = nx, kick = p.w * PUCK_R * 0.22;
          p.vx += tx * kick; p.vy += ty * kick; p.w *= 0.55;
          capSpeed(p);
        }
        e.walls.push(-vn);
      }
      p.x += nx * 0.01; p.y += ny * 0.01;
    }
  }
  resolveOverlaps(w);
  w.t++;
  // goal: the puck's centre is past the end line inside the mouth
  if (p.y < 0 && p.x > GOAL_L && p.x < GOAL_R) { e.goal = 0; w.score[0]++; }
  else if (p.y > H && p.x > GOAL_L && p.x < GOAL_R) { e.goal = 1; w.score[1]++; }
  return e;
}

/** Pushes the puck out of paddles and walls (a paddle can pin it against a wall); the paddle gives way. */
function resolveOverlaps(w: World): void {
  const p = w.puck;
  for (let i = 0; i < 2; i++) {
    const pad = w.pads[i];
    let dx = p.x - pad.x, dy = p.y - pad.y;
    let d = Math.hypot(dx, dy);
    const min = PUCK_R + PAD_R;
    if (d < min) {
      if (d < 1e-6) { dx = 0; dy = i === 0 ? -1 : 1; d = 1; }
      const nx = dx / d, ny = dy / d, push = min - d;
      p.x += nx * push; p.y += ny * push;
      const vn = (p.vx - pad.vx) * nx + (p.vy - pad.vy) * ny;
      if (vn < 0) { p.vx -= vn * nx; p.vy -= vn * ny; capSpeed(p); }
    }
  }
  const inMouth = p.x > GOAL_L && p.x < GOAL_R;
  if (p.x < PUCK_R) { p.x = PUCK_R; if (p.vx < 0) p.vx = -p.vx * WALL_E; }
  if (p.x > W - PUCK_R) { p.x = W - PUCK_R; if (p.vx > 0) p.vx = -p.vx * WALL_E; }
  if (!inMouth && p.y < PUCK_R && p.y > -PUCK_R) { p.y = PUCK_R; if (p.vy < 0) p.vy = -p.vy * WALL_E; }
  if (!inMouth && p.y > H - PUCK_R && p.y < H + PUCK_R) { p.y = H - PUCK_R; if (p.vy > 0) p.vy = -p.vy * WALL_E; }
  // a paddle that still overlaps the (now wall-bound) puck is pushed back
  for (let i = 0; i < 2; i++) {
    const pad = w.pads[i];
    const dx = pad.x - p.x, dy = pad.y - p.y, d = Math.hypot(dx, dy), min = PUCK_R + PAD_R;
    if (d < min && d > 1e-6) {
      const c = clampPad(i, { x: p.x + (dx / d) * min, y: p.y + (dy / d) * min });
      pad.x = c.x; pad.y = c.y;
    }
  }
}

/** Straight-line forecast of the puck (with side-wall bounces) until it reaches y = lineY; null if it won't. */
export function predictX(p: Puck, lineY: number, maxT = 2): { x: number; t: number } | null {
  if (Math.abs(p.vy) < 20) return null;
  const t = (lineY - p.y) / p.vy;
  if (t < 0 || t > maxT) return null;
  // reflect x into [R, W-R]
  const lo = PUCK_R, span = W - 2 * PUCK_R;
  let x = p.x + p.vx * t - lo;
  const m = ((x % (2 * span)) + 2 * span) % (2 * span);
  x = m > span ? 2 * span - m : m;
  return { x: x + lo, t };
}

export const GOAL_EDGES = { left: GOAL_L, right: GOAL_R };
