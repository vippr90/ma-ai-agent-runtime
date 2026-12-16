import argparse
import math
import os
import sys

import bpy
from mathutils import Vector


def arguments():
    argv = sys.argv
    argv = argv[argv.index('--') + 1:] if '--' in argv else []
    parser = argparse.ArgumentParser()
    parser.add_argument('--output', default='/tmp/ma-cinema.mp4')
    parser.add_argument('--frames', type=int, default=96)
    parser.add_argument('--fps', type=int, default=24)
    parser.add_argument('--quality', choices=('preview', 'production'), default='preview')
    args = parser.parse_args(argv)
    if args.frames < 24 or args.frames > 600:
        raise SystemExit('frames must be between 24 and 600')
    if args.fps not in (24, 25, 30):
        raise SystemExit('fps must be 24, 25, or 30')
    return args


def material(name, color, metallic=0.0, roughness=0.4, emission=0.0):
    mat = bpy.data.materials.new(name)
    mat.diffuse_color = (*color, 1.0)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get('Principled BSDF')
    bsdf.inputs['Base Color'].default_value = (*color, 1.0)
    bsdf.inputs['Metallic'].default_value = metallic
    bsdf.inputs['Roughness'].default_value = roughness
    if emission:
        bsdf.inputs['Emission Color'].default_value = (*color, 1.0)
        bsdf.inputs['Emission Strength'].default_value = emission
    return mat


def add_area(name, location, energy, color, size):
    bpy.ops.object.light_add(type='AREA', location=location)
    light = bpy.context.object
    light.name = name
    light.data.energy = energy
    light.data.color = color
    light.data.shape = 'DISK'
    light.data.size = size
    direction = Vector((0, 0, 0)) - light.location
    light.rotation_euler = direction.to_track_quat('-Z', 'Y').to_euler()


def main():
    args = arguments()
    bpy.ops.object.select_all(action='SELECT')
    bpy.ops.object.delete(use_global=False)
    scene = bpy.context.scene
    scene.render.engine = 'BLENDER_EEVEE'
    scene.render.resolution_x = 1280
    scene.render.resolution_y = 720
    # Preview renders trade some pixel detail for a much shorter cloud-run time.
    scene.render.resolution_percentage = 50 if args.quality == 'preview' else 100
    if hasattr(scene, 'eevee') and hasattr(scene.eevee, 'taa_render_samples'):
        scene.eevee.taa_render_samples = 12 if args.quality == 'preview' else 64
    scene.render.fps = args.fps
    scene.frame_start = 1
    scene.frame_end = args.frames
    # Blender 5.0 filters file formats by media type; select VIDEO first.
    if hasattr(scene.render.image_settings, 'media_type'):
        scene.render.image_settings.media_type = 'VIDEO'
    scene.render.image_settings.color_mode = 'RGB'
    scene.render.image_settings.file_format = 'FFMPEG'
    scene.render.ffmpeg.format = 'MPEG4'
    scene.render.ffmpeg.codec = 'H264'
    scene.render.ffmpeg.constant_rate_factor = 'MEDIUM'
    scene.render.ffmpeg.ffmpeg_preset = 'GOOD'
    scene.render.filepath = os.path.abspath(args.output)
    scene.render.use_file_extension = True
    scene.world.color = (0.012, 0.018, 0.04)
    scene.view_settings.view_transform = 'AgX'

    gold = material('MA | warm gold', (0.95, 0.48, 0.12), 0.72, 0.22)
    blue = material('MA | deep electric blue', (0.025, 0.18, 0.62), 0.55, 0.24, 0.15)
    floor_mat = material('MA | midnight', (0.008, 0.014, 0.035), 0.28, 0.32)
    white = material('MA | lettering', (0.82, 0.9, 1.0), 0.25, 0.28, 0.25)

    bpy.ops.mesh.primitive_plane_add(size=200, location=(0, 0, -1.15))
    bpy.context.object.name = 'Midnight stage'
    bpy.context.object.data.materials.append(floor_mat)

    bpy.ops.mesh.primitive_torus_add(major_radius=2.15, minor_radius=0.055, major_segments=96, minor_segments=12, location=(0, 0, 0))
    ring = bpy.context.object
    ring.name = 'Orbit | gold'
    ring.data.materials.append(gold)
    ring.rotation_euler[0] = math.radians(68)
    ring.keyframe_insert(data_path='rotation_euler', frame=1)
    ring.rotation_euler[2] = math.tau
    ring.keyframe_insert(data_path='rotation_euler', frame=args.frames)

    bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=3, radius=0.9, location=(0, 0, 0))
    core = bpy.context.object
    core.name = 'Cinematic core'
    core.data.materials.append(blue)
    core.scale = (0.78, 0.78, 0.78)
    core.keyframe_insert(data_path='scale', frame=1)
    core.scale = (1.0, 1.0, 1.0)
    core.keyframe_insert(data_path='scale', frame=args.frames // 2)
    core.scale = (0.78, 0.78, 0.78)
    core.keyframe_insert(data_path='scale', frame=args.frames)

    bpy.ops.object.text_add(location=(0, -0.05, -2.0), rotation=(math.radians(68), 0, 0))
    title = bpy.context.object
    title.name = 'MA CINEMA ENGINE'
    title.data.body = 'MA  CINEMA'
    title.data.align_x = 'CENTER'
    title.data.align_y = 'CENTER'
    title.data.size = 0.72
    title.data.extrude = 0.012
    title.data.materials.append(white)

    bpy.ops.object.text_add(location=(0, -0.05, -2.65), rotation=(math.radians(68), 0, 0))
    subtitle = bpy.context.object
    subtitle.name = 'Cloud rendering subtitle'
    subtitle.data.body = 'A CLOUD-NATIVE CREATIVE ENGINE'
    subtitle.data.align_x = 'CENTER'
    subtitle.data.align_y = 'CENTER'
    subtitle.data.size = 0.19
    subtitle.data.materials.append(gold)

    bpy.ops.object.camera_add(location=(0, -8.8, 3.1))
    camera = bpy.context.object
    camera.name = 'Cinema camera'
    target = Vector((0, 0, -0.35))
    camera.rotation_euler = (target - camera.location).to_track_quat('-Z', 'Y').to_euler()
    camera.data.lens = 48
    scene.camera = camera
    camera.location.x = -0.45
    camera.keyframe_insert(data_path='location', frame=1)
    camera.location.x = 0.45
    camera.keyframe_insert(data_path='location', frame=args.frames)

    add_area('Key | softbox', (1, -4, 5), 1150, (0.55, 0.72, 1.0), 5)
    add_area('Rim | amber', (-4, 1, 2), 950, (1.0, 0.32, 0.08), 3)
    add_area('Fill | blue', (4, 2, 1), 800, (0.12, 0.32, 1.0), 3)

    # Blender's default keyframe interpolation is Bezier. Avoid legacy
    # Action.fcurves access: Blender 5.0 uses layered/slotted Actions.

    scene.frame_set(1)
    bpy.ops.render.render(animation=True)
    print('MA_CINEMA_OUTPUT=' + os.path.abspath(args.output))


if __name__ == '__main__':
    main()
