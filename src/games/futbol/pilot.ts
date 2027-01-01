// Human players: each "pilot" (you, a second player on the same phone, or a friend online) steers one player
// of a team at a time. Control follows the ball: you get the carrier when your team wins it, the receiver of
// your pass, the taker of your team's set pieces, and on defence whoever is first to the ball; Switch picks the
// next best (or the one the stick points to). Buttons depend on the moment:
//  - on the ball: PASS tap = a pass to feet, PASS held = a through ball into space; LOB = a lofted pass, or a
//    cross from a wide spot near goal; SHOOT held = a shot (power by how long), a quick tap near an advancing
//    keeper = a chip. The stick pushed all the way (or Shift) sprints, at a cost in stamina.
//  - without it: PASS = tackle, SHOOT = slide, LOB held = send a second man to press, PASS with a teammate on
//    the ball = call for it. Pure.
import { arrive, bestToControl, doCross, doPass, humanAim, humanLob, humanPass, switchTo, xgRaw, type Ctx } from "./ai";
import { DT, GOAL_W, PW, REACH, chip, dist, goalX, shoot, startSlide, startTackle, type World } from "./engine";

export type Did = "" | "pass" | "through" | "lob" | "cross" | "shot" | "chip" | "tackle" | "slide" | "switch" | "call";
export interface Pilot {
  seat: number; team: 0 | 1; ctl: number;
  /** stick in world axes, magnitude 0..1 */ mx: number; my: number;
  charging: boolean; charge: number;
  /** presses waiting for the next tick: an instant pass (old-style / keyboard tap), PASS down and up, LOB,
   * SHOOT down and up, SWITCH */
  pass: boolean; pDown: boolean; pUp: boolean; lob: boolean; sDown: boolean; sUp: boolean; sw: boolean;
  /** PASS is being held (for a through ball), for how long; a remote player's hold time comes with the release */
  passing: boolean; pHold: number; pHeld: number;
  /** sprint and "second man, press!" held */ spr: boolean; press2: boolean;
  /** shot power sent by a remote player with the release (−1: use our own charge) */ power: number;
  /** no automatic switching until this time (after a manual switch) */ hold: number;
  /** last automatic-switch check */ checkT: number;
  /** the last thing this pilot did, and when (for the tutorial and the HUD) */ did: Did; didT: number;
}
export function newPilot(seat: number, team: 0 | 1): Pilot {
  return {
    seat, team, ctl: -1, mx: 0, my: 0, charging: false, charge: 0, pass: false, pDown: false, pUp: false, lob: false, sDown: false, sUp: false, sw: false,
    passing: false, pHold: 0, pHeld: -1, spr: false, press2: false, power: -1, hold: 0, checkT: 0, did: "", didT: -9,
  };
}
/** How long PASS must be held to play a through ball instead of a pass to feet. */
export const THROUGH_HOLD = 0.22;
/** A shot released quicker than this near an advancing keeper is a chip. */
export const CHIP_TAP = 0.2;

/** What a button means right now for this pilot (for labels). */
export function moment(w: World, pl: Pilot): "attack" | "support" | "defend" {
  const b = w.ball;
  if (b.owner === pl.ctl && pl.ctl >= 0) return "attack";
  const t = b.owner >= 0 ? w.players[b.owner].team : w.pass.to >= 0 ? w.pass.team : -1;
  if (t === pl.team) return "support";
  return b.owner >= 0 ? "defend" : "attack";
}
/** On the ball in a wide spot near goal: LOB crosses. */
export function crossing(w: World, pl: Pilot): boolean {
  const b = w.ball, p = w.players[pl.ctl];
  if (!p || b.owner !== p.id) return false;
  if (w.phase === "setp" && w.rs.kind === "corner") return true;
  const u = p.team === 0 ? b.x / 48 : 1 - b.x / 48;
  return u > 0.6 && Math.abs(b.y - PW / 2) > 4.5;
}
/** Is a chip on? The keeper off his line, the ball close enough. */
export function chipOn(w: World, team: number, bx: number, by: number): boolean {
  const k = w.players.find((q) => q.team !== team && q.role === "gk");
  if (!k) return false;
  const gx = goalX(team);
  const out = Math.abs(k.x - gx), d = dist(bx, by, gx, PW / 2);
  return out > 2.2 && d < 20 && dist(bx, by, k.x, k.y) > 2.5 && Math.abs(bx - gx) > out;
}

const did = (w: World, pl: Pilot, what: Did) => { pl.did = what; pl.didT = w.time; };

