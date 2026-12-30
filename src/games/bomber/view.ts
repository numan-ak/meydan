import { h, hiDpi, segmented } from "../../core/dom";
import { L } from "../../core/i18n";
import { partyPanel, type SeatInfo } from "../../core/party";
import type { Host } from "../../core/shell";
import { sfx } from "../../core/sfx";
import { bump, load, save } from "../../core/store";
import { stats } from "../../core/viz";
import { DIRS, FUSE, GH, GW, SHRINK_AT, SLIDE, T, create, placeBomb, runBots, step, tryMove, type Level, type World } from "./game";
import { isTouch } from "../../core/touch";
import { stickControls } from "./controls";
import { applySnapshot, guestTick, readInput, snapshot, type Input, type Snap } from "./net";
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
        while (usedB[a.id] < inp.b) { usedB[a.id]++; if (placeBomb(w, a, inp.c)) sfx.drop(); }
        if (inp.d > 0) tryMove(w, a, inp.d - 1);
      }
    }
    runBots(w, dt, (a) => !human[a.id]);
    const ev = step(w, dt, steer);
    if (ev.exploded) sfx.boom();
    if (ev.picked) sfx.pickup();
    if (ev.fell && Math.random() < 0.3) sfx.lock();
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
    const before = w.flames.length, alive = w.agents.map((a) => a.alive);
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
    if (w.flames.length > before + 2) sfx.boom();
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

  function draw(now: number) {
    g.fillStyle = "#0b0918";
    g.fillRect(0, 0, GW * C, GH * C);
    const closing = w.time >= SHRINK_AT;
    for (let y = 0; y < GH; y++) for (let x = 0; x < GW; x++) {
      const c = y * GW + x, t = w.grid[c];
      if (t === T.Wall) {
        const fallen = closing && x > 0 && y > 0 && x < GW - 1 && y < GH - 1 && !(x % 2 === 0 && y % 2 === 0);
        g.fillStyle = fallen ? "#3a1430" : "#231d4a"; g.fillRect(x * C, y * C, C, C);
        g.strokeStyle = fallen ? "rgba(255,77,109,.45)" : "rgba(139,108,255,.35)"; g.lineWidth = 1; g.strokeRect(x * C + 3.5, y * C + 3.5, C - 7, C - 7);
      } else {
        g.fillStyle = (x + y) % 2 ? "#110e24" : "#0f0c20"; g.fillRect(x * C, y * C, C, C);
        if (showAI && w.danger[c] !== Infinity) {
          const u = Math.max(0, Math.min(1, 1 - w.danger[c] / 2.4));
          g.fillStyle = w.dangerEnd[c] === Infinity ? `rgba(255,138,61,${0.15 + u * 0.4})` : `rgba(255,77,109,${0.12 + u * 0.4})`;
          g.fillRect(x * C, y * C, C, C);
        }
        const pw = w.power.get(c);
        if (pw && t === T.Empty) {
          const col = POW_COL[pw];
          const bob = Math.sin(now / 260 + c) * 1.5;
          g.fillStyle = col; g.shadowColor = col; g.shadowBlur = 12;
          g.beginPath(); g.roundRect(x * C + 8, y * C + 8 + bob, C - 16, C - 16, 7); g.fill(); g.shadowBlur = 0;
          g.fillStyle = "#07060f"; g.font = "900 17px system-ui"; g.textAlign = "center"; g.fillText(POW_SYM[pw], x * C + C / 2, y * C + C / 2 + 6 + bob);
        }
        if (t === T.Box) {
          g.fillStyle = "#5a3a1e"; g.fillRect(x * C + 4, y * C + 4, C - 8, C - 8);
          g.strokeStyle = "#ffb067"; g.lineWidth = 1.5; g.strokeRect(x * C + 4.5, y * C + 4.5, C - 9, C - 9);
          g.beginPath(); g.moveTo(x * C + 6, y * C + 6); g.lineTo(x * C + C - 6, y * C + C - 6); g.moveTo(x * C + C - 6, y * C + 6); g.lineTo(x * C + 6, y * C + C - 6); g.strokeStyle = "rgba(255,176,103,.35)"; g.stroke();
        }
      }
    }
    if (showAI) for (const a of w.agents) {
      if (!a.alive || human[a.id] || !a.path.length) continue;
      g.strokeStyle = a.color; g.globalAlpha = 0.6; g.lineWidth = 2; g.setLineDash([4, 5]);
      g.beginPath(); g.moveTo(rx[a.id] * C + C / 2, ry[a.id] * C + C / 2);
      for (const c of a.path) g.lineTo((c % GW) * C + C / 2, Math.floor(c / GW) * C + C / 2);
      g.stroke(); g.setLineDash([]); g.globalAlpha = 1;
    }
    for (const b0 of w.bombs) {
      // A kicked bomb is drawn between cells so the slide looks smooth.
      const sl = b0.slide ?? -1, off = sl >= 0 ? Math.min(1, (b0.sT ?? 0) * SLIDE) : 0;
      const b = sl >= 0 ? { ...b0, x: b0.x + DIRS[sl][0] * off, y: b0.y + DIRS[sl][1] * off } : b0;
      const pulse = 1 + 0.08 * Math.sin(now / (b.t < 0.8 ? 40 : 110));
      const col = w.agents[b.owner]?.color ?? "#f2efff";
      g.fillStyle = "#1a1530"; g.strokeStyle = b.t < 0.8 ? "#ff4d6d" : col; g.lineWidth = 2;
      g.shadowColor = b.t < 0.8 ? "#ff4d6d" : col; g.shadowBlur = b.t < 0.8 ? 18 : 6;
      g.beginPath(); g.arc(b.x * C + C / 2, b.y * C + C / 2 + 2, 13 * pulse, 0, Math.PI * 2); g.fill(); g.stroke(); g.shadowBlur = 0;
      g.fillStyle = "#ffd23f"; g.fillRect(b.x * C + C / 2 + 6, b.y * C + 7, 4, 6);
    }
    for (const f of w.flames) {
      const x = f.cell % GW, y = Math.floor(f.cell / GW), a = Math.max(0, f.t / 0.55);
      const grad = g.createRadialGradient(x * C + C / 2, y * C + C / 2, 2, x * C + C / 2, y * C + C / 2, C * 0.7);
      grad.addColorStop(0, `rgba(255,255,220,${a})`); grad.addColorStop(0.4, `rgba(255,170,60,${a})`); grad.addColorStop(1, "rgba(255,63,120,0)");
      g.fillStyle = grad; g.fillRect(x * C - 6, y * C - 6, C + 12, C + 12);
    }
    deaths = deaths.filter((d) => now - d.t < 900);
    for (const d of deaths) {
      const k = (now - d.t) / 900;
      g.strokeStyle = d.color; g.globalAlpha = 1 - k; g.lineWidth = 2;
      g.beginPath(); g.arc(d.x * C + C / 2, d.y * C + C / 2, 10 + k * 26, 0, Math.PI * 2); g.stroke(); g.globalAlpha = 1;
    }
    // Text is drawn in canvas pixels; on a phone the arena is shown at about half size, so scale labels up.
    const shrink = Math.min(1, (canvas.clientWidth || GW * C) / (GW * C));
    const fs = Math.round(Math.min(18, 10 / Math.max(shrink, 0.55)));
    for (const a of w.agents) {
      if (!a.alive) continue;
      const px = rx[a.id] * C + C / 2, py = ry[a.id] * C + C / 2;
      g.fillStyle = a.color; g.shadowColor = a.color; g.shadowBlur = 14;
      g.beginPath(); g.roundRect(px - 13, py - 15, 26, 30, 10); g.fill(); g.shadowBlur = 0;
      g.fillStyle = "#07060f"; g.fillRect(px - 8, py - 7, 16, 7);
      g.fillStyle = a.color; g.fillRect(px - 5, py - 5, 3, 3); g.fillRect(px + 2, py - 5, 3, 3);
      if (a.id === mySeat) { g.strokeStyle = "#f2efff"; g.lineWidth = 1.5; g.beginPath(); g.roundRect(px - 16, py - 18, 32, 36, 12); g.stroke(); }
      g.font = `700 ${fs}px ui-monospace, monospace`; g.textAlign = "center"; g.fillStyle = "#f2efff";
      if (a.id === mySeat || fs <= 12) g.fillText(tag(a.id), px, py - 20);
    }
    // A bomb hidden under someone still shows as a ticking ring around them.
    for (const b of w.bombs) {
      if (!w.agents.some((a) => a.alive && Math.round(rx[a.id]) === b.x && Math.round(ry[a.id]) === b.y)) continue;
      const hot = b.t < 0.8, col = hot ? "#ff4d6d" : w.agents[b.owner]?.color ?? "#f2efff";
      g.strokeStyle = col; g.lineWidth = 2.5; g.globalAlpha = 0.9;
      g.beginPath(); g.arc(b.x * C + C / 2, b.y * C + C / 2, 20, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.max(0, b.t / FUSE)); g.stroke(); g.globalAlpha = 1;
    }
    // My power-ups on the top wall (on a phone the console is below the fold).
    const meA = mySeat >= 0 ? w.agents[mySeat] : undefined;
    if (meA) {
      const free = meA.bombs - w.bombs.filter((b) => b.owner === meA.id).length;
      const items: [string, string][] = [[POW_COL.bomb, `B ${free}/${meA.bombs}`], [POW_COL.range, `+${meA.range}`], [POW_COL.speed, `»${Math.round((meA.speed - 4) / 0.6)}`]];
      if (meA.kick) items.push([POW_COL.kick, "K"]);
      const hf = Math.round(Math.min(17, 11 / Math.max(shrink, 0.6)));
      g.font = `800 ${hf}px ui-monospace, monospace`; g.textAlign = "left";
      let hx = 10;
      for (const [col, text] of items) { g.fillStyle = col; g.fillText(text, hx, 22 + hf / 3); hx += g.measureText(text).width + hf * 0.9; }
    }
    // Round clock on the top wall: time until the arena starts closing.
    const left = SHRINK_AT - w.time;
    g.font = `700 ${Math.round(Math.min(16, 12 / Math.max(shrink, 0.7)))}px ui-monospace, monospace`; g.textAlign = meA ? "right" : "center";
    const clockX = meA ? GW * C - 12 : (GW * C) / 2;
    if (left > 0) { g.fillStyle = left < 10 ? "#ff8a3d" : "rgba(242,239,255,.75)"; g.fillText(`${Math.floor(left / 60)}:${String(Math.floor(left % 60)).padStart(2, "0")}`, clockX, 27); }
    else { g.fillStyle = "#ff4d6d"; g.fillText(L("ALAN DARALIYOR", "ARENA CLOSING"), clockX, 27); }
    if (online && !isHost && !synced) {
      g.fillStyle = "rgba(7,6,15,.75)"; g.fillRect(0, 0, GW * C, GH * C);
      g.fillStyle = "#f2efff"; g.font = "600 18px system-ui"; g.fillText(L("Oda sahibine bağlanılıyor…", "Syncing with the host…"), (GW * C) / 2, (GH * C) / 2);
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
    if (me && placeBomb(w, me)) sfx.drop();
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
  host.loop((dt, now) => {
    lastStep = performance.now();
    if (!(root.classList.contains("bm-sheet") && !online)) update(dt);
    draw(now);
    if (now - panelT > 200) { panelT = now; panel(); }
  });
  if (!party.active) solo();
}
