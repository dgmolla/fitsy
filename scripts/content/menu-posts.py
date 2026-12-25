#!/usr/bin/env python3
"""Render Fitsy's "how to order" Instagram posts from a batch spec.

usage: menu-posts.py <spec.json> <out folder> [--only id,id] [--reel-frames]

A carousel post is three 1080 x 1350 slides: a hook cover, a "how to order" slide and a Fitsy slide with the
unedited app screen in a phone frame. A card post is one 1080 x 1350 macro-hack image. With --reel-frames each
carousel also gets its reel variant's storyboard frames at 1080 x 1920. Paths in the spec are relative to the
spec's folder. Every number comes from the spec, which takes it from Fitsy's own dish estimates.
"""
import argparse, functools, json, os, sys
from PIL import Image, ImageDraw, ImageFilter, ImageFont

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
WORDMARK_FONT = os.path.join(ROOT, 'apps/mobile/assets/fonts/Fraunces-Display144-600-Wonk.ttf')
# TikTok Sans (SIL Open Font License, fonts/OFL.txt), the platforms' own caption font; its axes are opsz, wdth, wght, slnt.
SANS = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'fonts', 'TikTokSans.ttf')
# Apple's white Download on the App Store badge (apps/api/public/app-store/download-white.svg), rasterized for the black band.
BADGE = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'app-store-badge.png')
W, H = 1080, 1350
RW, RH = 1080, 1920
WHITE, BLACK = (255, 255, 255), (0, 0, 0)
GREEN_STEP = (36, 85, 58)
PILL = {'protein': ((224, 99, 42), WHITE), 'cal': ((12, 110, 71), WHITE), 'price': ((255, 214, 10), BLACK)}
YELLOW = (255, 214, 10)
DOT = (61, 174, 111)  # brand greenLight, the wordmark's dot
FIELD = (96, 122, 106)  # the narrated reels' phone field, so both reel families share one look
# Key text must stay inside these boxes. Feed posts: Instagram shows the whole 4:5 image, and the 3:4 profile grid
# crops 34 px off each side, so text keeps 60 px clear. Reels: Meta's Reels margins inside the 4:5 and 3:4 centre
# crops, the same box the narrated reels use.
SAFE = (60, 30, 1020, 1320)
REEL_SAFE = (65, 285, 1015, 1248)
# The narrated reels' phone, so both reel families match: a 1074 px tall screen in a 12 px bezel from y 370.
REEL_PHONE = dict(sh=1074, b=12, y=370)


class SafeAreaError(ValueError):
    pass


class SpecError(ValueError):
    pass


def check_post(p):
    """Refuse a spec the fixed layout cannot draw, or one that would show Fitsy's macro estimates unlabelled."""
    # The slots are laid out for exactly four steps and two comparison rows; more would overlap the pills or the note.
    if p['kind'] == 'carousel' and len(p['steps']) != 4:
        raise SpecError(f"{p['id']}: a carousel has exactly 4 steps, not {len(p['steps'])}")
    if p['kind'] == 'card' and len(p['rows']) != 2:
        raise SpecError(f"{p['id']}: a card has exactly 2 rows, not {len(p['rows'])}")
    # Macros are estimates; every post that shows them says so (never false precision).
    if 'fitsy estimates' not in p['note'].lower():
        raise SpecError(f"{p['id']}: the note must say the numbers are Fitsy estimates")


@functools.lru_cache(None)
def sans(size, weight, width=100):
    f = ImageFont.truetype(SANS, size)
    f.set_variation_by_axes([min(36, max(12, size)), width, weight, 0])
    return f


@functools.lru_cache(None)
def serif(size):
    return ImageFont.truetype(WORDMARK_FONT, size)


def guard(box, area, what):
    """Refuse a post whose key text leaves the placement's safe area instead of shipping it cropped."""
    if box[0] < area[0] or box[1] < area[1] or box[2] > area[2] or box[3] > area[3]:
        raise SafeAreaError(f'{what} at {tuple(round(v) for v in box)} leaves the safe area {area}')


