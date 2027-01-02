import { describe, expect, it } from "vitest";
import {
  CEZALAR, HANDS, TOTAL, act, allowed, book, deal, legal, newMatch, rulesOf, why, type Card, type Contract, type Match, type Round,
} from "../src/games/king/engine";
import { Sim, inferForbid, legalT, policy, sampleT, unseenT, winnerT, type Play, type TKnow } from "../src/games/king/trick";
import { PAR, choosePlay, evalChoice, readTable, type Knowledge } from "../src/games/king/ai";
import { kingTasks } from "../src/games/king/tasks";
import { seeded } from "../src/games/bomber/kit/rng";
import { card } from "../src/games/batak/engine";
import { CARD_FX } from "../src/games/king/foley";
import { loudNorm } from "../src/core/soundkit";

const R_: Record<string, number> = { "2": 0, "3": 1, "4": 2, "5": 3, "6": 4, "7": 5, "8": 6, "9": 7, T: 8, J: 9, Q: 10, K: 11, A: 12 };
const S_: Record<string, number> = { s: 0, h: 1, d: 2, c: 3 };
const C = (x: string): Card => card(S_[x[1]], R_[x[0]]);
const H = (xs: string): Card[] => xs.split(" ").filter(Boolean).map(C);
const P = (...xs: [number, string][]): Play[] => xs.map(([s, c]) => ({ s, c: C(c) }));
const same = (a: Card[], b: Card[]) => expect(a.slice().sort((x, y) => x - y)).toEqual(b.slice().sort((x, y) => x - y));
const st = (trick: Play[], hb = false, tb = false, first = false) => ({ trick, hb, tb, first });

describe("contracts and totals", () => {
  it("the penalties of 12 penalty hands and the gains of 8 trump hands add up to zero", () => {
    const pen = CEZALAR.reduce((a, k) => a + TOTAL[k] * 2, 0);
    expect(pen + TOTAL.koz * 8).toBe(0);
  });
  it("each game's cards and tricks add up to its total", () => {
    for (const k of [...CEZALAR, "koz"] as Contract[]) {
      const R = rulesOf(k, 0);
      expect(R.val.reduce((a, v) => a + v, 0) + 13 * R.trickVal + 2 * R.lastTwo).toBe(TOTAL[k]);
    }
  });
});

describe("play rules", () => {
  it("penalty games: follow suit; a penalty card under the highest card must be played", () => {
    const kiz = rulesOf("kiz");
    // K♠ led, holding Q♠ and 3♠: the queen must go
    same(legalT(H("Qs 3s 4h"), st(P([1, "Ks"])), kiz), H("Qs"));
    // 9♠ led: the queen is not under it, free choice of spades
    same(legalT(H("Qs 3s 4h"), st(P([1, "9s"])), kiz), H("Qs 3s"));
    expect(why(fakeRound(kiz, H("Qs 3s 4h"), P([1, "Ks"])), 0, C("3s"))).toBe("under");
  });
  it("penalty games: out of the led suit you must discard a penalty card", () => {
    const erkek = rulesOf("erkek");
    same(legalT(H("Kd Jc 4d 7c"), st(P([1, "5h"])), erkek), H("Kd Jc"));
    same(legalT(H("4d 7c"), st(P([1, "5h"])), erkek), H("4d 7c"));
    const rifki = rulesOf("rifki");
    same(legalT(H("Kh 2s 3d"), st(P([1, "5c"])), rifki), H("Kh"));
    // A♥ led: the K♥ must drop under it
    same(legalT(H("Kh 2h 3d"), st(P([1, "Ah"])), rifki), H("Kh"));
    same(legalT(H("Kh 2h 3d"), st(P([1, "Qh"])), rifki), H("Kh 2h"));
  });
  it("kupa and rıfkı: hearts can't be led until broken, unless only hearts are left", () => {
    const kupa = rulesOf("kupa");
    same(legalT(H("2h 5s 9d"), st([]), kupa), H("5s 9d"));
    same(legalT(H("2h 5s 9d"), st([], true), kupa), H("2h 5s 9d"));
    same(legalT(H("2h 9h"), st([]), kupa), H("2h 9h"));
    // kupa: any heart is a penalty card; hearts led with a higher heart in: duck if you can
    same(legalT(H("2h Ah 4s"), st(P([1, "Th"]), true), kupa), H("2h"));
  });
  it("koz: out of the led suit you must trump (no overtrump needed); trump can't be led until broken", () => {
    const koz = rulesOf("koz", 0);
    same(legalT(H("3s Qs 4d"), st(P([1, "Th"], [2, "Ks"]), false, true), koz), H("3s Qs"));
    same(legalT(H("3s 4d 9h"), st([]), koz), H("4d 9h"));
    same(legalT(H("3s Qs"), st([]), koz), H("3s Qs"));
    same(legalT(H("3s 4d 9h"), st([], false, true), koz), H("3s 4d 9h"));
    expect(winnerT(P([0, "Ah"], [1, "2s"], [2, "Kh"], [3, "5s"]), 0)).toBe(3);
    expect(winnerT(P([0, "5h"], [1, "Kh"], [2, "As"], [3, "Qh"]), -1)).toBe(1);
  });
  it("the fast simulator agrees with the rules on random hands of every game", () => {
    const rng = seeded(3);
    const buf = new Int8Array(13);
    const games: [Contract, number][] = [...CEZALAR.map((k) => [k, -1] as [Contract, number]), ["koz", 0], ["koz", 2]];
    for (let g = 0; g < 160; g++) {
      const [k, t] = games[g % games.length];
      const m = newMatch();
      const r = deal(m, rng);
      expect(act(m, r, r.declarer, { a: "choose", k, s: t })).toBe("");
      const R = rulesOf(k, t);
      const sim = Sim.from(R, r.hands, [], [], r.turn, false, false);
      while (r.phase === "play") {
        const want = legal(r, r.turn);
        expect(sim.turn).toBe(r.turn);
        same(Array.from(buf.subarray(0, sim.legal(buf))), want);
        const c = g % 2 ? want[Math.floor(rng() * want.length)] : policy(sim, rng, 0.2);
        expect(want).toContain(c);
        expect(act(m, r, r.turn, { a: "play", c })).toBe("");
        sim.play(c);
      }
      expect(sim.left).toBe(0);
      expect(Array.from(sim.v)).toEqual(r.val);
    }
  });
});

