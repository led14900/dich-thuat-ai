"""Sinh bộ logo Dịch AI (hướng D thoại) từ hai bản gốc: symbol hình học + wordmark outline từ Be Vietnam Pro ExtraBold."""
import os, sys
from fontTools.ttLib import TTFont
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.pens.boundsPen import BoundsPen
OUT = sys.argv[1] if len(sys.argv) > 1 else 'out'
os.makedirs(OUT, exist_ok=True)
NAVY, TEAL, WHITE, TEAL_D = '#0b2545', '#0e9f9a', '#ffffff', '#2bbfb8'
f = lambda v: (f"{v:.2f}".rstrip('0').rstrip('.') or '0')

# ---------- symbol gốc trên lưới 64 ----------
D_PATH = 'M12 8H33A21 21 0 0 1 33 50H23L12 58ZM22 18H32A11 11 0 0 1 32 40H22Z'
DOT = (47, 57, 4.5)

def tx_path(d, s, ox, oy):
    """Co giãn path symbol (chỉ lệnh M H L A Z dùng ở trên)."""
    import re
    out, toks = [], re.findall(r'[MHLAZ]|-?\d+(?:\.\d+)?', d)
    i = 0
    while i < len(toks):
        c = toks[i]; i += 1
        if c == 'M' or c == 'L':
            x, y = float(toks[i]), float(toks[i+1]); i += 2
            out.append(f"{c}{f(x*s+ox)} {f(y*s+oy)}")
        elif c == 'H':
            out.append(f"H{f(float(toks[i])*s+ox)}"); i += 1
        elif c == 'A':
            rx, ry, rot, la, sw, x, y = toks[i:i+7]; i += 7
            out.append(f"A{f(float(rx)*s)} {f(float(ry)*s)} 0 {la} {sw} {f(float(x)*s+ox)} {f(float(y)*s+oy)}")
        elif c == 'Z':
            out.append('Z')
    return ''.join(out)

def sym_shapes(s=1, ox=0, oy=0, ink=NAVY, dot=TEAL):
    cx, cy, r = DOT
    return (f'<path fill-rule="evenodd" fill="{ink}" d="{tx_path(D_PATH, s, ox, oy)}"/>'
            f'<circle cx="{f(cx*s+ox)}" cy="{f(cy*s+oy)}" r="{f(r*s)}" fill="{dot}"/>')

def svg(w, h, body, title='Dịch AI'):
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {f(w)} {f(h)}" role="img" aria-label="{title}">'
            f'<title>{title}</title>{body}</svg>\n')

# ---------- wordmark ----------
font = TTFont(sys.argv[2] if len(sys.argv) > 2 else 'BeVietnamPro-ExtraBold.ttf')
gs, cmap, upm = font.getGlyphSet(), font.getBestCmap(), font['head'].unitsPerEm
hmtx = font['hmtx']
SIZE = 100; k = SIZE / upm
TRACK = -12  # phần nghìn cỡ chữ, khít nhẹ cho cỡ lớn
KERN = {('A', 'I'): 10}
CAP = font['OS/2'].sCapHeight * k
def glyph(ch): return cmap[ord(ch)]
def bounds(gn):
    bp = BoundsPen(gs); gs[gn].draw(bp); return bp.bounds
# Vị trí chấm dấu nặng lấy theo glyph "ị" của font để đúng chỗ người đọc quen
_, ymin_nang, _, _ = bounds(glyph('ị'))
TEXT = 'Dıch AI'
def wordmark_shapes(ox, base, ink, dot):
    x, parts, dotc = 0.0, [], None
    for i, ch in enumerate(TEXT):
        gn = glyph(ch)
        # Vẽ chữ i có chấm trên (đúng chữ "ị"); bề rộng thân lấy từ ı không chấm để đặt chấm teal dưới
        draw_gn = glyph('i') if ch == 'ı' else gn
        if ch != ' ':
            pen = SVGPathPen(gs, ntos=f)
            gs[draw_gn].draw(TransformPen(pen, (k, 0, 0, -k, ox + x, base)))
            parts.append(pen.getCommands())
        if ch == 'ı':
            b = bounds(gn); stem_w = (b[2]-b[0])*k
            r = stem_w * 0.5
            dotc = (ox + x + (b[0]+b[2])/2*k, base - ymin_nang*k - r*0 + 0, r)
        adv = hmtx[gn][0] * k + TRACK/1000*SIZE
        if i+1 < len(TEXT): adv += KERN.get((ch, TEXT[i+1]), 0)/1000*SIZE
        x += adv
    width = x - TRACK/1000*SIZE
    cx, ybot, r = dotc
    cy = ybot - r  # đáy chấm trùng đáy dấu nặng của font
    body = f'<path fill="{ink}" d="{" ".join(parts)}"/><circle cx="{f(cx)}" cy="{f(cy)}" r="{f(r)}" fill="{dot}"/>'
    return body, width, ybot, cy

