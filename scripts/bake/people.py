"""The four agents: real human bodies in clothes that are cut from their own shape.

Usage: python3 scripts/bake/people.py <mpfb2 folder> [agent] [preview folder]
Needs `pip install bpy numpy scipy scikit-image pillow`. For the mpfb2 folder see human.py.
A garment is the space within some distance of the body, trimmed, folded and painted by functions of position.
Every agent becomes one mesh with one set of pictures: colour, normals in the rest pose, and rough / metal / glow.
Writes src/client/gen/people.bin, people.json and agent-*.webp.
"""
import json
import pickle
import subprocess
import sys
import tempfile
from pathlib import Path

import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree
from PIL import Image
from scipy.ndimage import gaussian_filter, map_coordinates
from scipy.spatial import cKDTree

from human import ARM, FORE, FORE_B, HEAD_B, KNUCKLES, SHOULDER, UPPER, UPPER_B, Base, bend, rest
from models import surface, thin, join

A = lambda *v: np.array(v, float)
GEN = Path(__file__).parents[2] / 'src/client/gen'
FINE = '--fine' in sys.argv  # paint at twice the size and shrink: smooth edges, four times the work
SIZE = 2048 if FINE else 1024
if FINE: sys.argv.remove('--fine')
rgb = lambda h: (np.array([int(h[i:i + 2], 16) for i in (1, 3, 5)]) / 255) ** 2.2  # colours are painted in linear light
mix = lambda a, b, k: a + (b - a) * (k[:, None] if np.ndim(k) else k)
step = lambda a, b, x: (lambda t: t * t * (3 - 2 * t))(np.clip((x - a) / (b - a), 0, 1))
mirror = lambda p: np.column_stack([np.abs(p[:, 0]), p[:, 1], p[:, 2]])

_rng = np.random.default_rng(5); _lattice = _rng.random((48, 48, 48))


def noise(p, f): return map_coordinates(_lattice, (p * f).T % 48, order=1, mode='grid-wrap') * 2 - 1


def fbm(p, f, n=3): return sum(noise(p + i * 3.7, f * 2 ** i) * 0.5 ** i for i in range(n)) / 1.75


class Body:
    """Distance to a shaped human, and which part of it is nearest, on a grid."""

    def __init__(self, base, shape, head_scale=1.0):
        self.base = base; v = base.shape(**shape); self.P, self.W, _, self.Wf, self.joints = rest(base, v, head_scale=head_scale)
        G = base.G.astype(str); self.skin = G == 'body'; F, FT = base.F[self.skin], base.FT[self.skin]
        k = [(a, b) for a in (0.1, 0.5, 0.9) for b in (0.1, 0.5, 0.9)]
        corner = np.array([[(1 - a) * (1 - b), a * (1 - b), a * b, (1 - a) * b] for a, b in k])
        Q = self.P[F]; S = np.einsum('kc,fcx->fkx', corner, Q).reshape(-1, 3); n = np.cross(Q[:, 2] - Q[:, 0], Q[:, 3] - Q[:, 1]); n /= np.linalg.norm(n, axis=1, keepdims=True) + 1e-12
        self.uv = np.einsum('kc,fcx->fkx', corner, base.T[FT]).reshape(-1, 2); self.N = np.repeat(n, 9, 0); self.S = S
        self.w = np.einsum('kc,fcx->fkx', corner, self.W[F]).reshape(-1, 14); self.wf = np.einsum('kc,fcx->fkx', corner, self.Wf[F]).reshape(-1, self.Wf.shape[1])
        if (np.einsum('ij,ij->i', self.N, S - A(0, 1.0, 0)) > 0).mean() < 0.4: self.N *= -1
        self.tree = cKDTree(S); self.lo, self.h = A(-0.52, -0.06, -0.24), 0.0055; self.n = (np.array([1.04, 1.74, 0.46]) / self.h).astype(int)
        g = np.stack(np.meshgrid(*[np.arange(m) for m in self.n], indexing='ij'), -1).reshape(-1, 3) * self.h + self.lo
        d, i = self.tree.query(g, workers=-1); s = np.einsum('ij,ij->i', g - S[i], self.N[i]); D = np.where(np.abs(s) > d * 0.25, np.sign(s) * d, s).reshape(self.n)
        self.D = gaussian_filter(D, 0.6); self.Dsoft = gaussian_filter(D, 2.2)
        w = self.w[i]; self.arm = gaussian_filter(w[:, 4:8].sum(1).reshape(self.n), 1.5); self.leg = gaussian_filter(w[:, 8:14].sum(1).reshape(self.n), 1.5)
        J = lambda n: self.base.joint(self.P, n)
        self.eye = 0.5 * (mirror(J('l-eye')[None]) + mirror(J('r-eye')[None]))[0]; self.crown = self.P[:13380, 1].max()
        lash = np.concatenate([np.arange(a, b + 1) for s in 'lr' for i in (1, 2) for a, b in base.groups[f'helper-{s}-eyelashes-{i}']])
        self.lash = cKDTree(self.P[lash]); self.lash_up = {}

    def at(self, grid, p): return map_coordinates(grid, ((p - self.lo) / self.h).T, order=1, mode='nearest')

    def d(self, p): return self.at(self.D, p)

    def soft(self, p): return self.at(self.Dsoft, p)

    def bones(self, p):
        d, i = self.tree.query(p, 6, workers=-1); k = 1 / (d + 0.004); return np.einsum('nk,nkb->nb', k / k.sum(1, keepdims=True), self.w[i])

    def knuckles(self, p):
        """Finger weights near a point: nearest skin only, so a glove follows the finger it is on and not the next one."""
        d, i = self.tree.query(p, 3, workers=-1); k = 1 / (d + 0.0015) ** 2; return np.einsum('nk,nkb->nb', k / k.sum(1, keepdims=True), self.wf[i])


