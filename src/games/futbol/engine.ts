// Five-a-side football: the physics of the players and the ball, kicks, headers, tackles, keepers' hands,
// goals, the clock, the match phases and (with real rules on) throw-ins, corners, goal kicks, fouls, free
// kicks and penalties. Pure, no DOM. Distances are metres, times seconds.
//
// Two ways to play:
//  - rules (the default in the game): the ball can go out. Over a touchline it's a throw-in to the other side;
//    over a goal line a corner or a goal kick; a late slide or a tackle from behind is a foul (a free kick, or a
//    penalty inside the box; a cynical one is a yellow card). No offside. The clock stops while the ball is dead.
//  - cage (`rules` off): indoor five-a-side; the ball bounces off the walls, no restarts and no fouls.
// Team 0 attacks towards x = PL, team 1 towards x = 0; ends don't swap at half time.

export const PL = 48, PW = 30;            // pitch length (x) and width (y)
export const GOAL_W = 6, GOAL_D = 1.6, BAR = 2.1;
export const BOX_D = 7.5, BOX_W = 15;     // the penalty box (the keeper's area: where he may use his hands)
export const CIRCLE = 4.5;
export const PEN_SPOT = 6;                // metres from the goal line
export const DT = 1 / 60;
export const P_R = 0.55, B_R = 0.22;      // player and ball radius
export const N = 5;                       // players a side
export const GRAV = 13;                   // a little heavier than real: snappier lobs
export const ROLL = 2.6, DRAG = 0.32, AIR_DRAG = 0.1;
export const RUN = 6.6, DRIBBLE = 5.9, ACC = 30;
/** sprinting: top speed ×, how fast a full tank empties and refills (seconds) */
export const SPRINT_K = 0.2, STAM_EMPTY = 9, STAM_FILL = 15;
export const REACH = P_R + B_R + 0.35;    // a player takes a loose ball this close
export const HAND = 0.85, DIVE_HAND = 1.15;
export const MAX_SHOT = 31;
export const WALL_E = 0.62;
/** how far opponents must stand from a set piece (the pitch is about half a real one) */
export const SET_DIST = 4.5, THROW_DIST = 2;
/** the run-off around the pitch where players may step (rules mode) */
export const RUNOFF = 1.6;

export type Role = "gk" | "def" | "mid" | "fwd";
export const ROLES: Role[] = ["gk", "def", "def", "mid", "fwd"];
export const NUMS = [1, 4, 5, 8, 9];
export type PState = "run" | "tackle" | "slide" | "down" | "dive" | "hold";
export const PSTATES: PState[] = ["run", "tackle", "slide", "down", "dive", "hold"];
/** "out": the ball is dead for a moment (out of play, or a foul); "setp": a set piece waits for its taker. */
export type Phase = "kickoff" | "play" | "goal" | "half" | "full" | "out" | "setp";
export const PHASES: Phase[] = ["kickoff", "play", "goal", "half", "full", "out", "setp"];
export type RKind = "throw" | "corner" | "goal" | "free" | "pen";
export const RKINDS: RKind[] = ["throw", "corner", "goal", "free", "pen"];

export interface Player {
  id: number; team: 0 | 1; role: Role; num: number;
  x: number; y: number; vx: number; vy: number;
  /** facing, a unit vector */ fx: number; fy: number;
  state: PState; st: number;
  /** desired move this tick, magnitude 0..1 */ mx: number; my: number;
  /** top speed factor (difficulty) */ speedK: number;
  /** can't touch the ball again until this runs out (after a kick) */ cd: number;
  /** slide / dive direction */ dx: number; dy: number;
  /** stamina 0..1, and whether he wants to sprint this tick */ stam: number; spr: boolean;
}
export interface Ball { x: number; y: number; z: number; vx: number; vy: number; vz: number; owner: number; last: number; lastTeam: number }
export interface Stats {
  poss: [number, number]; shots: [number, number]; onT: [number, number]; xg: [number, number];
  passes: [number, number]; passOk: [number, number]; tackles: [number, number]; saves: [number, number];
  corners: [number, number]; fouls: [number, number]; cards: [number, number];
}
/** One player's match: goals, assists, shots, on target, passes, completed, tackles won, saves, fouls, yellow
 * cards, touches, headers. */
export interface PStat { g: number; a: number; sh: number; ot: number; ps: number; po: number; tk: number; sv: number; fl: number; yc: number; tc: number; hd: number }
export const PSTAT_KEYS: (keyof PStat)[] = ["g", "a", "sh", "ot", "ps", "po", "tk", "sv", "fl", "yc", "tc", "hd"];
/** Events since the view last looked: a code, x, y (and a strength). */
export const EV = { KICK: 1, SHOT: 2, BOUNCE: 3, POST: 4, TACKLE: 5, SAVE: 6, CATCH: 7, GOAL: 8, WHISTLE: 9, TOUCH: 10, NET: 11, HEAD: 12, OUT: 13, FOUL: 14, CARD: 15, SETP: 16, THROW: 17, CROSS: 18 } as const;
export interface Ev { k: number; x: number; y: number; v: number; team: number }
/** A restart: what, for which team, where, and who takes it. */
export interface Restart { kind: RKind; team: 0 | 1; x: number; y: number; taker: number }
export interface World {
  players: Player[]; ball: Ball;
  score: [number, number];
  half: 1 | 2; halfLen: number; clock: number;
  phase: Phase; phaseT: number; kickTeam: 0 | 1;
  /** the last goal: team, scorer id */ lastGoal: { team: number; by: number };
  /** an open pass: who it's meant for (−1 none) and from which team */ pass: { to: number; from: number; team: number; t: number };
  /** the last completed pass (for assists) */ assist: { from: number; to: number; t: number };
  stats: Stats;
  /** per player */ pp: PStat[];
  /** real rules (throw-ins, corners, fouls) or the cage */ rules: boolean;
  /** the pending or last restart */ rs: Restart;
  /** until when each team's second man presses (a human's call) */ press2: [number, number];
  ev: Ev[];
  time: number;
}

const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
export const dist = (ax: number, ay: number, bx: number, by: number) => Math.hypot(ax - bx, ay - by);
/** the goal a team attacks */
export const goalX = (team: number) => (team === 0 ? PL : 0);
export const ownGoalX = (team: number) => (team === 0 ? 0 : PL);
export const inBox = (team: number, x: number, y: number) => Math.abs(y - PW / 2) < BOX_W / 2 && (team === 0 ? x < BOX_D : x > PL - BOX_D);

export function newStats(): Stats {
  return { poss: [0, 0], shots: [0, 0], onT: [0, 0], xg: [0, 0], passes: [0, 0], passOk: [0, 0], tackles: [0, 0], saves: [0, 0], corners: [0, 0], fouls: [0, 0], cards: [0, 0] };
}
export const newPStat = (): PStat => ({ g: 0, a: 0, sh: 0, ot: 0, ps: 0, po: 0, tk: 0, sv: 0, fl: 0, yc: 0, tc: 0, hd: 0 });

