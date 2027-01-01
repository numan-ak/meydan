import { think, type Job } from "../../core/ai";
import { h, segmented } from "../../core/dom";
import { L, fmt } from "../../core/i18n";
import type { Host } from "../../core/shell";
import { sfx } from "../../core/sfx";
import { chessS } from "./sound";
import { versus } from "../../core/versus";
import { bump } from "../../core/store";
import { bars, evalBar, stats } from "../../core/viz";
import type { SearchResult } from "./ai";
import { keyGrid } from "./boardkeys";
import { B, BLACK, K, N, P, Q, R, START, WHITE, clone, fromFen, inCheck, legal, make, outcome, posKey, san, sqName, toFen, type Move, type Outcome, type Position } from "./engine";
import "./chess.css";
import { ICON, endCard, fit, howTo, side } from "./kit";
import { installPieces, pieceSvg } from "./pieces";

const VALUE = [0, 1, 3, 3, 5, 9, 0];
const LEVELS = { easy: { ms: 300, maxDepth: 2, noise: 60 }, mid: { ms: 1200, maxDepth: 5 }, hard: { ms: 3000, maxDepth: 20 } };
type Mode = "white" | "black" | "duo" | "watch";
/** A game ended by a player rather than by the rules (local games only). */
type Ended = { winner: number; reason: "resign" | "agreed" };

const pieceName = (t: number) => [L("", ""), L("piyon", "pawn"), L("at", "knight"), L("fil", "bishop"), L("kale", "rook"), L("vezir", "queen"), L("şah", "king")][t];

