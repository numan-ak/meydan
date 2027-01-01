import { describe, expect, it } from "vitest";
import {
  act, book, card, deal, handScore, legal, minBid, newMatch, rankOf, sortHand, suitOf, why, winnerIdx, type Card, type Play, type Round,
} from "../src/games/batak/engine";
import { Sim, bidFor, choosePlay, evalBid, inferCaps, readTable, sampleDeals, sampleHands, unseen, type Knowledge } from "../src/games/batak/ai";
import { seeded } from "../src/games/bomber/kit/rng";

// suits: 0 ♠, 1 ♥, 2 ♦, 3 ♣; ranks: 2..A → 0..12
const R: Record<string, number> = { "2": 0, "3": 1, "4": 2, "5": 3, "6": 4, "7": 5, "8": 6, "9": 7, T: 8, J: 9, Q: 10, K: 11, A: 12 };
const S: Record<string, number> = { s: 0, h: 1, d: 2, c: 3 };
/** "As" = ace of spades, "Th" = ten of hearts */
const C = (x: string): Card => card(S[x[1]], R[x[0]]);
const H = (xs: string): Card[] => xs.split(" ").filter(Boolean).map(C);
const P = (...xs: [number, string][]): Play[] => xs.map(([s, c]) => ({ s, c: C(c) }));
const same = (a: Card[], b: Card[]) => expect(a.slice().sort((x, y) => x - y)).toEqual(b.slice().sort((x, y) => x - y));
const SP = 0, HE = 1, CL = 3;

describe("deal", () => {
  it("52 different cards, 13 each, bidding starts at the dealer's right", () => {
    for (let d = 0; d < 4; d++) {
      const r = deal(d, Math.random);
      expect(r.hands.map((h) => h.length)).toEqual([13, 13, 13, 13]);
      expect(new Set(r.hands.flat()).size).toBe(52);
      expect(r.turn).toBe((d + 1) % 4);
      expect(r.phase).toBe("bid");
    }
  });
  it("sorts a hand by alternating colour suits, trump first, high to low", () => {
    expect(sortHand(H("2s As Kh 3c 9d"))).toEqual(H("As 2s Kh 3c 9d"));
    expect(sortHand(H("2s As Kh 3c 9d"), CL)).toEqual(H("3c As 2s Kh 9d"));
  });
});

describe("trick winner", () => {
  it("highest of the led suit wins without trumps; discards never win", () => {
    expect(winnerIdx(P([0, "5h"], [1, "Kh"], [2, "As"], [3, "Qh"]), CL)).toBe(1);
  });
  it("any trump beats the led suit; the highest trump wins", () => {
    expect(winnerIdx(P([0, "Ah"], [1, "2c"], [2, "Kh"], [3, "5c"]), CL)).toBe(3);
  });
});

