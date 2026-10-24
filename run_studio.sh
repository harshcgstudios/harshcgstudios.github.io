#!/usr/bin/env bash
set -e
cd "$(dirname "$0")"
echo "============================================================================"
echo "  Concept-to-VFX Hard-Surface Studio (OpenCV + TRELLIS + SolidCraft + Blender)"
echo "============================================================================"
python3 -c "import cv2, numpy" 2>/dev/null || pip3 install -r requirements.txt
echo "Starting Studio Web GUI at http://127.0.0.1:8088 ..."
python3 gui_server.py 8088
