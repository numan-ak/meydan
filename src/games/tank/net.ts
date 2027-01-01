// Compact snapshots of a Tank world for online play (the same idea as Blast's net.ts). The host runs the game
// and sends one about 15 times a second; guests apply it, move shells and tanks along between snapshots and
// predict their own tank. Pure, no DOM.
import { DIRS, N, POWERS, advance, turn, type Fx, type TKind, type Tank, type World } from "./engine";

const TK: TKind[] = ["player", "basic", "fast", "gunner", "armour", "boss"];
export const INTENTS = ["", "base", "hunt", "flank", "guard", "wander", "dig", "dodge", "aim", "frozen", "spawn", "idle"];
const FXK: Fx["k"][] = ["boom", "big", "hit", "brick", "steel", "spark", "pick", "base", "fire", "titan", "rage"];

export interface Snap {
  /** time ×10, phase, phase timer ×10, stage, round, mode (0 co-op, 1 versus), endless */
  t: number; ph: number; pt: number; st: number; rd: number; md: number; en: number;
  /** grid (digits), only when it changed lately or in a full snapshot; and its version */
  g?: string; gv: number;
  /** tanks: id, kind, team, seat, x×100, y×100, dir, hp, flags, power, intent, lives, target, kills, max hp, rage */
  k: number[][];
  /** shells: x×100, y×100, dir, team, owner, speed */
  b: number[];
  /** power-ups: kind, x, y, time ×10 */
  p: number[];
  /** base: 1 alive, 0 lost, -1 none; fort and freeze ×10; enemies still to come */
  bs: number;
  /** night stage (1), titans this stage (newer hosts only) */
  ni?: number; bo?: number; fo: number; fz: number; ft: number; q: number;
  /** per seat: score, kills by kind (4 each), wins */
  sc: number[]; tl: number[]; w: number[]; rw: number; mw: number;
  /** recent effects: id, kind, x×10, y×10, c */
  fx: number[];
}

export function snapshot(w: World, withGrid: boolean, fxSince: number): Snap {
  const s: Snap = {
    t: Math.round(w.time * 10), ph: w.phase, pt: Math.round(w.phaseT * 10), st: w.stage, rd: w.round, md: w.mode === "coop" ? 0 : 1, en: w.endless ? 1 : 0,
    gv: w.gridVer, k: [], b: [], p: [], bs: w.base ? (w.base.alive ? 1 : 0) : -1, fo: Math.round(w.fort * 10), fz: Math.round(w.freeze * 10), ft: w.freezeTeam, q: w.queue.length,
    sc: w.score.slice(), tl: w.tally.flat(), w: w.wins.slice(), rw: w.roundWinner, mw: w.matchWinner, fx: [], ni: w.night ? 1 : 0, bo: w.boss,
  };
  if (withGrid) s.g = Array.from(w.grid).join("");
  for (const t of w.tanks) {
    const flags = (t.alive ? 1 : 0) | (t.shield > 0 ? 2 : 0) | (t.frozen > 0 ? 4 : 0) | (t.carrier ? 8 : 0) | (t.spawn > 0 ? 16 : 0) | (t.moving ? 32 : 0) | (t.human ? 64 : 0);
    s.k.push([t.id, TK.indexOf(t.kind), t.team, t.seat, Math.round(t.x * 100), Math.round(t.y * 100), t.dir, t.hp, flags, t.power, Math.max(0, INTENTS.indexOf(t.intent)), t.lives, t.target, t.kills, t.maxHp, t.rage ? 1 : 0]);
  }
  for (const b of w.bullets) s.b.push(Math.round(b.x * 100), Math.round(b.y * 100), b.dir, b.team, b.owner, Math.round(b.speed));
  for (const p of w.powers) s.p.push(POWERS.indexOf(p.kind), p.x, p.y, Math.round(p.t * 10));
  for (const f of w.fx) if (f.id > fxSince) s.fx.push(f.id, FXK.indexOf(f.k), Math.round(f.x * 10), Math.round(f.y * 10), f.c);
  return s;
}

