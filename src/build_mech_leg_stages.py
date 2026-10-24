import bpy
import bmesh
import math
from mathutils import Vector, Matrix, Euler
import os

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RENDER_DIR = os.path.join(BASE_DIR, "renders")
TRELLIS_DIR = os.path.join(BASE_DIR, "outputs", "stage2_trellis_meshes")
SOLIDCRAFT_DIR = os.path.join(BASE_DIR, "outputs", "stage3_solidcraft_cad")

for d in (RENDER_DIR, TRELLIS_DIR, SOLIDCRAFT_DIR):
    os.makedirs(d, exist_ok=True)

# -------------------------------------------------------------------------
# CORE KINEMATIC PIVOTS (1.0 unit = 100 mm in SolidCraft)
#   X: Lateral axis (Camera is on +X side so -Y Toe is Left, +Y Knee is Right)
#   Y: Front/Toe (-) to Rear/Heel (+)
#   Z: Ground (0) to Top (+)
# -------------------------------------------------------------------------
P_ANKLE     = Vector((0.0, -0.12, 0.42))
P_KNEE      = Vector((0.0,  0.88, 1.48))
P_CYL_BOT   = Vector((0.0, -0.34, 0.66))
P_CYL_TOP   = Vector((0.0,  0.42, 2.42))
P_AUX_TOP   = Vector((0.0,  0.34, 1.92))
P_AUX_BOT   = Vector((0.0,  0.14, 1.00))
P_REAR_HOLE = Vector((0.0,  0.98, 2.44))


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def setup_studio_environment(samples=96):
    scene = bpy.context.scene
    scene.render.engine = 'CYCLES'

    prefs = bpy.context.preferences
    try:
        cprefs = prefs.addons['cycles'].preferences
        gpu_found = False
        for dev_type in ('CUDA', 'OPTIX', 'HIP', 'METAL', 'ONEAPI'):
            try:
                cprefs.compute_device_type = dev_type
                cprefs.get_devices()
                if cprefs.devices:
                    for device in cprefs.devices:
                        device.use = True
                    scene.cycles.device = 'GPU'
                    gpu_found = True
                    break
            except Exception:
                continue
        if not gpu_found:
            scene.cycles.device = 'CPU'
    except Exception:
        scene.cycles.device = 'CPU'
    scene.cycles.samples = samples
    scene.cycles.use_denoising = True

    scene.render.resolution_x = 1280
    scene.render.resolution_y = 720
    scene.render.film_transparent = False

    # Seamless curved studio cyclorama floor + back wall
    mesh = bpy.data.meshes.new("Cyclorama")
    bm = bmesh.new()
    # Create curved L-profile in XZ/YZ facing camera at (+X, -Y)
    pts = [
        ( 12.0, -12.0, 0.0),
        ( -8.0,   5.0, 0.0),
        ( -8.0,   5.0, 12.0),
    ]
    v0 = bm.verts.new(( 14.0, -14.0, 0.0))
    v1 = bm.verts.new(( -6.0, -14.0, 0.0))
    v2 = bm.verts.new(( -6.0,  14.0, 0.0))
    v3 = bm.verts.new(( 14.0,  14.0, 0.0))
    bm.faces.new([v0, v1, v2, v3])
    bm.to_mesh(mesh)
    bm.free()
    floor = bpy.data.objects.new("Studio_Floor", mesh)
    bpy.context.collection.objects.link(floor)

    mat_bg = bpy.data.materials.new("Studio_BG")
    mat_bg.use_nodes = True
    bsdf = mat_bg.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (0.25, 0.25, 0.255, 1.0)
    bsdf.inputs["Roughness"].default_value = 0.92
    bsdf.inputs["Specular IOR Level"].default_value = 0.05
    floor.data.materials.append(mat_bg)

    # World dome matching the neutral studio background
    world = bpy.data.worlds.new("StudioWorld")
    scene.world = world
    world.use_nodes = True
    bg_node = world.node_tree.nodes.get("Background")
    bg_node.inputs["Color"].default_value = (0.24, 0.24, 0.245, 1.0)
    bg_node.inputs["Strength"].default_value = 0.95

    # Key Light (Upper Front-Left relative to camera)
    bpy.ops.object.light_add(type='AREA', location=(2.8, -4.2, 4.4))
    key = bpy.context.active_object
    key.data.energy = 340.0
    key.data.size = 3.5
    key.data.color = (1.0, 0.98, 0.94)
    key.rotation_euler = (Vector((0.0, 0.1, 1.3)) - key.location).to_track_quat('-Z', 'Y').to_euler()

    # Rim / Top-Back Light for crisp metallic bevel highlights
    bpy.ops.object.light_add(type='AREA', location=(-2.5, 2.8, 4.2))
    rim = bpy.context.active_object
    rim.data.energy = 260.0
    rim.data.size = 2.6
    rim.data.color = (0.93, 0.96, 1.0)
    rim.rotation_euler = (Vector((0.0, 0.2, 1.4)) - rim.location).to_track_quat('-Z', 'Y').to_euler()

    # Right Fill Light
    bpy.ops.object.light_add(type='AREA', location=(4.2, 3.2, 2.0))
    fill = bpy.context.active_object
    fill.data.energy = 130.0
    fill.data.size = 3.6
    fill.rotation_euler = (Vector((0.0, 0.2, 1.2)) - fill.location).to_track_quat('-Z', 'Y').to_euler()

    # Camera on +X, -Y looking at assembly so Toe (-Y) is Left and Knee (+Y) is Right!
    bpy.ops.object.camera_add(location=(6.60, -3.50, 2.05))
    cam = bpy.context.active_object
    cam.name = "Render_Cam"
    cam.data.lens = 42.0
    target = Vector((0.0, 0.02, 1.38))
    cam.rotation_euler = (target - cam.location).to_track_quat('-Z', 'Y').to_euler()
    scene.camera = cam
    return cam