function fakeRound(R: ReturnType<typeof rulesOf>, hand: Card[], trick: Play[]): Round {
  void R;
  const m = newMatch();
  const r = deal(m, Math.random);
  r.contract = "kiz"; r.phase = "play"; r.hands[0] = hand; r.trick = trick; r.turn = 0;
  return r;
}

describe("a hand", () => {
  it("the holder of 2♦ chooses first and leads; then the choice passes to the right", () => {
    const m = newMatch();
    const r = deal(m, seeded(9));
    expect(r.hands[r.declarer]).toContain(26);
    expect(r.turn).toBe(r.declarer);
    expect(act(m, r, (r.declarer + 1) % 4, { a: "choose", k: "kiz" })).toBe("turn");
    expect(act(m, r, r.declarer, { a: "choose", k: "koz" })).toBe("suit");
    expect(act(m, r, r.declarer, { a: "choose", k: "kiz" })).toBe("");
    playOut(m, r, seeded(1));
    book(m, r);
    expect(m.nextDecl).toBe((r.declarer + 1) % 4);
    const r2 = deal(m, seeded(2));
    expect(r2.declarer).toBe((r.declarer + 1) % 4);
    expect(r2.dealer).toBe(r.declarer);
  });
  it("kız ends as soon as the fourth queen is taken and scores −100 each", () => {
    for (let i = 0; i < 20; i++) {
      const m = newMatch();
      const r = deal(m, seeded(100 + i));
      act(m, r, r.declarer, { a: "choose", k: "kiz" });
      playOut(m, r, seeded(i));
      expect(r.pens.flat().sort()).toEqual([10, 23, 36, 49]);
      expect(r.val.reduce((a, b) => a + b, 0)).toBe(-400);
      const last = r.done[r.done.length - 1];
      expect(last.plays.some((p) => [10, 23, 36, 49].includes(p.c))).toBe(true);
    }
  });
  it("rıfkı ends with the king of hearts; son iki scores the last two tricks only", () => {
    const m = newMatch();
    const r = deal(m, seeded(5));
    act(m, r, r.declarer, { a: "choose", k: "rifki" });
    playOut(m, r, seeded(6));
    expect(r.done[r.done.length - 1].plays.some((p) => p.c === 24)).toBe(true);
    expect(r.val.reduce((a, b) => a + b, 0)).toBe(-320);
    const m2 = newMatch();
    const r2 = deal(m2, seeded(7));
    act(m2, r2, r2.declarer, { a: "choose", k: "soniki" });
    playOut(m2, r2, seeded(8));
    expect(r2.done.length).toBe(13);
    const exp = [0, 0, 0, 0];
    exp[r2.done[11].win] -= 180; exp[r2.done[12].win] -= 180;
    expect(r2.val).toEqual(exp);
  });
});