/** Applies a snapshot to a guest's world. Returns the new effects. `keep` is the guest's own (predicted) tank id. */
export function applySnapshot(w: World, s: Snap, lastFx: number): Fx[] {
  if (s.g && s.g.length === N * N) { for (let i = 0; i < s.g.length; i++) w.grid[i] = s.g.charCodeAt(i) - 48; w.gridVer = s.gv; }
  w.time = s.t / 10; w.phase = s.ph; w.phaseT = s.pt / 10; w.stage = s.st; w.round = s.rd; w.mode = s.md ? "versus" : "coop"; w.endless = !!s.en;
  w.base = s.bs < 0 ? null : { alive: s.bs === 1 };
  w.fort = s.fo / 10; w.freeze = s.fz / 10; w.freezeTeam = s.ft; w.night = !!s.ni; w.boss = s.bo ?? 0;
  w.queue = Array(s.q).fill("basic");
  w.score = s.sc.slice(); w.tally = [0, 1, 2, 3].map((i) => s.tl.slice(i * 4, i * 4 + 4)); w.wins = s.w.slice(); w.roundWinner = s.rw; w.matchWinner = s.mw;
  const old = new Map(w.tanks.map((t) => [t.id, t]));
  w.tanks = s.k.map((v) => {
    const t: Tank = old.get(v[0]) ?? {
      id: v[0], kind: "basic", team: 0, seat: -1, human: false, x: 0, y: 0, dir: 0, hp: 1, alive: true, power: 0, shield: 0, frozen: 0, spawn: 0, carrier: false, reload: 0,
      lives: 0, respawn: 0, want: -1, lim: Infinity, fire: false, moving: false, odo: 0, slide: 0, kills: 0, maxHp: 1, sp: 0, rage: false, role: "", intent: "", target: -1, path: [], goal: -1, think: 0, aimT: 0, stuck: 0, level: w.level, avoid: -1,
    };
    const nx = v[4] / 100, ny = v[5] / 100;
    if (t.moving || (v[8] & 32)) t.odo += Math.abs(nx - t.x) + Math.abs(ny - t.y);
    t.kind = TK[v[1]] ?? "basic"; t.team = v[2]; t.seat = v[3]; t.x = nx; t.y = ny; t.dir = v[6]; t.hp = v[7];
    const f = v[8];
    t.alive = !!(f & 1); t.shield = f & 2 ? 1 : 0; t.frozen = f & 4 ? 1 : 0; t.carrier = !!(f & 8); t.spawn = f & 16 ? 0.5 : 0; t.moving = !!(f & 32); t.human = !!(f & 64);
    t.power = v[9]; t.intent = INTENTS[v[10]] ?? ""; t.lives = v[11]; t.target = v[12]; t.kills = v[13]; t.maxHp = v[14] ?? t.hp; t.rage = v[15] === 1;
    return t;
  });
  w.bullets = [];
  for (let i = 0; i + 5 < s.b.length; i += 6) w.bullets.push({ id: i, x: s.b[i] / 100, y: s.b[i + 1] / 100, dir: s.b[i + 2], team: s.b[i + 3], owner: s.b[i + 4], speed: s.b[i + 5], steel: false });
  w.powers = [];
  for (let i = 0; i + 3 < s.p.length; i += 4) w.powers.push({ kind: POWERS[s.p[i]] ?? "star", x: s.p[i + 1], y: s.p[i + 2], t: s.p[i + 3] / 10 });
  const fresh: Fx[] = [];
  for (let i = 0; i + 4 < s.fx.length; i += 5) if (s.fx[i] > lastFx) fresh.push({ id: s.fx[i], k: FXK[s.fx[i + 1]] ?? "spark", x: s.fx[i + 2] / 10, y: s.fx[i + 3] / 10, c: s.fx[i + 4] });
  return fresh;
}

/** Between snapshots shells fly on (they stop at the edge; the host decides what they hit). */
export function guestTick(w: World, dt: number): void {
  w.time += dt;
  for (const b of w.bullets) { b.x += DIRS[b.dir][0] * b.speed * dt; b.y += DIRS[b.dir][1] * b.speed * dt; }
  w.bullets = w.bullets.filter((b) => b.x > -1 && b.y > -1 && b.x < N + 1 && b.y < N + 1);
}

/** Moves the guest's own tank right away, so the controls answer at once; the host corrects it if they drift. */
export function predict(w: World, me: Tank, dir: number, dt: number): void {
  me.moving = false;
  if (!me.alive || me.spawn > 0 || me.frozen > 0 || dir < 0 || w.phase !== 1) return;
  if (w.freeze > 0 && me.team !== w.freezeTeam && w.mode === "versus") return;
  if (dir !== me.dir) turn(w, me, dir);
  const m = advance(w, me, 6 * dt);
  if (m > 0) { me.moving = true; me.odo += m; }
}

/** A guest's input: held direction (0 none, 1-4 up, right, down, left), fire presses so far, fire held. */
export interface Input { d: number; f: number; h: number }
export const readInput = (x: unknown): Input | null => {
  const o = x as Partial<Input> | null;
  if (!o || typeof o.d !== "number" || typeof o.f !== "number") return null;
  return { d: Math.max(0, Math.min(4, Math.floor(o.d))), f: Math.max(0, Math.floor(o.f)), h: o.h ? 1 : 0 };
};
