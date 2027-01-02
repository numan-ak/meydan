// The solver: a depth-first search with a transposition table over canonical positions.
//
// Klondike ("thoughtful" solitaire: it sees the face-down cards):
//  - compound talon moves: every card the stock/waste cycle can bring to the top (after d draws) is one edge,
//    "draw d times, then play that card", so the search never wanders through the stock card by card;
//  - provably safe moves home are made at once (a card whose two opposite-colour cards one lower are already
//    home can never be needed in the tableau), so they never branch;
//  - positions are hashed order-free over the piles (the same piles in other columns are the same position);
//  - nothing else is pruned, so when the search runs out of positions before its budget the deal is PROVEN
//    unwinnable from there.
// Spider: the same search with a few standard prunings (no splitting a same-suit run onto another suit, no
// lateral moves between equal builds), so it can prove a win but only reports "not found" when it runs dry.
// Children are tried best first by a position score (cards home, cards revealed, empty piles, same-suit order).
import {
  F0, WASTE, apply, fits, hidden, home, isRed, legalMoves, movable, nextSafe, rankOf, rng, suitOf, top, total, won, type Card, type Move, type St,
} from "./engine";

export interface Edge { m: Move[]; auto: Move[] }
export type Status = "win" | "lose" | "unknown";
export interface Prog { nodes: number; depth: number; best: number; ms: number }
export interface SolveResult {
  status: Status;
  /** the winning line, edge by edge (main moves, then the safe moves home that followed) */
  edges: Edge[];
  nodes: number;
  ms: number;
  /** most cards home seen in any position */
  best: number;
  /** primitive moves in the line */
  len: number;
  /** the first move towards the best position seen */
  lead?: Move | null;
  leadSc?: number;
}
export interface SolveOpts { nodes?: number; ms?: number; progress?: (p: Prog) => void; every?: number; /** Klondike: also run the complete search (to prove a loss) */ prove?: boolean }

// ----- canonical position hash (two 32-bit halves; piles combined order-free)
function mix(h: number, v: number): number {
  h = Math.imul(h ^ v, 0x9e3779b1);
  return (h ^ (h >>> 15)) >>> 0;
}
export function key(s: St): number {
  let A = 0, B = 0;
  for (let p = 0; p < s.t.length; p++) {
    const pile = s.t[p];
    let a = 0x811c9dc5 ^ s.down[p], b = 0x2545f491 ^ (s.down[p] * 131);
    for (let i = 0; i < pile.length; i++) { a = mix(a, pile[i] + 1); b = mix(b, pile[i] * 7 + 3); }
    A = (A + a) >>> 0; B = (B + Math.imul(b, 0x85ebca6b)) >>> 0;
  }
  let c = 0x27d4eb2f;
  if (s.kind === "k" && s.draw === 1) {
    // draw 1 with unlimited redeals: every talon card can be reached from any point of the cycle, so only the
    // cyclic order matters (waste bottom→top, then stock top→bottom), not where the cycle stands now
    for (const x of s.waste) c = mix(c, x + 11);
    for (let i = s.stock.length - 1; i >= 0; i--) c = mix(c, s.stock[i] + 11);
  } else {
    for (const x of s.stock) c = mix(c, x + 11);
    c = mix(c, 999);
    for (const x of s.waste) c = mix(c, x + 211);
  }
  for (const x of s.f) c = mix(c, x + 401);
  c = mix(c, s.runs.length);
  B = (B ^ c) >>> 0;
  return A * 2097152 + (B & 0x1fffff);
}

// ----- position score (higher is better), used to order children
/** stockW: Spider's worth of each undealt card (the solver barely minds dealing; a player should deal late). */
export function score(s: St, stockW = -0.05): number {
  const N = s.t.length;
  let sc = home(s) * (s.kind === "k" ? 12 : 9) - hidden(s) * 6;
  let empty = 0;
  for (let p = 0; p < N; p++) {
    const pile = s.t[p];
    if (!pile.length) { empty++; continue; }
    // face-down cards deep under long piles are harder to reach
    if (s.down[p]) sc -= (pile.length - s.down[p]) * 0.4;
    if (s.kind === "s") {
      for (let i = s.down[p] + 1; i < pile.length; i++) {
        const a = pile[i - 1], b = pile[i];
        if (rankOf(a) === rankOf(b) + 1) sc += suitOf(s, a) === suitOf(s, b) ? (s.suits === 4 ? 4 : 2.2) : (s.suits === 4 ? 0.4 : 0.6);
      }
    } else if (rankOf(pile[0]) === 12 && s.down[p] === 0) sc += 1.5; // a king at the bottom
  }
  sc += empty * (s.kind === "k" ? 1 : 5);
  if (s.kind === "s") sc += s.stock.length * stockW;
  return sc;
}

