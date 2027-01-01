// Gold Rush AI: the movement graph, the guards' pathfinding and the planner that plays a level by itself.
// Pure: no DOM. The planner replays the exact player rules from engine.ts tick by tick, so its plans hold.
import {
  BRICK, CLIMB, DEAD, FALL, H, IDLE, LADDER, N, OUT, TM, TRAPPED, W, WALK,
  canDig, canMove, cellOf, col, kind, passable, row, step, supported, tickHoles, tickPlayer,
  type Actor, type Env, type Hole, type Input, type Level, type World,
} from "./engine";

// ---------- a tiny binary heap ----------
class Heap {
  k: number[] = []; v: number[] = [];
  get size() { return this.k.length; }
  push(key: number, val: number) {
    const k = this.k, v = this.v;
    let i = k.length;
    k.push(key); v.push(val);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (k[p] <= key) break;
      k[i] = k[p]; v[i] = v[p]; i = p;
    }
    k[i] = key; v[i] = val;
  }
  pop(): number {
    const k = this.k, v = this.v, top = v[0], lk = k.pop()!, lv = v.pop()!;
    if (k.length) {
      let i = 0;
      const n = k.length;
      for (;;) {
        let c = 2 * i + 1;
        if (c >= n) break;
        if (c + 1 < n && k[c + 1] < k[c]) c++;
        if (k[c] >= lk) break;
        k[i] = k[c]; v[i] = v[c]; i = c;
      }
      k[i] = lk; v[i] = lv;
    }
    return top;
  }
}

// ---------- the movement graph ----------
export const E_WALK = 0, E_CLIMB = 1, E_FALL = 2;
export interface Edge { a: number; b: number; k: number }

/** Where an actor standing (or hanging) in c can go next, with the kind of each move. Falls are one-way. */
export function moves(env: Env, c: number, a?: Actor): [number, number][] {
  if (!supported(env, c, a)) return row(c) < H - 1 && passable(env, c + W) ? [[c + W, E_FALL]] : [];
  const out: [number, number][] = [];
  for (let d = 0; d < 4; d++) {
    const to = canMove(env, c, d);
    if (to < 0) continue;
    if (d === 2 && a && a.lift === to) continue;
    if (d === 1 || d === 3) out.push([to, E_WALK]);
    else out.push([to, kind(env, c) === LADDER || kind(env, to) === LADDER ? E_CLIMB : E_FALL]);
  }
  return out;
}
/** The whole graph (for the console overlay). Only cells an actor could ever be in are included. */
export function graph(env: Env): Edge[] {
  const out: Edge[] = [];
  for (let c = 0; c < N; c++) {
    if (!passable(env, c)) continue;
    for (const [b, k] of moves(env, c)) out.push({ a: c, b, k });
  }
  return out;
}

const gCost = (k: number) => (k === E_WALK ? TM.gWalk : k === E_CLIMB ? TM.gClimb : TM.gFall);

/** Dijkstra over the guard graph. Returns distances (ticks) and parents. */
export function dijkstra(env: Env, from: number, a: Actor | undefined, extra?: Float32Array): { dist: Float32Array; par: Int16Array } {
  const dist = new Float32Array(N).fill(Infinity), par = new Int16Array(N).fill(-1);
  const q = new Heap();
  dist[from] = 0;
  q.push(0, from);
  while (q.size) {
    const c = q.pop();
    const d0 = dist[c];
    for (const [b, k] of moves(env, c, c === from ? a : undefined)) {
      const d = d0 + gCost(k) + (extra ? extra[b] : 0);
      if (d < dist[b]) { dist[b] = d; par[b] = c; q.push(d, b); }
    }
  }
  return { dist, par };
}
function trace(par: Int16Array, from: number, to: number): number[] {
  const out: number[] = [];
  for (let c = to; c !== from && c >= 0; c = par[c]) out.push(c);
  out.reverse();
  return out;
}

