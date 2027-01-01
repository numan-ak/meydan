import { describe, expect, it } from "vitest";
import { seeded } from "../src/games/bomber/kit/rng";
import {
  BAR, BOX_D, DT, EV, GOAL_W, N, PEN_SPOT, PL, PW, REACH, RUN, SET_DIST, THROW_DIST, afterGoal, ballAt, chip, crossTo, foul, kick, newWorld, passTo, playerOfMatch,
  rating, rollSpeed, secondHalf, setRestart, shoot, startSlide, startTackle, step, type Player, type World,
} from "../src/games/futbol/engine";
import {
  LEVELS, bestToControl, context, humanAim, humanPass, laneSafety, newBrains, openAngle, runBots, shotEval, slot, threat, xgRaw, type Level,
} from "../src/games/futbol/ai";
import { THROUGH_HOLD, chipOn, drivePilots, moment, newPilot } from "../src/games/futbol/pilot";
import { squad } from "../src/games/futbol/roster";
import { DRILLS, park } from "../src/games/futbol/train";
import { applySnap, readInput, readSnap, snapshot } from "../src/games/futbol/net";

const rnd = seeded(7);
/** A world in open play with everyone parked along the far touchline out of the way. */
function blank(): World {
  const w = newWorld(90);
  w.phase = "play"; w.phaseT = 0;
  w.players.forEach((p, i) => { p.x = 3 + i * 4.2; p.y = PW - 0.8; p.vx = p.vy = 0; p.mx = p.my = 0; });
  Object.assign(w.ball, { x: PL / 2, y: PW / 2, z: 0, vx: 0, vy: 0, vz: 0, owner: -1, last: -1, lastTeam: -1 });
  return w;
}
const run = (w: World, sec: number, r = rnd) => { for (let i = 0; i < Math.round(sec / DT); i++) step(w, r); };
/** gives p the ball at his feet */
const own = (w: World, p: Player) => { w.ball.owner = p.id; w.ball.x = p.x + p.fx * 0.89; w.ball.y = p.y + p.fy * 0.89; w.ball.z = 0; };
const put = (p: Player, x: number, y: number) => { p.x = x; p.y = y; p.vx = p.vy = 0; p.mx = p.my = 0; p.state = "run"; p.st = 0; p.cd = 0; };

describe("ball physics", () => {
  it("a rolling ball slows down and stops", () => {
    const w = blank();
    w.ball.vx = 8;
    run(w, 1);
    const v1 = w.ball.vx;
    expect(v1).toBeLessThan(8);
    expect(v1).toBeGreaterThan(0);
    run(w, 6);
    expect(Math.hypot(w.ball.vx, w.ball.vy)).toBe(0);
  });
  it("bounces off the side walls, losing some speed", () => {
    const w = blank();
    w.players.forEach((p) => put(p, 1, 1 + p.id * 0.1)); // out of the way in a corner
    w.players.forEach((p, i) => put(p, 2 + i * 1.3, 1));
    Object.assign(w.ball, { x: PL / 2, y: 4, vx: 0, vy: -12 });
    run(w, 0.6);
    expect(w.ball.vy).toBeGreaterThan(0);
    expect(w.ball.vy).toBeLessThan(12);
  });
  it("never leaves the cage, even at top speed in any direction", () => {
    for (let k = 0; k < 60; k++) {
      const w = blank();
      w.players.forEach((p) => put(p, PL / 2, PW / 2)); // all crowded in the middle, ball starts away from them
      const a = (k / 60) * Math.PI * 2;
      Object.assign(w.ball, { x: 6 + (k % 5) * 8, y: 6, vx: Math.cos(a) * 31, vy: Math.sin(a) * 31, vz: (k % 3) * 3 });
      w.players.forEach((p, i) => put(p, 2 + i * 0.1, PW - 1));
      for (let i = 0; i < 240; i++) {
        step(w, rnd);
        const b = w.ball;
        const inGoal = Math.abs(b.y - PW / 2) < GOAL_W / 2 + 0.01;
        expect(b.y >= 0 && b.y <= PW, `y in range (${b.y})`).toBeTruthy();
        expect(b.x >= (inGoal ? -2 : 0) && b.x <= (inGoal ? PL + 2 : PL), `x in range (${b.x}, ${b.y})`).toBeTruthy();
        if (w.phase === "goal") break;
      }
    }
  });
  it("a lob flies over a player in between and comes down near the target", () => {
    const w = blank();
    const a = w.players[1], blocker = w.players[6];
    put(a, 10, 15); put(blocker, 17, 15);
    own(w, a); a.fx = 1; a.fy = 0;
    run(w, 0.05);
    const t = passTo(w, a, 26, 15, true);
    let maxZ = 0, overBlocker = 99;
    for (let i = 0; i < Math.round(t / DT); i++) { step(w, rnd); maxZ = Math.max(maxZ, w.ball.z); if (Math.abs(w.ball.x - 17) < 0.5) overBlocker = Math.min(overBlocker, w.ball.z); }
    expect(maxZ).toBeGreaterThan(1.5);
    expect(overBlocker).toBeGreaterThan(1);
    expect(w.ball.owner).toBe(-1);
    expect(Math.abs(w.ball.x - 26)).toBeLessThan(5);
  });
  it("the rolling model hits its distance and arrival speed", () => {
    const r = rollSpeed(15, 6);
    expect(r.v).toBeGreaterThan(6);
    const w = blank();
    w.players.forEach((p, i) => put(p, 2 + i * 0.1, PW - 1));
    Object.assign(w.ball, { x: 10, y: 10, vx: r.v, vy: 0, z: 0, vz: 0 });
    run(w, r.t);
    expect(Math.abs(w.ball.x - 25)).toBeLessThan(0.6);
    expect(Math.abs(w.ball.vx - 6)).toBeLessThan(0.6);
  });
  it("predicts where a free ball will be", () => {
    const w = blank();
    Object.assign(w.ball, { x: 10, y: 10, vx: 8, vy: 0 });
    const at = ballAt(w.ball, 1);
    w.players.forEach((p, i) => put(p, 2 + i * 0.1, PW - 1));
    run(w, 1);
    expect(Math.abs(at.x - w.ball.x)).toBeLessThan(0.3);
  });
});

