"""Generates original demo artwork (posters 2:3, banners 16:9, avatars) for the Tazam seed catalogue.
Usage: python3 gen_art.py <catalog.json> <out_dir>"""
import json, math, random, sys, os
from PIL import Image, ImageDraw, ImageFilter, ImageFont, ImageChops

HERE = os.path.dirname(os.path.abspath(__file__))
FONT_B = os.path.join(HERE, 'fonts', 'Poppins-Bold.ttf')
FONT_M = os.path.join(HERE, 'fonts', 'Poppins-Medium.ttf')
if not os.path.exists(FONT_M): FONT_M = FONT_B

def hexrgb(h): h = h.lstrip('#'); return tuple(int(h[i:i+2], 16) for i in (0, 2, 4))

def gradient(w, h, c1, c2, angle=90):
    base = Image.new('RGB', (w, h), c1)
    top = Image.new('RGB', (w, h), c2)
    s = int(math.hypot(w, h)) + 4
    mask = Image.linear_gradient('L').resize((s, s)).rotate(angle)
    mask = mask.crop(((s - w) // 2, (s - h) // 2, (s - w) // 2 + w, (s - h) // 2 + h))
    return Image.composite(top, base, mask)

def glow(img, xy, r, color, alpha=180):
    layer = Image.new('RGBA', img.size, (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    x, y = xy
    d.ellipse((x - r, y - r, x + r, y + r), fill=color + (alpha,))
    layer = layer.filter(ImageFilter.GaussianBlur(r * 0.6))
    img.alpha_composite(layer)

def motif(img, kind, pal, rnd):
    w, h = img.size
    d = ImageDraw.Draw(img, 'RGBA')
    a, b, c = [hexrgb(x) for x in pal]
    if kind in ('planet', 'moon'):
        r = int(min(w, h) * (0.32 if kind == 'planet' else 0.22))
        cx, cy = int(w * rnd.uniform(0.55, 0.7)), int(h * 0.36)
        glow(img, (cx, cy), int(r * 1.5), b, 120)
        planet = Image.new('RGBA', (r * 2, r * 2), (0, 0, 0, 0))
        pg = gradient(r * 2, r * 2, b, c, 45).convert('RGBA')
        m = Image.new('L', (r * 2, r * 2), 0); ImageDraw.Draw(m).ellipse((0, 0, r * 2, r * 2), fill=255)
        planet.paste(pg, (0, 0), m)
        img.alpha_composite(planet, (cx - r, cy - r))
        if kind == 'planet':
            d.ellipse((cx - r * 1.7, cy - r * 0.25, cx + r * 1.7, cy + r * 0.25), outline=c + (200,), width=max(3, r // 18))
    if kind in ('city', 'planet', 'circuit'):
        x = 0
        while x < w:
            bw = rnd.randint(w // 30, w // 10); bh = rnd.randint(int(h * 0.12), int(h * 0.45))
            d.rectangle((x, h - bh, x + bw, h), fill=(8, 6, 18, 235))
            for wy in range(h - bh + 8, h - 8, 14):
                for wx in range(x + 5, x + bw - 5, 10):
                    if rnd.random() < 0.28: d.rectangle((wx, wy, wx + 3, wy + 5), fill=c + (rnd.randint(120, 230),))
            x += bw + rnd.randint(0, 6)
    if kind in ('dunes', 'ocean'):
        for i in range(5):
            y0 = h * (0.55 + i * 0.09)
            pts = [(0, h)] + [(xx, y0 + math.sin(xx / w * math.pi * (1.5 + i) + i) * h * 0.04) for xx in range(0, w + 20, 20)] + [(w, h)]
            col = tuple(int(a[k] * (1 - i * 0.15) + 5) for k in range(3))
            d.polygon(pts, fill=col + (230,))
    if kind in ('forest', 'crown', 'mask'):
        for i in range(70):
            tx = rnd.randint(-20, w); th = rnd.randint(int(h * 0.2), int(h * 0.55)); tw = th // 5
            d.polygon([(tx, h), (tx + tw / 2, h - th), (tx + tw, h)], fill=(6, 10, 14, rnd.randint(170, 240)))
    if kind == 'crown':
        cx, cy, s = w // 2, int(h * 0.36), min(w, h) // 5
        glow(img, (cx, cy), s * 2, b, 140)
        pts = [(cx - s, cy + s * 0.5), (cx - s, cy - s * 0.3), (cx - s * 0.5, cy + s * 0.1), (cx, cy - s * 0.7), (cx + s * 0.5, cy + s * 0.1), (cx + s, cy - s * 0.3), (cx + s, cy + s * 0.5)]
        d.polygon(pts, fill=c + (240,))
    if kind == 'circuit':
        for i in range(40):
            x0, y0 = rnd.randint(0, w), rnd.randint(0, int(h * 0.6))
            x1 = x0 + rnd.choice([-1, 1]) * rnd.randint(40, 200)
            d.line((x0, y0, x1, y0), fill=b + (150,), width=2); d.line((x1, y0, x1, y0 + rnd.randint(30, 120)), fill=b + (150,), width=2)
            d.ellipse((x1 - 4, y0 - 4, x1 + 4, y0 + 4), fill=c + (220,))
    if kind == 'heart':
        cx, cy, s = w // 2, int(h * 0.38), min(w, h) // 6
        glow(img, (cx, cy), s * 2, c, 160)
        d.ellipse((cx - s, cy - s * 0.6, cx, cy + s * 0.3), fill=b + (230,)); d.ellipse((cx, cy - s * 0.6, cx + s, cy + s * 0.3), fill=b + (230,))
        d.polygon([(cx - s * 0.97, cy), (cx + s * 0.97, cy), (cx, cy + s * 1.1)], fill=b + (230,))
    if kind == 'mask':
        cx, cy, s = w // 2, int(h * 0.38), min(w, h) // 5
        glow(img, (cx, cy), s * 2, b, 130)
        d.ellipse((cx - s * 0.7, cy - s, cx + s * 0.7, cy + s), fill=(230, 225, 240, 235))
        d.ellipse((cx - s * 0.45, cy - s * 0.3, cx - s * 0.12, cy), fill=(10, 8, 20, 255)); d.ellipse((cx + s * 0.12, cy - s * 0.3, cx + s * 0.45, cy), fill=(10, 8, 20, 255))
    if kind == 'paper':
        for i in range(14):
            r = rnd.randint(min(w, h) // 14, min(w, h) // 6); x, y = rnd.randint(0, w), rnd.randint(0, int(h * 0.7))
            d.ellipse((x - r, y - r, x + r, y + r), fill=rnd.choice([a, b, c]) + (200,), outline=(255, 255, 255, 120), width=3)
    if kind == 'orbit':
        cx, cy = w // 2, int(h * 0.4)
        for i in range(1, 6):
            r = i * min(w, h) // 12
            d.ellipse((cx - r, cy - r * 0.6, cx + r, cy + r * 0.6), outline=b + (140,), width=2)
            ang = rnd.random() * 6.28; d.ellipse((cx + r * math.cos(ang) - 8, cy + r * 0.6 * math.sin(ang) - 8, cx + r * math.cos(ang) + 8, cy + r * 0.6 * math.sin(ang) + 8), fill=c + (255,))
        glow(img, (cx, cy), min(w, h) // 8, c, 200)
    # stars
    for i in range(int(w * h / 4000)):
        x, y = rnd.randint(0, w), rnd.randint(0, int(h * 0.6))
        d.point((x, y), fill=(255, 255, 255, rnd.randint(60, 200)))

def grain(img, amount=18):
    n = Image.effect_noise(img.size, amount).convert('L')
    n = Image.merge('RGBA', (n, n, n, Image.new('L', img.size, 22)))
    img.alpha_composite(n)

def fit_text(draw, text, max_w, size, font=FONT_B):
    while size > 14:
        f = ImageFont.truetype(font, size)
        if draw.textlength(text, font=f) <= max_w: return f
        size -= 2
    return ImageFont.truetype(font, size)

def wrap(draw, text, font, max_w):
    words, lines, cur = text.split(), [], ''
    for wd in words:
        t = (cur + ' ' + wd).strip()
        if draw.textlength(t, font=font) <= max_w: cur = t
        else: lines.append(cur); cur = wd
    lines.append(cur); return lines

def art(w, h, item, poster):
    rnd = random.Random(item['seed'])
    pal = item['palette']
    img = gradient(w, h, hexrgb(pal[0]), (8, 6, 16), 90 if poster else 0).convert('RGBA')
    for _ in range(3): glow(img, (rnd.randint(0, w), rnd.randint(0, int(h * 0.7))), rnd.randint(min(w, h) // 5, min(w, h) // 2), hexrgb(rnd.choice(pal[1:])), 110)
    motif(img, item['motif'], pal, rnd)
    shade = Image.new('RGBA', (w, h), (0, 0, 0, 0))
    sd = ImageDraw.Draw(shade)
    for i in range(int(h * 0.55)):
        y = h - i; sd.line((0, y, w, y), fill=(6, 5, 12, int(235 * (1 - i / (h * 0.55)) ** 1.4)))
    if not poster:
        for i in range(int(w * 0.6)): sd.line((i, 0, i, h), fill=(6, 5, 12, int(200 * (1 - i / (w * 0.6)) ** 1.6)))
    img.alpha_composite(shade)
    grain(img)
    d = ImageDraw.Draw(img)
    title = item['title'].upper() if poster else item['title']
    if poster:
        f = fit_text(d, max(title.split(), key=len), int(w * 0.84), int(w * 0.15))
        lines = wrap(d, title, f, int(w * 0.86))
        y = int(h * 0.92) - len(lines) * int(f.size * 1.05) - 30
        for ln in lines:
            tw = d.textlength(ln, font=f); d.text(((w - tw) / 2, y), ln, font=f, fill=(245, 245, 250)); y += int(f.size * 1.05)
        sf = ImageFont.truetype(FONT_M, int(w * 0.032))
        sub = item.get('creator', '').upper()
        tw = d.textlength(sub, font=sf); d.text(((w - tw) / 2, y + 8), sub, font=sf, fill=hexrgb(pal[2]))
    else:
        f = fit_text(d, title, int(w * 0.5), int(h * 0.12))
        lines = wrap(d, title, f, int(w * 0.5))
        y = int(h * 0.5) - len(lines) * f.size // 2
        for ln in lines: d.text((int(w * 0.06), y), ln, font=f, fill=(245, 245, 250)); y += int(f.size * 1.1)
        sf = ImageFont.truetype(FONT_M, int(h * 0.032))
        d.text((int(w * 0.06), y + 10), item.get('tagline', ''), font=sf, fill=(205, 200, 225))
    return img.convert('RGB')

def avatar(name, pal, seed, size=400):
    rnd = random.Random(seed)
    img = gradient(size, size, hexrgb(pal[0]), hexrgb(pal[1]), 45).convert('RGBA')
    glow(img, (rnd.randint(0, size), rnd.randint(0, size)), size // 2, hexrgb(pal[2]), 150)
    d = ImageDraw.Draw(img)
    ini = ''.join(p[0] for p in name.split()[:2]).upper()
    f = ImageFont.truetype(FONT_B, size // 3)
    tw = d.textlength(ini, font=f); d.text(((size - tw) / 2, size / 2 - f.size * 0.62), ini, font=f, fill=(255, 255, 255))
    return img.convert('RGB')

if __name__ == '__main__':
    cat = json.load(open(sys.argv[1])); out = sys.argv[2]; os.makedirs(out, exist_ok=True)
    for it in cat['titles']:
        art(600, 900, it, True).save(f"{out}/{it['key']}_poster.jpg", quality=86)
        art(1280, 720, {**it, 'title': '', 'tagline': ''}, False).save(f"{out}/{it['key']}_banner.jpg", quality=86)
        art(1280, 720, it, False).save(f"{out}/{it['key']}_frame.jpg", quality=86)
        if it.get('vertical'): art(540, 960, {**it, 'title': it['title']}, True).save(f"{out}/{it['key']}_vertical.jpg", quality=88)
    for c in cat['creators']:
        avatar(c['name'], c['palette'], c['key']).save(f"{out}/{c['key']}_avatar.jpg", quality=88)
        art(1500, 500, {'title': '', 'palette': c['palette'], 'motif': c['motif'], 'seed': c['key'], 'tagline': ''}, False).save(f"{out}/{c['key']}_cbanner.jpg", quality=84)
    print('ok')
