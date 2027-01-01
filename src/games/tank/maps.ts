// Stage maps for Tank. A map is 13 × 13 tiles written as text; every tile is 2 × 2 cells, so bricks break
// half a tile at a time. The ten handcrafted stages are Meydan's own layouts; after them (and in endless
// mode) maps are generated from a seed, mirrored so both flanks play alike. Pure: no DOM.
import { seeded } from "../bomber/kit/rng";

export const TILES = 13, N = 26;
export const Cell = { Empty: 0, Brick: 1, Steel: 2, Water: 3, Bush: 4, Ice: 5 } as const;
export type Kind = "basic" | "fast" | "gunner" | "armour";
export const KINDS: Kind[] = ["basic", "fast", "gunner", "armour"];

/** Tiles (x, y) where tanks appear. Enemies at the top; players beside the base. */
export const ENEMY_SPAWNS: [number, number][] = [[6, 0], [12, 0], [0, 0]];
export const PLAYER_SPAWNS: [number, number][] = [[4, 12], [8, 12], [2, 12], [10, 12]];
export const VERSUS_SPAWNS: [number, number][] = [[0, 12], [12, 0], [12, 12], [0, 0]];
/** The base sits on tile (6, 12): cells 12-13 × 24-25. Its ring of bricks is a quarter tile thick. */
export const BASE = { x: 12, y: 24 };
export const RING: [number, number][] = [[11, 23], [12, 23], [13, 23], [14, 23], [11, 24], [11, 25], [14, 24], [14, 25]];

export interface StageDef {
  tr: string; en: string; map: string[]; mix: [number, number, number, number];
  /** titans that roll in mid-wave (boss stages) */
  boss?: number;
  /** a night stage: the arena is dark except around lights */
  night?: boolean;
}

