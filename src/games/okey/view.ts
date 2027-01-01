// Okey: a table seen from your seat. Your rack (istaka) at the bottom, the three rivals around the felt,
// each player's discards at the corner to their right, the pile and the indicator in the middle.
import { h, segmented, esc } from "../../core/dom";
import { L } from "../../core/i18n";
import { partyPanel, type SeatInfo } from "../../core/party";
import type { Host } from "../../core/shell";
import { sfx } from "../../core/sfx";
import { bump, load, save } from "../../core/store";
import { bars, log } from "../../core/viz";
import { fit, howTo, side } from "../chess/kit";
import { think } from "../../core/ai";
import { botAct, type Coach, type Knowledge, type Level } from "./ai";
import {
  FALSE_KIND, act, arrange, arrangePairs, book, colorOf, deal, faceOf, finishes, kindOf, leftOf, newMatch, numOf,
  sortTiles, START_POINTS, type Act, type Ev, type Match, type Phase, type Result, type Round, type Tile,
} from "./engine";
import "./okey.css";

type Mode = "play" | "watch";
const ROW = 12, SLOTS = ROW * 2;
/** ?hizli in the address makes the bots play at once (for testing). */
const SPEED = /[?&]hizli\b/.test(location.search) ? 0.04 : 1;
const SEAT_COL = ["var(--cyan)", "var(--mag)", "var(--lime)", "var(--orange)"];

/** What one seat sees (also the online message for that seat). */
interface Seen {
  to: number; me: number; d: number; round: number; turn: number; phase: Phase; ind: Tile; okey: number;
  pile: number; dis: Tile[][]; cnt: number[]; rack: Tile[]; sc: number[]; showed: number;
  log: number[][]; hist: Match["history"]; res: Result | null; over: boolean; bots: boolean[]; first: number;
}
const EV_CODE = { pile: 0, take: 1, drop: 2, show: 3, end: 4 } as const;
function encodeLog(log: Ev[]): number[][] {
  return log.map((e) => [e.s, EV_CODE[e.t], e.t === "pile" ? e.left : e.k]);
}
function decodeLog(l: number[][], res: Result | null): Ev[] {
  return l.map(([s, c, k]) => c === 0 ? { s, t: "pile", left: k } : c === 1 ? { s, t: "take", k } : c === 2 ? { s, t: "drop", k } : c === 3 ? { s, t: "show", k }
    : { s, t: "end", k, win: res?.kind ?? "run", okey: !!res?.okeyDiscard });
}

const colorName = (c: number) => [L("Kırmızı", "Red"), L("Mavi", "Blue"), L("Siyah", "Black"), L("Sarı", "Yellow")][c];
const tileName = (t: Tile, okey: number) => {
  const k = kindOf(t);
  if (k === FALSE_KIND) return L("Sahte okey", "False joker");
  const s = `${colorName(colorOf(k))} ${numOf(k)}`;
  return k === okey ? s + " (okey)" : s;
};
const kindName = (k: number, okey: number) => (k === FALSE_KIND ? L("Sahte okey", "False joker") : k === okey ? L("Okey", "Okey") : `${colorName(colorOf(k))} ${numOf(k)}`);

const CLOVER = `<svg viewBox="0 0 24 24" aria-hidden="true"><g fill="currentColor"><circle cx="12" cy="7.2" r="4.2"/><circle cx="12" cy="16.8" r="4.2"/><circle cx="7.2" cy="12" r="4.2"/><circle cx="16.8" cy="12" r="4.2"/></g><circle cx="12" cy="12" r="1.6" fill="#fbf7ec"/></svg>`;

/** A tile face. kind < 0 → face down. */
function tileEl(t: Tile, okey: number, cls = ""): HTMLElement {
  if (t < 0) return h("div", { class: "ok-t back " + cls });
  const k = kindOf(t);
  if (k === FALSE_KIND) return h("div", { class: "ok-t fj " + cls, "data-t": t, title: L("Sahte okey", "False joker") }, h("i", { class: "ok-clv", html: CLOVER }));
  const c = colorOf(k);
  const el = h("div", { class: `ok-t c${c} ${cls}`, "data-t": t }, h("b", {}, String(numOf(k))), h("i", { class: "ok-mk" }));
  if (k === okey) el.classList.add("wild");
  return el;
}
/** A small inline tile chip for the console. */
const chip = (k: number, okey: number) => k === FALSE_KIND
  ? `<span class="ok-chip fj" title="${esc(L("Sahte okey", "False joker"))}">✣</span>`
  : `<span class="ok-chip c${colorOf(k)}${k === okey ? " wild" : ""}">${numOf(k)}</span>`;

const ic = (d: string) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
const IC = {
  runs: ic(`<rect x="3" y="7" width="5" height="10" rx="1"/><rect x="9.5" y="7" width="5" height="10" rx="1"/><rect x="16" y="7" width="5" height="10" rx="1"/>`),
  pairs: ic(`<rect x="3" y="7" width="5" height="10" rx="1"/><rect x="8.5" y="7" width="5" height="10" rx="1"/><path d="M17 9v6M20 9v6"/>`),
  show: ic(`<path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12z"/><circle cx="12" cy="12" r="2.5"/>`),
  drop: ic(`<rect x="7" y="3" width="8" height="11" rx="1.5"/><path d="M11 17v4M8 19l3 3 3-3"/>`),
  fin: ic(`<path d="M5 12l5 5L20 7"/>`),
  plus: ic(`<path d="M12 5v14M5 12h14"/>`),
};