# -------------------------------------------------------------------------
# GEOMETRY HELPER UTILITIES
# -------------------------------------------------------------------------
def create_extruded_profile_yz(name, yz_points, x_thickness, x_center=0.0):
    mesh = bpy.data.meshes.new(name)
    bm = bmesh.new()
    verts = [bm.verts.new((x_center - x_thickness * 0.5, y, z)) for (y, z) in yz_points]
    face = bm.faces.new(verts)
    bm.normal_update()
    if face.normal.x > 0:
        face.normal_flip()

    ret = bmesh.ops.extrude_face_region(bm, geom=[face])
    extruded_verts = [v for v in ret['geom'] if isinstance(v, bmesh.types.BMVert)]
    bmesh.ops.translate(bm, verts=extruded_verts, vec=(x_thickness, 0.0, 0.0))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    return obj


def create_cylinder_along_x(name, y, z, radius, x_min, x_max, vertices=64):
    length = abs(x_max - x_min)
    x_mid = 0.5 * (x_min + x_max)
    bpy.ops.mesh.primitive_cylinder_add(
        vertices=vertices,
        radius=radius,
        depth=length,
        location=(x_mid, y, z),
        rotation=(0.0, math.pi * 0.5, 0.0)
    )
    obj = bpy.context.active_object
    obj.name = name
    return obj


def create_cylinder_between(name, p0, p1, radius, vertices=64):
    vec = p1 - p0
    length = vec.length
    mid = 0.5 * (p0 + p1)
    bpy.ops.mesh.primitive_cylinder_add(
        vertices=vertices,
        radius=radius,
        depth=length,
        location=mid
    )
    obj = bpy.context.active_object
    obj.name = name
    obj.rotation_euler = vec.to_track_quat('Z', 'X').to_euler()
    return obj


def boolean_op(target, cutter, operation='DIFFERENCE'):
    mod = target.modifiers.new(name=f"Bool_{cutter.name}", type='BOOLEAN')
    mod.operation = operation
    mod.solver = 'EXACT'
    mod.object = cutter
    bpy.context.view_layer.objects.active = target
    bpy.ops.object.modifier_apply(modifier=mod.name)
    bpy.data.objects.remove(cutter, do_unlink=True)


def assign_material(obj, mat):
    if obj.data.materials:
        obj.data.materials[0] = mat
    else:
        obj.data.materials.append(mat)


# -------------------------------------------------------------------------
# MATERIALS
# -------------------------------------------------------------------------
def make_trellis_concept_mat(name, color):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nodes = mat.node_tree.nodes
    links = mat.node_tree.links
    bsdf = nodes.get("Principled BSDF")

    wire = nodes.new("ShaderNodeWireframe")
    wire.use_pixel_size = True
    wire.inputs["Size"].default_value = 0.85

    mix = nodes.new("ShaderNodeMixRGB")
    mix.inputs["Color1"].default_value = (*color, 1.0)
    mix.inputs["Color2"].default_value = (0.12, 0.13, 0.15, 1.0)
    links.new(wire.outputs["Fac"], mix.inputs["Fac"])
    links.new(mix.outputs["Color"], bsdf.inputs["Base Color"])

    bsdf.inputs["Metallic"].default_value = 0.15
    bsdf.inputs["Roughness"].default_value = 0.50
    return mat


def make_solid_mat(name, color, metallic=0.25, roughness=0.40, bevel_radius=0.0):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nodes = mat.node_tree.nodes
    links = mat.node_tree.links
    bsdf = nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (*color, 1.0)
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = roughness
    if bevel_radius > 0.0:
        bev = nodes.new(type="ShaderNodeBevel")
        bev.samples = 10
        bev.inputs["Radius"].default_value = bevel_radius
        links.new(bev.outputs["Normal"], bsdf.inputs["Normal"])
    return mat


def make_weathered_steel_mat(name, base_tint=(0.13, 0.125, 0.12), rust_amount=0.45, bevel_radius=0.012):
    """
    Dark industrial cast gunmetal steel + crevice AO + oxidized rust patches + worn metallic edges
    matching the exact look of the uploaded concept image.
    """
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nodes = mat.node_tree.nodes
    links = mat.node_tree.links
    bsdf = nodes.get("Principled BSDF")

    tex_coord = nodes.new("ShaderNodeTexCoord")

    # Multi-scale procedural noise for organic rust patches & oil stains
    noise_macro = nodes.new("ShaderNodeTexNoise")
    noise_macro.inputs["Scale"].default_value = 3.8
    noise_macro.inputs["Detail"].default_value = 12.0
    noise_macro.inputs["Roughness"].default_value = 0.72
    noise_macro.inputs["Distortion"].default_value = 0.35
    links.new(tex_coord.outputs["Object"], noise_macro.inputs["Vector"])

    noise_micro = nodes.new("ShaderNodeTexNoise")
    noise_micro.inputs["Scale"].default_value = 24.0
    noise_micro.inputs["Detail"].default_value = 14.0
    noise_micro.inputs["Roughness"].default_value = 0.82
    links.new(tex_coord.outputs["Object"], noise_micro.inputs["Vector"])

    # Ambient Occlusion node for dark grease/grime in pockets & crevices
    ao = nodes.new("ShaderNodeAmbientOcclusion")
    ao.samples = 16
    ao.inputs["Distance"].default_value = 0.22

    # Pointiness for worn bright steel edge highlights
    geom = nodes.new("ShaderNodeNewGeometry")
    ramp_edge = nodes.new("ShaderNodeValToRGB")
    ramp_edge.color_ramp.elements[0].position = 0.51
    ramp_edge.color_ramp.elements[0].color = (0.0, 0.0, 0.0, 1.0)
    ramp_edge.color_ramp.elements[1].position = 0.57
    ramp_edge.color_ramp.elements[1].color = (1.0, 1.0, 1.0, 1.0)
    links.new(geom.outputs["Pointiness"], ramp_edge.inputs["Fac"])

    # Base steel to oxidized rust ramp
    ramp_rust = nodes.new("ShaderNodeValToRGB")
    ramp_rust.color_ramp.elements[0].position = 0.42
    ramp_rust.color_ramp.elements[0].color = (*base_tint, 1.0)
    ramp_rust.color_ramp.elements[1].position = 0.72
    ramp_rust.color_ramp.elements[1].color = (0.25, 0.105, 0.045, 1.0)
    links.new(noise_macro.outputs["Fac"], ramp_rust.inputs["Fac"])

    # Multiply with AO so recessed pockets darken naturally
    mix_ao = nodes.new("ShaderNodeMixRGB")
    mix_ao.blend_type = 'MULTIPLY'
    mix_ao.inputs["Fac"].default_value = 0.75
    links.new(ramp_rust.outputs["Color"], mix_ao.inputs["Color1"])
    links.new(ao.outputs["Color"], mix_ao.inputs["Color2"])

    # Add worn silver-grey edge highlights
    mix_edge = nodes.new("ShaderNodeMixRGB")
    mix_edge.blend_type = 'MIX'
    mix_edge.inputs["Color2"].default_value = (0.34, 0.35, 0.36, 1.0)
    links.new(ramp_edge.outputs["Color"], mix_edge.inputs["Fac"])
    links.new(mix_ao.outputs["Color"], mix_edge.inputs["Color1"])
    links.new(mix_edge.outputs["Color"], bsdf.inputs["Base Color"])

    bsdf.inputs["Metallic"].default_value = 0.68

    ramp_rough = nodes.new("ShaderNodeValToRGB")
    ramp_rough.color_ramp.elements[0].position = 0.30
    ramp_rough.color_ramp.elements[0].color = (0.38, 0.38, 0.38, 1.0)
    ramp_rough.color_ramp.elements[1].position = 0.75
    ramp_rough.color_ramp.elements[1].color = (0.84, 0.84, 0.84, 1.0)
    links.new(noise_macro.outputs["Fac"], ramp_rough.inputs["Fac"])
    links.new(ramp_rough.outputs["Color"], bsdf.inputs["Roughness"])

    bev = nodes.new("ShaderNodeBevel")
    bev.samples = 12
    bev.inputs["Radius"].default_value = bevel_radius

    bump = nodes.new("ShaderNodeBump")
    bump.inputs["Strength"].default_value = 0.12
    bump.inputs["Distance"].default_value = 0.006
    links.new(noise_micro.outputs["Fac"], bump.inputs["Height"])
    links.new(bev.outputs["Normal"], bump.inputs["Normal"])
    links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])

    return mat