def wrap(text, f, width):
    lines, cur = [], ''
    for word in text.split():
        nxt = (cur + ' ' + word).strip()
        if cur and f.getlength(nxt) > width:
            lines.append(cur); cur = word
        else:
            cur = nxt
    return lines + ([cur] if cur else [])


def fit(text, width, max_lines, size, least, weight, wdth=100, height=None, lead=1.06):
    """The largest size from `size` down to `least` at which `text` wraps into `max_lines` within `width`
    (and, given `height`, whose lines at `lead` spacing fit that height)."""
    for s in range(size, least - 1, -2):
        f = sans(s, weight, wdth)
        lines = wrap(text, f, width)
        asc, desc = f.getmetrics()
        tall = (len(lines) - 1) * round((asc + desc) * lead) + asc + desc
        if len(lines) <= max_lines and all(f.getlength(l) <= width for l in lines) and (height is None or tall <= height):
            return f, lines
    raise SafeAreaError(f'"{text}" does not fit {max_lines} lines of {width} px at {least} px')


def block(d, lines, f, cx, top, fill, lead=1.06, anchor='center', x=None, stroke=0, stroke_fill=BLACK):
    """Draw wrapped lines from `top`; returns the ink box so the caller can guard it."""
    asc, desc = f.getmetrics(); step = round((asc + desc) * lead)
    y, box = top, [10 ** 6, 10 ** 6, -1, -1]
    for line in lines:
        if anchor == 'center':
            d.text((cx, y), line, font=f, fill=fill, anchor='ma', stroke_width=stroke, stroke_fill=stroke_fill)
            bb = d.textbbox((cx, y), line, font=f, anchor='ma', stroke_width=stroke)
        else:
            d.text((x, y), line, font=f, fill=fill, anchor='la', stroke_width=stroke, stroke_fill=stroke_fill)
            bb = d.textbbox((x, y), line, font=f, anchor='la', stroke_width=stroke)
        box = [min(box[0], bb[0]), min(box[1], bb[1]), max(box[2], bb[2]), max(box[3], bb[3])]
        y += step
    return box


def photo(base, ref, w, h):
    """A cover-fit crop of a real dish photo around its focus point (fx, fy), optionally zoomed."""
    im = Image.open(os.path.join(base, ref['src'])).convert('RGB')
    z = ref.get('zoom', 1.0)
    s = max(w / im.width, h / im.height) * z
    im = im.resize((max(w, round(im.width * s)), max(h, round(im.height * s))), Image.LANCZOS)
    cx, cy = ref.get('fx', 0.5) * im.width, ref.get('fy', 0.5) * im.height
    x0 = min(max(0, round(cx - w / 2)), im.width - w); y0 = min(max(0, round(cy - h / 2)), im.height - h)
    return im.crop((x0, y0, x0 + w, y0 + h))


def rounded(im, r):
    m = Image.new('L', (im.width * 3, im.height * 3), 0)
    ImageDraw.Draw(m).rounded_rectangle((0, 0, m.width - 1, m.height - 1), radius=r * 3, fill=255)
    out = im.convert('RGBA'); out.putalpha(m.resize(im.size, Image.LANCZOS)); return out


def fade_to_black(c, top, bottom):
    """Black from `bottom` down, eased in from `top`, so the photo sinks into the band like the reference cover."""
    g = Image.new('L', (1, bottom - top))
    for i in range(bottom - top):
        g.putpixel((0, i), round(255 * (i / (bottom - top)) ** 1.6))
    mask = Image.new('L', c.size, 0); mask.paste(g.resize((c.width, bottom - top)), (0, top))
    ImageDraw.Draw(mask).rectangle((0, bottom, c.width, c.height), fill=255)
    c.paste(BLACK, (0, 0, c.width, c.height), mask)


