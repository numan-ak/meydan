// Training: a guided minute that teaches the controls, one drill at a time on an empty pitch. Each drill lines
// a few players up, scripts the extras and says when it's done (from what the pilot last did). Pure, no DOM.
import { N, PL, PW, RUN, dist, type Player, type World } from "./engine";
import type { Did, Pilot } from "./pilot";

export interface Drill {
  id: string;
  /** the goal of the drill, TR and EN; the touch and keyboard hints */
  title: [string, string]; touch: [string, string]; keys: [string, string];
  /** which players take part (the rest wait at the side); the first is yours */
  cast: number[];
  /** lines them up */
  setup(w: World): void;
  /** scripts the extras every tick (t: seconds into the drill) */
  drive?(w: World, t: number): void;
  /** bots (the keeper) that play for real */
  bots?: number[];
  /** a spot to run to, drawn on the grass */
  mark?: [number, number];
  /** done? */
  done(w: World, pl: Pilot, t: number, since: number): boolean;
}

const put = (p: Player, x: number, y: number, fx = 1, fy = 0) => { p.x = x; p.y = y; p.vx = p.vy = 0; p.mx = p.my = 0; p.fx = fx; p.fy = fy; p.state = "run"; p.st = 0; p.cd = 0; p.stam = 1; p.spr = false; };
const giveBall = (w: World, p: Player) => { const b = w.ball; Object.assign(b, { x: p.x + p.fx * 0.9, y: p.y + p.fy * 0.9, z: 0, vx: 0, vy: 0, vz: 0, owner: p.id, last: p.id, lastTeam: p.team }); };
const freeBall = (w: World, x: number, y: number) => Object.assign(w.ball, { x, y, z: 0, vx: 0, vy: 0, vz: 0, owner: -1, last: -1, lastTeam: -1 });
const did = (pl: Pilot, since: number, ...what: Did[]) => pl.didT >= since && what.includes(pl.did);

/** Everyone not in the drill waits along the near touchline at the left end, out of the way. */
export function park(w: World, cast: number[]): void {
  let k = 0;
  for (const p of w.players) {
    if (cast.includes(p.id)) continue;
    put(p, 1.2 + k * 1.3, PW - 0.9, 0, -1);
    k++;
  }
}

