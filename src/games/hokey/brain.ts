// The hockey AI: tabular Q-learning over a small, readable state, choosing between six moves.
// Pure, no DOM. Used by the page (live learning against you), by the worker (self-play) and by tests.
//
// State (seen from the AI's own end, so both sides share one table): which of 5 × 8 table cells the puck is
// in, how it moves (still, coming at me slowly or fast, going away, drifting sideways) and where my paddle is
// (beaten: the puck is between it and my goal; goal-side but off to one side; goal-side and in line).
// 5·8·5·3 = 600 states.
// Actions are moves a player would name ("guard the goal", "block", "shoot straight", "bank off the left
// wall"...). A small hand-written controller turns the chosen move into a paddle target; what the AI learns
// is WHEN each move pays off. It decides about 10 times a second and learns after every point.
import { DT, GOAL, H, PAD_R, PUCK_R, W, clamp, newWorld, predictX, serve, step, type Events, type Puck, type Vec, type World } from "./engine";

export const NX = 5, NY = 8, NV = 5, NB = 3;
export const STATES = NX * NY * NV * NB;
export const ACTIONS = 10;
export const A = { POST_L: 0, GOAL: 1, POST_R: 2, WING_L: 3, WING_R: 4, BLOCK: 5, SHOOT: 6, BANK_L: 7, BANK_R: 8, RUSH: 9 } as const;
/** Fixed spots for the positional moves (in the side's own view). */
const SPOTS: Vec[] = [{ x: W / 2 - 62, y: H - 66 }, { x: W / 2, y: H - 56 }, { x: W / 2 + 62, y: H - 66 }, { x: W * 0.24, y: H * 0.7 }, { x: W * 0.76, y: H * 0.7 }];
/** a decision every 0.1 s on average: never sooner than MIN_GAP steps, never later than MAX_GAP */
export const DECIDE = 12, MIN_GAP = 6, MAX_GAP = 30;
export const GAMMA = 0.96, ALPHA = 0.02;
/** one point is cut off after this many steps */
export const POINT_STEPS = 1500;

/** q: the value table; n: how often each (state, move) was tried; episodes: training points played */
export interface Brain { q: Float32Array; n: Uint16Array; episodes: number }
export const newBrain = (): Brain => ({ q: new Float32Array(STATES * ACTIONS), n: new Uint16Array(STATES * ACTIONS), episodes: 0 });

/** The world as seen by `side`: side 1's view is the table turned 180°, so "my goal" is always at the bottom. */
export interface View { px: number; py: number; vx: number; vy: number; mx: number; my: number; ox: number; oy: number; err?: number }
export function view(w: World, side: number, seen?: Puck): View {
  const p = seen ?? w.puck, me = w.pads[side], op = w.pads[1 - side];
  if (side === 0) return { px: p.x, py: p.y, vx: p.vx, vy: p.vy, mx: me.x, my: me.y, ox: op.x, oy: op.y };
  return { px: W - p.x, py: H - p.y, vx: -p.vx, vy: -p.vy, mx: W - me.x, my: H - me.y, ox: W - op.x, oy: H - op.y };
}
/** Back from a side's view to table coordinates. */
export const toWorld = (side: number, v: Vec): Vec => (side === 0 ? v : { x: W - v.x, y: H - v.y });

export function velBin(v: View): number {
  const sp = Math.hypot(v.vx, v.vy);
  if (sp < 80) return 0;
  if (v.vy > 80) return v.vy > 520 ? 2 : 1;
  if (v.vy < -80) return 3;
  return 4;
}
export function encode(v: View): number {
  const cx = clamp(Math.floor((v.px / W) * NX), 0, NX - 1);
  const cy = clamp(Math.floor((v.py / H) * NY), 0, NY - 1);
  // 0: the puck is between me and my goal (danger), 1: I'm goal-side but off to one side, 2: goal-side and in line
  const b = v.my < v.py + 10 ? 0 : Math.abs(v.mx - v.px) > 46 ? 1 : 2;
  return ((cy * NX + cx) * NV + velBin(v)) * NB + b;
}

