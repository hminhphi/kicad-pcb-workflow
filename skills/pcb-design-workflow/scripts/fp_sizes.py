"""Prints the courtyard box and the pads (position, size, drill) of footprints, read from the .kicad_mod text.

    python fp_sizes.py [--project <folder|.kicad_pro>] [--lib-dir <dir>]... Lib:Name | path/to/Name.kicad_mod ...

Plain Python 3 (no pcbnew). A Lib:Name is looked up in this order:
  1. every --lib-dir <dir> given: <dir>/<Lib>.pretty/<Name>.kicad_mod, or <dir>/<Name>.kicad_mod if <dir> is a .pretty
  2. the project's fp-lib-table (${KIPRJMOD} and other ${VARS} from the environment are expanded); the project comes from
     --project, $KICAD_PROJECT or the single .kicad_pro in the current folder, and is optional
  3. KiCad's standard library: $KICAD10_FOOTPRINT_DIR, $KICAD_FOOTPRINT_DIR, or the default install folder
Output, one line per footprint: courtyard x / y range in footprint coordinates (mm, as in the editor, y down) with its
size, and the pad list (all pads if 8 or fewer, else the first 3 and the last 2): number@(x,y) w x h [d drill].
Traps:
* Footprint coordinates, not board coordinates: rotate / mirror yourself for a placed or back-side part.
* With no courtyard in the file the box is the pads' extent (printed the same way, so check the footprint).
* Arcs and circles contribute their listed points (start / mid / end / center), not their true extent.
"""
import glob
import os
import re
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "lib"))
NUM = r"(-?\d+(?:\.\d+)?)"
DEFAULT_FP_DIRS = [r"C:\Program Files\KiCad\10.0\share\kicad\footprints", "/usr/share/kicad/footprints",
                   "/Applications/KiCad/KiCad.app/Contents/SharedSupport/footprints"]


def take_all(name):
    vals = []
    while name in sys.argv:
        i = sys.argv.index(name)
        vals.append(sys.argv[i + 1])
        del sys.argv[i:i + 2]
    return vals


def project_libs():
    """{lib name: folder} from the project's fp-lib-table, {} without a project."""
    has_proj = "--project" in sys.argv or os.environ.get("KICAD_PROJECT") or len(glob.glob("*.kicad_pro")) == 1
    if not has_proj:
        return {}
    from kproj import Project
    proj = Project()
    table = os.path.join(proj.dir, "fp-lib-table")
    if not os.path.exists(table):
        return {}
    env = dict(os.environ, KIPRJMOD=proj.dir)
    libs = {}
    for name, uri in re.findall(r'\(lib\s+\(name\s+"?([^")]+)"?\).*?\(uri\s+"?([^")]+)"?\)', open(table, encoding="utf-8").read()):
        libs[name] = os.path.normpath(re.sub(r"\$\{(\w+)\}", lambda m: env.get(m.group(1), m.group(0)), uri))
    return libs


def blocks(text, head):
    """Yield every balanced '(head ...)' s-expression in text."""
    i = 0
    while True:
        i = text.find("(" + head, i)
        if i < 0:
            return
        depth, j = 0, i
        while True:
            c = text[j]
            depth += c == "("
            depth -= c == ")"
            j += 1
            if depth == 0:
                break
        yield text[i:j]
        i = j


def find(spec, lib_dirs, libs, std_dir):
    if spec.endswith(".kicad_mod"):
        return spec
    lib, name = spec.split(":", 1)
    cands = []
    for d in lib_dirs:
        cands.append(os.path.join(d, name + ".kicad_mod") if d.rstrip("/\\").endswith(".pretty")
                     else os.path.join(d, lib + ".pretty", name + ".kicad_mod"))
    if lib in libs:
        cands.append(os.path.join(libs[lib], name + ".kicad_mod"))
    if std_dir:
        cands.append(os.path.join(std_dir, lib + ".pretty", name + ".kicad_mod"))
    return next((c for c in cands if os.path.exists(c)), None)


def measure(path, label):
    text = open(path, encoding="utf-8").read()
    xs, ys = [], []
    for head in ("fp_line", "fp_rect", "fp_poly", "fp_circle", "fp_arc"):
        for b in blocks(text, head):
            if "CrtYd" not in b:
                continue
            for x, y in re.findall(rf"\((?:start|end|xy|center|mid)\s+{NUM}\s+{NUM}\)", b):
                xs.append(float(x))
                ys.append(float(y))
    pads = []
    for b in blocks(text, "pad "):
        m = re.match(r'\(pad\s+"?([^"\s]*)"?\s+(\w+)\s+(\w+)', b)
        at = re.search(rf"\(at\s+{NUM}\s+{NUM}", b)
        size = re.search(rf"\(size\s+{NUM}\s+{NUM}", b)
        drill = re.search(rf"\(drill\s+(?:oval\s+)?{NUM}", b)
        pads.append((m.group(1), m.group(2), float(at.group(1)), float(at.group(2)), float(size.group(1)),
                     float(size.group(2)), float(drill.group(1)) if drill else 0))
    src = "courtyard"
    if not xs:
        src = "pads (no courtyard)"
        for p in pads:
            xs += [p[2] - p[4] / 2, p[2] + p[4] / 2]
            ys += [p[3] - p[5] / 2, p[3] + p[5] / 2]
    if not xs:
        return f"{label}: no courtyard and no pads"
    shown = pads if len(pads) <= 8 else pads[:3] + pads[-2:]
    padtxt = " ".join(f"{n}@({x:g},{y:g}) {w:g}x{h:g}" + (f" d{d:g}" if d else "") for n, _, x, y, w, h, d in shown)
    return (f"{label}: {src} x {min(xs):.2f}..{max(xs):.2f} y {min(ys):.2f}..{max(ys):.2f} "
            f"({max(xs) - min(xs):.1f} x {max(ys) - min(ys):.1f}) pads[{len(pads)}]: {padtxt}")


if __name__ == "__main__":
    lib_dirs = take_all("--lib-dir")
    libs = project_libs()
    std_dir = next((d for d in [os.environ.get("KICAD10_FOOTPRINT_DIR"), os.environ.get("KICAD_FOOTPRINT_DIR")]
                    + DEFAULT_FP_DIRS if d and os.path.isdir(d)), None)
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    bad = 0
    for s in sys.argv[1:]:
        p = find(s, lib_dirs, libs, std_dir)
        if not p:
            print(f"{s}: NOT FOUND")
            bad += 1
            continue
        print(measure(p, s))
    sys.exit(1 if bad else 0)
