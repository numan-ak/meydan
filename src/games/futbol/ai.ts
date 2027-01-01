// Team tactics for the five-a-side bots. Pure, no DOM.
//
// Every bot has a role (keeper, defender, midfielder, forward) and a formation slot that slides with the ball
// and steps up or drops off with possession. A few times a second (faster on hard) each bot scores what it
// could do and picks the best, with a little noise:
//  - on the ball: shoot (an expected-goal model × how clear the shooting lanes are), pass or lob to each
//    teammate (how likely the pass arrives, given how fast each opponent can reach the lane, × how dangerous
//    the receiver's spot is), dribble in one of nine directions (space ahead × progress), or clear the ball;
//  - team on the ball: support — test spots around its slot for how good a pass there would be, or run in behind;
//  - other team on the ball: the one or two nearest press and tackle, the rest mark the most dangerous free
//    opponents goal-side, or hold their slot;
//  - loose ball: whoever gets there first chases it, the rest take shape for whoever will win it.
// Movement uses steering behaviours: arrive at a target, pursue the ball's predicted point, keep apart from
// teammates. Keepers have their own logic: angle play, coming out, diving at shots and distributing.
import {
  B_R, BOX_D, BOX_W, P_R, DRIBBLE, DT, GOAL_W, HAND, N, PL, PW, REACH, RUN, SET_DIST, ballAt, crossTo, dist, goalX, inBox, ownGoalX,
  passTime, passTo, shoot, startDive, startSlide, startTackle, type Player, type Skill, type World,
} from "./engine";

export type Level = "easy" | "normal" | "hard";
export interface LevelCfg {
  react: number; speedK: number; noise: number; passErr: number; shotErr: number; skill: Skill;
  keeperReact: number; pressers: number; slide: number; label: string;
  /** how readily bots sprint (0 never … 1 whenever it helps) */ sprint: number;
}
export const LEVELS: Record<Level, LevelCfg> = {
  easy: { react: 0.4, speedK: 0.86, noise: 0.16, passErr: 0.09, shotErr: 0.08, skill: { tackle: 0.42, catchV: 15, reach: 0.82 }, keeperReact: 0.34, pressers: 1, slide: 0, label: "easy", sprint: 0.3 },
  normal: { react: 0.24, speedK: 0.94, noise: 0.07, passErr: 0.045, shotErr: 0.045, skill: { tackle: 0.6, catchV: 18, reach: 0.95 }, keeperReact: 0.2, pressers: 1, slide: 0.25, label: "normal", sprint: 0.65 },
  hard: { react: 0.13, speedK: 1, noise: 0.025, passErr: 0.022, shotErr: 0.028, skill: { tackle: 0.74, catchV: 21, reach: 1.06 }, keeperReact: 0.12, pressers: 2, slide: 0.5, label: "hard", sprint: 1 },
};

export type Act = "shoot" | "pass" | "lob" | "dribble" | "clear" | "press" | "tackle" | "slide" | "mark" | "cover" | "support" | "run" | "chase" | "receive" | "hold" | "keep" | "dive" | "distribute" | "rest" | "cross" | "wall" | "take";
export const ACTS: Act[] = ["shoot", "pass", "lob", "dribble", "clear", "press", "tackle", "slide", "mark", "cover", "support", "run", "chase", "receive", "hold", "keep", "dive", "distribute", "rest", "cross", "wall", "take"];
export interface Option { act: Act; score: number; to: number; x: number; y: number }
export interface Brain { act: Act; score: number; options: Option[]; tx: number; ty: number; to: number; next: number; held: number; seenX: number; seenY: number; shotAt: number }

const sig = (x: number) => 1 / (1 + Math.exp(-x));
const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);

/** 0 at a team's own goal line, 1 at the goal it attacks. */
export const upField = (team: number, x: number) => (team === 0 ? x / PL : 1 - x / PL);
const fromU = (team: number, u: number) => (team === 0 ? u * PL : PL - u * PL);

/** The angle the goal mouth opens from a point. */
export function openAngle(team: number, x: number, y: number): number {
  const gx = goalX(team);
  const a1 = Math.atan2(PW / 2 - GOAL_W / 2 - y, gx - x), a2 = Math.atan2(PW / 2 + GOAL_W / 2 - y, gx - x);
  let d = Math.abs(a2 - a1);
  if (d > Math.PI) d = 2 * Math.PI - d;
  return d;
}
/** Expected goals for an unblocked shot from a spot (a small logistic model on distance and angle). */
export function xgRaw(team: number, x: number, y: number): number {
  const d = dist(x, y, goalX(team), PW / 2);
  return sig(-2.6 + 3.4 * openAngle(team, x, y) - 0.05 * d);
}
/** How dangerous having the ball at a spot is for `team` (0..~1). */
export function threat(team: number, x: number, y: number): number {
  const u = upField(team, x);
  return 0.05 + 0.6 * xgRaw(team, x, y) + 0.12 * u * u;
}

// ---------- formation ----------
const BASE: { att: [number, number]; def: [number, number] }[] = [
  { att: [0.03, 0.5], def: [0.02, 0.5] },
  { att: [0.3, 0.26], def: [0.16, 0.34] },
  { att: [0.3, 0.74], def: [0.16, 0.66] },
  { att: [0.53, 0.5], def: [0.33, 0.5] },
  { att: [0.76, 0.5], def: [0.5, 0.5] },
];
const U_RANGE: [number, number][] = [[0, 0.1], [0.07, 0.62], [0.07, 0.62], [0.18, 0.82], [0.34, 0.92]];
/** A player's formation slot, given who has the ball (1 us, −1 them, 0 loose). */
export function slot(w: World, p: Player, poss: number, bx = w.ball.x, by = w.ball.y): { x: number; y: number } {
  const i = p.id % N;
  const k = (poss + 1) / 2;
  const bu = upField(p.team, bx), bv = by / PW;
  const base = BASE[i];
  let u = base.def[0] + (base.att[0] - base.def[0]) * k;
  let v = base.def[1] + (base.att[1] - base.def[1]) * k;
  if (i > 0) {
    u += (bu - 0.5) * 0.42;
    v += (bv - 0.5) * (i === 4 ? 0.5 : 0.34);
  }
  if (poss < 0 && i > 0) {
    // without the ball: compact across the pitch, and the back two hold one line, goal-side of the ball
    v = 0.5 + (v - 0.5) * 0.78;
    if (i <= 2) u = Math.min(u, Math.max(0.07, bu - 0.09));
  }
  u = clamp(u, U_RANGE[i][0], U_RANGE[i][1]);
  v = clamp(v, 0.08, 0.92);
  return { x: fromU(p.team, u), y: v * PW };
}

// ---------- evaluation ----------
/** How likely a ball from (ax, ay) to (bx, by), taking `t` seconds, gets through the opponents of `team`. */
export function laneSafety(w: World, team: number, ax: number, ay: number, bx: number, by: number, t: number, lob: boolean, fast = false): number {
  const dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy || 1e-6;
  let safe = 1;
  for (const q of w.players) {
    if ((q.team === team && !fast) || q.state === "down" || q.state === "slide") continue;
    if (fast && dist(q.x, q.y, ax, ay) < 0.9) continue; // the shooter himself
    const s = ((q.x - ax) * dx + (q.y - ay) * dy) / L2;
    if (s < 0.02 || s > 1.08) continue;
    if (lob && s < 0.72 && q.role !== "gk") continue;
    const px = ax + dx * s, py = ay + dy * s;
    const perp = dist(q.x, q.y, px, py);
    const reach = q.role === "gk" && inBox(q.team, px, py) ? HAND + 0.4 : fast ? P_R + B_R + 0.1 : REACH;
    const tq = Math.max(0, perp - reach) / RUN + 0.18;
    const tb = Math.max(0.05, s * t);
    const risk = sig(-(tq - tb) * 7);
    safe *= 1 - risk * 0.92;
  }
  return safe;
}
/** Pressure on a spot: 1 with an opponent on top of it, 0 when the nearest is 4 m+ away. */
export function pressure(w: World, team: number, x: number, y: number): number {
  let d = 99;
  for (const q of w.players) if (q.team !== team && q.state !== "down") d = Math.min(d, dist(q.x, q.y, x, y));
  return clamp(1 - (d - 0.6) / 3.4, 0, 1);
}
const loseCost = (team: number, x: number) => 0.06 + 0.3 * (1 - upField(team, x)) ** 2;

