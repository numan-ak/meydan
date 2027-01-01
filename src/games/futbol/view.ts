// Five-a-side football (Futbol): the menu, line-ups, the cup, training, the screen, the broadcast camera,
// controls, online play, drawing and the tactics console.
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
import { LEVELS, context, humanAim, humanPass, newBrains, passEval, runBots, slot, arrive, type Act, type Brain, type Ctx, type Level, type LevelCfg } from "./ai";
import { HZ, MX, MY0, MY1, STAND_H, STAND_Y, T, drawCage, drawFigure, drawFlags, drawGoal, farStand, ground, shadows, type Cam, type Layer, type Pose } from "./art";
import { groupOf, nextFix, newCup, readCup, report, strength, table, type Cup, type Fix } from "./cup";
import {
  ACC, BOX_D, BOX_W, CIRCLE, DRIBBLE, DT, EV, GOAL_W, HUMAN_SKILL, N, PL, PSTATES, PW, RKINDS, RUN, SPRINT_K, afterGoal, goalX, newWorld, playerOfMatch,
  rating, secondHalf, step, type Ev, type Player, type RKind, type Stats, type World,
} from "./engine";
import { CLUBS, KITS, awayKit, type Kit } from "./kits";
import { NET_V, applySnap, positions, readInput, readSnap, snapshot, type Input, type Snap } from "./net";
import { aiKeeper, aiKick, dive, newPens, record as pensRecord, runUp, setup as pensSetup, strike, judge, tally, type Pens } from "./pens";
import { chipOn, crossing, drivePilots, moment, newPilot, type Pilot } from "./pilot";
import { FORMATION, squad } from "./roster";
import { fbs } from "./sound";
import { DRILLS, park } from "./train";
import "./futbol.css";

type Mode = "ai" | "duo" | "watch" | "cup" | "train";
type Role = "solo" | "host" | "guest";
type Btn = "pd" | "pu" | "sd" | "su" | "sw" | "ld" | "lu";
type Cam3 = "auto" | "close" | "wide" | "full";
type Page = "home" | "cup" | "lineup" | "report" | "";

const S = 16, M = 2.2;                       // px per metre on a desktop canvas, margin around the pitch (m)
const LWL = (PL + 2 * M) * S, LHL = Math.round(((PW + 2 * M) * T + 3.4 * HZ) * S);
const F = 1.22;                              // players are drawn this much larger than life
const LENS = [60, 90, 150];
const LEVEL_KEYS: Level[] = ["easy", "normal", "hard"];
const ACT_NAME: Record<Act, () => string> = {
  shoot: () => L("Şut", "Shoot"), pass: () => L("Pas", "Pass"), lob: () => L("Havadan", "Lob"), dribble: () => L("Sür", "Dribble"),
  clear: () => L("Uzaklaştır", "Clear"), press: () => L("Baskı", "Press"), tackle: () => L("Müdahale", "Tackle"), slide: () => L("Kayarak", "Slide"),
  mark: () => L("Markaj", "Mark"), cover: () => L("Alan", "Cover"), support: () => L("Destek", "Support"), run: () => L("Koşu", "Run"),
  chase: () => L("Topa koş", "Chase"), receive: () => L("Karşıla", "Receive"), hold: () => L("Pozisyon", "Hold"), keep: () => L("Kaleyi tut", "Guard"),
  dive: () => L("Uçuş", "Dive"), distribute: () => L("Oyuna sok", "Distribute"), rest: () => "—", cross: () => L("Orta", "Cross"),
  wall: () => L("Baraj", "Wall"), take: () => L("Kullanır", "Takes it"),
};
const ROLE_NAME = { gk: () => L("KL", "GK"), def: () => L("DF", "DF"), mid: () => L("OS", "MF"), fwd: () => L("FV", "FW") };
const STAGE_NAME = { group: () => L("Grup", "Group"), semi: () => L("Yarı final", "Semi-final"), final: () => L("Final", "Final"), done: () => "" };
const RESTART_NAME: Record<RKind, () => string> = {
  throw: () => L("TAÇ", "THROW-IN"), corner: () => L("KORNER", "CORNER"), goal: () => L("AUT", "GOAL KICK"), free: () => L("FRİKİK", "FREE KICK"), pen: () => L("PENALTI", "PENALTY"),
};

interface Ring { x: number; y: number; r0: number; r1: number; t: number; max: number; col: string }
interface Bit { x: number; y: number; vx: number; vy: number; t: number; max: number; col: string; rot?: number }
interface Career { p: number; w: number; d: number; l: number; gf: number; ga: number; cups: number; finals: number; streak: number; best: number; big: string }
const newCareer = (): Career => ({ p: 0, w: 0, d: 0, l: 0, gf: 0, ga: 0, cups: 0, finals: 0, streak: 0, best: 0, big: "" });
interface Report { names: [string, string]; shorts: [string, string]; kits: [number, number]; squads: [string[], string[]]; score: [number, number]; pens: [number, number] | null; stats: Stats; ratings: number[]; potm: number; pp: World["pp"]; nums: number[] }

/** A level between easy (0) and hard (2), blended. */
function cfgAt(x: number): LevelCfg {
  const k = Math.max(0, Math.min(2, x));
  const a = LEVELS[LEVEL_KEYS[Math.floor(Math.min(1.999, k))]], b = LEVELS[LEVEL_KEYS[Math.min(2, Math.floor(Math.min(1.999, k)) + 1)]], t = k - Math.floor(Math.min(1.999, k));
  const m = (p: number, q: number) => p + (q - p) * t;
  return {
    react: m(a.react, b.react), speedK: m(a.speedK, b.speedK), noise: m(a.noise, b.noise), passErr: m(a.passErr, b.passErr), shotErr: m(a.shotErr, b.shotErr),
    skill: { tackle: m(a.skill.tackle, b.skill.tackle), catchV: m(a.skill.catchV, b.skill.catchV), reach: m(a.skill.reach, b.skill.reach) },
    keeperReact: m(a.keeperReact, b.keeperReact), pressers: t < 0.5 ? a.pressers : b.pressers, slide: m(a.slide, b.slide), label: t < 0.5 ? a.label : b.label, sprint: m(a.sprint, b.sprint),
  };
}

