#!/usr/bin/env python3
"""Spell Duel art pack generator.

Every asset in this folder is drawn by code: character grids, scanline spans and
tiny geometry helpers that end up as crisp-edged SVG rects. No image models, no
stock art, no dependencies beyond the Python standard library.

    python3 art/gen_art.py        # rebuilds shipped SVGs into public/art/
                                  # preview.html stays under art/
"""
import math, os, random

HERE = os.path.dirname(os.path.abspath(__file__))
# Shipped game assets live next to art.css under public/art/.
OUT = os.path.normpath(os.path.join(HERE, "..", "public", "art"))
# Preview page stays out of public/ (paths point at ../public/art/).
PREVIEW_ROOT = HERE
ASSET_HREF = "../public/art"

def out(path, text, *, root=None):
    base = OUT if root is None else root
    full = os.path.join(base, path)
    os.makedirs(os.path.dirname(full) if os.path.dirname(full) else base, exist_ok=True)
    with open(full, "w", encoding="utf-8") as f:
        f.write(text)

# ----------------------------------------------------------------- colour helpers
def hex2rgb(h):
    h = h.lstrip("#")
    return tuple(int(h[i:i + 2], 16) for i in (0, 2, 4))

def rgb2hex(r, g, b):
    return "#%02x%02x%02x" % (max(0, min(255, round(r))), max(0, min(255, round(g))), max(0, min(255, round(b))))

def mix(a, b, t):
    ra, rb = hex2rgb(a[:7]), hex2rgb(b[:7])
    return rgb2hex(*[ra[i] + (rb[i] - ra[i]) * t for i in range(3)])

def dark(c, t=0.45, toward="#05030f"):
    return mix(c, toward, t)

def light(c, t=0.35, toward="#ffffff"):
    return mix(c, toward, t)

def is_solid(c):
    return c is not None and len(c) == 7