class Agent:
    def __init__(self, base, shape, **o): self.b = Body(base, shape, **o); self.parts = []; self.cover = []

    def add(self, f, lo, hi, tris, paint, bone=None, grid=0.006, bump=None, hides=False):
        """bone: None follows the body underneath; a number, or a function of position, is one stiff bone."""
        P, F, _ = surface(f, lo, hi, grid); P, F, N = thin(P, F, int(tris * 0.8), f)
        self.parts.append(dict(P=P, F=F, f=f, paint=paint, bone=bone, bump=bump, big=1.0))
        if hides: self.cover.append(f)

    def sheet(self, P, F, paint, bone, big=1.0): self.parts.append(dict(P=P, F=F, f=None, paint=paint, bone=bone, bump=None, big=big))

    def skin(self, paint, head=2800, hands=3000, rest_of=700):
        """What still shows of the body itself, after the clothes."""
        b, G = self.b, self.b.base.G.astype(str); F = b.base.F[self.b.skin]; tri = np.concatenate([F[:, [0, 1, 2]], F[:, [0, 2, 3]]]); hidden = np.zeros(len(b.P), bool)
        for f in self.cover: hidden |= f(b.P) < 0.0005
        hidden |= b.P[:, 1] < 0.19; tri = tri[~hidden[tri].all(1)]; where = b.W[tri].mean(1); part = np.where(where[:, HEAD_B] > 0.3, 0, np.where(where[:, 6:8].sum(1) > 0.5, 1, 2))
        for k, n in enumerate((head, hands, rest_of)):
            T = tri[part == k]
            if not len(T): continue
            used, T = np.unique(T, return_inverse=True); T = T.reshape(-1, 3); P, Fk, _ = thin(b.P[used], T, min(n, len(T)))
            self.parts.append(dict(P=P, F=Fk, f=None, paint=paint, bone=None, bump=None, big=2.3 if k == 0 else 1.0, skin=True))
        E = b.base.F[np.isin(G, ['helper-l-eye', 'helper-r-eye'])]; used, T = np.unique(E, return_inverse=True); T = T.reshape(-1, 4)
        self.parts.append(dict(P=b.P[used], F=np.concatenate([T[:, [0, 1, 2]], T[:, [0, 2, 3]]]), f=None, paint=self.eyes, bone=HEAD_B, bump=None, big=3.0, skin=True))

    iris = rgb('#6b4a2a')

    def eyes(self, p, n):
        q = mirror(p) - self.b.eye; r = np.hypot(q[:, 0] - 0.0004, q[:, 1] - 0.0004); side = np.sign(p[:, 0])
        c = mix(rgb('#e9e4df'), rgb('#b8a49c'), step(0.006, 0.013, r)); c = mix(c, self.iris * 0.35, step(0.0067, 0.0060, r)); c = mix(c, self.iris * (1.2 + 0.9 * step(0.003, -0.006, q[:, 1]))[:, None], step(0.0058, 0.0052, r)); c = mix(c, rgb('#0c0a0a'), step(0.0029, 0.0025, r))
        c = c * (1 - 0.62 * step(0.0015, 0.0068, q[:, 1]))[:, None]; glint = np.hypot(p[:, 0] - side * self.b.eye[0] + 0.0022, q[:, 1] - 0.0024); c = mix(c, A(1, 1, 1), step(0.0014, 0.0009, glint))
        return dict(rgb=c, rough=0.18)

    def face(self, p, n, tone, lip, brow, blush=0.35, brow_up=0.0195, brow_w=0.0042, liner=0.8, shadow=None):
        """Skin with the painted parts of a face."""
        b = self.b; d, i = b.tree.query(p, workers=-1); uv = b.uv[i]; q = mirror(p); e = q - b.eye; z = p[:, 2]; front = step(-0.02, -0.06, z) * step(1.33, 1.38, p[:, 1])
        M = lambda name: sample(b.base.root / f'textures/mpfb_{name}.jpg', uv)
        c = np.tile(rgb(tone), (len(p), 1)); red = rgb(tone) * A(1.25, 0.72, 0.68)
        c = c * (1 + 0.07 * fbm(p, 60))[:, None]
        cheek = np.exp(-((e[:, 0] - 0.012) / 0.017) ** 2 - ((e[:, 1] + 0.031) / 0.013) ** 2); nose = np.exp(-(q[:, 0] / 0.012) ** 2 - ((e[:, 1] + 0.034) / 0.012) ** 2)
        c = mix(c, red, np.clip((cheek * blush + nose * 0.3) * front, 0, 1)); c = mix(c, red * 0.85, 0.45 * M('ears'))
        c = c * (1 - 0.32 * np.exp(-((e[:, 0] - 0.030) / 0.012) ** 2 - ((e[:, 1] + 0.052) / 0.02) ** 2) * front)[:, None]  # under the cheekbone
        c = c * (1 + 0.16 * np.exp(-(q[:, 0] / 0.0045) ** 2) * step(-0.045, -0.02, e[:, 1]) * step(0.02, 0.0, e[:, 1]) * front)[:, None]  # bridge of the nose
        lid = M('eyelids') * front; c = mix(c, rgb(shadow) if shadow else rgb(tone) * A(0.62, 0.46, 0.44), 0.55 * lid)
        socket = np.exp(-(e[:, 0] / 0.019) ** 2 - ((e[:, 1] - 0.009) / 0.008) ** 2) * front; c = c * (1 - 0.26 * socket)[:, None]
        L = M('lips') * front; seam = step(0.004, 0.0, np.abs(e[:, 1] - np.median(e[L > 0.6, 1]) if (L > 0.6).any() else e[:, 1] + 1)); c = mix(c, rgb(lip) * (0.92 + 0.1 * noise(p, 500))[:, None], 0.86 * L); c = c * (1 - 0.25 * seam * L)[:, None]
        # Brows: an arch of short strokes. Lashes and liner: near the roots of the real lashes.
        x = (e[:, 0] + 0.017) / 0.041; mid = brow_up + 0.0055 * np.sin(np.clip(x, 0, 1) * 2.2) - 0.0045 * np.clip(x - 0.62, 0, 1) * 2; w = brow_w * np.clip(np.minimum(x * 6, 1), 0, 1) * np.clip((1.04 - x) * 1.7, 0, 1)
        stroke = 0.75 + 0.35 * noise(np.column_stack([p[:, 0] * 1.0 + p[:, 1] * 0.6, p[:, 1] * 0.25, z * 0]), 900); c = mix(c, rgb(brow), np.clip(1.15 * step(1.2, 0.5, np.abs(e[:, 1] - mid) / np.maximum(w, 1e-5)) * stroke, 0, 0.95) * front * ((x > -0.02) & (x < 1.04)))
        dl, _ = b.lash.query(p); up = step(-0.004, 0.002, e[:, 1]); c = mix(c, rgb('#140d0d'), np.clip(step(0.0030, 0.0009, dl) * (0.35 + liner * up), 0, 1) * front)
        rough = 0.52 - 0.12 * nose - 0.18 * L
        nail = M('fingernails'); c = mix(c, rgb(tone) * 1.25, 0.5 * nail)
        return dict(rgb=c, rough=rough)

    # --- hair ---
    def hair(self, strands, tris, colour, tip, grid=0.0042, sheen=0.42, bone=HEAD_B, lo=None, hi=None, cap=None):
        """strands: (points, radius at each point). Clumps are merged into one sculpted mass with grooves along them."""
        C, R, T, K, D = [], [], [], [], []
        for k, (pts, r) in enumerate(strands):
            pts = np.asarray(pts, float); n = len(pts); m = max(4, int(np.linalg.norm(np.diff(pts, axis=0), axis=1).sum() / 0.0022)); t = np.linspace(0, n - 1, m); i = np.minimum(t.astype(int), n - 2); u = (t - i)[:, None]
            p0, p1, p2, p3 = pts[np.maximum(i - 1, 0)], pts[i], pts[i + 1], pts[np.minimum(i + 2, n - 1)]
            c = 0.5 * (2 * p1 + (p2 - p0) * u + (2 * p0 - 5 * p1 + 4 * p2 - p3) * u ** 2 + (3 * p1 - p0 - 3 * p2 + p3) * u ** 3)
            C.append(c); R.append(np.interp(t, range(n), r)); T.append(t / (n - 1)); K.append(np.full(m, k)); D.append(np.gradient(c, axis=0))
        C, R, T, K, D = map(np.concatenate, (C, R, T, K, D)); D /= np.linalg.norm(D, axis=1, keepdims=True) + 1e-9; tree = cKDTree(C); luck = np.random.default_rng(1).random(len(strands))
        def near(p, k=10): d, i = tree.query(p, k, workers=-1); e = d - R[i]; return e, i
        def f(p):
            e, _ = near(p); m = e.min(1); s = -0.0018 * np.log(np.exp(-(e - m[:, None]) / 0.0018).mean(1) * 4 + 1e-9) + m
            return s if cap is None else join(0.004, s, cap(p))
        def pick(p): e, i = near(p); j = i[np.arange(len(p)), e.argmin(1)]; return j
        def groove(p):
            j = pick(p); q = p - C[j]; d = D[j]; a = np.cross(d, A(0.31, 0.9, 0.3)); a /= np.linalg.norm(a, axis=1, keepdims=True) + 1e-9; b = np.cross(d, a)
            ang = np.arctan2(np.einsum('ij,ij->i', q, a), np.einsum('ij,ij->i', q, b)); return ang, j
        def bump(p): ang, j = groove(p); return 0.0009 * np.sin(ang * 7 + luck[K[j]] * 40) + 0.0005 * np.sin(ang * 17 + luck[K[j]] * 9)
        def paint(p, n):
            ang, j = groove(p); t = T[j]; c = mix(rgb(colour), rgb(tip), step(0.35, 1.0, t)); c = c * (0.72 + 0.5 * luck[K[j]] + 0.2 * np.sin(ang * 9 + luck[K[j]] * 40))[:, None]
            band = np.exp(-((n[:, 1] - 0.45) / 0.22) ** 2); return dict(rgb=c * (1 + 0.75 * band)[:, None], rough=sheen)
        lo = C.min(0) - 0.03 if lo is None else lo; hi = C.max(0) + 0.03 if hi is None else hi
        self.add(f, tuple(lo), tuple(hi), tris, paint, bone, grid, bump)

    def scalp(self, n, seed=0, low=1.505, line=0.0):
        """Even points over the part of the head where hair grows, with normals. line moves the hairline up."""
        b = self.b; m = (b.S[:, 1] > low) & (b.w[:, HEAD_B] > 0.8); P, N = b.S[m], b.N[m]; q = P - A(0, b.eye[1], 0)
        grows = q[:, 1] > np.interp(P[:, 2], [-0.12, -0.075, -0.045, -0.01, 0.02, 0.06], [0.062 + line, 0.054 + line, 0.034, 0.012, -0.012, -0.03])
        P, N = P[grows], N[grows]; r = np.random.default_rng(seed); i = [r.integers(len(P))]; d = np.linalg.norm(P - P[i[0]], axis=1)
        for _ in range(n - 1): j = int(d.argmax()); i.append(j); d = np.minimum(d, np.linalg.norm(P - P[j], axis=1))
        return P[i], N[i]

    def grow(self, root, normal, flow, length, r, n=7, lift=0.006, seed=0, curl=0.0, freq=0.0, keep_out=0.004, taper=None):
        """Follow a flow field away from a root, staying outside the head and neck."""
        g = np.random.default_rng(seed); p = root + normal * lift; pts = [root - normal * 0.004, p]; h = length / n; ph = g.random() * 6.28
        for i in range(n):
            v = flow(p, normal, (i + 1) / n); v = v / (np.linalg.norm(v) + 1e-9); s = np.cross(v, A(0.2, 0.3, 1.0)); s /= np.linalg.norm(s) + 1e-9; u = np.cross(v, s)
            p = p + v * h; d = self.b.soft(p[None])[0]
            if d < keep_out + r * 0.7: e = 0.003; gr = np.array([self.b.soft((p + e * x)[None])[0] - self.b.soft((p - e * x)[None])[0] for x in np.eye(3)]); p = p + gr / (np.linalg.norm(gr) + 1e-9) * (keep_out + r * 0.7 - d)
            pts.append(p + curl * (s * np.cos(ph + freq * i) + u * np.sin(ph + freq * i)))
        m = len(pts); k = np.linspace(0, 1, m); return pts, r * (np.interp(k, [0, 0.12, 0.55, 1], [0.7, 1, 0.92, 0.12]) if taper is None else np.interp(k, *taper))


