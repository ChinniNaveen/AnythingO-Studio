#!/usr/bin/env python3
"""
Zero-dependency Python 3.10+ stdlib Tier-1 deterministic render diagnostics
(clean-room pattern inspired by Apache-2.0 img2threejs diagnose_render.py).

Computes:
  - Largest-connected-component foreground mask & bounding box (immune to stray corner pixels)
  - Silhouette IoU (default gate >= 0.85)
  - Aspect-ratio delta (default gate <= 0.05) & Scale delta (default gate <= 0.08)
  - Bilateral symmetry error (optional gate <= 0.10)
  - Pass-aware CIE Lab Delta-E76 dominant-color distance (skipped during blockout/clay passes; gated on material/final)

Zero external packages (no Pillow, no NumPy, no OpenCV): uses only struct, zlib, math, json, argparse, collections.
"""
from __future__ import annotations

import argparse
import collections
import json
import math
import struct
import sys
import zlib
from pathlib import Path
from typing import Dict, List, Optional, Tuple


PNG_SIGNATURE = b"\x89PNG\r\n\x1a\n"
COLOR_GATED_STAGES = {"material", "material-pass", "lookdev", "final", "lighting"}


def _paeth(a: int, b: int, c: int) -> int:
    p = a + b - c
    pa = abs(p - a)
    pb = abs(p - b)
    pc = abs(p - c)
    if pa <= pb and pa <= pc:
        return a
    if pb <= pc:
        return b
    return c


def decode_png(path: str | Path) -> Tuple[int, int, List[Tuple[int, int, int, int]]]:
    """Pure-stdlib 8-bit PNG decoder returning (width, height, list of (r, g, b, a))."""
    data = Path(path).read_bytes()
    if len(data) < 8 or data[:8] != PNG_SIGNATURE:
        raise ValueError(f"Not a valid PNG file: {path}")

    pos = 8
    width = height = bit_depth = color_type = interlace = 0
    idat_chunks: List[bytes] = []

    while pos + 8 <= len(data):
        length, ctype = struct.unpack(">I4s", data[pos : pos + 8])
        pos += 8
        chunk = data[pos : pos + length]
        pos += length + 4  # skip CRC
        if ctype == b"IHDR":
            width, height, bit_depth, color_type, _comp, _filt, interlace = struct.unpack(">IIBBBBB", chunk)
        elif ctype == b"IDAT":
            idat_chunks.append(chunk)
        elif ctype == b"IEND":
            break

    if bit_depth != 8:
        raise ValueError(f"Only 8-bit PNG is supported (got bit_depth={bit_depth})")
    if interlace != 0:
        raise ValueError("Interlaced PNG is not supported")

    channels_map = {0: 1, 2: 3, 4: 2, 6: 4}
    if color_type not in channels_map:
        raise ValueError(f"Unsupported PNG color_type={color_type}")
    bpp = channels_map[color_type]

    raw = zlib.decompress(b"".join(idat_chunks))
    stride = width * bpp
    recon = bytearray(height * stride)

    idx = 0
    for y in range(height):
        filt = raw[idx]
        idx += 1
        row_start = y * stride
        for x in range(stride):
            val = raw[idx]
            idx += 1
            a = recon[row_start + x - bpp] if x >= bpp else 0
            b = recon[row_start - stride + x] if y > 0 else 0
            c = recon[row_start - stride + x - bpp] if (x >= bpp and y > 0) else 0
            if filt == 0:
                out = val
            elif filt == 1:
                out = (val + a) & 0xFF
            elif filt == 2:
                out = (val + b) & 0xFF
            elif filt == 3:
                out = (val + ((a + b) >> 1)) & 0xFF
            elif filt == 4:
                out = (val + _paeth(a, b, c)) & 0xFF
            else:
                raise ValueError(f"Unknown PNG filter type {filt}")
            recon[row_start + x] = out

    pixels: List[Tuple[int, int, int, int]] = []
    if color_type == 6:  # RGBA
        for i in range(0, len(recon), 4):
            pixels.append((recon[i], recon[i + 1], recon[i + 2], recon[i + 3]))
    elif color_type == 2:  # RGB
        for i in range(0, len(recon), 3):
            pixels.append((recon[i], recon[i + 1], recon[i + 2], 255))
    elif color_type == 4:  # Gray + Alpha
        for i in range(0, len(recon), 2):
            g = recon[i]
            pixels.append((g, g, g, recon[i + 1]))
    else:  # Grayscale
        for g in recon:
            pixels.append((g, g, g, 255))

    return width, height, pixels