describe("legal moves", () => {
  it("must follow suit", () => {
    same(legal(H("2h 9s Kd"), P([0, "Th"]), SP, true), H("2h"));
  });
  it("must beat the highest card of the led suit when possible (yükseltme)", () => {
    // led 10♥, Q♥ on it: holding 3♥ K♥ A♥ → only K♥ or A♥
    same(legal(H("3h Kh Ah 4s"), P([0, "Th"], [1, "Qh"]), SP, true), H("Kh Ah"));
    expect(why(H("3h Kh Ah 4s"), P([0, "Th"], [1, "Qh"]), SP, true, C("3h"))).toBe("beat");
    expect(why(H("3h Kh Ah 4s"), P([0, "Th"], [1, "Qh"]), SP, true, C("4s"))).toBe("follow");
  });
  it("when you cannot beat, any card of the suit will do", () => {
    same(legal(H("3h 7h 4s"), P([0, "Th"], [1, "Qh"]), SP, true), H("3h 7h"));
  });
  it("once the trick is trumped, followers of the led suit may play any card of it", () => {
    same(legal(H("3h Ah 4s"), P([0, "Th"], [1, "2s"]), SP, true), H("3h Ah"));
  });
  it("void in the led suit: must trump", () => {
    same(legal(H("3s Qs 4d Kc"), P([0, "Th"]), SP, false), H("3s Qs"));
    expect(why(H("3s Qs 4d Kc"), P([0, "Th"]), SP, false, C("4d"))).toBe("trump");
  });
  it("void and a trump already in: must overtrump if possible, else any trump", () => {
    same(legal(H("3s Qs 4d"), P([0, "Th"], [1, "9s"]), SP, true), H("Qs"));
    expect(why(H("3s Qs 4d"), P([0, "Th"], [1, "9s"]), SP, true, C("3s"))).toBe("overtrump");
    same(legal(H("3s 5s 4d"), P([0, "Th"], [1, "9s"]), SP, true), H("3s 5s"));
  });
  it("void in the led suit and no trumps: anything", () => {
    same(legal(H("4d Kc"), P([0, "Th"], [1, "9s"]), SP, true), H("4d Kc"));
  });
  it("trump led: must follow with a higher trump if possible", () => {
    same(legal(H("3s Ks 4d"), P([0, "Ts"]), SP, true), H("Ks"));
    same(legal(H("3s 4d"), P([0, "Ts"]), SP, true), H("3s"));
  });
  it("trump cannot be led until broken, unless only trumps are left", () => {
    same(legal(H("3s Ks 4d 9h"), [], SP, false), H("4d 9h"));
    expect(why(H("3s Ks 4d 9h"), [], SP, false, C("Ks"))).toBe("broken");
    same(legal(H("3s Ks"), [], SP, false), H("3s Ks"));
    same(legal(H("3s Ks 4d"), [], SP, true), H("3s Ks 4d"));
  });
  it("the fast simulator agrees with the rules on random positions", () => {
    const rng = seeded(11);
    const buf = new Int8Array(13);
    for (let g = 0; g < 300; g++) {
      const r = deal(g % 4, rng);
      forceAuction(r, (g % 4 + 1) % 4, 6, g % 4);
      const sim = Sim.from(r.hands, r.trump, r.broken, r.trick, r.turn, r.tricks, r.bidder, r.high);
      while (r.phase === "play") {
        const want = legal(r.hands[r.turn], r.trick, r.trump, r.broken);
        expect(sim.turn).toBe(r.turn);
        same(Array.from(buf.subarray(0, sim.legal(buf))), want);
        const c = want[Math.floor(rng() * want.length)];
        expect(act(r, r.turn, { a: "play", c })).toBe("");
        sim.play(c);
      }
      expect(Array.from(sim.tricks)).toEqual(r.tricks);
    }
  });
});

/** Seat `who` wins the auction at `bid` (everyone else passes) and names `trump`. */
function forceAuction(r: Round, who: number, bid: number, trump: number) {
  while (r.phase === "bid") {
    const s = r.turn;
    expect(act(r, s, { a: "bid", b: s === who && r.high < bid ? bid : 0 })).toBe("");
  }
  expect(r.bidder).toBe(who);
  expect(act(r, who, { a: "trump", s: trump })).toBe("");
}

