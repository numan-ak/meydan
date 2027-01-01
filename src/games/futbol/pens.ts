// Penalty shoot-out (cup knock-outs that end level): five kicks each, then sudden death. Each team shoots at
// the goal it attacked, so its own keeper's hands work as in open play. The kicker stands behind the spot,
// runs up and strikes; the keeper guesses and dives. Pure: it lines players up in an engine World and
// judges each kick; the view drives the kicker (a human's aim and power, or the AI's) and the keepers.
import { BOX_D, GOAL_W, N, PL, PW, dist, goalX, ownGoalX, shoot, startDive, type Player, type World } from "./engine";

export const SPOT = 6;               // metres from the goal line
export const ORDER = [4, 3, 1, 2, 0]; // who takes the kicks (forward first, keeper last)

export type PState = "aim" | "runup" | "flight" | "result" | "done";
export interface Pens {
  /** each team's kicks so far: true scored, false missed/saved */ kicks: [boolean[], boolean[]];
  first: 0 | 1; turn: 0 | 1; state: PState; t: number;
  kicker: number; keeper: number;
  /** the kick being taken: aim on the goal line (y), power 0..1, error (rad) */ aim: number; power: number; err: number;
  /** the keeper's plan: dive to this y at time `diveAt` (−1: stay) */ diveY: number; diveAt: number;
  last: boolean | null;
  /** score when the kick was struck (to see a goal) */ goals0: number;
  winner: -1 | 0 | 1;
}

export function newPens(first: 0 | 1): Pens {
  return { kicks: [[], []], first, turn: first, state: "aim", t: 0, kicker: -1, keeper: -1, aim: PW / 2, power: 0.7, err: 0, diveY: -1, diveAt: -1, last: null, goals0: 0, winner: -1 };
}
export const tally = (p: Pens): [number, number] => [p.kicks[0].filter(Boolean).length, p.kicks[1].filter(Boolean).length];

/** Decided yet? After five each, or once one side can't catch up; then sudden death in pairs. */
export function decided(p: Pens): -1 | 0 | 1 {
  const [a, b] = tally(p), na = p.kicks[0].length, nb = p.kicks[1].length;
  if (na <= 5 && nb <= 5) {
    if (a + (5 - na) < b) return 1;
    if (b + (5 - nb) < a) return 0;
    if (na === 5 && nb === 5 && a !== b) return a > b ? 0 : 1;
    return -1;
  }
  if (na === nb && a !== b) return a > b ? 0 : 1;
  return -1;
}

/** Lines everyone up for the next kick by p.turn. */
export function setup(w: World, p: Pens): void {
  const t = p.turn, k = p.kicks[t].length;
  const kicker = w.players[t * N + ORDER[k % ORDER.length]];
  const keeper = w.players[(1 - t) * N];
  const gx = goalX(t), dir = t === 0 ? 1 : -1;
  w.phase = "play"; w.phaseT = 0; w.pass.to = -1;
  let j = 0;
  for (const q of w.players) {
    q.vx = q.vy = 0; q.mx = q.my = 0; q.state = "run"; q.st = 0; q.cd = 0;
    if (q === kicker || q === keeper) continue;
    // the others wait in the centre circle, arms linked
    q.x = PL / 2 + (q.team === 0 ? -1 : 1) * (0.9 + (j % 2) * 0.2); q.y = PW / 2 - 4 + (j >> 1) * 2; j++;
    q.fx = gx > PL / 2 ? 1 : -1; q.fy = 0;
  }
  kicker.x = gx - dir * (SPOT + 2.4); kicker.y = PW / 2 - 0.9; kicker.fx = dir; kicker.fy = 0.2;
  keeper.x = gx - dir * 0.45; keeper.y = PW / 2; keeper.fx = -dir; keeper.fy = 0;
  Object.assign(w.ball, { x: gx - dir * SPOT, y: PW / 2, z: 0, vx: 0, vy: 0, vz: 0, owner: -1, last: -1, lastTeam: -1 });
  p.kicker = kicker.id; p.keeper = keeper.id;
  p.state = "aim"; p.t = 0; p.aim = PW / 2; p.power = 0.7; p.err = 0; p.diveY = -1; p.diveAt = -1; p.last = null;
  p.goals0 = w.score[0] + w.score[1];
}

