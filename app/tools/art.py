"""Meydan app art: icons, adaptive icon layers, splash screens, the Play feature graphic.
Everything is drawn from SVG here and rendered with Chromium (Playwright), so it can be regenerated.
    python3 app/tools/art.py          (from the repo root)
Outputs: app/resources/*.png (for @capacitor/assets), public/icons/*.png (web/PWA), store/art/*.png."""
import os, sys
from playwright.sync_api import sync_playwright

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
INK, INK2, SUN, SUN_D = "#0b0c11", "#11131a", "#ffb547", "#e8952a"

def logo(cx, cy, s, glow=True, split=True):
    """The Meydan diamond (outer ring, faint middle ring, solid core) centred at cx,cy; s = half diagonal.
    With split, the lower half sits a shade darker, like the bottom leaf of a split-flap."""
    def d(r): return f"M{cx} {cy-r} L{cx+r} {cy} L{cx} {cy+r} L{cx-r} {cy}Z"
    w1, w2 = s * 0.125, s * 0.085
    core = d(s * 0.33)
    g = []
    if glow:
        g.append(f'<circle cx="{cx}" cy="{cy}" r="{s*1.55}" fill="url(#halo)"/>')
    body = (f'<path d="{d(s - w1/2)}" fill="none" stroke="{{c}}" stroke-width="{w1}" stroke-linejoin="round"/>'
            f'<path d="{d(s*0.62)}" fill="none" stroke="{{c}}" stroke-opacity=".45" stroke-width="{w2}" stroke-linejoin="round"/>'
            f'<path d="{core}" fill="{{c}}"/>')
    if split:
        g.append(f'<clipPath id="top{cx:.0f}"><rect x="{cx-s*2}" y="{cy-s*2}" width="{s*4}" height="{s*2}"/></clipPath>')
        g.append(f'<clipPath id="bot{cx:.0f}"><rect x="{cx-s*2}" y="{cy}" width="{s*4}" height="{s*2}"/></clipPath>')
        g.append(f'<g clip-path="url(#top{cx:.0f})" filter="url(#soft)">' + body.replace("{c}", SUN) + "</g>")
        g.append(f'<g clip-path="url(#bot{cx:.0f})" filter="url(#soft)">' + body.replace("{c}", SUN_D) + "</g>")
        # the hinge gap runs through the logo too
        g.append(f'<rect x="{cx-s*1.05}" y="{cy-s*0.018}" width="{s*2.1}" height="{s*0.036}" fill="#07080c"/>')
    else:
        g.append('<g filter="url(#soft)">' + body.replace("{c}", SUN) + "</g>")
    return "".join(g)

def defs(size):
    return f'''<defs>
  <radialGradient id="halo"><stop offset="0" stop-color="{SUN}" stop-opacity=".30"/><stop offset=".45" stop-color="{SUN}" stop-opacity=".09"/><stop offset="1" stop-color="{SUN}" stop-opacity="0"/></radialGradient>
  <linearGradient id="leafT" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#23262f"/><stop offset="1" stop-color="#181a22"/></linearGradient>
  <linearGradient id="leafB" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#121319"/><stop offset="1" stop-color="#0b0c11"/></linearGradient>
  <filter id="soft" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur in="SourceAlpha" stdDeviation="{size*0.004}"/><feOffset dy="{size*0.004}"/><feComponentTransfer><feFuncA type="linear" slope=".55"/></feComponentTransfer><feMerge><feMergeNode/><feMergeNode in="SourceGraphic"/></feMerge></filter>
</defs>'''

def flap_bg(S, hinge=True):
    """A square split-flap leaf: lighter top half, darker bottom half, a hinge line and two pins."""
    h = S / 2
    pin = f'<rect x="{S*0.035}" y="{h-S*0.028}" width="{S*0.03}" height="{S*0.056}" rx="{S*0.01}" fill="#05060a"/><rect x="{S-S*0.065}" y="{h-S*0.028}" width="{S*0.03}" height="{S*0.056}" rx="{S*0.01}" fill="#05060a"/>' if hinge else ""
    return (f'<rect width="{S}" height="{h}" fill="url(#leafT)"/><rect y="{h}" width="{S}" height="{h}" fill="url(#leafB)"/>'
            f'<rect y="{h-S*0.006}" width="{S}" height="{S*0.012}" fill="#05060a"/>'
            f'<rect y="{h+S*0.006}" width="{S}" height="{S*0.004}" fill="#ffffff" fill-opacity=".035"/>' + pin)

def svg(S, body, W=None):
    W = W or S
    return f'<svg xmlns="http://www.w3.org/2000/svg" width="{W}" height="{S}" viewBox="0 0 {W} {S}">{defs(max(W,S))}{body}</svg>'

def icon_full(S, scale=0.30):
    """Full-bleed square icon (iOS, Play, maskable): flap background + logo. scale = half diagonal / size."""
    return svg(S, flap_bg(S) + logo(S/2, S/2, S*scale))

def icon_round(S):
    """Web icon with its own rounded corners (transparent outside), for browsers that show it as is."""
    r = S * 0.2
    return svg(S, f'<clipPath id="rr"><rect width="{S}" height="{S}" rx="{r}"/></clipPath><g clip-path="url(#rr)">' + flap_bg(S) + logo(S/2, S/2, S*0.31) + "</g>")

