// The lobby: a split-flap "night board" over the square, a mode switch (solo / with friends) and the games.
import { h } from "../core/dom";
import { L, lang, setLang } from "../core/i18n";
import { audioToggles } from "../core/audio-ui";
import { sfx } from "../core/sfx";
import { load, record, save } from "../core/store";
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
};
/** Short names that fit the eleven flaps of the board. */
const FLAP: Record<string, [string, string]> = {
  chess: ["SATRANÇ", "CHESS"], tavla: ["TAVLA", "BACKGAMMON"], dama: ["DAMA", "DRAUGHTS"], connect4: ["DÖRTTE DÖRT", "CONNECT 4"],
  sudoku: ["SUDOKU", "SUDOKU"], snake: ["YILAN", "SNAKE"], tetris: ["TETRIS", "TETRIS"], flappy: ["KANAT", "FLAP"], bomber: ["BOMBA", "BLAST"], mines: ["MAYIN", "MINES"],
  kelime: ["KELİME", "WORDS"], amiral: ["AMİRAL", "BATTLESHIP"], mangala: ["MANGALA", "MANGALA"], okey: ["OKEY", "OKEY"], hokey: ["HAVA HOKEYİ", "AIR HOCKEY"], barikat: ["BARİKAT", "BARRICADE"], tank: ["TANK", "TANKS"], altin: ["ALTIN AVCI", "GOLD RUSH"], futbol: ["FUTBOL", "FOOTBALL"], batak: ["BATAK", "BATAK"],
};
const CELLS = 11;
const GLYPHS = "ABCÇDEFGĞHIİJKLMNOÖPRSŞTUÜVYZ0123456789";