def estimate_bg_rgb(width: int, height: int, pixels: List[Tuple[int, int, int, int]]) -> Tuple[int, int, int]:
    """Estimates background RGB from the median of border pixels."""
    rs: List[int] = []
    gs: List[int] = []
    bs: List[int] = []
    for x in range(width):
        for y in (0, height - 1):
            r, g, b, a = pixels[y * width + x]
            if a > 16:
                rs.append(r)
                gs.append(g)
                bs.append(b)
    for y in range(1, max(1, height - 1)):
        for x in (0, width - 1):
            r, g, b, a = pixels[y * width + x]
            if a > 16:
                rs.append(r)
                gs.append(g)
                bs.append(b)
    if not rs:
        return (0, 0, 0)
    rs.sort()
    gs.sort()
    bs.sort()
    mid = len(rs) // 2
    return (rs[mid], gs[mid], bs[mid])


def extract_largest_cc_mask(
    width: int,
    height: int,
    pixels: List[Tuple[int, int, int, int]],
    bg_threshold: float = 24.0,
) -> Tuple[List[int], Optional[Tuple[int, int, int, int]], int]:
    """
    Builds a binary foreground mask and keeps ONLY the largest 4-connected component
    so a single stray corner pixel cannot corrupt bounding-box aspect or scale.
    Returns (mask_0_or_1, bbox (x0, y0, x1, y1) or None, foreground_pixel_count).
    """
    has_transparency = any(p[3] < 245 for p in pixels)
    bg = estimate_bg_rgb(width, height, pixels)
    thresh_sq = bg_threshold * bg_threshold

    raw_fg = [0] * (width * height)
    for i, (r, g, b, a) in enumerate(pixels):
        if has_transparency:
            if a > 16:
                raw_fg[i] = 1
        else:
            dr = r - bg[0]
            dg = g - bg[1]
            db = b - bg[2]
            if (dr * dr + dg * dg + db * db) > thresh_sq:
                raw_fg[i] = 1

    visited = bytearray(width * height)
    best_comp: List[int] = []

    for start in range(width * height):
        if not raw_fg[start] or visited[start]:
            continue
        comp: List[int] = []
        q = collections.deque([start])
        visited[start] = 1
        while q:
            idx = q.popleft()
            comp.append(idx)
            x = idx % width
            y = idx // width
            if x > 0:
                n = idx - 1
                if raw_fg[n] and not visited[n]:
                    visited[n] = 1
                    q.append(n)
            if x + 1 < width:
                n = idx + 1
                if raw_fg[n] and not visited[n]:
                    visited[n] = 1
                    q.append(n)
            if y > 0:
                n = idx - width
                if raw_fg[n] and not visited[n]:
                    visited[n] = 1
                    q.append(n)
            if y + 1 < height:
                n = idx + width
                if raw_fg[n] and not visited[n]:
                    visited[n] = 1
                    q.append(n)
        if len(comp) > len(best_comp):
            best_comp = comp

    mask = [0] * (width * height)
    if not best_comp:
        return mask, None, 0

    x0, y0, x1, y1 = width, height, 0, 0
    for idx in best_comp:
        mask[idx] = 1
        x = idx % width
        y = idx // width
        if x < x0:
            x0 = x
        if x > x1:
            x1 = x
        if y < y0:
            y0 = y
        if y > y1:
            y1 = y

    return mask, (x0, y0, x1, y1), len(best_comp)


