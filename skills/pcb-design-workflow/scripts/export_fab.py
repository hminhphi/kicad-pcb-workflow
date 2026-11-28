"""Fabrication outputs behind a DRC gate: Gerbers + Excellon drill (zipped for upload), BOM, position file.

    python export_fab.py --project <folder|.kicad_pro|.kicad_pcb> [--out <dir>] [--layers L1,L2,..]
        [--no-part REGEX] [--merge-refs REGEX] [--set-origin]

Plain Python 3 (any Python; KiCad's own works too). kicad-cli is $KICAD_CLI, else next to this Python, else the
default KiCad 10 install, else PATH. Steps, all written to <out> (default <project>/fab):
  1. DRC gate (drc.json): `pcb drc --refill-zones --schematic-parity --severity-all`. Stops - nothing else written -
     unless 0 errors, 0 unrouted items and 0 schematic-parity issues of ANY severity (warnings are listed, allowed).
  2. gerber/: Gerbers with --check-zones --subtract-soldermask of F.Cu, In*.Cu (if the board has them), B.Cu,
     F/B.Paste, F/B.SilkS, F/B.Mask, Edge.Cuts (--layers overrides), plus the job file; Excellon drill, mm, absolute
     origin, PTH and NPTH in separate files, with <name>-drill_report.txt. Zipped flat as <name>_gerber.zip.
  3. <name>_bom.csv - the parts to buy: fields Reference,Value,Footprint,MPN,Manufacturer,Notes,${QUANTITY},${DNP}
     (labels Refs,Value,Footprint,MPN,Manufacturer,Notes,Qty,DNP), grouped by Value+Footprint+MPN+DNP, DNP left out;
     board-only footprints dropped (--no-part, default "MountingHole|TestPoint|SolderJumper|SolderPads|WirePads|
     Fiducial", case-insensitive, matched on the footprint); rows whose refs match --merge-refs (default "^J", i.e.
     connectors, whose value is their function) merged into one buying line per footprint + MPN (values joined " / ",
     quantities summed); sorted by ref prefix then number. <name>_bom_all.csv - every part with the DNP column.
  4. <name>_pos.csv - pick-and-place, csv, mm, both sides, DNP left out, relative to the board's aux (drill / place)
     origin. Warns if that origin is unset (0,0): the positions would be sheet coordinates. --set-origin first moves
     it to the lower-left corner of the Edge.Cuts outline (X right, Y up, what assembly houses expect) and saves the
     board (needs KiCad's Python with pcbnew: found next to kicad-cli).
Traps:
* Close the board in KiCad first: zones are refilled for DRC and plot (the file is not saved, except --set-origin).
* The BOM post-processing reads the whole kicad-cli CSV before writing (PowerShell's Import-Csv | Export-Csv on the
  same file emptied it once).
* The gerber folder is deleted and rewritten each run; anything else in it is lost.
"""
import csv
import io
import json
import os
import re
import shutil
import subprocess
import sys
import zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "lib"))
from kproj import Project  # noqa: E402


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


def kicad_cli():
    exe = "kicad-cli" + (".exe" if os.name == "nt" else "")
    for c in [os.environ.get("KICAD_CLI"), os.path.join(os.path.dirname(sys.executable), exe),
              r"C:\Program Files\KiCad\10.0\bin\kicad-cli.exe", "/Applications/KiCad/KiCad.app/Contents/MacOS/kicad-cli"]:
        if c and os.path.exists(c):
            return c
    return shutil.which("kicad-cli") or sys.exit("kicad-cli not found: set KICAD_CLI")


def run(*args):
    r = subprocess.run([CLI, *args], capture_output=True, text=True, encoding="utf-8", errors="replace")
    if r.returncode:
        sys.exit(f"kicad-cli {' '.join(args[:3])} failed ({r.returncode}):\n{r.stdout}{r.stderr}")
    return r


proj = Project()
out = os.path.abspath(opt("--out", os.path.join(proj.dir, "fab")))
layers = opt("--layers")
no_part = re.compile(opt("--no-part", "MountingHole|TestPoint|SolderJumper|SolderPads|WirePads|Fiducial"), re.I)
merge_refs = re.compile(opt("--merge-refs", "^J"))
set_origin = opt("--set-origin", flag=True)
if len(sys.argv) > 1:
    sys.exit(__doc__)
CLI = kicad_cli()
name = proj.name
ger = os.path.join(out, "gerber")
os.makedirs(out, exist_ok=True)

# 0. place origin
if set_origin:
    kpy = os.path.join(os.path.dirname(CLI), "python" + (".exe" if os.name == "nt" else ""))
    code = ("import sys, warnings; warnings.filterwarnings('ignore'); sys.path.insert(0, sys.argv[1]); import pcbnew, kproj; "
            "b = pcbnew.LoadBoard(sys.argv[2]); ox, oy, w, h = kproj.board_frame(b); "
            "b.GetDesignSettings().SetAuxOrigin(pcbnew.VECTOR2I(pcbnew.FromMM(ox), pcbnew.FromMM(oy + h))); "
            "pcbnew.SaveBoard(sys.argv[2], b); print(f'aux origin set to {ox:g}, {oy + h:g} (lower-left board corner)')")
    r = subprocess.run([kpy if os.path.exists(kpy) else sys.executable, "-c", code, os.path.join(HERE, "lib"), proj.pcb],
                       capture_output=True, text=True)
    print(r.stdout.strip() or sys.exit(f"--set-origin failed:\n{r.stderr}"))
