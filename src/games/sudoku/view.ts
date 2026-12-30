import { think, type Job } from "../../core/ai";
import { h, segmented } from "../../core/dom";
import { L, fmt, lang } from "../../core/i18n";
import type { Host } from "../../core/shell";
import { sfx } from "../../core/sfx";
import { best, bump } from "../../core/store";
import { bars, log, stats } from "../../core/viz";
import {
  RANK, applyStep, bit, boxOf, candidates, cellName, colOf, conflicts, digitsOf, findStep, has, houseName, place, rowOf, search, solveLogic,
  type Grid, type Level, type Puzzle, type Step, type Tech,
} from "./engine";

const levels = (): [Level, string][] => [["easy", L("Kolay", "Easy")], ["mid", L("Orta", "Medium")], ["hard", L("Zor", "Hard")], ["expert", L("Şeytani", "Fiendish")]];
const TECH: Record<Tech, () => string> = {
  nakedSingle: () => L("Tek aday", "Naked single"),
  hiddenSingle: () => L("Gizli tek", "Hidden single"),
  nakedPair: () => L("Açık çift", "Naked pair"),
  pointing: () => L("Kutudan çizgiye", "Pointing"),
  claiming: () => L("Çizgiden kutuya", "Box/line claim"),
  hiddenPair: () => L("Gizli çift", "Hidden pair"),
  nakedTriple: () => L("Açık üçlü", "Naked triple"),
  xWing: () => "X-Wing",
};

/** One sentence explaining why a step is true. */
function explain(s: Step): string {
  const tr = lang() === "tr";
  const hn = (k?: string) => (k && /^\d+$/.test(k) ? houseName(Number(k), tr) : "");
  const ds = s.digits.join(tr ? " ve " : " and ");
  const at = s.place ? cellName(s.place[0]) : "";
  const cells = s.cells.map(cellName).join(", ");
  const n = s.elim.length;
  switch (s.tech) {
    case "nakedSingle": return L(`${at} hücresine satırı, sütunu ve kutusu yüzünden sadece ${ds} girebilir.`, `${at} can only be ${ds}: everything else is already in its row, column or box.`);
    case "hiddenSingle": return L(`${hn(s.house)} içinde ${ds} rakamının gidebileceği tek yer ${at}.`, `In ${hn(s.house)}, ${ds} fits only in ${at}.`);
    case "nakedPair": return L(`${cells} hücrelerinin ikisi de yalnızca ${ds} alabilir. Bu iki rakam orada olacağına göre ${hn(s.house)} içindeki diğer hücrelerden silinir (${n} aday).`, `${cells} can only hold ${ds}, so those digits leave the rest of ${hn(s.house)} (${n} candidates).`);
    case "nakedTriple": return L(`${cells} hücreleri arasında sadece ${ds} paylaşılıyor; bu üç rakam ${hn(s.house)} içindeki diğer hücrelerden silinir (${n} aday).`, `${cells} share only ${ds}, so those digits leave the rest of ${hn(s.house)} (${n} candidates).`);
    case "pointing": return L(`${hn(s.house)} içinde ${ds} sadece aynı çizgideki ${cells} hücrelerine girebilir; bu çizginin kutu dışındaki kısmından ${ds} silinir (${n} aday).`, `Inside ${hn(s.house)}, ${ds} sits only on one line (${cells}), so it leaves the rest of that line (${n} candidates).`);
    case "claiming": return L(`${hn(s.house)} içinde ${ds} sadece tek bir kutudaki ${cells} hücrelerine girebilir; o kutunun geri kalanından ${ds} silinir (${n} aday).`, `In ${hn(s.house)}, ${ds} fits only inside one box (${cells}), so it leaves the rest of that box (${n} candidates).`);
    case "hiddenPair": return L(`${hn(s.house)} içinde ${ds} sadece ${cells} hücrelerine girebilir; bu iki hücrenin diğer adayları silinir (${n} aday).`, `In ${hn(s.house)}, ${ds} fit only in ${cells}, so those cells drop their other candidates (${n}).`);
    case "xWing": return L(`${ds} iki ${s.house === "rows" ? "satırda" : "sütunda"} da sadece aynı iki ${s.house === "rows" ? "sütuna" : "satıra"} girebiliyor (${cells}). Bu dört köşe bir X oluşturur; o ${s.house === "rows" ? "sütunların" : "satırların"} başka yerlerinden ${ds} silinir (${n} aday).`, `${ds} fits in exactly the same two ${s.house === "rows" ? "columns" : "rows"} of two ${s.house === "rows" ? "rows" : "columns"} (${cells}). It must take two opposite corners, so it leaves the rest of those lines (${n} candidates).`);
  }
}

