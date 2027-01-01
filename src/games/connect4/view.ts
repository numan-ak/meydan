import { think, type Job } from "../../core/ai";
import { h, segmented } from "../../core/dom";
import { L, fmt } from "../../core/i18n";
import type { Host } from "../../core/shell";
import { sfx } from "../../core/sfx";
import { c4S } from "./sound";
import { versus } from "../../core/versus";
import { bump } from "../../core/store";
import { evalBar, stats } from "../../core/viz";
import type { MctsResult } from "../mcts";
import { COLS, ROWS, canDrop, clone, drop, line, start, winner, type C4 } from "./engine";
import "./connect4.css";
import { ICON, endCard, fit, howTo, side } from "../chess/kit";

type Mode = "first" | "second" | "duo" | "watch";
// Easy stops after a few hundred playouts and has no solver, so it misses deeper tactics; Medium is capped;
// Hard thinks for 3 s with the solver, which proves forced wins and losses it can see.
const LEVELS = { easy: { ms: 700, maxIter: 400, solver: false }, mid: { ms: 1000, maxIter: 25000, solver: true }, hard: { ms: 3000, maxIter: 0, solver: true } };

export function mount(host: Host): void {
  let s = start();
  let mode: Mode = "first";
  let level: keyof typeof LEVELS = "mid";
  let job: Job<MctsResult<number>> | null = null;
  let heat: MctsResult<number> | null = null;
  let busy = false;
  let cursor = 3; // keyboard column
  let kbUsed = false;

  const heatEl = h("div", { class: "c4-heat" });
  const boardEl = h("div", { class: "c4" });
  const lineSvg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  lineSvg.setAttribute("class", "c4-line");
  lineSvg.setAttribute("viewBox", "0 0 7 6");
  lineSvg.setAttribute("preserveAspectRatio", "none");
  const wrap = h("div", { class: "board-wrap c4wrap" }, boardEl, lineSvg);
  const col = h("div", { class: "board-col c4-col" }, heatEl, wrap);
  host.stage.append(col);
  howTo(col, "connect4", () => L("Sırayla bir sütuna pul bırakın. Yatay, dikey ya da çapraz dört pulu ilk dizen kazanır.", "Take turns dropping a disc into a column. The first to line up four, across, down or diagonally, wins."));
  fit(host, col);
  const sidePanel = side(host, col, { settings: true });
  const end = endCard(wrap);
  host.controls.append(
    segmented<Mode>([["first", L("Sen başla", "You start")], ["second", L("AI başlasın", "AI starts")], ["duo", L("İki kişi", "Two players")], ["watch", L("AI vs AI", "AI vs AI")]], mode, (m) => { mode = m; reset(); }),
    segmented<keyof typeof LEVELS>([["easy", L("Kolay", "Easy")], ["mid", L("Orta", "Medium")], ["hard", L("Zor", "Hard")]], level, (v) => { level = v; }),
    h("button", { class: "btn pri", onclick: () => reset() }, L("Yeni oyun", "New game")),
  );
  sidePanel.buttons([{ icon: ICON.plus, label: L("Yeni", "New"), onclick: () => reset() }]);
  const winEl = host.section(L("AI'nin kazanma tahmini", "AI's win estimate"));
  const statEl = host.section(L("Ağaç araması", "Tree search"));
  const colEl = host.section(L("Sütunlara göre simülasyon", "Simulations per column"));
  host.section(L("Nasıl okunur", "How to read it")).innerHTML = `<p class="hint" style="text-align:left;margin:0">${L("Tahtanın üstündeki sütunlar, yapay zekânın o sütuna kaç simülasyon ayırdığını gösterir. Parlaklık ilgiyi, yüzde ise o hamleden sonra kazandığı rastgele oyunların oranını gösterir.", "The columns above the board show how many simulations the AI spent on each move. Brightness is attention; the percentage is how often random games after that move were won.")}</p>`;

  let mine = 1;
  const vs = versus(host, "connect4", {
    side: (first) => (first ? L("Camgöbeği", "Cyan") : L("Pembe", "Pink")),
    start: (meFirst) => { mine = meFirst ? 1 : -1; reset(); },
    move: (d) => { if (typeof d === "number" && s.side === -mine && winner(s) === null && canDrop(s, d)) put(d, true); },
    sync: (meFirst, log) => { mine = meFirst ? 1 : -1; reset(log as number[]); },
    exit: () => reset(),
    over: () => winner(s) !== null,
  });
  const humanSide = (): number => (vs.active ? mine : mode === "duo" ? s.side : mode === "first" ? 1 : mode === "second" ? -1 : 0);
  const vsAI = () => !vs.active && mode !== "duo" && mode !== "watch";

  function reset(replay: number[] = []) {
    job?.cancel();
    if (!replay.length) c4S.release(s.count); // the bottom bar pulled: the discs fall out
    s = start();
    for (const c of replay) if (canDrop(s, c) && winner(s) === null) drop(s, c);
    heat = null;
    busy = false;
    end.hide();
    winEl.innerHTML = evalBar(0, L("AI", "AI"), L("Rakip", "Opponent"));
    statEl.innerHTML = stats([[L("Simülasyon", "Playouts"), "—"], [L("Hız", "Speed"), "—"], [L("Ağaç derinliği", "Tree depth"), "—"], [L("Süre", "Time"), "—"]]);
    colEl.innerHTML = "";
    draw();
    next();
  }

  function put(c: number, remote = false) {
    if (vs.active && !remote) vs.send(c);
    const i = drop(s, c);
    c4S.drop(Math.floor(i / 7), ((c - 3) / 3) * 0.4);
    draw(i);
    next();
  }

  function next() {
    const w = winner(s);
    if (w !== null) {
      const me = vsAI() || vs.active ? humanSide() : 0;
      const lost = vs.active ? L("Arkadaşın kazandı", "Your friend wins") : L("Yapay zekâ kazandı", "The AI wins");
      const msg = w === 0 ? L("Berabere", "Draw") : me ? (w === me ? L("Kazandın!", "You win!") : lost) : w === 1 ? L("Camgöbeği kazandı", "Cyan wins") : L("Pembe kazandı", "Pink wins");
      host.status(msg, me ? (w === me ? "good" : w === 0 ? "warn" : "bad") : "");
      if (vsAI()) bump("connect4", w === 0 ? "d" : w === me ? "w" : "l");
      if (me) w === 0 ? sfx.draw() : w === me ? sfx.win() : sfx.lose();
      vs.refresh();
      if (mode === "watch" && !vs.active) setTimeout(() => { if (!host.closed && mode === "watch" && !vs.active) reset(); }, 2600);
      else {
        const snap = s;
        setTimeout(() => {
          if (host.closed || s !== snap) return;
          end.show({
            title: msg, sub: w === 0 ? L("Tahta doldu", "The board is full") : L(`${s.b.filter((v) => v).length}. pulda dört oldu`, `Four in a row with disc ${s.b.filter((v) => v).length}`),
            tone: me ? (w === me ? "good" : w === 0 ? "warn" : "bad") : "",
            icon: w === 0 ? ICON.even : !me || w === me ? ICON.trophy : ICON.cross,
            actions: vs.active ? [] : [{ label: L("Yeni oyun", "New game"), pri: true, onclick: () => reset() }],
          });
        }, 1300);
      }
      return;
    }
    if (mode === "duo" && !vs.active) { host.status(s.side > 0 ? L("Camgöbeğinin sırası", "Cyan to move") : L("Pembenin sırası", "Pink to move")); return; }
    if (s.side === humanSide()) { host.status(L("Sıra sende: bir sütun seç", "Your move: pick a column")); return; }
    if (vs.active) { host.status(`<span class="spin"></span>${L("Arkadaşının sırası…", "Your friend's move…")}`); return; }
    busy = true;
    host.status(`<span class="spin"></span>${L("Yapay zekâ binlerce oyun oynuyor…", "The AI is playing thousands of games…")}`);
    const snap = clone(s);
    const lv = mode === "watch" ? { ms: 700, maxIter: 0, solver: true } : LEVELS[level];
    const t0 = performance.now();
    job = think<MctsResult<number>>("c4.mcts", { state: snap, ...lv }, (r) => { heat = r; showHeat(snap); });
    job.promise.then((r) => {
      if (host.closed) return;
      heat = r;
      showHeat(snap);
      // a short pause even when the search ends early, so the move does not land instantly
      const wait = Math.max(180, 450 - (performance.now() - t0));
      setTimeout(() => { if (!host.closed) { busy = false; put(r.best); } }, wait);
    }).catch(() => {});
  }

  function showHeat(snap: C4) {
    if (!heat) return;
    const total = heat.stats.reduce((a, x) => a + x.visits, 0) || 1;
    const best = heat.stats[0];
    winEl.innerHTML = evalBar((best?.winRate ?? 0.5) * 2 - 1, L("AI", "AI"), L("Rakip", "Opponent"));
    const verdict = heat.proven === 1 ? L("Zorla kazanç bulundu", "Forced win found") : heat.proven === -1 || best?.proven === -1 ? L("Her hamle kaybediyor", "Every move loses") : "";
    statEl.innerHTML = stats([[L("Simülasyon", "Playouts"), fmt(heat.iterations)], [L("Hız", "Speed"), fmt(Math.round(heat.iterations / Math.max(1, heat.ms / 1000))) + "/s"], [L("Ağaç derinliği", "Tree depth"), heat.depth], [L("Süre", "Time"), heat.ms + " ms"]]) +
      (verdict ? `<div class="c4-verdict ${heat.proven === 1 ? "good" : "bad"}">${verdict}</div>` : "");
    colEl.innerHTML = `<div class="colbars">${Array.from({ length: COLS }, (_, c) => {
      const st = heat!.stats.find((x) => x.move === c);
      const share = st ? st.visits / total : 0;
      const tag = st?.proven === 1 ? L("KAZANIR", "WINS") : st?.proven === -1 ? L("KAYBEDER", "LOSES") : st ? Math.round(st.winRate * 100) + "%" : "–";
      return `<div class="cb ${st && st === best ? "hot" : ""} ${st?.proven === 1 ? "pw" : st?.proven === -1 ? "pl" : ""}"><i style="height:${Math.max(3, share * 100)}%"></i><b>${tag}</b><small>${c + 1}</small></div>`;
    }).join("")}</div>`;
    heatEl.replaceChildren(...Array.from({ length: COLS }, (_, c) => {
      const st = heat!.stats.find((x) => x.move === c);
      const share = st ? st.visits / total : 0;
      const txt = !canDrop(snap, c) || !st ? "" : st.proven === 1 ? "✓" : st.proven === -1 ? "✗" : Math.round(st.winRate * 100) + "%";
      return h("div", { class: "hc" + (st === best ? " hot" : "") + (st?.proven === -1 ? " lost" : ""), style: `--a:${Math.min(1, share * 2.2)}` }, txt);
    }));
  }

  function draw(dropped = -1) {
    const w = winner(s);
    const win = w ? line(s.b, s.last) ?? [] : [];
    const human = s.side === humanSide() && w === null && !busy;
    boardEl.classList.toggle("won", win.length > 0);
    boardEl.classList.toggle("turn2", s.side < 0);
    // a line through the winning four
    lineSvg.innerHTML = "";
    if (win.length) {
      const xy = (i: number) => [(i % COLS) + 0.5, Math.floor(i / COLS) + 0.5];
      const pts = win.map(xy).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
      const [x1, y1] = pts[0], [x2, y2] = pts[pts.length - 1];
      lineSvg.innerHTML = `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" pathLength="1"/>`;
    }
    boardEl.classList.toggle("kb", human && kbUsed);
    boardEl.replaceChildren();
    for (let c = 0; c < COLS; c++) {
      const ok = human && canDrop(s, c);
      const col = h("div", { class: "c4c" + (ok ? " can" : "") + (ok && c === cursor ? " cur" : ""), "aria-label": L(`Sütun ${c + 1}`, `Column ${c + 1}`), onclick: () => { if (human && canDrop(s, c)) put(c); },
        onmouseenter: () => { if (cursor !== c) { cursor = c; boardEl.querySelectorAll(".c4c.cur").forEach((e) => e.classList.remove("cur")); if (ok) col.classList.add("cur"); } } });
      let land = -1;
      if (ok) for (let r = ROWS - 1; r >= 0; r--) if (!s.b[r * COLS + c]) { land = r; break; }
      for (let r = 0; r < ROWS; r++) {
        const i = r * COLS + c, v = s.b[i];
        const cell = h("div", { class: "c4s" });
        if (v) cell.append(h("i", { class: "disc " + (v > 0 ? "p1" : "p2") + (win.includes(i) ? " win" : "") + (i === dropped ? " drop" : "") + (i === s.last && !win.length ? " last" : ""), style: i === dropped ? `--r:${r + 1}` : "" }));
        else if (r === land) cell.append(h("i", { class: "land " + (s.side > 0 ? "p1" : "p2") }));
        col.append(cell);
      }
      if (ok) col.prepend(h("i", { class: "ghost " + (s.side > 0 ? "p1" : "p2") }), h("b", { class: "c4n" }, String(c + 1)));
      boardEl.append(col);
    }
  }

  // Keyboard: 1-7 drop in that column; arrows move the cursor, Enter or Space drops.
  host.on("keydown", (e) => {
    const t = e.target as HTMLElement | null;
    if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable) || e.ctrlKey || e.metaKey || e.altKey) return;
    const human = s.side === humanSide() && winner(s) === null && !busy;
    if (!human) return;
    let c = -1;
    if (/^[1-7]$/.test(e.key)) c = Number(e.key) - 1;
    else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      e.preventDefault();
      kbUsed = true;
      const d = e.key === "ArrowLeft" ? -1 : 1;
      for (let k = 1; k <= COLS; k++) { const n = (cursor + d * k + COLS * 2) % COLS; if (canDrop(s, n)) { cursor = n; break; } }
      draw();
      return;
    } else if (e.key === "Enter" || e.key === " ") {
      if (t && t.tagName === "BUTTON") return;
      e.preventDefault();
      c = cursor;
    }
    if (c >= 0 && canDrop(s, c)) { kbUsed = true; cursor = c; put(c); }
  });

  host.onExit(() => job?.cancel());
  reset();
}