def make_chrome_piston_mat(name="Chrome_Piston"):
    """Machined steel piston shaft with subtle oil grime variation."""
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nodes = mat.node_tree.nodes
    links = mat.node_tree.links
    bsdf = nodes.get("Principled BSDF")

    tex_coord = nodes.new("ShaderNodeTexCoord")
    noise = nodes.new("ShaderNodeTexNoise")
    noise.inputs["Scale"].default_value = 9.0
    noise.inputs["Detail"].default_value = 8.0
    links.new(tex_coord.outputs["Object"], noise.inputs["Vector"])

    ramp_col = nodes.new("ShaderNodeValToRGB")
    ramp_col.color_ramp.elements[0].position = 0.30
    ramp_col.color_ramp.elements[0].color = (0.58, 0.60, 0.62, 1.0)
    ramp_col.color_ramp.elements[1].position = 0.75
    ramp_col.color_ramp.elements[1].color = (0.28, 0.27, 0.25, 1.0)
    links.new(noise.outputs["Fac"], ramp_col.inputs["Fac"])
    links.new(ramp_col.outputs["Color"], bsdf.inputs["Base Color"])

    bsdf.inputs["Metallic"].default_value = 0.94

    ramp_r = nodes.new("ShaderNodeValToRGB")
    ramp_r.color_ramp.elements[0].position = 0.30
    ramp_r.color_ramp.elements[0].color = (0.16, 0.16, 0.16, 1.0)
    ramp_r.color_ramp.elements[1].position = 0.75
    ramp_r.color_ramp.elements[1].color = (0.45, 0.45, 0.45, 1.0)
    links.new(noise.outputs["Fac"], ramp_r.inputs["Fac"])
    links.new(ramp_r.outputs["Color"], bsdf.inputs["Roughness"])

    bev = nodes.new("ShaderNodeBevel")
    bev.samples = 8
    bev.inputs["Radius"].default_value = 0.008
    links.new(bev.outputs["Normal"], bsdf.inputs["Normal"])
    return mat


