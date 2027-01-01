// Five-a-side football in a walled cage: the physics of the players and the ball, kicks, tackles, keepers'
// hands, goals, the clock and the match phases. Pure, no DOM. Distances are metres, times seconds.
//
// The pitch is a cage (like indoor five-a-side): the ball bounces off the walls, so there are no throw-ins,
// corners or goal kicks, and no offside and no fouls. Team 0 attacks towards x = PL, team 1 towards x = 0;
// ends don't swap at half time.

export const PL = 48, PW = 30;            // pitch length (x) and width (y)
export const GOAL_W = 6, GOAL_D = 1.6, BAR = 2.1;
export const BOX_D = 7.5, BOX_W = 15;     // the keeper's area: where he may use his hands
export const CIRCLE = 4.5;
export const DT = 1 / 60;
export const P_R = 0.55, B_R = 0.22;      // player and ball radius
export const N = 5;                       // players a side
export const GRAV = 13;                   // a little heavier than real: snappier lobs
export const ROLL = 2.6, DRAG = 0.32, AIR_DRAG = 0.1;
export const RUN = 6.6, DRIBBLE = 5.9, ACC = 30;
export const REACH = P_R + B_R + 0.35;    // a player takes a loose ball this close
export const HAND = 0.85, DIVE_HAND = 1.15;
export const MAX_SHOT = 31;
export const WALL_E = 0.62;

export type Role = "gk" | "def" | "mid" | "fwd";
export const ROLES: Role[] = ["gk", "def", "def", "mid", "fwd"];
export const NUMS = [1, 4, 5, 8, 9];
export type PState = "run" | "tackle" | "slide" | "down" | "dive" | "hold";
export const PSTATES: PState[] = ["run", "tackle", "slide", "down", "dive", "hold"];
export type Phase = "kickoff" | "play" | "goal" | "half" | "full";
export const PHASES: Phase[] = ["kickoff", "play", "goal", "half", "full"];

export interface Player {
  id: number; team: 0 | 1; role: Role; num: number;
  x: number; y: number; vx: number; vy: number;
  /** facing, a unit vector */ fx: number; fy: number;
  state: PState; st: number;
  /** desired move this tick, magnitude 0..1 */ mx: number; my: number;
  /** top speed factor (difficulty) */ speedK: number;
  /** can't touch the ball again until this runs out (after a kick) */ cd: number;
  /** slide / dive direction */ dx: number; dy: number;
}
export interface Ball { x: number; y: number; z: number; vx: number; vy: number; vz: number; owner: number; last: number; lastTeam: number }
export interface Stats {
  poss: [number, number]; shots: [number, number]; onT: [number, number]; xg: [number, number];
  passes: [number, number]; passOk: [number, number]; tackles: [number, number]; saves: [number, number];
}
/** Events since the view last looked: a code, x, y (and a strength). */
export const EV = { KICK: 1, SHOT: 2, BOUNCE: 3, POST: 4, TACKLE: 5, SAVE: 6, CATCH: 7, GOAL: 8, WHISTLE: 9, TOUCH: 10, NET: 11 } as const;
export interface Ev { k: number; x: number; y: number; v: number; team: number }
export interface World {
  players: Player[]; ball: Ball;
  score: [number, number];
  half: 1 | 2; halfLen: number; clock: number;
  phase: Phase; phaseT: number; kickTeam: 0 | 1;
  /** the last goal: team, scorer id */ lastGoal: { team: number; by: number };
  /** an open pass: who it's meant for (−1 none) and from which team */ pass: { to: number; from: number; team: number; t: number };
  stats: Stats;
  ev: Ev[];
  time: number;
}

const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
export const dist = (ax: number, ay: number, bx: number, by: number) => Math.hypot(ax - bx, ay - by);
/** the goal a team attacks */
export const goalX = (team: number) => (team === 0 ? PL : 0);
export const ownGoalX = (team: number) => (team === 0 ? 0 : PL);
export const inBox = (team: number, x: number, y: number) => Math.abs(y - PW / 2) < BOX_W / 2 && (team === 0 ? x < BOX_D : x > PL - BOX_D);

