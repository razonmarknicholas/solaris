"""Build the guns. Needs `pip install bpy numpy scikit-image`. The agents are made by people.py.

Usage: python3 scripts/bake/models.py
Guns are bevelled plates with real cuts; the helpers for implicit surfaces are shared with people.py. Everything is y up, facing -z, in metres.
Writes src/client/gen/models.bin and models.json.
Vertex, 16 bytes: position 3 x i16, normal 3 x i8, material u8, shade u8, bone 2 x u8, weight of the first u8, 2 spare.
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
from skimage.measure import marching_cubes

out = Path(__file__).parents[2] / 'src/client/gen'
MATERIALS = ['team', 'cloth', 'dark', 'pale', 'armour', 'boot', 'glove', 'glow', 'visor', 'steel', 'polymer', 'hot', 'ink', 'sleeve']
M = {k: i for i, k in enumerate(MATERIALS)}
A = lambda *v: np.array(v, float)

# --- implicit surfaces -------------------------------------------------------------------------------


def ball(p, c, r):
    r = np.broadcast_to(np.array(r, float), 3); q = (p - c) / r; k = np.linalg.norm(q, axis=1)
    return (k - 1) * k / np.maximum(np.linalg.norm(q / r, axis=1), 1e-6)


def cone(p, a, b, ra, rb, squash=None):
    a, b = A(*a), A(*b); d = b - a; t = np.clip((p - a) @ d / (d @ d), 0, 1); q = p - a - t[:, None] * d
    if squash is not None: q = q * squash
    return np.linalg.norm(q, axis=1) - (ra + (rb - ra) * t)


def box(p, c, h, r=0.01, turn=None):
    q = p - A(*c)
    if turn is not None: q = q @ turn
    q = np.abs(q) - (A(*h) - r)
    return np.linalg.norm(np.maximum(q, 0), axis=1) + np.minimum(q.max(1), 0) - r


def join(k, *d):
    o = d[0]
    for e in d[1:]:
        h = np.clip(0.5 + 0.5 * (e - o) / k, 0, 1); o = e * (1 - h) + o * h - k * h * (1 - h)
    return o


cut = lambda a, b, k=0.004: -join(k, -a, b)
keep = lambda a, b, k=0.004: -join(k, -a, -b)
mirror = lambda p: np.column_stack([np.abs(p[:, 0]), p[:, 1], p[:, 2]])


def rot(axis, a):
    c, s = np.cos(a), np.sin(a)
    return {'x': A([1, 0, 0], [0, c, -s], [0, s, c]), 'y': A([c, 0, s], [0, 1, 0], [-s, 0, c]), 'z': A([c, -s, 0], [s, c, 0], [0, 0, 1])}[axis]


# --- meshes ------------------------------------------------------------------------------------------


def surface(f, lo, hi, step):
    lo, hi = A(*lo), A(*hi); ax = [np.arange(lo[i], hi[i] + step, step) for i in range(3)]
    g = np.stack(np.meshgrid(*ax, indexing='ij'), -1).reshape(-1, 3)
    v = np.concatenate([f(c) for c in np.array_split(g, max(1, len(g) // 400000))]).reshape([len(a) for a in ax])
    if v.min() >= 0 or v.max() <= 0: raise ValueError(f'empty shape {v.min()} {v.max()} {lo} {hi}')
    P, F, _, _ = marching_cubes(v, 0, spacing=(step,) * 3)
    P = P + lo; e = 1e-3
    N = np.stack([f(P + d) - f(P - d) for d in np.eye(3) * e], 1); N /= np.linalg.norm(N, axis=1, keepdims=True) + 1e-9
    a, b, c = P[F[:, 0]], P[F[:, 1]], P[F[:, 2]]
    if (np.einsum('ij,ij->i', np.cross(b - a, c - a), N[F[:, 0]]) < 0).mean() > 0.5: F = F[:, ::-1]
    return P, F, N


def thin(P, F, tris, f=None):
    """Reduce triangles, then pull corners back to the surface and take normals from it, so little shape is lost."""
    me = bpy.data.meshes.new('t'); me.from_pydata(P.tolist(), [], F.tolist()); ob = bpy.data.objects.new('t', me); bpy.context.scene.collection.objects.link(ob)
    bpy.context.view_layer.objects.active = ob
    d = ob.modifiers.new('d', 'DECIMATE'); d.ratio = min(1, tris / len(F)); bpy.ops.object.modifier_apply(modifier='d')
    P = np.array([v.co[:] for v in ob.data.vertices]); F = np.array([p.vertices[:] for p in ob.data.polygons]); bpy.data.objects.remove(ob)
    N = None
    if f:
        for _ in range(3):
            e = 1e-3; N = np.stack([f(P + q) - f(P - q) for q in np.eye(3) * e], 1); g = np.linalg.norm(N, axis=1, keepdims=True) + 1e-9; N /= g
            P = P - N * np.clip(f(P) / np.maximum(g[:, 0] / (2 * e), 0.5), -0.004, 0.004)[:, None]
    return P, F, N


class Model:
    def __init__(self): self.parts = []

    def add(self, P, F, N, mat, bones=None, weight=None):
        n = len(P); self.parts.append((P, F, N, np.full(n, M[mat]) if isinstance(mat, str) else mat, np.zeros((n, 2), int) if bones is None else bones, np.ones(n) if weight is None else weight))

    def sdf(self, f, lo, hi, mat, tris, step=0.008, bone=None):
        P, F, _ = surface(f, lo, hi, step); P, F, N = thin(P, F, tris, f)
        b, w = (np.column_stack([bone(P)] * 2) if callable(bone) else np.full((len(P), 2), bone or 0)), np.ones(len(P))
        self.add(P, F, N, mat, b, w)

    def done(self):
        base, o = 0, []
        for P, F, N, m, b, w in self.parts: o.append((P, F + base, N, m, b, w)); base += len(P)
        P, F, N, m, b, w = (np.concatenate(x) for x in zip(*o))
        return dict(P=P, F=F, N=N, m=m, b=b, w=w)


rng = np.random.default_rng(3)
_i = np.arange(40); _r = np.sqrt((_i + 0.5) / 40); _a = _i * 2.39996
RAYS = np.column_stack([_r * np.cos(_a), _r * np.sin(_a), np.sqrt(1 - _r * _r)])


def shade(g, reach):
    """How open each corner is to its surroundings: soft contact shadow, baked."""
    t = BVHTree.FromPolygons(g['P'].tolist(), g['F'].tolist()); s = np.empty(len(g['P']))
    for i, (p, n) in enumerate(zip(g['P'], g['N'])):
        n = n if n @ n > 0.5 else A(0, 1, 0); x = np.cross(n, [0, 1, 0] if abs(n[1]) < 0.9 else [1, 0, 0]); x /= np.linalg.norm(x); y = np.cross(n, x); o = Vector(p + n * 0.0025); q = 0
        for r in RAYS @ np.stack([x, y, n]):
            h = t.ray_cast(o, Vector(r), reach); q += 1 if h[0] is None else (h[3] / reach) ** 0.7
        s[i] = q / len(RAYS)
    g['s'] = np.clip(s * 1.12, 0, 1)
    return g


# --- guns --------------------------------------------------------------------------------------------


def solid(pts, width, x=0.0):
    """A side profile, [forward, up] in centimetres, given a width."""
    me = bpy.data.meshes.new('p'); n = len(pts); w = width / 200
    me.from_pydata([(x / 100 + s * w, y / 100, -f / 100) for s in (-1, 1) for f, y in pts], [], [tuple(range(n)), tuple(range(2 * n - 1, n - 1, -1))] + [(i, i + n, (i + 1) % n + n, (i + 1) % n) for i in range(n)])
    ob = bpy.data.objects.new('p', me); bpy.context.scene.collection.objects.link(ob); return clean(ob)


def rod(f0, f1, y, r, x=0.0, sides=20, r2=None):
    bpy.ops.mesh.primitive_cone_add(vertices=sides, radius1=(r2 or r) / 100, radius2=r / 100, depth=(f1 - f0) / 100, location=(x / 100, y / 100, -(f0 + f1) / 200))
    return clean(bpy.context.active_object)


def bar(f, y, r, w, x=0.0, sides=16):
    """A pin across the gun."""
    bpy.ops.mesh.primitive_cylinder_add(vertices=sides, radius=r / 100, depth=w / 100, location=(x / 100, y / 100, -f / 100), rotation=(0, np.pi / 2, 0)); return clean(bpy.context.active_object)


def clean(ob):
    for o in bpy.data.objects: o.select_set(False)
    ob.select_set(True); bpy.context.view_layer.objects.active = ob; bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT'); bpy.ops.mesh.normals_make_consistent(inside=False); bpy.ops.object.mode_set(mode='OBJECT'); return ob


def less(ob, *tools):
    bpy.context.view_layer.objects.active = ob
    for t in tools:
        m = ob.modifiers.new('b', 'BOOLEAN'); m.operation = 'DIFFERENCE'; m.object = t; m.solver = 'EXACT'; bpy.ops.object.modifier_apply(modifier='b'); bpy.data.objects.remove(t)
    return ob


class Gun:
    def __init__(self): self.groups = {}

    def put(self, ob, mat, bevel=0.12, group='body', segments=2):
        bpy.context.view_layer.objects.active = ob
        if bevel:
            m = ob.modifiers.new('v', 'BEVEL'); m.width = bevel / 100; m.segments = segments; m.limit_method = 'ANGLE'; m.angle_limit = 0.6; m.harden_normals = False; bpy.ops.object.modifier_apply(modifier='v')
        for o in bpy.data.objects: o.select_set(o == ob)
        bpy.ops.object.shade_smooth_by_angle(angle=0.62)
        m = ob.modifiers.new('w', 'WEIGHTED_NORMAL'); m.keep_sharp = True; bpy.ops.object.modifier_apply(modifier='w')
        me = ob.data; me.calc_loop_triangles(); L = np.array([l.vertex_index for l in me.loops]); P = np.array([v.co[:] for v in me.vertices])[L]; N = np.array([n.vector[:] for n in me.corner_normals]); F = np.array([t.loops[:] for t in me.loop_triangles])
        self.groups.setdefault(group, Model()).add(P, F, N, mat); bpy.data.objects.remove(ob)

    def rail(self, f0, f1, y, w=2.1, mat='steel'):
        self.put(solid([(f0, y), (f1, y), (f1, y + 0.45), (f0, y + 0.45)], w - 0.5), mat, 0)
        f = f0 + 0.2
        while f < f1 - 0.6: self.put(solid([(f, y + 0.4), (f + 0.55, y + 0.4), (f + 0.55, y + 0.85), (f, y + 0.85)], w), mat, 0.05, segments=1); f += 1.05

    def screws(self, spots, w): [self.put(bar(f, y, 0.32, w, sides=10), 'steel', 0.05, segments=1) for f, y in spots]

    def ribs(self, f0, f1, y0, y1, w, n, mat='ink', group='body'):
        for i in range(n): f = f0 + (f1 - f0) * (i + 0.5) / n; self.put(solid([(f - 0.12, y0), (f + 0.12, y0), (f + 0.12, y1), (f - 0.12, y1)], w), mat, 0, group)

    def grip(self, f=0.0, mat='ink', y=-2.0):
        self.put(solid([(f - 1.0, y), (f + 3.5, y), (f + 3.1, y - 1.6), (f + 2.5, y - 3), (f + 1.9, y - 5.8), (f + 1.3, y - 8.6), (f - 3.6, y - 8.8), (f - 3.3, y - 6), (f - 2.6, y - 3), (f - 2.2, y - 1.2)], 2.9), mat, 0.7, segments=3)
        for i in range(5): self.put(solid([(f - 2.5 - i * 0.22 + 0.4, y - 3.0 - i * 1.05), (f + 1.4 - i * 0.2, y - 3.0 - i * 1.05), (f + 1.35 - i * 0.2, y - 3.45 - i * 1.05), (f - 2.6 - i * 0.22 + 0.4, y - 3.45 - i * 1.05)], 3.12), mat, 0.1, segments=1)

    def trigger(self, f=0.0, y=-2.0):
        g = less(solid([(f + 3.0, y + 0.3), (f + 9.6, y + 0.3), (f + 9.1, y - 2.8), (f + 4.2, y - 3.1)], 1.0), solid([(f + 3.7, y), (f + 8.9, y), (f + 8.5, y - 2.2), (f + 4.6, y - 2.5)], 3)); self.put(g, 'steel', 0.08, segments=1)
        self.put(solid([(f + 5.6, y + 0.2), (f + 6.4, y + 0.2), (f + 6.1, y - 1.1), (f + 6.6, y - 2.0), (f + 6.2, y - 2.1), (f + 5.5, y - 1.1)], 0.55), 'hot', 0.08, segments=1)

    def sight(self, f, y):
        """A small window sight."""
        self.put(solid([(f - 2.6, y), (f + 2.6, y), (f + 2.4, y + 0.9), (f - 2.6, y + 0.9)], 2.6), 'ink', 0.15)
        self.put(less(solid([(f - 1.0, y + 0.8), (f + 2.2, y + 0.8), (f + 1.7, y + 4.2), (f + 0.2, y + 4.2)], 3.0), solid([(f - 3, y + 1.3), (f + 4, y + 1.3), (f + 4, y + 3.75), (f - 3, y + 3.75)], 2.3)), 'ink', 0.12)
        self.put(bar(f - 1.4, y + 0.5, 0.35, 3.1), 'steel', 0.05, segments=1)

    def done(self): return {k: g.done() for k, g in self.groups.items()}


def rifle():
    g = Gun()
    g.put(less(solid([(-5, 0.2), (22, 0.2), (22, 3.1), (20, 3.5), (-4, 3.5), (-5.6, 2.4)], 3.7), solid([(5.4, 0.9), (13.2, 0.9), (13.2, 2.6), (5.4, 2.6)], 1.2, 1.9)), 'ink', 0.28)
    g.put(solid([(-4.4, -2.0), (4, -2.0), (4.2, -3.4), (10.8, -3.0), (11, -1.8), (22, -1.5), (22, 0.15), (-5, 0.15)], 3.3), 'ink', 0.22)
    g.put(less(solid([(-23.6, -7.4), (-21.6, -7.4), (-14, -4.4), (-6, -1.4), (-5, 0.2), (-5, 2.4), (-9, 2.8), (-22.4, 2.8), (-23.6, 1.8)], 3.3), solid([(-20.6, -4.8), (-13.4, -2.4), (-11.5, -0.4), (-20.6, -0.4)], 6)), 'polymer', 0.45, segments=3)
    g.put(solid([(-20, 2.6), (-9.5, 2.6), (-10, 3.7), (-19.6, 3.9)], 2.8), 'ink', 0.4); g.put(solid([(-25, -7.8), (-23.5, -7.8), (-23.5, 2.7), (-25, 2.4)], 3.4), 'dark', 0.35)
    guard = solid([(21.6, -1.7), (41, -0.9), (42, -0.2), (42, 2.6), (40.8, 3.5), (21.6, 3.5)], 4.2)
    guard = less(guard, *(solid([(f, 0.6), (f + 3.2, 0.6), (f + 3.7, 1.1), (f + 3.2, 1.6), (f, 1.6), (f - 0.5, 1.1)], 9) for f in (24.6, 29.8, 35)), solid([(20, -0.6), (44, -0.2), (44, 0.0), (20, -0.4)], 9))
    g.put(guard, 'polymer', 0.3); g.put(rod(20, 43, 1.2, 1.15), 'steel', 0); g.put(solid([(22.3, -1.9), (23.6, -1.85), (23.6, 3.7), (22.3, 3.7)], 4.5), 'hot', 0.12)
    g.put(rod(41, 53, 1.4, 0.8), 'steel', 0.05); muzzle = rod(51.5, 58.5, 1.4, 1.25, sides=24); g.put(less(muzzle, *(solid([(f, 0.6), (f + 0.7, 0.6), (f + 0.7, 2.2), (f, 2.2)], 5) for f in (53.2, 54.7, 56.2)), rod(56, 60, 1.4, 0.6)), 'ink', 0.08, segments=1)
    g.rail(-3, 40, 3.5); g.sight(4, 4.3); g.put(solid([(36.4, 4.3), (38.4, 4.3), (37.7, 6.6), (37.1, 6.6)], 0.6), 'ink', 0.08); g.grip(); g.trigger()
    g.screws([(-1.5, -0.9), (13.4, -0.8), (19.8, -0.6)], 3.55); g.put(solid([(-2.6, 0.7), (1.2, 0.7), (1.2, 1.3), (-2.6, 1.3)], 4.0), 'steel', 0.1); g.put(bar(3.6, -1.0, 0.55, 3.9), 'hot', 0.08)
    mag = solid([(0.1, 0.5), (5.4, 0.5), (5.9, -4), (7.4, -9), (8.9, -12.6), (3.9, -13.9), (2, -9), (0.7, -4)], 2.3); g.put(mag, 'steel', 0.2, 'mag'); g.put(solid([(3.4, -13.1), (9.3, -11.6), (9.0, -13.2), (3.3, -14.8)], 2.8), 'hot', 0.2, 'mag')
    for i in range(4): g.put(solid([(1.4 + i * 0.75, -5 - i * 2), (5.9 + i * 0.75, -4 - i * 2), (6.05 + i * 0.75, -4.5 - i * 2), (1.55 + i * 0.75, -5.5 - i * 2)], 2.5), 'steel', 0.06, 'mag', 1)
    g.put(solid([(5.6, 1.0), (13, 1.0), (13, 2.5), (5.6, 2.5)], 0.5, 1.35), 'steel', 0.1, 'slide'); g.put(solid([(11.6, 1.4), (13, 1.4), (13, 2.1), (11.6, 2.1)], 1.0, 2.1), 'steel', 0.15, 'slide')
    return g.done()


def pistol():
    g = Gun()
    g.put(less(solid([(-3.6, -1.5), (14.8, -1.5), (15.2, -0.6), (15.2, 0.65), (-3.8, 0.65)], 2.5), solid([(8.5, -1.7), (13.6, -1.7), (13.6, -1.1), (8.5, -1.1)], 6)), 'ink', 0.2)
    g.grip(-1.3, 'polymer', -1.2); g.trigger(-1.2, -1.2); g.screws([(-1.8, -0.4), (3.6, -0.5)], 2.65); g.put(solid([(0.4, -0.7), (3.0, -0.7), (3.0, -0.2), (0.4, -0.2)], 3.0), 'steel', 0.1)
    s = solid([(-4, 0.7), (16.2, 0.7), (16.2, 2.6), (15.2, 3.7), (-3.2, 3.7), (-4, 3.1)], 2.7); s = less(s, solid([(5.4, 2.1), (9.6, 2.1), (9.6, 4), (5.4, 4)], 1.8, 0.7), *(solid([(f, 0.9), (f + 0.45, 0.9), (f + 0.75, 3.2), (f + 0.3, 3.2)], 0.5, x) for f in (-3.2, -2.4, -1.6, -0.8, 0.0) for x in (1.42, -1.42)), *(solid([(f, 1.6), (f + 1.6, 1.6), (f + 2, 2.8), (f + 0.4, 2.8)], 9) for f in (11, 13.2)))
    g.put(s, 'steel', 0.14, 'slide'); g.put(rod(4, 16.6, 2.2, 0.72, sides=18), 'ink', 0.04, 'slide'); g.put(solid([(5.6, 2.2), (9.4, 2.2), (9.4, 3.62), (5.6, 3.62)], 1.7, 0.4), 'hot', 0.1, 'slide')
    g.put(less(solid([(-3.2, 3.6), (-1.5, 3.6), (-1.7, 4.5), (-2.9, 4.5)], 1.9), solid([(-4, 4.0), (0, 4.0), (0, 5), (-4, 5)], 0.5)), 'ink', 0.08, 'slide'); g.put(solid([(14, 3.6), (15.3, 3.6), (14.8, 4.45), (14.3, 4.45)], 0.45), 'hot', 0.05, 'slide'); g.put(solid([(-4.7, 1.6), (-3.9, 1.6), (-3.9, 2.9), (-4.9, 3.1)], 0.7), 'steel', 0.1, 'slide')
    g.put(solid([(-2.8, -1.4), (1.4, -1.4), (0.3, -9.6), (-4.3, -9.6)], 1.9), 'steel', 0.15, 'mag'); g.put(solid([(-5.0, -9.7), (0.5, -9.7), (0.3, -10.9), (-5.2, -10.9)], 3.0), 'hot', 0.25, 'mag')
    return g.done()


def smg():
    g = Gun()
    g.put(less(solid([(-3.4, -1.9), (17, -1.9), (19.6, -0.4), (19.6, 2.8), (18.8, 3.3), (-2.8, 3.3), (-3.6, 2.5)], 3.6), solid([(5, 0.8), (12.4, 0.8), (12.4, 2.4), (5, 2.4)], 1.2, 1.85), *(solid([(f, -1.0), (f + 0.7, -1.0), (f + 1.3, 0.2), (f + 0.6, 0.2)], 9) for f in (13.6, 14.9, 16.2))), 'polymer', 0.3)
    g.put(solid([(-3.7, 0.2), (19.8, 0.2), (19.8, 0.5), (-3.7, 0.5)], 3.75), 'ink', 0.05, segments=1); g.put(rod(-17, -3, 1.9, 0.5, 0.9), 'steel', 0.04); g.put(rod(-17, -3, 1.9, 0.5, -0.9), 'steel', 0.04); g.put(solid([(-18.3, -5), (-16.7, -5), (-16.5, 2.9), (-18.3, 2.9)], 2.9), 'dark', 0.4)
    g.grip(-0.4); g.trigger(); g.put(solid([(11.8, -1.8), (15.6, -1.8), (15.2, -4.2), (14.9, -7.4), (12.3, -7.4), (12.4, -4.2)], 2.3), 'ink', 0.6, segments=3)
    g.rail(-2, 18, 3.3); g.sight(4, 4.1); g.put(solid([(17.4, -2.05), (18.5, -1.4), (18.5, 3.45), (17.4, 3.45)], 3.95), 'hot', 0.12); g.screws([(-1.6, -0.9), (10.4, -1.0)], 3.8)
    b = rod(19, 28.6, 1, 1.45, sides=26); g.put(less(b, *(solid([(f, 0.55), (f + 1.1, 0.55), (f + 1.1, 1.45), (f, 1.45)], 6) for f in (20.6, 22.4, 24.2, 26)), rod(26, 30, 1, 0.55)), 'ink', 0.1, segments=1)
    g.put(solid([(0.1, 0.4), (3.3, 0.4), (3.9, -14.6), (0.7, -14.6)], 1.9), 'steel', 0.18, 'mag'); g.put(solid([(0.4, -14.3), (4.2, -14.3), (4.3, -15.6), (0.5, -15.6)], 2.4), 'hot', 0.2, 'mag')
    for i in range(5): g.put(solid([(0.5 + i * 0.08, -3 - i * 2.2), (3.5 + i * 0.08, -3 - i * 2.2), (3.5 + i * 0.08, -3.4 - i * 2.2), (0.5 + i * 0.08, -3.4 - i * 2.2)], 2.05), 'steel', 0.05, 'mag', 1)
    g.put(solid([(5.2, 0.9), (12.2, 0.9), (12.2, 2.3), (5.2, 2.3)], 0.5, 1.3), 'steel', 0.1, 'slide'); g.put(bar(11.2, 1.7, 0.45, 1.4, -2.2), 'steel', 0.1, 'slide')
    return g.done()


def shotgun():
    g = Gun()
    g.put(less(solid([(-4.6, -2.3), (15.5, -2.3), (17.6, -0.6), (17.6, 3.0), (16.8, 3.7), (-2.6, 3.7), (-5.6, 1.4)], 4.0), solid([(4.4, 0.8), (12.6, 0.8), (12.6, 2.9), (4.4, 2.9)], 1.4, 2.0)), 'ink', 0.35)
    g.put(less(solid([(-24.6, -8), (-22, -8), (-13, -4.6), (-5.4, -1.8), (-4.6, 0), (-5, 1.8), (-12, 2.0), (-23.4, 1.6), (-24.6, 0.8)], 3.7), solid([(-21, -5.4), (-19.6, -5.4), (-19.6, 0.2), (-21, 0.2)], 0.7, 1.95)), 'hot', 0.6, segments=3); g.put(solid([(-26, -8.3), (-24.4, -8.3), (-24.4, 1.7), (-26, 1.4)], 3.6), 'dark', 0.4)
    for i in range(4): g.put(rod(-20.5 + i * 2.6, -16.4 + i * 2.6 - 1.9, -1.2 - 0 * i, 0.85, 2.0, 14), 'steel' if i % 2 else 'hot', 0.08)
    g.grip(); g.trigger(); g.put(rod(16, 51, 2.2, 1.45, sides=24), 'steel', 0.05); g.put(rod(16, 46, -1.0, 1.25, sides=22), 'ink', 0.1); g.put(rod(45.4, 47.4, -1.0, 1.5, sides=22), 'steel', 0.12)
    g.put(less(rod(49.4, 53, 2.2, 1.8, sides=24), rod(50, 55, 2.2, 1.0)), 'ink', 0.12); g.put(solid([(42.6, -2.2), (44, -2.2), (44, 3.6), (42.6, 3.6)], 2.3), 'ink', 0.3); g.put(solid([(49.8, 3.8), (51, 3.8), (50.6, 5.1), (50.1, 5.1)], 0.5), 'hot', 0.06)
    g.rail(-2, 15, 3.7); g.screws([(-2.2, -0.9), (14, -1.2)], 4.2)
    g.put(solid([(0.1, 0.4), (6.5, 0.4), (6.6, -6.4), (0.4, -6.4)], 2.9), 'steel', 0.2, 'mag'); g.put(solid([(0.2, -6.1), (6.9, -6.1), (6.9, -7.5), (0.2, -7.5)], 3.3), 'polymer', 0.25, 'mag'); [g.put(solid([(0.6, y), (6.3, y), (6.3, y - 0.4), (0.6, y - 0.4)], 3.05), 'steel', 0.05, 'mag', 1) for y in (-2.4, -3.6, -4.8)]
    f = solid([(24.6, -3.1), (39.6, -3.1), (40.6, -2.2), (40.6, -0.4), (39.6, 0.5), (24.6, 0.5), (23.8, -0.4), (23.8, -2.2)], 4.2); g.put(less(f, *(solid([(a, -3.6), (a + 0.6, -3.6), (a + 0.6, 1), (a, 1)], 0.6, x) for a in (26.2, 27.8, 29.4, 31, 32.6, 34.2, 35.8, 37.4) for x in (2.2, -2.2))), 'polymer', 0.25, 'slide')
    return g.done()


def sniper():
    g = Gun()
    g.put(less(solid([(-4.6, -2.1), (21, -2.1), (24, -0.6), (24, 2.2), (23, 2.9), (-3, 2.9), (-5.6, 1.6)], 3.5), solid([(3, 1.2), (12, 1.2), (12, 3.4), (3, 3.4)], 1.3, 1.7)), 'ink', 0.3)
    g.put(less(solid([(-26.6, -7.8), (-23.6, -7.8), (-15, -4.2), (-9, -2.6), (-5.4, -1.9), (-4.6, 0), (-5, 1.8), (-13, 2.4), (-25.4, 2.8), (-26.6, 2.0)], 3.3), solid([(-20, -4.4), (-13.6, -2.4), (-10.6, -1.4), (-11, 0.0), (-20, 0.2)], 7)), 'polymer', 0.5, segments=3)
    g.put(solid([(-21, 2.7), (-10, 2.3), (-10.6, 3.6), (-20.4, 4.1)], 2.8), 'dark', 0.45); g.put(solid([(-28, -8.2), (-26.4, -8.2), (-26.4, 2.8), (-28, 2.4)], 3.3), 'dark', 0.35); g.grip(); g.trigger()
    g.put(less(solid([(23.4, -1.7), (43, -0.9), (44, -0.2), (44, 1.4), (43, 2.1), (23.4, 2.7)], 3.7), *(solid([(f, 0.0), (f + 2.4, 0.0), (f + 2.9, 0.5), (f + 2.4, 1.0), (f, 1.0), (f - 0.5, 0.5)], 9) for f in (26, 34.4, 39))), 'polymer', 0.35); g.put(solid([(30.6, -1.8), (32, -1.7), (32, 2.75), (30.6, 2.75)], 4.0), 'hot', 0.12)
    for s in (-1, 1): g.put(rod(27, 42, -2.0, 0.42, s * 0.95, 12), 'steel', 0.05); g.put(rod(41.6, 43.2, -2.0, 0.65, s * 0.95, 12), 'dark', 0.1)
    b = rod(43, 71, 1, 0.92, sides=24); g.put(less(b, *(solid([(45, 1 + s * 0.62), (69, 1 + s * 0.62), (69, 1 + s * 1.4), (45, 1 + s * 1.4)], 0.42) for s in (-1, 1))), 'steel', 0.04, segments=1); g.put(less(rod(69, 79, 1, 1.55, sides=26), *(solid([(f, 0.2), (f + 1.1, 0.2), (f + 1.1, 1.8), (f, 1.8)], 6) for f in (71, 73, 75)), rod(76, 81, 1, 0.7)), 'ink', 0.12)
    g.rail(-1, 21, 2.9, 2.0); [g.put(solid([(f, 3.6), (f + 1.7, 3.6), (f + 1.7, 5.4), (f, 5.4)], 2.0), 'steel', 0.2) for f in (1.6, 13)]; [g.put(rod(f, f + 1.7, 6.5, 1.95, sides=26), 'steel', 0.15) for f in (1.6, 13)]
    g.put(rod(-3, 17, 6.5, 1.55, sides=28), 'ink', 0.05); g.put(less(rod(16, 23.4, 6.5, 2.4, sides=30, r2=1.6), rod(22.2, 24, 6.5, 2.1)), 'ink', 0.12); g.put(rod(21.6, 22.4, 6.5, 2.1, sides=26), 'visor', 0); g.put(less(rod(-6.4, -2.4, 6.5, 2.0, sides=28), rod(-7, -5.6, 6.5, 1.6)), 'ink', 0.12); g.put(rod(-5.8, -5.4, 6.5, 1.6, sides=24), 'visor', 0); g.put(rod(17.6, 18.4, 6.5, 2.28, sides=30), 'hot', 0.05)
    bpy.ops.mesh.primitive_cylinder_add(vertices=18, radius=0.0085, depth=0.02, location=(0, 0.085, -0.09), rotation=(np.pi / 2, 0, 0)); g.put(clean(bpy.context.active_object), 'ink', 0.1); g.put(bar(9, 6.5, 0.85, 1.6, 2.0, 18), 'ink', 0.1); g.screws([(-1.6, -0.9), (14, -0.9), (20, -0.8)], 3.65)
    g.put(solid([(0.1, 0.4), (6.9, 0.4), (7.3, -5), (0.8, -5)], 2.5), 'steel', 0.2, 'mag'); g.put(solid([(0.6, -4.8), (7.7, -4.8), (7.7, -6.1), (0.7, -6.1)], 2.9), 'hot', 0.22, 'mag')
    g.put(rod(2, 12, 2.0, 0.62, 0.95, 16), 'steel', 0.05, 'slide'); bpy.ops.mesh.primitive_cylinder_add(vertices=14, radius=0.0042, depth=0.055, location=(0.038, 0.008, -0.05), rotation=(0, np.pi / 2 + 0.45, 0)); g.put(clean(bpy.context.active_object), 'steel', 0.05, 'slide'); bpy.ops.mesh.primitive_uv_sphere_add(segments=16, ring_count=10, radius=0.0105, location=(0.064, -0.004, -0.05)); g.put(clean(bpy.context.active_object), 'dark', 0, 'slide')
    return g.done()


# --- writing -----------------------------------------------------------------------------------------
V = np.dtype([('p', '<i2', 3), ('n', 'i1', 3), ('m', 'u1'), ('s', 'u1'), ('b', 'u1', 2), ('w', 'u1'), ('x', 'u1', 2)])
blob, table = bytearray(), {}


def write(name, g):
    v = np.zeros(len(g['P']), V); k = float(np.abs(g['P']).max()) * 1.0001
    v['p'] = np.round(g['P'] / k * 32767); v['n'] = np.round(g['N'] * 127); v['m'] = g['m']; v['s'] = np.round(g['s'] * 255); v['b'] = g['b']; v['w'] = np.round(g['w'] * 255)
    c, ix = np.unique(v[g['F'].ravel()], return_inverse=True); ix = ix.ravel()
    first = np.full(len(c), len(ix)); np.minimum.at(first, ix, np.arange(len(ix))); order = np.argsort(first); rank = np.empty_like(order); rank[order] = np.arange(len(order))
    assert len(c) < 65536
    while len(blob) % 4: blob.append(0)
    table[name] = dict(scale=k, at=len(blob), vertices=len(c), index=len(ix)); blob.extend(c[order].tobytes()); blob.extend(rank[ix].astype('<u2').tobytes())
    print(name, 'corners', len(c), 'tris', len(ix) // 3, flush=True)




def build(job):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    return [(f'gun{job}-{k}', shade(q, 0.03)) for k, q in (rifle, pistol, smg, shotgun, sniper)[job]().items()]


JOBS = list(range(5))
if __name__ == '__main__':
    if len(sys.argv) > 2:  # a helper process: build one share of the jobs and leave the results in a file
        i, path = int(sys.argv[1]), sys.argv[2]
        Path(path).write_bytes(pickle.dumps({k: build(JOBS[k]) for k in range(i, len(JOBS), 4)}))
        sys.exit()
    with tempfile.TemporaryDirectory() as tmp:  # Blender cannot be shared between threads or forked, so start four
        runs = [subprocess.Popen([sys.executable, __file__, str(i), f'{tmp}/{i}']) for i in range(4)]
        if any([r.wait() for r in runs]): sys.exit('a share failed')
        made = {}
        for i in range(4): made |= pickle.loads(Path(tmp, str(i)).read_bytes())
    for k in sorted(made):
        for name, g in made[k]: write(name, g)
    (out / 'models.bin').write_bytes(blob); (out / 'models.json').write_text(json.dumps(table)); print('bytes', len(blob))
