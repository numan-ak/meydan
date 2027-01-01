// Futbol artwork for a broadcast camera: the pitch is seen from a high stand, tilted (depth squashed by T),
// and everything with height — players, the ball in the air, goals, the far stand — rises up the screen (by HZ
// per metre). The pitch and the stands are painted once into cached layers; the players are drawn every frame as
// little upright figures in their kits, with a run cycle, kicking, heading, sliding and diving poses and their
// shirt numbers. Distances are metres.
import { BAR, BOX_D, BOX_W, CIRCLE, GOAL_D, GOAL_W, PEN_SPOT, PL, PW, type Player } from "./engine";
import type { Kit } from "./kits";

/** ground depth squash, and screen metres per metre of height */
export const T = 0.62, HZ = 0.84;
/** The world the ground layer covers: the pitch, the run-off, the boards and the flat stands behind the goals. */
export const MX = 7.5, MY0 = 1.9, MY1 = 4.2;
/** The far stand: where it stands (world y) and how tall it is (m). */
export const STAND_Y = -1.9, STAND_H = 7.5;
const HAIR = ["#1b1410", "#2e1d12", "#5a3a1e", "#c9a05a", "#8a4a24", "#0d0d0f", "#3b2a1a"];
const SKIN = ["#e8b894", "#c68a60", "#8d5a3a", "#f1c9a5", "#a8714b", "#d9a27a"];
/** Floodlight masts (for the shadows), above the four corners. */
export const LIGHTS: [number, number][] = [[-5, -6], [PL + 5, -6], [PL + 5, PW + 6], [-5, PW + 6]];

export interface Layer { c: HTMLCanvasElement; pxm: number }

const rng = (seed: number) => { let s = seed; return () => { s = (s * 16807) % 2147483647; return s / 2147483647; }; };

/** Paints the ground once: grass, lines, the run-off and the stands behind the goals. `pxm` device pixels per
 * metre along the pitch; the layer is squashed in depth already (it is drawn with T = 1 over the squashed
 * height), so a phone never holds more pixels than it shows. `cage` adds the indoor boards. */
