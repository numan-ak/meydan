// Futbol artwork: the stadium (stands, floodlights, LED boards, the mown pitch) cached in one layer, and the
// players drawn from above as little animated figures in their kits. Everything is in world metres.
import { BOX_D, BOX_W, CIRCLE, GOAL_D, GOAL_W, PL, PW, type Player } from "./engine";
import type { Kit } from "./kits";

/** The world the stadium layer covers: the pitch plus the margin (boards) plus the stands. */
export const MX = 7.5, MY = 6.5;
const HAIR = ["#1b1410", "#2e1d12", "#5a3a1e", "#c9a05a", "#8a4a24", "#0d0d0f", "#3b2a1a"];
const SKIN = ["#e8b894", "#c68a60", "#8d5a3a", "#f1c9a5", "#a8714b", "#d9a27a"];
/** Floodlight masts, just outside the corners. */
export const LIGHTS: [number, number][] = [[-5, -4.5], [PL + 5, -4.5], [PL + 5, PW + 4.5], [-5, PW + 4.5]];

export interface Layer { c: HTMLCanvasElement; pxm: number }

/** Paints the stadium once. `pxm` pixels per metre (device pixels). */
export function stadium(kits: [Kit, Kit], pxm: number, seed = 7): Layer {
  const Wm = PL + 2 * MX, Hm = PW + 2 * MY;
  const c = document.createElement("canvas");
  c.width = Math.round(Wm * pxm); c.height = Math.round(Hm * pxm);
  const x = c.getContext("2d")!;
  x.scale(pxm, pxm); x.translate(MX, MY);
  let s = seed;
  const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };

  // night sky around the stands
  x.fillStyle = "#04070a"; x.fillRect(-MX, -MY, Wm, Hm);
  // stands: tiers of seats with a crowd, darker towards the back
  const stand = (x0: number, y0: number, w: number, h: number, vertical: boolean) => {
    const gr = vertical ? x.createLinearGradient(x0 + (x0 < 0 ? 0 : w), 0, x0 + (x0 < 0 ? w : 0), 0) : x.createLinearGradient(0, y0 + (y0 < 0 ? 0 : h), 0, y0 + (y0 < 0 ? h : 0));
    gr.addColorStop(0, "#070b10"); gr.addColorStop(1, "#111a22");
    x.fillStyle = gr; x.fillRect(x0, y0, w, h);
    const cols = [kits[0].col, kits[0].alt, kits[1].col, kits[1].alt, "#cfd6e0", "#8a93a3", "#3a4350", "#5b6575", "#2a3038"];
    const n = Math.round(w * h * 5.5);
    for (let i = 0; i < n; i++) {
      const px = x0 + rnd() * w, py = y0 + rnd() * h;
      const back = vertical ? Math.abs(px - (x0 < 0 ? x0 + w : x0)) / w : Math.abs(py - (y0 < 0 ? y0 + h : y0)) / h;
      // home fans behind the left goal wear team 0's colours, away fans on the right
      let ci = Math.floor(rnd() * cols.length);
      if (vertical && rnd() < 0.55) ci = x0 < 0 ? (rnd() < 0.7 ? 0 : 1) : (rnd() < 0.7 ? 2 : 3);
      x.globalAlpha = 0.5 - back * 0.32;
      x.fillStyle = cols[ci];
      x.fillRect(px, py, 0.16, 0.16);
    }
    x.globalAlpha = 1;
    // aisles
    x.strokeStyle = "rgba(0,0,0,.35)"; x.lineWidth = 0.18;
    for (let k = 1; k < 4; k++) {
      x.beginPath();
      if (vertical) { const yy = y0 + (h * k) / 4; x.moveTo(x0, yy); x.lineTo(x0 + w, yy); } else { const xx = x0 + (w * k) / 4; x.moveTo(xx, y0); x.lineTo(xx, y0 + h); }
      x.stroke();
    }
  };
  const M = 2.2;
  stand(-MX, -MY, Wm, MY - M - 0.2, false);
  stand(-MX, PW + M + 0.2, Wm, MY - M - 0.2, false);
  stand(-MX, -M - 0.2, MX - M - 0.2, PW + 2 * M + 0.4, true);
  stand(PL + M + 0.2, -M - 0.2, MX - M - 0.2, PW + 2 * M + 0.4, true);

  // the apron between the stands and the cage
  x.fillStyle = "#0a1410"; x.beginPath(); x.roundRect(-M - 0.2, -M - 0.2, PL + 2 * M + 0.4, PW + 2 * M + 0.4, 1.8); x.fill();
  // LED boards along the long sides
  for (const y0 of [-1.55, PW + 0.85]) {
    x.fillStyle = "#070a12"; x.fillRect(0.5, y0, PL - 1, 0.7);
    x.save(); x.beginPath(); x.rect(0.5, y0, PL - 1, 0.7); x.clip();
    x.font = "900 0.52px system-ui, sans-serif"; x.textBaseline = "middle";
    for (let i = 0, xx = 1.2; xx < PL; i++) {
      const txt = i % 2 ? "MEYDAN" : "FUTBOL";
      x.fillStyle = i % 3 === 0 ? kits[0].col : i % 3 === 1 ? "#5fe08a" : kits[1].col;
      x.globalAlpha = 0.7;
      x.fillText(txt, xx, y0 + 0.37);
      xx += x.measureText(txt).width + 2.2;
    }
    x.globalAlpha = 1; x.restore();
    x.strokeStyle = "rgba(255,255,255,.06)"; x.lineWidth = 0.05; x.strokeRect(0.5, y0, PL - 1, 0.7);
  }
  // the cage boards
  x.fillStyle = "#0c1a13"; x.beginPath(); x.roundRect(-0.9, -0.9, PL + 1.8, PW + 1.8, 1.4); x.fill();

  // grass: mown stripes crossed with a faint checker, then a fine grain
  x.save(); x.beginPath(); x.roundRect(0, 0, PL, PW, 0.9); x.clip();
  const stripe = 3;
  for (let i = 0; i * stripe < PL; i++) { x.fillStyle = i % 2 ? "#14502f" : "#186036"; x.fillRect(i * stripe, 0, stripe, PW); }
  for (let j = 0; j * stripe < PW; j++) if (j % 2) { x.fillStyle = "rgba(0,0,0,.05)"; x.fillRect(0, j * stripe, PL, stripe); }
  for (let i = 0; i < PL * PW * 7; i++) {
    x.fillStyle = rnd() < 0.5 ? "rgba(0,0,0,.08)" : "rgba(160,255,190,.05)";
    x.fillRect(rnd() * PL, rnd() * PW, 0.07 + rnd() * 0.08, 0.07 + rnd() * 0.08);
  }
  // wear in the goalmouths and the centre spot
  for (const [gx, r] of [[1.6, 3], [PL - 1.6, 3], [PL / 2, 2]] as const) {
    const gr = x.createRadialGradient(gx, PW / 2, 0, gx, PW / 2, r);
    gr.addColorStop(0, "rgba(90,70,40,.22)"); gr.addColorStop(1, "rgba(90,70,40,0)");
    x.fillStyle = gr; x.fillRect(gx - r, PW / 2 - r, 2 * r, 2 * r);
  }
  // floodlight pools: four warm-white lights, added on top
  x.globalCompositeOperation = "lighter";
  for (const [lx, ly] of LIGHTS) {
    const gr = x.createRadialGradient(lx, ly, 2, lx, ly, PL * 0.75);
    gr.addColorStop(0, "rgba(255,250,225,.16)"); gr.addColorStop(0.5, "rgba(255,250,225,.05)"); gr.addColorStop(1, "rgba(255,250,225,0)");
    x.fillStyle = gr; x.fillRect(0, 0, PL, PW);
  }
  x.globalCompositeOperation = "source-over";
  const vg = x.createRadialGradient(PL / 2, PW / 2, PW * 0.3, PL / 2, PW / 2, PL * 0.62);
  vg.addColorStop(0, "rgba(0,0,0,0)"); vg.addColorStop(1, "rgba(0,0,0,.28)");
  x.fillStyle = vg; x.fillRect(0, 0, PL, PW);
  x.restore();

  // lines, with a faint bloom
  x.save();
  x.shadowColor = "rgba(230,255,235,.5)"; x.shadowBlur = 0.35 * pxm;
  x.strokeStyle = "rgba(240,255,244,.78)"; x.lineWidth = 0.12;
  x.beginPath(); x.roundRect(0.06, 0.06, PL - 0.12, PW - 0.12, 0.85); x.stroke();
  x.beginPath(); x.moveTo(PL / 2, 0); x.lineTo(PL / 2, PW); x.stroke();
  x.beginPath(); x.arc(PL / 2, PW / 2, CIRCLE, 0, Math.PI * 2); x.stroke();
  x.fillStyle = "rgba(240,255,244,.85)"; x.beginPath(); x.arc(PL / 2, PW / 2, 0.18, 0, Math.PI * 2); x.fill();
  for (const side of [0, 1]) {
    const x0 = side ? PL : 0, dir = side ? -1 : 1, r = 3.2;
    x.beginPath();
    x.moveTo(x0, PW / 2 - BOX_W / 2);
    x.lineTo(x0 + dir * (BOX_D - r), PW / 2 - BOX_W / 2);
    x.arcTo(x0 + dir * BOX_D, PW / 2 - BOX_W / 2, x0 + dir * BOX_D, PW / 2 - BOX_W / 2 + r, r);
    x.lineTo(x0 + dir * BOX_D, PW / 2 + BOX_W / 2 - r);
    x.arcTo(x0 + dir * BOX_D, PW / 2 + BOX_W / 2, x0 + dir * (BOX_D - r), PW / 2 + BOX_W / 2, r);
    x.lineTo(x0, PW / 2 + BOX_W / 2);
    x.stroke();
    x.beginPath(); x.arc(x0 + dir * 6, PW / 2, 0.14, 0, Math.PI * 2); x.fill();
  }
  x.strokeStyle = "rgba(240,255,244,.5)";
  for (const [cx, cy, a] of [[0, 0, 0], [PL, 0, Math.PI / 2], [PL, PW, Math.PI], [0, PW, -Math.PI / 2]] as const) { x.beginPath(); x.arc(cx, cy, 1, a, a + Math.PI / 2); x.stroke(); }
  x.restore();
  // the boards' light strip
  x.strokeStyle = "rgba(130,255,190,.18)"; x.lineWidth = 0.09;
  x.beginPath(); x.roundRect(-0.5, -0.5, PL + 1, PW + 1, 1.2); x.stroke();
  // goal mouths: dark holes in the boards, with the goal's shadow on the grass
  for (const side of [0, 1]) {
    const x0 = side ? PL : -GOAL_D;
    x.fillStyle = "#030605"; x.fillRect(x0, PW / 2 - GOAL_W / 2, GOAL_D, GOAL_W);
    x.fillStyle = "rgba(0,0,0,.22)"; x.fillRect(side ? PL - 0.5 : 0, PW / 2 - GOAL_W / 2 + 0.3, 0.5, GOAL_W);
  }
  // floodlight masts
  for (const [lx, ly] of LIGHTS) {
    x.fillStyle = "#1a222c"; x.beginPath(); x.arc(lx, ly, 0.7, 0, Math.PI * 2); x.fill();
    const gr = x.createRadialGradient(lx, ly, 0, lx, ly, 2.6);
    gr.addColorStop(0, "rgba(255,252,235,.95)"); gr.addColorStop(0.25, "rgba(255,248,220,.35)"); gr.addColorStop(1, "rgba(255,248,220,0)");
    x.fillStyle = gr; x.fillRect(lx - 2.6, ly - 2.6, 5.2, 5.2);
  }
  return { c, pxm };
}

