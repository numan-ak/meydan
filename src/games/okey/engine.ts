// Okey, the Turkish rummy tile game (standard rules, not 101). Pure: no DOM.
//
// Tiles are numbered 0..105: 0..51 and 52..103 are the two copies of the 52 faces (colour × 1–13),
// 104 and 105 are the two false jokers. A face ("kind") is colour*13 + (number-1); the false joker's kind is 52.
// The indicator (gösterge) is turned up; the okey (wild) is the next number in its colour (13 → 1).
// Real okey tiles are wild; a false joker plays as the okey's face value.
//
// Runs: three or more consecutive numbers of one colour. The 1 may sit below the 2 or above the 13
// (12-13-1 is a run), but a run never wraps through it: 13-1-2 is not a run.
// Sets: the same number in three or four different colours.
// Pairs (çift): seven pairs of identical tiles; an okey pairs with anything.

export type Tile = number;
export const TILES = 106;
export const FALSE_KIND = 52;
export const COLORS = 4;

export const kindOf = (t: Tile): number => (t >= 104 ? FALSE_KIND : t % 52);
export const colorOf = (k: number): number => Math.floor(k / 13);
export const numOf = (k: number): number => (k % 13) + 1;
export const kindAt = (c: number, n: number): number => c * 13 + (((n - 1) % 13 + 13) % 13);
/** The okey's face for a given indicator face. */
export const okeyOf = (indicatorKind: number): number => kindAt(colorOf(indicatorKind), numOf(indicatorKind) + 1);
/** The face a tile plays as in this hand: false jokers become the okey's face; real okeys return -1 (wild). */
export const faceOf = (t: Tile, okey: number): number => {
  const k = kindOf(t);
  if (k === okey) return -1;
  return k === FALSE_KIND ? okey : k;
};

/** Hand as counts of faces plus a number of wild okeys. */
export interface Counts { c: number[]; w: number }
export function toCounts(tiles: Tile[], okey: number): Counts {
  const c = new Array(52).fill(0);
  let w = 0;
  for (const t of tiles) {
    const f = faceOf(t, okey);
    if (f < 0) w++; else c[f]++;
  }
  return { c, w };
}

/** One meld: faces it shows, with a flag where an okey stands in. */
export interface Meld { type: "run" | "set"; faces: number[]; wild: boolean[] }

// ----- the solver -----
// Finds the arrangement covering the most tiles with melds. A hand of 14 tiles wins when all 14 are covered.
// Search: take the lowest face still in hand; it is either left over, or the lowest real tile of a run or set.
// For runs, positions 1..14 per colour, where 14 is the 1 played high (12-13-1); a run holding position 1
// can't hold position 14. A real tile is always used when present (an okey could only take its place).

interface Solved { cov: number; melds: Meld[] }

const POW3: number[] = [];
for (let i = 0, p = 1; i < 26; i++, p *= 3) POW3.push(p);
/** Best coverage from a state depends only on the counts and the number of okeys, so it is cached across calls. */
const CACHE = new Map<string, number>();

/** Does face f have another tile that could share a meld with it (same colour within two, or same number)? */
function hasPartner(c: number[], f: number): boolean {
  const col = colorOf(f), n = numOf(f);
  for (let oc = 0; oc < 4; oc++) if (oc !== col && c[kindAt(oc, n)]) return true;
  for (const d of [-2, -1, 1, 2]) {
    const p = n + d;
    if (n === 1) { if ((p >= 2 && p <= 3) || p === -1 || p === 0) { if (p >= 2 && c[kindAt(col, p)]) return true; } }
    else if (p >= 1 && p <= 14 && c[kindAt(col, p)]) return true;
  }
  if (n === 1 && (c[kindAt(col, 13)] || c[kindAt(col, 12)])) return true;
  return false;
}

