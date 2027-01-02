// 101 Okey: the same 106 tiles, indicator and okey as Okey, but melds go down on the table. Pure: no DOM.
//
// The rules played here (the common Turkish table and app rules; see pagat.com/rummy/okey101.html and okey.gg):
// - Four players. The starter gets 22 tiles and opens the hand with a discard; the others get 21. 20 stay in the pile.
// - The indicator is turned up; the okey is the next number in its colour (13 → 1) and is wild. The two false
//   jokers play as the okey's face.
// - Runs: three or more consecutive numbers of one colour; 1 is only low (12-13-1 is not a run).
//   Sets: the same number in three or four different colours. Pairs: two identical tiles (an okey pairs with any tile).
// - Opening (el açmak): in one turn, lay runs and sets worth 101 points or more (each tile counts its number; an
//   okey counts as the tile it stands for), or lay five pairs or more. One opening is either melds or pairs.
// - After opening: lay new melds on your turns (pairs only, if you opened with pairs), add tiles to any meld on the
//   table (işlemek), and swap a real tile for an okey standing in a meld (the okey comes to your rack).
// - A taken discard must go down on the table the same turn; you may put it back and draw from the pile instead.
// - Every turn ends with a discard; you finish by laying all your tiles but one and throwing it.
// - Laying every tile but one in a single turn before you had opened finishes straight from the hand (elden bitmek),
//   even under 101: every score of that hand is doubled.
// - Penalties (+101 each, booked when they happen): throwing an okey, throwing a tile that could be added to a meld
//   on the table (işlenebilir taş). The finishing throw is exempt.
// - Hand score (lower is better): the finisher −101; ×2 if the last tile thrown was an okey, ×2 if they opened with
//   pairs, ×2 for a finish straight from the hand. Others: never opened 202 × the same multiplier; opened: the sum of
//   the numbers left in the rack × the multiplier, doubled again if they opened with pairs; every okey still held +101.
// - Pile runs out (the next player can't draw): if nobody opened, only the penalties count; otherwise unopened 202,
//   opened players their tiles left (doubled for pairs), +101 per okey held.
// - A match is a fixed number of hands; the lowest total wins.
import { FALSE_KIND, colorOf, kindAt, kindOf, leftOf, next, numOf, okeyOf, pairCount, type Tile } from "./engine";

export const TILES = 106;
export const NEED = 101;
export const NEED_PAIRS = 5;
export const PEN = 101;

/** The face a tile plays as in this hand (0..51); a real okey returns -1 (wild). */
export const face1 = (t: Tile, okey: number): number => {
  const k = kindOf(t);
  if (k === okey) return -1;
  return k === FALSE_KIND ? okey : k;
};
export const isWild = (t: Tile, okey: number): boolean => kindOf(t) === okey;

export type MeldType = "run" | "set" | "pair";
/** A meld on the table. faces[i] is the face tiles[i] plays as (an okey gets the face it stands for). */
export interface TMeld { id: number; owner: number; type: MeldType; tiles: Tile[]; faces: number[] }
export interface Read { type: MeldType; tiles: Tile[]; faces: number[]; value: number }

const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);
const faceVal = (f: number) => numOf(f);

/** Reads tiles as a set (3–4 tiles, one number, different colours; okeys fill missing colours). */
export function readSet(tiles: Tile[], okey: number): Read | null {
  if (tiles.length < 3 || tiles.length > 4) return null;
  const real = tiles.map((t) => face1(t, okey));
  const rf = real.filter((f) => f >= 0);
  if (!rf.length) return null;
  const n = numOf(rf[0]);
  if (rf.some((f) => numOf(f) !== n)) return null;
  const cols = rf.map(colorOf);
  if (new Set(cols).size !== cols.length) return null;
  const missing = [0, 1, 2, 3].filter((c) => !cols.includes(c));
  const faces = real.map((f) => (f >= 0 ? f : kindAt(missing.shift()!, n)));
  return { type: "set", tiles: tiles.slice(), faces, value: n * tiles.length };
}

/**
 * Reads tiles as a run (3–13 tiles, one colour, consecutive, 1 only low). If the tiles are already in run order
 * (okeys where the gaps are) that order is kept; otherwise they are sorted and spare okeys go on top when they fit.
 */
