// Tanks: everything drawn in code. Terrain themes, the cached ground (floor, water, ice, bricks and steel with
// depth and cast shadows), the bush canopy, tank sprites (hull and turret apart, so the gun can recoil), and
// the soft sprites used for light, fire and smoke. Static art is painted once into offscreen layers; a hit only
// repaints the cells around it.
import { Cell, N } from "./engine";

export const C = 24, AW = N * C;

export interface Theme {
  id: "field" | "desert" | "snow" | "foundry" | "night";
  floor: [string, string]; speck: [string, string]; seam: string;
  brick: [string, string, string]; mortar: string; steel: [string, string, string];
  water: [string, string]; foam: string; ice: [string, string];
  bush: [string, string, string]; shadow: string; vignette: number;
}
const T = (t: Theme) => t;
export const THEMES: Record<Theme["id"], Theme> = {
  field: T({ id: "field", floor: ["#1b1f1a", "#191d18"], speck: ["rgba(190,210,160,.05)", "rgba(0,0,0,.18)"], seam: "rgba(255,255,255,.025)",
    brick: ["#a4512f", "#c46a42", "#6e3019"], mortar: "#3a1a10", steel: ["#8e98b3", "#c7cfe2", "#4a5270"],
    water: ["#0b2a40", "#134a66"], foam: "rgba(170,235,255,.35)", ice: ["#3d5878", "#56789c"], bush: ["#1c5a33", "#27743f", "#52a862"], shadow: "rgba(0,0,0,.38)", vignette: 0.3 }),
  desert: T({ id: "desert", floor: ["#2b2418", "#282116"], speck: ["rgba(255,220,160,.06)", "rgba(0,0,0,.16)"], seam: "rgba(255,230,190,.025)",
    brick: ["#b0623a", "#d4834f", "#743820"], mortar: "#452414", steel: ["#979aa8", "#d3d5de", "#555a6c"],
    water: ["#103446", "#1d5a70"], foam: "rgba(200,240,255,.35)", ice: ["#4a6078", "#6c86a2"], bush: ["#3e5a22", "#56772c", "#8cad4a"], shadow: "rgba(20,8,0,.36)", vignette: 0.28 }),
  snow: T({ id: "snow", floor: ["#273240", "#25303d"], speck: ["rgba(230,245,255,.07)", "rgba(0,10,30,.16)"], seam: "rgba(255,255,255,.035)",
    brick: ["#9c5a44", "#bf7a60", "#62301f"], mortar: "#3b2019", steel: ["#9aa6c2", "#dfe7f6", "#56617e"],
    water: ["#0c2c44", "#175070"], foam: "rgba(225,245,255,.45)", ice: ["#4f7399", "#7fa6cc"], bush: ["#24513f", "#2f6a52", "#8fc4b0"], shadow: "rgba(0,8,30,.34)", vignette: 0.26 }),
  foundry: T({ id: "foundry", floor: ["#1a1920", "#18171e"], speck: ["rgba(200,190,255,.04)", "rgba(0,0,0,.2)"], seam: "rgba(255,255,255,.04)",
    brick: ["#8f4a34", "#b0654a", "#5c2818"], mortar: "#301610", steel: ["#858ca6", "#c1c7da", "#434a63"],
    water: ["#2a1a0c", "#6a3010"], foam: "rgba(255,170,80,.45)", ice: ["#3a4a66", "#5a6e90"], bush: ["#24402e", "#2f5a3c", "#6a9a70"], shadow: "rgba(0,0,0,.42)", vignette: 0.34 }),
  night: T({ id: "night", floor: ["#161b22", "#141920"], speck: ["rgba(160,190,255,.05)", "rgba(0,0,0,.2)"], seam: "rgba(255,255,255,.03)",
    brick: ["#964b30", "#b86644", "#602a17"], mortar: "#331810", steel: ["#8690ad", "#c4cde2", "#444c6a"],
    water: ["#081e30", "#103c58"], foam: "rgba(160,220,255,.35)", ice: ["#355070", "#4e6e92"], bush: ["#173f2c", "#1f5a3a", "#4a8a5c"], shadow: "rgba(0,0,0,.4)", vignette: 0.3 }),
};
/** The terrain of each handcrafted stage, then a rotation for generated ones. */
const STAGE_THEME: Theme["id"][] = ["field", "field", "desert", "snow", "foundry", "field", "night", "desert", "snow", "foundry"];
export function themeFor(stage: number, endless: boolean, versus: boolean, night: boolean, boss: number): Theme {
  if (night) return THEMES.night;
  if (versus) return THEMES[(["field", "desert", "snow", "foundry"] as const)[stage % 4]];
  if (boss) return THEMES.foundry;
  if (!endless && stage < STAGE_THEME.length) return THEMES[STAGE_THEME[stage]];
  return THEMES[(["field", "desert", "snow", "field"] as const)[stage % 4]];
}

