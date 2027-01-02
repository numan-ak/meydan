// Pis Yedili: the stock and the discard pile in the middle of the felt, the rivals around it, your hand
// fanned at the bottom. Tap a card to lift it, tap again (or drag it up) to play; a jack asks for a suit.
// Tap the stock (or "Draw") when you can't or won't play. 2–4 players.
import { h, segmented, esc } from "../../core/dom";
import { L } from "../../core/i18n";
import { partyPanel, type SeatInfo } from "../../core/party";
import type { Host } from "../../core/shell";
import { sfx } from "../../core/sfx";
import { bump, load, save } from "../../core/store";
import { think } from "../../core/ai";
import { fit, howTo, side, ICON } from "../chess/kit";
import { cardEl, cardName, chip, suitChip, suitName, suitSvg } from "../batak/cards";
import { sortHand } from "../batak/engine";
import { Clock, Tips, choiceRow, fly, holdUntil, immersive, rectOf, sheet, stats } from "../okey/tablekit";
import { SEAT_COL, posOf, seatMap } from "../pisti/seats";
import { quickAct, type Cand, type Knowledge, type Level, type PlayResult, type Read } from "./ai";
import {
  ACE, EIGHT, JACK, SEVEN, act, book, canDraw, cardPenalty, deal, handPenalty, leaders, legal, matchOver, newMatch, rankOf, suitOf,
  type Act, type Card, type Ev, type HandRecord, type Match, type Round,
} from "./engine";
import { yediliS } from "./sound";
import "../batak/batak.css";
import "../pisti/pisti.css";
import "./yedili.css";

type Mode = "play" | "watch";
const SPEED = /[?&]hizli\b/.test(location.search) ? 0.05 : 1;

interface Thought { s: number; a: Act; cands?: Cand[]; samples?: number; ms?: number; win: number; u: number }
interface Seen {
  to: number; me: number; d: number; n: number; hand: Card[]; cnt: number[]; pile: Card[]; suit: number; dir: 1 | -1; pending: number;
  drew: boolean; drawn: Card; turn: number; dealer: number; stockN: number; log: Ev[]; start: Card; phase: "play" | "over"; winner: number;
  sc: number[]; hist: HandRecord[]; hands: number; over: boolean; bots: boolean[]; th: Thought | null; watch: boolean; reveal: Card[][] | null;
}

const ic = (d: string) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
const IC = {
  coach: ICON.bulb, gear: ICON.gear,
  sort: ic(`<path d="M4 7h10M4 12h7M4 17h4"/><path d="M17 6v12M14 15l3 3 3-3"/>`),
};
const REC = stats("yedili.stats", { played: 0, won: 0, hands: 0, out: 0, sevens: 0, bestStreak: 0, streak: 0, lowMatch: 0 });

