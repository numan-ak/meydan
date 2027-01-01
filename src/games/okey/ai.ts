// The Okey bots. Pure: no DOM.
// A bot only uses what its seat can see: its own rack, the indicator, every discard, and which tiles each
// rival picked up from a discard pile. From that it keeps, for every face, the number of copies it hasn't
// seen and a weight per rival that rises when the rival takes a neighbouring tile and falls when the rival
// throws one or passes it over. Each unseen copy is then spread over the rivals' unknown slots and the pile
// in proportion to those weights. Draws and discards are scored by the hand's coverage (tiles in melds, from
// the exact solver) plus the expected gain of every tile still likely to come from the pile, minus the
// chance that the next player can use the tile thrown to them.
import {
  FALSE_KIND, colorOf, coverage, faceOf, finishes, kindAt, kindOf, leftOf, leftTop, next, numOf, pairCount,
  toCounts, type Counts, type Ev, type Round, type Tile,
} from "./engine";

export type Level = "easy" | "normal" | "hard";
/** Weights (exported for the tests and tuning runs). */
export const TUNE = { pairsFrom: 5, pairsCost: 25, margin: 6, gainW: 0.5, winW: 30, noiseEasy: 30 };

export interface Knowledge {
  me: number;
  rack: Tile[];
  okey: number;
  indicator: Tile;
  discards: Tile[][];
  counts: number[];
  pile: number;
  log: Ev[];
  phase: "draw" | "discard" | "over";
  turn: number;
}

export function knowledge(r: Round, s: number): Knowledge {
  return {
    me: s, rack: r.racks[s].slice(), okey: r.okey, indicator: r.indicator,
    discards: r.discards.map((d) => d.slice()), counts: r.racks.map((x) => x.length), pile: r.pile.length,
    log: r.log.slice(), phase: r.phase, turn: r.turn,
  };
}

export interface Model {
  /** unseen copies of each raw kind (0..52) */
  unseen: number[];
  /** tiles known to be in each rack (picked up from a discard and not thrown again) */
  held: Tile[][];
  /** rack slots we know nothing about, per seat (0 for me) */
  slots: number[];
  /** evidence weight per seat per raw kind */
  w: number[][];
  /** where a single unseen copy of a kind is: index 0..3 seats, 4 the pile */
  where: number[][];
  /** P(seat holds at least one copy of a raw kind) */
  has: number[][];
  pile: number;
}

/** Faces near a face: same colour ±1 (strong) and ±2 (weak), same number in other colours (strong). */
export function neighbours(f: number): [number, number][] {
  const c = colorOf(f), n = numOf(f), out: [number, number][] = [];
  for (const d of [-2, -1, 1, 2]) {
    const p = n + d;
    // positions 1..14 with 14 = the 1 high; 0 or 15 don't exist
    if (p < 1 || p > 14) continue;
    if (n === 1 && p > 3 && p !== 14) continue;
    out.push([kindAt(c, p), Math.abs(d) === 1 ? 1 : 0.5]);
  }
  if (n === 1) { out.push([kindAt(c, 13), 1], [kindAt(c, 12), 0.5]); }
  if (n === 13) out.push([kindAt(c, 1), 1]);
  for (let oc = 0; oc < 4; oc++) if (oc !== c) out.push([kindAt(oc, n), 1]);
  // dedupe (keep the strongest)
  const m = new Map<number, number>();
  for (const [k, v] of out) m.set(k, Math.max(m.get(k) ?? 0, v));
  return [...m];
}

