import { h, hiDpi, segmented } from "../../core/dom";
import { L } from "../../core/i18n";
import { partyPanel, type SeatInfo } from "../../core/party";
import type { Host } from "../../core/shell";
import { sfx } from "../../core/sfx";
import { bms } from "./sound";
import { bump, load, save } from "../../core/store";
import { stats } from "../../core/viz";
import { DIRS, FUSE, GH, GW, SHRINK_AT, SLIDE, T, create, placeBomb, runBots, step, tryMove, type Level, type World } from "./game";
import { isTouch } from "../../core/touch";
import { stickControls } from "./controls";
import { applySnapshot, guestTick, readInput, snapshot, type Input, type Snap } from "./net";
import { awayGuard } from "./kit/away";
import "./bomber.css";

type Mode = "play" | "watch";
const C = 44;
/** Round result: NONE while playing, a seat number for the winner, DRAW, or BOTS (every human is out). */
const NONE = -9, DRAW = -1, BOTS = -2;
/** What the host sends 15 times a second. */
interface Msg { s: Snap; r: number; w: number[]; o: number; h: number[]; lv: Level }

const POW_COL = { bomb: "#ff3fd8", range: "#ff8a3d", speed: "#22e4ff", kick: "#7dff6a" } as const;
const POW_SYM = { bomb: "B", range: "+", speed: "»", kick: "K" } as const;