export function readRun(tiles: Tile[], okey: number): Read | null {
  const L = tiles.length;
  if (L < 3 || L > 13) return null;
  const f = tiles.map((t) => face1(t, okey));
  const rf = f.filter((x) => x >= 0);
  if (!rf.length) return null;
  const col = colorOf(rf[0]);
  if (rf.some((x) => colorOf(x) !== col)) return null;
  const build = (start: number, order: Tile[]): Read | null => {
    if (start < 1 || start + L - 1 > 13) return null;
    const of = order.map((t) => face1(t, okey));
    for (let i = 0; i < L; i++) if (of[i] >= 0 && numOf(of[i]) !== start + i) return null;
    const faces = of.map((_, i) => kindAt(col, start + i));
    return { type: "run", tiles: order.slice(), faces, value: sum(faces.map(faceVal)) };
  };
  // the given order
  const i0 = f.findIndex((x) => x >= 0);
  const given = build(numOf(f[i0]) - i0, tiles);
  if (given) return given;
  // sorted: reals in order, okeys fill gaps, spares on top (or below when the top is full)
  const nums = rf.map(numOf).sort((a, b) => a - b);
  for (let i = 1; i < nums.length; i++) if (nums[i] === nums[i - 1]) return null;
  const lo = nums[0], hi = nums[nums.length - 1];
  if (hi - lo + 1 > L) return null;
  const start = Math.max(1, Math.min(lo, 13 - L + 1));
  if (start > lo || start + L - 1 < hi) return null;
  const wilds = tiles.filter((t) => face1(t, okey) < 0);
  const byNum = new Map<number, Tile>();
  for (const t of tiles) { const x = face1(t, okey); if (x >= 0) byNum.set(numOf(x), t); }
  const order: Tile[] = [];
  for (let n = start; n < start + L; n++) order.push(byNum.get(n) ?? wilds.shift()!);
  return build(start, order);
}

/** Two identical tiles (an okey pairs with anything). */
export function readPair(tiles: Tile[], okey: number): Read | null {
  if (tiles.length !== 2) return null;
  const [a, b] = tiles.map((t) => face1(t, okey));
  if (a >= 0 && b >= 0 && a !== b) return null;
  const f = a >= 0 ? a : b >= 0 ? b : okey;
  return { type: "pair", tiles: tiles.slice(), faces: [f, f], value: 2 * numOf(f) };
}

/** A run or a set (the higher-valued reading when both fit, e.g. okey + okey + 5). */
export function readMeld(tiles: Tile[], okey: number): Read | null {
  const a = readRun(tiles, okey), b = readSet(tiles, okey);
  if (a && b) return a.value >= b.value ? a : b;
  return a ?? b;
}

// ----- adding to table melds (işleme) and taking okeys back

/** The meld after adding tile t, or null. Runs grow at either end; sets up to four colours. */
export function addTo(m: { type: MeldType; tiles: Tile[]; faces: number[] }, t: Tile, okey: number, end?: "lo" | "hi"): { tiles: Tile[]; faces: number[] } | null {
  if (m.type === "pair") return null;
  const f = face1(t, okey);
  if (m.type === "set") {
    if (m.tiles.length >= 4) return null;
    const r = readSet([...m.tiles, t], okey);
    return r ? { tiles: r.tiles, faces: r.faces } : null;
  }
  const col = colorOf(m.faces[0]);
  const lo = numOf(m.faces[0]), hi = numOf(m.faces[m.faces.length - 1]);
  const atHi = () => ({ tiles: [...m.tiles, t], faces: [...m.faces, kindAt(col, hi + 1)] });
  const atLo = () => ({ tiles: [t, ...m.tiles], faces: [kindAt(col, lo - 1), ...m.faces] });
  if (f < 0) {
    if (end === "lo") return lo > 1 ? atLo() : null;
    if (end === "hi") return hi < 13 ? atHi() : null;
    return hi < 13 ? atHi() : lo > 1 ? atLo() : null;
  }
  if (colorOf(f) !== col) return null;
  if (numOf(f) === hi + 1 && hi < 13 && end !== "lo") return atHi();
  if (numOf(f) === lo - 1 && lo > 1 && end !== "hi") return atLo();
  return null;
}