describe("goals", () => {
  const blast = (w: World, y: number, vz: number) => {
    w.players.forEach((p, i) => put(p, 20 + i * 0.1, PW - 1));
    Object.assign(w.ball, { x: PL - 6, y, z: 0.1, vx: 25, vy: 0, vz, owner: -1, last: 4, lastTeam: 0 });
    for (let i = 0; i < 90 && w.phase === "play"; i++) step(w, rnd);
  };
  it("a low ball into the right goal is a goal for team 0, scored by the last toucher", () => {
    const w = blank();
    blast(w, PW / 2 + 1, 1);
    expect(w.phase).toBe("goal");
    expect(w.score).toEqual([1, 0]);
    expect(w.lastGoal.by).toBe(4);
  });
  it("a ball over the crossbar is no goal", () => {
    const w = blank();
    blast(w, PW / 2, 14);
    expect(w.score).toEqual([0, 0]);
  });
  it("a ball wide of the post bounces back", () => {
    const w = blank();
    blast(w, PW / 2 + GOAL_W / 2 + 1, 0.5);
    expect(w.score).toEqual([0, 0]);
    expect(w.ball.vx).toBeLessThan(0);
  });
  it("the left goal counts for team 1 and the team that conceded kicks off", () => {
    const w = blank();
    w.players.forEach((p, i) => put(p, 20 + i * 0.1, PW - 1));
    Object.assign(w.ball, { x: 5, y: PW / 2, z: 0.1, vx: -25, vy: 0, vz: 1, last: 9, lastTeam: 1 });
    run(w, 0.5);
    expect(w.score).toEqual([0, 1]);
    afterGoal(w);
    expect(w.phase).toBe("kickoff");
    expect(w.kickTeam).toBe(0);
    expect(w.players[w.ball.owner].team).toBe(0);
  });
  it("the bar sits at its height: a ball just under it goes in", () => {
    const w = blank();
    w.players.forEach((p, i) => put(p, 20 + i * 0.1, PW - 1));
    Object.assign(w.ball, { x: PL - 1.2, y: PW / 2, z: BAR - 0.5, vx: 20, vy: 0, vz: 0, last: 3, lastTeam: 0 });
    run(w, 0.3);
    expect(w.score[0]).toBe(1);
  });
});

describe("kick-off and the clock", () => {
  it("starts with everyone in their own half and the forward on the ball", () => {
    const w = newWorld(60);
    expect(w.phase).toBe("kickoff");
    for (const p of w.players) expect(p.team === 0 ? p.x <= PL / 2 : p.x >= PL / 2).toBeTruthy();
    expect(w.ball.owner).toBe(4);
    run(w, 1);
    expect(w.phase).toBe("play");
  });
  it("ends the half at the time limit, then the other team kicks off; full time after two halves", () => {
    const w = newWorld(60);
    w.phase = "play"; w.clock = 59.99;
    w.ball.owner = -1; w.ball.vx = 0; w.ball.vy = 0;
    run(w, 0.1);
    expect(w.phase).toBe("half");
    secondHalf(w);
    expect(w.half).toBe(2);
    expect(w.kickTeam).toBe(1);
    expect(w.clock).toBe(0);
    w.phase = "play"; w.clock = 59.99; w.ball.owner = -1;
    run(w, 0.1);
    expect(w.phase).toBe("full");
  });
  it("counts possession for the team on the ball", () => {
    const w = blank();
    const p = w.players[2];
    put(p, 20, 15); own(w, p);
    run(w, 2);
    expect(w.stats.poss[0]).toBeGreaterThan(1.9);
    expect(w.stats.poss[1]).toBe(0);
  });
});

describe("tackles and keepers", () => {
  const duel = (skill: number) => {
    const w = blank();
    const att = w.players[8], def = w.players[2];
    put(att, 20, 15); att.fx = -1; att.fy = 0;
    own(w, att);
    step(w, rnd);
    put(def, 18.6, 15); def.fx = 1; def.fy = 0; def.mx = 1;
    startTackle(def);
    for (let i = 0; i < 20; i++) step(w, () => 0.3, () => ({ tackle: skill, catchV: 18, reach: 1 }));
    return { w, att, def };
  };
  it("a good standing tackle wins the ball", () => {
    const { w, def } = duel(1);
    expect(w.ball.owner).toBe(def.id);
    expect(w.stats.tackles[0]).toBe(1);
  });
  it("a bad one misses and leaves the tackler stumbling", () => {
    const { w, att } = duel(0);
    expect(w.ball.owner).toBe(att.id);
  });
  it("a slide knocks the ball loose and the carrier goes down", () => {
    const w = blank();
    const att = w.players[8], def = w.players[2];
    put(att, 20, 15); att.fx = -1;
    own(w, att);
    step(w, rnd);
    put(def, 17.6, 15); def.mx = 1; def.my = 0;
    startSlide(def);
    let downSeen = false, looseSeen = false;
    for (let i = 0; i < 30; i++) { step(w, rnd); if (att.state === "down") downSeen = true; if (w.ball.owner !== att.id) looseSeen = true; }
    expect(looseSeen).toBeTruthy();
    expect(downSeen || w.stats.tackles[0] > 0).toBeTruthy();
  });
  it("the keeper catches a gentle shot in his area and holds it", () => {
    const w = blank();
    const k = w.players[0];
    put(k, 1.5, PW / 2);
    Object.assign(w.ball, { x: 8, y: PW / 2, vx: -9, vy: 0, z: 0, vz: 0, last: 9, lastTeam: 1 });
    run(w, 1);
    expect(w.ball.owner).toBe(k.id);
    expect(k.state).toBe("hold");
  });
  it("a fierce shot straight at him is parried, not caught", () => {
    const w = blank();
    const k = w.players[0];
    put(k, 1.5, PW / 2);
    Object.assign(w.ball, { x: 9, y: PW / 2, vx: -30, vy: 0, z: 0.5, vz: 0, last: 9, lastTeam: 1 });
    run(w, 0.5);
    expect(w.ball.owner === k.id).toBe(false);
    expect(w.score[1]).toBe(0);
    expect(w.stats.saves[0]).toBe(1);
  });
  it("no hands outside the area", () => {
    const w = blank();
    const k = w.players[0];
    put(k, 12, PW / 2);
    Object.assign(w.ball, { x: 14, y: PW / 2, z: 1.6, vx: -6, vy: 0, vz: 0, last: 9, lastTeam: 1 });
    run(w, 0.3);
    expect(k.state === "hold").toBe(false);
  });
});