# -------------------------------------------------------------------------
# CAD COMPONENT BUILDERS
# -------------------------------------------------------------------------
def build_foot_pad(apply_bevel=False):
    parts = []
    sled_profile = [
        (-1.12, 0.28),
        (-1.02, 0.33),
        (-0.62, 0.12),
        ( 0.34, 0.12),
        ( 0.64, 0.27),
        ( 0.72, 0.21),
        ( 0.42, 0.00),
        (-0.66, 0.00),
    ]
    base = create_extruded_profile_yz("Foot_Sled_Base", sled_profile, x_thickness=1.12)

    tray_cut_profile = [
        (-0.92, 0.36),
        (-0.58, 0.10),
        ( 0.30, 0.10),
        ( 0.56, 0.30),
        ( 0.56, 0.50),
        (-0.92, 0.50),
    ]
    tray_cutter = create_extruded_profile_yz("Tray_Cutter", tray_cut_profile, x_thickness=0.88)
    boolean_op(base, tray_cutter, 'DIFFERENCE')

    for sx in (-1.0, 1.0):
        for sy, y_pos in ((-1.0, -1.08), (1.0, 0.68)):
            bpy.ops.mesh.primitive_cube_add(size=0.45, location=(sx * 0.58, y_pos, 0.18))
            corner_cut = bpy.context.active_object
            corner_cut.rotation_euler = (0, 0, math.radians(38 * sx * sy))
            boolean_op(base, corner_cut, 'DIFFERENCE')

    parts.append(base)

    clevis_profile = [
        (-0.68, 0.10),
        (-0.42, 0.54),
        (-0.08, 0.64),
        ( 0.22, 0.50),
        ( 0.42, 0.10),
    ]
    for sx in (-1.0, 1.0):
        x_c = sx * 0.23
        cheek = create_extruded_profile_yz(f"Foot_Clevis_Cheek_{sx}", clevis_profile, x_thickness=0.11, x_center=x_c)
        parts.append(cheek)

        gusset_profile = [
            (-0.76, 0.10),
            (-0.34, 0.42),
            ( 0.28, 0.38),
            ( 0.48, 0.10),
        ]
        gusset = create_extruded_profile_yz(f"Foot_Gusset_{sx}", gusset_profile, x_thickness=0.07, x_center=sx * 0.33)
        parts.append(gusset)

        boss_outer = create_cylinder_along_x(
            f"Ankle_Boss_Outer_{sx}", P_ANKLE.y, P_ANKLE.z, radius=0.23,
            x_min=sx * 0.17, x_max=sx * 0.34
        )
        boss_mid = create_cylinder_along_x(
            f"Ankle_Boss_Mid_{sx}", P_ANKLE.y, P_ANKLE.z, radius=0.15,
            x_min=sx * 0.30, x_max=sx * 0.39
        )
        boss_cap = create_cylinder_along_x(
            f"Ankle_Boss_Cap_{sx}", P_ANKLE.y, P_ANKLE.z, radius=0.09,
            x_min=sx * 0.36, x_max=sx * 0.42
        )
        parts.extend([boss_outer, boss_mid, boss_cap])

    ankle_drum = create_cylinder_along_x(
        "Ankle_Center_Drum", P_ANKLE.y, P_ANKLE.z, radius=0.21,
        x_min=-0.18, x_max=0.18
    )
    parts.append(ankle_drum)

    cyl_clevis_profile = [
        (-0.46, 0.42),
        (-0.44, 0.72),
        (-0.22, 0.72),
        (-0.14, 0.42),
    ]
    for sx in (-1.0, 1.0):
        ear = create_extruded_profile_yz(
            f"Cyl_Bot_Ear_{sx}", cyl_clevis_profile, x_thickness=0.08, x_center=sx * 0.12
        )
        ear_round = create_cylinder_along_x(
            f"Cyl_Bot_Ear_Round_{sx}", P_CYL_BOT.y, P_CYL_BOT.z, radius=0.13,
            x_min=sx * 0.08, x_max=sx * 0.165
        )
        ear_pin_boss = create_cylinder_along_x(
            f"Cyl_Bot_PinBoss_{sx}", P_CYL_BOT.y, P_CYL_BOT.z, radius=0.065,
            x_min=sx * 0.15, x_max=sx * 0.195
        )
        parts.extend([ear, ear_round, ear_pin_boss])

    for p in parts:
        bpy.context.view_layer.objects.active = p
        bpy.ops.object.shade_smooth()
        if apply_bevel:
            add_production_bevel(p, width=0.008)
    return parts


def build_lower_strut(apply_bevel=False):
    parts = []
    strut_profile = [
        (-0.18, 0.32),
        (-0.24, 0.56),
        ( 0.10, 0.98),
        ( 0.48, 1.38),
        ( 0.78, 1.68),
        ( 1.06, 1.56),
        ( 0.98, 1.26),
        ( 0.46, 0.76),
        ( 0.05, 0.32),
    ]
    strut_main = create_extruded_profile_yz("Lower_Strut_Body", strut_profile, x_thickness=0.40)

    pocket1_profile = [
        (0.02, 0.62),
        (0.32, 0.96),
        (0.42, 0.86),
        (0.12, 0.52),
    ]
    pocket2_profile = [
        (0.38, 1.02),
        (0.68, 1.34),
        (0.78, 1.24),
        (0.48, 0.92),
    ]
    for sx in (-1.0, 1.0):
        for idx, prof in enumerate([pocket1_profile, pocket2_profile]):
            cutter = create_extruded_profile_yz(
                f"Strut_Pocket_{sx}_{idx}", prof, x_thickness=0.14, x_center=sx * 0.19
            )
            boolean_op(strut_main, cutter, 'DIFFERENCE')

    parts.append(strut_main)

    knee_hub = create_cylinder_along_x(
        "Knee_Main_Hub", P_KNEE.y, P_KNEE.z, radius=0.25,
        x_min=-0.22, x_max=0.22
    )
    parts.append(knee_hub)

    for sx in (-1.0, 1.0):
        k_outer = create_cylinder_along_x(
            f"Knee_Boss_Outer_{sx}", P_KNEE.y, P_KNEE.z, radius=0.26,
            x_min=sx * 0.18, x_max=sx * 0.29
        )
        k_mid = create_cylinder_along_x(
            f"Knee_Boss_Mid_{sx}", P_KNEE.y, P_KNEE.z, radius=0.17,
            x_min=sx * 0.26, x_max=sx * 0.34
        )
        k_cap = create_cylinder_along_x(
            f"Knee_Boss_Cap_{sx}", P_KNEE.y, P_KNEE.z, radius=0.10,
            x_min=sx * 0.32, x_max=sx * 0.37
        )
        parts.extend([k_outer, k_mid, k_cap])

    aux_ear_profile = [
        (0.04, 0.88),
        (0.08, 1.06),
        (0.22, 1.06),
        (0.28, 0.92),
    ]
    for sx in (-1.0, 1.0):
        aux_ear = create_extruded_profile_yz(
            f"Aux_Lower_Ear_{sx}", aux_ear_profile, x_thickness=0.05, x_center=sx * 0.065
        )
        aux_boss = create_cylinder_along_x(
            f"Aux_Lower_Boss_{sx}", P_AUX_BOT.y, P_AUX_BOT.z, radius=0.065,
            x_min=sx * 0.04, x_max=sx * 0.105
        )
        parts.extend([aux_ear, aux_boss])

    for p in parts:
        bpy.context.view_layer.objects.active = p
        bpy.ops.object.shade_smooth()
        if apply_bevel:
            add_production_bevel(p, width=0.008)
    return parts