// ---------- guards ----------
export const STYLES = [
  { tr: "Tazı", en: "Hound", noteTr: "doğrudan sana koşar", noteEn: "runs straight at you" },
  { tr: "Kesici", en: "Cutter", noteTr: "gideceğin yere koşar", noteEn: "heads where you are going" },
  { tr: "Sinsi", en: "Flanker", noteTr: "diğerlerinin yolundan kaçar, yandan gelir", noteEn: "avoids the others' routes, comes from the side" },
];

export interface GuardMind { target: number; reach: boolean; cost: number }
export const minds = new WeakMap<Actor, GuardMind>();

/** Where this guard aims: the player, or (Cutter) a few steps ahead of the player. */
function aim(w: World, g: Actor): number {
  const p = w.p, pc = cellOf(p);
  if (g.style !== 1) return pc;
  let c = p.to;
  if (p.act === WALK) {
    const d = p.face;
    for (let i = 0; i < 3; i++) {
      const n = c + d;
      if (col(n) !== col(c) + d || !passable(w, n) || !supported(w, n)) break;
      c = n;
    }
  }
  return c;
}

/** Plans a guard's route. Called by the engine whenever the guard stands at a cell. */
export function think(w: World, g: Actor): void {
  if (g.wait > 0) { g.wait--; return; }
  const extra = new Float32Array(N);
  for (const o of w.guards) {
    if (o === g || o.act === DEAD) continue;
    extra[o.c] += 40; extra[o.to] += 40;
    const pen = g.style === 2 ? 22 : 4;
    for (const c of o.path) extra[c] += pen;
  }
  const { dist, par } = dijkstra(w, g.c, g, extra);
  let target = aim(w, g), reach = dist[target] < Infinity;
  if (!reach && target !== cellOf(w.p)) { target = cellOf(w.p); reach = dist[target] < Infinity; }
  if (!reach) {
    // can't get to the player: get as close as possible, preferring its row
    const [px, py] = [col(target), row(target)];
    let best = g.c, bs = Infinity;
    for (let c = 0; c < N; c++) {
      if (dist[c] === Infinity) continue;
      const s = Math.abs(col(c) - px) * 10 + Math.abs(row(c) - py) * 30 + dist[c] * 0.05;
      if (s < bs) { bs = s; best = c; }
    }
    target = best;
  }
  g.path = target === g.c ? [] : trace(par, g.c, target);
  minds.set(g, { target, reach, cost: dist[target] });
  if (!g.path.length) g.wait = 8;
}

/** Earliest tick any guard could be in each cell (a lower bound: guards can't beat their shortest path). */
export function guardTimes(env: Env, guards: Actor[]): Float32Array {
  const t = new Float32Array(N).fill(Infinity);
  const q = new Heap();
  for (const g of guards) {
    let c = g.c, t0 = 0;
    if (g.act === DEAD) continue; // respawns somewhere else; ignored
    if (g.act === TRAPPED) t0 = g.wait + TM.out;
    else if (g.act === WALK || g.act === CLIMB || g.act === FALL || g.act === OUT) {
      // already partly there
      if (t[g.c] > 0) { t[g.c] = 0; q.push(0, g.c); }
      c = g.to; t0 = Math.max(0, g.dur - g.t);
    }
    if (t0 < t[c]) { t[c] = t0; q.push(t0, c); }
  }
  while (q.size) {
    const c = q.pop();
    const d0 = t[c];
    for (const [b, k] of moves(env, c)) {
      const d = d0 + gCost(k);
      if (d < t[b]) { t[b] = d; q.push(d, b); }
    }
  }
  return t;
}