function newStats(): Stats {
  return { poss: [0, 0], shots: [0, 0], onT: [0, 0], xg: [0, 0], passes: [0, 0], passOk: [0, 0], tackles: [0, 0], saves: [0, 0] };
}

export function newWorld(halfLen = 90): World {
  const players: Player[] = [];
  for (let t = 0; t < 2; t++) for (let i = 0; i < N; i++) {
    players.push({ id: t * N + i, team: t as 0 | 1, role: ROLES[i], num: NUMS[i], x: 0, y: 0, vx: 0, vy: 0, fx: t ? -1 : 1, fy: 0, state: "run", st: 0, mx: 0, my: 0, speedK: 1, cd: 0, dx: 0, dy: 0 });
  }
  const w: World = {
    players, ball: { x: PL / 2, y: PW / 2, z: 0, vx: 0, vy: 0, vz: 0, owner: -1, last: -1, lastTeam: -1 },
    score: [0, 0], half: 1, halfLen, clock: 0, phase: "kickoff", phaseT: 0, kickTeam: 0,
    lastGoal: { team: -1, by: -1 }, pass: { to: -1, from: -1, team: -1, t: 0 }, stats: newStats(), ev: [], time: 0,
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
    p.vx = p.vy = 0; p.fx = p.team === 0 ? 1 : -1; p.fy = 0; p.state = "run"; p.st = 0; p.cd = 0; p.mx = p.my = 0;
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
/** A kick: the ball leaves `p`'s foot with this velocity. */
export function kick(w: World, p: Player, vx: number, vy: number, vz: number, kind: number = EV.KICK): void {
  const b = w.ball;
  b.owner = -1;
  if (b.z < 0.05) b.z = 0.05;
  b.vx = vx; b.vy = vy; b.vz = vz;
  b.last = p.id; b.lastTeam = p.team;
  p.cd = 0.28;
  if (p.state === "hold") { p.state = "run"; p.st = 0; }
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
    const v = (d * 0.86) / tAir;
    kick(w, p, dx * v, dy * v, vz);
    return tAir + 0.25;
  }
  const r = rollSpeed(d, arriveFor(d));
  const v = Math.min(27, r.v);
  kick(w, p, dx * v, dy * v, 0.4);
  return r.t;
}

/** A shot at the goal mouth: aim is the y on the goal line, power 0..1. */
export function shoot(w: World, p: Player, aimY: number, power: number, err = 0, lift = 0): void {
  const b = w.ball, gx = goalX(p.team);
  const a = Math.atan2(aimY - b.y, gx - b.x) + err;
  const v = 14 + 17 * clamp(power, 0, 1);
  kick(w, p, Math.cos(a) * v, Math.sin(a) * v, 1 + 3.6 * power * power + lift, EV.SHOT);
  w.stats.shots[p.team]++;
  // on target? project the straight line to the goal line
  const t = (gx - b.x) / (Math.cos(a) * v || 1e-6);
  const yy = b.y + Math.sin(a) * v * t;
  if (t > 0 && Math.abs(yy - PW / 2) < GOAL_W / 2) w.stats.onT[p.team]++;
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
  if (w.phase === "play") {
    w.clock += DT;
    const b = w.ball;
    const pt = b.owner >= 0 ? w.players[b.owner].team : b.lastTeam;
    if (pt >= 0) w.stats.poss[pt] += DT;
  }
  movePlayers(w);
  collidePlayers(w);
  tackles(w, rand, skill);
  moveBall(w, skill);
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
/** After the half-time break: second-half kick-off by the team that didn't start. */
export function secondHalf(w: World): void {
  w.half = 2; w.clock = 0;
  kickoff(w, w.kickTeam === 0 ? 1 : 0);
}
/** After a goal's pause: the team that conceded kicks off. */
export function afterGoal(w: World): void {
  kickoff(w, w.lastGoal.team === 0 ? 1 : 0);
}

function movePlayers(w: World): void {
  const b = w.ball;
  for (const p of w.players) {
    if (p.cd > 0) p.cd -= DT;
    if (p.st > 0) { p.st -= DT; if (p.st <= 0) { p.st = 0; if (p.state === "slide") { p.state = "down"; p.st = 0.45; } else if (p.state === "dive") { p.state = "down"; p.st = 0.5; } else if (p.state === "tackle" || p.state === "down") p.state = "run"; } }
    if (p.state === "slide" || p.state === "dive") {
      const k = Math.exp(-(p.state === "slide" ? 2.2 : 3) * DT);
      p.vx *= k; p.vy *= k;
    } else if (p.state === "down") {
      p.vx *= 0.85; p.vy *= 0.85;
    } else {
      const own = b.owner === p.id;
      let top = (own ? DRIBBLE : RUN) * p.speedK;
      if (p.state === "tackle") top *= 1.35;
      if (p.state === "hold") top *= 0.6;
      let mx = p.mx, my = p.my;
      if (p.state === "tackle") { mx = p.dx; my = p.dy; }
      const m = Math.hypot(mx, my);
      if (m > 1) { mx /= m; my /= m; }
      const tx = mx * top, ty = my * top;
      let ax = (tx - p.vx) / DT, ay = (ty - p.vy) / DT;
      const a = Math.hypot(ax, ay), lim = ACC * (own ? 0.85 : 1);
      if (a > lim) { ax *= lim / a; ay *= lim / a; }
      p.vx += ax * DT; p.vy += ay * DT;
      const sp = Math.hypot(p.vx, p.vy);
      // face where you run; with the stick still, keep facing (or turn to it)
      if (m > 0.15) { const k = own ? 0.22 : 0.35, nx = p.fx + (mx / Math.min(1, m) - p.fx) * k, ny = p.fy + (my / Math.min(1, m) - p.fy) * k, n = Math.hypot(nx, ny) || 1; p.fx = nx / n; p.fy = ny / n; }
      else if (sp > 0.6) { const nx = p.fx + (p.vx / sp - p.fx) * 0.2, ny = p.fy + (p.vy / sp - p.fy) * 0.2, n = Math.hypot(nx, ny) || 1; p.fx = nx / n; p.fy = ny / n; }
    }
    p.x += p.vx * DT; p.y += p.vy * DT;
    // walls; keepers may step onto their goal line, nobody walks into the goal
    const r = P_R * 0.8;
    p.x = clamp(p.x, r, PL - r); p.y = clamp(p.y, r, PW - r);
  }
}

function collidePlayers(w: World): void {
  const ps = w.players, d0 = P_R * 2;
  for (let i = 0; i < ps.length; i++) for (let j = i + 1; j < ps.length; j++) {
    const a = ps[i], c = ps[j];
    const dx = c.x - a.x, dy = c.y - a.y, d2 = dx * dx + dy * dy;
    if (d2 >= d0 * d0 || d2 < 1e-9) continue;
    const d = Math.sqrt(d2), push = (d0 - d) / 2, nx = dx / d, ny = dy / d;
    // a sliding player bowls the other over
    if (a.state === "slide" && c.team !== a.team && c.state === "run") trip(w, c, a);
    else if (c.state === "slide" && a.team !== c.team && a.state === "run") trip(w, a, c);
    a.x -= nx * push; a.y -= ny * push; c.x += nx * push; c.y += ny * push;
  }
}
function trip(w: World, victim: Player, by: Player): void {
  if (victim.role === "gk" && inBox(victim.team, victim.x, victim.y)) return;
  victim.state = "down"; victim.st = 0.6;
  const b = w.ball;
  if (b.owner === victim.id) {
    b.owner = -1; b.vx = by.dx * 5 + victim.vx * 0.3; b.vy = by.dy * 5 + victim.vy * 0.3; b.vz = 1.2;
    b.last = by.id; b.lastTeam = by.team;
    w.stats.tackles[by.team]++;
    ev(w, EV.TACKLE, b.x, b.y, 1, by.team);
  }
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
      if (owner) { w.stats.tackles[p.team]++; owner.cd = 0.4; }
      ev(w, EV.TACKLE, b.x, b.y, 1, p.team);
      p.state = "down"; p.st = 0.35;
      continue;
    }
    // a standing tackle: win it outright, or poke it loose, or miss and stumble
    if (!owner) { take(w, p); continue; }
    const r = rand(), s = skill(p).tackle;
    if (r < s * 0.75) { take(w, p); owner.cd = 0.45; w.stats.tackles[p.team]++; ev(w, EV.TACKLE, b.x, b.y, 1, p.team); }
    else if (r < s) { b.owner = -1; b.vx = (b.x - owner.x) * 4 + p.dx * 2; b.vy = (b.y - owner.y) * 4 + p.dy * 2; b.vz = 0.4; b.last = p.id; b.lastTeam = p.team; owner.cd = 0.3; p.cd = 0.15; w.stats.tackles[p.team]++; ev(w, EV.TACKLE, b.x, b.y, 0, p.team); }
    else { p.cd = 0.35; ev(w, EV.TOUCH, b.x, b.y, 0, p.team); }
    if (r >= s) { p.state = "down"; p.st = 0.4; } else { p.state = "run"; p.st = 0; }
  }
}

