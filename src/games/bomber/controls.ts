// Touch controls for Blast: a floating thumb stick and a big bomb button.
// The stick's base appears wherever the thumb lands: anywhere in the left touch zone or on the arena itself,
// and it follows the thumb when it runs far (see kit/float.ts). Directions snap to four with hysteresis,
// because Blast moves on a grid. The bomb button works with its own finger at the same time.
import { h } from "../../core/dom";
import { L } from "../../core/i18n";
import { floatStick } from "./kit/float";

export interface StickHandlers {
  /** The held direction changed: 0 up, 1 right, 2 down, 3 left, -1 none. */
  dir(d: number): void;
  bomb(): void;
  /** registers a cleanup for when the game closes */
  onExit(f: () => void): void;
}

export function stickControls(arena: HTMLElement, on: StickHandlers): HTMLElement {
  const zone = h("div", { class: "bm-zone" });
  const stick = floatStick([zone, arena], { dir: on.dir });
  stick.rest(zone, L("başparmağını koy, sürükle", "thumb down, drag"));
  document.body.append(stick.el);
  const blur = () => stick.cancel();
  window.addEventListener("blur", blur);
  on.onExit(() => { stick.el.remove(); window.removeEventListener("blur", blur); });

  // The bomb button reacts on touch-down, with its own finger, so steering and bombing work together.
  const bomb = h("button", { class: "bm-bomb", type: "button", "aria-label": L("Bomba bırak", "Drop a bomb") }, h("b", {}, L("BOMBA", "BOMB")));
  bomb.addEventListener("pointerdown", (e) => { e.preventDefault(); bomb.classList.add("on"); navigator.vibrate?.(14); on.bomb(); });
  for (const ev of ["pointerup", "pointercancel", "pointerleave"] as const) bomb.addEventListener(ev, () => bomb.classList.remove("on"));
  bomb.addEventListener("contextmenu", (e) => e.preventDefault());

  return h("div", { class: "bm-pad" }, zone, bomb);
}