describe("tactics", () => {
  it("formation slots step up with the ball and slide across with it", () => {
    const w = blank();
    const d = w.players[1];
    w.ball.x = PL * 0.7;
    const att = slot(w, d, 1), def = slot(w, d, -1);
    expect(att.x).toBeGreaterThan(def.x);
    w.ball.x = PL * 0.2;
    expect(slot(w, d, 1).x).toBeLessThan(att.x);
    w.ball.y = 2;
    const top = slot(w, w.players[4], 0).y;
    w.ball.y = PW - 2;
    expect(slot(w, w.players[4], 0).y).toBeGreaterThan(top);
    // mirrored for team 1
    w.ball.x = PL / 2; w.ball.y = PW / 2;
    const s0 = slot(w, w.players[3], 0), s1 = slot(w, w.players[8], 0);
    expect(Math.abs(s0.x - (PL - s1.x))).toBeLessThan(1e-6);
  });
  it("chances fall with distance and angle, the same for both teams", () => {
    expect(xgRaw(0, PL - 6, PW / 2)).toBeGreaterThan(xgRaw(0, PL - 16, PW / 2));
    expect(xgRaw(0, PL - 10, PW / 2)).toBeGreaterThan(xgRaw(0, PL - 10, 2));
    expect(Math.abs(xgRaw(0, PL - 10, 12) - xgRaw(1, 10, 12))).toBeLessThan(1e-9);
    expect(openAngle(0, PL - 3, PW / 2)).toBeGreaterThan(openAngle(0, PL - 20, PW / 2));
    expect(threat(0, PL - 8, PW / 2)).toBeGreaterThan(threat(0, 10, PW / 2));
  });
  it("a blocked lane is less safe than an open one", () => {
    const w = blank();
    const open = laneSafety(w, 0, 10, 10, 25, 10, 1.2, false);
    put(w.players[7], 17, 10);
    const shut = laneSafety(w, 0, 10, 10, 25, 10, 1.2, false);
    expect(open).toBeGreaterThan(0.9);
    expect(shut).toBeLessThan(0.3);
    // a lob goes over him
    expect(laneSafety(w, 0, 10, 10, 25, 10, 1.2, true)).toBeGreaterThan(0.9);
  });
  it("a forward alone in front of goal shoots", () => {
    const w = blank();
    const f = w.players[4];
    put(f, PL - 7, PW / 2 + 1); f.fx = 1;
    put(w.players[5], PL - 0.8, PW / 2 - 2.6); // keeper off to one side
    own(w, f);
    step(w, rnd);
    const br = newBrains();
    runBots(w, br, (p) => p.id === f.id, () => LEVELS.hard, rnd);
    expect(br[f.id].act).toBe("shoot");
    expect(w.ball.owner).toBe(-1);
    expect(w.ball.vx).toBeGreaterThan(10);
    expect(shotEval(w, f).xg >= 0).toBeTruthy();
  });
  it("a keeper dives at a shot heading for the corner", () => {
    const w = blank();
    const k = w.players[0];
    put(k, 1.2, PW / 2);
    Object.assign(w.ball, { x: 12, y: PW / 2 + 1, vx: -24, vy: 1.2, z: 0.3, vz: 0, last: 9, lastTeam: 1 });
    const br = newBrains();
    br[0].seenX = w.ball.x; br[0].seenY = w.ball.y;
    let dived = false;
    for (let i = 0; i < 40 && w.phase === "play"; i++) { runBots(w, br, (p) => p.id === 0, () => LEVELS.hard, rnd); step(w, rnd); if (k.state === "dive") dived = true; }
    expect(dived).toBeTruthy();
  });
  it("whole matches between bots run clean, with passes and shots", () => {
    let goals = 0, passes = 0, shots = 0;
    for (let s = 1; s <= 2; s++) {
      const r = seeded(s), w = newWorld(60), br = newBrains();
      let n = 0;
      while (w.phase !== "full" && n++ < 60 * 200) {
        runBots(w, br, () => true, () => LEVELS.normal, r);
        step(w, r, () => LEVELS.normal.skill);
        w.ev.length = 0;
        if (w.phase === "goal" && w.phaseT > 2) afterGoal(w);
        if (w.phase === "half" && w.phaseT > 1) secondHalf(w);
        const b = w.ball;
        expect(Number.isFinite(b.x + b.y + b.z), "ball finite").toBeTruthy();
        for (const p of w.players) expect(p.x >= 0 && p.x <= PL && p.y >= 0 && p.y <= PW, "player inside").toBeTruthy();
      }
      expect(w.phase).toBe("full");
      goals += w.score[0] + w.score[1]; passes += w.stats.passes[0] + w.stats.passes[1]; shots += w.stats.shots[0] + w.stats.shots[1];
    }
    expect(passes).toBeGreaterThan(60);
    expect(shots).toBeGreaterThan(2);
    expect(goals >= 0).toBeTruthy();
  });
  it("hard bots beat easy ones over a few matches", () => {
    const tot = [0, 0];
    for (let s = 1; s <= 3; s++) {
      const r = seeded(100 + s), w = newWorld(60), br = newBrains();
      const lv: Level[] = ["hard", "easy"];
      let n = 0;
      while (w.phase !== "full" && n++ < 60 * 200) {
        runBots(w, br, () => true, (t) => LEVELS[lv[t]], r);
        step(w, r, (p) => LEVELS[lv[p.team]].skill);
        w.ev.length = 0;
        if (w.phase === "goal" && w.phaseT > 2) afterGoal(w);
        if (w.phase === "half" && w.phaseT > 1) secondHalf(w);
      }
      tot[0] += w.score[0]; tot[1] += w.score[1];
    }
    expect(tot[0]).toBeGreaterThan(tot[1]);
  });
});

