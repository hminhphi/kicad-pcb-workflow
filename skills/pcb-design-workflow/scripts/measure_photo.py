"""Measures a module from a photo: pixel coordinates + a known ruler -> feature positions in mm, with the fit residual.

    python measure_photo.py spec.json                       fit and print
    python measure_photo.py spec.json --grid out.png [--crop x0,y0,x1,y1] [--zoom 3] [--step 20]
                                                            enlarged crop with a labelled pixel grid and the spec's
                                                            points marked, to read / check coordinates by eye
    python measure_photo.py --detect-discs photo.png [--rgb-min 170,140,0] [--min-px 300]
                                                            bright round blobs (plated holes, gold rings) -> "points"

Plain Python 3 with numpy (Pillow for --grid, Pillow + scipy for --detect-discs). No KiCad needed, no --project.

spec.json (keys starting with "_" are comments; pixel coordinates x right, y down, as image viewers show them):
  {"image": "photo.png",                       optional, relative to the JSON; used by --grid
   "pixel_error": 3,                           optional: reading error in px -> printed per feature in mm
   "points": {"name": [px, py], ...},          every point read off the photo
   "ruler": ONE of
     {"row": ["p1", "p2", ...], "pitch": 2.54, "flip_v": false}
         equally spaced points on a line (header holes). Frame: origin at the fitted first point, x along the row
         towards the last, y perpendicular (+90 deg in image orientation; flip_v turns it round)
     {"known": {"name": [x_mm, y_mm], ...}, "perspective": false}
         points whose mm position you know (corners of a board of known size, two holes a known distance apart).
         >= 2 points: similarity fit (scale, rotation, shift; a mirror-image frame is detected); "perspective": true
         with >= 4 points: homography, for a photo taken at an angle
     {"rect": [w_mm, h_mm], "corners": [c1, c2, c3, c4], "origin": "center" | "corner", "perspective": false}
         shorthand for "known": corners in order top-left, top-right, bottom-right, bottom-left of the rectangle
   "features": ["name", ...],                  default: every point not used by the ruler
   "distances": [["a", "b"], ...]}             printed in mm
Output: scale (px/mm), rotation, the ruler's residual (RMS and worst point, mm), every feature in mm, distances.
Traps:
* The residual only checks the ruler against itself: a 2-point ruler always fits exactly (residual 0). Prefer a row
  of many holes or 4+ known points, and check critical sizes with calipers before fab.
* A photo at an angle shrinks one side: use "perspective" (needs 4 known points) or the similarity fit is off by
  the tilt; its residual shows it.
* --detect-discs thresholds suit gold rings on a dark board; tune --rgb-min / --min-px, and check the list.
"""
import json
import os
import sys

import numpy as np


def opt(name, default=None):
    if name not in sys.argv:
        return default
    i = sys.argv.index(name)
    v = sys.argv[i + 1]
    del sys.argv[i:i + 2]
    return v


def detect_discs(path, rgb_min, min_px):
    from PIL import Image
    from scipy import ndimage
    im = np.asarray(Image.open(path).convert("RGB")).astype(int)
    bright = (im[..., 0] > rgb_min[0]) & (im[..., 1] > rgb_min[1]) & (im[..., 2] > rgb_min[2])
    lab, _ = ndimage.label(bright)
    border = set(np.unique(np.concatenate([lab[0], lab[-1], lab[:, 0], lab[:, -1]])))  # background touching the edge
    discs = []
    for i, sl in enumerate(ndimage.find_objects(lab), start=1):
        if i in border or sl is None:
            continue
        part = ndimage.binary_fill_holes(lab[sl] == i)  # a ring with a dark hole becomes a disc
        yy, xx = np.nonzero(part)
        bw, bh = xx.max() - xx.min() + 1, yy.max() - yy.min() + 1
        if len(yy) < min_px or not 0.8 < bw / bh < 1.25 or len(yy) / (bw * bh) < 0.68:  # a disc fills pi/4 of its box
            continue
        discs.append((xx.mean() + sl[1].start, yy.mean() + sl[0].start, (bw + bh) / 2))
    discs.sort(key=lambda d: (round(d[1] / 10), d[0]))
    print(f"{len(discs)} discs ({im.shape[1]} x {im.shape[0]} px); diameter in px after each:")
    print(json.dumps({"points": {f"d{k + 1}": [round(x, 1), round(y, 1)] for k, (x, y, _) in enumerate(discs)}}, indent=1))
    print(" ".join(f"d{k + 1}:{d:.0f}" for k, (_, _, d) in enumerate(discs)))


