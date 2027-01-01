// Playing with a friend over the internet, with no game server.
//
// Both browsers talk through a public MQTT broker over a WebSocket (HiveMQ first, then EMQX). The one who
// opens the room is the host; the friend joins with a five-letter code or a link. Each move travels as a
// numbered message and both sides keep the full list, so a dropped message or a reloaded page is repaired by
// asking the other side for the list again. With "?yerel" in the address the same messages go through a
// BroadcastChannel between tabs instead, which the tests use.

const BROKERS = ["wss://broker.hivemq.com:8884/mqtt", "wss://broker.emqx.io:8084/mqtt"];
export const ROOT = "meydan/v1/";
const SAVE = "meydan.room";

export type Seat = 0 | 1;
export interface Bus { sub(topic: string, cb: (o: any) => void): void; pub(topic: string, o: unknown): void; onUp(f: () => void): void; close(): void }

// ---------------------------------------------------------------- a tiny MQTT 3.1.1 client (QoS 0)
export function mqttBus(): Bus {
  const me = "my" + Math.random().toString(36).slice(2, 10);
  const enc = new TextEncoder(), dec = new TextDecoder();
  let ws: WebSocket | null = null, bi = 0, buf = new Uint8Array(0), ping = 0, up = false, dead = false, pid = 1;
  const subs: { f: string; cb: (o: any) => void }[] = [], queue: [string, unknown][] = [], ups: (() => void)[] = [];
  const str = (t: string) => { const b = enc.encode(t); return [b.length >> 8, b.length & 255, ...b]; };
  const len = (n: number) => { const o: number[] = []; do { let d = n % 128; n = Math.floor(n / 128); if (n > 0) d |= 128; o.push(d); } while (n > 0); return o; };
  const pkt = (hd: number, body: number[]) => new Uint8Array([hd, ...len(body.length), ...body]);
  const raw = (u: Uint8Array) => { if (ws && ws.readyState === 1) ws.send(u as Uint8Array<ArrayBuffer>); };
  const subscribe = (f: string) => { raw(pkt(0x82, [(pid >> 8) & 255, pid & 255, ...str(f), 0])); pid = (pid % 65000) + 1; };
  function connect() {
    if (dead) return;
    try { ws = new WebSocket(BROKERS[bi % BROKERS.length], "mqtt"); } catch { bi++; setTimeout(connect, 800); return; }
    ws.binaryType = "arraybuffer";
    let opened = false;
    const t = setTimeout(() => { if (!opened) try { ws?.close(); } catch { /* ignore */ } }, 6000);
    ws.onopen = () => { opened = true; clearTimeout(t); raw(pkt(0x10, [...str("MQTT"), 4, 2, 0, 60, ...str(me)])); };
    ws.onmessage = (e) => { const d = new Uint8Array(e.data as ArrayBuffer), nb = new Uint8Array(buf.length + d.length); nb.set(buf); nb.set(d, buf.length); buf = nb; parse(); };
    ws.onclose = () => { clearInterval(ping); up = false; if (dead) return; bi++; setTimeout(connect, opened ? 600 : 250); };
    ws.onerror = () => {};
  }
  function parse() {
    for (;;) {
      if (buf.length < 2) return;
      let m = 1, v = 0, i = 1, b: number;
      do { if (i >= buf.length) return; b = buf[i++]; v += (b & 127) * m; m *= 128; } while (b & 128);
      if (buf.length < i + v) return;
      const head = buf[0], type = head >> 4, body = buf.slice(i, i + v);
      buf = buf.slice(i + v);
      if (type === 2) {
        up = true;
        subs.forEach((s) => subscribe(s.f));
        clearInterval(ping);
        ping = window.setInterval(() => raw(new Uint8Array([0xc0, 0])), 25000);
        queue.splice(0).forEach(([tp, o]) => pub(tp, o));
        ups.forEach((f) => f());
      } else if (type === 3) {
        const tl = (body[0] << 8) | body[1], topic = dec.decode(body.slice(2, 2 + tl)), off = 2 + tl + ((head >> 1) & 3 ? 2 : 0);
        let o: unknown = null;
        try { o = JSON.parse(dec.decode(body.slice(off))); } catch { continue; }
        subs.forEach((s) => { if (s.f === topic) s.cb(o); });
      }
    }
  }
  function pub(topic: string, o: unknown) {
    if (!up) { queue.push([topic, o]); return; }
    raw(pkt(0x30, [...str(topic), ...enc.encode(JSON.stringify(o))]));
  }
  connect();
  return {
    sub: (f, cb) => { subs.push({ f, cb }); if (up) subscribe(f); },
    pub,
    onUp: (f) => { ups.push(f); if (up) f(); },
    close: () => { dead = true; clearInterval(ping); try { raw(new Uint8Array([0xe0, 0])); ws?.close(); } catch { /* ignore */ } },
  };
}

