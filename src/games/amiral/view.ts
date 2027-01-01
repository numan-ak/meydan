// Amiral Battı: place a fleet, then take turns firing into the other sea.
// Against the AI (a probability-density hunter whose heat map plays out over your sea), two people on one
// device (with a cover screen between turns), or a friend online (fleets stay on each device; the defender's
// device answers every shot).
import { think, type Job } from "../../core/ai";
import { h, segmented } from "../../core/dom";
import { L, fmt } from "../../core/i18n";
import { savedRoom } from "../../core/online";
import type { Host } from "../../core/shell";
import { sfx } from "../../core/sfx";
import { amiralS } from "./sound";
import { bump, load, save } from "../../core/store";
import { versus } from "../../core/versus";
import { bars, log as logRow, stats } from "../../core/viz";
import { ICON, endCard, fit, howTo, side } from "../chess/kit";
import { density, type Aim, type Level } from "./ai";
import { FX, STAGES, campStore, cunningFleet, saveCamp, shipSvg, starsFor, unlocked } from "./extra";
import {
  CELLS, FLEET, HIT, N, SUNK, U, afloat, apply, cells, colOf, commit, coord, fits, honest, hitsOn, newMatch, playing,
  randomFleet, resolve, rowOf, shots, validFleet, type Entry, type Match, type Reveal, type Ship,
} from "./engine";
import "./amiral.css";

