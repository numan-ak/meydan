// Welcome screen: shows people who open the site in a browser how to keep it as an app on their device.
// It never appears inside the installed app, in an iframe, or again after "continue in the browser".
// The device logic is shared by all my projects; the scene, colours and words below belong to this one.
(() => {
  const W = {
    id: "meydan", name: "MEYDAN", icon: "icons/icon-192.png", game: true, quiet: "appkit.install.dismissed",
    tr: ["Salonun kapısı hep açık.","On oyun tek simgede. Tam ekran açılır, internetsiz de oynanır."],
    en: ["The arcade never closes.","Ten games behind one icon. Opens full screen and plays offline too."],
    css: `dialog{--bg:#07060f;--ink:#f2efff;--soft:#b9b3d9;--accent:#22e4ff;--line:rgba(160,140,255,.32);--chip:#17132f;--btn:#22e4ff;--btn-ink:#04121a;--r:12px;--br:26px;--text:system-ui,-apple-system,'Segoe UI',Roboto,sans-serif;--head:system-ui,-apple-system,'Segoe UI',Roboto,sans-serif;--w:800;--ls:-.025em}.name{letter-spacing:.22em;color:#ff7be4}@keyframes on{0%,18%,30%,46%{opacity:.12}10%,24%,38%,60%{opacity:1}}.on,.glow{animation:on 1.100s .5s both}.cab{animation:on .8s both}`,
    scene: (icon) => `<svg viewBox="0 0 600 480" preserveAspectRatio="xMidYMid slice"><defs><linearGradient id="s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffd23f"/><stop offset="1" stop-color="#ff3fd8"/></linearGradient><radialGradient id="c"><stop offset="0" stop-color="#22e4ff" stop-opacity=".55"/><stop offset="1" stop-color="#22e4ff" stop-opacity="0"/></radialGradient></defs><rect x="-600" y="-600" width="1800" height="1700" fill="#07060f"/><circle cx="300" cy="190" r="128" fill="url(#s)" opacity=".85"/><g fill="#07060f"><rect x="160" y="176" width="280" height="3"/><rect x="160" y="193" width="280" height="5"/><rect x="160" y="210" width="280" height="7"/><rect x="160" y="227" width="280" height="9"/><rect x="160" y="244" width="280" height="11"/><rect x="160" y="261" width="280" height="13"/></g><rect x="-600" y="268" width="1800" height="900" fill="#0a0818"/><g stroke="#ff3fd8" stroke-opacity=".55" stroke-width="1.500"><path d="M300 268L-1500 900"/><path d="M300 268L-1350 900"/><path d="M300 268L-1200 900"/><path d="M300 268L-1050 900"/><path d="M300 268L-900 900"/><path d="M300 268L-750 900"/><path d="M300 268L-600 900"/><path d="M300 268L-450 900"/><path d="M300 268L-300 900"/><path d="M300 268L-150 900"/><path d="M300 268L0 900"/><path d="M300 268L150 900"/><path d="M300 268L300 900"/><path d="M300 268L450 900"/><path d="M300 268L600 900"/><path d="M300 268L750 900"/><path d="M300 268L900 900"/><path d="M300 268L1050 900"/><path d="M300 268L1200 900"/><path d="M300 268L1350 900"/><path d="M300 268L1500 900"/><path d="M300 268L1650 900"/><path d="M300 268L1800 900"/><path d="M300 268L1950 900"/><path d="M300 268L2100 900"/><path d="M-600 274H1200"/><path d="M-600 284.2H1200"/><path d="M-600 302.8H1200"/><path d="M-600 329.8H1200"/><path d="M-600 365.2H1200"/><path d="M-600 409H1200"/><path d="M-600 461.20000000000005H1200"/><path d="M-600 521.8H1200"/><path d="M-600 590.8H1200"/><path d="M-600 668.2H1200"/><path d="M-600 754H1200"/><path d="M-600 848.2H1200"/></g><g class="cab" style="animation-delay:0s"><rect x="62" y="208" width="76" height="116" rx="14" fill="#0d0b1c" stroke="#ffd23f" stroke-width="2.500"/><rect x="73" y="221" width="54" height="50" rx="6" fill="#ffd23f" fill-opacity=".14"/><circle cx="88" cy="294" r="6" fill="#ffd23f"/><path d="M106 294h18" stroke="#ffd23f" stroke-width="4" stroke-linecap="round"/></g><g class="cab" style="animation-delay:0.12s"><rect x="146" y="208" width="76" height="116" rx="14" fill="#0d0b1c" stroke="#7dff6a" stroke-width="2.500"/><rect x="157" y="221" width="54" height="50" rx="6" fill="#7dff6a" fill-opacity=".14"/><circle cx="172" cy="294" r="6" fill="#7dff6a"/><path d="M190 294h18" stroke="#7dff6a" stroke-width="4" stroke-linecap="round"/></g><g class="cab" style="animation-delay:0.36s"><rect x="378" y="208" width="76" height="116" rx="14" fill="#0d0b1c" stroke="#ff8a3d" stroke-width="2.500"/><rect x="389" y="221" width="54" height="50" rx="6" fill="#ff8a3d" fill-opacity=".14"/><circle cx="404" cy="294" r="6" fill="#ff8a3d"/><path d="M422 294h18" stroke="#ff8a3d" stroke-width="4" stroke-linecap="round"/></g><g class="cab" style="animation-delay:0.48s"><rect x="462" y="208" width="76" height="116" rx="14" fill="#0d0b1c" stroke="#8b6cff" stroke-width="2.500"/><rect x="473" y="221" width="54" height="50" rx="6" fill="#8b6cff" fill-opacity=".14"/><circle cx="488" cy="294" r="6" fill="#8b6cff"/><path d="M506 294h18" stroke="#8b6cff" stroke-width="4" stroke-linecap="round"/></g><ellipse cx="300" cy="258" rx="190" ry="170" fill="url(#c)" class="glow"/><rect x="236" y="180" width="128" height="164" rx="22" fill="#0d0b1c" stroke="#22e4ff" stroke-width="4"/><g class="ic on"><clipPath id="k"><rect x="253" y="197" width="94" height="94" rx="20"/></clipPath><image href="${icon}" x="253" y="197" width="94" height="94" clip-path="url(#k)"/></g><circle cx="276" cy="318" r="8" fill="#ff3fd8"/><path d="M300 318h36" stroke="#22e4ff" stroke-width="6" stroke-linecap="round"/></svg>`
  };
  const N = navigator, UA = N.userAgent, KEY = 'welcome.' + W.id, force = /[?&]welcome\b/.test(location.search);
  const get = (k) => { try { return localStorage.getItem(k); } catch { return '1'; } }, set = (k, v) => { try { localStorage.setItem(k, v); } catch { /* private window */ } };
  let bip = null; const waiting = [];
  addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); bip = e; waiting.splice(0).forEach((f) => f()); });
  const app = ['standalone', 'fullscreen', 'minimal-ui', 'window-controls-overlay'].some((m) => matchMedia(`(display-mode: ${m})`).matches) || N.standalone === true;
  // Links that point at something inside the site (a shared level, a section) open it straight away.
  if (!force && (app || window.top !== window || get(KEY) || location.hash.length > 1 || N.webdriver || /bot|crawl|spider|slurp|lighthouse|facebookexternalhit|whatsapp|preview/i.test(UA) || !/^https?:/.test(location.protocol))) return;

  const ios = /iPhone|iPad|iPod/.test(UA) || (/Macintosh/.test(UA) && N.maxTouchPoints > 1), android = /Android/.test(UA), mac = /Macintosh/.test(UA) && !ios, win = /Windows/.test(UA);
  // Desktop visitors and people arriving from my portfolio go straight to the project; ?welcome still opens this screen.
  if (!force && (!(ios || android) || /^https?:\/\/(www\.)?(numanak\.com|numan-ak\.github\.io)\//.test(document.referrer))) return;
  const firefox = /Firefox\//.test(UA), safari = /Safari\//.test(UA) && !/Chrom|CriOS|FxiOS|Edg|OPR/.test(UA);
  const inApp = (ios || android) && (/Instagram|FBAN|FBAV|FB_IAB|Line\/|Twitter|TikTok|musical_ly|Snapchat|LinkedInApp|GSA\//.test(UA) || (android && /; wv\)/.test(UA)));
  const place = ios || android ? 'home' : mac ? 'dock' : 'desk';
  let steps = !('BeforeInstallPromptEvent' in window) || inApp, done = false;
  const T = {
    tr: {
      go: { home: 'Ana ekrana ekle', dock: 'Mac’ine yükle', desk: win ? 'Bilgisayarına yükle' : 'Cihazına yükle' }, copy: 'Adresi kopyala', copied: 'Kopyalandı', skip: W.game ? 'Tarayıcıda oyna' : 'Tarayıcıda devam et', done: 'Eklendi. Artık kendi simgesinden açabilirsin.',
      ios: [['share', 'Paylaş düğmesine dokun', safari ? 'Görünmüyorsa önce üç noktaya dokun' : 'Adres çubuğunda ya da menüde'], ['add', 'Ana Ekrana Ekle’yi seç'], ['ok', 'Ekle’ye dokun, oradan aç']],
      android: [['dots', 'Tarayıcının menüsünü aç', 'Çoğunda üç nokta'], ['add', 'Ana ekrana ekle’yi seç', 'Uygulamayı yükle de yazabilir'], ['ok', 'Onayla, oradan aç']],
      safari: [['share', 'Paylaş düğmesine tıkla', 'Ya da üstten Dosya menüsünü aç'], ['add', 'Dock’a Ekle’yi seç', 'macOS Sonoma ve sonrasında var'], ['ok', 'Ekle’ye tıkla, Dock’tan aç']],
      chrome: [['down', 'Adres çubuğunun sağındaki yükleme simgesine tıkla'], ['ok', 'Yükle’ye bas'], ['add', mac ? 'Dock’taki simgeye sağ tıkla, Dock’ta Tut’u seç' : win ? 'Sorunca görev çubuğuna sabitle' : 'Uygulamalarından aç']],
      firefox: [['out', mac ? 'Sayfayı Safari ya da Chrome’da aç' : 'Sayfayı Edge ya da Chrome’da aç'], [mac ? 'add' : 'down', mac ? 'Paylaş menüsünden Dock’a Ekle’yi seç' : 'Adres çubuğundaki yükleme simgesine tıkla']],
      inapp: [['dots', 'Köşedeki üç noktaya dokun'], ['out', ios ? 'Tarayıcıda aç’ı seç' : 'Chrome’da aç’ı seç', 'Ya da adresi kopyalayıp tarayıcına yapıştır']]
    },
    en: {
      go: { home: 'Add to home screen', dock: 'Install on your Mac', desk: win ? 'Install on your PC' : 'Install on this device' }, copy: 'Copy the address', copied: 'Copied', skip: W.game ? 'Play in the browser' : 'Continue in the browser', done: 'Added. Open it from its own icon from now on.',
      ios: [['share', 'Tap the Share button', safari ? 'If it is hidden, tap the three dots first' : 'In the address bar or the menu'], ['add', 'Choose Add to Home Screen'], ['ok', 'Tap Add, then open it from there']],
      android: [['dots', 'Open the browser menu', 'Usually three dots'], ['add', 'Choose Add to home screen', 'It may say Install app'], ['ok', 'Confirm, then open it from there']],
      safari: [['share', 'Click the Share button', 'Or open the File menu at the top'], ['add', 'Choose Add to Dock', 'On macOS Sonoma and later'], ['ok', 'Click Add, then open it from the Dock']],
      chrome: [['down', 'Click the install icon at the right of the address bar'], ['ok', 'Press Install'], ['add', mac ? 'Right click its Dock icon and choose Keep in Dock' : win ? 'Pin it to the taskbar when asked' : 'Open it from your apps']],
      firefox: [['out', mac ? 'Open this page in Safari or Chrome' : 'Open this page in Edge or Chrome'], [mac ? 'add' : 'down', mac ? 'Choose Add to Dock from the Share menu' : 'Click the install icon in the address bar']],
      inapp: [['dots', 'Tap the three dots in the corner'], ['out', ios ? 'Choose Open in browser' : 'Choose Open in Chrome', 'Or copy the address and paste it into your browser']]
    }
  };
  const route = inApp ? 'inapp' : ios ? 'ios' : android ? 'android' : mac && safari ? 'safari' : firefox ? 'firefox' : 'chrome';
  const I = { share: 'M12 14.5V3M8 6.500 12 3l4 3.500M7.500 10H5v11h14V10h-2.500', add: 'M4.500 4.500h15v15h-15zM12 8.500v7M8.500 12h7', ok: 'M5 12.500l4.500 4.500L19 7.500', dots: 'M12 5v.1M12 12v.1M12 19v.1', out: 'M14 4h6v6M20 4l-9 9M11 5H4.500v14.500H19V13', down: 'M4 5h16v11H4zM9 20h6M12 7.500v5.500M9.500 10.500 12 13l2.500-2.500' };
  const icon = (k) => `<svg class="i i-${k}" viewBox="0 0 24 24" aria-hidden="true"><path d="${I[k]}"/></svg>`;
  const lang = () => (/^en/i.test(new URLSearchParams(location.search).get('lang') || document.documentElement.lang || N.language) ? 'en' : 'tr');

  const host = document.createElement('div'), root = host.attachShadow({ mode: 'open' }), base = document.currentScript?.src || location.href;
  host.id = 'install-welcome';
  // Keys and taps on this screen are not meant for the page underneath.
  for (const t of ['keydown', 'keyup', 'keypress', 'pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click', 'touchstart', 'touchend', 'wheel']) host.addEventListener(t, (e) => e.stopPropagation(), { passive: true });
  root.innerHTML = `<style>
dialog{all:unset;position:fixed;inset:0;display:none;box-sizing:border-box;width:100%;height:100%;overflow:auto;overscroll-behavior:contain;background:var(--bg);color:var(--ink);font:400 16px/1.45 var(--text);-webkit-font-smoothing:antialiased;-webkit-tap-highlight-color:transparent}
dialog[open]{display:grid;grid-template-rows:minmax(230px,1fr) auto}dialog::backdrop{background:var(--bg)}
*{box-sizing:border-box}.scene{position:relative;overflow:hidden;min-height:0}.scene>svg{position:absolute;inset:0;width:100%;height:100%;display:block}
.panel{width:100%;max-width:500px;margin:0 auto;padding:22px max(22px,env(safe-area-inset-right)) calc(16px + env(safe-area-inset-bottom)) max(22px,env(safe-area-inset-left))}
.name{margin:0 0 4px;color:var(--accent);font:600 16px/1.3 var(--text)}
h2{margin:0 0 8px;font:var(--w,600) clamp(28px,8.2vw,38px)/var(--lh,1.1) var(--head);letter-spacing:var(--ls,-.015em);text-wrap:balance;outline:0}
.lead{margin:0;color:var(--soft)}
ol{list-style:none;margin:14px 0 0;padding:0}li{display:grid;grid-template-columns:42px 1fr;gap:14px;align-items:center;min-height:58px;padding:7px 0}li+li{border-top:1px solid var(--line)}
li b{display:block;font-weight:600;line-height:1.3}li small{color:var(--soft);font-size:14px}
.i{width:42px;height:42px;padding:10px;border-radius:var(--r);background:var(--chip);fill:none;stroke:var(--accent);stroke-width:1.9;stroke-linecap:round;stroke-linejoin:round}.i-dots{stroke-width:3.2}
button{all:unset;box-sizing:border-box;display:block;width:100%;min-height:50px;padding:12px 18px;text-align:center;cursor:pointer;font:600 17px/1.3 var(--text)}
.go{margin-top:18px;background:var(--btn);color:var(--btn-ink);border-radius:var(--br,var(--r))}.skip{margin-top:8px;color:var(--ink);border-radius:var(--br,var(--r));box-shadow:inset 0 0 0 1px var(--line)}
button:focus-visible{outline:3px solid var(--accent);outline-offset:3px}[hidden]{display:none!important}
@media (min-width:860px){dialog[open]{grid-template:minmax(100%,auto)/1.15fr 1fr}.panel{align-self:center;padding:36px 44px}}
@media (max-width:859px) and (max-height:620px){dialog[open]{grid-template-rows:minmax(110px,1fr) auto}.panel{padding-top:12px;padding-bottom:calc(10px + env(safe-area-inset-bottom))}dialog h2{font-size:26px;margin-bottom:4px}dialog .lead{font-size:15px;line-height:1.35}ol{margin-top:6px}li{min-height:44px;padding:4px 0;grid-template-columns:36px 1fr}.i{width:36px;height:36px;padding:8px}button{min-height:46px;padding:9px 16px}.go{margin-top:12px}}
@media (max-width:859px) and (max-height:480px) and (orientation:landscape){dialog[open]{grid-template:minmax(100%,auto)/.8fr 1fr}.panel{align-self:center}.name{font-size:14px;margin:0}li small{display:none}dialog li{min-height:40px;padding:2px 0}}
@media (min-width:860px) and (max-height:480px){.panel{padding:12px max(44px,env(safe-area-inset-right)) 12px 44px}dialog h2{font-size:28px;margin-bottom:4px}ol{margin-top:6px}li{min-height:44px;padding:3px 0}li small{display:none}}
@media (prefers-reduced-motion:reduce){*,*::before,*::after{animation:none!important}}
${W.css}</style><dialog aria-labelledby="t"><div class="scene" aria-hidden="true"></div><div class="panel"><p class="name"></p><h2 id="t" tabindex="-1" autofocus></h2><p class="lead" role="status"></p><ol></ol><button class="go" type="button"></button><button class="skip" type="button"></button></div></dialog>`;
  const $ = (s) => root.querySelector(s), d = $('dialog');
  $('.scene').innerHTML = W.scene(new URL(W.icon, base).href);
  function draw() {
    const l = lang(), t = T[l], c = W[l]; host.lang = l;
    $('.name').textContent = W.name; $('h2').textContent = c[0]; $('.lead').textContent = done ? t.done : c[1];
    $('ol').hidden = done || !steps; $('ol').innerHTML = t[route].map(([k, a, b]) => `<li>${icon(k)}<span><b>${a}</b>${b ? `<small>${b}</small>` : ''}</span></li>`).join('');
    $('.go').hidden = done || (steps && !inApp); $('.go').textContent = inApp ? t.copy : t.go[place]; $('.skip').textContent = t.skip;
  }
  $('.go').onclick = async () => {
    if (inApp) { const a = location.origin + location.pathname; try { await N.clipboard.writeText(a); $('.go').textContent = T[lang()].copied; } catch { prompt('', a); } return; }
    // Chromium sends its install request a moment after the page loads; without one, show the manual steps.
    if (!bip) await new Promise((f) => { waiting.push(f); setTimeout(f, 900); });
    const e = bip; bip = null; let ok = false;
    if (e) try { await e.prompt(); ok = (await e.userChoice).outcome === 'accepted'; } catch { /* already used */ }
    if (!ok) { steps = true; draw(); }
  };
  const close = () => { set(KEY, '1'); watch.disconnect(); langs.disconnect(); if (d.open) d.close(); host.remove(); };
  $('.skip').onclick = close; d.addEventListener('cancel', (e) => { e.preventDefault(); close(); });
  addEventListener('appinstalled', () => { done = true; draw(); });
  // Some pages open their own first-run dialog; this screen stays on top and theirs waits underneath.
  const watch = new MutationObserver((m) => { if (m.some((x) => x.target !== d && x.target.matches?.('dialog[open]')) && d.open) { d.close(); d.showModal(); $('h2').focus(); } });
  const langs = new MutationObserver(draw);
  const show = () => {
    // The project's own smaller install hint would ask the same thing again.
    if (W.quiet) set(W.quiet, String(Date.now() + 3650 * 864e5));
    document.body.append(host); draw(); d.showModal(); watch.observe(document.body, { subtree: true, attributes: true, attributeFilter: ['open'] }); langs.observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] }); };
  if (document.body) show(); else new MutationObserver((_, o) => { if (document.body) { o.disconnect(); show(); } }).observe(document.documentElement, { childList: true });
})();