/** A stable pseudo-random number for a cell and a salt. */
const hash = (x: number, y: number, k = 0) => {
  let n = (x * 374761393 + y * 668265263 + k * 2147483647) | 0;
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
};

export function layer(wd: number, ht: number, dpr: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(wd * dpr)); c.height = Math.max(1, Math.round(ht * dpr));
  const x = c.getContext("2d")!;
  x.setTransform(dpr, 0, 0, dpr, 0, 0);
  return [c, x];
}

const solid = (c: number) => c === Cell.Brick || c === Cell.Steel;

// ---------------------------------------------------------------- ground
export class Ground {
  readonly cv: HTMLCanvasElement; readonly x: CanvasRenderingContext2D;
  readonly bushCv: HTMLCanvasElement; readonly bx: CanvasRenderingContext2D;
  theme: Theme = THEMES.field;
  water = new Path2D(); ice: number[] = []; hasWater = false;
  private grid = new Uint8Array(N * N);
  constructor(readonly dpr: number) {
    [this.cv, this.x] = layer(AW, AW, dpr);
    [this.bushCv, this.bx] = layer(AW, AW, dpr);
  }
  private at(x: number, y: number) { return x < 0 || y < 0 || x >= N || y >= N ? -1 : this.grid[y * N + x]; }

