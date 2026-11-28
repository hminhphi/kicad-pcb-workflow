"""Replaces one footprint on the board by another from a library, keeping the part's identity and connections.

    "C:\\Program Files\\KiCad\\10.0\\bin\\python.exe" swap_footprint.py --project <folder|.kicad_pro|.kicad_pcb>
        REF LIB:NAME [--lib-dir <path/to/Lib.pretty>] [--at x,y[,rot]] [--zone-connect full|thermal|none|inherit]
        [--hide-ref] [--value V] [--field NAME=VALUE]... [--dry-run]

Kept from the old footprint: reference, value (unless --value), schematic link (path, sheet name / file), side,
position and rotation (unless --at, board-frame mm from the top-left of Edge.Cuts, rot in degrees), lock, DNP /
exclude-from-BOM / exclude-from-position flags, the net of every pad (by pad number), and EVERY field the old one
carried (Description, Datasheet, MPN, Manufacturer, ... with their visibility) except KiLib_* (footprint-library
metadata of the old part). --field overrides or adds one field (repeatable). LIB:NAME is found in --lib-dir, the
project's fp-lib-table, then KiCad's standard library ($KICAD10_FOOTPRINT_DIR or the install folder).

Output: saves the board; prints the new footprint and its pads (number, net, board-frame position).
Traps:
* Copy the fields: a field the symbol has but the footprint lacks (MPN, Description...) is a schematic-parity
  warning, and export_fab.py stops on any parity issue. Change the symbol's Footprint field in the schematic to
  LIB:NAME as well, or parity reports a footprint mismatch.
* A pad number of the new footprint that the old one lacks comes out without a net (listed as a warning); pads of
  the old one whose number is gone lose their connection (listed too). Run DRC afterwards.
* The board must not be open in KiCad's PCB editor. Tracks are not moved: with --at, re-route what was attached.
"""
import os
import re
import sys
import warnings

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "lib"))
warnings.filterwarnings("ignore")
import pcbnew  # noqa: E402

from kproj import Project, board_frame  # noqa: E402


def opt(name, default=None, flag=False, many=False):
    vals = []
    while name in sys.argv:
        i = sys.argv.index(name)
        if flag:
            del sys.argv[i]
            return True
        vals.append(sys.argv[i + 1])
        del sys.argv[i:i + 2]
    return vals if many else (vals[-1] if vals else default)


def quiet_swig():
    """pcbnew's SWIG prints 'detected a memory leak' on the C stdout for every removed item: send fd 1 to null."""
    sys.stdout.flush()
    keep = os.dup(1)
    os.dup2(os.open(os.devnull, os.O_WRONLY), 1)
    sys.stdout = os.fdopen(keep, "w", encoding="utf-8", buffering=1)


def lib_path(proj, lib, name, lib_dir):
    cands = [lib_dir] if lib_dir else []
    table = os.path.join(proj.dir, "fp-lib-table")
    if os.path.exists(table):
        env = dict(os.environ, KIPRJMOD=proj.dir)
        for n, uri in re.findall(r'\(lib\s+\(name\s+"?([^")]+)"?\).*?\(uri\s+"?([^")]+)"?\)', open(table, encoding="utf-8").read()):
            if n == lib:
                cands.append(re.sub(r"\$\{(\w+)\}", lambda m: env.get(m.group(1), m.group(0)), uri))
    for d in [os.environ.get("KICAD10_FOOTPRINT_DIR"), os.environ.get("KICAD_FOOTPRINT_DIR"),
              os.path.join(os.path.dirname(sys.executable), "..", "share", "kicad", "footprints")]:
        if d:
            cands.append(os.path.join(d, lib + ".pretty"))
    for c in cands:
        if os.path.exists(os.path.join(c, name + ".kicad_mod")):
            return os.path.normpath(c)
    sys.exit(f"{lib}:{name} not found in {cands}")


quiet_swig()
proj = Project()
lib_dir, at, zc = opt("--lib-dir"), opt("--at"), opt("--zone-connect")
hide_ref, value, dry = opt("--hide-ref", flag=True), opt("--value"), opt("--dry-run", flag=True)
extra = dict(f.split("=", 1) for f in opt("--field", many=True))
if len(sys.argv) != 3 or ":" not in sys.argv[2]:
    sys.exit(__doc__)
ref, (lib, name) = sys.argv[1], sys.argv[2].split(":", 1)
ZC = {"full": pcbnew.ZONE_CONNECTION_FULL, "thermal": pcbnew.ZONE_CONNECTION_THERMAL,
      "none": pcbnew.ZONE_CONNECTION_NONE, "inherit": pcbnew.ZONE_CONNECTION_INHERITED}