export function localBus(): Bus {
  const ch = new BroadcastChannel("meydan-yerel");
  const subs: { f: string; cb: (o: any) => void }[] = [];
  ch.onmessage = (e) => subs.forEach((s) => { if (s.f === e.data.t) s.cb(e.data.o); });
  return { sub: (f, cb) => subs.push({ f, cb }), pub: (t, o) => ch.postMessage({ t, o }), onUp: (f) => setTimeout(f, 0), close: () => ch.close() };
}

/** True when the device says it has no network (rooms can't work then); local test mode never counts as offline. */
export const offline = (): boolean => typeof navigator !== "undefined" && navigator.onLine === false && !isLocalTest();
export const OFFLINE_NOTE = (): string => (document.documentElement.lang === "en" ? "No internet connection. Online rooms need one; everything else works offline." : "İnternet bağlantısı yok. Online odalar için bağlantı gerekiyor; geri kalan her şey çevrimdışı çalışır.");

export const isLocalTest = (): boolean => /[?&]yerel\b/.test(location.search + location.hash);

// ---------------------------------------------------------------- rooms

export interface RoomEvents {
  /** Both players are here and a game starts (also after a rematch). */
  start(first: Seat): void;
  /** The other player made a move. */
  move(d: unknown): void;
  /** The whole game so far, to replay from the start (after a reload or lost messages). */
  sync(first: Seat, log: unknown[]): void;
  /** The other player came back or dropped out. */
  peer(online: boolean, left?: boolean): void;
  /** The room is full or does not answer. */
  fail(reason: "full" | "nohost"): void;
}

export interface Room {
  readonly code: string;
  readonly seat: Seat;
  readonly connected: boolean;
  readonly link: string;
  /** Sends this player's move. */
  send(d: unknown): void;
  /** Starts a new game with the colours swapped. */
  rematch(): void;
  leave(): void;
  /** Drops the connection but remembers the room, for a view that is about to be rebuilt. */
  suspend(): void;
}

export const ALPHA = "ABCDEFGHJKMNPQRSTUVWXYZ";
export const newCode = (): string => Array.from({ length: 5 }, () => ALPHA[Math.floor(Math.random() * ALPHA.length)]).join("");
export const cleanCode = (s: string): string => s.toUpperCase().replace(/[^A-Z]/g, "").slice(0, 5);

export function inviteLink(game: string, code: string): string {
  const base = location.href.split("#")[0];
  return `${base}#/${game}?oda=${code}${isLocalTest() ? "&yerel" : ""}`;
}
/** The room code in the address, if the page was opened from an invite link. */
export function codeFromLink(): string {
  const m = /[?&]oda=([A-Za-z]{5})/.exec(location.hash);
  return m ? cleanCode(m[1]) : "";
}
export function forgetLink(): void {
  if (/[?&]oda=/.test(location.hash)) history.replaceState(null, "", location.hash.replace(/[?&]oda=[A-Za-z]+/, "").replace(/\?&/, "?").replace(/\?$/, "") || "#/");
}

interface Saved { game: string; code: string; seat: Seat; id: string }
export function savedRoom(game: string): Saved | null {
  try { const s = JSON.parse(sessionStorage.getItem(SAVE) || "null") as Saved | null; return s && s.game === game ? s : null; } catch { return null; }
}

/** Finds which game an open room with this code is playing (used by the arcade page). */
export function findRoom(code: string, games: string[], ms = 9000): Promise<string | null> {
  return new Promise((done) => {
    const bus = isLocalTest() ? localBus() : mqttBus();
    const id = Math.random().toString(36).slice(2, 10);
    let over = false;
    const finish = (g: string | null) => { if (over) return; over = true; clearInterval(t); clearTimeout(stop); setTimeout(() => bus.close(), 100); done(g); };
    for (const g of games) bus.sub(ROOT + g + "/" + code, (m: any) => { if (m?.t === "here" && m.to === id) finish(g); });
    const ask = () => games.forEach((g) => bus.pub(ROOT + g + "/" + code, { t: "look", f: id }));
    let t = 0;
    bus.onUp(() => { ask(); t = window.setInterval(ask, 2000); });
    const stop = setTimeout(() => finish(null), ms);
  });
}

