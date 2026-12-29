"""What each agent looks like: body and face targets, clothes, hair. All original designs."""
import numpy as np

import people as pp
from human import ARM, FOOT_B, HEAD_B, CHEST_B, PELVIS_B, SHOULDER, TAIL_B, THIGH_B, UPPER_B
from models import ball, box, cone, cut, join, keep, rot
from people import A, Agent, fbm, mirror, mix, noise, rgb, step

# Boots and soles, the same for everyone; paint and colours tell them apart.
def boot(p):
    q = mirror(p) - [0.09, 0, 0]
    d = join(0.022, cone(q, (0, 0.2, 0.008), (0, 0.07, 0.008), 0.056, 0.05), cone(q, (0, 0.03, 0.028), (0, 0.022, -0.075), 0.047, 0.04), cone(q, (0, 0.022, -0.075), (0, 0.012, -0.125), 0.042, 0.034))
    d = join(0.006, d, cone(q, (0, 0.205, 0.008), (0, 0.19, 0.008), 0.06, 0.06))
    for i in range(5): d = join(0.003, d, cone(q, (-0.032, 0.05 + i * 0.03, -0.047 + i * 0.006), (0.032, 0.05 + i * 0.03, -0.047 + i * 0.006), 0.0055, 0.0055))
    return np.maximum(d, -0.005 - q[:, 1])


def sole(p):
    q = mirror(p) - [0.09, 0, 0]
    d = np.maximum(join(0.03, cone(q * [1, 0.2, 1], (0, 0, 0.032), (0, 0, -0.07), 0.052, 0.05), cone(q * [1, 0.2, 1], (0, 0, -0.07), (0, 0, -0.13), 0.05, 0.036)), np.abs(q[:, 1] + 0.006) - 0.0135)
    return d



arm_u = lambda p: (mirror(p) - SHOULDER) @ ARM
line = lambda g, w=0.0011: np.clip(1 - np.abs(g) / w, 0, 1)


def cloth(p, c, rough=0.88, weave=0.05, wear=0.08):
    """Painted cloth: broad soft variation, not noise."""
    c = np.broadcast_to(rgb(c) if isinstance(c, str) else c, (len(p), 3)); k = 1 + wear * fbm(p, 14) + weave * noise(p, 420)
    return dict(rgb=c * k[:, None], rough=np.full(len(p), rough), metal=np.zeros(len(p)), glow=np.zeros(len(p)))


def over(o, k, c, rough=None, metal=None, glow=None):
    k = np.asarray(k, float); o['rgb'] = mix(o['rgb'], rgb(c) if isinstance(c, str) else c, k)
    for n, v in (('rough', rough), ('metal', metal), ('glow', glow)):
        if v is not None: o[n] = o[n] * (1 - k) + v * k
    return o


def seam(o, g, dark=0.55, w=0.0014): o['rgb'] = o['rgb'] * (1 - dark * line(g, w))[:, None]; return o


def folds(p, k=1.0):
    """Creases where cloth gathers: elbows, waist, crotch, knees, and stacked over the boots."""
    m = mirror(p); y, z = p[:, 1], p[:, 2]; u = arm_u(p); w = 0.9 * noise(p, 9) + 0.4 * noise(p, 21); out = np.zeros(len(p)); far = m[:, 0] > 0.17
    out += far * np.exp(-((u - 0.25) / 0.06) ** 2) * np.sin(u * 190 + z * 45 + w * 3) * 0.0042
    out += far * np.exp(-((u - 0.44) / 0.05) ** 2) * np.sin(u * 260 + w * 3) * 0.0028
    out += (y < 0.7) * np.exp(-((y - 0.46) / 0.07) ** 2) * np.sin(y * 170 + m[:, 0] * 40 + z * 30 + w * 3) * 0.0045
    out += (y < 0.4) * np.exp(-((y - 0.23) / 0.05) ** 2) * np.sin(y * 210 + z * 25 + w * 3) * 0.0045
    out += np.exp(-((y - 0.83) / 0.05) ** 2) * np.sin(m[:, 0] * 130 - y * 120 + w * 3) * 0.0028 * (z < 0.02)
    out += ~far * np.exp(-((y - 1.02) / 0.07) ** 2) * np.sin(y * 150 + m[:, 0] * 40 + w * 4) * 0.0030
    return out * k


def top(b, thick, hem, sleeve, neck=1.36, fold=1.0, puff=None, front=None):
    """Anything worn on the trunk and arms. hem and neck are heights, sleeve a length down the arm; puff(p) adds thickness."""
    def f(p):
        a, u, y = b.at(b.arm, p), arm_u(p), p[:, 1]; d = b.soft(p) - np.maximum(thick + folds(p, fold), 0.0045) - (0 if puff is None else puff(p))
        d = keep(d, np.minimum((hem(p) if callable(hem) else hem) - y, (0.5 - a) * 0.08)); d = keep(d, np.minimum(u - sleeve, (a - 0.4) * 0.08)); d = keep(d, y - (neck(p) if callable(neck) else neck))
        return d if front is None else front(p, d)
    return f


def trousers(b, thick, waist=0.985, end=0.16, loose=0.0, fold=1.0):
    def f(p):
        y = p[:, 1]; t = thick + loose * step(0.86, 0.6, y) * (1 - 0.35 * step(0.3, 0.17, y)); d = b.soft(p) - np.maximum(t + folds(p, fold), 0.005)
        d = keep(d, y - waist); d = keep(d, end - y); return keep(d, (b.at(b.arm, p) - 0.5) * 0.08)
    return f


def ring(f, g, t, h): return lambda p: np.maximum(np.maximum(f(p) - t, -f(p) - 0.006), np.abs(g(p)) - h) - 0.0012  # a band around whatever f is


TORSO = ((-0.3, 0.84, -0.22), (0.3, 1.44, 0.22)); UPPERS = ((-0.5, 0.8, -0.22), (0.5, 1.46, 0.22)); LOWERS = ((-0.26, 0.1, -0.2), (0.26, 1.02, 0.2)); FEET = ((-0.17, -0.03, -0.19), (0.17, 0.27, 0.1)); LEGS = ((-0.26, 0.2, -0.2), (0.26, 0.95, 0.2))


