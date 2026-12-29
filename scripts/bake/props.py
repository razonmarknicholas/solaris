"""Shrink Poly Haven (CC0) scans into the game's prop file. Needs `pip install bpy pillow numpy`.

Usage: python3 scripts/bake/props.py <folder with one folder per model, holding its 1k glTF as m.gltf>
Writes src/client/gen/props.bin, props.json and prop-*.webp.
Vertex: position 3 x i16, normal 3 x i8 + layer u8, uv 2 x u16. Layer 255 glows.
"""
import json
import sys
from pathlib import Path

import bpy
import numpy as np
from PIL import Image

SIZE = 512
MODELS = [  # name in the game, model, objects kept, triangles
    ('cliff', 'namaqualand_cliff_01', None, 1500),
    ('lamp', 'industrial_wall_lamp', None, 900),
    ('pipe', 'modular_industrial_pipes_01', ['modular_industrial_pipes_01_pipe01'], 420),
    ('camera', 'security_camera_01', None, 800),
    ('door', 'large_castle_door', None, 1000),
]
src, out = Path(sys.argv[1]), Path(__file__).parents[2] / 'src/client/gen'
layers, blob, table = [], bytearray(), {}


def picture(mat, kind):
    """The image that feeds a material's colour or normal, with alpha when the glTF has it."""
    nodes = [n for n in mat.node_tree.nodes if n.type == 'TEX_IMAGE' and n.image]
    pick = [n for n in nodes if ('nor' in n.image.name) == (kind == 'normal') and 'arm' not in n.image.name and 'rough' not in n.image.name]
    return Image.open(bpy.path.abspath(pick[0].image.filepath)) if pick else None


for name, model, keep, budget in MODELS:
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=str(src / model / 'm.gltf'))
    objs = [o for o in bpy.data.objects if o.type == 'MESH']
    for o in list(objs):
        if keep and o.name not in keep:
            bpy.data.objects.remove(o); objs.remove(o)
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    if len(objs) > 1:
        bpy.ops.object.join()
    o = bpy.context.view_layer.objects.active
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT'); bpy.ops.mesh.remove_doubles(threshold=1e-5); bpy.ops.object.mode_set(mode='OBJECT')
    if name == 'pipe':  # one straight pipe: put it on the origin
        c = np.array([v.co[:] for v in o.data.vertices]); mid = (c.min(0) + c.max(0)) / 2
        for v in o.data.vertices:
            v.co.x -= mid[0]; v.co.y -= c[:, 1].max(); v.co.z -= mid[2]
    if name == 'camera':
        top = max(v.co.y for v in o.data.vertices)
        for v in o.data.vertices:
            v.co.y -= top
    tris = sum(len(p.vertices) - 2 for p in o.data.polygons)
    mod = o.modifiers.new('d', 'DECIMATE'); mod.ratio = min(1, budget / tris)
    bpy.ops.object.modifier_apply(modifier='d')
    me = o.data; me.calc_loop_triangles()
    slot = {}
    for i, m in enumerate(me.materials):
        used = any(p.material_index == i for p in me.polygons)
        if 'glass' in m.name:
            slot[i] = 255 if name == 'lamp' else -1; continue
        if not used:
            slot[i] = -1; continue
        slot[i] = len(layers)
        layers.append((name, picture(m, 'colour'), picture(m, 'normal')))
    n = len(me.loops)
    pos = np.empty(len(me.vertices) * 3, np.float32); me.vertices.foreach_get('co', pos); pos = pos.reshape(-1, 3)
    vi = np.empty(n, np.int32); me.loops.foreach_get('vertex_index', vi)
    nor = np.empty(n * 3, np.float32); me.corner_normals.foreach_get('vector', nor); nor = nor.reshape(-1, 3)
    uv = np.empty(n * 2, np.float32); me.uv_layers.active.data.foreach_get('uv', uv); uv = uv.reshape(-1, 2)
    lay = np.zeros(n, np.int32)
    for p in me.polygons:
        for l in p.loop_indices:
            lay[l] = slot[p.material_index]
    tri = np.array([t.loops[:] for t in me.loop_triangles])
    tri = tri[lay[tri[:, 0]] >= 0]
    p3 = pos[vi][:, [0, 2, 1]] * [1, 1, -1]; n3 = nor[:, [0, 2, 1]] * [1, 1, -1]  # z-up to y-up
    scale = float(np.abs(p3).max()) * 1.0001
    uv[:, 1] = 1 - uv[:, 1]  # pictures start at the top
    uv = uv - np.floor(uv.min(0)); span = max(1.0, float(uv.max()))
    v = np.zeros(n, [('p', '<i2', 3), ('n', 'i1', 3), ('l', 'u1'), ('t', '<u2', 2)])
    v['p'] = np.round(p3 / scale * 32767); v['n'] = np.round(n3 * 127); v['l'] = lay.clip(0, 255); v['t'] = np.round(uv / span * 65535)
    corners, index = np.unique(v[tri.ravel()], return_inverse=True)
    while len(blob) % 4: blob.append(0)
    table[name] = dict(scale=scale, span=span, at=len(blob), vertices=len(corners), index=len(index))
    # Order vertices by first use, which compresses and caches better.
    first = np.full(len(corners), len(index)); np.minimum.at(first, index.ravel(), np.arange(len(index))); order = np.argsort(first); rank = np.empty_like(order); rank[order] = np.arange(len(order))
    blob += corners[order].tobytes(); blob += rank[index.ravel()].astype('<u2').tobytes()
    print(name, table[name], 'tris', len(index) // 3)

table = {'layers': len(layers), 'models': table, 'mean': []}
for i, (name, colour, normal) in enumerate(layers):
    a = colour.convert('RGBA' if colour.mode in ('RGBA', 'P') else 'RGB').resize((SIZE, SIZE), Image.LANCZOS)
    px = np.asarray(a.convert('RGBA'), np.float32) / 255
    solid = px[px[..., 3] > 0.5][:, :3] ** 2.2
    table['mean'].append([round(float(x), 4) for x in solid.mean(0)])
    a.save(out / f'prop-{i}.webp', quality=80, method=6)
    (normal or Image.new('RGB', (8, 8), (128, 128, 255))).convert('RGB').resize((SIZE, SIZE), Image.LANCZOS).save(out / f'prop-{i}n.webp', quality=72, method=6)
(out / 'props.bin').write_bytes(blob)
(out / 'props.json').write_text(json.dumps(table))
print('bytes', len(blob), 'layers', [(l[0], l[1].mode) for l in layers])
