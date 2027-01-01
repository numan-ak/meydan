import { think } from "../../core/ai";
import { esc, h, segmented } from "../../core/dom";
import { L, fmt, lang } from "../../core/i18n";
import { raceRoom } from "../../core/race";
import type { Host } from "../../core/shell";
import { sfx } from "../../core/sfx";
import { kelimeS } from "./sound";
import { load, save } from "../../core/store";
import { bars, stats } from "../../core/viz";
import { ICON, endCard, fit, howTo, side } from "../chess/kit";
import {
  ALPHA, LEN, ROWS, WIN, answers, chars, code, dailyWord, dayNumber, decode, dict, hardBreak, isWord, keyStates, lower, mark, seededWord, shareGrid, upper,
  type Mark, type Ranked, type Step, type WL,
} from "./engine";
import { CHART, liveStreak, readStats, recordGame, shareCard, statsSheet } from "./sheet";
import "./kelime.css";

type Mode = "daily" | "free" | "ai";
interface Row { w: string; m: Mark[] }
interface Review { steps: Step[]; rem: number; sample: string[]; next: Ranked[]; ms: number }
interface SavedGame { answer?: string; day?: number; rows: string[]; hard: boolean }

const KEYS: Record<WL, string[]> = {
  tr: ["ertyuıopğü", "asdfghjklşi", "<zcvbnmöç>"],
  en: ["qwertyuiop", "asdfghjkl", "<zxcvbnm>"],
};
const BACKSPACE = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 5H8l-6 7 6 7h13a1 1 0 0 0 1-1V6a1 1 0 0 0-1-1z"/><path d="m16 9-6 6M10 9l6 6"/></svg>`;
const SPARK = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M6 18l2.5-2.5M15.5 8.5 18 6"/></svg>`;
const reduced = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
const bit = (n: number) => `${fmt(n, 1)} ${L("bit", "bits")}`;