export function ground(kits: [Kit, Kit], pxm: number, cage: boolean, seed = 7): Layer {
  const Wm = PL + 2 * MX, Hm = PW + MY0 + MY1;
  const c = document.createElement("canvas");
  c.width = Math.round(Wm * pxm); c.height = Math.round(Hm * pxm * T);
  const x = c.getContext("2d")!;
  x.scale(pxm, pxm * T); x.translate(MX, MY0);
  const rnd = rng(seed);
  // surroundings: the track and the concourse
  x.fillStyle = "#0a1210"; x.fillRect(-MX, -MY0, Wm, Hm);
  // flat stands behind the goals (seen from above at this angle)
  const endStand = (x0: number, w: number, home: boolean) => {
    const gr = x.createLinearGradient(x0 + (x0 < 0 ? w : 0), 0, x0 + (x0 < 0 ? 0 : w), 0);
    gr.addColorStop(0, "#0d151d"); gr.addColorStop(1, "#070b10");
    x.fillStyle = gr; x.fillRect(x0, -MY0, w, Hm);
    const cols = home ? [kits[0].col, kits[0].alt] : [kits[1].col, kits[1].alt];
    const n = Math.round(w * Hm * 4);
    for (let i = 0; i < n; i++) {
      const px = x0 + rnd() * w, py = -MY0 + rnd() * Hm;
      const back = Math.abs(px - (x0 < 0 ? x0 + w : x0)) / w;
      x.globalAlpha = 0.55 - back * 0.35;
      x.fillStyle = rnd() < 0.6 ? cols[rnd() < 0.7 ? 0 : 1] : ["#cfd6e0", "#8a93a3", "#3a4350", "#5b6575"][Math.floor(rnd() * 4)];
      x.fillRect(px, py, 0.2, 0.24);
    }
    x.globalAlpha = 1;
  };
  endStand(-MX, MX - 3.4, true);
  endStand(PL + 3.4, MX - 3.4, false);
  // grass beyond the lines (the run-off), a little darker
  x.fillStyle = "#123f26"; x.beginPath(); x.roundRect(-3.2, -MY0 + 0.2, PL + 6.4, PW + MY0 + 2.4, 0.6); x.fill();
  // the pitch: mown stripes, a faint checker, fine grain
  x.save(); x.beginPath(); x.rect(-1.2, -1.2, PL + 2.4, PW + 2.4); x.clip();
  const stripe = 3;
  for (let i = -1; i * stripe < PL + 2; i++) { x.fillStyle = i % 2 ? "#14532f" : "#196437"; x.fillRect(i * stripe, -1.2, stripe, PW + 2.4); }
  for (let j = 0; j * stripe < PW; j++) if (j % 2) { x.fillStyle = "rgba(0,0,0,.045)"; x.fillRect(-1.2, j * stripe, PL + 2.4, stripe); }
  for (let i = 0; i < PL * PW * 6; i++) {
    x.fillStyle = rnd() < 0.5 ? "rgba(0,0,0,.08)" : "rgba(160,255,190,.05)";
    x.fillRect(-1 + rnd() * (PL + 2), -1 + rnd() * (PW + 2), 0.07 + rnd() * 0.08, 0.07 + rnd() * 0.08);
  }
  // wear in the goalmouths and the centre
  for (const [gx, r] of [[1.6, 3], [PL - 1.6, 3], [PL / 2, 2]] as const) {
    const gr = x.createRadialGradient(gx, PW / 2, 0, gx, PW / 2, r);
    gr.addColorStop(0, "rgba(90,70,40,.22)"); gr.addColorStop(1, "rgba(90,70,40,0)");
    x.fillStyle = gr; x.fillRect(gx - r, PW / 2 - r, 2 * r, 2 * r);
  }
  // floodlight pools and a vignette
  x.globalCompositeOperation = "lighter";
  for (const [lx, ly] of LIGHTS) {
    const gr = x.createRadialGradient(lx, ly, 2, lx, ly, PL * 0.75);
    gr.addColorStop(0, "rgba(255,250,225,.14)"); gr.addColorStop(0.5, "rgba(255,250,225,.045)"); gr.addColorStop(1, "rgba(255,250,225,0)");
    x.fillStyle = gr; x.fillRect(-1.2, -1.2, PL + 2.4, PW + 2.4);
  }
  x.globalCompositeOperation = "source-over";
  const vg = x.createRadialGradient(PL / 2, PW / 2, PW * 0.3, PL / 2, PW / 2, PL * 0.62);
  vg.addColorStop(0, "rgba(0,0,0,0)"); vg.addColorStop(1, "rgba(0,0,0,.24)");
  x.fillStyle = vg; x.fillRect(-1.2, -1.2, PL + 2.4, PW + 2.4);
  x.restore();

  // lines (the depth squash thins the horizontal ones: draw them a bit thicker)
  x.save();
  x.strokeStyle = "rgba(242,255,246,.82)"; x.fillStyle = "rgba(242,255,246,.88)"; x.lineWidth = 0.13;
  x.strokeRect(0, 0, PL, PW);
  x.beginPath(); x.moveTo(PL / 2, 0); x.lineTo(PL / 2, PW); x.stroke();
  x.beginPath(); x.arc(PL / 2, PW / 2, CIRCLE, 0, Math.PI * 2); x.stroke();
  x.beginPath(); x.arc(PL / 2, PW / 2, 0.2, 0, Math.PI * 2); x.fill();
  for (const side of [0, 1]) {
    const x0 = side ? PL : 0, dir = side ? -1 : 1;
    x.strokeRect(side ? PL - BOX_D : 0, PW / 2 - BOX_W / 2, BOX_D, BOX_W);
    x.strokeRect(side ? PL - 2.6 : 0, PW / 2 - GOAL_W / 2 - 1.4, 2.6, GOAL_W + 2.8);
    x.beginPath(); x.arc(x0 + dir * PEN_SPOT, PW / 2, 0.16, 0, Math.PI * 2); x.fill();
    // the D
    x.beginPath(); x.arc(x0 + dir * PEN_SPOT, PW / 2, 3.2, side ? Math.PI - 0.92 + Math.PI : -0.92, side ? Math.PI + 0.92 + Math.PI : 0.92);
    x.stroke();
  }
  x.lineWidth = 0.1;
  for (const [cx, cy, a] of [[0, 0, 0], [PL, 0, Math.PI / 2], [PL, PW, Math.PI], [0, PW, -Math.PI / 2]] as const) { x.beginPath(); x.arc(cx, cy, 0.9, a, a + Math.PI / 2); x.stroke(); }
  x.restore();
  // corner flags' bases
  for (const [cx, cy] of [[0, 0], [PL, 0], [PL, PW], [0, PW]]) { x.fillStyle = "rgba(0,0,0,.35)"; x.beginPath(); x.ellipse(cx, cy, 0.25, 0.25, 0, 0, Math.PI * 2); x.fill(); }
  // near-side advertising boards, seen from behind and above: a dark strip with a lit edge
  const ny = PW + 2.2;
  x.fillStyle = "#05080c"; x.fillRect(-2.6, ny, PL + 5.2, 0.55);
  x.fillStyle = "rgba(95,224,138,.3)"; x.fillRect(-2.6, ny, PL + 5.2, 0.08);
  // goal shadows on the grass
  for (const side of [0, 1]) {
    x.fillStyle = "rgba(0,0,0,.25)";
    x.fillRect(side ? PL : -GOAL_D, PW / 2 - GOAL_W / 2 + 0.5, GOAL_D, GOAL_W);
  }
  if (cage) {
    // indoor: a kerb where the boards meet the grass
    x.strokeStyle = "rgba(150,255,200,.35)"; x.lineWidth = 0.18;
    x.strokeRect(-0.1, -0.1, PL + 0.2, PW + 0.2);
  }
  return { c, pxm };
}

