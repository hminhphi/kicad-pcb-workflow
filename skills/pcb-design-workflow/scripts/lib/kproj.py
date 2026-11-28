"""Shared by the Python scripts of this skill (run them with KiCad's Python, which has pcbnew).

Project: `--project <folder | .kicad_pro | .kicad_pcb>` on the command line (removed from sys.argv), else
$KICAD_PROJECT, else the only *.kicad_pro in the current folder.

Board frame: mm, origin at the top-left corner of the Edge.Cuts outline, x right, y down (as KiCad draws it);
page coordinates = board frame + (ox, oy).
"""
import glob
import os
import sys


def _take_arg(name):
    if name in sys.argv:
        i = sys.argv.index(name)
        v = sys.argv[i + 1]
        del sys.argv[i:i + 2]
        return v
    return None


class Project:
    def __init__(self, path=None):
        p = path or _take_arg("--project") or os.environ.get("KICAD_PROJECT")
        if not p:
            pros = glob.glob("*.kicad_pro")
            if len(pros) != 1:
                sys.exit(f"no project: pass --project <folder|.kicad_pro>, set KICAD_PROJECT, or run in a folder with "
                         f"one .kicad_pro (found {len(pros)})")
            p = pros[0]
        p = os.path.abspath(p)
        if os.path.isdir(p):
            pros = glob.glob(os.path.join(p, "*.kicad_pro"))
            if len(pros) != 1:
                sys.exit(f"{p}: {len(pros)} .kicad_pro files, name one")
            self.dir, self.name = p, os.path.splitext(os.path.basename(pros[0]))[0]
        else:
            self.dir = os.path.dirname(p)
            self.name = os.path.basename(p)
            for ext in (".kicad_pro", ".kicad_pcb", ".kicad_sch"):
                if self.name.endswith(ext):
                    self.name = self.name[: -len(ext)]
        j = lambda ext: os.path.join(self.dir, self.name + ext)  # noqa: E731
        self.pro, self.pcb, self.sch, self.dru = j(".kicad_pro"), j(".kicad_pcb"), j(".kicad_sch"), j(".kicad_dru")
        self.build = os.path.join(self.dir, "build")
        os.environ["KICAD_PROJECT"] = self.pro  # child processes inherit the project


def board_frame(board):
    """(ox, oy, w, h) in mm of the Edge.Cuts outline of a loaded pcbnew board (without the line width)."""
    import pcbnew
    xs, ys = [], []
    for d in board.GetDrawings():
        if d.GetLayer() != pcbnew.Edge_Cuts:
            continue
        bb = d.GetBoundingBox()
        w = d.GetWidth() / 2 if hasattr(d, "GetWidth") else 0
        xs += [(bb.GetLeft() + w) / 1e6, (bb.GetRight() - w) / 1e6]
        ys += [(bb.GetTop() + w) / 1e6, (bb.GetBottom() - w) / 1e6]
    if not xs:
        bb = board.GetBoardEdgesBoundingBox()
        return bb.GetX() / 1e6, bb.GetY() / 1e6, bb.GetWidth() / 1e6, bb.GetHeight() / 1e6
    ox, oy = min(xs), min(ys)
    return ox, oy, max(xs) - ox, max(ys) - oy