type Mode = "camp" | "ai" | "duo";
type Seat = 0 | 1;
const LETTERS = "ABCDEFGHIJ";
const NAMES = () => [L("Uçak gemisi", "Carrier"), L("Zırhlı", "Battleship"), L("Kruvazör", "Cruiser"), L("Denizaltı", "Submarine"), L("Muhrip", "Destroyer")];
const SWAP = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 8h13l-3-3M20 16H7l3 3"/></svg>`;
const AIM = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="7"/><path d="M12 2v5M12 17v5M2 12h5M17 12h5"/></svg>`;

interface Saved { f: Ship[]; s: string; t: number }
const fleetStore = () => load<Record<string, Saved>>("amiral.fleets", {});
function keepFleet(hash: string, f: Ship[], s: string) {
  const all = fleetStore();
  all[hash] = { f, s, t: Date.now() };
  const keys = Object.keys(all).sort((a, b) => all[b].t - all[a].t);
  for (const k of keys.slice(12)) delete all[k];
  save("amiral.fleets", all);
}
const salt = () => Math.random().toString(36).slice(2, 10) + Math.random().toString(36).slice(2, 6);

export function mount(host: Host): void {
  let mode: Mode = load<Mode>("amiral.mode", "camp");
  if (!["camp", "ai", "duo"].includes(mode)) mode = "camp";
  let camp = campStore();
  let stage = camp.at;
  const lvl = (): Level => (mode === "camp" ? STAGES[stage].lv : level);
  const shellCap = () => (mode === "camp" && !vs.active ? STAGES[stage].shells : 0);
  let outOfShells = false;
  let level: Level = load<Level>("amiral.level", "normal");
  let match: Match = newMatch();
  let history: Entry[] = [];
  let fleets: [Ship[] | null, Ship[] | null] = [null, null];
  let salts: [string, string] = ["", ""];
  let me: Seat = 0; // whose eyes: the player (AI mode), the online seat, or the duo player at the screen
  let draft: (Ship | null)[] = randomFleet();
  let placing: Seat = 0;
  let sel = -1; // ship picked in the tray / last touched
  let trayV = false;
  let focus: "enemy" | "mine" = "mine";
  let hint = false;
  let busy = false;
  let gen = 0;
  let job: Job<Aim> | null = null;
  let aiAim: Aim | null = null;
  let aiHeat: number[] | null = null;
  let aiStage = "";
  let reticle = -1;
  let fresh: { seat: Seat; c: number; r: number; ship?: number[] } | null = null;
  let cursor = 44, kbUsed = false;
  let localReady = false; // online: fleet locked in on this device
  let missing = false; // online: this device lost the fleet it committed to
  let onlineSeen = false;
  let cover: { title: string; sub: string; go: () => void } | null = null;
  let ended = false;
  let lastShooter: Seat = 0;

  // ------------------------------------------------------------------ layout
  const info = h("div", { class: "am-info" });
  const seaMine = h("div", { class: "am-sea mine" });
  const seaEnemy = h("div", { class: "am-sea enemy" });
  const fxLayer = h("div", { class: "am-fxl", "aria-hidden": "true" });
  const seas = h("div", { class: "am-seas" }, seaMine, seaEnemy, info, fxLayer);
  const tray = h("div", { class: "am-tray" });
  const coverEl = h("div", { class: "am-cover", hidden: true });
  const col = h("div", { class: "board-col am-col" }, seas, tray, coverEl);
  host.stage.append(col);
  howTo(col, "amiral", () => L("Filonu yerleştir, sonra düşman sularına ateş et. Gemiler birbirine değemez, köşeden bile. Vurursan bir atış daha hakkın olur; ilk tüm filoyu batıran kazanır.",
    "Place your fleet, then fire into the enemy sea. Ships may not touch, not even at a corner. A hit earns another shot; the first to sink the whole fleet wins."), seas);
  fit(host, col);
  const sidePanel = side(host, col);
  const end = endCard(seas);

  const layout = () => {
    if (host.closed) return;
    const w = host.stage.clientWidth;
    const was = col.classList.contains("am-wide");
    col.classList.toggle("am-wide", w >= 660 && !col.classList.contains("k-land"));
    if (was !== col.classList.contains("am-wide") && !drag) render();
  };
  host.on("resize", () => { layout(); requestAnimationFrame(layout); });
  for (const ms of [0, 150, 500, 1300]) setTimeout(layout, ms);

  // ------------------------------------------------------------------ controls and console
  const levelSeg = segmented<Level>([["easy", L("Kolay", "Easy")], ["normal", L("Orta", "Normal")], ["hard", L("Zor", "Hard")]], level, (v) => { level = v; save("amiral.level", v); paintConsole(); });
  levelSeg.hidden = mode !== "ai";
  const hintBtn = h("button", { class: "btn", "aria-pressed": "false", onclick: () => toggleHint() }, L("AI ne atardı?", "What would the AI shoot?"));
  host.controls.append(
    segmented<Mode>([["camp", L("Sefer", "Campaign")], ["ai", L("Serbest", "Quick battle")], ["duo", L("İki kişi", "Two players")]], mode, (m) => { mode = m; save("amiral.mode", m); levelSeg.hidden = m !== "ai"; hintBtn.hidden = m === "camp"; if (m === "camp" && hint) toggleHint(); newGame(); }),
    levelSeg,
    hintBtn,
    h("button", { class: "btn pri", onclick: () => newGame() }, L("Yeni oyun", "New game")),
  );
  const heatSec = host.section(L("Isı haritası", "Heat map"));
  const whySec = host.section(L("Son atışın gerekçesi", "Why that shot"));
  const shipSec = host.section(L("Gemi başına yerleşim", "Placements per ship"));
  const recSec = host.section(L("Rekorların", "Your records"));
  const logSec = host.section(L("Atış kaydı", "Shot log"), "keep");
  host.section(L("Kurallar", "Rules")).innerHTML = rulesHtml();
  const logBox = h("div", { class: "logbox" });
  logSec.append(logBox);

  const vs = versus(host, "amiral", {
    side: (first) => (first ? L("İlk atan", "Fires first") : L("İkinci atan", "Fires second")),
    start: (meFirst) => {
      if (onlineSeen) save("amiral.pend", null); // a rematch: the last game's waiting fleet is stale
      onlineSeen = true;
      me = meFirst ? 0 : 1;
      newGame(true);
    },
    move: (d) => receive(d as Entry),
    sync: (meFirst, lg) => { onlineSeen = true; me = meFirst ? 0 : 1; rebuild(lg as Entry[]); },
    exit: () => { me = 0; newGame(); },
    over: () => match.winner >= 0,
  });

  // ------------------------------------------------------------------ game flow
  const enemyOf = (s: Seat): Seat => (1 - s) as Seat;
  const phase = () => (match.winner >= 0 ? "over" : playing(match) ? "play" : "place");
  const online = () => vs.active;

  function clearAI() {
    job?.cancel(); job = null; busy = false; aiAim = null; aiHeat = null; reticle = -1; aiStage = "";
  }
  function newGame(keepSeat = false) {
    gen++;
    clearAI();
    match = newMatch();
    history = [];
    fleets = [null, null];
    salts = ["", ""];
    if (!keepSeat && !online()) me = 0;
    placing = online() ? me : 0;
    draft = randomFleet();
    sel = -1;
    localReady = false;
    missing = false;
    cover = null;
    fresh = null;
    ended = false;
    outOfShells = false;
    focus = "mine";
    end.hide();
    fxLayer.replaceChildren();
    logBox.replaceChildren();
    if (online()) {
      const p = load<{ code: string; f: Ship[]; s: string } | null>("amiral.pend", null);
      const code = savedRoom("amiral")?.code;
      if (p && p.code === code && validFleet(p.f)) { draft = p.f; fleets[me] = p.f; salts[me] = p.s; localReady = true; }
    }
    if (mode === "duo" && !online()) {
      cover = { title: L("1. oyuncu", "Player 1"), sub: L("Filonu yerleştir. 2. oyuncu bakmasın.", "Place your fleet. Player 2, look away."), go: () => { cover = null; render(); } };
    }
    paintConsole();
    render();
    drive();
  }

  /** Rebuilds an online game from the shared list of entries (reload, lost messages). */
  function rebuild(lg: Entry[]) {
    gen++;
    clearAI();
    match = newMatch();
    history = [];
    logBox.replaceChildren();
    for (const e of lg) if (apply(match, e)) { history.push(e); logEntry(e); }
    fleets = [null, null];
    localReady = false;
    missing = false;
    cover = null;
    fresh = null;
    ended = false;
    end.hide();
    placing = me;
    const hash = match.ready[me];
    if (hash) {
      const s = fleetStore()[hash];
      if (s) { fleets[me] = s.f; salts[me] = s.s; localReady = true; draft = s.f; } else missing = true;
    } else {
      const p = load<{ code: string; f: Ship[]; s: string } | null>("amiral.pend", null);
      const code = savedRoom("amiral")?.code;
      if (p && p.code === code && validFleet(p.f)) { draft = p.f; fleets[me] = p.f; salts[me] = p.s; localReady = true; }
      else draft = randomFleet();
    }
    focus = match.turn === me ? "enemy" : "mine";
    render();
    if (match.winner >= 0) finish(true);
    drive(true);
  }

  /** Adds an entry made on this device: applied here and, online, sent to the other side. */
  function push(e: Entry): boolean {
    if (!apply(match, e)) return false;
    history.push(e);
    if (online()) vs.send(e);
    logEntry(e);
    after(e);
    return true;
  }
  function receive(e: Entry) {
    if (!online() || !apply(match, e)) return;
    history.push(e);
    logEntry(e);
    after(e);
  }

  /** What happens after any entry, ours or theirs. */
  function after(e: Entry) {
    if (e.t === "r") {
      if (playing(match)) { focus = match.turn === me ? "enemy" : "mine"; sfx.lock(); }
    } else if (e.t === "s") {
      amiralS.fire();
      reticle = e.c;
    } else if (e.t === "a") {
      lastShooter = match.winner >= 0 ? match.winner as Seat : (e.r === 0 ? enemyOf(match.turn) : match.turn);
      const def = enemyOf(lastShooter);
      fresh = { seat: def, c: e.c, r: e.r, ship: e.ship };
      reticle = -1;
      amiralS.result(e.r); // incoming whistle, then splash / explosion / the hull going down
    }
    render();
    if (e.t === "a") impact(e, enemyOf(lastShooter));
    // the campaign's shell limit: the last shell fired without sinking the fleet loses the battle
    if (e.t === "a" && lastShooter === 0 && match.winner < 0 && shellCap() && shots(match.boards[1]) >= shellCap() && mode !== "duo" && !online()) {
      outOfShells = true;
      finish(false);
      return;
    }
    if (e.t === "a" && match.winner >= 0) { finish(false); if (online()) drive(); return; }
    if (e.t === "v") { if (ended) paintEnd(); return; }
    if (mode !== "duo" && !online()) {
      if (e.t !== "a") return;
      const g = gen;
      if (match.turn === 1) {
        busy = true;
        setTimeout(() => { if (g === gen && !host.closed) aiTurn(); }, lastShooter === 1 ? 500 : 650);
      } else if (lastShooter === 1) setTimeout(() => { if (g === gen && match.turn === 0 && match.winner < 0) { focus = "enemy"; render(); } }, 750);
      return;
    }
    drive();
  }

  /** Takes whatever automatic step the game is waiting for. */
  function drive(now = false) {
    if (host.closed) return;
    const g = gen;
    if (online()) {
      if (missing) return;
      if (phase() === "place" && localReady && match.ready[me] === null && (me === 0 || match.ready[0] !== null) && fleets[me]) {
        const hash = commit(fleets[me]!, salts[me]);
        keepFleet(hash, fleets[me]!, salts[me]);
        if (push({ t: "r", h: hash })) save("amiral.pend", null);
        return;
      }
      if (match.pending >= 0 && enemyOf(match.turn) === me && fleets[me]) {
        const c = match.pending, n = match.n;
        const answer = () => {
          if (g !== gen || match.pending !== c || match.n !== n) return;
          const b = match.boards[me];
          const res = resolve(fleets[me]!, b, c);
          const last = res.r === 2 && b.sunk.length === FLEET.length - 1;
          push({ t: "a", c, r: res.r, ...(res.ship ? { ship: res.ship } : {}), ...(last ? { rv: { fleet: fleets[me]!, salt: salts[me] } } : {}) });
        };
        now ? answer() : setTimeout(answer, 520);
        return;
      }
      if (match.winner === me && !match.reveal[me] && fleets[me]) push({ t: "v", rv: { fleet: fleets[me]!, salt: salts[me] } });
      return;
    }
  }

  /** A local shot (AI mode, duo): the answer is worked out at once from the known fleet. */
  function fire(c: number) {
    const def = enemyOf(match.turn);
    if (!push({ t: "s", c })) return;
    if (online()) return;
    const b = match.boards[def];
    const res = resolve(fleets[def]!, b, c);
    push({ t: "a", c, r: res.r, ...(res.ship ? { ship: res.ship } : {}) });
  }
  function shoot(c: number) {
    if (phase() !== "play" || busy || cover || match.pending >= 0 || ended) return;
    if (match.turn !== me) return;
    if (match.boards[enemyOf(me)].s[c] !== U) return;
    if (online() && !vs.peer) { /* the shot is kept and delivered when the friend is back */ }
    fire(c);
    if (mode === "duo" && !online() && match.winner < 0 && match.turn !== me) {
      // A miss: show it for a moment, then hand the device over.
      const g = gen, next = match.turn;
      busy = true;
      setTimeout(() => {
        if (g !== gen) return;
        busy = false;
        cover = { title: next ? L("2. oyuncunun sırası", "Player 2's turn") : L("1. oyuncunun sırası", "Player 1's turn"),
          sub: L("Cihazı ver. Diğer oyuncu bakmasın.", "Hand the device over. The other player looks away."),
          go: () => { cover = null; me = next; focus = "enemy"; fresh = null; render(); } };
        render();
      }, 1000);
    }
  }

  function aiTurn() {
    if (ended) return;
    busy = true;
    const g = gen;
    const t0 = performance.now();
    setTimeout(() => { if (g === gen) { focus = "mine"; render(); } }, 0);
    host.status(`<span class="spin"></span>${L("Yapay zekâ olasılıkları sayıyor…", "The AI is counting the odds…")}`);
    job = think<Aim>("amiral.aim", { board: match.boards[0], level: lvl() });
    job.promise.then((a) => {
      if (g !== gen || host.closed) return;
      aiAim = a;
      const stages = a.stages;
      const step = Math.max(60, Math.min(130, 560 / Math.max(1, stages.length)));
      let k = 0;
      const tick = () => {
        if (g !== gen || host.closed) return;
        if (k < stages.length) {
          aiHeat = stages[k].heat;
          aiStage = stageLabel(stages[k].label, a);
          k++;
          render();
          paintConsole();
          setTimeout(tick, step);
          return;
        }
        aiHeat = a.heat;
        reticle = a.pick;
        aiStage = "";
        render();
        paintConsole();
        sfx.tick();
        setTimeout(() => {
          if (g !== gen || host.closed) return;
          busy = false;
          job = null;
          fire(a.pick);
        }, 420);
      };
      setTimeout(tick, Math.max(0, 200 - (performance.now() - t0)));
    }).catch(() => {});
  }

  function stageLabel(lbl: string, a: Aim): string {
    if (lbl === "parity") return L(`Eşitlikte ızgara: (satır + sütun) mod ${a.parity}`, `Ties go to the (row + column) mod ${a.parity} grid`);
    if (lbl === "noise") return L("Gürültü ekleniyor", "Adding noise");
    if (lvl() === "hard") return L(`${fmt(+lbl)} filo örneklendi`, `${fmt(+lbl)} fleets sampled`);
    return L(`${lbl}'lik gemi sayıldı`, `Ship of ${lbl} counted`);
  }

  function ready() {
    if (!validFleet(draft)) return;
    const f = draft.slice() as Ship[];
    sfx.lock();
    if (online()) {
      fleets[me] = f; salts[me] = salt(); localReady = true;
      if (me === 1 && match.ready[0] === null) save("amiral.pend", { code: savedRoom("amiral")?.code ?? "", f, s: salts[me] });
      render();
      drive();
      return;
    }
    if (mode !== "duo") {
      fleets = [f, mode === "camp" && STAGES[stage].cunning ? cunningFleet() : randomFleet()];
      salts = [salt(), salt()];
      push({ t: "r", h: commit(fleets[0]!, salts[0]) });
      push({ t: "r", h: commit(fleets[1]!, salts[1]) });
      focus = "enemy";
      render();
      return;
    }
    // duo
    fleets[placing] = f;
    salts[placing] = salt();
    if (placing === 0) {
      placing = 1;
      draft = randomFleet();
      sel = -1;
      cover = { title: L("2. oyuncu", "Player 2"), sub: L("Filonu yerleştir. 1. oyuncu bakmasın.", "Place your fleet. Player 1, look away."), go: () => { cover = null; render(); } };
      render();
      return;
    }
    push({ t: "r", h: commit(fleets[0]!, salts[0]) });
    push({ t: "r", h: commit(fleets[1]!, salts[1]) });
    me = 0;
    focus = "enemy";
    cover = { title: L("1. oyuncu başlıyor", "Player 1 starts"), sub: L("Cihazı 1. oyuncuya ver.", "Hand the device to player 1."), go: () => { cover = null; render(); } };
    render();
  }

  function finish(quiet: boolean) {
    if (ended) return;
    ended = true;
    busy = false;
    clearAI();
    quietEnd = quiet;
    const w = (outOfShells ? 1 : match.winner) as Seat;
    const iWon = (mode === "duo" && !online()) || w === me;
    if (!quiet) {
      if (mode !== "duo" && !online()) { bump("amiral", iWon ? "w" : "l"); recordGame(iWon); }
      iWon ? sfx.win() : sfx.lose();
      if (iWon) navigator.vibrate?.([20, 50, 30]);
    }
    vs.refresh();
    focus = "enemy";
    const g = gen;
    setTimeout(() => { if (g === gen && !host.closed) { render(); paintEnd(); } }, quiet ? 0 : 1100);
  }
  /** The end card; painted again when the winner's fleet arrives online. */
  function paintEnd() {
    if (!ended) return;
    const w = (outOfShells ? 1 : match.winner) as Seat;
    const local = !online();
    const iWon = (mode === "duo" && local) || w === me;
    const title = mode === "duo" && local ? (w === 0 ? L("1. oyuncu kazandı", "Player 1 wins") : L("2. oyuncu kazandı", "Player 2 wins"))
      : outOfShells ? L("Mermi bitti", "Out of shells")
      : iWon ? L("Kazandın!", "You win!") : online() ? L("Arkadaşın kazandı", "Your friend wins") : L("Yapay zekâ kazandı", "The AI wins");
    const b = match.boards[enemyOf(w)];
    const mineB = match.boards[mode === "duo" && local ? enemyOf(w) : enemyOf(me)];
    const n = shots(mineB), acc = n ? Math.round((hitsOn(mineB) / n) * 100) : 0;
    const left = FLEET.length - match.boards[w].sunk.length;
    const myLeft = FLEET.length - match.boards[mode === "duo" && local ? w : me].sunk.length;
    let sub = mode === "duo" && local
      ? L(`${shots(b)} atış, %${Math.round((hitsOn(b) / Math.max(1, shots(b))) * 100)} isabet. Kazananın ${left} gemisi su üstünde.`, `${shots(b)} shots, ${Math.round((hitsOn(b) / Math.max(1, shots(b))) * 100)}% hits. The winner has ${left} ship${left === 1 ? "" : "s"} afloat.`)
      : L(`${n} atış, %${acc} isabet · ${myLeft} gemin su üstünde`, `${n} shots, ${acc}% hits · ${myLeft} of your ships afloat`);
    if (online()) {
      const them = enemyOf(me), rv = match.reveal[them];
      if (rv) sub += " " + (honest(rv, match.ready[them], match.boards[them]) ? L("Rakibin filosu doğrulandı ✓", "Your opponent's fleet checks out ✓") : L("Rakibin açıkladığı filo cevaplarıyla tutmuyor!", "Your opponent's revealed fleet does not match their answers!"));
    }
    host.status(title, iWon ? "good" : "bad");
    const wasPeek = end.open && seas.querySelector(".k-end")?.hasAttribute("hidden");
    const acts: { label: string; pri?: boolean; onclick: () => void }[] = [];
    let got: boolean[] | null = null;
    if (mode === "camp" && local) {
      got = starsFor(iWon, acc, myLeft);
      const had = camp.stars[stage];
      const now = got.filter(Boolean).length;
      if (!quietEnd) { camp.stars[stage] = Math.max(had, now); saveCamp(camp); }
      const nextOpen = stage + 1 < STAGES.length && unlocked(camp, stage + 1);
      if (iWon && nextOpen) acts.push({ label: L(`Sonraki: ${STAGES[stage + 1].rank()}`, `Next: ${STAGES[stage + 1].rank()}`), pri: true, onclick: () => goStage(stage + 1) });
      acts.push({ label: iWon ? L("Tekrar oyna", "Play again") : L("Tekrar dene", "Try again"), pri: !(iWon && nextOpen), onclick: () => newGame() });
      if (iWon && stage === STAGES.length - 1) sub += "\n" + L("Sefer tamamlandı, Amiral!", "Campaign complete, Admiral!");
    } else if (local) acts.push({ label: L("Yeni oyun", "New game"), pri: true, onclick: () => newGame() });
    end.show({ title, sub, tone: iWon ? "good" : "bad", icon: iWon ? ICON.trophy : ICON.cross, actions: acts });
    if (got) {
      const row = h("div", { class: "am-stars", "aria-label": L(`${got.filter(Boolean).length} yıldız`, `${got.filter(Boolean).length} stars`) },
        ...got.map((on, k) => h("span", { class: "am-star" + (on ? " on" : ""), style: `--d:${250 + k * 220}ms`, title: [L("Kazan", "Win"), L("%50 isabet", "50% hits"), L("3 gemi su üstünde", "3 ships afloat")][k] }, "★")));
      const legend = h("div", { class: "am-starl" }, ...[L("Zafer", "Victory"), L("%50+ isabet", "50%+ hits"), L("3+ gemi", "3+ ships")].map((t, k) => h("small", { class: got![k] ? "on" : "" }, t)));
      const t = seas.querySelector(".k-endt");
      t?.after(row, legend);
      if (!quietEnd) got.forEach((on, k) => { if (on) setTimeout(() => sfx.point(), 250 + k * 220); });
    }
    quietEnd = true;
    const box = seas.querySelector(".k-endbox") as HTMLElement | null;
    if (box && !wasPeek) { const r = box.getBoundingClientRect(); if (r.top < 60 || r.bottom > innerHeight) box.scrollIntoView({ block: "center", behavior: "smooth" }); }
    if (wasPeek) (seas.querySelector(".k-endpeek") as HTMLButtonElement | null)?.click();
  }
  let quietEnd = false;
  function goStage(i: number) {
    if (!unlocked(camp, i)) return;
    stage = i;
    camp.at = i;
    saveCamp(camp);
    sfx.click();
    newGame();
  }

  // ------------------------------------------------------------------ records and effects
  interface Rec { p: number; w: number; acc: number; fewest: number }
  function recordGame(won: boolean) {
    const r = { p: 0, w: 0, acc: 0, fewest: 0, ...load<Partial<Rec>>("amiral.recs", {}) } as Rec;
    const b = match.boards[1], n = shots(b), acc = n ? Math.round((hitsOn(b) / n) * 100) : 0;
    r.p++;
    if (won) { r.w++; r.acc = Math.max(r.acc, acc); if (!r.fewest || n < r.fewest) r.fewest = n; }
    save("amiral.recs", r);
    paintRecs();
  }
  function paintRecs() {
    const r = { p: 0, w: 0, acc: 0, fewest: 0, ...load<Partial<Rec>>("amiral.recs", {}) } as Rec;
    const total = camp.stars.reduce((a, x) => a + x, 0);
    recSec.innerHTML = stats([[L("Savaş", "Battles"), r.p], [L("Zafer", "Victories"), r.w], [L("En iyi isabet", "Best accuracy"), r.acc ? "%" + r.acc : "—"], [L("En az atışla", "Fewest shots"), r.fewest || "—"], [L("Sefer yıldızı", "Campaign stars"), `${total}/${STAGES.length * 3}`]])
      + `<p class="hint am-p">${L("Yapay zekâya karşı savaşlar (sefer ve serbest).", "Battles against the AI (campaign and quick).")}</p>`;
  }
  const shipName = (seat: Seat, cs: number[]): string => {
    const f = fleets[seat];
    if (f) { const k = f.findIndex((s) => cells(s).includes(cs[0])); if (k >= 0) return NAMES()[k]; }
    const k = FLEET.indexOf(cs.length as 5);
    if (cs.length === 3 && match.boards[seat].sunk.filter((x) => x.length === 3).length > 1) return NAMES()[3];
    return NAMES()[Math.max(0, k)];
  };
  /** The splash or blast where a shot landed, plus a banner when a ship goes down. */
  function impact(e: Extract<Entry, { t: "a" }>, def: Seat) {
    const seaEl = def === (online() ? me : mode === "duo" ? me : 0) ? seaMine : seaEnemy;
    if (seaEl.hidden) return;
    const cellEl = seaEl.querySelector(`.am-c[data-i="${e.c}"]`) as HTMLElement | null;
    if (!cellEl) return;
    const r = cellEl.getBoundingClientRect(), base = seas.getBoundingClientRect();
    const x = r.left - base.left + r.width / 2, y = r.top - base.top + r.height / 2;
    if (e.r === 0) FX.splash(fxLayer, x, y, r.width);
    else FX.blast(fxLayer, x, y, r.width, e.r === 2);
    if (e.r >= 1) {
      const board = seaEl.querySelector(".am-board");
      board?.classList.remove("shake"); void (board as HTMLElement | null)?.offsetWidth; board?.classList.add(e.r === 2 ? "shake" : "jolt");
      const mineHit = def === me && mode !== "duo";
      navigator.vibrate?.(e.r === 2 ? [30, 40, 60] : mineHit ? 22 : 12);
    }
    if (e.r === 2 && e.ship) {
      const name = shipName(def, e.ship);
      const ours = mode !== "duo" && !online() ? def === 0 : online() ? def === me : false;
      FX.banner(fxLayer, L(`${name} battı!`, `${name} sunk!`), ours ? "bad" : "good");
    }
  }

  function toggleHint() {
    hint = !hint;
    hintBtn.setAttribute("aria-pressed", String(hint));
    hintBtn.classList.toggle("on", hint);
    render();
  }

  // ------------------------------------------------------------------ console
  function logEntry(e: Entry) {
    if (e.t !== "a") return;
    const shooter = match.winner >= 0 ? match.winner as Seat : e.r === 0 ? enemyOf(match.turn) : match.turn;
    const who = online() ? (shooter === me ? L("Sen", "You") : L("Rakip", "Friend")) : mode === "duo" ? (shooter === 0 ? "P1" : "P2") : shooter === 0 ? L("Sen", "You") : "AI";
    const what = e.r === 0 ? L("ıska", "miss") : e.r === 1 ? L("isabet", "hit") : L(`batırdı (${e.ship?.length ?? "?"})`, `sunk (${e.ship?.length ?? "?"})`);
    logRow(logBox, `<b>${who}</b> ${coord(e.c)} · ${what}`, 120);
  }

  function paintConsole() {
    const a = aiAim;
    if (!a) {
      heatSec.innerHTML = `<p class="hint am-p">${L("Sıra yapay zekâya geçince her bilinmeyen kare için, kalan gemilerin oraya kaç farklı şekilde sığabileceğini sayar ve senin denizinin üstünde ısı haritası olarak gösterir. En sıcak kareye ateş eder.",
        "When the AI's turn comes it counts, for every unknown cell, how many ways the remaining ships could cover it, and paints that as a heat map over your sea. It fires at the hottest cell.")}</p>` +
        stats([[L("Seviye", "Level"), levelName()], [L("Mod", "Mode"), "—"], [L("Sayım", "Count"), "—"], [L("Hedef", "Target"), "—"]]);
      whySec.innerHTML = `<p class="hint am-p">${L("İlk atışından sonra burada gerekçesini okursun.", "After its first shot you can read its reasoning here.")}</p>`;
      shipSec.innerHTML = "";
      return;
    }
    const pick = a.pick;
    const v = a.heat[pick] ?? 0;
    const countLbl = lvl() === "hard" ? L("Örnek filo", "Fleets sampled") : L("Yerleşim", "Placements");
    heatSec.innerHTML = (aiStage ? `<div class="am-stage"><span class="spin"></span>${aiStage}</div>` : "") +
      stats([[L("Seviye", "Level"), levelName()], [L("Mod", "Mode"), a.mode === "target" ? L("Hedef", "Target") : L("Avlanma", "Hunt")],
        [countLbl, fmt(a.total)], [L("Hedef", "Target"), `${coord(pick)} · ${fmt(v)}`]]) +
      `<div class="am-legend"><i></i><span>${L("az", "few")}</span><b></b><span>${L("çok yerleşim", "many placements")}</span></div>`;
    whySec.innerHTML = `<p class="am-why">${why(a)}</p>`;
    const maxN = Math.max(1, ...a.per.map((p) => p.n));
    shipSec.innerHTML = a.per.length ? bars(a.per.map((p) => ({ label: `${p.len} ${"▮".repeat(p.len)}`, value: p.n / maxN, text: fmt(p.n) }))) +
      `<p class="hint am-p">${a.mode === "target" ? L("Yalnızca açıklanmamış isabetin üstünden geçen yerleşimler sayılır.", "Only placements through an unexplained hit are counted.") : L("Iska ve batık gemilerin çevresi elenmiş kalan yerleşimler.", "Placements left after misses and the water around sunk ships.")}${lvl() === "easy" && a.mode === "hunt" ? " " + L("Kolay seviye avlanırken yalnızca en büyük gemiyi düşünür.", "Easy only pictures the biggest ship while hunting.") : ""}</p>` : "";
  }
  const levelName = () => (lvl() === "easy" ? L("Kolay", "Easy") : lvl() === "hard" ? L("Zor", "Hard") : L("Orta", "Normal"));

  function why(a: Aim): string {
    const c = coord(a.pick), v = a.heat[a.pick] ?? 0;
    if (a.random) return L(`${c}: rastgele bir atış. Kolay seviye bazen hesabı bırakıp tahmin eder.`, `${c}: a random shot. Easy sometimes stops counting and guesses.`);
    const parts: string[] = [];
    if (lvl() === "hard" && a.samples) {
      const p = Math.round((v / Math.max(1, a.samples)) * 100);
      parts.push(L(`${c}: şimdiye kadar görülen her şeyle uyuşan ${fmt(a.samples)} rastgele filonun %${p}'inde burada bir gemi var.`,
        `${c}: of ${fmt(a.samples)} random fleets that fit everything seen so far, ${p}% have a ship here.`));
    } else {
      parts.push(L(`${c}: kalan gemilerin ${fmt(a.total)} olası yerleşiminden ${fmt(v)} tanesi bu kareden geçiyor.`,
        `${c}: ${fmt(v)} of the ${fmt(a.total)} possible placements of the remaining ships pass through this cell.`));
    }
    if (a.mode === "target") parts.push(L("Açıklanmamış bir isabet var: yalnızca onu kapsayan yerleşimler sayıldı, bu yüzden ısı isabetin çevresinde toplandı.",
      "There is an unexplained hit, so only placements covering it count and the heat gathers around it."));
    if (a.parity) parts.push(L(`Avlanırken neredeyse eşit kareler arasında (satır + sütun) mod ${a.parity} ızgarasını yeğler: kalan en küçük gemi bile bu ızgarayı kesmek zorunda.`,
      `While hunting it prefers the (row + column) mod ${a.parity} grid among near-equal cells: even the smallest ship left must cross it.`));
    if (a.second >= 0) parts.push(L(`İkinci en iyi kare ${fmt(a.second)} aldı.`, `The runner-up scored ${fmt(a.second)}.`));
    if (lvl() === "easy") parts.push(L("Kolay seviye sayıma gürültü ekler.", "Easy adds noise to the count."));
    return parts.join(" ");
  }

  // ------------------------------------------------------------------ drawing
  function sunkShipsOf(seat: Seat): number[][] { return match.boards[seat].sunk; }

  /** One sea. `own` shows the fleet; otherwise only what has been found out. */
  function drawSea(el: HTMLElement, seat: Seat, own: boolean, big: boolean) {
    const b = match.boards[seat];
    const placingNow = phase() === "place" && own;
    const canShoot = big && !own && phase() === "play" && !ended && match.turn === me && !busy && !cover && match.pending < 0 && (!online() || !missing);
    const grid = h("div", { class: "am-grid" + (canShoot ? " can" : "") + (placingNow ? " placing" : "") });
    const heat = own && mode !== "duo" && !online() ? aiHeat : !own && hint && phase() === "play" ? density(b, afloat(b)).heat : null;
    // contrast: stretch the counts between the coldest and the hottest unknown cell
    let top = 1, lo = 0;
    if (heat) {
      const vals = heat.filter((v, i) => v > 0 && b.s[i] === U);
      top = Math.max(1, ...vals);
      lo = vals.length > 1 ? Math.min(...vals) : 0;
      if (top - lo < top * 0.2) lo = Math.max(0, top * 0.8 - (top - lo));
    }
    let hot = -1;
    if (heat && !own) { let m = -1; for (let i = 0; i < CELLS; i++) if (b.s[i] === U && heat[i] > m) { m = heat[i]; hot = i; } }
    const showNum = big && heat && own && col.offsetWidth > 300;
    for (let i = 0; i < CELLS; i++) {
      const st = placingNow ? U : b.s[i];
      const cls = ["am-c", "s" + st];
      if (fresh && fresh.seat === seat && fresh.c === i) cls.push("fx" + fresh.r);
      if (fresh && fresh.seat === seat && fresh.r === 2 && fresh.ship?.includes(i)) cls.push("fxs");
      if (i === reticle && seat === enemyOf(match.turn)) cls.push("ret");
      if (i === hot) cls.push("best");
      if (canShoot && kbUsed && i === cursor) cls.push("cur");
      const cell = h("div", { class: cls.join(" "), "data-i": i, role: canShoot ? "button" : undefined, "aria-label": coord(i) });
      if (heat && st === U && heat[i] > 0) {
        cell.style.setProperty("--h", (0.12 + 0.88 * Math.pow(Math.max(0, heat[i] - lo) / Math.max(1, top - lo), 1.3)).toFixed(3));
        cell.classList.add("heat");
        if (showNum) cell.append(h("b", { class: "am-n" }, String(heat[i])));
      }
      grid.append(cell);
    }
    // ships: your own, sunk ones, and at the end the rest of the enemy fleet
    const shipsLayer = h("div", { class: "am-ships" });
    const put = (cs: number[], cls: string, k = -1) => {
      const c0 = Math.min(...cs), v = cs.length > 1 && cs[1] - cs[0] === N;
      const r = rowOf(c0), c = colOf(c0), len = cs.length;
      const el = h("div", { class: "am-ship " + cls + (v ? " v" : ""), "data-k": k, html: cls.startsWith("ghost") ? "" : shipSvg(len, v, k),
        style: `left:${c * 10}%;top:${r * 10}%;width:${(v ? 1 : len) * 10}%;height:${(v ? len : 1) * 10}%` });
      shipsLayer.append(el);
    };
    if (placingNow) {
      draft.forEach((s, k) => { if (s) put(cells(s), "own" + (k === sel ? " sel" : ""), k); });
    } else if (own && fleets[seat]) {
      fleets[seat]!.forEach((s, k) => { const cs = cells(s); put(cs, "own" + (cs.every((x) => b.s[x] === SUNK) ? " dead" : ""), k); });
    } else {
      for (const cs of sunkShipsOf(seat)) put(cs, "dead" + (fresh && fresh.seat === seat && fresh.ship && fresh.ship[0] === cs[0] ? " fxs" : ""));
      if (match.winner >= 0) {
        const rv: Reveal | null = fleets[seat] ? { fleet: fleets[seat]!, salt: "" } : match.reveal[seat];
        if (rv) for (const s of rv.fleet) { const cs = cells(s); if (!cs.every((x) => b.s[x] === SUNK)) put(cs, "ghost"); }
      }
    }
    grid.append(shipsLayer);
    if (placingNow) grid.addEventListener("pointerdown", (e) => gridDown(e, grid));
    if (canShoot) grid.addEventListener("click", (e) => {
      const t = (e.target as HTMLElement).closest(".am-c") as HTMLElement | null;
      if (t) shoot(Number(t.dataset.i));
    });
    const board = h("div", { class: "am-board" },
      h("div", { class: "am-top" }, ...LETTERS.split("").map((x) => h("span", {}, x))),
      h("div", { class: "am-left" }, ...Array.from({ length: N }, (_, r) => h("span", {}, String(r + 1)))),
      grid);
    const label = own ? (mode === "duo" && !online() ? (seat === 0 ? L("1. oyuncunun filosu", "Player 1's fleet") : L("2. oyuncunun filosu", "Player 2's fleet")) : L("Senin denizin", "Your sea"))
      : (online() ? L("Arkadaşının denizi", "Your friend's sea") : mode === "duo" ? (seat === 0 ? L("1. oyuncunun denizi", "Player 1's sea") : L("2. oyuncunun denizi", "Player 2's sea")) : L("Düşman denizi", "Enemy sea"));
    const left = afloat(b).length;
    el.replaceChildren(h("div", { class: "am-sl" }, h("b", {}, label), h("small", {}, phase() === "place" ? "" : L(`${left}/5 gemi`, `${left}/5 ships`))), board);
    el.classList.toggle("big", big);
    el.classList.toggle("mini", !big);
    el.classList.toggle("turn", phase() === "play" && ((own && match.turn !== me) || (!own && match.turn === me)));
    el.onclick = big ? null : () => { focus = focus === "enemy" ? "mine" : "enemy"; sfx.click(); render(); };
    el.setAttribute("aria-label", big ? "" : L("Büyüt", "Enlarge"));
  }

  function fleetPips(seat: Seat, own: boolean): HTMLElement {
    const b = match.boards[seat];
    const sunk = b.sunk.map((s) => s.length);
    const row = h("div", { class: "am-pips" });
    const used: number[] = [];
    FLEET.forEach((len, k) => {
      let dead = false;
      const j = sunk.findIndex((x, n) => x === len && !used.includes(n));
      if (own && fleets[seat]) dead = cells(fleets[seat]![k]).every((x) => b.s[x] === SUNK);
      else if (j >= 0) { dead = true; used.push(j); }
      const hits = own && fleets[seat] ? cells(fleets[seat]![k]).filter((x) => b.s[x] === HIT || b.s[x] === SUNK).length : 0;
      row.append(h("span", { class: "am-pip" + (dead ? " dead" : ""), title: NAMES()[k] }, ...Array.from({ length: len }, (_, q) => h("i", { class: own && q < hits ? "x" : "" }))));
    });
    return row;
  }

  function render() {
    if (host.closed) return;
    const ph = phase();
    const mine = online() ? me : mode === "duo" ? (ph === "place" ? placing : me) : 0;
    const theirs = enemyOf(mine);
    const narrowBig = focus;
    col.classList.toggle("am-placing", ph === "place");
    col.classList.toggle("focus-mine", narrowBig === "mine" || ph === "place");
    seaEnemy.hidden = ph === "place";
    const wide = col.classList.contains("am-wide");
    drawSea(seaMine, mine, true, ph === "place" || wide || narrowBig === "mine");
    if (ph !== "place") drawSea(seaEnemy, theirs, false, wide || narrowBig === "enemy");

    // info panel
    const kids: (Node | string)[] = [];
    if (ph === "place") {
      const waiting = online() && localReady;
      kids.push(h("b", { class: "am-it" }, waiting ? L("Hazırsın", "You are ready") : mode === "duo" && !online() ? (placing === 0 ? L("1. oyuncu: filonu yerleştir", "Player 1: place your fleet") : L("2. oyuncu: filonu yerleştir", "Player 2: place your fleet")) : L("Filonu yerleştir", "Place your fleet")),
        h("p", { class: "am-ip" }, waiting ? (match.ready[enemyOf(me)] !== null || (me === 1 && match.ready[0] !== null) ? L("Başlıyor…", "Starting…") : L("Arkadaşın filosunu yerleştiriyor…", "Your friend is placing their fleet…"))
          : L("Sürükleyerek taşı, döndürmek için gemiye dokun. Gemiler birbirine değemez, köşeden bile.", "Drag to move, tap a ship to turn it. Ships may not touch, not even at a corner.")));
      if (online() && !localReady && (me === 1 ? match.ready[0] !== null : false)) kids.push(h("p", { class: "am-ip ok" }, L("Arkadaşın hazır.", "Your friend is ready.")));
      if (mode === "camp" && !online()) kids.unshift(stageStrip());
    } else {
      const myTurn = match.turn === me;
      const whoTxt = ph === "over" ? L("Oyun bitti", "Game over") : mode === "duo" && !online() ? (match.turn === 0 ? L("1. oyuncu ateşte", "Player 1 to fire") : L("2. oyuncu ateşte", "Player 2 to fire"))
        : myTurn ? L("Ateş sırası sende", "Your shot") : online() ? L("Arkadaşın nişan alıyor", "Your friend is aiming") : L("Yapay zekâ nişan alıyor", "The AI is aiming");
      kids.push(h("b", { class: "am-it" + (myTurn && ph === "play" ? " me" : "") }, whoTxt));
      if (mode === "camp" && !online()) {
        const cap = shellCap(), used = shots(match.boards[1]);
        kids.push(h("div", { class: "am-rank" }, h("small", {}, `${stage + 1}/${STAGES.length} · ${STAGES[stage].rank()}`),
          cap ? h("span", { class: "am-shells" + (cap - used <= 10 ? " low" : "") }, L(`${Math.max(0, cap - used)} mermi`, `${Math.max(0, cap - used)} shells`)) : null));
      }
      kids.push(h("div", { class: "am-fl" }, h("small", {}, L("Düşman", "Enemy")), fleetPips(theirs, false)));
      kids.push(h("div", { class: "am-fl" }, h("small", {}, L("Senin", "Yours")), fleetPips(mine, true)));
      if (!wide) kids.push(h("button", { class: "am-swap", onclick: () => { focus = focus === "enemy" ? "mine" : "enemy"; sfx.click(); render(); } },
        h("span", { html: SWAP }), focus === "enemy" ? L("Filomu göster", "Show my fleet") : L("Düşman denizi", "Enemy sea")));
      if (missing) kids.push(h("p", { class: "am-ip bad" }, L("Bu oyundaki filon bu cihazda bulunamadı; cevap veremiyorsun. Odadan çıkıp yeni oyun açabilirsin.", "This device no longer has your fleet for this game, so it cannot answer shots. Leave and start a new room.")));
    }
    info.replaceChildren(...kids);

    // tray: beside the sea on wide screens, under it elsewhere
    const trayIn = wide && ph === "place";
    if (trayIn && tray.parentElement !== seas) seas.append(tray);
    else if (!trayIn && tray.parentElement !== col) col.insertBefore(tray, coverEl);
    tray.hidden = ph !== "place";
    if (ph === "place") paintTray();

    // cover
    coverEl.hidden = !cover;
    if (cover) {
      const c = cover;
      coverEl.replaceChildren(h("div", { class: "am-cbox" },
        h("div", { class: "am-cico", html: ICON.flag }),
        h("b", {}, c.title), h("p", {}, c.sub),
        h("button", { class: "btn pri", onclick: () => { sfx.click(); c.go(); } }, L("Hazırım", "I'm ready"))));
    }
    fresh = null;
    status();
    sidePanel.buttons([
      { icon: ICON.plus, label: L("Yeni", "New"), onclick: () => newGame(), off: online() },
      { icon: SWAP, label: L("Çevir", "Swap"), onclick: () => { focus = focus === "enemy" ? "mine" : "enemy"; render(); }, off: ph === "place" },
      { icon: AIM, label: L("İpucu", "Hint"), onclick: () => toggleHint(), on: hint, off: online() || mode === "camp" },
    ]);
  }

  function stageStrip(): HTMLElement {
    const st = STAGES[stage];
    const chips = STAGES.map((x, i) => {
      const open = unlocked(camp, i);
      return h("button", { class: "am-stg" + (i === stage ? " on" : "") + (open ? "" : " lock"), disabled: !open, "aria-label": `${i + 1}. ${x.rank()}${open ? "" : " · " + L("kilitli", "locked")}`, onclick: () => goStage(i) },
        h("b", {}, String(i + 1)), h("span", { class: "am-st3" }, ...[0, 1, 2].map((k) => h("i", { class: k < camp.stars[i] ? "on" : "" }, "★"))));
    });
    return h("div", { class: "am-camp" },
      h("div", { class: "am-ch" }, h("b", {}, `${st.rank()}`), h("small", {}, st.blurb())),
      h("div", { class: "am-stgs" }, ...chips));
  }

  function status() {
    const ph = phase();
    if (ph === "over") return;
    if (cover) { host.status(L("Cihazı devret", "Pass the device"), "warn"); return; }
    if (ph === "place") {
      if (online() && localReady) host.status(`<span class="spin"></span>${L("Arkadaşın bekleniyor…", "Waiting for your friend…")}`);
      else host.status(L("Filonu yerleştir", "Place your fleet"));
      return;
    }
    if (busy && mode !== "duo" && match.turn === 1) return; // the AI turn writes its own
    if (match.pending >= 0) { host.status(`<span class="spin"></span>${L(`${coord(match.pending)} cevabı bekleniyor…`, `Waiting for the answer at ${coord(match.pending)}…`)}`); return; }
    if (mode === "duo" && !online()) { host.status(match.turn === 0 ? L("1. oyuncu ateş ediyor", "Player 1 fires") : L("2. oyuncu ateş ediyor", "Player 2 fires")); return; }
    if (match.turn === me) host.status(L("Sıra sende: düşman denizine ateş et", "Your turn: fire into the enemy sea"), "good");
    else if (online()) host.status(`<span class="spin"></span>${L("Arkadaşının atışı…", "Your friend's shot…")}`);
  }

  // ------------------------------------------------------------------ placement: tray, drag, rotate
  function paintTray() {
    const ok = validFleet(draft);
    const locked = online() && localReady;
    const chips = FLEET.map((len, k) => {
      const placed = !!draft[k];
      const chip = h("button", { class: "am-chip" + (placed ? " placed" : "") + (k === sel ? " sel" : ""), disabled: locked,
        "aria-label": `${NAMES()[k]} (${len})` },
        h("span", { class: "am-cs" }, ...Array.from({ length: len }, () => h("i", {}))), h("small", {}, NAMES()[k]));
      chip.addEventListener("pointerdown", (e) => { if (!locked) chipDown(e as PointerEvent, k); });
      return chip;
    });
    tray.replaceChildren(
      // phones held sideways hide the info panel while placing: the campaign ladder sits with the tray
      mode === "camp" && !online() && col.classList.contains("k-land") ? stageStrip() : "",
      h("div", { class: "am-chips" }, ...chips),
      h("div", { class: "am-acts" },
        h("button", { class: "btn", disabled: locked, onclick: () => { draft = randomFleet(); sel = -1; sfx.shift(); render(); } }, L("Rastgele", "Random")),
        h("button", { class: "btn", disabled: locked || (sel < 0 && !draft.some((s) => !s)), onclick: () => rotateSel() }, L("Döndür", "Rotate")),
        h("button", { class: "btn", disabled: locked, onclick: () => { draft = FLEET.map(() => null); sel = 0; sfx.click(); render(); } }, L("Temizle", "Clear")),
        h("button", { class: "btn pri", disabled: !ok || locked, onclick: () => ready() }, locked ? L("Bekleniyor…", "Waiting…") : L("Hazır", "Ready"))),
    );
  }

  function rotateSel() {
    if (sel >= 0 && draft[sel]) { const s = draft[sel]!; rotate(sel, s.c); return; }
    trayV = !trayV; sfx.rotate(); render();
  }
  /** Turns ship k a quarter around the grabbed cell, nudging it to the nearest legal spot. */
  function rotate(k: number, grab: number) {
    const s = draft[k]!;
    const others = draft.filter((_, j) => j !== k);
    const v = !s.v;
    const off = cells(s).indexOf(grab);
    const tries: number[] = [off, ...Array.from({ length: s.len }, (_, q) => q).filter((q) => q !== off)];
    for (const q of tries) {
      const c = v ? grab - q * N : grab - q;
      if (c < 0 || (!v && rowOf(c) !== rowOf(grab))) continue;
      const ns = { c, len: s.len, v };
      if (fits(others, ns)) { draft[k] = ns; sel = k; sfx.rotate(); render(); return; }
    }
    sel = k;
    sfx.tick();
    render();
    const el = seaMine.querySelector(`.am-ship[data-k="${k}"]`);
    el?.classList.add("no");
  }

  interface Drag { k: number; off: number; v: boolean; len: number; x0: number; y0: number; moved: boolean; anchor: number; tray: boolean; grab: number; ghost: HTMLElement | null; grid: HTMLElement | null }
  let drag: Drag | null = null;

  const gridOf = () => seaMine.querySelector(".am-grid") as HTMLElement | null;
  function cellAt(grid: HTMLElement, x: number, y: number): number {
    const r = grid.getBoundingClientRect();
    const cx = Math.floor(((x - r.left) / r.width) * N), cy = Math.floor(((y - r.top) / r.height) * N);
    if (cx < 0 || cy < 0 || cx >= N || cy >= N) return -1;
    return cy * N + cx;
  }
  function gridDown(e: PointerEvent, grid: HTMLElement) {
    if (online() && localReady) return;
    const i = cellAt(grid, e.clientX, e.clientY);
    if (i < 0) return;
    const k = draft.findIndex((s) => s && cells(s).includes(i));
    if (k >= 0) {
      const s = draft[k]!;
      startDrag(e, { k, off: cells(s).indexOf(i), v: s.v, len: s.len, tray: false, grab: i });
    } else if (sel >= 0 && !draft[sel]) {
      const len = FLEET[sel];
      const ns = { c: i, len, v: trayV };
      if (fits(draft.filter((_, j) => j !== sel), ns)) {
        draft[sel] = ns; sfx.move();
        sel = draft.findIndex((s) => !s);
        render();
      } else sfx.tick();
    }
  }
  function chipDown(e: PointerEvent, k: number) {
    if (draft[k]) { sel = k; sfx.click(); render(); return; }
    sel = k;
    startDrag(e, { k, off: 0, v: trayV, len: FLEET[k], tray: true, grab: -1 });
  }
  function startDrag(e: PointerEvent, d: { k: number; off: number; v: boolean; len: number; tray: boolean; grab: number }) {
    e.preventDefault();
    drag = { ...d, x0: e.clientX, y0: e.clientY, moved: false, anchor: -1, ghost: null, grid: gridOf() };
    document.addEventListener("pointermove", dragMove);
    document.addEventListener("pointerup", dragUp);
    document.addEventListener("pointercancel", dragCancel);
  }
  function anchorFor(cell: number, d: Drag): number {
    if (cell < 0) return -1;
    const c = d.v ? cell - d.off * N : cell - d.off;
    if (c < 0 || (!d.v && rowOf(c) !== rowOf(cell))) return -1;
    return c;
  }
  function dragMove(e: PointerEvent) {
    const d = drag;
    if (!d || !d.grid) return;
    if (!d.moved && Math.hypot(e.clientX - d.x0, e.clientY - d.y0) < 8) return;
    if (!d.moved) {
      d.moved = true;
      d.ghost = h("div", { class: "am-ship ghostdrag" + (d.v ? " v" : "") });
      d.grid.append(d.ghost);
      d.grid.querySelector(`.am-ship[data-k="${d.k}"]`)?.classList.add("lift");
      // show the water the other ships keep to themselves
      const zone = new Set<number>();
      draft.forEach((o, j) => { if (o && j !== d.k) for (const x of cells(o)) for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) { const rr = rowOf(x) + dr, cc = colOf(x) + dc; if (rr >= 0 && rr < N && cc >= 0 && cc < N) zone.add(rr * N + cc); } });
      d.grid.querySelectorAll<HTMLElement>(".am-c").forEach((el) => { if (zone.has(Number(el.dataset.i))) el.classList.add("hz"); });
      navigator.vibrate?.(6);
    }
    // on touch, lift the ship a little above the finger so it can be seen
    const lift = e.pointerType === "touch" ? d.grid.getBoundingClientRect().height / N * 0.9 : 0;
    const cell = cellAt(d.grid, e.clientX, e.clientY - lift);
    const a = anchorFor(cell, d);
    d.anchor = a;
    const g = d.ghost!;
    if (cell < 0) { g.style.display = "none"; return; }
    const base = a >= 0 ? a : cell;
    const ns = { c: base, len: d.len, v: d.v };
    const ok = a >= 0 && fits(draft.filter((_, j) => j !== d.k), ns);
    g.style.display = "";
    g.classList.toggle("bad", !ok);
    const r = rowOf(base), c = colOf(base);
    g.style.cssText += `;left:${c * 10}%;top:${r * 10}%;width:${(d.v ? 1 : d.len) * 10}%;height:${(d.v ? d.len : 1) * 10}%`;
  }
  function endDrag() {
    document.removeEventListener("pointermove", dragMove);
    document.removeEventListener("pointerup", dragUp);
    document.removeEventListener("pointercancel", dragCancel);
  }
  function dragUp() {
    const d = drag;
    drag = null;
    endDrag();
    if (!d) return;
    if (!d.moved) {
      if (!d.tray) rotate(d.k, d.grab);
      else render();
      return;
    }
    const ns = { c: d.anchor, len: d.len, v: d.v };
    if (d.anchor >= 0 && fits(draft.filter((_, j) => j !== d.k), ns)) {
      draft[d.k] = ns;
      sel = d.tray ? draft.findIndex((s) => !s) : d.k;
      sfx.move();
    } else sfx.tick();
    render();
  }
  function dragCancel() { drag = null; endDrag(); render(); }

  // ------------------------------------------------------------------ keyboard: arrows aim, Enter fires
  host.on("keydown", (e) => {
    const t = e.target as HTMLElement | null;
    if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA") || e.ctrlKey || e.metaKey || e.altKey) return;
    if (phase() === "place" && (e.key === "r" || e.key === "R")) { rotateSel(); return; }
    if (phase() !== "play" || match.turn !== me || busy || cover) return;
    const mv: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -N, ArrowDown: N };
    if (e.key in mv) {
      e.preventDefault();
      kbUsed = true;
      const d = mv[e.key];
      const nx = cursor + d;
      if (nx >= 0 && nx < CELLS && !(Math.abs(d) === 1 && rowOf(nx) !== rowOf(cursor))) cursor = nx;
      focus = "enemy";
      render();
    } else if ((e.key === "Enter" || e.key === " ") && kbUsed) {
      if (t && t.tagName === "BUTTON") return;
      e.preventDefault();
      shoot(cursor);
    }
  });

  host.onExit(() => { gen++; job?.cancel(); endDrag(); });
  paintRecs();
  hintBtn.hidden = mode === "camp";
  if (!vs.active) newGame();
}

