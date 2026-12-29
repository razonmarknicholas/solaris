"""Turn Poly Haven (CC0) photos into small neutral detail maps.

The game multiplies these over baked vertex colours, so each one is grey, has a mean of
mid-grey, and has its large blotches removed so that tiling does not show.

Usage: python3 scripts/make-textures.py <folder with <name>_diff_1k.jpg renamed to <name>.jpg>
Source: https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/<name>/<name>_diff_1k.jpg
"""
import sys
from pathlib import Path

import numpy as np
from PIL import Image

LAYERS = [  # file name, source, contrast
    ('floor', 'large_grey_tiles', 21), ('wall', 'stone_block_wall', 19), ('plaster', 'plastered_wall_04', 7),
    ('wood', 'weathered_planks', 25), ('metal', 'blue_metal_plate', 13),
]
src, out = Path(sys.argv[1]), Path(__file__).parent.parent / 'src/client/tex'
for name, source, contrast in LAYERS:
    a = np.asarray(Image.open(src / f'{source}.jpg').convert('L').resize((512, 512), Image.LANCZOS), float)
    f = np.fft.fft2(a)
    fx, fy = np.meshgrid(np.fft.fftfreq(512) * 512, np.fft.fftfreq(512) * 512)
    a = np.real(np.fft.ifft2(f * (1 - 0.8 * np.exp(-(fx**2 + fy**2) / 4))))
    a = np.clip((a - a.mean()) / a.std(), -3.2, 3.2)
    Image.fromarray(np.uint8(np.clip(128 + a * contrast, 0, 255))).save(out / f'{name}.webp', quality=62, method=6)