// ---------- the planner ----------
/** Commands: 0 up, 1 right, 2 down, 3 left, 4 dig left, 5 dig right, 6 wait. */
export const CMD_INPUT: Input[] = [
  { dir: 0, dig: 0 }, { dir: 1, dig: 0 }, { dir: 2, dig: 0 }, { dir: 3, dig: 0 }, { dir: -1, dig: -1 }, { dir: -1, dig: 1 }, { dir: -1, dig: 0 },
];
const NONE: Input = { dir: -1, dig: 0 };
const WAIT = 20;

interface PS {
  p: Actor; holes: Hole[]; gold: number[]; // gold: bitmask words over the plan's gold list
  exit: boolean; t: number; prev: PS | null; seq: number[]; won: boolean;
  /** cells passed through by each primitive command of the last action (for drawing and checking the plan) */
  via: number[][];
}

export interface PlanCtx {
  tiles: Uint8Array;
  goldList: number[];
  goldIdx: Int16Array;
  /** gold held by guards: the exit can't open while any is out there */
  carried: number;
  /** guards the player may stand on (trapped ones), not moving during the plan */
  stand: Actor[];
  /** earliest guard arrival per cell (ticks from now) and the margin to keep */
  danger?: Float32Array;
  margin: number;
}

const hasGold = (g: number[], i: number) => (g[i >> 5] >>> (i & 31)) & 1;
const goldCount = (g: number[]) => { let n = 0; for (let v of g) { while (v) { v &= v - 1; n++; } } return n; };

function key(s: PS): string {
  let k = s.p.c + ":" + s.gold.join(".") + (s.exit ? "e" : "");
  // only holes near the player tell states apart; far ones close before they can matter much
  const px = col(s.p.c), py = row(s.p.c);
  const near = s.holes.filter((h) => Math.abs(col(h.c) - px) + Math.abs(row(h.c) - py) <= 4);
  if (near.length) k += ":" + near.map((h) => h.c * 8 + Math.min(7, (h.t / 120) | 0)).sort((a, b) => a - b).join(",");
  return k;
}

/** Applies one command from a decision point to the next one. Returns null if it does nothing or is fatal. */
function prim(ctx: PlanCtx, s: PS, cmd: number): PS | null {
  if (cmd === 6 && !s.holes.length) return null;
  const p: Actor = { ...s.p, path: [] };
  const env: Env = { tiles: ctx.tiles, holes: s.holes.map((h) => ({ c: h.c, t: h.t })), exit: s.exit, guards: ctx.stand };
  const gold = s.gold.slice();
  let exit = s.exit, t = s.t, won = false;
  const via: number[] = [];
  const goldAt = (c: number) => { const i = ctx.goldIdx[c]; return i >= 0 && !!hasGold(gold, i); };
  const take = (c: number) => {
    const i = ctx.goldIdx[c];
    if (i >= 0 && hasGold(gold, i)) {
      gold[i >> 5] &= ~(1 << (i & 31));
      if (!exit && ctx.carried === 0 && gold.every((v) => v === 0)) exit = env.exit = true;
    }
  };
  let first = true, n = 0;
  for (;;) {
    if (++n > 400) return null;
    const { closed } = tickHoles(env);
    t++;
    if (closed.length && closed.includes(cellOf(p)) && p.act !== FALL) return null;
    const inp = first ? CMD_INPUT[cmd] : NONE;
    const arrived = tickPlayer(env, p, inp, goldAt);
    if (first) {
      first = false;
      if (cmd !== 6 && p.act === IDLE) return null; // nothing happened
    }
    if (arrived >= 0) {
      via.push(arrived);
      take(arrived);
      if (ctx.danger && ctx.danger[arrived] - (t - startT) <= ctx.margin) return null;
      if (exit && row(arrived) === 0) { won = true; break; }
    }
    if (cmd === 6 && n < WAIT) continue;
    if (p.act === IDLE) break;
  }
  if (ctx.danger && ctx.danger[p.c] - (t - startT) <= ctx.margin) return null;
  return { p, holes: env.holes, gold, exit, t, prev: s, seq: [cmd], won, via: [via] };
}