  /** Paints everything for a new map. */
  build(grid: Uint8Array, theme: Theme): void {
    this.theme = theme;
    this.grid = grid.slice();
    this.x.clearRect(0, 0, AW, AW);
    this.region(0, 0, N - 1, N - 1);
    this.bx.clearRect(0, 0, AW, AW);
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) if (this.grid[y * N + x] === Cell.Bush) this.bush(x, y);
    this.water = new Path2D(); this.ice = []; this.hasWater = false;
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const c = this.grid[y * N + x];
      if (c === Cell.Water) { this.water.rect(x * C, y * C, C, C); this.hasWater = true; }
      if (c === Cell.Ice) this.ice.push(y * N + x);
    }
  }
  /** Repaints the cells that changed; returns the cells where a brick or steel block just broke. */
  update(grid: Uint8Array): number[] {
    const broke: number[] = [];
    let x0 = N, y0 = N, x1 = -1, y1 = -1;
    for (let i = 0; i < grid.length; i++) {
      if (grid[i] === this.grid[i]) continue;
      const cx = i % N, cy = (i / N) | 0;
      if (solid(this.grid[i]) && !solid(grid[i])) broke.push(i);
      this.grid[i] = grid[i];
      x0 = Math.min(x0, cx); y0 = Math.min(y0, cy); x1 = Math.max(x1, cx); y1 = Math.max(y1, cy);
    }
    if (x1 >= 0) this.region(Math.max(0, x0 - 1), Math.max(0, y0 - 1), Math.min(N - 1, x1 + 1), Math.min(N - 1, y1 + 1));
    return broke;
  }

  /** Repaints a block of cells in three passes: floor, shadows, blocks. Neighbours are drawn too, clipped. */
  private region(x0: number, y0: number, x1: number, y1: number): void {
    const g = this.x;
    g.save();
    g.beginPath(); g.rect(x0 * C, y0 * C, (x1 - x0 + 1) * C, (y1 - y0 + 1) * C); g.clip();
    g.clearRect(x0 * C, y0 * C, (x1 - x0 + 1) * C, (y1 - y0 + 1) * C);
    const ax = Math.max(0, x0 - 1), ay = Math.max(0, y0 - 1), bx = Math.min(N - 1, x1 + 1), by = Math.min(N - 1, y1 + 1);
    for (let y = ay; y <= by; y++) for (let x = ax; x <= bx; x++) this.floor(x, y);
    for (let y = ay; y <= by; y++) for (let x = ax; x <= bx; x++) this.low(x, y);
    for (let y = ay; y <= by; y++) for (let x = ax; x <= bx; x++) this.shadow(x, y);
    for (let y = ay; y <= by; y++) for (let x = ax; x <= bx; x++) this.block(x, y);
    // one light over the whole field: warm from the top left, cooler toward the bottom right
    const lg = g.createLinearGradient(0, 0, AW, AW);
    lg.addColorStop(0, "rgba(255,236,200,.06)"); lg.addColorStop(0.55, "rgba(0,0,0,0)"); lg.addColorStop(1, "rgba(0,6,30,.14)");
    g.fillStyle = lg; g.fillRect(x0 * C, y0 * C, (x1 - x0 + 1) * C, (y1 - y0 + 1) * C);
    // the vignette, so the edges sit back
    const v = g.createRadialGradient(AW / 2, AW / 2, AW * 0.32, AW / 2, AW / 2, AW * 0.74);
    v.addColorStop(0, "rgba(0,0,0,0)"); v.addColorStop(1, `rgba(0,0,0,${this.theme.vignette})`);
    g.fillStyle = v; g.fillRect(x0 * C, y0 * C, (x1 - x0 + 1) * C, (y1 - y0 + 1) * C);
    g.restore();
  }
  private floor(cx: number, cy: number): void {
    const g = this.x, t = this.theme, px = cx * C, py = cy * C;
    g.fillStyle = t.floor[((cx >> 1) + (cy >> 1)) & 1]; g.fillRect(px, py, C, C);
    // broad, soft variation in tone, so the floor doesn't read as a flat checkerboard
    const tone = hash(cx >> 2, cy >> 2, 11) - 0.5;
    g.fillStyle = tone > 0 ? `rgba(255,255,255,${(tone * 0.05).toFixed(3)})` : `rgba(0,0,0,${(-tone * 0.12).toFixed(3)})`; g.fillRect(px, py, C, C);
    // grit
    for (let k = 0; k < 7; k++) {
      const r = hash(cx, cy, k);
      g.fillStyle = t.speck[k & 1];
      const s = 1 + ((r * 7) | 0) % 2;
      g.fillRect(px + ((r * 977) % C | 0), py + ((r * 613) % C | 0), s, s);
    }
    if (t.id === "foundry") {
      // riveted deck plates, one per tile
      g.fillStyle = t.seam;
      if (cx % 2 === 0) g.fillRect(px, py, 1, C);
      if (cy % 2 === 0) g.fillRect(px, py, C, 1);
      if (cx % 2 === 0 && cy % 2 === 0) { g.fillStyle = "rgba(255,255,255,.07)"; g.fillRect(px + 3, py + 3, 1.5, 1.5); }
    } else {
      if (cx % 2 === 0) { g.fillStyle = t.seam; g.fillRect(px, py, 1, C); }
      if (cy % 2 === 0) { g.fillStyle = t.seam; g.fillRect(px, py, C, 1); }
      // small details: tufts of grass, cracks in sand, drifts of snow
      const d = hash(cx, cy, 17);
      if (d < 0.09) {
        const ox = px + 4 + hash(cx, cy, 18) * 14, oy = py + 6 + hash(cx, cy, 19) * 12;
        if (t.id === "field" || t.id === "night") { g.strokeStyle = "rgba(120,170,90,.22)"; g.lineWidth = 1; g.beginPath(); g.moveTo(ox, oy + 4); g.lineTo(ox - 2, oy); g.moveTo(ox + 1, oy + 4); g.lineTo(ox + 1, oy - 1); g.moveTo(ox + 2, oy + 4); g.lineTo(ox + 4, oy + 1); g.stroke(); }
        else if (t.id === "desert") { g.strokeStyle = "rgba(0,0,0,.22)"; g.lineWidth = 0.8; g.beginPath(); g.moveTo(ox - 4, oy); g.lineTo(ox, oy + 2); g.lineTo(ox + 5, oy + 1); g.moveTo(ox, oy + 2); g.lineTo(ox + 1, oy + 5); g.stroke(); }
        else if (t.id === "snow") { g.fillStyle = "rgba(235,245,255,.12)"; g.beginPath(); g.ellipse(ox, oy, 6, 2.5, 0, 0, Math.PI * 2); g.fill(); }
      }
      // a few larger patches of wear
      if (hash(cx >> 1, cy >> 1, 9) < 0.18 && ((cx + cy) & 1) === 0) { g.fillStyle = "rgba(0,0,0,.08)"; g.beginPath(); g.ellipse(px + C / 2, py + C / 2, 11, 7, hash(cx, cy, 3) * 3, 0, Math.PI * 2); g.fill(); }
    }
  }
  /** Water and ice sit on the floor; shadows fall over them. */
  private low(cx: number, cy: number): void {
    const g = this.x, t = this.theme, c = this.at(cx, cy), px = cx * C, py = cy * C;
    if (c === Cell.Water) {
      const gr = g.createLinearGradient(px, py, px, py + C);
      gr.addColorStop(0, t.water[0]); gr.addColorStop(1, t.water[1]);
      g.fillStyle = gr; g.fillRect(px, py, C, C);
      // banks: a dark lip under land, foam where water meets it
      const land = (x: number, y: number) => { const v = this.at(x, y); return v !== Cell.Water && v !== -1; };
      g.fillStyle = "rgba(0,0,0,.35)";
      if (land(cx, cy - 1)) g.fillRect(px, py, C, 4);
      if (land(cx - 1, cy)) g.fillRect(px, py, 3, C);
      g.fillStyle = t.foam;
      if (land(cx, cy - 1)) g.fillRect(px, py + 4, C, 1.2);
      if (land(cx, cy + 1)) g.fillRect(px, py + C - 1.5, C, 1.5);
      if (land(cx - 1, cy)) g.fillRect(px + 3, py, 1.2, C);
      if (land(cx + 1, cy)) g.fillRect(px + C - 1.5, py, 1.5, C);
    } else if (c === Cell.Ice) {
      const gr = g.createLinearGradient(px, py, px + C, py + C);
      gr.addColorStop(0, t.ice[1]); gr.addColorStop(1, t.ice[0]);
      g.fillStyle = gr; g.fillRect(px, py, C, C);
      g.strokeStyle = "rgba(235,248,255,.32)"; g.lineWidth = 1;
      const r = hash(cx, cy, 5);
      g.beginPath(); g.moveTo(px + 2 + r * 6, py + 15); g.lineTo(px + 11, py + 7 + r * 3); g.lineTo(px + 15, py + 9);
      g.moveTo(px + 9, py + 22); g.lineTo(px + 20, py + 11 - r * 4); g.stroke();
      g.fillStyle = "rgba(255,255,255,.1)"; g.fillRect(px, py, C, 1); g.fillRect(px, py, 1, C);
    }
  }
  private shadow(cx: number, cy: number): void {
    const c = this.at(cx, cy);
    if (!solid(c) && c !== Cell.Bush) return;
    const g = this.x, px = cx * C, py = cy * C;
    g.fillStyle = c === Cell.Bush ? "rgba(0,0,0,.22)" : this.theme.shadow;
    // a block casts its shadow down and to the right; a wall next to it would cover it anyway
    if (!solid(this.at(cx + 1, cy))) g.fillRect(px + C, py + 4, 5, C);
    if (!solid(this.at(cx, cy + 1))) g.fillRect(px + 4, py + C, C, 6);
    if (!solid(this.at(cx + 1, cy + 1))) g.fillRect(px + C, py + C, 5, 6);
  }
  private block(cx: number, cy: number): void {
    const c = this.at(cx, cy);
    if (c === Cell.Brick) this.brick(cx, cy);
    else if (c === Cell.Steel) this.steel(cx, cy);
  }
  private brick(cx: number, cy: number): void {
    const g = this.x, t = this.theme, px = cx * C, py = cy * C;
    const openS = !solid(this.at(cx, cy + 1)), openN = !solid(this.at(cx, cy - 1)), openW = !solid(this.at(cx - 1, cy)), openE = !solid(this.at(cx + 1, cy));
    g.fillStyle = t.mortar; g.fillRect(px, py, C, C);
    const rows = 3, rh = C / rows;
    for (let r = 0; r < rows; r++) {
      const shift = ((cy * rows + r) % 2) * (C / 4);
      for (let k = -1; k < 2; k++) {
        const bx = px + k * (C / 2) + shift + 1, by = py + r * rh + 1, bw = C / 2 - 2, bh = rh - 2;
        const a = Math.max(px, bx), b = Math.min(px + C, bx + bw);
        if (b - a < 1) continue;
        const v = hash(cx * 3 + k, cy * 3 + r, 1);
        g.fillStyle = v < 0.33 ? t.brick[0] : v < 0.66 ? mixHex(t.brick[0], t.brick[2], 0.18) : mixHex(t.brick[0], t.brick[1], 0.2);
        g.fillRect(a, by, b - a, bh);
        g.fillStyle = "rgba(255,210,170,.22)"; g.fillRect(a, by, b - a, 1.2);
        g.fillStyle = "rgba(0,0,0,.25)"; g.fillRect(a, by + bh - 1.2, b - a, 1.2);
        if (v > 0.85) { g.fillStyle = "rgba(0,0,0,.18)"; g.fillRect(a + 2, by + 2, 2, 1.5); }
      }
    }
    // depth: a lit top lip and a dark south face where the wall is exposed
    if (openN) { g.fillStyle = "rgba(255,220,190,.28)"; g.fillRect(px, py, C, 1.5); }
    if (openW) { g.fillStyle = "rgba(255,220,190,.12)"; g.fillRect(px, py, 1.5, C); }
    if (openE) { g.fillStyle = "rgba(0,0,0,.22)"; g.fillRect(px + C - 2, py, 2, C); }
    if (openS) { g.fillStyle = t.brick[2]; g.fillRect(px, py + C - 4, C, 4); g.fillStyle = "rgba(0,0,0,.3)"; g.fillRect(px, py + C - 1, C, 1); }
  }
  private steel(cx: number, cy: number): void {
    const g = this.x, t = this.theme, px = cx * C, py = cy * C;
    const openS = !solid(this.at(cx, cy + 1)), openN = !solid(this.at(cx, cy - 1));
    g.fillStyle = t.steel[2]; g.fillRect(px, py, C, C);
    const gr = g.createLinearGradient(px, py, px + C, py + C);
    gr.addColorStop(0, t.steel[1]); gr.addColorStop(0.45, t.steel[0]); gr.addColorStop(1, t.steel[2]);
    g.fillStyle = gr; g.fillRect(px + 1, py + 1, C - 2, C - (openS ? 5 : 2));
    // inset panel and a diagonal sheen
    g.fillStyle = "rgba(20,24,44,.28)"; g.fillRect(px + 6, py + 6, C - 12, C - 13);
    g.fillStyle = "rgba(255,255,255,.18)"; g.fillRect(px + 6, py + 6, C - 12, 1);
    g.save(); g.beginPath(); g.rect(px + 1, py + 1, C - 2, C - 2); g.clip();
    g.fillStyle = "rgba(255,255,255,.08)"; g.beginPath(); g.moveTo(px + 4, py + C); g.lineTo(px + 12, py + C); g.lineTo(px + C, py + 10); g.lineTo(px + C, py + 2); g.fill();
    g.restore();
    g.fillStyle = "rgba(255,255,255,.65)";
    for (const [a, b] of [[3, 3], [C - 5, 3], [3, C - 7], [C - 5, C - 7]]) { g.fillRect(px + a, py + b, 2, 2); }
    g.fillStyle = "rgba(0,0,0,.35)";
    for (const [a, b] of [[3, 3], [C - 5, 3], [3, C - 7], [C - 5, C - 7]]) { g.fillRect(px + a + 1, py + b + 2, 1.5, 0.8); }
    if (openN) { g.fillStyle = "rgba(255,255,255,.35)"; g.fillRect(px + 1, py + 1, C - 2, 1); }
    if (openS) { g.fillStyle = mixHex(t.steel[2], "#000000", 0.35); g.fillRect(px, py + C - 4, C, 4); g.fillStyle = "rgba(255,255,255,.12)"; g.fillRect(px, py + C - 4, C, 1); }
  }
  private bush(cx: number, cy: number): void {
    const g = this.bx, t = this.theme, px = cx * C, py = cy * C;
    for (let k = 0; k < 7; k++) {
      const r = hash(cx, cy, 20 + k);
      const ox = 3 + ((r * 991) % 18), oy = 3 + ((r * 577) % 18), rad = 5 + (r * 4);
      g.fillStyle = k < 3 ? t.bush[0] : t.bush[1];
      g.beginPath(); g.arc(px + ox, py + oy, rad, 0, Math.PI * 2); g.fill();
    }
    for (let k = 0; k < 4; k++) {
      const r = hash(cx, cy, 40 + k);
      g.fillStyle = t.bush[2]; g.globalAlpha = 0.35;
      g.beginPath(); g.arc(px + 4 + ((r * 991) % 16), py + 3 + ((r * 577) % 14), 1.6 + r * 1.4, 0, Math.PI * 2); g.fill();
      g.globalAlpha = 1;
    }
  }
}