export function mount(host: Host): void {
  let mode: Mode = "play";
  let level: Level = load<Level>("bomber.level", "normal");
  let showAI = true;
  let w: World = create(1, Math.random, level);
  const countBoxes = () => countBoxesIn(w);
  // Who plays each seat right now (a human on this device or online), and which seat is mine (-1: watching).
  let human = [true, false, false, false];
  let mySeat = 0;
  let online = false, isHost = true, synced = true;
  let held: number[] = [], tap = -1, tapT = 0, touchDir = -1;
  let over = NONE, overAt = 0;
  let round = 1;
  let wins = [0, 0, 0, 0];
  let deaths: { x: number; y: number; t: number; color: string }[] = [];
  // Online: inputs from guests (host), and my own input (guest).
  let inputs: Input[] = [0, 1, 2, 3].map(() => ({ d: 0, b: 0 }));
  let usedB = [0, 0, 0, 0];
  let myB = 0, sentKey = "", sentT = 0, stateT = 0, fullT = 0, gridT = -9, lastGv = 0;
  // Smoothed positions for drawing (guests only see the world 15 times a second).
  let rx = [0, 0, 0, 0], ry = [0, 0, 0, 0];

  const canvas = h("canvas", { class: "arena bomber", role: "img", "aria-label": L("Bomba arenası", "Blast arena") });
  const g = hiDpi(canvas, GW * C, GH * C);
  host.stage.append(h("div", { class: "arena-col bomber-col" }, h("div", { class: "arena-wrap" }, canvas), h("div", { class: "hint" }, h("span", { class: "kbd" }, "← ↑ → ↓"), " / ", h("span", { class: "kbd" }, "WASD"), L(" hareket · ", " move · "), h("span", { class: "kbd" }, "Space"), L(" bomba bırak", " drop a bomb")),
    stickControls(canvas, {
      dir: (d) => { touchDir = d; if (d >= 0) { tap = d; tapT = performance.now(); } if (online && !isHost) guestSend(true); },
      bomb: () => bombPress(),
      onExit: (f) => host.onExit(f),
    })));
  // Phones held sideways get a full-height arena with the stick and the bomb button beside it (bomber.css).
  document.documentElement.classList.add("bm-on");
  host.onExit(() => document.documentElement.classList.remove("bm-on"));
  // Sideways, the settings open as a sheet over the arena (a single-player game pauses meanwhile), and a
  // New round button sits in the right-hand column, so nothing needs scrolling.
  const root = document.documentElement;
  const sheet = (on: boolean) => root.classList.toggle("bm-sheet", on);
  host.onExit(() => sheet(false));
  host.stage.append(
    h("div", { class: "bm-side" },
      h("button", { class: "bm-menu", type: "button", onclick: () => sheet(!root.classList.contains("bm-sheet")) }, L("Ayarlar", "Settings")),
      h("button", { class: "bm-menu bm-new", type: "button", onclick: () => { if (!online || isHost) newRound(); } }, L("Yeni tur", "New round"))),
    h("div", { class: "bm-shade", onclick: () => sheet(false) }));
  const newBtn = h("button", { class: "btn pri", "data-keep": true, onclick: () => { if (!online || isHost) newRound(); } }, L("Yeni tur", "New round"));
  host.controls.append(
    segmented<Mode>([["play", L("Sen vs 3 bot", "You vs 3 bots")], ["watch", L("4 botu izle", "Watch 4 bots")]], mode, (m) => { mode = m; solo(); }),
    segmented<Level>([["easy", L("Kolay", "Easy")], ["normal", L("Normal", "Normal")], ["hard", L("Zor", "Hard")]], level, (v) => { level = v; save("bomber.level", v); if (!online) solo(); }),
    segmented<string>([["on", L("Tehlike haritası", "Danger map")], ["off", L("Kapalı", "Off")]], "on", (v) => { showAI = v === "on"; }),
    newBtn,
    h("button", { class: "btn bm-close", "data-keep": true, onclick: () => sheet(false) }, L("Kapat", "Close")),
  );
  // In the sheet, a button that does something (New round, Play with friends…) also closes it.
  host.controls.addEventListener("click", (e) => { const b = (e.target as HTMLElement).closest("button"); if (b?.classList.contains("btn")) sheet(false); });

  const hooks = {
    start(seats: SeatInfo[], me: number, hostSide: boolean) {
      online = true; isHost = hostSide; mySeat = me;
      human = seats.map((s) => s.human && (s.on || s.seat === me));
      newBtn.style.display = isHost ? "" : "none";
      (host.stage.querySelector(".bm-new") as HTMLElement).style.display = isHost ? "" : "none";
      wins = [0, 0, 0, 0]; round = 1;
      inputs = inputs.map(() => ({ d: 0, b: 0 })); usedB = [0, 0, 0, 0]; myB = 0; sentKey = "";
      if (isHost) newRound(false);
      else { w = create(human, Math.random, level); synced = false; over = NONE; held = []; deaths = []; host.status(L("Oda sahibinden oyun bekleniyor…", "Waiting for the host's game…")); }
    },
    roster(seats: SeatInfo[]) {
      // A guest that reloads mid-match can get snapshots before the seat table; start once we know our seat.
      if (!online) { if (party.active && !party.isHost) hooks.start(seats, party.mySeat, false); return; }
      // A dropped player's seat is played by a bot until they come back; someone joining mid-round takes over a bot.
      human = seats.map((s) => s.human && (s.on || s.seat === mySeat));
      if (isHost) w.agents.forEach((a) => { if (human[a.id] && !a.human) { a.human = true; a.path = []; } else if (!human[a.id]) a.human = false; });
    },
    input(seat: number, d: unknown) {
      const i = readInput(d);
      if (!i || seat < 1 || seat > 3) return;
      if (i.b < usedB[seat]) usedB[seat] = i.b; // the guest reloaded and counts from zero again
      inputs[seat] = i;
    },
    state(d: unknown) { receive(d as Msg); },
    exit() { online = false; isHost = true; newBtn.style.display = ""; (host.stage.querySelector(".bm-new") as HTMLElement).style.display = ""; solo(); },
  };
  const party = partyPanel(host, "bomber", hooks);

  const botsEl = host.section(L("Oyuncular ve botlar", "Players and bots"));
  host.section(L("Güçlendirmeler", "Power-ups")).innerHTML = `<div class="bm-legend">${([
    ["bomb", L("Bir bomba daha", "One more bomb")], ["range", L("Patlama menzili +1", "Blast range +1")],
    ["speed", L("Daha hızlı yürü", "Walk faster")], ["kick", L("Bombaya yürüyünce tekmeler, bomba bir engele kadar kayar", "Walk into a bomb to kick it; it slides until something stops it")],
  ] as const).map(([k, t]) => `<div><i style="background:${POW_COL[k]};box-shadow:0 0 8px ${POW_COL[k]}">${POW_SYM[k]}</i><span>${t}</span></div>`).join("")}</div>`;
  const scoreEl = host.section(L("Skor tablosu", "Scoreboard"), "keep");
  host.section(L("Tehlike haritası", "Danger map")).innerHTML = `<p class="hint" style="text-align:left;margin:0">${L(
    "Kırmızı kareler yakında patlayacak bölgeler; renk ne kadar koyuysa patlama o kadar yakın. Botlar bu haritada zaman içinde de arama yapar: gerekirse bir alevin sönmesini bekleyip geçerler. Bomba bırakmadan önce kaçış yolu olduğunu, yakındaki bir rakip de bomba bıraksa kapana kısılmayacaklarını doğrularlar. Normal ve zor botlar rakibin kaçış yolunu kesen kareyi arar. 75. saniyeden sonra alan sarmal şeklinde daralır.",
    "Red cells will explode soon; the darker, the sooner. Bots search this map through time as well as space, so they can wait for a flame to die out and then pass. Before dropping a bomb they check there is a way out, even if a nearby rival answers with a bomb of its own. Normal and hard bots look for the cell that cuts off a rival's escape. After 75 seconds the arena closes in, in a spiral.")}</p>`;

  const INTENT: Record<string, () => string> = {
    flee: () => L("Kaçıyor", "Fleeing"), attack: () => L("Saldırıyor", "Attacking"), bomb: () => L("Kutu patlatıyor", "Blasting a box"),
    power: () => L("Güç topluyor", "Grabbing a power-up"), hunt: () => L("Avlanıyor", "Hunting"), dig: () => L("Yol açıyor", "Digging"), wait: () => L("Bekliyor", "Waiting"), "": () => "—",
  };
  const label = (seat: number) => seat === mySeat ? L("Sen", "You") : online ? (seat === 0 ? L("Oda sahibi", "Host") : human[seat] ? L(`Oyuncu ${seat + 1}`, `Player ${seat + 1}`) : `Bot ${seat + 1}`) : w.agents[seat].name;
  const tag = (seat: number) => seat === mySeat ? L("SEN", "YOU") : online ? (human[seat] ? "P" + (seat + 1) : "BOT") : w.agents[seat].name.replace("Bot ", "");

  /** Back to single player with the current mode and level. */
  function solo() {
    online = false; isHost = true; synced = true;
    mySeat = mode === "play" ? 0 : -1;
    human = [mode === "play", false, false, false];
    newRound();
  }
  function newRound(next = true) {
    if (next && over !== NONE) round++;
    w = create(human, Math.random, level);
    over = NONE; held = []; tap = -1; deaths = []; fullT = 0;
    for (const a of w.agents) { rx[a.id] = a.x; ry[a.id] = a.y; }
    host.status(`${L("Tur", "Round")} ${round}`);
    if (online && isHost) send(true);
  }

  function overText(o: number): [string, "" | "good" | "bad" | "warn"] {
    const again = online ? (isHost ? L(" · yeni tur birazdan", " · next round shortly") : "") : mode === "play" ? (isTouch() ? L(" · yeni tur için arenaya dokun", " · tap the arena for a new round") : L(" · yeni tur için Space", " · Space for a new round")) : "";
    if (o === mySeat) return [L("Kazandın! Son ayakta kalan sensin", "You win! Last one standing") + again, "good"];
    if (o >= 0) return [`${label(o)} ${L("kazandı", "wins")}` + again, mySeat >= 0 ? "bad" : "warn"];
    if (o === BOTS) return [(online ? L("Tüm oyuncular elendi, botlar kazandı", "Every player is out: the bots win") : L("Patladın!", "You got blown up!")) + again, "bad"];
    return [L("Herkes patladı, berabere", "Everyone blew up: draw") + again, "warn"];
  }
  function finish(o: number) {
    over = o; overAt = performance.now();
    if (o >= 0) wins[o]++;
    const [text, tone] = overText(o);
    host.status(text, tone);
    if (o === mySeat) sfx.win(); else if (mySeat >= 0) sfx.lose(); else sfx.draw();
    if (!online && mode === "play") bump("bomber", o === mySeat ? "w" : "l");
  }

  // The direction I want: the stick or held keys, or a short tap remembered for a moment so a quick press
  // made between tile centres still turns at the next one.
  const dirOf = () => {
    if (touchDir >= 0) return touchDir;
    if (held.length) return held[held.length - 1];
    if (tap >= 0 && performance.now() - tapT < 350) return tap;
    tap = -1;
    return -1;
  };
  /** Who steers each human seat when it reaches a tile centre (lets the move carry on without a pause). */
  const steer = (a: { id: number; alive: boolean }) => {
    if (!human[a.id] || !a.alive) return -1;
    if (a.id === mySeat) { const d = dirOf(); if (d >= 0 && d === tap && !held.length && touchDir < 0) tap = -1; return d; }
    return inputs[a.id].d - 1;
  };

  /** Host and single player: runs the real game. */
  function simulate(dt: number) {
    if (over !== NONE) {
      const pause = online ? 4000 : mode === "watch" ? 2200 : Infinity;
      if (performance.now() - overAt > pause) newRound();
      return;
    }
    for (const a of w.agents) {
      if (!a.alive || !human[a.id]) continue;
      if (a.id === mySeat) {
        const d = dirOf();
        if (d >= 0) {
          const tx = a.tx, ty = a.ty;
          tryMove(w, a, d);
          if ((a.tx !== tx || a.ty !== ty) && !held.length && touchDir < 0) tap = -1;
        }
      } else {
        const inp = inputs[a.id];
        while (usedB[a.id] < inp.b) { usedB[a.id]++; if (placeBomb(w, a, inp.c)) bms.place(); }
        if (inp.d > 0) tryMove(w, a, inp.d - 1);
      }
    }
    runBots(w, dt, (a) => !human[a.id]);
    const boxes = countBoxes();
    const ev = step(w, dt, steer);
    if (ev.exploded) bms.boom(ev.exploded);
    const broke = boxes - countBoxes();
    if (broke > 0) bms.crumble(broke);
    if (ev.picked) bms.pickup();
    if (ev.fell) bms.slam();
    for (const a of ev.died) { deaths.push({ x: a.x, y: a.y, t: performance.now(), color: a.color }); if (a.id === mySeat) navigator.vibrate?.([60, 40, 120]); }
    if (ev.exploded && mySeat >= 0) navigator.vibrate?.(18);
    const alive = w.agents.filter((a) => a.alive);
    const anyHuman = human.some(Boolean);
    if (alive.length <= 1) finish(alive[0]?.id ?? DRAW);
    else if (anyHuman && !alive.some((a) => human[a.id])) finish(BOTS);
    for (const a of w.agents) { rx[a.id] = a.x; ry[a.id] = a.y; }
  }

  function send(full = false) {
    if (w.gridVer !== lastGv) { lastGv = w.gridVer; gridT = w.time; }
    const withGrid = full || fullT <= 0 || w.time - gridT < 0.7;
    if (fullT <= 0) fullT = 2;
    const m: Msg = { s: snapshot(w, withGrid), r: round, w: wins, o: over, h: human.map(Number), lv: level };
    party.sendState(m);
  }

  /** Guest: a snapshot from the host. */
  function receive(m: Msg) {
    if (!m || !m.s || isHost) return;
    const before = w.flames.length, alive = w.agents.map((a) => a.alive), boxesBefore = countBoxes(), wasSynced = synced;
    if (m.r !== round) { deaths = []; }
    if (!synced && !m.s.g) return;
    const mine = w.agents[mySeat], pred = mine && synced ? { x: mine.x, y: mine.y, tx: mine.tx, ty: mine.ty } : null;
    applySnapshot(w, m.s);
    const me = w.agents[mySeat];
    if (pred && me?.alive && m.o === NONE) {
      const gap = Math.abs(pred.x - me.x) + Math.abs(pred.y - me.y);
      const bothStill = me.x === me.tx && me.y === me.ty && pred.x === pred.tx && pred.y === pred.ty;
      // Keep the prediction while it is close; when both have stopped on different tiles, the host is right.
      if (gap < 1.25 && !(bothStill && gap > 0.01)) Object.assign(me, pred);
    }
    if (!synced) { synced = true; for (const a of w.agents) { rx[a.id] = a.x; ry[a.id] = a.y; } host.status(`${L("Tur", "Round")} ${m.r}`); }
    human = m.h.map(Boolean);
    wins = m.w; level = m.lv;
    if (m.r !== round) { round = m.r; host.status(`${L("Tur", "Round")} ${round}`); }
    if (w.flames.length > before + 2) bms.boom();
    if (wasSynced && countBoxes() < boxesBefore) bms.crumble(boxesBefore - countBoxes());
    w.agents.forEach((a, i) => { if (alive[i] && !a.alive) deaths.push({ x: a.x, y: a.y, t: performance.now(), color: a.color }); });
    if (m.o !== over) {
      over = m.o;
      if (over !== NONE) {
        const [text, tone] = overText(over);
        host.status(text, tone);
        if (over === mySeat) sfx.win(); else sfx.lose();
      }
    }
  }

  let myCell = -1;
  function guestSend(force = false) {
    const d = dirOf();
    const key = `${d + 1}:${myB}`;
    const now = performance.now();
    if (!force && key === sentKey && now - sentT < 300) return;
    sentKey = key; sentT = now;
    party.sendInput({ d: d + 1, b: myB, c: myCell } satisfies Input);
  }

  function update(dt: number) {
    if (online && !isHost) {
      // My own agent is predicted here so the controls answer at once; the host's position wins if they drift apart.
      const me = synced && over === NONE ? w.agents[mySeat] : undefined;
      if (me?.alive) tryMove(w, me, dirOf());
      guestTick(w, dt, (a) => (a.id === mySeat && a.alive ? dirOf() : -1));
      guestSend();
      // Ease the drawn positions toward the dead-reckoned ones.
      const k = Math.min(1, dt * 16);
      for (const a of w.agents) {
        if (Math.abs(a.x - rx[a.id]) + Math.abs(a.y - ry[a.id]) > 1.5) { rx[a.id] = a.x; ry[a.id] = a.y; }
        rx[a.id] += (a.x - rx[a.id]) * k; ry[a.id] += (a.y - ry[a.id]) * k;
      }
      return;
    }
    simulate(dt);
    if (online) {
      stateT -= dt; fullT -= dt;
      if (stateT <= 0) { stateT = 1 / 15; send(); }
    }
  }

  // ---------- drawing ----------
  // Static parts are painted once into offscreen layers: the floor, and the walls and boxes (repainted only
  // when the grid changes). Sprites for crates, bombs and glows are cached too, so a frame is mostly drawImage.
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const layer = (wd: number, ht: number, paint: (c: CanvasRenderingContext2D) => void, into?: HTMLCanvasElement) => {
    const c = into ?? document.createElement("canvas");
    c.width = Math.round(wd * dpr); c.height = Math.round(ht * dpr);
    const x = c.getContext("2d")!; x.setTransform(dpr, 0, 0, dpr, 0, 0); paint(x);
    return c;
  };
  const AW = GW * C, AH = GH * C;
  const floorL = layer(AW, AH, (c) => {
    c.fillStyle = "#0b0918"; c.fillRect(0, 0, AW, AH);
    for (let y = 0; y < GH; y++) for (let x = 0; x < GW; x++) {
      c.fillStyle = (x + y) % 2 ? "#13102a" : "#100d24"; c.fillRect(x * C, y * C, C, C);
      c.fillStyle = "rgba(255,255,255,.025)"; c.fillRect(x * C, y * C, C, 1);
      c.fillStyle = "rgba(0,0,0,.18)"; c.fillRect(x * C, y * C + C - 1, C, 1);
    }
    const v = c.createRadialGradient(AW / 2, AH / 2, AH * 0.2, AW / 2, AH / 2, AW * 0.7);
    v.addColorStop(0, "rgba(0,0,0,0)"); v.addColorStop(1, "rgba(0,0,0,.35)");
    c.fillStyle = v; c.fillRect(0, 0, AW, AH);
  });
  const wallSprite = (fallen: boolean) => layer(C, C + 8, (c) => {
    c.fillStyle = "rgba(0,0,0,.35)"; c.beginPath(); c.roundRect(3, 10, C - 2, C - 4, 6); c.fill(); // drop shadow
    const top = c.createLinearGradient(0, 0, 0, C);
    top.addColorStop(0, fallen ? "#5a2040" : "#3a3170"); top.addColorStop(1, fallen ? "#34122a" : "#221c4a");
    c.fillStyle = fallen ? "#24091c" : "#17123a"; c.beginPath(); c.roundRect(1, 5, C - 2, C - 2, 6); c.fill(); // side
    c.fillStyle = top; c.beginPath(); c.roundRect(1, 0, C - 2, C - 4, 6); c.fill(); // top
    c.strokeStyle = fallen ? "rgba(255,77,109,.5)" : "rgba(160,140,255,.35)"; c.lineWidth = 1; c.beginPath(); c.roundRect(1.5, 0.5, C - 3, C - 5, 6); c.stroke();
    c.fillStyle = "rgba(255,255,255,.07)"; c.fillRect(6, 4, C - 12, 3);
  });
  const WALL = wallSprite(false), FALLEN = wallSprite(true);
  const BOX = layer(C, C + 6, (c) => {
    c.fillStyle = "rgba(0,0,0,.35)"; c.fillRect(6, 10, C - 8, C - 8);
    c.fillStyle = "#4a2c14"; c.beginPath(); c.roundRect(4, 7, C - 8, C - 8, 4); c.fill();
    const gr = c.createLinearGradient(0, 3, 0, C - 6);
    gr.addColorStop(0, "#a8682e"); gr.addColorStop(1, "#6e4019");
    c.fillStyle = gr; c.beginPath(); c.roundRect(4, 3, C - 8, C - 9, 4); c.fill();
    c.strokeStyle = "#ffb067"; c.globalAlpha = 0.55; c.lineWidth = 1.4; c.beginPath(); c.roundRect(4.7, 3.7, C - 9.4, C - 10.4, 4); c.stroke();
    c.globalAlpha = 0.3; c.beginPath(); c.moveTo(8, 7); c.lineTo(C - 8, C - 10); c.moveTo(C - 8, 7); c.lineTo(8, C - 10); c.stroke();
    c.globalAlpha = 1; c.fillStyle = "rgba(255,230,190,.18)"; c.fillRect(8, 6, C - 16, 2);
  });
  const glowCache = new Map<string, HTMLCanvasElement>();
  const glow = (col: string) => {
    let c = glowCache.get(col);
    if (!c) { c = layer(64, 64, (x) => { const gr = x.createRadialGradient(32, 32, 0, 32, 32, 32); gr.addColorStop(0, col); gr.addColorStop(1, "rgba(0,0,0,0)"); x.fillStyle = gr; x.fillRect(0, 0, 64, 64); }); glowCache.set(col, c); }
    return c;
  };
  const FIRE = layer(C * 1.6, C * 1.6, (c) => {
    const r = C * 0.8, gr = c.createRadialGradient(r, r, 2, r, r, r);
    gr.addColorStop(0, "rgba(255,255,225,1)"); gr.addColorStop(0.35, "rgba(255,190,70,.95)"); gr.addColorStop(0.7, "rgba(255,80,90,.55)"); gr.addColorStop(1, "rgba(255,63,120,0)");
    c.fillStyle = gr; c.fillRect(0, 0, r * 2, r * 2);
  });
  const BOMB = layer(36, 36, (c) => {
    const gr = c.createRadialGradient(13, 13, 2, 18, 18, 16);
    gr.addColorStop(0, "#5a5480"); gr.addColorStop(0.5, "#221d3e"); gr.addColorStop(1, "#0c0a18");
    c.fillStyle = gr; c.beginPath(); c.arc(18, 19, 13, 0, Math.PI * 2); c.fill();
    c.fillStyle = "rgba(255,255,255,.35)"; c.beginPath(); c.ellipse(13, 14, 4, 2.6, -0.6, 0, Math.PI * 2); c.fill();
    c.fillStyle = "#3a3458"; c.fillRect(15, 3, 6, 5);
  });
  const blocks = document.createElement("canvas");
  let blocksVer = -1, blocksClosing = false;
  function paintBlocks(closing: boolean) {
    layer(AW, AH + 8, (c) => {
      for (let y = 0; y < GH; y++) for (let x = 0; x < GW; x++) {
        const t = w.grid[y * GW + x];
        if (t === T.Wall) {
          const fallen = closing && x > 0 && y > 0 && x < GW - 1 && y < GH - 1 && !(x % 2 === 0 && y % 2 === 0);
          c.drawImage(fallen ? FALLEN : WALL, x * C, y * C, C, C + 8);
        } else if (t === T.Box) c.drawImage(BOX, x * C, y * C + 1, C, C + 6);
      }
    }, blocks);
  }
  // Box debris, power-up popups, a little shake for blasts near you, and the round banner.
  let bits: { x: number; y: number; vx: number; vy: number; life: number; max: number; col: string; s: number }[] = [];
  let popups: { x: number; y: number; t0: number; text: string; col: string }[] = [];
  let shakeK = 0, prevGrid = new Uint8Array(0), prevStats = "", roundT0 = performance.now(), lastRoundSeen = -1, lastFlames = 0;
  const face = [2, 2, 2, 2], lastX = [0, 0, 0, 0], lastY = [0, 0, 0, 0];

  function effects(now: number) {
    // boxes that just broke
    if (prevGrid.length === w.grid.length) {
      for (let c = 0; c < w.grid.length; c++) if (prevGrid[c] === T.Box && w.grid[c] !== T.Box) {
        const x = (c % GW) * C + C / 2, y = Math.floor(c / GW) * C + C / 2;
        for (let i = 0; i < 9; i++) { const a = Math.random() * Math.PI * 2, v = 40 + Math.random() * 120; bits.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 60, life: 0, max: 0.45 + Math.random() * 0.35, col: i % 3 ? "#a8682e" : "#ffb067", s: 3 + Math.random() * 4 }); }
      }
    }
    prevGrid = w.grid.slice();
    // blasts near me shake the arena a little
    if (w.flames.length > lastFlames + 2) {
      const me = mySeat >= 0 ? w.agents[mySeat] : undefined;
      const near = me ? w.flames.reduce((m, f) => Math.min(m, Math.abs((f.cell % GW) - me.x) + Math.abs(Math.floor(f.cell / GW) - me.y)), 99) : 6;
      shakeK = Math.max(shakeK, near < 2 ? 0.9 : near < 5 ? 0.45 : 0.2);
    }
    lastFlames = w.flames.length;
    // my power-ups: a popup when a stat goes up
    const me = mySeat >= 0 ? w.agents[mySeat] : undefined;
    if (me) {
      const st = `${me.bombs}|${me.range}|${me.speed}|${me.kick}`;
      if (prevStats && st !== prevStats && me.alive) {
        const [b0, r0, s0, k0] = prevStats.split("|");
        const text = me.bombs > +b0 ? L("+1 BOMBA", "+1 BOMB") : me.range > +r0 ? L("+1 MENZİL", "+1 RANGE") : me.speed > +s0 ? L("HIZ+", "SPEED+") : me.kick && k0 === "false" ? L("TEKME", "KICK") : "";
        const col = me.bombs > +b0 ? POW_COL.bomb : me.range > +r0 ? POW_COL.range : me.speed > +s0 ? POW_COL.speed : POW_COL.kick;
        if (text) popups.push({ x: rx[me.id] * C + C / 2, y: ry[me.id] * C, t0: now, text, col });
      }
      prevStats = st;
    }
    if (round !== lastRoundSeen) { lastRoundSeen = round; roundT0 = now; prevStats = ""; bits = []; popups = []; }
  }

  function draw(now: number) {
    effects(now);
    const dt = 1 / 60;
    const closing = w.time >= SHRINK_AT;
    if (w.gridVer !== blocksVer || closing !== blocksClosing || !blocks.width) { blocksVer = w.gridVer; blocksClosing = closing; paintBlocks(closing); }
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.drawImage(floorL, 0, 0, AW, AH);
    g.save();
    if (shakeK > 0) { shakeK = Math.max(0, shakeK - dt * 2.4); g.translate((Math.random() - 0.5) * 7 * shakeK, (Math.random() - 0.5) * 7 * shakeK); }
    if (showAI) for (let c = 0; c < w.grid.length; c++) {
      if (w.grid[c] === T.Wall || w.danger[c] === Infinity) continue;
      const u = Math.max(0, Math.min(1, 1 - w.danger[c] / 2.4));
      g.fillStyle = w.dangerEnd[c] === Infinity ? `rgba(255,138,61,${0.12 + u * 0.32})` : `rgba(255,77,109,${0.1 + u * 0.32})`;
      g.fillRect((c % GW) * C + 1, Math.floor(c / GW) * C + 1, C - 2, C - 2);
    }
    // power-ups float and glow
    for (const [c, pw] of w.power) {
      if (w.grid[c] !== T.Empty) continue;
      const x = c % GW, y = Math.floor(c / GW), col = POW_COL[pw], bob = Math.sin(now / 260 + c) * 2;
      g.drawImage(glow(col + "88"), x * C - 6, y * C - 6 + bob, C + 12, C + 12);
      g.fillStyle = "rgba(0,0,0,.3)"; g.beginPath(); g.ellipse(x * C + C / 2, y * C + C - 7, 9, 3, 0, 0, Math.PI * 2); g.fill();
      g.fillStyle = col; g.beginPath(); g.roundRect(x * C + 10, y * C + 8 + bob, C - 20, C - 20, 7); g.fill();
      g.fillStyle = "rgba(255,255,255,.35)"; g.fillRect(x * C + 13, y * C + 10 + bob, C - 26, 2);
      g.fillStyle = "#07060f"; g.font = "900 15px system-ui"; g.textAlign = "center"; g.fillText(POW_SYM[pw], x * C + C / 2, y * C + C / 2 + 4 + bob);
    }
    if (showAI) for (const a of w.agents) {
      if (!a.alive || human[a.id] || !a.path.length) continue;
      g.strokeStyle = a.color; g.globalAlpha = 0.5; g.lineWidth = 2; g.setLineDash([3, 6]); g.lineCap = "round";
      g.beginPath(); g.moveTo(rx[a.id] * C + C / 2, ry[a.id] * C + C / 2);
      for (const c of a.path) g.lineTo((c % GW) * C + C / 2, Math.floor(c / GW) * C + C / 2);
      g.stroke(); g.setLineDash([]); g.globalAlpha = 1;
    }
    // bombs: squash with the fuse, a spark at the tip, red when about to go
    for (const b0 of w.bombs) {
      const sl = b0.slide ?? -1, off = sl >= 0 ? Math.min(1, (b0.sT ?? 0) * SLIDE) : 0;
      const bx = (sl >= 0 ? b0.x + DIRS[sl][0] * off : b0.x) * C + C / 2, by = (sl >= 0 ? b0.y + DIRS[sl][1] * off : b0.y) * C + C / 2;
      const hot = b0.t < 0.8, p = Math.sin(now / (hot ? 45 : 120));
      const col = hot ? "#ff4d6d" : w.agents[b0.owner]?.color ?? "#f2efff";
      g.fillStyle = "rgba(0,0,0,.35)"; g.beginPath(); g.ellipse(bx, by + 13, 12, 4, 0, 0, Math.PI * 2); g.fill();
      g.drawImage(glow(col + (hot ? "aa" : "55")), bx - 26, by - 24, 52, 52);
      g.save(); g.translate(bx, by + 2); g.scale(1 + 0.06 * p, 1 - 0.06 * p);
      g.drawImage(BOMB, -18, -19, 36, 36);
      g.strokeStyle = col; g.lineWidth = 1.5; g.beginPath(); g.arc(0, 0, 13, 0, Math.PI * 2); g.stroke();
      g.restore();
      const sx = bx + 4, sy = by - 15;
      g.drawImage(glow("rgba(255,220,120,.9)"), sx - 6, sy - 6, 12, 12);
      g.fillStyle = "#fff3c4"; g.fillRect(sx - 1, sy - 1, 2, 2);
    }
    // walls and boxes (one cached layer) above the floor items, so their tops overlap the row above a little
    g.drawImage(blocks, 0, -4, AW, AH + 8);
    // flames
    for (const f of w.flames) {
      const x = f.cell % GW, y = Math.floor(f.cell / GW), a = Math.max(0, Math.min(1, f.t / 0.4));
      g.globalAlpha = a;
      const s = C * (1.3 + 0.25 * (1 - a));
      g.drawImage(FIRE, x * C + C / 2 - s / 2, y * C + C / 2 - s / 2, s, s);
      g.globalAlpha = 1;
    }
    // agents: a shadow, a body that bobs while walking, eyes that look where they go
    const shrink = Math.min(1, (canvas.clientWidth || AW) / AW);
    const fs = Math.round(Math.min(18, 10 / Math.max(shrink, 0.55)));
    for (const a of w.agents) {
      if (!a.alive) continue;
      const dx = rx[a.id] - lastX[a.id], dy = ry[a.id] - lastY[a.id];
      const moving = Math.abs(dx) + Math.abs(dy) > 0.002;
      if (moving) face[a.id] = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 1 : 3) : dy > 0 ? 2 : 0;
      lastX[a.id] = rx[a.id]; lastY[a.id] = ry[a.id];
      const px = rx[a.id] * C + C / 2, py = ry[a.id] * C + C / 2;
      const bob = moving ? Math.abs(Math.sin(now / 70)) * 3 : Math.sin(now / 400) * 0.8;
      g.fillStyle = "rgba(0,0,0,.4)"; g.beginPath(); g.ellipse(px, py + 14, 11 - bob, 4, 0, 0, Math.PI * 2); g.fill();
      g.drawImage(glow(a.color + "55"), px - 26, py - 28 - bob, 52, 52);
      const top = py - 16 - bob;
      g.fillStyle = a.color; g.beginPath(); g.roundRect(px - 13, top, 26, 28, [11, 11, 8, 8]); g.fill();
      g.fillStyle = "rgba(255,255,255,.28)"; g.beginPath(); g.roundRect(px - 9, top + 3, 12, 4, 2); g.fill();
      g.fillStyle = "rgba(0,0,0,.18)"; g.fillRect(px - 13, top + 21, 26, 7);
      const [fx, fy] = DIRS[face[a.id]];
      g.fillStyle = "#07060f"; g.beginPath(); g.roundRect(px - 9 + fx * 2, top + 7 + fy * 1.5, 18, 8, 4); g.fill();
      if (face[a.id] !== 0) { g.fillStyle = "#f6f4ff"; g.fillRect(px - 5 + fx * 3, top + 9 + fy, 3, 4); g.fillRect(px + 2 + fx * 3, top + 9 + fy, 3, 4); }
      if (a.id === mySeat) { g.strokeStyle = "rgba(246,244,255,.9)"; g.lineWidth = 1.5; g.beginPath(); g.ellipse(px, py + 14, 15, 6, 0, 0, Math.PI * 2); g.stroke(); }
      g.font = `700 ${fs}px ui-monospace, monospace`; g.textAlign = "center"; g.fillStyle = "#f2efff";
      if (a.id === mySeat || fs <= 12) g.fillText(tag(a.id), px, top - 5);
    }
    for (const b of w.bombs) {
      if (!w.agents.some((a) => a.alive && Math.round(rx[a.id]) === b.x && Math.round(ry[a.id]) === b.y)) continue;
      const hot = b.t < 0.8, col = hot ? "#ff4d6d" : w.agents[b.owner]?.color ?? "#f2efff";
      g.strokeStyle = col; g.lineWidth = 2.5; g.globalAlpha = 0.9;
      g.beginPath(); g.arc(b.x * C + C / 2, b.y * C + C / 2, 20, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.max(0, b.t / FUSE)); g.stroke(); g.globalAlpha = 1;
    }
    // debris, death rings, popups
    for (const p of bits) { p.life += dt; p.x += p.vx * dt; p.y += p.vy * dt; p.vy += 420 * dt; p.vx *= 0.96; }
    bits = bits.filter((p) => p.life < p.max);
    for (const p of bits) { g.globalAlpha = 1 - p.life / p.max; g.fillStyle = p.col; g.fillRect(p.x - p.s / 2, p.y - p.s / 2, p.s, p.s); }
    g.globalAlpha = 1;
    deaths = deaths.filter((d) => now - d.t < 900);
    for (const d of deaths) {
      const k = Math.max(0, (now - d.t) / 900); // d.t comes from performance.now(), which can be ahead of the frame time
      g.strokeStyle = d.color; g.globalAlpha = 1 - k; g.lineWidth = 2.5;
      g.beginPath(); g.arc(d.x * C + C / 2, d.y * C + C / 2, 10 + k * 30, 0, Math.PI * 2); g.stroke();
      g.drawImage(glow(d.color + "88"), d.x * C + C / 2 - 30 * (1 - k), d.y * C + C / 2 - 30 * (1 - k), 60 * (1 - k), 60 * (1 - k));
      g.globalAlpha = 1;
    }
    popups = popups.filter((p) => now - p.t0 < 900);
    for (const p of popups) {
      const k = (now - p.t0) / 900;
      g.globalAlpha = k < 0.7 ? 1 : (1 - k) / 0.3; g.fillStyle = p.col; g.font = `800 ${Math.round(fs * 1.05)}px ui-monospace, monospace`; g.textAlign = "center";
      g.fillText(p.text, p.x, p.y - 14 - k * 26); g.globalAlpha = 1;
    }
    g.restore();

    // HUD on the top wall: my power-ups and the round clock
    const meA = mySeat >= 0 ? w.agents[mySeat] : undefined;
    g.fillStyle = "rgba(8,6,20,.55)"; g.fillRect(0, 0, AW, C - 6);
    if (meA) {
      const free = meA.bombs - w.bombs.filter((b) => b.owner === meA.id).length;
      const items: [string, string][] = [[POW_COL.bomb, `B ${free}/${meA.bombs}`], [POW_COL.range, `+${meA.range}`], [POW_COL.speed, `»${Math.round((meA.speed - 4) / 0.6)}`]];
      if (meA.kick) items.push([POW_COL.kick, "K"]);
      const hf = Math.round(Math.min(22, 13 / Math.max(shrink, 0.55)));
      g.font = `800 ${hf}px ui-monospace, monospace`; g.textAlign = "left";
      let hx = 12;
      for (const [col, text] of items) { g.fillStyle = col; g.fillText(text, hx, 20 + hf / 3); hx += g.measureText(text).width + hf * 0.9; }
    }
    const left = SHRINK_AT - w.time;
    g.font = `700 ${Math.round(Math.min(21, 13 / Math.max(shrink, 0.6)))}px ui-monospace, monospace`; g.textAlign = meA ? "right" : "center";
    const clockX = meA ? AW - 12 : AW / 2;
    if (left > 0) { g.fillStyle = left < 10 ? "#ff8a3d" : "rgba(242,239,255,.8)"; g.fillText(`${Math.floor(left / 60)}:${String(Math.floor(left % 60)).padStart(2, "0")}`, clockX, 27); }
    else { g.fillStyle = "#ff4d6d"; g.fillText(L("ALAN DARALIYOR", "ARENA CLOSING"), clockX, 27); }
    // the round banner
    const rk = (now - roundT0) / 1300;
    if (rk < 1 && over === NONE && synced) {
      const a = rk < 0.15 ? rk / 0.15 : rk > 0.65 ? (1 - rk) / 0.35 : 1;
      g.globalAlpha = a; g.textAlign = "center";
      g.fillStyle = "rgba(8,6,20,.7)"; g.fillRect(0, AH / 2 - 44, AW, 76);
      g.fillStyle = "#f6f4ff"; g.font = "900 40px system-ui, sans-serif"; g.fillText(`${L("TUR", "ROUND")} ${round}`, AW / 2, AH / 2 + 2);
      g.fillStyle = "rgba(246,244,255,.6)"; g.font = "700 16px ui-monospace, monospace"; g.fillText(L("SON AYAKTA KALAN KAZANIR", "LAST ONE STANDING WINS"), AW / 2, AH / 2 + 27);
      g.globalAlpha = 1;
    }
    // end of round card
    if (over !== NONE) {
      const k = Math.min(1, (now - overAt) / 400);
      g.globalAlpha = k;
      g.fillStyle = "rgba(6,4,16,.55)"; g.fillRect(0, 0, AW, AH);
      const col = over >= 0 ? w.agents[over].color : over === DRAW ? "#ffd23f" : "#ff4d6d";
      const cw = 400, chh = 196, x0 = AW / 2 - cw / 2, y0 = AH / 2 - chh / 2;
      g.fillStyle = "rgba(14,11,32,.94)"; g.strokeStyle = col; g.lineWidth = 1.5;
      g.beginPath(); g.roundRect(x0, y0, cw, chh, 18); g.fill(); g.stroke();
      g.textAlign = "center";
      g.fillStyle = col; g.font = "900 30px system-ui, sans-serif";
      g.fillText(over === mySeat ? L("KAZANDIN!", "YOU WIN!") : over >= 0 ? `${label(over)} ${L("kazandı", "wins")}` : over === DRAW ? L("BERABERE", "DRAW") : mySeat >= 0 ? L("ELENDİN", "YOU'RE OUT") : L("BOTLAR KAZANDI", "BOTS WIN"), AW / 2, y0 + 52);
      // wins so far, one dot per seat
      w.agents.forEach((a, i) => {
        const x = AW / 2 + (i - 1.5) * 76;
        g.fillStyle = a.color; g.beginPath(); g.arc(x, y0 + 92, 7, 0, Math.PI * 2); g.fill();
        g.fillStyle = "#f6f4ff"; g.font = "800 20px ui-monospace, monospace"; g.fillText(String(wins[i]), x, y0 + 126);
        g.fillStyle = "rgba(246,244,255,.5)"; g.font = "700 13px ui-monospace, monospace"; g.fillText(tag(i), x, y0 + 145);
      });
      if (!online && mode === "play" && now - overAt > 500) { g.fillStyle = "rgba(246,244,255,.7)"; g.font = "600 15px system-ui, sans-serif"; g.fillText(isTouch() ? L("yeni tur için dokun ya da BOMBA", "tap or BOMB for a new round") : L("yeni tur için Space", "Space for a new round"), AW / 2, y0 + 178); }
      g.globalAlpha = 1;
    }
    if (online && !isHost && !synced) {
      g.fillStyle = "rgba(7,6,15,.75)"; g.fillRect(0, 0, AW, AH);
      g.fillStyle = "#f2efff"; g.font = "600 18px system-ui"; g.textAlign = "center"; g.fillText(L("Oda sahibine bağlanılıyor…", "Syncing with the host…"), AW / 2, AH / 2);
    }
  }

  function panel() {
    botsEl.innerHTML = w.agents.map((a) => {
      const what = !a.alive ? L("Elendi", "Out") : human[a.id] ? (a.id === mySeat ? "—" : L("Oyuncu", "Player")) : INTENT[a.intent]?.() ?? a.intent;
      return `<div class="botrow ${a.alive ? "" : "dead"}"><i style="background:${a.color};box-shadow:0 0 8px ${a.color}"></i><b>${label(a.id)}</b><span>${what}</span><small>💣${a.bombs} · ${L("menzil", "range")} ${a.range}${a.kick ? " · K" : ""} · ✕${a.kills}</small></div>`;
    }).join("");
    scoreEl.innerHTML = stats(w.agents.map((a) => [label(a.id), wins[a.id]] as [string, number]));
  }

  const KEYS: Record<string, number> = { ArrowUp: 0, KeyW: 0, ArrowRight: 1, KeyD: 1, ArrowDown: 2, KeyS: 2, ArrowLeft: 3, KeyA: 3 };
  host.on("keydown", (e) => {
    if (mySeat < 0) return;
    const el = e.target as HTMLElement | null;
    if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA")) return;
    if (e.code in KEYS) {
      e.preventDefault();
      const d = KEYS[e.code];
      if (!held.includes(d)) held.push(d);
      tap = d; tapT = performance.now(); // a quick tap still moves one tile even if released before the next tile centre
      if (online && !isHost) guestSend(true);
    }
    if (e.code === "Space") {
      e.preventDefault();
      if (!e.repeat) bombPress();
    }
  });
  function bombPress() {
    if (mySeat < 0) return;
    if (online && !isHost) {
      const me = w.agents[mySeat];
      if (me?.alive) myCell = Math.round(me.y) * GW + Math.round(me.x);
      myB++; guestSend(true); return;
    }
    if (over !== NONE) { if (!online) newRound(); return; }
    const me = w.agents[mySeat];
    if (me && placeBomb(w, me)) bms.place();
  }
  host.on("keyup", (e) => {
    if (!(e.code in KEYS)) return;
    held = held.filter((d) => d !== KEYS[e.code]);
    if (online && !isHost) guestSend(true);
  });
  host.on("blur", () => { held = []; touchDir = -1; });
  // Tapping the board after a round in single player starts the next one (handy on phones).
  canvas.addEventListener("pointerdown", () => { if (!online && over !== NONE && mode === "play") newRound(); });

  let panelT = 0, lastStep = performance.now();
  // Browsers stop animation frames in background tabs. When the host's tab is hidden the game would freeze
  // for everyone, so a timer keeps the world running (in small steps; background timers may fire only once a second).
  const bg = window.setInterval(() => {
    if (!document.hidden || !online || !party.isHost) return;
    const now = performance.now();
    let left = Math.min(1.5, (now - lastStep) / 1000);
    lastStep = now;
    while (left > 0) { const d = Math.min(0.05, left); update(d); left -= d; }
  }, 50);
  host.onExit(() => clearInterval(bg));
  const away = awayGuard(host, () => !online && mode === "play" && over === NONE);
  host.loop((dt, now) => {
    lastStep = performance.now();
    if (!(root.classList.contains("bm-sheet") && !online) && !away.held(now)) update(dt);
    draw(now);
    bms.fuses(over === NONE ? w.bombs.length : 0, root.classList.contains("bm-sheet") ? 0.4 : 1);
    away.draw(g, AW, AH, now);
    if (now - panelT > 200) { panelT = now; panel(); }
  });
  const warmB = () => setTimeout(() => bms.warm(), 60);
  bms.warm();
  window.addEventListener("pointerup", warmB, { once: true });
  window.addEventListener("keydown", warmB, { once: true });
  host.onExit(() => { window.removeEventListener("pointerup", warmB); window.removeEventListener("keydown", warmB); bms.stop(); });
  if (!party.active) solo();
}
/** Breakable blocks left (the difference across a step = blocks broken, for the crumble sound). */
function countBoxesIn(w: World): number { let n = 0; for (let i = 0; i < w.grid.length; i++) if (w.grid[i] === T.Box) n++; return n; }
