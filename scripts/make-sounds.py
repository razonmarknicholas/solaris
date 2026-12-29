"""Everything heard in Solaris that is not a gunshot near you: footsteps, gun handling, distant fire,
hit and kill sounds, and the interface. Recordings are CC0; the kill and hit sounds are made here.

Usage: python3 scripts/make-sounds.py <folder with the downloads below, unpacked> [<"Prepared SFX Library" folder>]
  Fantozzi-footsteps/      https://opengameart.org/content/fantozzis-footsteps-grasssand-stone  (CC0)
  100-CC0-SFX/             https://opengameart.org/content/100-cc0-sfx                          (CC0)
  kenney_interfaceSounds/  https://opengameart.org/content/interface-sounds  (Kenney, CC0)
Needs ffmpeg. Writes src/client/sfx/*.mp3.
"""
import subprocess
import sys
from pathlib import Path

import numpy as np

RATE = 44100
src = Path(sys.argv[1]); guns = Path(sys.argv[2]) if len(sys.argv) > 2 else None
out = Path(__file__).parent.parent / 'src/client/sfx'
rng = np.random.default_rng(7)


def load(path):
    raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', str(path), '-ac', '1', '-ar', str(RATE), '-f', 'f32le', '-'], capture_output=True, check=True).stdout
    return np.frombuffer(raw, np.float32).copy()


def trim(a, gate=0.04, keep=None, fade=0.03):
    """From the first sound to `keep` seconds later, faded out."""
    i = int(np.argmax(np.abs(a) > gate * np.abs(a).max())); a = a[max(0, i - 30):]
    if keep: a = a[:int(keep * RATE)]
    n = min(len(a), int(fade * RATE)); a[-n:] *= np.linspace(1, 0, n) ** 2; return a


def save(name, a, peak=0.9, rate='64k'):
    a = a * (peak / (np.abs(a).max() + 1e-9))
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 'f32le', '-ar', str(RATE), '-ac', '1', '-i', '-', '-map_metadata', '-1', '-b:a', rate, out / f'{name}.mp3'], input=a.astype(np.float32).tobytes(), check=True)
    print(name, f'{len(a) / RATE:.2f}s')


def lowpass(a, f):
    k = np.exp(-2 * np.pi * f / RATE); y = np.empty_like(a); s = 0.0
    for i, x in enumerate(a): s = (1 - k) * x + k * s; y[i] = s
    return y


def join(*parts):
    """Lay sounds end to end with a gap: [(sound, seconds after the start)]."""
    n = max(int(at * RATE) + len(p) for p, at in parts); a = np.zeros(n, np.float32)
    for p, at in parts: i = int(at * RATE); a[i:i + len(p)] += p
    return a


# --- footsteps: stone, three takes for each foot -----------------------------------------------------
steps = sorted((src / 'Fantozzi-footsteps').rglob('Fantozzi-Stone*.ogg'))
for k, f in enumerate(steps): save(f'step{k}', trim(load(f), 0.05, 0.26), 0.9, '48k')

# --- gun handling: pieces of metal and plastic recordings --------------------------------------------
lib = src / '100-CC0-SFX'
pick = lambda n, keep=0.22: trim(load(next(lib.rglob(f'{n}.ogg'))), 0.05, keep)
save('mag-out', pick('metal_02', 0.2)); save('mag-in', join((pick('tools_01', 0.16), 0), (pick('metal_11', 0.12) * 0.7, 0.05)))
save('slide', join((pick('metal_03', 0.12), 0), (pick('switch_01', 0.12), 0.11)))
save('equip', join((pick('paper_03', 0.18) * 0.5, 0), (pick('switch_02', 0.14), 0.12)))
save('drop', pick('metal_09', 0.35))

# --- the interface -------------------------------------------------------------------------------------
ui = src / 'kenney_interfaceSounds'; tap = lambda n: trim(load(next(ui.rglob(f'{n}.ogg'))), 0.03)
for name, n in (('buy', 'confirmation_001'), ('sell', 'back_002'), ('refuse', 'error_006'), ('tick', 'tick_002'), ('pick', 'select_002')): save(name, tap(n), 0.8, '48k')

# --- made here: hit marker, headshot and kill sounds ---------------------------------------------------
t = lambda s: np.arange(int(s * RATE)) / RATE


def bell(f, s, decay, parts=((1, 1), (2.76, 0.4), (5.4, 0.2), (8.9, 0.08))):
    x = t(s); return sum(g * np.sin(2 * np.pi * f * r * x + rng.random() * 6) * np.exp(-x * decay * (1 + r * 0.4)) for r, g in parts)


def noise(s, lo, hi):
    a = rng.normal(0, 1, int(s * RATE)); spec = np.fft.rfft(a); fr = np.fft.rfftfreq(len(a), 1 / RATE); spec[(fr < lo) | (fr > hi)] = 0; return np.fft.irfft(spec, len(a))


x = t(0.07); save('hit', np.sin(2 * np.pi * 210 * x) * np.exp(-x * 60) + 0.5 * noise(0.07, 1500, 4000) * np.exp(-x * 90), 0.7)  # a dull thump into cloth
x = t(0.45); save('head', bell(2650, 0.45, 11, ((1, 1), (2.32, 0.5), (4.1, 0.25))) + 0.6 * noise(0.45, 5000, 11000) * np.exp(-x * 160), 0.8)  # a struck plate
# Kill: a low punch, a bright two-note chime and a rising shimmer. One file per kill in a round, a step higher each time.
for k, semis in enumerate((0, 3, 5, 7, 10)):
    f = 523.25 * 2 ** (semis / 12); x = t(0.9)
    punch = np.sin(2 * np.pi * (90 * np.exp(-x * 18) + 45) * x) * np.exp(-x * 14)
    chime = np.pad(join((bell(f, 0.8, 5.5), 0), (0.8 * bell(f * 1.5, 0.75, 6), 0.055)), (0, len(x)))[:len(x)]
    rise = noise(0.9, 3000, 9000) * np.exp(-((x - 0.09) / 0.07) ** 2) * 0.25
    save(f'kill{k}', np.tanh(1.3 * (punch * 0.9 + chime * 0.55 + rise)), 0.85)

# --- far gunfire: the library's mid-distance takes, for shots more than about 15 m away -----------------
if guns:
    FAR = [('rifle', 'AK-47/C_31P'), ('pistol', '1911/A_34P'), ('smg', 'PPSh/P_18P'), ('shotgun', 'Mossberg/N_26P'), ('sniper', 'Mosin Nagant/M_21P')]
    for name, f in FAR:
        a = load(guns / f'{f}.wav'); i = int(np.argmax(np.abs(a) > 0.3 * np.abs(a).max())); a = a[max(0, i - 40):]
        a = trim(a, 0.05, 1.1 if name in ('shotgun', 'sniper') else 0.75, 0.25); save(f'{name}-far', np.tanh(a / np.abs(a).max() * 1.6), 0.9)
