// Gold Rush (Altın Avcısı): the rules. A 28 × 16 tile grid; everything runs in fixed 60 Hz ticks so the
// game, the planner and races are deterministic. Pure: no DOM.
//
// Tiles: empty, brick (diggable), solid, ladder, bar (hand over hand), trap (looks like brick, you fall
// through), exit ladder (appears when all the gold is taken). Gold, the player and guards sit on empty cells.
// Movement is classic: no jumping; an actor that is not standing on something, holding a ladder or a bar falls.

export const W = 28, H = 16, N = W * H;

export const EMPTY = 0, BRICK = 1, SOLID = 2, LADDER = 3, BAR = 4, TRAP = 5, EXIT = 6;
/** Level text characters. */
export const CH = { ".": EMPTY, "#": BRICK, "=": SOLID, H: LADDER, "-": BAR, T: TRAP, S: EXIT } as const;

/** Timings in ticks (1/60 s). */
export const TM = {
  walk: 8, climb: 9, fall: 5, // player
  gWalk: 13, gClimb: 15, gFall: 7, // guards
  dig: 14, // the brick crumbles (player busy, the hole is not open yet)
  open: 330, // the hole stays open…
  fill: 45, // …then fills back in; whatever is inside at the end is crushed
  trap: 150, // a guard waits in a hole this long, then climbs out
  out: 22, // climbing out
  respawn: 80,
} as const;

export interface Level {
  name: string;
  tiles: Uint8Array; // base tiles (no gold or actors)
  gold: number[];
  player: number;
  guards: number[];
  /** optional bonus gems (built-in levels only; not needed to finish, guards leave them alone) */
  gems?: number[];
}

export interface Hole { c: number; t: number }

export const IDLE = 0, WALK = 1, CLIMB = 2, FALL = 3, DIG = 4, TRAPPED = 5, OUT = 6, DEAD = 7;

export interface Actor {
  c: number; to: number; t: number; dur: number; act: number;
  face: number; // -1 left, 1 right
  /** guards: ticks left to carry gold (-1: none) */
  gold: number;
  /** guards: trapped / respawn countdown; player: dig direction while digging */
  wait: number;
  /** a hole this guard just climbed out of: counts as support while it stands above it */
  lift: number;
  id: number;
  style: number;
  path: number[];
  home: number;
  /** ticks spent stuck behind another guard */
  stuck: number;
}

export interface Env { tiles: Uint8Array; holes: Hole[]; exit: boolean; guards: Actor[] }

export interface Input { dir: number; dig: number } // dir: 0 up 1 right 2 down 3 left -1 none; dig: -1/1/0

export type Ev =
  | { k: "gold"; c: number } | { k: "dig"; c: number } | { k: "open"; c: number } | { k: "fill"; c: number }
  | { k: "trap"; c: number } | { k: "kill"; c: number } | { k: "exit" } | { k: "win" } | { k: "caught"; c: number }
  | { k: "crushed"; c: number } | { k: "carry"; c: number } | { k: "drop"; c: number } | { k: "spawn"; c: number } | { k: "gem"; c: number };

export interface World extends Env {
  lv: Level;
  gold: Uint8Array;
  total: number;
  got: number;
  /** bonus gems still out there, and how many were taken */
  gems: Uint8Array;
  gemGot: number;
  p: Actor;
  tick: number;
  started: boolean;
  won: boolean;
  dead: boolean;
  rng: number;
  ev: Ev[];
}

export const xy = (c: number): [number, number] => [c % W, (c / W) | 0];
export const row = (c: number): number => (c / W) | 0;
export const col = (c: number): number => c % W;