export function newWorld(halfLen = 90, rules = false): World {
  const players: Player[] = [];
  for (let t = 0; t < 2; t++) for (let i = 0; i < N; i++) {
    players.push({ id: t * N + i, team: t as 0 | 1, role: ROLES[i], num: NUMS[i], x: 0, y: 0, vx: 0, vy: 0, fx: t ? -1 : 1, fy: 0, state: "run", st: 0, mx: 0, my: 0, speedK: 1, cd: 0, dx: 0, dy: 0, stam: 1, spr: false });
  }
  const w: World = {
    players, ball: { x: PL / 2, y: PW / 2, z: 0, vx: 0, vy: 0, vz: 0, owner: -1, last: -1, lastTeam: -1 },
    score: [0, 0], half: 1, halfLen, clock: 0, phase: "kickoff", phaseT: 0, kickTeam: 0,
    lastGoal: { team: -1, by: -1 }, pass: { to: -1, from: -1, team: -1, t: 0 }, assist: { from: -1, to: -1, t: -99 },
    stats: newStats(), pp: players.map(newPStat), rules, rs: { kind: "throw", team: 0, x: 0, y: 0, taker: -1 }, press2: [0, 0], ev: [], time: 0,
  };
  kickoff(w, 0);
  return w;
}

/** Kick-off spots in a team's own half, as (distance from own goal, y). */
const KICKOFF: [number, number][] = [[0.8, 15], [7, 9], [7, 21], [14, 15], [PL / 2 - 0.9, 15]];
const KICKOFF_DEF: [number, number][] = [[0.8, 15], [7, 10], [7, 20], [13, 15], [PL / 2 - CIRCLE - 1, 15]];

/** Lines everybody up for a kick-off by `team`. */
export function kickoff(w: World, team: 0 | 1): void {
  w.kickTeam = team;
  w.phase = "kickoff"; w.phaseT = 0;
  for (const p of w.players) {
    const [d, y] = (p.team === team ? KICKOFF : KICKOFF_DEF)[p.id % N];
    p.x = p.team === 0 ? d : PL - d; p.y = y;
    p.vx = p.vy = 0; p.fx = p.team === 0 ? 1 : -1; p.fy = 0; p.state = "run"; p.st = 0; p.cd = 0; p.mx = p.my = 0; p.spr = false;
  }
  const b = w.ball;
  Object.assign(b, { x: PL / 2, y: PW / 2, z: 0, vx: 0, vy: 0, vz: 0, owner: -1, last: -1, lastTeam: team });
  const fwd = w.players[team * N + 4];
  fwd.x = PL / 2 + (team === 0 ? -0.75 : 0.75);
  b.owner = fwd.id; b.last = fwd.id;
  w.pass.to = -1;
  w.ev.push({ k: EV.WHISTLE, x: PL / 2, y: PW / 2, v: 1, team });
}

const ev = (w: World, k: number, x: number, y: number, v = 0, team = -1) => { if (w.ev.length < 64) w.ev.push({ k, x, y, v, team }); };

// ---------- ball ----------
/** A kick: the ball leaves `p`'s foot with this velocity. Taking a set piece puts the ball back in play. */
export function kick(w: World, p: Player, vx: number, vy: number, vz: number, kind: number = EV.KICK): void {
  const b = w.ball;
  b.owner = -1;
  if (b.z < 0.05) b.z = 0.05;
  b.vx = vx; b.vy = vy; b.vz = vz;
  b.last = p.id; b.lastTeam = p.team;
  p.cd = 0.28;
  if (p.state === "hold") { p.state = "run"; p.st = 0; }
  if (w.phase === "setp") { w.phase = "play"; w.phaseT = 0; if (w.rs.kind === "throw" && kind === EV.KICK) kind = EV.THROW; }
  ev(w, kind, b.x, b.y, Math.hypot(vx, vy), p.team);
}

/** Ground-ball speed needed to roll `d` metres and still be moving at `arrive` m/s, and how long it takes. */
export function rollSpeed(d: number, arrive: number): { v: number; t: number } {
  const a = ROLL, k = DRAG;
  // v(t) = (v0 + a/k) e^(−kt) − a/k ; distance when the speed has fallen to `arrive`: (v0 − arrive)/k − a t/k
  const covered = (v0: number) => { const t = Math.log((v0 + a / k) / (arrive + a / k)) / k; return { x: (v0 - arrive) / k - (a * t) / k, t }; };
  let lo = arrive, hi = 45;
  for (let i = 0; i < 40; i++) { const m = (lo + hi) / 2; if (covered(m).x < d) lo = m; else hi = m; }
  return { v: hi, t: covered(hi).t };
}
/** How far a ground ball at speed v rolls before stopping. */
export function rollDist(v: number): number { return groundDist(v, Infinity); }

/** Where the ball will be after `t` seconds if nobody touches it (walls ignored, cheap). */
export function ballAt(b: Ball, t: number): { x: number; y: number; z: number } {
  const v = Math.hypot(b.vx, b.vy);
  let z = b.z, d: number;
  if (b.z > 0.05 || b.vz > 0) {
    const tAir = (b.vz + Math.sqrt(b.vz * b.vz + 2 * GRAV * Math.max(0, b.z))) / GRAV;
    if (t < tAir) { z = b.z + b.vz * t - (GRAV * t * t) / 2; d = v * t; }
    else { z = 0; d = v * tAir + groundDist(v * 0.85, t - tAir); }
  } else d = groundDist(v, t);
  const ux = v > 1e-6 ? b.vx / v : 0, uy = v > 1e-6 ? b.vy / v : 0;
  return { x: clamp(b.x + ux * d, 0, PL), y: clamp(b.y + uy * d, 0, PW), z: Math.max(0, z) };
}
function groundDist(v0: number, t: number): number {
  const a = ROLL, k = DRAG;
  const tStop = Math.log((v0 + a / k) / (a / k)) / k;
  const tt = Math.min(t, tStop);
  return ((v0 + a / k) * (1 - Math.exp(-k * tt))) / k - (a * tt) / k;
}

/** How fast a ground pass over d metres should arrive (crisper over distance). */
export const arriveFor = (d: number) => 6 + d * 0.12;
/** Lofted pass: launch speed up and the time aloft. */
export const lobFor = (d: number) => { const vz = clamp(4 + d * 0.22, 5, 10); return { vz, tAir: (2 * vz) / GRAV }; };
/** Roughly how long a pass over d metres takes to get there. */
export function passTime(d: number, lob: boolean): number {
  if (lob) return lobFor(d).tAir + 0.25;
  return rollSpeed(d, arriveFor(d)).t;
}

/** A pass from p to a point. Returns the travel time. */
export function passTo(w: World, p: Player, tx: number, ty: number, lob: boolean, err = 0): number {
  const b = w.ball;
  let dx = tx - b.x, dy = ty - b.y;
  const d = Math.max(0.5, Math.hypot(dx, dy));
  const a = Math.atan2(dy, dx) + err;
  dx = Math.cos(a); dy = Math.sin(a);
  if (lob) {
    const { vz, tAir } = lobFor(d);
    // a throw-in leaves the hands at head height: a little less loft
    const z0 = b.z, vz2 = z0 > 1 ? vz * 0.8 : vz, t2 = (vz2 + Math.sqrt(vz2 * vz2 + 2 * GRAV * z0)) / GRAV;
    const v = (d * 0.86) / (z0 > 1 ? t2 : tAir);
    kick(w, p, dx * v, dy * v, vz2);
    return (z0 > 1 ? t2 : tAir) + 0.25;
  }
  const r = rollSpeed(d, arriveFor(d));
  const v = Math.min(27, r.v);
  kick(w, p, dx * v, dy * v, 0.4);
  return r.t;
}