describe("auction", () => {
  it("bids must rise from 5; a pass is final; three passes end it", () => {
    const r = deal(3, Math.random); // seat 0 speaks first
    expect(minBid(r)).toBe(5);
    expect(act(r, 1, { a: "bid", b: 5 })).toBe("turn");
    expect(act(r, 0, { a: "bid", b: 4 })).toBe("bid");
    expect(act(r, 0, { a: "bid", b: 5 })).toBe("");
    expect(act(r, 1, { a: "bid", b: 5 })).toBe("bid");
    expect(act(r, 1, { a: "bid", b: 7 })).toBe("");
    expect(act(r, 2, { a: "bid", b: 0 })).toBe("");
    expect(act(r, 3, { a: "bid", b: 0 })).toBe("");
    expect(r.turn).toBe(0);
    expect(act(r, 0, { a: "bid", b: 8 })).toBe("");
    expect(r.turn).toBe(1); // 2 and 3 are skipped
    expect(act(r, 1, { a: "bid", b: 0 })).toBe("");
    expect(r.phase).toBe("trump");
    expect(r.bidder).toBe(0);
    expect(r.high).toBe(8);
    expect(act(r, 0, { a: "trump", s: HE })).toBe("");
    expect(r.phase).toBe("play");
    expect(r.turn).toBe(0); // the bidder leads
  });
  it("all four pass: the first to speak plays a forced 4", () => {
    const r = deal(1, Math.random);
    for (const s of [2, 3, 0, 1]) expect(act(r, s, { a: "bid", b: 0 })).toBe("");
    expect(r.phase).toBe("trump");
    expect(r.bidder).toBe(2);
    expect(r.high).toBe(4);
    expect(r.forced).toBe(true);
  });
  it("a bid of 13 ends the auction at once", () => {
    const r = deal(0, Math.random);
    expect(act(r, 1, { a: "bid", b: 13 })).toBe("");
    expect(r.phase).toBe("trump");
    expect(r.bidder).toBe(1);
  });
});

describe("play and trump breaking", () => {
  it("a trump played on a side suit breaks trump; the winner leads next", () => {
    const r = deal(3, Math.random);
    r.hands = [H("Ah 2h 3s"), H("Kd 4s 5d"), H("3h 9h 7c"), H("6s 4h 8c")];
    r.phase = "play"; r.bidder = 0; r.high = 5; r.trump = SP; r.turn = 0;
    expect(act(r, 0, { a: "play", c: C("3s") })).toBe("broken");
    expect(act(r, 0, { a: "play", c: C("2h") })).toBe("");
    expect(act(r, 1, { a: "play", c: C("5d") })).toBe("trump");
    expect(act(r, 1, { a: "play", c: C("4s") })).toBe("");
    expect(r.broken).toBe(true);
    expect(act(r, 2, { a: "play", c: C("3h") })).toBe(""); // cannot beat a trumped trick: any heart
    expect(act(r, 3, { a: "play", c: C("4h") })).toBe("");
    expect(r.tricks).toEqual([0, 1, 0, 0]);
    expect(r.turn).toBe(1);
    expect(act(r, 1, { a: "play", c: C("Kd") })).toBe("");
  });
  it("13 tricks end the hand", () => {
    const rng = seeded(3);
    const r = deal(0, rng);
    forceAuction(r, 1, 5, HE);
    while (r.phase === "play") { const l = legal(r.hands[r.turn], r.trick, r.trump, r.broken); act(r, r.turn, { a: "play", c: l[0] }); }
    expect(r.done.length).toBe(13);
    expect(r.tricks.reduce((a, b) => a + b, 0)).toBe(13);
  });
});

describe("scoring", () => {
  it("the bidder making the contract scores the tricks taken", () => {
    expect(handScore([8, 2, 2, 1], 0, 7)).toEqual([8, 2, 2, 1]);
  });
  it("the bidder failing scores minus the bid", () => {
    expect(handScore([6, 3, 2, 2], 0, 7)).toEqual([-7, 3, 2, 2]);
  });
  it("a defender with no trick goes batak: minus the bid", () => {
    expect(handScore([7, 6, 0, 0], 0, 7)).toEqual([7, 6, -7, -7]);
  });
  it("a match books hands and ends after N", () => {
    const m = newMatch(2, 0);
    const r = deal(0, Math.random);
    r.bidder = 1; r.high = 6; r.tricks = [3, 6, 4, 0];
    expect(book(m, r)).toBe(false);
    expect(m.scores).toEqual([3, 6, 4, -6]);
    expect(m.dealer).toBe(1);
    r.tricks = [3, 5, 4, 1];
    expect(book(m, r)).toBe(true);
    expect(m.scores).toEqual([6, 0, 8, -5]);
  });
});

function know(r: Round, me: number): Knowledge {
  return { me, hand: r.hands[me].slice(), trump: r.trump, broken: r.broken, trick: r.trick.slice(), done: r.done.slice(), bidder: r.bidder, high: r.high, bidLog: r.bidLog.slice(), cnt: r.hands.map((h) => h.length), dealer: r.dealer };
}

