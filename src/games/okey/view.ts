// Okey: a table seen from your seat. Your rack (istaka) at the bottom, the three rivals around the felt,
// each player's discards at the corner to their right, the pile and the indicator in the middle.
import { h, segmented, esc } from "../../core/dom";
import { L } from "../../core/i18n";
import { partyPanel, type SeatInfo } from "../../core/party";
import type { Host } from "../../core/shell";
import { sfx } from "../../core/sfx";
import { okeyS } from "./sound";
import { bump, load, save } from "../../core/store";
import { bars, log } from "../../core/viz";
import { fit, howTo, side } from "../chess/kit";
import { think } from "../../core/ai";
import { botAct, type Coach, type Knowledge, type Level } from "./ai";
import { Clock, Tips, choiceRow, fly, holdUntil, immersive, rectOf, sheet, stats } from "./tablekit";
import {
  act, arrange, arrangePairs, book, colorOf, deal, faceOf, finishes, kindOf, leftOf, newMatch,
  sortTiles, START_POINTS, type Act, type Ev, type Match, type Phase, type Result, type Round, type Tile,
} from "./engine";
import "./okey.css";
import { IC, SEAT_COL, chip, colorName, kindName, tileEl, tileName } from "./ui";
import { mount101, type Variant } from "./view101";

type Mode = "play" | "watch";
const ROW = 12, SLOTS = ROW * 2;
/** ?hizli in the address makes the bots play at once (for testing). */
const SPEED = /[?&]hizli\b/.test(location.search) ? 0.04 : 1;

/** What one seat sees (also the online message for that seat). */
interface Seen {
  to: number; me: number; d: number; round: number; turn: number; phase: Phase; ind: Tile; okey: number;
  pile: number; dis: Tile[][]; cnt: number[]; rack: Tile[]; sc: number[]; showed: number;
  log: number[][]; hist: Match["history"]; res: Result | null; over: boolean; bots: boolean[]; first: number;
  /** starting points of the match (older hosts leave it out: 20) */
  st?: number;
}
/** Your records, kept on this device. */
const REC = stats("okey.stats", { played: 0, won: 0, hands: 0, handsWon: 0, okeyWins: 0, pairsWins: 0, streak: 0, bestStreak: 0, fastest: 0 });
const EV_CODE = { pile: 0, take: 1, drop: 2, show: 3, end: 4 } as const;
function encodeLog(log: Ev[]): number[][] {
  return log.map((e) => [e.s, EV_CODE[e.t], e.t === "pile" ? e.left : e.k]);
}
function decodeLog(l: number[][], res: Result | null): Ev[] {
  return l.map(([s, c, k]) => c === 0 ? { s, t: "pile", left: k } : c === 1 ? { s, t: "take", k } : c === 2 ? { s, t: "drop", k } : c === 3 ? { s, t: "show", k }
    : { s, t: "end", k, win: res?.kind ?? "run", okey: !!res?.okeyDiscard });
}

// ----- which table: Okey or 101 (chosen on first visit, remembered, changeable in the table settings).
// In an online room the host's choice wins: a guest whose table doesn't match what the host sends switches over.
type Variant0 = "okey" | "101";
const ROOMV = "meydan.okey.room", RESTART = "meydan.okey.restart";
const roomV = (): Variant0 | null => { try { const v = sessionStorage.getItem(ROOMV); return v === "101" || v === "okey" ? v : null; } catch { return null; } };
const inRoom = (): boolean => {
  if (/[?&](oda|mod)=/.test(location.hash)) return true;
  try { const p = JSON.parse(sessionStorage.getItem("meydan.party") || "null") as { game?: string } | null; return !!p && p.game === "okey"; } catch { return false; }
};
const VR: Variant = {
  // reopen the game (the shell keeps an online room open across this, as for a language switch)
  remount() { window.dispatchEvent(new HashChangeEvent("hashchange")); },
  setVariant(v, restart) {
    save("okey.variant", v); VR.roomVariant(null);
    // the host of a live room: the new table restarts the match once the guests have reconnected
    if (restart) try { sessionStorage.setItem(RESTART, "1"); } catch { /* ignore */ }
    VR.remount();
  },
  resume(party) {
    let want = false;
    try { want = sessionStorage.getItem(RESTART) === "1"; sessionStorage.removeItem(RESTART); } catch { /* ignore */ }
    if (want) setTimeout(() => { if (party.isHost && !party.active) party.restart(); }, 2600);
  },
  roomVariant(v) { try { if (v) sessionStorage.setItem(ROOMV, v); else sessionStorage.removeItem(ROOMV); } catch { /* ignore */ } },
};

export function mount(host: Host): void {
  const pref = load<Variant0 | null>("okey.variant", null);
  const room = inRoom();
  if (!room) VR.roomVariant(null);
  const v = (room ? roomV() : null) ?? pref ?? (room ? "okey" : null);
  if (v === "101") { mount101(host, VR); return; }
  if (v === "okey") { mountOkey(host, VR); return; }
  chooser(host, (pick) => { save("okey.variant", pick); host.stage.replaceChildren(); if (pick === "101") mount101(host, VR); else mountOkey(host, VR); });
}

