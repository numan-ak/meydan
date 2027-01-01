// Kelime's statistics: the records kept per word language (daily and practice apart), the statistics sheet
// shown when a game ends (or from the chart button), and the picture card made for sharing a daily result.
import { h } from "../../core/dom";
import { L } from "../../core/i18n";
import { load, save } from "../../core/store";
import { ROWS, upper, type Mark, type WL } from "./engine";

/** p played, w won, s current streak, ms longest, last: day of the last daily win, dist: wins by guesses,
 *  h: daily history (day → guesses, 7 = not found). The daily record keeps its old key. */
export interface Stats { p: number; w: number; s: number; ms: number; last: number; dist: number[]; h?: Record<string, number> }
export type Kind = "daily" | "free";
const key = (k: Kind, wl: WL) => (k === "daily" ? `kelime.stats.${wl}` : `kelime.pstats.${wl}`);
const blank = (): Stats => ({ p: 0, w: 0, s: 0, ms: 0, last: 0, dist: [0, 0, 0, 0, 0, 0] });
export function readStats(k: Kind, wl: WL): Stats {
  const st = { ...blank(), ...load<Partial<Stats>>(key(k, wl), {}) } as Stats;
  if (!Array.isArray(st.dist) || st.dist.length !== ROWS) st.dist = [0, 0, 0, 0, 0, 0];
  return st;
}
/** The streak as it stands today: it survives until the end of the day after the last win. */
export const liveStreak = (st: Stats, day: number): number => (st.last === day || st.last === day - 1 ? st.s : 0);

/** Records a finished game; returns the updated record. */
export function recordGame(k: Kind, wl: WL, day: number, won: boolean, n: number): Stats {
  const st = readStats(k, wl);
  st.p++;
  if (won) { st.w++; st.dist[n - 1]++; }
  if (k === "daily") {
    if (won) { st.s = st.last === day - 1 || st.last === day ? (st.last === day ? st.s : st.s + 1) : 1; st.last = day; st.ms = Math.max(st.ms, st.s); }
    else st.s = 0;
    const hist = { ...(st.h ?? {}) };
    hist[day] = won ? n : 7;
    // keep about two months
    for (const d of Object.keys(hist)) if (+d < day - 62) delete hist[d];
    st.h = hist;
  }
  save(key(k, wl), st);
  return st;
}

export interface SheetGame { won: boolean; n: number; answer: string; marks: Mark[][]; hard: boolean; day: number }
export interface SheetOpts {
  wl: WL;
  kind: Kind;
  day: number;
  /** The game just finished (or today's finished daily); absent when opened from the chart button mid-game. */
  game?: SheetGame;
  onShare?: () => void;
  onPractice?: () => void;
  onNew?: () => void;
  /** The daily countdown reached midnight. */
  onNewDay?: () => void;
}

const FLAME = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 22c4.4 0 7-2.9 7-6.6 0-3.1-2-5.3-3.6-7.2-.5 1.9-1.6 3-2.8 3.4.4-3.6-1-6.9-4.1-9.6.2 3.1-1.2 5.2-2.7 7.1C4.6 10.6 5 12 5 15.4 5 19.1 7.6 22 12 22z"/></svg>`;
const CLOSE = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>`;
export const CHART = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/></svg>`;
const SHARE = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v12M7 8l5-5 5 5"/><path d="M5 13v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6"/></svg>`;

export const titleFor = (won: boolean, n: number): string =>
  won ? [L("Dahice!", "Genius!"), L("Muhteşem!", "Magnificent!"), L("Harika!", "Splendid!"), L("Güzel!", "Nice!"), L("Buldun!", "Got it!"), L("Kıl payı!", "Phew!")][n - 1] : L("Olmadı", "Not this time");

/** Time left until local midnight, as h:mm:ss. */
export function untilMidnight(): { ms: number; text: string } {
  const now = new Date(), t = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  const ms = Math.max(0, t.getTime() - now.getTime());
  const s = Math.floor(ms / 1000), hh = Math.floor(s / 3600), mm = Math.floor((s % 3600) / 60), ss = s % 60;
  return { ms, text: `${hh}:${String(mm).padStart(2, "0")}:${String(ss).padStart(2, "0")}` };
}

