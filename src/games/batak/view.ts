// Batak: a card table seen from your seat. The three rivals around the felt, the trick in the middle,
// your 13 cards fanned at the bottom. Bidding and trump choice open small dialogs on the felt.
import { h, segmented, esc } from "../../core/dom";
import { L } from "../../core/i18n";
import { partyPanel, type SeatInfo } from "../../core/party";
import type { Host } from "../../core/shell";
import { sfx } from "../../core/sfx";
import { bump, load, save } from "../../core/store";
import { think } from "../../core/ai";
import { fit, howTo, side, ICON } from "../chess/kit";
import { bidFor, evalBid, type BidEval, type Knowledge, type Level, type MoveStat, type PlayResult, type Read } from "./ai";
import {
  FORCED_BID, MIN_BID, act, book, deal, legal, minBid, newMatch, next, sortHand, suitOf, why,
  winnerIdx, type Act, type Card, type HandRecord, type Match, type Phase, type Play, type Round, type Trick, type Why,
} from "./engine";
import { cardEl, cardName, chip, suitChip, suitName, suitSvg } from "./cards";
import "./batak.css";

type Mode = "play" | "watch";
/** ?hizli in the address makes the bots play at once (for testing). */
const SPEED = /[?&]hizli\b/.test(location.search) ? 0.05 : 1;
const SEAT_COL = ["var(--cyan)", "var(--mag)", "var(--lime)", "var(--orange)"];

/** What the AI said about its last decision (shown in the console). */
interface Thought {
  s: number; kind: "bid" | "trump" | "play"; exp: number; dist: number[];
  bid?: number; trump?: number; perTrump?: number[]; card?: Card; moves?: MoveStat[]; samples?: number; iters?: number; ms?: number;
}
/** What one seat sees (also the online message for that seat). */
interface Seen {
  to: number; me: number; d: number; hand: Card[]; cnt: number[]; phase: Phase; turn: number; dealer: number;
  bids: number[]; bidLog: { s: number; b: number }[]; high: number; bidder: number; forced: boolean; trump: number; broken: boolean;
  trick: Play[]; done: Trick[]; tricks: number[]; sc: number[]; hist: HandRecord[]; hands: number; over: boolean;
  bots: boolean[]; dealt: Card[][] | null; th: Thought | null; watch: boolean;
}

const ic = (d: string) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
const IC = { coach: ICON.bulb, plus: ICON.plus, table: ic(`<rect x="3" y="5" width="18" height="14" rx="3"/><path d="M3 10h18M9 10v9"/>`) };