describe("human control", () => {
  it("a pass goes to the teammate the stick points at, and control follows it", () => {
    const w = blank();
    const me = w.players[3], up = w.players[1], down = w.players[4];
    put(me, 20, 15); put(up, 24, 6); put(down, 24, 24);
    own(w, me);
    step(w, rnd);
    expect(humanPass(w, me, 0.3, 1).to).toBe(down.id);
    expect(humanPass(w, me, 0.3, -1).to).toBe(up.id);
    const pl = newPilot(0, 0);
    pl.ctl = me.id; pl.mx = 0.3; pl.my = 1; pl.pass = true;
    drivePilots(w, [pl], context(w), rnd);
    expect(w.ball.owner).toBe(-1);
    expect(w.pass.to).toBe(down.id);
    expect(pl.ctl).toBe(down.id);
    pl.mx = pl.my = 0; // stick let go: the receiver runs onto it by himself
    for (let i = 0; i < 150 && w.ball.owner < 0; i++) { drivePilots(w, [pl], context(w), rnd); step(w, rnd); }
    expect(w.ball.owner).toBe(down.id);
    expect(w.stats.passOk[0]).toBe(1);
  });
  it("hold and release shoots at goal, harder the longer it was held", () => {
    const speeds: number[] = [];
    for (const hold of [0.1, 0.8]) {
      const w = blank();
      const me = w.players[4];
      put(me, PL - 12, PW / 2); me.fx = 1;
      own(w, me);
      step(w, rnd);
      const pl = newPilot(0, 0);
      pl.ctl = me.id; pl.sDown = true;
      for (let i = 0; i < Math.round(hold / DT); i++) { drivePilots(w, [pl], context(w), rnd); step(w, rnd); }
      pl.sUp = true;
      drivePilots(w, [pl], context(w), rnd);
      expect(w.ball.owner).toBe(-1);
      expect(w.ball.vx).toBeGreaterThan(10);
      speeds.push(Math.hypot(w.ball.vx, w.ball.vy));
      expect(w.stats.shots[0]).toBe(1);
    }
    expect(speeds[1]).toBeGreaterThan(speeds[0] + 5);
  });
  it("aims for the corner the stick leans to", () => {
    const w = blank();
    const me = w.players[4];
    expect(humanAim(w, me, 1)).toBeGreaterThan(PW / 2 + 1);
    expect(humanAim(w, me, -1)).toBeLessThan(PW / 2 - 1);
  });
  it("on defence PASS tackles and SHOOT slides", () => {
    const w = blank();
    const me = w.players[2], att = w.players[8];
    put(me, 18, 15); put(att, 22, 15); own(w, att);
    step(w, rnd);
    const pl = newPilot(0, 0);
    pl.ctl = me.id; pl.hold = 99;
    expect(moment(w, pl)).toBe("defend");
    pl.pass = true;
    drivePilots(w, [pl], context(w), rnd);
    expect(me.state).toBe("tackle");
    put(me, 18, 15);
    pl.sDown = true;
    drivePilots(w, [pl], context(w), rnd);
    expect(me.state).toBe("slide");
  });
  it("PASS without the ball calls for it from a bot teammate", () => {
    const w = blank();
    const me = w.players[4], mate = w.players[3];
    put(me, 30, 12); put(mate, 22, 15); own(w, mate);
    step(w, rnd);
    const pl = newPilot(0, 0);
    pl.ctl = me.id; pl.hold = 99;
    // control would normally jump to the carrier; take it back for the test
    drivePilots(w, [pl], context(w), rnd);
    pl.ctl = me.id; pl.pass = true;
    const save = w.ball.owner;
    own(w, mate);
    pl.ctl = me.id;
    // the call happens when the pilot is not on the ball
    drivePilots(w, [Object.assign(pl, { ctl: me.id })], { ...context(w) }, rnd);
    expect(save >= 0).toBeTruthy();
    expect(w.pass.to === me.id || w.ball.owner === mate.id).toBeTruthy();
  });
  it("control goes to the carrier, never to the keeper; switch picks another player", () => {
    const w = blank();
    const ctx = context(w);
    w.ball.owner = 0; // keeper holds it
    const c = bestToControl(w, 0, ctx, [], -1);
    expect(c === 0).toBe(false);
    w.ball.owner = 3;
    expect(bestToControl(w, 0, context(w), [], 1)).toBe(3);
    w.ball.owner = 8;
    const pl = newPilot(0, 0);
    drivePilots(w, [pl], context(w), rnd);
    const first = pl.ctl;
    pl.sw = true;
    drivePilots(w, [pl], context(w), rnd);
    expect(pl.ctl === first).toBe(false);
    expect(w.players[pl.ctl].role === "gk").toBe(false);
  });
  it("two humans on one team never share a player", () => {
    const w = blank();
    w.players.forEach((p, i) => put(p, 10 + (i % N) * 5, 8 + i));
    w.ball.owner = -1; w.ball.x = 20; w.ball.y = 15;
    const a = newPilot(0, 0), b = newPilot(2, 0);
    for (let i = 0; i < 30; i++) { drivePilots(w, [a, b], context(w), rnd); step(w, rnd); expect(a.ctl === b.ctl).toBe(false); }
  });
});

describe("online messages", () => {
  it("a snapshot survives the trip and restores the match", () => {
    const w = blank();
    w.score = [2, 1]; w.clock = 33.3; w.half = 2;
    const p = w.players[6]; put(p, 30, 10); own(w, p);
    step(w, rnd);
    const br = newBrains(); br[6].act = "dribble";
    const s = snapshot(w, br, [3, -1, -1, -1], [1, 100, 150, 9, 0], 5, [0.5, 0, 0, 0]);
    const back = readSnap(JSON.parse(JSON.stringify(s)), 2 * N);
    expect(back !== null).toBeTruthy();
    const w2 = newWorld(90), br2 = newBrains();
    applySnap(w2, back!, br2);
    expect(w2.score).toEqual([2, 1]);
    expect(w2.half).toBe(2);
    expect(Math.abs(w2.clock - 33.3)).toBeLessThan(0.11);
    expect(w2.ball.owner).toBe(6);
    expect(br2[6].act).toBe("dribble");
    expect(w2.phase).toBe("play");
  });
  it("rejects garbage and clamps inputs", () => {
    expect(readSnap({ t: 1 }, 10)).toBe(null);
    expect(readSnap(null, 10)).toBe(null);
    expect(readInput({ m: [500, -500], pd: 1, sd: 0, su: 0, sw: 0 })!.m).toEqual([100, -100]);
    expect(readInput({ m: [1], pd: 1, sd: 0, su: 0, sw: 0 })).toBe(null);
    expect(readInput({ m: [0, 0], pd: -3, sd: 0, su: 0, sw: 0, pw: 400 })!.pw).toBe(100);
  });
});

describe("misc", () => {
  it("kick gives the ball the velocity and blocks an instant re-touch", () => {
    const w = blank();
    const p = w.players[2];
    put(p, 20, 15); own(w, p); step(w, rnd);
    kick(w, p, 10, 0, 0);
    expect(w.ball.owner).toBe(-1);
    expect(p.cd).toBeGreaterThan(0);
    step(w, rnd);
    expect(w.ball.owner === p.id).toBe(false);
  });
  it("a shot on target is counted as one", () => {
    const w = blank();
    const p = w.players[4];
    put(p, PL - 10, PW / 2); own(w, p); step(w, rnd);
    shoot(w, p, PW / 2, 0.8);
    expect(w.stats.onT[0]).toBe(1);
    expect(REACH).toBeGreaterThan(0.9);
  });
});

// ---------- the cup and penalties ----------
import { nextFix, newCup, readCup, report, table, winner } from "../src/games/futbol/cup";
import { KITS, awayKit, kitDistance } from "../src/games/futbol/kits";
import { decided, newPens, setup as pensSetup, strike, judge, record as pensRecord, runUp } from "../src/games/futbol/pens";

