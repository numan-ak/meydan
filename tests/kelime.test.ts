import { describe, expect, it } from "vitest";
import {
  ALPHA, Solver, WIN, answers, chars, code, dailyWord, dayNumber, decode, dict, hardBreak, isWord, keyStates, lower, mark, seededWord, shareGrid, upper,
} from "../src/games/kelime/engine";
import * as EN from "../src/games/kelime/words-en";
import * as TR from "../src/games/kelime/words-tr";

describe("kelime word lists", () => {
  for (const [wl, src] of [["tr", TR], ["en", EN]] as const) {
    it(`${wl}: every word has exactly five letters from the alphabet`, () => {
      const all = src.ANSWERS.split(" ").concat(src.EXTRA.split(" "));
      const bad = all.filter((w) => chars(w).length !== 5 || chars(w).some((c) => !ALPHA[wl].includes(c)) || w !== w.normalize("NFC"));
      expect(bad.join(" ")).toBe("");
    });
    it(`${wl}: no duplicates, answers are a subset of the allowed guesses`, () => {
      const a = src.ANSWERS.split(" "), x = src.EXTRA.split(" ");
      expect(new Set(a).size).toBe(a.length);
      expect(new Set(x).size).toBe(x.length);
      expect(a.filter((w) => x.includes(w)).length).toBe(0); // the allowed list is answers + extra, without repeats
      expect(a.every((w) => isWord(w, wl))).toBe(true);
      expect(dict(wl).words.length).toBe(a.length + x.length);
    });
    it(`${wl}: a useful size`, () => {
      expect(answers(wl).length).toBeGreaterThan(800);
      expect(dict(wl).words.length).toBeGreaterThan(answers(wl).length + 300);
    });
  }
  it("Turkish letters are all there and English has none of them", () => {
    const tr = TR.ANSWERS + TR.EXTRA;
    for (const c of "çğıöşü") expect(tr.includes(c)).toBe(true);
    expect(/[^a-z ]/.test(EN.ANSWERS + EN.EXTRA)).toBe(false);
    expect(/[qwx]/.test(tr)).toBe(false);
  });
  it("Turkish casing: i ↔ İ and ı ↔ I", () => {
    expect(upper("çiçek", "tr")).toBe("ÇİÇEK");
    expect(upper("ırmak", "tr")).toBe("IRMAK");
    expect(lower("I", "tr")).toBe("ı");
    expect(lower("İ", "tr")).toBe("i");
    expect(upper("light", "en")).toBe("LIGHT");
  });
});