export function model(k: Knowledge, infer: boolean): Model {
  const unseen = new Array(53).fill(2);
  const seen = (t: Tile) => { unseen[kindOf(t)]--; };
  seen(k.indicator);
  for (const t of k.rack) seen(t);
  for (const d of k.discards) for (const t of d) seen(t);
  const held: Tile[][] = [[], [], [], []];
  const w = [0, 1, 2, 3].map(() => new Array(53).fill(1));
  const bump = (s: number, f: number, strong: number, weak: number) => {
    if (s === k.me) return;
    for (const [nk, st] of neighbours(f)) {
      const m = st === 1 ? strong : weak;
      w[s][nk] = Math.max(0.15, Math.min(6, w[s][nk] * m));
    }
  };
  for (const e of k.log) {
    if (e.t === "take") {
      held[e.s].push(e.k);
      if (infer) bump(e.s, faceOf(e.k, k.okey) < 0 ? kindOf(e.k) : faceOf(e.k, k.okey), 2, 1.4);
    } else if (e.t === "drop") {
      const i = held[e.s].indexOf(e.k);
      if (i >= 0) held[e.s].splice(i, 1);
      const f = faceOf(e.k, k.okey);
      if (infer && f >= 0) { bump(e.s, f, 0.55, 0.78); if (e.s !== k.me) w[e.s][kindOf(e.k)] = Math.max(0.15, w[e.s][kindOf(e.k)] * 0.6); }
    } else if (e.t === "pile" && e.left >= 0 && infer) {
      const f = faceOf(e.left, k.okey);
      if (f >= 0) bump(e.s, f, 0.85, 0.95);
    } else if (e.t === "show") {
      held[e.s].push(e.k);
    }
  }
  // tiles known in rivals' racks are seen too
  for (let s = 0; s < 4; s++) if (s !== k.me) for (const t of held[s]) unseen[kindOf(t)]--;
  for (let i = 0; i < 53; i++) unseen[i] = Math.max(0, unseen[i]);
  // the false joker plays as the okey face: share weights
  for (let s = 0; s < 4; s++) w[s][FALSE_KIND] = w[s][k.okey];
  const slots = k.counts.map((n, s) => (s === k.me ? 0 : Math.max(0, n - held[s].length)));
  const where: number[][] = [[], [], [], [], []];
  const has: number[][] = [[], [], [], []];
  for (let kind = 0; kind < 53; kind++) {
    let den = k.pile;
    for (let s = 0; s < 4; s++) den += slots[s] * w[s][kind];
    for (let s = 0; s < 4; s++) where[s][kind] = den > 0 ? (slots[s] * w[s][kind]) / den : 0;
    where[4][kind] = den > 0 ? k.pile / den : 0;
    for (let s = 0; s < 4; s++) {
      const known = s === k.me ? k.rack.some((t) => kindOf(t) === kind) : held[s].some((t) => kindOf(t) === kind);
      has[s][kind] = known ? 1 : 1 - Math.pow(1 - where[s][kind], unseen[kind]);
    }
  }
  return { unseen, held, slots, w, where, has, pile: k.pile };
}

// ----- hand value -----

const addFace = (cnt: Counts, f: number): Counts => {
  const c = cnt.c.slice();
  if (f < 0) return { c, w: cnt.w + 1 };
  c[f]++;
  return { c, w: cnt.w };
};
/** The face (or -1 wild) a raw kind plays as. */
const rawFace = (kind: number, okey: number) => (kind === okey ? -1 : kind === FALSE_KIND ? okey : kind);

/** Raw kinds worth testing as a draw for this hand. */
function candidates(cnt: Counts, okey: number): number[] {
  const set = new Set<number>([okey, FALSE_KIND]);
  for (let f = 0; f < 52; f++) {
    if (!cnt.c[f]) continue;
    set.add(f);
    for (const [nk] of neighbours(f)) set.add(nk);
  }
  return [...set];
}

export interface Wait { kind: number; gain: number; win: boolean; copies: number; pPile: number; where: number[] }

export interface Valued { v: number; cov: number; pairs: number; waits: Wait[] }

/**
 * Value of a 14-tile hand: 10 per tile in melds, plus, for each tile that would add to the melds, its gain
 * times the chance to still draw it. A tile that completes the hand counts for much more.
 * `pairs` mode values the seven-pairs plan instead and the better plan is kept.
 */
