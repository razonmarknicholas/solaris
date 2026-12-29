"""Turn a Poly Haven (CC0) sky into the game's background and the baker's light source.

Usage: python3 scripts/bake/sky.py <sky_4k.hdr> <output folder for the baker>
Writes src/client/gen/sky.webp: the upper half, square-root coded over 0..3, turned so that the
brightest part is where our sun is. Our own eclipse is drawn over it by the shader.
"""
import json
import re
import sys
from pathlib import Path

import numpy as np
from PIL import Image

root = Path(__file__).parents[2]
SUN = np.array([float(x) for x in re.search(r'SUN_DIR: V3 = \[(.*?)\]', (root / 'src/client/mapgeo.ts').read_text())[1].split(',')])


def load(path):
    d = Path(path).read_bytes(); i = d.index(b'\n\n') + 2; j = d.index(b'\n', i)
    _, h, _, w = d[i:j].split(); h, w = int(h), int(w); o = np.zeros((h, 4, w), np.uint8); k = j + 1
    for y in range(h):
        k += 4
        for c in range(4):
            x = 0
            while x < w:
                n = d[k]; k += 1
                if n > 128: o[y, c, x:x + n - 128] = d[k]; k += 1; x += n - 128
                else: o[y, c, x:x + n] = np.frombuffer(d, np.uint8, n, k); k += n; x += n
    o = o.astype(np.float32)
    return (o[:, :3] * np.exp2(o[:, 3:4] - 136)).transpose(0, 2, 1)


def save(path, a):  # flat RGBE, no run-length coding
    m = a.max(-1); e = np.ceil(np.log2(np.maximum(m, 1e-9))); s = 256 / np.exp2(e)
    q = np.dstack([np.clip(a * s[..., None], 0, 255), np.where(m > 1e-9, e + 128, 0)]).astype(np.uint8)
    Path(path).write_bytes(b'#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y %d +X %d\n' % a.shape[:2] + q.tobytes())


a = load(sys.argv[1]); h, w = a.shape[:2]
lum = a.mean(-1); y, x = np.unravel_index(np.argmax(lum), lum.shape)
# Column of our sun when the shader reads u = atan2(z, x) / 2pi + 0.5.
want = (np.arctan2(SUN[2], SUN[0]) / (2 * np.pi) + 0.5) * w
a = np.roll(a, int(round(want - x)), 1)
up = a[:h // 2]; weight = np.sin((np.arange(h // 2) + 0.5) / h * np.pi)[:, None, None]
a = np.minimum(a, np.median(up.mean(-1)) * 6)  # the picture's own sun: our sun lamp replaces it
up = a[:h // 2]
a *= 0.62 / float((up.mean(-1, keepdims=True) * weight).mean() / weight.mean())
up = a[:h // 2]
print('sky mean', (up * weight).mean((0, 1)) / weight.mean(), 'sun row', y, 'of', h)
im = np.sqrt(np.clip(up / 3, 0, 1))
Image.fromarray((im * 255 + 0.5).astype(np.uint8)).resize((3072, 768), Image.LANCZOS).save(root / 'src/client/gen/sky.webp', quality=84, method=6)
# The baker gets a small copy whose ground half is a dull earth colour.
a[h // 2:] = [0.2, 0.15, 0.11]
s = w // 1024; small = a[:h // s * s, :w // s * s].reshape(h // s, s, w // s, s, 3).mean((1, 3))
out = Path(sys.argv[2]); save(out / 'sky.hdr', small)
# Blender reads u = 0.5 - atan2(y, x) / 2pi, with y = -z: the two layouts already agree.
(out / 'sky.json').write_text(json.dumps({'turn_blender': 0.0}))