/** The far stand, upright: tiers of a crowd above a row of LED boards. Drawn from its base line upwards. */
export function farStand(kits: [Kit, Kit], pxm: number, seed = 11): Layer {
  const Wm = PL + 2 * MX, Hm = STAND_H;
  const c = document.createElement("canvas");
  c.width = Math.round(Wm * pxm); c.height = Math.round(Hm * pxm * HZ);
  const x = c.getContext("2d")!;
  x.scale(pxm, pxm * HZ); x.translate(MX, 0);
  const rnd = rng(seed);
  // the structure: a dark bowl, lighter near the front, the roof's edge on top
  const gr = x.createLinearGradient(0, 0, 0, Hm);
  gr.addColorStop(0, "#05080c"); gr.addColorStop(0.25, "#0b1118"); gr.addColorStop(1, "#141d27");
  x.fillStyle = gr; x.fillRect(-MX, 0, Wm, Hm);
  // the crowd: rows of heads and shirts, home fans left of halfway, away fans right
  const rows = 14, top = 1.1, bot = Hm - 1.25;
  for (let r = 0; r < rows; r++) {
    const y = top + ((bot - top) * (r + 0.5)) / rows, depth = r / rows;
    const step = 0.36;
    for (let px = -MX + rnd() * step; px < PL + MX; px += step * (0.75 + rnd() * 0.5)) {
      if (rnd() < 0.12) continue; // an empty seat
      const home = px < PL / 2;
      const team = rnd() < 0.7 ? (home ? 0 : 1) : rnd() < 0.5 ? 0 : 1;
      const col = rnd() < 0.55 ? (rnd() < 0.75 ? kits[team].col : kits[team].alt) : ["#cfd6e0", "#8a93a3", "#3a4350", "#5b6575", "#2a3038"][Math.floor(rnd() * 5)];
      x.globalAlpha = 0.45 + depth * 0.45;
      x.fillStyle = col; x.fillRect(px, y, 0.24, 0.22);
      x.fillStyle = SKIN[Math.floor(rnd() * SKIN.length)]; x.globalAlpha *= 0.8;
      x.beginPath(); x.arc(px + 0.12, y - 0.07, 0.085, 0, Math.PI * 2); x.fill();
    }
    x.globalAlpha = 1;
  }
  // tier edges and aisles
  x.fillStyle = "rgba(255,255,255,.04)";
  for (const t of [0.42, 0.72]) x.fillRect(-MX, top + (bot - top) * t, Wm, 0.08);
  x.fillStyle = "rgba(0,0,0,.45)";
  for (let k = 1; k < 8; k++) x.fillRect(-MX + (Wm * k) / 8, top, 0.16, bot - top);
  // roof edge with lights
  x.fillStyle = "#1a222c"; x.fillRect(-MX, 0, Wm, 0.5);
  for (let lx = -MX + 2; lx < PL + MX; lx += 6) {
    const g2 = x.createRadialGradient(lx, 0.45, 0, lx, 0.45, 1.6);
    g2.addColorStop(0, "rgba(255,252,235,.9)"); g2.addColorStop(0.3, "rgba(255,248,220,.25)"); g2.addColorStop(1, "rgba(255,248,220,0)");
    x.fillStyle = g2; x.fillRect(lx - 1.6, 0, 3.2, 2);
  }
  // LED boards along the bottom
  const by = Hm - 0.95;
  x.fillStyle = "#070a12"; x.fillRect(-MX + 2, by, Wm - 4, 0.95);
  x.save(); x.beginPath(); x.rect(-MX + 2, by, Wm - 4, 0.95); x.clip();
  x.font = "900 0.62px system-ui, sans-serif"; x.textBaseline = "middle";
  for (let i = 0, xx = -MX + 3; xx < PL + MX; i++) {
    const txt = ["MEYDAN", "FUTBOL", "★", "MEYDAN KUPASI"][i % 4];
    x.fillStyle = i % 3 === 0 ? kits[0].col : i % 3 === 1 ? "#5fe08a" : kits[1].col;
    x.globalAlpha = 0.85;
    x.fillText(txt, xx, by + 0.5);
    xx += x.measureText(txt).width + 2.4;
  }
  x.globalAlpha = 1; x.restore();
  x.fillStyle = "rgba(255,255,255,.08)"; x.fillRect(-MX + 2, by, Wm - 4, 0.05);
  return { c, pxm };
}

