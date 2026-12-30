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
  game.load().then((m) => { if (!closed) m.mount(host); });
  return () => {
    closed = true;
    cleanups.forEach((f) => f());
  };
}