/** A little shirt in a kit, for the pickers. */
function shirtSvg(k: Kit, id: string, num = ""): string {
  const P = "M11 4L15 2Q18 5 21 2L25 4L33 10L29 16L26 14V33H10V14L7 16L3 10Z";
  const pat = {
    plain: "", stripes: `<rect x="12" y="0" width="2.6" height="36"/><rect x="17" y="0" width="2.6" height="36"/><rect x="22" y="0" width="2.6" height="36"/>`,
    hoops: `<rect x="0" y="12" width="36" height="3"/><rect x="0" y="19" width="36" height="3"/><rect x="0" y="26" width="36" height="3"/>`,
    sash: `<path d="M8 4L13 4L30 33L25 33Z"/>`, halves: `<rect x="18" y="0" width="20" height="36"/>`, yoke: `<rect x="0" y="0" width="36" height="9"/>`,
  }[k.pattern];
  const n = num ? `<text x="18" y="25" text-anchor="middle" font-size="11" font-weight="900" font-family="system-ui,sans-serif" fill="${k.ink}">${num}</text>` : "";
  return `<svg viewBox="0 0 36 36" aria-hidden="true"><defs><clipPath id="${id}"><path d="${P}"/></clipPath></defs><path d="${P}" fill="${k.col}"/><g clip-path="url(#${id})" fill="${k.alt}">${pat}</g><path d="${P}" fill="none" stroke="${k.trim}" stroke-width="1.3" stroke-linejoin="round" opacity=".85"/>${n}</svg>`;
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
  let cam: Cam3 = load<Cam3>("futbol.cam", "auto");
  if (!["auto", "close", "wide", "full"].includes(cam)) cam = "auto";
  let rulesOn = load<boolean>("futbol.rules", true) !== false;
  let replays = load<boolean>("futbol.replay", true);
  let showTac = load<boolean>("futbol.tac", !isTouch());
  let showMap = load<boolean>("futbol.map", false);
  let career: Career = { ...newCareer(), ...load<Partial<Career>>("futbol.career", {}) };
  let cup: Cup | null = readCup(load<unknown>("futbol.cup", null));
  let coached = load<boolean>("futbol.coached", false);
  let trained = load<boolean>("futbol.trained", false);
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;

  // ---------- state ----------
  let rand = seeded(newSeed());
  let w: World = newWorld(halfLen, rulesOn);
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
  let squads: [string[], string[]] = [squad("Meydan"), squad("Poyraz")];
  let oppCfg: LevelCfg = LEVELS.normal, mateCfg: LevelCfg = LEVELS.normal;
  let cupFix = -1;                  // the cup fixture being played
  let pens: Pens | null = null, pensStats: Stats | null = null, pensScore: [number, number] = [0, 0], pensResult: [number, number] | null = null;
  let pCharge = -1, pensDived = false, aiRunAt = 0, banner = "", bannerT = 0, bannerCol = "#ffd23f";
  let intro = -1;                   // seconds into the pre-match intro (−1: none)
  let lastReport: Report | null = null;
  const RB = 480, FR = 2 * N * 7 + 3;
  const rbuf = new Float32Array(RB * FR);
  let rN = 0, goalFrame = -1;
  let replay: { from: number; to: number; t: number } | null = null;
  let rings: Ring[] = [], bits: Bit[] = [], trail: { x: number; y: number; z: number }[] = [];
  let flash = 0, flashTeam = 0, shake = 0, flashes = 0;
  const NN = 12;
  const nets = [0, 1].map(() => ({ d: new Float32Array(NN), v: new Float32Array(NN) }));
  let menuPage: Page = "";
  let groundLayer: Layer | null = null, standLayer: Layer | null = null, stadiumKey = "";
  const cel = new Float32Array(2 * N), kickT = new Float32Array(2 * N), headT = new Float32Array(2 * N);
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const kit = (t: number): Kit => KITS[kits[t] ?? 0];
  const col = (t: number) => (t >= 0 && t < 2 ? kit(t).col : "#ffffff");
  /** the teams shown on the line-ups screen, kept for its kick-off (a demo plays behind the menu meanwhile) */
  let picked: { kits: [number, number]; names: [string, string]; shorts: [string, string]; squads: [string[], string[]]; oppCfg: LevelCfg; mateCfg: LevelCfg } | null = null;
  // training
  let train: { i: number; t: number; since: number; ok: number; goalT: number; end: boolean } | null = null;

  // ---------- layout ----------
  const canvas = h("canvas", { class: "arena futbol", role: "img", "aria-label": L("Futbol sahası", "Football pitch") });
  let g = hiDpi(canvas, LWL, LHL);
  const ov = [h("div", { class: "fut-ov fut-ov1" }), h("div", { class: "fut-ov fut-ov2" })];
  const menuEl = h("div", { class: "fut-menu", hidden: true });
  const trainEl = h("div", { class: "fut-train", hidden: true, role: "status", "aria-live": "polite" });
  const wrap = h("div", { class: "arena-wrap fut-wrap" }, canvas, ...ov, trainEl, menuEl);
  const card = endCard(wrap);

  const keyBtn = (cls: string, kids: (Node | string)[], label: string, down: () => void, up?: () => void) => {
    const b = h("button", { class: "ak " + cls, type: "button", "aria-label": label }, ...kids);
    b.addEventListener("pointerdown", (e) => { e.preventDefault(); b.setPointerCapture?.(e.pointerId); b.classList.add("on"); navigator.vibrate?.(8); down(); });
    const rel = () => { if (b.classList.contains("on")) { b.classList.remove("on"); up?.(); } };
    for (const ev of ["pointerup", "pointercancel", "lostpointercapture"] as const) b.addEventListener(ev, rel);
    b.addEventListener("contextmenu", (e) => e.preventDefault());
    return b;
  };
  interface Pad { el: HTMLElement; zone: HTMLElement; pass: HTMLButtonElement; shot: HTMLButtonElement; lob: HTMLButtonElement; passSub: HTMLElement; shotSub: HTMLElement; lobLbl: HTMLElement }
  function makePad(i: number): Pad {
    const zone = h("div", { class: "fut-zone" });
    const passLbl = h("b", {}, L("PAS", "PASS")), passSub = h("small", {}, "");
    const shotLbl = h("b", {}, L("ŞUT", "SHOOT")), shotSub = h("small", {}, "");
    const lobLbl = h("small", {}, L("HAVADAN", "LOB"));
    const sw = keyBtn("round fut-sw", ["⇄", h("small", {}, L("DEĞİŞ", "SWITCH"))], L("Oyuncu değiştir", "Switch player"), () => press(i, "sw"));
    const lob = keyBtn("round fut-lob", ["⤴", lobLbl], L("Havadan pas, orta", "Lofted pass, cross"), () => press(i, "ld"), () => press(i, "lu"));
    const pass = keyBtn("round big fut-pass", [passLbl, passSub], L("Pas", "Pass"), () => press(i, "pd"), () => press(i, "pu"));
    const shot = keyBtn("round big fut-shot", [shotLbl, shotSub], L("Şut", "Shoot"), () => press(i, "sd"), () => press(i, "su"));
    const el = h("div", { class: `ak-pad fut-pad fut-p${i + 1}` }, h("div", { class: "ak-l" }, zone), h("div", { class: "ak-r" }, sw, lob, shot, pass));
    return { el, zone, pass, shot, lob, passSub, shotSub, lobLbl };
  }
  const pads = [makePad(0), makePad(1)];
  const colEl = h("div", { class: "arena-col futbol-col sw-col" }, pads[1].el, wrap,
    h("div", { class: "hint" }, h("span", { class: "kbd" }, "← ↑ → ↓"), " / ", h("span", { class: "kbd" }, "WASD"), L(" koş · ", " run · "),
      h("span", { class: "kbd" }, "Shift"), L(" depar · ", " sprint · "),
      h("span", { class: "kbd" }, "J"), L(" pas (basılı: ara pası) · ", " pass (hold: through ball) · "), h("span", { class: "kbd" }, "I"), L(" havadan/orta · ", " lob/cross · "),
      h("span", { class: "kbd" }, "K"), L(" şut (basılı tut) · ", " shoot (hold) · "), h("span", { class: "kbd" }, "L"), L(" oyuncu değiştir", " switch player")),
    h("div", { class: "hint fut-duohint" }, L("İki kişi: ", "Two players: "), h("span", { class: "kbd" }, "WASD F G T R ⇧"), L(" sol takım · ", " left team · "), h("span", { class: "kbd" }, "← ↑ → ↓ J K I L ⇧"), L(" sağ takım", " right team")),
    pads[0].el);
  host.stage.append(colEl);

  const touchVec: [number, number][] = [[0, 0], [0, 0]];
  const sticks = [0, 1].map((i) => floatStick([pads[i].zone, ov[i]], {
    vec: (x, y) => { touchVec[i] = [x, y]; },
    accept: () => canSteer(i) || w.phase === "half" || !!replay || intro >= 0,
    tap: () => { if (replay) endReplay(); else if (intro >= 0) intro = 99; else if (w.phase === "half") press(i, "pd"); },
  }));
  sticks.forEach((s, i) => { s.rest(pads[i].zone, L("koş", "run")); s.rest(ov[i], L("koş", "run")); document.body.append(s.el); host.onExit(() => s.el.remove()); });
  // a tap on the pitch skips a replay or the intro (mouse / desktop)
  canvas.addEventListener("pointerdown", () => { if (replay) endReplay(); else if (intro >= 0) intro = 99; });

  // ---------- controls row ----------
  const menuBtn = h("button", { class: "btn", "data-keep": true, onclick: () => openMenu("home") }, L("Menü", "Menu"));
  const camSeg = segmented<Cam3>([["auto", L("Kamera: otomatik", "Camera: auto")], ["close", L("Yakın", "Close")], ["wide", L("Geniş", "Wide")], ["full", L("Tüm saha", "Whole pitch")]], cam, (v) => { cam = v; save("futbol.cam", v); });
  const replaySeg = segmented<string>([["on", L("Gol tekrarı", "Goal replays")], ["off", L("Kapalı", "Off")]], replays ? "on" : "off", (v) => { replays = v === "on"; save("futbol.replay", replays); });
  const levelSeg = segmented<Level>([["easy", L("Kolay", "Easy")], ["normal", L("Normal", "Normal")], ["hard", L("Zor", "Hard")]], level, (v) => { level = v; save("futbol.level", v); });
  const rulesSeg = segmented<string>([["on", L("Gerçek kurallar", "Real rules")], ["off", L("Kafes", "Cage")]], rulesOn ? "on" : "off", (v) => { rulesOn = v === "on"; save("futbol.rules", rulesOn); });
  const tacSeg = segmented<string>([["on", L("Taktik katmanı", "Tactics layer")], ["off", L("Kapalı", "Off")]], showTac ? "on" : "off", (v) => { showTac = v === "on"; save("futbol.tac", showTac); });
  const mapSeg = segmented<string>([["on", L("Pas haritası", "Pass map")], ["off", L("Kapalı", "Off")]], showMap ? "on" : "off", (v) => { showMap = v === "on"; save("futbol.map", showMap); });
  const newBtn = h("button", { class: "btn pri", "data-keep": true, onclick: () => restartSame() }, L("Yeni maç", "New match"));
  host.controls.append(menuBtn, camSeg, replaySeg, levelSeg, rulesSeg, tacSeg, mapSeg, newBtn);
  const sw = sideways(host, { id: "futbol", ratio: LWL / LHL, restart: () => { if (role === "solo") restartSame(); else if (role === "host") party.restart(); }, restartLabel: () => L("Yeni maç", "New match") });

  // ---------- console ----------
  const careerEl = host.section(L("Kariyer", "Career"), "keep");
  const boardBox = host.section(L("Taktik tahtası", "Tactics board"));
  const board = h("canvas", { class: "fut-board" });
  const bg = hiDpi(board, 300, 196);
  boardBox.append(board, h("p", { class: "fut-cap" }, L(
    "Çizgiler her takımın dizilişi: savunma, orta saha ve forvet yuvaları topla birlikte kayar, top kimdeyse öne ya da geriye çekilir; topsuzken iki defans aynı hatta, topun gerisinde durur. Yeşil kareler top sahibinin oraya atacağı bir pasın değeri: ne kadar parlaksa pas o kadar güvenli ve tehlikeli.",
    "Lines show each team's shape: the defence, midfield and forward slots slide with the ball and step up or drop off with possession; without the ball the back two hold one line, goal-side of it. Green cells are what a pass there would be worth to the player on the ball: brighter is safer and more dangerous.")));
  const decEl = host.section(L("Kararlar", "Decisions"));
  const statEl = host.section(L("Maç", "Match"), "keep");

  // ---------- online ----------
  interface Buf { t: number; s: Snap }
  let snaps: Buf[] = [];
  let lastSnap: Snap | null = null;
  let evSeq = 0, evSeen = 0;
  let evBuf: { seq: number; d: number[]; sent: number }[] = [];
  const blankIn = (): Input => ({ m: [0, 0], pd: 0, sd: 0, su: 0, sw: 0, pw: 60, hs: 0 });
  const lastIn: Input[] = [0, 1, 2, 3].map(blankIn);
  const gin = { pd: 0, pu: 0, ph: 0, sd: 0, su: 0, sw: 0, lb: 0, pw: 60 };
  let gCharging = false, gCharge = 0, gPassT = -1, sentKey = "", sentT = 0, sendT = 0;
  let pred = { id: -1, x: 0, y: 0, vx: 0, vy: 0 };

  const hooks = {
    start(seats: SeatInfo[], me: number, isHost: boolean) {
      role = isHost ? "host" : "guest";
      mySeat = me;
      humans = seats.map((s) => s.human && (s.on || s.seat === me));
      for (let s = 0; s < 4; s++) lastIn[s] = blankIn();
      Object.assign(gin, { pd: 0, pu: 0, ph: 0, sd: 0, su: 0, sw: 0, lb: 0, pw: 60 });
      snaps = []; lastSnap = null; evSeen = 0; pred.id = -1;
      closeMenu(); demo = false; pens = null; replay = null; train = null; intro = -1; paintTrain();
      if (isHost) newMatch("ai");
      else { w = newWorld(halfLen, rulesOn); brains = newBrains(); finished = false; card.hide(); setTeams("online"); host.status(L("Oda sahibinden maç bekleniyor…", "Waiting for the host's match…")); }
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
      if (i.pd < prev.pd || i.sd < prev.sd || i.su < prev.su || i.sw < prev.sw || (i.pu ?? 0) < (prev.pu ?? 0) || (i.lb ?? 0) < (prev.lb ?? 0)) { lastIn[seat] = i; return; } // the guest reloaded
      pl.mx = i.m[0] / 100; pl.my = i.m[1] / 100;
      if (i.v === 2) {
        if (i.pd > prev.pd) pl.pDown = true;
        if ((i.pu ?? 0) > (prev.pu ?? 0)) { pl.pUp = true; pl.pHeld = (i.ph ?? 0) / 100; }
        if ((i.lb ?? 0) > (prev.lb ?? 0)) pl.lob = true;
        pl.spr = !!i.sp; pl.press2 = !!i.pr;
      } else if (i.pd > prev.pd) pl.pass = true;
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

  // ---------- geometry and the broadcast camera ----------
  const bleedMq = matchMedia("(orientation: landscape) and (max-height: 520px)");
  let bleed = false, cw = LWL, ch = LHL;
  let camX = PL / 2, camY = PW / 2, camZ = S, camSnap = true;
  const myTeam = (): number => role === "guest" || role === "host" ? mySeat % 2 : mode === "ai" || mode === "cup" || !!train ? 0 : -1;
  // a guest on the right-hand team sees the pitch mirrored, so he attacks left to right too
  const flipped = () => role === "guest" && mySeat % 2 === 1;
  const fullZ = () => Math.min(cw / (PL + 2 * M), ch / ((PW + 2 * M) * T + 3.4 * HZ));
  const camMode = (): Exclude<Cam3, "auto"> => (demo ? "full" : cam === "auto" ? (bleed ? "wide" : "full") : cam);
  let sx0 = 0, sy0 = 0; // screen shake
  /** The camera as an affine map: screen x = a·x + e, y = d·y + f − h·height. */
  const C: Cam = { a: S, e: 0, d: S * T, f: 0, h: S * HZ };
  function camUpdate() {
    const fl = flipped() ? -1 : 1;
    C.a = camZ * fl; C.d = camZ * T; C.h = camZ * HZ;
    C.e = cw / 2 - camX * C.a + sx0; C.f = ch / 2 - camY * C.d + sy0;
  }
  const toScreen = (x: number, y: number, z = 0): [number, number] => [C.a * x + C.e, C.d * y + C.f - z * C.h];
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

  function updateCam(dt: number) {
    const full = fullZ();
    let tx = PL / 2, ty = PW / 2 - (3.4 * HZ) / T / 2 + 0.6, tz = full;
    const cm = camMode();
    const b = w.ball;
    const close = (vis: number, depth: number) => Math.max(full, Math.min(cw / vis, ch / (depth * T)));
    let margin = 2.5;
    if (pens) {
      const gx = goalX(pens.turn);
      tz = Math.max(full * 1.6, close(22, 14));
      tx = gx + (pens.turn === 0 ? -6 : 6); ty = PW / 2;
    } else if (replay) {
      tz = Math.max(full * 1.4, close(26, 16)); tx = b.x + b.vx * 0.1; ty = b.y;
    } else if (intro >= 0) {
      const k = Math.min(1, intro / 2.2);
      tz = full * (1.05 + 0.35 * k); tx = PL / 2; ty = PW / 2;
    } else if (cm !== "full" || train) {
      const vis = train ? 34 : cm === "close" ? 30 : 40;
      tz = close(vis, 24);
      const dead = w.phase === "out" || w.phase === "setp";
      if (w.phase === "goal" && w.lastGoal.by >= 0) { const p = w.players[w.lastGoal.by]; tx = p.x; ty = p.y; tz *= 1.12; }
      else if (w.phase === "kickoff" || w.phase === "half") { tx = PL / 2; ty = PW / 2; }
      else if (dead && w.rs.kind === "pen") { const gx = goalX(w.rs.team); tx = gx + (w.rs.team === 0 ? -7 : 7); ty = PW / 2; tz *= 1.15; }
      else if (dead && w.rs.kind === "corner") { tx = w.rs.x + (w.rs.x > PL / 2 ? -2.5 : 2.5); ty = (w.rs.y + PW / 2) / 2; margin = 9; }
      else if (dead && w.rs.kind === "free") { const gx = goalX(w.rs.team); tx = (w.rs.x + gx - (w.rs.team === 0 ? 7 : -7)) / 2; ty = (w.rs.y + PW / 2) / 2; }
      else if (dead) { tx = w.rs.x; ty = w.rs.y + (w.rs.y < PW / 2 ? 5 : -5); }
      else {
        tx = b.x + Math.max(-5, Math.min(5, b.vx * 0.3)); ty = b.y + Math.max(-3, Math.min(3, b.vy * 0.2)) - b.z * 0.3;
        const me = marks().find((m) => m.me);
        if (me) { const p = w.players[me.id]; tx += (p.x - tx) * 0.28; ty += (p.y - ty) * 0.28; }
      }
    }
    const k = camSnap ? 1 : 1 - Math.exp(-dt * (pens ? 3 : 3.2));
    camZ += (tz - camZ) * (camSnap ? 1 : 1 - Math.exp(-dt * 2.2));
    const hw = cw / (2 * camZ), hh = ch / (2 * camZ * T);
    const clampC = (v: number, lo: number, hi: number) => (lo > hi ? (lo + hi) / 2 : Math.max(lo, Math.min(hi, v)));
    tx = clampC(tx, -(M + margin) + hw, PL + M + margin - hw);
    ty = clampC(ty, STAND_Y - (STAND_H * HZ * 0.5) / T + hh, PW + MY1 - 0.6 - hh);
    camX += (tx - camX) * k; camY += (ty - camY) * k;
    camSnap = false;
  }

  const localDuo = () => role === "solo" && mode === "duo" && !demo && !train;
  function paintControls() {
    const root = document.documentElement;
    root.classList.toggle("fut-duo", localDuo());
    root.classList.toggle("fut-watch", role === "solo" && (mode === "watch" || demo) && !train);
    levelSeg.hidden = role !== "host";
    rulesSeg.hidden = role !== "host";
    menuBtn.hidden = role !== "solo";
    newBtn.hidden = role !== "solo" || demo || !!train;
    sw.restart.hidden = role === "guest" || demo || !!train;
    const t0 = localDuo() ? 0 : Math.max(0, myTeam());
    pads[0].el.style.setProperty("--accent", col(t0));
    pads[1].el.style.setProperty("--accent", col(1));
  }
  host.onExit(() => document.documentElement.classList.remove("fut-duo", "fut-watch"));

  // ---------- input ----------
  const keys = new Set<string>();
  const lobHeld = [false, false];
  function canSteer(i: number): boolean {
    if (menuOpen() || demo) return false;
    if (role !== "solo") return i === 0;
    if (train) return i === 0;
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
    return [flipped() ? -sx : sx, sy];
  }
  /** sprinting: Shift, or the thumb stick pushed all the way */
  function sprinting(i: number): boolean {
    const duo = localDuo();
    const shift = duo ? keys.has(i === 0 ? "ShiftLeft" : "ShiftRight") : keys.has("ShiftLeft") || keys.has("ShiftRight");
    return shift || Math.hypot(touchVec[i][0], touchVec[i][1]) > 0.93;
  }
  type KeyAct = "pass" | "shoot" | "sw" | "lob";
  const KEYS_SOLO: Record<string, [number, KeyAct]> = { KeyJ: [0, "pass"], KeyK: [0, "shoot"], KeyL: [0, "sw"], KeyI: [0, "lob"], Space: [0, "shoot"] };
  const KEYS_DUO: Record<string, [number, KeyAct]> = { KeyF: [0, "pass"], KeyG: [0, "shoot"], KeyR: [0, "sw"], KeyT: [0, "lob"], KeyJ: [1, "pass"], KeyK: [1, "shoot"], KeyL: [1, "sw"], KeyI: [1, "lob"] };
  const MOVE = ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "KeyW", "KeyA", "KeyS", "KeyD", "ShiftLeft", "ShiftRight"];
  const DOWN: Record<KeyAct, Btn> = { pass: "pd", shoot: "sd", sw: "sw", lob: "ld" };
  const UP: Partial<Record<KeyAct, Btn>> = { pass: "pu", shoot: "su", lob: "lu" };
  host.on("keydown", (e) => {
    const el = e.target as HTMLElement | null;
    if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA")) return;
    if (menuOpen()) return;
    if (MOVE.includes(e.code)) { keys.add(e.code); e.preventDefault(); return; }
    if ((replay || intro >= 0) && (e.code === "Space" || e.code === "Enter" || e.code === "KeyJ" || e.code === "KeyK")) { e.preventDefault(); if (replay) endReplay(); else intro = 99; return; }
    if (e.code === "Space" && w.phase === "half" && role !== "guest") { e.preventDefault(); skipHalf = w.phaseT > 0.6; return; }
    const b = (localDuo() ? KEYS_DUO : KEYS_SOLO)[e.code];
    if (!b) return;
    e.preventDefault();
    if (e.repeat) return;
    press(b[0], DOWN[b[1]]);
  });
  host.on("keyup", (e) => {
    keys.delete(e.code);
    const b = (localDuo() ? KEYS_DUO : KEYS_SOLO)[e.code];
    const up = b ? UP[b[1]] : undefined;
    if (b && up) press(b[0], up);
  });
  host.on("blur", () => { keys.clear(); sticks.forEach((s) => s.cancel()); lobHeld[0] = lobHeld[1] = false; });

  function localPilot(i: number): Pilot | undefined {
    if (role === "solo") return pilots[i];
    if (role === "host") return i === 0 ? pilots.find((p) => p.seat === 0) : undefined;
    return undefined;
  }
  function press(i: number, what: Btn) {
    if (what === "lu") lobHeld[i] = false;
    if (replay) { if (what === "pd" || what === "sd" || what === "ld") endReplay(); return; }
    if (intro >= 0) { if (what === "pd" || what === "sd") intro = 99; return; }
    if (pens) { pensPress(i, what); return; }
    if (!canSteer(i) && w.phase !== "half") return;
    if (w.phase === "half") { if (role !== "guest" && (what === "pd" || what === "sd") && w.phaseT > 0.6) skipHalf = true; return; }
    if (what === "ld") lobHeld[i] = true;
    if (role === "guest") {
      if (i !== 0) return;
      if (what === "pd") { gin.pd++; gPassT = performance.now(); }
      else if (what === "pu") { gin.pu++; gin.ph = gPassT >= 0 ? Math.round(Math.min(5000, performance.now() - gPassT) / 10) : 0; gPassT = -1; }
      else if (what === "sd") { gin.sd++; gCharging = true; gCharge = 0; }
      else if (what === "su") { if (!gCharging) return; gin.su++; gin.pw = Math.round(Math.max(0.2, gCharge) * 100); gCharging = false; gCharge = 0; }
      else if (what === "ld") gin.lb++;
      else if (what === "sw") gin.sw++;
      else return;
      guestSend(true);
      return;
    }
    const pl = localPilot(i);
    if (!pl) return;
    if (what === "pd") pl.pDown = true;
    else if (what === "pu") pl.pUp = true;
    else if (what === "sd") pl.sDown = true;
    else if (what === "su") pl.sUp = true;
    else if (what === "ld") pl.lob = true;
    else if (what === "sw") pl.sw = true;
  }

  // ---------- teams ----------
  function setTeams(kind: "quick" | "duo" | "watch" | "cup" | "online" | "demo" | "train") {
    const kitName = (k: number) => L(...KITS[k].name);
    const short3 = (s: string) => s.replace(/\s.*/, "").slice(0, 3).toLocaleUpperCase();
    if (kind === "cup" && cup && cupFix >= 0) {
      const f = cup.fixtures[cupFix], me = f.a === 0 ? f.a : f.b, them = f.a === 0 ? f.b : f.a;
      kits = [myKit, awayKit(myKit, cup.teams[them].kit)];
      names = [cup.teams[me].name, cup.teams[them].name]; shorts = [cup.teams[me].short, cup.teams[them].short];
      squads = [squad(names[0]), squad(names[1])];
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
    } else if (kind === "train") {
      kits = [myKit, awayKit(myKit, (myKit + 3) % KITS.length)];
      names = [L("Meydan", "Meydan"), L("Antrenman", "Training")]; shorts = ["MEY", L("ANT", "TRN")];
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
    squads = [squad(names[0] + (kind === "duo" || kind === "online" ? "1" : "")), squad(names[1] + (kind === "duo" || kind === "online" ? "2" : ""))];
    oppCfg = LEVELS[level]; mateCfg = LEVELS[level === "easy" ? "normal" : level];
  }
  function ensureStadium() {
    // resolution for the closest the camera gets (replays, penalties), in steps so it isn't redrawn often;
    // capped so the two layers stay within a few megapixels on any phone
    const zMax = Math.max(fullZ() * 1.7, Math.min(cw / 22, ch / (14 * T)));
    let q = Math.min(44, Math.max(14, Math.ceil((zMax * dpr) / 8) * 8));
    while (q > 14 && (PL + 2 * MX) * q > 2800) q -= 2;
    const key = `${kits[0]},${kits[1]},${q},${w.rules ? 1 : 0}`;
    if (key === stadiumKey && groundLayer) return;
    stadiumKey = key;
    groundLayer = ground([kit(0), kit(1)], q, !w.rules);
    standLayer = farStand([kit(0), kit(1)], q);
  }

  // ---------- match ----------
  const cfgOf = (team: number): LevelCfg => {
    if (role === "solo" && (mode === "ai" || mode === "cup") && !demo) return team === 0 ? mateCfg : oppCfg;
    return LEVELS[level];
  };
  const controlled = (p: Player) => pilots.some((pl) => pl.ctl === p.id);
  const skillOf = (p: Player) => (controlled(p) ? HUMAN_SKILL : cfgOf(p.team).skill);

  /** Starts a match. `m` defaults to the current mode; the cup plays its next fixture. */
  function newMatch(m: Mode = mode, asDemo = false, keepTeams = false) {
    card.hide();
    demo = asDemo;
    train = null; paintTrain();
    if (!asDemo && role === "solo" && m !== "train") { mode = m; save("futbol.mode", m); }
    rand = seeded(newSeed());
    if (keepTeams && role === "solo" && picked) ({ kits, names, shorts, squads, oppCfg, mateCfg } = picked);
    else if (role === "solo") {
      if (asDemo) setTeams("demo");
      else if (m === "cup") setTeams("cup");
      else setTeams(m === "ai" ? "quick" : m === "duo" ? "duo" : "watch");
    } else setTeams("online");
    w = newWorld(role === "solo" && asDemo ? 60 : halfLen, rulesOn);
    brains = newBrains();
    ctx = context(w);
    finished = false; skipHalf = false; acc = 0; if (!asDemo) matchNo++;
    pens = null; pensResult = null; replay = null; rN = 0; goalFrame = -1;
    if (role === "solo") pilots = asDemo ? [] : m === "ai" || m === "cup" ? [newPilot(0, 0)] : m === "duo" ? [newPilot(0, 0), newPilot(1, 1)] : [];
    else { pilots = []; syncPilots(); }
    resetFx();
    intro = asDemo ? -1 : 0;
    ensureStadium();
    paintControls();
    statusLine();
    if (role === "host") sendState();
  }
  function resetFx() {
    rings = []; bits = []; trail = []; nets.forEach((n) => { n.d.fill(0); n.v.fill(0); }); flash = 0; shake = 0;
    cel.fill(0); kickT.fill(0); headT.fill(0); camSnap = true; banner = "";
  }
  function restartSame() {
    if (role !== "solo") return;
    if (mode === "cup") { openMenu("cup"); return; }
    pick = mode;
    if (mode === "duo") { closeMenu(); newMatch("duo"); return; }
    openMenu("lineup");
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

  function feedPilots() {
    if (role === "guest") return;
    for (let i = 0; i < 2; i++) {
      const pl = localPilot(i);
      if (!pl) continue;
      const [x, y] = stickWorld(i); pl.mx = x; pl.my = y;
      pl.spr = sprinting(i);
      pl.press2 = lobHeld[i] && moment(w, pl) === "defend";
    }
  }
  function tick() {
    if (pens) { tickPens(); return; }
    if (train) { tickTrain(); return; }
    feedPilots();
    ctx = context(w);
    if (w.phase === "play" || w.phase === "kickoff" || w.phase === "out" || w.phase === "setp") drivePilots(w, pilots, ctx, rand);
    runBots(w, brains, (p) => !controlled(p), cfgOf, rand, ctx);
    if (w.phase === "goal") celebrate();
    step(w, rand, skillOf);
    for (const e of w.ev) onEvent(e);
    w.ev.length = 0;
    if (w.phase === "play" || (w.phase === "goal" && w.phaseT < 0.9)) recordFrame();
    const canReplay = role === "solo" && replays && !demo && goalFrame >= 0 && rN - goalFrame > 20;
    if (w.phase === "goal" && canReplay && w.phaseT > 2.3) startReplay();
    else if (w.phase === "goal" && !canReplay && w.phaseT > 2.6) afterGoal(w);
    else if (w.phase === "half" && (w.phaseT > 9 || skipHalf)) { skipHalf = false; secondHalf(w); }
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

  // ---------- training ----------
  function startTrain() {
    closeMenu();
    card.hide();
    demo = false;
    rand = seeded(newSeed());
    setTeams("train");
    w = newWorld(9999, false);
    brains = newBrains();
    pilots = [newPilot(0, 0)];
    pens = null; replay = null; intro = -1; finished = false;
    resetFx();
    train = { i: 0, t: 0, since: 0, ok: -1, goalT: -1, end: false };
    setupDrill();
    ensureStadium();
    paintControls();
    host.status(L("Antrenman", "Training"));
  }
  function setupDrill() {
    if (!train) return;
    const d = DRILLS[train.i];
    w.phase = "play"; w.phaseT = 0; w.pass.to = -1; w.assist = { from: -1, to: -1, t: -99 };
    park(w, d.cast);
    d.setup(w);
    const pl = pilots[0];
    pl.ctl = d.cast[0]; pl.hold = 1e9; pl.charging = false; pl.passing = false; pl.did = ""; pl.didT = -9;
    train.t = 0; train.since = w.time; train.ok = -1; train.goalT = -1;
    camSnap = true;
    paintTrain();
  }
  function tickTrain() {
    const tr = train!;
    if (tr.end) return;
    const d = DRILLS[tr.i];
    feedPilots();
    ctx = context(w);
    if (w.phase === "kickoff") { w.phase = "play"; w.phaseT = 0; }
    if (w.phase === "play") drivePilots(w, pilots, ctx, rand);
    const pl = pilots[0];
    for (const p of w.players) if (p.id !== pl.ctl) { p.mx = p.my = 0; p.spr = false; p.speedK = 1; }
    d.drive?.(w, tr.t);
    runBots(w, brains, (p) => (d.bots ?? []).includes(p.id), () => LEVELS.normal, rand, ctx);
    step(w, rand, skillOf);
    for (const e of w.ev) if (e.k !== EV.WHISTLE) fx(e);
    w.ev.length = 0;
    tr.t += DT;
    if (w.phase === "goal") { if (tr.goalT < 0) tr.goalT = 0; tr.goalT += DT; }
    if (tr.ok < 0 && d.done(w, pl, tr.t, tr.since)) { tr.ok = 0; sfx.flag(); navigator.vibrate?.(12); paintTrain(); }
    if (tr.ok >= 0) { tr.ok += DT; if (tr.ok > 1.3) nextDrill(); }
    else if (tr.goalT > 1.2) setupDrill();
    else if (tr.t > 14 && w.ball.owner < 0 && Math.hypot(w.ball.vx, w.ball.vy) < 0.3) setupDrill();
  }
  function nextDrill() {
    if (!train) return;
    if (train.i + 1 >= DRILLS.length) {
      train.end = true; trained = true; save("futbol.trained", true); coached = true; save("futbol.coached", true);
      sfx.win(); paintTrain(); return;
    }
    train.i++;
    setupDrill();
  }
  function exitTrain() { train = null; paintTrain(); openMenu("home"); }
  function paintTrain() {
    trainEl.hidden = !train;
    if (!train) { trainEl.replaceChildren(); return; }
    const touch = isTouch();
    const tr = train;
    const dots = h("div", { class: "futt-dots", "aria-hidden": "true" }, ...DRILLS.map((_d, i) => h("i", { class: i < tr.i || tr.end ? "done" : i === tr.i ? "on" : "" })));
    if (tr.end) {
      trainEl.replaceChildren(h("div", { class: "futt-box end" },
        dots, h("b", {}, L("Hazırsın!", "You're ready!")),
        h("p", {}, L("Pas, ara pası, orta, şut, aşırtma, depar ve top kapma: hepsi elinde. Şimdi bir maça çık.", "Pass, through ball, cross, shot, chip, sprint and tackle: you've got them all. Now play a match.")),
        h("div", { class: "futt-acts" },
          h("button", { class: "btn pri", type: "button", onclick: () => { train = null; paintTrain(); pick = "ai"; mode = "ai"; openMenu("lineup"); } }, L("Hızlı maç", "Quick match")),
          h("button", { class: "btn", type: "button", onclick: () => exitTrain() }, L("Menü", "Menu")))));
      return;
    }
    const d = DRILLS[tr.i];
    trainEl.replaceChildren(h("div", { class: "futt-box" + (tr.ok >= 0 ? " ok" : "") },
      dots,
      h("small", {}, `${L("Antrenman", "Training")} · ${tr.i + 1}/${DRILLS.length}`),
      h("b", {}, (tr.ok >= 0 ? "✓ " : "") + L(...d.title)),
      h("p", {}, L(...(touch ? d.touch : d.keys))),
      h("div", { class: "futt-acts" },
        h("button", { class: "btn", type: "button", onclick: () => nextDrill() }, L("Geç", "Skip")),
        h("button", { class: "btn", type: "button", onclick: () => exitTrain() }, L("Çık", "Exit")))));
  }

  // ---------- penalties ----------
  const humanTeam = () => (role === "solo" && mode === "cup" ? 0 : -1);
  function startPens() {
    pensStats = JSON.parse(JSON.stringify(w.stats)) as Stats;
    pensScore = [w.score[0], w.score[1]];
    w.rules = false; // the shoot-out is played in front of a wall, no restarts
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
      else if (what === "pd") { pens.power = 0.55; pens.err = (rand() - 0.5) * 0.03; pens.state = "runup"; }
    } else if (!pensDived && (what === "pd" || what === "sd")) {
      // the keeper commits to a side; he goes when the ball is struck (at once if it already has been)
      pensDived = true;
      pens.diveY = PW / 2 + Math.max(-1, Math.min(1, sy * 1.4)) * (GOAL_W / 2 + 0.3);
      if (pens.state === "flight") { dive(w, pens, pens.diveY); pens.diveAt = -1; }
    }
  }
  function tickPens() {
    const p = pens!;
    p.t += DT;
    for (const q of w.players) { q.mx = 0; q.my = 0; q.spr = false; }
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
          if (kickTeam === myTeam()) navigator.vibrate?.([20, 30, 40]);
        } else { fbs.ooh(); }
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
    if (role !== "solo" || demo || train) return;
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
  function makeReport(): Report {
    const ratings = w.players.map((p) => rating(w, p));
    return {
      names: [names[0], names[1]], shorts: [shorts[0], shorts[1]], kits: [kits[0], kits[1]], squads: [squads[0].slice(), squads[1].slice()],
      score: [w.score[0], w.score[1]], pens: pensResult, stats: JSON.parse(JSON.stringify(w.stats)) as Stats, ratings, potm: playerOfMatch(w),
      pp: w.pp.map((s) => ({ ...s })), nums: w.players.map((p) => p.num),
    };
  }
  const potmLine = (r: Report) => { const t = r.potm >= N ? 1 : 0; return `${L("Maçın oyuncusu", "Player of the match")}: #${r.nums[r.potm]} ${r.squads[t][r.potm % N]} (${r.ratings[r.potm].toFixed(1)})`; };
  function finish() {
    finished = true;
    if (demo) { newMatch(mode, true); return; }
    const [a, b] = w.score, st = w.stats;
    lastReport = makeReport();
    const pensTxt = pensResult ? ` (${L("pen.", "pens")} ${pensResult[0]}–${pensResult[1]})` : "";
    const sub = `${shorts[0]} ${a} – ${b} ${shorts[1]}${pensTxt} · ${L("Şut", "Shots")} ${st.shots[0]}–${st.shots[1]} · ${L("Topla oynama", "Possession")} ${possPct(0)}% · ${potmLine(lastReport)}`;
    const mine = myTeam();
    fbs.fullTime();
    const again = { label: L("Rövanş", "Rematch"), pri: true, onclick: () => (role === "host" ? party.restart() : newMatch(mode, false, mode === "ai" || mode === "watch")) };
    const toMenu = { label: L("Menü", "Menu"), pri: false, onclick: () => openMenu("home") };
    const rep = { label: L("Maç raporu", "Match report"), pri: false, onclick: () => openMenu("report") };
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
          actions: [{ label: L("Kupaya dön", "Back to the cup"), pri: true, onclick: () => openMenu("cup") }, rep],
        });
        if (champ) { confetti(0, 160); fbs.applause(); }
      } else {
        saveCareer();
        const acts = [again, rep, toMenu];
        const idx = LEVEL_KEYS.indexOf(level);
        if (res === "w" && idx < 2) acts.splice(1, 0, { label: L("Bir üst seviye", "Next level"), pri: false, onclick: () => { (levelSeg.querySelector(`[data-v="${LEVEL_KEYS[idx + 1]}"]`) as HTMLButtonElement | null)?.click(); newMatch("ai"); } });
        const r = record("futbol");
        card.show({ title: res === "w" ? L("Kazandın!", "You win!") : res === "l" ? L("Yapay zekâ kazandı", "The AI wins") : L("Berabere", "A draw"), sub: `${sub} · ${L("Rekorun", "Your record")} ${r.w}–${r.d}–${r.l}`, tone: res === "w" ? "good" : res === "l" ? "bad" : "warn", icon: res === "w" ? ICON.trophy : res === "l" ? ICON.cross : ICON.even, actions: acts });
      }
    } else if (mine < 0) {
      sfx.win();
      const title = a === b ? L("Berabere", "A draw") : L(`${names[a > b ? 0 : 1]} kazandı`, `${names[a > b ? 0 : 1]} win`);
      card.show({ title, sub, tone: a === b ? "warn" : "good", icon: a === b ? ICON.even : ICON.trophy, actions: role === "solo" ? [again, rep, toMenu] : [again] });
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
    if (train) { host.status(L("Antrenman", "Training")); return; }
    const [a, b] = w.score;
    const dead = w.phase === "out" || w.phase === "setp";
    const what = pens ? " · " + L("Penaltılar", "Penalties") : w.phase === "goal" ? " · " + L("GOL!", "GOAL!") : w.phase === "half" ? " · " + L("Devre arası", "Half time") : w.phase === "full" ? " · " + L("Maç bitti", "Full time") : dead ? ` · ${RESTART_NAME[w.rs.kind]()}` : `<span class="fut-clk"> · ${w.half}${L("Y", "H")} ${clockText()}</span>`;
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
    const wasPhase = w.phase, wasRules = w.rules;
    applySnap(w, s, brains);
    if (w.rules !== wasRules) ensureStadium();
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
    const sp = sprinting(0) ? 1 : 0, pr = lobHeld[0] ? 1 : 0;
    const key = `${m[0]},${m[1]},${gin.pd},${gin.pu},${gin.sd},${gin.su},${gin.sw},${gin.lb},${sp},${pr}`;
    if (!force && (now - sentT < 40 || (key === sentKey && now - sentT < 300))) return;
    sentKey = key; sentT = now;
    party.sendInput({ m, pd: gin.pd, sd: gin.sd, su: gin.su, sw: gin.sw, pw: gin.pw, hs: gCharging ? 1 : 0, v: NET_V, pu: gin.pu, ph: gin.ph, lb: gin.lb, sp, pr } satisfies Input);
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
      const spr = sprinting(0) && p.stam > 0.05 ? 1 + SPRINT_K * Math.min(1, p.stam * 1.7) : 1;
      const top = (w.ball.owner === ctl ? DRIBBLE : RUN) * spr * (p.state === "run" || p.state === "hold" ? 1 : 0);
      let ax = (sx * top - pred.vx) / dt, ay = (sy * top - pred.vy) / dt;
      const am = Math.hypot(ax, ay);
      if (am > ACC) { ax *= ACC / am; ay *= ACC / am; }
      if (p.state === "run") { pred.vx += ax * dt; pred.vy += ay * dt; } else { pred.vx = p.vx; pred.vy = p.vy; }
      pred.x = Math.max(w.rules ? -1.5 : 0.5, Math.min(PL + (w.rules ? 1.5 : -0.5), pred.x + pred.vx * dt));
      pred.y = Math.max(w.rules ? -1.5 : 0.5, Math.min(PW + (w.rules ? 1.5 : -0.5), pred.y + pred.vy * dt));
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
  const panOf = (x: number) => Math.max(-0.6, Math.min(0.6, ((x - camX) * camZ * (flipped() ? -1 : 1)) / Math.max(200, cw)));
  function confetti(team: number, n: number) {
    if (reduced) return;
    const gx = team === 0 ? PL - 4 : 4;
    for (let i = 0; i < n && bits.length < 260; i++) {
      const a = Math.random() * Math.PI * 2, v = 2 + Math.random() * 7;
      bits.push({ x: gx + (Math.random() - 0.5) * 8, y: PW / 2 + (Math.random() - 0.5) * 14, vx: Math.cos(a) * v, vy: Math.sin(a) * v, t: 0, max: 1.4 + Math.random() * 1.2, col: i % 3 === 2 ? "#ffffff" : i % 2 ? kit(team).col : kit(team).alt, rot: Math.random() * 6 });
    }
  }
  function toast(t: string, c = "#ffd23f") { banner = t; bannerT = performance.now(); bannerCol = c; }
  /** The player of `team` nearest to a point (who kicked it, for the pose). */
  const nearest = (team: number, x: number, y: number) => {
    let best = -1, bd = 3;
    for (const p of w.players) if (p.team === team) { const d = Math.hypot(p.x - x, p.y - y); if (d < bd) { bd = d; best = p.id; } }
    return best;
  };
  const who = (id: number) => (id >= 0 && id < 2 * N ? `#${w.players[id].num} ${squads[id >= N ? 1 : 0][id % N]}` : "");
  function fx(e: Ev) {
    if (quiet()) return;
    const mine = myTeam();
    const pose = (arr: Float32Array) => { const id = nearest(e.team, e.x, e.y); if (id >= 0) arr[id] = 1; };
    switch (e.k) {
      case EV.KICK: {
        fbs.kick(e.v, panOf(e.x)); ring(e.x, e.y, 1.1, "rgba(255,255,255,.55)"); pose(kickT);
        // a ball played in behind, near goal: the crowd senses it
        const gx = e.team === 0 ? PL : 0;
        if (e.team >= 0 && Math.abs(gx - e.x) < 22 && e.v > 10) fbs.crowdBuildUp(0.3);
        break;
      }
      case EV.CROSS: fbs.cross(panOf(e.x)); ring(e.x, e.y, 1.3, "rgba(255,255,255,.6)"); pose(kickT); break;
      case EV.THROW: fbs.throwIn(panOf(e.x)); break;
      case EV.HEAD: fbs.header(e.v, panOf(e.x)); pose(headT); if (e.v > 9) fbs.crowdBuildUp(0.45); break;
      case EV.SHOT: fbs.shot(panOf(e.x)); ring(e.x, e.y, 2, "rgba(255,255,255,.8)", 0.45); shake = Math.max(shake, 0.25); pose(kickT); if (e.team === mine) navigator.vibrate?.(14); break;
      case EV.BOUNCE: if (e.v > 2) fbs.bounce(e.v, panOf(e.x), !w.rules && (e.y < 0.5 || e.y > PW - 0.5 || e.x < 0.5 || e.x > PL - 0.5)); break;
      case EV.POST: fbs.post(e.v, panOf(e.x)); fbs.ooh(); ring(e.x, e.y, 1.6, "#ffffff", 0.4); shake = Math.max(shake, 0.5); break;
      case EV.TACKLE:
        if (w.players.some((q) => q.team === e.team && q.state === "slide" && Math.hypot(q.x - e.x, q.y - e.y) < 2.5)) fbs.slide(panOf(e.x)); else fbs.tackle(panOf(e.x));
        for (let i = 0; i < 8; i++) { const a = Math.random() * Math.PI * 2, v = 2 + Math.random() * 4; bits.push({ x: e.x, y: e.y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, t: 0, max: 0.35 + Math.random() * 0.3, col: i % 2 ? "#3c8a52" : "#9fd9a8" }); }
        if (e.team === mine) navigator.vibrate?.(18);
        break;
      case EV.SAVE: fbs.save(e.v, panOf(e.x)); if (e.v > 14) fbs.ooh(); ring(e.x, e.y, 1.8, kit(e.team)?.gk ?? "#fff", 0.45); break;
      case EV.CATCH: fbs.catch(panOf(e.x)); break;
      case EV.TOUCH: if (e.v > 2) fbs.touch(e.v, panOf(e.x)); break;
      case EV.NET: { const gI = e.x < PL / 2 ? 0 : 1; const idx = Math.max(0, Math.min(NN - 1, Math.round(((e.y - (PW / 2 - GOAL_W / 2)) / GOAL_W) * (NN - 1)))); nets[gI].v[idx] += Math.min(14, e.v) * 0.9; break; }
      case EV.GOAL: {
        flash = 1; flashTeam = e.team; shake = reduced ? 0 : 1; flashes = 2.4;
        goalFrame = rN;
        const gI = e.team === 0 ? 1 : 0;
        const idx = Math.max(0, Math.min(NN - 1, Math.round(((e.y - (PW / 2 - GOAL_W / 2)) / GOAL_W) * (NN - 1))));
        nets[gI].v[idx] += Math.min(16, e.v) * 0.8;
        fbs.roar(); fbs.net();
        if (mine >= 0) navigator.vibrate?.(e.team === mine ? [30, 40, 60] : 60);
        confetti(e.team, 90);
        statusLine();
        break;
      }
      case EV.OUT: {
        const kind = RKINDS[e.v] ?? "throw";
        if (kind === "corner" || kind === "goal") fbs.cornerWhistle();
        if (kind === "corner") fbs.crowdBuildUp(0.35);
        toast(RESTART_NAME[kind](), col(e.team));
        statusLine();
        break;
      }
      case EV.FOUL: fbs.foulWhistle(); toast(e.v ? L("PENALTI!", "PENALTY!") : L("FAUL", "FOUL"), e.v ? "#ff5d6c" : "#ffd23f"); if (e.v) { fbs.ooh(); fbs.crowdBuildUp(0.8); } statusLine(); break;
      case EV.CARD: fbs.jeer(); toast(`${L("SARI KART", "YELLOW CARD")} · ${who(e.v)}`, "#ffd23f"); break;
      case EV.SETP: statusLine(); break;
      case EV.WHISTLE: if (e.v === 3 || e.v === 4) { /* full time: finish() plays it; a foul: FOUL does */ } else if (e.v === 2) fbs.halfTime(); else fbs.kickoffWhistle(); statusLine(); break;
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

  /** World (ground plane) transform. */
  function setGround() { g.setTransform(C.a * dpr, 0, 0, C.d * dpr, C.e * dpr, C.f * dpr); }
  const setScreen = () => g.setTransform(dpr, 0, 0, dpr, 0, 0);

  /** Text upright on screen at a world point (at a height). */
  function label(txt: string, x: number, y: number, z: number, size: number, c: string, dy = 0, bgCol?: string) {
    const [sx, sy] = toScreen(x, y, z);
    g.font = `700 ${size}px ui-monospace, Menlo, monospace`; g.textAlign = "center"; g.textBaseline = "middle";
    if (bgCol) { const tw = g.measureText(txt).width + size * 0.8; g.fillStyle = bgCol; g.beginPath(); g.roundRect(sx - tw / 2, sy + dy - size * 0.72, tw, size * 1.44, size * 0.72); g.fill(); }
    g.fillStyle = c; g.fillText(txt, sx, sy + dy);
  }

  // pass-value map for the player on the ball, refreshed a few times a second
  const MAPX = 16, MAPY = 10;
  const passMap = new Float32Array(MAPX * MAPY);
  let passMapOk = false, passMapT = 0, passMapOwner = -1;
  function refreshPassMap(now: number) {
    const o = w.ball.owner;
    if (o < 0) { passMapOk = false; passMapOwner = -1; return; }
    if (now - passMapT < 160 && o === passMapOwner && passMapOk) return;
    passMapT = now; passMapOwner = o; passMapOk = true;
    const p = w.players[o];
    for (let j = 0; j < MAPY; j++) for (let i = 0; i < MAPX; i++) {
      const x = ((i + 0.5) / MAPX) * PL, y = ((j + 0.5) / MAPY) * PW;
      passMap[j * MAPX + i] = Math.hypot(x - p.x, y - p.y) < 2.5 ? NaN : passEval(w, p, null, x, y, false).score;
    }
  }
  // where a pass would go right now (for the target marker), a few times a second
  const aimT = [{ id: -1, x: 0, y: 0, t: 0 }, { id: -1, x: 0, y: 0, t: 0 }];
  function refreshAim(i: number, now: number) {
    const a = aimT[i], pl = localPilot(i);
    if (!pl || pl.ctl < 0 || w.ball.owner !== pl.ctl || (w.phase !== "play" && w.phase !== "setp")) { a.id = -1; return; }
    if (now - a.t < 110) return;
    a.t = now;
    const p = w.players[pl.ctl];
    const hp = humanPass(w, p, pl.mx, pl.my, pl.passing && pl.pHold >= 0.22);
    a.id = hp.to; a.x = hp.x; a.y = hp.y;
  }

  interface Mark { id: number; text: string; col: string; charge: number; team: number; me: boolean }
  function marks(): Mark[] {
    const out: Mark[] = [];
    if (role === "guest") {
      if (!lastSnap) return out;
      lastSnap.ct.forEach((id, seat) => { if (id >= 0) out.push({ id, team: seat % 2, me: seat === mySeat, text: seat === mySeat ? L("SEN", "YOU") : "P" + (seat + 1), col: seat === mySeat ? "#ffffff" : col(seat % 2), charge: seat === mySeat ? (gCharging ? gCharge : 0) : (lastSnap!.ch[seat] ?? 0) / 100 }); });
      return out;
    }
    if (pens) {
      const ht = humanTeam();
      if (ht >= 0) { const id = pens.turn === ht ? pens.kicker : pens.keeper; out.push({ id, team: ht, me: true, text: L("SEN", "YOU"), col: "#ffffff", charge: pCharge > 0 ? pCharge : 0 }); }
      return out;
    }
    const duo = mode === "duo" && !train;
    for (const pl of pilots) {
      if (pl.ctl < 0) continue;
      const me = role === "host" ? pl.seat === 0 : !duo;
      const text = role === "host" ? (pl.seat === 0 ? L("SEN", "YOU") : "P" + (pl.seat + 1)) : duo ? "P" + (pl.seat + 1) : L("SEN", "YOU");
      out.push({ id: pl.ctl, team: pl.team, me, text, col: role === "host" && pl.seat !== 0 ? col(pl.team) : duo && role === "solo" ? col(pl.team) : "#ffffff", charge: pl.charging ? pl.charge : 0 });
    }
    return out;
  }

  const runPh = new Float32Array(2 * N);
  const order: number[] = [];
  const keyY = new Float64Array(2 * N + 3);
  const pose: Pose = { ph: 0, k: 0, cel: 0, sad: false, kick: 0, head: 0, throwing: false, fl: 1, num: true };
  function draw(now: number, dt: number) {
    const scale = (canvas.clientWidth || cw) / cw;
    const fz = (px: number) => Math.max(px, px * 0.75 / Math.max(0.35, scale), 9.5 / Math.max(0.35, scale));
    sx0 = sy0 = 0;
    if (shake > 0) { shake = Math.max(0, shake - dt * 2.4); sx0 = (Math.random() - 0.5) * 7 * shake; sy0 = (Math.random() - 0.5) * 7 * shake; }
    stepNets(dt);
    updateCam(dt);
    camUpdate();
    ensureStadium();
    setScreen();
    g.fillStyle = "#04070a"; g.fillRect(0, 0, cw, ch);
    g.imageSmoothingEnabled = true;
    // the far stand, upright, then the ground
    if (standLayer) {
      // never mirrored (its boards carry words): a mirrored camera just sees it from the same side
      const aa = Math.abs(C.a), x0 = Math.min(C.a * -MX, C.a * (PL + MX)) + C.e;
      g.setTransform(aa * dpr, 0, 0, C.h * dpr, (x0 + aa * MX) * dpr, (C.d * STAND_Y + C.f) * dpr);
      g.drawImage(standLayer.c, -MX, -STAND_H, PL + 2 * MX, STAND_H);
    }
    if (groundLayer) { setGround(); g.drawImage(groundLayer.c, -MX, -MY0, PL + 2 * MX, PW + MY0 + MY1); }
    // camera flashes in the far stand after a goal
    if (flashes > 0 && !reduced) {
      flashes = Math.max(0, flashes - dt);
      setScreen();
      g.fillStyle = "#ffffff";
      const baseY = C.d * STAND_Y + C.f, topY = baseY - STAND_H * C.h * 0.85;
      for (let i = 0; i < 18; i++) {
        if (Math.random() > 0.35 * Math.min(1, flashes)) continue;
        const x = C.a * (-MX + Math.random() * (PL + 2 * MX)) + C.e, y = topY + Math.random() * (baseY - topY) * 0.8;
        g.globalAlpha = 0.5 + Math.random() * 0.5; g.fillRect(x, y, 2, 2);
      }
      g.globalAlpha = 1;
    }
    setGround();

    const playing = (w.phase === "play" || w.phase === "kickoff" || w.phase === "setp") && !pens && !replay && !train;
    // pass map
    if (showMap && playing) {
      refreshPassMap(now);
      if (passMapOk) {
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
        if (!["support", "run", "mark", "cover", "press", "chase", "receive", "dribble", "hold", "wall"].includes(br.act)) continue;
        g.strokeStyle = col(p.team) + "70"; g.lineWidth = 0.06; g.setLineDash([0.25, 0.35]);
        g.beginPath(); g.moveTo(p.x, p.y); g.lineTo(br.tx, br.ty); g.stroke(); g.setLineDash([]);
      }
    }
    // pens: the aim marker on the goal line
    if (pens && pens.state === "aim" && pens.turn === humanTeam()) aimMark(goalX(pens.turn), pens.aim, w.ball.x, w.ball.y);
    // rings (kicks, saves) on the grass
    for (const r of rings) {
      r.t += dt;
      const k = r.t / r.max;
      g.globalAlpha = Math.max(0, 1 - k);
      g.strokeStyle = r.col; g.lineWidth = 0.08;
      g.beginPath(); g.arc(r.x, r.y, r.r0 + (r.r1 - r.r0) * Math.sqrt(k), 0, Math.PI * 2); g.stroke();
    }
    g.globalAlpha = 1;
    rings = rings.filter((r) => r.t < r.max);

    // shadows: the players', the ball's
    const b = w.ball;
    shadows(g, w.players, F);
    const bs = Math.max(0.35, 1 - b.z * 0.12);
    g.fillStyle = `rgba(0,0,0,${0.42 * bs})`;
    g.beginPath(); g.ellipse(b.x + b.z * 0.08, b.y + b.z * 0.05, 0.3 * bs, 0.3 * bs, 0, 0, Math.PI * 2); g.fill();
    // markers on the grass: your man, the charge, the pass target
    const mk = marks();
    if (b.owner >= 0 && !replay) { const p = w.players[b.owner]; g.drawImage(glow(col(p.team) + "40"), p.x - 1.8, p.y - 1.8, 3.6, 3.6); }
    for (const m of mk) {
      const p = w.players[m.id];
      g.strokeStyle = m.col; g.lineWidth = 0.13;
      g.beginPath(); g.arc(p.x, p.y, 1.0, 0, Math.PI * 2); g.stroke();
      const a = Math.atan2(p.fy, p.fx);
      g.fillStyle = m.col; g.beginPath(); g.moveTo(p.x + Math.cos(a) * 1.45, p.y + Math.sin(a) * 1.45); g.lineTo(p.x + Math.cos(a + 0.3) * 1.08, p.y + Math.sin(a + 0.3) * 1.08); g.lineTo(p.x + Math.cos(a - 0.3) * 1.08, p.y + Math.sin(a - 0.3) * 1.08); g.fill();
      if (m.charge > 0) { g.strokeStyle = "#ffd23f"; g.lineWidth = 0.22; g.beginPath(); g.arc(p.x, p.y, 1.3, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * m.charge); g.stroke(); }
    }
    const aimIds: number[] = [];
    if (!replay && !pens) for (let i = 0; i < 2; i++) {
      refreshAim(i, now);
      const a = aimT[i];
      if (a.id < 0) continue;
      aimIds.push(a.id);
      const q = w.players[a.id], pl = localPilot(i)!;
      const through = pl.passing && pl.pHold >= 0.22;
      g.strokeStyle = "rgba(255,210,63,.9)"; g.lineWidth = 0.1; g.setLineDash([0.35, 0.25]);
      g.beginPath(); g.arc(q.x, q.y, 0.85, 0, Math.PI * 2); g.stroke(); g.setLineDash([]);
      if (through) { g.fillStyle = "rgba(255,210,63,.35)"; g.beginPath(); g.arc(a.x, a.y, 0.6, 0, Math.PI * 2); g.fill(); g.strokeStyle = "rgba(255,210,63,.55)"; g.beginPath(); g.moveTo(w.ball.x, w.ball.y); g.lineTo(a.x, a.y); g.stroke(); }
    }
    // set pieces: where the taker is aiming
    if (w.phase === "setp" && !pens) {
      const tk = w.rs.taker >= 0 ? w.players[w.rs.taker] : null;
      const human = tk && mk.some((m) => m.id === tk.id);
      if (tk && human) {
        if (w.rs.kind === "pen" || (w.rs.kind === "free" && Math.abs(goalX(tk.team) - b.x) < 22)) {
          const pl = pilots.find((p2) => p2.ctl === tk.id);
          aimMark(goalX(tk.team), humanAim(w, tk, pl ? pl.my : 0), b.x, b.y);
        } else {
          g.strokeStyle = "rgba(255,255,255,.55)"; g.lineWidth = 0.12; g.setLineDash([0.4, 0.3]);
          g.beginPath(); g.moveTo(b.x, b.y); g.lineTo(b.x + tk.fx * 7, b.y + tk.fy * 7); g.stroke(); g.setLineDash([]);
        }
      }
      // the distance the others must keep
      if (w.rs.kind === "free" || w.rs.kind === "corner") { g.strokeStyle = "rgba(255,255,255,.18)"; g.lineWidth = 0.08; g.setLineDash([0.3, 0.3]); g.beginPath(); g.arc(w.rs.x, w.rs.y, 4.5, 0, Math.PI * 2); g.stroke(); g.setLineDash([]); }
    }
    // training: the spot to run to
    const tm = train && !train.end ? DRILLS[train.i].mark : undefined;
    if (tm) {
      const pulse = 1 + 0.12 * Math.sin(now / 180);
      g.strokeStyle = "#ffd23f"; g.lineWidth = 0.14;
      g.beginPath(); g.arc(tm[0], tm[1], 1.2 * pulse, 0, Math.PI * 2); g.stroke();
      g.fillStyle = "rgba(255,210,63,.25)"; g.beginPath(); g.arc(tm[0], tm[1], 1.2 * pulse, 0, Math.PI * 2); g.fill();
    }
    // confetti and turf on the grass
    for (const q of bits) {
      q.t += dt; q.x += q.vx * dt; q.y += q.vy * dt;
      const drag = q.rot !== undefined ? 0.97 : 0.9;
      q.vx *= drag; q.vy *= drag;
      g.globalAlpha = Math.max(0, 1 - q.t / q.max); g.fillStyle = q.col;
      if (q.rot !== undefined) { q.rot += dt * 7; const s = 0.2 * Math.abs(Math.cos(q.rot)) + 0.05; g.fillRect(q.x - 0.1, q.y - s / 2, 0.2, s); }
      else g.fillRect(q.x - 0.07, q.y - 0.11, 0.14, 0.22);
    }
    g.globalAlpha = 1;
    bits = bits.filter((q) => q.t < q.max);

    // ---- upright things, back to front ----
    setScreen();
    if (!w.rules) drawCage(g, C, false);
    const gL = nets[0].d, gR = nets[1].d;
    drawGoal(g, 0, C, gL, NN, "back"); drawGoal(g, 1, C, gR, NN, "back");
    if (w.rules) drawFlags(g, C, now / 1000);
    // sort the players, the ball and the two near posts by depth
    order.length = 0;
    for (let i = 0; i < 2 * N; i++) { order.push(i); keyY[i] = w.players[i].y; }
    order.push(2 * N); keyY[2 * N] = b.y + 0.05;
    order.push(2 * N + 1, 2 * N + 2); keyY[2 * N + 1] = keyY[2 * N + 2] = PW / 2 + GOAL_W / 2;
    for (let i = 1; i < order.length; i++) { const v = order[i]; let j = i - 1; while (j >= 0 && keyY[order[j]] > keyY[v]) { order[j + 1] = order[j]; j--; } order[j + 1] = v; }
    const celTeam = w.phase === "goal" ? w.lastGoal.team : -1;
    const u = Math.abs(C.a) * F;
    pose.fl = C.a < 0 ? -1 : 1; pose.num = u > 11;
    for (const idx of order) {
      if (idx === 2 * N) { drawBall(playing); continue; }
      if (idx > 2 * N) { drawGoal(g, idx === 2 * N + 1 ? 0 : 1, C, idx === 2 * N + 1 ? gL : gR, NN, "front"); continue; }
      const p = w.players[idx];
      const sp = Math.hypot(p.vx, p.vy);
      runPh[p.id] += sp * dt * 2.7 * (replay ? 0.5 : 1);
      const target = p.team === celTeam && (p.id === w.lastGoal.by || sp > 2) ? 1 : 0;
      cel[p.id] += (target - cel[p.id]) * Math.min(1, dt * 5);
      kickT[p.id] = Math.max(0, kickT[p.id] - dt * 3.5); headT[p.id] = Math.max(0, headT[p.id] - dt * 2.8);
      pose.ph = runPh[p.id]; pose.k = Math.min(1, sp / 6); pose.cel = cel[p.id]; pose.sad = celTeam >= 0 && p.team !== celTeam;
      pose.kick = kickT[p.id]; pose.head = headT[p.id]; pose.throwing = p.state === "hold" && p.role !== "gk";
      const [fx0, fy0] = toScreen(p.x, p.y);
      drawFigure(g, p, kit(p.team), pose, fx0, fy0, u);
    }
    if (!w.rules) drawCage(g, C, true);
    // goal flash at the net
    if (flash > 0) {
      flash = Math.max(0, flash - dt * 0.7);
      const [gx, gy] = toScreen(flashTeam === 0 ? PL : 0, PW / 2, 1);
      g.globalAlpha = flash * 0.9;
      const r = 9 * Math.abs(C.a);
      g.drawImage(glow(col(flashTeam)), gx - r, gy - r * 0.7, 2 * r, 1.4 * r);
      g.globalAlpha = 1;
    }

    // ---- screen-space text ----
    const zoomed = camZ > S * 1.15;
    const head = (1.95 * F) / HZ;
    for (const m of mk) {
      const p = w.players[m.id];
      label(m.text, p.x, p.y, head, fz(10), "#07060f", -fz(10) * 0.9, m.col);
      // stamina under the name
      if (m.me || mode === "duo") {
        const [sx, sy] = toScreen(p.x, p.y, head);
        const bw = fz(10) * 2.6, by = sy - fz(10) * 0.9 + fz(10) * 0.95;
        g.fillStyle = "rgba(4,8,6,.7)"; g.fillRect(sx - bw / 2, by, bw, 3);
        g.fillStyle = p.stam > 0.5 ? "#5fe08a" : p.stam > 0.25 ? "#ffd23f" : "#ff5d6c"; g.fillRect(sx - bw / 2, by, bw * p.stam, 3);
      }
    }
    for (const id of aimIds) { const q = w.players[id]; const [sx, sy] = toScreen(q.x, q.y, head); g.fillStyle = "#ffd23f"; g.beginPath(); g.moveTo(sx, sy - 2); g.lineTo(sx - 5, sy - 9); g.lineTo(sx + 5, sy - 9); g.fill(); }
    // yellow cards: a little card over the booked
    if (w.rules) for (const p of w.players) if (w.pp[p.id].yc > 0) { const [sx, sy] = toScreen(p.x, p.y, head); g.fillStyle = "#ffd23f"; g.fillRect(sx + fz(10) * 1.6, sy - fz(10) * 1.2, 5, 7); }
    if (showTac && playing && (zoomed || scale > 0.7)) for (const p of w.players) {
      if (mk.some((m) => m.id === p.id) || p.role === "gk") continue;
      label(`${p.num} ${ACT_NAME[brains[p.id].act]().toUpperCase()}`, p.x, p.y, head, fz(8.5), col(p.team), -8, "rgba(5,10,8,.66)");
    }
    offscreen(mk);
    if (replay) replayHud(fz);
    else if (!menuOpen()) {
      if (!train) scoreBug(fz);
      if (camMode() !== "full" && !pens && !train && intro < 0) minimap(mk);
      if (pens) pensHud(fz);
      if (intro >= 0) introHud(fz);
      else if (!train) phaseCards(now, fz);
    }
    if (banner && now - bannerT < 2000) {
      const k = Math.min(1, (2000 - (now - bannerT)) / 300, (now - bannerT) / 150);
      g.globalAlpha = k; g.font = `900 ${fz(15)}px system-ui, sans-serif`; g.textAlign = "center"; g.textBaseline = "middle";
      const tw = g.measureText(banner).width + 40, y = ch * 0.27;
      g.fillStyle = "rgba(4,8,6,.84)"; g.beginPath(); g.roundRect(cw / 2 - tw / 2, y - fz(15), tw, fz(15) * 2, fz(15)); g.fill();
      g.fillStyle = bannerCol; g.fillRect(cw / 2 - tw / 2 + 10, y - fz(15) + 6, 4, fz(15) * 2 - 12);
      g.fillStyle = "#f6f8ff"; g.fillText(banner, cw / 2, y + 0.5);
      g.globalAlpha = 1;
    }
  }

  /** A reticle on the goal line and a dashed line to it (ground plane). */
  function aimMark(gx: number, y: number, bx: number, by: number) {
    setGround();
    g.strokeStyle = "#ffd23f"; g.lineWidth = 0.1;
    g.beginPath(); g.arc(gx, y, 0.45, 0, Math.PI * 2); g.stroke();
    g.beginPath(); g.moveTo(gx - 0.7, y); g.lineTo(gx + 0.7, y); g.moveTo(gx, y - 0.7); g.lineTo(gx, y + 0.7); g.stroke();
    g.setLineDash([0.3, 0.3]); g.strokeStyle = "rgba(255,210,63,.45)";
    g.beginPath(); g.moveTo(bx, by); g.lineTo(gx, y); g.stroke(); g.setLineDash([]);
  }

  function drawBall(playing: boolean) {
    const b = w.ball;
    const sp = Math.hypot(b.vx, b.vy);
    if (playing || w.phase === "goal" || replay || pens || train) { trail.push({ x: b.x, y: b.y, z: b.z }); if (trail.length > 10) trail.shift(); }
    if (sp > 9 && b.owner < 0 && trail.length > 2) {
      g.lineCap = "round";
      for (let i = 1; i < trail.length; i++) {
        const k = i / trail.length;
        const [x0, y0] = toScreen(trail[i - 1].x, trail[i - 1].y, trail[i - 1].z + 0.22), [x1, y1] = toScreen(trail[i].x, trail[i].y, trail[i].z + 0.22);
        g.strokeStyle = `rgba(255,255,255,${0.28 * k})`; g.lineWidth = 0.36 * k * Math.abs(C.a);
        g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke();
      }
    }
    const [bx, by] = toScreen(b.x, b.y, b.z + 0.22);
    const br = 0.3 * Math.abs(C.a);
    g.drawImage(glow("rgba(255,255,255,.28)"), bx - br * 2.4, by - br * 2.4, br * 4.8, br * 4.8);
    g.fillStyle = "#f7f9ff"; g.beginPath(); g.arc(bx, by, br, 0, Math.PI * 2); g.fill();
    g.fillStyle = "#1b2230";
    const spin = (w.time * sp * 0.9) % (Math.PI * 2);
    for (let i = 0; i < 3; i++) { const a = spin + (i * Math.PI * 2) / 3; g.beginPath(); g.arc(bx + Math.cos(a) * br * 0.5, by + Math.sin(a) * br * 0.5, br * 0.26, 0, Math.PI * 2); g.fill(); }
    g.fillStyle = "rgba(255,255,255,.55)"; g.beginPath(); g.arc(bx - br * 0.35, by - br * 0.35, br * 0.22, 0, Math.PI * 2); g.fill();
    g.strokeStyle = "rgba(0,0,0,.35)"; g.lineWidth = Math.max(0.8, br * 0.12); g.beginPath(); g.arc(bx, by, br, 0, Math.PI * 2); g.stroke();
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
    const P = (x: number, y: number): [number, number] => f ? [x0 + 6 + (PL - x) * sx, y0 + 6 + y * sy] : [x0 + 6 + x * sx, y0 + 6 + y * sy];
    // the camera's view
    const hw = cw / (2 * camZ), hh = ch / (2 * camZ * T);
    const [vx0, vy0] = P(camX - (f ? -hw : hw), camY - hh);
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
    const dead = w.phase === "out" || w.phase === "setp";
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
    const bw = nw * 2 + gap * 2.2;
    g.fillStyle = "#f4f7ff"; g.beginPath(); g.roundRect(x, y0 + 3, bw, hh - 6, (hh - 6) / 2); g.fill();
    g.fillStyle = "#07100b"; g.fillText(`${a}–${b}`, x + bw / 2, cy + 0.5); x += bw + gap;
    g.fillStyle = "#f4f7ff"; g.fillText(shorts[1], x + sw1 / 2, cy); x += sw1 + gap;
    sh(1);
    g.font = `700 ${fs * 0.86}px ui-monospace, Menlo, monospace`;
    g.fillStyle = dead ? "rgba(244,247,255,.45)" : !pens && w.clock > w.halfLen - 10 && w.phase === "play" ? "#ffd23f" : "rgba(244,247,255,.7)";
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
  /** The pre-match moment: both teams' names and kits over the stadium, then the whistle. */
  function introHud(fz: (px: number) => number) {
    const t = intro, a = Math.min(1, t / 0.35) * Math.min(1, Math.max(0, (2.6 - t) / 0.4));
    const cy = ch * 0.42, fs = fz(bleed ? 24 : 22);
    g.globalAlpha = a;
    const hh = fs * 3.4;
    g.fillStyle = "rgba(4,8,6,.78)"; g.fillRect(0, cy - hh / 2, cw, hh);
    g.fillStyle = col(0); g.fillRect(0, cy - hh / 2, cw / 2, 3);
    g.fillStyle = col(1); g.fillRect(cw / 2, cy - hh / 2, cw / 2, 3);
    g.font = `900 ${fs}px system-ui, sans-serif`; g.textBaseline = "middle";
    const slide = (1 - Math.min(1, t / 0.5)) * 40;
    g.textAlign = "right"; g.fillStyle = "#f6f8ff"; g.fillText(names[0].toLocaleUpperCase(), cw / 2 - fs * 1.2 - slide, cy - fs * 0.15);
    g.textAlign = "left"; g.fillText(names[1].toLocaleUpperCase(), cw / 2 + fs * 1.2 + slide, cy - fs * 0.15);
    g.textAlign = "center"; g.fillStyle = "#ffd23f"; g.font = `800 ${fs * 0.7}px ui-monospace, monospace`; g.fillText(L("—", "v"), cw / 2, cy - fs * 0.15);
    const meta = role === "solo" && mode === "cup" && cup && cupFix >= 0 ? `${L("MEYDAN KUPASI", "MEYDAN CUP")} · ${STAGE_NAME[cup.fixtures[cupFix].stage]().toLocaleUpperCase()}` : `${FORMATION} · ${w.rules ? L("GERÇEK KURALLAR", "REAL RULES") : L("KAFES", "CAGE")} · 2 × ${w.halfLen} ${L("SN", "S")}`;
    g.font = `700 ${fz(11)}px ui-monospace, monospace`; g.fillStyle = "rgba(244,247,255,.7)"; g.fillText(meta, cw / 2, cy + fs * 0.95);
    g.globalAlpha = a * (0.55 + 0.3 * Math.sin(performance.now() / 300));
    g.font = `600 ${fz(11)}px system-ui, sans-serif`; g.fillStyle = "#e8f6ee";
    g.fillText(isTouch() ? L("geçmek için dokun", "tap to skip") : L("geçmek için Space", "Space to skip"), cw / 2, cy + hh / 2 + fz(14));
    g.globalAlpha = 1;
  }
  /** Half time: the numbers so far, as bars. */
  function halfPanel(now: number, fz: (px: number) => number) {
    const st = w.stats, a = Math.min(1, w.phaseT / 0.3);
    const pa = (t: number) => (st.passes[t] ? Math.round((st.passOk[t] / st.passes[t]) * 100) : 0);
    const rows: [string, number, number, string, string][] = [
      [L("Topla oynama", "Possession"), possPct(0), possPct(1), possPct(0) + "%", possPct(1) + "%"],
      [L("Şut (isabet)", "Shots (on target)"), st.shots[0], st.shots[1], `${st.shots[0]} (${st.onT[0]})`, `${st.shots[1]} (${st.onT[1]})`],
      [L("Pas isabeti", "Pass accuracy"), pa(0), pa(1), pa(0) + "%", pa(1) + "%"],
      [L("Top kapma", "Tackles won"), st.tackles[0], st.tackles[1], String(st.tackles[0]), String(st.tackles[1])],
    ];
    if (w.rules) rows.push([L("Korner", "Corners"), st.corners[0], st.corners[1], String(st.corners[0]), String(st.corners[1])], [L("Faul", "Fouls"), st.fouls[0], st.fouls[1], String(st.fouls[0]), String(st.fouls[1])]);
    const fs = fz(11), rh = fs * 2.05, pw = Math.min(cw * 0.86, 420), ph = fs * 5.4 + rows.length * rh;
    const x0 = cw / 2 - pw / 2, y0 = Math.max(8, ch / 2 - ph / 2);
    g.globalAlpha = a;
    g.fillStyle = "rgba(4,8,6,.88)"; g.beginPath(); g.roundRect(x0, y0, pw, ph, 14); g.fill();
    g.strokeStyle = "rgba(255,210,63,.35)"; g.lineWidth = 1; g.stroke();
    g.textBaseline = "middle"; g.textAlign = "center";
    g.font = `900 ${fz(17)}px system-ui, sans-serif`; g.fillStyle = "#f6f8ff"; g.fillText(L("DEVRE ARASI", "HALF TIME"), cw / 2, y0 + fs * 1.5);
    g.font = `800 ${fz(14)}px ui-monospace, monospace`;
    g.fillStyle = col(0); g.textAlign = "right"; g.fillText(`${shorts[0]}  ${w.score[0]}`, cw / 2 - 8, y0 + fs * 3.2);
    g.fillStyle = col(1); g.textAlign = "left"; g.fillText(`${w.score[1]}  ${shorts[1]}`, cw / 2 + 8, y0 + fs * 3.2);
    g.fillStyle = "rgba(244,247,255,.6)"; g.textAlign = "center"; g.fillText("–", cw / 2, y0 + fs * 3.2);
    rows.forEach(([name, v0, v1, t0, t1], i) => {
      const y = y0 + fs * 4.6 + i * rh;
      g.font = `600 ${fs * 0.95}px system-ui, sans-serif`; g.fillStyle = "rgba(232,246,238,.8)"; g.textAlign = "center"; g.fillText(name, cw / 2, y);
      g.font = `800 ${fs}px ui-monospace, monospace`; g.fillStyle = "#f6f8ff";
      g.textAlign = "left"; g.fillText(t0, x0 + 14, y); g.textAlign = "right"; g.fillText(t1, x0 + pw - 14, y);
      const tot = v0 + v1 || 1, bw = pw - 28, by = y + fs * 0.62;
      g.fillStyle = "rgba(255,255,255,.08)"; g.fillRect(x0 + 14, by, bw, 3);
      g.fillStyle = col(0); g.fillRect(x0 + 14, by, (bw * v0) / tot, 3);
      g.fillStyle = col(1); g.fillRect(x0 + 14 + bw - (bw * v1) / tot, by, (bw * v1) / tot, 3);
    });
    if (role !== "guest" && w.phaseT > 0.8) {
      g.globalAlpha = a * (0.55 + 0.3 * Math.sin(now / 300));
      g.font = `600 ${fz(11)}px system-ui, sans-serif`; g.fillStyle = "#e8f6ee"; g.textAlign = "center";
      g.fillText(isTouch() ? L("devam için dokun", "tap to continue") : L("devam için J ya da Space", "J or Space to continue"), cw / 2, y0 + ph - fs * 0.9);
    }
    g.globalAlpha = 1;
  }
  function phaseCards(now: number, fz: (px: number) => number) {
    if (menuOpen() || pens) return;
    if (w.phase === "goal") {
      const t = w.phaseT, a = Math.min(1, t / 0.2) * (t > 2.0 ? Math.max(0, (2.35 - t) / 0.35) : 1);
      const lg = w.lastGoal, by = lg.by >= 0 ? w.players[lg.by] : null;
      const own = by && by.team !== lg.team;
      const minute = `${Math.max(1, Math.ceil(((w.half - 1) * w.halfLen + w.clock) / Math.max(1, w.halfLen * 2) * 40))}'`;
      const whoTxt = by ? (own ? L(`Kendi kalesine · ${who(by.id)}`, `Own goal · ${who(by.id)}`) : `${who(by.id)} · ${names[lg.team]}`) : names[Math.max(0, lg.team)];
      band(L("GOL", "GOAL"), `${whoTxt.toLocaleUpperCase()} ${minute}   ${w.score[0]}–${w.score[1]}`, col(Math.max(0, lg.team)), a, fz, 52 + 8 * Math.max(0, 1 - t * 3));
    } else if (w.phase === "half") {
      halfPanel(now, fz);
    } else if (w.phase === "kickoff" && !pens) {
      const txt = w.half === 2 && w.clock < 0.01 ? L("2. YARI", "2ND HALF") : L("BAŞLAMA", "KICK-OFF");
      g.globalAlpha = Math.max(0, Math.min(1, (0.9 - w.phaseT) / 0.3));
      label(txt, PL / 2, PW / 2, 3, fz(12), "#07060f", 0, "rgba(244,247,255,.92)");
      g.globalAlpha = 1;
    } else if (w.phase === "setp") {
      // our set piece: what the buttons do
      const tk = w.rs.taker;
      const mine = pilots.some((p) => p.ctl === tk) || (role === "guest" && lastSnap?.ct[mySeat] === tk);
      if (mine && tk >= 0) {
        const touch = isTouch();
        const k = w.rs.kind;
        const tip = k === "throw" ? (touch ? L("PAS: kısa taç · HAVADAN ya da ŞUT: uzun taç", "PASS: short throw · LOB or SHOOT: long throw") : L("J: kısa taç · I ya da K: uzun taç", "J: short throw · I or K: long throw"))
          : k === "corner" ? (touch ? L("HAVADAN ya da ŞUT: orta · PAS: kısa", "LOB or SHOOT: cross · PASS: short") : L("I ya da K: orta · J: kısa", "I or K: cross · J: short"))
            : k === "pen" ? (touch ? L("Sürükle: köşe · ŞUT'u basılı tut, bırak", "Drag: pick a corner · hold SHOOT, release") : L("↑ ↓ köşe · K basılı tut, bırak", "↑ ↓ corner · hold K, release"))
              : k === "free" ? (touch ? L("ŞUT: basılı tut · PAS / HAVADAN: oyna", "SHOOT: hold · PASS / LOB: play it") : L("K: şut · J / I: pas", "K: shoot · J / I: pass"))
                : (touch ? L("PAS ya da HAVADAN: oyna", "PASS or LOB: play it") : L("J ya da I: oyna", "J or I: play it"));
        g.font = `700 ${fz(12)}px system-ui, sans-serif`; g.textAlign = "center"; g.textBaseline = "middle";
        const tw = g.measureText(tip).width + 28, y = bleed ? ch - fz(12) * 2.6 : ch - fz(14) * 2.2;
        g.fillStyle = "rgba(4,8,6,.8)"; g.beginPath(); g.roundRect(cw / 2 - tw / 2, y - fz(12) * 1.1, tw, fz(12) * 2.2, fz(12) * 1.1); g.fill();
        g.fillStyle = "#e8f6ee"; g.fillText(tip, cw / 2, y);
      }
    }
    // first match ever: a coach line for the first seconds
    if (!coached && role === "solo" && !demo && (mode === "ai" || mode === "cup") && w.phase !== "goal") {
      const t = w.half === 1 ? w.clock : 99;
      if (t > 9) { coached = true; save("futbol.coached", true); }
      else {
        setScreen();
        g.globalAlpha = Math.min(1, (9 - t) / 0.6);
        const msg = isTouch() ? L("sol başparmak: sürükle, koş (sonuna kadar: depar) · PAS · HAVADAN · ŞUT'u basılı tut", "left thumb: drag to run (all the way: sprint) · PASS · LOB · hold SHOOT") : L("oklar koş · Shift depar · J pas · I havadan · K basılı tut: şut", "arrows run · Shift sprint · J pass · I lob · hold K: shoot");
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
  function openMenu(page: Exclude<Page, "">) {
    if (role !== "solo") return;
    card.hide();
    if (train) { train = null; paintTrain(); }
    menuPage = page;
    menuEl.hidden = false;
    document.documentElement.classList.add("fut-menuon");
    sw.sheet(false);
    intro = -1;
    if (!demo && page !== "report") newMatch(mode, true);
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
    if (m === "cup") { menuPage = "cup"; paintMenu(); return; }
    if (m === "train") { startTrain(); return; }
    if (m === "duo") { closeMenu(); newMatch(m); return; }
    menuPage = "lineup"; paintMenu();
  }
  function kickOff() {
    closeMenu();
    if (pick === "cup") { if (cup && cupFix >= 0) newMatch("cup", false, true); return; }
    newMatch(pick, false, true);
  }
  function playCup() {
    if (!cup) return;
    const i = nextFix(cup);
    if (i < 0) return;
    cupFix = i;
    pick = "cup";
    menuPage = "lineup"; paintMenu();
  }
  const MODES: [Mode, () => string, () => string, string][] = [
    ["ai", () => L("Hızlı maç", "Quick match"), () => L("Yapay zekâya karşı", "Against the AI"), `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5l4 2.8-1.5 4.7h-5L8 10.3z"/></svg>`],
    ["cup", () => L("Meydan Kupası", "Meydan Cup"), () => L("Grup, yarı final, final", "Groups, semis, final"), `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M7 4h10v5a5 5 0 0 1-10 0z"/><path d="M7 6H4a3 3 0 0 0 3 4M17 6h3a3 3 0 0 1-3 4M12 14v4M8 20h8"/></svg>`],
    ["train", () => L("Antrenman", "Training"), () => L("Kontroller 60 saniyede", "The controls in 60 seconds"), `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l2 5h5l-4 3 1.6 5L12 13l-4.6 3L9 11 5 8h5z"/><path d="M6 21h12"/></svg>`],
    ["duo", () => L("İki kişi", "Two players"), () => L("Tek ekranda, karşı karşıya", "One screen, head to head"), `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="8" cy="8" r="3"/><circle cx="16" cy="8" r="3"/><path d="M3 19c0-3 2.5-5 5-5s5 2 5 5M11 19c0-3 2.5-5 5-5s5 2 5 5"/></svg>`],
    ["watch", () => L("YZ'yi izle", "Watch the AI"), () => L("Botlar taktik katmanıyla", "Bots, with the tactics layer"), `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12z"/><circle cx="12" cy="12" r="2.5"/></svg>`],
  ];
  function paintMenu() {
    menuEl.replaceChildren();
    if (menuPage === "home") paintHome();
    else if (menuPage === "cup") paintCupPage();
    else if (menuPage === "lineup") paintLineup();
    else if (menuPage === "report") paintReport();
    menuEl.scrollTop = 0;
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
        h("i", { html: ico }), h("b", {}, title(), m === "train" && !trained ? h("em", { class: "futm-new" }, L("YENİ", "NEW")) : null), h("small", {}, sub()));
      modes.append(b);
    }
    const kitRow = h("div", { class: "futm-kits", role: "radiogroup", "aria-label": L("Formanı seç", "Pick your kit") });
    KITS.forEach((k, i) => kitRow.append(h("button", {
      class: "futm-kit" + (i === myKit ? " on" : ""), type: "button", role: "radio", "aria-checked": String(i === myKit), "aria-label": L(...k.name), title: L(...k.name),
      html: shirtSvg(k, `fbk${i}`), onclick: () => { myKit = i; save("futbol.kit", i); paintMenu(); },
    })));
    const lvl = segmented<Level>([["easy", L("Kolay", "Easy")], ["normal", L("Normal", "Normal")], ["hard", L("Zor", "Hard")]], level, (v) => { (levelSeg.querySelector(`[data-v="${v}"]`) as HTMLButtonElement | null)?.click(); });
    const len = segmented<string>(LENS.map((s) => [String(s), L(`2 × ${s} sn`, `2 × ${s} s`)] as [string, string]), String(halfLen), (v) => { halfLen = Number(v); save("futbol.len", halfLen); });
    const rules = segmented<string>([["on", L("Gerçek kurallar", "Real rules")], ["off", L("Kafes", "Cage")]], rulesOn ? "on" : "off", (v) => { (rulesSeg.querySelector(`[data-v="${v}"]`) as HTMLButtonElement | null)?.click(); paintMenu(); });
    const goLabel = pick === "cup" ? (cup && cup.stage !== "done" ? L("Kupaya devam", "Continue the cup") : L("Kupaya başla", "Start the cup")) : pick === "watch" ? L("Kadrolar", "Line-ups") : pick === "train" ? L("Antrenmana başla", "Start training") : pick === "duo" ? L("Maça başla", "Kick off") : L("Kadrolar", "Line-ups");
    const go = h("button", { class: "btn pri futm-go", type: "button", onclick: () => start(pick) }, goLabel);
    const noSettings = pick === "train";
    const noLevel = pick === "duo" || pick === "watch" || noSettings;
    menuEl.append(h("div", { class: "futm-box" },
      h("header", { class: "futm-head" }, h("b", {}, L("FUTBOL", "FOOTBALL")), h("small", {}, L("Beşe beş. Rakibi geç, golü at.", "Five-a-side. Beat your man, score."))),
      h("div", { class: "futm-cols" },
        modes,
        h("div", { class: "futm-side" },
          h("div", { class: "futm-lbl" }, L("Formanı seç", "Your kit"), h("em", {}, L(...KITS[myKit].name))), kitRow,
          noLevel ? null : h("div", { class: "futm-lbl" }, L("Zorluk", "Difficulty")), noLevel ? null : lvl,
          noSettings ? null : h("div", { class: "futm-lbl" }, L("Kurallar", "Rules"), h("em", {}, rulesOn ? L("taç, korner, faul", "throw-ins, corners, fouls") : L("duvarlar, durmadan", "walls, non-stop"))), noSettings ? null : rules,
          noSettings ? null : h("div", { class: "futm-lbl" }, L("Maç süresi", "Match length")), noSettings ? null : len,
          noSettings ? h("p", { class: "futm-note" }, L("Dokuz kısa alıştırma: koşu, depar, pas, ara pası, havadan pas, orta, şut, aşırtma ve top kapma. Her biri bir dokunuş.", "Nine short drills: run, sprint, pass, through ball, lofted pass, cross, shot, chip and tackle. One touch each.")) : null,
          go)),
      h("p", { class: "futm-career" }, careerLine())));
  }
  const cfgLabel = (c: LevelCfg) => ({ easy: L("kolay rakip", "an easy side"), normal: L("dengeli rakip", "a fair side"), hard: L("zor rakip", "a tough side") }[c.label as Level] ?? "");
  /** Line-ups before kick-off: both squads with their numbers, positions and kits. */
  function paintLineup() {
    if (pick === "cup") setTeams("cup");
    else if (pick === "ai") setTeams("quick");
    else if (pick === "watch") setTeams("watch");
    picked = { kits: [kits[0], kits[1]], names: [names[0], names[1]], shorts: [shorts[0], shorts[1]], squads: [squads[0], squads[1]], oppCfg, mateCfg };
    const teamCol = (t: number) => {
      const k = KITS[kits[t]];
      const lv = pick === "watch" ? L("Yapay zekâ", "AI") : t === 0 ? L("Sen ve takım arkadaşların", "You and your teammates") : cfgLabel(oppCfg);
      return h("div", { class: "futl-team", style: `--c:${k.col}` },
        h("div", { class: "futl-kit", html: shirtSvg(k, `fbl${t}`, "9") }),
        h("b", {}, names[t]), h("small", {}, lv),
        h("ol", {}, ...squads[t].map((n, i) => h("li", {}, h("span", { class: "futl-n" }, String([1, 4, 5, 8, 9][i])), h("span", { class: "futl-r" }, ROLE_NAME[(["gk", "def", "def", "mid", "fwd"] as const)[i]]()), h("span", {}, n)))));
    };
    const stage = pick === "cup" && cup && cupFix >= 0 ? (() => { const f = cup.fixtures[cupFix]; return f.stage === "group" ? `${L("Grup", "Group")} · ${L("Maç", "Matchday")} ${f.round + 1}/3` : STAGE_NAME[f.stage](); })() : pick === "watch" ? L("YZ'yi izle", "Watch the AI") : L("Hızlı maç", "Quick match");
    menuEl.append(h("div", { class: "futm-box lineup" },
      h("header", { class: "futm-head" }, h("button", { class: "futm-back", type: "button", "aria-label": L("Geri", "Back"), onclick: () => { menuPage = pick === "cup" ? "cup" : "home"; paintMenu(); } }, "‹"),
        h("b", {}, L("KADROLAR", "LINE-UPS")), h("small", {}, `${stage} · ${FORMATION} · ${rulesOn ? L("gerçek kurallar", "real rules") : L("kafes", "cage")}`)),
      h("div", { class: "futl-cols" }, teamCol(0), h("div", { class: "futl-vs" }, L("—", "v")), teamCol(1)),
      h("button", { class: "btn pri futm-go", type: "button", onclick: () => kickOff() }, L("Maça başla", "Kick off"))));
  }
  /** After the final whistle: the score, the player of the match, every player's rating and the numbers. */
  function paintReport() {
    const r = lastReport;
    if (!r) { menuPage = "home"; paintMenu(); return; }
    const team = (t: number) => h("table", { class: "futr-tbl" },
      h("tr", {}, h("th", {}, r.names[t]), h("th", {}, L("G", "G")), h("th", {}, L("A", "A")), h("th", {}, L("Not", "Rtg"))),
      ...[0, 1, 2, 3, 4].map((i) => {
        const id = t * N + i, s = r.pp[id], best = id === r.potm;
        return h("tr", { class: best ? "potm" : "" },
          h("td", {}, h("span", { class: "futl-n", style: `--c:${KITS[r.kits[t]].col}` }, String(r.nums[id])), ` ${r.squads[t][i]}`, best ? " ★" : "", s.yc ? h("i", { class: "futr-yc", "aria-label": L("sarı kart", "yellow card") }) : null),
          h("td", {}, s.g ? String(s.g) : "·"), h("td", {}, s.a ? String(s.a) : "·"),
          h("td", {}, h("b", { class: r.ratings[id] >= 7.5 ? "hi" : r.ratings[id] < 6 ? "lo" : "" }, r.ratings[id].toFixed(1))));
      }));
    const st = r.stats;
    const bar = (name: string, v0: number, v1: number, t0 = String(v0), t1 = String(v1)) => {
      const tot = v0 + v1 || 1;
      return h("div", { class: "futr-bar" }, h("span", {}, t0), h("em", {}, name), h("span", {}, t1),
        h("i", { style: `--a:${(v0 / tot) * 100}%;--c0:${KITS[r.kits[0]].col};--c1:${KITS[r.kits[1]].col}` }));
    };
    const poss = (t: number) => { const s = st.poss[0] + st.poss[1]; return s > 0 ? Math.round((st.poss[t] / s) * 100) : 50; };
    const pa = (t: number) => (st.passes[t] ? Math.round((st.passOk[t] / st.passes[t]) * 100) : 0);
    const potmT = r.potm >= N ? 1 : 0;
    menuEl.append(h("div", { class: "futm-box report" },
      h("header", { class: "futm-head" }, h("button", { class: "futm-back", type: "button", "aria-label": L("Geri", "Back"), onclick: () => openMenu(mode === "cup" ? "cup" : "home") }, "‹"),
        h("b", {}, L("MAÇ RAPORU", "MATCH REPORT")), h("small", {}, `${r.shorts[0]} ${r.score[0]} – ${r.score[1]} ${r.shorts[1]}${r.pens ? ` (${L("pen.", "pens")} ${r.pens[0]}–${r.pens[1]})` : ""}`)),
      h("div", { class: "futr-potm" }, h("span", { html: shirtSvg(KITS[r.kits[potmT]], "fbpotm", String(r.nums[r.potm])) }),
        h("div", {}, h("small", {}, L("MAÇIN OYUNCUSU", "PLAYER OF THE MATCH")), h("b", {}, `${r.squads[potmT][r.potm % N]} · ${r.names[potmT]}`), h("em", {}, `${r.ratings[r.potm].toFixed(1)} · ${r.pp[r.potm].g} ${L("gol", "goals")} · ${r.pp[r.potm].a} ${L("asist", "assists")}`))),
      h("div", { class: "futr-cols" }, team(0), team(1)),
      h("div", { class: "futr-bars" },
        bar(L("Topla oynama", "Possession"), poss(0), poss(1), poss(0) + "%", poss(1) + "%"),
        bar(L("Şut (isabet)", "Shots (on target)"), st.shots[0], st.shots[1], `${st.shots[0]} (${st.onT[0]})`, `${st.shots[1]} (${st.onT[1]})`),
        bar(L("Gol beklentisi", "Expected goals"), st.xg[0], st.xg[1], st.xg[0].toFixed(1), st.xg[1].toFixed(1)),
        bar(L("Pas isabeti", "Pass accuracy"), pa(0), pa(1), pa(0) + "%", pa(1) + "%"),
        bar(L("Top kapma", "Tackles won"), st.tackles[0], st.tackles[1]),
        bar(L("Kurtarış", "Saves"), st.saves[0], st.saves[1]),
        bar(L("Korner", "Corners"), st.corners[0], st.corners[1]),
        bar(L("Faul (kart)", "Fouls (cards)"), st.fouls[0], st.fouls[1], `${st.fouls[0]} (${st.cards[0]})`, `${st.fouls[1]} (${st.cards[1]})`)),
      h("div", { class: "futt-acts" },
        mode === "cup" ? h("button", { class: "btn pri", type: "button", onclick: () => openMenu("cup") }, L("Kupaya dön", "Back to the cup"))
          : h("button", { class: "btn pri", type: "button", onclick: () => restartSame() }, L("Rövanş", "Rematch")),
        h("button", { class: "btn", type: "button", onclick: () => openMenu("home") }, L("Menü", "Menu")))));
  }
  function fixRow(f: Fix): HTMLElement {
    const Tm = cup!.teams;
    const name = (t: number) => h("span", { class: "futm-tn" + (Tm[t].me ? " me" : "") }, h("i", { style: `background:${KITS[Tm[t].kit === myKit && !Tm[t].me ? awayKit(myKit, Tm[t].kit) : Tm[t].kit].col}` }), Tm[t].name);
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
        h("button", { class: "btn pri futm-go", type: "button", onclick: () => playCup() }, L("Kadrolar", "Line-ups")));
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
    if (passMapOk) {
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
        const whoEl = `<span class="fut-n" style="--c:${col(t)}">${p.num}<i>${ROLE_NAME[p.role]()}</i></span>`;
        if (hum(p)) { rows.push(`<div class="fut-row">${whoEl}<b class="fut-you">${L("İnsan oyuncu", "Human player")}</b></div>`); continue; }
        const opts = role === "guest" ? [] : br.options.slice(0, 3);
        const hi = Math.max(0.01, ...opts.map((o) => o.score));
        const lo = Math.min(0, ...opts.map((o) => o.score));
        const chips = opts.map((o, i) => {
          const pct = Math.round(((o.score - lo) / Math.max(0.01, hi - lo)) * 100);
          const to = o.to >= 0 && (o.act === "pass" || o.act === "lob" || o.act === "mark" || o.act === "cross") ? `→${w.players[o.to].num}` : "";
          return `<span class="fut-o${i === 0 ? " on" : ""}"><em>${ACT_NAME[o.act]()}${to}</em><u style="width:${Math.max(4, pct)}%"></u><s>${o.score.toFixed(2).replace(/^(-?)0\./, "$1.")}</s></span>`;
        }).join("");
        rows.push(`<div class="fut-row">${whoEl}<b>${ACT_NAME[br.act]()}</b>${chips}</div>`);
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
      ...(w.rules ? [[L("Korner · faul", "Corners · fouls"), `${st.corners[0]} · ${st.fouls[0]} – ${st.corners[1]} · ${st.fouls[1]}`] as [string, string]] : []),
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
      const onBall = pl ? w.ball.owner === pl.ctl : mo === "attack";
      const cross = pl ? crossing(w, pl) : false;
      const chip = pl && onBall ? chipOn(w, pl.team, w.ball.x, w.ball.y) : false;
      if (pens) { pd.passSub.textContent = mo === "defend" ? L("uç", "dive") : L("plase", "place"); pd.shotSub.textContent = mo === "defend" ? L("uç", "dive") : L("basılı tut", "hold"); pd.lobLbl.textContent = "—"; }
      else {
        pd.passSub.textContent = mo === "defend" ? L("müdahale", "tackle") : mo === "support" ? L("iste", "call") : onBall ? L("basılı: ara", "hold: through") : "";
        pd.shotSub.textContent = mo === "defend" ? L("kayarak", "slide") : chip ? L("dokun: aşırt", "tap: chip") : L("basılı tut", "hold");
        pd.lobLbl.textContent = mo === "defend" ? L("BASKI", "PRESS") : cross ? L("ORTA", "CROSS") : L("HAVADAN", "LOB");
      }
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
    else if (intro >= 0) {
      if (!paused(now)) { intro += dt; if (intro > 2.6) { intro = -1; camSnap = false; } }
      if (role === "host" && now - sendT > 66) { sendT = now; sendState(); }
    }
    else if (!paused(now)) {
      acc = Math.min(acc + dt, DT * 8);
      while (acc >= DT && !replay) { tick(); acc -= DT; }
      if (role === "host" && now - sendT > 66) { sendT = now; sendState(); }
      if (w.phase === "play" && now - statusT > 500) { statusT = now; statusLine(); }
    }
    // the buttons show the charge (and PASS the through-ball hold)
    const c0 = pens ? Math.max(0, pCharge) : role === "guest" ? (gCharging ? gCharge : 0) : (localPilot(0)?.charging ? localPilot(0)!.charge : 0);
    pads[0].shot.style.setProperty("--ch", String(c0));
    const c1 = localPilot(1)?.charging ? localPilot(1)!.charge : 0;
    pads[1].shot.style.setProperty("--ch", String(c1));
    for (let i = 0; i < 2; i++) { const pl = localPilot(i); pads[i].pass.style.setProperty("--ch", String(pl && pl.passing ? Math.min(1, pl.pHold / 0.22) : 0)); }
    draw(now, dt);
    fbs.atmos({ x: w.ball.x / PL, y: w.ball.y / PW, speed: Math.hypot(w.ball.vx, w.ball.vy), z: w.ball.z, level: quiet() ? 0.35 : train ? 0.2 : 1, dt, phase: replay ? "goal" : w.phase });
    setScreen();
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
    if (intro >= 0) intro = -1;
    while (left > 0) { tick(); left -= DT; }
    sendState();
  }, 66);
  host.onExit(() => clearInterval(bgTimer));
  // the first tap/key creates the audio context; render the stadium's sounds in idle time right after
  const warm = () => setTimeout(() => fbs.warm(), 60);
  fbs.warm();
  window.addEventListener("pointerup", warm, { once: true });
  window.addEventListener("keydown", warm, { once: true });
  host.onExit(() => { window.removeEventListener("pointerup", warm); window.removeEventListener("keydown", warm); fbs.stop(); });

  // dev builds only: hooks for the UI tests (jump the clock, read the world)
  if (!import.meta.env.PROD) (window as unknown as { __fb?: unknown }).__fb = {
    world: () => w, pens: () => pens, cup: () => cup, train: () => train, intro: () => intro, pilots: () => pilots,
    endHalf: () => { w.clock = w.halfLen + 3; },
    score: (a: number, b: number) => { w.score = [a, b]; },
    out: (kind: RKind, team: 0 | 1 = 0) => {
      const gx = goalX(team), dir = team === 0 ? 1 : -1;
      w.rs = { kind, team, x: kind === "corner" ? gx - dir * 0.45 : kind === "pen" ? gx - dir * 6 : kind === "goal" ? PL - gx + dir * 2.6 : 30, y: kind === "throw" ? 0 : kind === "corner" ? 0.45 : kind === "free" ? 12 : 15, taker: -1 };
      w.phase = "out"; w.phaseT = 0; w.ball.owner = -1;
    },
  };
  paintControls();
  if (!party.active) {
    if (openDuo) { closeMenu(); newMatch("duo"); }
    else openMenu("home");
  }
}