export function mixHex(a: string, b: string, k: number): string {
  const pa = parseInt(a.slice(1), 16), pb = parseInt(b.slice(1), 16);
  const ch = (s: number) => Math.round(((pa >> s) & 255) * (1 - k) + ((pb >> s) & 255) * k);
  return `rgb(${ch(16)},${ch(8)},${ch(0)})`;
}

// ---------------------------------------------------------------- soft sprites
export class Sprites {
  private cache = new Map<string, HTMLCanvasElement>();
  constructor(readonly dpr: number) {}
  private make(key: string, w: number, ht: number, paint: (x: CanvasRenderingContext2D) => void): HTMLCanvasElement {
    let c = this.cache.get(key);
    if (!c) { const [cv, x] = layer(w, ht, this.dpr); paint(x); c = cv; this.cache.set(key, c); }
    return c;
  }
  /** A round soft glow of one colour. */
  glow(col: string): HTMLCanvasElement {
    return this.make("g" + col, 64, 64, (x) => { const gr = x.createRadialGradient(32, 32, 0, 32, 32, 32); gr.addColorStop(0, col); gr.addColorStop(1, "rgba(0,0,0,0)"); x.fillStyle = gr; x.fillRect(0, 0, 64, 64); });
  }
  /** White light with a soft edge, for cutting the dark (night). */
  light(): HTMLCanvasElement {
    return this.make("light", 128, 128, (x) => { const gr = x.createRadialGradient(64, 64, 0, 64, 64, 64); gr.addColorStop(0, "rgba(0,0,0,1)"); gr.addColorStop(0.55, "rgba(0,0,0,.75)"); gr.addColorStop(1, "rgba(0,0,0,0)"); x.fillStyle = gr; x.fillRect(0, 0, 128, 128); });
  }
  /** A headlight cone pointing up from the bottom centre. */
  cone(): HTMLCanvasElement {
    return this.make("cone", 120, 190, (x) => {
      const gr = x.createRadialGradient(60, 190, 4, 60, 190, 190);
      gr.addColorStop(0, "rgba(0,0,0,.95)"); gr.addColorStop(0.7, "rgba(0,0,0,.5)"); gr.addColorStop(1, "rgba(0,0,0,0)");
      x.fillStyle = gr; x.beginPath(); x.moveTo(60, 190); x.lineTo(0, 0); x.lineTo(120, 0); x.closePath(); x.fill();
    });
  }
  fireball(): HTMLCanvasElement {
    return this.make("fire", 64, 64, (x) => {
      const gr = x.createRadialGradient(32, 32, 0, 32, 32, 32);
      gr.addColorStop(0, "rgba(255,255,235,1)"); gr.addColorStop(0.25, "rgba(255,226,140,.95)"); gr.addColorStop(0.55, "rgba(255,130,50,.7)"); gr.addColorStop(1, "rgba(120,30,10,0)");
      x.fillStyle = gr; x.fillRect(0, 0, 64, 64);
    });
  }
  smoke(): HTMLCanvasElement {
    return this.make("smoke", 64, 64, (x) => {
      const gr = x.createRadialGradient(32, 32, 0, 32, 32, 32);
      gr.addColorStop(0, "rgba(70,66,84,.55)"); gr.addColorStop(0.6, "rgba(50,48,62,.3)"); gr.addColorStop(1, "rgba(40,38,50,0)");
      x.fillStyle = gr; x.fillRect(0, 0, 64, 64);
    });
  }
  /** The soft shadow under a tank. */
  shade(): HTMLCanvasElement {
    return this.make("shade", 64, 64, (x) => {
      // stacked soft rectangles instead of a blur filter (not every browser has canvas filters)
      for (let k = 0; k < 5; k++) { x.fillStyle = "rgba(0,0,0,.13)"; x.beginPath(); x.roundRect(8 + k * 1.6, 8 + k * 1.6, 48 - k * 3.2, 48 - k * 3.2, 12 - k); x.fill(); }
    });
  }
  scorch(): HTMLCanvasElement {
    return this.make("scorch", 64, 64, (x) => {
      const gr = x.createRadialGradient(32, 32, 2, 32, 32, 30);
      gr.addColorStop(0, "rgba(0,0,0,.55)"); gr.addColorStop(0.6, "rgba(10,6,4,.32)"); gr.addColorStop(1, "rgba(0,0,0,0)");
      x.fillStyle = gr; x.fillRect(0, 0, 64, 64);
      x.fillStyle = "rgba(0,0,0,.3)";
      for (let k = 0; k < 9; k++) { const a = k * 0.7, r = 14 + (k % 3) * 5; x.beginPath(); x.arc(32 + Math.cos(a) * r, 32 + Math.sin(a) * r, 2.5, 0, Math.PI * 2); x.fill(); }
    });
  }
  /** Tank hull, facing up, 2 × 2 cells. */
  hull(kind: string, col: string, hp: number, maxHp: number): HTMLCanvasElement {
    return this.make(`h|${kind}|${col}|${kind === "armour" ? hp : 0}`, 48, 48, (x) => paintHull(x, kind, col, hp, maxHp));
  }
  turret(kind: string, col: string): HTMLCanvasElement {
    return this.make(`t|${kind}|${col}`, 48, 48, (x) => paintTurret(x, kind, col));
  }
  /** A small icon of a tank for the HUD. */
  icon(col: string): HTMLCanvasElement {
    return this.make("i" + col, 12, 13, (x) => {
      x.fillStyle = col; x.beginPath(); x.roundRect(1, 4, 10, 10, 2); x.fill();
      x.fillStyle = "rgba(0,0,0,.35)"; x.fillRect(1, 4, 2, 10); x.fillRect(9, 4, 2, 10);
      x.fillStyle = col; x.fillRect(5, 0, 2, 7);
      x.fillStyle = "rgba(255,255,255,.35)"; x.beginPath(); x.arc(6, 9, 2.6, 0, Math.PI * 2); x.fill();
    });
  }
}