if zc and zc not in ZC:
    sys.exit(f"--zone-connect {zc}: one of {', '.join(ZC)}")
if os.path.exists(os.path.join(proj.dir, f"~{proj.name}.kicad_pcb.lck")):
    print("WARNING: the board is open in KiCad (lock file present); close it without saving after this edit")

board = pcbnew.LoadBoard(proj.pcb)
OX, OY, _, _ = board_frame(board)
old = board.FindFootprintByReference(ref)
if old is None:
    sys.exit(f"{ref} not on the board")
nets = {}
for p in old.Pads():
    if p.GetNumber() and (p.GetNumber() not in nets or p.GetNetCode() > 0):
        nets[p.GetNumber()] = p.GetNet()
fields = [(f.GetName(), f.GetText(), f.IsVisible()) for f in old.GetFields()
          if f.GetName() not in ("Reference", "Value", "Footprint") and not f.GetName().startswith("KiLib_")]
keep = dict(value=old.GetValue(), path=old.GetPath(), pos=old.GetPosition(), rot=old.GetOrientationDegrees(),
            flipped=old.IsFlipped(), locked=old.IsLocked(), ref_vis=old.Reference().IsVisible(),
            sheetname=old.GetSheetname(), sheetfile=old.GetSheetfile(),
            flags={k: getattr(old, "Is" + k)() for k in ("DNP", "ExcludedFromBOM", "ExcludedFromPosFiles")
                   if hasattr(old, "Is" + k)})

fp = pcbnew.FootprintLoad(lib_path(proj, lib, name, lib_dir), name)
if fp is None:
    sys.exit(f"could not load {lib}:{name}")
fp.SetFPID(pcbnew.LIB_ID(lib, name))
fp.SetReference(ref)
fp.SetValue(value if value is not None else keep["value"])
fp.SetPath(keep["path"])
fp.SetSheetname(keep["sheetname"])
fp.SetSheetfile(keep["sheetfile"])
for fname, text, vis in fields:
    fp.SetField(fname, text)
    fp.GetField(fname).SetVisible(vis)
for fname, text in extra.items():
    fp.SetField(fname, text)
    if not any(f[0] == fname for f in fields):
        fp.GetField(fname).SetVisible(False)
for k, v in keep["flags"].items():
    getattr(fp, "Set" + k)(v)
fp.Reference().SetVisible(False if hide_ref else keep["ref_vis"])

pos, rot = keep["pos"], keep["rot"]
if at:
    a = [float(v) for v in at.split(",")]
    pos = pcbnew.VECTOR2I(pcbnew.FromMM(a[0] + OX), pcbnew.FromMM(a[1] + OY))
    rot = a[2] if len(a) > 2 else rot
board.Remove(old)
board.Add(fp)  # before Flip: Flip() of a footprint without a parent board crashes pcbnew (access violation)
fp.SetPosition(pos)
if keep["flipped"]:
    fp.Flip(pos, pcbnew.FLIP_DIRECTION_TOP_BOTTOM if hasattr(pcbnew, "FLIP_DIRECTION_TOP_BOTTOM") else False)
fp.SetOrientationDegrees(rot)
fp.SetLocked(keep["locked"])
new_nums = set()
for p in fp.Pads():
    new_nums.add(p.GetNumber())
    if p.GetNumber() in nets:
        p.SetNet(nets[p.GetNumber()])
    elif p.GetNumber():
        print(f"WARNING: pad {p.GetNumber()} of {lib}:{name} has no counterpart on the old footprint - no net")
    if zc:
        p.SetLocalZoneConnection(ZC[zc])
lost = [f"{n} ({nets[n].GetNetname()})" for n in nets if n not in new_nums and nets[n].GetNetCode() > 0]
if lost:
    print("WARNING: connected pads of the old footprint missing in the new one:", ", ".join(lost))
if not dry:
    pcbnew.SaveBoard(proj.pcb, board)
mm = lambda v, o: round(pcbnew.ToMM(v) - o, 3)  # noqa: E731
print(f"{ref} now {lib}:{name} at ({mm(fp.GetPosition().x, OX)}, {mm(fp.GetPosition().y, OY)}) rot {fp.GetOrientationDegrees():g}"
      f"{' bottom' if fp.IsFlipped() else ''}; fields kept: {', '.join(f[0] for f in fields) or '-'}"
      f"{' - DRY RUN, not saved' if dry else ''}")
print("pads:", [(p.GetNumber(), p.GetNetname(), mm(p.GetPosition().x, OX), mm(p.GetPosition().y, OY)) for p in fp.Pads()])