/** The floodlights' soft shadows under every player, in the ground plane. */
export function shadows(g: CanvasRenderingContext2D, ps: readonly Player[], F = 1.3): void {
  g.fillStyle = "rgba(0,0,0,.09)";
  for (const [lx, ly] of LIGHTS) {
    g.beginPath();
    for (const p of ps) {
      const dx = p.x - lx, dy = p.y - ly, d = Math.hypot(dx, dy) || 1;
      const len = (0.6 + 9 / (d + 8)) * F, rx = len * 0.9, ry = 0.22 * F;
      const a = Math.atan2(dy, dx), cx = p.x + (dx / d) * len, cy = p.y + (dy / d) * len;
      g.moveTo(cx + rx * Math.cos(a), cy + rx * Math.sin(a));
      g.ellipse(cx, cy, rx, ry, a, 0, Math.PI * 2);
    }
    g.fill();
  }
  // contact shadow
  g.fillStyle = "rgba(0,0,0,.32)";
  g.beginPath();
  for (const p of ps) { const r = p.state === "down" || p.state === "slide" ? 0.75 : 0.42; g.moveTo(p.x + r * F, p.y); g.ellipse(p.x, p.y, r * F, 0.36 * F, 0, 0, Math.PI * 2); }
  g.fill();
}

export interface Pose {
  /** stride phase (radians) and how much of a stride (0 standing … 1 sprinting) */ ph: number; k: number;
  /** arms up: 0 no, 1 celebrating */ cel: number;
  /** slumped (conceded) */ sad: boolean;
  /** a kick (1 just struck, fading to 0) and a header's jump (same) */ kick: number; head: number;
  /** holding a throw-in over his head */ throwing: boolean;
  /** screen x direction of the flip (−1 when the camera is mirrored) */ fl: number;
  /** show the shirt number */ num: boolean;
}

const shade = (hex: string, k: number): string => {
  const n = parseInt(hex.slice(1, 7), 16);
  const f = (v: number) => Math.max(0, Math.min(255, Math.round(v * k)));
  return `rgb(${f((n >> 16) & 255)},${f((n >> 8) & 255)},${f(n & 255)})`;
};
const shadeCache = new Map<string, string>();
const dark = (hex: string) => { let s = shadeCache.get(hex); if (!s) { s = shade(hex, 0.72); shadeCache.set(hex, s); } return s; };

/**
 * One player, upright, at screen point (sx, sy) (his feet), `u` screen pixels per metre. He faces p.fx, p.fy:
 * seen from the side when he runs across the screen, from the front or the back when he runs up or down it.
 */