export function solve(cnt: Counts, withMelds = true): Solved {
  const c = cnt.c.slice();
  let w = cnt.w;
  // With fewer than two okeys a tile with no partner can never be in a meld: set it aside.
  if (w < 2) {
    let changed = true;
    while (changed) {
      changed = false;
      for (let f = 0; f < 52; f++) if (c[f] && !hasPartner(c, f)) { c[f] = 0; changed = true; }
    }
  }
  if (CACHE.size > 400000) CACHE.clear();
  const memo = CACHE;
  let h1 = 0, h2 = 0;
  for (let i = 0; i < 52; i++) { if (i < 26) h1 += c[i] * POW3[i]; else h2 += c[i] * POW3[i - 26]; }
  const dec = (i: number) => { c[i]--; if (i < 26) h1 -= POW3[i]; else h2 -= POW3[i - 26]; };
  const inc = (i: number) => { c[i]++; if (i < 26) h1 += POW3[i]; else h2 += POW3[i - 26]; };
  const key = () => (h1 * 3 + w) + "_" + h2;
  // returns best coverage from current state
  function go(): number {
    let i = 0;
    while (i < 52 && c[i] === 0) i++;
    if (i === 52) return 0;
    const k = key();
    const m = memo.get(k);
    if (m !== undefined) return m;
    let best = 0;
    // a) leave this tile over
    dec(i); best = go(); inc(i);
    // b) melds
    forMelds(i, (used, wildsUsed, size) => {
      for (const u of used) dec(u);
      w -= wildsUsed;
      const v = size + go();
      for (const u of used) inc(u);
      w += wildsUsed;
      if (v > best) best = v;
    });
    memo.set(k, best);
    return best;
  }
  /** Calls f for every meld whose lowest real face is i (given the counts now). */
  function forMelds(i: number, f: (used: number[], wildsUsed: number, size: number, meld: Meld) => void) {
    const col = colorOf(i), n = numOf(i);
    // runs. pos(p) → face at run position p (14 = the 1).
    const face = (p: number) => kindAt(col, p);
    const tryRun = (s: number, fixedTop: number | null) => {
      // positions s..e. For fixedTop (1 played high) the run must end at 14 and include tile i there.
      const used: number[] = [], wl: boolean[] = [], faces: number[] = [];
      let wu = 0;
      const take = (p: number): boolean => {
        const fc = face(p);
        if (c[fc] > 0) { used.push(fc); faces.push(fc); wl.push(false); return true; }
        if (wu < w) { wu++; faces.push(fc); wl.push(true); return true; }
        return false;
      };
      if (fixedTop !== null) {
        // run s..13 then 14 = tile i (a 1). Positions s..13 are higher faces than i; take them in order.
        for (let p = s; p <= 13; p++) if (!take(p)) return;
        used.push(i); faces.push(i); wl.push(false);
        f(used, wu, faces.length, { type: "run", faces, wild: wl });
        return;
      }
      // positions s..n-1 are wild (lower faces are all gone), then n is tile i
      for (let p = s; p < n; p++) { if (wu >= w) return; wu++; faces.push(face(p)); wl.push(true); }
      used.push(i); faces.push(i); wl.push(false);
      const maxE = s === 1 ? 13 : 14;
      for (let e = n + 1; e <= maxE; e++) {
        if (!take(e)) return;
        if (faces.length >= 3) f(used.slice(), wu, faces.length, { type: "run", faces: faces.slice(), wild: wl.slice() });
      }
    };
    if (n === 1) {
      tryRun(1, null);
      for (let s = 12; s >= 2; s--) tryRun(s, 14);
    } else {
      for (let s = Math.max(1, n - w); s <= n; s++) tryRun(s, null);
    }
    // sets: tile i plus 2 or 3 other colours, each real if present, else an okey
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
      if (ok) f(used, wu, faces.length, { type: "set", faces, wild: wl });
    }
  }
  const cov = go();
  if (!withMelds) return { cov, melds: [] };
  // reconstruct one best arrangement
  const melds: Meld[] = [];
  let need = cov;
  const rebuild = (): void => {
    let i = 0;
    while (i < 52 && c[i] === 0) i++;
    if (i === 52 || need === 0) return;
    // try melds first so the arrangement shows them
    let done = false;
    forMelds(i, (used, wu, size, meld) => {
      if (done) return;
      for (const u of used) dec(u);
      w -= wu;
      const v = size + go();
      if (v === need) { done = true; melds.push(meld); need -= size; rebuild(); }
      else { for (const u of used) inc(u); w += wu; }
    });
    if (done) return;
    dec(i); rebuild();
  };
  rebuild();
  return { cov, melds };
}

/** Max tiles covered by melds (fast path, no arrangement). */
export function coverage(cnt: Counts): number { return solve(cnt, false).cov; }

/** Number of pairs for the seven-pairs win. */
export function pairCount(cnt: Counts): number {
  let p = 0, singles = 0;
  for (const x of cnt.c) { p += Math.floor(x / 2); singles += x % 2; }
  const w1 = Math.min(cnt.w, singles);
  return p + w1 + Math.floor((cnt.w - w1) / 2);
}

export type WinKind = "" | "run" | "pairs";
/** Is this 14-tile hand a winning hand? Prefers "pairs" when both apply (it scores more). */
export function winKind(tiles: Tile[], okey: number): WinKind {
  if (tiles.length !== 14) return "";
  const cnt = toCounts(tiles, okey);
  if (pairCount(cnt) >= 7) return "pairs";
  return coverage(cnt) === 14 ? "run" : "";
}