THEMES = {'': (NAVY, TEAL), '-dark': (WHITE, TEAL_D), '-mono': ('currentColor', 'currentColor')}
files = {}
# Symbol: viewBox cắt sát hộp bao (x12..56, y8..61.5) + lề 2
for sfx, (ink, dot) in THEMES.items():
    files[f'dich-ai-symbol{sfx}.svg'] = svg(64, 64, sym_shapes(1, -2, -2.75, ink, dot), 'Dịch AI')
# căn giữa symbol trong 64: hộp bao x12..56 (giữa 34), y8..61.5 (giữa 34.75) -> dời (-2, -2.75)

PAD = 4
for sfx, (ink, dot) in THEMES.items():
    base = PAD + CAP
    body, w, ybot, _ = wordmark_shapes(PAD, base, ink, dot)
    files[f'dich-ai-wordmark{sfx}.svg'] = svg(w + 2*PAD, ybot + PAD, body)

# Lockup ngang: thân D cao 1.15 cap; tâm chấm symbol trùng tâm chấm dấu nặng của chữ
S_H = 1.15 * CAP / 42
GAP = 0.4 * CAP
for sfx, (ink, dot) in THEMES.items():
    _, _, _, dcy0 = wordmark_shapes(0, 0, ink, dot)  # tâm chấm so với baseline
    top = PAD
    oy = top - 8*S_H
    dot_y = oy + 57*S_H
    base = dot_y - dcy0
    ox = PAD - 12*S_H
    sym = sym_shapes(S_H, ox, oy, ink, dot)
    sym_right = ox + 56*S_H
    body, w, ybot, _ = wordmark_shapes(sym_right + GAP, base, ink, dot)
    H = max(oy + 61.5*S_H, ybot) + PAD
    files[f'dich-ai-lockup-ngang{sfx}.svg'] = svg(sym_right + GAP + w + PAD, H, sym + body)

# Lockup dọc: symbol trên, chữ dưới, căn giữa
for sfx, (ink, dot) in THEMES.items():
    _, w, _, _ = wordmark_shapes(0, 0, ink, dot)
    s = 1.9 * CAP / 42
    W = w + 2*PAD
    ox = W/2 - 34*s
    oy = PAD - 8*s
    sym = sym_shapes(s, ox, oy, ink, dot)
    base = oy + 61.5*s + 0.55*CAP + CAP
    body, _, ybot, _ = wordmark_shapes(PAD, base, ink, dot)
    files[f'dich-ai-lockup-doc{sfx}.svg'] = svg(W, ybot + PAD, sym + body)

# App icon / favicon: nền navy bo góc, D trắng, chấm teal sáng
def tile(scale, rx, dot=TEAL_D):
    s = scale
    ox, oy = 32 - 34*s, 32 - 34.75*s
    bg = f'<rect width="64" height="64" rx="{rx}" fill="{NAVY}"/>'
    return svg(64, 64, bg + sym_shapes(s, ox, oy, WHITE, dot))
files['dich-ai-app-icon.svg'] = tile(0.78, 14)
files['dich-ai-favicon.svg'] = tile(0.86, 14)
files['dich-ai-maskable.svg'] = tile(0.6, 0)

for n, c in files.items():
    open(os.path.join(OUT, n), 'w').write(c)
print('\n'.join(sorted(files)))
print('CAP', CAP)
