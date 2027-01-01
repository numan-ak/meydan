// Kits and clubs for Futbol: shirt colours and patterns, readable on a green pitch from above, and the eight
// fictional clubs of the cup. Pure, no DOM.

export type Pattern = "plain" | "stripes" | "hoops" | "sash" | "halves" | "yoke";
export interface Kit {
  /** shirt, the second colour (stripes, sash…), shorts, socks/trim, keeper's shirt */
  col: string; alt: string; shorts: string; trim: string; gk: string;
  pattern: Pattern;
  /** the number's colour on the shirt */
  ink: string;
  /** Turkish, English */
  name: [string, string];
}

export const KITS: Kit[] = [
  { col: "#3f8cff", alt: "#1d4fa8", shorts: "#f1f5ff", trim: "#173a78", gk: "#ffd23f", pattern: "plain", ink: "#ffffff", name: ["Gece mavisi", "Midnight blue"] },
  { col: "#ff6b5e", alt: "#ffffff", shorts: "#2b1416", trim: "#ffffff", gk: "#c39bff", pattern: "yoke", ink: "#2b1416", name: ["Mercan", "Coral"] },
  { col: "#ffc93c", alt: "#1a1a1a", shorts: "#1a1a1a", trim: "#1a1a1a", gk: "#4ad5ff", pattern: "stripes", ink: "#1a1a1a", name: ["Kehribar", "Amber"] },
  { col: "#f4f6fb", alt: "#243a7a", shorts: "#243a7a", trim: "#243a7a", gk: "#ff7a3d", pattern: "sash", ink: "#243a7a", name: ["Kar", "Snow"] },
  { col: "#a66bff", alt: "#5a2fb0", shorts: "#efe6ff", trim: "#3a1f73", gk: "#7dff8e", pattern: "halves", ink: "#ffffff", name: ["Menekşe", "Violet"] },
  { col: "#d9283c", alt: "#ffffff", shorts: "#ffffff", trim: "#8e1020", gk: "#2bd9c2", pattern: "stripes", ink: "#ffffff", name: ["Kızıl çizgi", "Crimson stripe"] },
  { col: "#1f232b", alt: "#f2c14e", shorts: "#1f232b", trim: "#f2c14e", gk: "#ff5fa2", pattern: "hoops", ink: "#f2c14e", name: ["Siyah altın", "Black and gold"] },
  { col: "#45d6ff", alt: "#0b5f86", shorts: "#0b3850", trim: "#ffffff", gk: "#ffb03d", pattern: "plain", ink: "#0b3850", name: ["Gök", "Sky"] },
];

const rgb = (hex: string): [number, number, number] => [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
/** How different two kits look (0 same … ~1.7 opposite). The second colour counts a little. */
export function kitDistance(a: number, b: number): number {
  const d = (x: string, y: string) => { const p = rgb(x), q = rgb(y); return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) / 255; };
  return d(KITS[a].col, KITS[b].col) + 0.25 * d(KITS[a].alt, KITS[b].alt) - (a === b ? 9 : 0);
}
/** The kit for an opponent: its own, unless it clashes with ours; then the most different one. */
export function awayKit(mine: number, theirs: number): number {
  if (theirs !== mine && kitDistance(mine, theirs) > 0.55) return theirs;
  let best = 0, bd = -1;
  for (let i = 0; i < KITS.length; i++) { const d = kitDistance(mine, i); if (i !== mine && d > bd) { bd = d; best = i; } }
  return best;
}

export interface Club { name: string; short: string; kit: number; rating: number }
/** Eight made-up clubs, named after winds and wild things; `rating` 0..1 sets how well their bots play. */
export const CLUBS: Club[] = [
  { name: "Poyraz", short: "POY", kit: 0, rating: 0.62 },
  { name: "Lodos", short: "LOD", kit: 1, rating: 0.5 },
  { name: "Anka", short: "ANK", kit: 2, rating: 0.78 },
  { name: "Çınar", short: "ÇIN", kit: 3, rating: 0.42 },
  { name: "Bora", short: "BOR", kit: 4, rating: 0.58 },
  { name: "Volkan", short: "VOL", kit: 5, rating: 0.7 },
  { name: "Gece", short: "GEC", kit: 6, rating: 0.34 },
  { name: "Dalga", short: "DAL", kit: 7, rating: 0.48 },
];
