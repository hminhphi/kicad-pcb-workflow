// Edits zones in the board file for two things the MCP tools cannot set:
//  1. --connect NET=MODE: how a net's pours connect to pads. MODE = thru_hole_only (solid to SMD pads, thermal reliefs
//     on through-hole pads only), solid (KiCad "yes"), thermal (KiCad's default, no keyword) or none ("no").
//  2. --keepout <json | file>: a rule area (keep-out) polygon, e.g. no tracks, vias or pour under a module's antenna.
//     {"name": "...", "poly": [[x, y], ...] (board frame mm), "layers": [...] (default: every copper layer),
//      "tracks" / "vias" / "copperpour": "not_allowed" (default), "pads" / "footprints": "allowed" (default)}
//     or a list of them. A keep-out whose name is already on the board is left alone.
//   node patch_zones.mjs [--project <folder|.kicad_pro>] [--connect GND=thru_hole_only ...] [--keepout <json|file>]
// sm3_hat: GND pours thru_hole_only, and the ESP32-S3 DevKit antenna (DevKit turned 180 deg, antenna at the right):
// DevKit pin 1 at x 86.0, the board end about 1.8 mm beyond it, the antenna about 6 mm deep and as wide as the module
// (between the header rows J1 y 6.1 / J3 y 31.5); the keep-out runs on to the board edge, so no copper lies beside the
// antenna either:
//   node patch_zones.mjs --connect GND=thru_hole_only
//     --keepout '{"name":"antenna keep-out","poly":[[80,8.6],[94.7,8.6],[94.7,29],[80,29]]}'
// Net names may omit the root sheet's "/". Writes <project>.kicad_pcb in place; close the board in KiCad / the MCP
// first and reopen it afterwards, then refill (drc.mjs --refill).
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { boardFrame, project } from "./lib/kproj.mjs";
import { copperLayers, netTable, resolveNet } from "./lib/board_items.mjs";
import { eolOf, stackOrder, topBlocks } from "./lib/pcb_edit.mjs";

const P = project();
const argv = process.argv.slice(2);
const listOf = (flag) => argv.flatMap((a, i) => (argv[i - 1] === flag ? [a] : []));
let t = readFileSync(P.pcb, "utf8");
const nl = eolOf(t);
const F = boardFrame(t);
const msgs = [];
if (!argv.includes("--connect") && !argv.includes("--keepout")) (console.log("usage: patch_zones.mjs [--connect NET=MODE ...] [--keepout <json|file>]"), process.exit(2));

// ---- 1. pad connection of a net's pours ----------------------------------------------------------------------------
const MODES = { thru_hole_only: " thru_hole_only", solid: " yes", yes: " yes", thermal: "", none: " no", no: " no" };
const nt = netTable(t);
for (const c of listOf("--connect")) {
  const [n0, mode] = c.split("=");
  if (!(mode in MODES)) throw new Error(`--connect ${c}: mode must be one of ${Object.keys(MODES).join(", ")}`);
  const net = resolveNet(t, n0);
  let hit = 0, out = "", last = 0;
  for (const r of topBlocks(t, "zone")) {
    const head = r.text.slice(0, r.text.indexOf("(polygon") > 0 ? r.text.indexOf("(polygon") : r.text.length);
    const zn = /\(net_name "([^"]*)"\)/.exec(head)?.[1] ?? /\n\t\t\(net "([^"]*)"\)/.exec(head)?.[1] ?? nt.get(/\n\t\t\(net (\d+)\)/.exec(head)?.[1]);
    if (zn !== net || head.includes("(keepout")) continue;
    const nb = r.text.replace(/(\n\t\t\(connect_pads)(?: yes| no| thru_hole_only)?(?=\s)/, (m, a) => a + MODES[mode]);
    out += t.slice(last, r.start) + nb;
    last = r.end;
    hit++;
  }
  t = out + t.slice(last);
  msgs.push(`${hit} ${net} zone(s) set to ${mode}`);
}

// ---- 2. keep-out areas -----------------------------------------------------------------------------------------------
const cu = stackOrder(copperLayers(t));
for (const k of argv.includes("--keepout") ? [].concat(...listOf("--keepout").map((s) => JSON.parse(existsSync(s) ? readFileSync(s, "utf8") : s))) : []) {
  const name = k.name || "keep-out";
  if (t.includes(`(name "${name}")`)) {
    msgs.push(`keep-out "${name}" already there`);
    continue;
  }
  const g = (key, d) => k[key] || d;
  const z = [
    "\t(zone",
    `\t\t(layers ${(k.layers || cu).map((l) => `"${l}"`).join(" ")})`,
    `\t\t(uuid "${randomUUID()}")`,
    `\t\t(name "${name}")`,
    "\t\t(hatch edge 0.5)",
    "\t\t(connect_pads",
    "\t\t\t(clearance 0)",
    "\t\t)",
    "\t\t(min_thickness 0.25)",
    "\t\t(keepout",
    `\t\t\t(tracks ${g("tracks", "not_allowed")})`,
    `\t\t\t(vias ${g("vias", "not_allowed")})`,
    `\t\t\t(pads ${g("pads", "allowed")})`,
    `\t\t\t(copperpour ${g("copperpour", "not_allowed")})`,
    `\t\t\t(footprints ${g("footprints", "allowed")})`,
    "\t\t)",
    "\t\t(placement",
    "\t\t\t(enabled no)",
    '\t\t\t(sheetname "")',
    "\t\t)",
    "\t\t(fill",
    "\t\t\t(thermal_gap 0.5)",
    "\t\t\t(thermal_bridge_width 0.5)",
    "\t\t)",
    "\t\t(polygon",
    "\t\t\t(pts",
    "\t\t\t\t" + k.poly.map(([x, y]) => `(xy ${+(x + F.ox).toFixed(4)} ${+(y + F.oy).toFixed(4)})`).join(" "),
    "\t\t\t)",
    "\t\t)",
    "\t)",
  ].join(nl);
  // before the first zone (KiCad keeps zones together), else before the board's closing ")"
  const i = t.search(/\r?\n\t\(zone\r?\n/);
  if (i >= 0) t = t.slice(0, i) + nl + z + t.slice(i);
  else {
    const end = t.lastIndexOf(")");
    t = t.slice(0, end) + z + nl + t.slice(end);
  }
  msgs.push(`keep-out "${name}" added on ${(k.layers || cu).join(" ")}`);
}
writeFileSync(P.pcb, t);
console.log(msgs.join("; "));