def similarity(P, Q):
    """Least-squares q = a p + b over complex numbers, also with p mirrored; returns (map, mirrored)."""
    p, q = P[:, 0] + 1j * P[:, 1], Q[:, 0] + 1j * Q[:, 1]
    best = None
    for mirror in (False, True) if len(P) >= 3 else (False,):  # 2 points fit either way exactly: no mirror
        pp = np.conj(p) if mirror else p
        A = np.stack([pp, np.ones_like(pp)], axis=1)
        (a, b), *_ = np.linalg.lstsq(A, q, rcond=None)
        err = np.abs(a * pp + b - q).sum()
        if best is None or err < best[0] - 1e-9 * (1 + best[0]):
            best = (err, a, b, mirror)
    _, a, b, mirror = best

    def f(xy):
        z = complex(xy[0], xy[1])
        w = a * (z.conjugate() if mirror else z) + b
        return np.array([w.real, w.imag])
    f.scale, f.rot, f.mirror = 1 / abs(a), np.degrees(np.angle(a)), mirror
    return f


def homography(P, Q):
    A = []
    for (x, y), (u, v) in zip(P, Q):
        A.append([x, y, 1, 0, 0, 0, -u * x, -u * y, -u])
        A.append([0, 0, 0, x, y, 1, -v * x, -v * y, -v])
    H = np.linalg.svd(np.array(A, float))[2][-1].reshape(3, 3)

    def f(xy):
        q = H @ np.array([xy[0], xy[1], 1.0])
        return q[:2] / q[2]
    c = np.mean(P, axis=0)  # local scale at the ruler's centre
    f.scale = 1 / np.hypot(*(f(c + [1, 0]) - f(c)))
    f.rot, f.mirror = np.degrees(np.arctan2(*(f(c + [1, 0]) - f(c))[::-1])), np.linalg.det(H[:2, :2]) < 0
    return f


def grid(spec, base, out, crop, zoom, step):
    from PIL import Image, ImageDraw
    img = opt("--image") or os.path.join(base, spec["image"])
    im = Image.open(img).convert("RGB")
    x0, y0, x1, y1 = crop or (0, 0, im.width, im.height)
    c = im.crop((x0, y0, x1, y1))
    c = c.resize((c.width * zoom, c.height * zoom), Image.LANCZOS)
    d = ImageDraw.Draw(c)
    for x in range(x0 - x0 % step + step, x1, step):
        d.line([((x - x0) * zoom, 0), ((x - x0) * zoom, c.height)], fill=(255, 0, 0) if x % (5 * step) == 0 else (255, 160, 160))
        d.text(((x - x0) * zoom + 2, 2), str(x), fill=(255, 0, 0))
    for y in range(y0 - y0 % step + step, y1, step):
        d.line([(0, (y - y0) * zoom), (c.width, (y - y0) * zoom)], fill=(0, 0, 255) if y % (5 * step) == 0 else (160, 160, 255))
        d.text((2, (y - y0) * zoom + 2), str(y), fill=(0, 0, 255))
    for name, (x, y) in spec.get("points", {}).items():
        X, Y = (x - x0) * zoom, (y - y0) * zoom
        d.line([(X - 6, Y), (X + 6, Y)], fill=(0, 200, 0), width=2)
        d.line([(X, Y - 6), (X, Y + 6)], fill=(0, 200, 0), width=2)
        d.text((X + 5, Y + 3), name, fill=(0, 140, 0))
    c.save(out)
    print(out)


