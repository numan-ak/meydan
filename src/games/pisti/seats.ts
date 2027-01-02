// Seats around the felt for the 2–4 player card tables (Pişti and Pis Yedili).
// Positions are as in Batak: 0 bottom (this screen), 1 right, 2 top, 3 left. Play goes to the right.

export const SEAT_COL = ["var(--cyan)", "var(--mag)", "var(--lime)", "var(--orange)"];
const POS: Record<number, number[]> = { 2: [0, 2], 3: [0, 1, 3], 4: [0, 1, 2, 3] };
/** Where seat `seat` sits on the screen of seat `me` at an n-player table. */
export const posOf = (n: number, me: number, seat: number): number => (POS[n] ?? POS[4])[(((seat - me) % n) + n) % n];

/**
 * Online: which game seat each party seat plays. Humans take the first game seats in party order (the host
 * is always game seat 0); with fewer humans than seats, bots fill the rest. Returns party seat → game seat
 * (-1: that party seat watches) and the game seat → party seat map (-1: a bot).
 */
export function seatMap(n: number, humans: boolean[]): { toGame: number[]; toParty: number[] } {
  const toGame = humans.map(() => -1), toParty = Array(n).fill(-1);
  let g = 0;
  humans.forEach((hu, p) => { if (hu && g < n) { toGame[p] = g; toParty[g] = p; g++; } });
  return { toGame, toParty };
}
