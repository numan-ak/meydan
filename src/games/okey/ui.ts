// Shared pieces of the two Okey tables (Okey and 101): tiles, chips, names and icons.
import { h, esc } from "../../core/dom";
import { L } from "../../core/i18n";
import { FALSE_KIND, colorOf, kindOf, numOf, type Tile } from "./engine";

export const SEAT_COL = ["var(--cyan)", "var(--mag)", "var(--lime)", "var(--orange)"];

export const colorName = (c: number) => [L("Kırmızı", "Red"), L("Mavi", "Blue"), L("Siyah", "Black"), L("Sarı", "Yellow")][c];
export const tileName = (t: Tile, okey: number) => {
  const k = kindOf(t);
  if (k === FALSE_KIND) return L("Sahte okey", "False joker");
  const s = `${colorName(colorOf(k))} ${numOf(k)}`;
  return k === okey ? s + " (okey)" : s;
};
export const kindName = (k: number, okey: number) => (k === FALSE_KIND ? L("Sahte okey", "False joker") : k === okey ? L("Okey", "Okey") : `${colorName(colorOf(k))} ${numOf(k)}`);

export const CLOVER = `<svg viewBox="0 0 24 24" aria-hidden="true"><g fill="currentColor"><circle cx="12" cy="7.2" r="4.2"/><circle cx="12" cy="16.8" r="4.2"/><circle cx="7.2" cy="12" r="4.2"/><circle cx="16.8" cy="12" r="4.2"/></g><circle cx="12" cy="12" r="1.6" fill="#fbf7ec"/></svg>`;

/** A tile face. kind < 0 → face down. */
export function tileEl(t: Tile, okey: number, cls = ""): HTMLElement {
  if (t < 0) return h("div", { class: "ok-t back " + cls });
  const k = kindOf(t);
  if (k === FALSE_KIND) return h("div", { class: "ok-t fj " + cls, "data-t": t, title: L("Sahte okey", "False joker") }, h("i", { class: "ok-clv", html: CLOVER }));
  const c = colorOf(k);
  const el = h("div", { class: `ok-t c${c} ${cls}`, "data-t": t }, h("b", {}, String(numOf(k))), h("i", { class: "ok-mk" }));
  if (k === okey) el.classList.add("wild");
  return el;
}
/** A small inline tile chip for the console. */
export const chip = (k: number, okey: number) => k === FALSE_KIND
  ? `<span class="ok-chip fj" title="${esc(L("Sahte okey", "False joker"))}">✣</span>`
  : `<span class="ok-chip c${colorOf(k)}${k === okey ? " wild" : ""}">${numOf(k)}</span>`;

export const ic = (d: string) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
export const IC = {
  runs: ic(`<rect x="3" y="7" width="5" height="10" rx="1"/><rect x="9.5" y="7" width="5" height="10" rx="1"/><rect x="16" y="7" width="5" height="10" rx="1"/>`),
  pairs: ic(`<rect x="3" y="7" width="5" height="10" rx="1"/><rect x="8.5" y="7" width="5" height="10" rx="1"/><path d="M17 9v6M20 9v6"/>`),
  show: ic(`<path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12z"/><circle cx="12" cy="12" r="2.5"/>`),
  drop: ic(`<rect x="7" y="3" width="8" height="11" rx="1.5"/><path d="M11 17v4M8 19l3 3 3-3"/>`),
  fin: ic(`<path d="M5 12l5 5L20 7"/>`),
  plus: ic(`<path d="M12 5v14M5 12h14"/>`),
  gear: ic(`<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>`),
};