def wordmark(c, cx, cy, size, fill=WHITE):
    """The Fitsy wordmark: "fitsy" in the app's Fraunces display cut with the brand-green dot."""
    d = ImageDraw.Draw(c); f = serif(size)
    wa, wd = f.getlength('fitsy'), f.getlength('.')
    x = cx - (wa + wd) / 2
    d.text((x, cy), 'fitsy', font=f, fill=fill, anchor='lm')
    d.text((x + wa, cy), '.', font=f, fill=DOT, anchor='lm')
    return (x, cy - size * 0.55, x + wa + wd, cy + size * 0.45)


def price_tag(c, text, right, top, angle=-8):
    """The tilted yellow price tag, its corner at (right, top), as on the reference cover."""
    f = sans(70, 900, 100)
    tw = f.getlength(text); w, h = round(tw + 120), 128
    tag = Image.new('RGBA', (w + 40, h + 40), (0, 0, 0, 0)); d = ImageDraw.Draw(tag)
    d.rounded_rectangle((20, 20, 20 + w, 20 + h), radius=22, fill=YELLOW, outline=BLACK, width=7)
    d.ellipse((42, 20 + h / 2 - 11, 64, 20 + h / 2 + 11), fill=WHITE, outline=BLACK, width=5)
    d.text((20 + 84 + tw / 2, 20 + h / 2 + 2), text, font=f, fill=BLACK, anchor='mm')
    tag = tag.rotate(-angle, resample=Image.BICUBIC, expand=True)
    x, y = right - tag.width, top
    c.alpha_composite(tag, (x, y))
    return (x, y, x + tag.width, y + tag.height)


def cover(base, p):
    c = Image.new('RGBA', (W, H), BLACK)
    c.paste(photo(base, p['photo'], W, 880), (0, 0))
    fade_to_black(c, 690, 880)
    guard(price_tag(c, p['tag'], 1010, 60), SAFE, 'price tag')
    guard(wordmark(c, 540, 905, 86), SAFE, 'wordmark')
    d = ImageDraw.Draw(c)
    f, lines = fit(p['hook'], 940, 4, 92, 58, 900, 100, height=1300 - 975, lead=1.02)
    box = block(d, lines, f, 540, 975, WHITE, lead=1.02)
    guard(box, (SAFE[0], 960, SAFE[2], SAFE[3]), 'hook')
    return c


def pills(c, vals, top, h=170, w=250, gap=40, value=92, label=40):
    d = ImageDraw.Draw(c); x = (W - (3 * w + 2 * gap)) // 2
    for key, cap in (('protein', 'PROTEIN'), ('cal', 'CAL'), ('price', 'PRICE')):
        bg, fg = PILL[key]
        d.rounded_rectangle((x, top, x + w, top + h), radius=30, fill=bg)
        f, _ = fit(vals[key], w - 30, 1, value, 48, 900, 100)
        d.text((x + w / 2, top + h * 0.40), vals[key], font=f, fill=fg, anchor='mm')
        d.text((x + w / 2, top + h * 0.80), cap, font=sans(label, 800), fill=fg, anchor='mm')
        guard((x, top, x + w, top + h), SAFE, f'{key} pill')
        x += w + gap


def how_to(base, p):
    c = Image.new('RGBA', (W, H), WHITE); d = ImageDraw.Draw(c)
    d.text((540, 64), 'HOW TO ORDER', font=sans(116, 900, 100), fill=BLACK, anchor='ma')
    rows = p['steps']; top, rh = 236, 208
    # One title size and one sub-line size for all four steps: the largest every step fits at.
    ts = min(fit(f"{i + 1}.{s['title']}", 690, 2, 46, 34, 800)[0].size for i, s in enumerate(rows))
    ss = min(fit(s['sub'], 690, 1, 30, 22, 800)[0].size for s in rows)
    for i, s in enumerate(rows):
        y = top + i * rh
        c.alpha_composite(rounded(photo(base, s['photo'], 200, 176), 24), (70, y))
        tf, tl = fit(f"{i + 1}.{s['title']}", 690, 2, ts, ts, 800)
        sf, sl = fit(s['sub'], 690, 1, ss, ss, 800)
        # Measure the step on a scratch layer first so the title and sub-line sit centred on the photo, as in the reference.
        m = ImageDraw.Draw(Image.new('RGB', (W, H)))
        mb = block(m, tl, tf, 0, y, GREEN_STEP, lead=1.0, anchor='left', x=310)
        ms = block(m, sl, sf, 0, mb[3] + 10, BLACK, anchor='left', x=310)
        top_ = y + round((y + 88) - (mb[1] + ms[3]) / 2)
        box = block(d, tl, tf, 0, top_, GREEN_STEP, lead=1.0, anchor='left', x=310)
        sub = block(d, sl, sf, 0, box[3] + 10, BLACK, anchor='left', x=310)
        guard(box, SAFE, f'step {i + 1}'); guard(sub, SAFE, f'step {i + 1} line')
    pills(c, p['pills'], 1080)
    nf, nl = fit(p['note'], 960, 1, 24, 18, 500, 100)
    guard(block(d, nl, nf, 540, 1282, (107, 114, 128)), SAFE, 'note')
    return c


