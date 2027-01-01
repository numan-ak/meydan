// Gold Rush (Altın Avcısı): an original dig-and-climb puzzle platformer. Sixteen built-in levels, guards that
// path-find over the level's movement graph, a solver that plays the level by itself, a workshop with share
// links, and timed races.
import { h, segmented } from "../../core/dom";
import { L, fmt } from "../../core/i18n";
import { raceRoom } from "../../core/race";
import type { Host } from "../../core/shell";
import { sfx } from "../../core/sfx";
import { als } from "./sound";
import { load, save } from "../../core/store";
import { isTouch } from "../../core/touch";
import { stats } from "../../core/viz";
import { think as runJob } from "../../core/ai";
import { floatStick } from "../bomber/kit/float";
import { newSeed } from "../bomber/kit/rng";
import { sideways } from "../bomber/kit/sideways";
import {
  CMD_INPUT, E_FALL, E_WALK, STYLES, graph, keepPlan, livePlan, minds, think,
  type Edge, type Live, type Solution, type Step,
} from "./ai";
import { CH, COL, CW, HUD, TILE, carried, drawGem, drawGold, drawHole, drawLights, figure, frame, glow, lamp, ladder, paintStatic, setTheme, tile, type Frame } from "./draw";
import { AGAIN, GRID, NEXT, PAUSE, PLAY, buttons, facts, grid, kicker, menu, pauseButton, stars, sub, title, type Tile } from "../tank/menu";
import {
  BAR, BRICK, CLIMB, DEAD, DIG, EMPTY, EXIT, FALL, H, IDLE, LADDER, N, OUT, SOLID, TM, TRAP, TRAPPED, W, WALK, kind,
  cellOf, col, decode, encode, makeWorld, parse, pos, row, step,
  type Ev, type Input, type Level, type World,
} from "./engine";
import { CHAPTERS, LEVELS, chapterOf } from "./levels";
import "./altin.css";

type Mode = "play" | "solve" | "edit";
type Phase = "intro" | "run" | "dead" | "clear" | "paused";
type Tool = "empty" | "brick" | "solid" | "ladder" | "bar" | "trap" | "exit" | "gold" | "player" | "guard";
interface Bit { x: number; y: number; vx: number; vy: number; life: number; max: number; col: string; sz: number; g: number }

const NONE: Input = { dir: -1, dig: 0 };
const MAX_GUARDS = 6, MAX_GOLD = 40;
const fmtTime = (ticks: number) => {
  const s = ticks / 60;
  return `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, "0")}`;
};

