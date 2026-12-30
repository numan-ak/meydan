// Phones held sideways: the arena fills the screen height, the game's own touch controls sit at the outer
// edges (left and right thumbs), and the settings row opens as a sheet over the arena. Shared by Snake, Tetris
// and Flap (Blast has its own, older copy of the same layout in bomber.css). The layout itself is CSS
// (sideways.css); this only switches it on, adds the Settings / Restart buttons and the sheet.
import { h } from "../../../core/dom";
import { L } from "../../../core/i18n";
import type { Host } from "../../../core/shell";
import "./sideways.css";

export interface Sideways {
  /** true while the settings sheet is open (single player games pause meanwhile) */
  readonly sheetOpen: boolean;
  sheet(on: boolean): void;
  /** the arena's width / height, so the column fits the screen height */
  ratio(r: number): void;
  /** the Restart button in the side column (hidden while racing) */
  readonly restart: HTMLButtonElement;
}

export function sideways(host: Host, o: { id: string; ratio: number; restart: () => void; restartLabel?: () => string }): Sideways {
  const root = document.documentElement;
  root.classList.add("sw-on", "sw-" + o.id);
  host.stage.classList.add("k-land"); // tells the shell's sideways rules to leave this game alone
  const setRatio = (r: number) => root.style.setProperty("--sw-ratio", String(r));
  setRatio(o.ratio);
  const sheet = (on: boolean) => root.classList.toggle("sw-sheet", on);
  const restart = h("button", { class: "sw-btn sw-new", type: "button", onclick: () => { sheet(false); o.restart(); } }, (o.restartLabel ?? (() => L("Yeniden", "Restart")))());
  host.stage.append(
    h("div", { class: "sw-menu" },
      h("button", { class: "sw-btn", type: "button", onclick: () => sheet(!root.classList.contains("sw-sheet")) }, L("Ayarlar", "Settings")),
      restart),
    h("div", { class: "sw-shade", onclick: () => sheet(false) }));
  host.controls.append(h("button", { class: "btn sw-close", "data-keep": true, onclick: () => sheet(false) }, L("Kapat", "Close")));
  // In the sheet, a button that does something (Restart, Play with friends…) also closes it.
  host.controls.addEventListener("click", (e) => { const b = (e.target as HTMLElement).closest("button"); if (b?.classList.contains("btn")) sheet(false); });
  host.onExit(() => { root.classList.remove("sw-on", "sw-" + o.id, "sw-sheet"); root.style.removeProperty("--sw-ratio"); });
  return {
    get sheetOpen() { return root.classList.contains("sw-sheet"); },
    sheet,
    ratio: setRatio,
    restart,
  };
}
