"""Restyle the pistol for the game: flat painted colours with a soft light-to-dark ramp, an accent colour, and an ink outline.

Usage: python3 scripts/bake/pistol_style.py <pistol.blend> <out folder>
"""
import sys
from pathlib import Path

import bpy
from mathutils import Vector

SRC, OUT = sys.argv[-2], Path(sys.argv[-1])
bpy.ops.wm.open_mainfile(filepath=SRC)
scene = bpy.context.scene


LIGHT = Vector((0.35, 0.55, 0.75)).normalized()


def toon(name, dark, light, rough=0.5, metal=0.0):
    """Painted look: how much a surface faces a fixed light picks a colour from a short ramp between two chosen colours,
    then a bright band where the surface turns towards the camera's side (a rim), stronger on metal."""
    m = bpy.data.materials.new(name); m.use_nodes = True; t = m.node_tree; t.nodes.clear()
    out = t.nodes.new('ShaderNodeOutputMaterial'); geo = t.nodes.new('ShaderNodeNewGeometry')
    dot = t.nodes.new('ShaderNodeVectorMath'); dot.operation = 'DOT_PRODUCT'; dot.inputs[1].default_value = LIGHT
    t.links.new(geo.outputs['Normal'], dot.inputs[0])
    fac = t.nodes.new('ShaderNodeMapRange'); fac.inputs['From Min'].default_value = -1; fac.inputs['From Max'].default_value = 1
    t.links.new(dot.outputs['Value'], fac.inputs['Value'])
    ramp = t.nodes.new('ShaderNodeValToRGB'); r = ramp.color_ramp; r.interpolation = 'EASE'
    r.elements[0].position = 0.3; r.elements[0].color = (*dark, 1); r.elements[1].position = 0.85; r.elements[1].color = (*light, 1)
    mid = r.elements.new(0.55); mid.color = tuple(0.45 * a + 0.55 * b for a, b in zip(dark, light)) + (1,)
    t.links.new(fac.outputs['Result'], ramp.inputs['Fac'])
    lw = t.nodes.new('ShaderNodeLayerWeight'); lw.inputs['Blend'].default_value = 0.35
    rim = t.nodes.new('ShaderNodeValToRGB'); rim.color_ramp.elements[0].position = 0.55; rim.color_ramp.elements[1].position = 0.75
    rim.color_ramp.elements[1].color = (0.12 + metal * 0.25,) * 3 + (1,)
    t.links.new(lw.outputs['Facing'], rim.inputs['Fac'])
    add = t.nodes.new('ShaderNodeMix'); add.data_type = 'RGBA'; add.blend_type = 'ADD'; add.inputs[0].default_value = 1
    t.links.new(ramp.outputs['Color'], add.inputs[6]); t.links.new(rim.outputs['Color'], add.inputs[7])
    emit = t.nodes.new('ShaderNodeEmission'); t.links.new(add.outputs[2], emit.inputs['Color']); t.links.new(emit.outputs[0], out.inputs['Surface'])
    return m


SLATE = toon('slate', (0.035, 0.045, 0.07), (0.32, 0.38, 0.5), 0.25, 1)
FRAME = toon('frame', (0.02, 0.022, 0.028), (0.16, 0.17, 0.2), 0.5)
ACCENT = toon('accent', (0.35, 0.05, 0.01), (1.0, 0.45, 0.12), 0.3)
STEEL = toon('steel', (0.06, 0.06, 0.065), (0.55, 0.56, 0.58), 0.2, 1)
PICK = {'slide': SLATE, 'rear_sight': SLATE, 'decocker': ACCENT, 'hammer': STEEL, 'front_sight': ACCENT, 'trigger': ACCENT, 'slide_stop': ACCENT,
        'baseplate': ACCENT, 'barrel': STEEL, 'crown': STEEL, 'guide_rod': STEEL, 'rod_head': STEEL, 'spring': STEEL, 'pin': STEEL, 'follower': STEEL}
for o in bpy.data.objects:
    if o.type == 'MESH':
        o.data.materials.clear(); o.data.materials.append(PICK.get(o.name.split('.')[0], FRAME))
        if o.name.split('.')[0] in ('suppressor', 'knurl', 'cap'): o.hide_render = True

# Ink outline drawn around the silhouette and along creases.
scene.render.use_freestyle = True; scene.render.line_thickness_mode = 'ABSOLUTE'; scene.render.line_thickness = 1.6
fs = scene.view_layers[0].freestyle_settings
ls = fs.linesets[0] if len(fs.linesets) else fs.linesets.new('ink')
if ls.linestyle is None: ls.linestyle = bpy.data.linestyles.new('ink')
ls.select_by_visibility = True; ls.select_silhouette = True; ls.select_border = True; ls.select_crease = True; ls.select_edge_mark = False
ls.linestyle.color = (0.01, 0.012, 0.02); ls.linestyle.thickness = 1.6
scene.view_layers[0].freestyle_settings.crease_angle = 2.2
scene.cycles.samples = 48
w = scene.world.node_tree
for n in w.nodes:
    if n.type == 'BACKGROUND' and n.inputs['Color'].is_linked is False: n.inputs['Color'].default_value = (0.86, 0.88, 0.9, 1)
cam = scene.camera
for name, eye in (('left', (0.0, 0.58, -0.02)), ('quarter', (0.36, -0.45, 0.12))):
    cam.location = eye; cam.data.lens = 70; cam.rotation_euler = (Vector((0, 0, -0.035)) - Vector(eye)).to_track_quat('-Z', 'Y').to_euler()
    scene.render.filepath = str(OUT / f'style_{name}.png'); bpy.ops.render.render(write_still=True)
