// Rooms for up to four players, for real-time games (Blast). The host's browser runs the game: guests send
// their inputs, the host sends snapshots of the world many times a second. Like the two-player rooms in
// online.ts there is no game server; messages go through a public MQTT relay (or a BroadcastChannel with ?yerel).
//
// One topic per room. Guests: hi, p (ping every 2 s), in (input), bye. Host: ro (roster, every 2 s and on
// change), go (a match starts), st (snapshot), ev (event), full, end. "look"/"here" let the arcade page find
// which game a code belongs to.
import { h } from "./dom";
import { L } from "./i18n";
import { OFFLINE_NOTE, offline, ROOT, cleanCode, codeFromLink, forgetLink, inviteLink, isLocalTest, localBus, mqttBus, newCode, type Bus } from "./online";
import type { Host } from "./shell";

export const MAX_SEATS = 4;
export interface SeatInfo { seat: number; human: boolean; on: boolean }

export interface PartyHooks {
  /** A match begins. Seat 0 is the host; seats without a human are bots. */
  start(seats: SeatInfo[], mySeat: number, isHost: boolean): void;
  /** Host only: a guest's input. */
  input?(seat: number, d: unknown): void;
  /** Guests only: a snapshot from the host. */
  state?(d: unknown): void;
  /** Everyone: a one-off event from the host. */
  event?(d: unknown): void;
  /** The roster changed (someone joined, dropped out or came back). */
  roster?(seats: SeatInfo[]): void;
  /** Left the room: back to single player. */
  exit(): void;
}

export interface Party {
  readonly active: boolean;
  readonly isHost: boolean;
  readonly mySeat: number;
  sendInput(d: unknown): void;
  sendState(d: unknown): void;
  sendEvent(d: unknown): void;
  /** Host: start a new match with whoever is in the room now. */
  restart(): void;
  refresh(): void;
}

const SAVE = "meydan.party";
type Phase = "idle" | "lobby" | "join" | "live";
interface Member { id: string; seat: number; seen: number }

export interface PartyOptions {
  /** the text shown before a room is opened */
  intro?: () => string;
  /** label of a seat with nobody in it (default: bot) */
  empty?: () => string;
  /** lock the controls row for the whole match (default true); a race locks it itself while racing */
  lock?: boolean;
  /** show the "your browser runs the game" note to the host (default true) */
  hostNote?: boolean;
}