/** Swapping a real tile for an okey in a meld: the index of the okey it replaces, or -1. */
export function swapAt(m: { type: MeldType; tiles: Tile[]; faces: number[] }, t: Tile, okey: number): number {
  const f = face1(t, okey);
  if (f < 0 || m.type === "pair") return -1;
  for (let i = 0; i < m.tiles.length; i++) {
    if (!isWild(m.tiles[i], okey)) continue;
    if (m.type === "run" && m.faces[i] === f) return i;
    if (m.type === "set" && numOf(m.faces[i]) === numOf(f)) {
      const realCols = m.tiles.map((x, j) => (j === i ? -1 : face1(x, okey))).filter((x) => x >= 0).map(colorOf);
      if (!realCols.includes(colorOf(f))) return i;
    }
  }
  return -1;
}

/** Could this tile be added to a meld on the table? (Throwing such a tile costs 101.) */
export function usable(table: TMeld[], t: Tile, okey: number): boolean {
  if (isWild(t, okey)) return false;
  return table.some((m) => addTo(m, t, okey) !== null);
}

// ----- the solver: the best set of melds from a hand

export interface Counts1 { c: number[]; w: number }
export function counts1(tiles: Tile[], okey: number): Counts1 {
  const c = new Array(52).fill(0);
  let w = 0;
  for (const t of tiles) { const f = face1(t, okey); if (f < 0) w++; else c[f]++; }
  return { c, w };
}
export interface SMeld { type: "run" | "set"; faces: number[]; wild: boolean[] }
export interface Best { score: number; value: number; cov: number; melds: SMeld[] }

const POW3: number[] = [];
for (let i = 0, p = 1; i < 26; i++, p *= 3) POW3.push(p);
const MEMO = new Map<string, number>();

/**
 * Melds from the hand maximising perTile × tiles + the points of those tiles. perTile 0 finds the highest opening
 * value; a big perTile finds the arrangement that leaves the fewest tiles (ties: the most points on the table).
 */
export function best(cnt: Counts1, perTile = 0): Best {
  const c = cnt.c.slice();
  let w = cnt.w;
  if (MEMO.size > 300000) MEMO.clear();
  let h1 = 0, h2 = 0;
  for (let i = 0; i < 52; i++) { if (i < 26) h1 += c[i] * POW3[i]; else h2 += c[i] * POW3[i - 26]; }
  const dec = (i: number) => { c[i]--; if (i < 26) h1 -= POW3[i]; else h2 -= POW3[i - 26]; };
  const inc = (i: number) => { c[i]++; if (i < 26) h1 += POW3[i]; else h2 += POW3[i - 26]; };
  const key = () => perTile + ":" + (h1 * 3 + w) + "_" + h2;
  const score = (m: SMeld) => perTile * m.faces.length + sum(m.faces.map(faceVal));
  function forMelds(i: number, f: (used: number[], wu: number, m: SMeld) => void) {
    const col = colorOf(i), n = numOf(i);
    // runs whose lowest real tile is i: okeys may stand below it
    for (let s = Math.max(1, n - w); s <= n; s++) {
      const used: number[] = [], faces: number[] = [], wl: boolean[] = [];
      let wu = 0;
      for (let p = s; p < n; p++) { wu++; faces.push(kindAt(col, p)); wl.push(true); }
      used.push(i); faces.push(i); wl.push(false);
      for (let e = n + 1; e <= 13 + 1; e++) {
        if (faces.length >= 3) f(used.slice(), wu, { type: "run", faces: faces.slice(), wild: wl.slice() });
        if (e > 13) break;
        const fc = kindAt(col, e);
        if (c[fc] > 0 && !used.includes(fc)) { used.push(fc); faces.push(fc); wl.push(false); }
        else if (wu < w) { wu++; faces.push(fc); wl.push(true); }
        else break;
      }
    }
    // sets
    const others = [0, 1, 2, 3].filter((x) => x !== col);
    for (let mask = 1; mask < 8; mask++) {
      const pick = others.filter((_, j) => mask & (1 << j));
      if (pick.length < 2) continue;
      const used = [i], faces = [i], wl = [false];
      let wu = 0, ok = true;
      for (const oc of pick) {
        const fc = kindAt(oc, n);
        if (c[fc] > 0) { used.push(fc); faces.push(fc); wl.push(false); }
        else if (wu < w) { wu++; faces.push(fc); wl.push(true); }
        else { ok = false; break; }
      }
      if (ok) f(used, wu, { type: "set", faces, wild: wl });
    }
  }
  function go(): number {
    let i = 0;
    while (i < 52 && c[i] === 0) i++;
    if (i === 52) return 0;
    const k = key();
    const m = MEMO.get(k);
    if (m !== undefined) return m;
    dec(i);
    let b = go();
    inc(i);
    forMelds(i, (used, wu, meld) => {
      for (const u of used) dec(u);
      w -= wu;
      const v = score(meld) + go();
      for (const u of used) inc(u);
      w += wu;
      if (v > b) b = v;
    });
    MEMO.set(k, b);
    return b;
  }
  const top = go();
  const melds: SMeld[] = [];
  let need = top;
  const rebuild = (): void => {
    let i = 0;
    while (i < 52 && c[i] === 0) i++;
    if (i === 52 || need <= 0) return;
    let done = false;
    forMelds(i, (used, wu, meld) => {
      if (done) return;
      for (const u of used) dec(u);
      w -= wu;
      const sc = score(meld);
      if (sc + go() === need) { done = true; melds.push(meld); need -= sc; rebuild(); }
      else { for (const u of used) inc(u); w += wu; }
    });
    if (done) return;
    dec(i); rebuild();
  };
  rebuild();
  const value = sum(melds.map((m) => sum(m.faces.map(faceVal))));
  const cov = sum(melds.map((m) => m.faces.length));
  return { score: top, value, cov, melds };
}

