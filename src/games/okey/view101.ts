// 101 Okey: the same café table as Okey, with the melds going down on the felt. Your rack (21–22 tiles) at the
// bottom; the groups you make on it (tiles with a gap between) are the melds you open with. The rivals around the
// felt, each player's discards at the corner to their right, the pile and the indicator beside the melds.
import { h, segmented, esc } from "../../core/dom";
import { L } from "../../core/i18n";
import { partyPanel, type Party, type SeatInfo } from "../../core/party";
import type { Host } from "../../core/shell";
import { sfx } from "../../core/sfx";
import { okeyS } from "./sound";
import { bump, load, save } from "../../core/store";
import { bars, log } from "../../core/viz";
import { fit, howTo, side } from "../chess/kit";
import { think } from "../../core/ai";
import { botAct1, type Coach1, type View1 } from "./ai101";
import type { Level } from "./ai";
import { Clock, Tips, buzz, choiceRow, fly, holdUntil, immersive, rectOf, sheet, stats } from "./tablekit";
import { colorOf, kindOf, leftOf, numOf, type Tile } from "./engine";
import {
  NEED, NEED_PAIRS, PEN, act1, addTo, bestCover, bestOpening, book1, checkOpen, deal1, face1, isWild, leaders1, newMatch1, pairsOf,
  readMeld, readPair, sortTiles1, swapAt, usable, type Act1, type Ev1, type Match1, type OpenKind, type Phase1, type R1, type Read, type Res1, type TMeld,
} from "./engine101";
import { IC, SEAT_COL, chip, colorName, ic, kindName, tileEl, tileName } from "./ui";
import "./okey.css";
import "./okey101.css";

type Mode = "play" | "watch";
const ROW = 15, SLOTS = ROW * 2;
const SPEED = /[?&]hizli\b/.test(location.search) ? 0.04 : 1;

/** What one seat sees (also the online message for that seat). `v: "101"` tells guests which table this is. */
export interface Seen1 {
  v: "101"; to: number; me: number; d: number; round: number; hands: number; turn: number; phase: Phase1; ind: Tile; okey: number;
  pile: number; dis: Tile[][]; cnt: number[]; rack: Tile[]; table: TMeld[]; opened: OpenKind[]; openVal: number[]; pen: number[];
  taken: Tile; wasOpen: boolean; log: Ev1[]; tot: number[]; hist: Match1["history"]; res: Res1 | null; over: boolean; bots: boolean[]; first: number;
}
const REC = stats("okey101.stats", { played: 0, won: 0, hands: 0, handsWon: 0, opened: 0, okeyWins: 0, pairsWins: 0, direct: 0, bestHand: 0, streak: 0, bestStreak: 0 });

const IC1 = {
  open: ic(`<path d="M4 17h16"/><rect x="5" y="7" width="4" height="7" rx="1"/><rect x="10" y="7" width="4" height="7" rx="1"/><rect x="15" y="7" width="4" height="7" rx="1"/>`),
  undo: ic(`<path d="M9 14 4 9l5-5"/><path d="M4 9h10a6 6 0 0 1 0 12h-3"/>`),
};

export interface Variant {
  /** Reopens the game (an online room stays open). */
  remount(): void;
  /** Remembers the table and reopens; `restart`: the host of a live room restarts the match on the new table. */
  setVariant(v: "okey" | "101", restart: boolean): void;
  /** A guest follows the host's table for as long as the room lasts (null: back to the player's own choice). */
  roomVariant(v: "okey" | "101" | null): void;
  /** After a host's switch: restart the match once the guests are back. */
  resume(party: Party): void;
}

