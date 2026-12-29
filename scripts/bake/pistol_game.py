"""Turn the detailed pistol into a game-ready one, the way studios do: a light low-poly copy of each part,
one shared UV layout, and the high-poly detail and paint baked into textures (normal, colour with wear, roughness, metal, shadowing).

Usage: python3 scripts/bake/pistol_game.py <pistol.blend> <out folder> [--size 2048]
Writes pistol_game.glb, the texture PNGs and studio pictures of the result.
"""
import math
import sys
from pathlib import Path

import bpy
import numpy as np

args = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else sys.argv[1:]
SRC, OUT = args[0], Path(args[1])
SIZE = int(args[args.index('--size') + 1]) if '--size' in args else 2048
OUT.mkdir(parents=True, exist_ok=True)
bpy.ops.wm.open_mainfile(filepath=SRC)
scene = bpy.context.scene

# Which high-poly parts make each moving piece of the game gun, and roughly how many triangles each may keep.
PARTS = {
    'slide': {'slide': 5000, 'front_sight': 120, 'rear_sight': 200, 'decocker': 120},
    'frame': {'frame': 3200, 'grip': 4600, 'takedown': 80, 'pin': 60, 'slide_stop': 120},
    'hammer': {'hammer': 300},
    'trigger': {'trigger': 300},
    'magazine': {'magazine': 500, 'baseplate': 400},
    'barrel': {'barrel': 600, 'crown': 160},
}
BUDGET = {k: v for part in PARTS.values() for k, v in part.items()}
GROUP = {k: g for g, part in PARTS.items() for k in part}


def base(o): return o.name.split('.')[0]


def tris(o): return sum(len(p.vertices) - 2 for p in o.data.polygons)


def select(objs, active=None):
    bpy.ops.object.select_all(action='DESELECT')
    for o in objs: o.hide_set(False); o.select_set(True)
    bpy.context.view_layer.objects.active = active or objs[0]


highs, lows = [], []
for o in list(bpy.data.objects):
    if o.type != 'MESH': continue
    if base(o) not in BUDGET: o.hide_render = True; continue
    # High: the part with all its modifiers applied, kept as the bake source.
    dg = bpy.context.evaluated_depsgraph_get()
    hi = bpy.data.objects.new(o.name + '_high', bpy.data.meshes.new_from_object(o.evaluated_get(dg)))
    hi.matrix_world = o.matrix_world; scene.collection.objects.link(hi); hi.data.materials.clear()
    for m in o.data.materials: hi.data.materials.append(m)
    highs.append(hi)
    # Low: the same shape with flat areas merged and curves thinned to the budget.
    lo = bpy.data.objects.new(o.name + '_low', hi.data.copy()); lo.matrix_world = o.matrix_world; scene.collection.objects.link(lo)
    select([lo])
    for m in list(lo.modifiers): lo.modifiers.remove(m)
    d = lo.modifiers.new('flat', 'DECIMATE'); d.decimate_type = 'DISSOLVE'; d.angle_limit = math.radians(2.5); bpy.ops.object.modifier_apply(modifier='flat')
    t = lo.modifiers.new('tri', 'TRIANGULATE'); bpy.ops.object.modifier_apply(modifier='tri')
    want = BUDGET[base(o)]
    if tris(lo) > want:
        d = lo.modifiers.new('fewer', 'DECIMATE'); d.ratio = want / tris(lo); bpy.ops.object.modifier_apply(modifier='fewer')
    # One material per part for now, so the parts can be told apart after they share one texture.
    lo.data.materials.clear(); lo.data.materials.append(bpy.data.materials.new('part_' + GROUP[base(o)]))
    lo['group'] = GROUP[base(o)]
    lows.append(lo); o.hide_render = True; o.hide_set(True)
print('low triangles', sum(tris(o) for o in lows), 'high', sum(tris(o) for o in highs))

# One mesh, one UV layout for every part.
select(lows); bpy.ops.object.join(); low = bpy.context.object; low.name = 'pistol_low'
# Its own axes become the gun's, so the object-space normal bake below lines up with the vertices.
bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT')
bpy.ops.mesh.remove_doubles(threshold=0.00002)
bpy.ops.uv.smart_project(angle_limit=math.radians(55), island_margin=0.006, area_weight=0.0, scale_to_bounds=True)
bpy.ops.object.mode_set(mode='OBJECT')
bpy.ops.object.shade_smooth_by_angle(angle=math.radians(40))