_pics = {}
def sample(path, uv):
    if path not in _pics: _pics[path] = np.asarray(Image.open(path).convert('L').resize((1024, 1024)), float) / 255
    a = _pics[path]; m = map_coordinates(a, [((1 - uv[:, 1]) * 1023), uv[:, 0] * 1023], order=1, mode='nearest'); return m if np.median(a) < 0.5 else 1 - m


# --- finishing -----------------------------------------------------------------------------------------


def atlas(parts, scale):
    """Unwrap everything into one square. Faces get more room than boots."""
    P, F, off = [], [], 0
    for q in parts: P.append(q['P'] * q['big'] + A(off * 3.0, 0, 0)); F.append(q['F'] + sum(len(x) for x in P[:-1])); off += 1
    me = bpy.data.meshes.new('u'); me.from_pydata(np.concatenate(P).tolist(), [], np.concatenate(F).tolist()); ob = bpy.data.objects.new('u', me); bpy.context.scene.collection.objects.link(ob); bpy.context.view_layer.objects.active = ob; ob.select_set(True)
    bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT'); bpy.ops.uv.smart_project(angle_limit=1.25, island_margin=0.0018, area_weight=0.3, scale_to_bounds=False)
    bpy.ops.uv.select_all(action='SELECT'); bpy.ops.uv.average_islands_scale(); bpy.ops.uv.pack_islands(rotate=True, margin=0.0022); bpy.ops.object.mode_set(mode='OBJECT')
    uv = np.empty(len(me.loops) * 2); me.uv_layers.active.data.foreach_get('uv', uv); bpy.data.objects.remove(ob); return uv.reshape(-1, 3, 2)