describe("inference", () => {
  it("not following means void; discarding instead of trumping means no trumps", () => {
    const r = deal(3, Math.random);
    r.hands = [H("Ah 2h 3s 5c"), H("Kd 4s 5d 6d"), H("3h 9h 7c 8c"), H("6s 4h 8d 9d")];
    r.phase = "play"; r.bidder = 0; r.high = 5; r.trump = SP; r.turn = 0;
    act(r, 0, { a: "play", c: C("2h") });
    act(r, 1, { a: "play", c: C("4s") }); // void in hearts
    act(r, 2, { a: "play", c: C("3h") });
    act(r, 3, { a: "play", c: C("4h") });
    let caps = inferCaps(know(r, 0));
    expect(caps[1][HE]).toBe(-1);
    expect(caps[1][SP]).toBe(12);
    // player 1 leads diamonds, player 2 discards a club: void in diamonds AND in trumps
    act(r, 1, { a: "play", c: C("5d") });
    act(r, 2, { a: "play", c: C("7c") });
    caps = inferCaps(know(r, 0));
    expect(caps[2][2]).toBe(-1);
    expect(caps[2][SP]).toBe(-1);
  });
  it("following low when forced to beat caps the suit", () => {
    const r = deal(3, Math.random);
    r.hands = [H("Qh 2s"), H("5h 3s"), H("Kh 4s"), H("6h 5s")];
    r.phase = "play"; r.bidder = 0; r.high = 5; r.trump = SP; r.turn = 0;
    act(r, 0, { a: "play", c: C("Qh") });
    act(r, 1, { a: "play", c: C("5h") }); // 1 had nothing above the queen
    const caps = inferCaps(know(r, 0));
    expect(caps[1][HE]).toBe(R.Q);
  });
  it("sampled deals respect hand sizes and caps", () => {
    const rng = seeded(5);
    for (let g = 0; g < 40; g++) {
      const r = deal(g % 4, rng);
      forceAuction(r, g % 4, 5, g % 4);
      const stop = 3 + Math.floor(rng() * 30);
      for (let i = 0; i < stop && r.phase === "play"; i++) { const l = legal(r.hands[r.turn], r.trick, r.trump, r.broken); act(r, r.turn, { a: "play", c: l[Math.floor(rng() * l.length)] }); }
      if (r.phase !== "play") continue;
      const k = know(r, 0);
      const caps = inferCaps(k);
      // the true deal never contradicts the caps
      for (let q = 1; q < 4; q++) for (const c of r.hands[q]) expect(rankOf(c) <= caps[q][suitOf(c)]).toBe(true);
      for (let t = 0; t < 10; t++) {
        const hs = sampleHands(k, caps, rng);
        for (let q = 1; q < 4; q++) {
          expect(hs[q].length).toBe(r.hands[q].length);
          for (const c of hs[q]) expect(rankOf(c) <= caps[q][suitOf(c)]).toBe(true);
        }
        same(hs.flat(), unseen(k));
      }
    }
  });
  it("bids weigh the deals: a 7-bidder's sampled hands are stronger than a passer's", () => {
    const r = deal(3, seeded(9));
    r.bidLog = [{ s: 0, b: 0 }, { s: 1, b: 7 }, { s: 2, b: 0 }, { s: 3, b: 0 }];
    r.bids = [0, 7, 0, 0]; r.bidder = 1; r.high = 7; r.phase = "trump"; r.turn = 1;
    const k = know(r, 0);
    const deals = sampleDeals(k, 200, seeded(2));
    const aces = (q: number) => deals.reduce((a, hs) => a + hs[q].filter((c) => rankOf(c) >= 11).length, 0) / deals.length;
    expect(aces(1) > aces(2) + 0.5).toBe(true);
    const rd = readTable(k, 120);
    expect(rd.est[1] > rd.est[2]).toBe(true);
  });
});

