// Online hockey messages. The host simulates and sends a compact snapshot 20 times a second; the guest sends
// where its finger wants its paddle. Pure, no DOM.
import type { World } from "./engine";

export interface Snap {
  /** puck x, y, vx, vy (rounded) */ p: number[];
  /** paddles x0, y0, x1, y1 */ a: number[];
  /** score */ s: number[];
  /** phase: 0 play, 1 goal pause, 2 match over */ ph: number;
  /** paddle hits so far, speed of the last one */ h: number; hv: number;
  /** wall bounces so far */ wc: number;
  /** who scored last (-1 none) */ gs: number;
}

export function snapshot(w: World, ph: number, hits: number, hv: number, walls: number, gs: number): Snap {
  const r = Math.round;
  return {
    p: [r(w.puck.x), r(w.puck.y), r(w.puck.vx), r(w.puck.vy)],
    a: [r(w.pads[0].x), r(w.pads[0].y), r(w.pads[1].x), r(w.pads[1].y)],
    s: [w.score[0], w.score[1]], ph, h: hits, hv: r(hv), wc: walls, gs,
  };
}

const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
/** Validates a snapshot from the network. */
export function readSnap(d: unknown): Snap | null {
  const o = d as Snap;
  if (!o || !Array.isArray(o.p) || o.p.length !== 4 || !o.p.every(num) || !Array.isArray(o.a) || o.a.length !== 4 || !o.a.every(num)) return null;
  if (!Array.isArray(o.s) || o.s.length !== 2 || !o.s.every(num) || !num(o.ph) || !num(o.h) || !num(o.wc) || !num(o.gs)) return null;
  return { ...o, hv: num(o.hv) ? o.hv : 0 };
}
/** A guest's paddle target, validated. */
export function readInput(d: unknown): { x: number; y: number } | null {
  const o = d as { x: number; y: number };
  return o && num(o.x) && num(o.y) ? { x: o.x, y: o.y } : null;
}
