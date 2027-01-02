// Hearts: the Batak table (same felt family, same deck) seen from your seat, play going clockwise. Before
// each hand you pick three cards to pass; the received ones are marked in your hand. Points taken lie by
// each seat; the console shows what the bots passed and why, and who they believe holds the queen.
import { h, segmented, esc } from "../../core/dom";
import { L } from "../../core/i18n";
import { partyPanel, type SeatInfo } from "../../core/party";
import type { Host } from "../../core/shell";
import { sfx } from "../../core/sfx";
import { heartsS } from "./sound";
import { bump, load, save } from "../../core/store";
import { think } from "../../core/ai";
import { fit, howTo, side, ICON } from "../chess/kit";
import { evalPass, quickPass, type Knowledge, type Level, type PassEval, type PlayResult, type ReadT } from "./ai";
import {
  Q_S, RULES, act, book, deal, leaders, legal, matchOver, newMatch, passTo, pointsOf, sortHand, suitOf,
  type Act, type Card, type Dir, type HandRecord, type Match, type Phase, type Play, type Round, type Trick,
} from "./engine";
import { legalT, whyT, winnerT, type MoveStat, type WhyT } from "../king/trick";
import { cardEl, cardName, chip, suitChip, suitName, suitSvg } from "../batak/cards";
import { Clock, Tips, choiceRow, fly, holdUntil, immersive, rectOf, sheet, stats } from "../okey/tablekit";
import "../batak/batak.css";
import "../king/king.css";
import "./hearts.css";

type Mode = "play" | "watch";
const SPEED = /[?&]hizli\b/.test(location.search) ? 0.05 : 1;
const SEAT_COL = ["var(--cyan)", "var(--mag)", "var(--lime)", "var(--orange)"];
const DIR_NAME = (d: Dir) => [L("sola", "to the left"), L("sağa", "to the right"), L("karşıya", "across"), L("pas yok", "no pass")][d];
const DIR_ARROW = ["←", "→", "↑", "•"];

interface Thought {
  s: number; kind: "pass" | "play"; exp: number;
  pass?: Card[]; cands?: PassEval["cands"]; card?: Card; moves?: MoveStat[]; samples?: number; iters?: number; ms?: number;
}
interface Seen {
  to: number; me: number; d: number; no: number; dir: Dir; hand: Card[]; cnt: number[]; phase: Phase; turn: number; hb: boolean;
  trick: Play[]; done: Trick[]; pts: number[]; pens: Card[][]; sc: number[]; hist: HandRecord[]; target: number; over: boolean;
  passed: boolean[]; myPass: Card[] | null; got: Card[]; bots: boolean[]; dealt: Card[][] | null; th: Thought | null; watch: boolean;
}

const ic = (d: string) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
const IC = {
  coach: ICON.bulb,
  last: ic(`<rect x="4" y="6" width="9" height="13" rx="1.5" transform="rotate(-10 8.5 12.5)"/><rect x="11" y="5" width="9" height="13" rx="1.5"/><path d="M15.5 9v3l2 1.5"/>`),
  gear: ic(`<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2 12h3M19 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1"/>`),
};
const REC = stats("hearts.stats", { played: 0, won: 0, hands: 0, zero: 0, moons: 0, queens: 0, best: 0, streak: 0, bestStreak: 0 });
const SAVE = "hearts.save";
interface Saved { match: Match; rd: Round }

