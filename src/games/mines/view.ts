import { h, segmented } from "../../core/dom";
import { L, fmt, lang } from "../../core/i18n";
import type { Host } from "../../core/shell";
import { sfx } from "../../core/sfx";
import { minesS } from "./sound";
import { isTouch } from "../../core/touch";
import { best, load, record, save } from "../../core/store";
import { log, stats } from "../../core/viz";
import { chord, create, reveal, seeded, solve, type MState, type Solve, type Why } from "./engine";
import { raceRoom } from "../../core/race";
import { ICON, endCard, fit, howTo, side } from "../chess/kit";
import "./mines.css";

type Mode = "ai" | "play";
const SIZES = { s: [9, 9, 10], m: [16, 16, 40], l: [24, 16, 75] } as const;
type Size = keyof typeof SIZES;
/** Best-time key per size; 16×16 keeps the original key so old records stay. */
const bestKey = (z: Size) => (z === "m" ? "mines" : "mines." + z);
const pct = (p: number) => (lang() === "tr" ? "%" + fmt(p * 100, 1) : fmt(p * 100, 1) + "%");
const sec = (t: number) => `${fmt(t, 1)} ${L("sn", "s")}`;
const RULE: Record<Why["rule"], () => string> = {
  clear: () => L("sayı tamam", "number satisfied"),
  full: () => L("sayı dolu", "number filled"),
  subset: () => L("alt küme", "subset rule"),
  overlap: () => L("ortak kareler", "shared cells"),
  count: () => L("dizilim sayımı", "layout count"),
};

