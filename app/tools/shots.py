"""Store screenshots from the real game screens, with a short caption on top.
    python3 app/tools/shots.py [base-url] [only-device]      e.g. http://localhost:8796/  iphone
Serves nothing itself: point it at a running build (vite preview, or any static server over dist/).
Writes store/screens/<device>-<lang>-<n>-<id>.jpg at the sizes the stores ask for:
    iphone   1320×2868  (App Store 6.9", also accepted for 6.5")
    ipad     2064×2752  (App Store 13")
    android  1080×1920  (Google Play phone)
    tablet   1600×2560  (Google Play 10" tablet, also fine for 7")
"""
import os, sys, tempfile, base64
from playwright.sync_api import sync_playwright

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
OUT = os.path.join(ROOT, "store", "screens")
BASE = sys.argv[1] if len(sys.argv) > 1 else "http://localhost:8796/"
ONLY = sys.argv[2] if len(sys.argv) > 2 else None
ONLY_SHOT = os.environ.get("SHOT")  # e.g. SHOT=classics to redo one shot

# canvas size, portrait viewport (css px) and pixel ratio for captures, landscape viewport
DEVICES = {
    "iphone": dict(size=(1320, 2868), port=(440, 956), land=(956, 440), dpr=3, mobile=True),
    "ipad": dict(size=(2064, 2752), port=(1032, 1376), land=(1376, 1032), dpr=2, mobile=True),
    "android": dict(size=(1080, 1920), port=(412, 800), land=(800, 412), dpr=2.625, mobile=True),
    "tablet": dict(size=(1600, 2560), port=(800, 1280), land=(1280, 800), dpr=2, mobile=True),
}

# Each shot: caption per language (kicker, line 1, line 2 in amber) and the screens to show.
# A screen: (hash, "p"|"l", actions). Actions: ("text", label-tr, label-en) clicks a button by its text,
# ("wait", ms), ("tap", x%, y%) taps the page at a fraction of its size.
SHOTS = [
    ("hub", {"tr": ("BU GECE MEYDANDA", "20 klasik oyun,", "20 yapay zekâ rakip."),
             "en": ("TONIGHT ON THE SQUARE", "20 classic games,", "20 AI opponents.")},
     [("", "p", [("wait", 1800)])]),
    ("chess", {"tr": ("YAPAY ZEKÂ KONSOLU", "Rakibin nasıl düşündüğünü", "canlı izle."),
               "en": ("THE AI CONSOLE", "Watch how your", "opponent thinks.")},
     [("chess", "p", [("text", "AI vs AI izle", "Watch AI vs AI"), ("wait", 9000)])]),
    ("table", {"tr": ("MASA OYUNLARI", "Okey ve batak:", "botlarla ya da arkadaşlarla."),
               "en": ("TABLE GAMES", "Okey and batak,", "with bots or friends.")},
     [("okey", "l", [("wait", 1500)]), ("batak", "l", [("wait", 1500)])]),
    ("action", {"tr": ("AKSİYON", "Tank ve futbol,", "tam yatay ekran."),
                "en": ("ACTION", "Tanks and football,", "full landscape.")},
     [("tank", "l", [("sel", "button.mn-tile.cur"), ("wait", 5000)]),
      ("futbol", "l", [("text", "YZ'yi izle", "Watch the AI"), ("text", "İzle", "Watch"), ("wait", 6000)])]),
    ("classics", {"tr": ("KLASİKLER", "Tavladan mangalaya,", "hepsi tek simgede."),
                  "en": ("CLASSICS", "Backgammon to mangala,", "all behind one icon.")},
     [("tavla", "p", [("wait", 800)]), ("mangala", "p", [("wait", 800)])]),
    ("arcade", {"tr": ("ARCADE", "Altın avcısı, bomba,", "tetris ve daha fazlası."),
                "en": ("ARCADE", "Gold rush, blast,", "tetris and more.")},
     [("altin", "l", [("text", "Çözücü oynasın", "Solver plays"), ("wait", 7000)]), ("bomber", "l", [("wait", 2500)])]),
    ("friends", {"tr": ("ARKADAŞLA", "Kodu paylaş, birlikte oyna.", "Hesap yok."),
                 "en": ("WITH FRIENDS", "Share a code and play.", "No account needed.")},
     [("", "p", [("text", "Arkadaşla", "With friends"), ("wait", 1500)])]),
    ("offline", {"tr": ("İNTERNETSİZ", "Reklam yok, hesap yok.", "İnternetsiz oynanır."),
                 "en": ("OFFLINE", "No ads, no account.", "Plays offline.")},
     [("sudoku", "p", [("wait", 800)]), ("kelime", "p", [("wait", 800)])]),
]

TIPS = ["Anladım", "Got it", "Tamam", "OK"]