def main():
    if "--detect-discs" in sys.argv:
        rgb = [int(v) for v in opt("--rgb-min", "170,140,0").split(",")]
        return detect_discs(opt("--detect-discs"), rgb, int(opt("--min-px", 300)))
    gout, crop = opt("--grid"), opt("--crop")
    zoom, step = int(opt("--zoom", 3)), int(opt("--step", 20))
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    spec = json.load(open(sys.argv[1], encoding="utf-8"))
    pts = {k: np.array(v, float) for k, v in spec.get("points", {}).items()}
    if gout:
        return grid(spec, os.path.dirname(os.path.abspath(sys.argv[1])), gout,
                    [int(v) for v in crop.split(",")] if crop else None, zoom, step)
    r = spec["ruler"]
    px = lambda n: pts[n] if isinstance(n, str) else np.array(n, float)  # noqa: E731
    persp = bool(r.get("perspective"))
    if "row" in r:
        names = r["row"]
        known = {(n if isinstance(n, str) else f"row{i}"): [i * r["pitch"], 0.0] for i, n in enumerate(names)}
        P = np.array([px(n) for n in names])
    else:
        if "rect" in r:
            w, h = r["rect"]
            ox, oy = (w / 2, h / 2) if r.get("origin", "corner") == "center" else (0, 0)
            known = dict(zip(r["corners"], [[-ox, -oy], [w - ox, -oy], [w - ox, h - oy], [-ox, h - oy]]))
        else:
            known = r["known"]
        names = list(known)
        P = np.array([px(n) for n in names])
    Q = np.array(list(known.values()), float)
    if persp and len(P) < 4:
        sys.exit("perspective needs 4 or more known points")
    f = homography(P, Q) if persp else similarity(P, Q)
    flip = -1.0 if r.get("flip_v") else 1.0
    tomm = lambda xy: f(xy) * [1.0, flip]  # noqa: E731
    res = np.array([np.hypot(*(f(p) - q)) for p, q in zip(P, Q)])
    kind = "homography" if persp else "similarity"
    print(f"ruler: {len(P)} points, {kind} fit; scale {f.scale:.3f} px/mm, rotation {f.rot:.2f} deg"
          f"{', mirror-image frame' if f.mirror else ''}")
    dof = 8 if persp else 4
    print(f"residual: RMS {np.sqrt(np.mean(res ** 2)):.3f} mm, worst {res.max():.3f} mm ({names[int(res.argmax())]})"
          + (" - exact fit, no check" if 2 * len(P) <= dof else ""))
    if "row" in r:
        print(f"pitch {r['pitch']} mm = {f.scale * r['pitch']:.2f} px")
    used = {n for n in names if isinstance(n, str)}
    feats = spec.get("features") or [n for n in pts if n not in used]
    perr = spec.get("pixel_error")
    pos = {}
    for n in feats:
        q = tomm(pts[n])
        pos[n] = q
        line = f"{n:12s} x {q[0]:8.3f}  y {q[1]:8.3f} mm"
        if perr:
            e = max(np.hypot(*(tomm(pts[n] + s) - q)) for s in ((perr, 0), (0, perr), (-perr, 0), (0, -perr)))
            line += f"   ({perr} px = {e:.2f} mm)"
        print(line)
    for a, b in spec.get("distances", []):
        qa = pos.get(a, tomm(pts[a]) if a in pts else None)
        qb = pos.get(b, tomm(pts[b]) if b in pts else None)
        print(f"{a} - {b}: {np.hypot(*(qa - qb)):.3f} mm")


if __name__ == "__main__":
    main()