export interface ShotEval { xg: number; aimY: number; clear: number }
export function shotEval(w: World, p: Player): ShotEval {
  const b = w.ball, gx = goalX(p.team);
  let best: ShotEval = { xg: 0, aimY: PW / 2, clear: 0 };
  const raw = xgRaw(p.team, b.x, b.y);
  const d = Math.abs(gx - b.x);
  for (const f of [-0.38, -0.2, 0, 0.2, 0.38]) {
    const ay = PW / 2 + f * GOAL_W;
    const t = dist(b.x, b.y, gx, ay) / 26;
    let clear = laneSafety(w, p.team, b.x, b.y, gx, ay, t, false, true);
    // the keeper: how far he has to go to the aim point's line
    const k = w.players.find((q) => q.team !== p.team && q.role === "gk");
    if (k) {
      const s = clamp((k.x - b.x) / (gx - b.x || 1e-6), 0, 1);
      const ky = b.y + (ay - b.y) * s;
      const gap = Math.abs(k.y - ky) - HAND;
      clear *= clamp(0.5 + gap / 3, 0.3, 1);
    }
    const xg = raw * Math.sqrt(clear) * (d < 3 ? 1.1 : 1);
    if (xg > best.xg) best = { xg, aimY: ay, clear };
  }
  return best;
}

export interface PassEval { to: number; x: number; y: number; lob: boolean; safe: number; value: number; score: number; t: number }
/** A pass to a teammate (or a spot), led by his running. */
export function passEval(w: World, p: Player, to: Player | null, tx: number, ty: number, lob: boolean): PassEval {
  const b = w.ball;
  let x = tx, y = ty;
  const d0 = dist(b.x, b.y, x, y);
  const t0 = passTime(d0, lob);
  if (to) { x = clamp(to.x + to.vx * Math.min(0.9, t0) * 0.8, 1, PL - 1); y = clamp(to.y + to.vy * Math.min(0.9, t0) * 0.8, 1, PW - 1); }
  const d = dist(b.x, b.y, x, y);
  const t = passTime(d, lob);
  let safe = laneSafety(w, p.team, b.x, b.y, x, y, t, lob);
  if (lob) safe *= 0.72;
  if (d < 3) safe *= 0.6;
  if (d > 26) safe *= 0.7;
  const pr = pressure(w, p.team, x, y);
  const value = threat(p.team, x, y) * (1 - 0.45 * pr);
  const score = safe * value - (1 - safe) * loseCost(p.team, b.x);
  return { to: to ? to.id : -1, x, y, lob, safe, value, score, t };
}

// ---------- intercepts ----------
export interface Catch { t: number; x: number; y: number }
/** The earliest time a player can reach the ball where it's low enough to play. */
export function interceptFor(p: Player, samples: { x: number; y: number; z: number }[], step = 0.1): Catch {
  const sp = RUN * p.speedK;
  for (let k = 0; k < samples.length; k++) {
    const s = samples[k];
    if (s.z > 1) continue;
    const t = k * step;
    const d = dist(p.x, p.y, s.x, s.y) - REACH;
    if (d <= sp * t + 0.05) return { t, x: s.x, y: s.y };
  }
  const s = samples[samples.length - 1];
  return { t: (samples.length - 1) * step + Math.max(0, dist(p.x, p.y, s.x, s.y) - REACH) / sp, x: s.x, y: s.y };
}
export function ballPath(w: World, n = 31, step = 0.1): { x: number; y: number; z: number }[] {
  const out = [];
  for (let k = 0; k < n; k++) out.push(ballAt(w.ball, k * step));
  return out;
}

// ---------- the team brain ----------
export interface Ctx {
  path: { x: number; y: number; z: number }[];
  catches: Catch[];
  /** per team: the fastest player to the ball (−1 none) and his time */
  first: [number, number]; firstT: [number, number];
  /** possession per team: 1 us, −1 them, 0 loose */
  poss: [number, number];
}

export function context(w: World): Ctx {
  const b = w.ball;
  const path = ballPath(w);
  const catches: Catch[] = w.players.map((p) => {
    if (p.state === "down" || p.state === "slide" || p.state === "dive") return { t: 9, x: b.x, y: b.y };
    if (b.owner >= 0) { const d = Math.max(0, dist(p.x, p.y, b.x, b.y) - REACH); return { t: d / RUN, x: b.x, y: b.y }; }
    return interceptFor(p, path);
  });
  const first: [number, number] = [-1, -1], firstT: [number, number] = [99, 99];
  for (const p of w.players) {
    if (p.role === "gk" && !inBox(p.team, catches[p.id].x, catches[p.id].y)) continue;
    const t = catches[p.id].t + (p.role === "gk" ? 0.25 : 0);
    if (t < firstT[p.team]) { firstT[p.team] = t; first[p.team] = p.id; }
  }
  let poss: [number, number] = [0, 0];
  if (b.owner >= 0) { const t = w.players[b.owner].team; poss = t === 0 ? [1, -1] : [-1, 1]; }
  else if (w.pass.to >= 0) { const t = w.pass.team; poss = t === 0 ? [1, -1] : [-1, 1]; }
  else if (firstT[0] + 0.25 < firstT[1]) poss = [1, -1];
  else if (firstT[1] + 0.25 < firstT[0]) poss = [-1, 1];
  return { path, catches, first, firstT, poss };
}

export function newBrains(): Brain[] {
  return Array.from({ length: 2 * N }, () => ({ act: "rest" as Act, score: 0, options: [], tx: 0, ty: 0, to: -1, next: 0, held: 0, seenX: PL / 2, seenY: PW / 2, shotAt: -1 }));
}

const opt = (act: Act, score: number, to = -1, x = 0, y = 0): Option => ({ act, score, to, x, y });

/** Runs every bot for one tick: decisions when due, steering every tick. `bot(p)` says who the AI drives. */
export function runBots(w: World, brains: Brain[], bot: (p: Player) => boolean, cfgOf: (team: number) => LevelCfg, rand: () => number, ctx: Ctx = context(w)): Ctx {
  if (w.phase === "out" || w.phase === "setp") { setPieces(w, brains, bot, cfgOf, rand, ctx); return ctx; }
  if (w.phase !== "play" && w.phase !== "kickoff") {
    for (const p of w.players) if (bot(p)) { p.mx = 0; p.my = 0; p.spr = false; if (w.phase === "goal") celebrate(w, p, brains[p.id]); }
    return ctx;
  }
  for (const p of w.players) {
    if (!bot(p)) continue;
    const br = brains[p.id], cfg = cfgOf(p.team);
    p.speedK = cfg.speedK;
    if (w.phase === "kickoff") { p.mx = p.my = 0; p.spr = false; br.act = "rest"; if (w.ball.owner === p.id) br.next = Math.max(br.next, w.time + 0.15); continue; }
    if (p.role === "gk") { p.spr = false; keeper(w, p, br, cfg, ctx, rand); continue; }
    if (w.time >= br.next || (w.pass.to === p.id && br.act !== "receive" && w.ball.owner < 0)) {
      decide(w, p, br, cfg, ctx, rand);
      br.next = w.time + cfg.react * (0.75 + 0.5 * rand());
    }
    execute(w, p, br, ctx);
    sprint(w, p, br, cfg);
  }
  return ctx;
}

