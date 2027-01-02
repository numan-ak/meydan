// King: the Batak table (same felt, same deck), twenty hands. The chooser of each hand names a penalty game
// or trumps on the felt; penalty cards a player takes lie face up by their seat; the console shows what the
// bots expect and who they believe holds the cards that hurt.
import { h, segmented, esc } from "../../core/dom";
import { L } from "../../core/i18n";
import { partyPanel, type SeatInfo } from "../../core/party";
import type { Host } from "../../core/shell";
import { sfx } from "../../core/sfx";
import { cardS } from "./sound";
import { bump, load, save } from "../../core/store";
import { think } from "../../core/ai";
import { fit, howTo, side, ICON } from "../chess/kit";
import { evalChoice, type ChoiceEval, type Knowledge, type Level, type Option, type PlayResult, type ReadT } from "./ai";
import {
  CEZALAR, CEZA_EACH, CEZA_MAX, HANDS, KOZ_EACH, act, allowed, book, deal, legal, newMatch, next, rulesOf, sortKing, suitOf, why,
  type Act, type Card, type Contract, type HandRecord, type Match, type Phase, type Play, type Round, type Trick,
} from "./engine";
import { legalT, winnerT, type MoveStat, type WhyT } from "./trick";
import { cardEl, cardName, chip, suitChip, suitName, suitSvg } from "../batak/cards";
import { Clock, Tips, choiceRow, fly, holdUntil, immersive, rectOf, sheet, stats } from "../okey/tablekit";
import "../batak/batak.css";
import "./king.css";

type Mode = "play" | "watch";
const SPEED = /[?&]hizli\b/.test(location.search) ? 0.05 : 1;
const SEAT_COL = ["var(--cyan)", "var(--mag)", "var(--lime)", "var(--orange)"];

export const gameName = (k: Contract): string => ({
  koz: L("Koz", "Trumps"), elalmaz: L("El almaz", "No tricks"), kupa: L("Kupa almaz", "No hearts"), erkek: L("Erkek almaz", "No kings or jacks"),
  kiz: L("Kız almaz", "No queens"), soniki: L("Son iki", "Last two"), rifki: L("Rıfkı", "King of hearts"),
})[k];
const shortName = (k: Contract): string => ({
  koz: L("KOZ", "TRUMPS"), elalmaz: L("EL", "TRICKS"), kupa: L("KUPA", "HEARTS"), erkek: L("ERKEK", "K · J"), kiz: L("KIZ", "QUEENS"), soniki: L("SON 2", "LAST 2"), rifki: L("RIFKI", "K♥"),
})[k];
const penText = (k: Contract): string => ({
  koz: L("el başı +50", "+50 a trick"), elalmaz: L("el başı −50", "−50 a trick"), kupa: L("kupa başı −30", "−30 a heart"), erkek: L("K ve J başı −60", "−60 per K or J"),
  kiz: L("kız başı −100", "−100 a queen"), soniki: L("son iki el −180", "−180 each of the last two"), rifki: L("kupa papazı −320", "−320 for K♥"),
})[k];

interface Thought {
  s: number; kind: "choose" | "play"; k?: Contract; trump?: number; exp: number;
  options?: Option[]; perTrump?: number[]; card?: Card; moves?: MoveStat[]; samples?: number; iters?: number; ms?: number;
}
interface Seen {
  to: number; me: number; d: number; hand: Card[]; cnt: number[]; phase: Phase; turn: number; dealer: number; declarer: number; no: number;
  contract: Contract | null; trump: number; hb: boolean; tb: boolean; trick: Play[]; done: Trick[]; val: number[]; pens: Card[][]; tricks: number[];
  sc: number[]; hist: HandRecord[]; koz: number[]; ceza: number[]; used: Record<string, number>; allow: Contract[]; over: boolean;
  bots: boolean[]; dealt: Card[][] | null; th: Thought | null; watch: boolean;
}

const ic = (d: string) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
const IC = {
  coach: ICON.bulb,
  last: ic(`<rect x="4" y="6" width="9" height="13" rx="1.5" transform="rotate(-10 8.5 12.5)"/><rect x="11" y="5" width="9" height="13" rx="1.5"/><path d="M15.5 9v3l2 1.5"/>`),
  gear: ic(`<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2 12h3M19 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1"/>`),
};
const REC = stats("king.stats", { played: 0, won: 0, hands: 0, best: -99999, bestHand: -99999, clean: 0, kozBest: 0, streak: 0, bestStreak: 0 });
const SAVE = "king.save";
interface Saved { match: Match; rd: Round }

