// A floating thumb stick (the same feel as the Paket game): the base appears exactly where the thumb lands
// anywhere in the touch zones, the knob follows the thumb, and past 44 px the base is dragged along behind it.
// Each stick tracks one pointer, so another finger can press buttons at the same time.
import { h } from "../../../core/dom";
import { FLOAT_DEAD, dirFrom, follow } from "../stick";
import "./sideways.css";

export interface FloatStick {
  /** the base and knob (append once; it is position: fixed) */
  readonly el: HTMLElement;
  /** a faint resting hint for a zone: where to put the thumb */
  rest(zone: HTMLElement, label?: string): void;
  /** stops tracking (e.g. on blur) */
  cancel(): void;
}

export interface FloatOpts {
  /** 4-way direction changed: 0 up, 1 right, 2 down, 3 left, -1 none */
  dir?(d: number): void;
  /** analogue vector, each axis -1..1 (0,0 when released) */
  vec?(x: number, y: number): void;
  /** called on touch-down; return false to ignore this touch (e.g. game not running) */
  accept?(e: PointerEvent): boolean;
  /** called on a short tap that never moved (e.g. to start or restart a round) */
  tap?(): void;
}

export function floatStick(zones: HTMLElement[], o: FloatOpts): FloatStick {
  const knob = h("i", {});
  const arrows = ["▲", "▶", "▼", "◀"].map((t, i) => h("b", { class: "d" + i }, t));
  const el = h("div", { class: "fs-joy", "aria-hidden": "true" }, ...arrows, knob);
  let id = -1, ox = 0, oy = 0, cur = -1, moved = false, t0 = 0, zone: HTMLElement | null = null;
  const setDir = (d: number) => {
    if (d === cur) return;
    cur = d;
    arrows.forEach((a, i) => a.classList.toggle("on", i === d));
    if (d >= 0) navigator.vibrate?.(5);
    o.dir?.(d);
  };
  const place = () => { el.style.left = ox + "px"; el.style.top = oy + "px"; };
  const end = (e?: PointerEvent) => {
    if (id < 0 || (e && e.pointerId !== id)) return;
    id = -1;
    el.classList.remove("on");
    zone?.classList.remove("live");
    knob.style.transform = "";
    setDir(-1);
    o.vec?.(0, 0);
    if (e && e.type === "pointerup" && !moved && performance.now() - t0 < 300) o.tap?.();
  };
  for (const z of zones) {
    z.classList.add("fs-zone");
    z.addEventListener("pointerdown", (e) => {
      if (id >= 0 || e.pointerType === "mouse") return;
      if (o.accept && !o.accept(e)) return;
      e.preventDefault();
      el.style.setProperty("--accent", getComputedStyle(z).getPropertyValue("--accent"));
      id = e.pointerId; ox = e.clientX; oy = e.clientY; moved = false; t0 = performance.now(); zone = z;
      z.setPointerCapture?.(e.pointerId);
      z.classList.add("live");
      place();
      knob.style.transform = "";
      el.classList.add("on");
    });
    z.addEventListener("pointermove", (e) => {
      if (e.pointerId !== id) return;
      const f = follow(ox, oy, e.clientX, e.clientY);
      if (f.ox !== ox || f.oy !== oy) { ox = f.ox; oy = f.oy; place(); }
      const d = Math.hypot(f.dx, f.dy);
      if (d >= FLOAT_DEAD) moved = true;
      knob.style.transform = `translate(${f.dx}px, ${f.dy}px)`;
      setDir(dirFrom(f.dx, f.dy, cur, FLOAT_DEAD));
      const m = d < FLOAT_DEAD ? 0 : Math.min(1, (d - FLOAT_DEAD) / 28);
      o.vec?.(d ? (f.dx / d) * m : 0, d ? (f.dy / d) * m : 0);
    });
    for (const ev of ["pointerup", "pointercancel", "lostpointercapture"] as const) z.addEventListener(ev, end);
    z.addEventListener("contextmenu", (e) => e.preventDefault());
  }
  return {
    el,
    rest(z, label) { z.append(h("div", { class: "fs-rest" }, label ? h("span", {}, label) : null)); },
    cancel: () => end(),
  };
}