/** Turns solver melds back into tile ids from the hand; returns the melds and the tiles left. */
export function toTiles(tiles: Tile[], okey: number, melds: SMeld[]): { melds: Tile[][]; rest: Tile[] } {
  const pool = tiles.slice();
  const takeFace = (f: number): Tile => {
    let j = pool.findIndex((t) => face1(t, okey) === f && kindOf(t) !== FALSE_KIND);
    if (j < 0) j = pool.findIndex((t) => face1(t, okey) === f);
    return pool.splice(j, 1)[0];
  };
  const takeWild = (): Tile => pool.splice(pool.findIndex((t) => face1(t, okey) < 0), 1)[0];
  const out = melds.map((m) => m.faces.map((f, i) => (m.wild[i] ? takeWild() : takeFace(f))));
  return { melds: out, rest: sortTiles1(pool, okey) };
}

export function sortTiles1(tiles: Tile[], okey: number): Tile[] {
  const v = (t: Tile) => { const f = face1(t, okey); return f < 0 ? 1000 : f; };
  return tiles.slice().sort((a, b) => v(a) - v(b) || a - b);
}

/** The highest-valued opening from a hand (runs and sets). */
export function bestOpening(tiles: Tile[], okey: number): { value: number; melds: Tile[][]; rest: Tile[] } {
  const b = best(counts1(tiles, okey), 0);
  const t = toTiles(tiles, okey, b.melds);
  return { value: b.value, melds: t.melds, rest: t.rest };
}
/** The arrangement that puts the most tiles in melds (ties: the most points). */
export function bestCover(tiles: Tile[], okey: number): { value: number; cov: number; melds: Tile[][]; rest: Tile[] } {
  const b = best(counts1(tiles, okey), 1000);
  const t = toTiles(tiles, okey, b.melds);
  return { value: b.value, cov: b.cov, melds: t.melds, rest: t.rest };
}

/** Pairs from a hand: identical pairs first, then singles with okeys. */
export function pairsOf(tiles: Tile[], okey: number): { pairs: Tile[][]; rest: Tile[] } {
  const pool = sortTiles1(tiles, okey);
  const wild = pool.filter((t) => face1(t, okey) < 0);
  const real = pool.filter((t) => face1(t, okey) >= 0);
  const pairs: Tile[][] = [], singles: Tile[] = [];
  for (let i = 0; i < real.length; i++) {
    if (i + 1 < real.length && face1(real[i], okey) === face1(real[i + 1], okey)) { pairs.push([real[i], real[i + 1]]); i++; }
    else singles.push(real[i]);
  }
  // an okey goes with the highest single (so the points left are lowest)
  singles.sort((a, b) => numOf(face1(b, okey)) - numOf(face1(a, okey)));
  while (wild.length && singles.length) pairs.push([singles.shift()!, wild.shift()!]);
  while (wild.length >= 2) pairs.push([wild.shift()!, wild.shift()!]);
  return { pairs, rest: sortTiles1([...singles, ...wild], okey) };
}
export const pairs1 = (tiles: Tile[], okey: number): number => pairCount(counts1(tiles, okey));

