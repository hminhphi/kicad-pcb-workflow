"""Placement as data: checks a placement against the real courtyards of the board's footprints and applies it.

    "<KiCad python>" place.py --project P placement.json            # check only: overlaps, outside the outline, unplaced
    "<KiCad python>" place.py --project P placement.json --apply    # write the board (copy kept in build/<name>.preplace.kicad_pcb)
    "<KiCad python>" place.py --project P placement.json --mcp calls/40_place.json   # KiCad MCP batch instead
    "<KiCad python>" place.py --project P --dump placement.json    # write the board's current placement as a start

placement.json (board frame: mm from the top-left corner of the Edge.Cuts outline, x right, y down, as KiCad draws):
    {"parts": {"J1": [86.0, 6.1, 270], "C21": [39.79, 18.35, 180, "bottom"], ...},
     "overhang": {"J10": 0.2},          optional: mm a part's courtyard may stand past the edge (connector mouths)
     "ignore_pairs": [["U5", "C17"]]}   optional: overlaps that are intended (a part under a plug-in module)
Rotation in degrees as KiCad shows it in the footprint properties; for a bottom part that is the value on B.Cu.

Checks, per side: courtyard bounding boxes overlapping (> 0.1 mm, see TOL), courtyards outside the outline, and through-hole
pads (they occupy the other side as well: pad + 0.4 mm). Exit code 1 when something fails, so a generator can gate on it.

Why not the MCP's move tool alone: it mirrors the rotation when it flips a part to the bottom, so a fresh board needed
the batch applied twice; and it saves its own copy of the board (reopen it in the MCP after --apply).
Close the board in KiCad's editor before --apply.
"""
import json
import os
import shutil
import sys
import warnings

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "lib"))
warnings.filterwarnings("ignore")
import kproj  # noqa: E402
import pcbnew  # noqa: E402

P = kproj.Project()
args = [a for a in sys.argv[1:]]
apply_ = "--apply" in args
mcp_out = args[args.index("--mcp") + 1] if "--mcp" in args else None
files = [a for i, a in enumerate(args) if not a.startswith("--") and (i == 0 or args[i - 1] not in ("--mcp", "--dump"))]
if "--dump" in args:
    b = pcbnew.LoadBoard(P.pcb)
    ox, oy, _, _ = kproj.board_frame(b)
    out = {}
    for fp in sorted(b.GetFootprints(), key=lambda f: f.GetReference()):
        q = fp.GetPosition()
        v = [round(pcbnew.ToMM(q.x) - ox, 3), round(pcbnew.ToMM(q.y) - oy, 3), round(fp.GetOrientationDegrees(), 2)]
        if fp.IsFlipped():
            v.append("bottom")
        out[fp.GetReference()] = v
    dst = args[args.index("--dump") + 1]
    lines = [f"  \"{k}\": {json.dumps(v)}" for k, v in out.items()]
    with open(dst, "w", encoding="utf-8") as f:
        f.write('{"parts": {\n' + ",\n".join(lines) + "\n}}\n")
    print(f"{len(out)} footprints -> {dst}")
    sys.exit(0)
if not files:
    sys.exit(__doc__)
spec = json.load(open(files[0], encoding="utf-8"))
parts = spec["parts"]
overhang = spec.get("overhang", {})
ignore = {frozenset(p) for p in spec.get("ignore_pairs", [])}

board = pcbnew.LoadBoard(P.pcb)
OX, OY, W, H = kproj.board_frame(board)
mm, FM = pcbnew.ToMM, pcbnew.FromMM
bad = 0

# apply in memory
for ref, v in parts.items():
    x, y, rot = v[0], v[1], v[2] if len(v) > 2 else 0
    side = v[3] if len(v) > 3 else "top"
    fp = board.FindFootprintByReference(ref)
    if fp is None:
        print(f"NO FOOTPRINT {ref}")
        bad += 1
        continue
    pos = pcbnew.VECTOR2I(FM(OX + x), FM(OY + y))
    fp.SetPosition(pos)
    if (side == "bottom") != fp.IsFlipped():
        fp.Flip(pos, pcbnew.FLIP_DIRECTION_LEFT_RIGHT if hasattr(pcbnew, "FLIP_DIRECTION_LEFT_RIGHT") else False)
    fp.SetOrientationDegrees(rot)