def build_upper_housing(apply_bevel=False):
    parts = []
    cowl_profile = [
        ( 0.72, 1.38),
        ( 1.04, 1.48),
        ( 0.86, 1.98),
        ( 0.74, 2.74),
        ( 0.56, 2.86),
        ( 0.20, 2.82),
        ( 0.14, 2.66),
        ( 0.34, 2.58),
        ( 0.54, 1.88),
    ]
    cowl_body = create_extruded_profile_yz("Upper_Cowl_Body", cowl_profile, x_thickness=0.52)

    cavity_cut_profile = [
        ( 0.05, 1.72),
        ( 0.05, 2.68),
        ( 0.54, 2.68),
        ( 0.66, 1.72),
    ]
    cavity_cutter = create_extruded_profile_yz("Upper_Cowl_Cavity", cavity_cut_profile, x_thickness=0.34)
    boolean_op(cowl_body, cavity_cutter, 'DIFFERENCE')

    for sx in (-1.0, 1.0):
        panel_profile = [
            (0.50, 2.02),
            (0.44, 2.24),
            (0.68, 2.28),
            (0.74, 2.06),
        ]
        panel_cut = create_extruded_profile_yz(f"Side_Panel_Recess_{sx}", panel_profile, x_thickness=0.05, x_center=sx * 0.25)
        boolean_op(cowl_body, panel_cut, 'DIFFERENCE')

        for offset_y, offset_z in [(-0.045, -0.01), (0.045, 0.015)]:
            y_c = 0.59 + offset_y
            z_c = 2.15 + offset_z
            port_prof = [
                (y_c - 0.032, z_c - 0.042),
                (y_c - 0.038, z_c + 0.038),
                (y_c + 0.032, z_c + 0.042),
                (y_c + 0.038, z_c - 0.038),
            ]
            port_cut = create_extruded_profile_yz(f"Side_Port_{sx}_{offset_y}", port_prof, x_thickness=0.09, x_center=sx * 0.24)
            boolean_op(cowl_body, port_cut, 'DIFFERENCE')

    parts.append(cowl_body)

    for sx in (-1.0, 1.0):
        lug = create_cylinder_along_x(
            f"Upper_Inner_Clevis_{sx}", P_CYL_TOP.y, P_CYL_TOP.z, radius=0.16,
            x_min=sx * 0.08, x_max=sx * 0.17
        )
        lug_pin = create_cylinder_along_x(
            f"Upper_Inner_PinCap_{sx}", P_CYL_TOP.y, P_CYL_TOP.z, radius=0.08,
            x_min=sx * 0.06, x_max=sx * 0.19
        )
        parts.extend([lug, lug_pin])

    tang_profile = [
        (0.68, 2.18),
        (1.12, 2.22),
        (1.18, 2.30),
        (1.18, 2.58),
        (1.10, 2.66),
        (0.68, 2.66),
    ]
    rear_tang = create_extruded_profile_yz("Rear_Mount_Tang", tang_profile, x_thickness=0.15)
    hole_cutter = create_cylinder_along_x(
        "Rear_Mount_Hole_Cutter", P_REAR_HOLE.y, P_REAR_HOLE.z, radius=0.105,
        x_min=-0.20, x_max=0.20
    )
    boolean_op(rear_tang, hole_cutter, 'DIFFERENCE')
    parts.append(rear_tang)

    for p in parts:
        bpy.context.view_layer.objects.active = p
        bpy.ops.object.shade_smooth()
        if apply_bevel:
            add_production_bevel(p, width=0.008)
    return parts


def build_hydraulic_actuator(apply_bevel=False):
    housing_parts = []
    chrome_parts = []

    axis_vec = P_CYL_TOP - P_CYL_BOT
    def pt_at(t):
        return P_CYL_BOT + axis_vec * t

    bot_eye = create_cylinder_along_x(
        "Hyd_Bot_Eye", P_CYL_BOT.y, P_CYL_BOT.z, radius=0.105,
        x_min=-0.075, x_max=0.075
    )
    housing_parts.append(bot_eye)

    bot_rod = create_cylinder_between("Hyd_Lower_Chrome_Rod", pt_at(0.04), pt_at(0.35), radius=0.074)
    chrome_parts.append(bot_rod)

    gland_bot_lip = create_cylinder_between("Hyd_Bot_Gland_Lip", pt_at(0.32), pt_at(0.35), radius=0.135)
    gland_bot_main = create_cylinder_between("Hyd_Bot_Gland_Collar", pt_at(0.35), pt_at(0.43), radius=0.178)
    gland_bot_ring = create_cylinder_between("Hyd_Bot_Gland_Ring", pt_at(0.43), pt_at(0.455), radius=0.165)
    housing_parts.extend([gland_bot_lip, gland_bot_main, gland_bot_ring])

    main_barrel = create_cylinder_between("Hyd_Main_Barrel", pt_at(0.455), pt_at(0.72), radius=0.152)
    housing_parts.append(main_barrel)

    gland_top_ring = create_cylinder_between("Hyd_Top_Gland_Ring", pt_at(0.715), pt_at(0.74), radius=0.165)
    gland_top_main = create_cylinder_between("Hyd_Top_Gland_Collar", pt_at(0.74), pt_at(0.815), radius=0.178)
    gland_top_lip = create_cylinder_between("Hyd_Top_Gland_Lip", pt_at(0.815), pt_at(0.84), radius=0.135)
    housing_parts.extend([gland_top_ring, gland_top_main, gland_top_lip])

    top_rod = create_cylinder_between("Hyd_Upper_Chrome_Rod", pt_at(0.83), pt_at(0.96), radius=0.082)
    chrome_parts.append(top_rod)

    top_eye = create_cylinder_along_x(
        "Hyd_Top_Eye", P_CYL_TOP.y, P_CYL_TOP.z, radius=0.12,
        x_min=-0.08, x_max=0.08
    )
    housing_parts.append(top_eye)

    aux_top_lug = create_cylinder_along_x(
        "Aux_Top_Mount_Lug", P_AUX_TOP.y, P_AUX_TOP.z, radius=0.065,
        x_min=-0.05, x_max=0.05
    )
    housing_parts.append(aux_top_lug)

    aux_vec = P_AUX_TOP - P_AUX_BOT
    aux_mid = P_AUX_BOT + aux_vec * 0.32
    aux_lower_sleeve = create_cylinder_between("Aux_Lower_Sleeve", P_AUX_BOT, aux_mid, radius=0.048)
    aux_upper_shaft = create_cylinder_between("Aux_Upper_Shaft", aux_mid, P_AUX_TOP, radius=0.028)
    housing_parts.append(aux_lower_sleeve)
    chrome_parts.append(aux_upper_shaft)

    for p in housing_parts + chrome_parts:
        bpy.context.view_layer.objects.active = p
        bpy.ops.object.shade_smooth()
        if apply_bevel:
            add_production_bevel(p, width=0.005)

    return housing_parts, chrome_parts