/** A cross: a whipped ball that arrives at (tx, ty) at head height, still travelling. Returns the time. */
export function crossTo(w: World, p: Player, tx: number, ty: number, err = 0): number {
  const b = w.ball;
  const d = Math.max(3, dist(b.x, b.y, tx, ty));
  const a = Math.atan2(ty - b.y, tx - b.x) + err;
  // flight time to the target, and the launch that puts the ball at ~1.6 m there on the way down
  const t = clamp(0.55 + d * 0.045, 0.7, 1.5);
  const v = d / t / Math.exp(-AIR_DRAG * t * 0.5);
  const h = 1.6, z0 = Math.max(0.05, b.z);
  const vz = (h - z0 + (GRAV * t * t) / 2) / t;
  kick(w, p, Math.cos(a) * v, Math.sin(a) * v, vz, EV.CROSS);
  return t;
}

/** A shot at the goal mouth: aim is the y on the goal line, power 0..1. */
export function shoot(w: World, p: Player, aimY: number, power: number, err = 0, lift = 0): void {
  const b = w.ball, gx = goalX(p.team);
  const a = Math.atan2(aimY - b.y, gx - b.x) + err;
  const v = 14 + 17 * clamp(power, 0, 1);
  kick(w, p, Math.cos(a) * v, Math.sin(a) * v, 1 + 3.6 * power * power + lift, EV.SHOT);
  countShot(w, p, a, v);
}
/** A chip: a soft, high shot that drops under the bar behind a keeper who has come out. */
export function chip(w: World, p: Player, aimY: number, err = 0): void {
  const b = w.ball, gx = goalX(p.team);
  const d = Math.max(4, dist(b.x, b.y, gx, aimY));
  const a = Math.atan2(aimY - b.y, gx - b.x) + err;
  // land ~1 m behind the goal line: time aloft from the height wanted
  const t = clamp(0.62 + d * 0.065, 0.95, 1.8);
  const v = (d + 0.6) / t, vz = (GRAV * t) / 2 - 0.3;
  kick(w, p, Math.cos(a) * v, Math.sin(a) * v, vz, EV.SHOT);
  countShot(w, p, a, v);
}
function countShot(w: World, p: Player, a: number, v: number): void {
  const b = w.ball, gx = goalX(p.team);
  w.stats.shots[p.team]++;
  w.pp[p.id].sh++;
  // on target? project the straight line to the goal line
  const t = (gx - b.x) / (Math.cos(a) * v || 1e-6);
  const yy = b.y + Math.sin(a) * v * t;
  if (t > 0 && Math.abs(yy - PW / 2) < GOAL_W / 2) { w.stats.onT[p.team]++; w.pp[p.id].ot++; }
  w.pass.to = -1;
}

// ---------- tackles ----------
export function startTackle(p: Player): boolean {
  if (p.state !== "run") return false;
  p.state = "tackle"; p.st = 0.24;
  const v = Math.hypot(p.mx, p.my);
  if (v > 0.2) { p.dx = p.mx / v; p.dy = p.my / v; } else { p.dx = p.fx; p.dy = p.fy; }
  return true;
}
export function startSlide(p: Player): boolean {
  if (p.state !== "run") return false;
  p.state = "slide"; p.st = 0.5;
  const v = Math.hypot(p.mx, p.my);
  if (v > 0.2) { p.dx = p.mx / v; p.dy = p.my / v; } else { p.dx = p.fx; p.dy = p.fy; }
  p.vx = p.dx * 9.5; p.vy = p.dy * 9.5;
  return true;
}
/** A keeper's dive towards a point. */
export function startDive(p: Player, tx: number, ty: number): void {
  if (p.state !== "run") return;
  const dx = tx - p.x, dy = ty - p.y, d = Math.hypot(dx, dy) || 1;
  p.state = "dive"; p.st = 0.42; p.dx = dx / d; p.dy = dy / d;
  const v = Math.min(8.5, d / 0.3 + 2);
  p.vx = p.dx * v; p.vy = p.dy * v;
}

/** Chance a standing tackle wins the ball, by who is tackling. */
export interface Skill { tackle: number; catchV: number; reach: number }
export const HUMAN_SKILL: Skill = { tackle: 0.8, catchV: 20, reach: 1 };

// ---------- the step ----------
export function step(w: World, rand: () => number, skill: (p: Player) => Skill = () => HUMAN_SKILL): void {
  w.time += DT;
  w.phaseT += DT;
  if (w.phase === "half" || w.phase === "full") return;
  if (w.phase === "kickoff") {
    // everyone stands still; the kicker may move off once play starts
    if (w.phaseT >= 0.9) { w.phase = "play"; w.phaseT = 0; }
    keepOwned(w);
    return;
  }
  if (w.phase === "out") {
    // the ball is dead: it rolls on (off the pitch), players drift to their places, then the restart is set
    movePlayers(w);
    collidePlayers(w, rand);
    deadBall(w);
    if (w.phaseT >= 0.9) setRestart(w);
    return;
  }
  if (w.phase === "setp") {
    movePlayers(w);
    collidePlayers(w, rand);
    keepDistance(w);
    keepOwned(w);
    return;
  }
  if (w.phase === "play") {
    w.clock += DT;
    const b = w.ball;
    const pt = b.owner >= 0 ? w.players[b.owner].team : b.lastTeam;
    if (pt >= 0) w.stats.poss[pt] += DT;
  }
  movePlayers(w);
  collidePlayers(w, rand);
  if (w.phase !== "play" && w.phase !== "goal") return; // a foul in the collisions
  tackles(w, rand, skill);
  if (w.phase !== "play" && w.phase !== "goal") return;
  moveBall(w, skill, rand);
  if (w.phase === "play" && w.clock >= w.halfLen) {
    // the half ends when the clock runs out, unless a shot is on its way
    const b = w.ball;
    const shotOn = b.owner < 0 && Math.hypot(b.vx, b.vy) > 12 && Math.abs(goalX(b.lastTeam) - b.x) < 16;
    if (!shotOn || w.clock > w.halfLen + 2.5) endHalf(w);
  }
}

function endHalf(w: World): void {
  w.phase = w.half === 1 ? "half" : "full";
  w.phaseT = 0;
  w.clock = w.halfLen;
  ev(w, EV.WHISTLE, PL / 2, PW / 2, w.half === 1 ? 2 : 3);
}
/** After the half-time break: second-half kick-off by the team that didn't start; legs get some rest. */
export function secondHalf(w: World): void {
  w.half = 2; w.clock = 0;
  for (const p of w.players) p.stam = Math.min(1, p.stam + (1 - p.stam) * 0.6);
  kickoff(w, w.kickTeam === 0 ? 1 : 0);
}
/** After a goal's pause: the team that conceded kicks off. */
export function afterGoal(w: World): void {
  kickoff(w, w.lastGoal.team === 0 ? 1 : 0);
}

