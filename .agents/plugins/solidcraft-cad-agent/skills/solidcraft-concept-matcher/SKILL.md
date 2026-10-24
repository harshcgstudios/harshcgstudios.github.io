---
name: solidcraft-concept-matcher
description: >-
  Autonomous Concept-to-CAD reconstruction agent skill for SolidCraft.
  Segments concept images, generates TRELLIS 2 volumetric concept meshes,
  slices concept meshes into exact 2D sketches/primitives, drives SolidCraft
  live via MCP (solidcraft-cli mcp --connect 127.0.0.1:7878), and bevels
  the resulting B-Rep CAD model in Blender for VFX production.
---

# SolidCraft Autonomous Concept-to-CAD Matcher

Use this skill whenever the user provides a concept image or a 3D concept mesh (e.g. from **TRELLIS 2**) and wants to reconstruct it as a clean, parametric **SolidCraft** CAD model and/or finish it into a beveled **Blender VFX production hard-surface asset**.

---

## 1. Live Connection Architecture (Running Inside SolidCraft)

SolidCraft exposes a unified command engine across its GUI, CLI (`solidcraft-cli`), and built-in MCP server:

1. **Launch SolidCraft Desktop with Control Port Enabled**:
   ```bash
   solidcraft --control 7878 &
   ```
2. **Bridge MCP Server to the Active SolidCraft Window**:
   ```bash
   solidcraft-cli mcp --connect 127.0.0.1:7878
   ```
   Every tool call (`execute`, `batch`, `set_parameter`, `inspect_design`, `measure`, `body_topology`, `screenshot`, `export`) executes live inside the open SolidCraft viewport and feature timeline.

---

## 2. Autonomous 4-Stage Reconstruction Protocol

### Stage 1: Semantic Part Decomposition
- Never feed an entire multi-part assembly as a single merged blob.
- Run `src/stage1_concept_segmentation.py` to segment the concept image into functional hard-surface sub-assemblies (e.g., Base Pad, Structural Strut, Upper Cowl Housing, Hydraulic Cylinder/Actuator) and extract kinematic pivot coordinates.

### Stage 2: TRELLIS 2 Volumetric Concept Generation
- Generate per-segment 3D concept meshes (`outputs/stage2_trellis_meshes/*.obj`).
- These meshes capture spatial proportions, depth, and silhouette, serving as the 3D spatial reference target.

### Stage 3: Geometric Slice Extraction & SolidCraft CAD Reconstruction
1. **Run the Concept Mesh Analyzer (`src/solidcraft_agent/mesh_analyzer.py`)**:
   - Computes exact 3D bounding boxes, symmetry planes, principal axes, cross-sectional 2D polygon slices (`YZ`, `XY`, `XZ`), cylindrical shaft/boss centers & radii, and recessed pocket depths from the TRELLIS `.obj` meshes.
2. **Execute Parametric SolidCraft Commands (`batch` / `execute`)**:
   - **`sketch.create`**: `{ "plane": "YZ", "offset": 0.0, "name": "Base_Profile" }`
   - **`sketch.line` / `sketch.rectangle.two_point` / `sketch.circle.center` / `sketch.arc.three_point`**: Draw exact 2D profiles extracted by `mesh_analyzer.py`.
   - **`sketch.dimension` & `sketch.constraint.*`**: Lock key parametric dimensions (`coincident`, `horizontal_vertical`, `tangent`, `concentric`, `symmetric`).
   - **`sketch.finish`**: Exit sketch mode.
   - **`solid.extrude`**: Extrude closed profiles into 3D bodies (`distance`, `direction`, `convention`).
   - **`solid.cut` / `solid.hole`**: Carve weight-relief pockets, clevis slots, and mounting pin bores.
   - **`solid.revolve` / `solid.cylinder`**: Construct hydraulic barrels, stepped gland collars, piston shafts, and concentric bearing bosses.
3. **Verify via `measure`, `body_topology`, and `screenshot`**:
   - Query `measure` to compare CAD volume and bounding box against the TRELLIS reference mesh.
   - Capture viewport snapshots via `screenshot` and refine parameters with `set_parameter` if volumetric IoU < 92%.
4. **Export Clean CAD Geometry**:
   - Call `export` to write `.step` (AP242) and high-density `.obj` / `.stl` files.

### Stage 4: Blender VFX Hard-Surface Beveling & LookDev
- Run headless Blender (`blender -b -P src/build_mech_leg_stages.py`) to apply:
  - `BEVEL` modifier (`limit_method='ANGLE'`, `angle_limit=32°`, `segments=3`, `profile=0.7`, `harden_normals=True`)
  - `WEIGHTED_NORMAL` modifier (`keep_sharp=True`)
  - Cycles `ShaderNodeBevel` micro-fillets + procedural weathered steel & chrome shaders.