def _srgb_to_linear(c: float) -> float:
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def rgb_to_lab(r: int, g: int, b: int) -> Tuple[float, float, float]:
    """Converts 8-bit sRGB to CIE Lab (D65)."""
    rl = _srgb_to_linear(r / 255.0)
    gl = _srgb_to_linear(g / 255.0)
    bl = _srgb_to_linear(b / 255.0)

    x = (rl * 0.4124564 + gl * 0.3575761 + bl * 0.1804375) / 0.95047
    y = (rl * 0.2126729 + gl * 0.7151522 + bl * 0.0721750) / 1.00000
    z = (rl * 0.0193339 + gl * 0.1191920 + bl * 0.9503041) / 1.08883

    def f(t: float) -> float:
        return t ** (1.0 / 3.0) if t > 0.008856 else (7.787 * t) + (16.0 / 116.0)

    fx, fy, fz = f(x), f(y), f(z)
    return (116.0 * fy - 16.0, 500.0 * (fx - fy), 200.0 * (fy - fz))


def delta_e76(lab1: Tuple[float, float, float], lab2: Tuple[float, float, float]) -> float:
    return math.sqrt(
        (lab1[0] - lab2[0]) ** 2
        + (lab1[1] - lab2[1]) ** 2
        + (lab1[2] - lab2[2]) ** 2
    )


def mean_foreground_lab(
    pixels: List[Tuple[int, int, int, int]],
    mask: List[int],
) -> Optional[Tuple[float, float, float]]:
    ls = as_ = bs = 0.0
    count = 0
    for i, m in enumerate(mask):
        if m:
            r, g, b, _a = pixels[i]
            l, a, bv = rgb_to_lab(r, g, b)
            ls += l
            as_ += a
            bs += bv
            count += 1
    if count == 0:
        return None
    return (ls / count, as_ / count, bs / count)


def compute_silhouette_iou(
    w1: int, h1: int, m1: List[int],
    w2: int, h2: int, m2: List[int],
) -> float:
    """Computes IoU between two masks (resampling via nearest-neighbor if dimensions differ)."""
    if w1 == w2 and h1 == h2:
        inter = 0
        union = 0
        for a, b in zip(m1, m2):
            if a and b:
                inter += 1
            if a or b:
                union += 1
        return inter / union if union > 0 else 0.0

    tw = min(w1, w2)
    th = min(h1, h2)
    inter = 0
    union = 0
    for y in range(th):
        y1 = min(h1 - 1, int(y * h1 / th))
        y2 = min(h2 - 1, int(y * h2 / th))
        for x in range(tw):
            x1 = min(w1 - 1, int(x * w1 / tw))
            x2 = min(w2 - 1, int(x * w2 / tw))
            a = m1[y1 * w1 + x1]
            b = m2[y2 * w2 + x2]
            if a and b:
                inter += 1
            if a or b:
                union += 1
    return inter / union if union > 0 else 0.0


def compute_symmetry_error(width: int, height: int, mask: List[int], bbox: Tuple[int, int, int, int]) -> float:
    """Computes horizontal mirror symmetry error inside the foreground bounding box (0 = perfectly symmetric)."""
    x0, y0, x1, y1 = bbox
    bw = x1 - x0 + 1
    bh = y1 - y0 + 1
    mismatches = 0
    total = 0
    for y in range(y0, y1 + 1):
        for dx in range(bw):
            a = mask[y * width + (x0 + dx)]
            b = mask[y * width + (x1 - dx)]
            if a or b:
                total += 1
                if a != b:
                    mismatches += 1
    return mismatches / total if total > 0 else 0.0


def color_is_gated(pass_stage: str) -> bool:
    return pass_stage.strip().lower() in COLOR_GATED_STAGES