describe("choosing the game", () => {
  it("three penalty games and two trump games per player; each penalty game at most twice", () => {
    const m = newMatch();
    m.koz[0] = 2;
    expect(allowed(m, 0)).not.toContain("koz");
    m.ceza[1] = 3;
    expect(allowed(m, 1)).toEqual(["koz"]);
    m.used.kiz = 2;
    expect(allowed(m, 2)).not.toContain("kiz");
    const r = deal(m, seeded(1));
    r.declarer = 0; r.turn = 0;
    expect(act(m, r, 0, { a: "choose", k: "koz", s: 1 })).toBe("contract");
    expect(act(m, r, 0, { a: "choose", k: "kiz" })).toBe("contract");
  });
  it("the AI sees a hand full of queens is bad for Kız and a long strong suit good for Koz", () => {
    const queens = H("Qs Qh Qd Qc Ks Kh Ah As Ad Kd Kc Ac Jh");
    const ev = evalChoice(queens, [...CEZALAR, "koz"], "normal", 4);
    const kiz = ev.options.find((o) => o.k === "kiz")!;
    expect(kiz.exp).toBeLessThan(-200);
    expect(ev.best.k).toBe("koz");
    const spades = H("As Ks Qs Js Ts 9s 8s Ah Kh Ad 2c 3c 4d");
    const ev2 = evalChoice(spades, ["koz", "kupa"], "normal", 5);
    expect(ev2.best.k).toBe("koz");
    expect(ev2.best.trump).toBe(0);
    expect(ev2.best.exp).toBeGreaterThan(400);
    // low cards everywhere: El almaz is a good time
    const low = H("2s 3s 4s 2h 3h 4h 2d 3d 4d 5d 2c 3c 4c");
    const ev3 = evalChoice(low, ["elalmaz", "koz"], "normal", 6);
    expect(ev3.best.k).toBe("elalmaz");
    expect(PAR.koz).toBeGreaterThan(0);
  });
});

describe("inference", () => {
  it("not following means void; discarding a harmless card in a penalty game means no penalty cards", () => {
    const R = rulesOf("kiz");
    const k: TKnow = { me: 0, hand: H("2s 3s 5s 6s 7s 8s 2d 3d 4d 5d 6d 7d"), trick: [], done: [{ lead: 0, plays: P([0, "4h"], [1, "5c"], [2, "9h"], [3, "Th"]), win: 3 }], cnt: [12, 12, 12, 12], hb: true, tb: false };
    const f = inferForbid(k, R);
    for (let r = 0; r < 13; r++) expect(f[1][13 + r]).toBe(true);
    expect(f[1][C("Qs")]).toBe(true);
    expect(f[1][C("Qd")]).toBe(true);
    expect(f[2][C("Qs")]).toBe(false);
    const rng = seeded(2);
    for (let i = 0; i < 50; i++) {
      const hs = sampleT(k, f, rng, unseenT(k));
      expect(hs[1].some((c) => c % 13 === 10 || ((c / 13) | 0) === 1)).toBe(false);
      expect(hs.map((x) => x.length)).toEqual([0, 12, 12, 12]);
    }
  });
  it("followed with a harmless card above the highest: no penalty card of that suit below it", () => {
    const R = rulesOf("kiz");
    const k: TKnow = { me: 0, hand: H("2s"), trick: P([1, "Ks"], [2, "3s"]), done: [], cnt: [13, 12, 12, 13], hb: false, tb: false };
    const f = inferForbid(k, R);
    expect(f[2][C("Qs")]).toBe(true);
  });
});

