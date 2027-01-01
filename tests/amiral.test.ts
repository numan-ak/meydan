import { describe, expect, it } from "vitest";
import { FLEET, N, MISS, HIT, SUNK, WATER, U, apply, afloat, allSunk, cells, commit, fits, honest, mark, newBoard, newMatch, randomFleet, replay, resolve, validFleet, type Entry, type Ship } from "../src/games/amiral/engine";
import { aim, density, legal, sampleFleet } from "../src/games/amiral/ai";
import { seeded } from "../src/games/bomber/kit/rng";

const fixed: Ship[] = [
  { c: 0, len: 5, v: false },   // A1-E1
  { c: 20, len: 4, v: true },   // A3-A6
  { c: 27, len: 3, v: false },  // H3-J3
  { c: 64, len: 3, v: true },   // E7-E9
  { c: 98, len: 2, v: false },  // I10-J10
];

describe("amiral rules", () => {
  it("accepts a legal fleet and rejects touching ships, even at a corner", () => {
    expect(validFleet(fixed)).toBe(true);
    const corner = fixed.slice(); corner[1] = { c: 15, len: 4, v: true }; // F2: diagonal to E1
    expect(validFleet(corner)).toBe(false);
    const side = fixed.slice(); side[1] = { c: 10, len: 4, v: true }; // A2 under A1
    expect(validFleet(side)).toBe(false);
    expect(fits([fixed[0]], { c: 6, len: 3, v: false })).toBe(true); // G1 leaves F1 between
    expect(fits([fixed[0]], { c: 5, len: 3, v: false })).toBe(false);
    expect(fits([], { c: 8, len: 3, v: false })).toBe(false); // off the edge
    expect(fits([], { c: 80, len: 3, v: true })).toBe(false);
  });
  it("random fleets are always legal", () => {
    const r = seeded(7);
    for (let k = 0; k < 300; k++) expect(validFleet(randomFleet(r))).toBe(true);
  });
  it("resolves miss, hit and sunk and clears the water around a sunk ship", () => {
    const b = newBoard();
    expect(resolve(fixed, b, 55).r).toBe(0);
    expect(resolve(fixed, b, 98).r).toBe(1);
    mark(b, 98, 1);
    const s = resolve(fixed, b, 99);
    expect(s.r).toBe(2);
    mark(b, 99, 2, s.ship);
    expect(b.s[98]).toBe(SUNK); expect(b.s[99]).toBe(SUNK);
    expect(b.s[88]).toBe(WATER); expect(b.s[97]).toBe(WATER); expect(b.s[87]).toBe(WATER);
    expect(afloat(b)).toEqual([5, 4, 3, 3]);
  });
});

function play(fleets: [Ship[], Ship[]], order: [number[], number[]]): { log: Entry[] } {
  const m = newMatch();
  const log: Entry[] = [];
  const push = (e: Entry) => { expect(apply(m, e)).toBe(true); log.push(e); };
  push({ t: "r", h: commit(fleets[0], "a") });
  push({ t: "r", h: commit(fleets[1], "b") });
  const idx = [0, 0];
  while (m.winner < 0) {
    const t = m.turn, def = 1 - t;
    let c = order[t][idx[t]++];
    while (m.boards[def].s[c] !== U) c = order[t][idx[t]++];
    push({ t: "s", c });
    const res = resolve(fleets[def], m.boards[def], c);
    const last = res.r === 2 && m.boards[def].sunk.length === FLEET.length - 1;
    push({ t: "a", c, r: res.r, ship: res.ship, rv: last ? { fleet: fleets[def], salt: def ? "b" : "a" } : undefined });
  }
  return { log };
}

describe("amiral match log", () => {
  it("a hit shoots again, a miss passes, and the log replays identically", () => {
    const f2 = randomFleet(seeded(3));
    const all = Array.from({ length: 100 }, (_, i) => i);
    const { log } = play([fixed, f2], [all, all.slice().reverse()]);
    const m = replay(log);
    expect(m.winner >= 0).toBe(true);
    expect(allSunk(m.boards[1 - m.winner])).toBe(true);
    // turns: after a miss answer the next shot is by the other seat
    const r = newMatch(); let prevTurn = 0;
    for (const e of log) {
      if (e.t === "s") prevTurn = r.turn;
      apply(r, e);
      if (e.t === "a" && r.winner < 0) expect(r.turn).toBe(e.r === 0 ? 1 - prevTurn : prevTurn);
    }
    expect(JSON.stringify(replay(JSON.parse(JSON.stringify(log))))).toBe(JSON.stringify(m));
    const loser = (1 - m.winner) as 0 | 1;
    expect(honest(m.reveal[loser]!, m.ready[loser], m.boards[loser])).toBe(true);
    // a lie is caught: claim the other fleet
    expect(honest({ fleet: f2, salt: "a" }, m.ready[0], m.boards[0])).toBe(false);
  });
  it("rejects out-of-order entries", () => {
    const m = newMatch();
    expect(apply(m, { t: "s", c: 5 })).toBe(false); // nobody ready
    apply(m, { t: "r", h: "x" }); apply(m, { t: "r", h: "y" });
    expect(apply(m, { t: "r", h: "z" })).toBe(false);
    expect(apply(m, { t: "a", c: 5, r: 0 })).toBe(false); // no shot pending
    expect(apply(m, { t: "s", c: 5 })).toBe(true);
    expect(apply(m, { t: "s", c: 6 })).toBe(false); // waiting for the answer
    expect(apply(m, { t: "a", c: 6, r: 0 })).toBe(false);
    expect(apply(m, { t: "a", c: 5, r: 0 })).toBe(true);
    expect(m.turn).toBe(1);
    expect(apply(m, { t: "s", c: 5 })).toBe(true); // seat 1 may shoot seat 0's sea at the same cell
  });
});