/** The move's paddle target, in the side's own view (goal at the bottom). */
export function target(a: number, v: View): Vec {
  const lead = Math.min(0.22, Math.hypot(v.px - v.mx, v.py - v.my) / 1400);
  let lx = v.px + v.vx * lead, ly = v.py + v.vy * lead;
  lx = clamp(lx, PUCK_R, W - PUCK_R); ly = clamp(ly, PUCK_R, H - PUCK_R);
  switch (a) {
    case A.POST_L: case A.GOAL: case A.POST_R: case A.WING_L: case A.WING_R:
      return SPOTS[a];
    case A.BLOCK: {
      const line = H - 150;
      const pr = v.vy > 60 && v.py < line ? predictX({ x: v.px, y: v.py, vx: v.vx, vy: v.vy }, line, 1.5) : null;
      if (pr) return { x: pr.x + (v.err ?? 0) * pr.t, y: line };
      // between the puck and the middle of my goal
      const gx = W / 2, gy = H;
      const k = 0.42;
      return { x: v.px + (gx - v.px) * k, y: Math.max(H / 2 + 20, v.py + (gy - v.py) * k) };
    }
    case A.SHOOT: case A.BANK_L: case A.BANK_R: {
      // aim at the open side of the goal, away from the other paddle (banks: its mirror image in the wall)
      const gx = W / 2 + (v.ox > W / 2 ? -1 : 1) * GOAL * 0.28;
      const aimX = a === A.SHOOT ? gx : a === A.BANK_L ? -gx : 2 * W - gx;
      let dx = aimX - lx, dy = -ly; // aim at (aimX, 0)
      const l = Math.hypot(dx, dy) || 1; dx /= l; dy /= l;
      const reach = PUCK_R + PAD_R;
      const stage = { x: lx - dx * (reach + 22), y: ly - dy * (reach + 22) };
      if (v.py < H / 2 - reach) return { x: stage.x, y: H / 2 + 30 }; // puck over there: wait at the line
      // am I behind the puck along the aim line?
      const rx = v.mx - lx, ry = v.my - ly;
      const along = rx * dx + ry * dy, side = Math.abs(rx * -dy + ry * dx);
      if (along < -reach * 0.7 && side < 20) return { x: lx + dx * 70, y: ly + dy * 70 };
      // don't walk through the puck on the way round (that knocks it into my own goal): go past its side
      const sx = stage.x - v.mx, sy = stage.y - v.my, sl = sx * sx + sy * sy || 1;
      const u = clamp(((lx - v.mx) * sx + (ly - v.my) * sy) / sl, 0, 1);
      if (Math.hypot(v.mx + sx * u - lx, v.my + sy * u - ly) < reach + 6 && along > -reach) {
        const px = -dy, py = dx, sgn = (v.mx - lx) * px + (v.my - ly) * py >= 0 ? 1 : -1;
        return { x: lx + px * sgn * (reach + 26) - dx * 10, y: ly + py * sgn * (reach + 26) - dy * 10 };
      }
      return stage;
    }
    default: // RUSH: straight at the puck
      return { x: lx, y: ly + 6 };
  }
}

/** The hand-written benchmark player the learning curve is measured against. */
export function scripted(v: View): number {
  if (v.py < H / 2 || v.vy > 120) return A.BLOCK;
  return A.SHOOT;
}

export function argmax(q: Float32Array, s: number, rand: () => number): number {
  let best = -Infinity, pick = 0, ties = 0;
  for (let a = 0; a < ACTIONS; a++) {
    const x = q[s * ACTIONS + a];
    if (x > best + 1e-9) { best = x; pick = a; ties = 1; }
    else if (Math.abs(x - best) <= 1e-9 && rand() * ++ties < 1) pick = a;
  }
  return pick;
}
export const maxQ = (q: Float32Array, s: number): number => { let m = -Infinity; for (let a = 0; a < ACTIONS; a++) m = Math.max(m, q[s * ACTIONS + a]); return m; };
/** Exploration rate after this many training points. */
export const epsilon = (episodes: number): number => Math.max(0.05, 0.9 / (1 + episodes / 150));

/**
 * One learning player: picks moves, remembers them, and when the point ends (a goal, or time is up) walks
 * back through its moves and nudges each move's value toward what actually followed (every-visit Monte Carlo
 * control: sturdier than one-step Q-learning when the state can't see everything, as here).
 * It decides when the state changes (at most every MIN_GAP steps) or after MAX_GAP steps at the latest.
 */