export const LOGO = `<svg viewBox="0 0 48 48" fill="none" aria-hidden="true"><path d="M24 3 45 24 24 45 3 24Z" stroke="currentColor" stroke-width="3" stroke-linejoin="round"/><path d="M24 13 35 24 24 35 13 24Z" stroke="currentColor" stroke-width="2" opacity=".5"/><path d="M24 17 31 24 24 31 17 24Z" fill="currentColor"/></svg>`;
const REPO = "https://github.com/numan-ak/meydan";
const ICON_SOLO = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="5" width="14" height="14" rx="3"/><path d="M9 2v3M15 2v3M9 19v3M15 19v3M2 9h3M2 15h3M19 9h3M19 15h3"/><path d="M9.5 12h5M12 9.5v5"/></svg>`;
const ICON_FRIENDS = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="8" cy="8" r="3.2"/><circle cx="17" cy="9.5" r="2.6"/><path d="M2.5 19.5c.6-3.3 2.8-5 5.5-5s4.9 1.7 5.5 5M14.5 14.6c.8-.4 1.6-.6 2.5-.6 2.3 0 4 1.4 4.5 4.5"/></svg>`;
const ICON_PPL = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="8" r="3.5"/><path d="M5 20c.8-4 3.5-6 7-6s6.2 2 7 6"/></svg>`;

type Mode = "solo" | "friends";
type How = "online" | "duo";
type Filter = "all" | "board" | "arcade";

function recText(id: string): string {
  const r = record(id);
  if (r.w + r.l + r.d) return `${r.w}${L("G", "W")} ${r.l}${L("M", "L")}${r.d ? ` ${r.d}${L("B", "D")}` : ""}`;
  if (r.best) return `${L("Rekor", "Best")} ${r.best}`;
  return L("yeni", "new");
}

export function renderHub(root: HTMLElement, open: (id: string) => void): void {
  let filter = load<Filter | "friend">("filter", "all");
  let mode = load<Mode>("hubMode", filter === "friend" ? "friends" : "solo");
  if (filter === "friend") filter = "all";
  let how = load<How>("friendHow", "online");

  const shown = (): GameDef[] => GAMES.filter((g) => mode === "solo" ? filter === "all" || g.kind === filter : how === "online" || DUO.includes(g.id));
  const go = (id: string) => { sfx.click(); open(mode === "friends" ? `${id}?mod=${how === "online" ? "yeni" : "iki"}` : id); };

  // ---- the split-flap board ----
  const flaps = Array.from({ length: CELLS }, () => h("span", { class: "flap" }, " "));
  const clock = h("span", { class: "clock" });
  const techEl = h("span", { class: "fb-tech" });
  const goEl = h("span", { class: "fb-go" });
  let cur = 0;
  const board = h("button", { class: "fboard", onclick: () => { const g = shown()[cur % shown().length]; if (g) go(g.id); } },
    h("span", { class: "fb-cap" }, h("span", {}, L("Bu gece meydanda", "Tonight on the square")), clock),
    h("span", { class: "flaps", "aria-hidden": "true" }, ...flaps),
    h("span", { class: "fb-row" }, techEl, goEl),
    h("p", { class: "fb-sub" }, L(`${GAMES.length} klasik oyun, her birinde farklı bir yapay zekâ. Yen, izle, nasıl düşündüğünü gör. `, `${GAMES.length} classic games, each with a different AI. Beat it, watch it, see how it thinks. `),
      h("span", {}, L(`${GAMES.length} oyun · ${GAMES.length} teknik · 0 sunucu`, `${GAMES.length} games · ${GAMES.length} techniques · 0 servers`))));
  const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
  let spinning = 0;
  const showOnBoard = (g: GameDef, instant = false) => {
    const word = FLAP[g.id]?.[lang() === "tr" ? 0 : 1] ?? g.name().toLocaleUpperCase();
    const pad = Math.max(0, Math.floor((CELLS - word.length) / 2));
    const target = Array.from({ length: CELLS }, (_, i) => word[i - pad] ?? " ");
    const idx = GAMES.indexOf(g) + 1;
    board.style.setProperty("--c", g.accent);
    board.setAttribute("aria-label", `${g.name()} · ${g.tech()} · ${goLabel()}`);
    techEl.replaceChildren(h("b", {}, String(idx).padStart(2, "0")), mode === "friends" && how === "online" ? `${ONLINE[g.id].n} ${L("kişi", "players")} · ${L(ONLINE[g.id].tr, ONLINE[g.id].en)}` : g.tech());
    goEl.textContent = goLabel() + " ▸";
    if (instant || calm) { flaps.forEach((f, i) => (f.textContent = target[i])); return; }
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
  const goLabel = () => mode === "solo" ? L("OYNA", "PLAY") : how === "online" ? L("ODA KUR", "OPEN ROOM") : L("BAŞLA", "START");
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
    if (!document.hidden) { const list = shown(); cur = nextRandom(list.length, cur); showOnBoard(list[cur]); fmtClock(); }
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
  const howBox = h("div", { class: "seg", role: "radiogroup" });
  for (const [v, label] of [["online", L("İnternetten", "Online")], ["duo", L("Aynı cihazda", "On this device")]] as const)
    howBox.append(h("button", { "data-v": v, role: "radio", onclick: () => { how = v; save("friendHow", v); sfx.click(); paint(); } }, label));
  const howNote = h("p", { class: "fr-note" });
  const codeIn = h("input", { id: "join-code", class: "vs-in", placeholder: L("KOD", "CODE"), maxlength: "5", autocomplete: "off", autocapitalize: "characters", spellcheck: "false", enterkeyhint: "go" }) as HTMLInputElement;
  const joinNote = h("span", { class: "fb-note", role: "status" });
  const joinBtn = h("button", { class: "btn pri" }, L("Katıl", "Join")) as HTMLButtonElement;
  const join = async () => {
    const code = cleanCode(codeIn.value);
    if (code.length !== 5) { joinNote.textContent = L("Kod beş harf olmalı.", "The code has five letters."); return; }
    joinBtn.disabled = true;
    joinNote.innerHTML = `<span class="spin"></span>${L("Oda aranıyor…", "Looking for the room…")}`;
    const game = await findRoom(code, GAMES.map((g) => g.id));
    joinBtn.disabled = false;
    if (game) { joinNote.textContent = ""; open(`${game}?oda=${code}`); }
    else joinNote.textContent = L("Bu kodla açık bir oda bulunamadı ya da oda dolu.", "No open room with that code, or it is full.");
  };
  codeIn.addEventListener("input", () => { codeIn.value = cleanCode(codeIn.value); joinNote.textContent = ""; });
  codeIn.addEventListener("keydown", (e) => { if (e.key === "Enter") join(); });
  joinBtn.addEventListener("click", join);
  const joinBox = h("div", { class: "fr-join" }, h("label", { for: "join-code" }, L("Arkadaşın oda mı kurdu? Kodu yaz", "A friend opened a room? Enter the code")), codeIn, joinBtn, joinNote);
  const friends = h("div", { class: "friends" }, howBox, howNote, joinBox);

  // ---- filters and the list ----
  const chips = h("div", { class: "filters", role: "tablist", "aria-label": L("Oyun türü", "Game type") });
  for (const [v, label] of [["all", L("Tümü", "All")], ["board", L("Tahta", "Board")], ["arcade", L("Arcade", "Arcade")]] as [Filter, string][]) {
    const n = v === "all" ? GAMES.length : GAMES.filter((g) => g.kind === v).length;
    chips.append(h("button", { class: "fchip", role: "tab", "data-v": v, onclick: () => { filter = v; save("filter", v); sfx.click(); paint(); } }, label, h("i", {}, String(n))));
  }
  const listTitle = h("h2", {});
  const list = h("ul", { class: "games" });

  const paint = () => {
    modeBtns.forEach((b) => b.setAttribute("aria-checked", String(b.dataset.v === mode)));
    friends.hidden = mode !== "friends";
    board.classList.toggle("slim", mode === "friends");
    chips.hidden = mode !== "solo";
    howBox.querySelectorAll("button").forEach((b) => { b.classList.toggle("on", b.dataset.v === how); b.setAttribute("aria-checked", String(b.dataset.v === how)); });
    chips.querySelectorAll<HTMLButtonElement>(".fchip").forEach((b) => { b.classList.toggle("on", b.dataset.v === filter); b.setAttribute("aria-selected", String(b.dataset.v === filter)); });
    joinBox.hidden = how !== "online";
    howNote.textContent = how === "online"
      ? L("Bir oyun seç, oda hemen kurulur. Kodu ya da bağlantıyı arkadaşlarına gönder. Her oyun internetten oynanır.", "Pick a game and the room opens at once. Send the code or link to your friends. Every game plays online.")
      : L("İki kişi tek ekranda, sırayla. Tahta oyunlarında var.", "Two people, one screen, taking turns. For the board games.");
    listTitle.textContent = mode === "solo" ? L("Rakibini seç", "Pick an opponent") : how === "online" ? L("Hangi oyunda oda kuralım?", "Which game's room?") : L("Aynı cihazda oyna", "Play on this device");

    const games = shown();
    list.replaceChildren(...games.map((g, i) => {
      const idx = String(GAMES.indexOf(g) + 1).padStart(2, "0");
      const on = ONLINE[g.id];
      const sub = mode === "friends" && how === "online" ? L(on.tr, on.en) : mode === "friends" ? L("2 kişi · tek ekran", "2 players · one screen") : g.tech();
      const end = mode === "solo"
        ? h("span", { class: "gm-rec" }, recText(g.id))
        : h("span", { class: "gm-ppl" }, h("span", { html: ICON_PPL }), how === "online" ? on.n : "2");
      return h("li", {}, h("button", { class: "gm", style: `--accent:${g.accent};animation-delay:${Math.min(i, 9) * 30}ms`, onclick: () => go(g.id),
          "aria-label": `${g.name()}. ${sub}. ${goLabel().toLowerCase()}` },
        h("span", { class: "gm-no", "aria-hidden": "true" }, idx),
        h("span", { class: "gm-art", html: g.art, "aria-hidden": "true" }),
        h("span", { class: "gm-txt" }, h("b", {}, g.name()), h("span", { class: "gm-tech" }, sub), h("span", { class: "gm-blurb" }, g.blurb())),
        h("span", { class: "gm-end" }, end, h("span", { class: "gm-go" }, goLabel()))));
    }));
    bag = [];
    cur = nextRandom(games.length, -1);
    if (games[cur]) showOnBoard(games[cur], !board.isConnected);
  };

  root.replaceChildren(h("div", { class: "hub" },
    h("header", { class: "hub-top" },
      h("a", { class: "logo", href: "#/", "aria-label": "Meydan" }, h("span", { html: LOGO }), "MEYDAN"),
      h("button", { class: "tbtn lang", title: L("Dil", "Language"), "aria-label": lang() === "tr" ? "Switch to English" : "Türkçeye geç", onclick: () => setLang(lang() === "tr" ? "en" : "tr") }, lang() === "tr" ? "EN" : "TR"),
      ...audioToggles()),
    h("main", { class: "hub-main" },
      h("div", { class: "hub-side" }, board, modes, friends),
      h("section", { class: "hub-list" }, h("div", { class: "list-head" }, listTitle, chips), list)),
    h("footer", { class: "hub-foot" },
      h("span", {}, L("Her şey tarayıcında çalışır; yapay zekâ ayrı bir iş parçacığında düşünür, ekran donmaz.", "Everything runs in your browser; the AI thinks in a Web Worker, so the page never freezes.")),
      h("nav", {}, h("a", { href: REPO, target: "_blank", rel: "noopener" }, "GitHub"), h("a", { href: "https://numanak.com", target: "_blank", rel: "noopener" }, "Numan AK")))));
  paint();
  fmtClock();
  setTimeout(cycle, 3800);
}