def raster(uv, size):
    """For every pixel: which triangle covers it, and where in it. A border of two pixels is filled too."""
    tri = np.full((size, size), -1, np.int32); bary = np.zeros((size, size, 3), np.float32); best = np.full((size, size), -9.0)
    U = uv * size - 0.5
    for t, (a, b, c) in enumerate(U):
        x0, y0 = np.maximum(np.floor(np.minimum(np.minimum(a, b), c)).astype(int) - 2, 0); x1, y1 = np.minimum(np.ceil(np.maximum(np.maximum(a, b), c)).astype(int) + 3, size)
        det = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])
        if abs(det) < 1e-9 or x1 <= x0 or y1 <= y0: continue
        X, Y = np.meshgrid(np.arange(x0, x1), np.arange(y0, y1)); v = ((X - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (Y - a[1])) / det; w = ((b[0] - a[0]) * (Y - a[1]) - (X - a[0]) * (b[1] - a[1])) / det; u = 1 - v - w
        e = np.minimum(np.minimum(u, v), w); long = max(np.hypot(*(b - a)), np.hypot(*(c - a)), np.hypot(*(c - b))); s = np.minimum(e * abs(det) / long, 0.01); m = (s > -2.2) & (s > best[y0:y1, x0:x1])
        best[y0:y1, x0:x1][m] = s[m]; tri[y0:y1, x0:x1][m] = t; bary[y0:y1, x0:x1][m] = np.stack([u, v, w], -1)[m]
    return tri, bary


def smooth_normals(P, F):
    n = np.cross(P[F[:, 1]] - P[F[:, 0]], P[F[:, 2]] - P[F[:, 0]]); N = np.zeros_like(P); key = np.unique(P.round(5), axis=0, return_inverse=True)[1].ravel(); acc = np.zeros((key.max() + 1, 3))
    for k in range(3): np.add.at(acc, key[F[:, k]], n)
    N = acc[key]; return N / (np.linalg.norm(N, axis=1, keepdims=True) + 1e-12)


_i = np.arange(20); _r = np.sqrt((_i + 0.5) / 20); _a = _i * 2.39996
RAYS = np.column_stack([_r * np.cos(_a), _r * np.sin(_a), np.sqrt(1 - _r * _r)])


def finish(agent, body, pictures=True):
    parts = agent.parts; uv = atlas(parts, 1); vo = np.cumsum([0] + [len(q['P']) for q in parts]); fo = np.cumsum([0] + [len(q['F']) for q in parts])
    P = np.concatenate([q['P'] for q in parts]); F = np.concatenate([q['F'] + o for q, o in zip(parts, vo)]); N = np.concatenate([smooth_normals(q['P'], q['F']) for q in parts])
    for q, a, b in zip(parts, vo, vo[1:]):
        if q.get('skin'): # the mesh faces outwards already; make sure
            d, i = body.tree.query(P[a:b]); N[a:b] *= np.where(np.einsum('ij,ij->i', N[a:b], body.N[i]) < 0, -1, 1)[:, None] if q['bone'] is None else 1
    W = np.zeros((len(P), 14))
    for q, a, b in zip(parts, vo, vo[1:]):
        w = q['bone']
        if w is None: W[a:b] = body.bones(P[a:b])
        elif callable(w):
            r = np.asarray(w(P[a:b]))
            if r.ndim == 2: W[a:b] = r
            else: W[np.arange(a, b), r.astype(int)] = 1
        else: W[a:b, w] = 1
    # Fingers: hair and the like never bend with them; everything else follows the nearest skin.
    Wf = np.zeros((len(P), len(KNUCKLES) + 1)); Wf[:, -1] = 1
    for q, a, b in zip(parts, vo, vo[1:]):
        if q['bone'] is None: Wf[a:b] = body.knuckles(P[a:b])
    out = dict(P=P, F=F, N=N, uv=uv, W=W, Wf=Wf)
    if not pictures: return out
    tri, bary = raster(uv, SIZE); ok = tri >= 0; t, bc = tri[ok], bary[ok]; p = np.einsum('nk,nkx->nx', bc, P[F[t]]); n = np.einsum('nk,nkx->nx', bc, N[F[t]]); n /= np.linalg.norm(n, axis=1, keepdims=True) + 1e-9; flat = n.copy()
    m = len(p); col, mat = np.zeros((m, 3)), np.zeros((m, 3)); which = np.searchsorted(fo, t, 'right') - 1; edge = np.zeros(m)
    for k, q in enumerate(parts):
        s = np.where(which == k)[0]
        if not len(s): continue
        x = p[s]; f, bump = q['f'], q['bump']
        if f is not None:
            e = 0.0012; grad = lambda g, x, e: np.stack([g(x + d) - g(x - d) for d in np.eye(3) * e], 1)
            for _ in range(2): g = grad(f, x, e); g /= np.linalg.norm(g, axis=1, keepdims=True) + 1e-9; x = x - g * np.clip(f(x), -0.004, 0.004)[:, None]
            full = f if bump is None else (lambda y, f=f, bump=bump: f(y) - bump(y)); g = grad(full, x, e); g /= np.linalg.norm(g, axis=1, keepdims=True) + 1e-9; good = np.einsum('ij,ij->i', g, flat[s]) > 0.15; n[s] = np.where(good[:, None], g, flat[s])
            r = 0.006; edge[s] = np.clip(sum(f(x + d) + f(x - d) for d in np.eye(3) * r) / r - 0.35, -1, 1.5); p[s] = x
        a = q['paint'](x, n[s]); col[s] = a['rgb']; mat[s, 0] = a.get('rough', 0.8); mat[s, 1] = a.get('metal', 0); mat[s, 2] = a.get('glow', 0)
        if 'normal' in a: n[s] = a['normal']
    # Open sky above each point, at a quarter of the pixels, spread back over all of them.
    low = np.zeros((SIZE, SIZE), bool); low[::3, ::3] = True; pickd = np.where(low[ok])[0]; bv = BVHTree.FromPolygons(P.tolist(), F.tolist()); ao = np.empty(len(pickd))
    for j, i in enumerate(pickd):
        y = flat[i] if flat[i] @ flat[i] > 0.5 else A(0, 1, 0); a = np.cross(y, A(0, 1, 0) if abs(y[1]) < 0.9 else A(1, 0, 0)); a /= np.linalg.norm(a); b = np.cross(y, a); o = Vector(p[i] + y * 0.004); q = 0.0
        for r in (RAYS[:, :1] * a + RAYS[:, 1:2] * b + RAYS[:, 2:] * y).tolist():
            h = bv.ray_cast(o, r, 0.14)[3]; q += 1.0 if h is None else (h / 0.14) ** 0.6
        ao[j] = q / 20
    _, near = cKDTree(p[pickd]).query(p, 3); ao = np.clip(ao[near].mean(1) * 1.1, 0, 1)
    glow = mat[:, 2:3]; lit = (0.42 + 0.58 * ao[:, None]) ** np.array([0.85, 1.05, 1.0]); paintwork = 1 + 0.16 * np.clip(edge, -0.8, 1)[:, None] + 0.07 * n[:, 1:2]; col = col * np.where(glow > 0.5, 1, lit * paintwork)
    def picture(v, name, size, q, fill):
        size = min(size, 1024)
        im = np.tile(np.array(fill, float), (SIZE, SIZE, 1)); im[ok] = v; im = np.clip(im[::-1] * 255 + 0.5, 0, 255).astype('uint8'); i = Image.fromarray(im); i = i if size == SIZE else i.resize((size, size), Image.BOX); i.save(name, quality=q, method=6); return Path(name).stat().st_size
    out['pictures'] = lambda i: [picture(np.clip(col, 0, 1) ** (1 / 2.2), GEN / f'agent-{i}.webp', 1024, 84, (0.3, 0.3, 0.3)), picture(n * 0.5 + 0.5, GEN / f'agent-{i}n.webp', 1024, 78, (0.5, 0.5, 0.5)), picture(mat, GEN / f'agent-{i}m.webp', 256, 80, (0.8, 0, 0))]
    out['texel'] = (p, col, n); return out


V = np.dtype([('p', '<i2', 3), ('n', 'i1', 3), ('w', 'u1'), ('b', 'u1', 2), ('uv', '<u2', 2)])


def pack(g):
    F = g['F']; ix = F.ravel(); v = np.zeros(len(ix), V); k = float(np.abs(g['P']).max()) * 1.0001; v['p'] = np.round(g['P'][ix] / k * 32767); v['n'] = np.round(g['N'][ix] * 127); v['uv'] = np.round(np.clip(g['uv'].reshape(-1, 2), 0, 1) * 65535)
    top = np.argsort(-g['W'], 1)[:, :2]; w = np.take_along_axis(g['W'], top, 1); w = w[:, 0] / w.sum(1); v['b'] = top[ix]; v['w'] = np.round(w[ix] * 255)
    c, r = np.unique(v, return_inverse=True); r = r.ravel(); first = np.full(len(c), len(r)); np.minimum.at(first, r, np.arange(len(r))); order = np.argsort(first); rank = np.empty_like(order); rank[order] = np.arange(len(order)); assert len(c) < 65536
    return dict(scale=k, vertices=len(c), index=len(r)), c[order].tobytes() + rank[r].astype('<u2').tobytes()


def fewer(g, tris):
    """The same person with fewer triangles and the same pictures."""
    me = bpy.data.meshes.new('l'); me.from_pydata(g['P'].tolist(), [], g['F'].tolist()); me.uv_layers.new(); me.uv_layers[0].data.foreach_set('uv', g['uv'].ravel().astype('f')); ob = bpy.data.objects.new('l', me); bpy.context.scene.collection.objects.link(ob); bpy.context.view_layer.objects.active = ob
    d = ob.modifiers.new('d', 'DECIMATE'); d.ratio = tris / len(g['F']); d.delimit = {'UV'}; bpy.ops.object.modifier_apply(modifier='d'); me = ob.data
    P = np.array([v.co[:] for v in me.vertices]); F = np.array([p.vertices[:] for p in me.polygons]); uv = np.empty(len(me.loops) * 2); me.uv_layers[0].data.foreach_get('uv', uv); _, i = cKDTree(g['P']).query(P); return dict(P=P, F=F, N=g['N'][i], uv=uv.reshape(-1, 3, 2), W=g['W'][i])


def gripped(g, b):
    """The same person with both hands closed, as they hold a gun: for everyone else's view of them."""
    P, N = bend(g['P'], g['Wf'], b.joints, 1.0, g['N']); return dict(g, P=P, N=N)


def arm(g, b):
    """The right forearm and hand for the player's own view, open: the closed fist sits at the origin, knuckles ahead, thumb up.
    Each corner keeps its two strongest right-hand knuckles, and the knuckles go along, so the game can close the hand."""
    u = (g['P'] - SHOULDER) @ ARM; k = ((u > 0.20) & (g['P'][:, 0] > 0.24) & (g['W'][:, FORE_B + 1] + g['W'][:, UPPER_B + 1] > 0.6))[g['F']].all(1); used, F = np.unique(g['F'][k], return_inverse=True)
    q = bend(b.P[:13380], b.Wf[:13380], b.joints, 1.0); w = (q - SHOULDER) @ ARM; f = (w > UPPER + FORE + 0.055) & (q[:, 0] > 0.3); c = q[f].mean(0)
    t = np.arctan2(ARM[0], -ARM[1]); Z = np.array([[np.cos(t), np.sin(t), 0], [-np.sin(t), np.cos(t), 0], [0, 0, 1]]).T; Z = np.linalg.inv(Z) if (Z @ ARM)[1] > -0.99 else Z; X = np.array([[1, 0, 0], [0, 0, -1], [0, 1, 0]], float); M = X @ Z
    right = [j for j, n in enumerate(KNUCKLES) if n.endswith('_r')]; Wf = np.column_stack([g['Wf'][used][:, right], g['Wf'][used][:, [-1]] + g['Wf'][used][:, [j for j, n in enumerate(KNUCKLES) if n.endswith('_l')]].sum(1, keepdims=True)])
    knuckles = [[*((b.joints[KNUCKLES[j]][0] - c) @ M.T), *(b.joints[KNUCKLES[j]][1] @ M.T), b.joints[KNUCKLES[j]][2]] for j in right]
    return dict(P=(g['P'][used] - c) @ M.T, F=F.reshape(-1, 3), N=g['N'][used] @ M.T, uv=g['uv'][k], W=Wf, M=M, knuckles=np.round(knuckles, 5).tolist())


def portrait(i, g, size=128):
    """A head and shoulders picture for the interface, lit like a poster, with a clear background."""
    bpy.ops.wm.read_factory_settings(use_empty=True); s = bpy.context.scene; R = lambda p: p[:, [0, 2, 1]] * [1, -1, 1]
    me = bpy.data.meshes.new('a'); me.from_pydata(R(g['P']).tolist(), [], g['F'].tolist()); me.uv_layers.new(); me.uv_layers[0].data.foreach_set('uv', g['uv'].ravel().astype('f')); me.polygons.foreach_set('use_smooth', [True] * len(me.polygons))
    mt = bpy.data.materials.new('m'); mt.use_nodes = True; t = mt.node_tree; b = t.nodes['Principled BSDF']
    x = t.nodes.new('ShaderNodeTexImage'); x.image = bpy.data.images.load(str(GEN / f'agent-{i}.webp')); t.links.new(x.outputs[0], b.inputs['Base Color']); b.inputs['Roughness'].default_value = 0.6
    me.materials.append(mt); s.collection.objects.link(bpy.data.objects.new('a', me))
    s.render.engine = 'CYCLES'; s.cycles.samples = 24; s.cycles.use_denoising = False; s.view_settings.view_transform = 'Standard'; s.render.film_transparent = True; s.render.resolution_x = s.render.resolution_y = size
    w = bpy.data.worlds.new('w'); s.world = w; w.use_nodes = True; w.node_tree.nodes['Background'].inputs[0].default_value = (0.55, 0.6, 0.65, 1)
    for rot_, e in (((0.9, 0.2, -0.6), 3.2), ((1.2, -0.3, 2.4), 2.0)):
        l = bpy.data.objects.new('l', bpy.data.lights.new('l', 'SUN')); l.data.energy = e; l.rotation_euler = rot_; s.collection.objects.link(l)
    cam = bpy.data.objects.new('c', bpy.data.cameras.new('c')); s.collection.objects.link(cam); s.camera = cam; cam.data.lens = 85
    eye, at = Vector((0.16, 0.95, 1.52)), Vector((0, 0, 1.47)); cam.location = eye; cam.rotation_euler = (at - eye).to_track_quat('-Z', 'Y').to_euler()
    path = Path(tempfile.mkdtemp()) / 'p.png'; s.render.filepath = str(path); bpy.ops.render.render(write_still=True)
    Image.open(path).save(GEN / f'face-{i}.webp', quality=86, method=6)


def build(base, i):
    from wardrobe import AGENTS
    bpy.ops.wm.read_factory_settings(use_empty=True); a = AGENTS[i](base, 1.0); return a, finish(a, a.b, True)


if __name__ == '__main__':
    sys.modules['people'] = sys.modules['__main__']
    root = sys.argv[1]
    if len(sys.argv) > 2:  # one agent, by itself
        i = int(sys.argv[2]); a, g = build(Base(root), i); sizes = g['pictures'](i); fp = arm(g, a.b); g = gripped(g, a.b); portrait(i, g); low = fewer(g, 6500); packed = {f'agent{i}': pack(g), f'agent{i}-low': pack(low), f'arm{i}': pack(fp)}; packed[f'arm{i}'][0]['turn'] = fp['M'].round(5).ravel().tolist(); packed[f'arm{i}'][0]['knuckles'] = fp['knuckles']
        print('agent', i, 'tris', [(k, v[0]['index'] // 3, v[0]['vertices']) for k, v in packed.items()], 'pictures', sizes, flush=True); Path(sys.argv[3], f'{i}.pkl').write_bytes(pickle.dumps((packed, {k: g[k] for k in ('P', 'F', 'N', 'uv')}))); sys.exit()
    with tempfile.TemporaryDirectory() as tmp:
        runs = [subprocess.Popen([sys.executable, __file__, root, str(i), tmp, '--fine']) for i in range(4)]
        if any([r.wait() for r in runs]): sys.exit('an agent failed')
        blob, table = bytearray(), {}
        for i in range(4):
            for name, (t, data) in pickle.loads(Path(tmp, f'{i}.pkl').read_bytes())[0].items():
                while len(blob) % 4: blob.append(0)
                table[name] = dict(t, at=len(blob)); blob.extend(data)
    (GEN / 'people.bin').write_bytes(blob); (GEN / 'people.json').write_text(json.dumps(table)); print('bytes', len(blob))