// Legend: . empty  # brick  @ steel  ~ water  % bush  _ ice
//         l r u d  left / right / top / bottom half brick     L R U D  the same in steel
export const STAGES: StageDef[] = [
  {
    tr: "Isınma", en: "Warm-up", mix: [18, 2, 0, 0], map: [
      ".............",
      ".##.##.##.##.",
      ".##.##.##.##.",
      ".............",
      "..#..@.@..#..",
      "#.#.......#.#",
      "..#.%%%%%.#..",
      "....#...#....",
      ".##.#.~.#.##.",
      ".............",
      ".#.#..#..#.#.",
      ".#.#.....#.#.",
      ".#.#.....#.#.",
    ],
  },
  {
    tr: "Nehir", en: "River", mix: [14, 4, 0, 2], map: [
      ".............",
      ".#.#.#.#.#.#.",
      ".#.#.#.#.#.#.",
      ".#.#.#@#.#.#.",
      ".............",
      "~~~.~~~~~.~~~",
      "%%%.%%.%%.%%%",
      ".............",
      "@.##..#..##.@",
      "..##.###.##..",
      ".............",
      ".#..#...#..#.",
      "@#.#.....#.#@",
    ],
  },
  {
    tr: "Hisar", en: "Citadel", mix: [12, 4, 2, 2], map: [
      ".............",
      ".#.@.....@.#.",
      ".#.@.#.#.@.#.",
      "...#.#.#.#...",
      "@@.........@@",
      "...##%%%##...",
      ".#.#%@@@%#.#.",
      ".#.#%%%%%#.#.",
      "....##.##....",
      ".@.........@.",
      ".#.#.###.#.#.",
      ".#.#.....#.#.",
      "...#.....#...",
    ],
  },
  {
    tr: "Buz Gölü", en: "Frozen Lake", mix: [8, 6, 2, 4], map: [
      ".............",
      ".#.#.#.#.#.#.",
      "..___...___..",
      ".#_~_#.#_~_#.",
      "..___...___..",
      "@...........@",
      "..##_____##..",
      "%%#._____.#%%",
      "..##_____##..",
      ".............",
      ".#.#.@.@.#.#.",
      ".#.#.....#.#.",
      "...#.....#...",
    ],
  },
  {
    tr: "Demir Dev", en: "Iron Titan", mix: [12, 4, 2, 2], boss: 1, map: [
      ".............",
      ".#.#.....#.#.",
      ".#.#.@.@.#.#.",
      ".....#.#.....",
      "@.##.....##.@",
      "..#..%.%..#..",
      "..#.#...#.#..",
      "%...#.@.#...%",
      "%.#.......#.%",
      "..#.##.##.#..",
      ".............",
      ".#.#.....#.#.",
      "@#.#.....#.#@",
    ],
  },
  {
    tr: "Labirent", en: "Maze", mix: [6, 6, 4, 4], map: [
      ".............",
      ".lr.lr.lr.lr.",
      ".lr.lr.lr.lr.",
      ".....u.u.....",
      "##.##...##.##",
      "...d.@.@.d...",
      ".#.#.#.#.#.#.",
      ".#...#.#...#.",
      "uuu.uu.uu.uuu",
      "......%......",
      "%%.##.#.##.%%",
      "%%.#.....#.%%",
      "...#.....#...",
    ],
  },
  {
    tr: "Gece Baskını", en: "Night Raid", mix: [6, 8, 4, 2], night: true, map: [
      ".............",
      ".##.#.#.#.##.",
      ".##.#%#%#.##.",
      ".....%.%.....",
      "%%.@.....@.%%",
      "...#.###.#...",
      ".#.#.%.%.#.#.",
      ".#...%.%...#.",
      "...#.....#...",
      "%.##.#.#.##.%",
      "%...........%",
      ".#.#.....#.#.",
      ".#.#.....#.#.",
    ],
  },
  {
    tr: "Son Hat", en: "Last Line", mix: [4, 4, 6, 6], map: [
      ".............",
      ".@.#.#.#.#.@.",
      ".#.#.#~#.#.#.",
      ".#...#~#...#.",
      "...@..~..@...",
      "#.#.~~~~~.#.#",
      "%%.%.....%.%%",
      ".#.#.@@@.#.#.",
      ".#.#.#.#.#.#.",
      ".............",
      "@.##.#.#.##.@",
      "..#.......#..",
      ".#.#.....#.#.",
    ],
  },
  {
    tr: "Fırtına", en: "Storm Front", mix: [2, 10, 4, 4], map: [
      ".............",
      ".u#u#u.u#u#u.",
      ".............",
      "#.@__.#.__@.#",
      "..#.__#__.#..",
      "..#.......#..",
      "~~..#.@.#..~~",
      "....#...#....",
      ".##.__#__.##.",
      ".#.........#.",
      "...#.#.#.#...",
      ".#.#.....#.#.",
      "...#.....#...",
    ],
  },
  {
    tr: "İkiz Devler", en: "Twin Titans", mix: [4, 6, 5, 5], boss: 2, night: false, map: [
      ".............",
      ".@.##...##.@.",
      ".#.#.....#.#.",
      "...#.@.@.#...",
      "##.........##",
      "...%%#.#%%...",
      ".#.%%#.#%%.#.",
      ".#.........#.",
      "...##.~.##...",
      "@...........@",
      ".#.#.#.#.#.#.",
      ".#.#.....#.#.",
      "...#.....#...",
    ],
  },
];

const QUAD: Record<string, [number, number, number, number]> = {
  // which of the four cells (tl, tr, bl, br) a code fills
  ".": [0, 0, 0, 0], "#": [1, 1, 1, 1], "l": [1, 0, 1, 0], "r": [0, 1, 0, 1], "u": [1, 1, 0, 0], "d": [0, 0, 1, 1],
  "@": [1, 1, 1, 1], "L": [1, 0, 1, 0], "R": [0, 1, 0, 1], "U": [1, 1, 0, 0], "D": [0, 0, 1, 1],
  "~": [1, 1, 1, 1], "%": [1, 1, 1, 1], "_": [1, 1, 1, 1],
};
const MAT: Record<string, number> = {
  "#": Cell.Brick, l: Cell.Brick, r: Cell.Brick, u: Cell.Brick, d: Cell.Brick,
  "@": Cell.Steel, L: Cell.Steel, R: Cell.Steel, U: Cell.Steel, D: Cell.Steel,
  "~": Cell.Water, "%": Cell.Bush, "_": Cell.Ice, ".": Cell.Empty,
};

