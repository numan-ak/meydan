import { h, hiDpi, segmented } from "../../core/dom";
import { L } from "../../core/i18n";
import { partyPanel, type SeatInfo } from "../../core/party";
import type { Host } from "../../core/shell";
import { sfx } from "../../core/sfx";
import { best, bump, load, record, save } from "../../core/store";
import { isTouch } from "../../core/touch";
import { log, stats } from "../../core/viz";
import { floatStick } from "../bomber/kit/float";
import { sideways } from "../bomber/kit/sideways";
import { Brain, P, dangerMap, influenceMap, passCost, runAI } from "./ai";
import {
  Cell, DIRS, ENEMY_TEAM, KINDS, N, PHASE, POWERS, SEAT_COLORS, WINS_TO_TAKE, ROUND_TIME, addPlayer, create, enemiesLeft, nextStage, step,
  type Fx, type Level, type Mode, type Power, type Tank, type World,
} from "./engine";
import { BASE, STAGES } from "./maps";
import { applySnapshot, guestTick, predict, readInput, snapshot, type Input, type Snap } from "./net";
import "./tank.css";

type Course = "stages" | "endless";
type Allies = "solo" | "bot";
type Overlay = "off" | "danger" | "infl";
const C = 24, AW = N * C, TOP = 40, CW = AW, CH = AW + TOP;
/** What the host sends 15 times a second. */
interface Msg { s: Snap; h: number[]; lv: Level }

const POW_COL: Record<Power, string> = { star: "#ffd23f", shield: "#22e4ff", fort: "#b7c3e0", freeze: "#8fd8ff", life: "#7dff6a", blast: "#ff4d6d" };
const ENEMY_COL: Record<string, string> = { basic: "#a9a4c8", fast: "#d9c27a", gunner: "#d98a6a", armour: "#7f93c4" };

/** `pct` percent of a hex colour over a near-black (above 100 lightens toward white). */
function mix(hex: string, pct: number): string {
  const n = parseInt(hex.slice(1), 16), r = n >> 16, gg = (n >> 8) & 255, b = n & 255;
  const f = (v: number, d: number) => Math.round(pct <= 100 ? d + (v - d) * pct / 100 : v + (255 - v) * (pct - 100) / 100);
  return `rgb(${f(r, 5)},${f(gg, 4)},${f(b, 12)})`;
}