export function value(hand: Tile[], okey: number, m: Model, level: Level, withWaits = false): Valued {
  const cnt = toCounts(hand, okey);
  const cov = coverage(cnt);
  const horizon = Math.max(0.25, Math.min(1, m.pile / 24));
  let v = 10 * cov;
  const waits: Wait[] = [];
  for (const kind of candidates(cnt, okey)) {
    const copies = m.unseen[kind];
    if (!copies) continue;
    const f = rawFace(kind, okey);
    const c2 = coverage(addFace(cnt, f));
    const gain = c2 - cov;
    if (gain <= 0) continue;
    const pPile = 1 - Math.pow(1 - m.where[4][kind], copies);
    const avail = copies * m.where[4][kind] * horizon;
    const win = c2 >= 14;
    v += win ? TUNE.winW * avail : gain * TUNE.gainW * avail;
    if (withWaits) waits.push({ kind, gain, win, copies, pPile, where: [0, 1, 2, 3].map((s) => m.has[s][kind]) });
  }
  const pairs = pairCount(cnt);
  if (level !== "easy" && pairs >= TUNE.pairsFrom) {
    // seven pairs: each single needs its twin (at most one copy left) or an okey
    let vc = 20 * pairs - TUNE.pairsCost;
    for (let f = 0; f < 52; f++) {
      if (cnt.c[f] !== 1) continue;
      const copies = m.unseen[f] + (f === okey ? m.unseen[FALSE_KIND] : 0);
      const avail = copies * m.where[4][f] * horizon;
      vc += (pairs === 6 ? 45 : 5) * avail;
      if (withWaits && pairs === 6 && cov < 12) waits.push({ kind: f, gain: 2, win: true, copies, pPile: 1 - Math.pow(1 - m.where[4][f], copies), where: [0, 1, 2, 3].map((s) => m.has[s][f]) });
    }
    if (vc > v) v = vc;
  }
  waits.sort((a, b) => Number(b.win) - Number(a.win) || b.gain * b.pPile - a.gain * a.pPile);
  return { v, cov, pairs, waits };
}

// ----- danger -----

/** Chance the given seat can use this tile (it would complete a meld with two tiles it likely holds). */
export function danger(t: Tile, seat: number, okey: number, m: Model): number {
  const f = faceOf(t, okey);
  if (f < 0) return 1;
  const h = (face: number) => {
    const a = m.has[seat][face];
    return face === okey ? 1 - (1 - a) * (1 - m.has[seat][FALSE_KIND]) : a;
  };
  const hw = m.has[seat][okey];
  const c = colorOf(f), n = numOf(f);
  const pos = (p: number) => kindAt(c, p);
  const combos: [number, number][] = [];
  const ns = n === 1 ? [1, 14] : [n];
  for (const p of ns) {
    for (const [a, b] of [[p - 2, p - 1], [p - 1, p + 1], [p + 1, p + 2]] as [number, number][]) {
      const lo = Math.min(a, b, p), hi = Math.max(a, b, p);
      if (lo < 1 || hi > 14 || (lo === 1 && hi === 14)) continue;
      if (lo === 1 && p === 14) continue;
      combos.push([pos(a), pos(b)]);
    }
  }
  const others = [0, 1, 2, 3].filter((x) => x !== c).map((oc) => kindAt(oc, n));
  for (let i = 0; i < others.length; i++) for (let j = i + 1; j < others.length; j++) combos.push([others[i], others[j]]);
  let miss = 1;
  const partners = new Set<number>();
  for (const [a, b] of combos) { miss *= 1 - h(a) * h(b); partners.add(a); partners.add(b); }
  // a partner plus an okey also makes a meld
  for (const a of partners) miss *= 1 - h(a) * hw * 0.6;
  return 1 - miss;
}

// ----- decisions -----

export interface DiscardChoice { tile: Tile; finish: boolean; scored: { tile: Tile; v: number; danger: number; score: number }[] }

export const levelDanger: Record<Level, number> = { easy: 0, normal: 3, hard: 6 };