/** The statistics sheet, laid over the board column. One per view; show() repaints it. */
export function statsSheet(parent: HTMLElement) {
  const el = h("div", { class: "ksheet", role: "dialog", "aria-modal": "true", hidden: true });
  parent.append(el);
  let tick = 0, opts: SheetOpts | null = null, tab: Kind = "daily";
  const hide = () => { el.hidden = true; clearInterval(tick); tick = 0; el.dispatchEvent(new Event("close")); };
  el.addEventListener("click", (e) => { if (e.target === el) hide(); });

  function paint() {
    const o = opts!;
    const st = readStats(tab, o.wl);
    const g = o.game;
    const kids: (Node | null)[] = [];
    kids.push(h("button", { class: "ks-x", "aria-label": L("Kapat", "Close"), html: CLOSE, onclick: hide }));
    if (g) {
      kids.push(h("div", { class: "ks-head " + (g.won ? "good" : "bad") },
        h("b", { class: "ks-title" }, titleFor(g.won, g.n)),
        h("div", { class: "ks-word", "aria-label": L("Kelime", "The word") + " " + upper(g.answer, o.wl) },
          ...[...g.answer].map((c, i) => h("i", { style: `--d:${i * 70}ms` }, upper(c, o.wl)))),
        h("small", {}, g.won ? L(`${g.n}/${ROWS} tahminde`, `in ${g.n}/${ROWS}`) + (g.hard ? L(" · zor mod", " · hard mode") : "") : L("Altı tahmin bitti", "Out of guesses"))));
    } else kids.push(h("div", { class: "ks-head" }, h("b", { class: "ks-title" }, L("İstatistik", "Statistics"))));
    // daily / practice tabs
    const tabBtn = (k: Kind, label: string) => h("button", { class: "ks-tab" + (tab === k ? " on" : ""), role: "tab", "aria-selected": String(tab === k), onclick: () => { tab = k; paint(); } }, label);
    kids.push(h("div", { class: "ks-tabs", role: "tablist" }, tabBtn("daily", L("Günlük", "Daily")), tabBtn("free", L("Serbest", "Practice"))));
    const streak = tab === "daily" ? liveStreak(st, o.day) : 0;
    const num = (v: string | number, label: string, cls = "") => h("div", { class: "ks-num " + cls }, h("b", {}, String(v)), h("small", {}, label));
    kids.push(h("div", { class: "ks-nums" },
      num(st.p, L("Oyun", "Played")),
      num(st.p ? Math.round((100 * st.w) / st.p) : 0, L("% Kazanma", "Win %")),
      tab === "daily" ? h("div", { class: "ks-num streak" + (streak > 0 ? " hot" : "") }, h("b", {}, h("i", { html: FLAME }), String(streak)), h("small", {}, L("Seri", "Streak"))) : num(st.w, L("Bulunan", "Solved")),
      tab === "daily" ? num(st.ms, L("En uzun", "Best")) : num(st.w ? (st.dist.reduce((a, v, i) => a + v * (i + 1), 0) / st.w).toFixed(1) : "—", L("Ortalama", "Average"))));
    // distribution
    const mx = Math.max(1, ...st.dist);
    const mine = g && g.won && tab === o.kind ? g.n : -1;
    kids.push(h("div", { class: "ks-sub" }, L("Tahmin dağılımı", "Guess distribution")));
    kids.push(h("div", { class: "ks-dist" }, ...st.dist.map((v, i) => h("div", { class: "ks-bar" + (i + 1 === mine ? " me" : "") },
      h("span", {}, String(i + 1)), h("div", {}, h("i", { style: `width:${Math.max(7, (100 * v) / mx)}%;--d:${i * 60}ms` }, String(v)))))));
    // the last seven days of the daily word
    if (tab === "daily") {
      const hist = st.h ?? {};
      const days = Array.from({ length: 7 }, (_, k) => o.day - 6 + k);
      kids.push(h("div", { class: "ks-week", "aria-label": L("Son yedi gün", "The last seven days") }, ...days.map((d) => {
        const v = hist[d];
        return h("div", { class: "ks-day" + (v === undefined ? "" : v === 7 ? " x" : " ok") + (d === o.day ? " today" : "") },
          h("b", {}, v === undefined ? "·" : v === 7 ? "✕" : String(v)), h("small", {}, dayLabel(o.day - d)));
      })));
    }
    // countdown and actions
    const acts: (Node | null)[] = [];
    if (o.kind === "daily" && g) {
      const cd = h("b", { class: "ks-cd" }, untilMidnight().text);
      kids.push(h("div", { class: "ks-next" }, h("small", {}, L("Yeni kelimeye", "Next word in")), cd));
      clearInterval(tick);
      tick = window.setInterval(() => {
        if (!el.isConnected || el.hidden) { clearInterval(tick); return; }
        const u = untilMidnight();
        cd.textContent = u.text;
        if (u.ms < 900) { clearInterval(tick); o.onNewDay?.(); }
      }, 1000);
      if (o.onShare) acts.push(h("button", { class: "btn pri ks-share", onclick: () => o.onShare!() }, h("i", { html: SHARE }), L("Paylaş", "Share")));
      if (o.onPractice) acts.push(h("button", { class: "btn", onclick: () => { hide(); o.onPractice!(); } }, L("Serbest oyna", "Practice")));
    } else if (g && o.onNew) {
      acts.push(h("button", { class: "btn pri", onclick: () => { hide(); o.onNew!(); } }, L("Yeni kelime", "New word")));
    }
    if (acts.length) kids.push(h("div", { class: "ks-acts" }, ...acts));
    el.replaceChildren(h("div", { class: "ks-box" }, ...kids));
  }

  return {
    get open() { return !el.hidden; },
    el,
    show(o: SheetOpts) {
      opts = o;
      tab = o.kind;
      paint();
      el.hidden = false;
      el.classList.remove("in");
      void el.offsetWidth;
      el.classList.add("in");
      (el.querySelector(".ks-x") as HTMLElement | null)?.focus({ preventScroll: true });
    },
    hide,
  };
}

