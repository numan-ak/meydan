// The 101 Okey bots. Pure: no DOM.
// A bot sees what its seat sees: its rack, the indicator, the table, every discard and who took what. It plans
// with the exact meld solver (engine101.best): the highest opening it can lay, the arrangement that leaves the
// fewest tiles, and what a tile thrown or kept does to both. It takes a discard only when it can lay it this turn,
// opens as soon as it has 101 (or pairs when the melds won't come), lays off on every meld it can, swaps real tiles
// for okeys on the table, and avoids throws that cost 101 or feed the player on its right (the probability model of
// normal Okey, with the table counted as seen).
import { danger, levelDanger, model, readRivals, type Knowledge, type Level, type Model, type Reading } from "./ai";
import { kindOf, next, numOf, type Ev, type Tile } from "./engine";
import {
  NEED, NEED_PAIRS, addTo, bestCover, bestOpening, counts1, readMeld, best, face1, isWild, leftPoints, leftTop1, pairsOf, pairs1,
  readPair, swapAt, usable, type Act1, type Ev1, type OpenKind, type R1, type TMeld,
} from "./engine101";

export type { Level };
/** Tuning knobs (exported for the tests and tuning runs). */
export const TUNE1 = { pairsAt: 6, pairsBelow: 70, potW: 0.5 };

/** What one seat knows (built from the host's hand, or from what a guest was sent). */
export interface View1 {
  me: number; rack: Tile[]; okey: number; indicator: Tile; discards: Tile[][]; table: TMeld[]; opened: OpenKind[];
  counts: number[]; pile: number; log: Ev1[]; phase: "draw" | "play" | "over"; turn: number; taken: Tile; wasOpen: boolean;
}
export function view1(r: R1, s: number): View1 {
  return {
    me: s, rack: r.racks[s].slice(), okey: r.okey, indicator: r.indicator, discards: r.discards.map((d) => d.slice()),
    table: r.table.map((m) => ({ ...m, tiles: m.tiles.slice(), faces: m.faces.slice() })), opened: r.opened.slice(),
    counts: r.racks.map((x) => x.length), pile: r.pile.length, log: r.log.slice(), phase: r.phase, turn: r.turn, taken: r.taken, wasOpen: r.wasOpen,
  };
}

/** The Okey model's view of this seat: the table counts as seen; a taken tile now on the table is no longer "held". */
export function know1(v: View1): Knowledge {
  const onTable = new Set(v.table.flatMap((m) => m.tiles));
  const log: Ev[] = [];
  for (const e of v.log) {
    if (e.t === "pile") log.push({ s: e.s, t: "pile", left: e.left });
    else if (e.t === "take") { if (!onTable.has(e.k)) log.push({ s: e.s, t: "take", k: e.k }); }
    else if (e.t === "undo") log.push({ s: e.s, t: "drop", k: e.k });
    else if (e.t === "drop") log.push({ s: e.s, t: "drop", k: e.k });
  }
  // a taken tile that was put back shows in both the discards and the log: that's fine (it's seen once, in the discards)
  return {
    me: v.me, rack: v.rack.slice(), okey: v.okey, indicator: v.indicator, discards: [...v.discards, [...onTable]],
    counts: v.counts, pile: v.pile, log, phase: v.phase === "play" ? "discard" : v.phase, turn: v.turn,
  };
}

const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);
const without = (rack: Tile[], ts: Tile[]) => { const r = rack.slice(); for (const t of ts) { const i = r.indexOf(t); if (i >= 0) r.splice(i, 1); } return r; };

/** Splits an arrangement that uses every tile so one tile stays for the finishing throw. */
function keepOne(melds: Tile[][], okey: number): { melds: Tile[][]; spare: Tile } | null {
  for (let i = 0; i < melds.length; i++) {
    const m = melds[i];
    if (m.length < 4) continue;
    // drop an end tile (a run) or any tile (a set) and check it still reads
    for (const j of [m.length - 1, 0, 1, 2, 3].filter((x) => x < m.length)) {
      const rest = m.filter((_, q) => q !== j);
      if (readMeld(rest, okey)) {
        const out = melds.slice();
        out[i] = rest;
        return { melds: out, spare: m[j] };
      }
    }
  }
  return null;
}