def diagnose_render(
    candidate_path: str | Path,
    reference_path: str | Path,
    *,
    pass_stage: str = "material",
    min_iou: float = 0.85,
    max_aspect_delta: float = 0.05,
    max_scale_delta: float = 0.08,
    max_delta_e: float = 12.0,
    max_symmetry_error: Optional[float] = None,
) -> Dict[str, object]:
    cw, ch, cpix = decode_png(candidate_path)
    rw, rh, rpix = decode_png(reference_path)

    cmask, cbbox, carea = extract_largest_cc_mask(cw, ch, cpix)
    rmask, rbbox, rarea = extract_largest_cc_mask(rw, rh, rpix)

    if cbbox is None or rbbox is None:
        return {
            "ok": False,
            "verdict": "FAIL",
            "passStage": pass_stage,
            "colorGated": color_is_gated(pass_stage),
            "errors": ["Foreground silhouette could not be detected in candidate or reference image."],
            "metrics": {},
        }

    iou = round(compute_silhouette_iou(cw, ch, cmask, rw, rh, rmask), 4)

    c_bw = (cbbox[2] - cbbox[0] + 1)
    c_bh = (cbbox[3] - cbbox[1] + 1)
    r_bw = (rbbox[2] - rbbox[0] + 1)
    r_bh = (rbbox[3] - rbbox[1] + 1)

    c_aspect = c_bw / max(1, c_bh)
    r_aspect = r_bw / max(1, r_bh)
    aspect_delta = round(abs(c_aspect - r_aspect) / max(1e-6, r_aspect), 4)

    c_scale = carea / max(1, cw * ch)
    r_scale = rarea / max(1, rw * rh)
    scale_delta = round(abs(c_scale - r_scale), 4)

    sym_err = round(compute_symmetry_error(cw, ch, cmask, cbbox), 4)

    c_lab = mean_foreground_lab(cpix, cmask)
    r_lab = mean_foreground_lab(rpix, rmask)
    lab_delta_e = round(delta_e76(c_lab, r_lab), 3) if (c_lab and r_lab) else None

    gated_color = color_is_gated(pass_stage)
    errors: List[str] = []

    if iou < min_iou:
        errors.append(f"Silhouette IoU {iou:.4f} < {min_iou:.2f}")
    if aspect_delta > max_aspect_delta:
        errors.append(f"BBox aspect delta {aspect_delta:.4f} > {max_aspect_delta:.2f}")
    if scale_delta > max_scale_delta:
        errors.append(f"Foreground scale delta {scale_delta:.4f} > {max_scale_delta:.2f}")
    if max_symmetry_error is not None and sym_err > max_symmetry_error:
        errors.append(f"Symmetry error {sym_err:.4f} > {max_symmetry_error:.2f}")
    if gated_color and lab_delta_e is not None and lab_delta_e > max_delta_e:
        errors.append(f"CIE Lab deltaE {lab_delta_e:.2f} > {max_delta_e:.1f} (pass={pass_stage})")

    ok = len(errors) == 0
    return {
        "ok": ok,
        "verdict": "PASS" if ok else "FAIL",
        "passStage": pass_stage,
        "colorGated": gated_color,
        "errors": errors,
        "metrics": {
            "silhouetteIou": iou,
            "aspectDelta": aspect_delta,
            "scaleDelta": scale_delta,
            "symmetryError": sym_err,
            "labDeltaE": lab_delta_e,
            "candidateBbox": list(cbbox),
            "referenceBbox": list(rbbox),
            "candidateArea": carea,
            "referenceArea": rarea,
        },
        "thresholds": {
            "minIou": min_iou,
            "maxAspectDelta": max_aspect_delta,
            "maxScaleDelta": max_scale_delta,
            "maxDeltaE": max_delta_e,
            "maxSymmetryError": max_symmetry_error,
        },
    }


def main(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(description="Zero-dependency stdlib render diagnostics (IoU / bbox / Lab deltaE).")
    parser.add_argument("--candidate", required=True, help="Candidate rendered PNG path")
    parser.add_argument("--reference", required=True, help="Reference PNG path")
    parser.add_argument("--pass-stage", default="material", help="Render pass stage (blockout/clay skips Lab deltaE gate)")
    parser.add_argument("--min-iou", type=float, default=0.85)
    parser.add_argument("--max-aspect-delta", type=float, default=0.05)
    parser.add_argument("--max-scale-delta", type=float, default=0.08)
    parser.add_argument("--max-delta-e", type=float, default=12.0)
    parser.add_argument("--max-symmetry-error", type=float, default=None)
    args = parser.parse_args(argv)

    result = diagnose_render(
        args.candidate,
        args.reference,
        pass_stage=args.pass_stage,
        min_iou=args.min_iou,
        max_aspect_delta=args.max_aspect_delta,
        max_scale_delta=args.max_scale_delta,
        max_delta_e=args.max_delta_e,
        max_symmetry_error=args.max_symmetry_error,
    )
    print(json.dumps(result, indent=2))
    return 0 if result["ok"] else 2


if __name__ == "__main__":
    sys.exit(main())