export function mount(host: Host): void {
  let mode: Mode = load<Mode>("batak.mode", "play");
  let level: Level = load<Level>("batak.level", "normal");
  let length = load<number>("batak.hands", 10);
  let coachOn = load<boolean>("batak.coach", false);
  // host / solo game
  let match: Match = newMatch(length, 0);
  let rd: Round = deal(0, Math.random);
  let human = [true, false, false, false];
  let online = false, isHost = true, mySeat = 0;
  let cur: Seen | null = null;
  let epoch = 0, botT = 0, nextT = 0, dealNo = 0;
  let evals: (BidEval | null)[] = [null, null, null, null];
  let thought: Thought | null = null;
  let sel: Card = -1, note = "", noteT = 0;
  let sweep: { idx: number; t: number } | null = null;
  let endShown = -1;

  // ----- DOM
  const seatEls = [0, 1, 2, 3].map(() => h("div", { class: "bt-seat" }));
  const slots = [0, 1, 2, 3].map((r) => h("div", { class: "bt-slot r" + r }));
  const trickEl = h("div", { class: "bt-trick" }, ...slots);
  const kozEl = h("div", { class: "bt-koz" });
  const infoEl = h("div", { class: "bt-info" });
  const msgEl = h("div", { class: "bt-msg", role: "status" });
  const dlgEl = h("div", { class: "bt-dlg", hidden: true });
  const table = h("div", { class: "bt-table" }, kozEl, seatEls[2], infoEl, seatEls[3], trickEl, seatEls[1], seatEls[0], msgEl, h("div", { class: "bt-br" }), dlgEl);
  ["tl", "top", "tr", "left", "mid", "right", "bl", "bot", "br"].forEach((a, i) => (table.children[i] as HTMLElement).style.gridArea = a);
  const handEl = h("div", { class: "bt-hand", role: "group", "aria-label": L("Elindeki kartlar", "Your cards") });
  const endEl = h("div", { class: "bt-end", hidden: true });
  const peek = h("button", { class: "bt-peek", hidden: true, onclick: () => { peek.hidden = true; endEl.hidden = false; } }, L("Sonuç", "Result"));
  const playEl = h("div", { class: "bt-play" }, table, handEl, endEl, peek);
  const col = h("div", { class: "bt-col" }, playEl);
  host.stage.append(col);
  howTo(col, "batak", () => L("İhale: kaç el alacağını söyle. En yüksek ihaleyi veren kozu seçer ve ilk kartı atar. Yerdeki rengi izle, yükseltebiliyorsan yükselt; o renk yoksa koz at. İhaleni tutturursan aldığın el kadar, tutturamazsan ihale kadar eksi yazılır.",
    "Bid how many tricks you'll take. The highest bidder picks trump and leads. Follow suit and beat the highest card if you can; if you're out of the suit, trump. Make your bid to score your tricks, fail and lose the bid."), playEl);
  fit(host, col);
  col.addEventListener("click", (e) => { if ((e.target as HTMLElement).closest(".k-howx")) requestAnimationFrame(size); });
  const sidePanel = side(host, col);

  // ----- controls
  const newBtn = h("button", { class: "btn pri", "data-keep": true, onclick: () => { if (!online) solo(); else if (isHost) startMatch(); } }, L("Yeni maç", "New match"));
  host.controls.append(
    segmented<Mode>([["play", L("Sen vs 3 bot", "You vs 3 bots")], ["watch", L("4 botu izle", "Watch 4 bots")]], mode, (m) => { mode = m; save("batak.mode", m); if (!online) solo(); }),
    segmented<Level>([["easy", L("Kolay", "Easy")], ["normal", L("Normal", "Normal")], ["hard", L("Zor", "Hard")]], level, (v) => { level = v; save("batak.level", v); evals = [null, null, null, null]; }),
    newBtn,
  );

  // ----- console
  const foreEl = host.section(L("Tahmin", "Forecast"));
  const readEl = host.section(L("Rakipleri okuma", "Reading the rivals"));
  const trackEl = host.section(L("Oynanan kartlar", "Cards played"));
  const scoreEl = host.section(L("Puan tablosu", "Score table"));
  const rulesEl = host.section(L("Kurallar", "Rules"));
  for (const el of [foreEl, scoreEl]) el.closest(".sec")!.classList.add("keep");
  const coachRow = h("label", { class: "bt-coach" });
  const foreBody = h("div", {});
  const coachBody = h("div", {});
  foreEl.append(foreBody, coachRow, coachBody);
  paintCoachToggle();
  paintRules();

  // ----- party (up to four players; the host's browser runs the table)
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
  const party = partyPanel(host, "batak", hooks, {
    intro: () => L("Dört kişiye kadar: bir oda kur, kodu gönder. Boş koltuklara botlar oturur, bağlantısı kopanın yerine de bot oynar. Masayı oda sahibinin tarayıcısı yönetir; her oyuncunun ekranında yalnız kendi kartları görünür, ama mesajlar herkese açık bir aktarıcıdan herkese gittiği için meraklı biri trafiği okuyup başkalarının kartlarını görebilir.",
      "Up to four players: open a room and send the code. Bots take the empty seats and stand in for anyone who drops out. The host's browser runs the table; each screen shows only its own cards, but the messages pass through a public relay to every seat, so a determined player could read the traffic and see other hands."),
  });
  const resend = window.setInterval(() => { if (online && isHost && party.active) publish(true); }, 3000);
  host.onExit(() => { clearInterval(resend); clearTimeout(botT); clearTimeout(nextT); clearTimeout(noteT); });

  function readAct(d: unknown): Act | null {
    const o = d as { a?: string; b?: number; s?: number; c?: number } | null;
    if (!o || typeof o.a !== "string") return null;
    if (o.a === "bid" && typeof o.b === "number") return { a: "bid", b: Math.floor(o.b) };
    if (o.a === "trump" && typeof o.s === "number") return { a: "trump", s: Math.floor(o.s) };
    if (o.a === "play" && typeof o.c === "number") return { a: "play", c: Math.floor(o.c) };
    return null;
  }

  // ----- host / solo
  const viewSeat = () => (online ? mySeat : 0);
  const watching = () => !online && mode === "watch";
  function solo() {
    online = false; isHost = true; mySeat = 0;
    human = [mode === "play", false, false, false];
    startMatch();
  }
  function startMatch() {
    match = newMatch(length, Math.floor(Math.random() * 4));
    startRound();
  }
  function startRound() {
    epoch++;
    clearTimeout(botT); clearTimeout(nextT);
    rd = deal(match.dealer, Math.random);
    evals = [null, null, null, null];
    thought = null;
    dealNo++;
    endEl.hidden = true; peek.hidden = true;
    sfx.shift();
    publish();
    schedule();
  }
  function knowledge(r: Round, s: number): Knowledge {
    return { me: s, hand: r.hands[s].slice(), trump: r.trump, broken: r.broken, trick: r.trick.slice(), done: r.done.slice(), bidder: r.bidder, high: r.high, bidLog: r.bidLog.slice(), cnt: r.hands.map((x) => x.length), dealer: r.dealer };
  }
  function seen(s: number, forOther: boolean): Seen {
    const over = rd.phase === "over";
    let th = thought;
    // other players must not learn a bot's candidate cards or its trump before it is named
    if (th && (forOther || !watching())) th = { ...th, moves: undefined, perTrump: undefined, trump: rd.trump >= 0 ? th.trump : undefined };
    return {
      to: s, me: s, d: dealNo, hand: sortHand(rd.hands[s], rd.trump), cnt: rd.hands.map((x) => x.length), phase: rd.phase, turn: rd.turn, dealer: rd.dealer,
      bids: rd.bids, bidLog: rd.bidLog, high: rd.high, bidder: rd.bidder, forced: rd.forced, trump: rd.trump, broken: rd.broken,
      trick: rd.trick, done: rd.done, tricks: rd.tricks, sc: match.scores, hist: match.history, hands: match.hands,
      over: over && match.history.length >= match.hands, bots: human.map((x) => !x), dealt: over ? rd.dealt : null, th, watch: watching(),
    };
  }
  function publish(quiet = false) {
    if (online && isHost) for (let s = 1; s < 4; s++) if (human[s]) party.sendState(seen(s, true));
    if (!quiet) receive(seen(viewSeat(), false));
  }
  function hostAct(s: number, x: Act): string {
    const err = act(rd, s, x);
    if (err) return err;
    if (rd.phase === "over") {
      book(match, rd);
      if (!online && mode === "play" && match.history.length >= match.hands) {
        const me = match.scores[0], best = Math.max(...match.scores);
        bump("batak", me === best ? "w" : "l");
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
      const over = match.history.length >= match.hands;
      if (watching()) nextT = window.setTimeout(() => { if (ep === epoch && !host.closed) over ? startMatch() : startRound(); }, (over ? 8000 : 5000) * Math.max(SPEED, 0.4));
      return;
    }
    const s = rd.turn;
    if (human[s]) return;
    const ep = epoch, at = rd.bidLog.length + rd.done.length * 4 + rd.trick.length + (rd.trump >= 0 ? 100 : 0);
    const stillHere = () => ep === epoch && !host.closed && isHost && rd.turn === s && !human[s] && at === rd.bidLog.length + rd.done.length * 4 + rd.trick.length + (rd.trump >= 0 ? 100 : 0);
    const justTook = rd.phase === "play" && !rd.trick.length && rd.done.length > 0;
    const delay = (rd.phase === "bid" ? 750 : rd.phase === "trump" ? 700 : justTook ? 1500 : 700) * (watching() ? 0.8 : 1);
    const t0 = Date.now();
    const wait = (fn: () => void) => { const left = Math.max(0, delay * SPEED - (Date.now() - t0)); botT = window.setTimeout(() => { if (stillHere()) fn(); }, left); };
    if (rd.phase === "bid" || rd.phase === "trump") {
      const go = (ev: BidEval) => {
        evals[s] = ev;
        if (!stillHere()) return;
        wait(() => {
          if (rd.phase === "bid") {
            const b = bidFor(ev, minBid(rd));
            thought = { s, kind: "bid", exp: ev.exp[ev.best], dist: ev.dist[ev.best], bid: b, trump: ev.best, perTrump: ev.exp };
            hostAct(s, { a: "bid", b });
          } else {
            thought = { s, kind: "trump", exp: ev.exp[ev.best], dist: ev.dist[ev.best], bid: rd.high, trump: ev.best, perTrump: ev.exp };
            hostAct(s, { a: "trump", s: ev.best });
          }
        });
      };
      const have = evals[s];
      if (have) go(have);
      else think<BidEval>("batak.bid", { hand: rd.hands[s], level }).promise.then(go).catch(() => go(evalBid(rd.hands[s], level)));
      return;
    }
    const lv = level;
    think<PlayResult>("batak.play", { k: knowledge(rd, s), level: lv }).promise.then((res) => {
      if (!stillHere()) return;
      wait(() => {
        thought = { s, kind: "play", exp: res.exp, dist: res.dist, card: res.best, moves: res.moves, samples: res.samples, iters: res.iters, ms: res.ms };
        if (hostAct(s, { a: "play", c: res.best })) hostAct(s, { a: "play", c: legal(rd.hands[s], rd.trick, rd.trump, rd.broken)[0] });
      });
    }).catch(() => {});
  }

  // ----- every screen: show a seat's view
  function send(x: Act) {
    if (!cur || watching()) return;
    if (!online || isHost) {
      const err = hostAct(viewSeat(), x);
      if (err) flash(err as Why);
    } else party.sendInput(x);
  }
  function flash(err: Why | string) {
    const led = cur && cur.trick.length ? suitName(suitOf(cur.trick[0].c)) : "";
    const msg: Record<string, string> = {
      follow: L(`Yerdeki rengi izlemelisin: ${led}.`, `You must follow suit: ${led}.`),
      beat: L("Yükseltmen gerek: yerdeki en büyük karttan büyüğünü at.", "You must beat the highest card of the suit if you can."),
      trump: L("O renk sende yok: koz atmalısın.", "You're out of that suit: you must trump."),
      overtrump: L("Yerdeki kozdan büyük kozun varsa onu atmalısın.", "You must overtrump the trump on the table if you can."),
      broken: L("Koz henüz kırılmadı: başka renkten başla.", "Trump isn't broken yet: lead another suit."),
      turn: L("Sıra sende değil.", "It isn't your turn."),
    };
    note = msg[err] ?? "";
    if (note) { sfx.tick(); paintMsg(); clearTimeout(noteT); noteT = window.setTimeout(() => { note = ""; paintMsg(); }, 2600); }
  }
  function receive(s: Seen) {
    const prev = cur;
    cur = s;
    if (!prev || prev.d !== s.d) { sel = -1; sweep = null; endShown = -1; endEl.hidden = true; peek.hidden = true; readKey = ""; }
    else {
      // sounds for what changed
      const plays = (x: Seen) => x.done.length * 4 + x.trick.length;
      if (plays(s) > plays(prev)) sfx.flip();
      if (s.done.length > prev.done.length) {
        sweep = { idx: s.done.length - 1, t: Date.now() };
        if (s.done[s.done.length - 1].win === s.me && !s.watch) setTimeout(() => sfx.point(), 260);
        setTimeout(() => { if (cur === s || (cur && cur.d === s.d)) paintTrick(); }, 950);
        setTimeout(() => { if (cur && cur.d === s.d) paintTrick(); }, 1400);
      }
      if (s.bidLog.length > prev.bidLog.length) sfx.click();
      if (s.trump >= 0 && prev.trump < 0) sfx.reveal();
    }
    if (sel >= 0 && !s.hand.includes(sel)) sel = -1;
    paint();
    if (s.phase === "over" && endShown !== s.d) {
      endShown = s.d;
      const d = s.hist[s.hist.length - 1]?.delta[s.me] ?? 0;
      if (!s.watch) d > 0 ? sfx.win() : d < 0 ? sfx.lose() : sfx.draw();
      setTimeout(() => { if (cur?.d === s.d && cur.phase === "over") showEnd(); }, 1500);
    }
  }

  // ----- names
  const rel = (seat: number) => (seat - (cur?.me ?? 0) + 4) % 4; // 0 me, 1 right, 2 top, 3 left
  function nameOf(seat: number): string {
    const me = cur?.me ?? viewSeat();
    if (seat === me && !(cur?.watch ?? watching())) return L("Sen", "You");
    const bots = cur?.bots ?? human.map((x) => !x);
    if (online) return bots[seat] ? `Bot ${seat + 1}` : seat === 0 ? L("Oda sahibi", "Host") : L(`Oyuncu ${seat + 1}`, `Player ${seat + 1}`);
    return `Bot ${seat + 1}`;
  }
  const myTurn = () => !!cur && !cur.watch && cur.turn === cur.me && cur.phase !== "over";
  const canPlay = () => myTurn() && cur!.phase === "play";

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
      { icon: IC.plus, label: L("Yeni maç", "New"), onclick: () => { if (!online) solo(); else if (isHost) startMatch(); }, off: online && !isHost },
    ]);
    paintConsole();
  }
  function bidText(s: Seen, seat: number): string {
    const b = s.bids[seat];
    return b < 0 ? "" : b === 0 ? L("Pas", "Pass") : String(b);
  }
  function paintSeats() {
    const s = cur!;
    for (let seat = 0; seat < 4; seat++) {
      const r = rel(seat);
      const el = seatEls[r];
      const on = s.turn === seat && s.phase !== "over";
      el.className = "bt-seat p" + r + (on ? " on" : "") + (seat === s.bidder && s.phase !== "bid" ? " bidder" : "") + (r === 0 ? " me-seat" : "");
      el.style.setProperty("--c", SEAT_COL[seat]);
      const thinking = on && s.bots[seat];
      let line: Node | string = "";
      if (s.phase === "bid") {
        const t = bidText(s, seat);
        line = h("span", { class: "bt-bub" + (s.bids[seat] === 0 ? " pass" : t ? " bid" : "") }, t || (thinking ? "…" : ""));
      } else {
        const isB = seat === s.bidder;
        line = h("span", { class: "bt-tk" + (isB ? " b" : "") + (isB && s.tricks[seat] >= s.high ? " ok" : "") },
          h("b", {}, String(s.tricks[seat])), isB ? h("small", {}, "/" + s.high) : "", isB ? h("i", { class: "bt-gavel", title: L("İhale", "Contract") }, "İ") : "");
      }
      const backs = r === 0 ? "" : h("div", { class: "bt-backs" }, ...Array.from({ length: Math.min(13, s.cnt[seat]) }, () => h("i", {})));
      el.replaceChildren(
        h("i", { class: "bt-av" }, String(seat + 1)),
        h("div", { class: "bt-who" }, h("b", {}, nameOf(seat)), h("small", {}, `${s.sc[seat]} ${L("puan", "pts")}`)),
        line, backs,
        thinking && s.phase !== "bid" ? h("span", { class: "bt-dots" }, h("i", {}), h("i", {}), h("i", {})) : "");
      el.title = seat === s.dealer ? L("Dağıtan", "Dealer") : "";
      if (seat === s.dealer) el.classList.add("dealer");
    }
  }
  function paintCenter() {
    const s = cur!;
    if (s.trump >= 0) {
      kozEl.className = "bt-koz set" + (s.trump === 1 || s.trump === 2 ? " red" : "");
      kozEl.replaceChildren(h("small", {}, L("KOZ", "TRUMP")), h("span", { class: "bt-kozs", html: suitSvg(s.trump) }),
        h("em", {}, `${nameOf(s.bidder)} · ${s.high}${s.forced ? "*" : ""}`), s.broken ? "" : h("small", { class: "bt-unb" }, L("kırılmadı", "unbroken")));
      kozEl.title = `${L("Koz", "Trump")}: ${suitName(s.trump)}`;
    } else {
      kozEl.className = "bt-koz";
      kozEl.replaceChildren(h("small", {}, L("İHALE", "BIDDING")), h("span", { class: "bt-kozq" }, s.high ? String(s.high) : "–"),
        h("em", {}, s.bidder >= 0 ? nameOf(s.bidder) : L("en az ", "min ") + MIN_BID));
      kozEl.title = "";
    }
    infoEl.replaceChildren(h("small", {}, L("EL", "HAND")), h("b", {}, `${Math.min(s.hist.length + (s.phase === "over" ? 0 : 1), s.hands)}/${s.hands}`));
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
    if (s.trick.length) {
      const w = winnerIdx(s.trick, s.trump);
      win = s.trick[w].s;
    }
    trickEl.className = "bt-trick" + cls;
    const key = plays.map((p) => p.s + ":" + p.c).join(",") + cls + win;
    if (trickEl.dataset.k === key) return;
    trickEl.dataset.k = key;
    for (let r = 0; r < 4; r++) slots[r].replaceChildren();
    plays.forEach((p, i) => {
      const el = cardEl(p.c, "tc" + (p.s === win ? " lead" : "") + (i === plays.length - 1 && cls === "" ? " fresh" : ""));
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
    else if (s.watch) m = `${nameOf(s.turn)} ${s.phase === "bid" ? L("ihale diyor", "bids") : s.phase === "trump" ? L("koz seçiyor", "picks trump") : L("oynuyor", "plays")}`;
    else if (s.turn === s.me) {
      tone = " mine";
      m = s.phase === "bid" ? L("İhale sırası sende", "Your bid") : s.phase === "trump" ? L("Kozu seç", "Pick trump")
        : sel >= 0 ? L("Oynamak için tekrar dokun", "Tap again to play") : !s.trick.length ? L("Sıra sende: ilk kartı at", "Your lead") : L("Sıra sende: bir kart oyna", "Your turn: play a card");
    } else m = `${nameOf(s.turn)} ${s.phase === "bid" ? L("düşünüyor", "is thinking") : s.phase === "trump" ? L("koz seçiyor", "picks trump") : L("oynuyor", "is playing")}`;
    msgEl.className = "bt-msg" + tone;
    msgEl.textContent = m;
  }

  // ----- the hand
  let handKey = "";
  let coachMoves: MoveStat[] | null = null;
  function paintHand() {
    const s = cur!;
    const leg = canPlay() ? new Set(legal(s.hand, s.trick, s.trump, s.broken)) : null;
    const key = [s.d, s.hand.join(","), sel, leg ? [...leg].join(",") : "-", rowsN, s.watch, coachOn && coachMoves ? coachMoves.map((m) => m.c + ":" + m.win.toFixed(2)).join(",") : ""].join("|");
    if (key === handKey) return;
    handKey = key;
    const cards = s.hand;
    const n = cards.length;
    const rows: Card[][] = rowsN === 2 && n > 7 ? [cards.slice(0, Math.ceil(n / 2)), cards.slice(Math.ceil(n / 2))] : [cards];
    handEl.className = "bt-hand rows" + rows.length + (s.watch ? " watch" : "") + (leg ? " live" : "");
    handEl.replaceChildren(...rows.map((row) => h("div", { class: "bt-row" }, ...row.map((c, i) => {
      const mid = (row.length - 1) / 2;
      const ok = !leg || leg.has(c);
      const el = cardEl(c, "hc" + (c === sel ? " sel" : "") + (leg && !ok ? " no" : "") + (leg && ok ? " ok" : ""));
      el.style.setProperty("--rot", rows.length === 1 ? `${((i - mid) * 1.2).toFixed(2)}deg` : "0deg");
      el.style.setProperty("--dy", rows.length === 1 ? `${(Math.pow(i - mid, 2) * 0.45).toFixed(1)}px` : "0px");
      el.setAttribute("role", "button");
      el.setAttribute("tabindex", "0");
      el.setAttribute("aria-label", cardName(c) + (leg && !ok ? " · " + L("oynanamaz", "not playable") : ""));
      const cm = coachOn && coachMoves ? coachMoves.find((m) => m.c === c) : null;
      if (cm && leg && ok) el.append(h("span", { class: "bt-pct", title: L("Bu eli alma şansı", "Chance to take this trick") }, Math.round(cm.win * 100) + "%"));
      el.addEventListener("pointerdown", (e) => down(e, c, el));
      el.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); tapCard(c, false); } });
      return el;
    }))));
  }
  function tapCard(c: Card, mouse: boolean) {
    const s = cur;
    if (!s || s.watch) return;
    if (!canPlay()) { if (s.phase === "play" && s.turn !== s.me) { sel = sel === c ? -1 : c; sfx.click(); paintHand(); } return; }
    const w = why(s.hand, s.trick, s.trump, s.broken, c);
    if (w) { flash(w); shake(c); return; }
    if (mouse || sel === c) { sel = -1; send({ a: "play", c }); return; }
    sel = c;
    sfx.click();
    paintHand(); paintMsg();
  }
  function shake(c: Card) {
    const el = handEl.querySelector<HTMLElement>(`[data-c="${c}"]`);
    if (!el) return;
    el.classList.remove("shake"); void el.offsetWidth; el.classList.add("shake");
  }
  // drag a card up to play it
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
    const dy = e.clientY - d.y;
    if (dy < -60) {
      const s = cur!;
      const w = why(s.hand, s.trick, s.trump, s.broken, d.c);
      if (w) { flash(w); shake(d.c); } else { sel = -1; send({ a: "play", c: d.c }); }
    }
  });
  host.on("pointercancel", () => { if (dr) { dr.el.classList.remove("drag"); dr.el.style.removeProperty("--drag"); dr = null; } });
  host.on("keydown", (e) => { if (e.key === "Escape" && sel >= 0) { sel = -1; paintHand(); paintMsg(); } });

  // ----- bid and trump dialogs on the felt
  let dlgKey = "";
  function paintDialog() {
    const s = cur!;
    const showBid = myTurn() && s.phase === "bid";
    const showTrump = myTurn() && s.phase === "trump";
    const key = [s.d, s.phase, s.turn, s.high, showBid, showTrump, coachOn, bidCoach ? 1 : 0].join("|");
    if (key === dlgKey) return;
    dlgKey = key;
    if (!showBid && !showTrump) { dlgEl.hidden = true; dlgEl.replaceChildren(); return; }
    dlgEl.hidden = false;
    if (showBid) {
      const lo = Math.max(MIN_BID, s.high + 1);
      const nums = Array.from({ length: 9 }, (_, i) => i + MIN_BID);
      const hint = coachOn && bidCoach ? h("p", { class: "bt-dhint" }, L(`Koç: ~${bidCoach.exp[bidCoach.best].toFixed(1)} el bekliyor (${suitName(bidCoach.best)} koz)`, `Coach: expects ~${bidCoach.exp[bidCoach.best].toFixed(1)} tricks (${suitName(bidCoach.best)} trump)`)) : "";
      dlgEl.replaceChildren(h("div", { class: "bt-dbox" },
        h("b", { class: "bt-dt" }, L("Kaç el alırsın?", "How many tricks?")),
        h("p", { class: "bt-ds" }, s.bidder >= 0 ? L(`En yüksek: ${nameOf(s.bidder)} · ${s.high}`, `Highest: ${nameOf(s.bidder)} · ${s.high}`) : L(`En az ${MIN_BID}. Herkes pas derse ilk konuşan ${FORCED_BID} ile oynar.`, `At least ${MIN_BID}. If all pass, the first to speak plays ${FORCED_BID}.`)),
        hint,
        h("div", { class: "bt-nums" }, ...nums.map((n) => h("button", { class: "bt-num", disabled: n < lo, onclick: () => send({ a: "bid", b: n }) }, String(n)))),
        h("button", { class: "btn bt-pass", onclick: () => send({ a: "bid", b: 0 }) }, L("Pas", "Pass"))));
    } else {
      const counts = [0, 1, 2, 3].map((t) => s.hand.filter((c) => suitOf(c) === t).length);
      const best = coachOn && bidCoach ? bidCoach.best : -1;
      dlgEl.replaceChildren(h("div", { class: "bt-dbox" },
        h("b", { class: "bt-dt" }, L("Kozu seç", "Pick trump")),
        h("p", { class: "bt-ds" }, L(`İhale sende: ${s.high}${s.forced ? " (herkes pas dedi)" : ""}. İlk kartı sen atacaksın.`, `Your contract: ${s.high}${s.forced ? " (everyone passed)" : ""}. You lead first.`)),
        h("div", { class: "bt-suits" }, ...[0, 1, 3, 2].map((t) => h("button", { class: "bt-suit" + (t === 1 || t === 2 ? " red" : "") + (t === best ? " tip" : ""), onclick: () => send({ a: "trump", s: t }), "aria-label": suitName(t) },
          h("span", { html: suitSvg(t) }), h("small", {}, `${counts[t]} ${L("kart", "cards")}`))))));
    }
  }

  function status() {
    const s = cur!;
    if (s.phase === "over") { host.status(handTitle(s) + (s.over ? " · " + L("maç bitti", "match over") : ""), s.watch ? "" : (s.hist[s.hist.length - 1]?.delta[s.me] ?? 0) > 0 ? "good" : "bad"); return; }
    if (s.watch) { host.status(`${nameOf(s.turn)} ${L("oynuyor", "to play")}`); return; }
    if (s.turn === s.me) host.status(s.phase === "bid" ? L("İhale sırası sende", "Your bid") : s.phase === "trump" ? L("Kozu seç", "Pick trump") : L("Sıra sende", "Your turn"), "warn");
    else host.status(`<span class="spin"></span> ${esc(nameOf(s.turn))} ${s.phase === "bid" ? L("ihale diyor", "is bidding") : L("oynuyor", "is playing")}`);
  }
  function handTitle(s: Seen): string {
    const t = s.tricks[s.bidder];
    const ok = t >= s.high;
    const who = nameOf(s.bidder);
    if (s.bidder === s.me && !s.watch) return ok ? L(`İhaleyi tutturdun: ${t}/${s.high}`, `You made it: ${t}/${s.high}`) : L(`Battın: ${t}/${s.high}`, `You went down: ${t}/${s.high}`);
    return ok ? L(`${who} ihaleyi tutturdu: ${t}/${s.high}`, `${who} made it: ${t}/${s.high}`) : L(`${who} battı: ${t}/${s.high}`, `${who} went down: ${t}/${s.high}`);
  }

  // ----- end of hand: scores and every hand as dealt
  function showEnd() {
    const s = cur!;
    const last = s.hist[s.hist.length - 1];
    if (!last) return;
    const order = [s.me, next(s.me), next(next(s.me)), next(next(next(s.me)))];
    const best = Math.max(...s.sc);
    const champs = [0, 1, 2, 3].filter((q) => s.sc[q] === best);
    const canNext = !online || isHost;
    const rows = order.map((q) => h("tr", { class: (q === s.bidder ? "bidder " : "") + (q === s.me && !s.watch ? "me" : ""), style: `--c:${SEAT_COL[q]}` },
      h("td", {}, h("b", {}, nameOf(q))),
      h("td", {}, q === s.bidder ? String(s.high) : "–"),
      h("td", {}, String(last.tricks[q])),
      h("td", { class: last.delta[q] > 0 ? "pos" : last.delta[q] < 0 ? "neg" : "" }, (last.delta[q] > 0 ? "+" : "") + last.delta[q]),
      h("td", { class: "tot" }, String(s.sc[q]))));
    const hands = s.dealt ? h("div", { class: "bt-dealt" }, ...order.map((q) => h("div", { class: "bt-dl", style: `--c:${SEAT_COL[q]}` },
      h("b", {}, nameOf(q)),
      h("span", { html: sortHand(s.dealt![q], s.trump).map(chip).join("") })))) : "";
    const batak = order.filter((q) => q !== s.bidder && last.tricks[q] === 0);
    const won = s.bidder === s.me ? last.delta[s.me] > 0 : last.delta[s.bidder] < 0 && last.delta[s.me] > 0;
    const tone = s.watch || s.over ? "" : won ? " good" : "";
    endEl.className = "bt-end" + tone;
    endEl.replaceChildren(h("div", { class: "bt-endbox" },
      h("b", { class: "bt-endt" }, s.over ? L("Maç bitti", "Match over") : handTitle(s)),
      s.over ? h("p", { class: "bt-ends champ" }, (champs.includes(s.me) && !s.watch ? L("Kazandın! ", "You win! ") : "") + L("Kazanan: ", "Winner: ") + champs.map(nameOf).join(", ") + ` · ${best}`) : h("p", { class: "bt-ends" }, `${L("Koz", "Trump")}: ${suitName(s.trump)}${s.forced ? " · " + L("herkes pas dedi, 4'ten zorunlu", "all passed, forced 4") : ""}`),
      batak.length ? h("p", { class: "bt-ends" }, batak.map(nameOf).join(", ") + " " + L(`hiç el alamadı: −${s.high}`, `took no trick: −${s.high}`)) : "",
      h("table", { class: "bt-sct" }, h("tr", {}, h("th", {}, ""), h("th", {}, L("İhale", "Bid")), h("th", {}, L("Aldı", "Took")), h("th", {}, L("El", "Hand")), h("th", {}, L("Toplam", "Total"))), ...rows),
      h("div", { class: "bt-enda" },
        canNext ? h("button", { class: "btn pri", onclick: () => { endEl.hidden = true; s.over ? startMatch() : startRound(); } }, s.over ? L("Yeni maç", "New match") : L(`Sonraki el (${s.hist.length + 1}/${s.hands})`, `Next hand (${s.hist.length + 1}/${s.hands})`))
          : h("span", { class: "hint" }, L("Oda sahibi sonraki eli başlatacak…", "The host starts the next hand…")),
        h("button", { class: "btn", onclick: () => { endEl.hidden = true; peek.hidden = false; } }, L("Masaya bak", "Look at the table"))),
      hands));
    endEl.hidden = false;
    peek.hidden = true;
  }

  // ----- the console
  let bidCoach: BidEval | null = null;
  let coachKey = "", readKey = "", coachSeq = 0, readSeq = 0;
  function know(s: Seen): Knowledge {
    return { me: s.me, hand: s.hand.slice(), trump: s.trump, broken: s.broken, trick: s.trick, done: s.done, bidder: s.bidder, high: s.high, bidLog: s.bidLog, cnt: s.cnt, dealer: s.dealer };
  }
  function setCoach(v: boolean) {
    coachOn = v; save("batak.coach", v);
    coachKey = ""; dlgKey = ""; handKey = "";
    paintCoachToggle();
    paint();
  }
  function paintCoachToggle() {
    const box = h("input", { type: "checkbox", onchange: (e: Event) => setCoach((e.target as HTMLInputElement).checked) }) as HTMLInputElement;
    box.checked = coachOn;
    coachRow.replaceChildren(box, h("span", {}, L("Koç: kendi kartlarımın şansını göster", "Coach: show the chances of my own cards")));
  }
  function paintConsole() {
    const s = cur!;
    paintForecast(s);
    paintTracker(s);
    paintScores(s);
    // coach: my own cards
    const ck = [coachOn, s.d, s.phase, s.turn, s.done.length, s.trick.length, s.watch].join("|");
    if (ck !== coachKey) {
      coachKey = ck;
      coachMoves = null;
      coachBody.replaceChildren();
      if (coachOn && !s.watch && s.hand.length) {
        const seq = ++coachSeq;
        if (s.phase === "bid" || s.phase === "trump") {
          if (!bidCoach || bidCoachD !== s.d) {
            bidCoach = null;
            think<BidEval>("batak.bid", { hand: s.hand, level: "normal" }).promise.then((ev) => { if (seq !== coachSeq || host.closed) return; bidCoach = ev; bidCoachD = s.d; dlgKey = ""; paintDialog(); renderBidCoach(s, ev); }).catch(() => {});
          } else renderBidCoach(s, bidCoach);
        } else if (canPlay()) {
          coachBody.innerHTML = `<p class="bt-p"><span class="spin"></span> ${L("Kartların hesaplanıyor…", "Weighing your cards…")}</p>`;
          think<PlayResult>("batak.play", { k: know(s), level: "normal" }).promise.then((res) => {
            if (seq !== coachSeq || host.closed) return;
            coachMoves = res.moves;
            coachBody.innerHTML = `<p class="bt-p">${L("Koç: her oynanabilir kartın bu eli alma şansı ve hand sonunda beklenen el sayın", "Coach: each playable card's chance to take this trick, and your expected tricks at the end")}</p>` + movesTable(res.moves) + metaLine(res);
            handKey = ""; paintHand();
          }).catch(() => {});
        }
      }
    }
    const rk = [s.d, s.done.length, s.trick.length, s.trump, s.bidLog.length].join("|");
    if (rk !== readKey && s.hand.length) {
      readKey = rk;
      const seq = ++readSeq;
      think<Read>("batak.read", { k: know(s) }).promise.then((rd2) => { if (seq === readSeq && !host.closed && cur) renderRead(cur, rd2); }).catch(() => {});
    }
  }
  let bidCoachD = -1;
  function renderBidCoach(s: Seen, ev: BidEval) {
    coachBody.innerHTML = `<p class="bt-p">${L("Koç: senin elinle, her koz için beklenen el sayısı", "Coach: with your hand, expected tricks for each trump")}</p>` +
      `<div class="bt-pt">${[0, 1, 2, 3].map((t) => `<span class="${t === ev.best ? "on" : ""}">${suitChip(t)}<b>${ev.exp[t].toFixed(1)}</b></span>`).join("")}</div>` + hist(ev.dist[ev.best], ev.max || 0) +
      `<p class="bt-p">${ev.max ? L(`Rahat söylenebilecek ihale: <b>${ev.max}</b>`, `A safe bid: <b>${ev.max}</b>`) : L("Bu elle pas demek daha güvenli.", "Passing is safer with this hand.")}</p>`;
    void s;
  }
  function hist(dist: number[], mark = -1): string {
    const max = Math.max(...dist, 0.01);
    let lo = dist.findIndex((v) => v > 0.004), hi = 13;
    while (hi > 0 && dist[hi] <= 0.004) hi--;
    if (lo < 0) lo = 0;
    lo = Math.max(0, Math.min(lo, hi - 5)); hi = Math.min(13, Math.max(hi, lo + 5));
    const cols = [];
    for (let i = lo; i <= hi; i++) cols.push(`<div class="${mark > 0 && i >= mark ? "hit" : ""}"><i style="height:${Math.max(2, Math.round((dist[i] / max) * 100))}%"></i><small>${i}</small><em>${Math.round(dist[i] * 100)}</em></div>`);
    return `<div class="bt-hist">${cols.join("")}</div>`;
  }
  function movesTable(moves: MoveStat[]): string {
    const tot = moves.reduce((a, m) => a + m.n, 0) || 1;
    return `<div class="bt-mv">${moves.map((m, i) => `<div class="${i === 0 ? "top" : ""}">${chip(m.c)}<i><u style="width:${Math.round(m.win * 100)}%"></u></i><b>${Math.round(m.win * 100)}%</b><small>${m.tricks.toFixed(1)} ${L("el", "tr")} · ${Math.round((m.n / tot) * 100)}% ${L("ziyaret", "visits")}</small></div>`).join("")}</div>`;
  }
  const metaLine = (r: { samples?: number; iters?: number; ms?: number }) => r.samples ? `<p class="bt-meta">${L(`${r.samples} olası dağıtım × ağaç araması · ${r.iters} oyun · ${r.ms} ms`, `${r.samples} sampled deals × tree search · ${r.iters} playouts · ${r.ms} ms`)}</p>` : "";
  function paintForecast(s: Seen) {
    const th = s.th;
    if (!th) {
      foreBody.innerHTML = `<p class="bt-p">${L("Botlar ihale derken ve kart atarken ne beklediklerini burada söyler.", "When a bot bids or plays, it says here what it expects.")}</p>`;
      return;
    }
    const who = esc(nameOf(th.s));
    let head = "";
    if (th.kind === "bid") head = `<b>${who}</b> ${th.bid ? L(`${th.bid} dedi`, `bid ${th.bid}`) : L("pas dedi", "passed")}`;
    else if (th.kind === "trump") head = `<b>${who}</b> ${L("kozu seçti", "named trump")}: ${th.trump !== undefined ? suitChip(th.trump) + " " + suitName(th.trump) : ""}`;
    else head = `<b>${who}</b> ${L("oynadı", "played")} ${th.card !== undefined ? chip(th.card) : ""}`;
    const quote = `<p class="bt-q">“${L(`${th.exp.toFixed(1)} el almayı bekliyorum`, `I expect to take ${th.exp.toFixed(1)} tricks`)}”</p>`;
    const pt = th.perTrump ? `<div class="bt-pt">${[0, 1, 2, 3].map((t) => `<span class="${t === th.trump ? "on" : ""}">${suitChip(t)}<b>${th.perTrump![t].toFixed(1)}</b></span>`).join("")}</div>` : "";
    const mv = th.moves && th.moves.length > 1 ? `<p class="bt-p">${L("Düşündüğü kartlar: eli alma şansı", "Cards it weighed: chance to take the trick")}</p>` + movesTable(th.moves) : "";
    const how = th.kind === "play"
      ? (s.watch ? "" : `<p class="bt-p">${L("Kartlarını göremezsin: bot da seninkileri görmüyor. Görünmeyen kartları olası her şekilde dağıtıp her dağıtımda oyunu sonuna kadar oynuyor.", "You can't see its cards, and it can't see yours: it deals the unseen cards every plausible way and plays each deal out.")}</p>`)
      : `<p class="bt-p">${L("Görünmeyen 39 kartı defalarca rastgele dağıtıp eli sonuna kadar oynadı; dağılım, kaç el aldığını gösteriyor.", "It dealt the 39 unseen cards at random many times and played the hand out; the chart shows how many tricks it took.")}</p>`;
    foreBody.innerHTML = `<div class="bt-th">${head}</div>${quote}${hist(th.dist, th.kind === "play" && th.s === s.bidder ? s.high : th.kind !== "play" ? th.bid || -1 : -1)}${pt}${mv}${metaLine(th)}${how}`;
  }
  function renderRead(s: Seen, r: Read) {
    const rank = (x: number) => ["2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K", "A"][x];
    const seats = [1, 2, 3].map((k) => (s.me + k) % 4);
    readEl.innerHTML = seats.map((q) => {
      const bidTxt = s.bidLog.filter((e) => e.s === q).map((e) => (e.b ? String(e.b) : L("pas", "pass"))).join(" → ");
      const cells = [0, 1, 3, 2].map((t) => {
        const cap = r.caps[q][t];
        const void_ = cap < 0;
        const len = r.len[q][t];
        return `<div class="bt-rc${void_ ? " void" : ""}${t === s.trump ? " koz" : ""}">${suitChip(t)}<b>${void_ ? "—" : len.toFixed(1)}</b><small>${void_ ? L("yok", "void") : cap < 12 ? "≤" + rank(cap) : r.hi[q][t] >= 0.95 ? L("büyük var", "honours") : ""}</small></div>`;
      }).join("");
      return `<div class="bt-rv" style="--c:${SEAT_COL[q]}"><div class="bt-rvh"><b>${esc(nameOf(q))}</b><span>${s.cnt[q]} ${L("kart", "cards")}${bidTxt ? " · " + L("ihale", "bids") + ": " + esc(bidTxt) : ""}</span><em>${L("güç", "strength")} ~${r.est[q].toFixed(1)}</em></div><div class="bt-rcs">${cells}</div></div>`;
    }).join("") + `<p class="bt-p">${L(`Sayılar: o renkte beklenen kart sayısı (${r.samples} ağırlıklı dağıtımdan). “Yok”: rengi izlemedi. “≤J”: yükseltmesi gerekirken küçük attı, ondan büyüğü yok. Güç: elin kabaca kaç el alacağı; ihaleler de hesaba katılır.`, `Numbers: expected cards in that suit (from ${r.samples} weighted deals). “Void”: didn't follow. “≤J”: had to beat but played low, so holds nothing higher. Strength: a rough trick count; bids count as evidence.`)}</p>`;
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
        const cls = who !== undefined ? "gone" : mine.has(c) ? "mine" : "";
        cells.push(`<i class="${cls}"${who !== undefined ? ` style="--c:${SEAT_COL[who]}" title="${esc(nameOf(who))}"` : ""}>${["2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K", "A"][r]}</i>`);
      }
      const left = 13 - [...by.keys()].filter((c) => suitOf(c) === t).length;
      return `<div class="bt-tr${t === s.trump ? " koz" : ""}">${suitChip(t)}<div>${cells.join("")}</div><b>${left}</b></div>`;
    }).join("");
    trackEl.innerHTML = `<div class="bt-track">${rows}</div><p class="bt-p">${L("Çerçeveli: senin kartın. Soluk: oynandı (alttaki renk kimin attığını gösterir). Sağdaki sayı: o renkten oyunda kalan.", "Framed: yours. Faded: played (the line shows who played it). Number: cards of that suit still out.")}</p>`;
  }
  function paintScores(s: Seen) {
    const head = `<tr><th></th>${[0, 1, 2, 3].map((q) => `<th style="color:${SEAT_COL[q]}">${esc(nameOf(q))}</th>`).join("")}</tr>`;
    let run = [0, 0, 0, 0];
    const rows = s.hist.map((hh, i) => {
      run = run.map((v, q) => v + hh.delta[q]);
      return `<tr><td>${i + 1} ${suitChip(hh.trump)}<small>${hh.bid}${hh.forced ? "*" : ""}</small></td>${run.map((v, q) => `<td class="${q === hh.bidder ? (hh.delta[q] > 0 ? "w" : "l") : ""}">${v}<small class="${hh.delta[q] < 0 ? "n" : ""}">${hh.delta[q] > 0 ? "+" : ""}${hh.delta[q]}</small></td>`).join("")}</tr>`;
    }).join("");
    scoreEl.innerHTML = `<table class="bt-st">${head}${rows || `<tr><td colspan="5" class="e">${L("Henüz el bitmedi", "No hand finished yet")}</td></tr>`}</table>` +
      `<p class="bt-p">${L(`${s.hands} elden sonra en yüksek puan kazanır. Satır başı: el, koz ve ihale; yeşil/kırmızı: ihaleyi alanın tutturup tutturamadığı.`, `After ${s.hands} hands the highest total wins. Row start: hand, trump and contract; green/red: whether the bidder made it.`)}</p>`;
  }
  function paintRules() {
    rulesEl.replaceChildren(
      h("div", { class: "bt-rules", html: L(
        `<p><b>İhaleli Batak</b>, 4 kişi, 52 kart, herkese 13. Oyun saatin tersine (sağa) döner.</p>
<ul><li><b>İhale:</b> dağıtanın sağındaki başlar. En az ${MIN_BID}, en çok 13; her ihale öncekini geçmeli. Pas diyen ihaleden çıkar. Üç kişi pas deyince en yüksek ihale kalır. Herkes pas derse ilk konuşan ${FORCED_BID} ile oynamak zorunda.</li>
<li><b>Koz:</b> ihaleyi alan kozu seçer ve ilk kartı o atar.</li>
<li><b>Renk izleme:</b> yerdeki rengi atmak zorunlu.</li>
<li><b>Yükseltme:</b> o renkte yerdeki en büyük karttan büyüğün varsa onu atmalısın (el kozlanmışsa gerekmez).</li>
<li><b>Kozlama:</b> o renk yoksa koz atmak zorunlu; yerde koz varsa ve büyüğün varsa büyüğünü atmalısın. Koz da yoksa istediğini at.</li>
<li><b>Koz kırılması:</b> bir elde koz oynanmadan kozla başlanamaz (elinde yalnız koz kalmadıysa).</li>
<li><b>Puan:</b> ihaleyi tutturan aldığı el kadar, tutturamayan ihale kadar eksi yazar. Diğerleri aldıkları el kadar yazar; hiç el alamayan “batar”: ihale kadar eksi.</li></ul>
<p class="bt-var">Yöreden yöreye değişen kurallarda en yaygın olanı seçtik. Bazı masalarda ihaleyi tutturan yalnız ihale kadar yazar, en az ihale 4 ya da 7'dir, ya da puanlar ×10 yazılır.</p>`,
        `<p><b>İhaleli Batak</b> (Turkish bidding whist): 4 players, 52 cards, 13 each. Play goes counter-clockwise (to the right).</p>
<ul><li><b>Bidding:</b> starts at the dealer's right. Bids run from ${MIN_BID} to 13 and must beat the last one; a pass is final. When three have passed, the highest bid wins. If all four pass, the first to speak must play ${FORCED_BID}.</li>
<li><b>Trump:</b> the winning bidder names trump (koz) and leads.</li>
<li><b>Follow suit</b> if you can.</li>
<li><b>Beat it:</b> if you can play higher than the highest card of the led suit, you must (not once the trick is trumped).</li>
<li><b>Trump when void:</b> out of the led suit you must trump, and overtrump a trump already played if you can. With no trump, play anything.</li>
<li><b>Breaking trump:</b> trump can't be led until a trump has been played, unless you hold only trumps.</li>
<li><b>Scoring:</b> a bidder who makes it scores the tricks taken; one who fails loses the bid. The others score their tricks; one who takes none goes “batak” and loses the bid.</li></ul>
<p class="bt-var">House rules vary; these are the most common. Some tables score only the bid for a made contract, use a minimum bid of 4 or 7, or multiply by 10.</p>`) }),
      h("div", { class: "bt-len" }, h("span", {}, L("Maç uzunluğu", "Match length")),
        segmented<string>([["5", L("5 el", "5 hands")], ["10", L("10 el", "10 hands")], ["15", L("15 el", "15 hands")]], String(length), (v) => {
          length = Number(v); save("batak.hands", length);
          if (!online || isHost) { match.hands = Math.max(length, match.history.length + (rd.phase === "over" ? 0 : 1)); publish(); }
        })));
  }

  // ----- sizes: cards follow the room on the screen
  let rowsN = 1;
  function size() {
    const w = playEl.clientWidth || col.clientWidth || 360;
    const land = col.classList.contains("k-land");
    // room below the goal line (if shown) down to the bottom of the window
    const fitH = (parseFloat(col.style.getPropertyValue("--fit")) || window.innerHeight) - Math.max(0, playEl.getBoundingClientRect().top - col.getBoundingClientRect().top);
    const n = 13;
    const fan = 34; // the fan's tilt spreads the outer cards a little
    // one fanned row when each card still shows enough of itself, otherwise two rows
    let cw = Math.min(land ? 74 : 92, Math.floor((w - 16 - fan) / (1 + (n - 1) * 0.5)));
    let rows = 1;
    if (!land && cw < 62) { rows = 2; cw = Math.min(78, Math.floor((w - 12) / (1 + 6 * 0.74))); }
    if (land) cw = Math.min(cw, Math.floor((fitH * 0.3) / 1.4));
    if (!land && rows === 1) cw = Math.min(cw, Math.max(52, Math.floor((fitH * 0.24) / 1.4)));
    cw = Math.max(40, cw);
    const ch = Math.round(cw * 1.4);
    const per = rows === 2 ? 7 : n;
    const step = Math.min(cw * (rows === 2 ? 0.96 : 0.86), (w - 16 - cw - (rows === 1 ? fan : 0)) / (per - 1));
    const handH = rows === 2 ? Math.round(ch * 1.6) + 16 : ch + 26;
    const tableH = land ? Math.max(180, fitH - handH - 8) : Math.max(270, Math.min(fitH - handH - 14, w * 1.08, 560));
    const tc = Math.round(Math.max(40, Math.min(84, Math.min(w * 0.9, tableH) * (land ? 0.17 : 0.18))));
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