/** Opens a room as host (no code) or joins one (with a code). */
export function openRoom(game: string, code: string | null, ev: RoomEvents, resume?: Saved): Room {
  const host = resume ? resume.seat === 0 : !code;
  const seat: Seat = host ? 0 : 1;
  const room = resume?.code ?? code ?? newCode();
  const id = resume?.id ?? Math.random().toString(36).slice(2, 10);
  const topic = ROOT + game + "/" + room;
  const bus = isLocalTest() ? localBus() : mqttBus();
  let peer = "", g = 0, first: Seat = 0, log: unknown[] = [], seen = 0, peerOn = false, joined = host, hiTimer = 0, gone = false;
  const pub = (o: Record<string, unknown>) => bus.pub(topic, { ...o, f: id });
  try { sessionStorage.setItem(SAVE, JSON.stringify({ game, code: room, seat, id })); } catch { /* private mode */ }

  const setPeer = (on: boolean) => { if (on !== peerOn) { peerOn = on; ev.peer(on); } };

  const behind = (m: any) => m.g > g || (m.g === g && (m.log?.length ?? m.n ?? 0) > log.length);
  const ahead = (m: any) => m.g < g || (m.g === g && (m.log?.length ?? m.n ?? 0) < log.length);
  const adopt = (m: any) => { g = m.g; first = m.first; log = (m.log ?? []).slice(); log.length ? ev.sync(first, log.slice()) : ev.start(first); };

  bus.sub(topic, (m: any) => {
    if (!m || m.f === id || gone) return;
    if (m.to && m.to !== id) return;
    if (host) {
      // Someone typed this code on the arcade page and asks which game it is; answer only while the seat is free.
      if (m.t === "look") { if (!peer) pub({ t: "here", to: m.f, game }); return; }
      if (m.t === "hi" || (!peer && m.t !== "bye")) {
        if (peer && peer !== m.f) { pub({ t: "full", to: m.f }); return; }
        const fresh = !peer;
        peer = m.f;
        seen = Date.now();
        setPeer(true);
        pub({ t: "ok", to: peer, g, first, log });
        if (fresh && !log.length) ev.start(first);
        if (m.t === "hi") return;
      }
    } else if (m.t === "ok") {
      peer = m.f;
      seen = Date.now();
      setPeer(true);
      if (!joined) { joined = true; adopt(m); }
      else if (behind(m)) adopt(m);
      else if (ahead(m)) pub({ t: "log", g, first, log });
      return;
    } else if (m.t === "full") {
      if (!joined) { clearInterval(hiTimer); gone = true; ev.fail("full"); }
      return;
    }
    if ((!host && !joined) || (peer && m.f !== peer)) return;
    seen = Date.now();
    setPeer(true);
    if (m.t === "mv") {
      if (m.g !== g) { if (m.g > g) pub({ t: "need" }); return; }
      if (m.n === log.length) { log.push(m.d); ev.move(m.d); }
      else if (m.n > log.length) pub({ t: "need" });
    } else if (m.t === "need") pub({ t: "log", g, first, log });
    else if (m.t === "log") { if (behind(m)) adopt(m); }
    else if (m.t === "re") { if (m.g > g) { g = m.g; first = m.first; log = []; ev.start(first); } }
    else if (m.t === "p") { if (behind(m)) pub({ t: "need" }); else if (ahead(m)) pub({ t: "log", g, first, log }); }
    else if (m.t === "bye") { peerOn = false; ev.peer(false, true); }
  });

  bus.onUp(() => {
    if (host) pub({ t: "p", g, n: log.length });
    else {
      const hi = () => pub({ t: "hi" });
      hi();
      clearInterval(hiTimer);
      hiTimer = window.setInterval(() => { if (!joined || !peerOn) hi(); }, 2000);
      if (!resume) setTimeout(() => { if (!joined && !gone) { gone = true; clearInterval(hiTimer); ev.fail("nohost"); } }, 15000);
    }
  });
  const beat = window.setInterval(() => {
    if (gone) return;
    if (peer) pub({ t: "p", g, n: log.length });
    if (peer && Date.now() - seen > 12000) setPeer(false);
  }, 4000);

  return {
    code: room,
    seat,
    get connected() { return peerOn; },
    get link() { return inviteLink(game, room); },
    send(d) { log.push(d); pub({ t: "mv", g, n: log.length - 1, d }); },
    rematch() { g++; first = (1 - first) as Seat; log = []; pub({ t: "re", g, first }); ev.start(first); },
    suspend() { gone = true; clearInterval(beat); clearInterval(hiTimer); bus.close(); },
    leave() {
      gone = true;
      clearInterval(beat); clearInterval(hiTimer);
      try { pub({ t: "bye" }); } catch { /* ignore */ }
      setTimeout(() => bus.close(), 200);
      try { sessionStorage.removeItem(SAVE); } catch { /* ignore */ }
    },
  };
}
