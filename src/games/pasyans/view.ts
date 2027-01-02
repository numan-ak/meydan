// Pasyans: Klondike and Spider on a felt, every card a real object that glides between piles.
// First visit: pick a game on the felt (remembered; switch any time in the settings). Tap a card to send it
// where it fits best, or drag it. The AI console shows the solver at work and what the AI player is weighing.
import { h, segmented, esc } from "../../core/dom";
import { L, fmt } from "../../core/i18n";
import type { Host } from "../../core/shell";
import { sfx } from "../../core/sfx";
import { bump, load, save } from "../../core/store";
import { think, type Job } from "../../core/ai";
import { raceRoom } from "../../core/race";
import { panOf } from "../../core/foley-table";
import { ICON, endCard, fit, howTo, side } from "../chess/kit";
import { choiceRow, immersive, reduced, sheet, stats } from "../okey/tablekit";
import {
  F0, WASTE, apply, autoDest, canAutoFinish, deal, finishKlondike, hidden, home, isF, legalMoves, movable, rankOf, suitOf, top, total, why, won,
  type Fx, type Kind, type Move, type Opts, type St, type Why,
} from "./engine";
import { edges, key, score, unseen, type Choice, type Level, type Prog, type Status } from "./solver";
import type { Found } from "./tasks";
import { cardName, chip, faceHtml, suitSvg } from "./cards";
import { pasyansS } from "./sound";
import "./pasyans.css";

type Mode = "play" | "watch";
const STOCK = 40, RUNS = 41;
/** Foundation slots left to right: ♠ ♥ ♣ ♦ (colours alternate). */
const FOUND_ORDER = [0, 1, 3, 2];
/** ?hizli in the address makes the AI play at once (for testing). */
const SPEED = /[?&]hizli\b/.test(location.search) ? 0.05 : 1;
const DELAYS = [700, 320, 110];

const ic = (d: string) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const IC = {
  undo: ICON.undo, hint: ICON.bulb, plus: ICON.plus, gear: ICON.gear,
  solve: ic(`<circle cx="11" cy="11" r="6.5"/><path d="M20 20l-4.2-4.2M8.5 11l1.8 1.8 3.4-3.6"/>`),
  auto: ic(`<path d="M5 19l5-7-5-7M12 19l5-7-5-7"/>`),
  flag: ICON.flag,
  ai: ic(`<rect x="4" y="7" width="16" height="12" rx="3"/><path d="M12 7V4M9 12h.01M15 12h.01M9 16h6"/>`),
  recycle: ic(`<path d="M4 12a8 8 0 0 1 13.7-5.6L20 9"/><path d="M20 4v5h-5"/><path d="M20 12a8 8 0 0 1-13.7 5.6L4 15"/><path d="M4 20v-5h5"/>`),
};