// ---------- level text ----------
export function parse(rows: string[], name = ""): Level {
  const tiles = new Uint8Array(N), gold: number[] = [], guards: number[] = [], gems: number[] = [];
  let player = -1;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const ch = rows[y]?.[x] ?? ".", c = y * W + x;
    if (ch in CH) tiles[c] = CH[ch as keyof typeof CH];
    else if (ch === "$") gold.push(c);
    else if (ch === "P") player = c;
    else if (ch === "E") guards.push(c);
    else if (ch === "*") gems.push(c);
  }
  return { name, tiles, gold, player, guards, gems };
}
const CHARS = [".", "#", "=", "H", "-", "T", "S"];
export function toRows(lv: Level): string[] {
  const out: string[][] = [];
  for (let y = 0; y < H; y++) { const r: string[] = []; for (let x = 0; x < W; x++) r.push(CHARS[lv.tiles[y * W + x]]); out.push(r); }
  for (const c of lv.gold) out[row(c)][col(c)] = "$";
  for (const c of lv.guards) out[row(c)][col(c)] = "E";
  for (const c of lv.gems ?? []) out[row(c)][col(c)] = "*";
  if (lv.player >= 0) out[row(lv.player)][col(lv.player)] = "P";
  return out.map((r) => r.join(""));
}

// Compact share codes: one cell kind 0..9 (7 tiles, gold, player, guard) and a run of 1..6 make a base-64 character.
const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
function cells(lv: Level): number[] {
  const k = Array.from(lv.tiles) as number[];
  for (const c of lv.gold) k[c] = 7;
  for (const c of lv.guards) k[c] = 9;
  if (lv.player >= 0) k[lv.player] = 8;
  return k;
}
export function encode(lv: Level): string {
  const k = cells(lv);
  let s = "1";
  for (let i = 0; i < N;) {
    let n = 1;
    while (i + n < N && k[i + n] === k[i] && n < 6) n++;
    s += B64[k[i] * 6 + n - 1];
    i += n;
  }
  return s;
}
export function decode(code: string, name = ""): Level | null {
  if (!code || code[0] !== "1") return null;
  const k: number[] = [];
  for (const ch of code.slice(1)) {
    const v = B64.indexOf(ch);
    if (v < 0 || v >= 60) return null;
    for (let j = 0; j <= v % 6; j++) k.push((v / 6) | 0);
  }
  if (k.length !== N) return null;
  const lv: Level = { name, tiles: new Uint8Array(N), gold: [], player: -1, guards: [] };
  k.forEach((v, c) => {
    if (v <= 6) lv.tiles[c] = v;
    else if (v === 7) lv.gold.push(c);
    else if (v === 8) lv.player = c;
    else lv.guards.push(c);
  });
  return lv.player >= 0 ? lv : null;
}

// ---------- tile queries ----------
export function holeAt(env: Env, c: number): Hole | undefined {
  for (const h of env.holes) if (h.c === c) return h;
  return undefined;
}
/** A hole you can be in: open or filling. */
export function openHole(env: Env, c: number): boolean {
  const h = holeAt(env, c);
  return !!h && h.t >= TM.dig;
}
/** What the cell behaves like right now. Open holes behave as empty, the exit as a ladder once revealed. */
export function kind(env: Env, c: number): number {
  const t = env.tiles[c];
  if (t === EXIT) return env.exit ? LADDER : EMPTY;
  if (t === TRAP) return EMPTY;
  if (t === BRICK && openHole(env, c)) return EMPTY;
  return t;
}
export function passable(env: Env, c: number): boolean {
  const k = kind(env, c);
  return k !== BRICK && k !== SOLID;
}
const posOf = (a: Actor): number => (a.act === IDLE || a.act === DIG || a.act === TRAPPED || a.t * 2 < a.dur ? a.c : a.to);
/** The cell an actor mostly occupies. */
export const cellOf = posOf;
/** Any living guard in cell c (its current cell or the one it is moving into). */
export function guardIn(env: Env, c: number, except?: Actor): Actor | undefined {
  for (const g of env.guards) if (g !== except && g.act !== DEAD && (g.c === c || g.to === c)) return g;
  return undefined;
}
/** Standing on a guard: one that is not falling and fully in the cell below. */
function guardBelow(env: Env, c: number, self: Actor): boolean {
  for (const g of env.guards) if (g !== self && g.act !== DEAD && g.act !== FALL && g.c === c && (g.to === c || g.act === TRAPPED)) return true;
  return false;
}
export function supported(env: Env, c: number, a?: Actor): boolean {
  const k = kind(env, c);
  if (k === LADDER || k === BAR) return true;
  if (row(c) === H - 1) return true;
  const b = c + W, kb = kind(env, b);
  if (kb === BRICK || kb === SOLID || kb === LADDER) return true;
  if (a && a.lift >= 0 && a.lift === b) return true;
  return !!a && guardBelow(env, b, a);
}
export function canMove(env: Env, c: number, d: number): number {
  const x = col(c), y = row(c);
  if (d === 0) return y > 0 && kind(env, c) === LADDER && passable(env, c - W) ? c - W : -1;
  if (d === 2) return y < H - 1 && passable(env, c + W) ? c + W : -1;
  if (d === 1) return x < W - 1 && passable(env, c + 1) ? c + 1 : -1;
  if (d === 3) return x > 0 && passable(env, c - 1) ? c - 1 : -1;
  return -1;
}
/** Can the player dig to the side (d = -1 / 1) from cell c? */
export function canDig(env: Env, c: number, d: number, goldAt: (c: number) => boolean): boolean {
  const x = col(c) + d, y = row(c);
  if (x < 0 || x >= W || y >= H - 1) return false;
  if (kind(env, c) === BAR || !supported(env, c)) return false;
  const a = c + d, t = a + W;
  if (env.tiles[t] !== BRICK || holeAt(env, t)) return false;
  if (!(env.tiles[a] === EMPTY || (env.tiles[a] === BRICK && openHole(env, a))) || goldAt(a)) return false;
  return !guardIn(env, a);
}

