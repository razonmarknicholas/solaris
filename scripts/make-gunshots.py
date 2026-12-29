"""Cut single gunshots out of The Free Firearm Sound Library (CC0) and shrink them for the game.

Usage: python3 scripts/make-gunshots.py <extracted "Prepared SFX Library" folder>
Source: https://opengameart.org/content/the-free-firearm-sound-library  (needs ffmpeg)
"""
import subprocess
import sys
from pathlib import Path

import numpy as np

RATE = 44100
CUTS = [  # name, recording, about when it fires, seconds kept
    ('rifle1', 'AK-47/C_28P', 0.61, 0.55), ('rifle2', 'AK-47/C_28P', 3.25, 0.55),
    ('pistol1', '1911/A_42P', 0.94, 0.5), ('pistol2', '1911/A_42P', 5.0, 0.5),
    ('smg1', 'Carl Gustav M45/G_31P', 0.31, 0.38), ('smg2', 'Carl Gustav M45/G_31P', 3.5, 0.38),
    ('shotgun1', 'Mossberg/N_30P', 1.7, 0.8), ('shotgun2', 'Mossberg/N_30P', 4.96, 0.8),
    ('sniper1', 'Mosin Nagant/M_26P', 1.14, 1.3), ('sniper2', 'Mosin Nagant/M_26P', 6.1, 1.3),
]
src, out = Path(sys.argv[1]), Path(__file__).parent.parent / 'src/client/sfx'
for name, file, at, keep in CUTS:
    raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', src / f'{file}.wav', '-ac', '1', '-ar', str(RATE), '-f', 'f32le', '-'], capture_output=True, check=True).stdout
    a = np.frombuffer(raw, np.float32)
    near = a[int((at - 0.03) * RATE):int((at + 0.05) * RATE)]
    start = int((at - 0.03) * RATE) + int(np.argmax(np.abs(near) > 0.12 * np.abs(near).max())) - 20
    cut = a[start:start + int(keep * RATE)].copy()
    t = np.arange(len(cut)) / RATE
    cut *= np.minimum(1, (keep - t) / (keep * 0.6)) ** 2  # out before the next shot can pile up
    cut = np.tanh(cut / np.abs(cut).max() * 2.2)  # tame the first spike so the body is as loud as it felt
    print(name, 'rms of first 100 ms', round(float(np.sqrt((cut[:4410] ** 2).mean())), 2))
    cut *= 0.9 / np.abs(cut).max()
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 'f32le', '-ar', str(RATE), '-ac', '1', '-i', '-', '-map_metadata', '-1', '-b:a', '80k', out / f'{name}.mp3'], input=cut.astype(np.float32).tobytes(), check=True)