export function mount(host: Host): void {
  let mode: Mode = load<Mode>("hearts.mode", "play");
  let level: Level = load<Level>("hearts.level", "normal");
  let target = load<number>("hearts.target", 100);
  let coachOn = load<boolean>("hearts.coach", false);
  let timerSecs = load<number>("hearts.timer", 0);
  let lastT = 0, dealAnim = false;
  immersive(host, "bt-on");
  let match: Match = newMatch(target);
  let rd: Round = deal(0, Math.random);
  let human = [true, false, false, false];
  let online = false, isHost = true, mySeat = 0;
  let cur: Seen | null = null;
  let epoch = 0, botT = 0, nextT = 0, dealNo = 0;
  let thought: Thought | null = null;
  let sel: Card = -1, note = "", noteT = 0;
  const pick = new Set<Card>();
  let passCoach: PassEval | null = null;
  let sweep: { idx: number; t: number } | null = null;
  let endShown = -1;

  // ----- DOM
  const seatEls = [0, 1, 2, 3].map(() => h("div", { class: "bt-seat" }));
  const slots = [0, 1, 2, 3].map((r) => h("div", { class: "bt-slot r" + r }));
  const trickEl = h("div", { class: "bt-trick" }, ...slots);
  const kozEl = h("div", { class: "bt-koz hr-badge" });
  const infoEl = h("div", { class: "bt-info" });
  const msgEl = h("div", { class: "bt-msg", role: "status" });
  const dlgEl = h("div", { class: "bt-dlg hr-dlg", hidden: true });
  const table = h("div", { class: "bt-table hr-table" }, kozEl, seatEls[2], infoEl, seatEls[3], trickEl, seatEls[1], seatEls[0], msgEl, h("div", { class: "bt-br" }), dlgEl);
  ["tl", "top", "tr", "left", "mid", "right", "bl", "bot", "br"].forEach((a, i) => (table.children[i] as HTMLElement).style.gridArea = a);
  const lastEl = h("div", { class: "bt-last", hidden: true, onclick: () => { lastEl.hidden = true; } });
  trickEl.append(lastEl);
  const handEl = h("div", { class: "bt-hand", role: "group", "aria-label": L("Elindeki kartlar", "Your cards") });
  const clkEl = h("div", { class: "tb-clk", hidden: true }, h("i", {}));
  const handWrap = h("div", { class: "bt-handw" }, clkEl, handEl);
  const endEl = h("div", { class: "bt-end", hidden: true });
  const peek = h("button", { class: "bt-peek", hidden: true, onclick: () => { peek.hidden = true; endEl.hidden = false; } }, L("Sonuç", "Result"));
  const playEl = h("div", { class: "bt-play" }, table, handWrap, endEl, peek);
  const tips = new Tips(table, "hearts");
  const clock = new Clock((f, secs) => {
    clkEl.hidden = f < 0;
    clkEl.style.setProperty("--f", String(Math.max(0, f)));
    clkEl.classList.toggle("low", f >= 0 && secs <= 5);
  });
  host.onExit(() => { clock.stop(); clearTimeout(lastT); });
  const col = h("div", { class: "bt-col hr-col" }, playEl);
  host.stage.append(col);
  howTo(col, "hearts", () => L("Kupa almak 1, maça kızı 13 ceza puanı. Her elden önce üç kart geçirirsin. Biri 100'e ulaşınca en az puanlı kazanır; bütün cezaları tek başına alırsan (ay'ı vurmak) puanlar rakiplere yazılır.",
    "Each heart you take costs 1 point, the queen of spades 13. Pass three cards before each hand. When someone reaches 100 the lowest score wins; take every point card yourself (shoot the moon) and the rivals get them instead."), playEl);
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
  function setMode(m: Mode) { mode = m; save("hearts.mode", m); modeSeg.querySelectorAll("button").forEach((b) => b.classList.toggle("on", b.dataset.v === m)); if (!online) solo(); }
  function setLevel(v: Level) { level = v; save("hearts.level", v); levelSeg.querySelectorAll("button").forEach((b) => b.classList.toggle("on", b.dataset.v === v)); }
  function setTarget(v: number) {
    target = v; save("hearts.target", v);
    if (!online || isHost) { match.target = Math.max(v, ...match.scores.map((x) => x + 1)); publish(); }
  }

  const settings = sheet(playEl, () => L("Masa ayarları", "Table settings"), () => paintSettings());
  function paintSettings() {
    const lock = online && !isHost;
    settings.body.replaceChildren(
      lock ? h("p", { class: "tb-rn" }, L("Çevrim içi odada maç ayarlarını oda sahibi seçer.", "In an online room the host picks the match settings.")) : "",
      !online ? choiceRow<Mode>(L("Masa", "Table"), [["play", L("Sen + 3 bot", "You + 3 bots")], ["watch", L("4 botu izle", "Watch 4 bots")]], mode, (m) => { setMode(m); settings.close(); }) : "",
      !lock ? choiceRow<Level>(L("Bot seviyesi", "Bot level"), [["easy", L("Kolay", "Easy")], ["normal", L("Normal", "Normal")], ["hard", L("Zor", "Hard")]], level, (v) => setLevel(v),
        L("Zor botlar görünmeyen kartları daha çok dağıtımla dener ve daha derin düşünür.", "Hard bots try more deals of the unseen cards and think deeper.")) : "",
      !lock ? choiceRow<number>(L("Maç sonu", "Game ends at"), [[50, "50"], [100, "100"]], target, (v) => setTarget(v),
        L("Biri bu puana ulaşınca maç biter; en az puanlı kazanır.", "The match ends when someone reaches this score; the lowest wins.")) : "",
      choiceRow<number>(L("Hamle süresi", "Turn timer"), [[0, L("Kapalı", "Off")], [40, L("40 sn", "40 s")], [20, L("20 sn", "20 s")]], timerSecs, (v) => { timerSecs = v; save("hearts.timer", v); clock.stop(); syncClock(); },
        L("Süre dolarsa en riskli üç kartın geçirilir ya da oynanabilecek en küçük kart atılır. Uygulama arka plandayken süre durur.", "When time runs out your three riskiest cards are passed, or your smallest playable card is played. The timer stops while the app is in the background.")),
      choiceRow<string>(L("Koç", "Coach"), [["0", L("Kapalı", "Off")], ["1", L("Açık", "On")]], coachOn ? "1" : "0", (v) => setCoach(v === "1"),
        L("Açıkken geçirmek için en iyi üç kartı ve oynanabilir her kartın eli alma şansını gösterir.", "When on, suggests the best three cards to pass and shows each playable card's chance to take the trick.")),
      h("div", { class: "tb-row" }, h("span", { class: "tb-rl" }, L("Rekorların", "Your records")), recordsEl()),
      h("div", { class: "tb-acts" },
        !lock ? h("button", { class: "btn pri", type: "button", onclick: () => { settings.close(); newMatchNow(); } }, L("Yeni maç", "New match")) : "",
        h("button", { class: "btn", type: "button", onclick: () => { tips.reset(); save("howto.hearts", false); settings.close(); paint(); } }, L("İpuçlarını yeniden göster", "Show tips again")),
        h("button", { class: "btn", type: "button", onclick: () => { settings.close(); if (col.classList.contains("k-land")) document.documentElement.classList.add("tb-con"); col.closest(".game")?.querySelector(".sec.vs")?.scrollIntoView({ behavior: "smooth", block: "start" }); } }, L("Arkadaşlarınla oyna", "Play with friends"))));
  }
  function recordsEl(): HTMLElement {
    const r = REC.get();
    const pct = (a: number, b: number) => (b ? Math.round((a / b) * 100) : 0);
    const cell = (v: string | number, t: string, hi = false) => h("div", { class: "tb-rec" + (hi ? " hi" : "") }, h("b", {}, String(v)), h("small", {}, t));
    return h("div", { class: "tb-recs" },
      cell(`${r.won}/${r.played}`, L("maç kazandın", "matches won"), true), cell(`%${pct(r.won, r.played)}`, L("kazanma oranı", "win rate")),
      cell(r.zero, L("sıfır puanla geçtiğin el", "hands with no points")), cell(r.moons, L("kez ay'ı vurdun", "moons shot")),
      cell(r.queens, L("kez maça kızını aldın", "times you took the queen")), cell(r.best || "–", L("kazandığın en düşük puan", "lowest winning total")),
      cell(r.bestStreak, L("en uzun seri", "best streak")));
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
  const party = partyPanel(host, "hearts", hooks, {
    intro: () => L("Dört kişiye kadar: bir oda kur, kodu gönder. Boş koltuklara botlar oturur, bağlantısı kopanın yerine de bot oynar. Masayı oda sahibinin tarayıcısı yönetir; her oyuncunun ekranında yalnız kendi kartları görünür, ama mesajlar herkese açık bir aktarıcıdan herkese gittiği için meraklı biri trafiği okuyup başkalarının kartlarını görebilir.",
      "Up to four players: open a room and send the code. Bots take the empty seats and stand in for anyone who drops out. The host's browser runs the table; each screen shows only its own cards, but the messages pass through a public relay to every seat, so a determined player could read the traffic and see other hands."),
  });
  const resend = window.setInterval(() => { if (online && isHost && party.active) publish(true); }, 3000);
  host.onExit(() => { clearInterval(resend); clearTimeout(botT); clearTimeout(nextT); clearTimeout(noteT); });

  function readAct(d: unknown): Act | null {
    const o = d as { a?: string; cs?: unknown; c?: number } | null;
    if (!o || typeof o.a !== "string") return null;
    if (o.a === "pass" && Array.isArray(o.cs) && o.cs.length === 3 && o.cs.every((c) => typeof c === "number")) return { a: "pass", cs: (o.cs as number[]).map((c) => Math.floor(c)) };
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
    if (sv && sv.match && sv.rd && !matchOver(sv.match) && Array.isArray(sv.rd.hands)) {
      match = sv.match; rd = sv.rd;
      epoch++; clearTimeout(botT); clearTimeout(nextT);
      thought = null; dealNo++; passCoach = null; pick.clear();
      endEl.hidden = true; peek.hidden = true;
      publish(); schedule();
      return;
    }
    startMatch();
  }
  function startMatch() {
    match = newMatch(target);
    startRound();
  }
  function startRound() {
    epoch++;
    clearTimeout(botT); clearTimeout(nextT);
    rd = deal(match.history.length, Math.random);
    thought = null; passCoach = null; pick.clear();
    dealNo++;
    endEl.hidden = true; peek.hidden = true;
    publish();
    schedule();
  }
  function persist() {
    if (online || mode !== "play") return;
    save(SAVE, matchOver(match) ? null : { match, rd } satisfies Saved);
  }
  function knowledge(r: Round, s: number): Knowledge {
    const mine = r.pass[s];
    return { me: s, hand: r.hands[s].slice(), hb: r.hb, trick: r.trick.slice(), done: r.done.slice(), cnt: r.hands.map((x) => x.length), passed: r.phase === "play" && mine ? mine.slice() : [], to: r.phase === "play" && mine ? passTo(s, r.dir) : -1 };
  }
  function seen(s: number, forOther: boolean): Seen {
    const over = rd.phase === "over";
    let th = thought;
    if (th && (forOther || !watching())) th = { ...th, moves: undefined, cands: undefined, pass: undefined };
    const exchanged = rd.phase !== "pass";
    return {
      to: s, me: s, d: dealNo, no: rd.no, dir: rd.dir, hand: sortHand(rd.hands[s]), cnt: rd.hands.map((x) => x.length), phase: rd.phase, turn: rd.turn, hb: rd.hb,
      trick: rd.trick.slice(), done: rd.done.slice(), pts: rd.pts, pens: rd.pens, sc: match.scores, hist: match.history, target: match.target,
      over: over && matchOver(match), passed: rd.pass.map((p) => !!p), myPass: rd.pass[s], got: exchanged ? rd.got[s] : [], bots: human.map((x) => !x),
      dealt: over ? rd.dealt : null, th, watch: watching(),
    };
  }
  function publish(quiet = false) {
    if (online && isHost) for (let s = 1; s < 4; s++) if (human[s]) party.sendState(seen(s, true));
    if (!quiet) { persist(); receive(seen(viewSeat(), false)); }
  }
  function hostAct(s: number, x: Act): string {
    const err = act(rd, s, x);
    if (err) return err;
    if (rd.phase === "over") {
      book(match, rd);
      if (!online && mode === "play" && matchOver(match)) bump("hearts", leaders(match).includes(0) ? "w" : "l");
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
      const over = matchOver(match);
      clearTimeout(nextT);
      if (watching()) nextT = window.setTimeout(() => { if (ep === epoch && !host.closed) over ? startMatch() : startRound(); }, (over ? 8000 : 5000) * Math.max(SPEED, 0.4));
      return;
    }
    const ep = epoch;
    if (rd.phase === "pass") {
      const s = [0, 1, 2, 3].find((q) => !human[q] && !rd.pass[q]);
      if (s === undefined) return;
      const stillHere = () => ep === epoch && !host.closed && isHost && rd.phase === "pass" && !rd.pass[s] && !human[s];
      const t0 = Date.now();
      const go = (ev: PassEval) => {
        if (!stillHere()) return;
        botT = window.setTimeout(() => {
          if (!stillHere()) return;
          thought = { s, kind: "pass", exp: ev.cands[0]?.exp ?? 0, pass: ev.best, cands: ev.cands, samples: ev.sims };
          if (hostAct(s, { a: "pass", cs: ev.best })) hostAct(s, { a: "pass", cs: quickPass(rd.hands[s]) });
        }, Math.max(0, 500 * SPEED - (Date.now() - t0)));
      };
      think<PassEval>("hearts.pass", { hand: rd.hands[s], me: s, dir: rd.dir, level }).promise.then(go).catch(() => go(evalPass(rd.hands[s], s, rd.dir, level)));
      return;
    }
    const s = rd.turn;
    if (human[s]) return;
    const at = rd.done.length * 4 + rd.trick.length;
    const stillHere = () => ep === epoch && !host.closed && isHost && rd.phase === "play" && rd.turn === s && !human[s] && at === rd.done.length * 4 + rd.trick.length;
    const justTook = !rd.trick.length && rd.done.length > 0;
    const delay = (justTook ? 1500 : rd.done.length === 0 && !rd.trick.length ? 1400 : 700) * (watching() ? 0.8 : 1);
    const t0 = Date.now();
    think<PlayResult>("hearts.play", { k: knowledge(rd, s), level }).promise.then((res) => {
      if (!stillHere()) return;
      botT = window.setTimeout(() => {
        if (!stillHere()) return;
        thought = { s, kind: "play", exp: res.exp, card: res.best, moves: res.moves, samples: res.samples, iters: res.iters, ms: res.ms };
        if (hostAct(s, { a: "play", c: res.best })) hostAct(s, { a: "play", c: legal(rd, s)[0] });
      }, Math.max(0, delay * SPEED - (Date.now() - t0)));
    }).catch(() => {});
  }

  // ----- every screen
  function send(x: Act) {
    if (!cur || watching()) return;
    tips.done(x.a);
    if (!online || isHost) {
      const err = hostAct(viewSeat(), x);
      if (err) flash(err);
    } else party.sendInput(x);
  }
  function flash(err: WhyT | string) {
    const led = cur && cur.trick.length ? suitName(suitOf(cur.trick[0].c)) : "";
    const msg: Record<string, string> = {
      follow: L(`Yerdeki rengi izlemelisin: ${led}.`, `You must follow suit: ${led}.`),
      hearts: L("Kupa henüz kırılmadı: başka renkten başla.", "Hearts aren't broken yet: lead another suit."),
      twoc: L("İlk eli sinek ikiliyle açmalısın.", "You must lead the two of clubs."),
      clean: L("İlk elde kupa ya da maça kızı atılmaz.", "No hearts or queen of spades on the first trick."),
      turn: L("Sıra sende değil.", "It isn't your turn."),
      three: L("Tam üç kart seç.", "Pick exactly three cards."),
    };
    note = msg[err] ?? "";
    if (note) { sfx.tick(); paintMsg(); clearTimeout(noteT); noteT = window.setTimeout(() => { note = ""; paintMsg(); }, 2600); }
  }
  function receive(s: Seen) {
    const prev = cur;
    cur = s;
    let snap: Snap | null = null;
    if (!prev || prev.d !== s.d) { sel = -1; pick.clear(); sweep = null; endShown = -1; endEl.hidden = true; peek.hidden = true; readKey = ""; lastEl.hidden = true; if (s.hand.length && s.phase !== "over") { dealAnim = true; heartsS.deal(); } }
    else {
      if (s.myPass && !prev.myPass) heartsS.pass(rel(passTo(s.me, s.dir)));
      if (s.phase === "play" && prev.phase === "pass") { heartsS.fan(0.5); pick.clear(); if (s.got.length) dealAnim = true; }
      const plays = (x: Seen) => x.done.length * 4 + x.trick.length;
      if (plays(s) > plays(prev)) {
        const every = (x: Seen) => [...x.done.flatMap((t) => t.plays), ...x.trick];
        for (const p of every(s).slice(every(prev).length).slice(-1)) heartsS.play(rel(p.s));
        if (plays(s) - plays(prev) <= 2) snap = snapshot();
      }
      if (s.done.length > prev.done.length) {
        const t = s.done[s.done.length - 1];
        sweep = { idx: s.done.length - 1, t: Date.now() };
        heartsS.sweep(rel(t.win), t.plays.some((p) => pointsOf(p.c) > 0), 1.0);
        setTimeout(() => { if (cur && cur.d === s.d) paintTrick(); }, 950);
        setTimeout(() => { if (cur && cur.d === s.d) { paintTrick(); paintSeats(); } }, 1400);
      }
      if (s.hb && !prev.hb) { kozEl.classList.remove("pop"); void kozEl.offsetWidth; kozEl.classList.add("pop"); }
    }
    if (sel >= 0 && !s.hand.includes(sel)) sel = -1;
    for (const c of [...pick]) if (!s.hand.includes(c)) pick.delete(c);
    paint();
    if (snap && prev) animate(prev, s, snap);
    if (s.phase === "over" && endShown !== s.d) {
      endShown = s.d;
      const d = s.hist[s.hist.length - 1]?.delta[s.me] ?? 0;
      if (!s.watch) { d === 0 ? sfx.win() : d >= 13 ? sfx.lose() : sfx.draw(); record(s); }
      heartsS.shuffle(2.2);
      setTimeout(() => { if (cur?.d === s.d && cur.phase === "over") showEnd(); }, 1500);
    }
    syncClock();
    guide(s);
  }
  function record(s: Seen) {
    const last = s.hist[s.hist.length - 1];
    if (!last) return;
    const r0 = REC.get();
    REC.add({ hands: 1, zero: last.delta[s.me] === 0 ? 1 : 0, moons: last.moon === s.me ? 1 : 0, queens: s.pens[s.me].includes(Q_S) ? 1 : 0 });
    if (s.over) {
      const won = leaders({ target: s.target, scores: s.sc, history: s.hist }).includes(s.me);
      const streak = won ? r0.streak + 1 : 0;
      REC.add({ played: 1, won: won ? 1 : 0 });
      REC.set({ streak, bestStreak: Math.max(r0.bestStreak, streak), best: won ? (r0.best ? Math.min(r0.best, s.sc[s.me]) : s.sc[s.me]) : r0.best });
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
    const mine = s && !s.watch && (s.phase === "pass" ? !s.myPass : s.phase === "play" && s.turn === s.me);
    if (!s || !timerSecs || !mine) { clock.stop(); return; }
    const key = `${s.d}:${s.phase}:${s.done.length}:${s.trick.length}`;
    clock.run(key, timerSecs, () => {
      const c = cur;
      if (!c || c.watch) return;
      if (c.phase === "pass" && !c.myPass) send({ a: "pass", cs: quickPass(c.hand) });
      else if (c.phase === "play" && c.turn === c.me) {
        const leg = myLegal(c);
        const low = leg.slice().sort((a, b) => (a % 13) - (b % 13))[0];
        sel = -1;
        if (low !== undefined) send({ a: "play", c: low });
      }
    });
  }
  const tst = (s: Seen) => ({ trick: s.trick, hb: s.hb, tb: false, first: s.done.length === 0 });
  const myLegal = (s: Seen): Card[] => (s.phase === "play" ? legalT(s.hand, tst(s), RULES) : []);
  const myWhy = (s: Seen, c: Card): WhyT => whyT(s.hand, tst(s), RULES, c);

  // ----- first-time tips
  function guide(s: Seen) {
    if (s.watch || s.phase === "over" || !s.hand.length || (col.querySelector(".k-how") && !col.classList.contains("k-land"))) { tips.hide(); return; }
    if (s.phase === "pass") {
      if (!s.myPass) tips.show("pass", L("Geçireceğin üç karta dokun: maça kızı, onu yakalayan büyük maçalar ve büyük kupalar iyi adaylardır; kısa bir rengi bitirmek de işe yarar.", "Tap the three cards to pass: the queen of spades, the high spades that catch her and high hearts are good picks; emptying a short suit helps too."));
      else tips.hide();
      return;
    }
    if (s.turn !== s.me) {
      if (!tips.seen("track")) tips.show("track", L("Oyuncuların altında bu elde aldıkları ceza puanı durur. Sana geçirilen kartlar elinde işaretli.", "Under each player: the points taken this hand. The cards passed to you are marked in your hand."));
      else tips.hide();
      return;
    }
    tips.show("play", L("Oynanabilir kartlar parlak. Karta dokun, sonra tekrar dokun ya da yukarı sürükle.", "Playable cards are lit. Tap a card, then tap it again or drag it up."));
  }

  // ----- names: play goes clockwise, so the next seat sits on your left
  const rel = (seat: number) => ((cur?.me ?? 0) - seat + 4) % 4;
  function nameOf(seat: number): string {
    const me = cur?.me ?? viewSeat();
    if (seat === me && !(cur?.watch ?? watching())) return L("Sen", "You");
    const bots = cur?.bots ?? human.map((x) => !x);
    if (online) return bots[seat] ? `Bot ${seat + 1}` : seat === 0 ? L("Oda sahibi", "Host") : L(`Oyuncu ${seat + 1}`, `Player ${seat + 1}`);
    return `Bot ${seat + 1}`;
  }
  const canPlay = () => !!cur && !cur.watch && cur.phase === "play" && cur.turn === cur.me;
  const canPick = () => !!cur && !cur.watch && cur.phase === "pass" && !cur.myPass;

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
    table.className = "bt-table hr-table" + (cur.phase !== "play" ? "" : " t" + rel(cur.turn));
    table.style.setProperty("--turn", SEAT_COL[Math.max(0, cur.turn)]);
    paintConsole();
  }
  function paintSeats() {
    const s = cur!;
    const sweeping = sweep && Date.now() - sweep.t < 1300 ? s.done[sweep.idx] : null;
    for (let seat = 0; seat < 4; seat++) {
      const r = rel(seat);
      const el = seatEls[r];
      const on = s.phase === "play" ? s.turn === seat : s.phase === "pass" && !s.passed[seat];
      el.className = "bt-seat p" + r + (on ? " on" : "") + (r === 0 ? " me-seat" : "");
      el.style.setProperty("--c", SEAT_COL[seat]);
      const thinking = on && s.bots[seat];
      let line: Node | string = "";
      if (s.phase === "pass") line = h("span", { class: "bt-bub" + (s.passed[seat] ? " bid" : " pass") }, s.passed[seat] ? L("geçirdi", "passed") : L("seçiyor", "picking"));
      else {
        let pens = s.pens[seat];
        if (sweeping && sweeping.win === seat) pens = pens.filter((c) => !sweeping.plays.some((p) => p.c === c));
        const pts = pens.reduce((a, c) => a + pointsOf(c), 0);
        const hearts = pens.filter((c) => c !== Q_S);
        const chips = (pens.includes(Q_S) ? chip(Q_S) : "") + (hearts.length ? `${chip(hearts[hearts.length - 1])}${hearts.length > 1 ? `<i>×${hearts.length}</i>` : ""}` : "");
        line = h("span", { class: "bt-tk kg-tk" + (pts ? " neg" : ""), html: `<b>${pts}</b>${chips ? `<span class="kg-pc">${chips}</span>` : ""}` });
      }
      const backs = r === 0 ? "" : h("div", { class: "bt-backs" }, ...Array.from({ length: Math.min(13, s.cnt[seat]) }, () => h("i", {})));
      el.replaceChildren(
        h("i", { class: "bt-av" }, String(seat + 1)),
        h("div", { class: "bt-who" }, h("b", {}, nameOf(seat)), h("small", {}, `${s.sc[seat]} ${L("puan", "pts")}`)),
        line, backs,
        thinking && s.phase === "play" ? h("span", { class: "bt-dots" }, h("i", {}), h("i", {}), h("i", {})) : "");
    }
  }
  function paintCenter() {
    const s = cur!;
    if (s.phase === "pass") {
      kozEl.className = "bt-koz hr-badge set";
      kozEl.replaceChildren(h("small", {}, L("PAS", "PASS")), h("span", { class: "hr-dir" }, DIR_ARROW[s.dir]), h("em", {}, DIR_NAME(s.dir)));
      kozEl.title = L(`Üç kart ${DIR_NAME(s.dir)}`, `Three cards ${DIR_NAME(s.dir)}`);
    } else {
      kozEl.className = "bt-koz hr-badge set red" + (s.hb ? " broken" : "");
      kozEl.replaceChildren(h("small", {}, L("KUPA", "HEARTS")), h("span", { class: "bt-kozs", html: suitSvg(1) }), h("em", {}, s.hb ? L("kırıldı", "broken") : L("kırılmadı", "unbroken")));
      kozEl.title = s.hb ? L("Kupa kırıldı: kupayla başlanabilir", "Hearts are broken: they may be led") : L("Kupa kırılmadı: kupayla başlanamaz", "Hearts unbroken: they can't be led");
    }
    infoEl.replaceChildren(h("small", {}, L("EL", "HAND")), h("b", {}, String(s.hist.length + (s.phase === "over" ? 0 : 1))), h("small", { class: "hr-tg" }, `→ ${s.target}`));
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
    if (s.trick.length) win = s.trick[winnerT(s.trick, -1)].s;
    trickEl.className = "bt-trick" + cls;
    const key = plays.map((p) => p.s + ":" + p.c).join(",") + cls + win;
    if (trickEl.dataset.k === key) return;
    trickEl.dataset.k = key;
    for (let r = 0; r < 4; r++) slots[r].replaceChildren();
    plays.forEach((p, i) => {
      const el = cardEl(p.c, "tc" + (p.s === win ? " lead" : "") + (i === plays.length - 1 && cls === "" ? " fresh" : "") + (p.c === Q_S ? " kg-pen" : ""));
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
    else if (s.phase === "pass") {
      if (s.watch) m = L("Botlar geçirecekleri kartları seçiyor", "The bots pick their cards to pass");
      else if (s.myPass) m = L("Diğerleri kartlarını seçiyor…", "The others are picking…");
      else { tone = " mine"; m = L(`${pick.size}/3 kart seçtin`, `${pick.size}/3 cards picked`); }
    } else if (s.watch) m = `${nameOf(s.turn)} ${L("oynuyor", "plays")}`;
    else if (s.turn === s.me) {
      tone = " mine";
      m = sel >= 0 ? L("Oynamak için tekrar dokun", "Tap again to play") : !s.done.length && !s.trick.length ? L("Sinek ikiliyle aç", "Lead the two of clubs") : !s.trick.length ? L("Sıra sende: ilk kartı at", "Your lead") : L("Sıra sende: bir kart oyna", "Your turn: play a card");
    } else m = `${nameOf(s.turn)} ${L("oynuyor", "is playing")}`;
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
    const picking = canPick();
    const gotShow = s.phase === "play" && s.done.length === 0 ? new Set(s.got) : new Set<Card>();
    const passedMine = s.phase === "pass" && s.myPass ? new Set(s.myPass) : new Set<Card>();
    const coachPick = picking && coachOn && passCoach ? new Set(passCoach.best) : new Set<Card>();
    const key = [s.d, s.phase, s.hand.join(","), sel, [...pick].join(","), [...gotShow].join(","), [...passedMine].join(","), [...coachPick].join(","), leg ? [...leg].join(",") : "-", rowsN, s.watch, coachOn && coachMoves ? coachMoves.map((m) => m.c + ":" + m.take.toFixed(2)).join(",") : ""].join("|");
    if (key === handKey) return;
    handKey = key;
    const cards = s.hand;
    const n = cards.length;
    const rows: Card[][] = rowsN === 2 && n > 7 ? [cards.slice(0, Math.ceil(n / 2)), cards.slice(Math.ceil(n / 2))] : [cards];
    handEl.className = "bt-hand rows" + rows.length + (s.watch ? " watch" : "") + (leg || picking ? " live" : "") + (dealAnim ? " dealing" : "");
    if (dealAnim) { dealAnim = false; setTimeout(() => handEl.classList.remove("dealing"), 1400); }
    let order = 0;
    handEl.replaceChildren(...rows.map((row) => h("div", { class: "bt-row" }, ...row.map((c, i) => {
      const mid = (row.length - 1) / 2;
      const ok = !leg || leg.has(c);
      const el = cardEl(c, "hc" + (c === sel || pick.has(c) || passedMine.has(c) ? " sel" : "") + (leg && !ok ? " no" : "") + ((leg && ok) || picking ? " ok" : "") +
        (c === Q_S ? " kg-pen" : "") + (gotShow.has(c) ? " hr-got" : "") + (passedMine.has(c) ? " hr-out" : "") + (coachPick.has(c) ? " hr-tip" : ""));
      el.style.setProperty("--rot", rows.length === 1 ? `${((i - mid) * 1.2).toFixed(2)}deg` : "0deg");
      el.style.setProperty("--dy", rows.length === 1 ? `${(Math.pow(i - mid, 2) * 0.45).toFixed(1)}px` : "0px");
      el.style.setProperty("--i", String(order++));
      el.setAttribute("role", "button");
      el.setAttribute("tabindex", "0");
      el.setAttribute("aria-label", cardName(c) + (pick.has(c) ? " · " + L("geçirilecek", "to pass") : "") + (gotShow.has(c) ? " · " + L("sana geçirildi", "passed to you") : "") + (leg && !ok ? " · " + L("oynanamaz", "not playable") : ""));
      if (picking) el.setAttribute("aria-pressed", String(pick.has(c)));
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
    if (canPick()) {
      if (pick.has(c)) pick.delete(c);
      else if (pick.size < 3) pick.add(c);
      else { flash("three"); return; }
      heartsS.lift();
      paintHand(); paintMsg(); dlgKey = ""; paintDialog();
      return;
    }
    if (!canPlay()) { if (s.phase === "play" && s.turn !== s.me) { sel = sel === c ? -1 : c; heartsS.lift(); paintHand(); } return; }
    const w = myWhy(s, c);
    if (w) { flash(w); shake(c); return; }
    if (mouse || sel === c) { sel = -1; send({ a: "play", c }); return; }
    sel = c;
    heartsS.lift();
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
    if (!d.drag) { tapCard(d.c, d.mouse && !canPick()); return; }
    d.el.classList.remove("drag"); d.el.style.removeProperty("--drag");
    if (e.clientY - d.y < -60) {
      const w = myWhy(cur!, d.c);
      if (w) { flash(w); shake(d.c); } else { sel = -1; send({ a: "play", c: d.c }); }
    }
  });
  host.on("pointercancel", () => { if (dr) { dr.el.classList.remove("drag"); dr.el.style.removeProperty("--drag"); dr = null; } });
  host.on("keydown", (e) => { if (e.key === "Escape" && sel >= 0) { sel = -1; paintHand(); paintMsg(); } });

  // ----- the pass, as a bar on the felt
  let dlgKey = "";
  function paintDialog() {
    const s = cur!;
    const show = canPick();
    const key = [s.d, s.phase, show, pick.size, coachOn, passCoach ? 1 : 0].join("|");
    if (key === dlgKey) return;
    dlgKey = key;
    if (!show) { dlgEl.hidden = true; dlgEl.replaceChildren(); return; }
    dlgEl.hidden = false;
    const to = passTo(s.me, s.dir);
    const tip = coachOn && passCoach ? passCoach : null;
    dlgEl.replaceChildren(h("div", { class: "bt-dbox hr-pass" },
      h("b", { class: "bt-dt" }, L(`Üç kart geçir ${DIR_ARROW[s.dir]}`, `Pass three cards ${DIR_ARROW[s.dir]}`)),
      h("p", { class: "bt-ds" }, L(`${DIR_NAME(s.dir)[0].toUpperCase() + DIR_NAME(s.dir).slice(1)}: ${nameOf(to)} alacak. Kartlarına dokunarak seç.`, `${DIR_NAME(s.dir)[0].toUpperCase() + DIR_NAME(s.dir).slice(1)}: ${nameOf(to)} gets them. Tap your cards to pick.`)),
      tip ? h("p", { class: "bt-dhint", html: L(`Koç: ${tip.best.map(chip).join("")} · bu elde ~${tip.cands[0].exp.toFixed(1)} puan bekleniyor`, `Coach: ${tip.best.map(chip).join("")} · ~${tip.cands[0].exp.toFixed(1)} points expected this hand`) }) : "",
      h("div", { class: "hr-pacts" },
        h("span", { class: "hr-picked", html: [...pick].map(chip).join("") + Array.from({ length: 3 - pick.size }, () => `<span class="hr-slot"></span>`).join("") }),
        tip ? h("button", { class: "btn", type: "button", onclick: () => { pick.clear(); for (const c of tip.best) pick.add(c); dlgKey = ""; paint(); } }, L("Koçunkini seç", "Use the coach's")) : "",
        h("button", { class: "btn pri", type: "button", disabled: pick.size !== 3, onclick: () => { if (pick.size === 3) send({ a: "pass", cs: [...pick] }); } }, L("Geçir", "Pass")))));
  }

  function status() {
    const s = cur!;
    if (s.phase === "over") { host.status(handTitle(s) + (s.over ? " · " + L("maç bitti", "match over") : ""), s.watch ? "" : (s.hist[s.hist.length - 1]?.delta[s.me] ?? 0) === 0 ? "good" : "bad"); return; }
    if (s.watch) { host.status(s.phase === "pass" ? L("Kartlar geçiriliyor", "Passing cards") : `${nameOf(s.turn)} ${L("oynuyor", "to play")}`); return; }
    if (s.phase === "pass") { host.status(s.myPass ? `<span class="spin"></span> ${L("Diğerleri seçiyor", "The others are picking")}` : L("Üç kart seç", "Pick three cards"), s.myPass ? "" : "warn"); return; }
    if (s.turn === s.me) host.status(L("Sıra sende", "Your turn"), "warn");
    else host.status(`<span class="spin"></span> ${esc(nameOf(s.turn))} ${L("oynuyor", "is playing")}`);
  }
  function handTitle(s: Seen): string {
    const last = s.hist[s.hist.length - 1];
    if (!last) return "";
    if (last.moon >= 0) return last.moon === s.me && !s.watch ? L("Ay'ı vurdun! Rakiplere 26'şar puan", "You shot the moon! 26 to everyone else") : L(`${nameOf(last.moon)} ay'ı vurdu`, `${nameOf(last.moon)} shot the moon`);
    if (s.watch) return L("El bitti", "Hand over");
    const d = last.delta[s.me];
    return d === 0 ? L("Bu elde hiç puan almadın", "No points for you this hand") : L(`Bu elde ${d} puan aldın`, `You took ${d} point${d === 1 ? "" : "s"} this hand`);
  }

  // ----- end of hand
  function showEnd() {
    const s = cur!;
    const last = s.hist[s.hist.length - 1];
    if (!last) return;
    let order = [s.me, (s.me + 1) % 4, (s.me + 2) % 4, (s.me + 3) % 4];
    const champs = leaders({ target: s.target, scores: s.sc, history: s.hist });
    if (s.over) order = order.slice().sort((a, b) => s.sc[a] - s.sc[b]);
    const canNext = !online || isHost;
    const rows = order.map((q, i) => h("tr", { class: q === s.me && !s.watch ? "me" : "", style: `--c:${SEAT_COL[q]}` },
      h("td", {}, s.over ? h("em", {}, String(i + 1)) : "", h("b", {}, nameOf(q)), last.moon === q ? h("i", { class: "bt-gavel" }, "☾") : ""),
      h("td", { html: (s.pens[q].includes(Q_S) ? chip(Q_S) : "") + `<span class="hr-hc">♥ ${s.pens[q].filter((c) => c !== Q_S).length}</span>` }),
      h("td", { class: last.delta[q] > 0 ? "neg" : "pos" }, last.delta[q] ? "+" + last.delta[q] : "0"),
      h("td", { class: "tot" }, String(s.sc[q]))));
    const hands = s.dealt ? h("details", { class: "bt-dealtd" }, h("summary", {}, L("Dağıtılan eller (geçişten önce)", "The hands as dealt (before the pass)")), h("div", { class: "bt-dealt" }, ...order.map((q) => h("div", { class: "bt-dl", style: `--c:${SEAT_COL[q]}` },
      h("b", {}, nameOf(q)), h("span", { html: sortHand(s.dealt![q]).map(chip).join("") }))))) : "";
    const iWon = s.over && !s.watch && champs.includes(s.me);
    const good = s.watch ? "" : iWon || (!s.over && last.delta[s.me] === 0) ? " good" : "";
    const rec = REC.get();
    endEl.className = "bt-end" + good;
    endEl.replaceChildren(h("div", { class: "bt-endbox" + (s.over ? " match" : "") },
      s.over ? h("div", { class: "bt-crown", "aria-hidden": "true" }, iWon ? "★" : "♥") : "",
      h("b", { class: "bt-endt" }, s.over ? (iWon ? L("Maçı kazandın!", "You won the match!") : L("Maç bitti", "Match over")) : handTitle(s)),
      s.over ? h("p", { class: "bt-ends champ" }, L("Kazanan: ", "Winner: ") + champs.map(nameOf).join(", ") + ` · ${s.sc[champs[0]]} ${L("puan", "pts")}`)
        : h("p", { class: "bt-ends" }, L(`El ${s.hist.length} · ${last.dir === 3 ? "geçiş yoktu" : "geçiş " + DIR_NAME(last.dir)} · ${s.target} puana ulaşan olunca maç biter`, `Hand ${s.hist.length} · ${last.dir === 3 ? "no passing" : "passed " + DIR_NAME(last.dir)} · the match ends when someone reaches ${s.target}`)),
      s.over ? h("p", { class: "bt-ends" }, handTitle(s)) : "",
      h("table", { class: "bt-sct" }, h("tr", {}, h("th", {}, ""), h("th", {}, L("Aldı", "Took")), h("th", {}, L("Bu el", "Hand")), h("th", {}, L("Toplam", "Total"))), ...rows),
      s.over && !s.watch ? h("p", { class: "bt-ends recs" }, L(`Maçlar: ${rec.won}/${rec.played} · seri ${rec.streak} · ay ${rec.moons}`, `Matches: ${rec.won}/${rec.played} · streak ${rec.streak} · moons ${rec.moons}`)) : "",
      h("div", { class: "bt-enda" },
        canNext ? h("button", { class: "btn pri", onclick: () => { endEl.hidden = true; s.over ? (save(SAVE, null), startMatch()) : startRound(); } }, s.over ? L("Yeni maç", "New match") : L(`Sonraki el (${s.hist.length + 1})`, `Next hand (${s.hist.length + 1})`))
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
    return { me: s.me, hand: s.hand.slice(), hb: s.hb, trick: s.trick, done: s.done, cnt: s.cnt, passed: s.phase !== "pass" && s.myPass ? s.myPass : [], to: s.phase !== "pass" && s.myPass ? passTo(s.me, s.dir) : -1 };
  }
  function setCoach(v: boolean) {
    coachOn = v; save("hearts.coach", v);
    coachKey = ""; dlgKey = ""; handKey = "";
    paintCoachToggle();
    paint();
  }
  function paintCoachToggle() {
    const box = h("input", { type: "checkbox", onchange: (e: Event) => setCoach((e.target as HTMLInputElement).checked) }) as HTMLInputElement;
    box.checked = coachOn;
    coachRow.replaceChildren(box, h("span", {}, L("Koç: geçirmek ve oynamak için kendi kartlarımı değerlendir", "Coach: weigh my own cards for passing and playing")));
  }
  function paintConsole() {
    const s = cur!;
    paintForecast(s);
    paintTracker(s);
    paintScores(s);
    const ck = [coachOn, s.d, s.phase, s.turn, s.done.length, s.trick.length, s.watch, !!s.myPass].join("|");
    if (ck !== coachKey) {
      coachKey = ck;
      coachMoves = null;
      coachBody.replaceChildren();
      if (coachOn && !s.watch && s.hand.length) {
        const seq = ++coachSeq;
        if (canPick()) {
          coachBody.innerHTML = `<p class="bt-p"><span class="spin"></span> ${L("Geçişler deneniyor…", "Trying passes…")}</p>`;
          think<PassEval>("hearts.pass", { hand: s.hand, me: s.me, dir: s.dir, level: "normal" }).promise.then((ev) => {
            if (seq !== coachSeq || host.closed) return;
            passCoach = ev; dlgKey = ""; handKey = ""; paintDialog(); paintHand();
            coachBody.innerHTML = `<p class="bt-p">${L("Koç: denenen üçlüler ve bu elde beklenen ceza puanın", "Coach: the triples tried and the points you'd expect this hand")}</p>` + candsTable(ev);
          }).catch(() => {});
        } else if (canPlay()) {
          coachBody.innerHTML = `<p class="bt-p"><span class="spin"></span> ${L("Kartların hesaplanıyor…", "Weighing your cards…")}</p>`;
          think<PlayResult>("hearts.play", { k: know(s), level: "normal" }).promise.then((res) => {
            if (seq !== coachSeq || host.closed) return;
            coachMoves = res.moves;
            coachBody.innerHTML = `<p class="bt-p">${L("Koç: her oynanabilir kartın bu eli alma şansı ve el sonunda beklenen puanın", "Coach: each playable card's chance to take this trick, and your expected points for the hand")}</p>` + movesTable(res.moves) + metaLine(res);
            handKey = ""; paintHand();
          }).catch(() => {});
        }
      }
    }
    const rk = [s.d, s.done.length, s.trick.length, s.phase].join("|");
    if (rk !== readKey && s.hand.length && s.phase === "play") {
      readKey = rk;
      const seq = ++readSeq;
      think<ReadT>("hearts.read", { k: know(s) }).promise.then((r) => { if (seq === readSeq && !host.closed && cur) renderRead(cur, r); }).catch(() => {});
    } else if (s.phase === "pass") readEl.innerHTML = `<p class="bt-p">${L("Kartlar geçirildikten sonra botun rakipler hakkında ne düşündüğü burada görünür.", "Once the cards are passed, what the bot believes about the rivals shows here.")}</p>`;
  }
  function candsTable(ev: { cands: PassEval["cands"]; sims: number }): string {
    const max = Math.max(...ev.cands.map((c) => c.exp), 1);
    return `<div class="bt-mv hr-cands">${ev.cands.map((c, i) => `<div class="${i === 0 ? "top" : ""}"><span class="hr-tri">${c.cs.map(chip).join("")}</span><i><u style="width:${Math.round((c.exp / max) * 100)}%"></u></i><b>${c.exp.toFixed(1)}</b><small>${L("puan", "pts")}${c.moon > 0.01 ? ` · ${L("ay", "moon")} ${Math.round(c.moon * 100)}%` : ""}</small></div>`).join("")}</div>` +
      `<p class="bt-meta">${L(`Her üçlü aynı ${ev.sims} rastgele dağıtımda, rakipler de geçirerek, sonuna kadar oynandı`, `Each triple played out on the same ${ev.sims} random deals, with the rivals passing too`)}</p>`;
  }
  function movesTable(moves: MoveStat[]): string {
    const tot = moves.reduce((a, m) => a + m.n, 0) || 1;
    return `<div class="bt-mv">${moves.map((m, i) => `<div class="${i === 0 ? "top" : ""}">${chip(m.c)}<i><u style="width:${Math.round(m.take * 100)}%"></u></i><b>${Math.round(m.take * 100)}%</b><small>${(-m.val).toFixed(1)} ${L("puan", "pts")} · ${Math.round((m.n / tot) * 100)}% ${L("ziyaret", "visits")}</small></div>`).join("")}</div>`;
  }
  const metaLine = (r: { samples?: number; iters?: number; ms?: number }) => r.samples ? `<p class="bt-meta">${L(`${r.samples} olası dağıtım × ağaç araması · ${r.iters} oyun · ${r.ms} ms`, `${r.samples} sampled deals × tree search · ${r.iters} playouts · ${r.ms} ms`)}</p>` : "";
  function paintForecast(s: Seen) {
    const th = s.th;
    if (!th) {
      foreBody.innerHTML = `<p class="bt-p">${L("Botlar kart geçirirken ve oynarken ne beklediklerini burada söyler.", "When a bot passes or plays, it says here what it expects.")}</p>`;
      return;
    }
    const who = esc(nameOf(th.s));
    if (th.kind === "pass") {
      foreBody.innerHTML = `<div class="bt-th"><b>${who}</b> ${L("kartlarını geçirdi", "passed its cards")}${th.pass ? ": " + th.pass.map(chip).join("") : ""}</div><p class="bt-q">“${L(`Bu elde ~${th.exp.toFixed(1)} puan bekliyorum`, `I expect ~${th.exp.toFixed(1)} points this hand`)}”</p>` +
        (th.cands ? candsTable({ cands: th.cands, sims: th.samples ?? 0 }) : "") +
        `<p class="bt-p">${L("Usta bir oyuncunun kuralıyla (maça kızı, onu yakalayan büyük maçalar, büyük kupalar, kısa renkler) birkaç üçlü seçti; her birini rastgele dağıtılmış ellerde rakipler de geçirerek sonuna kadar oynadı ve en az puan getireni geçirdi.", "An expert's rule of thumb (the queen, the high spades that catch her, high hearts, short suits) gave a few candidate triples; it played each out on random deals, with the rivals passing too, and passed the one that cost the fewest points.")}</p>`;
      return;
    }
    const mv = th.moves && th.moves.length > 1 ? `<p class="bt-p">${L("Düşündüğü kartlar: eli alma şansı ve beklenen puanı", "Cards it weighed: chance to take the trick, and its expected points")}</p>` + movesTable(th.moves) : "";
    foreBody.innerHTML = `<div class="bt-th"><b>${who}</b> ${L("oynadı", "played")} ${th.card !== undefined ? chip(th.card) : ""}</div><p class="bt-q">“${L(`Bu elden ~${(-th.exp).toFixed(1)} puan bekliyorum`, `I expect ~${(-th.exp).toFixed(1)} points from this hand`)}”</p>${mv}${metaLine(th)}` +
      (s.watch ? "" : `<p class="bt-p">${L("Kartlarını göremezsin: bot da seninkileri görmüyor. Görünmeyen kartları olası her şekilde dağıtıp (geçirdiği üç kartın kimde olduğunu bilerek) her dağıtımda eli sonuna kadar oynuyor.", "You can't see its cards, and it can't see yours: it deals the unseen cards every plausible way (knowing where the three it passed went) and plays each deal out.")}</p>`);
  }
  function renderRead(s: Seen, r: ReadT) {
    const seats = [1, 2, 3].map((k) => (s.me + 4 - k) % 4);
    const cells = (q: number) => [0, 1, 3, 2].map((t) => {
      const v = r.void[q][t];
      return `<div class="bt-rc${v ? " void" : ""}">${suitChip(t)}<b>${v ? "—" : r.len[q][t].toFixed(1)}</b><small>${v ? L("yok", "void") : ""}</small></div>`;
    }).join("");
    const holds = r.hold.length ? `<p class="bt-p">${L("Tehlikeli kartlar kimde olabilir:", "Who may hold the dangerous cards:")}</p><div class="kg-hold">${r.hold.map((x) => `<div>${chip(x.c)}${[0, 1, 2, 3].map((q) => `<span class="kg-hb" style="--c:${SEAT_COL[q]}" title="${esc(nameOf(q))}"><i style="width:${Math.round(x.p[q] * 100)}%"></i><b>${Math.round(x.p[q] * 100)}</b></span>`).join("")}</div>`).join("")}</div>` +
      `<p class="bt-meta">${[0, 1, 2, 3].map((q) => `<span style="color:${SEAT_COL[q]}">■</span> ${esc(nameOf(q))}`).join(" · ")}</p>` : "";
    readEl.innerHTML = seats.map((q) => `<div class="bt-rv" style="--c:${SEAT_COL[q]}"><div class="bt-rvh"><b>${esc(nameOf(q))}</b><span>${s.cnt[q]} ${L("kart", "cards")} · ${s.pts[q]} ${L("puan aldı", "points taken")}</span></div><div class="bt-rcs">${cells(q)}</div></div>`).join("") + holds +
      `<p class="bt-p">${L(`Sayılar: o renkte beklenen kart sayısı (${r.samples} dağıtımdan). “Yok”: rengi izlemedi. Geçirdiğin üç kart, oynanana kadar aldığı oyuncunun elinde sayılır.`, `Numbers: expected cards in that suit (from ${r.samples} deals). “Void”: didn't follow. The three cards you passed count as held by the player who got them until they're played.`)}</p>`;
  }
  function paintTracker(s: Seen) {
    const by = new Map<Card, number>();
    for (const t of s.done) for (const p of t.plays) by.set(p.c, p.s);
    for (const p of s.trick) by.set(p.c, p.s);
    const mine = new Set(s.hand);
    const rows = [0, 1, 3, 2].map((t) => {
      const cells = [];
      for (let r = 12; r >= 0; r--) {
        const c = t * 13 + r;
        const who = by.get(c);
        const cls = (who !== undefined ? "gone" : mine.has(c) ? "mine" : "") + (pointsOf(c) ? " pen" : "");
        cells.push(`<i class="${cls}"${who !== undefined ? ` style="--c:${SEAT_COL[who]}" title="${esc(nameOf(who))}"` : ""}>${["2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K", "A"][r]}</i>`);
      }
      const left = 13 - [...by.keys()].filter((c) => suitOf(c) === t).length;
      return `<div class="bt-tr">${suitChip(t)}<div>${cells.join("")}</div><b>${left}</b></div>`;
    }).join("");
    trackEl.innerHTML = `<div class="bt-track kg-track">${rows}</div><p class="bt-p">${L("Çerçeveli: senin kartın. Soluk: oynandı (alttaki renk kimin attığını gösterir). Kırmızı nokta: ceza puanı olan kart.", "Framed: yours. Faded: played (the line shows who played it). Red dot: a card with points.")}</p>`;
  }
  function paintScores(s: Seen) {
    const head = `<tr><th></th>${[0, 1, 2, 3].map((q) => `<th style="color:${SEAT_COL[q]}">${esc(nameOf(q))}</th>`).join("")}</tr>`;
    let run = [0, 0, 0, 0];
    const rows = s.hist.map((hh, i) => {
      run = run.map((v, q) => v + hh.delta[q]);
      return `<tr><td>${i + 1} <small>${DIR_ARROW[hh.dir]}</small></td>${run.map((v, q) => `<td class="${hh.moon === q ? "w" : ""}">${v}<small class="${hh.delta[q] > 0 ? "n" : ""}">${hh.delta[q] ? "+" + hh.delta[q] : ""}${hh.moon === q ? " ☾" : ""}</small></td>`).join("")}</tr>`;
    }).join("");
    scoreEl.innerHTML = `<table class="bt-st hr-st">${head}${rows || `<tr><td colspan="5" class="e">${L("Henüz el bitmedi", "No hand finished yet")}</td></tr>`}</table>` +
      `<p class="bt-p">${L(`Biri ${s.target} puana ulaşınca maç biter; en az puanlı kazanır. Ok: o elde kartların geçtiği yön. ☾: ay'ı vuran.`, `The match ends when someone reaches ${s.target}; the lowest total wins. Arrow: which way the cards were passed. ☾: shot the moon.`)}</p>`;
  }
  function paintRules() {
    rulesEl.replaceChildren(h("div", { class: "bt-rules", html: L(
      `<p><b>Hearts</b>, 4 kişi, herkes kendi için, 52 kart, herkese 13. Oyun sola (saat yönünde) döner.</p>
<ul><li><b>Geçiş:</b> her elden önce herkes üç kart seçip geçirir: önce sola, sonra sağa, sonra karşıya; dördüncü elde geçiş yoktur, sonra yeniden başlar.</li>
<li><b>İlk el:</b> ♣2 kimdeyse onunla açar. İlk elde kupa ya da maça kızı atılamaz (elinde yalnız onlar yoksa).</li>
<li><b>Renk izleme:</b> yerdeki rengi atmak zorunlu; büyük atmak gerekmez. O renk yoksa istediğini at. Koz yok: eli yerdeki rengin en büyüğü alır.</li>
<li><b>Kupa kırılması:</b> bir kupa atılmadan kupayla başlanamaz (elinde yalnız kupa yoksa).</li>
<li><b>Puan:</b> her kupa 1, maça kızı 13 ceza puanı. Bütün kupaları ve maça kızını tek başına alan “ay'ı vurur”: kendisi 0, diğerleri 26'şar puan alır.</li>
<li><b>Maç:</b> biri ${target} puana ulaşınca biter; en az puanlı kazanır.</li></ul>
<p class="bt-var">Türkiye'de bazı masalarda karo valesi −10 sayılır ya da maça kızı kupayı kırar; burada standart kuralları kullandık.</p>`,
      `<p><b>Hearts</b>: 4 players, each for themselves, 52 cards, 13 each. Play goes to the left (clockwise).</p>
<ul><li><b>Passing:</b> before each hand everyone passes three cards: left, then right, then across; the fourth hand is kept, then the cycle starts again.</li>
<li><b>First trick:</b> the holder of ♣2 leads it. No heart and not the queen of spades may be played to the first trick unless you hold nothing else.</li>
<li><b>Follow suit</b> if you can; you needn't beat. Otherwise play anything. No trumps: the highest card of the led suit wins.</li>
<li><b>Breaking hearts:</b> hearts can't be led until a heart has been played, unless you hold only hearts.</li>
<li><b>Points:</b> each heart 1, the queen of spades 13. Taking every heart and the queen is “shooting the moon”: you score 0 and everyone else 26.</li>
<li><b>Match:</b> ends when someone reaches ${target}; the lowest total wins.</li></ul>
<p class="bt-var">Some tables count the jack of diamonds as −10, or let the queen of spades break hearts; these are the standard rules.</p>`) }));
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
