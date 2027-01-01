import { think, type Job } from "../../core/ai";
import { h, segmented } from "../../core/dom";
import { L, fmt } from "../../core/i18n";
import type { Host } from "../../core/shell";
import { sfx } from "../../core/sfx";
import { bump, load, save } from "../../core/store";
import { versus } from "../../core/versus";
import { bars, evalBar, log, stats } from "../../core/viz";
import { ICON, endCard, fit, howTo, side } from "../chess/kit";
import { WIN, evaluate, type BarikatResult } from "./ai";
import {
  GX, GY, H, HOMES, HORZ, N, VERT, W, WALLS, cell, clone, col, distField, goalsOf, isLegal, legalWalls, pathFrom, pawnMoves,
  play, replay, row, sqName, start, turnsFor, wallId, wallName, wallO, wallWhy, wallX, wallY, wallsLeft, type BState, type Side, type Turn,
} from "./engine";
import "./barikat.css";

type Mode = "first" | "second" | "duo" | "watch";
type Level = "easy" | "mid" | "hard";
const LEVELS: Record<Level, { ms: number; maxDepth: number; noise: number; width: number; rootWidth: number }> = {
  easy: { ms: 250, maxDepth: 1, noise: 140, width: 8, rootWidth: 24 },
  mid: { ms: 700, maxDepth: 2, noise: 0, width: 12, rootWidth: 40 },
  hard: { ms: 2200, maxDepth: 8, noise: 0, width: 12, rootWidth: 48 },
};

// board geometry in SVG units: cells of S with grooves of G between them, a margin M around
const S = 10, G = 2.4, M = 2.6, P = S + G;
const BW = M * 2 + W * S + (W - 1) * G, BH = M * 2 + H * S + (H - 1) * G;
const cx = (i: number) => M + col(i) * P + S / 2;
const cy = (i: number) => M + row(i) * P + S / 2;
const NS = "http://www.w3.org/2000/svg";
function S_(tag: string, attrs: Record<string, string | number> = {}): SVGElement {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  return el;
}
/** The rectangle of a wall slot, in board units. */
function wallRect(w: number, grow = 0): { x: number; y: number; w: number; h: number } {
  const x = wallX(w), y = wallY(w), len = 2 * S + G;
  const t = G + 0.9 + grow;
  if (wallO(w) === HORZ) return { x: M + x * P - grow, y: M + y * P + S + G / 2 - t / 2, w: len + 2 * grow, h: t };
  return { x: M + x * P + S + G / 2 - t / 2, y: M + y * P - grow, w: t, h: len + 2 * grow };
}

const IC = {
  rot: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 12a8 8 0 1 1-2.3-5.7"/><path d="M20 4v5h-5"/></svg>`,
  ok: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>`,
  path: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="6" cy="19" r="2"/><circle cx="18" cy="5" r="2"/><path d="M8 19h5a3 3 0 0 0 0-6h-2a3 3 0 0 1 0-6h5" stroke-dasharray="2.5 2.5"/></svg>`,
  hw: `<svg viewBox="0 0 24 24"><rect x="3" y="10" width="18" height="4" rx="2" fill="currentColor"/></svg>`,
  vw: `<svg viewBox="0 0 24 24"><rect x="10" y="3" width="4" height="18" rx="2" fill="currentColor"/></svg>`,
};