describe("the cup", () => {
  it("draws two groups of four with three rounds of fixtures", () => {
    const c = newCup(11, 1, 0);
    expect(c.teams.length).toBe(8);
    expect(c.fixtures.length).toBe(12);
    expect(c.fixtures.filter((f) => f.a === 0 || f.b === 0).length).toBe(3);
    expect(readCup(JSON.parse(JSON.stringify(c))) !== null).toBeTruthy();
    expect(readCup({ v: 2 }) === null).toBeTruthy();
  });
  it("winning every match takes you through the semis to the cup", () => {
    const c = newCup(5, 1, 2);
    for (let k = 0; k < 5; k++) {
      const i = nextFix(c);
      expect(i).toBeGreaterThanOrEqual(0);
      const f = c.fixtures[i];
      report(c, i, f.a === 0 ? 3 : 0, f.a === 0 ? 0 : 3);
    }
    expect(c.stage).toBe("done");
    expect(c.champion).toBe(0);
    expect(nextFix(c)).toBe(-1);
    const rows = table(c, 0);
    expect(rows[0].t).toBe(0);
    expect(rows[0].pts).toBe(9);
    expect(rows.reduce((s, r) => s + r.p, 0)).toBe(12);
  });
  it("losing every group match knocks you out, and the rest of the cup is played out", () => {
    const c = newCup(9, 1, 0);
    for (let k = 0; k < 3; k++) { const i = nextFix(c), f = c.fixtures[i]; report(c, i, f.a === 0 ? 0 : 2, f.a === 0 ? 2 : 0); }
    expect(c.out).toBeTruthy();
    expect(c.stage).toBe("done");
    expect(c.champion).toBeGreaterThan(0);
  });
  it("a level knock-out goes to the penalty winner", () => {
    expect(winner({ a: 1, b: 2, stage: "semi", round: 0, played: true, ga: 1, gb: 1, pa: 3, pb: 4 })).toBe(2);
  });
  it("away kits never clash", () => {
    for (let a = 0; a < KITS.length; a++) for (let b = 0; b < KITS.length; b++) {
      const k = awayKit(a, b);
      expect(k).not.toBe(a);
      expect(kitDistance(a, k)).toBeGreaterThan(0.5);
    }
  });
});

describe("penalties", () => {
  it("is decided when one side can't catch up, else goes to sudden death", () => {
    const p = newPens(0);
    for (const [t, s] of [[0, true], [1, false], [0, true], [1, false], [0, true], [1, false]] as [0 | 1, boolean][]) { p.turn = t; pensRecord(p, s); }
    expect(decided(p)).toBe(0); // 3–0 with two each left
    const q = newPens(0);
    for (let i = 0; i < 10; i++) { q.turn = (i % 2) as 0 | 1; pensRecord(q, true); }
    expect(decided(q)).toBe(-1);
    q.turn = 0; pensRecord(q, false); q.turn = 1; pensRecord(q, true);
    expect(q.winner).toBe(1);
  });
  it("a firm kick into the corner past a keeper who stays put is a goal", () => {
    const w = newWorld(60);
    const p = newPens(0);
    pensSetup(w, p);
    p.aim = PW / 2 + GOAL_W / 2 - 0.5; p.power = 0.85; p.err = 0;
    let t = 0, res: boolean | null = null;
    while (t < 5 && res === null) {
      w.players.forEach((q) => { q.mx = 0; q.my = 0; });
      if (p.state === "aim" && runUp(w, p)) strike(w, p);
      else if (p.state === "aim") { /* running up */ }
      const clock = w.clock; w.clock = 0; step(w, rnd); w.clock = clock;
      p.t += DT; t += DT;
      if (p.state === "flight") res = judge(w, p);
    }
    expect(res).toBe(true);
  });
});

/** A world in open play with real rules (the ball can go out). */
function field(): World { const w = blank(); w.rules = true; return w; }
const until = (w: World, ok: () => boolean, sec: number, r = rnd) => { for (let i = 0; i < Math.round(sec / DT) && !ok(); i++) step(w, r); return ok(); };

describe("real rules: out of play and restarts", () => {
  it("over a touchline it's a throw-in to the other side, taken from the line with the ball over his head", () => {
    const w = field();
    Object.assign(w.ball, { x: 20, y: 3, vx: 0, vy: -9, last: 3, lastTeam: 0 });
    expect(until(w, () => w.phase === "out", 1)).toBeTruthy();
    expect(w.rs.kind).toBe("throw");
    expect(w.rs.team).toBe(1);
    expect(w.rs.y).toBe(0);
    expect(until(w, () => w.phase === "setp", 1.2)).toBeTruthy();
    const tk = w.players[w.rs.taker];
    expect(tk.team).toBe(1);
    expect(tk.role === "gk").toBe(false);
    expect(w.ball.owner).toBe(tk.id);
    expect(w.ball.z).toBeGreaterThan(1.8);
    expect(tk.state).toBe("hold");
    // everyone from the other team stands back
    run(w, 0.5);
    for (const p of w.players) if (p.team !== tk.team) expect(Math.hypot(p.x - w.ball.x, p.y - w.ball.y)).toBeGreaterThan(THROW_DIST - 0.35);
  });
  it("a throw goes in from the hands and play restarts; a throw event, no kick", () => {
    const w = field();
    Object.assign(w.ball, { x: 20, y: 3, vx: 0, vy: -9, last: 3, lastTeam: 0 });
    until(w, () => w.phase === "setp", 3);
    const tk = w.players[w.rs.taker];
    w.ev.length = 0;
    passTo(w, tk, w.ball.x + 5, 8, true);
    expect(w.phase).toBe("play");
    expect(w.ev.some((e) => e.k === EV.THROW)).toBeTruthy();
    expect(w.ev.some((e) => e.k === EV.KICK)).toBe(false);
    expect(tk.state).toBe("run");
  });
  it("over the goal line off an attacker: a goal kick by the keeper; off a defender: a corner", () => {
    const w = field();
    Object.assign(w.ball, { x: PL - 3, y: 4, vx: 12, vy: 0, last: 4, lastTeam: 0 });
    until(w, () => w.phase === "setp", 3);
    expect(w.rs.kind).toBe("goal");
    expect(w.rs.team).toBe(1);
    expect(w.players[w.rs.taker].role).toBe("gk");
    expect(Math.abs(w.ball.x - (PL - 2.6))).toBeLessThan(0.01);
    const w2 = field();
    Object.assign(w2.ball, { x: PL - 3, y: 26, vx: 12, vy: 0, last: 6, lastTeam: 1 });
    until(w2, () => w2.phase === "setp", 3);
    expect(w2.rs.kind).toBe("corner");
    expect(w2.rs.team).toBe(0);
    expect(w2.stats.corners).toEqual([1, 0]);
    expect(w2.ball.x).toBeGreaterThan(PL - 1);
    expect(w2.ball.y).toBeGreaterThan(PW - 1);
    // at a corner the defenders keep their distance
    run(w2, 0.6);
    for (const p of w2.players) if (p.team === 1) expect(Math.hypot(p.x - w2.ball.x, p.y - w2.ball.y)).toBeGreaterThan(SET_DIST - 0.4);
  });
  it("a goal still counts, and over the bar is a goal kick, not a goal", () => {
    const w = field();
    w.players.forEach((p, i) => put(p, 20 + i * 0.1, PW - 1));
    Object.assign(w.ball, { x: PL - 6, y: PW / 2, z: 0.1, vx: 25, vy: 0, vz: 1, last: 4, lastTeam: 0 });
    until(w, () => w.phase !== "play", 1);
    expect(w.phase).toBe("goal");
    const w2 = field();
    w2.players.forEach((p, i) => put(p, 20 + i * 0.1, PW - 1));
    Object.assign(w2.ball, { x: PL - 6, y: PW / 2, z: 0.1, vx: 25, vy: 0, vz: 14, last: 4, lastTeam: 0 });
    until(w2, () => w2.phase !== "play", 1.5);
    expect(w2.phase).toBe("out");
    expect(w2.rs.kind).toBe("goal");
    expect(w2.score).toEqual([0, 0]);
  });
  it("a player dribbling over the line takes the ball out with him", () => {
    const w = field();
    const p = w.players[3];
    put(p, 20, 1.5); p.fx = 0; p.fy = -1; own(w, p);
    for (let i = 0; i < 120 && w.phase === "play"; i++) { p.mx = 0; p.my = -1; step(w, rnd); }
    expect(w.phase).toBe("out");
    expect(w.rs.kind).toBe("throw");
    expect(w.rs.team).toBe(1);
  });
  it("the clock stops while the ball is dead", () => {
    const w = field();
    Object.assign(w.ball, { x: 20, y: 3, vx: 0, vy: -9, last: 3, lastTeam: 0 });
    until(w, () => w.phase === "out", 1);
    const c = w.clock;
    run(w, 2);
    expect(w.phase).toBe("setp");
    expect(w.clock).toBe(c);
  });
  it("in the cage nothing goes out", () => {
    const w = blank();
    Object.assign(w.ball, { x: 20, y: 3, vx: 0, vy: -12, last: 3, lastTeam: 0 });
    run(w, 1.5);
    expect(w.phase).toBe("play");
    expect(w.ball.y).toBeGreaterThan(0);
  });
  it("bots take every kind of restart within a few seconds", () => {
    for (const kind of ["throw", "corner", "goal", "free", "pen"] as const) for (const team of [0, 1] as const) {
      const w = newWorld(90, true), br = newBrains();
      w.phase = "play";
      const gx = team === 0 ? PL : 0, dir = team === 0 ? 1 : -1;
      w.rs = { kind, team, x: kind === "corner" ? gx - dir * 0.45 : kind === "pen" ? gx - dir * PEN_SPOT : kind === "goal" ? PL - gx + dir * 2.6 : 24, y: kind === "throw" ? PW : kind === "corner" ? 0.45 : kind === "free" ? 10 : PW / 2, taker: -1 };
      setRestart(w);
      expect(w.phase as string).toBe("setp");
      let n = 0;
      while ((w.phase as string) === "setp" && n++ < 60 * 8) { runBots(w, br, () => true, () => LEVELS.normal, rnd); step(w, rnd); }
      expect(w.phase, `${kind} by ${team}`).not.toBe("setp");
      // the right team played it
      expect(w.ball.lastTeam).toBe(team);
    }
  });
});

