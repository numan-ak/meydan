/* Meydan app shell: connects the web arcade to the phone. build-www.mjs loads it before the game bundle,
   only in the App Store / Google Play builds (it does nothing in a browser).
   - haptics: the games' navigator.vibrate() calls become Taptic / Android haptic feedback
   - pause and resume: when the app goes to the background every game sees document.hidden and a
     visibilitychange event (games pause, sound stops), and gets them back on return
   - Android back button: closes an open dialog, else leaves the game (the same as its ← Meydan button),
     else closes the app from the arcade
   - the screen stays awake while a game is open, and may sleep after three idle minutes
   - share sheet and copied links point at the web version (https://numanak.com/meydan/), so a friend
     without the app can join a room from any browser; app and web play together through the same relay
   - links to websites open in the in-app browser, mail links in the mail app
   - no service worker and no "add to home screen" prompts inside the app
   - a clear notice when an online room is opened without an internet connection
   - splash screen hides as soon as the arcade has drawn
   Screen orientation: src/core/shell.ts calls Capacitor.Plugins.ScreenOrientation.lock() itself. */
(function () {
  var C = window.Capacitor;
  if (!C || !C.isNativePlatform || !C.isNativePlatform()) return;
  var platform = C.getPlatform();
  var WEB = 'https://numanak.com/meydan/';
  window.MEYDAN_APP = platform;
  window.MEYDAN_URL = WEB;
  document.documentElement.classList.add('app', 'app-' + platform);

  function P(name) { try { return (C.Plugins && C.Plugins[name]) || (C.registerPlugin && C.registerPlugin(name)) || null; } catch (e) { return null; } }
  function call(name, method, arg) {
    var p = P(name);
    if (!p || typeof p[method] !== 'function') return Promise.resolve(null);
    try { return Promise.resolve(p[method](arg || {})).catch(function () { return null; }); } catch (e) { return Promise.resolve(null); }
  }
  function listen(name, ev, fn) {
    var p = P(name);
    if (!p || typeof p.addListener !== 'function') return;
    try { Promise.resolve(p.addListener(ev, fn)).catch(function () {}); } catch (e) { /* plugin missing */ }
  }
  var tr = function () {
    try { var l = localStorage.getItem('meydan.lang'); if (l) return l === 'tr'; } catch (e) { /* ignore */ }
    return /^tr/i.test(navigator.language || '');
  };

  /* ---- no service worker, no install prompts ---- */
  try {
    if (navigator.serviceWorker) {
      navigator.serviceWorker.register = function () { return Promise.reject(new Error('no service worker in the app')); };
      navigator.serviceWorker.getRegistrations && navigator.serviceWorker.getRegistrations().then(function (rs) { rs.forEach(function (r) { r.unregister(); }); }).catch(function () {});
    }
  } catch (e) { /* ignore */ }
  try {
    localStorage.setItem('appkit.install.dismissed', String(Date.now() + 1e12));
    localStorage.setItem('welcome.meydan', '1');
  } catch (e) { /* ignore */ }

  /* ---- full screen ---- */
  call('StatusBar', 'hide');

  /* ---- haptics ---- */
  var lastTap = 0;
  function bump(ms) {
    var style = ms <= 12 ? 'LIGHT' : ms <= 45 ? 'MEDIUM' : 'HEAVY';
    call('Haptics', 'impact', { style: style });
  }
  navigator.vibrate = function (pattern) {
    if (hidden) return false;
    if (typeof pattern === 'number' || typeof pattern === 'string') {
      var ms = Number(pattern) || 0;
      if (ms <= 0) return true;
      var now = Date.now();
      if (ms <= 10 && now - lastTap < 45) return true; // taps on held buttons: one bump is enough
      lastTap = now;
      bump(ms);
      return true;
    }
    if (pattern && pattern.length) {
      var t = 0;
      for (var i = 0; i < pattern.length && i < 8; i++) {
        var v = Number(pattern[i]) || 0;
        if (i % 2 === 0 && v > 0) { (function (v) { setTimeout(function () { bump(v); }, t); })(v); }
        t += v;
      }
    }
    return true;
  };

  /* ---- pause / resume ---- */
  var hidden = false;
  function fakeHidden(on) {
    if (hidden === on) return;
    hidden = on;
    document.dispatchEvent(new Event('visibilitychange'));
    window.dispatchEvent(new Event(on ? 'pagehide' : 'pageshow'));
  }
  try {
    var dp = Document.prototype;
    var hd = Object.getOwnPropertyDescriptor(dp, 'hidden'), vs = Object.getOwnPropertyDescriptor(dp, 'visibilityState');
    if (hd && hd.get) Object.defineProperty(document, 'hidden', { configurable: true, get: function () { return hidden || hd.get.call(document); } });
    if (vs && vs.get) Object.defineProperty(document, 'visibilityState', { configurable: true, get: function () { return hidden ? 'hidden' : vs.get.call(document); } });
  } catch (e) { /* the web view's own events still work */ }
  listen('App', 'pause', function () { fakeHidden(true); awake(false); });
  listen('App', 'resume', function () { fakeHidden(false); call('StatusBar', 'hide'); syncAwake(); });

  /* ---- keep the screen awake in a game (Meydan plugin: ios-extra/MeydanPlugin.swift, android-extra/MeydanPlugin.java) ---- */
  var awakeOn = false, idleTimer = 0, IDLE = 180000;
  function awake(on) {
    if (on === awakeOn) return;
    awakeOn = on;
    call('Meydan', 'keepAwake', { on: on });
  }
  function inGame() { return document.body && document.body.dataset.view === 'game'; }
  function syncAwake() {
    clearTimeout(idleTimer);
    if (!inGame() || hidden) { awake(false); return; }
    awake(true);
    idleTimer = setTimeout(function () { awake(false); }, IDLE);
  }
  ['pointerdown', 'keydown'].forEach(function (t) { window.addEventListener(t, function () { if (inGame()) syncAwake(); }, { passive: true, capture: true }); });
  window.addEventListener('hashchange', function () { setTimeout(syncAwake, 0); setTimeout(netNotice, 0); });

  /* ---- Android back button ---- */
  listen('App', 'backButton', function () {
    var ev = new CustomEvent('meydan:back', { cancelable: true });
    if (!window.dispatchEvent(ev)) return; // a game or sheet handled it
    var dlg = document.querySelector('dialog[open]');
    if (dlg) { try { dlg.close(); } catch (e) { dlg.removeAttribute('open'); } return; }
    if (inGame()) {
      var btn = document.querySelector('.g-top .back');
      if (btn) btn.click(); else location.hash = '#/';
      return;
    }
    if (location.hash && location.hash !== '#/' && location.hash !== '#') { location.hash = '#/'; return; }
    call('App', 'exitApp');
  });

  /* ---- links: the web version for anything shared, the in-app browser for websites ---- */
  var localBase = location.href.split('#')[0].replace(/index\.html$/, '');
  function toWeb(s) {
    if (typeof s !== 'string') return s;
    return s.split(localBase + 'index.html').join(WEB).split(localBase).join(WEB);
  }
  var share0 = navigator.share ? navigator.share.bind(navigator) : null;
  navigator.share = function (data) {
    data = data || {};
    var text = toWeb(data.text || ''), url = data.url ? toWeb(String(data.url)) : undefined;
    var p = P('Share');
    if (p && p.share) {
      return Promise.resolve(p.share({ title: data.title || 'Meydan', text: text, url: url, dialogTitle: data.title || 'Meydan' })).then(function () {}, function (e) {
        var m = String((e && (e.message || e.errorMessage)) || '');
        var err = new Error(m || 'cancelled'); err.name = 'AbortError'; throw err;
      });
    }
    if (share0) return share0({ title: data.title, text: text, url: url });
    return Promise.reject(new Error('share unavailable'));
  };
  navigator.canShare = function (data) { return !(data && data.files); };
  try {
    var cb = navigator.clipboard;
    if (cb && cb.writeText) {
      var write0 = cb.writeText.bind(cb);
      cb.writeText = function (s) { return write0(toWeb(String(s))); };
    }
  } catch (e) { /* ignore */ }

  function route(url) {
    // the privacy and support pages are bundled: open the local copy, it works offline
    var m = /^https:\/\/numanak\.com\/meydan\/(gizlilik|kurallar)\.html(#.*)?$/.exec(url);
    if (m) { location.href = './' + m[1] + '.html' + (m[2] || ''); return true; }
    if (/^https?:/i.test(url) && url.indexOf(localBase) !== 0) { call('Browser', 'open', { url: url, presentationStyle: 'popover' }); return true; }
    if (/^(mailto|tel|sms):/i.test(url)) { location.href = url; return true; }
    return false;
  }
  document.addEventListener('click', function (e) {
    var a = e.target && e.target.closest && e.target.closest('a[href]');
    if (!a) return;
    var href = a.getAttribute('href') || '';
    if (/^(https?|mailto|tel|sms):/i.test(href) && route(a.href)) e.preventDefault();
  }, true);
  var open0 = window.open;
  window.open = function (url) {
    if (url && route(String(url))) return null;
    return open0 ? open0.apply(window, arguments) : null;
  };

  /* ---- offline: online rooms need the internet, everything else does not ---- */
  var note = null, netPoll = 0;
  var ROOM_UI = '.vs-code, .vs-p .spin, .vs-who, .pt-seats, .race-strip:not([hidden]), .fr-join';
  function wantsNet() {
    if (/[?&](mod=yeni|oda=)/.test(location.hash || '')) return true;
    var els = document.querySelectorAll(ROOM_UI);
    for (var i = 0; i < els.length; i++) if (els[i].getClientRects().length) return true;
    return false;
  }
  function netNotice() {
    var off = navigator.onLine === false;
    // while offline, look every 1.5 s whether a room screen is showing (cheap; nothing runs when online)
    if (off && !netPoll) netPoll = setInterval(netNotice, 1500);
    if (!off && netPoll) { clearInterval(netPoll); netPoll = 0; }
    var show = off && !hidden && wantsNet();
    if (!show) { if (note) { note.remove(); note = null; } return; }
    if (!note) {
      note = document.createElement('div');
      note.className = 'app-net';
      note.setAttribute('role', 'alert');
      note.style.cssText = 'position:fixed;left:50%;transform:translateX(-50%);bottom:calc(14px + env(safe-area-inset-bottom));z-index:2147483000;width:max-content;max-width:min(92vw,460px);padding:12px 16px;border-radius:14px;background:#1b1f2a;color:#f3efe6;border:1px solid rgba(255,181,71,.55);box-shadow:0 10px 30px rgba(0,0,0,.5);font:500 14px/1.4 system-ui,-apple-system,Roboto,sans-serif;text-align:center;pointer-events:none';
      document.body.appendChild(note);
    }
    var t = tr()
      ? 'İnternet bağlantısı yok. Online odalar için bağlantı gerekir; yapay zekâya karşı ve aynı cihazda oyunlar internetsiz çalışır.'
      : 'No internet connection. Online rooms need one; games against the AI and on one device work offline.';
    if (note.textContent !== t) note.textContent = t;
  }
  window.addEventListener('online', netNotice);
  window.addEventListener('offline', netNotice);

  /* ---- privacy policy reachable from inside the app (App Store guideline 5.1.1), if the arcade has no link yet ---- */
  function privacyLink() {
    if (document.querySelector('a[href*="gizlilik"]')) return;
    var nav = document.querySelector('.hub footer nav, footer nav');
    if (!nav) return;
    var a = document.createElement('a');
    a.href = './gizlilik.html' + (tr() ? '' : '#en');
    a.textContent = tr() ? 'Gizlilik' : 'Privacy';
    nav.appendChild(a);
  }

  /* ---- start ---- */
  var splashDone = false;
  function ready() {
    privacyLink();
    netNotice();
    if (!splashDone && document.getElementById('app') && document.getElementById('app').childElementCount) {
      splashDone = true;
      requestAnimationFrame(function () { call('SplashScreen', 'hide', { fadeOutDuration: 250 }); });
    }
  }
  function boot() {
    var app = document.getElementById('app');
    if (app && window.MutationObserver) new MutationObserver(function () { ready(); }).observe(app, { childList: true, subtree: false });
    // the arcade marks <body data-view="hub|game">: follow it even when the address changes without a hashchange
    if (window.MutationObserver) new MutationObserver(function () { syncAwake(); netNotice(); }).observe(document.body, { attributes: true, attributeFilter: ['data-view'] });
    ready();
    syncAwake();
    setTimeout(function () { if (!splashDone) { splashDone = true; call('SplashScreen', 'hide'); } }, 4000);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
