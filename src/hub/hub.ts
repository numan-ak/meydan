// The lobby: a split-flap "night board" over the square, a mode switch (solo / with friends), the games as a
// wall of cabinets, and a Settings & About sheet (language, sound, music, haptics, privacy, credits, version).
import { h } from "../core/dom";
import { L, lang, setLang } from "../core/i18n";
import { AUDIO_EVENT, musicEnabled, setVolume, sfx, soundOn, toggleMusic, toggleSound, volume } from "../core/sfx";
import { load, record, save } from "../core/store";
import { canBuzz, hapticsOn, setHaptics } from "../core/touch";
import { GAMES } from "../games";
import type { GameDef } from "../core/types";
import { cleanCode, findRoom } from "../core/online";

/** Games two people can also play on one device (?mod=iki). */
const DUO = ["chess", "tavla", "dama", "connect4", "mangala", "amiral", "hokey", "barikat", "futbol"];
/** Online play: every game. How many play and how the winner is decided. */
const ONLINE: Record<string, { n: string; tr: string; en: string }> = {
  chess: { n: "2", tr: "sırayla", en: "turn by turn" },
  tavla: { n: "2", tr: "sırayla", en: "turn by turn" },
  dama: { n: "2", tr: "sırayla", en: "turn by turn" },
  connect4: { n: "2", tr: "sırayla", en: "turn by turn" },
  bomber: { n: "2–4", tr: "canlı arena", en: "live arena" },
  sudoku: { n: "2–4", tr: "yarış · en hızlı çözen", en: "race · fastest solve" },
  mines: { n: "2–4", tr: "yarış · en hızlı temizleyen", en: "race · fastest clear" },
  snake: { n: "2–4", tr: "yarış · en uzun yılan", en: "race · longest snake" },
  tetris: { n: "2–4", tr: "yarış · en yüksek puan", en: "race · top score" },
  flappy: { n: "2–4", tr: "yarış · en çok boru", en: "race · most pipes" },
  kelime: { n: "2–4", tr: "yarış · en az tahmin", en: "race · fewest guesses" },
  amiral: { n: "2", tr: "sırayla", en: "turn by turn" },
  mangala: { n: "2", tr: "sırayla", en: "turn by turn" },
  okey: { n: "2–4", tr: "masa · botlar boş yerlere", en: "table · bots fill seats" },
  hokey: { n: "2", tr: "canlı · deneysel", en: "live · experimental" },
  barikat: { n: "2", tr: "sırayla", en: "turn by turn" },
  tank: { n: "2–4", tr: "canlı · birlikte ya da karşı karşıya", en: "live · co-op or versus" },
  altin: { n: "2–4", tr: "yarış · en hızlı bitiren", en: "race · fastest finish" },
  futbol: { n: "2–4", tr: "canlı · deneysel", en: "live · experimental" },
  batak: { n: "2–4", tr: "masa · botlar boş yerlere", en: "table · bots fill seats" },
  pisti: { n: "2–4", tr: "masa · 1'e 1 ya da eşli", en: "table · 1-on-1 or partners" },
  yedili: { n: "2–4", tr: "masa · botlar boş yerlere", en: "table · bots fill seats" },
  king: { n: "2–4", tr: "masa · botlar boş yerlere", en: "table · bots fill seats" },
  hearts: { n: "2–4", tr: "masa · botlar boş yerlere", en: "table · bots fill seats" },
  pasyans: { n: "2–4", tr: "yarış · aynı dağıtım, en hızlı bitiren", en: "race · same deal, fastest finish" },
};
const onlineOf = (id: string) => ONLINE[id] ?? { n: "2", tr: "sırayla", en: "turn by turn" };
/** Short names that fit the eleven flaps of the board. */
const FLAP: Record<string, [string, string]> = {
  chess: ["SATRANÇ", "CHESS"], tavla: ["TAVLA", "BACKGAMMON"], dama: ["DAMA", "DRAUGHTS"], connect4: ["DÖRTTE DÖRT", "CONNECT 4"],
  sudoku: ["SUDOKU", "SUDOKU"], snake: ["YILAN", "SNAKE"], tetris: ["TETRIS", "TETRIS"], flappy: ["KANAT", "FLAP"], bomber: ["BOMBA", "BLAST"], mines: ["MAYIN", "MINES"],
  kelime: ["KELİME", "WORDS"], amiral: ["AMİRAL", "BATTLESHIP"], mangala: ["MANGALA", "MANGALA"], okey: ["OKEY", "OKEY"], hokey: ["HAVA HOKEYİ", "AIR HOCKEY"], barikat: ["BARİKAT", "BARRICADE"], tank: ["TANK", "TANKS"], altin: ["ALTIN AVCI", "GOLD RUSH"], futbol: ["FUTBOL", "FOOTBALL"], batak: ["BATAK", "BATAK"], pisti: ["PİŞTİ", "PISHTI"], yedili: ["PİS YEDİLİ", "CRAZY 7S"], king: ["KING", "KING"], hearts: ["HEARTS", "HEARTS"], pasyans: ["PASYANS", "SOLITAIRE"],
};
const CELLS = 11;
const GLYPHS = "ABCÇDEFGĞHIİJKLMNOÖPRSŞTUÜVYZ0123456789";