export function drawFigure(g: CanvasRenderingContext2D, p: Player, kit: Kit, pose: Pose, sx: number, sy: number, u: number): void {
  const gk = p.role === "gk";
  const shirt = gk ? kit.gk : kit.col;
  const hair = HAIR[(p.id * 5 + p.team * 3) % HAIR.length], skin = SKIN[(p.id * 7 + p.team) % SKIN.length];
  const X = (lx: number) => sx + lx * u, Y = (ly: number) => sy + ly * u;
  // facing on screen: across (side view) or up/down (back/front)
  const ax = p.fx * pose.fl, ay = p.fy;
  const sv = Math.min(1, Math.abs(ax) / (Math.abs(ax) + Math.abs(ay) * 0.9 + 1e-6));
  const dirX = ax >= 0 ? 1 : -1;
  const back = ay < -0.2 && sv < 0.75, front = ay > 0.2 && sv < 0.75;
  g.lineCap = "round"; g.lineJoin = "round";

  if (p.state === "down" || p.state === "slide" || p.state === "dive") { lying(g, p, kit, shirt, skin, hair, X, Y, u, pose, gk); return; }

  const k = pose.k;
  const lift = pose.head > 0 ? Math.sin(pose.head * Math.PI) * 0.32 : 0;
  const lean = dirX * sv * (0.1 * k + (pose.kick > 0 ? 0.06 : 0)) - (pose.sad ? 0 : 0);
  const Yl = (ly: number) => Y(ly - lift);
  // legs: far leg first, darker
  const hipY = -0.8, hipSpread = 0.085 + 0.05 * (1 - sv);
  const leg = (i: number) => {
    const phase = pose.ph + i * Math.PI;
    const sw = Math.sin(phase) * k;
    let fx = dirX * sv * sw * 0.36, fy = -Math.max(0, -Math.cos(phase)) * 0.2 * k;
    const hx = (i ? hipSpread : -hipSpread) * (1 - sv * 0.7) + (i ? 0.02 : -0.02) * sv * dirX;
    if (pose.kick > 0 && i === 1) { const e = Math.sin(Math.min(1, pose.kick) * Math.PI); fx = dirX * (sv * 0.5 + 0.12) * e; fy = -0.28 * e; }
    fx += hx * (sv < 0.5 ? 1 : 0.4);
    const kx = (hx + fx) / 2 + dirX * sv * (0.05 + 0.06 * k), ky = (hipY + fy) / 2 - 0.02;
    const near = i === 1;
    // thigh (shorts colour), shin (socks), boot
    g.strokeStyle = near ? kit.shorts : dark(kit.shorts); g.lineWidth = 0.17 * u;
    g.beginPath(); g.moveTo(X(hx), Yl(hipY)); g.lineTo(X(kx), Yl(ky)); g.stroke();
    g.strokeStyle = near ? kit.trim : dark(kit.trim); g.lineWidth = 0.12 * u;
    g.beginPath(); g.moveTo(X(kx), Yl(ky)); g.lineTo(X(fx), Yl(fy - 0.05)); g.stroke();
    g.fillStyle = "#101216";
    g.beginPath(); g.ellipse(X(fx + dirX * sv * 0.05), Yl(fy - 0.03), (0.09 + 0.05 * sv) * u, 0.055 * u, 0, 0, Math.PI * 2); g.fill();
  };
  leg(0); leg(1);
  // shorts
  const sw = 0.34 - sv * 0.1;
  g.fillStyle = kit.shorts;
  g.beginPath(); g.roundRect(X(-sw / 2 + lean * 0.2), Yl(-0.92), sw * u, 0.22 * u, 0.05 * u); g.fill();
  // torso: shoulders wide from the front and back, narrow from the side
  const tw = 0.42 - 0.15 * sv, tTop = -1.4, tBot = -0.84;
  const tl = lean;
  const torso = () => {
    g.beginPath();
    g.moveTo(X(-tw / 2 + tl), Yl(tTop + 0.05));
    g.quadraticCurveTo(X(-tw / 2 + tl), Yl(tTop), X(-tw / 2 + 0.06 + tl), Yl(tTop));
    g.lineTo(X(tw / 2 - 0.06 + tl), Yl(tTop));
    g.quadraticCurveTo(X(tw / 2 + tl), Yl(tTop), X(tw / 2 + tl), Yl(tTop + 0.05));
    g.lineTo(X(tw / 2 - 0.03 + tl * 0.2), Yl(tBot));
    g.lineTo(X(-tw / 2 + 0.03 + tl * 0.2), Yl(tBot));
    g.closePath();
  };
  // arms behind the body first (the far one)
  const shY = -1.32;
  const arm = (i: number, behind: boolean) => {
    const side = i ? 1 : -1;
    const shx = side * (tw / 2 - 0.03) + tl;
    let hx = shx + dirX * sv * -Math.sin(pose.ph + i * Math.PI) * 0.26 * k + side * 0.04 * (1 - sv), hy = -0.86;
    if (pose.throwing || (p.state === "hold" && !gk)) { hx = side * 0.14 + tl; hy = -1.86; }
    else if (p.state === "hold") { hx = dirX * sv * 0.26 + side * 0.13 * (1 - sv); hy = -1.12; }
    else if (pose.cel > 0) { hx = shx + side * 0.26 * pose.cel; hy = -0.86 - 0.98 * pose.cel; }
    else if (pose.kick > 0) { hx = shx + side * 0.2 - dirX * sv * 0.1; hy = -1.08; }
    else if (pose.sad) { hx = shx * 0.5; hy = -0.92; }
    const ex = (shx + hx) / 2 + side * 0.03, ey = (shY + hy) / 2 + 0.03;
    const col = behind ? dark(shirt) : shirt;
    g.strokeStyle = col; g.lineWidth = 0.11 * u;
    g.beginPath(); g.moveTo(X(shx), Yl(shY)); g.lineTo(X(ex), Yl(ey)); g.stroke();
    g.strokeStyle = gk ? "#eef2f8" : behind ? dark(skin) : skin; g.lineWidth = 0.09 * u;
    g.beginPath(); g.moveTo(X(ex), Yl(ey)); g.lineTo(X(hx), Yl(hy)); g.stroke();
    if (gk) { g.fillStyle = "#f4f6fb"; g.beginPath(); g.arc(X(hx), Yl(hy), 0.075 * u, 0, Math.PI * 2); g.fill(); }
  };
  // in side view the far arm is behind the torso
  const farArm = sv > 0.5 ? (dirX > 0 ? 0 : 1) : -1;
  if (farArm >= 0) arm(farArm, true);
  g.fillStyle = shirt; torso(); g.fill();
  if (!gk && kit.pattern !== "plain") {
    g.save(); torso(); g.clip();
    g.fillStyle = kit.alt;
    const L0 = X(-0.4 + tl), W0 = 0.8 * u, T0 = Yl(tTop - 0.05), H0 = 0.65 * u;
    switch (kit.pattern) {
      case "stripes": for (let i = -2; i <= 2; i++) g.fillRect(X(i * 0.11 - 0.025 + tl), T0, 0.055 * u, H0); break;
      case "hoops": for (let i = 0; i < 3; i++) g.fillRect(L0, Yl(tTop + 0.1 + i * 0.17), W0, 0.07 * u); break;
      case "sash": g.beginPath(); g.moveTo(X(-0.3 + tl), T0); g.lineTo(X(-0.16 + tl), T0); g.lineTo(X(0.3 + tl), Yl(tBot + 0.05)); g.lineTo(X(0.16 + tl), Yl(tBot + 0.05)); g.fill(); break;
      case "halves": g.fillRect(X(tl), T0, W0 / 2, H0); break;
      case "yoke": g.fillRect(L0, T0, W0, 0.17 * u); break;
    }
    g.restore();
  }
  // light from the floodlights, a rim
  g.fillStyle = "rgba(255,255,255,.12)"; g.fillRect(X(-tw / 2 + 0.05 + tl), Yl(tTop + 0.04), tw * 0.35 * u, 0.44 * u);
  g.strokeStyle = "rgba(0,0,0,.35)"; g.lineWidth = Math.max(1, 0.025 * u); torso(); g.stroke();
  // the number: big on the back, small on the chest
  if (pose.num && u > 11 && (back || front || sv < 0.6)) {
    const big = back;
    g.fillStyle = gk ? "#1a1a1a" : kit.ink;
    g.font = `900 ${Math.round((big ? 0.34 : 0.16) * u)}px system-ui, sans-serif`; g.textAlign = "center"; g.textBaseline = "middle";
    g.fillText(String(p.num), X(big ? tl * 0.6 : tl + (front ? 0.08 : 0)), Yl(big ? -1.13 : -1.27));
  }
  // collar
  g.strokeStyle = gk ? "rgba(0,0,0,.3)" : kit.trim; g.lineWidth = 0.035 * u;
  g.beginPath(); g.moveTo(X(-0.07 + tl), Yl(tTop + 0.01)); g.lineTo(X(0.07 + tl), Yl(tTop + 0.01)); g.stroke();
  arm(farArm >= 0 ? 1 - farArm : 0, false);
  if (farArm < 0) arm(1, false);
  // head: face towards the camera, hair from behind, a profile from the side
  const hx = tl * 1.2 + dirX * sv * 0.03 + (pose.head > 0 ? dirX * sv * 0.06 : 0), hy = -1.56 + (pose.sad ? 0.04 : 0);
  const hr = 0.13;
  g.fillStyle = skin; g.beginPath(); g.arc(X(hx), Yl(hy), hr * u, 0, Math.PI * 2); g.fill();
  g.fillStyle = hair;
  g.beginPath();
  if (back) g.arc(X(hx), Yl(hy), hr * 1.02 * u, 0, Math.PI * 2);
  else if (front) g.arc(X(hx), Yl(hy - 0.035), hr * u, Math.PI * 1.05, Math.PI * 1.95);
  else g.arc(X(hx - dirX * 0.02), Yl(hy - 0.02), hr * u, dirX > 0 ? Math.PI * 0.75 : Math.PI * 1.25, dirX > 0 ? Math.PI * 2.0 : Math.PI * 0.0, dirX < 0);
  g.fill();
}