function movePlayers(w: World): void {
  const b = w.ball;
  const frozen = w.phase === "setp" ? w.rs.taker : -1;
  for (const p of w.players) {
    if (p.cd > 0) p.cd -= DT;
    if (p.st > 0) { p.st -= DT; if (p.st <= 0) { p.st = 0; if (p.state === "slide") { p.state = "down"; p.st = 0.45; } else if (p.state === "dive") { p.state = "down"; p.st = 0.5; } else if (p.state === "tackle" || p.state === "down") p.state = "run"; } }
    if (p.id === frozen) {
      // the taker stands at the ball and only turns to aim
      p.vx = p.vy = 0;
      const m = Math.hypot(p.mx, p.my);
      if (m > 0.15) { const nx = p.fx + (p.mx / m - p.fx) * 0.25, ny = p.fy + (p.my / m - p.fy) * 0.25, n = Math.hypot(nx, ny) || 1; p.fx = nx / n; p.fy = ny / n; }
      p.stam = Math.min(1, p.stam + DT / STAM_FILL);
      continue;
    }
    if (p.state === "slide" || p.state === "dive") {
      const k = Math.exp(-(p.state === "slide" ? 2.2 : 3) * DT);
      p.vx *= k; p.vy *= k;
    } else if (p.state === "down") {
      p.vx *= 0.85; p.vy *= 0.85;
    } else {
      const own = b.owner === p.id;
      let mx = p.mx, my = p.my;
      if (p.state === "tackle") { mx = p.dx; my = p.dy; }
      const m = Math.hypot(mx, my);
      if (m > 1) { mx /= m; my /= m; }
      const sprint = p.spr && p.stam > 0.02 && m > 0.6 && p.state === "run";
      let top = (own ? DRIBBLE : RUN) * p.speedK;
      if (sprint) top *= 1 + SPRINT_K * Math.min(1, p.stam * 1.7);
      if (p.stam < 0.3) top *= 0.92 + (0.08 * p.stam) / 0.3;
      if (p.state === "tackle") top *= 1.35;
      if (p.state === "hold") top *= 0.6;
      const tx = mx * top, ty = my * top;
      let ax = (tx - p.vx) / DT, ay = (ty - p.vy) / DT;
      const a = Math.hypot(ax, ay), lim = ACC * (own ? 0.85 : 1);
      if (a > lim) { ax *= lim / a; ay *= lim / a; }
      p.vx += ax * DT; p.vy += ay * DT;
      const sp = Math.hypot(p.vx, p.vy);
      if (sprint && sp > RUN * 0.9) p.stam = Math.max(0, p.stam - DT / STAM_EMPTY);
      else p.stam = Math.min(1, p.stam + (DT / STAM_FILL) * (sp < 2 ? 1.8 : 1));
      // face where you run; with the stick still, keep facing (or turn to it)
      if (m > 0.15) { const k = own ? 0.22 : 0.35, nx = p.fx + (mx / Math.min(1, m) - p.fx) * k, ny = p.fy + (my / Math.min(1, m) - p.fy) * k, n = Math.hypot(nx, ny) || 1; p.fx = nx / n; p.fy = ny / n; }
      else if (sp > 0.6) { const nx = p.fx + (p.vx / sp - p.fx) * 0.2, ny = p.fy + (p.vy / sp - p.fy) * 0.2, n = Math.hypot(nx, ny) || 1; p.fx = nx / n; p.fy = ny / n; }
    }
    p.x += p.vx * DT; p.y += p.vy * DT;
    clampPlayer(w, p);
  }
}
/** Walls (cage) or the run-off (rules); nobody walks into a goal. */
function clampPlayer(w: World, p: Player): void {
  const r = P_R * 0.8;
  if (!w.rules) { p.x = clamp(p.x, r, PL - r); p.y = clamp(p.y, r, PW - r); return; }
  p.x = clamp(p.x, -RUNOFF, PL + RUNOFF); p.y = clamp(p.y, -RUNOFF, PW + RUNOFF);
  if (Math.abs(p.y - PW / 2) < GOAL_W / 2 + 0.4) p.x = clamp(p.x, r, PL - r);
}

function collidePlayers(w: World, rand: () => number): void {
  const ps = w.players, d0 = P_R * 2;
  for (let i = 0; i < ps.length; i++) for (let j = i + 1; j < ps.length; j++) {
    const a = ps[i], c = ps[j];
    const dx = c.x - a.x, dy = c.y - a.y, d2 = dx * dx + dy * dy;
    if (d2 >= d0 * d0 || d2 < 1e-9) continue;
    const d = Math.sqrt(d2), push = (d0 - d) / 2, nx = dx / d, ny = dy / d;
    // a sliding player bowls the other over (a foul, with real rules: he didn't get the ball first)
    if (w.phase === "play" && a.state === "slide" && c.team !== a.team && c.state === "run") trip(w, c, a, rand);
    else if (w.phase === "play" && c.state === "slide" && a.team !== c.team && a.state === "run") trip(w, a, c, rand);
    a.x -= nx * push; a.y -= ny * push; c.x += nx * push; c.y += ny * push;
  }
}
function trip(w: World, victim: Player, by: Player, rand: () => number): void {
  if (victim.role === "gk" && inBox(victim.team, victim.x, victim.y)) return;
  victim.state = "down"; victim.st = 0.6;
  const b = w.ball;
  // near the ball it's a foul; a slide that catches someone far from the play is one too
  if (w.rules && (b.owner === victim.id || dist(victim.x, victim.y, b.x, b.y) < 3.5)) { foul(w, victim, by, by.dx * victim.fx + by.dy * victim.fy > 0.35, rand); return; }
  if (b.owner === victim.id) {
    b.owner = -1; b.vx = by.dx * 5 + victim.vx * 0.3; b.vy = by.dy * 5 + victim.vy * 0.3; b.vz = 1.2;
    b.last = by.id; b.lastTeam = by.team;
    w.stats.tackles[by.team]++; w.pp[by.id].tk++;
    ev(w, EV.TACKLE, b.x, b.y, 1, by.team);
  }
}

/** A foul by `by` on `victim`: a free kick where it happened, or a penalty inside by's own box. */
export function foul(w: World, victim: Player, by: Player, fromBehind: boolean, _rand: () => number = Math.random): void {
  const b = w.ball;
  const pen = inBox(by.team, victim.x, victim.y);
  w.stats.fouls[by.team]++;
  const ps = w.pp[by.id];
  ps.fl++;
  // booked: from behind, a penalty-saving foul, or the third foul
  const card = fromBehind || pen || ps.fl >= 3;
  if (card) { ps.yc++; w.stats.cards[by.team]++; }
  const t = victim.team, dir = t === 0 ? 1 : -1;
  w.rs = pen
    ? { kind: "pen", team: t, x: goalX(t) - dir * PEN_SPOT, y: PW / 2, taker: -1 }
    : { kind: "free", team: t, x: clamp(victim.x, 0.8, PL - 0.8), y: clamp(victim.y, 0.8, PW - 0.8), taker: -1 };
  // a free kick inside the fouled team's own box is taken from its edge, like a goal kick
  if (w.rs.kind === "free" && inBox(t, w.rs.x, w.rs.y)) w.rs.x = ownGoalX(t) + dir * (BOX_D - 0.5);
  w.rs.taker = takerFor(w, w.rs);
  b.owner = -1; b.vx *= 0.3; b.vy *= 0.3;
  w.pass.to = -1;
  w.phase = "out"; w.phaseT = 0;
  ev(w, EV.FOUL, victim.x, victim.y, pen ? 1 : 0, by.team);
  ev(w, EV.WHISTLE, victim.x, victim.y, 4, t);
  if (card) ev(w, EV.CARD, by.x, by.y, by.id, by.team);
}