export function mount(host: Host): void {
  let mode: Mode = load<Mode>("yedili.mode", "play");
  let players = Math.min(4, Math.max(2, load<number>("yedili.players", 4)));
  let level: Level = load<Level>("yedili.level", "normal");
  let length = load<number>("yedili.hands", 5);
  let coachOn = load<boolean>("yedili.coach", false);
  let timerSecs = load<number>("yedili.timer", 0);
  let sortMode = load<string>("yedili.sort", "suit");
  immersive(host, "bt-on");

  let match: Match = newMatch(players, length, 0);
  let rd: Round = deal(players, 0, Math.random);
  let human = [true, false, false, false];
  let online = false, isHost = true, mySeat = 0;
  let toGame: number[] = [0, 1, 2, 3], toParty: number[] = [0, 1, 2, 3];
  let lastSeats: SeatInfo[] = [];
  let cur: Seen | null = null;
  let epoch = 0, botT = 0, nextT = 0, dealNo = 0, noteT = 0;
  let thought: Thought | null = null;
  let sel: Card = -1, note = "", jackPick: Card = -1;
  let endShown = -1, dealAnim = false;

  // ----- DOM
  const seatEls = [0, 1, 2, 3].map(() => h("div", { class: "bt-seat" }));
  const stockEl = h("button", { class: "ye-stock", type: "button", "aria-label": L("Desteden kart çek", "Draw from the stock"), onclick: () => tryDraw() });
  const pileEl = h("div", { class: "ye-pile", role: "img" });
  const suitEl = h("div", { class: "ye-suit" });
  const dirEl = h("div", { class: "ye-dir", "aria-hidden": "true" });
  const penEl = h("div", { class: "ye-pen", "aria-live": "polite" });
  const mid = h("div", { class: "ye-mid" }, dirEl, stockEl, pileEl, suitEl, penEl);
  const scoreBox = h("div", { class: "bt-koz ye-sbox" });
  const infoEl = h("div", { class: "bt-info" });
  const msgEl = h("div", { class: "bt-msg", role: "status" });
  const actEl = h("div", { class: "ye-acts" });
  const dlgEl = h("div", { class: "bt-dlg", hidden: true });
  const table = h("div", { class: "bt-table pi-table ye-table" }, scoreBox, seatEls[2], infoEl, seatEls[3], mid, seatEls[1], seatEls[0], msgEl, actEl, dlgEl);
  ["tl", "top", "tr", "left", "mid", "right", "bl", "bot", "br"].forEach((a, i) => (table.children[i] as HTMLElement).style.gridArea = a);
  const handEl = h("div", { class: "bt-hand ye-hand", role: "group", "aria-label": L("Elindeki kartlar", "Your cards") });
  const clkEl = h("div", { class: "tb-clk", hidden: true }, h("i", {}));
  const handWrap = h("div", { class: "bt-handw" }, clkEl, handEl);
  const endEl = h("div", { class: "bt-end", hidden: true });
  const peek = h("button", { class: "bt-peek", hidden: true, onclick: () => { peek.hidden = true; endEl.hidden = false; } }, L("Sonuç", "Result"));
  const playEl = h("div", { class: "bt-play" }, table, handWrap, endEl, peek);
  const tips = new Tips(table, "yedili");
  const clock = new Clock((f, secs) => { clkEl.hidden = f < 0; clkEl.style.setProperty("--f", String(Math.max(0, f))); clkEl.classList.toggle("low", f >= 0 && secs <= 5); });
  host.onExit(() => clock.stop());
  const col = h("div", { class: "bt-col pi-col ye-col" }, playEl);
  host.stage.append(col);
  howTo(col, "yedili", () => L("Elindeki kartları ilk bitiren kazanır. Yerdeki kartla aynı renk ya da aynı sayı at; vale her şeyin üstüne gider ve rengi sen seçersin. 7 atılınca sıradaki 2 kart çeker (7 ile karşılık verirse ceza büyür), 8 sıradakini atlatır, as yönü çevirir.",
    "First to empty their hand wins. Play the same suit or the same rank as the top card; a jack goes on anything and you name the suit. A 7 makes the next player draw 2 (answer with a 7 and it grows), an 8 skips the next player, an ace reverses."), playEl);
  fit(host, col);
  col.addEventListener("click", (e) => { if ((e.target as HTMLElement).closest(".k-howx")) requestAnimationFrame(() => size()); });
  const sidePanel = side(host, col);

  // ----- controls
  const newBtn = h("button", { class: "btn pri", "data-keep": true, onclick: () => newMatchNow() }, L("Yeni maç", "New match"));
  const pSeg = segmented<string>([["2", L("2 kişi", "2 players")], ["3", L("3 kişi", "3 players")], ["4", L("4 kişi", "4 players")]], String(players), (v) => setPlayers(Number(v)));
  const levelSeg = segmented<Level>([["easy", L("Kolay", "Easy")], ["normal", L("Normal", "Normal")], ["hard", L("Zor", "Hard")]], level, (v) => setLevel(v));
  host.controls.append(pSeg, levelSeg, h("button", { class: "btn", "data-keep": true, onclick: () => settings.open() }, L("Masa ayarları", "Table settings")), newBtn);
  function newMatchNow() { if (!online) solo(); else if (isHost) startMatch(); }
  function setPlayers(v: number) { players = Math.min(4, Math.max(2, v)); save("yedili.players", players); pSeg.querySelectorAll("button").forEach((b) => b.classList.toggle("on", b.dataset.v === String(players))); if (!online) solo(); else if (isHost) startMatch(); }
  function setMode(m: Mode) { mode = m; save("yedili.mode", m); if (!online) solo(); }
  function setLevel(v: Level) { level = v; save("yedili.level", v); levelSeg.querySelectorAll("button").forEach((b) => b.classList.toggle("on", b.dataset.v === v)); }
  function setLength(v: number) { length = v; save("yedili.hands", v); if (!online || isHost) { match.hands = Math.max(v, match.history.length + (rd.phase === "over" ? 0 : 1)); publish(); } }
  function setSort(v: string) { sortMode = v; save("yedili.sort", v); handKey = ""; if (cur) paintHand(); }

  const settings = sheet(playEl, () => L("Masa ayarları", "Table settings"), () => paintSettings());
  function paintSettings() {
    const lock = online && !isHost;
    settings.body.replaceChildren(
      lock ? h("p", { class: "tb-rn" }, L("Çevrim içi odada maç ayarlarını oda sahibi seçer.", "In an online room the host picks the match settings.")) : "",
      !lock ? choiceRow<number>(L("Oyuncu", "Players"), [[2, "2"], [3, "3"], [4, "4"]], players, (v) => { setPlayers(v); settings.close(); }) : "",
      !online ? choiceRow<Mode>(L("Oyun", "Game"), [["play", L("Sen oyna", "You play")], ["watch", L("Botları izle", "Watch the bots")]], mode, (m) => { setMode(m); settings.close(); }) : "",
      !lock ? choiceRow<Level>(L("Bot seviyesi", "Bot level"), [["easy", L("Kolay", "Easy")], ["normal", L("Normal", "Normal")], ["hard", L("Zor", "Hard")]], level, (v) => setLevel(v),
        L("Botlar rakiplerin ellerini tahmin edip her hamleyi onlarca kez sonuna kadar oynar; zor bot daha çok dener.", "Bots guess the rivals' hands and play every move out dozens of times; hard bots try more.")) : "",
      !lock ? choiceRow<number>(L("Maç uzunluğu", "Match length"), [[3, L("3 el", "3 hands")], [5, L("5 el", "5 hands")], [10, L("10 el", "10 hands")]], length, (v) => setLength(v),
        L("Bu kadar elden sonra en az cezası olan kazanır.", "After this many hands the lowest total wins.")) : "",
      choiceRow<string>(L("Elini diz", "Sort your hand"), [["suit", L("Renge göre", "By suit")], ["rank", L("Sayıya göre", "By rank")]], sortMode, (v) => setSort(v)),
      choiceRow<number>(L("Hamle süresi", "Turn timer"), [[0, L("Kapalı", "Off")], [30, L("30 sn", "30 s")], [15, L("15 sn", "15 s")]], timerSecs, (v) => { timerSecs = v; save("yedili.timer", v); clock.stop(); syncClock(); },
        L("Süre dolarsa senin yerine mantıklı bir hamle yapılır. Uygulama arka plandayken süre durur.", "When time runs out a sensible move is made for you. The timer stops while the app is in the background.")),
      choiceRow<string>(L("Koç", "Coach"), [["0", L("Kapalı", "Off")], ["1", L("Açık", "On")]], coachOn ? "1" : "0", (v) => setCoach(v === "1"),
        L("Açıkken kartlarının üstünde eli kazanma şansını gösterir.", "When on, shows each playable card's chance to win the hand.")),
      h("div", { class: "tb-row" }, h("span", { class: "tb-rl" }, L("Rekorların", "Your records")), recordsEl()),
      h("div", { class: "tb-acts" },
        !lock ? h("button", { class: "btn pri", type: "button", onclick: () => { settings.close(); newMatchNow(); } }, L("Yeni maç", "New match")) : "",
        h("button", { class: "btn", type: "button", onclick: () => { tips.reset(); save("howto.yedili", false); settings.close(); paint(); } }, L("İpuçlarını yeniden göster", "Show tips again")),
        h("button", { class: "btn", type: "button", onclick: () => { settings.close(); if (col.classList.contains("k-land")) document.documentElement.classList.add("tb-con"); col.closest(".game")?.querySelector(".sec.vs")?.scrollIntoView({ behavior: "smooth", block: "start" }); } }, L("Arkadaşlarınla oyna", "Play with friends"))));
  }
  function recordsEl(): HTMLElement {
    const r = REC.get();
    const cell = (v: string | number, t: string, hi = false) => h("div", { class: "tb-rec" + (hi ? " hi" : "") }, h("b", {}, String(v)), h("small", {}, t));
    return h("div", { class: "tb-recs" },
      cell(`${r.won}/${r.played}`, L("maç kazandın", "matches won"), true), cell(`${r.out}/${r.hands}`, L("ilk bitirdiğin el", "hands you went out")),
      cell(r.sevens, L("attığın 7", "sevens played")), cell(r.lowMatch || "–", L("en düşük maç cezası", "lowest match total")), cell(r.bestStreak, L("en uzun seri", "best streak")));
  }

  // ----- console
  const foreEl = host.section(L("Botun aklından", "The bot's thinking"));
  const readEl = host.section(L("Rakipleri okuma", "Reading the rivals"));
  const scoreEl = host.section(L("Puan tablosu", "Score table"));
  const rulesEl = host.section(L("Kurallar", "Rules"));
  for (const el of [foreEl, readEl]) el.closest(".sec")!.classList.add("keep");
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
      const x = readAct(d);
      if (x) hostAct(g, x);
    },
    state(d: unknown) { const s = d as Seen; if (!s || isHost || s.to !== mySeat) return; receive(s); },
    exit() { online = false; isHost = true; mySeat = 0; newBtn.style.display = ""; solo(); },
  };
  const party = partyPanel(host, "yedili", hooks, {
    intro: () => L("Dört kişiye kadar: bir oda kur, kodu gönder. Masadaki oyuncu sayısını oda sahibi seçer (gelen kişi sayısından az olamaz); boş koltuklara botlar oturur, bağlantısı kopanın yerine de bot oynar. Masayı oda sahibinin tarayıcısı yönetir; her ekranda yalnız kendi kartların görünür, ama mesajlar herkese açık bir aktarıcıdan geçtiği için meraklı biri trafiği okuyabilir.",
      "Up to four players: open a room and send the code. The host picks how many seats the table has (never fewer than the people who came); bots take the empty seats and stand in for anyone who drops out. The host's browser runs the table; each screen shows only its own cards, but the messages pass through a public relay, so a determined player could read the traffic."),
  });
  function readAct(d: unknown): Act | null {
    const o = d as { a?: string; c?: number; suit?: number } | null;
    if (!o || typeof o.a !== "string") return null;
    if (o.a === "draw") return { a: "draw" };
    if (o.a === "pass") return { a: "pass" };
    if (o.a === "play" && typeof o.c === "number") return { a: "play", c: Math.floor(o.c), suit: typeof o.suit === "number" ? Math.floor(o.suit) : undefined };
    return null;
  }
  function setHumans(seats: SeatInfo[]) {
    lastSeats = seats;
    human = Array.from({ length: rd.n }, (_, g) => { const p = toParty[g]; return p >= 0 && !!seats[p]?.human && (seats[p].on || p === mySeat); });
  }
  const resend = window.setInterval(() => { if (online && isHost && party.active) publish(true); }, 3000);
  host.onExit(() => { clearInterval(resend); clearTimeout(botT); clearTimeout(nextT); clearTimeout(noteT); });

  // ----- host / solo
  const watching = () => !online && mode === "watch";
  const viewSeat = () => (online ? (toGame[mySeat] ?? 0) : 0);
  function solo() { online = false; isHost = true; mySeat = 0; toGame = [0, 1, 2, 3]; toParty = [0, 1, 2, 3]; startMatch(); }
  function startMatch(seats?: SeatInfo[]) {
    let n = players;
    if (online) {
      const ss = seats ?? lastSeats;
      const hu = ss.map((x) => x.human);
      n = Math.max(n, hu.filter(Boolean).length);
      const m = seatMap(n, hu);
      toGame = m.toGame; toParty = m.toParty;
      lastSeats = ss;
    }
    match = newMatch(n, length, Math.floor(Math.random() * n));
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
    if (th && (forOther || !watching())) th = { ...th, cands: undefined };
    return {
      to: toParty[s] ?? s, me: s, d: dealNo, n: rd.n, hand: rd.hands[s].slice(), cnt: rd.hands.map((x) => x.length), pile: rd.pile.slice(), suit: rd.suit, dir: rd.dir,
      pending: rd.pending, drew: rd.drew && rd.turn === s, drawn: rd.turn === s ? rd.drawn : -1, turn: rd.turn, dealer: rd.dealer, stockN: rd.stock.length, log: rd.log.slice(),
      start: rd.start, phase: rd.phase, winner: rd.winner, sc: match.scores.slice(), hist: match.history, hands: match.hands, over: over && matchOver(match),
      bots: human.map((x) => !x), th, watch: watching(), reveal: over ? rd.hands.map((x) => x.slice()) : null,
    };
  }
  function publish(quiet = false) {
    if (online && isHost) for (let g = 0; g < rd.n; g++) { const p = toParty[g]; if (p > 0 && human[g]) party.sendState(seen(g, true)); }
    if (!quiet) receive(seen(viewSeat(), false));
  }
  function hostAct(s: number, x: Act): string {
    const err = act(rd, s, x);
    if (err) return err;
    if (rd.phase === "over") {
      const done = book(match, rd);
      if (!online && mode === "play" && done) bump("yedili", leaders(match).includes(0) ? "w" : "l");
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
    const delay = (rd.drew ? 650 : rd.pending ? 1000 : 850) * (watching() ? 0.85 : 1);
    const t0 = Date.now();
    const k = knowledgeOf(rd, s);
    const go = (res: PlayResult) => {
      if (!stillHere()) return;
      botT = window.setTimeout(() => {
        if (!stillHere()) return;
        const c = res.cands.find((x) => x.a === res.best) ?? res.cands[0];
        thought = { s, a: res.best, cands: res.cands, samples: res.samples, ms: res.ms, win: c?.win ?? 0, u: c?.u ?? 0 };
        if (hostAct(s, res.best)) { const q = quickAct(rd, s, Math.random); if (hostAct(s, q)) hostAct(s, canDraw(rd, s) ? { a: "draw" } : { a: "pass" }); }
      }, Math.max(0, delay * SPEED - (Date.now() - t0)));
    };
    think<PlayResult>("yedili.play", { k, level }).promise.then(go).catch(() => go({ best: quickAct(rd, s, Math.random), cands: [], samples: 0, ms: 0 }));
  }
  function knowledgeOf(r: Round, s: number): Knowledge {
    return { n: r.n, me: s, hand: r.hands[s].slice(), pile: r.pile.slice(), suit: r.suit, dir: r.dir, pending: r.pending, drew: r.drew && r.turn === s, drawn: r.turn === s ? r.drawn : -1, cnt: r.hands.map((x) => x.length), stockN: r.stock.length, log: r.log.slice(), start: r.start, dealer: r.dealer };
  }

  // ----- every screen
  function send(x: Act) {
    if (!cur || cur.watch) return;
    tips.done(x.a === "play" ? "play" : "draw");
    if (!online || isHost) { const err = hostAct(viewSeat(), x); if (err) flash(err); }
    else party.sendInput(x);
  }
  function flash(err: string) {
    const s = cur;
    const msg: Record<string, string> = {
      turn: L("Sıra sende değil.", "It isn't your turn."),
      fit: s ? L(`Bu kart uymuyor: ${suitName(s.suit)} ya da ${rankLabel(s.pile[s.pile.length - 1])} at, ya da vale.`, `That card doesn't fit: play ${suitName(s.suit)} or a ${rankLabel(s.pile[s.pile.length - 1])}, or a jack.`) : "",
      seven: s ? L(`7'ye ancak 7 ile karşılık verebilirsin; yoksa ${s.pending} kart çek.`, `Only a 7 answers a 7; otherwise draw ${s.pending}.`) : "",
      drawn: L("Kart çektin: artık yalnız çektiğin kartı oynayabilir ya da pas diyebilirsin.", "You've drawn: now you may only play the drawn card, or pass."),
      drew: L("Bu tur zaten kart çektin.", "You've already drawn this turn."),
    };
    note = msg[err] ?? "";
    if (note) { sfx.tick(); paintMsg(); clearTimeout(noteT); noteT = window.setTimeout(() => { note = ""; paintMsg(); }, 2600); }
  }
  const rankLabel = (c: Card) => (c >= 0 ? ["2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K", "A"][rankOf(c)] : "");
  function receive(s: Seen) {
    const prev = cur;
    cur = s;
    let snap: Snap | null = null;
    if (!prev || prev.d !== s.d) {
      sel = -1; jackPick = -1; endShown = -1; endEl.hidden = true; peek.hidden = true; readKey = "";
      dealAnim = true; yediliS.deal();
    } else if (s.log.length > prev.log.length) {
      const fresh = s.log.slice(prev.log.length);
      snap = snapshot();
      for (const e of fresh.slice(-3)) {
        const r = rel(e.s);
        if (e.k === "play" && e.c !== undefined) {
          if (rankOf(e.c) === SEVEN) yediliS.seven(r); else yediliS.play(r);
          if (rankOf(e.c) === JACK && e.suit !== undefined) { suitEl.classList.remove("pop"); void suitEl.offsetWidth; suitEl.classList.add("pop"); }
          if (e.s === s.me && !s.watch && rankOf(e.c) === SEVEN) REC.add({ sevens: 1 });
        } else if (e.k === "draw" && e.n) yediliS.draw(r);
        else if (e.k === "take") yediliS.take(r, e.n ?? 2);
        else if (e.k === "pass") yediliS.knock(r);
      }
      if (s.phase === "over" && s.winner >= 0) yediliS.out();
    }
    if (sel >= 0 && !s.hand.includes(sel)) sel = -1;
    if (jackPick >= 0 && (!s.hand.includes(jackPick) || s.turn !== s.me)) jackPick = -1;
    paint();
    if (snap && prev) animate(prev, s, snap);
    if (s.phase === "over" && endShown !== s.d) {
      endShown = s.d;
      if (!s.watch) {
        const last = s.hist[s.hist.length - 1];
        const mine = last?.delta[s.me] ?? 0;
        const best = Math.min(...(last?.delta ?? [0]));
        s.over ? (leadersOf(s).includes(s.me) ? sfx.win() : sfx.lose()) : mine === best ? sfx.win() : sfx.lose();
        record(s);
      }
      yediliS.shuffle(2.6);
      setTimeout(() => { if (cur?.d === s.d && cur.phase === "over") showEnd(); }, 1600);
    }
    syncClock();
    guide(s);
  }
  const leadersOf = (s: Seen) => { const lo = Math.min(...s.sc); return s.sc.map((v, i) => (v === lo ? i : -1)).filter((i) => i >= 0); };
  function record(s: Seen) {
    const last = s.hist[s.hist.length - 1];
    if (!last) return;
    const r0 = REC.get();
    REC.add({ hands: 1, out: last.winner === s.me ? 1 : 0 });
    if (s.over) {
      const won = leadersOf(s).includes(s.me);
      const streak = won ? r0.streak + 1 : 0;
      REC.add({ played: 1, won: won ? 1 : 0 });
      REC.set({ streak, bestStreak: Math.max(r0.bestStreak, streak), lowMatch: r0.lowMatch ? Math.min(r0.lowMatch, s.sc[s.me]) : s.sc[s.me] });
    }
  }

  // ----- motion
  interface Snap { seat: (DOMRect | null)[]; cards: Map<Card, DOMRect>; stock: DOMRect | null }
  function snapshot(): Snap {
    const cards = new Map<Card, DOMRect>();
    handEl.querySelectorAll<HTMLElement>(".bt-c[data-c]").forEach((el) => { const r = rectOf(el); if (r) cards.set(Number(el.dataset.c), r); });
    return { seat: seatEls.map((el) => rectOf(el.querySelector(".bt-av")) ?? rectOf(el)), cards, stock: rectOf(stockEl) };
  }
  function animate(prev: Seen, s: Seen, snap: Snap) {
    const fresh = s.log.slice(prev.log.length);
    const e = fresh.filter((x) => x.k === "play").pop();
    if (e && e.c !== undefined) {
      const dst = pileEl.querySelector<HTMLElement>(`.bt-c[data-c="${e.c}"]`);
      const to = rectOf(dst);
      const r = rel(e.s);
      let from = r === 0 && !s.watch ? snap.cards.get(e.c) ?? null : null;
      if (!from) {
        const a = snap.seat[r];
        if (a && to) { const w = to.width * 0.55, hh = to.height * 0.55; from = new DOMRect(a.left + a.width / 2 - w / 2, a.top + a.height / 2 - hh / 2, w, hh); }
      }
      if (dst && to && from) holdUntil(dst, fly(cardEl(e.c), from, to, { ms: 340, rot0: r === 0 ? 0 : 14, rot: Number(dst.dataset.rot || 0), arc: r === 0 ? -20 : -8 }));
    }
    // cards drawn: backs fly from the stock to the drawer
    const drawn = fresh.filter((x) => (x.k === "draw" || x.k === "take") && x.n);
    for (const d of drawn) {
      const r = rel(d.s);
      const a = snap.stock;
      const to = r === 0 && !s.watch ? rectOf(handEl.querySelector(".bt-row:last-child .bt-c:last-child")) : snap.seat[r];
      if (!a || !to) continue;
      for (let i = 0; i < Math.min(4, d.n ?? 1); i++) {
        const w = r === 0 && !s.watch ? to.width : a.width * 0.38, hh = r === 0 && !s.watch ? to.height : a.height * 0.38;
        const b = new DOMRect(to.left + to.width / 2 - w / 2, to.top + to.height / 2 - hh / 2, w, hh);
        void fly(cardEl(-1), a, b, { ms: 380, delay: i * 120, arc: -10 });
      }
    }
  }

  function syncClock() {
    const s = cur;
    if (!s || !timerSecs || s.watch || s.phase === "over" || s.turn !== s.me) { clock.stop(); return; }
    clock.run(`${s.d}:${s.log.length}`, timerSecs, () => {
      const c = cur;
      if (!c || c.turn !== c.me || c.watch) return;
      sel = -1; jackPick = -1;
      const leg = legalOf(c);
      if (!leg.length) { send(c.drew ? { a: "pass" } : { a: "draw" }); return; }
      const best = leg.slice().sort((a, b) => cardPenalty(b) - cardPenalty(a)).find((x) => rankOf(x) !== JACK) ?? leg[0];
      send(rankOf(best) === JACK ? { a: "play", c: best, suit: bestSuitOf(c.hand, best) } : { a: "play", c: best });
    });
  }
  const bestSuitOf = (hand: Card[], without: Card) => { const n = [0, 0, 0, 0]; for (const c of hand) if (c !== without && rankOf(c) !== JACK) n[suitOf(c)]++; return n.indexOf(Math.max(...n)); };
  function guide(s: Seen) {
    if (s.watch || s.phase === "over" || (col.querySelector(".k-how") && !col.classList.contains("k-land"))) { tips.hide(); return; }
    if (s.turn !== s.me) { if (!tips.seen("rivals") && s.log.length > 2) tips.show("rivals", L("Oyuncuların yanındaki sayı elindeki kart sayısı. Tek kartı kalanı 7 ya da 8 ile durdurmaya çalış.", "The number by each player is their card count. Try to stop someone on one card with a 7 or an 8.")); else tips.hide(); return; }
    if (s.pending) tips.show("seven", L(`Sana 7 geldi: elinde 7 varsa at, ceza büyüyüp sonrakine geçsin; yoksa ${s.pending} kart çek.`, `A 7 for you: play a 7 to pass the growing penalty on, or draw ${s.pending}.`));
    else if (!legalOf(s).length && !s.drew) tips.show("draw", L("Uyan kartın yok: desteye dokunup bir kart çek. Uyarsa oynayabilirsin, uymazsa pas.", "Nothing fits: tap the stock to draw. If the card fits you may play it, otherwise pass."));
    else tips.show("play", L("Uyan kartlar parlak. Karta dokun, tekrar dokun ya da yukarı sürükle. Valeyle rengi sen seçersin.", "Cards that fit are lit. Tap a card, then tap again or drag it up. With a jack you name the suit."));
  }

  // ----- helpers for the seen state
  function legalOf(s: Seen): Card[] {
    if (s.phase !== "play" || s.turn !== s.me || s.watch) return [];
    const topC = s.pile[s.pile.length - 1];
    const fitsC = (c: Card) => s.pending > 0 ? rankOf(c) === SEVEN : rankOf(c) === JACK || suitOf(c) === s.suit || rankOf(c) === rankOf(topC);
    if (s.drew) return s.drawn >= 0 && fitsC(s.drawn) ? [s.drawn] : [];
    return s.hand.filter(fitsC);
  }
  const myTurn = () => !!cur && !cur.watch && cur.turn === cur.me && cur.phase === "play";
  const rel = (seat: number) => posOf(cur?.n ?? rd.n, cur?.me ?? 0, seat);
  function nameOf(seat: number): string {
    const me = cur?.me ?? viewSeat();
    if (seat === me && !(cur?.watch ?? watching())) return L("Sen", "You");
    const bots = cur?.bots ?? human.map((x) => !x);
    if (online) return bots[seat] ? `Bot ${seat + 1}` : seat === 0 ? L("Oda sahibi", "Host") : L(`Oyuncu ${seat + 1}`, `Player ${seat + 1}`);
    return `Bot ${seat + 1}`;
  }
  function tryDraw() {
    if (!cur || !myTurn()) return;
    if (cur.drew) { flash("drew"); return; }
    sel = -1; jackPick = -1;
    send({ a: "draw" });
  }
  function tryPlay(c: Card) {
    const s = cur!;
    if (rankOf(c) === JACK && s.pending === 0) { jackPick = c; sel = c; yediliS.lift(); paint(); return; }
    sel = -1;
    send({ a: "play", c });
  }

  // ----- painting
  function paint() {
    if (!cur) return;
    paintSeats();
    paintBoxes();
    paintMid();
    paintActs();
    paintMsg();
    paintHand();
    paintDialog();
    status();
    sidePanel.buttons([
      { icon: IC.coach, label: L("Koç", "Coach"), onclick: () => setCoach(!coachOn), on: coachOn },
      { icon: IC.sort, label: sortMode === "suit" ? L("Renk", "Suit") : L("Sayı", "Rank"), onclick: () => setSort(sortMode === "suit" ? "rank" : "suit") },
      { icon: IC.gear, label: L("Ayarlar", "Settings"), onclick: () => settings.open() },
    ]);
    table.className = "bt-table pi-table ye-table n" + cur.n + (cur.phase === "over" ? "" : " t" + rel(cur.turn));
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
      el.className = "bt-seat p" + r + (on ? " on" : "") + (r === 0 ? " me-seat" : "") + (seat === s.dealer ? " dealer" : "") + (s.cnt[seat] === 1 && s.phase === "play" ? " last1" : "");
      el.style.setProperty("--c", SEAT_COL[seat]);
      const cnt = h("span", { class: "ye-cnt" + (s.cnt[seat] <= 2 ? " low" : ""), title: L("Elindeki kart", "Cards in hand") }, h("i", {}), h("b", {}, String(s.cnt[seat])));
      const backs = r === 0 ? "" : h("div", { class: "bt-backs" }, ...Array.from({ length: Math.min(12, s.cnt[seat]) }, () => h("i", {})));
      el.replaceChildren(
        h("i", { class: "bt-av" }, String(seat + 1)),
        h("div", { class: "bt-who" }, h("b", {}, nameOf(seat)), h("small", {}, `${s.sc[seat]} ${L("ceza", "pen.")}`)),
        cnt, s.cnt[seat] === 1 && s.phase === "play" ? h("em", { class: "ye-one" }, L("TEK!", "LAST!")) : "", backs,
        on && s.bots[seat] ? h("span", { class: "bt-dots" }, h("i", {}), h("i", {}), h("i", {})) : "");
      el.title = seat === s.dealer ? L("Dağıtan", "Dealer") : "";
    }
    for (let r = 0; r < 4; r++) if (!used.has(r)) { seatEls[r].hidden = true; seatEls[r].replaceChildren(); }
  }
  function paintBoxes() {
    const s = cur!;
    const order = Array.from({ length: s.n }, (_, i) => i).sort((a, b) => s.sc[a] - s.sc[b]);
    scoreBox.replaceChildren(h("small", {}, L("CEZA", "PENALTY")), ...order.map((q) => h("div", { class: "pi-tm" + (q === s.me && !s.watch ? " mine" : "") }, h("em", { style: `color:${SEAT_COL[q]}` }, nameOf(q)), h("b", {}, String(s.sc[q])))));
    infoEl.replaceChildren(h("small", {}, L("EL", "HAND")), h("b", {}, `${Math.min(s.hist.length + (s.phase === "over" ? 0 : 1), s.hands)}/${s.hands}`));
  }
  const rotOf = (c: Card) => ((c * 41) % 19) - 9;
  function paintMid() {
    const s = cur!;
    // stock
    const can = myTurn() && !s.drew;
    const sk = `${s.stockN}|${can}|${s.pending}`;
    if (stockEl.dataset.k !== sk) {
      stockEl.dataset.k = sk;
      const layers = Math.min(6, Math.ceil(s.stockN / 7));
      stockEl.className = "ye-stock" + (can ? " live" : "") + (s.stockN ? "" : " empty");
      stockEl.disabled = !can;
      stockEl.replaceChildren(...Array.from({ length: Math.max(1, layers) }, (_, i) => { const b = cardEl(-1, "pc deck"); b.style.setProperty("--i", String(i)); return b; }),
        h("span", { class: "pi-cnt" }, String(s.stockN)), can ? h("span", { class: "ye-drawl" }, s.pending ? `+${s.pending}` : L("Çek", "Draw")) : "");
      stockEl.setAttribute("aria-label", can ? (s.pending ? L(`${s.pending} kart çek`, `Draw ${s.pending} cards`) : L("Desteden bir kart çek", "Draw a card from the stock")) : L(`Destede ${s.stockN} kart`, `${s.stockN} cards in the stock`));
    }
    // pile: the last few cards
    const vis = s.pile.slice(-5);
    const pk = vis.join(",");
    if (pileEl.dataset.k !== pk) {
      pileEl.dataset.k = pk;
      pileEl.replaceChildren(...vis.map((c, i) => {
        const last = i === vis.length - 1;
        const el = cardEl(c, "pc" + (last ? " topc fresh" : ""));
        const r = last ? rotOf(c) * 0.35 : rotOf(c);
        el.style.setProperty("--r", r + "deg"); el.dataset.rot = String(r);
        el.style.setProperty("--x", `${(i - vis.length + 1) * 3}px`);
        return el;
      }), h("span", { class: "pi-cnt" }, String(s.pile.length)));
      const t = s.pile[s.pile.length - 1];
      pileEl.setAttribute("aria-label", L(`Yerde en üstte ${cardName(t)}`, `${cardName(t)} on top of the pile`));
    }
    // the suit asked for (after a jack), direction and the 7s' stack
    const topC = s.pile[s.pile.length - 1];
    const asked = rankOf(topC) === JACK;
    suitEl.className = "ye-suit" + (asked ? " on" : "") + (s.suit === 1 || s.suit === 2 ? " red" : "") + (suitEl.classList.contains("pop") ? " pop" : "");
    suitEl.replaceChildren(asked ? h("small", {}, L("İSTENEN", "SUIT")) : "", asked ? h("span", { html: suitSvg(s.suit) }) : "");
    suitEl.title = asked ? `${L("İstenen renk", "Suit to follow")}: ${suitName(s.suit)}` : "";
    dirEl.className = "ye-dir" + (s.n > 2 ? " on" : "") + (s.dir === -1 ? " ccw" : "");
    penEl.className = "ye-pen" + (s.pending ? " on" : "");
    penEl.textContent = s.pending ? `+${s.pending}` : "";
  }
  function paintActs() {
    const s = cur!;
    const mine = myTurn();
    const leg = mine ? legalOf(s) : [];
    const btns: HTMLElement[] = [];
    if (mine && !s.drew) btns.push(h("button", { class: "ye-act" + (leg.length ? "" : " pri"), type: "button", onclick: () => tryDraw() }, s.pending ? L(`${s.pending} kart çek`, `Draw ${s.pending}`) : L("Kart çek", "Draw")));
    if (mine && s.drew) btns.push(h("button", { class: "ye-act pri", type: "button", onclick: () => { sel = -1; send({ a: "pass" }); } }, L("Pas", "Pass")));
    const key = btns.map((b) => b.textContent).join("|") + leg.length;
    if (actEl.dataset.k === key) return;
    actEl.dataset.k = key;
    actEl.replaceChildren(...btns);
  }
  function paintMsg() {
    if (!cur) return;
    const s = cur;
    let m = "", tone = "";
    if (note) { m = note; tone = " bad"; }
    else if (s.phase === "over") m = handTitle(s);
    else if (s.watch) m = `${nameOf(s.turn)} ${L("oynuyor", "plays")}`;
    else if (s.turn === s.me) {
      tone = " mine";
      const leg = legalOf(s);
      m = s.pending ? (leg.length ? L(`7 geldi: 7 at ya da ${s.pending} çek`, `A 7: play a 7 or draw ${s.pending}`) : L(`${s.pending} kart çekmelisin`, `You must draw ${s.pending}`))
        : s.drew ? (leg.length ? L("Çektiğin kart uyuyor: oyna ya da pas", "The drawn card fits: play it or pass") : L("Uymadı: pas", "No fit: pass"))
        : jackPick >= 0 ? L("Rengi seç", "Pick the suit") : sel >= 0 ? L("Oynamak için tekrar dokun", "Tap again to play") : leg.length ? L("Sıra sende", "Your turn") : L("Uyan kart yok: çek", "Nothing fits: draw");
    } else m = `${nameOf(s.turn)} ${s.pending ? L(`· ${s.pending} kart cezası bekliyor`, `· facing ${s.pending} cards`) : L("oynuyor", "is playing")}`;
    msgEl.className = "bt-msg" + tone;
    msgEl.textContent = m;
  }
  function handTitle(s: Seen): string {
    if (s.winner < 0) return L("Kimse oynayamadı: el kapandı", "Nobody could play: the hand is closed");
    if (s.winner === s.me && !s.watch) return L("Elini bitirdin!", "You went out!");
    return L(`${nameOf(s.winner)} elini bitirdi`, `${nameOf(s.winner)} went out`);
  }
  function status() {
    const s = cur!;
    if (s.phase === "over") { host.status(handTitle(s) + (s.over ? " · " + L("maç bitti", "match over") : "")); return; }
    if (s.watch) { host.status(`${esc(nameOf(s.turn))} ${L("oynuyor", "to play")}`); return; }
    if (s.turn === s.me) host.status(s.pending ? L(`7: ${s.pending} kart`, `7: ${s.pending} cards`) : L("Sıra sende", "Your turn"), "warn");
    else host.status(`<span class="spin"></span> ${esc(nameOf(s.turn))} ${L("oynuyor", "is playing")}`);
  }

  // ----- the hand
  let handKey = "";
  let coachCands: Cand[] | null = null;
  let rowsN = 1;
  const sorted = (hand: Card[]) => sortMode === "rank" ? hand.slice().sort((a, b) => rankOf(b) - rankOf(a) || suitOf(a) - suitOf(b)) : sortHand(hand);
  function paintHand() {
    const s = cur!;
    size(true);
    const leg = myTurn() ? new Set(legalOf(s)) : null;
    const key = [s.d, s.hand.join(","), sel, leg ? [...leg].join(",") : "-", rowsN, s.watch, sortMode, s.drawn, coachOn && coachCands ? coachCands.map((m) => m.key + m.win.toFixed(2)).join(",") : ""].join("|");
    if (key === handKey) return;
    handKey = key;
    const cards = sorted(s.hand);
    const n = cards.length;
    const rows: Card[][] = rowsN === 2 && n > 8 ? [cards.slice(0, Math.ceil(n / 2)), cards.slice(Math.ceil(n / 2))] : [cards];
    handEl.className = "bt-hand ye-hand rows" + rows.length + (s.watch ? " watch" : "") + (leg ? " live" : "") + (dealAnim ? " dealing" : "");
    if (dealAnim) { dealAnim = false; setTimeout(() => handEl.classList.remove("dealing"), 1400); }
    let order = 0;
    handEl.replaceChildren(...rows.map((row) => h("div", { class: "bt-row" }, ...row.map((c, i) => {
      const mid = (row.length - 1) / 2;
      const ok = !leg || leg.has(c);
      const el = cardEl(c, "hc" + (c === sel ? " sel" : "") + (leg && !ok ? " no" : "") + (leg && ok ? " ok" : "") + (c === s.drawn ? " drawn" : ""));
      const tilt = rows.length === 1 ? Math.min(2.2, 14 / Math.max(1, row.length)) : 0;
      el.style.setProperty("--rot", `${((i - mid) * tilt).toFixed(2)}deg`);
      el.style.setProperty("--dy", rows.length === 1 ? `${(Math.pow(i - mid, 2) * tilt * 0.4).toFixed(1)}px` : "0px");
      el.style.setProperty("--i", String(order++));
      el.setAttribute("role", "button");
      el.setAttribute("tabindex", "0");
      el.setAttribute("aria-label", cardName(c) + (leg && !ok ? " · " + L("uymuyor", "doesn't fit") : ""));
      const cm = coachOn && coachCands && leg && ok ? coachCands.filter((m) => m.a.a === "play" && m.a.c === c).sort((a, b) => b.u - a.u)[0] : null;
      if (cm) el.append(h("span", { class: "bt-pct", title: L("Eli kazanma şansı", "Chance to win the hand") }, Math.round(cm.win * 100) + "%"));
      el.addEventListener("pointerdown", (e) => down(e, c, el));
      el.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); tapCard(c, false); } });
      return el;
    }))));
  }
  function tapCard(c: Card, mouse: boolean) {
    const s = cur;
    if (!s || s.watch) return;
    if (!myTurn()) { sel = sel === c ? -1 : c; yediliS.lift(); paintHand(); paintMsg(); return; }
    const leg = legalOf(s);
    if (!leg.includes(c)) {
      flash(s.pending ? "seven" : s.drew ? "drawn" : "fit"); shake(c); return;
    }
    if (mouse || sel === c) { tryPlay(c); return; }
    sel = c; jackPick = -1;
    yediliS.lift();
    paintHand(); paintMsg(); paintDialog();
  }
  function shake(c: Card) {
    const el = handEl.querySelector<HTMLElement>(`[data-c="${c}"]`);
    if (!el) return;
    el.classList.remove("shake"); void el.offsetWidth; el.classList.add("shake");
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
    if (!dr.drag && dy < -14 && Math.abs(dy) > Math.abs(dx) && myTurn()) { dr.drag = true; dr.el.classList.add("drag"); }
    if (dr.drag) dr.el.style.setProperty("--drag", `translate(${dx}px, ${Math.min(0, dy)}px)`);
  });
  host.on("pointerup", (e) => {
    if (!dr || e.pointerId !== dr.id) return;
    const d = dr; dr = null;
    if (!d.drag) { tapCard(d.c, d.mouse); return; }
    d.el.classList.remove("drag"); d.el.style.removeProperty("--drag");
    if (e.clientY - d.y < -60 && cur && myTurn()) {
      if (legalOf(cur).includes(d.c)) tryPlay(d.c); else { flash(cur.pending ? "seven" : cur.drew ? "drawn" : "fit"); shake(d.c); }
    }
  });
  host.on("pointercancel", () => { if (dr) { dr.el.classList.remove("drag"); dr.el.style.removeProperty("--drag"); dr = null; } });
  host.on("keydown", (e) => {
    if ((e.target as HTMLElement).closest?.("input,textarea")) return;
    if (e.key === "Escape" && (sel >= 0 || jackPick >= 0)) { sel = -1; jackPick = -1; paint(); }
    if ((e.key === "d" || e.key === "D") && myTurn()) { if (cur!.drew) send({ a: "pass" }); else tryDraw(); }
  });

  // ----- the jack's suit dialog
  let dlgKey = "";
  function paintDialog() {
    const s = cur!;
    const show = jackPick >= 0 && myTurn();
    const key = `${show}|${jackPick}|${s.d}`;
    if (key === dlgKey) return;
    dlgKey = key;
    if (!show) { dlgEl.hidden = true; dlgEl.replaceChildren(); return; }
    const counts = [0, 1, 2, 3].map((t) => s.hand.filter((c) => c !== jackPick && suitOf(c) === t && rankOf(c) !== JACK).length);
    const tip = counts.indexOf(Math.max(...counts));
    dlgEl.hidden = false;
    dlgEl.replaceChildren(h("div", { class: "bt-dbox" },
      h("b", { class: "bt-dt" }, L("Vale: rengi seç", "Jack: name the suit")),
      h("p", { class: "bt-ds" }, L("Sıradaki oyuncu bu renkten (ya da vale) atmak zorunda.", "The next player must follow this suit (or play a jack).")),
      h("div", { class: "bt-suits" }, ...[0, 1, 3, 2].map((t) => h("button", { class: "bt-suit" + (t === 1 || t === 2 ? " red" : "") + (t === tip ? " tip" : ""), onclick: () => { const c = jackPick; jackPick = -1; sel = -1; send({ a: "play", c, suit: t }); }, "aria-label": suitName(t) },
        h("span", { html: suitSvg(t) }), h("small", {}, `${counts[t]} ${L("kart", "cards")}`)))),
      h("button", { class: "btn ye-cancel", type: "button", onclick: () => { jackPick = -1; sel = -1; paint(); } }, L("Vazgeç", "Cancel"))));
  }

  // ----- end of hand
  function showEnd() {
    const s = cur!;
    const last = s.hist[s.hist.length - 1];
    if (!last) return;
    const canNext = !online || isHost;
    let order = Array.from({ length: s.n }, (_, i) => (s.me + i) % s.n);
    if (s.over) order = order.slice().sort((a, b) => s.sc[a] - s.sc[b]);
    const champs = leadersOf(s);
    const iWon = s.over && !s.watch && champs.includes(s.me);
    const rows = order.map((q, i) => h("tr", { class: (q === last.winner ? "bidder " : "") + (q === s.me && !s.watch ? "me" : ""), style: `--c:${SEAT_COL[q]}` },
      h("td", {}, s.over ? h("em", {}, String(i + 1)) : "", h("b", {}, nameOf(q)), q === last.winner ? h("i", { class: "bt-gavel" }, L("BİTTİ", "OUT")) : ""),
      h("td", {}, String(last.left[q])),
      h("td", { class: last.delta[q] ? "neg" : "pos" }, last.delta[q] ? "+" + last.delta[q] : "0"),
      h("td", { class: "tot" }, String(s.sc[q]))));
    const reveal = s.reveal ? h("details", { class: "bt-dealtd" }, h("summary", {}, L("Ellerde kalanlar", "What was left in hand")), h("div", { class: "bt-dealt" }, ...order.filter((q) => s.reveal![q].length).map((q) => h("div", { class: "bt-dl", style: `--c:${SEAT_COL[q]}` },
      h("b", {}, nameOf(q)), h("span", { html: sortHand(s.reveal![q]).map(chip).join("") + ` <small class="ye-pts">${handPenalty(s.reveal![q])}</small>` }))))) : "";
    const rec = REC.get();
    endEl.className = "bt-end" + (iWon || (!s.over && last.winner === s.me && !s.watch) ? " good" : "");
    endEl.replaceChildren(h("div", { class: "bt-endbox" + (s.over ? " match" : "") },
      s.over ? h("div", { class: "bt-crown", "aria-hidden": "true" }, iWon ? "★" : "7") : "",
      h("b", { class: "bt-endt" }, s.over ? (iWon ? L("Maçı kazandın!", "You won the match!") : L("Maç bitti", "Match over")) : handTitle(s)),
      s.over ? h("p", { class: "bt-ends champ" }, L("Kazanan: ", "Winner: ") + champs.map(nameOf).join(", ") + ` · ${s.sc[champs[0]]} ${L("ceza", "penalty")}`)
        : h("p", { class: "bt-ends" }, last.double ? L("Vale ile bitti: cezalar iki katı!", "Went out with a jack: penalties doubled!") : L(`${s.hist.length}/${s.hands}. el · en az ceza kazanır`, `Hand ${s.hist.length}/${s.hands} · lowest total wins`)),
      h("table", { class: "bt-sct" }, h("tr", {}, h("th", {}, ""), h("th", {}, L("Kart", "Cards")), h("th", {}, L("Ceza", "Penalty")), h("th", {}, L("Toplam", "Total"))), ...rows),
      s.over && !s.watch ? h("p", { class: "bt-ends recs" }, L(`Maçlar: ${rec.won}/${rec.played} · seri ${rec.streak} · ilk bitirdiğin el ${rec.out}/${rec.hands}`, `Matches: ${rec.won}/${rec.played} · streak ${rec.streak} · hands you went out ${rec.out}/${rec.hands}`)) : "",
      h("div", { class: "bt-enda" },
        canNext ? h("button", { class: "btn pri", onclick: () => { endEl.hidden = true; s.over ? startMatch() : startRound(); } }, s.over ? L("Yeni maç", "New match") : L(`Sonraki el (${s.hist.length + 1}/${s.hands})`, `Next hand (${s.hist.length + 1}/${s.hands})`))
          : h("span", { class: "hint" }, L("Oda sahibi sonraki eli başlatacak…", "The host starts the next hand…")),
        h("button", { class: "btn", onclick: () => { endEl.hidden = true; peek.hidden = false; } }, L("Masaya bak", "Look at the table"))),
      reveal));
    endEl.hidden = false;
    peek.hidden = true;
    clock.stop();
    tips.hide();
  }

  // ----- console
  let coachKey = "", readKey = "", coachSeq = 0, readSeq = 0;
  function know(s: Seen): Knowledge {
    return { n: s.n, me: s.me, hand: s.hand.slice(), pile: s.pile.slice(), suit: s.suit, dir: s.dir, pending: s.pending, drew: s.drew, drawn: s.drawn, cnt: s.cnt, stockN: s.stockN, log: s.log, start: s.start, dealer: s.dealer };
  }
  function setCoach(v: boolean) { coachOn = v; save("yedili.coach", v); coachKey = ""; handKey = ""; paintCoachToggle(); paint(); }
  function paintCoachToggle() {
    const box = h("input", { type: "checkbox", onchange: (e: Event) => setCoach((e.target as HTMLInputElement).checked) }) as HTMLInputElement;
    box.checked = coachOn;
    coachRow.replaceChildren(box, h("span", {}, L("Koç: kartlarımın eli kazanma şansını göster", "Coach: show my cards' chances to win the hand")));
  }
  const actLabel = (a: Act) => a.a === "draw" ? L("çek", "draw") : a.a === "pass" ? L("pas", "pass") : chip(a.c) + (a.suit !== undefined ? " → " + suitChip(a.suit) : "");
  function candTable(cands: Cand[]): string {
    const max = Math.max(1, ...cands.map((m) => Math.abs(m.u)));
    return `<div class="bt-mv pi-mv">${cands.slice(0, 8).map((m, i) => `<div class="${i === 0 ? "top" : ""}${m.u < 0 ? " neg" : ""}"><span class="ye-a">${actLabel(m.a)}</span><i><u style="width:${Math.round((Math.abs(m.u) / max) * 100)}%"></u></i><b>${Math.round(m.win * 100)}%</b><small>${L(`fark ${m.u > 0 ? "+" : ""}${m.u.toFixed(1)} · ceza ~${m.pen.toFixed(0)}`, `margin ${m.u > 0 ? "+" : ""}${m.u.toFixed(1)} · penalty ~${m.pen.toFixed(0)}`)}</small></div>`).join("")}</div>`;
  }
  const meta = (r: { samples?: number; ms?: number }) => r.samples ? `<p class="bt-meta">${L(`${r.samples} olası dağıtım × her aday için el sonuna kadar oyun · ${r.ms} ms`, `${r.samples} sampled deals × each candidate played to the end · ${r.ms} ms`)}</p>` : "";
  function paintConsole() {
    const s = cur!;
    paintThought(s);
    paintScores(s);
    const ck = [coachOn, s.d, s.log.length, s.turn, s.watch].join("|");
    if (ck !== coachKey) {
      coachKey = ck;
      coachCands = null;
      coachBody.replaceChildren();
      if (coachOn && myTurn()) {
        const seq = ++coachSeq;
        coachBody.innerHTML = `<p class="bt-p"><span class="spin"></span> ${L("Hamlelerin deneniyor…", "Trying your moves…")}</p>`;
        think<PlayResult>("yedili.play", { k: know(s), level: "normal" }).promise.then((res) => {
          if (seq !== coachSeq || host.closed) return;
          coachCands = res.cands;
          coachBody.innerHTML = `<p class="bt-p">${L("Koç: her hamlenin eli kazanma şansı ve el sonunda rakiplere göre ceza farkı", "Coach: each move's chance to win the hand and the penalty margin over the rivals at the end")}</p>` + candTable(res.cands) + meta(res);
          handKey = ""; paintHand();
        }).catch(() => {});
      }
    }
    const rk = [s.d, s.log.length, s.me].join("|");
    if (rk !== readKey) {
      readKey = rk;
      const seq = ++readSeq;
      think<Read>("yedili.read", { k: know(s) }).promise.then((r) => { if (seq === readSeq && !host.closed && cur) renderRead(cur, r); }).catch(() => {});
    }
  }
  function paintThought(s: Seen) {
    const th = s.th;
    if (!th) { foreBody.innerHTML = `<p class="bt-p">${L("Bir bot hamle yaptığında neden onu seçtiğini burada söyler.", "When a bot moves, it says here why it chose that.")}</p>`; return; }
    const who = esc(nameOf(th.s));
    const did = th.a.a === "play" ? `${L("attı", "played")} ${chip(th.a.c)}${th.a.suit !== undefined ? " · " + L("renk", "suit") + " " + suitChip(th.a.suit) : ""}` : th.a.a === "draw" ? L("kart çekti", "drew") : L("pas dedi", "passed");
    const q = th.cands && th.cands.length > 1 ? `<p class="bt-q">“${L(`Bu eli kazanma şansım %${Math.round(th.win * 100)}.`, `My chance to win this hand: ${Math.round(th.win * 100)}%.`)}”</p>` : "";
    const mv = th.cands && th.cands.length > 1 ? `<p class="bt-p">${L("Denediği hamleler: kazanma şansı ve ceza farkı", "Moves it tried: chance to win and penalty margin")}</p>` + candTable(th.cands) + meta(th) : "";
    foreBody.innerHTML = `<div class="bt-th"><b>${who}</b> ${did}</div>${q}${mv}` + (s.watch ? "" : `<p class="bt-p">${L("Bot senin kartlarını görmez: kim ne zaman kart çekti, ona bakarak ellerinizi tahmin eder ve her hamleyi bu tahminlerle onlarca kez sonuna kadar oynar.", "The bot can't see your cards: it guesses everyone's hand from who drew when, and plays each move out dozens of times on those guesses.")}</p>`);
  }
  function renderRead(s: Seen, r: Read) {
    const seats = Array.from({ length: s.n - 1 }, (_, i) => (s.me + 1 + i) % s.n);
    readEl.innerHTML = seats.map((q) => {
      const cells = [0, 1, 3, 2].map((t) => {
        const lack = r.lacks[q].includes(t);
        return `<div class="bt-rc${lack ? " void" : ""}">${suitChip(t)}<b>${lack ? "—" : r.suits[q][t].toFixed(1)}</b><small>${lack ? L("yok gibi", "likely none") : ""}</small></div>`;
      }).join("");
      return `<div class="bt-rv" style="--c:${SEAT_COL[q]}"><div class="bt-rvh"><b>${esc(nameOf(q))}</b><span>${s.cnt[q]} ${L("kart", "cards")}</span><em>${L(`7: %${Math.round(r.p7[q] * 100)} · J: %${Math.round(r.pJ[q] * 100)}`, `7: ${Math.round(r.p7[q] * 100)}% · J: ${Math.round(r.pJ[q] * 100)}%`)}</em></div><div class="bt-rcs">${cells}</div></div>`;
    }).join("") + `<p class="bt-p">${L(`Sayılar: o renkten beklenen kart sayısı (${r.samples} olası dağıtımdan). “Yok gibi”: uyan kartı olmadığı için kart çekti, o kartlarını henüz atmadı. 7 ve J: elinde en az bir tane olma olasılığı.`, `Numbers: expected cards of that suit (from ${r.samples} sampled deals). “Likely none”: drew because nothing fitted and hasn't played those cards since. 7 and J: the chance of holding at least one.`)}</p>`;
  }
  function paintScores(s: Seen) {
    const head = `<tr><th></th>${Array.from({ length: s.n }, (_, q) => `<th style="color:${SEAT_COL[q]}">${esc(nameOf(q))}</th>`).join("")}</tr>`;
    let run = Array(s.n).fill(0);
    const rows = s.hist.map((hh, i) => {
      run = run.map((v, q) => v + hh.delta[q]);
      return `<tr><td>${i + 1}${hh.double ? "<small>×2</small>" : ""}</td>${run.map((v, q) => `<td class="${q === hh.winner ? "w" : ""}">${v}<small>${hh.delta[q] ? "+" + hh.delta[q] : ""}</small></td>`).join("")}</tr>`;
    }).join("");
    scoreEl.innerHTML = `<table class="bt-st">${head}${rows || `<tr><td colspan="${s.n + 1}" class="e">${L("Henüz el bitmedi", "No hand finished yet")}</td></tr>`}</table>` +
      `<p class="bt-p">${L(`${s.hands} elden sonra en az cezası olan kazanır. Yeşil: o eli bitiren.`, `After ${s.hands} hands the lowest total wins. Green: who went out.`)}</p>`;
  }
  function paintRules() {
    rulesEl.replaceChildren(h("div", { class: "bt-rules", html: L(
      `<p><b>Pis Yedili</b>, 2–4 kişi, 52 kart. Elindeki kartları ilk bitiren kazanır. Oyun sağa döner.</p>
<ul><li><b>Dağıtım:</b> herkese 7 kart; bir kart açılır (7, 8, as ya da vale çıkarsa desteye geri konur, yenisi açılır). Dağıtanın sağındaki başlar.</li>
<li><b>Oynamak:</b> yerdeki kartla aynı renk ya da aynı sayı. <b>Vale</b> her kartın üstüne gider; atan rengi seçer.</li>
<li><b>7:</b> sıradaki 2 kart çeker; o da 7 atarsa ceza 4 olur ve sonrakine geçer, böyle büyür.</li>
<li><b>8:</b> sıradaki oyuncu atlanır (iki kişide sen yeniden oynarsın).</li>
<li><b>As:</b> yön değişir (iki kişide 8 gibi: yeniden oynarsın).</li>
<li><b>Çekmek:</b> oynayamıyorsan (ya da istemiyorsan) bir kart çek; uyarsa oynayabilirsin, uymazsa pas. 7 cezası varsa ya 7 atarsın ya da cezanın hepsini çekersin. Deste biterse yerdeki kartlar (üstteki hariç) karıştırılıp yeni deste olur.</li>
<li><b>Puan:</b> biri elini bitirince ötekiler elindeki kartları ceza yazar: 2–10 yüzündeki sayı, kız ve papaz 10, as 11, vale 25. Son kart vale ise cezalar iki katı. Kimse oynayamaz ve çekemezse el kapanır, herkes kendi kartlarını yazar.</li>
<li><b>Maç:</b> seçilen el sayısından sonra en az cezası olan kazanır.</li></ul>
<p class="bt-var">Kurallar masadan masaya çok değişir; en yaygın olanları seçtik. Bazı masalarda 7 üç kart çektirir, 10 yön değiştirir, as herkese bir kart çektirir, vale valenin üstüne atılamaz ya da 7 ile bitirince cezalar üç katı olur.</p>`,
      `<p><b>Pis Yedili</b> (“dirty seven”, the Turkish Crazy Eights), 2–4 players, 52 cards. First to empty their hand wins. Play goes to the right.</p>
<ul><li><b>Deal:</b> 7 cards each; one card turned up (a 7, 8, ace or jack goes back into the stock and another is turned). The player at the dealer's right starts.</li>
<li><b>Play:</b> the same suit or the same rank as the top card. A <b>jack</b> goes on anything and its player names the suit.</li>
<li><b>7:</b> the next player draws 2; if they answer with a 7 it becomes 4 for the one after, and so on.</li>
<li><b>8:</b> the next player is skipped (with two players you play again).</li>
<li><b>Ace:</b> reverses the direction (with two players it works like an 8: you play again).</li>
<li><b>Drawing:</b> can't (or won't) play? Draw one; if it fits you may play it, otherwise pass. Facing 7s you either answer with a 7 or draw the whole penalty. When the stock runs out the discards (all but the top) are shuffled into a new stock.</li>
<li><b>Scoring:</b> when someone goes out, the others score what's left in hand: 2–10 face value, Q and K 10, A 11, J 25, doubled if the last card was a jack. If nobody can play or draw, the hand closes and everyone scores their own cards.</li>
<li><b>Match:</b> after the chosen number of hands, the lowest total wins.</li></ul>
<p class="bt-var">Rules vary a lot from table to table; these are the most common. Some tables make a 7 cost three cards, let a 10 reverse, make everyone draw on an ace, forbid a jack on a jack, or triple the penalties when someone goes out on a 7.</p>`) }));
    void EIGHT; void ACE; void legal;
  }

  // ----- sizes
  function size(quiet = false) {
    const w = playEl.clientWidth || col.clientWidth || 360;
    const land = col.classList.contains("k-land");
    const fitH = (parseFloat(col.style.getPropertyValue("--fit")) || window.innerHeight) - Math.max(0, playEl.getBoundingClientRect().top - col.getBoundingClientRect().top);
    const n = Math.max(7, cur ? cur.hand.length : 7);
    const avail = w - (land ? 40 : 24);
    let cw = Math.min(land ? 84 : 92, Math.floor(avail / (1 + (n - 1) * 0.42)));
    let rows = 1;
    if (cw < (land ? 46 : 54) && n > 8) { rows = 2; cw = Math.min(land ? 70 : 80, Math.floor(avail / (1 + (Math.ceil(n / 2) - 1) * 0.5))); }
    if (land) cw = Math.min(cw, Math.floor((fitH * (rows === 2 ? 0.27 : 0.33)) / (1.4 * 0.74)));
    else cw = Math.min(cw, Math.max(50, Math.floor((fitH * 0.24) / 1.4)));
    cw = Math.max(36, cw);
    const ch = Math.round(cw * 1.4);
    const per = rows === 2 ? Math.ceil(n / 2) : n;
    const step = per > 1 ? Math.min(cw * 0.9, (avail - cw) / (per - 1)) : cw;
    const handH = land ? (rows === 2 ? Math.round(ch * 1.35) : Math.round(ch * 0.74)) + 10 : rows === 2 ? Math.round(ch * 1.6) + 16 : ch + 26;
    const tableH = land ? Math.max(170, fitH - handH - 12) : Math.max(280, Math.min(fitH - handH - 14, w * 1.05, 560));
    const tc = Math.round(Math.max(40, Math.min(90, Math.min(w * 0.9, tableH) * (land ? 0.22 : 0.19))));
    col.style.setProperty("--cw", cw + "px");
    col.style.setProperty("--ov", (step - cw).toFixed(1) + "px");
    col.style.setProperty("--tc", tc + "px");
    col.style.setProperty("--th", tableH + "px");
    col.style.setProperty("--hh", handH + "px");
    if (rows !== rowsN) { rowsN = rows; handKey = ""; if (cur && !quiet) paintHand(); }
  }
  host.on("resize", () => requestAnimationFrame(() => size()));
  const ro = typeof ResizeObserver === "function" ? new ResizeObserver(() => size()) : null;
  ro?.observe(col);
  host.onExit(() => ro?.disconnect());
  size();
  setTimeout(() => size(), 150);

  if (!party.active) solo();
}