export function actor(c: number, id = 0, style = 0): Actor {
  return { c, to: c, t: 0, dur: 1, act: IDLE, face: 1, gold: -1, wait: 0, lift: -1, id, style, path: [], home: c, stuck: 0 };
}
function begin(a: Actor, to: number, act: number, dur: number): void {
  a.to = to; a.t = 0; a.act = act; a.dur = dur;
  const dx = col(to) - col(a.c);
  if (dx) a.face = dx > 0 ? 1 : -1;
}
/** Continuous position for drawing and touch tests. */
export function pos(a: Actor): [number, number] {
  if (a.act === IDLE || a.act === DIG || a.act === TRAPPED || a.act === DEAD || a.to === a.c) return xy(a.c);
  const k = Math.min(1, a.t / a.dur), [x0, y0] = xy(a.c), [x1, y1] = xy(a.to);
  return [x0 + (x1 - x0) * k, y0 + (y1 - y0) * k];
}

// ---------- holes ----------
/** Advances the holes one tick. Returns the cells that just opened and just closed. */
export function tickHoles(env: Env): { opened: number[]; closed: number[] } {
  const opened: number[] = [], closed: number[] = [];
  for (const h of env.holes) {
    h.t++;
    if (h.t === TM.dig) opened.push(h.c);
    if (h.t >= TM.dig + TM.open + TM.fill) closed.push(h.c);
  }
  if (closed.length) env.holes = env.holes.filter((h) => h.t < TM.dig + TM.open + TM.fill);
  return { opened, closed };
}

// ---------- the player ----------
/**
 * One tick of the player. Shared by the game and the planner, so plans replay exactly.
 * Returns the cell it arrived in this tick (-1 if none).
 */
export function tickPlayer(env: Env, p: Actor, inp: Input, goldAt: (c: number) => boolean): number {
  let arrived = -1;
  if (p.act === WALK || p.act === CLIMB || p.act === FALL) {
    if (++p.t >= p.dur) { p.c = p.to; p.act = IDLE; arrived = p.c; }
  } else if (p.act === DIG) {
    if (++p.t >= p.dur) { p.act = IDLE; p.to = p.c; }
  }
  if (p.act !== IDLE) return arrived;
  const c = p.c;
  if (!supported(env, c, p)) {
    if (row(c) < H - 1 && passable(env, c + W)) begin(p, c + W, FALL, TM.fall);
    return arrived;
  }
  if (inp.dig && canDig(env, c, inp.dig, goldAt)) {
    env.holes.push({ c: c + inp.dig + W, t: 0 });
    p.face = inp.dig; p.wait = inp.dig;
    p.act = DIG; p.t = 0; p.dur = TM.dig; p.to = c;
    return arrived;
  }
  if (inp.dir >= 0) {
    const to = canMove(env, c, inp.dir);
    if (to >= 0) {
      if (inp.dir === 0 || inp.dir === 2) {
        const climb = kind(env, c) === LADDER || kind(env, to) === LADDER;
        begin(p, to, climb ? CLIMB : FALL, climb ? TM.climb : TM.fall);
      } else begin(p, to, WALK, TM.walk);
    } else if (inp.dir === 1 || inp.dir === 3) p.face = inp.dir === 1 ? 1 : -1;
  }
  return arrived;
}