describe("bidding and search", () => {
  it("a monster hand bids high and names its long suit", () => {
    const hand = H("As Ks Qs Js Ts 9s 8s Ah Kh Ad Kd Ac Kc");
    const ev = evalBid(hand, "normal", 1);
    expect(ev.best).toBe(SP);
    expect(ev.exp[SP] > 11).toBe(true);
    expect(ev.max >= 11).toBe(true);
    expect(bidFor(ev, 5)).toBe(5);
  });
  it("a weak hand passes", () => {
    const ev = evalBid(H("2s 3s 4s 2h 3h 5h 2d 3d 6d 2c 3c 4c 7c"), "normal", 1);
    expect(ev.max).toBe(0);
    expect(bidFor(ev, 5)).toBe(0);
  });
  it("about half of random hands open the bidding somewhere at the table", () => {
    const rng = seeded(4);
    let opened = 0;
    for (let g = 0; g < 30; g++) {
      const r = deal(0, rng);
      if (r.hands.some((h) => evalBid(h, "normal", g).max >= 5)) opened++;
    }
    expect(opened >= 8 && opened <= 30).toBe(true);
  });
  it("search plays a legal card and takes a sure last trick", () => {
    const r = deal(3, Math.random);
    r.hands = [H("As"), H("2h"), H("3h"), H("4h")];
    r.dealt = r.hands.map((x) => x.slice());
    r.phase = "play"; r.bidder = 0; r.high = 5; r.trump = SP; r.turn = 1; r.broken = true; r.tricks = [5, 3, 2, 2];
    r.done = Array.from({ length: 12 }, () => ({ lead: 0, plays: [], win: 0 }));
    r.done.forEach((d, i) => (d.win = i < 5 ? 0 : i < 8 ? 1 : i < 10 ? 2 : 3));
    act(r, 1, { a: "play", c: C("2h") });
    act(r, 2, { a: "play", c: C("3h") });
    act(r, 3, { a: "play", c: C("4h") });
    const res = choosePlay(know(r, 0), "easy", 1);
    expect(res.best).toBe(C("As"));
    expect(res.moves[0].win).toBe(1);
  });
  it("search wins cheaply with the jack and keeps the ace", () => {
    // last to play on 5♥ 9♥ 10♥ holding J♥ A♥ 2♦: J♥ wins now and A♥ later; A♥ now lets K♥ beat the jack
    const r = deal(3, Math.random);
    r.hands = [H("Jh Ah 2d"), H("Kh 3d 5h"), H("Qh 4d 9h"), H("8h 5d Th")];
    r.phase = "play"; r.bidder = 0; r.high = 5; r.trump = SP; r.turn = 1; r.broken = true; r.tricks = [3, 3, 2, 2];
    r.done = Array.from({ length: 10 }, (_, i) => ({ lead: 0, plays: [], win: i < 3 ? 0 : i < 6 ? 1 : i < 8 ? 2 : 3 }));
    act(r, 1, { a: "play", c: C("5h") });
    act(r, 2, { a: "play", c: C("9h") });
    act(r, 3, { a: "play", c: C("Th") });
    // the bot cannot know the others' hands; give it the cards it would see
    const res = choosePlay(know(r, 0), "normal", 3);
    expect(res.best).toBe(C("Jh"));
  });
  it("search always returns a legal card in random mid-game positions", () => {
    const rng = seeded(8);
    for (let g = 0; g < 12; g++) {
      const r = deal(g % 4, rng);
      forceAuction(r, g % 4, 5, (g + 1) % 4);
      const stop = Math.floor(rng() * 40);
      for (let i = 0; i < stop && r.phase === "play"; i++) { const l = legal(r.hands[r.turn], r.trick, r.trump, r.broken); act(r, r.turn, { a: "play", c: l[Math.floor(rng() * l.length)] }); }
      if (r.phase !== "play") continue;
      const res = choosePlay(know(r, r.turn), "easy", g);
      expect(legal(r.hands[r.turn], r.trick, r.trump, r.broken).includes(res.best)).toBe(true);
    }
  });
});
