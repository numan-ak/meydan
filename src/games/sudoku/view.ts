import { think, type Job } from "../../core/ai";
import { h, segmented } from "../../core/dom";
import { L, fmt, lang } from "../../core/i18n";
import type { Host } from "../../core/shell";
import { sfx } from "../../core/sfx";
import { sudokuS } from "./sound";
import { best, bump, load, record, save } from "../../core/store";
import { bars, log, stats } from "../../core/viz";
import { raceRoom } from "../../core/race";
import { ICON, endCard, fit, howTo, side } from "../chess/kit";
import {
  PEERS, RANK, bit, boxOf, candidates, cellName, colOf, conflicts, count, digitsOf, findStep, has, houseName, rowOf, search, solveLogic,
  type Grid, type Level, type Puzzle, type Step, type Tech,
} from "./engine";
import "./sudoku.css";

/** stereo position of a cell column on the sheet */
const cpan = (i: number) => (((i % 9) - 4) / 4) * 0.3;

const levels = (): [Level, string][] => [["easy", L("Kolay", "Easy")], ["mid", L("Orta", "Medium")], ["hard", L("Zor", "Hard")], ["expert", L("Şeytani", "Fiendish")]];
const TECH: Record<Tech, () => string> = {
  nakedSingle: () => L("Tek aday", "Naked single"),
  hiddenSingle: () => L("Gizli tek", "Hidden single"),
  nakedPair: () => L("Açık çift", "Naked pair"),
  pointing: () => L("Kutudan çizgiye", "Pointing"),
  claiming: () => L("Çizgiden kutuya", "Box/line claim"),
  hiddenPair: () => L("Gizli çift", "Hidden pair"),
  nakedTriple: () => L("Açık üçlü", "Naked triple"),
  hiddenTriple: () => L("Gizli üçlü", "Hidden triple"),
  xWing: () => "X-Wing",
  xyWing: () => "XY-Wing",
  swordfish: () => L("Kılıç balığı", "Swordfish"),
};
const RANKNAME = (r: number) => ["", L("temel", "basic"), L("orta", "medium"), L("ileri", "advanced"), L("uzman", "expert")][r] ?? "";
const ERASE = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 5H9l-6 7 6 7h11a1 1 0 0 0 1-1V6a1 1 0 0 0-1-1z"/><path d="m16 10-4 4M12 10l4 4"/></svg>`;
const PENCIL = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m13.5 6.5 4 4"/></svg>`;
const clock = (secs: number) => `${Math.floor(secs / 60)}:${String(Math.floor(secs % 60)).padStart(2, "0")}`;

/**
 * One or two sentences explaining why a step is true.
 * `plain` are the candidates from the placed digits alone: when a single only appears after earlier
 * eliminations, the explanation says so instead of claiming the row, column and box alone decide it.
 */