export const LOGO = `<svg viewBox="0 0 48 48" fill="none" aria-hidden="true"><path d="M24 3 45 24 24 45 3 24Z" stroke="currentColor" stroke-width="3" stroke-linejoin="round"/><path d="M24 13 35 24 24 35 13 24Z" stroke="currentColor" stroke-width="2" opacity=".5"/><path d="M24 17 31 24 24 31 17 24Z" fill="currentColor"/></svg>`;
const REPO = "https://github.com/numan-ak/meydan";
const SITE = "https://numanak.com";
const PRIVACY = "https://numanak.com/meydan/gizlilik.html";
const SUPPORT = "https://numanak.com/meydan/kurallar.html";
const ICON_SOLO = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="5" width="14" height="14" rx="3"/><path d="M9 2v3M15 2v3M9 19v3M15 19v3M2 9h3M2 15h3M19 9h3M19 15h3"/><path d="M9.5 12h5M12 9.5v5"/></svg>`;
const ICON_FRIENDS = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="8" cy="8" r="3.2"/><circle cx="17" cy="9.5" r="2.6"/><path d="M2.5 19.5c.6-3.3 2.8-5 5.5-5s4.9 1.7 5.5 5M14.5 14.6c.8-.4 1.6-.6 2.5-.6 2.3 0 4 1.4 4.5 4.5"/></svg>`;
const ICON_PPL = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="8" r="3.5"/><path d="M5 20c.8-4 3.5-6 7-6s6.2 2 7 6"/></svg>`;
const ICON_GEAR = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2.3"/><circle cx="9" cy="17" r="2.3"/></svg>`;
const ICON_PLAY = `<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.6-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5Z"/></svg>`;
const ICON_OUT = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/></svg>`;
const ICON_X = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>`;

type Mode = "solo" | "friends";
type How = "online" | "duo";
type Filter = "all" | "board" | "arcade";

/** The arcade's shelves: solo play shows these first, and a shelf opens to its games. */
interface Group { id: string; games: string[]; name: () => string; sub: () => string; accent: string }
const GROUPS: Group[] = [
  { id: "okey", games: ["okey"], name: () => L("Okey", "Okey"), sub: () => L("Klasik okey ya da 101", "Classic okey or 101"), accent: "#f4c062" },
  { id: "kart", games: ["batak", "pisti", "king", "yedili", "hearts", "pasyans"], name: () => L("Kart oyunları", "Card games"), sub: () => "", accent: "#ff6f61" },
  { id: "tahta", games: ["chess", "tavla", "dama", "mangala", "connect4", "barikat", "amiral"], name: () => L("Tahta oyunları", "Board games"), sub: () => L("Satranç, tavla, dama, mangala ve daha fazlası", "Chess, backgammon, draughts, mangala and more"), accent: "#7cc4ff" },
  { id: "bulmaca", games: ["sudoku", "mines", "kelime"], name: () => L("Bulmacalar", "Puzzles"), sub: () => L("Sudoku, mayın tarlası, kelime", "Sudoku, minesweeper, words"), accent: "#8b6cff" },
  { id: "arcade", games: ["snake", "tetris", "flappy", "bomber", "tank", "altin"], name: () => L("Arcade", "Arcade"), sub: () => L("Yılan, tetris, bomba, tank ve daha fazlası", "Snake, tetris, blast, tanks and more"), accent: "#22e4ff" },
  { id: "spor", games: ["futbol", "hokey"], name: () => L("Spor", "Sports"), sub: () => L("Futbol ve hava hokeyi", "Football and air hockey"), accent: "#5ee08a" },
];
/** Any game not listed on a shelf still shows up: on the shelf of its kind. */
function groupsFull(): { g: Group; list: GameDef[] }[] {
  const listed = new Set(GROUPS.flatMap((g) => g.games));
  return GROUPS.map((g) => {
    const list = g.games.map((id) => GAMES.find((x) => x.id === id)).filter((x): x is GameDef => !!x);
    const extra = GAMES.filter((x) => !listed.has(x.id) && ((g.id === "tahta" && x.kind === "board") || (g.id === "arcade" && x.kind === "arcade")));
    return { g, list: [...list, ...extra] };
  }).filter((x) => x.list.length);
}

const version = (): string => document.querySelector<HTMLMetaElement>('meta[name="app-version"]')?.content || "1.0.0";
const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

function recText(id: string): string {
  const r = record(id);
  if (r.w + r.l + r.d) return `${r.w}${L("G", "W")} · ${r.l}${L("M", "L")}${r.d ? ` · ${r.d}${L("B", "D")}` : ""}`;
  if (r.best) return `${L("Rekor", "Best")} ${r.best}`;
  return "";
}

/** The games opened most recently (newest first), kept for the "Continue" row. */
const recent = (): string[] => load<string[]>("recent", []).filter((id) => GAMES.some((g) => g.id === id));
function remember(id: string): void { save("recent", [id, ...recent().filter((x) => x !== id)].slice(0, 6)); }