/**
 * Planner actions: 0–3 move; 4/5 dig left/right and drop in; 6/7 the two-layer trench (dig ahead, step back,
 * dig, drop in, dig under the first hole from inside, drop again); 8 wait for holes to change.
 * Plain digging is only useful as part of these, which keeps the search small.
 */
export const ACTIONS = 9;
const TRENCH = (d: number) => { const dig = d < 0 ? 4 : 5, fw = d < 0 ? 3 : 1, bk = d < 0 ? 1 : 3; return [dig, bk, dig, fw, dig, fw]; };
function apply(ctx: PlanCtx, s: PS, a: number): PS | null {
  if (a < 4) {
    const n = prim(ctx, s, a);
    // never walk into a dug pit that has no way out (it closes on you)
    if (n && ctx.tiles[n.p.c] === BRICK && row(n.p.c) < H - 1) {
      const c = n.p.c, env: Env = { tiles: ctx.tiles, holes: n.holes, exit: n.exit, guards: ctx.stand };
      const out = (m: number) => ctx.tiles[m] !== BRICK && passable(env, m);
      if (!passable(env, c + W) && !(col(c) > 0 && out(c - 1)) && !(col(c) < W - 1 && out(c + 1)) && kind(env, c) !== LADDER) return null;
    }
    return n;
  }
  if (a === 8) return prim(ctx, s, 6);
  const d = a === 4 || a === 6 ? -1 : 1;
  const env: Env = { tiles: ctx.tiles, holes: s.holes, exit: s.exit, guards: ctx.stand };
  let seq: number[];
  if (a < 6) {
    if (!usefulDig(env, s.p.c, d)) return null;
    seq = [d < 0 ? 4 : 5, d < 0 ? 3 : 1];
  } else {
    const b = s.p.c + d + 2 * W;
    if (row(b) >= H - 1 || ctx.tiles[b] !== BRICK || ctx.tiles[b - W] !== BRICK) return null;
    if (!passable(env, b + W) && !(col(b) > 0 && passable(env, b - 1)) && !(col(b) < W - 1 && passable(env, b + 1))) return null;
    seq = TRENCH(d);
  }
  let x: PS | null = s;
  const via: number[][] = [];
  for (const c of seq) {
    x = prim(ctx, x, c);
    if (!x) return null;
    via.push(x.via[0]);
  }
  return { ...x!, prev: s, seq, via };
}
/** Digging only matters to the planner where it opens a way: down through one or two layers, or into a side passage. */
function usefulDig(env: Env, c: number, d: number): boolean {
  const t = c + d + W, b = t + W;
  if (row(t) >= H - 1) return false;
  if (passable(env, b)) return true;
  const side = (n: number) => env.tiles[n] !== BRICK && passable(env, n);
  if ((col(t) > 0 && side(t - 1)) || (col(t) < W - 1 && side(t + 1))) return true;
  return env.tiles[b] === BRICK && row(b) < H - 1 && passable(env, b + W);
}
// apply() measures danger from the start of the current search
let startT = 0;

export interface SearchOut { goals: PS[]; nodes: number; explored: PS[] }

/** Dijkstra over planner states by time, from s until `goal` (not expanded further) or the budget runs out. */
function search(ctx: PlanCtx, s0: PS, goal: (s: PS) => boolean, maxGoals: number, budget: number, keepExplored = false): SearchOut {
  startT = s0.t;
  const seen = new Set<string>([key(s0)]);
  const all: PS[] = [s0];
  const q = new Heap();
  q.push(s0.t, 0);
  const goals: PS[] = [];
  const goalMasks = new Set<string>();
  let nodes = 0;
  while (q.size && nodes < budget && (maxGoals === 0 || goals.length < maxGoals)) {
    const s = all[q.pop()];
    nodes++;
    for (let a = 0; a < ACTIONS; a++) {
      const n = apply(ctx, s, a);
      if (!n) continue;
      const k = key(n);
      if (seen.has(k)) continue;
      seen.add(k);
      if (goal(n)) {
        const gk = n.gold.join(".") + (n.won ? "w" : "");
        if (!goalMasks.has(gk)) { goalMasks.add(gk); goals.push(n); }
        continue;
      }
      all.push(n);
      q.push(n.t, all.length - 1);
    }
  }
  goals.sort((a, b) => a.t - b.t);
  return { goals, nodes, explored: keepExplored ? all : [] };
}