/** Bots sprint when it pays — chasing, pressing, a run in behind, open grass on the ball — if their legs allow. */
function sprint(w: World, p: Player, br: Brain, cfg: LevelCfg): void {
  const spare = p.stam > 0.15 + (1 - cfg.sprint) * 0.6;
  let want = false;
  if (cfg.sprint > 0 && spare) {
    const d = dist(p.x, p.y, br.tx, br.ty);
    if (br.act === "chase" || br.act === "receive") want = dist(p.x, p.y, w.ball.x, w.ball.y) > 3.5;
    else if (br.act === "press") want = d > 4 || (w.ball.owner >= 0 && dist(p.x, p.y, w.ball.x, w.ball.y) > 3);
    else if (br.act === "run") want = d > 3;
    else if (br.act === "dribble") want = br.score > 0.2 && pressure(w, p.team, p.x, p.y) < 0.35 && p.stam > 0.45;
    else if (br.act === "cover" || br.act === "mark" || br.act === "hold" || br.act === "support") want = d > 9;
  }
  p.spr = want;
}

// ---------- set pieces ----------
/** Where the restart is (the ball is only put there once the dead-ball moment is over). */
const spotOf = (w: World) => ({ x: w.rs.x, y: w.rs.y });
/** A set piece near goal: corners, penalties and free kicks within shooting range get their own shapes. */
function bigSetPiece(w: World): boolean {
  const rs = w.rs;
  if (rs.kind === "corner" || rs.kind === "pen") return true;
  return rs.kind === "free" && dist(rs.x, rs.y, goalX(rs.team), PW / 2) < 22 && upField(rs.team, rs.x) > 0.55;
}

function setPieces(w: World, brains: Brain[], bot: (p: Player) => boolean, cfgOf: (team: number) => LevelCfg, rand: () => number, ctx: Ctx): void {
  const rs = w.rs, b = w.ball, sp = spotOf(w);
  const big = bigSetPiece(w);
  for (const p of w.players) {
    if (!bot(p)) continue;
    const br = brains[p.id], cfg = cfgOf(p.team);
    p.speedK = cfg.speedK; p.spr = false;
    if (p.state !== "run" && p.state !== "hold") { p.mx = p.my = 0; continue; }
    // the taker: to the ball while it's dead, then the kick
    const taking = rs.taker === p.id;
    if (taking) {
      br.act = "take"; br.tx = sp.x; br.ty = sp.y; br.options = [opt("take", 1, -1, sp.x, sp.y)];
      if (w.phase === "out") { arrive(p, sp.x, sp.y); p.spr = dist(p.x, p.y, sp.x, sp.y) > 5; continue; }
      p.mx = p.my = 0;
      if (b.owner !== p.id) continue;
      if (br.next < w.time - 30 || w.phaseT < 0.05) br.next = w.time + 0.9 + cfg.react * 2 + rand() * 0.6;
      if (w.time >= br.next || w.phaseT > 6) takeSetPiece(w, p, br, cfg, ctx, rand);
      continue;
    }
    if (p.role === "gk") {
      const gx = ownGoalX(p.team), dir = p.team === 0 ? 1 : -1;
      if (rs.kind === "pen" && rs.team !== p.team) { br.act = "keep"; arrive(p, gx + dir * 0.45, PW / 2); continue; }
      if (rs.team === p.team && !big) { const s = slot(w, p, 1, sp.x, sp.y); br.act = "hold"; br.tx = s.x; br.ty = s.y; arrive(p, s.x, s.y); continue; }
      // on his line, a step towards the near post
      const ty = clamp(PW / 2 + (sp.y - PW / 2) * 0.12, PW / 2 - GOAL_W / 2 + 0.6, PW / 2 + GOAL_W / 2 - 0.6);
      br.act = "keep"; br.tx = gx + dir * 0.9; br.ty = ty; br.options = [opt("keep", 1, -1, br.tx, br.ty)];
      arrive(p, br.tx, br.ty);
      continue;
    }
    const t = big ? bigSpot(w, p) : null;
    if (t) {
      br.act = t.act; br.tx = t.x; br.ty = t.y; br.to = t.to; br.options = [opt(t.act, 1, t.to, t.x, t.y)];
      arrive(p, t.x, t.y); separate(w, p);
      p.spr = dist(p.x, p.y, t.x, t.y) > 8;
      continue;
    }
    // a throw-in, a goal kick, a free kick far out: the usual shape around where the ball will be
    if (w.time >= br.next) {
      const poss = p.team === rs.team ? 1 : -1;
      const s = slot(w, p, poss, sp.x, sp.y);
      let tx = s.x, ty = s.y, act: Act = poss > 0 ? "support" : "cover";
      if (poss > 0 && rs.kind === "throw") {
        // the nearest two offer a short throw: one down the line, one inside
        const near = w.players.filter((q) => q.team === p.team && q.role !== "gk" && q.id !== rs.taker).sort((a, c) => dist(a.x, a.y, sp.x, sp.y) - dist(c.x, c.y, sp.x, sp.y));
        const idx = near.findIndex((q) => q.id === p.id), dir = p.team === 0 ? 1 : -1, inside = sp.y < PW / 2 ? 1 : -1;
        if (idx === 0) { tx = sp.x + dir * 6; ty = sp.y + inside * 3; act = "support"; }
        else if (idx === 1) { tx = sp.x - dir * 2; ty = sp.y + inside * 7.5; act = "support"; }
      } else if (poss < 0) {
        // mark the most dangerous man near the ball
        const opp = markTarget(w, p);
        if (opp) { const gx = ownGoalX(p.team), d = dist(opp.x, opp.y, gx, PW / 2) || 1; tx = opp.x + ((gx - opp.x) / d) * 1.5; ty = opp.y + ((PW / 2 - opp.y) / d) * 1.5; act = "mark"; br.to = opp.id; }
      }
      br.act = act; br.tx = clamp(tx, 1, PL - 1); br.ty = clamp(ty, 1, PW - 1); br.options = [opt(act, 0.5, br.to, br.tx, br.ty)];
      br.next = w.time + cfg.react;
    }
    arrive(p, br.tx, br.ty); separate(w, p);
  }
  void ctx;
}

function markTarget(w: World, p: Player): Player | null {
  let best: Player | null = null, bs = -1;
  for (const q of w.players) {
    if (q.team === p.team || q.role === "gk" || q.id === w.rs.taker) continue;
    const s = threat(q.team, q.x, q.y) - dist(p.x, p.y, q.x, q.y) * 0.01;
    // don't all pick the same one: the nearer teammate takes him
    let taken = false;
    for (const m of w.players) if (m.team === p.team && m.id !== p.id && m.role !== "gk" && dist(m.x, m.y, q.x, q.y) < dist(p.x, p.y, q.x, q.y) - 1.5) { taken = true; break; }
    if (!taken && s > bs) { bs = s; best = q; }
  }
  return best;
}