/** Klondike: every card the talon can bring to the top, with the draws needed (0 = on top now). */
export function talon(s: St): { c: Card; d: number }[] {
  const out: { c: Card; d: number }[] = [];
  const total = s.stock.length + s.waste.length;
  if (!total) return out;
  const seen = new Set<Card>();
  let stock = s.stock.slice(), waste = s.waste.slice();
  const w0 = waste.length;
  for (let d = 0; d <= 2 * total + 4; d++) {
    if (d > 0) {
      if (stock.length) { const k = Math.min(s.draw, stock.length); for (let i = 0; i < k; i++) waste.push(stock.pop()!); }
      else { stock = waste.reverse(); waste = []; }
      if (waste.length === w0 && stock.length + waste.length === total && d > 1 && out.length && seen.size >= total) break;
    }
    const c = top(waste);
    if (c !== undefined && !seen.has(c)) { seen.add(c); out.push({ c, d }); }
    if (seen.size >= total) break;
  }
  return out;
}

/** Klondike: cards that could be moved right now (run heads in the tableau, the talon, foundation tops). */
function reachable(s: St): Set<Card> {
  const out = new Set<Card>();
  for (let p = 0; p < s.t.length; p++) for (let i = s.down[p]; i < s.t[p].length; i++) out.add(s.t[p][i]);
  for (const { c } of talon(s)) out.add(c);
  for (let su = 0; su < 4; su++) if (s.f[su]) out.add(su * 13 + s.f[su] - 1);
  return out;
}

/** The edges (compound moves) from a position. */
export function edges(s: St, prune = true): Move[][] {
  const out: Move[][] = [];
  const N = s.t.length;
  if (s.kind === "k") {
    // tableau → home
    for (let a = 0; a < N; a++) {
      const c = top(s.t[a]);
      if (c !== undefined && s.t[a].length > s.down[a] && s.f[suitOf(s, c)] === rankOf(c)) out.push([{ k: "mv", a, b: F0 + suitOf(s, c), n: 1 }]);
    }
    // talon → home / tableau
    for (const { c, d } of talon(s)) {
      const draws: Move[] = Array.from({ length: d }, () => ({ k: "draw" }));
      if (s.f[suitOf(s, c)] === rankOf(c)) out.push([...draws, { k: "mv", a: WASTE, b: F0 + suitOf(s, c), n: 1 }]);
      let emptyDone = false;
      for (let b = 0; b < N; b++) {
        if (!fits(s, c, b)) continue;
        if (!s.t[b].length) { if (emptyDone) continue; emptyDone = true; }
        out.push([...draws, { k: "mv", a: WASTE, b, n: 1 }]);
      }
    }
    // tableau → tableau (pruned: the whole face-up run, or part of it when the card it uncovers can go home
    // or its twin — same rank and colour — can come and take the place)
    const avail = prune ? reachable(s) : null;
    for (let a = 0; a < N; a++) {
      const up = movable(s, a), L = s.t[a].length;
      for (let n = 1; n <= up; n++) {
        const c = s.t[a][L - n];
        if (avail && n < up) {
          const x = s.t[a][L - n - 1];
          const twin = (suitOf(s, c) ^ 3) * 13 + rankOf(c); // ♠0↔♣3, ♥1↔♦2
          if (s.f[suitOf(s, x)] !== rankOf(x) && !avail.has(twin)) continue;
        }
        let emptyDone = false;
        for (let b = 0; b < N; b++) {
          if (b === a || !fits(s, c, b)) continue;
          if (!s.t[b].length) {
            if (n === L || emptyDone) continue; // the whole pile to another empty pile changes nothing
            emptyDone = true;
          }
          out.push([{ k: "mv", a, b, n }]);
        }
      }
    }
    // home → tableau (pruned: only when a card that could go on it is within reach)
    const av2 = prune ? reachable(s) : null;
    for (let su = 0; su < 4; su++) {
      if (!s.f[su]) continue;
      const c = su * 13 + s.f[su] - 1;
      if (av2 && rankOf(c) > 0) {
        const r = rankOf(c) - 1, opp = isRed(su) ? [0, 3] : [1, 2];
        if (!av2.has(opp[0] * 13 + r) && !av2.has(opp[1] * 13 + r)) continue;
      }
      let emptyDone = false;
      for (let b = 0; b < N; b++) {
        if (!fits(s, c, b)) continue;
        if (!s.t[b].length) { if (emptyDone) continue; emptyDone = true; }
        out.push([{ k: "mv", a: F0 + su, b, n: 1 }]);
      }
    }
    return out;
  }
  // Spider
  for (let a = 0; a < N; a++) {
    const L = movable(s, a), len = s.t[a].length;
    if (!L) continue;
    const under = len - L - 1 >= s.down[a] ? s.t[a][len - L - 1] : -1; // a face-up card the run sits on
    for (let n = 1; n <= L; n++) {
      const c = s.t[a][len - n];
      let emptyDone = false;
      for (let b = 0; b < N; b++) {
        if (b === a) continue;
        const t = top(s.t[b]);
        if (t === undefined) {
          if (emptyDone || n === len) continue;
          if (prune && n !== L) continue;
          emptyDone = true;
          out.push([{ k: "mv", a, b, n }]);
          continue;
        }
        if (rankOf(t) !== rankOf(c) + 1) continue;
        const same = suitOf(s, t) === suitOf(s, c);
        if (prune) {
          if (n < L && !same) continue; // don't split a run onto another suit
          if (n === L && !same && under >= 0 && rankOf(under) === rankOf(c) + 1) continue; // lateral
        }
        out.push([{ k: "mv", a, b, n }]);
      }
    }
  }
  if (s.stock.length && s.t.every((p) => p.length)) out.push([{ k: "deal" }]);
  return out;
}