/** Points a tile counts when left in a rack (an okey is booked apart, at 101). */
export const leftPoints = (t: Tile, okey: number): number => { const f = face1(t, okey); return f < 0 ? 0 : numOf(f); };

// ----- the hand

export type OpenKind = "" | "run" | "pairs";
export type Phase1 = "draw" | "play" | "over";
export type Ev1 =
  | { s: number; t: "pile"; left: Tile | -1 }
  | { s: number; t: "take"; k: Tile }
  | { s: number; t: "undo"; k: Tile }
  | { s: number; t: "open"; kind: "run" | "pairs"; ids: number[]; value: number }
  | { s: number; t: "meld"; id: number }
  | { s: number; t: "add"; id: number; k: Tile }
  | { s: number; t: "swap"; id: number; k: Tile; okey: Tile }
  | { s: number; t: "drop"; k: Tile; pen: "" | "okey" | "usable" }
  | { s: number; t: "end"; k: Tile };

export interface Row1 {
  seat: number;
  /** "win" finished, "none" never opened, "run" / "pairs" opened with */
  status: "win" | "none" | "run" | "pairs";
  /** points of the tiles left (okeys apart) */
  left: number;
  /** okeys still in the rack */
  okeys: number;
  /** multiplier on the base (202 or the points left) */
  mult: number;
  /** base before the multiplier: −101 for the finisher, 202 unopened, points left for the others */
  base: number;
  /** throw penalties booked this hand */
  pen: number;
  /** this hand's total */
  total: number;
}
export interface Res1 {
  winner: number; // -1: the pile ran out
  okeyFin: boolean;
  pairsFin: boolean;
  direct: boolean;
  finishTile: Tile;
  rows: Row1[];
  racks: Tile[][];
}

export interface R1 {
  racks: Tile[][];
  pile: Tile[];
  indicator: Tile;
  okey: number;
  discards: Tile[][];
  turn: number;
  phase: Phase1;
  first: number;
  table: TMeld[];
  opened: OpenKind[];
  /** opening value (points, or pairs for a pairs opening) */
  openVal: number[];
  /** the discard the player to move took this turn and must still lay (-1 none) */
  taken: Tile;
  /** was the player to move open when this turn began? */
  wasOpen: boolean;
  /** throw penalties this hand */
  pen: number[];
  log: Ev1[];
  result: Res1 | null;
  nid: number;
}

export function deal1(first: number, rng: () => number): R1 {
  const all = Array.from({ length: TILES }, (_, i) => i);
  for (let i = all.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [all[i], all[j]] = [all[j], all[i]]; }
  const ii = all.findIndex((t) => kindOf(t) !== FALSE_KIND);
  const indicator = all.splice(ii, 1)[0];
  const racks: Tile[][] = [[], [], [], []];
  for (let k = 0; k < 4; k++) { const s = (first + k) % 4; racks[s] = all.splice(0, s === first ? 22 : 21); }
  return {
    racks, pile: all, indicator, okey: okeyOf(kindOf(indicator)), discards: [[], [], [], []], turn: first, phase: "play", first,
    table: [], opened: ["", "", "", ""], openVal: [0, 0, 0, 0], taken: -1, wasOpen: false, pen: [0, 0, 0, 0], log: [], result: null, nid: 1,
  };
}

export const leftTop1 = (r: R1, s: number): Tile | -1 => { const d = r.discards[leftOf(s)]; return d.length ? d[d.length - 1] : -1; };

export type Act1 =
  | { a: "pile" } | { a: "left" } | { a: "undo" }
  | { a: "open"; melds: Tile[][] }
  | { a: "meld"; tiles: Tile[] }
  | { a: "add"; t: Tile; m: number; end?: "lo" | "hi" }
  | { a: "swap"; t: Tile; m: number }
  | { a: "drop"; t: Tile };