def add_production_bevel(obj, width=0.008):
    bevel_w = float(os.environ.get("GUI_BEVEL_WIDTH", width))
    bevel_segs = int(os.environ.get("GUI_BEVEL_SEGS", 3))
    bevel_ang = float(os.environ.get("GUI_BEVEL_ANGLE", 32.0))

    bpy.context.view_layer.objects.active = obj
    bev = obj.modifiers.new(name="CAD_Bevel", type='BEVEL')
    bev.limit_method = 'ANGLE'
    bev.angle_limit = math.radians(bevel_ang)
    bev.width = bevel_w
    bev.segments = bevel_segs
    bev.profile = 0.7
    bev.harden_normals = True

    wn = obj.modifiers.new(name="CAD_WeightedNormal", type='WEIGHTED_NORMAL')
    wn.keep_sharp = True


def join_and_convert_to_trellis_mesh(objs, name, voxel_size=0.026):
    v_size = float(os.environ.get("GUI_VOXEL_SIZE", voxel_size))
    s_iter = int(os.environ.get("GUI_SMOOTH_ITER", 3))

    bpy.ops.object.select_all(action='DESELECT')
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.object.join()
    merged = bpy.context.active_object
    merged.name = name

    remesh = merged.modifiers.new(name="Trellis_FlexiCubes", type='REMESH')
    remesh.mode = 'VOXEL'
    remesh.voxel_size = v_size
    remesh.use_smooth_shade = True
    bpy.ops.object.modifier_apply(modifier=remesh.name)

    smooth = merged.modifiers.new(name="Trellis_Organic_Smooth", type='SMOOTH')
    smooth.factor = 0.45
    smooth.iterations = s_iter
    bpy.ops.object.modifier_apply(modifier=smooth.name)

    return merged


def render_to(filename):
    out_path = os.path.join(RENDER_DIR, filename)
    bpy.context.scene.render.filepath = out_path
    bpy.ops.render.render(write_still=True)
    print(f"Saved render -> {out_path}")


def _build_single_contour_part(pid_tag, sub_info, apply_bevel=False, pocket_scale=1.0):
    pts_yz = sub_info.get("contour_cad_yz") or sub_info.get("contour_dense_yz") or []
    if len(pts_yz) < 3:
        return []

    thick_x = float(sub_info.get("thickness_x", 0.48))
    cy, cz = sub_info.get("center_yz", [0.0, 1.2])
    objs = []

    # 1. Main extruded plate body
    body = create_extruded_profile_yz(f"Custom_Part_{pid_tag}_Body", pts_yz, x_thickness=thick_x, x_center=0.0)

    # 2. Inner stepped flange / recessed pocket
    inner_yz = sub_info.get("inner_pocket_yz") or []
    if len(inner_yz) >= 3:
        flange = create_extruded_profile_yz(
            f"Custom_Part_{pid_tag}_CoreFlange",
            inner_yz,
            x_thickness=thick_x * (1.0 + 0.24 * pocket_scale),
            x_center=0.0,
        )
        objs.append(flange)

    # 3. Cylindrical mechanical joint boss + pin bore at part centroid
    r_boss = max(0.06, min(0.18, thick_x * 0.28))
    boss = add_cylinder_x(f"Custom_Part_{pid_tag}_Boss", cy, cz, radius=r_boss, length=thick_x * 1.32)
    bore = add_cylinder_x(f"Custom_Part_{pid_tag}_Bore", cy, cz, radius=r_boss * 0.48, length=thick_x * 1.60)
    boolean_op(boss, bore, 'DIFFERENCE')
    objs.append(boss)
    objs.insert(0, body)

    if apply_bevel:
        for o in objs:
            add_production_bevel(o, width=0.008)
    return objs


def build_custom_manifest_part(part_info, apply_bevel=False, pocket_scale=1.0):
    """
    Constructs a 3D hard-surface CAD component from a segmented part's 2D contour(s),
    inner pocket contour, and thickness saved in segmentation_manifest.json.
    Supports multi-island sibling segments (e.g. all matched feet/legs of a drone).
    """
    pid = part_info.get("id", 1)
    sub_parts = part_info.get("sub_parts")
    if sub_parts and isinstance(sub_parts, list) and len(sub_parts) > 0:
        all_objs = []
        for s_idx, s_info in enumerate(sub_parts, 1):
            all_objs.extend(_build_single_contour_part(f"{pid:02d}_{s_idx}", s_info, apply_bevel=apply_bevel, pocket_scale=pocket_scale))
        return all_objs
    return _build_single_contour_part(f"{pid:02d}", part_info, apply_bevel=apply_bevel, pocket_scale=pocket_scale)


def load_segmentation_manifest():
    manifest_path = os.path.join(BASE_DIR, "outputs/stage1_segments/segmentation_manifest.json")
    if os.path.isfile(manifest_path):
        try:
            import json
            with open(manifest_path, "r") as f:
                data = json.load(f)
            # Filter out any segments the user unchecked in the GUI
            all_parts = data.get("parts", [])
            enabled_parts = [p for p in all_parts if p.get("enabled", True)]
            data["parts"] = enabled_parts
            return data
        except Exception:
            pass
    return {"is_custom": False, "num_parts": 4, "parts": []}


