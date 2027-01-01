import { think, type Job } from "../../core/ai";
import { h, segmented } from "../../core/dom";
import { L, fmt } from "../../core/i18n";
import type { Host } from "../../core/shell";
import { sfx } from "../../core/sfx";
import { damaS } from "./sound";
import { versus } from "../../core/versus";
import { bump } from "../../core/store";
import { bars, evalBar, log, stats } from "../../core/viz";
import { keyGrid } from "../chess/boardkeys";
import type { DamaResult } from "./ai";
import { QUIET_DRAW, clone, moves, notation, play, result, sqName, start, type DMove, type DState } from "./engine";
import { marks, none, step, type Pick } from "./pick";
import "./dama.css";
import { ICON, endCard, fit, howTo, side } from "../chess/kit";

type Mode = "play" | "black" | "duo" | "watch";
const CROWN = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 8l4.5 4L12 5l4.5 7L21 8l-2 10H5z" fill="currentColor"/><rect x="5" y="19" width="14" height="2" rx="1" fill="currentColor"/></svg>`;
const LEVELS = { easy: { ms: 250, maxDepth: 3 }, mid: { ms: 1000, maxDepth: 7 }, hard: { ms: 2500, maxDepth: 14 } };

export function mount(host: Host): void {
  let s = start();
  let mode: Mode = "play";
  let level: keyof typeof LEVELS = "mid";
  // The piece picked so far, plus landing squares chosen to tell capture paths apart (see pick.ts).
  let pick: Pick = none();
  let last: DMove | null = null;
  let job: Job<DamaResult> | null = null;
  let animating = false;
  let gen = 0; // bumps on every reset so a stale animation or AI reply cannot touch the new game
  let played: string[] = [];
  const inbox: unknown[] = []; // friend's moves that arrive while a capture is still animating

  const boardEl = h("div", { class: "dboard" });
  const kb = keyGrid(boardEl, L("Dama tahtası", "Draughts board"));
  const wrap = h("div", { class: "board-wrap dama" }, boardEl);
  const tallyTop = h("div", { class: "d-tally top" }), tallyBot = h("div", { class: "d-tally bot" });
  const col = h("div", { class: "board-col dama-col" }, tallyTop, wrap, tallyBot);
  host.stage.append(col);
  howTo(col, "dama", () => L("Taşlar ileri ve yana gider. Taş almak zorunlu; en çok taşı alan yolu seçmelisin. Rakibin bütün taşlarını al.", "Men move forward or sideways. Capturing is a must, and you must take the most pieces. Take all of your opponent's pieces."));
  fit(host, col);
  const sidePanel = side(host, col, { settings: true });
  const end = endCard(wrap);
  const modes = segmented<Mode>([["play", L("Beyazla oyna", "Play white")], ["black", L("Siyahla oyna", "Play black")], ["duo", L("İki kişi", "Two players")], ["watch", L("AI vs AI izle", "Watch AI vs AI")]], mode, (m) => { mode = m; reset(); });
  modes.classList.add("d-modes");
  host.controls.append(
    modes,
    segmented<keyof typeof LEVELS>([["easy", L("Kolay", "Easy")], ["mid", L("Orta", "Medium")], ["hard", L("Zor", "Hard")]], level, (v) => { level = v; }),
    h("button", { class: "btn", onclick: () => undo() }, L("Geri al", "Undo")),
    h("button", { class: "btn pri", onclick: () => reset() }, L("Yeni oyun", "New game")),
  );
  sidePanel.buttons([
    { icon: ICON.undo, label: L("Geri al", "Undo"), onclick: () => undo() },
    { icon: ICON.plus, label: L("Yeni", "New"), onclick: () => reset() },
  ]);
  const evalEl = host.section(L("Değerlendirme", "Evaluation"));
  const statEl = host.section(L("Arama", "Search"));
  const pvEl = host.section(L("Düşündüğü hamle dizisi", "Principal variation"));
  const candEl = host.section(L("Aday hamleler", "Candidate moves"));
  const logEl = h("div", { class: "logbox" });
  host.section(L("Kurallar ve kayıt", "Rules and log")).append(
    h("p", { class: "hint", style: "text-align:left;margin:0 0 8px" }, L(
      "Taşlar ileri ve yana gider, geri gitmez. Taş almak zorunludur ve en çok taş alan yol seçilmelidir; alınan taş hemen kalkar. Son sıraya ulaşan taş hamlesinin sonunda dama olur; dama istediği kadar uzağa gider ama bir alış zincirinde geri dönemez. Tek dama tek taşa karşı kalırsa ya da iki taraf 30'ar hamle boyunca taş almaz ve hiçbir taş ileri gitmezse oyun berabere biter.",
      "Men move forward or sideways, never back. Capturing is mandatory, you must take the most pieces possible, and each captured piece is removed at once. A man reaching the last row becomes a king when its move ends; kings move any distance but cannot reverse direction within a capture chain. A lone king against a single piece, or 30 moves each with no capture and no man moving forward, is a draw.")),
    logEl);
  logEl.closest(".sec")!.classList.add("keep");

  let mine = 1;
  const vs = versus(host, "dama", {
    side: (first) => (first ? L("Beyaz", "White") : L("Siyah", "Black")),
    start: (meFirst) => { mine = meFirst ? 1 : -1; reset(); },
    move: (d) => { if (animating) inbox.push(d); else remote(d); },
    sync: (meFirst, log) => { mine = meFirst ? 1 : -1; reset(log as string[]); },
    exit: () => reset(),
    over: () => result(s).over,
  });
  function remote(d: unknown) {
    const m = s.side === -mine && !result(s).over ? moves(s).find((x) => notation(x) === d) : null;
    if (m) commit(m, true);
  }
  const humanSide = () => (vs.active ? mine : mode === "play" ? 1 : mode === "black" ? -1 : 0);
  const human = () => (vs.active ? s.side === mine : mode === "duo" || s.side === humanSide());
  const vsAI = () => !vs.active && (mode === "play" || mode === "black");
  const flipped = () => (vs.active ? mine === -1 : mode === "black");
  const sideName = (side: number) => (side === 1 ? L("Beyaz", "White") : L("Siyah", "Black"));

  function reset(replay: string[] = []) {
    job?.cancel();
    gen++;
    s = start();
    pick = none();
    last = null;
    animating = false;
    inbox.length = 0;
    played = [];
    end.hide();
    logEl.replaceChildren();
    for (const n of replay) {
      const m = moves(s).find((x) => notation(x) === n);
      if (!m) break;
      log(logEl, `<b>${sideName(s.side)}</b> ${n}`);
      play(s, m);
      played.push(n);
      last = m;
    }
    evalEl.innerHTML = evalBar(0, L("Beyaz", "White"), L("Siyah", "Black"));
    paintStats(null);
    pvEl.innerHTML = candEl.innerHTML = "";
    draw();
    next();
  }

  function undo() {
    if (vs.active || mode === "watch") return;
    const n = mode === "duo" ? 1 : human() || result(s).over ? (s.side === humanSide() ? 2 : 1) : 1;
    reset(played.slice(0, Math.max(0, played.length - n)));
  }

  async function commit(m: DMove, fromFriend = false) {
    if (vs.active && !fromFriend) vs.send(notation(m));
    const g = gen;
    animating = true;
    pick = none();
    const piece = s.b[m.path[0]];
    // Animate step by step along the capture path.
    for (let i = 1; i < m.path.length; i++) {
      const tmp = clone(s);
      tmp.b[m.path[0]] = 0;
      for (const c of m.caps.slice(0, i)) tmp.b[c] = 0;
      tmp.b[m.path[i]] = piece;
      drawBoard(tmp, m.path.slice(0, i + 1), [m.path[i - 1], m.path[i]], m.caps[i - 1] ?? -1);
      const pan = (((m.path[i] & 7) - 3.5) / 3.5) * 0.35;
      m.caps.length ? damaS.hop(pan) : damaS.move(pan);
      await new Promise((r) => setTimeout(r, m.path.length > 2 ? 260 : 190));
      if (g !== gen || host.closed) return;
    }
    log(logEl, `<b>${sideName(s.side)}</b> ${notation(m)}`);
    play(s, m);
    if (Math.abs(piece) === 1 && Math.abs(s.b[m.path[m.path.length - 1]]) === 2) damaS.crown(); // a second disc stacked on top
    played.push(notation(m));
    last = m;
    animating = false;
    draw();
    next();
    if (inbox.length) remote(inbox.shift());
  }

  const count = (sg: number, king = false) => [...s.b].filter((v) => Math.sign(v) === sg && (!king || Math.abs(v) === 2)).length;
  function paintStats(r: DamaResult | null) {
    statEl.innerHTML = stats([
      [L("Derinlik", "Depth"), r ? r.depth : "—"], [L("Konum", "Nodes"), r ? fmt(r.nodes) : "—"], [L("Süre", "Time"), r ? r.ms + " ms" : "—"],
      [L("Taşlar", "Pieces"), `${count(1)} – ${count(-1)}`], [L("Damalar", "Kings"), `${count(1, true)} – ${count(-1, true)}`],
      [L("Beraberliğe", "Draw count"), `${s.quiet} / ${QUIET_DRAW}`],
    ]);
  }

  function next() {
    const r = result(s);
    paintStats(null);
    if (r.over) {
      const msg = r.winner === 1 ? L("Beyaz kazandı", "White wins") : r.winner === -1 ? L("Siyah kazandı", "Black wins") : L("Berabere", "Draw");
      const me = vs.active ? mine : vsAI() ? humanSide() : 0;
      host.status(me && r.winner ? (r.winner === me ? L("Kazandın!", "You win!") : vs.active ? L("Arkadaşın kazandı", "Your friend wins") : msg) : msg, me ? (r.winner === me ? "good" : r.winner === 0 ? "warn" : "bad") : "");
      if (vsAI()) bump("dama", r.winner === me ? "w" : r.winner === 0 ? "d" : "l");
      if (me) r.winner === me ? sfx.win() : r.winner === 0 ? sfx.draw() : sfx.lose();
      vs.refresh();
      if (mode === "watch" && !vs.active) { const g = gen; setTimeout(() => { if (!host.closed && g === gen && mode === "watch" && !vs.active) reset(); }, 3000); }
      else {
        const g = gen;
        const title = me ? (r.winner === me ? L("Kazandın!", "You win!") : r.winner === 0 ? L("Berabere", "Draw") : vs.active ? L("Arkadaşın kazandı", "Your friend wins") : L("Yapay zekâ kazandı", "The AI wins")) : msg;
        setTimeout(() => {
          if (host.closed || g !== gen) return;
          end.show({
            title, sub: `${L("Taşlar", "Pieces")} ${count(1)} – ${count(-1)} · ${played.length} ${L("hamle", "moves")}`,
            tone: r.winner === 0 ? "warn" : me ? (r.winner === me ? "good" : "bad") : "",
            icon: r.winner === 0 ? ICON.even : !me || r.winner === me ? ICON.trophy : ICON.cross,
            actions: vs.active ? [] : [{ label: L("Yeni oyun", "New game"), pri: true, onclick: () => reset() }],
          });
        }, 500);
      }
      return;
    }
    if (human()) { prompt(); return; }
    if (vs.active) { host.status(`<span class="spin"></span>${L("Arkadaşının sırası…", "Your friend's move…")}`); return; }
    host.status(`<span class="spin"></span>${L("Yapay zekâ düşünüyor…", "The AI is thinking…")}`);
    const snap = clone(s), g = gen;
    job = think<DamaResult>("dama.search", { state: snap, ...(mode === "watch" ? { ms: 600, maxDepth: 8 } : LEVELS[level]) }, show);
    job.promise.then((r) => {
      if (host.closed || g !== gen) return;
      show(r);
      const m = moves(s).find((x) => r.best && notation(x) === notation(r.best));
      if (m) setTimeout(() => { if (!host.closed && g === gen && !animating) commit(m); }, mode === "watch" ? 300 : 150);
    }).catch(() => {});
  }

  function prompt() {
    const ms = moves(s);
    const forced = ms[0]?.caps.length ?? 0;
    const who = mode === "duo" && !vs.active ? (s.side === 1 ? L("Beyazın sırası", "White to move") : L("Siyahın sırası", "Black to move")) : L("Sıra sende", "Your move");
    if (pick.goal >= 0) host.status(`${L("Oraya birden çok yol var: sıradaki iniş karesini seç", "Several paths lead there: pick the next landing square")}`, "warn");
    else host.status(forced ? `${who} · ${L("taş almak zorunlu", "capture is mandatory")} (${forced})` : who, forced ? "warn" : "");
  }

  function show(r: DamaResult) {
    const whiteScore = r.score * s.side;
    const v = Math.abs(r.score) > 99000 ? Math.sign(whiteScore) : Math.tanh(whiteScore / 400);
    evalEl.innerHTML = evalBar(v, L("Beyaz", "White"), L("Siyah", "Black")) + `<div class="big-score">${Math.abs(r.score) > 99000 ? (whiteScore > 0 ? "+" : "-") + L("Kazanç", "Win") : (whiteScore >= 0 ? "+" : "") + fmt(whiteScore / 100, 2)}</div>`;
    paintStats(r);
    pvEl.innerHTML = `<div class="pv">${r.pv.slice(0, 8).map((m, i) => `<span class="${i ? "" : "first"}">${m}</span>`).join("")}</div>`;
    const best = r.root[0]?.score ?? 0;
    candEl.innerHTML = bars(r.root.map((x, i) => ({ label: x.move, value: Math.max(0.03, 1 - Math.min(1, (best - x.score) / 250)), text: (x.score >= 0 ? "+" : "") + fmt(x.score / 100, 1), hot: i === 0 })), "wide");
  }

  function click(i: number) {
    if (!human() || animating || result(s).over) return;
    const r = step(moves(s), pick, i);
    pick = r.pick;
    if (r.move) { commit(r.move); return; }
    draw();
    prompt();
  }
  host.on("keydown", (e) => { if (e.key === "Escape" && pick.sel.length && !animating) { pick = none(); draw(); if (human()) prompt(); } });

  function drawBoard(st: DState, trail: number[] = [], slide: [number, number] | null = null, gone = -1) {
    const ms = human() && !animating && st === s ? moves(st) : [];
    const movable = new Set(ms.map((m) => m.path[0]));
    const { dests, hops, caps: capsSel } = marks(ms, pick);
    const path = trail.length ? trail : pick.sel;
    boardEl.replaceChildren();
    const flip = flipped();
    for (let k = 0; k < 64; k++) {
      const i = flip ? 63 - k : k;
      const r = i >> 3, col = i & 7, v = st.b[i];
      const cls = ["sq", (r + col) % 2 ? "dk" : "lt"];
      if (last && last.path.includes(i)) cls.push("last");
      if (path.includes(i) && i !== path[0]) cls.push("trail");
      if (i === pick.sel[0]) cls.push("sel");
      if (dests.has(i)) cls.push(pick.goal === i ? "dot goal" : "dot");
      if (hops.has(i)) cls.push("hop");
      if (capsSel.has(i)) cls.push("target");
      const who = v ? (v > 0 ? L("beyaz ", "white ") : L("siyah ", "black ")) + (Math.abs(v) === 2 ? L("dama", "king") : L("taş", "man")) : "";
      const el = h("div", { class: cls.join(" "), "aria-label": sqName(i) + (who ? ", " + who : "") + (dests.has(i) || hops.has(i) ? L(" (gidilebilir)", " (legal target)") : ""), onclick: () => click(i) });
      if (v) {
        const man = h("span", { class: "man " + (v > 0 ? "w" : "b") + (Math.abs(v) === 2 ? " king" : "") + (movable.has(i) ? " can" : ""), "aria-hidden": "true" });
        if (Math.abs(v) === 2) man.innerHTML = CROWN;
        el.append(man);
      } else if (i === gone) {
        const was = s.b[i];
        el.append(h("span", { class: "man gone " + (was > 0 ? "w" : "b") + (Math.abs(was) === 2 ? " king" : ""), "aria-hidden": "true" }));
      }
      if (col === (flip ? 7 : 0)) el.append(h("i", { class: "rk", "aria-hidden": "true" }, String(8 - r)));
      if (r === (flip ? 0 : 7)) el.append(h("i", { class: "fl", "aria-hidden": "true" }, "abcdefgh"[col]));
      boardEl.append(el);
    }
    kb.decorate();
    if (slide) {
      const xy = (i: number) => { const k = flip ? 63 - i : i; return [k & 7, k >> 3]; };
      const [fx, fy] = xy(slide[0]), [tx, ty] = xy(slide[1]);
      const [ax, ay] = xy(slide[1]);
      const man = boardEl.children[ay * 8 + ax]?.querySelector<HTMLElement>(".man");
      if (man) {
        man.style.transition = "none";
        man.style.transform = `translate(${(fx - tx) * 125}%, ${(fy - ty) * 125}%)`;
        man.getBoundingClientRect();
        man.style.transition = "";
        man.classList.add("sliding");
        requestAnimationFrame(() => { man.style.transform = ""; });
      }
    }
    const tally = (el: HTMLElement, sg: number) => {
      const n = [...st.b].filter((v) => Math.sign(v) === sg).length, k = [...st.b].filter((v) => v === 2 * sg).length;
      el.replaceChildren(h("span", { class: "d-who " + (sg > 0 ? "w" : "b") }, sideName(sg)), h("span", { class: "d-dots" }, ...Array.from({ length: 16 }, (_, j) => h("i", { class: j < n ? "on" : "" }))), h("b", {}, k ? `${n} · ${k}♛︎` : String(n)));
      el.classList.toggle("turn", !result(st).over && st.side === sg);
    };
    tally(flip ? tallyTop : tallyBot, 1);
    tally(flip ? tallyBot : tallyTop, -1);
  }
  const draw = () => drawBoard(s);

  host.onExit(() => { job?.cancel(); gen++; });
  reset();
}