export function mount(host: Host): void {
  let mode: Mode = load<Mode>("tank.mode", "coop");
  let course: Course = load<Course>("tank.course", "stages");
  let allies: Allies = load<Allies>("tank.allies", "solo");
  let level: Level = load<Level>("tank.level", "normal");
  let overlay: Overlay = isTouch() ? "off" : "danger";
  let w: World = create({ mode, level, seats: ["human", "", "", ""] });
  let brain = new Brain();
  let human = [true, false, false, false];
  let mySeat = 0;
  let online = false, isHost = true, synced = true, paused = false;
  let held: number[] = [], touchDir = -1, fireHeld = false, firePend = 0;
  // online: guests' inputs (host) and my own presses (guest)
  let inputs: Input[] = [0, 1, 2, 3].map(() => ({ d: 0, f: 0, h: 0 }));
  let usedF = [0, 0, 0, 0], pendF = [0, 0, 0, 0];
  let myF = 0, sentKey = "", sentT = 0, stateT = 0, fullT = 0, gridT = -9, lastGv = -1, sentFx = 0, lastFx = 0;
  let overAt = 0, recorded = false;

  // ---------- layout ----------
  const canvas = h("canvas", { class: "arena tank", role: "img", "aria-label": L("Tank arenası", "Tank arena") });
  const g = hiDpi(canvas, CW, CH);
  const zone = h("div", { class: "tk-zone" });
  const fireBtn = h("button", { class: "ak round big tk-fire", type: "button", "aria-label": L("Ateş", "Fire") }, L("ATEŞ", "FIRE"));
  const pad = h("div", { class: "ak-pad tk-pad" }, h("div", { class: "ak-l" }, zone), h("div", { class: "ak-r" }, fireBtn));
  host.stage.append(h("div", { class: "arena-col tank-col sw-col" },
    h("div", { class: "arena-wrap" }, canvas),
    h("div", { class: "hint" }, h("span", { class: "kbd" }, "← ↑ → ↓"), " / ", h("span", { class: "kbd" }, "WASD"), L(" sür · ", " drive · "), h("span", { class: "kbd" }, "Space"), L(" ateş (basılı tut) · ", " fire (hold) · "), h("span", { class: "kbd" }, "P"), L(" duraklat", " pause")),
    pad));
  const stick = floatStick([zone, canvas], {
    dir: (d) => { touchDir = d; if (online && !isHost) guestSend(true); },
    tap: () => { if (ended() && performance.now() - overAt > 700) restart(); else if (paused) paused = false; },
  });
  stick.rest(zone, L("başparmağını koy, sürükle", "thumb down, drag"));
  document.body.append(stick.el);
  host.onExit(() => stick.el.remove());
  host.on("blur", () => { stick.cancel(); held = []; touchDir = -1; fireHeld = false; });
  const press = () => {
    if (ended()) { if (performance.now() - overAt > 700) restart(); return; }
    fireHeld = true; firePend = performance.now() + 250;
    if (online && !isHost) { myF++; guestSend(true); }
  };
  fireBtn.addEventListener("pointerdown", (e) => { e.preventDefault(); fireBtn.classList.add("on"); navigator.vibrate?.(10); press(); });
  for (const ev of ["pointerup", "pointercancel", "pointerleave"] as const) fireBtn.addEventListener(ev, () => { fireBtn.classList.remove("on"); fireHeld = false; if (online && !isHost) guestSend(true); });
  fireBtn.addEventListener("contextmenu", (e) => e.preventDefault());

  const modeSeg = segmented<Mode>([["coop", L("Birlikte", "Co-op")], ["versus", L("Karşı karşıya", "Versus")]], mode, (m) => { mode = m; save("tank.mode", m); sync(); if (!online) solo(); });
  const courseSeg = segmented<Course>([["stages", L("Aşamalar", "Stages")], ["endless", L("Sonsuz", "Endless")]], course, (c) => { course = c; save("tank.course", c); if (!online) solo(); });
  const allySeg = segmented<Allies>([["solo", L("Yalnız", "Alone")], ["bot", L("Bot yoldaşla", "With bot allies")]], allies, (a) => { allies = a; save("tank.allies", a); if (!online) solo(); });
  const newBtn = h("button", { class: "btn pri", "data-keep": true, onclick: () => restart() }, L("Yeni oyun", "New game"));
  host.controls.append(
    modeSeg, courseSeg, allySeg,
    segmented<Level>([["easy", L("Kolay", "Easy")], ["normal", L("Normal", "Normal")], ["hard", L("Zor", "Hard")]], level, (v) => { level = v; save("tank.level", v); if (!online) solo(); }),
    segmented<Overlay>([["off", L("Harita kapalı", "Map off")], ["danger", L("Tehlike", "Danger")], ["infl", L("Etki", "Influence")]], overlay, (v) => { overlay = v; }),
    newBtn,
  );
  function sync() { courseSeg.style.display = mode === "coop" ? "" : "none"; allySeg.style.display = mode === "coop" ? "" : "none"; }
  sync();
  const sw = sideways(host, { id: "tank", ratio: CW / CH, restart: () => restart(), restartLabel: () => L("Yeni oyun", "New game") });

  // ---------- online ----------
  const hooks = {
    start(seats: SeatInfo[], me: number, hostSide: boolean) {
      online = true; isHost = hostSide; mySeat = me;
      human = seats.map((s) => s.human && (s.on || s.seat === me));
      newBtn.style.display = isHost ? "" : "none";
      sw.restart.style.display = isHost ? "" : "none";
      inputs = inputs.map(() => ({ d: 0, f: 0, h: 0 })); usedF = [0, 0, 0, 0]; myF = 0; sentKey = "";
      if (isHost) newGame();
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
    exit() { online = false; isHost = true; newBtn.style.display = ""; sw.restart.style.display = ""; solo(); },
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

  // ---------- names ----------
  const kindName = (k: string) => k === "basic" ? L("Er", "Trooper") : k === "fast" ? L("Akıncı", "Raider") : k === "gunner" ? L("Topçu", "Gunner") : k === "armour" ? L("Zırhlı", "Armour") : L("Tank", "Tank");
  const label = (t: Tank): string => {
    if (t.seat < 0) return `${kindName(t.kind)} #${((t.id - 10) % 32) + 1}`;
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
      : L("Bomba: sahadaki tüm düşmanlar yok olur", "Blast: every enemy on the field is destroyed");
  }

  // ---------- game flow ----------
  function seatsFor(): ("human" | "bot" | "")[] {
    if (mode === "versus") return [0, 1, 2, 3].map((s) => (human[s] ? "human" : "bot"));
    return [0, 1, 2, 3].map((s) => (human[s] ? "human" : allies === "bot" && (online || s === 1) ? "bot" : ""));
  }
  function solo() {
    online = false; isHost = true; synced = true; mySeat = 0;
    human = [true, false, false, false];
    newGame();
  }
  function newGame() {
    w = create({ mode, level, seats: seatsFor(), stage: 0, endless: mode === "coop" && course === "endless" });
    brain = new Brain();
    held = []; firePend = 0; paused = false; recorded = false; lastGv = -1; sentFx = 0; lastFx = 0; fullT = 0;
    resetFx();
    status();
    if (online && isHost) send(true);
  }
  function restart() {
    if (online && !isHost) return;
    sw.sheet(false);
    newGame();
  }
  const ended = () => w.phase === PHASE.Over || w.phase === PHASE.Match;
  function status() {
    if (w.mode === "coop") {
      const name = w.endless ? L(`Dalga ${w.stage + 1}`, `Wave ${w.stage + 1}`) : L(`Aşama ${w.stage + 1}`, `Stage ${w.stage + 1}`);
      host.status(`${name} · ${L(`${enemiesLeft(w)} düşman`, `${enemiesLeft(w)} enemies`)}`);
    } else host.status(`${L("Tur", "Round")} ${w.round} · ${L("ilk 3 tur alan kazanır", "first to 3 rounds")}`);
  }
  let lastPhase = -1, lastLeft = -1;
  function onPhase() {
    const left = enemiesLeft(w);
    if (w.phase === lastPhase && left === lastLeft) return;
    const was = lastPhase;
    lastPhase = w.phase; lastLeft = left;
    if (w.phase === PHASE.Intro || w.phase === PHASE.Play) { status(); if (w.phase === PHASE.Intro && was !== PHASE.Intro) sfx.point(); return; }
    if (was === w.phase) return;
    overAt = performance.now();
    if (w.phase === PHASE.Clear) { host.status(L("Aşama temizlendi!", "Stage cleared!"), "good"); sfx.win(); }
    else if (w.phase === PHASE.Over) {
      const lostBase = w.base && !w.base.alive;
      const again = online ? (isHost ? L(" · Yeni oyun ile yeniden", " · New game to play again") : "") : isTouch() ? L(" · yeniden için dokun", " · tap to play again") : L(" · yeniden için Space", " · Space to play again");
      host.status((lostBase ? L("Üs düştü", "The base fell") : L("Tanklar bitti", "Out of tanks")) + again, "bad");
      sfx.lose();
      if (!online && !recorded) { recorded = true; best("tank", w.score[0]); }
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

  // ---------- input ----------
  const dirOf = () => (touchDir >= 0 ? touchDir : held.length ? held[held.length - 1] : -1);
  const KEYS: Record<string, number> = { ArrowUp: 0, KeyW: 0, ArrowRight: 1, KeyD: 1, ArrowDown: 2, KeyS: 2, ArrowLeft: 3, KeyA: 3 };
  host.on("keydown", (e) => {
    const el = e.target as HTMLElement | null;
    if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA")) return;
    if (e.code in KEYS) {
      e.preventDefault();
      const d = KEYS[e.code];
      if (!held.includes(d)) held.push(d);
      if (paused) paused = false;
      if (online && !isHost) guestSend(true);
    } else if (e.code === "Space" || e.code === "Enter") {
      e.preventDefault();
      if (!e.repeat) press();
    } else if (e.code === "KeyP" && !online) {
      paused = !paused;
      if (paused) host.status(L("Duraklatıldı", "Paused"), "warn"); else status();
    }
  });
  host.on("keyup", (e) => {
    if (e.code in KEYS) { held = held.filter((d) => d !== KEYS[e.code]); if (online && !isHost) guestSend(true); }
    if (e.code === "Space" || e.code === "Enter") { fireHeld = false; if (online && !isHost) guestSend(true); }
  });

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
    if (w.phase === PHASE.Clear && w.phaseT <= 0) nextStage(w);
    if (w.phase === PHASE.Round && w.phaseT <= 0) nextStage(w);
    if (online && w.phase === PHASE.Match && w.phaseT > 7) newGame();
    sounds();
  }
  function sounds() {
    const e = w.ev;
    if (e.shot.some((id) => byId(id)?.seat === mySeat)) sfx.flap();
    if (e.brick) sfx.reveal();
    if (e.steel) sfx.tick();
    if (e.hit) sfx.lock();
    if (e.boom) sfx.boom();
    if (e.drop) sfx.flag();
    if (e.pick) sfx.pickup();
    if (e.fort) sfx.drop();
    if (e.freeze) sfx.rotate();
    if (e.life) sfx.clear(2);
    if (e.died.some((id) => byId(id)?.seat === mySeat)) { navigator.vibrate?.([50, 30, 110]); shake = Math.max(shake, 1); }
    if (e.baseLost) shake = 1.4;
    if (e.boom >= 3) shake = Math.max(shake, 0.8);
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
      if (f.k === "boom" || f.k === "big") sfx.boom();
      else if (f.k === "base") { sfx.boom(); shake = 1.4; }
      else if (f.k === "brick") sfx.reveal();
      else if (f.k === "steel" || f.k === "spark") sfx.tick();
      else if (f.k === "hit") sfx.lock();
      else if (f.k === "pick") sfx.pickup();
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
    if (paused || (sw.sheetOpen && !online)) return;
    simulate(dt);
    for (const f of w.fx) if (f.id > lastFx) { lastFx = f.id; spawnFx(f); }
    if (online) {
      stateT -= dt; fullT -= dt;
      if (stateT <= 0) { stateT = 1 / 15; send(); }
    }
  }

  // ---------- drawing: cached layers ----------
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const layer = (wd: number, ht: number) => { const c = document.createElement("canvas"); c.width = Math.round(wd * dpr); c.height = Math.round(ht * dpr); const x = c.getContext("2d")!; x.setTransform(dpr, 0, 0, dpr, 0, 0); return [c, x] as const; };
  // Ground: floor, water (two ripple frames), ice, bricks and steel. A hit repaints only the cells it changed.
  const [groundA, gA] = layer(AW, AW), [groundB, gB] = layer(AW, AW);
  const [bushL, bushX] = layer(AW, AW);
  const [decal, dX] = layer(AW, AW);
  let shown = new Uint8Array(0), mapKey = "";

  function paintCell(x: CanvasRenderingContext2D, cx: number, cy: number, c: number, phase: number) {
    const px = cx * C, py = cy * C;
    x.clearRect(px, py, C, C);
    // floor: a soft two-tone checker by tile, faint seams
    const tile = ((cx >> 1) + (cy >> 1)) % 2;
    x.fillStyle = tile ? "#121022" : "#0f0d1d"; x.fillRect(px, py, C, C);
    if (cx % 2 === 0) { x.fillStyle = "rgba(255,255,255,.025)"; x.fillRect(px, py, 1, C); }
    if (cy % 2 === 0) { x.fillStyle = "rgba(255,255,255,.025)"; x.fillRect(px, py, C, 1); }
    if (c === Cell.Water) {
      x.fillStyle = "#0b2f45"; x.fillRect(px, py, C, C);
      x.strokeStyle = "rgba(120,220,255,.22)"; x.lineWidth = 1.3;
      for (let k = 0; k < 2; k++) {
        const yy = py + 7 + k * 11 + (phase ? 2 : 0), off = ((cx + k + phase) % 2) * 6;
        x.beginPath(); x.moveTo(px + 2 + off, yy); x.quadraticCurveTo(px + 6 + off, yy - 3, px + 10 + off, yy); x.stroke();
      }
      x.fillStyle = "rgba(0,0,0,.18)"; x.fillRect(px, py + C - 2, C, 2);
    } else if (c === Cell.Ice) {
      const ig = x.createLinearGradient(px, py, px + C, py + C);
      ig.addColorStop(0, "#3a5272"); ig.addColorStop(1, "#2b3f5e");
      x.fillStyle = ig; x.fillRect(px, py, C, C);
      x.strokeStyle = "rgba(230,245,255,.38)"; x.lineWidth = 1.2;
      x.beginPath(); x.moveTo(px + 3, py + 15); x.lineTo(px + 11, py + 7); x.moveTo(px + 10, py + 21); x.lineTo(px + 21, py + 10); x.stroke();
      x.fillStyle = "rgba(255,255,255,.08)"; x.fillRect(px, py, C, 1); x.fillRect(px, py, 1, C);
    } else if (c === Cell.Brick) {
      x.fillStyle = "#3a1810"; x.fillRect(px, py, C, C); // mortar
      const rows = 3, rh = C / rows;
      for (let r = 0; r < rows; r++) {
        const shift = ((cy * rows + r) % 2) * (C / 4);
        for (let k = -1; k < 2; k++) {
          const bx = px + k * (C / 2) + shift + 1, by = py + r * rh + 1, bw = C / 2 - 2, bh = rh - 2;
          const x0 = Math.max(px, bx), x1 = Math.min(px + C, bx + bw);
          if (x1 - x0 < 1) continue;
          x.fillStyle = (r + k + cx) % 3 === 0 ? "#a24a2e" : "#93412a"; x.fillRect(x0, by, x1 - x0, bh);
          x.fillStyle = "rgba(255,190,150,.22)"; x.fillRect(x0, by, x1 - x0, 1.2);
          x.fillStyle = "rgba(0,0,0,.22)"; x.fillRect(x0, by + bh - 1.2, x1 - x0, 1.2);
        }
      }
    } else if (c === Cell.Steel) {
      const gr = x.createLinearGradient(px, py, px + C, py + C);
      gr.addColorStop(0, "#8d96b4"); gr.addColorStop(1, "#4b5372");
      x.fillStyle = "#2a2f45"; x.fillRect(px, py, C, C);
      x.fillStyle = gr; x.fillRect(px + 1, py + 1, C - 2, C - 2);
      x.fillStyle = "rgba(255,255,255,.18)"; x.fillRect(px + 5, py + 5, C - 10, C - 10);
      x.fillStyle = "rgba(20,22,40,.35)"; x.fillRect(px + 6, py + 6, C - 12, C - 12);
      x.fillStyle = "rgba(255,255,255,.55)";
      for (const [a, b] of [[3, 3], [C - 5, 3], [3, C - 5], [C - 5, C - 5]]) x.fillRect(px + a, py + b, 2, 2);
    }
  }
  function paintBush(cx: number, cy: number) {
    const px = cx * C, py = cy * C;
    const seed = (cx * 7 + cy * 13) % 5;
    for (let k = 0; k < 5; k++) {
      const ox = ((k * 37 + seed * 11) % 18) + 3, oy = ((k * 53 + seed * 7) % 18) + 3, r = 6 + ((k + seed) % 3) * 1.6;
      bushX.fillStyle = k % 2 ? "#1d5a34" : "#24703f"; bushX.beginPath(); bushX.arc(px + ox, py + oy, r, 0, Math.PI * 2); bushX.fill();
    }
    bushX.fillStyle = "rgba(160,255,170,.16)";
    bushX.beginPath(); bushX.arc(px + 8 + seed, py + 8, 2.5, 0, Math.PI * 2); bushX.fill();
  }
  function rebuild() {
    gA.clearRect(0, 0, AW, AW); gB.clearRect(0, 0, AW, AW); bushX.clearRect(0, 0, AW, AW); dX.clearRect(0, 0, AW, AW);
    for (let cy = 0; cy < N; cy++) for (let cx = 0; cx < N; cx++) {
      const c = w.grid[cy * N + cx];
      paintCell(gA, cx, cy, c, 0); paintCell(gB, cx, cy, c, 1);
      if (c === Cell.Bush) paintBush(cx, cy);
    }
    // a soft vignette in the corners
    for (const x of [gA, gB]) {
      const v = x.createRadialGradient(AW / 2, AW / 2, AW * 0.3, AW / 2, AW / 2, AW * 0.75);
      v.addColorStop(0, "rgba(0,0,0,0)"); v.addColorStop(1, "rgba(0,0,0,.25)");
      x.fillStyle = v; x.fillRect(0, 0, AW, AW);
    }
    shown = w.grid.slice();
  }
  function refreshGround() {
    const key = `${w.mode}|${w.stage}|${w.round}|${w.endless}`;
    if (key !== mapKey || shown.length !== w.grid.length) { mapKey = key; rebuild(); return; }
    for (let i = 0; i < w.grid.length; i++) {
      if (shown[i] === w.grid[i]) continue;
      const c = w.grid[i], cx = i % N, cy = (i / N) | 0;
      if (shown[i] === Cell.Brick && c === Cell.Empty) chips(cx * C + C / 2, cy * C + C / 2, "#a24a2e", 4);
      paintCell(gA, cx, cy, c, 0); paintCell(gB, cx, cy, c, 1);
      shown[i] = c;
    }
  }

  // tank bodies, cached per kind and colour (drawn facing up, 2 × 2 cells)
  const bodyCache = new Map<string, HTMLCanvasElement>();
  function body(kind: string, col: string, hp: number): HTMLCanvasElement {
    const key = `${kind}|${col}|${hp}`;
    let c = bodyCache.get(key);
    if (c) return c;
    const S = C * 2;
    const [cv, x] = layer(S, S);
    const shade = (a: number) => mix(col, a);
    const slim = kind === "fast";
    const hx = slim ? 13 : 11, hw = S - hx * 2;
    // hull
    const gr = x.createLinearGradient(0, 8, 0, S - 6);
    gr.addColorStop(0, shade(100)); gr.addColorStop(1, shade(55));
    x.fillStyle = gr; x.beginPath(); x.roundRect(hx, slim ? 8 : 10, hw, S - (slim ? 14 : 18), 6); x.fill();
    x.strokeStyle = "rgba(255,255,255,.22)"; x.lineWidth = 1; x.beginPath(); x.roundRect(hx + 0.5, (slim ? 8 : 10) + 0.5, hw - 1, S - (slim ? 15 : 19), 6); x.stroke();
    if (kind === "player") { x.fillStyle = "rgba(255,255,255,.35)"; x.beginPath(); x.moveTo(S / 2 - 7, 36); x.lineTo(S / 2, 31); x.lineTo(S / 2 + 7, 36); x.lineTo(S / 2 + 7, 39); x.lineTo(S / 2, 34); x.lineTo(S / 2 - 7, 39); x.fill(); }
    if (kind === "armour") {
      x.fillStyle = shade(40);
      for (let k = 0; k < Math.max(0, hp - 1); k++) x.fillRect(hx + 3, 14 + k * 6, hw - 6, 3);
    }
    if (kind === "fast") { x.fillStyle = "rgba(255,230,140,.55)"; x.fillRect(S / 2 - 1.5, 10, 3, S - 20); }
    // turret and barrel
    const long = kind === "gunner";
    x.fillStyle = shade(80);
    if (long) { x.fillRect(S / 2 - 4.5, 0, 3, 24); x.fillRect(S / 2 + 1.5, 0, 3, 24); }
    else x.fillRect(S / 2 - 2.5, slim ? 2 : 3, 5, 22);
    x.fillStyle = "rgba(255,255,255,.35)"; x.fillRect(S / 2 - (long ? 4.5 : 2.5), long ? 0 : slim ? 2 : 3, long ? 9 : 5, 2);
    const tg = x.createRadialGradient(S / 2 - 3, S / 2 - 1, 1, S / 2, S / 2 + 2, 11);
    tg.addColorStop(0, shade(105)); tg.addColorStop(1, shade(60));
    x.fillStyle = tg; x.beginPath(); x.arc(S / 2, S / 2 + 2, kind === "armour" ? 10.5 : 9, 0, Math.PI * 2); x.fill();
    x.strokeStyle = "rgba(0,0,0,.35)"; x.lineWidth = 1.2; x.stroke();
    // enemies get a small red eye; players a bright one
    x.fillStyle = kind === "player" ? "#f6f4ff" : "#ff4d6d"; x.beginPath(); x.arc(S / 2, S / 2 + 2, 2.2, 0, Math.PI * 2); x.fill();
    bodyCache.set(key, cv);
    return cv;
  }
  const glowCache = new Map<string, HTMLCanvasElement>();
  const glow = (col: string) => {
    let c = glowCache.get(col);
    if (!c) { const [cv, x] = layer(64, 64); const gr = x.createRadialGradient(32, 32, 0, 32, 32, 32); gr.addColorStop(0, col); gr.addColorStop(1, "rgba(0,0,0,0)"); x.fillStyle = gr; x.fillRect(0, 0, 64, 64); c = cv; glowCache.set(col, c); }
    return c;
  };
  const tankCol = (t: Tank) => (t.seat >= 0 ? SEAT_COLORS[t.seat] : ENEMY_COL[t.kind] ?? "#aaa");

  // ---------- effects ----------
  interface Bit { x: number; y: number; vx: number; vy: number; life: number; max: number; col: string; s: number; smoke?: boolean }
  interface Ring { x: number; y: number; t0: number; r: number; col: string; dur: number }
  interface Pop { x: number; y: number; t0: number; text: string; col: string }
  let bits: Bit[] = [], rings: Ring[] = [], pops: Pop[] = [], flashes: { x: number; y: number; dir: number; t0: number }[] = [];
  let shake = 0, lastTread = new Map<number, number>(), fadeT = 0;
  function resetFx() { bits = []; rings = []; pops = []; flashes = []; shake = 0; lastTread = new Map(); }
  function chips(x: number, y: number, col: string, n: number) {
    for (let i = 0; i < n; i++) { const a = Math.random() * Math.PI * 2, v = 30 + Math.random() * 90; bits.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 0, max: 0.3 + Math.random() * 0.3, col, s: 2 + Math.random() * 2.5 }); }
  }
  function spawnFx(f: Fx) {
    const x = f.x * C, y = f.y * C, now = performance.now();
    if (f.k === "fire") { flashes.push({ x, y, dir: f.c, t0: now }); return; }
    if (f.k === "boom" || f.k === "big" || f.k === "base") {
      const big = f.k !== "boom";
      rings.push({ x, y, t0: now, r: big ? 60 : 40, col: f.k === "base" ? "#ffd23f" : "#ffb35c", dur: big ? 650 : 480 });
      const col = f.k === "boom" ? "#ff8a3d" : f.c >= 0 && f.c < 4 ? SEAT_COLORS[f.c] : "#ffd23f";
      for (let i = 0; i < (big ? 26 : 16); i++) { const a = Math.random() * Math.PI * 2, v = 60 + Math.random() * (big ? 220 : 160); bits.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 0, max: 0.35 + Math.random() * 0.4, col: i % 3 ? "#ffd27a" : col, s: 2 + Math.random() * 3 }); }
      for (let i = 0; i < (big ? 9 : 6); i++) { const a = Math.random() * Math.PI * 2, v = 10 + Math.random() * 30; bits.push({ x: x + Math.cos(a) * 6, y: y + Math.sin(a) * 6, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 12, life: 0, max: 0.7 + Math.random() * 0.5, col: "rgba(70,64,90,.55)", s: 8 + Math.random() * 8, smoke: true }); }
      // a scorch mark stays on the ground for a while
      const gr = dX.createRadialGradient(x, y, 2, x, y, big ? 30 : 22);
      gr.addColorStop(0, "rgba(0,0,0,.5)"); gr.addColorStop(1, "rgba(0,0,0,0)");
      dX.fillStyle = gr; dX.beginPath(); dX.arc(x, y, big ? 30 : 22, 0, Math.PI * 2); dX.fill();
      if (f.k === "base") shake = 1.4;
      else if (f.k === "big") shake = Math.max(shake, 0.6);
      return;
    }
    if (f.k === "brick") { chips(x, y, "#b4573a", 6); chips(x, y, "rgba(200,150,120,.6)", 3); return; }
    if (f.k === "steel" || f.k === "spark") { for (let i = 0; i < 6; i++) { const a = Math.random() * Math.PI * 2, v = 50 + Math.random() * 120; bits.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 0, max: 0.15 + Math.random() * 0.15, col: "#fff3c4", s: 1.8 }); } return; }
    if (f.k === "hit") { rings.push({ x, y, t0: now, r: 16, col: "#f6f4ff", dur: 260 }); chips(x, y, "#c9d2ee", 5); return; }
    if (f.k === "pick") {
      const k = POWERS[f.c] ?? "star";
      rings.push({ x, y, t0: now, r: 34, col: POW_COL[k], dur: 500 });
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
      // arriving: a turning four-point star
      const k = (now / 90) % 4, r = 10 + Math.abs(2 - k) * 6;
      g.save(); g.translate(cx, cy); g.rotate(now / 300);
      g.fillStyle = t.seat >= 0 ? col : "#f2efff"; g.globalAlpha = 0.85;
      g.beginPath();
      for (let i = 0; i < 8; i++) { const a = (i / 8) * Math.PI * 2, rr = i % 2 ? r * 0.3 : r; g.lineTo(Math.cos(a) * rr, Math.sin(a) * rr); }
      g.fill(); g.restore(); g.globalAlpha = 1;
      return;
    }
    if (t.seat >= 0) g.drawImage(glow(col + "40"), cx - 34, cy - 34, 68, 68);
    if (t.carrier) { const p = 0.5 + 0.5 * Math.sin(now / 110); g.globalAlpha = 0.4 + p * 0.5; g.drawImage(glow("#ff3f6a"), cx - 36, cy - 36, 72, 72); g.globalAlpha = 1; }
    g.fillStyle = "rgba(0,0,0,.35)"; g.beginPath(); g.roundRect(px + 3, py + 5, S - 4, S - 4, 6); g.fill();
    g.save(); g.translate(cx, cy); g.rotate((t.dir * Math.PI) / 2);
    // treads with moving links
    const slim = t.kind === "fast";
    const tw = slim ? 9 : 10, tx0 = slim ? -C + 4 : -C + 2;
    for (const side of [tx0, C - tw - (slim ? 4 : 2)]) {
      g.fillStyle = "#14121f"; g.beginPath(); g.roundRect(side, -C + 3, tw, S - 6, 4); g.fill();
      g.fillStyle = "rgba(190,185,220,.28)";
      const off = ((t.odo * C) % 6 + 6) % 6;
      for (let yy = -C + 4 + off; yy < C - 4; yy += 6) g.fillRect(side + 1.5, yy, tw - 3, 1.6);
    }
    const hpKey = t.kind === "armour" ? t.hp : 1;
    const bodyCol = t.kind === "armour" && t.hp <= 2 ? (t.hp === 1 ? "#c77a8a" : "#9f88b8") : col;
    g.drawImage(body(t.kind, bodyCol, hpKey), -C, -C, S, S);
    g.restore();
    if (t.frozen > 0 || (w.freeze > 0 && (w.mode === "coop" ? t.team === ENEMY_TEAM : t.team !== w.freezeTeam))) {
      g.fillStyle = "rgba(150,220,255,.28)"; g.beginPath(); g.roundRect(px + 2, py + 2, S - 4, S - 4, 6); g.fill();
    }
    if (t.shield > 0) {
      g.save(); g.translate(cx, cy); g.rotate(now / 400);
      g.strokeStyle = "rgba(160,240,255,.75)"; g.lineWidth = 1.6; g.setLineDash([6, 5]);
      g.beginPath(); g.arc(0, 0, C + 3, 0, Math.PI * 2); g.stroke(); g.setLineDash([]); g.restore();
    }
  }
  function drawBase(now: number) {
    if (!w.base) return;
    const x = BASE.x * C, y = BASE.y * C, S = C * 2, cx = x + C, cy = y + C;
    if (w.base.alive) {
      g.drawImage(glow("rgba(255,210,63,.35)"), cx - 40, cy - 40, 80, 80);
      // a crest: shield outline, a three-tower keep and a glowing core
      g.fillStyle = "#1b1630"; g.beginPath(); g.moveTo(x + 6, y + 6); g.lineTo(x + S - 6, y + 6); g.lineTo(x + S - 6, y + 26); g.quadraticCurveTo(x + S - 8, y + S - 6, cx, y + S - 3); g.quadraticCurveTo(x + 8, y + S - 6, x + 6, y + 26); g.closePath(); g.fill();
      g.strokeStyle = "#ffd23f"; g.lineWidth = 2; g.stroke();
      g.fillStyle = "#ffd23f";
      g.fillRect(cx - 11, y + 16, 22, 12);
      for (const k of [-11, -2.5, 6]) g.fillRect(cx + k, y + 11, 5, 6);
      g.fillStyle = "#1b1630"; g.fillRect(cx - 3, y + 21, 6, 7);
      const p = 0.6 + 0.4 * Math.sin(now / 420);
      g.fillStyle = `rgba(255,240,180,${p})`; g.beginPath(); g.arc(cx, y + 34, 3, 0, Math.PI * 2); g.fill();
    } else {
      g.fillStyle = "#211a22"; g.beginPath(); g.roundRect(x + 4, y + 18, S - 8, S - 20, 6); g.fill();
      g.fillStyle = "#3a2a2a";
      for (const [a, b, r] of [[12, 30, 7], [26, 34, 9], [36, 28, 6], [20, 22, 5]]) { g.beginPath(); g.arc(x + a, y + b, r, 0, Math.PI * 2); g.fill(); }
      const p = 0.5 + 0.5 * Math.sin(now / 180);
      g.drawImage(glow(`rgba(255,120,60,${0.35 + p * 0.25})`), cx - 22, cy - 10, 44, 36);
    }
    if (w.fort > 0 && (w.fort > 3 || Math.floor(now / 200) % 2 === 0)) {
      g.strokeStyle = "rgba(183,195,224,.55)"; g.lineWidth = 1.5;
      g.beginPath(); g.roundRect(11 * C - 2, 23 * C - 2, 4 * C + 4, 3 * C + 4, 4); g.stroke();
    }
  }
  function drawPower(now: number) {
    for (const p of w.powers) {
      if (p.t < 3 && Math.floor(now / 140) % 2) continue;
      const x = p.x * C + C, y = p.y * C + C, col = POW_COL[p.kind], bob = Math.sin(now / 240) * 2;
      g.drawImage(glow(col + "88"), x - 30, y - 30 + bob, 60, 60);
      g.fillStyle = "#0b0918"; g.beginPath(); g.roundRect(x - 15, y - 15 + bob, 30, 30, 8); g.fill();
      g.strokeStyle = col; g.lineWidth = 2; g.stroke();
      g.fillStyle = col; g.font = "900 18px system-ui, sans-serif"; g.textAlign = "center"; g.textBaseline = "middle";
      g.fillText(powSym(p.kind), x, y + 1 + bob); g.textBaseline = "alphabetic";
    }
  }
  function drawShells() {
    for (const b of w.bullets) {
      const x = b.x * C, y = b.y * C;
      const col = b.team === ENEMY_TEAM ? "#ff8a5c" : w.mode === "versus" ? SEAT_COLORS[b.team] ?? "#fff" : "#bff6ff";
      const [dx, dy] = DIRS[b.dir];
      g.drawImage(glow(col + "99"), x - 10, y - 10, 20, 20);
      g.strokeStyle = col; g.globalAlpha = 0.45; g.lineWidth = 2.5; g.lineCap = "round";
      g.beginPath(); g.moveTo(x, y); g.lineTo(x - dx * 12, y - dy * 12); g.stroke(); g.globalAlpha = 1;
      g.fillStyle = "#fffbe8"; g.beginPath(); g.arc(x, y, 2.6, 0, Math.PI * 2); g.fill();
    }
  }
  function drawOverlay(now: number) {
    if (overlay === "off") return;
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
    if (overlay === "off") return;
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
    for (const f of flashes) {
      const k = (now - f.t0) / 90;
      if (k > 1) continue;
      g.globalAlpha = 1 - k; g.drawImage(glow("rgba(255,236,170,1)"), f.x - 14, f.y - 14, 28, 28); g.globalAlpha = 1;
    }
    flashes = flashes.filter((f) => now - f.t0 < 90);
    for (const r of rings) {
      const k = (now - r.t0) / r.dur;
      if (k > 1) continue;
      g.globalAlpha = (1 - k) * 0.9;
      if (k < 0.35) g.drawImage(glow("rgba(255,240,200,1)"), r.x - r.r * (1 - k), r.y - r.r * (1 - k), r.r * 2 * (1 - k), r.r * 2 * (1 - k));
      g.strokeStyle = r.col; g.lineWidth = 2.5 * (1 - k) + 0.5; g.beginPath(); g.arc(r.x, r.y, 6 + r.r * k, 0, Math.PI * 2); g.stroke();
      g.globalAlpha = 1;
    }
    rings = rings.filter((r) => now - r.t0 < r.dur);
    for (const p of bits) { p.life += dt; p.x += p.vx * dt; p.y += p.vy * dt; p.vx *= p.smoke ? 0.97 : 0.92; p.vy *= p.smoke ? 0.97 : 0.92; }
    bits = bits.filter((p) => p.life < p.max);
    if (bits.length > 400) bits.splice(0, bits.length - 400);
    for (const p of bits) {
      const k = p.life / p.max;
      g.globalAlpha = 1 - k; g.fillStyle = p.col;
      if (p.smoke) { g.beginPath(); g.arc(p.x, p.y, p.s * (0.6 + k), 0, Math.PI * 2); g.fill(); }
      else g.fillRect(p.x - p.s / 2, p.y - p.s / 2, p.s, p.s);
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
      dX.fillStyle = "rgba(0,0,0,.22)";
      const cx = t.x * C + C, cy = t.y * C + C;
      if (vert) { dX.fillRect(cx - C + 3, cy - 1, 8, 3); dX.fillRect(cx + C - 11, cy - 1, 8, 3); }
      else { dX.fillRect(cx - 1, cy - C + 3, 3, 8); dX.fillRect(cx - 1, cy + C - 11, 3, 8); }
    }
    fadeT += dt;
    if (fadeT > 0.4) {
      fadeT = 0;
      dX.save(); dX.globalCompositeOperation = "destination-out"; dX.fillStyle = "rgba(0,0,0,.05)"; dX.fillRect(0, 0, AW, AW); dX.restore();
    }
  }

  function drawHud(now: number) {
    g.fillStyle = "#0a0816"; g.fillRect(0, 0, CW, TOP);
    g.fillStyle = "rgba(255,255,255,.06)"; g.fillRect(0, TOP - 1, CW, 1);
    const shrink = Math.min(1, (canvas.clientWidth || CW) / CW);
    const fs = Math.round(Math.min(18, 12.5 / Math.max(shrink, 0.6)));
    g.font = `800 ${fs}px ui-monospace, monospace`; g.textBaseline = "middle"; g.textAlign = "left";
    const me = w.tanks.find((t) => t.seat === mySeat);
    if (w.mode === "coop") {
      g.fillStyle = "#f2efff";
      g.fillText(w.endless ? L(`DALGA ${w.stage + 1}`, `WAVE ${w.stage + 1}`) : L(`AŞAMA ${w.stage + 1}`, `STAGE ${w.stage + 1}`), 12, TOP / 2);
      // the enemies still to come, as small pips
      const left = enemiesLeft(w), x0 = CW / 2 - 10 * 9 + 20;
      for (let i = 0; i < 20; i++) {
        const x = x0 + (i % 10) * 9, y = 9 + Math.floor(i / 10) * 13;
        g.fillStyle = i < left ? "#ff8a5c" : "rgba(255,255,255,.08)";
        g.fillRect(x, y, 6, 9);
      }
      if (w.freeze > 0) { g.fillStyle = POW_COL.freeze; g.fillText(`❄ ${Math.ceil(w.freeze)}`, x0 + 100, TOP / 2); }
      // my spare tanks and gun level
      if (me) {
        g.textAlign = "right";
        const stars = "★".repeat(me.power) + "☆".repeat(3 - me.power);
        g.fillStyle = POW_COL.star; g.fillText(stars, CW - 12, TOP / 2);
        const sw0 = g.measureText(stars).width;
        g.fillStyle = SEAT_COLORS[me.seat]; g.fillText(`▲${me.lives}`, CW - 24 - sw0, TOP / 2);
        g.fillStyle = "rgba(242,239,255,.7)"; g.fillText(String(w.score[me.seat]), CW - 36 - sw0 - g.measureText(`▲${me.lives}`).width, TOP / 2);
      }
    } else {
      g.fillStyle = "#f2efff"; g.fillText(L(`TUR ${w.round}`, `ROUND ${w.round}`), 12, TOP / 2);
      const left = Math.max(0, ROUND_TIME - w.time);
      g.textAlign = "center"; g.fillStyle = left < 15 ? "#ff8a3d" : "rgba(242,239,255,.75)";
      g.fillText(`${Math.floor(left / 60)}:${String(Math.floor(left % 60)).padStart(2, "0")}`, CW / 2, TOP / 2);
      g.textAlign = "right";
      let x = CW - 12;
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
    const again = online ? (isHost ? L("yeni oyun için Yeni oyun", "New game to play again") : "") : isTouch() ? L("yeniden oynamak için dokun", "tap to play again") : L("yeniden oynamak için Space", "Space to play again");
    if (w.phase === PHASE.Intro && synced) {
      const k = 1 - w.phaseT / 1.8, a = k < 0.15 ? k / 0.15 : k > 0.75 ? (1 - k) / 0.25 : 1;
      g.globalAlpha = Math.max(0, a);
      g.fillStyle = "rgba(8,6,20,.72)"; g.fillRect(0, TOP + AW / 2 - 48, CW, 88);
      g.textAlign = "center"; g.fillStyle = "#f6f4ff"; g.font = "900 40px system-ui, sans-serif";
      const title = w.mode === "versus" ? L(`TUR ${w.round}`, `ROUND ${w.round}`) : w.endless ? L(`DALGA ${w.stage + 1}`, `WAVE ${w.stage + 1}`) : L(`AŞAMA ${w.stage + 1}`, `STAGE ${w.stage + 1}`);
      g.fillText(title, CW / 2, TOP + AW / 2 + 2);
      g.fillStyle = "rgba(246,244,255,.6)"; g.font = "700 13px ui-monospace, monospace";
      const sub = w.mode === "versus" ? L("SON AYAKTA KALAN TURU ALIR", "LAST TANK STANDING TAKES THE ROUND")
        : (!w.endless && w.stage < STAGES.length ? L(STAGES[w.stage].tr, STAGES[w.stage].en).toLocaleUpperCase(L("tr", "en")) + " · " : "") + L("ÜSSÜ KORU", "DEFEND THE BASE");
      g.fillText(sub, CW / 2, TOP + AW / 2 + 26);
      g.globalAlpha = 1;
      return;
    }
    if (w.phase === PHASE.Clear) {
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
            g.fillStyle = ENEMY_COL[k]; g.fillRect(x, y - 10, 9, 11);
            g.fillStyle = "rgba(242,239,255,.75)"; g.fillText(`×${w.tally[t.seat][j]}`, x + 13, y);
          });
          g.textAlign = "right"; g.fillStyle = "#ffd23f"; g.fillText(String(w.score[t.seat]), CW / 2 + 180, y);
        });
      }, "", a, 110 + seats.length * 24);
      return;
    }
    if (w.phase === PHASE.Over) {
      const a = Math.min(1, (now - overAt) / 400);
      const lost = w.base && !w.base.alive;
      const total = w.score.reduce((s, v) => s + v, 0);
      card(lost ? L("ÜS DÜŞTÜ", "THE BASE FELL") : L("TANKLAR BİTTİ", "OUT OF TANKS"), "#ff4d6d", () => {
        g.textAlign = "center"; g.fillStyle = "#f2efff"; g.font = "800 22px ui-monospace, monospace";
        g.fillText(String(online ? total : w.score[mySeat] ?? 0), CW / 2, 92);
        g.fillStyle = "rgba(242,239,255,.6)"; g.font = "600 12px system-ui, sans-serif";
        const reached = w.endless ? L(`${w.stage + 1}. dalga`, `wave ${w.stage + 1}`) : L(`${w.stage + 1}. aşama`, `stage ${w.stage + 1}`);
        g.fillText(online ? L(`takım puanı · ${reached}`, `team score · ${reached}`) : L(`puan · ${reached} · rekor ${record("tank").best}`, `score · ${reached} · best ${record("tank").best}`), CW / 2, 114);
      }, again, a);
      return;
    }
    if (w.phase === PHASE.Round || w.phase === PHASE.Match) {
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
      }, w.phase === PHASE.Match ? (online ? (isHost ? L("yeni maç birazdan", "next match shortly") : "") : again) : "", a);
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
    if (shake > 0) { shake = Math.max(0, shake - dt * 2.2); g.translate((Math.random() - 0.5) * 8 * shake, (Math.random() - 0.5) * 8 * shake); }
    g.drawImage(Math.floor(now / 600) % 2 ? groundB : groundA, 0, 0, AW, AW);
    g.drawImage(decal, 0, 0, AW, AW);
    drawBase(now);
    drawPower(now);
    for (const t of w.tanks) if (t.alive) drawTank(t, now);
    drawShells();
    g.globalAlpha = 0.96; g.drawImage(bushL, 0, 0, AW, AW); g.globalAlpha = 1;
    drawOverlay(now);
    drawFx(dt, now);
    drawTags();
    // my tank gets a small marker so it's easy to find (also under a bush)
    const me = w.tanks.find((t) => t.seat === mySeat && t.alive && t.spawn <= 0);
    if (me && (w.tanks.filter((t) => t.seat >= 0).length > 1 || now - roundStart < 2500)) {
      const x = me.x * C + C, y = me.y * C - 6;
      g.fillStyle = SEAT_COLORS[me.seat]; g.beginPath(); g.moveTo(x - 5, y - 6); g.lineTo(x + 5, y - 6); g.lineTo(x, y); g.fill();
    }
    g.restore();
    drawCards(now);
    if (paused) {
      g.fillStyle = "rgba(6,4,16,.55)"; g.fillRect(0, TOP, CW, AW);
      g.fillStyle = "#f2efff"; g.textAlign = "center"; g.font = "900 32px system-ui, sans-serif"; g.fillText(L("DURAKLATILDI", "PAUSED"), CW / 2, TOP + AW / 2);
    }
  }
  let roundStart = performance.now(), roundKey = "";

  // ---------- console panels ----------
  const lastIntent = new Map<number, string>();
  function panel() {
    const rows = w.tanks.filter((t) => t.alive || t.seat >= 0).sort((a, b) => (a.seat < 0 ? 9 : a.seat) - (b.seat < 0 ? 9 : b.seat) || a.id - b.id);
    unitsEl.innerHTML = rows.map((t) => {
      const col = tankCol(t);
      const what = !t.alive ? (t.seat >= 0 && t.lives > 0 && w.mode === "coop" ? L("yeniden geliyor", "rolling back in") : L("dışarıda", "out")) : t.seat >= 0 && t.human ? (t.seat === mySeat ? "—" : L("oyuncu", "player")) : intentText(t);
      const extra = t.seat >= 0 ? `${"★".repeat(t.power)}${w.mode === "coop" ? ` ▲${t.lives}` : ` ✕${t.kills}`}` : t.kind === "armour" ? `♦${t.hp}` : t.carrier ? "✦" : "";
      return `<div class="botrow tk-row ${t.alive ? "" : "dead"}"><i style="background:${col};box-shadow:0 0 8px ${col}"></i><b>${label(t)}</b><span>${what}</span><small>${extra}</small></div>`;
    }).join("") || `<p class="hint tk-p">${L("Sahada kimse yok.", "Nobody on the field.")}</p>`;
    const rec = record("tank");
    stageEl.innerHTML = w.mode === "coop"
      ? stats([[w.endless ? L("Dalga", "Wave") : L("Aşama", "Stage"), w.stage + 1], [L("Kalan düşman", "Enemies left"), enemiesLeft(w)], [L("Puan", "Score"), w.score.reduce((s, v) => s + v, 0)], [L("Rekor", "Best"), rec.best]])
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
    draw(now);
    if (now - panelT > 250) { panelT = now; panel(); }
  });
  if (!party.active) solo();
}