def capture(browser, dev, lang, hash_, orient, acts, path):
    d = DEVICES[dev]
    w, h = d["port"] if orient == "p" else d["land"]
    # the arcade's split-flap board is caught mid-spin otherwise
    ctx = browser.new_context(viewport={"width": w, "height": h}, device_scale_factor=d["dpr"], is_mobile=d["mobile"], has_touch=True,
                              reduced_motion="reduce" if hash_ == "" else "no-preference")
    pg = ctx.new_page()
    errs = []
    pg.on("pageerror", lambda e: errs.append(str(e)))
    pg.add_init_script(f"localStorage.setItem('meydan.lang','{lang}');localStorage.setItem('welcome.meydan','1');"
                       "localStorage.setItem('appkit.install.dismissed',String(Date.now()+1e12));")
    pg.goto(BASE + "#/" + hash_)
    pg.wait_for_timeout(1500)

    def tips():
        for t in TIPS:
            for el in pg.get_by_role("button", name=t, exact=True).all():
                try:
                    if el.is_visible():
                        el.click(timeout=400)
                except Exception:
                    pass
    tips()
    for a in acts:
        if a[0] == "text":
            label = a[1] if lang == "tr" else a[2]
            try:
                pg.get_by_text(label, exact=True).first.click(timeout=2000)
            except Exception:
                print("  ! no button", label, "in", hash_ or "hub")
        elif a[0] == "sel":
            try:
                pg.locator(a[1]).first.click(timeout=2000)
            except Exception:
                print("  ! no element", a[1], "in", hash_ or "hub")
        elif a[0] == "wait":
            pg.wait_for_timeout(a[1])
        elif a[0] == "tap":
            pg.mouse.click(w * a[1], h * a[2])
    tips()
    pg.evaluate("scrollTo(0, 0)")
    pg.wait_for_timeout(300)
    pg.screenshot(path=path)
    ctx.close()
    if errs:
        print("  ! page errors in", hash_, errs[:2])


def compose(page, dev, caption, shots, out):
    W, H = DEVICES[dev]["size"]
    k, l1, l2 = caption
    pad = round(W * 0.06)
    cap_h = round(H * (0.17 if W / H < 0.6 else 0.15))
    area_w, area_h = W - 2 * pad, H - cap_h - pad
    from PIL import Image
    sizes = [Image.open(s).size for s in shots]
    gap = round(W * 0.035)
    # lay the screens out in a column, or side by side when they are all portrait
    row = len(shots) > 1 and all(sw < sh for sw, sh in sizes)
    if row:
        scale = min((area_w - gap * (len(shots) - 1)) / sum(sw for sw, _ in sizes), area_h / max(sh for _, sh in sizes))
    else:
        scale = min(area_w / max(sw for sw, _ in sizes), (area_h - gap * (len(shots) - 1)) / sum(sh for _, sh in sizes))
    imgs = []
    for s, (sw, sh) in zip(shots, sizes):
        b64 = base64.b64encode(open(s, "rb").read()).decode()
        imgs.append(f'<img src="data:image/png;base64,{b64}" style="width:{sw*scale:.0f}px;height:{sh*scale:.0f}px">')
    fs = round(W * (0.064 if W < 1500 else 0.052))
    html = f"""<html><head><style>
body{{margin:0;width:{W}px;height:{H}px;overflow:hidden;background:#0b0c11;font-family:'Inter Display',Inter,sans-serif}}
.bg{{position:absolute;inset:0;background:radial-gradient(120% 60% at 50% 0%,#2b2113 0%,#0b0c11 60%)}}
.cap{{position:absolute;left:{pad}px;right:{pad}px;top:0;height:{cap_h}px;display:flex;flex-direction:column;justify-content:center;align-items:center;text-align:center}}
.k{{font:700 {round(fs*0.36)}px/1 'DejaVu Sans Mono',monospace;letter-spacing:.22em;color:#ffb547;margin-bottom:{round(fs*0.34)}px;display:flex;align-items:center;gap:{round(fs*0.25)}px}}
.k i{{display:inline-block;width:{round(fs*0.32)}px;height:{round(fs*0.32)}px;background:#ffb547;transform:rotate(45deg);border-radius:2px}}
h1{{margin:0;font-weight:800;font-size:{fs}px;line-height:1.08;letter-spacing:-.02em;color:#f3efe6}}
h1 span{{color:#ffb547}}
.shots{{position:absolute;left:{pad}px;right:{pad}px;top:{cap_h}px;bottom:{pad}px;display:flex;flex-direction:{'row' if row else 'column'};gap:{gap}px;align-items:center;justify-content:center}}
.shots img{{display:block;border-radius:{round(W*0.035)}px;box-shadow:0 0 0 {max(2,round(W*0.004))}px #262a36,0 {round(W*0.02)}px {round(W*0.06)}px rgba(0,0,0,.6)}}
</style></head><body><div class="bg"></div>
<div class="cap"><div class="k"><i></i>{k}</div><h1>{l1}<br><span>{l2}</span></h1></div>
<div class="shots">{''.join(imgs)}</div></body></html>"""
    f = tempfile.NamedTemporaryFile("w", suffix=".html", delete=False)
    f.write(html)
    f.close()
    page.set_viewport_size({"width": W, "height": H})
    page.goto("file://" + f.name)
    page.wait_for_timeout(150)
    page.screenshot(path=out, type="jpeg", quality=90)
    os.unlink(f.name)
    print(out)


def main():
    os.makedirs(OUT, exist_ok=True)
    tmp = tempfile.mkdtemp()
    with sync_playwright() as p:
        b = p.chromium.launch()
        comp = b.new_page()
        for dev in DEVICES:
            if ONLY and dev != ONLY:
                continue
            for lang in ("tr", "en"):
                for n, (sid, caps, screens) in enumerate(SHOTS, 1):
                    if ONLY_SHOT and sid != ONLY_SHOT:
                        continue
                    paths = []
                    # tablets show one big screen per shot
                    use = screens[:1] if dev in ("ipad", "tablet") else screens
                    for i, (hs, o, acts) in enumerate(use):
                        path = os.path.join(tmp, f"{dev}-{lang}-{sid}-{i}.png")
                        capture(b, dev, lang, hs, o, acts, path)
                        paths.append(path)
                    compose(comp, dev, caps[lang], paths, os.path.join(OUT, f"{dev}-{lang}-{n}-{sid}.jpg"))
        b.close()


if __name__ == "__main__":
    main()