/** The floodlights' four soft shadows under every player, one fill per light. */
export function shadows(g: CanvasRenderingContext2D, ps: readonly Player[], F = 1.45): void {
  g.fillStyle = "rgba(0,0,0,.1)";
  for (const [lx, ly] of LIGHTS) {
    g.beginPath();
    for (const p of ps) {
      const dx = p.x - lx, dy = p.y - ly, d = Math.hypot(dx, dy) || 1;
      const len = (0.45 + 9 / (d + 8)) * F, rx = len * 0.9, ry = 0.2 * F;
      const a = Math.atan2(dy, dx), cx = p.x + (dx / d) * len, cy = p.y + (dy / d) * len;
      g.moveTo(cx + rx * Math.cos(a), cy + rx * Math.sin(a));
      g.ellipse(cx, cy, rx, ry, a, 0, Math.PI * 2);
    }
    g.fill();
  }
  // contact shadow
  g.fillStyle = "rgba(0,0,0,.28)";
  g.beginPath();
  for (const p of ps) { g.moveTo(p.x + 0.42 * F, p.y); g.ellipse(p.x, p.y, 0.42 * F, 0.38 * F, 0, 0, Math.PI * 2); }
  g.fill();
}

export interface Pose {
  /** stride phase (radians) and how much of a stride (0 standing … 1 sprinting) */ ph: number; k: number;
  /** arms up: 0 no, 1 celebrating */ cel: number;
  /** slumped (conceded) */ sad: boolean;
}

