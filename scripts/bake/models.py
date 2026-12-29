"""Sculpt the agents, the first-person hands and the guns. Needs `pip install bpy numpy scikit-image`.

Usage: python3 scripts/bake/models.py
Bodies and hands are implicit surfaces (blended capsules and ellipsoids) turned into meshes; guns are
bevelled plates with real cuts. Everything is y up, facing -z, in metres.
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
            e = 1e-3; N = np.stack([f(P + q) - f(P - q) for q in np.eye(3) * e], 1); N /= np.linalg.norm(N, axis=1, keepdims=True) + 1e-9
            P = P - N * np.clip(f(P), -0.004, 0.004)[:, None]
    return P, F, N


class Model:
    def __init__(self): self.parts = []

    def add(self, P, F, N, mat, bones=None, weight=None):
        n = len(P); self.parts.append((P, F, N, np.full(n, M[mat]) if isinstance(mat, str) else mat, np.zeros((n, 2), int) if bones is None else bones, np.ones(n) if weight is None else weight))

    def sdf(self, f, lo, hi, mat, tris, step=0.008, bone=None):
        P, F, _ = surface(f, lo, hi, step); P, F, N = thin(P, F, tris, f)
        if bone is None: b, w = weights(P)
        else: b, w = (np.column_stack([bone(P)] * 2) if callable(bone) else np.full((len(P), 2), bone)), np.ones(len(P))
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


# --- the body ----------------------------------------------------------------------------------------
PELVIS, CHEST, HEAD, TAIL, UPPER, FORE, THIGH, SHIN, FOOT = 0, 1, 2, 3, 4, 6, 8, 10, 12  # limbs: left, then right
HIPS, NECK, SKULL = A(0, 0.86, 0), A(0, 1.30, 0), A(0, 1.5, 0)
SH, ARM = A(0.185, 1.245, 0), A(0.5, -0.8660254, 0)
ELBOW = SH + ARM * 0.27; HAND = ELBOW + ARM * 0.25
HIP, KNEE, ANKLE = A(0.095, 0.83, 0), A(0.095, 0.43, 0), A(0.095, 0.05, 0)


def seg(p, a, b):
    d = b - a; t = np.clip((p - a) @ d / (d @ d), 0, 1); return np.linalg.norm(p - a - t[:, None] * d, axis=1)


def weights(P):
    """Two bones per corner, sharing it near a joint."""
    q = mirror(P); right = P[:, 0] > 0
    d = np.stack([seg(q, HIPS - [0, 0.06, 0], HIPS + [0, 0.13, 0]) - 0.05, seg(q, HIPS + [0, 0.22, 0], NECK) - 0.07, seg(q, NECK + [0, 0.09, 0], SKULL) + 0.02,
                  seg(q, SH + ARM * 0.05, ELBOW), seg(q, ELBOW, HAND), seg(q, HIP - [0, 0.07, 0], KNEE), seg(q, KNEE, ANKLE), seg(q, ANKLE - [0, 0.02, 0], ANKLE - [0, 0.05, 0.1]) + 0.01], 1)
    names = np.array([[PELVIS] * 2, [CHEST] * 2, [HEAD] * 2, [UPPER, UPPER + 1], [FORE, FORE + 1], [THIGH, THIGH + 1], [SHIN, SHIN + 1], [FOOT, FOOT + 1]])
    order = np.argsort(d, 1)[:, :2]; k = np.take_along_axis(d, order, 1); w = 1 / (1 + np.exp(-(k[:, 1] - k[:, 0]) / 0.014))
    return names[order, right[:, None].astype(int)], w


def folds(p, at, along, size, amount, wave):
    """Creases around a joint: ripples across the limb that fade away from it."""
    q = p - at; u = q @ along; r = np.linalg.norm(q, axis=1)
    return amount * np.exp(-(r / size) ** 2) * np.sin(u * wave + 2.2 * np.sin(q @ np.roll(along, 1) * 38) + 1.4 * np.sin(q[:, 2] * 31))


def torso(p, grow=0.0):
    q = mirror(p)
    return join(0.05, ball(p, (0, 0.905, 0.004), (0.15, 0.115, 0.108)), ball(p, (0, 1.03, 0), (0.132, 0.13, 0.095)), ball(p, (0, 1.175, 0.004), (0.168, 0.145, 0.116)),
                cone(q, (0.02, 1.285, 0.012), (0.15, 1.258, 0.006), 0.062, 0.058)) - grow


def jacket(p):
    q = mirror(p)
    d = join(0.035, torso(p), cone(q, SH, SH + ARM * 0.1, 0.066, 0.063), cone(q, SH + ARM * 0.06, ELBOW, 0.063, 0.05), cone(q, ELBOW, HAND - ARM * 0.035, 0.051, 0.037, A(1, 1, 1.05)))
    d = d + folds(q, ELBOW, ARM, 0.085, 0.0062, 150) + folds(q, SH + ARM * 0.03, ARM, 0.07, 0.004, 120) + folds(q, A(0.07, 0.99, -0.06), A(0, 1, 0), 0.1, 0.0045, 105) + folds(q, HAND - ARM * 0.07, ARM, 0.05, 0.0045, 190)
    d = join(0.02, d, cone(p, (0, 1.27, 0.01), (0, 1.36, 0.006), 0.07, 0.066))  # collar
    return np.maximum(d, np.where(q[:, 0] < 0.215, 0.90 - p[:, 1], -1))


def trousers(p):
    q = mirror(p)
    d = join(0.03, ball(p, (0, 0.88, 0.006), (0.146, 0.1, 0.108)), cone(q, HIP + [0.002, -0.01, 0.004], KNEE + [0, 0.02, 0], 0.092, 0.064), cone(q, KNEE + [0, 0, 0.004], ANKLE + [0, 0.1, 0.006], 0.062, 0.05), ball(q, KNEE + [0, -0.12, 0.018], (0.056, 0.12, 0.06)))
    d = join(0.012, d, box(q, (0.176, 0.63, 0.008), (0.022, 0.072, 0.056), 0.012), box(q, (0.186, 0.694, 0.008), (0.016, 0.016, 0.06), 0.008))  # cargo pocket
    d = d + folds(q, KNEE + [0, 0, 0.02], A(0, 1, 0), 0.1, 0.0068, 125) + folds(q, HIP + [0, 0.0, -0.05], A(0.5, 0.86, 0), 0.09, 0.005, 95) + folds(q, ANKLE + [0, 0.16, 0], A(0, 1, 0), 0.075, 0.0075, 135)
    return np.maximum(np.maximum(d, p[:, 1] - 0.955), 0.17 - p[:, 1])


def boot(p):
    q = mirror(p) - [0.095, 0, 0]
    d = join(0.022, cone(q, (0, 0.2, 0.008), (0, 0.07, 0.008), 0.056, 0.05), cone(q, (0, 0.03, 0.028), (0, 0.022, -0.075), 0.047, 0.04), cone(q, (0, 0.022, -0.075), (0, 0.012, -0.125), 0.042, 0.034))
    d = join(0.006, d, cone(q, (0, 0.205, 0.008), (0, 0.19, 0.008), 0.06, 0.06))
    for i in range(5): d = join(0.003, d, cone(q, (-0.032, 0.05 + i * 0.03, -0.047 + i * 0.006), (0.032, 0.05 + i * 0.03, -0.047 + i * 0.006), 0.0055, 0.0055))
    return np.maximum(d, -0.005 - q[:, 1])


def sole(p):
    q = mirror(p) - [0.095, 0, 0]
    d = np.maximum(join(0.03, cone(q * [1, 0.2, 1], (0, 0, 0.032), (0, 0, -0.07), 0.052, 0.05), cone(q * [1, 0.2, 1], (0, 0, -0.07), (0, 0, -0.13), 0.05, 0.036)), np.abs(q[:, 1] + 0.006) - 0.0135)
    return d


def fist(p):
    """A gloved hand closed around something, in the frame of the forearm."""
    q = mirror(p) - HAND; y = q @ ARM; x = q @ A(ARM[1] * -1, ARM[0], 0); q = np.column_stack([x, y, q[:, 2]])
    d = join(0.014, box(q, (0.004, 0.012, 0), (0.021, 0.042, 0.036), 0.016), cone(q, (0, -0.05, 0), (0, -0.01, 0), 0.034, 0.032))
    for i in range(4):
        z = -0.029 + i * 0.0195; a, b, c, e = (0.008, 0.05, z), (-0.018, 0.07, z), (-0.044, 0.05, z), (-0.042, 0.026, z)
        d = join(0.005, d, cone(q, a, b, 0.0112, 0.0106), cone(q, b, c, 0.0106, 0.0098), cone(q, c, e, 0.0098, 0.009))
    d = join(0.004, d, cone(q, (0, -0.075, 0), (0, -0.045, 0), 0.044, 0.041))  # cuff
    return join(0.006, d, cone(q, (0, 0.0, -0.036), (-0.024, 0.032, -0.047), 0.0125, 0.0105), cone(q, (-0.024, 0.032, -0.047), (-0.044, 0.044, -0.036), 0.0105, 0.009))


def vest(p):
    q = mirror(p)
    d = keep(torso(p, 0.02), np.abs(p[:, 1] - 1.105) - 0.135, 0.01)
    d = np.maximum(d, -torso(p, 0.004))
    d = cut(d, np.linalg.norm((q - [0.2, 1.2, 0]) * [1, 0.72, 1], axis=1) - 0.092, 0.01)  # arm holes
    return join(0.008, d, box(p, (0, 1.135, -0.118), (0.098, 0.105, 0.024), 0.02, rot('x', -0.07)), box(p, (0, 1.14, 0.118), (0.108, 0.115, 0.022), 0.02))


def over(p, g): return join(0.02, torso(p, 0.02 + g), box(p, (0, 1.135, -0.118), (0.1 + g, 0.107 + g, 0.024 + g), 0.02 + g, rot('x', -0.07)), box(p, (0, 1.14, 0.118), (0.11 + g, 0.117 + g, 0.022 + g), 0.02 + g))  # anything worn on top of the vest


def straps(p):
    q = mirror(p); b = np.abs(q[:, 0] - 0.09 - (1.3 - q[:, 1]) * 0.05) - 0.021
    return np.maximum(np.maximum(np.maximum(torso(p, 0.034), -torso(p, 0.0)), b), 1.19 - p[:, 1])


def webbing(p):
    d = np.stack([box(p, (0, y, -0.1475 + abs(y - 1.13) * 0.05), (0.09, 0.009, 0.004), 0.003, rot('x', -0.07)) for y in (1.06, 1.1, 1.18)]); return d.min(0)


def belt(p): return np.maximum(np.maximum(torso(p, 0.022), -torso(p, 0.0)), np.abs(p[:, 1] - 0.935) - 0.024)


def pouches(p):
    q = mirror(p); d = []
    for a, w in ((0.42, 0.03), (0.95, 0.036), (1.6, 0.042), (2.45, 0.05)):
        c = A(np.sin(a) * 0.178, 0.905, -np.cos(a) * 0.142); t = rot('y', -a); d.append(join(0.004, box(q, c, (w, 0.044, 0.023), 0.01, t), box(q, c + [0, 0.028, 0], (w + 0.003, 0.018, 0.027), 0.007, t)))
    for x in (-0.055, 0, 0.055): d.append(join(0.004, box(p, (x, 1.02, -0.139), (0.023, 0.05, 0.018), 0.008, rot('x', 0.1)), box(p, (x, 1.056, -0.139), (0.025, 0.014, 0.021), 0.006, rot('x', 0.1))))
    return np.min(d, 0)


def knee_pad(p):
    q = mirror(p) - KNEE
    d = keep(ball(q, (0, 0.012, -0.024), (0.068, 0.09, 0.068)), q[:, 2] + 0.03, 0.008)
    return cut(d, np.abs(np.abs(q[:, 1] - 0.012) - 0.034) - 0.0028, 0.003)


def pads(p, k=1.0):
    q = mirror(p); c = SH + A(0.016, 0.006, 0); t = rot('z', 0.55); u = (q - c) @ t
    d = np.maximum(ball(u, (0, 0, 0), (0.07 * k, 0.088 * k, 0.086 * k)), -ball(u, (0, 0, 0), (0.06 * k, 0.078 * k, 0.076 * k)))
    d = np.maximum(d, -(u[:, 0] + 0.012)); d = np.maximum(d, -(u[:, 1] + 0.062 * k))
    return cut(d, np.abs(u[:, 1] + 0.02) - 0.003, 0.003) if k > 1 else d


# The skull: an ellipsoid inside the ball that counts as a head shot.
S = lambda p: p - SKULL
def dome(p, g=0.0): s = S(p); return join(0.03, ball(s, (0, 0.012, 0.004), (0.118, 0.137, 0.136)), ball(s, (0, -0.05, -0.022), (0.092, 0.092, 0.105))) - g
def helmet(p):
    s = S(p); q = np.abs(s[:, 0])
    d = join(0.004, dome(p), keep(dome(p, 0.007), np.maximum(q - 0.034, 0.066 - s[:, 1]), 0.006),  # crown plate, nape, brow
             keep(dome(p, 0.006), np.maximum(np.abs(s[:, 1] + 0.045) - 0.034, 0.045 - s[:, 2]), 0.006), keep(dome(p, 0.009), np.maximum(np.abs(s[:, 1] - 0.055) - 0.008, s[:, 2] + 0.01), 0.004))
    return np.maximum(cut(d, np.maximum(s[:, 2] - 0.03, s[:, 1] + 0.036), 0.006), -0.142 - s[:, 1])
def visor(p, h=0.043, y=0.0):
    s = S(p); return keep(keep(np.maximum(dome(p, 0.004), -dome(p, -0.006)), np.maximum(np.abs(s[:, 1] - y) - h, np.abs(s[:, 0]) - 0.094), 0.005), s[:, 2] + 0.03, 0.004)
def slit(p, h=0.009, y=0.004, w=0.074):
    s = S(p); return np.maximum(np.maximum(np.maximum(dome(p, 0.0062), -dome(p, -0.004)), np.maximum(np.abs(s[:, 1] - y - np.abs(s[:, 0]) * 0.12) - h, np.abs(s[:, 0]) - w)), s[:, 2] + 0.03)
def jaw(p):
    s = S(p); d = join(0.014, ball(s, (0, -0.088, -0.062), (0.062, 0.046, 0.066)), box(s, (0, -0.088, -0.118), (0.026, 0.024, 0.014), 0.011)); q = mirror(s)
    d = join(0.008, d, cone(q, (0.05, -0.085, -0.075), (0.098, -0.035, 0.0), 0.017, 0.015))
    for i in range(3): d = cut(d, box(s, (0, -0.079 - i * 0.0095, -0.134), (0.017, 0.0021, 0.01), 0.001), 0.002)
    return np.maximum(d, -0.137 - s[:, 1])
def ears(p):
    q = mirror(S(p)); d = np.maximum(np.linalg.norm(q[:, 1:] - [-0.012, 0.012], axis=1) - 0.036, np.abs(q[:, 0] - 0.118) - 0.014); return cut(d, np.abs(np.linalg.norm(q[:, 1:] - [-0.012, 0.012], axis=1) - 0.022) - 0.002 + np.where(q[:, 0] > 0.128, 0, 1), 0.002)
def neck(p): return cone(p, (0, 1.29, 0.008), (0, 1.41, 0.002), 0.057, 0.055)


def hood(p):
    s = S(p); outer = join(0.04, ball(s, (0, 0.012, 0.022), (0.137, 0.14, 0.142)), ball(s, (0, -0.105, 0.03), (0.135, 0.075, 0.115)), cone(s, (0, 0.08, 0.1), (0, 0.03, 0.15), 0.05, 0.02))
    inner = join(0.04, ball(s, (0, 0.004, 0.012), (0.123, 0.128, 0.133)), ball(s, (0, -0.105, 0.02), (0.118, 0.07, 0.1)))
    d = cut(np.maximum(outer, -inner), np.maximum(np.linalg.norm((s - [0, -0.028, -0.13]) * [1.05, 0.8, 0.5], axis=1) - 0.104, s[:, 2] + 0.015), 0.008)
    return d + 0.0032 * np.sin(s[:, 1] * 62 + 2 * np.sin(s[:, 0] * 22)) * np.clip((s[:, 2] + 0.05) * 9, 0, 1)


def sheet(top, bottom, w0, w1, flare, rows=9, cols=9, thick=0.007, wave=0.0, split=0.0):
    """Hanging cloth in the frame of the tail bone, built flat and bent: returns bind-pose corners."""
    g = []
    for side in (1, -1):
        for r in range(rows):
            for c in range(cols):
                v, u = r / (rows - 1), c / (cols - 1) * 2 - 1; w = w0 + (w1 - w0) * v
                g.append((u * w, top + (bottom - top) * v - split * v * (1 - abs(u)) * -1, flare * v + (1 - u * u) * 0.05 + wave * np.sin(u * 7 + v * 2) * v + side * thick / 2))
    P = A(*g); F = []; n = rows * cols; at = lambda s, r, c: (0 if s else n) + r * cols + c
    for r in range(rows - 1):
        for c in range(cols - 1):
            F += [(at(1, r, c), at(1, r + 1, c), at(1, r, c + 1)), (at(1, r, c + 1), at(1, r + 1, c), at(1, r + 1, c + 1)), (at(0, r, c), at(0, r, c + 1), at(0, r + 1, c)), (at(0, r, c + 1), at(0, r + 1, c + 1), at(0, r + 1, c))]
    rim = [(0, c) for c in range(cols)] + [(r, cols - 1) for r in range(1, rows)] + [(rows - 1, c) for c in range(cols - 2, -1, -1)] + [(r, 0) for r in range(rows - 2, 0, -1)]
    for (r, c), (r2, c2) in zip(rim, rim[1:] + rim[:1]): F += [(at(1, r, c), at(1, r2, c2), at(0, r, c)), (at(1, r2, c2), at(0, r2, c2), at(0, r, c))]
    F = np.array(F); N = np.zeros_like(P); fn = np.cross(P[F[:, 1]] - P[F[:, 0]], P[F[:, 2]] - P[F[:, 0]])
    for k in range(3): np.add.at(N, F[:, k], fn)
    N /= np.linalg.norm(N, axis=1, keepdims=True) + 1e-12
    if (N[:n, 2] < 0).mean() > 0.5: F, N = F[:, ::-1], -N
    return P, F, N


def agent(i, k):
    """k scales the triangle budget."""
    g = Model(); T = lambda n: int(n * k); both = lambda lo, hi: ((-hi[0], *lo), hi)
    limb = lambda left: (lambda P: np.where(P[:, 0] > 0, left + 1, left))
    g.sdf(jacket, (-0.5, 0.74, -0.2), (0.5, 1.42, 0.2), 'team' if i != 1 else 'dark', T(1500))
    g.sdf(trousers, (-0.26, 0.14, -0.17), (0.26, 0.98, 0.17), 'cloth', T(1150))
    g.sdf(boot, (-0.17, -0.02, -0.18), (0.17, 0.3, 0.1), 'boot', T(560), 0.006)
    g.sdf(sole, (-0.17, -0.04, -0.19), (0.17, 0.02, 0.1), 'dark', T(130), 0.006, limb(FOOT))
    g.sdf(fist, (-0.55, 0.62, -0.1), (0.55, 0.92, 0.1), 'glove', T(620), 0.005, limb(FORE))
    g.sdf(vest, (-0.24, 0.94, -0.2), (0.24, 1.29, 0.2), 'armour' if i != 0 else 'pale', T(560), 0.007, CHEST)
    g.sdf(straps, (-0.2, 1.15, -0.2), (0.2, 1.4, 0.2), 'dark', T(300), 0.006, CHEST)
    g.sdf(webbing, (-0.12, 1.02, -0.18), (0.12, 1.22, -0.1), 'dark', T(90), 0.004, CHEST)
    g.sdf(belt, (-0.24, 0.9, -0.2), (0.24, 0.97, 0.2), 'dark', T(150), 0.007, PELVIS)
    g.sdf(pouches, (-0.27, 0.84, -0.21), (0.27, 1.09, 0.21), 'cloth', T(460), 0.006, lambda P: np.where(P[:, 1] > 0.96, CHEST, PELVIS))
    g.sdf(knee_pad, (-0.18, 0.32, -0.1), (0.18, 0.54, 0.02), 'pale', T(200), 0.006, limb(SHIN))
    g.sdf(neck, (-0.07, 1.22, -0.07), (0.07, 1.48, 0.08), 'dark', T(60), 0.01, CHEST)
    if i != 1: g.sdf(lambda p: pads(p, 1.28 if i == 2 else 1), (-0.32, 1.1, -0.13), (0.32, 1.38, 0.13), 'pale', T(260 if i != 2 else 340), 0.006, limb(UPPER))
    head = lambda f, mat, n, step=0.005, r=0.2: g.sdf(f, tuple(SKULL - r), tuple(SKULL + r), mat, T(n), step, HEAD)
    head(helmet, 'team' if i != 1 else 'dark', 620)
    head(lambda p: np.maximum(np.maximum(dome(p, -0.005), -0.142 - S(p)[:, 1]), S(p)[:, 1] - 0.01), 'dark', 200)  # balaclava
    head(jaw, 'pale' if i in (0, 2) else 'armour', 300, 0.004)
    if i == 0:  # Comet: a runner. Narrow bright visor, swept fins, a short scarf.
        head(visor, 'visor', 150); head(lambda p: slit(p, 0.0105, 0.0), 'glow', 90, 0.004); head(ears, 'dark', 130)
        def fin(p): q = mirror(S(p)); return np.maximum(np.maximum(cone(q, (0.1, 0.02, 0.0), (0.07, 0.1, 0.155), 0.036, 0.004), np.abs(q[:, 0] - 0.112 + np.maximum(q[:, 2], 0) * 0.27) - 0.005), -dome(p, 0))
        head(fin, 'pale', 130); head(lambda p: np.maximum(np.maximum(dome(p, 0.008), -dome(p, -0.004)), np.maximum(np.abs(S(p)[:, 0]) - 0.011, -(S(p)[:, 1] - 0.05))), 'glow', 90)
        g.sdf(lambda p: join(0.02, *(ball(p, (0, 1.325 + 0.012 * j, 0.004), (0.093 - j * 0.004, 0.02, 0.088)) for j in range(3))) + 0.003 * np.sin(p[:, 0] * 90 + p[:, 1] * 160), (-0.13, 1.28, -0.12), (0.13, 1.4, 0.13), 'glow', T(200), 0.006, CHEST)
        P, F, N = sheet(1.33, 1.02, 0.05, 0.075, 0.03, 8, 5, 0.006, 0.012); P = P + A(0.03, 0, 0.12); g.add(P, F, N, 'glow', np.full((len(P), 2), TAIL))
    elif i == 1:  # Umbra: hood, mask and a long split coat.
        head(hood, 'cloth', 620, 0.006); head(visor, 'visor', 150)
        for y in (-0.017, 0.013): head(lambda p, y=y: slit(p, 0.0055, y, 0.062), 'glow', 70, 0.004)
        g.sdf(lambda p: np.maximum(np.maximum(join(0.03, over(p, 0.014), cone(mirror(p), SH - ARM * 0.0, SH + ARM * 0.07, 0.085, 0.092)), -join(0.03, over(p, 0.0), cone(mirror(p), SH, SH + ARM * 0.14, 0.076, 0.08))), np.maximum(1.17 - p[:, 1] - np.abs(p[:, 0]) * 0.1, p[:, 1] - 1.33)), (-0.33, 1.1, -0.2), (0.33, 1.36, 0.2), 'team', T(420), 0.007, CHEST)
        for s in (1, -1):
            P, F, N = sheet(0.94, 0.30, 0.092, 0.135, 0.09, 12, 6, 0.007, 0.012); P = P * A(1, 1, 1) + A(0.1 * s, 0, 0.09); g.add(P, F, N, np.where(P[:, 1] < 0.335, M['glow'], M['team']), np.full((len(P), 2), TAIL))
    elif i == 2:  # Beacon: a rescuer. Heavy plates, lamp on the brow, a pack with a light.
        head(lambda p: visor(p, 0.036), 'visor', 150); head(lambda p: slit(p, 0.016, 0.0, 0.066), 'glow', 90, 0.004); head(ears, 'pale', 130)
        head(lambda p: keep(np.maximum(dome(p, 0.012), -dome(p, -0.002)), np.maximum(np.abs(S(p)[:, 1] - 0.065) - 0.017, -0.05 + S(p)[:, 2]), 0.004), 'pale', 200)
        head(lambda p: np.maximum(np.linalg.norm(S(p)[:, :2] - [0, 0.09], axis=1) - 0.021, np.abs(S(p)[:, 2] + 0.118) - 0.02), 'dark', 70, 0.004); head(lambda p: np.maximum(np.linalg.norm(S(p)[:, :2] - [0, 0.09], axis=1) - 0.0155, np.abs(S(p)[:, 2] + 0.121) - 0.0195), 'glow', 50, 0.004)
        def pack(p): d = box(p, (0, 1.12, 0.185), (0.125, 0.145, 0.062), 0.028); d = join(0.006, d, box(p, (0, 1.045, 0.245), (0.09, 0.055, 0.022), 0.012), cone(mirror(p), (0.142, 1.0, 0.18), (0.142, 1.18, 0.18), 0.027, 0.027)); return cut(d, np.abs(p[:, 1] - 1.2) - 0.003, 0.003)
        g.sdf(pack, (-0.2, 0.93, 0.1), (0.2, 1.3, 0.29), 'pale', T(420), 0.007, CHEST)
        g.sdf(lambda p: np.maximum(np.linalg.norm(p[:, :2] - [0, 1.165], axis=1) - 0.034, np.abs(p[:, 2] - 0.247) - 0.008), (-0.06, 1.1, 0.22), (0.06, 1.23, 0.27), 'glow', T(70), 0.005, CHEST)
    else:  # Lance: a scout. Open goggles, aerial, a spear case and a cape over one shoulder.
        head(lambda p: visor(p, 0.034, 0.004), 'visor', 150); head(ears, 'dark', 130)
        for s in (-1, 1): head(lambda p, s=s: np.maximum(np.abs(np.linalg.norm((S(p)[:, :2] - [0.04 * s, 0.004]) * [0.9, 1.25], axis=1) - 0.03) - 0.0035, np.maximum(np.maximum(dome(p, 0.009), -dome(p, -0.004)), S(p)[:, 2] + 0.03)), 'glow', 90, 0.0035)
        head(lambda p: cone(S(p), (0.118, 0.02, 0.03), (0.112, 0.19, 0.075), 0.0042, 0.002), 'dark', 40, 0.004, 0.24)
        a, b = A(-0.13, 1.34, 0.17), A(0.15, 0.9, 0.17)
        g.sdf(lambda p: join(0.004, cone(p, a, b, 0.032, 0.032), *(cone(p, a + (b - a) * t, a + (b - a) * (t + 0.03), 0.037, 0.037) for t in (0.1, 0.5, 0.9))), (-0.2, 0.84, 0.1), (0.22, 1.42, 0.24), 'dark', T(200), 0.007, CHEST); g.sdf(lambda p: cone(p, a - (b - a) * 0.12, a, 0.006, 0.02), (-0.2, 1.3, 0.12), (-0.09, 1.44, 0.22), 'glow', T(50), 0.005, CHEST)
        def cape(p): d = np.maximum(join(0.03, over(p, 0.018), cone(p, SH * [-1, 1, 1], SH * [-1, 1, 1] + ARM * [-0.17, 0.17, 0], 0.094, 0.106)), -join(0.03, over(p, 0.0), cone(p, SH * [-1, 1, 1], SH * [-1, 1, 1] + ARM * [-0.25, 0.25, 0], 0.078, 0.09))); return np.maximum(np.maximum(d, p[:, 0] - 0.05 - (p[:, 1] - 1.2) * 0.6), 1.08 - p[:, 1] - p[:, 0] * 0.12) + 0.0025 * np.sin(p[:, 0] * 70 + p[:, 2] * 40)
        g.sdf(cape, (-0.36, 1.0, -0.2), (0.14, 1.36, 0.2), 'cloth', T(480), 0.006, CHEST)
    return g.done()


# --- first-person arms -------------------------------------------------------------------------------


def arm():
    """The right hand, closed on a grip. The origin is the middle of the palm. The left is its mirror image."""
    g = Model(); wrist, elbow = A(0.036, -0.032, 0.062), A(0.17, -0.26, 0.37); d0 = (elbow - wrist) / np.linalg.norm(elbow - wrist)
    def hand(p):
        d = join(0.016, cone(p, (0.02, -0.016, 0.016), (0.021, -0.004, -0.026), 0.0255, 0.0225), cone(p, (0.02, -0.012, 0.012), wrist, 0.0255, 0.0265))
        for i in range(4):
            z = 0.024 - i * 0.0185; r = (0.0088, 0.0098, 0.0101, 0.0096)[i]; a, b, c, e = (0.026, 0.004, z), (0.012, -0.03, z - 0.003), (-0.017, -0.031, z - 0.005), (-0.029, -0.008, z - 0.005)
            d = join(0.0045, d, cone(p, a, b, r * 1.14, r * 1.06), cone(p, b, c, r * 1.05, r), cone(p, c, e, r, r * 0.88), ball(p, b, r * 1.17))
        d = join(0.006, d, cone(p, (0.02, 0.012, 0.014), (0.012, 0.031, -0.012), 0.0135, 0.0115), cone(p, (0.012, 0.031, -0.012), (-0.003, 0.035, -0.038), 0.0112, 0.0095))
        return d + folds(p, wrist, d0, 0.03, 0.0014, 420)
    g.sdf(hand, (-0.05, -0.08, -0.07), (0.09, 0.06, 0.11), 'glove', 2200, 0.0025, 0)
    t = rot('z', -0.5)
    g.sdf(lambda p: join(0.003, box(p, (0.0465, 0.002, 0.0), (0.0055, 0.0125, 0.03), 0.004, t), *(ball(p, (0.0405, 0.012 - 0.002 * abs(i - 1.5), 0.024 - i * 0.0185), (0.008, 0.0078, 0.0076)) for i in range(4))), (0.02, -0.03, -0.05), (0.07, 0.04, 0.05), 'dark', 420, 0.0025, 0)
    up = A(0.5, 0.72, -0.2); up = up - d0 * (up @ d0); up /= np.linalg.norm(up)
    band = lambda s0, s1, r: (lambda p: np.maximum(cone(p, wrist, elbow, 0.03, 0.055) - r, np.abs((p - wrist) @ d0 - (s0 + s1) / 2) - (s1 - s0) / 2))
    g.sdf(band(0.0, 0.026, 0.0045), (0.0, -0.1, 0.02), (0.13, 0.04, 0.14), 'glow', 220, 0.003, 0)
    g.sdf(lambda p: np.maximum(cone(p, wrist, elbow, 0.033, 0.062) + folds(p, wrist + d0 * 0.07, d0, 0.06, 0.0034, 150) + folds(p, wrist + d0 * 0.2, d0, 0.09, 0.005, 95) + folds(p, wrist + d0 * 0.34, d0, 0.09, 0.005, 95), 0.03 - (p - wrist) @ d0), (0.0, -0.36, 0.04), (0.27, 0.03, 0.46), 'sleeve', 1500, 0.005, 0)
    g.sdf(lambda p: cut(np.maximum(cone(p, wrist, elbow, 0.041, 0.066), np.maximum(np.abs((p - wrist) @ d0 - 0.17) - 0.075, -((p - wrist) @ up - 0.016))), np.abs((p - wrist) @ d0 - 0.17) - 0.002, 0.002), (0.02, -0.25, 0.08), (0.24, 0.06, 0.36), 'pale', 320, 0.004, 0)
    return g.done()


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
    if job == 'arm': return [('arm', shade(arm(), 0.05))]
    if job < 8: return [(f"agent{job // 2}{'-low' if job % 2 else ''}", shade(agent(job // 2, 0.42 if job % 2 else 1), 0.16))]
    return [(f'gun{job - 8}-{k}', shade(q, 0.03)) for k, q in (rifle, pistol, smg, shotgun, sniper)[job - 8]().items()]


JOBS = ['arm', *range(13)]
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