function take(w: World, p: Player): void {
  const b = w.ball;
  const was = b.owner >= 0 ? w.players[b.owner] : null;
  b.owner = p.id;
  if (w.pass.to >= 0) {
    if (w.players[w.pass.to].team === p.team && w.pass.team === p.team) w.stats.passOk[p.team]++;
    w.pass.to = -1;
  }
  if (!was && (b.last !== p.id || Math.hypot(b.vx, b.vy) > 3)) ev(w, EV.TOUCH, b.x, b.y, Math.hypot(b.vx, b.vy), p.team);
  b.last = p.id; b.lastTeam = p.team;
  b.z = 0; b.vz = 0;
}

/** The owner carries the ball just in front of his feet (in his hands, for a keeper holding it). */
function keepOwned(w: World): void {
  const b = w.ball;
  if (b.owner < 0) return;
  const p = w.players[b.owner];
  if (p.state === "down" || p.state === "slide") { b.owner = -1; return; }
  const off = p.state === "hold" ? 0.45 : P_R + B_R + 0.12;
  const tx = p.x + p.fx * off, ty = p.y + p.fy * off;
  b.vx = p.vx + (tx - b.x) * 18; b.vy = p.vy + (ty - b.y) * 18;
  b.x += (tx - b.x) * 0.55; b.y += (ty - b.y) * 0.55;
  b.z = p.state === "hold" ? 1.0 : 0; b.vz = 0;
}

