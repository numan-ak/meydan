// Tanks: the screen. A campaign of ten stages (two with titans, one at night) with stars and unlocks, an endless
// mode and versus rounds; bots demo the game behind the stage select. Online co-op and versus for up to four
// through the party room (the host simulates and streams snapshots; guests predict their own tank).
import { h, hiDpi, segmented } from "../../core/dom";
import { L } from "../../core/i18n";
import { partyPanel, type SeatInfo } from "../../core/party";
import type { Host } from "../../core/shell";
import { sfx } from "../../core/sfx";
import { tks } from "./sound";
import { best, bump, load, record, save } from "../../core/store";
import { isTouch } from "../../core/touch";
import { log, stats } from "../../core/viz";
import { floatStick } from "../bomber/kit/float";
import { sideways } from "../bomber/kit/sideways";
import { Brain, P, dangerMap, influenceMap, passCost, runAI } from "./ai";
import { AW, C, Ground, Sprites, caustics, layer, themeFor, type Theme } from "./art";
import {
  CLEAR, Cell, DIRS, ENEMY_TEAM, KINDS, N, PHASE, POWERS, SEAT_COLORS, WINS_TO_TAKE, ROUND_TIME, addPlayer, create, enemiesLeft, nextStage, step,
  type Fx, type Level, type Mode, type Power, type Tank, type World,
} from "./engine";
import { BASE, RING, STAGES, parseMap } from "./maps";
import { AGAIN, GRID, NEXT, PAUSE, PLAY, buttons, chips as choice, facts, grid, kicker, menu, pauseButton, stars, sub, title, type Tile } from "./menu";
import { applySnapshot, guestTick, predict, readInput, snapshot, type Input, type Snap } from "./net";
import "./tank.css";

type Course = "stages" | "endless";
type Allies = "solo" | "bot";
type Overlay = "off" | "danger" | "infl";
const TOP = 40, CW = AW, CH = AW + TOP;
/** What the host sends 15 times a second. */
interface Msg { s: Snap; h: number[]; lv: Level }
/** Campaign progress: stars and best score per stage, the hardest level each was cleared on, the best endless wave. */
interface Prog { s: number[]; b: number[]; d: number[]; e: number }
const LV: Level[] = ["easy", "normal", "hard"];

const POW_COL: Record<Power, string> = { star: "#ffd23f", shield: "#22e4ff", fort: "#b7c3e0", freeze: "#8fd8ff", life: "#7dff6a", blast: "#ff4d6d" };
const ENEMY_COL: Record<string, string> = { basic: "#9d9a86", fast: "#d2b04e", gunner: "#c0654a", armour: "#6f86b0", boss: "#50566a" };

