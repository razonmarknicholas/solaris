"""Bake sky light, bounced light and sun shadow for one map with Cycles.

Usage: python3 scripts/bake/light.py <dump folder>/<map> <sky.hdr> <map name> [samples]
First run: node scripts/bake/dump.ts <dump folder>, and scripts/bake/props.py.
Writes src/client/gen/<map>-light.webp (bounced and sky light, square-root coded over 0..4),
<map>-sun.webp (how much of the sun each point sees) and <map>-far.bin (the same per vertex, RGBA8,
for the scenery and then every prop in order).
"""
import json
import sys
import time
from pathlib import Path

import bpy
import numpy as np
from PIL import Image

dump, sky, name = Path(sys.argv[1]), sys.argv[2], sys.argv[3]
samples = int(sys.argv[4]) if len(sys.argv) > 4 else 128
gen = Path(__file__).parents[2] / 'src/client/gen'
info = json.loads((dump / 'map.json').read_text())
prop = json.loads((gen / 'props.json').read_text())
raw = (gen / 'props.bin').read_bytes()
SUN = np.array(info['sun']); SUN = SUN / np.linalg.norm(SUN)
t0 = time.time()

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.engine = 'CYCLES'
scene.cycles.device = 'CPU'
scene.cycles.max_bounces = 5; scene.cycles.diffuse_bounces = 5
scene.cycles.sample_clamp_indirect = 6
zup = lambda a: np.stack([a[:, 0], -a[:, 2], a[:, 1]], 1).astype(np.float32)


def paint():
    m = bpy.data.materials.new('paint'); m.use_nodes = True; t = m.node_tree; t.nodes.clear()
    o, d, c = t.nodes.new('ShaderNodeOutputMaterial'), t.nodes.new('ShaderNodeBsdfDiffuse'), t.nodes.new('ShaderNodeVertexColor')
    c.layer_name = 'albedo'
    t.links.new(c.outputs[0], d.inputs[0]); t.links.new(d.outputs[0], o.inputs[0])
    return m


def mesh(label, pos, nor, col, idx):
    me = bpy.data.meshes.new(label); f = idx.reshape(-1, 3)
    me.vertices.add(len(pos)); me.vertices.foreach_set('co', zup(pos).ravel())
    me.loops.add(f.size); me.loops.foreach_set('vertex_index', f.ravel().astype(np.int32))
    me.polygons.add(len(f)); me.polygons.foreach_set('loop_start', np.arange(0, f.size, 3, dtype=np.int32))
    me.update()
    me.normals_split_custom_set_from_vertices(zup(nor))
    a = me.color_attributes.new('albedo', 'FLOAT_COLOR', 'POINT')
    a.data.foreach_set('color', np.hstack([col, np.ones((len(col), 1))]).astype(np.float32).ravel())
    ob = bpy.data.objects.new(label, me); scene.collection.objects.link(ob); me.materials.append(paint())
    return ob


def part(p):
    r = lambda k, t=np.float32: np.fromfile(dump / f'{p}.{k}', t)
    return r('position').reshape(-1, 3), r('normal').reshape(-1, 3), r('color').reshape(-1, 3), r('index', np.uint32), r('light').reshape(-1, 2)


pos, nor, col, idx, uv = part('solid')
solid = mesh('solid', pos, nor, col, idx)
layer = solid.data.uv_layers.new(name='light'); f = idx.reshape(-1, 3)
flip = uv[f.ravel()].copy(); flip[:, 1] = 1 - flip[:, 1]
layer.data.foreach_set('uv', flip.astype(np.float32).ravel())

# Scenery and props share one mesh, in the order the game draws them.
P, N, C, I = [], [], [], []; base = 0
fp, fn, fc, fi, _ = part('far')
P.append(fp); N.append(fn); C.append(fc); I.append(fi); base = len(fp)
V = np.dtype([('p', '<i2', 3), ('n', 'i1', 3), ('l', 'u1'), ('t', '<u2', 2)])
lamps = []
for q in info['props']:
    m = prop['models'][q['kind']]
    v = np.frombuffer(raw, V, m['vertices'], m['at']); ix = np.frombuffer(raw, '<u2', m['index'], m['at'] + V.itemsize * m['vertices'])
    c, s = np.cos(q['yaw']), np.sin(q['yaw']); R = np.array([[c, 0, s], [0, 1, 0], [-s, 0, c]]); k = np.array(q['scale'])
    p = (v['p'] / 32767 * m['scale'] * k) @ R.T + q['at']; n = (v['n'] / 127 / k) @ R.T; n /= np.linalg.norm(n, axis=1, keepdims=True) + 1e-9
    means = np.array(prop['mean'] + [[0.8, 0.8, 0.8]])
    P.append(p); N.append(n); C.append(means[np.minimum(v['l'], len(means) - 1)]); I.append(ix.astype(np.uint32) + base); base += len(p)
    if q['kind'] == 'lamp': lamps.append(np.array(q['at']) + R @ [0, 0, 0.42])
P, N, C, I = np.vstack(P), np.vstack(N), np.vstack(C), np.concatenate(I)
far = mesh('far', P, N, C, I)
hidden = None

# --- lights ---
sun = bpy.data.objects.new('sun', bpy.data.lights.new('sun', 'SUN')); scene.collection.objects.link(sun)
from mathutils import Vector
sun.rotation_euler = Vector((SUN[0], -SUN[2], SUN[1])).to_track_quat('Z', 'Y').to_euler()
sun.data.angle = 0.022
glow = []
for i, p in enumerate(lamps):
    L = bpy.data.objects.new(f'lamp{i}', bpy.data.lights.new(f'lamp{i}', 'POINT')); L.location = (p[0], -p[2], p[1])
    L.data.energy = 34; L.data.color = (1, 0.62, 0.3); L.data.shadow_soft_size = 0.12; scene.collection.objects.link(L); glow.append(L)
