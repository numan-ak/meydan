// Table foley: every recipe renders, stays sane, and matches acoustic facts about the real object.
import { describe, expect, it } from "vitest";
import { TABLE_FX, Tape, rng, strike, type Def } from "../src/core/foley-table";
import { loudNorm } from "../src/core/soundkit";

const SR = 48000;
const render = (d: Def, v = 0) => loudNorm(d.s[v](SR), d.loud, SR);
const all = Object.values(TABLE_FX).flatMap((g) => Object.entries(g));
const get = (name: string) => all.find(([n]) => n === name)![1];

function spectrum(x: Float32Array, from = 0, len = 1 << 14): { f: number; m: number }[] {
  const N = len, re = new Float64Array(N), im = new Float64Array(N);
  const n = Math.min(N, x.length - from);
  for (let i = 0; i < n; i++) re[i] = x[from + i] * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n));
  for (let i = 1, j = 0; i < N; i++) {
    let b = N >> 1;
    for (; j & b; b >>= 1) j ^= b;
    j ^= b;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let l = 2; l <= N; l <<= 1) {
    const a = (-2 * Math.PI) / l;
    for (let i = 0; i < N; i += l) for (let k = 0; k < l / 2; k++) {
      const c = Math.cos(a * k), s = Math.sin(a * k), p = i + k + l / 2;
      const xr = re[p] * c - im[p] * s, xi = re[p] * s + im[p] * c;
      re[p] = re[i + k] - xr; im[p] = im[i + k] - xi; re[i + k] += xr; im[i + k] += xi;
    }
  }
  return Array.from({ length: N / 2 }, (_, k) => ({ f: (k * SR) / N, m: re[k] ** 2 + im[k] ** 2 }));
}
const centroid = (x: Float32Array, from = 0, len?: number) => {
  let a = 0, b = 0;
  for (const { f, m } of spectrum(x, from, len)) { a += f * m; b += m; }
  return a / b;
};
const peakAt = (x: Float32Array) => { let p = 0, i0 = 0; x.forEach((v, i) => { if (Math.abs(v) > p) { p = Math.abs(v); i0 = i; } }); return { p, t: i0 / SR }; };
/** times (s) where the 2 ms envelope jumps well above what came just before: the onsets of hits */
function onsets(x: Float32Array, thr = 0.15): number[] {
  const w = Math.round(0.002 * SR), env: number[] = [];
  for (let i = 0; i + w < x.length; i += w) { let m = 0; for (let j = i; j < i + w; j++) m = Math.max(m, Math.abs(x[j])); env.push(m); }
  const top = Math.max(...env), out: number[] = [];
  for (let k = 2; k < env.length; k++) if (env[k] > thr * top && env[k] > 2.2 * Math.max(env[k - 1], env[k - 2])) out.push((k * w) / SR);
  return out;
}