function applyAll(s: St, ms: Move[]): St { for (const m of ms) s = apply(s, m).s; return s; }
function autoHome(s: St): { s: St; auto: Move[] } {
  const auto: Move[] = [];
  for (let m = nextSafe(s); m; m = nextSafe(s)) { s = apply(s, m).s; auto.push(m); }
  return { s, auto };
}

/**
 * Searches for a win from s. Klondike: first the pruned search (fast at finding wins); if it runs dry and
 * `prove` is set, the complete search with what is left of the budget, which can prove a loss.
 */
/** Lines longer than this are cut (a real win is far shorter; Spider can otherwise wander forever). */
const MAX_DEPTH = 700;

export function solve(s0: St, o: SolveOpts = {}): SolveResult {
  const maxNodes = o.nodes ?? 200000;
  // Searches like this are heavy-tailed: one early wrong turn can hide a win under a huge subtree. So the
  // pruned search runs as a series of short restarts with a growing budget and a little (seeded, so the
  // result is the same on every device) noise in the move order; the last share of the budget goes to the
  // complete search when a proof is wanted.
  const share = s0.kind === "k" && o.prove ? 0.5 : 1;
  const r = rng(0x5eed);
  let used = 0, ms = 0, best = 0, last: SolveResult | null = null;
  for (let i = 0; used < maxNodes * share - 50; i++) {
    const b = Math.min(Math.round(maxNodes * share) - used, i === 0 ? Math.max(2000, maxNodes * 0.15) : 1500 * Math.pow(1.5, i));
    const res = search(s0, true, o, Math.round(b), used, ms, i === 0 ? 0 : 0.6 + i * 0.25, r);
    used += res.nodes; ms += res.ms; best = Math.max(best, res.best);
    last = res;
    if (res.status === "win" || !res.nodes || (o.ms !== undefined && ms >= o.ms)) break;
    if (!res.aborted) break; // the pruned space ran dry
  }
  if (last && last.status === "win") { const e = shorten(s0, last.edges); return { ...last, edges: e, len: e.reduce((a, x) => a + x.m.length + x.auto.length, 0), nodes: used, ms, best }; }
  if (s0.kind === "k" && o.prove && (o.ms === undefined || ms < o.ms)) {
    const b = search(s0, false, o, maxNodes - used, used, ms, 0, r);
    return { ...b, nodes: used + b.nodes, ms: ms + b.ms, best: Math.max(best, b.best) };
  }
  return { status: "unknown", edges: [], nodes: used, ms, best, len: 0 };
}