function ctxFor(tiles: Uint8Array, gold: number[]): PlanCtx {
  const goldIdx = new Int16Array(N).fill(-1);
  gold.forEach((c, i) => (goldIdx[c] = i));
  return { tiles, goldList: gold, goldIdx, carried: 0, stand: [], margin: 0 };
}
function maskAll(n: number): number[] {
  const m = new Array(Math.max(1, Math.ceil(n / 32))).fill(0);
  for (let i = 0; i < n; i++) m[i >> 5] |= 1 << (i & 31);
  return m;
}
function root(p: Actor, holes: Hole[], gold: number[], exit: boolean): PS {
  return { p: { ...p, path: [] }, holes: holes.map((h) => ({ ...h })), gold, exit, t: 0, prev: null, seq: [], won: false, via: [] };
}
export interface Step { cmd: number; via: number[] }
function unwind(s: PS): { cmds: number[]; cells: number[]; steps: Step[] } {
  const acts: PS[] = [];
  for (let x: PS | null = s; x && x.prev; x = x.prev) acts.push(x);
  acts.reverse();
  const steps: Step[] = [];
  for (const a of acts) a.seq.forEach((cmd, i) => steps.push({ cmd, via: a.via[i] ?? [] }));
  return { cmds: steps.map((x) => x.cmd), cells: steps.flatMap((x) => x.via), steps };
}

export interface Solution { ok: boolean; cmds: number[]; cells: number[]; ticks: number; nodes: number; why?: string }

/**
 * Solves a level without guards: is it completable? Greedy over the gold order (nearest first) with
 * backtracking to the next-nearest gold when a choice leads to a dead end.
 */
export function solve(lv: Level, budget = 400_000): Solution {
  if (lv.player < 0) return { ok: false, cmds: [], cells: [], ticks: 0, nodes: 0, why: "player" };
  if (!lv.gold.length) return { ok: false, cmds: [], cells: [], ticks: 0, nodes: 0, why: "gold" };
  const ctx = ctxFor(lv.tiles, lv.gold);
  const p: Actor = { c: lv.player, to: lv.player, t: 0, dur: 1, act: IDLE, face: 1, gold: -1, wait: 0, lift: -1, id: 0, style: 0, path: [], home: lv.player, stuck: 0 };
  let nodes = 0;
  const failed = new Set<string>();
  const rec = (s: PS, depth: number): PS | null => {
    if (nodes > budget) return null;
    const fk = s.p.c + ":" + s.gold.join(".");
    if (failed.has(fk)) return null;
    const left = goldCount(s.gold);
    if (left === 0) {
      const r = search(ctx, s, (n) => n.won, 1, 60_000);
      nodes += r.nodes;
      if (r.goals.length) return r.goals[0];
      failed.add(fk);
      return null;
    }
    const r = search(ctx, s, (n) => goldCount(n.gold) < left || n.won, 3, 60_000);
    nodes += r.nodes;
    for (const g of r.goals) {
      const out = rec(g, depth + 1);
      if (out) return out;
    }
    failed.add(fk);
    return null;
  };
  const s0 = root(p, [], maskAll(lv.gold.length), false);
  const end = rec(s0, 0);
  if (!end) return { ok: false, cmds: [], cells: [], ticks: 0, nodes, why: nodes > budget ? "budget" : "stuck" };
  const u = unwind(end);
  return { ok: true, cmds: u.cmds, cells: u.cells, ticks: end.t, nodes };
}

