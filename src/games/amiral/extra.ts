// Amiral Battı extras: the campaign ladder, a cunning enemy fleet, ship drawings and the impact effects.
import { h } from "../../core/dom";
import { L } from "../../core/i18n";
import { load, save } from "../../core/store";
import { density, type Level } from "./ai";
import { FLEET, cells, newBoard, randomFleet, type Ship } from "./engine";

// ------------------------------------------------------------------ campaign
export interface Stage {
  lv: Level;
  /** The enemy hides its fleet away from where a counting hunter looks first. */
  cunning: boolean;
  /** Shells you may fire; run out before the last ship sinks and the battle is lost. 0 = no limit. */
  shells: number;
  rank: () => string;
  blurb: () => string;
}
export const STAGES: Stage[] = [
  { lv: "easy", cunning: false, shells: 0, rank: () => L("Teğmen", "Lieutenant"), blurb: () => L("İlk görev: rakip acemi, sular sakin.", "First posting: a green opponent, calm waters.") },
  { lv: "normal", cunning: false, shells: 0, rank: () => L("Yüzbaşı", "Captain"), blurb: () => L("Rakip artık olasılıkları sayıyor.", "Now the enemy counts the odds.") },
  { lv: "normal", cunning: true, shells: 0, rank: () => L("Binbaşı", "Major"), blurb: () => L("Düşman filosunu kurnazca saklıyor.", "The enemy hides its fleet cunningly.") },
  { lv: "hard", cunning: false, shells: 0, rank: () => L("Albay", "Colonel"), blurb: () => L("Binlerce filo örnekleyen tam güçlü rakip.", "Full strength: it samples thousands of fleets.") },
  { lv: "hard", cunning: true, shells: 75, rank: () => L("Tuğamiral", "Rear admiral"), blurb: () => L("Kurnaz filo, üstelik 75 mermin var.", "A cunning fleet, and only 75 shells.") },
  { lv: "hard", cunning: true, shells: 62, rank: () => L("Oramiral", "Admiral"), blurb: () => L("Son sınav: kurnaz filo, yalnızca 62 mermi.", "The final test: a cunning fleet, 62 shells.") },
];
export interface Camp { stars: number[]; at: number }
export const campStore = (): Camp => {
  const c = load<Partial<Camp>>("amiral.camp", {});
  const stars = Array.isArray(c.stars) ? STAGES.map((_, i) => Math.max(0, Math.min(3, Number(c.stars![i]) || 0))) : STAGES.map(() => 0);
  return { stars, at: Math.max(0, Math.min(STAGES.length - 1, Number(c.at) || 0)) };
};
export const saveCamp = (c: Camp) => save("amiral.camp", c);
/** A stage is open once the one before it has been won. */
export const unlocked = (c: Camp, i: number) => i === 0 || c.stars[i - 1] > 0;
/** Stars for a won battle: one for the win, one for 50 % accuracy or better, one for keeping three ships afloat. */
export function starsFor(won: boolean, acc: number, afloat: number): boolean[] {
  return [won, won && acc >= 50, won && afloat >= 3];
}

/** A fleet laid where a counting hunter expects ships least: the coldest of many random fleets. */
export function cunningFleet(rng: () => number = Math.random): Ship[] {
  const heat = density(newBoard(), [...FLEET]).heat;
  let best: Ship[] = randomFleet(rng), bs = Infinity;
  for (let k = 0; k < 260; k++) {
    const f = randomFleet(rng);
    const sc = f.reduce((a, s) => a + cells(s).reduce((b, c) => b + heat[c], 0), 0) * (0.85 + rng() * 0.3);
    if (sc < bs) { bs = sc; best = f; }
  }
  return best;
}