export function mount101(host: Host, vr: Variant): void {
  let mode: Mode = load<Mode>("okey.mode", "play");
  let level: Level = load<Level>("okey.level", "normal");
  let hands = load<number>("okey101.hands", 7);
  let timerSecs = load<number>("okey.timer", 0);
  let match: Match1 = newMatch1(0, hands);
  let rd: R1 = deal1(0, Math.random);
  let human = [true, false, false, false];
  let online = false, isHost = true, mySeat = 0;
  let cur: Seen1 | null = null;
  let epoch = 0, botT = 0, nextT = 0, dealNo = 0;
  let slots: Tile[] = new Array(SLOTS).fill(-1);
  let rackRound = -1;
  let sel: Tile = -1, fresh: Tile = -1, pendingSlot = -1, warnTile: Tile = -1, warnT = 0;
  let dragging = false;
  let revealShown = -1;
  let note = "", noteT = 0;
  let lastCoach: Coach1 | null = null;
  let dealAnim = false;
  immersive(host, "ok-on");

  // ----- DOM
  const oppEls = [0, 1, 2, 3].map(() => h("div", { class: "ok-opp" }));
  const cornerEls = [0, 1, 2, 3].map(() => h("div", { class: "ok-dp" }));
  const pileEl = h("button", { class: "ok-pile", type: "button", "aria-label": L("Ortadan taş çek", "Draw from the pile") });
  const indEl = h("div", { class: "ok-ind" });
  const meldsEl = h("div", { class: "o1-melds", role: "list", "aria-label": L("Masadaki perler", "Melds on the table") });
  const badge = h("span", { class: "o1-badge", "aria-hidden": "true" }, "101");
  const centerEl = h("div", { class: "ok-center o1-center" }, h("div", { class: "o1-stock" }, pileEl, indEl, badge), meldsEl);
  const msgEl = h("div", { class: "ok-msg", role: "status" });
  const table = h("div", { class: "ok-table o1-table" },
    cornerEls[2], oppEls[2], cornerEls[1],
    oppEls[3], centerEl, oppEls[1],
    cornerEls[3], msgEl, cornerEls[0]);
  ["tl", "top", "tr", "left", "mid", "right", "bl", "bot", "br"].forEach((a, i) => (table.children[i] as HTMLElement).style.gridArea = a);
  const rackEl = h("div", { class: "ok-rack o1-rack", role: "group", "aria-label": L("Istakan", "Your rack") });
  const clkEl = h("div", { class: "tb-clk", hidden: true }, h("i", {}));
  const rackWrap = h("div", { class: "ok-rackw" }, clkEl, rackEl);
  const btnSort = h("button", { class: "btn ok-b", type: "button", onclick: () => sortRack("run") }, L("Diz", "Arrange"));
  const btnPair = h("button", { class: "btn ok-b", type: "button", onclick: () => sortRack("pairs") }, L("Çift diz", "Pairs"));
  const btnOpen = h("button", { class: "btn ok-b o1-openb", type: "button", onclick: () => openSheet() }, L("Aç", "Open"));
  const btnUndo = h("button", { class: "btn ok-b", type: "button", onclick: () => send({ a: "undo" }) }, L("Geri koy", "Put back"));
  const btnDrop = h("button", { class: "btn ok-b pri", type: "button", onclick: () => { if (sel >= 0) tryDrop(sel); } }, L("At", "Discard"));
  const btnSet = h("button", { class: "btn ok-b ok-setb", type: "button", "aria-label": L("Masa ayarları", "Table settings"), html: IC.gear, onclick: () => settings.open() });
  const actsEl = h("div", { class: "ok-acts" }, btnSort, btnPair, btnOpen, btnUndo, h("span", { class: "ok-sp" }), btnSet, btnDrop);
  const revealEl = h("div", { class: "ok-end", hidden: true });
  const playEl = h("div", { class: "ok-play" }, table, rackWrap, actsEl, revealEl);
  const col = h("div", { class: "ok-col o1-col" }, playEl);
  const peek = h("button", { class: "ok-peek", hidden: true, onclick: () => { peek.hidden = true; revealEl.hidden = false; } }, L("Sonuç", "Result"));
  playEl.append(peek);
  const tips = new Tips(table, "okey101");
  const clock = new Clock((f, secs) => {
    clkEl.hidden = f < 0;
    clkEl.style.setProperty("--f", String(Math.max(0, f)));
    clkEl.classList.toggle("low", f >= 0 && secs <= 5);
  });
  host.onExit(() => { clock.stop(); clearTimeout(noteT); clearTimeout(warnT); });

  host.stage.append(col);
  howTo(col, "okey101", () => L("101: 21 taşla oynanır. Taşlarını perlere ayır (arada boşluk bırakılan her grup bir per); perlerinin toplamı 101'i bulunca “Aç”. Açınca masadaki perlere taş işleyebilirsin. Son taşını atan biter; el sonunda en az puan iyidir.",
    "101: played with 21 tiles. Group your tiles into melds (each group with a gap around it is a meld); when they add up to 101, “Open”. Once open you can add tiles to melds on the table. Throw your last tile to finish; the lowest score wins."), playEl);
  fit(host, col);
  col.addEventListener("click", (e) => { if ((e.target as HTMLElement).closest(".k-howx")) requestAnimationFrame(() => { size(); if (cur) guide(cur); }); });
  const sidePanel = side(host, col);

  // ----- controls (desktop and tablets)
  const newBtn = h("button", { class: "btn pri", "data-keep": true, onclick: () => newMatchNow() }, L("Yeni maç", "New match"));
  const modeSeg = segmented<Mode>([["play", L("Sen vs 3 bot", "You vs 3 bots")], ["watch", L("4 botu izle", "Watch 4 bots")]], mode, (m) => setMode(m));
  const levelSeg = segmented<Level>([["easy", L("Kolay", "Easy")], ["normal", L("Normal", "Normal")], ["hard", L("Zor", "Hard")]], level, (v) => setLevel(v));
  host.controls.append(modeSeg, levelSeg,
    h("button", { class: "btn", "data-keep": true, onclick: () => settings.open() }, L("Masa ayarları", "Table settings")), newBtn);
  sidePanel.buttons([]);
  function newMatchNow() { if (!online) solo(); else if (isHost) startMatch(); }
  function setMode(m: Mode) { mode = m; save("okey.mode", m); modeSeg.querySelectorAll("button").forEach((b) => b.classList.toggle("on", b.dataset.v === m)); if (!online) solo(); }
  function setLevel(v: Level) { level = v; save("okey.level", v); levelSeg.querySelectorAll("button").forEach((b) => b.classList.toggle("on", b.dataset.v === v)); }

  // ----- the settings sheet
  const settings = sheet(playEl, () => L("Masa ayarları", "Table settings"), () => paintSettings());
  function paintSettings() {
    const r = REC.get();
    const lock = online && !isHost;
    settings.body.replaceChildren(
      lock ? h("p", { class: "tb-rn" }, L("Çevrim içi odada oyunu ve maç ayarlarını oda sahibi seçer.", "In an online room the host picks the game and the match settings.")) : "",
      !lock ? choiceRow<"okey" | "101">(L("Oyun", "Game"), [["okey", L("Okey", "Okey")], ["101", L("101 Okey", "101 Okey")]], "101", (v) => { if (v !== "101") { settings.close(); vr.setVariant(v, online && isHost); } },
        L("Okey: 14 taş, hepsini dizen bitirir. 101: 21 taş, 101 puanla el açılır, masaya işlenir.", "Okey: 14 tiles, arrange them all to finish. 101: 21 tiles, open with 101 points, lay off on the table.")) : "",
      !online ? choiceRow<Mode>(L("Masa", "Table"), [["play", L("Sen + 3 bot", "You + 3 bots")], ["watch", L("4 botu izle", "Watch 4 bots")]], mode, (m) => { setMode(m); settings.close(); }) : "",
      !lock ? choiceRow<Level>(L("Bot seviyesi", "Bot level"), [["easy", L("Kolay", "Easy")], ["normal", L("Normal", "Normal")], ["hard", L("Zor", "Hard")]], level, (v) => setLevel(v),
        L("Zor botlar en yüksek açılışı arar, işlenecek her taşı işler, görmediği taşların yerini tahmin eder ve sağındakine işe yarayacak taşı vermez.", "Hard bots search for the best opening, lay off every tile they can, track where unseen tiles are and won't feed the next player.")) : "",
      !lock ? choiceRow<number>(L("Maç uzunluğu", "Match length"), [[5, L("5 el", "5 hands")], [7, L("7 el", "7 hands")], [11, L("11 el", "11 hands")]], hands, (v) => {
        hands = v; save("okey101.hands", v);
        if ((!online || isHost) && !match.history.length && rd.log.length <= 1) startMatch();
      }, L("Maç bu kadar el sürer; toplamı en düşük olan kazanır.", "The match lasts this many hands; the lowest total wins.")) : "",
      choiceRow<number>(L("Hamle süresi", "Turn timer"), [[0, L("Kapalı", "Off")], [60, L("60 sn", "60 s")], [35, L("35 sn", "35 s")]], timerSecs, (v) => { timerSecs = v; save("okey.timer", v); clock.stop(); syncClock(); },
        L("Süre dolarsa ortadan çekilir ya da cezasız bir taş atılır. Uygulama arka plandayken süre durur.", "When time runs out you draw from the pile or a penalty-free tile is thrown. The timer stops while the app is in the background.")),
      h("div", { class: "tb-row" }, h("span", { class: "tb-rl" }, L("101 rekorların", "Your 101 records")), recordsEl(r)),
      h("div", { class: "tb-acts" },
        !lock ? h("button", { class: "btn pri", type: "button", onclick: () => { settings.close(); newMatchNow(); } }, L("Yeni maç", "New match")) : "",
        h("button", { class: "btn", type: "button", onclick: () => { tips.reset(); save("howto.okey101", false); settings.close(); paint(); } }, L("İpuçlarını yeniden göster", "Show tips again")),
        h("button", { class: "btn", type: "button", onclick: () => { settings.close(); if (col.classList.contains("k-land")) document.documentElement.classList.add("tb-con"); col.closest(".game")?.querySelector(".sec.vs")?.scrollIntoView({ behavior: "smooth", block: "start" }); } }, L("Arkadaşlarınla oyna", "Play with friends"))));
  }
  function recordsEl(r: ReturnType<typeof REC.get>): HTMLElement {
    const pct = r.played ? Math.round((r.won / r.played) * 100) : 0;
    const cell = (v: string | number, t: string, hi = false) => h("div", { class: "tb-rec" + (hi ? " hi" : "") }, h("b", {}, String(v)), h("small", {}, t));
    return h("div", { class: "tb-recs" },
      cell(`${r.won}/${r.played}`, L("maç kazandın", "matches won"), true), cell(`%${pct}`, L("kazanma oranı", "win rate")),
      cell(r.handsWon, L("el bitirdin", "hands finished")), cell(r.hands ? `%${Math.round((r.opened / r.hands) * 100)}` : "–", L("el açtığın eller", "hands you opened")),
      cell(r.okeyWins, L("okey atarak", "throwing the okey")), cell(r.pairsWins, L("çiftle bitirdin", "pairs finishes")),
      cell(r.direct, L("elden bitirdin", "straight from the hand")), cell(r.bestHand ? String(r.bestHand) : "–", L("en iyi el puanı", "best hand score")),
      cell(r.bestStreak, L("en uzun seri", "best streak")));
  }

  // ----- the open / lay sheet: the groups on your rack, read as melds, with their points
  const openSh = sheet(playEl, () => (cur && cur.opened[cur.me] ? L("Per koy", "Lay melds") : L("El aç", "Open")), () => paintOpen());
  openSh.el.classList.add("o1-osh");

  // ----- console
  const openCon = host.section(L("El açma", "Opening"));
  const dangerEl = host.section(L("Atış tehlikesi", "Discard danger"));
  const rivalsEl = host.section(L("Rakipler ne topluyor", "What the rivals collect"));
  const scoreEl = host.section(L("Puan tablosu", "Score table"));
  const logEl = h("div", { class: "logbox" });
  host.section(L("El kaydı", "Hand log")).append(logEl);
  host.section(L("101 kuralları", "101 rules")).append(h("div", { class: "o1-rules", html: L(
    `<p><b>101 Okey</b>: 4 kişi, 106 taş. Eli başlatana 22, diğerlerine 21 taş; ortada 20 taş kalır. Sıra sağa döner.</p>
<ul><li><b>Okey:</b> göstergenin bir üstü (aynı renk; 13'ün üstü 1). Okey her taşın yerini tutar; iki sahte okey, okeyin kendisi olarak oynar.</li>
<li><b>Perler:</b> seri (aynı renk, ardışık en az 3 taş; 1 yalnız başta: 12-13-1 geçmez) ya da per (aynı sayı, farklı renk, 3 ya da 4 taş). Çift: iki aynı taş (okey her taşla çift olur).</li>
<li><b>El açmak:</b> bir elde toplamı en az ${NEED} olan perleri masaya indir (her taş sayısı kadar, okey yerini tuttuğu taş kadar) ya da en az ${NEED_PAIRS} çift indir.</li>
<li><b>Açtıktan sonra:</b> sıran geldikçe yeni per koy (çift açan yalnız çift), masadaki herkesin perine taş işle, masadaki okeyin yerini tutan gerçek taşı koyup okeyi al.</li>
<li><b>Yerden almak:</b> soldakinin attığı taşı alan onu aynı el masaya indirmek zorunda; istersen geri koyup desteden çekersin.</li>
<li><b>Bitirmek:</b> her el bir taş atılarak biter. Bütün taşlarını indirip son taşını atan biter. Hiç açmadan bir elde hepsini indirip biten <b>elden</b> bitirir (101 şartı aranmaz).</li>
<li><b>Ceza (+101):</b> okey atmak; masadaki bir pere işlenebilecek taşı atmak. Bitiren son atış hariç.</li>
<li><b>El puanı</b> (az olan iyi): biten −101. Okey atarak, çift açmış olarak ya da elden bitirirse her biri ×2. Açmayan 202 × aynı çarpan; açanlar elinde kalan taşların sayılarının toplamı × çarpan (çift açan bir kez daha ×2). Elde kalan her okey +101.</li>
<li><b>Deste biterse:</b> kimse açmadıysa yalnız cezalar yazılır; açan olduysa açmayanlar 202, açanlar elinde kalanları yazar.</li>
<li><b>Maç:</b> seçtiğin kadar el (5, 7 ya da 11); toplamı en düşük olan kazanır.</li></ul>
<p class="o1-var">Kurallar masadan masaya değişir; en yaygın olanları seçtik. Bazı masalarda 12-13-1 serisi geçer, 150 ile açana ödül (“siler”) verilir ya da dört oyuncu da çift açarsa el iptal edilir: bunlar burada yok.</p>`,
    `<p><b>101 Okey</b>: 4 players, 106 tiles. The starter gets 22 tiles, the others 21; 20 stay in the pile. Play passes to the right.</p>
<ul><li><b>Okey:</b> one above the indicator in its colour (after 13 comes 1). The okey stands for any tile; the two false jokers play as the okey's face.</li>
<li><b>Melds:</b> a run (one colour, 3 or more in a row; 1 only low: 12-13-1 doesn't count) or a set (one number, different colours, 3 or 4 tiles). A pair: two identical tiles (an okey pairs with anything).</li>
<li><b>Opening:</b> in one turn, lay melds worth at least ${NEED} (each tile counts its number, an okey the tile it stands for), or lay at least ${NEED_PAIRS} pairs.</li>
<li><b>After opening:</b> on your turns lay new melds (pairs only after a pairs opening), add tiles to anyone's meld on the table, or put down the real tile an okey stands for and take the okey.</li>
<li><b>Taking a discard:</b> a tile taken from your left must go on the table the same turn; you may put it back and draw from the pile instead.</li>
<li><b>Finishing:</b> every turn ends with a discard. Lay all your tiles and throw the last one to finish. Laying everything in one turn without having opened finishes <b>straight from the hand</b> (the 101 minimum doesn't apply).</li>
<li><b>Penalties (+101):</b> throwing an okey; throwing a tile that could be added to a meld on the table. The finishing throw is exempt.</li>
<li><b>Hand score</b> (lower is better): the finisher −101, ×2 each for throwing the okey last, having opened with pairs, or finishing straight from the hand. Players who never opened score 202 × the same multiplier; the others the numbers left in their rack × the multiplier (×2 again after a pairs opening). Each okey still held +101.</li>
<li><b>Pile runs out:</b> if nobody opened only the penalties count; otherwise unopened players score 202 and the others their tiles left.</li>
<li><b>Match:</b> as many hands as you chose (5, 7 or 11); the lowest total wins.</li></ul>
<p class="o1-var">Rules vary from table to table; we chose the most common ones. Some tables allow 12-13-1, reward a 150-point opening ("siler") or cancel the hand when all four open with pairs: not here.</p>`) }));
  for (const el of [openCon, dangerEl, scoreEl]) el.closest(".sec")!.classList.add("keep");

  // ----- party
  const hooks = {
    start(seats: SeatInfo[], me: number, hostSide: boolean) {
      online = true; isHost = hostSide; mySeat = me;
      human = seats.map((s) => s.human && (s.on || s.seat === me));
      newBtn.style.display = isHost ? "" : "none";
      logEl.replaceChildren();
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
      const s = d as Seen1;
      if (!s || s.to !== mySeat || isHost) return;
      // the host plays plain Okey: switch tables
      if (s.v !== "101") { vr.roomVariant("okey"); vr.remount(); return; }
      receive(s);
    },
    exit() { online = false; isHost = true; mySeat = 0; newBtn.style.display = ""; vr.roomVariant(null); if (load<string>("okey.variant", "okey") !== "101") { vr.remount(); return; } solo(); },
  };
  const party = partyPanel(host, "okey", hooks, {
    intro: () => L("Dört kişiye kadar: bir oda kur, kodu gönder. Oda sahibi hangi oyunun (Okey ya da 101) oynanacağını seçer. Boş koltuklara botlar oturur, bağlantısı kopanın yerine de bot oynar. Masayı oda sahibinin tarayıcısı yönetir; her oyuncuya yalnız kendi ıstakası gönderilir, ama mesajlar herkese açık bir aktarıcıdan geçtiği için meraklı biri trafiği okuyabilir.",
      "Up to four players: open a room and send the code. The host picks the game (Okey or 101). Bots take the empty seats and stand in for anyone who drops out. The host's browser runs the table; each player is sent only their own rack, but the messages pass through a public relay, so a determined player could read the traffic."),
  });
  vr.resume(party);
  const resend = window.setInterval(() => { if (online && isHost && party.active) publish(true); }, 3000);
  host.onExit(() => { clearInterval(resend); clearTimeout(botT); clearTimeout(nextT); });

  function readAct(d: unknown): Act1 | null {
    const o = d as { a?: string; t?: number; m?: number; melds?: unknown; tiles?: unknown; end?: string } | null;
    if (!o || typeof o.a !== "string") return null;
    const tileList = (x: unknown): Tile[] | null => Array.isArray(x) && x.length <= 22 && x.every((t) => Number.isInteger(t) && t >= 0 && t < 106) ? x as Tile[] : null;
    if (o.a === "pile" || o.a === "left" || o.a === "undo") return { a: o.a };
    if (o.a === "drop" && Number.isInteger(o.t)) return { a: "drop", t: o.t! };
    if ((o.a === "add" || o.a === "swap") && Number.isInteger(o.t) && Number.isInteger(o.m)) return o.a === "add" ? { a: "add", t: o.t!, m: o.m!, end: o.end === "lo" || o.end === "hi" ? o.end : undefined } : { a: "swap", t: o.t!, m: o.m! };
    if (o.a === "meld") { const t = tileList(o.tiles); return t ? { a: "meld", tiles: t } : null; }
    if (o.a === "open" && Array.isArray(o.melds) && o.melds.length <= 11) {
      const ms = o.melds.map(tileList);
      return ms.every(Boolean) ? { a: "open", melds: ms as Tile[][] } : null;
    }
    return null;
  }

  // ----- host / solo
  const viewSeat = () => (online ? mySeat : 0);
  const watching = () => !online && mode === "watch";
  function solo() {
    online = false; isHost = true; mySeat = 0;
    human = [mode === "play", false, false, false];
    logEl.replaceChildren();
    startMatch();
  }
  function startMatch() {
    match = newMatch1(Math.floor(Math.random() * 4), hands);
    startRound();
  }
  function startRound() {
    epoch++;
    clearTimeout(botT); clearTimeout(nextT);
    rd = deal1(match.first, Math.random);
    dealNo++;
    revealEl.hidden = true;
    note = "";
    log(logEl, `<b>${L("El", "Hand")} ${match.round}/${match.hands}</b> · ${L("gösterge", "indicator")} ${tileName(rd.indicator, -9)} → okey ${kindName(rd.okey, -9)}`);
    publish();
    schedule();
  }
  function seen(s: number): Seen1 {
    return {
      v: "101", to: s, me: s, d: dealNo, round: match.round, hands: match.hands, turn: rd.turn, phase: rd.phase, ind: rd.indicator, okey: rd.okey,
      pile: rd.pile.length, dis: rd.discards, cnt: rd.racks.map((r) => r.length), rack: rd.racks[s], table: rd.table, opened: rd.opened,
      openVal: rd.openVal, pen: rd.pen, taken: rd.turn === s ? rd.taken : -1, wasOpen: rd.wasOpen, log: rd.log, tot: match.totals, hist: match.history,
      res: rd.result, over: match.history.length >= match.hands && rd.phase === "over", bots: human.map((x) => !x), first: rd.first,
    };
  }
  function publish(quiet = false) {
    if (online && isHost) for (let s = 1; s < 4; s++) if (human[s]) party.sendState(seen(s));
    if (!quiet) receive(JSON.parse(JSON.stringify(seen(viewSeat()))) as Seen1);
  }
  function hostAct(s: number, x: Act1): string {
    const err = act1(rd, s, x);
    if (err) return err;
    if (rd.phase === "over") {
      const ended = book1(match, rd);
      if (ended && !online && mode === "play") bump("okey", leaders1(match.totals).includes(0) ? "w" : "l");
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
      const over = match.history.length >= match.hands;
      clearTimeout(nextT);
      if (watching()) nextT = window.setTimeout(() => { if (ep === epoch && !host.closed) over ? startMatch() : startRound(); }, (over ? 8000 : 6000) * Math.max(SPEED, 0.5));
      return;
    }
    const s = rd.turn;
    if (human[s]) return;
    const ep = epoch;
    const last = rd.log[rd.log.length - 1];
    const laying = rd.phase === "play" && last && last.s === s && (last.t === "open" || last.t === "meld" || last.t === "add" || last.t === "swap");
    const delay = rd.phase === "draw" ? 650 : laying ? 520 : 800;
    botT = window.setTimeout(() => {
      if (ep !== epoch || host.closed || !isHost || rd.turn !== s || human[s]) return;
      const at = rd.log.length;
      think<Act1>("okey.bot101", { r: rd, s, level }).promise.then((a) => {
        if (ep !== epoch || host.closed || !isHost || rd.turn !== s || human[s] || rd.log.length !== at) return;
        if (hostAct(s, a)) {
          const b = botAct1(rd, s, level);
          if (hostAct(s, b)) {
            // never stall the table: throw something
            const t = rd.racks[s].find((x) => x !== rd.taken && !isWild(x, rd.okey)) ?? rd.racks[s][0];
            if (rd.taken >= 0 && rd.racks[s].includes(rd.taken)) hostAct(s, { a: "undo" });
            else hostAct(s, rd.phase === "draw" ? { a: "pile" } : { a: "drop", t });
          }
        }
      }).catch(() => {});
    }, (watching() ? delay * 0.7 : delay) * SPEED);
  }

  /** The log line only (no sound), for a burst of events. */
  function narrateLog(e: Ev1, s: Seen1) {
    const who = nameOf(e.s), ok = s.okey;
    if (e.t === "open") log(logEl, `<b>${esc(who)}</b> ${e.kind === "pairs" ? L(`çift açtı: ${e.value} çift`, `opened with ${e.value} pairs`) : L(`el açtı: ${e.value} puan`, `opened with ${e.value} points`)}`);
    else if (e.t === "drop" && e.pen) log(logEl, `<b>${esc(who)}</b> ${L("attı", "threw")} ${chip(kindOf(e.k), ok)} · <span class="o1-pen">+101</span>`);
    else if (e.t === "end") log(logEl, `<b>${esc(who)} ${L("bitirdi", "finished")}</b>`);
  }
  /** Sounds and the log line for an event (on every screen). */
  function narrate(e: Ev1, s: Seen1, quiet = false) {
    const who = nameOf(e.s);
    if (quiet) { narrateLog(e, s); return; }
    const ok = s.okey;
    const rs = (e.s - s.me + 4) % 4;
    const meldChips = (id: number) => { const m = s.table.find((q) => q.id === id); return m ? m.tiles.map((t) => chip(kindOf(t), ok)).join("") : ""; };
    if (e.t === "pile") okeyS.draw(rs);
    else if (e.t === "take") { okeyS.take(rs); log(logEl, `<b>${esc(who)}</b> ${L("soldaki taşı aldı", "took the left discard")}: ${chip(kindOf(e.k), ok)}`); }
    else if (e.t === "undo") { okeyS.discard(rs); log(logEl, `<b>${esc(who)}</b> ${L("aldığı taşı geri koydu", "put the taken tile back")}`); }
    else if (e.t === "open") {
      okeyS.show(rs); setTimeout(() => okeyS.sort(), 160);
      log(logEl, `<b>${esc(who)}</b> ${e.kind === "pairs" ? L(`çift açtı: ${e.value} çift`, `opened with ${e.value} pairs`) : L(`el açtı: ${e.value} puan`, `opened with ${e.value} points`)}`);
    }
    else if (e.t === "meld") { okeyS.discard(rs); log(logEl, `<b>${esc(who)}</b> ${L("per koydu", "laid")} ${meldChips(e.id)}`); }
    else if (e.t === "add") { okeyS.discard(rs); log(logEl, `<b>${esc(who)}</b> ${L("işledi", "laid off")} ${chip(kindOf(e.k), ok)}`); }
    else if (e.t === "swap") { okeyS.take(rs); log(logEl, `<b>${esc(who)}</b> ${L("masadaki okeyi aldı, yerine", "took the okey off the table for")} ${chip(kindOf(e.k), ok)}`); }
    else if (e.t === "drop") {
      okeyS.discard(rs);
      log(logEl, `<b>${esc(who)}</b> ${L("attı", "threw")} ${chip(kindOf(e.k), ok)}${e.pen ? ` · <span class="o1-pen">${e.pen === "okey" ? L("okey attı: +101 ceza", "threw an okey: +101") : L("işlenebilir taş: +101 ceza", "a tile that fit the table: +101")}</span>` : ""}`);
      if (e.pen) { sfx.lose(); if (rs === 0) buzz(30); }
    }
    else if (e.t === "end") { okeyS.finish(rs); log(logEl, `<b>${esc(who)} ${L("bitirdi", "finished")}</b>`); }
  }

  // ----- sending
  function send(x: Act1): string {
    if (!cur || watching()) return "watch";
    if (x.a === "pile" || x.a === "left") tips.done("draw");
    if (x.a === "open") tips.done("open");
    if (x.a === "add" || x.a === "swap") tips.done("layoff");
    if (!online || isHost) {
      const err = hostAct(viewSeat(), x);
      if (err) flash(err);
      return err;
    }
    party.sendInput(x);
    return "";
  }
  function tryDrop(t: Tile) {
    if (!myPlay() || !cur) return;
    if (cur.taken >= 0 && cur.rack.includes(cur.taken)) { flash("mustuse"); return; }
    const last = cur.rack.length === 1;
    const pen = !last && (isWild(t, cur.okey) || usable(cur.table, t, cur.okey));
    if (pen && warnTile !== t) {
      warnTile = t;
      clearTimeout(warnT);
      warnT = window.setTimeout(() => { warnTile = -1; }, 5000);
      say(isWild(t, cur.okey) ? L("Okeyi atarsan 101 ceza yazılır. Yine de atmak için bir daha bas.", "Throwing an okey costs 101. Press again to throw it anyway.")
        : L("Bu taş masadaki bir pere işlenebilir: atarsan 101 ceza. Yine de atmak için bir daha bas.", "This tile fits a meld on the table: throwing it costs 101. Press again to throw it anyway."), true);
      return;
    }
    warnTile = -1;
    tips.done("throw");
    send({ a: "drop", t });
  }
  function say(text: string, bad = false) {
    note = text;
    msgEl.classList.toggle("bad", bad);
    paintMsg();
    clearTimeout(noteT);
    noteT = window.setTimeout(() => { note = ""; paintMsg(); }, 3400);
  }
  function flash(err: string) {
    const msg: Record<string, string> = {
      phase: L("Önce taş çek ya da al.", "Draw or take a tile first."),
      turn: L("Sıra sende değil.", "It isn't your turn."),
      noleft: L("Solunda atılmış taş yok.", "Nothing to take on your left."),
      mustuse: L("Soldan aldığın taşı bu el masaya koymalısın (ya da “Geri koy”).", "The tile you took must go on the table this turn (or “Put back”)."),
      under101: L(`Perlerinin toplamı ${NEED}'i bulmuyor.`, `Your melds don't add up to ${NEED}.`),
      fewpairs: L(`Çift açmak için en az ${NEED_PAIRS} çift gerek.`, `Opening with pairs needs ${NEED_PAIRS} pairs.`),
      badmeld: L("Bu grup per değil.", "That group isn't a meld."),
      keepone: L("Atmak için elinde bir taş kalmalı.", "Keep one tile to throw."),
      notopen: L("Önce el açmalısın.", "Open first."),
      noadd: L("Bu taş o pere işlenmiyor.", "That tile doesn't fit that meld."),
      noswap: L("Bu taş o perdeki okeyin yerini tutmuyor.", "That tile doesn't replace the okey in that meld."),
      empty: L("Açmak için taşlarını gruplar halinde diz.", "Group your tiles to open."),
    };
    const m = msg[err];
    if (m) { sfx.lose(); say(m, true); }
  }

  let lastLogLen = 0;
  function receive(s: Seen1) {
    const prev = cur;
    cur = s;
    const newDeal = !prev || prev.d !== s.d;
    if (newDeal) lastLogLen = 0;
    if (online && !isHost && newDeal) log(logEl, `<b>${L("El", "Hand")} ${s.round}/${s.hands}</b> · okey ${kindName(s.okey, -9)}`);
    const burst = s.log.length - lastLogLen > 4; // a reconnect or a new view: log it, don't play it
    for (let i = lastLogLen; i < s.log.length; i++) narrate(s.log[i], s, burst);
    lastLogLen = s.log.length;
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
      setTimeout(() => { if (cur?.d === s.d && cur.phase === "over") reveal(); }, 1300);
    }
    if (s.phase !== "over") revealEl.hidden = true;
    if (openSh.isOpen) paintOpen();
    syncClock();
    guide(s);
  }
  function record(s: Seen1) {
    const r = s.res!;
    const win = r.winner === s.me;
    const row = r.rows[s.me];
    const c0 = REC.get();
    REC.add({ hands: 1, handsWon: win ? 1 : 0, opened: s.opened[s.me] ? 1 : 0, okeyWins: win && r.okeyFin ? 1 : 0, pairsWins: win && r.pairsFin ? 1 : 0, direct: win && r.direct ? 1 : 0 });
    if (row.total < c0.bestHand) REC.set({ bestHand: row.total });
    if (s.over) {
      const won = leaders1(s.tot).includes(s.me);
      const streak = won ? c0.streak + 1 : 0;
      REC.add({ played: 1, won: won ? 1 : 0 });
      REC.set({ streak, bestStreak: Math.max(c0.bestStreak, streak) });
    }
  }

  // ----- motion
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
  function around(r: DOMRect | null, scale = 0.7): DOMRect | null {
    if (!r) return null;
    const ref = rectOf(pileEl.querySelector(".ok-stack > :last-child"));
    const w = (ref?.width ?? 30) * scale, hh = (ref?.height ?? 40) * scale;
    return new DOMRect(r.left + r.width / 2 - w / 2, r.top + r.height / 2 - hh / 2, w, hh);
  }
  function animate(prev: Seen1, s: Seen1, snap: Snap) {
    const evs = s.log.slice(prev.log.length);
    if (evs.length > 3) return;
    const newTile = s.rack.find((t) => !prev.rack.includes(t));
    const prevTable = new Set(prev.table.flatMap((m) => m.tiles));
    for (const e of evs) {
      const r = rel(e.s);
      if (e.t === "pile" || e.t === "take") {
        const from = e.t === "pile" ? snap.pile : snap.corner[rel((e.s + 3) % 4)];
        if (r === 0 && !watching() && newTile !== undefined) {
          const dst = rackEl.querySelector<HTMLElement>(`.ok-t[data-t="${newTile}"]`);
          holdUntil(dst, fly(tileEl(e.t === "take" ? e.k : newTile, s.okey), from, rectOf(dst), { ms: 420, rot0: e.t === "pile" ? -6 : 0 }));
        } else void fly(tileEl(e.t === "take" ? e.k : -1, s.okey), from, around(snap.opp[r]), { ms: 420 });
      } else if (e.t === "drop") {
        const from = r === 0 ? snap.tiles.get(e.k) ?? around(snap.opp[0]) : around(snap.opp[r]);
        const dst = cornerEls[r].querySelector<HTMLElement>(".ok-dpst .top");
        holdUntil(dst, fly(tileEl(e.k, s.okey), from ?? null, rectOf(dst), { ms: 380, rot0: r === 0 ? 0 : 8 }));
      } else if (e.t === "open" || e.t === "meld" || e.t === "add" || e.t === "swap") {
        // new tiles on the felt glide in from the rack (mine) or the player's seat
        let i = 0;
        for (const m of s.table) for (const t of m.tiles) {
          if (prevTable.has(t)) continue;
          const dst = meldsEl.querySelector<HTMLElement>(`.ok-t[data-t="${t}"]`);
          const from = snap.tiles.get(t) ?? around(snap.opp[r]);
          holdUntil(dst, fly(tileEl(t, s.okey), from, rectOf(dst), { ms: 420, delay: i++ * 45, arc: -10 }));
          prevTable.add(t);
        }
        if (e.t === "swap" && r === 0) {
          const dst = rackEl.querySelector<HTMLElement>(`.ok-t[data-t="${e.okey}"]`);
          if (dst) { dst.classList.add("o1-got"); setTimeout(() => dst.classList.remove("o1-got"), 900); }
        }
      }
    }
  }

  // ----- the turn timer
  function syncClock() {
    const s = cur;
    if (!s || !timerSecs || watching() || s.phase === "over" || s.turn !== s.me || !revealEl.hidden) { clock.stop(); return; }
    const key = `${s.d}:${s.log.length}:${s.phase}`;
    clock.run(key, timerSecs, () => {
      if (!cur || cur.turn !== cur.me) return;
      if (cur.phase === "draw") { send({ a: "pile" }); return; }
      if (cur.taken >= 0 && cur.rack.includes(cur.taken)) { send({ a: "undo" }); return; }
      const safe = cur.rack.filter((t) => cur!.rack.length === 1 || (!isWild(t, cur!.okey) && !usable(cur!.table, t, cur!.okey)));
      const t = lastCoach?.step?.a === "drop" && cur.rack.includes(lastCoach.step.t) ? lastCoach.step.t : fresh >= 0 && safe.includes(fresh) ? fresh : safe[0] ?? cur.rack[0];
      send({ a: "drop", t });
    });
  }

  // ----- first-time tips
  function guide(s: Seen1) {
    if (watching() || s.phase === "over" || !s.rack.length || (col.querySelector(".k-how") && !col.classList.contains("k-land")) || openSh.isOpen) { tips.hide(); return; }
    const op = s.opened[s.me];
    if (s.turn !== s.me) {
      if (!tips.seen("arrange")) tips.show("arrange", L("Taşlarını gruplar halinde diz: boşlukla ayrılan her grup bir per sayılır. “Diz” en yüksek açılışı senin için kurar.", "Group your tiles: each group with a gap around it counts as a meld. “Arrange” builds your best opening for you."));
      else tips.hide();
      return;
    }
    if (s.phase === "draw") {
      if (leftTopSeen(s) >= 0) tips.show("take", L("Soldakinin attığı taşı alırsan onu bu el masaya koymak zorundasın (açılışında ya da bir perde). Yoksa ortadan çek.", "If you take your left neighbour's discard you must lay it this turn (in your opening or a meld). Otherwise draw from the pile."));
      else tips.show("draw", L("Sıra sende: ortadaki desteye dokunup taş çek.", "Your turn: tap the pile to draw."));
      return;
    }
    if (!op && groupInfo(s).value >= NEED) { tips.show("open", L(`Dizdiğin perler ${NEED}'i geçiyor: “Aç”a bas, perlerini ve toplamını gör, onayla.`, `Your groups reach ${NEED}: press “Open” to see your melds and their total, then confirm.`)); return; }
    if (op && lastCoach?.layoffs.length) { tips.show("layoff", L("Masadaki perlere taş işleyebilirsin: taşı seç, parlayan pere dokun ya da taşı üstüne sürükle.", "You can add tiles to melds on the table: pick a tile, then tap a glowing meld or drag the tile onto it.")); return; }
    tips.show("throw", L("Bir taş at: taşa dokun, sonra sağ alttaki AT alanına dokun ya da taşı oraya sürükle. Masaya işlenebilecek taşı ya da okeyi atmak 101 ceza.", "Throw a tile: tap it, then tap THROW at the bottom right or drag it there. Throwing an okey or a tile that fits the table costs 101."));
  }
  const leftTopSeen = (s: Seen1): Tile => { const d = s.dis[leftOf(s.me)]; return d.length ? d[d.length - 1] : -1; };

  // ----- the rack
  function syncRack(s: Seen1) {
    if (rackRound !== s.d || (watching() && !dragging)) {
      rackRound = s.d;
      slots = new Array(SLOTS).fill(-1);
      sel = -1; fresh = -1;
      layout(s.rack, "run", s.okey, !s.opened[s.me]);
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
        for (let i = last + 2; i < SLOTS; i++) if (slots[i] < 0) { at = i; break; }
        if (at < 0) for (let i = last + 1; i < SLOTS; i++) if (slots[i] < 0) { at = i; break; }
        if (at < 0) at = slots.indexOf(-1);
      }
      slots[at] = t;
      fresh = t;
    }
    pendingSlot = -1;
  }
  /** Groups with a gap between; the opening's melds (or the fullest arrangement once open) first. */
  function layout(tiles: Tile[], how: "run" | "pairs", okey: number, forValue: boolean) {
    let groups: Tile[][], rest: Tile[];
    if (how === "run") { const a = forValue ? bestOpening(tiles, okey) : bestCover(tiles, okey); groups = a.melds; rest = a.rest; }
    else { const a = pairsOf(tiles, okey); groups = a.pairs; rest = a.rest; }
    // leftovers by colour (the solver left no meld in them, so a colour group never reads as one by accident)
    const restGroups: Tile[][] = [];
    for (const t of sortTiles1(rest, okey)) {
      const g = restGroups[restGroups.length - 1];
      const f = face1(t, okey), pf = g ? face1(g[g.length - 1], okey) : -9;
      if (g && how === "run" && f >= 0 && pf >= 0 && colorOf(f) === colorOf(pf)) g.push(t);
      else if (g && how === "pairs" && f >= 0 && pf >= 0 && colorOf(f) === colorOf(pf)) g.push(t);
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
    for (const g of restGroups) ok = put(g, true) && ok;
    if (!ok || out.filter((t) => t >= 0).length !== tiles.length) {
      // not enough room for every gap: melds keep their gaps, the rest packs tight
      out.fill(-1); row = 0; x = 0; ok = true;
      for (const g of groups) ok = put(g, true) && ok;
      for (const t of restGroups.flat()) ok = put([t], false) && ok;
      if (!ok || out.filter((t) => t >= 0).length !== tiles.length) { out.fill(-1); [...groups.flat(), ...restGroups.flat()].forEach((t, i) => (out[i] = t)); }
    }
    slots = out;
  }
  function sortRack(how: "run" | "pairs") {
    if (!cur) return;
    tips.done("arrange");
    layout(cur.rack, how, cur.okey, !cur.opened[cur.me]);
    okeyS.sort();
    paint();
  }
  function moveTo(t: Tile, idx: number) {
    const from = slots.indexOf(t);
    if (from < 0 || from === idx) return;
    slots[from] = -1;
    if (slots[idx] >= 0) {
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
  /** The groups on the rack: runs of neighbouring slots on one shelf. */
  function rackGroups(): Tile[][] {
    const out: Tile[][] = [];
    for (let r = 0; r < 2; r++) {
      let g: Tile[] = [];
      for (let i = 0; i < ROW; i++) {
        const t = slots[r * ROW + i];
        if (t >= 0) g.push(t); else { if (g.length) out.push(g); g = []; }
      }
      if (g.length) out.push(g);
    }
    return out;
  }
  interface GInfo { groups: Tile[][]; reads: (Read | null)[]; value: number; melds: Tile[][]; pairs: Tile[][]; kind: "run" | "pairs" }
  /** How the groups on the rack read: melds and their value, pairs, and which kind an opening would be. */
  function groupInfo(s: Seen1): GInfo {
    const groups = rackGroups();
    const op = s.opened[s.me];
    const reads = groups.map((g) => (g.length === 2 ? readPair(g, s.okey) : g.length >= 3 ? readMeld(g, s.okey) : null));
    const melds = groups.filter((g, i) => g.length >= 3 && reads[i]);
    const pairs = groups.filter((g, i) => g.length === 2 && reads[i]);
    const value = melds.reduce((a, g) => a + readMeld(g, s.okey)!.value, 0);
    const kind: "run" | "pairs" = op === "pairs" ? "pairs" : op === "run" ? "run" : value >= NEED || pairs.length < NEED_PAIRS || melds.length * 3 > pairs.length * 2 + 2 ? "run" : "pairs";
    return { groups, reads, value, melds, pairs, kind };
  }

  // ----- the open / lay sheet
  function paintOpen() {
    const s = cur;
    if (!s) return;
    const g = groupInfo(s);
    const op = s.opened[s.me];
    const kind = g.kind;
    const use = kind === "pairs" ? g.pairs : g.melds;
    const left = s.rack.length - use.flat().length;
    const canAct = myPlay();
    const mini = (ts: Tile[], bad = false) => h("span", { class: "o1-pg" + (bad ? " bad" : "") }, ...ts.map((t) => tileEl(t, s.okey, "mini")));
    const rows = g.groups.map((grp, i) => {
      const rd0 = g.reads[i];
      const isMeld = kind === "run" ? grp.length >= 3 && !!rd0 : grp.length === 2 && !!rd0;
      const label = isMeld ? (kind === "run" ? `${rd0!.value}` : L("çift", "pair")) : grp.length === 1 ? L("tek", "single") : L("per değil", "not a meld");
      return h("div", { class: "o1-prow" + (isMeld ? "" : " o1-off") }, mini(grp, !isMeld), h("b", {}, label), isMeld && kind === "run" ? h("small", {}, rd0!.type === "run" ? L("seri", "run") : L("per", "set")) : "");
    });
    let verdict = "", ok = false;
    const check = !op ? checkOpen(s.rack, s.okey, use) : null;
    if (!op) {
      if (check && check.ok) { ok = true; verdict = left === 1 ? L("Her şey iniyor: son taşı atınca elden bitersin!", "Everything goes down: throw the last tile to finish straight from the hand!") : kind === "pairs" ? L(`${use.length} çift: açabilirsin. Çift açınca elde kalan taşların cezası iki kat yazılır.`, `${use.length} pairs: you can open. After a pairs opening, tiles left in your rack count double.`) : L(`${g.value} puan: açabilirsin.`, `${g.value} points: you can open.`); }
      else {
        const err = check && !check.ok ? check.err : "";
        verdict = err === "keepone" ? L("Atmak için elinde bir taş kalmalı: bir taşı gruptan ayır.", "Keep one tile back to throw: move one out of a group.")
          : kind === "pairs" ? L(`${use.length}/${NEED_PAIRS} çift. Açmak için ${NEED_PAIRS} çift gerek.`, `${use.length}/${NEED_PAIRS} pairs. Opening needs ${NEED_PAIRS}.`)
          : L(`${g.value}/${NEED} puan. Açmak için ${NEED - g.value} puan daha gerek.`, `${g.value}/${NEED} points. ${NEED - g.value} more to open.`);
      }
    } else {
      ok = use.length > 0 && left >= 1;
      verdict = !use.length ? (op === "pairs" ? L("Istakanda yeni çift yok. Çift açtığın için yalnız çift koyabilir, masadaki perlere işleyebilirsin.", "No new pair on your rack. Having opened with pairs you lay pairs only, and can add to melds on the table.") : L("Istakanda yeni per yok. Taşları tek tek masadaki perlere işleyebilirsin.", "No new meld on your rack. You can still add single tiles to melds on the table."))
        : left < 1 ? L("Atmak için elinde bir taş kalmalı.", "Keep one tile to throw.") : L(`${use.length} per masaya iner.`, `${use.length} meld${use.length > 1 ? "s" : ""} go${use.length > 1 ? "" : "es"} down.`);
    }
    const bo = bestOpening(s.rack, s.okey);
    const canBetter = !op && bo.value > g.value && (bo.value >= NEED || g.value < NEED);
    const pp = pairsOf(s.rack, s.okey);
    openSh.body.replaceChildren(
      h("div", { class: "o1-plist" }, ...(rows.length ? rows : [h("p", { class: "tb-rn" }, L("Istakan boş.", "Your rack is empty."))])),
      h("p", { class: "o1-verdict" + (ok ? " ok" : "") }, verdict),
      !op ? h("p", { class: "tb-rn" }, L(`Açılışta her taş sayısı kadar sayılır, okey yerini tuttuğu taş kadar. Ya da en az ${NEED_PAIRS} çiftle açılır. Elinin en iyisi: ${bo.value} puan · ${pp.pairs.length} çift.`,
        `In an opening each tile counts its number, an okey the tile it stands for. Or open with ${NEED_PAIRS} pairs or more. Your hand's best: ${bo.value} points · ${pp.pairs.length} pairs.`)) : "",
      h("div", { class: "tb-acts" },
        canBetter ? h("button", { class: "btn", type: "button", onclick: () => { layout(s.rack, "run", s.okey, true); okeyS.sort(); paint(); paintOpen(); } }, L(`En iyi açılışı diz (${bo.value})`, `Arrange the best opening (${bo.value})`)) : "",
        !op && pp.pairs.length >= NEED_PAIRS && kind !== "pairs" ? h("button", { class: "btn", type: "button", onclick: () => { layout(s.rack, "pairs", s.okey, false); okeyS.sort(); paint(); paintOpen(); } }, L(`Çiftleri diz (${pp.pairs.length})`, `Arrange the pairs (${pp.pairs.length})`)) : "",
        h("button", { class: "btn pri", type: "button", disabled: !(ok && canAct), onclick: () => {
          openSh.close();
          if (!op) send({ a: "open", melds: use });
          else for (const m of use.slice()) if (send({ a: "meld", tiles: m })) break;
        } }, !op ? (kind === "pairs" ? L("Çift aç", "Open with pairs") : L("Aç", "Open")) : L("Masaya koy", "Lay them"))));
  }
  function openSheet() {
    if (!cur || watching()) return;
    openSh.open();
  }

  // ----- drag and tap
  type Drag = { kind: "tile"; t: Tile } | { kind: "pile" } | { kind: "left" };
  let dr: { d: Drag; x: number; y: number; id: number; ghost: HTMLElement | null; src: HTMLElement } | null = null;
  function hit(x: number, y: number): { slot?: number; drop?: string; meld?: number } {
    const el = document.elementFromPoint(x, y) as HTMLElement | null;
    if (!el) return {};
    const s = el.closest<HTMLElement>("[data-slot]");
    if (s) return { slot: Number(s.dataset.slot) };
    const m = el.closest<HTMLElement>("[data-meld]");
    if (m) return { meld: Number(m.dataset.meld) };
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
      const g = dr.d.kind === "tile" ? tileEl(dr.d.t, cur!.okey, "ghost") : dr.d.kind === "left" ? tileEl(leftTopSeen(cur!), cur!.okey, "ghost") : tileEl(-1, 0, "ghost");
      const r = dr.src.getBoundingClientRect();
      g.style.width = r.width + "px"; g.style.height = r.height + "px"; g.style.setProperty("--tw", r.width + "px");
      document.body.append(g);
      dr.ghost = g;
      if (dr.d.kind === "tile") { dr.src.classList.add("lift"); markTargets(dr.d.t); }
      col.classList.add("ok-dragging");
    }
    dr.ghost.style.transform = `translate(${e.clientX - dr.ghost.offsetWidth / 2}px, ${e.clientY - dr.ghost.offsetHeight * 0.7}px) rotate(-3deg)`;
    const t = hit(e.clientX, e.clientY);
    col.querySelectorAll(".over").forEach((x) => x.classList.remove("over"));
    if (t.slot !== undefined) rackEl.querySelector(`[data-slot="${t.slot}"]`)?.classList.add("over");
    if (t.drop) col.querySelector(`[data-drop="${t.drop}"]`)?.classList.add("over");
    if (t.meld !== undefined) meldsEl.querySelector(`[data-meld="${t.meld}"]`)?.classList.add("over");
  }
  function up(e: PointerEvent) {
    if (!dr || e.pointerId !== dr.id) return;
    const d = dr;
    dr = null;
    const wasDrag = !!d.ghost;
    d.ghost?.remove();
    col.classList.remove("ok-dragging");
    col.querySelectorAll(".over").forEach((x) => x.classList.remove("over"));
    dragging = false;
    if (!wasDrag) { tap(d.d); return; }
    const t = hit(e.clientX, e.clientY);
    if (d.d.kind === "tile") {
      if (t.slot !== undefined) moveTo(d.d.t, t.slot);
      else if (t.drop === "drop") { if (myPlay()) tryDrop(d.d.t); }
      else if (t.meld !== undefined) onMeld(t.meld, d.d.t);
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
  /** A tile put on (or a meld tapped with) a table meld: swap for its okey if it can, else add. */
  function onMeld(id: number, t: Tile) {
    const s = cur;
    if (!s || !myPlay()) return;
    const m = s.table.find((q) => q.id === id);
    if (!m) return;
    if (!s.opened[s.me]) { flash("notopen"); return; }
    if (swapAt(m, t, s.okey) >= 0) { send({ a: "swap", t, m: id }); sel = -1; return; }
    if (addTo(m, t, s.okey)) { if (!send({ a: "add", t, m: id })) sel = -1; return; }
    flash("noadd");
  }
  function markTargets(t: Tile) {
    const s = cur;
    if (!s) return;
    const can = myPlay() && !!s.opened[s.me];
    meldsEl.querySelectorAll<HTMLElement>("[data-meld]").forEach((el) => {
      const m = s.table.find((q) => q.id === Number(el.dataset.meld));
      el.classList.toggle("can", can && t >= 0 && !!m && (!!addTo(m, t, s.okey) || swapAt(m, t, s.okey) >= 0));
    });
  }
  const myDraw = () => !!cur && !watching() && cur.turn === cur.me && cur.phase === "draw";
  const myPlay = () => !!cur && !watching() && cur.turn === cur.me && cur.phase === "play";

  pileEl.addEventListener("pointerdown", (e) => down(e, { kind: "pile" }, pileEl));

  // ----- painting
  const rel = (s: number) => (s - (cur?.me ?? 0) + 4) % 4;
  function nameOf(s: number): string {
    const me = cur?.me ?? viewSeat();
    if (s === me && !watching()) return L("Sen", "You");
    const bots = cur?.bots ?? human.map((x) => !x);
    if (online) return bots[s] ? `Bot ${s + 1}` : s === 0 ? L("Oda sahibi", "Host") : L(`Oyuncu ${s + 1}`, `Player ${s + 1}`);
    return `Bot ${s + 1}`;
  }
  const openTag = (s: Seen1, q: number) => s.opened[q] === "run" ? L(`açtı ${s.openVal[q]}`, `open ${s.openVal[q]}`) : s.opened[q] === "pairs" ? L(`çift ${s.openVal[q]}`, `pairs ${s.openVal[q]}`) : L("kapalı", "closed");
  function paint() {
    if (!cur) return;
    const s = cur;
    for (let seat = 0; seat < 4; seat++) {
      const r = rel(seat);
      const o = oppEls[r];
      o.className = "ok-opp p" + r + (s.turn === seat && s.phase !== "over" ? " on" : "") + (seat === s.me ? " me" : "") + (s.opened[seat] ? " o1-open" : "");
      o.style.setProperty("--c", SEAT_COL[seat]);
      const thinking = s.turn === seat && s.phase !== "over" && s.bots[seat];
      if (r === 0) o.replaceChildren();
      else o.replaceChildren(
        h("i", { class: "ok-av" }, String(seat + 1)),
        h("div", { class: "ok-who" }, h("b", {}, nameOf(seat)), h("small", {}, `${s.cnt[seat]} ${L("taş", "tiles")} · ${openTag(s, seat)}`), h("small", { class: "o1-tot" }, `Σ ${s.tot[seat]}${s.pen[seat] ? ` · +${s.pen[seat]}` : ""}`)),
        thinking ? h("span", { class: "ok-dots" }, h("i", {}), h("i", {}), h("i", {})) : "");
      const cEl = cornerEls[r];
      const pile = s.dis[seat];
      const top = pile.length ? pile[pile.length - 1] : -1;
      const takeable = r === 3 && myDraw() && top >= 0;
      const dropZone = r === 0;
      cEl.className = "ok-dp k" + r + (takeable ? " can" : "") + (dropZone && myPlay() ? " drop" : "");
      cEl.style.setProperty("--c", SEAT_COL[seat]);
      if (dropZone) cEl.setAttribute("data-drop", "drop"); else cEl.removeAttribute("data-drop");
      const under = pile.length > 1 ? tileEl(pile[pile.length - 2], s.okey, "under") : null;
      const topEl = top >= 0 ? tileEl(top, s.okey, "top") : h("div", { class: "ok-t empty" });
      const lbl = r === 3 ? (takeable ? L("AL", "TAKE") : "") : r === 0 ? (myPlay() ? L("AT", "THROW") : "") : "";
      cEl.replaceChildren(h("div", { class: "ok-dpst" }, under ?? "", topEl), h("small", {}, pile.length ? `${pile.length}` : ""), lbl ? h("em", {}, lbl) : "");
      cEl.title = `${nameOf(seat)}: ${L("attıkları", "discards")}`;
      if (r === 3) cEl.onpointerdown = (e) => { if (top >= 0) down(e, { kind: "left" }, cEl); };
      else if (r === 0) { cEl.onpointerdown = null; cEl.onclick = () => { if (sel >= 0 && myPlay()) tryDrop(sel); }; }
      else cEl.onpointerdown = null;
    }
    table.className = "ok-table o1-table" + (s.phase === "over" ? "" : " t" + rel(s.turn));
    table.style.setProperty("--turn", SEAT_COL[s.turn]);
    pileEl.className = "ok-pile" + (myDraw() ? " can" : "") + (s.pile ? "" : " out");
    pileEl.replaceChildren(s.pile ? h("span", { class: "ok-stack" }, tileEl(-1, 0), tileEl(-1, 0), tileEl(-1, 0)) : h("span", { class: "ok-stack" }, h("div", { class: "ok-t empty" })), h("small", {}, String(s.pile)));
    indEl.replaceChildren(tileEl(s.ind, -9, "ind"), h("span", { class: "ok-okey" }, "okey ", h("span", { html: chip(s.okey, -9) })));
    paintMelds();
    paintMsg();
    paintRack();
    if (sel >= 0) markTargets(sel);
    // buttons
    const op = s.opened[s.me];
    const g = groupInfo(s);
    const mine = !watching() && s.phase !== "over";
    const mustUse = s.taken >= 0 && s.rack.includes(s.taken) && myPlay();
    const openLabel = !op ? (g.kind === "pairs" ? L(`Çift aç ${g.pairs.length}/${NEED_PAIRS}`, `Pairs ${g.pairs.length}/${NEED_PAIRS}`) : L(`Aç ${g.value}/${NEED}`, `Open ${g.value}/${NEED}`)) : L("Per koy", "Lay");
    const openReady = !op ? (g.kind === "pairs" ? g.pairs.length >= NEED_PAIRS : g.value >= NEED) : (op === "pairs" ? g.pairs.length : g.melds.length) > 0;
    btnOpen.textContent = openLabel;
    btnOpen.disabled = !mine || !s.rack.length;
    btnOpen.classList.toggle("ready", openReady && myPlay());
    btnUndo.hidden = !mustUse;
    btnDrop.disabled = !(myPlay() && sel >= 0);
    btnSort.disabled = btnPair.disabled = !s.rack.length;
    sidePanel.buttons([
      { icon: IC.runs, label: L("Diz", "Arrange"), onclick: () => sortRack("run"), off: !s.rack.length },
      { icon: IC.pairs, label: L("Çift", "Pairs"), onclick: () => sortRack("pairs"), off: !s.rack.length },
      { icon: IC1.open, label: !op ? (g.kind === "pairs" ? `${g.pairs.length}/${NEED_PAIRS}` : `${g.value}/${NEED}`) : L("Per", "Lay"), onclick: () => openSheet(), on: openReady && myPlay(), off: !mine },
      ...(mustUse ? [{ icon: IC1.undo, label: L("Geri koy", "Put back"), onclick: () => send({ a: "undo" }), on: true }] : []),
      { icon: IC.drop, label: L("At", "Throw"), onclick: () => { if (sel >= 0) tryDrop(sel); }, off: !(myPlay() && sel >= 0) },
      { icon: IC.gear, label: L("Ayarlar", "Settings"), onclick: () => settings.open() },
    ]);
    status();
    paintConsole();
  }
  let meldKey = "";
  function paintMelds() {
    const s = cur!;
    const key = JSON.stringify([s.table.map((m) => [m.id, m.tiles]), s.me, s.okey]);
    if (key === meldKey) return;
    meldKey = key;
    if (!s.table.length) {
      meldsEl.replaceChildren(h("div", { class: "o1-empty" }, h("b", {}, "101"), h("span", {}, L("Perler burada açılır", "Melds go down here"))));
      return;
    }
    // grouped by player, starting with me, then around the table to the right
    const order = [0, 1, 2, 3].map((k) => (s.me + k) % 4);
    const els: HTMLElement[] = [];
    for (const q of order) {
      const ms = s.table.filter((m) => m.owner === q);
      if (!ms.length) continue;
      els.push(h("span", { class: "o1-own", style: `--c:${SEAT_COL[q]}`, title: nameOf(q) }, h("i", {}, String(q + 1))));
      for (const m of ms) {
        const val = m.type === "pair" ? "" : String(m.faces.reduce((a, f) => a + numOf(f), 0));
        els.push(h("div", { class: "o1-meld " + m.type, "data-meld": m.id, role: "listitem", style: `--c:${SEAT_COL[q]}`, "aria-label": `${nameOf(q)}: ${m.tiles.map((t) => tileName(t, s.okey)).join(", ")}`,
          onclick: () => { if (sel >= 0) onMeld(m.id, sel); } },
          ...m.tiles.map((t) => tileEl(t, s.okey, "mini")), val ? h("small", {}, val) : ""));
      }
    }
    meldsEl.replaceChildren(...els);
    fitMelds();
  }
  /** Shrinks the meld tiles until every meld on the table fits the felt (no scrolling on a phone held sideways). */
  let baseMw = 18;
  function fitMelds() {
    let mw = baseMw;
    meldsEl.style.setProperty("--mw", mw + "px");
    if (!meldsEl.clientHeight) return;
    while (mw > 12 && meldsEl.scrollHeight > meldsEl.clientHeight + 2) { mw--; meldsEl.style.setProperty("--mw", mw + "px"); }
  }
  function paintMsg() {
    if (!cur) return;
    const s = cur;
    let m = "";
    const op = s.opened[s.me];
    if (note) m = note;
    else if (s.phase === "over") m = s.res && s.res.winner >= 0 ? `${nameOf(s.res.winner)} ${L("bitirdi", "finished")}` : L("Deste bitti: el bitti", "The pile ran out: hand over");
    else if (watching()) m = `${nameOf(s.turn)} ${s.phase === "draw" ? L("çekiyor", "draws") : L("oynuyor", "plays")}`;
    else if (s.turn === s.me) {
      if (s.phase === "draw") m = s.pile ? L("Ortadan çek ya da soldakini al", "Draw from the pile or take from the left") : L("Deste bitti: soldakini al ya da desteye dokun (el biter)", "Pile empty: take from the left, or tap the pile (hand ends)");
      else if (s.taken >= 0 && s.rack.includes(s.taken)) m = L("Aldığın taşı masaya koy ya da geri koy", "Lay the tile you took, or put it back");
      else if (!op) m = L(`Açmak için ${NEED}: dizdiğin ${groupInfo(s).value}`, `${NEED} to open: your groups make ${groupInfo(s).value}`);
      else m = s.rack.length === 1 ? L("Son taşını at: bitir!", "Throw your last tile: finish!") : L("Per koy, işle, sonra bir taş at", "Lay, add to melds, then throw");
    } else m = `${nameOf(s.turn)} ${L("oynuyor", "is playing")}`;
    msgEl.className = "ok-msg" + (note ? (msgEl.classList.contains("bad") ? " bad" : "") : s.turn === s.me && s.phase !== "over" && !watching() ? " mine" : "");
    msgEl.textContent = m;
  }
  let rackKey = "";
  function paintRack() {
    if (!cur) return;
    const s = cur;
    const key = [slots.join(","), sel, fresh, s.okey, watching(), s.taken].join("|");
    if (key === rackKey) return;
    rackKey = key;
    let order = 0;
    rackEl.replaceChildren(...[0, 1].map((r) => h("div", { class: "ok-row" }, ...Array.from({ length: ROW }, (_, i) => {
      const idx = r * ROW + i;
      const t = slots[idx];
      const slot = h("div", { class: "ok-slot", "data-slot": idx });
      if (t >= 0) {
        const el = tileEl(t, s.okey, (t === sel ? "sel " : "") + (t === fresh ? "fresh " : "") + (t === s.taken ? "o1-taken" : ""));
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
    if (dealAnim) { dealAnim = false; setTimeout(() => rackEl.classList.remove("dealing"), 1400); }
  }
  function status() {
    if (!cur) return;
    const s = cur;
    if (s.phase === "over") {
      const r = s.res!;
      const txt = r.winner < 0 ? L("Deste bitti", "The pile ran out") : `${nameOf(r.winner)} ${L("bitirdi", "finished")}`;
      host.status(txt + (s.over ? " · " + L("maç bitti", "match over") : ""), r.winner === s.me && !watching() ? "good" : r.winner >= 0 && !watching() ? "bad" : "");
      return;
    }
    if (watching()) { host.status(`${nameOf(s.turn)} ${L("oynuyor", "to play")} · ${L("ortada", "pile")} ${s.pile}`); return; }
    if (s.turn === s.me) host.status(s.phase === "draw" ? L("Sıra sende: taş çek ya da al", "Your turn: draw or take") : L("Sıra sende: aç, işle, at", "Your turn: open, lay off, throw"), "warn");
    else host.status(`<span class="spin"></span> ${esc(nameOf(s.turn))} ${L("oynuyor", "is playing")}`);
  }

  // ----- the console
  let conKey = "";
  function view(s: Seen1): View1 {
    return { me: s.me, rack: s.rack.slice(), okey: s.okey, indicator: s.ind, discards: s.dis, table: s.table, opened: s.opened, counts: s.cnt, pile: s.pile, log: s.log, phase: s.phase, turn: s.turn, taken: s.taken, wasOpen: s.wasOpen };
  }
  let coachSeq = 0;
  function paintConsole() {
    if (!cur) return;
    const s = cur;
    const key = JSON.stringify([s.d, s.log.length, s.phase, s.turn, s.rack]);
    if (key === conKey) return;
    conKey = key;
    paintScores();
    if (!s.rack.length) { openCon.innerHTML = dangerEl.innerHTML = `<div class="hint">${L("Masa bekleniyor…", "Waiting for the table…")}</div>`; return; }
    const seq = ++coachSeq;
    think<Coach1>("okey.coach101", { v: view(s) }).promise.then((c) => { if (seq === coachSeq && !host.closed) renderCoach(s, c); }).catch(() => {});
  }
  function stepText(s: Seen1, c: Coach1): string {
    const st = c.step;
    if (c.take) return c.take.take ? L(`Soldaki ${chip(kindOf(c.take.tile), s.okey)} taşını al: bu el masaya koyabilirsin`, `Take the left ${chip(kindOf(c.take.tile), s.okey)}: you can lay it this turn`) : L(`Ortadan çek: soldaki ${chip(kindOf(c.take.tile), s.okey)} bu el kullanılamaz`, `Draw from the pile: the left ${chip(kindOf(c.take.tile), s.okey)} can't be laid this turn`);
    if (!st) return "";
    if (st.a === "open") { const pairs = st.melds.every((m) => m.length === 2); return (pairs ? L(`Çift aç: ${st.melds.length} çift`, `Open with ${st.melds.length} pairs`) : L(`Aç: ${st.melds.length} per`, `Open: ${st.melds.length} melds`)) + " " + st.melds.map((m) => `<span class="o1-cm">${m.map((t) => chip(kindOf(t), s.okey)).join("")}</span>`).join(" "); }
    if (st.a === "meld") return L("Per koy: ", "Lay: ") + st.tiles.map((t) => chip(kindOf(t), s.okey)).join("");
    if (st.a === "add") return L(`İşle: ${chip(kindOf(st.t), s.okey)}`, `Lay off ${chip(kindOf(st.t), s.okey)}`);
    if (st.a === "swap") return L(`Masadaki okeyi al: yerine ${chip(kindOf(st.t), s.okey)}`, `Take the okey off the table for ${chip(kindOf(st.t), s.okey)}`);
    if (st.a === "undo") return L("Aldığın taşı geri koy", "Put the taken tile back");
    if (st.a === "drop") return L(`At: ${chip(kindOf(st.t), s.okey)}`, `Throw ${chip(kindOf(st.t), s.okey)}`);
    return "";
  }
  function renderCoach(s: Seen1, c: Coach1) {
    lastCoach = c;
    if (cur === s) guide(s);
    const who = watching() ? `Bot ${s.me + 1}: ` : "";
    const adv = stepText(s, c);
    const pct = Math.min(1, c.openValue / NEED);
    let body = adv ? `<div class="ok-adv${c.step?.a === "open" ? " good" : ""}">${esc(who)}${L("Yapay zekâ", "The AI")}: ${adv}</div>` : "";
    if (!c.opened) {
      body += `<div class="o1-meter"><div><b>${c.openValue}</b>/${NEED} <small>${L("en iyi açılış", "best opening")}</small></div><i><u style="width:${Math.round(pct * 100)}%"></u></i><div><b>${c.pairs}</b>/${NEED_PAIRS} <small>${L("çift", "pairs")}</small></div></div>`;
      body += c.openMelds.length ? `<div class="o1-cms">${c.openMelds.map((m) => `<span class="o1-cm">${m.map((t) => chip(kindOf(t), s.okey)).join("")}<em>${readMeld(m, s.okey)?.value ?? ""}</em></span>`).join("")}</div>` : `<div class="hint">${L("Henüz per yok.", "No meld yet.")}</div>`;
      body += `<p class="ok-p">${L(`Açmamış oyuncu el sonunda ${2 * PEN} yazar; açınca yalnız elinde kalan taşların sayıları yazılır.`, `A player who never opens scores ${2 * PEN} at the end; once open, only the numbers left in the rack count.`)}</p>`;
    } else {
      body += `<div class="o1-meter"><div><b>${c.leftPts}</b> <small>${L("puan elde kalır", "points left in hand")}</small></div><div><b>${c.leftCount}</b> <small>${L("taş dizilmemiş", "tiles unplaced")}</small></div></div>`;
      if (c.layoffs.length) body += `<div class="o1-cms">${L("İşlenebilir", "Can lay off")}: ${c.layoffs.map((t) => chip(kindOf(t), s.okey)).join("")}</div>`;
    }
    if (c.risky.length) body += `<div class="o1-risk">${L("Atarsan 101 ceza", "Throwing costs 101")}: ${c.risky.map((t) => chip(kindOf(t), s.okey)).join("")}</div>`;
    openCon.innerHTML = body;
    const items: { label: string; value: number; hot?: boolean }[] = c.danger.map((d) => ({ label: kindName(d.kind, s.okey), value: d.value }));
    items.slice(0, 3).forEach((x) => (x.hot = x.value > 0.25));
    dangerEl.innerHTML = `<p class="ok-p">${L(`Attığın taşı sağındaki <b>${esc(nameOf(c.next))}</b> alabilir. Her taş için onun işine yarama ihtimali:`, `Your discard goes to <b>${esc(nameOf(c.next))}</b> on your right. For each tile, the chance it helps them:`)}</p>` + bars(items, "wide ok-dbars");
    rivalsEl.innerHTML = c.reads.map((r) => {
      const g = r.guesses.map((x) => x.kind === "run" ? `${colorName(x.label[0])} ${x.label[1]}–${Math.min(13, x.label[2])}` : L(`${x.label[1]}'ler`, `${x.label[1]}s`)).join(", ");
      return `<div class="ok-rv" style="--c:${SEAT_COL[r.seat]}"><b>${esc(nameOf(r.seat))} · ${esc(openTag(s, r.seat))}</b><span>${g ? L("topluyor gibi: ", "seems to collect: ") + esc(g) : L("henüz iz yok", "no clue yet")}</span></div>`;
    }).join("") + `<div class="hint">${L("Kim neyi aldı, neyi attı, neyi geçti, masaya ne koydu: bunlardan her taşın kimde olabileceğini tahmin eder.", "Who took, threw, passed or laid what: from that it estimates where every unseen tile is.")}</div>`;
  }
  function paintScores() {
    if (!cur) return;
    const s = cur;
    const head = `<tr><th></th>${[0, 1, 2, 3].map((q) => `<th style="color:${SEAT_COL[q]}">${esc(nameOf(q))}</th>`).join("")}</tr>`;
    let run = [0, 0, 0, 0];
    const rows = s.hist.map((hh, i) => {
      run = run.map((v, q) => v + hh.scores[q]);
      return `<tr><td>${i + 1}${hh.okey ? "★" : ""}${hh.pairs ? "∥" : ""}${hh.direct ? "⚡" : ""}</td>${run.map((v, q) => `<td class="${hh.winner === q ? "w" : ""}">${v}<small>${hh.scores[q] > 0 ? "+" : ""}${hh.scores[q]}</small></td>`).join("")}</tr>`;
    }).join("");
    scoreEl.innerHTML = `<table class="ok-sc o1-sc">${head}${rows}</table>` +
      `<p class="ok-p">${L(`Maç ${s.hands} el; toplamı en düşük kazanır. Biten −101 yazar (okey atarak, çiftle ya da elden bitirince her biri ×2). Açmayan 202, açan elinde kalan taşların sayılarını yazar (çift açan iki katı); elde kalan her okey +101, işlenebilir taş ya da okey atmak +101.`,
        `A match is ${s.hands} hands; the lowest total wins. The finisher scores −101 (×2 each for throwing the okey last, a pairs finish, a finish straight from the hand). Players who never opened score 202, the others the numbers left in their rack (double after a pairs opening); each okey held +101; throwing an okey or a tile that fits the table +101.`)}</p>`;
  }

  // ----- end of hand: the score, line by line
  function reveal() {
    if (!cur || !cur.res) return;
    const s = cur, r = s.res!;
    const meWon = r.winner === s.me && !watching();
    const champs = leaders1(s.tot);
    const iWonMatch = s.over && !watching() && champs.includes(s.me);
    const title = s.over ? (iWonMatch ? L("Maçı kazandın!", "You won the match!") : L("Maç bitti", "Match over"))
      : r.winner < 0 ? L("Deste bitti", "The pile ran out")
      : meWon ? L("Bitirdin!", "You finished!") : `${nameOf(r.winner)} ${L("bitirdi", "finished")}`;
    const mults = r.winner >= 0 ? [r.okeyFin ? L("okey atarak ×2", "the okey last ×2") : "", r.pairsFin ? L("çiftle ×2", "pairs ×2") : "", r.direct ? L("elden ×2", "from the hand ×2") : ""].filter(Boolean).join(" · ") : "";
    const sub = s.over ? L("Kazanan: ", "Winner: ") + champs.map(nameOf).join(", ") + ` · Σ ${s.tot[champs[0]]}`
      : r.winner < 0 ? (s.opened.some(Boolean) ? L("Kimse bitiremedi: açmayanlar 202, açanlar elinde kalanı yazar.", "Nobody went out: unopened players score 202, the others what they hold.") : L("Kimse açmadı: yalnız cezalar yazılır.", "Nobody opened: only penalties count.")) : mults;
    const order = r.winner >= 0 ? [r.winner, ...[1, 2, 3].map((k) => (r.winner + k) % 4)] : [0, 1, 2, 3].map((k) => (s.me + k) % 4);
    const statusTxt = (x: Res1["rows"][number]) => x.status === "win" ? L("bitirdi", "finished") : x.status === "none" ? L("açmadı", "never opened") : x.status === "pairs" ? L("çift açtı", "pairs") : L("açtı", "opened");
    const baseTxt = (x: Res1["rows"][number]) => x.status === "win" ? "−101" : x.base ? String(x.base) : "0";
    const rowsSorted = s.over ? order.slice().sort((a, b) => s.tot[a] - s.tot[b]) : order;
    const tbl = h("table", { class: "ok-est o1-est" },
      h("tr", {}, h("th", {}, ""), h("th", {}, L("Durum", "Status")), h("th", {}, L("Taban", "Base")), h("th", {}, "×"), h("th", {}, "Okey"), h("th", {}, L("Ceza", "Pen.")), h("th", {}, L("El", "Hand")), h("th", {}, "Σ")),
      ...rowsSorted.map((q, i) => {
        const x = r.rows[q];
        return h("tr", { class: (q === r.winner ? "win " : "") + (q === s.me && !watching() ? "me" : ""), style: `--c:${SEAT_COL[q]}` },
          h("td", {}, s.over ? h("em", {}, String(i + 1)) : "", h("b", {}, nameOf(q))),
          h("td", { class: "o1-st" }, statusTxt(x), x.status !== "win" && x.status !== "none" && x.left ? h("small", {}, ` · ${x.left}`) : ""),
          h("td", {}, baseTxt(x)),
          h("td", {}, x.mult > 1 ? `×${x.mult}` : ""),
          h("td", {}, x.okeys ? `+${x.okeys * PEN}` : ""),
          h("td", {}, x.pen ? `+${x.pen}` : ""),
          h("td", { class: x.total < 0 ? "pos" : x.total > 0 ? "neg" : "" }, (x.total > 0 ? "+" : x.total < 0 ? "−" : "") + Math.abs(x.total)),
          h("td", { class: "tot" }, (s.tot[q] < 0 ? "−" : "") + Math.abs(s.tot[q])));
      }));
    const rackRow = (q: number) => {
      const rest = r.racks[q];
      return h("div", { class: "ok-rr" + (q === r.winner ? " win" : ""), style: `--c:${SEAT_COL[q]}` },
        h("div", { class: "ok-rrh" }, h("b", {}, nameOf(q)), h("small", {}, q === r.winner ? L("bitirdi", "finished") : `${rest.length} ${rest.length === 1 ? L("taş kaldı", "tile left") : L("taş kaldı", "tiles left")}`)),
        h("div", { class: "ok-rrt" }, rest.length ? h("span", { class: "ok-grp" }, ...sortTiles1(rest, s.okey).map((t) => tileEl(t, s.okey, "mini"))) : "",
          q === r.winner && r.finishTile >= 0 ? h("span", { class: "ok-grp fin" }, tileEl(r.finishTile, s.okey, "mini")) : ""));
    };
    const canNext = !online || isHost;
    const rec = REC.get();
    const acts = h("div", { class: "ok-enda" },
      canNext ? h("button", { class: "btn pri", onclick: () => { revealEl.hidden = true; s.over ? startMatch() : startRound(); } }, s.over ? L("Yeni maç", "New match") : L(`${s.round}. eli dağıt`, `Deal hand ${s.round}`))
        : h("span", { class: "hint" }, L("Oda sahibi sonraki eli başlatacak…", "The host starts the next hand…")),
      h("button", { class: "btn", onclick: () => { revealEl.hidden = true; peek.hidden = false; syncClock(); } }, L("Masaya bak", "Look at the table")));
    const racksBox = h("details", { class: "ok-racksd", open: !s.over }, h("summary", {}, L("Elde kalanlar", "Tiles left")), h("div", { class: "ok-racks" }, ...order.map(rackRow)));
    revealEl.replaceChildren(h("div", { class: "ok-endbox" + (s.over ? " match" : "") },
      s.over ? h("div", { class: "ok-crown", "aria-hidden": "true" }, iWonMatch ? "★" : "◆") : "",
      h("b", { class: "ok-endt" }, title),
      sub ? h("p", { class: "ok-ends" + (s.over ? " champ" : "") }, sub) : "",
      h("p", { class: "ok-ends o1-hn" }, `${L("El", "Hand")} ${s.hist.length}/${s.hands}`),
      tbl,
      h("p", { class: "tb-rn o1-how" }, L("Taban: biten −101, açmayan 202, açan elinde kalan sayıların toplamı. × çarpan; okey: elde kalan her okey +101; ceza: okey ya da işlenebilir taş atmak +101.", "Base: finisher −101, never opened 202, opened the numbers left in the rack. × multiplier; okey: +101 per okey held; penalty: +101 for throwing an okey or a tile that fit the table.")),
      s.over && !watching() ? h("p", { class: "ok-ends recs" }, L(`Maçlar: ${rec.won}/${rec.played} · seri ${rec.streak} · en iyi seri ${rec.bestStreak}`, `Matches: ${rec.won}/${rec.played} · streak ${rec.streak} · best ${rec.bestStreak}`)) : "",
      acts,
      racksBox));
    revealEl.className = "ok-end" + (meWon || iWonMatch ? " good" : "");
    revealEl.hidden = false;
    peek.hidden = true;
    clock.stop();
    tips.hide();
  }

  // ----- sizes
  function size() {
    const w = playEl.clientWidth || col.clientWidth || 360;
    const fitH = parseFloat(col.style.getPropertyValue("--fit")) || window.innerHeight;
    const land = col.classList.contains("k-land");
    let tw = Math.floor((w - 24) / ROW) - 2;
    const maxByH = land ? (fitH * 0.42 - 24) / (2 * 1.36) : (fitH - 60) * 0.3 / (2 * 1.36);
    tw = Math.max(20, Math.min(land ? 54 : 50, tw, Math.floor(maxByH)));
    const tableH = fitH - (2 * tw * 1.36 + 26) - 14;
    const tt = land ? Math.max(20, Math.min(30, Math.floor((tableH - 24) / 6))) : Math.min(40, Math.round(tw * 0.9));
    const mw = land ? Math.max(15, Math.min(24, Math.round(tt * 0.8))) : Math.max(16, Math.min(28, Math.round(w / 34)));
    col.style.setProperty("--tw", tw + "px");
    col.style.setProperty("--tt", tt + "px");
    col.style.setProperty("--mw", mw + "px");
    if (mw !== baseMw) { baseMw = mw; fitMelds(); }
  }
  host.on("resize", () => requestAnimationFrame(() => { size(); fitMelds(); }));
  const ro = typeof ResizeObserver === "function" ? new ResizeObserver(() => size()) : null;
  ro?.observe(col);
  host.onExit(() => ro?.disconnect());
  size();
  setTimeout(size, 150);

  if (!party.active) solo();
}