export function mount(host: Host): void {
  let mode: Mode = load<Mode>("kelime.mode", "daily");
  if (!["daily", "free", "ai"].includes(mode)) mode = "daily";
  let wl: WL = load<WL | null>("kelime.wl", null) ?? (lang() === "tr" ? "tr" : "en");
  let hard = load<boolean>("kelime.hard", false);
  let coach = load<boolean>("kelime.coach", false);

  let answer = "";
  let rows: Row[] = [];
  let cur: string[] = [];
  let over = false;
  let busy = false; // a row is being revealed
  let day = dayNumber(new Date());
  let uni: "a" | "all" = "a";
  let gameHard = hard; // the hard-mode setting of the game in progress
  let review: Review | null = null;
  let route: Step[] | null = null;
  let reqN = 0;
  let timers: number[] = [];
  // AI mode
  let secret: string[] = [];
  let aiRunning = false;
  let aiStep = -1;
  // race
  let racing = false;
  let raceOut = false;
  const aiMode = () => mode === "ai" && !racing;

  // ---------------------------------------------------------------- DOM
  const topInfo = h("div", { class: "kinfo" });
  const chartBtn = h("button", { class: "kchart", "aria-label": L("İstatistik", "Statistics"), title: L("İstatistik", "Statistics"), html: CHART, onclick: () => openStats() });
  const topEl = h("div", { class: "ktop" }, topInfo, chartBtn);
  const gridEl = h("div", { class: "kgrid", role: "grid", "aria-label": L("Tahminler", "Guesses") });
  const toastEl = h("div", { class: "ktoast", role: "alert", hidden: true });
  const wrapEl = h("div", { class: "board-wrap kwrap" }, gridEl, toastEl);
  const secretEl = h("div", { class: "ksecret", hidden: true });
  const keysEl = h("div", { class: "kkeys", role: "group", "aria-label": L("Klavye", "Keyboard") });
  const col = h("div", { class: "board-col kelime-col" }, topEl, wrapEl, secretEl, keysEl);
  host.stage.append(col);
  howTo(col, "kelime", () => L("Gizli 5 harfli kelimeyi 6 tahminde bul. Yeşil: harf doğru yerde. Sarı: kelimede var, başka yerde. Gri: yok.", "Find the hidden 5-letter word in 6 guesses. Green: right letter, right spot. Yellow: in the word, elsewhere. Grey: not in it."), topEl);
  fit(host, col);
  side(host, col);
  const end = endCard(wrapEl);
  const sheet = statsSheet(col);

  const tiles: HTMLElement[][] = [];
  const rowEls: HTMLElement[] = [];
  for (let r = 0; r < ROWS; r++) {
    const rowEl = h("div", { class: "krow", role: "row" });
    tiles.push([]);
    for (let c = 0; c < LEN; c++) {
      const t = h("div", { class: "kt", role: "gridcell" });
      tiles[r].push(t);
      rowEl.append(t);
    }
    rowEls.push(rowEl);
    gridEl.append(rowEl);
  }

  // ---------------------------------------------------------------- controls
  const modeSeg = segmented<Mode>([["daily", L("Günün kelimesi", "Daily")], ["free", L("Serbest", "Practice")], ["ai", L("AI oynasın", "AI plays")]], mode, (v) => setMode(v));
  const wlSeg = segmented<WL>([["tr", "TR"], ["en", "EN"]], wl, (v) => { if (v === wl) return; wl = v; save("kelime.wl", v); buildKeys(); start(); });
  wlSeg.classList.add("kwl");
  wlSeg.title = L("Kelime dili", "Word language");
  const coachBtn = h("button", { class: "btn", onclick: () => toggleCoach() }, L("AI koç", "AI coach"));
  const hardBtn = h("button", { class: "btn", onclick: () => toggleHard() }, L("Zor mod", "Hard mode"));
  const newBtn = h("button", { class: "btn pri", onclick: () => start(true) }, L("Yeni kelime", "New word"));
  host.controls.append(modeSeg, wlSeg, coachBtn, hardBtn, newBtn);

  const remSec = host.section(L("Olasılıklar", "Possibilities"));
  const lastSec = host.section(L("Son tahmin", "Last guess"));
  const topSec = host.section(L("En iyi tahminler", "Best guesses"));
  const routeSec = host.section(L("AI'nın yolu", "The AI's route"));
  const statSec = host.section(L("İstatistik", "Statistics"));

  function syncControls() {
    coachBtn.classList.toggle("on", coach);
    coachBtn.setAttribute("aria-pressed", String(coach));
    coachBtn.textContent = coach ? L("AI koç: açık", "AI coach: on") : L("AI koç", "AI coach");
    hardBtn.classList.toggle("on", hard);
    hardBtn.setAttribute("aria-pressed", String(hard));
    hardBtn.textContent = hard ? L("Zor mod: açık", "Hard mode: on") : L("Zor mod", "Hard mode");
    newBtn.hidden = mode === "daily";
    newBtn.textContent = mode === "ai" ? L("Yeni kelime ver", "Give a new word") : L("Yeni kelime", "New word");
    coachBtn.hidden = mode === "ai";
    hardBtn.hidden = mode === "ai";
  }

  // ---------------------------------------------------------------- keyboard
  let keyEls = new Map<string, HTMLButtonElement>();
  function buildKeys() {
    keyEls = new Map();
    keysEl.replaceChildren(...KEYS[wl].map((line) => h("div", { class: "kline" }, ...[...line].map((k) => {
      const b = (k === "<"
        ? h("button", { class: "kk wide", "data-k": "enter", onclick: () => press("enter") }, L("TAMAM", "ENTER"))
        : k === ">"
          ? h("button", { class: "kk wide", "data-k": "back", "aria-label": L("Sil", "Delete"), html: BACKSPACE, onclick: () => press("back") })
          : h("button", { class: "kk", "data-k": k, onclick: () => press(k) }, upper(k, wl))) as HTMLButtonElement;
      keyEls.set(b.dataset.k!, b);
      return b;
    }))));
    keysEl.classList.toggle("tr", wl === "tr");
  }
  function paintKeys() {
    const ks = keyStates(rows);
    for (const [k, b] of keyEls) {
      if (k.length !== 1) continue;
      const s = ks.get(k);
      b.className = "kk" + (s === 2 ? " g" : s === 1 ? " y" : s === 0 ? " x" : "");
    }
    keysEl.classList.toggle("kdim", !aiMode() && (over || raceOut));
    keysEl.classList.toggle("kgone", aiMode() && !!answer); // the AI is typing: the keyboard makes room
  }

  // ---------------------------------------------------------------- grid painting
  function paintTile(r: number, c: number, ch: string, m?: Mark) {
    const t = tiles[r][c];
    t.textContent = ch ? upper(ch, wl) : "";
    t.className = "kt" + (ch ? " f" : "") + (m === 2 ? " g" : m === 1 ? " y" : m === 0 ? " x" : "");
    const st = m === 2 ? L("doğru yerde", "correct") : m === 1 ? L("başka yerde", "elsewhere") : m === 0 ? L("yok", "absent") : "";
    t.setAttribute("aria-label", ch ? `${upper(ch, wl)}${st ? ", " + st : ""}` : L("boş", "empty"));
  }
  function paintGrid() {
    for (let r = 0; r < ROWS; r++) {
      rowEls[r].className = "krow";
      const row = rows[r];
      const live = r === rows.length && !over && !aiMode() ? cur : [];
      for (let c = 0; c < LEN; c++) {
        if (row) paintTile(r, c, chars(row.w)[c], row.m[c]);
        else paintTile(r, c, live[c] ?? "");
      }
    }
    gridEl.classList.toggle("dim", raceOut);
    paintKeys();
    paintTop();
  }
  function paintTop() {
    const label = racing ? L("Yarış", "Race") : mode === "daily" ? `${L("Günün kelimesi", "Daily")} <b>#${day}</b>` : mode === "free" ? L("Serbest", "Practice") : L("AI oynuyor", "AI plays");
    const remTxt = review && (coach || over || mode === "ai") && !racing ? `<span class="krem">${fmt(review.rem)} ${L("olası", "left")}</span>` : "";
    const doneToday = mode === "daily" && over && !racing ? `<span class="kdone">✓ ${L("çözüldü", "done")}</span>` : "";
    chartBtn.hidden = racing || mode === "ai";
    topInfo.innerHTML = `<span class="kmode">${label}</span><span class="ktags">${remTxt}${doneToday}<i>${wl.toUpperCase()}</i>${gameHard && mode !== "ai" ? `<i class="hard">${L("ZOR", "HARD")}</i>` : ""}</span>`;
  }

  let toastT = 0;
  function toast(msg: string, ms = 1600) {
    toastEl.textContent = msg;
    toastEl.hidden = false;
    toastEl.classList.remove("in");
    void toastEl.offsetWidth;
    toastEl.classList.add("in");
    clearTimeout(toastT);
    toastT = window.setTimeout(() => { toastEl.hidden = true; }, ms);
  }
  function shake(r: number) {
    const el = rowEls[r];
    if (!el) return;
    el.classList.remove("shake");
    void el.offsetWidth;
    el.classList.add("shake");
    navigator.vibrate?.(20);
  }
  const later = (fn: () => void, ms: number) => { const t = window.setTimeout(() => { if (!host.closed) fn(); }, ms); timers.push(t); };
  function clearTimers() { timers.forEach(clearTimeout); timers = []; }

  /** Flips the tiles of row r one by one, then calls done. */
  function reveal(r: number, row: Row, done: () => void) {
    busy = true;
    const fast = reduced();
    const step = fast ? 0 : 230, flip = fast ? 0 : 340;
    const cs = chars(row.w);
    for (let c = 0; c < LEN; c++) {
      later(() => { tiles[r][c].classList.add("flip"); }, c * step);
      later(() => { paintTile(r, c, cs[c], row.m[c]); tiles[r][c].classList.add("flip"); kelimeS.flip(c); }, c * step + flip / 2);
    }
    later(() => { busy = false; paintKeys(); done(); }, (LEN - 1) * step + flip + 20);
  }

  // ---------------------------------------------------------------- input
  function press(k: string) {
    if (busy || host.closed) return;
    if (aiMode()) { pressSecret(k); return; }
    if (over || raceOut) return;
    if (k === "enter") { kelimeS.bigKey(); submit(); return; }
    if (k === "back") { if (cur.length) { cur.pop(); kelimeS.bigKey(); paintCur(); } return; }
    if (cur.length >= LEN || !ALPHA_OK(k)) return;
    cur.push(k);
    kelimeS.key();
    paintCur(true);
  }
  const ALPHA_OK = (k: string) => k.length === 1 && ALPHA[wl].includes(k);
  function paintCur(pop = false) {
    const r = rows.length;
    if (r >= ROWS) return;
    for (let c = 0; c < LEN; c++) paintTile(r, c, cur[c] ?? "");
    if (pop && cur.length) tiles[r][cur.length - 1].classList.add("pop");
  }

  function submit() {
    const r = rows.length;
    if (cur.length < LEN) { shake(r); toast(L("Beş harf gerekli", "Five letters needed")); kelimeS.shake(); return; }
    const w = cur.join("");
    if (!isWord(w, wl)) { shake(r); toast(L("Kelime listesinde yok", "Not in the word list")); kelimeS.shake(); return; }
    if (gameHard) {
      const br = hardBreak(w, rows);
      if (br) {
        shake(r); kelimeS.shake();
        toast(br.kind === "green"
          ? L(`Zor mod: ${br.pos + 1}. harf ${upper(br.letter, wl)} olmalı`, `Hard mode: letter ${br.pos + 1} must be ${upper(br.letter, wl)}`)
          : L(`Zor mod: ${upper(br.letter, wl)} kullanılmalı`, `Hard mode: use ${upper(br.letter, wl)}`), 2000);
        return;
      }
    }
    const row: Row = { w, m: mark(w, answer) };
    rows.push(row);
    cur = [];
    persist();
    reveal(r, row, () => afterGuess());
  }

  function afterGuess() {
    const last = rows[rows.length - 1];
    const won = code(last.m) === WIN;
    if (won || rows.length >= ROWS) over = true;
    report();
    if (won) {
      const el = rowEls[rows.length - 1];
      if (!reduced()) el.classList.add("win");
    }
    paintKeys();
    if (over) finish(won);
    else if (coach && !racing) analyse();
    paintTop();
  }

  // ---------------------------------------------------------------- game flow
  function setMode(v: Mode) {
    if (v === mode) return;
    mode = v;
    save("kelime.mode", v);
    start();
  }

  /** Starts (or restores) a game for the current mode and word language. */
  function start(fresh = false) {
    clearTimers();
    busy = false; aiRunning = false; aiStep = -1;
    end.hide();
    sheet.hide();
    rows = []; cur = []; over = false; review = null; route = null; reqN++;
    day = dayNumber(new Date());
    uni = "a";
    gameHard = hard;
    secret = [];
    secretEl.hidden = mode !== "ai";
    if (mode === "daily") {
      answer = dailyWord(wl, day);
      const sv = load<SavedGame | null>(`kelime.daily.${wl}`, null);
      if (sv && sv.day === day) restore(sv);
    } else if (mode === "free") {
      const sv = fresh ? null : load<SavedGame | null>(`kelime.free.${wl}`, null);
      if (sv && sv.answer && isWord(sv.answer, wl) && sv.rows.length < ROWS && !sv.rows.includes(sv.answer)) { answer = sv.answer; restore(sv); }
      else { answer = pick(); persist(); }
    } else {
      answer = "";
      paintSecret();
    }
    syncControls();
    paintGrid();
    paintConsole();
    host.status(mode === "ai"
      ? L("AI'ya bir kelime ver ya da rastgele seç; nasıl bulduğunu izle.", "Give the AI a word (or pick one at random) and watch how it finds it.")
      : over ? L("Bugünkü kelime bitti. Yarın yenisi gelir.", "Today's word is done. A new one comes tomorrow.") : L("Bir kelime yaz ve TAMAM'a bas", "Type a word and press Enter"));
    if (over && mode === "daily") finish(code(rows[rows.length - 1].m) === WIN, true);
    else if (coach && rows.length && !over) analyse();
  }
  const pick = () => { const a = answers(wl); return a[Math.floor(Math.random() * a.length)]; };
  function restore(sv: SavedGame) {
    gameHard = !!sv.hard;
    rows = sv.rows.filter((w) => isWord(w, wl)).slice(0, ROWS).map((w) => ({ w, m: mark(w, answer) }));
    over = rows.length >= ROWS || rows.some((r) => code(r.m) === WIN);
  }
  function persist() {
    if (racing || mode === "ai") return;
    const data: SavedGame = { rows: rows.map((r) => r.w), hard: gameHard };
    if (mode === "daily") save(`kelime.daily.${wl}`, { ...data, day });
    else save(`kelime.free.${wl}`, { ...data, answer });
  }

  function toggleCoach() {
    coach = !coach;
    save("kelime.coach", coach);
    syncControls();
    sfx.click();
    if (coach && rows.length && !over && !racing) analyse();
    paintConsole();
    paintTop();
  }
  function toggleHard() {
    hard = !hard;
    save("kelime.hard", hard);
    sfx.click();
    if (!rows.length && !over && mode !== "ai") { gameHard = hard; persist(); toast(hard ? L("Zor mod: bulunan ipuçları her tahminde kullanılmalı", "Hard mode: every hint found must be used") : L("Zor mod kapalı", "Hard mode off"), 2000); }
    else if (mode !== "ai") toast(L("Zor mod bir sonraki kelimede geçerli", "Hard mode applies from the next word"), 2000);
    syncControls();
    paintTop();
  }

  // ---------------------------------------------------------------- end of a game
  function finish(won: boolean, restored = false) {
    const n = rows.length;
    if (racing) {
      if (won) { sfx.win(); host.status(`${L("Buldun!", "Got it!")} · ${n}/${ROWS}`, "good"); end.show({ title: L("Buldun!", "Got it!"), sub: `${upper(answer, wl)} · ${n}/${ROWS} · ${L("diğerleri bekleniyor…", "waiting for the others…")}`, tone: "good", icon: ICON.trophy }); }
      else { raceOut = true; sfx.lose(); host.status(L("Altı tahmin bitti", "Out of guesses"), "bad"); end.show({ title: L("Olmadı", "Not this time"), sub: `${L("Kelime", "The word")}: ${upper(answer, wl)} · ${L("sıralama birazdan", "ranking soon")}`, tone: "bad", icon: ICON.cross }); paintGrid(); }
      return;
    }
    if (!restored) {
      won ? sfx.win() : sfx.lose();
      recordGame(mode === "daily" ? "daily" : "free", wl, day, won, n);
      navigator.vibrate?.(won ? [18, 40, 18] : 30);
    }
    host.status(won ? `${L("Buldun!", "Got it!")} · ${upper(answer, wl)} · ${n}/${ROWS}` : `${L("Kelime", "The word was")}: ${upper(answer, wl)}`, won ? "good" : "bad");
    later(() => showSheet(true), restored ? 250 : won ? 1500 : 1100);
    analyse();
    replay();
    paintConsole();
  }
  /** The statistics sheet: after a game with its result, otherwise just the numbers. */
  function showSheet(withGame: boolean) {
    const last = rows[rows.length - 1];
    const won = !!last && code(last.m) === WIN;
    const kind = mode === "free" ? "free" : "daily";
    sheet.show({
      wl, kind, day,
      game: withGame && over && !racing && mode !== "ai" ? { won, n: rows.length, answer, marks: rows.map((r) => r.m), hard: gameHard, day } : undefined,
      onShare: () => share(),
      onPractice: () => { const b = modeSeg.querySelector<HTMLElement>('[data-v="free"]'); if (b) b.click(); else setMode("free"); },
      onNew: () => start(true),
      onNewDay: () => { if (mode === "daily" && !racing) { sheet.hide(); start(); toast(L("Yeni günün kelimesi hazır", "Today's new word is ready"), 2200); } },
    });
  }
  function openStats() { sfx.click(); if (sheet.open) sheet.hide(); else showSheet(over); }
  async function share() {
    const won = rows.length > 0 && code(rows[rows.length - 1].m) === WIN;
    const title = mode === "daily" ? `Meydan Kelime #${day} ${wl.toUpperCase()}` : `Meydan Kelime ${wl.toUpperCase()}`;
    const text = shareGrid(rows.map((r) => r.m), won, title, gameHard) + "\nnumanak.com/meydan";
    const nav = navigator as Navigator & { share?: (d: ShareData) => Promise<void>; canShare?: (d: ShareData) => boolean };
    const touch = matchMedia("(pointer: coarse)").matches;
    try {
      if (nav.share && touch) {
        // a picture of the result where the share sheet takes files, the text otherwise
        if (mode === "daily" && nav.canShare) {
          const blob = await shareCard({ marks: rows.map((r) => r.m), won, day, wl, hard: gameHard, streak: liveStreak(readStats("daily", wl), day) });
          const file = blob ? new File([blob], `meydan-kelime-${day}.png`, { type: "image/png" }) : null;
          if (file && nav.canShare({ files: [file] })) { await nav.share({ files: [file], text }); return; }
        }
        await nav.share({ text });
        return;
      }
      await navigator.clipboard.writeText(text);
      toast(L("Sonuç panoya kopyalandı", "Result copied to the clipboard"));
    } catch (e) {
      if ((e as Error)?.name === "AbortError") return;
      try { await navigator.clipboard.writeText(text); toast(L("Sonuç panoya kopyalandı", "Result copied to the clipboard")); }
      catch { toast(L("Kopyalanamadı", "Could not copy")); }
    }
  }

  // ---------------------------------------------------------------- the AI coach and the review
  const rowsIn = () => rows.map((r) => ({ w: r.w, c: code(r.m) }));
  function analyse() {
    if (racing) return;
    const n = ++reqN;
    think<Review>("kelime.review", { wl, uni, rows: rowsIn(), hard: gameHard, top: 8 }).promise
      .then((r) => { if (!host.closed && n === reqN) { review = r; paintConsole(); paintTop(); } })
      .catch(() => {});
  }
  function replay() {
    if (racing || !answer) return;
    const want = answer;
    think<{ steps: Step[] }>("kelime.solve", { wl, uni, answer, hard: false }).promise
      .then((r) => { if (!host.closed && answer === want) { route = r.steps; paintConsole(); } })
      .catch(() => {});
  }

  const UP = (w: string) => upper(w, wl);
  function miniRow(w: string, c: number) {
    const m = decode(c), cs = chars(w);
    return `<span class="kmini">${cs.map((ch, i) => `<i class="${["x", "y", "g"][m[i]]}">${esc(UP(ch))}</i>`).join("")}</span>`;
  }
  const scale = (rem: number) => Math.log2(Math.max(2, Math.min(243, rem)));
  function topBars(list: Ranked[], rem: number) {
    return bars(list.map((r) => ({ label: UP(r.w) + (r.cand ? " ●" : ""), value: Math.min(1, r.bits / scale(rem)), text: fmt(r.bits, 2), hot: r.cand })), "wide kbars")
      + `<p class="khint">${L("Bit: tahminin ortalama ne kadar bilgi getireceği. Her bit olasılıkları yarıya indirir. ● olası cevap.", "Bits: how much a guess is expected to tell you. Each bit halves the possibilities. ● could be the answer.")}</p>`;
  }
  function coachOff(el: HTMLElement) {
    el.replaceChildren(h("p", { class: "khint" }, L("AI koç kapalı. Açarsan her tahminden sonra kalan olasılıkları, tahmininin kaç bit bilgi getirdiğini ve en iyi tahminleri görürsün. Oyun bitince analiz her zaman burada.", "The AI coach is off. Turn it on to see, after every guess, what is still possible, how many bits your guess gave and the best guesses. The full analysis always shows here when the game ends.")),
      h("button", { class: "btn", onclick: () => toggleCoach() }, L("Koçu aç", "Turn the coach on")));
  }

  function paintConsole() {
    paintStats();
    if (racing) {
      for (const s of [remSec, lastSec, topSec, routeSec]) s.innerHTML = `<p class="khint">${L("Yarışta AI koç kapalı: herkes kendi aklıyla oynar.", "The AI coach is off during a race: everyone plays on their own.")}</p>`;
      return;
    }
    if (aiMode()) { paintAI(); return; }
    const showLive = coach || over;
    if (!showLive) { coachOff(remSec); lastSec.innerHTML = `<p class="khint">${L("Koç açıkken: tahminin beklenen ve gerçek bilgisi, en iyi tahminle karşılaştırması.", "With the coach on: your guess's expected and actual information, next to the best guess.")}</p>`; topSec.innerHTML = ""; routeSec.innerHTML = `<p class="khint">${L("Oyun bitince AI'nın bu kelimeyi nasıl çözeceği burada.", "When the game ends, how the AI would have solved this word shows here.")}</p>`; return; }
    const total = dict(wl).nAns;
    const r = review;
    // possibilities
    if (!r && rows.length) remSec.innerHTML = `<p class="khint"><span class="spin"></span> ${L("Hesaplanıyor…", "Working it out…")}</p>`;
    else {
      const rem = r ? r.rem : total;
      remSec.innerHTML = stats([[L("Olası cevap", "Possible answers"), fmt(rem)], [L("Belirsizlik", "Uncertainty"), bit(Math.log2(Math.max(1, rem)))], [L("Tahmin", "Guess"), `${rows.length}/${ROWS}`]])
        + (r && r.rem <= 24 && r.rem > 0 ? `<div class="kchips">${r.sample.map((w) => `<i>${esc(UP(w))}</i>`).join("")}</div>` : "")
        + `<p class="khint">${L(`${fmt(total)} kelimelik cevap listesinde, şimdiye kadarki renklerle hâlâ uyuşanlar.`, `Words in the ${fmt(total)}-word answer list that still fit every colour so far.`)}</p>`;
    }
    // the last guess, and every guess so far
    if (r && r.steps.length) {
      // During play: the last guess. Afterwards: the last guess that still had something to tell.
      const informative = r.steps.filter((x) => x.before > 1);
      const s = over && informative.length ? informative[informative.length - 1] : r.steps[r.steps.length - 1];
      const sc = scale(s.before);
      lastSec.innerHTML = bars([
        { label: `${UP(s.w)} · ${L("beklenen", "expected")}`, value: s.bits / sc, text: fmt(s.bits, 2) },
        { label: `${UP(s.w)} · ${L("gerçekte", "actual")}`, value: Math.min(1, s.got / sc), text: fmt(s.got, 2), hot: s.got >= s.bits },
        { label: `${UP(s.best.w)} · ${L("en iyisi", "best")}`, value: s.best.bits / sc, text: fmt(s.best.bits, 2) },
      ], "wide kbars")
        + `<p class="kline1">${L(`${fmt(s.before)} → ${fmt(s.after)} olasılık. ${s.w === s.best.w ? "Bu, AI'nın da seçeceği tahmindi." : s.best.bits - s.bits < 0.15 ? "En iyisine çok yakın bir tahmin." : `${UP(s.best.w)} ortalama ${fmt(s.best.bits - s.bits, 1)} bit daha fazla bilgi verirdi.`}`, `${fmt(s.before)} → ${fmt(s.after)} possibilities. ${s.w === s.best.w ? "That is the guess the AI would make too." : s.best.bits - s.bits < 0.15 ? "Very close to the best guess." : `${UP(s.best.w)} would have given ${fmt(s.best.bits - s.bits, 1)} more bits on average.`}`)}</p>`
        + `<div class="khist">${r.steps.map((st) => `<div>${miniRow(st.w, st.c)}<span>${fmt(st.got, 1)} ${L("bit", "bits")} <small>(${L("beklenen", "exp.")} ${fmt(st.bits, 1)})</small></span><em>${fmt(st.before)}→${fmt(st.after)}</em></div>`).join("")}</div>`;
    } else lastSec.innerHTML = `<p class="khint">${L("İlk tahmininden sonra burada: beklenen bilgi, gerçekte kazanılan ve en iyi tahmin.", "After your first guess: the expected information, what it actually gave, and the best guess.")}</p>`;
    // best next guesses
    if (over) topSec.innerHTML = r?.steps[0] ? `<p class="khint">${L("İlk tahmin için en iyileri:", "The best first guesses:")}</p>` + topBars(r.steps[0].top.slice(0, 6), r.steps[0].before) : "";
    else if (r && r.rem === 1) topSec.innerHTML = `<p class="kline1">${L(`Tek olasılık kaldı: <b>${esc(UP(r.sample[0]))}</b>.`, `Only one word fits: <b>${esc(UP(r.sample[0]))}</b>.`)}</p>`;
    else if (r) topSec.innerHTML = topBars(r.next.slice(0, 6), r.rem);
    else if (!rows.length) {
      topSec.innerHTML = `<p class="khint"><span class="spin"></span> ${L("İlk tahminler hesaplanıyor…", "Ranking first guesses…")}</p>`;
      const n = reqN;
      think<Review>("kelime.review", { wl, uni, rows: [], hard: false, top: 8 }).promise.then((x) => { if (!host.closed && n === reqN && !rows.length) { review = x; paintConsole(); } }).catch(() => {});
    }
    // the AI's route
    if (over && route) routeSec.innerHTML = routeHtml(route);
    else if (over) routeSec.innerHTML = `<p class="khint"><span class="spin"></span></p>`;
    else routeSec.innerHTML = `<p class="khint">${L("Oyun bitince AI'nın bu kelimeyi nasıl çözeceği burada.", "When the game ends, how the AI would have solved this word shows here.")}</p>`;
  }
  function routeHtml(steps: Step[], upto = steps.length) {
    const done = steps.slice(0, upto);
    const last = steps[steps.length - 1];
    const solved = last && last.c === WIN;
    return `<div class="khist route">${done.map((s, i) => `<div class="${i === upto - 1 && mode === "ai" && aiRunning ? "now" : ""}">${miniRow(s.w, s.c)}<span>${fmt(s.bits, 2)} ${L("bit", "bits")}</span><em>${fmt(s.before)}→${fmt(s.after)}</em></div>`).join("")}</div>`
      + (upto === steps.length ? `<p class="kline1">${solved ? L(`AI ${steps.length} tahminde bulur${mode === "ai" ? "" : ` (sen: ${over && code(rows[rows.length - 1]?.m ?? []) === WIN ? rows.length : "—"})`}.`, `The AI finds it in ${steps.length}${mode === "ai" ? "" : ` (you: ${over && code(rows[rows.length - 1]?.m ?? []) === WIN ? rows.length : "—"})`}.`) : L("AI bulamadı.", "The AI did not find it.")} ${L("Her adımda olasılıkları en çok bölen kelimeyi seçer.", "At every step it picks the word that splits the possibilities best.")}</p>` : "");
  }
  function paintStats() {
    const kind = mode === "free" ? "free" : "daily";
    const st = readStats(kind, wl);
    const mx = Math.max(1, ...st.dist);
    statSec.innerHTML = stats([[L("Oyun", "Played"), st.p], [L("Kazanma", "Win %"), st.p ? Math.round((100 * st.w) / st.p) + "%" : "—"],
      ...(kind === "daily" ? [[L("Günlük seri", "Daily streak"), liveStreak(st, day)], [L("En uzun", "Longest"), st.ms]] as [string, number][] : [[L("Bulunan", "Solved"), st.w]] as [string, number][])])
      + bars(st.dist.map((v, i) => ({ label: String(i + 1), value: v / mx, text: String(v), hot: over && !racing && mode !== "ai" && rows.length === i + 1 && code(rows[i].m) === WIN })), "kdist")
      + `<p class="khint">${kind === "daily" ? L("Günün kelimesi istatistiği; serbest oyunlar ayrı tutulur.", "Daily word record; practice games are kept apart.") : L("Serbest oyun istatistiği.", "Practice record.")} ${L(`${wl === "tr" ? "Türkçe" : "İngilizce"} kelimeler · ${fmt(dict(wl).nAns)} cevap, ${fmt(dict(wl).words.length)} geçerli tahmin`, `${wl === "tr" ? "Turkish" : "English"} words · ${fmt(dict(wl).nAns)} answers, ${fmt(dict(wl).words.length)} valid guesses`)}</p>`;
  }

  // ---------------------------------------------------------------- AI plays
  function paintSecret() {
    if (mode !== "ai") { secretEl.hidden = true; return; }
    secretEl.hidden = false;
    if (aiRunning || answer) {
      secretEl.replaceChildren(h("span", { class: "kslab" }, L("Gizli kelime", "Secret word")), h("span", { class: "kslots done" }, ...chars(answer).map((ch) => h("i", {}, UP(ch)))));
      return;
    }
    secretEl.replaceChildren(
      h("span", { class: "kslab" }, L("AI'ya kelime ver", "Give the AI a word")),
      h("span", { class: "kslots" }, ...Array.from({ length: LEN }, (_, i) => h("i", { class: secret[i] ? "f" : "" }, secret[i] ? UP(secret[i]) : ""))),
      h("button", { class: "btn", onclick: () => { secret = chars(pick()); paintSecret(); sfx.click(); } }, h("span", { class: "ico", html: SPARK }), L("Rastgele", "Random")),
      h("button", { class: "btn pri", disabled: secret.length < LEN, onclick: () => pressSecret("enter") }, L("Başlat", "Start")));
  }
  function pressSecret(k: string) {
    if (aiRunning || answer) return;
    if (k === "back") { secret.pop(); kelimeS.bigKey(); paintSecret(); return; }
    if (k === "enter") {
      if (secret.length < LEN) { toast(L("Beş harf gerekli", "Five letters needed")); sfx.shift(); return; }
      const w = secret.join("");
      if (!isWord(w, wl)) { toast(L("Kelime listesinde yok", "Not in the word list")); sfx.shift(); return; }
      runAI(w);
      return;
    }
    if (secret.length >= LEN || !ALPHA_OK(k)) return;
    secret.push(k);
    kelimeS.key();
    paintSecret();
  }
  let aiSteps: Step[] = [];
  function runAI(w: string) {
    answer = w;
    // A word outside the answer list: the AI may not assume the answer list, so it searches every allowed word.
    uni = dict(wl).index.get(w)! < dict(wl).nAns ? "a" : "all";
    aiRunning = true; aiStep = 0; rows = []; over = false; aiSteps = [];
    paintSecret(); paintGrid();
    host.status(`<span class="spin"></span>${L("AI düşünüyor…", "The AI is thinking…")}`);
    paintConsole();
    const want = w;
    think<{ steps: Step[]; ms: number }>("kelime.solve", { wl, uni, answer: w, hard: false }).promise.then((r) => {
      if (host.closed || answer !== want || mode !== "ai") return;
      aiSteps = r.steps;
      playStep(0);
    }).catch(() => {});
  }
  function playStep(i: number) {
    if (mode !== "ai" || !aiRunning) return;
    const s = aiSteps[i];
    if (!s) { aiDone(); return; }
    aiStep = i;
    paintConsole();
    host.status(`<span class="spin"></span>${L(`${fmt(s.before)} olasılık var. En çok bilgiyi ${UP(s.w)} veriyor (${bit(s.bits)}).`, `${fmt(s.before)} possible. ${UP(s.w)} gives the most information (${bit(s.bits)}).`)}`);
    const cs = chars(s.w), r = rows.length;
    const gap = reduced() ? 0 : 110;
    cs.forEach((ch, c) => later(() => { paintTile(r, c, ch); tiles[r][c].classList.add("pop"); kelimeS.key(); }, 500 + c * gap));
    later(() => {
      const row: Row = { w: s.w, m: decode(s.c) };
      rows.push(row);
      reveal(r, row, () => {
        if (s.c === WIN) { if (!reduced()) rowEls[r].classList.add("win"); aiDone(); }
        else later(() => playStep(i + 1), 650);
      });
    }, 500 + LEN * gap + 250);
  }
  function aiDone() {
    aiRunning = false; over = true; route = aiSteps;
    const won = aiSteps.length > 0 && aiSteps[aiSteps.length - 1].c === WIN;
    if (won) sfx.win(); else sfx.lose();
    host.status(won ? L(`AI ${aiSteps.length} tahminde buldu`, `The AI found it in ${aiSteps.length}`) : L("AI bulamadı", "The AI did not find it"), won ? "good" : "bad");
    paintSecret(); paintKeys(); paintConsole();
    later(() => end.show({ title: won ? L(`${aiSteps.length} tahminde`, `In ${aiSteps.length} guesses`) : L("Bulamadı", "Not found"), sub: `${UP(answer)} · ${L("ortalama", "average")} ${fmt(avgGot(), 1)} ${L("bit/tahmin", "bits per guess")}`, tone: won ? "good" : "bad", icon: won ? ICON.trophy : ICON.cross, actions: [{ label: L("Yeni kelime ver", "Give a new word"), pri: true, onclick: () => start(true) }] }), 700);
  }
  const avgGot = () => aiSteps.length ? aiSteps.reduce((a, s) => a + s.got, 0) / aiSteps.length : 0;
  function paintAI() {
    const total = uni === "a" ? dict(wl).nAns : dict(wl).words.length;
    const s = aiSteps[aiStep];
    if (!answer || !s) {
      remSec.innerHTML = stats([[L("Olası cevap", "Possible answers"), fmt(dict(wl).nAns)], [L("Belirsizlik", "Uncertainty"), bit(Math.log2(dict(wl).nAns))]])
        + `<p class="khint">${L("Bir kelime ver: AI her adımda, olası her cevap için çıkacak renk desenlerini sayar ve olasılıkları en eşit bölen tahmini seçer.", "Give it a word: at every step the AI counts the colour patterns each guess would show for every possible answer, and picks the guess that splits them most evenly.")}</p>`;
      lastSec.innerHTML = ""; topSec.innerHTML = ""; routeSec.innerHTML = "";
      if (answer && !s) remSec.innerHTML += `<p class="khint"><span class="spin"></span> ${L("Hesaplanıyor…", "Working it out…")}</p>`;
      return;
    }
    remSec.innerHTML = stats([[L("Olası cevap", "Possible answers"), fmt(s.before)], [L("Belirsizlik", "Uncertainty"), bit(Math.log2(Math.max(1, s.before)))], [L("Tahmin", "Guess"), `${aiStep + 1}`]])
      + (uni === "all" ? `<p class="khint">${L(`Bu kelime cevap listesinde yok; AI bu yüzden ${fmt(total)} geçerli kelimenin hepsini olası sayıyor.`, `This word is not in the answer list, so the AI treats all ${fmt(total)} valid words as possible.`)}</p>` : "");
    lastSec.innerHTML = `<p class="kline1">${L(`${UP(s.w)}: beklenen ${bit(s.bits)}${aiStep < rows.length ? `, gerçekte ${bit(s.got)} (${fmt(s.before)} → ${fmt(s.after)})` : ""}.`, `${UP(s.w)}: expected ${bit(s.bits)}${aiStep < rows.length ? `, actual ${bit(s.got)} (${fmt(s.before)} → ${fmt(s.after)})` : ""}.`)}</p>`;
    topSec.innerHTML = topBars(s.top.slice(0, 6), s.before);
    routeSec.innerHTML = routeHtml(aiSteps, over ? aiSteps.length : aiStep + 1);
  }

  // ---------------------------------------------------------------- physical keyboard
  host.on("keydown", (e) => {
    const t = e.target as HTMLElement;
    if (t?.tagName === "INPUT" || t?.tagName === "TEXTAREA" || e.ctrlKey || e.metaKey || e.altKey) return;
    if (sheet.open) { if (e.key === "Escape") sheet.hide(); return; }
    if (e.key === "Enter") { e.preventDefault(); press("enter"); return; }
    if (e.key === "Backspace" || e.key === "Delete") { e.preventDefault(); press("back"); return; }
    if (e.key.length !== 1) return;
    const k = lower(e.key, wl);
    if (ALPHA_OK(k)) { e.preventDefault(); press(k); }
  });

  // ---------------------------------------------------------------- race
  const report = () => {
    if (!racing) return;
    const n = rows.length;
    const won = n > 0 && code(rows[n - 1].m) === WIN;
    const greens = rows.reduce((b, r) => Math.max(b, r.m.filter((v) => v === 2).length), 0);
    if (won) race.report({ score: ROWS + 1 - n, done: true, finished: true, label: `${n}/${ROWS}` });
    else if (n >= ROWS) race.report({ score: greens, done: true, finished: false, label: `X/${ROWS}` });
    else race.report({ score: greens, done: false, label: L(`${greens}/5 yeşil`, `${greens}/5 green`) });
  };
  const race = raceRoom(host, "kelime", {
    kind: "score-time",
    unit: () => L("az tahmin", "fewer guesses"),
    settings: () => ({ wl, hard }),
    start(seed, set) {
      const s = (set ?? {}) as { wl?: WL; hard?: boolean };
      const w: WL = s.wl === "en" || s.wl === "tr" ? s.wl : wl;
      if (w !== wl) { wl = w; buildKeys(); }
      clearTimers();
      racing = true; raceOut = false; busy = false; aiRunning = false;
      end.hide();
      sheet.hide();
      rows = []; cur = []; over = false; review = null; route = null; reqN++;
      uni = "a";
      answer = seededWord(wl, seed);
      gameHard = !!s.hard;
      secretEl.hidden = true;
      syncControls();
      paintGrid();
      paintConsole();
      host.status(L("Yarış! Aynı kelime herkeste. Az tahmin önde, eşitlikte hız.", "Race on! Same word for everyone. Fewer guesses win; time breaks ties."));
      report();
    },
    exit() {
      racing = false; raceOut = false;
      wl = load<WL | null>("kelime.wl", null) ?? wl;
      buildKeys();
      start();
    },
  });

  // A new day while the game stays open (or comes back from the background): today's word.
  const dayCheck = () => { if (!document.hidden && mode === "daily" && !racing && dayNumber(new Date()) !== day) start(); };
  host.on("focus", dayCheck);
  document.addEventListener("visibilitychange", dayCheck);
  host.onExit(() => { document.removeEventListener("visibilitychange", dayCheck); clearTimers(); sheet.hide(); });

  host.section(L("Kurallar", "Rules")).innerHTML = rulesHtml();
  buildKeys();
  start();
  // Warm the worker: the opening ranking is computed once and kept.
  later(() => { if (!racing) think("kelime.review", { wl, uni: "a", rows: [], top: 8 }).promise.catch(() => {}); }, 600);
}