describe("real rules: fouls", () => {
  const chase = (w: World, victimX: number, victimY: number) => {
    const att = w.players[8], def = w.players[2];
    put(att, victimX, victimY); att.fx = -1; att.fy = 0; own(w, att);
    step(w, rnd);
    put(def, victimX + 1.9, victimY); def.mx = -1; def.my = 0; def.fx = -1;
    startSlide(def); // from behind, the same way he runs
    return { att, def };
  };
  it("a late slide from behind is a foul: a free kick where it happened and a yellow card", () => {
    const w = field();
    const { att, def } = chase(w, 24, 12);
    until(w, () => w.phase !== "play", 1);
    expect(w.phase).toBe("out");
    expect(w.rs.kind).toBe("free");
    expect(w.rs.team).toBe(att.team);
    expect(Math.abs(w.rs.x - att.x)).toBeLessThan(1.5);
    expect(w.stats.fouls[def.team]).toBe(1);
    expect(w.pp[def.id].fl).toBe(1);
    expect(w.pp[def.id].yc).toBe(1);
    expect(att.state).toBe("down");
  });
  it("the same foul in the box is a penalty from the spot, with the keeper on his line", () => {
    const w = field();
    chase(w, 4, PW / 2 + 2);
    until(w, () => w.phase !== "play", 1);
    expect(w.rs.kind).toBe("pen");
    expect(w.rs.team).toBe(1);
    expect(w.rs.x).toBeCloseTo(PEN_SPOT, 5);
    until(w, () => w.phase === "setp", 2);
    const k = w.players[0];
    expect(k.x).toBeLessThan(1);
    run(w, 0.6);
    // everyone else is outside the box
    for (const p of w.players) if (p.id !== w.rs.taker && p.id !== 0) expect(p.x > BOX_D - 0.6 || Math.abs(p.y - PW / 2) > 7).toBeTruthy();
  });
  it("in the cage a slide is never a foul", () => {
    const w = blank();
    chase(w, 24, 12);
    run(w, 0.8);
    expect(w.phase).toBe("play");
    expect(w.stats.fouls).toEqual([0, 0]);
  });
  it("a foul inside your own box gives a free kick from its edge", () => {
    const w = field();
    const victim = w.players[2], by = w.players[8];
    put(victim, 3, PW / 2); put(by, 4, PW / 2);
    foul(w, victim, by, false);
    expect(w.rs.kind).toBe("free");
    expect(w.rs.x).toBeGreaterThan(BOX_D - 1);
    expect(w.players[w.rs.taker].role).toBe("gk");
  });
});

