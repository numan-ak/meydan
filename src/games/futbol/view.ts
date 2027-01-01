// Five-a-side football (Futbol): the menu and the cup, the screen, the camera, controls, online play, drawing
// and the tactics console.
import { h, hiDpi, segmented } from "../../core/dom";
import { L } from "../../core/i18n";
import { partyPanel, type SeatInfo } from "../../core/party";
import type { Host } from "../../core/shell";
import { sfx } from "../../core/sfx";
import { bump, load, record, save } from "../../core/store";
import { isTouch } from "../../core/touch";
import { evalBar, stats } from "../../core/viz";
import { floatStick } from "../bomber/kit/float";
import { newSeed, seeded } from "../bomber/kit/rng";
import { awayGuard } from "../bomber/kit/away";
import { sideways } from "../bomber/kit/sideways";
import { endCard, ICON } from "../chess/kit";
import { LEVELS, context, newBrains, passEval, runBots, slot, arrive, type Act, type Brain, type Ctx, type Level, type LevelCfg } from "./ai";
import { MX, MY, drawPlayer, shadows, stadium, type Layer } from "./art";
import { groupOf, nextFix, newCup, readCup, report, strength, table, type Cup, type Fix } from "./cup";
import {
  ACC, BOX_D, BOX_W, CIRCLE, DRIBBLE, DT, EV, GOAL_W, HUMAN_SKILL, N, PL, PSTATES, PW, RUN, afterGoal, goalX, newWorld, secondHalf, step,
  type Ev, type Player, type Stats, type World,
} from "./engine";
import { CLUBS, KITS, awayKit, type Kit } from "./kits";
import { applySnap, positions, readInput, readSnap, snapshot, type Input, type Snap } from "./net";
import { aiKeeper, aiKick, dive, newPens, record as pensRecord, runUp, setup as pensSetup, strike, judge, tally, type Pens } from "./pens";
import { drivePilots, moment, newPilot, type Pilot } from "./pilot";
import { fbs } from "./sound";
import "./futbol.css";

type Mode = "ai" | "duo" | "watch" | "cup";
type Role = "solo" | "host" | "guest";
type Btn = "pass" | "sd" | "su" | "sw";
type Cam = "auto" | "close" | "wide" | "full";

const S = 16, M = 2.2;                       // px per metre on a desktop canvas, margin around the pitch (m)
const LWL = (PL + 2 * M) * S, LHL = (PW + 2 * M) * S;
const F = 1.45;                              // players are drawn this much larger than life
const LENS = [60, 90, 150];
const LEVEL_KEYS: Level[] = ["easy", "normal", "hard"];
const ACT_NAME: Record<Act, () => string> = {
  shoot: () => L("Şut", "Shoot"), pass: () => L("Pas", "Pass"), lob: () => L("Havadan", "Lob"), dribble: () => L("Sür", "Dribble"),
  clear: () => L("Uzaklaştır", "Clear"), press: () => L("Baskı", "Press"), tackle: () => L("Müdahale", "Tackle"), slide: () => L("Kayarak", "Slide"),
  mark: () => L("Markaj", "Mark"), cover: () => L("Alan", "Cover"), support: () => L("Destek", "Support"), run: () => L("Koşu", "Run"),
  chase: () => L("Topa koş", "Chase"), receive: () => L("Karşıla", "Receive"), hold: () => L("Pozisyon", "Hold"), keep: () => L("Kaleyi tut", "Guard"),
  dive: () => L("Uçuş", "Dive"), distribute: () => L("Oyuna sok", "Distribute"), rest: () => "—",
};
const ROLE_NAME = { gk: () => L("KL", "GK"), def: () => L("DF", "DF"), mid: () => L("OS", "MF"), fwd: () => L("FV", "FW") };
const STAGE_NAME = { group: () => L("Grup", "Group"), semi: () => L("Yarı final", "Semi-final"), final: () => L("Final", "Final"), done: () => "" };

interface Ring { x: number; y: number; r0: number; r1: number; t: number; max: number; col: string }
interface Bit { x: number; y: number; vx: number; vy: number; t: number; max: number; col: string; rot?: number }
interface Career { p: number; w: number; d: number; l: number; gf: number; ga: number; cups: number; finals: number; streak: number; best: number; big: string }
const newCareer = (): Career => ({ p: 0, w: 0, d: 0, l: 0, gf: 0, ga: 0, cups: 0, finals: 0, streak: 0, best: 0, big: "" });

/** A level between easy (0) and hard (2), blended. */
function cfgAt(x: number): LevelCfg {
  const k = Math.max(0, Math.min(2, x));
  const a = LEVELS[LEVEL_KEYS[Math.floor(Math.min(1.999, k))]], b = LEVELS[LEVEL_KEYS[Math.min(2, Math.floor(Math.min(1.999, k)) + 1)]], t = k - Math.floor(Math.min(1.999, k));
  const m = (p: number, q: number) => p + (q - p) * t;
  return {
    react: m(a.react, b.react), speedK: m(a.speedK, b.speedK), noise: m(a.noise, b.noise), passErr: m(a.passErr, b.passErr), shotErr: m(a.shotErr, b.shotErr),
    skill: { tackle: m(a.skill.tackle, b.skill.tackle), catchV: m(a.skill.catchV, b.skill.catchV), reach: m(a.skill.reach, b.skill.reach) },
    keeperReact: m(a.keeperReact, b.keeperReact), pressers: t < 0.5 ? a.pressers : b.pressers, slide: m(a.slide, b.slide), label: t < 0.5 ? a.label : b.label,
  };
}

/** A little shirt in a kit, for the pickers. */
function shirtSvg(k: Kit, id: string): string {
  const P = "M11 4L15 2Q18 5 21 2L25 4L33 10L29 16L26 14V33H10V14L7 16L3 10Z";
  const pat = {
    plain: "", stripes: `<rect x="12" y="0" width="2.6" height="36"/><rect x="17" y="0" width="2.6" height="36"/><rect x="22" y="0" width="2.6" height="36"/>`,
    hoops: `<rect x="0" y="12" width="36" height="3"/><rect x="0" y="19" width="36" height="3"/><rect x="0" y="26" width="36" height="3"/>`,
    sash: `<path d="M8 4L13 4L30 33L25 33Z"/>`, halves: `<rect x="18" y="0" width="20" height="36"/>`, yoke: `<rect x="0" y="0" width="36" height="9"/>`,
  }[k.pattern];
  return `<svg viewBox="0 0 36 36" aria-hidden="true"><defs><clipPath id="${id}"><path d="${P}"/></clipPath></defs><path d="${P}" fill="${k.col}"/><g clip-path="url(#${id})" fill="${k.alt}">${pat}</g><path d="${P}" fill="none" stroke="${k.trim}" stroke-width="1.3" stroke-linejoin="round" opacity=".85"/></svg>`;
}

