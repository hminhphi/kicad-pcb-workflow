"""Renders the board to PNG pictures cropped to the Edge.Cuts outline (plus a margin): placement or copper.

    "C:\\Program Files\\KiCad\\10.0\\bin\\python.exe" render_board.py --project <folder|.kicad_pro|.kicad_pcb>
        [placement | copper | all] [--out <dir>] [--margin 8] [--dpi 300]

placement (default): board_top.png, board_bottom.png - fab outlines, courtyards, silkscreen, outline
                     (the bottom one mirrored, i.e. seen from below)
copper:              cu_<layer>.png per copper layer (F, In1.., B), each seen from the top, with the outline
Output: <out> (default <project>/build); the intermediate PDFs are kept next to the PNGs. Prints every PNG path.

Uses kicad-cli (`pcb export pdf`, found next to this Python or via $KICAD_CLI) and PyMuPDF (`fitz`, present in
KiCad 10's Python: `python.exe -m pip install pymupdf` otherwise). The frame comes from the board (lib/kproj.py).
Traps:
* The crop assumes the PDF page is the drawing sheet at 1:1 (kicad-cli's default, no --fit-page...) - a board far
  off the sheet is still plotted, but the margin may then show the sheet border.
* A mirrored plot flips x about the page centre; the crop accounts for that.
* Plots the saved file: save the board in KiCad first (zones are drawn as last filled).
"""
import os
import subprocess
import sys
import warnings

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "lib"))
warnings.filterwarnings("ignore")
import fitz  # noqa: E402  (PyMuPDF)
import pcbnew  # noqa: E402

from kproj import Project, board_frame  # noqa: E402


def opt(name, default=None):
    if name not in sys.argv:
        return default
    i = sys.argv.index(name)
    v = sys.argv[i + 1]
    del sys.argv[i:i + 2]
    return v


def kicad_cli():
    if os.environ.get("KICAD_CLI"):
        return os.environ["KICAD_CLI"]
    exe = os.path.join(os.path.dirname(sys.executable), "kicad-cli" + (".exe" if os.name == "nt" else ""))
    return exe if os.path.exists(exe) else "kicad-cli"


proj = Project()
out_dir = os.path.abspath(opt("--out", proj.build))
margin, dpi = float(opt("--margin", 8)), int(opt("--dpi", 300))
mode = sys.argv[1] if len(sys.argv) > 1 else "placement"
if mode not in ("placement", "copper", "all"):
    sys.exit(__doc__)
os.makedirs(out_dir, exist_ok=True)
board = pcbnew.LoadBoard(proj.pcb)
OX, OY, W, H = board_frame(board)
MM = 72 / 25.4
CLI = kicad_cli()

jobs = []
if mode in ("placement", "all"):
    jobs += [("board_top", "F.Fab,F.CrtYd,F.SilkS,Edge.Cuts", False, dpi),
             ("board_bottom", "B.Fab,B.CrtYd,B.SilkS,Edge.Cuts", True, dpi)]
if mode in ("copper", "all"):
    for lid in board.GetEnabledLayers().CuStack():
        name = board.GetLayerName(lid)
        jobs.append((f"cu_{name.replace('.Cu', '')}", f"{name},Edge.Cuts", False, min(dpi, 200)))

for name, layers, mirror, d in jobs:
    pdf = os.path.join(out_dir, f"{name}.pdf")
    cmd = [CLI, "pcb", "export", "pdf", "-o", pdf, "-l", layers, "--mode-single"]
    if mirror:
        cmd.append("--mirror")
    if os.path.exists(pdf):
        os.remove(pdf)
    r = subprocess.run(cmd + [proj.pcb], capture_output=True, text=True)
    if not os.path.exists(pdf):
        sys.exit(f"{' '.join(cmd)}\n{r.stdout}{r.stderr}")
    page = fitz.open(pdf)[0]
    x0 = OX - margin
    if mirror:
        x0 = page.rect.width / MM - (OX + W + margin)
    clip = fitz.Rect(x0 * MM, (OY - margin) * MM, (x0 + W + 2 * margin) * MM, (OY + H + margin) * MM)
    png = os.path.join(out_dir, f"{name}.png")
    page.get_pixmap(dpi=d, clip=clip).save(png)
    print(png)
