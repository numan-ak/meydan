// Card faces for Pasyans, in the same style as Batak's deck (corner index, classic pip layouts, a large ace
// pip, framed court letters). The suit marks come from Batak's card art.
import { L } from "../../core/i18n";
import { suitName, suitSvg } from "../batak/cards";
import { RANK, isRed } from "./engine";

export { suitSvg, suitName };

const rankName = (r: number): string => r === 0 ? L("As", "Ace") : r <= 9 ? RANK[r] : [L("Vale", "Jack"), L("Kız", "Queen"), L("Papaz", "King")][r - 10];
/** "Kupa As" / "Ace of Hearts" */
export const cardName = (suit: number, r: number): string => L(`${suitName(suit)} ${rankName(r)}`, `${rankName(r)} of ${suitName(suit)}`);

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

const cache = new Map<number, string>();
/** The face of a card of this suit and rank (0 = A .. 12 = K). */
export function faceHtml(suit: number, r: number): string {
  const k = suit * 13 + r;
  const hit = cache.get(k);
  if (hit) return hit;
  const mark = suitSvg(suit), lab = RANK[r];
  const ix = `<b>${lab}</b><i>${mark}</i>`;
  let mid: string;
  if (r === 0) mid = `<span class="ps-ace">${mark}</span>`;
  else if (r <= 9) mid = `<span class="ps-pips">${PIPS[r - 1].map(([x, y]) => `<i style="left:${x}%;top:${y}%"${y > 50 ? ' class="dn"' : ""}>${mark}</i>`).join("")}</span>`;
  else mid = `<span class="ps-court"><b>${lab}</b><i>${mark}</i></span>`;
  const html = `<span class="ps-f${isRed(suit) ? " red" : ""}"><span class="ps-ix">${ix}</span><span class="ps-ix dn">${ix}</span>${mid}</span><span class="ps-b"></span>`;
  cache.set(k, html);
  return html;
}

/** A small inline chip for the console: rank + suit. */
export const chip = (suit: number, r: number): string =>
  `<span class="ps-chip${isRed(suit) ? " red" : ""}">${RANK[r]}<i>${suitSvg(suit)}</i></span>`;
