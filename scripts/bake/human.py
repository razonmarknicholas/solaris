"""A real human body from the MakeHuman base mesh (CC0), shaped by targets and put in the game's rest pose.

The data comes from `pip download --no-deps anny` (unzip it); pass the folder anny/data/mpfb2.
"""
import gzip
import json
from pathlib import Path

import numpy as np

A = lambda *v: np.array(v, float)
# The game's rest pose. src/client/body.ts holds the same numbers.
HIPS, NECK, HEAD = A(0, 0.86, 0), A(0, 1.35, 0.022), A(0, 1.5, 0)
SHOULDER, ARM, UPPER, FORE = A(0.16, 1.275, 0.012), A(0.5, -0.8660254, 0), 0.25, 0.23
HIP, KNEE, ANKLE, TOE = A(0.09, 0.83, 0), A(0.09, 0.45, 0), A(0.09, 0.07, 0.01), A(0.1, 0.012, -0.12)
PELVIS_B, CHEST_B, HEAD_B, TAIL_B, UPPER_B, FORE_B, THIGH_B, SHIN_B, FOOT_B = 0, 1, 2, 3, 4, 6, 8, 10, 12
FINGERS = ('thumb', 'index', 'middle', 'ring', 'pinky')
# Finger joints, both hands: column k of the finger weights. The last column is everything else.
KNUCKLES = [f'{name}_0{i}_{s}' for s in 'lr' for name in FINGERS for i in (1, 2, 3)]
GRIP = dict(curl=(0.75, 0.95, 0.6), thumb=0.5)


class Base:
    def __init__(self, root):
        self.root = Path(root); V, T, F, FT, G, g = [], [], [], [], [], ''
        for line in (self.root / '3dobjs/base.obj').read_text().splitlines():
            w = line.split()
            if not w: continue
            if w[0] == 'v': V.append([float(x) for x in w[1:4]])
            elif w[0] == 'vt': T.append([float(x) for x in w[1:3]])
            elif w[0] == 'g': g = w[1]
            elif w[0] == 'f': c = [x.split('/') for x in w[1:5]]; F.append([int(x[0]) - 1 for x in c]); FT.append([int(x[1]) - 1 for x in c]); G.append(g)
        self.V, self.T, self.F, self.FT, self.G = np.array(V), np.array(T), np.array(F), np.array(FT), np.array(G)
        self.groups = json.loads((self.root / 'mesh_metadata/basemesh_vertex_groups.json').read_text())
        rig = json.loads((self.root / 'rigs/standard/weights.game_engine.json').read_text()); rig = rig.get('weights', rig)
        self.W = {k: np.array([[a, b] for a, b in v]) for k, v in rig.items() if v}

    def target(self, name):
        d = np.zeros_like(self.V)
        for line in gzip.open(self.root / f'targets/{name}.target.gz', 'rt'):
            w = line.split()
            if len(w) == 4 and w[0][0] != '#': d[int(w[0])] = [float(x) for x in w[1:]]
        return d

    def shape(self, sex, race, muscle=0.5, weight=0.5, extra={}):
        """race: {'asian': .5, ...}; muscle and weight from 0 to 1; extra: {'nose/nose-hump-incr': .4}, both sides at once with l- names."""
        v = self.V.copy()
        for r, k in race.items(): v += k * self.target(f'macrodetails/{r}-{sex}-young')
        def ends(x, lo): return [(lo + '%s', max(0, 1 - 2 * x)), ('average%s', 1 - abs(2 * x - 1)), ('max%s', max(0, 2 * x - 1))]
        for m, a in ends(muscle, 'min'):
            for w, b in ends(weight, 'min'):
                if a * b > 0: v += a * b * self.target(f"macrodetails/universal-{sex}-young-{m % 'muscle'}-{w % 'weight'}")
        for n, k in extra.items():
            for q in ([n, n.replace('/l-', '/r-')] if '/l-' in n else [n]): v += k * self.target(q)
        return v

    def joint(self, v, name): a, b = self.groups[f'joint-{name}'][0]; return v[a:b + 1].mean(0)


def frame(y, z):
    y = y / np.linalg.norm(y); z = z - y * (z @ y); z /= np.linalg.norm(z); return np.column_stack([np.cross(y, z), y, z])