export function mount(host: Host): void {
  const LEVELS = levels();
  let level: Level = "mid";
  let p: Puzzle | null = null;
  let g: Grid = new Array(81).fill(0);
  let given: boolean[] = new Array(81).fill(false);
  let notes: number[] = new Array(81).fill(0);
  let sel = 40;
  let noteMode = false;
  let showCands = false;
  let hint: Step | null = null;
  let aiTimer = 0;
  let job: Job<Puzzle> | null = null;
  let t0 = 0;
  let mistakes = 0;
  let solvedByAI = false;
  let used: Partial<Record<Tech, number>> = {};
  let guesses = 0;

  const gridEl = h("div", { class: "sgrid" });
  const padEl = h("div", { class: "spad" });
  const topEl = h("div", { class: "mtop" });
  host.stage.append(h("div", { class: "board-col sudoku-col" }, topEl, h("div", { class: "board-wrap sudoku" }, gridEl), padEl));
  const aiBtn = h("button", { class: "btn", onclick: () => toggleAI() }, L("AI çözsün", "AI solves"));
  host.controls.append(
    segmented<Level>(LEVELS, level, (v) => { level = v; newGame(); }),
    h("button", { class: "btn", onclick: () => showHint() }, L("İpucu", "Hint")),
    aiBtn,
    segmented<string>([["off", L("Adaylar kapalı", "Candidates off")], ["on", L("Adaylar açık", "Candidates on")]], "off", (v) => { showCands = v === "on"; draw(); }),
    h("button", { class: "btn pri", onclick: () => newGame() }, L("Yeni bulmaca", "New puzzle")),
  );
  const stepEl = host.section(L("Sıradaki adım", "Next step"));
  const statEl = host.section(L("Bulmaca", "Puzzle"));
  const techEl = host.section(L("Gereken teknikler", "Techniques needed"));
  const logEl = h("div", { class: "logbox" });
  host.section(L("Akıl yürütme", "Reasoning")).append(logEl);

  // ---------------------------------------------------------------- game flow
  function newGame() {
    stopAI();
    job?.cancel();
    hint = null;
    solvedByAI = false;
    mistakes = 0;
    host.status(`<span class="spin"></span>${L("Bulmaca üretiliyor: tek çözümlü ve istenen zorlukta olana kadar…", "Making a puzzle with one solution at the chosen difficulty…")}`);
    stepEl.innerHTML = `<div class="hint">${L("Yapay zekâ bulmacayı çözerken her adımı ve nedenini burada gösterir.", "When the AI solves, each step and the reason for it appear here.")}</div>`;
    job = think<Puzzle>("sudoku.gen", { level, seed: (Math.random() * 2 ** 31) | 0 });
    job.promise.then((r) => { if (!host.closed) start(r); }).catch(() => {});
  }

  function start(r: Puzzle) {
    p = r;
    g = r.puzzle.slice();
    given = g.map((v) => v !== 0);
    notes = new Array(81).fill(0);
    t0 = performance.now();
    logEl.replaceChildren();
    const lg = solveLogic(g);
    used = lg.used;
    guesses = lg.solved ? 0 : search(lg.grid, 2).guesses;
    sel = g.findIndex((v) => !v);
    host.status(L("Bir hücre seç, rakamı yaz", "Pick a cell and type a digit"));
    showStats(r);
    showTech();
    draw();
  }

  const won = () => !!p && g.every((v, i) => v === p!.solution[i]);

  function setDigit(i: number, d: number, byAI = false) {
    if (!p || given[i] || won()) return;
    if (noteMode && !byAI && d) { notes[i] ^= bit(d); draw(); return; }
    g[i] = d;
    if (!byAI) cands = null;
    if (d) {
      notes[i] = 0;
      for (const j of peersOf(i)) notes[j] &= ~bit(d);
      if (!byAI && d !== p.solution[i]) { mistakes++; sfx.lose(); } else sfx.move();
    }
    hint = null;
    draw();
    if (won()) finish();
  }
  const peersOf = (i: number) => { const o: number[] = []; for (let j = 0; j < 81; j++) if (j !== i && (rowOf(j) === rowOf(i) || colOf(j) === colOf(i) || boxOf(j) === boxOf(i))) o.push(j); return o; };

  function finish() {
    stopAI();
    const secs = Math.round((performance.now() - t0) / 1000);
    const tm = `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")}`;
    if (solvedByAI) host.status(L("Yapay zekâ çözdü", "Solved by the AI"), "good");
    else {
      host.status(`${L("Çözdün!", "Solved!")} · ${tm}${mistakes ? ` · ${mistakes} ${L("hata", "mistakes")}` : ""}`, "good");
      bump("sudoku", "w");
      best("sudoku." + level, secs, true);
      sfx.win();
    }
  }

  // ---------------------------------------------------------------- the AI: one human rule at a time
  // Candidates the reasoning has narrowed so far; rebuilt from the grid whenever the player changes it.
  let cands: number[] | null = null;
  function nextStep(): Step | null {
    if (!p) return null;
    if (!cands || cands.some((m, i) => g[i] && m)) cands = candidates(g);
    // Wrong digits from the player stop logic; clear them first.
    if (conflicts(g).size || g.some((v, i) => v && v !== p!.solution[i])) return null;
    return findStep(g, cands);
  }

  function showHint() {
    if (!p || won()) return;
    const wrong = g.findIndex((v, i) => v && v !== p!.solution[i]);
    if (wrong >= 0) { sel = wrong; host.status(L(`${cellName(wrong)} hücresindeki rakam yanlış`, `The digit in ${cellName(wrong)} is wrong`), "warn"); draw(); return; }
    const s = nextStep();
    if (!s) { stepEl.innerHTML = `<div class="hint">${L("Mantık kuralları burada tıkanıyor: bu noktadan sonra deneme yanılma gerekiyor.", "The rules run out here: from this point on it takes trial and error.")}</div>`; return; }
    hint = s;
    showStep(s);
    draw();
  }

  function showStep(s: Step) {
    stepEl.innerHTML = `<div class="sstep"><b>${TECH[s.tech]()}</b><span class="lvl l${RANK[s.tech]}">${["", L("temel", "basic"), L("orta", "medium"), L("ileri", "advanced")][RANK[s.tech]]}</span></div><p class="sexp">${explain(s)}</p>`;
  }

  function aiTick() {
    if (!p || won()) { stopAI(); return; }
    const wrong = g.findIndex((v, i) => v && !given[i] && v !== p!.solution[i]);
    if (wrong >= 0) { g[wrong] = 0; log(logEl, `<b>${cellName(wrong)}</b> ${L("yanlış rakam silindi", "wrong digit cleared")}`); draw(); return; }
    const s = nextStep();
    if (!s) {
      // Logic is stuck: guess on the cell with the fewest candidates, backed by a full search.
      const c = cands ?? candidates(g);
      let bi = -1, bn = 10;
      for (let i = 0; i < 81; i++) if (!g[i] && digitsOf(c[i]).length < bn) { bn = digitsOf(c[i]).length; bi = i; }
      if (bi < 0) { stopAI(); return; }
      const d = p.solution[bi];
      guesses++;
      stepEl.innerHTML = `<div class="sstep"><b>${L("Deneme", "Trial")}</b><span class="lvl l4">${L("arama", "search")}</span></div><p class="sexp">${L(`Kurallar tükendi. En az adayı olan ${cellName(bi)} hücresinde (${digitsOf(c[bi]).join(", ")}) ${d} denenir; geri izleme araması bunun tutarlı olduğunu doğruladı.`, `The rules ran out. ${cellName(bi)} has the fewest candidates (${digitsOf(c[bi]).join(", ")}); trying ${d}, which the backtracking search confirms leads to a solution.`)}</p>`;
      log(logEl, `<b>${cellName(bi)}=${d}</b> ${L("deneme", "trial")}`);
      place(g, c, bi, d);
      notes[bi] = 0;
      sfx.move();
      draw();
      if (won()) finish();
      return;
    }
    hint = s;
    showStep(s);
    applyStep(g, cands!, s);
    if (s.place) { notes[s.place[0]] = 0; sfx.move(); }
    else sfx.click();
    log(logEl, `<b>${s.place ? cellName(s.place[0]) + "=" + s.place[1] : "−" + s.elim.length}</b> ${TECH[s.tech]()}`);
    draw();
    if (won()) finish();
  }

  function toggleAI() {
    if (aiTimer) { stopAI(); return; }
    if (!p || won()) return;
    solvedByAI = true;
    cands = null;
    aiBtn.textContent = L("Durdur", "Stop");
    aiBtn.classList.add("on");
    host.status(`<span class="spin"></span>${L("Yapay zekâ adım adım çözüyor", "The AI is solving step by step")}`);
    aiTimer = window.setInterval(aiTick, 380);
  }
  function stopAI() {
    clearInterval(aiTimer);
    aiTimer = 0;
    aiBtn.textContent = L("AI çözsün", "AI solves");
    aiBtn.classList.remove("on");
  }

  // ---------------------------------------------------------------- drawing
  function showStats(r: Puzzle) {
    statEl.innerHTML = stats([
      [L("Zorluk", "Difficulty"), LEVELS.find((x) => x[0] === r.level)?.[1] ?? r.level],
      [L("Verilen", "Givens"), r.givens],
      [L("Denenen ızgara", "Grids tried"), fmt(r.tries)],
      [L("Üretim", "Made in"), r.ms + " ms"],
    ]);
  }
  function showTech() {
    const items = (Object.keys(TECH) as Tech[]).filter((t) => used[t]).map((t) => ({ label: TECH[t](), value: Math.min(1, (used[t] ?? 0) / 40), text: String(used[t]), hot: RANK[t] >= 2 }));
    if (guesses) items.push({ label: L("Deneme yanılma", "Trial and error"), value: Math.min(1, guesses / 10), text: String(guesses), hot: true });
    techEl.innerHTML = bars(items, "wide") + `<p class="hint" style="text-align:left;margin:10px 0 0">${L("Zorluk, verilen rakam sayısına göre değil, çözmek için gereken en zor kurala göre belirlenir.", "Difficulty is set by the hardest rule the puzzle needs, not by how many digits are given.")}</p>`;
  }

  function draw() {
    const bad = conflicts(g);
    const live = showCands || hint ? (cands && !cands.some((m, i) => g[i] && m) ? cands : candidates(g)) : null;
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
      if (hint?.place?.[0] === i) cls.push("tgt");
      if (colOf(i) % 3 === 2 && colOf(i) < 8) cls.push("br");
      if (rowOf(i) % 3 === 2 && rowOf(i) < 8) cls.push("bb");
      const el = h("button", { class: cls.join(" "), "aria-label": cellName(i), onclick: () => { sel = i; draw(); } });
      if (v) el.textContent = String(v);
      else {
        const m = notes[i] || (live && (showCands || hl.has(i)) ? live[i] : 0);
        if (m || elim.has(i)) {
          const box = h("div", { class: "nt" + (notes[i] ? " mine" : "") });
          for (let d = 1; d <= 9; d++) box.append(h("i", { class: elim.get(i)?.includes(d) ? "x" : hint?.digits.includes(d) && hl.has(i) && has(m, d) ? "k" : "" }, has(m, d) || elim.get(i)?.includes(d) ? String(d) : ""));
          el.append(box);
        }
      }
      gridEl.append(el);
    }
    const left = p ? 81 - g.filter((v, i) => v && v === p!.solution[i]).length : 0;
    topEl.innerHTML = `<span>${L("Kalan", "Left")} <b>${left}</b></span><span>${L("Hata", "Mistakes")} <b>${mistakes}</b></span><span>${noteMode ? L("Not modu", "Notes") : ""}</span>`;
    padEl.replaceChildren(
      ...Array.from({ length: 9 }, (_, k) => {
        const d = k + 1, n = g.filter((v) => v === d).length;
        return h("button", { class: "pk" + (n >= 9 ? " done" : ""), onclick: () => setDigit(sel, d) }, String(d), h("small", {}, n >= 9 ? "✓" : String(9 - n)));
      }),
      h("button", { class: "pk fn" + (noteMode ? " on" : ""), "aria-pressed": String(noteMode), onclick: () => { noteMode = !noteMode; draw(); } }, "✎", h("small", {}, L("not", "notes"))),
      h("button", { class: "pk fn", onclick: () => setDigit(sel, 0) }, "⌫", h("small", {}, L("sil", "erase"))),
    );
  }

  host.on("keydown", (e) => {
    if ((e.target as HTMLElement)?.tagName === "INPUT") return;
    const k = e.key;
    if (/^[1-9]$/.test(k)) { setDigit(sel, Number(k)); e.preventDefault(); }
    else if (k === "0" || k === "Backspace" || k === "Delete") { setDigit(sel, 0); e.preventDefault(); }
    else if (k === "n" || k === "N") { noteMode = !noteMode; draw(); }
    else if (k.startsWith("Arrow")) {
      const r = rowOf(sel), c = colOf(sel);
      sel = k === "ArrowUp" ? ((r + 8) % 9) * 9 + c : k === "ArrowDown" ? ((r + 1) % 9) * 9 + c : k === "ArrowLeft" ? r * 9 + ((c + 8) % 9) : r * 9 + ((c + 1) % 9);
      draw();
      e.preventDefault();
    }
  });
  host.onExit(() => { stopAI(); job?.cancel(); });
  newGame();
}