const ME = 3; // your player: the number 8
export const DRILLS: Drill[] = [
  {
    id: "run", cast: [ME],
    title: ["Koş: işaretli noktaya git", "Run to the marker"],
    touch: ["Sol başparmak: ekranın solunda sürükle", "Left thumb: drag on the left of the screen"],
    keys: ["Ok tuşları ya da WASD", "Arrow keys or WASD"],
    mark: [30, 8],
    setup(w) { put(w.players[ME], 20, 15); freeBall(w, 8, 4); },
    done(w) { const p = w.players[ME]; return dist(p.x, p.y, 30, 8) < 1.8; },
  },
  {
    id: "sprint", cast: [ME],
    title: ["Depar at (dayanıklılığın azalır)", "Sprint (it drains your stamina)"],
    touch: ["Çubuğu sonuna kadar it", "Push the stick all the way"],
    keys: ["Shift'i basılı tut", "Hold Shift"],
    setup(w) { put(w.players[ME], 14, 15); freeBall(w, 8, 4); },
    done(w) { const p = w.players[ME]; return p.spr && Math.hypot(p.vx, p.vy) > RUN * 1.05 && p.stam < 0.93; },
  },
  {
    id: "pass", cast: [ME, 4],
    title: ["Takım arkadaşına pas ver", "Pass to your teammate"],
    touch: ["PAS'a dokun (çubuk yönü seçer)", "Tap PASS (the stick picks who)"],
    keys: ["J (yön tuşuyla hedef seç)", "J (aim with the arrows)"],
    setup(w) { const p = w.players[ME]; put(p, 20, 15); put(w.players[4], 31, 12, -1, 0); giveBall(w, p); },
    drive(w) { const q = w.players[4]; if (w.ball.owner === q.id) { q.mx = q.my = 0; } },
    done(_w, pl, _t, since) { return did(pl, since, "pass", "through"); },
  },
  {
    id: "through", cast: [ME, 4],
    title: ["Ara pası: koşunun önüne at", "Through ball: into his run"],
    touch: ["PAS'ı basılı tut, sonra bırak", "Hold PASS, then let go"],
    keys: ["J'yi basılı tut, bırak", "Hold J, let go"],
    setup(w) { const p = w.players[ME]; put(p, 18, 17); put(w.players[4], 24, 8); giveBall(w, p); },
    drive(w, t) { const q = w.players[4]; if (w.ball.owner !== q.id && t > 0.4 && q.x < PL - 8) { q.mx = 0.75; q.my = 0; } else { q.mx = q.my = 0; } },
    done(_w, pl, _t, since) { return did(pl, since, "through"); },
  },
  {
    id: "lob", cast: [ME, 4, N + 2],
    title: ["Havadan pas: rakibin üstünden", "Lofted pass: over the defender"],
    touch: ["HAVADAN'a dokun", "Tap LOB"],
    keys: ["I", "I"],
    setup(w) { const p = w.players[ME]; put(p, 16, 15); put(w.players[N + 2], 22, 15, -1, 0); put(w.players[4], 31, 15, -1, 0); giveBall(w, p); },
    done(_w, pl, _t, since) { return did(pl, since, "lob", "cross"); },
  },
  {
    id: "cross", cast: [ME, 4, N, N + 1],
    title: ["Kanattan orta, kafayla bitir", "Cross from the wing, head it in"],
    touch: ["Kanatta HAVADAN: orta", "On the wing, LOB crosses"],
    keys: ["Kanatta I: orta", "On the wing, I crosses"],
    setup(w) { const p = w.players[ME]; put(p, 38, 3.5, 1, 0.3); put(w.players[4], 40, 17, 1, 0); put(w.players[N + 1], 41, 21, -1, 0); put(w.players[N], PL - 0.6, 15, -1, 0); giveBall(w, p); },
    drive(w, t) { const q = w.players[4]; if (w.ball.owner < 0 && t > 0.2 && w.pass.to === q.id) { q.mx = 0.6; q.my = -0.15; } },
    bots: [N],
    done(_w, pl, _t, since) { return did(pl, since, "cross"); },
  },
  {
    id: "shot", cast: [ME, N],
    title: ["Şut: güç için basılı tut", "Shoot: hold for power"],
    touch: ["ŞUT'u basılı tut, bırak", "Hold SHOOT, let go"],
    keys: ["K'yi basılı tut, bırak", "Hold K, let go"],
    setup(w) { const p = w.players[ME]; put(p, 34, 13); put(w.players[N], PL - 0.6, 15, -1, 0); giveBall(w, p); },
    bots: [N],
    done(_w, pl, _t, since) { return did(pl, since, "shot", "chip"); },
  },
  {
    id: "chip", cast: [ME, N],
    title: ["Aşırtma: kaleci çıkınca", "Chip the keeper when he comes out"],
    touch: ["ŞUT'a hafifçe dokun", "Just tap SHOOT"],
    keys: ["K'ye hafifçe dokun", "Just tap K"],
    setup(w) { const p = w.players[ME]; put(p, 33, 15); put(w.players[N], PL - 5.5, 15, -1, 0); giveBall(w, p); },
    drive(w) { const k = w.players[N]; if (w.ball.owner === ME) { k.x = Math.min(k.x, PL - 4.5); k.mx = k.my = 0; } },
    done(_w, pl, _t, since) { return did(pl, since, "chip"); },
  },
  {
    id: "tackle", cast: [ME, N + 4],
    title: ["Topu kap", "Win the ball back"],
    touch: ["Topsuzken PAS: müdahale · ŞUT: kayarak", "Without the ball PASS tackles · SHOOT slides"],
    keys: ["Topsuzken J: müdahale · K: kayarak", "Without the ball J tackles · K slides"],
    setup(w) { const o = w.players[N + 4]; put(w.players[ME], 20, 15); put(o, 30, 15, -1, 0); giveBall(w, o); },
    drive(w) {
      const o = w.players[N + 4];
      if (w.ball.owner === o.id) { o.speedK = 0.7; o.mx = -0.7; o.my = Math.sin(w.time * 1.3) * 0.45; if (o.x < 8) { put(o, 30, 15, -1, 0); giveBall(w, o); } }
      else { o.mx = o.my = 0; }
    },
    done(w) { const b = w.ball; return b.owner >= 0 && w.players[b.owner].team === 0; },
  },
];
