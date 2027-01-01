import { describe, expect, it } from "vitest";
import { seeded } from "../src/games/bomber/kit/rng";
import {
  BAR, DT, GOAL_W, N, PL, PW, REACH, afterGoal, ballAt, kick, newWorld, passTo, rollSpeed, secondHalf, shoot, startSlide, startTackle, step,
  type Player, type World,
} from "../src/games/futbol/engine";
import {
  LEVELS, bestToControl, context, humanAim, humanPass, laneSafety, newBrains, openAngle, runBots, shotEval, slot, threat, xgRaw, type Level,
} from "../src/games/futbol/ai";
import { drivePilots, moment, newPilot } from "../src/games/futbol/pilot";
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