pcb_text = open(proj.pcb, encoding="utf-8").read()
m = re.search(r"\(aux_axis_origin\s+(-?[\d.]+)\s+(-?[\d.]+)\)", pcb_text)
if not m or (float(m.group(1)) == 0 and float(m.group(2)) == 0):
    print("WARNING: the board's aux (place) origin is 0,0 - the position file holds sheet coordinates. "
          "Re-run with --set-origin to put it on the lower-left board corner.")

# 1. DRC gate
drc = os.path.join(out, "drc.json")
run("pcb", "drc", "--refill-zones", "--schematic-parity", "--severity-all", "--format", "json", "-o", drc, proj.pcb)
r = json.load(open(drc, encoding="utf-8"))
viol = r.get("violations", [])
err = sum(v.get("severity") == "error" for v in viol)
warn = sum(v.get("severity") == "warning" for v in viol)
unr, par = len(r.get("unconnected_items", [])), len(r.get("schematic_parity", []))
print(f"DRC: {err} errors, {warn} warnings, {unr} unrouted, {par} parity issues")
if err or unr or par:
    for p in r.get("schematic_parity", [])[:10]:
        print("  parity:", p.get("severity"), p.get("description"), [i.get("description") for i in p.get("items", [])])
    sys.exit(f"DRC not clean - no fab outputs written (details in {drc})")

# 2. Gerbers + drill + zip
if not layers:
    inner = sorted(set(re.findall(r'\(\d+\s+"(In\d+\.Cu)"\s+(?:signal|power|mixed|jumper)', pcb_text)), key=lambda s: int(s[2:-3]))
    layers = ",".join(["F.Cu", *inner, "B.Cu", "F.Paste", "B.Paste", "F.SilkS", "B.SilkS", "F.Mask", "B.Mask", "Edge.Cuts"])
if os.path.isdir(ger):
    shutil.rmtree(ger)
os.makedirs(ger)
run("pcb", "export", "gerbers", "--check-zones", "--subtract-soldermask", "-l", layers, "-o", ger + os.sep, proj.pcb)
run("pcb", "export", "drill", "--format", "excellon", "--excellon-units", "mm", "--drill-origin", "absolute",
    "--excellon-separate-th", "--generate-report", "--report-path", os.path.join(ger, f"{name}-drill_report.txt"),
    "-o", ger + os.sep, proj.pcb)
zpath = os.path.join(out, f"{name}_gerber.zip")
with zipfile.ZipFile(zpath, "w", zipfile.ZIP_DEFLATED) as z:
    for f in sorted(os.listdir(ger)):
        z.write(os.path.join(ger, f), f)

# 3. BOM
fields = "Reference,Value,Footprint,MPN,Manufacturer,Notes,${QUANTITY},${DNP}"
labels = "Refs,Value,Footprint,MPN,Manufacturer,Notes,Qty,DNP"
group = "Value,Footprint,MPN,${DNP}"
raw = os.path.join(out, f"{name}_bom.raw.csv")
run("sch", "export", "bom", "--fields", fields, "--labels", labels, "--group-by", group, "--exclude-dnp", "-o", raw, proj.sch)
with open(raw, encoding="utf-8-sig", newline="") as f:
    rows = list(csv.DictReader(f))  # read it all before anything is written
os.remove(raw)
rows = [x for x in rows if not no_part.search(x["Footprint"])]
groups, order = {}, []
for i, x in enumerate(rows):
    key = ("M", x["Footprint"], x["MPN"]) if merge_refs.search(x["Refs"]) else ("R", i)
    if key not in groups:
        groups[key] = []
        order.append(key)
    groups[key].append(x)
bom = []
for key in order:
    g = groups[key]
    row = dict(g[0])
    if len(g) > 1:
        row["Refs"] = ",".join(x["Refs"] for x in g)
        row["Value"] = " / ".join(x["Value"] for x in g)
        row["Qty"] = str(sum(int(float(x["Qty"] or 0)) for x in g))
    bom.append(row)


def ref_key(row):
    m = re.match(r"([A-Za-z_#]*)(\d*)", row["Refs"])
    return m.group(1).upper(), int(m.group(2) or 0)


bom.sort(key=ref_key)
buf = io.StringIO()
w = csv.DictWriter(buf, fieldnames=labels.split(","), quoting=csv.QUOTE_ALL, lineterminator="\r\n")
w.writeheader()
w.writerows(bom)
with open(os.path.join(out, f"{name}_bom.csv"), "w", encoding="utf-8-sig", newline="") as f:
    f.write(buf.getvalue())
run("sch", "export", "bom", "--fields", fields, "--labels", labels, "--group-by", group,
    "-o", os.path.join(out, f"{name}_bom_all.csv"), proj.sch)
print(f"BOM: {len(bom)} lines, {sum(int(float(x['Qty'] or 0)) for x in bom)} parts")

# 4. Position file
run("pcb", "export", "pos", "--format", "csv", "--units", "mm", "--side", "both", "--exclude-dnp",
    "--use-drill-file-origin", "-o", os.path.join(out, f"{name}_pos.csv"), proj.pcb)
print(f"fab outputs in {out}: gerber/ ({len(os.listdir(ger))} files), {os.path.basename(zpath)}, {name}_bom.csv, "
      f"{name}_bom_all.csv, {name}_pos.csv, drc.json")