/** The first visit: two tables to pick from, on the felt. */
function chooser(host: Host, pick: (v: Variant0) => void): void {
  const tiles = (ts: number[], okey: number) => h("span", { class: "o1-art" }, ...ts.map((t) => tileEl(t, okey, "mini")));
  const card = (v: Variant0, art: HTMLElement, name: string, line: string, more: string) =>
    h("button", { class: "o1-card", type: "button", "data-v": v, onclick: () => { okeyS.warm(); okeyS.lift(); pick(v); } },
      art, h("b", {}, name), h("span", {}, line), h("small", {}, more));
  const box = h("div", { class: "o1-choose" },
    h("h2", {}, L("Hangi masaya oturuyorsun?", "Which table?")),
    h("div", { class: "o1-cards" },
      card("okey", tiles([kindAtT(1, 5), kindAtT(1, 6), kindAtT(1, 7), kindAtT(0, 9)], kindAtT(0, 9)), L("Okey", "Okey"),
        L("14 taş · hepsini per yap, son taşı ortaya at", "14 tiles · make them all melds, throw the last"), L("Gösterge, çift, 20 puandan geriye", "Indicator, seven pairs, count down from 20")),
      card("101", tiles([kindAtT(0, 13), kindAtT(1, 13), kindAtT(2, 13), kindAtT(3, 13)], -9), L("101 Okey", "101 Okey"),
        L("21 taş · 101 puanla el aç, masaya işle", "21 tiles · open with 101 points, lay off on the table"), L("El el puan, en düşük toplam kazanır", "Scored hand by hand, the lowest total wins"))),
    h("p", { class: "o1-chn" }, L("Seçimin hatırlanır; masa ayarlarından istediğin zaman değiştirebilirsin.", "Your choice is remembered; change it any time in the table settings.")));
  host.stage.append(h("div", { class: "ok-col o1-chcol" }, box));
  host.status(L("Bir masa seç", "Pick a table"));
}
const kindAtT = (c: number, n: number) => c * 13 + n - 1;

