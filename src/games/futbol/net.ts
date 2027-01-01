// Online football messages. The host runs the match and sends a compact snapshot 15 times a second; each guest
// sends its stick and button presses. Pure, no DOM.
import { ACTS, type Act, type Brain } from "./ai";
import { PHASES, PSTATES, type World } from "./engine";

export interface Snap {
  /** sim time ×100 */ t: number;
  /** clock ×10, half, phase, phase time ×10, kick-off team, half length */ c: number; h: number; ph: number; pt: number; k: number; hl: number;
  s: number[];
  /** players: x, y ×100; vx, vy ×10; facing ×100; state; decision */ p: number[];
  /** ball: x, y, z ×100; vx, vy, vz ×10; owner; last */ b: number[];
  /** the player each seat controls (−1 none) */ ct: number[];
  /** events: kind, x ×10, y ×10, strength, team; the first one's sequence number */ e: number[]; en: number;
  /** stats: possession ×10 (2), shots (2), on target (2), xG ×100 (2), passes (2), completed (2), tackles (2), saves (2) */ st: number[];
  /** last goal: team, scorer */ lg: number[];
  /** shot charge per seat ×100 */ ch: number[];
}
export const SNAP_P = 8, SNAP_B = 8;

export function snapshot(w: World, brains: Brain[], ctl: number[], events: number[], firstEv: number, charge: number[]): Snap {
  const r = Math.round, b = w.ball, st = w.stats;
  const p: number[] = [];
  for (const q of w.players) p.push(r(q.x * 100), r(q.y * 100), r(q.vx * 10), r(q.vy * 10), r(Math.atan2(q.fy, q.fx) * 100), PSTATES.indexOf(q.state), Math.max(0, ACTS.indexOf(brains[q.id].act)), r(q.speedK * 100));
  return {
    t: r(w.time * 100), c: r(w.clock * 10), h: w.half, ph: PHASES.indexOf(w.phase), pt: r(w.phaseT * 10), k: w.kickTeam, hl: w.halfLen,
    s: [w.score[0], w.score[1]], p,
    b: [r(b.x * 100), r(b.y * 100), r(b.z * 100), r(b.vx * 10), r(b.vy * 10), r(b.vz * 10), b.owner, b.last],
    ct: ctl.slice(), e: events, en: firstEv,
    st: [r(st.poss[0] * 10), r(st.poss[1] * 10), st.shots[0], st.shots[1], st.onT[0], st.onT[1], r(st.xg[0] * 100), r(st.xg[1] * 100), st.passes[0], st.passes[1], st.passOk[0], st.passOk[1], st.tackles[0], st.tackles[1], st.saves[0], st.saves[1]],
    lg: [w.lastGoal.team, w.lastGoal.by], ch: charge.map((x) => r(x * 100)),
  };
}

const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const nums = (v: unknown, n?: number): v is number[] => Array.isArray(v) && (n === undefined || v.length === n) && v.every(num);

/** Validates a snapshot from the network. */
export function readSnap(d: unknown, players: number): Snap | null {
  const o = d as Snap;
  if (!o || !num(o.t) || !num(o.c) || !num(o.h) || !num(o.ph) || !num(o.pt) || !num(o.k) || !num(o.hl)) return null;
  if (!nums(o.s, 2) || !nums(o.p, players * SNAP_P) || !nums(o.b, SNAP_B) || !nums(o.ct) || !nums(o.e) || !num(o.en) || !nums(o.st, 16) || !nums(o.lg, 2)) return null;
  if (!PHASES[o.ph]) return null;
  return { ...o, ch: nums(o.ch) ? o.ch : [] };
}

/** Writes a snapshot's discrete state into a world (positions are interpolated by the view). */
export function applySnap(w: World, s: Snap, brains: Brain[]): void {
  w.time = s.t / 100; w.clock = s.c / 10; w.half = s.h === 2 ? 2 : 1; w.phase = PHASES[s.ph]; w.phaseT = s.pt / 10; w.kickTeam = s.k ? 1 : 0; w.halfLen = s.hl;
  w.score = [s.s[0], s.s[1]];
  w.players.forEach((q, i) => {
    const o = i * SNAP_P;
    q.vx = s.p[o + 2] / 10; q.vy = s.p[o + 3] / 10;
    const a = s.p[o + 4] / 100; q.fx = Math.cos(a); q.fy = Math.sin(a);
    q.state = PSTATES[s.p[o + 5]] ?? "run";
    brains[i].act = (ACTS[s.p[o + 6]] ?? "rest") as Act;
    q.speedK = s.p[o + 7] / 100 || 1;
  });
  const b = w.ball;
  b.owner = s.b[6]; b.last = s.b[7]; b.lastTeam = b.last >= 0 ? w.players[b.last]?.team ?? -1 : -1;
  const st = s.st, S = w.stats;
  S.poss = [st[0] / 10, st[1] / 10]; S.shots = [st[2], st[3]]; S.onT = [st[4], st[5]]; S.xg = [st[6] / 100, st[7] / 100];
  S.passes = [st[8], st[9]]; S.passOk = [st[10], st[11]]; S.tackles = [st[12], st[13]]; S.saves = [st[14], st[15]];
  w.lastGoal = { team: s.lg[0], by: s.lg[1] };
}
/** Positions from a snapshot: players (x, y) and the ball (x, y, z). */
export function positions(s: Snap, players: number): { px: number[]; py: number[]; bx: number; by: number; bz: number } {
  const px: number[] = [], py: number[] = [];
  for (let i = 0; i < players; i++) { px.push(s.p[i * SNAP_P] / 100); py.push(s.p[i * SNAP_P + 1] / 100); }
  return { px, py, bx: s.b[0] / 100, by: s.b[1] / 100, bz: s.b[2] / 100 };
}

/** A guest's input: stick ×100, and running counts of button presses (pass, shoot down, shoot up, switch),
 * with the power of the last shot. Counts survive a lost message. */
export interface Input { m: number[]; pd: number; sd: number; su: number; sw: number; pw: number; hs: number }
export function readInput(d: unknown): Input | null {
  const o = d as Input;
  if (!o || !nums(o.m, 2) || !num(o.pd) || !num(o.sd) || !num(o.su) || !num(o.sw)) return null;
  const c = (v: number) => Math.max(-100, Math.min(100, Math.round(v)));
  return { m: [c(o.m[0]), c(o.m[1])], pd: Math.max(0, Math.floor(o.pd)), sd: Math.max(0, Math.floor(o.sd)), su: Math.max(0, Math.floor(o.su)), sw: Math.max(0, Math.floor(o.sw)), pw: num(o.pw) ? Math.max(0, Math.min(100, o.pw)) : 60, hs: o.hs ? 1 : 0 };
}
