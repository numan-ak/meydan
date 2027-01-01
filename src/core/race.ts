// Races for up to four players: everyone plays the same game from the same seed on their own device, and a
// live ranking compares them (fastest finish, or highest score). Built on the rooms in party.ts: the host
// picks the seed and settings, guests report their progress to the host, and the host sends the ranking to all.
import { h } from "./dom";
import { L } from "./i18n";
import { partyPanel, type SeatInfo } from "./party";
import type { Host } from "./shell";
import { sfx } from "./sfx";
import "./race.css";

export interface RaceOptions {
  /** "time": fastest finish ranks first; "score": highest score ranks first; "score-time": among finishers the
   *  higher score ranks first and time breaks ties (e.g. fewest guesses, then fastest) */
  kind: "time" | "score" | "score-time";
  /** what the score means, e.g. "length" */
  unit: () => string;
  /** host: the settings everyone plays (level, size…) */
  settings: () => unknown;
  /** optional: called when the countdown begins, so the game can build its puzzle while the numbers run */
  prepare?(seed: number, settings: unknown): void;
  /** a race starts now for everyone (after the countdown): reset the game from seed and settings */
  start(seed: number, settings: unknown): void;
  /** left the room: back to single player */
  exit(): void;
}

export interface Race {
  readonly active: boolean;
  readonly racing: boolean;
  /** label: optional short text shown instead of the number (e.g. "3/6") */
  report(p: { score: number; done: boolean; finished?: boolean; label?: string }): void;
  refresh(): void;
}

interface Entry { seat: number; sc: number; d: boolean; f: boolean; t: number; l?: string }
/** What the host sends about twice a second. `el`: ms since the countdown of race n began. */
interface State { n: number; seed: number; set: unknown; el: number; b: Entry[]; over: boolean }

const COUNT = 3000;
const COLORS = ["var(--cyan)", "var(--mag)", "var(--lime)", "var(--orange)"];