export function partyPanel(host: Host, game: string, hooks: PartyHooks, opt: PartyOptions = {}): Party {
  const body = host.section(L("Arkadaşlarınla oyna", "Play with friends"), "vs", true);
  host.controls.append(h("button", { class: "btn", onclick: () => body.parentElement?.scrollIntoView({ behavior: "smooth", block: "center" }) }, L("Arkadaşlarınla oyna", "Play with friends")));

  let bus: Bus | null = null, topic = "", code = "", id = "", isHost = false, phase: Phase = "idle", note = "", copied = false;
  let members: Member[] = [];          // host: guests in the room
  let roster: SeatInfo[] = [];         // everyone: seat table as the host sent it
  let rosterIds: (string | null)[] = []; // guest: who sits where
  let mySeat = 0, lastHost = 0, timer = 0, failT = 0;

  const pub = (o: Record<string, unknown>) => bus?.pub(topic, { ...o, f: id });
  const lock = (on: boolean) => { if (opt.lock === false) on = false; host.controls.classList.toggle("online", on); body.closest(".console")?.classList.toggle("online", on); };
  const remember = () => { try { sessionStorage.setItem(SAVE, JSON.stringify({ game, code, id, isHost })); } catch { /* ignore */ } };

  function seats(): SeatInfo[] {
    const now = Date.now();
    return Array.from({ length: MAX_SEATS }, (_, s) => {
      if (s === 0) return { seat: 0, human: true, on: true };
      const m = members.find((x) => x.seat === s);
      return { seat: s, human: !!m, on: !!m && now - m.seen < 8000 };
    });
  }
  function sendRoster() {
    roster = seats();
    pub({ t: "ro", seats: roster, ids: Array.from({ length: MAX_SEATS }, (_, s) => (s === 0 ? id : members.find((m) => m.seat === s)?.id ?? null)), live: phase === "live" });
  }

  function open(asHost: boolean, c: string, resumeId?: string) {
    if (offline()) { note = OFFLINE_NOTE(); paint(); return; }
    close(false);
    isHost = asHost;
    code = c;
    id = resumeId ?? Math.random().toString(36).slice(2, 10);
    topic = ROOT + game + "/" + code;
    bus = isLocalTest() ? localBus() : mqttBus();
    members = [];
    phase = asHost ? "lobby" : "join";
    note = "";
    remember();
    bus.sub(topic, onMsg);
    bus.onUp(() => { if (isHost) sendRoster(); else pub({ t: "hi" }); });
    timer = window.setInterval(tick, 2000);
    if (!asHost) failT = window.setTimeout(() => { if (phase === "join" && !roster.length) { note = L("Bu kodla açık bir oda bulunamadı.", "No open room with that code."); close(true); } }, 15000);
    paint();
  }
  function close(tell: boolean) {
    if (!bus) return;
    const was = phase === "live";
    try { pub({ t: isHost ? "end" : "bye" }); } catch { /* ignore */ }
    const b = bus;
    setTimeout(() => b.close(), 150);
    bus = null;
    clearInterval(timer); clearTimeout(failT);
    phase = "idle"; roster = []; members = [];
    try { sessionStorage.removeItem(SAVE); } catch { /* ignore */ }
    lock(false);
    if (tell) { paint(); if (was) hooks.exit(); }
  }

  function tick() {
    if (!bus) return;
    if (isHost) {
      const before = JSON.stringify(roster);
      sendRoster();
      if (JSON.stringify(roster) !== before) { hooks.roster?.(roster); paint(); }
    } else {
      pub({ t: "p" });
      if (phase !== "join" && Date.now() - lastHost > 9000) { note = L("Oda sahibinin bağlantısı koptu, bekleniyor…", "The host dropped out; waiting…"); paint(); }
    }
  }

  function onMsg(m: any) {
    if (!m || m.f === id) return;
    if (m.to && m.to !== id) return;
    if (isHost) {
      const free = seats().find((s) => s.seat > 0 && !s.human);
      if (m.t === "look") { if (free) pub({ t: "here", to: m.f, game }); return; }
      let mem = members.find((x) => x.id === m.f);
      if (m.t === "hi" || (!mem && (m.t === "p" || m.t === "in"))) {
        if (!mem) {
          if (!free) { pub({ t: "full", to: m.f }); return; }
          mem = { id: m.f, seat: free.seat, seen: Date.now() };
          members.push(mem);
        }
        mem.seen = Date.now();
        sendRoster();
        hooks.roster?.(roster);
        paint();
        return;
      }
      if (!mem) return;
      mem.seen = Date.now();
      if (m.t === "in") hooks.input?.(mem.seat, m.d);
      else if (m.t === "bye") { members = members.filter((x) => x !== mem); sendRoster(); hooks.roster?.(roster); paint(); }
      return;
    }
    // guest
    if (m.t === "full") { if (phase === "join") { note = L("Oda dolu: dört kişi zaten içeride.", "The room is full: four players are in."); close(true); } return; }
    if (m.t === "ro") {
      lastHost = Date.now();
      clearTimeout(failT);
      roster = m.seats; rosterIds = m.ids;
      const s = rosterIds.indexOf(id);
      if (s < 0) { pub({ t: "hi" }); return; }
      const first = phase === "join";
      mySeat = s;
      if (first) {
        phase = m.live ? "live" : "lobby";
        if (m.live) { lock(true); hooks.start(roster, mySeat, false); }
      }
      note = "";
      hooks.roster?.(roster);
      paint();
      return;
    }
    lastHost = Date.now();
    if (m.t === "go") { roster = m.seats; phase = "live"; lock(true); hooks.start(roster, mySeat, false); paint(); }
    else if (m.t === "st") { if (phase === "live") hooks.state?.(m.d); } // before the first roster we don't know our seat yet
    else if (m.t === "ev") hooks.event?.(m.d);
    else if (m.t === "end") { note = L("Oda sahibi odayı kapattı.", "The host closed the room."); close(true); }
  }

  function start() {
    if (!isHost || !bus) return;
    roster = seats();
    phase = "live";
    lock(true);
    pub({ t: "go", seats: roster });
    hooks.start(roster, 0, true);
    paint();
  }

  async function copy() {
    try { await navigator.clipboard.writeText(inviteLink(game, code)); copied = true; paint(); setTimeout(() => { copied = false; paint(); }, 1600); } catch { /* ignore */ }
  }
  async function share() {
    const url = inviteLink(game, code);
    try { if (navigator.share) { await navigator.share({ title: "Meydan", text: L(`Meydan'da ${host.game.name()} oynayalım: oda ${code}`, `Let's play ${host.game.name()} on Meydan: room ${code}`), url }); return; } } catch { return; }
    copy();
  }

  const COLORS = ["var(--cyan)", "var(--mag)", "var(--lime)", "var(--orange)"];
  function seatList() {
    return h("div", { class: "pt-seats" }, ...(roster.length ? roster : seats()).map((s) => h("div", { class: "pt-seat" + (s.human ? " hum" : "") + (s.human && !s.on ? " off" : ""), style: `--c:${COLORS[s.seat]}` },
      h("i", {}),
      h("b", {}, s.seat === mySeat && phase !== "idle" ? L("Sen", "You") : s.seat === 0 ? L("Oda sahibi", "Host") : L(`Oyuncu ${s.seat + 1}`, `Player ${s.seat + 1}`)),
      h("small", {}, !s.human ? (opt.empty ? opt.empty() : L("bot", "bot")) : s.on ? L("bağlı", "connected") : L("koptu", "dropped")))));
  }

  function paint() {
    const k: (Node | string)[] = [];
    if (phase === "idle") {
      const input = h("input", { class: "vs-in", placeholder: L("KOD", "CODE"), maxlength: "5", autocomplete: "off", spellcheck: "false", "aria-label": L("Oda kodu", "Room code") }) as HTMLInputElement;
      const join = () => { const c = cleanCode(input.value); if (c.length === 5) open(false, c); else { note = L("Kod beş harf olmalı.", "The code has five letters."); paint(); } };
      input.addEventListener("input", () => { input.value = cleanCode(input.value); });
      input.addEventListener("keydown", (e) => { if (e.key === "Enter") join(); });
      k.push(
        h("p", { class: "vs-p" }, opt.intro ? opt.intro() : L("Dört kişiye kadar: bir oda kur, kodu gönder. Boş koltuklara botlar oturur. Oyunu oda sahibinin tarayıcısı yönetir; hamleler herkese açık bir aktarıcı üzerinden gider.", "Up to four players: open a room and send the code. Bots take the empty seats. The host's browser runs the game; inputs travel through a public relay.")),
        h("div", { class: "vs-row" }, h("button", { class: "btn pri", onclick: () => open(true, newCode()) }, L("Oda kur", "Open a room"))),
        h("div", { class: "vs-row" }, input, h("button", { class: "btn", onclick: join }, L("Katıl", "Join"))));
    } else if (phase === "join") {
      k.push(h("p", { class: "vs-p" }, h("span", { class: "spin" }), " ", L(`${code} odasına bağlanılıyor…`, `Connecting to room ${code}…`)),
        h("div", { class: "vs-row" }, h("button", { class: "btn", onclick: () => close(true) }, L("Vazgeç", "Cancel"))));
    } else {
      const humans = (isHost ? seats() : roster).filter((s) => s.human && s.on).length;
      if (phase === "lobby") k.push(h("div", { class: "vs-code", title: L("Oda kodu", "Room code") }, code));
      else k.push(h("div", { class: "stats" }, h("div", {}, h("small", {}, L("Oda", "Room")), h("b", {}, code)), h("div", {}, h("small", {}, L("Oyuncu", "Players")), h("b", {}, `${humans} / ${MAX_SEATS}`))));
      k.push(seatList());
      if (isHost && phase === "live" && opt.hostNote !== false) k.push(h("p", { class: "vs-p" }, L("Oyunu senin tarayıcın yönetiyor: bu sekmeyi önde tut. Arka planda tarayıcı yavaşlatır ve oyun herkes için takılır.", "Your browser runs the game: keep this tab in front. In the background the browser slows it down and the game stutters for everyone.")));
      if (phase === "lobby") k.push(h("p", { class: "vs-p" }, isHost
        ? (humans > 1 ? (opt.empty ? L("Herkes geldiyse başlat.", "Start when everyone is here.") : L("Herkes geldiyse başlat. Boş koltuklarda botlar oynar.", "Start when everyone is here. Bots play the empty seats.")) : L("Arkadaşların bekleniyor. Kodu söyle ya da bağlantıyı gönder.", "Waiting for friends. Tell them the code or send the link."))
        : L("Oda sahibinin başlatması bekleniyor…", "Waiting for the host to start…")));
      const row = h("div", { class: "vs-row" });
      if (isHost) row.append(h("button", { class: "btn pri", onclick: start, disabled: humans < 2 }, phase === "live" ? L("Yeniden başlat", "Restart") : L("Başlat", "Start")));
      if (phase === "lobby") row.append(h("button", { class: "btn" + (isHost ? "" : " pri"), onclick: share }, L("Bağlantıyı gönder", "Send the link")));
      row.append(h("button", { class: "btn", onclick: copy }, copied ? L("Kopyalandı", "Copied") : L("Kopyala", "Copy")), h("button", { class: "btn", onclick: () => close(true) }, L("Odadan çık", "Leave")));
      k.push(row);
    }
    if (note) k.push(h("p", { class: "vs-note" }, note));
    body.replaceChildren(...k);
  }

  // From the arcade page (?mod=yeni), an invite link (?oda=CODE) or a reload during a match.
  const linkCode = codeFromLink();
  const want = /[?&]mod=yeni\b/.test(location.hash);
  let saved: { game: string; code: string; id: string; isHost: boolean } | null = null;
  try { saved = JSON.parse(sessionStorage.getItem(SAVE) || "null"); } catch { /* ignore */ }
  if (saved && saved.game !== game) saved = null;
  if (want) { history.replaceState(null, "", "#/" + game); open(true, newCode()); }
  else if (linkCode) { forgetLink(); saved && saved.code === linkCode ? open(saved.isHost, linkCode, saved.id) : open(false, linkCode); }
  else if (saved) open(saved.isHost, saved.code, saved.id);
  else paint();

  host.onExit(() => {
    const same = location.hash.split("?")[0] === "#/" + game;
    if (same && bus) { const b = bus; bus = null; clearInterval(timer); clearTimeout(failT); b.close(); } // language switch: keep the room for the new view
    else close(false);
  });

  return {
    get active() { return phase === "live"; },
    get isHost() { return isHost; },
    get mySeat() { return mySeat; },
    sendInput(d) { if (!isHost) pub({ t: "in", d }); },
    sendState(d) { if (isHost) pub({ t: "st", d }); },
    sendEvent(d) { if (isHost) pub({ t: "ev", d }); },
    restart: start,
    refresh: paint,
  };
}