function lying(g: CanvasRenderingContext2D, p: Player, kit: Kit, shirt: string, skin: string, hair: string, X: (v: number) => number, Y: (v: number) => number, u: number, pose: Pose, gk: boolean): void {
  // along the slide / dive / fall direction, on screen
  const vx = (p.state === "down" ? p.fx : p.dx) * pose.fl, vy = (p.state === "down" ? p.fy : p.dy) * T;
  const n = Math.hypot(vx, vy) || 1;
  let cx = vx / n, cy = vy / n;
  // mostly across: keep it readable when it's straight up/down the screen
  if (Math.abs(cx) < 0.35) { cx = cx < 0 ? -0.35 : 0.35; const m = Math.hypot(cx, cy); cx /= m; cy /= m; }
  const h = p.state === "dive" ? 0.75 : p.state === "slide" ? 0.2 : 0.14;
  const len = 0.9;
  // a point along the body (t: −1 feet … +1 head), lifted
  const P = (t: number, up = 0): [number, number] => [X(cx * t * len * 0.5), Y(cy * t * len * 0.5 * 0.6 - h - up)];
  g.lineCap = "round";
  if (p.state === "slide") {
    // sitting back: feet first along the slide, torso leaning up behind
    const [fx, fy] = P(1.1, -0.05), [hx, hy] = P(-0.1, 0.08), [sx2, sy2] = P(-0.55, 0.52);
    g.strokeStyle = kit.trim; g.lineWidth = 0.12 * u; g.beginPath(); g.moveTo(hx, hy); g.lineTo(fx, fy); g.stroke();
    g.fillStyle = "#101216"; g.beginPath(); g.arc(fx, fy, 0.08 * u, 0, Math.PI * 2); g.fill();
    g.strokeStyle = kit.shorts; g.lineWidth = 0.2 * u; g.beginPath(); g.moveTo(hx, hy); g.lineTo((hx + fx) / 2, (hy + fy) / 2); g.stroke();
    g.strokeStyle = shirt; g.lineWidth = 0.34 * u; g.beginPath(); g.moveTo(hx, hy); g.lineTo(sx2, sy2); g.stroke();
    g.fillStyle = skin; g.beginPath(); g.arc(sx2 - cx * 0.08 * u, sy2 - 0.18 * u, 0.13 * u, 0, Math.PI * 2); g.fill();
    g.fillStyle = hair; g.beginPath(); g.arc(sx2 - cx * 0.11 * u, sy2 - 0.21 * u, 0.12 * u, Math.PI, Math.PI * 2); g.fill();
    return;
  }
  const [fx, fy] = P(-1), [hx, hy] = P(-0.2), [sx2, sy2] = P(0.55), [hdx, hdy] = P(0.95);
  g.strokeStyle = kit.trim; g.lineWidth = 0.12 * u; g.beginPath(); g.moveTo(fx, fy); g.lineTo(hx, hy); g.stroke();
  g.strokeStyle = kit.shorts; g.lineWidth = 0.2 * u; g.beginPath(); g.moveTo((fx + hx) / 2, (fy + hy) / 2); g.lineTo(hx, hy); g.stroke();
  g.strokeStyle = shirt; g.lineWidth = 0.36 * u; g.beginPath(); g.moveTo(hx, hy); g.lineTo(sx2, sy2); g.stroke();
  if (p.state === "dive") {
    // arms stretched out beyond the head, gloves
    const [ax, ay] = P(1.45, 0.05);
    g.strokeStyle = shirt; g.lineWidth = 0.1 * u; g.beginPath(); g.moveTo(sx2, sy2 - 0.08 * u); g.lineTo(ax, ay - 0.1 * u); g.moveTo(sx2, sy2 + 0.08 * u); g.lineTo(ax, ay + 0.06 * u); g.stroke();
    g.fillStyle = "#f4f6fb"; g.beginPath(); g.arc(ax, ay - 0.1 * u, 0.08 * u, 0, Math.PI * 2); g.arc(ax, ay + 0.06 * u, 0.08 * u, 0, Math.PI * 2); g.fill();
  }
  g.fillStyle = skin; g.beginPath(); g.arc(hdx, hdy, 0.13 * u, 0, Math.PI * 2); g.fill();
  g.fillStyle = hair; g.beginPath(); g.arc(hdx + cx * 0.02 * u, hdy - 0.02 * u, 0.125 * u, Math.PI * 1.1, Math.PI * 1.9 + 0.6); g.fill();
  void gk;
}