# KiCad's courtyard polygons include the outline's stroke (about 0.045 mm per side), so two parts placed courtyard to
# courtyard read 0.08-0.09 mm of overlap; below TOL that is not counted (KiCad's DRC is the exact check).
TOL = 0.1
boxes = {"top": [], "bottom": []}
unplaced = []
for fp in board.GetFootprints():
    ref = fp.GetReference()
    if ref not in parts:
        unplaced.append(ref)
        continue
    side = "bottom" if fp.IsFlipped() else "top"
    cy = fp.GetCourtyard(pcbnew.B_CrtYd if fp.IsFlipped() else pcbnew.F_CrtYd)
    if cy.OutlineCount():
        bb = cy.BBox()
        x0, y0, x1, y1 = mm(bb.GetLeft()) - OX, mm(bb.GetTop()) - OY, mm(bb.GetRight()) - OX, mm(bb.GetBottom()) - OY
    else:
        bb = fp.GetBoundingBox(False)
        x0, y0, x1, y1 = mm(bb.GetLeft()) - OX, mm(bb.GetTop()) - OY, mm(bb.GetRight()) - OX, mm(bb.GetBottom()) - OY
        print(f"no courtyard on {ref} ({fp.GetFPIDAsString()}): using its bounding box")
    e = -overhang.get(ref, 0.0)
    if x0 < e or y0 < e or x1 > W - e or y1 > H - e:
        bad += 1
        print(f"OUTSIDE {ref}: x {x0:.2f}..{x1:.2f} y {y0:.2f}..{y1:.2f} (board {W:.2f} x {H:.2f})")
    boxes[side].append(dict(ref=ref, x0=x0, y0=y0, x1=x1, y1=y1, pad=False))
    other = "top" if side == "bottom" else "bottom"
    for p in fp.Pads():
        if p.GetAttribute() == pcbnew.PAD_ATTRIB_PTH or p.GetAttribute() == pcbnew.PAD_ATTRIB_NPTH:
            pb = p.GetBoundingBox()
            boxes[other].append(dict(ref=f"{ref}.{p.GetNumber()}", x0=mm(pb.GetLeft()) - OX - 0.4, y0=mm(pb.GetTop()) - OY - 0.4,
                                     x1=mm(pb.GetRight()) - OX + 0.4, y1=mm(pb.GetBottom()) - OY + 0.4, pad=True, owner=ref))

for side, b in boxes.items():
    for i in range(len(b)):
        for j in range(i + 1, len(b)):
            a, c = b[i], b[j]
            if a["pad"] and c["pad"]:
                continue
            ra, rc = a.get("owner", a["ref"]), c.get("owner", c["ref"])
            if ra == rc or frozenset((ra, rc)) in ignore:
                continue
            ox = min(a["x1"], c["x1"]) - max(a["x0"], c["x0"])
            oy = min(a["y1"], c["y1"]) - max(a["y0"], c["y0"])
            if ox > TOL and oy > TOL:
                bad += 1
                print(f"OVERLAP {side}: {a['ref']} / {c['ref']} by {ox:.2f} x {oy:.2f} mm")
if unplaced:
    print(f"NOT IN THE PLACEMENT: {' '.join(sorted(unplaced))}")
top = sum(1 for v in parts.values() if (v[3] if len(v) > 3 else "top") == "top")
print(f"{len(parts)} footprints: {top} top, {len(parts) - top} bottom; {bad} problems; board {W:.1f} x {H:.1f} mm")

if mcp_out:
    moves = {ref: {"x": round(OX + v[0], 3), "y": round(OY + v[1], 3), "unit": "mm", "rotation": v[2] if len(v) > 2 else 0,
                   "layer": "B.Cu" if (len(v) > 3 and v[3] == "bottom") else "F.Cu"} for ref, v in parts.items()}
    os.makedirs(os.path.dirname(os.path.abspath(mcp_out)), exist_ok=True)
    json.dump([{"name": "open_project", "arguments": {"filename": P.pro.replace("\\", "/")}},
               {"name": "batch_move_components", "arguments": {"moves": moves, "save": True}}],
              open(mcp_out, "w", encoding="utf-8"), indent=1)
    print(f"MCP batch -> {mcp_out} (on a fresh board run it twice: the move tool mirrors bottom-side rotations)")
if apply_:
    os.makedirs(P.build, exist_ok=True)
    shutil.copy(P.pcb, os.path.join(P.build, P.name + ".preplace.kicad_pcb"))
    pcbnew.SaveBoard(P.pcb, board)
    print(f"written {P.pcb} (reopen it in the MCP before its next call; refill zones)")
sys.exit(1 if bad else 0)