/** Spots at corners, penalties and free kicks near goal. */
function bigSpot(w: World, p: Player): { x: number; y: number; act: Act; to: number } | null {
  const rs = w.rs, i = p.id % N, att = p.team === rs.team;
  const aTeam = rs.team, gx = goalX(aTeam), dir = aTeam === 0 ? 1 : -1; // the goal under attack, and which way is "in"
  const side = rs.y < PW / 2 ? -1 : 1; // the ball's side
  if (rs.kind === "pen") {
    // everyone on the edge of the box, spread out
    const ex = gx - dir * (BOX_D + 1.2);
    return { x: ex - dir * (att ? 0 : 1.5), y: PW / 2 + (i - 2.5) * 2.6 * (att ? 1 : -1), act: "hold", to: -1 };
  }
  if (rs.kind === "corner") {
    if (att) {
      if (i === 4) return { x: gx - dir * 2.4, y: PW / 2 + side * 1.6, act: "run", to: -1 };         // near post
      if (i === 3) return { x: gx - dir * 3.2, y: PW / 2 - side * 2.4, act: "run", to: -1 };         // far post
      if (i === 2) return { x: gx - dir * 8.5, y: PW / 2 - side * 1.5, act: "support", to: -1 };     // edge of the box
      return { x: PL / 2 + dir * 3, y: PW / 2, act: "hold", to: -1 };                             // stays back
    }
    const og = gx; // defending the goal under attack
    if (i === 1) return { x: og - dir * 0.8, y: PW / 2 + side * (GOAL_W / 2 - 0.4), act: "cover", to: -1 }; // on the near post
    const opp = w.players[aTeam * N + (i === 2 ? 4 : i === 3 ? 3 : 2)];
    const gyM = PW / 2;
    const d = dist(opp.x, opp.y, og, gyM) || 1;
    return { x: opp.x + ((og - opp.x) / d) * 1.1, y: opp.y + ((gyM - opp.y) / d) * 1.1, act: "mark", to: opp.id };
  }
  // a free kick in range
  const bx = rs.x, by = rs.y;
  if (att) {
    if (i === 4) return { x: gx - dir * 3.5, y: PW / 2 + side * 1.5, act: "run", to: -1 };
    if (i === 3) return { x: gx - dir * 4.5, y: PW / 2 - side * 2.8, act: "run", to: -1 };
    const s = slot(w, p, 1, bx, by);
    return { x: s.x, y: s.y, act: "hold", to: -1 };
  }
  // the wall: two men on the line from the ball to the near-post half of the goal
  if (i === 1 || i === 3) {
    const ty = PW / 2 + Math.sign(by - PW / 2 || 1) * GOAL_W * 0.22;
    const d = dist(bx, by, gx, ty) || 1, ux = (gx - bx) / d, uy = (ty - by) / d;
    const off = i === 1 ? -0.55 : 0.55;
    return { x: bx + ux * (SET_DIST + 0.2) - uy * off, y: by + uy * (SET_DIST + 0.2) + ux * off, act: "wall", to: -1 };
  }
  const opp = w.players[aTeam * N + (i === 2 ? 4 : 3)];
  const d = dist(opp.x, opp.y, gx, PW / 2) || 1;
  return { x: opp.x + ((gx - opp.x) / d) * 1.1, y: opp.y + ((PW / 2 - opp.y) / d) * 1.1, act: "mark", to: opp.id };
}

/** A bot takes the set piece: the best option for the kind of restart. */
function takeSetPiece(w: World, p: Player, br: Brain, cfg: LevelCfg, _ctx: Ctx, rand: () => number): void {
  const rs = w.rs, b = w.ball, err = () => (rand() - 0.5) * 2 * cfg.passErr;
  const mates = w.players.filter((q) => q.team === p.team && q.id !== p.id);
  const options: Option[] = [];
  if (rs.kind === "pen") {
    const side = rand() < 0.5 ? -1 : 1, edge = GOAL_W / 2 - 0.5 - (1 - cfg.sprint) * 0.5 * rand();
    const aim = PW / 2 + side * edge * (rand() < 0.15 ? 0 : 0.6 + 0.4 * rand());
    br.act = "shoot"; br.options = [opt("shoot", 1, -1, goalX(p.team), aim)];
    shoot(w, p, aim, 0.7 + 0.25 * rand(), (rand() - 0.5) * 2 * cfg.shotErr * 1.2);
    w.stats.xg[p.team] += 0.75;
    return;
  }
  if (rs.kind === "free") {
    const se = shotEval(w, p);
    const dGoal = dist(b.x, b.y, goalX(p.team), PW / 2);
    if (dGoal < 22) options.push(opt("shoot", se.xg * 1.7 - (dGoal > 17 ? 0.05 : 0), -1, goalX(p.team), se.aimY));
  }
  if (rs.kind === "corner" || (rs.kind === "free" && upField(p.team, b.x) > 0.6)) {
    const c = bestCross(w, p);
    if (c) options.push(opt("cross", c.score + (rs.kind === "corner" ? 0.12 : 0), c.to, c.x, c.y));
  }
  const throwIn = rs.kind === "throw";
  for (const q of mates) {
    if (q.role === "gk" && rs.kind !== "goal") continue;
    const d = dist(b.x, b.y, q.x, q.y);
    if (throwIn && d > 20) continue;
    for (const lob of throwIn ? [true] : [false, true]) {
      if (lob && !throwIn && d < 10) continue;
      const pe = passEval(w, p, q, q.x, q.y, lob);
      options.push(opt(lob ? "lob" : "pass", pe.score + (q.role === "gk" ? -0.15 : 0), q.id, pe.x, pe.y));
    }
  }
  // nothing good: a long ball up the pitch
  options.push(opt("clear", throwIn ? -0.3 : -0.05, -1, fromU(p.team, 0.78), b.y < PW / 2 ? PW * 0.7 : PW * 0.3));
  for (const o of options) o.score += (rand() - 0.5) * cfg.noise;
  options.sort((a, c) => c.score - a.score);
  const pick = options[0];
  br.options = topDistinct(options);
  br.act = pick.act; br.to = pick.to; br.tx = pick.x; br.ty = pick.y;
  if (pick.act === "shoot") {
    shoot(w, p, pick.y, 0.78, (rand() - 0.5) * 2 * cfg.shotErr, 0.4);
    w.stats.xg[p.team] += Math.min(0.5, xgRaw(p.team, b.x, b.y) * 0.6);
  } else if (pick.act === "cross") doCross(w, p, w.players[pick.to], pick.x, pick.y, err());
  else if (pick.act === "pass" || pick.act === "lob") doPass(w, p, w.players[pick.to], pick.x, pick.y, pick.act === "lob" || throwIn, err());
  else passTo(w, p, pick.x, pick.y, true, (rand() - 0.5) * 0.25);
}

// ---------- crosses ----------
export interface CrossEval { to: number; x: number; y: number; score: number }
/** From a wide spot near goal: the best teammate to cross to (a ball that meets him at head height). */
export function bestCross(w: World, p: Player): CrossEval | null {
  const b = w.ball, gx = goalX(p.team);
  let best: CrossEval | null = null;
  const keeper = w.players.find((q) => q.team !== p.team && q.role === "gk");
  for (const q of w.players) {
    if (q.team !== p.team || q === p || q.role === "gk" || q.state === "down") continue;
    const d = dist(q.x, q.y, gx, PW / 2);
    if (d > 13) continue;
    const t = 0.55 + dist(b.x, b.y, q.x, q.y) * 0.045;
    const x = clamp(q.x + q.vx * t * 0.8, 0.5, PL - 0.5), y = clamp(q.y + q.vy * t * 0.8, 0.5, PW - 0.5);
    // who else gets there: a defender near the spot, or the keeper off his line
    let safe = 1;
    for (const o of w.players) {
      if (o.team === p.team || o.state === "down") continue;
      const od = dist(o.x, o.y, x, y) - (o.role === "gk" ? HAND + 1.2 : 0.9);
      const qd = dist(q.x, q.y, x, y);
      safe *= 1 - 0.85 * sig(-(od - qd) * 1.6);
    }
    if (keeper && dist(keeper.x, keeper.y, x, y) < 2.6) safe *= 0.55;
    const value = 0.08 + 0.55 * xgRaw(p.team, x, y);
    const score = safe * value - (1 - safe) * 0.05;
    if (!best || score > best.score) best = { to: q.id, x, y, score };
  }
  return best;
}
export function doCross(w: World, p: Player, to: Player | null, x: number, y: number, err: number): void {
  const t = crossTo(w, p, x, y, err);
  w.stats.passes[p.team]++; w.pp[p.id].ps++;
  w.pass = { to: to ? to.id : -1, from: p.id, team: p.team, t: w.time + t };
}

function celebrate(w: World, p: Player, br: Brain) {
  br.act = "rest"; br.options = [];
  if (w.lastGoal.team === p.team && p.role !== "gk") {
    // drift towards the corner flag by the goal they scored in, slowly
    const gx = goalX(p.team) - (p.team === 0 ? 6 : -6), gy = w.ball.y < PW / 2 ? 3 : PW - 3;
    arrive(p, gx + (p.id % 3) * (p.team === 0 ? -1.5 : 1.5), gy + (p.id % 2) * 1.5, 0.45);
  }
}