world = bpy.data.worlds.new('w'); scene.world = world; world.use_nodes = True; T = world.node_tree
env = T.nodes.new('ShaderNodeTexEnvironment'); env.image = bpy.data.images.load(sky)
turn = T.nodes.new('ShaderNodeMapping'); coord = T.nodes.new('ShaderNodeTexCoord')
T.links.new(coord.outputs['Generated'], turn.inputs[0]); T.links.new(turn.outputs[0], env.inputs[0]); T.links.new(env.outputs[0], T.nodes['Background'].inputs[0])
# Turn the picture so that its own bright spot sits where our sun is. (Its sun disc was removed by sky.py.)
turn.inputs['Rotation'].default_value[2] = json.loads(Path(sky).with_suffix('.json').read_text())['turn_blender']


def lit(sky_on, sun_on):
    T.nodes['Background'].inputs[1].default_value = sky_on
    sun.data.energy = np.pi * sun_on
    for g in glow: g.hide_render = not sky_on


def bake(ob, parts, spp):
    for o in scene.objects: o.select_set(o == ob)
    bpy.context.view_layer.objects.active = ob
    scene.cycles.samples = spp; scene.cycles.use_adaptive_sampling = False
    if ob is solid:
        img = bpy.data.images.new('b', info['size'], info['size'], float_buffer=True, alpha=True)
        t = ob.data.materials[0].node_tree; n = t.nodes.new('ShaderNodeTexImage'); n.image = img; t.nodes.active = n
        bpy.ops.object.bake(type='DIFFUSE', pass_filter=parts, target='IMAGE_TEXTURES', margin=0, use_clear=True)
        a = np.empty(info['size'] ** 2 * 4, np.float32); img.pixels.foreach_get(a); t.nodes.remove(n); bpy.data.images.remove(img)
        a = a.reshape(info['size'], info['size'], 4)[::-1, :, :3].copy()
    else:
        c = ob.data.color_attributes.new('b', 'FLOAT_COLOR', 'POINT'); ob.data.color_attributes.active_color = c
        bpy.ops.object.bake(type='DIFFUSE', pass_filter=parts, target='VERTEX_COLORS')
        c = ob.data.color_attributes['b']; a = np.empty(len(ob.data.vertices) * 4, np.float32); c.data.foreach_get('color', a); ob.data.color_attributes.remove(c)
        a = a.reshape(-1, 4)[:, :3]
    print(ob.name, parts, spp, 'mean', a.mean(0).round(3), f'{time.time() - t0:.0f}s', flush=True)
    return a


SUN_COLOUR = np.array([2.1, 1.66, 1.18])  # keep equal to the shader
sun.data.color = tuple(SUN_COLOUR / SUN_COLOUR.max())
out = {}
for ob in (solid, far):
    k = 1 if ob is solid else 3
    lit(1, 0); ambient = bake(ob, {'DIRECT', 'INDIRECT'}, samples * k)
    lit(0, SUN_COLOUR.max()); bounce = bake(ob, {'INDIRECT'}, max(4, samples * k // 2))
    direct = bake(ob, {'DIRECT'}, 24)
    out[ob.name] = ambient + bounce, direct[..., 0] / SUN_COLOUR[0]

encode = lambda a: (np.sqrt(np.clip(a / 4, 0, 1)) * 255 + 0.5).astype(np.uint8)
light, seen = out['solid']
rects = np.fromfile(dump / 'quads', np.float32).reshape(-1, 4).astype(int); facing = nor[::4] @ SUN
L2, S2 = np.zeros_like(light), np.zeros(light.shape[:2], np.float32)
for (x, y, w, h), c in zip(rects, facing):
    a = light[y:y + h, x:x + w]; v = np.clip(seen[y:y + h, x:x + w] / c, 0, 1) if c > 0.02 else np.zeros((h, w))
    # Texels on a chart's rim are half outside it and can miss; take them from inside.
    if w > 3: a[:, 0], a[:, -1] = a[:, 1], a[:, -2]; v[:, 0], v[:, -1] = v[:, 1], v[:, -2]
    if h > 3: a[0], a[-1] = a[1], a[-2]; v[0], v[-1] = v[1], v[-2]
    if w > 5 and h > 5:  # gentle blur against sampling noise; shadows stay as they are
        e = np.pad(a, ((1, 1), (1, 1), (0, 0)), 'edge')
        a = sum(e[1 + j:1 + j + h, 1 + i:1 + i + w] * (2 - abs(i)) * (2 - abs(j)) for i in (-1, 0, 1) for j in (-1, 0, 1)) / 16
    e = np.pad(a, ((1, 1), (1, 1), (0, 0)), 'edge'); L2[y - 1:y + h + 1, x - 1:x + w + 1] = e
    S2[y - 1:y + h + 1, x - 1:x + w + 1] = np.pad(v, 1, 'edge')
Image.fromarray(encode(L2)).save(gen / f'{name}-light.webp', quality=86, method=6)
Image.fromarray((S2 * 255 + 0.5).astype(np.uint8)).save(gen / f'{name}-sun.webp', quality=70, method=6)
light, seen = out['far']
f = np.clip(N @ SUN, 0, 1); v = np.where(f > 0.05, np.clip(seen / np.maximum(f, 0.05), 0, 1), 0)
(gen / f'{name}-far.bin').write_bytes(np.hstack([encode(light), (v * 255 + 0.5).astype(np.uint8)[:, None]]).tobytes())
print('done', f'{time.time() - t0:.0f}s', [(p.name, p.stat().st_size // 1024) for p in gen.glob(f'{name}*')])