/** The AI picks a spot and a power (better takers go closer to the posts). */
export function aiKick(p: Pens, rand: () => number, skill: number): void {
  const side = rand() < 0.5 ? -1 : 1, inside = rand() < 0.18 ? 0 : 1;
  const edge = GOAL_W / 2 - 0.35 - (1 - skill) * 0.7 * rand();
  p.aim = PW / 2 + side * inside * edge * (0.55 + 0.45 * rand());
  p.power = 0.62 + 0.3 * rand();
  p.err = (rand() - 0.5) * (0.16 - 0.1 * skill);
}

/** The AI keeper's guess: right side with probability `read`, else a coin flip (or stays central). */
export function aiKeeper(p: Pens, rand: () => number, read: number): void {
  const r = rand();
  const trueSide = Math.sign(p.aim - PW / 2) || 1;
  const side = r < read ? trueSide : rand() < 0.2 ? 0 : rand() < 0.5 ? -1 : 1;
  p.diveY = PW / 2 + side * (GOAL_W / 2 - 0.5);
}

/** The kicker strikes (call once the run-up reaches the ball). */
export function strike(w: World, p: Pens): void {
  const k = w.players[p.kicker];
  k.x = w.ball.x - (k.team === 0 ? 1 : -1) * 1.0; k.y = w.ball.y - 0.15;
  shoot(w, k, p.aim, p.power, p.err);
  p.state = "flight"; p.t = 0;
}

/** Moves the kicker up to the ball (returns true when it is close enough to strike). */
export function runUp(w: World, p: Pens): boolean {
  const k = w.players[p.kicker], b = w.ball;
  const d = dist(k.x, k.y, b.x, b.y);
  if (d < 1.15) { k.mx = k.my = 0; return true; }
  k.mx = ((b.x - k.x) / d) * 0.75; k.my = ((b.y - 0.15 - k.y) / d) * 0.75;
  return false;
}

/** The keeper dives now, towards y on his line. */
export function dive(w: World, p: Pens, y: number): void {
  const g = w.players[p.keeper];
  const lx = ownGoalX(g.team) + (g.team === 0 ? 0.5 : -0.5);
  startDive(g, lx, Math.max(PW / 2 - GOAL_W / 2 - 0.6, Math.min(PW / 2 + GOAL_W / 2 + 0.6, y)));
}

/** During the flight: has the kick been decided? null = still going; true = goal. */
export function judge(w: World, p: Pens): boolean | null {
  if (w.score[0] + w.score[1] > p.goals0) return true;
  const b = w.ball, g = w.players[p.keeper];
  if (g.state === "hold" && w.ball.owner === g.id) return false;
  const gx = goalX(p.turn);
  const away = (gx > PL / 2 ? b.vx < -0.5 : b.vx > 0.5) && Math.abs(gx - b.x) > 0.8;
  const slow = Math.hypot(b.vx, b.vy) < 1.2 && b.z < 0.05;
  if (p.t > 0.25 && (away || slow)) return false;
  if (Math.abs(gx - b.x) > BOX_D + 4) return false;
  return p.t > 2.6 ? false : null;
}

/** Record a kick and hand over to the other team. Returns the winner if it's over. */
export function record(p: Pens, scored: boolean): -1 | 0 | 1 {
  p.kicks[p.turn].push(scored);
  p.last = scored;
  p.winner = decided(p);
  if (p.winner >= 0) p.state = "done";
  else p.turn = (1 - p.turn) as 0 | 1;
  return p.winner;
}

export type { Player };
