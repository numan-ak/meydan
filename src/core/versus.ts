// The "play a friend" panel shared by the board games. It owns the room and tells the game when a match
// starts, when the other player moves and when a whole game has to be replayed; the game only maps seats to
// colours and plays moves.
import { h } from "./dom";
import { L } from "./i18n";
import { OFFLINE_NOTE, offline, cleanCode, codeFromLink, forgetLink, openRoom, savedRoom, type Room, type Seat } from "./online";
import type { Host } from "./shell";

export interface VersusHooks {
  /** The name of a side: the one that moves first (true) or second. */
  side(first: boolean): string;
  /** A new online game starts; `meFirst` is true when this player moves first. */
  start(meFirst: boolean): void;
  /** The other player's move. */
  move(d: unknown): void;
  /** Rebuild the game from these moves, without animation. */
  sync(meFirst: boolean, log: unknown[]): void;
  /** The online match ended; go back to playing the AI. */
  exit(): void;
  /** True when the current game is over (a rematch is offered then). */
  over(): boolean;
}

export interface Versus {
  /** True while an online game is on (from the friend's arrival until leaving). */
  readonly active: boolean;
  /** True when the other player is connected right now. */
  readonly peer: boolean;
  send(d: unknown): void;
  /** Repaints the panel, for example after the game ended. */
  refresh(): void;
}

type State = "idle" | "wait" | "join" | "play";