/** For a 15-tile rack: the discards that leave a winning 14. */
export function finishes(rack: Tile[], okey: number): { tile: Tile; kind: WinKind }[] {
  const out: { tile: Tile; kind: WinKind }[] = [];
  const seen = new Set<number>();
  for (const t of rack) {
    const key = kindOf(t);
    if (seen.has(key)) continue;
    seen.add(key);
    const k = winKind(rack.filter((x) => x !== t), okey);
    if (k) for (const u of rack) if (kindOf(u) === key) out.push({ tile: u, kind: k });
  }
  return out;
}

/** Arrange tiles into melds (as tile ids) and leftovers, for sorting the rack and the end-of-hand reveal. */
export function arrange(tiles: Tile[], okey: number): { melds: Tile[][]; rest: Tile[]; cov: number } {
  const r = solve(toCounts(tiles, okey));
  const pool = tiles.slice();
  const takeFace = (f: number): Tile => {
    let j = pool.findIndex((t) => faceOf(t, okey) === f && kindOf(t) !== FALSE_KIND);
    if (j < 0) j = pool.findIndex((t) => faceOf(t, okey) === f);
    return pool.splice(j, 1)[0];
  };
  const takeWild = (): Tile => pool.splice(pool.findIndex((t) => faceOf(t, okey) < 0), 1)[0];
  const melds = r.melds.map((m) => m.faces.map((f, i) => (m.wild[i] ? takeWild() : takeFace(f))));
  return { melds, rest: sortTiles(pool, okey), cov: r.cov };
}

/** Pairs arrangement: identical pairs, singles paired with okeys, then the rest. */
export function arrangePairs(tiles: Tile[], okey: number): { pairs: Tile[][]; rest: Tile[] } {
  const pool = sortTiles(tiles, okey);
  const wild = pool.filter((t) => faceOf(t, okey) < 0);
  const real = pool.filter((t) => faceOf(t, okey) >= 0);
  const pairs: Tile[][] = [];
  const singles: Tile[] = [];
  for (let i = 0; i < real.length; i++) {
    if (i + 1 < real.length && faceOf(real[i], okey) === faceOf(real[i + 1], okey)) { pairs.push([real[i], real[i + 1]]); i++; }
    else singles.push(real[i]);
  }
  while (wild.length && singles.length) pairs.push([singles.shift()!, wild.shift()!]);
  while (wild.length >= 2) pairs.push([wild.shift()!, wild.shift()!]);
  return { pairs, rest: [...singles, ...wild] };
}

export function sortTiles(tiles: Tile[], okey: number): Tile[] {
  const v = (t: Tile) => { const f = faceOf(t, okey); return f < 0 ? 1000 : f; };
  return tiles.slice().sort((a, b) => v(a) - v(b) || a - b);
}

// ----- the round -----

export type Phase = "draw" | "discard" | "over";
export type Ev =
  | { s: number; t: "pile" ; left: Tile | -1 } // drew from the pile; the left neighbour's top tile that was passed over
  | { s: number; t: "take"; k: Tile }        // took the left neighbour's discard
  | { s: number; t: "drop"; k: Tile }        // discarded
  | { s: number; t: "show"; k: Tile }        // showed the indicator's twin
  | { s: number; t: "end"; k: Tile; win: WinKind; okey: boolean }; // finished

export interface Result {
  winner: number; // -1: the pile ran out
  kind: WinKind;
  okeyDiscard: boolean;
  finishTile: Tile;
  /** points each seat loses this hand (positive = loss) */
  loss: number[];
  racks: Tile[][];
}

export interface Round {
  racks: Tile[][];
  pile: Tile[];
  indicator: Tile;
  okey: number;
  discards: Tile[][]; // discards[s]: tiles seat s threw (top is last)
  turn: number;
  phase: Phase;
  first: number;
  /** seat has made its first discard */
  played: boolean[];
  showed: number; // seat that showed the indicator, or -1
  log: Ev[];
  result: Result | null;
}

export const next = (s: number): number => (s + 1) % 4;
export const leftOf = (s: number): number => (s + 3) % 4;

/** Deals a round. rng in [0,1). The first player gets 15 tiles and opens by discarding. */
export function deal(first: number, rng: () => number): Round {
  const all = Array.from({ length: TILES }, (_, i) => i);
  for (let i = all.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [all[i], all[j]] = [all[j], all[i]]; }
  // the indicator can't be a false joker
  const ii = all.findIndex((t) => kindOf(t) !== FALSE_KIND);
  const indicator = all.splice(ii, 1)[0];
  const racks: Tile[][] = [[], [], [], []];
  for (let k = 0; k < 4; k++) {
    const s = (first + k) % 4;
    racks[s] = all.splice(0, s === first ? 15 : 14);
  }
  return {
    racks, pile: all, indicator, okey: okeyOf(kindOf(indicator)),
    discards: [[], [], [], []], turn: first, phase: "discard", first,
    played: [false, false, false, false], showed: -1, log: [], result: null,
  };
}