function search(s0: St, prune: boolean, o: SolveOpts, maxNodes: number, base: number, ms0: number, noise: number, rnd: () => number, ban?: number[], sw = -0.05): SolveResult & { aborted: boolean } {
  const maxMs = (o.ms ?? 1e9) - ms0, every = o.every ?? 1000;
  const t0 = Date.now();
  const tt = new Set<number>(ban);
  let nodes = 0, best = 0, aborted = false, depth = 0, cut = false;
  const path: Edge[] = [];

  const start = autoHome(s0);
  const rootAuto = start.auto;
  let leadSc = ban ? -Infinity : score(start.s, sw) + 0.05, lead: Move | null = rootAuto[0] ?? null;

  function dfs(s: St): boolean {
    if (won(s)) { best = total(s); return true; }
    const k = key(s);
    if (tt.has(k)) return false;
    tt.add(k);
    nodes++;
    const hm = home(s);
    if (hm > best) best = hm;
    if (path.length) {
      const sc = score(s, sw) - path.length * 0.01;
      if (sc > leadSc) { leadSc = sc; lead = rootAuto[0] ?? path[0].m[0] ?? path[0].auto[0] ?? null; }
    }
    if (nodes % every === 0) {
      o.progress?.({ nodes: base + nodes, depth: path.length, best, ms: ms0 + Date.now() - t0 });
      if (Date.now() - t0 > maxMs) aborted = true;
    }
    if (nodes >= maxNodes) aborted = true;
    if (aborted) return false;
    if (path.length >= MAX_DEPTH) { cut = true; tt.delete(k); return false; }
    const kids: { e: Edge; s: St; sc: number }[] = [];
    for (const m of edges(s, prune)) {
      let c = applyAll(s, m);
      const a = autoHome(c);
      c = a.s;
      const draws = m.length - 1;
      kids.push({ e: { m, auto: a.auto }, s: c, sc: score(c, sw) - draws * 0.02 + (m[m.length - 1].k === "deal" ? -3 : 0) + (noise ? (rnd() - 0.5) * noise * 8 : 0) });
    }
    kids.sort((x, y) => y.sc - x.sc);
    for (const kd of kids) {
      path.push(kd.e);
      if (path.length > depth) depth = path.length;
      if (dfs(kd.s)) return true;
      path.pop();
      if (aborted) return false;
    }
    return false;
  }
  const ok = dfs(start.s);
  const edgesOut = ok ? (rootAuto.length ? [{ m: [], auto: rootAuto }, ...path] : path.slice()) : [];
  const len = edgesOut.reduce((a, e) => a + e.m.length + e.auto.length, 0);
  const status: Status = ok ? "win" : aborted || prune || cut ? "unknown" : "lose";
  o.progress?.({ nodes: base + nodes, depth, best, ms: ms0 + Date.now() - t0 });
  if (ok) lead = flat(edgesOut)[0] ?? null;
  return { status, edges: edgesOut, nodes, ms: Date.now() - t0, best, len, aborted, lead, leadSc };
}

/**
 * A short look-ahead. Klondike: one budget-limited depth-first search; the first move towards the best position
 * it saw (or towards a win). Spider, whose reversible moves make one search circle near the start: every move
 * gets an equal share of the budget for a search below it (never back to here), and is worth the best position
 * or win found there. The easy and normal players use it on deals of the cards they can't see.
 */
const PLAY_SW = 0.5;
export function probe(s: St, nodes: number, prune = true): { win: boolean; lead: Move | null; sc: number; nodes: number } {
  if (s.kind === "k") {
    const r = search(s, prune, {}, nodes, 0, 0, 0, Math.random);
    return { win: r.status === "win", lead: r.lead ?? null, sc: r.leadSc ?? 0, nodes: r.nodes };
  }
  const kids = edges(s, prune);
  if (!kids.length) return { win: false, lead: null, sc: -Infinity, nodes: 0 };
  const per = Math.max(8, Math.floor(nodes / kids.length));
  const ban = [key(s)];
  let best: Move | null = null, bestV = -Infinity, win = false, used = 0;
  for (const e of kids) {
    const c = applyAll(s, e);
    const here = score(c, PLAY_SW);
    let v: number;
    if (won(c)) v = 1e6;
    else {
      const r = search(c, prune, {}, per, 0, 0, 0, Math.random, ban, PLAY_SW);
      used += r.nodes;
      v = r.status === "win" ? 1e5 - r.len : Math.max(here, r.leadSc ?? -Infinity);
    }
    v += here * 0.01;
    if (v > bestV) { bestV = v; best = e[0] ?? null; win = v >= 1e4; }
  }
  return { win, lead: best, sc: bestV, nodes: used };
}