function moveBall(w: World, skill: (p: Player) => Skill): void {
  const b = w.ball;
  if (b.owner >= 0) {
    keepOwned(w);
    if (b.owner >= 0) { clampBall(w); return; }
  }
  // free ball: flight, bounces, rolling
  const px = b.x, pz = b.z;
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
      if (shot) w.stats.saves[p.team]++;
      ev(w, shot ? EV.SAVE : EV.CATCH, b.x, b.y, v, p.team);
      return;
    }
    // too hot to hold: parry it away from goal
    const away = p.team === 0 ? 1 : -1;
    const side = b.y < PW / 2 ? -1 : 1;
    b.vx = Math.abs(b.vx) * 0.32 * away + away * 3; b.vy = side * (4 + v * 0.18); b.vz = 2.5;
    b.last = p.id; b.lastTeam = p.team; p.cd = 0.3;
    w.stats.saves[p.team]++;
    w.pass.to = -1;
    ev(w, EV.SAVE, b.x, b.y, v, p.team);
    return;
  }
  if (b.z > 1.0) return;
  let best: Player | null = null, bd = Infinity;
  const bv = Math.hypot(b.vx, b.vy);
  // a slow ball is easy to take in a stride; a fast one only by getting your body in the way
  const reach = bv < 10 ? REACH : bv > 16 ? P_R + B_R + 0.08 : REACH - ((bv - 10) / 6) * (REACH - P_R - B_R - 0.08);
  for (const p of w.players) {
    if (p.state !== "run" && p.state !== "tackle" || p.cd > 0) continue;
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
      // over the crossbar or wide: it's the wall behind; on the bar: it bounces back
      const zAt = pz + (b.z - pz) * 0.5;
      if (!mouth(b.y) || zAt > BAR + B_R) {
        b.x = inGoalL ? B_R : PL - B_R; b.vx = -b.vx * WALL_E;
        ev(w, EV.BOUNCE, b.x, b.y, Math.abs(b.vx));
      } else if (zAt > BAR - B_R) {
        b.x = inGoalL ? B_R : PL - B_R; b.vx = -b.vx * 0.6; b.vz = -Math.abs(b.vz) * 0.5 - 1;
        ev(w, EV.POST, b.x, b.y, Math.abs(b.vx));
      }
    }
    // inside the goal: the net
    if (b.x < 0 || b.x > PL) {
      if (w.phase === "play" && (inGoalL ? b.x < -B_R : b.x > PL + B_R)) goal(w, inGoalL ? 1 : 0);
      const back = inGoalL ? -GOAL_D + B_R : PL + GOAL_D - B_R;
      if (inGoalL ? b.x < back : b.x > back) { ev(w, EV.NET, back, b.y, Math.abs(b.vx), b.z); b.x = back; b.vx = -b.vx * 0.12; b.vy *= 0.4; }
      const lo = PW / 2 - GOAL_W / 2 + B_R, hi = PW / 2 + GOAL_W / 2 - B_R;
      if (b.y < lo) { b.y = lo; b.vy = Math.abs(b.vy) * 0.3; } else if (b.y > hi) { b.y = hi; b.vy = -Math.abs(b.vy) * 0.3; }
      if (b.z > BAR - B_R) { b.z = BAR - B_R; b.vz = -Math.abs(b.vz) * 0.3; }
      return;
    }
  }
  const open = mouth(b.y) && b.z < BAR; // the goal mouths are holes in the end boards
  if (b.x < B_R && !open) { b.x = B_R; if (b.vx < 0) { if (b.vx < -2) ev(w, EV.BOUNCE, b.x, b.y, -b.vx); b.vx = -b.vx * WALL_E; } }
  if (b.x > PL - B_R && !open) { b.x = PL - B_R; if (b.vx > 0) { if (b.vx > 2) ev(w, EV.BOUNCE, b.x, b.y, b.vx); b.vx = -b.vx * WALL_E; } }
  if (b.y < B_R) { b.y = B_R; if (b.vy < 0) { if (b.vy < -2) ev(w, EV.BOUNCE, b.x, b.y, -b.vy); b.vy = -b.vy * WALL_E; } }
  if (b.y > PW - B_R) { b.y = PW - B_R; if (b.vy > 0) { if (b.vy > 2) ev(w, EV.BOUNCE, b.x, b.y, b.vy); b.vy = -b.vy * WALL_E; } }
}

function goal(w: World, team: 0 | 1): void {
  w.score[team]++;
  const b = w.ball;
  // the scorer: the last attacker to touch it (an own goal counts for the team that gets the goal)
  w.lastGoal = { team, by: b.last };
  w.phase = "goal"; w.phaseT = 0;
  w.pass.to = -1;
  ev(w, EV.GOAL, b.x, b.y, Math.hypot(b.vx, b.vy), team);
}