describe("kelime rules", () => {
  it("marks greens, yellows and greys", () => {
    expect(mark("crane", "crane")).toEqual([2, 2, 2, 2, 2]);
    expect(mark("crane", "react")).toEqual([1, 1, 2, 0, 1]);
    expect(mark("kalem", "melek")).toEqual([1, 0, 2, 2, 1]);
  });
  it("handles repeated letters like the classic game", () => {
    // two Es in the answer: the green one takes one, the first other E gets yellow, the third is grey
    expect(mark("eerie", "these")).toEqual([1, 0, 0, 0, 2]);
    expect(mark("geese", "these")).toEqual([0, 0, 2, 2, 2]);
    expect(mark("llama", "plant")).toEqual([0, 2, 2, 0, 0]); // one L in the answer: the green L takes it
    expect(mark("lolly", "plant")).toEqual([1, 0, 0, 0, 0]); // one L, not in place: only the first L is yellow
    expect(mark("ababa", "baaab")).toEqual([1, 1, 2, 1, 1]);
    expect(mark("aaaxx", "xyzwa")).toEqual([1, 0, 0, 1, 0]);
    expect(mark("dolma", "dolap")).toEqual([2, 2, 2, 0, 1]);
  });
  it("Turkish dotted and dotless i are different letters", () => {
    expect(mark("kılık", "kilit")).toEqual([2, 0, 2, 0, 0]);
  });
  it("codes and decodes patterns", () => {
    for (let c = 0; c < 243; c++) expect(code(decode(c))).toBe(c);
    expect(code([2, 2, 2, 2, 2])).toBe(WIN);
  });
  it("hard mode: greens must stay, yellows must be used", () => {
    const rows = [{ w: "crane", m: mark("crane", "react") }];
    expect(hardBreak("react", rows)).toBe(null);
    expect(hardBreak("trace", rows)).toBe(null);
    expect(hardBreak("blink", rows)?.kind).toBe("green");
    const r2 = [{ w: "slate", m: mark("slate", "steal") }];
    expect(hardBreak("stoop", r2)?.kind).toBe("yellow");
    // a repeated hint must be used twice
    const r3 = [{ w: "geese", m: mark("geese", "eerie") }];
    expect(mark("geese", "eerie")).toEqual([0, 2, 1, 0, 2]);
    expect(hardBreak("eerie", r3)).toBe(null);
    expect(hardBreak("verse", r3)?.kind).toBe("yellow");
  });
  it("keyboard keeps the best state per letter", () => {
    const ks = keyStates([{ w: "llama", m: mark("llama", "plant") }, { w: "plant", m: mark("plant", "plant") }]);
    expect(ks.get("l")).toBe(2);
    expect(ks.get("m")).toBe(0);
  });
  it("daily word is fixed per date and changes day to day", () => {
    const d = dayNumber(new Date(2026, 11, 31));
    expect(d).toBe(365);
    expect(dayNumber(new Date(2026, 0, 1))).toBe(1);
    expect(dailyWord("tr", d)).toBe(dailyWord("tr", d));
    const seen = new Set(Array.from({ length: 200 }, (_, i) => dailyWord("en", i + 1)));
    expect(seen.size).toBe(200); // a shuffle of the list: no repeats in the first 200 days
    expect(answers("tr").includes(dailyWord("tr", d))).toBe(true);
  });
  it("race word comes from the seed", () => {
    expect(seededWord("en", 123456)).toBe(seededWord("en", 123456));
    expect(new Set([1, 2, 3, 4, 5, 6, 7, 8].map((s) => seededWord("tr", s * 7919))).size).toBeGreaterThan(5);
  });
  it("share grid has squares only, no letters", () => {
    const rows = [mark("crane", "react"), mark("react", "react")];
    const t = shareGrid(rows, true, "Meydan Kelime #1 EN", false);
    expect(t.startsWith("Meydan Kelime #1 EN 2/6")).toBe(true);
    expect(t.includes("🟩🟩🟩🟩🟩")).toBe(true);
    expect(/react|crane/i.test(t.split("\n").slice(1).join(""))).toBe(false);
    expect(shareGrid([rows[0]], false, "X", true).includes("X/6*")).toBe(true);
  });
});

