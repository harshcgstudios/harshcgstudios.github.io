# Concept-to-VFX Hard-Surface Studio (`solidcraft-agent`)

**100% Local, Open-Source Concept-to-CAD-to-VFX Hard-Surface Workflow (0 Cloud Credits / 0 API Tokens)**

Convert any 2D hard-surface concept image (mechs, drones, props, vehicles) into segmented RGBA part cutouts, volumetric **TRELLIS 2** 3D proxy meshes, parametric **SolidCraft B-Rep CAD**, and beveled + weathered **Blender 4.x Cycles** VFX renders.

---

## ✨ Key Features

1. **Stage 1 — Shadow-Free Part Segmentation + Interactive Point-Click Selection**:
   - Upload any custom concept image (`PNG` / `JPG`).
   - Automatically rejects studio floor cast shadows and separates mechanical sub-assemblies (e.g., drone landing legs/feet, rotors, chassis, pods).
   - **Interactive Tap-to-Segment**: Click/tap directly on any part in the main concept image (e.g., tap one foot of a drone) to automatically select that part and all matching sibling parts (`Auto-select matching parts`).
   - **Check / Uncheck Segments**: Toggle `☑ Included in 3D` / `☐ Excluded` on any segmented part card before generating 3D models.
2. **Stage 2 — TRELLIS 2 Volumetric 3D Proxy Meshes**:
   - Extrudes and remeshes your checked segments into volumetric 3D proxy meshes (`.obj`) and renders both **Exploded** and **Assembled** 3D views.
3. **Stage 3 — SolidCraft Parametric CAD (Sharp B-Rep)**:
   - Slices the 3D proxy meshes along orthogonal planes to extract planar contours, recessed relief pockets, and cylindrical joint bores, exporting a parametric `.solidcraft.json` feature tree and sharp B-Rep `.obj`.
4. **Stage 4 — Blender Hard-Surface Bevel & Weathered VFX Render**:
   - Applies non-destructive multi-segment hard-surface Bevel + Weighted Normal modifiers and procedural weathered gunmetal/chrome Cycles shaders, saving the final `.blend` scene and production renders.
5. **Live Progress Bar (`0%` → `100%`)**:
   - Real-time step-by-step progress tracking for every stage.

---

## 🚀 Running on Your Home Computer (Windows / macOS / Linux)

### 1. Prerequisites
- **Python 3.9+** ([python.org](https://www.python.org/downloads/))
- **Blender 3.6+ or 4.x LTS** ([blender.org](https://www.blender.org/download/))
  - The app automatically detects Blender on Windows (`C:\Program Files\Blender Foundation\Blender*\blender.exe`), macOS (`/Applications/Blender.app`), and Linux (`blender` on `PATH`), and automatically selects your GPU (`CUDA` / `OPTIX` / `HIP` / `Metal`) or falls back to `CPU`.
  - If Blender is installed in a custom folder, set `BLENDER_PATH=/path/to/blender`.

### 2. Clone & Launch

```bash
git clone -b concept-to-vfx-studio https://github.com/harshcgstudios/harshcgstudios.github.io.git concept-to-vfx-studio
cd concept-to-vfx-studio
pip install -r requirements.txt
python gui_server.py 8088
```

- **Windows 1-Click Launch**: Double-click `run_studio.bat`
- **Linux / macOS Launch**: Run `./run_studio.sh`
- Then open **`http://127.0.0.1:8088`** in your browser!
