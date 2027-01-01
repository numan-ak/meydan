// Shared board-game furniture for chess, tavla, dama, connect4, sudoku and mines:
// - fit(): measures the room the stage has below the shell's header, so boards fill the screen
//   on phones held either way and on desktops, whatever the header looks like;
// - side(): a small panel next to the board (a mirror of the status line and quick buttons) that
//   only shows when a phone is held sideways and the status line in the header is out of reach;
// - endCard(): the end-of-game card laid over the board, with the next step one tap away;
// - howTo(): a one-line goal for first-time players, dismissed for good with one tap.
import { h } from "../../core/dom";
import { L } from "../../core/i18n";
import type { Host } from "../../core/shell";
import { load, save } from "../../core/store";
import "./kit.css";

/** Keeps `--fit` (px of height from the stage's top to the bottom of the window) on `col` up to date. */
export function fit(host: Host, col: HTMLElement): void {
  const run = () => {
    if (host.closed) return;
    const r = host.stage.getBoundingClientRect();
    // The page may be scrolled; measure from the top of the document.
    const top = Math.max(0, r.top + (window.scrollY || 0));
    const avail = Math.max(240, window.innerHeight - top);
    col.style.setProperty("--fit", avail + "px");
    col.style.setProperty("--win-h", window.innerHeight + "px");
    col.classList.toggle("k-land", window.innerWidth > window.innerHeight && window.innerHeight <= 520);
  };
  run();
  requestAnimationFrame(run);
  for (const ms of [120, 400, 1200]) setTimeout(run, ms);
  host.on("resize", run);
  host.on("orientationchange", () => setTimeout(run, 250));
  const fonts = (document as Document & { fonts?: { ready: Promise<unknown> } }).fonts;
  fonts?.ready.then(run).catch(() => {});
}

export interface QuickBtn { icon: string; label: string; onclick: () => void; on?: boolean; off?: boolean }
export interface Side { el: HTMLElement; body: HTMLElement; buttons(btns: QuickBtn[]): void }
export interface SideOpts {
  /** Phones held sideways: hide the control row and add a Settings button that opens it as a sheet over the board. */
  settings?: boolean;
}

/**
 * A panel beside the board for phones held sideways: it repeats the status line (the shell hides it there)
 * and can hold quick buttons. Hidden by CSS in every other layout. Wraps host.status to mirror it.
 */
export function side(host: Host, col: HTMLElement, opts: SideOpts = {}): Side {
  const stat = h("div", { class: "k-stat", "aria-hidden": "true" });
  const body = h("div", { class: "k-sbody" });
  const row = h("div", { class: "k-qrow" });
  const el = h("div", { class: "k-side" }, stat, body, row);
  col.append(el);
  let gear: HTMLButtonElement | null = null;
  if (opts.settings) {
    const root = document.documentElement;
    const sheet = (on: boolean) => { root.classList.toggle("k-sheet", on); gear?.setAttribute("aria-expanded", String(on)); };
    col.classList.add("k-setg");
    gear = h("button", { class: "k-q k-gear", "aria-label": L("Ayarlar", "Settings"), title: L("Ayarlar", "Settings"), "aria-expanded": "false", onclick: () => sheet(!root.classList.contains("k-sheet")) },
      h("span", { html: ICON.gear }), h("small", {}, L("Ayarlar", "Settings"))) as HTMLButtonElement;
    row.append(gear);
    const shade = h("div", { class: "k-shade", onclick: () => sheet(false) });
    const close = h("button", { class: "btn k-close", "data-keep": true, onclick: () => sheet(false) }, L("Kapat", "Close"));
    col.append(shade);
    host.controls.append(close);
    // a button that does something (New game, Undo, Play a friend…) also closes the sheet
    host.controls.addEventListener("click", (e) => { const t = (e.target as HTMLElement).closest("button"); if (t?.classList.contains("btn")) sheet(false); });
    host.on("keydown", (e) => { if (e.key === "Escape") sheet(false); });
    host.onExit(() => root.classList.remove("k-sheet"));
  }
  const orig = host.status.bind(host);
  host.status = (html, tone = "") => {
    orig(html, tone);
    stat.className = "k-stat " + tone;
    stat.innerHTML = html;
  };
  return {
    el,
    body,
    buttons(btns) {
      row.replaceChildren(...btns.map((b) => h("button", { class: "k-q" + (b.on ? " on" : ""), "aria-label": b.label, title: b.label, disabled: !!b.off, onclick: () => b.onclick() }, h("span", { html: b.icon }), h("small", {}, b.label))));
      if (gear) row.append(gear);
    },
  };
}

