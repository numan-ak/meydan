// In-arena menus shared by Tanks and Gold Rush: a glass sheet over the play area that holds the stage select,
// the pause menu and the result screens. DOM (not canvas), so buttons are real buttons: focusable, labelled,
// 44 px and up. Sizes follow the arena itself (container units), so the same sheet reads well on a phone held
// sideways and on a desktop.
import { h } from "../../core/dom";
import { L } from "../../core/i18n";
import "./menu.css";

export interface Btn { label: string; on: () => void; pri?: boolean; hidden?: boolean; icon?: string; aria?: string }

export interface Menu {
  /** the sheet element (append it to the arena's wrapper, which must be position: relative) */
  readonly el: HTMLElement;
  readonly open: boolean;
  /** the name of the open screen ("" when closed) */
  readonly screen: string;
  show(screen: string, ...kids: (Node | null | false)[]): void;
  hide(): void;
}

export function menu(): Menu {
  const card = h("div", { class: "mn-card" });
  const el = h("div", { class: "mn", hidden: true, role: "dialog", "aria-modal": "false" }, card);
  let screen = "";
  // taps on the sheet never reach the game underneath
  for (const ev of ["pointerdown", "touchstart"] as const) el.addEventListener(ev, (e) => e.stopPropagation(), { passive: true });
  el.addEventListener("contextmenu", (e) => e.preventDefault());
  return {
    el,
    get open() { return !el.hidden; },
    get screen() { return el.hidden ? "" : screen; },
    show(name, ...kids) {
      const again = screen === name && !el.hidden;
      screen = name;
      card.replaceChildren(...kids.filter((k): k is Node => !!k));
      card.dataset.s = name;
      el.dataset.s = name;
      el.hidden = false;
      if (!again) { card.classList.remove("in"); void card.offsetWidth; card.classList.add("in"); }
      // keyboard users land on the main button
      const pri = card.querySelector<HTMLButtonElement>(".mn-btn.pri:not([hidden])");
      if (pri && matchMedia("(pointer: fine)").matches) pri.focus({ preventScroll: true });
    },
    hide() { el.hidden = true; screen = ""; },
  };
}

export const kicker = (t: string) => h("div", { class: "mn-kick" }, t);
export const title = (t: string, cls = "") => h("h2", { class: "mn-title " + cls }, t);
export const sub = (t: string) => h("p", { class: "mn-sub" }, t);

export function buttons(list: Btn[]): HTMLElement {
  return h("div", { class: "mn-btns" }, ...list.filter((b) => !b.hidden).map((b) =>
    h("button", { class: "mn-btn" + (b.pri ? " pri" : ""), type: "button", "aria-label": b.aria ?? b.label, onclick: () => b.on() },
      b.icon ? h("i", { html: b.icon, "aria-hidden": "true" }) : null, h("span", {}, b.label))));
}

/** Three stars; `got` filled. With `animate` they pop in one after another. */
export function stars(got: number, animate = false, max = 3): HTMLElement {
  const box = h("div", { class: "mn-stars" + (animate ? " anim" : ""), role: "img", "aria-label": L(`${got} / ${max} yıldız`, `${got} of ${max} stars`) });
  for (let i = 0; i < max; i++) box.append(h("i", { class: i < got ? "on" : "", style: `--d:${0.25 + i * 0.32}s`, html: STAR }));
  return box;
}
export const STAR = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.6l2.8 6 6.5.7-4.9 4.4 1.4 6.4L12 16.9l-5.8 3.2 1.4-6.4L2.7 9.3l6.5-.7z"/></svg>`;
export const LOCK = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>`;
export const PAUSE = `<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="5" width="4" height="14" rx="1.2" fill="currentColor"/><rect x="14" y="5" width="4" height="14" rx="1.2" fill="currentColor"/></svg>`;
export const PLAY = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13l10.5-6.5z" fill="currentColor"/></svg>`;
export const GRID = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="4" y="4" width="6.5" height="6.5" rx="1.5"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.5"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.5"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.5"/></svg>`;
export const AGAIN = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 12a8 8 0 1 0 2.4-5.7"/><path d="M4 4v4.5h4.5"/></svg>`;
export const NEXT = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h13"/><path d="M13 6l6 6-6 6"/></svg>`;

export interface Tile {
  n: string; name: string; stars: number; locked: boolean; best?: string; tag?: string; cur?: boolean; hot?: boolean;
  /** a small canvas or element preview */
  art?: Node | null;
  on: () => void;
}
/** The stage grid: numbered cards with stars, a lock or a best score. */
export function grid(tiles: Tile[], cls = ""): HTMLElement {
  return h("div", { class: "mn-grid " + cls }, ...tiles.map((t) => {
    const b = h("button", {
      class: `mn-tile${t.locked ? " locked" : ""}${t.cur ? " cur" : ""}${t.hot ? " hot" : ""}`, type: "button",
      "aria-label": t.locked ? `${t.n} · ${t.name} · ${L("kilitli", "locked")}` : `${t.n} · ${t.name} · ${t.stars}/3`,
      "aria-disabled": t.locked ? "true" : undefined,
      onclick: () => { if (!t.locked) t.on(); else { b.classList.remove("shake"); void b.offsetWidth; b.classList.add("shake"); } },
    },
      t.art ?? null,
      h("b", { class: "mn-n" }, t.n),
      t.tag ? h("em", { class: "mn-tag" }, t.tag) : null,
      h("span", { class: "mn-name" }, t.name),
      t.locked ? h("i", { class: "mn-lock", html: LOCK }) : stars(t.stars),
      t.best && !t.locked ? h("small", { class: "mn-best" }, t.best) : null);
    return b;
  }));
}

/** A row of label/value pairs for result screens. */
export function facts(rows: [string, string, string?][]): HTMLElement {
  return h("div", { class: "mn-facts" }, ...rows.map(([k, v, c]) => h("div", { class: c ?? "" }, h("span", {}, k), h("b", {}, v))));
}

/** A small tabs-like chooser inside the sheet. */
export function chips<T extends string>(items: [T, string][], value: T, pick: (v: T) => void, label: string): HTMLElement {
  const box = h("div", { class: "mn-chips", role: "radiogroup", "aria-label": label });
  for (const [v, t] of items) {
    const b = h("button", { type: "button", role: "radio", "aria-checked": String(v === value), class: v === value ? "on" : "", onclick: () => pick(v) }, t);
    box.append(b);
  }
  return box;
}

/** A round pause button for the corner of the arena. */
export function pauseButton(on: () => void): HTMLButtonElement {
  const b = h("button", { class: "mn-pause", type: "button", "aria-label": L("Duraklat", "Pause"), title: L("Duraklat (P)", "Pause (P)"), html: PAUSE }) as HTMLButtonElement;
  b.addEventListener("pointerdown", (e) => e.stopPropagation());
  b.addEventListener("click", () => on());
  return b;
}
