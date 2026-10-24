#!/usr/bin/env python3
"""
Standalone Local Concept-to-VFX Hard-Surface Studio GUI Server.
100% Free, Offline, Open-Source Execution — Uses ZERO Cloud/Antigravity API Credits or Tokens.

Run with:
    python3 /milk/users/hborah/.gemini/antigravity-cli/scratch/solidcraft-agent/gui_server.py
Then open:
    http://127.0.0.1:8088
"""
import os
import sys
import glob
import shutil
import json
import base64
import subprocess
from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler
from urllib.parse import urlparse, parse_qs
import cv2
import numpy as np

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
RENDER_DIR = os.path.join(BASE_DIR, "renders")
SEG_DIR = os.path.join(BASE_DIR, "outputs", "stage1_segments")
TRELLIS_DIR = os.path.join(BASE_DIR, "outputs", "stage2_trellis_meshes")
SOLIDCRAFT_DIR = os.path.join(BASE_DIR, "outputs", "stage3_solidcraft_cad")
DEFAULT_CONCEPT = os.path.join(BASE_DIR, "assets", "default_mech_leg_concept.jpg")


def find_blender_executable():
    """
    Auto-detects Blender 3.6+ / 4.x across Windows, macOS, and Linux.
    Can also be overridden via the BLENDER_PATH environment variable.
    """
    env_b = os.environ.get("BLENDER_PATH")
    if env_b and os.path.isfile(env_b):
        return env_b
    which_b = shutil.which("blender")
    if which_b:
        return which_b
    candidates = [
        "/milk/rez/wrappers/blender",
        "/Applications/Blender.app/Contents/MacOS/Blender",
    ]
    candidates.extend(sorted(glob.glob(r"C:\Program Files\Blender Foundation\Blender*\blender.exe"), reverse=True))
    candidates.extend(sorted(glob.glob("/usr/bin/blender*"), reverse=True))
    candidates.extend(sorted(glob.glob("/snap/bin/blender*"), reverse=True))
    for c in candidates:
        if os.path.isfile(c):
            return c
    return "blender"
_existing_upload = os.path.join(SEG_DIR, "uploaded_concept.png")
ACTIVE_CONCEPT = {
    "path": _existing_upload if os.path.isfile(_existing_upload) else DEFAULT_CONCEPT,
    "is_custom": os.path.isfile(_existing_upload),
}

PROGRESS_STATE = {
    "action": "idle",
    "percent": 0,
    "step": "Ready",
    "history": [],
    "active": False,
}


def set_progress(action, percent, step_text, active=True, reset_history=False):
    PROGRESS_STATE["action"] = action
    PROGRESS_STATE["percent"] = int(percent)
    PROGRESS_STATE["step"] = step_text
    PROGRESS_STATE["active"] = bool(active)
    if reset_history:
        PROGRESS_STATE["history"] = [f"[{int(percent)}%] {step_text}"]
    else:
        entry = f"[{int(percent)}%] {step_text}"
        if not PROGRESS_STATE["history"] or PROGRESS_STATE["history"][-1] != entry:
            PROGRESS_STATE["history"].append(entry)


for d in (RENDER_DIR, SEG_DIR, TRELLIS_DIR, SOLIDCRAFT_DIR):
    os.makedirs(d, exist_ok=True)


PALETTE_BGR = [
    (215, 145, 55), (45, 140, 240), (95, 195, 75), (85, 80, 235),
    (210, 95, 195), (60, 210, 215), (190, 205, 65), (145, 110, 245),
    (80, 175, 255), (180, 105, 255), (110, 230, 140), (245, 190, 80),
]

# Cache of the latest segmentation masks in memory so toggling checkboxes or clicking points is instant
LATEST_SEG_CACHE = {
    "img_path": None,
    "img_bgr": None,
    "is_custom": False,
    "segments": [],  # list of dicts: {"id", "name", "enabled", "mask", "col", "part_fname", "card_fname", "manifest_entry"}
}


def _px_to_yz(pt_xy, w, h):
    px_val, py_val = float(pt_xy[0]), float(pt_xy[1])
    y3 = ((px_val / float(w)) - 0.5) * 2.2
    z3 = (1.0 - (py_val / float(h))) * 2.4 + 0.12
    return [round(y3, 4), round(z3, 4)]


def _extract_contour_data_for_mask(m, img_f, w, h):
    """
    Extracts 2D outer & inner pocket contours in 3D YZ space for every significant
    connected island inside mask `m` (supporting multi-island sibling segments such as all drone feet).
    """
    cnts, _ = cv2.findContours(m, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    if not cnts:
        return None

    c_ys, c_xs = np.where(m > 0)
    if len(c_ys) == 0:
        return None
    x0, x1 = int(np.min(c_xs)), int(np.max(c_xs))
    y0, y1 = int(np.min(c_ys)), int(np.max(c_ys))

    # Sort contours largest first and keep all significant islands (e.g. multiple feet/legs)
    cnts_sorted = sorted(cnts, key=cv2.contourArea, reverse=True)
    max_c_area = max(1.0, cv2.contourArea(cnts_sorted[0]))
    valid_cnts = [c for c in cnts_sorted if cv2.contourArea(c) >= max(180.0, max_c_area * 0.12)][:6]

    sub_parts = []
    for c in valid_cnts:
        bx, by, bw_c, bh_c = cv2.boundingRect(c)
        peri = cv2.arcLength(c, True)
        approx_cad = cv2.approxPolyDP(c, max(2.0, 0.018 * peri), True)
        approx_dense = cv2.approxPolyDP(c, max(1.0, 0.007 * peri), True)
        c_cad_yz = [_px_to_yz(pt[0], w, h) for pt in approx_cad]
        c_dense_yz = [_px_to_yz(pt[0], w, h) for pt in approx_dense]

        # Build single-island mask for inner pocket erosion
        single_m = np.zeros((h, w), dtype=np.uint8)
        cv2.drawContours(single_m, [c], -1, 255, -1)
        erode_sz = max(5, int(min(bw_c, bh_c) * 0.16) | 1)
        erode_k = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (erode_sz, erode_sz))
        m_inner = cv2.erode(single_m, erode_k, iterations=1)
        icnts, _ = cv2.findContours(m_inner, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
        inner_yz = []
        if icnts:
            icnt = max(icnts, key=cv2.contourArea)
            iperi = cv2.arcLength(icnt, True)
            iapprox = cv2.approxPolyDP(icnt, max(2.0, 0.022 * iperi), True)
            inner_yz = [_px_to_yz(pt[0], w, h) for pt in iapprox]

        c_center_yz = _px_to_yz([bx + 0.5 * bw_c, by + 0.5 * bh_c], w, h)
        c_thick_x = round(max(0.22, min(0.82, (bw_c / float(w)) * 1.3)), 4)
        sub_parts.append({
            "contour_cad_yz": c_cad_yz,
            "contour_dense_yz": c_dense_yz,
            "inner_pocket_yz": inner_yz,
            "center_yz": c_center_yz,
            "thickness_x": c_thick_x,
        })

    primary = sub_parts[0]
    mean_bgr = img_f[m > 0].mean(axis=0) / 255.0
    mean_rgb = [round(float(mean_bgr[2]), 4), round(float(mean_bgr[1]), 4), round(float(mean_bgr[0]), 4)]
    return {
        "bbox_raw": [x0, y0, x1, y1],
        "contour_cad_yz": primary["contour_cad_yz"],
        "contour_dense_yz": primary["contour_dense_yz"],
        "inner_pocket_yz": primary["inner_pocket_yz"],
        "center_yz": primary["center_yz"],
        "thickness_x": primary["thickness_x"],
        "sub_parts": sub_parts,
        "mean_rgb": mean_rgb,
    }


def extract_atomic_parts(img_bgr, fg_thresh=28.0, is_custom=True):
    """
    Extracts shadow-free foreground mask and separates individual mechanical parts
    (including splitting lower appendages like drone legs/feet at narrow hinge necks).
    """
    h, w = img_bgr.shape[:2]
    img_f = img_bgr.astype(np.float32)

    if not is_custom:
        bg_left = np.median(img_f[:, :max(10, int(w * 0.1))], axis=1, keepdims=True)
        bg_right = np.median(img_f[:, max(0, w - int(w * 0.1)):], axis=1, keepdims=True)
        bg_est = 0.5 * (bg_left + bg_right)
        diff = np.linalg.norm(img_f - bg_est, axis=2)
        b, g, r = cv2.split(img_f)
        chroma = np.maximum(np.maximum(np.abs(r - g), np.abs(r - b)), np.abs(g - b))
        gray = cv2.cvtColor(img_bgr, cv2.COLOR_BGR2GRAY)
        gx = cv2.Sobel(gray, cv2.CV_32F, 1, 0, ksize=3)
        gy = cv2.Sobel(gray, cv2.CV_32F, 0, 1, ksize=3)
        grad = cv2.GaussianBlur(np.hypot(gx, gy), (9, 9), 0)
        score = diff + 2.2 * chroma + 0.45 * grad
        fg_mask = (score > float(fg_thresh)).astype(np.uint8) * 255
        fg_mask[int(h * 0.96):, :] = 0
        fg_mask[:, :int(w * 0.22)] = 0
        fg_mask[:, int(w * 0.72):] = 0
        k_el = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (5, 5))
        fg_mask = cv2.morphologyEx(fg_mask, cv2.MORPH_CLOSE, k_el, iterations=2)
        fg_mask = cv2.morphologyEx(fg_mask, cv2.MORPH_OPEN, k_el, iterations=1)
        return fg_mask, []

    # Per-row background estimation from left/right borders to handle studio floor gradients
    bw = max(6, int(w * 0.04))
    bg_left = np.median(img_f[:, :bw, :], axis=1, keepdims=True)
    bg_right = np.median(img_f[:, w - bw:, :], axis=1, keepdims=True)
    bg_row = 0.5 * (bg_left + bg_right)

    luma = cv2.cvtColor(img_bgr, cv2.COLOR_BGR2GRAY).astype(np.float32)
    bg_luma = 0.114 * bg_row[:, :, 0] + 0.587 * bg_row[:, :, 1] + 0.299 * bg_row[:, :, 2]

    # Normalized chromaticity difference (cast shadows on neutral floors have chroma_diff ~ 0)
    norm_img = img_f / (luma[:, :, None] + 15.0)
    norm_bg = bg_row / (bg_luma[:, :, None] + 15.0)
    chroma_diff = np.linalg.norm(norm_img - norm_bg, axis=2) * 100.0

    # Map fg_thresh slider (12..55, default 28) to shadow-rejecting luminance ratio (default 0.55)
    luma_ratio = float(np.clip(0.65 - (float(fg_thresh) - 12.0) * 0.00625, 0.42, 0.62))

    # Strict shadow rejection: floor cast shadows have 0.56*bg_luma < luma < bg_luma and low chroma_diff
    fg_mask = (
        (luma < bg_luma * luma_ratio)
        | (chroma_diff > 18.0)
        | (luma > bg_luma * 1.22)
    ).astype(np.uint8) * 255

    # Clear 1% border edge
    fg_mask[:max(1, int(h * 0.01)), :] = 0
    fg_mask[min(h - 1, int(h * 0.99)):, :] = 0
    fg_mask[:, :max(1, int(w * 0.01))] = 0
    fg_mask[:, min(w - 1, int(w * 0.99)):] = 0

    # Erase thin 1-3px dashed explode lines and floor grain
    k_open = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (5, 5))
    fg_mask = cv2.morphologyEx(fg_mask, cv2.MORPH_OPEN, k_open, iterations=1)

    min_comp_area = max(450, int(h * w * 0.0005))
    num_cc, cc_labels, stats, _ = cv2.connectedComponentsWithStats(fg_mask)
    atomic_masks = []
    for i in range(1, num_cc):
        area = int(stats[i, cv2.CC_STAT_AREA])
        if area < min_comp_area:
            continue
        # Check if a large central component has lower appendages (like legs/feet) connected via a narrow neck
        if area > h * w * 0.042:
            c_mask = (cc_labels == i).astype(np.uint8) * 255
            dist = cv2.distanceTransform(c_mask, cv2.DIST_L2, 5)
            cores = (dist > 7.8).astype(np.uint8) * 255
            n_sub, sub_lbl, sub_stats, sub_cents = cv2.connectedComponentsWithStats(cores)
            major_subs = [s for s in range(1, n_sub) if sub_stats[s, cv2.CC_STAT_AREA] > 350]
            if len(major_subs) > 1:
                main_s = max(major_subs, key=lambda s: sub_stats[s, cv2.CC_STAT_AREA])
                mx, my, mw, mh, _ = sub_stats[main_s]
                seed_map = np.zeros_like(c_mask, dtype=np.int32)
                seed_map[sub_lbl == main_s] = 1
                has_appendage = False
                for s in major_subs:
                    if s != main_s:
                        if sub_cents[s][1] > my + 0.65 * mh:
                            seed_map[sub_lbl == s] = 2
                            has_appendage = True
                        else:
                            seed_map[sub_lbl == s] = 1
                if has_appendage:
                    _, lbl_near = cv2.distanceTransformWithLabels((seed_map == 0).astype(np.uint8), cv2.DIST_L2, 5)
                    seed_ids = np.zeros(lbl_near.max() + 2, dtype=np.int32)
                    seed_ids[lbl_near[seed_map > 0]] = seed_map[seed_map > 0]
                    assigned = seed_ids[lbl_near] * (c_mask > 0)
                    for sv in (1, 2):
                        sm = (assigned == sv).astype(np.uint8) * 255
                        if np.count_nonzero(sm) >= min_comp_area:
                            atomic_masks.append(sm)
                    continue
        atomic_masks.append((cc_labels == i).astype(np.uint8) * 255)

    # Re-join split arcs of hollow rings (e.g. upper/lower rotor ring halves) without merging large bodies
    n_a = len(atomic_masks)
    boxes = []
    areas = []
    for m in atomic_masks:
        ys, xs = np.where(m > 0)
        boxes.append((int(xs.min()), int(ys.min()), int(xs.max() - xs.min()), int(ys.max() - ys.min())))
        areas.append(len(ys))

    parent = {i: i for i in range(n_a)}
    def find(i):
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i

    max_frag_area = int(h * w * 0.022)
    for i in range(n_a):
        if areas[i] > max_frag_area:
            continue
        xa, ya, wa, ha = boxes[i]
        for j in range(i + 1, n_a):
            if areas[j] > max_frag_area:
                continue
            xb, yb, wb, hb = boxes[j]
            ox = min(xa + wa, xb + wb) - max(xa, xb)
            oy = min(ya + ha, yb + hb) - max(ya, yb)
            if ox > 0.45 * min(wa, wb) and oy > 15:
                parent[find(i)] = find(j)

    merged_groups = {}
    for i in range(n_a):
        merged_groups.setdefault(find(i), []).append(i)

    atoms = []
    k_close_small = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (5, 5))
    for idxs in merged_groups.values():
        m = np.zeros((h, w), dtype=np.uint8)
        for idx in idxs:
            m = cv2.bitwise_or(m, atomic_masks[idx])
        m = cv2.morphologyEx(m, cv2.MORPH_CLOSE, k_close_small, iterations=1)
        ys, xs = np.where(m > 0)
        if len(ys) < max(750, int(h * w * 0.0008)):
            continue
        x0, y0, x1, y1 = int(xs.min()), int(ys.min()), int(xs.max()), int(ys.max())
        cw, ch = max(1, x1 - x0), max(1, y1 - y0)
        aspect = ch / float(cw)
        cy = float(ys.mean()) / float(h)
        cx = float(xs.mean()) / float(w)
        area_px = len(ys)

        if area_px > h * w * 0.042:
            cat = "Main Body / Chassis"
        elif aspect >= 1.10 and cy > 0.50 and ch > h * 0.14:
            cat = "Drone Feet / Legs"
        elif aspect <= 0.85 and area_px > h * w * 0.013:
            cat = "Rotor / Thruster"
        else:
            cat = "Pod / Module"

        atoms.append({
            "mask": m,
            "area": area_px,
            "bbox": (x0, y0, cw, ch),
            "aspect": aspect,
            "cx": cx,
            "cy": cy,
            "cat": cat,
        })

    return fg_mask, atoms