def collar(b, h0, h1, r0, r1, thick=0.007, open_=0.05, tilt=0.35):
    """A standing collar: a cone shell round the neck, open in front."""
    def f(p):
        y = p[:, 1] - tilt * (p[:, 2] - 0.02) * 0.6; k = np.clip((y - h0) / (h1 - h0), 0, 1); r = r0 + (r1 - r0) * k; q = np.hypot(p[:, 0], (p[:, 2] - 0.015 + 0.02 * k) * 0.95)
        d = np.maximum(np.abs(q - r) - thick, np.abs(y - (h0 + h1) / 2) - (h1 - h0) / 2); return cut(d, np.maximum(np.abs(p[:, 0]) - open_ * (0.3 + 0.9 * k), p[:, 2]), 0.006)
    return f


def shoes(a, c, sole_c, accent, tris=1500, high=1.0, strap=None):
    def paint(p, n):
        q = mirror(p); o = cloth(p, c, 0.5, 0.02); y = p[:, 1]; toe = step(-0.07, -0.085, p[:, 2]); o = over(o, toe * (y < 0.05), rgb(c) * 0.55); o = over(o, step(0.03, 0.05, p[:, 2]) * step(0.1, 0.08, y), accent, 0.45)
        seam(o, y - 0.105 - p[:, 2] * 0.3); seam(o, p[:, 2] + 0.077); o = over(o, step(0.183, 0.187, y), accent); return o
    a.add(boot, *FEET, tris, paint, hides=True)
    def rub(p, n): o = cloth(p, sole_c, 0.8, 0.02); return over(o, np.abs(p[:, 1] + 0.004) < 0.003, accent)
    a.add(sole, *FEET, tris // 3, rub, bone=lambda p: np.where(p[:, 0] < 0, FOOT_B, FOOT_B + 1))


def hands(a, face, glove=None, finger=True, cuff=0.45, accent=None):
    """Skin everywhere; from the cuff on, a glove. finger: does it cover the fingertips?"""
    b = a.b; tips = np.zeros(len(b.P))
    for k, iw in b.base.W.items():
        if ('_02_' in k or '_03_' in k) and not k.startswith(('spine', 'thumb_02')): tips[iw[:, 0].astype(int)] += iw[:, 1]
    from scipy.spatial import cKDTree
    ids = np.where(b.W[:, 6:8].sum(1) > 0.5)[0]; tree = cKDTree(b.P[ids])
    def paint(p, n):
        o = face(p, n)
        if glove is None: return o
        o = dict(rgb=o['rgb'], rough=np.broadcast_to(o['rough'], len(p)).astype(float), metal=np.zeros(len(p)), glow=np.zeros(len(p))); d, i = tree.query(p); u = arm_u(p); k = (u > cuff) & (np.abs(p[:, 0]) > 0.3)
        t = tips[ids][i]
        if not finger: k &= t < 0.45
        g = cloth(p, glove, 0.62, 0.05); seam(g, t - 0.3, 0.5, 0.12)
        for n_ in g: o[n_] = np.where(k[:, None] if g[n_].ndim == 2 else k, g[n_], o[n_])
        back = k & (n[:, 0] * np.sign(p[:, 0]) > 0.45) & (t < 0.25) & (u > cuff + 0.03)
        if accent: o = over(o, back, accent, 0.45)
        return o
    return paint


def strap(f, plane, w, t=0.005, where=None):
    """A flat band that lies on a garment along a plane."""
    n, o = A(*plane[0]), plane[1]; n = n / np.linalg.norm(n)
    def g(p): d = np.maximum(np.maximum(f(p) - t, -f(p) - 0.004), np.abs(p @ n - o) - w); return d if where is None else np.maximum(d, where(p))
    return g


def hairline(b, p, line_=0.0):
    y = p[:, 1] - b.eye[1]; z = p[:, 2]; return y - np.interp(z, [-0.12, -0.075, -0.045, -0.01, 0.02, 0.06], [0.062 + line_, 0.054 + line_, 0.034, 0.012, -0.012, -0.03])


def scalp_paint(b, face, colour, k=0.9, line_=0.0, stubble=None):
    def f(p, n):
        o = face(p, n); h = hairline(b, p, line_) + 0.004 * noise(p, 90); m = k * step(-0.004, 0.006, h) * (p[:, 1] > 1.44); ear = b.base.root / 'textures/mpfb_ears.jpg'
        d, i = b.tree.query(p); m = m * (1 - pp.sample(ear, b.uv[i])); o['rgb'] = mix(o['rgb'], rgb(colour), m)
        if stubble: q = mirror(p); j = step(-0.045, -0.062, p[:, 1] - b.eye[1]) * step(1.375, 1.40, p[:, 1]) * step(0.0, -0.03, p[:, 2]) * (1 - pp.sample(b.base.root / 'textures/mpfb_lips.jpg', b.uv[i])); lipz = np.exp(-(q[:, 0] / 0.02) ** 2 - ((p[:, 1] - b.eye[1] + 0.047) / 0.005) ** 2); o['rgb'] = mix(o['rgb'], rgb(stubble), np.clip(np.maximum(j, lipz) * (0.42 + 0.3 * noise(p, 700)), 0, 0.7))
        return o
    return f


def cap(b, t, line_=0.0): return lambda p: np.maximum(b.soft(p) - t, -hairline(b, p, line_ + 0.004))


# --- Comet, duelist: quick, loud, a cropped flight jacket and a windblown bob --------------------------
def comet(base, k):
    a = Agent(base, dict(sex='female', race={'african': 0.45, 'caucasian': 0.3, 'asian': 0.25}, muscle=0.62, weight=0.4, extra={'head/head-oval': 0.5, 'eyes/l-eye-scale-incr': 0.35, 'mouth/mouth-lowerlip-volume-incr': 0.3, 'nose/nose-scale-horiz-decr': 0.35, 'eyebrows/eyebrows-angle-up': 0.4, 'cheek/l-cheek-bones-incr': 0.4})); b = a.b; a.iris = rgb('#a8672a')
    face = lambda p, n: a.face(p, n, '#b07a58', '#b0504a', '#2a1a16', blush=0.45, liner=1.0, shadow='#a8503c')
    pants = trousers(b, 0.008, fold=0.8)
    def legs(p, n):
        o = cloth(p, '#23262e', 0.7); x = np.abs(p[:, 0]); outer = (n[:, 0] * np.sign(p[:, 0]) > 0.75) & (p[:, 1] < 0.88); o = over(o, outer, '#e9e1d2'); o = over(o, outer & (np.abs(p[:, 2] - 0.004) < 0.008), '#ff5a3c')
        o = over(o, (p[:, 1] < 0.56) & (p[:, 1] > 0.38) & (n[:, 2] < -0.35), '#3a3f4b', 0.5); seam(o, p[:, 1] - 0.56); seam(o, p[:, 1] - 0.38); return o
    a.add(pants, *LOWERS, 1500, legs, hides=True)
    shirt = top(b, 0.006, 0.95, 0.05, neck=1.365, fold=0.7)
    a.add(shirt, *TORSO, 800, lambda p, n: seam(over(cloth(p, '#2c313c', 0.75), (np.abs(p[:, 1] - 1.02 - 0.25 * np.abs(p[:, 0])) < 0.012), '#ff5a3c'), p[:, 0]), hides=True)
    jf = lambda p, d: cut(d, np.maximum(np.abs(p[:, 0]) - 0.030 - 0.35 * np.maximum(p[:, 1] - 1.12, 0) - 0.12 * np.maximum(1.12 - p[:, 1], 0), p[:, 2] + 0.01), 0.008)
    jacket = top(b, 0.021, 1.075, 0.40, neck=1.35, fold=1.5, puff=lambda p: 0.010 * step(1.13, 1.09, p[:, 1]) * 0 + 0.008 * np.exp(-((arm_u(p) - 0.36) / 0.05) ** 2) * (np.abs(p[:, 0]) > 0.2), front=jf)
    def jac(p, n):
        u, y, x = arm_u(p), p[:, 1], np.abs(p[:, 0]); sl = (x > 0.19) & (u > 0.05); o = cloth(p, '#f0e8da', 0.72); o = over(o, sl, '#ff5a3c'); o = over(o, sl & (u > 0.2) & (u < 0.225), '#f0e8da'); o = over(o, sl & (u > 0.372), '#23262e'); o = over(o, ~sl & (y < 1.105), '#23262e')
        o = over(o, ~sl & (y > 1.27), '#ff5a3c'); seam(o, (y - 1.27) * ~sl + sl); seam(o, u - 0.05); seam(o, (y - 1.105) * ~sl + sl); o = over(o, ~sl & (p[:, 2] < 0) & (x < 0.047 + 0.35 * np.maximum(y - 1.12, 0)) & (n[:, 2] < -0.2), '#23262e'); r = np.hypot(p[:, 0], y - 1.2); return over(o, (p[:, 2] > 0) & ((r < 0.022) | (np.abs(r - 0.036) < 0.004)), '#23262e')
    a.add(jacket, *UPPERS, 2500, jac, hides=True)
    a.add(collar(b, 1.315, 1.385, 0.084, 0.098, open_=0.05), (-0.14, 1.26, -0.14), (0.14, 1.45, 0.16), 500, lambda p, n: over(cloth(p, '#ff5a3c', 0.72), np.hypot(p[:, 0], p[:, 2] - 0.0) < 0.088, '#23262e'), bone=CHEST_B)
    # The scarf's two ends stream behind on their own bone.
    def ends(p):
        d = 9.0
        for s, l, x0 in ((-1, 0.40, 0.035), (1, 0.33, 0.03)):
            t = np.clip((1.33 - p[:, 1]) / l, 0, 1); q = p - np.column_stack([s * (x0 + 0.05 * t) + 0.012 * np.sin(t * 9 + s), 0 * t, 0.12 + 0.03 * t + 0.012 * np.sin(t * 11 + s)]); d = np.minimum(d, np.maximum(np.maximum(np.abs(q[:, 0]) - 0.026 - 0.012 * t, np.abs(q[:, 2]) - 0.004), np.maximum(p[:, 1] - 1.34, 1.33 - l + 0.03 * q[:, 0] / 0.03 - p[:, 1])))
        return d - 0.002
    a.add(ends, (-0.16, 0.88, 0.06), (0.16, 1.37, 0.2), 500, lambda p, n: over(cloth(p, '#ff5a3c', 0.8), (np.abs((p[:, 1] - 1.0) % 0.36 - 0.03) < 0.012), '#f0e8da'), bone=TAIL_B)
    belt = ring(pants, lambda p: p[:, 1] - 0.955 + 0.02 * np.cos(p[:, 0] * 9), 0.011, 0.017); a.add(belt, *TORSO, 380, lambda p, n: over(cloth(p, '#ff5a3c', 0.55), (np.abs(p[:, 0]) < 0.024) & (p[:, 2] < 0), '#c8ccd0', 0.3, 0.9))
    pouch = lambda p: np.minimum(box(p, (-0.155, 0.84, 0.0), (0.024, 0.06, 0.045), 0.012, rot('z', -0.08)), ring(pants, lambda p: np.where(p[:, 0] < -0.02, p[:, 1] - 0.79, 9), 0.008, 0.012)(p)); a.add(pouch, *LEGS, 420, lambda p, n: over(cloth(p, '#3a3f4b', 0.6), np.abs(p[:, 1] - 0.865) < 0.004, '#ff5a3c'), bone=THIGH_B)
    shoes(a, '#f0e8da', '#23262e', '#ff5a3c')
    # Hair: a side part, swept across and flicked out at the jaw.
    P, N = a.scalp(150, 3); S = []
    for i, (p, n) in enumerate(zip(P, N)):
        part = -0.028; s = np.sign(p[0] - part) or 1; front = p[2] < -0.05
        flow = lambda q, n, t, s=s, front=front, p=p: A(s * (0.9 - 0.9 * t) + (0.55 * s * max(0, t - 0.65)), 0.25 - 1.5 * t if front else -0.35 - 0.9 * t, (0.5 if front else 0.45 if p[2] > 0 else 0.28) * (1 - 0.8 * t) - 0.25 * max(0, t - 0.6))
        S.append(a.grow(p, n, flow, (0.115 if front else 0.085 + 0.10 * np.clip((p[1] - 1.49) / 0.1, 0, 1)) * (0.85 + 0.3 * ((i * 7) % 10) / 10), 0.0115, seed=i, lift=0.008, curl=0.0025, freq=0.8))
    a.hair(S, 2300, '#2a1b1c', '#ff6a45', cap=cap(b, 0.008))
    ring_ = lambda p: np.hypot(np.hypot(p[:, 2] + 0.002, p[:, 1] - b.eye[1] + 0.047) - 0.0085, np.abs(p[:, 0]) - 0.071) - 0.0016; a.add(ring_, (-0.09, 1.42, -0.02), (0.09, 1.47, 0.02), 220, lambda p, n: over(cloth(p, '#d8a24a'), np.ones(len(p)), '#d8a24a', 0.25, 1), bone=HEAD_B, grid=0.0013)
    a.skin(hands(a, scalp_paint(b, face, '#2a1b1c'), '#23262e', False, 0.455, '#ff5a3c')); return a


# --- Umbra, controller: tall coat, silver hair, calm ---------------------------------------------------
def umbra(base, k):
    a = Agent(base, dict(sex='male', race={'caucasian': 0.75, 'asian': 0.25}, muscle=0.6, weight=0.38, extra={'chin/chin-width-decr': 0.2, 'chin/chin-prominent-incr': 0.3, 'cheek/l-cheek-bones-incr': 0.7, 'cheek/l-cheek-volume-decr': 0.5, 'eyebrows/eyebrows-trans-down': 0.3, 'eyebrows/eyebrows-angle-up': 0.3, 'nose/nose-scale-horiz-decr': 0.3, 'mouth/mouth-scale-horiz-decr': 0.2})); b = a.b; a.iris = rgb('#8a7ad8')
    face = lambda p, n: a.face(p, n, '#d3a78c', '#a8695f', '#5a5560', blush=0.15, brow_up=0.0165, brow_w=0.0050, liner=0.5)
    pants = trousers(b, 0.009); a.add(pants, *LOWERS, 1300, lambda p, n: seam(cloth(p, '#1d1b26', 0.75), p[:, 2] - 0.0), hides=True)
    vest = top(b, 0.010, 0.94, 0.02, neck=lambda p: 1.345 - 0.4 * np.maximum(0.05 - np.abs(p[:, 0]), 0) * (p[:, 2] < 0), fold=0.6)
    def ve(p, n):
        o = cloth(p, '#8d85a8', 0.7); seam(o, p[:, 0] - 0.012); s = np.abs(p[:, 0]) + 0.6 * (p[:, 1] - 1.1); o = over(o, (p[:, 2] < 0) & (np.abs((p[:, 1] - 1.0) % 0.06 - 0.03) < 0.005) & (np.abs(p[:, 0] - 0.024) < 0.005), '#e2c37a', 0.3, 0.9); return over(o, np.abs(s - 0.13) < 0.004, '#5a5278')
    a.add(vest, *TORSO, 900, ve, hides=True)
    # The coat: open front, wide lapels, heavy shoulders, tails to the calf.
    op = lambda p, d: cut(d, np.maximum(np.abs(p[:, 0] + 0.0) - 0.045 - 0.05 * np.clip((p[:, 1] - 1.0) / 0.3, 0, 1), p[:, 2] + 0.0), 0.008)
    coat = top(b, 0.024, 0.93, 0.455, neck=1.355, fold=1.4, puff=lambda p: 0.012 * np.exp(-((arm_u(p) - 0.0) / 0.05) ** 2) * (p[:, 1] > 1.2), front=op)
    trim = lambda p: (p[:, 2] < 0) & (np.abs(p[:, 0]) < 0.060 + 0.05 * np.clip((p[:, 1] - 1.0) / 0.3, 0, 1))
    def co(p, n):
        u, x, y = arm_u(p), np.abs(p[:, 0]), p[:, 1]; sl = (x > 0.19) & (u > 0.05); o = cloth(p, '#2b2740', 0.78); o = over(o, ~sl & (y > 1.24 + 0.1 * x), '#39335a'); seam(o, np.where(sl, 9, y - 1.24 - 0.1 * x)); o = over(o, trim(p) & ~sl, '#e2c37a', 0.4, 0.6); cuff = sl & (u > 0.38); o = over(o, cuff, '#8d85a8'); o = over(o, sl & (np.abs(u - 0.38) < 0.004), '#e2c37a', 0.35, 0.8); r = np.hypot(p[:, 0], y - 1.17); return over(o, (p[:, 2] > 0) & (np.abs(r - 0.05 - 0.012 * np.cos(4 * np.arctan2(p[:, 0], y - 1.17))) < 0.0035), '#e2c37a', 0.4, 0.7)
    a.add(coat, *UPPERS, 2500, co, hides=True)
    def tails(p):
        s = np.clip((0.96 - p[:, 1]) / 0.56, 0, 1); ax, az = 0.158 + 0.075 * s ** 0.8, 0.122 + 0.10 * s ** 0.8; th = np.arctan2(p[:, 0], p[:, 2]); r = np.hypot(p[:, 0] / ax, (p[:, 2] - 0.005) / az); w = 0.012 * s * np.sin(th * 7 + 0.6) + 0.004 * np.sin(p[:, 1] * 25 + th * 3) * s
        d = np.abs((r - 1) * np.minimum(ax, az) - w) - 0.005; d = np.maximum(d, np.maximum(p[:, 1] - 0.965, 0.40 + 0.02 * np.cos(th * 2) - p[:, 1])); gap = np.maximum(np.abs(p[:, 0]) - 0.055 - 0.12 * s, p[:, 2]); d = cut(d, gap, 0.006); vent = np.maximum(np.abs(p[:, 0]) - 0.02 * s, np.maximum(-p[:, 2], p[:, 1] - 0.72)); return cut(d, vent, 0.004)
    def tw(p):
        W = np.zeros((len(p), 14)); s = np.clip((0.96 - p[:, 1]) / 0.3, 0, 1); back = step(-0.05, 0.09, p[:, 2]); t = s * back; W[:, TAIL_B] = t; L = np.where(p[:, 0] < 0, THIGH_B, THIGH_B + 1); W[np.arange(len(p)), L] = s * (1 - back) * 0.8; W[:, PELVIS_B] = 1 - W.sum(1); return W
    def tp(p, n):
        s = np.clip((0.96 - p[:, 1]) / 0.56, 0, 1); inner = n[:, 0] * p[:, 0] + n[:, 2] * p[:, 2] < 0; o = cloth(p, mix(np.tile(rgb('#2b2740'), (len(p), 1)), rgb('#1b1828'), s * 0.6)); o = over(o, inner, '#7a5fd0'); return over(o, (np.abs(p[:, 1] - 0.435 - 0.02 * np.cos(np.arctan2(p[:, 0], p[:, 2]) * 2)) < 0.006) & ~inner, '#e2c37a', 0.4, 0.7)
    a.add(tails, (-0.31, 0.36, -0.27), (0.31, 0.99, 0.29), 1500, tp, bone=tw, grid=0.0055)
    a.add(lambda p: np.maximum(np.maximum(b.soft(p) - 0.038, 0.004 - b.soft(p)), np.maximum(np.abs(p[:, 1] - 0.965) - 0.024, (b.at(b.arm, p) - 0.4) * 0.08)) - 0.002, *TORSO, 500, lambda p, n: over(cloth(p, '#15131c', 0.5), (p[:, 2] < 0) & (np.abs(p[:, 0]) < 0.028), '#e2c37a', 0.35, 0.9))
    a.add(collar(b, 1.31, 1.425, 0.082, 0.112, 0.006, 0.075, 0.6), (-0.16, 1.24, -0.15), (0.16, 1.5, 0.18), 700, lambda p, n: over(over(cloth(p, '#39335a', 0.78), n[:, 0] * p[:, 0] + n[:, 2] * (p[:, 2]) < 0, '#7a5fd0'), p[:, 1] - 0.21 * (p[:, 2] - 0.02) > 1.418, '#e2c37a', 0.4, 0.7), bone=CHEST_B, grid=0.0045)
    a.add(lambda p: np.minimum(ball(p, A(0.0, 1.295, -0.120), (0.017, 0.017, 0.008)), 9), (-0.04, 1.26, -0.15), (0.04, 1.33, -0.09), 200, lambda p, n: over(over(cloth(p, '#e2c37a'), np.ones(len(p)), '#e2c37a', 0.3, 0.9), np.hypot(p[:, 0], p[:, 1] - 1.295) < 0.0105, '#9a7cff', 0.3, 0, 1), bone=CHEST_B, grid=0.003)
    shoes(a, '#15131c', '#0e0d12', '#e2c37a')
    P, N = a.scalp(95, 5, line=0.006); S = []
    for i, (p, n) in enumerate(zip(P, N)):
        top_ = p[1] > 1.545; flow = lambda q, n, t, p=p, top_=top_: A(np.sign(p[0]) * 0.12 + 0.18 * (1 - t), (0.75 * (1 - t) - 0.6 * t) if p[2] < -0.03 else -0.25 - 0.5 * t, 1.0)
        S.append(a.grow(p, n, flow, (0.19 if top_ else 0.115) * (0.85 + 0.3 * ((i * 7) % 10) / 10), 0.0145 if top_ else 0.0105, seed=i, lift=0.012 if p[2] < -0.05 else 0.006, curl=0.0015, freq=0.7))
    a.hair(S, 2100, '#8d8c9c', '#e6e4ee', cap=cap(b, 0.007, 0.006))
    a.skin(hands(a, scalp_paint(b, face, '#8d8c9c', 0.8, 0.006, stubble='#5a525a'), '#15131c', True, 0.44, '#4a4170')); return a


# --- Beacon, sentinel: broad, warm, carries everyone's gear --------------------------------------------
def beacon(base, k):
    a = Agent(base, dict(sex='male', race={'african': 0.85, 'caucasian': 0.15}, muscle=0.88, weight=0.56, extra={'chin/chin-width-incr': 0.4, 'head/head-square': 0.5, 'nose/nose-scale-horiz-decr': 0.15, 'mouth/mouth-angles-up': 0.35, 'neck/neck-scale-horiz-incr': 0.3})); b = a.b; a.iris = rgb('#5a3820')
    face = lambda p, n: a.face(p, n, '#6e4632', '#7a4338', '#120c0a', blush=0.15, brow_w=0.0052, liner=0.3)
    pants = trousers(b, 0.014, loose=0.012, fold=1.3)
    def pa(p, n):
        y = p[:, 1]; o = cloth(p, '#4a5240', 0.88); side_ = n[:, 0] * np.sign(p[:, 0]) > 0.6; pocket = side_ & (y < 0.72) & (y > 0.57); o = over(o, pocket, '#3d4435'); seam(o, np.where(side_, y - 0.72, 9)); seam(o, np.where(side_, y - 0.57, 9)); seam(o, np.where(side_, y - 0.69, 9)); seam(o, np.where(~side_, p[:, 0], 9) + (y < 0.8)); return o
    a.add(pants, *LOWERS, 1600, pa, hides=True)
    shirt = top(b, 0.011, 0.93, 0.20, neck=1.36, fold=1.2, puff=lambda p: 0.006 * np.exp(-((arm_u(p) - 0.185) / 0.014) ** 2) * (np.abs(p[:, 0]) > 0.2))
    a.add(shirt, *UPPERS, 1300, lambda p, n: seam(over(cloth(p, '#f2e6cf', 0.88), (np.abs(p[:, 0]) > 0.2) & (arm_u(p) > 0.168), '#e8a02c'), arm_u(p) - 0.168), hides=True)
    baffle = lambda p: 0.007 * np.abs(np.sin((p[:, 1] - 1.0) * np.pi / 0.062)) ** 0.6
    vf = lambda p, d: cut(d, np.maximum(np.abs(p[:, 0]) - 0.022 - 0.22 * np.maximum(p[:, 1] - 1.2, 0), p[:, 2] + 0.02), 0.01)
    vest = top(b, 0.028, 0.955, 0.012, neck=1.35, fold=0.5, puff=baffle, front=vf)
    def ve(p, n):
        y = p[:, 1]; o = cloth(p, '#e8a02c', 0.6); o = over(o, y > 1.255, '#2e3a40'); o = over(o, y < 0.985, '#2e3a40'); seam(o, y - 1.255); seam(o, y - 0.985); return over(o, (p[:, 2] < 0) & (np.abs(p[:, 0]) < 0.036 + 0.22 * np.maximum(y - 1.2, 0)), '#2e3a40')
    a.add(vest, *TORSO, 2000, ve, hides=True)
    a.add(collar(b, 1.31, 1.375, 0.092, 0.104, 0.011, 0.055), (-0.15, 1.25, -0.15), (0.15, 1.44, 0.17), 450, lambda p, n: cloth(p, '#2e3a40', 0.6), bone=CHEST_B)
    pack = lambda p: join(0.012, box(p, (0, 1.14, 0.205), (0.125, 0.145, 0.055), 0.03), box(p, (0, 1.07, 0.262), (0.095, 0.06, 0.022), 0.015), cone(p, (-0.135, 1.315, 0.20), (0.135, 1.315, 0.20), 0.036, 0.036))
    def pk(p, n):
        o = cloth(p, '#59624c', 0.85); o = over(o, p[:, 1] > 1.283, '#e8a02c'); o = over(o, (np.abs(np.abs(p[:, 0]) - 0.075) < 0.011) & (p[:, 2] > 0.19), '#2e3a40'); r = np.hypot(p[:, 0], p[:, 1] - 1.2); o = over(o, (p[:, 2] > 0.25) & (r < 0.026), '#f2e6cf'); return over(o, (p[:, 2] > 0.25) & (r < 0.016), '#ffcf5a', 0.4, 0, 1)
    a.add(pack, (-0.22, 0.94, 0.11), (0.22, 1.4, 0.33), 1000, pk, bone=CHEST_B)
    st = lambda p: np.maximum(np.maximum(vest(p) - 0.007, -vest(p) - 0.004), np.maximum(np.abs(np.abs(p[:, 0]) - 0.098 + 0.10 * (p[:, 1] - 1.2)) - 0.017, 1.0 - p[:, 1])) - 0.001; a.add(st, *TORSO, 1500, lambda p, n: over(cloth(p, '#2e3a40', 0.75), np.abs(p[:, 1] - 1.16) < 0.013, '#c8ccd0', 0.35, 0.9), bone=None)
    belt = ring(pants, lambda p: p[:, 1] - 0.93, 0.014, 0.022); bags = lambda p: np.minimum(np.minimum(belt(p), box(mirror(p), (0.135, 0.895, -0.075), (0.034, 0.05, 0.028), 0.012, rot('y', -0.7))), box(mirror(p), (0.172, 0.89, 0.03), (0.026, 0.048, 0.04), 0.012)); a.add(bags, (-0.26, 0.8, -0.22), (0.26, 0.98, 0.2), 1100, lambda p, n: over(over(cloth(p, '#6b4a2e', 0.6), (p[:, 1] > 0.912) & (np.abs(p[:, 0]) > 0.08), '#543820'), (np.abs(p[:, 0]) < 0.026) & (p[:, 2] < 0), '#c8ccd0', 0.35, 0.9), bone=PELVIS_B)
    pads = lambda p: np.minimum(np.maximum(box(mirror(p), (0.092, 0.455, -0.082), (0.052, 0.07, 0.02), 0.018, rot('x', 0.05)), 0 * p[:, 0] - 9), ring(pants, lambda p: np.minimum(np.abs(p[:, 1] - 0.485), np.abs(p[:, 1] - 0.42)), 0.004, 0.008)(p)); a.add(pads, *LEGS, 900, lambda p, n: over(over(cloth(p, '#2e3a40', 0.55), (p[:, 2] < -0.085), '#e8a02c', 0.5), np.abs(p[:, 1] - 0.455) < 0.006, '#2e3a40'))
    shoes(a, '#6b4a2e', '#2a221c', '#e8a02c')
    # Short locs on top, faded sides.
    P, N = a.scalp(95, 4, low=1.53); S = []
    for i, (p, n) in enumerate(zip(P, N)):
        g = np.random.default_rng(i); w = A(*g.normal(0, 0.25, 3)); flow = lambda q, n, t, p=p, w=w: A(p[0] * 9, 0.95 - 1.9 * t, (p[2] + 0.01) * 6 - 0.15) + w
        S.append(a.grow(p, n, flow, 0.052 + 0.02 * g.random(), 0.0072, n=6, seed=i, lift=0.006, taper=([0, 0.2, 0.9, 1], [0.8, 1, 0.95, 0.6])))
    a.hair(S, 2200, '#1a120f', '#4a2c18', sheen=0.65, cap=None)
    beard = lambda p: np.maximum(b.d(p) - 0.0045 - 0.0015 * noise(p, 160), np.maximum(np.maximum(p[:, 1] - b.eye[1] + 0.050 + 0.42 * np.minimum(p[:, 2] + 0.09, 0) - 0.55 * np.maximum(p[:, 2] + 0.09, 0), 1.386 - p[:, 1]), np.maximum(p[:, 2] + 0.02, -(np.hypot(p[:, 0] / 0.030, (p[:, 1] - b.eye[1] + 0.062) / 0.0135) - 1) * 0.02))); a.add(beard, (-0.09, 1.37, -0.14), (0.09, 1.47, 0.0), 700, lambda p, n: dict(rgb=rgb('#1a120f') * (1 + 0.4 * noise(p, 600))[:, None], rough=0.8), bone=HEAD_B, grid=0.0035)
    can = lambda p: join(0.004, cone(mirror(p), (0.076, b.eye[1] - 0.012, 0.004), (0.094, b.eye[1] - 0.012, 0.004), 0.028, 0.025), np.maximum(np.abs(np.hypot(p[:, 0], p[:, 1] - b.eye[1] + 0.012) - 0.112) - 0.004, np.maximum(np.abs(p[:, 2] - 0.012) - 0.011, b.eye[1] + 0.0 - p[:, 1]))); a.add(can, (-0.14, 1.44, -0.04), (0.14, 1.63, 0.05), 800, lambda p, n: over(over(cloth(p, '#2e3a40', 0.5), np.abs(p[:, 0]) > 0.095, '#e8a02c', 0.45), (np.abs(p[:, 0]) > 0.095) & (np.hypot(p[:, 1] - b.eye[1] + 0.012, p[:, 2] - 0.004) < 0.010), '#ffcf5a', 0.4, 0, 1), bone=HEAD_B, grid=0.0042)
    a.skin(hands(a, scalp_paint(b, face, '#1a120f', 0.75), '#6b4a2e', False, 0.445, '#e8a02c')); return a


# --- Lance, initiator: scout with a long tail of hair, one armoured shoulder and a half cape -----------
def lance(base, k):
    a = Agent(base, dict(sex='female', race={'asian': 0.8, 'caucasian': 0.2}, muscle=0.6, weight=0.4, extra={'head/head-invertedtriangular': 0.4, 'chin/chin-width-decr': 0.3, 'eyes/l-eye-corner2-up': 0.45, 'eyes/l-eye-scale-incr': 0.3, 'nose/nose-scale-horiz-decr': 0.3, 'nose/nose-hump-incr': 0.2, 'cheek/l-cheek-bones-incr': 0.4})); b = a.b; a.iris = rgb('#3a7a8a')
    face = lambda p, n: over(dict(a.face(p, n, '#d2a384', '#b2564f', '#17131a', blush=0.35, liner=1.2, shadow='#4a8f98'), metal=np.zeros(len(p)), glow=np.zeros(len(p))), (np.abs(p[:, 1] - b.eye[1] + 0.024) < 0.0032) & (p[:, 0] > 0.022) & (p[:, 0] < 0.056) & (p[:, 2] < -0.03), '#35c6c4')
    pants = trousers(b, 0.009, fold=0.9)
    def pa(p, n): o = cloth(p, '#e4ddd0', 0.82); y = p[:, 1]; in_ = n[:, 0] * np.sign(p[:, 0]) < -0.4; o = over(o, in_, '#b9b2a6'); o = over(o, y < 0.36 + 0.25 * p[:, 2], '#1d3a44'); seam(o, y - 0.36 - 0.25 * p[:, 2]); seam(o, y - 0.6 - 0.3 * p[:, 2]); return o
    a.add(pants, *LOWERS, 1400, pa, hides=True)
    suit = top(b, 0.007, 0.925, 0.42, neck=1.375, fold=0.9, puff=lambda p: 0.009 * step(1.03, 0.98, p[:, 1]) * (np.abs(p[:, 0]) < 0.24))
    def su(p, n):
        x, y, u = np.abs(p[:, 0]), p[:, 1], arm_u(p); sl = (x > 0.19) & (u > 0.03); o = cloth(p, '#1d3a44', 0.72); o = over(o, sl & (p[:, 0] < 0), '#e4ddd0'); o = over(o, sl & (np.abs(u - 0.3) < 0.012), '#35c6c4'); o = over(o, ~sl & (np.abs(x - 0.06 - 0.25 * np.abs(y - 1.12)) < 0.004), '#35c6c4'); return o
    a.add(suit, *UPPERS, 1700, su, hides=True)
    plate = lambda p: join(0.006, np.maximum(b.soft(p) - 0.021, np.maximum(np.abs(p[:, 1] - 1.185 + 0.5 * np.maximum(np.abs(p[:, 0]) - 0.07, 0)) - 0.10 + 0.35 * np.maximum(np.abs(p[:, 0]) - 0.05, 0), np.maximum(np.abs(p[:, 0]) - 0.125, np.abs(b.at(b.arm, p)) * 0.1 - 0.05))))
    a.add(plate, *TORSO, 1000, lambda p, n: over(over(seam(cloth(p, '#e4ddd0', 0.5), p[:, 0], 0.6), (np.abs(p[:, 1] - 1.12 - 0.3 * np.abs(p[:, 0])) < 0.010), '#1d3a44'), (p[:, 2] < 0) & (np.hypot(p[:, 0], p[:, 1] - 1.2) < 0.012), '#5ff0ea', 0.4, 0, 1))
    S0 = SHOULDER
    def guard(p):
        q = p - S0; u = q @ ARM; d = 9.0
        for i in range(3): c = S0 + ARM * (-0.012 + i * 0.048); r = 0.083 - i * 0.008; e = ball(p, c, (r, r, r)); e = np.maximum(np.maximum(e, -(e + 0.008)), np.maximum((u - (-0.012 + i * 0.048)) - 0.030, -(q @ A(0.8660254, 0.5, 0)) - 0.02)); d = np.minimum(d, e)
        return d - 0.0015
    a.add(guard, (0.08, 1.08, -0.11), (0.33, 1.4, 0.13), 1000, lambda p, n: over(over(cloth(p, '#e4ddd0', 0.42), np.abs(((p - S0) @ ARM + 0.012) % 0.048 - 0.026) < 0.004, '#35c6c4', 0.4), p[:, 1] > 1.36, '#1d3a44'), bone=lambda p: np.eye(14)[UPPER_B + 1] * 0.75 + np.eye(14)[CHEST_B] * 0.25 + np.zeros((len(p), 14)), grid=0.0045)
    # A short cape over the left shoulder, held by a cord.
    def cape(p):
        y = p[:, 1]; s = np.clip((1.36 - y) / 0.34, 0, 1); c = A(-0.10, 0, 0.015); r = np.hypot((p[:, 0] - c[0]) / (0.095 + 0.13 * s ** 0.7), (p[:, 2] - c[2]) / (0.085 + 0.075 * s ** 0.7)); th = np.arctan2(p[:, 0] - c[0], p[:, 2] - c[2]); w = 0.013 * s * np.sin(th * 8)
        so = b.soft(p); d = join(0.02, np.abs((r - 1) * (0.085 + 0.08 * s) - w) - 0.0065, np.maximum(np.maximum(so - 0.026, 0.004 - so), 1.255 - y)); return np.maximum(d, np.maximum(y - 1.352, np.maximum(1.03 + 0.05 * np.sin(th * 2.0) - y, (p[:, 0] - 0.0) * 0.9 - 0.02 - 0.1 * (p[:, 2] > 0))))
    a.add(cape, (-0.38, 0.94, -0.19), (0.16, 1.38, 0.23), 2200, lambda p, n: over(over(cloth(p, '#35a9ab', 0.85), n[:, 0] * (p[:, 0] + 0.1) + n[:, 2] * (p[:, 2] - 0.015) < 0, '#1d3a44'), np.abs(p[:, 1] - 1.095 - 0.05 * np.sin(np.arctan2(p[:, 0] + 0.1, p[:, 2] - 0.015) * 2)) < 0.006, '#e4ddd0'), bone=lambda p: np.eye(14)[CHEST_B] * (1 - 0.55 * np.clip((1.3 - p[:, 1]) / 0.2, 0, 1) * (p[:, 0] < -0.12))[:, None] + np.eye(14)[UPPER_B] * (0.55 * np.clip((1.3 - p[:, 1]) / 0.2, 0, 1) * (p[:, 0] < -0.12))[:, None], grid=0.005)
    a.add(collar(b, 1.32, 1.40, 0.076, 0.082, 0.007, 0.0), (-0.12, 1.26, -0.12), (0.12, 1.46, 0.14), 450, lambda p, n: over(cloth(p, '#1d3a44', 0.75), np.abs(p[:, 1] - 0.21 * (p[:, 2] - 0.02) - 1.36) < 0.004, '#35c6c4'), bone=CHEST_B)
    belt = ring(pants, lambda p: p[:, 1] - 0.95 - 0.12 * p[:, 0], 0.012, 0.016); bags = lambda p: np.minimum(np.minimum(belt(p), box(p, (0.165, 0.92, 0.01), (0.024, 0.045, 0.04), 0.01)), np.minimum(cone(p, (0.10, 0.955, -0.112), (0.10, 0.90, -0.115), 0.013, 0.013), cone(p, (0.065, 0.95, -0.12), (0.065, 0.895, -0.122), 0.013, 0.013))); a.add(bags, (-0.24, 0.82, -0.2), (0.24, 1.03, 0.2), 900, lambda p, n: over(over(cloth(p, '#7a5a40', 0.6), (np.abs(p[:, 0] - 0.082) < 0.032) & (p[:, 1] < 0.925) & (p[:, 2] < -0.1), '#5ff0ea', 0.4, 0, 1), (np.abs(p[:, 0]) < 0.02) & (p[:, 2] < 0), '#c8ccd0', 0.35, 0.9), bone=PELVIS_B)
    shoes(a, '#1d3a44', '#e4ddd0', '#35c6c4')
    knot = A(0, b.eye[1] + 0.072, 0.082); P, N = a.scalp(130, 6); S = []
    for i, (p, n) in enumerate(zip(P, N)):
        fr = p[2] < -0.066 and abs(p[0]) < 0.05
        if fr and i % 2: flow = lambda q, n, t, p=p: A((1 if p[0] > 0 else -1) * (0.3 + 0.55 * t), 0.35 - 1.7 * t, -0.35 + 0.5 * t); S.append(a.grow(p, n, flow, 0.088, 0.0075, seed=i, lift=0.006)); continue
        L = np.linalg.norm(knot - p) * 1.12; S.append(a.grow(p, n, lambda q, n, t: knot - q, L, 0.0085, n=8, seed=i, lift=0.004, taper=([0, 0.2, 1], [0.7, 1, 0.8])))
    for s in (-1, 1): S.append(([A(s * 0.062, b.eye[1] + 0.045, -0.062), A(s * 0.075, b.eye[1] + 0.01, -0.075), A(s * 0.073, b.eye[1] - 0.04, -0.074), A(s * 0.066, b.eye[1] - 0.085, -0.066)], [0.005, 0.0075, 0.006, 0.001]))
    a.hair(S, 1700, '#17131a', '#2c2230', cap=cap(b, 0.006))
    g = np.random.default_rng(8); T = []
    for i in range(26): o = A(*g.normal(0, 1, 3)); o /= np.linalg.norm(o); e = knot + A(o[0] * 0.05, -0.36 - 0.10 * g.random(), 0.105 + o[2] * 0.035); T.append(([knot + o * 0.008, knot + A(o[0] * 0.022, 0.02 + o[1] * 0.02, 0.05 + o[2] * 0.02), knot + A(o[0] * 0.045, -0.10 + o[1] * 0.02, 0.10 + o[2] * 0.03), knot + A(o[0] * 0.042, -0.24, 0.092 + o[2] * 0.03), e], [0.008, 0.013, 0.014, 0.012, 0.001]))
    a.hair(T, 1500, '#17131a', '#35c6c4', bone=lambda p: np.where((p - knot)[:, 2] < 0.022, HEAD_B, TAIL_B))
    a.add(lambda p: np.abs(np.hypot(np.linalg.norm((p - knot)[:, :2] * [1, 0.95], axis=1) - 0.020, (p - knot)[:, 2] - 0.012)) - 0.0065, (-0.04, knot[1] - 0.04, 0.06), (0.04, knot[1] + 0.04, 0.12), 250, lambda p, n: over(cloth(p, '#35c6c4', 0.4), np.zeros(len(p)), '#ffffff'), bone=HEAD_B, grid=0.003)
    a.skin(hands(a, scalp_paint(b, face, '#17131a'), '#1d3a44', True, 0.43, '#35c6c4')); return a


AGENTS = [comet, umbra, beacon, lance]