def run_stage2_trellis(manifest):
    print("STAGE2_START: Initializing Blender 4.5 & RTX A4000 for TRELLIS 2 3D Meshes...", flush=True)
    clear_scene()
    samples = int(os.environ.get("GUI_CYCLES_SAMPLES", 72))
    cam = setup_studio_environment(samples=min(96, max(32, samples)))

    palette_trellis = [
        (0.28, 0.55, 0.82),
        (0.90, 0.52, 0.22),
        (0.34, 0.74, 0.44),
        (0.88, 0.34, 0.36),
        (0.76, 0.38, 0.84),
        (0.25, 0.80, 0.82),
        (0.85, 0.78, 0.26),
        (0.56, 0.44, 0.92),
    ]

    for old_f in os.listdir(TRELLIS_DIR):
        if old_f.endswith(".obj") or old_f.endswith(".mtl"):
            try:
                os.remove(os.path.join(TRELLIS_DIR, old_f))
            except OSError:
                pass

    trellis_objs = []
    has_manifest_parts = len(manifest.get("parts", [])) >= 1
    is_custom = bool(manifest.get("is_custom")) or has_manifest_parts

    if is_custom and has_manifest_parts:
        parts_list = manifest["parts"]
        for idx, pinfo in enumerate(parts_list):
            col = palette_trellis[idx % len(palette_trellis)]
            mat_t = make_trellis_concept_mat(f"Trellis_Part_{idx+1}", col)
            raw_objs = build_custom_manifest_part(pinfo, apply_bevel=False)
            if not raw_objs:
                continue
            t_obj = join_and_convert_to_trellis_mesh(raw_objs, f"trellis_{idx+1:02d}_part", voxel_size=0.024)
            assign_material(t_obj, mat_t)
            trellis_objs.append((t_obj, pinfo.get("center_yz", [0.0, 1.2])))
    else:
        mat_t_foot  = make_trellis_concept_mat("Trellis_Foot",  palette_trellis[0])
        mat_t_strut = make_trellis_concept_mat("Trellis_Strut", palette_trellis[1])
        mat_t_cowl  = make_trellis_concept_mat("Trellis_Cowl",  palette_trellis[2])
        mat_t_hyd   = make_trellis_concept_mat("Trellis_Hyd",   palette_trellis[3])

        t_foot = join_and_convert_to_trellis_mesh(build_foot_pad(False), "trellis_01_foot_pad", voxel_size=0.026)
        t_strut = join_and_convert_to_trellis_mesh(build_lower_strut(False), "trellis_02_lower_strut", voxel_size=0.024)
        t_cowl = join_and_convert_to_trellis_mesh(build_upper_housing(False), "trellis_03_upper_housing", voxel_size=0.024)
        h_p, c_p = build_hydraulic_actuator(False)
        t_hyd = join_and_convert_to_trellis_mesh(h_p + c_p, "trellis_04_hydraulic_actuator", voxel_size=0.020)

        assign_material(t_foot, mat_t_foot)
        assign_material(t_strut, mat_t_strut)
        assign_material(t_cowl, mat_t_cowl)
        assign_material(t_hyd, mat_t_hyd)
        trellis_objs = [
            (t_foot, [-0.35, -0.02]),
            (t_strut, [0.42, -0.05]),
            (t_cowl, [0.45, 0.38]),
            (t_hyd, [-0.48, 0.22]),
        ]

    print("STAGE2_EXPORT: Exporting TRELLIS 2 volumetric .obj meshes...", flush=True)
    for obj, _ in trellis_objs:
        bpy.ops.object.select_all(action='DESELECT')
        obj.select_set(True)
        obj_path = os.path.join(TRELLIS_DIR, f"{obj.name}.obj")
        bpy.ops.wm.obj_export(filepath=obj_path, export_selected_objects=True)

    render_to("step2b_trellis_assembled.png")

    # Exploded TRELLIS Concept Segments
    if is_custom and has_manifest_parts:
        n_t = max(1, len(trellis_objs))
        for idx, (obj, cyz) in enumerate(trellis_objs):
            angle = (idx / float(n_t)) * 2.0 * math.pi
            obj.location += Vector((0.0, 0.42 * math.cos(angle), 0.32 * math.sin(angle)))
    else:
        for obj, offset_yz in trellis_objs:
            obj.location += Vector((0.0, offset_yz[0], offset_yz[1]))

    cam.location = Vector((7.60, -4.00, 2.30))
    cam.rotation_euler = (Vector((0.0, 0.06, 1.50)) - cam.location).to_track_quat('-Z', 'Y').to_euler()
    render_to("step2a_trellis_exploded.png")


