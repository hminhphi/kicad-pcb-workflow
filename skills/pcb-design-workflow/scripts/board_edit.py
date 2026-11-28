"""Board edits from a JSON file, in board-frame mm: drop tracks / vias, add polyline tracks and vias.

    "C:\\Program Files\\KiCad\\10.0\\bin\\python.exe" board_edit.py --project <folder|.kicad_pro|.kicad_pcb> edits.json
        [--via-size 0.6] [--via-drill 0.3] [--tol 0.03] [--lock] [--dry-run]

Board frame: mm from the top-left corner of the Edge.Cuts outline, x right, y down (lib/kproj.py board_frame).
Net names are matched as written, else with a leading "/" (KiCad's name for a net labelled on the root sheet).

    {"replace_nets": ["NET", ...],                      remove every track / via of these nets first (re-runnable)
     "drop_seg": [["NET", x1, y1, x2, y2], ...],        a segment of NET with these end points (either order, +-tol)
     "drop_net_box": [["NET", x0, y0, x1, y1], ...],    every segment / via of NET with both ends in the box
     "drop_via": [["NET", x, y], ...],
     "path": [["NET", "F"|"B"|"<layer name>", width, [[x, y], ...]], ...],   a polyline on one layer
     "via": [["NET", x, y], ["NET", x, y, size, drill], ...],                 through vias, F.Cu .. B.Cu
     "via_size": 0.6, "via_drill": 0.3,                 defaults for "via" (command line wins)
     "lock": true}                                      write the new tracks / vias locked
Keys starting with "_" are comments. Order: replace_nets, drops, then the new items. Zero-length segments are skipped.

Output: the board file is saved in place (unless --dry-run); prints counts per action.
Traps:
* The board must not be open in KiCad's PCB editor: the editor overwrites the file on its next save.
* Locked tracks are kept by Freerouting (exported as protected wiring), which is the point of "lock" for hand routes.
  But the regex-based tools (route_net, widen_net, ...) expect "(width ..)" right before "(layer ..)" and skip a
  locked track: run `node unlock_tracks.mjs` after Freerouting and before those.
* Zones are not refilled; run DRC with --refill-zones afterwards.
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
via_size, via_drill = opt("--via-size"), opt("--via-drill")
tol, lock_cli, dry = float(opt("--tol", 0.03)), opt("--lock", flag=True), opt("--dry-run", flag=True)
if len(sys.argv) != 2:
    sys.exit(__doc__)
spec = json.load(open(sys.argv[1], encoding="utf-8"))
via_size = float(via_size or spec.get("via_size", 0.6))
via_drill = float(via_drill or spec.get("via_drill", 0.3))
lock = lock_cli or bool(spec.get("lock", False))
if os.path.exists(os.path.join(proj.dir, f"~{proj.name}.kicad_pcb.lck")):
    print("WARNING: the board is open in KiCad (lock file present); close it without saving after this edit")

board = pcbnew.LoadBoard(proj.pcb)
OX, OY, _, _ = board_frame(board)
mm, tm = pcbnew.FromMM, pcbnew.ToMM
nets = {str(k) for k in board.GetNetsByName().keys()}


def netname(n):
    for c in (n, "/" + n.lstrip("/")):
        if c in nets:
            return c
    sys.exit(f"net {n!r} not on the board")


pt = lambda v: (tm(v.x) - OX, tm(v.y) - OY)  # noqa: E731
near = lambda a, b: abs(a[0] - b[0]) < tol and abs(a[1] - b[1]) < tol  # noqa: E731
inbox = lambda p, b: min(b[0], b[2]) <= p[0] <= max(b[0], b[2]) and min(b[1], b[3]) <= p[1] <= max(b[1], b[3])  # noqa: E731
V = lambda x, y: pcbnew.VECTOR2I(mm(x + OX), mm(y + OY))  # noqa: E731

replace = {netname(n) for n in spec.get("replace_nets", [])}
dseg = [(netname(n), *c) for n, *c in spec.get("drop_seg", [])]
dbox = [(netname(n), c) for n, *c in spec.get("drop_net_box", [])]
dvia = [(netname(n), x, y) for n, x, y in spec.get("drop_via", [])]
replaced = dropped = 0
for t in list(board.GetTracks()):
    net = t.GetNetname()
    if net in replace:
        board.Remove(t)
        replaced += 1
        continue
    if t.GetClass() == "PCB_VIA":
        p = pt(t.GetPosition())
        hit = any(n == net and near(p, (x, y)) for n, x, y in dvia) or any(n == net and inbox(p, b) for n, b in dbox)
    else:
        a, b2 = pt(t.GetStart()), pt(t.GetEnd())
        hit = any(n == net and ((near(a, (x1, y1)) and near(b2, (x2, y2))) or (near(a, (x2, y2)) and near(b2, (x1, y1))))
                  for n, x1, y1, x2, y2 in dseg)
        hit = hit or any(n == net and inbox(a, b) and inbox(b2, b) for n, b in dbox)
    if hit:
        board.Remove(t)
        dropped += 1

n_seg = n_via = 0
for net, layer, w, pts in spec.get("path", []):
    ni = board.FindNet(netname(net))
    lid = board.GetLayerID({"F": "F.Cu", "B": "B.Cu"}.get(layer, layer))
    if lid < 0:
        sys.exit(f"layer {layer!r} not on the board")
    for p, q in zip(pts, pts[1:]):
        if abs(p[0] - q[0]) < 1e-6 and abs(p[1] - q[1]) < 1e-6:
            continue
        t = pcbnew.PCB_TRACK(board)
        t.SetStart(V(*p))
        t.SetEnd(V(*q))
        t.SetWidth(mm(w))
        t.SetLayer(lid)
        t.SetNet(ni)
        t.SetLocked(lock)
        board.Add(t)
        n_seg += 1
for net, x, y, *sd in spec.get("via", []):
    v = pcbnew.PCB_VIA(board)
    v.SetPosition(V(x, y))
    v.SetViaType(pcbnew.VIATYPE_THROUGH)
    v.SetLayerPair(pcbnew.F_Cu, pcbnew.B_Cu)
    v.SetWidth(mm(sd[0] if sd else via_size))
    v.SetDrill(mm(sd[1] if len(sd) > 1 else via_drill))
    v.SetNet(board.FindNet(netname(net)))
    v.SetLocked(lock)
    board.Add(v)
    n_via += 1
if not dry:
    pcbnew.SaveBoard(proj.pcb, board)
print(f"{os.path.basename(sys.argv[1])}: {replaced} tracks/vias of {len(replace)} replaced nets removed, {dropped} dropped, "
      f"{n_seg} segments + {n_via} vias added{' (locked)' if lock else ''}{' - DRY RUN, not saved' if dry else ''}")
if lock and n_seg + n_via:
    print("reminder: locked tracks - run `node unlock_tracks.mjs` after Freerouting, before any regex-based track tool")
