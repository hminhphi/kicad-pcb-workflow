"""Silkscreen text labels from a JSON file: replaces one board group of texts, hides listed footprint references.

    "C:\\Program Files\\KiCad\\10.0\\bin\\python.exe" silk_labels.py --project <folder|.kicad_pro|.kicad_pcb> labels.json
        [--group pin_notes] [--dry-run]

    {"group": "pin_notes",                   board group the labels live in (default pin_notes; --group wins)
     "layer": "F.SilkS",                     default layer of the labels (F.SilkS)
     "min_size": 0.8,                        optional: refuse labels smaller than this (mm), e.g. the fab's minimum
     "hide_refs": ["J1", "R5", ...],         footprint references to hide (visibility off; never shown again by this)
     "labels": [[text, x, y, size, rot_deg, just, layer], ...]}
         x, y in board-frame mm (origin top-left of Edge.Cuts, y down); size = text height mm, stroke = max(0.12,
         0.15 * size); rot_deg default 0; just L | C | R (default C), vertically centred; layer default as above,
         "F" / "B" accepted; text on a B layer is mirrored (readable from below).
Keys starting with "_" are comments.

Re-runnable: the group of that name (and its texts) is deleted first, then rebuilt from the JSON. Saves the board.
Traps:
* The board must not be open in KiCad's PCB editor (it overwrites the file on its next save).
* After board.Remove() the SWIG proxies of KiCad 10's pcbnew come back raw (no methods): references are hidden
  before anything is removed.
* Run DRC afterwards and look for silk_over_copper / silk_overlap / silk_edge_clearance on these texts.
"""
import json
import os
import sys
import warnings

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "lib"))
warnings.filterwarnings("ignore")
import pcbnew  # noqa: E402

from kproj import Project, board_frame  # noqa: E402


def opt(name, default=None, flag=False):
    if name not in sys.argv:
        return default
    i = sys.argv.index(name)
    if flag:
        del sys.argv[i]
        return True
    v = sys.argv[i + 1]
    del sys.argv[i:i + 2]
    return v


def quiet_swig():
    """pcbnew's SWIG prints 'detected a memory leak' on the C stdout for every removed item: send fd 1 to null."""
    sys.stdout.flush()
    keep = os.dup(1)
    os.dup2(os.open(os.devnull, os.O_WRONLY), 1)
    sys.stdout = os.fdopen(keep, "w", encoding="utf-8", buffering=1)


quiet_swig()
proj = Project()
group_cli, dry = opt("--group"), opt("--dry-run", flag=True)
if len(sys.argv) != 2:
    sys.exit(__doc__)
spec = json.load(open(sys.argv[1], encoding="utf-8"))
group_name = group_cli or spec.get("group", "pin_notes")
min_size = float(spec.get("min_size", 0))
small = [lab for lab in spec["labels"] if lab[3] < min_size]
if small:
    sys.exit(f"labels below min_size {min_size} mm: {small}")
board = pcbnew.LoadBoard(proj.pcb)
OX, OY, _, _ = board_frame(board)
mm = pcbnew.FromMM


def layer_id(name):
    name = {"F": "F.SilkS", "B": "B.SilkS"}.get(name, name)
    lid = board.GetLayerID(name)
    if lid < 0:
        sys.exit(f"layer {name!r} not on the board")
    return lid


default_layer = spec.get("layer", "F.SilkS")
hide = set(spec.get("hide_refs", []))
found = set()
for fp in board.GetFootprints():
    if fp.GetReference() in hide:
        fp.Reference().SetVisible(False)
        found.add(fp.GetReference())

removed = 0
for g in list(board.Groups()):
    if g.GetName() == group_name:
        for item in list(g.GetItems()):
            g.RemoveItem(item)
            board.Remove(item)
            removed += 1
        board.Remove(g)

JUST = {"L": pcbnew.GR_TEXT_H_ALIGN_LEFT, "C": pcbnew.GR_TEXT_H_ALIGN_CENTER, "R": pcbnew.GR_TEXT_H_ALIGN_RIGHT}
group = pcbnew.PCB_GROUP(board)
group.SetName(group_name)
board.Add(group)
for lab in spec["labels"]:
    text, x, y, size = lab[0], lab[1], lab[2], lab[3]
    rot = lab[4] if len(lab) > 4 else 0
    just = lab[5] if len(lab) > 5 else "C"
    lid = layer_id(lab[6] if len(lab) > 6 else default_layer)
    t = pcbnew.PCB_TEXT(board)
    t.SetText(text)
    t.SetLayer(lid)
    t.SetTextSize(pcbnew.VECTOR2I(mm(size), mm(size)))
    t.SetTextThickness(mm(max(0.12, size * 0.15)))
    t.SetHorizJustify(JUST[just])
    t.SetVertJustify(pcbnew.GR_TEXT_V_ALIGN_CENTER)
    t.SetTextAngle(pcbnew.EDA_ANGLE(rot, pcbnew.DEGREES_T))
    t.SetMirrored(pcbnew.IsBackLayer(lid))
    t.SetPosition(pcbnew.VECTOR2I(mm(x + OX), mm(y + OY)))
    board.Add(t)
    group.AddItem(t)
if not dry:
    pcbnew.SaveBoard(proj.pcb, board)
print(f"group '{group_name}': {removed} old texts removed, {len(spec['labels'])} labels written, "
      f"{len(found)} references hidden{' - DRY RUN, not saved' if dry else ''}")
if hide - found:
    print("not on the board (hide_refs):", ", ".join(sorted(hide - found)))