function decide(w: World, p: Player, br: Brain, cfg: LevelCfg, ctx: Ctx, rand: () => number): void {
  const b = w.ball;
  const noise = () => (rand() - 0.5) * 2 * cfg.noise;
  const options: Option[] = [];
  const mates = w.players.filter((q) => q.team === p.team && q.id !== p.id);
  if (b.owner === p.id) {
    // ---- on the ball ----
    const se = shotEval(w, p);
    const dGoal = dist(b.x, b.y, goalX(p.team), PW / 2);
    // a shot ends the move: it's worth its goal chance, and a miss usually gives the ball away
    options.push(opt("shoot", se.xg * 1.6 - (1 - se.xg) * 0.05 + (dGoal < 7 ? 0.08 : 0) - Math.max(0, dGoal - 14) * 0.005 - (dGoal > 24 ? 0.2 : 0), -1, goalX(p.team), se.aimY));
    let bestPass: PassEval | null = null;
    for (const q of mates) {
      if (q.state === "down") continue;
      for (const lob of [false, true]) {
        if (lob && dist(b.x, b.y, q.x, q.y) < 10) continue;
        const pe = passEval(w, p, q, q.x, q.y, lob);
        let sc = pe.score + (q.role === "gk" ? -0.12 : 0);
        // switching the play: a ball to the far flank when that side is quiet
        if (Math.abs(pe.y - b.y) > 13 && pressure(w, p.team, pe.x, pe.y) < 0.3) sc += 0.035;
        // the return ball of a one-two to the man who just gave it
        if (w.assist.to === p.id && w.assist.from === q.id && w.time - w.assist.t < 2.5 && upField(p.team, pe.x) > upField(p.team, b.x)) sc += 0.05;
        options.push(opt(lob ? "lob" : "pass", sc, q.id, pe.x, pe.y));
        if (!bestPass || sc > bestPass.score) bestPass = { ...pe, score: sc };
      }
    }
    // a cross from a wide spot in the last third
    if (upField(p.team, b.x) > 0.62 && Math.abs(b.y - PW / 2) > 5.5) {
      const c = bestCross(w, p);
      if (c) options.push(opt("cross", c.score + 0.03, c.to, c.x, c.y));
    }
    // dribbling: nine directions around "towards goal"
    const ga = Math.atan2(PW / 2 - p.y, goalX(p.team) - p.x);
    let bestDr = opt("dribble", -1);
    for (const off of [0, -0.6, 0.6, -1.2, 1.2, -1.75, 1.75, -2.4, 2.4]) {
      const a = ga + off;
      const tx = clamp(p.x + Math.cos(a) * 3.6, 1.2, PL - 1.2), ty = clamp(p.y + Math.sin(a) * 3.6, 1.2, PW - 1.2);
      let safe = 1;
      for (const q of w.players) {
        if (q.team === p.team || q.state === "down") continue;
        const tq = Math.max(0, dist(q.x, q.y, tx, ty) - 1) / RUN, tu = 3.6 / DRIBBLE;
        const near = dist(q.x, q.y, p.x, p.y) < 1.4 ? 0.25 : 0;
        safe *= 1 - Math.min(0.95, sig(-(tq - tu) * 5) * 0.75 + near);
      }
      let sc = safe * threat(p.team, tx, ty) * 0.95 - (1 - safe) * loseCost(p.team, p.x) + (br.act === "dribble" && Math.abs(Math.atan2(br.ty - p.y, br.tx - p.x) - a) < 0.5 ? 0.02 : 0);
      // wing play: in midfield, carry it down a quiet flank rather than into a crowded middle
      const um = upField(p.team, p.x);
      if (um > 0.3 && um < 0.75 && Math.abs(ty - PW / 2) > 7 && pressure(w, p.team, p.x, PW / 2) > 0.3) sc += 0.025 * safe;
      if (sc > bestDr.score) bestDr = opt("dribble", sc, -1, tx, ty);
    }
    options.push(bestDr);
    const pr = pressure(w, p.team, b.x, b.y);
    const u = upField(p.team, b.x);
    options.push(opt("clear", u < 0.35 ? pr * (0.35 - u) * 1.6 : -0.5, -1, fromU(p.team, 0.8), b.y < PW / 2 ? PW * 0.8 : PW * 0.2));
    for (const o of options) o.score += noise();
    options.sort((a, c) => c.score - a.score);
    const pick = options[0];
    br.options = topDistinct(options);
    br.act = pick.act; br.score = pick.score; br.to = pick.to; br.tx = pick.x; br.ty = pick.y;
    if (pick.act === "shoot") {
      const power = clamp(0.55 + dGoal / 30, 0.55, 1);
      shoot(w, p, pick.y, power, (rand() - 0.5) * 2 * cfg.shotErr * (0.6 + power));
      w.stats.xg[p.team] += Math.min(0.95, xgRaw(p.team, b.x, b.y) * 0.8);
    } else if (pick.act === "pass" || pick.act === "lob") {
      const to = w.players[pick.to];
      doPass(w, p, to, pick.x, pick.y, pick.act === "lob", (rand() - 0.5) * 2 * cfg.passErr);
    } else if (pick.act === "cross") {
      doCross(w, p, w.players[pick.to], pick.x, pick.y, (rand() - 0.5) * 2 * cfg.passErr);
    } else if (pick.act === "clear") {
      passTo(w, p, pick.x, pick.y, true, (rand() - 0.5) * 0.3);
    }
    return;
  }

  const poss = ctx.poss[p.team];
  if (w.pass.to === p.id && b.owner < 0) {
    const c = ctx.catches[p.id];
    br.options = [opt("receive", 1, -1, c.x, c.y)];
    br.act = "receive"; br.score = 1; br.tx = c.x; br.ty = c.y; br.to = -1;
    return;
  }
  if (b.owner < 0 && ctx.first[p.team] === p.id) {
    const c = ctx.catches[p.id];
    options.push(opt("chase", 0.9 - Math.min(0.6, c.t * 0.2), -1, c.x, c.y));
  }
  const s = slot(w, p, poss);
  if (poss > 0) {
    // ---- support the ball ----
    const carrier = b.owner >= 0 ? w.players[b.owner] : null;
    const from = carrier ?? null;
    let best = opt("support", -1);
    const cands: [number, number, Act][] = [];
    for (const ox of [-3.5, 0, 3.5]) for (const oy of [-3.5, 0, 3.5]) cands.push([s.x + ox, s.y + oy, "support"]);
    const dir = p.team === 0 ? 1 : -1;
    if (p.role === "fwd" || p.role === "mid") {
      cands.push([p.x + dir * 7, p.y + (PW / 2 - p.y) * 0.3, "run"], [p.x + dir * 6, p.y < PW / 2 ? p.y + 4 : p.y - 4, "run"]);
    }
    // a teammate wide in the last third: attack the near post, the far post and the spot
    const wide = carrier && upField(p.team, carrier.x) > 0.6 && Math.abs(carrier.y - PW / 2) > 5.5;
    const box: [number, number][] = [];
    if (wide && (p.role === "fwd" || p.role === "mid")) {
      const gx = goalX(p.team), side = carrier!.y < PW / 2 ? -1 : 1;
      box.push([gx - dir * 2.6, PW / 2 + side * 1.4], [gx - dir * 3.4, PW / 2 - side * 2.6], [gx - dir * 6, PW / 2]);
      for (const [bx, by] of box) cands.push([bx, by, "run"]);
    }
    // give and go: after a pass, the passer bursts forward for the return
    const gave = carrier && w.assist.to === carrier.id && w.assist.from === p.id && w.time - w.assist.t < 2.5;
    if (gave) cands.push([p.x + dir * 8, p.y + (carrier!.y - p.y) * -0.2, "run"]);
    for (const [cx0, cy0, act] of cands) {
      const cx = clamp(cx0, 1.5, PL - 1.5), cy = clamp(cy0, 1.5, PW - 1.5);
      let sc = 0;
      if (from) { const pe = passEval(w, from, null, cx, cy, false); sc = pe.score * 0.9 + pe.safe * 0.05; }
      else sc = threat(p.team, cx, cy) * 0.5;
      sc -= Math.max(0, dist(cx, cy, s.x, s.y) - 5) * 0.025;
      for (const q of mates) if (dist(q.x, q.y, cx, cy) < 4.5) sc -= 0.05;
      if (act === "run") sc += 0.02;
      if (box.some(([bx, by]) => bx === cx0 && by === cy0)) sc = Math.max(sc, threat(p.team, cx, cy) * 0.75 + 0.04 - dist(p.x, p.y, cx, cy) * 0.004);
      if (gave && act === "run" && cx0 === p.x + dir * 8) sc += 0.08;
      if (sc > best.score) best = opt(act, sc, -1, cx, cy);
    }
    options.push(best, opt("hold", 0.12, -1, s.x, s.y));
  } else if (poss < 0) {
    // ---- defend ----
    const owner = b.owner >= 0 ? w.players[b.owner] : null;
    const ranked = w.players.filter((q) => q.team === p.team && q.role !== "gk").sort((a, c) => ctx.catches[a.id].t - ctx.catches[c.id].t);
    const rank = ranked.findIndex((q) => q.id === p.id);
    const ownU = upField(p.team, b.x);
    // pressing triggers: a man receiving with his back to the goal he attacks, one trapped on the touchline, a loose ball
    const dirO = owner ? (owner.team === 0 ? 1 : -1) : 0;
    const trigger = owner ? owner.fx * dirO < -0.3 || owner.y < 3 || owner.y > PW - 3 : Math.hypot(b.vx, b.vy) < 4;
    const called = w.time < w.press2[p.team];
    const pressers = Math.min(3, cfg.pressers + (ownU < 0.3 && cfg.pressers < 2 ? 1 : 0) + (trigger && cfg.pressers > 1 ? 1 : 0) + (called ? 1 : 0));
    const tc = ctx.catches[p.id].t;
    const pressScore = rank < pressers ? 0.95 - rank * 0.2 - tc * 0.08 : 0.25 - tc * 0.08;
    if (owner) {
      const gx = ownGoalX(p.team);
      const dd = dist(p.x, p.y, owner.x, owner.y);
      const gs = dist(p.x, p.y, gx, PW / 2) < dist(owner.x, owner.y, gx, PW / 2) + 0.5; // goal-side
      if (rank < pressers && dd < 1.5 && p.cd <= 0) options.push(opt("tackle", 1.05 + (gs ? 0.05 : 0), owner.id, owner.x, owner.y));
      if (cfg.slide > 0 && rank < pressers && dd < 2.6 && dd > 1.1 && !gs && upField(p.team, owner.x) < 0.45 && rand() < cfg.slide)
        options.push(opt("slide", 1.0, owner.id, b.x, b.y));
      options.push(opt("press", pressScore, owner.id, owner.x, owner.y));
    } else {
      const c = ctx.catches[p.id];
      options.push(opt("press", pressScore * 0.9, -1, c.x, c.y));
    }
    // marking: the most dangerous opponents not already marked by someone nearer
    const threats = w.players.filter((q) => q.team !== p.team && q.role !== "gk" && q.id !== b.owner)
      .map((q) => ({ q, th: threat(q.team, q.x, q.y) })).sort((a, c) => c.th - a.th);
    const markers = ranked.filter((_q, i) => i >= pressers);
    const taken = new Set<number>();
    let mine: Player | null = null;
    for (const { q } of threats) {
      let bestM: Player | null = null, bd = 99;
      for (const m of markers) { if (taken.has(m.id)) continue; const d = dist(m.x, m.y, q.x, q.y); if (d < bd) { bd = d; bestM = m; } }
      if (!bestM) break;
      taken.add(bestM.id);
      if (bestM.id === p.id) { mine = q; break; }
    }
    if (mine) {
      const gx = ownGoalX(p.team), gy = PW / 2;
      const d = dist(mine.x, mine.y, gx, gy) || 1;
      const mx = mine.x + ((gx - mine.x) / d) * 1.7 + (b.x - mine.x) * 0.06, my = mine.y + ((gy - mine.y) / d) * 1.7 + (b.y - mine.y) * 0.06;
      const th = threat(mine.team, mine.x, mine.y);
      options.push(opt("mark", 0.3 + th * 0.9, mine.id, mx, my));
    }
    // cover: behind a teammate who has gone to press (a defender), or hold the slot, a little narrower
    const presser = ranked[0];
    if (p.role === "def" && presser && presser.id !== p.id && rank >= pressers && ownU < 0.6) {
      const gx = ownGoalX(p.team), d = dist(presser.x, presser.y, gx, PW / 2) || 1;
      options.push(opt("cover", 0.36, presser.id, presser.x + ((gx - presser.x) / d) * 3.5, presser.y + ((PW / 2 - presser.y) / d) * 3.5));
    } else options.push(opt("cover", 0.32, -1, s.x, s.y + (PW / 2 - s.y) * 0.25));
  } else {
    options.push(opt("hold", 0.3, -1, s.x, s.y));
  }
  for (const o of options) o.score += noise() * 0.5;
  options.sort((a, c) => c.score - a.score);
  const pick = options[0];
  br.options = topDistinct(options);
  br.act = pick.act; br.score = pick.score; br.to = pick.to; br.tx = pick.x; br.ty = pick.y;
  if (pick.act === "tackle") startTackle(Object.assign(p, { mx: (pick.x - p.x), my: (pick.y - p.y) }));
  else if (pick.act === "slide") { const d = dist(p.x, p.y, pick.x, pick.y) || 1; p.mx = (pick.x - p.x) / d; p.my = (pick.y - p.y) / d; startSlide(p); }
}