function dayLabel(ago: number): string {
  if (ago === 0) return L("bugün", "today");
  const d = new Date();
  d.setDate(d.getDate() - ago);
  return d.toLocaleDateString(L("tr-TR", "en-GB"), { weekday: "short" }).replace(".", "");
}

/** A square picture of a daily result (no letters, so it spoils nothing), for the share sheet. */
export async function shareCard(o: { marks: Mark[][]; won: boolean; day: number; wl: WL; hard: boolean; streak: number }): Promise<Blob | null> {
  const S = 1080;
  const c = document.createElement("canvas");
  c.width = S; c.height = S;
  const x = c.getContext("2d");
  if (!x) return null;
  const bg = x.createRadialGradient(S / 2, S * 0.18, 40, S / 2, S * 0.4, S * 0.85);
  bg.addColorStop(0, "#143a2d"); bg.addColorStop(0.55, "#0e1416"); bg.addColorStop(1, "#090a0e");
  x.fillStyle = bg; x.fillRect(0, 0, S, S);
  const font = (w: number, px: number) => `${w} ${px}px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`;
  x.textAlign = "center"; x.textBaseline = "middle";
  x.fillStyle = "rgba(243,239,230,.55)"; x.font = font(700, 30);
  (x as CanvasRenderingContext2D & { letterSpacing?: string }).letterSpacing = "12px";
  x.fillText("MEYDAN", S / 2, 96);
  (x as CanvasRenderingContext2D & { letterSpacing?: string }).letterSpacing = "0px";
  x.fillStyle = "#f3efe6"; x.font = font(800, 64);
  x.fillText(`Kelime #${o.day}`, S / 2, 172);
  x.fillStyle = "rgba(243,239,230,.6)"; x.font = font(600, 32);
  x.fillText(`${o.wl.toUpperCase()}${o.hard ? L(" · zor mod", " · hard mode") : ""}`, S / 2, 226);
  // the grid
  const cell = 86, gap = 14, gw = 5 * cell + 4 * gap, x0 = (S - gw) / 2, y0 = 268;
  const col = ["#2a2d36", "#e9a53c", "#3fcf93"];
  for (let r = 0; r < ROWS; r++) for (let k = 0; k < 5; k++) {
    const m = o.marks[r];
    const px = x0 + k * (cell + gap), py = y0 + r * (cell + gap);
    rr(x, px, py, cell, cell, 16);
    if (m) { x.fillStyle = col[m[k]]; x.fill(); x.fillStyle = "rgba(0,0,0,.18)"; rr(x, px, py + cell - 9, cell, 9, 4); x.fill(); }
    else { x.strokeStyle = "rgba(243,239,230,.12)"; x.lineWidth = 3; x.stroke(); }
  }
  const yb = y0 + ROWS * (cell + gap) + 44;
  x.fillStyle = o.won ? "#4ee6a8" : "#ff8a8a"; x.font = font(850, 84);
  x.fillText(`${o.won ? o.marks.length : "X"}/${ROWS}`, S / 2 - (o.streak > 1 ? 160 : 0), yb);
  if (o.streak > 1) {
    x.fillStyle = "#ffb547"; x.font = font(800, 50);
    x.fillText(L(`${o.streak} gün seri`, `${o.streak}-day streak`), S / 2 + 160, yb + 4);
  }
  x.fillStyle = "rgba(243,239,230,.45)"; x.font = font(600, 30);
  x.fillText("numanak.com/meydan", S / 2, S - 48);
  return new Promise((res) => c.toBlob((b) => res(b), "image/png"));
}
function rr(x: CanvasRenderingContext2D, px: number, py: number, w: number, hh: number, r: number) {
  x.beginPath();
  x.moveTo(px + r, py); x.arcTo(px + w, py, px + w, py + hh, r); x.arcTo(px + w, py + hh, px, py + hh, r);
  x.arcTo(px, py + hh, px, py, r); x.arcTo(px, py, px + w, py, r); x.closePath();
}

