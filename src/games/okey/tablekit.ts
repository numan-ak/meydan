// Shared furniture for the two table games (Okey and Batak):
// - immersive(): a class on <html> so the table can take the whole screen on phones held sideways;
// - fly(): a tile or card gliding from one place on the table to another (draws, discards, tricks);
// - Clock: an optional turn timer that pauses while the app is in the background;
// - stats(): small persistent records;
// - sheet(): the table settings panel laid over the felt;
// - Tips: first-time hints that point at what to do next, shown once each.
import { h } from "../../core/dom";
import { L } from "../../core/i18n";
import type { Host } from "../../core/shell";
import { load, save } from "../../core/store";
import "./tablekit.css";

export const reduced = (): boolean => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Marks <html> while the game is open, for the full-screen sideways layout. */
export function immersive(host: Host, cls: string): void {
  const root = document.documentElement;
  root.classList.add("tb-on", cls);
  // sideways, the page doesn't scroll: the AI console opens over the table from a button in the left rail
  const icon = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="3"/><path d="M7 9l3 3-3 3M12 15h5"/></svg>`;
  const game = host.stage.closest(".game");
  const btn = h("button", { class: "tb-conbtn", type: "button", "aria-label": L("Yapay zekâ konsolu", "AI console"), title: L("Yapay zekâ konsolu", "AI console"), html: icon,
    onclick: () => root.classList.toggle("tb-con") });
  const close = h("button", { class: "tb-conx", type: "button", "aria-label": L("Konsolu kapat", "Close the console"), onclick: () => root.classList.remove("tb-con") }, "✕");
  game?.querySelector(".g-top")?.append(btn);
  game?.querySelector(".console")?.prepend(close);
  host.onExit(() => { root.classList.remove("tb-on", "tb-con", cls); btn.remove(); close.remove(); });
}

let layer: HTMLElement | null = null;
const flyLayer = () => {
  if (!layer || !layer.isConnected) { layer = h("div", { class: "tb-fly", "aria-hidden": "true" }); document.body.append(layer); }
  return layer;
};
export interface FlyOpts { ms?: number; delay?: number; rot?: number; rot0?: number; arc?: number; fade?: boolean; ease?: string }
/**
 * Moves `node` (a fresh tile/card element) from rectangle `a` to rectangle `b` in screen space, then removes it.
 * The node is laid out at `b`'s size; the start is a scaled translate, so only transforms animate.
 */
export function fly(node: HTMLElement, a: DOMRect | null, b: DOMRect | null, o: FlyOpts = {}): Promise<void> {
  if (!a || !b || reduced() || document.hidden || !b.width || !a.width) return Promise.resolve();
  const ms = o.ms ?? 380;
  node.classList.add("tb-flying");
  node.style.cssText += `;position:fixed;left:${b.left}px;top:${b.top}px;width:${b.width}px;height:${b.height}px;margin:0;--tw:${b.width}px;--cw:${b.width}px;`;
  flyLayer().append(node);
  const dx = a.left + a.width / 2 - (b.left + b.width / 2), dy = a.top + a.height / 2 - (b.top + b.height / 2);
  const s = a.width / b.width;
  const arc = o.arc ?? -18;
  const frames: Keyframe[] = [
    { transform: `translate(${dx}px, ${dy}px) scale(${s}) rotate(${o.rot0 ?? 0}deg)`, opacity: o.fade ? 0 : 1 },
    { transform: `translate(${dx * 0.45}px, ${dy * 0.45 + arc}px) scale(${(s + 1) / 2 * 1.06}) rotate(${((o.rot0 ?? 0) + (o.rot ?? 0)) / 2}deg)`, opacity: 1, offset: 0.55 },
    { transform: `translate(0, 0) scale(1) rotate(${o.rot ?? 0}deg)`, opacity: 1 },
  ];
  return new Promise((res) => {
    let done = false;
    const end = () => { if (done) return; done = true; node.remove(); res(); };
    try {
      const an = node.animate(frames, { duration: ms, delay: o.delay ?? 0, easing: o.ease ?? "cubic-bezier(.3,.7,.2,1)", fill: "both" });
      an.onfinish = end; an.oncancel = end;
    } catch { end(); }
    setTimeout(end, ms + (o.delay ?? 0) + 400);
  });
}
/** Hides `el` until `p` settles (so a flying copy doesn't double the real one). */
export function holdUntil(el: Element | null | undefined, p: Promise<void>): void {
  if (!el) return;
  (el as HTMLElement).style.visibility = "hidden";
  p.then(() => { (el as HTMLElement).style.visibility = ""; });
}
export const rectOf = (el: Element | null | undefined): DOMRect | null => {
  if (!el || !(el as HTMLElement).isConnected) return null;
  const r = el.getBoundingClientRect();
  return r.width ? r : null;
};

/**
 * A turn timer. run(key, secs, onExpire) starts it for a turn (the same key keeps it running); it pauses while
 * the page is hidden, so putting the app in the background never costs a move. `paint` gets the fraction left.
 */
export class Clock {
  private key = "";
  private left = 0;
  private last = 0;
  private iv = 0;
  private total = 1;
  private expire: (() => void) | null = null;
  constructor(private paint: (frac: number, secs: number) => void) {}
  get running(): boolean { return !!this.key; }
  run(key: string, secs: number, onExpire: () => void): void {
    if (key === this.key) { this.expire = onExpire; return; }
    this.stop();
    if (secs <= 0) return;
    this.key = key; this.left = secs * 1000; this.total = secs * 1000; this.expire = onExpire; this.last = performance.now();
    this.iv = window.setInterval(() => this.tick(), 200);
    this.paint(1, secs);
  }
  private tick() {
    const now = performance.now();
    if (!document.hidden) this.left -= now - this.last;
    this.last = now;
    const f = Math.max(0, this.left / this.total);
    this.paint(f, Math.ceil(Math.max(0, this.left) / 1000));
    if (this.left <= 0) { const fn = this.expire; this.stop(); fn?.(); }
  }
  stop(): void {
    if (this.iv) clearInterval(this.iv);
    this.iv = 0;
    if (this.key) { this.key = ""; this.paint(-1, 0); }
  }
}

/** Small persistent counters (wins, streaks, records). */
export function stats<T extends Record<string, number>>(key: string, init: T) {
  const get = (): T => ({ ...init, ...load<Partial<T>>(key, {}) });
  return {
    get,
    add(patch: Partial<Record<keyof T, number>>): T {
      const s = get() as Record<string, number>;
      for (const [k, v] of Object.entries(patch)) s[k] = (s[k] ?? 0) + (v as number);
      save(key, s);
      return s as T;
    },
    set(patch: Partial<T>): T { const s = { ...get(), ...patch }; save(key, s); return s; },
    reset(): void { save(key, {}); },
  };
}

export interface Sheet { el: HTMLElement; body: HTMLElement; open(): void; close(): void; readonly isOpen: boolean }
/** A panel over the table (settings, records). Escape, the close button or a tap outside closes it. */
export function sheet(parent: HTMLElement, title: () => string, onOpen?: () => void): Sheet {
  const body = h("div", { class: "tb-shb" });
  const x = h("button", { class: "tb-shx", type: "button", "aria-label": L("Kapat", "Close") }, "✕");
  const box = h("div", { class: "tb-shbox", role: "dialog", "aria-modal": "true" }, h("div", { class: "tb-shh" }, h("b", {}, ""), x), body);
  const el = h("div", { class: "tb-sheet", hidden: true }, box);
  parent.append(el);
  let open = false;
  const close = () => { open = false; el.hidden = true; };
  x.addEventListener("click", close);
  el.addEventListener("pointerdown", (e) => { if (e.target === el) close(); });
  document.addEventListener("keydown", (e) => { if (open && e.key === "Escape") close(); });
  return {
    el, body,
    get isOpen() { return open; },
    open() { (box.querySelector(".tb-shh b") as HTMLElement).textContent = title(); onOpen?.(); open = true; el.hidden = false; x.focus({ preventScroll: true }); },
    close,
  };
}
/** A labelled row of choices for a settings sheet. */
export function choiceRow<T extends string | number>(label: string, items: [T, string][], value: T, pick: (v: T) => void, note?: string): HTMLElement {
  const box = h("div", { class: "tb-seg", role: "radiogroup", "aria-label": label });
  const paint = (v: T) => box.querySelectorAll("button").forEach((b) => { const on = b.dataset.v === String(v); b.classList.toggle("on", on); b.setAttribute("aria-checked", String(on)); });
  for (const [v, t] of items) box.append(h("button", { type: "button", role: "radio", "data-v": String(v), onclick: () => { paint(v); pick(v); } }, t));
  paint(value);
  return h("div", { class: "tb-row" }, h("span", { class: "tb-rl" }, label), box, note ? h("small", { class: "tb-rn" }, note) : "");
}

/**
 * First-time hints: tips.show(id, text) shows a hint bubble once per id (until dismissed); "Hide tips" turns
 * them all off. The bubble sits in `parent` (the table) so it never covers the player's own tiles.
 */
export class Tips {
  private el: HTMLElement;
  private cur = "";
  constructor(parent: HTMLElement, private game: string) {
    this.el = h("div", { class: "tb-tip", hidden: true, role: "note" });
    parent.append(this.el);
  }
  get off(): boolean { return load<boolean>(`tips.${this.game}.off`, false); }
  set off(v: boolean) { save(`tips.${this.game}.off`, v); if (v) this.hide(); }
  seen(id: string): boolean { return load<boolean>(`tips.${this.game}.${id}`, false); }
  reset(): void { save(`tips.${this.game}.off`, false); for (const k of Object.keys(localStorage)) if (k.includes(`tips.${this.game}.`)) localStorage.removeItem(k); }
  show(id: string, text: string): void {
    if (this.off || this.seen(id)) { if (this.cur === id) this.hide(); return; }
    if (this.cur === id && !this.el.hidden) return;
    this.cur = id;
    this.el.replaceChildren(
      h("span", { class: "tb-tipi", "aria-hidden": "true" }, "?"),
      h("span", { class: "tb-tipt" }, text),
      h("button", { type: "button", class: "tb-tipok", onclick: () => { save(`tips.${this.game}.${id}`, true); this.hide(); } }, L("Tamam", "OK")),
      h("button", { type: "button", class: "tb-tipoff", onclick: () => { this.off = true; } }, L("İpuçlarını kapat", "Hide tips")));
    this.el.hidden = false;
  }
  /** Marks a tip done (the player did the thing) and hides it if showing. */
  done(id: string): void { if (!this.seen(id)) save(`tips.${this.game}.${id}`, true); if (this.cur === id) this.hide(); }
  hide(): void { this.el.hidden = true; this.cur = ""; }
}

/** A tiny haptic tick where the platform has one (Android browsers, the native wrapper). */
export function buzz(ms = 12): void {
  try { if (!reduced()) navigator.vibrate?.(ms); } catch { /* ignore */ }
}
