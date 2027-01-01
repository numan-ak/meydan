import { think, type Job } from "../../core/ai";
import { h, segmented } from "../../core/dom";
import { L, fmt } from "../../core/i18n";
import type { Host } from "../../core/shell";
import { sfx } from "../../core/sfx";
import { mangalaS } from "./sound";
import { panOf } from "../../core/foley-table";
import { bump, load, save } from "../../core/store";
import { versus } from "../../core/versus";
import { bars, evalBar, log, stats } from "../../core/viz";
import { ICON, endCard, fit, howTo, side } from "../chess/kit";
import { DB_STONES, type MangalaResult } from "./ai";
import { BASE, STORE, canPlay, clone, pitName, play, replay, sow, start, winner, type Ev, type MState, type Side } from "./engine";
import "./mangala.css";

type Mode = "first" | "second" | "duo" | "watch";
type Level = "easy" | "mid" | "hard";
const LEVELS: Record<Level, { ms: number; maxDepth: number; useDB: boolean; noise: number }> = {
  easy: { ms: 200, maxDepth: 2, useDB: false, noise: 4 },
  mid: { ms: 500, maxDepth: 7, useDB: true, noise: 0 },
  hard: { ms: 1600, maxDepth: 64, useDB: true, noise: 0 },
};
const PAL = 6;
const GOLD = 2.399963;

/** Where stone k sits in a pit (percent of the cup), stable as the count grows. */
function pitSlot(k: number): [number, number] {
  const layer = Math.floor(k / 10), j = k % 10;
  const r = 0.124 * Math.sqrt(j + 0.3) * (layer ? 0.82 : 1);
  const a = j * GOLD + layer * 0.9;
  return [50 + r * Math.cos(a) * 100 + layer * 2, 50 + r * Math.sin(a) * 100 - layer * 3];
}
/** Stone k in a store: a pile stretched along the store's long side. */
function storeSlot(k: number, vert: boolean): [number, number] {
  const r = 0.066 * Math.sqrt(k + 0.4), a = k * GOLD;
  const lx = r * Math.cos(a) * (vert ? 1.55 : 0.82), ly = r * Math.sin(a) * (vert ? 0.82 : 1.55);
  return [50 + lx * 100, 50 + ly * 100];
}
const tone = (i: number, k: number) => (k * 5 + i * 3) % PAL;
/** Each stone has its own little shape and tilt, stable for its slot. */
const shape = (i: number, k: number) => (k * 7 + i * 5) % 4;
const tilt = (i: number, k: number) => ((k * 37 + i * 53) % 90) - 45;
const UNDO_IC = ICON.undo;

/** Records against the AI, per level. */
interface Rec { w: number; l: number; d: number; best: number; streak: number; top: number }
const REC0: Rec = { w: 0, l: 0, d: 0, best: 0, streak: 0, top: 0 };
const recs = (): Record<Level, Rec> => ({ easy: { ...REC0 }, mid: { ...REC0 }, hard: { ...REC0 }, ...load<Partial<Record<Level, Rec>>>("mangala.recs", {}) });

