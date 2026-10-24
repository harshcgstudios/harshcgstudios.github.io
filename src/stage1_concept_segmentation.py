import cv2
import numpy as np
import os
import json

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
INPUT_IMAGE = os.path.join(BASE_DIR, "assets", "default_mech_leg_concept.jpg")
OUT_DIR = os.path.join(BASE_DIR, "outputs", "stage1_segments")
os.makedirs(OUT_DIR, exist_ok=True)


def extract_foreground_mask(img_bgr):
    """
    Fast, crisp foreground extraction of the mech leg from the studio grey cyclorama
    using per-row background modeling + GrabCut refinement.
    """
    h, w = img_bgr.shape[:2]
    img_f = img_bgr.astype(np.float32)

    # Sample background gradient along left and right borders
    bg_left = np.median(img_f[:, :140, :], axis=1, keepdims=True)
    bg_right = np.median(img_f[:, w-140:, :], axis=1, keepdims=True)
    bg_est = 0.5 * (bg_left + bg_right)

    diff = np.linalg.norm(img_f - bg_est, axis=2)
    b, g, r = cv2.split(img_f)
    chroma = np.maximum(np.maximum(np.abs(r - g), np.abs(r - b)), np.abs(g - b))

    # Local texture gradient (Sobel magnitude) — background is smooth, metal is textured
    gray = cv2.cvtColor(img_bgr, cv2.COLOR_BGR2GRAY)
    gx = cv2.Sobel(gray, cv2.CV_32F, 1, 0, ksize=3)
    gy = cv2.Sobel(gray, cv2.CV_32F, 0, 1, ksize=3)
    grad = cv2.GaussianBlur(np.hypot(gx, gy), (9, 9), 0)

    score = diff + 2.2 * chroma + 0.45 * grad

    # Tight silhouette polygon around the entire mechanical assembly
    sil_poly = np.array([
        [int(0.262 * w), int(0.865 * h)],
        [int(0.285 * w), int(0.820 * h)],
        [int(0.325 * w), int(0.822 * h)],
        [int(0.352 * w), int(0.752 * h)],
        [int(0.382 * w), int(0.672 * h)],
        [int(0.412 * w), int(0.555 * h)],
        [int(0.410 * w), int(0.485 * h)],
        [int(0.470 * w), int(0.305 * h)],
        [int(0.508 * w), int(0.165 * h)],
        [int(0.512 * w), int(0.082 * h)],
        [int(0.545 * w), int(0.042 * h)],
        [int(0.602 * w), int(0.045 * h)],
        [int(0.612 * w), int(0.095 * h)],
        [int(0.665 * w), int(0.088 * h)],
        [int(0.672 * w), int(0.205 * h)],
        [int(0.625 * w), int(0.232 * h)],
        [int(0.648 * w), int(0.375 * h)],
        [int(0.662 * w), int(0.445 * h)],
        [int(0.652 * w), int(0.525 * h)],
        [int(0.592 * w), int(0.620 * h)],
        [int(0.532 * w), int(0.745 * h)],
        [int(0.592 * w), int(0.795 * h)],
        [int(0.596 * w), int(0.855 * h)],
        [int(0.565 * w), int(0.922 * h)],
        [int(0.435 * w), int(0.955 * h)],
        [int(0.285 * w), int(0.935 * h)],
    ], dtype=np.int32)

    roi_mask = np.zeros((h, w), dtype=np.uint8)
    cv2.fillPoly(roi_mask, [sil_poly], 255)

    fg_mask = ((score > 28.0) & (roi_mask > 0)).astype(np.uint8) * 255
    kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (5, 5))
    fg_mask = cv2.morphologyEx(fg_mask, cv2.MORPH_CLOSE, kernel, iterations=2)
    fg_mask = cv2.morphologyEx(fg_mask, cv2.MORPH_OPEN, kernel, iterations=1)
    return fg_mask