def turn(axis, a):
    k = axis / np.linalg.norm(axis); K = A([0, -k[2], k[1]], [k[2], 0, -k[0]], [-k[1], k[0], 0]); return np.eye(3) + np.sin(a) * K + (1 - np.cos(a)) * K @ K


def rest(base, v, curl=(0.0, 0.0, 0.0), thumb=0.0, head_scale=1.0):
    """Move a shaped body into the rest pose, hands open. Returns corners in metres, facing -z, weights over the game's 14 bones,
    and the finger joints: weights over KNUCKLES, and for each knuckle where it turns, about what, and how far to grip."""
    v = v * A(-0.1, 0.1, -0.1); J = lambda n: base.joint(v, n); n = len(v)
    # The base stands with its own idea of height; everything is set from joints, so only thickness keeps this scale.
    size = (HEAD[1] - ANKLE[1]) / (0.5 * (J('l-eye') + J('r-eye'))[1] - J('l-ankle')[1])
    v *= size
    maps, bones, joints = {}, {}, {}
    def limb(a, b, A0, B0, z0, z1, thick=1.0):
        d0, d1 = b - a, B0 - A0; s = np.diag([thick, np.linalg.norm(d1) / np.linalg.norm(d0), thick]); M = frame(d1, z1) @ s @ frame(d0, z0).T
        return lambda p: (p - a) @ M.T + A0, M
    back = A(0, 0, 1.0)
    pel, nk, eyes = J('pelvis'), J('neck'), 0.5 * (J('l-eye') + J('r-eye'))
    maps['pelvis'] = limb(0.5 * (J('l-upper-leg') + J('r-upper-leg')), nk, A(0, HIP[1], 0.005), NECK, back, back); maps['chest'] = maps['pelvis']
    hs = head_scale; maps['head'] = (lambda p: (p - eyes) * hs + A(0, HEAD[1] - 0.004, -0.088), np.eye(3) * hs)
    for s, k in (('l', 0), ('r', 1)):
        m = A(-1 if s == 'l' else 1, 1, 1); q = lambda c: c * m
        sh, el, ha, hip, kn, an, toe = J(f'{s}-shoulder'), J(f'{s}-elbow'), J(f'{s}-hand'), J(f'{s}-upper-leg'), J(f'{s}-knee'), J(f'{s}-ankle'), J(f'{s}-foot-1')
        e1, h1 = q(SHOULDER + ARM * UPPER), q(SHOULDER + ARM * (UPPER + FORE))
        maps[f'upperarm_{s}'] = limb(sh, el, q(SHOULDER), e1, back, back); maps[f'lowerarm_{s}'] = limb(el, ha, e1, h1, back, back)
        maps[f'thigh_{s}'] = limb(hip, kn, q(HIP), q(KNEE), back, back); maps[f'calf_{s}'] = limb(kn, an, q(KNEE), q(ANKLE), back, back)
        maps[f'foot_{s}'] = limb(an, toe, q(ANKLE), q(TOE), A(0, 1, 0), A(0, 1, 0))
        # Hand: follows the forearm, palm turned to the body, then each finger curls about its own knuckles.
        k2, k5 = J(f'{s}-finger-2-1'), J(f'{s}-finger-5-1'); along = 0.5 * (k2 + k5) - ha; across = k2 - k5
        to = frame(ARM * m, A(0, 0, -1.0)); fr = frame(along, across); H = to @ fr.T; hand = lambda p, H=H, ha=ha, h1=h1: (p - ha) @ H.T + h1
        maps[f'hand_{s}'] = (hand, H); palm = np.cross(ARM * m, A(0, 0, -1.0)); palm *= -np.sign(palm[0]) * m[0]  # towards the body
        for f, name in enumerate(('thumb', 'index', 'middle', 'ring', 'pinky'), 1):
            state = None
            for i in (1, 2, 3):
                p0, p1 = hand(J(f'{s}-finger-{f}-{i}')), hand(J(f'{s}-finger-{f}-{i + 1}')); d = p1 - p0
                ax = np.cross(d, palm); a = curl[i - 1] if f > 1 else thumb * (0.35, 0.8, 0.9)[i - 1]
                if f == 1: ax = np.cross(d, palm * 0.75 + ARM * m * 0.0 + A(0, 0, 0.6))
                grip = GRIP['curl'][i - 1] if f > 1 else GRIP['thumb'] * (0.35, 0.8, 0.9)[i - 1]
                joints[f'{name}_0{i}_{s}'] = (p0.copy(), ax / np.linalg.norm(ax), grip)
                R = turn(ax, a)
                # Compose: earlier joints move this one, so the new turn acts first, in the open hand's own space.
                M_old, t_old = (np.eye(3), np.zeros(3)) if i == 1 else state
                M_new, t_new = M_old @ R, M_old @ (p0 - R @ p0) + t_old; state = (M_new, t_new)
                maps[f'{name}_0{i}_{s}'] = ((lambda p, M=M_new, t=t_new, hand=hand: hand(p) @ M.T + t), M_new @ H)
    alias = {'spine_01': 'pelvis', 'spine_02': 'chest', 'spine_03': 'chest', 'neck_01': 'neck', 'clavicle_l': 'chest', 'clavicle_r': 'chest', 'ball_l': 'foot_l', 'ball_r': 'foot_r', 'Root': 'pelvis'}
    maps['neck'] = (lambda p: 0.5 * maps['chest'][0](p) + 0.5 * maps['head'][0](p), np.eye(3))
    out, total, W, Wf = np.zeros_like(v), np.zeros(n), np.zeros((n, 14)), np.zeros((n, len(KNUCKLES) + 1))
    for b, iw in base.W.items():
        i, w = iw[:, 0].astype(int), iw[:, 1]; key = alias.get(b, b)
        if key not in maps: raise SystemExit(f'no map for {b}')
        out[i] += maps[key][0](v[i]) * w[:, None]; total[i] += w
        side = 1 if b.endswith('_r') else 0
        g = {'pelvis': PELVIS_B, 'chest': CHEST_B, 'neck': CHEST_B, 'head': HEAD_B}.get(key)
        if g is None: g = (UPPER_B if 'upperarm' in b else THIGH_B if 'thigh' in b else SHIN_B if 'calf' in b else FOOT_B if 'foot' in b or 'ball' in b else FORE_B) + side
        Wf[i, KNUCKLES.index(key) if key in KNUCKLES else -1] += w
        if b == 'neck_01': W[i, HEAD_B] += w * 0.35; W[i, CHEST_B] += w * 0.65
        else: W[i, g] += w
    miss = total < 1e-4; out[miss] = maps['head'][0](v[miss]); W[miss, HEAD_B] = 1; Wf[miss, -1] = 1; total[miss] = 1
    out /= total[:, None]; W /= W.sum(1, keepdims=True); Wf /= Wf.sum(1, keepdims=True)
    return out, W, size, Wf, joints