// ----- the plan for one seat

export interface Think1 {
  /** best opening value in the rack (runs and sets) */
  openValue: number;
  openMelds: Tile[][];
  pairs: number;
  /** tiles the best arrangement leaves over, and their points */
  left: Tile[];
  leftPts: number;
  /** what the bot would do next */
  step: Act1;
  /** a word on why */
  why: string;
}

/** A tile from the rack that can go on a table meld now (not an okey unless it's the only use for it). */
function layOff(v: View1, rack: Tile[], okeysToo: boolean): { t: Tile; m: number } | null {
  if (rack.length < 2) return null;
  // highest points first: they cost the most if left
  const order = rack.slice().sort((a, b) => leftPoints(b, v.okey) - leftPoints(a, v.okey));
  for (const t of order) {
    if (isWild(t, v.okey) && !okeysToo) continue;
    for (const m of v.table) if (addTo(m, t, v.okey)) return { t, m: m.id };
  }
  return null;
}

/** Should this seat take the left discard? Only if it can lay it this turn. */
export function wantTake(v: View1, level: Level, rng: () => number = Math.random): { take: boolean; why: string } {
  const d = v.discards[(v.me + 3) % 4];
  const t = d.length ? d[d.length - 1] : -1;
  if (t < 0) return { take: false, why: "none" };
  const rack = [...v.rack, t];
  const op = v.opened[v.me];
  let use = false, why = "";
  if (op) {
    if (isWild(t, v.okey)) { use = true; why = "okey"; }
    else if (v.table.some((m) => addTo(m, t, v.okey))) { use = true; why = "layoff"; }
    else if (op === "run") {
      const a = bestCover(rack, v.okey);
      if (a.melds.some((m) => m.includes(t)) && a.cov > bestCover(v.rack, v.okey).cov) { use = true; why = "meld"; }
    } else {
      const f = face1(t, v.okey);
      if (v.rack.some((x) => face1(x, v.okey) === f)) { use = true; why = "pair"; }
    }
  } else {
    const plan = openPlan({ ...v, rack, taken: t }, level);
    if (plan && plan.melds.flat().includes(t)) { use = true; why = plan.kind === "pairs" ? "pairs" : "open"; }
  }
  if (use && level === "easy" && rng() < 0.35) return { take: false, why: "missed" };
  return { take: use, why };
}

/** The opening this seat would lay now, if any. */
export function openPlan(v: View1, level: Level): { kind: "run" | "pairs"; melds: Tile[][]; value: number; spare: Tile | -1 } | null {
  const rack = v.rack;
  const must = v.taken >= 0 && rack.includes(v.taken) ? v.taken : -1;
  const has = (ms: Tile[][]) => must < 0 || ms.flat().includes(must);
  // everything down at once: a finish straight from the hand
  const cov = bestCover(rack, v.okey);
  if (cov.cov === rack.length - 1 && has(cov.melds)) return { kind: "run", melds: cov.melds, value: cov.value, spare: cov.rest[0] };
  if (cov.cov === rack.length) { const k = keepOne(cov.melds, v.okey); if (k && has(k.melds)) return { kind: "run", melds: k.melds, value: cov.value, spare: k.spare }; }
  const pp = pairsOf(rack, v.okey);
  if (pp.rest.length === 1 && has(pp.pairs)) return { kind: "pairs", melds: pp.pairs, value: pp.pairs.length, spare: pp.rest[0] };
  if (pp.rest.length === 0 && pp.pairs.length > NEED_PAIRS) { const ps = pp.pairs.slice(0, -1); if (has(ps)) return { kind: "pairs", melds: ps, value: ps.length, spare: -1 }; }
  // 101 or more: lay the arrangement with the most tiles if it is worth enough, else the highest one
  if (cov.value >= NEED && has(cov.melds) && cov.cov < rack.length) return { kind: "run", melds: cov.melds, value: cov.value, spare: -1 };
  const bo = bestOpening(rack, v.okey);
  if (bo.value >= NEED && bo.rest.length >= 1 && has(bo.melds)) return { kind: "run", melds: bo.melds, value: bo.value, spare: -1 };
  // pairs when the melds won't come
  const P = pp.pairs.length;
  if (P >= NEED_PAIRS && has(pp.pairs) && pp.rest.length >= 1) {
    const late = v.pile <= 8;
    if (level === "easy" || P >= TUNE1.pairsAt || late || bo.value < TUNE1.pairsBelow) return { kind: "pairs", melds: pp.pairs, value: P, spare: -1 };
  }
  return null;
}