/** Checks an opening: the melds read, their value and kind, or an error code. */
export function checkOpen(rack: Tile[], okey: number, melds: Tile[][]): { ok: true; kind: "run" | "pairs"; reads: Read[]; value: number } | { ok: false; err: string } {
  if (!melds.length) return { ok: false, err: "empty" };
  const flat = melds.flat();
  if (new Set(flat).size !== flat.length || flat.some((t) => !rack.includes(t))) return { ok: false, err: "notile" };
  if (rack.length - flat.length < 1) return { ok: false, err: "keepone" };
  const pairs = melds.every((m) => m.length === 2);
  const reads = melds.map((m) => (pairs ? readPair(m, okey) : readMeld(m, okey)));
  if (reads.some((x) => !x)) return { ok: false, err: "badmeld" };
  const rs = reads as Read[];
  const direct = rack.length - flat.length === 1;
  if (pairs) {
    if (rs.length < NEED_PAIRS && !direct) return { ok: false, err: "fewpairs" };
    return { ok: true, kind: "pairs", reads: rs, value: rs.length };
  }
  const value = sum(rs.map((x) => x.value));
  if (value < NEED && !direct) return { ok: false, err: "under101" };
  return { ok: true, kind: "run", reads: rs, value };
}

function take(rack: Tile[], tiles: Tile[]) { for (const t of tiles) rack.splice(rack.indexOf(t), 1); }

/** Applies an action for seat s; returns an error code or "" on success. Mutates r. */
export function act1(r: R1, s: number, x: Act1): string {
  if (r.phase === "over") return "over";
  if (r.turn !== s) return "turn";
  const rack = r.racks[s];
  if (x.a === "pile" || x.a === "left") {
    if (r.phase !== "draw") return "phase";
    if (x.a === "pile") {
      if (!r.pile.length) { endHand(r, -1, -1); return ""; }
      const lt = leftTop1(r, s);
      rack.push(r.pile.shift()!);
      r.log.push({ s, t: "pile", left: lt });
    } else {
      const d = r.discards[leftOf(s)];
      if (!d.length) return "noleft";
      const k = d.pop()!;
      rack.push(k);
      r.taken = k;
      r.log.push({ s, t: "take", k });
    }
    r.phase = "play";
    return "";
  }
  if (r.phase !== "play") return "phase";
  if (x.a === "undo") {
    if (r.taken < 0 || !rack.includes(r.taken)) return "noundo";
    rack.splice(rack.indexOf(r.taken), 1);
    r.discards[leftOf(s)].push(r.taken);
    r.log.push({ s, t: "undo", k: r.taken });
    r.taken = -1;
    if (!r.pile.length) { endHand(r, -1, -1); return ""; }
    rack.push(r.pile.shift()!);
    r.log.push({ s, t: "pile", left: -1 });
    return "";
  }
  if (x.a === "open") {
    if (r.opened[s]) return "opened";
    if (!Array.isArray(x.melds)) return "badmeld";
    const c = checkOpen(rack, r.okey, x.melds);
    if (!c.ok) return c.err;
    const ids: number[] = [];
    for (const rd of c.reads) {
      const id = r.nid++;
      r.table.push({ id, owner: s, type: rd.type, tiles: rd.tiles, faces: rd.faces });
      ids.push(id);
      take(rack, rd.tiles);
    }
    r.opened[s] = c.kind;
    r.openVal[s] = c.value;
    r.log.push({ s, t: "open", kind: c.kind, ids, value: c.value });
    return "";
  }
  if (x.a === "meld") {
    if (!r.opened[s]) return "notopen";
    const tiles = x.tiles;
    if (!Array.isArray(tiles) || new Set(tiles).size !== tiles.length || tiles.some((t) => !rack.includes(t))) return "notile";
    if (rack.length - tiles.length < 1) return "keepone";
    const rd = r.opened[s] === "pairs" ? readPair(tiles, r.okey) : readMeld(tiles, r.okey);
    if (!rd) return "badmeld";
    const id = r.nid++;
    r.table.push({ id, owner: s, type: rd.type, tiles: rd.tiles, faces: rd.faces });
    take(rack, rd.tiles);
    r.log.push({ s, t: "meld", id });
    return "";
  }
  if (x.a === "add" || x.a === "swap") {
    if (!r.opened[s]) return "notopen";
    if (!rack.includes(x.t)) return "notile";
    const m = r.table.find((q) => q.id === x.m);
    if (!m) return "nomeld";
    if (x.a === "add") {
      if (rack.length < 2) return "keepone";
      const n = addTo(m, x.t, r.okey, x.end);
      if (!n) return "noadd";
      m.tiles = n.tiles; m.faces = n.faces;
      take(rack, [x.t]);
      r.log.push({ s, t: "add", id: m.id, k: x.t });
      return "";
    }
    const i = swapAt(m, x.t, r.okey);
    if (i < 0) return "noswap";
    const ok = m.tiles[i];
    m.tiles[i] = x.t;
    if (m.type === "set") m.faces[i] = face1(x.t, r.okey);
    take(rack, [x.t]);
    rack.push(ok);
    r.log.push({ s, t: "swap", id: m.id, k: x.t, okey: ok });
    return "";
  }
  if (x.a === "drop") {
    const i = rack.indexOf(x.t);
    if (i < 0) return "notile";
    if (r.taken >= 0 && rack.includes(r.taken)) return "mustuse";
    rack.splice(i, 1);
    if (!rack.length) {
      endHand(r, s, x.t);
      return "";
    }
    const pen: "" | "okey" | "usable" = isWild(x.t, r.okey) ? "okey" : usable(r.table, x.t, r.okey) ? "usable" : "";
    if (pen) r.pen[s] += PEN;
    r.discards[s].push(x.t);
    r.log.push({ s, t: "drop", k: x.t, pen });
    r.turn = next(s);
    r.phase = "draw";
    r.taken = -1;
    r.wasOpen = !!r.opened[r.turn];
    return "";
  }
  return "bad";
}