function mountOkey(host: Host, vr: Variant): void {
  let mode: Mode = load<Mode>("okey.mode", "play");
  let level: Level = load<Level>("okey.level", "normal");
  let startPts = load<number>("okey.len", 20);
  let timerSecs = load<number>("okey.timer", 0);
  // host / solo game
  let match: Match = newMatch(0, startPts);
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
  let lastCoach: Coach | null = null;
  let dealAnim = false;
  immersive(host, "ok-on");

  // ----- DOM
  const oppEls = [0, 1, 2, 3].map(() => h("div", { class: "ok-opp" }));
  const cornerEls = [0, 1, 2, 3].map(() => h("div", { class: "ok-dp" }));
  const pileEl = h("button", { class: "ok-pile", type: "button", "aria-label": L("Ortadan taş çek", "Draw from the pile") });
  const indEl = h("div", { class: "ok-ind" });
  const finEl = h("div", { class: "ok-fin", "data-drop": "finish", role: "button", "aria-label": L("Bitir: son taşı buraya at", "Finish: throw the last tile here") }, h("span", {}, L("BİTİR", "FINISH")));
  const turnEl = h("i", { class: "ok-turn", "aria-hidden": "true" });
  const centerEl = h("div", { class: "ok-center" }, turnEl, pileEl, indEl, finEl);
  const msgEl = h("div", { class: "ok-msg", role: "status" });
  const table = h("div", { class: "ok-table" },
    cornerEls[2], oppEls[2], cornerEls[1],
    oppEls[3], centerEl, oppEls[1],
    cornerEls[3], msgEl, cornerEls[0]);
  ["tl", "top", "tr", "left", "mid", "right", "bl", "bot", "br"].forEach((a, i) => (table.children[i] as HTMLElement).style.gridArea = a);
  const gearEl = h("button", { class: "ok-gear", type: "button", "aria-label": L("Masa ayarları", "Table settings"), title: L("Masa ayarları", "Table settings"), html: IC.gear, onclick: () => settings.open() });
  table.append(gearEl);
  const rackEl = h("div", { class: "ok-rack", role: "group", "aria-label": L("Istakan", "Your rack") });
  const clkEl = h("div", { class: "tb-clk", hidden: true }, h("i", {}));
  const rackWrap = h("div", { class: "ok-rackw" }, clkEl, rackEl);
  const btnRun = h("button", { class: "btn ok-b", type: "button", onclick: () => sortRack("run") }, L("Seri diz", "Sort runs"));
  const btnPair = h("button", { class: "btn ok-b", type: "button", onclick: () => sortRack("pairs") }, L("Çift diz", "Sort pairs"));
  const btnShow = h("button", { class: "btn ok-b ok-show", type: "button", onclick: () => send({ a: "show" }) }, L("Göstergeyi göster", "Show indicator"));
  const btnDrop = h("button", { class: "btn ok-b pri", type: "button", onclick: () => { if (sel >= 0) send({ a: "drop", t: sel }); } }, L("At", "Discard"));
  const btnFin = h("button", { class: "btn ok-b ok-finb", type: "button", onclick: () => { if (sel >= 0) tryFinish(sel); } }, L("Bitir", "Finish"));
  const btnSet = h("button", { class: "btn ok-b ok-setb", type: "button", "aria-label": L("Masa ayarları", "Table settings"), html: IC.gear, onclick: () => settings.open() });
  const actsEl = h("div", { class: "ok-acts" }, btnRun, btnPair, btnShow, h("span", { class: "ok-sp" }), btnSet, btnFin, btnDrop);
  const revealEl = h("div", { class: "ok-end", hidden: true });
  const playEl = h("div", { class: "ok-play" }, table, rackWrap, actsEl, revealEl);
  const col = h("div", { class: "ok-col" }, playEl);
  const peek = h("button", { class: "ok-peek", hidden: true, onclick: () => { peek.hidden = true; revealEl.hidden = false; } }, L("Sonuç", "Result"));
  playEl.append(peek);
  const tips = new Tips(table, "okey");
  const clock = new Clock((f, secs) => {
    clkEl.hidden = f < 0;
    clkEl.style.setProperty("--f", String(Math.max(0, f)));
    clkEl.classList.toggle("low", f >= 0 && secs <= 5);
  });
  host.onExit(() => clock.stop());

  host.stage.append(col);
  howTo(col, "okey", () => L("14 taşını serilere (aynı renk ardışık) ve perlere (aynı sayı, farklı renk) diz. Sıran gelince ortadan çek ya da soldakinin attığını al, sonra bir taş at. Hepsi dizilince son taşı ortaya at: bitir.",
    "Arrange your 14 tiles into runs (same colour, in a row) and sets (same number, different colours). On your turn draw from the pile or take your left neighbour's discard, then throw one. When all fit, throw the last tile to the middle: finish."), playEl);
  fit(host, col);
  col.addEventListener("click", (e) => { if ((e.target as HTMLElement).closest(".k-howx")) requestAnimationFrame(() => { size(); if (cur) guide(cur); }); });
  const sidePanel = side(host, col);

  // ----- controls (desktop and tablets; phones held sideways use the settings sheet)
  const newBtn = h("button", { class: "btn pri", "data-keep": true, onclick: () => newMatchNow() }, L("Yeni maç", "New match"));
  const modeSeg = segmented<Mode>([["play", L("Sen vs 3 bot", "You vs 3 bots")], ["watch", L("4 botu izle", "Watch 4 bots")]], mode, (m) => setMode(m));
  const levelSeg = segmented<Level>([["easy", L("Kolay", "Easy")], ["normal", L("Normal", "Normal")], ["hard", L("Zor", "Hard")]], level, (v) => setLevel(v));
  host.controls.append(modeSeg, levelSeg,
    h("button", { class: "btn", "data-keep": true, onclick: () => settings.open() }, L("Masa ayarları", "Table settings")), newBtn);
  sidePanel.buttons([]);
  function newMatchNow() { if (!online) solo(); else if (isHost) startMatch(); }
  function setMode(m: Mode) { mode = m; save("okey.mode", m); modeSeg.querySelectorAll("button").forEach((b) => b.classList.toggle("on", b.dataset.v === m)); if (!online) solo(); }
  function setLevel(v: Level) { level = v; save("okey.level", v); levelSeg.querySelectorAll("button").forEach((b) => b.classList.toggle("on", b.dataset.v === v)); }

  // ----- the settings sheet (over the table): match, bots, timer, tips, records
  const settings = sheet(playEl, () => L("Masa ayarları", "Table settings"), () => paintSettings());
  function paintSettings() {
    const r = REC.get();
    const lock = online && !isHost;
    settings.body.replaceChildren(
      lock ? h("p", { class: "tb-rn" }, L("Çevrim içi odada maç ayarlarını oda sahibi seçer.", "In an online room the host picks the match settings.")) : "",
      !lock ? choiceRow<"okey" | "101">(L("Oyun", "Game"), [["okey", L("Okey", "Okey")], ["101", L("101 Okey", "101 Okey")]], "okey", (v) => { if (v !== "okey") { settings.close(); vr.setVariant(v, online && isHost); } },
        L("Okey: 14 taş, hepsini dizen bitirir. 101: 21 taş, 101 puanla el açılır, masaya işlenir.", "Okey: 14 tiles, arrange them all to finish. 101: 21 tiles, open with 101 points, lay off on the table.")) : "",
      !online ? choiceRow<Mode>(L("Masa", "Table"), [["play", L("Sen + 3 bot", "You + 3 bots")], ["watch", L("4 botu izle", "Watch 4 bots")]], mode, (m) => { setMode(m); settings.close(); }) : "",
      !lock ? choiceRow<Level>(L("Bot seviyesi", "Bot level"), [["easy", L("Kolay", "Easy")], ["normal", L("Normal", "Normal")], ["hard", L("Zor", "Hard")]], level, (v) => setLevel(v),
        L("Zor botlar görmediği taşların yerini tahmin eder ve sağındakine işe yarayacak taşı vermez.", "Hard bots track where unseen tiles are and won't feed the next player.")) : "",
      !lock ? choiceRow<number>(L("Maç uzunluğu", "Match length"), [[10, L("Kısa · 10", "Short · 10")], [20, L("Normal · 20", "Normal · 20")], [30, L("Uzun · 30", "Long · 30")]], startPts, (v) => {
        startPts = v; save("okey.len", v);
        // not started yet: apply now
        if ((!online || isHost) && !match.history.length && rd.log.length <= 1) startMatch();
      }, L("Herkes bu puanla başlar; biri sıfıra düşünce maç biter. Değişiklik yeni maçta geçerli.", "Everyone starts with these points; the match ends when someone reaches zero. Applies from the next match.")) : "",
      choiceRow<number>(L("Hamle süresi", "Turn timer"), [[0, L("Kapalı", "Off")], [45, L("45 sn", "45 s")], [25, L("25 sn", "25 s")]], timerSecs, (v) => { timerSecs = v; save("okey.timer", v); clock.stop(); syncClock(); },
        L("Süre dolarsa ortadan çekilir ya da son aldığın taş atılır. Uygulama arka plandayken süre durur.", "When time runs out you draw from the pile or throw the tile you just drew. The timer stops while the app is in the background.")),
      h("div", { class: "tb-row" }, h("span", { class: "tb-rl" }, L("Rekorların", "Your records")), recordsEl(r)),
      h("div", { class: "tb-acts" },
        !lock ? h("button", { class: "btn pri", type: "button", onclick: () => { settings.close(); newMatchNow(); } }, L("Yeni maç", "New match")) : "",
        h("button", { class: "btn", type: "button", onclick: () => { tips.reset(); save("howto.okey", false); settings.close(); paint(); } }, L("İpuçlarını yeniden göster", "Show tips again")),
        h("button", { class: "btn", type: "button", onclick: () => { settings.close(); if (col.classList.contains("k-land")) document.documentElement.classList.add("tb-con"); col.closest(".game")?.querySelector(".sec.vs")?.scrollIntoView({ behavior: "smooth", block: "start" }); } }, L("Arkadaşlarınla oyna", "Play with friends"))));
  }
  function recordsEl(r: ReturnType<typeof REC.get>): HTMLElement {
    const pct = r.played ? Math.round((r.won / r.played) * 100) : 0;
    const cell = (v: string | number, t: string, hi = false) => h("div", { class: "tb-rec" + (hi ? " hi" : "") }, h("b", {}, String(v)), h("small", {}, t));
    return h("div", { class: "tb-recs" },
      cell(`${r.won}/${r.played}`, L("maç kazandın", "matches won"), true), cell(`%${pct}`, L("kazanma oranı", "win rate")),
      cell(r.handsWon, L("el bitirdin", "hands finished")), cell(r.okeyWins, L("okey atarak", "throwing the okey")),
      cell(r.pairsWins, L("çiftle bitirdin", "seven-pairs wins")), cell(r.bestStreak, L("en uzun seri", "best streak")),
      cell(r.fastest || "–", L("en hızlı bitiriş (el sırası)", "fastest finish (turns)")));
  }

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
      if (isHost) { vr.roomVariant(null); startMatch(); }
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
      const s = d as Seen & { v?: string };
      if (!s || s.to !== mySeat || isHost) return;
      // the host plays 101: switch tables
      if (s.v === "101") { vr.roomVariant("101"); vr.remount(); return; }
      receive(s);
    },
    exit() { online = false; isHost = true; mySeat = 0; newBtn.style.display = ""; vr.roomVariant(null); if (load<string>("okey.variant", "okey") === "101") { vr.remount(); return; } solo(); },
  };
  const party = partyPanel(host, "okey", hooks, {
    intro: () => L("Dört kişiye kadar: bir oda kur, kodu gönder. Oda sahibi hangi oyunun (Okey ya da 101) oynanacağını seçer. Boş koltuklara botlar oturur, bağlantısı kopanın yerine de bot oynar. Masayı oda sahibinin tarayıcısı yönetir; her oyuncuya yalnız kendi ıstakası gönderilir, ama mesajlar herkese açık bir aktarıcıdan geçtiği için meraklı biri trafiği okuyabilir.",
      "Up to four players: open a room and send the code. The host picks the game (Okey or 101). Bots take the empty seats and stand in for anyone who drops out. The host's browser runs the table; each player is sent only their own rack, but the messages pass through a public relay, so a determined player could read the traffic."),
  });
  vr.resume(party);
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
    match = newMatch(Math.floor(Math.random() * 4), startPts);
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
      log: encodeLog(rd.log), hist: match.history, res: rd.result, over: match.scores.some((v) => v <= 0) && rd.phase === "over", bots: human.map((x) => !x), first: rd.first, st: match.start,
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
  // the app in the background: a solo table waits (bots don't play on while nobody watches)
  const onVis = () => { if (!document.hidden && isHost && !host.closed) schedule(); };
  document.addEventListener("visibilitychange", onVis);
  host.onExit(() => document.removeEventListener("visibilitychange", onVis));
  function schedule() {
    clearTimeout(botT);
    if (!isHost) return;
    if (document.hidden && !online) return;
    if (rd.phase === "over") {
      const ep = epoch;
      const over = match.scores.some((v) => v <= 0);
      clearTimeout(nextT);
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
    const rs = (e.s - (cur?.me ?? 0) + 4) % 4;
    if (e.t === "pile") { okeyS.draw(rs); }
    else if (e.t === "take") { okeyS.take(rs); log(logEl, `<b>${esc(who)}</b> ${L("soldaki taşı aldı", "took the left discard")}: ${chip(kindOf(e.k), ok)}`); }
    else if (e.t === "drop") { okeyS.discard(rs); log(logEl, `<b>${esc(who)}</b> ${L("attı", "threw")} ${chip(kindOf(e.k), ok)}`); }
    else if (e.t === "show") { okeyS.show(rs); log(logEl, `<b>${esc(who)}</b> ${L("göstergeyi gösterdi: herkes 1 puan kaybeder", "showed the indicator: everyone else loses 1")}`); }
    else if (e.t === "end") { okeyS.finish(rs); log(logEl, `<b>${esc(who)} ${L("bitirdi", "finished")}</b>${e.okey ? " · " + L("okey atarak", "throwing the okey") : ""}${e.win === "pairs" ? " · " + L("çift", "pairs") : ""}`); }
  }

  // ----- guest / everyone: show a seat's view
  function send(x: Act) {
    if (!cur || watching()) return;
    tips.done(x.a === "pile" || x.a === "left" ? "draw" : x.a === "drop" ? "throw" : x.a);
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
    const newDeal = !prev || prev.d !== s.d;
    const snap = !newDeal && prev && s.log.length > prev.log.length && !dragging ? snapshot() : null;
    syncRack(s);
    if (sel >= 0 && !s.rack.includes(sel)) sel = -1;
    okeyS.warm();
    if (newDeal && s.rack.length) { dealAnim = true; okeyS.shuffle(); }
    if (!dragging) paint();
    if (snap && prev) animate(prev, s, snap);
    if (s.phase !== "over") revealShown = -1;
    if (s.res && s.phase === "over" && revealShown !== s.d) {
      revealShown = s.d;
      if (s.res.winner >= 0 && !watching()) s.res.winner === s.me ? sfx.win() : sfx.lose();
      else sfx.draw();
      if (!watching()) record(s);
      setTimeout(() => { if (cur?.d === s.d && cur.phase === "over") reveal(); }, 1100);
    }
    if (s.phase !== "over") revealEl.hidden = true;
    syncClock();
    guide(s);
  }
  /** Books the hand (and the match) into this device's records. */
  function record(s: Seen) {
    const r = s.res!;
    const turns = decodeLog(s.log, s.res).filter((e) => e.s === s.me && (e.t === "drop" || e.t === "end")).length;
    const win = r.winner === s.me;
    const cur0 = REC.get();
    REC.add({ hands: 1, handsWon: win ? 1 : 0, okeyWins: win && r.okeyDiscard ? 1 : 0, pairsWins: win && r.kind === "pairs" ? 1 : 0 });
    if (win && (!cur0.fastest || turns < cur0.fastest)) REC.set({ fastest: turns });
    if (s.over) {
      const best = Math.max(...s.sc);
      const won = s.sc[s.me] === best;
      const streak = won ? cur0.streak + 1 : 0;
      REC.add({ played: 1, won: won ? 1 : 0 });
      REC.set({ streak, bestStreak: Math.max(cur0.bestStreak, streak) });
    }
  }

  // ----- motion: tiles glide between the pile, the racks and the discard corners
  interface Snap { pile: DOMRect | null; corner: (DOMRect | null)[]; opp: (DOMRect | null)[]; tiles: Map<Tile, DOMRect> }
  function snapshot(): Snap {
    const tiles = new Map<Tile, DOMRect>();
    rackEl.querySelectorAll<HTMLElement>(".ok-t[data-t]").forEach((el) => { const r = rectOf(el); if (r) tiles.set(Number(el.dataset.t), r); });
    return {
      pile: rectOf(pileEl.querySelector(".ok-stack > :last-child")),
      corner: cornerEls.map((c) => rectOf(c.querySelector(".ok-dpst .top")) ?? rectOf(c.querySelector(".ok-dpst"))),
      opp: oppEls.map((o) => rectOf(o.querySelector(".ok-av"))),
      tiles,
    };
  }
  /** A rectangle the size of a table tile, centred on r (for a rival's seat, which has no tile to land on). */
  function around(r: DOMRect | null, scale = 0.7): DOMRect | null {
    if (!r) return null;
    const ref = rectOf(pileEl.querySelector(".ok-stack > :last-child"));
    const w = (ref?.width ?? 30) * scale, hh = (ref?.height ?? 40) * scale;
    return new DOMRect(r.left + r.width / 2 - w / 2, r.top + r.height / 2 - hh / 2, w, hh);
  }
  function animate(prev: Seen, s: Seen, snap: Snap) {
    const evs = decodeLog(s.log, s.res).slice(prev.log.length);
    if (evs.length > 2) return; // a burst (reconnect): just show where things are
    const newTile = s.rack.find((t) => !prev.rack.includes(t));
    for (const e of evs) {
      const r = rel(e.s);
      if (e.t === "pile" || e.t === "take") {
        const from = e.t === "pile" ? snap.pile : snap.corner[rel((e.s + 3) % 4)];
        if (r === 0 && !watching() && newTile !== undefined) {
          const dst = rackEl.querySelector<HTMLElement>(`.ok-t[data-t="${newTile}"]`);
          holdUntil(dst, fly(tileEl(e.t === "take" ? e.k : newTile, s.okey), from, rectOf(dst), { ms: 420, rot0: e.t === "pile" ? -6 : 0 }));
        } else if (r === 0) {
          const dst = rackEl.querySelector<HTMLElement>(`.ok-t[data-t="${newTile ?? -9}"]`);
          void fly(tileEl(e.t === "take" ? e.k : -1, s.okey), from, rectOf(dst) ?? around(snap.opp[0]), { ms: 420 });
        } else void fly(tileEl(e.t === "take" ? e.k : -1, s.okey), from, around(snap.opp[r]), { ms: 420 });
      } else if (e.t === "drop" || e.t === "end") {
        const from = r === 0 ? snap.tiles.get(e.k) ?? around(snap.opp[0]) : around(snap.opp[r]);
        if (e.t === "drop") {
          const dst = cornerEls[r].querySelector<HTMLElement>(".ok-dpst .top");
          holdUntil(dst, fly(tileEl(e.k, s.okey), from ?? null, rectOf(dst), { ms: 380, rot0: r === 0 ? 0 : 8 }));
        } else void fly(tileEl(e.k, s.okey, "win"), from ?? null, rectOf(finEl.querySelector("span")) ? around(rectOf(finEl), 1.2) : null, { ms: 520, arc: -40 });
      } else if (e.t === "show") {
        indEl.classList.remove("pulse"); void indEl.offsetWidth; indEl.classList.add("pulse");
      }
    }
  }

  // ----- the turn timer (optional; only for this screen's player)
  function syncClock() {
    const s = cur;
    if (!s || !timerSecs || watching() || s.phase === "over" || s.turn !== s.me || revealShownOpen()) { clock.stop(); return; }
    const key = `${s.d}:${s.log.length}:${s.phase}`;
    clock.run(key, timerSecs, () => {
      if (!cur || cur.turn !== cur.me) return;
      if (cur.phase === "draw") { send({ a: "pile" }); return; }
      if (cur.phase === "discard") {
        const t = fresh >= 0 && cur.rack.includes(fresh) ? fresh
          : lastCoach && lastCoach.throwTile >= 0 && cur.rack.includes(lastCoach.throwTile) ? lastCoach.throwTile : cur.rack[cur.rack.length - 1];
        sel = -1;
        send({ a: "drop", t });
      }
    });
  }
  const revealShownOpen = () => !revealEl.hidden;

  // ----- first-time tips: what to do next, once each
  function guide(s: Seen) {
    if (watching() || s.phase === "over" || !s.rack.length || (col.querySelector(".k-how") && !col.classList.contains("k-land"))) { tips.hide(); return; }
    if (s.turn !== s.me) {
      if (!tips.seen("sort")) tips.show("sort", L("Taşlarını sürükleyerek istediğin yere koyabilirsin. “Seri diz” ve “Çift diz” onları senin için dizer.", "Drag tiles to rearrange your rack. “Sort runs” and “Sort pairs” arrange them for you."));
      else tips.hide();
      return;
    }
    if (canShowSeen(s) >= 0) { tips.show("show", L("Elinde göstergenin eşi var: “Göster” dersen herkes 1 puan kaybeder. Yalnız ilk taşını atmadan önce.", "You hold the indicator's twin: “Show” it and everyone else loses 1 point. Only before your first discard.")); return; }
    if (s.phase === "draw") tips.show("draw", L("Sıra sende: ortadaki desteye dokunup taş çek ya da sol alttaki, soldakinin attığı taşı al.", "Your turn: tap the pile to draw, or take the tile your left neighbour threw (bottom left)."));
    else if (lastCoach?.finish && s.rack.includes(lastCoach.finish.tile)) tips.show("finish", L("Elin bitiyor! Fazla taşı seçip ortadaki BİTİR alanına at.", "You can finish! Pick the spare tile and throw it on FINISH in the middle."));
    else tips.show("throw", L("Bir taş at: taşa dokun, sonra sağ alttaki AT alanına dokun ya da taşı oraya sürükle.", "Throw a tile: tap it, then tap THROW at the bottom right, or drag it there."));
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
    tips.done("sort");
    layout(cur.rack, how, cur.okey);
    okeyS.sort();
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
    okeyS.nudge();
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
      g.style.width = r.width + "px"; g.style.height = r.height + "px"; g.style.setProperty("--tw", r.width + "px");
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
    okeyS.lift();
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
    // centre: a soft pointer toward whoever is to play
    table.className = "ok-table" + (s.phase === "over" ? "" : " t" + rel(s.turn));
    table.style.setProperty("--turn", SEAT_COL[s.turn]);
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
      { icon: IC.gear, label: L("Ayarlar", "Settings"), onclick: () => settings.open() },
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
    let order = 0;
    rackEl.replaceChildren(...[0, 1].map((r) => h("div", { class: "ok-row" }, ...Array.from({ length: ROW }, (_, i) => {
      const idx = r * ROW + i;
      const t = slots[idx];
      const slot = h("div", { class: "ok-slot", "data-slot": idx });
      if (t >= 0) {
        const el = tileEl(t, s.okey, (t === sel ? "sel " : "") + (t === fresh ? "fresh" : ""));
        el.style.setProperty("--i", String(order++));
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
    rackEl.classList.toggle("dealing", dealAnim);
    if (dealAnim) { dealAnim = false; setTimeout(() => rackEl.classList.remove("dealing"), 1200); }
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
    lastCoach = c;
    if (cur === s) guide(s);
    const who = watching() ? `Bot ${s.me + 1}` : "";
    let advice = "";
    if (c.finish) advice = `<div class="ok-adv good">${who ? esc(who) + ": " : ""}${L("Bitirebilirsin", "You can finish")}: ${chip(kindOf(c.finish.tile), s.okey)} ${L("taşını ortaya at", "to the middle")}${kindOf(c.finish.tile) === s.okey ? " · " + L("okey atarak: çift puan", "with the okey: double") : ""}${c.finish.kind === "pairs" ? " · " + L("çift: çift puan", "pairs: double") : ""}</div>`;
    else if (c.throwTile >= 0) advice = `<div class="ok-adv">${who ? esc(who) + ": " : ""}${L("Yapay zekâ şunu atardı", "The AI would throw")} ${chip(kindOf(c.throwTile), s.okey)}</div>`;
    else if (c.draw && c.draw.tile >= 0) advice = `<div class="ok-adv">${c.draw.take ? L("Soldaki taşı al", "Take the left discard") : L("Ortadan çek", "Draw from the pile")}: ${chip(kindOf(c.draw.tile), s.okey)} ${c.draw.take ? L("elini güçlendiriyor", "improves your hand") : L("yeterince işe yaramıyor", "doesn't help enough")}</div>`;
    const seatShort = (q: number) => (q === s.me ? "" : nameOf(q));
    waitEl.innerHTML = advice + `<div class="ok-cov"><b>${c.cov}</b>/14 ${L("taş dizili", "tiles in melds")} · ${c.pairs} ${L("çift", c.pairs === 1 ? "pair" : "pairs")}${s.rack.length === 15 && !c.finish ? " · " + L("önerilen atıştan sonra", "after the suggested throw") : ""}</div>` +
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
    const st = s.st ?? START_POINTS;
    let run = [st, st, st, st];
    const rows = s.hist.map((hh, i) => {
      run = run.map((v, q) => v - hh.loss[q]);
      return `<tr><td>${i + 1}${hh.okey ? "★" : ""}${hh.kind === "pairs" ? "∥" : ""}</td>${run.map((v, q) => `<td class="${hh.winner === q ? "w" : ""}">${v}${hh.loss[q] ? `<small>−${hh.loss[q]}</small>` : ""}</td>`).join("")}</tr>`;
    }).join("");
    scoreEl.innerHTML = `<table class="ok-sc">${head}<tr><td>0</td>${[0, 1, 2, 3].map(() => `<td>${st}</td>`).join("")}</tr>${rows}</table>` +
      `<p class="ok-p">${L(`Herkes ${st} puanla başlar. El bitince diğerleri 2 puan kaybeder; okey atarak ya da çift ile bitirmek 4, ikisi birden 8 puan. İlk turda göstergenin eşini gösteren herkese 1 puan kaybettirir. Biri 0'a düşünce maç biter, en yüksek puanlı kazanır.`,
        `Everyone starts with ${st}. When a hand is won the others lose 2; finishing by throwing the okey, or with seven pairs, costs them 4, both at once 8. Showing the indicator's twin on your first turn costs everyone else 1. The match ends when someone hits 0; the highest score wins.`)}</p>`;
  }

  // ----- end of hand: every rack laid out, the hand's points and the running score; at the end of a match, the standings
  function reveal() {
    if (!cur || !cur.res) return;
    const s = cur, r = s.res!;
    const sl = s.showed >= 0 ? [0, 1, 2, 3].map((q) => (q !== s.showed ? 1 : 0)) : [0, 0, 0, 0];
    const meWon = r.winner === s.me && !watching();
    const best = Math.max(...s.sc);
    const champs = [0, 1, 2, 3].filter((q) => s.sc[q] === best);
    const iWonMatch = s.over && !watching() && champs.includes(s.me);
    const title = s.over ? (iWonMatch ? L("Maçı kazandın!", "You won the match!") : L("Maç bitti", "Match over"))
      : r.winner < 0 ? L("Taş bitti: el berabere", "The pile ran out: no score")
      : meWon ? L("Bitirdin!", "You finished!") : `${nameOf(r.winner)} ${L("bitirdi", "finished")}`;
    const extra = r.winner >= 0 ? [r.okeyDiscard ? L("okey atarak: çift puan", "throwing the okey: double") : "", r.kind === "pairs" ? L("çift ile: çift puan", "with seven pairs: double") : ""].filter(Boolean).join(" · ") : "";
    const sub = s.over ? L("Kazanan: ", "Winner: ") + champs.map(nameOf).join(", ") + ` · ${best} ${L("puan", "pts")}`
      : extra;
    const start = s.st ?? 20;
    // score table: this hand and the total, with a bar for the points left
    const rows = [0, 1, 2, 3].map((q) => ({ q, loss: r.loss[q] + sl[q], tot: s.sc[q], wins: s.hist.filter((x) => x.winner === q).length }));
    if (s.over) rows.sort((a, b) => b.tot - a.tot);
    else rows.sort((a, b) => (a.q === (r.winner >= 0 ? r.winner : s.me) ? -1 : b.q === (r.winner >= 0 ? r.winner : s.me) ? 1 : ((a.q - s.me + 4) % 4) - ((b.q - s.me + 4) % 4)));
    const table = h("table", { class: "ok-est" },
      h("tr", {}, h("th", {}, ""), h("th", {}, L("Bu el", "Hand")), h("th", {}, L("Puan", "Points")), h("th", { class: "bar" }, "")),
      ...rows.map((x, i) => h("tr", { class: (x.q === r.winner ? "win " : "") + (x.q === s.me && !watching() ? "me" : ""), style: `--c:${SEAT_COL[x.q]}` },
        h("td", {}, s.over ? h("em", {}, String(i + 1)) : "", h("b", {}, nameOf(x.q))),
        h("td", { class: x.q === r.winner ? "pos" : x.loss ? "neg" : "" }, x.q === r.winner ? (x.loss ? `✓ −${x.loss}` : "✓") : x.loss ? `−${x.loss}` : "0"),
        h("td", { class: "tot" }, (x.tot < 0 ? "−" : "") + Math.abs(x.tot)),
        h("td", { class: "bar" }, h("i", { style: `--p:${Math.max(0, Math.min(1, x.tot / start))}` })))));
    const order = [r.winner >= 0 ? r.winner : s.me, ...[0, 1, 2, 3].filter((q) => q !== (r.winner >= 0 ? r.winner : s.me))];
    const rackRow = (q: number) => {
      const a = arrange(r.racks[q], s.okey);
      return h("div", { class: "ok-rr" + (q === r.winner ? " win" : ""), style: `--c:${SEAT_COL[q]}` },
        h("div", { class: "ok-rrh" }, h("b", {}, nameOf(q)), h("small", {}, q === r.winner ? L("bitirdi", "finished") : `${a.cov}/${r.racks[q].length} ${L("dizili", "in melds")}`)),
        h("div", { class: "ok-rrt" }, ...a.melds.map((m) => h("span", { class: "ok-grp" }, ...m.map((t) => tileEl(t, s.okey, "mini")))),
          a.rest.length ? h("span", { class: "ok-grp rest" }, ...a.rest.map((t) => tileEl(t, s.okey, "mini"))) : "",
          q === r.winner && r.finishTile >= 0 ? h("span", { class: "ok-grp fin" }, tileEl(r.finishTile, s.okey, "mini")) : ""));
    };
    const canNext = !online || isHost;
    const rec = REC.get();
    const acts = h("div", { class: "ok-enda" },
      canNext ? h("button", { class: "btn pri", onclick: () => { revealEl.hidden = true; s.over ? startMatch() : startRound(); } }, s.over ? L("Yeni maç", "New match") : L(`${s.round}. eli dağıt`, `Deal hand ${s.round}`))
        : h("span", { class: "hint" }, L("Oda sahibi sonraki eli başlatacak…", "The host starts the next hand…")),
      h("button", { class: "btn", onclick: () => { revealEl.hidden = true; peek.hidden = false; syncClock(); } }, L("Masaya bak", "Look at the table")));
    const racksBox = h("details", { class: "ok-racksd", open: !s.over }, h("summary", {}, L("Istakalar", "The racks")), h("div", { class: "ok-racks" }, ...order.map(rackRow)));
    revealEl.replaceChildren(h("div", { class: "ok-endbox" + (s.over ? " match" : "") },
      s.over ? h("div", { class: "ok-crown", "aria-hidden": "true" }, iWonMatch ? "★" : "◆") : "",
      h("b", { class: "ok-endt" }, title),
      sub ? h("p", { class: "ok-ends" + (s.over ? " champ" : "") }, sub) : "",
      s.showed >= 0 ? h("p", { class: "ok-ends" }, `${nameOf(s.showed)} ${L("göstergeyi gösterdi: diğerleri 1 puan kaybetti", "showed the indicator: the others lost 1")}`) : "",
      table,
      s.over && !watching() ? h("p", { class: "ok-ends recs" }, L(`Maçlar: ${rec.won}/${rec.played} · seri ${rec.streak} · en iyi seri ${rec.bestStreak}`, `Matches: ${rec.won}/${rec.played} · streak ${rec.streak} · best ${rec.bestStreak}`)) : "",
      acts,
      racksBox));
    revealEl.className = "ok-end" + (meWon || iWonMatch ? " good" : "");
    revealEl.hidden = false;
    peek.hidden = true;
    clock.stop();
    tips.hide();
  }

  // ----- sizes: the tile width follows the room on the screen
  function size() {
    const w = playEl.clientWidth || col.clientWidth || 360;
    const fitH = parseFloat(col.style.getPropertyValue("--fit")) || window.innerHeight;
    const land = col.classList.contains("k-land");
    // rack: 13 slots per row, tile height = 1.36 × width
    let tw = Math.floor((w - 20) / ROW) - 2;
    const maxByH = land ? (fitH * 0.47 - 26) / (2 * 1.36) : (fitH - 60) * 0.34 / (2 * 1.36);
    tw = Math.max(22, Math.min(land ? 62 : 54, tw, Math.floor(maxByH)));
    // sideways: the felt gets what the rack leaves; its tiles fit three rows (corners, centre, corners)
    const tableH = fitH - (2 * tw * 1.36 + 26) - 14;
    const tt = land ? Math.max(24, Math.min(46, Math.floor((tableH - 28) / 4.4))) : Math.min(60, Math.round(tw * (w < 500 ? 1.3 : 1.12)));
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
