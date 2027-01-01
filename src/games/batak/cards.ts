// Card faces drawn with HTML and small SVG suit marks: a corner index, classic pip layouts for 2–10,
// a large single pip for the ace and a framed letter for the court cards. All original and simple.
import { h } from "../../core/dom";
import { L } from "../../core/i18n";
import { RANKS, isRed, rankOf, suitOf, type Card } from "./engine";

const PATH = [
  // spade
  `<path d="M12 2.2c2.6 3 9.3 6.9 9.3 11.4 0 2.7-2.1 4.5-4.4 4.5-1.5 0-2.8-.7-3.7-1.8.2 2 .9 3.8 2.4 5.5H8.4c1.5-1.7 2.2-3.5 2.4-5.5-.9 1.1-2.2 1.8-3.7 1.8-2.3 0-4.4-1.8-4.4-4.5 0-4.5 6.7-8.4 9.3-11.4z"/>`,
  // heart
  `<path d="M12 21.2C9.3 18.6 2.7 14.2 2.7 8.6 2.7 5.6 4.9 3.3 7.6 3.3c2 0 3.5 1.1 4.4 2.7.9-1.6 2.4-2.7 4.4-2.7 2.7 0 4.9 2.3 4.9 5.3 0 5.6-6.6 10-9.3 12.6z"/>`,
  // diamond
  `<path d="M12 1.8l8 10.2-8 10.2-8-10.2z"/>`,
  // club
  `<circle cx="12" cy="7" r="4.3"/><circle cx="6.9" cy="13.6" r="4.3"/><circle cx="17.1" cy="13.6" r="4.3"/><path d="M12 11.5c0 4.4-.8 7.3-3.1 9.9h6.2c-2.3-2.6-3.1-5.5-3.1-9.9z"/>`,
];
export const suitSvg = (s: number): string => `<svg viewBox="0 0 24 24" aria-hidden="true" fill="currentColor">${PATH[s]}</svg>`;
export const suitName = (s: number): string => [L("Maça", "Spades"), L("Kupa", "Hearts"), L("Karo", "Diamonds"), L("Sinek", "Clubs")][s];
const rankName = (r: number): string => r <= 8 ? RANKS[r] : [L("Vale", "Jack"), L("Kız", "Queen"), L("Papaz", "King"), L("As", "Ace")][r - 9];
/** "Kupa As" / "Ace of Hearts" */
export const cardName = (c: Card): string => L(`${suitName(suitOf(c))} ${rankName(rankOf(c))}`, `${rankName(rankOf(c))} of ${suitName(suitOf(c))}`);
/** Index letters: J Q K A, as printed on Turkish decks too. */
export const rankLabel = (r: number): string => RANKS[r];

// pip positions [x%, y%] for 2..10 (y > 50 is drawn upside down)
const C = 50, LX = 31, RX = 69;
const PIPS: [number, number][][] = [
  [[C, 20], [C, 80]],
  [[C, 20], [C, 50], [C, 80]],
  [[LX, 20], [RX, 20], [LX, 80], [RX, 80]],
  [[LX, 20], [RX, 20], [C, 50], [LX, 80], [RX, 80]],
  [[LX, 20], [RX, 20], [LX, 50], [RX, 50], [LX, 80], [RX, 80]],
  [[LX, 20], [RX, 20], [C, 35], [LX, 50], [RX, 50], [LX, 80], [RX, 80]],
  [[LX, 20], [RX, 20], [C, 35], [LX, 50], [RX, 50], [C, 65], [LX, 80], [RX, 80]],
  [[LX, 20], [RX, 20], [LX, 40], [RX, 40], [C, 50], [LX, 60], [RX, 60], [LX, 80], [RX, 80]],
  [[LX, 20], [RX, 20], [C, 30], [LX, 40], [RX, 40], [LX, 60], [RX, 60], [C, 70], [LX, 80], [RX, 80]],
];

const faceCache = new Map<string, string>();
function faceHtml(c: Card): string {
  const key = String(c);
  const hit = faceCache.get(key);
  if (hit) return hit;
  const s = suitOf(c), r = rankOf(c), mark = suitSvg(s), lab = rankLabel(r);
  const ix = `<b>${lab}</b><i>${mark}</i>`;
  let mid: string;
  if (r <= 8) mid = `<span class="bt-pips">${PIPS[r].map(([x, y]) => `<i style="left:${x}%;top:${y}%"${y > 50 ? ' class="dn"' : ""}>${mark}</i>`).join("")}</span>`;
  else if (r === 12) mid = `<span class="bt-ace">${mark}</span>`;
  else mid = `<span class="bt-court"><b>${lab}</b><i>${mark}</i></span>`;
  const html = `<span class="bt-ix">${ix}</span><span class="bt-ix dn">${ix}</span>${mid}`;
  faceCache.set(key, html);
  return html;
}

/** A card element. c < 0 → face down. */
export function cardEl(c: Card, cls = ""): HTMLElement {
  if (c < 0) return h("div", { class: "bt-c back " + cls });
  const el = h("div", { class: `bt-c s${suitOf(c)}${isRed(suitOf(c)) ? " red" : ""} ${cls}`, "data-c": c, html: faceHtml(c) });
  return el;
}
/** A small inline chip for the console: rank + suit. */
export const chip = (c: Card): string =>
  `<span class="bt-chip${isRed(suitOf(c)) ? " red" : ""}">${rankLabel(rankOf(c))}<i>${suitSvg(suitOf(c))}</i></span>`;
export const suitChip = (s: number): string => `<span class="bt-sc${isRed(s) ? " red" : ""}">${suitSvg(s)}</span>`;