export function versus(host: Host, game: string, hk: VersusHooks): Versus {
  const body = host.section(L("Arkadaşınla oyna", "Play a friend"), "vs", true);
  let room: Room | null = null, state: State = "idle", peerOn = false, left = false, note = "", copied = false, meFirst = true;

  const ev = {
    start(f: Seat) { if (!room) return; state = "play"; meFirst = room.seat === f; lock(true); hk.start(meFirst); paint(); },
    move(d: unknown) { hk.move(d); },
    sync(f: Seat, log: unknown[]) { if (!room) return; state = "play"; meFirst = room.seat === f; lock(true); hk.sync(meFirst, log); paint(); },
    peer(on: boolean, bye?: boolean) { peerOn = on; left = !on && !!bye; paint(); },
    fail(r: "full" | "nohost") { note = r === "full" ? L("Bu oda dolu, iki kişi zaten oynuyor.", "That room is full; two people are already playing.") : L("Bu kodla açık bir oda bulunamadı.", "No open room with that code."); end(); },
  };
  // While playing a friend the AI-only panels and controls step aside; panels marked "keep" (move logs) stay.
  // On phones the console sits below the board, so the controls get a shortcut to the panel.
  host.controls.append(h("button", { class: "btn", onclick: () => body.parentElement?.scrollIntoView({ behavior: "smooth", block: "center" }) }, L("Arkadaşınla oyna", "Play a friend")));
  const lock = (on: boolean) => { host.controls.classList.toggle("online", on); body.closest(".console")?.classList.toggle("online", on); };

  function create() {
    if (offline()) { note = OFFLINE_NOTE(); paint(); return; }
    note = ""; room = openRoom(game, null, ev); state = "wait"; paint();
  }
  function join(code: string) {
    if (offline()) { note = OFFLINE_NOTE(); paint(); return; }
    code = cleanCode(code);
    if (code.length !== 5) { note = L("Kod beş harf olmalı.", "The code has five letters."); paint(); return; }
    note = "";
    room = openRoom(game, code, ev);
    state = "join";
    paint();
  }
  function end() {
    const was = state === "play";
    room?.leave();
    room = null;
    state = "idle";
    peerOn = false;
    lock(false);
    paint();
    if (was) hk.exit();
  }
  async function share() {
    if (!room) return;
    const url = room.link;
    const text = L(`Meydan'da benimle ${host.game.name()} oyna: oda ${room.code}`, `Play ${host.game.name()} with me on Meydan: room ${room.code}`);
    try {
      if (navigator.share) { await navigator.share({ title: "Meydan", text, url }); return; }
    } catch { return; }
    copy();
  }
  async function copy() {
    if (!room) return;
    try { await navigator.clipboard.writeText(room.link); copied = true; paint(); setTimeout(() => { copied = false; paint(); }, 1600); } catch { /* ignore */ }
  }

  function paint() {
    const kids: (Node | string)[] = [];
    if (state === "idle") {
      const input = h("input", { class: "vs-in", placeholder: L("KOD", "CODE"), maxlength: "5", autocomplete: "off", spellcheck: "false", "aria-label": L("Oda kodu", "Room code") }) as HTMLInputElement;
      input.addEventListener("input", () => { input.value = cleanCode(input.value); });
      input.addEventListener("keydown", (e) => { if (e.key === "Enter") join(input.value); });
      kids.push(
        h("p", { class: "vs-p" }, L("Bir oda kur, kodu ya da bağlantıyı arkadaşına gönder. Hesap gerekmez; hamleler herkese açık bir aktarıcı üzerinden iki tarayıcı arasında gider.", "Open a room and send the code or link to a friend. No account needed; moves travel between the two browsers through a public relay.")),
        h("div", { class: "vs-row" }, h("button", { class: "btn pri", onclick: create }, L("Oda kur", "Open a room"))),
        h("div", { class: "vs-row" }, input, h("button", { class: "btn", onclick: () => join(input.value) }, L("Katıl", "Join"))),
      );
      if (note) kids.push(h("p", { class: "vs-note" }, note));
    } else if (state === "wait" && room) {
      kids.push(
        h("div", { class: "vs-code", title: L("Oda kodu", "Room code") }, room.code),
        h("p", { class: "vs-p" }, h("span", { class: "spin" }), " ", L("Arkadaşın bekleniyor. Bu kodu söyle ya da bağlantıyı gönder.", "Waiting for your friend. Tell them this code or send the link.")),
        h("div", { class: "vs-row" },
          h("button", { class: "btn pri", onclick: share }, L("Bağlantıyı gönder", "Send the link")),
          h("button", { class: "btn", onclick: copy }, copied ? L("Kopyalandı", "Copied") : L("Kopyala", "Copy")),
          h("button", { class: "btn", onclick: end }, L("Vazgeç", "Cancel"))),
      );
    } else if (state === "join" && room) {
      kids.push(
        h("p", { class: "vs-p" }, h("span", { class: "spin" }), " ", L(`${room.code} odasına bağlanılıyor…`, `Connecting to room ${room.code}…`)),
        h("div", { class: "vs-row" }, h("button", { class: "btn", onclick: end }, L("Vazgeç", "Cancel"))),
      );
    } else if (state === "play" && room) {
      kids.push(
        h("div", { class: "vs-who" },
          h("span", { class: "vs-dot" + (peerOn ? " on" : "") }),
          h("b", {}, peerOn ? L("Arkadaşın bağlı", "Your friend is here") : left ? L("Arkadaşın odadan çıktı. Kod açık kalır; dönerse kaldığınız yerden sürer.", "Your friend left. The room stays open; if they come back you carry on.") : L("Arkadaşın bağlantısı koptu, bekleniyor…", "Your friend dropped out; waiting…"))),
        h("div", { class: "stats" },
          h("div", {}, h("small", {}, L("Oda", "Room")), h("b", {}, room.code)),
          h("div", {}, h("small", {}, L("Sen", "You")), h("b", {}, hk.side(meFirst)))),
        h("div", { class: "vs-row" },
          h("button", { class: "btn" + (hk.over() ? " pri" : ""), onclick: () => room?.rematch(), disabled: !hk.over() || !peerOn }, L("Rövanş", "Rematch")),
          h("button", { class: "btn", onclick: copy }, copied ? L("Kopyalandı", "Copied") : L("Bağlantı", "Link")),
          h("button", { class: "btn", onclick: end }, L("Odadan çık", "Leave"))),
        h("p", { class: "vs-p" }, L("Rövanşta renkler yer değiştirir.", "Sides swap in a rematch.")),
      );
    }
    body.replaceChildren(...kids);
  }

  // Opened from an invite link, or the page was reloaded during a match.
  const code = codeFromLink();
  const saved = savedRoom(game);
  const want = /[?&]mod=(yeni|iki)\b/.exec(location.hash)?.[1];
  if (want) {
    // Chosen on the arcade page: open a room right away, or switch the game to two players on this device.
    history.replaceState(null, "", "#/" + game);
    if (want === "yeni") create();
    else setTimeout(() => (host.controls.querySelector('[data-v="duo"]') as HTMLButtonElement | null)?.click(), 0);
  } else if (code) { forgetLink(); if (saved?.code === code) { room = openRoom(game, null, ev, saved); state = saved.seat ? "join" : "wait"; } else join(code); }
  else if (saved) { room = openRoom(game, null, ev, saved); state = saved.seat ? "join" : "wait"; }
  paint();

  host.onExit(() => {
    // A language switch remounts the same game: keep the room for the new view. Anything else leaves it.
    const same = location.hash.split("?")[0] === "#/" + game;
    if (same && room) room.suspend(); else room?.leave();
  });

  return {
    get active() { return state === "play"; },
    get peer() { return peerOn; },
    send(d) { room?.send(d); },
    refresh: paint,
  };
}