export class Agent {
  s = -1; a = 0; r = 0; k = 0; explored = false; hold = 0;
  /** a personality: added to the learnt values when choosing (not when learning) */
  bias: number[] | null = null;
  lastQ: number[] = [];
  /** this point's moves: state, move, reward after it, steps it lasted */
  trail: number[] = [];
  constructor(public brain: Brain, public side: number, public learn: boolean, public eps: () => number, public rand: () => number) {}
  /** Should it pick a new move now? */
  due(v: View): boolean {
    if (this.s < 0 || this.k >= MAX_GAP) return true;
    return this.k >= MIN_GAP && encode(v) !== this.s;
  }
  /** Pick the next move. */
  decide(v: View): number {
    const s = encode(v);
    this.close();
    const q = this.brain.q;
    this.lastQ = Array.from(q.subarray(s * ACTIONS, s * ACTIONS + ACTIONS));
    if (this.hold > 0) { this.hold--; }
    else if (this.rand() < this.eps()) { this.a = Math.floor(this.rand() * ACTIONS); this.explored = true; this.hold = 1; }
    else if (this.bias) {
      let best = -Infinity;
      for (let i = 0; i < ACTIONS; i++) { const v = q[s * ACTIONS + i] + this.bias[i]; if (v > best) { best = v; this.a = i; } }
      this.explored = false;
    } else { this.a = argmax(q, s, this.rand); this.explored = false; }
    this.s = s;
    return this.a;
  }
  private close(): void {
    if (this.s >= 0 && this.learn) this.trail.push(this.s, this.a, this.r, this.k);
    this.r = 0; this.k = 0;
  }
  /** Rewards from one physics step (call every step). */
  reward(e: Events): void {
    this.k++;
    if (e.goal === this.side) this.r += Math.pow(GAMMA, this.k / DECIDE);
    else if (e.goal === 1 - this.side) this.r -= Math.pow(GAMMA, this.k / DECIDE);
  }
  /** Drops this point's moves without learning from them (a match was abandoned). */
  forget(): void { this.trail = []; this.s = -1; this.r = 0; this.k = 0; this.hold = 0; }
  /** The point is over: learn from it. Returns the number of moves learnt from. */
  end(): number {
    this.close();
    const t = this.trail, q = this.brain.q, n = this.brain.n;
    let g = 0;
    for (let i = t.length - 4; i >= 0; i -= 4) {
      g = t[i + 2] + Math.pow(GAMMA, t[i + 3] / DECIDE) * g;
      const j = t[i] * ACTIONS + t[i + 1];
      if (n[j] < 65535) n[j]++;
      // the step size shrinks as a (state, move) pair is tried more often, down to ALPHA
      q[j] += Math.max(ALPHA, 1 / (1 + n[j] / 3)) * (g - q[j]);
    }
    const moves = t.length / 4;
    this.trail = []; this.s = -1; this.hold = 0;
    return moves;
  }
}

/** Starts a training point: random server, sometimes a puck already flying somewhere. */
export function trainServe(w: World, rand: () => number): void {
  serve(w, rand() < 0.5 ? 0 : 1, (rand() - 0.5) * 140);
  if (rand() < 0.6) {
    w.puck.x = PUCK_R + rand() * (W - 2 * PUCK_R);
    w.puck.y = H * (0.2 + rand() * 0.6);
    const ang = rand() * Math.PI * 2, sp = 200 + rand() * 1100;
    w.puck.vx = Math.cos(ang) * sp; w.puck.vy = Math.sin(ang) * sp;
  }
  w.pads[0].x = W / 2 + (rand() - 0.5) * 200; w.pads[1].x = W / 2 + (rand() - 0.5) * 200;
}

/** A paddle's physical limits: top speed, acceleration and how late it sees the puck (steps). */
export interface Body { speed: number; acc: number; delay: number; err: number }
export const BODY: Body = { speed: 900, acc: 5500, delay: 10, err: 350 };

/** What a player has seen: the puck as it was `delay` steps ago (reaction time). */
export class Eyes {
  private buf: Puck[] = [];
  constructor(public delay: number) {}
  reset(p: Puck): void { this.buf = [{ ...p }]; }
  push(p: Puck): void { this.buf.push({ ...p }); if (this.buf.length > this.delay + 1) this.buf.shift(); }
  get seen(): Puck { return this.buf[0]; }
}

export interface PointResult { winner: number; steps: number; reward: [number, number] }

