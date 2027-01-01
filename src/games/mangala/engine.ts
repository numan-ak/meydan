// Mangala, the Turkish mancala, with the rules used in Turkish school and federation tournaments (MEB / Türkiye
// Akıl ve Zekâ Oyunları turnuva kuralları):
// - 2 × 6 pits with 4 stones each, one store (hazine) per player; 48 stones in all.
// - A move takes every stone of one of your pits and sows them counterclockwise, one per pit, the first one back
//   into the pit it came from. A single stone goes to the next pit. Your own store is sown, the opponent's skipped.
// - Last stone in your store: you move again.
// - Last stone makes an opponent pit even (2, 4, 6…): you take all of that pit.
// - Last stone lands in an EMPTY pit of yours: you take it together with the stones in the pit opposite. If the
//   opposite pit is empty the stone just stays there (nothing is taken) and the turn passes.
// - As soon as one row is empty after a move, the game ends: the player whose row is empty takes every stone still
//   left on the other row. Most stones in the store wins; 24–24 is a draw.
//
// Board layout (absolute indices): 0..5 = side 0's pits (left to right from side 0's seat), 6 = side 0's store,
// 7..12 = side 1's pits, 13 = side 1's store. Sowing runs upwards through the indices. The pit opposite i is 12 - i.

export type Side = 0 | 1;
export type Board = number[] | Uint8Array;

export const PITS = 6;
export const START = 4;
export const STORE = (s: Side): number => (s === 0 ? 6 : 13);
export const BASE = (s: Side): number => (s === 0 ? 0 : 7);
export const opposite = (i: number): number => 12 - i;
export const ownerOf = (i: number): Side => (i < 7 ? 0 : 1);

/** Sowing events, for the view's animation and the move log. */
export type Ev =
  | { k: "pick"; pit: number; n: number }
  | { k: "drop"; pit: number }
  | { k: "extra" }
  | { k: "even"; pit: number; n: number }
  | { k: "empty"; pit: number; opp: number; n: number }
  | { k: "lone"; pit: number }
  | { k: "end"; taker: Side; pits: number[]; n: number };

/** Flags returned by sow(). */
export const EXTRA = 1, OVER = 2, CAPTURE = 4;

/**
 * Plays `pit` for `side` on `b` in place. Returns EXTRA when the same side moves again, OVER when the game has ended
 * (the end sweep is already applied), CAPTURE when something was taken. The caller checks the pit is legal.
 */
export function sow(b: Board, side: Side, pit: number, ev?: Ev[]): number {
  const own = STORE(side), skip = STORE((1 - side) as Side);
  let n = b[pit], pos = pit, flags = 0;
  b[pit] = 0;
  ev?.push({ k: "pick", pit, n });
  if (n === 1) {
    pos = pit + 1;
    if (pos === skip) pos = (pos + 1) % 14;
    b[pos]++;
    ev?.push({ k: "drop", pit: pos });
  } else {
    b[pit]++;
    ev?.push({ k: "drop", pit });
    n--;
    while (n > 0) {
      pos = (pos + 1) % 14;
      if (pos === skip) pos = (pos + 1) % 14;
      b[pos]++;
      ev?.push({ k: "drop", pit: pos });
      n--;
    }
  }
  if (pos === own) { flags |= EXTRA; ev?.push({ k: "extra" }); }
  else if (pos !== skip && ownerOf(pos) !== side) {
    if (b[pos] % 2 === 0) {
      const got = b[pos];
      b[own] += got; b[pos] = 0; flags |= CAPTURE;
      ev?.push({ k: "even", pit: pos, n: got });
    }
  } else if (b[pos] === 1) {
    // The last stone fell into an empty pit of ours (a pit we passed earlier holds 2 or more).
    const o = opposite(pos);
    if (b[o] > 0) {
      const got = b[o] + 1;
      b[own] += got; b[o] = 0; b[pos] = 0; flags |= CAPTURE;
      ev?.push({ k: "empty", pit: pos, opp: o, n: got });
    } else ev?.push({ k: "lone", pit: pos });
  }
  // End of the game: the side whose row is empty takes what is left on the other row.
  let a = 0, c = 0;
  for (let i = 0; i < 6; i++) { a += b[i]; c += b[7 + i]; }
  if (a === 0 || c === 0) {
    flags |= OVER;
    flags &= ~EXTRA;
    const taker: Side = a === 0 ? 0 : 1;
    const from = BASE((1 - taker) as Side), pits: number[] = [];
    let got = 0;
    for (let i = from; i < from + 6; i++) if (b[i]) { got += b[i]; pits.push(i); b[i] = 0; }
    b[STORE(taker)] += got;
    ev?.push({ k: "end", taker, pits, n: got });
  }
  return flags;
}

export interface MState { b: number[]; turn: Side; over: boolean; first: Side; moves: number[] }

export function start(first: Side = 0): MState {
  const b = Array(14).fill(START);
  b[6] = 0; b[13] = 0;
  return { b, turn: first, over: false, first, moves: [] };
}
export const clone = (s: MState): MState => ({ b: s.b.slice(), turn: s.turn, over: s.over, first: s.first, moves: s.moves.slice() });

export function legal(s: MState): number[] {
  if (s.over) return [];
  const out: number[] = [];
  for (let i = BASE(s.turn); i < BASE(s.turn) + 6; i++) if (s.b[i] > 0) out.push(i);
  return out;
}
export const canPlay = (s: MState, pit: number): boolean => !s.over && pit >= BASE(s.turn) && pit < BASE(s.turn) + 6 && s.b[pit] > 0;

/** Plays a move on the state and returns its events. */
export function play(s: MState, pit: number): { ev: Ev[]; flags: number; side: Side } {
  const ev: Ev[] = [];
  const side = s.turn;
  const flags = sow(s.b, side, pit, ev);
  s.moves.push(pit);
  if (flags & OVER) s.over = true;
  else if (!(flags & EXTRA)) s.turn = (1 - s.turn) as Side;
  return { ev, flags, side };
}

/** Rebuilds a game from its move list; illegal moves are ignored. */
export function replay(first: Side, moves: number[]): MState {
  const s = start(first);
  for (const m of moves) if (canPlay(s, m)) play(s, m);
  return s;
}

/** 1 or 0 = that side won, -1 = draw, null = still playing. */
export function winner(s: MState): Side | -1 | null {
  if (!s.over) return null;
  return s.b[6] === s.b[13] ? -1 : s.b[6] > s.b[13] ? 0 : 1;
}

/** "3" = the third pit from that player's left. */
export const pitName = (i: number): string => String((i % 7) + 1);