def bend(P, Wf, joints, amount, N=None, only=None):
    """Curl fingers: amount 1 is the grip. Each knuckle turns everything past it; corners blend their two strongest knuckles.
    only: 'l' or 'r' to bend one hand. Returns new corners (and normals)."""
    T = {}
    for k in KNUCKLES:
        name, i, s = k[:-5], int(k[-3]), k[-1]
        p0, ax, grip = joints[k]; R = turn(ax, grip * amount if only in (None, s) else 0.0)
        Mp, tp = (np.eye(3), np.zeros(3)) if i == 1 else T[f'{name}_0{i - 1}_{s}']
        # Earlier knuckles carry this one: turn about where this knuckle is now.
        q = Mp @ p0 + tp; T[k] = (R @ Mp, R @ (tp - q) + q)
    T['rest'] = (np.eye(3), np.zeros(3))
    names = KNUCKLES + ['rest']
    outP = np.zeros_like(P); outN = None if N is None else np.zeros_like(N)
    for c, k in enumerate(names):
        w = Wf[:, c]; s = w > 0
        if not s.any(): continue
        M, t = T[k]; outP[s] += (P[s] @ M.T + t) * w[s, None]
        if N is not None: outN[s] += (N[s] @ M.T) * w[s, None]
    if N is not None: outN /= np.linalg.norm(outN, axis=1, keepdims=True) + 1e-12
    return outP if N is None else (outP, outN)