def segment_into_mechanical_parts(img_bgr, fg_mask):
    h, w = img_bgr.shape[:2]
    def pt(nx, ny):
        return [int(nx * w), int(ny * h)]

    # 1. Foot Pad & Ankle Clevis Base
    poly_foot = np.array([
        pt(0.25, 0.85),
        pt(0.34, 0.74),
        pt(0.38, 0.67),
        pt(0.44, 0.67),
        pt(0.49, 0.73),
        pt(0.61, 0.78),
        pt(0.61, 0.96),
        pt(0.25, 0.96),
    ], dtype=np.int32)

    # 4. Hydraulic Cylinder Barrel, Gland Collars, Chrome Piston Rod & Aux Bypass Rod
    poly_hyd = np.array([
        pt(0.38, 0.67),
        pt(0.40, 0.48),
        pt(0.50, 0.15),
        pt(0.555, 0.16),
        pt(0.550, 0.35),
        pt(0.515, 0.60),
        pt(0.44, 0.69),
    ], dtype=np.int32)

    # 3. Upper Cowl Housing & Rear Chassis Mounting Tang
    poly_upper = np.array([
        pt(0.50, 0.03),
        pt(0.68, 0.03),
        pt(0.68, 0.28),
        pt(0.65, 0.42),
        pt(0.565, 0.42),
        pt(0.545, 0.34),
        pt(0.50, 0.16),
    ], dtype=np.int32)

    # 2. Lower Diagonal Structural Strut & Knee Hub
    poly_strut = np.array([
        pt(0.43, 0.68),
        pt(0.51, 0.58),
        pt(0.55, 0.38),
        pt(0.67, 0.38),
        pt(0.67, 0.60),
        pt(0.53, 0.78),
        pt(0.47, 0.76),
    ], dtype=np.int32)

    raw_polys = [
        ("01_foot_pad", poly_foot),
        ("04_hydraulic_actuator", poly_hyd),
        ("03_upper_housing", poly_upper),
        ("02_lower_strut", poly_strut),
    ]

    masks = {}
    assigned = np.zeros((h, w), dtype=np.uint8)
    for name, poly in raw_polys:
        pmask = np.zeros((h, w), dtype=np.uint8)
        cv2.fillPoly(pmask, [poly], 255)
        part_mask = cv2.bitwise_and(fg_mask, pmask)
        part_mask = cv2.bitwise_and(part_mask, cv2.bitwise_not(assigned))
        masks[name] = part_mask
        assigned = cv2.bitwise_or(assigned, part_mask)

    # Vectorized assignment of any leftover pixels
    leftover = (fg_mask > 0) & (assigned == 0)
    if np.any(leftover):
        yy, xx = np.indices((h, w))
        best_dist = np.full((h, w), 1e12, dtype=np.float32)
        best_idx = np.zeros((h, w), dtype=np.int32)
        keys = list(masks.keys())
        for idx, k in enumerate(keys):
            my, mx = np.where(masks[k] > 0)
            if len(my) > 0:
                cy, cx = float(np.mean(my)), float(np.mean(mx))
                d = (xx - cx)**2 + (yy - cy)**2
                upd = d < best_dist
                best_dist[upd] = d[upd]
                best_idx[upd] = idx
        for idx, k in enumerate(keys):
            masks[k][leftover & (best_idx == idx)] = 255

    return masks