type Player = Agent | ((v: View) => number);
/** Plays one point between two deciders. A decider is an Agent, or a fixed function of the view. */
export function playPoint(w: World, players: [Player, Player], bodies: [Body, Body], rand: () => number): PointResult {
  trainServe(w, rand);
  w.score = [0, 0];
  const eyes = [new Eyes(bodies[0].delay), new Eyes(bodies[1].delay)];
  eyes[0].reset(w.puck); eyes[1].reset(w.puck);
  const acts = [0, 0], errs = [0, 0], since = [DECIDE, DECIDE];
  const tot: [number, number] = [0, 0];
  const e: Events = { hits: [], walls: [], goal: -1 };
  const speeds: [number, number] = [bodies[0].speed, bodies[1].speed], accs: [number, number] = [bodies[0].acc, bodies[1].acc];
  const vs: View[] = [view(w, 0), view(w, 1)];
  for (let t = 0; t < POINT_STEPS; t++) {
    for (let i = 0; i < 2; i++) {
      const p = players[i], v = view(w, i, eyes[i].seen);
      if (p instanceof Agent ? p.due(v) : since[i] >= DECIDE) {
        acts[i] = p instanceof Agent ? p.decide(v) : p(v);
        errs[i] = (rand() * 2 - 1) * bodies[i].err;
        since[i] = 0;
      }
      since[i]++;
      v.err = errs[i];
      vs[i] = v;
    }
    const tg: [Vec, Vec] = [toWorld(0, target(acts[0], vs[0])), toWorld(1, target(acts[1], vs[1]))];
    e.hits.length = 0; e.walls.length = 0; e.goal = -1;
    step(w, tg, speeds, e, accs);
    eyes[0].push(w.puck); eyes[1].push(w.puck);
    for (let i = 0; i < 2; i++) { const p = players[i]; if (p instanceof Agent) { const r0 = p.r; p.reward(e); tot[i] += p.r - r0; } }
    if (e.goal >= 0) {
      for (const p of players) if (p instanceof Agent) p.end();
      return { winner: e.goal, steps: t + 1, reward: tot };
    }
  }
  for (const p of players) if (p instanceof Agent) p.end();
  return { winner: -1, steps: POINT_STEPS, reward: tot };
}

export interface TrainResult { episodes: number; avgReward: number; winVsBench: number; points: number; goals: number }

/** Self-play: both paddles use (and teach) the same table; every fourth point is against the benchmark bot. */
export function train(brain: Brain, n: number, rand: () => number, exam = 16, body = BODY): TrainResult {
  const w = newWorld();
  const eps = () => epsilon(brain.episodes);
  let sum = 0, goals = 0;
  for (let i = 0; i < n; i++) {
    const me = brain.episodes % 2;
    const ag = new Agent(brain, me, true, eps, rand);
    const opp: Player = brain.episodes % 4 === 3 ? scripted : new Agent(brain, 1 - me, true, eps, rand);
    const r = playPoint(w, me === 0 ? [ag, opp] : [opp, ag], [body, body], rand);
    sum += r.reward[me];
    if (r.winner >= 0) goals++;
    brain.episodes++;
  }
  return { episodes: brain.episodes, avgReward: n ? sum / n : 0, winVsBench: exam ? examine(brain, exam, rand, body) : 0, points: n, goals };
}

/** Share of decided points the greedy policy wins against the scripted benchmark (0..1). */
export function examine(brain: Brain, n: number, rand: () => number, body = BODY): number {
  const w = newWorld();
  let won = 0, decided = 0;
  for (let i = 0; i < n; i++) {
    const me = i % 2;
    const ag = new Agent(brain, me, false, () => 0, rand);
    const players: [Player, Player] = me === 0 ? [ag, scripted] : [scripted, ag];
    const r = playPoint(w, players, [body, body], rand);
    if (r.winner >= 0) { decided++; if (r.winner === me) won++; }
  }
  return decided ? won / decided : 0.5;
}

// ---------- storage: the table as base64 of int8 (×1/100) ----------
export function packQ(q: Float32Array): string {
  const b = new Uint8Array(q.length);
  for (let i = 0; i < q.length; i++) b[i] = (clamp(Math.round(q[i] * 100), -127, 127) + 256) & 255;
  let s = "";
  for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]);
  return btoa(s);
}
export function unpackQ(s: string): Float32Array {
  const raw = atob(s), q = new Float32Array(STATES * ACTIONS);
  for (let i = 0; i < Math.min(raw.length, q.length); i++) { const v = raw.charCodeAt(i); q[i] = (v > 127 ? v - 256 : v) / 100; }
  return q;
}

/** Value of the puck being in each cell (best move, averaged over motion), from the AI's end: NY rows × NX. */
export function heat(q: Float32Array, visits?: Uint16Array): { v: number[]; seen: number[] } {
  // visits: per (state, move) counts
  const v: number[] = [], seen: number[] = [];
  for (let cy = 0; cy < NY; cy++) for (let cx = 0; cx < NX; cx++) {
    let s = 0, n = 0, vis = 0;
    for (let vb = 0; vb < NV; vb++) for (let b = 0; b < NB; b++) {
      const st = ((cy * NX + cx) * NV + vb) * NB + b;
      s += maxQ(q, st); n++;
      if (visits) for (let a = 0; a < ACTIONS; a++) vis += visits[st * ACTIONS + a];
    }
    v.push(s / n); seen.push(vis);
  }
  return { v, seen };
}

export { DT };