/** Who each pilot controls; then their stick and buttons. Call once per tick, before the bots. */
export function drivePilots(w: World, pilots: Pilot[], ctx: Ctx, rand: () => number): void {
  const b = w.ball;
  const dead = w.phase === "out" || w.phase === "setp";
  for (const pl of pilots) {
    const taken = pilots.filter((o) => o !== pl && o.team === pl.team).map((o) => o.ctl);
    // control follows the ball (and our set pieces' taker)
    const own = b.owner >= 0 && w.players[b.owner].team === pl.team && w.players[b.owner].role !== "gk" && !taken.includes(b.owner);
    const recv = b.owner < 0 && w.pass.to >= 0 && w.pass.team === pl.team && w.players[w.pass.to].role !== "gk" && !taken.includes(w.pass.to);
    const rsT = w.rs.taker;
    const ourRestart = dead && w.rs.team === pl.team && rsT >= 0 && w.players[rsT].role !== "gk" && !taken.includes(rsT);
    if (pl.ctl < 0 || taken.includes(pl.ctl)) pl.ctl = bestToControl(w, pl.team, ctx, taken, -1);
    else if (ourRestart) pl.ctl = rsT;
    else if (own && !dead) pl.ctl = b.owner;
    else if (recv) pl.ctl = w.pass.to;
    else if (!dead && w.time >= pl.hold && w.time - pl.checkT > 0.25 && b.owner !== pl.ctl) {
      pl.checkT = w.time;
      const p = w.players[pl.ctl];
      if (p.state === "run") pl.ctl = bestToControl(w, pl.team, ctx, taken, pl.ctl);
    }
    if (pl.sw) {
      pl.sw = false;
      if (b.owner !== pl.ctl && !(dead && pl.ctl === rsT)) {
        const next = switchTo(w, pl.team, ctx, taken, pl.ctl, pl.mx, pl.my);
        if (next !== pl.ctl) { pl.ctl = next; pl.hold = w.time + 0.9; did(w, pl, "switch"); }
      }
    }
    const p = w.players[pl.ctl];
    if (!p) continue;
    p.speedK = 1;
    const live = w.phase === "play" || w.phase === "kickoff" || dead;
    if (!live) { p.mx = p.my = 0; p.spr = false; pl.pass = pl.pDown = pl.pUp = pl.lob = pl.sDown = pl.sUp = false; pl.passing = false; pl.charging = false; pl.charge = 0; continue; }
    // the stick; with it still, run onto a pass meant for you
    const m = Math.hypot(pl.mx, pl.my);
    if (w.phase === "kickoff") { p.mx = p.my = 0; }
    else if (m > 0.12) { p.mx = pl.mx; p.my = pl.my; }
    else if (w.pass.to === p.id && b.owner < 0) { const c = ctx.catches[p.id]; arrive(p, dist(p.x, p.y, b.x, b.y) < 2.5 ? b.x : c.x, dist(p.x, p.y, b.x, b.y) < 2.5 ? b.y : c.y); }
    else { p.mx = 0; p.my = 0; }
    p.spr = pl.spr && w.phase === "play";
    if (pl.charging) pl.charge = Math.min(1, pl.charge + DT / 0.85);
    if (pl.passing) pl.pHold += DT;
    if (pl.press2 && w.phase === "play") w.press2[pl.team] = w.time + 0.25;
    const mo = moment(w, pl);
    const carrier = b.owner >= 0 ? w.players[b.owner] : null;
    const setp = w.phase === "setp";
    const onBall = b.owner === p.id && (w.phase === "play" || setp);
    const throwIn = setp && w.rs.kind === "throw";
    // set pieces: if the human dawdles, play it short for him
    if (setp && onBall && w.phaseT > 9) pl.pass = true;

    const passNow = (through: boolean) => {
      if (throwIn) {
        const t = humanPass(w, p, pl.mx, pl.my);
        doPass(w, p, t.to >= 0 ? w.players[t.to] : null, t.x, t.y, true, (rand() - 0.5) * 0.04);
        if (t.to >= 0) pl.ctl = t.to;
        did(w, pl, "pass");
        return;
      }
      const t = humanPass(w, p, pl.mx, pl.my, through);
      doPass(w, p, t.to >= 0 ? w.players[t.to] : null, t.x, t.y, t.lob && !through, (rand() - 0.5) * (through ? 0.045 : 0.03));
      if (t.to >= 0) pl.ctl = t.to;
      did(w, pl, through ? "through" : "pass");
    };
    // PASS: on the ball it plays on release (a hold is a through ball); without it, at once
    if (pl.pDown) {
      pl.pDown = false;
      if (onBall) { pl.passing = true; pl.pHold = 0; }
      else pl.pass = true;
    }
    if (pl.pUp) {
      pl.pUp = false;
      const held = pl.pHeld >= 0 ? pl.pHeld : pl.pHold;
      pl.pHeld = -1;
      if (pl.passing && onBall) passNow(held >= THROUGH_HOLD);
      pl.passing = false; pl.pHold = 0;
    }
    if (pl.pass) {
      pl.pass = false;
      pl.passing = false;
      if (onBall) passNow(false);
      else if (dead) { /* nothing to do while the ball is dead */ }
      else if (mo === "support" && carrier && !pilots.some((o) => o.ctl === carrier.id)) {
        // call for it: the bot on the ball plays it to you
        if (carrier.state === "hold" || carrier.state === "run") { doPass(w, carrier, p, p.x + p.vx * 0.3, p.y + p.vy * 0.3, dist(carrier.x, carrier.y, p.x, p.y) > 16, 0); did(w, pl, "call"); }
      } else if (carrier && carrier.team !== p.team) {
        if (Math.hypot(pl.mx, pl.my) < 0.2) { p.mx = b.x - p.x; p.my = b.y - p.y; }
        if (startTackle(p)) did(w, pl, "tackle");
      } else if (!carrier && dist(p.x, p.y, b.x, b.y) < REACH * 1.25 && b.z < 1.2 && p.cd <= 0) {
        // a first-time pass of a loose ball
        const t = humanPass(w, p, pl.mx, pl.my);
        doPass(w, p, t.to >= 0 ? w.players[t.to] : null, t.x, t.y, t.lob, (rand() - 0.5) * 0.05);
        if (t.to >= 0) pl.ctl = t.to;
        did(w, pl, "pass");
      }
    }
    // LOB: a lofted pass or a cross (a long throw at a throw-in)
    if (pl.lob) {
      pl.lob = false;
      const loose = !carrier && !dead && dist(p.x, p.y, b.x, b.y) < REACH * 1.25 && b.z < 1.2 && p.cd <= 0;
      if (onBall || loose) {
        const t = humanLob(w, p, pl.mx, pl.my);
        if (t.cross && !throwIn) { doCross(w, p, t.to >= 0 ? w.players[t.to] : null, t.x, t.y, (rand() - 0.5) * 0.05); did(w, pl, "cross"); }
        else { doPass(w, p, t.to >= 0 ? w.players[t.to] : null, t.x, t.y, true, (rand() - 0.5) * 0.05); did(w, pl, "lob"); }
        if (t.to >= 0) pl.ctl = t.to;
        pl.charging = false; pl.charge = 0; pl.passing = false;
      }
    }
    // SHOOT
    if (pl.sDown) {
      pl.sDown = false;
      if (carrier && carrier.team !== p.team && carrier.id !== p.id && !dead) {
        if (Math.hypot(pl.mx, pl.my) < 0.2) { p.mx = b.x - p.x; p.my = b.y - p.y; }
        if (startSlide(p)) did(w, pl, "slide");
      } else if (!dead || onBall) { pl.charging = true; pl.charge = 0; }
    }
    if (pl.sUp) {
      pl.sUp = false;
      if (pl.charging) {
        const quick = pl.power >= 0 ? pl.power < 0.22 : pl.charge < CHIP_TAP;
        const power = pl.power >= 0 ? pl.power : Math.max(0.2, pl.charge);
        pl.power = -1;
        const near = onBall || (b.owner < 0 && !dead && dist(p.x, p.y, b.x, b.y) < REACH * 1.3 && b.z < 1.3 && p.cd <= 0);
        if (near && throwIn) {
          // a long throw
          const t = humanLob(w, p, pl.mx, pl.my);
          doPass(w, p, t.to >= 0 ? w.players[t.to] : null, t.x, t.y, true, (rand() - 0.5) * 0.05);
          if (t.to >= 0) pl.ctl = t.to;
          did(w, pl, "lob");
        } else if (near && setp && w.rs.kind === "corner") {
          const t = humanLob(w, p, pl.mx, pl.my);
          doCross(w, p, t.to >= 0 ? w.players[t.to] : null, t.x, t.y, (rand() - 0.5) * 0.05);
          if (t.to >= 0) pl.ctl = t.to;
          did(w, pl, "cross");
        } else if (near) {
          const aim = humanAim(w, p, pl.my);
          const far = Math.abs(goalX(p.team) - b.x);
          w.stats.xg[p.team] += Math.min(0.95, xgRaw(p.team, b.x, b.y) * 0.8);
          if (quick && !setp && chipOn(w, p.team, b.x, b.y)) {
            const k = w.players.find((q) => q.team !== p.team && q.role === "gk");
            chip(w, p, k && Math.abs(k.y - PW / 2) > 0.8 ? PW / 2 - Math.sign(k.y - PW / 2) * GOAL_W * 0.2 : aim, (rand() - 0.5) * 0.03);
            did(w, pl, "chip");
          } else {
            // a free kick in range gets a little loft over the wall; a penalty stays low
            const lift = setp && w.rs.kind === "free" ? 0.5 : 0;
            const pen = setp && w.rs.kind === "pen";
            shoot(w, p, aim, pen ? Math.min(0.9, power) : power, (rand() - 0.5) * (0.03 + 0.06 * power ** 3) * (far > 22 ? 1.4 : 1), lift);
            did(w, pl, "shot");
          }
        }
      }
      pl.charging = false; pl.charge = 0;
    }
  }
}