export function mount(host: Host): void {
  let pos: Position = fromFen(START);
  let mode: Mode = "white";
  let level: keyof typeof LEVELS = "mid";
  let selected = -1;
  let lastMove: Move | null = null;
  let history: { move: Move; san: string; fen: string }[] = [];
  let keys: string[] = [posKey(pos)];
  let job: Job<SearchResult> | null = null;
  let arrow: [number, number] | null = null;
  let flipped = false;
  let ended: Ended | null = null;
  let promo: Move[] | null = null; // promotion choices waiting for a pick

  const boardEl = h("div", { class: "cboard" });
  const kb = keyGrid(boardEl, L("Satranç tahtası", "Chess board"));
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 8 8");
  svg.classList.add("arrows");
  const pickEl = h("div", { class: "c-promo", hidden: true });
  const wrap = h("div", { class: "board-wrap chess" }, boardEl, svg, pickEl);
  const trayTop = h("div", { class: "c-tray top" }), trayBot = h("div", { class: "c-tray bot" });
  const movesEl = h("ol", { class: "movelist" });
  installPieces();
  const col = h("div", { class: "board-col chess-col" }, trayTop, wrap, trayBot);
  host.stage.append(col);
  howTo(col, "chess", () => L("Rakibin şahını mat et. Bir taşa dokun, sonra parlayan karelerden birine; ya da sürükle.", "Checkmate the other king. Tap a piece, then one of the lit squares, or drag it."));
  fit(host, col);
  const sidePanel = side(host, col, { settings: true });
  const end = endCard(wrap);
  let slide: Move | null = null; // the move to animate on the next draw

  const resignBtn = h("button", { class: "btn", onclick: () => resign() }, L("Terk et", "Resign"));
  const drawBtn = h("button", { class: "btn", onclick: () => agreeDraw() }, L("Berabere", "Draw"));
  const modes = segmented<Mode>([["white", L("Beyazla oyna", "Play white")], ["black", L("Siyahla oyna", "Play black")], ["duo", L("İki kişi", "Two players")], ["watch", L("AI vs AI izle", "Watch AI vs AI")]], mode, (m) => { mode = m; flipped = m === "black"; reset(); });
  modes.classList.add("c-modes");
  host.controls.append(
    modes,
    segmented<keyof typeof LEVELS>([["easy", L("Kolay", "Easy")], ["mid", L("Orta", "Medium")], ["hard", L("Zor", "Hard")]], level, (v) => { level = v; }),
    h("button", { class: "btn", onclick: () => undo() }, L("Geri al", "Undo")),
    h("button", { class: "btn", "data-keep": true, onclick: () => { flipped = !flipped; draw(); } }, L("Tahtayı çevir", "Flip")),
    resignBtn,
    drawBtn,
    h("button", { class: "btn pri", onclick: () => reset() }, L("Yeni oyun", "New game")),
  );

  sidePanel.buttons([
    { icon: ICON.undo, label: L("Geri al", "Undo"), onclick: () => undo() },
    { icon: ICON.flip, label: L("Çevir", "Flip"), onclick: () => { flipped = !flipped; draw(); } },
    { icon: ICON.plus, label: L("Yeni", "New"), onclick: () => reset() },
  ]);
  const evalEl = host.section(L("Değerlendirme", "Evaluation"));
  const statEl = host.section(L("Arama", "Search"));
  const pvEl = host.section(L("Düşündüğü hamle dizisi", "Principal variation"));
  const candEl = host.section(L("Aday hamleler", "Candidate moves"));
  const histEl = host.section(L("Hamleler", "Moves"));
  histEl.append(movesEl);
  histEl.parentElement!.classList.add("keep");
  evalEl.innerHTML = evalBar(0, L("Beyaz", "White"), L("Siyah", "Black"));
  const idleStats = () => stats([[L("Derinlik", "Depth"), "—"], [L("Konum", "Nodes"), "—"], [L("Hız", "Speed"), "—"], [L("Süre", "Time"), "—"], [L("Tablo isabeti", "Table hits"), "—"], [L("Yasal hamle", "Legal moves"), legal(pos).length]]);
  statEl.innerHTML = idleStats();

  let mine = WHITE;
  const code = (m: Move) => sqName(m.from) + sqName(m.to) + (m.promo ? String(Math.abs(m.promo)) : "");
  const byCode = (c: unknown) => legal(pos).find((m) => code(m) === c);
  const vs = versus(host, "chess", {
    side: (first) => (first ? L("Beyaz", "White") : L("Siyah", "Black")),
    start: (meFirst) => { mine = meFirst ? WHITE : BLACK; flipped = mine === BLACK; reset(); },
    move: (d) => { const m = pos.side !== mine && !state().over ? byCode(d) : null; if (m) play(m, true); },
    sync: (meFirst, log) => { mine = meFirst ? WHITE : BLACK; flipped = mine === BLACK; reset(log as string[]); },
    exit: () => { flipped = mode === "black"; reset(); },
    over: () => state().over,
  });
  const humanSide = () => (vs.active ? mine : mode === "duo" ? pos.side : mode === "white" ? WHITE : mode === "black" ? BLACK : 0);
  const vsAI = () => !vs.active && (mode === "white" || mode === "black");
  /** The game's state: a resignation or agreed draw, or what the rules say. */
  const state = (): Outcome | { over: true; winner: number; reason: Ended["reason"] } => (ended ? { over: true, ...ended } : outcome(pos, keys));

  function reset(replay: string[] = []) {
    job?.cancel();
    pos = fromFen(START);
    history = [];
    keys = [posKey(pos)];
    lastMove = null;
    ended = null;
    for (const c of replay) {
      const m = byCode(c);
      if (!m) break;
      const sn = san(pos, m);
      make(pos, m);
      keys.push(posKey(pos));
      history.push({ move: m, san: sn, fen: toFen(pos) });
      lastMove = m;
    }
    selected = -1;
    closePick();
    arrow = null;
    end.hide();
    evalEl.innerHTML = evalBar(0, L("Beyaz", "White"), L("Siyah", "Black"));
    statEl.innerHTML = idleStats();
    pvEl.innerHTML = candEl.innerHTML = "";
    draw();
    next();
  }

  function play(m: Move, remote = false) {
    if (vs.active && !remote) vs.send(code(m));
    const s = san(pos, m);
    make(pos, m);
    keys.push(posKey(pos));
    history.push({ move: m, san: s, fen: toFen(pos) });
    lastMove = m;
    selected = -1;
    closePick();
    arrow = null;
    {
      const pan = (((m.to & 7) - 3.5) / 3.5) * (flipped ? -0.35 : 0.35);
      if (m.captured) chessS.capture(pan);
      else if (m.flags & 2) chessS.castle(pan);
      else if (m.promo) chessS.promo(pan);
      else chessS.move(Math.abs(m.piece), !dragged, pan);
    }
    slide = dragged ? null : m;
    dragged = false;
    draw();
    next();
  }

  function undo() {
    if (vs.active) return;
    job?.cancel();
    const n = ended ? (pos.side === humanSide() || mode === "duo" ? 0 : 1) : mode === "watch" || mode === "duo" ? 1 : pos.side === humanSide() ? 2 : 1;
    ended = null;
    history = history.slice(0, Math.max(0, history.length - n));
    keys = keys.slice(0, Math.max(1, keys.length - n));
    pos = history.length ? fromFen(history[history.length - 1].fen) : fromFen(START);
    lastMove = history.length ? history[history.length - 1].move : null;
    selected = -1;
    closePick();
    arrow = null;
    end.hide();
    draw();
    next();
  }

  function resign() {
    if (vs.active || state().over || mode === "watch") return;
    job?.cancel();
    // Against the AI the player resigns; with two players at one screen the side to move does.
    ended = { winner: mode === "duo" ? -pos.side : -humanSide(), reason: "resign" };
    selected = -1;
    closePick();
    draw();
    next();
  }
  function agreeDraw() {
    if (vs.active || mode !== "duo" || state().over) return;
    ended = { winner: 0, reason: "agreed" };
    selected = -1;
    closePick();
    draw();
    next();
  }

  function next() {
    const o = state();
    resignBtn.hidden = o.over || mode === "watch";
    drawBtn.hidden = o.over || mode !== "duo";
    if (o.over) {
      const reasons = { mate: L("Şah mat", "Checkmate"), stalemate: L("Pat", "Stalemate"), fifty: L("50 hamle kuralı", "Fifty-move rule"), material: L("Yetersiz taş", "Insufficient material"), repetition: L("Üç kez tekrar", "Threefold repetition"), resign: L("Terk", "Resignation"), agreed: L("Anlaşmalı", "By agreement") };
      const who = o.winner === WHITE ? L("Beyaz kazandı", "White wins") : o.winner === BLACK ? L("Siyah kazandı", "Black wins") : L("Berabere", "Draw");
      const me = vs.active || vsAI() ? humanSide() : 0;
      const verdict = vs.active && o.winner ? (o.winner === me ? L("Kazandın!", "You win!") : L("Arkadaşın kazandı", "Your friend wins")) : who;
      host.status(`${reasons[o.reason]} · ${verdict}`, o.winner === 0 ? "warn" : me && o.winner === me ? "good" : me ? "bad" : "");
      if (vsAI()) bump("chess", o.winner === 0 ? "d" : o.winner === me ? "w" : "l");
      if (me) o.winner === 0 ? sfx.draw() : o.winner === me ? sfx.win() : sfx.lose();
      vs.refresh();
      const title = vs.active || vsAI() ? (o.winner === 0 ? L("Berabere", "Draw") : o.winner === me ? L("Kazandın!", "You win!") : vs.active ? L("Arkadaşın kazandı", "Your friend wins") : L("Yapay zekâ kazandı", "The AI wins")) : who;
      setTimeout(() => {
        if (host.closed || !state().over) return;
        end.show({
          title, sub: reasons[o.reason] + (history.length ? ` · ${Math.ceil(history.length / 2)} ${L("hamle", "moves")}` : ""),
          tone: o.winner === 0 ? "warn" : me ? (o.winner === me ? "good" : "bad") : "",
          icon: o.winner === 0 ? ICON.even : !me || o.winner === me ? ICON.trophy : ICON.cross,
          actions: vs.active ? [] : [{ label: L("Yeni oyun", "New game"), pri: true, onclick: () => reset() }, ...(history.length ? [{ label: L("Geri al", "Undo"), onclick: () => undo() }] : [])],
        });
      }, o.reason === "mate" ? 650 : 250);
      return;
    }
    if (pos.side === humanSide()) {
      const who = mode === "duo" && !vs.active ? (pos.side === WHITE ? L("Beyazın sırası", "White to move") : L("Siyahın sırası", "Black to move")) : L("Sıra sende", "Your move");
      host.status(inCheck(pos) ? `${L("Şah!", "Check!")} ${who}` : who, inCheck(pos) ? "warn" : "");
      return;
    }
    if (vs.active) { host.status(`<span class="spin"></span>${inCheck(pos) ? L("Şah verdin · ", "Check · ") : ""}${L("Arkadaşının sırası…", "Your friend's move…")}`); return; }
    host.status(`<span class="spin"></span>${L("Yapay zekâ düşünüyor…", "The AI is thinking…")}`);
    const fen = toFen(pos);
    const opts = mode === "watch" ? { ms: 700, maxDepth: 8 } : LEVELS[level];
    // Earlier positions let the AI see repetitions (it steers away from them when it is ahead).
    const hist = [START, ...history.map((x) => x.fen)].slice(0, -1).slice(-pos.half);
    job = think<SearchResult>("chess.search", { fen, hist: pos.half ? hist : [], ...opts }, (info: SearchResult) => showInfo(info, fen));
    job.promise.then((r) => {
      if (host.closed || toFen(pos) !== fen) return;
      showInfo(r, fen);
      const m = legal(pos).find((x) => r.best && x.from === r.best.from && x.to === r.best.to && x.promo === r.best.promo);
      if (m) setTimeout(() => { if (!host.closed && toFen(pos) === fen) play(m); }, mode === "watch" ? 350 : 120);
    }).catch(() => {});
  }

  function uciToSan(p: Position, line: string[]): string[] {
    const q = clone(p), out: string[] = [];
    for (const u of line) {
      const m = legal(q).find((x) => sqName(x.from) + sqName(x.to) === u.slice(0, 4) && (u.length < 5 ? !x.promo : x.promo && "nbrq"[[N, B, R, Q].indexOf(Math.abs(x.promo))] === u[4]));
      if (!m) break;
      out.push(san(q, m));
      make(q, m);
    }
    return out;
  }

  function scoreText(cp: number, pov: number): string {
    const white = cp * pov;
    if (Math.abs(cp) > 99000) { const n = Math.ceil((100000 - Math.abs(cp)) / 2); return (white > 0 ? "+M" : "-M") + n; }
    return (white >= 0 ? "+" : "") + fmt(white / 100, 2);
  }

  function showInfo(r: SearchResult, fen: string) {
    const p = fromFen(fen), pov = p.side;
    const whiteCp = r.score * pov;
    const v = Math.abs(r.score) > 99000 ? Math.sign(whiteCp) : Math.tanh(whiteCp / 600);
    evalEl.innerHTML = evalBar(v, L("Beyaz", "White"), L("Siyah", "Black")) + `<div class="big-score">${scoreText(r.score, pov)}</div>`;
    statEl.innerHTML = stats([[L("Derinlik", "Depth"), r.depth], [L("Konum", "Nodes"), fmt(r.nodes)], [L("Hız", "Speed"), fmt(Math.round(r.nodes / Math.max(1, r.ms))) + " kN/s"], [L("Süre", "Time"), r.ms + " ms"],
      [L("Tablo isabeti", "Table hits"), r.tt === undefined ? "—" : fmt(r.tt * 100, 1) + "%"], [L("Yasal hamle", "Legal moves"), legal(p).length]]);
    const line = uciToSan(p, r.pv);
    pvEl.innerHTML = `<div class="pv">${line.map((s, i) => `<span class="${i ? "" : "first"}">${s}</span>`).join("")}</div>`;
    const best = Math.max(...r.root.map((x) => x.score));
    candEl.innerHTML = bars(r.root.map((x, i) => ({
      label: uciToSan(p, [x.move])[0] ?? x.move,
      value: Math.max(0.03, 1 - Math.min(1, (best - x.score) / 300)),
      text: scoreText(x.score, pov),
      hot: i === 0,
    })));
    if (r.pv[0]) { arrow = [sqOfName(r.pv[0].slice(0, 2)), sqOfName(r.pv[0].slice(2, 4))]; drawArrow(); }
  }
  const sqOfName = (n: string) => (8 - Number(n[1])) * 16 + n.charCodeAt(0) - 97;

  function targets(from: number): Move[] {
    return legal(pos).filter((m) => m.from === from);
  }

  function click(s: number) {
    if (pos.side !== humanSide() || state().over) return;
    closePick();
    const v = pos.board[s];
    if (selected >= 0) {
      const m = targets(selected).filter((x) => x.to === s);
      if (m.length > 1) { openPick(m); return; }
      if (m.length) { play(m[0]); return; }
    }
    selected = v && Math.sign(v) === pos.side ? s : -1;
    draw();
  }

  // Promotion: a small column of pieces over the target square, queen nearest the board edge.
  function openPick(ms: Move[]) {
    promo = ms;
    const to = ms[0].to, side = Math.sign(ms[0].piece);
    const col = flipped ? 7 - (to & 7) : to & 7;
    const top = (to >> 4 === 0) !== flipped;
    pickEl.replaceChildren(...[Q, R, B, N].map((t) => {
      const m = ms.find((x) => Math.abs(x.promo) === t)!;
      return h("button", { class: "c-pp", "aria-label": L("Terfi: ", "Promote to ") + pieceName(t), onclick: (e: Event) => { e.stopPropagation(); play(m); } }, pieceSvg(t, side > 0));
    }), h("button", { class: "c-promo-x", "aria-label": L("Vazgeç", "Cancel"), onclick: () => { closePick(); draw(); } }, "×"));
    pickEl.style.setProperty("--col", String(col));
    pickEl.classList.toggle("up", !top);
    pickEl.hidden = false;
    (pickEl.firstElementChild as HTMLElement).focus({ preventScroll: true });
  }
  function closePick() {
    promo = null;
    pickEl.hidden = true;
  }
  host.on("keydown", (e) => { if (promo && e.key === "Escape") { closePick(); draw(); } });

  function squareLabel(s: number): string {
    const v = pos.board[s];
    return sqName(s) + (v ? ", " + (v > 0 ? L("beyaz ", "white ") : L("siyah ", "black ")) + pieceName(Math.abs(v)) : "");
  }

  function draw() {
    const tg = selected >= 0 ? targets(selected).map((m) => m.to) : [];
    const check = inCheck(pos) ? pos.kings[pos.side === WHITE ? 0 : 1] : -1;
    const mate = ended === null && check >= 0 && !legal(pos).length;
    col.classList.toggle("flipped", flipped);
    boardEl.replaceChildren();
    for (let i = 0; i < 64; i++) {
      const r = flipped ? 7 - (i >> 3) : i >> 3, f = flipped ? 7 - (i & 7) : i & 7;
      const s = r * 16 + f, v = pos.board[s];
      const cls = ["sq", (r + f) % 2 ? "dk" : "lt"];
      if (s === selected) cls.push("sel");
      if (lastMove && s === lastMove.from) cls.push("last", "from");
      if (lastMove && s === lastMove.to) cls.push("last", "to");
      if (tg.includes(s)) cls.push(v || (selected >= 0 && targets(selected).some((m) => m.to === s && m.flags & 1)) ? "cap" : "dot");
      if (s === check) cls.push(mate ? "check mate" : "check");
      const el = h("div", { class: cls.join(" "), "aria-label": squareLabel(s) + (s === selected ? L(" (seçili)", " (selected)") : tg.includes(s) ? L(" (gidilebilir)", " (legal target)") : ""), onclick: () => click(s) });
      if (v) {
        const pc = pieceSvg(Math.abs(v), v > 0, "pc");
        if (selected === s && dragging) pc.classList.add("lifted");
        el.append(pc);
      }
      if (f === (flipped ? 7 : 0)) el.append(h("i", { class: "rk", "aria-hidden": "true" }, String(8 - r)));
      if (r === (flipped ? 0 : 7)) el.append(h("i", { class: "fl", "aria-hidden": "true" }, "abcdefgh"[f]));
      boardEl.append(el);
    }
    kb.decorate();
    if (slide) animateSlide(slide);
    slide = null;
    drawArrow();
    drawTrays();
    const ps = pairs(), lastIsWhite = history.length % 2 === 1;
    movesEl.replaceChildren(...ps.map(([n, a, b], k) => {
      const now = k === ps.length - 1;
      return h("li", {}, h("small", {}, n + "."), h("span", { class: now && lastIsWhite ? "now" : "" }, a), h("span", { class: now && !lastIsWhite ? "now" : "" }, b ?? ""));
    }));
    movesEl.scrollTop = movesEl.scrollHeight;
  }

  // Material difference by piece type (as most chess sites show it): each side's row lists the
  // opponent pieces it is up, plus the lead in pawns. Promotions are counted correctly this way.
  function drawTrays() {
    const cnt = [0, 0, 0, 0, 0, 0, 0];
    for (let s = 0; s < 128; s++) {
      if (s & 0x88) { s += 7; continue; }
      const v = pos.board[s];
      if (v) cnt[Math.abs(v)] += Math.sign(v);
    }
    const mat = cnt.reduce((a, c, t) => a + c * VALUE[t], 0);
    const tray = (el: HTMLElement, side: number) => {
      const up: number[] = [];
      for (const t of [Q, R, B, N, P]) for (let k = 0; k < cnt[t] * side; k++) up.push(t);
      const lead = mat * side;
      el.replaceChildren(
        h("span", { class: "c-who" }, side === WHITE ? L("Beyaz", "White") : L("Siyah", "Black")),
        h("span", { class: "c-caps", title: L("Fazla taşlar", "Material ahead") }, ...up.map((t) => pieceSvg(t, side !== WHITE, "mini"))),
        h("b", { class: "c-lead" }, lead > 0 ? "+" + lead : ""),
      );
      el.classList.toggle("turn", !state().over && pos.side === side);
    };
    tray(trayBot, flipped ? BLACK : WHITE);
    tray(trayTop, flipped ? WHITE : BLACK);
  }

  const pairs = () => {
    const out: [number, string, string | undefined][] = [];
    for (let i = 0; i < history.length; i += 2) out.push([i / 2 + 1, history[i].san, history[i + 1]?.san]);
    return out;
  };
  function drawArrow() {
    svg.innerHTML = "";
    if (!arrow) return;
    const xy = (s: number) => { let x = (s & 7) + 0.5, y = (s >> 4) + 0.5; if (flipped) { x = 8 - x; y = 8 - y; } return [x, y]; };
    const [x1, y1] = xy(arrow[0]), [x2, y2] = xy(arrow[1]);
    const a = Math.atan2(y2 - y1, x2 - x1), len = Math.hypot(x2 - x1, y2 - y1) - 0.35;
    const ex = x1 + Math.cos(a) * len, ey = y1 + Math.sin(a) * len;
    svg.innerHTML = `<line x1="${x1}" y1="${y1}" x2="${ex}" y2="${ey}"/><polygon points="${x2},${y2} ${ex + Math.cos(a + 1.9) * 0.28},${ey + Math.sin(a + 1.9) * 0.28} ${ex + Math.cos(a - 1.9) * 0.28},${ey + Math.sin(a - 1.9) * 0.28}"/>`;
  }

  /** Slides the moved piece from its old square (and the rook, when castling). */
  function animateSlide(m: Move) {
    const at = (sq: number) => { const r = sq >> 4, f = sq & 7; return flipped ? [7 - f, 7 - r] : [f, r]; };
    const go = (from: number, to: number) => {
      const [fx, fy] = at(from), [tx, ty] = at(to);
      const idx = ty * 8 + tx;
      const pc = boardEl.children[idx]?.querySelector<SVGElement>(".pc");
      if (!pc) return;
      pc.style.transition = "none";
      pc.style.transform = `translate(${(fx - tx) * 100}%, ${(fy - ty) * 100}%)`;
      pc.getBoundingClientRect();
      pc.style.transition = "";
      pc.classList.add("sliding");
      requestAnimationFrame(() => { pc.style.transform = ""; });
      setTimeout(() => pc.classList.remove("sliding"), 260);
    };
    go(m.from, m.to);
    if (Math.abs(m.piece) === K && Math.abs((m.to & 7) - (m.from & 7)) === 2) {
      const row = m.from & 0x70, kingSide = (m.to & 7) === 6;
      go(row + (kingSide ? 7 : 0), row + (kingSide ? 5 : 3));
    }
  }

  // Dragging: press a piece of the side to move and drop it on a lit square. A short press is still a tap.
  let dragging = false, dragged = false, ghost: SVGSVGElement | null = null, downAt: [number, number] | null = null, downSq = -1, cancelClick = false;
  const sqAt = (x: number, y: number): number => {
    const r = boardEl.getBoundingClientRect();
    const fx = Math.floor(((x - r.left) / r.width) * 8), fy = Math.floor(((y - r.top) / r.height) * 8);
    if (fx < 0 || fy < 0 || fx > 7 || fy > 7) return -1;
    const rr = flipped ? 7 - fy : fy, ff = flipped ? 7 - fx : fx;
    return rr * 16 + ff;
  };
  boardEl.addEventListener("pointerdown", (e) => {
    if (e.button > 0 || pos.side !== humanSide() || state().over) return;
    const sq = sqAt(e.clientX, e.clientY);
    const v = sq >= 0 ? pos.board[sq] : 0;
    if (!v || Math.sign(v) !== pos.side) return;
    downAt = [e.clientX, e.clientY];
    downSq = sq;
  });
  host.on("pointermove", (e) => {
    if (!downAt) return;
    if (!dragging) {
      if (Math.hypot(e.clientX - downAt[0], e.clientY - downAt[1]) < 7) return;
      dragging = true;
      if (selected !== downSq) { selected = downSq; closePick(); }
      draw();
      const v = pos.board[downSq];
      ghost = pieceSvg(Math.abs(v), v > 0, "c-ghost");
      const size = boardEl.getBoundingClientRect().width / 8;
      ghost.style.width = ghost.style.height = size * 1.25 + "px";
      document.body.append(ghost);
    }
    if (ghost) {
      const w = parseFloat(ghost.style.width);
      ghost.style.transform = `translate(${e.clientX - w / 2}px, ${e.clientY - w * 0.75}px)`;
      const over = sqAt(e.clientX, e.clientY);
      boardEl.querySelectorAll(".sq.hov").forEach((x) => x.classList.remove("hov"));
      if (over >= 0) {
        const r = over >> 4, f = over & 7, idx = (flipped ? 7 - r : r) * 8 + (flipped ? 7 - f : f);
        boardEl.children[idx]?.classList.add("hov");
      }
    }
  });
  const endDrag = (e: PointerEvent) => {
    if (!downAt) return;
    const was = dragging;
    downAt = null;
    dragging = false;
    ghost?.remove();
    ghost = null;
    if (!was) return;
    cancelClick = true;
    setTimeout(() => { cancelClick = false; }, 0);
    const to = sqAt(e.clientX, e.clientY);
    if (to >= 0 && to !== selected && targets(selected).some((m) => m.to === to)) { dragged = true; click(to); }
    else draw();
  };
  host.on("pointerup", endDrag);
  host.on("pointercancel", (e) => endDrag(e));
  boardEl.addEventListener("click", (e) => { if (cancelClick) { e.stopPropagation(); cancelClick = false; } }, true);
  host.onExit(() => ghost?.remove());

  host.onExit(() => job?.cancel());
  reset();
}