// ---------- the live solver (with guards) ----------
/** Earliest guard arrival per cell, ignoring guards that will stay stuck for a long time. */
export const dangerMap = (w: World): Float32Array => guardTimes(w, w.guards.filter((g) => !(g.act === TRAPPED && g.wait > 200)));
export interface Live {
  steps: Step[];
  mode: "gold" | "exit" | "trap" | "flee" | "bold" | "idle";
  cells: number[];
  target: number;
  nodes: number;
  danger: Float32Array;
}

/** Picks the next command for the AI player in the running game. */
export function livePlan(w: World, jitter: () => number = () => 0): Live {
  const gold: number[] = [];
  for (let c = 0; c < N; c++) if (w.gold[c]) gold.push(c);
  const carried = w.guards.filter((g) => g.gold >= 0 && g.act !== DEAD).length;
  const ctx = ctxFor(w.tiles, gold);
  ctx.carried = carried;
  ctx.stand = w.guards.filter((g) => g.act === TRAPPED && g.wait > 40).map((g) => ({ ...g, path: [] }));
  const danger = dangerMap(w);
  const s0 = root(w.p, w.holes, maskAll(gold.length), w.exit);
  const left = gold.length;
  const want = (n: PS) => n.won || (left > 0 && goldCount(n.gold) < left);
  let nodes = 0;
  const go = (mode: Live["mode"], s: PS): Live => {
    const u = unwind(s);
    return { steps: u.steps, mode, cells: u.cells, target: s.p.c, nodes, danger };
  };
  // a guard coming at us along our row: a hole in front of it (always worth it when it is close)
  const pc = w.p.c;
  const trap = (lo: number, hi: number): Live | null => {
    if (w.p.act !== IDLE) return null;
    for (const d of [-1, 1]) {
      if (!canDig(w, pc, d, (c) => !!w.gold[c])) continue;
      const near = w.guards.some((g) => {
        if (g.act === DEAD || g.act === TRAPPED || g.act === OUT) return false;
        const gc = cellOf(g), dx = col(gc) - col(pc);
        if (row(gc) !== row(pc) || Math.sign(dx) !== d || Math.abs(dx) < lo || Math.abs(dx) > hi) return false;
        for (let x = 1; x < Math.abs(dx); x++) if (!passable(w, pc + d * x)) return false;
        return true;
      });
      if (near) return { steps: [{ cmd: d < 0 ? 4 : 5, via: [] }], mode: "trap", cells: [pc + d + W], target: pc + d + W, nodes, danger };
    }
    return null;
  };
  // Candidates, best first; each is tried in a full simulation with the real guard AI and the first that
  // keeps us alive for a second and a half wins.
  const cands: Live[] = [];
  const close = trap(2, 3);
  if (close) cands.push(close);
  const far = trap(4, 7);
  if (far) cands.push(far);
  if (left > 0 || w.exit) {
    ctx.danger = danger; ctx.margin = 16;
    const r = search(ctx, s0, want, 3, 2000);
    nodes += r.nodes;
    for (const gl of r.goals) cands.push(go(w.exit ? "exit" : "gold", gl));
  }
  if (left > 0 || w.exit) {
    ctx.danger = undefined;
    const r2 = search(ctx, s0, want, 4, 1500);
    nodes += r2.nodes;
    for (const gl of r2.goals) cands.push(go("bold", gl));
  }
  ctx.danger = danger; ctx.margin = 2;
  const r = search(ctx, s0, () => false, 0, 700, true);
  nodes += r.nodes;
  const flee = r.explored.filter((x) => x.prev).map((x) => ({ x, sc: Math.min(danger[x.p.c] - (x.t - s0.t), 240) - (x.t - s0.t) * 0.05 + room(w, x.p.c) * 5 + jitter() * 40 }))
    .sort((a, b) => b.sc - a.sc);
  const seenT = new Set<number>();
  for (const f of flee) {
    if (seenT.has(f.x.p.c)) continue;
    seenT.add(f.x.p.c);
    cands.push(go("flee", f.x));
    if (seenT.size >= 5) break;
  }
  cands.push({ steps: [{ cmd: 6, via: [] }], mode: "idle", cells: [], target: pc, nodes, danger });
  let best = cands[cands.length - 1], bestT = -1;
  for (const c of cands) {
    const o = rollout(w, c.steps, HORIZON);
    if (!o.dead) { best = c; break; }
    if (o.t > bestT) { bestT = o.t; best = c; }
  }
  best.nodes = nodes;
  return best;
}