/** The best option of each kind, best first (for the console). */
function topDistinct(options: Option[]): Option[] {
  const seen = new Set<Act>(), out: Option[] = [];
  for (const o of options) { if (seen.has(o.act)) continue; seen.add(o.act); out.push({ ...o }); if (out.length >= 4) break; }
  return out;
}

export function doPass(w: World, p: Player, to: Player | null, x: number, y: number, lob: boolean, err: number): void {
  const t = passTo(w, p, x, y, lob, err);
  w.stats.passes[p.team]++; w.pp[p.id].ps++;
  w.pass = { to: to ? to.id : -1, from: p.id, team: p.team, t: w.time + t };
}

// ---------- steering ----------
/** Sets p.mx/my to arrive at (x, y): full speed far away, easing in over the last 2 m. */
export function arrive(p: Player, x: number, y: number, maxK = 1): void {
  const dx = x - p.x, dy = y - p.y, d = Math.hypot(dx, dy);
  if (d < 0.15) { p.mx = 0; p.my = 0; return; }
  const k = Math.min(maxK, d / 2);
  p.mx = (dx / d) * k; p.my = (dy / d) * k;
}
function separate(w: World, p: Player): void {
  let sx = 0, sy = 0;
  for (const q of w.players) {
    if (q === p || q.team !== p.team) continue;
    const dx = p.x - q.x, dy = p.y - q.y, d = Math.hypot(dx, dy);
    if (d > 0 && d < 2.6) { const k = (1 - d / 2.6) * 0.6; sx += (dx / d) * k; sy += (dy / d) * k; }
  }
  p.mx += sx; p.my += sy;
}