describe("kelime solver", () => {
  const s = new Solver("en");
  it("fast pattern matches the reference marking", () => {
    const w = dict("en").words;
    for (let k = 0; k < 3000; k++) {
      const g = (k * 7919) % w.length, a = (k * 104729) % dict("en").nAns;
      expect(s.pat(g, a)).toBe(code(mark(w[g], w[a])));
    }
    const t = new Solver("tr"), tw = dict("tr").words;
    for (let k = 0; k < 3000; k++) {
      const g = (k * 31) % tw.length, a = (k * 17) % dict("tr").nAns;
      expect(t.pat(g, a)).toBe(code(mark(tw[g], tw[a])));
    }
  });
  it("entropy is between 0 and log2(remaining) and the opener is strong", () => {
    const top = s.rank(s.uni, 5);
    expect(top.length).toBe(5);
    expect(top[0].bits).toBeGreaterThan(5.3);
    expect(top[0].bits).toBeLessThanOrEqual(Math.log2(243));
    for (let i = 1; i < top.length; i++) expect(top[i].bits).toBeLessThanOrEqual(top[i - 1].bits + 0.25);
  });
  it("remaining answers always contain the answer", () => {
    for (const a of ["crane", "piano", "hello", "juice"]) {
      const rows = ["slate", "round", "piety"].map((w) => ({ w, c: code(mark(w, a)) }));
      expect(s.remaining(rows).map((i) => dict("en").words[i])).toContain(a);
    }
  });
  it("solves sampled words within six guesses in both languages", () => {
    for (const wl of ["tr", "en"] as const) {
      const sv = wl === "en" ? s : new Solver("tr");
      const A = answers(wl);
      let worst = 0, total = 0, n = 0;
      for (let i = 0; i < A.length; i += 7) {
        const st = sv.solve(A[i]);
        expect(st[st.length - 1].c).toBe(WIN);
        worst = Math.max(worst, st.length); total += st.length; n++;
      }
      expect(worst).toBeLessThanOrEqual(6);
      expect(total / n).toBeLessThan(3.6);
    }
  });
  it("can solve a secret outside the answer list over every allowed word", () => {
    const all = new Solver("en", "all");
    const extra = dict("en").words[dict("en").nAns + 5];
    const st = all.solve(extra);
    expect(st[st.length - 1].w).toBe(extra);
  });
  it("reviews the player's guesses", () => {
    const rows = ["crane", "south"].map((w) => ({ w, c: code(mark(w, "mouth")) }));
    const r = s.review(rows);
    expect(r.length).toBe(2);
    expect(r[0].before).toBe(dict("en").nAns);
    expect(r[1].before).toBe(r[0].after);
    expect(r[0].best.bits).toBeGreaterThanOrEqual(r[0].bits - 1e-9);
    expect(Math.abs(r[0].got - Math.log2(r[0].before / r[0].after))).toBeLessThan(1e-9);
  });
  it("hard mode only guesses words that fit every hint", () => {
    const st = s.solve("watch", true);
    const rows: { w: string; m: number[] }[] = [];
    for (const x of st) {
      expect(hardBreak(x.w, rows)).toBe(null);
      rows.push({ w: x.w, m: decode(x.c) });
    }
  });
});

describe("kelime records", () => {
  it("keeps daily streaks, history and practice apart", async () => {
    // the view modules read the language from storage and the page when they load
    const g = globalThis as any;
    if (!g.localStorage) { const m = new Map<string, string>(); g.localStorage = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, String(v)), removeItem: (k: string) => void m.delete(k) }; }
    g.document ??= { documentElement: {} };
    const mem = new Map<string, string>();
    (globalThis as any).localStorage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, String(v)), removeItem: (k: string) => void mem.delete(k) };
    const { recordGame, readStats, liveStreak } = await import("../src/games/kelime/sheet");
    recordGame("daily", "en", 10, true, 3);
    recordGame("daily", "en", 11, true, 4);
    let st = readStats("daily", "en");
    expect([st.p, st.w, st.s, st.ms]).toEqual([2, 2, 2, 2]);
    expect(liveStreak(st, 12)).toBe(2); // still alive the day after
    expect(liveStreak(st, 13)).toBe(0); // a day missed
    recordGame("daily", "en", 13, true, 2);
    st = readStats("daily", "en");
    expect(st.s).toBe(1);
    expect(st.ms).toBe(2);
    recordGame("daily", "en", 14, false, 6);
    st = readStats("daily", "en");
    expect(st.s).toBe(0);
    expect(st.h).toEqual({ 10: 3, 11: 4, 13: 2, 14: 7 });
    expect(st.dist).toEqual([0, 1, 1, 1, 0, 0]);
    recordGame("free", "en", 14, true, 5);
    expect(readStats("free", "en").w).toBe(1);
    expect(readStats("daily", "en").p).toBe(4);
    expect(readStats("daily", "tr").p).toBe(0);
  });
});