def _rebuild_cards_and_manifest_from_cache():
    """
    Rebuilds segmentation_manifest.json, part card images, and step1_concept_segmentation_board.png
    from LATEST_SEG_CACHE (respecting which segments are checked/enabled).
    """
    img_bgr = LATEST_SEG_CACHE["img_bgr"]
    is_custom = LATEST_SEG_CACHE["is_custom"]
    segments = LATEST_SEG_CACHE["segments"]
    if img_bgr is None or not segments:
        return {"status": "error", "error": "No active segmentation in cache."}

    h, w = img_bgr.shape[:2]
    img_f = img_bgr.astype(np.float32)

    panel_orig = img_bgr.copy()
    panel_seg = img_bgr.copy()
    overlay = img_bgr.copy()
    cards = []
    part_items = []
    manifest_parts = []

    total_k = len(segments)
    enabled_count = sum(1 for s in segments if s.get("enabled", True))

    for idx, seg in enumerate(segments):
        rank = idx + 1
        seg["id"] = rank
        m = seg["mask"]
        enabled = bool(seg.get("enabled", True))
        col = seg.get("col") or PALETTE_BGR[(rank - 1) % len(PALETTE_BGR)]
        seg["col"] = col

        c_ys, c_xs = np.where(m > 0)
        if len(c_ys) == 0:
            continue
        x0, x1 = int(np.min(c_xs)), int(np.max(c_xs))
        y0, y1 = int(np.min(c_ys)), int(np.max(c_ys))
        pad = 12
        x0p, y0p = max(0, x0 - pad), max(0, y0 - pad)
        x1p, y1p = min(w, x1 + pad), min(h, y1 + pad)

        # Draw on Stage 1A / 1B overview board ONLY if enabled (checked)
        if enabled:
            overlay[m > 0] = col
            cnts, _ = cv2.findContours(m, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
            cv2.drawContours(panel_seg, cnts, -1, (255, 255, 255), 2)
            cv2.rectangle(panel_orig, (x0, y0), (x1, y1), col, 2)
            cv2.putText(
                panel_orig,
                f"{rank}. {seg['name'][:18]}",
                (x0, max(20, y0 - 6)),
                cv2.FONT_HERSHEY_SIMPLEX,
                0.52,
                col,
                2,
                cv2.LINE_AA,
            )

        part_fname = f"custom_part_{rank:02d}.png"
        part_fpath = os.path.join(SEG_DIR, part_fname)
        rgba_crop = np.dstack([img_bgr[y0p:y1p, x0p:x1p], m[y0p:y1p, x0p:x1p]])
        cv2.imwrite(part_fpath, rgba_crop)

        card_w = max(160, 1280 // max(1, total_k))
        card = np.full((320, card_w, 3), 38, dtype=np.uint8)
        ch, cw = max(1, y1p - y0p), max(1, x1p - x0p)
        scale = min(240.0 / ch, (card_w - 24.0) / cw)
        nw, nh = max(1, int(cw * scale)), max(1, int(ch * scale))
        crop_bgr = cv2.resize(img_bgr[y0p:y1p, x0p:x1p], (nw, nh))
        crop_a = cv2.resize(m[y0p:y1p, x0p:x1p], (nw, nh)).astype(np.float32) / 255.0
        ox, oy = (card_w - nw) // 2, (280 - nh) // 2 + 30
        for ch_i in range(3):
            card[oy:oy + nh, ox:ox + nw, ch_i] = (
                crop_bgr[:, :, ch_i] * crop_a + card[oy:oy + nh, ox:ox + nw, ch_i] * (1.0 - crop_a)
            ).astype(np.uint8)

        border_col = col if enabled else (90, 90, 95)
        cv2.rectangle(card, (2, 2), (card_w - 3, 317), border_col, 2)
        status_tag = seg["name"][:20] if enabled else f"[OFF] {seg['name'][:14]}"
        cv2.putText(card, f"{rank}. {status_tag}", (8, 24), cv2.FONT_HERSHEY_SIMPLEX, 0.46, (240, 240, 240), 1, cv2.LINE_AA)
        cards.append(card)

        card_fname = f"custom_card_{rank:02d}.png"
        cv2.imwrite(os.path.join(SEG_DIR, card_fname), card)

        part_items.append({
            "id": rank,
            "name": seg["name"],
            "enabled": enabled,
            "url": f"/files/outputs/stage1_segments/{card_fname}",
            "cutout": f"/files/outputs/stage1_segments/{part_fname}",
        })

        cdata = _extract_contour_data_for_mask(m, img_f, w, h)
        if cdata:
            manifest_parts.append({
                "id": rank,
                "name": seg["name"],
                "enabled": enabled,
                "file": part_fname,
                "bbox": [x0p, y0p, x1p, y1p],
                "image_size": [w, h],
                "contour_cad_yz": cdata["contour_cad_yz"],
                "contour_dense_yz": cdata["contour_dense_yz"],
                "inner_pocket_yz": cdata["inner_pocket_yz"],
                "center_yz": cdata["center_yz"],
                "thickness_x": cdata["thickness_x"],
                "sub_parts": cdata["sub_parts"],
                "mean_rgb": cdata["mean_rgb"],
            })

    with open(os.path.join(SEG_DIR, "segmentation_manifest.json"), "w") as mf:
        json.dump(
            {
                "is_custom": is_custom,
                "num_parts": len(manifest_parts),
                "enabled_parts": enabled_count,
                "parts": manifest_parts,
            },
            mf,
            indent=2,
        )

    # Save interactive overlay image (so clicking on the image shows current active segments)
    interactive_vis = cv2.addWeighted(panel_seg, 0.52, overlay, 0.48, 0)
    interactive_path = os.path.join(SEG_DIR, "interactive_concept_overlay.png")
    cv2.imwrite(interactive_path, interactive_vis)

    panel_seg_blend = cv2.addWeighted(panel_seg, 0.42, overlay, 0.58, 0)
    p1 = cv2.resize(panel_orig, (640, 360))
    p2 = cv2.resize(panel_seg_blend, (640, 360))
    cv2.putText(p1, f"STAGE 1A: Active Parts ({enabled_count}/{total_k} Checked)", (16, 28), cv2.FONT_HERSHEY_SIMPLEX, 0.60, (255, 255, 255), 2, cv2.LINE_AA)
    cv2.putText(p2, f"STAGE 1B: Shadow-Free Masks ({enabled_count} Active)", (16, 28), cv2.FONT_HERSHEY_SIMPLEX, 0.60, (255, 255, 255), 2, cv2.LINE_AA)
    top_row = np.hstack([p1, p2])
    bot_row = cv2.resize(np.hstack(cards), (1280, 320)) if cards else np.zeros((320, 1280, 3), dtype=np.uint8)
    board = np.vstack([top_row, bot_row])
    board_path = os.path.join(RENDER_DIR, "step1_concept_segmentation_board.png")
    cv2.imwrite(board_path, board)

    return {
        "status": "ok",
        "num_parts": total_k,
        "enabled_parts": enabled_count,
        "board": "/files/renders/step1_concept_segmentation_board.png",
        "interactive_img": "/files/outputs/stage1_segments/interactive_concept_overlay.png",
        "parts": part_items,
    }


def run_custom_segmentation(img_path, num_parts=6, fg_thresh=28.0, morph_kernel=5, is_custom=False):
    """
    Runs shadow-free atomic mechanical segmentation (preserving legs/feet, rotors, pods, and body)
    and populates LATEST_SEG_CACHE. Zero cloud calls or tokens.
    """
    set_progress("segment", 20, "Reading concept image & estimating per-row background profile...", active=True)
    img_bgr = cv2.imread(img_path)
    if img_bgr is None:
        raise ValueError(f"Could not read image: {img_path}")

    h, w = img_bgr.shape[:2]
    img_f = img_bgr.astype(np.float32)

    set_progress("segment", 40, f"Rejecting cast shadows & extracting hard-surface parts (thresh={fg_thresh})...", active=True)
    fg_mask, atoms = extract_atomic_parts(img_bgr, fg_thresh=fg_thresh, is_custom=is_custom)

    # Clean up old segmented part files
    for old_f in os.listdir(SEG_DIR):
        if old_f.startswith("custom_part_") or old_f.startswith("custom_card_"):
            try:
                os.remove(os.path.join(SEG_DIR, old_f))
            except OSError:
                pass

    K = max(2, min(12, int(num_parts)))
    segments = []

    if is_custom and len(atoms) >= 2:
        set_progress("segment", 68, f"Found {len(atoms)} shadow-free mechanical parts; grouping into segments...", active=True)
        # Group all Drone Feet / Legs together into one dedicated segment so legs are ALWAYS captured
        leg_atoms = [a for a in atoms if a["cat"] == "Drone Feet / Legs"]
        other_atoms = [a for a in atoms if a["cat"] != "Drone Feet / Legs"]

        grouped_list = []
        if leg_atoms:
            leg_mask = np.zeros((h, w), dtype=np.uint8)
            for la in leg_atoms:
                leg_mask = cv2.bitwise_or(leg_mask, la["mask"])
            leg_label = f"Drone Feet / Legs ({len(leg_atoms)})" if len(leg_atoms) > 1 else "Drone Foot / Leg"
            grouped_list.append({
                "name": leg_label,
                "mask": leg_mask,
                "cy": float(np.mean([la["cy"] for la in leg_atoms])),
                "area": sum(la["area"] for la in leg_atoms),
                "cat": "Drone Feet / Legs",
            })

        # Sort other atoms by area descending
        other_atoms_sorted = sorted(other_atoms, key=lambda x: x["area"], reverse=True)
        max_other_slots = max(1, K - len(grouped_list))

        if len(other_atoms_sorted) <= max_other_slots:
            for oa in other_atoms_sorted:
                grouped_list.append({
                    "name": oa["cat"],
                    "mask": oa["mask"],
                    "cy": oa["cy"],
                    "area": oa["area"],
                    "cat": oa["cat"],
                })
        else:
            # Keep the top (max_other_slots - 1) largest parts individually, and group the remaining smaller pods/modules
            for oa in other_atoms_sorted[: max_other_slots - 1]:
                grouped_list.append({
                    "name": oa["cat"],
                    "mask": oa["mask"],
                    "cy": oa["cy"],
                    "area": oa["area"],
                    "cat": oa["cat"],
                })
            rem = other_atoms_sorted[max_other_slots - 1 :]
            rem_mask = np.zeros((h, w), dtype=np.uint8)
            for ra in rem:
                rem_mask = cv2.bitwise_or(rem_mask, ra["mask"])
            rem_cat = rem[0]["cat"] if len(rem) == 1 else f"Pods / Sub-Modules ({len(rem)})"
            grouped_list.append({
                "name": rem_cat,
                "mask": rem_mask,
                "cy": float(np.mean([ra["cy"] for ra in rem])),
                "area": sum(ra["area"] for ra in rem),
                "cat": rem_cat,
            })

        # Sort bottom-to-top by mean Y so Feet/Legs appear first
        grouped_list.sort(key=lambda g: -g["cy"])
        for idx, g in enumerate(grouped_list):
            segments.append({
                "id": idx + 1,
                "name": g["name"],
                "enabled": True,
                "mask": g["mask"],
                "col": PALETTE_BGR[idx % len(PALETTE_BGR)],
            })
    else:
        # Fallback K-means clustering for single-silhouette images (like default mech leg)
        set_progress("segment", 72, f"Clustering silhouette into K={K} parts...", active=True)
        ys, xs = np.where(fg_mask > 0)
        if len(ys) < 100:
            fg_mask[int(h * 0.1):int(h * 0.9), int(w * 0.1):int(w * 0.9)] = 255
            ys, xs = np.where(fg_mask > 0)
        pts_features = np.column_stack([
            xs.astype(np.float32) / w * 2.5,
            ys.astype(np.float32) / h * 3.0,
            img_f[ys, xs, 0] / 255.0 * 0.85,
            img_f[ys, xs, 1] / 255.0 * 0.85,
            img_f[ys, xs, 2] / 255.0 * 0.85,
        ]).astype(np.float32)
        criteria = (cv2.TERM_CRITERIA_EPS + cv2.TERM_CRITERIA_MAX_ITER, 40, 0.5)
        _, labels_k, _ = cv2.kmeans(pts_features, K, None, criteria, 5, cv2.KMEANS_PP_CENTERS)
        labels_k = labels_k.flatten()
        cluster_order = sorted(range(K), key=lambda idx: -np.mean(ys[labels_k == idx]))
        k_el = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (5, 5))
        for rank, c_idx in enumerate(cluster_order):
            m = np.zeros((h, w), dtype=np.uint8)
            m[ys[labels_k == c_idx], xs[labels_k == c_idx]] = 255
            m = cv2.morphologyEx(m, cv2.MORPH_CLOSE, k_el, iterations=1)
            segments.append({
                "id": rank + 1,
                "name": f"Segment {rank + 1}",
                "enabled": True,
                "mask": m,
                "col": PALETTE_BGR[rank % len(PALETTE_BGR)],
            })

    LATEST_SEG_CACHE["img_path"] = img_path
    LATEST_SEG_CACHE["img_bgr"] = img_bgr
    LATEST_SEG_CACHE["is_custom"] = is_custom
    LATEST_SEG_CACHE["segments"] = segments

    set_progress("segment", 88, f"Building {len(segments)} RGBA cutouts, interactive map & manifest...", active=True)
    res = _rebuild_cards_and_manifest_from_cache()
    set_progress("segment", 100, f"Stage 1 complete: {len(segments)} shadow-free segments ready!", active=False)
    return res


def run_click_point_segmentation(norm_x, norm_y, match_siblings=True, isolate_clicked=False, fg_thresh=28.0):
    """
    Point-prompted part segmentation: when the user taps/clicks at (norm_x, norm_y) on the concept image,
    automatically selects the mechanical part at that point (and all matching sibling parts, such as
    all feet/legs of the drone when clicking a single foot!).
    """
    set_progress("segment", 20, f"Locating part at clicked point ({int(norm_x*100)}%, {int(norm_y*100)}%)...", active=True, reset_history=True)
    img_path = ACTIVE_CONCEPT["path"]
    is_custom = ACTIVE_CONCEPT["is_custom"]
    img_bgr = LATEST_SEG_CACHE["img_bgr"]
    if img_bgr is None or LATEST_SEG_CACHE["img_path"] != img_path:
        img_bgr = cv2.imread(img_path)
        if img_bgr is None:
            raise ValueError("Could not read active concept image.")

    h, w = img_bgr.shape[:2]
    px = int(np.clip(round(float(norm_x) * w), 0, w - 1))
    py = int(np.clip(round(float(norm_y) * h), 0, h - 1))

    set_progress("segment", 48, "Extracting shadow-free atomic components & matching sibling parts...", active=True)
    fg_mask, atoms = extract_atomic_parts(img_bgr, fg_thresh=fg_thresh, is_custom=True)

    clicked_atom_idx = None
    best_dist = 1e9
    for idx, a in enumerate(atoms):
        if a["mask"][py, px] > 0:
            clicked_atom_idx = idx
            best_dist = 0.0
            break
        # Check distance to nearest pixel in this atomic part (allows clicking within 28px of a thin leg/foot)
        ys, xs = np.where(a["mask"] > 0)
        if len(ys) > 0:
            d2 = np.min((xs - px) ** 2 + (ys - py) ** 2)
            if d2 < best_dist:
                best_dist = d2
                if d2 <= 28 ** 2:
                    clicked_atom_idx = idx

    selected_mask = np.zeros((h, w), dtype=np.uint8)
    part_label = "Clicked Part"

    if clicked_atom_idx is not None:
        c_atom = atoms[clicked_atom_idx]
        if match_siblings:
            # Match all sibling parts of the same mechanical category & compatible scale (e.g. all drone feet/legs!)
            matched = []
            for idx, a in enumerate(atoms):
                area_ratio = max(a["area"], c_atom["area"]) / float(max(1, min(a["area"], c_atom["area"])))
                if a["cat"] == c_atom["cat"] and area_ratio <= 2.3:
                    matched.append(a)
            for ma in matched:
                selected_mask = cv2.bitwise_or(selected_mask, ma["mask"])
            part_label = f"Clicked: {c_atom['cat']} ({len(matched)})" if len(matched) > 1 else f"Clicked: {c_atom['cat']}"
        else:
            selected_mask = c_atom["mask"].copy()
            part_label = f"Clicked: {c_atom['cat']}"
    else:
        # Local color flood-fill fallback around (px, py) if user clicked a subtle detail outside fg_mask
        seed_bgr = img_bgr[max(0, py - 2):min(h, py + 3), max(0, px - 2):min(w, px + 3)].mean(axis=(0, 1))
        diff_seed = np.linalg.norm(img_bgr.astype(np.float32) - seed_bgr.reshape(1, 1, 3), axis=2)
        local_m = (diff_seed < 26.0).astype(np.uint8) * 255
        num_l, lbl_l, _, _ = cv2.connectedComponentsWithStats(local_m)
        target_lbl = lbl_l[py, px]
        if target_lbl > 0:
            selected_mask = (lbl_l == target_lbl).astype(np.uint8) * 255
        else:
            cv2.circle(selected_mask, (px, py), 36, 255, -1)
        part_label = f"Clicked Region ({px},{py})"

    set_progress("segment", 80, f"Selected '{part_label}'; updating active segments & cutouts...", active=True)

    segments = LATEST_SEG_CACHE.get("segments") or []
    if not segments:
        run_custom_segmentation(img_path, num_parts=6, fg_thresh=fg_thresh, is_custom=is_custom)
        segments = LATEST_SEG_CACHE["segments"]

    if isolate_clicked:
        for s in segments:
            s["enabled"] = False

    # Check if an existing segment already has >70% IoU with selected_mask; if so, enable & update it, else prepend new segment
    best_iou = 0.0
    best_seg = None
    sel_count = np.count_nonzero(selected_mask)
    for s in segments:
        inter = np.count_nonzero((s["mask"] > 0) & (selected_mask > 0))
        union = np.count_nonzero((s["mask"] > 0) | (selected_mask > 0))
        iou = inter / float(max(1, union))
        if iou > best_iou:
            best_iou = iou
            best_seg = s

    if best_seg is not None and best_iou >= 0.65:
        best_seg["mask"] = selected_mask
        best_seg["name"] = part_label
        best_seg["enabled"] = True
    else:
        # Remove selected pixels from other overlapping segments so the clicked part is cleanly isolated
        for s in segments:
            overlap = np.count_nonzero((s["mask"] > 0) & (selected_mask > 0))
            if overlap > 0:
                s["mask"] = cv2.bitwise_and(s["mask"], cv2.bitwise_not(selected_mask))
        # Filter out any segment that became empty
        segments = [s for s in segments if np.count_nonzero(s["mask"]) > 400]
        new_col = PALETTE_BGR[len(segments) % len(PALETTE_BGR)]
        segments.insert(0, {
            "id": 1,
            "name": part_label,
            "enabled": True,
            "mask": selected_mask,
            "col": new_col,
        })
        LATEST_SEG_CACHE["segments"] = segments

    res = _rebuild_cards_and_manifest_from_cache()
    res["clicked_part"] = part_label
    set_progress("segment", 100, f"Selected '{part_label}' ({res['enabled_parts']} segments active)!", active=False)
    return res


HTML_UI = """<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0">
<title>Concept-to-VFX Hard-Surface Studio (100% Local & Open-Source)</title>
<style>
  :root {
    --bg: #111318;
    --panel: #1a1d24;
    --border: #2b303c;
    --accent: #3b82f6;
    --accent-green: #10b981;
    --text: #e5e7eb;
    --muted: #9ca3af;
  }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body {
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    background: var(--bg);
    color: var(--text);
    display: flex;
    flex-direction: column;
    height: 100vh;
    overflow: hidden;
  }
  header {
    background: #151820;
    border-bottom: 1px solid var(--border);
    padding: 12px 24px;
    display: flex;
    justify-content: space-between;
    align-items: center;
  }
  .badge-free {
    background: rgba(16, 185, 129, 0.15);
    color: #34d399;
    border: 1px solid rgba(16, 185, 129, 0.4);
    padding: 5px 12px;
    border-radius: 999px;
    font-size: 12px;
    font-weight: 600;
  }
  .workspace {
    display: grid;
    grid-template-columns: 410px 1fr;
    flex: 1;
    overflow: hidden;
  }
  .sidebar {
    background: var(--panel);
    border-right: 1px solid var(--border);
    padding: 18px;
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    gap: 16px;
  }
  .stage-card {
    background: #13161c;
    border: 1px solid var(--border);
    border-radius: 8px;
    padding: 14px;
  }
  .stage-card h3 {
    font-size: 14px;
    margin-bottom: 10px;
    color: #60a5fa;
    display: flex;
    justify-content: space-between;
  }
  .control-row {
    display: flex;
    flex-direction: column;
    gap: 4px;
    margin-bottom: 10px;
  }
  .control-row label {
    font-size: 12px;
    color: var(--muted);
    display: flex;
    justify-content: space-between;
  }
  input[type="range"], select, input[type="number"], input[type="text"] {
    width: 100%;
    background: #1e222b;
    border: 1px solid var(--border);
    color: var(--text);
    padding: 6px 8px;
    border-radius: 4px;
    font-size: 12px;
  }
  button.btn-primary {
    width: 100%;
    background: var(--accent);
    color: white;
    border: none;
    padding: 9px 12px;
    border-radius: 6px;
    font-weight: 600;
    cursor: pointer;
    font-size: 13px;
    transition: background 0.15s;
  }
  button.btn-primary:hover { background: #2563eb; }
  button.btn-green {
    background: var(--accent-green);
  }
  button.btn-green:hover { background: #059669; }
  .viewport {
    padding: 20px;
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    gap: 18px;
  }
  .grid-renders {
    display: grid;
    grid-template-columns: repeat(2, 1fr);
    gap: 16px;
  }
  .render-panel {
    background: var(--panel);
    border: 1px solid var(--border);
    border-radius: 8px;
    overflow: hidden;
  }
  .render-panel-header {
    padding: 10px 14px;
    border-bottom: 1px solid var(--border);
    font-size: 13px;
    font-weight: 600;
    display: flex;
    justify-content: space-between;
    align-items: center;
  }
  .render-panel img {
    width: 100%;
    display: block;
    background: #0d0f13;
  }
  #status-bar {
    font-size: 12px;
    color: #93c5fd;
  }
  .progress-widget {
    margin-top: 10px;
    background: #171b24;
    border: 1px solid #2d3748;
    border-radius: 7px;
    padding: 10px;
    display: none;
  }
  .progress-widget.visible {
    display: block;
  }
  .progress-header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    font-size: 12px;
    margin-bottom: 6px;
  }
  .progress-step-label {
    color: #e5e7eb;
    font-weight: 600;
  }
  .progress-pct-badge {
    background: rgba(59, 130, 246, 0.2);
    color: #60a5fa;
    border: 1px solid rgba(59, 130, 246, 0.45);
    padding: 2px 7px;
    border-radius: 999px;
    font-weight: 700;
    font-size: 11px;
  }
  .progress-track {
    width: 100%;
    height: 10px;
    background: #0d1016;
    border-radius: 999px;
    overflow: hidden;
    border: 1px solid #262c3a;
  }
  .progress-fill {
    height: 100%;
    width: 0%;
    background: linear-gradient(90deg, #3b82f6, #10b981);
    border-radius: 999px;
    transition: width 0.18s ease;
  }
  .progress-log {
    margin-top: 8px;
    font-size: 11px;
    color: #9ca3af;
    display: flex;
    flex-direction: column;
    gap: 3px;
    max-height: 115px;
    overflow-y: auto;
  }
  .progress-log div.done {
    color: #34d399;
  }
  .progress-log div.current {
    color: #93c5fd;
    font-weight: 600;
  }
  @media (max-width: 900px) {
    body { height: auto; overflow-y: auto; }
    header { flex-direction: column; align-items: flex-start; gap: 8px; padding: 12px 16px; }
    .workspace { grid-template-columns: 1fr; overflow: visible; }
    .sidebar { border-right: none; border-bottom: 1px solid var(--border); overflow: visible; }
    .viewport { overflow: visible; padding: 14px; }
    .grid-renders { grid-template-columns: 1fr; }
  }
</style>
</head>
<body>
<header>
  <div>
    <h2 style="font-size: 17px;">Concept-to-VFX Hard-Surface Studio</h2>
    <span id="status-bar">Ready — Local OpenCV + TRELLIS Mesher + SolidCraft Engine + Blender 4.5.4 LTS (RTX A4000 GPU)</span>
  </div>
  <div class="badge-free">100% Local Open-Source • 0 Cloud Credits / 0 API Tokens</div>
</header>

<div class="workspace">
  <div class="sidebar">
    <!-- STAGE 1 -->
    <div class="stage-card">
      <h3><span>1. Concept & Part Segmentation</span><span>OpenCV / SAM</span></h3>
      <div class="control-row">
        <label><span>Upload Custom Concept Image (PNG/JPG)</span><a href="#" onclick="resetDefaultConcept();return false;" style="color:#60a5fa;text-decoration:none;">Reset Default</a></label>
        <input type="file" id="conceptFile" accept="image/*" onchange="runSegmentation()">
      </div>
      <div class="control-row">
        <label><span>Number of Segments (More / Less Parts)</span><span id="val-parts">7</span></label>
        <input type="range" id="numParts" min="2" max="10" value="7" oninput="document.getElementById('val-parts').innerText=this.value">
      </div>
      <div class="control-row">
        <label><span>Shadow Rejection / Foreground Threshold</span><span id="val-thresh">28</span></label>
        <input type="range" id="fgThresh" min="12" max="55" value="28" oninput="document.getElementById('val-thresh').innerText=this.value">
      </div>
      <button class="btn-primary" id="btn-segment" onclick="runSegmentation()">1. Segment Concept Parts (Shadow-Free)</button>

      <!-- Stage 1 Live Progress Bar -->
      <div id="seg-progress-box" class="progress-widget">
        <div class="progress-header">
          <span class="progress-step-label" id="seg-progress-label">Preparing segmentation...</span>
          <span class="progress-pct-badge" id="seg-progress-pct">0%</span>
        </div>
        <div class="progress-track">
          <div class="progress-fill" id="seg-progress-fill"></div>
        </div>
        <div class="progress-log" id="seg-progress-log"></div>
      </div>

      <!-- Interactive Point-to-Segment Concept Canvas -->
      <div id="interactive-concept-box" style="display:none; margin-top:12px; border-top:1px solid var(--border); padding-top:10px;">
        <div style="font-size:12px; font-weight:700; color:#60a5fa; margin-bottom:6px;">
          👆 Tap Any Part on Main Image to Select It (e.g. Tap a Foot/Leg):
        </div>
        <div style="display:flex; flex-direction:column; gap:5px; margin-bottom:8px; font-size:11px; color:var(--text); background:#181c26; padding:8px; border-radius:6px; border:1px solid #2b3242;">
          <label style="display:flex; align-items:center; gap:7px; cursor:pointer;">
            <input type="checkbox" id="chk-match-siblings" checked style="width:15px; height:15px; accent-color:#10b981;">
            <span><b>Auto-select matching parts</b> (e.g. click 1 foot → selects all feet/legs)</span>
          </label>
          <label style="display:flex; align-items:center; gap:7px; cursor:pointer;">
            <input type="checkbox" id="chk-isolate-clicked" style="width:15px; height:15px; accent-color:#3b82f6;">
            <span><b>Isolate clicked part only</b> (unchecks all other segments when you tap)</span>
          </label>
        </div>
        <div style="position:relative; width:100%; border-radius:7px; overflow:hidden; border:2px solid #3b82f6; cursor:crosshair; background:#0d0f13;" onclick="handleConceptImageClick(event)">
          <img id="img-interactive-concept" src="" style="width:100%; display:block; user-select:none;" alt="Tap a part to segment">
          <div id="click-pin-marker" style="display:none; position:absolute; width:20px; height:20px; border:3px solid #10b981; background:rgba(16,185,129,0.35); border-radius:50%; transform:translate(-50%,-50%); pointer-events:none; box-shadow:0 0 10px #10b981;"></div>
        </div>
        <div style="font-size:11px; color:#9ca3af; margin-top:4px; text-align:center;">
          Tip: Tap directly on a drone foot/leg, rotor, or body above to select it!
        </div>
      </div>

      <!-- Inline Segmented Parts Gallery with Check/Uncheck Controls -->
      <div id="inline-parts-box" style="display:none; margin-top:12px; border-top:1px solid var(--border); padding-top:10px;">
        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px; flex-wrap:wrap; gap:6px;">
          <div style="font-size:12px; font-weight:600; color:#93c5fd;" id="inline-parts-title">Current Image Segmented Parts:</div>
          <div style="display:flex; gap:6px;">
            <button onclick="toggleAllSegments(true)" style="background:#1f2937; color:#34d399; border:1px solid #10b981; border-radius:4px; padding:3px 8px; font-size:11px; cursor:pointer; font-weight:600;">☑ Check All</button>
            <button onclick="toggleAllSegments(false)" style="background:#1f2937; color:#f87171; border:1px solid #ef4444; border-radius:4px; padding:3px 8px; font-size:11px; cursor:pointer; font-weight:600;">☐ Uncheck All</button>
          </div>
        </div>
        <div style="font-size:11px; color:#9ca3af; margin-bottom:8px;">
          Uncheck any segment you don't like — only <b>checked (☑)</b> segments are sent to TRELLIS, SolidCraft & Blender:
        </div>
        <div id="inline-parts-grid" style="display:grid; grid-template-columns:repeat(2, 1fr); gap:8px;"></div>
        <div style="margin-top:8px;">
          <img id="img-stage1-inline" src="" style="width:100%;border-radius:6px;border:1px solid var(--border);display:none;" alt="Stage 1 Overview">
        </div>
      </div>
    </div>

    <!-- STAGE 2 -->
    <div class="stage-card">
      <h3><span>2. TRELLIS 2 3D Concept Settings</span><span>Local GPU</span></h3>
      <div class="control-row">
        <label><span>Voxel / FlexiCubes Detail Size</span><span id="val-voxel">0.022</span></label>
        <input type="range" id="voxelSize" min="0.010" max="0.045" step="0.002" value="0.022" oninput="document.getElementById('val-voxel').innerText=this.value">
      </div>
      <div class="control-row">
        <label><span>Sparse Structure Sampling Steps</span><span id="val-ssteps">24</span></label>
        <input type="range" id="sparseSteps" min="12" max="50" value="24" oninput="document.getElementById('val-ssteps').innerText=this.value">
      </div>
      <div class="control-row">
        <label><span>SLAT Detail Sampling Steps</span><span id="val-slat">28</span></label>
        <input type="range" id="slatSteps" min="12" max="50" value="28" oninput="document.getElementById('val-slat').innerText=this.value">
      </div>
      <div class="control-row">
        <label><span>Organic Surface Smoothing Iterations</span><span id="val-smooth">3</span></label>
        <input type="range" id="smoothIter" min="0" max="8" value="3" oninput="document.getElementById('val-smooth').innerText=this.value">
      </div>
      <button class="btn-primary" id="btn-stage2" onclick="runStage3D('stage2')">Generate TRELLIS 3D Meshes (Stage 2)</button>

      <!-- Stage 2 Live Progress Bar -->
      <div id="s2-progress-box" class="progress-widget">
        <div class="progress-header">
          <span class="progress-step-label" id="s2-progress-label">Initializing TRELLIS 3D mesher...</span>
          <span class="progress-pct-badge" id="s2-progress-pct">0%</span>
        </div>
        <div class="progress-track">
          <div class="progress-fill" id="s2-progress-fill"></div>
        </div>
        <div class="progress-log" id="s2-progress-log"></div>
      </div>

      <!-- Inline Stage 2 TRELLIS Result Preview -->
      <div id="s2-inline-box" style="display:none; margin-top:12px; border-top:1px solid var(--border); padding-top:10px;">
        <div style="font-size:12px; font-weight:600; color:#93c5fd; margin-bottom:6px;">Stage 2 TRELLIS 3D Concept Models:</div>
        <div style="display:grid; grid-template-columns:1fr 1fr; gap:8px;">
          <div>
            <div style="font-size:11px;color:var(--muted);margin-bottom:4px;">Exploded Parts</div>
            <a id="link-s2a-inline" href="#" target="_blank"><img id="img-s2a-inline" src="" style="width:100%;border-radius:6px;border:1px solid var(--border);display:block;"></a>
          </div>
          <div>
            <div style="font-size:11px;color:var(--muted);margin-bottom:4px;">Assembled 3D Blockout</div>
            <a id="link-s2b-inline" href="#" target="_blank"><img id="img-s2b-inline" src="" style="width:100%;border-radius:6px;border:1px solid var(--border);display:block;"></a>
          </div>
        </div>
      </div>
    </div>

    <!-- STAGE 3 -->
    <div class="stage-card">
      <h3><span>3. SolidCraft Parametric CAD</span><span>Rust B-Rep</span></h3>
      <div class="control-row">
        <label>Execution Mode</label>
        <select id="scMode">
          <option value="bridge">Live Bridge Mode (solidcraft --control 7878)</option>
          <option value="headless">Headless CLI Mode (solidcraft-cli mcp)</option>
        </select>
      </div>
      <div class="control-row">
        <label><span>Slice Contour Tolerance (mm)</span><span id="val-tol">0.50</span></label>
        <input type="range" id="sliceTol" min="0.10" max="2.00" step="0.10" value="0.50" oninput="document.getElementById('val-tol').innerText=this.value">
      </div>
      <div class="control-row">
        <label><span>Relief Pocket Depth Scale</span><span id="val-pocket">1.00</span></label>
        <input type="range" id="pocketScale" min="0.50" max="1.50" step="0.05" value="1.00" oninput="document.getElementById('val-pocket').innerText=this.value">
      </div>
      <button class="btn-primary" id="btn-stage3" onclick="runStage3D('stage3')">Run SolidCraft Parametric CAD (Stage 3)</button>

      <!-- Stage 3 Live Progress Bar -->
      <div id="s3-progress-box" class="progress-widget">
        <div class="progress-header">
          <span class="progress-step-label" id="s3-progress-label">Initializing SolidCraft CAD engine...</span>
          <span class="progress-pct-badge" id="s3-progress-pct">0%</span>
        </div>
        <div class="progress-track">
          <div class="progress-fill" id="s3-progress-fill"></div>
        </div>
        <div class="progress-log" id="s3-progress-log"></div>
      </div>

      <!-- Inline Stage 3 SolidCraft Result Preview -->
      <div id="s3-inline-box" style="display:none; margin-top:12px; border-top:1px solid var(--border); padding-top:10px;">
        <div style="font-size:12px; font-weight:600; color:#93c5fd; margin-bottom:6px;">Stage 3 SolidCraft Sharp B-Rep CAD:</div>
        <div style="display:grid; grid-template-columns:1fr 1fr; gap:8px;">
          <div>
            <div style="font-size:11px;color:var(--muted);margin-bottom:4px;">Primary CAD Sub-Assembly</div>
            <a id="link-s3a-inline" href="#" target="_blank"><img id="img-s3a-inline" src="" style="width:100%;border-radius:6px;border:1px solid var(--border);display:block;"></a>
          </div>
          <div>
            <div style="font-size:11px;color:var(--muted);margin-bottom:4px;">Full Sharp B-Rep CAD</div>
            <a id="link-s3b-inline" href="#" target="_blank"><img id="img-s3b-inline" src="" style="width:100%;border-radius:6px;border:1px solid var(--border);display:block;"></a>
          </div>
        </div>
      </div>
    </div>

    <!-- STAGE 4 -->
    <div class="stage-card">
      <h3><span>4. Blender 4.5 Hard-Surface Bevel</span><span>Cycles GPU</span></h3>
      <div class="control-row">
        <label><span>CAD Edge Bevel Width (m)</span><span id="val-bevel">0.008</span></label>
        <input type="range" id="bevelWidth" min="0.002" max="0.020" step="0.001" value="0.008" oninput="document.getElementById('val-bevel').innerText=this.value">
      </div>
      <div class="control-row">
        <label><span>Bevel Segments</span><span id="val-bseg">3</span></label>
        <input type="range" id="bevelSegs" min="1" max="6" step="1" value="3" oninput="document.getElementById('val-bseg').innerText=this.value">
      </div>
      <div class="control-row">
        <label><span>Bevel Limit Angle (deg)</span><span id="val-bang">32°</span></label>
        <input type="range" id="bevelAngle" min="15" max="60" step="1" value="32" oninput="document.getElementById('val-bang').innerText=this.value+'°'">
      </div>
      <div class="control-row">
        <label><span>Cycles Micro-Bevel Shader Radius</span><span id="val-sbev">0.014</span></label>
        <input type="range" id="shaderBevel" min="0.000" max="0.030" step="0.002" value="0.014" oninput="document.getElementById('val-sbev').innerText=this.value">
      </div>
      <div class="control-row">
        <label><span>Cycles RTX A4000 GPU Samples</span><span id="val-samp">128</span></label>
        <input type="range" id="cyclesSamples" min="32" max="256" step="16" value="128" oninput="document.getElementById('val-samp').innerText=this.value">
      </div>
      <button class="btn-primary btn-green" id="btn-stage4" onclick="runStage3D('stage4')">Run Blender Bevel & VFX Render (Stage 4)</button>

      <!-- Stage 4 Live Progress Bar -->
      <div id="s4-progress-box" class="progress-widget">
        <div class="progress-header">
          <span class="progress-step-label" id="s4-progress-label">Initializing Blender 4.5 Cycles GPU...</span>
          <span class="progress-pct-badge" id="s4-progress-pct">0%</span>
        </div>
        <div class="progress-track">
          <div class="progress-fill" id="s4-progress-fill"></div>
        </div>
        <div class="progress-log" id="s4-progress-log"></div>
      </div>

      <!-- Inline Stage 4 Blender VFX Result Preview -->
      <div id="s4-inline-box" style="display:none; margin-top:12px; border-top:1px solid var(--border); padding-top:10px;">
        <div style="font-size:12px; font-weight:600; color:#34d399; margin-bottom:6px;">Stage 4 Blender 4.5 Beveled & Weathered Renders:</div>
        <div style="display:grid; grid-template-columns:1fr 1fr; gap:8px;">
          <div>
            <div style="font-size:11px;color:var(--muted);margin-bottom:4px;">Beveled Clay Specular QC</div>
            <a id="link-s4a-inline" href="#" target="_blank"><img id="img-s4a-inline" src="" style="width:100%;border-radius:6px;border:1px solid var(--border);display:block;"></a>
          </div>
          <div>
            <div style="font-size:11px;color:var(--muted);margin-bottom:4px;">Final Weathered VFX Render</div>
            <a id="link-s4b-inline" href="#" target="_blank"><img id="img-s4b-inline" src="" style="width:100%;border-radius:6px;border:1px solid var(--border);display:block;"></a>
          </div>
        </div>
      </div>
    </div>
  </div>

  <!-- VIEWPORT GALLERY -->
  <div class="viewport">
    <div class="grid-renders">
      <div class="render-panel">
        <div class="render-panel-header">
          <span>Stage 1: Current Image Segmentation & Cutouts</span>
          <a href="/files/outputs/stage1_segments/segmentation_manifest.json" target="_blank" style="color:#60a5fa;font-size:12px;">Manifest JSON</a>
        </div>
        <div id="stage1-empty-msg" style="padding:32px 16px;text-align:center;color:var(--muted);font-size:13px;">1. Select a concept image and click <b>Segment Concept Parts</b>.</div>
        <img id="img-stage1" src="" style="display:none;" alt="Stage 1">
      </div>

      <div class="render-panel">
        <div class="render-panel-header">
          <span>Stage 2: TRELLIS 2 Volumetric Concept Meshes</span>
          <a href="/files/renders/step2a_trellis_exploded.png" target="_blank" style="color:#60a5fa;font-size:12px;">View Exploded</a>
        </div>
        <div id="stage2-empty-msg" style="padding:32px 16px;text-align:center;color:var(--muted);font-size:13px;">2. Once happy with segmentation, click <b>Generate TRELLIS 3D Meshes</b>.</div>
        <img id="img-stage2" src="" style="display:none;" alt="Stage 2">
      </div>

      <div class="render-panel">
        <div class="render-panel-header">
          <span>Stage 3: SolidCraft Parametric CAD (Sharp B-Rep)</span>
          <a href="/files/outputs/stage3_solidcraft_cad/mech_landing_leg.solidcraft.json" target="_blank" style="color:#60a5fa;font-size:12px;">.solidcraft.json</a>
        </div>
        <div id="stage3-empty-msg" style="padding:32px 16px;text-align:center;color:var(--muted);font-size:13px;">3. Once happy with TRELLIS meshes, click <b>Run SolidCraft Parametric CAD</b>.</div>
        <img id="img-stage3" src="" style="display:none;" alt="Stage 3">
      </div>

      <div class="render-panel">
        <div class="render-panel-header">
          <span>Stage 4: Blender 4.5 Beveled VFX Production Asset</span>
          <a href="/files/renders/step4a_blender_beveled_clay.png" target="_blank" style="color:#60a5fa;font-size:12px;">View Bevel Clay</a>
        </div>
        <div id="stage4-empty-msg" style="padding:32px 16px;text-align:center;color:var(--muted);font-size:13px;">4. Once happy with SolidCraft CAD, click <b>Run Blender Bevel & VFX Render</b>.</div>
        <img id="img-stage4" src="" style="display:none;" alt="Stage 4">
      </div>
    </div>
  </div>
</div>

<script>
function readFileAsDataURL(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

function clearDisplayedSegments() {
  document.getElementById('inline-parts-box').style.display = 'none';
  document.getElementById('inline-parts-grid').innerHTML = '';
  const icBox = document.getElementById('interactive-concept-box');
  if (icBox) icBox.style.display = 'none';
  const pin = document.getElementById('click-pin-marker');
  if (pin) pin.style.display = 'none';
  const inlineImg = document.getElementById('img-stage1-inline');
  inlineImg.style.display = 'none';
  inlineImg.src = '';
  const mainImg = document.getElementById('img-stage1');
  mainImg.style.display = 'none';
  mainImg.src = '';
  const emptyMsg = document.getElementById('stage1-empty-msg');
  if (emptyMsg) emptyMsg.style.display = 'block';

  // Also hide downstream stage previews until user initiates each stage for current segments
  ['s2', 's3', 's4'].forEach(p => {
    const ibox = document.getElementById(p + '-inline-box');
    if (ibox) ibox.style.display = 'none';
    const pbox = document.getElementById(p + '-progress-box');
    if (pbox) pbox.classList.remove('visible');
  });
  ['2', '3', '4'].forEach(n => {
    const vimg = document.getElementById('img-stage' + n);
    if (vimg) { vimg.style.display = 'none'; vimg.src = ''; }
    const emsg = document.getElementById('stage' + n + '-empty-msg');
    if (emsg) emsg.style.display = 'block';
  });
}

function renderPartsGallery(parts, ts) {
  const box = document.getElementById('inline-parts-box');
  const grid = document.getElementById('inline-parts-grid');
  const title = document.getElementById('inline-parts-title');
  if (!parts || !parts.length) return;
  box.style.display = 'block';
  const enabledCount = parts.filter(p => p.enabled !== false).length;
  title.innerText = `Segmented Parts (${enabledCount}/${parts.length} Selected for 3D):`;
  grid.innerHTML = parts.map(p => {
    const isEnabled = p.enabled !== false;
    const imgUrl = (p.cutout || p.url) + '?t=' + ts;
    const borderCol = isEnabled ? '#10b981' : '#374151';
    const bgCol = isEnabled ? '#18222d' : '#14161d';
    const opacityVal = isEnabled ? '1.0' : '0.38';
    const badgeBg = isEnabled ? 'rgba(16,185,129,0.18)' : 'rgba(239,68,68,0.15)';
    const badgeCol = isEnabled ? '#34d399' : '#f87171';
    const badgeText = isEnabled ? '☑ Included in 3D' : '☐ Excluded';
    return `
      <div style="background:${bgCol};border:2px solid ${borderCol};border-radius:7px;padding:7px;text-align:center;color:var(--text);font-size:11px;display:flex;flex-direction:column;justify-content:space-between;transition:all 0.15s;">
        <label style="display:flex;align-items:center;justify-content:space-between;background:${badgeBg};color:${badgeCol};padding:4px 7px;border-radius:5px;margin-bottom:6px;cursor:pointer;font-weight:700;font-size:11px;">
          <span style="display:flex;align-items:center;gap:5px;">
            <input type="checkbox" ${isEnabled ? 'checked' : ''} onchange="toggleSegment(${p.id}, this.checked)" style="width:15px;height:15px;accent-color:#10b981;cursor:pointer;">
            <span>${badgeText}</span>
          </span>
          <span style="color:#9ca3af;font-weight:600;">#${p.id}</span>
        </label>
        <a href="${imgUrl}" target="_blank" style="text-decoration:none;color:var(--text);opacity:${opacityVal};">
          <img src="${imgUrl}" style="width:100%;height:110px;object-fit:contain;background:#0d0f13;border-radius:4px;margin-bottom:4px;">
          <div style="font-weight:600;line-height:1.25;">${p.id}. ${p.name}</div>
        </a>
      </div>
    `;
  }).join('');
}

function applySegmentationResponse(data) {
  const ts = Date.now();
  const emptyMsg = document.getElementById('stage1-empty-msg');
  if (emptyMsg) emptyMsg.style.display = 'none';
  const mainImg = document.getElementById('img-stage1');
  mainImg.src = data.board + '?t=' + ts;
  mainImg.style.display = 'block';
  const inlineImg = document.getElementById('img-stage1-inline');
  inlineImg.src = data.board + '?t=' + ts;
  inlineImg.style.display = 'block';

  if (data.interactive_img) {
    const icBox = document.getElementById('interactive-concept-box');
    const icImg = document.getElementById('img-interactive-concept');
    if (icBox && icImg) {
      icImg.src = data.interactive_img + '?t=' + ts;
      icBox.style.display = 'block';
    }
  }
  if (data.parts) {
    renderPartsGallery(data.parts, ts);
  }
}

async function toggleSegment(partId, enabledState) {
  const status = document.getElementById('status-bar');
  status.innerText = `Updating segment #${partId} (${enabledState ? 'Included' : 'Excluded'})...`;
  try {
    const res = await fetch('/api/toggle_segment', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: partId, enabled: !!enabledState })
    });
    const data = await res.json();
    if (data.status === 'ok') {
      applySegmentationResponse(data);
      status.innerText = `Updated segments: ${data.enabled_parts} of ${data.num_parts} segments selected for 3D generation.`;
    }
  } catch (err) {
    status.innerText = 'Error toggling segment: ' + err.message;
  }
}

async function toggleAllSegments(enabledState) {
  const status = document.getElementById('status-bar');
  status.innerText = enabledState ? 'Checking all segments...' : 'Unchecking all segments (tap any part on image to select it)...';
  try {
    const res = await fetch('/api/toggle_segment', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ all_enabled: !!enabledState })
    });
    const data = await res.json();
    if (data.status === 'ok') {
      applySegmentationResponse(data);
      status.innerText = enabledState
        ? `All ${data.num_parts} segments checked for 3D generation.`
        : `All segments unchecked — tap directly on any part (e.g. a foot/leg) on the image above to select it!`;
    }
  } catch (err) {
    status.innerText = 'Error updating segments: ' + err.message;
  }
}

async function handleConceptImageClick(evt) {
  const imgEl = document.getElementById('img-interactive-concept');
  if (!imgEl) return;
  const rect = imgEl.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return;

  const normX = Math.max(0, Math.min(1, (evt.clientX - rect.left) / rect.width));
  const normY = Math.max(0, Math.min(1, (evt.clientY - rect.top) / rect.height));

  const pin = document.getElementById('click-pin-marker');
  if (pin) {
    pin.style.left = (normX * 100) + '%';
    pin.style.top = (normY * 100) + '%';
    pin.style.display = 'block';
  }

  const matchSiblings = document.getElementById('chk-match-siblings').checked;
  const isolateClicked = document.getElementById('chk-isolate-clicked').checked;
  const fgThresh = parseFloat(document.getElementById('fgThresh').value || '28');
  const status = document.getElementById('status-bar');

  updateProgressWidget('seg', 15, `Point-segmenting part at (${Math.round(normX*100)}%, ${Math.round(normY*100)}%)...`, [
    `[15%] Clicked point (${Math.round(normX*100)}%, ${Math.round(normY*100)}%) on concept image`,
    `[45%] Extracting shadow-free mechanical component & ${matchSiblings ? 'matching sibling parts (e.g. all feet)' : 'single part'}...`
  ]);
  status.innerText = `Point-segmenting clicked part at (${Math.round(normX*100)}%, ${Math.round(normY*100)}%)...`;

  try {
    const res = await fetch('/api/click_segment', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        norm_x: normX,
        norm_y: normY,
        match_siblings: matchSiblings,
        isolate_clicked: isolateClicked,
        thresh: fgThresh
      })
    });
    const data = await res.json();
    if (data.status === 'ok') {
      applySegmentationResponse(data);
      const doneSteps = [
        `[15%] Clicked at (${Math.round(normX*100)}%, ${Math.round(normY*100)}%) on concept image`,
        `[50%] Isolated shadow-free component: ${data.clicked_part}`,
        `[85%] Updated RGBA cutouts & segmentation manifest (${data.enabled_parts}/${data.num_parts} active)`,
        `[100%] Selected '${data.clicked_part}'!`
      ];
      updateProgressWidget('seg', 100, `Selected '${data.clicked_part}' (${data.enabled_parts} active)`, doneSteps);
      status.innerText = `100% — Selected '${data.clicked_part}' (${data.enabled_parts} of ${data.num_parts} segments checked).`;
    } else {
      updateProgressWidget('seg', 100, 'Error: ' + data.error, ['Error: ' + data.error]);
      status.innerText = 'Error: ' + data.error;
    }
  } catch (err) {
    updateProgressWidget('seg', 100, 'Error: ' + err.message, ['Error: ' + err.message]);
    status.innerText = 'Error: ' + err.message;
  }
}

function updateProgressWidget(prefix, percent, stepText, historyList) {
  const box = document.getElementById(prefix + '-progress-box');
  const label = document.getElementById(prefix + '-progress-label');
  const pct = document.getElementById(prefix + '-progress-pct');
  const fill = document.getElementById(prefix + '-progress-fill');
  const logBox = document.getElementById(prefix + '-progress-log');
  if (!box) return;
  box.classList.add('visible');
  const clamped = Math.max(0, Math.min(100, Math.round(percent)));
  label.innerText = stepText || 'Processing...';
  pct.innerText = clamped + '%';
  fill.style.width = clamped + '%';
  if (historyList && historyList.length) {
    logBox.innerHTML = historyList.map((item, idx) => {
      const isLast = (idx === historyList.length - 1) && clamped < 100;
      const cls = isLast ? 'current' : 'done';
      const icon = isLast ? '▶ ' : '✓ ';
      return `<div class="${cls}">${icon}${item}</div>`;
    }).join('');
    logBox.scrollTop = logBox.scrollHeight;
  }
}

function sendPostWithUploadProgress(url, jsonString, onUploadPct) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', url, true);
    xhr.setRequestHeader('Content-Type', 'application/json');
    if (xhr.upload && onUploadPct) {
      xhr.upload.onprogress = (evt) => {
        if (evt.lengthComputable) {
          onUploadPct((evt.loaded / evt.total) * 100);
        }
      };
    }
    xhr.onload = () => {
      try {
        resolve(JSON.parse(xhr.responseText));
      } catch (e) {
        reject(new Error('Invalid JSON response from server'));
      }
    };
    xhr.onerror = () => reject(new Error('Network request failed'));
    xhr.send(jsonString);
  });
}

async function resetDefaultConcept() {
  document.getElementById('conceptFile').value = '';
  await runSegmentation(true);
}

async function runSegmentation(resetDefault = false) {
  const status = document.getElementById('status-bar');
  const btn = document.getElementById('btn-segment');
  status.innerText = 'Starting Stage 1 Concept Segmentation (0 tokens)...';
  btn.innerText = 'Segmenting Concept Parts...';
  btn.disabled = true;

  const historyLog = [];
  const pushLocalStep = (pct, msg) => {
    const entry = `[${Math.round(pct)}%] ${msg}`;
    if (!historyLog.length || historyLog[historyLog.length - 1] !== entry) {
      historyLog.push(entry);
    }
    updateProgressWidget('seg', pct, msg, historyLog);
    status.innerText = `${Math.round(pct)}% — ${msg}`;
  };

  // Immediately clear any previous segmented images so only the current run will be shown
  clearDisplayedSegments();
  pushLocalStep(3, 'Preparing concept image payload...');

  let pollTimer = null;
  try {
    const numParts = document.getElementById('numParts').value;
    const fgThresh = document.getElementById('fgThresh').value;
    const fileInput = document.getElementById('conceptFile');
    const payload = {
      parts: parseInt(numParts, 10),
      thresh: parseFloat(fgThresh),
      reset_default: !!resetDefault
    };

    if (!resetDefault && fileInput.files && fileInput.files[0]) {
      pushLocalStep(6, `Reading selected image (${fileInput.files[0].name})...`);
      payload.image_base64 = await readFileAsDataURL(fileInput.files[0]);
      payload.filename = fileInput.files[0].name;
    }

    const bodyStr = JSON.stringify(payload);

    // Poll backend progress every 120ms while server processes segmentation
    pollTimer = setInterval(async () => {
      try {
        const pr = await fetch('/api/progress');
        const pdata = await pr.json();
        if (pdata.action === 'segment' && pdata.percent >= 15) {
          const merged = [...historyLog.filter(x => !x.startsWith('[15%]') && !x.startsWith('[20%]')), ...(pdata.history || [])];
          updateProgressWidget('seg', pdata.percent, pdata.step, merged);
          status.innerText = `${pdata.percent}% — ${pdata.step}`;
        }
      } catch (e) {}
    }, 120);

    const data = await sendPostWithUploadProgress(
      `/api/segment?parts=${numParts}&thresh=${fgThresh}`,
      bodyStr,
      (uploadPct) => {
        const mapped = 6 + Math.round(uploadPct * 0.12); // 6% -> 18%
        updateProgressWidget('seg', mapped, `Uploading image to workstation (${Math.round(uploadPct)}%)...`, [
          ...historyLog,
          `[${mapped}%] Uploading image to workstation (${Math.round(uploadPct)}%)...`
        ]);
      }
    );

    if (pollTimer) clearInterval(pollTimer);

    if (data.status === 'ok') {
      applySegmentationResponse(data);
      const finalSteps = [
        '[10%] Uploaded & decoded concept image',
        '[40%] Rejected cast shadows & extracted hard-surface foreground',
        '[68%] Separated atomic parts (including drone feet/legs, rotors & body)',
        `[88%] Saved ${data.num_parts} transparent RGBA part cutouts`,
        `[100%] Stage 1 Complete — ${data.num_parts} shadow-free parts ready!`
      ];
      updateProgressWidget('seg', 100, `Complete: ${data.num_parts} shadow-free parts ready!`, finalSteps);
      status.innerText = `100% — Stage 1 complete: ${data.num_parts} shadow-free parts segmented. Tap any part on the image or uncheck segments!`;
    } else {
      updateProgressWidget('seg', 100, 'Error: ' + data.error, [...historyLog, 'Error: ' + data.error]);
      status.innerText = 'Error: ' + data.error;
    }
  } catch (err) {
    if (pollTimer) clearInterval(pollTimer);
    updateProgressWidget('seg', 100, 'Error: ' + err.message, [...historyLog, 'Error: ' + err.message]);
    status.innerText = 'Error: ' + err.message;
  } finally {
    btn.innerText = '1. Segment Concept Parts (Shadow-Free)';
    btn.disabled = false;
  }
}

async function runStage3D(stageName) {
  const status = document.getElementById('status-bar');
  const stageMeta = {
    stage2: {
      prefix: 's2',
      btnId: 'btn-stage2',
      btnLabel: 'Generate TRELLIS 3D Meshes (Stage 2)',
      runningLabel: 'Generating TRELLIS 3D Meshes...',
      startMsg: 'Launching TRELLIS 2 Volumetric 3D Mesher on RTX A4000...',
      imgA: '/files/renders/step2a_trellis_exploded.png',
      imgB: '/files/renders/step2b_trellis_assembled.png',
      mainImgId: 'img-stage2',
      emptyMsgId: 'stage2-empty-msg',
      doneSteps: [
        '[15%] Initialized Blender 4.5.4 LTS & RTX A4000 CUDA GPU',
        '[40%] Extruded segmented part contours into 3D volumes',
        '[68%] Applied FlexiCubes Voxel Remesh & Organic Smoothing',
        '[85%] Exported TRELLIS .obj meshes & rendered Assembled 3D view',
        '[100%] Stage 2 Complete — Exploded & Assembled TRELLIS 3D models ready!'
      ]
    },
    stage3: {
      prefix: 's3',
      btnId: 'btn-stage3',
      btnLabel: 'Run SolidCraft Parametric CAD (Stage 3)',
      runningLabel: 'Running SolidCraft Parametric CAD...',
      startMsg: 'Launching SolidCraft B-Rep CAD Reconstruction from TRELLIS Meshes...',
      imgA: '/files/renders/step3a_solidcraft_foot_and_strut.png',
      imgB: '/files/renders/step3b_solidcraft_full_sharp_cad.png',
      mainImgId: 'img-stage3',
      emptyMsgId: 'stage3-empty-msg',
      doneSteps: [
        '[15%] Sliced Stage 2 TRELLIS meshes along orthogonal YZ/XY/XZ planes',
        '[45%] Extracted planar profiles, recessed relief pockets & pin bores',
        '[70%] Built primary SolidCraft B-Rep CAD sub-assembly',
        '[90%] Completed full sharp SolidCraft B-Rep CAD assembly (.solidcraft.json)',
        '[100%] Stage 3 Complete — Sharp SolidCraft B-Rep CAD ready!'
      ]
    },
    stage4: {
      prefix: 's4',
      btnId: 'btn-stage4',
      btnLabel: 'Run Blender Bevel & VFX Render (Stage 4)',
      runningLabel: 'Rendering Beveled VFX Asset on GPU...',
      startMsg: 'Launching Blender 4.5 Hard-Surface Bevel & Cycles VFX LookDev...',
      imgA: '/files/renders/step4a_blender_beveled_clay.png',
      imgB: '/files/renders/step4b_final_vfx_production.png',
      mainImgId: 'img-stage4',
      emptyMsgId: 'stage4-empty-msg',
      doneSteps: [
        '[15%] Loaded Stage 3 SolidCraft sharp B-Rep CAD geometry',
        '[42%] Applied multi-segment hard-surface Bevel + Weighted Normals',
        '[68%] Rendered Stage 4A Beveled Clay Specular Highlight QC',
        '[92%] Applied weathered gunmetal steel, crevice AO & chrome shaders',
        '[100%] Stage 4 Complete — Final Weathered VFX Production Render ready!'
      ]
    }
  }[stageName];

  if (!stageMeta) return;
  const btn = document.getElementById(stageMeta.btnId);
  btn.innerText = stageMeta.runningLabel;
  btn.disabled = true;

  const inlineBox = document.getElementById(stageMeta.prefix + '-inline-box');
  if (inlineBox) inlineBox.style.display = 'none';

  updateProgressWidget(stageMeta.prefix, 8, stageMeta.startMsg, [
    `[8%] ${stageMeta.startMsg}`
  ]);
  status.innerText = `8% — ${stageMeta.startMsg}`;

  const pollTimer = setInterval(async () => {
    try {
      const pr = await fetch('/api/progress');
      const pdata = await pr.json();
      if (pdata.action === stageName) {
        updateProgressWidget(stageMeta.prefix, pdata.percent, pdata.step, pdata.history || []);
        status.innerText = `${pdata.percent}% — ${pdata.step}`;
      }
    } catch (e) {}
  }, 200);

  try {
    const params = new URLSearchParams({
      stage: stageName,
      voxel: document.getElementById('voxelSize').value,
      smooth: document.getElementById('smoothIter').value,
      pocketScale: document.getElementById('pocketScale').value,
      bevelWidth: document.getElementById('bevelWidth').value,
      bevelSegs: document.getElementById('bevelSegs').value,
      bevelAngle: document.getElementById('bevelAngle').value,
      shaderBevel: document.getElementById('shaderBevel').value,
      samples: document.getElementById('cyclesSamples').value
    });
    const res = await fetch('/api/rebuild_3d?' + params.toString(), { method: 'POST' });
    const data = await res.json();
    clearInterval(pollTimer);
    if (data.status === 'ok') {
      const ts = Date.now();
      const urlA = stageMeta.imgA + '?t=' + ts;
      const urlB = stageMeta.imgB + '?t=' + ts;

      document.getElementById('img-' + stageMeta.prefix + 'a-inline').src = urlA;
      document.getElementById('link-' + stageMeta.prefix + 'a-inline').href = urlA;
      document.getElementById('img-' + stageMeta.prefix + 'b-inline').src = urlB;
      document.getElementById('link-' + stageMeta.prefix + 'b-inline').href = urlB;
      if (inlineBox) inlineBox.style.display = 'block';

      const emptyMsg = document.getElementById(stageMeta.emptyMsgId);
      if (emptyMsg) emptyMsg.style.display = 'none';
      const mainImg = document.getElementById(stageMeta.mainImgId);
      if (mainImg) {
        mainImg.src = urlB;
        mainImg.style.display = 'block';
      }

      updateProgressWidget(stageMeta.prefix, 100, stageMeta.doneSteps[stageMeta.doneSteps.length - 1].replace('[100%] ', ''), stageMeta.doneSteps);
      status.innerText = '100% — ' + stageMeta.doneSteps[stageMeta.doneSteps.length - 1].replace('[100%] ', '');
    } else {
      updateProgressWidget(stageMeta.prefix, 100, 'Error: ' + data.error, ['Error: ' + data.error]);
      status.innerText = 'Error: ' + data.error;
    }
  } catch (err) {
    clearInterval(pollTimer);
    updateProgressWidget(stageMeta.prefix, 100, 'Error: ' + err.message, ['Error: ' + err.message]);
    status.innerText = 'Error: ' + err.message;
  } finally {
    btn.innerText = stageMeta.btnLabel;
    btn.disabled = false;
  }
}
</script>
</body>
</html>
"""


class StudioGUIHandler(BaseHTTPRequestHandler):
    def do_HEAD(self):
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.end_headers()

    def do_GET(self):
        parsed = urlparse(self.path)
        if parsed.path == "/" or parsed.path == "/index.html":
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.end_headers()
            self.wfile.write(HTML_UI.encode("utf-8"))
        elif parsed.path == "/api/progress":
            self._send_json(PROGRESS_STATE)
        elif parsed.path.startswith("/files/"):
            rel_path = parsed.path[len("/files/"):]
            full_path = os.path.abspath(os.path.join(BASE_DIR, rel_path))
            if full_path.startswith(BASE_DIR) and os.path.isfile(full_path):
                self.send_response(200)
                if full_path.endswith(".png"):
                    self.send_header("Content-Type", "image/png")
                elif full_path.endswith(".json"):
                    self.send_header("Content-Type", "application/json")
                else:
                    self.send_header("Content-Type", "application/octet-stream")
                self.end_headers()
                with open(full_path, "rb") as f:
                    self.wfile.write(f.read())
            else:
                self.send_error(404, "File not found")
        else:
            self.send_error(404)

    def do_POST(self):
        parsed = urlparse(self.path)
        qs = parse_qs(parsed.query)
        if parsed.path == "/api/segment":
            try:
                set_progress("segment", 15, "Receiving image payload on workstation...", active=True, reset_history=True)
                content_len = int(self.headers.get("Content-Length", "0"))
                body_data = {}
                if content_len > 0:
                    raw_body = self.rfile.read(content_len)
                    try:
                        body_data = json.loads(raw_body.decode("utf-8"))
                    except Exception:
                        body_data = {}

                parts = int(body_data.get("parts", qs.get("parts", ["4"])[0]))
                thresh = float(body_data.get("thresh", qs.get("thresh", ["28"])[0]))

                if body_data.get("reset_default"):
                    ACTIVE_CONCEPT["path"] = DEFAULT_CONCEPT
                    ACTIVE_CONCEPT["is_custom"] = False
                elif body_data.get("image_base64"):
                    set_progress("segment", 18, "Decoding uploaded image & saving to workspace...", active=True)
                    b64_str = body_data["image_base64"]
                    if "," in b64_str:
                        b64_str = b64_str.split(",", 1)[1]
                    img_bytes = base64.b64decode(b64_str)
                    arr = np.frombuffer(img_bytes, dtype=np.uint8)
                    decoded = cv2.imdecode(arr, cv2.IMREAD_COLOR)
                    if decoded is None:
                        raise ValueError("Uploaded file could not be decoded as an image.")
                    custom_path = os.path.join(SEG_DIR, "uploaded_concept.png")
                    cv2.imwrite(custom_path, decoded)
                    ACTIVE_CONCEPT["path"] = custom_path
                    ACTIVE_CONCEPT["is_custom"] = True

                result = run_custom_segmentation(
                    ACTIVE_CONCEPT["path"],
                    num_parts=parts,
                    fg_thresh=thresh,
                    is_custom=ACTIVE_CONCEPT["is_custom"],
                )
                self._send_json(result)
            except Exception as e:
                set_progress("segment", 100, f"Error: {e}", active=False)
                self._send_json({"status": "error", "error": str(e)})
        elif parsed.path == "/api/click_segment":
            try:
                content_len = int(self.headers.get("Content-Length", "0"))
                body_data = json.loads(self.rfile.read(content_len).decode("utf-8")) if content_len > 0 else {}
                norm_x = float(body_data.get("norm_x", 0.5))
                norm_y = float(body_data.get("norm_y", 0.5))
                match_siblings = bool(body_data.get("match_siblings", True))
                isolate_clicked = bool(body_data.get("isolate_clicked", False))
                thresh = float(body_data.get("thresh", 28.0))
                result = run_click_point_segmentation(
                    norm_x=norm_x,
                    norm_y=norm_y,
                    match_siblings=match_siblings,
                    isolate_clicked=isolate_clicked,
                    fg_thresh=thresh,
                )
                self._send_json(result)
            except Exception as e:
                set_progress("segment", 100, f"Error: {e}", active=False)
                self._send_json({"status": "error", "error": str(e)})
        elif parsed.path == "/api/toggle_segment":
            try:
                content_len = int(self.headers.get("Content-Length", "0"))
                body_data = json.loads(self.rfile.read(content_len).decode("utf-8")) if content_len > 0 else {}
                segments = LATEST_SEG_CACHE.get("segments") or []
                if not segments:
                    run_custom_segmentation(
                        ACTIVE_CONCEPT["path"],
                        num_parts=7,
                        fg_thresh=28.0,
                        is_custom=ACTIVE_CONCEPT["is_custom"],
                    )
                    segments = LATEST_SEG_CACHE["segments"]

                if "all_enabled" in body_data:
                    state = bool(body_data["all_enabled"])
                    for s in segments:
                        s["enabled"] = state
                elif "id" in body_data:
                    target_id = int(body_data["id"])
                    state = bool(body_data.get("enabled", True))
                    for s in segments:
                        if int(s.get("id", 0)) == target_id:
                            s["enabled"] = state

                result = _rebuild_cards_and_manifest_from_cache()
                self._send_json(result)
            except Exception as e:
                self._send_json({"status": "error", "error": str(e)})
        elif parsed.path == "/api/rebuild_3d":
            target_stage = qs.get("stage", ["all"])[0].lower()
            try:
                set_progress(target_stage, 12, f"Initializing Blender 4.5.4 LTS & RTX A4000 for {target_stage.upper()}...", active=True, reset_history=True)
                env = os.environ.copy()
                env["GUI_TARGET_STAGE"] = target_stage
                env["GUI_VOXEL_SIZE"] = qs.get("voxel", ["0.022"])[0]
                env["GUI_SMOOTH_ITER"] = qs.get("smooth", ["3"])[0]
                env["GUI_POCKET_SCALE"] = qs.get("pocketScale", ["1.0"])[0]
                env["GUI_BEVEL_WIDTH"] = qs.get("bevelWidth", ["0.008"])[0]
                env["GUI_BEVEL_SEGS"] = qs.get("bevelSegs", ["3"])[0]
                env["GUI_BEVEL_ANGLE"] = qs.get("bevelAngle", ["32"])[0]
                env["GUI_SHADER_BEVEL"] = qs.get("shaderBevel", ["0.014"])[0]
                env["GUI_CYCLES_SAMPLES"] = qs.get("samples", ["128"])[0]
                blender_bin = find_blender_executable()
                proc = subprocess.Popen(
                    [
                        blender_bin, "-b", "-P",
                        os.path.join(BASE_DIR, "src", "build_mech_leg_stages.py")
                    ],
                    env=env,
                    stdout=subprocess.PIPE,
                    stderr=subprocess.STDOUT,
                    text=True,
                )
                for line in proc.stdout:
                    s = line.strip()
                    if "STAGE2_START" in s:
                        set_progress(target_stage, 28, "Building 3D volumetric parts & applying FlexiCubes Voxel Remesh...", active=True)
                    elif "STAGE2_EXPORT" in s:
                        set_progress(target_stage, 52, "Exporting TRELLIS .obj meshes & rendering Assembled 3D view...", active=True)
                    elif "step2b_trellis_assembled" in s:
                        set_progress(target_stage, 78, "Rendered Assembled TRELLIS model; rendering Exploded parts view...", active=True)
                    elif "step2a_trellis_exploded" in s:
                        set_progress(target_stage, 96, "Finished Exploded & Assembled TRELLIS 3D renders!", active=True)
                    elif "STAGE3_START" in s:
                        set_progress(target_stage, 30, "Slicing TRELLIS meshes & constructing SolidCraft B-Rep CAD solids...", active=True)
                    elif "step3a_solidcraft_foot_and_strut" in s:
                        set_progress(target_stage, 65, "Rendered primary CAD sub-assembly; building full sharp B-Rep CAD...", active=True)
                    elif "step3b_solidcraft_full_sharp_cad" in s:
                        set_progress(target_stage, 96, "Exported .solidcraft.json & rendered full sharp CAD assembly!", active=True)
                    elif "STAGE4_START" in s:
                        set_progress(target_stage, 28, "Applying multi-segment hard-surface Bevel + Weighted Normals...", active=True)
                    elif "step4a_blender_beveled_clay" in s:
                        set_progress(target_stage, 64, "Rendered Beveled Clay Specular QC; rendering final weathered VFX asset...", active=True)
                    elif "step4b_final_vfx_production" in s:
                        set_progress(target_stage, 96, "Finished final weathered VFX production render on RTX A4000!", active=True)
                proc.wait()
                if proc.returncode != 0:
                    raise RuntimeError(f"Blender process exited with code {proc.returncode}")
                set_progress(target_stage, 100, f"{target_stage.upper()} complete!", active=False)
                self._send_json({"status": "ok", "stage": target_stage})
            except Exception as e:
                set_progress(target_stage, 100, f"Error: {e}", active=False)
                self._send_json({"status": "error", "error": str(e)})
        else:
            self.send_error(404)

    def _send_json(self, data):
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.end_headers()
        self.wfile.write(json.dumps(data).encode("utf-8"))


if __name__ == "__main__":
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8088
    server = ThreadingHTTPServer(("0.0.0.0", port), StudioGUIHandler)
    print(f"Concept-to-VFX Local GUI running at http://0.0.0.0:{port} (Zero API Credits/Tokens)", flush=True)
    server.serve_forever()
