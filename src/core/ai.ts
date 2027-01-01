// Runs heavy AI searches in a Web Worker so the page never freezes.
// A search can stream progress (depth reached, visit counts...) before it finishes.
type Pending = { resolve: (v: unknown) => void; reject: (e: unknown) => void; progress?: (d: unknown) => void; task: string; data: unknown };

let worker: Worker | null = null;
/** Set when the worker can't start (e.g. a WebView that refuses module workers): searches then run on the page. */
let broken = false;
let seq = 0;
const pending = new Map<number, Pending>();

function spawn(): Worker {
  const w = new Worker(new URL("../ai.worker.ts", import.meta.url), { type: "module" });
  w.onmessage = (e: MessageEvent<{ id: number; type: "progress" | "done" | "error"; data: unknown }>) => {
    const p = pending.get(e.data.id);
    if (!p) return;
    if (e.data.type === "progress") p.progress?.(e.data.data);
    else {
      pending.delete(e.data.id);
      if (e.data.type === "done") p.resolve(e.data.data);
      else p.reject(e.data.data);
    }
  };
  // If the worker script fails to load, nothing would ever answer: fall back to running on the page.
  w.onerror = (ev) => {
    ev.preventDefault?.();
    broken = true;
    worker = null;
    const jobs = [...pending.entries()];
    pending.clear();
    console.warn("Meydan: AI worker unavailable, running searches on the page");
    // Searches already asked for are run here instead, so nobody waits forever.
    for (const [, p] of jobs) runHere(p.task, p.data, p.progress).then(p.resolve, p.reject);
  };
  return w;
}

/** Runs a task on the main thread (slower, blocks while it runs) when the worker is unavailable. */
async function runHere(task: string, data: unknown, progress?: (d: unknown) => void): Promise<unknown> {
  const { handlers } = await import("../games/handlers");
  const fn = handlers[task];
  if (!fn) throw new Error("unknown task " + task);
  return fn(data, (d: unknown) => progress?.(d));
}

export interface Job<T> { promise: Promise<T>; cancel: () => void }

export function think<T>(task: string, data: unknown, progress?: (d: any) => void): Job<T> {
  if (broken || typeof Worker === "undefined") {
    let dead = false;
    const promise = new Promise<T>((resolve, reject) => {
      setTimeout(() => { if (!dead) runHere(task, data, progress).then((v) => (dead ? reject(new Error("cancelled")) : resolve(v as T)), reject); }, 0);
    });
    return { promise, cancel: () => { dead = true; } };
  }
  try { worker ??= spawn(); } catch { broken = true; return think<T>(task, data, progress); }
  const id = ++seq;
  const promise = new Promise<T>((resolve, reject) => {
    pending.set(id, { resolve: resolve as (v: unknown) => void, reject, progress, task, data });
    worker!.postMessage({ id, task, data });
  });
  return {
    promise,
    cancel: () => {
      if (!pending.has(id)) return;
      pending.get(id)!.reject(new Error("cancelled"));
      pending.delete(id);
      // Stop a long search immediately by restarting the worker.
      worker?.terminate();
      worker = null;
      for (const [k, p] of pending) { p.reject(new Error("cancelled")); pending.delete(k); }
    },
  };
}
