// stitch.mjs - plans ground stitching vias: a grid of candidates, kept where a via clears every pad, track and via of
// another net on all layers, stays out of keep-outs and out of the zones of other nets (power pours). Writes the KiCad
// MCP calls (add_via ..., save_project) to a call file and changes nothing on the board, so a run is its own dry run.
//
//   node stitch.mjs --project <dir|.kicad_pro> [--net GND] [--pitch 4] [--via 0.6] [--clearance 0.25] [--edge 1.0]
//                   [--zone-gap 0.7] [--hole-keep 3.3] [--fp-max] [--no-grid] [--at "[[x,y],...]"] [--out FILE]
// then apply:  node mcp.mjs batch <project>/build/calls/80_stitch.json --quiet   (or apply_calls.mjs, file closed)
//
// The MCP's own add_gnd_stitching_vias does not know the keep-outs or the power zones - hence this script.
// Defaults: --net GND (sheet path optional); --via = the net class's via diameter (what the MCP's add_via places;
// sm3_hat had GND in a Power class with 0.8 mm vias at the time); --clearance = max(class clearance, min_hole_clearance)
// (sm3_hat: 0.25); --edge 1.0 mm via centre to board edge; --zone-gap 0.7 mm from any other-net zone or keep-out
// outline; a via of the same net keeps 0.2 mm; placed vias keep 0.6 x pitch from each other.
// --at "[[x,y],...]" (board frame) are tried first with small shifts, e.g. the island points islands.mjs prints;
// --no-grid places only those (the zone check is skipped for them: they are meant to sit inside a pour island).
// Each pad is a disc of its reach (half-diagonal; radius for a round or oval pad); --fp-max uses the largest reach of
// any pad of the footprint instead (the original's coarse per-footprint table, which also broke - "no pad radius" -
// on every footprint it did not list). Mounting holes (NPTH or a MountingHole footprint) keep --hole-keep mm
// (default 3.3: an M3 screw head and washer, from sm3_hat).
// The pads come from the board file, not from an MCP pads dump, so no bridge is needed.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { boardFrame, project } from "./lib/kproj.mjs";
import { distSeg, inPoly, netRules, readPads, readSegments, readVias, readZones, resolveNet, toPage } from "./lib/board_items.mjs";

const P0 = project();
const argv = process.argv.slice(2);
const opt = (n, d) => (argv.includes(n) ? argv[argv.indexOf(n) + 1] : d);
const board = readFileSync(P0.pcb, "utf8");
const F = boardFrame(board);
const NET = resolveNet(board, opt("--net", "GND"));
const R = netRules(NET);
const PITCH = +opt("--pitch", 4);
const VIA_R = +opt("--via", R.via_diameter) / 2;
const CLEAR = +opt("--clearance", Math.max(R.clearance, R.rules.min_hole_clearance ?? 0));
const EDGE = +opt("--edge", 1.0), ZGAP = +opt("--zone-gap", 0.7);
const W = F.w, H = F.h;
const pads = readPads(board, F);
const HOLE_KEEP = +opt("--hole-keep", 3.3);
const fpR = new Map();
for (const p of pads) fpR.set(p.ref, Math.max(fpR.get(p.ref) || 0, p.rmax));
const isHole = (p) => p.type === "np_thru_hole" || /MountingHole/i.test(p.fp);
const padR = (p) => Math.max(argv.includes("--fp-max") ? fpR.get(p.ref) : p.rmax, isHole(p) ? HOLE_KEEP : 0);
const segs = readSegments(board, F);
const vias = readVias(board, F);
// Where no stitching via may go: inside (or within --zone-gap of) any zone of another net or a keep-out.
const ZONES = readZones(board, F).filter((z) => (z.net !== NET || z.keepout) && z.poly.length).map((z) => z.poly);
const d2 = +(ZGAP / Math.SQRT2).toFixed(1); // 0.5 for 0.7, as the original ring
const RING = [[0, 0], [ZGAP, 0], [-ZGAP, 0], [0, ZGAP], [0, -ZGAP], [d2, d2], [-d2, d2], [d2, -d2], [-d2, -d2]];
const nearZone = (x, y) => ZONES.some((poly) => RING.some(([dx, dy]) => inPoly(x + dx, y + dy, poly)));
const clearOfCopper = (x, y) =>
  !pads.some((p) => Math.hypot(x - p.x, y - p.y) < VIA_R + CLEAR + padR(p)) && // own-net pads too: no via in a pad
  !segs.some((s) => s.net !== NET && distSeg(x, y, s) < VIA_R + CLEAR + s.w / 2) &&
  !vias.some((v) => Math.hypot(x - v.x, y - v.y) < VIA_R + v.r + (v.net === NET ? 0.2 : CLEAR));
const placed = [];
const ok = (x, y) => x >= EDGE && y >= EDGE && x <= W - EDGE && y <= H - EDGE && !nearZone(x, y) && clearOfCopper(x, y) && !placed.some((v) => Math.hypot(x - v.x, y - v.y) < PITCH * 0.6);
const extra = argv.includes("--at") ? JSON.parse(opt("--at", "[]")) : [];
const SHIFTS = [[0, 0], [0.5, 0], [-0.5, 0], [0, 0.5], [0, -0.5], [0.7, 0.7], [-0.7, 0.7], [0.7, -0.7], [-0.7, -0.7], [1, 0], [-1, 0], [0, 1], [0, -1]];
if (!argv.includes("--no-grid"))
  for (let gy = EDGE + 1; gy < H; gy += PITCH)
    for (let gx = EDGE + 1; gx < W; gx += PITCH)
      for (const [sx, sy] of SHIFTS)
        if (ok(gx + sx, gy + sy)) {
          placed.push({ x: +(gx + sx).toFixed(2), y: +(gy + sy).toFixed(2) });
          break;
        }
let missed = 0;
for (const [ex, ey] of extra) {
  const hit = SHIFTS.concat(SHIFTS.map(([a, b]) => [a * 1.6, b * 1.6])).find(([sx, sy]) => {
    const x = ex + sx, y = ey + sy;
    return x > EDGE && y > EDGE && x < W - EDGE && y < H - EDGE && clearOfCopper(x, y);
  });
  if (hit) placed.push({ x: +(ex + hit[0]).toFixed(2), y: +(ey + hit[1]).toFixed(2) });
  else (missed++, console.log(`no room near (${ex}, ${ey})`));
}
const calls = placed.map((v) => ({ name: "add_via", arguments: { position: toPage(F, v.x, v.y), net: NET } }));
calls.push({ name: "save_project", arguments: {} });
const out = opt("--out", join(P0.build, "calls", "80_stitch.json"));
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, JSON.stringify(calls));
console.log(`${segs.length} segments, ${vias.length} vias on the board; ${placed.length} ${NET} stitching vias planned (pitch ${PITCH} mm, via ${2 * VIA_R} mm, clearance ${CLEAR} mm)${missed ? `, ${missed} requested spots had no room` : ""} -> ${out}`);