function tackles(w: World, rand: () => number, skill: (p: Player) => Skill): void {
  const b = w.ball;
  for (const p of w.players) {
    if (p.state !== "tackle" && p.state !== "slide") continue;
    const footX = p.x + p.dx * (p.state === "slide" ? 0.75 : 0.55), footY = p.y + p.dy * (p.state === "slide" ? 0.75 : 0.55);
    const reach = p.state === "slide" ? 0.95 : 0.75;
    if (b.z > 0.9 || dist(footX, footY, b.x, b.y) > reach) continue;
    if (b.owner === p.id) continue;
    const owner = b.owner >= 0 ? w.players[b.owner] : null;
    if (owner && owner.team === p.team) continue;
    if (owner && owner.state === "hold") continue; // a keeper with the ball in his hands
    if (p.state === "slide") {
      // the slide knocks the ball on, loose
      b.owner = -1; b.vx = p.dx * 6 + p.vx * 0.3; b.vy = p.dy * 6 + p.vy * 0.3; b.vz = 0.6; b.last = p.id; b.lastTeam = p.team;
      p.cd = 0.2;
      if (owner) { w.stats.tackles[p.team]++; w.pp[p.id].tk++; owner.cd = 0.4; }
      ev(w, EV.TACKLE, b.x, b.y, 1, p.team);
      p.state = "down"; p.st = 0.35;
      continue;
    }
    // a standing tackle: win it outright, or poke it loose, or miss and stumble
    if (!owner) { take(w, p); continue; }
    const r = rand(), s = skill(p).tackle;
    // from behind it's harder to get the ball, and a miss through the man's legs is a foul
    const behind = w.rules && p.dx * owner.fx + p.dy * owner.fy > 0.5;
    const sk = behind ? s * 0.7 : s;
    if (r < sk * 0.75) { take(w, p); owner.cd = 0.45; w.stats.tackles[p.team]++; w.pp[p.id].tk++; ev(w, EV.TACKLE, b.x, b.y, 1, p.team); }
    else if (r < sk) { b.owner = -1; b.vx = (b.x - owner.x) * 4 + p.dx * 2; b.vy = (b.y - owner.y) * 4 + p.dy * 2; b.vz = 0.4; b.last = p.id; b.lastTeam = p.team; owner.cd = 0.3; p.cd = 0.15; w.stats.tackles[p.team]++; w.pp[p.id].tk++; ev(w, EV.TACKLE, b.x, b.y, 0, p.team); }
    else if (behind && r > 1 - 0.45 * (1 - sk)) { owner.state = "down"; owner.st = 0.5; p.state = "run"; p.st = 0; foul(w, owner, p, false, rand); return; }
    else { p.cd = 0.35; ev(w, EV.TOUCH, b.x, b.y, 0, p.team); }
    if (r >= sk) { p.state = "down"; p.st = 0.4; } else { p.state = "run"; p.st = 0; }
  }
}

function take(w: World, p: Player): void {
  const b = w.ball;
  const was = b.owner >= 0 ? w.players[b.owner] : null;
  b.owner = p.id;
  completePass(w, p);
  if (!was && (b.last !== p.id || Math.hypot(b.vx, b.vy) > 3)) ev(w, EV.TOUCH, b.x, b.y, Math.hypot(b.vx, b.vy), p.team);
  if (!was) {
    w.pp[p.id].tc++;
    // first touch: into the way he's heading, if he's heading somewhere
    const m = Math.hypot(p.mx, p.my);
    if (m > 0.35 && p.state === "run") { p.fx = p.mx / m; p.fy = p.my / m; }
  }
  b.last = p.id; b.lastTeam = p.team;
  b.z = 0; b.vz = 0;
}
/** A pass reached `p` (a first touch, a header): count it and remember it for an assist. */
function completePass(w: World, p: Player): void {
  if (w.pass.to < 0) return;
  if (w.pass.team === p.team) {
    w.stats.passOk[p.team]++;
    if (w.pass.from >= 0) { w.pp[w.pass.from].po++; if (w.pass.from !== p.id) w.assist = { from: w.pass.from, to: p.id, t: w.time }; }
  }
  w.pass.to = -1;
}

/** The owner carries the ball just in front of his feet (in his hands, for a keeper holding it). At a set piece the
 * ball stays on its spot and the taker stands behind it. */
function keepOwned(w: World): void {
  const b = w.ball;
  if (b.owner < 0) return;
  const p = w.players[b.owner];
  if (w.phase === "setp" && p.id === w.rs.taker) {
    b.x = w.rs.x; b.y = w.rs.y; b.vx = b.vy = b.vz = 0;
    if (w.rs.kind === "throw") { p.x = b.x; p.y = b.y + (b.y < PW / 2 ? -0.35 : 0.35); b.z = 2.05; p.state = "hold"; }
    else { const off = P_R + B_R + 0.3; p.x = b.x - p.fx * off; p.y = b.y - p.fy * off; b.z = 0; }
    return;
  }
  if (p.state === "down" || p.state === "slide") { b.owner = -1; return; }
  const off = p.state === "hold" ? 0.45 : P_R + B_R + 0.12 + (p.spr && Math.hypot(p.vx, p.vy) > DRIBBLE ? 0.32 : 0);
  const tx = p.x + p.fx * off, ty = p.y + p.fy * off;
  b.vx = p.vx + (tx - b.x) * 18; b.vy = p.vy + (ty - b.y) * 18;
  b.x += (tx - b.x) * 0.55; b.y += (ty - b.y) * 0.55;
  b.z = p.state === "hold" ? 1.0 : 0; b.vz = 0;
}

