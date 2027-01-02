// Pişti: the pile in the middle of the felt, the stock beside it with its bottom card showing, your four
// cards at the bottom, the rival (or partners and rivals) around the table. Tap a card to lift it, tap again
// (or drag it up) to play it. Two players head to head, or four in partnerships.
import { h, segmented, esc } from "../../core/dom";
import { L } from "../../core/i18n";
import { partyPanel, type SeatInfo } from "../../core/party";
import type { Host } from "../../core/shell";
import { sfx } from "../../core/sfx";
import { bump, load, save } from "../../core/store";
import { think } from "../../core/ai";
import { fit, howTo, side, ICON } from "../chess/kit";
import { cardEl, cardName, chip } from "../batak/cards";
import { Clock, Tips, choiceRow, fly, holdUntil, immersive, rectOf, reduced, sheet, stats } from "../okey/tablekit";
import { choosePlay, knowledge as knowOf, type Knowledge, type Level, type MoveStat, type PlayResult, type Read } from "./ai";
import {
  D10, C2, JACK, book, cardPoints, deal, dealsPerHand, isJack, matchOver, matchWinner, newMatch, pistiOf, play, rankOf, score, takes, team,
  type Card, type HandRecord, type Match, type Move, type Round,
} from "./engine";
import { SEAT_COL, posOf, seatMap } from "./seats";
import { pistiS } from "./sound";
import "../batak/batak.css";
import "./pisti.css";

type Mode = "play" | "watch";
const SPEED = /[?&]hizli\b/.test(location.search) ? 0.05 : 1;
const RANKS = ["2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K", "A"];

interface Thought { s: number; c: Card; moves?: MoveStat[]; samples?: number; ms?: number; ev: number; take: boolean; pisti: number }
/** What one seat sees (also the online message for that seat). */
interface Seen {
  to: number; me: number; d: number; n: number; hand: Card[]; cnt: number[]; pile: Card[]; hidden: number; stockN: number; bottom: Card;
  turn: number; dealer: number; deals: number; takenN: number[]; pisti: number[][]; log: Move[]; centre: Card[] | null; lastTaker: number;
  sc: number[]; hist: HandRecord[]; target: number; over: boolean; phase: "play" | "over"; bots: boolean[]; th: Thought | null; watch: boolean;
}

const ic = (d: string) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
const IC = {
  coach: ICON.bulb,
  gear: ICON.gear,
  count: ic(`<rect x="4" y="4" width="16" height="16" rx="3"/><path d="M8 9h2M14 9h2M8 15h2M14 15h2"/>`),
};
const REC = stats("pisti.stats", { played: 0, won: 0, hands: 0, pisti: 0, vale: 0, bestHand: 0, streak: 0, bestStreak: 0 });

