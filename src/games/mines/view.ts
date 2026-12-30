import { h, segmented } from "../../core/dom";
import { L, fmt, lang } from "../../core/i18n";
import type { Host } from "../../core/shell";
import { sfx } from "../../core/sfx";
import { isTouch } from "../../core/touch";
import { best, load, record, save } from "../../core/store";
import { log, stats } from "../../core/viz";
import { chord, create, reveal, solve, type MState, type Solve, type Why } from "./engine";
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
  let mode: Mode = load<Mode>("mines.mode", "ai");
  let size: Size = load<Size>("mines.size", "m");
  if (!(size in SIZES)) size = "m";
  let heat = true;
  let s: MState = create();
  let sol: Solve | null = null;
  let hint = -1;
  let src: number[] = []; // numbers the current explanation reads (highlighted)
  let t0 = 0, timer = 0;
  let aiT = 0;
  let aiSpeed = 220;
  let lastPick = -1;
  let aiRec = load("mines.ai", { games: 0, wins: 0 });
  let flagMode = false;

  const grid = h("div", { class: "mgrid" });
  const top = h("div", { class: "mtop" });
  host.stage.append(h("div", { class: "board-col mines-col" }, top, h("div", { class: "board-wrap mines" }, grid)));
  const flagBtn = h("button", { class: "btn flagbtn", "aria-pressed": "false", onclick: () => { flagMode = !flagMode; flagBtn.setAttribute("aria-pressed", String(flagMode)); sfx.click(); } }, "⚑ ", L("Bayrak modu", "Flag mode"));
  host.controls.append(
    segmented<Mode>([["ai", L("AI çözsün", "AI solves")], ["play", L("Sen oyna", "You play")]], mode, (m) => { mode = m; save("mines.mode", m); reset(); }),
    segmented<Size>([["s", "9×9"], ["m", "16×16"], ["l", "24×16"]], size, (v) => { size = v; save("mines.size", v); reset(); }),
    segmented<string>([["on", L("Olasılıklar açık", "Odds on")], ["off", L("Kapalı", "Off")]], "on", (v) => { heat = v === "on"; draw(); }),
    ...(isTouch() ? [flagBtn] : []),
    h("button", { class: "btn", onclick: () => showHint() }, L("İpucu", "Hint")),
    h("button", { class: "btn pri", onclick: () => reset() }, L("Yeni oyun", "New game")),
  );
  const statEl = host.section(L("Çözücü", "Solver"));
  const riskEl = host.section(L("Sıradaki hamle", "Next move"));
  const logEl = h("div", { class: "logbox" });
  host.section(L("Akıl yürütme", "Reasoning")).append(logEl);
  const aiStat = host.section(L("Kayıtlar", "Records"));

  function reset() {
    const [w, hh, m] = SIZES[size];
    s = create(w, hh, m);
    sol = solve(s);
    hint = -1; src = []; lastPick = -1; t0 = 0; timer = 0;
    logEl.replaceChildren();
    grid.style.gridTemplateColumns = `repeat(${w}, 1fr)`;
    grid.parentElement!.style.aspectRatio = `${w} / ${hh}`;
    grid.dataset.w = String(w);
    host.status(mode === "ai" ? L("Yapay zekâ çözüyor", "The AI is solving")
      : isTouch() ? L("Dokun: aç · basılı tut: bayrak · sayıya dokun: çevresini aç", "Tap: open · hold: flag · tap a number: open around it")
      : L("Tıkla: aç · sağ tık: bayrak · sayıya tıkla: çevresini aç", "Click: open · right-click: flag · click a number: open around it"));
    draw();
  }

  function after(opened: number[], byAI: boolean) {
    hint = -1; src = [];
    if (s.lost) {
      sfx.boom();
      host.status(byAI ? L("Yapay zekâ mayına bastı · şanssız tahmin", "The AI hit a mine · an unlucky guess") : L("Mayına bastın", "You hit a mine"), "bad");
      if (byAI) record_(false);
    } else if (opened.length) {
      sfx.reveal();
      if (s.won) {
        const t = Math.round((performance.now() - t0) / 100) / 10;
        sfx.win();
        if (byAI) { host.status(`${L("Çözüldü", "Solved")} · ${sec(t)}`, "good"); record_(true); }
        else { const rec = best(bestKey(size), t, true); host.status(`${L("Temizledin!", "Cleared!")} ${sec(t)}${rec ? " · " + L("yeni rekor!", "new record!") : ""}`, "good"); }
      }
    }
    sol = solve(s);
    draw();
  }

  function open(i: number, byAI = false) {
    if (s.lost || s.won) return;
    if (s.open[i]) { if (!byAI) openAround(i); return; }
    if (s.flag[i]) return;
    if (!t0) t0 = performance.now();
    const opened = reveal(s, i);
    lastPick = i;
    after(opened, byAI);
  }
  /** Chording on a number whose flags already match it. */
  function openAround(i: number) {
    const opened = chord(s, i);
    if (!opened.length) return;
    lastPick = i;
    after(opened, false);
  }
  function toggleFlag(i: number) {
    if (mode !== "play" || s.open[i] || s.lost || s.won) return;
    s.flag[i] ^= 1;
    sfx.flag();
    hint = -1; src = [];
    draw();
  }
  function record_(win: boolean) {
    aiRec = { games: aiRec.games + 1, wins: aiRec.wins + (win ? 1 : 0) };
    save("mines.ai", aiRec);
    setTimeout(() => { if (!host.closed && mode === "ai" && (s.lost || s.won)) reset(); }, 2200);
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
      sfx.flag();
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

  function draw() {
    const flags = s.flag.reduce((a, v) => a + v, 0);
    top.innerHTML = `<span>💣 <b>${s.mines - flags}</b></span><span class="face">${s.lost ? "✕" : s.won ? "★" : "●"}</span><span>⏱ <b class="tm">${timer}</b></span>`;
    const over = s.lost || s.won;
    const srcSet = new Set(src);
    grid.replaceChildren();
    for (let i = 0; i < s.w * s.h; i++) {
      const o = s.open[i];
      const cls = ["mc", o ? "o" : "c"];
      if (o && s.mine[i]) cls.push("boom");
      if (i === hint) cls.push("hint");
      if (srcSet.has(i)) cls.push("src");
      if (i === lastPick) cls.push("last");
      const el = h("button", { class: cls.join(" "), "data-i": String(i), ...(src.length === 2 && srcSet.has(i) ? { "data-src": src[0] === i ? "①" : "②" } : {}) });
      if (o) {
        if (s.mine[i]) el.textContent = "✸";
        else if (s.n[i]) { el.textContent = String(s.n[i]); el.dataset.n = String(s.n[i]); }
      } else if (s.flag[i]) {
        el.textContent = "⚑";
        if (s.lost && !s.mine[i]) { el.classList.add("wrong"); el.title = L("Yanlış bayrak", "Wrong flag"); }
      } else if (over && s.mine[i]) el.append(h("i", { class: "mm" }, "✸"));
      else if (heat && sol && sol.prob[i] >= 0 && s.started && !over) {
        const p = sol.prob[i];
        if (p < 1e-9) { el.classList.add("safe"); el.append(h("small", {}, "✓")); }
        else if (p > 1 - 1e-9) { el.classList.add("sure"); el.append(h("small", {}, "!")); }
        else if (sol.frontier.has(i)) {
          el.style.background = color(p);
          if (s.w <= 16) el.append(h("small", {}, p < 0.005 ? "<1" : p > 0.995 ? ">99" : String(Math.round(p * 100))));
        } else { el.style.background = color(p); el.classList.add("deep"); }
      }
      grid.append(el);
    }
    if (sol) {
      statEl.innerHTML = stats([[L("Bağımsız grup", "Groups"), sol.components], [L("Denenen dizilim", "Layouts tried"), fmt(sol.layouts)], [L("Kesin güvenli", "Certain safe"), sol.safe.length], [L("Kesin mayın", "Certain mines"), sol.mines.length], [L("Sayıya değmeyen kare", "Cells touching no number"), s.started && !over ? pct(sol.interior) : "—"]]) +
        `<p class="hint" style="text-align:left;margin:10px 0 0">${L("Önce bir insanın kullandığı kuralları uygular (sayı tamam, sayı dolu, alt küme). Kalan kenar için görünen sayılarla tutarlı tüm mayın dizilimlerini sayar; her karenin olasılığı bu dizilimlerin ağırlıklı oranıdır. Kenarda yazan sayılar yüzde risk; sayıya değmeyen karelerin hepsi aynı riski taşır.", "First it applies the rules a person uses (number satisfied, number filled, subset). For the rest of the border it counts every mine layout consistent with the visible numbers; each cell's probability is its weighted share of those layouts. Border cells show their risk in percent; every cell that touches no number has the same risk.")} ${sol.exact ? "" : L("(Büyük grupta yaklaşık)", "(approximate for a large group)")}</p>`;
      if (hint < 0) riskEl.innerHTML = riskStats();
    }
    const myBest = record(bestKey(size)).best;
    aiStat.innerHTML = stats([[L("AI oyunu", "AI games"), aiRec.games], [L("AI kazanma oranı", "AI win rate"), aiRec.games ? pct(aiRec.wins / aiRec.games).replace(/[.,]\d/, "") : "—"], [L("En iyi süren", "Your best time") + ` (${SIZES[size][0]}×${SIZES[size][1]})`, myBest ? sec(myBest) : "—"]]);
  }

  // Pointer input on the whole grid: click opens (or chords), right-click flags, a long press flags on touch.
  let press = 0, pressAt = -1, longDone = false, ptype = "mouse";
  const cellOf = (e: Event) => { const b = (e.target as HTMLElement).closest<HTMLElement>(".mc"); return b ? Number(b.dataset.i) : -1; };
  grid.addEventListener("pointerdown", (e) => {
    ptype = e.pointerType;
    if (mode !== "play" || e.pointerType === "mouse") return;
    pressAt = cellOf(e); longDone = false;
    clearTimeout(press);
    press = window.setTimeout(() => { if (pressAt >= 0 && !s.open[pressAt]) { longDone = true; toggleFlag(pressAt); navigator.vibrate?.(25); } }, 420);
  });
  const cancelPress = () => clearTimeout(press);
  grid.addEventListener("pointerup", cancelPress);
  grid.addEventListener("pointercancel", cancelPress);
  grid.addEventListener("pointerleave", cancelPress);
  grid.addEventListener("click", (e) => {
    const i = cellOf(e);
    if (i < 0 || mode !== "play") return;
    if (longDone) { longDone = false; return; }
    if (flagMode && !s.open[i]) toggleFlag(i); else open(i);
  });
  // On touch screens the long press above flags; the browser's own long-press menu is suppressed.
  grid.addEventListener("contextmenu", (e) => { e.preventDefault(); if (ptype !== "mouse") return; const i = cellOf(e); if (i >= 0) toggleFlag(i); });
  // Middle button also chords, as in the classic game.
  grid.addEventListener("auxclick", (e) => { const i = cellOf(e); if (i >= 0 && mode === "play" && (e as MouseEvent).button === 1) openAround(i); });

  host.loop((dt, now) => {
    if (t0 && !s.lost && !s.won) { const tt = Math.floor((now - t0) / 1000); if (tt !== timer) { timer = tt; const el = top.querySelector(".tm"); if (el) el.textContent = String(timer); } }
    if (mode === "ai") { aiT += dt * 1000; if (aiT > aiSpeed) { aiT = 0; aiStep(); } }
  });
  host.controls.append(segmented<string>([["400", L("Yavaş", "Slow")], ["220", L("Normal", "Normal")], ["40", L("Hızlı", "Fast")]], "220", (v) => { aiSpeed = Number(v); }));
  reset();
}