/** Ends the hand: seat w finished with tile k, or w = -1 when the pile ran out. */
function endHand(r: R1, w: number, k: Tile) {
  const okeyFin = w >= 0 && isWild(k, r.okey);
  const pairsFin = w >= 0 && r.opened[w] === "pairs";
  const direct = w >= 0 && !r.wasOpen;
  r.result = scoreHand(r, w, okeyFin, pairsFin, direct, k);
  r.phase = "over";
  if (w >= 0) r.log.push({ s: w, t: "end", k });
}

export function scoreHand(r: R1, w: number, okeyFin: boolean, pairsFin: boolean, direct: boolean, k: Tile): Res1 {
  const mult = w < 0 ? 1 : (okeyFin ? 2 : 1) * (pairsFin ? 2 : 1) * (direct ? 2 : 1);
  const anyOpen = r.opened.some((o) => !!o);
  const rows: Row1[] = [0, 1, 2, 3].map((q) => {
    const rack = r.racks[q];
    const okeys = rack.filter((t) => isWild(t, r.okey)).length;
    const left = sum(rack.map((t) => leftPoints(t, r.okey)));
    const pen = r.pen[q];
    if (q === w) return { seat: q, status: "win", left: 0, okeys: 0, mult, base: -PEN, pen, total: -PEN * mult + pen };
    const status: Row1["status"] = r.opened[q] === "pairs" ? "pairs" : r.opened[q] === "run" ? "run" : "none";
    if (w < 0 && !anyOpen) return { seat: q, status, left, okeys: 0, mult: 1, base: 0, pen, total: pen };
    const m = status === "pairs" ? mult * 2 : mult;
    const base = status === "none" ? 2 * PEN : left;
    return { seat: q, status, left, okeys, mult: status === "none" ? mult : m, base, pen, total: base * (status === "none" ? mult : m) + okeys * PEN + pen };
  });
  return { winner: w, okeyFin, pairsFin, direct, finishTile: k, rows, racks: r.racks.map((x) => x.slice()) };
}

// ----- the match

export interface Match1 { totals: number[]; round: number; first: number; hands: number; history: { scores: number[]; winner: number; okey: boolean; pairs: boolean; direct: boolean }[] }
export const newMatch1 = (first = 0, hands = 7): Match1 => ({ totals: [0, 0, 0, 0], round: 1, first, hands, history: [] });
/** Books a finished hand; returns true when the match is over. */
export function book1(m: Match1, r: R1): boolean {
  const res = r.result!;
  const sc = res.rows.map((x) => x.total);
  m.totals = m.totals.map((v, i) => v + sc[i]);
  m.history.push({ scores: sc, winner: res.winner, okey: res.okeyFin, pairs: res.pairsFin, direct: res.direct });
  m.round++;
  m.first = next(m.first);
  return m.history.length >= m.hands;
}
export const matchOver1 = (m: Match1): boolean => m.history.length >= m.hands;
/** Seats with the lowest total. */
export const leaders1 = (totals: number[]): number[] => { const lo = Math.min(...totals); return [0, 1, 2, 3].filter((q) => totals[q] === lo); };