export function mount(host: Host): void {
  // ---------- state ----------
  const bestTimes = load<Record<string, number>>("altin.best", {});
  /** Stars per level as bits (1 cleared, 2 gem, 4 par time); older saves with a best time count as cleared. */
  const starBits: number[] = (() => {
    const s = load<number[]>("altin.stars", []);
    return LEVELS.map((_, i) => (typeof s[i] === "number" ? s[i] : 0) | (bestTimes[i] ? 1 : 0));
  })();
  const nStars = (b: number) => (b & 1) + ((b >> 1) & 1) + ((b >> 2) & 1);
  const unlocked = (i: number) => i === 0 || (starBits[i - 1] & 1) === 1;
  let idx = Math.max(0, Math.min(LEVELS.length - 1, load<number>("altin.lv", 0)));
  let custom: { lv: Level; code: string; name: string } | null = null;
  let mode: Mode = "play";
  let lv: Level = parse(LEVELS[idx].rows);
  let seed = newSeed();
  let w: World = makeWorld(lv, seed);
  let phase: Phase = "intro", phaseAt = performance.now();
  let ticks = 0, deaths = 0, acc = 0, exitAt = 0, gaveUp = false, finished = false, newBest = false;
  let testing = false; // test-playing a workshop level
  let overlay: "off" | "paths" | "graph" = "off";
  const held: number[] = [];
  let touchDir = -1, digReq = 0, digT = 0;
  let plan: Live | null = null, planQ: Step[] = [], planAt = 0, waitUntil = 0;
  let solverStats = { replans: 0, nodes: 0 };
  let bits: Bit[] = [];
  let shake = 0, stopT = 0;
  /** gold and gems flying up to the counter */
  let flying: { x: number; y: number; t0: number; gem: boolean }[] = [];
  let flash: { t0: number; text: string } | null = null;
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const fly = (c: number, gem = false) => { flying.push({ x: col(c) + 0.5, y: row(c) + 0.5, t0: performance.now(), gem }); };
  let edges: Edge[] = [], edgesKey = "";

  // workshop
  let draft: Level = (() => { const c = load<string>("altin.draft", ""); return (c && decode(c)) || blank(); })();
  let tool: Tool = "brick";
  const undo: string[] = [];
  let verified: { code: string; sol: Solution } | null = null;
  let verifying = false;

  // shared level from a link: #/altin?l=CODE&n=NAME
  const hq = new URLSearchParams(location.hash.split("?")[1] ?? "");
  const shared = hq.get("l");
  if (shared) {
    // a shared level keeps no name of its own (no user-written text is shown)
    const sl = decode(shared, "");
    if (sl) custom = { lv: sl, code: shared, name: codeName(shared) };
  }

  // ---------- layout ----------
  const canvas = h("canvas", { class: "al-cv", role: "img", "aria-label": L("Altın Avcısı oyun alanı", "Gold Rush play area") });
  canvas.style.aspectRatio = `${CW} / ${CH}`;
  const g = canvas.getContext("2d")!;
  const zone = h("div", { class: "al-zone" });
  const digBtn = (d: number) => {
    const b = h("button", { class: "ak big al-dig", type: "button", "aria-label": d < 0 ? L("Sola kaz", "Dig left") : L("Sağa kaz", "Dig right") },
      d < 0 ? "◀" : "▶", h("small", {}, L("KAZ", "DIG")));
    b.addEventListener("pointerdown", (e) => { e.preventDefault(); b.classList.add("on"); requestDig(d); });
    for (const ev of ["pointerup", "pointercancel", "pointerleave"]) b.addEventListener(ev, () => b.classList.remove("on"));
    b.addEventListener("contextmenu", (e) => e.preventDefault());
    return b;
  };
  const pad = h("div", { class: "ak-pad al-pad" }, h("div", { class: "ak-l" }, zone), h("div", { class: "ak-r" }, digBtn(-1), digBtn(1)));
  const palette = h("div", { class: "al-pal", hidden: true });
  const edBar = h("div", { class: "al-edbar", hidden: true });
  const hint = h("div", { class: "hint al-hint" }, h("span", { class: "kbd" }, "← ↑ → ↓"), L(" yürü · tırman  ", " walk · climb  "), h("span", { class: "kbd" }, "Z"), " / ", h("span", { class: "kbd" }, "X"), L(" sola / sağa kaz  ", " dig left / right  "), h("span", { class: "kbd" }, "R"), L(" baştan", " restart"));
  const mn = menu();
  const pauseBtn = pauseButton(() => (phase === "paused" ? wake() : pause()));
  const wrap = h("div", { class: "arena-wrap al-wrap mn-host" }, canvas, pauseBtn, mn.el);
  host.stage.append(h("div", { class: "arena-col al-col sw-col" }, wrap, hint, pad, palette, edBar));

  const stick = floatStick([zone, canvas], {
    dir: (d) => { touchDir = d; if (d >= 0) wake(); },
    accept: () => mode === "play" && (!mn.open || mn.screen === "intro"),
    tap: () => tapCard(),
  });
  stick.rest(zone, L("başparmağını koy, sürükle", "thumb down, drag"));
  document.body.append(stick.el);
  host.onExit(() => stick.el.remove());
  host.on("blur", () => { stick.cancel(); held.length = 0; pause(); });

  // controls
  const modeSeg = segmented<Mode>([["play", L("Sen oyna", "You play")], ["solve", L("Çözücü oynasın", "Solver plays")], ["edit", L("Atölye", "Workshop")]], mode, (m) => setMode(m));
  const lvLabel = h("span", { class: "al-lvl" });
  const prevBtn = h("button", { class: "btn al-nav", "aria-label": L("Önceki bölüm", "Previous level"), onclick: () => pickLevel(idx - 1) }, "◀");
  const nextBtn = h("button", { class: "btn al-nav", "aria-label": L("Sonraki bölüm", "Next level"), onclick: () => pickLevel(idx + 1) }, "▶");
  const restartBtn = h("button", { class: "btn pri", onclick: () => restartLevel(true) }, L("Baştan", "Restart"));
  const backEd = h("button", { class: "btn", hidden: true, onclick: () => { testing = false; setMode("edit"); } }, L("Atölyeye dön", "Back to workshop"));
  const giveUp = h("button", { class: "btn al-giveup", "data-keep": true, hidden: true, onclick: () => { gaveUp = true; report(); host.status(L("Pes ettin · diğerleri bekleniyor", "You gave up · waiting for the others"), "warn"); giveUp.hidden = true; } }, L("Pes et", "Give up"));
  const levelsBtn = h("button", { class: "btn", onclick: () => showLevels() }, L("Bölümler", "Levels"));
  host.controls.append(modeSeg, h("div", { class: "al-navrow" }, prevBtn, lvLabel, nextBtn), levelsBtn, restartBtn, backEd, giveUp);
  const sw = sideways(host, { id: "altin", ratio: CW / CH, restart: () => showLevels(), restartLabel: () => L("Bölümler", "Levels") });
  const swPause = h("button", { class: "sw-btn al-swpause", type: "button", html: PAUSE + `<span>${L("Duraklat", "Pause")}</span>`, onclick: () => (phase === "paused" ? wake() : pause()) }) as HTMLButtonElement;
  host.stage.querySelector(".sw-menu")?.prepend(swPause);

  // console
  const lvSec = host.section(L("Bölümler", "Levels"));
  const guardSec = host.section(L("Bekçiler", "Guards"));
  const solveSec = host.section(L("Çözücü", "Solver"));
  const shopSec = host.section(L("Atölye", "Workshop"));
  const lvGrid = h("div", { class: "al-lvgrid" });
  const lvInfo = h("div", { class: "al-lvinfo" });
  lvSec.append(lvGrid, lvInfo);
  const ovSeg = segmented<"off" | "paths" | "graph">([["off", L("Kapalı", "Off")], ["paths", L("Yollar", "Paths")], ["graph", L("Yollar + grafik", "Paths + graph")]], overlay, (v) => { overlay = v; });
  const guardInfo = h("div", {});
  guardSec.append(h("p", { class: "al-p" }, L(
    "Her bekçi, bölümün hareket grafiğinde (yürüme, tırmanma, çubuk; düşüşler tek yönlü) seni Dijkstra ile arar ve her karede yeniden hesaplar. Birbirlerinin yolunu cezalandırdıkları için üst üste binmezler.",
    "Each guard searches the level's movement graph (walking, climbing, bars; falls are one-way) with Dijkstra and replans at every cell. They penalise each other's routes, so they don't stack up.")),
    h("div", { class: "al-ovl" }, h("small", {}, L("Tahtada göster", "Show on the board")), ovSeg), guardInfo);
  const solveInfo = h("div", {});
  const solveBtn = h("button", { class: "btn", onclick: () => setMode(mode === "solve" ? "play" : "solve") });
  solveSec.append(h("p", { class: "al-p" }, L(
    "Çözücü oyunu tıpkı senin gibi oynar: oyunun kurallarını adım adım taklit eden bir planlayıcıyla, en yakın altına giden en hızlı yolu zamana göre arar. Bekçilerin her kareye en erken ne zaman varabileceğini hesaplar ve onlardan önce geçemeyeceği yerlere girmez. Yol yoksa yaklaşan bekçinin önüne delik kazar ya da en güvenli köşeye kaçar.",
    "The solver plays just like you: a planner that replays the game's own rules tick by tick searches the fastest route to the nearest gold. It works out the earliest moment any guard could reach each cell and never enters a cell it can't clear first. With no safe route it digs a hole in front of an approaching guard, or retreats to the safest spot.")), solveBtn, solveInfo);
  const shopInfo = h("div", {});
  shopSec.append(h("p", { class: "al-p" }, L(
    "Kendi bölümünü çiz, dene, paylaş. Paylaşım bağlantısı ancak planlayıcı bölümün bitirilebildiğini (bekçiler olmadan) kanıtladıktan sonra açılır.",
    "Draw your own level, try it, share it. The share link only unlocks after the planner proves the level can be finished (without guards).")), shopInfo);

  const race = raceRoom(host, "altin", {
    kind: "time",
    unit: () => L("altın", "gold"),
    settings: () => (custom ? { c: custom.code, n: custom.name } : { i: idx }),
    start(sd, set) {
      const st = (set ?? {}) as { c?: string; n?: string; i?: number };
      if (st.c) { const l = decode(st.c, ""); if (l) custom = { lv: l, code: st.c, name: codeName(st.c) }; } // a name sent by others is never shown
      else if (typeof st.i === "number") { custom = null; idx = Math.max(0, Math.min(LEVELS.length - 1, st.i)); }
      testing = false;
      if (mode !== "play") { mode = "play"; paintSeg(); applyMode(); }
      seed = sd;
      gaveUp = false; finished = false;
      startLevel(true);
      phase = "run";
      giveUp.hidden = false;
      report();
      host.status(L("Yarış! Tüm altını topla ve kaç", "Race! Grab all the gold and get out"));
    },
    exit() { giveUp.hidden = true; finished = false; gaveUp = false; startLevel(true); },
  });

  // ---------- levels ----------
  function blank(): Level {
    const t = new Uint8Array(N);
    for (let x = 0; x < W; x++) { t[(H - 1) * W + x] = SOLID; }
    return { name: "", tiles: t, gold: [], player: (H - 2) * W + 2, guards: [] };
  }
  const levelName = () => (custom ? custom.name : L(LEVELS[idx].tr, LEVELS[idx].en));
  const levelTag = () => (custom ? (testing ? L("ATÖLYE", "WORKSHOP") : L("ÖZEL", "CUSTOM")) : String(idx + 1).padStart(2, "0"));
  function startLevel(fresh: boolean) {
    lv = custom ? custom.lv : parse(LEVELS[idx].rows, LEVELS[idx].en);
    setTheme(custom ? 0 : chapterOf(idx));
    if (!race.racing) seed = newSeed();
    w = makeWorld(lv, seed);
    if (fresh) { ticks = 0; deaths = 0; }
    phase = mode === "edit" ? "run" : "intro"; phaseAt = performance.now();
    acc = 0; exitAt = 0; bits = []; newBest = false;
    plan = null; planQ = []; solverStats = { replans: 0, nodes: 0 };
    digT = 0;
    restatic();
    paintLevels();
    lvLabel.textContent = custom ? levelName() : `${idx + 1} / ${LEVELS.length}`;
    prevBtn.disabled = !!custom || idx === 0;
    nextBtn.disabled = !!custom || idx === LEVELS.length - 1;
    if (!race.active && mode !== "edit") host.status(introStatus());
    if (!race.active && mode === "play") showIntro(); else if (mn.screen !== "levels") mn.hide();
  }
  const introStatus = () => mode === "solve" ? L("Çözücü bölümü oynuyor", "The solver is playing the level")
    : isTouch() ? L("Başlamak için sürükle", "Drag to start") : L("Başlamak için bir yön tuşuna bas", "Press an arrow key to start");
  function restartLevel(fresh: boolean) {
    if (race.racing) { if (!fresh) startLevel(false); return; }
    if (mode === "edit") return;
    startLevel(fresh);
  }
  function pickLevel(i: number) {
    if (race.active || i < 0 || i >= LEVELS.length) return;
    if (!unlocked(i)) { host.status(L("Önce önceki bölümü bitir", "Finish the level before it first"), "warn"); return; }
    custom = null; testing = false; backEd.hidden = true;
    idx = i; save("altin.lv", idx);
    if (mode === "edit") { mode = "play"; paintSeg(); applyMode(); }
    startLevel(true);
  }
  function paintLevels() {
    lvGrid.replaceChildren(...LEVELS.map((l, i) => {
      const b = bestTimes[i];
      const open = unlocked(i), n = nStars(starBits[i]);
      return h("button", { class: `al-lv${!custom && i === idx ? " on" : ""}${b ? " done" : ""}${open ? "" : " locked"}`, title: L(l.tr, l.en), "aria-disabled": open ? undefined : "true", onclick: () => pickLevel(i) },
        h("b", {}, String(i + 1), h("em", {}, open ? "★".repeat(n) + "☆".repeat(3 - n) : "🔒")), h("small", {}, b ? fmtTime(b) : L(l.tr, l.en)));
    }));
    const l = custom ? null : LEVELS[idx];
    lvInfo.innerHTML = "";
    lvInfo.append(h("h4", {}, `${levelTag()} · ${levelName()}`), h("p", { class: "al-p" }, l ? L(l.hintTr, l.hintEn) : L("Atölyede yapılmış bir bölüm.", "A level made in the workshop.")));
  }

  // ---------- modes ----------
  function paintSeg() { modeSeg.querySelectorAll("button").forEach((b) => b.classList.toggle("on", (b as HTMLElement).dataset.v === mode)); }
  function setMode(m: Mode) {
    if (race.active && m !== "play") { paintSeg(); return; }
    mode = m; paintSeg();
    sw.sheet(false);
    if (m === "solve" && overlay === "off") { overlay = "paths"; paintOverlay(); }
    if (m === "play" && overlay === "paths") { overlay = "off"; paintOverlay(); }
    applyMode();
    if (m !== "edit") startLevel(true);
  }
  function paintOverlay() { ovSeg.querySelectorAll("button").forEach((b) => b.classList.toggle("on", (b as HTMLElement).dataset.v === overlay)); }
  function applyMode() {
    const ed = mode === "edit";
    palette.hidden = !ed; edBar.hidden = !ed;
    pad.hidden = ed || mode === "solve";
    hint.hidden = ed;
    restartBtn.hidden = ed;
    prevBtn.parentElement!.hidden = ed;
    backEd.hidden = !testing || ed;
    solveBtn.textContent = mode === "solve" ? L("Sen oyna", "You play") : L("Çözücü oynasın", "Let the solver play");
    host.stage.classList.toggle("al-editing", ed);
    if (ed || mode === "solve") mn.hide();
    if (ed) { restatic(); paintShop(); host.status(L("Atölye: bir araç seç, tahtaya çiz", "Workshop: pick a tool and draw on the board")); }
    paintShop();
  }

  // ---------- input ----------
  const DIRS: Record<string, number> = { ArrowUp: 0, KeyW: 0, ArrowRight: 1, KeyD: 1, ArrowDown: 2, KeyS: 2, ArrowLeft: 3, KeyA: 3 };
  host.on("keydown", (e) => {
    const el = e.target as HTMLElement | null;
    if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA")) return;
    if (mode === "edit") {
      if ((e.ctrlKey || e.metaKey) && e.code === "KeyZ") { e.preventDefault(); popUndo(); }
      return;
    }
    if (mode !== "play") return;
    if (mn.screen === "levels" || mn.screen === "clear") return;
    if (e.code in DIRS) {
      e.preventDefault();
      const d = DIRS[e.code];
      if (!held.includes(d)) held.push(d);
      wake();
    } else if (e.code === "KeyZ" || e.code === "KeyQ" || e.code === "Comma") { e.preventDefault(); requestDig(-1); }
    else if (e.code === "KeyX" || e.code === "KeyE" || e.code === "Period") { e.preventDefault(); requestDig(1); }
    else if (e.code === "Space" || e.code === "Enter") { e.preventDefault(); tapCard(); }
    else if (e.code === "KeyR" && !race.racing) { e.preventDefault(); restartLevel(true); }
    else if (e.code === "KeyP" || e.code === "Escape") { if (phase === "paused") wake(); else pause(); }
  });
  host.on("keyup", (e) => {
    if (!(e.code in DIRS)) return;
    const d = DIRS[e.code];
    // another key for the same direction may still be down; good enough to drop it
    const i = held.indexOf(d);
    if (i >= 0) held.splice(i, 1);
  });
  const away = () => { if (document.hidden) pause(); };
  document.addEventListener("visibilitychange", away);
  host.onExit(() => document.removeEventListener("visibilitychange", away));

  function requestDig(d: number) {
    if (mode !== "play") return;
    wake();
    digReq = d; digT = 14;
  }
  /** Any input dismisses the intro card and resumes from a pause. */
  function wake() {
    if (mn.screen === "intro" || mn.screen === "pause") mn.hide();
    if (phase === "intro" || phase === "paused") { phase = "run"; host.status(race.active ? L("Yarış! Tüm altını topla ve kaç", "Race! Grab all the gold and get out") : L("Altınları topla", "Collect the gold")); }
  }
  function pause() {
    if (mode !== "play" || phase !== "run" || race.active || !w.started) return;
    phase = "paused"; phaseAt = performance.now();
    host.status(L("Duraklatıldı", "Paused"));
    showPause();
  }
  function tapCard() {
    if (phase === "intro" || phase === "paused") { wake(); return; }
    if (phase === "clear" && !race.active && !mn.open && performance.now() - phaseAt > 600) {
      if (testing) { testing = false; setMode("edit"); return; }
      if (custom || idx >= LEVELS.length - 1) startLevel(true); else pickLevel(idx + 1);
    }
  }
  function playerInput(): Input {
    const dir = held.length ? held[held.length - 1] : touchDir;
    const dig = digT > 0 ? digReq : 0;
    return { dir, dig };
  }

  // ---------- menus ----------
  const fmtSec = (sec: number) => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`;
  function controlsLine(): HTMLElement {
    return isTouch()
      ? h("div", { class: "mn-keys" }, h("span", {}, L("Sol başparmak: yürü, tırman", "Left thumb: walk, climb")), h("span", {}, L("◀ ▶ KAZ: sola, sağa kaz", "◀ ▶ DIG: dig left, right")))
      : h("div", { class: "mn-keys" }, h("span", {}, h("kbd", {}, "← ↑ → ↓"), L("yürü", "move")), h("span", {}, h("kbd", {}, "Z"), h("kbd", {}, "X"), L("kaz", "dig")), h("span", {}, h("kbd", {}, "P"), L("duraklat", "pause")), h("span", {}, h("kbd", {}, "R"), L("baştan", "restart")));
  }
  function goals(bits: number, final: boolean): HTMLElement {
    const par = custom ? 0 : LEVELS[idx].par;
    const rows: [string, number][] = [[L("Tüm altını al, en üste çık", "Take all the gold, climb out"), 1], [L("Gizli mücevheri bul", "Find the hidden gem"), 2], [L(`${fmtSec(par)} içinde bitir`, `Finish within ${fmtSec(par)}`), 4]];
    return h("ul", { class: "mn-goals" }, ...rows.map(([t, b]) => h("li", { class: bits & b && (final || b !== 1) ? "ok" : "" }, h("i", { class: "dot" }), t)));
  }
  function showIntro() {
    if (race.active || mode !== "play") return;
    const l = custom ? null : LEVELS[idx];
    const ch = custom ? null : CHAPTERS[chapterOf(idx)];
    mn.show("intro",
      kicker(custom ? levelTag() : `${L("BÖLÜM", "LEVEL")} ${idx + 1} · ${L(ch!.tr, ch!.en)}`),
      title(levelName()),
      sub(l ? L(l.hintTr, l.hintEn) : L("Tüm altını topla, sonra en üste tırman.", "Take all the gold, then climb to the top.")),
      !custom ? h("div", { class: "al-introrow" }, stars(nStars(starBits[idx])), bestTimes[idx] ? h("small", { class: "al-best" }, `${L("en iyi", "best")} ${fmtTime(bestTimes[idx])}`) : null) : null,
      !custom ? goals(starBits[idx], false) : null,
      buttons([{ label: L("Başla", "Start"), pri: true, icon: PLAY, on: () => wake() }, { label: L("Bölümler", "Levels"), icon: GRID, on: () => showLevels(), hidden: !!custom }]),
      h("p", { class: "mn-sub al-small" }, isTouch() ? L("ya da başparmağını sürükle", "or just drag your thumb") : L("ya da bir yön tuşuna bas", "or press an arrow key")),
      controlsLine());
  }
  function showPause() {
    mn.show("pause", kicker(custom ? levelTag() : `${L("BÖLÜM", "LEVEL")} ${idx + 1} · ${levelName()}`), title(L("Duraklatıldı", "Paused")),
      !custom ? goals(starBits[idx] & ~1 | (w.gemGot ? 2 : 0), false) : null,
      facts([[L("Süre", "Time"), fmtTime(ticks)], [L("Altın", "Gold"), `${w.got}/${w.total}`], [L("Yakalanma", "Caught"), String(deaths)]]),
      buttons([
        { label: L("Devam", "Resume"), pri: true, icon: PLAY, on: () => wake() },
        { label: L("Baştan", "Restart"), icon: AGAIN, on: () => restartLevel(true) },
        { label: L("Bölümler", "Levels"), icon: GRID, on: () => showLevels(), hidden: !!custom },
      ]), controlsLine());
  }
  function showClear(bits: number) {
    const last = !custom && idx >= LEVELS.length - 1;
    const chEnd = !custom && (idx + 1) % 8 === 0;
    const n = bits < 0 ? 0 : nStars(bits);
    mn.show("clear",
      kicker(custom ? levelTag() : `${L("BÖLÜM", "LEVEL")} ${idx + 1} · ${levelName()}`),
      title(last ? L("Ana damar senin!", "The mother lode is yours!") : chEnd ? L("Bölüm tamam · yeni mağara açıldı", "Chapter done · a new cave opens") : L("Bölüm tamam", "Level clear"), "win"),
      bits >= 0 ? stars(n, true) : null,
      bits >= 0 ? goals(bits, true) : null,
      facts([[L("Süre", "Time"), fmtTime(ticks), newBest ? "gold" : ""], ...(custom ? [] : [[L("Hedef", "Par"), fmtSec(LEVELS[idx].par)] as [string, string]]), [L("Yakalanma", "Caught"), String(deaths), deaths ? "bad" : "good"]]),
      buttons([
        { label: testing ? L("Atölyeye dön", "Back to workshop") : last || custom ? L("Tekrar", "Play again") : L("Sonraki bölüm", "Next level"), pri: true, icon: testing ? GRID : last || custom ? AGAIN : NEXT,
          on: () => { mn.hide(); if (testing) { testing = false; setMode("edit"); } else if (custom || last) startLevel(true); else pickLevel(idx + 1); } },
        { label: L("Tekrar", "Replay"), icon: AGAIN, on: () => { mn.hide(); startLevel(true); }, hidden: !!custom || last },
        { label: L("Bölümler", "Levels"), icon: GRID, on: () => showLevels(), hidden: testing },
      ]));
    if (n === 3) setTimeout(() => sfx.clear(3), 1000);
  }
  let shownChapter = -1;
  function showLevels(ch = shownChapter >= 0 ? shownChapter : custom ? 0 : chapterOf(idx)) {
    if (race.active) return;
    if (mode !== "play") { mode = "play"; paintSeg(); applyMode(); }
    shownChapter = ch;
    sw.sheet(false);
    if (phase === "run" && w.started) { phase = "paused"; phaseAt = performance.now(); }
    const from = CHAPTERS[ch].from, to = ch + 1 < CHAPTERS.length ? CHAPTERS[ch + 1].from : LEVELS.length;
    const tiles: Tile[] = [];
    for (let i = from; i < to; i++) tiles.push({
      n: String(i + 1).padStart(2, "0"), name: L(LEVELS[i].tr, LEVELS[i].en), stars: nStars(starBits[i]), locked: !unlocked(i), cur: !custom && i === idx,
      best: bestTimes[i] ? fmtTime(bestTimes[i]) : undefined,
      on: () => { shownChapter = -1; custom = null; testing = false; pickLevel(i); },
    });
    const total = starBits.reduce((a, b) => a + nStars(b), 0);
    const chStars = (c: number) => { const a = CHAPTERS[c].from, b = c + 1 < CHAPTERS.length ? CHAPTERS[c + 1].from : LEVELS.length; let n = 0; for (let i = a; i < b; i++) n += nStars(starBits[i]); return n; };
    const tabs = h("div", { class: "al-chtabs", role: "tablist" }, ...CHAPTERS.map((c, i) => {
      const open = unlocked(c.from);
      return h("button", { type: "button", role: "tab", "aria-selected": String(i === ch), class: `al-chtab${i === ch ? " on" : ""}${open ? "" : " locked"}`, onclick: () => showLevels(i) },
        h("b", {}, L(c.tr, c.en)), h("small", {}, open ? `★ ${chStars(i)} / ${(to - from) * 3}` : L("kilitli", "locked")));
    }));
    mn.show("levels", h("div", { class: "al-mhead" }, kicker(L("ALTIN AVCISI", "GOLD RUSH")), h("span", { class: "al-total" }, `★ ${total} / ${LEVELS.length * 3}`)),
      tabs, grid(tiles, "al-grid"),
      buttons([{ label: L("Geri", "Back"), icon: PLAY, on: () => (phase === "paused" ? showPause() : phase === "clear" ? startLevel(true) : showIntro()) }]),
      h("p", { class: "mn-sub al-small" }, L("Her bölümde üç yıldız: bitir, gizli mücevheri bul, hedef sürede çık.", "Three stars a level: finish it, find the hidden gem, beat the par time.")));
  }

  // ---------- the solver ----------
  function solverInput(): Input {
    if (w.p.act !== IDLE) return NONE;
    if (w.tick < waitUntil) return NONE;
    if (!plan || !planQ.length || w.tick - planAt > 150 || !keepPlan(w, planQ)) {
      plan = livePlan(w, Math.random);
      planQ = plan.steps.slice();
      planAt = w.tick;
      solverStats.replans++;
      solverStats.nodes += plan.nodes;
    }
    const st = planQ.shift();
    if (!st) return NONE;
    if (st.cmd === 6) { waitUntil = w.tick + 20; return NONE; }
    return CMD_INPUT[st.cmd];
  }

  // ---------- the loop ----------
  function report() {
    if (!race.racing) return;
    race.report({ score: w.got, done: finished || gaveUp, finished, label: `${w.got}/${w.total}` });
  }
  function tickOnce() {
    const inp = mode === "solve" ? solverInput() : playerInput();
    const wasDig = w.p.act === DIG, wasAct = w.p.act;
    step(w, inp, think);
    footfall(wasAct);
    if (!wasDig && w.p.act === DIG) digT = 0;
    if (digT > 0) digT--;
    ticks++;
    for (const e of w.ev) onEvent(e);
    w.ev.length = 0;
  }
  /** Footsteps, rungs, hand-over-hand and landings follow the runner's moves; brick refills start grinding. */
  function footfall(wasAct: number) {
    const p = w.p;
    if (p.t === 0 && p.to !== p.c && (p.act === WALK || p.act === CLIMB)) {
      const here = kind(w, p.c), there = kind(w, p.to);
      if (here === BAR || (p.act === WALK && there === BAR)) als.bar();
      else if (p.act === CLIMB || here === LADDER) als.rung();
      else als.step();
    }
    if (wasAct === FALL && p.act !== FALL && p.act !== DEAD) als.land();
    for (const hl of w.holes) if (hl.t === TM.dig + TM.open + 1) { als.refill(); break; }
  }
  function onEvent(e: Ev) {
    const now = performance.now();
    switch (e.k) {
      case "gold": als.gold(); burst(e.c, COL.gold, 12, -0.6); fly(e.c); report(); break;
      case "gem": als.gem(); burst(e.c, COL.gem, 16, -0.5); fly(e.c, true); break;
      case "dig": als.dig(); burst(e.c, COL.brickHi, 9, -0.3, 0.2); break;
      case "trap": als.trap(); burst(e.c, "#d8c6b0", 6, -0.4); break;
      case "kill": als.crushed(); burst(e.c, COL.brick, 10, -0.2); break;
      case "spawn": als.spawn(); burst(e.c, "#ff9aae", 8, -0.2); break;
      case "carry": als.carry(); break;
      case "drop": als.drop(); break;
      case "open": als.open(); break;
      case "fill": break;
      case "exit": exitAt = now; sfx.point(); als.exit(); flash = { t0: now, text: L("ÇIKIŞ AÇILDI", "EXIT OPEN") }; host.status(L("Çıkış merdiveni belirdi: en üste tırman!", "The exit ladder is up: climb to the top!"), "good"); break;
      case "win": win(); break;
      case "caught": case "crushed": die(e.k); break;
      default: break;
    }
  }
  function die(why: "caught" | "crushed") {
    deaths++;
    stopT = 0.16;
    phase = "dead"; phaseAt = performance.now();
    shake = 1;
    sfx.lose();
    navigator.vibrate?.([30, 40, 70]);
    const [px, py] = pos(w.p);
    for (let i = 0; i < 18; i++) {
      const a = Math.random() * Math.PI * 2, v = 1.5 + Math.random() * 3;
      bits.push({ x: px + 0.5, y: py + 0.5, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 2, life: 0, max: 0.6 + Math.random() * 0.4, col: i % 3 ? COL.player : COL.playerAcc, sz: 0.1, g: 8 });
    }
    host.status(why === "caught" ? L("Yakalandın! Bölüm baştan", "Caught! Back to the start") : L("Delik üstüne kapandı! Bölüm baştan", "The hole closed on you! Back to the start"), "bad");
    report();
  }
  function win() {
    phase = "clear"; phaseAt = performance.now();
    sfx.win();
    if (race.racing) { finished = true; giveUp.hidden = true; report(); host.status(`${L("Bitirdin", "Finished")} · ${fmtTime(ticks)} · ${L("diğerleri bekleniyor", "waiting for the others")}`, "good"); return; }
    if (!custom && mode === "play") {
      const prev = bestTimes[idx];
      if (!prev || ticks < prev) { bestTimes[idx] = ticks; save("altin.best", bestTimes); newBest = true; }
      const bits = 1 | (w.gemGot ? 2 : 0) | (ticks <= LEVELS[idx].par * 60 ? 4 : 0);
      starBits[idx] |= bits;
      save("altin.stars", starBits);
      paintLevels();
      setTimeout(() => { if (!host.closed && phase === "clear" && mode === "play") showClear(bits); }, 900);
    } else if (mode === "play") setTimeout(() => { if (!host.closed && phase === "clear" && mode === "play") showClear(-1); }, 900);
    host.status(`${L("Bölüm tamam", "Level clear")} · ${fmtTime(ticks)}`, "good");
    if (mode === "solve") setTimeout(() => {
      if (host.closed || mode !== "solve" || phase !== "clear") return;
      if (custom || idx >= LEVELS.length - 1) startLevel(true); else { idx++; save("altin.lv", idx); startLevel(true); }
    }, 2600);
  }
  function burst(c: number, colr: string, n: number, up: number, spread = 1) {
    const x = col(c) + 0.5, y = row(c) + 0.5;
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, v = (0.8 + Math.random() * 2.2) * spread + 0.6;
      bits.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v + up * 3, life: 0, max: 0.35 + Math.random() * 0.35, col: colr, sz: 0.07 + Math.random() * 0.06, g: 6 });
    }
  }

  // ---------- drawing ----------
  let f: Frame = frame(CW, CH);
  let layer: HTMLCanvasElement | null = null;
  function resize() {
    const r = canvas.getBoundingClientRect();
    if (!r.width) return;
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    const bw = Math.round(r.width * dpr), bh = Math.round((r.width * CH / CW) * dpr);
    if (bw === canvas.width && bh === canvas.height && layer) return;
    canvas.width = bw; canvas.height = bh;
    f = frame(bw, bh);
    restatic();
  }
  function restatic() { layer = paintStatic(f, mode === "edit" ? draft.tiles : w.tiles, mode === "edit"); }
  const ro = typeof ResizeObserver === "function" ? new ResizeObserver(() => resize()) : null;
  ro?.observe(canvas);
  host.onExit(() => ro?.disconnect());
  const warmS = () => setTimeout(() => als.warm(), 60);
  als.warm();
  window.addEventListener("pointerup", warmS, { once: true });
  window.addEventListener("keydown", warmS, { once: true });
  host.onExit(() => { window.removeEventListener("pointerup", warmS); window.removeEventListener("keydown", warmS); });

  const board = () => g.setTransform(f.s, 0, 0, f.s, f.ox, f.oy);
  const logical = () => { const k = f.bw / CW; g.setTransform(k, 0, 0, k, 0, 0); };

  function draw(now: number, dt: number) {
    if (!layer) resize();
    if (!layer) return;
    g.setTransform(1, 0, 0, 1, 0, 0);
    let sx = 0, sy = 0;
    if (shake > 0) { shake = Math.max(0, shake - dt * 3); sx = Math.round((Math.random() - 0.5) * 6 * shake * f.s); sy = Math.round((Math.random() - 0.5) * 6 * shake * f.s); }
    g.drawImage(layer, sx, sy);
    if (mode === "edit") { drawEditor(now); return; }
    g.save(); g.translate(sx, sy);
    drawLights(g, f, now, reduced);
    for (const ho of w.holes) drawHole(g, f, ho, now);
    // the exit ladder rises from the bottom
    if (w.exit) {
      const cells: number[] = [];
      for (let c = 0; c < N; c++) if (w.tiles[c] === EXIT) cells.push(c);
      cells.sort((a, b) => b - a);
      cells.forEach((c, i) => {
        const k = Math.max(0, Math.min(1, ((now - exitAt) - i * 90) / 260));
        if (k <= 0) return;
        const x = f.ox + col(c) * f.tp, y = f.oy + row(c) * f.tp;
        g.globalAlpha = k;
        g.fillStyle = "rgba(255,211,77,.10)"; g.fillRect(x, y, f.tp, f.tp);
        ladder(g, x, y, f.tp, "#ffd34d");
        g.globalAlpha = 1;
      });
      // a shimmer climbs the fresh ladder
      const k = ((now - exitAt) % 1600) / 1600;
      if (cells.length && !reduced) {
        const c0 = cells[0], c1 = cells[cells.length - 1];
        const x = f.ox + (col(c0) + 0.5) * f.tp, y0 = f.oy + (row(c0) + 1) * f.tp, y1 = f.oy + row(c1) * f.tp;
        const y = y0 + (y1 - y0) * k;
        g.globalCompositeOperation = "lighter"; g.globalAlpha = 0.6;
        g.drawImage(glow("255,220,110"), x - f.tp, y - f.tp, f.tp * 2, f.tp * 2);
        g.globalAlpha = 1; g.globalCompositeOperation = "source-over";
      }
    }
    if (overlay === "graph" && !race.active) drawGraph();
    if (mode === "solve" && plan && overlay !== "off") drawDanger();
    // gold
    for (let c = 0; c < N; c++) {
      if (w.gold[c]) drawGold(g, f.ox + (col(c) + 0.5) * f.tp, f.oy + (row(c) + 1) * f.tp - f.tp * 0.1, f.tp, now, c);
      if (w.gems[c]) drawGem(g, f.ox + (col(c) + 0.5) * f.tp, f.oy + (row(c) + 0.55) * f.tp, f.tp, now, reduced);
    }
    board();
    // figures
    const ink = (k: number) => COL.guards[k % COL.guards.length];
    for (const gd of w.guards) {
      if (gd.act === DEAD) continue;
      if (gd.act === TRAPPED || gd.act === OUT) {
        // clip to the hole so the guard looks sunk into it
        g.save(); g.beginPath(); g.rect(col(gd.c) * TILE - 4, (row(gd.c) - 1) * TILE, TILE + 8, TILE * 2); g.clip();
        figure(g, gd, w, w.tick, ink(gd.style), "#ffe066", true);
        g.restore();
      } else figure(g, gd, w, w.tick, ink(gd.style), "#ffe066", true);
      if (gd.gold >= 0) carried(g, gd, now);
    }
    const dead = phase === "dead";
    if (!dead || (now - phaseAt) < 120) { lamp(g, w.p); figure(g, w.p, w, w.tick, COL.player, COL.playerAcc, false); }
    // overlays: guard paths and the solver's plan
    if (overlay !== "off" && !race.active) {
      for (const gd of w.guards) if (gd.act !== DEAD && gd.path.length) pathLine(gd, ink(gd.style));
      if (mode === "solve" && plan) planLine();
    }
    // particles
    for (const b of bits) { b.life += dt; b.x += b.vx * dt; b.y += b.vy * dt; b.vy += b.g * dt; }
    bits = bits.filter((b) => b.life < b.max);
    for (const b of bits) { g.globalAlpha = 1 - b.life / b.max; g.fillStyle = b.col; g.fillRect((b.x - b.sz / 2) * TILE, (b.y - b.sz / 2) * TILE, b.sz * TILE, b.sz * TILE); }
    g.globalAlpha = 1;
    g.restore();
    drawHud(now);
    drawFly(now);
    drawFlash(now);
    drawCards(now);
  }
  /** Gold and gems fly up to the counter in the HUD. */
  function drawFly(now: number) {
    if (!flying.length) return;
    logical();
    const u = Math.min(1.3, ui());
    flying = flying.filter((p) => now - p.t0 < 520);
    for (const p of flying) {
      const k = (now - p.t0) / 520, e = k * k * (3 - 2 * k);
      const sx = (f.ox + p.x * f.tp) * CW / f.bw, sy = (f.oy + p.y * f.tp) * CW / f.bw;
      const tx = p.gem ? CW / 2 + 62 * u : CW / 2 - 26 * u, ty = HUD / 2;
      const x = sx + (tx - sx) * e, y = sy + (ty - sy) * e - Math.sin(k * Math.PI) * 30;
      g.globalAlpha = k > 0.85 ? (1 - k) / 0.15 : 1;
      if (p.gem) drawGem(g, x, y, 18, now, true); else drawGold(g, x, y + 4, 16, now, 0, false);
      g.globalAlpha = 1;
    }
  }
  function drawFlash(now: number) {
    if (!flash) return;
    const k = (now - flash.t0) / 1700;
    if (k > 1) { flash = null; return; }
    logical();
    const a = k < 0.1 ? k / 0.1 : k > 0.75 ? (1 - k) / 0.25 : 1;
    const y = HUD + (CH - HUD) * 0.18;
    g.globalAlpha = a;
    const gr = g.createLinearGradient(0, 0, CW, 0);
    gr.addColorStop(0, "rgba(20,14,4,0)"); gr.addColorStop(0.3, "rgba(20,14,4,.8)"); gr.addColorStop(0.7, "rgba(20,14,4,.8)"); gr.addColorStop(1, "rgba(20,14,4,0)");
    g.fillStyle = gr; g.fillRect(0, y - 18, CW, 36);
    g.fillStyle = "#ffd34d"; g.font = sized("900 20px system-ui, sans-serif", ui()); g.textAlign = "center"; g.textBaseline = "middle";
    g.fillText(flash.text, CW / 2, y + 1);
    g.textBaseline = "alphabetic"; g.globalAlpha = 1;
  }
  function center(c: number): [number, number] { return [(col(c) + 0.5) * TILE, (row(c) + 0.5) * TILE]; }
  function pathLine(a: World["guards"][number], colr: string) {
    const [px, py] = pos(a);
    g.strokeStyle = colr; g.globalAlpha = 0.7; g.lineWidth = 1.6; g.setLineDash([3, 4]); g.lineCap = "round";
    g.beginPath(); g.moveTo((px + 0.5) * TILE, (py + 0.5) * TILE);
    for (const c of a.path) { const [x, y] = center(c); g.lineTo(x, y); }
    g.stroke(); g.setLineDash([]);
    const m = minds.get(a);
    if (m) { const [x, y] = center(m.target); g.beginPath(); g.arc(x, y, 4, 0, Math.PI * 2); g.stroke(); }
    g.globalAlpha = 1;
  }
  function planLine() {
    const cells = planQ.flatMap((s) => s.via);
    if (!cells.length) return;
    const [px, py] = pos(w.p);
    g.strokeStyle = "#ffd34d"; g.lineWidth = 2.2; g.globalAlpha = 0.85; g.lineCap = "round"; g.lineJoin = "round";
    g.beginPath(); g.moveTo((px + 0.5) * TILE, (py + 0.5) * TILE);
    for (const c of cells) { const [x, y] = center(c); g.lineTo(x, y); }
    g.stroke();
    const [tx, ty] = center(cells[cells.length - 1]);
    g.fillStyle = "#ffd34d"; g.beginPath(); g.arc(tx, ty, 3.2, 0, Math.PI * 2); g.fill();
    g.globalAlpha = 1;
  }
  function drawDanger() {
    if (!plan) return;
    const d = plan.danger;
    for (let c = 0; c < N; c++) {
      if (d[c] > 90) continue;
      g.fillStyle = `rgba(255,77,109,${0.05 + 0.13 * (1 - d[c] / 90)})`;
      g.fillRect(f.ox + col(c) * f.tp, f.oy + row(c) * f.tp, f.tp, f.tp);
    }
  }
  function drawGraph() {
    const key = w.holes.map((x) => x.c + (x.t > 14 ? "o" : "d")).join(",") + (w.exit ? "e" : "");
    if (key !== edgesKey) {
      // only the part of the graph anyone can actually get to (no arrows in the open air)
      const all = graph(w), out = new Map<number, Edge[]>();
      for (const e of all) { const l = out.get(e.a); if (l) l.push(e); else out.set(e.a, [e]); }
      const seen = new Set<number>([w.lv.player, ...w.lv.guards, cellOf(w.p)]), q = [...seen];
      while (q.length) { const c = q.pop()!; for (const e of out.get(c) ?? []) if (!seen.has(e.b)) { seen.add(e.b); q.push(e.b); } }
      edges = all.filter((e) => seen.has(e.a));
      edgesKey = key;
    }
    const t = f.tp;
    g.lineWidth = Math.max(1, t / 16);
    for (const e of edges) {
      const ax = f.ox + (col(e.a) + 0.5) * t, ay = f.oy + (row(e.a) + 0.5) * t, bx = f.ox + (col(e.b) + 0.5) * t, by = f.oy + (row(e.b) + 0.5) * t;
      if (e.k === E_WALK) { if (e.b < e.a) continue; g.strokeStyle = "rgba(63,216,255,.28)"; }
      else if (e.k === E_FALL) g.strokeStyle = "rgba(255,138,61,.55)";
      else { if (e.b < e.a) continue; g.strokeStyle = "rgba(125,255,106,.35)"; }
      g.beginPath(); g.moveTo(ax, ay); g.lineTo(bx, by); g.stroke();
      if (e.k === E_FALL) { g.fillStyle = "rgba(255,138,61,.7)"; g.beginPath(); g.moveTo(bx - t * 0.12, by - t * 0.28); g.lineTo(bx + t * 0.12, by - t * 0.28); g.lineTo(bx, by - t * 0.1); g.fill(); }
    }
    g.fillStyle = "rgba(255,255,255,.35)";
    const r = Math.max(1, Math.round(t / 12));
    const seen = new Set<number>();
    for (const e of edges) for (const c of [e.a, e.b]) if (!seen.has(c)) { seen.add(c); g.fillRect(f.ox + (col(c) + 0.5) * t - r / 2, f.oy + (row(c) + 0.5) * t - r / 2, r, r); }
  }
  function drawHud(now: number) {
    logical();
    const y = HUD / 2 + 1, u = Math.min(1.3, ui());
    g.textBaseline = "middle";
    g.font = sized("800 11px ui-monospace, monospace", u); g.textAlign = "left";
    g.fillStyle = "#ffd34d"; g.fillText(levelTag(), 10, y);
    const tagW = g.measureText(levelTag()).width;
    g.font = sized("600 12px system-ui, sans-serif", u); g.fillStyle = "rgba(243,239,230,.8)";
    g.fillText(levelName(), 18 + tagW, y);
    // gold counter
    const left = w.total - w.got;
    g.textAlign = "center";
    drawGold(g, CW / 2 - 26 * u, y + 5, 15 * u, now, 0, false);
    g.font = sized("800 13px ui-monospace, monospace", u); g.fillStyle = left ? "#f3efe6" : "#ffd34d";
    g.fillText(`${w.got}/${w.total}`, CW / 2 + 6 * u, y);
    if (w.lv.gems?.length) { g.globalAlpha = w.gemGot ? 1 : 0.3; drawGem(g, CW / 2 + 62 * u, y, 18 * u, now, true); g.globalAlpha = 1; }
    g.textAlign = "right";
    g.font = sized("700 12px ui-monospace, monospace", u);
    g.fillStyle = !custom && mode === "play" && ticks > LEVELS[idx].par * 60 ? "rgba(255,138,61,.85)" : "rgba(243,239,230,.75)";
    const tt = fmtTime(ticks) + (deaths ? `  ✕${deaths}` : "");
    g.fillText(mode === "solve" ? `AI · ${tt}` : tt, CW - (pauseBtn.hidden ? 10 : 44), y);
    g.textBaseline = "alphabetic";
  }
  function card(now: number, from: number, lines: [string, string, number][], dim = 0.62) {
    logical();
    const k = Math.min(1, (now - from) / 260);
    g.fillStyle = `rgba(6,5,12,${dim * k})`; g.fillRect(0, HUD, CW, CH - HUD);
    g.globalAlpha = k; g.textAlign = "center";
    const u = ui();
    let y = HUD + (CH - HUD) / 2 - (lines.length - 1) * 14 * u;
    for (const [text, font, gap] of lines) {
      g.font = sized(font, u);
      g.fillStyle = font.includes("800 34") ? "#ffd34d" : font.includes("600 13") ? "rgba(243,239,230,.72)" : "#f3efe6";
      wrapText(text, CW / 2, y, CW * (u > 1.2 ? 0.86 : 0.7), 18 * u); y += gap * u;
    }
    g.globalAlpha = 1;
  }
  /** Text scale: small boards (phones held upright) get larger type so it stays readable. */
  function ui() { const cw = canvas.clientWidth || CW; return Math.max(1, Math.min(1.55, 560 / cw)); }
  const sized = (font: string, u: number) => font.replace(/(\d+)px/, (_, n) => `${Math.round(Number(n) * u)}px`);
  function wrapText(text: string, x: number, y: number, max: number, lh: number) {
    const words = text.split(" ");
    let line = "", yy = y;
    for (const wd of words) {
      const t = line ? line + " " + wd : wd;
      if (g.measureText(t).width > max && line) { g.fillText(line, x, yy); line = wd; yy += lh; } else line = t;
    }
    g.fillText(line, x, yy);
  }
  function drawCards(now: number) {
    if (mn.open) return;
    if (phase === "paused" && !race.active) return;
    if (phase === "intro") {
      const l = custom ? null : LEVELS[idx];
      card(now, phaseAt, [
        [custom ? levelTag() : `${L("BÖLÜM", "LEVEL")} ${idx + 1}`, "700 12px ui-monospace, monospace", 40],
        [levelName(), "800 34px system-ui, sans-serif", 38],
        [l ? L(l.hintTr, l.hintEn) : L("Tüm altını topla, sonra en üste tırman.", "Take all the gold, then climb to the top."), "600 13px system-ui, sans-serif", 62],
        [mode === "solve" ? L("çözücü başlıyor…", "the solver is starting…") : isTouch() ? L("başlamak için sürükle", "drag to start") : L("başlamak için bir yön tuşuna bas", "press an arrow key to start"), "600 12px system-ui, sans-serif", 0],
      ]);
    } else if (phase === "clear") {
      const best = !custom ? bestTimes[idx] : 0;
      card(now, phaseAt, [
        [L("BÖLÜM TAMAM", "LEVEL CLEAR"), "700 12px ui-monospace, monospace", 44],
        [fmtTime(ticks), "800 34px system-ui, sans-serif", 34],
        [newBest ? L("★ en iyi süre", "★ best time") : best ? `${L("en iyi", "best")} ${fmtTime(best)}` : deaths ? `${deaths} ${L("kez yakalandın", "times caught")}` : " ", "600 13px system-ui, sans-serif", 40],
        [race.active ? L("diğerleri bekleniyor", "waiting for the others") : mode === "solve" ? L("çözücü sonraki bölüme geçiyor", "the solver moves on") : testing ? L("atölyeye dönmek için dokun", "tap to return to the workshop") : isTouch() ? L("devam için dokun", "tap to continue") : L("devam için Enter", "Enter to continue"), "600 12px system-ui, sans-serif", 0],
      ], 0.55);
    } else if (phase === "paused") {
      card(now, phaseAt, [[L("DURAKLADI", "PAUSED"), "800 34px system-ui, sans-serif", 34], [L("devam için bir yön", "any direction to go on"), "600 13px system-ui, sans-serif", 0]]);
    } else if (phase === "dead") {
      const k = Math.min(1, (now - phaseAt) / 900);
      logical();
      g.fillStyle = `rgba(255,40,70,${0.18 * (1 - k)})`; g.fillRect(0, HUD, CW, CH - HUD);
    }
  }

  // ---------- workshop ----------
  const TOOLS: [Tool, string, string][] = [
    ["brick", "Tuğla", "Brick"], ["solid", "Beton", "Concrete"], ["ladder", "Merdiven", "Ladder"], ["bar", "Çubuk", "Bar"],
    ["trap", "Sahte", "Fake"], ["exit", "Çıkış", "Exit"], ["gold", "Altın", "Gold"], ["guard", "Bekçi", "Guard"],
    ["player", "Sen", "You"], ["empty", "Sil", "Erase"],
  ];
  const toolTile: Partial<Record<Tool, number>> = { empty: EMPTY, brick: BRICK, solid: SOLID, ladder: LADDER, bar: BAR, trap: TRAP, exit: EXIT };
  function icon(t: Tool): HTMLCanvasElement {
    const c = document.createElement("canvas");
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const sz = Math.round(26 * dpr);
    c.width = c.height = sz;
    const x = c.getContext("2d")!;
    if (t in toolTile && t !== "empty") tile(x, toolTile[t]!, 0, 0, sz, true);
    else if (t === "gold") drawGold(x, sz / 2, sz * 0.82, sz, 0, 0, false);
    else if (t === "empty") { x.strokeStyle = "#8f8b82"; x.lineWidth = 2 * dpr; x.strokeRect(sz * 0.2, sz * 0.2, sz * 0.6, sz * 0.6); x.beginPath(); x.moveTo(sz * 0.2, sz * 0.8); x.lineTo(sz * 0.8, sz * 0.2); x.stroke(); }
    else {
      x.setTransform(sz / TILE, 0, 0, sz / TILE, 0, 0);
      const a = { c: 0, to: 0, t: 0, dur: 1, act: IDLE, face: 1, gold: -1, wait: 0, lift: -1, id: 0, style: 0, path: [], home: 0, stuck: 0 };
      figure(x, a, { tiles: new Uint8Array(N), holes: [], exit: false, guards: [] }, 0, t === "guard" ? COL.guards[0] : COL.player, t === "guard" ? "#ffe066" : COL.playerAcc, t === "guard");
    }
    return c;
  }
  palette.append(...TOOLS.map(([t, tr, en]) => h("button", { class: `al-tool${t === tool ? " on" : ""}`, "data-t": t, type: "button", title: L(tr, en), onclick: () => {
    tool = t; palette.querySelectorAll(".al-tool").forEach((b) => b.classList.toggle("on", (b as HTMLElement).dataset.t === t));
  } }, icon(t), h("span", {}, L(tr, en)))));
  /** Workshop levels carry no written name: a fixed one is made from the level code ("Atölye #A3F2"). */
  function codeName(code: string): string {
    let hsh = 2166136261;
    for (let i = 0; i < code.length; i++) hsh = Math.imul(hsh ^ code.charCodeAt(i), 16777619);
    return `${L("Atölye", "Workshop")} #${((hsh >>> 0) % 65536).toString(16).toUpperCase().padStart(4, "0")}`;
  }
  edBar.append(
    h("button", { class: "btn pri", type: "button", onclick: () => testDraft() }, L("▶ Dene", "▶ Try it")),
    h("button", { class: "btn", type: "button", onclick: () => verify() }, L("✓ Doğrula ve paylaş", "✓ Verify & share")),
    h("button", { class: "btn", type: "button", onclick: () => popUndo() }, L("Geri al", "Undo")),
    h("button", { class: "btn", type: "button", onclick: () => { pushUndo(); draft = blank(); changed(); } }, L("Temizle", "Clear")),
    h("button", { class: "btn", type: "button", onclick: () => { pushUndo(); draft = custom ? cloneLv(custom.lv) : parse(LEVELS[idx].rows); changed(); } }, L("Bu bölümü kopyala", "Copy this level")),
  );
  function cloneLv(l: Level): Level { return { name: l.name, tiles: l.tiles.slice(), gold: l.gold.slice(), player: l.player, guards: l.guards.slice() }; }
  function pushUndo() { undo.push(encode(draft)); if (undo.length > 60) undo.shift(); }
  function popUndo() { const c = undo.pop(); if (c) { const l = decode(c); if (l) { draft = l; changed(); } } }
  function changed() {
    save("altin.draft", encode(draft));
    verified = null;
    restatic();
    paintShop();
  }
  function testDraft() {
    if (draft.player < 0) { host.status(L("Önce kendini (Sen) yerleştir", "Place yourself (You) first"), "warn"); return; }
    if (!draft.gold.length) { host.status(L("En az bir altın koy", "Put down at least one bar of gold"), "warn"); return; }
    const code = encode(draft);
    custom = { lv: decode(code, "")!, code, name: codeName(code) };
    testing = true;
    mode = "play"; paintSeg(); applyMode();
    startLevel(true);
  }
  function verify() {
    if (verifying) return;
    const code = encode(draft);
    if (draft.player < 0 || !draft.gold.length) { verified = { code, sol: { ok: false, cmds: [], cells: [], ticks: 0, nodes: 0, why: draft.player < 0 ? "player" : "gold" } }; paintShop(); return; }
    verifying = true; paintShop();
    runJob<Solution>("altin.solve", { code }).promise.then((sol) => {
      verifying = false;
      verified = { code, sol };
      paintShop();
      if (sol.ok) sfx.point();
    }).catch(() => { verifying = false; paintShop(); });
  }
  function shareUrl(code: string) {
    // the app has no web address of its own: links from it point at the web version. No name goes in the link.
    const app = !!(window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor?.isNativePlatform?.() || !/^https?:$/.test(location.protocol);
    const base = app ? "https://numanak.com/meydan/" : `${location.origin}${location.pathname}`;
    return `${base}#/altin?l=${code}`;
  }
  function paintShop() {
    shopInfo.replaceChildren();
    if (mode !== "edit") {
      shopInfo.append(h("button", { class: "btn", onclick: () => setMode("edit") }, L("Atölyeyi aç", "Open the workshop")));
      if (custom && !testing) shopInfo.append(h("p", { class: "al-p" }, `${L("Şu an oynanan", "Now playing")}: ${custom.name}`));
      return;
    }
    const nGold = draft.gold.length, nG = draft.guards.length;
    shopInfo.append(h("p", { class: "al-p" }, codeName(encode(draft))), h("div", { html: stats([[L("Altın", "Gold"), `${nGold}/${MAX_GOLD}`], [L("Bekçi", "Guards"), `${nG}/${MAX_GUARDS}`]]) }));
    const why: Record<string, string> = {
      player: L("Kendini (Sen) yerleştirmedin.", "You haven't placed yourself (You)."),
      gold: L("En az bir altın gerekli.", "At least one bar of gold is needed."),
      stuck: L("Planlayıcı bir yol bulamadı: bazı altınlar ya da çıkış (en üst satıra uzanan Çıkış merdiveni) ulaşılamaz görünüyor.", "The planner found no way: some gold or the exit (an Exit ladder reaching the top row) looks out of reach."),
      budget: L("Planlayıcı arama sınırına takıldı; bölümü biraz sadeleştir.", "The planner hit its search limit; simplify the level a little."),
      code: L("Bölüm okunamadı.", "The level could not be read."),
    };
    if (verifying) shopInfo.append(h("p", { class: "al-p al-wait" }, L("Planlayıcı bölümü çözüyor…", "The planner is solving the level…")));
    else if (verified && verified.code === encode(draft)) {
      if (verified.sol.ok) {
        const url = shareUrl(verified.code);
        const inp = h("input", { class: "al-link", type: "text", readonly: true, value: url }) as HTMLInputElement;
        const copy = h("button", { class: "btn pri", onclick: () => { navigator.clipboard?.writeText(url).then(() => { copy.textContent = L("Kopyalandı", "Copied"); }, () => { inp.select(); }); } }, L("Bağlantıyı kopyala", "Copy link"));
        shopInfo.append(h("p", { class: "al-p al-ok" }, `${L("Çözülebilir", "Solvable")} ✓ · ${verified.sol.cmds.length} ${L("hamle", "moves")} · ${fmtTime(verified.sol.ticks)} · ${fmt(verified.sol.nodes)} ${L("durum", "states")}`), inp, copy);
      } else shopInfo.append(h("p", { class: "al-p al-bad" }, why[verified.sol.why ?? "stuck"] ?? why.stuck));
    } else shopInfo.append(h("p", { class: "al-p" }, L("Paylaşmak için önce “Doğrula ve paylaş”a bas.", "Press “Verify & share” to get a link.")));
  }

  // painting on the board
  let painting = false, lastCell = -1, erasing = false;
  function cellAt(e: PointerEvent): number {
    const r = canvas.getBoundingClientRect();
    const bx = ((e.clientX - r.left) / r.width) * f.bw, by = ((e.clientY - r.top) / r.height) * f.bh;
    const x = Math.floor((bx - f.ox) / f.tp), y = Math.floor((by - f.oy) / f.tp);
    return x < 0 || y < 0 || x >= W || y >= H ? -1 : y * W + x;
  }
  function paintCell(c: number) {
    if (c < 0 || c === lastCell) return;
    lastCell = c;
    const t: Tool = erasing ? "empty" : tool;
    const gi = draft.gold.indexOf(c), ei = draft.guards.indexOf(c);
    const clearThings = () => { if (gi >= 0) draft.gold.splice(gi, 1); const e2 = draft.guards.indexOf(c); if (e2 >= 0) draft.guards.splice(e2, 1); if (draft.player === c) draft.player = -1; };
    if (t in toolTile) {
      if (draft.tiles[c] === toolTile[t] && gi < 0 && ei < 0 && draft.player !== c) return;
      clearThings();
      draft.tiles[c] = toolTile[t]!;
    } else {
      if (draft.tiles[c] !== EMPTY) draft.tiles[c] = EMPTY;
      if (t === "gold") { if (gi >= 0) return; if (draft.gold.length >= MAX_GOLD) { host.status(L("Altın sınırı doldu", "Gold limit reached"), "warn"); return; } clearThings(); draft.gold.push(c); }
      else if (t === "guard") { if (ei >= 0) return; if (draft.guards.length >= MAX_GUARDS) { host.status(L("En fazla 6 bekçi", "At most 6 guards"), "warn"); return; } clearThings(); draft.guards.push(c); }
      else if (t === "player") { clearThings(); draft.player = c; }
    }
    sfx.tick();
    changed();
  }
  canvas.addEventListener("pointerdown", (e) => {
    if (mode !== "edit") return;
    e.preventDefault();
    canvas.setPointerCapture?.(e.pointerId);
    painting = true; lastCell = -1; erasing = e.button === 2;
    pushUndo();
    paintCell(cellAt(e));
  });
  canvas.addEventListener("pointermove", (e) => { if (painting && mode === "edit") paintCell(cellAt(e)); });
  for (const ev of ["pointerup", "pointercancel", "lostpointercapture"]) canvas.addEventListener(ev, () => { painting = false; });
  canvas.addEventListener("contextmenu", (e) => { if (mode === "edit") e.preventDefault(); });

  function drawEditor(now: number) {
    for (const c of draft.gold) drawGold(g, f.ox + (col(c) + 0.5) * f.tp, f.oy + (row(c) + 1) * f.tp - f.tp * 0.1, f.tp, now, c);
    board();
    const env = { tiles: draft.tiles, holes: [], exit: false, guards: [] };
    const mk = (c: number, st: number) => ({ c, to: c, t: 0, dur: 1, act: IDLE, face: 1, gold: -1, wait: 0, lift: -1, id: 0, style: st, path: [], home: c, stuck: 0 });
    draft.guards.forEach((c, i) => figure(g, mk(c, i % 3), env, 0, COL.guards[i % 3], "#ffe066", true));
    if (draft.player >= 0) figure(g, mk(draft.player, 0), env, 0, COL.player, COL.playerAcc, false);
    logical();
    g.textBaseline = "middle"; g.textAlign = "left"; g.font = "800 11px ui-monospace, monospace"; g.fillStyle = "#ffd34d";
    g.fillText(L("ATÖLYE", "WORKSHOP"), 10, HUD / 2 + 1);
    g.font = "600 12px system-ui, sans-serif"; g.fillStyle = "rgba(243,239,230,.7)";
    g.fillText(codeName(encode(draft)), 84, HUD / 2 + 1);
    g.textAlign = "right"; g.fillStyle = "rgba(243,239,230,.5)";
    g.fillText(isTouch() ? L("dokun ve sürükle", "tap and drag") : L("sol tık çiz · sağ tık sil", "left click draw · right click erase"), CW - 10, HUD / 2 + 1);
    g.textBaseline = "alphabetic";
  }

  // ---------- console ----------
  function updatePanel() {
    const stateName = (a: World["guards"][number]) => a.act === DEAD ? L("yeniden doğuyor", "respawning") : a.act === TRAPPED ? L("delikte", "in a hole") : a.act === OUT ? L("çıkıyor", "climbing out") : !w.started ? L("bekliyor", "waiting") : a.gold >= 0 ? L("altın taşıyor", "carrying gold") : L("kovalıyor", "chasing");
    if (!w.guards.length) guardInfo.innerHTML = `<p class="al-p">${L("Bu bölümde bekçi yok.", "No guards in this level.")}</p>`;
    else guardInfo.innerHTML = `<div class="al-guards">${w.guards.map((a, i) => {
      const st = STYLES[a.style], m = minds.get(a);
      const eta = m && m.reach && a.act !== DEAD && a.act !== TRAPPED ? `${(m.cost / 60).toFixed(1)} s` : "—";
      return `<div class="al-gr"><i style="background:${COL.guards[a.style % 3]}"></i><b>${i + 1} · ${L(st.tr, st.en)}</b><span>${stateName(a)}</span><em>${a.path.length ? `${a.path.length} ${L("kare", "cells")} · ${eta}` : "—"}</em><small>${L(st.noteTr, st.noteEn)}</small></div>`;
    }).join("")}</div>`;
    if (mode === "solve" && plan) {
      const mName = { gold: L("altına gidiyor", "heading for gold"), exit: L("çıkışa gidiyor", "heading for the exit"), trap: L("tuzak kazıyor", "digging a trap"), flee: L("kaçıyor", "retreating"), bold: L("riske giriyor", "taking a risk"), idle: L("bekliyor", "waiting") }[plan.mode];
      const pd = plan.danger[cellOf(w.p)];
      solveInfo.innerHTML = stats([[L("Karar", "Decision"), mName], [L("Plan", "Plan"), `${planQ.length} ${L("adım", "steps")}`], [L("Yeniden plan", "Replans"), fmt(solverStats.replans)], [L("Taranan durum", "States searched"), fmt(solverStats.nodes)], [L("En yakın bekçi", "Nearest guard"), pd === Infinity ? "—" : `${(pd / 60).toFixed(1)} s`], [L("Altın", "Gold"), `${w.got}/${w.total}`]]);
    } else solveInfo.innerHTML = `<p class="al-p">${race.active ? L("Yarışta çözücü kapalı.", "The solver is off during a race.") : L("Çözücüyü başlatınca kararları burada görünür; planı tahtada altın çizgiyle, bekçilerin erişebildiği kareler kırmızıyla çizilir.", "Start the solver to see its decisions here; its plan is drawn on the board in gold and the cells guards can reach soon in red.")}</p>`;
  }

  // ---------- main loop ----------
  let panelT = 0;
  host.loop((dt, now) => {
    const noPause = race.active || mode !== "play" || (mn.open && mn.screen !== "pause") || phase === "clear";
    if (pauseBtn.hidden !== noPause) { pauseBtn.hidden = noPause; swPause.hidden = noPause; }
    if (mode !== "edit") {
      if (phase === "intro" && mode === "solve" && now - phaseAt > 1300) phase = "run";
      if (phase === "dead" && now - phaseAt > 1000) {
        startLevel(false);
        phase = race.active || mode === "solve" ? "run" : "intro";
        if (phase === "intro") phaseAt = now - 200;
      }
      if (stopT > 0) stopT -= dt;
      const runs = phase === "run" && stopT <= 0 && (!sw.sheetOpen || race.active) && (!mn.open || race.active);
      if (runs) {
        acc += dt * 60;
        let k = 0;
        while (acc >= 1 && k++ < 6) { tickOnce(); acc -= 1; if (phase !== "run") break; }
        if (k >= 6) acc = 0;
      } else acc = 0;
    }
    draw(now, dt);
    if (now - panelT > 250) { panelT = now; updatePanel(); }
  });

  // development builds only: a handle for the UI tests (never in production)
  if (!import.meta.env.PROD) (window as unknown as { __altin?: unknown }).__altin = { world: () => w };
  // first paint
  if (custom) host.status(L("Paylaşılan bir bölüm açıldı", "A shared level is open"));
  startLevel(true);
  paintOverlay();
  applyMode();
  requestAnimationFrame(() => resize());
}