# ----------------------------------------------------------------- pixel canvas
class Px:
    """A grid of colours. None = transparent. 8-digit hex (#rrggbbaa) = translucent glow pixel."""
    def __init__(self, w, h):
        self.w, self.h = w, h
        self.g = [[None] * w for _ in range(h)]

    def set(self, x, y, c):
        x, y = int(x), int(y)
        if 0 <= x < self.w and 0 <= y < self.h:
            self.g[y][x] = c

    def get(self, x, y):
        if 0 <= x < self.w and 0 <= y < self.h:
            return self.g[y][x]
        return None

    def span(self, y, x0, x1, c):
        for x in range(x0, x1 + 1):
            self.set(x, y, c)

    def sym(self, y, hw, c, cx2=29):
        """horizontally symmetric span of width 2*hw about the centre line (cx2 = x_left + x_right)."""
        self.span(y, cx2 // 2 - hw + 1, (cx2 + 1) // 2 + hw - 1, c)

    def rect(self, x0, y0, x1, y1, c):
        for y in range(y0, y1 + 1):
            self.span(y, x0, x1, c)

    def disc(self, cx, cy, r, c, under=None):
        for y in range(int(cy - r - 1), int(cy + r + 2)):
            for x in range(int(cx - r - 1), int(cx + r + 2)):
                if (x + 0.5 - cx) ** 2 + (y + 0.5 - cy) ** 2 <= r * r:
                    if under is None or self.get(x, y) is None:
                        self.set(x, y, c)

    def line(self, x0, y0, x1, y1, c, w=1.0):
        """thick line: every pixel whose centre is within w/2 of the segment."""
        dx, dy = x1 - x0, y1 - y0
        L2 = dx * dx + dy * dy or 1
        r = w / 2.0
        for y in range(int(min(y0, y1) - r - 1), int(max(y0, y1) + r + 2)):
            for x in range(int(min(x0, x1) - r - 1), int(max(x0, x1) + r + 2)):
                px, py = x + 0.5, y + 0.5
                t = max(0, min(1, ((px - x0) * dx + (py - y0) * dy) / L2))
                if (px - x0 - t * dx) ** 2 + (py - y0 - t * dy) ** 2 <= r * r + 0.01:
                    self.set(x, y, c)

    def stamp(self, rows, ox, oy, pal):
        for j, row in enumerate(rows):
            for i, ch in enumerate(row):
                if ch != "." and ch != " ":
                    self.set(ox + i, oy + j, pal[ch] if isinstance(pal, dict) else pal)

    def paste(self, other, ox=0, oy=0):
        for y in range(other.h):
            for x in range(other.w):
                if other.g[y][x] is not None:
                    self.set(ox + x, oy + y, other.g[y][x])

    def copy(self):
        n = Px(self.w, self.h)
        n.g = [row[:] for row in self.g]
        return n

    def flip(self):
        n = Px(self.w, self.h)
        n.g = [row[::-1] for row in self.g]
        return n

    def shift_rows(self, y0, y1, dx):
        """slide rows y0..y1 sideways (used for leaning / hit frames)."""
        n = self.copy()
        for y in range(y0, y1 + 1):
            for x in range(self.w):
                n.g[y][x] = None
        for y in range(y0, y1 + 1):
            for x in range(self.w):
                if self.g[y][x] is not None:
                    n.set(x + dx, y, self.g[y][x])
        return n

    def outline(self, fixed=None, strength=0.62):
        """selective outline: each empty pixel touching art takes a dark shade of its neighbour."""
        add = {}
        for y in range(self.h):
            for x in range(self.w):
                if self.g[y][x] is not None:
                    continue
                best = None
                for dx, dy in ((0, -1), (-1, 0), (1, 0), (0, 1)):
                    c = self.get(x + dx, y + dy)
                    if is_solid(c):
                        best = c if best is None else mix(best, c, 0.5)
                if best is not None:
                    add[(x, y)] = fixed or dark(best, strength, "#04020c")
        for (x, y), c in add.items():
            self.g[y][x] = c

    def tint(self, toward, t):
        for y in range(self.h):
            for x in range(self.w):
                c = self.g[y][x]
                if is_solid(c) and sum(hex2rgb(c)) > 150:
                    self.g[y][x] = mix(c, toward, t)

    def recolor(self, mapping):
        for y in range(self.h):
            for x in range(self.w):
                c = self.g[y][x]
                if c in mapping:
                    self.g[y][x] = mapping[c]

    def paths(self, ox=0, oy=0):
        """merge horizontal runs into one <path> per colour."""
        runs = {}
        for y in range(self.h):
            x = 0
            while x < self.w:
                c = self.g[y][x]
                if c is None:
                    x += 1
                    continue
                x2 = x
                while x2 + 1 < self.w and self.g[y][x2 + 1] == c:
                    x2 += 1
                runs.setdefault(c, []).append("M%d %dh%dv1h-%dz" % (x + ox, y + oy, x2 - x + 1, x2 - x + 1))
                x = x2 + 1
        res = []
        for c, segs in runs.items():
            if len(c) == 9:
                res.append('<path fill="%s" fill-opacity="%.2f" d="%s"/>' % (c[:7], int(c[7:], 16) / 255, "".join(segs)))
            else:
                res.append('<path fill="%s" d="%s"/>' % (c, "".join(segs)))
        return "".join(res)

    def svg(self, scale=1, title=None, extra=""):
        t = '<title>%s</title>' % title if title else ""
        return ('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 %d %d" width="%d" height="%d" '
                'shape-rendering="crispEdges" role="img">%s%s%s</svg>\n') % (
            self.w, self.h, self.w * scale, self.h * scale, t, extra, self.paths())

def sheet_svg(frames, scale=1, title=None):
    w, h = frames[0].w, frames[0].h
    body = "".join(f.paths(i * w, 0) for i, f in enumerate(frames))
    t = '<title>%s</title>' % title if title else ""
    return ('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 %d %d" width="%d" height="%d" '
            'shape-rendering="crispEdges" role="img">%s%s</svg>\n') % (w * len(frames), h, w * len(frames) * scale, h * scale, t, body)

# ----------------------------------------------------------------- shared palette
INK = "#05030f"
NIGHT = ["#05031a", "#0a0630", "#120a44", "#1c1160", "#2b1a82", "#43279f"]
MOON = "#efeaff"
GLOWC = {"cyan": "#7df9ff", "violet": "#a78bfa", "ember": "#ff8a3d", "gold": "#ffd75e"}

# ================================================================= SPRITES (32x32)
S = 32
CX2 = 29          # symmetric centre between x=14 and x=15

PAL_PLAYER = dict(
    hat="#6a3cc9", hat_l="#9a6fff", hat_d="#42247f", band="#ffd25a", star="#ffe9a0",
    skin="#f0c7a0", skin_d="#c58f6d", beard="#f3f0ff", beard_d="#b4aed6", eye="#7df9ff",
    robe="#6a3cc9", robe_l="#8f67ee", robe_d="#432585", trim="#ffd25a", trim_d="#c8922c",
    boot="#241638", wood="#8d5a36", wood_d="#563521", orb="#7df9ff", orb_c="#ffffff", orb_g="#7df9ff",
    claw="#ffd25a")

PAL_RIVAL = dict(
    hood="#b8301e", hood_l="#e2552e", hood_d="#6f1814", void="#0b0306", eye="#ffe27a",
    horn="#efdcb8", horn_d="#a98a62", robe="#a42a1c", robe_l="#d1472a", robe_d="#5f1511",
    metal="#2b2433", metal_l="#4c4258", trim="#ff9a3d", trim_d="#c25a1c", gem="#ffcf4a",
    boot="#1a0d12", wood="#4a3a3a", wood_d="#2a2020", orb="#ff5a2b", orb_c="#ffe9a8", orb_g="#ff7a2b",
    claw="#2b2433")

def shade_robe(cv, y, x0, x1, P, k_robe="robe", k_l="robe_l", k_d="robe_d", fold=None):
    cv.span(y, x0, x1, P[k_robe])
    cv.set(x0 + 1, y, P[k_l])
    cv.set(x0 + 2, y, P[k_l]) if (y % 2 == 0) else None
    cv.set(x1, y, P[k_d]); cv.set(x1 - 1, y, P[k_d])
    if fold:
        for fx in fold:
            cv.set(fx, y, P[k_d])

def draw_limb(cv, p0, p1, w, color, light_c, dark_c):
    cv.line(p0[0], p0[1], p1[0], p1[1], dark_c, w)
    cv.line(p0[0] - 0.3, p0[1] - 0.3, p1[0] - 0.3, p1[1] - 0.3, color, max(1, w - 1))

def draw_staff(cv, P, base, tip, orb_r, glow, flare, style):
    """staff from base (x,y) to tip (x,y); orb sits on top. style 'wiz' or 'sorc'."""
    bx, by = base; tx, ty = tip
    cv.line(bx, by, tx, ty, P["wood_d"], 2.2)
    cv.line(bx - 0.35, by, tx - 0.35, ty, P["wood"], 1.2)
    if style == "sorc":                      # twisted bands
        for k in range(3):
            t = 0.35 + k * 0.18
            x = bx + (tx - bx) * t; y = by + (ty - by) * t
            cv.set(x - 1, y, P["trim"]); cv.set(x, y + 1, P["trim_d"])
    # orb above the tip
    ox, oy = tx + 0.0, ty - orb_r - 0.5
    # claws
    cv.set(ox - orb_r, oy + orb_r - 0.5, P["claw"]); cv.set(ox + orb_r - 1, oy + orb_r - 0.5, P["claw"])
    cv.set(ox - orb_r - 1 + 1, oy + orb_r - 1.5, P["claw"]); cv.set(ox + orb_r, oy + orb_r - 1.5, P["claw"])
    # glow halo (dither)
    gr = orb_r + glow
    for y in range(int(oy - gr - 1), int(oy + gr + 2)):
        for x in range(int(ox - gr - 1), int(ox + gr + 2)):
            d = math.hypot(x + 0.5 - ox, y + 0.5 - oy)
            if orb_r < d <= gr and cv.get(x, y) is None:
                if d <= orb_r + 1.2 or (x + y) % 2 == 0:
                    cv.set(x, y, P["orb_g"] + ("70" if d <= orb_r + 1.2 else "40"))
    if style == "sorc":
        # faceted crystal
        pts = [(ox, oy - orb_r - 0.5), (ox + orb_r + 0.2, oy), (ox, oy + orb_r + 0.5), (ox - orb_r - 0.2, oy)]
        for y in range(int(oy - orb_r - 2), int(oy + orb_r + 3)):
            for x in range(int(ox - orb_r - 2), int(ox + orb_r + 3)):
                dd = abs(x + 0.5 - ox) / (orb_r + 0.4) + abs(y + 0.5 - oy) / (orb_r + 0.9)
                if dd <= 1:
                    cv.set(x, y, P["orb"] if x + 0.5 >= ox else dark(P["orb"], 0.35))
        cv.set(ox - 0.5, oy - 1, P["orb_c"]); cv.set(ox - 0.5, oy, P["orb_c"])
    else:
        cv.disc(ox, oy, orb_r, P["orb"])
        cv.disc(ox - 0.4, oy - 0.4, max(1.0, orb_r - 1.4), light(P["orb"], 0.5))
        cv.set(ox - 1, oy - 1, P["orb_c"])
    if flare:
        # four little rays
        for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            for k in range(int(orb_r + 1), int(orb_r + 1 + flare)):
                cv.set(ox - 0.5 + dx * k, oy - 0.5 + dy * k, P["orb_c"])
    return ox, oy

def draw_robe(cv, P, dy_body=0, sorc=False):
    r = P
    rows = {18: 6, 19: 7, 20: 7, 21: 7, 22: 7, 23: 7, 24: 8, 25: 8, 26: 8, 27: 9, 28: 9, 29: 9}
    if sorc:
        rows = {17: 8, 18: 8, 19: 8, 20: 7, 21: 7, 22: 7, 23: 7, 24: 8, 25: 8, 26: 9, 27: 9, 28: 10, 29: 10}
    for y, hw in rows.items():
        x0 = CX2 // 2 - hw + 1; x1 = (CX2 + 1) // 2 + hw - 1
        fold = [14, 15] if y >= 24 else ([14] if y >= 20 else None)
        shade_robe(cv, y, x0, x1, r, fold=fold)
    # belt
    for x in range(8, 22):
        cv.set(x, 23, r["trim"])
    cv.set(14, 23, r["gem"] if "gem" in r else r["trim_d"]); cv.set(15, 23, r["gem"] if "gem" in r else r["trim_d"])
    cv.set(14, 22, r["trim_d"]); cv.set(15, 22, r["trim_d"])
    # hem trim
    hw = rows[29]
    for x in range(CX2 // 2 - hw + 1, (CX2 + 1) // 2 + hw):
        cv.set(x, 29, r["trim"] if x % 2 == 0 else r["trim_d"])
    # boots
    for y in (30, 31):
        cv.span(y, 9, 13, r["boot"]); cv.span(y, 16, 20, r["boot"])
    cv.set(9, 30, light(r["boot"], 0.25)); cv.set(16, 30, light(r["boot"], 0.25))

def draw_wizard_head(cv, P, dy, frame_blink=False, hurt=False, tip_dx=0):
    d = dy
    # hat cone (tip droops right)
    spans = {1: (21, 23), 2: (18, 22), 3: (16, 21), 4: (14, 20), 5: (13, 19), 6: (12, 19), 7: (11, 19), 8: (10, 19)}
    for y, (a, b) in spans.items():
        sh = tip_dx if y <= 3 else 0
        cv.span(y + d, a + sh, b + sh, P["hat"])
        cv.set(a + sh, y + d, P["hat_l"]); cv.set(b + sh, y + d, P["hat_d"]);
        if b - a > 3: cv.set(b - 1 + sh, y + d, P["hat_d"])
    cv.span(9 + d, 10, 19, P["band"]); cv.span(9 + d, 18, 19, P["trim_d"])
    cv.set(14, 9 + d, P["trim_d"]); cv.set(15, 9 + d, P["trim_d"]); cv.set(14, 9 + d, P["band"])
    # stars on hat
    cv.set(14, 6 + d, P["star"])
    cv.set(16, 4 + d, P["star"]); cv.set(12, 8 + d, P["star"])
    # brim
    cv.span(10 + d, 6, 23, P["hat"]); cv.span(10 + d, 6, 8, P["hat_l"]); cv.span(10 + d, 21, 23, P["hat_d"])
    cv.span(11 + d, 7, 22, P["hat_d"]); cv.span(11 + d, 9, 10, P["hat"])
    # face
    cv.span(12 + d, 10, 19, P["skin_d"])
    cv.span(13 + d, 10, 19, P["skin"]); cv.span(14 + d, 10, 19, P["skin"])
    if hurt:
        for ex in (12, 17):
            cv.set(ex, 13 + d, INK); cv.set(ex + 1, 14 + d, INK)
        cv.set(12, 14 + d, INK); cv.set(13, 13 + d, INK); cv.set(17, 14 + d, INK); cv.set(16, 13 + d, INK)
    elif frame_blink:
        cv.span(14 + d, 11, 13, INK); cv.span(14 + d, 16, 18, INK)
    else:
        for ex in (12, 17):
            cv.set(ex, 13 + d, P["eye"]); cv.set(ex, 14 + d, light(P["eye"], 0.6))
        cv.set(11, 13 + d, INK); cv.set(18, 13 + d, INK)
    cv.set(14, 14 + d, P["skin_d"]); cv.set(15, 14 + d, P["skin_d"])
    # beard
    cv.span(15 + d, 10, 19, P["beard"])
    for y, hw in ((16, 5), (17, 5), (18, 4), (19, 4), (20, 3), (21, 2), (22, 1)):
        cv.sym(y + d, hw, P["beard"])
    for y, hw in ((16, 5), (17, 5), (18, 4), (19, 4), (20, 3), (21, 2), (22, 1)):
        cv.set(14 + hw, y + d, P["beard_d"]); cv.set(15 - hw, y + d, P["beard"])
    cv.set(14, 16 + d, P["beard_d"]); cv.set(15, 16 + d, P["beard_d"])
    if hurt:
        cv.rect(14, 16 + d, 15, 17 + d, INK)     # open mouth

def draw_sorc_head(cv, P, dy, hurt=False, blink=False):
    d = dy
    hood = {2: 1, 3: 3, 4: 4, 5: 5, 6: 6, 7: 6, 8: 6, 9: 6, 10: 6, 11: 6, 12: 6, 13: 6, 14: 6, 15: 7, 16: 7}
    for y, hw in hood.items():
        cv.sym(y + d, hw, P["hood"])
        x0 = CX2 // 2 - hw + 1; x1 = (CX2 + 1) // 2 + hw - 1
        cv.set(x0, y + d, P["hood_l"]); cv.set(x0 + 1, y + d, P["hood_l"]) if y < 8 else None
        cv.set(x1, y + d, P["hood_d"]); cv.set(x1 - 1, y + d, P["hood_d"])
    # dark opening
    for y, hw in ((7, 3), (8, 4), (9, 4), (10, 4), (11, 4), (12, 3), (13, 3), (14, 2)):
        cv.sym(y + d, hw, P["void"])
    # rim light inside hood
    cv.sym(6 + d, 4, P["hood_d"]); cv.sym(6 + d, 3, P["hood_d"])
    # eyes: angry slant
    if hurt:
        for x in (11, 12, 17, 18):
            cv.set(x, 10 + d, P["hood_d"])
        cv.set(13, 11 + d, P["hood_d"]); cv.set(16, 11 + d, P["hood_d"])
    elif blink:
        for (x, y) in ((11, 9), (12, 10), (13, 11), (18, 9), (17, 10), (16, 11)):
            cv.set(x, y + d, P["trim_d"])
    else:
        for (x, y) in ((11, 9), (12, 10), (13, 11)):
            cv.set(x, y + d, P["eye"])
        for (x, y) in ((18, 9), (17, 10), (16, 11)):
            cv.set(x, y + d, P["eye"])
        cv.set(12, 11 + d, P["trim"] + "90"); cv.set(17, 11 + d, P["trim"] + "90")
    if hurt:
        cv.rect(14, 13 + d, 15, 13 + d, P["trim"])
    # horns
    for side in (-1, 1):
        base = 9 if side < 0 else 20
        hx = [(base, 5), (base + side * 0, 4)]
        pts = [(9, 6), (8, 5), (7, 4), (7, 3), (7, 2), (8, 1), (9, 1)] if side < 0 else [(20, 6), (21, 5), (22, 4), (22, 3), (22, 2), (21, 1), (20, 1)]
        for i, (x, y) in enumerate(pts):
            cv.set(x, y + d, P["horn"])
            cv.set(x + (1 if side < 0 else -1), y + d, P["horn_d"]) if i < 3 else None
        cv.set(*(pts[-1][0], pts[-1][1] + d), P["horn_d"])
    # ember sigil on forehead
    cv.set(14, 5 + d, P["gem"]); cv.set(15, 5 + d, P["gem"]); cv.set(14, 4 + d, P["trim"]); cv.set(15, 4 + d, P["trim"])
    # shoulder pauldrons
    for y, (a, b) in {15: (5, 7), 16: (4, 9), 17: (4, 9)}.items():
        cv.span(y + d if y == 15 else y, a, b, P["metal"]); cv.span(y + d if y == 15 else y, a, a + 1, P["metal_l"])
    for y, (a, b) in {15: (22, 24), 16: (20, 25), 17: (20, 25)}.items():
        cv.span(y + d if y == 15 else y, a, b, P["metal"]); cv.span(y + d if y == 15 else y, b - 1, b, P["metal"])
    for x in (4, 5, 24, 25):
        cv.set(x, 14, P["metal_l"])
    cv.set(4, 13, P["trim"]); cv.set(25, 13, P["trim"])
    cv.span(17, 4, 9, P["trim_d"]); cv.span(17, 20, 25, P["trim_d"])
    # chest sigil
    cv.set(14, 20, P["gem"]); cv.set(15, 20, P["gem"]); cv.set(14, 19, P["trim"]); cv.set(15, 19, P["trim"]); cv.set(14, 21, P["trim"]); cv.set(15, 21, P["trim"])

# pose table: (body_dy, blink, hurt, right hand pos, left hand pos, staff (base, tip), orb radius, glow, flare, lean_x)
POSES = {
    "idle0": dict(dy=0, hand_r=(26, 22), hand_l=(6, 26), staff=((27.5, 31), (27.5, 9)), orb=3, glow=1, flare=0),
    "idle1": dict(dy=1, hand_r=(26, 22), hand_l=(6, 26), staff=((27.5, 31), (27.5, 9)), orb=3, glow=2, flare=0, tip=1),
    "cast0": dict(dy=0, hand_r=(26, 19), hand_l=(6, 21), staff=((27.5, 29), (27.5, 7)), orb=3, glow=2, flare=1, lspark=1),
    "cast1": dict(dy=0, hand_r=(26, 16), hand_l=(5, 15), staff=((26.5, 27), (26.5, 9)), orb=4, glow=3, flare=2, lspark=2),
    "cast2": dict(dy=0, hand_r=(28, 18), hand_l=(8, 16), staff=((26.5, 29), (29, 13)), orb=4, glow=3, flare=3, lspark=3, lean=1),
    "hit":   dict(dy=1, hand_r=(26, 17), hand_l=(5, 14), staff=((28, 30), (25.5, 11)), orb=3, glow=0, flare=0, hurt=True, lean=-2),
}
FRAME_ORDER = ["idle0", "idle1", "cast0", "cast1", "cast2", "hit"]

def sprite_wizard(kind, pose):
    p = POSES[pose]
    cv = Px(S, S)
    P = PAL_PLAYER if kind == "player" else PAL_RIVAL
    sorc = kind == "rival"
    d = p["dy"]
    draw_robe(cv, P, sorc=sorc)
    # arms (sleeves) - left, free hand
    hl, hr = p["hand_l"], p["hand_r"]
    sh_l, sh_r = (8, 19 + d), (21, 19 + d)
    if sorc:
        sh_l, sh_r = (7, 18 + d), (22, 18 + d)
    sleeve = P["robe"]; sleeve_l = P["robe_l"]; sleeve_d = P["robe_d"]
    draw_limb(cv, sh_l, hl, 3.4, sleeve, sleeve_l, sleeve_d)
    cv.disc(hl[0] + 0.5, hl[1] + 0.8, 1.6, P["skin"] if not sorc else P["metal_l"])
    cv.set(hl[0], hl[1] - 1, P["trim"]); cv.set(hl[0] + 1, hl[1] - 1, P["trim_d"])
    if p.get("lspark"):
        n = p["lspark"]
        sp = GLOWC["cyan"] if not sorc else "#ffb347"
        cv.set(hl[0] - 1, hl[1] - 3, sp); cv.set(hl[0] - 1, hl[1] - 4, sp); cv.set(hl[0] - 2, hl[1] - 3, sp) ; cv.set(hl[0], hl[1] - 3, sp)
        if n > 1:
            cv.set(hl[0] - 3, hl[1] - 5, sp + ""); cv.set(hl[0] + 1, hl[1] - 5, sp)
        if n > 2:
            cv.set(hl[0] - 4, hl[1] - 2, sp); cv.set(hl[0] - 2, hl[1] - 6, sp); cv.set(hl[0] + 2, hl[1] - 3, sp)
    # head
    if sorc:
        draw_sorc_head(cv, P, d, hurt=p.get("hurt", False), blink=(pose == "idle1"))
    else:
        draw_wizard_head(cv, P, d, hurt=p.get("hurt", False), tip_dx=p.get("tip", 0))
    # staff + right arm
    ox, oy = draw_staff(cv, P, p["staff"][0], p["staff"][1], p["orb"], p["glow"], p["flare"], "sorc" if sorc else "wiz")
    draw_limb(cv, sh_r, hr, 3.4, sleeve, sleeve_l, sleeve_d)
    cv.disc(hr[0] + 1.2, hr[1] + 0.6, 1.7, P["skin"] if not sorc else P["metal_l"])
    cv.set(hr[0] + 0, hr[1] + 0, P["skin_d"] if not sorc else P["metal"])
    # lean
    lean = p.get("lean", 0)
    if lean:
        cv = cv.shift_rows(0, 22, lean)
        if lean < 0:
            cv = cv.shift_rows(23, 25, lean // 2)
    if p.get("hurt"):
        cv.tint("#ffffff", 0.3)
    cv.outline()
    if p.get("hurt"):
        for (x, y) in ((3, 6), (26, 5), (2, 19), (28, 20)):
            cv.set(x, y, "#fff4b0"); cv.set(x + 1, y, "#fff4b0"); cv.set(x, y - 1, "#fff4b0"); cv.set(x, y + 1, "#fff4b0")
    if kind == "rival":
        cv = cv.flip()
    return cv

# ---- training dummy
def sprite_dummy(pose):
    cv = Px(S, S)
    wood, wood_d, wood_l = "#9a6a3e", "#5f3c22", "#c18d57"
    straw, straw_d = "#d9b25f", "#a8802f"
    cloth, cloth_d = "#b9a07a", "#82694a"
    red, red_d = "#d23a3a", "#8c1d24"
    lean = {"idle0": 0, "idle1": 0, "hit": 1}[pose]
    # base: stone-ish plinth
    cv.span(30, 8, 21, "#4a4560"); cv.span(31, 7, 22, "#38344c"); cv.span(29, 10, 19, "#6a6485")
    cv.span(29, 10, 12, "#8a84a8")
    # post
    cv.rect(14, 15, 15, 29, wood); cv.rect(14, 15, 14, 29, wood_l); cv.rect(15, 15, 15, 29, wood_d)
    # cross arms
    cv.rect(4, 17, 25, 19, wood); cv.rect(4, 17, 25, 17, wood_l); cv.rect(4, 19, 25, 19, wood_d)
    for x in (4, 25): cv.rect(x, 16, x, 20, wood_d)
    # straw tufts at wrists
    for x0 in (2, 26):
        for k in range(4):
            cv.line(x0 + 1, 18, x0 + (k - 1.5) * 0.9, 20.5 + (k % 2), straw if k % 2 else straw_d, 1)
    # torso: burlap sack with target
    for y, hw in ((15, 5), (16, 6), (17, 6), (18, 6), (19, 6), (20, 6), (21, 6), (22, 5), (23, 5), (24, 4), (25, 4)):
        cv.sym(y, hw, cloth)
        x0 = 15 - hw; x1 = 14 + hw
        cv.set(x0, y, "#d8c19a"); cv.set(x1, y, cloth_d); cv.set(x1 - 1, y, cloth_d)
    # stitches
    for y in range(17, 24, 2):
        cv.set(9, y, cloth_d)
    # target on chest
    cx, cy = 14.5, 20.5
    for y in range(14, 28):
        for x in range(8, 22):
            d = math.hypot(x + 0.5 - cx, y + 0.5 - cy)
            if 15 <= y <= 25 and cv.get(x, y) not in (None,) :
                if d <= 1.2: cv.set(x, y, "#fff3c2")
                elif d <= 2.4: cv.set(x, y, red)
                elif d <= 3.4: cv.set(x, y, "#f2e9d0")
                elif d <= 4.4 and abs(x + 0.5 - cx) <= 5 : cv.set(x, y, red_d)
    # head: sack with stitched X face
    for y, hw in ((3, 2), (4, 4), (5, 5), (6, 5), (7, 5), (8, 5), (9, 5), (10, 4), (11, 3), (12, 3)):
        cv.sym(y, hw, "#d1b88f")
        cv.set(15 - hw, y, "#ead5ae"); cv.set(14 + hw, y, "#9b8159"); cv.set(13 + hw, y, "#9b8159")
    cv.span(12, 11, 18, "#8a6f4a"); cv.span(13, 12, 17, "#e0c16a")   # neck tie / straw
    for x in (12, 14, 16): cv.set(x, 13, straw_d)
    # tie at top
    cv.span(3, 13, 16, "#9b8159"); cv.set(14, 2, straw); cv.set(15, 2, straw_d); cv.set(13, 1, straw_d); cv.set(16, 1, straw)
    # button eyes + stitched X mouth
    for ex in (11, 17):
        cv.rect(ex, 6, ex + 1, 7, INK); cv.set(ex, 6, "#f2e9d0")
    for i in range(5):
        cv.set(12 + i, 9 + (i % 2), INK)
    # patch
    cv.set(19, 5, red); cv.set(19, 4, red_d); cv.set(18, 4, red)
    if pose == "idle1":
        cv = cv.shift_rows(0, 12, 1)          # head sways a pixel
    if pose == "hit":
        # shear lean back from the plinth upward
        n = Px(S, S)
        for y in range(S):
            sh = -round(max(0, (28 - y)) / 9.0)
            for x in range(S):
                c = cv.g[y][x]
                if c is not None:
                    n.set(x + sh, y, c)
        cv = n
        cv.tint("#ffffff", 0.3)
    cv.outline()
    if pose == "hit":
        for (x, y) in ((24, 5), (26, 9), (3, 8)):
            cv.set(x, y, "#fff4b0"); cv.set(x + 1, y, "#fff4b0"); cv.set(x, y - 1, "#fff4b0"); cv.set(x, y + 1, "#fff4b0")
    return cv

def build_sprites():
    made = {}
    for kind in ("player", "rival"):
        frames = [sprite_wizard(kind, p) for p in FRAME_ORDER]
        made[kind] = frames
        for name, f in zip(FRAME_ORDER, frames):
            out("sprites/%s_%s.svg" % (kind, name), f.svg(title="%s %s" % (kind, name)))
        out("sprites/%s_sheet.svg" % kind, sheet_svg(frames, title="%s sprite sheet: idle0 idle1 cast0 cast1 cast2 hit" % kind))
    dframes = [sprite_dummy(p) for p in ("idle0", "idle1", "hit")]
    for name, f in zip(("idle0", "idle1", "hit"), dframes):
        out("sprites/dummy_%s.svg" % name, f.svg(title="training dummy %s" % name))
    out("sprites/dummy_sheet.svg", sheet_svg(dframes, title="training dummy sheet: idle0 idle1 hit"))
    made["dummy"] = dframes
    return made

# ================================================================= ELEMENT SIGILS (16x16 pixel icons)
ELEMENTS = ["fire", "ice", "lightning", "earth", "wind", "water", "shadow", "light", "arcane", "nature"]
EL = {   # dark, base, light, white-ish highlight
    "fire":      ("#b3261e", "#ff7a1a", "#ffc13a", "#fff3b0"),
    "ice":       ("#2b6fb3", "#6fd3ff", "#c8f2ff", "#ffffff"),
    "lightning": ("#c47f00", "#ffd400", "#fff27a", "#ffffff"),
    "earth":     ("#5b3d22", "#9a6b3c", "#c9a06a", "#f4f6ff"),
    "wind":      ("#3c8d86", "#8be8d6", "#d3fff4", "#ffffff"),
    "water":     ("#1d4ed8", "#3b82f6", "#7cc4ff", "#e5f6ff"),
    "shadow":    ("#1b0b36", "#3b1c6e", "#6a38b5", "#c28bff"),
    "light":     ("#d9962b", "#ffd75e", "#fff2b0", "#ffffff"),
    "arcane":    ("#7a1fa8", "#c04bff", "#ee9bff", "#fff0ff"),
    "nature":    ("#1f6a35", "#4fc25a", "#a9f070", "#eaffc8"),
}

def poly_mask(cv, pts, fn):
    """call fn(x, y) for every pixel centre inside polygon pts."""
    ys = [p[1] for p in pts]; xs = [p[0] for p in pts]
    for y in range(int(min(ys)) - 1, int(max(ys)) + 2):
        for x in range(int(min(xs)) - 1, int(max(xs)) + 2):
            px, py = x + 0.5, y + 0.5
            inside = False
            j = len(pts) - 1
            for i in range(len(pts)):
                xi, yi = pts[i]; xj, yj = pts[j]
                if (yi > py) != (yj > py) and px < (xj - xi) * (py - yi) / (yj - yi) + xi:
                    inside = not inside
                j = i
            if inside:
                fn(x, y)

def shade_fill(cv, pixels, cols, lx=-1.0, ly=-1.0):
    """3-tone shading by projecting onto a light direction across the shape's extent."""
    d, b, l, w = cols
    if not pixels:
        return
    proj = [(x * lx + y * ly) for x, y in pixels]
    lo, hi = min(proj), max(proj)
    for (x, y), p in zip(pixels, proj):
        t = (p - lo) / ((hi - lo) or 1)
        cv.set(x, y, l if t < 0.28 else (b if t < 0.68 else d))

def collect(pts):
    acc = []
    poly_mask(None, pts, lambda x, y: acc.append((x, y)))
    return acc

def sigil(name):
    cv = Px(16, 16)
    cols = EL[name]
    d, b, l, w = cols
    fixed = None
    if name == "fire":
        rows = [
            "......a.......", ".....aa.......", "....aaa...a...", "...aaaaa..aa..", "...aabaaa.aaa.", "..aaabbaaaaaaa",
            "..aabbbbaaaaaa", ".aaabbwbbbaaaa", ".aabbwwwbbbaaa", ".aabbwwwwbbbaa", ".aabbwwwwbbbaa", "..aabbwwwbbbaa",
            "..caabbbbbbaac", "...ccaaaaacc.."]
        cv.stamp(rows, 1, 1, {"a": b, "b": l, "w": w, "c": d})
        for (x, y) in ((4, 7), (5, 9), (3, 10), (13, 9), (12, 11)):
            cv.set(x, y, d) if cv.get(x, y) == b and (x + y) % 2 == 0 else None
        for y in range(1, 15):
            for x in range(1, 15):                     # shade right side darker
                if cv.get(x, y) == b and x >= 10:
                    cv.set(x, y, mix(b, d, 0.55))
    elif name == "ice":
        cx, cy = 8, 8
        for k in range(6):
            a = math.radians(90 + 60 * k)
            ex, ey = cx + math.cos(a) * 6.6, cy - math.sin(a) * 6.6
            cv.line(cx, cy, ex, ey, b, 1.5)
            for t, ln in ((0.58, 2.7), (0.35, 1.8)):
                bx, by = cx + (ex - cx) * t, cy + (ey - cy) * t
                for s in (-1, 1):
                    a2 = a + s * math.radians(58)
                    cv.line(bx, by, bx + math.cos(a2) * ln, by - math.sin(a2) * ln, l if t > 0.5 else b, 1.2)
        cv.disc(cx, cy, 1.9, l); cv.disc(cx, cy, 1.0, w)
        for k in range(6):
            a = math.radians(90 + 60 * k)
            cv.set(cx + math.cos(a) * 6.9 - 0.5, cy - math.sin(a) * 6.9 - 0.5, w)
        for y in range(16):
            for x in range(16):
                if cv.get(x, y) == b and (x > 9 or y > 10):
                    cv.set(x, y, d if (x + y) % 2 else b)
    elif name == "lightning":
        pts = [(9.5, 0.8), (3.2, 8.6), (7.2, 8.6), (5.2, 15.2), (13.2, 6.4), (8.8, 6.4), (12.2, 0.8)]
        px = collect(pts)
        shade_fill(cv, px, cols, lx=-1, ly=-0.3)
        for (x, y) in ((9, 2), (8, 3), (7, 4), (6, 5), (5, 6), (5, 7)):
            cv.set(x, y, w)
        for (x, y) in ((11, 7), (10, 8), (9, 9)):
            cv.set(x, y, l)
        for (x, y) in ((1, 3), (2, 2), (14, 11), (13, 12), (3, 13), (13, 2)):
            cv.set(x, y, l)
    elif name == "earth":
        mt = collect([(7.8, 1.2), (14.5, 14.2), (1.0, 14.2)])
        shade_fill(cv, mt, (d, b, l, w), lx=-1, ly=-0.2)
        # right face dark
        for (x, y) in mt:
            if x >= 8 + (y - 1) * 0.0 and x > 7:
                cv.set(x, y, d if (x + y) % 5 else mix(d, b, 0.4))
            else:
                cv.set(x, y, b if (x * 3 + y) % 7 else l)
        # snow cap
        for y, (a2, b2) in {1: (7, 8), 2: (6, 9), 3: (6, 9), 4: (5, 10), 5: (5, 11)}.items():
            for x in range(a2, b2 + 1):
                if cv.get(x, y) is not None:
                    cv.set(x, y, w if x <= 8 else "#b8c4e6")
        cv.set(7, 5, "#b8c4e6"); cv.set(9, 5, w); cv.set(6, 5, w)
        # cracks and little rocks
        for (x, y) in ((8, 8), (9, 9), (9, 10), (10, 11)):
            cv.set(x, y, dark(d, 0.4))
        cv.disc(13, 13, 1.1, b); cv.set(13, 12, l); cv.disc(2.5, 13.2, 1.0, d)
    elif name == "wind":
        def hook(x0, y0, lx, r, up=True, shrink=0.28):
            pts = [(x0, y0), (x0 + lx, y0)]
            cx_, cy_ = x0 + lx, (y0 - r) if up else (y0 + r)
            for k in range(0, 28):
                t = k / 27.0
                th = math.radians(-90 + 270 * t) if up else math.radians(90 - 270 * t)
                rr = r * (1 - shrink * t)
                pts.append((cx_ + rr * math.cos(th), cy_ - rr * math.sin(th)))
            for i in range(len(pts) - 1):
                cv.line(pts[i][0], pts[i][1] - 0.45, pts[i + 1][0], pts[i + 1][1] - 0.45, l, 1.0)
            for i in range(len(pts) - 1):
                cv.line(pts[i][0], pts[i][1] + 0.35, pts[i + 1][0], pts[i + 1][1] + 0.35, b, 1.2)
        hook(1.0, 6.0, 6.5, 3.0, up=True)
        hook(2.0, 10.0, 9.0, 2.3, up=False)
        cv.line(1.0, 8.2, 4.8, 8.2, l, 1.0); cv.line(6.5, 8.2, 8.0, 8.2, b, 1.0)
        for (x, y) in ((2, 6), (3, 10)):
            cv.set(x, y, w)
        cv.set(14, 3, w); cv.set(13, 1, l); cv.set(14, 14, l)
    elif name == "water":
        wid = [2, 2, 4, 4, 6, 6, 8, 10, 10, 12, 12, 12, 10, 6]
        for y, ww in enumerate(wid):
            cv.sym(y + 1, ww // 2, b, cx2=15)
        px = [(x, y) for y in range(16) for x in range(16) if cv.get(x, y) == b]
        shade_fill(cv, px, cols, lx=-1, ly=-0.6)
        # highlight arc
        for (x, y) in ((4, 9), (4, 10), (4, 11), (5, 12), (6, 12)):
            cv.set(x, y, w)
        cv.set(7, 4, l); cv.set(7, 5, l); cv.set(6, 6, l)
        cv.set(10, 12, l); cv.set(11, 11, mix(l, b, 0.5))
        # ripple
        for x in range(3, 13):
            if cv.get(x, 15) is None:
                cv.set(x, 15, l if x % 2 else b)
        cv.span(15, 1, 2, b); cv.span(15, 13, 14, b)
    elif name == "shadow":
        fixed = "#b58cf5"
        d, b, l = "#2a1250", "#5a2ca3", "#8a52e0"
        for y in range(16):
            for x in range(16):
                a_ = math.hypot(x + 0.5 - 7.6, y + 0.5 - 8.2) <= 6.9
                b_ = math.hypot(x + 0.5 - 11.4, y + 0.5 - 6.2) <= 5.7
                if a_ and not b_:
                    t = (x * 0.8 + y) / 22.0
                    cv.set(x, y, l if t < 0.34 else (b if t < 0.62 else d))
        for (x, y) in ((4, 5), (3, 7), (3, 8), (4, 10), (5, 12)):
            cv.set(x, y, light(l, 0.3))
        # eye floating in the hollow
        for (x, y, c) in ((9, 7, "#ff5ad1"), (10, 7, "#ffe0f7"), (11, 7, "#ff5ad1"), (10, 6, "#ff5ad180"), (10, 8, "#ff5ad180")):
            cv.set(x, y, c)
        for (x, y) in ((13, 2), (14, 4), (12, 11), (14, 12)):
            cv.set(x, y, "#c9a3ff")
    elif name == "light":
        cv.disc(8, 8, 3.7, b); cv.disc(7.4, 7.4, 2.6, l); cv.disc(7, 7, 1.3, w)
        for k in range(8):
            a = math.radians(45 * k)
            ln = 7.2 if k % 2 == 0 else 5.6
            cv.line(8 + math.cos(a) * 4.6, 8 - math.sin(a) * 4.6, 8 + math.cos(a) * ln, 8 - math.sin(a) * ln, l if k % 2 == 0 else b, 1.7 if k % 2 == 0 else 1.2)
        for y in range(16):
            for x in range(16):
                if cv.get(x, y) == b and x + y > 17:
                    cv.set(x, y, mix(b, d, 0.45))
    elif name == "arcane":
        for k in range(72):
            a = math.radians(k * 5)
            cv.set(8 + math.cos(a) * 7.3 - 0.5, 8 - math.sin(a) * 7.3 - 0.5, mix(b, d, 0.35))
        def tri(rot):
            p = [(8 + math.cos(math.radians(rot + 120 * k)) * 6.6, 8 - math.sin(math.radians(rot + 120 * k)) * 6.6) for k in range(3)]
            for i in range(3):
                cv.line(p[i][0], p[i][1], p[(i + 1) % 3][0], p[(i + 1) % 3][1], l, 1.05)
        tri(90); tri(270)
        cv.disc(8, 8, 1.5, b); cv.disc(8, 8, 0.8, w)
        for k in range(6):
            a = math.radians(90 + 60 * k)
            cv.set(8 + math.cos(a) * 6.9 - 0.5, 8 - math.sin(a) * 6.9 - 0.5, w)
    elif name == "nature":
        # leaf along the diagonal
        x0, y0, x1, y1 = 2.0, 13.4, 13.0, 2.0
        L = math.hypot(x1 - x0, y1 - y0)
        ux, uy = (x1 - x0) / L, (y1 - y0) / L
        nx, ny = -uy, ux
        for y in range(16):
            for x in range(16):
                px_, py_ = x + 0.5 - x0, y + 0.5 - y0
                u = px_ * ux + py_ * uy; v = px_ * nx + py_ * ny
                if 0 <= u <= L:
                    half = 4.1 * math.sin(math.pi * (u / L) ** 0.85)
                    if abs(v) <= half:
                        cv.set(x, y, l if v < -0.6 else (b if v < 1.6 else d))
        # midrib + side veins
        for k in range(0, int(L) + 1):
            cv.set(x0 + ux * k - 0.5, y0 + uy * k - 0.5, mix(d, b, 0.35))
        for t in (0.3, 0.5, 0.7):
            bx, by = x0 + ux * L * t, y0 + uy * L * t
            for s in (-1, 1):
                for q in (1, 2):
                    cv.set(bx + (nx * s * q + ux * q * 0.7) - 0.5, by + (ny * s * q + uy * q * 0.7) - 0.5, mix(d, b, 0.3))
        # stem + sparkle
        cv.line(2.5, 13.5, 0.8, 15.2, "#7a4a24", 1.3)
        cv.set(11, 3, w); cv.set(10, 4, w); cv.set(4, 4, l); cv.set(13, 7, l)
    cv.outline(fixed=fixed, strength=0.55)
    return cv

def medal(name):
    """24x24 round medallion with the sigil inside (for HUD chips)."""
    m = Px(24, 24)
    d, b, l, w = EL[name]
    ring = mix(b, "#1a1240", 0.5)
    for y in range(24):
        for x in range(24):
            r = math.hypot(x + 0.5 - 12, y + 0.5 - 12)
            if r <= 11.6:
                m.set(x, y, mix(d, "#0b0724", 0.65) if r > 3 else mix(d, "#0b0724", 0.55))
            if 10.0 <= r <= 11.6:
                m.set(x, y, mix(b, "#ffffff", 0.0) if (y + x) % 7 else l)
            if 11.6 < r <= 12.3:
                m.set(x, y, "#05030f")
    m.paste(sigil(name), 4, 4)
    return m

def build_sigils():
    for n in ELEMENTS:
        out("sigils/%s.svg" % n, sigil(n).svg(title="%s sigil" % n))
        out("sigils/%s_medal.svg" % n, medal(n).svg(title="%s medallion" % n))

# ================================================================= TIERS (frames + badges)
TIERS = ["common", "uncommon", "rare", "epic", "legendary", "mythic"]
TIER = {
    #            dark       base       light      glow
    "common":    ("#4a4e63", "#9097ad", "#d5d9e8", "#9097ad"),
    "uncommon":  ("#14532d", "#3fcf6e", "#a7f5be", "#3fcf6e"),
    "rare":      ("#16408f", "#3d9bff", "#a9d6ff", "#3d9bff"),
    "epic":      ("#4b1587", "#a855f7", "#e2b8ff", "#b45cff"),
    "legendary": ("#8a4b05", "#ffc02e", "#fff0a6", "#ffb81f"),
    "mythic":    ("#5b1a8e", "#ff4fd8", "#ffffff", "#ff4fd8"),
}
RAINBOW = ["#ff4f6e", "#ff9a3d", "#ffe14d", "#6dff7a", "#3dd9ff", "#6a7dff", "#c04bff", "#ff4fd8"]

# 5x7 pixel capitals (hand-drawn, same style as the profile art)
FONT = {'A': ["01110", "10001", "10001", "11111", "10001", "10001", "10001"], 'C': ["01111", "10000", "10000", "10000", "10000", "10000", "01111"],
        'D': ["11110", "10001", "10001", "10001", "10001", "10001", "11110"], 'E': ["11111", "10000", "11110", "10000", "10000", "10000", "11111"],
        'G': ["01111", "10000", "10000", "10011", "10001", "10001", "01111"], 'H': ["10001", "10001", "11111", "10001", "10001", "10001", "10001"],
        'I': ["11111", "00100", "00100", "00100", "00100", "00100", "11111"], 'L': ["10000", "10000", "10000", "10000", "10000", "10000", "11111"],
        'M': ["10001", "11011", "10101", "10001", "10001", "10001", "10001"], 'N': ["10001", "11001", "10101", "10011", "10001", "10001", "10001"],
        'O': ["01110", "10001", "10001", "10001", "10001", "10001", "01110"], 'P': ["11110", "10001", "10001", "11110", "10000", "10000", "10000"],
        'R': ["11110", "10001", "10001", "11110", "10010", "10001", "10001"], 'T': ["11111", "00100", "00100", "00100", "00100", "00100", "00100"],
        'U': ["10001", "10001", "10001", "10001", "10001", "10001", "01110"], 'Y': ["10001", "01010", "00100", "00100", "00100", "00100", "00100"],
        'S': ["01111", "10000", "01110", "00001", "00001", "00001", "11110"], 'F': ["11111", "10000", "11110", "10000", "10000", "10000", "10000"],
        'W': ["10001", "10001", "10001", "10101", "10101", "11011", "10001"], 'B': ["11110", "10001", "11110", "10001", "10001", "10001", "11110"],
        'K': ["10001", "10010", "11100", "10010", "10001", "10001", "10001"], 'V': ["10001", "10001", "10001", "10001", "01010", "01010", "00100"],
        'X': ["10001", "01010", "00100", "00100", "00100", "01010", "10001"], 'Z': ["11111", "00010", "00100", "01000", "10000", "10000", "11111"],
        'J': ["00111", "00010", "00010", "00010", "10010", "10010", "01100"], 'Q': ["01110", "10001", "10001", "10001", "10101", "10010", "01101"],
        ' ': ["000", "000", "000", "000", "000", "000", "000"]}

def text_width(s):
    return sum(len(FONT[c][0]) + 1 for c in s) - 1

def draw_text(cv, s, x, y, col, shadow=None):
    cx = x
    for ch in s:
        g = FONT[ch]
        for r, row in enumerate(g):
            for c, bit in enumerate(row):
                if bit == "1":
                    if shadow:
                        cv.set(cx + c + 1, y + r + 1, shadow)
        cx += len(g[0]) + 1
    cx = x
    for ch in s:
        g = FONT[ch]
        for r, row in enumerate(g):
            for c, bit in enumerate(row):
                if bit == "1":
                    cv.set(cx + c, y + r, col(cx + c, y + r) if callable(col) else col)
        cx += len(g[0]) + 1

def rainbow_at(i):
    return RAINBOW[int(i) % len(RAINBOW)]

def gem(tier, size=7):
    g = Px(size, size)
    d, b, l, _ = TIER[tier]
    c = (size - 1) / 2.0
    for y in range(size):
        for x in range(size):
            dx, dy = x - c, y - c
            ax, ay = abs(dx), abs(dy)
            if tier == "common":
                ins = math.hypot(dx, dy) <= 3.0
            elif tier == "uncommon":
                ins = ax * 1.0 + ay * 0.8 <= 3.1 and ax <= 2.2 + (1 if ay < 1 else 0)
            elif tier == "rare":
                ins = ax + ay <= 3.2
            elif tier == "epic":
                ins = ay <= 3.0 and ax * 0.87 + ay * 0.5 <= 3.0
            elif tier == "legendary":
                ins = ax ** 0.62 + ay ** 0.62 <= 3.0 ** 0.62 + 0.1
            else:
                ins = (ax ** 0.62 + ay ** 0.62 <= 3.0 ** 0.62 + 0.1) or (ax + ay <= 3.3 and ax > 0.9 and ay > 0.9)
            if ins:
                t = (dx + dy) / 6.0
                col = l if t < -0.2 else (b if t < 0.25 else d)
                if tier == "mythic":
                    col = rainbow_at((x + y) * 1.3)
                g.set(x, y, col)
    g.set(int(c) - 1, int(c) - 1, "#ffffff") if tier != "common" else g.set(int(c) - 1, int(c) - 1, l)
    return g

def rainbow(t):
    """smooth looping rainbow, t in cells (period 8)."""
    t = t % len(RAINBOW)
    i = int(t); f = t - i
    return mix(RAINBOW[i], RAINBOW[(i + 1) % len(RAINBOW)], f)

def mythic_color(x, y, k=0):
    return rainbow((x + y) * 0.28 + k)

def facet_gem(cv, cx, cy, r, cols, bezel=None, ink="#05030f"):
    """rhombus gem with four facets, optional metal bezel ring and ink outline."""
    d, b, l, w = cols
    for y in range(cy - r - 2, cy + r + 3):
        for x in range(cx - r - 2, cx + r + 3):
            m = abs(x - cx) + abs(y - cy)
            if m == r + 2:
                cv.set(x, y, ink)
            elif bezel and m in (r + 1,):
                cv.set(x, y, bezel[0] if (x - cx) + (y - cy) < 0 else bezel[1])
            elif m <= r:
                dx, dy = x - cx, y - cy
                if dx <= 0 and dy <= 0: c = l
                elif dx > 0 and dy <= 0: c = b
                elif dx <= 0 and dy > 0: c = b
                else: c = d
                if m == 0: c = w
                cv.set(x, y, c)
    cv.set(cx - 1, cy - 1, w)

def make_corner(tier, N=15):
    d, b, l, glow = TIER[tier]
    ink = "#05030f"
    c = Px(N, N)
    myth = tier == "mythic"
    if tier == "common":
        for (x, y) in ((2, 2), (3, 2), (2, 3)):
            c.set(x, y, l if (x, y) == (2, 2) else b)
    elif tier == "uncommon":
        def leaf(cx, cy, vx, vy):
            for y in range(N):
                for x in range(N):
                    u = (x + 0.5 - cx) * vx + (y + 0.5 - cy) * vy
                    v = -(x + 0.5 - cx) * vy + (y + 0.5 - cy) * vx
                    if 0 <= u <= 6.0 and abs(v) <= 1.9 * math.sin(math.pi * u / 6.0) + 0.1:
                        c.set(x, y, l if v < 0 else b)
                    if abs(v) < 0.45 and 0.5 <= u <= 5.5:
                        c.set(x, y, d)
        leaf(3.6, 3.0, 1, 0.25); leaf(3.0, 3.6, 0.25, 1)
        c.disc(3.0, 3.0, 2.0, d); c.disc(2.8, 2.8, 1.4, l); c.set(2, 2, "#ffffff")
        for (x, y) in ((9, 1), (1, 9)):
            c.set(x, y, l)
    elif tier == "rare":
        for y in range(1, 5):
            for x in range(1, 11):
                c.set(x, y, l if y == 1 else (d if y == 4 else b))
        for x in range(1, 5):
            for y in range(1, 11):
                c.set(x, y, l if x == 1 else (d if x == 4 else b))
        facet_gem(c, 4, 4, 2, (d, b, l, "#ffffff"), bezel=(l, d))
    elif tier == "epic":
        for y in range(1, 5):
            for x in range(1, 14):
                c.set(x, y, l if y == 1 else (d if y == 4 else b))
        for x in range(1, 5):
            for y in range(1, 14):
                c.set(x, y, l if x == 1 else (d if x == 4 else b))
        for k in range(4):         # thorns that curve inward off the bracket
            c.set(6 + k * 2, 5 + (k % 2), b); c.set(6 + k * 2, 6 + (k % 2), d) if k < 3 else None
            c.set(5 + (k % 2), 6 + k * 2, b); c.set(6 + (k % 2), 6 + k * 2, d) if k < 3 else None
        facet_gem(c, 5, 5, 4, ("#6d1fc2", "#ff6bd6", "#ffd6f6", "#ffffff"), bezel=(l, d))
    elif tier == "legendary":
        for y in range(1, 6):
            for x in range(1, 15):
                c.set(x, y, l if y == 1 else (d if y == 5 else (b if y != 3 else "#ffd966")))
        for x in range(1, 6):
            for y in range(1, 15):
                c.set(x, y, l if x == 1 else (d if x == 5 else (b if x != 3 else "#ffd966")))
        # filigree curl growing inwards
        for (x, y) in ((7, 7), (8, 7), (9, 7), (10, 8), (10, 9), (9, 10), (8, 10), (7, 9), (8, 9)):
            c.set(x, y, b)
        c.set(9, 8, l); c.set(8, 8, d)
        for (x, y) in ((12, 7), (13, 7), (7, 12), (7, 13), (13, 8), (8, 13)):
            c.set(x, y, l)
        facet_gem(c, 5, 5, 4, ("#8f0f2a", "#ff3b5c", "#ffb3c1", "#ffffff"), bezel=("#fff0a6", "#a8690f"))
    else:
        for y in range(1, 5):
            for x in range(1, 15):
                c.set(x, y, mythic_color(x, y, 0) if y not in (1,) else "#ffffff")
        for x in range(1, 5):
            for y in range(1, 15):
                c.set(x, y, mythic_color(x, y, 0) if x not in (1,) else "#ffffff")
        for k in range(0, 7):                                      # diagonal feathers
            x, y = 5 + k, 5 + k
            c.set(x, y, mythic_color(x, y, 2))
            if k < 5:
                c.set(x + 1, y, mythic_color(x, y, 3))
        for k in range(5):
            c.set(7 + k, 5, mythic_color(7 + k, 5, 4)); c.set(5, 7 + k, mythic_color(5, 7 + k, 4))
            c.set(8 + k, 6, mythic_color(8 + k, 6, 5)) if k < 3 else None; c.set(6, 8 + k, mythic_color(6, 8 + k, 5)) if k < 3 else None
        facet_gem(c, 5, 5, 4, ("#6a2cff", "#40e0ff", "#ffffff", "#ffffff"), bezel=("#ffffff", "#c9a3ff"))
        for (x, y) in ((5, 0), (0, 5)):
            c.set(x, y, "#ffffff")
    return c

def make_top_ornament(tier):
    d, b, l, glow = TIER[tier]
    ink = "#05030f"
    o = Px(21, 11)
    if tier == "rare":
        facet_gem(o, 10, 5, 3, (d, b, l, "#ffffff"), bezel=(l, d))
        for k in range(1, 5):
            o.set(10 - 5 - k, 5, b); o.set(10 + 5 + k, 5, b)
    elif tier == "epic":
        facet_gem(o, 10, 5, 4, ("#6d1fc2", "#ff6bd6", "#ffd6f6", "#ffffff"), bezel=(l, d))
        for s in (-1, 1):
            for k in range(6):
                o.set(10 + s * (7 + k), 4 + (k > 2), b if k < 4 else d)
                o.set(10 + s * (7 + k), 5 + (k > 2), d if k < 4 else b)
    elif tier == "legendary":
        half = ["..........w", ".........wl", "..w.......l", ".wlw.....lb", "..l......lb", "..ll....lbb", "..lbl..lbbb",
                "..lbbllbbbb", "..lbsbbbbbr", "..ddddddddd", "..........."]
        pal = {"w": "#ffffff", "l": l, "b": b, "d": d, "s": "#3d9bff", "r": "#ff3b5c"}
        for y, hrow in enumerate(half):
            row = hrow + hrow[:-1][::-1]
            for x, ch in enumerate(row):
                if ch != ".":
                    o.set(x, y, pal[ch])
        o.set(9, 7, "#ffb3c1"); o.set(10, 7, "#ff3b5c"); o.set(11, 7, "#ff3b5c"); o.set(10, 8, "#ff3b5c"); o.set(9, 8, "#8f0f2a"); o.set(11, 8, "#8f0f2a")
        o.set(6, 8, "#3d9bff"); o.set(14, 8, "#3d9bff"); o.set(6, 7, "#a9d6ff"); o.set(14, 7, "#a9d6ff")
        o.outline(fixed="#05030f")
    else:
        facet_gem(o, 10, 5, 4, ("#6a2cff", "#40e0ff", "#ffffff", "#ffffff"), bezel=("#ffffff", "#c9a3ff"))
        for s in (-1, 1):
            for k in range(7):
                o.set(10 + s * (7 + k), 5, mythic_color(7 + k, 5, 1)); o.set(10 + s * (7 + k), 4 + (k % 2) * 2, mythic_color(7 + k, 4, 3)) if k < 5 else None
        for (x, y) in ((10, 0), (10, 1), (9, 1), (11, 1)):
            o.set(x, y, "#ffffff")
    return o

def frame(W, H, tier):
    """pixel-art frame on a W x H cell grid (callers draw it at 4 px per cell)."""
    d, b, l, glow = TIER[tier]
    cv = Px(W, H)
    pan = Px(W, H)
    myth = tier == "mythic"
    ink = "#05030f"
    banner = H < 40
    panel = {"common": "#0d0a26e0", "uncommon": "#07160fe0", "rare": "#060f2ae0", "epic": "#150633e0", "legendary": "#1d1004e0", "mythic": "#12072ee6"}[tier]
    for y in range(1, H - 1):
        for x in range(1, W - 1):
            pan.set(x, y, panel)
    thick = {"common": 1, "uncommon": 2, "rare": 3, "epic": 3, "legendary": 5, "mythic": 5}[tier]
    if banner:
        thick = min(thick, 3)
    # inner glow
    if tier != "common":
        for k, a in enumerate(("50", "30", "1a", "0c")[: ({"uncommon": 2, "rare": 3, "epic": 4, "legendary": 4, "mythic": 4}[tier] if not banner else 2)]):
            o = thick + 1 + k
            gc = (glow if not myth else "#ff9de8") + a
            for x in range(o, W - o):
                pan.set(x, o, gc); pan.set(x, H - 1 - o, gc)
            for y in range(o, H - o):
                pan.set(o, y, gc); pan.set(W - 1 - o, y, gc)
    def ring(inset, top, left, bottom, right):
        x0, y0, x1, y1 = inset, inset, W - 1 - inset, H - 1 - inset
        for x in range(x0, x1 + 1):
            cv.set(x, y0, top(x, y0) if callable(top) else top); cv.set(x, y1, bottom(x, y1) if callable(bottom) else bottom)
        for y in range(y0, y1 + 1):
            cv.set(x0, y, left(x0, y) if callable(left) else left); cv.set(x1, y, right(x1, y) if callable(right) else right)
    ring(0, ink, ink, ink, ink)
    if tier == "common":
        ring(1, l, b, d, d)
    elif tier == "uncommon":
        ring(1, l, l, b, b); ring(2, d, d, d, d)
    elif tier == "rare":
        ring(1, l, l, b, b); ring(2, b, b, b, b); ring(3, d, d, d, d)
    elif tier == "epic":
        ring(1, l, l, b, b); ring(2, b, b, b, b); ring(3, d, d, d, d)
    elif tier == "legendary" and banner:
        ring(1, l, l, b, b); ring(2, "#ffd966", "#ffd966", "#ffd966", "#ffd966"); ring(3, d, d, d, d)
    elif tier == "legendary":
        ring(1, l, l, b, b); ring(2, b, b, b, b); ring(3, "#ffd966", "#ffd966", "#ffd966", "#ffd966"); ring(4, d, d, d, d); ring(5, ink, ink, ink, ink)
    elif banner:
        f = lambda x, y: mythic_color(x, y, 0)
        ring(1, "#ffffff", "#ffffff", "#e6dcff", "#e6dcff"); ring(2, f, f, f, f); ring(3, "#2a0f5a", "#2a0f5a", "#2a0f5a", "#2a0f5a")
        # engraved rune dots on the dark channel
    else:
        f = lambda x, y: mythic_color(x, y, 0)
        ring(1, "#ffffff", "#ffffff", "#e6dcff", "#e6dcff"); ring(2, f, f, f, f); ring(3, lambda x, y: mythic_color(x, y, 2), lambda x, y: mythic_color(x, y, 2), lambda x, y: mythic_color(x, y, 2), lambda x, y: mythic_color(x, y, 2))
        ring(4, "#2a0f5a", "#2a0f5a", "#2a0f5a", "#2a0f5a"); ring(5, ink, ink, ink, ink)
    # glyph channel (legendary / mythic): tiny hand-made runes sitting in the dark groove
    if tier in ("legendary", "mythic") and H >= 40:
        runes = ["010/101/010", "101/010/101", "110/011/110", "010/111/010", "101/111/010", "111/010/111"]
        def rune(ox, oy, i, c):
            for r_, row in enumerate(runes[i % len(runes)].split("/")):
                for c_, bit in enumerate(row):
                    if bit == "1":
                        cv.set(ox + c_, oy + r_, c)
        gx = lambda x, y: ("#ffffffc0" if myth else l)
        k = 0
        for x in range(22, W - 22, 5):
            if abs(x - W // 2) > 14:
                rune(x, 3, k, gx(x, 3)); rune(x, H - 6, k + 2, gx(x, H - 6))
            k += 1
        for y in range(22, H - 22, 5):
            if abs(y - H // 2) > 6:
                rune(3, y, k, gx(3, y)); rune(W - 6, y, k + 3, gx(W - 6, y))
            k += 1
    # corners
    cor = make_corner(tier)
    if banner:
        c3 = Px(9, 9); c3.paste(cor, 0, 0); cor = c3
        if tier in ("rare", "epic", "legendary", "mythic"):
            gcols = {"rare": (d, b, l, "#ffffff"), "epic": ("#6d1fc2", "#ff6bd6", "#ffd6f6", "#ffffff"), "legendary": ("#8f0f2a", "#ff3b5c", "#ffb3c1", "#ffffff"),
                     "mythic": ("#6a2cff", "#40e0ff", "#ffffff", "#ffffff")}[tier]
            bez = {"rare": (l, d), "epic": (l, d), "legendary": ("#fff0a6", "#a8690f"), "mythic": ("#ffffff", "#c9a3ff")}[tier]
            facet_gem(cv, 6, H // 2, 4, gcols, bezel=bez); facet_gem(cv, W - 7, H // 2, 4, gcols, bezel=bez)
            cor = Px(1, 1)
    N = cor.w
    for (fx, fy) in ((False, False), (True, False), (False, True), (True, True)):
        c2 = cor.copy()
        if fx: c2 = c2.flip()
        if fy: c2.g = c2.g[::-1]
        ox = W - N if fx else 0; oy = H - N if fy else 0
        if banner and tier in ("rare", "epic", "legendary", "mythic"):
            continue
        # only draw the ornament plate where it has art
        for y in range(N):
            for x in range(N):
                v = c2.g[y][x]
                if v is not None:
                    cv.set(ox + x, oy + y, v)
    # top/bottom centre ornaments
    if tier in ("rare", "epic", "legendary", "mythic") and H >= 40:
        o = make_top_ornament(tier)
        cv.paste(o, W // 2 - 10, 0)
        o2 = o.copy(); o2.g = o2.g[::-1]
        if tier == "legendary":
            o2 = Px(21, 11)
            facet_gem(o2, 10, 5, 3, ("#8f0f2a", "#ff3b5c", "#ffb3c1", "#ffffff"), bezel=("#fff0a6", "#a8690f"))
            for s in (-1, 1):
                for k in range(5):
                    o2.set(10 + s * (6 + k), 5, "#ffd966" if k < 3 else d)
        cv.paste(o2, W // 2 - 10, H - 11)
    return cv, pan

HUE_STYLE = ('<style>@media (prefers-reduced-motion:no-preference){.hue{animation:hue 6s linear infinite}'
             '@keyframes hue{to{filter:hue-rotate(360deg)}}.tw{animation:tw 2.4s steps(1) infinite}.tw2{animation:tw 2.4s steps(1) -1.2s infinite}'
             '@keyframes tw{0%{opacity:0}50%{opacity:1}}}</style>')

def frame_svg(W, H, tier, scale=4):
    cv, pan = frame(W, H, tier)
    t = "%s frame %dx%d" % (tier, W * scale, H * scale)
    body = cv.paths()
    base = pan.paths()
    style = ""
    if tier == "mythic":
        style = HUE_STYLE
        body = '<g class="hue">%s</g>' % body
        rnd = random.Random(3)
        sp = Px(W, H)
        for _ in range(7):
            x, y = rnd.randint(6, W - 7), rnd.choice([1, 2, H - 3, H - 2])
            sp.set(x, y, "#ffffff"); sp.set(x - 1, y, "#ffffffa0"); sp.set(x + 1, y, "#ffffffa0"); sp.set(x, y - 1, "#ffffffa0"); sp.set(x, y + 1, "#ffffffa0")
        body += '<g class="tw">%s</g>' % sp.paths()
    body = base + body
    if tier == "legendary":
        style = HUE_STYLE
        sp = Px(W, H)
        for (x, y) in ((W // 4, 2), (3 * W // 4, H - 3), (W // 2 + 9, 2), (6, H // 2)):
            sp.set(x, y, "#ffffff"); sp.set(x - 1, y, "#fff1a8c0"); sp.set(x + 1, y, "#fff1a8c0"); sp.set(x, y - 1, "#fff1a8c0"); sp.set(x, y + 1, "#fff1a8c0")
        body += '<g class="tw">%s</g>' % sp.paths()
    return ('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 %d %d" width="%d" height="%d" shape-rendering="crispEdges" '
            'preserveAspectRatio="none" role="img"><title>%s</title>%s%s</svg>\n') % (W, H, W * scale, H * scale, t, style, body)

def badge(tier, scale=3):
    d, b, l, glow = TIER[tier]
    label = tier.upper()
    tw = text_width(label)
    W = 6 + 7 + 3 + tw + 6
    H = 15
    cv = Px(W, H)
    myth = tier == "mythic"
    ink = "#05030f"
    def pill(inset, fill):
        for y in range(inset, H - inset):
            for x in range(inset, W - inset):
                cut = 3 - inset
                cx_ = min(x - inset, W - 1 - inset - x); cy_ = min(y - inset, H - 1 - inset - y)
                if cx_ + cy_ >= cut - 0 or (cx_ >= cut) or (cy_ >= cut):
                    cv.set(x, y, fill(x, y))
    pill(0, lambda x, y: ink)
    pill(1, lambda x, y: mythic_color(x, y) if myth else (l if y == 1 else (b if y < H // 2 + 2 else d)))
    pill(2, lambda x, y: mix(mix(d, "#0a0620", 0.35), "#0a0620", (y - 2) / (H * 1.3)) if not myth else mix("#1a0a3a", "#2b0f5a", y / H))
    # gem
    cv.paste(gem(tier, 7), 5, 4)
    # label
    draw_text(cv, label, 16, 4, (lambda x, y: mythic_color(x, y, 0) if myth else "#ffffff") if myth else (light(l, 0.4) if tier != "common" else "#e8ebf5"), shadow=ink)
    body = cv.paths()
    style = ""
    if myth:
        style = HUE_STYLE
        body = '<g class="hue">%s</g>' % body
    return ('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 %d %d" width="%d" height="%d" shape-rendering="crispEdges" role="img">'
            '<title>%s tier</title>%s%s</svg>\n') % (W, H, W * scale, H * scale, tier, style, body)

def build_tiers():
    for t in TIERS:
        out("tiers/frame_%s_card.svg" % t, frame_svg(60, 80, t))
        out("tiers/frame_%s_banner.svg" % t, frame_svg(100, 22, t))
        out("tiers/badge_%s.svg" % t, badge(t))
        out("tiers/gem_%s.svg" % t, gem(t).svg(scale=4, title="%s gem" % t))

# ================================================================= RUNE CIRCLES (vector, CSS-rotatable)
RUNE_GLYPHS = [
    [[(3, 0), (3, 10)], [(3, 3), (6, 1)], [(3, 6), (6, 4)]],
    [[(0, 0), (0, 10)], [(0, 0), (5, 3), (0, 6)]],
    [[(1, 0), (5, 5), (1, 10)]],
    [[(0, 0), (0, 10)], [(0, 5), (6, 0)], [(0, 5), (6, 10)]],
    [[(0, 10), (3, 0), (6, 10)], [(1, 6), (5, 6)]],
    [[(0, 0), (6, 0), (0, 10), (6, 10)]],
    [[(3, 0), (3, 10)], [(0, 3), (3, 0), (6, 3)]],
    [[(0, 0), (0, 10), (6, 5), (0, 0)]],
    [[(0, 0), (6, 10)], [(0, 10), (6, 0)]],
    [[(3, 0), (3, 10)], [(0, 2), (3, 5), (6, 2)]],
    [[(0, 5), (3, 0), (6, 5), (3, 10), (0, 5)]],
    [[(0, 0), (3, 5), (0, 10)], [(6, 0), (3, 5), (6, 10)]],
]
RUNE_PAL = {
    "violet": dict(main="#a78bfa", acc="#7df9ff", deep="#5b3fd0", glow="#8b5cf6"),
    "ember":  dict(main="#ff8a3d", acc="#ffd75e", deep="#c2361c", glow="#ff5a2b"),
    "gold":   dict(main="#ffd75e", acc="#fff3b0", deep="#b8791b", glow="#ffb81f"),
}

def polar(cx, cy, r, deg):
    a = math.radians(deg)
    return cx + r * math.sin(a), cy - r * math.cos(a)

def rune_path(i, cx, cy, r, deg, sc=0.8):
    """one rune glyph placed on the ring at radius r, angle deg, standing upright toward the centre."""
    strokes = RUNE_GLYPHS[i % len(RUNE_GLYPHS)]
    px, py = polar(cx, cy, r, deg)
    d = []
    for st in strokes:
        pts = ["%.1f %.1f" % ((x - 3) * sc, (y - 5) * sc) for x, y in st]
        d.append("M" + "L".join(pts))
    return '<path transform="translate(%.1f %.1f) rotate(%.1f)" d="%s"/>' % (px, py, deg, "".join(d))

def rune_layers(pal):
    P = RUNE_PAL[pal]
    c = 160
    # outer ring: double circle, ticks, 24 runes
    outer = ['<circle cx="160" cy="160" r="152" fill="none" stroke="%s" stroke-width="2.5"/>' % P["main"],
             '<circle cx="160" cy="160" r="124" fill="none" stroke="%s" stroke-width="1.5"/>' % P["main"],
             '<circle cx="160" cy="160" r="156.5" fill="none" stroke="%s" stroke-width="1" stroke-dasharray="2 5" opacity=".7"/>' % P["acc"]]
    ticks = []
    for k in range(72):
        a = k * 5
        r0, r1 = (125, 131) if k % 6 == 0 else (125, 128)
        x0, y0 = polar(c, c, r0, a); x1, y1 = polar(c, c, r1, a)
        ticks.append("M%.1f %.1fL%.1f %.1f" % (x0, y0, x1, y1))
    outer.append('<path d="%s" stroke="%s" stroke-width="1.2" fill="none"/>' % ("".join(ticks), P["acc"]))
    glyphs = "".join(rune_path(k, c, c, 138.5, k * 15, 0.78) for k in range(24))
    outer.append('<g fill="none" stroke="%s" stroke-width="1.7" stroke-linecap="square" stroke-linejoin="miter">%s</g>' % (P["main"], glyphs))
    # separators between runes
    seps = []
    for k in range(24):
        x0, y0 = polar(c, c, 126, k * 15 + 7.5); x1, y1 = polar(c, c, 151, k * 15 + 7.5)
        seps.append("M%.1f %.1fL%.1f %.1f" % (x0, y0, x1, y1))
    outer.append('<path d="%s" stroke="%s" stroke-width="1" opacity=".55" fill="none"/>' % ("".join(seps), P["deep"]))
    # middle ring: dashed circle + hexagram with nodes
    mid = ['<circle cx="160" cy="160" r="112" fill="none" stroke="%s" stroke-width="1.8" stroke-dasharray="14 6 3 6"/>' % P["main"],
           '<circle cx="160" cy="160" r="104" fill="none" stroke="%s" stroke-width="1" opacity=".6"/>' % P["deep"]]
    for rot in (0, 180):
        pts = [polar(c, c, 100, rot + 120 * k) for k in range(3)]
        mid.append('<polygon points="%s" fill="none" stroke="%s" stroke-width="2" stroke-linejoin="miter"/>' % (" ".join("%.1f,%.1f" % p for p in pts), P["main"]))
    for k in range(6):
        x, y = polar(c, c, 100, 60 * k)
        mid.append('<circle cx="%.1f" cy="%.1f" r="4.5" fill="#0b0724" stroke="%s" stroke-width="1.8"/><circle cx="%.1f" cy="%.1f" r="1.6" fill="%s"/>' % (x, y, P["acc"], x, y, P["acc"]))
    # inner ring: 8 point star + small circles
    inner = ['<circle cx="160" cy="160" r="62" fill="none" stroke="%s" stroke-width="2"/>' % P["main"],
             '<circle cx="160" cy="160" r="52" fill="none" stroke="%s" stroke-width="1" stroke-dasharray="3 4"/>' % P["acc"]]
    star = []
    for k in range(16):
        r = 58 if k % 2 == 0 else 30
        star.append("%.1f,%.1f" % polar(c, c, r, k * 22.5))
    inner.append('<polygon points="%s" fill="%s" fill-opacity=".10" stroke="%s" stroke-width="1.8" stroke-linejoin="miter"/>' % (" ".join(star), P["glow"], P["main"]))
    inner.append('<circle cx="160" cy="160" r="14" fill="none" stroke="%s" stroke-width="2"/><circle cx="160" cy="160" r="5" fill="%s"/>' % (P["acc"], P["acc"]))
    for k in range(8):
        x, y = polar(c, c, 66, k * 45 + 22.5)
        inner.append('<rect x="%.1f" y="%.1f" width="5" height="5" transform="rotate(45 %.1f %.1f)" fill="%s"/>' % (x - 2.5, y - 2.5, x, y, P["acc"]))
    return "".join(outer), "".join(mid), "".join(inner), P

def rune_svg(pal, which="all", animate=False):
    outer, mid, inner, P = rune_layers(pal)
    filt = ('<defs><filter id="g" x="-10%" y="-10%" width="120%" height="120%"><feGaussianBlur stdDeviation="2.4" result="b"/>'
            '<feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter></defs>')
    style = ""
    if animate:
        style = ('<style>.o,.m,.i{transform-origin:160px 160px}@media (prefers-reduced-motion:no-preference){'
                 '.o{animation:spin 40s linear infinite}.m{animation:spin 26s linear infinite reverse}.i{animation:spin 18s linear infinite}'
                 '.pulse{animation:pls 3.2s ease-in-out infinite}}@keyframes spin{to{transform:rotate(360deg)}}'
                 '@keyframes pls{50%{opacity:.55}}</style>')
    parts = {"outer": '<g class="o">%s</g>' % outer, "mid": '<g class="m">%s</g>' % mid, "inner": '<g class="i">%s</g>' % inner}
    body = "".join(parts[k] for k in (("outer", "mid", "inner") if which == "all" else (which,)))
    return ('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 320" width="320" height="320" role="img"><title>%s rune circle (%s)</title>%s%s'
            '<g filter="url(#g)"%s>%s</g></svg>\n') % (pal, which, filt, style, ' class="pulse"' if animate else "", body)

def build_runes():
    for pal in ("violet", "ember", "gold"):
        out("fx/rune_circle_%s.svg" % pal, rune_svg(pal, "all", animate=True))
        for part in ("outer", "mid", "inner"):
            out("fx/rune_%s_%s.svg" % (part, pal), rune_svg(pal, part, animate=False))

# ================================================================= IMPACT EFFECTS (pixel art, 48x48)
def fx_burst():
    N = 48
    cv = Px(N, N)
    c = N / 2.0
    rnd = random.Random(11)
    spikes = 12
    for y in range(N):
        for x in range(N):
            dx, dy = x + 0.5 - c, y + 0.5 - c
            r = math.hypot(dx, dy); th = math.atan2(dy, dx)
            ray = 0.5 + 0.5 * math.cos(spikes * th)
            R = 9 + 14 * (ray ** 3) + 2 * math.cos(3 * th + 1)
            if r <= R:
                t = r / R
                if r < 5.5 or t < 0.22: col = "#ffffff"
                elif t < 0.45: col = "#fff3a0"
                elif t < 0.7: col = "#ffb02e"
                elif t < 0.88: col = "#ff5a1f"
                else: col = "#b3231a"
                cv.set(x, y, col)
            elif r <= R + 2.2 and (x + y) % 2 == 0:
                cv.set(x, y, "#ff7a2b60")
    for _ in range(14):                    # flying debris
        a = rnd.uniform(0, math.tau); rr = rnd.uniform(19, 23)
        cv.set(c + math.cos(a) * rr, c + math.sin(a) * rr, rnd.choice(["#fff3a0", "#ffb02e", "#ff5a1f"]))
    cv.outline(strength=0.5)
    return cv

def fx_shards():
    N = 48
    cv = Px(N, N)
    c = N / 2.0
    cols = ("#2b6fb3", "#6fd3ff", "#c8f2ff", "#ffffff")
    rnd = random.Random(5)
    shards = [(-90, 21), (-40, 17), (10, 22), (55, 16), (100, 20), (150, 17), (200, 21), (245, 15)]
    for deg, L in shards:
        a = math.radians(deg)
        ux, uy = math.cos(a), math.sin(a)
        nx, ny = -uy, ux
        r0 = 4.0
        p = [(c + ux * r0 + nx * 2.6, c + uy * r0 + ny * 2.6), (c + ux * (r0 + L * 0.35) + nx * 3.4, c + uy * (r0 + L * 0.35) + ny * 3.4),
             (c + ux * (r0 + L), c + uy * (r0 + L)),
             (c + ux * (r0 + L * 0.35) - nx * 3.4, c + uy * (r0 + L * 0.35) - ny * 3.4), (c + ux * r0 - nx * 2.6, c + uy * r0 - ny * 2.6)]
        def f(x, y, ux=ux, uy=uy, nx=nx, ny=ny):
            v = (x + 0.5 - c) * nx + (y + 0.5 - c) * ny
            u = (x + 0.5 - c) * ux + (y + 0.5 - c) * uy
            cv.set(x, y, cols[2] if v < -0.8 else (cols[1] if v < 0.9 else cols[0]))
            if abs(v) < 0.5 and u > 6:
                cv.set(x, y, cols[3])
        poly_mask(cv, p, f)
    cv.disc(c, c, 4.6, "#c8f2ff"); cv.disc(c, c, 3.0, "#ffffff")
    for _ in range(16):
        a = rnd.uniform(0, math.tau); rr = rnd.uniform(10, 23)
        cv.set(c + math.cos(a) * rr, c + math.sin(a) * rr, rnd.choice(["#c8f2ff", "#6fd3ff", "#ffffff"]))
    cv.outline(strength=0.5)
    return cv

def fx_bolt():
    W, H = 40, 56
    cv = Px(W, H)
    rnd = random.Random(23)
    def path(x0, y0, x1, y1, jag):
        pts = [(x0, y0)]
        n = int(abs(y1 - y0) / 5) + 1
        for k in range(1, n):
            t = k / n
            pts.append((x0 + (x1 - x0) * t + rnd.uniform(-jag, jag), y0 + (y1 - y0) * t))
        pts.append((x1, y1))
        return pts
    trunk = path(21, 0, 19, 55, 6.5)
    branches = [path(trunk[3][0], trunk[3][1], trunk[3][0] + 13, trunk[3][1] + 16, 3), path(trunk[6][0], trunk[6][1], trunk[6][0] - 12, trunk[6][1] + 14, 3),
                path(trunk[8][0], trunk[8][1], trunk[8][0] + 9, trunk[8][1] + 10, 2)]
    for wd, col in ((6.0, "#5b3dff70"), (4.0, "#7df9ff")):
        for pts in [trunk] + branches:
            for i in range(len(pts) - 1):
                cv.line(pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1], col, wd if pts is trunk else wd * 0.65)
    for pts in [trunk] + branches:
        for i in range(len(pts) - 1):
            cv.line(pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1], "#ffffff", 1.6 if pts is trunk else 1.1)
    # ground flash
    for x in range(8, 33):
        for y in range(48, 56):
            d = ((x - 19.5) / 12.5) ** 2 + ((y - 53) / 3.5) ** 2
            if d <= 1 and cv.get(x, y) is None:
                cv.set(x, y, "#fff3a0" if d < 0.35 else "#7df9ff90")
    return cv

def fx_void():
    N = 48
    cv = Px(N, N)
    c = N / 2.0
    for y in range(N):
        for x in range(N):
            dx, dy = x + 0.5 - c, y + 0.5 - c
            r = math.hypot(dx, dy); th = math.atan2(dy, dx)
            if r > 23: continue
            if r < 5.2:
                cv.set(x, y, "#05010f"); continue
            swirl = math.sin(3 * th + 0.55 * r) 
            edge = 23 - r
            if swirl > 0.45 and edge > 0:
                t = (swirl - 0.45) / 0.55
                if t > 0.78: col = "#e9b8ff"
                elif t > 0.5: col = "#b44cff"
                elif t > 0.22: col = "#6a1fc4"
                else: col = "#3a0f7a"
                if r > 20 and (x + y) % 2: continue
                cv.set(x, y, col)
            elif swirl > 0.1 and r < 19:
                cv.set(x, y, "#12052e" if (x + y) % 2 else "#1d0a45")
    # accretion rim
    for k in range(120):
        a = k / 120 * math.tau
        cv.set(c + math.cos(a) * 5.6 - 0.5, c + math.sin(a) * 5.6 - 0.5, "#ff5ad1" if k % 3 else "#ffd1f3")
    rnd = random.Random(9)
    for _ in range(18):
        a = rnd.uniform(0, math.tau); rr = rnd.uniform(7, 22)
        cv.set(c + math.cos(a) * rr, c + math.sin(a) * rr, rnd.choice(["#e9b8ff", "#ff5ad1", "#b44cff"]))
    return cv

def fx_flame_sheet():
    W, H, F = 16, 24, 4
    frames = []
    for f in range(F):
        cv = Px(W, H)
        ph = f * math.tau / F
        for y in range(H):
            t = y / (H - 1.0)                      # 0 top .. 1 bottom
            half = 6.2 * math.sin(math.pi * min(1, t * 1.05) ** 0.7) * (0.55 + 0.45 * t)
            sway = math.sin(ph + t * 4.0) * 1.6 * (1 - t)
            for x in range(W):
                d = abs(x + 0.5 - 8 - sway)
                if d <= half:
                    q = d / (half or 1)
                    col = "#fff6c8" if (q < 0.35 and t > 0.45) else ("#ffd24a" if q < 0.62 and t > 0.28 else ("#ff8a2b" if q < 0.85 else "#d6371c"))
                    cv.set(x, y, col)
        for k in range(2):
            sx = 8 + math.sin(ph * (k + 1) + 2) * 4; sy = 3 + ((f * 5 + k * 7) % 10)
            cv.set(sx, sy, "#ffd24a")
        frames.append(cv)
    return frames

def build_fx():
    out("fx/impact_burst.svg", fx_burst().svg(scale=4, title="burst impact"))
    out("fx/impact_shards.svg", fx_shards().svg(scale=4, title="ice shards impact"))
    out("fx/impact_bolt.svg", fx_bolt().svg(scale=4, title="lightning bolt impact"))
    out("fx/impact_void.svg", fx_void().svg(scale=4, title="void swirl impact"))
    fr = fx_flame_sheet()
    out("fx/flame_sheet.svg", sheet_svg(fr, scale=3, title="flame, 4 frames"))

# ================================================================= BACKGROUND SCENE (layers, 1120x540 = 280x135 cells at 4px)
SW, SH, HORIZON = 280, 135, 84
BAYER = [[0, 8, 2, 10], [12, 4, 14, 6], [3, 11, 1, 9], [15, 7, 13, 5]]
SKY = ["#04021a", "#070330", "#0c0642", "#150b5a", "#1f1274", "#2d1a8e", "#43259f", "#6a33a8", "#9a3fa6", "#d0588c"]

def hash2(a, b, s=0):
    n = (a * 374761393 + b * 668265263 + s * 2147483647) & 0xFFFFFFFF
    n = (n ^ (n >> 13)) * 1274126177 & 0xFFFFFFFF
    return ((n ^ (n >> 16)) & 0xFFFF) / 65535.0

def layer_sky():
    cv = Px(SW, SH)
    for y in range(0, HORIZON + 8):
        f = (y / float(HORIZON + 4)) ** 1.35 * (len(SKY) - 1)
        i = min(int(f), len(SKY) - 2); fr = f - i
        for x in range(SW):
            cv.set(x, y, SKY[i + 1] if (BAYER[y % 4][x % 4] + 0.5) / 16.0 < fr else SKY[i])
    # faint aurora ribbons
    for k, (col, ph) in enumerate((("#3de0c8", 0.0), ("#8b5cf6", 1.7))):
        for x in range(SW):
            cy = 30 + 8 * math.sin(x * 0.035 + ph) + 4 * math.sin(x * 0.09 + ph * 2)
            for dy in range(-9, 10):
                a = max(0.0, 1 - abs(dy) / 9.0)
                if (BAYER[(y_ := int(cy + dy)) % 4][x % 4] + 0.5) / 16.0 < a * 0.42:
                    cv.set(x, y_, col + ("1c" if a < 0.6 else "2c"))
    return cv

def layer_stars():
    rnd = random.Random(41)
    a, b = Px(SW, SH), Px(SW, SH)
    for n in range(190):
        x, y = rnd.randint(0, SW - 1), int(rnd.random() ** 1.6 * 74)
        col = rnd.choice(["#ffffff", "#d7d0ff", "#9fe8ff", "#c9a3ff"])
        (a if n % 2 else b).set(x, y, col)
    for n in range(14):
        x, y = rnd.randint(4, SW - 5), rnd.randint(2, 56)
        t = a if n % 2 else b
        t.set(x, y, "#ffffff")
        for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            t.set(x + dx, y + dy, "#cfc6ffb0")
        if n % 3 == 0:
            t.set(x + 2, y, "#cfc6ff80"); t.set(x - 2, y, "#cfc6ff80"); t.set(x, y + 2, "#cfc6ff80"); t.set(x, y - 2, "#cfc6ff80")
    return a, b

def layer_moon():
    cv = Px(SW, SH)
    cx, cy, R = 214, 27, 13
    for y in range(cy - 34, cy + 35):
        for x in range(cx - 34, cx + 35):
            r = math.hypot(x + 0.5 - cx, y + 0.5 - cy)
            if R < r <= R + 7 and (x + y) % 2 == 0:
                cv.set(x, y, "#cbb8ff30")
            elif R + 7 < r <= R + 16 and (x % 2 == 0 and y % 2 == 0):
                cv.set(x, y, "#cbb8ff1a")
    for y in range(cy - R - 1, cy + R + 2):
        for x in range(cx - R - 1, cx + R + 2):
            r = math.hypot(x + 0.5 - cx, y + 0.5 - cy)
            if r <= R:
                t = ((x - cx) * 0.6 + (y - cy) * 0.8) / R
                cv.set(x, y, "#fbf8ff" if t < -0.35 else ("#e6dfff" if t < 0.25 else "#c4b8ee"))
    for (dx, dy, rr) in ((-4, -3, 2.6), (3, 4, 2.2), (4, -5, 1.6), (-6, 4, 1.8), (0, 8, 1.4), (-2, 1, 1.2)):
        cv.disc(cx + dx, cy + dy, rr, "#b3a6dd")
        cv.disc(cx + dx - 0.4, cy + dy - 0.4, rr - 1.0, "#d2c8f2") if rr > 1.5 else None
    return cv

def ridge(cv, base, amps, seed, body, rim, deep, phase=0.0):
    rnd = random.Random(seed)
    ph = [rnd.uniform(0, 6.28) for _ in amps]
    top = []
    for x in range(SW):
        y = base
        for (a, f), p in zip(amps, ph):
            y -= a * math.sin(x * f + p + phase)
        top.append(int(y))
    for x in range(SW):
        for y in range(top[x], HORIZON + 14):
            t = (y - top[x]) / float(HORIZON + 14 - top[x] or 1)
            col = body if t < 0.5 else mix(body, deep, (t - 0.5) * 1.4)
            cv.set(x, y, col)
        cv.set(x, top[x], rim)
        if x > 0 and top[x - 1] > top[x] + 0:        # moon-side rim on rising edges
            cv.set(x, top[x] + 1, mix(rim, body, 0.5))
    return top

def castle(cv, x0, ground, col, rim, win):
    def rect(x, y, w, h, c): cv.rect(x, y, x + w - 1, y + h - 1, c)
    rect(x0, ground - 12, 5, 12, col); rect(x0 + 6, ground - 17, 4, 17, col); rect(x0 + 11, ground - 10, 6, 10, col); rect(x0 + 18, ground - 14, 4, 14, col)
    for (x, w, h) in ((x0, 5, 12), (x0 + 6, 4, 17), (x0 + 18, 4, 14)):
        for j in range(min(w + 1, 4)):         # cone roofs
            cv.span(ground - h - j, x + j // 2, x + w - 1 - j // 2, col)
    cv.set(x0 + 7, ground - 12, win); cv.set(x0 + 2, ground - 7, win); cv.set(x0 + 19, ground - 9, win); cv.set(x0 + 13, ground - 6, win)
    for y in range(ground - 17, ground):
        cv.set(x0 + 9, y, rim)

def layer_far():
    cv = Px(SW, SH)
    t1 = ridge(cv, 64, [(7, 0.045), (4, 0.11), (2.2, 0.27)], 5, "#1d1360", "#4a3aa8", "#150c48")
    castle(cv, 52, t1[56], "#140b46", "#4a3aa8", "#ffcf6b")
    ridge(cv, 73, [(8, 0.037), (5, 0.1), (2.5, 0.23)], 9, "#130b3f", "#33258d", "#0d0733", phase=1.3)
    return cv

def tower(cv, cx, w, h, kind, base=88, lit=0.4, seed=1):
    body, rim, shade, roof = "#0d0733", "#3a2a9a", "#080422", "#160c4e"
    x0 = cx - w // 2; x1 = x0 + w - 1
    rnd = random.Random(seed * 131 + cx)
    top = base - h
    for y in range(top, base + 1):
        for x in range(x0, x1 + 1):
            cv.set(x, y, body)
        cv.set(x0, y, shade); cv.set(x0 + 1, y, shade) if w > 8 else None
        cv.set(x1, y, rim); cv.set(x1 - 1, y, mix(rim, body, 0.55))
    for y in range(top + 2, base, 3):             # brick courses
        for x in range(x0 + 2, x1 - 1, 4):
            cv.set(x + (y // 3) % 2 * 2, y, "#0a052b")
    # windows
    for y in range(top + 6, base - 6, 7):
        for wx in ([cx - 1] if w < 14 else [cx - 4, cx + 3]):
            if rnd.random() < lit:
                c = rnd.choice(["#ffcf6b", "#ffcf6b", "#7df9ff", "#c9a3ff"])
                cv.set(wx, y, c); cv.set(wx, y + 1, mix(c, "#ff8a3d", 0.4)); cv.set(wx + 1, y, mix(c, "#000000", 0.35)); cv.set(wx + 1, y + 1, mix(c, "#000000", 0.35))
            else:
                cv.set(wx, y, "#1a1058"); cv.set(wx, y + 1, "#1a1058")
    if kind == "cone":
        hh = int(w * 1.2)
        for j in range(hh):
            half = (w + 2) * (1 - j / float(hh)) / 2.0
            for x in range(int(cx - half), int(cx + half) + 1):
                cv.set(x, top - 1 - j, roof)
            cv.set(int(cx + half), top - 1 - j, rim)
        cv.set(cx, top - hh - 1, "#ffd75e")
    elif kind == "crenel":
        for x in range(x0 - 1, x1 + 2):
            if (x - x0) % 4 < 2:
                cv.rect(x, top - 3, x, top - 1, body); cv.set(x, top - 3, rim if x > cx else "#1a1058")
        cv.span(top, x0 - 1, x1 + 1, "#1a1058")
    elif kind == "orb":
        hh = int(w * 1.6)
        for j in range(hh):
            half = (w + 1) * (1 - j / float(hh)) / 2.0
            for x in range(int(cx - half), int(cx + half) + 1):
                cv.set(x, top - 1 - j, roof)
            cv.set(int(cx + half), top - 1 - j, rim)
        oy = top - hh - 4
        for y in range(oy - 9, oy + 10):
            for x in range(cx - 9, cx + 10):
                r = math.hypot(x + 0.5 - cx, y + 0.5 - oy)
                if r <= 2.2: cv.set(x, y, "#e6fdff" if r < 1.2 else "#7df9ff")
                elif r <= 5 and (x + y) % 2 == 0: cv.set(x, y, "#7df9ff50")
                elif r <= 9 and (x % 2 == 0 and y % 2 == 0): cv.set(x, y, "#7df9ff20")

def floating_island(cv, cx, cy, w, seed):
    rnd = random.Random(seed)
    for j in range(w):
        half = (w / 2.0) * (1 - j / float(w)) ** 0.8
        for x in range(int(cx - half), int(cx + half) + 1):
            cv.set(x, cy + j, "#150c48" if (x + j) % 5 else "#1b1058")
        cv.set(int(cx + half), cy + j, "#33258d")
    cv.span(cy - 1, cx - w // 2, cx + w // 2, "#1c3a52")
    cv.span(cy, cx - w // 2, cx + w // 2, "#24467a")
    tower(cv, cx, 6, 14, "cone", base=cy - 1, lit=0.6, seed=seed)

def layer_mid():
    cv = Px(SW, SH)
    specs = [(14, 16, 58, "cone"), (38, 12, 72, "orb"), (62, 20, 44, "crenel"), (90, 12, 56, "cone"),
             (128, 22, 28, "crenel"), (153, 14, 36, "cone"),
             (184, 14, 62, "cone"), (210, 22, 46, "crenel"), (238, 12, 78, "orb"), (264, 18, 52, "cone")]
    for i, (cx, w, h, k) in enumerate(specs):
        tower(cv, cx, w, h, k, seed=i)
    for (cx, cy, w, s) in ((112, 26, 16, 2), (168, 20, 14, 3), (140, 12, 10, 4)):
        floating_island(cv, cx, cy, w, s)
    # arched bridge between left cluster and centre
    for x in range(97, 121):
        y = 62 + int(((x - 109) / 12.0) ** 2 * 6)
        cv.span(y, x, x, "#1a1058"); cv.set(x, y - 1, "#3a2a9a"); cv.set(x, y + 1, "#0d0733")
    return cv

def layer_fog():
    cv = Px(SW, SH)
    rnd = random.Random(77)
    for _ in range(9):
        cx, cy = rnd.randint(10, SW - 10), rnd.randint(70, 90)
        rx, ry = rnd.randint(30, 70), rnd.randint(3, 6)
        for y in range(cy - ry, cy + ry + 1):
            for x in range(cx - rx, cx + rx + 1):
                d = ((x - cx) / float(rx)) ** 2 + ((y - cy) / float(ry)) ** 2
                if d <= 1:
                    a = "30" if d < 0.35 else ("1e" if d < 0.7 else "10")
                    if d > 0.7 and (x + y) % 2: continue
                    cv.set(x, y, "#c7b5ff" + a)
    return cv

STONES = ["#2a2068", "#33287a", "#241b5c", "#3a2f86"]

def layer_ground():
    cv = Px(SW, SH)
    vx, vy = 140.0, 20.0
    prev_row = {}
    for y in range(HORIZON, SH):
        z = 1000.0 / (y - vy)
        row = int(z / 1.05)
        zp = 1000.0 / (y - 1 - vy)
        seam_row = int(zp / 1.05) != row
        haze = max(0.0, 1 - (y - HORIZON) / 26.0) ** 1.3 * 0.75
        for x in range(SW):
            u = (x + 0.5 - vx) / (y - vy)
            up = (x - 0.5 - vx) / (y - vy)
            col = int(math.floor(u / 0.17)); colp = int(math.floor(up / 0.17))
            seam_col = col != colp
            base = STONES[int(hash2(col, row, 1) * len(STONES))]
            n = hash2(x, y, 5)
            c = base
            if n > 0.93: c = light(base, 0.12)
            elif n < 0.06: c = dark(base, 0.25)
            if seam_row or seam_col:
                c = dark(base, 0.55)
            elif int(1000.0 / (y - 2 - vy) / 1.05) != row:      # highlight just below seam
                c = light(base, 0.16)
            hz = round(haze * 5) / 5.0
            if hz > 0:
                c = mix(c, "#6a33a8", hz * 0.8)
            cv.set(x, y, c)
    # arena dais
    cx, cy, rx, ry = 140, 108, 118, 21
    for y in range(cy - ry - 3, cy + ry + 4):
        for x in range(cx - rx - 3, cx + rx + 4):
            d = ((x + 0.5 - cx) / float(rx)) ** 2 + ((y + 0.5 - cy) / float(ry)) ** 2
            if d <= 1:
                c = cv.get(x, y)
                if c:
                    cv.set(x, y, mix(c, "#7a67ff", 0.14))
            if 0.9 <= d <= 1.0:
                cv.set(x, y, "#a28cff" if y < cy + 6 else "#4a3aa8")
            elif 1.0 < d <= 1.06:
                cv.set(x, y, "#07031c")
            elif 0.84 <= d < 0.9 and (x + y) % 2 == 0:
                cv.set(x, y, "#ffd75e90")
    for k in range(36):                                   # inlaid gold studs on the dais rim
        a = k / 36.0 * math.tau
        cv.set(cx + math.cos(a) * rx * 0.87, cy + math.sin(a) * ry * 0.87, "#ffd75e")
    return cv

def pillar(cv, x0, w, top, flip=False, banner=None):
    stone, hi, lo = "#1d1466", "#4a3aa8", "#0d0733"
    for y in range(top, SH):
        for x in range(x0, x0 + w):
            rel = (x - x0) / float(w - 1)
            c = hi if rel > 0.85 else (stone if rel > 0.4 else (mix(stone, lo, 0.5) if rel > 0.15 else lo))
            if (x - x0) in (w // 3, 2 * w // 3):
                c = mix(c, lo, 0.5)
            if (y - top) % 9 == 0 and y > top + 1:
                c = mix(c, lo, 0.6)
            cv.set(x, y, c)
    # ragged broken top
    rnd = random.Random(x0 + top)
    for x in range(x0, x0 + w):
        k = rnd.randint(0, 5)
        for y in range(top, top + k):
            cv.set(x, y, None)
    # base blocks
    cv.rect(x0 - 3, SH - 18, x0 + w + 2, SH - 1, "#241a78"); cv.rect(x0 - 3, SH - 18, x0 + w + 2, SH - 17, "#5b4ac2"); cv.rect(x0 - 3, SH - 4, x0 + w + 2, SH - 1, "#150d4c")
    cv.rect(x0 - 1, SH - 30, x0 + w, SH - 19, "#1d1466"); cv.rect(x0 - 1, SH - 30, x0 + w, SH - 29, "#4a3aa8")
    if banner:
        bx = x0 + (w if not flip else -9)
        col, sig = banner
        for y in range(top + 6, top + 44):
            sway = int(round(math.sin(y * 0.25) * 0.6))
            for x in range(bx, bx + 9):
                cv.set(x + sway, y, mix(col, "#05030f", 0.45) if x >= bx + 7 else col)
        for k in range(9):
            cv.set(bx + k, top + 44 + (0 if k % 2 == 0 else 1), col)
        cv.span(top + 6, bx - 1, bx + 9, "#ffd75e"); cv.span(top + 7, bx - 1, bx + 9, "#a8690f")
        cv.disc(bx + 4, top + 20, 3.2, sig); cv.disc(bx + 4, top + 20, 1.6, mix(col, "#000000", 0.6)); cv.set(bx + 4, top + 20, sig)

def brazier(cv, cx, y):
    cv.rect(cx - 1, y + 4, cx + 1, y + 16, "#241a78"); cv.rect(cx - 1, y + 4, cx - 1, y + 16, "#4a3aa8")
    for j in range(5):
        half = 6 - j
        cv.span(y + j, cx - half, cx + half, "#2c2090" if j else "#7a67ff")
        cv.set(cx + half, y + j, "#150d4c")
    cv.span(y + 17, cx - 4, cx + 4, "#150d4c"); cv.span(y + 18, cx - 6, cx + 6, "#241a78")
    # coals
    cv.span(y - 1, cx - 4, cx + 4, "#ff5a1f"); cv.set(cx - 1, y - 1, "#ffd24a"); cv.set(cx + 2, y - 1, "#ffd24a")

def layer_pillars():
    cv = Px(SW, SH)
    pillar(cv, 2, 17, 18, banner=("#5b2fd0", "#7df9ff"))
    pillar(cv, SW - 20, 17, 8, flip=True, banner=("#b8301e", "#ffd75e"))
    brazier(cv, 34, 92)
    brazier(cv, SW - 36, 92)
    return cv

def svg_layer(cv, title, extra=""):
    return ('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 %d %d" width="%d" height="%d" shape-rendering="crispEdges" role="img">'
            '<title>%s</title>%s%s</svg>\n') % (cv.w, cv.h, cv.w * 4, cv.h * 4, title, extra, cv.paths())

def build_scene():
    sky, (sa, sb), moon, far, mid, fog, ground, pil = layer_sky(), layer_stars(), layer_moon(), layer_far(), layer_mid(), layer_fog(), layer_ground(), layer_pillars()
    out("scene/layer_sky.svg", svg_layer(sky, "sky"))
    style = ('<style>@media (prefers-reduced-motion:no-preference){.tw,.tw2{animation:tw 3.6s steps(1) infinite}.tw2{animation-delay:-1.8s}'
             '@keyframes tw{0%{opacity:1}50%{opacity:.25}}}</style>')
    out("scene/layer_stars.svg", ('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 %d %d" width="%d" height="%d" shape-rendering="crispEdges" role="img">'
        '<title>stars</title>%s<g class="tw">%s</g><g class="tw2">%s</g></svg>\n') % (SW, SH, SW * 4, SH * 4, style, sa.paths(), sb.paths()))
    out("scene/layer_moon.svg", svg_layer(moon, "moon"))
    out("scene/layer_far.svg", svg_layer(far, "far ridges and castle"))
    out("scene/layer_mid.svg", svg_layer(mid, "tower skyline"))
    out("scene/layer_fog.svg", svg_layer(fog, "fog"))
    out("scene/layer_ground.svg", svg_layer(ground, "arena floor"))
    out("scene/layer_pillars.svg", svg_layer(pil, "foreground pillars and braziers"))
    allp = "".join(c.paths() for c in (sky, sa, sb, moon, far, mid, fog, ground, pil))
    out("scene/scene_flat.svg", ('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 %d %d" width="%d" height="%d" shape-rendering="crispEdges" role="img">'
        '<title>arena scene, all layers flattened</title>%s</svg>\n') % (SW, SH, SW * 4, SH * 4, allp))

# ================================================================= HUD: HP BAR FRAME + COUNTDOWN RING
HP_W, HP_H = 160, 18          # cells, drawn at 2px per cell -> 320 x 36
HP_WINDOW = (26, 5, 153, 12)  # x0, y0, x1, y1 (inclusive) of the transparent window, in cells (player version)
HP_PAL = {
    "player": dict(trim="#c9b8ff", trim_d="#6a4fd0", metal="#1f1760", metal_d="#120c3c", gem=("#3a1a9a", "#8b5cf6", "#e0d2ff"), gold="#ffd75e"),
    "rival":  dict(trim="#ffc07a", trim_d="#c2561c", metal="#3a1210", metal_d="#220a0a", gem=("#8f1f12", "#ff5a2b", "#ffd9a0"), gold="#ffd75e"),
}

def hp_frame(side):
    P = HP_PAL[side]
    cv = Px(HP_W, HP_H)
    ink = "#05030f"
    x0, x1 = 12, HP_W - 1
    # body
    for y in range(HP_H):
        for x in range(x0, x1 + 1):
            cv.set(x, y, ink)
    rows = {1: P["trim"], 2: P["trim"], 3: P["metal"], 14: P["metal"], 15: P["trim_d"], 16: P["trim_d"]}
    for y in range(1, HP_H - 1):
        for x in range(x0 + 1, x1):
            cv.set(x, y, rows.get(y, P["metal"]))
    for x in range(x0 + 1, x1):
        cv.set(x, 2, P["trim_d"] if x % 7 == 0 else P["trim"])
    for y in (4, 13):
        cv.span(y, 22, 154, ink)
    cv.span(3, 22, 154, P["metal_d"]); cv.span(14, 22, 154, P["metal"])
    # window edges (ink) so the transparent hole has a crisp rim
    for y in range(4, 14):
        cv.set(23, y, ink); cv.set(154, y, ink)
    # clear window
    wx0, wy0, wx1, wy1 = HP_WINDOW
    for y in range(wy0, wy1 + 1):
        for x in range(24, 154):
            cv.set(x, y, None)
    # tick notches on the bottom trim (every 10 %)
    for k in range(0, 11):
        x = 24 + int(k * 12.9)
        cv.set(x, 15, P["trim"]); cv.set(x, 16, P["trim"]); cv.set(x, 14, P["trim"])
    # rivets
    for x in (19, 158):
        cv.set(x, 1, "#ffffff"); cv.set(x, 2, P["gold"])
    # right end: pointed tip with a gem
    for k in range(5):
        cv.span(5 + k, 154 + k, 159, P["metal"] if k else P["trim"])
    # glare + shadow overlay on window (translucent, drawn over the fill)
    glare = Px(HP_W, HP_H)
    for x in range(24, 154):
        glare.set(x, wy0, "#00000070"); glare.set(x, wy0 + 1, "#00000038")
        glare.set(x, wy1, "#ffffff18")
        if (x // 6) % 4 == 0:
            glare.set(x, wy0 + 2, "#ffffff22"); glare.set(x + 1, wy0 + 3, "#ffffff22")
    for x in range(30, 120):
        glare.set(x, wy0 + 2, "#ffffff30") if x % 2 == 0 else None
    # cap (circle emblem)
    cx, cy = 9.5, 9.0
    for y in range(HP_H):
        for x in range(0, 24):
            r = math.hypot(x + 0.5 - cx, (y + 0.5 - cy) * 1.0)
            if r <= 9.2: cv.set(x, y, ink)
            if r <= 8.2: cv.set(x, y, P["trim"] if y < cy else P["trim_d"])
            if r <= 6.6: cv.set(x, y, P["metal_d"])
            if r <= 5.6:
                t = ((x - cx) + (y - cy)) / 8.0
                cv.set(x, y, P["gem"][2] if t < -0.45 else (P["gem"][1] if t < 0.2 else P["gem"][0]))
    cv.set(7, 6, "#ffffff"); cv.set(8, 6, "#ffffff"); cv.set(7, 7, "#ffffff")
    for k in range(8):
        a = k * math.pi / 4
        cv.set(cx + math.cos(a) * 7.6 - 0.5, cy + math.sin(a) * 7.6 - 0.5, P["gold"])
    if side == "rival":
        cv, glare = cv.flip(), glare.flip()
    return cv, glare

def hp_svg(side):
    cv, glare = hp_frame(side)
    return ('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 %d %d" width="%d" height="%d" shape-rendering="crispEdges" role="img">'
            '<title>%s HP bar frame (window is transparent)</title>%s<g>%s</g></svg>\n') % (HP_W, HP_H, HP_W * 2, HP_H * 2, side, cv.paths(), glare.paths())

def ring_svg(for_inline=False):
    c = 60
    ticks = []
    for k in range(60):
        r0, r1 = (52, 58) if k % 5 == 0 else (55, 58)
        x0, y0 = polar(c, c, r0, k * 6); x1, y1 = polar(c, c, r1, k * 6)
        ticks.append("M%.1f %.1fL%.1f %.1f" % (x0, y0, x1, y1))
    runes = "".join(rune_path(k, c, c, 46, k * 30 + 15, 0.38) for k in range(12))
    body = (
        '<defs><filter id="rg" x="-20%%" y="-20%%" width="140%%" height="140%%"><feGaussianBlur stdDeviation="1.6" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter></defs>'
        '<circle cx="60" cy="60" r="59" fill="#05030f"/><circle cx="60" cy="60" r="57" fill="#0d0832" stroke="#2b1f86" stroke-width="1.4"/>'
        '<path class="sd-ring__ticks" d="%s" stroke="#6a55d6" stroke-width="1.3" fill="none"/>'
        '<circle cx="60" cy="60" r="41" fill="none" stroke="#1a1060" stroke-width="9"/>'
        '<g class="sd-ring__runes" fill="none" stroke="#5a49c8" stroke-width="1" stroke-linecap="square">%s</g>'
        '<circle cx="60" cy="60" r="41" fill="none" stroke="#05030f" stroke-width="10.5" opacity=".0"/>'
        '<g transform="rotate(-90 60 60)"><circle class="sd-ring__prog" cx="60" cy="60" r="36" fill="none" stroke="#7df9ff" stroke-width="7" stroke-linecap="butt" '
        'pathLength="100" stroke-dasharray="100" stroke-dashoffset="0" filter="url(#rg)"/></g>'
        '<circle cx="60" cy="60" r="31.2" fill="none" stroke="#05030f" stroke-width="1.6"/><circle cx="60" cy="60" r="40.4" fill="none" stroke="#05030f" stroke-width="1.6"/>'
        '<circle cx="60" cy="60" r="29" fill="#0b0724" stroke="#3a2aa8" stroke-width="1.2"/>'
    ) % ("".join(ticks), runes)
    body = body.replace("%%", "%")
    style = ""
    if not for_inline:
        style = ('<style>@media (prefers-reduced-motion:no-preference){.sd-ring__prog{animation:ringdrain 8s linear infinite}'
                 '@keyframes ringdrain{from{stroke-dashoffset:0;stroke:#7df9ff}60%{stroke:#ffd75e}to{stroke-dashoffset:100;stroke:#ff3b5c}}}</style>')
    return ('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120" width="120" height="120" role="img" class="sd-ring"><title>cast countdown ring</title>%s%s</svg>\n') % (style, body)

def build_ui():
    out("ui/hp_frame_player.svg", hp_svg("player"))
    out("ui/hp_frame_rival.svg", hp_svg("rival"))
    out("ui/countdown_ring.svg", ring_svg(False))

# ================================================================= PREVIEW PAGE
def build_preview():
    ring_inline = ring_svg(True).replace("<?xml", "")
    sigil_tiles = "".join(
        '<div class="tile"><span class="sd-sigil sd-sigil--@E@ is-glow" style="width:64px;height:64px"></span>'
        '<span class="sd-sigil sd-sigil--@E@ sd-sigil--medal" style="width:48px;height:48px"></span><b>@E@</b></div>'.replace("@E@", e)
        for e in ELEMENTS)
    tier_samples = {
        "common": ("Spark", "fire", "3 dmg"), "uncommon": ("Frost Needle", "ice", "9 dmg"), "rare": ("Stonefall", "earth", "18 dmg"),
        "epic": ("Malevolent Blackhole", "shadow", "41 dmg"), "legendary": ("Raging Thunder", "lightning", "68 dmg"), "mythic": ("Dawn of Ruin", "light", "100 dmg")}
    cards = "".join(
        ('<div class="sd-frame sd-frame--card sd-tier--@T@ sd-glow cardc"><div class="sd-frame__body cardin"><span class="sd-sigil sd-sigil--@E@ is-glow" style="width:72px;height:72px"></span>'
         '<h4 class="sd-tier-text sd-tier--@T@">@N@</h4><span class="sd-badge sd-badge--@T@ sd-badge--sm"></span><p>@D@</p></div></div>')
        .replace("@T@", t).replace("@E@", tier_samples[t][1]).replace("@N@", tier_samples[t][0]).replace("@D@", tier_samples[t][2]) for t in TIERS)
    banners = "".join(
        ('<div class="sd-frame sd-frame--banner sd-tier--@T@ sd-glow banc"><div class="sd-frame__body"><span class="sd-sigil sd-sigil--medal sd-sigil--@E@" style="width:48px;height:48px;flex:none"></span>'
         '<span class="bantxt">@L@</span></div></div>')
        .replace("@T@", t).replace("@E@", tier_samples[t][1])
        .replace("@L@", {"common": "Charan cast an unbelievably lame fireball that veered off and hit nothing.",
                         "uncommon": "Charan flicked a decent frost needle. It stung a little.",
                         "rare": "Charan dropped a boulder with real conviction.",
                         "epic": "Charan tore open a malevolent blackhole. The air screams.",
                         "legendary": "Charan summoned the raging thunder to decimate his opponent.",
                         "mythic": "Charan rewrote the sky itself. Nobody is getting up from this."}[t]) for t in TIERS)
    badges = "".join('<span class="sd-badge sd-badge--%s"></span>' % t for t in TIERS)
    gems = "".join('<span class="sd-gem sd-gem--%s" style="width:40px;height:40px"></span>' % t for t in TIERS)
    layer_names = ["sky", "stars", "moon", "far", "mid", "fog", "ground", "pillars"]
    A = ASSET_HREF
    layers = "".join('<figure><div class="chk"><img src="%s/scene/layer_%s.svg" alt=""></div><figcaption>layer_%s.svg</figcaption></figure>' % (A, n, n) for n in layer_names)
    stage_layers = "".join('<div class="sd-scene__layer sd-scene__layer--%s"></div>' % n for n in layer_names)
    wiz_strip = ""
    for who in ("player", "rival"):
        wiz_strip += '<div class="strip"><h5>%s</h5>' % who
        wiz_strip += "".join('<figure><img class="sd-pixel" src="%s/sprites/%s_%s.svg" width="96" height="96" alt=""><figcaption>%s</figcaption></figure>' % (A, who, f, f) for f in FRAME_ORDER)
        wiz_strip += '<figure><div class="sd-sprite sd-sprite--%s is-idle"></div><figcaption>.is-idle</figcaption></figure>' % who
        wiz_strip += '<figure><div class="sd-sprite sd-sprite--%s is-cast" style="animation-iteration-count:infinite;animation-duration:1s"></div><figcaption>.is-cast</figcaption></figure>' % who
        wiz_strip += '<figure><div class="sd-sprite sd-sprite--%s is-hit" style="animation-iteration-count:infinite;animation-duration:1.2s"></div><figcaption>.is-hit</figcaption></figure></div>' % who
    wiz_strip += '<div class="strip"><h5>training dummy</h5>' + "".join(
        '<figure><img class="sd-pixel" src="%s/sprites/dummy_%s.svg" width="96" height="96" alt=""><figcaption>%s</figcaption></figure>' % (A, f, f) for f in ("idle0", "idle1", "hit"))
    wiz_strip += '<figure><div class="sd-sprite sd-sprite--dummy is-idle"></div><figcaption>.is-idle</figcaption></figure>'
    wiz_strip += '<figure><div class="sd-sprite sd-sprite--dummy is-hit" style="animation-iteration-count:infinite;animation-duration:1.2s"></div><figcaption>.is-hit</figcaption></figure></div>'
    html = PREVIEW_TEMPLATE.replace("@ENDSCRIPT@", "<" + "/script>").replace("@ASSET@", A)
    for k, v in (("@RING@", ring_inline), ("@SIGILS@", sigil_tiles), ("@CARDS@", cards), ("@BANNERS@", banners), ("@BADGES@", badges), ("@GEMS@", gems),
                 ("@LAYERS@", layers), ("@STAGE_LAYERS@", stage_layers), ("@WIZ@", wiz_strip)):
        html = html.replace(k, v)
    out("preview.html", html, root=PREVIEW_ROOT)

PREVIEW_TEMPLATE = r"""<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Spell Duel art pack preview</title>
<meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="stylesheet" href="@ASSET@/art.css">
<style>
  *{box-sizing:border-box} html{background:#07041c}
  body{margin:0;color:#d9d3ff;font:14px/1.45 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;
       background:radial-gradient(1200px 700px at 50% -10%,#241a78 0,#0d0830 55%,#07041c 100%) fixed}
  .wrap{width:1200px;margin:0 auto;padding:28px 0 60px}
  h1{margin:0 0 4px;font-size:30px;letter-spacing:.14em;text-transform:uppercase;color:#efeaff;text-shadow:0 0 18px #8b5cf6}
  h1 small{display:block;font-size:12px;letter-spacing:.3em;color:#8b83c8;font-weight:400;margin-top:4px;text-shadow:none}
  h2{margin:44px 0 14px;font-size:13px;letter-spacing:.28em;text-transform:uppercase;color:#a78bfa;display:flex;align-items:center;gap:12px}
  h2::before{content:"";width:10px;height:10px;background:#ffd75e;transform:rotate(45deg);box-shadow:0 0 10px #ffd75e}
  h2::after{content:"";flex:1;height:2px;background:repeating-linear-gradient(90deg,#3a2aa8 0 6px,transparent 6px 10px)}
  .note{color:#8b83c8;font-size:12px;margin:-6px 0 12px}
  .stagebox{width:960px;margin:18px auto 0;border:4px solid #05030f;box-shadow:0 0 0 2px #4a3aa8,0 0 60px #5b3fd055;position:relative}
  .row{display:flex;flex-wrap:wrap;gap:12px;align-items:flex-end}
  figure{margin:0;text-align:center} figcaption{font-size:11px;color:#8b83c8;margin-top:4px}
  .strip{display:flex;gap:10px;align-items:flex-end;flex-wrap:wrap;background:#0d0830;border:2px solid #1f1670;padding:10px 12px 8px;margin-bottom:12px;position:relative}
  .strip h5{position:absolute;top:-9px;left:10px;margin:0;background:#07041c;padding:0 8px;font-size:11px;letter-spacing:.2em;text-transform:uppercase;color:#ffd75e}
  .strip figure{background:#1a1160;padding:4px}
  .sd-sprite{--s:3}
  .tile{width:106px;height:140px;background:#0d0830;border:2px solid #1f1670;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;position:relative}
  .tile b{font-size:11px;letter-spacing:.2em;text-transform:uppercase;color:#cfc6ff;font-weight:600}
  .tile .sd-sigil--medal{position:absolute;right:6px;top:6px;width:28px!important;height:28px!important}
  .cardc{width:184px}
  .cardin h4{margin:0;font-size:15px;line-height:1.15} .cardin p{margin:0;font-size:12px;color:#cfc6ff}
  .banc{width:380px;font-size:12px;line-height:1.25;color:#efeaff} .bantxt{display:block}
  .chk{background:conic-gradient(#150e45 25%,#1d1460 0 50%,#150e45 0 75%,#1d1460 0) 0 0/16px 16px;border:2px solid #1f1670;width:290px;height:140px;display:grid;place-items:center}
  .chk img{width:280px;height:auto;display:block}
  .fxbox{width:230px;height:230px;background:#0d0830;border:2px solid #1f1670;position:relative;overflow:hidden}
  .fxbox .sd-fx{left:50%;top:60%}
  .fxbox .ghost{position:absolute;left:50%;top:55%;width:120px;transform:translate(-50%,-50%);opacity:.32;image-rendering:pixelated}
  .fxbox .sd-fx--bolt{top:30%}
  .darkbox{background:#0a0624;border:2px solid #1f1670;padding:12px}
  .hpdemo{display:flex;flex-direction:column;gap:12px}
  .legend{display:grid;grid-template-columns:repeat(3,1fr);gap:6px 24px;font-size:12px;color:#8b83c8}
  /* ---- hero stage ---- */
  .stage .duelist{position:absolute}
  .hud-hp{position:absolute;top:16px}
  .hud-name{position:absolute;top:56px;font-size:12px;letter-spacing:.18em;text-transform:uppercase;color:#efeaff;text-shadow:0 2px 0 #05030f}
  .stage .ringpos{position:absolute;left:420px;top:6px;transform:scale(.92)}
  .announce{position:absolute;left:200px;top:128px;width:560px;z-index:30}
  .announce .sd-frame{width:560px;font-size:13px;color:#fff;text-shadow:0 2px 0 #05030f}
  .announce .bantxt{flex:1}
  .announce .sd-badge{zoom:.7;flex:none}
</style></head>
<body><div class="wrap">
<h1>Spell Duel <small>hand-drawn art pack — drawn by code, no image models, no stock</small></h1>

<div class="stagebox"><div class="sd-scene stage" id="stage">
  @STAGE_LAYERS@
  <i class="sd-flame" style="left:32px;top:292px"></i><i class="sd-flame" style="left:872px;top:292px"></i>
  <div class="sd-rune sd-rune--violet sd-rune--ground" id="runeP" style="--rs:300px;position:absolute;left:110px;top:280px"><i class="sd-rune__outer"></i><i class="sd-rune__mid"></i><i class="sd-rune__inner"></i></div>
  <div class="sd-rune sd-rune--ember sd-rune--ground" id="runeR" style="--rs:300px;position:absolute;left:550px;top:280px"><i class="sd-rune__outer"></i><i class="sd-rune__mid"></i><i class="sd-rune__inner"></i></div>
  <div class="duelist sd-duelist" style="left:164px;top:244px;--s:6"><div class="sd-bob"><div class="sd-sprite sd-sprite--player is-idle" id="wizP" style="--s:6"></div></div></div>
  <div class="duelist sd-duelist" style="left:604px;top:244px;--s:6"><div class="sd-bob" style="animation-delay:-1s"><div class="sd-sprite sd-sprite--rival is-idle" id="wizR" style="--s:6"></div></div></div>
  <div id="fxP" style="position:absolute;left:260px;top:340px"></div><div id="fxR" style="position:absolute;left:700px;top:340px"></div>
  <div class="sd-scene__vignette"></div>
  <div class="hud-hp" style="left:20px"><div class="sd-hp sd-hp--player" id="hpP" style="--hp:1"><div class="sd-hp__window"><i class="sd-hp__trail"></i><i class="sd-hp__fill"></i></div></div></div>
  <div class="hud-hp" style="right:20px"><div class="sd-hp sd-hp--rival" id="hpR" style="--hp:1"><div class="sd-hp__window"><i class="sd-hp__trail"></i><i class="sd-hp__fill"></i></div></div></div>
  <div class="hud-name" style="left:60px">Charan</div><div class="hud-name" style="right:60px">The Ember Rival</div>
  <div class="ringpos"><div class="sd-ring-wrap" id="ringW" style="--cast-time:4s">@RING@<span class="sd-ring__num" id="ringN">4</span></div></div>
  <div class="announce" id="ann"></div>
</div></div>
<p class="note" style="text-align:center;margin-top:16px">live demo loop: cast frames, impact effects, tier banners, HP drain, cast timer. Each loop is a higher tier.</p>

<h2>Duelists &mdash; 32&times;32, 6-frame sheets</h2>
@WIZ@

<h2>Element sigils &mdash; 16&times;16 + 24&times;24 medallions</h2>
<div class="row">@SIGILS@</div>

<h2>Tier cards &mdash; common &rarr; mythic</h2>
<div class="row">@CARDS@</div>
<h2>Tier banners, badges, gems</h2>
<div class="row" style="gap:18px">@BANNERS@</div>
<div class="row" style="margin-top:18px;align-items:center">@BADGES@</div>
<div class="row" style="margin-top:14px;align-items:center">@GEMS@</div>

<h2>Rune circles + impact effects + flame</h2>
<div class="row darkbox" style="gap:24px;align-items:center">
  <div class="sd-rune sd-rune--violet" style="--rs:250px"><i class="sd-rune__outer"></i><i class="sd-rune__mid"></i><i class="sd-rune__inner"></i></div>
  <div class="sd-rune sd-rune--ember is-charging" style="--rs:250px"><i class="sd-rune__outer"></i><i class="sd-rune__mid"></i><i class="sd-rune__inner"></i></div>
  <div class="sd-rune sd-rune--gold" style="--rs:250px"><i class="sd-rune__outer"></i><i class="sd-rune__mid"></i><i class="sd-rune__inner"></i></div>
</div>
<div class="row" style="margin-top:14px">
  <div class="fxbox"><img class="ghost" src="@ASSET@/fx/impact_burst.svg" alt=""><div class="sd-fx sd-fx--burst" data-fx></div></div>
  <div class="fxbox"><img class="ghost" src="@ASSET@/fx/impact_shards.svg" alt=""><div class="sd-fx sd-fx--shards" data-fx></div></div>
  <div class="fxbox"><img class="ghost" src="@ASSET@/fx/impact_bolt.svg" alt=""><div class="sd-fx sd-fx--bolt" data-fx></div></div>
  <div class="fxbox"><img class="ghost" src="@ASSET@/fx/impact_void.svg" alt=""><div class="sd-fx sd-fx--void" data-fx></div></div>
  <div class="fxbox" style="width:150px"><i class="sd-flame" style="left:50px;top:90px"></i><i class="sd-flame" style="left:12px;top:130px;zoom:.6"></i></div>
</div>

<h2>HUD &mdash; HP bar frames + countdown ring</h2>
<div class="row" style="gap:40px;align-items:center">
  <div class="hpdemo darkbox">
    <div class="sd-hp sd-hp--player" style="--hp:1"><div class="sd-hp__window"><i class="sd-hp__trail"></i><i class="sd-hp__fill"></i></div></div>
    <div class="sd-hp sd-hp--player" style="--hp:.55"><div class="sd-hp__window"><i class="sd-hp__trail" style="width:70%"></i><i class="sd-hp__fill"></i></div></div>
    <div class="sd-hp sd-hp--player is-low" style="--hp:.18"><div class="sd-hp__window"><i class="sd-hp__trail" style="width:30%"></i><i class="sd-hp__fill"></i></div></div>
    <div class="sd-hp sd-hp--rival" style="--hp:.72"><div class="sd-hp__window"><i class="sd-hp__trail"></i><i class="sd-hp__fill"></i></div></div>
  </div>
  <div class="darkbox" style="display:flex;gap:20px"><div class="sd-ring-wrap" id="ringDemo" style="--cast-time:6s">@RING@<span class="sd-ring__num">6</span></div>
  <div class="legend" style="grid-template-columns:1fr;align-content:center"><span>ring: stroke-dashoffset 0&rarr;100</span><span>colour: cyan &rarr; gold &rarr; red</span><span>runes ring turns slowly</span></div></div>
</div>

<h2>Scene layers &mdash; 1120&times;540 each, parallax-ready</h2>
<div class="row" style="gap:12px">@LAYERS@</div>
</div>
<script>
(function(){
  var TIERS=["common","uncommon","rare","epic","legendary","mythic"];
  var ELS=["fire","ice","lightning","earth","wind","water","shadow","light","arcane","nature"];
  var FX=["burst","shards","bolt","void"];
  var LINES={common:"Charan cast an unbelievably lame fireball that veered off and hit nothing.",
    uncommon:"Charan flicked a decent frost needle. It stung a little.",rare:"Charan dropped a boulder with real conviction.",
    epic:"Charan tore open a malevolent blackhole. The air screams.",legendary:"Charan summoned the raging thunder to decimate his opponent.",
    mythic:"Charan rewrote the sky itself. Nobody is getting up from this."};
  var DMG={common:3,uncommon:9,rare:18,epic:41,legendary:68,mythic:100};
  var $=function(i){return document.getElementById(i)};
  var q=new URLSearchParams(location.search);
  var step=Math.max(0,TIERS.indexOf(q.get("start")||"epic"));
  var hp={P:1,R:1};
  function once(el,cls){el.classList.remove(cls);void el.offsetWidth;el.classList.add(cls)}
  function round(){
    var t=TIERS[step%TIERS.length],mine=(step%2===0),fxName=FX[step%FX.length];
    var caster=mine?"P":"R",target=mine?"R":"P";
    var cw=$("wiz"+caster),tw=$("wiz"+target),stage=$("stage");
    var name=mine?"Charan":"The Ember Rival";
    $("runeP").classList.toggle("is-charging",mine);$("runeR").classList.toggle("is-charging",!mine);
    cw.classList.remove("is-idle");once(cw,"is-cast");
    var w=$("ringW");w.classList.remove("is-urgent");var n=$("ringN");n.textContent="4";
    var p=w.querySelector(".sd-ring__prog");p.style.animation="none";void p.getBoundingClientRect();p.style.animation="";
    var ann=$("ann");
    ann.innerHTML='<div class="sd-frame sd-frame--banner sd-tier--'+t+' sd-glow sd-reveal"><div class="sd-frame__body"><span class="sd-sigil sd-sigil--medal sd-sigil--'+ELS[step%ELS.length]+'" style="width:56px;height:56px;flex:none"></span><span class="bantxt">'+LINES[t].replace("Charan",name)+'</span><span class="sd-badge sd-badge--'+t+'"></span></div></div>';
    setTimeout(function(){
      tw.classList.remove("is-idle");once(tw,"is-hit");
      var host=$("fx"+target);host.innerHTML='<div class="sd-fx sd-fx--'+fxName+' is-play"></div>';
      if(t==="legendary"||t==="mythic"){once(stage,"is-flash");once(stage,"is-shake")}
      hp[target]=Math.max(.08,hp[target]-DMG[t]/260);
      var bar=$("hp"+target);bar.style.setProperty("--hp",hp[target]);once(bar,"is-hit");
      bar.classList.toggle("is-low",hp[target]<.3);
      var d=document.createElement("div");d.className="sd-dmg sd-tier--"+t;d.textContent="-"+DMG[t];d.style.left=(mine?660:230)+"px";d.style.top="230px";stage.appendChild(d);
      setTimeout(function(){d.remove()},1100);
    },520);
    setTimeout(function(){cw.classList.add("is-idle");tw.classList.add("is-idle")},1500);
    step++;if(hp.P<.15||hp.R<.15){hp.P=1;hp.R=1;$("hpP").style.setProperty("--hp",1);$("hpR").style.setProperty("--hp",1);$("hpP").classList.remove("is-low");$("hpR").classList.remove("is-low")}
  }
  round();setInterval(round,3800);
  var s=4;setInterval(function(){s=s<=1?4:s-1;$("ringN").textContent=s;$("ringW").classList.toggle("is-urgent",s<=1)},1000);
  // static-page extras: replay fx boxes and the demo ring
  [].forEach.call(document.querySelectorAll("[data-fx]"),function(el,i){setInterval(function(){once(el,"is-play")},1800);setTimeout(function(){once(el,"is-play")},150+i*300)});
  setInterval(function(){var r=$("ringDemo").querySelector(".sd-ring__prog");r.style.animation="none";void r.getBoundingClientRect();r.style.animation=""},6200);
})();
@ENDSCRIPT@</body></html>
"""

if __name__ == "__main__":
    build_sprites()
    build_sigils()
    build_tiers()
    build_runes()
    build_fx()
    build_scene()
    build_ui()
    build_preview()