export function mount(host: Host): void {
  let mode: Mode = load<Mode>("pisti.mode", "play");
  let players = load<number>("pisti.players", 2) === 4 ? 4 : 2;
  let level: Level = load<Level>("pisti.level", "normal");
  let target = load<number>("pisti.target", 151);
  let coachOn = load<boolean>("pisti.coach", false);
  let timerSecs = load<number>("pisti.timer", 0);
  immersive(host, "bt-on");

  let match: Match = newMatch(players, target, 0);
  let rd: Round = deal(players, 0, Math.random);
  let human = [true, false];
  let online = false, isHost = true, mySeat = 0;
  let toGame: number[] = [0, 1, 2, 3], toParty: number[] = [0, 1, 2, 3];
  let cur: Seen | null = null;
  let epoch = 0, botT = 0, nextT = 0, dealNo = 0, noteT = 0;
  let thought: Thought | null = null;
  let sel: Card = -1, note = "";
  let sweep: { at: number; cards: Card[]; to: number; t: number; pisti: number } | null = null;
  let endShown = -1, dealAnim = false;

  // ----- DOM
  const seatEls = [0, 1, 2, 3].map(() => h("div", { class: "bt-seat" }));
  const pileEl = h("div", { class: "pi-pile", role: "img" });
  const stockEl = h("div", { class: "pi-stock" });
  const banner = h("div", { class: "pi-banner", "aria-live": "polite" });
  const mid = h("div", { class: "pi-mid" }, stockEl, pileEl, banner);
  const scoreBox = h("div", { class: "bt-koz pi-sbox" });
  const infoEl = h("div", { class: "bt-info" });
  const msgEl = h("div", { class: "bt-msg", role: "status" });
  const table = h("div", { class: "bt-table pi-table" }, scoreBox, seatEls[2], infoEl, seatEls[3], mid, seatEls[1], seatEls[0], msgEl, h("div", { class: "bt-br" }));
  ["tl", "top", "tr", "left", "mid", "right", "bl", "bot", "br"].forEach((a, i) => (table.children[i] as HTMLElement).style.gridArea = a);
  const handEl = h("div", { class: "bt-hand pi-hand", role: "group", "aria-label": L("Elindeki kartlar", "Your cards") });
  const clkEl = h("div", { class: "tb-clk", hidden: true }, h("i", {}));
  const handWrap = h("div", { class: "bt-handw" }, clkEl, handEl);
  const endEl = h("div", { class: "bt-end", hidden: true });
  const peek = h("button", { class: "bt-peek", hidden: true, onclick: () => { peek.hidden = true; endEl.hidden = false; } }, L("Sonuç", "Result"));
  const playEl = h("div", { class: "bt-play" }, table, handWrap, endEl, peek);
  const tips = new Tips(table, "pisti");
  const clock = new Clock((f, secs) => {
    clkEl.hidden = f < 0;
    clkEl.style.setProperty("--f", String(Math.max(0, f)));
    clkEl.classList.toggle("low", f >= 0 && secs <= 5);
  });
  host.onExit(() => clock.stop());
  const col = h("div", { class: "bt-col pi-col" }, playEl);
  host.stage.append(col);
  howTo(col, "pisti", () => L("Yerdeki en üst kartla aynı kartı atarsan ya da vale atarsan yerdeki bütün kartları alırsın. Tek kartı aynı kartla alırsan pişti: 10 puan, vale ile valeyi alırsan 20. Aslar, valeler, sinek 2, karo 10 ve en çok kart puan getirir.",
    "Match the top card of the pile, or play a jack, to take the whole pile. Take a lone card with its twin for a pişti (10 points), a lone jack with a jack for 20. Aces, jacks, the ♣2, the ♦10 and the most cards score."), playEl);
  fit(host, col);
  col.addEventListener("click", (e) => { if ((e.target as HTMLElement).closest(".k-howx")) requestAnimationFrame(size); });
  const sidePanel = side(host, col);

  // ----- controls
  const newBtn = h("button", { class: "btn pri", "data-keep": true, onclick: () => newMatchNow() }, L("Yeni maç", "New match"));
  const tableSeg = segmented<string>([["2", L("1'e 1", "1 on 1")], ["4", L("2'ye 2 eşli", "2 v 2 partners")]], String(players), (v) => setPlayers(Number(v)));
  const levelSeg = segmented<Level>([["easy", L("Kolay", "Easy")], ["normal", L("Normal", "Normal")], ["hard", L("Zor", "Hard")]], level, (v) => setLevel(v));
  host.controls.append(tableSeg, levelSeg, h("button", { class: "btn", "data-keep": true, onclick: () => settings.open() }, L("Masa ayarları", "Table settings")), newBtn);
  function newMatchNow() { if (!online) solo(); else if (isHost) startMatch(); }
  function setPlayers(v: number) {
    players = v === 4 ? 4 : 2; save("pisti.players", players);
    tableSeg.querySelectorAll("button").forEach((b) => b.classList.toggle("on", b.dataset.v === String(players)));
    if (!online) solo(); else if (isHost) startMatch();
  }
  function setMode(m: Mode) { mode = m; save("pisti.mode", m); if (!online) solo(); }
  function setLevel(v: Level) { level = v; save("pisti.level", v); levelSeg.querySelectorAll("button").forEach((b) => b.classList.toggle("on", b.dataset.v === v)); }
  function setTarget(v: number) { target = v; save("pisti.target", v); if (!online || isHost) { match.target = v; publish(); } }

  const settings = sheet(playEl, () => L("Masa ayarları", "Table settings"), () => paintSettings());
  function paintSettings() {
    const lock = online && !isHost;
    settings.body.replaceChildren(
      lock ? h("p", { class: "tb-rn" }, L("Çevrim içi odada maç ayarlarını oda sahibi seçer.", "In an online room the host picks the match settings.")) : "",
      !lock ? choiceRow<number>(L("Masa", "Table"), [[2, L("1'e 1", "1 on 1")], [4, L("2'ye 2 eşli", "2 v 2 partners")]], players, (v) => { setPlayers(v); settings.close(); },
        L("Dört kişide karşındaki eşindir; aldıklarınız birlikte sayılır.", "With four, the player across is your partner; your captures count together.")) : "",
      !online ? choiceRow<Mode>(L("Oyun", "Game"), [["play", L("Sen oyna", "You play")], ["watch", L("Botları izle", "Watch the bots")]], mode, (m) => { setMode(m); settings.close(); }) : "",
      !lock ? choiceRow<Level>(L("Bot seviyesi", "Bot level"), [["easy", L("Kolay", "Easy")], ["normal", L("Normal", "Normal")], ["hard", L("Zor", "Hard")]], level, (v) => setLevel(v),
        L("Normal bot kart sayar; zor bot görünmeyen kartları yüzlerce kez dağıtıp eli sonuna kadar oynar.", "Normal bots count cards; hard bots deal the unseen cards hundreds of ways and play the deal out.")) : "",
      !lock ? choiceRow<number>(L("Maç sonu", "Match to"), [[51, "51"], [101, "101"], [151, "151"]], target, (v) => setTarget(v),
        L("Bir el bittiğinde bu puana ulaşan ve önde olan kazanır.", "After a hand, the side that has reached this score and leads wins.")) : "",
      choiceRow<number>(L("Hamle süresi", "Turn timer"), [[0, L("Kapalı", "Off")], [30, L("30 sn", "30 s")], [15, L("15 sn", "15 s")]], timerSecs, (v) => { timerSecs = v; save("pisti.timer", v); clock.stop(); syncClock(); },
        L("Süre dolarsa elindeki en az riskli kart atılır. Uygulama arka plandayken süre durur.", "When time runs out your safest card is played. The timer stops while the app is in the background.")),
      choiceRow<string>(L("Koç", "Coach"), [["0", L("Kapalı", "Off")], ["1", L("Açık", "On")]], coachOn ? "1" : "0", (v) => setCoach(v === "1"),
        L("Açıkken kartlarının üstünde beklenen puanı gösterir.", "When on, shows the expected points on each of your cards.")),
      h("div", { class: "tb-row" }, h("span", { class: "tb-rl" }, L("Rekorların", "Your records")), recordsEl()),
      h("div", { class: "tb-acts" },
        !lock ? h("button", { class: "btn pri", type: "button", onclick: () => { settings.close(); newMatchNow(); } }, L("Yeni maç", "New match")) : "",
        h("button", { class: "btn", type: "button", onclick: () => { tips.reset(); save("howto.pisti", false); settings.close(); paint(); } }, L("İpuçlarını yeniden göster", "Show tips again")),
        h("button", { class: "btn", type: "button", onclick: () => { settings.close(); if (col.classList.contains("k-land")) document.documentElement.classList.add("tb-con"); col.closest(".game")?.querySelector(".sec.vs")?.scrollIntoView({ behavior: "smooth", block: "start" }); } }, L("Arkadaşlarınla oyna", "Play with friends"))));
  }
  function recordsEl(): HTMLElement {
    const r = REC.get();
    const cell = (v: string | number, t: string, hi = false) => h("div", { class: "tb-rec" + (hi ? " hi" : "") }, h("b", {}, String(v)), h("small", {}, t));
    return h("div", { class: "tb-recs" },
      cell(`${r.won}/${r.played}`, L("maç kazandın", "matches won"), true), cell(r.pisti, L("pişti yaptın", "piştis made")), cell(r.vale, L("vale pişti", "jack piştis")),
      cell(r.bestHand, L("bir elde en çok puan", "best hand score")), cell(r.bestStreak, L("en uzun seri", "best streak")));
  }

  // ----- console
  const foreEl = host.section(L("Botun aklından", "The bot's thinking"));
  const countEl = host.section(L("Kart sayma", "Card counting"));
  const scoreEl = host.section(L("Puan tablosu", "Score table"));
  const rulesEl = host.section(L("Kurallar", "Rules"));
  for (const el of [foreEl, countEl]) el.closest(".sec")!.classList.add("keep");
  const coachRow = h("label", { class: "bt-coach" });
  const foreBody = h("div", {});
  const coachBody = h("div", {});
  foreEl.append(foreBody, coachRow, coachBody);
  paintCoachToggle();
  paintRules();

  // ----- party
  const hooks = {
    start(seats: SeatInfo[], me: number, hostSide: boolean) {
      online = true; isHost = hostSide; mySeat = me;
      newBtn.style.display = isHost ? "" : "none";
      epoch++; clearTimeout(botT); clearTimeout(nextT);
      endEl.hidden = true; peek.hidden = true; endShown = -1;
      if (isHost) startMatch(seats);
      else { cur = null; host.status(L("Oda sahibinden masa bekleniyor…", "Waiting for the host's table…")); }
    },
    roster(seats: SeatInfo[]) {
      if (!online) { if (party.active && !party.isHost) hooks.start(seats, party.mySeat, false); return; }
      if (isHost) { setHumans(seats); publish(); schedule(); }
    },
    input(seat: number, d: unknown) {
      if (!isHost) return;
      const g = toGame[seat];
      if (g === undefined || g < 0 || !human[g]) return;
      const o = d as { c?: number } | null;
      if (o && typeof o.c === "number") hostPlay(g, Math.floor(o.c));
    },
    state(d: unknown) {
      const s = d as Seen;
      if (!s || isHost || s.to !== mySeat) return;
      receive(s);
    },
    exit() { online = false; isHost = true; mySeat = 0; newBtn.style.display = ""; solo(); },
  };
  const party = partyPanel(host, "pisti", hooks, {
    intro: () => L("İki ya da dört kişi (dörtte karşılıklı eşli): bir oda kur, kodu gönder. İki kişiden fazla gelirse masa dört kişilik olur, boş koltuklara botlar oturur. Masayı oda sahibinin tarayıcısı yönetir; her ekranda yalnız kendi kartların görünür, ama mesajlar herkese açık bir aktarıcıdan geçtiği için meraklı biri trafiği okuyabilir.",
      "Two or four players (four play as partners across the table): open a room and send the code. With more than two people the table becomes a four-seat one and bots take the empty seats. The host's browser runs the table; each screen shows only its own cards, but the messages pass through a public relay, so a determined player could read the traffic."),
  });
  let lastSeats: SeatInfo[] = [];
  function setHumans(seats: SeatInfo[]) {
    lastSeats = seats;
    human = Array.from({ length: rd.n }, (_, g) => { const p = toParty[g]; return p >= 0 && !!seats[p]?.human && (seats[p].on || p === mySeat); });
  }
  const resend = window.setInterval(() => { if (online && isHost && party.active) publish(true); }, 3000);
  host.onExit(() => { clearInterval(resend); clearTimeout(botT); clearTimeout(nextT); clearTimeout(noteT); });

  // ----- host / solo
  const watching = () => !online && mode === "watch";
  const viewSeat = () => (online ? (toGame[mySeat] ?? 0) : 0);
  function solo() {
    online = false; isHost = true; mySeat = 0;
    toGame = [0, 1, 2, 3]; toParty = [0, 1, 2, 3];
    startMatch();
  }
  function startMatch(seats?: SeatInfo[]) {
    let n = players;
    if (online) {
      const ss = seats ?? lastSeats;
      const hu = ss.map((x) => x.human);
      if (hu.filter(Boolean).length > 2) n = 4;
      const m = seatMap(n, hu);
      toGame = m.toGame; toParty = m.toParty;
      lastSeats = ss;
    }
    match = newMatch(n, target, Math.floor(Math.random() * n));
    startRound();
  }
  function startRound() {
    epoch++;
    clearTimeout(botT); clearTimeout(nextT);
    rd = deal(match.n, match.dealer, Math.random);
    if (online) setHumans(lastSeats);
    else human = Array.from({ length: rd.n }, (_, i) => i === 0 && mode === "play");
    thought = null;
    dealNo++;
    endEl.hidden = true; peek.hidden = true;
    publish();
    schedule();
  }
  function seen(s: number, forOther: boolean): Seen {
    const over = rd.phase === "over";
    let th = thought;
    if (th && (forOther || !watching())) th = { ...th, moves: undefined };
    return {
      to: toParty[s] ?? s, me: s, d: dealNo, n: rd.n, hand: rd.hands[s].slice(), cnt: rd.hands.map((x) => x.length), pile: rd.pile.slice(), hidden: rd.hidden,
      stockN: rd.stock.length, bottom: rd.bottom, turn: rd.turn, dealer: rd.dealer, deals: rd.deals, takenN: rd.taken.map((x) => x.length),
      pisti: rd.pisti.map((x) => x.slice()), log: rd.log.slice(), centre: over || rd.centreTo === team(s) ? rd.centre.slice() : null, lastTaker: rd.lastTaker,
      sc: match.scores.slice(), hist: match.history, target: match.target, over: over && matchOver(match), phase: rd.phase, bots: human.map((x) => !x), th, watch: watching(),
    };
  }
  function publish(quiet = false) {
    if (online && isHost) for (let g = 0; g < rd.n; g++) { const p = toParty[g]; if (p > 0 && human[g]) party.sendState(seen(g, true)); }
    if (!quiet) receive(seen(viewSeat(), false));
  }
  function hostPlay(s: number, c: Card): string {
    const err = play(rd, s, c);
    if (err) return err;
    if (rd.phase === "over") {
      const done = book(match, rd);
      if (!online && mode === "play" && done) bump("pisti", matchWinner(match) === team(0) ? "w" : "l");
    }
    publish();
    schedule();
    return "";
  }
  const onVis = () => { if (!document.hidden && isHost && !host.closed) schedule(); };
  document.addEventListener("visibilitychange", onVis);
  host.onExit(() => document.removeEventListener("visibilitychange", onVis));
  function schedule() {
    clearTimeout(botT);
    if (!isHost) return;
    if (document.hidden && !online) return;
    if (rd.phase === "over") {
      const ep = epoch;
      clearTimeout(nextT);
      if (watching()) nextT = window.setTimeout(() => { if (ep === epoch && !host.closed) matchOver(match) ? startMatch() : startRound(); }, (matchOver(match) ? 8000 : 5000) * Math.max(SPEED, 0.4));
      return;
    }
    const s = rd.turn;
    if (human[s]) return;
    const ep = epoch, at = rd.log.length;
    const stillHere = () => ep === epoch && !host.closed && isHost && rd.turn === s && !human[s] && rd.log.length === at;
    const last = rd.log[rd.log.length - 1];
    const justTook = !!last && last.took > 0;
    const newDeal = !!last && last.deal < rd.deals;
    const delay = (newDeal ? 1700 : justTook ? 1400 : 800) * (watching() ? 0.85 : 1);
    const t0 = Date.now();
    const k = knowOf(rd, s);
    const go = (res: PlayResult) => {
      if (!stillHere()) return;
      const left = Math.max(0, delay * SPEED - (Date.now() - t0));
      botT = window.setTimeout(() => {
        if (!stillHere()) return;
        const m = res.moves.find((x) => x.c === res.best);
        thought = { s, c: res.best, moves: res.moves, samples: res.samples, ms: res.ms, ev: m?.ev ?? 0, take: takes(rd.pile, res.best), pisti: pistiOf(rd.pile, res.best) };
        if (hostPlay(s, res.best)) hostPlay(s, rd.hands[s][0]);
      }, left);
    };
    think<PlayResult>("pisti.play", { k, level }).promise.then(go).catch(() => go(choosePlay(k, level)));
  }

  // ----- every screen
  function send(c: Card) {
    if (!cur || cur.watch) return;
    tips.done("play");
    if (!online || isHost) { const err = hostPlay(viewSeat(), c); if (err) flash(err); }
    else party.sendInput({ c });
  }
  function flash(err: string) {
    const msg: Record<string, string> = { turn: L("Sıra sende değil.", "It isn't your turn.") };
    note = msg[err] ?? "";
    if (note) { sfx.tick(); paintMsg(); clearTimeout(noteT); noteT = window.setTimeout(() => { note = ""; paintMsg(); }, 2400); }
  }
  function receive(s: Seen) {
    const prev = cur;
    cur = s;
    let snap: Snap | null = null;
    if (!prev || prev.d !== s.d) {
      sel = -1; sweep = null; endShown = -1; endEl.hidden = true; peek.hidden = true; readKey = "";
      if (s.hand.length || s.watch) { dealAnim = true; pistiS.deal(); }
    } else {
      if (s.log.length > prev.log.length) {
        const fresh = s.log.slice(prev.log.length);
        const mv = fresh[fresh.length - 1];
        pistiS.play(rel(mv.s));
        if (fresh.length === 1) snap = snapshot();
        if (mv.took) {
          sweep = { at: s.log.length, cards: [...prev.pile, mv.c], to: mv.s, t: Date.now(), pisti: mv.pisti };
          pistiS.take(rel(mv.s), mv.took + 1, 0.75);
          if (mv.pisti) { pistiS.pisti(mv.pisti === 20, 0.32); showBanner(mv); }
          else if (team(mv.s) === team(s.me) && !s.watch) setTimeout(() => sfx.point(), 700);
          for (const ms of [700, 1150, 1500]) setTimeout(() => { if (cur && cur.d === s.d) paintPile(); }, ms);
        } else if (s.phase === "over" && prev.pile.length + 1 > 0) {
          // the last card didn't take: the rest goes to the last taker
          sweep = { at: s.log.length, cards: [...prev.pile, mv.c], to: s.lastTaker, t: Date.now(), pisti: 0 };
          pistiS.take(rel(s.lastTaker >= 0 ? s.lastTaker : s.dealer), prev.pile.length + 1, 0.8);
          for (const ms of [700, 1150, 1500]) setTimeout(() => { if (cur && cur.d === s.d) paintPile(); }, ms);
        }
        if (s.deals > prev.deals) { dealAnim = true; setTimeout(() => { pistiS.deal(true); handKey = ""; paintHand(); }, 900); }
      }
    }
    if (sel >= 0 && !s.hand.includes(sel)) sel = -1;
    paint();
    if (snap && prev) animate(prev, s, snap);
    if (s.phase === "over" && endShown !== s.d) {
      endShown = s.d;
      const last = s.hist[s.hist.length - 1];
      if (!s.watch && last) {
        const t = team(s.me);
        const d = last.delta[t] - last.delta[1 - t];
        s.over ? (s.sc[t] > s.sc[1 - t] ? sfx.win() : sfx.lose()) : d > 0 ? sfx.win() : d < 0 ? sfx.lose() : sfx.draw();
        record(s);
      }
      pistiS.shuffle(2.6);
      setTimeout(() => { if (cur?.d === s.d && cur.phase === "over") showEnd(); }, 1700);
    }
    syncClock();
    guide(s);
  }
  function showBanner(mv: Move) {
    banner.className = "pi-banner " + (mv.pisti === 20 ? "vale" : "") + " on";
    banner.style.setProperty("--c", SEAT_COL[mv.s]);
    banner.replaceChildren(h("b", {}, mv.pisti === 20 ? L("VALE PİŞTİ", "JACK PİŞTİ") : L("PİŞTİ", "PİŞTİ")), h("small", {}, `${nameOf(mv.s)} · +${mv.pisti}`));
    banner.classList.remove("on"); void banner.offsetWidth; banner.classList.add("on");
    setTimeout(() => banner.classList.remove("on"), 1900);
  }
  function record(s: Seen) {
    const last = s.hist[s.hist.length - 1];
    if (!last) return;
    const t = team(s.me);
    const r0 = REC.get();
    const mine = s.log.filter((m) => m.s === s.me && m.pisti);
    REC.add({ hands: 1, pisti: mine.filter((m) => m.pisti === 10).length, vale: mine.filter((m) => m.pisti === 20).length });
    REC.set({ bestHand: Math.max(r0.bestHand, last.delta[t]) });
    if (s.over) {
      const won = s.sc[t] > s.sc[1 - t];
      const streak = won ? r0.streak + 1 : 0;
      REC.add({ played: 1, won: won ? 1 : 0 });
      REC.set({ streak, bestStreak: Math.max(r0.bestStreak, streak) });
    }
  }

  // ----- motion
  interface Snap { seat: (DOMRect | null)[]; cards: Map<Card, DOMRect> }
  function snapshot(): Snap {
    const cards = new Map<Card, DOMRect>();
    handEl.querySelectorAll<HTMLElement>(".bt-c[data-c]").forEach((el) => { const r = rectOf(el); if (r) cards.set(Number(el.dataset.c), r); });
    return { seat: seatEls.map((el) => rectOf(el.querySelector(".bt-av")) ?? rectOf(el)), cards };
  }
  function animate(prev: Seen, s: Seen, snap: Snap) {
    const mv = s.log[s.log.length - 1];
    if (!mv) return;
    const dst = pileEl.querySelector<HTMLElement>(`.bt-c[data-c="${mv.c}"]`);
    const to = rectOf(dst);
    if (!dst || !to) return;
    const r = rel(mv.s);
    let from = r === 0 && !s.watch ? snap.cards.get(mv.c) ?? null : null;
    if (!from) {
      const a = snap.seat[r];
      if (!a) return;
      const w = to.width * 0.55, hh = to.height * 0.55;
      from = new DOMRect(a.left + a.width / 2 - w / 2, a.top + a.height / 2 - hh / 2, w, hh);
    }
    void prev;
    holdUntil(dst, fly(cardEl(mv.c), from, to, { ms: 360, rot0: r === 0 ? 0 : 14, rot: Number(dst.dataset.rot || 0), arc: r === 0 ? -20 : -8 }));
  }

  function syncClock() {
    const s = cur;
    if (!s || !timerSecs || s.watch || s.phase === "over" || s.turn !== s.me || !s.hand.length) { clock.stop(); return; }
    clock.run(`${s.d}:${s.log.length}`, timerSecs, () => {
      const c = cur;
      if (!c || c.turn !== c.me || c.watch || !c.hand.length) return;
      const k = know(c);
      const res = choosePlay(k, "normal");
      sel = -1;
      send(res.best);
    });
  }
  function guide(s: Seen) {
    if (s.watch || s.phase === "over" || !s.hand.length || (col.querySelector(".k-how") && !col.classList.contains("k-land"))) { tips.hide(); return; }
    if (s.turn !== s.me) {
      if (!tips.seen("stock")) tips.show("stock", L("Destenin altındaki açık kart son elde dağıtana gider. Kim kaç kart topladı, oyuncuların yanında yazar.", "The face-up card under the stock goes to the dealer in the last deal. The count by each player is the cards they've taken."));
      else tips.hide();
      return;
    }
    if (!s.pile.length) tips.show("empty", L("Yer boş: attığın kartı rakip aynısıyla alırsa pişti yapar. Çok çıkmış bir kartı atmak daha güvenli.", "The table is empty: if the rival takes your card with its twin it's a pişti. A card whose rank is mostly gone is safer."));
    else tips.show("play", L("Karta dokun, sonra tekrar dokun ya da yukarı sürükle. Yerdeki kartla aynısı ya da vale yeri alır.", "Tap a card, then tap again or drag it up. The same rank as the top card, or a jack, takes the pile."));
  }

  // ----- names
  const rel = (seat: number) => posOf(cur?.n ?? rd.n, cur?.me ?? 0, seat);
  function nameOf(seat: number): string {
    const me = cur?.me ?? viewSeat();
    if (seat === me && !(cur?.watch ?? watching())) return L("Sen", "You");
    const bots = cur?.bots ?? human.map((x) => !x);
    if (online) return bots[seat] ? `Bot ${seat + 1}` : seat === 0 ? L("Oda sahibi", "Host") : L(`Oyuncu ${seat + 1}`, `Player ${seat + 1}`);
    if ((cur?.n ?? rd.n) === 4 && seat === (me + 2) % 4 && !(cur?.watch ?? watching())) return L("Eşin", "Partner");
    return `Bot ${seat + 1}`;
  }
  function teamName(t: number): string {
    const s = cur!;
    const mine = !s.watch && team(s.me) === t;
    if (s.n === 2) return nameOf(t);
    if (mine) return L("Siz", "You two");
    return s.watch ? L(`${t === 0 ? "1–3" : "2–4"} takımı`, `Team ${t === 0 ? "1–3" : "2–4"}`) : L("Rakipler", "Rivals");
  }
  const canPlay = () => !!cur && !cur.watch && cur.turn === cur.me && cur.phase === "play" && cur.hand.length > 0;

  // ----- painting
  function paint() {
    if (!cur) return;
    paintSeats();
    paintBoxes();
    paintPile();
    paintStock();
    paintMsg();
    paintHand();
    status();
    sidePanel.buttons([
      { icon: IC.coach, label: L("Koç", "Coach"), onclick: () => setCoach(!coachOn), on: coachOn },
      { icon: IC.count, label: L("Sayım", "Count"), onclick: () => { if (col.classList.contains("k-land")) document.documentElement.classList.add("tb-con"); countEl.closest(".sec")?.scrollIntoView({ behavior: "smooth", block: "start" }); } },
      { icon: IC.gear, label: L("Ayarlar", "Settings"), onclick: () => settings.open() },
    ]);
    table.className = "bt-table pi-table n" + cur.n + (cur.phase === "over" ? "" : " t" + rel(cur.turn));
    table.style.setProperty("--turn", SEAT_COL[cur.turn]);
    paintConsole();
  }
  function paintSeats() {
    const s = cur!;
    const used = new Set<number>();
    for (let seat = 0; seat < s.n; seat++) {
      const r = rel(seat);
      used.add(r);
      const el = seatEls[r];
      const on = s.turn === seat && s.phase !== "over";
      el.hidden = false;
      el.className = "bt-seat p" + r + (on ? " on" : "") + (r === 0 ? " me-seat" : "") + (seat === s.dealer ? " dealer" : "");
      el.style.setProperty("--c", SEAT_COL[seat]);
      const t = team(seat);
      const piN = s.log.filter((m) => m.s === seat && m.pisti).length;
      const won = h("span", { class: "pi-won", title: s.n === 2 ? L("Topladığı kartlar", "Cards taken") : L("Takımın topladığı kartlar", "Cards the side has taken") }, h("i", {}), h("b", {}, String(s.takenN[t])),
        piN ? h("em", { title: L("Pişti", "Pişti") }, "P".repeat(Math.min(3, piN))) : "");
      const backs = r === 0 ? "" : h("div", { class: "bt-backs" }, ...Array.from({ length: s.cnt[seat] }, () => h("i", {})));
      el.replaceChildren(
        h("i", { class: "bt-av" }, String(seat + 1)),
        h("div", { class: "bt-who" }, h("b", {}, nameOf(seat)), h("small", {}, s.n === 4 ? (t === team(s.me) && !s.watch ? L("sizin takım", "your side") : L(`takım ${t === 0 ? "1–3" : "2–4"}`, `team ${t === 0 ? "1–3" : "2–4"}`)) : `${s.sc[t]} ${L("puan", "pts")}`)),
        s.n === 2 || seat < 2 ? won : "", backs,
        on && s.bots[seat] ? h("span", { class: "bt-dots" }, h("i", {}), h("i", {}), h("i", {})) : "");
      el.title = seat === s.dealer ? L("Dağıtan", "Dealer") : "";
    }
    for (let r = 0; r < 4; r++) if (!used.has(r)) { seatEls[r].hidden = true; seatEls[r].replaceChildren(); }
  }
  function paintBoxes() {
    const s = cur!;
    const sc = [0, 1].map((t) => h("div", { class: "pi-tm" + (!s.watch && team(s.me) === t ? " mine" : "") },
      h("em", {}, teamName(t)), h("b", {}, String(s.sc[t])), h("small", {}, `${s.takenN[t]} ${L("kart", "cards")}${s.pisti[t].length ? " · " + s.pisti[t].length + "P" : ""}`)));
    scoreBox.replaceChildren(h("small", {}, L("PUAN", "SCORE") + " / " + s.target), ...sc);
    const per = dealsPerHand(s.n);
    infoEl.replaceChildren(h("small", {}, L("EL", "HAND")), h("b", {}, String(s.hist.length + (s.phase === "over" ? 0 : 1))),
      h("small", {}, L("DAĞITIM", "DEAL")), h("b", {}, `${Math.min(s.deals, per)}/${per}`));
  }
  const rotOf = (c: Card) => ((c * 37) % 17) - 8;
  function paintPile() {
    if (!cur) return;
    const s = cur;
    let cards = s.pile, hidden = s.hidden, cls = "";
    if (sweep && sweep.at === s.log.length) {
      const age = Date.now() - sweep.t;
      if (age < 1500) { cards = sweep.cards; hidden = 0; cls = age > 1000 ? " sweep w" + rel(sweep.to >= 0 ? sweep.to : s.dealer) : " won"; }
    }
    const key = cards.join(",") + "|" + hidden + cls;
    if (pileEl.dataset.k === key) return;
    pileEl.dataset.k = key;
    pileEl.className = "pi-pile" + cls;
    const showN = Math.min(cards.length - (cls ? 0 : 0), 7);
    const vis = cards.slice(Math.max(hidden, cards.length - showN));
    const els: HTMLElement[] = [];
    if (hidden) for (let i = 0; i < Math.min(3, hidden); i++) { const b = cardEl(-1, "pc under"); b.style.setProperty("--r", `${(i - 1) * 7}deg`); b.style.setProperty("--x", `${(i - 1) * 3}px`); els.push(b); }
    vis.forEach((c, i) => {
      const el = cardEl(c, "pc" + (i === vis.length - 1 ? " topc" : "") + (i === vis.length - 1 && !cls ? " fresh" : ""));
      const r = i === vis.length - 1 && !cls ? rotOf(c) * 0.4 : rotOf(c);
      el.style.setProperty("--r", r + "deg");
      el.dataset.rot = String(r);
      el.style.setProperty("--x", `${(i - vis.length + 1) * 2}px`);
      el.setAttribute("aria-label", cardName(c));
      els.push(el);
    });
    const n = cards.length;
    if (n) els.push(h("span", { class: "pi-cnt" }, String(n)));
    if (!n) els.push(h("span", { class: "pi-empty" }, L("yer boş", "empty")));
    pileEl.replaceChildren(...els);
    pileEl.setAttribute("aria-label", n ? L(`Yerde ${n} kart, üstte ${cardName(cards[n - 1])}`, `${n} cards on the table, ${cardName(cards[n - 1])} on top`) : L("Yer boş", "The table is empty"));
  }
  function paintStock() {
    const s = cur!;
    const k = `${s.stockN}|${s.bottom}`;
    if (stockEl.dataset.k === k) return;
    stockEl.dataset.k = k;
    const layers = Math.min(6, Math.ceil(s.stockN / 8));
    stockEl.hidden = s.stockN === 0;
    const bot = cardEl(s.bottom, "pc bottom");
    bot.setAttribute("aria-label", L(`Destenin altı: ${cardName(s.bottom)} (son elde dağıtana)`, `Bottom of the stock: ${cardName(s.bottom)} (goes to the dealer last)`));
    stockEl.replaceChildren(bot, ...Array.from({ length: layers }, (_, i) => { const b = cardEl(-1, "pc deck"); b.style.setProperty("--i", String(i)); return b; }),
      h("span", { class: "pi-cnt" }, String(s.stockN)));
    stockEl.title = L(`Destede ${s.stockN} kart`, `${s.stockN} cards in the stock`);
  }
  function paintMsg() {
    if (!cur) return;
    const s = cur;
    let m = "", tone = "";
    if (note) { m = note; tone = " bad"; }
    else if (s.phase === "over") m = handTitle(s);
    else if (s.watch) m = `${nameOf(s.turn)} ${L("oynuyor", "plays")}`;
    else if (s.turn === s.me) { tone = " mine"; m = sel >= 0 ? L("Oynamak için tekrar dokun", "Tap again to play") : s.pile.length ? L("Sıra sende", "Your turn") : L("Sıra sende: yer boş", "Your turn: the table is empty"); }
    else m = `${nameOf(s.turn)} ${L("oynuyor", "is playing")}`;
    msgEl.className = "bt-msg" + tone;
    msgEl.textContent = m;
  }
  function handTitle(s: Seen): string {
    const last = s.hist[s.hist.length - 1];
    if (!last) return "";
    const [a, b] = last.delta;
    if (s.watch || s.n === 4 && s.watch) return `${teamName(0)} ${a} · ${teamName(1)} ${b}`;
    const t = team(s.me);
    const me = last.delta[t], them = last.delta[1 - t];
    return me > them ? L(`Eli aldın: ${me}–${them}`, `Hand won: ${me}–${them}`) : me < them ? L(`Eli kaybettin: ${me}–${them}`, `Hand lost: ${me}–${them}`) : L(`Berabere: ${me}–${them}`, `Level: ${me}–${them}`);
  }
  function status() {
    const s = cur!;
    if (s.phase === "over") { host.status(handTitle(s) + (s.over ? " · " + L("maç bitti", "match over") : ""), s.watch ? "" : ""); return; }
    if (s.watch) { host.status(`${esc(nameOf(s.turn))} ${L("oynuyor", "to play")}`); return; }
    if (s.turn === s.me) host.status(L("Sıra sende", "Your turn"), "warn");
    else host.status(`<span class="spin"></span> ${esc(nameOf(s.turn))} ${L("oynuyor", "is playing")}`);
  }

  // ----- the hand
  let handKey = "";
  let coachMoves: MoveStat[] | null = null;
  function paintHand() {
    const s = cur!;
    const live = canPlay();
    const key = [s.d, s.deals, s.hand.join(","), sel, live, s.watch, s.pile.length ? s.pile[s.pile.length - 1] : -1, coachOn && coachMoves ? coachMoves.map((m) => m.c + ":" + m.ev.toFixed(1)).join(",") : ""].join("|");
    if (key === handKey) return;
    handKey = key;
    handEl.className = "bt-hand pi-hand" + (s.watch ? " watch" : "") + (live ? " live" : "") + (dealAnim ? " dealing" : "");
    if (dealAnim) { dealAnim = false; setTimeout(() => handEl.classList.remove("dealing"), 1200); }
    const cards = s.hand;
    const mid = (cards.length - 1) / 2;
    handEl.replaceChildren(h("div", { class: "bt-row" }, ...cards.map((c, i) => {
      const tk = live && takes(s.pile, c);
      const el = cardEl(c, "hc" + (c === sel ? " sel" : "") + (live ? " ok" : "") + (tk ? " tk" : ""));
      el.style.setProperty("--rot", `${((i - mid) * 2.2).toFixed(2)}deg`);
      el.style.setProperty("--dy", `${(Math.pow(i - mid, 2) * 1.2).toFixed(1)}px`);
      el.style.setProperty("--i", String(i));
      el.setAttribute("role", "button");
      el.setAttribute("tabindex", "0");
      el.setAttribute("aria-label", cardName(c) + (tk ? " · " + L("yeri alır", "takes the pile") : ""));
      const cm = coachOn && coachMoves && live ? coachMoves.find((m) => m.c === c) : null;
      if (cm) el.append(h("span", { class: "bt-pct" + (cm.ev < 0 ? " neg" : ""), title: L("Beklenen puan", "Expected points") }, (cm.ev > 0 ? "+" : "") + cm.ev.toFixed(1)));
      el.addEventListener("pointerdown", (e) => down(e, c, el));
      el.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); tapCard(c, false); } });
      return el;
    })));
  }
  function tapCard(c: Card, mouse: boolean) {
    const s = cur;
    if (!s || s.watch) return;
    if (!canPlay()) { if (s.phase === "play") { sel = sel === c ? -1 : c; pistiS.lift(); paintHand(); paintMsg(); } return; }
    if (mouse || sel === c) { sel = -1; send(c); return; }
    sel = c;
    pistiS.lift();
    paintHand(); paintMsg();
  }
  let dr: { c: Card; el: HTMLElement; x: number; y: number; id: number; drag: boolean; mouse: boolean } | null = null;
  function down(e: PointerEvent, c: Card, el: HTMLElement) {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    dr = { c, el, x: e.clientX, y: e.clientY, id: e.pointerId, drag: false, mouse: e.pointerType === "mouse" };
    try { el.setPointerCapture(e.pointerId); } catch { /* ignore */ }
  }
  host.on("pointermove", (e) => {
    if (!dr || e.pointerId !== dr.id) return;
    const dy = e.clientY - dr.y, dx = e.clientX - dr.x;
    if (!dr.drag && dy < -14 && Math.abs(dy) > Math.abs(dx) && canPlay()) { dr.drag = true; dr.el.classList.add("drag"); }
    if (dr.drag) dr.el.style.setProperty("--drag", `translate(${dx}px, ${Math.min(0, dy)}px)`);
  });
  host.on("pointerup", (e) => {
    if (!dr || e.pointerId !== dr.id) return;
    const d = dr; dr = null;
    if (!d.drag) { tapCard(d.c, d.mouse); return; }
    d.el.classList.remove("drag"); d.el.style.removeProperty("--drag");
    if (e.clientY - d.y < -60 && canPlay()) { sel = -1; send(d.c); }
  });
  host.on("pointercancel", () => { if (dr) { dr.el.classList.remove("drag"); dr.el.style.removeProperty("--drag"); dr = null; } });
  host.on("keydown", (e) => {
    if (e.key === "Escape" && sel >= 0) { sel = -1; paintHand(); paintMsg(); }
    const n = Number(e.key);
    if (n >= 1 && n <= 4 && cur && canPlay() && cur.hand[n - 1] !== undefined && !(e.target as HTMLElement).closest("input,textarea")) tapCard(cur.hand[n - 1], false);
  });

  // ----- end of hand
  function showEnd() {
    const s = cur!;
    const last = s.hist[s.hist.length - 1];
    if (!last) return;
    const canNext = !online || isHost;
    const mine = s.watch ? -1 : team(s.me);
    const w = s.over ? (s.sc[0] > s.sc[1] ? 0 : 1) : -1;
    const iWon = s.over && mine >= 0 && w === mine;
    const row = (label: string, f: (t: number) => string | number, cls = "") => h("tr", { class: cls }, h("td", {}, label), ...[0, 1].map((t) => h("td", { class: t === mine ? "me" : "" }, String(f(t)))));
    const tbl = h("table", { class: "bt-sct pi-sct" },
      h("tr", {}, h("th", {}, ""), ...[0, 1].map((t) => h("th", { style: `color:${SEAT_COL[t]}` }, teamName(t)))),
      row(L("Kart", "Cards"), (t) => last.cards[t]),
      row(L("En çok kart", "Most cards"), (t) => last.most[t] ? "+3" : "–"),
      row(L("As, vale, ♣2, ♦10", "Aces, jacks, ♣2, ♦10"), (t) => last.points[t]),
      row(L("Pişti", "Pişti"), (t) => last.pisti[t] ? `${last.piN[t].length} · +${last.pisti[t]}` : "–"),
      row(L("Bu el", "This hand"), (t) => "+" + last.delta[t], "sum"),
      row(L("Toplam", "Total"), (t) => s.sc[t], "tot"));
    const rec = REC.get();
    const centre = s.centre ? h("p", { class: "bt-ends" }, L("Ortadaki kapalı kartlar: ", "The face-down centre cards: "), h("span", { html: s.centre.slice(0, 3).map(chip).join("") })) : "";
    endEl.className = "bt-end" + (iWon || (!s.over && mine >= 0 && last.delta[mine] > last.delta[1 - mine]) ? " good" : "");
    endEl.replaceChildren(h("div", { class: "bt-endbox" + (s.over ? " match" : "") },
      s.over ? h("div", { class: "bt-crown", "aria-hidden": "true" }, iWon ? "★" : "♣") : "",
      h("b", { class: "bt-endt" }, s.over ? (iWon ? L("Maçı kazandın!", "You won the match!") : s.watch ? L("Maç bitti", "Match over") : L("Maçı kaybettin", "You lost the match")) : handTitle(s)),
      s.over ? h("p", { class: "bt-ends champ" }, L("Kazanan: ", "Winner: ") + teamName(w) + ` · ${s.sc[w]}–${s.sc[1 - w]}`) : h("p", { class: "bt-ends" }, L(`${s.target} puana kadar · ${s.hist.length}. el`, `Playing to ${s.target} · hand ${s.hist.length}`)),
      tbl, centre,
      s.over && !s.watch ? h("p", { class: "bt-ends recs" }, L(`Maçlar: ${rec.won}/${rec.played} · seri ${rec.streak} · pişti ${rec.pisti}`, `Matches: ${rec.won}/${rec.played} · streak ${rec.streak} · piştis ${rec.pisti}`)) : "",
      h("div", { class: "bt-enda" },
        canNext ? h("button", { class: "btn pri", onclick: () => { endEl.hidden = true; s.over ? startMatch() : startRound(); } }, s.over ? L("Yeni maç", "New match") : L("Sonraki el", "Next hand"))
          : h("span", { class: "hint" }, L("Oda sahibi sonraki eli başlatacak…", "The host starts the next hand…")),
        h("button", { class: "btn", onclick: () => { endEl.hidden = true; peek.hidden = false; } }, L("Masaya bak", "Look at the table")))));
    endEl.hidden = false;
    peek.hidden = true;
    clock.stop();
    tips.hide();
  }

  // ----- console
  let coachKey = "", readKey = "", coachSeq = 0, readSeq = 0;
  function know(s: Seen): Knowledge {
    return {
      n: s.n, me: s.me, hand: s.hand.slice(), pile: s.pile.slice(), hidden: s.hidden, played: s.log.map((m) => m.c), centre: s.centre,
      bottom: s.bottom, stock: s.stockN, dealer: s.dealer, cnt: s.cnt, takenN: s.takenN, last: s.stockN === 0 && s.cnt.reduce((a, b) => a + b, 0) === 1,
    };
  }
  function setCoach(v: boolean) { coachOn = v; save("pisti.coach", v); coachKey = ""; handKey = ""; paintCoachToggle(); paint(); }
  function paintCoachToggle() {
    const box = h("input", { type: "checkbox", onchange: (e: Event) => setCoach((e.target as HTMLInputElement).checked) }) as HTMLInputElement;
    box.checked = coachOn;
    coachRow.replaceChildren(box, h("span", {}, L("Koç: kartlarımın beklenen puanını göster", "Coach: show my cards' expected points")));
  }
  function paintConsole() {
    const s = cur!;
    paintThought(s);
    paintScores(s);
    const ck = [coachOn, s.d, s.log.length, s.turn, s.watch].join("|");
    if (ck !== coachKey) {
      coachKey = ck;
      coachMoves = null;
      coachBody.replaceChildren();
      if (coachOn && canPlay()) {
        const seq = ++coachSeq;
        coachBody.innerHTML = `<p class="bt-p"><span class="spin"></span> ${L("Kartların tartılıyor…", "Weighing your cards…")}</p>`;
        think<PlayResult>("pisti.play", { k: know(s), level: "hard" }).promise.then((res) => {
          if (seq !== coachSeq || host.closed) return;
          coachMoves = res.moves;
          coachBody.innerHTML = `<p class="bt-p">${L("Koç: her kartın bu deste sonuna kadar beklenen puan farkı", "Coach: each card's expected point margin to the end of this deal")}</p>` + movesTable(res.moves) + meta(res);
          handKey = ""; paintHand();
        }).catch(() => {});
      }
    }
    const rk = [s.d, s.log.length, s.deals, s.me].join("|");
    if (rk !== readKey) {
      readKey = rk;
      const seq = ++readSeq;
      think<Read>("pisti.read", { k: know(s) }).promise.then((r) => { if (seq === readSeq && !host.closed && cur) renderCount(cur, r); }).catch(() => {});
    }
  }
  const meta = (r: { samples?: number; ms?: number }) => r.samples ? `<p class="bt-meta">${L(`${r.samples} olası dağıtım × deste sonuna kadar oyun · ${r.ms} ms`, `${r.samples} sampled deals × played to the end of the deal · ${r.ms} ms`)}</p>` : `<p class="bt-meta">${L("Tek adımlık beklenen değer (kart sayarak)", "One-step expected value (by counting cards)")}</p>`;
  function movesTable(moves: MoveStat[]): string {
    const max = Math.max(1, ...moves.map((m) => Math.abs(m.ev)));
    return `<div class="bt-mv pi-mv">${moves.map((m, i) => {
      const what = m.take ? (m.pisti ? L(`alır · pişti +${m.pisti}`, `takes · pişti +${m.pisti}`) : L("yeri alır", "takes the pile")) : L(`rakibin alma şansı %${Math.round(m.risk * 100)}`, `rival takes it: ${Math.round(m.risk * 100)}%`);
      return `<div class="${i === 0 ? "top" : ""}${m.ev < 0 ? " neg" : ""}">${chip(m.c)}<i><u style="width:${Math.round((Math.abs(m.ev) / max) * 100)}%"></u></i><b>${m.ev > 0 ? "+" : ""}${m.ev.toFixed(1)}</b><small>${what}</small></div>`;
    }).join("")}</div>`;
  }
  function paintThought(s: Seen) {
    const th = s.th;
    if (!th) { foreBody.innerHTML = `<p class="bt-p">${L("Bir bot kart attığında neden o kartı seçtiğini burada söyler.", "When a bot plays, it says here why it chose that card.")}</p>`; return; }
    const who = esc(nameOf(th.s));
    const head = `<div class="bt-th"><b>${who}</b> ${L("attı", "played")} ${chip(th.c)}</div>`;
    const q = th.take ? (th.pisti ? L(`“Pişti! +${th.pisti}”`, `“Pişti! +${th.pisti}”`) : L("“Yeri aldım.”", "“I'll take that.”"))
      : L(`“Bunu bırakmak en az riskli (${th.ev > 0 ? "+" : ""}${th.ev.toFixed(1)}).”`, `“This is the safest to leave (${th.ev > 0 ? "+" : ""}${th.ev.toFixed(1)}).”`);
    const mv = th.moves && th.moves.length > 1 ? `<p class="bt-p">${L("Tarttığı kartlar: beklenen puan farkı", "Cards it weighed: expected point margin")}</p>` + movesTable(th.moves) : "";
    foreBody.innerHTML = `${head}<p class="bt-q">${q}</p>${mv}${mv ? meta(th) : ""}` + (s.watch ? "" : `<p class="bt-p">${L("Bot senin kartlarını görmez: oynanan her kartı sayar, görünmeyen kartlardan rakibin elinde ne olabileceğini hesaplar.", "The bot can't see your cards: it counts every card played and works out from the unseen ones what its rival might hold.")}</p>`);
  }
  function renderCount(s: Seen, r: Read) {
    const order = [12, 9, 11, 10, 8, 7, 6, 5, 4, 3, 2, 1, 0];
    const cells = order.map((rk) => {
      const out = r.out[rk];
      const p = r.pNext[rk];
      const mine = s.hand.filter((c) => rankOf(c) === rk).length;
      return `<div class="pi-rk${out === 0 ? " gone" : ""}${rk === JACK ? " j" : ""}"><b>${RANKS[rk]}</b><span class="pi-dots">${"●".repeat(out)}${"○".repeat(Math.max(0, 4 - out - mine))}${mine ? `<em>${"■".repeat(mine)}</em>` : ""}</span><small>${Math.round(p * 100)}%</small></div>`;
    }).join("");
    const nx = esc(nameOf(r.next));
    const bot = r.bottomAt >= 0 ? L(`Alttaki ${chip(s.bottom)} şu an ${esc(nameOf(r.bottomAt))} elinde.`, `The bottom card ${chip(s.bottom)} is now in ${esc(nameOf(r.bottomAt))}'s hand.`)
      : r.bottomAt === -1 ? L(`Alttaki ${chip(s.bottom)} destede; son dağıtımda ${esc(nameOf(s.dealer))} alacak.`, `The bottom card ${chip(s.bottom)} is in the stock; ${esc(nameOf(s.dealer))} gets it in the last deal.`) : "";
    countEl.innerHTML = `<div class="pi-count">${cells}</div>` +
      `<p class="bt-p">${L(`● görünmeyen, ○ görüldü (oynandı, yerde ya da destenin altında), ■ senin. Yüzde: sıradaki oyuncunun (${nx}) o karttan en az birini tutma olasılığı. Görünmeyen ${r.pool} kart.`, `● unseen, ○ seen (played, on the table or under the stock), ■ yours. Percent: the chance the next player (${nx}) holds at least one. ${r.pool} cards unseen.`)}</p>` +
      `<p class="bt-p">${L(`Yerdeki kartların değeri: <b>${r.pileVal.toFixed(1)}</b> puan (kart sayısı payı dahil).`, `The pile is worth <b>${r.pileVal.toFixed(1)}</b> points (counting its share of “most cards”).`)} ${bot}</p>`;
  }
  function paintScores(s: Seen) {
    const head = `<tr><th></th>${[0, 1].map((t) => `<th style="color:${SEAT_COL[t]}">${esc(teamName(t))}</th>`).join("")}</tr>`;
    let run = [0, 0];
    const rows = s.hist.map((hh, i) => {
      run = run.map((v, t) => v + hh.delta[t]);
      return `<tr><td>${i + 1}</td>${run.map((v, t) => `<td class="${hh.delta[t] > hh.delta[1 - t] ? "w" : ""}">${v}<small>+${hh.delta[t]}${hh.piN[t].length ? " · " + hh.piN[t].length + "P" : ""}</small></td>`).join("")}</tr>`;
    }).join("");
    const live = s.phase === "play" ? (() => {
      const pts = [0, 1].map((t) => s.log.filter((m) => team(m.s) === t).reduce((a, m) => a + m.pisti, 0));
      return `<p class="bt-p">${L(`Bu el: ${teamName(0)} ${s.takenN[0]} kart, ${teamName(1)} ${s.takenN[1]} kart. Piştiler: ${pts[0]} – ${pts[1]}.`, `This hand: ${teamName(0)} ${s.takenN[0]} cards, ${teamName(1)} ${s.takenN[1]} cards. Piştis: ${pts[0]} – ${pts[1]}.`)}</p>`;
    })() : "";
    scoreEl.innerHTML = `<table class="bt-st">${head}${rows || `<tr><td colspan="3" class="e">${L("Henüz el bitmedi", "No hand finished yet")}</td></tr>`}</table>${live}` +
      `<p class="bt-p">${L(`${s.target} puana ulaşan ve önde olan kazanır.`, `First to ${s.target}, and ahead, wins.`)}</p>`;
  }
  function paintRules() {
    rulesEl.replaceChildren(h("div", { class: "bt-rules", html: L(
      `<p><b>Pişti</b>, 52 kart. İki kişi karşı karşıya ya da dört kişi karşılıklı eşli. Oyun sağa döner.</p>
<ul><li><b>Dağıtım:</b> ortaya dört kart, üçü kapalı, en üstteki açık (vale olamaz). Destenin en alttaki kartı açık gösterilir, vale olamaz ve son dağıtımda dağıtana gider. Herkese dörder kart; kartlar bitince yeniden dörder (iki kişide 6, dört kişide 3 dağıtım).</li>
<li><b>Almak:</b> yerdeki en üst kartla aynı kartı atan bütün yeri alır. Vale her yeri alır. Yer boşsa attığın kart yere açılır.</li>
<li><b>Pişti:</b> yerde tek kart varken aynısıyla almak <b>10</b> puan; tek valeyi valeyle almak <b>20</b>. Valeyle başka tek kartı almak pişti sayılmaz. Elin en son kartı pişti yapmaz.</li>
<li><b>Son:</b> el bitince yerde kalanlar en son alan tarafa gider.</li>
<li><b>Puan:</b> her as 1, her vale 1, sinek 2 = 2, karo 10 = 3, en çok kart 3 (26–26 ise kimse almaz), piştiler.</li>
<li><b>Maç:</b> bir el sonunda ${"151"} (ya da seçilen puana) ulaşan ve önde olan kazanır; eşitlikte bir el daha oynanır.</li></ul>
<p class="bt-var">Masadan masaya değişen kurallarda en yaygınını seçtik (pagat.com ve Türk masaları). Bazı masalarda her kart 1 puan sayılır, vale ile tek kartı almak da pişti sayılır ya da oyun 101'e oynanır.</p>`,
      `<p><b>Pişti</b> (Turkish fishing game), 52 cards. Two players head to head, or four in partnerships across the table. Play goes to the right.</p>
<ul><li><b>Deal:</b> four cards to the middle, three face down and the top one face up (never a jack). The stock's bottom card is shown, is never a jack and goes to the dealer in the last deal. Four cards each; when they're played, four more (6 deals with two players, 3 with four).</li>
<li><b>Taking:</b> a card of the same rank as the top card takes the whole pile. A jack takes any pile. On an empty table your card just starts a new pile.</li>
<li><b>Pişti:</b> taking a lone card with its twin scores <b>10</b>; a lone jack with a jack <b>20</b>. A jack taking any other lone card is no pişti. The hand's very last card scores no pişti.</li>
<li><b>End:</b> when the hand is over, whatever is left on the table goes to the side that took last.</li>
<li><b>Points:</b> each ace 1, each jack 1, ♣2 = 2, ♦10 = 3, most cards 3 (nobody at 26–26), plus the piştis.</li>
<li><b>Match:</b> after a hand, the side at or over 151 (or the score chosen) and ahead wins; a tie plays another hand.</li></ul>
<p class="bt-var">Tables differ; these are the most common rules (pagat.com and Turkish tables). Some count every card as a point, count a jack on any lone card as a pişti, or play to 101.</p>`) }));
    void C2; void D10; void cardPoints; void isJack; void score;
  }

  // ----- sizes
  function size() {
    const w = playEl.clientWidth || col.clientWidth || 360;
    const land = col.classList.contains("k-land");
    const fitH = (parseFloat(col.style.getPropertyValue("--fit")) || window.innerHeight) - Math.max(0, playEl.getBoundingClientRect().top - col.getBoundingClientRect().top);
    // four cards: big and clear
    let cw = Math.min(land ? 92 : 104, Math.floor((w - 40) / 4.2));
    if (land) cw = Math.min(cw, Math.floor((fitH * 0.36) / (1.4 * 0.78)));
    else cw = Math.min(cw, Math.max(58, Math.floor((fitH * 0.26) / 1.4)));
    cw = Math.max(44, cw);
    const ch = Math.round(cw * 1.4);
    const handH = land ? Math.round(ch * 0.78) + 10 : ch + 30;
    const tableH = land ? Math.max(180, fitH - handH - 12) : Math.max(280, Math.min(fitH - handH - 14, w * 1.05, 560));
    const tc = Math.round(Math.max(44, Math.min(96, Math.min(w * 0.9, tableH) * (land ? 0.24 : 0.2))));
    col.style.setProperty("--cw", cw + "px");
    col.style.setProperty("--ov", Math.round(-cw * 0.08) + "px");
    col.style.setProperty("--tc", tc + "px");
    col.style.setProperty("--th", tableH + "px");
  }
  host.on("resize", () => requestAnimationFrame(size));
  const ro = typeof ResizeObserver === "function" ? new ResizeObserver(() => size()) : null;
  ro?.observe(col);
  host.onExit(() => ro?.disconnect());
  size();
  setTimeout(size, 150);
  void reduced;

  if (!party.active) solo();
}