/** Projects a world point (x, y, height) to the screen, with the camera's affine terms. */
export interface Cam { a: number; e: number; d: number; f: number; h: number }

/** A goal, in 3D: the net (with its ripple), the frame. `front` draws only the near post (after the players). */
export function drawGoal(g: CanvasRenderingContext2D, side: 0 | 1, c: Cam, net: Float32Array, nn: number, part: "back" | "front"): void {
  const x0 = side ? PL : 0, dir = side ? 1 : -1, y1 = PW / 2 - GOAL_W / 2, y2 = PW / 2 + GOAL_W / 2;
  const sx = (x: number) => c.a * x + c.e, sy = (y: number, z: number) => c.d * y + c.f - z * c.h;
  const xb = x0 + dir * GOAL_D, hb = BAR * 0.72;
  const post = Math.max(1.5, 0.11 * Math.abs(c.a));
  if (part === "front") {
    // the near post, over anyone standing behind it
    g.strokeStyle = "#f4f7ff"; g.lineWidth = post; g.lineCap = "round";
    g.beginPath(); g.moveTo(sx(x0), sy(y2, 0)); g.lineTo(sx(x0), sy(y2, BAR)); g.stroke();
    return;
  }
  // the net: the back plane bulges where the ball hit (net[] per column), the roof and the side nets
  const bx = (i: number) => xb + dir * Math.max(-0.2, net[i]) * 0.55;
  g.strokeStyle = "rgba(235,242,255,.28)"; g.lineWidth = Math.max(0.6, 0.025 * Math.abs(c.a));
  g.beginPath();
  for (let i = 0; i < nn; i++) {
    const y = y1 + (GOAL_W * i) / (nn - 1), x = bx(i);
    g.moveTo(sx(x), sy(y, 0)); g.lineTo(sx(x), sy(y, hb));          // back verticals
    g.lineTo(sx(x0), sy(y, BAR));                                    // roof
  }
  for (const z of [0.35, 0.7, 1.05, 1.4]) {
    g.moveTo(sx(bx(0)), sy(y1, z * (hb / BAR)));
    for (let i = 1; i < nn; i++) g.lineTo(sx(bx(i)), sy(y1 + (GOAL_W * i) / (nn - 1), z * (hb / BAR)));
  }
  g.moveTo(sx(bx(0)), sy(y1, hb)); for (let i = 1; i < nn; i++) g.lineTo(sx(bx(i)), sy(y1 + (GOAL_W * i) / (nn - 1), hb));
  // side nets
  for (const y of [y1, y2]) for (let k = 0; k <= 4; k++) {
    const t = k / 4, x = x0 + (xb - x0) * t, top = BAR + (hb - BAR) * t;
    g.moveTo(sx(x), sy(y, 0)); g.lineTo(sx(x), sy(y, top));
  }
  g.stroke();
  // the frame: back bars, the far post, the crossbar
  g.strokeStyle = "rgba(220,228,240,.55)"; g.lineWidth = Math.max(1, post * 0.45);
  g.beginPath();
  g.moveTo(sx(x0), sy(y1, BAR)); g.lineTo(sx(xb), sy(y1, hb)); g.lineTo(sx(xb), sy(y1, 0)); g.lineTo(sx(x0), sy(y1, 0));
  g.moveTo(sx(x0), sy(y2, BAR)); g.lineTo(sx(xb), sy(y2, hb)); g.lineTo(sx(xb), sy(y2, 0)); g.lineTo(sx(x0), sy(y2, 0));
  g.stroke();
  g.strokeStyle = "#f4f7ff"; g.lineWidth = post; g.lineCap = "round";
  g.beginPath(); g.moveTo(sx(x0), sy(y1, 0)); g.lineTo(sx(x0), sy(y1, BAR)); g.lineTo(sx(x0), sy(y2, BAR)); g.stroke();
}

