"""Turn Poly Haven (CC0) surfaces into the game's map textures.

Each colour is divided by its own average, so that a surface's tint comes from mapgeo.ts and the
picture only adds variation. The second file holds the normal map in red and green, roughness in blue.

Usage: python3 scripts/make-textures.py <folder with <name>_{diff,nor_gl,rough}_1k.jpg>
Source: https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/<name>/<name>_diff_1k.jpg
"""
import sys
from pathlib import Path

import numpy as np
from PIL import Image

LAYERS = [  # name in mapgeo.ts, source, how much of its own hue and contrast to keep
    ('floor', 'large_floor_tiles_02', 0.35, 0.9), ('block', 'sandstone_blocks_08', 0.7, 1.25), ('plaster', 'painted_plaster_wall', 0.5, 1.1),
    ('wood', 'oak_wood_planks', 0.7, 1.2), ('metal', 'blue_metal_plate', 0.1, 0.55), ('rough', 'sandstone_blocks_05', 0.5, 0.75), ('site', 'rectangular_paving', 0.8, 1.2),
]
src, out = Path(sys.argv[1]), Path(__file__).parent.parent / 'src/client/tex'
for old in out.glob('*.webp'):
    old.unlink()
for name, source, hue, contrast in LAYERS:
    a = (np.asarray(Image.open(src / f'{source}_diff_1k.jpg').convert('RGB'), np.float32) / 255) ** 2.2
    a = a / a.mean((0, 1)); grey = a.mean(-1, keepdims=True)
    a = np.clip(grey + (a - grey) * hue, 0.02, None) ** contrast
    a = a / a.mean((0, 1)) * 0.4  # the shader multiplies by 2.5
    Image.fromarray((np.clip(a, 0, 1) ** (1 / 2.2) * 255 + 0.5).astype(np.uint8)).save(out / f'{name}.webp', quality=78, method=6)
    n = np.asarray(Image.open(src / f'{source}_nor_gl_1k.jpg').convert('RGB')).copy()
    n[..., 2] = np.asarray(Image.open(src / f'{source}_rough_1k.jpg').convert('L'))
    Image.fromarray(n).save(out / f'{name}-n.webp', quality=74, method=6)
    print(name, [(out / f).stat().st_size // 1024 for f in (f'{name}.webp', f'{name}-n.webp')], 'rough', n[..., 2].mean().round())