export const flat = (es: Edge[]): Move[] => es.flatMap((e) => [...e.m, ...e.auto]);

/** The exact position (pile order and talon position count). */
function exact(s: St): string {
  return s.t.map((p, i) => s.down[i] + ":" + p.join(",")).join("|") + "/" + s.stock.join(",") + "/" + s.waste.join(",");
}
/**
 * Cuts detours out of a found line: from each position, if one edge reaches a position that the line only
 * reaches later, jump there. A depth-first search wanders; this makes its lines look like a player's.
 */
export function shorten(s0: St, es: Edge[]): Edge[] {
  for (let pass = 0; pass < 3; pass++) {
    const states: St[] = [s0];
    let s = s0;
    for (const e of es) { s = applyAll(applyAll(s, e.m), e.auto); states.push(s); }
    const at = new Map<string, number>();
    states.forEach((x, i) => at.set(exact(x), i));
    const out: Edge[] = [];
    let i = 0, changed = false;
    while (i < es.length) {
      let bestJ = i + 1, bestE = es[i];
      if (es[i].m.length) for (const m of edges(states[i], false)) {
        let c: St;
        try { c = applyAll(states[i], m); } catch { continue; }
        const a = autoHome(c);
        const j = at.get(exact(a.s)) ?? at.get(exact(c));
        if (j !== undefined && j > bestJ) { bestJ = j; bestE = at.get(exact(a.s)) === j ? { m, auto: a.auto } : { m, auto: [] }; }
      }
      if (bestJ > i + 1) changed = true;
      out.push(bestE);
      i = bestJ;
    }
    es = out;
    if (!changed) break;
  }
  return es;
}

// ----- what a fair player cannot see, and dealing it again at random (determinization)

/** The cards a fair player hasn't seen: face-down tableau cards, and the stock until it has been turned once (Spider: all of it). */
export function unseen(s: St): Card[] {
  const out: Card[] = [];
  for (let p = 0; p < s.t.length; p++) for (let i = 0; i < s.down[p]; i++) out.push(s.t[p][i]);
  if (s.kind === "s" || s.passes === 0) out.push(...s.stock);
  return out;
}
/** The same position with the unseen cards shuffled among their places. */
export function determinize(s: St, r: () => number): St {
  const cards = unseen(s);
  for (let i = cards.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [cards[i], cards[j]] = [cards[j], cards[i]]; }
  const t = s.t.map((p) => p.slice());
  let k = 0;
  for (let p = 0; p < t.length; p++) for (let i = 0; i < s.down[p]; i++) t[p][i] = cards[k++];
  const stock = s.kind === "s" || s.passes === 0 ? s.stock.map(() => cards[k++]) : s.stock.slice();
  return { ...s, t, stock, down: s.down.slice(), waste: s.waste.slice(), f: s.f.slice(), runs: s.runs.slice() };
}

// ----- the three players
export type Level = "easy" | "normal" | "hard";
export interface Cand { m: Move; wins: number; sc: number; label?: string }
export interface Choice {
  /** the move to make now (null: nothing sensible left) */
  m: Move | null;
  cands: Cand[];
  samples: number;
  solved: number;
  nodes: number;
  ms: number;
  /** hard: the whole line, when it proved a win */
  line?: Move[];
  status?: Status;
}

const same = (a: Move, b: Move) => a.k === b.k && (a.k !== "mv" || (b.k === "mv" && a.a === b.a && a.b === b.b && a.n === b.n));

/** A quick score for one primitive move from what's visible (easy AI, fallbacks). */
export function moveScore(s: St, m: Move): number {
  if (m.k === "draw") return s.stock.length ? -1 : -3;
  if (m.k === "deal") return -6;
  const after = apply(s, m).s;
  let sc = score(after, PLAY_SW) - score(s, PLAY_SW);
  if (m.a >= F0 && m.a < F0 + 4) sc -= 8; // taking a card back from home is rarely right
  if (m.a === WASTE && m.b < s.t.length) sc += 1.5; // a talon card into play: the stock gets thinner
  if (s.kind === "k" && m.a < s.t.length && m.b < s.t.length && m.n < s.t[m.a].length - s.down[m.a]) sc -= 1; // splitting a build
  if (s.kind === "s" && m.a < s.t.length && m.b < s.t.length) {
    const c = s.t[m.a][s.t[m.a].length - m.n], t = top(s.t[m.b]);
    if (t !== undefined && suitOf(s, t) === suitOf(s, c)) sc += 2;
    if (t === undefined) sc -= 3;
  }
  return sc;
}