export function mount(host: Host): void {
  let s: BState = start(0);
  let mode: Mode = "first";
  let level: Level = "mid";
  let job: Job<BarikatResult> | null = null;
  let busy = false;
  let gameId = 0;
  let mine: Side = 0; // online: my side
  let turns: Turn[] = [];
  let showPaths = load<boolean>("barikat.paths", true);
  // the turn being built by a person: pick a pawn, move it, then place a wall
  let sel = -1;
  let pend: { f: number; t: number } | null = null;
  let prev: { w: number; why: string } | null = null;
  let ghost: Turn | null = null; // the AI's current favourite while it thinks
  let lastTurn: Turn | null = null;
  let rot = false, flip = false;
  let mouseO: number | null = null; // a wall direction chosen with R while hovering with a mouse
  let think_: { at: number; r: BarikatResult; side: Side } | null = null;

  // ---- DOM ----
  const svg = S_("svg", { class: "bk-svg", role: "img" }) as SVGSVGElement;
  const g = S_("g") as SVGGElement;
  svg.append(g);
  const defs = S_("defs");
  defs.innerHTML = `<radialGradient id="bkp0" cx="35%" cy="30%" r="75%"><stop offset="0" stop-color="#fff" stop-opacity=".9"/><stop offset=".25" stop-color="var(--c0)"/><stop offset="1" stop-color="var(--c0d)"/></radialGradient>
    <radialGradient id="bkp1" cx="35%" cy="30%" r="75%"><stop offset="0" stop-color="#fff" stop-opacity=".9"/><stop offset=".25" stop-color="var(--c1)"/><stop offset="1" stop-color="var(--c1d)"/></radialGradient>`;
  svg.prepend(defs);
  const lTiles = S_("g", { class: "bk-tiles" }), lDest = S_("g", { class: "bk-dest" }), lPath = S_("g", { class: "bk-paths" });
  const lWalls = S_("g", { class: "bk-walls" }), lGhost = S_("g", { class: "bk-ghost" }), lPawns = S_("g", { class: "bk-pawns" }), lPrev = S_("g", { class: "bk-prev" });
  g.append(S_("rect", { class: "bk-bed", x: 0, y: 0, width: BW, height: BH, rx: 4 }), lTiles, lPath, lDest, lWalls, lGhost, lPawns, lPrev);
  const tiles: SVGElement[] = [];
  for (let i = 0; i < N; i++) {
    const home = HOMES[0].includes(i) ? 0 : HOMES[1].includes(i) ? 1 : -1;
    const t = S_("rect", { class: "bk-t" + (home >= 0 ? ` home h${home}` : ""), x: cx(i) - S / 2, y: cy(i) - S / 2, width: S, height: S, rx: 1.6 });
    tiles.push(t);
    lTiles.append(t);
    if (home >= 0) lTiles.append(S_("circle", { class: `bk-hr h${home}`, cx: cx(i), cy: cy(i), r: S * 0.36 }));
  }
  const pawnEls: SVGGElement[][] = [[], []];
  for (const p of [0, 1] as Side[]) for (let k = 0; k < 2; k++) {
    const pg = S_("g", { class: `bk-pawn p${p}` }) as SVGGElement;
    pg.append(S_("circle", { class: "sh", r: S * 0.4, cy: 0.9 }), S_("circle", { class: "bd", r: S * 0.38, fill: `url(#bkp${p})` }), S_("circle", { class: "rg", r: S * 0.2 }), S_("circle", { class: "sel", r: S * 0.5 }));
    pawnEls[p].push(pg);
    lPawns.append(pg);
  }

  const wrap = h("div", { class: "board-wrap bk-wrap" }, svg);
  const chips = [0, 1].map(() => h("div", { class: "bk-chip" }));
  const phaseEl = h("div", { class: "bk-phase" });
  const bRot = h("button", { class: "bk-b", onclick: () => rotatePrev(), title: L("Döndür (R)", "Rotate (R)") }, h("span", { html: IC.rot }), h("small", {}, L("Döndür", "Rotate")));
  const bUndo = h("button", { class: "bk-b", onclick: () => undoPend(), title: L("Taşı geri al (Esc)", "Take the move back (Esc)") }, h("span", { html: ICON.undo }), h("small", {}, L("Geri", "Back")));
  const bOk = h("button", { class: "bk-b pri", onclick: () => confirmWall(), title: L("Duvarı koy (Enter)", "Place the wall (Enter)") }, h("span", { html: IC.ok }), h("small", {}, L("Koy", "Place")));
  const bPath = h("button", { class: "bk-b ghosty", onclick: () => togglePaths(), title: L("En kısa yolları göster (P)", "Show the shortest paths (P)") }, h("span", { html: IC.path }), h("small", {}, L("Yollar", "Paths")));
  const actRow = h("div", { class: "bk-acts" }, bUndo, bRot, bOk);
  const bar = h("div", { class: "bk-bar" }, h("div", { class: "bk-chips" }, chips[0], chips[1]), h("div", { class: "bk-row" }, phaseEl, actRow, bPath));
  const col_ = h("div", { class: "board-col bk-col" }, wrap, bar);
  host.stage.append(col_);
  howTo(col_, "barikat", () => L("Sıran gelince önce taşlarından birini iki kare (ya da çapraz bir kare) oynat, sonra bir duvar koy. Rakibin başlangıç karelerinden birine ilk ulaşan kazanır; duvarlar bir yolu asla tamamen kapatamaz.",
    "On your turn move one pawn two squares (or one diagonally), then place a wall. First to reach one of the opponent's starting squares wins; walls may never close every way through."));
  fit(host, col_);
  const sidePanel = side(host, col_);
  const end = endCard(wrap);

  // ---- controls ----
  host.controls.append(
    segmented<Mode>([["first", L("Sen başla", "You start")], ["second", L("AI başlasın", "AI starts")], ["duo", L("İki kişi", "Two players")], ["watch", L("AI vs AI", "AI vs AI")]], mode, (m) => { mode = m; reset(); }),
    segmented<Level>([["easy", L("Kolay", "Easy")], ["mid", L("Orta", "Medium")], ["hard", L("Zor", "Hard")]], level, (v) => { level = v; }),
    h("button", { class: "btn pri", onclick: () => reset() }, L("Yeni oyun", "New game")),
  );
  const quick = () => sidePanel.buttons([
    { icon: ICON.plus, label: L("Yeni", "New"), onclick: () => reset() },
    { icon: IC.path, label: L("Yollar", "Paths"), on: showPaths, onclick: () => togglePaths() },
  ]);
  quick();

  const raceEl = host.section(L("Yarış: en kısa yollar", "The race: shortest paths"));
  const statEl = host.section(L("Alfa-beta araması", "Alpha-beta search"));
  const candEl = host.section(L("En iyi adaylar", "Top candidates"));
  const pvEl = host.section(L("Beklenen devam", "Expected line"));
  const logEl = h("div", { class: "logbox" });
  host.section(L("Hamleler", "Moves"), "keep").append(logEl);
  host.section(L("Kurallar", "Rules")).innerHTML = rulesHtml();

  // ---- online ----
  const vs = versus(host, "barikat", {
    side: (first) => (first ? L("Mavi (başlar)", "Blue (first)") : L("Kehribar", "Amber")),
    start: (meFirst) => { mine = meFirst ? 0 : 1; reset(); },
    move: (d) => {
      const t = d as Turn;
      if (!t || typeof t.f !== "number" || s.over || s.turn === mine || !isLegal(s, t)) return;
      commit(t, true);
    },
    sync: (meFirst, lg) => { mine = meFirst ? 0 : 1; reset(lg as Turn[]); },
    exit: () => reset(),
    over: () => s.over,
  });

  const vsAI = () => !vs.active && (mode === "first" || mode === "second");
  const isAI = (p: Side) => !vs.active && (mode === "watch" || (mode === "first" && p === 1) || (mode === "second" && p === 1));
  const humanTurn = () => !s.over && !busy && (vs.active ? s.turn === mine : mode === "duo" ? true : mode === "watch" ? false : s.turn === 0);
  const nameOf = (p: Side): string => {
    if (vs.active) return p === mine ? L("Sen", "You") : L("Arkadaşın", "Friend");
    if (mode === "duo") return p === 0 ? L("Mavi", "Blue") : L("Kehribar", "Amber");
    if (mode === "watch") return p === 0 ? L("AI · Mavi", "AI · Blue") : L("AI · Kehribar", "AI · Amber");
    return p === 0 ? L("Sen", "You") : L("Yapay zekâ", "AI");
  };

  // ---- layout: the long side runs along the longer side of the room ----
  function layout() {
    if (host.closed) return;
    const land = col_.classList.contains("k-land");
    const r = host.stage.getBoundingClientRect();
    const top = Math.max(0, r.top + (window.scrollY || 0));
    const aw = Math.max(200, (host.stage.clientWidth || window.innerWidth) - (land ? 200 : 0) - 4);
    const barH = land ? 0 : bar.offsetHeight + 12;
    const how = col_.querySelector(".k-how") as HTMLElement | null;
    const ah = Math.max(240, window.innerHeight - top - barH - (how && !land ? how.offsetHeight + 12 : 0) - (land ? 14 : 18));
    const pad = 12;
    const kV = Math.min((aw - pad) / BW, (ah - pad) / BH), kH = Math.min((aw - pad) / BH, (ah - pad) / BW);
    rot = kH > kV * 1.12;
    const k = Math.max(1.6, rot ? kH : kV);
    const w = (rot ? BH : BW) * k, hh = (rot ? BW : BH) * k;
    svg.setAttribute("viewBox", `0 0 ${rot ? BH : BW} ${rot ? BW : BH}`);
    svg.style.width = Math.floor(w) + "px";
    svg.style.height = Math.floor(hh) + "px";
    col_.classList.toggle("bk-rot", rot);
    // place the action bar beside the board on phones held sideways
    if (land && bar.parentElement !== sidePanel.body) sidePanel.body.append(bar);
    if (!land && bar.parentElement !== col_) wrap.after(bar);
    bar.style.maxWidth = land ? "" : Math.max(340, Math.floor(w) + 14) + "px";
    orient();
  }
  function orient() {
    // flip: the player sitting at the top in a two-device game sees the board from their own side
    let m: string;
    if (!rot) m = flip ? `matrix(-1,0,0,-1,${BW},${BH})` : "";
    else m = flip ? `matrix(0,-1,1,0,0,${BW})` : `matrix(0,1,-1,0,${BH},0)`;
    if (m) g.setAttribute("transform", m); else g.removeAttribute("transform");
    col_.classList.toggle("bk-flip", flip);
  }
  host.on("resize", () => requestAnimationFrame(layout));
  host.on("orientationchange", () => setTimeout(layout, 260));
  for (const ms of [0, 150, 500, 1300]) setTimeout(layout, ms);

  // ---- painting ----
  /** The state with the person's pending pawn move applied. */
  function view(): BState {
    if (!pend || pend.f < 0) return s;
    const v = clone(s);
    v.pawns[s.turn][v.pawns[s.turn].indexOf(pend.f)] = pend.t;
    return v;
  }
  function paint() {
    const v = view();
    // pawns
    for (const p of [0, 1] as Side[]) for (let k = 0; k < 2; k++) {
      const el = pawnEls[p][k], at = v.pawns[p][k];
      if (at < 0) { el.style.opacity = "0"; continue; }
      el.style.opacity = "";
      el.style.transform = `translate(${cx(at)}px, ${cy(at)}px)`;
      el.classList.toggle("on", p === s.turn && !s.over);
      el.classList.toggle("picked", humanTurn() && !pend && at === sel);
      el.classList.toggle("can", humanTurn() && !pend && p === s.turn && pawnMoves(s, at).length > 0);
      el.classList.toggle("won", s.over && s.winner === p && goalsOf(p).includes(at));
    }
    // destinations
    lDest.replaceChildren();
    if (humanTurn() && !pend && sel >= 0) {
      for (const t of pawnMoves(s, sel)) {
        const win = goalsOf(s.turn).includes(t);
        lDest.append(S_("circle", { class: "bk-d" + (win ? " win" : ""), cx: cx(t), cy: cy(t), r: win ? S * 0.3 : S * 0.17 }));
      }
    }
    // goal glow for the side to move
    for (const p of [0, 1] as Side[]) for (const hm of HOMES[p]) tiles[hm].classList.toggle("goal", !s.over && s.turn !== p);
    // last move
    tiles.forEach((t) => t.classList.remove("from", "to"));
    if (lastTurn && lastTurn.f >= 0 && !pend) { tiles[lastTurn.f].classList.add("from"); tiles[lastTurn.t].classList.add("to"); }
    if (pend && pend.f >= 0) tiles[pend.f].classList.add("from");
    // walls
    paintWalls();
    // preview
    lPrev.replaceChildren();
    if (prev) {
      const r = wallRect(prev.w, 0.5);
      lPrev.append(S_("rect", { class: "bk-pv " + (prev.why === "ok" ? "ok" : "bad"), x: r.x, y: r.y, width: r.w, height: r.h, rx: Math.min(r.w, r.h) / 2 }));
    }
    // AI ghost
    lGhost.replaceChildren();
    if (ghost && !s.over) {
      if (ghost.f >= 0) lGhost.append(S_("circle", { class: `bk-gp p${s.turn}`, cx: cx(ghost.t), cy: cy(ghost.t), r: S * 0.36 }));
      if (ghost.w >= 0) { const r = wallRect(ghost.w); lGhost.append(S_("rect", { class: `bk-gw p${s.turn}`, x: r.x, y: r.y, width: r.w, height: r.h, rx: Math.min(r.w, r.h) / 2 })); }
    }
    paintPaths(v);
    paintBar(v);
  }
  let wallsShown = -1;
  function paintWalls(fresh = -1) {
    const count = s.walls.reduce((a, x) => a + (x ? 1 : 0), 0);
    if (count === wallsShown && fresh < 0) return;
    wallsShown = count;
    lWalls.replaceChildren();
    for (let w = 0; w < s.walls.length; w++) {
      if (!s.walls[w]) continue;
      const r = wallRect(w);
      const el = S_("rect", { class: `bk-w p${s.walls[w] - 1}` + (w === fresh ? " in" : "") + (lastTurn && lastTurn.w === w ? " last" : ""), x: r.x, y: r.y, width: r.w, height: r.h, rx: Math.min(r.w, r.h) / 2 });
      lWalls.append(el);
    }
  }
  function paintPaths(v: BState) {
    lPath.replaceChildren();
    if (!showPaths) return;
    for (const p of [0, 1] as Side[]) {
      const f = distField(v, p);
      const ps = v.pawns[p].filter((x) => x >= 0).sort((a, b) => f[a] - f[b]);
      ps.forEach((from, k) => {
        if (f[from] >= 255) return;
        const path = pathFrom(v, f, from);
        if (path.length < 2) return;
        // the two sides' lines are nudged apart so they never sit on top of each other
        const o = p === 0 ? -1.1 : 1.1;
        lPath.append(S_("polyline", { class: `bk-pl p${p}` + (k ? " alt" : ""), points: path.map((i) => `${cx(i) + o},${cy(i) - o}`).join(" ") }));
      });
    }
  }
  function paintBar(v: BState) {
    for (const p of [0, 1] as Side[]) {
      const f = distField(v, p);
      const d = Math.min(...v.pawns[p].filter((x) => x >= 0).map((x) => f[x]));
      chips[p].className = `bk-chip p${p}` + (s.turn === p && !s.over ? " on" : "");
      chips[p].innerHTML = `<i class="bk-dot"></i><b>${nameOf(p)}</b><span class="bk-st" title="${L("Hedefe en kısa yol (kare)", "Shortest path to the goal (squares)")}"><i>${IC.path}</i>${d >= 255 ? "–" : d}</span><span class="bk-wl"><i>${icV()}</i>${s.left[p][VERT]}<i>${icH()}</i>${s.left[p][HORZ]}</span>`;
    }
    const ht = humanTurn();
    const inWall = ht && !!pend;
    col_.classList.toggle("bk-walling", inWall);
    actRow.hidden = !inWall;
    bRot.toggleAttribute("disabled", !prev);
    bOk.toggleAttribute("disabled", !prev || prev.why !== "ok");
    bPath.classList.toggle("on", showPaths);
    let msg = "";
    if (s.over) msg = "";
    else if (ht && !pend) msg = L(`<b>1</b> Taşını oynat`, `<b>1</b> Move a pawn`) + (sel >= 0 ? "" : L(" · bir taşa dokun", " · tap a pawn"));
    else if (inWall) {
      if (!prev) msg = L(`<b>2</b> Duvar koy: iki kare arasındaki çizgiye dokun`, `<b>2</b> Place a wall: tap a line between squares`);
      else if (prev.why === "ok") msg = L(`<b>2</b> ${wName(prev.w)} · onay için tekrar dokun`, `<b>2</b> ${wName(prev.w)} · tap again to place`);
      else msg = `<b>2</b> <span class="bad">${whyText(prev.why)}</span>`;
    } else if (busy) msg = `<span class="spin"></span> ${L("Düşünüyor…", "Thinking…")}`;
    else if (vs.active) msg = `<span class="spin"></span> ${L("Arkadaşının sırası", "Your friend's turn")}`;
    phaseEl.innerHTML = msg;
  }
  // walls are named by how they look on this screen (the board may be turned sideways)
  const wName = (w: number) => wallName(rot ? w ^ 1 : w).replace(/^[a-k]\d+/, () => sqName(cell(wallX(w), wallY(w))));
  const icV = () => (rot ? IC.hw : IC.vw), icH = () => (rot ? IC.vw : IC.hw);
  const whyText = (w: string) => w === "taken" ? L("Orada yer yok: duvarlar üst üste binemez, kesişemez", "No room: walls may not overlap or cross")
    : w === "none-left" ? L("Bu yönde duvarın kalmadı", "No walls of that direction left")
    : L("Bir yolu tamamen kapatır: yasak", "It would close every way through: not allowed");

  function togglePaths() { showPaths = !showPaths; save("barikat.paths", showPaths); quick(); paint(); }

  // ---- input ----
  /** Board coordinates of a pointer. */
  function pt(e: PointerEvent): { u: number; v: number } {
    const m = g.getScreenCTM();
    if (!m) return { u: -1, v: -1 };
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse());
    return { u: p.x, v: p.y };
  }
  function cellAt(u: number, v: number): number {
    const c = Math.floor((u - M + G / 2) / P), r = Math.floor((v - M + G / 2) / P);
    return c < 0 || c >= W || r < 0 || r >= H ? -1 : cell(c, r);
  }
  /** The wall slot nearest a point: the closest grid point, along the groove nearer to the finger. */
  function slotAt(u: number, v: number, keep?: number): number {
    // grid points sit where four squares meet; fx, fy are grid coordinates of the finger
    const fx = (u - M - S - G / 2) / P, fy = (v - M - S - G / 2) / P;
    const x = Math.max(0, Math.min(GX - 1, Math.round(fx))), y = Math.max(0, Math.min(GY - 1, Math.round(fy)));
    // the groove nearer the finger decides the direction, unless the player rotated it
    const dx = Math.abs(fx - Math.round(fx)), dy = Math.abs(fy - Math.round(fy));
    let o = keep ?? (dx < dy ? VERT : HORZ);
    const p = s.turn;
    if (s.left[p][o] === 0 && s.left[p][1 - o] > 0) o = 1 - o;
    return wallId(x, y, o);
  }
  function setPrev(w: number) {
    const was = prev?.w;
    const v = view();
    prev = { w, why: wallWhy(v, w) };
    if (was !== w) sfx.shift();
    paint();
  }
  let down: { w: number; x: number; y: number; moved: boolean; had: number } | null = null;
  svg.addEventListener("pointerdown", (e) => {
    if (!humanTurn() || end.open) return;
    const { u, v } = pt(e);
    if (pend) {
      if (s.left[s.turn][0] + s.left[s.turn][1] === 0) return;
      e.preventDefault();
      const w = slotAt(u, v, e.pointerType === "mouse" ? mouseO ?? undefined : undefined);
      down = { w, x: e.clientX, y: e.clientY, moved: false, had: prev ? prev.w : -1 };
      if (e.pointerType !== "mouse") { try { svg.setPointerCapture(e.pointerId); } catch { /* ignore */ } }
      if (e.pointerType === "mouse") return; // a click places at once (see pointerup)
      if (!prev || (prev.w !== w && prev.w !== (w ^ 1))) setPrev(w);
      return;
    }
    const c = cellAt(u, v);
    if (c < 0) return;
    if (s.pawns[s.turn].includes(c)) { sel = c; sfx.click(); paint(); return; }
    if (sel >= 0 && pawnMoves(s, sel).includes(c)) { movePawn(sel, c); return; }
    // tap a destination of the other pawn too
    const other = s.pawns[s.turn].find((x) => x !== sel && x >= 0 && pawnMoves(s, x).includes(c));
    if (other !== undefined) { sel = other; movePawn(other, c); }
  });
  svg.addEventListener("pointermove", (e) => {
    if (!humanTurn() || !pend || end.open) return;
    const { u, v } = pt(e);
    if (e.pointerType === "mouse") {
      // hover previews, keeping a rotation the player chose with R
      const w = slotAt(u, v, mouseO ?? undefined);
      if (!prev || prev.w !== w) setPrev(w);
      return;
    }
    if (!down) return;
    if (Math.hypot(e.clientX - down.x, e.clientY - down.y) > 8) down.moved = true;
    if (down.moved) { const w = slotAt(u, v, prev ? wallO(prev.w) : undefined); if (!prev || prev.w !== w) setPrev(w); }
  });
  svg.addEventListener("pointerup", (e) => {
    if (!humanTurn() || !pend) { down = null; return; }
    const d = down;
    down = null;
    if (e.pointerType === "mouse") { if (prev) confirmWall(); return; }
    if (!d || d.moved) return;
    // a second tap on the shown wall (or its crossing twin) places it
    if (d.had >= 0 && prev && (d.w === d.had || (d.w ^ 1) === d.had)) confirmWall();
  });
  svg.addEventListener("pointerleave", (e) => { if (e.pointerType === "mouse" && pend && prev && !down) { prev = null; paint(); } });
  svg.addEventListener("contextmenu", (e) => { if (pend) { e.preventDefault(); rotatePrev(); } });

  function rotatePrev() {
    if (!prev) return;
    const x = wallX(prev.w), y = wallY(prev.w), o = 1 - wallO(prev.w);
    if (s.left[s.turn][o] === 0) { sfx.flag(); return; }
    mouseO = o;
    setPrev(wallId(x, y, o));
  }
  function undoPend() {
    if (!pend) return;
    sel = pend.f;
    pend = null;
    prev = null;
    sfx.click();
    paint();
    next();
  }
  function movePawn(f: number, t: number) {
    const won = goalsOf(s.turn).includes(t);
    sfx.move();
    if (won || !wallsAfter(f, t)) { commit({ f, t, w: -1 }); return; }
    pend = { f, t };
    prev = null;
    mouseO = null;
    paint();
    next();
  }
  /** Whether a wall can still be placed after this pawn move. */
  function wallsAfter(f: number, t: number): boolean {
    if (wallsLeft(s, s.turn) === 0) return false;
    const v = clone(s);
    v.pawns[s.turn][v.pawns[s.turn].indexOf(f)] = t;
    return legalWalls(v).length > 0;
  }
  function confirmWall() {
    if (!pend || !prev) return;
    if (prev.why !== "ok") { sfx.flag(); wrap.classList.remove("shake"); void wrap.offsetWidth; wrap.classList.add("shake"); return; }
    commit({ f: pend.f, t: pend.t, w: prev.w });
  }

  // ---- game flow ----
  function reset(replayTurns: Turn[] = []) {
    job?.cancel();
    job = null;
    gameId++;
    busy = false;
    const first: Side = vs.active ? 0 : mode === "second" ? 1 : 0;
    s = replayTurns.length ? replay(first, replayTurns) : start(first);
    turns = replayTurns.slice(0, s.ply);
    sel = -1; pend = null; prev = null; ghost = null; think_ = null;
    lastTurn = turns.length ? turns[turns.length - 1] : null;
    flip = vs.active && mine === 1;
    wallsShown = -1;
    end.hide();
    logEl.replaceChildren();
    { const t = start(first); for (const x of turns) { const p = t.turn; play(t, x); writeLog(p, x); } }
    orient();
    statEl.innerHTML = stats([[L("Derinlik", "Depth"), "—"], [L("Düğüm", "Nodes"), "—"], [L("Süre", "Time"), "—"], [L("Duvar adayı", "Wall candidates"), "—"]]);
    candEl.innerHTML = `<p class="hint bk-p">${L("Yapay zekâ düşünürken en iyi bulduğu tur hamleleri (taş + duvar) puanlarıyla burada sıralanır.", "While the AI thinks, its best whole turns (pawn + wall) are ranked here with their scores.")}</p>`;
    pvEl.innerHTML = `<p class="hint bk-p">${L("Aramanın beklediği hamle dizisi.", "The line of play the search expects.")}</p>`;
    paintRace();
    paint();
    next();
  }

  function commit(t: Turn, remote = false) {
    if (vs.active && !remote) vs.send(t);
    const p = s.turn;
    play(s, t);
    turns.push(t);
    lastTurn = t;
    writeLog(p, t);
    sel = -1; pend = null; prev = null; ghost = null; mouseO = null;
    paint();
    if (t.w >= 0) { paintWalls(t.w); setTimeout(() => sfx.drop(), 30); }
    paintRace();
    if (s.over) vs.refresh();
    next();
  }

  /** The AI's turn, shown in two beats: the pawn slides, then the wall drops. */
  function playAI(t: Turn, id: number) {
    if (t.f >= 0) {
      pend = { f: t.f, t: t.t };
      sfx.move();
      ghost = t.w >= 0 ? { f: -1, t: -1, w: t.w } : null;
      paint();
    }
    setTimeout(() => {
      if (host.closed || id !== gameId) return;
      pend = null;
      busy = false;
      commit(t);
    }, t.f >= 0 && t.w >= 0 ? 520 : t.f >= 0 ? 320 : 60);
  }

  function writeLog(p: Side, t: Turn) {
    const mv = t.f >= 0 ? `${sqName(t.f)}→${sqName(t.t)}` : L("taş oynamadı", "no pawn move");
    const wl = t.w >= 0 ? ` + ${wName(t.w)}` : "";
    log(logEl, `<span class="bk-lp p${p}"></span><b>${nameOf(p)}</b> ${mv}${wl}`, 300);
  }

  function next() {
    if (host.closed) return;
    paint();
    if (s.over) { finish(); return; }
    const who = nameOf(s.turn);
    if (mode === "duo" && !vs.active) {
      host.status(pend ? L(`${who}: duvarını koy`, `${who}: place your wall`) : L(`${who}: taşını oynat`, `${who}: move a pawn`));
      if (!pend) autoSelect();
      return;
    }
    if (humanTurn()) {
      host.status(pend ? L("Şimdi bir duvar koy", "Now place a wall") : L("Sıra sende: taşını oynat", "Your turn: move a pawn"));
      if (!pend) autoSelect();
      return;
    }
    if (vs.active) { host.status(`<span class="spin"></span>${L("Arkadaşının sırası…", "Your friend's turn…")}`); return; }
    if (isAI(s.turn)) aiMove();
  }
  function autoSelect() {
    if (sel >= 0 && s.pawns[s.turn].includes(sel)) { paint(); return; }
    // the pawn nearer its goal is picked for you; tap the other one to switch
    const f = distField(s, s.turn);
    const ps = s.pawns[s.turn].filter((x) => x >= 0 && pawnMoves(s, x).length);
    if (!ps.length) {
      // no pawn can move: go straight to the wall
      if (wallsLeft(s, s.turn) && legalWalls(s).length) { pend = { f: -1, t: -1 }; }
      else { commit({ f: -1, t: -1, w: -1 }); return; }
    } else sel = ps.sort((a, b) => f[a] - f[b])[0];
    paint();
  }

  function aiMove() {
    busy = true;
    const p = s.turn, id = gameId, at = s.ply;
    const lv = mode === "watch" ? { ...LEVELS.mid, ms: 900, maxDepth: 3 } : LEVELS[level];
    host.status(`<span class="spin"></span>${L("Yapay zekâ düşünüyor…", "The AI is thinking…")}`);
    paint();
    const t0 = performance.now();
    job = think<BarikatResult>("barikat.search", { state: s, ...lv, seed: (Math.random() * 1e9) | 0 }, (r: BarikatResult) => {
      if (id !== gameId) return;
      think_ = { at, r, side: p };
      ghost = r.best;
      showThink();
      paint();
    });
    job.promise.then((r) => {
      if (host.closed || id !== gameId) return;
      job = null;
      think_ = { at, r, side: p };
      showThink();
      ghost = r.best;
      paint();
      const wait = Math.max(mode === "watch" ? 380 : 260, 600 - (performance.now() - t0));
      setTimeout(() => {
        if (host.closed || id !== gameId) return;
        ghost = null;
        if (!isLegal(s, r.best)) { busy = false; return; }
        playAI(r.best, id);
      }, wait);
    }).catch(() => {});
  }

  const turnText = (t: Turn) => (t.f >= 0 ? `${sqName(t.f)}→${sqName(t.t)}` : "—") + (t.w >= 0 ? ` + ${wName(t.w)}` : "");
  const scoreText = (v: number) => (Math.abs(v) > WIN / 2 ? (v > 0 ? L("kazanır", "wins") : L("kaybeder", "loses")) : (v > 0 ? "+" : "") + (v / 100).toFixed(2));
  function showThink() {
    if (!think_) return;
    const r = think_.r;
    statEl.innerHTML = stats([
      [L("Derinlik", "Depth"), r.depth + L(" tur", " turns")],
      [L("Düğüm", "Nodes"), fmt(r.nodes)],
      [L("Süre", "Time"), r.ms + " ms"],
      [L("Hız", "Speed"), fmt(Math.round(r.nodes / Math.max(0.001, r.ms / 1000))) + "/s"],
      [L("Duvar adayı", "Wall candidates"), `${r.wallCands} / ${legalWalls(s).length || "—"}`],
      [L("Durum", "Status"), r.done ? L("bitti", "done") : L("arıyor…", "searching…")],
    ]) + `<p class="hint bk-p">${L("Her düğümde yalnızca rakibin en kısa yollarına dokunan duvarlar ve birkaç zararsız 'park' duvarı denenir; yoksa bir turda 25 taş hamlesi × 200 duvar olurdu.", "At every node only walls that touch the opponent's shortest paths, plus a couple of harmless 'parking' walls, are tried; otherwise a turn would have 25 pawn moves × 200 walls.")}</p>`;
    const vals = r.cands.map((c) => c.v);
    const lo = Math.min(...vals), hi = Math.max(...vals);
    candEl.innerHTML = bars(r.cands.slice(0, 6).map((c, k) => ({
      label: turnText(c.t),
      value: hi === lo ? 1 : 0.15 + 0.85 * (c.v - lo) / (hi - lo),
      text: (c.bound ? "≤" : "") + scoreText(c.v),
      hot: k === 0,
    })), "wide") + `<p class="hint bk-p">${L("Puan: yarış farkı (1,00 ≈ bir tur önde), yapay zekânın gözünden. ≤ işareti: alfa-beta bu adayın daha iyi olmadığını kanıtlayıp aramayı kesti.", "Score: the race margin (1.00 ≈ one turn ahead) from the AI's side. ≤ means alpha-beta proved this candidate no better and cut it short.")}</p>`;
    pvEl.innerHTML = r.pv.length
      ? `<ol class="bk-pv">${r.pv.map((t, k) => `<li><span class="bk-lp p${(think_!.side + k) % 2}"></span>${turnText(t)}</li>`).join("")}</ol>`
      : `<p class="hint bk-p">—</p>`;
    paintRace(r.score, think_.side);
  }

  function paintRace(score?: number, from?: Side) {
    const f0 = distField(s, 0), f1 = distField(s, 1);
    const d0 = Math.min(...s.pawns[0].filter((x) => x >= 0).map((x) => f0[x])), d1 = Math.min(...s.pawns[1].filter((x) => x >= 0).map((x) => f1[x]));
    // bar: positive favours Blue (side 0), from the search score or the static race
    let v: number;
    if (score !== undefined && from !== undefined) v = (from === 0 ? 1 : -1) * score;
    else v = (s.turn === 0 ? 1 : -1) * (s.over ? 0 : evaluate(s));
    if (s.over && s.winner >= 0) v = s.winner === 0 ? WIN : -WIN;
    const t = Math.abs(v) > WIN / 2 ? Math.sign(v) : Math.tanh(v / 250);
    const row_ = (p: Side, d: number) => `<div class="bk-rr p${p}"><span class="bk-lp p${p}"></span><b>${nameOf(p)}</b><span>${d >= 255 ? "—" : L(`${d} kare · ${turnsFor(d)} tur`, `${d} squares · ${turnsFor(d)} turns`)}</span><span class="bk-wl"><i>${icV()}</i>${s.left[p][VERT]}<i>${icH()}</i>${s.left[p][HORZ]}</span></div>`;
    raceEl.innerHTML = evalBar(t, nameOf(0), nameOf(1)) + `<div class="bk-race">${row_(0, d0)}${row_(1, d1)}</div>` +
      `<div class="bk-tg"><button class="btn${showPaths ? " pri" : ""}" data-paths>${showPaths ? L("Yolları gizle", "Hide paths") : L("Yolları göster", "Show paths")}</button></div>` +
      `<p class="hint bk-p">${L("Her taşın hedefe en kısa yolu, hedef karelerinden başlayan genişlik öncelikli aramayla (BFS) bulunur ve tahtada kesik çizgiyle çizilir. Bir tur iki kare ilerletir. Değerlendirme: iki tarafın tur farkı, kare farkı, ikinci taş ve eldeki duvarlar.", "Each pawn's shortest path to the goal comes from a breadth-first search that starts at the goal squares, drawn on the board as a dashed line. A turn covers two squares. The evaluation: the gap in turns and in squares, the second pawn and the walls in hand.")}</p>`;
    (raceEl.querySelector("[data-paths]") as HTMLButtonElement).onclick = () => { togglePaths(); paintRace(score, from); };
  }

  function finish() {
    const w = s.winner;
    const me: Side | -1 = vs.active ? mine : vsAI() ? 0 : -1;
    let title: string, tn: "good" | "bad" | "warn" | "" = "";
    if (w === -1) { title = L("Berabere", "Draw"); tn = me >= 0 ? "warn" : ""; }
    else if (me >= 0) { title = w === me ? L("Kazandın!", "You win!") : vs.active ? L("Arkadaşın kazandı", "Your friend wins") : L("Yapay zekâ kazandı", "The AI wins"); tn = w === me ? "good" : "bad"; }
    else title = L(`${nameOf(w)} kazandı`, `${nameOf(w)} wins`);
    host.status(title, tn);
    if (vsAI()) bump("barikat", w === -1 ? "d" : w === 0 ? "w" : "l");
    if (me >= 0) w === -1 ? sfx.draw() : w === me ? sfx.win() : sfx.lose(); else sfx.point();
    vs.refresh();
    paint();
    const used = (p: Side) => 2 * WALLS - wallsLeft(s, p);
    const sub = L(`${Math.ceil(s.ply / 2)} tur · duvarlar ${used(0)} – ${used(1)}`, `${Math.ceil(s.ply / 2)} rounds · walls ${used(0)} – ${used(1)}`);
    if (mode === "watch" && !vs.active) setTimeout(() => { if (!host.closed && mode === "watch" && !vs.active && s.over) reset(); }, 3600);
    const id = gameId;
    setTimeout(() => {
      if (host.closed || id !== gameId) return;
      end.show({ title, sub, tone: tn, icon: w === -1 ? ICON.even : me < 0 || w === me ? ICON.trophy : ICON.cross,
        actions: vs.active ? [] : [{ label: L("Yeni oyun", "New game"), pri: true, onclick: () => reset() }] });
    }, 1000);
  }

  // keyboard: R rotates the wall, Enter places it, Esc takes the pawn move back, P toggles the paths
  host.on("keydown", (e) => {
    const t = e.target as HTMLElement | null;
    if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable) || e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key.toLowerCase();
    if (k === "p") { togglePaths(); return; }
    if (!humanTurn() || !pend) return;
    if (k === "r" || k === " ") { e.preventDefault(); rotatePrev(); }
    else if (k === "enter") { e.preventDefault(); confirmWall(); }
    else if (k === "escape" || k === "backspace") { e.preventDefault(); undoPend(); }
  });

  host.onExit(() => job?.cancel());
  layout();
  reset();
}