/** Torso path: a capsule, wide across the shoulders (rx front-to-back, ry shoulder half-width). */
function torso(g: CanvasRenderingContext2D, rx: number, ry: number) { g.beginPath(); g.roundRect(-rx, -ry, 2 * rx, 2 * ry, rx * 0.95); }

/** One player from above, in world coordinates. F scales the figure up from life size so kits read on a phone. */
export function drawPlayer(g: CanvasRenderingContext2D, p: Player, kit: Kit, pose: Pose, F = 1.45): void {
  const gk = p.role === "gk";
  const shirt = gk ? kit.gk : kit.col;
  const hair = HAIR[(p.id * 5 + p.team * 3) % HAIR.length], skin = SKIN[(p.id * 7 + p.team) % SKIN.length];
  g.save();
  g.translate(p.x, p.y);
  let ang = Math.atan2(p.fy, p.fx);
  const lying = p.state === "down" || p.state === "slide" || p.state === "dive";
  if (p.state === "dive" || p.state === "slide") ang = Math.atan2(p.dy, p.dx);
  g.rotate(ang);
  g.scale(F, F);
  // a faint disc of the team colour on the grass: tells the teams apart at a glance
  g.fillStyle = gk ? kit.gk + "2a" : kit.col + "30";
  g.beginPath(); g.arc(0, 0, 0.56, 0, Math.PI * 2); g.fill();

  const s = Math.sin(pose.ph), k = pose.k;
  if (lying) {
    // stretched out along the direction of the slide / dive (or the fall)
    const dive = p.state === "dive";
    g.fillStyle = kit.shorts;
    g.beginPath(); g.ellipse(-0.32, 0, 0.2, 0.2, 0, 0, Math.PI * 2); g.fill();
    g.strokeStyle = kit.trim; g.lineWidth = 0.13; g.lineCap = "round";
    g.beginPath(); g.moveTo(-0.35, -0.1); g.lineTo(-0.82, dive ? -0.3 : -0.18); g.moveTo(-0.35, 0.1); g.lineTo(p.state === "slide" ? 0.3 : -0.82, p.state === "slide" ? 0.34 : dive ? 0.3 : 0.2); g.stroke();
    g.fillStyle = "#121418";
    g.beginPath(); g.arc(-0.85, dive ? -0.3 : -0.18, 0.08, 0, Math.PI * 2); g.arc(p.state === "slide" ? 0.34 : -0.85, p.state === "slide" ? 0.34 : dive ? 0.3 : 0.2, 0.08, 0, Math.PI * 2); g.fill();
    g.fillStyle = shirt; torso(g, 0.34, 0.27); g.fill();
    g.strokeStyle = "rgba(0,0,0,.3)"; g.lineWidth = 0.04; g.stroke();
    if (dive) {
      g.strokeStyle = shirt; g.lineWidth = 0.14;
      g.beginPath(); g.moveTo(0.15, -0.2); g.lineTo(0.62, -0.32); g.moveTo(0.15, 0.2); g.lineTo(0.62, 0.32); g.stroke();
      g.fillStyle = "#f4f6fb"; g.beginPath(); g.arc(0.66, -0.33, 0.09, 0, Math.PI * 2); g.arc(0.66, 0.33, 0.09, 0, Math.PI * 2); g.fill();
    }
    g.fillStyle = hair; g.beginPath(); g.arc(0.38, 0, 0.17, 0, Math.PI * 2); g.fill();
    g.restore();
    return;
  }
  // legs and boots: one forward, one back, swinging with the stride
  const stride = 0.32 * k;
  g.strokeStyle = kit.trim; g.lineWidth = 0.12; g.lineCap = "round";
  g.beginPath(); g.moveTo(0, -0.14); g.lineTo(s * stride, -0.17); g.moveTo(0, 0.14); g.lineTo(-s * stride, 0.17); g.stroke();
  g.fillStyle = "#121418";
  g.beginPath(); g.ellipse(s * stride + 0.06, -0.17, 0.11, 0.07, 0, 0, Math.PI * 2); g.ellipse(-s * stride + 0.06, 0.17, 0.11, 0.07, 0, 0, Math.PI * 2); g.fill();
  // shorts, showing behind the shirt
  g.fillStyle = kit.shorts; g.beginPath(); g.roundRect(-0.34, -0.27, 0.34, 0.54, 0.14); g.fill();
  // arms: swing against the legs; up and out when celebrating; forward holding the ball
  const armCol = gk ? kit.gk : shirt, hand = gk ? "#f4f6fb" : skin;
  g.lineWidth = 0.13;
  const arm = (side: number) => {
    const sy = side * 0.4;
    let hx = -side * s * 0.22 * k - 0.02, hy = side * 0.5;
    if (p.state === "hold") { hx = 0.4; hy = side * 0.16; }
    else if (pose.cel > 0) { hx = 0.1 * pose.cel; hy = side * (0.5 + 0.38 * pose.cel); }
    else if (pose.sad) { hx = 0.22; hy = side * 0.14; }
    g.strokeStyle = armCol; g.beginPath(); g.moveTo(0, sy); g.lineTo((hx) * 0.55, sy + (hy - sy) * 0.55); g.stroke();
    g.strokeStyle = gk ? "#f4f6fb" : skin; g.beginPath(); g.moveTo(hx * 0.55, sy + (hy - sy) * 0.55); g.lineTo(hx, hy); g.stroke();
    g.fillStyle = hand; g.beginPath(); g.arc(hx, hy, 0.075, 0, Math.PI * 2); g.fill();
  };
  arm(-1); arm(1);
  // torso in the kit, sleeves in the trim
  g.fillStyle = gk ? kit.gk : kit.trim;
  g.beginPath(); g.arc(0, -0.38, 0.13, 0, Math.PI * 2); g.arc(0, 0.38, 0.13, 0, Math.PI * 2); g.fill();
  g.fillStyle = shirt; torso(g, 0.22, 0.42); g.fill();
  if (!gk && kit.pattern !== "plain") {
    g.save(); torso(g, 0.22, 0.42); g.clip();
    g.fillStyle = kit.alt;
    switch (kit.pattern) {
      case "stripes": for (let y = -0.43; y < 0.45; y += 0.2) g.fillRect(-0.3, y + 0.05, 0.6, 0.09); break;
      case "hoops": for (let x = -0.25; x < 0.3; x += 0.16) g.fillRect(x + 0.03, -0.5, 0.07, 1); break;
      case "sash": g.rotate(0.7); g.fillRect(-0.6, -0.07, 1.2, 0.14); break;
      case "halves": g.fillRect(-0.3, 0, 0.6, 0.5); break;
      case "yoke": g.fillRect(-0.3, -0.5, 0.6, 0.2); g.fillRect(-0.3, 0.3, 0.6, 0.2); break;
    }
    g.restore();
  }
  // shading: the light from above-left, a rim in the trim colour
  g.fillStyle = "rgba(255,255,255,.14)"; g.beginPath(); g.roundRect(-0.16, -0.36, 0.2, 0.36, 0.1); g.fill();
  g.strokeStyle = gk ? "rgba(0,0,0,.35)" : kit.trim; g.lineWidth = 0.045; torso(g, 0.22, 0.42); g.stroke();
  // head: hair from above, the face's edge towards where he looks
  g.fillStyle = skin; g.beginPath(); g.arc(0.05, 0, 0.16, 0, Math.PI * 2); g.fill();
  g.fillStyle = hair; g.beginPath(); g.arc(0.0, 0, 0.155, 0, Math.PI * 2); g.fill();
  g.fillStyle = "rgba(255,255,255,.12)"; g.beginPath(); g.arc(-0.04, -0.05, 0.06, 0, Math.PI * 2); g.fill();
  g.restore();
}