/**
 * Chooses a move.
 *  easy: the best-looking single move from what's visible, never going back to a position it has seen;
 *  normal: fair Monte Carlo: deals the unseen cards `samples` times, solves each deal with a small budget, and
 *          plays the first move that wins in most of them;
 *  hard: sees everything and solves the real deal; follows the winning line.
 */
export function choose(s: St, level: Level, seed: number, seenKeys: number[] = [], progress?: (p: Prog) => void): Choice {
  const t0 = Date.now();
  const visited = new Set(seenKeys);
  const fresh = (m: Move) => { if (m.k !== "mv") return true; try { return !visited.has(key(apply(s, m).s)); } catch { return false; } };
  let prims = primitive(s).filter(fresh);
  // nothing new among the sensible moves: any legal move to a position not seen yet (e.g. filling an empty
  // Spider column so the stock can be dealt)
  if (!prims.some((m) => m.k === "mv") && !prims.some((m) => m.k === "deal")) prims = [...prims, ...legalMoves(s).filter((m) => m.k === "mv" && fresh(m))];
  const greedy = (): Cand[] => prims.map((m) => ({ m, wins: 0, sc: moveScore(s, m) })).sort((a, b) => b.sc - a.sc);
  if (level === "hard") {
    const r = solve(s, { nodes: s.kind === "k" ? 300000 : 200000, ms: 5000, progress });
    if (r.status === "win") {
      const line = flat(r.edges);
      return { m: line[0] ?? null, cands: [{ m: line[0], wins: 1, sc: 0 }], samples: 1, solved: 1, nodes: r.nodes, ms: Date.now() - t0, line, status: "win" };
    }
    const fb = choose(s, "normal", seed, seenKeys, progress);
    return { ...fb, status: r.status, nodes: fb.nodes + r.nodes };
  }
  // easy: one guess at the unseen cards and a glance ahead; normal: many guesses and a longer look
  const r = rng(seed);
  const easy = level === "easy";
  const samples = easy ? 1 : s.kind === "k" ? 8 : 6;
  const budget = easy ? (s.kind === "k" ? 40 : 150) : s.kind === "k" ? 1500 : 800;
  const tally: Cand[] = [];
  let solved = 0, nodes = 0;
  for (let i = 0; i < samples; i++) {
    const d = determinize(s, r);
    const res = probe(d, budget);
    nodes += res.nodes;
    // only unseen cards were changed, so the first move is legal in the real deal too
    const m = res.lead;
    if (!m || !prims.some((p) => same(p, m))) continue;
    if (res.win) solved++;
    let c = tally.find((x) => same(x.m, m));
    if (!c) { c = { m, wins: 0, sc: 0 }; tally.push(c); }
    c.wins += res.win ? 3 : 1;
    progress?.({ nodes, depth: i + 1, best: solved, ms: Date.now() - t0 });
  }
  const g = greedy();
  for (const c of tally) c.sc = g.find((x) => same(x.m, c.m))?.sc ?? 0;
  tally.sort((a, b) => b.wins - a.wins || b.sc - a.sc);
  const cands = [...tally, ...g.filter((x) => !tally.some((t) => same(t.m, x.m)))].slice(0, 6);
  let m: Move | null = tally[0]?.m ?? null;
  if (!m) {
    m = g[0]?.m ?? null;
    if (m && m.k === "mv" && g[0].sc < 0.5) { const d = g.find((c) => c.m.k === "draw" || c.m.k === "deal"); if (d) m = d.m; }
  }
  return { m, cands, samples, solved, nodes, ms: Date.now() - t0 };
}

/** Primitive moves worth considering (no pointless whole-pile shuffles between empty piles). */
export function primitive(s: St): Move[] {
  const out: Move[] = [];
  for (const e of edges(s, s.kind === "s")) {
    const m = e[0];
    if (!out.some((x) => same(x, m))) out.push(m);
  }
  if (s.kind === "k" && (s.stock.length || s.waste.length) && !out.some((m) => m.k === "draw")) out.push({ k: "draw" });
  return out;
}