/** Turns a 13-line map into a 26 × 26 cell grid. `base` adds the brick ring around the base. */
export function parseMap(rows: string[], base = true): Uint8Array {
  const g = new Uint8Array(N * N);
  for (let ty = 0; ty < TILES; ty++) for (let tx = 0; tx < TILES; tx++) {
    const ch = rows[ty]?.[tx] ?? ".";
    const q = QUAD[ch] ?? QUAD["."], m = MAT[ch] ?? Cell.Empty;
    q.forEach((on, i) => { if (on) g[(ty * 2 + (i >> 1)) * N + tx * 2 + (i & 1)] = m; });
  }
  if (base) {
    for (let y = BASE.y; y < BASE.y + 2; y++) for (let x = BASE.x; x < BASE.x + 2; x++) g[y * N + x] = Cell.Empty;
    for (const [x, y] of RING) g[y * N + x] = Cell.Brick;
  }
  return g;
}

/** Can a tank (2 × 2 cells, top-left at x, y) stand here if bricks were shot away? */
const roomy = (g: Uint8Array, x: number, y: number) => {
  for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) { const c = g[(y + dy) * N + x + dx]; if (c === Cell.Steel || c === Cell.Water) return false; }
  return true;
};
/** Positions a tank can reach from (sx, sy), treating bricks as passable (they can be shot). */
export function reach(g: Uint8Array, sx: number, sy: number, block?: (x: number, y: number) => boolean): Uint8Array {
  const P = N - 1, seen = new Uint8Array(P * P);
  if (!roomy(g, sx, sy)) return seen;
  const q = [sy * P + sx]; seen[q[0]] = 1;
  for (let i = 0; i < q.length; i++) {
    const x = q[i] % P, y = (q[i] / P) | 0;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= P || ny >= P || seen[ny * P + nx] || !roomy(g, nx, ny) || block?.(nx, ny)) continue;
      seen[ny * P + nx] = 1; q.push(ny * P + nx);
    }
  }
  return seen;
}
const overlapsBase = (x: number, y: number) => x > BASE.x - 2 && x < BASE.x + 2 && y > BASE.y - 2 && y < BASE.y + 2;

/** Every spawn reaches every other spawn (and, with a base, the cells next to it). */
export function playable(g: Uint8Array, versus: boolean): boolean {
  const P = N - 1;
  const spawns = (versus ? VERSUS_SPAWNS : [...ENEMY_SPAWNS, ...PLAYER_SPAWNS]).map(([x, y]) => [x * 2, Math.min(P - 1, y * 2)]);
  const r = reach(g, spawns[0][0], spawns[0][1], versus ? undefined : overlapsBase);
  if (!spawns.every(([x, y]) => r[y * P + x])) return false;
  if (!versus && !r[22 * P + 12]) return false; // right above the base
  return true;
}

/**
 * A generated map: random clusters of bricks with a little steel, water, bushes and ice, mirrored left to
 * right (and top to bottom in versus). Retries with the next seed until every spawn connects.
 */