export function renderHub(root: HTMLElement, open: (id: string) => void): void {
  let filter = load<Filter | "friend">("filter", "all");
  let mode = load<Mode>("hubMode", filter === "friend" ? "friends" : "solo");
  if (filter === "friend") filter = "all";
  let how = load<How>("friendHow", "online");
  let shelf = load<string>("shelf", "");

  const shown = (): GameDef[] => GAMES.filter((g) => mode === "solo" ? filter === "all" || g.kind === filter : how === "online" || DUO.includes(g.id));
  const go = (id: string) => {
    sfx.click();
    remember(id);
    open(mode === "friends" ? `${id}?mod=${how === "online" ? "yeni" : "iki"}` : id);
  };

  // ---- the split-flap board ----
  const flaps = Array.from({ length: CELLS }, () => h("span", { class: "flap" }, " "));
  const clock = h("span", { class: "clock" });
  const techEl = h("span", { class: "fbd-tech" });
  const goEl = h("span", { class: "fbd-go" });
  const artEl = h("span", { class: "fbd-art", "aria-hidden": "true" });
  const hour = new Date().getHours();
  const night = hour >= 18 || hour < 6;
  let cur = 0;
  const board = h("button", { class: "fboard", onclick: () => { const g = shown()[cur % shown().length]; if (g) go(g.id); } },
    artEl,
    h("span", { class: "fbd-cap" }, h("span", { class: "fbd-live" }, h("i", {}), night ? L("Bu gece meydanda", "Tonight on the square") : L("Bugün meydanda", "Today on the square")), clock),
    h("span", { class: "flaps", "aria-hidden": "true" }, ...flaps),
    h("span", { class: "fbd-row" }, techEl, goEl),
    h("span", { class: "fbd-sub" },
      h("span", {}, h("b", {}, String(GAMES.length)), L(" oyun", " games")),
      h("span", {}, h("b", {}, String(GAMES.length)), L(" yapay zekâ", " AIs")),
      h("span", {}, L("internetsiz oynanır", "plays offline"))));
  let spinning = 0;
  const goLabel = () => mode === "solo" ? L("OYNA", "PLAY") : how === "online" ? L("ODA KUR", "OPEN ROOM") : L("BAŞLA", "START");
  const showOnBoard = (g: GameDef, instant = false) => {
    const word = FLAP[g.id]?.[lang() === "tr" ? 0 : 1] ?? g.name().toLocaleUpperCase(lang());
    const pad = Math.max(0, Math.floor((CELLS - word.length) / 2));
    const target = Array.from({ length: CELLS }, (_, i) => word[i - pad] ?? " ");
    const idx = GAMES.indexOf(g) + 1;
    board.style.setProperty("--c", g.accent);
    artEl.innerHTML = g.art;
    board.setAttribute("aria-label", `${g.name()} · ${g.tech()} · ${goLabel()}`);
    techEl.replaceChildren(h("b", {}, String(idx).padStart(2, "0")), mode === "friends" && how === "online" ? `${onlineOf(g.id).n} ${L("kişi", "players")} · ${L(onlineOf(g.id).tr, onlineOf(g.id).en)}` : g.tech());
    goEl.replaceChildren(h("span", { html: ICON_PLAY }), goLabel());
    if (instant || calm()) { flaps.forEach((f, i) => (f.textContent = target[i])); return; }
    const left = flaps.map((_, i) => (flaps[i].textContent === target[i] ? 0 : 2 + (i % 3) + Math.floor(Math.random() * 3)));
    const token = ++spinning;
    const tick = () => {
      if (token !== spinning || !board.isConnected) return;
      let busy = false;
      flaps.forEach((f, i) => {
        if (!left[i]) return;
        left[i]--; busy = true;
        f.textContent = left[i] ? GLYPHS[Math.floor(Math.random() * GLYPHS.length)] : target[i];
        f.classList.remove("f"); void f.offsetWidth; f.classList.add("f");
      });
      if (busy) setTimeout(tick, 70);
    };
    tick();
  };
  const fmtClock = () => { const d = new Date(); clock.textContent = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`; };
  // The board shows games in a random order: a shuffled bag, so every game comes up once before any repeats
  // and the same game never shows twice in a row.
  let bag: number[] = [];
  const nextRandom = (n: number, now: number) => {
    if (n <= 1) return 0;
    bag = bag.filter((i) => i < n);
    if (!bag.length) {
      bag = Array.from({ length: n }, (_, i) => i);
      for (let i = n - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [bag[i], bag[j]] = [bag[j], bag[i]]; }
      if (bag[bag.length - 1] === now) bag.unshift(bag.pop()!);
    }
    return bag.pop()!;
  };
  const cycle = () => {
    if (!board.isConnected) return;
    if (!document.hidden && !sheetOpen()) { const list = shown(); cur = nextRandom(list.length, cur); if (list[cur]) showOnBoard(list[cur]); fmtClock(); }
    setTimeout(cycle, 3800);
  };

  // ---- mode switch ----
  const modeBtns: HTMLButtonElement[] = [];
  const modes = h("div", { class: "modes", role: "radiogroup", "aria-label": L("Nasıl oynayacaksın?", "How do you want to play?") });
  for (const [v, icon, title, sub] of [
    ["solo", ICON_SOLO, L("Tek kişi", "Solo"), L("Yapay zekâya karşı", "Against the AI")],
    ["friends", ICON_FRIENDS, L("Arkadaşla", "With friends"), L("İnternetten ya da aynı cihazda", "Online or on one device")],
  ] as const) {
    const b = h("button", { class: "mode", role: "radio", "data-v": v, onclick: () => { if (mode === v) return; mode = v; save("hubMode", v); sfx.click(); paint(); } },
      h("span", { html: icon }), h("b", {}, title), h("small", {}, sub));
    modeBtns.push(b); modes.append(b);
  }

  // ---- friends panel ----
  const howBox = h("div", { class: "seg", role: "radiogroup", "aria-label": L("Nerede?", "Where?") });
  for (const [v, label] of [["online", L("İnternetten", "Online")], ["duo", L("Aynı cihazda", "On this device")]] as const)
    howBox.append(h("button", { "data-v": v, role: "radio", onclick: () => { how = v; save("friendHow", v); sfx.click(); paint(); } }, label));
  const howNote = h("p", { class: "fr-note" });
  const codeIn = h("input", { id: "join-code", class: "vs-in", placeholder: L("KOD", "CODE"), maxlength: "5", autocomplete: "off", autocapitalize: "characters", autocorrect: "off", spellcheck: "false", enterkeyhint: "go", inputmode: "text" }) as HTMLInputElement;
  const joinNote = h("span", { class: "fb-note", role: "status" });
  const joinBtn = h("button", { class: "btn pri" }, L("Katıl", "Join")) as HTMLButtonElement;
  const join = async () => {
    const code = cleanCode(codeIn.value);
    if (code.length !== 5) { joinNote.textContent = L("Kod beş harf olmalı.", "The code has five letters."); return; }
    joinBtn.disabled = true;
    joinNote.innerHTML = `<span class="spin"></span>${L("Oda aranıyor…", "Looking for the room…")}`;
    const game = await findRoom(code, GAMES.map((g) => g.id));
    joinBtn.disabled = false;
    if (game) { joinNote.textContent = ""; codeIn.blur(); remember(game); open(`${game}?oda=${code}`); }
    else joinNote.textContent = L("Bu kodla açık bir oda bulunamadı ya da oda dolu.", "No open room with that code, or it is full.");
  };
  codeIn.addEventListener("input", () => { codeIn.value = cleanCode(codeIn.value); joinNote.textContent = ""; });
  codeIn.addEventListener("keydown", (e) => { if (e.key === "Enter") join(); });
  joinBtn.addEventListener("click", join);
  const joinBox = h("div", { class: "fr-join" }, h("label", { for: "join-code" }, L("Arkadaşın oda mı kurdu? Kodu yaz", "A friend opened a room? Enter the code")), codeIn, joinBtn, joinNote);
  const friends = h("div", { class: "friends" }, howBox, howNote, joinBox);

  // ---- continue row, filters and the wall of games ----
  const recentBox = h("div", { class: "recent" });
  const chips = h("div", { class: "filters", role: "tablist", "aria-label": L("Oyun türü", "Game type") });
  for (const [v, label] of [["all", L("Tümü", "All")], ["board", L("Tahta", "Board")], ["arcade", L("Arcade", "Arcade")]] as [Filter, string][]) {
    const n = v === "all" ? GAMES.length : GAMES.filter((g) => g.kind === v).length;
    chips.append(h("button", { class: "fchip", role: "tab", "data-v": v, onclick: () => { filter = v; save("filter", v); sfx.click(); paint(); } }, label, h("i", {}, String(n))));
  }
  const listTitle = h("h2", {});
  const shelfBack = h("button", { class: "shelf-back", "aria-label": L("Raflara dön", "Back to the shelves"), onclick: () => openShelf("") }, "‹ ", L("Raflar", "Shelves"));
  const openShelf = (id: string) => { shelf = id; save("shelf", id); sfx.click(); paint(); const head = listTitle.parentElement; if (head) { const y = head.getBoundingClientRect().top + scrollY - 76; if (Math.abs(y - scrollY) > 40) scrollTo({ top: Math.max(0, y), behavior: calm() ? "auto" : "smooth" }); } };
  // Android back (app/native.js) closes an open shelf before leaving the arcade.
  const onBack = (e: Event) => { if (!list.isConnected) { removeEventListener("meydan:back", onBack); return; } if (mode === "solo" && shelf) { e.preventDefault(); openShelf(""); } };
  addEventListener("meydan:back", onBack);
  const list = h("ul", { class: "games" });

  const paint = () => {
    modeBtns.forEach((b) => b.setAttribute("aria-checked", String(b.dataset.v === mode)));
    friends.hidden = mode !== "friends";
    board.classList.toggle("slim", mode === "friends");
    chips.hidden = true;
    shelfBack.hidden = !(mode === "solo" && shelf);
    howBox.querySelectorAll("button").forEach((b) => { b.classList.toggle("on", b.dataset.v === how); b.setAttribute("aria-checked", String(b.dataset.v === how)); });
    chips.querySelectorAll<HTMLButtonElement>(".fchip").forEach((b) => { b.classList.toggle("on", b.dataset.v === filter); b.setAttribute("aria-selected", String(b.dataset.v === filter)); });
    joinBox.hidden = how !== "online";
    howNote.textContent = how === "online"
      ? L("Bir oyun seç, oda hemen kurulur. Kodu ya da bağlantıyı arkadaşlarına gönder. Bütün oyunlar internetten oynanır.", "Pick a game and the room opens at once. Send the code or link to your friends. Every game plays online.")
      : L("İki kişi tek ekranda, sırayla ya da karşılıklı.", "Two people, one screen, taking turns or face to face.");
    const shelfNow = mode === "solo" && shelf ? groupsFull().find((x) => x.g.id === shelf) : undefined;
    if (mode === "solo" && shelf && !shelfNow) shelf = "";
    listTitle.textContent = shelfNow ? shelfNow.g.name() : mode === "solo" ? L("Bir raf seç", "Pick a shelf") : how === "online" ? L("Hangi oyunda oda kuralım?", "Which game's room?") : L("Aynı cihazda oyna", "Play on this device");

    // continue where you left off (solo only: friends rooms are made fresh each time)
    const rec = mode === "solo" ? recent().slice(0, 4).map((id) => GAMES.find((g) => g.id === id)!) : [];
    recentBox.hidden = !rec.length;
    recentBox.replaceChildren(h("h2", {}, L("Kaldığın yerden", "Jump back in")),
      h("div", { class: "rc-row" }, ...rec.map((g) => h("button", { class: "rc", style: `--accent:${g.accent}`, onclick: () => go(g.id), "aria-label": `${g.name()} · ${L("oyna", "play")}` },
        h("span", { class: "rc-art", html: g.art, "aria-hidden": "true" }), h("b", {}, g.name())))));

    const games = shelfNow ? shelfNow.list : shown();
    list.classList.toggle("shelves", mode === "solo" && !shelf);
    if (mode === "solo" && !shelf) {
      const shelves = groupsFull();
      list.replaceChildren(...shelves.map(({ g, list: gs }, i) => h("li", {}, h("button", { class: "gm shelf", style: `--accent:${g.accent};--i:${i}`, onclick: () => gs.length === 1 ? go(gs[0].id) : openShelf(g.id),
          "aria-label": `${g.name()}. ${g.sub() || gs.map((x) => x.name()).join(", ")}. ${gs.length} ${L("oyun", "games")}` },
        h("span", { class: "sh-arts", "aria-hidden": "true" }, ...gs.slice(0, 4).map((x) => h("span", { class: "gm-art", style: `--accent:${x.accent}`, html: x.art }))),
        h("span", { class: "gm-txt" }, h("b", {}, g.name()), h("span", { class: "gm-tech" }, g.sub() || gs.map((x) => x.name()).join(", "))),
        h("span", { class: "gm-end" }, h("span", { class: "gm-rec" }, gs.length === 1 ? L("1 oyun", "1 game") : L(`${gs.length} oyun`, `${gs.length} games`)), h("span", { class: "gm-go", "aria-hidden": "true" }, gs.length === 1 ? L("OYNA", "PLAY") : L("AÇ", "OPEN")))))));
      bag = [];
      const all = shown();
      cur = nextRandom(all.length, -1);
      if (all[cur]) showOnBoard(all[cur], !board.isConnected);
      return;
    }
    list.replaceChildren(...games.map((g, i) => {
      const idx = String(GAMES.indexOf(g) + 1).padStart(2, "0");
      const on = onlineOf(g.id);
      const sub = mode === "friends" && how === "online" ? L(on.tr, on.en) : mode === "friends" ? L("2 kişi · tek ekran", "2 players · one screen") : g.tech();
      const r = mode === "solo" ? recText(g.id) : "";
      const end = mode === "solo"
        ? (r ? h("span", { class: "gm-rec won" }, r) : h("span", { class: "gm-rec" }, g.kind === "board" ? L("Tahta", "Board") : "Arcade"))
        : h("span", { class: "gm-ppl" }, h("span", { html: ICON_PPL }), how === "online" ? on.n : "2");
      return h("li", {}, h("button", { class: "gm " + g.kind, style: `--accent:${g.accent};--i:${Math.min(i, 11)}`, onclick: () => go(g.id),
          "aria-label": `${g.name()}. ${sub}. ${goLabel().toLowerCase()}` },
        h("span", { class: "gm-art", html: g.art, "aria-hidden": "true" }),
        h("span", { class: "gm-no", "aria-hidden": "true" }, idx),
        h("span", { class: "gm-txt" }, h("b", {}, g.name()), h("span", { class: "gm-tech" }, sub), h("span", { class: "gm-blurb" }, g.blurb())),
        h("span", { class: "gm-end" }, end, h("span", { class: "gm-go", "aria-hidden": "true" }, goLabel()))));
    }));
    bag = [];
    cur = nextRandom(games.length, -1);
    if (games[cur]) showOnBoard(games[cur], !board.isConnected);
  };

  const gear = h("button", { class: "tbtn set", title: L("Ayarlar ve hakkında", "Settings and about"), "aria-label": L("Ayarlar ve hakkında", "Settings and about"), "aria-haspopup": "dialog", onclick: () => openSheet() },
    h("span", { html: ICON_GEAR }));
  const top = h("header", { class: "hub-top" },
    h("a", { class: "logo", href: "#/", "aria-label": "Meydan", onclick: (e: Event) => { e.preventDefault(); window.scrollTo({ top: 0, behavior: calm() ? "auto" : "smooth" }); } },
      h("span", { html: LOGO }), "MEYDAN"),
    h("button", { class: "tbtn lang", title: L("Dil", "Language"), "aria-label": lang() === "tr" ? "Switch to English" : "Türkçeye geç", onclick: () => setLang(lang() === "tr" ? "en" : "tr") }, lang() === "tr" ? "EN" : "TR"),
    gear);
  const hub = h("div", { class: "hub enter" },
    top,
    h("main", { class: "hub-main" },
      h("div", { class: "hub-side" }, board, modes, friends, notes()),
      h("section", { class: "hub-list" }, recentBox, h("div", { class: "list-head" }, shelfBack, listTitle, chips), list)),
    h("footer", { class: "hub-foot" },
      h("span", {}, L("Reklam yok, hesap yok. Yapay zekâ cihazında düşünür; online odalar dışında internet gerekmez.", "No ads, no account. The AI thinks on your device; only online rooms need the internet.")),
      h("nav", {},
        h("button", { class: "linkish", onclick: () => openSheet() }, L("Hakkında", "About")),
        h("a", { href: PRIVACY, target: "_blank", rel: "noopener" }, L("Gizlilik", "Privacy")),
        h("span", { class: "ver" }, "v" + version()))));
  hub.addEventListener("animationend", () => hub.classList.remove("enter"), { once: true });
  root.replaceChildren(hub);
  // the top bar gets a backdrop once the page scrolls under it
  const onScroll = () => { if (!hub.isConnected) { removeEventListener("scroll", onScroll); return; } top.classList.toggle("lifted", window.scrollY > 8); };
  addEventListener("scroll", onScroll, { passive: true });
  paint();
  repaint = () => { if (hub.isConnected) paint(); };
  fmtClock();
  setTimeout(cycle, 3800);
}

/** Three plain facts under the modes (wide screens, where the side column has room). */
function notes(): HTMLElement {
  const row = (icon: string, t: string, d: string) => h("li", {}, h("span", { html: icon }), h("span", {}, h("b", {}, t), h("small", {}, d)));
  return h("ul", { class: "hub-notes" },
    row(`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/></svg>`,
      L("Düşünürken izle", "Watch it think"), L("Her oyunun konsolu, yapay zekânın hamlesini neden seçtiğini canlı gösterir.", "Every game's console shows, live, why the AI picks its move.")),
    row(`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="6" y="2" width="12" height="20" rx="3"/><path d="M10 18h4"/><path d="M9 8l6 6M15 8l-6 6" opacity=".5"/></svg>`,
      L("İnternetsiz oynanır", "Plays offline"), L("Rakiplerin hepsi cihazında çalışır; yalnızca online odalar bağlantı ister.", "Every opponent runs on your device; only online rooms need a connection.")),
    row(ICON_FRIENDS, L("Arkadaşını çağır", "Bring a friend"), L("Her oyunda beş harfli bir kodla oda kur, ya da aynı ekranda karşılıklı oyna.", "Open a room in any game with a five-letter code, or share one screen.")));
}

// ---------------------------------------------------------------- settings & about sheet
let sheetEl: HTMLElement | null = null;
let lastFocus: HTMLElement | null = null;
export const sheetOpen = (): boolean => !!sheetEl;

/** Closes the sheet (and drops its history entry, so Back is not spent on nothing). */
export function closeSheet(): void {
  if (!sheetEl) return;
  const el = sheetEl;
  sheetEl = null;
  el.classList.add("out");
  const done = () => el.remove();
  if (calm()) done(); else { el.addEventListener("animationend", done, { once: true }); setTimeout(done, 400); }
  document.documentElement.classList.remove("sheet-on");
  lastFocus?.focus?.();
  if ((history.state as Record<string, unknown> | null)?.["meydan:sheet"]) history.back();
}

function sw(label: string, sub: string, get: () => boolean, set: (on: boolean) => void): HTMLElement {
  const b = h("button", { class: "sw", role: "switch", type: "button" }, h("i", {})) as HTMLButtonElement;
  const sync = () => b.setAttribute("aria-checked", String(get()));
  b.addEventListener("click", () => { set(!get()); sync(); });
  sync();
  const row = h("label", { class: "st-row" }, h("span", {}, h("b", {}, label), sub ? h("small", {}, sub) : null), b);
  row.addEventListener("click", (e) => { if (e.target !== b && !(e.target as HTMLElement).closest(".sw")) { e.preventDefault(); b.click(); } });
  (row as HTMLElement & { sync?: () => void }).sync = sync;
  return row;
}

/** Repaints the hub's list after the records are cleared. */
let repaint: (() => void) | null = null;

function resetRow(): HTMLElement {
  let armed = 0;
  const btn = h("button", { class: "btn st-reset", type: "button" }, L("Sıfırla", "Reset")) as HTMLButtonElement;
  btn.addEventListener("click", () => {
    if (!armed) {
      btn.textContent = L("Emin misin? Tekrar dokun", "Sure? Tap again");
      btn.classList.add("armed");
      armed = window.setTimeout(() => { armed = 0; btn.textContent = L("Sıfırla", "Reset"); btn.classList.remove("armed"); }, 3500);
      return;
    }
    clearTimeout(armed); armed = 0;
    try {
      for (const k of Object.keys(localStorage)) if (k.startsWith("meydan.rec.") || k === "meydan.recent") localStorage.removeItem(k);
    } catch { /* storage unavailable */ }
    btn.classList.remove("armed");
    btn.textContent = L("Sıfırlandı", "Cleared");
    btn.disabled = true;
    repaint?.();
  });
  return h("div", { class: "st-row" }, h("span", {}, h("b", {}, L("Rekorlar ve galibiyetler", "Records and wins")), h("small", {}, L("Bu cihazdaki bütün rekorları ve sayaçları siler.", "Clears every record and tally on this device."))), btn);
}

function openSheet(): void {
  if (sheetEl) return;
  lastFocus = document.activeElement as HTMLElement | null;
  sfx.click();
  const langSeg = h("div", { class: "seg", role: "radiogroup", "aria-label": L("Dil", "Language") },
    ...(([["tr", "Türkçe"], ["en", "English"]] as const).map(([v, t]) => h("button", { role: "radio", "aria-checked": String(lang() === v), class: lang() === v ? "on" : "", onclick: () => { if (lang() !== v) { closeSheet(); setLang(v); } } }, t))));
  const fxRow = sw(L("Ses efektleri", "Sound effects"), "", soundOn, () => toggleSound());
  const muRow = sw(L("Müzik", "Music"), L("Sakin, oyuna göre değişen bir fon", "A calm score that follows the game"), musicEnabled, () => toggleMusic());
  const vol = h("input", { type: "range", min: "0", max: "100", step: "5", value: String(Math.round(volume() * 100)), "aria-label": L("Ses düzeyi", "Volume") }) as HTMLInputElement;
  vol.addEventListener("input", () => { setVolume(Number(vol.value) / 100); vol.style.setProperty("--v", vol.value + "%"); });
  vol.addEventListener("change", () => sfx.click());
  vol.style.setProperty("--v", vol.value + "%");
  const hapRow = canBuzz() ? sw(L("Titreşim", "Haptics"), L("Vuruşlarda ve patlamalarda hafif titreşim", "A light buzz on hits and blasts"), hapticsOn, setHaptics) : null;
  const onAudio = () => { (fxRow as HTMLElement & { sync?: () => void }).sync?.(); (muRow as HTMLElement & { sync?: () => void }).sync?.(); };
  window.addEventListener(AUDIO_EVENT, onAudio);

  const ext = (href: string, title: string, sub: string) => h("a", { class: "st-link", href, target: "_blank", rel: "noopener" },
    h("span", {}, h("b", {}, title), h("small", {}, sub)), h("span", { class: "st-out", html: ICON_OUT }));
  const panel = h("div", { class: "sheet", role: "dialog", "aria-modal": "true", "aria-labelledby": "sh-t", tabindex: "-1" },
    h("div", { class: "sh-grab", "aria-hidden": "true" }),
    h("header", { class: "sh-head" },
      h("span", { class: "sh-logo", html: LOGO }),
      h("span", {}, h("b", { id: "sh-t" }, "Meydan"), h("small", {}, `${L("Sürüm", "Version")} ${version()} · ${GAMES.length} ${L("oyun", "games")}`)),
      h("button", { class: "sh-x", "aria-label": L("Kapat", "Close"), onclick: () => closeSheet(), html: ICON_X })),
    h("div", { class: "sh-body" },
      h("section", { class: "st" }, h("h3", {}, L("Dil", "Language")), langSeg),
      h("section", { class: "st" }, h("h3", {}, L("Ses ve his", "Sound and feel")),
        h("div", { class: "st-card" }, fxRow, h("div", { class: "st-row vol" }, h("span", {}, h("b", {}, L("Ses düzeyi", "Volume"))), vol), muRow, hapRow)),
      h("section", { class: "st" }, h("h3", {}, L("Hakkında", "About")),
        h("div", { class: "st-card st-about" },
          h("p", {}, L("Meydan, yirmi beş klasik oyunu tek çatı altında toplar. Her oyunda rakip farklı bir yapay zekâ tekniğiyle oynar ve konsolunda nasıl düşündüğünü gösterir: minimax, Monte Carlo, A*, genetik algoritma, nöroevrim ve dahası.",
            "Meydan brings twenty-five classic games under one roof. In each one the opponent plays with a different AI technique and shows how it thinks in its console: minimax, Monte Carlo, A*, genetic algorithms, neuroevolution and more.")),
          h("p", {}, L("Her şey cihazında çalışır. Reklam yok, hesap yok, kişisel veri toplanmaz; skorların ve ayarların yalnızca bu cihazda saklanır. Online odalarda yalnızca oyun verisi (hamleler, skor, oda kodu) herkese açık aktarma sunucuları üzerinden odadaki oyunculara iletilir; sohbet ya da serbest metin yoktur.",
            "Everything runs on your device. No ads, no account, no personal data collected; scores and settings stay on this device. In online rooms only game data (moves, scores, the room code) travels to the other players through public relay servers; there is no chat or free text.")))),
      h("section", { class: "st" }, h("h3", {}, L("Verilerin", "Your data")),
        h("div", { class: "st-card" }, resetRow())),
      h("section", { class: "st" }, h("h3", {}, L("Bağlantılar", "Links")),
        h("div", { class: "st-card" },
          ext(PRIVACY, L("Gizlilik politikası", "Privacy policy"), "numanak.com/meydan/gizlilik"),
          ext(SUPPORT, L("Destek ve kurallar", "Support and rules"), "numanak.com/meydan/kurallar"),
          ext(REPO, L("Kaynak kodu", "Source code"), "GitHub · MIT"),
          ext(SITE, "Numan AK", "numanak.com"))),
      h("section", { class: "st" }, h("h3", {}, L("Emeği geçenler", "Credits")),
        h("div", { class: "st-card st-about" },
          h("p", {}, h("b", {}, L("Tasarım, kod ve yapay zekâ: ", "Design, code and AI: ")), "Numan AK"),
          h("p", {}, h("b", {}, L("Satranç taşları: ", "Chess pieces: ")), L("Colin M. L. Burnett (Cburnett), BSD lisansıyla.", "Colin M. L. Burnett (Cburnett), under the BSD licence.")),
          h("p", {}, h("b", {}, L("Ses ve müzik: ", "Sound and music: ")), L("cihazda, anında sentezlenir; kayıtlı ses dosyası yok.", "synthesized live on the device; no recorded audio.")),
          h("details", { class: "st-lic" }, h("summary", {}, L("Üçüncü taraf lisansları", "Third-party notices")),
            h("pre", {}, THIRD_PARTY)))),
      h("p", { class: "sh-foot" }, `© ${new Date().getFullYear()} Numan AK · ${L("Meydan açık kaynaktır (MIT).", "Meydan is open source (MIT).")}`)));
  const wrap = h("div", { class: "sheet-wrap" + (calm() ? "" : " in") }, h("div", { class: "sheet-shade", onclick: () => closeSheet() }), panel);
  wrap.addEventListener("keydown", (e) => {
    if (e.key === "Escape") { e.preventDefault(); closeSheet(); }
    if (e.key === "Tab") { // keep focus inside the dialog
      const f = [...panel.querySelectorAll<HTMLElement>("button, a[href], input, summary")].filter((x) => x.offsetParent);
      if (!f.length) return;
      const first = f[0], last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    }
  });
  // drag the sheet down to close it (phones)
  let y0 = -1, dy = 0;
  panel.addEventListener("pointerdown", (e) => { if (e.pointerType === "mouse" || (e.target as HTMLElement).closest("input, button, a, summary, pre") || panel.querySelector(".sh-body")!.scrollTop > 0) return; y0 = e.clientY; dy = 0; });
  panel.addEventListener("pointermove", (e) => { if (y0 < 0) return; dy = Math.max(0, e.clientY - y0); panel.style.transform = dy ? `translateY(${dy}px)` : ""; });
  const end = () => { if (y0 < 0) return; y0 = -1; panel.style.transform = ""; if (dy > 90) closeSheet(); };
  panel.addEventListener("pointerup", end); panel.addEventListener("pointercancel", end);
  wrap.addEventListener("animationend", () => wrap.classList.remove("in"), { once: true });
  const obs = new MutationObserver(() => { if (!wrap.isConnected) { window.removeEventListener(AUDIO_EVENT, onAudio); obs.disconnect(); } });
  obs.observe(document.body, { childList: true });
  document.body.append(wrap);
  document.documentElement.classList.add("sheet-on");
  sheetEl = wrap;
  history.pushState({ ...(history.state ?? {}), "meydan:sheet": true }, "");
  requestAnimationFrame(() => panel.focus({ preventScroll: true }));
}

const THIRD_PARTY = `Chess pieces (src/games/chess/pieces.ts)
The piece outlines follow the chess piece set by Colin M. L. Burnett
(Wikimedia Commons, "Cburnett"), released under the GFDL, the BSD licence
and the GPL, at the user's choice. Meydan uses them under the BSD licence:

Copyright (c) Colin M. L. Burnett. All rights reserved.

Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions are met:

1. Redistributions of source code must retain the above copyright notice,
   this list of conditions and the following disclaimer.
2. Redistributions in binary form must reproduce the above copyright notice,
   this list of conditions and the following disclaimer in the documentation
   and/or other materials provided with the distribution.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS"
AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE
IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE
ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE
LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR
CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF
SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS
INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN
CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE)
ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE
POSSIBILITY OF SUCH DAMAGE.

Meydan itself: MIT licence, © Numan AK.`;