function rulesHtml(): string {
  const li = (tr: string, en: string) => `<li>${L(tr, en)}</li>`;
  return `<ol class="am-rules">${[
    li("Her oyuncunun 10 × 10 denizinde beş gemisi var: 5, 4, 3, 3 ve 2 karelik.", "Each player hides five ships on a 10 × 10 sea: 5, 4, 3, 3 and 2 squares long."),
    li("Gemiler düz durur ve birbirine değemez, köşeden bile. Bu yüzden batan bir geminin çevresi boş sudur.", "Ships lie straight and may not touch, not even at a corner, so the water around a sunk ship is empty."),
    li("Sırayla düşman denizine ateş edilir. Isabet ettirirsen bir atış daha yaparsın; ıska geçerse sıra karşıya geçer.", "Players take turns firing into the enemy sea. A hit earns another shot; a miss passes the turn."),
    li("Bir geminin bütün kareleri vurulunca gemi batar ve açıklanır.", "When every square of a ship is hit, it sinks and is revealed."),
    li("Düşmanın bütün filosunu ilk batıran kazanır.", "The first to sink the whole enemy fleet wins."),
    li("Sefer: altı rütbe. Her zafer bir sonrakini açar; yıldızlar zafer, %50 isabet ve su üstünde en az üç gemi için. Son iki rütbede mermin sınırlı.", "Campaign: six ranks. Each victory opens the next; stars for the win, 50% accuracy and keeping three ships afloat. The last two ranks limit your shells."),
  ].join("")}</ol>`;
}