function shadeOf(col: string, k: number): string {
  // k < 1 darkens toward near-black, k > 1 lightens toward white
  return k <= 1 ? mixHex(col.length === 7 ? col : "#888888", "#05040c", 1 - k) : mixHex(col.length === 7 ? col : "#888888", "#ffffff", k - 1);
}

function paintHull(x: CanvasRenderingContext2D, kind: string, col: string, hp: number, maxHp: number): void {
  const S = 48;
  const slim = kind === "fast", heavy = kind === "armour" || kind === "boss";
  const hx = slim ? 12 : heavy ? 9 : 10.5, hw = S - hx * 2, top = slim ? 5 : 7, bot = S - (slim ? 5 : 6);
  // hull body
  const gr = x.createLinearGradient(hx, 0, hx + hw, 0);
  gr.addColorStop(0, shadeOf(col, 1.08)); gr.addColorStop(0.5, shadeOf(col, 0.92)); gr.addColorStop(1, shadeOf(col, 0.6));
  x.fillStyle = gr; x.beginPath(); x.roundRect(hx, top, hw, bot - top, heavy ? 4 : 5); x.fill();
  // front glacis (lighter) and rear deck (darker, with a grille)
  x.fillStyle = "rgba(255,255,255,.16)"; x.beginPath(); x.moveTo(hx + 2, top + 2); x.lineTo(hx + hw - 2, top + 2); x.lineTo(hx + hw - 5, top + 9); x.lineTo(hx + 5, top + 9); x.closePath(); x.fill();
  x.fillStyle = "rgba(0,0,0,.28)"; x.fillRect(hx + 4, bot - 10, hw - 8, 7);
  x.fillStyle = "rgba(255,255,255,.12)";
  for (let k = 0; k < 4; k++) x.fillRect(hx + 6 + k * ((hw - 12) / 3.2), bot - 9, 1.2, 5);
  // edge light
  x.strokeStyle = "rgba(255,255,255,.2)"; x.lineWidth = 1; x.beginPath(); x.roundRect(hx + 0.5, top + 0.5, hw - 1, bot - top - 1, 5); x.stroke();
  x.strokeStyle = "rgba(0,0,0,.45)"; x.beginPath(); x.roundRect(hx - 0.5, top - 0.5, hw + 1, bot - top + 1, 5); x.stroke();
  if (kind === "armour") {
    // bolt-on plates that come off as it takes hits
    for (let k = 0; k < Math.max(0, hp - 1); k++) {
      x.fillStyle = shadeOf(col, 0.7); x.fillRect(hx + 2, top + 11 + k * 6, 3, 4); x.fillRect(hx + hw - 5, top + 11 + k * 6, 3, 4);
      x.fillStyle = "rgba(255,255,255,.3)"; x.fillRect(hx + 2, top + 11 + k * 6, 3, 1); x.fillRect(hx + hw - 5, top + 11 + k * 6, 3, 1);
    }
  }
  if (kind === "fast") { x.fillStyle = "rgba(20,14,0,.55)"; x.fillRect(S / 2 - 4, top + 3, 2, bot - top - 6); x.fillRect(S / 2 + 2, top + 3, 2, bot - top - 6); }
  if (kind === "boss") {
    // glowing vents on the rear deck
    x.fillStyle = "#ff3b2f"; x.shadowColor = "#ff3b2f"; x.shadowBlur = 6;
    x.fillRect(hx + 6, bot - 8, 5, 3); x.fillRect(hx + hw - 11, bot - 8, 5, 3);
    x.shadowBlur = 0;
    x.fillStyle = "rgba(255,255,255,.18)"; for (const yy of [top + 12, top + 18, top + 24]) { x.fillRect(hx + 2, yy, 2, 2); x.fillRect(hx + hw - 4, yy, 2, 2); }
  }
  if (kind === "player") {
    // a chevron on the deck
    x.fillStyle = "rgba(255,255,255,.4)";
    x.beginPath(); x.moveTo(S / 2 - 6, bot - 14); x.lineTo(S / 2, bot - 18); x.lineTo(S / 2 + 6, bot - 14); x.lineTo(S / 2 + 6, bot - 12); x.lineTo(S / 2, bot - 16); x.lineTo(S / 2 - 6, bot - 12); x.fill();
  }
  void maxHp;
}