export function mount(host: Host): void {
  let mode: Mode = load<Mode>("tank.mode", "coop");
  let course: Course = load<Course>("tank.course", "stages");
  let allies: Allies = load<Allies>("tank.allies", "solo");
  let level: Level = load<Level>("tank.level", "normal");
  let overlay: Overlay = isTouch() ? "off" : load<Overlay>("tank.overlay", "off");
  const prog: Prog = (() => {
    const p = load<Partial<Prog>>("tank.prog", {});
    const fill = (a: unknown) => STAGES.map((_, i) => (Array.isArray(a) && typeof a[i] === "number" ? a[i] as number : 0));
    return { s: fill(p.s), b: fill(p.b), d: fill(p.d), e: typeof p.e === "number" ? p.e : 0 };
  })();
  let pick = Math.max(0, Math.min(STAGES.length - 1, load<number>("tank.pick", 0)));
  let w: World = create({ mode, level, seats: ["bot", "bot", "", ""], stage: pick });
  let brain = new Brain();
  let human = [true, false, false, false];
  let mySeat = 0;
  let online = false, isHost = true, synced = true, paused = false, demo = false;
  let held: number[] = [], touchDir = -1, fireHeld = false, firePend = 0;
  // online: guests' inputs (host) and my own presses (guest)
  let inputs: Input[] = [0, 1, 2, 3].map(() => ({ d: 0, f: 0, h: 0 }));
  let usedF = [0, 0, 0, 0], pendF = [0, 0, 0, 0];
  let myF = 0, sentKey = "", sentT = 0, stateT = 0, fullT = 0, gridT = -9, lastGv = -1, sentFx = 0, lastFx = 0;
  let overAt = 0, recorded = false, stageScore0 = 0, stageT0 = 0;
  // game feel: a short freeze on a kill (hit-stop), slow motion when a titan falls
  let stopT = 0, slowT = 0;

  // ---------- layout ----------
  const canvas = h("canvas", { class: "arena tank", role: "img", "aria-label": L("Tank arenası", "Tank arena") });
  const g = hiDpi(canvas, CW, CH);
  const mn = menu();
  const pauseBtn = pauseButton(() => togglePause());
  const wrap = h("div", { class: "arena-wrap mn-host tk-wrap" }, canvas, pauseBtn, mn.el);
  const zone = h("div", { class: "tk-zone" });
  const fireBtn = h("button", { class: "ak round big tk-fire", type: "button", "aria-label": L("Ateş", "Fire") }, L("ATEŞ", "FIRE"));
  const pad = h("div", { class: "ak-pad tk-pad" }, h("div", { class: "ak-l" }, zone), h("div", { class: "ak-r" }, fireBtn));
  host.stage.append(h("div", { class: "arena-col tank-col sw-col" },
    wrap,
    h("div", { class: "hint" }, h("span", { class: "kbd" }, "← ↑ → ↓"), " / ", h("span", { class: "kbd" }, "WASD"), L(" sür · ", " drive · "), h("span", { class: "kbd" }, "Space"), L(" ateş (basılı tut) · ", " fire (hold) · "), h("span", { class: "kbd" }, "P"), L(" duraklat", " pause")),
    pad));
  const stick = floatStick([zone, canvas], {
    dir: (d) => { touchDir = d; if (online && !isHost) guestSend(true); },
    accept: () => !mn.open,
    tap: () => { if (paused) togglePause(false); },
  });
  stick.rest(zone, L("başparmağını koy, sürükle", "thumb down, drag"));
  document.body.append(stick.el);
  host.onExit(() => stick.el.remove());
  host.on("blur", () => { stick.cancel(); held = []; touchDir = -1; fireHeld = false; });
  const press = () => {
    if (mn.open || demo) return;
    fireHeld = true; firePend = performance.now() + 250;
    if (online && !isHost) { myF++; guestSend(true); }
  };
  fireBtn.addEventListener("pointerdown", (e) => { e.preventDefault(); fireBtn.classList.add("on"); navigator.vibrate?.(10); press(); });
  for (const ev of ["pointerup", "pointercancel", "pointerleave"] as const) fireBtn.addEventListener(ev, () => { fireBtn.classList.remove("on"); fireHeld = false; if (online && !isHost) guestSend(true); });
  fireBtn.addEventListener("contextmenu", (e) => e.preventDefault());

  const modeSeg = segmented<Mode>([["coop", L("Birlikte", "Co-op")], ["versus", L("Karşı karşıya", "Versus")]], mode, (m) => setMode(m));
  const courseSeg = segmented<Course>([["stages", L("Aşamalar", "Stages")], ["endless", L("Sonsuz", "Endless")]], course, (c) => { course = c; save("tank.course", c); if (!online) home(); });
  const allySeg = segmented<Allies>([["solo", L("Yalnız", "Alone")], ["bot", L("Bot yoldaşla", "With bot allies")]], allies, (a) => setAllies(a));
  const levelSeg = segmented<Level>([["easy", L("Kolay", "Easy")], ["normal", L("Normal", "Normal")], ["hard", L("Zor", "Hard")]], level, (v) => setLevel(v));
  const overSeg = segmented<Overlay>([["off", L("Harita kapalı", "Map off")], ["danger", L("Tehlike", "Danger")], ["infl", L("Etki", "Influence")]], overlay, (v) => { overlay = v; save("tank.overlay", v); });
  const newBtn = h("button", { class: "btn pri", "data-keep": true, onclick: () => restart() }, L("Yeni oyun", "New game"));
  const menuBtn = h("button", { class: "btn", onclick: () => home() }, L("Aşama seç", "Stage select"));
  host.controls.append(modeSeg, courseSeg, allySeg, levelSeg, overSeg, menuBtn, newBtn);
  const paintSeg = (seg: HTMLElement, v: string) => seg.querySelectorAll("button").forEach((b) => b.classList.toggle("on", (b as HTMLElement).dataset.v === v));
  function sync() {
    courseSeg.style.display = mode === "coop" ? "" : "none"; allySeg.style.display = mode === "coop" ? "" : "none";
    paintSeg(modeSeg, mode); paintSeg(courseSeg, course); paintSeg(allySeg, allies); paintSeg(levelSeg, level);
    menuBtn.hidden = online;
    pauseBtn.hidden = online;
    if (typeof swPause !== "undefined") swPause.hidden = online;
  }
  const sw = sideways(host, { id: "tank", ratio: CW / CH, restart: () => (online ? restart() : home()), restartLabel: () => L("Menü", "Menu") });
  // phones held sideways: a Pause button in the side column (the arena's own corner is too precious there)
  const swPause = h("button", { class: "sw-btn tk-swpause", type: "button", html: PAUSE + `<span>${L("Duraklat", "Pause")}</span>`, onclick: () => togglePause() }) as HTMLButtonElement;
  host.stage.querySelector(".sw-menu")?.prepend(swPause);
  function setMode(m: Mode) { mode = m; save("tank.mode", m); sync(); if (!online) home(); }
  function setAllies(a: Allies) { allies = a; save("tank.allies", a); sync(); if (!online) home(); }
  function setLevel(v: Level) { level = v; save("tank.level", v); sync(); if (!online) home(); }
  sync();

  // ---------- online ----------
  const hooks = {
    start(seats: SeatInfo[], me: number, hostSide: boolean) {
      online = true; isHost = hostSide; mySeat = me; demo = false; paused = false;
      mn.hide(); sync();
      human = seats.map((s) => s.human && (s.on || s.seat === me));
      newBtn.style.display = isHost ? "" : "none";
      sw.restart.style.display = isHost ? "" : "none";
      sw.restart.textContent = L("Yeni oyun", "New game");
      inputs = inputs.map(() => ({ d: 0, f: 0, h: 0 })); usedF = [0, 0, 0, 0]; myF = 0; sentKey = "";
      if (isHost) newGame(0);
      else { w = create({ mode, level, seats: ["", "", "", ""] }); synced = false; lastFx = 0; resetFx(); host.status(L("Oda sahibinden oyun bekleniyor…", "Waiting for the host's game…")); }
    },
    roster(seats: SeatInfo[]) {
      if (!online) { if (party.active && !party.isHost) hooks.start(seats, party.mySeat, false); return; }
      human = seats.map((s) => s.human && (s.on || s.seat === mySeat));
      if (!isHost) return;
      // a dropped player's tank is driven by a bot until they come back; a newcomer takes over a bot or joins in
      for (let s = 0; s < 4; s++) {
        const t = w.tanks.find((o) => o.seat === s);
        if (t) { if (t.human !== human[s]) { t.human = human[s]; t.path = []; t.role = ""; } }
        else if (human[s] && w.mode === "coop") addPlayer(w, s, true);
      }
    },
    input(seat: number, d: unknown) {
      const i = readInput(d);
      if (!i || seat < 1 || seat > 3) return;
      if (i.f < usedF[seat]) usedF[seat] = i.f;
      if (i.f > usedF[seat]) { usedF[seat] = i.f; pendF[seat] = performance.now() + 250; }
      inputs[seat] = i;
    },
    state(d: unknown) { receive(d as Msg); },
    exit() { online = false; isHost = true; newBtn.style.display = ""; sw.restart.style.display = ""; sw.restart.textContent = L("Menü", "Menu"); sync(); home(); },
  };
  const party = partyPanel(host, "tank", hooks, {
    intro: () => L("Dört kişiye kadar. Oda sahibi başlatmadan önce oyunu seçer: Birlikte (herkes üssü korur; boş koltuklara bot ancak \"Bot yoldaşla\" seçiliyse oturur) ya da Karşı karşıya (son ayakta kalan turu alır, boş koltuklarda botlar oynar).",
      "Up to four players. The host picks the game before starting: Co-op (everyone defends the base; empty seats get bots only with \"With bot allies\") or Versus (last tank standing takes the round; bots play the empty seats)."),
    empty: () => (mode === "coop" && allies === "solo" ? L("boş", "empty") : L("bot", "bot")),
  });

  // ---------- console ----------
  const unitsEl = host.section(L("Birlikler", "Units"), "keep");
  const stageEl = host.section(L("Durum", "State"), "keep");
  const heatEl = host.section(L("Isı haritası", "Heat map"));
  heatEl.innerHTML = `<p class="hint tk-p">${L(
    "<b>Tehlike</b>: düşman botların kaçındığı yerler. Her oyuncunun dört atış hattı (baktığı yön daha güçlü, tuğlanın arkasında zayıflar, çelikte biter) ve havadaki mermilerin bir saniye içinde geçeceği şerit (en parlak). <b>Etki</b>: kim nereye hâkim; camgöbeği senin tarafın, kırmızı düşmanınki, yürüme mesafesiyle söner. Kesikli çizgi her botun planladığı yol, uçtaki artı ateş edeceği nokta.",
    "<b>Danger</b>: where enemy bots fear to stand. Each player's four firing lanes (stronger where it faces, weaker behind bricks, stopped by steel) and, brightest, the strip a flying shell will cross within a second. <b>Influence</b>: who holds the ground; cyan is your side, red the enemy's, fading with walking distance. The dashed line is each bot's planned path, the cross where it means to fire from.")}</p>
    <div class="tk-legend"><span><i style="background:#ff4d6d"></i>${L("tehlike", "danger")}</span><span><i style="background:#22e4ff"></i>${L("senin bölgen", "your ground")}</span><span><i style="background:#ff6a3d"></i>${L("düşman bölgesi", "enemy ground")}</span></div>`;
  const logEl = h("div", { class: "tk-log" });
  host.section(L("Kararlar", "Decisions")).append(logEl);
  host.section(L("Güçlendirmeler", "Power-ups")).innerHTML = `<div class="tk-pw">${POWERS.map((k) => `<div><i style="background:${POW_COL[k]};box-shadow:0 0 8px ${POW_COL[k]}">${powSym(k)}</i><span>${powText(k)}</span></div>`).join("")}</div>`;
  host.section(L("Kurallar", "Rules")).innerHTML = `<div class="tk-rules">${[
    L("<b>Birlikte:</b> kartalı (üssü) koru. Her aşamada 20 düşman tankı gelir; hepsini yok edince aşama biter. Üs vurulursa ya da tankların biterse oyun biter.", "<b>Co-op:</b> protect the eagle (the base). Every stage sends 20 enemy tanks; destroy them all to clear it. If the base is hit or you run out of tanks, the game is over."),
    L("<b>Yıldızlar:</b> aşamayı bitir ★, hiç tank kaybetme ★, üssün duvarı sağlam kalsın ★. Bir aşamayı bitirmek sonrakini açar; beşinci aşama Sonsuz modu açar.", "<b>Stars:</b> clear the stage ★, lose no tank ★, keep the base's wall whole ★. Clearing a stage unlocks the next; the fifth unlocks Endless."),
    L("<b>Dev:</b> titan aşamalarında ağır zırhlı bir dev gelir: çift namlu çeliği deler, yarı canında öfkelenir, dört yöne ateş eder ve akıncı çağırır.", "<b>Titans:</b> on titan stages a heavy titan rolls in: its twin guns break steel, and at half armour it gets angry, fires all four ways and calls raiders."),
    L("<b>Düşmanlar:</b> Er (sıradan), Akıncı (hızlı), Topçu (hızlı mermi), Zırhlı (dört vuruş). Yanıp sönen tank vurulunca güçlendirme bırakır.", "<b>Enemies:</b> Trooper (plain), Raider (fast), Gunner (fast shells), Armour (four hits). A flashing tank drops a power-up when hit."),
    L("<b>Karşı karşıya:</b> herkes kendi için; son ayakta kalan turu alır, üç tur alan maçı kazanır.", "<b>Versus:</b> every tank for itself; the last one standing takes the round, first to three rounds wins."),
  ].map((t) => `<p>${t}</p>`).join("")}</div>`;

  // ---------- names ----------
  const kindName = (k: string) => k === "basic" ? L("Er", "Trooper") : k === "fast" ? L("Akıncı", "Raider") : k === "gunner" ? L("Topçu", "Gunner") : k === "armour" ? L("Zırhlı", "Armour") : k === "boss" ? L("Dev", "Titan") : L("Tank", "Tank");
  const label = (t: Tank): string => {
    if (t.seat < 0) return t.kind === "boss" ? kindName("boss") : `${kindName(t.kind)} #${((t.id - 10) % 32) + 1}`;
    if (t.seat === mySeat) return L("Sen", "You");
    if (online && t.seat === 0) return L("Oda sahibi", "Host");
    if (t.human) return L(`Oyuncu ${t.seat + 1}`, `Player ${t.seat + 1}`);
    return w.mode === "coop" ? L(`Bot yoldaş ${t.seat + 1}`, `Bot ally ${t.seat + 1}`) : `Bot ${t.seat + 1}`;
  };
  const byId = (id: number) => w.tanks.find((t) => t.id === id);
  function intentText(t: Tank): string {
    const tgt = byId(t.target);
    const me = tgt && tgt.seat === mySeat;
    switch (t.intent) {
      case "base": return L("üsse gidiyor", "heading for the base");
      case "hunt": return me ? L("seni avlıyor", "hunting you") : tgt ? L(`${label(tgt)} peşinde`, `hunting ${label(tgt)}`) : L("av arıyor", "looking for prey");
      case "flank": return me ? L("seni kanattan sarıyor", "flanking you") : L("kanattan dolaşıyor", "flanking");
      case "guard": return L("üssü koruyor", "guarding the base");
      case "wander": return L("devriyede", "patrolling");
      case "dig": return L("duvar deliyor", "breaking through");
      case "dodge": return L("mermiden kaçıyor", "dodging a shell");
      case "aim": return me ? L("sana nişan alıyor", "taking aim at you") : L("nişan alıyor", "taking aim");
      case "frozen": return L("donmuş", "frozen");
      case "spawn": return L("beliriyor", "arriving");
      case "idle": return L("bekliyor", "waiting");
      default: return "—";
    }
  }
  const TAG: Record<string, () => string> = {
    base: () => L("ÜS", "BASE"), hunt: () => L("AV", "HUNT"), flank: () => L("KANAT", "FLANK"), guard: () => L("KORU", "GUARD"), dig: () => L("KAZ", "DIG"),
    dodge: () => L("KAÇ", "DODGE"), aim: () => L("NİŞAN", "AIM"), wander: () => L("DEVRİYE", "PATROL"), frozen: () => "❄",
  };
  function powSym(k: Power) { return k === "star" ? "★" : k === "shield" ? "◈" : k === "fort" ? "▦" : k === "freeze" ? "❄" : k === "life" ? "+" : "✸"; }
  function powText(k: Power) {
    return k === "star" ? L("Namlu: 1 daha hızlı mermi, 2 aynı anda iki mermi, 3 çelik kırar", "Gun: 1 faster shells, 2 two shells at once, 3 breaks steel")
      : k === "shield" ? L("Kalkan: 10 saniye dokunulmazlık", "Shield: 10 seconds untouchable")
      : k === "fort" ? L("Kale: üssün çevresi 18 saniye çelik", "Fort: steel round the base for 18 seconds")
      : k === "freeze" ? L("Dondur: düşmanlar 9 saniye kıpırdayamaz (karşı karşıyada rakipler 3,5 sn)", "Freeze: enemies can't move for 9 s (rivals 3.5 s in versus)")
      : k === "life" ? L("Can: bir yedek tank (karşı karşıyada +1 zırh)", "Life: one spare tank (+1 armour in versus)")
      : L("Bomba: sahadaki tüm düşmanlar yok olur (dev yalnızca sarsılır)", "Blast: every enemy on the field is destroyed (a titan only reels)");
  }
  const stageName = (i: number) => (i < STAGES.length ? L(STAGES[i].tr, STAGES[i].en) : L(`Saha ${i + 1}`, `Field ${i + 1}`));

  // ---------- game flow ----------
  function seatsFor(): ("human" | "bot" | "")[] {
    if (mode === "versus") return [0, 1, 2, 3].map((s) => (human[s] ? "human" : "bot"));
    return [0, 1, 2, 3].map((s) => (human[s] ? "human" : allies === "bot" && (online || s === 1) ? "bot" : ""));
  }
  /** Solo: the stage select, with bots playing the chosen stage behind it. */
  function home() {
    if (online) return;
    online = false; isHost = true; synced = true; paused = false;
    human = [true, false, false, false];
    startDemo();
    showStages();
  }
  function startDemo() {
    demo = true; mySeat = -1;
    const endless = mode === "coop" && course === "endless";
    w = create({ mode, level: "normal", seats: mode === "versus" ? ["bot", "bot", "bot", "bot"] : ["bot", "bot", "", ""], stage: mode === "coop" && !endless ? pick : 0, endless });
    brain = new Brain();
    resetFx(); lastFx = 0; lastGv = -1;
    host.status(L("Bir aşama seç", "Pick a stage"));
  }
  function newGame(stage: number) {
    demo = false; mySeat = online ? mySeat : 0;
    const endless = mode === "coop" && course === "endless";
    w = create({ mode, level, seats: seatsFor(), stage: endless ? 0 : stage, endless });
    brain = new Brain();
    held = []; firePend = 0; paused = false; recorded = false; lastGv = -1; sentFx = 0; lastFx = 0; fullT = 0; stopT = 0; slowT = 0;
    stageScore0 = 0; stageT0 = 0;
    resetFx();
    mn.hide();
    status();
    if (online && isHost) send(true);
  }
  function restart() {
    if (online && !isHost) return;
    sw.sheet(false);
    if (online) newGame(0);
    else if (demo) play(pick);
    else newGame(w.mode === "coop" && !w.endless ? w.stage : 0);
  }
  function play(stage: number) {
    pick = Math.min(stage, STAGES.length - 1); save("tank.pick", pick);
    sfx.click();
    newGame(stage);
  }
  const ended = () => w.phase === PHASE.Over || w.phase === PHASE.Match;
  function status() {
    if (demo) return;
    if (w.mode === "coop") {
      const name = w.endless ? L(`Dalga ${w.stage + 1}`, `Wave ${w.stage + 1}`) : L(`Aşama ${w.stage + 1}`, `Stage ${w.stage + 1}`);
      host.status(`${name} · ${L(`${enemiesLeft(w)} düşman`, `${enemiesLeft(w)} enemies`)}`);
    } else host.status(`${L("Tur", "Round")} ${w.round} · ${L("ilk 3 tur alan kazanır", "first to 3 rounds")}`);
  }
  const unlocked = (i: number) => i === 0 || prog.s[i - 1] > 0;
  const endlessOpen = () => prog.s[4] > 0;
  const ringWhole = () => RING.every(([x, y]) => { const c = w.grid[y * N + x]; return c === Cell.Brick || c === Cell.Steel; });
  function starsNow(): [boolean, boolean, boolean] { return [true, w.lost === 0, ringWhole()]; }

  // ---------- menus ----------
  const previews = new Map<number, HTMLCanvasElement>();
  function preview(i: number): HTMLCanvasElement {
    let c = previews.get(i);
    if (c) return c.cloneNode(true) as HTMLCanvasElement;
    const gr = parseMap(STAGES[i].map);
    const th = themeFor(i, false, false, !!STAGES[i].night, STAGES[i].boss ?? 0);
    c = document.createElement("canvas"); c.width = N * 3; c.height = N * 2;
    const x = c.getContext("2d")!;
    x.fillStyle = th.floor[0]; x.fillRect(0, 0, c.width, c.height);
    for (let y = 0; y < N; y++) for (let xx = 0; xx < N; xx++) {
      const v = gr[y * N + xx];
      const col = v === Cell.Brick ? th.brick[0] : v === Cell.Steel ? th.steel[0] : v === Cell.Water ? th.water[1] : v === Cell.Bush ? th.bush[1] : v === Cell.Ice ? th.ice[1] : "";
      if (col) { x.fillStyle = col; x.fillRect(xx * 3, y * 2, 3, 2); }
    }
    if (STAGES[i].night) { x.fillStyle = "rgba(2,4,14,.45)"; x.fillRect(0, 0, c.width, c.height); }
    x.fillStyle = "#ffd23f"; x.fillRect(12 * 3, 24 * 2, 6, 4);
    previews.set(i, c);
    const out = c.cloneNode(true) as HTMLCanvasElement;
    out.getContext("2d")!.drawImage(c, 0, 0);
    return out;
  }
  function controlsLine(): HTMLElement {
    return isTouch()
      ? h("div", { class: "mn-keys" }, h("span", {}, L("Solda başparmağını sürükle: sür", "Drag your left thumb: drive")), h("span", {}, L("ATEŞ: ateş et (basılı tut)", "FIRE: shoot (hold)")))
      : h("div", { class: "mn-keys" }, h("span", {}, h("kbd", {}, "WASD"), L("sür", "drive")), h("span", {}, h("kbd", {}, "Space"), L("ateş", "fire")), h("span", {}, h("kbd", {}, "P"), L("duraklat", "pause")));
  }
  function showStages() {
    const tiles: Tile[] = STAGES.map((s, i) => ({
      n: String(i + 1).padStart(2, "0"), name: L(s.tr, s.en), stars: prog.s[i], locked: !unlocked(i), cur: i === pick && course === "stages",
      tag: s.boss ? L("DEV", "TITAN") : s.night ? L("GECE", "NIGHT") : undefined, hot: !!s.boss,
      best: prog.b[i] ? `${prog.b[i]}${prog.d[i] === 3 ? " · " + L("ZOR", "HARD") : ""}` : undefined,
      art: preview(i),
      on: () => { course = "stages"; save("tank.course", course); sync(); play(i); },
    }));
    tiles.push({
      n: "∞", name: L("Sonsuz", "Endless"), stars: 0, locked: !endlessOpen(), cur: course === "endless",
      best: prog.e ? L(`en iyi dalga ${prog.e}`, `best wave ${prog.e}`) : undefined,
      on: () => { course = "endless"; save("tank.course", course); sync(); play(0); },
    });
    const total = prog.s.reduce((a, b) => a + b, 0);
    const lvChips = choice<Level>([["easy", L("Kolay", "Easy")], ["normal", L("Normal", "Normal")], ["hard", L("Zor", "Hard")]], level, (v) => { setLevel(v); }, L("Zorluk", "Difficulty"));
    const modeChips = choice<Mode>([["coop", L("Birlikte", "Co-op")], ["versus", L("Karşı karşıya", "Versus")]], mode, (m) => setMode(m), L("Oyun", "Game"));
    if (mode === "versus") {
      mn.show("stages", kicker(L("TANK · KARŞI KARŞIYA", "TANKS · VERSUS")), title(L("Son tank ayakta", "Last tank standing")),
        h("div", { class: "mn-row" }, modeChips, lvChips),
        sub(L("Üç botla her biri kendi için: son ayakta kalan turu alır, üç tur alan maçı kazanır. Her tur yeni bir saha.", "You and three bots, each for itself: the last tank standing takes the round, first to three wins the match. Every round is a new field.")),
        buttons([{ label: L("Maça başla", "Start the match"), pri: true, icon: PLAY, on: () => play(0) }]),
        controlsLine());
      return;
    }
    const allyChips = choice<Allies>([["solo", L("Yalnız", "Alone")], ["bot", L("Bot yoldaşla", "Bot ally")]], allies, (a) => setAllies(a), L("Yoldaş", "Ally"));
    mn.show("stages", h("div", { class: "tk-mhead" }, kicker(L("TANK · BİRLİKTE", "TANKS · CO-OP")), h("span", { class: "tk-total" }, stars(1), ` ${total} / ${STAGES.length * 3}`)),
      h("div", { class: "mn-row" }, modeChips, lvChips, allyChips),
      grid(tiles, "tk-grid"),
      h("p", { class: "mn-sub tk-goal" }, L("Kartalı koru, 20 tankı durdur.", "Protect the eagle, stop all 20 tanks."), " ", controlsLine()));
  }
  function showPause() {
    mn.show("pause", kicker(w.mode === "coop" ? (w.endless ? L(`DALGA ${w.stage + 1}`, `WAVE ${w.stage + 1}`) : L(`AŞAMA ${w.stage + 1} · ${stageName(w.stage)}`, `STAGE ${w.stage + 1} · ${stageName(w.stage)}`)) : L(`TUR ${w.round}`, `ROUND ${w.round}`)),
      title(L("Duraklatıldı", "Paused")),
      w.mode === "coop" && !w.endless ? goals(starsNow(), false) : null,
      buttons([
        { label: L("Devam", "Resume"), pri: true, icon: PLAY, on: () => togglePause(false) },
        { label: L("Baştan", "Restart"), icon: AGAIN, on: () => restart() },
        { label: L("Aşamalar", "Stages"), icon: GRID, on: () => home() },
      ]), controlsLine());
  }
  function goals(got: [boolean, boolean, boolean], final: boolean): HTMLElement {
    const text = [L("Aşamayı bitir", "Clear the stage"), L("Hiç tank kaybetme", "Lose no tank"), L("Üssün duvarı sağlam", "Base wall intact")];
    return h("ul", { class: "mn-goals" }, ...text.map((t, i) => h("li", { class: got[i] && (final || i > 0) ? "ok" : "" }, h("i", { class: "dot" }), t)));
  }
  function showClear() {
    const got = starsNow();
    const n = got.filter(Boolean).length;
    const i = w.stage;
    const sc = w.score[0] - stageScore0;
    let rec = false;
    if (i < STAGES.length) {
      if (n > prog.s[i]) prog.s[i] = n;
      if (sc > prog.b[i]) { prog.b[i] = sc; rec = true; }
      prog.d[i] = Math.max(prog.d[i], LV.indexOf(w.level) + 1);
      save("tank.prog", prog);
    }
    best("tank", w.score[0]);
    const mins = Math.max(0, w.time - stageT0);
    const last = i === STAGES.length - 1;
    const kills = w.tally[0].reduce((a, b) => a + b, 0);
    mn.show("clear", kicker(L(`AŞAMA ${i + 1} · ${stageName(i)}`, `STAGE ${i + 1} · ${stageName(i)}`)),
      title(last ? L("Sefer tamam!", "Campaign complete!") : L("Aşama temiz", "Stage clear"), "win"),
      stars(n, true),
      goals(got, true),
      facts([[L("Puan", "Score"), String(sc), rec ? "gold" : ""], [L("Vuruş", "Kills"), String(kills)], [L("Süre", "Time"), `${Math.floor(mins / 60)}:${String(Math.floor(mins % 60)).padStart(2, "0")}`], [L("Yedek", "Spare"), String(w.tanks.find((t) => t.seat === 0)?.lives ?? 0)]]),
      buttons([
        { label: last ? L("Devam et (yeni sahalar)", "Keep going (new fields)") : L("Sonraki aşama", "Next stage"), pri: true, icon: NEXT, on: () => next() },
        { label: L("Tekrar", "Replay"), icon: AGAIN, on: () => play(i) },
        { label: L("Aşamalar", "Stages"), icon: GRID, on: () => home() },
      ]));
    if (n === 3) setTimeout(() => sfx.clear(3), 900);
  }
  function next() {
    mn.hide();
    nextStage(w);
    if (w.stage < STAGES.length) { pick = w.stage; save("tank.pick", pick); }
    stageScore0 = w.score[0]; stageT0 = 0;
    resetFx();
  }
  function showOver() {
    const lostBase = w.base && !w.base.alive;
    const reached = w.endless ? L(`${w.stage + 1}. dalga`, `wave ${w.stage + 1}`) : `${stageName(w.stage)}`;
    const rec = best("tank", w.score[0]);
    if (w.endless && w.stage + 1 > prog.e) { prog.e = w.stage + 1; save("tank.prog", prog); }
    mn.show("over", kicker(w.endless ? L(`DALGA ${w.stage + 1}`, `WAVE ${w.stage + 1}`) : L(`AŞAMA ${w.stage + 1}`, `STAGE ${w.stage + 1}`)),
      title(lostBase ? L("Üs düştü", "The base fell") : L("Tanklar bitti", "Out of tanks"), "bad"),
      sub(lostBase ? L("Kartal vuruldu. Üssün çevresindeki tuğlaları koru; Kale güçlendirmesi onları çeliğe çevirir.", "The eagle was hit. Guard the bricks round the base; the Fort power-up turns them to steel.")
        : L("Son tankın da gitti. Zırhlılardan uzak dur, yedek can için yanıp sönen tankları vur.", "Your last tank is gone. Keep away from armour, and shoot flashing tanks for spare lives.")),
      facts([[L("Puan", "Score"), String(w.score[0]), rec ? "gold" : ""], [L("Ulaşılan", "Reached"), reached], [L("Rekor", "Best"), String(record("tank").best)]]),
      buttons([
        { label: L("Yeniden dene", "Try again"), pri: true, icon: AGAIN, on: () => restart() },
        { label: L("Aşamalar", "Stages"), icon: GRID, on: () => home() },
      ]));
  }
  function showMatch() {
    const r = w.matchWinner;
    const rt = w.tanks.find((t) => t.seat === r);
    const won = r === mySeat;
    mn.show("match", kicker(L("MAÇ BİTTİ", "MATCH OVER")),
      title(won ? L("Maçı kazandın!", "You win the match!") : rt ? L(`${label(rt)} kazandı`, `${label(rt)} wins`) : L("Berabere", "Draw"), won ? "win" : "bad"),
      facts(w.tanks.filter((t) => t.seat >= 0).sort((a, b) => a.seat - b.seat).map((t) => [label(t), `${w.wins[t.seat]} / ${WINS_TO_TAKE}`, t.seat === r ? "gold" : ""] as [string, string, string])),
      buttons([
        { label: L("Rövanş", "Rematch"), pri: true, icon: AGAIN, on: () => restart() },
        { label: L("Menü", "Menu"), icon: GRID, on: () => home() },
      ]));
  }
  function togglePause(on = !paused) {
    if (online || demo || mn.screen === "stages" || ended() || mn.screen === "clear") return;
    paused = on;
    if (paused) { showPause(); host.status(L("Duraklatıldı", "Paused"), "warn"); }
    else { mn.hide(); status(); }
  }

  let lastPhase = -1, lastLeft = -1;
  function onPhase() {
    const left = enemiesLeft(w);
    if (w.phase === lastPhase && left === lastLeft) return;
    const was = lastPhase;
    lastPhase = w.phase; lastLeft = left;
    if (demo) return;
    if (w.phase === PHASE.Intro || w.phase === PHASE.Play) { status(); if (w.phase === PHASE.Intro && was !== PHASE.Intro) sfx.point(); return; }
    if (was === w.phase) return;
    overAt = performance.now();
    if (w.phase === PHASE.Clear) { host.status(L("Aşama temizlendi!", "Stage cleared!"), "good"); sfx.win(); }
    else if (w.phase === PHASE.Over) {
      const lostBase = w.base && !w.base.alive;
      const again = online ? (isHost ? L(" · Yeni oyun ile yeniden", " · New game to play again") : "") : "";
      host.status((lostBase ? L("Üs düştü", "The base fell") : L("Tanklar bitti", "Out of tanks")) + again, "bad");
      sfx.lose();
      if (!online && !recorded) recorded = true;
    } else if (w.phase === PHASE.Round) {
      const r = w.roundWinner;
      host.status(r === mySeat ? L("Turu sen aldın!", "You take the round!") : r >= 0 ? L(`${label(w.tanks.find((t) => t.seat === r)!)} turu aldı`, `${label(w.tanks.find((t) => t.seat === r)!)} takes the round`) : L("Tur berabere", "Round drawn"), r === mySeat ? "good" : "warn");
      if (r === mySeat) sfx.point(); else sfx.draw();
    } else if (w.phase === PHASE.Match) {
      const r = w.matchWinner;
      host.status(r === mySeat ? L("Maçı kazandın!", "You win the match!") : L(`${label(w.tanks.find((t) => t.seat === r)!)} maçı kazandı`, `${label(w.tanks.find((t) => t.seat === r)!)} wins the match`), r === mySeat ? "good" : "bad");
      if (r === mySeat) sfx.win(); else sfx.lose();
      if (!online && !recorded) { recorded = true; bump("tank", r === mySeat ? "w" : "l"); }
    }
  }
  /** Solo result sheets come up once the dust has settled. */
  function results() {
    if (online || demo || mn.open) return;
    const since = performance.now() - overAt;
    if (w.phase === PHASE.Clear && !w.endless && w.phaseT <= CLEAR - 1.5) showClear();
    else if (w.phase === PHASE.Over && since > 1300) showOver();
    else if (w.phase === PHASE.Match && since > 1600) showMatch();
  }

  // ---------- input ----------
  const dirOf = () => (touchDir >= 0 ? touchDir : held.length ? held[held.length - 1] : -1);
  const KEYS: Record<string, number> = { ArrowUp: 0, KeyW: 0, ArrowRight: 1, KeyD: 1, ArrowDown: 2, KeyS: 2, ArrowLeft: 3, KeyA: 3 };
  host.on("keydown", (e) => {
    const el = e.target as HTMLElement | null;
    if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA")) return;
    if (e.code in KEYS) {
      if (mn.open) return;
      e.preventDefault();
      const d = KEYS[e.code];
      if (!held.includes(d)) held.push(d);
      if (online && !isHost) guestSend(true);
    } else if (e.code === "Space") {
      if (mn.open) return;
      e.preventDefault();
      if (!e.repeat) press();
    } else if ((e.code === "KeyP" || e.code === "Escape") && !online) {
      if (mn.screen === "pause") togglePause(false);
      else if (!mn.open) togglePause(true);
    }
  });
  host.on("keyup", (e) => {
    if (e.code in KEYS) { held = held.filter((d) => d !== KEYS[e.code]); if (online && !isHost) guestSend(true); }
    if (e.code === "Space") { fireHeld = false; if (online && !isHost) guestSend(true); }
  });
  const away = () => { if (document.hidden && !online && !demo && !paused && (w.phase === PHASE.Play || w.phase === PHASE.Intro)) togglePause(true); };
  document.addEventListener("visibilitychange", away);
  host.onExit(() => document.removeEventListener("visibilitychange", away));

  // ---------- simulation (host and single player) ----------
  const isBot = (t: Tank) => t.seat < 0 || !t.human;
  function simulate(dt: number) {
    const now = performance.now();
    for (const t of w.tanks) {
      if (t.seat < 0 || !t.human) continue;
      if (t.seat === mySeat) {
        t.want = dirOf(); t.lim = Infinity;
        t.fire = fireHeld || firePend > now;
      } else {
        const inp = inputs[t.seat];
        t.want = inp.d - 1; t.lim = Infinity;
        t.fire = !!inp.h || pendF[t.seat] > now;
      }
    }
    runAI(w, dt, brain, isBot);
    step(w, dt);
    for (const id of w.ev.shot) {
      const t = byId(id);
      if (!t || t.seat < 0) continue;
      if (t.seat === mySeat) firePend = 0; else pendF[t.seat] = 0;
    }
    const auto = online || demo || w.endless;
    if (w.phase === PHASE.Clear && w.phaseT <= 0 && auto) {
      if (!online && !demo && w.endless && w.stage + 2 > prog.e) { prog.e = w.stage + 2; save("tank.prog", prog); }
      nextStage(w);
      if (demo && w.stage >= STAGES.length) startDemo();
    }
    if (w.phase === PHASE.Round && w.phaseT <= 0) nextStage(w);
    if ((online || demo) && w.phase === PHASE.Match && w.phaseT > 7) { if (demo) startDemo(); else newGame(0); }
    if (demo && w.phase === PHASE.Over && w.phaseT > 3) startDemo();
    feel();
    if (!demo) sounds();
  }
  /** Hit-stop and camera: earned by what the player did, not by everything that happens. */
  function feel() {
    const e = w.ev;
    if (demo) return;
    if (e.killedBy.includes(mySeat)) stopT = Math.max(stopT, 0.05);
    if (e.titanHit) stopT = Math.max(stopT, 0.03);
    if (e.titanDown) { stopT = 0.28; slowT = 1.1; shake = Math.max(shake, 1.2); }
    if (e.rage) { shake = Math.max(shake, 0.5); banner(L("DEV ÖFKELENDİ", "THE TITAN IS ENRAGED"), "#ff4d3d"); }
    if (e.titanIn) { shake = Math.max(shake, 0.35); banner(L("DİKKAT · DEV GELİYOR", "WARNING · TITAN INBOUND"), "#ff4d3d"); }
    if (e.died.some((id) => byId(id)?.seat === mySeat)) { stopT = Math.max(stopT, 0.12); shake = Math.max(shake, 0.9); navigator.vibrate?.([50, 30, 110]); }
    if (e.baseLost) { shake = 1.4; stopT = Math.max(stopT, 0.2); navigator.vibrate?.([80, 40, 160]); }
  }
  function sounds() {
    const e = w.ev;
    if (e.shot.some((id) => byId(id)?.seat === mySeat)) tks.fire();
    else if (e.shot.length) tks.fireFar();
    if (e.brick) tks.brick();
    if (e.steel) tks.steel();
    if (e.hit) tks.armour();
    if (e.baseLost) tks.big();
    else if (e.boom) tks.boom();
    if (e.drop) tks.appear();
    if (e.pick) tks.pick();
    if (e.fort) tks.fort();
    if (e.freeze) tks.freeze();
    if (e.life) tks.life();
    if (e.titanIn) tks.klaxon();
    if (e.rage) tks.rage();
    if (e.titanDown) { tks.big(); sfx.clear(4); }
  }

  function send(full = false) {
    if (w.gridVer !== lastGv) { lastGv = w.gridVer; gridT = w.time; }
    const withGrid = full || fullT <= 0 || Math.abs(w.time - gridT) < 0.7;
    if (fullT <= 0) fullT = 2;
    party.sendState({ s: snapshot(w, withGrid, sentFx), h: human.map(Number), lv: level } satisfies Msg);
    // effects go out for half a second, so a lost snapshot doesn't lose an explosion
    const keep = w.fx.filter((f) => f.id > sentFx);
    if (keep.length) setTimeout(() => { sentFx = Math.max(sentFx, keep[keep.length - 1].id); }, 500);
  }

  /** Guest: a snapshot from the host. */
  let gotGrid = false;
  function receive(m: Msg) {
    if (!m || !m.s || isHost) return;
    if (!gotGrid && !m.s.g) return;
    gotGrid = true;
    const mine = w.tanks.find((t) => t.seat === mySeat);
    const pred = mine && synced && mine.alive ? { x: mine.x, y: mine.y, dir: mine.dir, odo: mine.odo } : null;
    const fresh = applySnapshot(w, m.s, lastFx);
    for (const f of fresh) { lastFx = Math.max(lastFx, f.id); spawnFx(f); }
    const me = w.tanks.find((t) => t.seat === mySeat);
    if (pred && me?.alive && w.phase === PHASE.Play) {
      const gap = Math.abs(pred.x - me.x) + Math.abs(pred.y - me.y);
      if (gap < 1.5) { me.x = pred.x; me.y = pred.y; me.dir = pred.dir; me.odo = pred.odo; }
    }
    human = m.h.map(Boolean); level = m.lv;
    mode = w.mode;
    if (!synced) { synced = true; status(); }
    guestSounds(fresh);
  }
  function guestSounds(fresh: Fx[]) {
    for (const f of fresh) {
      if (f.k === "boom") tks.boom();
      else if (f.k === "big") tks.big();
      else if (f.k === "titan") { tks.big(); sfx.clear(4); shake = Math.max(shake, 1.2); }
      else if (f.k === "rage") { tks.rage(); banner(L("DEV ÖFKELENDİ", "THE TITAN IS ENRAGED"), "#ff4d3d"); }
      else if (f.k === "base") { tks.big(); shake = 1.4; }
      else if (f.k === "brick") tks.brick();
      else if (f.k === "steel" || f.k === "spark") tks.steel();
      else if (f.k === "hit") tks.armour();
      else if (f.k === "pick") tks.pick();
    }
  }
  function guestSend(force = false) {
    const d = dirOf();
    const key = `${d + 1}:${myF}:${fireHeld ? 1 : 0}`;
    const now = performance.now();
    if (!force && key === sentKey && now - sentT < 300) return;
    sentKey = key; sentT = now;
    party.sendInput({ d: d + 1, f: myF, h: fireHeld ? 1 : 0 } satisfies Input);
  }

  function update(dt: number) {
    if (online && !isHost) {
      guestTick(w, dt);
      const me = w.tanks.find((t) => t.seat === mySeat);
      if (me && synced) predict(w, me, dirOf(), dt);
      if (firePend && performance.now() > firePend) firePend = 0;
      guestSend();
      return;
    }
    if (!online && (paused || sw.sheetOpen || (mn.open && !demo))) return;
    if (stopT > 0) { stopT -= dt; return; }
    if (slowT > 0) { slowT -= dt; dt *= 0.35; }
    simulate(dt);
    for (const f of w.fx) if (f.id > lastFx) { lastFx = f.id; spawnFx(f); }
    if (online) {
      stateT -= dt; fullT -= dt;
      if (stateT <= 0) { stateT = 1 / 15; send(); }
    }
  }

  // ---------- drawing ----------
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const ground = new Ground(dpr);
  const spr = new Sprites(dpr);
  const [decal, dX] = layer(AW, AW, dpr);
  const [dark, kX] = layer(AW, AW, dpr);
  let mapKey = "", theme: Theme = ground.theme, causticTile: HTMLCanvasElement | null = null, causticPat: CanvasPattern | null = null;
  function refreshGround() {
    const key = `${w.mode}|${w.stage}|${w.round}|${w.endless}|${w.seed}`;
    if (key !== mapKey) {
      mapKey = key;
      theme = themeFor(w.mode === "versus" ? w.round : w.stage, w.endless, w.mode === "versus", w.night, w.boss);
      ground.build(w.grid, theme);
      causticTile = caustics(dpr, theme.foam);
      causticPat = g.createPattern(causticTile, "repeat");
      dX.clearRect(0, 0, AW, AW);
      return;
    }
    for (const i of ground.update(w.grid)) { const cx = i % N, cy = (i / N) | 0; chips(cx * C + C / 2, cy * C + C / 2, theme.brick[0], 3); }
  }
  const tankCol = (t: Tank) => (t.seat >= 0 ? SEAT_COLORS[t.seat] : ENEMY_COL[t.kind] ?? "#aaa");

  // ---------- effects ----------
  interface Bit { x: number; y: number; vx: number; vy: number; life: number; max: number; col: string; s: number; k: 0 | 1 | 2 }
  interface Ring { x: number; y: number; t0: number; r: number; col: string; dur: number }
  interface Pop { x: number; y: number; t0: number; text: string; col: string }
  interface Ball { x: number; y: number; t0: number; r: number; dur: number }
  let bits: Bit[] = [], rings: Ring[] = [], pops: Pop[] = [], balls: Ball[] = [], flashes: { x: number; y: number; dir: number; t0: number }[] = [];
  let shake = 0, lastTread = new Map<number, number>(), fadeT = 0;
  const recoil = new Map<number, number>();
  let ban: { text: string; col: string; t0: number } | null = null;
  const banner = (text: string, col: string) => { ban = { text, col, t0: performance.now() }; };
  function resetFx() { bits = []; rings = []; pops = []; balls = []; flashes = []; shake = 0; lastTread = new Map(); recoil.clear(); ban = null; }
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  function chips(x: number, y: number, col: string, n: number) {
    for (let i = 0; i < n; i++) { const a = Math.random() * Math.PI * 2, v = 30 + Math.random() * 90; bits.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 0, max: 0.3 + Math.random() * 0.3, col, s: 2 + Math.random() * 2.5, k: 0 }); }
  }
  function smoke(x: number, y: number, n: number, big = 1) {
    for (let i = 0; i < n; i++) { const a = Math.random() * Math.PI * 2, v = 8 + Math.random() * 26; bits.push({ x: x + Math.cos(a) * 6, y: y + Math.sin(a) * 6, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 10, life: 0, max: 0.8 + Math.random() * 0.7, col: "", s: (14 + Math.random() * 12) * big, k: 1 }); }
  }
  function sparks(x: number, y: number, n: number, col = "#fff3c4") {
    for (let i = 0; i < n; i++) { const a = Math.random() * Math.PI * 2, v = 60 + Math.random() * 150; bits.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 0, max: 0.14 + Math.random() * 0.18, col, s: 1.6, k: 2 }); }
  }
  function explode(x: number, y: number, size: number, col: string) {
    const now = performance.now();
    balls.push({ x, y, t0: now, r: 26 * size, dur: 380 + 160 * size });
    rings.push({ x, y, t0: now, r: 34 * size + 8, col: "#ffd9a0", dur: 420 + 120 * size });
    for (let i = 0; i < 10 + 8 * size; i++) { const a = Math.random() * Math.PI * 2, v = 50 + Math.random() * 150 * size; bits.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 0, max: 0.3 + Math.random() * 0.4, col: i % 3 ? "#ffcf7a" : col, s: 2 + Math.random() * 3, k: 0 }); }
    smoke(x, y, 4 + Math.round(3 * size), size);
    const r = 22 * size + 6;
    dX.globalAlpha = 0.9; dX.drawImage(spr.scorch(), x - r, y - r, r * 2, r * 2); dX.globalAlpha = 1;
  }
  function spawnFx(f: Fx) {
    const x = f.x * C, y = f.y * C, now = performance.now();
    if (f.k === "fire") {
      flashes.push({ x, y, dir: f.c, t0: now });
      // the gun that fired kicks back
      let bestT: Tank | null = null, bd = 9;
      for (const t of w.tanks) { if (!t.alive) continue; const d = Math.abs(t.x + 1 - f.x) + Math.abs(t.y + 1 - f.y); if (d < bd) { bd = d; bestT = t; } }
      if (bestT) recoil.set(bestT.id, now);
      return;
    }
    if (f.k === "boom") { explode(x, y, 1, "#ff8a3d"); return; }
    if (f.k === "big") { explode(x, y, 1.4, f.c >= 0 && f.c < 4 ? SEAT_COLORS[f.c] : "#ffd23f"); return; }
    if (f.k === "base") { explode(x, y, 1.8, "#ffd23f"); shake = 1.4; return; }
    if (f.k === "titan") {
      // a chain of blasts across the hull
      explode(x, y, 2.2, "#ff5a3a");
      for (let k = 1; k <= 4; k++) setTimeout(() => { if (!host.closed) explode(x + (Math.random() - 0.5) * 40, y + (Math.random() - 0.5) * 40, 1.1, "#ffb35c"); }, k * 130);
      return;
    }
    if (f.k === "rage") { rings.push({ x, y, t0: now, r: 70, col: "#ff4d3d", dur: 700 }); sparks(x, y, 16, "#ff8a6a"); return; }
    if (f.k === "brick") { chips(x, y, theme.brick[1], 6); chips(x, y, "rgba(210,170,140,.7)", 3); smoke(x, y, 1, 0.5); return; }
    if (f.k === "steel" || f.k === "spark") { sparks(x, y, 7); return; }
    if (f.k === "hit") { rings.push({ x, y, t0: now, r: 16, col: "#f6f4ff", dur: 260 }); chips(x, y, "#c9d2ee", 5); sparks(x, y, 5); return; }
    if (f.k === "pick") {
      const k = POWERS[f.c] ?? "star";
      rings.push({ x, y, t0: now, r: 38, col: POW_COL[k], dur: 520 });
      sparks(x, y, 10, POW_COL[k]);
      pops.push({ x, y: y - 10, t0: now, text: powTag(k), col: POW_COL[k] });
    }
  }
  const powTag = (k: Power) => k === "star" ? L("NAMLU+", "GUN+") : k === "shield" ? L("KALKAN", "SHIELD") : k === "fort" ? L("KALE", "FORT") : k === "freeze" ? L("DONDUR", "FREEZE") : k === "life" ? (w.mode === "coop" ? L("+1 CAN", "+1 LIFE") : L("+1 ZIRH", "+1 ARMOUR")) : L("BOMBA", "BLAST");

  // ---------- heat map ----------
  const heat = document.createElement("canvas");
  heat.width = P; heat.height = P;
  const hx = heat.getContext("2d")!;
  const img = hx.createImageData(P, P);
  let heatT = 0;
  function paintHeat() {
    const me = w.tanks.find((t) => t.seat === mySeat);
    const team = w.mode === "coop" ? ENEMY_TEAM : me?.team ?? 0;
    if (overlay === "danger") {
      const d = isHost || !online ? brain.danger(w, team) : dangerMap(w, team);
      for (let i = 0; i < P * P; i++) {
        const v = Math.min(1, d[i] / 1.6);
        img.data[i * 4] = 255; img.data[i * 4 + 1] = Math.round(77 + (d[i] > 1.5 ? 120 : 0) * Math.min(1, d[i] - 1.5)); img.data[i * 4 + 2] = 109; img.data[i * 4 + 3] = Math.round(v * 150);
      }
    } else {
      const myTeam = w.mode === "coop" ? 0 : team;
      const f = isHost || !online ? brain.infl(w, myTeam) : influenceMap(w, myTeam, passCost(w));
      for (let i = 0; i < P * P; i++) {
        const v = Math.max(-1, Math.min(1, f[i]));
        if (v >= 0) { img.data[i * 4] = 34; img.data[i * 4 + 1] = 228; img.data[i * 4 + 2] = 255; }
        else { img.data[i * 4] = 255; img.data[i * 4 + 1] = 106; img.data[i * 4 + 2] = 61; }
        img.data[i * 4 + 3] = Math.round(Math.abs(v) * 120);
      }
    }
    hx.putImageData(img, 0, 0);
  }

  // ---------- the frame ----------
  function drawTank(t: Tank, now: number) {
    const px = t.x * C, py = t.y * C, S = C * 2, cx = px + C, cy = py + C;
    const col = tankCol(t);
    if (t.spawn > 0) {
      // arriving: a turning four-point star (a titan: a red warp ring)
      const k = (now / 90) % 4, r = (t.kind === "boss" ? 16 : 10) + Math.abs(2 - k) * 6;
      g.save(); g.translate(cx, cy); g.rotate(now / 300);
      g.fillStyle = t.seat >= 0 ? col : t.kind === "boss" ? "#ff5a4a" : "#f2efff"; g.globalAlpha = 0.85;
      g.beginPath();
      for (let i = 0; i < 8; i++) { const a = (i / 8) * Math.PI * 2, rr = i % 2 ? r * 0.3 : r; g.lineTo(Math.cos(a) * rr, Math.sin(a) * rr); }
      g.fill(); g.restore(); g.globalAlpha = 1;
      return;
    }
    const big = t.kind === "boss" ? 1.32 : 1;
    if (t.seat >= 0) g.drawImage(spr.glow(col + "38"), cx - 36, cy - 36, 72, 72);
    if (t.carrier) { const p = 0.5 + 0.5 * Math.sin(now / 110); g.globalAlpha = 0.35 + p * 0.5; g.drawImage(spr.glow("#ff3f6a"), cx - 38, cy - 38, 76, 76); g.globalAlpha = 1; }
    if (t.kind === "boss" && t.rage) { const p = 0.5 + 0.5 * Math.sin(now / 90); g.globalAlpha = 0.35 + p * 0.35; g.drawImage(spr.glow("#ff2a1f"), cx - 52, cy - 52, 104, 104); g.globalAlpha = 1; }
    g.drawImage(spr.shade(), cx - C * big - 4 + 3, cy - C * big - 4 + 5, (S + 8) * big, (S + 8) * big);
    g.save(); g.translate(cx, cy); g.rotate((t.dir * Math.PI) / 2); g.scale(big, big);
    // treads with moving links
    const slim = t.kind === "fast";
    const tw = slim ? 8.5 : 10, tx0 = slim ? -C + 4 : -C + 1.5;
    for (const side of [tx0, C - tw - (slim ? 4 : 1.5)]) {
      g.fillStyle = "#15131c"; g.beginPath(); g.roundRect(side, -C + 2.5, tw, S - 5, 3.5); g.fill();
      g.fillStyle = "rgba(200,195,225,.26)";
      const off = ((t.odo * C) % 5 + 5) % 5;
      for (let yy = -C + 3.5 + off; yy < C - 3.5; yy += 5) g.fillRect(side + 1.2, yy, tw - 2.4, 1.5);
      g.fillStyle = "rgba(255,255,255,.08)"; g.fillRect(side, -C + 3, 1, S - 6);
    }
    const hpKey = t.kind === "armour" ? t.hp : 1;
    const bodyCol = t.kind === "armour" && t.hp <= 2 ? (t.hp === 1 ? "#b07a86" : "#8d88b0") : col;
    g.drawImage(spr.hull(t.kind, bodyCol, hpKey, t.maxHp), -C, -C, S, S);
    // the turret kicks back when it fires
    const rk = recoil.get(t.id);
    const kick = rk ? Math.max(0, 1 - (now - rk) / 140) : 0;
    g.drawImage(spr.turret(t.kind, bodyCol), -C, -C + kick * 4, S, S);
    g.restore();
    if (t.frozen > 0 || (w.freeze > 0 && (w.mode === "coop" ? t.team === ENEMY_TEAM : t.team !== w.freezeTeam))) {
      g.fillStyle = "rgba(150,220,255,.26)"; g.beginPath(); g.roundRect(px + 2, py + 2, S - 4, S - 4, 6); g.fill();
      g.strokeStyle = "rgba(220,245,255,.5)"; g.lineWidth = 1; g.stroke();
    }
    if (t.shield > 0) {
      const a = t.shield < 1.5 && Math.floor(now / 100) % 2 ? 0.3 : 0.8;
      g.save(); g.translate(cx, cy); g.rotate(now / 400); g.globalAlpha = a;
      g.strokeStyle = "rgba(160,240,255,.85)"; g.lineWidth = 1.6; g.setLineDash([6, 5]);
      g.beginPath(); g.arc(0, 0, C + 3, 0, Math.PI * 2); g.stroke(); g.setLineDash([]); g.restore(); g.globalAlpha = 1;
    }
    // smoke from a wounded armour or titan
    if ((t.kind === "armour" && t.hp <= 2) || (t.kind === "boss" && t.hp <= t.maxHp / 2)) {
      if (Math.random() < 0.08 && !reduced) bits.push({ x: cx + (Math.random() - 0.5) * 14, y: cy, vx: (Math.random() - 0.5) * 8, vy: -16, life: 0, max: 0.9, col: "", s: 10, k: 1 });
    }
  }
  function drawBase(now: number) {
    if (!w.base) return;
    const x = BASE.x * C, y = BASE.y * C, S = C * 2, cx = x + C;
    if (w.base.alive) {
      g.drawImage(spr.glow("rgba(255,210,63,.32)"), cx - 44, y + C - 44, 88, 88);
      // plinth
      g.fillStyle = "#231d36"; g.beginPath(); g.roundRect(x + 3, y + 5, S - 6, S - 7, 7); g.fill();
      g.fillStyle = "rgba(255,255,255,.08)"; g.fillRect(x + 5, y + 6, S - 10, 1.5);
      // an eagle: wings spread, head to one side
      g.save(); g.translate(cx, y + 26);
      const flap = reduced ? 0 : Math.sin(now / 700) * 0.6;
      g.fillStyle = "#ffd23f";
      g.beginPath();
      g.moveTo(0, -8); g.lineTo(5, -4 - flap); g.lineTo(17, -10 - flap); g.lineTo(14, -3); g.lineTo(18, -1); g.lineTo(12, 3); g.lineTo(6, 3);
      g.lineTo(4, 10); g.lineTo(0, 13); g.lineTo(-4, 10); g.lineTo(-6, 3); g.lineTo(-12, 3); g.lineTo(-18, -1); g.lineTo(-14, -3); g.lineTo(-17, -10 - flap); g.lineTo(-5, -4 - flap); g.closePath(); g.fill();
      g.fillStyle = "#c98c12"; g.beginPath(); g.moveTo(0, -8); g.lineTo(4, -12); g.lineTo(7, -10); g.lineTo(3, -6); g.closePath(); g.fill();
      g.fillStyle = "#231d36"; g.fillRect(3, -10.5, 1.6, 1.6);
      g.restore();
      const p = 0.6 + 0.4 * Math.sin(now / 420);
      g.fillStyle = `rgba(255,240,180,${p})`; g.beginPath(); g.arc(cx, y + 40, 2.2, 0, Math.PI * 2); g.fill();
    } else {
      g.fillStyle = "#211a22"; g.beginPath(); g.roundRect(x + 4, y + 18, S - 8, S - 20, 6); g.fill();
      g.fillStyle = "#3a2a2a";
      for (const [a, b, r] of [[12, 30, 7], [26, 34, 9], [36, 28, 6], [20, 22, 5]]) { g.beginPath(); g.arc(x + a, y + b, r, 0, Math.PI * 2); g.fill(); }
      const p = 0.5 + 0.5 * Math.sin(now / 180);
      g.drawImage(spr.glow(`rgba(255,120,60,${(0.35 + p * 0.25).toFixed(2)})`), cx - 22, y + C - 10, 44, 36);
      if (Math.random() < 0.15 && !reduced) bits.push({ x: cx + (Math.random() - 0.5) * 16, y: y + 28, vx: 0, vy: -18, life: 0, max: 1.2, col: "", s: 12, k: 1 });
    }
    if (w.fort > 0 && (w.fort > 3 || Math.floor(now / 200) % 2 === 0)) {
      g.strokeStyle = "rgba(183,195,224,.55)"; g.lineWidth = 1.5;
      g.beginPath(); g.roundRect(11 * C - 2, 23 * C - 2, 4 * C + 4, 3 * C + 4, 4); g.stroke();
    }
  }
  function drawPower(now: number) {
    for (const p of w.powers) {
      if (p.t < 3 && Math.floor(now / 140) % 2) continue;
      const x = p.x * C + C, y = p.y * C + C, col = POW_COL[p.kind], bob = reduced ? 0 : Math.sin(now / 240) * 2;
      g.drawImage(spr.glow(col + "88"), x - 32, y - 32 + bob, 64, 64);
      g.fillStyle = "#0b0918"; g.beginPath(); g.roundRect(x - 15, y - 15 + bob, 30, 30, 8); g.fill();
      g.strokeStyle = col; g.lineWidth = 2; g.stroke();
      g.fillStyle = "rgba(255,255,255,.12)"; g.fillRect(x - 12, y - 13 + bob, 24, 2);
      g.fillStyle = col; g.font = "900 18px system-ui, sans-serif"; g.textAlign = "center"; g.textBaseline = "middle";
      g.fillText(powSym(p.kind), x, y + 1 + bob); g.textBaseline = "alphabetic";
    }
  }
  function drawShells() {
    for (const b of w.bullets) {
      const x = b.x * C, y = b.y * C;
      const col = b.team === ENEMY_TEAM ? (b.steel ? "#ff5a3a" : "#ff8a5c") : w.mode === "versus" ? SEAT_COLORS[b.team] ?? "#fff" : "#bff6ff";
      const [dx, dy] = DIRS[b.dir];
      g.drawImage(spr.glow(col + "aa"), x - 11, y - 11, 22, 22);
      g.strokeStyle = col; g.globalAlpha = 0.5; g.lineWidth = 2.6; g.lineCap = "round";
      g.beginPath(); g.moveTo(x, y); g.lineTo(x - dx * 14, y - dy * 14); g.stroke(); g.globalAlpha = 1;
      g.fillStyle = "#fffbe8"; g.beginPath(); g.arc(x, y, 2.6, 0, Math.PI * 2); g.fill();
    }
  }
  function drawWater(now: number) {
    if (!ground.hasWater || !causticPat) return;
    g.save(); g.clip(ground.water);
    const k = reduced ? 0 : now / 1000;
    g.globalAlpha = 0.55;
    g.translate((k * 9) % 96, (k * 5) % 96);
    g.fillStyle = causticPat; g.fillRect(-96, -96, AW + 192, AW + 192);
    g.translate(-((k * 9) % 96) - ((k * 14) % 96), -((k * 5) % 96) + ((k * 4) % 96));
    g.globalAlpha = 0.3; g.fillRect(-96, -96, AW + 192, AW + 192);
    g.restore(); g.globalAlpha = 1;
  }
  function drawIce(now: number) {
    if (reduced) return;
    // a few glints wander over the ice
    for (let i = 0; i < ground.ice.length; i += 7) {
      const c = ground.ice[i], ph = ((now / 1000 + (c % 13) * 0.37) % 3) / 3;
      if (ph > 0.12) continue;
      const k = Math.sin((ph / 0.12) * Math.PI), x = (c % N) * C + 12, y = ((c / N) | 0) * C + 8, r = 5 * k;
      g.strokeStyle = `rgba(255,255,255,${(0.8 * k).toFixed(2)})`; g.lineWidth = 1;
      g.beginPath(); g.moveTo(x - r, y); g.lineTo(x + r, y); g.moveTo(x, y - r); g.lineTo(x, y + r); g.stroke();
    }
  }
  function drawOverlay(now: number) {
    if (overlay === "off" || demo) return;
    if (now - heatT > 200) { heatT = now; paintHeat(); }
    g.save(); g.imageSmoothingEnabled = true; g.globalAlpha = 0.85;
    g.drawImage(heat, C * 0.5, C * 0.5, P * C, P * C);
    g.restore();
    // planned paths and firing spots
    for (const t of w.tanks) {
      if (!t.alive || t.spawn > 0 || t.seat === mySeat || (t.seat >= 0 && t.human)) continue;
      const col = t.team === ENEMY_TEAM ? "#ff9b7a" : tankCol(t);
      if (t.path.length) {
        g.strokeStyle = col; g.globalAlpha = 0.6; g.lineWidth = 2; g.setLineDash([3, 6]); g.lineCap = "round";
        g.beginPath(); g.moveTo(t.x * C + C, t.y * C + C);
        for (const p of t.path) g.lineTo((p % P) * C + C, ((p / P) | 0) * C + C);
        g.stroke(); g.setLineDash([]); g.globalAlpha = 1;
      }
      if (t.goal >= 0 && (t.intent === "base" || t.intent === "hunt" || t.intent === "flank" || t.intent === "guard")) {
        const gx = (t.goal % P) * C + C, gy = ((t.goal / P) | 0) * C + C;
        g.strokeStyle = col; g.lineWidth = 1.6; g.globalAlpha = 0.8;
        g.beginPath(); g.moveTo(gx - 6, gy); g.lineTo(gx + 6, gy); g.moveTo(gx, gy - 6); g.lineTo(gx, gy + 6); g.stroke(); g.globalAlpha = 1;
      }
    }
  }
  function drawTags() {
    if (overlay === "off" || demo) return;
    const shrink = Math.min(1, (canvas.clientWidth || CW) / CW);
    const fs = Math.round(Math.min(15, 9.5 / Math.max(shrink, 0.55)));
    g.font = `800 ${fs}px ui-monospace, monospace`; g.textAlign = "center";
    for (const t of w.tanks) {
      if (!t.alive || t.spawn > 0 || (t.seat >= 0 && t.human)) continue;
      const tag = TAG[t.intent]?.();
      if (!tag) continue;
      const x = t.x * C + C, y = t.y * C - 4;
      const tw = g.measureText(tag).width + 8;
      g.fillStyle = "rgba(8,6,20,.75)"; g.beginPath(); g.roundRect(x - tw / 2, y - fs, tw, fs + 4, 4); g.fill();
      g.fillStyle = t.intent === "hunt" || t.intent === "aim" ? "#ff8a9e" : t.intent === "base" ? "#ffd23f" : t.intent === "flank" ? "#d6a8ff" : "#e8e5ff";
      g.fillText(tag, x, y + 1);
    }
  }
  function drawFx(dt: number, now: number) {
    // light first: muzzle flashes and fireballs add up
    g.globalCompositeOperation = "lighter";
    for (const f of flashes) {
      const k = (now - f.t0) / 90;
      if (k > 1) continue;
      g.globalAlpha = 1 - k; g.drawImage(spr.glow("rgba(255,236,170,1)"), f.x - 18, f.y - 18, 36, 36);
    }
    for (const b of balls) {
      const k = (now - b.t0) / b.dur;
      if (k > 1) continue;
      const r = b.r * (0.55 + k * 0.7);
      g.globalAlpha = (1 - k) * (1 - k);
      g.drawImage(spr.fireball(), b.x - r, b.y - r, r * 2, r * 2);
      g.globalAlpha = (1 - k) * 0.35;
      g.drawImage(spr.glow("rgba(255,150,60,1)"), b.x - r * 2.4, b.y - r * 2.4, r * 4.8, r * 4.8);
    }
    g.globalCompositeOperation = "source-over"; g.globalAlpha = 1;
    flashes = flashes.filter((f) => now - f.t0 < 90);
    balls = balls.filter((b) => now - b.t0 < b.dur);
    for (const r of rings) {
      const k = (now - r.t0) / r.dur;
      if (k > 1) continue;
      g.globalAlpha = (1 - k) * 0.8;
      g.strokeStyle = r.col; g.lineWidth = 2.5 * (1 - k) + 0.5; g.beginPath(); g.arc(r.x, r.y, 6 + r.r * k, 0, Math.PI * 2); g.stroke();
    }
    g.globalAlpha = 1;
    rings = rings.filter((r) => now - r.t0 < r.dur);
    for (const p of bits) { p.life += dt; p.x += p.vx * dt; p.y += p.vy * dt; const d = p.k === 1 ? 0.97 : 0.91; p.vx *= d; p.vy *= d; }
    bits = bits.filter((p) => p.life < p.max);
    if (bits.length > 360) bits.splice(0, bits.length - 360);
    const sm = spr.smoke();
    for (const p of bits) {
      const k = p.life / p.max;
      if (p.k === 1) { const s = p.s * (0.6 + k); g.globalAlpha = (1 - k) * 0.9; g.drawImage(sm, p.x - s, p.y - s, s * 2, s * 2); continue; }
      g.globalAlpha = 1 - k; g.fillStyle = p.col;
      g.fillRect(p.x - p.s / 2, p.y - p.s / 2, p.s, p.s);
    }
    g.globalAlpha = 1;
    pops = pops.filter((p) => now - p.t0 < 900);
    for (const p of pops) {
      const k = (now - p.t0) / 900;
      g.globalAlpha = k < 0.7 ? 1 : (1 - k) / 0.3; g.fillStyle = p.col; g.font = "800 14px ui-monospace, monospace"; g.textAlign = "center";
      g.fillText(p.text, p.x, p.y - k * 24); g.globalAlpha = 1;
    }
  }
  function treads(dt: number) {
    for (const t of w.tanks) {
      if (!t.alive || t.spawn > 0) continue;
      const last = lastTread.get(t.id) ?? t.odo;
      if (t.odo - last < 0.5) { if (!lastTread.has(t.id)) lastTread.set(t.id, t.odo); continue; }
      lastTread.set(t.id, t.odo);
      const vert = t.dir === 0 || t.dir === 2;
      dX.fillStyle = theme.id === "snow" ? "rgba(0,10,30,.28)" : "rgba(0,0,0,.2)";
      const cx = t.x * C + C, cy = t.y * C + C;
      if (vert) { dX.fillRect(cx - C + 3, cy - 1, 8, 3); dX.fillRect(cx + C - 11, cy - 1, 8, 3); }
      else { dX.fillRect(cx - 1, cy - C + 3, 3, 8); dX.fillRect(cx - 1, cy + C - 11, 3, 8); }
      // dust on sand and snow
      if ((theme.id === "desert" || theme.id === "snow") && Math.random() < 0.35 && !reduced) {
        const [dx, dy] = DIRS[t.dir];
        bits.push({ x: cx - dx * C, y: cy - dy * C, vx: -dx * 10 + (Math.random() - 0.5) * 8, vy: -dy * 10 - 4, life: 0, max: 0.6, col: "", s: 7, k: 1 });
      }
    }
    fadeT += dt;
    if (fadeT > 0.4) {
      fadeT = 0;
      dX.save(); dX.globalCompositeOperation = "destination-out"; dX.fillStyle = "rgba(0,0,0,.04)"; dX.fillRect(0, 0, AW, AW); dX.restore();
    }
  }
  /** Night: the arena is dark except around lights (players' headlights, the base, shells, fire). */
  function drawNight(now: number) {
    if (!w.night) return;
    kX.globalCompositeOperation = "source-over";
    kX.clearRect(0, 0, AW, AW);
    kX.fillStyle = "rgba(3,5,16,.88)"; kX.fillRect(0, 0, AW, AW);
    kX.globalCompositeOperation = "destination-out";
    const lt = spr.light(), cone = spr.cone();
    const hole = (x: number, y: number, r: number, a = 1) => { kX.globalAlpha = a; kX.drawImage(lt, x - r, y - r, r * 2, r * 2); };
    for (const t of w.tanks) {
      if (!t.alive) continue;
      const cx = t.x * C + C, cy = t.y * C + C;
      if (t.seat >= 0) {
        hole(cx, cy, 64);
        kX.save(); kX.translate(cx, cy); kX.rotate((t.dir * Math.PI) / 2); kX.globalAlpha = 0.95; kX.drawImage(cone, -60, -200, 120, 190); kX.restore();
      } else hole(cx, cy, t.kind === "boss" ? 40 : 18, 0.45);
    }
    if (w.base?.alive) hole(BASE.x * C + C, BASE.y * C + C, 70, 0.9);
    for (const b of w.bullets) hole(b.x * C, b.y * C, 26, 0.9);
    for (const f of flashes) hole(f.x, f.y, 60, Math.max(0, 1 - (now - f.t0) / 90));
    for (const b of balls) { const k = (now - b.t0) / b.dur; if (k < 1) hole(b.x, b.y, b.r * 4, 1 - k); }
    for (const p of w.powers) hole(p.x * C + C, p.y * C + C, 34, 0.8);
    kX.globalAlpha = 1; kX.globalCompositeOperation = "source-over";
    g.drawImage(dark, 0, 0, AW, AW);
    // enemy eyes in the dark
    for (const t of w.tanks) {
      if (!t.alive || t.seat >= 0 || t.spawn > 0) continue;
      const [dx, dy] = DIRS[t.dir];
      const x = t.x * C + C + dx * 5, y = t.y * C + C + dy * 5;
      g.drawImage(spr.glow("rgba(255,60,80,.9)"), x - 7, y - 7, 14, 14);
    }
  }

  function drawHud(now: number) {
    g.fillStyle = "#0b0a14"; g.fillRect(0, 0, CW, TOP);
    const hg = g.createLinearGradient(0, 0, 0, TOP);
    hg.addColorStop(0, "rgba(255,255,255,.05)"); hg.addColorStop(1, "rgba(255,255,255,0)");
    g.fillStyle = hg; g.fillRect(0, 0, CW, TOP);
    g.fillStyle = "rgba(255,106,77,.25)"; g.fillRect(0, TOP - 1, CW, 1);
    const shrink = Math.min(1, (canvas.clientWidth || CW) / CW);
    const fs = Math.round(Math.min(18, 12.5 / Math.max(shrink, 0.6)));
    g.font = `800 ${fs}px ui-monospace, monospace`; g.textBaseline = "middle"; g.textAlign = "left";
    const me = w.tanks.find((t) => t.seat === mySeat);
    const right = CW - (online ? 12 : 50);
    if (w.mode === "coop") {
      g.fillStyle = "#f2efff";
      const head = w.endless ? L(`DALGA ${w.stage + 1}`, `WAVE ${w.stage + 1}`) : L(`AŞAMA ${w.stage + 1}`, `STAGE ${w.stage + 1}`);
      g.fillText(head, 12, TOP / 2);
      // the enemies still to come, as tank icons in two rows (titans in red)
      const left = enemiesLeft(w), x0 = Math.round(CW / 2 - 10 * 10 + 20);
      const titans = w.queue.filter((k) => k === "boss").length;
      for (let i = 0; i < 20; i++) {
        const x = x0 + (i % 10) * 10, y = 5 + Math.floor(i / 10) * 15;
        g.globalAlpha = i < left ? 1 : 0.12;
        g.drawImage(spr.icon(i < titans ? "#ff5a4a" : "#ff9a72"), x, y, 9, 10);
      }
      g.globalAlpha = 1;
      if (w.freeze > 0) { g.fillStyle = POW_COL.freeze; g.fillText(`❄ ${Math.ceil(w.freeze)}`, x0 + 104, TOP / 2); }
      if (me) {
        g.textAlign = "right";
        let x = right;
        for (let k = 2; k >= 0; k--) { g.fillStyle = k < me.power ? POW_COL.star : "rgba(255,255,255,.14)"; g.fillText("★", x, TOP / 2); x -= fs * 0.95; }
        x -= 8;
        g.fillStyle = SEAT_COLORS[me.seat]; g.fillText(`×${me.lives}`, x, TOP / 2);
        const lw = g.measureText(`×${me.lives}`).width;
        g.drawImage(spr.icon(SEAT_COLORS[me.seat]), x - lw - 14, TOP / 2 - 7, 11, 14);
        x -= lw + 24;
        g.fillStyle = "rgba(242,239,255,.75)"; g.fillText(String(w.score[me.seat]), x, TOP / 2);
      }
    } else {
      g.fillStyle = "#f2efff"; g.fillText(L(`TUR ${w.round}`, `ROUND ${w.round}`), 12, TOP / 2);
      const left = Math.max(0, ROUND_TIME - w.time);
      g.textAlign = "center"; g.fillStyle = left < 15 ? "#ff8a3d" : "rgba(242,239,255,.75)";
      g.fillText(`${Math.floor(left / 60)}:${String(Math.floor(left % 60)).padStart(2, "0")}`, CW / 2 - 40, TOP / 2);
      g.textAlign = "right";
      let x = right;
      for (let s = 3; s >= 0; s--) {
        for (let k = WINS_TO_TAKE - 1; k >= 0; k--) {
          g.fillStyle = k < w.wins[s] ? SEAT_COLORS[s] : "rgba(255,255,255,.1)";
          g.beginPath(); g.arc(x - 4, TOP / 2, 4, 0, Math.PI * 2); g.fill(); x -= 11;
        }
        x -= 8;
      }
    }
    g.textBaseline = "alphabetic";
    void now;
  }
  /** The titan's armour bar, under the HUD while one is on the field. */
  function drawTitanBar(now: number) {
    const ts = w.tanks.filter((t) => t.kind === "boss" && t.alive);
    if (!ts.length) return;
    ts.forEach((t, i) => {
      const bw = 260, x = CW / 2 - bw / 2, y = TOP + 8 + i * 18;
      g.fillStyle = "rgba(8,6,16,.78)"; g.beginPath(); g.roundRect(x - 56, y - 2, bw + 64, 14, 7); g.fill();
      g.fillStyle = t.rage && Math.floor(now / 160) % 2 ? "#ffb0a0" : "#ff6a4d"; g.font = "800 10px ui-monospace, monospace"; g.textAlign = "left"; g.textBaseline = "middle";
      g.fillText(L("DEV", "TITAN"), x - 48, y + 5);
      g.fillStyle = "rgba(255,255,255,.08)"; g.fillRect(x, y + 1, bw, 8);
      const k = Math.max(0, t.hp / Math.max(1, t.maxHp));
      const gr = g.createLinearGradient(x, 0, x + bw, 0);
      gr.addColorStop(0, "#ff2a1f"); gr.addColorStop(1, t.rage ? "#ff8a3d" : "#ffb35c");
      g.fillStyle = gr; g.fillRect(x, y + 1, bw * k, 8);
      g.fillStyle = "rgba(0,0,0,.45)";
      for (let s = 1; s < t.maxHp; s++) g.fillRect(x + (bw * s) / t.maxHp, y + 1, 1, 8);
      g.textBaseline = "alphabetic";
    });
  }
  function drawBanner(now: number) {
    if (!ban) return;
    const k = (now - ban.t0) / 2200;
    if (k > 1) { ban = null; return; }
    const a = k < 0.12 ? k / 0.12 : k > 0.8 ? (1 - k) / 0.2 : 1;
    const y = TOP + AW * 0.3;
    g.globalAlpha = a;
    g.fillStyle = "rgba(20,4,6,.78)"; g.fillRect(0, y - 22, CW, 44);
    // hazard stripes
    g.save(); g.beginPath(); g.rect(0, y - 22, CW, 4); g.rect(0, y + 18, CW, 4); g.clip();
    g.fillStyle = ban.col; g.fillRect(0, y - 22, CW, 44);
    g.fillStyle = "#1a0508";
    for (let x = -40 + ((now / 20) % 20); x < CW; x += 20) { g.beginPath(); g.moveTo(x, y + 22); g.lineTo(x + 10, y - 22); g.lineTo(x + 16, y - 22); g.lineTo(x + 6, y + 22); g.fill(); }
    g.restore();
    g.fillStyle = Math.floor(now / 180) % 2 ? "#fff1ec" : ban.col; g.font = "900 22px system-ui, sans-serif"; g.textAlign = "center"; g.textBaseline = "middle";
    g.fillText(ban.text, CW / 2, y + 1);
    g.textBaseline = "alphabetic"; g.globalAlpha = 1;
  }
  function card(title: string, col: string, lines: (() => void) | null, hint: string, alpha: number, hgt = 170) {
    g.globalAlpha = alpha;
    g.fillStyle = "rgba(6,4,16,.5)"; g.fillRect(0, TOP, CW, AW);
    const cw = 400, x0 = CW / 2 - cw / 2, y0 = TOP + AW / 2 - hgt / 2;
    g.fillStyle = "rgba(14,11,32,.95)"; g.strokeStyle = col; g.lineWidth = 1.5;
    g.beginPath(); g.roundRect(x0, y0, cw, hgt, 18); g.fill(); g.stroke();
    g.textAlign = "center"; g.fillStyle = col; g.font = "900 30px system-ui, sans-serif";
    g.fillText(title, CW / 2, y0 + 48);
    g.save(); g.translate(0, y0); lines?.(); g.restore();
    if (hint) { g.fillStyle = "rgba(246,244,255,.65)"; g.font = "600 13px system-ui, sans-serif"; g.fillText(hint, CW / 2, y0 + hgt - 16); }
    g.globalAlpha = 1;
  }
  function drawCards(now: number) {
    if (demo || mn.open) return;
    if (w.phase === PHASE.Intro && synced) {
      const k = 1 - w.phaseT / 1.8, a = k < 0.15 ? k / 0.15 : k > 0.75 ? (1 - k) / 0.25 : 1;
      const slide = reduced ? 0 : (1 - Math.min(1, k / 0.18)) * 40;
      g.globalAlpha = Math.max(0, a);
      const y = TOP + AW / 2;
      const gr = g.createLinearGradient(0, 0, CW, 0);
      gr.addColorStop(0, "rgba(8,6,20,0)"); gr.addColorStop(0.2, "rgba(8,6,20,.82)"); gr.addColorStop(0.8, "rgba(8,6,20,.82)"); gr.addColorStop(1, "rgba(8,6,20,0)");
      g.fillStyle = gr; g.fillRect(0, y - 58, CW, 104);
      g.fillStyle = "rgba(255,106,77,.6)"; g.fillRect(CW * 0.2, y - 58, CW * 0.6, 1); g.fillRect(CW * 0.2, y + 45, CW * 0.6, 1);
      g.textAlign = "center";
      g.fillStyle = "#ff8a6a"; g.font = "800 12px ui-monospace, monospace";
      const head = w.mode === "versus" ? L(`TUR ${w.round}`, `ROUND ${w.round}`) : w.endless ? L(`DALGA ${w.stage + 1}`, `WAVE ${w.stage + 1}`) : L(`AŞAMA ${w.stage + 1}`, `STAGE ${w.stage + 1}`);
      g.fillText(head, CW / 2, y - 32);
      g.fillStyle = "#f6f4ff"; g.font = "900 38px system-ui, sans-serif";
      const name = w.mode === "versus" ? L("Son tank ayakta", "Last tank standing") : w.endless ? L("Sonsuz", "Endless") : stageName(w.stage);
      g.fillText(name, CW / 2 + slide, y + 6);
      g.fillStyle = "rgba(246,244,255,.62)"; g.font = "700 12px ui-monospace, monospace";
      const trait = w.boss ? L("DEV GELİYOR · ", "TITAN INBOUND · ") : w.night ? L("GECE · ", "NIGHT · ") : "";
      const sub2 = w.mode === "versus" ? L("SON AYAKTA KALAN TURU ALIR", "LAST TANK STANDING TAKES THE ROUND") : trait + L("KARTALI KORU", "PROTECT THE EAGLE");
      g.fillText(sub2, CW / 2, y + 32);
      g.globalAlpha = 1;
      return;
    }
    if (w.phase === PHASE.Clear && (online || w.endless)) {
      const a = Math.min(1, (now - overAt) / 300);
      const seats = w.tanks.filter((t) => t.seat >= 0).sort((p, q) => p.seat - q.seat);
      card(L("AŞAMA TEMİZ", "STAGE CLEAR"), "#7dff6a", () => {
        seats.forEach((t, i) => {
          const y = 84 + i * 24;
          g.fillStyle = SEAT_COLORS[t.seat]; g.beginPath(); g.arc(CW / 2 - 170, y - 4, 5, 0, Math.PI * 2); g.fill();
          g.textAlign = "left"; g.fillStyle = "#f2efff"; g.font = "700 13px system-ui, sans-serif"; g.fillText(label(t), CW / 2 - 158, y);
          g.font = "700 12px ui-monospace, monospace";
          KINDS.forEach((k, j) => {
            const x = CW / 2 - 60 + j * 46;
            g.drawImage(spr.icon(ENEMY_COL[k]), x, y - 11, 9, 11);
            g.fillStyle = "rgba(242,239,255,.75)"; g.fillText(`×${w.tally[t.seat][j]}`, x + 13, y);
          });
          g.textAlign = "right"; g.fillStyle = "#ffd23f"; g.fillText(String(w.score[t.seat]), CW / 2 + 180, y);
        });
      }, "", a, 110 + seats.length * 24);
      return;
    }
    if (w.phase === PHASE.Over && online) {
      const a = Math.min(1, (now - overAt) / 400);
      const lost = w.base && !w.base.alive;
      const total = w.score.reduce((s, v) => s + v, 0);
      card(lost ? L("ÜS DÜŞTÜ", "THE BASE FELL") : L("TANKLAR BİTTİ", "OUT OF TANKS"), "#ff4d6d", () => {
        g.textAlign = "center"; g.fillStyle = "#f2efff"; g.font = "800 22px ui-monospace, monospace";
        g.fillText(String(total), CW / 2, 92);
        g.fillStyle = "rgba(242,239,255,.6)"; g.font = "600 12px system-ui, sans-serif";
        const reached = w.endless ? L(`${w.stage + 1}. dalga`, `wave ${w.stage + 1}`) : L(`${w.stage + 1}. aşama`, `stage ${w.stage + 1}`);
        g.fillText(L(`takım puanı · ${reached}`, `team score · ${reached}`), CW / 2, 114);
      }, isHost ? L("yeni oyun için Yeni oyun", "New game to play again") : "", a);
      return;
    }
    if (w.phase === PHASE.Round || (w.phase === PHASE.Match && online)) {
      const a = Math.min(1, (now - overAt) / 300);
      const r = w.phase === PHASE.Round ? w.roundWinner : w.matchWinner;
      const rt = w.tanks.find((t) => t.seat === r);
      const title = w.phase === PHASE.Match
        ? (r === mySeat ? L("MAÇI KAZANDIN!", "YOU WIN!") : rt ? L(`${label(rt)} kazandı`, `${label(rt)} wins`) : L("BERABERE", "DRAW"))
        : (r === mySeat ? L("TUR SENİN", "ROUND TO YOU") : rt ? L(`Tur: ${label(rt)}`, `Round: ${label(rt)}`) : L("TUR BERABERE", "ROUND DRAWN"));
      card(title, r >= 0 ? SEAT_COLORS[r] : "#ffd23f", () => {
        for (let s = 0; s < 4; s++) {
          const t = w.tanks.find((o) => o.seat === s);
          if (!t) continue;
          const x = CW / 2 + (s - 1.5) * 84;
          g.fillStyle = SEAT_COLORS[s]; g.beginPath(); g.arc(x, 82, 7, 0, Math.PI * 2); g.fill();
          g.textAlign = "center"; g.fillStyle = "#f6f4ff"; g.font = "800 18px ui-monospace, monospace"; g.fillText(`${w.wins[s]}`, x, 112);
          g.fillStyle = "rgba(246,244,255,.5)"; g.font = "700 10px ui-monospace, monospace"; g.fillText(s === mySeat ? L("SEN", "YOU") : t.human ? `P${s + 1}` : "BOT", x, 128);
        }
      }, w.phase === PHASE.Match && isHost ? L("yeni maç birazdan", "next match shortly") : "", a);
      return;
    }
    if (online && !isHost && !synced) {
      g.fillStyle = "rgba(7,6,15,.75)"; g.fillRect(0, TOP, CW, AW);
      g.fillStyle = "#f2efff"; g.font = "600 18px system-ui"; g.textAlign = "center"; g.fillText(L("Oda sahibine bağlanılıyor…", "Syncing with the host…"), CW / 2, TOP + AW / 2);
    }
  }

  let lastDraw = performance.now();
  function draw(now: number) {
    const dt = Math.min(0.05, (now - lastDraw) / 1000);
    lastDraw = now;
    refreshGround();
    treads(dt);
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, CW, CH);
    drawHud(now);
    g.save();
    g.beginPath(); g.rect(0, TOP, CW, AW); g.clip();
    g.translate(0, TOP);
    if (shake > 0) {
      shake = Math.max(0, shake - dt * 2.4);
      if (!reduced) g.translate((Math.random() - 0.5) * 8 * shake, (Math.random() - 0.5) * 8 * shake);
    }
    g.drawImage(ground.cv, 0, 0, AW, AW);
    drawWater(now);
    drawIce(now);
    g.drawImage(decal, 0, 0, AW, AW);
    drawBase(now);
    drawPower(now);
    for (const t of w.tanks) if (t.alive) drawTank(t, now);
    drawShells();
    g.globalAlpha = 0.97; g.drawImage(ground.bushCv, 0, 0, AW, AW); g.globalAlpha = 1;
    drawFx(dt, now);
    drawNight(now);
    drawOverlay(now);
    drawTags();
    // my tank gets a small marker so it's easy to find (also under a bush)
    const me = w.tanks.find((t) => t.seat === mySeat && t.alive && t.spawn <= 0);
    if (me && (w.tanks.filter((t) => t.seat >= 0).length > 1 || now - roundStart < 2500 || w.night)) {
      const x = me.x * C + C, y = me.y * C - 6;
      g.fillStyle = SEAT_COLORS[me.seat]; g.beginPath(); g.moveTo(x - 5, y - 6); g.lineTo(x + 5, y - 6); g.lineTo(x, y); g.fill();
    }
    g.restore();
    drawTitanBar(now);
    drawBanner(now);
    drawCards(now);
  }
  let roundStart = performance.now(), roundKey = "";

  // ---------- console panels ----------
  const lastIntent = new Map<number, string>();
  function panel() {
    const rows = w.tanks.filter((t) => t.alive || t.seat >= 0).sort((a, b) => (a.seat < 0 ? 9 : a.seat) - (b.seat < 0 ? 9 : b.seat) || a.id - b.id);
    unitsEl.innerHTML = rows.map((t) => {
      const col = tankCol(t);
      const what = !t.alive ? (t.seat >= 0 && t.lives > 0 && w.mode === "coop" ? L("yeniden geliyor", "rolling back in") : L("dışarıda", "out")) : t.seat >= 0 && t.human ? (t.seat === mySeat ? "—" : L("oyuncu", "player")) : intentText(t);
      const extra = t.seat >= 0 ? `${"★".repeat(t.power)}${w.mode === "coop" ? ` ▲${t.lives}` : ` ✕${t.kills}`}` : t.kind === "armour" || t.kind === "boss" ? `♦${t.hp}` : t.carrier ? "✦" : "";
      return `<div class="botrow tk-row ${t.alive ? "" : "dead"}"><i style="background:${col};box-shadow:0 0 8px ${col}"></i><b>${label(t)}</b><span>${what}</span><small>${extra}</small></div>`;
    }).join("") || `<p class="hint tk-p">${L("Sahada kimse yok.", "Nobody on the field.")}</p>`;
    const rec = record("tank");
    stageEl.innerHTML = w.mode === "coop"
      ? stats([[w.endless ? L("Dalga", "Wave") : L("Aşama", "Stage"), w.stage + 1], [L("Kalan düşman", "Enemies left"), enemiesLeft(w)], [L("Puan", "Score"), w.score.reduce((s, v) => s + v, 0)], [L("Rekor", "Best"), rec.best], [L("Yıldız", "Stars"), `${prog.s.reduce((a, b) => a + b, 0)} / ${STAGES.length * 3}`]])
      : stats([[L("Tur", "Round"), w.round], ...w.tanks.filter((t) => t.seat >= 0).map((t) => [label(t), `${w.wins[t.seat]} / ${WINS_TO_TAKE}`] as [string, string])]);
    // decisions: log notable changes of mind
    for (const t of w.tanks) {
      if (!t.alive || (t.seat >= 0 && t.human)) { lastIntent.delete(t.id); continue; }
      const prev = lastIntent.get(t.id);
      if (prev === t.intent) continue;
      lastIntent.set(t.id, t.intent);
      if (!prev || ["spawn", "idle", "frozen", "aim"].includes(t.intent)) continue;
      const col = tankCol(t);
      log(logEl, `<i style="background:${col}"></i><b>${label(t)}</b> ${intentText(t)}`, 14);
    }
  }

  // Browsers stop animation frames in background tabs; a host keeps the world running with a timer.
  let lastStep = performance.now(), panelT = 0;
  const bg = window.setInterval(() => {
    if (!document.hidden || !online || !party.isHost) return;
    const now = performance.now();
    let left = Math.min(1.5, (now - lastStep) / 1000);
    lastStep = now;
    while (left > 0) { const d = Math.min(0.05, left); update(d); left -= d; }
  }, 50);
  host.onExit(() => clearInterval(bg));
  host.loop((dt, now) => {
    lastStep = performance.now();
    update(dt);
    const rk = `${w.stage}|${w.round}|${w.phase === PHASE.Intro}`;
    if (rk !== roundKey) { roundKey = rk; roundStart = now; }
    onPhase();
    results();
    const noPause = online || demo || (mn.open && mn.screen !== "pause");
    if (swPause.hidden !== noPause) swPause.hidden = noPause;
    if (pauseBtn.hidden !== noPause) pauseBtn.hidden = noPause;
    draw(now);
    const meT = demo ? undefined : w.tanks.find((t) => t.seat === mySeat);
    tks.motor(!!meT?.alive && (w.phase === PHASE.Play || w.phase === PHASE.Intro), !!meT && meT.odo !== motorOdo, mn.open ? 0.35 : 1);
    motorOdo = meT?.odo ?? 0;
    if (now - panelT > 250) { panelT = now; panel(); }
  });
  let motorOdo = 0;
  // the first tap/key creates the audio context: render the tank sounds in idle time right after
  const warmT = () => setTimeout(() => tks.warm(), 60);
  tks.warm();
  window.addEventListener("pointerup", warmT, { once: true });
  window.addEventListener("keydown", warmT, { once: true });
  host.onExit(() => { window.removeEventListener("pointerup", warmT); window.removeEventListener("keydown", warmT); tks.stop(); });
  // development builds only: a handle for the UI tests (never in production)
  if (!import.meta.env.PROD) (window as unknown as { __tank?: unknown }).__tank = { world: () => w, god: () => { for (const t of w.tanks) if (t.seat >= 0) { t.shield = 1e9; t.lives = 9; } } };
  if (!party.active) home();
}