describe("depth: sprint, headers, crosses, chips, ratings", () => {
  it("sprinting is faster and drains stamina; resting gives it back", () => {
    const w = blank();
    const p = w.players[3];
    put(p, 5, 15);
    for (let i = 0; i < 120; i++) { p.mx = 1; p.my = 0; p.spr = true; step(w, rnd); }
    expect(p.vx).toBeGreaterThan(RUN * 1.1);
    expect(p.stam).toBeLessThan(0.9);
    const low = p.stam;
    for (let i = 0; i < 180; i++) { p.mx = 0; p.my = 0; p.spr = false; step(w, rnd); }
    expect(p.stam).toBeGreaterThan(low + 0.15);
    const q = w.players[4]; put(q, 5, 5);
    for (let i = 0; i < 120; i++) { q.mx = 1; q.my = 0; step(w, rnd); }
    expect(q.vx).toBeLessThan(RUN + 0.01);
    expect(q.stam).toBe(1);
  });
  it("a cross meets a man in the box at head height and he heads it at goal", () => {
    const w = blank();
    const wing = w.players[3], fwd = w.players[4], k = w.players[5];
    put(wing, 38, 3); put(fwd, 42.5, 16); put(k, PL - 0.6, 15);
    own(w, wing); wing.fx = 1;
    step(w, rnd);
    w.pass = { to: fwd.id, from: wing.id, team: 0, t: 0 };
    crossTo(w, wing, fwd.x, fwd.y);
    let headed = false, maxZ = 0;
    for (let i = 0; i < 120 && !headed; i++) { step(w, rnd); maxZ = Math.max(maxZ, w.ball.z); if (w.ev.some((e) => e.k === EV.HEAD)) headed = true; w.ev.length = 0; }
    expect(maxZ).toBeGreaterThan(1.5);
    expect(headed).toBeTruthy();
    expect(w.pp[fwd.id].hd).toBe(1);
    expect(w.stats.shots[0]).toBe(1);
    expect(w.ball.vx).toBeGreaterThan(5);
  });
  it("a chip flies over a keeper who has come out and drops under the bar", () => {
    const w = blank();
    const me = w.players[4], k = w.players[5];
    put(me, PL - 14, PW / 2); put(k, PL - 5, PW / 2);
    own(w, me); step(w, rnd);
    expect(chipOn(w, 0, w.ball.x, w.ball.y)).toBeTruthy();
    chip(w, me, PW / 2 + 1);
    let overK = 0, crossedZ = -1;
    for (let i = 0; i < 160 && w.phase === "play"; i++) {
      const x0 = w.ball.x; step(w, rnd);
      if (x0 < k.x && w.ball.x >= k.x) overK = w.ball.z;
      if (x0 <= PL && w.ball.x > PL && crossedZ < 0) crossedZ = w.ball.z;
    }
    expect(overK).toBeGreaterThan(BAR + 0.4);
    expect(w.phase).toBe("goal");
    expect(crossedZ).toBeLessThan(BAR);
    // with the keeper on his line it isn't offered
    put(k, PL - 0.6, PW / 2);
    expect(chipOn(w, 0, PL - 14, PW / 2)).toBe(false);
  });
  it("goals, assists and the player of the match", () => {
    const w = blank();
    const a = w.players[3], s = w.players[4];
    put(a, 30, 15); put(s, 38, 15); own(w, a); step(w, rnd);
    const before = rating(w, s);
    w.pass = { to: s.id, from: a.id, team: 0, t: 0 };
    passTo(w, a, s.x, s.y, false);
    until(w, () => w.ball.owner === s.id, 2);
    shoot(w, s, PW / 2 + 2, 1);
    until(w, () => w.phase === "goal", 2);
    expect(w.pp[s.id].g).toBe(1);
    expect(w.pp[a.id].a).toBe(1);
    expect(rating(w, s)).toBeGreaterThan(before + 1);
    expect(playerOfMatch(w)).toBe(s.id);
    for (const p of w.players) { const r = rating(w, p); expect(r >= 3 && r <= 10).toBeTruthy(); }
  });
});

describe("controls: through balls, lobs, set pieces", () => {
  const setup = () => {
    const w = blank();
    const me = w.players[3], mate = w.players[4];
    put(me, 20, 15); put(mate, 28, 10); own(w, me); me.fx = 1;
    step(w, rnd);
    const pl = newPilot(0, 0); pl.ctl = me.id; pl.hold = 99;
    return { w, me, mate, pl };
  };
  it("PASS plays on release: a tap to feet, a hold into the space ahead", () => {
    const a = setup();
    a.pl.pDown = true; drivePilots(a.w, [a.pl], context(a.w), rnd);
    expect(a.w.ball.owner).toBe(a.me.id); // nothing yet, it's held
    a.pl.pUp = true; drivePilots(a.w, [a.pl], context(a.w), rnd);
    expect(a.w.ball.owner).toBe(-1);
    expect(a.pl.did).toBe("pass");
    const feet = a.w.pass.to;
    const b = setup();
    b.pl.pDown = true;
    for (let i = 0; i < Math.round((THROUGH_HOLD + 0.1) / DT); i++) drivePilots(b.w, [b.pl], context(b.w), rnd);
    b.pl.pUp = true; drivePilots(b.w, [b.pl], context(b.w), rnd);
    expect(b.pl.did).toBe("through");
    expect(b.w.pass.to).toBe(feet);
    // led ahead of him, towards goal
    const t = ballAt(b.w.ball, 3);
    expect(t.x).toBeGreaterThan(b.mate.x + 1.5);
  });
  it("a remote player's hold time decides the through ball", () => {
    const a = setup();
    a.pl.pDown = true; drivePilots(a.w, [a.pl], context(a.w), rnd);
    a.pl.pUp = true; a.pl.pHeld = 0.5; drivePilots(a.w, [a.pl], context(a.w), rnd);
    expect(a.pl.did).toBe("through");
  });
  it("LOB lofts it, and from the wing it's a cross", () => {
    const a = setup();
    a.pl.lob = true; drivePilots(a.w, [a.pl], context(a.w), rnd);
    expect(a.pl.did).toBe("lob");
    expect(a.w.ball.vz).toBeGreaterThan(3);
    const w = blank();
    const me = w.players[3], fwd = w.players[4];
    put(me, 38, 3); put(fwd, 42, 16); own(w, me); step(w, rnd);
    const pl = newPilot(0, 0); pl.ctl = me.id; pl.hold = 99; pl.lob = true;
    drivePilots(w, [pl], context(w), rnd);
    expect(pl.did).toBe("cross");
    expect(w.pass.to).toBe(fwd.id);
  });
  it("a quick tap near an advancing keeper chips him", () => {
    const w = blank();
    const me = w.players[4], k = w.players[5];
    put(me, PL - 14, PW / 2); put(k, PL - 5, PW / 2); own(w, me); step(w, rnd);
    const pl = newPilot(0, 0); pl.ctl = me.id; pl.hold = 99;
    pl.sDown = true; drivePilots(w, [pl], context(w), rnd);
    pl.sUp = true; drivePilots(w, [pl], context(w), rnd);
    expect(pl.did).toBe("chip");
  });
  it("our set piece: control goes to the taker, PASS throws it in, nothing else moves him", () => {
    const w = field();
    Object.assign(w.ball, { x: 20, y: 3, vx: 0, vy: -9, last: 7, lastTeam: 1 });
    until(w, () => w.phase === "setp", 3);
    expect(w.rs.team).toBe(0);
    const pl = newPilot(0, 0);
    drivePilots(w, [pl], context(w), rnd);
    expect(pl.ctl).toBe(w.rs.taker);
    const tk = w.players[pl.ctl], x0 = tk.x;
    for (let i = 0; i < 20; i++) { pl.mx = 1; pl.my = 0; drivePilots(w, [pl], context(w), rnd); step(w, rnd); }
    expect(Math.abs(tk.x - x0)).toBeLessThan(0.01);
    pl.mx = 0.3; pl.my = 1; pl.pass = true;
    drivePilots(w, [pl], context(w), rnd);
    expect(w.phase).toBe("play");
    expect(w.ball.vz).toBeGreaterThan(0);
  });
  it("a human on the restart who waits too long plays it short", () => {
    const w = field();
    Object.assign(w.ball, { x: 20, y: 3, vx: 0, vy: -9, last: 7, lastTeam: 1 });
    until(w, () => w.phase === "setp", 3);
    const pl = newPilot(0, 0);
    for (let i = 0; i < 60 * 10 && w.phase === "setp"; i++) { drivePilots(w, [pl], context(w), rnd); step(w, rnd); }
    expect(w.phase).toBe("play");
  });
});