export function mount(host: Host): void {
  let s: MState = start(0);
  let mode: Mode = "first";
  let level: Level = load<Level>("mangala.level", "mid");
  if (!LEVELS[level]) level = "mid";
  let job: Job<MangalaResult> | null = null;
  let busy = false;
  let viewSide: Side = 0;
  let mine: Side = 0; // online: my side
  let shown = s.b.slice();
  let vert = false;
  let animating = false, skipping = false;
  const queue: { before: number[]; ev: Ev[]; side: Side; pit: number }[] = [];
  let thinkVals: { side: Side; at: number; r: MangalaResult } | null = null;
  let dbInfo: { n: number; size: number; ms: number } | null = null;
  let dbHitShown = false;
  let gameId = 0;
  let hintPit = -1, hints = 0, undos = 0;
  let hintJob: Job<MangalaResult> | null = null;

  // ---- DOM ----
  const boardEl = h("div", { class: "mg-board" });
  const fx = h("div", { class: "mg-fx", "aria-hidden": "true" });
  const toast = h("div", { class: "mg-toast", "aria-hidden": "true" });
  const skipChip = h("button", { class: "mg-skip", hidden: true, onclick: (e: Event) => { e.stopPropagation(); skip(); } }, L("Dokun: hızlı geç", "Tap to skip"));
  const wrap = h("div", { class: "board-wrap mg-wrap" }, boardEl, fx, toast, skipChip);
  const col = h("div", { class: "board-col mg-col" }, wrap);
  host.stage.append(col);
  howTo(col, "mangala", () => L("Kendi sıranda bir çukura dokun: taşlar saat yönünün tersine birer birer dağılır. Son taş hazinene düşerse bir daha oynarsın; rakibin çukurunu çift yaparsan o taşlar senin. Hazinesinde en çok taş olan kazanır.",
    "Tap one of your pits: its stones are sown counterclockwise, one per pit. Last stone in your store = play again; make an opponent's pit even and those stones are yours. Most stones in the store wins."));
  fit(host, col);
  const sidePanel = side(host, col);
  const end = endCard(wrap);
  wrap.addEventListener("click", () => { if (animating) skip(); });

  const cells: HTMLElement[] = [], cups: HTMLElement[] = [], nums: HTMLElement[] = [], vals: HTMLElement[] = [], names: HTMLElement[] = [];
  for (let i = 0; i < 14; i++) {
    const store = i === 6 || i === 13;
    const cup = h("div", { class: "mg-cup" });
    const num = h("b", { class: "mg-n" });
    const val = h("i", { class: "mg-val" });
    const cell = h("div", { class: "mg-cell " + (store ? "mg-store" : "mg-pit"), "data-i": i }, cup, num, val);
    if (store) { const nm = h("span", { class: "mg-name" }); cell.append(nm); names[i] = nm; }
    else {
      cell.setAttribute("role", "button");
      cell.addEventListener("click", (e) => { if (animating) return; e.stopPropagation(); tap(i); });
      cell.addEventListener("mouseenter", () => preview(i));
      cell.addEventListener("mouseleave", () => preview(-1));
      // a finger resting on a pit shows where its last stone will land
      cell.addEventListener("pointerdown", (e) => { if (e.pointerType !== "mouse") preview(i); });
      cell.addEventListener("pointercancel", () => preview(-1));
    }
    cells.push(cell); cups.push(cup); nums.push(num); vals.push(val);
    boardEl.append(cell);
  }

  // ---- controls ----
  const hintBtn = h("button", { class: "btn mg-hb", onclick: () => hint() }, h("span", { class: "mg-bi", html: ICON.bulb }), L("İpucu", "Hint")) as HTMLButtonElement;
  const undoBtn = h("button", { class: "btn mg-hb", onclick: () => undo() }, h("span", { class: "mg-bi", html: UNDO_IC }), L("Geri al", "Undo")) as HTMLButtonElement;
  // right under the board, where the thumb is (the side panel takes over on phones held sideways)
  const barEl = h("div", { class: "mg-bar" }, hintBtn, undoBtn);
  wrap.after(barEl);
  host.controls.append(
    segmented<Mode>([["first", L("Sen başla", "You start")], ["second", L("AI başlasın", "AI starts")], ["duo", L("İki kişi", "Two players")], ["watch", L("AI vs AI", "AI vs AI")]], mode, (m) => { mode = m; reset(); }),
    segmented<Level>([["easy", L("Kolay", "Easy")], ["mid", L("Orta", "Medium")], ["hard", L("Zor", "Hard")]], level, (v) => { level = v; save("mangala.level", v); paintRecs(); }),
    h("button", { class: "btn pri", onclick: () => reset() }, L("Yeni oyun", "New game")),
  );
  const quick = () => sidePanel.buttons([
    { icon: ICON.plus, label: L("Yeni", "New"), onclick: () => reset() },
    { icon: ICON.bulb, label: L("İpucu", "Hint"), onclick: () => hint(), off: !canHint() },
    { icon: UNDO_IC, label: L("Geri al", "Undo"), onclick: () => undo(), off: !canUndo() },
  ]);

  const evalEl = host.section(L("Kusursuz oyunda sonuç", "Result with perfect play"));
  const statEl = host.section(L("Alfa-beta araması", "Alpha-beta search"));
  const pitEl = host.section(L("Çukurlara göre değer", "Value of each pit"));
  const dbEl = host.section(L("Oyun sonu veritabanı", "Endgame database"));
  const recEl = host.section(L("Rekorların", "Your records"));
  const logEl = h("div", { class: "logbox" });
  host.section(L("Hamleler", "Moves"), "keep").append(logEl);
  host.section(L("Kurallar", "Rules")).innerHTML = rulesHtml();

  // ---- online ----
  const vs = versus(host, "mangala", {
    side: (first) => (first ? L("Başlayan", "First") : L("İkinci", "Second")),
    start: (meFirst) => { mine = meFirst ? 0 : 1; reset(); },
    move: (d) => { if (typeof d === "number" && s.turn !== mine && canPlay(s, d)) put(d, true); },
    sync: (meFirst, lg) => { mine = meFirst ? 0 : 1; reset(lg as number[]); },
    exit: () => reset(),
    over: () => s.over,
  });

  const vsAI = () => !vs.active && (mode === "first" || mode === "second");
  const aiSide = (): Side | -1 => (vs.active || mode === "duo" ? -1 : mode === "watch" ? s.turn : 1);
  const humanTurn = () => !s.over && !busy && queue.length === 0 && !animating && (vs.active ? s.turn === mine : mode === "duo" ? true : mode === "watch" ? false : s.turn === 0);
  const nameOf = (sd: Side): string => {
    if (vs.active) return sd === mine ? L("Sen", "You") : L("Arkadaşın", "Friend");
    if (mode === "duo") return sd === 0 ? L("1. oyuncu", "Player 1") : L("2. oyuncu", "Player 2");
    if (mode === "watch") return sd === 0 ? L("AI · Alt", "AI · South") : L("AI · Üst", "AI · North");
    return sd === 0 ? L("Sen", "You") : L("Yapay zekâ", "AI");
  };

  // ---- layout: a vertical board on narrow portrait screens, a long one elsewhere ----
  function layout() {
    if (host.closed) return;
    const W = host.stage.clientWidth || window.innerWidth;
    const top = Math.max(0, host.stage.getBoundingClientRect().top + (window.scrollY || 0));
    const land = col.classList.contains("k-land");
    const H = Math.max(260, window.innerHeight - top - (land ? 16 : 92));
    const v = W < 600 && window.innerHeight > window.innerWidth;
    let p: number;
    if (v) p = Math.min((H - 24) / 8.15, (W - 24) / 2.25, 104);
    else p = Math.min(((land ? W - 220 : W) - 30) / 8.3, (H - 30) / 2.45, 116);
    p = Math.max(36, Math.floor(p));
    const changed = v !== vert;
    vert = v;
    col.classList.toggle("mg-v", v);
    col.style.setProperty("--p", p + "px");
    if (changed || !cells[0].style.gridArea) place();
  }
  function place() {
    for (let i = 0; i < 14; i++) {
      const r = (i - 7 * viewSide + 14) % 14;
      let area: string;
      if (!vert) area = r < 6 ? `2 / ${r + 2}` : r === 6 ? "1 / 8 / 3 / 9" : r < 13 ? `1 / ${14 - r}` : "1 / 1 / 3 / 2";
      else area = r < 6 ? `${r + 2} / 1` : r === 6 ? "8 / 1 / 9 / 3" : r < 13 ? `${14 - r} / 2` : "1 / 1 / 2 / 3";
      cells[i].style.gridArea = area;
      cells[i].classList.toggle("near", r <= 6);
    }
    for (let i = 0; i < 14; i++) paintPit(i, false);
  }
  host.on("resize", () => requestAnimationFrame(layout));
  host.on("orientationchange", () => setTimeout(layout, 260));
  for (const ms of [0, 150, 500, 1300]) setTimeout(layout, ms);

  // ---- painting ----
  function stone(i: number, k: number, pop = false): HTMLElement {
    const st = i === 6 || i === 13;
    const [x, y] = st ? storeSlot(k, vert) : pitSlot(k);
    return h("i", { class: `mg-s t${tone(i, k)} f${shape(i, k)}${pop ? " in" : ""}`, style: `left:${x.toFixed(1)}%;top:${y.toFixed(1)}%;--r:${tilt(i, k)}deg` });
  }
  function paintPit(i: number, pop: boolean) {
    const n = shown[i], cup = cups[i];
    const max = i === 6 || i === 13 ? 60 : 30;
    const have = cup.childElementCount;
    const want = Math.min(n, max);
    if (pop && want === have + 1) cup.append(stone(i, have, true));
    else if (want !== have) cup.replaceChildren(...Array.from({ length: want }, (_, k) => stone(i, k)));
    nums[i].textContent = String(n);
    cells[i].classList.toggle("zero", n === 0);
  }
  function paintAll() {
    for (let i = 0; i < 14; i++) paintPit(i, false);
    paintState();
  }
  /** Turn glow, playable pits, names, AI values. */
  function paintState() {
    const ht = humanTurn();
    for (let i = 0; i < 14; i++) {
      const isStore = i === 6 || i === 13;
      const sd: Side = i < 7 ? 0 : 1;
      cells[i].classList.toggle("turn", !s.over && s.turn === sd && !animating);
      if (isStore) { names[i].textContent = nameOf(sd); continue; }
      const can = ht && canPlay(s, i);
      cells[i].classList.toggle("can", can);
      cells[i].setAttribute("aria-label", L(`${nameOf(sd)}: ${pitName(i)}. çukur, ${s.b[i]} taş`, `${nameOf(sd)}: pit ${pitName(i)}, ${s.b[i]} stones`));
      cells[i].setAttribute("aria-disabled", String(!can));
      const tv = thinkVals && thinkVals.at === s.moves.length && thinkVals.side === sd ? thinkVals.r.values.find((x) => x.pit === i) : undefined;
      vals[i].textContent = tv ? (tv.v > 0 ? "+" : tv.v < 0 ? "−" : "±") + Math.abs(tv.v) : "";
      vals[i].className = "mg-val" + (tv ? " on" : "") + (tv && thinkVals!.r.values[0].pit === i ? " best" : "") + (tv && tv.v < 0 ? " neg" : "");
    }
    const lastPit = s.moves.length ? s.moves[s.moves.length - 1] : -1;
    cells.forEach((c, i) => { c.classList.toggle("last", i === lastPit && !animating); c.classList.toggle("hint", i === hintPit && ht); });
    hintBtn.disabled = !canHint();
    undoBtn.disabled = !canUndo();
    barEl.hidden = vs.active || mode === "watch";
    quick();
  }
  let pv = -1;
  function preview(i: number) {
    if (pv >= 0) cells.forEach((c) => c.classList.remove("land", "landx"));
    pv = -1;
    if (i < 0 || !humanTurn() || !canPlay(s, i)) return;
    const b = s.b.slice(), ev: Ev[] = [];
    sow(b, s.turn, i, ev);
    const drops = ev.filter((e) => e.k === "drop") as { k: "drop"; pit: number }[];
    const lastDrop = drops[drops.length - 1].pit;
    const good = ev.some((e) => e.k === "extra" || e.k === "even" || e.k === "empty");
    cells[lastDrop].classList.add("land");
    if (good) cells[lastDrop].classList.add("landx");
    pv = i;
  }

  // ---- animation ----
  const sleep = (ms: number) => new Promise<void>((res) => { if (skipping) res(); else setTimeout(res, ms); });
  function center(i: number): [number, number] {
    const w = wrap.getBoundingClientRect(), c = cups[i].getBoundingClientRect();
    return [c.left - w.left + c.width / 2, c.top - w.top + c.height / 2];
  }
  async function fly(from: number, to: number, ms: number, n = 1, cls = "") {
    if (skipping) return;
    const [x0, y0] = center(from), [x1, y1] = center(to);
    const k = Math.min(shown[to], to === 6 || to === 13 ? 59 : 29);
    const el = h("i", { class: `mg-s mg-fly t${tone(to, k)} ${cls}` }, n > 1 ? h("b", {}, String(n)) : null);
    fx.append(el);
    const lift = Math.min(28, Math.hypot(x1 - x0, y1 - y0) * 0.25);
    const anim = el.animate([
      { transform: `translate(${x0}px, ${y0}px) translate(-50%, -50%) scale(1)` },
      { transform: `translate(${(x0 + x1) / 2}px, ${(y0 + y1) / 2 - lift}px) translate(-50%, -50%) scale(1.18)`, offset: 0.5 },
      { transform: `translate(${x1}px, ${y1}px) translate(-50%, -50%) scale(1)` },
    ], { duration: ms, easing: "cubic-bezier(.4,.1,.3,1)" });
    await new Promise<void>((res) => { anim.onfinish = () => res(); anim.oncancel = () => res(); setTimeout(res, ms + 80); });
    el.remove();
  }
  function say(text: string, kind = "") {
    toast.textContent = text;
    toast.className = "mg-toast " + kind;
    void toast.offsetWidth;
    toast.classList.add("on");
  }
  function skip() { if (animating && !skipping) { skipping = true; fx.replaceChildren(); hand = null; } }

  // The sowing hand: the stones picked up travel as one handful, dropping one into each pit they pass.
  let hand: { el: HTMLElement; n: HTMLElement; x: number; y: number } | null = null;
  function handAt(pit: number, count: number, sd: Side) {
    const [x, y] = center(pit);
    const n = h("b", {}, String(count));
    const el = h("div", { class: "mg-hand s" + sd }, h("i", { class: "mg-s t0 f1" }), h("i", { class: "mg-s t3 f2" }), h("i", { class: "mg-s t1 f0" }), n);
    el.style.transform = `translate(${x}px, ${y}px) translate(-50%, -70%)`;
    fx.append(el);
    el.animate([{ transform: `translate(${x}px, ${y}px) translate(-50%, -40%) scale(.6)`, opacity: 0 }, { transform: `translate(${x}px, ${y}px) translate(-50%, -70%) scale(1)`, opacity: 1 }], { duration: 160, easing: "cubic-bezier(.3,.7,.3,1)" });
    hand = { el, n, x, y };
  }
  async function handTo(pit: number, ms: number) {
    if (!hand || skipping) return;
    const [x1, y1] = center(pit);
    const { x: x0, y: y0, el } = hand;
    const lift = Math.min(22, Math.hypot(x1 - x0, y1 - y0) * 0.3);
    const a = el.animate([
      { transform: `translate(${x0}px, ${y0}px) translate(-50%, -70%)` },
      { transform: `translate(${(x0 + x1) / 2}px, ${(y0 + y1) / 2 - lift}px) translate(-50%, -70%) scale(1.06)`, offset: 0.5 },
      { transform: `translate(${x1}px, ${y1}px) translate(-50%, -70%)` },
    ], { duration: ms, easing: "cubic-bezier(.45,.05,.35,1)" });
    el.style.transform = `translate(${x1}px, ${y1}px) translate(-50%, -70%)`;
    hand.x = x1; hand.y = y1;
    await new Promise<void>((res) => { a.onfinish = () => res(); a.oncancel = () => res(); setTimeout(res, ms + 80); });
  }
  function handDrop(left: number) {
    if (!hand) return;
    hand.n.textContent = String(left);
    hand.el.classList.remove("tap"); void hand.el.offsetWidth; hand.el.classList.add("tap");
    if (left <= 0) { const el = hand.el; hand = null; el.animate([{ opacity: 1 }, { opacity: 0, transform: el.style.transform + " scale(.6)" }], { duration: 160 }).onfinish = () => el.remove(); }
  }
  function floatText(pit: number, text: string, cls = "") {
    if (skipping) return;
    const [x, y] = center(pit);
    const el = h("span", { class: "mg-float " + cls, style: `left:${x}px;top:${y}px` }, text);
    fx.append(el);
    setTimeout(() => el.remove(), 1200);
  }

  async function animate(item: { before: number[]; ev: Ev[]; side: Side; pit: number }, gid: number) {
    shown = item.before.slice();
    paintAll();
    const pick = item.ev[0] as { k: "pick"; pit: number; n: number };
    const step = Math.max(110, Math.min(210, 280 - pick.n * 10));
    skipChip.hidden = pick.n < 7 || skipping;
    let at = pick.pit, left = pick.n;
    const myStore = STORE(item.side);
    for (const e of item.ev) {
      if (gid !== gameId || host.closed) { hand?.el.remove(); hand = null; return; }
      if (e.k === "pick") {
        shown[e.pit] = 0; paintPit(e.pit, false); cells[e.pit].classList.add("from"); if (!skipping) mangalaS.pick(e.n, panOf(cells[e.pit]));
        if (!skipping) handAt(e.pit, e.n, item.side);
        await sleep(170);
      } else if (e.k === "drop") {
        if (e.pit === at && e.pit === pick.pit && shown[e.pit] === 0) await sleep(step * 0.45);
        else await handTo(e.pit, step);
        shown[e.pit]++;
        left--;
        paintPit(e.pit, !skipping);
        handDrop(left);
        if (!skipping) { mangalaS.drop(shown[e.pit] - 1, e.pit === STORE(0) || e.pit === STORE(1), panOf(cells[e.pit])); if (e.pit === myStore) cells[e.pit].classList.add("gain"); }
        at = e.pit;
        if (!skipping) await sleep(28);
      } else if (e.k === "extra") {
        if (!skipping) { say(L("Bir daha!", "Again!"), "good"); sfx.point(); navigator.vibrate?.(10); await sleep(420); }
      } else if (e.k === "even" || e.k === "empty") {
        const from = e.k === "even" ? [e.pit] : [e.pit, e.opp];
        from.forEach((p) => cells[p].classList.add("cap"));
        if (!skipping) { mangalaS.pick(e.n, panOf(cells[e.pit]), 0.38); mangalaS.pour(e.n, panOf(cells[myStore]), 0.84); navigator.vibrate?.(16); say((e.k === "even" ? L("Çift! ", "Even! ") : L("Boş çukur! ", "Empty pit! ")) + "+" + e.n, "cap"); }
        await sleep(380);
        await Promise.all(from.map((p) => { const n = shown[p]; shown[p] = 0; paintPit(p, false); return fly(p, myStore, 460, n, "grp"); }));
        shown[myStore] += e.n;
        paintPit(myStore, false);
        cells[myStore].classList.add("gain");
        floatText(myStore, "+" + e.n, "cap");
        from.forEach((p) => cells[p].classList.remove("cap"));
        await sleep(200);
      } else if (e.k === "lone") {
        if (!skipping) { say(L("Karşı boş: taş kalır", "Opposite empty: it stays"), ""); await sleep(380); }
      } else if (e.k === "end") {
        const st = STORE(e.taker);
        if (e.pits.length) {
          e.pits.forEach((p) => cells[p].classList.add("cap"));
          if (!skipping) { say(L(`Sıra boşaldı: ${nameOf(e.taker)} +${e.n}`, `Row empty: ${nameOf(e.taker)} +${e.n}`), "cap"); mangalaS.pick(e.n, 0, 0.45); mangalaS.pour(e.n, panOf(cells[st]), 0.97); }
          await sleep(450);
          await Promise.all(e.pits.map((p) => { const n = shown[p]; shown[p] = 0; paintPit(p, false); return fly(p, st, 520, n, "grp"); }));
          shown[st] += e.n;
          paintPit(st, false);
          floatText(st, "+" + e.n, "cap");
          e.pits.forEach((p) => cells[p].classList.remove("cap"));
        }
      }
    }
    if (hand) { hand.el.remove(); hand = null; }
    cells.forEach((c) => c.classList.remove("from", "cap"));
    setTimeout(() => cells.forEach((c) => c.classList.remove("gain")), 500);
  }

  async function pump() {
    if (animating) return;
    const id = gameId;
    animating = true;
    paintState();
    while (queue.length && id === gameId && !host.closed) {
      const it = queue.shift()!;
      await animate(it, id);
    }
    if (id !== gameId || host.closed) return;
    animating = false;
    skipping = false;
    skipChip.hidden = true;
    shown = s.b.slice();
    paintAll();
    next();
  }

  // ---- game flow ----
  function reset(replayMoves: number[] = []) {
    job?.cancel();
    job = null;
    gameId++;
    busy = false;
    animating = false;
    skipping = false;
    queue.length = 0;
    fx.replaceChildren();
    skipChip.hidden = true;
    thinkVals = null;
    dbHitShown = false;
    hintJob?.cancel(); hintJob = null; hintPit = -1;
    if (!replayMoves.length) { hints = 0; undos = 0; }
    cells.forEach((c) => c.classList.remove("win", "gain"));
    hand = null;
    const first: Side = vs.active ? 0 : mode === "second" ? 1 : 0;
    s = replayMoves.length ? replay(first, replayMoves) : start(first);
    viewSide = vs.active ? mine : 0;
    place();
    shown = s.b.slice();
    end.hide();
    logEl.replaceChildren();
    if (replayMoves.length) { const t = start(first); for (const m of replayMoves) { if (!canPlay(t, m)) break; const sd = t.turn; const r = play(t, m); writeLog(sd, m, r.ev); } }
    evalEl.innerHTML = evalBar(0, nameOf(1), nameOf(0)) + `<p class="hint mg-p">${L("Yapay zekâ düşündükçe tahmini sonucu burada gösterir.", "The AI's predicted result shows here as it thinks.")}</p>`;
    statEl.innerHTML = stats([[L("Derinlik", "Depth"), "—"], [L("Düğüm", "Nodes"), "—"], [L("Hız", "Speed"), "—"], [L("Süre", "Time"), "—"]]);
    pitEl.innerHTML = `<p class="hint mg-p">${L("Her çukur için: o hamleyle oyunun kaç taş farkla biteceği (yapay zekânın gözünden).", "For each pit: by how many stones the game ends after that move (from the AI's side).")}</p>`;
    paintDB();
    paintAll();
    next();
  }

  function tap(i: number) {
    if (!humanTurn() || !canPlay(s, i)) return;
    preview(-1);
    put(i);
  }

  function put(pit: number, remote = false) {
    if (vs.active && !remote) vs.send(pit);
    hintPit = -1;
    if (hintJob) { hintJob.cancel(); hintJob = null; }
    const before = s.b.slice();
    const sd = s.turn;
    const r = play(s, pit);
    writeLog(sd, pit, r.ev);
    queue.push({ before, ev: r.ev, side: sd, pit });
    if (s.over) vs.refresh();
    pump();
  }

  function writeLog(sd: Side, pit: number, ev: Ev[]) {
    const n = (ev[0] as { n: number }).n;
    const bits: string[] = [];
    for (const e of ev) {
      if (e.k === "extra") bits.push(L("bir daha", "again"));
      if (e.k === "even") bits.push(L(`çift +${e.n}`, `even +${e.n}`));
      if (e.k === "empty") bits.push(L(`boş çukur +${e.n}`, `empty pit +${e.n}`));
      if (e.k === "end") bits.push(L(`bitiş: ${nameOf(e.taker)} +${e.n}`, `end: ${nameOf(e.taker)} +${e.n}`));
    }
    log(logEl, `<b>${nameOf(sd)}</b> ${pitName(pit)}. ${L("çukur", "pit")} (${n})${bits.length ? " · " + bits.join(", ") : ""}`, 200);
  }

  function next() {
    if (host.closed || animating || queue.length) return;
    paintState();
    if (s.over) { finish(); return; }
    const who = nameOf(s.turn);
    if (mode === "duo" && !vs.active) { host.status(L(`${who}: sıra sende`, `${who} to move`)); return; }
    if (humanTurn()) {
      const again = s.moves.length > 0 && whoMovedLast() === s.turn;
      host.status(again ? L("Bir daha oyna: bir çukur seç", "Play again: pick a pit") : L("Sıra sende: bir çukur seç", "Your move: pick a pit"));
      return;
    }
    if (vs.active) { host.status(`<span class="spin"></span>${L("Arkadaşının sırası…", "Your friend's move…")}`); return; }
    if (aiSide() < 0) return;
    aiMove();
  }
  function whoMovedLast(): Side {
    const t = start(s.first);
    let last: Side = t.turn;
    for (const m of s.moves) { last = t.turn; play(t, m); }
    return last;
  }

  function aiMove() {
    busy = true;
    const sd = s.turn, snap = clone(s), id = gameId;
    const lv = mode === "watch" ? { ms: 700, maxDepth: 64, useDB: true, noise: 0 } : LEVELS[level];
    host.status(`<span class="spin"></span>${L("Yapay zekâ düşünüyor…", "The AI is thinking…")}`);
    const t0 = performance.now();
    job = think<MangalaResult>("mangala.search", { b: snap.b, side: sd, ...lv, seed: (Math.random() * 1e9) | 0 }, (d: any) => {
      if (id !== gameId) return;
      if (d.phase === "db") { paintDB(d.done / Math.max(1, d.total)); host.status(`<span class="spin"></span>${L("Oyun sonu veritabanı kuruluyor…", "Building the endgame database…")} ${Math.round((100 * d.done) / Math.max(1, d.total))}%`); }
      else { showThink(sd, snap, d as MangalaResult); host.status(`<span class="spin"></span>${L("Yapay zekâ düşünüyor…", "The AI is thinking…")}`); }
    });
    job.promise.then((r) => {
      if (host.closed || id !== gameId) return;
      job = null;
      showThink(sd, snap, r);
      const wait = Math.max(mode === "watch" ? 350 : 200, 520 - (performance.now() - t0));
      const go = () => {
        if (host.closed || id !== gameId) return;
        // AI vs AI waits while the app is in the background
        if (document.hidden && mode === "watch") { setTimeout(go, 500); return; }
        busy = false; put(r.best);
      };
      setTimeout(go, wait);
    }).catch(() => {});
  }

  function showThink(sd: Side, snap: MState, r: MangalaResult) {
    thinkVals = { side: sd, at: snap.moves.length, r };
    if (r.dbSize) { dbInfo = { n: r.dbN, size: r.dbSize, ms: r.dbMs }; }
    const best = r.values[0].v;
    const ai = nameOf(sd), other = nameOf((1 - sd) as Side);
    // eval bar from side 0's point of view on the left? keep the AI on the left
    const leftIs0 = mode === "watch" && !vs.active;
    const flip = leftIs0 && sd === 1 ? -1 : 1;
    evalEl.innerHTML = (leftIs0 ? evalBar(flip * Math.tanh(best / 8), nameOf(0), nameOf(1)) : evalBar(Math.tanh(best / 8), ai, other)) +
      (r.exact
        ? `<div class="mg-verdict ${best > 0 ? "good" : best < 0 ? "bad" : "even"}">${best === 0 ? L("Kusursuz oyunla berabere biter", "A draw with perfect play") : L(`Kusursuz oyunla ${best > 0 ? ai : other} ${Math.abs(best)} taş farkla kazanır`, `${best > 0 ? ai : other} wins by ${Math.abs(best)} with perfect play`)}</div>`
        : `<p class="hint mg-p">${L(`${r.depth} hamle derinliğe göre tahmin: ${ai} için ${best > 0 ? "+" : ""}${best}`, `Estimate at depth ${r.depth}: ${best > 0 ? "+" : ""}${best} for ${ai}`)}</p>`);
    statEl.innerHTML = stats([
      [L("Derinlik", "Depth"), r.exact ? r.depth + " ✓" : r.depth],
      [L("Düğüm", "Nodes"), fmt(r.nodes)],
      [L("Hız", "Speed"), fmt(Math.round(r.nodes / Math.max(0.001, r.ms / 1000) / 1000)) + "k/s"],
      [L("Süre", "Time"), r.ms + " ms"],
      [L("Veritabanı isabeti", "DB hits"), fmt(r.dbHits)],
      [L("Durum", "Status"), r.exact ? L("çözüldü", "solved") : L("tahmin", "estimate")],
    ]);
    const top = Math.max(1, ...r.values.map((x) => Math.abs(x.v)));
    pitEl.innerHTML = bars(r.values.slice().sort((a, b) => a.pit - b.pit).map((x) => ({
      label: L(`${pitName(x.pit)}. çukur`, `Pit ${pitName(x.pit)}`),
      value: 0.5 + x.v / (2 * top),
      text: (x.v > 0 ? "+" : "") + x.v,
      hot: x.pit === r.values[0].pit,
    }))) + `<p class="hint mg-p">${L("+3: bu hamleyle yapay zekâ oyunu 3 taş önde bitirir.", "+3: after this move the AI ends the game 3 stones ahead.")}</p>`;
    if (r.inDB || r.dbHits) { dbHitShown = dbHitShown || r.inDB; }
    paintDB(undefined, r);
    paintState();
  }

  function paintDB(building?: number, r?: MangalaResult) {
    const lv = mode === "watch" ? true : LEVELS[level].useDB;
    const rows: [string, string][] = [
      [L("Sınır", "Limit"), L(`≤ ${DB_STONES} taş`, `≤ ${DB_STONES} stones`)],
      [L("Konum", "Positions"), dbInfo ? fmt(dbInfo.size) : "—"],
      [L("Kurulum", "Built in"), dbInfo ? dbInfo.ms + " ms" : building !== undefined ? Math.round(building * 100) + "%" : "—"],
      [L("Bu aramada", "This search"), r ? (r.inDB ? L("kökte isabet", "root hit") : fmt(r.dbHits) + L(" isabet", " hits")) : "—"],
    ];
    const inPits = s.b.reduce((a, x, i) => (i === 6 || i === 13 ? a : a + x), 0);
    const note = !lv ? L("Kolay seviye veritabanını kullanmaz.", "Easy does not use the database.")
      : r?.inDB ? L("Tahtadaki taşlar veritabanında: yapay zekâ artık kusursuz oynuyor.", "The stones left are in the database: the AI now plays perfectly.")
      : L(`Çukurlarda ${inPits} taş var; ${DB_STONES} ve altına inince her konumun kesin sonucu tablodan okunur.`, `${inPits} stones in the pits; at ${DB_STONES} or fewer the exact result of every position is read from the table.`);
    dbEl.innerHTML = stats(rows) + `<p class="hint mg-p">${note}</p><p class="hint mg-p">${L("Geriye doğru analizle kurulur: önce az taşlı konumlar çözülür, sonra onlara varan konumlar. Taşlar hazineden geri çıkmadığı için her konum yalnızca bir kez hesaplanır.", "Built by retrograde analysis: positions with fewer stones are solved first, then the ones that lead to them. Stones never leave a store, so each position is solved once.")}</p>`;
  }

  // ---- hint and undo (against the AI and two players on one device) ----
  function canHint() { return !vs.active && mode !== "watch" && humanTurn() && !hintJob; }
  function hint() {
    if (!canHint()) return;
    const snap = clone(s), id = gameId, sd = s.turn;
    sfx.click();
    host.status(`<span class="spin"></span>${L("En iyi hamle aranıyor…", "Looking for the best move…")}`);
    hintJob = think<MangalaResult>("mangala.search", { b: snap.b, side: sd, ms: 450, maxDepth: 64, useDB: true, noise: 0, seed: 1 });
    hintBtn.disabled = true;
    hintJob.promise.then((r) => {
      hintJob = null;
      if (host.closed || id !== gameId || s.moves.length !== snap.moves.length) return;
      hints++;
      hintPit = r.best;
      const v = r.values[0].v;
      const verdict = !r.exact ? "" : v > 0 ? L(` · kusursuz oyunla ${v} farkla kazanırsın`, ` · wins by ${v} with perfect play`) : v < 0 ? L(` · en iyi ihtimalle ${-v} farkla kaybedersin`, ` · at best you lose by ${-v}`) : L(" · kusursuz oyunla berabere", " · a draw with perfect play");
      host.status(L(`Öneri: ${pitName(r.best)}. çukur`, `Try pit ${pitName(r.best)}`) + verdict, "good");
      paintState();
      sfx.point();
    }).catch(() => { hintJob = null; if (!host.closed) paintState(); });
  }
  function canUndo() {
    if (vs.active || mode === "watch" || animating || queue.length) return false;
    if (mode === "duo") return s.moves.length > 0;
    return moverSides().some((sd) => sd === 0) && (humanTurn() || s.over || busy);
  }
  /** Which side made each move so far. */
  function moverSides(): Side[] {
    const t = start(s.first), out: Side[] = [];
    for (const m of s.moves) { out.push(t.turn); play(t, m); }
    return out;
  }
  function undo() {
    if (!canUndo()) return;
    const sides = moverSides();
    let k = sides.length - 1;
    if (mode !== "duo") { while (k >= 0 && sides[k] !== 0) k--; }
    if (k < 0) return;
    // back to just before that move (for the AI: before the player's last move, the AI's replies go too)
    const keep = s.moves.slice(0, k);
    undos++;
    sfx.shift();
    const h0 = hints, u0 = undos;
    reset(keep);
    hints = h0; undos = u0;
    host.status(L("Hamle geri alındı", "Move taken back"));
  }

  // ---- records ----
  function paintRecs() {
    const r = recs();
    const row = (lv: Level, name: string) => {
      const x = r[lv];
      const n = x.w + x.l + x.d;
      return `<div class="mg-rr${lv === level ? " on" : ""}"><b>${name}</b><span>${x.w}–${x.l}${x.d ? "–" + x.d : ""}</span><span>${n ? Math.round((100 * x.w) / n) + "%" : "—"}</span><span>${x.top ? "+" + x.top : "—"}</span><span>${x.best || "—"}</span></div>`;
    };
    recEl.innerHTML = `<div class="mg-rt"><div class="mg-rr hd"><b></b><span>${L("G–M–B", "W–L–D")}</span><span>%</span><span>${L("En iyi", "Best")}</span><span>${L("Seri", "Streak")}</span></div>${row("easy", L("Kolay", "Easy"))}${row("mid", L("Orta", "Medium"))}${row("hard", L("Zor", "Hard"))}</div>
      <p class="hint mg-p">${L("Yapay zekâya karşı oyunlar. En iyi: en büyük kazanma farkı; seri: arka arkaya en çok galibiyet. İpucu ya da geri alma kullanılan oyunlar rekora sayılmaz.", "Games against the AI. Best: the biggest winning margin; streak: most wins in a row. Games with a hint or an undo don't count for records.")}</p>`;
  }
  function record(w: Side | -1, margin: number): string {
    const all = recs(), r = all[level];
    const clean = hints === 0 && undos === 0;
    if (w === 0) r.w++; else if (w === 1) r.l++; else r.d++;
    let note = "";
    if (w === 0 && clean) {
      r.streak = (r.streak > 0 ? r.streak : 0) + 1;
      if (r.streak > r.best) { r.best = r.streak; if (r.streak > 1) note = L(`Yeni seri rekoru: ${r.streak}`, `New streak record: ${r.streak}`); }
      if (margin > r.top) { note = L(`Yeni rekor fark: +${margin}`, `New record margin: +${margin}`); r.top = margin; }
    } else if (w !== 0) r.streak = 0;
    save("mangala.recs", all);
    paintRecs();
    if (!note && w === 0 && r.streak > 1) note = L(`${r.streak} galibiyetlik seri`, `${r.streak} wins in a row`);
    if (w === 0 && !clean) note = L("İpucu/geri alma kullanıldı: rekora sayılmadı", "Hint/undo used: not counted for records");
    return note;
  }

  function finish() {
    const w = winner(s);
    const a = s.b[6], c = s.b[13];
    const me: Side | -1 = vs.active ? mine : vsAI() ? 0 : -1;
    let title: string, tn: "good" | "bad" | "warn" | "" = "";
    if (w === -1) { title = L("Berabere", "Draw"); tn = me >= 0 ? "warn" : ""; }
    else if (me >= 0) { title = w === me ? L("Kazandın!", "You win!") : vs.active ? L("Arkadaşın kazandı", "Your friend wins") : L("Yapay zekâ kazandı", "The AI wins"); tn = w === me ? "good" : "bad"; }
    else title = L(`${nameOf(w as Side)} kazandı`, `${nameOf(w as Side)} wins`);
    host.status(title, tn);
    let note = "";
    if (vsAI()) { bump("mangala", w === -1 ? "d" : w === 0 ? "w" : "l"); note = record(w as Side | -1, a - c); }
    if (me >= 0) w === -1 ? sfx.draw() : w === me ? sfx.win() : sfx.lose();
    if (w === 0 || w === 1) cells[STORE(w)].classList.add("win");
    if (me >= 0 && w === me) navigator.vibrate?.([20, 50, 30]);
    vs.refresh();
    const mineSc = me === 1 ? c : a, theirs = me === 1 ? a : c;
    const sub = me >= 0 ? L(`Hazine: ${mineSc} – ${theirs}`, `Stores: ${mineSc} – ${theirs}`) : `${nameOf(0)} ${a} – ${c} ${nameOf(1)}`;
    if (mode === "watch" && !vs.active) { setTimeout(() => { if (!host.closed && mode === "watch" && !vs.active && s.over) reset(); }, 3200); }
    const id = gameId;
    setTimeout(() => {
      if (host.closed || id !== gameId) return;
      end.show({ title, sub: sub + " · " + L(`${s.moves.length} hamle`, `${s.moves.length} moves`) + (note ? "\n" + note : ""), tone: tn, icon: w === -1 ? ICON.even : me < 0 || w === me ? ICON.trophy : ICON.cross,
        actions: vs.active ? [] : [{ label: L("Yeni oyun", "New game"), pri: true, onclick: () => reset() }, ...(vsAI() && w !== 0 && canUndo() ? [{ label: L("Son hamleni geri al", "Take back your move"), onclick: () => undo() }] : [])] });
    }, 1300);
  }

  // keyboard: 1-6 plays that pit of the side to move (from its owner's left); space skips the sowing
  host.on("keydown", (e) => {
    const t = e.target as HTMLElement | null;
    if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable) || e.ctrlKey || e.metaKey || e.altKey) return;
    if (animating && (e.key === " " || e.key === "Escape")) { e.preventDefault(); skip(); return; }
    if (/^[1-6]$/.test(e.key) && humanTurn()) { const i = BASE(s.turn) + Number(e.key) - 1; if (canPlay(s, i)) put(i); }
  });

  // Build the database early, while the player reads the board.
  const warm = () => think<{ n: number; size: number; ms: number }>("mangala.db", {}).promise.then((d) => { if (!host.closed) { dbInfo = d; paintDB(); } }).catch(() => {});
  setTimeout(warm, 400);
  host.onExit(() => { job?.cancel(); hintJob?.cancel(); });
  layout();
  paintRecs();
  reset();
}