function paintTurret(x: CanvasRenderingContext2D, kind: string, col: string): void {
  const S = 48, cx = S / 2, cy = S / 2 + 2;
  const long = kind === "gunner", twin = kind === "boss", slim = kind === "fast";
  // barrel(s) — drawn first so the turret overlaps the breech
  const barrel = (bx: number, w: number, len: number) => {
    const y0 = cy - len;
    const gr = x.createLinearGradient(bx, 0, bx + w, 0);
    gr.addColorStop(0, shadeOf(col, 0.55)); gr.addColorStop(0.4, shadeOf(col, 0.95)); gr.addColorStop(1, shadeOf(col, 0.45));
    x.fillStyle = gr; x.fillRect(bx, y0, w, len);
    // muzzle brake
    x.fillStyle = shadeOf(col, 0.5); x.fillRect(bx - 1, y0, w + 2, 4);
    x.fillStyle = "rgba(255,255,255,.35)"; x.fillRect(bx - 1, y0, w + 2, 1);
  };
  if (twin) { barrel(cx - 6, 4, 27); barrel(cx + 2, 4, 27); }
  else if (long) { barrel(cx - 4.5, 3.4, 26); barrel(cx + 1.1, 3.4, 26); }
  else barrel(cx - 2.6, 5.2, slim ? 20 : 22);
  // turret body
  const r = kind === "boss" ? 11.5 : kind === "armour" ? 10.5 : slim ? 7.8 : 9;
  const tg = x.createRadialGradient(cx - r * 0.35, cy - r * 0.4, 1, cx, cy, r * 1.2);
  tg.addColorStop(0, shadeOf(col, 1.22)); tg.addColorStop(0.6, shadeOf(col, 0.9)); tg.addColorStop(1, shadeOf(col, 0.55));
  x.fillStyle = tg;
  x.beginPath();
  if (kind === "player" || kind === "boss") {
    // an angular turret
    const k = r;
    x.moveTo(cx - k * 0.55, cy - k); x.lineTo(cx + k * 0.55, cy - k); x.lineTo(cx + k, cy - k * 0.3); x.lineTo(cx + k, cy + k * 0.6);
    x.lineTo(cx + k * 0.6, cy + k); x.lineTo(cx - k * 0.6, cy + k); x.lineTo(cx - k, cy + k * 0.6); x.lineTo(cx - k, cy - k * 0.3); x.closePath();
  } else x.arc(cx, cy, r, 0, Math.PI * 2);
  x.fill();
  x.strokeStyle = "rgba(0,0,0,.45)"; x.lineWidth = 1.2; x.stroke();
  // hatch, periscope and a light
  x.fillStyle = shadeOf(col, 0.7); x.beginPath(); x.arc(cx + r * 0.25, cy + r * 0.2, r * 0.36, 0, Math.PI * 2); x.fill();
  x.strokeStyle = "rgba(255,255,255,.22)"; x.lineWidth = 0.8; x.stroke();
  x.fillStyle = "rgba(255,255,255,.35)"; x.fillRect(cx - r * 0.55, cy - r * 0.2, 2.2, 3);
  const eye = kind === "player" ? "#eafcff" : kind === "boss" ? "#ff2a1f" : "#ff4d6d";
  x.fillStyle = eye; x.shadowColor = eye; x.shadowBlur = kind === "player" ? 3 : 5;
  x.beginPath(); x.arc(cx - r * 0.35, cy + r * 0.35, kind === "boss" ? 2.2 : 1.6, 0, Math.PI * 2); x.fill();
  x.shadowBlur = 0;
}

// ---------------------------------------------------------------- water shimmer
/** A tile of moving caustics for water (drawn over the water cells each frame, clipped). */
export function caustics(dpr: number, foam: string): HTMLCanvasElement {
  const [c, x] = layer(96, 96, dpr);
  x.strokeStyle = foam; x.lineWidth = 1.2; x.lineCap = "round";
  for (let k = 0; k < 14; k++) {
    const r = hash(k, 7, 3), r2 = hash(k, 9, 4);
    const ox = r * 96, oy = r2 * 96, l = 6 + r * 8;
    x.globalAlpha = 0.35 + r2 * 0.4;
    for (const [dx, dy] of [[0, 0], [-96, 0], [0, -96], [-96, -96]]) {
      x.beginPath(); x.moveTo(ox + dx, oy + dy); x.quadraticCurveTo(ox + dx + l / 2, oy + dy - 3, ox + dx + l, oy + dy); x.stroke();
    }
  }
  return c;
}