export function generate(seed: number, wave: number, versus = false): string[] {
  for (let attempt = 0; attempt < 40; attempt++) {
    const rnd = seeded(seed + attempt * 7919);
    const t: string[][] = Array.from({ length: TILES }, () => Array(TILES).fill("."));
    const put = (x: number, y: number, c: string) => {
      const pts = [[x, y], [TILES - 1 - x, y]];
      if (versus) pts.push([x, TILES - 1 - y], [TILES - 1 - x, TILES - 1 - y]);
      for (const [a, b] of pts) if (a >= 0 && b >= 0 && a < TILES && b < TILES) t[b][a] = c;
    };
    const hi = versus ? 7 : TILES;
    const steel = Math.min(0.16, 0.05 + wave * 0.01);
    // brick clusters
    for (let k = 0; k < (versus ? 8 : 12); k++) {
      const x = Math.floor(rnd() * 7), y = 1 + Math.floor(rnd() * (hi - 2)), w = 1 + Math.floor(rnd() * 2), h = 1 + Math.floor(rnd() * 2.6);
      const r = rnd(), c = r < steel ? "@" : r < steel + 0.12 ? ["l", "r", "u", "d"][Math.floor(rnd() * 4)] : "#";
      for (let dy = 0; dy < h; dy++) for (let dx = 0; dx < w; dx++) put(x + dx, y + dy, c);
    }
    // a feature: water pool, bush patch or ice field
    for (let k = 0; k < 3; k++) {
      const r = rnd(), c = r < 0.35 ? "~" : r < 0.75 ? "%" : "_";
      const x = 1 + Math.floor(rnd() * 5), y = 2 + Math.floor(rnd() * (hi - 4)), w = 1 + Math.floor(rnd() * 3), h = 1 + Math.floor(rnd() * 2);
      for (let dy = 0; dy < h; dy++) for (let dx = 0; dx < w; dx++) put(x + dx, y + dy, c);
    }
    // keep spawn tiles and the base surroundings clear
    const clear = (x: number, y: number) => { if (x >= 0 && y >= 0 && x < TILES && y < TILES) t[y][x] = "."; };
    if (versus) { for (const [x, y] of VERSUS_SPAWNS) clear(x, y); }
    else {
      for (const [x, y] of [...ENEMY_SPAWNS, ...PLAYER_SPAWNS]) clear(x, y);
      for (const [x, y] of [[5, 11], [6, 11], [7, 11], [5, 12], [6, 12], [7, 12]]) clear(x, y);
      t[0] = t[0].map((c) => (c === "~" || c === "@" ? "." : c));
    }
    const rows = t.map((r) => r.join(""));
    if (playable(parseMap(rows, !versus), versus)) return rows;
  }
  return STAGES[0].map.map((r) => r);
}

/** The 20 enemies of a wave, in spawn order. Generated waves get tougher with the wave number. */
export function waveMix(stage: number): [number, number, number, number] {
  if (stage < STAGES.length) return STAGES[stage].mix;
  const k = stage - STAGES.length;
  const armour = Math.min(9, 6 + Math.floor(k / 2)), gunner = Math.min(6, 5 + Math.floor(k / 3)), fast = Math.min(5, 4 + (k % 3));
  return [20 - armour - gunner - fast, fast, gunner, armour];
}
/** Boss titans and night for a stage number (handcrafted or generated) or an endless wave. */
export function stageTraits(stage: number, endless: boolean): { boss: number; night: boolean } {
  if (!endless && stage < STAGES.length) return { boss: STAGES[stage].boss ?? 0, night: !!STAGES[stage].night };
  const n = stage + 1;
  return { boss: n % 5 === 0 ? (n % 10 === 0 ? 2 : 1) : 0, night: n % 5 === 3 };
}
export function endlessMix(wave: number): [number, number, number, number] {
  const armour = Math.min(8, Math.floor(wave / 2)), gunner = Math.min(6, Math.floor((wave + 1) / 3)), fast = Math.min(6, 2 + Math.floor(wave / 2));
  return [Math.max(0, 20 - armour - gunner - fast), fast, gunner, armour];
}
export function order(mix: [number, number, number, number], rnd: () => number): Kind[] {
  const out: Kind[] = [];
  mix.forEach((n, i) => { for (let k = 0; k < n; k++) out.push(KINDS[i]); });
  // shuffle, but keep the toughest tanks out of the first three so a stage eases in
  for (let i = out.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [out[i], out[j]] = [out[j], out[i]]; }
  for (let i = 0; i < 3; i++) if (out[i] === "armour") { const j = out.findIndex((k, n) => n >= 3 && k !== "armour"); if (j > 0) [out[i], out[j]] = [out[j], out[i]]; }
  return out;
}