export interface EndAction { label: string; pri?: boolean; onclick: () => void }
export interface EndOpts { title: string; sub?: string; tone?: "good" | "bad" | "warn" | ""; icon?: string; actions?: EndAction[] }
export interface EndCard { show(o: EndOpts): void; hide(): void; readonly open: boolean }

/** The end-of-game card over the board. "Look at the board" folds it into a small chip that reopens it. */
export function endCard(wrap: HTMLElement): EndCard {
  const card = h("div", { class: "k-end", role: "dialog", "aria-live": "polite", hidden: true });
  const chip = h("button", { class: "k-endchip", hidden: true, onclick: () => { chip.hidden = true; card.hidden = false; } });
  wrap.append(card, chip);
  let isOpen = false;
  return {
    get open() { return isOpen; },
    show(o) {
      isOpen = true;
      const acts = (o.actions ?? []).map((a) => h("button", { class: "btn" + (a.pri ? " pri" : ""), onclick: () => a.onclick() }, a.label));
      card.className = "k-end " + (o.tone ?? "");
      card.replaceChildren(h("div", { class: "k-endbox" },
        o.icon ? h("div", { class: "k-endico", html: o.icon }) : null,
        h("b", { class: "k-endt" }, o.title),
        o.sub ? h("p", { class: "k-ends" }, o.sub) : null,
        acts.length ? h("div", { class: "k-enda" }, ...acts) : null,
        h("button", { class: "k-endpeek", onclick: () => { card.hidden = true; chip.hidden = false; } }, L("Tahtaya bak", "Look at the board"))));
      chip.className = "k-endchip " + (o.tone ?? "");
      chip.textContent = o.title;
      chip.hidden = true;
      card.hidden = false;
      card.classList.remove("in");
      void card.offsetWidth;
      card.classList.add("in");
    },
    hide() { isOpen = false; card.hidden = true; chip.hidden = true; },
  };
}

/** A one-line goal for first-time players; "Got it" hides it for good. */
export function howTo(parent: HTMLElement, id: string, text: () => string, before?: Node | null): HTMLElement | null {
  if (load<boolean>("howto." + id, false)) return null;
  const el = h("div", { class: "k-how" },
    h("span", { class: "k-howi", "aria-hidden": "true" }, "?"),
    h("span", { class: "k-howt" }, text()),
    h("button", { class: "k-howx", onclick: () => { save("howto." + id, true); el.remove(); } }, L("Anladım", "Got it")));
  parent.insertBefore(el, before ?? null);
  return el;
}

/** Small inline icons (stroke follows currentColor). */
export const ICON = {
  undo: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 14 4 9l5-5"/><path d="M4 9h10a6 6 0 0 1 0 12h-3"/></svg>`,
  flip: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M7 4v16"/><path d="m3 8 4-4 4 4"/><path d="M17 20V4"/><path d="m21 16-4 4-4-4"/></svg>`,
  plus: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>`,
  bulb: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18h6M10 22h4"/><path d="M12 2a7 7 0 0 0-4 12.7c.6.5 1 1.3 1 2.1V17h6v-.2c0-.8.4-1.6 1-2.1A7 7 0 0 0 12 2z"/></svg>`,
  flag: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 22V3"/><path d="M5 4h12l-2.5 4L17 12H5"/></svg>`,
  trophy: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0z"/><path d="M17 5h3v2a3 3 0 0 1-3 3M7 5H4v2a3 3 0 0 0 3 3"/></svg>`,
  even: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M8 10h8M8 14h8"/></svg>`,
  cross: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="m9 9 6 6M15 9l-6 6"/></svg>`,
  gear: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h10M18 7h2M4 17h4M12 17h8"/><circle cx="16" cy="7" r="2.2"/><circle cx="10" cy="17" r="2.2"/></svg>`,
  boom: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M5.6 18.4l2.1-2.1M16.3 7.7l2.1-2.1"/><circle cx="12" cy="12" r="4.5" fill="currentColor"/></svg>`,
};