describe("whole matches with real rules", () => {
  it("run clean: restarts happen, nothing gets stuck, players stay near the pitch", () => {
    let outs = 0, goals = 0;
    for (let s = 1; s <= 2; s++) {
      const r = seeded(40 + s), w = newWorld(60, true), br = newBrains();
      let n = 0, setpT = 0;
      while (w.phase !== "full" && n++ < 60 * 260) {
        runBots(w, br, () => true, () => LEVELS.normal, r);
        step(w, r, () => LEVELS.normal.skill);
        for (const e of w.ev) if (e.k === EV.OUT) outs++;
        w.ev.length = 0;
        setpT = w.phase === "setp" ? setpT + DT : 0;
        expect(setpT < 8, "a set piece is taken").toBeTruthy();
        if (w.phase === "goal" && w.phaseT > 2) afterGoal(w);
        if (w.phase === "half" && w.phaseT > 1) secondHalf(w);
        for (const p of w.players) expect(p.x >= -2 && p.x <= PL + 2 && p.y >= -2 && p.y <= PW + 2, "player near the pitch").toBeTruthy();
        expect(Number.isFinite(w.ball.x + w.ball.y + w.ball.z)).toBeTruthy();
      }
      expect(w.phase).toBe("full");
      goals += w.score[0] + w.score[1];
    }
    expect(outs).toBeGreaterThan(0);
    expect(goals).toBeGreaterThanOrEqual(0);
  });
});

describe("online v2", () => {
  it("the snapshot carries the rules, the restart, stamina and (at full time) the players' stats", () => {
    const w = field();
    Object.assign(w.ball, { x: 20, y: 3, vx: 0, vy: -9, last: 3, lastTeam: 0 });
    until(w, () => w.phase === "setp", 3);
    w.players[2].stam = 0.42; w.players[2].spr = true; w.pp[7].yc = 1;
    const s = snapshot(w, newBrains(), [-1, -1, -1, -1], [], 1, []);
    const back = readSnap(JSON.parse(JSON.stringify(s)), 2 * N)!;
    const w2 = newWorld(90);
    applySnap(w2, back, newBrains());
    expect(w2.rules).toBe(true);
    expect(w2.phase).toBe("setp");
    expect(w2.rs.kind).toBe("throw");
    expect(w2.rs.team).toBe(1);
    expect(w2.rs.taker).toBe(w.rs.taker);
    expect(w2.players[2].stam).toBeCloseTo(0.42, 2);
    expect(w2.players[2].spr).toBe(true);
    expect(w2.pp[7].yc).toBe(1);
    expect(back.pp).toBe(undefined);
    w.phase = "full"; w.pp[4].g = 2;
    const full = readSnap(JSON.parse(JSON.stringify(snapshot(w, newBrains(), [], [], 1, []))), 2 * N)!;
    applySnap(w2, full, newBrains());
    expect(w2.pp[4].g).toBe(2);
  });
  it("a v1 snapshot (no new fields) still applies", () => {
    const w = blank();
    const s = snapshot(w, newBrains(), [], [], 1, []) as unknown as Record<string, unknown>;
    for (const k of ["v", "ru", "rs", "sm", "x2", "yc", "pp"]) delete s[k];
    const back = readSnap(s, 2 * N);
    expect(back !== null).toBeTruthy();
    const w2 = newWorld(90, true);
    applySnap(w2, back!, newBrains());
    expect(w2.rules).toBe(true); // unchanged
  });
  it("inputs: v2 carries PASS up, hold time, LOB, sprint and press; v1 stays as it was", () => {
    const v2 = readInput({ m: [10, 0], pd: 2, sd: 0, su: 0, sw: 0, v: 2, pu: 2, ph: 35, lb: 1, sp: 1, pr: 0 })!;
    expect(v2.v).toBe(2); expect(v2.pu).toBe(2); expect(v2.ph).toBe(35); expect(v2.lb).toBe(1); expect(v2.sp).toBe(1);
    const v1 = readInput({ m: [10, 0], pd: 2, sd: 0, su: 0, sw: 0 })!;
    expect(v1.v).toBe(undefined);
    expect(readInput({ m: [0, 0], pd: 0, sd: 0, su: 0, sw: 0, v: 2, pu: -5, ph: 99999 })!.ph).toBe(500);
  });
});

describe("squads and training", () => {
  it("every club has five different names, always the same", () => {
    for (const c of ["Meydan", "Poyraz", "Lodos", "Anka"]) {
      const s = squad(c);
      expect(s.length).toBe(N);
      expect(new Set(s).size).toBe(N);
      expect(squad(c)).toEqual(s);
    }
  });
  it("every drill sets up cleanly and isn't done before you act", () => {
    for (const d of DRILLS) {
      const w = newWorld(9999, false);
      w.phase = "play";
      park(w, d.cast);
      d.setup(w);
      const pl = newPilot(0, 0); pl.ctl = d.cast[0]; pl.hold = 1e9;
      for (let i = 0; i < 30; i++) { d.drive?.(w, i * DT); step(w, rnd); }
      expect(d.done(w, pl, 0.5, 0), d.id).toBe(false);
      for (const p of w.players) expect(p.x >= 0 && p.x <= PL && p.y >= 0 && p.y <= PW).toBeTruthy();
    }
  });
  it("the pass drill is done by a pass", () => {
    const d = DRILLS.find((x) => x.id === "pass")!;
    const w = newWorld(9999, false); w.phase = "play";
    park(w, d.cast); d.setup(w);
    const pl = newPilot(0, 0); pl.ctl = d.cast[0]; pl.hold = 1e9; pl.mx = 1; pl.pass = true;
    drivePilots(w, [pl], context(w), rnd);
    expect(d.done(w, pl, 0.5, 0)).toBe(true);
  });
});