function moveBall(w: World, skill: (p: Player) => Skill, rand: () => number): void {
  const b = w.ball;
  if (b.owner >= 0) {
    keepOwned(w);
    if (b.owner >= 0) {
      if (w.rules) { if (outCheck(w)) return; }
      else clampBall(w);
      return;
    }
  }
  // free ball: flight, bounces, rolling
  const px = b.x, pz = b.z;
  flight(w);
  b.x += b.vx * DT; b.y += b.vy * DT;
  goalAndWalls(w, px, pz);
  if (w.phase !== "play") return;
  // keepers' hands, then feet
  for (const p of w.players) {
    if (p.role !== "gk" || (p.state !== "run" && p.state !== "dive") || p.cd > 0) continue;
    if (!inBox(p.team, p.x, p.y)) continue;
    const sk = skill(p);
    const slow = Math.hypot(b.vx, b.vy) < 10 && b.z < 1;
    const reach = Math.max((p.state === "dive" ? DIVE_HAND : HAND) * sk.reach, slow ? REACH : 0);
    const d = dist(p.x, p.y, b.x, b.y);
    if (d > reach || b.z > BAR + 0.35) continue;
    if (b.last >= 0 && w.players[b.last].team === p.team && Math.hypot(b.vx, b.vy) < 12) continue; // own players' passes: feet, below
    const v = Math.hypot(b.vx, b.vy);
    const shot = b.lastTeam !== p.team && v > 8;
    if (v < sk.catchV * (p.state === "dive" ? 0.8 : 1)) {
      b.owner = p.id; b.vx = b.vy = b.vz = 0; b.z = 1; b.last = p.id; b.lastTeam = p.team;
      if (w.pass.to >= 0) w.pass.to = -1;
      p.state = "hold"; p.st = 0; p.vx *= 0.3; p.vy *= 0.3;
      if (shot) { w.stats.saves[p.team]++; w.pp[p.id].sv++; }
      ev(w, shot ? EV.SAVE : EV.CATCH, b.x, b.y, v, p.team);
      return;
    }
    // too hot to hold: parry it away from goal
    const away = p.team === 0 ? 1 : -1;
    const side = b.y < PW / 2 ? -1 : 1;
    b.vx = Math.abs(b.vx) * 0.32 * away + away * 3; b.vy = side * (4 + v * 0.18); b.vz = 2.5;
    b.last = p.id; b.lastTeam = p.team; p.cd = 0.3;
    w.stats.saves[p.team]++; w.pp[p.id].sv++;
    w.pass.to = -1;
    ev(w, EV.SAVE, b.x, b.y, v, p.team);
    return;
  }
  if (b.z > 1.0) { header(w, rand); return; }
  let best: Player | null = null, bd = Infinity;
  const bv = Math.hypot(b.vx, b.vy);
  // a slow ball is easy to take in a stride; a fast one only by getting your body in the way
  const reach = bv < 10 ? REACH : bv > 16 ? P_R + B_R + 0.08 : REACH - ((bv - 10) / 6) * (REACH - P_R - B_R - 0.08);
  for (const p of w.players) {
    if (p.state !== "run" && p.state !== "tackle" || p.cd > 0) continue;
    if (w.rules && (p.x < -0.3 || p.x > PL + 0.3 || p.y < -0.3 || p.y > PW + 0.3)) continue; // off the pitch
    const d = dist(p.x, p.y, b.x, b.y);
    if (d > reach || d >= bd) continue;
    best = p; bd = d;
  }
  if (!best) return;
  const rel = Math.hypot(b.vx - best.vx, b.vy - best.vy);
  if (rel > 17 && bv > 17) {
    // a fierce shot cannons off the body
    const nx = (b.x - best.x) / (bd || 1), ny = (b.y - best.y) / (bd || 1);
    const dot = b.vx * nx + b.vy * ny;
    if (dot < 0) { b.vx = (b.vx - 2 * dot * nx) * 0.45; b.vy = (b.vy - 2 * dot * ny) * 0.45; b.vz = 1.5; }
    b.last = best.id; b.lastTeam = best.team; best.cd = 0.25;
    w.pass.to = -1;
    ev(w, EV.TOUCH, b.x, b.y, rel, best.team);
    return;
  }
  take(w, best);
}

function flight(w: World): void {
  const b = w.ball;
  if (b.z > 0 || b.vz > 0) {
    b.vz -= GRAV * DT;
    const k = Math.exp(-AIR_DRAG * DT);
    b.vx *= k; b.vy *= k;
    b.z += b.vz * DT;
    if (b.z <= 0) {
      b.z = 0;
      if (b.vz < -2) { ev(w, EV.BOUNCE, b.x, b.y, -b.vz); b.vz = -b.vz * 0.45; b.vx *= 0.86; b.vy *= 0.86; }
      else b.vz = 0;
    }
  } else {
    const v = Math.hypot(b.vx, b.vy);
    if (v > 0) {
      const nv = Math.max(0, v - (ROLL + DRAG * v) * DT);
      b.vx *= nv / v; b.vy *= nv / v;
    }
  }
}

/** A ball between waist and jumping height: the nearest outfield player heads it — at goal near the box, clear
 * of his own goal when defending, otherwise down to his feet. */
function header(w: World, rand: () => number): void {
  const b = w.ball;
  if (b.z > 2.45) return;
  let best: Player | null = null, bd = 0.85;
  for (const p of w.players) {
    if (p.state !== "run" || p.cd > 0) continue;
    if (p.role === "gk" && inBox(p.team, p.x, p.y)) continue; // he uses his hands
    // a standing header reaches ~2 m; the man the ball is meant for (or an attacker in the box) jumps for it
    const jumps = w.pass.to === p.id || inBox(1 - p.team, p.x, p.y);
    if (b.z > (jumps ? 2.45 : 1.95)) continue;
    const d = dist(p.x, p.y, b.x, b.y);
    if (d < bd) { bd = d; best = p; }
  }
  if (!best) return;
  // a ball that has all but stopped in the air (the top of a bounce) isn't headed: it drops to the feet
  if (Math.hypot(b.vx, b.vy) < 2.5 && b.vz > -2) return;
  const p = best, v = Math.hypot(b.vx, b.vy), gx = goalX(p.team), dir = p.team === 0 ? 1 : -1;
  const dGoal = dist(b.x, b.y, gx, PW / 2);
  const mine = w.pass.to >= 0 && w.pass.team === p.team;
  if (mine) completePass(w, p); else w.pass.to = -1;
  b.last = p.id; b.lastTeam = p.team;
  p.cd = 0.3;
  w.pp[p.id].hd++; w.pp[p.id].tc++;
  const attacking = dGoal < 10.5 && (gx - b.x) * dir > 0 && Math.abs(b.y - PW / 2) < BOX_W / 2;
  if (attacking) {
    // a header at goal: away from the keeper, down into the ground if he can
    const k = w.players.find((q) => q.team !== p.team && q.role === "gk");
    const side = k ? (k.y > PW / 2 ? -1 : 1) : rand() < 0.5 ? -1 : 1;
    const aim = PW / 2 + side * GOAL_W * (0.12 + 0.22 * rand()) + (rand() - 0.5) * (1.6 + dGoal * 0.25);
    const a = Math.atan2(aim - b.y, gx - b.x);
    const s = Math.min(14, 8.5 + v * 0.22);
    kick(w, p, Math.cos(a) * s, Math.sin(a) * s, -0.5 - rand() * 1.5, EV.HEAD);
    countShot(w, p, a, s);
    w.stats.xg[p.team] += Math.min(0.5, 0.45 - dGoal * 0.025);
    return;
  }
  const ownHalf = (b.x - ownGoalX(p.team)) * dir < PL * 0.4;
  if (ownHalf && b.lastTeam !== p.team) {
    const a = (p.team === 0 ? 0 : Math.PI) + (rand() - 0.5) * 1.1;
    kick(w, p, Math.cos(a) * 10, Math.sin(a) * 10, 4, EV.HEAD);
    return;
  }
  // cushion it down, a little ahead: it drops to his feet (nobody heads it again on the way down)
  kick(w, p, p.fx * 2.2 + b.vx * 0.12, p.fy * 2.2 + b.vy * 0.12, 0.3, EV.HEAD);
  p.cd = 0.5;
  for (const q of w.players) if (q !== p && dist(q.x, q.y, p.x, p.y) < 1.6) q.cd = Math.max(q.cd, 0.3);
}