function rulesHtml(): string {
  const li = (tr: string, en: string) => `<li>${L(tr, en)}</li>`;
  return `<p class="hint mg-p">${L("Türkiye'deki okul ve federasyon turnuvalarının (MEB / akıl ve zekâ oyunları) kuralları:", "The rules used in Turkish school and federation tournaments (MEB / mind games):")}</p><ol class="mg-rules">${[
    li("Her oyuncunun 6 çukuru ve bir hazinesi var; her çukurda 4 taş, toplam 48 taş.", "Each player has 6 pits and a store; 4 stones per pit, 48 in all."),
    li("Sıra sendeyken bir çukurundaki tüm taşları al; ilkini aldığın çukura bırak, kalanları saat yönünün tersine birer birer dağıt. Çukurda tek taş varsa yandaki çukura geçer.", "Take all stones of one of your pits; drop the first back into that pit and sow the rest counterclockwise, one per pit. A single stone moves to the next pit."),
    li("Kendi hazinene taş bırakılır, rakibin hazinesi atlanır.", "You sow into your own store and skip the opponent's."),
    li("Son taş hazinene düşerse bir daha oynarsın.", "Last stone in your store: you play again."),
    li("Son taş rakibin bir çukurundaki taş sayısını çift yaparsa (2, 4, 6…) o çukurdaki taşların hepsi senin.", "If the last stone makes an opponent pit even (2, 4, 6…), you take all of it."),
    li("Son taş kendi tarafındaki boş bir çukura düşerse, o taşı ve karşısındaki çukurun taşlarını alırsın. Karşısı boşsa taş orada kalır, sıra geçer.", "If the last stone lands in an empty pit on your side, you take it and the stones of the pit opposite. If that pit is empty, the stone stays and the turn passes."),
    li("Bir oyuncunun tarafındaki çukurlar boşalınca oyun biter; taşlarını ilk bitiren, rakibin tarafında kalan taşların hepsini alır.", "The game ends when one side's pits are empty: the player who ran out takes every stone left on the other side."),
    li("Hazinesinde en çok taş olan kazanır; 24–24 berabere.", "Most stones in the store wins; 24–24 is a draw."),
  ].join("")}</ol>`;
}