def phone(c, screen, y, sh, b):
    """The whole, unedited app screen in a clean iPhone frame with a soft shadow, centred on the canvas.

    The screen keeps its own aspect ratio: it is scaled, never cropped, stretched or painted over."""
    scr = Image.open(screen).convert('RGB')
    sw = round(sh * scr.width / scr.height); x = (c.width - sw - 2 * b) // 2
    r = round(sw * 0.13)
    sd = Image.new('L', c.size, 0)
    ImageDraw.Draw(sd).rounded_rectangle((x, y + 18, x + sw + 2 * b, y + 18 + sh + 2 * b), radius=r + b, fill=110)
    c.paste((0, 0, 0), (0, 0, c.width, c.height), sd.filter(ImageFilter.GaussianBlur(26)))
    ImageDraw.Draw(c).rounded_rectangle((x, y, x + sw + 2 * b - 1, y + sh + 2 * b - 1), radius=r + b, fill=(22, 26, 23), outline=(70, 76, 72), width=3)
    c.alpha_composite(rounded(scr.resize((sw, sh), Image.LANCZOS), r), (x + b, y + b))
    return (x, y, x + sw + 2 * b, y + sh + 2 * b)


def cta(base, p):
    c = Image.new('RGBA', (W, H), (239, 242, 245)); d = ImageDraw.Draw(c)
    a = p['app']
    guard(block(d, ['FIND IT IN FITSY'], sans(60, 900), 540, 26, BLACK), SAFE, 'headline')
    lf, ll = fit(a['steps_line'], 960, 1, 32, 22, 700)
    guard(block(d, ll, lf, 540, 100, (55, 65, 81)), SAFE, 'steps line')
    # As tall as the gap between the steps line and the black band allows.
    phone(c, os.path.join(base, a['screen']), 158, 900, 11)
    d = ImageDraw.Draw(c)
    d.rectangle((0, 1100, W, H), fill=BLACK)
    guard(wordmark(c, 540, 1146, 74), SAFE, 'wordmark')
    guard(block(d, ['LIKE THIS ORDER? SAVE IT IN FITSY.'], sans(44, 900), 540, 1190, WHITE), SAFE, 'band line')
    badge = Image.open(BADGE).convert('RGBA')
    bh = 58; badge = badge.resize((round(badge.width * bh / badge.height), bh), Image.LANCZOS)
    bx = 540 - badge.width // 2; c.alpha_composite(badge, (bx, 1252))
    guard((bx, 1252, bx + badge.width, 1252 + bh), SAFE, 'App Store badge')
    return c