export function mount(host: Host): void {
  let mode: Mode = load<Mode>("king.mode", "play");
  let level: Level = load<Level>("king.level", "normal");
  let coachOn = load<boolean>("king.coach", false);
  let timerSecs = load<number>("king.timer", 0);
  let lastT = 0, dealAnim = false;
  immersive(host, "bt-on");
  let match: Match = newMatch();
  let rd: Round = deal(match, Math.random);
  let human = [true, false, false, false];
  let online = false, isHost = true, mySeat = 0;
  let cur: Seen | null = null;
  let epoch = 0, botT = 0, nextT = 0, dealNo = 0;
  let thought: Thought | null = null;
  let sel: Card = -1, note = "", noteT = 0;
  let sweep: { idx: number; t: number } | null = null;
  let endShown = -1;
  let chooseEval: ChoiceEval | null = null;

  // ----- DOM (the Batak table)
  const seatEls = [0, 1, 2, 3].map(() => h("div", { class: "bt-seat" }));
  const slots = [0, 1, 2, 3].map((r) => h("div", { class: "bt-slot r" + r }));
  const trickEl = h("div", { class: "bt-trick" }, ...slots);
  const kozEl = h("div", { class: "bt-koz kg-game" });
  const infoEl = h("div", { class: "bt-info" });
  const msgEl = h("div", { class: "bt-msg", role: "status" });
  const dlgEl = h("div", { class: "bt-dlg", hidden: true });
  const table = h("div", { class: "bt-table kg-table" }, kozEl, seatEls[2], infoEl, seatEls[3], trickEl, seatEls[1], seatEls[0], msgEl, h("div", { class: "bt-br" }), dlgEl);
  ["tl", "top", "tr", "left", "mid", "right", "bl", "bot", "br"].forEach((a, i) => (table.children[i] as HTMLElement).style.gridArea = a);
  const lastEl = h("div", { class: "bt-last", hidden: true, onclick: () => { lastEl.hidden = true; } });
  trickEl.append(lastEl);
  const handEl = h("div", { class: "bt-hand", role: "group", "aria-label": L("Elindeki kartlar", "Your cards") });
  const clkEl = h("div", { class: "tb-clk", hidden: true }, h("i", {}));
  const handWrap = h("div", { class: "bt-handw" }, clkEl, handEl);
  const endEl = h("div", { class: "bt-end", hidden: true });
  const peek = h("button", { class: "bt-peek", hidden: true, onclick: () => { peek.hidden = true; endEl.hidden = false; } }, L("Sonuç", "Result"));
  const playEl = h("div", { class: "bt-play" }, table, handWrap, endEl, peek);
  const tips = new Tips(table, "king");
  const clock = new Clock((f, secs) => {
    clkEl.hidden = f < 0;
    clkEl.style.setProperty("--f", String(Math.max(0, f)));
    clkEl.classList.toggle("low", f >= 0 && secs <= 5);
  });
  host.onExit(() => { clock.stop(); clearTimeout(lastT); });
  const col = h("div", { class: "bt-col kg-col" }, playEl);
  host.stage.append(col);
  howTo(col, "king", () => L("20 el: her oyuncu sırası gelince 3 ceza oyunu ve 2 koz seçer. Cezada o kartları ya da elleri alma; kozda olabildiğince çok el al. Maç sonunda en yüksek puan kazanır.",
    "20 hands: on your turn to choose you name 3 penalty games and 2 trump games over the match. In a penalty game avoid those cards or tricks; in trumps take as many tricks as you can. The highest total after 20 hands wins."), playEl);
  fit(host, col);
  col.addEventListener("click", (e) => { if ((e.target as HTMLElement).closest(".k-howx")) requestAnimationFrame(size); });
  const sidePanel = side(host, col);

  // ----- controls
  const newBtn = h("button", { class: "btn pri", "data-keep": true, onclick: () => newMatchNow() }, L("Yeni maç", "New match"));
  const modeSeg = segmented<Mode>([["play", L("Sen vs 3 bot", "You vs 3 bots")], ["watch", L("4 botu izle", "Watch 4 bots")]], mode, (m) => setMode(m));
  const levelSeg = segmented<Level>([["easy", L("Kolay", "Easy")], ["normal", L("Normal", "Normal")], ["hard", L("Zor", "Hard")]], level, (v) => setLevel(v));
  host.controls.append(modeSeg, levelSeg,
    h("button", { class: "btn", "data-keep": true, onclick: () => settings.open() }, L("Masa ayarları", "Table settings")), newBtn);
  function newMatchNow() { if (!online) { save(SAVE, null); solo(); } else if (isHost) startMatch(); }
  function setMode(m: Mode) { mode = m; save("king.mode", m); modeSeg.querySelectorAll("button").forEach((b) => b.classList.toggle("on", b.dataset.v === m)); if (!online) solo(); }
  function setLevel(v: Level) { level = v; save("king.level", v); levelSeg.querySelectorAll("button").forEach((b) => b.classList.toggle("on", b.dataset.v === v)); }

  const settings = sheet(playEl, () => L("Masa ayarları", "Table settings"), () => paintSettings());
  function paintSettings() {
    const lock = online && !isHost;
    settings.body.replaceChildren(
      lock ? h("p", { class: "tb-rn" }, L("Çevrim içi odada bot seviyesini oda sahibi seçer.", "In an online room the host picks the bot level.")) : "",
      !online ? choiceRow<Mode>(L("Masa", "Table"), [["play", L("Sen + 3 bot", "You + 3 bots")], ["watch", L("4 botu izle", "Watch 4 bots")]], mode, (m) => { setMode(m); settings.close(); }) : "",
      !lock ? choiceRow<Level>(L("Bot seviyesi", "Bot level"), [["easy", L("Kolay", "Easy")], ["normal", L("Normal", "Normal")], ["hard", L("Zor", "Hard")]], level, (v) => setLevel(v),
        L("Zor botlar görünmeyen kartları daha çok dağıtımla dener ve daha derin düşünür.", "Hard bots try more deals of the unseen cards and think deeper.")) : "",
      choiceRow<number>(L("Hamle süresi", "Turn timer"), [[0, L("Kapalı", "Off")], [40, L("40 sn", "40 s")], [20, L("20 sn", "20 s")]], timerSecs, (v) => { timerSecs = v; save("king.timer", v); clock.stop(); syncClock(); },
        L("Süre dolarsa senin yerine oyun seçilir ya da oynanabilecek en küçük kart atılır. Uygulama arka plandayken süre durur.", "When time runs out a game is chosen for you, or your smallest playable card is played. The timer stops while the app is in the background.")),
      choiceRow<string>(L("Koç", "Coach"), [["0", L("Kapalı", "Off")], ["1", L("Açık", "On")]], coachOn ? "1" : "0", (v) => setCoach(v === "1"),
        L("Açıkken oynanabilir her kartın eli alma şansını ve oyun seçerken her oyunda beklenen puanı gösterir.", "When on, shows each playable card's chance to take the trick, and the points to expect in each game when you choose.")),
      h("div", { class: "tb-row" }, h("span", { class: "tb-rl" }, L("Rekorların", "Your records")), recordsEl()),
      h("div", { class: "tb-acts" },
        !lock ? h("button", { class: "btn pri", type: "button", onclick: () => { settings.close(); newMatchNow(); } }, L("Yeni maç", "New match")) : "",
        h("button", { class: "btn", type: "button", onclick: () => { tips.reset(); save("howto.king", false); settings.close(); paint(); } }, L("İpuçlarını yeniden göster", "Show tips again")),
        h("button", { class: "btn", type: "button", onclick: () => { settings.close(); if (col.classList.contains("k-land")) document.documentElement.classList.add("tb-con"); col.closest(".game")?.querySelector(".sec.vs")?.scrollIntoView({ behavior: "smooth", block: "start" }); } }, L("Arkadaşlarınla oyna", "Play with friends"))));
  }
  function recordsEl(): HTMLElement {
    const r = REC.get();
    const pct = (a: number, b: number) => (b ? Math.round((a / b) * 100) : 0);
    const cell = (v: string | number, t: string, hi = false) => h("div", { class: "tb-rec" + (hi ? " hi" : "") }, h("b", {}, String(v)), h("small", {}, t));
    return h("div", { class: "tb-recs" },
      cell(`${r.won}/${r.played}`, L("maç kazandın", "matches won"), true), cell(`%${pct(r.won, r.played)}`, L("kazanma oranı", "win rate")),
      cell(r.best > -99999 ? r.best : "–", L("en yüksek maç puanı", "best match total")), cell(r.kozBest || "–", L("bir kozda en çok el", "most tricks in a trump hand")),
      cell(r.clean, L("cezasız geçtiğin ceza eli", "penalty hands with nothing taken")), cell(r.bestStreak, L("en uzun seri", "best streak")));
  }

  // ----- console
  const foreEl = host.section(L("Botun düşüncesi", "What the bot thinks"));
  const readEl = host.section(L("Rakipleri okuma", "Reading the rivals"));
  const trackEl = host.section(L("Oynanan kartlar", "Cards played"));
  const scoreEl = host.section(L("Puan tablosu", "Score sheet"));
  const rulesEl = host.section(L("Kurallar", "Rules"));
  for (const el of [foreEl, scoreEl]) el.closest(".sec")!.classList.add("keep");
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
      human = seats.map((s) => s.human && (s.on || s.seat === me));
      newBtn.style.display = isHost ? "" : "none";
      epoch++; clearTimeout(botT); clearTimeout(nextT);
      endEl.hidden = true; peek.hidden = true; endShown = -1;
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
  const party = partyPanel(host, "king", hooks, {
    intro: () => L("Dört kişiye kadar: bir oda kur, kodu gönder. Boş koltuklara botlar oturur, bağlantısı kopanın yerine de bot oynar. Masayı oda sahibinin tarayıcısı yönetir; her oyuncunun ekranında yalnız kendi kartları görünür, ama mesajlar herkese açık bir aktarıcıdan herkese gittiği için meraklı biri trafiği okuyup başkalarının kartlarını görebilir.",
      "Up to four players: open a room and send the code. Bots take the empty seats and stand in for anyone who drops out. The host's browser runs the table; each screen shows only its own cards, but the messages pass through a public relay to every seat, so a determined player could read the traffic and see other hands."),
  });
  const resend = window.setInterval(() => { if (online && isHost && party.active) publish(true); }, 3000);
  host.onExit(() => { clearInterval(resend); clearTimeout(botT); clearTimeout(nextT); clearTimeout(noteT); });

  function readAct(d: unknown): Act | null {
    const o = d as { a?: string; k?: string; s?: number; c?: number } | null;
    if (!o || typeof o.a !== "string") return null;
    if (o.a === "choose" && typeof o.k === "string" && (o.k === "koz" || CEZALAR.includes(o.k as Contract))) return { a: "choose", k: o.k as Contract, s: typeof o.s === "number" ? Math.floor(o.s) : undefined };
    if (o.a === "play" && typeof o.c === "number") return { a: "play", c: Math.floor(o.c) };
    return null;
  }

  // ----- host / solo
  const viewSeat = () => (online ? mySeat : 0);
  const watching = () => !online && mode === "watch";
  function solo() {
    online = false; isHost = true; mySeat = 0;
    human = [mode === "play", false, false, false];
    const sv = mode === "play" ? load<Saved | null>(SAVE, null) : null;
    if (sv && sv.match && sv.rd && sv.match.history.length < HANDS && Array.isArray(sv.rd.hands)) {
      match = sv.match; rd = sv.rd;
      epoch++; clearTimeout(botT); clearTimeout(nextT);
      thought = null; dealNo++; chooseEval = null;
      endEl.hidden = true; peek.hidden = true;
      publish(); schedule();
      return;
    }
    startMatch();
  }
  function startMatch() {
    match = newMatch();
    startRound();
  }
  function startRound() {
    epoch++;
    clearTimeout(botT); clearTimeout(nextT);
    rd = deal(match, Math.random);
    thought = null; chooseEval = null;
    dealNo++;
    endEl.hidden = true; peek.hidden = true;
    publish();
    schedule();
  }
  function persist() {
    if (online || mode !== "play") return;
    save(SAVE, match.history.length >= HANDS ? null : { match, rd } satisfies Saved);
  }
  function knowledge(r: Round, s: number): Knowledge {
    return { me: s, hand: r.hands[s].slice(), k: r.contract!, trump: r.trump, declarer: r.declarer, hb: r.hb, tb: r.tb, trick: r.trick.slice(), done: r.done.slice(), cnt: r.hands.map((x) => x.length) };
  }
  function seen(s: number, forOther: boolean): Seen {
    const over = rd.phase === "over";
    let th = thought;
    if (th && (forOther || !watching())) th = { ...th, moves: undefined, options: undefined, perTrump: undefined };
    return {
      to: s, me: s, d: dealNo, hand: sortKing(rd.hands[s], rd.trump), cnt: rd.hands.map((x) => x.length), phase: rd.phase, turn: rd.turn, dealer: rd.dealer,
      declarer: rd.declarer, no: rd.no, contract: rd.contract, trump: rd.trump, hb: rd.hb, tb: rd.tb, trick: rd.trick.slice(), done: rd.done.slice(),
      val: rd.val, pens: rd.pens, tricks: rd.tricks, sc: match.scores, hist: match.history, koz: match.koz, ceza: match.ceza, used: match.used,
      allow: allowed(match, rd.declarer), over: over && match.history.length >= HANDS, bots: human.map((x) => !x), dealt: over ? rd.dealt : null, th, watch: watching(),
    };
  }
  function publish(quiet = false) {
    if (online && isHost) for (let s = 1; s < 4; s++) if (human[s]) party.sendState(seen(s, true));
    if (!quiet) { persist(); receive(seen(viewSeat(), false)); }
  }
  function hostAct(s: number, x: Act): string {
    const err = act(match, rd, s, x);
    if (err) return err;
    if (rd.phase === "over") {
      book(match, rd);
      if (!online && mode === "play" && match.history.length >= HANDS) {
        const best = Math.max(...match.scores);
        bump("king", match.scores[0] === best ? "w" : "l");
      }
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
      const over = match.history.length >= HANDS;
      clearTimeout(nextT);
      if (watching()) nextT = window.setTimeout(() => { if (ep === epoch && !host.closed) over ? startMatch() : startRound(); }, (over ? 8000 : 5000) * Math.max(SPEED, 0.4));
      return;
    }
    const s = rd.turn;
    if (human[s]) return;
    const ep = epoch, at = rd.done.length * 4 + rd.trick.length + (rd.contract ? 100 : 0);
    const stillHere = () => ep === epoch && !host.closed && isHost && rd.turn === s && !human[s] && at === rd.done.length * 4 + rd.trick.length + (rd.contract ? 100 : 0);
    const justTook = rd.phase === "play" && !rd.trick.length && rd.done.length > 0;
    const delay = (rd.phase === "choose" ? 1100 : justTook ? 1500 : 700) * (watching() ? 0.8 : 1);
    const t0 = Date.now();
    const wait = (fn: () => void) => { const left = Math.max(0, delay * SPEED - (Date.now() - t0)); botT = window.setTimeout(() => { if (stillHere()) fn(); }, left); };
    if (rd.phase === "choose") {
      const allow = allowed(match, s);
      const go = (ev: ChoiceEval) => {
        if (!stillHere()) return;
        wait(() => {
          thought = { s, kind: "choose", k: ev.best.k, trump: ev.best.trump, exp: ev.best.exp, options: ev.options, perTrump: ev.perTrump, samples: ev.sims };
          hostAct(s, { a: "choose", k: ev.best.k, s: ev.best.trump });
        });
      };
      think<ChoiceEval>("king.choose", { hand: rd.hands[s], allow, level }).promise.then(go).catch(() => go(evalChoice(rd.hands[s], allow, level)));
      return;
    }
    think<PlayResult>("king.play", { k: knowledge(rd, s), level }).promise.then((res) => {
      if (!stillHere()) return;
      wait(() => {
        thought = { s, kind: "play", exp: res.exp, card: res.best, moves: res.moves, samples: res.samples, iters: res.iters, ms: res.ms };
        if (hostAct(s, { a: "play", c: res.best })) hostAct(s, { a: "play", c: legal(rd, s)[0] });
      });
    }).catch(() => {});
  }

  // ----- every screen
  function send(x: Act) {
    if (!cur || watching()) return;
    tips.done(x.a === "choose" ? "choose" : "play");
    if (!online || isHost) {
      const err = hostAct(viewSeat(), x);
      if (err) flash(err);
    } else party.sendInput(x);
  }
  function flash(err: WhyT | string) {
    const led = cur && cur.trick.length ? suitName(suitOf(cur.trick[0].c)) : "";
    const msg: Record<string, string> = {
      follow: L(`Yerdeki rengi izlemelisin: ${led}.`, `You must follow suit: ${led}.`),
      under: L("Yerdeki büyük kartın altında kalan ceza kartını atmak zorundasın.", "You must play your penalty card that falls under the highest card."),
      pen: L("O renk sende yok: bir ceza kartı atmak zorundasın.", "You're out of that suit: you must discard a penalty card."),
      trump: L("O renk sende yok: koz atmalısın.", "You're out of that suit: you must trump."),
      hearts: L("Kupa henüz atılmadı: başka renkten başla.", "Hearts aren't broken yet: lead another suit."),
      trumplock: L("Koz henüz kırılmadı: başka renkten başla.", "Trump isn't broken yet: lead another suit."),
      turn: L("Sıra sende değil.", "It isn't your turn."),
      contract: L("Bu oyunu artık seçemezsin.", "You can't choose that game any more."),
    };
    note = msg[err] ?? "";
    if (note) { sfx.tick(); paintMsg(); clearTimeout(noteT); noteT = window.setTimeout(() => { note = ""; paintMsg(); }, 2600); }
  }
  const penHeavy = (t: Trick, s: Seen) => !!s.contract && s.contract !== "koz" && (t.plays.some((p) => rulesOf(s.contract!, s.trump).val[p.c] < 0) || s.contract === "elalmaz" || (s.contract === "soniki" && s.done.length >= 12));
  function receive(s: Seen) {
    const prev = cur;
    cur = s;
    let snap: Snap | null = null;
    if (!prev || prev.d !== s.d) { sel = -1; sweep = null; endShown = -1; endEl.hidden = true; peek.hidden = true; readKey = ""; lastEl.hidden = true; if (s.hand.length && s.phase !== "over") { dealAnim = true; cardS.deal(); } }
    else {
      const plays = (x: Seen) => x.done.length * 4 + x.trick.length;
      if (plays(s) > plays(prev)) {
        const every = (x: Seen) => [...x.done.flatMap((t) => t.plays), ...x.trick];
        for (const p of every(s).slice(every(prev).length).slice(-1)) cardS.play(rel(p.s));
        if (plays(s) - plays(prev) <= 2) snap = snapshot();
      }
      if (s.done.length > prev.done.length) {
        const t = s.done[s.done.length - 1];
        sweep = { idx: s.done.length - 1, t: Date.now() };
        cardS.sweep(rel(t.win), penHeavy(t, s), 1.0);
        if (t.win === s.me && !s.watch && s.contract === "koz") setTimeout(() => sfx.point(), 260);
        setTimeout(() => { if (cur && cur.d === s.d) paintTrick(); }, 950);
        setTimeout(() => { if (cur && cur.d === s.d) { paintTrick(); paintSeats(); } }, 1400);
      }
      if (s.contract && !prev.contract) { cardS.flip(); kozEl.classList.remove("pop"); void kozEl.offsetWidth; kozEl.classList.add("pop"); }
    }
    if (sel >= 0 && !s.hand.includes(sel)) sel = -1;
    paint();
    if (snap && prev) animate(prev, s, snap);
    if (s.phase === "over" && endShown !== s.d) {
      endShown = s.d;
      const d = s.hist[s.hist.length - 1]?.delta[s.me] ?? 0;
      if (!s.watch) { d > 0 ? sfx.win() : d < 0 && d <= -100 ? sfx.lose() : sfx.draw(); record(s); }
      cardS.shuffle(2.2);
      setTimeout(() => { if (cur?.d === s.d && cur.phase === "over") showEnd(); }, 1500);
    }
    syncClock();
    guide(s);
  }
  function record(s: Seen) {
    const last = s.hist[s.hist.length - 1];
    if (!last) return;
    const r0 = REC.get();
    const mine = last.delta[s.me];
    REC.add({ hands: 1, clean: last.k !== "koz" && mine === 0 ? 1 : 0 });
    REC.set({ bestHand: Math.max(r0.bestHand, mine), kozBest: last.k === "koz" ? Math.max(r0.kozBest, last.tricks[s.me]) : r0.kozBest });
    if (s.over) {
      const best = Math.max(...s.sc);
      const won = s.sc[s.me] === best;
      const streak = won ? r0.streak + 1 : 0;
      REC.add({ played: 1, won: won ? 1 : 0 });
      REC.set({ streak, bestStreak: Math.max(r0.bestStreak, streak), best: Math.max(r0.best, s.sc[s.me]) });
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
    const all = (x: Seen) => [...x.done.flatMap((t) => t.plays), ...x.trick];
    for (const p of all(s).slice(all(prev).length)) {
      const r = rel(p.s);
      const dst = slots[r].querySelector<HTMLElement>(`.bt-c[data-c="${p.c}"]`);
      const to = rectOf(dst);
      if (!dst || !to) continue;
      let from = r === 0 && !s.watch ? snap.cards.get(p.c) ?? null : null;
      if (!from) {
        const a = snap.seat[r];
        if (!a) continue;
        const w = to.width * 0.55, hh = to.height * 0.55;
        from = new DOMRect(a.left + a.width / 2 - w / 2, a.top + a.height / 2 - hh / 2, w, hh);
      }
      dst.classList.remove("fresh");
      const rot = [0, 6, 3, -5][r];
      holdUntil(dst, fly(cardEl(p.c), from, to, { ms: 360, rot0: r === 0 ? 0 : rot * 3, rot: 0, arc: r === 0 ? -20 : -8 }));
    }
  }

  // ----- the turn timer
  function syncClock() {
    const s = cur;
    if (!s || !timerSecs || s.watch || s.phase === "over" || s.turn !== s.me) { clock.stop(); return; }
    const key = `${s.d}:${s.phase}:${s.done.length}:${s.trick.length}`;
    clock.run(key, timerSecs, () => {
      const c = cur;
      if (!c || c.turn !== c.me || c.watch) return;
      if (c.phase === "choose") {
        const n = [0, 1, 2, 3].map((t) => c.hand.filter((x) => suitOf(x) === t).length);
        const k = c.allow.includes("koz") ? "koz" : c.allow[0];
        send({ a: "choose", k, s: n.indexOf(Math.max(...n)) });
      } else if (c.phase === "play") {
        const leg = myLegal(c);
        const low = leg.slice().sort((a, b) => (a % 13) - (b % 13))[0];
        sel = -1;
        if (low !== undefined) send({ a: "play", c: low });
      }
    });
  }
  function myLegal(s: Seen): Card[] {
    if (s.phase !== "play" || !s.contract) return [];
    return legalT(s.hand, { trick: s.trick, hb: s.hb, tb: s.tb, first: s.done.length === 0 }, rulesOf(s.contract, s.trump));
  }
  function myWhy(s: Seen, c: Card): WhyT {
    const r = { hands: [s.hand], trick: s.trick, hb: s.hb, tb: s.tb, done: s.done, contract: s.contract, trump: s.trump, phase: s.phase } as unknown as Round;
    return why(r, 0, c);
  }

  // ----- first-time tips
  function guide(s: Seen) {
    if (s.watch || s.phase === "over" || !s.hand.length || (col.querySelector(".k-how") && !col.classList.contains("k-land"))) { tips.hide(); return; }
    if (s.turn !== s.me) {
      if (s.phase === "play" && !tips.seen("track")) tips.show("track", L("Oyun sol üstte. Oyuncuların altındaki sayı bu elde aldıkları puan; aldıkları ceza kartları yanlarında durur.", "The game is at the top left. Under each player: the points taken this hand; penalty cards they took lie by their name."));
      else tips.hide();
      return;
    }
    if (s.phase === "choose") tips.show("choose", L("Oyunu sen seçiyorsun: eline en az zarar verecek cezayı ya da güçlü bir rengin varsa kozu seç. Her cezadan maçta en çok iki kez oynanır.", "You choose: pick the penalty game your hand fears least, or trumps with a strong suit. Each penalty game is played at most twice a match."));
    else tips.show("play", L("Oynanabilir kartlar parlak. Karta dokun, sonra tekrar dokun ya da yukarı sürükle.", "Playable cards are lit. Tap a card, then tap it again or drag it up."));
  }

  // ----- names
  const rel = (seat: number) => (seat - (cur?.me ?? 0) + 4) % 4;
  function nameOf(seat: number): string {
    const me = cur?.me ?? viewSeat();
    if (seat === me && !(cur?.watch ?? watching())) return L("Sen", "You");
    const bots = cur?.bots ?? human.map((x) => !x);
    if (online) return bots[seat] ? `Bot ${seat + 1}` : seat === 0 ? L("Oda sahibi", "Host") : L(`Oyuncu ${seat + 1}`, `Player ${seat + 1}`);
    return `Bot ${seat + 1}`;
  }
  const myTurn = () => !!cur && !cur.watch && cur.turn === cur.me && cur.phase !== "over";
  const canPlay = () => myTurn() && cur!.phase === "play";
  const signed = (v: number) => (v > 0 ? "+" : v < 0 ? "−" : "") + Math.abs(v);

  // ----- painting
  function paint() {
    if (!cur) return;
    paintSeats();
    paintCenter();
    paintTrick();
    paintMsg();
    paintHand();
    paintDialog();
    status();
    sidePanel.buttons([
      { icon: IC.coach, label: L("Koç", "Coach"), onclick: () => setCoach(!coachOn), on: coachOn },
      { icon: IC.last, label: L("Son el", "Last trick"), onclick: () => showLast(), off: !cur.done.length },
      { icon: IC.gear, label: L("Ayarlar", "Settings"), onclick: () => settings.open() },
    ]);
    table.className = "bt-table kg-table" + (cur.phase === "over" ? "" : " t" + rel(cur.turn));
    table.style.setProperty("--turn", SEAT_COL[cur.turn]);
    paintConsole();
  }
  function paintSeats() {
    const s = cur!;
    // penalty cards only show once their trick has been swept in
    const sweeping = sweep && Date.now() - sweep.t < 1300 ? s.done[sweep.idx] : null;
    for (let seat = 0; seat < 4; seat++) {
      const r = rel(seat);
      const el = seatEls[r];
      const on = s.turn === seat && s.phase !== "over";
      el.className = "bt-seat p" + r + (on ? " on" : "") + (r === 0 ? " me-seat" : "");
      el.style.setProperty("--c", SEAT_COL[seat]);
      const thinking = on && s.bots[seat];
      let line: Node | string = "";
      if (s.phase === "choose") line = seat === s.declarer ? h("span", { class: "bt-bub pass" }, L("seçiyor", "choosing")) : "";
      else if (s.contract) {
        let pens = s.pens[seat];
        let v = s.val[seat];
        if (sweeping && sweeping.win === seat) {
          const R = rulesOf(s.contract, s.trump);
          pens = pens.filter((c) => !sweeping.plays.some((p) => p.c === c));
          v -= sweeping.plays.reduce((a, p) => a + R.val[p.c], 0) + R.trickVal + (sweep!.idx >= 11 ? R.lastTwo : 0);
        }
        const chips = s.contract === "kupa" ? (pens.length ? `<span class="kg-pc">${chip(pens[pens.length - 1])}${pens.length > 1 ? `<i>×${pens.length}</i>` : ""}</span>` : "")
          : pens.length ? `<span class="kg-pc">${pens.map(chip).join("")}</span>` : "";
        line = h("span", { class: "bt-tk kg-tk" + (v < 0 ? " neg" : v > 0 ? " ok" : ""), html: `<b>${s.contract === "koz" ? String(s.tricks[seat] - (sweeping && sweeping.win === seat ? 1 : 0)) : signed(v)}</b>${s.contract === "koz" ? `<small>${L(" el", " tr")}</small>` : ""}${chips}` });
      }
      const backs = r === 0 ? "" : h("div", { class: "bt-backs" }, ...Array.from({ length: Math.min(13, s.cnt[seat]) }, () => h("i", {})));
      el.replaceChildren(
        h("i", { class: "bt-av" }, String(seat + 1)),
        h("div", { class: "bt-who" }, h("b", {}, nameOf(seat)), h("small", {}, `${signed(s.sc[seat])} ${L("puan", "pts")}`)),
        line, seat === s.declarer ? h("i", { class: "bt-gavel", title: L("Oyunu seçen", "Chose the game") }, L("S", "C")) : "", backs,
        thinking && s.phase !== "choose" ? h("span", { class: "bt-dots" }, h("i", {}), h("i", {}), h("i", {})) : "");
      if (seat === s.dealer) { el.classList.add("dealer"); el.title = L("Dağıtan", "Dealer"); } else el.title = "";
    }
  }
  function paintCenter() {
    const s = cur!;
    if (s.contract) {
      const koz = s.contract === "koz";
      kozEl.className = "bt-koz kg-game set" + (koz && (s.trump === 1 || s.trump === 2) ? " red" : "") + (koz ? "" : " ceza");
      kozEl.replaceChildren(h("small", {}, koz ? L("KOZ", "TRUMP") : L("CEZA", "PENALTY")),
        koz ? h("span", { class: "bt-kozs", html: suitSvg(s.trump) }) : h("span", { class: "kg-gname" }, shortName(s.contract)),
        h("em", {}, nameOf(s.declarer)), koz && !s.tb ? h("small", { class: "bt-unb" }, L("kırılmadı", "unbroken")) : (s.contract === "kupa" || s.contract === "rifki") && !s.hb ? h("small", { class: "bt-unb" }, L("kupa açılmadı", "hearts unbroken")) : "");
      kozEl.title = gameName(s.contract) + (koz ? ": " + suitName(s.trump) : " · " + penText(s.contract));
    } else {
      kozEl.className = "bt-koz kg-game";
      kozEl.replaceChildren(h("small", {}, L("OYUN", "GAME")), h("span", { class: "bt-kozq" }, "?"), h("em", {}, nameOf(s.declarer)));
      kozEl.title = "";
    }
    infoEl.replaceChildren(h("small", {}, L("EL", "HAND")), h("b", {}, `${Math.min(s.hist.length + (s.phase === "over" ? 0 : 1), HANDS)}/${HANDS}`));
  }
  function paintTrick() {
    if (!cur) return;
    const s = cur;
    let plays: Play[] = s.trick, win = -1, cls = "";
    if (!plays.length && sweep && sweep.idx === s.done.length - 1 && s.done.length) {
      const age = Date.now() - sweep.t;
      if (age < 1400) {
        const t = s.done[sweep.idx];
        plays = t.plays; win = t.win;
        cls = age > 900 ? " sweep w" + rel(win) : " won";
      }
    }
    if (s.trick.length) win = s.trick[winnerT(s.trick, s.trump)].s;
    trickEl.className = "bt-trick" + cls;
    const key = plays.map((p) => p.s + ":" + p.c).join(",") + cls + win;
    if (trickEl.dataset.k === key) return;
    trickEl.dataset.k = key;
    for (let r = 0; r < 4; r++) slots[r].replaceChildren();
    const R = s.contract ? rulesOf(s.contract, s.trump) : null;
    plays.forEach((p, i) => {
      const el = cardEl(p.c, "tc" + (p.s === win ? " lead" : "") + (i === plays.length - 1 && cls === "" ? " fresh" : "") + (R && R.val[p.c] < 0 ? " kg-pen" : ""));
      el.setAttribute("aria-label", `${nameOf(p.s)}: ${cardName(p.c)}`);
      slots[rel(p.s)].append(el);
    });
  }
  function paintMsg() {
    if (!cur) return;
    const s = cur;
    let m = "", tone = "";
    if (note) { m = note; tone = " bad"; }
    else if (s.phase === "over") m = handTitle(s);
    else if (s.watch) m = `${nameOf(s.turn)} ${s.phase === "choose" ? L("oyunu seçiyor", "chooses the game") : L("oynuyor", "plays")}`;
    else if (s.turn === s.me) {
      tone = " mine";
      m = s.phase === "choose" ? L("Oyunu sen seçiyorsun", "You choose the game")
        : sel >= 0 ? L("Oynamak için tekrar dokun", "Tap again to play") : !s.trick.length ? L("Sıra sende: ilk kartı at", "Your lead") : L("Sıra sende: bir kart oyna", "Your turn: play a card");
    } else m = `${nameOf(s.turn)} ${s.phase === "choose" ? L("oyunu seçiyor", "is choosing the game") : L("oynuyor", "is playing")}`;
    msgEl.className = "bt-msg" + tone;
    msgEl.textContent = m;
  }
  function showLast() {
    const s = cur;
    if (!s || !s.done.length) return;
    const t = s.done[s.done.length - 1];
    lastEl.replaceChildren(
      h("small", {}, L(`Son el · ${nameOf(t.win)} aldı`, `Last trick · ${nameOf(t.win)} took it`)),
      h("div", { class: "bt-lastx" }, ...t.plays.map((p) => h("span", { class: "r" + rel(p.s) }, cardEl(p.c, "lc" + (p.s === t.win ? " lead" : ""))))));
    lastEl.hidden = false;
    clearTimeout(lastT);
    lastT = window.setTimeout(() => { lastEl.hidden = true; }, 3200);
  }

  // ----- the hand
  let handKey = "";
  let coachMoves: MoveStat[] | null = null;
  function paintHand() {
    const s = cur!;
    const leg = canPlay() ? new Set(myLegal(s)) : null;
    const key = [s.d, s.hand.join(","), sel, leg ? [...leg].join(",") : "-", rowsN, s.watch, coachOn && coachMoves ? coachMoves.map((m) => m.c + ":" + m.take.toFixed(2)).join(",") : ""].join("|");
    if (key === handKey) return;
    handKey = key;
    const cards = s.hand;
    const n = cards.length;
    const rows: Card[][] = rowsN === 2 && n > 7 ? [cards.slice(0, Math.ceil(n / 2)), cards.slice(Math.ceil(n / 2))] : [cards];
    handEl.className = "bt-hand rows" + rows.length + (s.watch ? " watch" : "") + (leg ? " live" : "") + (dealAnim ? " dealing" : "");
    if (dealAnim) { dealAnim = false; setTimeout(() => handEl.classList.remove("dealing"), 1400); }
    let order = 0;
    const R = s.contract ? rulesOf(s.contract, s.trump) : null;
    handEl.replaceChildren(...rows.map((row) => h("div", { class: "bt-row" }, ...row.map((c, i) => {
      const mid = (row.length - 1) / 2;
      const ok = !leg || leg.has(c);
      const el = cardEl(c, "hc" + (c === sel ? " sel" : "") + (leg && !ok ? " no" : "") + (leg && ok ? " ok" : "") + (R && R.val[c] < 0 ? " kg-pen" : ""));
      el.style.setProperty("--rot", rows.length === 1 ? `${((i - mid) * 1.2).toFixed(2)}deg` : "0deg");
      el.style.setProperty("--dy", rows.length === 1 ? `${(Math.pow(i - mid, 2) * 0.45).toFixed(1)}px` : "0px");
      el.style.setProperty("--i", String(order++));
      el.setAttribute("role", "button");
      el.setAttribute("tabindex", "0");
      el.setAttribute("aria-label", cardName(c) + (R && R.val[c] < 0 ? " · " + L("ceza kartı", "penalty card") : "") + (leg && !ok ? " · " + L("oynanamaz", "not playable") : ""));
      const cm = coachOn && coachMoves ? coachMoves.find((m) => m.c === c) : null;
      if (cm && leg && ok) el.append(h("span", { class: "bt-pct", title: L("Bu eli alma şansı", "Chance to take this trick") }, Math.round(cm.take * 100) + "%"));
      el.addEventListener("pointerdown", (e) => down(e, c, el));
      el.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); tapCard(c, false); } });
      return el;
    }))));
  }
  function tapCard(c: Card, mouse: boolean) {
    const s = cur;
    if (!s || s.watch) return;
    if (!canPlay()) { if (s.phase === "play" && s.turn !== s.me) { sel = sel === c ? -1 : c; cardS.lift(); paintHand(); } return; }
    const w = myWhy(s, c);
    if (w) { flash(w); shake(c); return; }
    if (mouse || sel === c) { sel = -1; send({ a: "play", c }); return; }
    sel = c;
    cardS.lift();
    paintHand(); paintMsg();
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
    if (!dr.drag && dy < -14 && Math.abs(dy) > Math.abs(dx) && canPlay()) { dr.drag = true; dr.el.classList.add("drag"); }
    if (dr.drag) dr.el.style.setProperty("--drag", `translate(${dx}px, ${Math.min(0, dy)}px)`);
  });
  host.on("pointerup", (e) => {
    if (!dr || e.pointerId !== dr.id) return;
    const d = dr; dr = null;
    if (!d.drag) { tapCard(d.c, d.mouse); return; }
    d.el.classList.remove("drag"); d.el.style.removeProperty("--drag");
    if (e.clientY - d.y < -60) {
      const w = myWhy(cur!, d.c);
      if (w) { flash(w); shake(d.c); } else { sel = -1; send({ a: "play", c: d.c }); }
    }
  });
  host.on("pointercancel", () => { if (dr) { dr.el.classList.remove("drag"); dr.el.style.removeProperty("--drag"); dr = null; } });
  host.on("keydown", (e) => { if (e.key === "Escape" && sel >= 0) { sel = -1; paintHand(); paintMsg(); } });

  // ----- choosing the game, on the felt
  let dlgKey = "";
  function paintDialog() {
    const s = cur!;
    const show = myTurn() && s.phase === "choose";
    const key = [s.d, s.phase, s.turn, show, coachOn, chooseEval ? 1 : 0].join("|");
    if (key === dlgKey) return;
    dlgKey = key;
    if (!show) { dlgEl.hidden = true; dlgEl.replaceChildren(); return; }
    dlgEl.hidden = false;
    const coach = coachOn && chooseEval ? chooseEval : null;
    const opt = (k: Contract, t = -1) => coach?.options.find((o) => o.k === k && (k !== "koz" || t < 0 || o.trump === t));
    const tip = coach ? coach.best : null;
    const cezaBtn = (k: Contract) => {
      const ok = s.allow.includes(k);
      const left = CEZA_MAX - (s.used[k] ?? 0);
      const o = opt(k);
      return h("button", { class: "kg-opt" + (tip && tip.k === k ? " tip" : ""), disabled: !ok, onclick: () => send({ a: "choose", k }), "aria-label": `${gameName(k)} · ${penText(k)}` },
        h("b", {}, gameName(k)), h("small", {}, o ? L(`beklenen ${signed(Math.round(o.exp))}`, `expect ${signed(Math.round(o.exp))}`) : left <= 0 ? L("bitti", "used up") : s.ceza[s.me] >= CEZA_EACH ? L("cezan bitti", "no penalties left") : penText(k)),
        h("i", { class: "kg-left", "aria-hidden": "true" }, ...[0, 1].map((x) => h("u", { class: x < left ? "on" : "" }))));
    };
    const kozOk = s.allow.includes("koz");
    const counts = [0, 1, 2, 3].map((t) => s.hand.filter((c) => suitOf(c) === t).length);
    dlgEl.replaceChildren(h("div", { class: "bt-dbox kg-dbox" },
      h("b", { class: "bt-dt" }, L("Oyunu seç", "Choose the game")),
      h("p", { class: "bt-ds" }, L(`Kalan hakların: ceza ${CEZA_EACH - s.ceza[s.me]}/${CEZA_EACH} · koz ${KOZ_EACH - s.koz[s.me]}/${KOZ_EACH}. İlk kartı sen atacaksın.`,
        `Your choices left: penalty ${CEZA_EACH - s.ceza[s.me]}/${CEZA_EACH} · trumps ${KOZ_EACH - s.koz[s.me]}/${KOZ_EACH}. You lead first.`)),
      coach ? h("p", { class: "bt-dhint" }, L(`Koç: ${gameName(coach.best.k)}${coach.best.k === "koz" ? " " + suitName(coach.best.trump) : ""} (ortalama ele göre ${signed(Math.round(coach.best.adv))})`,
        `Coach: ${gameName(coach.best.k)}${coach.best.k === "koz" ? " " + suitName(coach.best.trump) : ""} (${signed(Math.round(coach.best.adv))} against an average hand)`)) : "",
      h("div", { class: "kg-opts" }, ...CEZALAR.map(cezaBtn)),
      h("div", { class: "kg-kozrow" + (kozOk ? "" : " off") },
        h("span", { class: "kg-kozl" }, h("b", {}, L("Koz", "Trumps")), h("small", {}, kozOk ? L(`${KOZ_EACH - s.koz[s.me]} hakkın var`, `${KOZ_EACH - s.koz[s.me]} left`) : L("kozun bitti", "none left"))),
        h("div", { class: "bt-suits" }, ...[0, 1, 3, 2].map((t) => h("button", {
          class: "bt-suit" + (t === 1 || t === 2 ? " red" : "") + (tip && tip.k === "koz" && tip.trump === t ? " tip" : ""), disabled: !kozOk,
          onclick: () => send({ a: "choose", k: "koz", s: t }), "aria-label": L(`Koz: ${suitName(t)}`, `Trumps: ${suitName(t)}`),
        }, h("span", { html: suitSvg(t) }), h("small", {}, coach ? signed(Math.round(coach.perTrump[t])) : `${counts[t]} ${L("kart", "cards")}`))))),
    ));
  }

  function status() {
    const s = cur!;
    if (s.phase === "over") { host.status(handTitle(s) + (s.over ? " · " + L("maç bitti", "match over") : ""), s.watch ? "" : (s.hist[s.hist.length - 1]?.delta[s.me] ?? 0) >= 0 ? "good" : "bad"); return; }
    if (s.watch) { host.status(`${nameOf(s.turn)} ${L("oynuyor", "to play")}`); return; }
    if (s.turn === s.me) host.status(s.phase === "choose" ? L("Oyunu seç", "Choose the game") : L("Sıra sende", "Your turn"), "warn");
    else host.status(`<span class="spin"></span> ${esc(nameOf(s.turn))} ${s.phase === "choose" ? L("oyunu seçiyor", "is choosing") : L("oynuyor", "is playing")}`);
  }
  function handTitle(s: Seen): string {
    const last = s.hist[s.hist.length - 1];
    if (!last || !s.contract) return "";
    const g = gameName(last.k);
    if (s.watch) return L(`${g} bitti`, `${g} is over`);
    const d = last.delta[s.me];
    const n = last.tricks[s.me];
    if (last.k === "koz") return L(`${g}: ${n} el aldın, ${signed(d)}`, `${g}: you took ${n} trick${n === 1 ? "" : "s"}, ${signed(d)}`);
    return d === 0 ? L(`${g}: hiç ceza almadın`, `${g}: you took nothing`) : L(`${g}: ${signed(d)}`, `${g}: ${signed(d)}`);
  }

  // ----- end of hand
  function showEnd() {
    const s = cur!;
    const last = s.hist[s.hist.length - 1];
    if (!last) return;
    let order = [s.me, next(s.me), next(next(s.me)), next(next(next(s.me)))];
    const best = Math.max(...s.sc);
    const champs = [0, 1, 2, 3].filter((q) => s.sc[q] === best);
    if (s.over) order = order.slice().sort((a, b) => s.sc[b] - s.sc[a]);
    const canNext = !online || isHost;
    const rows = order.map((q, i) => h("tr", { class: q === s.me && !s.watch ? "me" : "", style: `--c:${SEAT_COL[q]}` },
      h("td", {}, s.over ? h("em", {}, String(i + 1)) : "", h("b", {}, nameOf(q)), q === last.declarer ? h("i", { class: "bt-gavel" }, L("S", "C")) : ""),
      h("td", {}, String(last.tricks[q])),
      h("td", { class: last.delta[q] > 0 ? "pos" : last.delta[q] < 0 ? "neg" : "" }, signed(last.delta[q])),
      h("td", { class: "tot" }, signed(s.sc[q]))));
    const hands = s.dealt ? h("details", { class: "bt-dealtd" }, h("summary", {}, L("Dağıtılan eller", "The hands as dealt")), h("div", { class: "bt-dealt" }, ...order.map((q) => h("div", { class: "bt-dl", style: `--c:${SEAT_COL[q]}` },
      h("b", {}, nameOf(q)), h("span", { html: sortKing(s.dealt![q], last.trump).map(chip).join("") }))))) : "";
    const iWon = s.over && !s.watch && champs.includes(s.me);
    const good = s.watch ? "" : iWon || (!s.over && last.delta[s.me] >= 0) ? " good" : "";
    const rec = REC.get();
    endEl.className = "bt-end" + good;
    endEl.replaceChildren(h("div", { class: "bt-endbox" + (s.over ? " match" : "") },
      s.over ? h("div", { class: "bt-crown", "aria-hidden": "true" }, iWon ? "★" : "♛") : "",
      h("b", { class: "bt-endt" }, s.over ? (iWon ? L("Maçı kazandın!", "You won the match!") : L("Maç bitti", "Match over")) : handTitle(s)),
      s.over ? h("p", { class: "bt-ends champ" }, L("Kazanan: ", "Winner: ") + champs.map(nameOf).join(", ") + ` · ${signed(best)} ${L("puan", "pts")}`)
        : h("p", { class: "bt-ends" }, last.k === "koz" ? h("span", { class: "bt-endk", html: suitChip(last.trump) }) : "", ` ${gameName(last.k)} · ${nameOf(last.declarer)} ${L("seçti", "chose")}${last.early ? " · " + L("cezalar bitince el kapandı", "ended when the last penalty card fell") : ""}`),
      h("table", { class: "bt-sct" }, h("tr", {}, h("th", {}, ""), h("th", {}, L("El", "Tricks")), h("th", {}, L("Bu el", "Hand")), h("th", {}, L("Toplam", "Total"))), ...rows),
      s.over && !s.watch ? h("p", { class: "bt-ends recs" }, L(`Maçlar: ${rec.won}/${rec.played} · seri ${rec.streak}`, `Matches: ${rec.won}/${rec.played} · streak ${rec.streak}`)) : "",
      h("div", { class: "bt-enda" },
        canNext ? h("button", { class: "btn pri", onclick: () => { endEl.hidden = true; s.over ? (save(SAVE, null), startMatch()) : startRound(); } }, s.over ? L("Yeni maç", "New match") : L(`Sonraki el (${s.hist.length + 1}/${HANDS})`, `Next hand (${s.hist.length + 1}/${HANDS})`))
          : h("span", { class: "hint" }, L("Oda sahibi sonraki eli başlatacak…", "The host starts the next hand…")),
        h("button", { class: "btn", onclick: () => { endEl.hidden = true; peek.hidden = false; } }, L("Masaya bak", "Look at the table"))),
      hands));
    endEl.hidden = false;
    peek.hidden = true;
    clock.stop();
    tips.hide();
  }

  // ----- the console
  let coachKey = "", readKey = "", coachSeq = 0, readSeq = 0;
  function know(s: Seen): Knowledge {
    return { me: s.me, hand: s.hand.slice(), k: s.contract!, trump: s.trump, declarer: s.declarer, hb: s.hb, tb: s.tb, trick: s.trick, done: s.done, cnt: s.cnt };
  }
  function setCoach(v: boolean) {
    coachOn = v; save("king.coach", v);
    coachKey = ""; dlgKey = ""; handKey = "";
    paintCoachToggle();
    paint();
  }
  function paintCoachToggle() {
    const box = h("input", { type: "checkbox", onchange: (e: Event) => setCoach((e.target as HTMLInputElement).checked) }) as HTMLInputElement;
    box.checked = coachOn;
    coachRow.replaceChildren(box, h("span", {}, L("Koç: kendi kartlarımın ve oyunlarımın şansını göster", "Coach: show the chances of my own cards and games")));
  }
  function paintConsole() {
    const s = cur!;
    paintForecast(s);
    paintTracker(s);
    paintScores(s);
    const ck = [coachOn, s.d, s.phase, s.turn, s.done.length, s.trick.length, s.watch].join("|");
    if (ck !== coachKey) {
      coachKey = ck;
      coachMoves = null;
      coachBody.replaceChildren();
      if (coachOn && !s.watch && s.hand.length) {
        const seq = ++coachSeq;
        if (s.phase === "choose" && s.turn === s.me) {
          coachBody.innerHTML = `<p class="bt-p"><span class="spin"></span> ${L("Oyunlar deneniyor…", "Trying every game…")}</p>`;
          think<ChoiceEval>("king.choose", { hand: s.hand, allow: s.allow, level: "normal" }).promise.then((ev) => {
            if (seq !== coachSeq || host.closed) return;
            chooseEval = ev; dlgKey = ""; paintDialog();
            coachBody.innerHTML = `<p class="bt-p">${L("Koç: senin elinle her oyunda beklenen puan", "Coach: the points to expect in each game with your hand")}</p>` + optionsTable(ev);
          }).catch(() => {});
        } else if (canPlay()) {
          coachBody.innerHTML = `<p class="bt-p"><span class="spin"></span> ${L("Kartların hesaplanıyor…", "Weighing your cards…")}</p>`;
          think<PlayResult>("king.play", { k: know(s), level: "normal" }).promise.then((res) => {
            if (seq !== coachSeq || host.closed) return;
            coachMoves = res.moves;
            coachBody.innerHTML = `<p class="bt-p">${L("Koç: her oynanabilir kartın bu eli alma şansı ve el sonunda beklenen puanın", "Coach: each playable card's chance to take this trick, and your expected points for the hand")}</p>` + movesTable(res.moves) + metaLine(res);
            handKey = ""; paintHand();
          }).catch(() => {});
        }
      }
    }
    const rk = [s.d, s.done.length, s.trick.length, s.contract ?? "-"].join("|");
    if (rk !== readKey && s.hand.length && s.contract && s.phase === "play") {
      readKey = rk;
      const seq = ++readSeq;
      think<ReadT>("king.read", { k: know(s) }).promise.then((r) => { if (seq === readSeq && !host.closed && cur) renderRead(cur, r); }).catch(() => {});
    } else if (!s.contract) readEl.innerHTML = `<p class="bt-p">${L("Oyun seçilince botun rakipler hakkında ne düşündüğü burada görünür.", "Once the game is chosen, what the bot believes about the rivals shows here.")}</p>`;
  }
  function optionsTable(ev: ChoiceEval): string {
    const max = Math.max(...ev.options.map((o) => Math.abs(o.adv)), 1);
    return `<div class="bt-mv kg-ev">${ev.options.map((o, i) => `<div class="${i === 0 ? "top" : ""}"><span class="kg-en">${o.k === "koz" ? suitChip(o.trump) : ""}${esc(gameName(o.k))}</span><i><u style="width:${Math.round((Math.abs(o.adv) / max) * 100)}%;${o.adv < 0 ? "background:var(--red)" : ""}"></u></i><b>${signed(Math.round(o.exp))}</b><small>${L("ortalamaya göre", "vs. average")} ${signed(Math.round(o.adv))}</small></div>`).join("")}</div>` +
      `<p class="bt-meta">${L(`Her oyun aynı ${ev.sims} rastgele dağıtımda sonuna kadar oynandı`, `Each game played out on the same ${ev.sims} random deals`)}</p>`;
  }
  function movesTable(moves: MoveStat[]): string {
    const tot = moves.reduce((a, m) => a + m.n, 0) || 1;
    return `<div class="bt-mv">${moves.map((m, i) => `<div class="${i === 0 ? "top" : ""}">${chip(m.c)}<i><u style="width:${Math.round(m.take * 100)}%"></u></i><b>${Math.round(m.take * 100)}%</b><small>${signed(Math.round(m.val))} ${L("puan", "pts")} · ${Math.round((m.n / tot) * 100)}% ${L("ziyaret", "visits")}</small></div>`).join("")}</div>`;
  }
  const metaLine = (r: { samples?: number; iters?: number; ms?: number }) => r.samples ? `<p class="bt-meta">${L(`${r.samples} olası dağıtım × ağaç araması · ${r.iters} oyun · ${r.ms} ms`, `${r.samples} sampled deals × tree search · ${r.iters} playouts · ${r.ms} ms`)}</p>` : "";
  function paintForecast(s: Seen) {
    const th = s.th;
    if (!th) {
      foreBody.innerHTML = `<p class="bt-p">${L("Botlar oyun seçerken ve kart atarken ne beklediklerini burada söyler.", "When a bot chooses a game or plays a card, it says here what it expects.")}</p>`;
      return;
    }
    const who = esc(nameOf(th.s));
    if (th.kind === "choose") {
      const g = th.k ? gameName(th.k) + (th.k === "koz" && th.trump !== undefined ? " " + suitChip(th.trump) : "") : "";
      foreBody.innerHTML = `<div class="bt-th"><b>${who}</b> ${L("seçti", "chose")}: ${g}</div><p class="bt-q">“${L(`Bu elde ${signed(Math.round(th.exp))} bekliyorum`, `I expect ${signed(Math.round(th.exp))} this hand`)}”</p>` +
        (th.options ? optionsTable({ options: th.options, best: th.options[0], perTrump: th.perTrump ?? [0, 0, 0, 0], sims: th.samples ?? 0 }) : "") +
        `<p class="bt-p">${L("Seçebileceği her oyunu (kozda her rengi) görünmeyen 39 kart rastgele dağıtılmış onlarca elde sonuna kadar oynadı. Sonucu o oyunun ortalama bir elde getirdiğiyle karşılaştırıp en avantajlısını seçer: kötü oyunları iyi ellere saklamak için.", "It played every game it may choose (every suit for trumps) to the end on dozens of random deals of the 39 unseen cards, compared each result with what that game gives an average hand, and picked the biggest edge: it saves the bad games for hands that suit them.")}</p>`;
      return;
    }
    const mv = th.moves && th.moves.length > 1 ? `<p class="bt-p">${L("Düşündüğü kartlar: eli alma şansı ve beklenen puanı", "Cards it weighed: chance to take the trick, and its expected points")}</p>` + movesTable(th.moves) : "";
    foreBody.innerHTML = `<div class="bt-th"><b>${who}</b> ${L("oynadı", "played")} ${th.card !== undefined ? chip(th.card) : ""}</div><p class="bt-q">“${L(`Bu elden ${signed(Math.round(th.exp))} bekliyorum`, `I expect ${signed(Math.round(th.exp))} from this hand`)}”</p>${mv}${metaLine(th)}` +
      (s.watch ? "" : `<p class="bt-p">${L("Kartlarını göremezsin: bot da seninkileri görmüyor. Görünmeyen kartları olası her şekilde dağıtıp her dağıtımda eli sonuna kadar oynuyor.", "You can't see its cards, and it can't see yours: it deals the unseen cards every plausible way and plays each deal out.")}</p>`);
  }
  function renderRead(s: Seen, r: ReadT) {
    const seats = [1, 2, 3].map((k) => (s.me + k) % 4);
    const cells = (q: number) => [0, 1, 3, 2].map((t) => {
      const v = r.void[q][t];
      return `<div class="bt-rc${v ? " void" : ""}${t === s.trump ? " koz" : ""}">${suitChip(t)}<b>${v ? "—" : r.len[q][t].toFixed(1)}</b><small>${v ? L("yok", "void") : ""}</small></div>`;
    }).join("");
    const holds = r.hold.length ? `<p class="bt-p">${L("Ceza kartları kimde olabilir:", "Who may hold the penalty cards:")}</p><div class="kg-hold">${r.hold.map((x) => `<div>${chip(x.c)}${[0, 1, 2, 3].map((q) => `<span class="kg-hb" style="--c:${SEAT_COL[q]}" title="${esc(nameOf(q))}"><i style="width:${Math.round(x.p[q] * 100)}%"></i><b>${Math.round(x.p[q] * 100)}</b></span>`).join("")}</div>`).join("")}</div>` +
      `<p class="bt-meta">${[0, 1, 2, 3].map((q) => `<span style="color:${SEAT_COL[q]}">■</span> ${esc(nameOf(q))}`).join(" · ")}</p>` : "";
    readEl.innerHTML = seats.map((q) => `<div class="bt-rv" style="--c:${SEAT_COL[q]}"><div class="bt-rvh"><b>${esc(nameOf(q))}</b><span>${s.cnt[q]} ${L("kart", "cards")}</span></div><div class="bt-rcs">${cells(q)}</div></div>`).join("") + holds +
      `<p class="bt-p">${L(`Sayılar: o renkte beklenen kart sayısı (${r.samples} dağıtımdan). “Yok”: rengi izlemedi. Cezada o renk yokken zararsız kart atan oyuncunun hiç ceza kartı kalmamıştır; yerdeki büyük kartın altına zararsız kart atanın da o renkte daha küçük ceza kartı yoktur.`, `Numbers: expected cards in that suit (from ${r.samples} deals). “Void”: didn't follow. In a penalty game, a player who discarded a harmless card has no penalty card left, and one who followed with a harmless card under a higher one holds no smaller penalty card of that suit.`)}</p>`;
  }
  function paintTracker(s: Seen) {
    const by = new Map<Card, number>();
    for (const t of s.done) for (const p of t.plays) by.set(p.c, p.s);
    for (const p of s.trick) by.set(p.c, p.s);
    const mine = new Set(s.hand);
    const R = s.contract ? rulesOf(s.contract, s.trump) : null;
    const rows = [0, 1, 3, 2].map((t) => {
      const cells = [];
      for (let r = 12; r >= 0; r--) {
        const c = t * 13 + r;
        const who = by.get(c);
        const cls = (who !== undefined ? "gone" : mine.has(c) ? "mine" : "") + (R && R.val[c] < 0 ? " pen" : "");
        cells.push(`<i class="${cls}"${who !== undefined ? ` style="--c:${SEAT_COL[who]}" title="${esc(nameOf(who))}"` : ""}>${["2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K", "A"][r]}</i>`);
      }
      const left = 13 - [...by.keys()].filter((c) => suitOf(c) === t).length;
      return `<div class="bt-tr${t === s.trump ? " koz" : ""}">${suitChip(t)}<div>${cells.join("")}</div><b>${left}</b></div>`;
    }).join("");
    trackEl.innerHTML = `<div class="bt-track kg-track">${rows}</div><p class="bt-p">${L("Çerçeveli: senin kartın. Soluk: oynandı (alttaki renk kimin attığını gösterir). Kırmızı nokta: bu oyunun ceza kartı.", "Framed: yours. Faded: played (the line shows who played it). Red dot: a penalty card in this game.")}</p>`;
  }
  function paintScores(s: Seen) {
    const head = `<tr><th></th>${[0, 1, 2, 3].map((q) => `<th style="color:${SEAT_COL[q]}">${esc(nameOf(q))}</th>`).join("")}</tr>`;
    let run = [0, 0, 0, 0];
    const rows = s.hist.map((hh, i) => {
      run = run.map((v, q) => v + hh.delta[q]);
      return `<tr><td>${i + 1} ${hh.k === "koz" ? suitChip(hh.trump) : ""}<small>${esc(shortName(hh.k))}</small></td>${run.map((v, q) => `<td class="${q === hh.declarer ? "dec" : ""}">${v}<small class="${hh.delta[q] < 0 ? "n" : ""}">${hh.delta[q] > 0 ? "+" : ""}${hh.delta[q] || ""}</small></td>`).join("")}</tr>`;
    }).join("");
    const left = `<div class="kg-left4">${[0, 1, 2, 3].map((q) => `<div style="--c:${SEAT_COL[q]}"><b>${esc(nameOf(q))}</b><span>${L("ceza", "pen.")} ${"●".repeat(s.ceza[q])}${"○".repeat(CEZA_EACH - s.ceza[q])}</span><span>${L("koz", "tr.")} ${"●".repeat(s.koz[q])}${"○".repeat(KOZ_EACH - s.koz[q])}</span></div>`).join("")}</div>` +
      `<div class="kg-cz">${CEZALAR.map((k) => `<span class="${(s.used[k] ?? 0) >= CEZA_MAX ? "out" : ""}">${esc(gameName(k))} <b>${"●".repeat(s.used[k] ?? 0)}${"○".repeat(CEZA_MAX - (s.used[k] ?? 0))}</b></span>`).join("")}</div>`;
    scoreEl.innerHTML = `<table class="bt-st kg-st">${head}${rows || `<tr><td colspan="5" class="e">${L("Henüz el bitmedi", "No hand finished yet")}</td></tr>`}</table>${left}` +
      `<p class="bt-p">${L(`${HANDS} elden sonra en yüksek puan kazanır. Dolu daire: seçilmiş oyun. Her cezadan maçta iki kez oynanır; koz toplam sekiz kez.`, `After ${HANDS} hands the highest total wins. Filled dot: a game already chosen. Each penalty game is played twice a match; trumps eight times.`)}</p>`;
  }
  function paintRules() {
    rulesEl.replaceChildren(h("div", { class: "bt-rules", html: L(
      `<p><b>King</b> (Rıfkı), 4 kişi, herkes kendi için, 52 kart, herkese 13. Oyun sağa (saatin tersine) döner. Maç 20 el.</p>
<ul><li><b>Oyunu seçen:</b> ilk elde ♦2 kimdeyse o seçer; sonra seçme sırası sağa geçer. Seçen ilk kartı atar.</li>
<li><b>Haklar:</b> her oyuncu maç boyunca 3 ceza ve 2 koz seçer. Her ceza maçta en çok iki kez oynanır (toplam 12 ceza, 8 koz).</li>
<li><b>Cezalar:</b> El almaz (el başı −50), Kupa almaz (kupa başı −30), Erkek almaz (her K ve J −60), Kız almaz (her Q −100), Son iki (son iki elin her biri −180), Rıfkı (♥K −320).</li>
<li><b>Koz:</b> seçen kozu söyler (kozsuz yok); el başı +50. Koz kırılmadan kozla başlanmaz (elinde yalnız koz yoksa).</li>
<li><b>Renk izleme:</b> yerdeki rengi atmak zorunlu. Kozda o renk yoksa koz atmak zorunlu; yerdeki kozu geçmek gerekmez.</li>
<li><b>Ceza kartları saklanmaz:</b> yerdeki rengin en büyüğünün altında kalan bir ceza kartın varsa onu atmalısın; o renk yoksa ceza kartı atmalısın.</li>
<li><b>Kupa almaz ve Rıfkı:</b> kupa atılmadan kupayla başlanmaz (elinde yalnız kupa yoksa).</li>
<li>Ceza kartları bitince el kapanır. 20 elin cezaları ile kozları toplamı sıfırdır; maç sonunda en yüksek puan kazanır.</li></ul>
<p class="bt-var">Masadan masaya değişen kurallarda en yaygını seçtik. Bazı masalarda kozda yükseltmek zorunludur, bozuk dağıtım (kozda onun üstünde kartı olmayan) ilan edilebilir ya da kozsuz da oynanır.</p>`,
      `<p><b>King</b> (Turkish King, Rıfkı): 4 players, each for themselves, 52 cards, 13 each. Play goes to the right (counter-clockwise). A match is 20 hands.</p>
<ul><li><b>Choosing:</b> the holder of ♦2 chooses the first hand's game, then the choice passes to the right. The chooser leads.</li>
<li><b>Choices:</b> over the match every player chooses 3 penalty games and 2 trump games. Each penalty game is played at most twice (12 penalty hands, 8 trump hands).</li>
<li><b>Penalty games:</b> No tricks (−50 a trick), No hearts (−30 a heart), No kings or jacks (−60 each), No queens (−100 each), Last two (−180 for each of the last two tricks), King of hearts (−320).</li>
<li><b>Trumps:</b> the chooser names trump (no notrump); +50 a trick. Trump can't be led until a trump has been played, unless you hold only trumps.</li>
<li><b>Follow suit.</b> In trumps, out of the led suit you must trump; you needn't beat a trump already played.</li>
<li><b>No hiding penalty cards:</b> holding a penalty card of the led suit lower than the highest card in the trick, you must play it; out of the suit, you must discard a penalty card.</li>
<li><b>No hearts and King of hearts:</b> hearts can't be led until a heart has been played, unless you hold only hearts.</li>
<li>A hand ends once its last penalty card is taken. The penalties and gains of the 20 hands add up to zero; the highest total wins.</li></ul>
<p class="bt-var">House rules vary; these are the most common. Some tables force overtrumping, allow a misdeal in trumps (no card above ten), or add notrump.</p>`) }));
  }

  // ----- sizes
  let rowsN = 1;
  function size() {
    const w = playEl.clientWidth || col.clientWidth || 360;
    const land = col.classList.contains("k-land");
    const fitH = (parseFloat(col.style.getPropertyValue("--fit")) || window.innerHeight) - Math.max(0, playEl.getBoundingClientRect().top - col.getBoundingClientRect().top);
    const n = 13, fan = 34;
    let cw = Math.min(land ? 84 : 92, Math.floor((w - (land ? 64 : 44) - fan) / (1 + (n - 1) * 0.5)));
    let rows = 1;
    if (!land && cw < 62) { rows = 2; cw = Math.min(78, Math.floor((w - 12) / (1 + 6 * 0.74))); }
    if (land) cw = Math.min(cw, Math.floor((fitH * 0.33) / (1.4 * 0.74)));
    if (!land && rows === 1) cw = Math.min(cw, Math.max(52, Math.floor((fitH * 0.24) / 1.4)));
    cw = Math.max(40, cw);
    const ch = Math.round(cw * 1.4);
    const per = rows === 2 ? 7 : n;
    const step = Math.min(cw * (rows === 2 ? 0.96 : 0.86), (w - (land ? 64 : 44) - cw - (rows === 1 ? fan : 0)) / (per - 1));
    const handH = land ? Math.round(ch * 0.74) + 10 : rows === 2 ? Math.round(ch * 1.6) + 16 : ch + 26;
    const tableH = land ? Math.max(180, fitH - handH - 12) : Math.max(300, Math.min(fitH - handH - 14, w * 1.08, 560));
    const tc = Math.round(Math.max(40, Math.min(84, Math.min(w * 0.9, tableH) * (land ? 0.19 : 0.18))));
    col.style.setProperty("--cw", cw + "px");
    col.style.setProperty("--ov", (step - cw).toFixed(1) + "px");
    col.style.setProperty("--tc", tc + "px");
    col.style.setProperty("--th", tableH + "px");
    if (rows !== rowsN) { rowsN = rows; handKey = ""; if (cur) paintHand(); }
  }
  host.on("resize", () => requestAnimationFrame(size));
  const ro = typeof ResizeObserver === "function" ? new ResizeObserver(() => size()) : null;
  ro?.observe(col);
  host.onExit(() => ro?.disconnect());
  size();
  setTimeout(size, 150);

  if (!party.active) solo();
}