function execute(w: World, p: Player, br: Brain, ctx: Ctx): void {
  const b = w.ball;
  if (p.state !== "run" && p.state !== "hold") { p.mx = p.my = 0; return; }
  switch (br.act) {
    case "dribble": {
      if (b.owner !== p.id) { br.next = Math.min(br.next, w.time); arrive(p, b.x, b.y); break; }
      // keep going; ease around the nearest opponent ahead
      const dx = br.tx - p.x, dy = br.ty - p.y, d = Math.hypot(dx, dy) || 1;
      const hx = dx / d, hy = dy / d;
      let mx = hx, my = hy;
      for (const q of w.players) {
        if (q.team === p.team) continue;
        const ox = q.x - p.x, oy = q.y - p.y, od = Math.hypot(ox, oy);
        if (od > 3 || od < 0.01) continue;
        if ((ox * hx + oy * hy) / od < 0.2) continue; // not ahead
        const s = ox * -hy + oy * hx; // which side of our line he is on
        const k = (1 - od / 3) * 0.9 * (s > 0 ? -1 : 1);
        mx += -hy * k; my += hx * k;
      }
      const n = Math.hypot(mx, my) || 1;
      p.mx = mx / n; p.my = my / n;
      if (d < 0.8) br.next = Math.min(br.next, w.time);
      break;
    }
    case "chase": case "receive": {
      const c = ctx.catches[p.id];
      if (b.owner >= 0) { br.next = Math.min(br.next, w.time); arrive(p, b.x, b.y); break; }
      // run to the catch point, and meet the ball once it's close
      const d = dist(p.x, p.y, b.x, b.y);
      if (d < 2.5 && b.z < 1) arrive(p, b.x, b.y); else arrive(p, c.x, c.y);
      if (br.act === "receive" && w.pass.to !== p.id) br.next = Math.min(br.next, w.time);
      break;
    }
    case "press": {
      if (b.owner >= 0 && w.players[b.owner].team !== p.team) {
        const o = w.players[b.owner];
        const gx = ownGoalX(p.team), gy = PW / 2;
        const d = dist(o.x, o.y, gx, gy) || 1;
        // goal-side of the carrier, then onto the ball
        const close = dist(p.x, p.y, o.x, o.y) < 2.2;
        const tx = close ? b.x : o.x + ((gx - o.x) / d) * 1.2 + o.vx * 0.25, ty = close ? b.y : o.y + ((gy - o.y) / d) * 1.2 + o.vy * 0.25;
        arrive(p, tx, ty);
      } else { const c = ctx.catches[p.id]; arrive(p, c.x, c.y); }
      break;
    }
    case "mark": {
      const q = w.players[br.to];
      if (!q) { arrive(p, br.tx, br.ty); break; }
      const gx = ownGoalX(p.team), gy = PW / 2, d = dist(q.x, q.y, gx, gy) || 1;
      arrive(p, q.x + ((gx - q.x) / d) * 1.7 + (b.x - q.x) * 0.06, q.y + ((gy - q.y) / d) * 1.7 + (b.y - q.y) * 0.06);
      separate(w, p);
      break;
    }
    case "tackle": case "slide":
      arrive(p, b.x, b.y);
      break;
    default:
      arrive(p, br.tx, br.ty);
      separate(w, p);
  }
}

// ---------- keepers ----------
const BAR_CLAIM = 2.5;
function keeper(w: World, p: Player, br: Brain, cfg: LevelCfg, ctx: Ctx, rand: () => number): void {
  const b = w.ball, gx = ownGoalX(p.team), dir = p.team === 0 ? 1 : -1;
  // he sees the ball a little late
  const k = Math.min(1, DT / Math.max(0.02, cfg.keeperReact * 0.5));
  br.seenX += (b.x - br.seenX) * k; br.seenY += (b.y - br.seenY) * k;
  if (p.state === "hold" || b.owner === p.id) {
    if (p.state === "run" && inBox(p.team, p.x, p.y)) { p.state = "hold"; br.held = 0; }
    br.held += DT;
    br.act = "distribute";
    // step forward to the edge of the six, then play it out
    arrive(p, gx + dir * 2.4, PW / 2 + (p.y - PW / 2) * 0.5, 0.5);
    if (br.held > 0.9 + rand() * 0.02 + (cfg.react - 0.13) * 2) {
      let best: PassEval | null = null;
      const opts: Option[] = [];
      for (const q of w.players) {
        if (q.team !== p.team || q === p) continue;
        for (const lob of [false, true]) {
          if (lob && dist(p.x, p.y, q.x, q.y) < 12) continue;
          const pe = passEval(w, p, q, q.x, q.y, lob);
          opts.push(opt(lob ? "lob" : "pass", pe.score, q.id, pe.x, pe.y));
          if (!best || pe.score > best.score) best = pe;
        }
      }
      opts.sort((a, c) => c.score - a.score);
      br.options = topDistinct(opts);
      if (best && best.score > 0.02) doPass(w, p, w.players[best.to], best.x, best.y, best.lob, (rand() - 0.5) * cfg.passErr);
      else passTo(w, p, gx + dir * PL * 0.65, b.y < PW / 2 ? PW * 0.75 : PW * 0.25, true, (rand() - 0.5) * 0.2);
      br.held = 0;
    } else if (br.held > 0.05) br.options = [opt("distribute", 1)];
    return;
  }
  br.held = 0;
  if (p.state !== "run") { p.mx = p.my = 0; return; }
  // a shot coming? read where it crosses his line and dive if he can't get there walking
  const speed = Math.hypot(b.vx, b.vy);
  if (b.owner < 0 && b.lastTeam !== p.team && speed > 7 && Math.sign(b.vx) === -dir) {
    if (br.shotAt < 0) br.shotAt = w.time;
    const t = (p.x - b.x) / (b.vx || 1e-6);
    if (t > 0 && t < 1.4) {
      const yy = b.y + b.vy * t;
      const onGoal = Math.abs(yy - PW / 2) < GOAL_W / 2 + 0.6;
      if (onGoal) {
        br.act = "dive"; br.tx = p.x; br.ty = clamp(yy, PW / 2 - GOAL_W / 2 - 0.4, PW / 2 + GOAL_W / 2 + 0.4);
        br.options = [opt("dive", 1, -1, br.tx, br.ty)];
        const seen = w.time - br.shotAt >= cfg.keeperReact;
        const gap = Math.abs(br.ty - p.y);
        if (seen && gap > HAND * 0.7 && t < 0.55) startDive(p, p.x, br.ty);
        else if (seen) arrive(p, p.x, br.ty);
        else { p.mx = p.my = 0; }
        return;
      }
    }
  } else br.shotAt = -1;
  const u = upField(p.team, b.x);
  // a cross or a high ball dropping into his six-yard area: come and claim it
  if (b.owner < 0 && b.lastTeam !== p.team && (b.z > 0.8 || b.vz > 1.5)) {
    for (let k = 1; k < ctx.path.length; k++) {
      const s = ctx.path[k], t = k * 0.1;
      if (s.z > BAR_CLAIM || Math.abs(s.x - gx) > 5.5 || Math.abs(s.y - PW / 2) > 6) continue;
      if (dist(p.x, p.y, s.x, s.y) - HAND <= RUN * cfg.speedK * (t + 0.05) - cfg.keeperReact * 2) {
        br.act = "chase"; br.tx = s.x; br.ty = s.y; br.options = [opt("chase", 1, -1, s.x, s.y), opt("keep", 0.4)];
        arrive(p, s.x, s.y); return;
      }
      break;
    }
  }
  // come out for a loose ball in the box when he's the first to it
  const c = ctx.catches[p.id];
  if (b.owner < 0 && ctx.first[p.team] === p.id && inBox(p.team, c.x, c.y) && c.t < ctx.firstT[1 - p.team] + 0.1) {
    br.act = "chase"; br.options = [opt("chase", 1, -1, c.x, c.y)];
    arrive(p, c.x, c.y); return;
  }
  // an attacker through on goal inside the box: rush him and smother
  if (b.owner >= 0 && w.players[b.owner].team !== p.team && inBox(p.team, b.x, b.y)) {
    const d = dist(p.x, p.y, b.x, b.y);
    br.act = "press"; br.options = [opt("press", 1, b.owner, b.x, b.y), opt("keep", 0.5)];
    if (d < 1.2 && p.cd <= 0 && rand() < 0.2) { p.mx = b.x - p.x; p.my = b.y - p.y; startTackle(p); return; }
    arrive(p, b.x, b.y); return;
  }
  // angle play: on the line from the goal centre to the ball, further out the further the ball
  const sx = br.seenX, sy = br.seenY;
  const dg = dist(sx, sy, gx, PW / 2);
  const out = clamp(dg * 0.12, 0.6, u < 0.4 ? 2.8 : 3.6);
  const ang = Math.atan2(sy - PW / 2, sx - gx);
  let tx = gx + Math.cos(ang) * out, ty = PW / 2 + Math.sin(ang) * out;
  ty = clamp(ty, PW / 2 - GOAL_W / 2 - 0.3, PW / 2 + GOAL_W / 2 + 0.3);
  tx = dir > 0 ? clamp(tx, 0.5, BOX_D - 1) : clamp(tx, PL - BOX_D + 1, PL - 0.5);
  if (Math.abs(ty - PW / 2) > BOX_W / 2) ty = PW / 2;
  br.act = "keep"; br.tx = tx; br.ty = ty;
  br.options = [opt("keep", 0.6 + 0.4 * (1 - u), -1, tx, ty)];
  arrive(p, tx, ty);
}

