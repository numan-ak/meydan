// Pause on app background: when the page is hidden in the middle of a solo game, the game holds still and,
// once the player is back, counts 3-2-1 over the arena before play resumes (nobody comes back to a lost life).
import type { Host } from "../../../core/shell";

export interface Away {
  /** true while the game should not advance (hidden, or counting down after coming back) */
  held(now: number): boolean;
  /** draws the dim layer and the count over a canvas of the given logical size */
  draw(g: CanvasRenderingContext2D, w: number, h: number, now: number, color?: string): void;
}

export function awayGuard(host: Host, active: () => boolean, ms = 1500): Away {
  let until = 0;
  const on = () => {
    if (document.hidden) { if (active()) until = Infinity; }
    else if (until === Infinity) until = performance.now() + ms;
  };
  document.addEventListener("visibilitychange", on);
  host.onExit(() => document.removeEventListener("visibilitychange", on));
  return {
    held(now) {
      // the shell's "turn your phone" overlay (html.ov-on) also holds the game, then counts down once it lifts
      const veiled = document.documentElement.classList.contains("ov-on");
      if (veiled && active()) until = Infinity;
      else if (!veiled && !document.hidden && until === Infinity) until = now + ms;
      return now < until;
    },
    draw(g, w, h, now, color = "#f6f4ff") {
      if (now >= until || until === Infinity) return;
      const left = until - now, n = Math.max(1, Math.ceil(left / (ms / 3)));
      const k = 1 - ((left % (ms / 3)) / (ms / 3));
      g.save();
      g.fillStyle = "rgba(6,5,14,.5)"; g.fillRect(0, 0, w, h);
      g.textAlign = "center"; g.textBaseline = "middle";
      g.globalAlpha = 1 - k * 0.6;
      g.fillStyle = color; g.font = `900 ${Math.round(Math.min(w, h) * (0.2 + 0.05 * k))}px system-ui, sans-serif`;
      g.fillText(String(n), w / 2, h / 2);
      g.restore();
    },
  };
}