// ------------------------------------------------------------------ ships
/** A top-down hull for a ship of `len` cells, drawn along x; vertical ships are turned a quarter. */
export function shipSvg(len: number, v: boolean, kind = -1): string {
  const W = len * 10;
  const sub = len === 3 && kind === 3;
  const hull = sub ? `M1.5 5 C1.5 3.2 3.5 2.5 6 2.5 H${W - 6} C${W - 2.5} 2.6 ${W - 1} 3.8 ${W - 1} 5 C${W - 1} 6.2 ${W - 2.5} 7.4 ${W - 6} 7.5 H6 C3.5 7.5 1.5 6.8 1.5 5 Z` : `M1.2 5 C1.2 2.6 2.6 1.7 5 1.6 H${W - 6} C${W - 2.6} 1.8 ${W - 0.8} 3.6 ${W - 0.5} 5 C${W - 0.8} 6.4 ${W - 2.6} 8.2 ${W - 6} 8.4 H5 C2.6 8.3 1.2 7.4 1.2 5 Z`;
  let top = "";
  if (len === 5) { // carrier: a flight deck with a runway and an island
    top = `<rect class="dk" x="3" y="2.6" width="${W - 9}" height="4.8" rx="1"/><path class="rw" d="M6 5 H${W - 10}" stroke-dasharray="2.2 1.6"/><rect class="tw" x="${W * 0.62}" y="1.9" width="5" height="1.9" rx=".6"/>`;
  } else if (len === 4) { // battleship: two turrets fore and aft, a bridge amidships
    top = `<rect class="dk" x="4" y="3.2" width="${W - 10}" height="3.6" rx="1.6"/><circle class="tu" cx="9" cy="5" r="1.9"/><path class="gn" d="M9 5 H4.2"/><rect class="tw" x="${W / 2 - 4}" y="3.4" width="7" height="3.2" rx="1"/><circle class="tu" cx="${W - 11}" cy="5" r="1.9"/><path class="gn" d="M${W - 11} 5 H${W - 5.5}"/>`;
  } else if (len === 3 && kind === 3) { // submarine: a slim hull and a conning tower
    top = `<rect class="tw" x="${W / 2 - 3}" y="3.5" width="6" height="3" rx="1.5"/><path class="gn" d="M${W / 2 + 3} 5 H${W / 2 + 6}"/>`;
  } else if (len === 3) { // cruiser
    top = `<rect class="dk" x="4" y="3.3" width="${W - 10}" height="3.4" rx="1.6"/><rect class="tw" x="${W / 2 - 3}" y="3.5" width="5.5" height="3" rx="1"/><circle class="tu" cx="${W - 9}" cy="5" r="1.7"/><path class="gn" d="M${W - 9} 5 H${W - 4.5}"/>`;
  } else { // destroyer
    top = `<rect class="tw" x="6" y="3.6" width="4.5" height="2.8" rx="1"/><circle class="tu" cx="${W - 6.5}" cy="5" r="1.5"/><path class="gn" d="M${W - 6.5} 5 H${W - 3}"/>`;
  }
  const g = `<path class="hl" d="${hull}"/><path class="sh" d="M3 3.2 H${W - 6}" />${top}`;
  return v
    ? `<svg viewBox="0 0 10 ${W}" preserveAspectRatio="none" aria-hidden="true"><g transform="translate(10 0) rotate(90)">${g}</g></svg>`
    : `<svg viewBox="0 0 ${W} 10" preserveAspectRatio="none" aria-hidden="true">${g}</svg>`;
}

// ------------------------------------------------------------------ impact effects
const calm = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
/** Bursts at a point of `layer` (px inside it); `size` is one cell in px. */
export const FX = {
  splash(layer: HTMLElement, x: number, y: number, size: number) {
    if (calm()) return;
    const el = h("div", { class: "am-fx splash", style: `left:${x}px;top:${y}px;--s:${size}px` }, h("i", { class: "ring" }), h("i", { class: "ring r2" }),
      ...Array.from({ length: 7 }, (_, k) => { const a = (k / 7) * Math.PI * 2 + Math.random() * 0.5, d = 0.5 + Math.random() * 0.45; return h("i", { class: "drop", style: `--dx:${Math.cos(a) * d}; --dy:${Math.sin(a) * d - 0.35}` }); }));
    layer.append(el);
    setTimeout(() => el.remove(), 900);
  },
  blast(layer: HTMLElement, x: number, y: number, size: number, big = false) {
    if (calm()) return;
    const n = big ? 16 : 11;
    const el = h("div", { class: "am-fx blast" + (big ? " big" : ""), style: `left:${x}px;top:${y}px;--s:${size}px` }, h("i", { class: "flash" }), h("i", { class: "ring" }),
      ...Array.from({ length: n }, (_, k) => { const a = (k / n) * Math.PI * 2 + Math.random() * 0.4, d = (big ? 0.9 : 0.6) + Math.random() * 0.6; return h("i", { class: "spark", style: `--dx:${Math.cos(a) * d}; --dy:${Math.sin(a) * d}; --t:${380 + Math.random() * 260}ms` }); }),
      ...Array.from({ length: big ? 4 : 2 }, () => h("i", { class: "smoke", style: `--dx:${(Math.random() - 0.5) * 0.5}; --t:${900 + Math.random() * 500}ms` })));
    layer.append(el);
    setTimeout(() => el.remove(), 1500);
  },
  banner(layer: HTMLElement, text: string, cls = "") {
    const el = h("div", { class: "am-banner " + cls }, text);
    layer.append(el);
    setTimeout(() => el.remove(), 1700);
  },
};
