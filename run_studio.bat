@echo off
title Concept-to-VFX Hard-Surface Studio (Local 0-Token Workflow)
echo ============================================================================
echo   Concept-to-VFX Hard-Surface Studio (OpenCV + TRELLIS + SolidCraft + Blender)
echo ============================================================================
echo.
python -c "import cv2, numpy" 2>nul
if errorlevel 1 (
    echo Installing required Python packages (opencv-python, numpy)...
    pip install -r requirements.txt
)
echo Starting Studio Web GUI at http://127.0.0.1:8088 ...
start "" http://127.0.0.1:8088
python gui_server.py 8088
pause