export function mount(host: Host): void {
  let mode: Mode = load<Mode>("okey.mode", "play");
  let level: Level = load<Level>("okey.level", "normal");
  // host / solo game
  let match: Match = newMatch(0);
  let rd: Round = deal(0, Math.random);
  let human = [true, false, false, false];
  let online = false, isHost = true, mySeat = 0;
  let cur: Seen | null = null;
  let epoch = 0, botT = 0, nextT = 0, dealNo = 0;
  // my rack, as I arranged it
  let slots: Tile[] = new Array(SLOTS).fill(-1);
  let rackRound = -1;
  let sel: Tile = -1, fresh: Tile = -1, pendingSlot = -1;
  let dragging = false;
  let revealShown = -1;
  let note = "";

  // ----- DOM
  const oppEls = [0, 1, 2, 3].map(() => h("div", { class: "ok-opp" }));
  const cornerEls = [0, 1, 2, 3].map(() => h("div", { class: "ok-dp" }));
  const pileEl = h("button", { class: "ok-pile", type: "button", "aria-label": L("Ortadan taş çek", "Draw from the pile") });
  const indEl = h("div", { class: "ok-ind" });
  const finEl = h("div", { class: "ok-fin", "data-drop": "finish" }, h("span", {}, L("BİTİR", "FINISH")));
  const centerEl = h("div", { class: "ok-center" }, pileEl, indEl, finEl);
  const msgEl = h("div", { class: "ok-msg", role: "status" });
  const table = h("div", { class: "ok-table" },
    cornerEls[2], oppEls[2], cornerEls[1],
    oppEls[3], centerEl, oppEls[1],
    cornerEls[3], msgEl, cornerEls[0]);
  ["tl", "top", "tr", "left", "mid", "right", "bl", "bot", "br"].forEach((a, i) => (table.children[i] as HTMLElement).style.gridArea = a);
  const rackEl = h("div", { class: "ok-rack", role: "group", "aria-label": L("Istakan", "Your rack") });
  const btnRun = h("button", { class: "btn ok-b", type: "button", onclick: () => sortRack("run") }, L("Seri diz", "Sort runs"));
  const btnPair = h("button", { class: "btn ok-b", type: "button", onclick: () => sortRack("pairs") }, L("Çift diz", "Sort pairs"));
  const btnShow = h("button", { class: "btn ok-b ok-show", type: "button", onclick: () => send({ a: "show" }) }, L("Göstergeyi göster", "Show indicator"));
  const btnDrop = h("button", { class: "btn ok-b pri", type: "button", onclick: () => { if (sel >= 0) send({ a: "drop", t: sel }); } }, L("At", "Discard"));
  const btnFin = h("button", { class: "btn ok-b ok-finb", type: "button", onclick: () => { if (sel >= 0) tryFinish(sel); } }, L("Bitir", "Finish"));
  const actsEl = h("div", { class: "ok-acts" }, btnRun, btnPair, btnShow, h("span", { class: "ok-sp" }), btnFin, btnDrop);
  const revealEl = h("div", { class: "ok-end", hidden: true });
  const playEl = h("div", { class: "ok-play" }, table, rackEl, actsEl, revealEl);
  const col = h("div", { class: "ok-col" }, playEl);
  const peek = h("button", { class: "ok-peek", hidden: true, onclick: () => { peek.hidden = true; revealEl.hidden = false; } }, L("Sonuç", "Result"));
  playEl.append(peek);

  host.stage.append(col);
  howTo(col, "okey", () => L("14 taşını serilere (aynı renk ardışık) ve perlere (aynı sayı, farklı renk) diz. Sıran gelince ortadan çek ya da soldakinin attığını al, sonra bir taş at. Hepsi dizilince son taşı ortaya at: bitir.",
    "Arrange your 14 tiles into runs (same colour, in a row) and sets (same number, different colours). On your turn draw from the pile or take your left neighbour's discard, then throw one. When all fit, throw the last tile to the middle: finish."), playEl);
  fit(host, col);
  const sidePanel = side(host, col);

  // ----- controls
  const newBtn = h("button", { class: "btn pri", "data-keep": true, onclick: () => { if (!online) solo(); else if (isHost) startMatch(); } }, L("Yeni maç", "New match"));
  host.controls.append(
    segmented<Mode>([["play", L("Sen vs 3 bot", "You vs 3 bots")], ["watch", L("4 botu izle", "Watch 4 bots")]], mode, (m) => { mode = m; save("okey.mode", m); if (!online) solo(); }),
    segmented<Level>([["easy", L("Kolay", "Easy")], ["normal", L("Normal", "Normal")], ["hard", L("Zor", "Hard")]], level, (v) => { level = v; save("okey.level", v); }),
    newBtn,
  );
  sidePanel.buttons([]);

  // ----- console
  const waitEl = host.section(L("Beklediğin taşlar", "Tiles you're waiting for"));
  const dangerEl = host.section(L("Atış tehlikesi", "Discard danger"));
  const rivalsEl = host.section(L("Rakipler ne topluyor", "What the rivals collect"));
  const scoreEl = host.section(L("Puan tablosu", "Score table"));
  const logEl = h("div", { class: "logbox" });
  host.section(L("El kaydı", "Hand log")).append(logEl);
  for (const el of [waitEl, dangerEl, scoreEl]) el.closest(".sec")!.classList.add("keep");

  // ----- party (up to four players; the host's browser runs the table)
  const hooks = {
    start(seats: SeatInfo[], me: number, hostSide: boolean) {
      online = true; isHost = hostSide; mySeat = me;
      human = seats.map((s) => s.human && (s.on || s.seat === me));
      newBtn.style.display = isHost ? "" : "none";
      logEl.replaceChildren();
      // stop whatever the local table was doing
      epoch++; clearTimeout(botT); clearTimeout(nextT);
      revealEl.hidden = true; peek.hidden = true; rackRound = -1; revealShown = -1;
      if (isHost) startMatch();
      else { cur = null; host.status(L("Oda sahibinden masa bekleniyor…", "Waiting for the host's table…")); }
    },
    roster(seats: SeatInfo[]) {
      if (!online) { if (party.active && !party.isHost) hooks.start(seats, party.mySeat, false); return; }
      human = seats.map((s) => s.human && (s.on || s.seat === mySeat));
      if (isHost) { publish(); schedule(); }
    },
    input(seat: number, d: unknown) {
      if (!isHost || !human[seat]) return;
      const x = readAct(d);
      if (x) hostAct(seat, x);
    },
    state(d: unknown) {
      const s = d as Seen;
      if (!s || s.to !== mySeat || isHost) return;
      receive(s);
    },
    exit() { online = false; isHost = true; mySeat = 0; newBtn.style.display = ""; solo(); },
  };
  const party = partyPanel(host, "okey", hooks, {
    intro: () => L("Dört kişiye kadar: bir oda kur, kodu gönder. Boş koltuklara botlar oturur, bağlantısı kopanın yerine de bot oynar. Masayı oda sahibinin tarayıcısı yönetir; her oyuncuya yalnız kendi ıstakası gönderilir, ama mesajlar herkese açık bir aktarıcıdan geçtiği için meraklı biri trafiği okuyabilir.",
      "Up to four players: open a room and send the code. Bots take the empty seats and stand in for anyone who drops out. The host's browser runs the table; each player is sent only their own rack, but the messages pass through a public relay, so a determined player could read the traffic."),
  });
  // A guest that comes back after a reload asks again by pinging; the host resends the table every few seconds.
  const resend = window.setInterval(() => { if (online && isHost && party.active) publish(true); }, 3000);
  host.onExit(() => { clearInterval(resend); clearTimeout(botT); clearTimeout(nextT); });

  function readAct(d: unknown): Act | null {
    const o = d as { a?: string; t?: number } | null;
    if (!o || typeof o.a !== "string") return null;
    if (o.a === "pile" || o.a === "left" || o.a === "show") return { a: o.a };
    if ((o.a === "drop" || o.a === "finish") && typeof o.t === "number") return { a: o.a, t: Math.floor(o.t) };
    return null;
  }

  // ----- host / solo
  const viewSeat = () => (online ? mySeat : 0);
  const watching = () => !online && mode === "watch";
  const botLevel = (): Level => level;
  function solo() {
    online = false; isHost = true; mySeat = 0;
    human = [mode === "play", false, false, false];
    logEl.replaceChildren();
    startMatch();
  }
  function startMatch() {
    match = newMatch(Math.floor(Math.random() * 4));
    startRound();
  }
  function startRound() {
    epoch++;
    clearTimeout(botT); clearTimeout(nextT);
    rd = deal(match.first, Math.random);
    dealNo++;
    revealEl.hidden = true;
    note = "";
    log(logEl, `<b>${L("El", "Hand")} ${match.round}</b> · ${L("gösterge", "indicator")} ${tileName(rd.indicator, -9)} → okey ${kindName(rd.okey, -9)}`);
    publish();
    schedule();
  }
  function seen(s: number): Seen {
    return {
      to: s, me: s, d: dealNo, round: match.round, turn: rd.turn, phase: rd.phase, ind: rd.indicator, okey: rd.okey, pile: rd.pile.length,
      dis: rd.discards, cnt: rd.racks.map((r) => r.length), rack: rd.racks[s], sc: match.scores, showed: rd.showed,
      log: encodeLog(rd.log), hist: match.history, res: rd.result, over: match.scores.some((v) => v <= 0) && rd.phase === "over", bots: human.map((x) => !x), first: rd.first,
    };
  }
  function publish(quiet = false) {
    if (online && isHost) for (let s = 1; s < 4; s++) if (human[s]) party.sendState(seen(s));
    if (!quiet) receive(seen(viewSeat()));
  }
  function hostAct(s: number, x: Act): string {
    const before = rd.log.length;
    const err = act(rd, s, x);
    if (err) return err;
    const e = rd.log[rd.log.length - 1];
    if (rd.log.length > before) narrate(e);
    if (rd.phase === "over") {
      const ended = book(match, rd);
      if (ended && !online && mode === "play") {
        const me = match.scores[0], best = Math.max(...match.scores);
        bump("okey", me === best ? "w" : "l");
      }
    }
    publish();
    schedule();
    return "";
  }
  function schedule() {
    clearTimeout(botT);
    if (!isHost) return;
    if (rd.phase === "over") {
      const ep = epoch;
      const over = match.scores.some((v) => v <= 0);
      if (watching()) nextT = window.setTimeout(() => { if (ep === epoch && !host.closed) over ? startMatch() : startRound(); }, (over ? 7000 : 4500) * Math.max(SPEED, 0.5));
      return;
    }
    const s = rd.turn;
    if (human[s]) return;
    const ep = epoch;
    const delay = rd.phase === "draw" ? 650 : 750;
    botT = window.setTimeout(() => {
      if (ep !== epoch || host.closed || !isHost || rd.turn !== s || human[s]) return;
      const at = rd.log.length;
      think<Act>("okey.bot", { r: rd, s, level: botLevel() }).promise.then((a) => {
        // the table may have moved on meanwhile (new hand, a player came back)
        if (ep !== epoch || host.closed || !isHost || rd.turn !== s || human[s] || rd.log.length !== at) return;
        if (hostAct(s, a)) hostAct(s, botAct(rd, s, botLevel()) as Act);
      }).catch(() => {});
    }, (watching() ? delay * 0.7 : delay) * SPEED);
  }
  /** Sounds and the log line for an event (on every screen). */
  function narrate(e: Ev) {
    const who = nameOf(e.s);
    const ok = cur?.okey ?? rd.okey;
    if (e.t === "pile") { sfx.flip(); }
    else if (e.t === "take") { sfx.shift(); log(logEl, `<b>${esc(who)}</b> ${L("soldaki taşı aldı", "took the left discard")}: ${chip(kindOf(e.k), ok)}`); }
    else if (e.t === "drop") { sfx.move(); log(logEl, `<b>${esc(who)}</b> ${L("attı", "threw")} ${chip(kindOf(e.k), ok)}`); }
    else if (e.t === "show") { sfx.point(); log(logEl, `<b>${esc(who)}</b> ${L("göstergeyi gösterdi: herkes 1 puan kaybeder", "showed the indicator: everyone else loses 1")}`); }
    else if (e.t === "end") log(logEl, `<b>${esc(who)} ${L("bitirdi", "finished")}</b>${e.okey ? " · " + L("okey atarak", "throwing the okey") : ""}${e.win === "pairs" ? " · " + L("çift", "pairs") : ""}`);
  }

  // ----- guest / everyone: show a seat's view
  function send(x: Act) {
    if (!cur || watching()) return;
    if (!online || isHost) {
      const err = hostAct(viewSeat(), x);
      if (err) flash(err);
    } else party.sendInput(x);
  }
  function tryFinish(t: Tile) {
    if (!cur || cur.turn !== cur.me || cur.phase !== "discard") return;
    if (!finishes(cur.rack, cur.okey).some((f) => f.tile === t)) { flash("nowin"); return; }
    send({ a: "finish", t });
  }
  function flash(err: string) {
    const msg: Record<string, string> = {
      nowin: L("Bu taşı atınca kalan 14 taş dizilmiyor: el bitmiyor.", "Throwing this tile doesn't leave a winning 14: no finish."),
      phase: L("Önce taş çek ya da al.", "Draw or take a tile first."),
      turn: L("Sıra sende değil.", "It isn't your turn."),
      noleft: L("Solunda atılmış taş yok.", "Nothing to take on your left."),
    };
    note = msg[err] ?? "";
    if (note) { sfx.lose(); paintMsg(); setTimeout(() => { note = ""; paintMsg(); }, 2600); }
  }
  let lastLogLen = 0;
  function receive(s: Seen) {
    const prev = cur;
    cur = s;
    // guests narrate new events from the log
    if (online && !isHost) {
      const evs = decodeLog(s.log, s.res);
      if (!prev || prev.d !== s.d) lastLogLen = 0;
      if (!prev || prev.d !== s.d) log(logEl, `<b>${L("El", "Hand")} ${s.round}</b> · okey ${kindName(s.okey, -9)}`);
      for (let i = lastLogLen; i < evs.length; i++) narrate(evs[i]);
      lastLogLen = evs.length;
    }
    syncRack(s);
    if (sel >= 0 && !s.rack.includes(sel)) sel = -1;
    if (!dragging) paint();
    if (s.phase !== "over") revealShown = -1;
    if (s.res && s.phase === "over" && revealShown !== s.d) {
      revealShown = s.d;
      if (s.res.winner >= 0 && !watching()) s.res.winner === s.me ? sfx.win() : sfx.lose();
      else sfx.draw();
      setTimeout(() => { if (cur?.d === s.d && cur.phase === "over") reveal(); }, 900);
    }
    if (s.phase !== "over") revealEl.hidden = true;
  }

  // ----- the rack
  function syncRack(s: Seen) {
    if (rackRound !== s.d) {
      rackRound = s.d;
      slots = new Array(SLOTS).fill(-1);
      sel = -1; fresh = -1;
      layout(s.rack, "run", s.okey);
      return;
    }
    const inRack = new Set(s.rack);
    slots = slots.map((t) => (inRack.has(t) ? t : -1));
    const have = new Set(slots.filter((t) => t >= 0));
    for (const t of s.rack) {
      if (have.has(t)) continue;
      let at = pendingSlot >= 0 && slots[pendingSlot] < 0 ? pendingSlot : -1;
      if (at < 0) {
        let last = -1;
        for (let i = 0; i < SLOTS; i++) if (slots[i] >= 0) last = i;
        for (let i = last + 1; i < SLOTS; i++) if (slots[i] < 0) { at = i; break; }
        if (at < 0) at = slots.indexOf(-1);
      }
      slots[at] = t;
      fresh = t;
    }
    pendingSlot = -1;
  }
  /** Lays tiles out in groups with a gap between, keeping a group on one row when it can. */
  function layout(tiles: Tile[], how: "run" | "pairs", okey: number) {
    let groups: Tile[][], rest: Tile[];
    if (how === "run") { const a = arrange(tiles, okey); groups = a.melds; rest = a.rest; }
    else { const a = arrangePairs(tiles, okey); groups = a.pairs; rest = a.rest; }
    // leftovers: split into runs of neighbours so near-melds sit together
    const restGroups: Tile[][] = [];
    for (const t of sortTiles(rest, okey)) {
      const g = restGroups[restGroups.length - 1];
      const f = faceOf(t, okey), pf = g ? faceOf(g[g.length - 1], okey) : -9;
      if (g && f >= 0 && pf >= 0 && colorOf(f) === colorOf(pf) && f - pf <= 2 && how === "run") g.push(t);
      else restGroups.push([t]);
    }
    const out = new Array(SLOTS).fill(-1);
    let row = 0, x = 0;
    const put = (g: Tile[], gap: boolean) => {
      if (x + g.length > ROW && row === 0 && g.length <= ROW) { row = 1; x = 0; }
      for (const t of g) { if (x >= ROW) { if (row === 1) return false; row = 1; x = 0; } out[row * ROW + x++] = t; }
      if (gap && x < ROW) x++;
      return true;
    };
    let ok = true;
    for (const g of groups) ok = put(g, true) && ok;
    for (const g of restGroups) ok = put(g, how === "pairs" || g.length > 1) && ok;
    if (!ok || out.filter((t) => t >= 0).length !== tiles.length) {
      // too many gaps: fall back to one line
      const flat = [...groups.flat(), ...restGroups.flat()];
      out.fill(-1);
      flat.forEach((t, i) => (out[i] = t));
    }
    slots = out;
  }
  function sortRack(how: "run" | "pairs") {
    if (!cur) return;
    layout(cur.rack, how, cur.okey);
    sfx.shift();
    paint();
  }
  function moveTo(t: Tile, idx: number) {
    const from = slots.indexOf(t);
    if (from < 0 || from === idx) return;
    slots[from] = -1;
    if (slots[idx] >= 0) {
      // push neighbours toward the nearest gap (same row first)
      const r = Math.floor(idx / ROW);
      let e = -1, best = 99;
      for (let i = r * ROW; i < r * ROW + ROW; i++) if (slots[i] < 0 && Math.abs(i - idx) < best) { best = Math.abs(i - idx); e = i; }
      if (e < 0) for (let i = 0; i < SLOTS; i++) if (slots[i] < 0 && Math.abs(i - idx) < best) { best = Math.abs(i - idx); e = i; }
      if (e > idx) for (let i = e; i > idx; i--) slots[i] = slots[i - 1];
      else for (let i = e; i < idx; i++) slots[i] = slots[i + 1];
    }
    slots[idx] = t;
    sfx.shift();
  }

  // ----- drag and tap
  type Drag = { kind: "tile"; t: Tile } | { kind: "pile" } | { kind: "left" };
  let dr: { d: Drag; x: number; y: number; id: number; ghost: HTMLElement | null; src: HTMLElement } | null = null;
  function hit(x: number, y: number): { slot?: number; drop?: string } {
    const el = document.elementFromPoint(x, y) as HTMLElement | null;
    if (!el) return {};
    const s = el.closest<HTMLElement>("[data-slot]");
    if (s) return { slot: Number(s.dataset.slot) };
    const d = el.closest<HTMLElement>("[data-drop]");
    if (d) return { drop: d.dataset.drop };
    return {};
  }
  function down(e: PointerEvent, d: Drag, src: HTMLElement) {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    dr = { d, x: e.clientX, y: e.clientY, id: e.pointerId, ghost: null, src };
    try { src.setPointerCapture(e.pointerId); } catch { /* ignore */ }
  }
  function move(e: PointerEvent) {
    if (!dr || e.pointerId !== dr.id) return;
    if (!dr.ghost) {
      if (Math.hypot(e.clientX - dr.x, e.clientY - dr.y) < 7) return;
      if (dr.d.kind !== "tile" && !myDraw()) return;
      dragging = true;
      const g = dr.d.kind === "tile" ? tileEl(dr.d.t, cur!.okey, "ghost") : dr.d.kind === "left" ? tileEl(topLeft(), cur!.okey, "ghost") : tileEl(-1, 0, "ghost");
      const r = dr.src.getBoundingClientRect();
      g.style.width = r.width + "px"; g.style.height = r.height + "px";
      document.body.append(g);
      dr.ghost = g;
      if (dr.d.kind === "tile") dr.src.classList.add("lift");
      col.classList.add("ok-dragging");
    }
    dr.ghost.style.transform = `translate(${e.clientX - dr.ghost.offsetWidth / 2}px, ${e.clientY - dr.ghost.offsetHeight * 0.7}px) rotate(-3deg)`;
    const t = hit(e.clientX, e.clientY);
    rackEl.querySelectorAll(".ok-slot.over").forEach((x) => x.classList.remove("over"));
    col.querySelectorAll("[data-drop].over").forEach((x) => x.classList.remove("over"));
    if (t.slot !== undefined) rackEl.querySelector(`[data-slot="${t.slot}"]`)?.classList.add("over");
    if (t.drop) col.querySelector(`[data-drop="${t.drop}"]`)?.classList.add("over");
  }
  function up(e: PointerEvent) {
    if (!dr || e.pointerId !== dr.id) return;
    const d = dr;
    dr = null;
    const wasDrag = !!d.ghost;
    d.ghost?.remove();
    col.classList.remove("ok-dragging");
    dragging = false;
    if (!wasDrag) { tap(d.d); return; }
    const t = hit(e.clientX, e.clientY);
    if (d.d.kind === "tile") {
      if (t.slot !== undefined) moveTo(d.d.t, t.slot);
      else if (t.drop === "drop") { if (myDiscard()) send({ a: "drop", t: d.d.t }); }
      else if (t.drop === "finish") tryFinish(d.d.t);
    } else if (t.slot !== undefined && myDraw()) {
      pendingSlot = slots[t.slot] < 0 ? t.slot : -1;
      send({ a: d.d.kind === "pile" ? "pile" : "left" });
    }
    paint();
  }
  function cancelDrag() { if (dr) { dr.ghost?.remove(); dr = null; dragging = false; col.classList.remove("ok-dragging"); paint(); } }
  host.on("pointermove", move);
  host.on("pointerup", up);
  host.on("pointercancel", () => cancelDrag());
  host.on("keydown", (e) => {
    if (!cur || (e.target as HTMLElement)?.tagName === "INPUT") return;
    if (e.key === "Escape") { sel = -1; paint(); }
  });
  function tap(d: Drag) {
    if (!cur) return;
    if (d.kind === "pile") { if (myDraw()) send({ a: "pile" }); return; }
    if (d.kind === "left") { if (myDraw()) send({ a: "left" }); return; }
    sfx.click();
    sel = sel === d.t ? -1 : d.t;
    paint();
  }
  const myDraw = () => !!cur && !watching() && cur.turn === cur.me && cur.phase === "draw";
  const myDiscard = () => !!cur && !watching() && cur.turn === cur.me && cur.phase === "discard";
  const topLeft = (): Tile => { const d = cur!.dis[leftOf(cur!.me)]; return d.length ? d[d.length - 1] : -1; };

  pileEl.addEventListener("pointerdown", (e) => down(e, { kind: "pile" }, pileEl));

  // ----- painting
  const rel = (s: number) => (s - (cur?.me ?? 0) + 4) % 4; // 0 me, 1 right, 2 top, 3 left
  function nameOf(s: number): string {
    const me = cur?.me ?? viewSeat();
    if (s === me && !watching()) return L("Sen", "You");
    const bots = cur?.bots ?? human.map((x) => !x);
    if (online) return bots[s] ? `Bot ${s + 1}` : s === 0 ? L("Oda sahibi", "Host") : L(`Oyuncu ${s + 1}`, `Player ${s + 1}`);
    return `Bot ${s + 1}`;
  }
  function paint() {
    if (!cur) return;
    const s = cur;
    // rivals and corners
    for (let seat = 0; seat < 4; seat++) {
      const r = rel(seat);
      const o = oppEls[r];
      o.className = "ok-opp p" + r + (s.turn === seat && s.phase !== "over" ? " on" : "") + (seat === s.me ? " me" : "");
      o.style.setProperty("--c", SEAT_COL[seat]);
      const thinking = s.turn === seat && s.phase !== "over" && s.bots[seat];
      if (r === 0) o.replaceChildren();
      else o.replaceChildren(
        h("i", { class: "ok-av" }, String(seat + 1)),
        h("div", { class: "ok-who" }, h("b", {}, nameOf(seat)), h("small", {}, `${s.sc[seat]} ${L("puan", "pts")}`)),
        h("div", { class: "ok-hand" }, ...Array.from({ length: Math.min(s.cnt[seat], 15) }, () => h("i", {}))),
        thinking ? h("span", { class: "ok-dots" }, h("i", {}), h("i", {}), h("i", {})) : "");
      // the discard pile of `seat` sits at its right-hand corner
      const cEl = cornerEls[r];
      const pile = s.dis[seat];
      const top = pile.length ? pile[pile.length - 1] : -1;
      const takeable = r === 3 && myDraw() && top >= 0;
      const dropZone = r === 0;
      cEl.className = "ok-dp k" + r + (takeable ? " can" : "") + (dropZone && myDiscard() ? " drop" : "");
      cEl.style.setProperty("--c", SEAT_COL[seat]);
      if (dropZone) cEl.setAttribute("data-drop", "drop"); else cEl.removeAttribute("data-drop");
      const under = pile.length > 1 ? tileEl(pile[pile.length - 2], s.okey, "under") : null;
      const topEl = top >= 0 ? tileEl(top, s.okey, "top") : h("div", { class: "ok-t empty" });
      const lbl = r === 3 ? (takeable ? L("AL", "TAKE") : "") : r === 0 ? (myDiscard() ? L("AT", "THROW") : "") : "";
      cEl.replaceChildren(h("div", { class: "ok-dpst" }, under ?? "", topEl), h("small", {}, pile.length ? `${pile.length}` : ""), lbl ? h("em", {}, lbl) : "");
      cEl.title = `${nameOf(seat)}: ${L("attıkları", "discards")}`;
      if (r === 3) {
        cEl.onpointerdown = (e) => { if (top >= 0) down(e, { kind: "left" }, cEl); };
      } else if (r === 0) {
        cEl.onpointerdown = null;
        cEl.onclick = () => { if (sel >= 0 && myDiscard()) send({ a: "drop", t: sel }); };
      } else cEl.onpointerdown = null;
    }
    // centre
    pileEl.className = "ok-pile" + (myDraw() ? " can" : "");
    pileEl.replaceChildren(h("span", { class: "ok-stack" }, tileEl(-1, 0), tileEl(-1, 0), tileEl(-1, 0)), h("small", {}, String(s.pile)));
    indEl.replaceChildren(tileEl(s.ind, -9, "ind"), h("small", {}, L("gösterge", "indicator")), h("span", { class: "ok-okey" }, "okey ", h("span", { html: chip(s.okey, -9) })));
    finEl.className = "ok-fin" + (myDiscard() ? " on" : "");
    finEl.onclick = () => { if (sel >= 0) tryFinish(sel); };
    paintMsg();
    paintRack();
    // buttons
    const show = !watching() && s.phase !== "over" && canShowSeen(s) >= 0;
    btnShow.hidden = !show;
    btnDrop.disabled = !(myDiscard() && sel >= 0);
    btnFin.disabled = !(myDiscard() && sel >= 0);
    btnRun.disabled = btnPair.disabled = !s.rack.length;
    sidePanel.buttons([
      { icon: IC.runs, label: L("Seri diz", "Runs"), onclick: () => sortRack("run"), off: !s.rack.length },
      { icon: IC.pairs, label: L("Çift diz", "Pairs"), onclick: () => sortRack("pairs"), off: !s.rack.length },
      ...(show ? [{ icon: IC.show, label: L("Göster", "Show"), onclick: () => send({ a: "show" }), on: true }] : []),
      { icon: IC.drop, label: L("At", "Throw"), onclick: () => { if (sel >= 0) send({ a: "drop", t: sel }); }, off: !(myDiscard() && sel >= 0) },
      { icon: IC.fin, label: L("Bitir", "Finish"), onclick: () => { if (sel >= 0) tryFinish(sel); }, off: !(myDiscard() && sel >= 0) },
      { icon: IC.plus, label: L("Yeni maç", "New"), onclick: () => { if (!online) solo(); else if (isHost) startMatch(); }, off: online && !isHost },
    ]);
    status();
    paintConsole();
  }
  function canShowSeen(s: Seen): Tile {
    if (s.showed >= 0 || s.turn !== s.me || s.phase === "over") return -1;
    const evs = decodeLog(s.log, s.res);
    if (evs.some((e) => e.s === s.me && e.t === "drop")) return -1;
    return s.rack.find((t) => kindOf(t) === kindOf(s.ind)) ?? -1;
  }
  function paintMsg() {
    if (!cur) return;
    const s = cur;
    let m = "";
    if (note) m = note;
    else if (s.phase === "over") m = s.res && s.res.winner >= 0 ? `${nameOf(s.res.winner)} ${L("bitirdi", "finished")}` : L("Taş bitti: el berabere", "The pile ran out: no score");
    else if (watching()) m = `${nameOf(s.turn)} ${s.phase === "draw" ? L("çekiyor", "draws") : L("atıyor", "throws")}`;
    else if (s.turn === s.me) m = s.phase === "draw" ? L("Ortadan çek ya da soldakini al", "Draw from the middle or take from the left") : L("Bir taş at: sağ alta sürükle", "Throw a tile: drag it bottom right");
    else m = `${nameOf(s.turn)} ${L("oynuyor", "is playing")}`;
    msgEl.className = "ok-msg" + (note ? " bad" : s.turn === s.me && s.phase !== "over" && !watching() ? " mine" : "");
    msgEl.textContent = m;
  }
  let rackKey = "";
  function paintRack() {
    if (!cur) return;
    const s = cur;
    const key = [slots.join(","), sel, fresh, s.okey, watching()].join("|");
    if (key === rackKey) return;
    rackKey = key;
    rackEl.replaceChildren(...[0, 1].map((r) => h("div", { class: "ok-row" }, ...Array.from({ length: ROW }, (_, i) => {
      const idx = r * ROW + i;
      const t = slots[idx];
      const slot = h("div", { class: "ok-slot", "data-slot": idx });
      if (t >= 0) {
        const el = tileEl(t, s.okey, (t === sel ? "sel " : "") + (t === fresh ? "fresh" : ""));
        el.setAttribute("role", "button");
        el.setAttribute("tabindex", "0");
        el.setAttribute("aria-label", tileName(t, s.okey));
        el.addEventListener("pointerdown", (e) => down(e, { kind: "tile", t }, el));
        el.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); tap({ kind: "tile", t }); } });
        slot.append(el);
      }
      return slot;
    }))));
    rackEl.classList.toggle("watch", watching());
  }
  function status() {
    if (!cur) return;
    const s = cur;
    if (s.phase === "over") {
      const r = s.res!;
      const txt = r.winner < 0 ? L("Taş bitti, el berabere", "Pile ran out, no score") : `${nameOf(r.winner)} ${L("bitirdi", "finished")}`;
      host.status(txt + (s.over ? " · " + L("maç bitti", "match over") : ""), r.winner === s.me && !watching() ? "good" : r.winner >= 0 && !watching() ? "bad" : "");
      return;
    }
    if (watching()) { host.status(`${nameOf(s.turn)} ${L("oynuyor", "to play")} · ${L("ortada", "pile")} ${s.pile}`); return; }
    if (s.turn === s.me) host.status(s.phase === "draw" ? L("Sıra sende: taş çek ya da al", "Your turn: draw or take") : L("Sıra sende: bir taş at", "Your turn: throw a tile"), "warn");
    else host.status(`<span class="spin"></span> ${esc(nameOf(s.turn))} ${L("oynuyor", "is playing")}`);
  }

  // ----- the console: your waits, discard danger, the rivals
  let conKey = "";
  function know(s: Seen): Knowledge {
    return { me: s.me, rack: s.rack.slice(), okey: s.okey, indicator: s.ind, discards: s.dis, counts: s.cnt, pile: s.pile, log: decodeLog(s.log, s.res), phase: s.phase, turn: s.turn };
  }
  function paintConsole() {
    if (!cur) return;
    const s = cur;
    const key = JSON.stringify([s.d, s.rack.length, s.log.length, s.phase, s.turn, s.rack]);
    if (key === conKey) return;
    conKey = key;
    paintScores();
    if (!s.rack.length) {
      waitEl.innerHTML = dangerEl.innerHTML = `<div class="hint">${L("Masa bekleniyor…", "Waiting for the table…")}</div>`;
      return;
    }
    const seq = ++coachSeq;
    think<Coach>("okey.coach", { k: know(s) }).promise.then((c) => { if (seq === coachSeq && !host.closed) renderCoach(s, c); }).catch(() => {});
  }
  let coachSeq = 0;
  function renderCoach(s: Seen, c: Coach) {
    const who = watching() ? `Bot ${s.me + 1}` : "";
    let advice = "";
    if (c.finish) advice = `<div class="ok-adv good">${who ? esc(who) + ": " : ""}${L("Bitirebilirsin", "You can finish")}: ${chip(kindOf(c.finish.tile), s.okey)} ${L("taşını ortaya at", "to the middle")}${kindOf(c.finish.tile) === s.okey ? " · " + L("okey atarak: çift puan", "with the okey: double") : ""}${c.finish.kind === "pairs" ? " · " + L("çift: çift puan", "pairs: double") : ""}</div>`;
    else if (c.throwTile >= 0) advice = `<div class="ok-adv">${who ? esc(who) + ": " : ""}${L("Yapay zekâ şunu atardı", "The AI would throw")} ${chip(kindOf(c.throwTile), s.okey)}</div>`;
    else if (c.draw && c.draw.tile >= 0) advice = `<div class="ok-adv">${c.draw.take ? L("Soldaki taşı al", "Take the left discard") : L("Ortadan çek", "Draw from the pile")}: ${chip(kindOf(c.draw.tile), s.okey)} ${c.draw.take ? L("elini güçlendiriyor", "improves your hand") : L("yeterince işe yaramıyor", "doesn't help enough")}</div>`;
    const seatShort = (q: number) => (q === s.me ? "" : nameOf(q));
    waitEl.innerHTML = advice + `<div class="ok-cov"><b>${c.cov}</b>/14 ${L("taş dizili", "tiles in melds")} · ${c.pairs} ${L("çift", "pairs")}${s.rack.length === 15 && !c.finish ? " · " + L("önerilen atıştan sonra", "after the suggested throw") : ""}</div>` +
      (c.waits.length ? `<div class="ok-waits">${c.waits.map((w) => {
        const others = [0, 1, 2, 3].filter((q) => q !== s.me).map((q) => ({ q, p: w.where[q] })).sort((a, b) => b.p - a.p)[0];
        return `<div class="ok-w${w.win ? " win" : ""}">${chip(w.kind, s.okey)}<em>${w.win ? L("bitirir", "wins") : "+" + w.gain}</em><i><u style="width:${Math.round(w.pPile * 100)}%"></u></i><b>${Math.round(w.pPile * 100)}%</b><small>${w.copies}× ${L("görünmüyor", "unseen")}${others && others.p > 0.25 ? " · " + esc(seatShort(others.q)) + " " + Math.round(others.p * 100) + "%" : ""}</small></div>`;
      }).join("")}</div><div class="hint">${L("Yüzde: taşın en az bir kopyasının hâlâ ortadaki destede olma ihtimali. Altında: en büyük ihtimalle kimde olduğu.", "Percent: chance at least one copy is still in the pile. Below: who most likely holds one.")}</div>`
        : `<div class="hint">${L("Elini büyütecek taş kalmadı gibi.", "No tile left seems to improve this hand.")}</div>`);
    // danger: for each tile I could throw, the chance the next player can use it
    const items: { label: string; value: number; hot?: boolean }[] = c.danger.map((d) => ({ label: kindName(d.kind, s.okey), value: d.value }));
    items.slice(0, 3).forEach((x) => (x.hot = x.value > 0.25));
    dangerEl.innerHTML = `<p class="ok-p">${L(`Attığın taşı sağındaki <b>${esc(nameOf(c.next))}</b> alabilir. Her taş için onun işine yarama ihtimali:`, `Your discard goes to <b>${esc(nameOf(c.next))}</b> on your right. For each tile, the chance it helps them:`)}</p>` + bars(items, "wide ok-dbars");
    rivalsEl.innerHTML = c.reads.map((r) => {
      const g = r.guesses.map((x) => x.kind === "run" ? `${colorName(x.label[0])} ${x.label[1]}–${x.label[2] > 13 ? 1 : x.label[2]}` : L(`${x.label[1]}'ler`, `${x.label[1]}s`)).join(", ");
      return `<div class="ok-rv" style="--c:${SEAT_COL[r.seat]}"><b>${esc(nameOf(r.seat))}</b><span>${g ? L("topluyor gibi: ", "seems to collect: ") + esc(g) : L("henüz iz yok", "no clue yet")}</span>${r.held.length ? `<span class="ok-held">${L("yerden aldıkları", "picked up")}: ${r.held.map((t) => chip(kindOf(t), s.okey)).join("")}</span>` : ""}</div>`;
    }).join("") + `<div class="hint">${L("Kim neyi aldı, neyi attı, neyi geçti: bunlardan her taşın kimde olabileceğini tahmin eder.", "Who took, threw or passed what: from that it estimates where every unseen tile is.")}</div>`;
  }
  function paintScores() {
    if (!cur) return;
    const s = cur;
    const head = `<tr><th></th>${[0, 1, 2, 3].map((q) => `<th style="color:${SEAT_COL[q]}">${esc(nameOf(q))}</th>`).join("")}</tr>`;
    let run = [START_POINTS, START_POINTS, START_POINTS, START_POINTS];
    const rows = s.hist.map((hh, i) => {
      run = run.map((v, q) => v - hh.loss[q]);
      return `<tr><td>${i + 1}${hh.okey ? "★" : ""}${hh.kind === "pairs" ? "∥" : ""}</td>${run.map((v, q) => `<td class="${hh.winner === q ? "w" : ""}">${v}${hh.loss[q] ? `<small>−${hh.loss[q]}</small>` : ""}</td>`).join("")}</tr>`;
    }).join("");
    scoreEl.innerHTML = `<table class="ok-sc">${head}<tr><td>0</td>${[0, 1, 2, 3].map(() => `<td>${START_POINTS}</td>`).join("")}</tr>${rows}</table>` +
      `<p class="ok-p">${L("Herkes 20 puanla başlar. El bitince diğerleri 2 puan kaybeder; okey atarak ya da çift ile bitirmek 4, ikisi birden 8 puan. İlk turda göstergenin eşini gösteren herkese 1 puan kaybettirir. Biri 0'a düşünce maç biter, en yüksek puanlı kazanır.",
        "Everyone starts with 20. When a hand is won the others lose 2; finishing by throwing the okey, or with seven pairs, costs them 4, both at once 8. Showing the indicator's twin on your first turn costs everyone else 1. The match ends when someone hits 0; the highest score wins.")}</p>`;
  }

  // ----- end of hand: reveal every rack, arranged, and the score
  function reveal() {
    if (!cur || !cur.res) return;
    const s = cur, r = s.res!;
    const sl = s.showed >= 0 ? [0, 1, 2, 3].map((q) => (q !== s.showed ? 1 : 0)) : [0, 0, 0, 0];
    const title = r.winner < 0 ? L("Taş bitti: el berabere", "The pile ran out: no score")
      : r.winner === s.me && !watching() ? L("Bitirdin!", "You finished!") : `${nameOf(r.winner)} ${L("bitirdi", "finished")}`;
    const extra = r.winner >= 0 ? [r.okeyDiscard ? L("okey atarak", "throwing the okey") : "", r.kind === "pairs" ? L("çift ile", "with seven pairs") : ""].filter(Boolean).join(" · ") : "";
    const order = [r.winner >= 0 ? r.winner : s.me, ...[0, 1, 2, 3].filter((q) => q !== (r.winner >= 0 ? r.winner : s.me))];
    const rackRow = (q: number) => {
      const a = arrange(r.racks[q], s.okey);
      return h("div", { class: "ok-rr" + (q === r.winner ? " win" : ""), style: `--c:${SEAT_COL[q]}` },
        h("div", { class: "ok-rrh" }, h("b", {}, nameOf(q)),
          h("small", {}, r.winner < 0 ? `${a.cov}/${r.racks[q].length}` : q === r.winner ? L("kazandı", "won") : `−${r.loss[q] + sl[q]}`),
          h("span", {}, `${s.sc[q]} ${L("puan", "pts")}`)),
        h("div", { class: "ok-rrt" }, ...a.melds.map((m) => h("span", { class: "ok-grp" }, ...m.map((t) => tileEl(t, s.okey, "mini")))),
          a.rest.length ? h("span", { class: "ok-grp rest" }, ...a.rest.map((t) => tileEl(t, s.okey, "mini"))) : "",
          q === r.winner && r.finishTile >= 0 ? h("span", { class: "ok-grp fin" }, tileEl(r.finishTile, s.okey, "mini")) : ""));
    };
    const canNext = !online || isHost;
    const best = Math.max(...s.sc);
    const champs = [0, 1, 2, 3].filter((q) => s.sc[q] === best);
    const acts = h("div", { class: "ok-enda" },
      canNext ? h("button", { class: "btn pri", onclick: () => { revealEl.hidden = true; s.over ? startMatch() : startRound(); } }, s.over ? L("Yeni maç", "New match") : L("Sonraki el", "Next hand"))
        : h("span", { class: "hint" }, L("Oda sahibi sonraki eli başlatacak…", "The host starts the next hand…")),
      h("button", { class: "btn", onclick: () => { revealEl.hidden = true; peek.hidden = false; } }, L("Masaya bak", "Look at the table")));
    revealEl.replaceChildren(h("div", { class: "ok-endbox" },
      h("b", { class: "ok-endt" }, title),
      extra ? h("p", { class: "ok-ends" }, extra) : "",
      s.showed >= 0 ? h("p", { class: "ok-ends" }, `${nameOf(s.showed)} ${L("göstergeyi gösterdi: diğerleri 1 puan kaybetti", "showed the indicator: the others lost 1")}`) : "",
      s.over ? h("p", { class: "ok-ends champ" }, L("Maç bitti · kazanan: ", "Match over · winner: ") + champs.map(nameOf).join(", ")) : "",
      h("div", { class: "ok-racks" }, ...order.map(rackRow)),
      acts));
    revealEl.className = "ok-end" + (r.winner === s.me && !watching() ? " good" : "");
    revealEl.hidden = false;
    peek.hidden = true;
  }

  // ----- sizes: the tile width follows the room on the screen
  function size() {
    const w = playEl.clientWidth || col.clientWidth || 360;
    const fitH = parseFloat(col.style.getPropertyValue("--fit")) || window.innerHeight;
    const land = col.classList.contains("k-land");
    // rack: 13 slots per row, tile height = 1.36 × width
    let tw = Math.floor((w - 20) / ROW) - 2;
    const maxByH = land ? (fitH - 24) * 0.36 / (2 * 1.36) : (fitH - 60) * 0.34 / (2 * 1.36);
    tw = Math.max(22, Math.min(54, tw, Math.floor(maxByH)));
    const tt = land ? Math.max(24, Math.round(tw * 0.74)) : Math.min(60, Math.round(tw * (w < 500 ? 1.3 : 1.12)));
    col.style.setProperty("--tw", tw + "px");
    col.style.setProperty("--tt", tt + "px");
  }
  host.on("resize", () => requestAnimationFrame(size));
  const ro = typeof ResizeObserver === "function" ? new ResizeObserver(() => size()) : null;
  ro?.observe(col);
  host.onExit(() => ro?.disconnect());
  size();
  setTimeout(size, 150);

  if (!party.active) solo();
}