describe("table foley", () => {
  it("every variant renders finite audio of a sensible length and never clips", () => {
    for (const [name, d] of all) {
      for (let v = 0; v < d.s.length; v++) {
        const x = render(d, v);
        expect(x.every(Number.isFinite), name).toBe(true);
        expect(x.length / SR, name).toBeGreaterThan(0.05);
        expect(x.length / SR, name).toBeLessThan(4.5);
        expect(peakAt(x).p, name).toBeLessThanOrEqual(0.9);
        expect(Math.abs(x[x.length - 1]), name + " ends in silence").toBeLessThan(1e-3);
      }
    }
  });

  it("variants differ (no machine-gun repeats)", () => {
    for (const [name, d] of all) if (d.s.length > 1) {
      const a = d.s[0](SR), b = d.s[1](SR);
      let diff = 0;
      for (let i = 0; i < Math.min(a.length, b.length); i++) diff += Math.abs(a[i] - b[i]);
      expect(diff, name).toBeGreaterThan(0.01);
    }
  });

  it("contact time shapes the spectrum: felt thocks, hard contact clacks", () => {
    const hit = (tc: number) => { const tp = new Tape(SR, 0.1, rng(3)); strike(tp, 0, [[900, 1, 0.03], [2600, 1, 0.03], [5200, 1, 0.03]], 1, tc, 0); return tp.d; };
    expect(centroid(hit(0.0015))).toBeLessThan(centroid(hit(0.0001)) * 0.7);
  });

  it("materials sit where the real objects do", () => {
    const c = (n: string) => centroid(render(get(n)), Math.max(0, Math.round((peakAt(render(get(n))).t - 0.003) * SR)), 4096);
    // felt-based weighted chess pieces are the darkest knock; flat dama discs and tavla checkers are brighter
    expect(c("ch.setM")).toBeLessThan(700);
    expect(c("dm.move")).toBeGreaterThan(c("ch.setM"));
    expect(c("tv.move")).toBeGreaterThan(c("ch.setM"));
    // a bakelite tile on a wooden rack clacks high; set down on the cloth it is duller
    expect(c("ok.rack")).toBeGreaterThan(1200);
    expect(c("ok.discard")).toBeLessThan(c("ok.rack"));
    // glass beads on beads clink far above a bead on bare wood
    expect(c("mg.drop2")).toBeGreaterThan(3000);
    expect(c("mg.drop2")).toBeGreaterThan(c("mg.drop0") * 2);
    // card edges in a riffle and pencil graphite are bright hiss; an eraser is lower
    expect(centroid(render(get("bt.shuffle")))).toBeGreaterThan(3000);
    expect(centroid(render(get("sd.d8")))).toBeGreaterThan(3000);
    expect(centroid(render(get("sd.erase")))).toBeLessThan(centroid(render(get("sd.d8"))));
    // the distant gun is a low boom
    expect(centroid(render(get("am.fire")))).toBeLessThan(600);
  });

  it("heavier chess pieces sound lower", () => {
    const c = (n: string) => centroid(render(get(n)), 0, 4096);
    expect(c("ch.setH")).toBeLessThan(c("ch.setL"));
  });

  it("Connect Four lands when the disc animation does, later for deeper rows", () => {
    for (const row of [0, 1, 2, 3, 4, 5]) {
      const x = render(get(`c4.drop${row}`)), land = 0.18 + 0.06 * (row + 1);
      expect(onsets(x, 0.2).some((t) => Math.abs(t - land) < 0.01), `row ${row}`).toBe(true);
      if (row >= 2) expect(Math.abs(peakAt(x).t - land), `row ${row}`).toBeLessThan(0.01);
    }
  });

  it("a thrown die bounces with shrinking gaps, and the dice settle within a second", () => {
    const x = render(get("tv.dice"));
    const on = onsets(x, 0.08).filter((t) => t > 0.22);
    expect(on.length).toBeGreaterThanOrEqual(3);
    expect(x.length / SR).toBeLessThan(1.5);
  });

  it("the riffle is many separate clicks, not a smooth hiss", () => {
    expect(onsets(render(get("bt.shuffle")), 0.1).length).toBeGreaterThan(20);
  });

  it("a shell lands after its whistle", () => {
    for (const n of ["am.miss", "am.hit"]) expect(peakAt(render(get(n))).t).toBeGreaterThan(0.55);
  });

  it("many sounds at once stay under full scale at their playback levels", () => {
    const names = ["ok.rack", "bt.play", "tv.dice", "ch.capture", "dm.hop", "mg.pour3", "c4.drop5", "kl.key", "mn.dig", "bk.wall"];
    const bufs = names.map((n) => render(get(n)));
    const sum = new Float32Array(Math.max(...bufs.map((b) => b.length)));
    for (const b of bufs) for (let i = 0; i < b.length; i++) sum[i] += b[i] * 0.6 * 0.8; // play level × master volume
    const rms = Math.sqrt(sum.reduce((a, v) => a + v * v, 0) / sum.length);
    expect(rms).toBeLessThan(0.2);
  });
});