function explain(s: Step, plain: number[]): string {
  const tr = lang() === "tr";
  const hn = (k?: string) => (k && /^\d+$/.test(k) ? houseName(Number(k), tr) : "");
  const ds = s.digits.join(", ").replace(/, (\d)$/, tr ? " ve $1" : " and $1");
  const at = s.place ? cellName(s.place[0]) : "";
  const cells = s.cells.map(cellName).join(", ");
  const n = s.elim.length;
  const R = s.house === "rows";
  switch (s.tech) {
    case "nakedSingle":
      if (s.place && count(plain[s.place[0]]) > 1)
        return L(`Şimdiye kadarki elemelerden sonra ${at} hücresinde tek aday kaldı: ${ds}.`, `After the eliminations so far, ${at} has one candidate left: ${ds}.`);
      return L(`${at} hücresine sadece ${ds} girebilir: diğer rakamların hepsi satırında, sütununda ya da kutusunda zaten var.`, `${at} can only be ${ds}: every other digit is already in its row, column or box.`);
    case "hiddenSingle": {
      const plainSpots = s.cells.filter((i) => has(plain[i], s.digits[0])).length;
      const after = plainSpots > 1 ? L(" (şimdiye kadarki elemelerden sonra)", " (after the eliminations so far)") : "";
      return L(`${hn(s.house)} içinde ${ds} rakamının gidebileceği tek yer ${at}${after}.`, `In ${hn(s.house)}, ${ds} fits only in ${at}${after}.`);
    }
    case "nakedPair": return L(`${cells} hücrelerinin ikisi de yalnızca ${ds} alabilir. Bu iki rakam bu iki hücreye gideceğine göre ${hn(s.house)} içindeki diğer hücrelerden silinir (${n} aday).`, `${cells} can only hold ${ds}. Those two digits must go in those two cells, so they leave the rest of ${hn(s.house)} (${n} candidates).`);
    case "nakedTriple": return L(`${cells} hücrelerine toplamda sadece ${ds} girebilir; bu üç rakam bu üç hücreyi doldurur ve ${hn(s.house)} içindeki diğer hücrelerden silinir (${n} aday).`, `Between them, ${cells} can only hold ${ds}. Those three digits fill those three cells, so they leave the rest of ${hn(s.house)} (${n} candidates).`);
    case "pointing": return L(`${hn(s.house)} içinde ${ds} sadece aynı çizgideki ${cells} hücrelerine girebilir. Kutunun ${ds} rakamı o çizgide olacağına göre çizginin kutu dışındaki kısmından ${ds} silinir (${n} aday).`, `Inside ${hn(s.house)}, ${ds} can only go on one line (${cells}). The box's ${ds} will be on that line, so ${ds} leaves the rest of that line (${n} candidates).`);
    case "claiming": return L(`${hn(s.house)} içinde ${ds} sadece tek bir kutudaki ${cells} hücrelerine girebilir. Çizginin ${ds} rakamı o kutuda olacağına göre kutunun geri kalanından ${ds} silinir (${n} aday).`, `In ${hn(s.house)}, ${ds} can only go inside one box (${cells}). The line's ${ds} will be in that box, so ${ds} leaves the rest of that box (${n} candidates).`);
    case "hiddenPair": return L(`${hn(s.house)} içinde ${ds} sadece ${cells} hücrelerine girebilir. Bu iki hücre bu iki rakama ayrıldığı için diğer adayları silinir (${n} aday).`, `In ${hn(s.house)}, ${ds} fit only in ${cells}. Those two cells are taken by those two digits, so they drop their other candidates (${n}).`);
    case "hiddenTriple": return L(`${hn(s.house)} içinde ${ds} sadece ${cells} hücrelerine girebilir. Bu üç hücre bu üç rakama ayrıldığı için diğer adayları silinir (${n} aday).`, `In ${hn(s.house)}, ${ds} fit only in ${cells}. Those three cells are taken by those three digits, so they drop their other candidates (${n}).`);
    case "xWing": return tr
      ? `${ds} iki ${R ? "satırda" : "sütunda"} da sadece aynı iki ${R ? "sütuna" : "satıra"} girebiliyor (${cells}). Bu dört köşenin karşılıklı ikisinde ${ds} olmak zorunda; o iki ${R ? "sütunun" : "satırın"} başka yerlerinden ${ds} silinir (${n} aday).`
      : `In two ${R ? "rows" : "columns"}, ${ds} fits only in the same two ${R ? "columns" : "rows"} (${cells}). It must take two opposite corners, so ${ds} leaves the rest of those two ${R ? "columns" : "rows"} (${n} candidates).`;
    case "swordfish": return tr
      ? `${ds} üç ${R ? "satırda" : "sütunda"} da sadece aynı üç ${R ? "sütuna" : "satıra"} girebiliyor (${cells}). Bu üç ${R ? "satırın" : "sütunun"} ${ds} rakamları o üç ${R ? "sütunu" : "satırı"} kaplar; o ${R ? "sütunların" : "satırların"} başka yerlerinden ${ds} silinir (${n} aday).`
      : `In three ${R ? "rows" : "columns"}, ${ds} fits only within the same three ${R ? "columns" : "rows"} (${cells}). Those three ${R ? "rows" : "columns"} use up the ${ds} of those ${R ? "columns" : "rows"}, so ${ds} leaves the rest of them (${n} candidates).`;
    case "xyWing": {
      const [p, a, b] = s.cells.map(cellName), [x, y, z] = s.digits;
      return L(`Pivot ${p} ya ${x} ya ${y}. ${x} ise ${a} hücresi ${z} olur, ${y} ise ${b} hücresi ${z} olur. Her iki durumda da ${a} ya da ${b} ${z} olduğundan, ikisini birden gören hücrelerden ${z} silinir (${n} aday).`, `The pivot ${p} is ${x} or ${y}. If ${x}, ${a} becomes ${z}; if ${y}, ${b} becomes ${z}. Either way ${a} or ${b} is ${z}, so ${z} leaves every cell that sees both (${n} candidates).`);
    }
  }
}

interface Snap { g: Grid; notes: number[]; struck: number[] }
interface Saved { level: Level; p: Puzzle; g: Grid; notes: number[]; struck: number[]; secs: number; mistakes: number; hints: number; assisted: boolean }