images = {k: bpy.data.images.new(k, SIZE, SIZE, alpha=False, float_buffer=k in ('normal', 'onormal')) for k in ('color', 'rough', 'metal', 'ao', 'normal', 'onormal')}
for k in ('rough', 'metal', 'ao', 'normal', 'onormal'): images[k].colorspace_settings.name = 'Non-Color'
targets = {}
for m in low.data.materials:
    m.use_nodes = True; n = m.node_tree.nodes.new('ShaderNodeTexImage'); targets[m.name] = n; m.node_tree.nodes.active = n

scene.render.engine = 'CYCLES'; scene.cycles.device = 'CPU'
bk = scene.render.bake; bk.use_selected_to_active = True; bk.cage_extrusion = 0.003; bk.max_ray_distance = 0.007; bk.margin = 8
select(highs + [low], low)


def bake(kind, image, samples=8, **kw):
    for n in targets.values(): n.image = image
    scene.cycles.samples = samples
    bpy.ops.object.bake(type=kind, **kw)
    print('baked', image.name)


def with_emission(socket_name, done):
    """Bake a Principled input that Blender cannot bake directly: show it as light for a moment, bake that, then put things back."""
    saved = []
    for m in {m for h in highs for m in h.data.materials if m}:
        t = m.node_tree; b = next(n for n in t.nodes if n.type == 'BSDF_PRINCIPLED'); out = next(n for n in t.nodes if n.type == 'OUTPUT_MATERIAL')
        e = t.nodes.new('ShaderNodeEmission'); src = b.inputs[socket_name]
        if src.is_linked: t.links.new(src.links[0].from_socket, e.inputs['Color'])
        else: e.inputs['Color'].default_value = (src.default_value,) * 3 + (1,)
        old = out.inputs['Surface'].links[0].from_socket; t.links.new(e.outputs[0], out.inputs['Surface']); saved.append((t, e, old, out))
    done()
    for t, e, old, out in saved: t.links.new(old, out.inputs['Surface']); t.nodes.remove(e)


bake('NORMAL', images['normal'], 4, normal_space='TANGENT')
# The game's own gun frame: x to the right, y up, z back towards the shooter (Blender: x to the muzzle, y left, z up).
bake('NORMAL', images['onormal'], 4, normal_space='OBJECT', normal_r='NEG_Y', normal_g='POS_Z', normal_b='NEG_X')
bake('DIFFUSE', images['color'], 8, pass_filter={'COLOR'})
bake('ROUGHNESS', images['rough'], 4)
with_emission('Metallic', lambda: bake('EMIT', images['metal'], 2))
bk.use_selected_to_active = False
# The high parts sit exactly on the low ones; hide them, or the shadowing pass sees them as blotches.
for h in highs: h.hide_render = True
select([low])
scene.world.light_settings.distance = 0.02
bake('AO', images['ao'], 32)


def arr(img): return np.array(img.pixels[:], dtype=np.float32).reshape(SIZE, SIZE, 4)


def save(name, rgb, srgb):
    img = bpy.data.images.new('out_' + name, SIZE, SIZE, alpha=False)
    if not srgb: img.colorspace_settings.name = 'Non-Color'
    px = np.ones((SIZE, SIZE, 4), np.float32); px[..., :3] = np.clip(rgb, 0, 1); img.pixels = px.ravel()
    img.filepath_raw = str(OUT / f'pistol_{name}.png'); img.file_format = 'PNG'; img.save()
    return img


# Crevices darken the paint a little; glTF keeps roughness in green and metal in blue of one texture.
ao = arr(images['ao'])[..., :1]
color = arr(images['color'])[..., :3] * (0.45 + 0.55 * ao)
mr = np.zeros((SIZE, SIZE, 3), np.float32); mr[..., 0] = ao[..., 0]; mr[..., 1] = arr(images['rough'])[..., 0]; mr[..., 2] = arr(images['metal'])[..., 0]
nrm = arr(images['normal'])[..., :3]
out = {'color': save('color', color, True), 'orm': save('orm', mr, False), 'normal': save('normal', nrm, False)}

# The finished material, laid out the way the glTF exporter understands.
mat = bpy.data.materials.new('pistol'); mat.use_nodes = True; t = mat.node_tree; b = t.nodes['Principled BSDF']
c = t.nodes.new('ShaderNodeTexImage'); c.image = out['color']; t.links.new(c.outputs['Color'], b.inputs['Base Color'])
o = t.nodes.new('ShaderNodeTexImage'); o.image = out['orm']; sep = t.nodes.new('ShaderNodeSeparateColor'); t.links.new(o.outputs['Color'], sep.inputs['Color'])
t.links.new(sep.outputs['Green'], b.inputs['Roughness']); t.links.new(sep.outputs['Blue'], b.inputs['Metallic'])
nm = t.nodes.new('ShaderNodeTexImage'); nm.image = out['normal']; nmap = t.nodes.new('ShaderNodeNormalMap'); t.links.new(nm.outputs['Color'], nmap.inputs['Color']); t.links.new(nmap.outputs['Normal'], b.inputs['Normal'])

