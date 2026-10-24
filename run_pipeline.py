"""
Autonomous Concept-to-VFX Hard-Surface Pipeline Orchestrator:
  Stage 1: Concept Image Semantic Segmentation (OpenCV + VLM Bounding Regions)
  Stage 2: TRELLIS 2 Volumetric 3D Concept Mesh Generation (.obj per segment)
  Stage 3: SolidCraft Parametric CAD Reconstruction (.solidcraft.json + MCP Live Bridge)
  Stage 4: Blender 4.5 Hard-Surface Beveling, Weighted Normals & Weathered VFX LookDev
"""
import subprocess
import os
import sys

BASE_DIR = "/milk/users/hborah/.gemini/antigravity-cli/scratch/solidcraft-agent"


def run_autonomous_pipeline():
    print("=== [STAGE 1] Concept Image Semantic Segmentation ===")
    subprocess.run(["python3", os.path.join(BASE_DIR, "src/stage1_concept_segmentation.py")], check=True)

    print("=== [STAGES 2, 3 & 4] 3D Concept Meshes -> SolidCraft CAD -> Blender VFX Production ===")
    subprocess.run([
        "/milk/rez/wrappers/blender", "-b", "-P",
        os.path.join(BASE_DIR, "src/build_mech_leg_stages.py")
    ], check=True)

    print("=== [SOLIDCRAFT AGENT] Slice Extraction & Command Batch Generation ===")
    subprocess.run(["python3", os.path.join(BASE_DIR, "src/solidcraft_agent/mesh_analyzer.py")], check=True)
    print("=== Pipeline Complete! ===")


if __name__ == "__main__":
    run_autonomous_pipeline()
