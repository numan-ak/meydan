import "./style.css";
import { lang, onLang } from "./core/i18n";
import { openGame } from "./core/shell";
import { GAMES } from "./games";
import { closeSheet, renderHub, sheetOpen } from "./hub/hub";
import { setMood } from "./core/sfx";
import { installHaptics, isTouch } from "./core/touch";
import { installHint, isNativeApp } from "./core/install";

document.documentElement.classList.toggle("touch", isTouch());
document.documentElement.classList.toggle("native", isNativeApp());
installHaptics();

const app = document.getElementById("app")!;
let close: (() => void) | null = null;
let view: "hub" | "game" | "" = "";
let hubY = 0;

const HOME_TITLE = document.title || "Meydan";

// Navigation is hash based (#/chess, #/chess?mod=yeni, #/chess?oda=ABCDE). Opening a game from the hub pushes one
// history entry, so the browser's (and Android's) Back returns to the hub, and Back on the hub leaves the app.
// The in-game back button goes back through history when the hub is behind it, and otherwise replaces the entry.
// (Remembered in memory, not in history.state: the online code rewrites the entry with replaceState.)
let hubBehind = false;
function openFromHub(id: string): void {
  hubY = window.scrollY;
  history.pushState(null, "", "#/" + id);
  route();
  hubBehind = true;
}
function toHub(): void {
  if (hubBehind) history.back();
  else { history.replaceState(null, "", "#/"); route(); }
}

function route(): void {
  closeSheet();
  close?.();
  close = null;
  const id = location.hash.replace(/^#\/?/, "").split("?")[0];
  const game = GAMES.find((g) => g.id === id);
  const next = game ? "game" : "hub";
  document.body.dataset.view = next;
  setMood(game?.kind === "arcade" ? "drive" : "calm");
  if (game) {
    document.title = `${game.name()} · Meydan`;
    window.scrollTo(0, 0);
    close = openGame(game, app, toHub);
  } else {
    document.title = HOME_TITLE;
    const back = view === "game";
    renderHub(app, openFromHub);
    // coming back from a game: the list is where the player left it
    window.scrollTo(0, back ? hubY : 0);
  }
  view = next;
  hubBehind = false;
}
window.addEventListener("hashchange", route);
window.addEventListener("popstate", () => { if (sheetOpen()) closeSheet(); });
onLang(route);
route();

// The store apps' Back button (app/native.js) asks first: an open sheet closes before anything else.
window.addEventListener("meydan:back", (e) => {
  const root = document.documentElement;
  if (sheetOpen()) { closeSheet(); e.preventDefault(); return; }
  for (const c of ["k-sheet", "sw-sheet", "bm-sheet"]) if (root.classList.contains(c)) { root.classList.remove(c); e.preventDefault(); return; }
});

/**
 * For the native shell (Android hardware back, iOS edge swipe): closes an open sheet, leaves a game for the
 * hub, and returns false on the hub so the app can exit.
 */
(window as unknown as { meydanBack: () => boolean }).meydanBack = () => {
  if (sheetOpen()) { closeSheet(); return true; }
  for (const c of ["k-sheet", "sw-sheet", "bm-sheet"]) if (document.documentElement.classList.contains(c)) { document.documentElement.classList.remove(c); return true; }
  if (view === "game") { toHub(); return true; }
  return false;
};

if (!isNativeApp()) installHint({ app: "Meydan", lang, accent: "#ffb547", delayMs: 40000 });
if ("serviceWorker" in navigator && import.meta.env.PROD && !isNativeApp() && !(window as unknown as { Capacitor?: unknown }).Capacitor) navigator.serviceWorker.register("./sw.js").catch(() => {});