function rulesHtml(): string {
  const li = (tr: string, en: string) => `<li>${L(tr, en)}</li>`;
  return `<p class="hint bk-p">${L("Philip Slater'ın 1975 tarihli klasik oyunu \"Blockade\"ın (Lakeside) kural kâğıdına göre. Quoridor bu oyunun torunudur.", "Following the rule sheet of Philip Slater's 1975 classic \"Blockade\" (Lakeside), the ancestor of Quoridor.")}</p><ol class="bk-rules">${[
    li("Tahta 11 × 14 kare. Her oyuncunun 2 taşı, 9 dikey ve 9 yatay duvarı var.", "An 11 × 14 board. Each player has 2 pawns, 9 vertical and 9 horizontal walls."),
    li("Taşlar kendi başlangıç (ev) karelerinden başlar: tahtanın kenarından dördüncü sıra, dördüncü ve sekizinci sütun.", "Pawns start on their home squares: fourth row from your edge, fourth and eighth columns."),
    li("Sıra sende: bir taşını iki kare ileri, geri ya da yana, veya bir kare çapraz oynat. Çapraz adım, iki adımlık bir dönüştür; iki yoldan biri duvarsız olmalı.", "On your turn move one pawn two squares forward, back or sideways, or one square diagonally. A diagonal is a two-step turn; one of its two ways must be free of walls."),
    li("Yolundaki bir taşın üstünden atlayabilirsin. İki taş aynı karede duramaz; iki kare öndeki kare doluysa bir kare gidebilirsin.", "You may jump over a pawn in your way. Two pawns never share a square; if the square two ahead is taken you may move just one."),
    li("Taşını oynattıktan sonra bir duvar koy (duvarın kaldıysa). Duvar iki karelik bir oluğa girer; duvarlar üst üste binemez, kesişemez ve yerinden oynamaz.", "After moving, place one wall if you have any left. A wall fills a groove two squares long; walls may not overlap or cross and never move again."),
    li("Her taştan her ev karesine en az bir yol hep açık kalmalı, ne kadar dolambaçlı olursa olsun. Bir yolu tamamen kapatan duvar konamaz.", "There must always be at least one open path from every pawn to every home square, however devious. A wall that closes every way is not allowed."),
    li("Rakibin iki ev karesinden birine taşını ilk sokan kazanır. Son hamle bir kare de olabilir. Rakip taş o karede bekliyorsa kaldırılır: evini taşla koruyamazsın.", "The first to move a pawn onto either of the opponent's home squares wins. The winning move may be a single square. An opponent pawn sitting there is removed: you can't guard a home square with a pawn."),
    li("Duvarlar bitince yalnızca taş oynatılır.", "When your walls run out you only move pawns."),
  ].join("")}</ol><p class="hint bk-p">${L("Kaynaklar farklı yazdığında bu kural kâğıdı esas alındı (Wikipedia'daki \"iki taşı da sokmak\" özeti kural kâğıdıyla çelişir).", "Where sources differ, the rule sheet was followed (the Wikipedia summary's \"both pawns\" goal contradicts it).")}</p>`;
}