function clampBall(w: World): void {
  const b = w.ball;
  b.x = clamp(b.x, B_R, PL - B_R); b.y = clamp(b.y, B_R, PW - B_R);
}

const POSTS: [number, number][] = [[0, PW / 2 - GOAL_W / 2], [0, PW / 2 + GOAL_W / 2], [PL, PW / 2 - GOAL_W / 2], [PL, PW / 2 + GOAL_W / 2]];

function goalAndWalls(w: World, px: number, pz: number): void {
  const b = w.ball;
  const mouth = (y: number) => Math.abs(y - PW / 2) < GOAL_W / 2 - B_R;
  // posts (round, thin)
  if (b.z < BAR) for (const [qx, qy] of POSTS) {
    const dx = b.x - qx, dy = b.y - qy, d = Math.hypot(dx, dy), r = B_R + 0.07;
    if (d < r && d > 1e-6) {
      const nx = dx / d, ny = dy / d, dot = b.vx * nx + b.vy * ny;
      if (dot < 0) { b.vx = (b.vx - 2 * dot * nx) * 0.7; b.vy = (b.vy - 2 * dot * ny) * 0.7; ev(w, EV.POST, qx, qy, Math.abs(dot)); }
      b.x = qx + nx * r; b.y = qy + ny * r;
    }
  }
  const inGoalL = b.x < 0, inGoalR = b.x > PL;
  if (inGoalL || inGoalR) {
    const crossing = inGoalL ? px >= 0 : px <= PL;
    if (crossing) {
      // over the crossbar or wide: out of play (rules) or the wall behind (cage); on the bar: it bounces back
      const zAt = pz + (b.z - pz) * 0.5;
      if (!mouth(b.y) || zAt > BAR + B_R) {
        if (w.rules) { outOfPlay(w, "goal", inGoalL ? 0 : 1); return; }
        b.x = inGoalL ? B_R : PL - B_R; b.vx = -b.vx * WALL_E;
        ev(w, EV.BOUNCE, b.x, b.y, Math.abs(b.vx));
      } else if (zAt > BAR - B_R) {
        b.x = inGoalL ? B_R : PL - B_R; b.vx = -b.vx * 0.6; b.vz = -Math.abs(b.vz) * 0.5 - 1;
        ev(w, EV.POST, b.x, b.y, Math.abs(b.vx));
      }
    }
    // inside the goal: the net
    if (b.x < 0 || b.x > PL) {
      if (w.rules && !mouthOrNet(b.y)) { outOfPlay(w, "goal", inGoalL ? 0 : 1); return; }
      if (w.phase === "play" && (inGoalL ? b.x < -B_R : b.x > PL + B_R)) goal(w, inGoalL ? 1 : 0);
      const back = inGoalL ? -GOAL_D + B_R : PL + GOAL_D - B_R;
      if (inGoalL ? b.x < back : b.x > back) { ev(w, EV.NET, back, b.y, Math.abs(b.vx), b.z); b.x = back; b.vx = -b.vx * 0.12; b.vy *= 0.4; }
      const lo = PW / 2 - GOAL_W / 2 + B_R, hi = PW / 2 + GOAL_W / 2 - B_R;
      if (b.y < lo) { b.y = lo; b.vy = Math.abs(b.vy) * 0.3; } else if (b.y > hi) { b.y = hi; b.vy = -Math.abs(b.vy) * 0.3; }
      if (b.z > BAR - B_R) { b.z = BAR - B_R; b.vz = -Math.abs(b.vz) * 0.3; }
      return;
    }
  }
  if (w.rules) { outCheck(w); return; }
  const open = mouth(b.y) && b.z < BAR; // the goal mouths are holes in the end boards
  if (b.x < B_R && !open) { b.x = B_R; if (b.vx < 0) { if (b.vx < -2) ev(w, EV.BOUNCE, b.x, b.y, -b.vx); b.vx = -b.vx * WALL_E; } }
  if (b.x > PL - B_R && !open) { b.x = PL - B_R; if (b.vx > 0) { if (b.vx > 2) ev(w, EV.BOUNCE, b.x, b.y, b.vx); b.vx = -b.vx * WALL_E; } }
  if (b.y < B_R) { b.y = B_R; if (b.vy < 0) { if (b.vy < -2) ev(w, EV.BOUNCE, b.x, b.y, -b.vy); b.vy = -b.vy * WALL_E; } }
  if (b.y > PW - B_R) { b.y = PW - B_R; if (b.vy > 0) { if (b.vy > 2) ev(w, EV.BOUNCE, b.x, b.y, b.vy); b.vy = -b.vy * WALL_E; } }
}
const mouthOrNet = (y: number) => Math.abs(y - PW / 2) < GOAL_W / 2 + 0.05;

/** Rules mode: has the whole ball crossed a line (a dribble or a free ball)? Returns true if it went out. */
function outCheck(w: World): boolean {
  const b = w.ball;
  if (b.y < -B_R || b.y > PW + B_R) { outOfPlay(w, "touch", b.y < 0 ? 0 : 1); return true; }
  if ((b.x < -B_R || b.x > PL + B_R) && !mouthOrNet(b.y)) { outOfPlay(w, "goal", b.x < 0 ? 0 : 1); return true; }
  return false;
}

/** The ball went over a line: a throw-in, a corner or a goal kick, against the team that touched it last. */
export function outOfPlay(w: World, line: "touch" | "goal", side: 0 | 1): void {
  const b = w.ball;
  const last = b.lastTeam === 1 ? 1 : 0;
  const other = (1 - last) as 0 | 1;
  if (line === "touch") {
    w.rs = { kind: "throw", team: other, x: clamp(b.x, 0.6, PL - 0.6), y: side ? PW : 0, taker: -1 };
  } else {
    // the left goal line is team 0's
    const defending = side as 0 | 1;
    const cy = b.y < PW / 2 ? 0.45 : PW - 0.45;
    if (last === defending) {
      w.rs = { kind: "corner", team: (1 - defending) as 0 | 1, x: side ? PL - 0.45 : 0.45, y: cy, taker: -1 };
      w.stats.corners[1 - defending]++;
    } else {
      w.rs = { kind: "goal", team: defending, x: side ? PL - 2.6 : 2.6, y: PW / 2 + (b.y < PW / 2 ? -2.4 : 2.4), taker: -1 };
    }
  }
  if (b.owner >= 0) { const p = w.players[b.owner]; b.vx = p.vx; b.vy = p.vy; }
  b.owner = -1;
  w.rs.taker = takerFor(w, w.rs);
  w.pass.to = -1;
  w.phase = "out"; w.phaseT = 0;
  ev(w, EV.OUT, w.rs.x, w.rs.y, RKINDS.indexOf(w.rs.kind), w.rs.team);
}