/** Chooses what to throw (or the finishing tile) from a 15-tile rack. */
export function chooseDiscard(k: Knowledge, level: Level, rng: () => number = Math.random): DiscardChoice {
  const fin = finishes(k.rack, k.okey);
  if (fin.length) {
    // prefer finishing with the okey (double), then seven pairs (double)
    const okeyFin = fin.find((x) => kindOf(x.tile) === k.okey);
    const pick = (level !== "easy" && okeyFin) || (level !== "easy" && fin.find((x) => x.kind === "pairs")) || fin[0];
    return { tile: pick.tile, finish: true, scored: [] };
  }
  const m = model(k, level === "hard");
  const nx = next(k.me);
  const scored: DiscardChoice["scored"] = [];
  const done = new Set<number>();
  // late in the hand, feeding the next player matters more
  const late = 1 + Math.max(0, (24 - k.pile) / 24);
  for (const t of k.rack) {
    const kind = kindOf(t);
    if (done.has(kind)) continue;
    done.add(kind);
    const wild = faceOf(t, k.okey) < 0;
    const val = value(k.rack.filter((x) => x !== t), k.okey, m, level);
    const dg = danger(t, nx, k.okey, m);
    let score = val.v - levelDanger[level] * dg * late - (wild ? 1000 : 0);
    if (level === "easy") score += (rng() - 0.5) * TUNE.noiseEasy;
    else if (level === "normal") score += (rng() - 0.5) * 3;
    scored.push({ tile: t, v: val.v, danger: dg, score });
  }
  scored.sort((a, b) => b.score - a.score);
  return { tile: scored[0].tile, finish: false, scored };
}

export interface DrawChoice { take: boolean; vTake: number; vPile: number; tile: Tile | -1 }

/** Takes the left neighbour's discard or draws from the pile. */
export function chooseDraw(k: Knowledge, level: Level): DrawChoice {
  const d = k.discards[leftOf(k.me)];
  const top = d.length ? d[d.length - 1] : -1;
  if (top < 0) return { take: false, vTake: 0, vPile: 0, tile: -1 };
  const with15 = [...k.rack, top];
  if (finishes(with15, k.okey).length) return { take: true, vTake: 999, vPile: 0, tile: top };
  if (faceOf(top, k.okey) < 0) return { take: true, vTake: 998, vPile: 0, tile: top };
  if (!k.pile) return { take: true, vTake: 1, vPile: 0, tile: top };
  if (level === "easy") {
    const gain = coverage(toCounts(with15, k.okey)) - coverage(toCounts(k.rack, k.okey));
    return { take: gain >= 3, vTake: gain, vPile: 0, tile: top };
  }
  const m = model(k, level === "hard");
  const vPile = value(k.rack, k.okey, m, level).v;
  let vTake = -Infinity;
  const done = new Set<number>([kindOf(top)]);
  for (const t of k.rack) {
    if (done.has(kindOf(t)) || faceOf(t, k.okey) < 0) continue;
    done.add(kindOf(t));
    vTake = Math.max(vTake, value(with15.filter((x) => x !== t), k.okey, m, level).v);
  }
  // taking shows the table what we collect; the hard bot asks for a bit more
  const margin = level === "hard" ? TUNE.margin : 3;
  return { take: vTake > vPile + margin, vTake, vPile, tile: top };
}

/** One bot step for whoever is to move (show / draw / discard). */
export function botAct(r: Round, s: number, level: Level, rng: () => number = Math.random):
  { a: "show" } | { a: "pile" } | { a: "left"; why: DrawChoice } | { a: "drop" | "finish"; t: Tile; why: DiscardChoice } {
  const k = knowledge(r, s);
  if (r.phase === "discard" && !r.played[s] && r.showed < 0 && r.racks[s].some((t) => kindOf(t) === kindOf(r.indicator))) return { a: "show" };
  if (r.phase === "draw") {
    if (!r.pile.length || leftTop(r, s) < 0) return leftTop(r, s) >= 0 ? { a: "left", why: { take: true, vTake: 0, vPile: 0, tile: leftTop(r, s) } } : { a: "pile" };
    const c = chooseDraw(k, level);
    return c.take ? { a: "left", why: c } : { a: "pile" };
  }
  const c = chooseDiscard(k, level, rng);
  return { a: c.finish ? "finish" : "drop", t: c.tile, why: c };
}