def card(base, p):
    c = Image.new('RGBA', (W, H), BLACK)
    c.paste(photo(base, p['photo'], W, 760), (0, 0))
    fade_to_black(c, 590, 760)
    guard(price_tag(c, p['tag'], 1010, 60), SAFE, 'tag')
    guard(wordmark(c, 540, 790, 76), SAFE, 'wordmark')
    d = ImageDraw.Draw(c)
    f, lines = fit(p['hook'], 940, 3, 86, 56, 900, 100, height=1130 - 850, lead=1.02)
    asc, desc = f.getmetrics(); tall = (len(lines) - 1) * round((asc + desc) * 1.02) + asc + desc
    box = block(d, lines, f, 540, 850 + (1130 - 850 - tall) // 2, WHITE, lead=1.02)
    guard(box, (SAFE[0], 840, SAFE[2], 1135), 'hook')
    y = 1150
    for i, row in enumerate(p['rows']):
        rf, rl = fit(row, 940, 1, 34, 24, 800)
        guard(block(d, rl, rf, 540, y, YELLOW if i == 0 else (156, 163, 175)), SAFE, f'row {i + 1}')
        y += 52
    nf, nl = fit(p['note'], 940, 1, 22, 16, 500)
    guard(block(d, nl, nf, 540, 1270, (156, 163, 175)), SAFE, 'note')
    return c


def reel_frames(base, p):
    """Storyboard stills for the reel variant: hook, steps, phone tour, in the 9:16 safe area."""
    r = p['reel']; out = []
    hook = Image.new('RGBA', (RW, RH), BLACK); hook.paste(photo(base, p['photo'], RW, RH), (0, 0))
    d = ImageDraw.Draw(hook); f, lines = fit(r['hook'], 900, 3, 84, 56, 900)
    guard(block(d, lines, f, 540, 330, WHITE, stroke=7), REEL_SAFE, 'reel hook'); out.append(hook)
    steps = Image.new('RGBA', (RW, RH), BLACK); steps.paste(photo(base, dict(p['photo'], zoom=p['photo'].get('zoom', 1.0) * 1.25), RW, RH), (0, 0))
    d = ImageDraw.Draw(steps); y = 760
    # Outlined white text, the platforms' own caption style: no filled boxes that could read as buttons.
    for beat in r['beats']:
        f, lines = fit(beat, 900, 1, 64, 44, 800)
        guard(block(d, lines, f, 540, y, WHITE, stroke=6), REEL_SAFE, f'beat "{beat}"'); y += 118
    guard(block(d, ['Fitsy estimates'], sans(34, 600), 540, y + 10, WHITE, stroke=3), REEL_SAFE, 'estimate label')
    out.append(steps)
    tour = Image.new('RGBA', (RW, RH), FIELD); d = ImageDraw.Draw(tour)
    guard(block(d, [r['tour_head']], sans(56, 700), 540, 290, WHITE), REEL_SAFE, 'tour headline')
    phone(tour, os.path.join(base, p['app']['screen']), REEL_PHONE['y'], REEL_PHONE['sh'], REEL_PHONE['b'])
    out.append(tour)
    return out


def main(argv):
    ap = argparse.ArgumentParser()
    ap.add_argument('spec'); ap.add_argument('out')
    ap.add_argument('--only', default='')
    ap.add_argument('--reel-frames', action='store_true')
    a = ap.parse_args(argv)
    spec = json.load(open(a.spec)); base = os.path.dirname(os.path.abspath(a.spec))
    os.makedirs(a.out, exist_ok=True)
    only = set(filter(None, a.only.split(',')))
    for p in spec['posts']:
        if only and p['id'] not in only:
            continue
        check_post(p)
        if p['kind'] == 'carousel':
            slides = [cover(base, p), how_to(base, p), cta(base, p)]
            for i, s in enumerate(slides, 1):
                s.convert('RGB').save(os.path.join(a.out, f"{p['id']}-{i}.png"))
            if a.reel_frames and p.get('reel'):
                for i, s in enumerate(reel_frames(base, p), 1):
                    s.convert('RGB').save(os.path.join(a.out, f"{p['id']}-reel-{i}.png"))
        elif p['kind'] == 'card':
            card(base, p).convert('RGB').save(os.path.join(a.out, f"{p['id']}.png"))
        else:
            raise ValueError(f"{p['id']}: unknown kind {p['kind']}")
        print(p['id'], 'ok')


if __name__ == '__main__':
    main(sys.argv[1:])