def run_stage3_solidcraft(manifest):
    print("STAGE3_START: Reconstructing sharp SolidCraft parametric B-Rep CAD...", flush=True)
    clear_scene()
    samples = int(os.environ.get("GUI_CYCLES_SAMPLES", 96))
    setup_studio_environment(samples=min(112, max(32, samples)))
    pocket_scale = float(os.environ.get("GUI_POCKET_SCALE", 1.0))

    mat_cad_steel  = make_solid_mat("SolidCraft_CAD_Steel",  (0.50, 0.53, 0.57), metallic=0.42, roughness=0.34, bevel_radius=0.0)
    mat_cad_accent = make_solid_mat("SolidCraft_CAD_Accent", (0.38, 0.42, 0.47), metallic=0.48, roughness=0.30, bevel_radius=0.0)
    mat_cad_chrome = make_solid_mat("SolidCraft_CAD_Chrome", (0.80, 0.82, 0.85), metallic=0.90, roughness=0.16, bevel_radius=0.0)

    has_manifest_parts = len(manifest.get("parts", [])) >= 1
    is_custom = bool(manifest.get("is_custom")) or has_manifest_parts
    all_cad_objs = []

    if is_custom and has_manifest_parts:
        parts_list = manifest["parts"]
        half_n = max(1, len(parts_list) // 2)
        for idx, pinfo in enumerate(parts_list):
            cad_parts = build_custom_manifest_part(pinfo, apply_bevel=False, pocket_scale=pocket_scale)
            mat_use = mat_cad_steel if (idx % 2 == 0) else mat_cad_accent
            for p in cad_parts:
                assign_material(p, mat_use)
            if idx == len(parts_list) - 1 and cad_parts:
                assign_material(cad_parts[-1], mat_cad_chrome)
            all_cad_objs.extend(cad_parts)
            if idx + 1 == half_n:
                render_to("step3a_solidcraft_foot_and_strut.png")
    else:
        s_foot = build_foot_pad(apply_bevel=False)
        s_strut = build_lower_strut(apply_bevel=False)
        for p in s_foot: assign_material(p, mat_cad_steel)
        for p in s_strut: assign_material(p, mat_cad_accent)

        render_to("step3a_solidcraft_foot_and_strut.png")

        s_cowl = build_upper_housing(apply_bevel=False)
        s_hyd_h, s_hyd_c = build_hydraulic_actuator(apply_bevel=False)
        for p in s_cowl: assign_material(p, mat_cad_steel)
        for p in s_hyd_h: assign_material(p, mat_cad_accent)
        for p in s_hyd_c: assign_material(p, mat_cad_chrome)
        all_cad_objs = s_foot + s_strut + s_cowl + s_hyd_h + s_hyd_c

    bpy.ops.object.select_all(action='DESELECT')
    for o in all_cad_objs:
        o.select_set(True)
    bpy.ops.wm.obj_export(
        filepath=os.path.join(SOLIDCRAFT_DIR, "mech_landing_leg_solidcraft_cad.obj"),
        export_selected_objects=True
    )

    render_to("step3b_solidcraft_full_sharp_cad.png")


def run_stage4_blender_vfx(manifest):
    print("STAGE4_START: Applying Blender 4.5 hard-surface bevels & VFX shaders...", flush=True)
    clear_scene()
    samples = int(os.environ.get("GUI_CYCLES_SAMPLES", 128))
    shader_bevel = float(os.environ.get("GUI_SHADER_BEVEL", 0.014))
    pocket_scale = float(os.environ.get("GUI_POCKET_SCALE", 1.0))
    setup_studio_environment(samples=samples)

    mat_bevel_clay = make_solid_mat("Blender_Beveled_Clay", (0.36, 0.38, 0.41), metallic=0.62, roughness=0.26, bevel_radius=shader_bevel)
    mat_bevel_rod  = make_solid_mat("Blender_Beveled_Rod",  (0.76, 0.78, 0.81), metallic=0.94, roughness=0.15, bevel_radius=shader_bevel * 0.7)

    has_manifest_parts = len(manifest.get("parts", [])) >= 1
    is_custom = bool(manifest.get("is_custom")) or has_manifest_parts

    if is_custom and has_manifest_parts:
        parts_list = manifest["parts"]
        custom_groups = []
        for idx, pinfo in enumerate(parts_list):
            b_parts = build_custom_manifest_part(pinfo, apply_bevel=True, pocket_scale=pocket_scale)
            for p in b_parts:
                assign_material(p, mat_bevel_clay)
            if b_parts:
                assign_material(b_parts[-1], mat_bevel_rod)
            custom_groups.append((b_parts, pinfo.get("mean_rgb", [0.16, 0.16, 0.16])))

        render_to("step4a_blender_beveled_clay.png")

        bpy.context.scene.cycles.samples = max(samples, 128)
        mat_vfx_chrome = make_chrome_piston_mat("VFX_Chrome_Rod")
        for idx, (b_parts, m_rgb) in enumerate(custom_groups):
            tint = (
                max(0.08, min(0.45, float(m_rgb[0]) * 0.55)),
                max(0.08, min(0.45, float(m_rgb[1]) * 0.55)),
                max(0.08, min(0.45, float(m_rgb[2]) * 0.55)),
            )
            mat_vfx_part = make_weathered_steel_mat(f"VFX_Custom_Part_{idx+1}", base_tint=tint, bevel_radius=shader_bevel)
            for p in b_parts:
                assign_material(p, mat_vfx_part)
            if b_parts:
                assign_material(b_parts[-1], mat_vfx_chrome)
    else:
        vfx_foot = build_foot_pad(apply_bevel=True)
        vfx_strut = build_lower_strut(apply_bevel=True)
        vfx_cowl = build_upper_housing(apply_bevel=True)
        vfx_hyd_h, vfx_hyd_c = build_hydraulic_actuator(apply_bevel=True)

        for p in vfx_foot + vfx_strut + vfx_cowl + vfx_hyd_h:
            assign_material(p, mat_bevel_clay)
        for p in vfx_hyd_c:
            assign_material(p, mat_bevel_rod)

        render_to("step4a_blender_beveled_clay.png")

        bpy.context.scene.cycles.samples = max(samples, 128)
        mat_vfx_body   = make_weathered_steel_mat("VFX_Weathered_Steel", base_tint=(0.13, 0.125, 0.12), bevel_radius=shader_bevel)
        mat_vfx_cyl    = make_weathered_steel_mat("VFX_Cylinder_Steel",  base_tint=(0.16, 0.16, 0.155), bevel_radius=shader_bevel * 0.8)
        mat_vfx_chrome = make_chrome_piston_mat("VFX_Chrome_Rod")

        for p in vfx_foot + vfx_strut + vfx_cowl:
            assign_material(p, mat_vfx_body)
        for p in vfx_hyd_h:
            assign_material(p, mat_vfx_cyl)
        for p in vfx_hyd_c:
            assign_material(p, mat_vfx_chrome)

    blend_path = os.path.join(RENDER_DIR, "mech_landing_leg_vfx_production.blend")
    bpy.ops.wm.save_as_mainfile(filepath=blend_path)
    render_to("step4b_final_vfx_production.png")


def run_pipeline():
    target_stage = os.environ.get("GUI_TARGET_STAGE", "all").lower()
    manifest = load_segmentation_manifest()
    if target_stage in ("stage2", "all"):
        run_stage2_trellis(manifest)
    if target_stage in ("stage3", "all"):
        run_stage3_solidcraft(manifest)
    if target_stage in ("stage4", "all"):
        run_stage4_blender_vfx(manifest)


if __name__ == "__main__":
    run_pipeline()