/** Corner flags (little upright poles with a pennant). */
export function drawFlags(g: CanvasRenderingContext2D, c: Cam, t: number): void {
  const u = Math.abs(c.a);
  for (const [x, y] of [[0, 0], [PL, 0], [PL, PW], [0, PW]]) {
    const X0 = c.a * x + c.e, Y0 = c.d * y + c.f, top = Y0 - 1.5 * c.h;
    g.strokeStyle = "#e9edf5"; g.lineWidth = Math.max(1, 0.05 * u);
    g.beginPath(); g.moveTo(X0, Y0); g.lineTo(X0, top); g.stroke();
    const wave = Math.sin(t * 5 + x) * 0.08 * u;
    g.fillStyle = "#ffd23f";
    g.beginPath(); g.moveTo(X0, top); g.lineTo(X0 + 0.45 * u * Math.sign(c.a), top + 0.14 * u + wave); g.lineTo(X0, top + 0.3 * u); g.fill();
  }
}

/** Indoor boards (cage mode): upright panels along the far side and the ends; the near side is drawn see-through. */
export function drawCage(g: CanvasRenderingContext2D, c: Cam, near: boolean): void {
  const H = 1.0, P = (x: number, y: number, z: number): [number, number] => [c.a * x + c.e, c.d * y + c.f - z * c.h];
  const quad = (pts: [number, number][]) => { g.beginPath(); g.moveTo(pts[0][0], pts[0][1]); for (let i = 1; i < pts.length; i++) g.lineTo(pts[i][0], pts[i][1]); g.closePath(); g.fill(); g.stroke(); };
  g.lineWidth = 1;
  if (!near) {
    g.fillStyle = "rgba(12,26,19,.92)"; g.strokeStyle = "rgba(150,255,200,.35)";
    quad([P(-0.2, -0.2, 0), P(PL + 0.2, -0.2, 0), P(PL + 0.2, -0.2, H), P(-0.2, -0.2, H)]);
    const y1 = PW / 2 - GOAL_W / 2, y2 = PW / 2 + GOAL_W / 2;
    for (const x of [-0.2, PL + 0.2]) {
      quad([P(x, -0.2, 0), P(x, y1, 0), P(x, y1, H), P(x, -0.2, H)]);
      quad([P(x, y2, 0), P(x, PW + 0.2, 0), P(x, PW + 0.2, H), P(x, y2, H)]);
      // above the goal
      g.fillStyle = "rgba(12,26,19,.6)"; quad([P(x, y1, BAR + 0.05), P(x, y2, BAR + 0.05), P(x, y2, BAR + 0.5), P(x, y1, BAR + 0.5)]);
      g.fillStyle = "rgba(12,26,19,.92)";
    }
    return;
  }
  g.fillStyle = "rgba(12,26,19,.32)"; g.strokeStyle = "rgba(150,255,200,.3)";
  quad([P(-0.2, PW + 0.2, 0), P(PL + 0.2, PW + 0.2, 0), P(PL + 0.2, PW + 0.2, H * 0.7), P(-0.2, PW + 0.2, H * 0.7)]);
}
