// Human players: each "pilot" (you, a second player on the same phone, or a friend online) steers one player
// of a team at a time. Control follows the ball: you get the carrier when your team wins it, the receiver of
// your pass, and on defence whoever is first to the ball; Switch picks the next best. Buttons depend on the
// moment: PASS passes (or calls for the ball, or tackles), SHOOT charges a shot while held (or slides). Pure.
import { arrive, bestToControl, doPass, humanAim, humanPass, xgRaw, type Ctx } from "./ai";
import { DT, REACH, dist, goalX, shoot, startSlide, startTackle, type World } from "./engine";

export interface Pilot {
  seat: number; team: 0 | 1; ctl: number;
  /** stick in world axes, magnitude 0..1 */ mx: number; my: number;
  charging: boolean; charge: number;
  /** presses waiting for the next tick */ pass: boolean; sDown: boolean; sUp: boolean; sw: boolean;
  /** shot power sent by a remote player with the release (−1: use our own charge) */ power: number;
  /** no automatic switching until this time (after a manual switch) */ hold: number;
  /** last automatic-switch check */ checkT: number;
}
export function newPilot(seat: number, team: 0 | 1): Pilot {
  return { seat, team, ctl: -1, mx: 0, my: 0, charging: false, charge: 0, pass: false, sDown: false, sUp: false, sw: false, power: -1, hold: 0, checkT: 0 };
}

/** What a button means right now for this pilot (for labels). */
export function moment(w: World, pl: Pilot): "attack" | "support" | "defend" {
  const b = w.ball;
  if (b.owner === pl.ctl && pl.ctl >= 0) return "attack";
  const t = b.owner >= 0 ? w.players[b.owner].team : w.pass.to >= 0 ? w.pass.team : -1;
  if (t === pl.team) return "support";
  return b.owner >= 0 ? "defend" : "attack";
}

/** Who each pilot controls; then their stick and buttons. Call once per tick, before the bots. */
export function drivePilots(w: World, pilots: Pilot[], ctx: Ctx, rand: () => number): void {
  const b = w.ball;
  for (const pl of pilots) {
    const taken = pilots.filter((o) => o !== pl && o.team === pl.team).map((o) => o.ctl);
    // control follows the ball
    const own = b.owner >= 0 && w.players[b.owner].team === pl.team && w.players[b.owner].role !== "gk" && !taken.includes(b.owner);
    const recv = b.owner < 0 && w.pass.to >= 0 && w.pass.team === pl.team && w.players[w.pass.to].role !== "gk" && !taken.includes(w.pass.to);
    if (pl.ctl < 0 || taken.includes(pl.ctl)) pl.ctl = bestToControl(w, pl.team, ctx, taken, -1);
    else if (own) pl.ctl = b.owner;
    else if (recv) pl.ctl = w.pass.to;
    else if (w.time >= pl.hold && w.time - pl.checkT > 0.25 && b.owner !== pl.ctl) {
      pl.checkT = w.time;
      const p = w.players[pl.ctl];
      if (p.state === "run") pl.ctl = bestToControl(w, pl.team, ctx, taken, pl.ctl);
    }
    if (pl.sw) {
      pl.sw = false;
      let best = pl.ctl, bt = 99;
      for (const p of w.players) {
        if (p.team !== pl.team || p.role === "gk" || p.id === pl.ctl || taken.includes(p.id)) continue;
        if (ctx.catches[p.id].t < bt) { bt = ctx.catches[p.id].t; best = p.id; }
      }
      if (b.owner !== pl.ctl) { pl.ctl = best; pl.hold = w.time + 0.9; }
    }
    const p = w.players[pl.ctl];
    if (!p) continue;
    p.speedK = 1;
    if (w.phase !== "play" && w.phase !== "kickoff") { p.mx = p.my = 0; pl.pass = pl.sDown = pl.sUp = false; pl.charging = false; pl.charge = 0; continue; }
    // the stick; with it still, run onto a pass meant for you
    const m = Math.hypot(pl.mx, pl.my);
    if (w.phase === "kickoff") { p.mx = p.my = 0; }
    else if (m > 0.12) { p.mx = pl.mx; p.my = pl.my; }
    else if (w.pass.to === p.id && b.owner < 0) { const c = ctx.catches[p.id]; arrive(p, dist(p.x, p.y, b.x, b.y) < 2.5 ? b.x : c.x, dist(p.x, p.y, b.x, b.y) < 2.5 ? b.y : c.y); }
    else { p.mx = 0; p.my = 0; }
    if (pl.charging) pl.charge = Math.min(1, pl.charge + DT / 0.85);
    const mo = moment(w, pl);
    const carrier = b.owner >= 0 ? w.players[b.owner] : null;
    // PASS
    if (pl.pass) {
      pl.pass = false;
      if (b.owner === p.id) {
        const t = humanPass(w, p, pl.mx, pl.my);
        doPass(w, p, t.to >= 0 ? w.players[t.to] : null, t.x, t.y, t.lob, (rand() - 0.5) * 0.03);
        if (t.to >= 0) pl.ctl = t.to;
        pl.charging = false; pl.charge = 0;
      } else if (mo === "support" && carrier && !pilots.some((o) => o.ctl === carrier.id)) {
        // call for it: the bot on the ball plays it to you
        if (carrier.state === "hold" || carrier.state === "run") doPass(w, carrier, p, p.x + p.vx * 0.3, p.y + p.vy * 0.3, dist(carrier.x, carrier.y, p.x, p.y) > 16, 0);
      } else if (carrier && carrier.team !== p.team) {
        if (Math.hypot(pl.mx, pl.my) < 0.2) { p.mx = b.x - p.x; p.my = b.y - p.y; }
        startTackle(p);
      } else if (!carrier && dist(p.x, p.y, b.x, b.y) < REACH * 1.25 && b.z < 1.2 && p.cd <= 0) {
        // a first-time pass of a loose ball
        const t = humanPass(w, p, pl.mx, pl.my);
        doPass(w, p, t.to >= 0 ? w.players[t.to] : null, t.x, t.y, t.lob, (rand() - 0.5) * 0.05);
        if (t.to >= 0) pl.ctl = t.to;
      }
    }
    // SHOOT
    if (pl.sDown) {
      pl.sDown = false;
      if (carrier && carrier.team !== p.team && carrier.id !== p.id) {
        if (Math.hypot(pl.mx, pl.my) < 0.2) { p.mx = b.x - p.x; p.my = b.y - p.y; }
        startSlide(p);
      } else { pl.charging = true; pl.charge = 0; }
    }
    if (pl.sUp) {
      pl.sUp = false;
      if (pl.charging) {
        const power = pl.power >= 0 ? pl.power : Math.max(0.2, pl.charge);
        pl.power = -1;
        const near = b.owner === p.id || (b.owner < 0 && dist(p.x, p.y, b.x, b.y) < REACH * 1.3 && b.z < 1.3 && p.cd <= 0);
        if (near) {
          const aim = humanAim(w, p, pl.my);
          const far = Math.abs(goalX(p.team) - b.x);
          w.stats.xg[p.team] += Math.min(0.95, xgRaw(p.team, b.x, b.y) * 0.8);
          shoot(w, p, aim, power, (rand() - 0.5) * (0.03 + 0.06 * power ** 3) * (far > 22 ? 1.4 : 1));
        }
      }
      pl.charging = false; pl.charge = 0;
    }
  }
}
