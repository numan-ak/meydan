// The game screen: a top bar, the stage, a control row and the AI console.
import { h } from "./dom";
import { audioToggles } from "./audio-ui";
import { L } from "./i18n";
import type { GameDef } from "./types";

const BACK = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>`;

export interface Host {
  game: GameDef;
  stage: HTMLElement;
  controls: HTMLElement;
  /** Adds a titled section to the AI console and returns its body. */
  section(title: string, cls?: string, top?: boolean): HTMLElement;
  status(html: string, tone?: "" | "good" | "bad" | "warn"): void;
  /** Requests animation frames until the game is closed. */
  loop(fn: (dt: number, now: number) => void): void;
  on<K extends keyof WindowEventMap>(type: K, fn: (e: WindowEventMap[K]) => void): void;
  onExit(fn: () => void): void;
  readonly closed: boolean;
}

export function openGame(game: GameDef, root: HTMLElement, back: () => void): () => void {
  const cleanups: (() => void)[] = [];
  let closed = false;
  const stage = h("div", { class: "stage" });
  const controls = h("div", { class: "controls" });
  const statusEl = h("div", { class: "status" });
  const consoleBody = h("div", { class: "console-body" });
  statusEl.setAttribute("role", "status");
  statusEl.setAttribute("aria-live", "polite");

  const tabs = h("div", { class: "con-tabs", role: "tablist", "aria-label": L("Konsol bölümleri", "Console sections") });
  const view = h("div", { class: "game", style: `--accent:${game.accent}` },
    h("header", { class: "g-top" },
      h("button", { class: "back", onclick: back, title: L("Meydana dön", "Back to the arcade"), "aria-label": L("Meydana dön", "Back to the arcade") },
        h("i", { html: BACK, style: "display:contents" }), h("span", {}, "Meydan")),
      h("div", { class: "g-title" }, h("span", { class: "g-art", html: game.art, "aria-hidden": "true" }), h("div", { style: "min-width:0" }, h("h1", {}, game.name()), h("small", {}, game.blurb()))),
      statusEl,
      h("div", { class: "g-audio" }, ...audioToggles())),
    h("div", { class: "g-main" },
      h("section", { class: "g-play" }, stage, controls),
      h("aside", { class: "console", "aria-label": L("Yapay zekâ konsolu", "AI console") },
        h("div", { class: "console-head" }, h("span", { class: "led" }), h("span", { class: "lbl" }, L("YAPAY ZEKÂ KONSOLU", "AI CONSOLE")),
          h("div", { class: "tech" }, h("b", {}, game.tech()))),
        tabs,
        consoleBody)));
  root.replaceChildren(view);
  view.classList.add("enter");
  view.addEventListener("animationend", () => view.classList.remove("enter"), { once: true });

  // On phones and tablets the console is a swipeable strip of cards; the tabs jump between them.
  const pairs: { sec: HTMLElement; tab: HTMLButtonElement }[] = [];
  const syncTabs = () => {
    let best: HTMLButtonElement | null = null, bestD = Infinity;
    const x = consoleBody.scrollLeft;
    for (const p of pairs) {
      p.tab.hidden = p.sec.offsetWidth === 0;
      if (p.tab.hidden) continue;
      const d = Math.abs(p.sec.offsetLeft - consoleBody.offsetLeft - x);
      if (d < bestD) { bestD = d; best = p.tab; }
    }
    for (const p of pairs) { p.tab.classList.toggle("on", p.tab === best); p.tab.setAttribute("aria-selected", String(p.tab === best)); }
  };
  let raf = 0;
  const later = () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; if (!closed) syncTabs(); }); };
  consoleBody.addEventListener("scroll", later, { passive: true });
  const ro = typeof ResizeObserver === "function" ? new ResizeObserver(later) : null;
  function addTab(sec: HTMLElement, title: string, top: boolean) {
    const tab = h("button", { role: "tab", onclick: () => consoleBody.scrollTo({ left: sec.offsetLeft - consoleBody.offsetLeft, behavior: "smooth" }) }, title) as HTMLButtonElement;
    top ? tabs.prepend(tab) : tabs.append(tab);
    top ? pairs.unshift({ sec, tab }) : pairs.push({ sec, tab });
    ro?.observe(sec);
    later();
  }
  cleanups.push(() => ro?.disconnect());
  const about = h("section", { class: "sec about" }, h("h3", {}, L("Nasıl düşünüyor", "How it thinks")), h("p", {}, game.how()));
  consoleBody.append(about);
  addTab(about, L("Nasıl düşünüyor", "How it thinks"), false);
  pairs[pairs.length - 1].tab.classList.add("about");

  const host: Host = {
    game,
    stage,
    controls,
    get closed() { return closed; },
    section(title, cls = "", top = false) {
      const body = h("div", { class: "sec-b" });
      const sec = h("section", { class: "sec " + cls }, h("h3", {}, title), body);
      top ? consoleBody.prepend(sec) : consoleBody.append(sec);
      addTab(sec, title, top);
      return body;
    },
    status(html, tone = "") {
      statusEl.className = "status " + tone;
      statusEl.innerHTML = html;
    },
    loop(fn) {
      let last = performance.now();
      const step = (now: number) => {
        if (closed) return;
        const dt = Math.min(0.05, (now - last) / 1000);
        last = now;
        fn(dt, now);
        requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    },
    on(type, fn) {
      window.addEventListener(type, fn as EventListener);
      cleanups.push(() => window.removeEventListener(type, fn as EventListener));
    },
    onExit(fn) { cleanups.push(fn); },
  };
  if (game.orient) cleanups.push(orientGuard(game.orient, view, game, back));
  game.load().then((m) => { if (!closed) m.mount(host); });
  return () => {
    closed = true;
    cleanups.forEach((f) => f());
  };
}

// ---------------------------------------------------------------- orientation
// Some games are made for a phone held sideways (or upright). On phones the shell tries to lock the
// orientation: the native app exposes a lock, and browsers allow screen.orientation.lock() in full
// screen or an installed PWA. Where a lock isn't possible, a calm overlay asks the player to turn the phone,
// with a button that enters full screen (which makes the lock work on Android).
type Orient = "landscape" | "portrait";
const isPhone = () => matchMedia("(pointer: coarse)").matches && Math.min(screen.width, screen.height) < 600;
interface NativeOrient { lock(o: { orientation: string }): Promise<void>; unlock(): Promise<void> }
const native = (): NativeOrient | undefined => (window as unknown as { Capacitor?: { Plugins?: { ScreenOrientation?: NativeOrient } } }).Capacitor?.Plugins?.ScreenOrientation;

async function lockTo(o: Orient): Promise<boolean> {
  try { const n = native(); if (n) { await n.lock({ orientation: o }); return true; } } catch { /* fall through */ }
  try { await (screen.orientation as unknown as { lock(o: string): Promise<void> }).lock(o); return true; } catch { return false; }
}
function unlockAll() {
  try { native()?.unlock(); } catch { /* ignore */ }
  try { screen.orientation?.unlock?.(); } catch { /* ignore */ }
}

const isNativeApp = () => !!(window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor?.isNativePlatform?.();

export function orientGuard(want: Orient, view: HTMLElement, game?: GameDef, back?: () => void): () => void {
  if (!isPhone()) return () => {};
  const wrong = () => (want === "landscape" ? innerHeight > innerWidth : innerWidth > innerHeight);
  const phone = `<svg viewBox="0 0 120 120" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path class="ov-arc" d="M22 38a44 44 0 0 1 30-20M98 82a44 44 0 0 1-30 20" stroke-width="2.2" stroke-dasharray="3 6"/>
    <path class="ov-arc" d="M46 14l6 4-4 6M74 106l-6-4 4-6" stroke-width="2.2"/>
    <g class="ov-dev"><rect x="40" y="22" width="40" height="76" rx="9" stroke-width="3"/><path d="M54 29h12" stroke-width="3"/><rect x="45" y="36" width="30" height="52" rx="3" class="ov-scr" stroke="none"/></g></svg>`;
  const land = want === "landscape";
  const fsBtn = h("button", { class: "btn pri" }, L("Tam ekranda aç", "Open full screen")) as HTMLButtonElement;
  const backBtn = back ? h("button", { class: "btn ov-back", onclick: () => back() }, L("Meydana dön", "Back to the arcade")) : null;
  const veil = h("div", { class: "orient-veil" + (land ? " land" : " port"), role: "dialog", "aria-modal": "true", "aria-labelledby": "ov-t" },
    h("div", { class: "ov-card" },
      game ? h("div", { class: "ov-game" }, h("span", { class: "ov-art", html: game.art, "aria-hidden": "true" }), h("span", {}, game.name())) : null,
      h("i", { class: "ov-phone", html: phone, "aria-hidden": "true" }),
      h("b", { id: "ov-t" }, land ? L("Telefonunu yan çevir", "Turn your phone sideways") : L("Telefonunu dik tut", "Hold your phone upright")),
      h("p", {}, land ? L("Bu oyun yatay ekran için tasarlandı: iki başparmak, geniş alan.", "This game is made for landscape: two thumbs, a wide arena.") : L("Bu oyun dikey ekran için tasarlandı.", "This game is made for portrait.")),
      h("div", { class: "ov-acts" }, document.fullscreenEnabled && !isNativeApp() ? fsBtn : null, backBtn)));
  view.append(veil);
  fsBtn.addEventListener("click", async () => {
    try { await document.documentElement.requestFullscreen({ navigationUI: "hide" }); } catch { /* ignore */ }
    await lockTo(want);
    paint();
  });
  const paint = () => {
    const w = wrong();
    if (veil.hidden === !w) return;
    veil.hidden = !w;
    view.classList.toggle("ov-on", w);
    document.documentElement.classList.toggle("ov-on", w);
  };
  veil.hidden = true;
  lockTo(want).then(paint);
  paint();
  addEventListener("resize", paint);
  screen.orientation?.addEventListener?.("change", paint);
  return () => {
    removeEventListener("resize", paint);
    screen.orientation?.removeEventListener?.("change", paint);
    veil.remove();
    document.documentElement.classList.remove("ov-on");
    unlockAll();
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  };
}
