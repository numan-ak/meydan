// The arcade lobby: ten cabinets, each a game with its own AI.
import { h } from "../core/dom";
import { L, lang, setLang } from "../core/i18n";
import { audioToggles } from "../core/audio-ui";
import { sfx } from "../core/sfx";
import { load, record, save } from "../core/store";
import { GAMES } from "../games";
import { cleanCode, findRoom } from "../core/online";

/** The games that can be played against a friend (online or on one device). */
const FRIEND = ["chess", "tavla", "dama", "connect4"];
/** Real-time games for up to four players online (no same-device mode). */
const PARTY = ["bomber"];

export const LOGO = `<svg viewBox="0 0 48 48" fill="none"><path d="M24 3 45 24 24 45 3 24Z" stroke="currentColor" stroke-width="3" stroke-linejoin="round"/><path d="M24 13 35 24 24 35 13 24Z" stroke="currentColor" stroke-width="2" opacity=".55"/><path d="M24 13 29.5 18.5 24 24 18.5 18.5Z" fill="var(--mag)"/><path d="M24 24 29.5 29.5 24 35 18.5 29.5Z" fill="var(--cyan)" opacity=".9"/></svg>`;
const REPO = "https://github.com/numan-ak/meydan";

export function renderHub(root: HTMLElement, open: (id: string) => void): void {
  let filter = load<"all" | "board" | "arcade" | "friend">("filter", "all");
  let how = load<"online" | "duo">("friendHow", "online");
  const grid = h("div", { class: "cabinets" });
  const friendBar = h("div", { class: "friend-bar" });
  const go = (id: string) => (filter === "friend" ? open(`${id}?mod=${how === "online" ? "yeni" : "iki"}`) : open(id));

  const paint = () => {
    grid.replaceChildren();
    friendBar.hidden = filter !== "friend";
    GAMES.filter((g) => filter === "all" || (filter === "friend" ? FRIEND.includes(g.id) || (how === "online" && PARTY.includes(g.id)) : g.kind === filter)).forEach((g, i) => {
      const r = record(g.id);
      const rec = g.kind === "board" ? (r.w + r.l + r.d ? `${r.w}${L("G", "W")} · ${r.l}${L("M", "L")} · ${r.d}${L("B", "D")}` : L("Henüz oynanmadı", "Not played yet")) : r.best ? `${L("Rekor", "Best")}: ${r.best}` : L("Rekor yok", "No record yet");
      grid.append(h("button", { class: "cab", style: `--accent:${g.accent};animation-delay:${i * 45}ms`, onclick: () => { sfx.click(); go(g.id); } },
        h("div", { class: "screen" }, h("span", { class: "art", html: g.art }), h("span", { class: "scan" }), h("span", { class: "no" }, String(GAMES.indexOf(g) + 1).padStart(2, "0"))),
        h("div", { class: "marquee" }, h("b", {}, g.name()), h("small", {}, g.blurb())),
        h("div", { class: "cab-foot" }, h("span", { class: "chip" }, g.tech()), h("span", { class: "rec" }, rec)),
        h("span", { class: "press" }, filter !== "friend" ? L("OYNA", "PLAY") : how === "online" ? L("ODA KUR", "OPEN ROOM") : L("İKİ KİŞİ", "TWO PLAYERS"), h("i", { html: "&#9656;" })),
        filter === "friend" ? h("span", { class: "cab-tag" }, PARTY.includes(g.id) ? L("2–4 kişi", "2–4 players") : L("2 kişi", "2 players")) : null));
    });
  };

  const chips = h("div", { class: "filters" });
  const chipList: [typeof filter, string][] = [["all", L("Tümü", "All")], ["board", L("Tahta oyunları", "Board games")], ["arcade", L("Arcade", "Arcade")], ["friend", L("Arkadaşınla oyna", "Play a friend")]];
  for (const [v, label] of chipList) {
    chips.append(h("button", { class: "fchip" + (v === filter ? " on" : "") + (v === "friend" ? " friend" : ""), onclick: (e: Event) => {
      filter = v; save("filter", v); sfx.click();
      chips.querySelectorAll(".fchip").forEach((c) => c.classList.toggle("on", c === e.currentTarget));
      paint();
    } }, label));
  }


  // "Play a friend": pick online or one device, then a game. Online opens a room at once; a code joins one.
  const howBox = h("div", { class: "seg" });
  const paintHow = () => howBox.querySelectorAll("button").forEach((b) => b.classList.toggle("on", b.dataset.v === how));
  for (const [v, label] of [["online", L("İnternetten", "Online")], ["duo", L("Aynı cihazda", "On this device")]] as const)
    howBox.append(h("button", { "data-v": v, onclick: () => { how = v; save("friendHow", v); sfx.click(); paintHow(); paint(); } }, label));
  paintHow();
  const codeIn = h("input", { class: "vs-in", placeholder: L("KOD", "CODE"), maxlength: "5", autocomplete: "off", spellcheck: "false", "aria-label": L("Oda kodu", "Room code") }) as HTMLInputElement;
  const joinNote = h("span", { class: "fb-note" });
  const joinBtn = h("button", { class: "btn" }, L("Katıl", "Join")) as HTMLButtonElement;
  const join = async () => {
    const code = cleanCode(codeIn.value);
    if (code.length !== 5) { joinNote.textContent = L("Kod beş harf olmalı.", "The code has five letters."); return; }
    joinBtn.disabled = true;
    joinNote.innerHTML = `<span class="spin"></span> ${L("Oda aranıyor…", "Looking for the room…")}`;
    const game = await findRoom(code, [...FRIEND, ...PARTY]);
    joinBtn.disabled = false;
    if (game) { joinNote.textContent = ""; open(`${game}?oda=${code}`); }
    else joinNote.textContent = L("Bu kodla açık bir oda bulunamadı ya da oda dolu.", "No open room with that code, or it is full.");
  };
  codeIn.addEventListener("input", () => { codeIn.value = cleanCode(codeIn.value); joinNote.textContent = ""; });
  codeIn.addEventListener("keydown", (e) => { if (e.key === "Enter") join(); });
  joinBtn.addEventListener("click", join);
  friendBar.append(
    h("div", { class: "fb-step" }, h("b", {}, "1"), h("span", {}, L("Nasıl oynayacaksınız?", "How will you play?")), howBox),
    h("div", { class: "fb-step" }, h("b", {}, "2"), h("span", {}, L("Aşağıdan bir oyun seç. İnternetten oynarken oda hemen kurulur; kodu ya da bağlantıyı arkadaşına gönderirsin.", "Pick a game below. Online, the room opens at once; send the code or link to your friend."))),
    h("div", { class: "fb-step fb-join" }, h("b", {}, "↳"), h("span", {}, L("Arkadaşın oda kurduysa:", "Your friend opened a room?")), codeIn, joinBtn, joinNote));

  root.replaceChildren(h("div", { class: "hub" },
    h("div", { class: "sky", "aria-hidden": "true" }, h("i", { class: "sun" }), h("i", { class: "floor" })),
    h("header", { class: "hub-top" },
      h("a", { class: "logo", href: "#/" }, h("span", { html: LOGO }), "MEYDAN"),
      h("div", { class: "top-r" },
        h("button", { class: "tbtn lang", onclick: () => setLang(lang() === "tr" ? "en" : "tr") }, lang() === "tr" ? "EN" : "TR"),
        ...audioToggles(),
        h("a", { class: "tbtn", href: REPO, target: "_blank", rel: "noopener", title: "GitHub", html: `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 2a10 10 0 0 0-3.2 19.5c.5.1.7-.2.7-.5v-1.7c-2.8.6-3.4-1.3-3.4-1.3-.5-1.2-1.1-1.5-1.1-1.5-.9-.6.1-.6.1-.6 1 .1 1.5 1 1.5 1 .9 1.6 2.4 1.1 3 .9.1-.7.4-1.1.6-1.4-2.2-.3-4.6-1.1-4.6-5 0-1.1.4-2 1-2.7-.1-.3-.4-1.3.1-2.7 0 0 .8-.3 2.8 1a9.6 9.6 0 0 1 5 0c1.9-1.3 2.8-1 2.8-1 .5 1.4.2 2.4.1 2.7.6.7 1 1.6 1 2.7 0 3.9-2.4 4.7-4.6 5 .4.3.7.9.7 1.9V21c0 .3.2.6.7.5A10 10 0 0 0 12 2Z"/></svg>` }))),
    h("section", { class: "hero" },
      h("h1", { class: "neon", "data-text": "MEYDAN" }, "MEYDAN"),
      h("p", {}, L("On klasik oyun, on farklı yapay zekâ. Rakibini yen, onu izle ve nasıl düşündüğünü gör.", "Ten classic games, ten different AIs. Beat them, watch them, and see how they think.")),
      h("div", { class: "counters" },
        h("span", {}, h("b", {}, "10"), L("oyun", "games")),
        h("span", {}, h("b", {}, "10"), L("yapay zekâ tekniği", "AI techniques")),
        h("span", {}, h("b", {}, "0"), L("sunucu", "servers")))),
    chips, friendBar, grid,
    h("footer", { class: "hub-foot" }, L("Her şey tarayıcında çalışır. Yapay zekâ hesapları ayrı bir iş parçacığında (Web Worker) yapılır, ekran donmaz.", "Everything runs in your browser. AI searches run in a Web Worker so the page never freezes."), " · ", h("a", { href: "https://numanak.com", target: "_blank", rel: "noopener" }, "Numan AK"))));
  paint();
}
