"""A compact polymer pistol, modelled hard-surface in Blender: real sizes, bevelled edges, cuts and grip texture.

Usage: python3 scripts/bake/pistol.py <studio.hdr> <out folder> [--no-render]
Writes pistol.blend and pistol.glb, and unless told not to, studio pictures assembled and taken apart.
Blender axes: x towards the muzzle, y to the gun's left, z up. Metres.
"""
import math
import sys
from pathlib import Path

import bpy  # first: it provides bmesh
import bmesh
from mathutils import Vector

HDR, OUT = sys.argv[1], Path(sys.argv[2])
RENDER = '--no-render' not in sys.argv
OUT.mkdir(parents=True, exist_ok=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene


def prism(name, outline, width, y=0.0):
    """A flat outline in the side view (x, z), given thickness across y."""
    bm = bmesh.new()
    verts = [bm.verts.new((x, y - width / 2, z)) for x, z in outline]
    face = bm.faces.new(verts)
    bmesh.ops.recalc_face_normals(bm, faces=[face])
    ext = bmesh.ops.extrude_face_region(bm, geom=[face])
    moved = [v for v in ext['geom'] if isinstance(v, bmesh.types.BMVert)]
    bmesh.ops.translate(bm, vec=(0, width, 0), verts=moved)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new(name); bm.to_mesh(me); bm.free()
    ob = bpy.data.objects.new(name, me); scene.collection.objects.link(ob)
    return ob


def box(name, lo, hi, rot=(0, 0, 0)):
    c = [(a + b) / 2 for a, b in zip(lo, hi)]; s = [b - a for a, b in zip(lo, hi)]
    bpy.ops.mesh.primitive_cube_add(size=1, location=c, rotation=rot); ob = bpy.context.object; ob.name = name; ob.scale = s
    bpy.ops.object.transform_apply(scale=True)
    return ob


def cylinder(name, r, length, at, axis='X', verts=32):
    rot = {'X': (0, math.pi / 2, 0), 'Y': (math.pi / 2, 0, 0), 'Z': (0, 0, 0)}[axis]
    bpy.ops.mesh.primitive_cylinder_add(radius=r, depth=length, location=at, rotation=rot, vertices=verts); ob = bpy.context.object; ob.name = name
    return ob


def cut(target, tool, union=False, keep=False):
    m = target.modifiers.new('cut', 'BOOLEAN'); m.object = tool; m.operation = 'INTERSECT' if keep else 'UNION' if union else 'DIFFERENCE'; m.solver = 'EXACT'
    bpy.context.view_layer.objects.active = target; bpy.ops.object.modifier_apply(modifier=m.name)
    bpy.data.objects.remove(tool)


def finish(ob, bevel=0.0007, segments=3, smooth=True):
    """Round every hard edge a little, so it catches light like a machined part, and shade it smooth."""
    bpy.context.view_layer.objects.active = ob
    m = ob.modifiers.new('bevel', 'BEVEL'); m.width = bevel; m.segments = segments; m.limit_method = 'ANGLE'; m.angle_limit = math.radians(35); m.harden_normals = True
    w = ob.modifiers.new('normals', 'WEIGHTED_NORMAL'); w.keep_sharp = True
    if smooth: bpy.ops.object.shade_smooth()
    return ob


def rounded(points, sharp=(), passes=3):
    """Cut corners off an outline (Chaikin), keeping the corners listed in sharp."""
    pts = [(p, i in sharp) for i, p in enumerate(points)]
    for _ in range(passes):
        out = []
        for i, (p, k) in enumerate(pts):
            q, kq = pts[(i + 1) % len(pts)]
            if k: out.append((p, True))
            out.append(((0.75 * p[0] + 0.25 * q[0], 0.75 * p[1] + 0.25 * q[1]), False))
            out.append(((0.25 * p[0] + 0.75 * q[0], 0.25 * p[1] + 0.75 * q[1]), False))
        pts = out
    return [p for p, _ in pts]


# --- slide -------------------------------------------------------------------------------------------
# A long, squared slide: the front third steps up a little and is cut by forward-raked grooves, the back by deep upright ones.
L, W, H = 0.19, 0.026, 0.03


def section(w, h, top, bottom, n=10):
    """Rounded-rectangle cross-section in (y, z): big radius on the top corners, small on the bottom."""
    pts = []
    for cy, cz, r, a0 in ((w / 2 - top, h - top, top, 0), (-w / 2 + top, h - top, top, 90), (-w / 2 + bottom, bottom, bottom, 180), (w / 2 - bottom, bottom, bottom, 270)):
        for i in range(n + 1):
            a = math.radians(a0 + 90 * i / n); pts.append((cy + r * math.cos(a), cz + r * math.sin(a)))
    return pts


def xprism(name, outline_yz, x0, x1):
    """A cross-section in (y, z) pushed along x from x0 to x1."""
    ob = prism(name, outline_yz, x1 - x0)  # built with the section in (x, z), then turned so its length runs along x
    ob.rotation_euler = (0, 0, math.pi / 2); ob.location = ((x0 + x1) / 2, 0, 0)
    bpy.context.view_layer.objects.active = ob; bpy.ops.object.transform_apply(location=True, rotation=True)
    return ob


# The slide's body has well-rounded top edges; its side view then trims the nose into a curve that rolls down to the muzzle.
slide = xprism('slide', section(W, H, 0.0075, 0.0015), -L / 2, L / 2)
cut(slide, prism('nose', rounded([(-L / 2 - 0.01, -0.01), (L / 2 - 0.014, -0.01), (L / 2 - 0.003, 0.002), (L / 2 + 0.0005, 0.012), (L / 2 - 0.002, 0.021),
                                  (L / 2 - 0.016, H + 0.0005), (-L / 2 + 0.006, H + 0.0005), (-L / 2 - 0.0005, H - 0.006), (-L / 2 - 0.01, H + 0.02)],
                                 sharp={0, 8}, passes=3), 0.05), keep=True)
for sgn in (1, -1):
    # A long recessed flat along each side, which makes the slide read as two layers.
    y0, y1 = sorted((sgn * (W / 2 - 0.0007), sgn * (W / 2 + 0.002)))
    cut(slide, box('flat', (-L / 2 + 0.03, y0, 0.0015), (L / 2 - 0.012, y1, 0.0115)))
    for i in range(4):  # front: raked forward
        x = 0.032 + i * 0.0045
        t = box('front_cut', (-0.0008, -0.0008, -0.008), (0.0008, 0.0008, 0.008)); t.rotation_euler = (0, math.radians(28), 0); t.location = (x, sgn * W / 2, 0.02)
        bpy.context.view_layer.objects.active = t; bpy.ops.object.transform_apply(rotation=True, location=False); cut(slide, t)
    for i in range(7):  # back: upright and deeper
        x = -L / 2 + 0.012 + i * 0.0042
        cut(slide, box('rear_cut', (x, sgn * W / 2 - 0.0011, 0.004), (x + 0.0017, sgn * W / 2 + 0.0011, H - 0.0035)))
cut(slide, box('port', (-0.006, -W / 2 - 0.002, 0.016), (0.026, 0.003, H + 0.003)))
cut(slide, cylinder('bore', 0.0047, 0.03, (L / 2, 0, 0.0115)))
finish(slide, 0.0007)
# Rear: an exposed ring hammer and an ambidextrous decocker.
hammer = bpy.ops.mesh.primitive_torus_add(major_radius=0.0055, minor_radius=0.0016, location=(-L / 2 - 0.004, 0, H - 0.002), rotation=(math.pi / 2, 0, 0)); hammer = bpy.context.object; hammer.name = 'hammer'
bpy.ops.object.shade_smooth()
for sgn in (1, -1):
    dc = box('decocker', (-L / 2 + 0.006, sgn * (W / 2) - 0.0012, H - 0.011), (-L / 2 + 0.024, sgn * (W / 2) + 0.0012, H - 0.006)); dc.rotation_euler = (0, math.radians(-12), 0); finish(dc, 0.0005)

# Sights: an orange post in front, a squared notch behind.
front = box('front_sight', (L / 2 - 0.017, -0.0017, H - 0.001), (L / 2 - 0.01, 0.0017, H + 0.0048)); finish(front, 0.0004)
rear = box('rear_sight', (-L / 2 + 0.005, -0.006, H - 0.001), (-L / 2 + 0.013, 0.006, H + 0.005)); cut(rear, box('notch', (-0.1, -0.0018, H + 0.002), (0.0, 0.0018, H + 0.01))); finish(rear, 0.0004)

# --- frame -------------------------------------------------------------------------------------------
def soft(ob, support=0.0022, levels=2):
    """Moulded plastic: rebuilt as an even skin of small cells, then relaxed so every edge rounds by about `support`.
    Robust after any number of cuts. Fewer triangles afterwards, keeping the shape."""
    bpy.context.view_layer.objects.active = ob
    vox = max(0.00025, min(0.0006, support * 0.3))
    r = ob.modifiers.new('cells', 'REMESH'); r.mode = 'VOXEL'; r.voxel_size = vox; r.adaptivity = 0
    s = ob.modifiers.new('relax', 'SMOOTH'); s.factor = 0.9; s.iterations = max(2, int(support / vox * 2.2))
    for m in ('cells', 'relax'): bpy.ops.object.modifier_apply(modifier=m)
    d = ob.modifiers.new('fewer', 'DECIMATE'); d.ratio = min(1.0, 6000 * levels / max(1, len(ob.data.polygons))); bpy.ops.object.modifier_apply(modifier='fewer')
    bpy.ops.object.shade_smooth(); return ob


# Side view of the frame, sized like a full-size service pistol: rail and dust cover, rounded trigger guard,
# a slim grip about 44 mm front to back, raked back about 17 degrees.
frame = prism('frame', rounded([(0.088, 0.0), (0.0905, -0.008), (0.085, -0.0175), (0.034, -0.0185), (0.021, -0.019), (0.0175, -0.034), (0.011, -0.0425),
                                (0.0, -0.0455), (-0.031, -0.0455), (-0.037, -0.042), (-0.04, -0.03), (-0.083, -0.014), (-0.0895, -0.0075), (-0.094, -0.0025), (-0.088, 0.0)],
                               sharp={0, 14}, passes=2), 0.025)
cut(frame, prism('guard_hole', rounded([(0.0135, -0.0195), (0.0125, -0.033), (0.0075, -0.0395), (-0.002, -0.042), (-0.029, -0.042), (-0.0335, -0.038), (-0.0335, -0.0195)], passes=2), 0.05))
for i in range(3):  # accessory rail slots
    x = 0.05 + i * 0.0085; cut(frame, box('slot', (x, -0.02, -0.0185), (x + 0.0035, 0.02, -0.0145)))
finish(frame, 0.0034, 6)

# The grip is lofted: a stack of rounded-rectangle slices, each spanning the front strap to the back strap at its height,
# thickest at the palm. That gives the convex sides and fully rounded straps of a moulded grip.
def strap(points, z):
    for (z0, x0), (z1, x1) in zip(points, points[1:]):
        if z0 >= z >= z1: return x0 + (x1 - x0) * (z - z0) / (z1 - z0)
    return points[-1][1]


FRONT = [(-0.012, -0.0355), (-0.04, -0.036), (-0.051, -0.041), (-0.066, -0.048), (-0.083, -0.054), (-0.1, -0.058)]
BACK = [(-0.012, -0.083), (-0.027, -0.0865), (-0.046, -0.091), (-0.07, -0.097), (-0.088, -0.1005), (-0.1, -0.1015)]


def loft(name, slices=40, around=56, power=2.5):
    bm = bmesh.new(); rings = []
    for j in range(slices + 1):
        z = -0.012 + (-0.1 + 0.012) * j / slices
        xf, xb = strap(FRONT, z), strap(BACK, z); cx, rx = (xf + xb) / 2, (xf - xb) / 2
        palm = math.exp(-((z + 0.062) / 0.03) ** 2); ry = 0.0128 + 0.0022 * palm
        ring = []
        for i in range(around):
            a = 2 * math.pi * i / around; c, s_ = math.cos(a), math.sin(a)
            # A superellipse, rounder at the front strap than at the back.
            pw = power if c > 0 else power + 0.6
            ring.append(bm.verts.new((cx + rx * math.copysign(abs(c) ** (2 / pw), c), ry * math.copysign(abs(s_) ** (2 / pw), s_), z)))
        rings.append(ring)
    for r0, r1 in zip(rings, rings[1:]):
        for i in range(around): bm.faces.new((r0[i], r0[(i + 1) % around], r1[(i + 1) % around], r1[i]))
    for r in (rings[0], rings[-1]): bm.faces.new(r)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new(name); bm.to_mesh(me); bm.free(); ob = bpy.data.objects.new(name, me); scene.collection.objects.link(ob)
    bpy.context.view_layer.objects.active = ob; bpy.ops.object.shade_smooth()
    w = ob.modifiers.new('normals', 'WEIGHTED_NORMAL')
    return ob


grip = loft('grip')

trigger = prism('trigger', rounded([(-0.002, -0.0195), (0.0025, -0.024), (0.0035, -0.03), (0.0005, -0.0365), (-0.0035, -0.039), (-0.006, -0.038), (-0.0025, -0.0345),
                                    (-0.0012, -0.0285), (-0.003, -0.0225), (-0.0065, -0.0195)], passes=2), 0.0058)
finish(trigger, 0.0012, 4)
lever = box('slide_stop', (-0.03, 0.0125, -0.0055), (-0.012, 0.0148, -0.0012)); finish(lever, 0.0006)
takedown = box('takedown', (0.012, -0.0135, -0.0065), (0.019, 0.0135, -0.0025)); finish(takedown, 0.0005)
pins = [cylinder('pin', 0.0012, 0.026, (x, 0, z), axis='Y', verts=16) for x, z in ((0.004, -0.0075), (-0.016, -0.0075))]

# --- inside: barrel with its locking block, recoil spring on a guide rod ------------------------------
barrel_tube = cylinder('barrel', 0.0068, 0.118, (0.034, 0, 0.0115)); cut(barrel_tube, cylinder('bore', 0.0045, 0.2, (0.03, 0, 0.0115)))
hood = box('hood', (-0.03, -0.0075, 0.007), (0.005, 0.0075, 0.023)); cut(hood, cylinder('chamber', 0.0048, 0.05, (-0.01, 0, 0.0115)))
lug = prism('lug', [(-0.026, 0.0075), (-0.008, 0.0075), (-0.012, -0.004), (-0.022, -0.004)], 0.008)
for o in (hood, lug): cut(barrel_tube, o, union=True)
finish(barrel_tube, 0.0005)
crown = cylinder('crown', 0.0069, 0.004, (0.091, 0, 0.0115)); cut(crown, cylinder('in', 0.0045, 0.01, (0.091, 0, 0.0115))); finish(crown, 0.0004)
rod = cylinder('guide_rod', 0.0022, 0.09, (0.035, 0, 0.0015), verts=20); finish(rod, 0.0002)
rod_head = cylinder('rod_head', 0.0055, 0.006, (-0.011, 0, 0.0015), verts=24); finish(rod_head, 0.0005)
bpy.ops.curve.primitive_bezier_circle_add(radius=0.004)
spiral = bpy.context.object; bpy.data.objects.remove(spiral)
# A coil: a helix as a mesh, given a round section.
coil = bpy.data.curves.new('coil', 'CURVE'); coil.dimensions = '3D'; sp = coil.splines.new('POLY'); turns, pts = 22, 22 * 16
sp.points.add(pts - 1)
for i in range(pts):
    t = i / (pts - 1); a = t * turns * 2 * math.pi; sp.points[i].co = (-0.006 + t * 0.084, math.cos(a) * 0.0042, 0.0015 + math.sin(a) * 0.0042, 1)
coil.bevel_depth = 0.00065; coil.bevel_resolution = 2
spring = bpy.data.objects.new('spring', coil); scene.collection.objects.link(spring)
bpy.context.view_layer.objects.active = spring; spring.select_set(True); bpy.ops.object.convert(target='MESH'); bpy.ops.object.shade_smooth()

# --- magazine: tapered steel-lined body, witness holes down the back, a follower and a baseplate ----------
mag = prism('magazine', rounded([(-0.045, -0.002), (-0.073, -0.002), (-0.097, -0.099), (-0.058, -0.099)], sharp={0, 1}, passes=1), 0.0205)
for i in range(8):
    z = -0.025 - i * 0.0085; x = -0.073 + (z + 0.002) * 0.27 + 0.004
    cut(mag, cylinder('witness', 0.0013, 0.004, (x, -0.0103, z), axis='Y', verts=16))
finish(mag, 0.0015, 3)
lips = box('follower', (-0.07, -0.007, -0.004), (-0.047, 0.007, 0.0015)); finish(lips, 0.0006)
base = prism('baseplate', rounded([(-0.0575, -0.0995), (-0.1025, -0.0995), (-0.1045, -0.1065), (-0.0555, -0.1065)], passes=2), 0.0305); finish(base, 0.0025, 5)

# --- suppressor: a plain can with knurled rings at the ends ----------------------------------------------
can = cylinder('suppressor', 0.0145, 0.16, (0.18, 0, 0.0115), verts=48); finish(can, 0.0015, 4)
for x in (0.103, 0.257):
    ring = cylinder('knurl', 0.0149, 0.008, (x, 0, 0.0115), verts=72); finish(ring, 0.0006)
cap = cylinder('cap', 0.006, 0.01, (0.262, 0, 0.0115)); cut(cap, cylinder('in', 0.0047, 0.03, (0.262, 0, 0.0115)))

# --- materials ---------------------------------------------------------------------------------------
def material(name, colour, metal, rough, edge=None, stipple=False):
    m = bpy.data.materials.new(name); m.use_nodes = True; t = m.node_tree; b = t.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value = (*colour, 1); b.inputs['Metallic'].default_value = metal; b.inputs['Roughness'].default_value = rough
    if edge:
        # Worn edges: where the surface is most convex the finish has rubbed through to bare metal.
        geo = t.nodes.new('ShaderNodeNewGeometry'); ramp = t.nodes.new('ShaderNodeValToRGB'); ramp.color_ramp.elements[0].position = 0.52; ramp.color_ramp.elements[1].position = 0.6
        mix = t.nodes.new('ShaderNodeMix'); mix.data_type = 'RGBA'; mix.inputs[6].default_value = (*colour, 1); mix.inputs[7].default_value = (*edge, 1)
        t.links.new(geo.outputs['Pointiness'], ramp.inputs['Fac']); t.links.new(ramp.outputs['Color'], mix.inputs[0]); t.links.new(mix.outputs[2], b.inputs['Base Color'])
        rr = t.nodes.new('ShaderNodeMapRange'); rr.inputs['To Min'].default_value = rough; rr.inputs['To Max'].default_value = rough * 0.55
        t.links.new(ramp.outputs['Color'], rr.inputs['Value']); t.links.new(rr.outputs['Result'], b.inputs['Roughness'])
    # Fine grain everywhere, and a stippled grip below the trigger guard.
    tc = t.nodes.new('ShaderNodeTexCoord'); n = t.nodes.new('ShaderNodeTexNoise'); n.inputs['Scale'].default_value = 2600 if stipple else 900; n.inputs['Detail'].default_value = 2
    t.links.new(tc.outputs['Object'], n.inputs['Vector'])
    bump = t.nodes.new('ShaderNodeBump'); bump.inputs['Distance'].default_value = 0.00012; bump.inputs['Strength'].default_value = 0.15
    if stipple:
        sep = t.nodes.new('ShaderNodeSeparateXYZ'); t.links.new(tc.outputs['Object'], sep.inputs['Vector'])
        mask = t.nodes.new('ShaderNodeMapRange'); mask.inputs['From Min'].default_value = -0.05; mask.inputs['From Max'].default_value = -0.056; mask.inputs['To Min'].default_value = 0.12; mask.inputs['To Max'].default_value = 1.0
        t.links.new(sep.outputs['Z'], mask.inputs['Value']); t.links.new(mask.outputs['Result'], bump.inputs['Strength'])
    t.links.new(n.outputs['Fac'], bump.inputs['Height']); t.links.new(bump.outputs['Normal'], b.inputs['Normal'])
    return m


steel = material('slide', (0.03, 0.032, 0.036), 0.85, 0.34, edge=(0.22, 0.23, 0.25))
polymer = material('polymer', (0.012, 0.012, 0.013), 0.0, 0.5, stipple=True)
barrel_m = material('barrel', (0.09, 0.09, 0.09), 1.0, 0.26, edge=(0.4, 0.4, 0.4))
orange = material('orange', (1.0, 0.32, 0.02), 0.0, 0.35)
can_m = material('can', (0.025, 0.025, 0.027), 0.6, 0.5, edge=(0.18, 0.18, 0.19))
STEEL = {'slide', 'rear_sight', 'slide_stop', 'decocker', 'hammer'}; BARREL = {'barrel', 'crown', 'guide_rod', 'rod_head', 'spring', 'pin', 'follower', 'cap'}
for ob in [o for o in bpy.data.objects if o.type == 'MESH']:
    ob.data.materials.clear()
    for poly in ob.data.polygons: poly.material_index = 0
    n = ob.name.split('.')[0]
    ob.data.materials.append(steel if n in STEEL else barrel_m if n in BARREL else orange if n == 'front_sight' else can_m if n in ('suppressor', 'knurl') else polymer)

# Where each part goes in the exploded picture, like a parts diagram.
APART = {'slide': (0, 0, 0.075), 'rear_sight': (0, 0, 0.075), 'front_sight': (0, 0, 0.075), 'hammer': (0.0, 0, 0.075), 'decocker': (0, 0, 0.075),
         'barrel': (0.0, 0, 0.045), 'crown': (0.0, 0, 0.045), 'guide_rod': (0.0, 0, 0.022), 'rod_head': (0.0, 0, 0.022), 'spring': (0.0, 0, 0.022),
         'magazine': (0.07, 0, -0.07), 'follower': (0.07, 0, -0.07), 'baseplate': (0.0, 0, -0.035), 'backstrap': (-0.06, 0, 0.0),
         'trigger': (0.0, 0, -0.07), 'grip': (0, 0, 0), 'panel': (0, 0, 0),
         'suppressor': (-0.15, 0, 0.11), 'knurl': (-0.15, 0, 0.11), 'cap': (-0.15, 0, 0.11)}

# --- studio ------------------------------------------------------------------------------------------
w = bpy.data.worlds.new('w'); scene.world = w; w.use_nodes = True; nt = w.node_tree
env = nt.nodes.new('ShaderNodeTexEnvironment'); env.image = bpy.data.images.load(HDR); nt.links.new(env.outputs['Color'], nt.nodes['Background'].inputs['Color']); nt.nodes['Background'].inputs['Strength'].default_value = 0.55
lp = nt.nodes.new('ShaderNodeLightPath'); mixw = nt.nodes.new('ShaderNodeMixShader'); bg2 = nt.nodes.new('ShaderNodeBackground'); bg2.inputs['Color'].default_value = (0.92, 0.92, 0.93, 1)
nt.links.new(nt.nodes['Background'].outputs[0], mixw.inputs[1]); nt.links.new(bg2.outputs[0], mixw.inputs[2]); nt.links.new(lp.outputs['Is Camera Ray'], mixw.inputs['Fac']); nt.links.new(mixw.outputs[0], nt.nodes['World Output'].inputs['Surface'])
def light(name, energy, size, at, colour=(1, 1, 1)):
    o = bpy.data.objects.new(name, bpy.data.lights.new(name, 'AREA')); o.data.energy = energy; o.data.size = size; o.data.color = colour; o.location = at
    o.rotation_euler = (Vector((0, 0, -0.03)) - Vector(at)).to_track_quat('-Z', 'Y').to_euler(); scene.collection.objects.link(o)
light('key', 9, 0.35, (0.1, 0.35, 0.35)); light('top', 5, 0.5, (0.0, 0.0, 0.5)); light('rim', 7, 0.3, (-0.3, -0.25, 0.12), (1.0, 0.85, 0.7))
scene.render.engine = 'CYCLES'; scene.cycles.samples = 64; scene.cycles.use_denoising = True
scene.view_settings.view_transform = 'AgX'; scene.render.resolution_x, scene.render.resolution_y = 1400, 1000
cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam')); scene.collection.objects.link(cam); scene.camera = cam; cam.data.lens = 70
def shoot(name, eye, at):
    if not RENDER: return
    cam.location = eye; cam.rotation_euler = (Vector(at) - Vector(eye)).to_track_quat('-Z', 'Y').to_euler()
    scene.render.filepath = str(OUT / f'pistol_{name}.png'); bpy.ops.render.render(write_still=True)
can_parts = [o for o in bpy.data.objects if o.name.split('.')[0] in ('suppressor', 'knurl', 'cap')]
for o in can_parts: o.hide_render = True
shoot('left', (0.0, 0.58, -0.02), (0.0, 0, -0.035))
shoot('quarter', (0.36, -0.45, 0.12), (0.0, 0, -0.035))
for o in can_parts: o.hide_render = False
for o in bpy.data.objects:
    d = APART.get(o.name.split('.')[0])
    if d and o.type == 'MESH': o.location = (o.location.x + d[0], o.location.y + d[1], o.location.z + d[2])
cam.data.lens = 50; shoot('apart', (0.0, 0.75, 0.02), (0.0, 0, -0.01))
tris = 0
for ob in bpy.data.objects:
    if ob.type == 'MESH':
        dg = ob.evaluated_get(bpy.context.evaluated_depsgraph_get()); tris += sum(len(p.vertices) - 2 for p in dg.data.polygons)
print('triangles', tris)
# Put the parts back together and write a .glb: one node per part, so a game or another tool can move the slide, magazine and trigger.
for o in bpy.data.objects:
    d = APART.get(o.name.split('.')[0])
    if d and o.type == 'MESH': o.location = (o.location.x - d[0], o.location.y - d[1], o.location.z - d[2])
for o in bpy.data.objects: o.select_set(o.type == 'MESH')
bpy.ops.wm.save_as_mainfile(filepath=str(OUT / 'pistol.blend'))
bpy.ops.export_scene.gltf(filepath=str(OUT / 'pistol.glb'), export_format='GLB', use_selection=True, export_apply=True, export_yup=True)
print('glb', (OUT / 'pistol.glb').stat().st_size // 1024, 'KB')