// ---------- humans ----------
export interface HumanPass { to: number; x: number; y: number; lob: boolean }
/** The teammate a human's pass goes to: the best one roughly where the stick points (or into space).
 * `through`: played into the space ahead of him, for him to run onto. */
export function humanPass(w: World, p: Player, dx: number, dy: number, through = false): HumanPass {
  const b = w.ball;
  let n = Math.hypot(dx, dy);
  if (n < 0.2) { dx = p.fx; dy = p.fy; n = 1; }
  dx /= n; dy /= n;
  const dir = p.team === 0 ? 1 : -1;
  let best: HumanPass | null = null, bs = -9;
  for (const q of w.players) {
    if (q.team !== p.team || q === p) continue;
    const vx = q.x - b.x, vy = q.y - b.y, d = Math.hypot(vx, vy) || 1;
    const cos = (vx * dx + vy * dy) / d;
    if (cos < 0.45) continue;
    let pe: PassEval;
    if (through) {
      // lead him: into the space towards goal, a bit along his run and the stick
      const lead = clamp(4 + d * 0.18, 4, 9);
      const rx = dir * 0.75 + q.vx * 0.06 + dx * 0.35, ry = q.vy * 0.06 + dy * 0.35 + (PW / 2 - q.y) * 0.01;
      const rn = Math.hypot(rx, ry) || 1;
      const tx = clamp(q.x + (rx / rn) * lead, 1.5, PL - 1.5), ty = clamp(q.y + (ry / rn) * lead, 1.5, PW - 1.5);
      pe = passEval(w, p, null, tx, ty, false);
      pe.to = q.id;
    } else {
      const ground = passEval(w, p, q, q.x, q.y, false);
      const lob = d > 11 ? passEval(w, p, q, q.x, q.y, true) : null;
      pe = lob && lob.safe > ground.safe + 0.2 ? lob : ground;
    }
    let sc = cos * 1.6 + pe.safe * 0.6 - d / 70 - (q.role === "gk" ? 0.5 : 0);
    if (through) sc += upField(p.team, q.x) * 0.5 - (q.role === "gk" ? 2 : 0);
    // the return of a one-two: the man who just gave it to you and went
    if (w.assist.to === p.id && w.assist.from === q.id && w.time - w.assist.t < 3 && upField(p.team, q.x) > upField(p.team, p.x)) sc += 0.45;
    if (sc > bs) { bs = sc; best = { to: q.id, x: pe.x, y: pe.y, lob: pe.lob }; }
  }
  if (best) return best;
  const far = through ? 14 : 11;
  return { to: -1, x: clamp(b.x + dx * far, 1, PL - 1), y: clamp(b.y + dy * far, 1, PW - 1), lob: false };
}
/** A human's lofted ball: a cross to a man in the box from a wide spot near goal, otherwise a chipped pass. */
export function humanLob(w: World, p: Player, dx: number, dy: number): HumanPass & { cross: boolean } {
  const b = w.ball;
  const wide = upField(p.team, b.x) > 0.6 && Math.abs(b.y - PW / 2) > 4.5;
  if (wide || w.rs.kind === "corner" && w.phase === "setp") {
    // the stick picks near or far post when it leans across; otherwise the best-placed man
    const gx = goalX(p.team), dir = p.team === 0 ? 1 : -1;
    const c = bestCross(w, p);
    if (c && c.score > 0.02 && Math.abs(dy) < 0.5) return { to: c.to, x: c.x, y: c.y, lob: true, cross: true };
    const side = Math.abs(dy) >= 0.5 ? Math.sign(dy) : b.y < PW / 2 ? 1 : -1;
    const ty = PW / 2 + side * 2.2, tx = gx - dir * 3.2;
    let to = -1, bd = 7;
    for (const q of w.players) if (q.team === p.team && q !== p && q.role !== "gk") { const d = dist(q.x, q.y, tx, ty); if (d < bd) { bd = d; to = q.id; } }
    return { to, x: tx, y: ty, lob: true, cross: true };
  }
  const hp = humanPass(w, p, dx, dy);
  if (hp.to >= 0) {
    const q = w.players[hp.to];
    const pe = passEval(w, p, q, q.x, q.y, true);
    return { to: q.id, x: pe.x, y: pe.y, lob: true, cross: false };
  }
  return { ...hp, lob: true, cross: false };
}
/** Where a human's shot goes: the stick's sideways part picks the corner, otherwise away from the keeper. */
export function humanAim(w: World, p: Player, dy: number): number {
  const k = w.players.find((q) => q.team !== p.team && q.role === "gk");
  // the stick's component across the pitch (y) relative to the direction of attack
  if (Math.abs(dy) > 0.35) return PW / 2 + Math.sign(dy) * GOAL_W * 0.36;
  if (k) return k.y > PW / 2 ? PW / 2 - GOAL_W * 0.33 : PW / 2 + GOAL_W * 0.33;
  return PW / 2;
}

/** Which teammate a human on `team` should control now (never the keeper); `taken` are other humans' players. */
export function bestToControl(w: World, team: number, ctx: Ctx, taken: number[], current: number): number {
  const b = w.ball;
  if (b.owner >= 0 && w.players[b.owner].team === team && w.players[b.owner].role !== "gk" && !taken.includes(b.owner)) return b.owner;
  if (w.pass.to >= 0 && w.pass.team === team && w.players[w.pass.to].role !== "gk" && !taken.includes(w.pass.to)) return w.pass.to;
  let best = current, bt = current >= 0 ? ctx.catches[current].t - 0.35 : 99;
  for (const p of w.players) {
    if (p.team !== team || p.role === "gk" || taken.includes(p.id)) continue;
    const t = ctx.catches[p.id].t;
    if (t < bt) { bt = t; best = p.id; }
  }
  return best;
}
/** Switch button: the next-best teammate to the ball other than the current one; with the stick pushed, the one
 * that way (from the current player), nearer the ball first. */
export function switchTo(w: World, team: number, ctx: Ctx, taken: number[], current: number, sx = 0, sy = 0): number {
  let best = current, bt = 99;
  const m = Math.hypot(sx, sy), cur = current >= 0 ? w.players[current] : null;
  for (const p of w.players) {
    if (p.team !== team || p.role === "gk" || p.id === current || taken.includes(p.id)) continue;
    let t = ctx.catches[p.id].t;
    if (m > 0.5 && cur) {
      const vx = p.x - cur.x, vy = p.y - cur.y, d = Math.hypot(vx, vy) || 1;
      const cos = (vx * sx + vy * sy) / (d * m);
      t = t * 0.35 + (1 - cos) * 3 + d * 0.02;
    }
    if (t < bt) { bt = t; best = p.id; }
  }
  return best;
}