export function mount(host: Host): void {
  // New players start by playing; the AI demo is one tap away.
  let mode: Mode = load<Mode>("mines.mode2", "play");
  let size: Size = load<Size>("mines.size", isTouch() ? "s" : "m");
  if (!(size in SIZES)) size = "m";
  let heat = mode === "ai";
  let s: MState = create();
  let sol: Solve | null = null;
  let hint = -1;
  let src: number[] = []; // numbers the current explanation reads (highlighted)
  let t0 = 0, tEnd = 0;
  let aiT = 0;
  let aiSpeed = 220;
  let lastPick = -1;
  let aiRec = load("mines.ai", { games: 0, wins: 0 });
  let flagMode = false;
  let racing = false;
  /** Cells opened by the last action, with a delay that grows with the distance from the tap (the ripple). */
  let anim = new Map<number, number>();
  let boomAt = -1;

  const grid = h("div", { class: "mgrid" });
  const top = h("div", { class: "mtop" });
  const wrap = h("div", { class: "board-wrap mines" }, grid);
  const col = h("div", { class: "board-col mines-col" }, top, wrap);
  host.stage.append(col);
  howTo(col, "mines", () => isTouch()
    ? L("Mayınlara basmadan bütün güvenli kareleri aç. Sayı, çevresindeki 8 karede kaç mayın olduğunu söyler. Dokun: aç · basılı tut: bayrak.", "Open every safe cell without hitting a mine. A number tells how many of its 8 neighbours are mines. Tap: open · hold: flag.")
    : L("Mayınlara basmadan bütün güvenli kareleri aç. Sayı, çevresindeki 8 karede kaç mayın olduğunu söyler. Sol tık: aç · sağ tık: bayrak.", "Open every safe cell without hitting a mine. A number tells how many of its 8 neighbours are mines. Left-click: open · right-click: flag."));
  fit(host, col);
  side(host, col, { settings: true });
  const end = endCard(wrap);
  const modeSeg = segmented<Mode>([["play", L("Sen oyna", "You play")], ["ai", L("AI çözsün", "AI solves")]], mode, (m) => { mode = m; save("mines.mode2", m); heat = m === "ai" || heatPref; syncHeat(); reset(); });
  let heatPref = false;
  const heatSeg = segmented<string>([["on", L("Olasılıklar açık", "Odds on")], ["off", L("Kapalı", "Off")]], heat ? "on" : "off", (v) => { heat = heatPref = v === "on"; draw(); });
  const syncHeat = () => heatSeg.querySelectorAll("button").forEach((b) => b.classList.toggle("on", b.dataset.v === (heat ? "on" : "off")));
  host.controls.append(
    modeSeg,
    segmented<Size>([["s", "9×9"], ["m", "16×16"], ["l", "24×16"]], size, (v) => { size = v; save("mines.size", v); reset(); }),
    heatSeg,
    h("button", { class: "btn", onclick: () => showHint() }, L("İpucu", "Hint")),
    h("button", { class: "btn pri", onclick: () => reset() }, L("Yeni oyun", "New game")),
  );
  const statEl = host.section(L("Çözücü", "Solver"));
  const riskEl = host.section(L("Sıradaki hamle", "Next move"));
  const logEl = h("div", { class: "logbox" });
  host.section(L("Akıl yürütme", "Reasoning")).append(logEl);
  const aiStat = host.section(L("Kayıtlar", "Records"));

  const playing = () => mode === "play" || racing;
  /** On a tall screen a wide board is shown turned a quarter (24 rows of 16), so the cells stay big. The game itself is unchanged. */
  const turned = () => s.w > s.h && col.clientWidth < (window.innerHeight * 0.75);

  function layout() {
    const tr = turned();
    const dw = tr ? s.h : s.w, dh = tr ? s.w : s.h;
    grid.style.gridTemplateColumns = `repeat(${dw}, 1fr)`;
    wrap.style.aspectRatio = `${dw} / ${dh}`;
    col.style.setProperty("--mw", String(dw));
    col.style.setProperty("--mh", String(dh));
    grid.dataset.w = String(dw);
    grid.classList.toggle("dense", dw > 16);
  }

  function reset() {
    const [w, hh, m] = SIZES[size];
    s = create(w, hh, m);
    sol = racing ? null : solve(s);
    hint = -1; src = []; lastPick = -1; t0 = 0; tEnd = 0; boomAt = -1; anim = new Map();
    end.hide();
    logEl.replaceChildren();
    layout();
    host.status(mode === "ai" ? L("Yapay zekâ çözüyor", "The AI is solving")
      : isTouch() ? L("Dokun: aç · basılı tut: bayrak · sayıya dokun: çevresini aç", "Tap: open · hold: flag · tap a number: open around it")
      : L("Tıkla: aç · sağ tık: bayrak · sayıya tıkla: çevresini aç", "Click: open · right-click: flag · click a number: open around it"));
    draw();
  }

  const safeOpened = () => { let n = 0; for (let i = 0; i < s.open.length; i++) if (s.open[i] && !s.mine[i]) n++; return n; };
  function report() { if (racing) race.report({ score: safeOpened(), done: s.lost || s.won, finished: s.won }); }

  /** stereo position of a cell's column */
  const xpan = (c: number) => s.w > 1 ? (((c % s.w) / (s.w - 1)) * 2 - 1) * 0.4 : 0;
  function after(opened: number[], byAI: boolean, from: number) {
    hint = -1; src = [];
    // the ripple: cells further from the tap open a little later
    anim = new Map();
    const fx = from % s.w, fy = Math.floor(from / s.w);
    for (const c of opened) anim.set(c, Math.min(420, Math.hypot(c % s.w - fx, Math.floor(c / s.w) - fy) * 22));
    if (s.lost) {
      boomAt = opened.find((c) => s.mine[c]) ?? from;
      tEnd = performance.now();
      minesS.boom(xpan(boomAt));
      navigator.vibrate?.([40, 30, 60]);
      wrap.classList.remove("shake"); void wrap.offsetWidth; wrap.classList.add("shake");
      host.status(byAI ? L("Yapay zekâ mayına bastı · şanssız tahmin", "The AI hit a mine · an unlucky guess") : L("Mayına bastın", "You hit a mine"), "bad");
      if (byAI) record_(false);
      else if (racing) end.show({ title: L("Bom!", "Boom!"), sub: L("Bu yarış senin için bitti. Diğerleri bitirince sıralama gelir.", "This race is over for you. The ranking comes when the others finish."), tone: "bad", icon: ICON.boom });
      else setTimeout(() => { if (!host.closed && s.lost) end.show({ title: L("Bom!", "Boom!"), sub: L(`${safeOpened()} güvenli kare açmıştın.`, `You had opened ${safeOpened()} safe cells.`), tone: "bad", icon: ICON.boom, actions: [{ label: L("Tekrar dene", "Try again"), pri: true, onclick: () => reset() }] }); }, 1100);
    } else if (opened.length) {
      minesS.dig(opened.length, xpan(from));
      if (s.won) {
        tEnd = performance.now();
        const t = Math.round((tEnd - t0) / 100) / 10;
        for (let i = 0; i < s.mine.length; i++) if (s.mine[i]) s.flag[i] = 1;
        sfx.win();
        if (byAI) { host.status(`${L("Çözüldü", "Solved")} · ${sec(t)}`, "good"); record_(true); }
        else if (racing) {
          host.status(`${L("Temizledin!", "Cleared!")} ${sec(t)}`, "good");
          end.show({ title: L("Temizledin!", "Cleared!"), sub: `${sec(t)} · ${L("diğerleri bekleniyor…", "waiting for the others…")}`, tone: "good", icon: ICON.trophy });
        } else {
          const rec = best(bestKey(size), t, true);
          host.status(`${L("Temizledin!", "Cleared!")} ${sec(t)}${rec ? " · " + L("yeni rekor!", "new record!") : ""}`, "good");
          setTimeout(() => { if (!host.closed && s.won) end.show({ title: L("Temizledin!", "Cleared!"), sub: `${SIZES[size][0]}×${SIZES[size][1]} · ${sec(t)}${rec ? " · " + L("yeni rekor!", "new record!") : ""}`, tone: "good", icon: ICON.trophy, actions: [{ label: L("Yeni oyun", "New game"), pri: true, onclick: () => reset() }] }); }, 700);
        }
      }
    }
    sol = racing ? null : solve(s);
    draw();
    report();
  }

  function open(i: number, byAI = false) {
    if (s.lost || s.won) return;
    if (s.open[i]) { if (!byAI) openAround(i); return; }
    if (s.flag[i]) return;
    if (!t0) t0 = performance.now();
    const opened = reveal(s, i);
    lastPick = i;
    after(opened, byAI, i);
  }
  /** Chording on a number whose flags already match it. */
  function openAround(i: number) {
    const opened = chord(s, i);
    if (!opened.length) return;
    lastPick = i;
    after(opened, false, i);
  }
  function toggleFlag(i: number) {
    if (!playing() || s.open[i] || s.lost || s.won) return;
    s.flag[i] ^= 1;
    minesS.flag(!!s.flag[i], xpan(i));
    hint = -1; src = [];
    anim = new Map([[i, 0]]);
    draw();
  }
  function record_(win: boolean) {
    aiRec = { games: aiRec.games + 1, wins: aiRec.wins + (win ? 1 : 0) };
    save("mines.ai", aiRec);
    setTimeout(() => { if (!host.closed && mode === "ai" && !racing && (s.lost || s.won)) reset(); }, 2200);
  }

  /** Plain-language reason for a certain cell. */
  function explain(w: Why): string {
    const n = (k: number) => s.n[w.from[k]];
    const what = w.mine ? L("mayın", "a mine") : L("güvenli", "safe");
    switch (w.rule) {
      case "clear": return L(`Vurgulanan ${n(0)} sayısının bütün mayınları zaten belli, bu yüzden diğer kapalı komşuları güvenli.`, `The highlighted ${n(0)} already has all its mines, so its other closed neighbours are safe.`);
      case "full": return L(`Vurgulanan ${n(0)} sayısının eksik mayını kadar kapalı komşusu kaldı, bu yüzden hepsi mayın.`, `The highlighted ${n(0)} has exactly as many closed neighbours left as missing mines, so they are all mines.`);
      case "subset": {
        const [a, b] = w.needs ?? [0, 0, 0];
        return L(`① işaretli sayının (${n(0)}) eksik ${a} mayını, ② işaretli sayının (${n(1)}) da komşusu olan karelerde. ② sayısının eksiği ${b}; geriye kalan komşularına ${b - a} mayın düşer, yani bu kare ${what}.`,
          `The number marked ① (${n(0)}) still needs ${a} mine${a === 1 ? "" : "s"}, all among cells that ② (${n(1)}) also touches. ② still needs ${b}, so its other neighbours hold ${b - a}: this cell is ${what}.`);
      }
      case "overlap": {
        const [a, b, k] = w.needs ?? [0, 0, 0];
        return L(`① işaretli sayının (${n(0)}) eksik ${a} mayını var ama ② işaretli sayıya (${n(1)}) değmeyen sadece ${k} kapalı komşusu var; yani en az ${a - k} mayın ikisinin ortak karelerinde. ② sayısının eksiği zaten ${b}: ortak kareler onu doldurur. ${w.mine ? "Bu yüzden ① sayısının dışarıda kalan kareleri mayın." : "Bu yüzden ② sayısının diğer komşuları güvenli."}`,
          `The number marked ① (${n(0)}) still needs ${a} mine${a === 1 ? "" : "s"} but has only ${k} closed cell${k === 1 ? "" : "s"} away from ② (${n(1)}), so at least ${a - k} sit${a - k === 1 ? "s" : ""} in the cells they share. ② needs exactly ${b}, so the shared cells fill it. ${w.mine ? "That makes ①'s outside cells mines." : "That makes ②'s other cells safe."}`);
      }
      case "count": return L(`Tek bir sayıya bakarak görülmüyor, ama görünen sayılarla ve toplam mayın sayısıyla tutarlı her dizilimde bu kare ${what}.`, `No single number shows it, but in every layout consistent with the visible numbers and the mine total this cell is ${what}.`);
    }
  }

  function lowestRisk(): [number, number] {
    let pick = -1, risk = 2;
    if (!sol) return [pick, risk];
    for (let i = 0; i < sol.prob.length; i++) if (!s.open[i] && !s.flag[i] && sol.prob[i] >= 0 && sol.prob[i] < risk) { risk = sol.prob[i]; pick = i; }
    return [pick, risk];
  }

  function aiStep() {
    if (s.lost || s.won || !sol) return;
    if (!s.started) { const c = Math.floor(s.w * s.h / 2 + s.w / 2); log(logEl, `<b>${L("İlk tık", "First click")}</b> ${L("ortadan, ilk tık her zaman güvenli", "in the middle; the first click is always safe")}`); open(c, true); return; }
    // Certain mines get a flag; certain safe cells are opened.
    const newMines = sol.mines.filter((i) => !s.flag[i]);
    if (newMines.length) {
      newMines.forEach((i) => (s.flag[i] = 1));
      const rules = [...new Set(newMines.map((i) => RULE[sol!.why.get(i)?.rule ?? "count"]()))].join(", ");
      log(logEl, `<b>${L("Kesin mayın", "Certain mine")}</b> ×${newMines.length} · ${rules}`);
      minesS.flag(true, xpan(newMines[0]));
      draw();
      return;
    }
    if (sol.safe.length) {
      const i = sol.safe[0];
      log(logEl, `<b>${L("Kesin güvenli", "Certainly safe")}</b> · ${RULE[sol.why.get(i)?.rule ?? "count"]()}${sol.safe.length > 1 ? ` · ${L("kalan", "left")} ${sol.safe.length - 1}` : ""}`);
      open(i, true);
      return;
    }
    const [pick, risk] = lowestRisk();
    if (pick < 0) return;
    log(logEl, `<b>${L("Tahmin", "Guess")}</b> ${L("en düşük risk", "lowest risk")} ${pct(risk)}`);
    open(pick, true);
  }

  function showHint() {
    if (!sol || s.lost || s.won) return;
    if (!s.started) {
      hint = Math.floor(s.w * s.h / 2 + s.w / 2); src = [];
      riskEl.innerHTML = `<p class="mexp">${L("İlk tık her zaman güvenli ve bir alan açar; ortadan başla.", "The first click is always safe and opens an area; start in the middle.")}</p>`;
      draw();
      return;
    }
    // A wrong flag misleads chording, so point it out first.
    const wrongFlag = [...s.flag.keys()].find((i) => s.flag[i] && sol!.safe.includes(i));
    let html: string;
    if (wrongFlag !== undefined) {
      hint = wrongFlag; src = sol.why.get(wrongFlag)?.from ?? [];
      html = `<b class="mwhy">${L("Bu bayrak yanlış", "This flag is wrong")}</b><p class="mexp">${explain(sol.why.get(wrongFlag)!)}</p>`;
    } else if (sol.safe.length) {
      // Prefer a cell a simple rule explains.
      const i = sol.safe.find((c) => sol!.why.get(c)?.rule !== "count") ?? sol.safe[0];
      const w = sol.why.get(i)!;
      hint = i; src = w.from;
      html = `<b class="mwhy">${L("Kesin güvenli", "Certainly safe")} · ${RULE[w.rule]()}</b><p class="mexp">${explain(w)}</p>`;
    } else {
      const [pick, risk] = lowestRisk();
      hint = pick; src = [];
      const inside = !sol.frontier.has(pick);
      html = `<b class="mwhy">${L("Kesin hamle yok", "No certain move")} · ${L("risk", "risk")} ${pct(risk)}</b><p class="mexp">${L("Görünen sayılar hiçbir kareyi kesinleştirmiyor. Vurgulanan kare en düşük riskli olan", "The visible numbers settle no cell. The highlighted cell has the lowest risk")}${inside ? L(": hiçbir sayıya değmeyen kapalı karelerden biri; köşe ve kenarlar yeni bir alan açmaya daha yatkın.", ": it touches no number; corners and edges are more likely to open a new area.") : "."}</p>`;
    }
    riskEl.innerHTML = html + riskStats();
    draw();
  }

  function color(p: number) {
    const hue = 140 - p * 140;
    return `hsla(${hue}, 100%, 55%, ${0.14 + p * 0.3})`;
  }

  function riskStats(): string {
    if (!sol) return "";
    const closed = [...s.open].filter((v) => !v).length;
    const [, risk] = lowestRisk();
    return stats([[L("Kapalı kare", "Closed cells"), closed], [L("En güvenli karede risk", "Risk of the safest cell"), risk <= 1 ? pct(risk) : "—"]]);
  }

  const FLAG = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 3v18" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/><path d="M8 4h10.5l-3 4.2 3 4.3H8z" fill="currentColor"/></svg>`;
  const MINE = `<svg viewBox="0 0 24 24" aria-hidden="true"><g stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 2.5v4M12 17.5v4M2.5 12h4M17.5 12h4M5.3 5.3l2.8 2.8M15.9 15.9l2.8 2.8M5.3 18.7l2.8-2.8M15.9 8.1l2.8-2.8"/></g><circle cx="12" cy="12" r="6" fill="currentColor"/><circle cx="10" cy="10" r="1.8" fill="#fff" opacity=".7"/></svg>`;

  function draw() {
    const flags = s.flag.reduce((a, v) => a + v, 0);
    const over = s.lost || s.won;
    const left = s.mines - flags;
    // top bar: mines left · dig/flag switch (touch) or a restart button · time
    const mid = playing() && isTouch() && !over
      ? h("div", { class: "mswitch", role: "group", "aria-label": L("Dokunma modu", "Tap mode") },
        h("button", { class: flagMode ? "" : "on", "aria-pressed": String(!flagMode), onclick: () => { flagMode = false; sfx.click(); draw(); } }, h("span", { html: DIG }), L("Aç", "Dig")),
        h("button", { class: flagMode ? "on" : "", "aria-pressed": String(flagMode), onclick: () => { flagMode = true; sfx.click(); draw(); } }, h("span", { html: FLAG }), L("Bayrak", "Flag")))
      : h("button", { class: "mface" + (s.lost ? " lost" : s.won ? " won" : ""), disabled: racing, "aria-label": L("Yeni oyun", "New game"), title: L("Yeni oyun", "New game"), onclick: () => reset() }, s.lost ? "✕" : s.won ? "★" : "↻");
    top.replaceChildren(
      h("span", { class: "mcount" }, h("i", { html: MINE }), h("b", {}, String(left))),
      mid,
      h("span", { class: "mclock" }, h("b", { class: "tm" }, clockText())));
    top.classList.toggle("flagging", flagMode && playing() && !over);
    const srcSet = new Set(src);
    const tr = turned();
    const dw = tr ? s.h : s.w, total = s.w * s.h;
    const small = dw > 16 || (dw > 9 && col.clientWidth < 480);
    grid.replaceChildren();
    grid.classList.toggle("over", over);
    grid.classList.toggle("lost", s.lost);
    for (let k = 0; k < total; k++) {
      const i = tr ? (k % s.h) * s.w + Math.floor(k / s.h) : k;
      const o = s.open[i];
      const cls = ["mc", o ? "o" : "c"];
      if (o && s.mine[i]) cls.push("boom");
      if (i === hint) cls.push("hint");
      if (srcSet.has(i)) cls.push("src");
      if (i === lastPick && !over) cls.push("last");
      const d = anim.get(i);
      if (d !== undefined) cls.push(o ? "pop" : "flagpop");
      const el = h("button", { class: cls.join(" "), "data-i": String(i), ...(src.length === 2 && srcSet.has(i) ? { "data-src": src[0] === i ? "①" : "②" } : {}) });
      if (d !== undefined) el.style.setProperty("--d", d + "ms");
      if (o) {
        if (s.mine[i]) el.innerHTML = MINE;
        else if (s.n[i]) { el.textContent = String(s.n[i]); el.dataset.n = String(s.n[i]); }
      } else if (s.flag[i]) {
        el.classList.add("fl");
        el.innerHTML = FLAG;
        if (s.lost && !s.mine[i]) { el.classList.add("wrong"); el.title = L("Yanlış bayrak", "Wrong flag"); }
      } else if (s.lost && s.mine[i]) {
        el.classList.add("mm");
        el.innerHTML = MINE;
        // the other mines show one after another, spreading from the one that went off
        if (boomAt >= 0) el.style.setProperty("--d", Math.min(900, 160 + Math.hypot(i % s.w - boomAt % s.w, Math.floor(i / s.w) - Math.floor(boomAt / s.w)) * 45) + "ms");
      } else if (heat && !racing && sol && sol.prob[i] >= 0 && s.started && !over) {
        const p = sol.prob[i];
        if (p < 1e-9) { el.classList.add("safe"); el.append(h("small", {}, "✓")); }
        else if (p > 1 - 1e-9) { el.classList.add("sure"); el.append(h("small", {}, "!")); }
        else if (sol.frontier.has(i)) {
          el.style.setProperty("--heat", color(p));
          el.classList.add("risk");
          if (!small) el.append(h("small", {}, p < 0.005 ? "<1" : p > 0.995 ? ">99" : String(Math.round(p * 100))));
        } else { el.style.setProperty("--heat", color(p)); el.classList.add("risk", "deep"); }
      }
      grid.append(el);
    }
    anim = new Map();
    if (sol) {
      statEl.innerHTML = stats([[L("Bağımsız grup", "Groups"), sol.components], [L("Denenen dizilim", "Layouts tried"), fmt(sol.layouts)], [L("Kesin güvenli", "Certain safe"), sol.safe.length], [L("Kesin mayın", "Certain mines"), sol.mines.length], [L("Sayıya değmeyen kare", "Cells touching no number"), s.started && !over ? pct(sol.interior) : "—"]]) +
        `<p class="hint" style="text-align:left;margin:10px 0 0">${L("Önce bir insanın kullandığı kuralları uygular (sayı tamam, sayı dolu, alt küme). Kalan kenar için görünen sayılarla tutarlı tüm mayın dizilimlerini sayar; her karenin olasılığı bu dizilimlerin ağırlıklı oranıdır. Kenarda yazan sayılar yüzde risk; sayıya değmeyen karelerin hepsi aynı riski taşır.", "First it applies the rules a person uses (number satisfied, number filled, subset). For the rest of the border it counts every mine layout consistent with the visible numbers; each cell's probability is its weighted share of those layouts. Border cells show their risk in percent; every cell that touches no number has the same risk.")} ${sol.exact ? "" : L("(Büyük grupta yaklaşık)", "(approximate for a large group)")}</p>`;
      if (hint < 0) riskEl.innerHTML = riskStats();
    }
    const myBest = record(bestKey(size)).best;
    aiStat.innerHTML = stats([[L("AI oyunu", "AI games"), aiRec.games], [L("AI kazanma oranı", "AI win rate"), aiRec.games ? pct(aiRec.wins / aiRec.games).replace(/[.,]\d/, "") : "—"], [L("En iyi süren", "Your best time") + ` (${SIZES[size][0]}×${SIZES[size][1]})`, myBest ? sec(myBest) : "—"]]);
  }
  const DIG = `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="4" width="16" height="16" rx="3"/><path d="M9 12h6"/></svg>`;
  const clockText = () => { const t = Math.floor(((tEnd || (t0 ? performance.now() : 0)) - t0) / 1000); return t0 ? `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}` : "0:00"; };

  // Pointer input on the whole grid: tap opens (or chords), right-click flags, a long press flags on touch.
  let press = 0, pressAt = -1, longDone = false, ptype = "mouse", px = 0, py = 0;
  const cellOf = (e: Event) => { const b = (e.target as HTMLElement).closest<HTMLElement>(".mc"); return b ? Number(b.dataset.i) : -1; };
  grid.addEventListener("pointerdown", (e) => {
    ptype = e.pointerType;
    if (!playing() || e.pointerType === "mouse") return;
    pressAt = cellOf(e); longDone = false; px = e.clientX; py = e.clientY;
    clearTimeout(press);
    const el = (e.target as HTMLElement).closest<HTMLElement>(".mc");
    el?.classList.add("press");
    press = window.setTimeout(() => {
      el?.classList.remove("press");
      if (pressAt >= 0 && !s.open[pressAt]) {
        longDone = true;
        // a long press does the opposite of the current tap mode
        if (flagMode) open(pressAt); else toggleFlag(pressAt);
        navigator.vibrate?.(25);
      }
    }, 380);
  });
  const cancelPress = () => { clearTimeout(press); grid.querySelectorAll(".mc.press").forEach((x) => x.classList.remove("press")); };
  grid.addEventListener("pointermove", (e) => { if (Math.hypot(e.clientX - px, e.clientY - py) > 12) cancelPress(); });
  grid.addEventListener("pointerup", cancelPress);
  grid.addEventListener("pointercancel", cancelPress);
  grid.addEventListener("pointerleave", cancelPress);
  grid.addEventListener("click", (e) => {
    const i = cellOf(e);
    if (i < 0 || !playing()) return;
    if (longDone) { longDone = false; return; }
    if (flagMode && !s.open[i]) toggleFlag(i); else open(i);
  });
  grid.addEventListener("contextmenu", (e) => { e.preventDefault(); if (ptype !== "mouse") return; const i = cellOf(e); if (i >= 0) toggleFlag(i); });
  grid.addEventListener("auxclick", (e) => { const i = cellOf(e); if (i >= 0 && playing() && (e as MouseEvent).button === 1) openAround(i); });

  host.loop((dt) => {
    if (t0 && !s.lost && !s.won) { const el = top.querySelector(".tm"); const txt = clockText(); if (el && el.textContent !== txt) el.textContent = txt; }
    if (mode === "ai" && !racing) { aiT += dt * 1000; if (aiT > aiSpeed) { aiT = 0; aiStep(); } }
  });
  host.on("resize", () => { const was = grid.dataset.w; layout(); if (grid.dataset.w !== was) draw(); });
  host.controls.append(segmented<string>([["400", L("Yavaş", "Slow")], ["220", L("Normal", "Normal")], ["40", L("Hızlı", "Fast")]], "220", (v) => { aiSpeed = Number(v); }));

  // Race: the same board for everyone (mines from the seed, the middle already open); fastest clear wins.
  const race = raceRoom(host, "mines", {
    kind: "time",
    unit: () => L("kare", "cells"),
    settings: () => ({ size }),
    start(seed, set) {
      const z = (set as { size?: Size })?.size;
      const [w, hh, m] = SIZES[z && z in SIZES ? z : "m"];
      racing = true;
      flagMode = false;
      s = seeded(w, hh, m, seed);
      sol = null;
      hint = -1; src = []; lastPick = -1; boomAt = -1; tEnd = 0;
      t0 = performance.now();
      end.hide();
      logEl.replaceChildren();
      layout();
      anim = new Map();
      const c = Math.floor(hh / 2) * w + Math.floor(w / 2);
      for (let i = 0; i < s.open.length; i++) if (s.open[i]) anim.set(i, Math.min(420, Math.hypot(i % w - c % w, Math.floor(i / w) - Math.floor(c / w)) * 22));
      host.status(L("Yarış! Ortası açık, gerisi senin.", "Race on! The middle is open; the rest is yours."));
      draw();
      report();
    },
    exit() { racing = false; reset(); },
  });
  reset();
}
