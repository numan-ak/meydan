// Generic Monte Carlo Tree Search (UCT). It needs no evaluation function:
// it plays thousands of random games and grows a tree towards moves that win.
// On top of plain UCT it is an "MCTS-Solver": once a move is proven to win (or every reply loses),
// that result travels up the tree, so the search never misses a forced win it has seen and never
// walks into a forced loss when another move exists.

export interface MctsGame<S, M> {
  moves(s: S): M[];
  play(s: S, m: M): S; // returns a new state
  toMove(s: S): number; // 1 or -1
  /** 1 or -1 for a winner, 0 for a draw, null while the game is running. */
  winner(s: S): number | null;
  /** Fast random playout to the end; returns the winner (1, -1 or 0). */
  rollout(s: S): number;
}

interface Node<M> {
  move: M | null; parent: Node<M> | null; children: Node<M>[]; untried: M[]; visits: number; wins: number;
  /** The player who made the move into this node. */
  player: number;
  /** Game-theoretic value for `player`: 1 proven win, -1 proven loss, 0 unknown (or a draw). */
  proven: number;
}

/** `proven`: 1 = this move wins by force, -1 = it loses by force, 0 = not proven. */
export interface MctsStat<M> { move: M; visits: number; winRate: number; proven?: number }
export interface MctsResult<M> { best: M; stats: MctsStat<M>[]; iterations: number; ms: number; depth: number; proven?: number }

export function mcts<S, M>(game: MctsGame<S, M>, root: S, opts: { ms: number; maxIter?: number; c?: number; solver?: boolean }, progress?: (r: MctsResult<M>) => void): MctsResult<M> {
  const t0 = performance.now();
  const C = opts.c ?? 1.4;
  const solver = opts.solver ?? true;
  const mk = (s: S, move: M | null, parent: Node<M> | null): Node<M> => {
    const w = game.winner(s), player = -game.toMove(s);
    return { move, parent, children: [], untried: w === null ? game.moves(s) : [], visits: 0, wins: 0, player, proven: solver && w !== null && w !== 0 ? (w === player ? 1 : -1) : 0 };
  };
  const rootNode = mk(root, null, null);
  let iter = 0, maxDepth = 0, lastReport = t0;
  const summary = (): MctsResult<M> => {
    const stats = rootNode.children.map((c) => ({ move: c.move as M, visits: c.visits, winRate: c.proven ? (c.proven > 0 ? 1 : 0) : c.visits ? c.wins / c.visits : 0, proven: c.proven }))
      .sort((a, b) => (a.proven === 1) !== (b.proven === 1) ? (a.proven === 1 ? -1 : 1) : (a.proven === -1) !== (b.proven === -1) ? (a.proven === -1 ? 1 : -1) : b.visits - a.visits);
    return { best: stats[0]?.move as M, stats, iterations: iter, ms: Math.round(performance.now() - t0), depth: maxDepth, proven: -rootNode.proven };
  };
  /** After a child's value changed, see whether `n` is now proven (from the view of n.player). */
  const settle = (n: Node<M>) => {
    if (n.proven) return;
    let allLose = !n.untried.length && n.children.length > 0;
    for (const ch of n.children) {
      if (ch.proven === 1) { n.proven = -1; return; } // the side to move here has a winning reply
      if (ch.proven !== -1) allLose = false;
    }
    if (allLose) n.proven = 1; // every reply loses for the side to move
  };
  while (performance.now() - t0 < opts.ms && (!opts.maxIter || iter < opts.maxIter) && !rootNode.proven) {
    let node = rootNode, s = root, depth = 0;
    // 1. selection: skip moves already proven to lose; take a proven win at once
    while (!node.untried.length && node.children.length && !node.proven) {
      const logN = Math.log(node.visits);
      let best: Node<M> | null = null, bestV = -Infinity;
      for (const ch of node.children) {
        if (ch.proven === 1) { best = ch; break; }
        if (ch.proven === -1) continue;
        const v = ch.wins / ch.visits + C * Math.sqrt(logN / ch.visits);
        if (v > bestV) { bestV = v; best = ch; }
      }
      if (!best) break; // everything proven: settle() will mark this node
      node = best;
      s = game.play(s, node.move as M);
      depth++;
    }
    // 2. expansion
    if (node.untried.length && !node.proven) {
      const i = Math.floor(Math.random() * node.untried.length);
      const m = node.untried.splice(i, 1)[0];
      s = game.play(s, m);
      const child = mk(s, m, node);
      node.children.push(child);
      node = child;
      depth++;
    }
    maxDepth = Math.max(maxDepth, depth);
    // 3. simulation (a proven node needs none)
    const w = node.proven ? (node.proven > 0 ? node.player : -node.player) : game.winner(s) ?? game.rollout(s);
    if (solver) settle(node);
    // 4. backpropagation: each node scores from the view of the player who moved into it
    for (let n: Node<M> | null = node; n; n = n.parent) {
      n.visits++;
      if (w === n.player) n.wins += 1;
      else if (w === 0) n.wins += 0.5;
      if (solver && n.parent) settle(n.parent);
    }
    iter++;
    if (progress && performance.now() - lastReport > 90) { lastReport = performance.now(); progress(summary()); }
  }
  return summary();
}
