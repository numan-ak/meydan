import { think, type Job } from "../../core/ai";
import { h, segmented } from "../../core/dom";
import { L, fmt } from "../../core/i18n";
import type { Host } from "../../core/shell";
import { sfx } from "../../core/sfx";
import { tavlaS } from "./sound";
import { versus } from "../../core/versus";
import "./tavla.css";
import { ICON, endCard, fit, howTo, side } from "../chess/kit";
import { bump } from "../../core/store";
import { bars, evalBar, log, stats } from "../../core/viz";
import { evaluate, winProb, type TavlaResult } from "./ai";
import { apply, clone, notation, routesFrom, pips, points, sequences, start, winner, type Seq, type TMove, type TState } from "./engine";

type Mode = "play" | "duo" | "watch";
type Entry = { r: [number, number] } | { m: [number, number][] };
const PIPS: Record<number, number[]> = { 1: [4], 2: [0, 8], 3: [0, 4, 8], 4: [0, 2, 6, 8], 5: [0, 2, 4, 6, 8], 6: [0, 2, 3, 5, 6, 8] };

export function mount(host: Host): void {
  let s = start();
  let mode: Mode = "play";
  let plies: 1 | 2 = 2;
  let dice: [number, number] = [0, 0];
  let used: TMove[] = [];
  let seqs: Seq[] = [];
  let selected = -1;
  let turnStart: TState = clone(s);
  let job: Job<TavlaResult & { moves: TMove[] }> | null = null;
  let busy = false;
  let score: [number, number] = [0, 0];
  let hintFor = "";
  let sug: TMove | null = null; // first step of the AI's hint

  const boardEl = h("div", { class: "tboard" });
  const diceEl = h("div", { class: "dice" });
  const wrap = h("div", { class: "board-wrap tavla" }, boardEl);
  const col = h("div", { class: "tavla-col" }, wrap, diceEl);
  host.stage.append(col);
  howTo(col, "tavla", () => L("Bütün pullarını kendi evine (sağ alt) getir, sonra topla. Bir pula dokun, sonra parlayan haneye. Tek duran rakip pulunu kırabilirsin.", "Bring all your checkers home (bottom right), then bear them off. Tap a checker, then a lit point. A lone enemy checker can be hit."));
  fit(host, col);
  const sidePanel = side(host, col, { settings: true });
  const end = endCard(wrap);
  /** The checker that just landed (White's point numbering), animated once on the next draw. */
  let land: { p: number; side: number } | null = null;
  const landed = (m: TMove) => { land = { p: m.to === 0 ? -1 : s.turn === 0 ? m.to : 25 - m.to, side: s.turn }; };
  const undoBtn = h("button", { class: "btn", "data-keep": true, onclick: () => undoPartial() }, L("Hamleyi geri al", "Undo move"));
  const hintBtn = h("button", { class: "btn", onclick: () => hint() }, L("İpucu", "Hint"));
  host.controls.append(
    segmented<Mode>([["play", L("Sen vs AI", "You vs AI")], ["duo", L("İki kişi", "Two players")], ["watch", L("AI vs AI izle", "Watch AI vs AI")]], mode, (m) => { mode = m; newGame(); }),
    segmented<"1" | "2">([["1", L("Hızlı (1 zar)", "Fast (1 roll)")], ["2", L("Derin (2 zar)", "Deep (2 rolls)")]], "2", (v) => { plies = Number(v) as 1 | 2; }),
    undoBtn,
    hintBtn,
    h("button", { class: "btn pri", onclick: () => newGame() }, L("Yeni oyun", "New game")),
  );

  sidePanel.buttons([
    { icon: ICON.undo, label: L("Geri al", "Undo"), onclick: () => undoPartial() },
    { icon: ICON.bulb, label: L("İpucu", "Hint"), onclick: () => hint() },
    { icon: ICON.plus, label: L("Yeni", "New"), onclick: () => newGame() },
  ]);
  const winEl = host.section(L("Kazanma ihtimali", "Win probability"));
  const statEl = host.section(L("Durum", "State"));
  const candEl = host.section(L("Değerlendirilen hamleler", "Moves considered"));
  const logEl = h("div", { class: "logbox" });
  host.section(L("Hamle kaydı", "Move log")).append(logEl);
  for (const el of [winEl, statEl, logEl]) el.closest(".sec")!.classList.add("keep");

  // Online: the player whose turn it is rolls and sends the dice, then sends the moves when the turn ends.
  let mine: 0 | 1 = 0;
  let chain: Promise<void> = Promise.resolve();
  let epoch = 0;
  const vs = versus(host, "tavla", {
    side: (first) => (first ? L("Beyaz", "White") : L("Siyah", "Black")),
    start: (meFirst) => { mine = meFirst ? 0 : 1; chain = Promise.resolve(); newGame(); },
    move: (d) => { chain = chain.then(() => remote(d as Entry)).catch(() => {}); },
    sync: (meFirst, entries) => { mine = meFirst ? 0 : 1; chain = Promise.resolve(); replay(entries as Entry[]); },
    exit: () => newGame(),
    over: () => winner(s) >= 0,
  });

  function newGame() {
    tavlaS.warm();
    epoch++;
    job?.cancel();
    s = start();
    used = [];
    selected = -1;
    busy = false;
    end.hide();
    candHint();
    logEl.replaceChildren();
    s.turn = vs.active ? 0 : Math.random() < 0.5 ? 0 : 1;
    beginTurn();
  }

  function candHint() {
    candEl.innerHTML = `<div class="hint">${vs.active ? L("Arkadaşınla oynarken yapay zekâ susar; kazanma ihtimali yine de her hamlede güncellenir.", "The AI stays quiet while you play a friend; the win estimate still updates every move.") : L("Yapay zekânın sırası gelince burada aday hamleleri görürsün.", "Candidate moves appear here on the AI's turn.")}</div>`;
  }

  function replay(entries: Entry[]) {
    epoch++;
    job?.cancel();
    candHint();
    s = start();
    s.turn = 0;
    used = [];
    selected = -1;
    busy = false;
    logEl.replaceChildren();
    let rolled = false;
    for (const e of entries) {
      if ("r" in e) { dice = e.r; used = []; rolled = true; continue; }
      seqs = sequences(s, dice, false);
      for (const [from, die] of e.m) {
        const m = nextMovesAny().find((x) => x.from === from && x.die === die);
        if (!m) break;
        apply(s, m.from, m.die);
        used.push(m);
      }
      log(logEl, `<b>${sideName(s.turn)}</b> ${dice.join("-")} · ${used.length ? notation(used) : L("pas", "pass")}`);
      s.turn = (1 - s.turn) as 0 | 1;
      used = [];
      rolled = false;
    }
    if (winner(s) >= 0) { draw(); finish(winner(s) as 0 | 1); return; }
    if (!rolled) { beginTurn(); return; }
    turnStart = clone(s);
    seqs = sequences(s, dice, false);
    draw();
    afterRoll();
  }

  async function remote(e: Entry) {
    if (!vs.active || host.closed || s.turn === mine) return;
    const ep = epoch;
    if ("r" in e) {
      busy = true;
      used = [];
      selected = -1;
      await rollAnim(e.r);
      if (ep !== epoch) return;
      turnStart = clone(s);
      seqs = sequences(s, dice, false);
      busy = false;
      draw();
      host.status(`<span class="spin"></span>${L("Arkadaşın oynuyor…", "Your friend is moving…")}`);
      return;
    }
    for (const [from, die] of e.m) {
      const m = nextMovesAny().find((x) => x.from === from && x.die === die);
      if (!m) break;
      await new Promise((res) => setTimeout(res, 380));
      if (host.closed || ep !== epoch) return;
      landed(m);
      apply(s, m.from, m.die);
      used.push(m);
      checkerSound([m]);
      draw();
    }
    await new Promise((res) => setTimeout(res, 350));
    if (!host.closed && ep === epoch) endTurn(true);
  }

  const isHuman = () => (vs.active ? s.turn === mine : mode === "duo" || (mode === "play" && s.turn === 0));
  const vsAI = () => !vs.active && mode === "play";
  const sideName = (t: number) => (t === 0 ? L("Beyaz", "White") : L("Siyah", "Black"));

  async function beginTurn() {
    const w = winner(s);
    if (w >= 0) return finish(w as 0 | 1);
    used = [];
    selected = -1;
    if (vs.active && s.turn !== mine) {
      draw();
      host.status(`<span class="spin"></span>${L("Arkadaşın zar atıyor…", "Your friend is rolling…")}`);
      return;
    }
    busy = true;
    const ep = epoch;
    await rollAnim();
    if (ep !== epoch || host.closed) return;
    if (vs.active) vs.send({ r: dice });
    turnStart = clone(s);
    seqs = sequences(s, dice, false);
    busy = false;
    draw();
    afterRoll();
  }

  function afterRoll() {
    if (!seqs.length || !seqs[0].moves.length) {
      host.status(`${sideName(s.turn)}: ${L("oynanacak hamle yok", "no legal move")}`, "warn");
      if (!vs.active || s.turn === mine) setTimeout(() => { if (!host.closed) endTurn(); }, 1200);
      return;
    }
    if (vs.active && s.turn !== mine) { host.status(`<span class="spin"></span>${L("Arkadaşın oynuyor…", "Your friend is moving…")}`); return; }
    if (isHuman()) host.status(mode === "duo" && !vs.active ? `${sideName(s.turn)}: ${L("bir pul seç", "pick a checker")}` : L("Sıra sende: bir pul seç", "Your move: pick a checker"));
    else aiTurn();
  }

  /** A checker set down: knocking a blot onto the bar, bearing off into the tray, or a plain move. */
  function checkerSound(steps: TMove[]) {
    if (steps.some((m) => m.hit)) tavlaS.hit();
    else if (steps[steps.length - 1]?.to === 0) tavlaS.off();
    else tavlaS.move();
  }
  function rollAnim(final?: [number, number]): Promise<void> {
    tavlaS.dice(); // shaken in the hand, thrown, bouncing and tumbling while the faces spin
    return new Promise((res) => {
      let n = 0;
      const id = setInterval(() => {
        dice = [1 + Math.floor(Math.random() * 6), 1 + Math.floor(Math.random() * 6)];
        drawDice(true);
        if (++n >= 7 || host.closed) { clearInterval(id); if (final) dice = [final[0], final[1]]; drawDice(false); res(); }
      }, 70);
    });
  }

  function aiTurn() {
    host.status(`<span class="spin"></span>${sideName(s.turn)}: ${L("yapay zekâ hesaplıyor…", "the AI is calculating…")}`);
    const snapshot = clone(s);
    job = think("tavla.choose", { state: snapshot, dice, plies: mode === "watch" ? 1 : plies }, (r: TavlaResult) => showCandidates(r));
    job.promise.then(async (r) => {
      if (host.closed) return;
      showCandidates(r);
      for (const m of r.moves) {
        await new Promise((res) => setTimeout(res, mode === "watch" ? 260 : 420));
        if (host.closed) return;
        landed(m);
        apply(s, m.from, m.die);
        used.push(m);
        checkerSound([m]);
        draw();
      }
      setTimeout(() => { if (!host.closed) endTurn(); }, mode === "watch" ? 250 : 500);
    }).catch(() => {});
  }

  function endTurn(fromFriend = false) {
    if (vs.active && !fromFriend) vs.send({ m: used.map((m) => [m.from, m.die]) });
    log(logEl, `<b>${sideName(s.turn)}</b> ${dice.join("-")} · ${used.length ? notation(used) : L("pas", "pass")}`);
    s.turn = (1 - s.turn) as 0 | 1;
    showWin();
    beginTurn();
  }

  function finish(w: 0 | 1) {
    const p = points(s, w);
    score[w] += p;
    const mars = p === 2 ? " · " + L("MARS!", "GAMMON!") : "";
    const label = `${sideName(w)} ${L("kazandı", "wins")}${mars}`;
    const me = vs.active ? mine : vsAI() ? 0 : -1;
    const shown = vs.active ? (w === mine ? L("Kazandın!", "You win!") : L("Arkadaşın kazandı", "Your friend wins")) + mars : label;
    host.status(`${shown} · ${score[0]} – ${score[1]}`, me >= 0 ? (w === me ? "good" : "bad") : "");
    if (vsAI()) bump("tavla", w === 0 ? "w" : "l");
    if (me >= 0) w === me ? sfx.win() : sfx.lose();
    if (!(mode === "watch" && !vs.active)) tavlaS.close(1.4); // the box closed on the finished game
    log(logEl, `<b>${label}</b>`);
    vs.refresh();
    if (!(mode === "watch" && !vs.active)) {
      const ep = epoch;
      setTimeout(() => {
        if (host.closed || ep !== epoch) return;
        const title = me >= 0 ? (w === me ? L("Kazandın!", "You win!") : vs.active ? L("Arkadaşın kazandı", "Your friend wins") : L("Yapay zekâ kazandı", "The AI wins")) : label;
        end.show({
          title: title + (p === 2 ? " · " + L("Mars", "Gammon") : ""),
          sub: `${L("Skor", "Score")} ${score[0]} – ${score[1]}${p === 2 ? " · " + L("iki puan", "two points") : ""}`,
          tone: me >= 0 ? (w === me ? "good" : "bad") : "",
          icon: me < 0 || w === me ? ICON.trophy : ICON.cross,
          actions: vs.active ? [] : [{ label: L("Yeni oyun", "New game"), pri: true, onclick: () => newGame() }],
        });
      }, 700);
    }
    if (mode === "watch" && !vs.active) setTimeout(() => { if (!host.closed && mode === "watch" && !vs.active) newGame(); }, 2500);
  }

  // ----- human input
  const prefixOk = (q: Seq) => used.every((m, i) => q.moves[i] && q.moves[i].from === m.from && q.moves[i].die === m.die);
  const nextMovesAny = (): TMove[] => {
    const out: TMove[] = [];
    for (const q of seqs) if (q.moves.length > used.length && prefixOk(q)) out.push(q.moves[used.length]);
    return out;
  };
  const routes = () => routesFrom(seqs, used);
  function clickPoint(p: number) {
    if (!isHuman() || busy) return;
    const r = routes();
    if (selected >= 0) {
      const steps = r.get(selected)?.get(p);
      if (steps) {
        landed(steps[steps.length - 1]);
        for (const m of steps) { apply(s, m.from, m.die); used.push(m); }
        checkerSound(steps);
        selected = -1;
        draw();
        const maxLen = Math.max(...seqs.map((q) => q.moves.length));
        if (used.length >= maxLen) { busy = true; setTimeout(() => { busy = false; if (!host.closed) endTurn(); }, 450); }
        return;
      }
    }
    selected = r.has(p) && p !== selected ? p : -1;
    draw();
  }
  /** Asks the AI what it would play with this roll (before any checker has moved) and outlines its first step. */
  function hint() {
    if (!isHuman() || busy || vs.active || used.length || !seqs.length || !seqs[0].moves.length) return;
    const here = clone(s), ep = epoch, k = JSON.stringify([here, dice]);
    hintFor = k;
    job?.cancel();
    host.status(`<span class="spin"></span>${L("Yapay zekâ bakıyor…", "The AI is looking…")}`);
    job = think("tavla.choose", { state: here, dice, plies }, (r: TavlaResult) => showCandidates(r));
    job.promise.then((r) => {
      if (host.closed || ep !== epoch || hintFor !== k || used.length) return;
      showCandidates(r);
      if (!r.moves.length) return;
      selected = r.moves[0].from;
      sug = r.moves[0];
      draw();
      host.status(`${L("Yapay zekâ önerisi", "AI suggests")}: <b>${notation(r.moves)}</b>`);
    }).catch(() => {});
  }
  function undoPartial() {
    if (!isHuman() || !used.length || busy) return;
    s = clone(turnStart);
    used = [];
    selected = -1;
    draw();
  }

  // ----- drawing
  function checkers(n: number, color: "w" | "b", top: boolean, fresh = false) {
    const box = h("div", { class: "stack" + (top ? " top" : "") });
    const shown = Math.min(n, 5);
    for (let i = 0; i < shown; i++) box.append(h("i", { class: "ck " + color + (fresh && i === shown - 1 ? " landed" : "") }, i === shown - 1 && n > 5 ? String(n) : ""));
    return box;
  }
  /** The player at this screen: Black online sees the board from its own side (own home bottom right). */
  const viewer = (): 0 | 1 => (vs.active ? mine : 0);
  function draw() {
    const r = isHuman() ? routes() : new Map<number, Map<number, TMove[]>>();
    const dest = r.get(selected) ?? new Map<number, TMove[]>();
    const v = viewer(), W = s.pts[0], B = s.pts[1];
    const own = (t: number) => (t === 0 ? "w" : "b") as "w" | "b";
    // n: point number from the viewer's side; p: White's numbering; mv: the mover's numbering.
    const pointEl = (n: number, top: boolean) => {
      const p = v === 0 ? n : 25 - n, mv = s.turn === 0 ? p : 25 - p;
      const w = W[p], b = B[25 - p];
      const cls = ["pt", top ? "top" : "bot", n % 2 ? "odd" : "even"];
      if (r.has(mv)) cls.push("can");
      if (mv === selected) cls.push("sel");
      const steps = dest.get(mv);
      if (steps && sug && !used.length && sug.from === selected && sug.to === mv) cls.push("sug");
      if (steps) cls.push("dest", ...(steps.length > 1 ? ["multi"] : []), ...(steps[steps.length - 1].hit ? ["hit"] : []));
      const el = h("div", { class: cls.join(" "), onclick: () => clickPoint(mv) }, h("span", { class: "num" }, String(n)));
      if (steps && steps.length > 1) el.append(h("span", { class: "steps" }, steps.map((m) => m.die).join("+")));
      if (w) el.append(checkers(w, "w", top, land?.p === p && land.side === 0));
      if (b) el.append(checkers(b, "b", top, land?.p === p && land.side === 1));
      return el;
    };
    const opp = (1 - v) as 0 | 1;
    const bar = h("div", { class: "bar-col" + (r.has(25) ? " can" : "") + (selected === 25 ? " sel" : ""), onclick: () => clickPoint(25) },
      s.pts[opp][25] ? checkers(s.pts[opp][25], own(opp), true) : "", h("span", { class: "bar-l" }, "BAR"), s.pts[v][25] ? checkers(s.pts[v][25], own(v), false) : "");
    const offSteps = dest.get(0);
    if (!(sug && !used.length && sug.from === selected)) sug = null;
    const off = h("div", { class: "off" + (offSteps ? " dest" : ""), onclick: () => clickPoint(0) },
      h("div", { class: "tray " + own(opp) + " far" }, ...Array.from({ length: s.off[opp] }, () => h("i", {}))),
      h("small", {}, L("TOPLA", "OFF")),
      h("div", { class: "tray " + own(v) + " near" }, ...Array.from({ length: s.off[v] }, () => h("i", {}))));
    const q = (a: number, b: number, top: boolean) => {
      const out = h("div", { class: "quad" });
      for (let n = a; a < b ? n <= b : n >= b; n += a < b ? 1 : -1) out.append(pointEl(n, top));
      return out;
    };
    boardEl.replaceChildren(
      h("div", { class: "half top" }, q(13, 18, true), h("div", { class: "bar-sp" }), q(19, 24, true)),
      h("div", { class: "half bot" }, q(12, 7, false), h("div", { class: "bar-sp" }), q(6, 1, false)),
      bar, off);
    land = null;
    drawDice(false);
    undoBtn.toggleAttribute("disabled", !(isHuman() && used.length));
    hintBtn.toggleAttribute("disabled", !(isHuman() && !busy && !used.length && seqs.length > 0 && seqs[0].moves.length > 0));
    showWin();
  }
  function drawDice(rolling: boolean) {
    const usedDice = used.map((m) => m.die);
    const list = dice[0] === dice[1] ? [dice[0], dice[0], dice[0], dice[0]] : dice;
    const left = [...usedDice];
    diceEl.replaceChildren(h("span", { class: "turn-l" }, rolling ? `${sideName(s.turn)} ${L("zar atıyor", "rolls")}` : `${sideName(s.turn)} ${L("oynuyor", "to move")}`),
      ...list.map((d) => {
        const i = left.indexOf(d);
        const spent = !rolling && i >= 0;
        if (spent) left.splice(i, 1);
        const el = h("div", { class: "die" + (rolling ? " roll" : "") + (spent ? " used" : "") + (s.turn ? " b" : " w") });
        for (let k = 0; k < 9; k++) el.append(h("i", { class: PIPS[d]?.includes(k) ? "on" : "" }));
        return el;
      }));
  }
  function showWin() {
    const e = evaluate(s, 0);
    winEl.innerHTML = evalBar(winProb(e) * 2 - 1, L("Beyaz", "White"), L("Siyah", "Black"));
    statEl.innerHTML = stats([[L("Beyaz pip", "White pips"), pips(s, 0)], [L("Siyah pip", "Black pips"), pips(s, 1)], [L("Toplanan", "Borne off"), `${s.off[0]} – ${s.off[1]}`], [L("Skor", "Score"), `${score[0]} – ${score[1]}`]]);
  }
  function showCandidates(r: TavlaResult) {
    const best = r.candidates[0]?.win ?? 0;
    candEl.innerHTML = stats([[L("Bakılan konum", "Positions"), fmt(r.evaluated)], [L("Derinlik", "Depth"), r.plies === 2 ? L("2 zar", "2 rolls") : L("1 zar", "1 roll")]]) +
      `<div style="height:10px"></div>` + bars(r.candidates.map((c, i) => ({ label: c.notation, value: Math.max(0.02, c.win / Math.max(best, 0.01)), text: Math.round(c.win * 100) + "%", hot: i === 0 })), "wide");
  }

  host.onExit(() => job?.cancel());
  newGame();
}
