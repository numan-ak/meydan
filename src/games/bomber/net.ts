// Compact snapshots of a Blast world for online play. The host runs the game and sends a snapshot
// 15 times a second; guests apply it and only move things along between snapshots. Pure, no DOM.
import { GW, GH, T, moveAgents, refreshDanger, type Power, type World } from "./game";

const POW: Power[] = ["bomb", "range", "speed", "kick"];
export const INTENTS = ["", "flee", "attack", "bomb", "power", "hunt", "dig", "wait"];

export interface Snap {
  /** time ×10 */ t: number;
  /** grid as a string of 0/1/2, only when it changed lately or in a full snapshot */ g?: string;
  /** grid version */ gv: number;
  /** power-ups: cell, kind, cell, kind… */ p: number[];
  /** agents: x×100, y×100, tx, ty, alive, bombs, range, speed×10, intent, kills, kick */ a: number[][];
  /** bombs: x, y, fuse×100, range, owner… */ b: number[];
  /** flames: cell, time×100, owner… */ f: number[];
  /** closing arena: cells done, next fall ×10 */ sh: number; nf: number;
}

export function snapshot(w: World, withGrid: boolean): Snap {
  const s: Snap = {
    t: Math.round(w.time * 10), gv: w.gridVer, p: [], a: [], b: [], f: [], sh: w.shrunk, nf: Math.round(w.nextFall * 10),
  };
  if (withGrid) s.g = Array.from(w.grid).join("");
  for (const [c, k] of w.power) if (w.grid[c] === T.Empty) s.p.push(c, POW.indexOf(k));
  s.a = w.agents.map((a) => [Math.round(a.x * 100), Math.round(a.y * 100), a.tx, a.ty, a.alive ? 1 : 0, a.bombs, a.range, Math.round(a.speed * 10), Math.max(0, INTENTS.indexOf(a.intent)), a.kills, a.kick ? 1 : 0]);
  for (const b of w.bombs) s.b.push(b.x, b.y, Math.round(b.t * 100), b.range, b.owner);
  for (const f of w.flames) s.f.push(f.cell, Math.round(f.t * 100), f.owner ?? -1);
  return s;
}

/** Applies a host snapshot to a guest's world. Returns false if the grid is out of date (wait for a full one). */
export function applySnapshot(w: World, s: Snap): boolean {
  if (s.g && s.g.length === GW * GH) { for (let i = 0; i < s.g.length; i++) w.grid[i] = s.g.charCodeAt(i) - 48; w.gridVer = s.gv; }
  w.time = s.t / 10;
  w.shrunk = s.sh; w.nextFall = s.nf / 10;
  w.power = new Map();
  for (let i = 0; i + 1 < s.p.length; i += 2) w.power.set(s.p[i], POW[s.p[i + 1]] ?? "bomb");
  s.a.forEach((v, i) => {
    const a = w.agents[i];
    if (!a) return;
    [a.x, a.y, a.tx, a.ty] = [v[0] / 100, v[1] / 100, v[2], v[3]];
    a.alive = !!v[4]; a.bombs = v[5]; a.range = v[6]; a.speed = v[7] / 10; a.intent = INTENTS[v[8]] ?? ""; a.kills = v[9]; a.kick = !!v[10];
  });
  w.bombs = [];
  for (let i = 0; i + 4 < s.b.length; i += 5) w.bombs.push({ x: s.b[i], y: s.b[i + 1], t: s.b[i + 2] / 100, range: s.b[i + 3], owner: s.b[i + 4] });
  w.flames = [];
  for (let i = 0; i + 2 < s.f.length; i += 3) w.flames.push({ cell: s.f[i], t: s.f[i + 1] / 100, owner: s.f[i + 2] });
  refreshDanger(w);
  return w.gridVer === s.gv;
}

/** Between snapshots a guest moves agents on and counts fuses down; only the host decides what happens. */
export function guestTick(w: World, dt: number, steer?: (a: World["agents"][number]) => number): void {
  w.time += dt;
  moveAgents(w, dt, steer);
  for (const b of w.bombs) b.t = Math.max(0, b.t - dt);
  w.flames = w.flames.filter((f) => (f.t -= dt) > 0);
}

/** A guest's input: held direction (0 none, 1-4 = up, right, down, left), a bomb-press counter, and the cell the
 * guest saw itself on at the last press (optional; older clients don't send it). */
export interface Input { d: number; b: number; c?: number }
export const readInput = (x: unknown): Input | null => {
  const o = x as Partial<Input> | null;
  if (!o || typeof o.d !== "number" || typeof o.b !== "number") return null;
  const c = typeof o.c === "number" && o.c >= 0 && o.c < GW * GH ? Math.floor(o.c) : undefined;
  return { d: Math.max(0, Math.min(4, Math.floor(o.d))), b: Math.max(0, Math.floor(o.b)), c };
};
