import { describe, expect, it } from "vitest";
import { START, fromFen, legal, make, outcome, perft, san, sqName, toFen } from "../src/games/chess/engine";

// Reference node counts from the Chess Programming Wiki "Perft Results" page.
describe("chess move generation (perft)", () => {
  it("start position", () => {
    const p = fromFen(START);
    expect(perft(p, 1)).toBe(20);
    expect(perft(p, 2)).toBe(400);
    expect(perft(p, 3)).toBe(8902);
    expect(perft(p, 4)).toBe(197281);
  });
  it("kiwipete: castling, en passant, promotions, pins", () => {
    const p = fromFen("r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1");
    expect(perft(p, 1)).toBe(48);
    expect(perft(p, 2)).toBe(2039);
    expect(perft(p, 3)).toBe(97862);
  });
  it("position 3: en passant discovered checks", () => {
    const p = fromFen("8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1");
    expect(perft(p, 4)).toBe(43238);
  });
  it("position 4: promotions and castling under attack", () => {
    const p = fromFen("r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1");
    expect(perft(p, 3)).toBe(9467);
  });
  it("position 5", () => {
    const p = fromFen("rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R w KQ - 1 8");
    expect(perft(p, 3)).toBe(62379);
  });
});

describe("chess rules", () => {
  it("round-trips FEN", () => {
    const f = "r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1";
    expect(toFen(fromFen(f))).toBe(f);
  });
  it("detects fool's mate and writes SAN", () => {
    const p = fromFen(START);
    const play = (s: string) => { const m = legal(p).find((m) => san(p, m) === s); expect(m, s).toBeTruthy(); make(p, m!); };
    ["f3", "e5", "g4"].forEach(play);
    const mate = legal(p).find((m) => san(p, m) === "Qh4#");
    expect(mate).toBeTruthy();
    make(p, mate!);
    expect(outcome(p)).toEqual({ over: true, winner: -1, reason: "mate" });
  });
});

import { search } from "../src/games/chess/ai";
describe("chess AI", () => {
  it("finds mate in one", () => {
    const p = fromFen("6k1/5ppp/8/8/8/8/8/R5K1 w - - 0 1");
    const r = search(p, { ms: 2000, maxDepth: 3 });
    expect(r.pv[0]).toBe("a1a8");
  });
  it("wins a hanging queen", () => {
    const p = fromFen("4k3/8/8/3q4/8/8/3R4/4K3 w - - 0 1");
    const r = search(p, { ms: 2000, maxDepth: 3 });
    expect(r.pv[0]).toBe("d2d5");
  });
});

import { hash, hashAfter } from "../src/games/chess/ai";
describe("chess AI (search details)", () => {
  it("incremental hashing matches a full recompute (castling, en passant, promotion)", () => {
    let seed = 5;
    const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    for (const f of [START, "r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1", "r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1"]) {
      for (let g = 0; g < 40; g++) {
        const p = fromFen(f);
        for (let i = 0; i < 50; i++) {
          const ms = legal(p);
          if (!ms.length) break;
          const m = ms[Math.floor(rnd() * ms.length)];
          const [lo, hi] = hash(p);
          const u = make(p, m);
          expect(hashAfter(lo, hi, m, u.castle, u.ep, p.castle)).toEqual(hash(p));
        }
      }
    }
  });
  it("avoids returning to an earlier position when it is winning", () => {
    const f = "4k3/8/8/8/8/8/3Q4/4K3 w - - 5 1";
    const first = search(fromFen(f), { ms: 600, maxDepth: 4 });
    const p = fromFen(f);
    const m = legal(p).find((x) => sqName(x.from) + sqName(x.to) === first.pv[0])!;
    make(p, m);
    const again = search(fromFen(f), { ms: 600, maxDepth: 4, hist: [toFen(p)] });
    expect(again.pv[0] === first.pv[0]).toBe(false);
    expect(again.score).toBeGreaterThan(500);
  });
  it("knows the fifty-move rule: when winning it resets the count", () => {
    // 99 half-moves played: any quiet piece move draws, so the pawn must move.
    const r = search(fromFen("4k3/8/8/8/8/8/4P3/Q3K3 w - - 99 80"), { ms: 600, maxDepth: 4 });
    expect(r.pv[0].slice(0, 2)).toBe("e2");
    expect(r.score).toBeGreaterThan(500);
  });
  it("offers every promotion piece and finds an under-promotion mate", () => {
    const p = fromFen("8/5P1k/6p1/6K1/8/8/8/8 w - - 0 1");
    const promos = legal(p).filter((m) => m.promo).map((m) => m.promo).sort();
    expect(promos).toEqual([2, 3, 4, 5]);
    const r = search(fromFen("6k1/4P3/5K2/8/8/8/8/8 w - - 0 1"), { ms: 1500, maxDepth: 6 });
    expect(r.score).toBeGreaterThan(500);
  });
  it("easy noise only picks among near-best moves", () => {
    const p = fromFen("4k3/8/8/3q4/8/8/3R4/4K3 w - - 0 1");
    for (let i = 0; i < 5; i++) expect(search(p, { ms: 400, maxDepth: 3, noise: 60 }).best && sqName(search(p, { ms: 400, maxDepth: 3, noise: 60 }).best!.to)).toBe("d5");
  });
});