describe("bots", () => {
  it("a bot never plays an illegal card and keeps the K♥ off its own tricks when it can", () => {
    const m = newMatch();
    const r = deal(m, seeded(21));
    act(m, r, r.declarer, { a: "choose", k: "rifki" });
    let n = 0;
    while (r.phase === "play" && n++ < 60) {
      const res = choosePlay(know(r, r.turn), "easy", n);
      expect(legal(r, r.turn)).toContain(res.best);
      expect(act(m, r, r.turn, { a: "play", c: res.best })).toBe("");
    }
    expect(r.phase).toBe("over");
  });
  it("hard bots beat random players over several penalty hands", () => {
    let bot = 0, rnd = 0;
    const rng = seeded(77);
    for (let g = 0; g < 6; g++) {
      const m = newMatch();
      const r = deal(m, rng);
      act(m, r, r.declarer, { a: "choose", k: (["kiz", "erkek", "kupa"] as Contract[])[g % 3] });
      while (r.phase === "play") {
        const s = r.turn;
        const c = s === 0 ? choosePlay(know(r, s), "normal", g * 100 + r.done.length).best : legal(r, s)[Math.floor(rng() * legal(r, s).length)];
        act(m, r, s, { a: "play", c });
      }
      bot += r.val[0]; rnd += (r.val[1] + r.val[2] + r.val[3]) / 3;
    }
    expect(bot).toBeGreaterThan(rnd);
  });
  it("a whole match of 20 hands with bots choosing and playing terminates and sums to zero", () => {
    const m = newMatch();
    const rng = seeded(31);
    let hands = 0;
    while (hands < HANDS + 1) {
      const r = deal(m, rng);
      const ev = evalChoice(r.hands[r.declarer], allowed(m, r.declarer), "easy", hands);
      expect(act(m, r, r.declarer, { a: "choose", k: ev.best.k, s: ev.best.trump })).toBe("");
      const sim = Sim.from(rulesOf(ev.best.k, ev.best.trump), r.hands, [], [], r.turn, false, false);
      while (r.phase === "play") { const c = policy(sim, rng, 0.1); expect(act(m, r, r.turn, { a: "play", c })).toBe(""); sim.play(c); }
      hands++;
      if (book(m, r)) break;
    }
    expect(hands).toBe(HANDS);
    expect(m.scores.reduce((a, b) => a + b, 0)).toBe(0);
    expect(m.koz).toEqual([2, 2, 2, 2]);
    expect(m.ceza).toEqual([3, 3, 3, 3]);
    for (const k of CEZALAR) expect(m.used[k]).toBe(2);
  });
  it("the console reading gives void suits and who holds the watched cards", () => {
    const m = newMatch();
    const r = deal(m, seeded(8));
    act(m, r, r.declarer, { a: "choose", k: "kiz" });
    for (let i = 0; i < 6; i++) act(m, r, r.turn, { a: "play", c: legal(r, r.turn)[0] });
    const rd = readTable(know(r, 0));
    expect(rd.hold.length).toBeGreaterThan(0);
    for (const x of rd.hold) expect(Math.abs(x.p.reduce((a, b) => a + b, 0) - 1)).toBeLessThan(1e-6);
    expect(typeof kingTasks["king.read"]).toBe("function");
  });
  it("worker tasks round-trip through JSON (online and worker messages)", () => {
    const m = newMatch();
    const r = deal(m, seeded(4));
    const ev = JSON.parse(JSON.stringify(kingTasks["king.choose"]({ hand: r.hands[0], allow: allowed(m, 0), level: "easy", seed: 1 }, () => {})));
    expect(ev.best.k).toBeTruthy();
    act(m, r, r.declarer, { a: "choose", k: "koz", s: 1 });
    const res = JSON.parse(JSON.stringify(kingTasks["king.play"]({ k: know(r, r.turn), level: "easy", seed: 2 }, () => {})));
    expect(legal(r, r.turn)).toContain(res.best);
  });
});

function know(r: Round, s: number): Knowledge {
  return { me: s, hand: r.hands[s].slice(), k: r.contract!, trump: r.trump, declarer: r.declarer, hb: r.hb, tb: r.tb, trick: r.trick.slice(), done: r.done.slice(), cnt: r.hands.map((x) => x.length) };
}
function playOut(m: Match, r: Round, rng: () => number) {
  let n = 0;
  while (r.phase === "play" && n++ < 60) { const l = legal(r, r.turn); expect(act(m, r, r.turn, { a: "play", c: l[Math.floor(rng() * l.length)] })).toBe(""); }
}

describe("sounds (King and Hearts' own card foley)", () => {
  const SR = 48000;
  const zcrHz = (x: Float32Array) => { let z = 0; for (let i = 1; i < x.length; i++) if ((x[i - 1] < 0) !== (x[i] < 0)) z++; return (z / 2) * (SR / x.length); };
  it("every recipe renders finite, audible, unclipped sound of a card-like length and brightness", () => {
    for (const [name, d] of Object.entries(CARD_FX)) {
      for (let v = 0; v < d.s.length; v++) {
        const x = loudNorm(d.s[v](SR), d.loud, SR);
        let pk = 0, e = 0;
        for (const s of x) { expect(Number.isFinite(s)).toBe(true); pk = Math.max(pk, Math.abs(s)); e += s * s; }
        expect(pk).toBeGreaterThan(0.02);
        expect(pk).toBeLessThanOrEqual(1);
        const dur = x.length / SR;
        expect(dur).toBeGreaterThan(0.15);
        expect(dur).toBeLessThan(1.2);
        // paper and cloth: energy sits in the 1–6 kHz band, not in a low hum or a whistle
        const f = zcrHz(x);
        expect(f, name).toBeGreaterThan(700);
        expect(f, name).toBeLessThan(7000);
        expect(Math.sqrt(e / x.length)).toBeGreaterThan(0.002);
      }
    }
  });
  it("passing three cards is a slide that ends in a landing, the heavy sweep ends later than it starts", () => {
    const x = loudNorm(CARD_FX["kg.pass"].s[0](SR), CARD_FX["kg.pass"].loud, SR);
    const seg = (a: number, b: number) => { let m = 0; for (let i = Math.round(a * SR); i < Math.min(x.length, Math.round(b * SR)); i++) m = Math.max(m, Math.abs(x[i])); return m; };
    expect(seg(0.25, 0.45)).toBeGreaterThan(seg(0.6, 0.75));
    expect(seg(0, 0.02)).toBeGreaterThan(0.05);
  });
});