describe("amiral AI", () => {
  it("a placement may not brush a hit it does not include", () => {
    const b = newBoard(); b.s[44] = HIT;
    expect(legal(b, { c: 42, len: 2, v: false })).toBe(false); // C5-D5 touches E5
    expect(legal(b, { c: 43, len: 2, v: false })).toBe(true);  // D5-E5 includes it
    expect(legal(b, { c: 33, len: 2, v: false })).toBe(false); // diagonal neighbour
  });
  it("with one hit, it targets an orthogonal neighbour", () => {
    const b = newBoard(); b.s[44] = HIT;
    for (let k = 0; k < 20; k++) {
      const a = aim(b, "normal", seeded(k));
      expect(a.mode).toBe("target");
      expect([34, 54, 43, 45]).toContain(a.pick);
    }
    const hard = aim(b, "hard", seeded(1), 600);
    expect([34, 54, 43, 45]).toContain(hard.pick);
  });
  it("with two hits in a row, it extends the line", () => {
    const b = newBoard(); b.s[44] = HIT; b.s[45] = HIT;
    for (const lv of ["easy", "normal", "hard"] as const) {
      const a = aim(b, lv, seeded(5), 600);
      expect([43, 46]).toContain(a.pick);
    }
  });
  it("hunts the centre of an empty sea and respects parity on hard", () => {
    const b = newBoard();
    const d = density(b, [...FLEET]);
    expect(d.heat[44]).toBeGreaterThan(d.heat[0]);
    const a = aim(b, "hard", seeded(2), 800);
    expect(a.parity).toBe(2);
    const top = Math.max(...a.heat);
    expect(a.heat[a.pick]).toBe(top);
    // among cells that tie (within 1%), only the parity class survives
    const cls = (Math.floor(a.pick / N) + (a.pick % N)) % 2;
    expect(a.heat.filter((v, i) => v >= 0.99 * top && (Math.floor(i / N) + (i % N)) % 2 !== cls).length).toBe(0);
  });
  it("never fires at a known cell and sampled fleets fit the evidence", () => {
    const r = seeded(11);
    const b = newBoard();
    for (const i of [0, 11, 22, 33, 55, 66, 77]) b.s[i] = MISS;
    b.s[47] = HIT;
    for (let k = 0; k < 50; k++) {
      const occ = sampleFleet(b, afloat(b), r);
      if (!occ) continue;
      expect(occ).toContain(47);
      for (const i of [0, 11, 22, 33, 55, 66, 77]) expect(occ.includes(i)).toBe(false);
    }
    const a = aim(b, "hard", r, 400);
    expect(b.s[a.pick]).toBe(U);
  });
  it("sinks a whole random fleet in a reasonable number of shots", () => {
    const totals: Record<string, number> = {};
    for (const lv of ["easy", "normal", "hard"] as const) {
      let sum = 0;
      const games = lv === "hard" ? 6 : 12;
      for (let g = 0; g < games; g++) {
        const rng = seeded(100 + g);
        const fleet = randomFleet(rng);
        const b = newBoard();
        let n = 0;
        while (!allSunk(b) && n < 100) {
          const a = aim(b, lv, rng, 500);
          expect(b.s[a.pick]).toBe(U);
          const res = resolve(fleet, b, a.pick);
          mark(b, a.pick, res.r, res.ship);
          n++;
        }
        expect(allSunk(b)).toBe(true);
        sum += n;
      }
      totals[lv] = sum / games;
    }
    console.log("average shots", totals);
    expect(totals.normal).toBeLessThan(62);
    expect(totals.hard).toBeLessThan(62);
    expect(cells(fixed[0]).length).toBe(5);
  });
});

describe("amiral campaign", () => {
  it("cunning fleets are legal and colder than random ones for a counting hunter", async () => {
    // the view modules read the language from storage and the page when they load
    const g = globalThis as any;
    if (!g.localStorage) { const m = new Map<string, string>(); g.localStorage = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, String(v)), removeItem: (k: string) => void m.delete(k) }; }
    g.document ??= { documentElement: {} };
    const { cunningFleet, STAGES, starsFor, unlocked, shipSvg } = await import("../src/games/amiral/extra");
    const heat = density(newBoard(), [...FLEET]).heat;
    const cold = (f: Ship[]) => f.reduce((a, s) => a + cells(s).reduce((b, c) => b + heat[c], 0), 0);
    const r = seeded(11);
    let sc = 0, sr = 0;
    for (let k = 0; k < 12; k++) {
      const f = cunningFleet(r);
      expect(validFleet(f)).toBe(true);
      sc += cold(f); sr += cold(randomFleet(r));
    }
    expect(sc).toBeLessThan(sr);
    expect(STAGES.length).toBe(6);
    expect(STAGES.filter((s) => s.shells > 0).every((s) => s.shells >= 60)).toBe(true);
    expect(starsFor(true, 52, 3)).toEqual([true, true, true]);
    expect(starsFor(true, 40, 1)).toEqual([true, false, false]);
    expect(starsFor(false, 90, 5)).toEqual([false, false, false]);
    const camp = { stars: [2, 0, 0, 0, 0, 0], at: 0 };
    expect(unlocked(camp, 0) && unlocked(camp, 1)).toBe(true);
    expect(unlocked(camp, 2)).toBe(false);
    for (const len of [5, 4, 3, 2]) for (const v of [false, true]) expect(/^<svg[^>]*viewBox="0 0 \d+ \d+"/.test(shipSvg(len, v, len === 3 ? 3 : -1))).toBe(true);
  });
});