const vkey = (o: Opts) => (o.kind === "k" ? `k${o.draw}` : `s${o.suits}`);
const statsFor = (o: Opts) => stats("pasyans.stats." + vkey(o), { played: 0, won: 0, streak: 0, bestStreak: 0, bestTime: 0, bestMoves: 0, aiPlayed: 0, aiWon: 0 });
const vname = (o: Opts) => o.kind === "k" ? L(`Klondike · ${o.draw} kart çek`, `Klondike · draw ${o.draw}`) : L(`Örümcek · ${o.suits} renk`, `Spider · ${o.suits} suit${(o.suits ?? 1) > 1 ? "s" : ""}`);
const clockText = (ms: number) => { const t = Math.floor(ms / 1000); return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`; };

const inRoom = (): boolean => {
  if (/[?&](oda|mod)=/.test(location.hash)) return true;
  try { const p = JSON.parse(sessionStorage.getItem("meydan.party") || "null") as { game?: string } | null; return !!p && p.game === "pasyans"; } catch { return false; }
};

export function mount(host: Host): void {
  const pref = load<Kind | null>("pasyans.variant", null);
  if (pref === "k" || pref === "s") { game(host, pref); return; }
  if (inRoom()) { game(host, "k"); return; }
  chooser(host, (v) => { save("pasyans.variant", v); host.stage.replaceChildren(); game(host, v); });
}

/** The first visit: the two games, laid out on the felt. */
function chooser(host: Host, pick: (v: Kind) => void): void {
  const fan = (cards: [number, number][]) => h("span", { class: "ps-chart", "aria-hidden": "true" }, ...cards.map(([su, r], i) =>
    h("span", { class: "ps-c mini", style: `--i:${i}`, html: faceHtml(su, r) })));
  const card = (v: Kind, art: HTMLElement, name: string, line: string, more: string) =>
    h("button", { class: "ps-chcard", type: "button", "data-v": v, onclick: () => { pasyansS.warm(); pasyansS.lift(); pick(v); } },
      art, h("b", {}, name), h("span", {}, line), h("small", {}, more));
  const box = h("div", { class: "ps-choose" },
    h("h2", {}, L("Hangi pasyans?", "Which patience?")),
    h("div", { class: "ps-chcards" },
      card("k", fan([[0, 12], [1, 11], [3, 10], [2, 9]]), "Klondike",
        L("7 sütun · renkleri değiştirerek sırala, asları temele diz", "7 columns · build down in alternating colours, aces up to the foundations"),
        L("1 ya da 3 kart çekerek", "Draw one or three")),
      card("s", fan([[0, 12], [0, 11], [0, 10], [0, 9]]), L("Örümcek", "Spider"),
        L("10 sütun, 104 kart · aynı renkten Papaz'dan Asa diz", "10 columns, 104 cards · build King-to-Ace runs of one suit"),
        L("1, 2 ya da 4 renk", "One, two or four suits"))),
    h("p", { class: "ps-chn" }, L("Seçimin hatırlanır; ayarlardan istediğin zaman değiştirebilirsin.", "Your choice is remembered; switch any time in the settings.")));
  host.stage.append(h("div", { class: "ps-col ps-chcol" }, box));
  host.status(L("Bir oyun seç", "Pick a game"));
}

interface Loc { p: number; i: number }
interface Thought { c: Choice; level: Level; at: number; hint?: boolean }

function game(host: Host, kind0: Kind): void {
  let o: Opts = { kind: kind0, draw: load<1 | 3>("pasyans.draw", 1), suits: load<1 | 2 | 4>("pasyans.suits", 1) };
  let mode: Mode = load<Mode>("pasyans.mode", "play");
  let level: Level = load<Level>("pasyans.level", "normal");
  let speed = load<number>("pasyans.speed", 1);
  let onlyWin = load<boolean>("pasyans.win", true);
  let st: St = deal(o, 1);
  let hist: St[] = [];
  let seed = 1, dealNo = 0;
  let proof: Found | null = null;
  let elapsed = 0, started = false, over = false, gaveUp = false, undos = 0, hints = 0, humanMoved = false, assisted = false;
  let racing = false;
  let seenKeys: number[] = [];
  let stall = 0, bestSc = -1e9, drawRun = 0;
  let thought: Thought | null = null;
  let aiT = 0, aiJob: Job<Choice> | null = null, aiLine: Move[] | null = null, autoplay: Move[] | null = null;
  let solveJob: Job<unknown> | null = null, findJob: Job<Found> | null = null;
  let solveRes: { status: Status; line: Move[]; len: number; nodes: number; ms: number; best: number; at: number } | null = null;
  let solveProg: Prog | null = null;
  let hintM: Move | null = null, hintT = 0;
  let note = "", noteT = 0;
  let epoch = 0;
  immersive(host, "ps-on");

  // ----- DOM
  const slotsEl = h("div", { class: "ps-slots" });
  const cardsEl = h("div", { class: "ps-cards" });
  const board = h("div", { class: "ps-board", role: "application", "aria-label": L("Pasyans masası", "Patience table") }, slotsEl, cardsEl);
  const hud = h("div", { class: "ps-hud", "aria-live": "off" });
  const msgEl = h("div", { class: "ps-msg", role: "status" });
  const bar = h("div", { class: "ps-bar", role: "toolbar", "aria-label": L("Oyun düğmeleri", "Game buttons") });
  const wrap = h("div", { class: "ps-wrap" }, board, msgEl);
  const col = h("div", { class: "ps-col" }, hud, wrap, bar);
  host.stage.append(col);
  const how = () => o.kind === "k"
    ? L("Bütün kartları türlerine göre Astan Papaz'a dört temele diz. Sütunlarda kırmızı-siyah sırayla azalarak dizersin; boş sütuna yalnız Papaz gider. Karta dokun: en uygun yere gider. Sürükleyerek de taşıyabilirsin.",
      "Move every card to the four foundations, Ace to King by suit. In the columns build down in alternating colours; only a King goes to an empty column. Tap a card to send it where it fits best, or drag it.")
    : L("Aynı renkten Papaz'dan Asa tam bir sıra kur: sıra tamamlanınca masadan kalkar. Sekizini de kaldır. Sütunlarda her renk bir büyüğün üstüne gider ama yalnız aynı renkten sıralar birlikte taşınır. Deste her sütuna bir kart dağıtır.",
      "Build full King-to-Ace runs of one suit: a finished run leaves the table. Clear all eight. Any card goes on one rank higher, but only runs of one suit move together. The stock deals one card to every column.");
  howTo(col, "pasyans-" + o.kind, how, hud);
  fit(host, col);
  const sidePanel = side(host, col);
  const end = endCard(wrap);
  const settings = sheet(wrap, () => L("Ayarlar", "Settings"), () => paintSettings());
  host.onExit(() => { epoch++; clearTimeout(aiT); clearTimeout(noteT); clearTimeout(hintT); aiJob?.cancel(); solveJob?.cancel(); findJob?.cancel(); });

  // ----- controls (desktop and tablets; phones held sideways use the side panel and the settings sheet)
  const modeSeg = segmented<Mode>([["play", L("Sen oyna", "You play")], ["watch", L("AI oynasın", "AI plays")]], mode, (m) => setMode(m));
  const levelSeg = segmented<Level>([["easy", L("Kolay", "Easy")], ["normal", L("Normal", "Normal")], ["hard", L("Zor", "Hard")]], level, (v) => setLevel(v));
  const giveBtn = h("button", { class: "btn", "data-keep": true, hidden: true, onclick: () => giveUp() }, L("Pes et", "Give up"));
  host.controls.append(modeSeg, levelSeg,
    h("button", { class: "btn", onclick: () => settings.open() }, L("Ayarlar", "Settings")),
    giveBtn,
    h("button", { class: "btn pri", onclick: () => newGame() }, L("Yeni oyun", "New game")));
  function setMode(m: Mode) {
    if (racing) return;
    mode = m; save("pasyans.mode", m);
    modeSeg.querySelectorAll("button").forEach((b) => b.classList.toggle("on", b.dataset.v === m));
    autoplay = null; aiLine = null;
    if (m === "watch") { if (over) newGame(); else scheduleAI(); } else { clearTimeout(aiT); aiJob?.cancel(); aiJob = null; }
    paint();
  }
  function setLevel(v: Level) {
    level = v; save("pasyans.level", v); aiLine = null;
    levelSeg.querySelectorAll("button").forEach((b) => b.classList.toggle("on", b.dataset.v === v));
  }
  function setOpts(n: Partial<Opts>) {
    if (racing) return;
    const was = vkey(o);
    o = { ...o, ...n };
    if (n.kind) {
      save("pasyans.variant", n.kind);
      col.querySelector(".k-how")?.remove();
      howTo(col, "pasyans-" + n.kind, how, hud);
    }
    if (n.draw) save("pasyans.draw", n.draw);
    if (n.suits) save("pasyans.suits", n.suits);
    if (vkey(o) !== was) { recEl.replaceChildren(); newGame(); prepRace(); }
  }

  // ----- settings sheet
  function paintSettings() {
    const lock = racing;
    settings.body.replaceChildren(
      lock ? h("p", { class: "tb-rn" }, L("Yarış sürerken ayarlar kilitli.", "Settings are locked during a race.")) : "",
      !lock ? choiceRow<Kind>(L("Oyun", "Game"), [["k", "Klondike"], ["s", L("Örümcek", "Spider")]], o.kind, (v) => { setOpts({ kind: v }); settings.close(); }) : "",
      !lock && o.kind === "k" ? choiceRow<number>(L("Desteden çek", "Draw"), [[1, L("1 kart", "1 card")], [3, L("3 kart", "3 cards")]], o.draw ?? 1, (v) => setOpts({ draw: v as 1 | 3 }),
        L("3 kart çekince yalnız en üsttekini oynayabilirsin: daha zor.", "Drawing three, only the top one is playable: harder.")) : "",
      !lock && o.kind === "s" ? choiceRow<number>(L("Renk sayısı", "Suits"), [[1, L("1 renk", "1 suit")], [2, L("2 renk", "2 suits")], [4, L("4 renk", "4 suits")]], o.suits ?? 1, (v) => setOpts({ suits: v as 1 | 2 | 4 }),
        L("1 renk: kolay. 2 renk: orta. 4 renk: çok zor.", "1 suit: easy. 2 suits: medium. 4 suits: very hard.")) : "",
      !lock ? choiceRow<string>(L("Dağıtım", "Deals"), [["1", L("Kazanılabilir", "Winnable")], ["0", L("Rastgele", "Random")]], onlyWin ? "1" : "0", (v) => { onlyWin = v === "1"; save("pasyans.win", onlyWin); },
        L("Kazanılabilir: çözücü her dağıtımın çözümünü önceden bulur. Dört renkli Örümcek'te bunu her zaman kanıtlayamaz.", "Winnable: the solver finds a solution for each deal first. With four-suit Spider it can't always prove one.")) : "",
      choiceRow<number>(L("AI hızı", "AI speed"), [[0, L("Yavaş", "Slow")], [1, L("Normal", "Normal")], [2, L("Hızlı", "Fast")]], speed, (v) => { speed = v; save("pasyans.speed", v); }),
      h("div", { class: "tb-row" }, h("span", { class: "tb-rl" }, L("Rekorların", "Your records") + " · " + vname(o)), recordsEl()),
      h("div", { class: "tb-acts" },
        !lock ? h("button", { class: "btn pri", type: "button", onclick: () => { settings.close(); newGame(); } }, L("Yeni oyun", "New game")) : "",
        !lock ? h("button", { class: "btn", type: "button", onclick: () => { settings.close(); replay(); } }, L("Bu dağıtımı baştan oyna", "Replay this deal")) : "",
        h("button", { class: "btn", type: "button", onclick: () => { settings.close(); if (col.classList.contains("k-land")) document.documentElement.classList.add("tb-con"); col.closest(".game")?.querySelector(".sec.vs")?.scrollIntoView({ behavior: "smooth", block: "start" }); } }, L("Arkadaşlarınla yarış", "Race your friends"))));
  }
  function recordsEl(): HTMLElement {
    const r = statsFor(o).get();
    const pct = (a: number, b: number) => (b ? Math.round((a / b) * 100) : 0);
    const cell = (v: string | number, t: string, hi = false) => h("div", { class: "tb-rec" + (hi ? " hi" : "") }, h("b", {}, String(v)), h("small", {}, t));
    return h("div", { class: "tb-recs" },
      cell(`${r.won}/${r.played}`, L("kazandığın oyun", "games won"), true), cell(L(`%${pct(r.won, r.played)}`, `${pct(r.won, r.played)}%`), L("kazanma oranı", "win rate")),
      cell(r.bestTime ? clockText(r.bestTime) : "–", L("en hızlı", "fastest")), cell(r.bestMoves || "–", L("en az hamle", "fewest moves")),
      cell(r.bestStreak, L("en uzun seri", "best streak")), cell(`${r.aiWon}/${r.aiPlayed}`, L("AI kazandı", "AI won")));
  }

  // ----- console
  const solverEl = host.section(L("Çözücü", "Solver"));
  const aiEl = host.section(L("Yapay zekâ ne düşünüyor", "What the AI is weighing"));
  const recEl = host.section(L("Kayıtlar", "Records"));
  const rulesEl = host.section(L("Kurallar", "Rules"));
  solverEl.closest(".sec")!.classList.add("keep");

  // ----- race: the same deal for everyone, fastest to finish wins
  let raceDeal: { k: string; seed: number; len: number } | null = null;
  const race = raceRoom(host, "pasyans", {
    kind: "time",
    unit: () => L("kart", "cards"),
    settings: () => ({ kind: o.kind, draw: o.draw, suits: o.suits, ...(raceDeal && raceDeal.k === vkey(o) ? { deal: raceDeal.seed, len: raceDeal.len } : { deal: null }) }),
    start(sd, set) {
      const x = (set ?? {}) as { kind?: Kind; draw?: 1 | 3; suits?: 1 | 2 | 4; deal?: number | null; len?: number };
      racing = true;
      o = { kind: x.kind === "s" ? "s" : "k", draw: x.draw === 3 ? 3 : 1, suits: x.suits === 2 || x.suits === 4 ? x.suits : 1 };
      mode = "play";
      modeSeg.querySelectorAll("button").forEach((b) => b.classList.toggle("on", b.dataset.v === "play"));
      settings.close();
      const dl = typeof x.deal === "number" ? x.deal >>> 0 : null;
      startDeal(dl ?? sd >>> 0, dl !== null ? { seed: dl, status: "win", len: Number(x.len) || 0, nodes: 0, tried: 1 } : null);
      host.status(L("Yarış! Aynı dağıtım herkeste; ilk bitiren kazanır.", "Race on! Everyone has the same deal; first to finish wins."));
      report();
      raceDeal = null;
      prepRace();
    },
    exit() {
      racing = false;
      o = { kind: load<Kind>("pasyans.variant", o.kind), draw: load<1 | 3>("pasyans.draw", 1), suits: load<1 | 2 | 4>("pasyans.suits", 1) };
      newGame();
    },
  });
  function report() {
    if (!racing) return;
    race.report({ score: home(st), done: won(st) || gaveUp, finished: won(st), label: `${home(st)}/${total(st)}` });
  }
  /** The host looks for a winnable deal ahead of the race, so the race starts at once on a fair deal. */
  function prepRace() {
    if (!race.active || (raceDeal && raceDeal.k === vkey(o))) return;
    const k = vkey(o), oo = { ...o };
    think<Found>("pasyans.find", { o: oo, seed: (Math.random() * 2 ** 31) >>> 0 }).promise.then((f) => {
      if (host.closed || vkey(o) !== k || f.status !== "win") return;
      raceDeal = { k, seed: f.seed, len: f.len };
    }).catch(() => {});
  }
  const raceIv = window.setInterval(() => { if (race.active && !racing) prepRace(); }, 2500);
  host.onExit(() => clearInterval(raceIv));

  // ----- dealing
  function newGame() {
    if (racing) return;
    noteAbandon();
    const sd = (Math.random() * 2 ** 31) >>> 0;
    if (!onlyWin) { startDeal(sd, null); return; }
    findJob?.cancel();
    const my = ++epoch;
    host.status(`<span class="spin"></span> ${L("Kazanılabilir bir dağıtım aranıyor…", "Looking for a winnable deal…")}`);
    board.classList.add("wait");
    findJob = think<Found>("pasyans.find", { o: { ...o }, seed: sd });
    findJob.promise.then((f) => { if (my === epoch && !host.closed) startDeal(f.seed, f); })
      .catch(() => { if (my === epoch && !host.closed) startDeal(sd, null); })
      .finally(() => board.classList.remove("wait"));
  }
  function replay() { if (racing) return; noteAbandon(); startDeal(seed, proof); }
  /** A game left with moves made and not won counts as lost (the streak ends). */
  function noteAbandon() {
    if (racing || !humanMoved || over) return;
    const rec = statsFor(o);
    rec.set({ streak: 0 });
    bump("pasyans", "l");
  }
  function startDeal(sd: number, f: Found | null) {
    epoch++;
    clearTimeout(aiT); aiJob?.cancel(); aiJob = null; solveJob?.cancel(); solveJob = null; findJob = null;
    seed = sd; proof = f; dealNo++;
    st = deal(o, sd);
    hist = []; elapsed = 0; started = false; over = false; gaveUp = false; undos = 0; hints = 0; humanMoved = false; assisted = false;
    seenKeys = [key(st)]; stall = 0; drawRun = 0; bestSc = score(st);
    thought = null; aiLine = null; autoplay = null; solveRes = null; solveProg = null; hintM = null;
    end.hide();
    buildCards();
    dealIn();
    pasyansS.deal();
    status();
    paint();
    if (mode === "watch" && !racing) scheduleAI(900);
  }

  // ----- the cards: one element per card, moved by transforms
  let els: HTMLElement[] = [];
  let where: Loc[] = [];
  function buildCards() {
    const n = total(st);
    els = Array.from({ length: n }, (_, u) => {
      const su = suitOf(st, u), r = rankOf(u);
      const el = h("div", { class: "ps-c dn", "data-u": u, html: faceHtml(su, r) });
      el.setAttribute("aria-label", cardName(su, r));
      return el;
    });
    cardsEl.replaceChildren(...els);
    where = [];
  }

  // ----- geometry
  interface Geo { cw: number; ch: number; land: boolean; g: number; W: number; H: number; tabX: number[]; tabY: number; stock: [number, number]; waste: [number, number]; found: [number, number][]; runs: [number, number]; fanX: number; fanY: number }
  let geo: Geo | null = null;
  function measure(): Geo {
    const W = Math.max(280, board.clientWidth), H = Math.max(220, board.clientHeight);
    const land = col.classList.contains("k-land");
    const N = st.t.length, k = st.kind === "k";
    const g = Math.max(4, Math.min(14, Math.round(W * 0.012)));
    let cw: number;
    if (land) {
      const cols = k ? N + 3 : N + 1.3;
      cw = Math.min((W - g * (cols + 2)) / cols, (H - g * 3) / ((k ? 2.5 : 2.2) * 1.4), 96);
    } else {
      cw = Math.min((W - g * (N + 1)) / N, (H - g * 3) / (2.9 * 1.4), k ? 108 : 92);
    }
    cw = Math.max(26, Math.floor(cw));
    const ch = Math.round(cw * 1.4);
    const gridW = N * cw + (N - 1) * g;
    let tabX: number[], tabY: number, stock: [number, number], waste: [number, number], found: [number, number][], runs: [number, number];
    let fanX = 0, fanY = 0;
    if (land) {
      const railL = cw + g * 1.5;
      const railR = k ? 2 * cw + g * 2.5 : 0;
      const x0 = Math.max(g, (W - (railL + gridW + railR)) / 2) + railL;
      tabX = Array.from({ length: N }, (_, i) => x0 + i * (cw + g));
      tabY = g;
      stock = [x0 - railL, g];
      waste = [x0 - railL, g + ch + g * 1.5];
      fanY = Math.round(ch * 0.2);
      const fx = x0 + gridW + g * 1.5;
      found = FOUND_ORDER.map((_, i) => [fx + (i % 2) * (cw + g), g + Math.floor(i / 2) * (ch + g)] as [number, number]);
      runs = [x0 - railL, g + ch + g * 1.5];
    } else {
      const x0 = Math.max(g, (W - gridW) / 2);
      tabX = Array.from({ length: N }, (_, i) => x0 + i * (cw + g));
      tabY = g + ch + Math.round(g * 1.8);
      if (k) {
        stock = [tabX[0], g]; waste = [tabX[1], g];
        fanX = Math.round(cw * 0.3);
        found = FOUND_ORDER.map((_, i) => [tabX[3 + i], g] as [number, number]);
        runs = [0, 0];
      } else {
        stock = [tabX[N - 1], g]; waste = stock; found = [];
        runs = [tabX[0], g];
      }
    }
    return { cw, ch, land, g, W, H, tabX, tabY, stock, waste, found, runs, fanX, fanY };
  }

  /** Lays out every card (and the empty slots). */
  function layout(instant = false) {
    if (els.length !== total(st)) return;
    const G = geo = measure();
    const { cw, ch } = G;
    col.style.setProperty("--cw", cw + "px");
    col.classList.toggle("ps-sm", cw < 50);
    col.classList.toggle("ps-xs", cw < 36);
    const pos: [number, number, number][] = new Array(els.length); // x, y, z
    const up: boolean[] = new Array(els.length).fill(true);
    where = new Array(els.length);
    // tableau: fan each pile down, squeezed to fit the board's height
    const avail = G.H - G.tabY - G.g;
    const dd0 = Math.max(4, ch * 0.11), du0 = Math.min(ch * (G.land ? 0.23 : 0.27), 34);
    for (let p = 0; p < st.t.length; p++) {
      const pile = st.t[p], nd = st.down[p], nu = pile.length - nd;
      let dd = dd0, du = du0;
      const need = ch + nd * dd + Math.max(0, nu - 1) * du;
      if (need > avail && pile.length > 1) { const f = Math.max(0.15, (avail - ch) / (nd * dd + Math.max(0, nu - 1) * du)); dd *= f; du *= f; }
      let y = G.tabY;
      pile.forEach((u, i) => {
        pos[u] = [G.tabX[p], y, 10 + i]; up[u] = i >= nd; where[u] = { p, i };
        y += i < nd ? dd : du;
      });
    }
    // stock
    const sk = st.stock;
    sk.forEach((u, i) => {
      let x = G.stock[0], y = G.stock[1];
      if (st.kind === "s") { const grp = Math.floor(i / 10); x -= (Math.ceil(sk.length / 10) - 1 - grp) * Math.max(3, cw * 0.12); }
      else y -= Math.floor(i / 8) * 0.6;
      pos[u] = [x, y, 10 + i]; up[u] = false; where[u] = { p: STOCK, i };
    });
    // waste (Klondike): the top cards fanned (three when drawing three)
    const wl = st.waste.length, fanN = st.draw === 3 ? Math.min(3, wl) : Math.min(1, wl);
    st.waste.forEach((u, i) => {
      const j = i - (wl - fanN);
      const f = j > 0 ? j : 0;
      pos[u] = [G.waste[0] + f * G.fanX, G.waste[1] + f * G.fanY, 10 + i]; where[u] = { p: WASTE, i };
    });
    // foundations (Klondike)
    if (st.kind === "k") for (let su = 0; su < 4; su++) {
      const slot = G.found[FOUND_ORDER.indexOf(su)];
      for (let r = 0; r < st.f[su]; r++) { const u = su * 13 + r; pos[u] = [slot[0], slot[1], 10 + r]; where[u] = { p: F0 + su, i: r }; }
    }
    // finished runs (Spider): each run a small stack, King on top
    if (st.kind === "s") {
      const inPlay = new Set<number>([...st.t.flat(), ...st.stock]);
      const gone = els.map((_, u) => u).filter((u) => !inPlay.has(u));
      // group the gone cards into runs by suit, 13 at a time (which copy doesn't matter)
      const bySuit = new Map<number, number[]>();
      for (const u of gone) { const s = suitOf(st, u); if (!bySuit.has(s)) bySuit.set(s, []); bySuit.get(s)!.push(u); }
      const step = G.land ? Math.min(ch * 0.2, (G.H - G.runs[1] - ch - G.g) / 7) : Math.min(cw * 0.5, (G.tabX[Math.max(0, st.t.length - 3)] - G.runs[0]) / 8);
      st.runs.forEach((su, ri) => {
        const list = bySuit.get(su)!;
        const run = list.splice(0, 13).sort((a, b) => rankOf(b) - rankOf(a)); // K first (bottom) … A? King shows on top:
        run.reverse(); // A at the bottom, K on top
        run.forEach((u, i) => {
          pos[u] = [G.runs[0] + (G.land ? 0 : ri * step), G.runs[1] + (G.land ? ri * step : 0), 200 + ri * 20 + i];
          where[u] = { p: RUNS, i };
        });
      });
    }
    // apply
    for (let u = 0; u < els.length; u++) {
      const el = els[u], q = pos[u];
      if (!q) continue;
      const wasDn = el.classList.contains("dn");
      if (wasDn === up[u]) {
        el.classList.toggle("dn", !up[u]);
        if (up[u] && !instant && !reduced()) { el.classList.remove("flip"); void el.offsetWidth; el.classList.add("flip"); }
      }
      if (instant) el.style.transition = "none";
      el.style.transform = `translate(${Math.round(q[0])}px, ${Math.round(q[1])}px)`;
      if (!el.classList.contains("lift")) el.style.zIndex = String(q[2]);
      const w = where[u];
      const deep = !!w && (w.p === STOCK ? w.i < st.stock.length - 2 : w.p === WASTE ? w.i < st.waste.length - 3 : isF(w.p) ? w.i < st.f[w.p - F0] - 2 : w.p === RUNS ? w.i % 13 < 11 : false);
      el.classList.toggle("deep", deep);
      el.dataset.z = String(q[2]);
      if (instant) { void el.offsetWidth; el.style.transition = ""; }
      const live = up[u] && where[u] && (where[u].p < st.t.length || where[u].p === WASTE || isF(where[u].p));
      if (live) { el.setAttribute("tabindex", "0"); el.setAttribute("role", "button"); } else { el.removeAttribute("tabindex"); el.removeAttribute("role"); }
      el.setAttribute("aria-hidden", up[u] ? "false" : "true");
    }
    paintSlots(G);
  }
  function paintSlots(G: Geo) {
    const { cw, ch } = G;
    const slot = (p: number, x: number, y: number, cls: string, inner = "", label = "") => {
      const el = h("div", { class: "ps-slot " + cls, "data-p": p, style: `transform:translate(${Math.round(x)}px,${Math.round(y)}px);width:${cw}px;height:${ch}px`, html: inner });
      if (label) { el.setAttribute("aria-label", label); el.setAttribute("role", "button"); el.setAttribute("tabindex", "0"); }
      return el;
    };
    const kids: HTMLElement[] = [];
    st.t.forEach((_, p) => kids.push(slot(p, G.tabX[p], G.tabY, "tab" + (hintM && hintM.k === "mv" && hintM.b === p ? " hint" : ""), o.kind === "k" ? "<b>K</b>" : "")));
    const canDraw = o.kind === "k" ? st.stock.length || st.waste.length : st.stock.length;
    const stockLabel = o.kind === "k"
      ? (st.stock.length ? L(`Deste: ${st.stock.length} kart, çek`, `Stock: ${st.stock.length} cards, draw`) : st.waste.length ? L("Desteyi yeniden çevir", "Turn the waste over") : L("Deste boş", "Stock empty"))
      : (st.stock.length ? L(`Deste: ${st.stock.length / 10} dağıtım kaldı`, `Stock: ${st.stock.length / 10} deals left`) : L("Deste boş", "Stock empty"));
    kids.push(slot(STOCK, G.stock[0], G.stock[1], "stock" + (canDraw ? " live" : "") + (hintM && (hintM.k === "draw" || hintM.k === "deal") ? " hint" : ""),
      o.kind === "k" && !st.stock.length && st.waste.length ? `<i>${IC.recycle}</i>` : "", stockLabel));
    if (o.kind === "k") {
      kids.push(slot(WASTE, G.waste[0], G.waste[1], "waste"));
      FOUND_ORDER.forEach((su, i) => kids.push(slot(F0 + su, G.found[i][0], G.found[i][1], "found" + (su === 1 || su === 2 ? " red" : "") + (hintM && hintM.k === "mv" && hintM.b === F0 + su ? " hint" : ""), `<i>${suitSvg(su)}</i>`)));
    } else {
      kids.push(slot(RUNS, G.runs[0], G.runs[1], "runs", `<small>${st.runs.length}/8</small>`));
    }
    slotsEl.replaceChildren(...kids);
    // the stock's label sits on the top card too (it's what you tap)
    const topStock = top(st.stock);
    if (topStock !== undefined) { els[topStock].setAttribute("role", "button"); els[topStock].setAttribute("tabindex", "0"); els[topStock].setAttribute("aria-hidden", "false"); els[topStock].setAttribute("aria-label", stockLabel); }
    // hint glow on cards
    els.forEach((el) => el.classList.remove("hint"));
    if (hintM && hintM.k === "mv") hintCards(hintM).forEach((u) => els[u].classList.add("hint"));
  }
  function hintCards(m: Move): number[] {
    if (m.k !== "mv") return [];
    if (m.a === WASTE) return [top(st.waste)!];
    if (isF(m.a)) return [(m.a - F0) * 13 + st.f[m.a - F0] - 1];
    return st.t[m.a].slice(st.t[m.a].length - m.n);
  }
  /** The first deal: every card starts on the stock and flies out, one after another. */
  function dealIn() {
    const G = geo = measure();
    for (const el of els) { el.style.transition = "none"; el.style.transform = `translate(${G.stock[0]}px, ${G.stock[1]}px)`; el.classList.add("dn"); }
    void cardsEl.offsetWidth;
    const order = st.t.flatMap((p, i) => p.map((u, j) => ({ u, k: j * st.t.length + i }))).sort((a, b) => a.k - b.k);
    const rm = reduced();
    order.forEach(({ u }, i) => { els[u].style.transition = ""; els[u].style.transitionDelay = rm ? "0s" : `${Math.min(i * 22, 1200)}ms`; });
    for (const u of st.stock) els[u].style.transition = "";
    layout();
    setTimeout(() => { for (const el of els) el.style.transitionDelay = ""; }, 1500);
  }

  // ----- painting
  function paint() {
    if (!geo || geo.W !== board.clientWidth || geo.H !== board.clientHeight) layout(true);
    else layout();
    paintHud();
    paintBar();
    paintMsg();
    paintConsole();
  }
  function paintHud() {
    const tot = total(st);
    hud.innerHTML = `<span class="ps-v">${esc(vname(o))}</span><span title="${esc(L("Dağıtım numarası", "Deal number"))}">#${seed % 100000}</span>` +
      `${proof?.status === "win" ? `<span class="ps-ok" title="${esc(L("Çözücü bu dağıtımın çözümünü buldu", "The solver found a solution for this deal"))}">✓ ${L("kazanılabilir", "winnable")}</span>` : ""}` +
      `<span class="ps-sp"></span><span class="ps-t">${clockText(elapsed)}</span><span>${st.moves} ${L("hamle", "moves")}</span><span class="ps-h">${home(st)}/${tot}</span>`;
  }
  function tick() { const t = hud.querySelector(".ps-t"); if (t) t.textContent = clockText(elapsed); }
  function paintBar() {
    const canUndo = hist.length > 0 && !racing && mode === "play" && !autoplay;
    const playing = mode === "play" && !over && !autoplay;
    const fin = playing && canAutoFinish(st);
    const btns: { icon: string; label: string; onclick: () => void; on?: boolean; off?: boolean; cls?: string }[] = [
      { icon: IC.undo, label: L("Geri al", "Undo"), onclick: () => undo(), off: !canUndo },
      { icon: IC.hint, label: L("İpucu", "Hint"), onclick: () => hint(), off: !playing || racing },
      fin ? { icon: IC.auto, label: L("Bitir", "Finish"), onclick: () => autoFinish(), cls: "go" } : { icon: IC.solve, label: L("Çözücü", "Solver"), onclick: () => runSolver(true), off: racing },
      racing ? { icon: IC.flag, label: L("Pes et", "Give up"), onclick: () => giveUp(), off: over } : { icon: IC.ai, label: mode === "watch" ? L("Sen oyna", "You play") : L("AI oynasın", "AI plays"), onclick: () => setMode(mode === "watch" ? "play" : "watch"), on: mode === "watch" },
      { icon: IC.gear, label: L("Ayarlar", "Settings"), onclick: () => settings.open() },
      { icon: IC.plus, label: L("Yeni", "New"), onclick: () => newGame(), off: racing },
    ];
    bar.replaceChildren(...btns.map((b) => h("button", { class: "ps-q" + (b.on ? " on" : "") + (b.cls ? " " + b.cls : ""), type: "button", "aria-label": b.label, title: b.label, disabled: !!b.off, onclick: () => b.onclick() }, h("span", { html: b.icon }), h("small", {}, b.label))));
    sidePanel.buttons(btns.map((b) => ({ icon: b.icon, label: b.label, onclick: b.onclick, on: b.on || b.cls === "go", off: b.off })));
    giveBtn.hidden = !racing;
  }
  function paintMsg() {
    msgEl.textContent = note;
    msgEl.classList.toggle("on", !!note);
  }
  function flash(w: Why | string) {
    const msg: Record<string, string> = {
      rule: o.kind === "k" ? L("Bir büyük ve ters renkli kartın üstüne gider.", "It goes on a card one higher of the other colour.") : L("Bir büyük kartın üstüne gider.", "It goes on a card one higher."),
      king: L("Boş sütuna yalnız Papaz gider.", "Only a King goes to an empty column."),
      run: L("Yalnız aynı renkten sıralı kartlar birlikte taşınır.", "Only a run of one suit moves together."),
      found: L("Temele aynı türden bir sonraki kart gider.", "A foundation takes the next card of its suit."),
      empty: L("Dağıtmadan önce her sütunda en az bir kart olmalı.", "Every column needs a card before you deal."),
      none: L("Bu kart şimdi hiçbir yere gidemez.", "That card can't go anywhere now."),
      stuck: L("Hamle kalmadı. Geri alabilir ya da yeni oyun açabilirsin.", "No moves left. Undo, or start a new game."),
    };
    note = msg[w] ?? w;
    paintMsg();
    clearTimeout(noteT);
    noteT = window.setTimeout(() => { note = ""; paintMsg(); }, 2600);
  }
  function status() {
    if (over) return;
    if (racing) { host.status(`${L("Yarış", "Race")} · ${home(st)}/${total(st)}`); return; }
    if (autoplay) { host.status(`<span class="spin"></span> ${L("Çözücünün yolu oynanıyor", "Playing the solver's line")}`); return; }
    if (mode === "watch") { host.status(`<span class="spin"></span> ${L("AI oynuyor", "The AI is playing")} · ${levelName(level)}`); return; }
    host.status(o.kind === "k" ? L("Kartları temellere diz", "Build the foundations") : L("Aynı renkten sıralar kur", "Build one-suit runs"));
  }
  const levelName = (v: Level) => ({ easy: L("Kolay", "Easy"), normal: L("Normal", "Normal"), hard: L("Zor", "Hard") })[v];

  // ----- moves
  function doMove(m: Move, by: "me" | "ai"): boolean {
    if (over) return false;
    const w = why(st, m);
    if (w) { if (by === "me") { flash(w); pasyansS.back(); } return false; }
    const before = st;
    const { s, fx } = apply(st, m);
    hist.push(before);
    if (hist.length > 2000) hist.shift();
    st = s;
    if (!started) started = true;
    if (by === "me" && !humanMoved && !racing && mode === "play" && !autoplay) { humanMoved = true; statsFor(o).add({ played: 1 }); }
    hintM = null;
    drawRun = m.k === "draw" ? drawRun + 1 : 0;
    const k = key(st);
    seenKeys.push(k);
    if (seenKeys.length > 3000) seenKeys.splice(0, 1000);
    const sc = score(st);
    if (sc > bestSc + 0.01) { bestSc = sc; stall = 0; } else stall++;
    if (solveRes && solveRes.status === "win" && solveRes.line[0] && sameMove(solveRes.line[0], m)) solveRes = { ...solveRes, line: solveRes.line.slice(1) };
    else if (solveRes) solveRes = null;
    lift(fx);
    sounds(m, fx);
    paint();
    report();
    afterMove();
    return true;
  }
  /** Moving cards ride above the others until they land. */
  function lift(fx: Fx) {
    const ids = fx.cards;
    ids.forEach((u, i) => { const el = els[u]; el.classList.add("lift"); el.style.zIndex = String(900 + i); });
    const t = reduced() ? 0 : 260;
    setTimeout(() => ids.forEach((u) => { const el = els[u]; el.classList.remove("lift"); el.style.zIndex = el.dataset.z ?? ""; }), t);
  }
  function sounds(m: Move, fx: Fx) {
    const x = (u: number) => panOf(els[u], 0.5);
    if (m.k === "draw") { if (fx.recycled) pasyansS.recycle(); else pasyansS.draw(fx.cards.length > 1); }
    else if (m.k === "deal") pasyansS.deal10();
    else if (isF(m.b)) pasyansS.home(x(fx.cards[0]));
    else if (m.n > 1) pasyansS.run(x(fx.cards[0]));
    else pasyansS.place(x(fx.cards[0]));
    if (fx.flipped.length) pasyansS.flip(panOf(els[top(st.t[fx.flipped[0]])!], 0.5));
    if (fx.run >= 0) setTimeout(() => pasyansS.sweep(), 240);
  }
  const sameMove = (a: Move, b: Move) => a.k === b.k && (a.k !== "mv" || (b.k === "mv" && a.a === b.a && a.b === b.b && a.n === b.n));

  function afterMove() {
    if (won(st)) { win(); return; }
    if (mode === "play" && !autoplay && !racing && stuck()) flash("stuck");
    if (racing && stuck()) flash("stuck");
    status();
  }
  function stuck(): boolean {
    if (o.kind === "k") return edges(st, true).length === 0;
    return edges(st, false).length === 0;
  }
  function win() {
    over = true;
    clearTimeout(aiT);
    autoplay = null;
    const t = elapsed;
    const byAI = mode === "watch" || assisted;
    const rec = statsFor(o);
    let newBest = "";
    const who = mode === "watch" ? L("AI bitirdi", "The AI finished") : assisted ? L("Çözücü bitirdi", "The solver finished") : L("Bitirdin!", "You did it!");
    if (!byAI && !racing) {
      const r0 = rec.get();
      const streak = r0.streak + 1;
      if (!humanMoved) rec.add({ played: 1 });
      rec.add({ won: 1 });
      rec.set({ streak, bestStreak: Math.max(r0.bestStreak, streak), bestTime: r0.bestTime ? Math.min(r0.bestTime, t) : t, bestMoves: r0.bestMoves ? Math.min(r0.bestMoves, st.moves) : st.moves });
      if (!r0.bestTime || t < r0.bestTime) newBest = L("Yeni rekor: en hızlı!", "New record: fastest!");
      else if (!r0.bestMoves || st.moves < r0.bestMoves) newBest = L("Yeni rekor: en az hamle!", "New record: fewest moves!");
      bump("pasyans", "w");
    }
    if (mode === "watch") rec.add({ aiPlayed: 1, aiWon: 1 });
    humanMoved = false;
    sfx.win();
    pasyansS.shuffle(1.4);
    board.classList.remove("won"); void board.offsetWidth; board.classList.add("won");
    host.status(`${who} · ${clockText(t)} · ${st.moves} ${L("hamle", "moves")}`, "good");
    report();
    recEl.replaceChildren();
    paintConsole();
    paintBar();
    setTimeout(() => {
      if (host.closed || !over) return;
      end.show({
        title: who,
        sub: `${clockText(t)} · ${st.moves} ${L("hamle", "moves")}${undos ? " · " + L(`${undos} geri alma`, `${undos} undos`) : ""}${hints ? " · " + L(`${hints} ipucu`, `${hints} hints`) : ""}${newBest ? " · " + newBest : ""}${racing ? " · " + L("diğerleri bekleniyor…", "waiting for the others…") : ""}`,
        tone: "good", icon: ICON.trophy,
        actions: racing ? [] : [{ label: L("Yeni oyun", "New game"), pri: true, onclick: () => newGame() }, { label: L("Aynı dağıtım", "Same deal"), onclick: () => replay() }],
      });
    }, reduced() ? 100 : 1100);
  }
  function giveUp() {
    if (over) return;
    gaveUp = true; over = true;
    clearTimeout(aiT);
    report();
    if (!racing && humanMoved) { statsFor(o).set({ streak: 0 }); bump("pasyans", "l"); humanMoved = false; }
    sfx.lose();
    host.status(L("Pes ettin", "You gave up"), "bad");
    end.show({ title: L("Pes ettin", "You gave up"), sub: racing ? L("Diğerleri bitirince sıralama gelir.", "The ranking comes when the others finish.") : `${home(st)}/${total(st)}`, tone: "bad", icon: ICON.flag,
      actions: racing ? [] : [{ label: L("Yeni oyun", "New game"), pri: true, onclick: () => newGame() }] });
    paintBar();
  }
  function undo() {
    if (!hist.length || racing || mode !== "play" || autoplay) return;
    if (over && !gaveUp) return;
    st = hist.pop()!;
    undos++;
    over = false; gaveUp = false;
    end.hide();
    hintM = null; solveRes = null;
    pasyansS.lift();
    paint();
    status();
  }
  function stockTap() {
    if (mode !== "play" || over || autoplay) return;
    const m: Move = o.kind === "k" ? { k: "draw" } : { k: "deal" };
    doMove(m, "me");
  }
  function tapCard(u: number) {
    if (mode !== "play" || over || autoplay) return;
    const w = where[u];
    if (!w) return;
    if (w.p === STOCK) { stockTap(); return; }
    if (els[u].classList.contains("dn")) return;
    let a = w.p, n = 1;
    if (a === WASTE) { if (u !== top(st.waste)) return; }
    else if (isF(a)) { if (w.i !== st.f[a - F0] - 1) return; }
    else if (a < st.t.length) { n = st.t[a].length - w.i; if (n > movable(st, a)) { flash(st.kind === "s" ? "run" : "none"); shake(u); return; } }
    else return;
    const b = autoDest(st, a, n);
    if (b === null) { flash("none"); shake(u); pasyansS.back(); return; }
    doMove({ k: "mv", a, b, n }, "me");
  }
  function shake(u: number) { const el = els[u]; el.classList.remove("shake"); void el.offsetWidth; el.classList.add("shake"); }

  // ----- pointer: tap or drag
  let dr: { u: number; ids: number[]; a: number; n: number; x: number; y: number; id: number; drag: boolean; base: [number, number][] } | null = null;
  board.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    pasyansS.warm();
    const t = e.target as HTMLElement;
    const slot = t.closest<HTMLElement>(".ps-slot");
    const cel = t.closest<HTMLElement>(".ps-c");
    if (!cel) { if (slot && Number(slot.dataset.p) === STOCK) stockTap(); return; }
    const u = Number(cel.dataset.u), w = where[u];
    if (!w || mode !== "play" || over || autoplay) return;
    if (w.p === STOCK) { stockTap(); return; }
    if (cel.classList.contains("dn")) return;
    let a = w.p, n = 1;
    if (a < st.t.length) n = st.t[a].length - w.i;
    else if (a === WASTE && u !== top(st.waste)) return;
    else if (isF(a) && w.i !== st.f[a - F0] - 1) return;
    const ids = a < st.t.length ? st.t[a].slice(w.i) : [u];
    const base = ids.map((x) => { const m = /translate\((-?[\d.]+)px, (-?[\d.]+)px\)/.exec(els[x].style.transform); return [m ? Number(m[1]) : 0, m ? Number(m[2]) : 0] as [number, number]; });
    dr = { u, ids, a, n, x: e.clientX, y: e.clientY, id: e.pointerId, drag: false, base };
    try { board.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    e.preventDefault();
  });
  board.addEventListener("pointermove", (e) => {
    if (!dr || e.pointerId !== dr.id) return;
    const dx = e.clientX - dr.x, dy = e.clientY - dr.y;
    if (!dr.drag && Math.hypot(dx, dy) > 7) {
      if (dr.a < st.t.length && dr.n > movable(st, dr.a)) { flash(st.kind === "s" ? "run" : "none"); shake(dr.u); dr = null; return; }
      dr.drag = true; pasyansS.lift(panOf(els[dr.u], 0.5));
      dr.ids.forEach((x, i) => { els[x].classList.add("drag"); els[x].style.zIndex = String(2000 + i); });
    }
    if (dr.drag) dr.ids.forEach((x, i) => { els[x].style.transform = `translate(${dr!.base[i][0] + dx}px, ${dr!.base[i][1] + dy}px)`; });
  });
  const endDrag = (e: PointerEvent, cancel = false) => {
    if (!dr || e.pointerId !== dr.id) return;
    const d = dr; dr = null;
    if (!d.drag) { if (!cancel) tapCard(d.u); return; }
    d.ids.forEach((x) => { els[x].classList.remove("drag"); els[x].style.zIndex = els[x].dataset.z ?? ""; });
    const b = cancel ? null : dropTarget(d, e.clientX - d.x, e.clientY - d.y);
    if (b === null || !doMove({ k: "mv", a: d.a, b, n: d.n }, "me")) { if (b === null) pasyansS.back(); layout(); }
  };
  board.addEventListener("pointerup", (e) => endDrag(e));
  board.addEventListener("pointercancel", (e) => endDrag(e, true));
  /** The pile under the dragged card's centre (foundations take single cards). */
  function dropTarget(d: { a: number; n: number; base: [number, number][] }, dx: number, dy: number): number | null {
    const G = geo!;
    const cx = d.base[0][0] + dx + G.cw / 2, cy = d.base[0][1] + dy + G.ch / 2;
    let best: number | null = null, bd = 1e9;
    const consider = (p: number, x: number, y0: number, y1: number) => {
      if (p === d.a) return;
      if (cx < x - G.g * 0.6 || cx > x + G.cw + G.g * 0.6 || cy < y0 - G.ch * 0.5 || cy > y1 + G.ch * 0.6) return;
      const dist = Math.abs(cx - (x + G.cw / 2)) + Math.max(0, y0 - cy) * 0.3;
      if (dist < bd) { bd = dist; best = p; }
    };
    st.t.forEach((pile, p) => {
      const topU = top(pile);
      const yEnd = topU !== undefined ? Number(/, (-?[\d.]+)px\)/.exec(els[topU].style.transform)?.[1] ?? G.tabY) + G.ch : G.tabY + G.ch;
      consider(p, G.tabX[p], G.tabY, Math.max(yEnd, G.tabY + G.ch));
    });
    if (o.kind === "k" && d.n === 1) FOUND_ORDER.forEach((su, i) => consider(F0 + su, G.found[i][0], G.found[i][1], G.found[i][1] + G.ch));
    if (best !== null && isF(best) && d.a !== WASTE && !isF(d.a)) {
      // any foundation slot means "home": the card's own suit
      const u = d.a < st.t.length ? st.t[d.a][st.t[d.a].length - 1] : top(st.waste)!;
      best = F0 + suitOf(st, u);
    } else if (best !== null && isF(best) && d.a === WASTE) best = F0 + suitOf(st, top(st.waste)!);
    return best;
  }
  board.addEventListener("keydown", (e) => {
    const t = e.target as HTMLElement;
    if (e.key !== "Enter" && e.key !== " ") return;
    const cel = t.closest<HTMLElement>(".ps-c"), slot = t.closest<HTMLElement>(".ps-slot");
    if (cel) { e.preventDefault(); tapCard(Number(cel.dataset.u)); }
    else if (slot && Number(slot.dataset.p) === STOCK) { e.preventDefault(); stockTap(); }
  });
  host.on("keydown", (e) => {
    if (settings.isOpen || (e.target as HTMLElement).closest?.("input, textarea")) return;
    const free = e.target === document.body || (e.target as HTMLElement).closest?.(".ps-board");
    if ((e.key === "z" || e.key === "Z") && (e.ctrlKey || e.metaKey || free)) { e.preventDefault(); undo(); }
    else if ((e.key === "d" || e.key === "D") && free) stockTap();
    else if ((e.key === "h" || e.key === "H") && free) hint();
  });

  // ----- hint: what the normal player would do (it only uses what you can see)
  let hintSeq = 0;
  function hint() {
    if (mode !== "play" || over || racing || autoplay) return;
    const my = ++hintSeq, at = st;
    hints++;
    host.status(`<span class="spin"></span> ${L("Düşünüyorum…", "Thinking…")}`);
    think<Choice>("pasyans.choose", { s: st, level: "normal", seed: (Math.random() * 1e9) | 0, seen: seenKeys.slice(-400) }).promise.then((c) => {
      if (my !== hintSeq || at !== st || host.closed) return;
      thought = { c, level: "normal", at: Date.now(), hint: true };
      status();
      if (!c.m) { flash("stuck"); paintConsole(); return; }
      hintM = c.m;
      note = L("İpucu: ", "Hint: ") + moveText(c.m, true);
      clearTimeout(noteT);
      paintMsg();
      layout();
      paintConsole();
      clearTimeout(hintT);
      hintT = window.setTimeout(() => { hintM = null; note = ""; paintMsg(); layout(); }, 3600);
    }).catch(() => status());
  }
  function moveText(m: Move, plain = false): string {
    const c = (u: number) => plain ? cardName(suitOf(st, u), rankOf(u)) : chip(suitOf(st, u), rankOf(u));
    if (m.k === "draw") return st.stock.length ? L("desteden kart çek", "draw from the stock") : L("desteyi çevir", "turn the waste over");
    if (m.k === "deal") return L("yeni sıra dağıt", "deal a new row");
    const u = m.a === WASTE ? top(st.waste) : isF(m.a) ? (m.a - F0) * 13 + st.f[m.a - F0] - 1 : st.t[m.a]?.[st.t[m.a].length - m.n];
    if (u === undefined) return "?";
    const what = c(u) + (m.n > 1 ? L(` (+${m.n - 1})`, ` (+${m.n - 1})`) : "");
    const to = isF(m.b) ? L("temele", "home") : !st.t[m.b].length ? L(`boş sütuna`, `empty column`) : L(`${m.b + 1}. sütuna`, `column ${m.b + 1}`) + (plain ? "" : " " + c(top(st.t[m.b])!));
    return `${what} → ${to}`;
  }

  // ----- auto-finish
  function autoFinish() {
    if (!canAutoFinish(st) || over) return;
    if (o.kind === "k") {
      const ms = finishKlondike(st);
      if (ms) { playLine(ms, 95); return; }
    }
    runSolver(false, true);
  }
  /** Plays a list of moves with a short gap (auto-finish, the solver's line). */
  function playLine(ms: Move[], gap: number, assist = false) {
    if (assist) assisted = true;
    autoplay = ms.slice();
    const my = epoch;
    paintBar(); status();
    const step = () => {
      if (my !== epoch || host.closed || !autoplay) return;
      if (document.hidden) { aiT = window.setTimeout(step, 400); return; }
      const m = autoplay.shift();
      if (!m) { autoplay = null; paintBar(); status(); return; }
      if (!doMove(m, "ai")) { autoplay = null; paintBar(); status(); return; }
      if (!autoplay || !autoplay.length) { autoplay = null; paintBar(); status(); return; }
      aiT = window.setTimeout(step, gap * SPEED);
    };
    step();
  }

  // ----- the solver (it sees the face-down cards: it answers "could this deal be won from here?")
  let solveSeq = 0;
  function runSolver(scroll: boolean, thenPlay = false) {
    if (racing) return;
    const my = ++solveSeq;
    const at = st;
    solveProg = { nodes: 0, depth: 0, best: home(st), ms: 0 };
    solveRes = null;
    paintSolver();
    if (scroll) openConsole(solverEl);
    const job = think<{ status: Status; line: Move[]; len: number; nodes: number; ms: number; best: number }>("pasyans.solve", { s: st, nodes: 400000, ms: 9000, prove: true }, (p: Prog) => {
      if (my !== solveSeq || host.closed) return;
      solveProg = p; paintSolver();
    });
    solveJob = job;
    job.promise.then((r) => {
      if (host.closed || my !== solveSeq) return;
      if (at !== st) { solveProg = null; paintSolver(); return; }
      solveRes = { ...r, at: Date.now() };
      solveProg = null;
      paintSolver();
      if (thenPlay && r.status === "win") playLine(r.line, 120);
    }).catch(() => { if (my === solveSeq) { solveProg = null; paintSolver(); } });
  }
  function openConsole(sec: HTMLElement) {
    if (col.classList.contains("k-land")) document.documentElement.classList.add("tb-con");
    const s = sec.closest(".sec") as HTMLElement | null;
    s?.parentElement?.scrollTo?.({ left: s.offsetLeft - (s.parentElement?.offsetLeft ?? 0), behavior: "smooth" });
  }

  // ----- the AI player
  function scheduleAI(delay?: number) {
    clearTimeout(aiT);
    if (mode !== "watch" || over || racing || host.closed) return;
    const my = epoch;
    aiT = window.setTimeout(() => aiStep(my), (delay ?? DELAYS[speed] ?? 320) * SPEED);
  }
  function aiStep(my: number) {
    if (my !== epoch || mode !== "watch" || over || host.closed) return;
    if (document.hidden) { aiT = window.setTimeout(() => aiStep(my), 500); return; }
    if (stall > (o.kind === "k" ? 90 : 120)) { aiQuit(); return; }
    if (aiLine && aiLine.length) {
      const m = aiLine.shift()!;
      if (doMove(m, "ai")) { scheduleAI(); return; }
      aiLine = null;
    }
    const at = st;
    aiJob = think<Choice>("pasyans.choose", { s: st, level, seed: (Math.random() * 1e9) | 0, seen: seenKeys.slice(-600) });
    aiJob.promise.then((c) => {
      aiJob = null;
      if (my !== epoch || at !== st || mode !== "watch" || host.closed) return;
      thought = { c, level, at: Date.now() };
      paintConsole();
      if (!c.m) { aiQuit(); return; }
      if (c.line) aiLine = c.line.slice(1);
      // loops through the stock without playing anything: give up
      if (c.m.k === "draw" && drawRun > 3 * (st.stock.length + st.waste.length) + 3) { aiQuit(); return; }
      if (!doMove(c.m, "ai")) { aiQuit(); return; }
      scheduleAI();
    }).catch(() => { aiJob = null; });
  }
  function aiQuit() {
    over = true;
    statsFor(o).add({ aiPlayed: 1 });
    host.status(L("AI takıldı: bu yoldan çıkış göremedi", "The AI is stuck: it sees no way on"), "bad");
    end.show({ title: L("AI takıldı", "The AI is stuck"), sub: `${home(st)}/${total(st)} · ${levelName(level)}${level !== "hard" ? " · " + L("Zor seviye kapalı kartları da görür.", "Hard also sees the face-down cards.") : ""}`, tone: "warn", icon: ICON.cross,
      actions: [{ label: L("Yeni oyun", "New game"), pri: true, onclick: () => newGame() }, { label: L("Aynı dağıtım", "Same deal"), onclick: () => replay() }] });
    recEl.replaceChildren();
    paintConsole(); paintBar();
  }

  // ----- console painting
  function paintConsole() {
    paintSolver();
    paintAI();
    if (!recEl.childElementCount) paintRecords();
    if (!rulesEl.childElementCount || rulesEl.dataset.k !== o.kind) paintRules();
  }
  function paintSolver() {
    const tot = total(st);
    const parts: string[] = [];
    if (proof && proof.status === "win" && !solveRes && !solveProg) parts.push(`<p class="ps-p"><b class="ps-good">✓ ${L("Kazanılabilir dağıtım", "A winnable deal")}</b> · ${L(`çözücü dağıtmadan önce ${proof.len} hamlelik bir çözüm buldu`, `before dealing, the solver found a ${proof.len}-move solution`)}${proof.nodes ? L(` (${fmt(proof.nodes)} konum, ${proof.tried}. denemede).`, ` (${fmt(proof.nodes)} positions, try ${proof.tried}).`) : "."}</p>`);
    if (solveProg) {
      const p = solveProg;
      parts.push(`<div class="ps-prog"><span class="spin"></span> <b>${L("Aranıyor…", "Searching…")}</b> <span>${fmt(p.nodes)} ${L("konum", "positions")} · ${L("derinlik", "depth")} ${p.depth} · ${(p.ms / 1000).toFixed(1)} ${L("sn", "s")}</span></div>` +
        `<div class="ps-meter"><i style="width:${Math.round((p.best / tot) * 100)}%"></i></div><p class="ps-p">${L(`En iyi konumda ${p.best}/${tot} kart evde.`, `Best position so far: ${p.best}/${tot} cards home.`)}</p>`);
    } else if (solveRes) {
      const r = solveRes;
      const head = r.status === "win" ? `<b class="ps-good">✓ ${L("Kazanılabilir", "Winnable")}</b> · ${L(`buradan ${r.line.length} hamlelik bir çözüm var`, `a ${r.line.length}-move solution from here`)}`
        : r.status === "lose" ? `<b class="ps-bad">✕ ${L("Kazanılamaz", "Not winnable")}</b> · ${L("buradan ulaşılabilecek her konum tarandı, hiçbirinde kazanılmıyor", "every position reachable from here was searched; none wins")}`
        : `<b class="ps-warn">? ${L("Bilinmiyor", "Unknown")}</b> · ${L("bu bütçede çözüm bulunamadı", "no solution within the budget")}`;
      parts.push(`<p class="ps-p">${head}</p><p class="ps-meta">${fmt(r.nodes)} ${L("konum", "positions")} · ${r.ms} ms · ${L("en iyi", "best")} ${r.best}/${tot}</p>`);
      if (r.status === "win" && r.line.length) parts.push(`<p class="ps-p">${L("Sıradaki adım", "Next step")}: ${moveText(r.line[0])}</p>`);
    }
    const btns = h("div", { class: "ps-acts" },
      h("button", { class: "btn", type: "button", disabled: racing || !!solveProg, onclick: () => runSolver(false) }, L("Kazanılabilir mi?", "Is it winnable?")),
      solveRes && solveRes.status === "win" && solveRes.line.length && !racing && !over ? h("button", { class: "btn pri", type: "button", onclick: () => { if (solveRes) playLine(solveRes.line, 140, true); } }, L("Çözümü oynat", "Play the solution")) : "");
    solverEl.replaceChildren(h("div", { html: parts.join("") }), btns,
      h("p", { class: "ps-p dim" }, racing ? L("Yarışta çözücü, ipucu ve geri alma kapalı.", "In a race the solver, hints and undo are off.")
        : L("Çözücü kapalı kartları da görür ve derinlemesine arar: konumları sütun sırasından bağımsız bir özetle hatırlar, kesin güvenli kartları hemen temele gönderir, destenin getirebileceği her kartı tek hamle sayar. Klondike'de arama bütçesi bitmeden konumlar tükenirse bu bir kanıttır: kazanılamaz.",
          "The solver sees the face-down cards and searches depth-first: it remembers positions by an order-free summary of the columns, sends provably safe cards home at once, and treats every card the stock can bring up as one move. In Klondike, running out of positions before the budget is a proof: it can't be won.")));
  }
  function paintAI() {
    const th = thought;
    const unseenCards = unseen(st);
    const uniq = new Map<number, number>();
    for (const u of unseenCards) { const k = suitOf(st, u) * 13 + rankOf(u); uniq.set(k, (uniq.get(k) ?? 0) + 1); }
    const sorted = [...uniq.entries()].sort((a, b) => a[0] - b[0]);
    const chips = sorted.map(([k, n]) => chip(Math.floor(k / 13), k % 13) + (n > 1 ? `<sup>×${n}</sup>` : "")).join("");
    let body = "";
    if (!th) body = `<p class="ps-p">${L("AI oynarken ya da ipucu isteyince burada hangi hamleleri tarttığını görürsün.", "When the AI plays or you ask for a hint, you'll see here which moves it weighed.")}</p>`;
    else {
      const c = th.c;
      const lv = th.hint ? L("İpucu · normal", "Hint · normal") : levelName(th.level);
      const head = th.level === "hard" && c.line ? L(`Zor: gerçek dağıtımı çözdü, ${c.line.length} hamlelik yolu izliyor.`, `Hard: solved the real deal and follows the ${c.line.length}-move line.`)
        : th.level === "easy" && !th.hint ? L(`Kolay: kapalı kartları bir kez tahmin edip ${c.nodes} konuma baktı.`, `Easy: guessed the face-down cards once and looked at ${c.nodes} positions.`)
        : L(`${c.samples} farklı tahminde kapalı kartları yeniden dağıttı, her birinde ileriye baktı; ${c.solved} tahminde kazanma yolu buldu.`, `It re-dealt the face-down cards ${c.samples} ways and looked ahead in each; found a win in ${c.solved}.`);
      const max = Math.max(1, ...c.cands.map((x) => x.wins));
      const rows = c.cands.map((x) => `<div class="${c.m && sameMove(x.m, c.m) ? "top" : ""}"><span>${moveText(x.m)}</span><i><u style="width:${Math.round((x.wins / max) * 100)}%"></u></i><b>${x.wins ? x.wins : "–"}</b><small>${x.sc >= 0 ? "+" : ""}${x.sc.toFixed(1)}</small></div>`).join("");
      body = `<p class="ps-th"><b>${esc(lv)}</b> · ${c.m ? moveText(c.m) : L("hamle yok", "no move")}</p><p class="ps-p">${head}</p>` +
        (c.cands.length ? `<div class="ps-mv"><div class="hd"><span>${L("Hamle", "Move")}</span><i></i><b>${L("oy", "votes")}</b><small>${L("puan", "score")}</small></div>${rows}</div>` : "") +
        `<p class="ps-meta">${fmt(c.nodes)} ${L("konum", "positions")} · ${c.ms} ms</p>`;
    }
    aiEl.innerHTML = body + `<p class="ps-p"><b>${L("Göremediğin kartlar", "Cards you can't see")}: ${unseenCards.length}</b> · ${L("Kolay ve Normal bunları bilmez; her tahminde bu kartları kapalı yerlere yeniden karıştırır. Zor hepsini görür.", "Easy and Normal don't know them; each guess shuffles these cards back into the hidden places. Hard sees them all.")}</p><div class="ps-unseen">${chips || `<span class="dim">${L("hiç yok", "none")}</span>`}</div>` +
      `<p class="ps-meta">${L("Konum puanı", "Position score")}: ${score(st).toFixed(1)} · ${L("kapalı", "face down")} ${hidden(st)} · ${L("yasal hamle", "legal moves")} ${legalMoves(st).length}</p>`;
  }
  function paintRecords() {
    const r = statsFor(o).get();
    const pct = r.played ? Math.round((r.won / r.played) * 100) : 0;
    recEl.innerHTML = `<p class="ps-th">${esc(vname(o))}</p><div class="ps-recs">` +
      [[`${r.won}/${r.played}`, L("kazandın", "won")], [L(`%${pct}`, `${pct}%`), L("oran", "rate")], [r.streak, L("seri", "streak")], [r.bestStreak, L("en uzun seri", "best streak")],
        [r.bestTime ? clockText(r.bestTime) : "–", L("en hızlı", "fastest")], [r.bestMoves || "–", L("en az hamle", "fewest moves")], [`${r.aiWon}/${r.aiPlayed}`, L("AI kazandı", "AI won")]]
        .map(([v, t]) => `<div><b>${v}</b><small>${t}</small></div>`).join("") + `</div>`;
  }
  function paintRules() {
    rulesEl.dataset.k = o.kind;
    rulesEl.innerHTML = o.kind === "k" ? L(
      `<p><b>Klondike</b> (Türkiye'de en çok bilinen pasyans): 52 kart. Yedi sütuna 1'den 7'ye kart dağıtılır, her sütunun en üstteki kartı açıktır; kalan 24 kart destedir.</p>
<ul><li><b>Amaç:</b> dört türü Astan Papaz'a temellere dizmek.</li>
<li><b>Sütunlar:</b> bir kart, bir büyük ve ters renkli kartın üstüne gider (kırmızı 6 siyah 7'ye). Açık kartlar sırasıyla birlikte taşınır. Boş sütuna yalnız Papaz (ya da Papaz'la başlayan sıra) gider.</li>
<li><b>Kapalı kartlar:</b> üstü açılınca kendiliğinden çevrilir.</li>
<li><b>Deste:</b> dokununca 1 ya da 3 kart açılır; yalnız en üstteki oynanır. Deste bitince açılanlar yeniden çevrilir, sınırsız.</li>
<li><b>Temelden geri:</b> temeldeki en üst kart sütuna geri alınabilir.</li></ul>
<p class="ps-var">Masadan masaya değişen kurallarda en yaygın olanı seçtik: sınırsız deste turu, temelden geri almaya izin. Puan yerine süre ve hamle sayılır.</p>`,
      `<p><b>Klondike</b>: 52 cards. Seven columns get 1 to 7 cards, the top card of each face up; the other 24 are the stock.</p>
<ul><li><b>Goal:</b> build all four suits from Ace to King on the foundations.</li>
<li><b>Columns:</b> a card goes on one rank higher of the other colour (a red 6 on a black 7). Face-up cards move together with what lies on them. Only a King (or a run starting with one) goes to an empty column.</li>
<li><b>Face-down cards</b> turn over by themselves once uncovered.</li>
<li><b>Stock:</b> tap it to turn 1 or 3 cards; only the top one plays. When it runs out, the waste turns back over, any number of times.</li>
<li><b>Back from home:</b> a foundation's top card may come back to a column.</li></ul>
<p class="ps-var">House rules vary; these are the most common: unlimited passes through the stock, taking cards back from the foundations allowed. Time and moves are counted instead of points.</p>`)
      : L(
      `<p><b>Örümcek</b>: iki deste, 104 kart. On sütun: ilk dördüne 6, diğerlerine 5 kart dağıtılır, en üstteki açıktır; kalan 50 kart 5 dağıtımlık destedir. 1 renkte hepsi maça, 2 renkte maça ve kupa, 4 renkte dört tür.</p>
<ul><li><b>Amaç:</b> aynı türden Papaz'dan Asa tam sıra kurmak: tamamlanan sıra kendiliğinden masadan kalkar. Sekiz sırayı kaldıran kazanır.</li>
<li><b>Sütunlar:</b> her kart bir büyüğün üstüne gider, tür fark etmez. Ama birlikte taşınabilen yalnız aynı türden sıralı kartlardır.</li>
<li><b>Boş sütun:</b> her kart ya da sıra gidebilir.</li>
<li><b>Deste:</b> dokununca her sütuna birer kart dağıtır; dağıtmadan önce hiçbir sütun boş olmamalı.</li></ul>
<p class="ps-var">Windows'taki yaygın kurallar: ilk dört sütunda 6 kart, boş sütun varken dağıtım yok. Puan yerine süre ve hamle sayılır.</p>`,
      `<p><b>Spider</b>: two decks, 104 cards. Ten columns: the first four get 6 cards, the rest 5, the top one face up; the other 50 make five deals in the stock. One suit: all spades; two: spades and hearts; four: all suits.</p>
<ul><li><b>Goal:</b> build full King-to-Ace runs of one suit; a finished run leaves the table by itself. Clear all eight to win.</li>
<li><b>Columns:</b> any card goes on one rank higher, whatever the suit. But only runs of one suit move together.</li>
<li><b>Empty column:</b> takes any card or run.</li>
<li><b>Stock:</b> tap it to deal one card onto every column; no column may be empty when you deal.</li></ul>
<p class="ps-var">The common Windows rules: six cards in the first four columns, no dealing onto an empty column. Time and moves are counted instead of points.</p>`);
  }

  // ----- the clock (it only runs while the game is on screen)
  let hudT = 0;
  host.loop((dt) => {
    if (started && !over && !document.hidden) {
      elapsed += dt * 1000;
      hudT += dt;
      if (hudT > 0.25) { hudT = 0; tick(); }
    }
  });
  const onVis = () => { if (!document.hidden && mode === "watch" && !over && !aiJob && !autoplay) scheduleAI(); };
  document.addEventListener("visibilitychange", onVis);
  host.onExit(() => document.removeEventListener("visibilitychange", onVis));

  // ----- resizing
  const relayout = () => { if (!host.closed) layout(true); };
  host.on("resize", () => requestAnimationFrame(relayout));
  const ro = typeof ResizeObserver === "function" ? new ResizeObserver(() => relayout()) : null;
  ro?.observe(board);
  host.onExit(() => ro?.disconnect());

  // ----- go
  paintRules();
  if (!race.active) newGame();
  else { startDeal(seed, null); host.status(L("Yarış odası", "Race room")); }
}