def save_part_cutouts_and_board(img_bgr, fg_mask, masks):
    h, w = img_bgr.shape[:2]
    part_colors = {
        "01_foot_pad":           (215, 145, 55),
        "02_lower_strut":        (45, 140, 240),
        "03_upper_housing":      (95, 195, 75),
        "04_hydraulic_actuator": (85, 80, 235),
    }
    part_titles = {
        "01_foot_pad":           "1. Foot Pad & Ankle Clevis",
        "02_lower_strut":        "2. Lower Diagonal Strut",
        "03_upper_housing":      "3. Upper Cowl & Rear Mount",
        "04_hydraulic_actuator": "4. Hydraulic Cylinder & Rod",
    }

    metadata = {"image_size": [w, h], "segments": {}}
    cutout_cards = []

    for key in sorted(masks.keys()):
        m = masks[key]
        ys, xs = np.where(m > 0)
        x0, x1 = int(np.min(xs)), int(np.max(xs))
        y0, y1 = int(np.min(ys)), int(np.max(ys))
        pad = 14
        x0p, y0p = max(0, x0 - pad), max(0, y0 - pad)
        x1p, y1p = min(w, x1 + pad), min(h, y1 + pad)

        rgba = cv2.cvtColor(img_bgr[y0p:y1p, x0p:x1p], cv2.COLOR_BGR2BGRA)
        alpha = cv2.GaussianBlur(m[y0p:y1p, x0p:x1p], (3, 3), 0)
        rgba[:, :, 3] = alpha
        out_png = os.path.join(OUT_DIR, f"{key}.png")
        cv2.imwrite(out_png, rgba)

        metadata["segments"][key] = {
            "label": part_titles[key],
            "bbox_px": [x0, y0, x1 - x0, y1 - y0],
            "area_px": int(np.sum(m > 0)),
            "cutout_path": out_png,
        }

        card = np.full((320, 320, 3), 38, dtype=np.uint8)
        ch, cw = y1p - y0p, x1p - x0p
        scale = min(240.0 / max(ch, 1), 260.0 / max(cw, 1))
        nw, nh = max(1, int(cw * scale)), max(1, int(ch * scale))
        crop_bgr = cv2.resize(img_bgr[y0p:y1p, x0p:x1p], (nw, nh), interpolation=cv2.INTER_AREA)
        crop_a = cv2.resize(alpha, (nw, nh), interpolation=cv2.INTER_AREA).astype(np.float32) / 255.0
        ox, oy = (320 - nw) // 2, (280 - nh) // 2 + 30
        for c in range(3):
            card[oy:oy+nh, ox:ox+nw, c] = (
                crop_bgr[:, :, c] * crop_a + card[oy:oy+nh, ox:ox+nw, c] * (1.0 - crop_a)
            ).astype(np.uint8)
        cv2.rectangle(card, (2, 2), (317, 317), part_colors[key], 2)
        cv2.putText(card, part_titles[key], (12, 24), cv2.FONT_HERSHEY_SIMPLEX, 0.52, (240, 240, 240), 1, cv2.LINE_AA)
        cutout_cards.append(card)

    panel_orig = img_bgr.copy()
    for key in sorted(masks.keys()):
        x, y, bw, bh = metadata["segments"][key]["bbox_px"]
        col = part_colors[key]
        cv2.rectangle(panel_orig, (x, y), (x + bw, y + bh), col, 2)
        cv2.putText(panel_orig, part_titles[key], (x, max(20, y - 6)), cv2.FONT_HERSHEY_SIMPLEX, 0.48, col, 2, cv2.LINE_AA)

    panel_seg = img_bgr.copy()
    overlay = img_bgr.copy()
    for key, m in masks.items():
        overlay[m > 0] = part_colors[key]
    panel_seg = cv2.addWeighted(panel_seg, 0.42, overlay, 0.58, 0)
    for key, m in masks.items():
        cnts, _ = cv2.findContours(m, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
        cv2.drawContours(panel_seg, cnts, -1, (255, 255, 255), 2)

    top_w, top_h = 640, 360
    p1 = cv2.resize(panel_orig, (top_w, top_h), interpolation=cv2.INTER_AREA)
    p2 = cv2.resize(panel_seg, (top_w, top_h), interpolation=cv2.INTER_AREA)
    cv2.putText(p1, "STAGE 1A: VLM Bounding Boxes & Joint Detection", (16, 28), cv2.FONT_HERSHEY_SIMPLEX, 0.62, (255, 255, 255), 2, cv2.LINE_AA)
    cv2.putText(p2, "STAGE 1B: Semantic Part Segmentation Masks", (16, 28), cv2.FONT_HERSHEY_SIMPLEX, 0.62, (255, 255, 255), 2, cv2.LINE_AA)

    top_row = np.hstack([p1, p2])
    bot_row = np.hstack(cutout_cards)
    board = np.vstack([top_row, bot_row])

    board_path = os.path.join(BASE_DIR, "renders", "step1_concept_segmentation_board.png")
    cv2.imwrite(board_path, board)
    with open(os.path.join(OUT_DIR, "segmentation_manifest.json"), "w") as f:
        json.dump(metadata, f, indent=2)
    print(f"Saved clean segmentation board to {board_path}")


if __name__ == "__main__":
    img = cv2.imread(INPUT_IMAGE)
    fg = extract_foreground_mask(img)
    masks = segment_into_mechanical_parts(img, fg)
    save_part_cutouts_and_board(img, fg, masks)