/** The top of the pile the seat may take from (its left neighbour's discards). */
export const leftTop = (r: Round, s: number): Tile | -1 => { const d = r.discards[leftOf(s)]; return d.length ? d[d.length - 1] : -1; };

/** Can this seat show the indicator's twin now? (Before its first discard, holding the same face.) */
export function canShow(r: Round, s: number): Tile | -1 {
  if (r.phase === "over" || r.showed >= 0 || r.played[s] || r.turn !== s) return -1;
  const k = kindOf(r.indicator);
  return r.racks[s].find((t) => kindOf(t) === k) ?? -1;
}

export type Act = { a: "pile" } | { a: "left" } | { a: "drop"; t: Tile } | { a: "finish"; t: Tile } | { a: "show" };

/** Points a hand costs every other player. */
export function handLoss(kind: WinKind, okeyDiscard: boolean): number {
  return (kind === "pairs" ? 4 : 2) * (okeyDiscard ? 2 : 1);
}
export const SHOW_LOSS = 1;
export const START_POINTS = 20;

/** Applies an action for seat s; returns an error string or "" on success. Mutates r. */
export function act(r: Round, s: number, x: Act): string {
  if (r.phase === "over") return "over";
  if (x.a === "show") {
    const t = canShow(r, s);
    if (t < 0) return "noshow";
    r.showed = s;
    r.log.push({ s, t: "show", k: t });
    return "";
  }
  if (r.turn !== s) return "turn";
  const rack = r.racks[s];
  if (x.a === "pile" || x.a === "left") {
    if (r.phase !== "draw") return "phase";
    if (x.a === "pile") {
      if (!r.pile.length) return "empty";
      const lt = leftTop(r, s);
      rack.push(r.pile.shift()!);
      r.log.push({ s, t: "pile", left: lt });
    } else {
      const d = r.discards[leftOf(s)];
      if (!d.length) return "noleft";
      const k = d.pop()!;
      rack.push(k);
      r.log.push({ s, t: "take", k });
    }
    r.phase = "discard";
    return "";
  }
  if (r.phase !== "discard") return "phase";
  const i = rack.indexOf(x.t);
  if (i < 0) return "notile";
  if (x.a === "finish") {
    const rest = rack.filter((t) => t !== x.t);
    const win = winKind(rest, r.okey);
    if (!win) return "nowin";
    rack.splice(i, 1);
    const okeyDiscard = kindOf(x.t) === r.okey;
    const loss = [0, 1, 2, 3].map((p) => (p === s ? 0 : handLoss(win, okeyDiscard)));
    r.result = { winner: s, kind: win, okeyDiscard, finishTile: x.t, loss, racks: r.racks.map((q) => q.slice()) };
    r.phase = "over";
    r.played[s] = true;
    r.log.push({ s, t: "end", k: x.t, win, okey: okeyDiscard });
    return "";
  }
  rack.splice(i, 1);
  r.discards[s].push(x.t);
  r.played[s] = true;
  r.log.push({ s, t: "drop", k: x.t });
  r.turn = next(s);
  r.phase = "draw";
  if (!r.pile.length) {
    // the pile is used up: the hand ends without a winner
    r.phase = "over";
    r.result = { winner: -1, kind: "", okeyDiscard: false, finishTile: -1, loss: [0, 0, 0, 0], racks: r.racks.map((q) => q.slice()) };
  }
  return "";
}

/** Points each seat loses from showing the indicator this round. */
export const showLoss = (r: Round): number[] => [0, 1, 2, 3].map((p) => (r.showed >= 0 && p !== r.showed ? SHOW_LOSS : 0));

export interface Match { scores: number[]; round: number; first: number; start: number; history: { loss: number[]; winner: number; kind: WinKind; okey: boolean; show: number }[] }
/** A new match; everyone starts with `start` points (20 is the usual table; 10 is a short match, 30 a long one). */
export const newMatch = (first = 0, start = START_POINTS): Match => ({ scores: [start, start, start, start], round: 1, first, start, history: [] });
/** Books a finished round into the match; returns true when the match is over (someone at zero or below). */
export function book(m: Match, r: Round): boolean {
  const res = r.result!;
  const sl = showLoss(r);
  const loss = res.loss.map((x, i) => x + sl[i]);
  m.scores = m.scores.map((v, i) => v - loss[i]);
  m.history.push({ loss, winner: res.winner, kind: res.kind, okey: res.okeyDiscard, show: r.showed });
  m.round++;
  m.first = next(m.first);
  return m.scores.some((v) => v <= 0);
}
