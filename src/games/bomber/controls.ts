// Touch controls for Blast: a thumb stick, a big bomb button, and dragging on the arena itself.
// A d-pad of four separate buttons loses the direction when the thumb rolls from one button to the next;
// a stick follows the thumb continuously, which is what a real-time game needs.
import { h } from "../../core/dom";
import { L } from "../../core/i18n";
import { dirFrom } from "./stick";

export interface StickHandlers {
  /** The held direction changed: 0 up, 1 right, 2 down, 3 left, -1 none. */
  dir(d: number): void;
  bomb(): void;
}

export function stickControls(arena: HTMLElement, on: StickHandlers): HTMLElement {
  let cur = -1;
  const set = (d: number) => { if (d !== cur) { cur = d; on.dir(d); if (d >= 0) navigator.vibrate?.(5); } };

  // The stick: the base stays put; the knob follows the thumb.
  const knob = h("i", { class: "bm-knob" });
  const arrows = ["▲", "▶", "▼", "◀"].map((t, i) => h("span", { class: `bm-ar a${i}` }, t));
  const stick = h("div", { class: "bm-stick", "aria-hidden": "true" }, ...arrows, knob);
  let sid = -1;
  const move = (e: PointerEvent) => {
    const r = stick.getBoundingClientRect();
    const dx = e.clientX - (r.left + r.width / 2), dy = e.clientY - (r.top + r.height / 2);
    const max = r.width * 0.32, k = Math.min(1, max / (Math.hypot(dx, dy) || 1));
    knob.style.transform = `translate(${dx * k}px, ${dy * k}px)`;
    set(dirFrom(dx, dy, cur));
    arrows.forEach((a, i) => a.classList.toggle("on", i === cur));
  };
  const end = (e: PointerEvent) => {
    if (e.pointerId !== sid) return;
    sid = -1;
    knob.style.transform = "";
    arrows.forEach((a) => a.classList.remove("on"));
    set(-1);
  };
  stick.addEventListener("pointerdown", (e) => { e.preventDefault(); sid = e.pointerId; stick.setPointerCapture?.(e.pointerId); move(e); });
  stick.addEventListener("pointermove", (e) => { if (e.pointerId === sid) move(e); });
  for (const ev of ["pointerup", "pointercancel", "lostpointercapture"] as const) stick.addEventListener(ev, end);

  // The bomb button reacts on touch-down, with its own finger, so steering and bombing work together.
  const bomb = h("button", { class: "bm-bomb", type: "button", "aria-label": L("Bomba bırak", "Drop a bomb") }, h("b", {}, L("BOMBA", "BOMB")));
  bomb.addEventListener("pointerdown", (e) => { e.preventDefault(); bomb.classList.add("on"); navigator.vibrate?.(14); on.bomb(); });
  for (const ev of ["pointerup", "pointercancel", "pointerleave"] as const) bomb.addEventListener(ev, () => bomb.classList.remove("on"));
  bomb.addEventListener("contextmenu", (e) => e.preventDefault());

  // Dragging on the arena works as a floating stick that starts where the finger lands.
  let aid = -1, ax = 0, ay = 0;
  arena.addEventListener("pointerdown", (e) => { if (e.pointerType === "mouse" || aid >= 0) return; aid = e.pointerId; ax = e.clientX; ay = e.clientY; arena.setPointerCapture?.(e.pointerId); });
  arena.addEventListener("pointermove", (e) => {
    if (e.pointerId !== aid) return;
    const dx = e.clientX - ax, dy = e.clientY - ay;
    set(dirFrom(dx, dy, cur));
    // Re-centre the floating stick when the thumb runs far, so reversing never needs a long slide back.
    const far = Math.hypot(dx, dy);
    if (far > 60) { ax = e.clientX - (dx / far) * 60; ay = e.clientY - (dy / far) * 60; }
  });
  for (const ev of ["pointerup", "pointercancel"] as const) arena.addEventListener(ev, (e) => { if (e.pointerId === aid) { aid = -1; set(-1); } });

  return h("div", { class: "bm-pad" }, stick, h("small", { class: "bm-tip" }, L("Yönlendirmek için çubuğu ya da arenayı sürükle", "Drag the stick or the arena to steer")), bomb);
}