def fg(S):
    """Android adaptive foreground: the logo inside the 66/108 safe circle, transparent elsewhere."""
    return svg(S, logo(S/2, S/2, S*0.235))

def bg(S):
    return svg(S, flap_bg(S))

def splash(S, dark=True):
    word = f'<text x="{S/2}" y="{S/2 + S*0.13}" text-anchor="middle" font-family="Inter Display, Inter, sans-serif" font-weight="800" font-size="{S*0.034}" letter-spacing="{S*0.013}" fill="#f3efe6">MEYDAN</text>'
    return svg(S, f'<rect width="{S}" height="{S}" fill="{INK}"/>' + logo(S/2, S/2 - S*0.02, S*0.075) + word)

def feature(lang):
    W, H = 1024, 500
    title = {"tr": ("20 oyun,", "20 yapay zekâ rakip."), "en": ("20 games,", "20 AI opponents.")}[lang]
    sub = {"tr": "Rakibin nasıl düşündüğünü canlı izle · internetsiz oyna", "en": "Watch how your opponent thinks · plays offline"}[lang]
    flaps = "MEYDAN"
    cells = []
    cw, ch, gap = 62, 86, 8
    x0 = 470
    for i, c in enumerate(flaps):
        x = x0 + i * (cw + gap)
        cells.append(f'<g transform="translate({x},92)"><rect width="{cw}" height="{ch/2}" rx="6" fill="url(#leafT)"/><rect y="{ch/2}" width="{cw}" height="{ch/2}" rx="6" fill="url(#leafB)"/><rect y="{ch/2-1}" width="{cw}" height="2" fill="#05060a"/>'
                     f'<text x="{cw/2}" y="{ch/2+19}" text-anchor="middle" font-family="DejaVu Sans Mono, monospace" font-weight="700" font-size="54" fill="{SUN}">{c}</text></g>')
    body = (f'<rect width="{W}" height="{H}" fill="{INK}"/>'
            f'<radialGradient id="warm" cx=".22" cy=".5" r=".7"><stop offset="0" stop-color="#2a2012"/><stop offset="1" stop-color="{INK}"/></radialGradient><rect width="{W}" height="{H}" fill="url(#warm)"/>'
            + logo(235, 250, 140)
            + "".join(cells)
            + f'<text x="470" y="290" font-family="Inter Display, Inter, sans-serif" font-weight="800" font-size="50" fill="#f3efe6">{title[0]}</text>'
            + f'<text x="470" y="348" font-family="Inter Display, Inter, sans-serif" font-weight="800" font-size="50" fill="{SUN}">{title[1]}</text>'
            + f'<text x="472" y="398" font-family="Inter, sans-serif" font-weight="500" font-size="19" fill="#c3beb2">{sub}</text>')
    return svg(H, body, W)

def render(page, markup, out, w, h, transparent=False):
    os.makedirs(os.path.dirname(out), exist_ok=True)
    page.set_viewport_size({"width": w, "height": h})
    page.set_content(f'<html><body style="margin:0;background:{"transparent" if transparent else INK}">{markup}</body></html>')
    page.wait_for_timeout(50)
    page.screenshot(path=out, omit_background=transparent, clip={"x": 0, "y": 0, "width": w, "height": h})
    print(out)

def main():
    R = lambda *p: os.path.join(ROOT, *p)
    with sync_playwright() as p:
        b = p.chromium.launch()
        pg = b.new_page()
        # Capacitor assets sources (app/resources): it scales these to every Android/iOS size.
        render(pg, icon_full(1024), R("app/resources/icon-only.png"), 1024, 1024)
        render(pg, fg(1024), R("app/resources/icon-foreground.png"), 1024, 1024, transparent=True)
        render(pg, bg(1024), R("app/resources/icon-background.png"), 1024, 1024)
        render(pg, splash(2732), R("app/resources/splash.png"), 2732, 2732)
        render(pg, splash(2732), R("app/resources/splash-dark.png"), 2732, 2732)
        # Web / PWA
        render(pg, icon_round(192), R("public/icons/icon-192.png"), 192, 192, transparent=True)
        render(pg, icon_round(512), R("public/icons/icon-512.png"), 512, 512, transparent=True)
        render(pg, icon_full(512, 0.25), R("public/icons/maskable-512.png"), 512, 512)
        render(pg, icon_full(192, 0.25), R("public/icons/maskable-192.png"), 192, 192)
        render(pg, icon_full(180), R("public/icons/apple-touch-icon.png"), 180, 180)
        render(pg, icon_round(64), R("public/icons/favicon-64.png"), 64, 64, transparent=True)
        with open(R("public/icons/icon.svg"), "w") as f:
            f.write(icon_round(512))
        # Store
        render(pg, icon_full(1024), R("store/art/app-store-icon-1024.png"), 1024, 1024)
        render(pg, icon_full(512), R("store/art/play-icon-512.png"), 512, 512)
        for l in ("tr", "en"):
            render(pg, feature(l), R(f"store/art/play-feature-1024x500-{l}.png"), 1024, 500)
        b.close()

if __name__ == "__main__":
    main()