export function mount(host: Host): void {
  // ---------- settings ----------
  let mode: Mode = load<Mode>("futbol.mode", "ai");
  if (!["ai", "duo", "watch", "cup"].includes(mode)) mode = "ai";
  let openDuo = false;
  if (/[?&]mod=iki\b/.test(location.hash)) { mode = "duo"; openDuo = true; history.replaceState(null, "", "#/futbol"); }
  let level: Level = load<Level>("futbol.level", "normal");
  if (!LEVEL_KEYS.includes(level)) level = "normal";
  let halfLen = load<number>("futbol.len", 90);
  if (!LENS.includes(halfLen)) halfLen = 90;
  let myKit = load<number>("futbol.kit", 0);
  if (!(myKit >= 0 && myKit < KITS.length)) myKit = 0;
  let cam: Cam = load<Cam>("futbol.cam", "auto");
  if (!["auto", "close", "wide", "full"].includes(cam)) cam = "auto";
  let replays = load<boolean>("futbol.replay", true);
  let showTac = load<boolean>("futbol.tac", !isTouch());
  let showMap = load<boolean>("futbol.map", false);
  let career: Career = { ...newCareer(), ...load<Partial<Career>>("futbol.career", {}) };
  let cup: Cup | null = readCup(load<unknown>("futbol.cup", null));
  let coached = load<boolean>("futbol.coached", false);
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;

  // ---------- state ----------
  let rand = seeded(newSeed());
  let w: World = newWorld(halfLen);
  let brains: Brain[] = newBrains();
  let ctx: Ctx = context(w);
  let pilots: Pilot[] = [];
  let role: Role = "solo";
  let mySeat = 0;
  let humans = [true, false, false, false];
  let acc = 0, finished = false, skipHalf = false, matchNo = 0;
  let demo = false;                 // a bots-only match playing behind the menu
  let kits: [number, number] = [0, 1];
  let names: [string, string] = ["", ""], shorts: [string, string] = ["", ""];
  let oppCfg: LevelCfg = LEVELS.normal, mateCfg: LevelCfg = LEVELS.normal;
  let cupFix = -1;                  // the cup fixture being played
  let pens: Pens | null = null, pensStats: Stats | null = null, pensScore: [number, number] = [0, 0], pensResult: [number, number] | null = null;
  let pCharge = -1, pensDived = false, aiRunAt = 0, banner = "", bannerT = 0;
  const RB = 480, FR = 2 * N * 7 + 3;
  const rbuf = new Float32Array(RB * FR);
  let rN = 0, goalFrame = -1;
  let replay: { from: number; to: number; t: number } | null = null;
  let rings: Ring[] = [], bits: Bit[] = [], trail: { x: number; y: number; z: number }[] = [];
  let flash = 0, flashTeam = 0, shake = 0, flashes = 0;
  const NN = 12;
  const nets = [0, 1].map(() => ({ d: new Float32Array(NN), v: new Float32Array(NN) }));
  let menuPage: "home" | "cup" | "" = "";
  let stadiumLayer: Layer | null = null, stadiumKey = "";
  const cel = new Float32Array(2 * N);
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const kit = (t: number): Kit => KITS[kits[t] ?? 0];
  const col = (t: number) => (t >= 0 && t < 2 ? kit(t).col : "#ffffff");

  // ---------- layout ----------
  const canvas = h("canvas", { class: "arena futbol", role: "img", "aria-label": L("Futbol sahası", "Football pitch") });
  let g = hiDpi(canvas, LWL, LHL);
  const ov = [h("div", { class: "fut-ov fut-ov1" }), h("div", { class: "fut-ov fut-ov2" })];
  const menuEl = h("div", { class: "fut-menu", hidden: true });
  const wrap = h("div", { class: "arena-wrap fut-wrap" }, canvas, ...ov, menuEl);
  const card = endCard(wrap);

  const keyBtn = (cls: string, kids: (Node | string)[], label: string, down: () => void, up?: () => void) => {
    const b = h("button", { class: "ak " + cls, type: "button", "aria-label": label }, ...kids);
    b.addEventListener("pointerdown", (e) => { e.preventDefault(); b.setPointerCapture?.(e.pointerId); b.classList.add("on"); navigator.vibrate?.(8); down(); });
    const rel = () => { if (b.classList.contains("on")) { b.classList.remove("on"); up?.(); } };
    for (const ev of ["pointerup", "pointercancel", "lostpointercapture"] as const) b.addEventListener(ev, rel);
    b.addEventListener("contextmenu", (e) => e.preventDefault());
    return b;
  };
  interface Pad { el: HTMLElement; zone: HTMLElement; pass: HTMLButtonElement; shot: HTMLButtonElement; passSub: HTMLElement; shotSub: HTMLElement; passLbl: HTMLElement; shotLbl: HTMLElement }
  function makePad(i: number): Pad {
    const zone = h("div", { class: "fut-zone" });
    const passLbl = h("b", {}, L("PAS", "PASS")), passSub = h("small", {}, "");
    const shotLbl = h("b", {}, L("ŞUT", "SHOOT")), shotSub = h("small", {}, "");
    const sw = keyBtn("round fut-sw", ["⇄", h("small", {}, L("DEĞİŞ", "SWITCH"))], L("Oyuncu değiştir", "Switch player"), () => press(i, "sw"));
    const pass = keyBtn("round big fut-pass", [passLbl, passSub], L("Pas", "Pass"), () => press(i, "pass"));
    const shot = keyBtn("round big fut-shot", [shotLbl, shotSub], L("Şut", "Shoot"), () => press(i, "sd"), () => press(i, "su"));
    const el = h("div", { class: `ak-pad fut-pad fut-p${i + 1}` }, h("div", { class: "ak-l" }, zone), h("div", { class: "ak-r" }, sw, shot, pass));
    return { el, zone, pass, shot, passSub, shotSub, passLbl, shotLbl };
  }
  const pads = [makePad(0), makePad(1)];
  const colEl = h("div", { class: "arena-col futbol-col sw-col" }, pads[1].el, wrap,
    h("div", { class: "hint" }, h("span", { class: "kbd" }, "← ↑ → ↓"), " / ", h("span", { class: "kbd" }, "WASD"), L(" koş · ", " run · "),
      h("span", { class: "kbd" }, "J"), L(" pas · ", " pass · "), h("span", { class: "kbd" }, "K"), L(" şut (basılı tut) · ", " shoot (hold) · "),
      h("span", { class: "kbd" }, "L"), L(" oyuncu değiştir", " switch player")),
    h("div", { class: "hint fut-duohint" }, L("İki kişi: ", "Two players: "), h("span", { class: "kbd" }, "WASD F G R"), L(" sol takım · ", " left team · "), h("span", { class: "kbd" }, "← ↑ → ↓ J K L"), L(" sağ takım", " right team")),
    pads[0].el);
  host.stage.append(colEl);

  const touchVec: [number, number][] = [[0, 0], [0, 0]];
  const sticks = [0, 1].map((i) => floatStick([pads[i].zone, ov[i]], {
    vec: (x, y) => { touchVec[i] = [x, y]; },
    accept: () => canSteer(i) || w.phase === "half" || !!replay,
    tap: () => { if (replay) endReplay(); else if (w.phase === "half") press(i, "pass"); },
  }));
  sticks.forEach((s, i) => { s.rest(pads[i].zone, L("koş", "run")); s.rest(ov[i], L("koş", "run")); document.body.append(s.el); host.onExit(() => s.el.remove()); });
  // a tap on the pitch skips a replay (mouse / desktop)
  canvas.addEventListener("pointerdown", () => { if (replay) endReplay(); });

  // ---------- controls row ----------
  const menuBtn = h("button", { class: "btn", "data-keep": true, onclick: () => openMenu("home") }, L("Menü", "Menu"));
  const camSeg = segmented<Cam>([["auto", L("Kamera: otomatik", "Camera: auto")], ["close", L("Yakın", "Close")], ["wide", L("Geniş", "Wide")], ["full", L("Tüm saha", "Whole pitch")]], cam, (v) => { cam = v; save("futbol.cam", v); });
  const replaySeg = segmented<string>([["on", L("Gol tekrarı", "Goal replays")], ["off", L("Kapalı", "Off")]], replays ? "on" : "off", (v) => { replays = v === "on"; save("futbol.replay", replays); });
  const levelSeg = segmented<Level>([["easy", L("Kolay", "Easy")], ["normal", L("Normal", "Normal")], ["hard", L("Zor", "Hard")]], level, (v) => { level = v; save("futbol.level", v); });
  const tacSeg = segmented<string>([["on", L("Taktik katmanı", "Tactics layer")], ["off", L("Kapalı", "Off")]], showTac ? "on" : "off", (v) => { showTac = v === "on"; save("futbol.tac", showTac); });
  const mapSeg = segmented<string>([["on", L("Pas haritası", "Pass map")], ["off", L("Kapalı", "Off")]], showMap ? "on" : "off", (v) => { showMap = v === "on"; save("futbol.map", showMap); });
  const newBtn = h("button", { class: "btn pri", "data-keep": true, onclick: () => restartSame() }, L("Yeni maç", "New match"));
  host.controls.append(menuBtn, camSeg, replaySeg, levelSeg, tacSeg, mapSeg, newBtn);
  const sw = sideways(host, { id: "futbol", ratio: LWL / LHL, restart: () => { if (role === "solo") restartSame(); else if (role === "host") party.restart(); }, restartLabel: () => L("Yeni maç", "New match") });

  // ---------- console ----------
  const careerEl = host.section(L("Kariyer", "Career"), "keep");
  const boardBox = host.section(L("Taktik tahtası", "Tactics board"));
  const board = h("canvas", { class: "fut-board" });
  const bg = hiDpi(board, 300, 196);
  boardBox.append(board, h("p", { class: "fut-cap" }, L(
    "Çizgiler her takımın dizilişi: savunma, orta saha ve forvet yuvaları topla birlikte kayar, top kimdeyse öne ya da geriye çekilir. Yeşil kareler top sahibinin oraya atacağı bir pasın değeri: ne kadar parlaksa pas o kadar güvenli ve tehlikeli.",
    "Lines show each team's shape: the defence, midfield and forward slots slide with the ball and step up or drop off with possession. Green cells are what a pass there would be worth to the player on the ball: brighter is safer and more dangerous.")));
  const decEl = host.section(L("Kararlar", "Decisions"));
  const statEl = host.section(L("Maç", "Match"), "keep");

  // ---------- online ----------
  interface Buf { t: number; s: Snap }
  let snaps: Buf[] = [];
  let lastSnap: Snap | null = null;
  let evSeq = 0, evSeen = 0;
  let evBuf: { seq: number; d: number[]; sent: number }[] = [];
  const lastIn: Input[] = [0, 1, 2, 3].map(() => ({ m: [0, 0], pd: 0, sd: 0, su: 0, sw: 0, pw: 60, hs: 0 }));
  const gin = { pd: 0, sd: 0, su: 0, sw: 0, pw: 60 };
  let gCharging = false, gCharge = 0, sentKey = "", sentT = 0, sendT = 0;
  let pred = { id: -1, x: 0, y: 0, vx: 0, vy: 0 };

  const hooks = {
    start(seats: SeatInfo[], me: number, isHost: boolean) {
      role = isHost ? "host" : "guest";
      mySeat = me;
      humans = seats.map((s) => s.human && (s.on || s.seat === me));
      for (let s = 0; s < 4; s++) lastIn[s] = { m: [0, 0], pd: 0, sd: 0, su: 0, sw: 0, pw: 60, hs: 0 };
      Object.assign(gin, { pd: 0, sd: 0, su: 0, sw: 0, pw: 60 });
      snaps = []; lastSnap = null; evSeen = 0; pred.id = -1;
      closeMenu(); demo = false; pens = null; replay = null;
      if (isHost) newMatch("ai");
      else { w = newWorld(halfLen); brains = newBrains(); finished = false; card.hide(); setTeams("online"); host.status(L("Oda sahibinden maç bekleniyor…", "Waiting for the host's match…")); }
      paintControls();
    },
    roster(seats: SeatInfo[]) {
      if (role === "solo") { if (party.active && !party.isHost) hooks.start(seats, party.mySeat, false); return; }
      humans = seats.map((s) => s.human && (s.on || s.seat === mySeat));
      if (role === "host") syncPilots();
    },
    input(seat: number, d: unknown) {
      const i = readInput(d);
      const pl = pilots.find((p) => p.seat === seat);
      if (!i || !pl) return;
      const prev = lastIn[seat];
      if (i.pd < prev.pd || i.sd < prev.sd || i.su < prev.su || i.sw < prev.sw) { lastIn[seat] = i; return; } // the guest reloaded
      pl.mx = i.m[0] / 100; pl.my = i.m[1] / 100;
      if (i.pd > prev.pd) pl.pass = true;
      if (i.sd > prev.sd) pl.sDown = true;
      if (i.su > prev.su) { pl.sUp = true; pl.power = i.pw / 100; }
      if (i.sw > prev.sw) pl.sw = true;
      lastIn[seat] = i;
    },
    state(d: unknown) { receive(d); },
    exit() { role = "solo"; mySeat = 0; paintControls(); openMenu("home"); },
  };
  const party = partyPanel(host, "futbol", hooks, {
    intro: () => L("Deneysel: iki ile dört kişi, her biri kendi telefonunda (1'e 1 ya da 2'ye 2). Oda kur, kodu gönder; boş koltuklarda botlar oynar. Maçı senin tarayıcın yönetir; arkadaşların kendi oyuncusunu hemen sürer ama top ekranlarına biraz gecikmeyle gelir.",
      "Experimental: two to four players, each on their own phone (1 v 1 or 2 v 2). Open a room and send the code; bots play the empty seats. Your browser runs the match; friends steer their own player at once, but the ball reaches their screen with a short delay."),
  });

  function syncPilots() {
    const want = humans.map((hu, s) => (hu ? s : -1)).filter((s) => s >= 0);
    pilots = pilots.filter((p) => want.includes(p.seat));
    for (const s of want) if (!pilots.some((p) => p.seat === s)) pilots.push(newPilot(s, (s % 2) as 0 | 1));
  }

  // ---------- geometry and camera ----------
  const bleedMq = matchMedia("(orientation: landscape) and (max-height: 520px)");
  let bleed = false, cw = LWL, ch = LHL;
  let camX = PL / 2, camY = PW / 2, camZ = S, camSnap = true;
  const myTeam = (): number => role === "guest" || role === "host" ? mySeat % 2 : mode === "ai" || mode === "cup" ? 0 : -1;
  const flipped = () => role === "guest" && mySeat % 2 === 1;
  const fullZ = () => Math.min(cw / (PL + 2 * M), ch / (PW + 2 * M));
  const camMode = (): Exclude<Cam, "auto"> => (demo ? "full" : cam === "auto" ? (bleed ? "wide" : "full") : cam);
  function mat(): [number, number, number, number, number, number] {
    const f = flipped() ? -1 : 1, z = camZ * f;
    return [z, 0, 0, z, cw / 2 - camX * z, ch / 2 - camY * z];
  }
  const toScreen = (x: number, y: number): [number, number] => { const [a, , , d, e, f] = mat(); return [a * x + e, d * y + f]; };
  function fit(force = false) {
    const want = isTouch() && bleedMq.matches;
    const nw = want ? Math.round(innerWidth) : LWL, nh = want ? Math.round(innerHeight) : LHL;
    if (!force && want === bleed && nw === cw && nh === ch) return;
    bleed = want; cw = nw; ch = nh;
    g = hiDpi(canvas, cw, ch);
    colEl.classList.toggle("bleed", bleed);
    document.documentElement.classList.toggle("fut-bleed", bleed);
    camSnap = true;
  }
  host.on("resize", () => fit());
  host.onExit(() => document.documentElement.classList.remove("fut-bleed"));
  fit(true);

  let shakeX = 0, shakeY = 0;
  function updateCam(dt: number) {
    const full = fullZ();
    let tx = PL / 2, ty = PW / 2, tz = full;
    const cm = camMode();
    const b = w.ball;
    if (pens) {
      const gx = goalX(pens.turn);
      tz = Math.max(full * 1.5, Math.min(cw / 22, ch / 14));
      tx = gx + (pens.turn === 0 ? -6 : 6); ty = PW / 2;
    } else if (replay) {
      tz = Math.max(full * 1.35, Math.min(cw / 26, ch / 15)); tx = b.x + b.vx * 0.1; ty = b.y;
    } else if (cm !== "full") {
      const vis = cm === "close" ? 30 : 40;
      tz = Math.max(full, Math.min(cw / vis, ch / 15));
      if (w.phase === "goal" && w.lastGoal.by >= 0) { const p = w.players[w.lastGoal.by]; tx = p.x; ty = p.y; tz *= 1.12; }
      else if (w.phase === "kickoff" || w.phase === "half") { tx = PL / 2; ty = PW / 2; }
      else {
        tx = b.x + Math.max(-5, Math.min(5, b.vx * 0.3)); ty = b.y + Math.max(-3, Math.min(3, b.vy * 0.2));
        const me = marks().find((m) => m.text === L("SEN", "YOU"));
        if (me) { const p = w.players[me.id]; tx += (p.x - tx) * 0.28; ty += (p.y - ty) * 0.28; }
      }
    }
    const k = camSnap ? 1 : 1 - Math.exp(-dt * (pens ? 3 : 3.2));
    camZ += (tz - camZ) * (camSnap ? 1 : 1 - Math.exp(-dt * 2.2));
    const hw = cw / (2 * camZ), hh = ch / (2 * camZ);
    const clampC = (v: number, lo: number, hi: number) => (lo > hi ? (lo + hi) / 2 : Math.max(lo, Math.min(hi, v)));
    tx = clampC(tx, -(M + 2.5) + hw, PL + M + 2.5 - hw);
    ty = clampC(ty, -(M + 1.2) + hh, PW + M + 1.2 - hh);
    camX += (tx - camX) * k; camY += (ty - camY) * k;
    camSnap = false;
  }

  const localDuo = () => role === "solo" && mode === "duo" && !demo;
  function paintControls() {
    const root = document.documentElement;
    root.classList.toggle("fut-duo", localDuo());
    root.classList.toggle("fut-watch", role === "solo" && (mode === "watch" || demo));
    levelSeg.hidden = role !== "host";
    menuBtn.hidden = role !== "solo";
    newBtn.hidden = role !== "solo" || demo;
    sw.restart.hidden = role === "guest" || demo;
    const t0 = localDuo() ? 0 : Math.max(0, myTeam());
    pads[0].el.style.setProperty("--accent", col(t0));
    pads[1].el.style.setProperty("--accent", col(1));
  }
  host.onExit(() => document.documentElement.classList.remove("fut-duo", "fut-watch"));

  // ---------- input ----------
  const keys = new Set<string>();
  function canSteer(i: number): boolean {
    if (menuOpen() || demo) return false;
    if (role !== "solo") return i === 0;
    if (mode === "watch") return false;
    return mode === "duo" || i === 0;
  }
  function keyVec(i: number): [number, number] {
    const duo = localDuo();
    const has = (a: string, b: string) => (duo ? keys.has(i === 0 ? b : a) : keys.has(a) || keys.has(b)) ? 1 : 0;
    let x = has("ArrowRight", "KeyD") - has("ArrowLeft", "KeyA"), y = has("ArrowDown", "KeyS") - has("ArrowUp", "KeyW");
    const n = Math.hypot(x, y);
    if (n > 0) { x /= n; y /= n; }
    return [x, y];
  }
  /** pilot i's stick in world axes, magnitude 0..1 */
  function stickWorld(i: number): [number, number] {
    let [sx, sy] = touchVec[i];
    const kb = keyVec(i);
    if (kb[0] || kb[1]) [sx, sy] = kb;
    const f = flipped() ? -1 : 1;
    return [sx * f, sy * f];
  }
  const KEYS_SOLO: Record<string, [number, "pass" | "shoot" | "sw"]> = { KeyJ: [0, "pass"], KeyK: [0, "shoot"], KeyL: [0, "sw"], Space: [0, "shoot"] };
  const KEYS_DUO: Record<string, [number, "pass" | "shoot" | "sw"]> = { KeyF: [0, "pass"], KeyG: [0, "shoot"], KeyR: [0, "sw"], KeyJ: [1, "pass"], KeyK: [1, "shoot"], KeyL: [1, "sw"] };
  const MOVE = ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "KeyW", "KeyA", "KeyS", "KeyD"];
  host.on("keydown", (e) => {
    const el = e.target as HTMLElement | null;
    if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA")) return;
    if (menuOpen()) return;
    if (MOVE.includes(e.code)) { keys.add(e.code); e.preventDefault(); return; }
    if (replay && (e.code === "Space" || e.code === "Enter" || e.code === "KeyJ" || e.code === "KeyK")) { e.preventDefault(); endReplay(); return; }
    if (e.code === "Space" && w.phase === "half" && role !== "guest") { e.preventDefault(); skipHalf = w.phaseT > 0.6; return; }
    const b = (localDuo() ? KEYS_DUO : KEYS_SOLO)[e.code];
    if (!b) return;
    e.preventDefault();
    if (e.repeat) return;
    press(b[0], b[1] === "shoot" ? "sd" : b[1]);
  });
  host.on("keyup", (e) => {
    keys.delete(e.code);
    const b = (localDuo() ? KEYS_DUO : KEYS_SOLO)[e.code];
    if (b && b[1] === "shoot") press(b[0], "su");
  });
  host.on("blur", () => { keys.clear(); sticks.forEach((s) => s.cancel()); });

  function localPilot(i: number): Pilot | undefined {
    if (role === "solo") return pilots[i];
    if (role === "host") return i === 0 ? pilots.find((p) => p.seat === 0) : undefined;
    return undefined;
  }
  function press(i: number, what: Btn) {
    if (replay) { if (what !== "su") endReplay(); return; }
    if (pens) { pensPress(i, what); return; }
    if (!canSteer(i) && w.phase !== "half") return;
    if (w.phase === "half") { if (role !== "guest" && what !== "su" && w.phaseT > 0.6) skipHalf = true; return; }
    if (role === "guest") {
      if (i !== 0) return;
      if (what === "pass") gin.pd++;
      else if (what === "sd") { gin.sd++; gCharging = true; gCharge = 0; }
      else if (what === "su") { if (!gCharging) return; gin.su++; gin.pw = Math.round(Math.max(0.2, gCharge) * 100); gCharging = false; gCharge = 0; }
      else gin.sw++;
      guestSend(true);
      return;
    }
    const pl = localPilot(i);
    if (!pl) return;
    if (what === "pass") pl.pass = true;
    else if (what === "sd") pl.sDown = true;
    else if (what === "su") pl.sUp = true;
    else pl.sw = true;
  }

  // ---------- teams ----------
  function setTeams(kind: "quick" | "duo" | "watch" | "cup" | "online" | "demo") {
    const kitName = (k: number) => L(...KITS[k].name);
    const short3 = (s: string) => s.replace(/\s.*/, "").slice(0, 3).toLocaleUpperCase();
    if (kind === "cup" && cup && cupFix >= 0) {
      const f = cup.fixtures[cupFix], me = f.a === 0 ? f.a : f.b, them = f.a === 0 ? f.b : f.a;
      kits = [myKit, awayKit(myKit, cup.teams[them].kit)];
      names = [cup.teams[me].name, cup.teams[them].name]; shorts = [cup.teams[me].short, cup.teams[them].short];
      oppCfg = cfgAt(strength(cup, them, f.stage));
      mateCfg = cfgAt(Math.max(1, cup.level));
      return;
    }
    if (kind === "quick") {
      const c = CLUBS[Math.floor(rand() * CLUBS.length)];
      kits = [myKit, awayKit(myKit, c.kit)];
      names = [L("Meydan", "Meydan"), c.name]; shorts = ["MEY", c.short];
    } else if (kind === "duo") {
      kits = [myKit, awayKit(myKit, (myKit + 1) % KITS.length)];
      names = [L("Sol takım", "Left team"), L("Sağ takım", "Right team")]; shorts = [L("SOL", "LFT"), L("SAĞ", "RGT")];
    } else if (kind === "watch" || kind === "demo") {
      const a = Math.floor(rand() * CLUBS.length);
      let b = Math.floor(rand() * (CLUBS.length - 1)); if (b >= a) b++;
      kits = [CLUBS[a].kit, awayKit(CLUBS[a].kit, CLUBS[b].kit)];
      names = [CLUBS[a].name, CLUBS[b].name]; shorts = [CLUBS[a].short, CLUBS[b].short];
    } else {
      // online: the host's kit against the most different one; guests take them from the snapshot
      if (role !== "guest") kits = [myKit, awayKit(myKit, (myKit + 1) % KITS.length)];
      names = [kitName(kits[0]), kitName(kits[1])]; shorts = [short3(names[0]), short3(names[1])];
    }
    oppCfg = LEVELS[level]; mateCfg = LEVELS[level === "easy" ? "normal" : level];
  }
  function ensureStadium() {
    // resolution for the closest the camera gets (replays, penalties), in steps so it isn't redrawn often
    const zMax = Math.max(fullZ() * 1.6, Math.min(cw / 26, ch / 15));
    const q = Math.min(44, Math.max(16, Math.ceil((zMax * dpr) / 8) * 8));
    const key = `${kits[0]},${kits[1]},${q}`;
    if (key === stadiumKey && stadiumLayer) return;
    stadiumKey = key;
    stadiumLayer = stadium([kit(0), kit(1)], q);
  }

  // ---------- match ----------
  const cfgOf = (team: number): LevelCfg => {
    if (role === "solo" && (mode === "ai" || mode === "cup") && !demo) return team === 0 ? mateCfg : oppCfg;
    return LEVELS[level];
  };
  const controlled = (p: Player) => pilots.some((pl) => pl.ctl === p.id);
  const skillOf = (p: Player) => (controlled(p) ? HUMAN_SKILL : cfgOf(p.team).skill);

  /** Starts a match. `m` defaults to the current mode; the cup plays its next fixture. */
  function newMatch(m: Mode = mode, asDemo = false) {
    card.hide();
    demo = asDemo;
    if (!asDemo && role === "solo") { mode = m; save("futbol.mode", m); }
    rand = seeded(newSeed());
    if (role === "solo") {
      if (asDemo) setTeams("demo");
      else if (m === "cup") setTeams("cup");
      else setTeams(m === "ai" ? "quick" : m === "duo" ? "duo" : "watch");
    } else setTeams("online");
    w = newWorld(role === "solo" && asDemo ? 60 : halfLen);
    brains = newBrains();
    ctx = context(w);
    finished = false; skipHalf = false; acc = 0; if (!asDemo) matchNo++;
    pens = null; pensResult = null; replay = null; rN = 0; goalFrame = -1;
    if (role === "solo") pilots = asDemo ? [] : m === "ai" || m === "cup" ? [newPilot(0, 0)] : m === "duo" ? [newPilot(0, 0), newPilot(1, 1)] : [];
    else { pilots = []; syncPilots(); }
    rings = []; bits = []; trail = []; nets.forEach((n) => { n.d.fill(0); n.v.fill(0); }); flash = 0; shake = 0;
    cel.fill(0); camSnap = true;
    ensureStadium();
    paintControls();
    statusLine();
    if (role === "host") sendState();
  }
  function restartSame() {
    if (role !== "solo") return;
    if (mode === "cup") { openMenu("cup"); return; }
    closeMenu();
    newMatch(mode);
  }

  function celebrate() {
    // the scorer wheels away to the corner, arms out; team-mates chase him; the others trudge back
    const lg = w.lastGoal, sc = lg.by >= 0 ? w.players[lg.by] : null;
    const team = lg.team;
    if (!sc) return;
    const flagX = goalX(team) + (team === 0 ? -2.5 : 2.5), flagY = sc.y < PW / 2 ? 2.2 : PW - 2.2;
    for (const p of w.players) {
      if (p.state !== "run") continue;
      if (p.team === team && p.role !== "gk") {
        if (p === sc || sc.team !== team) arrive(p, flagX, flagY, 0.95);
        else arrive(p, sc.x - (team === 0 ? 1.4 : -1.4) + ((p.id % 3) - 1) * 1.1, sc.y + ((p.id % 2) ? 1.1 : -1.1), 1);
      } else if (p.team !== team && p.role !== "gk") arrive(p, PL / 2 + (p.team === 0 ? -6 : 6), PW / 2 + ((p.id % 3) - 1) * 4, 0.3);
    }
  }

  function tick() {
    if (pens) { tickPens(); return; }
    if (role !== "guest") for (let i = 0; i < 2; i++) { const pl = localPilot(i); if (pl) { const [x, y] = stickWorld(i); pl.mx = x; pl.my = y; } }
    ctx = context(w);
    if (w.phase === "play" || w.phase === "kickoff") drivePilots(w, pilots, ctx, rand);
    runBots(w, brains, (p) => !controlled(p), cfgOf, rand, ctx);
    if (w.phase === "goal") celebrate();
    step(w, rand, skillOf);
    for (const e of w.ev) onEvent(e);
    w.ev.length = 0;
    if (w.phase === "play" || (w.phase === "goal" && w.phaseT < 0.9)) recordFrame();
    const canReplay = role === "solo" && replays && !demo && goalFrame >= 0 && rN - goalFrame > 20;
    if (w.phase === "goal" && canReplay && w.phaseT > 2.3) startReplay();
    else if (w.phase === "goal" && !canReplay && w.phaseT > 2.6) afterGoal(w);
    else if (w.phase === "half" && (w.phaseT > 6 || skipHalf)) { skipHalf = false; secondHalf(w); }
    else if (w.phase === "full" && !finished) {
      const f = cup && cupFix >= 0 ? cup.fixtures[cupFix] : null;
      if (role === "solo" && mode === "cup" && f && f.stage !== "group" && w.score[0] === w.score[1] && !pensResult) startPens();
      else finish();
    }
  }

  function onEvent(e: Ev) {
    fx(e);
    if (role === "host") evBuf.push({ seq: ++evSeq, d: [e.k, Math.round(e.x * 10), Math.round(e.y * 10), Math.round(e.v), e.team], sent: 0 });
  }

  // ---------- penalties ----------
  const humanTeam = () => (role === "solo" && mode === "cup" ? 0 : -1);
  function startPens() {
    pensStats = JSON.parse(JSON.stringify(w.stats)) as Stats;
    pensScore = [w.score[0], w.score[1]];
    pens = newPens(rand() < 0.5 ? 0 : 1);
    toast(L("SERİ PENALTILAR", "PENALTY SHOOT-OUT"));
    fbs.whistle();
    prepKick();
  }
  function prepKick() {
    if (!pens) return;
    pensSetup(w, pens);
    pCharge = -1; pensDived = false;
    const kTeam = pens.turn, lvl = kTeam === 0 ? 1.2 : strength(cup!, cup!.fixtures[cupFix].b === 0 ? cup!.fixtures[cupFix].a : cup!.fixtures[cupFix].b, "semi");
    if (kTeam !== humanTeam()) { aiKick(pens, rand, lvl / 2); aiRunAt = 1.1 + rand() * 0.8; }
    if (1 - kTeam !== humanTeam()) aiKeeper(pens, rand, 0.25 + 0.15 * (kTeam === 0 ? oppCfg.skill.reach : 1));
    camSnap = false;
  }
  function pensPress(i: number, what: Btn) {
    if (!pens || i !== 0 || pens.state === "result" || pens.state === "done") return;
    const [, sy] = stickWorld(0);
    if (pens.turn === humanTeam()) {
      if (pens.state !== "aim") return;
      if (what === "sd") pCharge = 0;
      else if (what === "su" && pCharge >= 0) { pens.power = Math.max(0.25, pCharge); pens.err = (rand() - 0.5) * (0.03 + 0.12 * Math.max(0, pens.power - 0.82) * 5); pens.state = "runup"; pCharge = -1; }
      else if (what === "pass") { pens.power = 0.55; pens.err = (rand() - 0.5) * 0.03; pens.state = "runup"; }
    } else if (!pensDived && (what === "pass" || what === "sd")) {
      // the keeper commits to a side; he goes when the ball is struck (at once if it already has been)
      pensDived = true;
      pens.diveY = PW / 2 + Math.max(-1, Math.min(1, sy * 1.4)) * (GOAL_W / 2 + 0.3);
      if (pens.state === "flight") { dive(w, pens, pens.diveY); pens.diveAt = -1; }
    }
  }
  function tickPens() {
    const p = pens!;
    p.t += DT;
    for (const q of w.players) { q.mx = 0; q.my = 0; }
    const human = p.turn === humanTeam();
    if (p.state === "aim") {
      if (human) {
        const [, sy] = stickWorld(0);
        const want = PW / 2 + Math.max(-1, Math.min(1, sy * 1.3)) * (GOAL_W / 2 - 0.25);
        p.aim += (want - p.aim) * 0.2;
        if (pCharge >= 0) pCharge = Math.min(1, pCharge + DT / 0.9);
      } else if (p.t > aiRunAt) { p.state = "runup"; }
    }
    if (p.state === "runup" && runUp(w, p)) {
      strike(w, p);
      fbs.shot();
      if (p.diveY >= 0) p.diveAt = 1 - p.turn !== humanTeam() ? 0.02 + rand() * 0.06 : 0;
    }
    if (p.state === "flight" && p.diveAt >= 0 && p.t >= p.diveAt) { dive(w, p, p.diveY); p.diveAt = -1; }
    // the match clock is stopped (and must not end the "half" again)
    const clock = w.clock, half = w.half;
    w.clock = 0;
    step(w, rand, skillOf);
    w.clock = clock; w.half = half;
    if (w.phase === "full" || w.phase === "half") w.phase = "play";
    for (const e of w.ev) if (e.k !== EV.GOAL && e.k !== EV.WHISTLE) fx(e);
    w.ev.length = 0;
    if (p.state === "flight") {
      const j = judge(w, p);
      if (j !== null) {
        const kickTeam = p.turn;
        pensRecord(p, j);
        w.score = [pensScore[0], pensScore[1]];
        statusLine();
        p.state = p.winner >= 0 ? "done" : "result"; p.t = 0;
        if (j) {
          flash = 1; flashTeam = kickTeam; fbs.roar(); fbs.net();
          if (kickTeam === myTeam()) { sfx.clear(2); navigator.vibrate?.([20, 30, 40]); } else sfx.drop();
        } else { fbs.ooh(); sfx.flag(); }
      }
    } else if (p.state === "result" && p.t > 1.5) prepKick();
    else if (p.state === "done" && p.t > 1.8) {
      pensResult = tally(p);
      w.score = [pensScore[0], pensScore[1]];
      if (pensStats) w.stats = pensStats;
      pens = null;
      w.phase = "full";
      finish();
    }
  }

  // ---------- replays ----------
  function recordFrame() {
    if (role !== "solo" || demo) return;
    const o = (rN % RB) * FR;
    w.players.forEach((p, i) => { const j = o + i * 7; rbuf[j] = p.x; rbuf[j + 1] = p.y; rbuf[j + 2] = p.fx; rbuf[j + 3] = p.fy; rbuf[j + 4] = p.vx; rbuf[j + 5] = p.vy; rbuf[j + 6] = PSTATES.indexOf(p.state); });
    const b = w.ball, j = o + 2 * N * 7;
    rbuf[j] = b.x; rbuf[j + 1] = b.y; rbuf[j + 2] = b.z;
    rN++;
  }
  function startReplay() {
    const from = Math.max(rN - RB + 1, goalFrame - 200), to = rN - 1;
    if (to - from < 40) { afterGoal(w); return; }
    replay = { from, to, t: 0 };
  }
  function endReplay() {
    if (!replay) return;
    replay = null;
    goalFrame = -1;
    if (w.phase === "goal") afterGoal(w);
    camSnap = true;
  }
  function showReplayFrame(dt: number) {
    const r = replay!;
    const f0 = r.from + r.t;
    r.t += dt * 60 * (reduced ? 1 : 0.5);
    if (r.from + r.t > r.to) { endReplay(); return; }
    const fi = Math.floor(f0), k = f0 - fi, a = (fi % RB) * FR, b2 = (Math.min(r.to, fi + 1) % RB) * FR;
    const lerp = (j: number) => rbuf[a + j] + (rbuf[b2 + j] - rbuf[a + j]) * k;
    w.players.forEach((p, i) => {
      const j = i * 7;
      p.x = lerp(j); p.y = lerp(j + 1); p.fx = rbuf[a + j + 2]; p.fy = rbuf[a + j + 3]; p.vx = rbuf[a + j + 4]; p.vy = rbuf[a + j + 5];
      p.state = PSTATES[rbuf[a + j + 6]] ?? "run";
      if (p.state === "dive" || p.state === "slide") { const n = Math.hypot(p.vx, p.vy) || 1; p.dx = p.vx / n; p.dy = p.vy / n; }
    });
    const bj = 2 * N * 7;
    const bx = lerp(bj), by = lerp(bj + 1);
    w.ball.vx = (bx - w.ball.x) / Math.max(1e-3, dt); w.ball.vy = (by - w.ball.y) / Math.max(1e-3, dt);
    w.ball.x = bx; w.ball.y = by; w.ball.z = lerp(bj + 2); w.ball.owner = -1;
  }

  // ---------- full time ----------
  function saveCareer() { save("futbol.career", career); }
  function finish() {
    finished = true;
    if (demo) { newMatch(mode, true); return; }
    const [a, b] = w.score, st = w.stats;
    const pensTxt = pensResult ? ` (${L("pen.", "pens")} ${pensResult[0]}–${pensResult[1]})` : "";
    const sub = `${shorts[0]} ${a} – ${b} ${shorts[1]}${pensTxt} · ${L("Şut", "Shots")} ${st.shots[0]}–${st.shots[1]} · ${L("Topla oynama", "Possession")} ${possPct(0)}% · xG ${st.xg[0].toFixed(1)}–${st.xg[1].toFixed(1)}`;
    const mine = myTeam();
    fbs.fullTime();
    const again = { label: L("Rövanş", "Rematch"), pri: true, onclick: () => (role === "host" ? party.restart() : newMatch(mode)) };
    const toMenu = { label: L("Menü", "Menu"), pri: false, onclick: () => openMenu("home") };
    if (role === "solo" && (mode === "ai" || mode === "cup")) {
      const won = a > b || (a === b && !!pensResult && pensResult[0] > pensResult[1]);
      const lost = a < b || (a === b && !!pensResult && pensResult[0] < pensResult[1]);
      const res = won ? "w" : lost ? "l" : "d";
      bump("futbol", res);
      career.p++; career.gf += a; career.ga += b;
      if (a > b) career.w++; else if (a < b) career.l++; else career.d++;
      career.streak = a > b ? career.streak + 1 : 0; career.best = Math.max(career.best, career.streak);
      const big = career.big ? career.big.split("-").map(Number) : [0, 0];
      if (a - b > big[0] - big[1] || (a - b === big[0] - big[1] && a > big[0] && a > b)) career.big = `${a}-${b}`;
      res === "w" ? sfx.win() : res === "l" ? sfx.lose() : sfx.draw();
      if (mode === "cup" && cup && cupFix >= 0) {
        const f = cup.fixtures[cupFix];
        const ga = f.a === 0 ? a : b, gb = f.a === 0 ? b : a;
        const pp: [number, number] | undefined = pensResult ? (f.a === 0 ? pensResult : [pensResult[1], pensResult[0]]) : undefined;
        const stage = f.stage;
        report(cup, cupFix, ga, gb, pp);
        if (stage === "final") { career.finals++; if (cup.champion === 0) career.cups++; }
        save("futbol.cup", cup);
        saveCareer();
        const champ = cup.stage === "done" && cup.champion === 0;
        const title = champ ? L("Kupa senin!", "The cup is yours!") : won ? L("Kazandın!", "You win!") : lost ? L("Kaybettin", "You lost") : L("Berabere", "A draw");
        card.show({
          title, sub: `${STAGE_NAME[stage]()} · ${sub}`, tone: won ? "good" : lost ? "bad" : "warn", icon: won ? ICON.trophy : lost ? ICON.cross : ICON.even,
          actions: [{ label: L("Kupaya dön", "Back to the cup"), pri: true, onclick: () => openMenu("cup") }],
        });
        if (champ) confetti(0, 160);
      } else {
        saveCareer();
        const acts = [again, toMenu];
        const idx = LEVEL_KEYS.indexOf(level);
        if (res === "w" && idx < 2) acts.splice(1, 0, { label: L("Bir üst seviye", "Next level"), pri: false, onclick: () => { level = LEVEL_KEYS[idx + 1]; save("futbol.level", level); newMatch("ai"); } });
        const r = record("futbol");
        card.show({ title: res === "w" ? L("Kazandın!", "You win!") : res === "l" ? L("Yapay zekâ kazandı", "The AI wins") : L("Berabere", "A draw"), sub: `${sub} · ${L("Rekorun", "Your record")} ${r.w}–${r.d}–${r.l}`, tone: res === "w" ? "good" : res === "l" ? "bad" : "warn", icon: res === "w" ? ICON.trophy : res === "l" ? ICON.cross : ICON.even, actions: acts });
      }
    } else if (mine < 0) {
      sfx.win();
      const title = a === b ? L("Berabere", "A draw") : L(`${names[a > b ? 0 : 1]} kazandı`, `${names[a > b ? 0 : 1]} win`);
      card.show({ title, sub, tone: a === b ? "warn" : "good", icon: a === b ? ICON.even : ICON.trophy, actions: role === "solo" ? [again, toMenu] : [again] });
    } else {
      const my = w.score[mine], th = w.score[1 - mine];
      my > th ? sfx.win() : my < th ? sfx.lose() : sfx.draw();
      card.show({
        title: my > th ? L("Kazandınız!", "You win!") : my < th ? L("Kaybettiniz", "You lost") : L("Berabere", "A draw"),
        sub: role === "guest" ? `${sub} · ${L("Rövanşı oda sahibi başlatır.", "The host starts a rematch.")}` : sub,
        tone: my > th ? "good" : my < th ? "bad" : "warn", icon: my > th ? ICON.trophy : my < th ? ICON.cross : ICON.even, actions: role === "host" ? [again] : [],
      });
    }
    statusLine();
    paintCareer();
  }

  const possPct = (t: number) => { const s = w.stats.poss[0] + w.stats.poss[1]; return s > 0 ? Math.round((w.stats.poss[t] / s) * 100) : 50; };
  const clockText = () => { const left = Math.max(0, Math.ceil(w.halfLen - w.clock)); return `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`; };
  function statusLine() {
    if (demo) { host.status(L("Menü: maçını seç", "Menu: pick your match")); return; }
    const [a, b] = w.score;
    const what = pens ? " · " + L("Penaltılar", "Penalties") : w.phase === "goal" ? " · " + L("GOL!", "GOAL!") : w.phase === "half" ? " · " + L("Devre arası", "Half time") : w.phase === "full" ? " · " + L("Maç bitti", "Full time") : `<span class="fut-clk"> · ${w.half}${L("Y", "H")} ${clockText()}</span>`;
    const mt = myTeam();
    const tone = w.phase === "full" && mt >= 0 ? (w.score[mt] > w.score[1 - mt] ? "good" : w.score[mt] < w.score[1 - mt] ? "bad" : "warn") : "";
    host.status(`<span style="color:${col(0)}">${shorts[0]}</span> <b>${a}</b> – <b>${b}</b> <span style="color:${col(1)}">${shorts[1]}</span>${what}`, tone);
  }

  // ---------- online: host ----------
  function sendState() {
    const list = evBuf.filter((e) => e.sent < 3);
    const ctl = [0, 1, 2, 3].map((s) => pilots.find((p) => p.seat === s)?.ctl ?? -1);
    const chg = [0, 1, 2, 3].map((s) => { const p = pilots.find((q) => q.seat === s); return p && p.charging ? p.charge : 0; });
    party.sendState({ ...snapshot(w, brains, ctl, list.flatMap((e) => e.d), list.length ? list[0].seq : evSeq + 1, chg), kt: [kits[0], kits[1]] });
    list.forEach((e) => e.sent++);
    evBuf = evBuf.filter((e) => e.sent < 3);
  }

  // ---------- online: guest ----------
  function receive(d: unknown) {
    if (role !== "guest") return;
    const s = readSnap(d, 2 * N);
    if (!s) return;
    const kt = (d as { kt?: unknown }).kt;
    if (Array.isArray(kt) && kt.length === 2 && kt.every((k) => Number.isInteger(k) && k >= 0 && k < KITS.length) && (kt[0] !== kits[0] || kt[1] !== kits[1])) {
      kits = [kt[0], kt[1]]; setTeams("online"); ensureStadium(); paintControls();
    }
    if (lastSnap && s.t < lastSnap.t - 100) snaps = []; // a new match
    snaps.push({ t: performance.now(), s });
    if (snaps.length > 24) snaps.shift();
    const wasPhase = w.phase;
    applySnap(w, s, brains);
    halfLen = s.hl;
    for (let j = 0; j * 5 < s.e.length; j++) {
      const seq = s.en + j;
      if (seq <= evSeen) continue;
      evSeen = seq;
      fx({ k: s.e[j * 5], x: s.e[j * 5 + 1] / 10, y: s.e[j * 5 + 2] / 10, v: s.e[j * 5 + 3], team: s.e[j * 5 + 4] });
    }
    if (w.phase === "full" && !finished) finish();
    else if (w.phase !== "full" && finished) { finished = false; card.hide(); }
    if (!lastSnap || wasPhase !== w.phase) statusLine();
    lastSnap = s;
  }
  function guestSend(force = false) {
    const now = performance.now();
    const [x, y] = stickWorld(0);
    const m = [Math.round(x * 100), Math.round(y * 100)];
    const key = `${m[0]},${m[1]},${gin.pd},${gin.sd},${gin.su},${gin.sw}`;
    if (!force && (now - sentT < 40 || (key === sentKey && now - sentT < 300))) return;
    sentKey = key; sentT = now;
    party.sendInput({ m, pd: gin.pd, sd: gin.sd, su: gin.su, sw: gin.sw, pw: gin.pw, hs: gCharging ? 1 : 0 } satisfies Input);
  }
  function guestFrame(dt: number, now: number) {
    guestSend();
    if (gCharging) gCharge = Math.min(1, gCharge + dt / 0.85);
    if (!snaps.length || !lastSnap) return;
    // draw the world ~110 ms in the past, between two snapshots
    const rt = now - 110;
    let a = snaps[0], b = snaps[snaps.length - 1];
    for (let i = 0; i < snaps.length - 1; i++) if (snaps[i].t <= rt && snaps[i + 1].t >= rt) { a = snaps[i]; b = snaps[i + 1]; break; }
    const k = b.t > a.t ? Math.max(0, Math.min(1, (rt - a.t) / (b.t - a.t))) : 1;
    const A = positions(a.s, 2 * N), B = positions(b.s, 2 * N);
    w.players.forEach((p, i) => {
      const jump = Math.hypot(B.px[i] - A.px[i], B.py[i] - A.py[i]) > 4;
      p.x = jump ? B.px[i] : A.px[i] + (B.px[i] - A.px[i]) * k;
      p.y = jump ? B.py[i] : A.py[i] + (B.py[i] - A.py[i]) * k;
    });
    const bj = Math.hypot(B.bx - A.bx, B.by - A.by) > 7;
    w.ball.x = bj ? B.bx : A.bx + (B.bx - A.bx) * k; w.ball.y = bj ? B.by : A.by + (B.by - A.by) * k; w.ball.z = bj ? B.bz : A.bz + (B.bz - A.bz) * k;
    w.ball.vx = lastSnap.b[3] / 10; w.ball.vy = lastSnap.b[4] / 10;
    // my own player runs on my input at once; the host's position pulls it back if they drift apart
    const ctl = lastSnap.ct[mySeat] ?? -1;
    if (ctl >= 0 && (w.phase === "play")) {
      const p = w.players[ctl];
      const Lp = positions(lastSnap, 2 * N);
      const hx = Lp.px[ctl] + p.vx * 0.12, hy = Lp.py[ctl] + p.vy * 0.12;
      if (pred.id !== ctl) pred = { id: ctl, x: hx, y: hy, vx: p.vx, vy: p.vy };
      const [sx, sy] = stickWorld(0);
      const top = (w.ball.owner === ctl ? DRIBBLE : RUN) * (p.state === "run" || p.state === "hold" ? 1 : 0);
      let ax = (sx * top - pred.vx) / dt, ay = (sy * top - pred.vy) / dt;
      const am = Math.hypot(ax, ay);
      if (am > ACC) { ax *= ACC / am; ay *= ACC / am; }
      if (p.state === "run") { pred.vx += ax * dt; pred.vy += ay * dt; } else { pred.vx = p.vx; pred.vy = p.vy; }
      pred.x = Math.max(0.5, Math.min(PL - 0.5, pred.x + pred.vx * dt));
      pred.y = Math.max(0.5, Math.min(PW - 0.5, pred.y + pred.vy * dt));
      const err = Math.hypot(hx - pred.x, hy - pred.y);
      if (err > 3.2) { pred.x = hx; pred.y = hy; }
      else { const c = Math.min(1, dt * (2 + err * 2)); pred.x += (hx - pred.x) * c; pred.y += (hy - pred.y) * c; }
      p.x = pred.x; p.y = pred.y;
      p.vx = pred.vx; p.vy = pred.vy;
      if (Math.hypot(sx, sy) > 0.2) { const n = Math.hypot(sx, sy); p.fx = sx / n; p.fy = sy / n; }
      if (w.ball.owner === ctl) { w.ball.x = p.x + p.fx * 0.9; w.ball.y = p.y + p.fy * 0.9; w.ball.z = 0; }
    } else pred.id = -1;
    if (w.phase === "play" && now - statusT > 500) { statusT = now; statusLine(); }
  }
  let statusT = 0;

  // ---------- effects ----------
  const ring = (x: number, y: number, r1: number, c: string, max = 0.35) => { if (rings.length < 40) rings.push({ x, y, r0: 0.3, r1, t: 0, max, col: c }); };
  const quiet = () => demo && menuOpen();
  const panOf = (x: number) => Math.max(-0.6, Math.min(0.6, ((x - camX) * camZ) / Math.max(200, cw)));
  function confetti(team: number, n: number) {
    if (reduced) return;
    const gx = team === 0 ? PL - 4 : 4;
    for (let i = 0; i < n && bits.length < 260; i++) {
      const a = Math.random() * Math.PI * 2, v = 2 + Math.random() * 7;
      bits.push({ x: gx + (Math.random() - 0.5) * 8, y: PW / 2 + (Math.random() - 0.5) * 14, vx: Math.cos(a) * v, vy: Math.sin(a) * v, t: 0, max: 1.4 + Math.random() * 1.2, col: i % 3 === 2 ? "#ffffff" : i % 2 ? kit(team).col : kit(team).alt, rot: Math.random() * 6 });
    }
  }
  function toast(t: string) { banner = t; bannerT = performance.now(); }
  function fx(e: Ev) {
    if (quiet()) return;
    const mine = myTeam();
    switch (e.k) {
      case EV.KICK: fbs.kick(e.v, panOf(e.x)); ring(e.x, e.y, 1.1, "rgba(255,255,255,.55)"); break;
      case EV.SHOT: fbs.shot(panOf(e.x)); ring(e.x, e.y, 2, "rgba(255,255,255,.8)", 0.45); shake = Math.max(shake, 0.25); if (e.team === mine) navigator.vibrate?.(14); break;
      case EV.BOUNCE: if (e.v > 7) sfx.tick(); break;
      case EV.POST: fbs.post(); fbs.ooh(); ring(e.x, e.y, 1.6, "#ffffff", 0.4); shake = Math.max(shake, 0.5); break;
      case EV.TACKLE:
        sfx.flip();
        for (let i = 0; i < 8; i++) { const a = Math.random() * Math.PI * 2, v = 2 + Math.random() * 4; bits.push({ x: e.x, y: e.y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, t: 0, max: 0.35 + Math.random() * 0.3, col: i % 2 ? "#3c8a52" : "#9fd9a8" }); }
        if (e.team === mine) navigator.vibrate?.(18);
        break;
      case EV.SAVE: sfx.flag(); if (e.v > 14) fbs.ooh(); ring(e.x, e.y, 1.8, kit(e.team)?.gk ?? "#fff", 0.45); break;
      case EV.CATCH: sfx.shift(); break;
      case EV.TOUCH: if (e.v > 9) sfx.shift(); break;
      case EV.NET: { const gI = e.x < PL / 2 ? 0 : 1; const idx = Math.max(0, Math.min(NN - 1, Math.round(((e.y - (PW / 2 - GOAL_W / 2)) / GOAL_W) * (NN - 1)))); nets[gI].v[idx] += Math.min(14, e.v) * 0.9; break; }
      case EV.GOAL: {
        flash = 1; flashTeam = e.team; shake = reduced ? 0 : 1; flashes = 2.4;
        goalFrame = rN;
        const gI = e.team === 0 ? 1 : 0;
        const idx = Math.max(0, Math.min(NN - 1, Math.round(((e.y - (PW / 2 - GOAL_W / 2)) / GOAL_W) * (NN - 1))));
        nets[gI].v[idx] += Math.min(16, e.v) * 0.8;
        fbs.roar(); fbs.net();
        if (mine < 0) sfx.clear(3);
        else if (e.team === mine) { sfx.clear(3); navigator.vibrate?.([30, 40, 60]); }
        else { sfx.drop(); navigator.vibrate?.(60); }
        confetti(e.team, 90);
        statusLine();
        break;
      }
      case EV.WHISTLE: if (e.v === 3) { /* full time: finish() plays it */ } else fbs.whistle(); statusLine(); break;
    }
  }
  function stepNets(dt: number) {
    for (const n of nets) {
      for (let i = 0; i < NN; i++) {
        const lap = (i > 0 ? n.d[i - 1] : 0) + (i < NN - 1 ? n.d[i + 1] : 0) - 2 * n.d[i];
        n.v[i] += (-70 * n.d[i] + 40 * lap - 5 * n.v[i]) * dt;
      }
      for (let i = 0; i < NN; i++) n.d[i] = Math.max(-0.2, Math.min(1.4, n.d[i] + n.v[i] * dt * 0.1));
    }
  }

  // ---------- drawing ----------
  const layer = (lw: number, lh: number, paint: (c: CanvasRenderingContext2D) => void) => {
    const c = document.createElement("canvas");
    c.width = Math.round(lw * dpr); c.height = Math.round(lh * dpr);
    const x = c.getContext("2d")!;
    x.scale(dpr, dpr);
    paint(x);
    return c;
  };
  const glows = new Map<string, HTMLCanvasElement>();
  const glow = (c0: string) => {
    let c = glows.get(c0);
    if (!c) { c = layer(64, 64, (x) => { const gr = x.createRadialGradient(32, 32, 0, 32, 32, 32); gr.addColorStop(0, c0); gr.addColorStop(1, "rgba(0,0,0,0)"); x.fillStyle = gr; x.fillRect(0, 0, 64, 64); }); glows.set(c0, c); }
    return c;
  };
  // the minimap's pitch, drawn once
  const MMW = 132, MMH = 86;
  const mini = layer(MMW, MMH, (c) => {
    c.fillStyle = "rgba(6,14,10,.82)"; c.beginPath(); c.roundRect(0, 0, MMW, MMH, 9); c.fill();
    c.strokeStyle = "rgba(255,255,255,.14)"; c.lineWidth = 1; c.stroke();
    const sx = (MMW - 12) / PL, sy = (MMH - 12) / PW;
    c.strokeStyle = "rgba(220,255,230,.35)";
    c.strokeRect(6, 6, PL * sx, PW * sy);
    c.beginPath(); c.moveTo(6 + (PL / 2) * sx, 6); c.lineTo(6 + (PL / 2) * sx, 6 + PW * sy); c.stroke();
    c.beginPath(); c.arc(6 + (PL / 2) * sx, 6 + (PW / 2) * sy, CIRCLE * sx, 0, Math.PI * 2); c.stroke();
    c.strokeRect(6, 6 + (PW / 2 - BOX_W / 2) * sy, BOX_D * sx, BOX_W * sy); c.strokeRect(6 + (PL - BOX_D) * sx, 6 + (PW / 2 - BOX_W / 2) * sy, BOX_D * sx, BOX_W * sy);
  });

  function setWorld() {
    const [a, b, c, d, e, f] = mat();
    g.setTransform(a * dpr, b * dpr, c * dpr, d * dpr, (e + shakeX) * dpr, (f + shakeY) * dpr);
  }
  function drawNet(side: number) {
    const n = nets[side], x0 = side ? PL : 0, dir = side ? 1 : -1;
    const y0 = PW / 2 - GOAL_W / 2;
    g.strokeStyle = "rgba(230,240,255,.34)"; g.lineWidth = 0.05;
    const back = (i: number) => x0 + dir * (1.6 + n.d[i] * 0.5);
    for (const k of [0.25, 0.5, 0.75, 1]) {
      g.beginPath();
      for (let i = 0; i < NN; i++) { const x = x0 + (back(i) - x0) * k, y = y0 + (GOAL_W * i) / (NN - 1); i ? g.lineTo(x, y) : g.moveTo(x, y); }
      g.stroke();
    }
    for (let i = 0; i < NN; i++) { const y = y0 + (GOAL_W * i) / (NN - 1); g.beginPath(); g.moveTo(x0, y); g.lineTo(back(i), y); g.stroke(); }
  }
  function drawGoalFrame(side: number) {
    const x0 = side ? PL : 0, dir = side ? 1 : -1;
    // the crossbar's shadow and the bar itself, with a highlight; side bars run back to the net
    g.strokeStyle = "rgba(0,0,0,.3)"; g.lineWidth = 0.2; g.lineCap = "round";
    g.beginPath(); g.moveTo(x0 - dir * 0.35, PW / 2 - GOAL_W / 2 + 0.3); g.lineTo(x0 - dir * 0.35, PW / 2 + GOAL_W / 2 + 0.3); g.stroke();
    g.strokeStyle = "rgba(230,240,255,.6)"; g.lineWidth = 0.08;
    g.beginPath(); g.moveTo(x0, PW / 2 - GOAL_W / 2); g.lineTo(x0 + dir * 1.6, PW / 2 - GOAL_W / 2); g.moveTo(x0, PW / 2 + GOAL_W / 2); g.lineTo(x0 + dir * 1.6, PW / 2 + GOAL_W / 2); g.stroke();
    g.strokeStyle = "#f4f7ff"; g.lineWidth = 0.18;
    g.beginPath(); g.moveTo(x0, PW / 2 - GOAL_W / 2); g.lineTo(x0, PW / 2 + GOAL_W / 2); g.stroke();
    g.fillStyle = "#ffffff";
    for (const y of [PW / 2 - GOAL_W / 2, PW / 2 + GOAL_W / 2]) { g.beginPath(); g.arc(x0, y, 0.17, 0, Math.PI * 2); g.fill(); }
  }

  /** Text upright on screen at a world point. */
  function label(txt: string, x: number, y: number, size: number, c: string, dy = 0, bgCol?: string) {
    const [sx, sy] = toScreen(x, y);
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.font = `700 ${size}px ui-monospace, Menlo, monospace`; g.textAlign = "center"; g.textBaseline = "middle";
    if (bgCol) { const tw = g.measureText(txt).width + size * 0.8; g.fillStyle = bgCol; g.beginPath(); g.roundRect(sx - tw / 2, sy + dy - size * 0.72, tw, size * 1.44, size * 0.72); g.fill(); }
    g.fillStyle = c; g.fillText(txt, sx, sy + dy);
  }

  // pass-value map for the player on the ball, refreshed a few times a second
  const MAPX = 16, MAPY = 10;
  let passMap: Float32Array | null = null, passMapT = 0, passMapOwner = -1;
  function refreshPassMap(now: number) {
    const o = w.ball.owner;
    if (o < 0) { passMap = null; passMapOwner = -1; return; }
    if (now - passMapT < 160 && o === passMapOwner && passMap) return;
    passMapT = now; passMapOwner = o;
    const p = w.players[o];
    passMap = new Float32Array(MAPX * MAPY);
    for (let j = 0; j < MAPY; j++) for (let i = 0; i < MAPX; i++) {
      const x = ((i + 0.5) / MAPX) * PL, y = ((j + 0.5) / MAPY) * PW;
      passMap[j * MAPX + i] = Math.hypot(x - p.x, y - p.y) < 2.5 ? NaN : passEval(w, p, null, x, y, false).score;
    }
  }

  interface Mark { id: number; text: string; col: string; charge: number; team: number }
  function marks(): Mark[] {
    const out: Mark[] = [];
    if (role === "guest") {
      if (!lastSnap) return out;
      lastSnap.ct.forEach((id, seat) => { if (id >= 0) out.push({ id, team: seat % 2, text: seat === mySeat ? L("SEN", "YOU") : "P" + (seat + 1), col: seat === mySeat ? "#ffffff" : col(seat % 2), charge: seat === mySeat ? (gCharging ? gCharge : 0) : (lastSnap!.ch[seat] ?? 0) / 100 }); });
      return out;
    }
    if (pens) {
      const ht = humanTeam();
      if (ht >= 0) { const id = pens.turn === ht ? pens.kicker : pens.keeper; out.push({ id, team: ht, text: L("SEN", "YOU"), col: "#ffffff", charge: pCharge > 0 ? pCharge : 0 }); }
      return out;
    }
    for (const pl of pilots) {
      if (pl.ctl < 0) continue;
      const text = role === "host" ? (pl.seat === 0 ? L("SEN", "YOU") : "P" + (pl.seat + 1)) : mode === "duo" ? "P" + (pl.seat + 1) : L("SEN", "YOU");
      out.push({ id: pl.ctl, team: pl.team, text, col: role === "host" && pl.seat !== 0 ? col(pl.team) : mode === "duo" && role === "solo" ? col(pl.team) : "#ffffff", charge: pl.charging ? pl.charge : 0 });
    }
    return out;
  }

  const runPh = new Float32Array(2 * N);
  function draw(now: number, dt: number) {
    const scale = (canvas.clientWidth || cw) / cw;
    const fz = (px: number) => Math.max(px, px * 0.75 / Math.max(0.35, scale), 9.5 / Math.max(0.35, scale));
    shakeX = shakeY = 0;
    if (shake > 0) { shake = Math.max(0, shake - dt * 2.4); shakeX = (Math.random() - 0.5) * 7 * shake; shakeY = (Math.random() - 0.5) * 7 * shake; }
    stepNets(dt);
    updateCam(dt);
    ensureStadium();
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = "#04070a"; g.fillRect(0, 0, cw, ch);
    setWorld();
    g.imageSmoothingEnabled = true;
    if (stadiumLayer) g.drawImage(stadiumLayer.c, -MX, -MY, PL + 2 * MX, PW + 2 * MY);
    // camera flashes in the stands after a goal
    if (flashes > 0 && !reduced) {
      flashes = Math.max(0, flashes - dt);
      g.fillStyle = "#ffffff";
      for (let i = 0; i < 14; i++) {
        if (Math.random() > 0.35 * Math.min(1, flashes)) continue;
        const side = Math.random() < 0.5, x = side ? -MX + Math.random() * (PL + 2 * MX) : Math.random() < 0.5 ? -MX + Math.random() * 4 : PL + MX - Math.random() * 4;
        const y = side ? (Math.random() < 0.5 ? -MY + Math.random() * 3.5 : PW + MY - Math.random() * 3.5) : -M + Math.random() * (PW + 2 * M);
        g.globalAlpha = 0.5 + Math.random() * 0.5; g.fillRect(x, y, 0.22, 0.22);
      }
      g.globalAlpha = 1;
    }
    drawNet(0); drawNet(1);

    const playing = (w.phase === "play" || w.phase === "kickoff") && !pens && !replay;
    // pass map
    if (showMap && playing) {
      refreshPassMap(now);
      if (passMap) {
        const cwm = PL / MAPX, chm = PW / MAPY;
        for (let j = 0; j < MAPY; j++) for (let i = 0; i < MAPX; i++) {
          const v = passMap[j * MAPX + i];
          if (!(v === v)) continue;
          const k = Math.max(-1, Math.min(1, v * 3.2));
          g.fillStyle = k >= 0 ? `rgba(110,255,160,${0.04 + 0.42 * k})` : `rgba(255,80,110,${0.03 + 0.16 * -k})`;
          g.fillRect(i * cwm + 0.08, j * chm + 0.08, cwm - 0.16, chm - 0.16);
        }
      }
    }
    // tactics layer: each team's shape and the bots' targets
    if (showTac && playing) {
      for (const t of [0, 1]) {
        const poss = ctx.poss[t];
        const sl = w.players.filter((p) => p.team === t).map((p) => slot(w, p, poss));
        g.strokeStyle = col(t) + "66"; g.lineWidth = 0.09; g.setLineDash([0.5, 0.45]);
        g.beginPath(); g.moveTo(sl[1].x, sl[1].y); g.lineTo(sl[2].x, sl[2].y); g.lineTo(sl[3].x, sl[3].y); g.lineTo(sl[1].x, sl[1].y); g.moveTo(sl[3].x, sl[3].y); g.lineTo(sl[4].x, sl[4].y); g.stroke();
        g.setLineDash([]);
        g.fillStyle = col(t) + "55";
        for (const s of sl.slice(1)) { g.beginPath(); g.arc(s.x, s.y, 0.28, 0, Math.PI * 2); g.fill(); }
      }
      if (role !== "guest") for (const p of w.players) {
        if (controlled(p)) continue;
        const br = brains[p.id];
        if (!["support", "run", "mark", "cover", "press", "chase", "receive", "dribble", "hold"].includes(br.act)) continue;
        g.strokeStyle = col(p.team) + "70"; g.lineWidth = 0.06; g.setLineDash([0.25, 0.35]);
        g.beginPath(); g.moveTo(p.x, p.y); g.lineTo(br.tx, br.ty); g.stroke(); g.setLineDash([]);
      }
    }
    // pens: the aim marker on the goal line
    if (pens && pens.state === "aim" && pens.turn === humanTeam()) {
      const gx = goalX(pens.turn);
      g.strokeStyle = "#ffd23f"; g.lineWidth = 0.1;
      g.beginPath(); g.arc(gx, pens.aim, 0.45, 0, Math.PI * 2); g.stroke();
      g.beginPath(); g.moveTo(gx - 0.7, pens.aim); g.lineTo(gx + 0.7, pens.aim); g.moveTo(gx, pens.aim - 0.7); g.lineTo(gx, pens.aim + 0.7); g.stroke();
      g.setLineDash([0.3, 0.3]); g.strokeStyle = "rgba(255,210,63,.45)";
      g.beginPath(); g.moveTo(w.ball.x, w.ball.y); g.lineTo(gx, pens.aim); g.stroke(); g.setLineDash([]);
    }

    // players: floodlight shadows, the ball's shadow, then the players themselves
    const b = w.ball;
    shadows(g, w.players, F);
    g.fillStyle = "rgba(0,0,0,.4)";
    g.beginPath(); g.ellipse(b.x + 0.1 + b.z * 0.3, b.y + 0.14 + b.z * 0.4, 0.27, 0.22, 0, 0, Math.PI * 2); g.fill();
    const mk = marks();
    if (b.owner >= 0 && !replay) { const p = w.players[b.owner]; g.drawImage(glow(col(p.team) + "44"), p.x - 2, p.y - 2, 4, 4); }
    for (const m of mk) {
      const p = w.players[m.id];
      g.strokeStyle = m.col; g.lineWidth = 0.11;
      g.beginPath(); g.arc(p.x, p.y, 0.95, 0, Math.PI * 2); g.stroke();
      const a = Math.atan2(p.fy, p.fx);
      g.fillStyle = m.col; g.beginPath(); g.moveTo(p.x + Math.cos(a) * 1.32, p.y + Math.sin(a) * 1.32); g.lineTo(p.x + Math.cos(a + 0.28) * 1.02, p.y + Math.sin(a + 0.28) * 1.02); g.lineTo(p.x + Math.cos(a - 0.28) * 1.02, p.y + Math.sin(a - 0.28) * 1.02); g.fill();
      if (m.charge > 0) { g.strokeStyle = "#ffd23f"; g.lineWidth = 0.2; g.beginPath(); g.arc(p.x, p.y, 1.22, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * m.charge); g.stroke(); }
    }
    const celTeam = w.phase === "goal" ? w.lastGoal.team : -1;
    for (const p of w.players) {
      const sp = Math.hypot(p.vx, p.vy);
      runPh[p.id] += sp * dt * 4.4 * (replay ? 0.5 : 1);
      const target = p.team === celTeam && (p.id === w.lastGoal.by || sp > 2) ? 1 : 0;
      cel[p.id] += (target - cel[p.id]) * Math.min(1, dt * 5);
      drawPlayer(g, p, kit(p.team), { ph: runPh[p.id], k: Math.min(1, sp / 5.5), cel: cel[p.id], sad: celTeam >= 0 && p.team !== celTeam }, F);
    }
    // ball: a trail when it flies, lifted by its height
    const sp = Math.hypot(b.vx, b.vy);
    if (playing || w.phase === "goal" || replay || pens) { trail.push({ x: b.x, y: b.y, z: b.z }); if (trail.length > 10) trail.shift(); }
    if (sp > 9 && b.owner < 0 && trail.length > 2) {
      g.lineCap = "round";
      for (let i = 1; i < trail.length; i++) {
        const k = i / trail.length;
        g.strokeStyle = `rgba(255,255,255,${0.28 * k})`; g.lineWidth = 0.36 * k;
        g.beginPath(); g.moveTo(trail[i - 1].x, trail[i - 1].y - trail[i - 1].z * 0.25); g.lineTo(trail[i].x, trail[i].y - trail[i].z * 0.25); g.stroke();
      }
    }
    const br = 0.34 * (1 + b.z * 0.16);
    const bx = b.x, by = b.y - b.z * 0.25;
    g.drawImage(glow("rgba(255,255,255,.3)"), bx - br * 2.4, by - br * 2.4, br * 4.8, br * 4.8);
    g.fillStyle = "#f7f9ff"; g.beginPath(); g.arc(bx, by, br, 0, Math.PI * 2); g.fill();
    g.fillStyle = "#1b2230";
    const spin = (w.time * sp * 0.9) % (Math.PI * 2);
    for (let i = 0; i < 3; i++) { const a = spin + (i * Math.PI * 2) / 3; g.beginPath(); g.arc(bx + Math.cos(a) * br * 0.5, by + Math.sin(a) * br * 0.5, br * 0.26, 0, Math.PI * 2); g.fill(); }
    g.fillStyle = "rgba(255,255,255,.5)"; g.beginPath(); g.arc(bx - br * 0.35, by - br * 0.35, br * 0.22, 0, Math.PI * 2); g.fill();
    g.strokeStyle = "rgba(0,0,0,.35)"; g.lineWidth = 0.04; g.beginPath(); g.arc(bx, by, br, 0, Math.PI * 2); g.stroke();
    drawGoalFrame(0); drawGoalFrame(1);
    // rings, turf and confetti
    for (const r of rings) {
      r.t += dt;
      const k = r.t / r.max;
      g.globalAlpha = Math.max(0, 1 - k);
      g.strokeStyle = r.col; g.lineWidth = 0.08;
      g.beginPath(); g.arc(r.x, r.y, r.r0 + (r.r1 - r.r0) * Math.sqrt(k), 0, Math.PI * 2); g.stroke();
    }
    g.globalAlpha = 1;
    rings = rings.filter((r) => r.t < r.max);
    for (const q of bits) {
      q.t += dt; q.x += q.vx * dt; q.y += q.vy * dt;
      const drag = q.rot !== undefined ? 0.97 : 0.9;
      q.vx *= drag; q.vy *= drag;
      g.globalAlpha = Math.max(0, 1 - q.t / q.max); g.fillStyle = q.col;
      if (q.rot !== undefined) { q.rot += dt * 7; const s = 0.13 * Math.abs(Math.cos(q.rot)) + 0.03; g.fillRect(q.x - 0.1, q.y - s / 2, 0.2, s); }
      else g.fillRect(q.x - 0.07, q.y - 0.07, 0.14, 0.14);
    }
    g.globalAlpha = 1;
    bits = bits.filter((q) => q.t < q.max);
    // goal flash at the net
    if (flash > 0) {
      flash = Math.max(0, flash - dt * 0.7);
      const gx = flashTeam === 0 ? PL : 0;
      g.globalAlpha = flash * 0.9;
      g.drawImage(glow(col(flashTeam)), gx - 9, PW / 2 - 9, 18, 18);
      g.globalAlpha = 1;
    }

    // ---- screen-space text ----
    const zoomed = camZ > S * 1.15;
    for (const m of mk) { const p = w.players[m.id]; label(m.text, p.x, p.y, fz(10), "#07060f", -(1.3 * camZ + fz(10) * 0.6), m.col); }
    if (showTac && playing && (zoomed || scale > 0.7)) for (const p of w.players) {
      if (mk.some((m) => m.id === p.id) || p.role === "gk") continue;
      label(`${p.num} ${ACT_NAME[brains[p.id].act]().toUpperCase()}`, p.x, p.y, fz(8.5), col(p.team), -(1.2 * camZ + 8), "rgba(5,10,8,.66)");
    }
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    offscreen(mk);
    if (replay) replayHud(fz);
    else if (!menuOpen()) {
      scoreBug(fz);
      if (camMode() !== "full" && !pens && !menuOpen()) minimap(mk);
      if (pens) pensHud(fz);
      phaseCards(now, fz);
    }
    if (banner && now - bannerT < 2200) {
      const k = Math.min(1, (2200 - (now - bannerT)) / 300, (now - bannerT) / 150);
      g.globalAlpha = k; g.font = `800 ${fz(14)}px system-ui, sans-serif`; g.textAlign = "center"; g.textBaseline = "middle";
      const tw = g.measureText(banner).width + 34, y = ch * 0.3;
      g.fillStyle = "rgba(4,8,6,.82)"; g.beginPath(); g.roundRect(cw / 2 - tw / 2, y - fz(14), tw, fz(14) * 2, fz(14)); g.fill();
      g.fillStyle = "#ffd23f"; g.fillText(banner, cw / 2, y);
      g.globalAlpha = 1;
    }
  }

  /** Arrows at the screen edge pointing to your player and the ball when the camera has lost them. */
  function offscreen(mk: Mark[]) {
    const pts: [number, number, string][] = mk.map((m) => [w.players[m.id].x, w.players[m.id].y, m.col]);
    if (!pens) pts.push([w.ball.x, w.ball.y, "#ffffff"]);
    for (const [x, y, c] of pts) {
      const [sx, sy] = toScreen(x, y);
      const pad = 18;
      if (sx > pad && sx < cw - pad && sy > pad && sy < ch - pad) continue;
      const ex = Math.max(pad, Math.min(cw - pad, sx)), ey = Math.max(pad, Math.min(ch - pad, sy));
      const a = Math.atan2(sy - ch / 2, sx - cw / 2);
      g.save(); g.translate(ex, ey); g.rotate(a);
      g.fillStyle = c; g.globalAlpha = 0.9;
      g.beginPath(); g.moveTo(9, 0); g.lineTo(-6, -7); g.lineTo(-3, 0); g.lineTo(-6, 7); g.closePath(); g.fill();
      g.restore(); g.globalAlpha = 1;
    }
  }

  function minimap(mk: Mark[]) {
    const x0 = Math.round(cw / 2 - MMW / 2), y0 = Math.round(ch - MMH - (bleed ? 8 : 10));
    g.globalAlpha = 0.92;
    g.drawImage(mini, x0, y0, MMW, MMH);
    g.save(); g.beginPath(); g.roundRect(x0, y0, MMW, MMH, 9); g.clip();
    const sx = (MMW - 12) / PL, sy = (MMH - 12) / PW;
    const f = flipped();
    const P = (x: number, y: number): [number, number] => f ? [x0 + 6 + (PL - x) * sx, y0 + 6 + (PW - y) * sy] : [x0 + 6 + x * sx, y0 + 6 + y * sy];
    // the camera's view
    const hw = cw / (2 * camZ), hh = ch / (2 * camZ);
    const [vx0, vy0] = P(camX - (f ? -hw : hw), camY - (f ? -hh : hh));
    g.strokeStyle = "rgba(255,255,255,.35)"; g.lineWidth = 1;
    g.strokeRect(vx0, vy0, hw * 2 * sx, hh * 2 * sy);
    for (const p of w.players) {
      const [px, py] = P(p.x, p.y);
      g.fillStyle = p.role === "gk" ? kit(p.team).gk : col(p.team);
      g.beginPath(); g.arc(px, py, mk.some((m) => m.id === p.id) ? 3.6 : 2.6, 0, Math.PI * 2); g.fill();
      if (mk.some((m) => m.id === p.id)) { g.strokeStyle = "#fff"; g.lineWidth = 1.2; g.stroke(); }
    }
    const [bx, by] = P(w.ball.x, w.ball.y);
    g.fillStyle = "#fff"; g.beginPath(); g.arc(bx, by, 2.2, 0, Math.PI * 2); g.fill();
    g.restore();
    g.globalAlpha = 1;
  }

  function scoreBug(fz: (px: number) => number) {
    const fs = fz(bleed ? 13 : 12.5);
    const [a, b] = w.score;
    g.font = `800 ${fs}px ui-monospace, Menlo, monospace`; g.textBaseline = "middle"; g.textAlign = "center";
    const sw0 = g.measureText(shorts[0]).width, sw1 = g.measureText(shorts[1]).width, nw = g.measureText("00").width;
    const chip = fs * 0.62, gap = fs * 0.55, hh = fs * 2;
    const clock = pens ? L("PEN", "PENS") : `${w.half}${L("Y", "H")} ${clockText()}`;
    g.font = `700 ${fs * 0.86}px ui-monospace, Menlo, monospace`;
    const cwid = g.measureText(clock).width;
    const tw = chip * 2 + sw0 + sw1 + nw * 2 + gap * 8 + cwid + 6;
    const x0 = bleed ? Math.round(cw / 2 - tw / 2) : 8, y0 = bleed ? 8 : 6;
    g.fillStyle = "rgba(4,8,6,.84)"; g.beginPath(); g.roundRect(x0, y0, tw, hh, hh / 2); g.fill();
    g.strokeStyle = "rgba(255,255,255,.1)"; g.lineWidth = 1; g.stroke();
    const cy = y0 + hh / 2;
    let x = x0 + gap * 1.3;
    const sh = (t: number) => {
      const k = kit(t);
      g.fillStyle = k.col; g.beginPath(); g.arc(x + chip / 2, cy, chip / 2, 0, Math.PI * 2); g.fill();
      g.strokeStyle = k.alt; g.lineWidth = 1.5; g.stroke();
      x += chip + gap;
    };
    g.font = `800 ${fs}px ui-monospace, Menlo, monospace`;
    sh(0);
    g.fillStyle = "#f4f7ff"; g.fillText(shorts[0], x + sw0 / 2, cy); x += sw0 + gap;
    // the score in a bright box
    const bw = nw * 2 + gap * 2.2;
    g.fillStyle = "#f4f7ff"; g.beginPath(); g.roundRect(x, y0 + 3, bw, hh - 6, (hh - 6) / 2); g.fill();
    g.fillStyle = "#07100b"; g.fillText(`${a}–${b}`, x + bw / 2, cy + 0.5); x += bw + gap;
    g.fillStyle = "#f4f7ff"; g.fillText(shorts[1], x + sw1 / 2, cy); x += sw1 + gap;
    sh(1);
    g.font = `700 ${fs * 0.86}px ui-monospace, Menlo, monospace`;
    g.fillStyle = !pens && w.clock > w.halfLen - 10 && w.phase === "play" ? "#ffd23f" : "rgba(244,247,255,.7)";
    g.fillText(clock, x + cwid / 2, cy);
    if (role === "solo" && mode === "cup" && cup && cupFix >= 0 && !demo) {
      const f = cup.fixtures[cupFix];
      g.font = `700 ${fz(9.5)}px ui-monospace, Menlo, monospace`; g.fillStyle = "rgba(255,210,63,.85)";
      g.fillText((f.stage === "group" ? `${L("GRUP", "GROUP")} · ${L("MAÇ", "MATCHDAY")} ${f.round + 1}` : STAGE_NAME[f.stage]().toLocaleUpperCase()), x0 + tw / 2, y0 + hh + fz(9.5));
    }
  }

  function pensHud(fz: (px: number) => number) {
    const p = pens!;
    const r = 7, gap = 5, n = Math.max(5, p.kicks[0].length, p.kicks[1].length);
    const rowW = n * (2 * r + gap);
    const x0 = cw / 2 - rowW / 2, y0 = (bleed ? 8 : 6) + fz(12.5) * 2 + 12;
    g.fillStyle = "rgba(4,8,6,.8)"; g.beginPath(); g.roundRect(x0 - 50, y0 - 6, rowW + 62, 2 * (2 * r) + 20, 10); g.fill();
    for (const t of [0, 1] as const) {
      const y = y0 + 4 + r + t * (2 * r + 6);
      g.font = `800 ${fz(10)}px ui-monospace, monospace`; g.textAlign = "right"; g.textBaseline = "middle"; g.fillStyle = col(t);
      g.fillText(shorts[t], x0 - 8, y);
      for (let i = 0; i < n; i++) {
        const x = x0 + r + i * (2 * r + gap), k = p.kicks[t][i];
        g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2);
        if (k === undefined) { g.strokeStyle = "rgba(255,255,255,.3)"; g.lineWidth = 1.5; g.stroke(); }
        else { g.fillStyle = k ? "#5fe08a" : "#ff5d6c"; g.fill(); g.fillStyle = "#07100b"; g.font = `900 ${r * 1.4}px system-ui`; g.textAlign = "center"; g.fillText(k ? "✓" : "✕", x, y + 0.5); }
      }
    }
    // what to do
    const ht = humanTeam();
    let tip = "";
    if (p.state === "aim" && p.turn === ht) tip = isTouch() ? L("Sürükle: köşe seç · ŞUT'u basılı tut, bırak", "Drag to pick a corner · hold SHOOT, release") : L("↑ ↓ köşe seç · K basılı tut, bırak", "↑ ↓ pick a corner · hold K, release");
    else if ((p.state === "aim" || p.state === "runup") && 1 - p.turn === ht && !pensDived) tip = isTouch() ? L("Sürükle ve PAS: o yana uç", "Drag and PASS: dive that way") : L("↑ ↓ ve J: o yana uç", "↑ ↓ and J: dive that way");
    else if (p.state === "result" || p.state === "done") tip = p.last ? L("GOL!", "GOAL!") : L("KAÇTI!", "MISSED!");
    if (tip) {
      g.font = `700 ${fz(p.state === "result" || p.state === "done" ? 22 : 12)}px system-ui, sans-serif`; g.textAlign = "center"; g.textBaseline = "middle";
      g.fillStyle = p.state === "result" || p.state === "done" ? (p.last ? "#5fe08a" : "#ff8a95") : "rgba(244,247,255,.9)";
      g.fillText(tip, cw / 2, ch - (bleed ? 30 : 24));
    }
  }

  function replayHud(fz: (px: number) => number) {
    // letterbox bars and a broadcast "replay" tag
    const bar = Math.round(ch * 0.07);
    g.fillStyle = "rgba(0,0,0,.78)"; g.fillRect(0, 0, cw, bar); g.fillRect(0, ch - bar, cw, bar);
    g.font = `800 ${fz(12)}px ui-monospace, monospace`; g.textAlign = "left"; g.textBaseline = "middle";
    const x = bleed ? cw * 0.22 : 14;
    g.fillStyle = "#ff4d5e"; g.beginPath(); g.arc(x, bar / 2, 4.5, 0, Math.PI * 2); g.fill();
    g.fillStyle = "#f4f7ff"; g.fillText(L("TEKRAR", "REPLAY"), x + 11, bar / 2);
    g.textAlign = "right"; g.fillStyle = "rgba(244,247,255,.65)"; g.font = `600 ${fz(11)}px system-ui, sans-serif`;
    g.fillText(isTouch() ? L("geçmek için dokun", "tap to skip") : L("geçmek için Space", "Space to skip"), cw - (bleed ? cw * 0.2 : 14), ch - bar / 2);
  }

  function band(title: string, sub: string, c: string, alpha: number, fz: (px: number) => number, big = 46) {
    const cx = cw / 2, cy = ch / 2;
    g.globalAlpha = alpha;
    const hh = fz(big) * 2.3;
    const gr = g.createLinearGradient(0, cy - hh / 2, 0, cy + hh / 2);
    gr.addColorStop(0, "rgba(4,8,6,0)"); gr.addColorStop(0.25, "rgba(4,8,6,.82)"); gr.addColorStop(0.75, "rgba(4,8,6,.82)"); gr.addColorStop(1, "rgba(4,8,6,0)");
    g.fillStyle = gr; g.fillRect(0, cy - hh / 2, cw, hh);
    g.fillStyle = c; g.fillRect(cx - 40, cy - hh * 0.34, 80, 2);
    g.textAlign = "center"; g.textBaseline = "middle";
    g.font = `900 ${fz(big)}px system-ui, sans-serif`; g.fillStyle = "#f6f8ff"; g.fillText(title, cx, cy - fz(big) * 0.12);
    g.font = `700 ${fz(13)}px ui-monospace, Menlo, monospace`; g.fillStyle = c; g.fillText(sub, cx, cy + fz(big) * 0.68);
    g.globalAlpha = 1;
  }
  function phaseCards(now: number, fz: (px: number) => number) {
    if (menuOpen() || pens) return;
    if (w.phase === "goal") {
      const t = w.phaseT, a = Math.min(1, t / 0.2) * (t > 2.0 ? Math.max(0, (2.35 - t) / 0.35) : 1);
      const lg = w.lastGoal, by = lg.by >= 0 ? w.players[lg.by] : null;
      const own = by && by.team !== lg.team;
      const minute = `${Math.max(1, Math.ceil(((w.half - 1) * w.halfLen + w.clock) / Math.max(1, w.halfLen * 2) * 40))}'`;
      const who = by ? (own ? L(`Kendi kalesine · #${by.num}`, `Own goal · #${by.num}`) : `#${by.num} · ${names[lg.team]}`) : names[Math.max(0, lg.team)];
      band(L("GOL", "GOAL"), `${who.toUpperCase()} ${minute}   ${w.score[0]}–${w.score[1]}`, col(Math.max(0, lg.team)), a, fz, 52 + 8 * Math.max(0, 1 - t * 3));
    } else if (w.phase === "half") {
      const st = w.stats;
      band(L("DEVRE ARASI", "HALF TIME"), `${w.score[0]}–${w.score[1]} · ${L("TOP", "POSS")} ${possPct(0)}–${possPct(1)}% · ${L("ŞUT", "SHOTS")} ${st.shots[0]}–${st.shots[1]}`, "#ffd23f", Math.min(1, w.phaseT / 0.3), fz, 36);
      if (role !== "guest" && w.phaseT > 0.8) {
        g.globalAlpha = 0.55 + 0.3 * Math.sin(now / 300);
        g.font = `600 ${fz(12)}px system-ui, sans-serif`; g.fillStyle = "#e8f6ee"; g.textAlign = "center";
        g.fillText(isTouch() ? L("devam için dokun", "tap to continue") : L("devam için J ya da Space", "J or Space to continue"), cw / 2, ch / 2 + fz(36) * 1.6);
        g.globalAlpha = 1;
      }
    } else if (w.phase === "kickoff" && !pens) {
      const txt = w.half === 2 && w.clock < 0.01 ? L("2. YARI", "2ND HALF") : L("BAŞLAMA", "KICK-OFF");
      g.globalAlpha = Math.max(0, Math.min(1, (0.9 - w.phaseT) / 0.3));
      label(txt, PL / 2, PW / 2, fz(12), "#07060f", -fz(34), "rgba(244,247,255,.92)");
      g.globalAlpha = 1;
    }
    // first match ever: a coach line for the first seconds
    if (!coached && role === "solo" && !demo && (mode === "ai" || mode === "cup") && w.phase !== "goal") {
      const t = w.half === 1 ? w.clock : 99;
      if (t > 9) { coached = true; save("futbol.coached", true); }
      else {
        g.setTransform(dpr, 0, 0, dpr, 0, 0);
        g.globalAlpha = Math.min(1, (9 - t) / 0.6);
        const msg = isTouch() ? L("sol başparmak: sürükle, koş · PAS · ŞUT'u basılı tut, bırak", "left thumb: drag to run · PASS · hold SHOOT, release") : L("yön tuşları koş · J pas · K'yi basılı tut, bırak: şut", "arrows run · J pass · hold K, release: shoot");
        g.font = `700 ${fz(12)}px system-ui, sans-serif`; g.textAlign = "center"; g.textBaseline = "middle";
        const tw = g.measureText(msg).width + 28, y = bleed ? ch * 0.24 : ch - fz(14) * 2.2;
        g.fillStyle = "rgba(4,8,6,.78)"; g.beginPath(); g.roundRect(cw / 2 - tw / 2, y - fz(12) * 1.1, tw, fz(12) * 2.2, fz(12) * 1.1); g.fill();
        g.fillStyle = "#e8f6ee"; g.fillText(msg, cw / 2, y);
        g.globalAlpha = 1;
      }
    }
  }

  // ---------- menu ----------
  const menuOpen = () => menuPage !== "";
  let pick: Mode = mode === "watch" ? "watch" : mode;
  function openMenu(page: "home" | "cup") {
    if (role !== "solo") return;
    card.hide();
    menuPage = page;
    menuEl.hidden = false;
    document.documentElement.classList.add("fut-menuon");
    sw.sheet(false);
    if (!demo) newMatch(mode, true);
    paintMenu();
    paintControls();
  }
  function closeMenu() {
    menuPage = "";
    menuEl.hidden = true;
    document.documentElement.classList.remove("fut-menuon");
  }
  host.onExit(() => document.documentElement.classList.remove("fut-menuon"));
  function start(m: Mode) {
    pick = m;
    if (m === "cup") { openMenu("cup"); return; }
    closeMenu();
    newMatch(m);
  }
  function playCup() {
    if (!cup) return;
    const i = nextFix(cup);
    if (i < 0) return;
    cupFix = i;
    closeMenu();
    newMatch("cup");
  }
  const MODES: [Mode, () => string, () => string, string][] = [
    ["ai", () => L("Hızlı maç", "Quick match"), () => L("Yapay zekâya karşı", "Against the AI"), `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5l4 2.8-1.5 4.7h-5L8 10.3z"/></svg>`],
    ["cup", () => L("Meydan Kupası", "Meydan Cup"), () => L("Grup, yarı final, final", "Groups, semis, final"), `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M7 4h10v5a5 5 0 0 1-10 0z"/><path d="M7 6H4a3 3 0 0 0 3 4M17 6h3a3 3 0 0 1-3 4M12 14v4M8 20h8"/></svg>`],
    ["duo", () => L("İki kişi", "Two players"), () => L("Tek ekranda, karşı karşıya", "One screen, head to head"), `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="8" cy="8" r="3"/><circle cx="16" cy="8" r="3"/><path d="M3 19c0-3 2.5-5 5-5s5 2 5 5M11 19c0-3 2.5-5 5-5s5 2 5 5"/></svg>`],
    ["watch", () => L("YZ'yi izle", "Watch the AI"), () => L("Botlar taktik katmanıyla", "Bots, with the tactics layer"), `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12z"/><circle cx="12" cy="12" r="2.5"/></svg>`],
  ];
  function paintMenu() {
    menuEl.replaceChildren();
    if (menuPage === "home") paintHome();
    else if (menuPage === "cup") paintCupPage();
  }
  function careerLine(): string {
    const c = career;
    if (!c.p) return L("İlk maçına çık: kariyerin burada birikir.", "Play your first match: your career builds up here.");
    return L(`${c.p} maç · ${c.w}G ${c.d}B ${c.l}M · gol ${c.gf}–${c.ga}${c.cups ? ` · ${c.cups} kupa` : ""}`, `${c.p} played · ${c.w}W ${c.d}D ${c.l}L · goals ${c.gf}–${c.ga}${c.cups ? ` · ${c.cups} cup${c.cups > 1 ? "s" : ""}` : ""}`);
  }
  function paintHome() {
    const modes = h("div", { class: "futm-modes", role: "radiogroup", "aria-label": L("Oyun türü", "Game type") });
    for (const [m, title, sub, ico] of MODES) {
      const b = h("button", { class: "futm-mode" + (pick === m ? " on" : ""), type: "button", role: "radio", "aria-checked": String(pick === m), onclick: () => { pick = m; paintMenu(); } },
        h("i", { html: ico }), h("b", {}, title()), h("small", {}, sub()));
      modes.append(b);
    }
    const kitRow = h("div", { class: "futm-kits", role: "radiogroup", "aria-label": L("Formanı seç", "Pick your kit") });
    KITS.forEach((k, i) => kitRow.append(h("button", {
      class: "futm-kit" + (i === myKit ? " on" : ""), type: "button", role: "radio", "aria-checked": String(i === myKit), "aria-label": L(...k.name), title: L(...k.name),
      html: shirtSvg(k, `fbk${i}`), onclick: () => { myKit = i; save("futbol.kit", i); paintMenu(); },
    })));
    const lvl = segmented<Level>([["easy", L("Kolay", "Easy")], ["normal", L("Normal", "Normal")], ["hard", L("Zor", "Hard")]], level, (v) => { (levelSeg.querySelector(`[data-v="${v}"]`) as HTMLButtonElement | null)?.click(); });
    const len = segmented<string>(LENS.map((s) => [String(s), L(`2 × ${s} sn`, `2 × ${s} s`)] as [string, string]), String(halfLen), (v) => { halfLen = Number(v); save("futbol.len", halfLen); });
    const goLabel = pick === "cup" ? (cup && cup.stage !== "done" ? L("Kupaya devam", "Continue the cup") : L("Kupaya başla", "Start the cup")) : pick === "watch" ? L("İzle", "Watch") : L("Maça başla", "Kick off");
    const go = h("button", { class: "btn pri futm-go", type: "button", onclick: () => start(pick) }, goLabel);
    menuEl.append(h("div", { class: "futm-box" },
      h("header", { class: "futm-head" }, h("b", {}, L("FUTBOL", "FOOTBALL")), h("small", {}, L("Beşe beş, kafeste. Rakibi geç, golü at.", "Five-a-side in a cage. Beat your man, score."))),
      h("div", { class: "futm-cols" },
        modes,
        h("div", { class: "futm-side" },
          h("div", { class: "futm-lbl" }, L("Formanı seç", "Your kit"), h("em", {}, L(...KITS[myKit].name))), kitRow,
          pick === "duo" || pick === "watch" ? null : h("div", { class: "futm-lbl" }, L("Zorluk", "Difficulty")), pick === "duo" || pick === "watch" ? null : lvl,
          h("div", { class: "futm-lbl" }, L("Maç süresi", "Match length")), len,
          go)),
      h("p", { class: "futm-career" }, careerLine())));
  }
  function fixRow(f: Fix): HTMLElement {
    const T = cup!.teams;
    const name = (t: number) => h("span", { class: "futm-tn" + (T[t].me ? " me" : "") }, h("i", { style: `background:${KITS[T[t].kit === myKit && !T[t].me ? awayKit(myKit, T[t].kit) : T[t].kit].col}` }), T[t].name);
    const res = f.played ? `${f.ga} – ${f.gb}${f.pa !== undefined ? ` (${f.pa}–${f.pb} p)` : ""}` : "–";
    return h("div", { class: "futm-fix" + (f.played ? "" : " open") }, name(f.a), h("b", {}, res), name(f.b));
  }
  function paintCupPage() {
    if (!cup) { cup = newCup(newSeed(), LEVEL_KEYS.indexOf(level), myKit); save("futbol.cup", cup); }
    const c = cup;
    c.teams[0].kit = myKit;
    const tbl = (gi: number) => {
      const rows = table(c, gi);
      const thead = h("tr", {}, h("th", {}, gi ? L("B Grubu", "Group B") : L("A Grubu", "Group A")), h("th", {}, L("O", "P")), h("th", {}, L("G", "W")), h("th", {}, L("B", "D")), h("th", {}, L("M", "L")), h("th", {}, L("AV", "GD")), h("th", {}, L("P", "Pts")));
      return h("table", { class: "futm-tbl" }, thead, ...rows.map((r, i) => h("tr", { class: (c.teams[r.t].me ? "me " : "") + (i < 2 ? "up" : "") },
        h("td", {}, h("i", { style: `background:${KITS[c.teams[r.t].kit].col}` }), c.teams[r.t].name), h("td", {}, String(r.p)), h("td", {}, String(r.w)), h("td", {}, String(r.d)), h("td", {}, String(r.l)), h("td", {}, (r.gf - r.ga > 0 ? "+" : "") + (r.gf - r.ga)), h("td", {}, h("b", {}, String(r.pts))))));
    };
    const ni = nextFix(c);
    let next: HTMLElement;
    if (ni >= 0) {
      const f = c.fixtures[ni], them = f.a === 0 ? f.b : f.a;
      const stageTxt = f.stage === "group" ? `${L("Grup", "Group")} · ${L("Maç", "Matchday")} ${f.round + 1}/3` : STAGE_NAME[f.stage]();
      next = h("div", { class: "futm-next" },
        h("small", {}, stageTxt),
        h("div", { class: "futm-vs" }, h("span", { html: shirtSvg(KITS[myKit], "fbn0") }), h("b", {}, `${c.teams[0].name}  ${L("–", "v")}  ${c.teams[them].name}`), h("span", { html: shirtSvg(KITS[awayKit(myKit, c.teams[them].kit)], "fbn1") })),
        h("em", {}, f.stage === "group" ? L("İlk iki yarı finale çıkar.", "The top two go through to the semis.") : L("Berabere biterse penaltılar.", "Level at full time: penalties.")),
        h("button", { class: "btn pri futm-go", type: "button", onclick: () => playCup() }, L("Maça çık", "Play the match")));
    } else {
      const champ = c.champion >= 0 ? c.teams[c.champion].name : "";
      next = h("div", { class: "futm-next done" },
        h("b", {}, c.champion === 0 ? L("Şampiyonsun!", "Champions!") : L("Kupa bitti", "Cup over")),
        h("em", {}, c.champion === 0 ? L("Meydan Kupası senin.", "The Meydan Cup is yours.") : champ ? L(`Şampiyon: ${champ}.`, `Winners: ${champ}.`) : L("Elendin.", "You're out.")),
        h("button", { class: "btn pri futm-go", type: "button", onclick: () => { cup = newCup(newSeed(), LEVEL_KEYS.indexOf(level), myKit); save("futbol.cup", cup); paintMenu(); } }, L("Yeni kupa", "New cup")));
    }
    const ko = c.fixtures.filter((f) => f.stage !== "group");
    const mine = c.fixtures.filter((f) => f.stage === "group" && groupOf(f.a) === 0);
    menuEl.append(h("div", { class: "futm-box cup" },
      h("header", { class: "futm-head" }, h("button", { class: "futm-back", type: "button", "aria-label": L("Geri", "Back"), onclick: () => { menuPage = "home"; paintMenu(); } }, "‹"), h("b", {}, L("MEYDAN KUPASI", "MEYDAN CUP")),
        h("small", {}, `${["", L("Kolay", "Easy"), L("Normal", "Normal"), L("Zor", "Hard")][c.level + 1]} · ${c.out && c.stage !== "done" ? L("elendin", "knocked out") : STAGE_NAME[c.stage]() || L("bitti", "finished")}`)),
      h("div", { class: "futm-cols cup" },
        h("div", { class: "futm-tables" }, tbl(0), tbl(1)),
        h("div", { class: "futm-side" }, next,
          h("div", { class: "futm-fixes" }, ...(ko.length ? ko : mine).map(fixRow)),
          c.stage !== "done" && c.fixtures.some((f) => f.played) ? h("button", { class: "futm-link", type: "button", onclick: () => { if (confirm(L("Bu kupa silinsin, yenisi başlasın mı?", "Abandon this cup and start a new one?"))) { cup = newCup(newSeed(), LEVEL_KEYS.indexOf(level), myKit); save("futbol.cup", cup); paintMenu(); } } }, L("Kupayı bırak", "Abandon the cup")) : null))));
  }

  // ---------- console ----------
  function paintCareer() {
    const c = career, r = record("futbol");
    careerEl.innerHTML = stats([
      [L("Maç", "Played"), String(c.p)],
      [L("G – B – M", "W – D – L"), `${c.w} – ${c.d} – ${c.l}`],
      [L("Gol", "Goals"), `${c.gf} – ${c.ga}`],
      [L("En iyi galibiyet", "Biggest win"), c.big ? c.big.replace("-", " – ") : "—"],
      [L("Galibiyet serisi", "Winning run"), `${c.streak} (${L("en iyi", "best")} ${c.best})`],
      [L("Kupa", "Cups"), `${c.cups} / ${c.finals} ${L("final", c.finals === 1 ? "final" : "finals")}`],
      [L("Rekor (tüm seviyeler)", "Record (all levels)"), `${r.w}–${r.d}–${r.l}`],
    ]);
  }
  paintCareer();
  function panel() {
    // tactics board: always the same way round, the left team attacking right
    const BW = 300, BH = 196, m = 8, sx = (BW - 2 * m) / PL, sy = (BH - 2 * m) / PW;
    const X = (x: number) => m + x * sx, Y = (y: number) => m + y * sy;
    bg.setTransform(dpr, 0, 0, dpr, 0, 0);
    bg.fillStyle = "#0b1a12"; bg.fillRect(0, 0, BW, BH);
    bg.fillStyle = "#0f2c1c"; bg.beginPath(); bg.roundRect(m, m, BW - 2 * m, BH - 2 * m, 6); bg.fill();
    bg.strokeStyle = "rgba(235,255,240,.25)"; bg.lineWidth = 1; bg.stroke();
    bg.beginPath(); bg.moveTo(X(PL / 2), Y(0)); bg.lineTo(X(PL / 2), Y(PW)); bg.stroke();
    bg.beginPath(); bg.arc(X(PL / 2), Y(PW / 2), CIRCLE * sx, 0, Math.PI * 2); bg.stroke();
    bg.strokeRect(X(0), Y(PW / 2 - BOX_W / 2), BOX_D * sx, BOX_W * sy); bg.strokeRect(X(PL - BOX_D), Y(PW / 2 - BOX_W / 2), BOX_D * sx, BOX_W * sy);
    refreshPassMap(performance.now());
    if (passMap) {
      const cwm = (BW - 2 * m) / MAPX, chm = (BH - 2 * m) / MAPY;
      for (let j = 0; j < MAPY; j++) for (let i = 0; i < MAPX; i++) {
        const v = passMap[j * MAPX + i];
        if (!(v === v)) continue;
        const k = Math.max(-1, Math.min(1, v * 3.2));
        bg.fillStyle = k >= 0 ? `rgba(110,255,160,${0.05 + 0.55 * k})` : `rgba(255,80,110,${0.04 + 0.2 * -k})`;
        bg.fillRect(m + i * cwm + 1, m + j * chm + 1, cwm - 2, chm - 2);
      }
    }
    for (const t of [0, 1]) {
      const sl = w.players.filter((p) => p.team === t).map((p) => slot(w, p, ctx.poss[t]));
      bg.strokeStyle = col(t) + "aa"; bg.lineWidth = 1.5; bg.setLineDash([4, 3]);
      bg.beginPath(); bg.moveTo(X(sl[1].x), Y(sl[1].y)); bg.lineTo(X(sl[2].x), Y(sl[2].y)); bg.lineTo(X(sl[3].x), Y(sl[3].y)); bg.lineTo(X(sl[1].x), Y(sl[1].y)); bg.moveTo(X(sl[3].x), Y(sl[3].y)); bg.lineTo(X(sl[4].x), Y(sl[4].y)); bg.stroke();
      bg.setLineDash([]);
      for (const s of sl.slice(1)) { bg.strokeStyle = col(t) + "88"; bg.beginPath(); bg.arc(X(s.x), Y(s.y), 3.5, 0, Math.PI * 2); bg.stroke(); }
    }
    for (const p of w.players) {
      bg.fillStyle = p.role === "gk" ? kit(p.team).gk : col(p.team);
      bg.beginPath(); bg.arc(X(p.x), Y(p.y), 4.5, 0, Math.PI * 2); bg.fill();
      if (controlled(p) || (role === "guest" && lastSnap?.ct.includes(p.id))) { bg.strokeStyle = "#fff"; bg.lineWidth = 1.5; bg.beginPath(); bg.arc(X(p.x), Y(p.y), 6.5, 0, Math.PI * 2); bg.stroke(); }
    }
    bg.fillStyle = "#fff"; bg.beginPath(); bg.arc(X(w.ball.x), Y(w.ball.y), 2.6, 0, Math.PI * 2); bg.fill();

    // decisions
    const hum = (p: Player) => controlled(p) || (role === "guest" && !!lastSnap?.ct.includes(p.id));
    const rows: string[] = [];
    for (const t of [0, 1]) {
      rows.push(`<div class="fut-th" style="color:${col(t)}">${names[t]} <small>${cfgName(t)}</small></div>`);
      for (const p of w.players.filter((q) => q.team === t)) {
        const br = brains[p.id];
        const who = `<span class="fut-n" style="--c:${col(t)}">${p.num}<i>${ROLE_NAME[p.role]()}</i></span>`;
        if (hum(p)) { rows.push(`<div class="fut-row">${who}<b class="fut-you">${L("İnsan oyuncu", "Human player")}</b></div>`); continue; }
        const opts = role === "guest" ? [] : br.options.slice(0, 3);
        const hi = Math.max(0.01, ...opts.map((o) => o.score));
        const lo = Math.min(0, ...opts.map((o) => o.score));
        const chips = opts.map((o, i) => {
          const pct = Math.round(((o.score - lo) / Math.max(0.01, hi - lo)) * 100);
          const to = o.to >= 0 && (o.act === "pass" || o.act === "lob" || o.act === "mark") ? `→${w.players[o.to].num}` : "";
          return `<span class="fut-o${i === 0 ? " on" : ""}"><em>${ACT_NAME[o.act]()}${to}</em><u style="width:${Math.max(4, pct)}%"></u><s>${o.score.toFixed(2).replace(/^(-?)0\./, "$1.")}</s></span>`;
        }).join("");
        rows.push(`<div class="fut-row">${who}<b>${ACT_NAME[br.act]()}</b>${chips}</div>`);
      }
    }
    decEl.innerHTML = `<div class="fut-dec">${rows.join("")}</div>`;

    // match stats
    const st = w.stats, pa = (t: number) => (st.passes[t] ? Math.round((st.passOk[t] / st.passes[t]) * 100) + "%" : "—");
    statEl.innerHTML = evalBar((possPct(0) - 50) / 50, `${names[0]} ${L("topla oynama", "possession")}`, names[1]) + stats([
      [L("Skor", "Score"), `${w.score[0]} – ${w.score[1]}`],
      [L("Şut (isabet)", "Shots (on target)"), `${st.shots[0]} (${st.onT[0]}) – ${st.shots[1]} (${st.onT[1]})`],
      [L("Gol beklentisi", "Expected goals"), `${st.xg[0].toFixed(2)} – ${st.xg[1].toFixed(2)}`],
      [L("Pas (tutan)", "Passes (completed)"), `${st.passes[0]} (${pa(0)}) – ${st.passes[1]} (${pa(1)})`],
      [L("Top kapma", "Tackles won"), `${st.tackles[0]} – ${st.tackles[1]}`],
      [L("Kurtarış", "Saves"), `${st.saves[0]} – ${st.saves[1]}`],
    ]);
    // button labels follow the moment
    for (let i = 0; i < 2; i++) {
      const pd = pads[i];
      let mo: "attack" | "support" | "defend" = "attack";
      const pl = localPilot(i);
      if (pens) mo = pens.turn === humanTeam() ? "attack" : "defend";
      else if (pl) mo = moment(w, pl);
      else if (role === "guest" && i === 0 && lastSnap) {
        const ctl = lastSnap.ct[mySeat] ?? -1, b = w.ball, myT = mySeat % 2;
        const t = b.owner >= 0 ? w.players[b.owner].team : -1;
        mo = b.owner === ctl ? "attack" : t === myT ? "support" : t >= 0 ? "defend" : "attack";
      }
      if (pens) { pd.passSub.textContent = mo === "defend" ? L("uç", "dive") : L("plase", "place"); pd.shotSub.textContent = mo === "defend" ? L("uç", "dive") : L("basılı tut", "hold"); }
      else { pd.passSub.textContent = mo === "defend" ? L("müdahale", "tackle") : mo === "support" ? L("iste", "call") : ""; pd.shotSub.textContent = mo === "defend" ? L("kayarak", "slide") : L("basılı tut", "hold"); }
      pd.el.classList.toggle("def", mo === "defend");
    }
  }
  const cfgName = (t: number) => {
    const nm = (c: LevelCfg) => ({ easy: L("kolay", "easy"), normal: L("normal", "normal"), hard: L("zor", "hard") }[c.label as Level] ?? c.label);
    const c = cfgOf(t);
    const humanTeamNow = role === "guest" ? (lastSnap?.ct.some((id, s) => id >= 0 && s % 2 === t) ?? false) : pilots.some((p) => p.team === t);
    return humanTeamNow ? L(`insan + ${nm(c)} botlar`, `human + ${nm(c)} bots`) : L(`${nm(c)} yapay zekâ`, `${nm(c)} AI`);
  };

  // ---------- loop ----------
  let panelT = 0;
  const away = awayGuard(host, () => role === "solo" && !demo && !finished);
  const paused = (now: number) => role === "solo" && (sw.sheetOpen || document.hidden || (card.open && finished) || away.held(now));
  host.loop((dt, now) => {
    if (role === "guest") guestFrame(dt, now);
    else if (replay) { if (!paused(now)) showReplayFrame(dt); }
    else if (!paused(now)) {
      acc = Math.min(acc + dt, DT * 8);
      while (acc >= DT && !replay) { tick(); acc -= DT; }
      if (role === "host" && now - sendT > 66) { sendT = now; sendState(); }
      if (w.phase === "play" && now - statusT > 500) { statusT = now; statusLine(); }
    }
    // the shoot buttons show the charge
    const c0 = pens ? Math.max(0, pCharge) : role === "guest" ? (gCharging ? gCharge : 0) : (localPilot(0)?.charging ? localPilot(0)!.charge : 0);
    pads[0].shot.style.setProperty("--ch", String(c0));
    const c1 = localPilot(1)?.charging ? localPilot(1)!.charge : 0;
    pads[1].shot.style.setProperty("--ch", String(c1));
    draw(now, dt);
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    away.draw(g, cw, ch, now);
    if (now - panelT > 250) { panelT = now; panel(); }
  });
  // Hosting in a background tab: keep the match running for the guests.
  let lastBg = performance.now();
  const bgTimer = window.setInterval(() => {
    const now = performance.now();
    if (!document.hidden || role !== "host") { lastBg = now; return; }
    let left = Math.min(1, (now - lastBg) / 1000);
    lastBg = now;
    while (left > 0) { tick(); left -= DT; }
    sendState();
  }, 66);
  host.onExit(() => clearInterval(bgTimer));
  const warm = () => fbs.warm();
  window.addEventListener("pointerdown", warm, { once: true });
  host.onExit(() => window.removeEventListener("pointerdown", warm));

  // dev builds only: hooks for the UI tests (jump the clock, read the world)
  if (!import.meta.env.PROD) (window as unknown as { __fb?: unknown }).__fb = {
    world: () => w, pens: () => pens, cup: () => cup,
    endHalf: () => { w.clock = w.halfLen + 3; },
    score: (a: number, b: number) => { w.score = [a, b]; },
  };
  paintControls();
  if (!party.active) {
    if (openDuo) { closeMenu(); newMatch("duo"); }
    else openMenu("home");
  }
}