# Back into separate moving pieces, all wearing the one material.
select([low]); bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT'); bpy.ops.mesh.separate(type='MATERIAL'); bpy.ops.object.mode_set(mode='OBJECT')
pieces = []
for g in PARTS:
    mine = [x for x in bpy.data.objects if x.name.startswith('pistol_low') and x.data.materials[0].name.split('.')[0] == 'part_' + g]
    select(mine); bpy.ops.object.join(); p = bpy.context.object; p.name = g; p.data.materials.clear(); p.data.materials.append(mat)
    bpy.ops.object.origin_set(type='ORIGIN_GEOMETRY', center='BOUNDS'); pieces.append(p)
for h in highs: h.hide_render = True; h.hide_set(True)

GAME = Path(args[args.index('--game') + 1]) if '--game' in args else None
if GAME:
    # For the first-person view: every piece as plain arrays in the gun frame, placed so the grip sits where the hands expect it.
    import json
    from PIL import Image
    SHIFT = np.array([0, -0.005, -0.058])
    table, blob = {}, bytearray()
    for p in pieces:
        me = p.data; me.calc_loop_triangles(); w = np.array(p.matrix_world)
        tri = np.array([lt.loops[:] for lt in me.loop_triangles]).ravel()
        vi = np.array([me.loops[i].vertex_index for i in tri]); co = np.array([v.co[:] for v in me.vertices])[vi]
        co = co @ w[:3, :3].T + w[:3, 3]
        nr = np.array([me.corner_normals[i].vector[:] for i in tri]) @ w[:3, :3].T
        uv = np.array([me.uv_layers.active.data[i].uv[:] for i in tri])
        G = lambda a: np.column_stack([-a[:, 1], a[:, 2], -a[:, 0]])
        P, N = G(co) + SHIFT, G(nr); N /= np.linalg.norm(N, axis=1, keepdims=True)
        key = np.round(np.column_stack([P * 1e5, N * 1e3, uv * 1e4])).astype(np.int64)
        uniq, first, inv = np.unique(key, axis=0, return_index=True, return_inverse=True)
        vert = np.column_stack([P[first], N[first], uv[first]]).astype('<f4')
        table[p.name.split('.')[0]] = dict(at=len(blob), vertices=len(first), index=len(inv)); blob += vert.tobytes() + inv.astype('<u2').tobytes()
        while len(blob) % 4: blob += b'\0'
    (GAME / 'pistol.bin').write_bytes(bytes(blob)); (GAME / 'pistol.json').write_text(json.dumps(table))
    def picture(a, name, q):
        Image.fromarray((np.clip(a[::-1], 0, 1) * 255).astype(np.uint8)).resize((1024, 1024), Image.LANCZOS).save(GAME / f'pistol-{name}.webp', quality=q, method=6)
    picture(color, 'c', 88)  # already stored as sRGB bytes
    sm = np.zeros((SIZE, SIZE, 3), np.float32); sm[..., 0] = mr[..., 1]; sm[..., 1] = mr[..., 2]; sm[..., 2] = ao[..., 0]
    picture(sm, 's', 90); picture(arr(images['onormal'])[..., :3], 'n', 94)
    print('game pistol', table, len(blob) // 1024, 'KB')

select(pieces)
bpy.ops.export_scene.gltf(filepath=str(OUT / 'pistol_game.glb'), export_format='GLB', use_selection=True, export_apply=True, export_yup=True)
print('pieces', sorted(p.name for p in pieces), 'triangles', sum(tris(p) for p in pieces), 'glb', (OUT / 'pistol_game.glb').stat().st_size // 1024, 'KB')

# Studio pictures of the game version.
from mathutils import Vector
scene.cycles.samples = 64; scene.render.resolution_x, scene.render.resolution_y = 1400, 1000; cam = scene.camera
for name, eye, lens in (('game_left', (0.0, 0.58, -0.02), 70), ('game_quarter', (0.36, -0.45, 0.12), 70), ('game_close', (0.05, 0.2, 0.06), 70)):
    cam.location = eye; cam.data.lens = lens; at = Vector((-0.04, 0, -0.01)) if name == 'game_close' else Vector((0, 0, -0.035))
    cam.rotation_euler = (at - Vector(eye)).to_track_quat('-Z', 'Y').to_euler()
    scene.render.filepath = str(OUT / f'pistol_{name}.png'); bpy.ops.render.render(write_still=True)