/** Throw choice: keep what builds melds (or the opening), drop points when open, avoid 101 throws and feeding the next seat. */
export function chooseDrop(v: View1, level: Level, m: Model | null, rng: () => number = Math.random): { tile: Tile; scored: { tile: Tile; score: number; danger: number; pen: boolean }[] } {
  const rack = v.rack;
  if (rack.length === 1) return { tile: rack[0], scored: [] };
  const op = v.opened[v.me];
  const nx = next(v.me);
  const late = 1 + Math.max(0, (12 - v.pile) / 12);
  const seen = new Set<number>();
  const scored: { tile: Tile; score: number; danger: number; pen: boolean }[] = [];
  const pairsPlan = !op && pairs1(rack, v.okey) >= 4;
  for (const t of rack) {
    const k = kindOf(t);
    if (seen.has(k) || t === v.taken) continue;
    seen.add(k);
    const rest = without(rack, [t]);
    const pen = isWild(t, v.okey) || usable(v.table, t, v.okey);
    let sc: number;
    const c = counts1(rest, v.okey);
    const cov = best(c, 1000);
    const near = best({ c: c.c, w: c.w + 1 }, 1000).cov - cov.cov;
    if (!op) {
      // the opening now, and what one more tile could make of it
      const ov = Math.min(best(c, 0).value, 130);
      const pot = Math.min(best({ c: c.c, w: c.w + 1 }, 0).value, 140);
      sc = (1 - TUNE1.potW) * ov + TUNE1.potW * pot + 3 * cov.cov + 2 * near;
      if (pairsPlan) sc = Math.max(sc, 26 * pairs1(rest, v.okey) + near);
    } else if (op === "run") {
      const leftPts = sum(rest.map((x) => leftPoints(x, v.okey))) - sumFaces(cov);
      sc = 10 * cov.cov - 0.6 * leftPts + 2 * near;
    } else {
      sc = 20 * pairs1(rest, v.okey) - 0.6 * sum(rest.map((x) => leftPoints(x, v.okey)));
    }
    const dg = m ? danger(t, nx, v.okey, m) : 0;
    let score = sc - levelDanger[level] * 3 * dg * late - (pen ? 400 : 0) - (isWild(t, v.okey) ? 400 : 0);
    if (level === "easy") score += (rng() - 0.5) * 24;
    else if (level === "normal") score += (rng() - 0.5) * 2;
    scored.push({ tile: t, score, danger: dg, pen });
  }
  if (!scored.length) return { tile: rack.find((t) => t !== v.taken) ?? rack[0], scored };
  scored.sort((a, b) => b.score - a.score);
  return { tile: scored[0].tile, scored };
}
const sumFaces = (b: { value: number }) => b.value;