// ---------- world ----------
export function makeWorld(lv: Level, seed = 1): World {
  const guards = lv.guards.map((c, i) => actor(c, i + 1, i % 3));
  const gold = new Uint8Array(N);
  for (const c of lv.gold) gold[c] = 1;
  const gems = new Uint8Array(N);
  for (const c of lv.gems ?? []) gems[c] = 1;
  return {
    lv, tiles: lv.tiles.slice(), holes: [], exit: false, guards, gold, total: lv.gold.length, got: 0, gems, gemGot: 0,
    p: actor(lv.player), tick: 0, started: false, won: false, dead: false, rng: (seed >>> 0) || 1, ev: [],
  };
}
export function rand(w: World): number {
  let t = (w.rng = (w.rng + 0x6d2b79f5) >>> 0);
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
export const goldLeft = (w: World): number => w.total - w.got;

function takeGold(w: World, c: number): void {
  if (w.gems[c]) { w.gems[c] = 0; w.gemGot++; w.ev.push({ k: "gem", c }); }
  if (!w.gold[c]) return;
  w.gold[c] = 0;
  w.got++;
  w.ev.push({ k: "gold", c });
  if (w.got >= w.total && !w.exit) { w.exit = true; w.ev.push({ k: "exit" }); }
}

/** Where a guard may drop its gold: an empty cell standing on something solid. */
function dropSpot(w: World, c: number): boolean {
  if (c < 0 || w.gold[c] || w.tiles[c] !== EMPTY || holeAt(w, c)) return false;
  return row(c) === H - 1 || (() => { const k = kind(w, c + W); return k === BRICK || k === SOLID; })();
}

/** One tick of the whole world. */
export function step(w: World, inp: Input, think: (w: World, g: Actor) => void): void {
  if (w.won || w.dead) return;
  if (!w.started && (inp.dir >= 0 || inp.dig)) w.started = true;
  w.tick++;
  const { opened, closed } = tickHoles(w);
  for (const c of opened) w.ev.push({ k: "open", c });
  for (const c of closed) {
    w.ev.push({ k: "fill", c });
    if (posOf(w.p) === c && w.p.act !== FALL) { w.dead = true; w.ev.push({ k: "crushed", c }); }
    for (const g of w.guards) if (g.act !== DEAD && posOf(g) === c) killGuard(w, g);
  }
  if (w.dead) return;
  const p = w.p;
  const was = p.act;
  const arrived = tickPlayer(w, p, inp, (c) => !!w.gold[c]);
  if (p.act === DIG && was !== DIG) w.ev.push({ k: "dig", c: p.c + p.wait + W });
  if (arrived >= 0) takeGold(w, arrived);
  else if (p.act === IDLE) takeGold(w, p.c);
  if (w.exit && row(p.c) === 0 && (arrived >= 0 || p.act === IDLE)) { w.won = true; w.ev.push({ k: "win" }); return; }
  if (w.started) for (const g of w.guards) tickGuard(w, g, think);
  // caught?
  const [px, py] = pos(p);
  for (const g of w.guards) {
    if (g.act === DEAD) continue;
    const [gx, gy] = pos(g);
    if (Math.abs(gx - px) < 0.7 && Math.abs(gy - py) < 0.7) { w.dead = true; w.ev.push({ k: "caught", c: posOf(p) }); return; }
  }
}

function killGuard(w: World, g: Actor): void {
  const c = posOf(g);
  w.ev.push({ k: "kill", c });
  if (g.gold >= 0 && dropAbove(w, c)) g.gold = -1;
  g.act = DEAD; g.wait = TM.respawn; g.c = g.to = c; g.lift = -1; g.path = [];
}
function dropAbove(w: World, c: number): boolean {
  const a = c - W;
  if (a < 0 || w.gold[a] || kind(w, a) !== EMPTY || w.tiles[a] === TRAP) return false;
  w.gold[a] = 1;
  w.ev.push({ k: "drop", c: a });
  return true;
}
/** A respawn spot: its start cell if free, else an empty cell in the top rows. */
function spawnCell(w: World, g: Actor): number {
  const pc = posOf(w.p);
  const ok = (c: number) => passable(w, c) && w.tiles[c] !== EXIT && !guardIn(w, c, g) && Math.abs(col(c) - col(pc)) + Math.abs(row(c) - row(pc)) > 4;
  const free: number[] = [];
  for (let y = 0; y < 3 && !free.length; y++) for (let x = 0; x < W; x++) if (ok(y * W + x)) free.push(y * W + x);
  if (free.length) return free[Math.floor(rand(w) * free.length)];
  return ok(g.home) ? g.home : -1;
}

function tickGuard(w: World, g: Actor, think: (w: World, g: Actor) => void): void {
  if (g.act === DEAD) {
    if (--g.wait > 0) return;
    const c = spawnCell(w, g);
    if (c < 0) { g.wait = 20; return; }
    g.c = g.to = c; g.act = IDLE; g.t = 0; g.lift = -1; g.path = [];
    w.ev.push({ k: "spawn", c });
    return;
  }
  if (g.gold > 0 && g.act !== TRAPPED) g.gold--;
  if (g.act === TRAPPED) {
    if (--g.wait > 0) return;
    const up = g.c - W;
    if (up >= 0 && passable(w, up) && !guardIn(w, up, g) && openHole(w, g.c)) {
      g.lift = g.c;
      begin(g, up, OUT, TM.out);
    } else g.wait = 20;
    return;
  }
  if (g.act === WALK || g.act === CLIMB || g.act === FALL || g.act === OUT) {
    if (++g.t < g.dur) return;
    const from = g.c;
    g.c = g.to; g.act = IDLE;
    if (g.lift >= 0 && g.c !== g.lift - W && from !== g.lift) g.lift = -1;
    arrive(w, g);
    if (g.act !== IDLE) return;
  }
  if (g.lift >= 0 && g.c !== g.lift - W) g.lift = -1;
  const c = g.c;
  if (!supported(w, c, g)) {
    if (row(c) < H - 1 && passable(w, c + W) && !guardIn(w, c + W, g)) begin(g, c + W, FALL, TM.gFall);
    return;
  }
  // drop gold it has carried long enough
  if (g.gold === 0 && dropSpot(w, c)) { w.gold[c] = 1; g.gold = -1; w.ev.push({ k: "drop", c }); }
  think(w, g);
  const next = g.path[0];
  if (next === undefined) return;
  const d = next - c;
  const dir = d === -W ? 0 : d === 1 ? 1 : d === W ? 2 : d === -1 ? 3 : -1;
  if (dir < 0 || canMove(w, c, dir) !== next) { g.path = []; return; }
  if (dir === 2 && g.lift === next) { g.path = []; return; } // never step back into the hole it just left
  if (guardIn(w, next, g)) { g.stuck++; return; }
  g.stuck = 0;
  g.path.shift();
  if (dir === 0 || dir === 2) {
    const climb = kind(w, c) === LADDER || kind(w, next) === LADDER;
    begin(g, next, climb ? CLIMB : FALL, climb ? TM.gClimb : TM.gFall);
  } else begin(g, next, WALK, TM.gWalk);
}

function arrive(w: World, g: Actor): void {
  const c = g.c;
  if (w.tiles[c] === BRICK && openHole(w, c)) {
    g.act = TRAPPED; g.wait = TM.trap; g.path = []; g.lift = -1; g.to = c;
    w.ev.push({ k: "trap", c });
    if (g.gold >= 0 && dropAbove(w, c)) g.gold = -1;
    return;
  }
  if (w.gold[c] && g.gold < 0 && rand(w) < 0.55) {
    w.gold[c] = 0;
    g.gold = 150 + Math.floor(rand(w) * 360);
    w.ev.push({ k: "carry", c });
  }
}

/** Gold still out there: on the map or carried by guards. */
export function goldCells(w: World): number[] {
  const out: number[] = [];
  for (let c = 0; c < N; c++) if (w.gold[c]) out.push(c);
  return out;
}