/** The dead ball rolls on and stops; it stays in the stadium. */
function deadBall(w: World): void {
  const b = w.ball;
  b.owner = -1;
  flight(w);
  const k = Math.exp(-2.5 * DT);
  b.vx *= k; b.vy *= k;
  b.x = clamp(b.x + b.vx * DT, -3, PL + 3); b.y = clamp(b.y + b.vy * DT, -3, PW + 3);
}

/** Who takes a restart: the keeper takes goal kicks and free kicks in his box, the forward penalties, otherwise the
 * nearest outfield player. */
export function takerFor(w: World, rs: Restart): number {
  const base = rs.team * N;
  if (rs.kind === "goal" || (rs.kind === "free" && inBox(rs.team, rs.x, rs.y))) return base;
  if (rs.kind === "pen") return base + 4;
  let best = base + 1, bd = Infinity;
  for (let i = 1; i < N; i++) {
    const p = w.players[base + i];
    const d = dist(p.x, p.y, rs.x, rs.y) + (p.state === "down" ? 4 : 0);
    if (d < bd) { bd = d; best = p.id; }
  }
  return best;
}

/** Places the ball for the pending restart and hands it to the taker: play waits for his kick. */
export function setRestart(w: World, taker = -1): void {
  const rs = w.rs, b = w.ball;
  rs.taker = taker >= 0 ? taker : rs.taker >= 0 && w.players[rs.taker]?.team === rs.team ? rs.taker : takerFor(w, rs);
  const p = w.players[rs.taker];
  Object.assign(b, { x: rs.x, y: rs.y, z: rs.kind === "throw" ? 2.05 : 0, vx: 0, vy: 0, vz: 0, owner: p.id, last: p.id, lastTeam: p.team });
  // face into the pitch / towards goal
  const gx = goalX(p.team);
  let fx = rs.kind === "throw" ? 0 : gx - rs.x, fy = rs.kind === "throw" ? (rs.y < PW / 2 ? 1 : -1) : PW / 2 - rs.y;
  if (rs.kind === "corner") { fx = (PL / 2 - rs.x) * 0.15; fy = PW / 2 - rs.y; }
  const n = Math.hypot(fx, fy) || 1;
  p.fx = fx / n; p.fy = fy / n;
  p.state = rs.kind === "throw" ? "hold" : "run"; p.st = 0; p.vx = p.vy = 0; p.cd = 0;
  for (const q of w.players) if (q.state === "down" || q.state === "slide" || q.state === "tackle" || q.state === "dive" || (q.state === "hold" && q !== p)) { q.state = "run"; q.st = 0; }
  // at a penalty the keeper stands on his line
  if (rs.kind === "pen") { const k = w.players[(1 - p.team) * N]; k.x = ownGoalX(k.team) + (k.team === 0 ? 0.45 : -0.45); k.y = PW / 2; k.vx = k.vy = 0; }
  w.phase = "setp"; w.phaseT = 0;
  w.pass.to = -1;
  keepOwned(w);
  ev(w, EV.SETP, rs.x, rs.y, RKINDS.indexOf(rs.kind), rs.team);
}

/** At a set piece the other team stands back (outside the box at goal kicks, everyone but the two at a penalty). */
function keepDistance(w: World): void {
  const rs = w.rs, b = w.ball;
  for (const p of w.players) {
    if (p.id === rs.taker) continue;
    const opp = p.team !== rs.team;
    if (rs.kind === "pen") {
      if (p.role === "gk" && opp) { p.x = ownGoalX(p.team) + (p.team === 0 ? 0.45 : -0.45); continue; }
      pushOutOfBox(p, 1 - rs.team);
      pushFrom(p, b.x, b.y, SET_DIST);
      continue;
    }
    if (!opp) continue;
    if (rs.kind === "goal") { pushOutOfBox(p, rs.team); continue; }
    pushFrom(p, b.x, b.y, rs.kind === "throw" ? THROW_DIST : SET_DIST);
  }
}
function pushFrom(p: Player, x: number, y: number, r: number): void {
  const dx = p.x - x, dy = p.y - y, d = Math.hypot(dx, dy);
  if (d >= r) return;
  const k = Math.min(1, 0.25 + 3 * DT);
  const nx = d > 1e-6 ? dx / d : 0, ny = d > 1e-6 ? dy / d : 1;
  p.x += (x + nx * r - p.x) * k; p.y += (y + ny * r - p.y) * k;
}
/** Steps a player out of `team`'s box, the short way. */
function pushOutOfBox(p: Player, team: number): void {
  if (!inBox(team, p.x, p.y)) return;
  const edgeX = team === 0 ? BOX_D + 0.4 : PL - BOX_D - 0.4;
  const dX = Math.abs(p.x - edgeX), dY = Math.min(Math.abs(p.y - (PW / 2 - BOX_W / 2 - 0.4)), Math.abs(p.y - (PW / 2 + BOX_W / 2 + 0.4)));
  const k = 0.3;
  if (dX <= dY) p.x += (edgeX - p.x) * k;
  else { const ty = p.y < PW / 2 ? PW / 2 - BOX_W / 2 - 0.4 : PW / 2 + BOX_W / 2 + 0.4; p.y += (ty - p.y) * k; }
}

function goal(w: World, team: 0 | 1): void {
  w.score[team]++;
  const b = w.ball;
  // the scorer: the last attacker to touch it (an own goal counts for the team that gets the goal)
  w.lastGoal = { team, by: b.last };
  if (b.last >= 0) {
    const sc = w.players[b.last];
    if (sc.team === team) {
      w.pp[sc.id].g++;
      const a = w.assist;
      if (a.to === sc.id && a.from >= 0 && a.from !== sc.id && w.players[a.from].team === team && w.time - a.t < 10) w.pp[a.from].a++;
    }
  }
  w.assist = { from: -1, to: -1, t: -99 };
  w.phase = "goal"; w.phaseT = 0;
  w.pass.to = -1;
  ev(w, EV.GOAL, b.x, b.y, Math.hypot(b.vx, b.vy), team);
}

/** A player's match rating (3–10): a 6 to start, then goals, assists, shots, passing, tackles, saves, discipline,
 * clean sheets and the result. */
export function rating(w: World, p: Player): number {
  const s = w.pp[p.id], conceded = w.score[1 - p.team], won = w.score[p.team] > conceded, lost = w.score[p.team] < conceded;
  let r = 6 + s.g * 1.1 + s.a * 0.7 + s.ot * 0.22 + s.sh * 0.04 + s.po * 0.05 - Math.max(0, s.ps - s.po) * 0.09 + s.tk * 0.22 + s.sv * 0.32 + s.hd * 0.04 - s.fl * 0.15 - s.yc * 0.3;
  if (p.role === "gk") r += conceded === 0 ? 0.7 : -0.25 * conceded;
  else if (p.role === "def") r += conceded === 0 ? 0.45 : -0.1 * conceded;
  r += won ? 0.3 : lost ? -0.3 : 0;
  return Math.max(3, Math.min(10, Math.round(r * 10) / 10));
}
/** The player of the match (the best rating; the winners' on a tie). */
export function playerOfMatch(w: World): number {
  let best = 0, br = -1;
  for (const p of w.players) {
    const r = rating(w, p) + (w.score[p.team] > w.score[1 - p.team] ? 0.05 : 0);
    if (r > br) { br = r; best = p.id; }
  }
  return best;
}