export function raceRoom(host: Host, game: string, o: RaceOptions): Race {
  let n = 0, seed = 0, settings: unknown = null, goAt = 0, started = false, over = false, inRoom = false;
  let seats: SeatInfo[] = [], mySeat = 0, isHost = false;
  let board: Entry[] = [];
  let mine: Entry = { seat: 0, sc: 0, d: false, f: false, t: 0 };
  let sendT = 0, stateT = 0, timer = 0, countT = 0;

  const party = partyPanel(host, game, {
    start(s, me, hostSide) {
      seats = s; mySeat = me; isHost = hostSide; inRoom = true;
      if (hostSide) begin(n + 1, (Math.random() * 2 ** 31) >>> 0, o.settings(), 0);
      else { over = false; started = false; paintStrip(L("Yarış başlıyor…", "The race is starting…")); }
    },
    input(seat, d) {
      const e = d as Partial<Entry> & { n?: number };
      if (!isHost || !e || e.n !== n) return;
      upsert({ seat, sc: Number(e.sc) || 0, d: !!e.d, f: !!e.f, t: Number(e.t) || 0, l: typeof e.l === "string" ? e.l.slice(0, 12) : undefined });
    },
    state(d) {
      const st = d as State;
      if (!st || isHost) return;
      if (st.n !== n) begin(st.n, st.seed, st.set, st.el); // a new race, or we reloaded in the middle of one
      board = st.b;
      if (st.over && !over) finish();
      paint();
    },
    roster(s) { seats = s; mySeat = party.mySeat; if (isHost) checkOver(); paint(); },
    exit() { inRoom = false; stop(); o.exit(); },
  }, {
    intro: () => L("Dört kişiye kadar yarış: herkes aynı oyunu oynar, sıralama canlı görünür. Bir oda kur, kodu gönder; herkes gelince başlat.", "A race for up to four: everyone plays the same game and the ranking updates live. Open a room, send the code, and start when everyone is in."),
    empty: () => L("boş", "empty"),
    lock: false,
    hostNote: false,
  });

  // Ranking: in the console (kept visible while online) and as a strip above the game while racing.
  const rankSec = host.section(L("Sıralama", "Ranking"), "keep race-sec", true);
  rankSec.parentElement!.hidden = true;
  const strip = h("div", { class: "race-strip", hidden: true });
  host.stage.parentElement!.insertBefore(strip, host.stage);
  const veil = h("div", { class: "race-veil", hidden: true });
  document.body.append(veil);
  host.onExit(() => { veil.remove(); clearInterval(timer); clearTimeout(countT); });

  const lock = (on: boolean) => { host.controls.classList.toggle("online", on); };

  function begin(num: number, sd: number, set: unknown, elapsed: number) {
    n = num; seed = sd; settings = set; over = false; started = false;
    mine = { seat: mySeat, sc: 0, d: false, f: false, t: 0 };
    board = [];
    goAt = performance.now() + (COUNT - elapsed);
    lock(true);
    rankSec.parentElement!.hidden = false;
    clearTimeout(countT);
    try { o.prepare?.(seed, settings); } catch { /* the game builds it in start() then */ }
    if (elapsed >= COUNT) go(); else countdown();
    if (isHost) sendState();
    clearInterval(timer);
    timer = window.setInterval(tick, 250);
  }
  function countdown() {
    const left = goAt - performance.now();
    if (left <= 0) { veil.hidden = true; go(); return; }
    const k = Math.ceil(left / 1000);
    veil.hidden = false;
    veil.replaceChildren(h("div", { class: "race-count" }, h("b", {}, String(k)), h("small", {}, L("Herkese aynı oyun", "Same game for everyone"))));
    sfx.click();
    countT = window.setTimeout(countdown, left - (k - 1) * 1000 + 5);
  }
  function go() {
    if (started) return;
    started = true;
    veil.hidden = true;
    o.start(seed, settings);
    sfx.drop();
    paint();
  }
  function stop() {
    clearInterval(timer); clearTimeout(countT);
    started = false; over = false; board = [];
    veil.hidden = true; strip.hidden = true; rankSec.parentElement!.hidden = true;
    lock(false);
  }

  const elapsed = () => Math.max(0, performance.now() - goAt);
  function upsert(e: Entry) {
    const i = board.findIndex((x) => x.seat === e.seat);
    if (i >= 0) board[i] = e; else board.push(e);
    checkOver();
  }
  function checkOver() {
    if (!isHost || !started || over) return;
    const live = seats.filter((s) => s.human && s.on).map((s) => s.seat);
    if (live.length && live.every((s) => board.find((e) => e.seat === s)?.d)) { finish(); sendState(); }
  }
  function sendState() { if (isHost) party.sendState({ n, seed, set: settings, el: Math.round(performance.now() - (goAt - COUNT)), b: board, over } satisfies State); }
  function tick() {
    if (!inRoom) return;
    const now = performance.now();
    if (isHost) { if (now - stateT > 500) { stateT = now; sendState(); } }
    else if (now - sendT > 1500) { sendT = now; party.sendInput({ n, ...mine }); } // keep the host up to date after lost messages
    if (started && !over) paintStrip();
  }

  function finish() {
    over = true;
    lock(false);
    const r = ranked();
    const place = r.findIndex((e) => e.seat === mySeat);
    if (place === 0) sfx.win(); else sfx.draw();
    paint();
    showResults(r);
  }

  function ranked(): Entry[] {
    const all = seats.filter((s) => s.human).map((s) => board.find((e) => e.seat === s.seat) ?? { seat: s.seat, sc: 0, d: false, f: false, t: 0 });
    return all.sort((a, b) => {
      if (o.kind === "time" || o.kind === "score-time") {
        if (a.f !== b.f) return a.f ? -1 : 1;
        if (a.f && b.f) return o.kind === "score-time" ? b.sc - a.sc || a.t - b.t : a.t - b.t;
        return b.sc - a.sc;
      }
      return b.sc - a.sc || (a.d === b.d ? 0 : a.d ? 1 : -1);
    });
  }
  const who = (seat: number) => (seat === mySeat ? L("Sen", "You") : seat === 0 ? L("Oda sahibi", "Host") : L(`Oyuncu ${seat + 1}`, `Player ${seat + 1}`));
  const time = (ms: number) => { const s = ms / 1000; return s >= 60 ? `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, "0")}` : `${s.toFixed(1)} sn`.replace(" sn", L(" sn", " s")); };
  const val = (e: Entry) => {
    if (o.kind === "score") return e.l ?? `${e.sc}`;
    if (o.kind === "score-time") return e.f ? `${e.l ?? e.sc} · ${time(e.t)}` : e.d ? `${L("elendi", "out")}${e.l ? " · " + e.l : ""}` : e.l ?? `${e.sc}`;
    return e.f ? time(e.t) : e.d ? `${L("elendi", "out")} · ${e.l ?? e.sc}` : e.l ?? `${e.sc}`;
  };

  function rows(r: Entry[]) {
    return r.map((e, i) => h("div", { class: "race-row" + (e.seat === mySeat ? " me" : "") + (e.d && !e.f && o.kind !== "score" ? " out" : ""), style: `--c:${COLORS[e.seat]}` },
      h("b", { class: "race-pos" }, String(i + 1)), h("i", {}), h("span", {}, who(e.seat)),
      h("em", {}, val(e)), e.d && o.kind === "score" ? h("small", {}, "✕") : e.f ? h("small", {}, "✓") : null));
  }
  function paintStrip(note?: string) {
    if (!inRoom) { strip.hidden = true; return; }
    strip.hidden = false;
    if (note) { strip.replaceChildren(h("span", { class: "race-note" }, note)); return; }
    const r = ranked();
    strip.replaceChildren(
      h("span", { class: "race-clock" }, started && !over ? time(mine.f ? mine.t : elapsed()) : over ? L("Bitti", "Finished") : "—"),
      ...r.map((e, i) => h("span", { class: "race-chip" + (e.seat === mySeat ? " me" : ""), style: `--c:${COLORS[e.seat]}` }, h("b", {}, `${i + 1}.`), who(e.seat), h("em", {}, val(e)))));
  }
  function paint() {
    paintStrip();
    const r = ranked();
    rankSec.replaceChildren(h("p", { class: "vs-p" }, o.kind === "score-time" ? L(`Bitirenler arasında ${o.unit()} önce, süre sonra sayılır.`, `Among finishers, ${o.unit()} counts first, then time.`) : o.kind === "time" ? L("En hızlı bitiren önde. Bitiremeyenler ilerlemeye göre sıralanır.", "Fastest finish first; the rest by progress.") : L(`En yüksek ${o.unit()} önde.`, `Highest ${o.unit()} first.`)), ...rows(r));
  }
  function showResults(r: Entry[]) {
    const place = r.findIndex((e) => e.seat === mySeat) + 1;
    veil.hidden = false;
    veil.replaceChildren(h("div", { class: "race-result" },
      h("small", {}, L("YARIŞ BİTTİ", "RACE OVER")),
      h("h2", {}, place === 1 ? L("Birinci sensin!", "You came first!") : L(`${place}. oldun`, `You came ${place}${["st", "nd", "rd"][place - 1] ?? "th"}`)),
      h("div", { class: "race-rows" }, ...rows(r)),
      h("div", { class: "vs-row" },
        isHost ? h("button", { class: "btn pri", onclick: () => { veil.hidden = true; party.restart(); } }, L("Rövanş", "Rematch")) : h("span", { class: "vs-p" }, L("Rövanşı oda sahibi başlatır.", "The host starts a rematch.")),
        h("button", { class: "btn", onclick: () => { veil.hidden = true; } }, L("Kapat", "Close")))));
  }

  return {
    get active() { return inRoom; },
    get racing() { return started && !over; },
    report(p) {
      if (!started || over) return;
      if (mine.d) return; // a finished or dead player can't change their result
      mine = { seat: mySeat, sc: p.score, d: p.done, f: !!p.finished, t: p.finished ? Math.round(elapsed()) : 0, l: p.label };
      if (isHost) upsert(mine);
      else {
        const now = performance.now();
        if (p.done || now - sendT > 400) { sendT = now; party.sendInput({ n, ...mine }); }
        upsert(mine); // show my own progress at once
      }
      paint();
    },
    refresh() { party.refresh(); paint(); },
  };
}