/** The bot's next action in the play phase (recomputed after every step, so it always fits the table). */
export function playStep(v: View1, level: Level, rng: () => number = Math.random): { act: Act1; why: string } {
  const rack = v.rack;
  const op = v.opened[v.me];
  const must = v.taken >= 0 && rack.includes(v.taken);
  if (!op) {
    const p = openPlan(v, level);
    if (p) return { act: { a: "open", melds: p.melds }, why: p.kind === "pairs" ? `pairs ${p.value}` : `open ${p.value}` };
    if (must) return { act: { a: "undo" }, why: "undo" };
    const m = model(know1(v), level === "hard");
    return { act: { a: "drop", t: chooseDrop(v, level, level === "easy" ? null : m, rng).tile }, why: "drop" };
  }
  // swap a real tile for an okey on the table
  if (level !== "easy" || rng() < 0.5) {
    for (const t of rack) for (const mm of v.table) if (swapAt(mm, t, v.okey) >= 0) return { act: { a: "swap", t, m: mm.id }, why: "swap" };
  }
  // new melds from the rack
  if (op === "run") {
    const a = bestCover(rack, v.okey);
    if (a.melds.length) {
      if (a.cov <= rack.length - 1) return { act: { a: "meld", tiles: a.melds[0] }, why: "meld" };
      const k = keepOne(a.melds, v.okey);
      if (k) return { act: { a: "meld", tiles: k.melds[0] }, why: "meld" };
      if (a.melds.length > 1) return { act: { a: "meld", tiles: a.melds[0] }, why: "meld" };
    }
  } else {
    const pp = pairsOf(rack, v.okey);
    const real = pp.pairs.filter((p) => !!readPair(p, v.okey));
    if (real.length && rack.length - 2 >= 1) return { act: { a: "meld", tiles: real[0] }, why: "pair" };
  }
  // lay off on the table (okeys too: holding one at the end costs 101)
  if (level !== "easy" || rng() < 0.7) {
    const lo = layOff(v, rack, true);
    if (lo) return { act: { a: "add", t: lo.t, m: lo.m }, why: "layoff" };
  }
  if (must) return { act: { a: "undo" }, why: "undo" };
  const m = model(know1(v), level === "hard");
  return { act: { a: "drop", t: chooseDrop(v, level, level === "easy" ? null : m, rng).tile }, why: "drop" };
}

/** One bot step for whoever is to move. */
export function botAct1(r: R1, s: number, level: Level, rng: () => number = Math.random): Act1 {
  const v = view1(r, s);
  if (r.phase === "draw") {
    if (leftTop1(r, s) < 0) return { a: "pile" };
    return wantTake(v, level, rng).take ? { a: "left" } : { a: "pile" };
  }
  return playStep(v, level, rng).act;
}

// ----- the console

export interface Coach1 {
  opened: OpenKind;
  openValue: number;
  openMelds: Tile[][];
  pairs: number;
  /** tiles left after laying everything possible, and their points */
  leftPts: number;
  leftCount: number;
  /** rack tiles that can go on the table now */
  layoffs: Tile[];
  /** rack tiles that would cost 101 if thrown */
  risky: Tile[];
  step: Act1 | null;
  why: string;
  take: { tile: Tile; take: boolean; why: string } | null;
  danger: { kind: number; value: number }[];
  next: number;
  reads: Reading[];
}

export function coach1(v: View1): Coach1 {
  const op = v.opened[v.me];
  const bo = bestOpening(v.rack, v.okey);
  const cov = bestCover(v.rack, v.okey);
  const k = know1(v);
  const m = model(k, true);
  let step: Act1 | null = null, why = "", take: Coach1["take"] = null;
  if (v.turn === v.me && v.phase === "play") { const p = playStep(v, "hard", () => 0.5); step = p.act; why = p.why; }
  else if (v.turn === v.me && v.phase === "draw") {
    const d = v.discards[(v.me + 3) % 4];
    if (d.length) { const w = wantTake(v, "hard"); take = { tile: d[d.length - 1], take: w.take, why: w.why }; }
  }
  const layoffs = op ? v.rack.filter((t) => !isWild(t, v.okey) && v.table.some((mm) => addTo(mm, t, v.okey))) : [];
  const risky = v.rack.filter((t) => isWild(t, v.okey) || usable(v.table, t, v.okey));
  const seen = new Set<number>();
  const dl: Coach1["danger"] = [];
  for (const t of v.rack) { if (seen.has(kindOf(t))) continue; seen.add(kindOf(t)); dl.push({ kind: kindOf(t), value: danger(t, next(v.me), v.okey, m) }); }
  dl.sort((a, b) => b.value - a.value);
  return {
    opened: op, openValue: bo.value, openMelds: bo.melds, pairs: pairs1(v.rack, v.okey),
    leftPts: sum(cov.rest.map((t) => leftPoints(t, v.okey))), leftCount: cov.rest.length,
    layoffs, risky, step, why, take, danger: dl.slice(0, 10), next: next(v.me), reads: readRivals(k, m),
  };
}

/** Number tiles' points, for the console. */
export const meldValue = (faces: number[]): number => sum(faces.map((f) => numOf(f)));