// ----- reading the rivals (for the console) -----

export interface Reading { seat: number; held: Tile[]; guesses: { label: [number, number, number]; score: number; kind: "run" | "set" }[] }

/** What each rival seems to collect: the colour runs and number sets with the most evidence. */
export function readRivals(k: Knowledge, m: Model): Reading[] {
  const out: Reading[] = [];
  for (let s = 0; s < 4; s++) {
    if (s === k.me) continue;
    const I = (f: number) => Math.log(m.w[s][f]) + (m.held[s].some((t) => faceOf(t, k.okey) === f) ? 1.6 : 0);
    const g: Reading["guesses"] = [];
    for (let c = 0; c < 4; c++) for (let n = 1; n <= 12; n++) {
      const sc = I(kindAt(c, n)) + I(kindAt(c, n + 1)) + I(kindAt(c, n + 2));
      if (sc > 0.6) g.push({ label: [c, n, n + 2], score: sc, kind: "run" });
    }
    for (let n = 1; n <= 13; n++) {
      let sc = 0;
      for (let c = 0; c < 4; c++) sc += Math.max(0, I(kindAt(c, n)));
      if (sc > 0.9) g.push({ label: [-1, n, n], score: sc * 0.8, kind: "set" });
    }
    g.sort((a, b) => b.score - a.score);
    // drop overlapping runs of the same colour
    const picked: Reading["guesses"] = [];
    for (const x of g) {
      if (picked.some((p) => p.kind === x.kind && p.label[0] === x.label[0] && Math.abs(p.label[1] - x.label[1]) < 3)) continue;
      picked.push(x);
      if (picked.length >= 2) break;
    }
    out.push({ seat: s, held: m.held[s].slice(), guesses: picked });
  }
  return out;
}

// ----- the coach (console analysis for one seat's view) -----

export interface Coach {
  finish: { tile: Tile; kind: string } | null;
  throwTile: Tile | -1;
  draw: { take: boolean; tile: Tile | -1 } | null;
  cov: number; pairs: number; waits: Wait[];
  danger: { kind: number; value: number }[];
  next: number;
  reads: Reading[];
}

/** Everything the console shows, from one seat's knowledge only. */
export function coach(k: Knowledge): Coach {
  const m = model(k, true);
  let hand = k.rack;
  let fin: Coach["finish"] = null, throwTile: Tile | -1 = -1, draw: Coach["draw"] = null;
  if (k.rack.length === 15) {
    const f = finishes(k.rack, k.okey);
    if (f.length && k.phase !== "over") {
      const best = f.find((x) => kindOf(x.tile) === k.okey) ?? f.find((x) => x.kind === "pairs") ?? f[0];
      fin = { tile: best.tile, kind: best.kind };
      hand = k.rack.filter((t) => t !== best.tile);
    } else {
      throwTile = chooseDiscard(k, "hard", () => 0.5).tile;
      hand = k.rack.filter((t) => t !== throwTile);
    }
  } else if (k.phase === "draw" && k.turn === k.me) {
    const d = chooseDraw(k, "hard");
    if (d.tile >= 0) draw = { take: d.take, tile: d.tile };
  }
  const v = value(hand, k.okey, m, "hard", true);
  const nx = next(k.me);
  const seen = new Set<number>();
  const dl: Coach["danger"] = [];
  for (const t of k.rack) {
    if (seen.has(kindOf(t))) continue;
    seen.add(kindOf(t));
    dl.push({ kind: kindOf(t), value: danger(t, nx, k.okey, m) });
  }
  dl.sort((a, b) => b.value - a.value);
  return { finish: fin, throwTile, draw, cov: v.cov, pairs: v.pairs, waits: v.waits.slice(0, 8), danger: dl, next: nx, reads: readRivals(k, m) };
}