function rulesHtml(): string {
  const li = (tr: string, en: string) => `<li>${L(tr, en)}</li>`;
  return `<ol class="krules">${[
    li("Gizli kelime beş harfli. Altı tahmin hakkın var; her tahmin listedeki gerçek bir kelime olmalı.", "The hidden word has five letters. You have six guesses; each must be a real word from the list."),
    li("Tahminden sonra her harf renklenir: <b class=\"kg\">yeşil</b> doğru harf doğru yerde, <b class=\"ky\">sarı</b> harf kelimede var ama başka yerde, gri harf kelimede yok.", "After a guess each letter is coloured: <b class=\"kg\">green</b> right letter in the right spot, <b class=\"ky\">yellow</b> in the word but elsewhere, grey not in the word."),
    li("Aynı harf iki kez geçerse, renkler kelimede kaç tane olduğunu gösterir: fazlası gri kalır.", "If a letter appears twice, the colours tell how many the word has: extra copies stay grey."),
    li("Günün kelimesi herkeste aynıdır ve gece yarısı yenilenir. Her gün bulursan serin büyür; bir gün kaçırırsan ya da bulamazsan sıfırlanır.", "The daily word is the same for everyone and changes at midnight. Solve it every day to grow your streak; miss a day or fail and it resets."),
    li("Zor mod: bulduğun her ipucunu sonraki tahminlerde kullanmak zorundasın.", "Hard mode: every hint you find must be used in later guesses."),
    li("Serbest oyunda istediğin kadar kelime çözebilirsin; istatistiği ayrı tutulur.", "Practice lets you solve as many words as you like; its record is kept apart."),
  ].join("")}</ol>`;
}