const HORIZON = 130;
/** How open a spot is: cells reachable within five moves (corners and pits score low). */
function room(env: Env, c: number): number {
  let front = [c], n = 0;
  const seen = new Set([c]);
  for (let d = 0; d < 5 && front.length; d++) {
    const next: number[] = [];
    for (const a of front) for (const [b] of moves(env, a)) if (!seen.has(b)) { seen.add(b); next.push(b); n++; }
    front = next;
  }
  return Math.min(n, 14);
}
/** A copy of the world the simulation can run ahead on. */
export function cloneWorld(w: World): World {
  return {
    ...w, holes: w.holes.map((x) => ({ ...x })), guards: w.guards.map((g) => ({ ...g, path: g.path.slice() })),
    gold: w.gold.slice(), gems: w.gems.slice(), p: { ...w.p, path: [] }, ev: [],
  };
}
/** Plays a plan ahead with the real rules and guard AI. */
export function rollout(w0: World, steps: Step[], horizon: number, reflexes = true): { dead: boolean; won: boolean; t: number } {
  const w = cloneWorld(w0);
  let i = 0, waitU = 0, dz: Float32Array | null = null;
  for (let t = 0; t < horizon; t++) {
    let inp = NONE;
    if (w.p.act === IDLE && w.tick >= waitU) {
      if (i < steps.length) {
        const st = steps[i++];
        if (st.cmd === 6) waitU = w.tick + WAIT; else inp = CMD_INPUT[st.cmd];
      } else if (!reflexes) return { dead: false, won: false, t };
      else inp = reflex(w, t % 24 === 0 || !dz ? (dz = dangerMap(w)) : dz);
    }
    step(w, inp, think);
    w.ev.length = 0;
    if (w.dead) return { dead: true, won: false, t };
    if (w.won) return { dead: false, won: true, t };
  }
  return { dead: false, won: false, t: horizon };
}
/** What the solver does by reflex once a plan runs out (models its next decisions in a rollout): trap a guard
 *  closing in along the row, else step to the neighbouring cell guards need longest to reach. */
function reflex(w: World, danger: Float32Array): Input {
  const pc = w.p.c;
  for (const d of [-1, 1]) {
    if (!canDig(w, pc, d, (c) => !!w.gold[c])) continue;
    for (const g of w.guards) {
      if (g.act === DEAD || g.act === TRAPPED || g.act === OUT) continue;
      const gc = cellOf(g), dx = col(gc) - col(pc);
      if (row(gc) === row(pc) && Math.sign(dx) === d && Math.abs(dx) >= 2 && Math.abs(dx) <= 3) return { dir: -1, dig: d };
    }
  }
  let best = -1, bv = danger[pc] + 4;
  for (const [to] of moves(w, pc, w.p)) {
    if (danger[to] > bv) { bv = danger[to]; best = to; }
  }
  if (best < 0) return NONE;
  const d = best - pc;
  return { dir: d === -W ? 0 : d === 1 ? 1 : d === W ? 2 : 3, dig: 0 };
}
/** Is the rest of the current plan still good? (cheap: one simulation) */
export const keepPlan = (w: World, steps: Step[]): boolean => steps.length > 0 && !rollout(w, steps, 60, false).dead;