export function mount(host: Host): void {
  const LEVELS = levels();
  const saved = load<Saved | null>("sudoku.save", null);
  const resumable = !!saved && Array.isArray(saved.g) && saved.g.length === 81 && !!saved.p?.solution && saved.g.some((v, i) => v !== saved.p.solution[i]);
  let level: Level = resumable ? saved!.level : load<Level>("sudoku.level", "mid");
  let p: Puzzle | null = null;
  let g: Grid = new Array(81).fill(0);
  let given: boolean[] = new Array(81).fill(false);
  let notes: number[] = new Array(81).fill(0);
  /** Candidates the reasoning has ruled out (always true facts about the solution, so they never need undoing on their own). */
  let struck: number[] = new Array(81).fill(0);
  let undo: Snap[] = [];
  let sel = 40;
  let noteMode = false;
  let showCands = false;
  let hint: Step | null = null;
  let stuck = -1; // the cell the hint suggests revealing when the rules run out
  let aiTimer = 0;
  let job: Job<Puzzle> | null = null;
  interface Pre { level: Level; job: Job<Puzzle>; got?: Puzzle }
  let pre: Pre | null = null;
  let secs = 0;
  let mistakes = 0;
  let hints = 0;
  let assisted = false;
  let used: Partial<Record<Tech, number>> = {};
  let guesses = 0;

  // Race state: same seed and level for everyone, three mistakes and you are out, no hints or AI.
  let racing = false;
  let out = false; // race: third mistake
  let flash = new Set<number>(); // a row, column or box that was just completed
  let flashT = 0;
  let wave = false; // the solve moment

  const gridEl = h("div", { class: "sgrid", role: "grid", "aria-label": "Sudoku" });
  const padEl = h("div", { class: "spad" });
  const toolEl = h("div", { class: "stools" });
  const topEl = h("div", { class: "stop" });
  const wrapEl = h("div", { class: "board-wrap sudoku" }, gridEl);
  const col = h("div", { class: "board-col sudoku-col" }, topEl, wrapEl, padEl, toolEl);
  host.stage.append(col);
  howTo(col, "sudoku", () => L("Her satır, sütun ve 3×3 kutuya 1'den 9'a kadar her rakam bir kez gelir. Bir kareye dokun, aşağıdan rakamı seç.", "Every row, column and 3×3 box holds 1 to 9 once each. Tap a cell, then pick a digit below."), padEl);
  fit(host, col);
  const sidePanel = side(host, col, { settings: true });
  const end = endCard(wrapEl);
  const aiBtn = h("button", { class: "btn", onclick: () => toggleAI() }, L("AI çözsün", "AI solves"));
  const hintBtn = h("button", { class: "btn", onclick: () => showHint() }, L("İpucu", "Hint"));
  const candSeg = segmented<string>([["off", L("Adaylar kapalı", "Candidates off")], ["on", L("Adaylar açık", "Candidates on")]], "off", (v) => { showCands = v === "on"; draw(); });
  host.controls.append(
    segmented<Level>(LEVELS, level, (v) => { level = v; save("sudoku.level", v); newGame(); }),
    hintBtn,
    aiBtn,
    candSeg,
    h("button", { class: "btn pri", onclick: () => newGame() }, L("Yeni bulmaca", "New puzzle")),
  );
  void sidePanel;
  const stepEl = host.section(L("Sıradaki adım", "Next step"));
  const statEl = host.section(L("Bulmaca", "Puzzle"));
  const techEl = host.section(L("Gereken teknikler", "Techniques needed"));
  const logEl = h("div", { class: "logbox" });
  host.section(L("Akıl yürütme", "Reasoning")).append(logEl);
  const idleStep = () => { stepEl.innerHTML = `<div class="hint">${L("İpucu ya da “AI çözsün” ile sıradaki mantık adımı ve nedeni burada görünür.", "Press Hint or “AI solves” to see the next logical step and why it holds.")}</div>`; };

  // ---------------------------------------------------------------- game flow
  function newGame() {
    stopAI();
    end.hide();
    hint = null; stuck = -1;
    idleStep();
    syncHint();
    if (pre && pre.level === level) {
      const mine = pre;
      pre = null;
      if (mine.got) { start(mine.got); return; }
      job = mine.job;
    } else {
      job?.cancel();
      pre?.job.cancel();
      pre = null;
      job = think<Puzzle>("sudoku.gen", { level, seed: (Math.random() * 2 ** 31) | 0 });
    }
    p = null;
    host.status(`<span class="spin"></span>${L("Bulmaca üretiliyor: tek çözümlü ve istenen zorlukta olana kadar…", "Making a puzzle with one solution at the chosen difficulty…")}`);
    const me = job;
    me.promise.then((r) => { if (!host.closed && job === me) start(r); }).catch(() => {});
  }

  /** Makes the next puzzle of the same level in the background, so “New puzzle” is instant even on slow phones. */
  function prefetch() {
    if (pre) return;
    const j = think<Puzzle>("sudoku.gen", { level, seed: (Math.random() * 2 ** 31) | 0 });
    const mine: Pre = { level, job: j };
    pre = mine;
    j.promise.then((r) => { mine.got = r; }).catch(() => { if (pre === mine) pre = null; });
  }

  function start(r: Puzzle, resume?: Saved) {
    job = null;
    p = r;
    end.hide();
    out = false; wave = false; flash = new Set();
    g = (resume?.g ?? r.puzzle).slice();
    given = r.puzzle.map((v) => v !== 0);
    notes = resume?.notes?.slice() ?? new Array(81).fill(0);
    struck = resume?.struck?.slice() ?? new Array(81).fill(0);
    secs = resume?.secs ?? 0;
    mistakes = resume?.mistakes ?? 0;
    hints = resume?.hints ?? 0;
    assisted = resume?.assisted ?? false;
    undo = [];
    hint = null; stuck = -1;
    logEl.replaceChildren();
    const lg = solveLogic(r.puzzle);
    used = lg.used;
    guesses = lg.solved ? 0 : search(lg.grid, 2).guesses;
    sel = g.findIndex((v) => !v);
    if (sel < 0) sel = 40;
    host.status(racing ? L("Yarış! Üç hatada elenirsin.", "Race on! Three mistakes and you're out.") : resume ? L("Kaldığın yerden devam", "Picking up where you left off") : L("Bir hücre seç, rakamı yaz", "Pick a cell and type a digit"));
    showStats();
    showTech();
    persist();
    draw();
    if (racing) report(); else prefetch();
  }

  /** Correct digits the player has filled in (the givens do not count): the race ranks unfinished players by it. */
  const progress = () => (p ? g.filter((v, i) => !given[i] && v === p!.solution[i]).length : 0);
  function report() {
    if (!racing || !p) return;
    race.report({ score: progress(), done: won() || out, finished: won() });
  }

  const won = () => !!p && g.every((v, i) => v === p!.solution[i]);

  function persist() {
    if (!p || racing) return; // a race never overwrites the saved single-player puzzle
    if (won()) { save("sudoku.save", null); return; }
    save("sudoku.save", { level, p, g, notes, struck, secs: Math.floor(secs), mistakes, hints, assisted } satisfies Saved);
  }

  function snapshot() {
    undo.push({ g: g.slice(), notes: notes.slice(), struck: struck.slice() });
    if (undo.length > 200) undo.shift();
  }
  function doUndo() {
    if (out) return;
    const s = undo.pop();
    if (!s || !p || won()) return;
    g = s.g; notes = s.notes; struck = s.struck;
    hint = null; stuck = -1;
    sudokuS.erase();
    syncHint();
    persist();
    draw();
  }

  /** Writes a digit (0 = erase) and clears that digit from the notes it now rules out. */
  function write(i: number, d: number) {
    g[i] = d;
    if (d) {
      notes[i] = 0;
      for (const j of PEERS[i]) notes[j] &= ~bit(d);
    }
  }

  function setDigit(i: number, d: number, asNote = noteMode) {
    if (!p || given[i] || won() || out) return;
    if (asNote && d) {
      if (g[i]) return;
      snapshot();
      notes[i] ^= bit(d);
      sudokuS.note(cpan(i));
      persist();
      draw();
      return;
    }
    if (g[i] === d) { if (!d) return; d = 0; } // pressing the same digit again clears it
    snapshot();
    write(i, d);
    if (d) {
      if (d !== p.solution[i]) {
        mistakes++;
        sudokuS.write(d, cpan(i));
        sfx.lose();
        navigator.vibrate?.(30);
        if (racing && mistakes >= 3) out = true;
      } else {
        sudokuS.write(d, cpan(i));
        completed(i);
      }
    } else sudokuS.erase(cpan(i));
    hint = null; stuck = -1;
    syncHint();
    persist();
    draw();
    if (won()) finish();
    else if (out) knockedOut();
    report();
  }

  /** A row, column or box the new digit completed lights up for a moment. */
  function completed(i: number) {
    if (!p) return;
    const ok = (cells: number[]) => cells.every((j) => g[j] === p!.solution[j]);
    const rows = Array.from({ length: 9 }, (_, k) => rowOf(i) * 9 + k);
    const cols = Array.from({ length: 9 }, (_, k) => k * 9 + colOf(i));
    const b = boxOf(i), br = Math.floor(b / 3) * 3, bc = (b % 3) * 3;
    const box = Array.from({ length: 9 }, (_, k) => (br + Math.floor(k / 3)) * 9 + bc + (k % 3));
    const lit = [rows, cols, box].filter(ok).flat();
    if (!lit.length) return;
    flash = new Set(lit);
    clearTimeout(flashT);
    flashT = window.setTimeout(() => { flash = new Set(); if (!host.closed) draw(); }, 700);
  }

  function knockedOut() {
    host.status(L("Üç hata: bu yarış senin için bitti", "Three mistakes: this race is over for you"), "bad");
    end.show({ title: L("Elendin", "Out"), sub: L("Üç hata yaptın. Diğerleri bitirince sıralama gelir.", "That was your third mistake. The ranking comes when the others finish."), tone: "bad", icon: ICON.cross });
  }

  function finish() {
    stopAI();
    hint = null; stuck = -1;
    syncHint();
    const tm = clock(secs);
    wave = true;
    if (racing) {
      sfx.win();
      host.status(`${L("Çözdün!", "Solved!")} · ${tm}`, "good");
      draw();
      end.show({ title: L("Çözdün!", "Solved!"), sub: `${tm}${mistakes ? ` · ${mistakes} ${L("hata", "mistakes")}` : ""} · ${L("diğerleri bekleniyor…", "waiting for the others…")}`, tone: "good", icon: ICON.trophy });
      return;
    }
    save("sudoku.save", null);
    if (assisted) host.status(`${L("Yapay zekâ yardımıyla çözüldü", "Solved with the AI's help")} · ${tm}`, "good");
    else {
      // Only a clean solve (no hints) can set the best time.
      const rec = !hints && best("sudoku." + level, Math.max(1, Math.round(secs)), true);
      host.status(`${L("Çözdün!", "Solved!")} · ${tm}${mistakes ? ` · ${mistakes} ${L("hata", "mistakes")}` : ""}${hints ? ` · ${hints} ${L("ipucu", "hints")}` : ""}${rec ? " · " + L("yeni rekor!", "new record!") : ""}`, "good");
      bump("sudoku", "w");
      sfx.win();
    }
    showStats();
    draw();
    const lv = LEVELS.find((x) => x[0] === level)?.[1] ?? "";
    setTimeout(() => {
      if (host.closed || !won()) return;
      end.show({
        title: assisted ? L("Çözüldü", "Solved") : L("Çözdün!", "Solved!"),
        sub: `${lv} · ${tm}${mistakes ? ` · ${mistakes} ${L("hata", "mistakes")}` : ""}${hints ? ` · ${hints} ${L("ipucu", "hints")}` : ""}`,
        tone: assisted ? "" : "good", icon: ICON.trophy,
        actions: [{ label: L("Yeni bulmaca", "New puzzle"), pri: true, onclick: () => newGame() }],
      });
    }, 900);
  }

  // ---------------------------------------------------------------- the AI: one human rule at a time
  const cands = (): number[] => candidates(g).map((m, i) => m & ~struck[i]);
  const wrongCell = () => (p ? g.findIndex((v, i) => v && v !== p!.solution[i]) : -1);

  function nextStep(): Step | null {
    if (!p || conflicts(g).size || wrongCell() >= 0) return null;
    return findStep(g, cands());
  }

  /** Applies a step: places its digit or strikes its candidates (also from the player's notes). */
  function apply(s: Step) {
    if (s.place) write(s.place[0], s.place[1]);
    for (const [i, d] of s.elim) { struck[i] |= bit(d); notes[i] &= ~bit(d); }
  }

  const fewest = () => {
    const c = cands();
    let bi = -1, bn = 10;
    for (let i = 0; i < 81; i++) if (!g[i] && count(c[i]) < bn) { bn = count(c[i]); bi = i; }
    return bi;
  };

  function syncHint() {
    hintBtn.textContent = hint || stuck >= 0 ? L("Uygula", "Apply") : L("İpucu", "Hint");
    hintBtn.classList.toggle("on", !!hint || stuck >= 0);
  }

  function showHint() {
    if (!p || won() || aiTimer || racing) return;
    // Second press: carry out the hint that is on screen.
    if (hint || stuck >= 0) {
      snapshot();
      if (hint) {
        apply(hint);
        log(logEl, `<b>${hint.place ? cellName(hint.place[0]) + "=" + hint.place[1] : "−" + hint.elim.length}</b> ${TECH[hint.tech]()}`);
        if (hint.place) { sel = hint.place[0]; sudokuS.write(hint.place[1], cpan(sel)); } else sudokuS.erase();
      } else {
        write(stuck, p.solution[stuck]);
        sel = stuck;
        log(logEl, `<b>${cellName(stuck)}=${p.solution[stuck]}</b> ${L("açıldı", "revealed")}`);
        sudokuS.write(p.solution[stuck], cpan(stuck));
      }
      hint = null; stuck = -1;
      syncHint();
      persist();
      draw();
      if (won()) finish();
      return;
    }
    const wrong = wrongCell();
    if (wrong >= 0) { sel = wrong; host.status(L(`${cellName(wrong)} hücresindeki rakam yanlış`, `The digit in ${cellName(wrong)} is wrong`), "warn"); draw(); return; }
    hints++;
    const s = nextStep();
    if (!s) {
      stuck = fewest();
      stepEl.innerHTML = `<div class="sstep"><b>${L("Kurallar tükendi", "The rules run out")}</b><span class="lvl l4">${L("deneme", "trial")}</span></div><p class="sexp">${L(`Buradan sonra bilinen hiçbir kural ilerletmiyor; deneme yanılma gerekiyor. En az adayı olan hücre ${cellName(stuck)}. “Uygula” bu hücrenin doğru rakamını açar.`, `No known rule makes progress from here; it takes trial and error. The cell with the fewest candidates is ${cellName(stuck)}. “Apply” reveals its digit.`)}</p>`;
      sel = stuck;
    } else {
      hint = s;
      showStep(s);
    }
    syncHint();
    showStats();
    persist();
    draw();
  }

  function showStep(s: Step) {
    stepEl.innerHTML = `<div class="sstep"><b>${TECH[s.tech]()}</b><span class="lvl l${RANK[s.tech]}">${RANKNAME(RANK[s.tech])}</span></div><p class="sexp">${explain(s, candidates(g))}</p>`;
  }

  function aiTick() {
    if (!p || won()) { stopAI(); return; }
    const wrong = g.findIndex((v, i) => v && !given[i] && v !== p!.solution[i]);
    if (wrong >= 0) { g[wrong] = 0; log(logEl, `<b>${cellName(wrong)}</b> ${L("yanlış rakam silindi", "wrong digit cleared")}`); draw(); return; }
    const s = nextStep();
    if (!s) {
      // Logic is stuck: guess on the cell with the fewest candidates, backed by a full search.
      const bi = fewest();
      if (bi < 0) { stopAI(); return; }
      const opts = digitsOf(cands()[bi]);
      const d = p.solution[bi];
      guesses++;
      stepEl.innerHTML = `<div class="sstep"><b>${L("Deneme", "Trial")}</b><span class="lvl l4">${L("arama", "search")}</span></div><p class="sexp">${L(`Kurallar tükendi. En az adayı olan ${cellName(bi)} hücresinde (${opts.join(", ")}) ${d} denenir; geri izleme araması bunun çözüme götürdüğünü doğruladı.`, `The rules ran out. ${cellName(bi)} has the fewest candidates (${opts.join(", ")}); trying ${d}, which the backtracking search confirms leads to the solution.`)}</p>`;
      log(logEl, `<b>${cellName(bi)}=${d}</b> ${L("deneme", "trial")}`);
      write(bi, d);
      sel = bi;
      sudokuS.write(d, cpan(bi));
    } else {
      hint = s;
      showStep(s);
      apply(s);
      if (s.place) { sel = s.place[0]; sudokuS.write(s.place[1], cpan(sel)); } else sudokuS.erase();
      log(logEl, `<b>${s.place ? cellName(s.place[0]) + "=" + s.place[1] : "−" + s.elim.length}</b> ${TECH[s.tech]()}`);
    }
    persist();
    draw();
    if (won()) finish();
  }

  function toggleAI() {
    if (aiTimer) { stopAI(); return; }
    if (!p || won() || racing) return;
    assisted = true;
    snapshot();
    stuck = -1;
    aiBtn.textContent = L("Durdur", "Stop");
    aiBtn.classList.add("on");
    host.status(`<span class="spin"></span>${L("Yapay zekâ adım adım çözüyor", "The AI is solving step by step")}`);
    aiTimer = window.setInterval(aiTick, 380);
  }
  function stopAI() {
    if (aiTimer && p && !won()) host.status(L("Durdu. Kaldığı yerden sen devam edebilirsin.", "Stopped. You can carry on from here."));
    clearInterval(aiTimer);
    aiTimer = 0;
    hint = null;
    syncHint();
    aiBtn.textContent = L("AI çözsün", "AI solves");
    aiBtn.classList.remove("on");
  }

  // ---------------------------------------------------------------- drawing
  function showStats() {
    if (!p) return;
    const rec = record("sudoku." + level).best;
    statEl.innerHTML = stats([
      [L("Zorluk", "Difficulty"), LEVELS.find((x) => x[0] === p!.level)?.[1] ?? p.level],
      [L("Verilen", "Givens"), p.givens],
      [L("Denenen ızgara", "Grids tried"), fmt(p.tries)],
      [L("Üretim", "Made in"), p.ms + " ms"],
      [L("En iyi süre", "Best time"), rec ? clock(rec) : "—"],
      [L("İpucu", "Hints"), hints],
    ]);
  }
  function showTech() {
    const items = (Object.keys(TECH) as Tech[]).filter((t) => used[t]).map((t) => ({ label: TECH[t](), value: Math.min(1, (used[t] ?? 0) / 40), text: String(used[t]), hot: RANK[t] >= 2 }));
    if (guesses) items.push({ label: L("Deneme yanılma", "Trial and error"), value: Math.min(1, guesses / 10), text: String(guesses), hot: true });
    techEl.innerHTML = bars(items, "wide") + `<p class="hint" style="text-align:left;margin:10px 0 0">${L("Zorluk, verilen rakam sayısına göre değil, çözmek için gereken en zor kurala göre belirlenir. Kolay: sadece tekler. Orta: çiftler ve kutu-çizgi. Zor: üçlüler, gizli çiftler, X-Wing. Şeytani: XY-Wing, Kılıç balığı ya da deneme yanılma.", "Difficulty is set by the hardest rule the puzzle needs, not by how many digits are given. Easy: singles. Medium: pairs and box/line. Hard: triples, hidden pairs, X-Wing. Fiendish: XY-Wing, Swordfish or trial and error.")}</p>`;
  }

  function draw() {
    const bad = conflicts(g);
    const cand = showCands && !racing;
    const live = cand || hint ? cands() : null;
    const selD = g[sel];
    const hl = new Set(hint?.cells ?? []);
    const elim = new Map<number, number[]>();
    for (const [i, d] of hint?.elim ?? []) elim.set(i, [...(elim.get(i) ?? []), d]);
    gridEl.replaceChildren();
    for (let i = 0; i < 81; i++) {
      const v = g[i];
      const cls = ["sc"];
      if (given[i]) cls.push("gv");
      if (i === sel) cls.push("sel");
      else if (rowOf(i) === rowOf(sel) || colOf(i) === colOf(sel) || boxOf(i) === boxOf(sel)) cls.push("rel");
      if (v && selD && v === selD) cls.push("same");
      if (bad.has(i) || (p && v && !given[i] && v !== p.solution[i])) cls.push("bad");
      if (hl.has(i)) cls.push("hl");
      if (hint?.place?.[0] === i || i === stuck) cls.push("tgt");
      if (colOf(i) % 3 === 2 && colOf(i) < 8) cls.push("br");
      if (rowOf(i) % 3 === 2 && rowOf(i) < 8) cls.push("bb");
      if (flash.has(i)) cls.push("flash");
      const m = v ? 0 : notes[i] || (live && (cand || hl.has(i) || elim.has(i)) ? live[i] : 0);
      const label = `${cellName(i)}, ${v ? v : m ? L("adaylar ", "candidates ") + digitsOf(m).join(" ") : L("boş", "empty")}`;
      const el = h("button", { class: cls.join(" "), "aria-label": label, style: wave ? `--d:${(rowOf(i) + colOf(i)) * 28}ms` : undefined, onclick: () => { sel = i; draw(); } });
      if (v) el.textContent = String(v);
      else if (m || elim.has(i)) {
        const box = h("div", { class: "nt" + (notes[i] ? " mine" : "") });
        for (let d = 1; d <= 9; d++) {
          const x = elim.get(i)?.includes(d);
          const c = x ? "x" : hint?.digits.includes(d) && hl.has(i) && has(m, d) ? "k" : selD === d && has(m, d) ? "s" : "";
          box.append(h("i", { class: c }, has(m, d) || x ? String(d) : ""));
        }
        el.append(box);
      }
      gridEl.append(el);
    }
    gridEl.classList.toggle("wave", wave);
    gridEl.classList.toggle("dim", out);
    const left = p ? 81 - g.filter((v, i) => v && v === p!.solution[i]).length : 0;
    const lives = racing ? `<span class="lives" aria-label="${L("Hata", "Mistakes")} ${mistakes}/3">${[0, 1, 2].map((k) => `<i class="${k < mistakes ? "x" : ""}"></i>`).join("")}</span>` : `<b>${mistakes}</b>`;
    topEl.innerHTML = `<span><small>${L("Kalan", "Left")}</small><b>${left}</b></span><span><small>${L("Hata", "Mistakes")}</small>${lives}</span><span><small>${L("Süre", "Time")}</small><b class="tm">${clock(secs)}</b></span>`;
    padEl.replaceChildren(
      ...Array.from({ length: 9 }, (_, k) => {
        const d = k + 1, n = g.filter((v) => v === d).length;
        return h("button", { class: "pk" + (n >= 9 ? " done" : "") + (selD === d ? " cur" : "") + (noteMode ? " note" : ""), "aria-label": String(d), onclick: () => setDigit(sel, d) }, String(d), h("small", {}, n >= 9 ? "✓" : String(9 - n)));
      }),
    );
    toolEl.replaceChildren(
      h("button", { class: "pk fn", disabled: !undo.length || won() || out, onclick: () => doUndo(), title: "Ctrl+Z" }, h("span", { class: "ico", html: ICON.undo }), h("small", {}, L("geri al", "undo"))),
      h("button", { class: "pk fn", disabled: won() || out, onclick: () => setDigit(sel, 0, false), title: "Backspace" }, h("span", { class: "ico", html: ERASE }), h("small", {}, L("sil", "erase"))),
      h("button", { class: "pk fn" + (noteMode ? " on" : ""), "aria-pressed": String(noteMode), title: "N", onclick: () => { noteMode = !noteMode; draw(); } }, h("span", { class: "ico", html: PENCIL }), h("small", {}, noteMode ? L("not: açık", "notes: on") : L("not", "notes"))),
    );
  }

  host.loop((dt) => {
    if (!p || won() || out || (document.hidden && !racing)) return;
    const before = Math.floor(secs);
    secs += Math.min(dt, 1);
    if (Math.floor(secs) !== before) {
      const el = topEl.querySelector(".tm");
      if (el) el.textContent = clock(secs);
      if (Math.floor(secs) % 10 === 0) persist();
    }
  });

  host.on("keydown", (e) => {
    const t = e.target as HTMLElement;
    if (t?.tagName === "INPUT" || t?.tagName === "TEXTAREA") return;
    const k = e.key;
    const digit = /^Digit[1-9]$|^Numpad[1-9]$/.test(e.code) ? Number(e.code.slice(-1)) : /^[1-9]$/.test(k) ? Number(k) : 0;
    if ((e.ctrlKey || e.metaKey) && (k === "z" || k === "Z")) { doUndo(); e.preventDefault(); }
    else if (e.ctrlKey || e.metaKey || e.altKey) return;
    else if (digit) { setDigit(sel, digit, noteMode !== e.shiftKey); e.preventDefault(); }
    else if (k === "0" || k === "Backspace" || k === "Delete") { setDigit(sel, 0, false); e.preventDefault(); }
    else if (k === "n" || k === "N") { noteMode = !noteMode; draw(); }
    else if (k === "u" || k === "U") doUndo();
    else if ((k === "h" || k === "H") && !racing) showHint();
    else if (k.startsWith("Arrow")) {
      const r = rowOf(sel), c = colOf(sel);
      sel = k === "ArrowUp" ? ((r + 8) % 9) * 9 + c : k === "ArrowDown" ? ((r + 1) % 9) * 9 + c : k === "ArrowLeft" ? r * 9 + ((c + 8) % 9) : r * 9 + ((c + 1) % 9);
      draw();
      e.preventDefault();
    }
  });
  host.onExit(() => { persist(); stopAI(); job?.cancel(); pre?.job.cancel(); clearTimeout(flashT); });

  // ---------------------------------------------------------------- race: same puzzle for everyone, fastest solve wins
  const race = raceRoom(host, "sudoku", {
    kind: "time",
    unit: () => L("hücre", "cells"),
    settings: () => ({ level }),
    start(seed, set) {
      const lv = (set as { level?: Level })?.level;
      const want: Level = lv && LEVELS.some((x) => x[0] === lv) ? lv : "mid";
      stopAI();
      job?.cancel(); pre?.job.cancel(); pre = null;
      racing = true;
      showCands = false;
      hint = null; stuck = -1; syncHint(); idleStep();
      end.hide();
      p = null; out = false; mistakes = 0;
      draw();
      host.status(`<span class="spin"></span>${L("Herkese aynı bulmaca hazırlanıyor…", "Making the same puzzle for everyone…")}`);
      // A fixed number of tries (not a time budget) makes the puzzle the same on every device.
      const me = (job = think<Puzzle>("sudoku.gen", { level: want, seed, tries: 300 }));
      me.promise.then((r) => { if (!host.closed && job === me && racing) start(r); }).catch(() => {});
    },
    exit() {
      racing = false; out = false;
      candSeg.querySelector<HTMLElement>('[data-v="off"]')?.click();
      end.hide();
      job?.cancel();
      const sv = load<Saved | null>("sudoku.save", null);
      if (sv && Array.isArray(sv.g) && sv.g.length === 81 && sv.p?.solution && sv.g.some((v, i) => v !== sv.p.solution[i])) { level = sv.level; start(sv.p, sv); }
      else newGame();
    },
  });
  idleStep();
  if (resumable) start(saved!.p, saved!); else newGame();
}
