// Writes route_trace / add_via MCP calls (route_net.mjs output) straight into the board file, without the KiCad MCP.
// Much faster than mcp.mjs batch for a few tracks.
//   node apply_calls.mjs [--project <folder|.kicad_pro>] [calls.json]     default <project>/build/calls/75_manual.json
// calls.json = [{name: "route_trace", arguments: {start: {x,y}, end: {x,y}, layer, width?, net}},
//               {name: "add_via", arguments: {position: {x,y}, net, size?, drill?}}, ...]; other calls are skipped.
// Coordinates in the calls are KiCad page coordinates (board frame + the frame origin), as the MCP takes them.
// Missing width / via size / drill come from the net's net class in the .kicad_pro (sm3_hat: 0.2 / 0.6 / 0.3).
// Vias are through vias (F.Cu - B.Cu). Net names are matched to the board's ("GND" -> "/GND"); an unknown net stops it.
// Trap: the board must not be open in KiCad's PCB editor (it would overwrite the file on its next save); reopen the
// board in the MCP afterwards.
import { randomUUID } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { project } from "./lib/kproj.mjs";
import { netRules, resolveNet } from "./lib/board_items.mjs";
import { eolOf, netToken } from "./lib/pcb_edit.mjs";

const P = project();
const callsFile = process.argv[2] ? resolve(process.argv[2]) : join(P.build, "calls", "75_manual.json");
const calls = JSON.parse(readFileSync(callsFile, "utf8"));
let t = readFileSync(P.pcb, "utf8");
const nl = eolOf(t);
const r = (v) => +(+v).toFixed(4);
const rules = new Map();
const rule = (net) => rules.get(net) || rules.set(net, netRules(net)).get(net);
let add = "", nSeg = 0, nVia = 0, skipped = 0;
for (const c of calls) {
  const a = c.arguments || {};
  if (c.name !== "route_trace" && c.name !== "add_via") {
    skipped++;
    continue;
  }
  const net = resolveNet(t, a.net);
  const tok = netToken(t, net);
  if (c.name === "route_trace") {
    const lines = ["\t(segment", `\t\t(start ${r(a.start.x)} ${r(a.start.y)})`, `\t\t(end ${r(a.end.x)} ${r(a.end.y)})`, `\t\t(width ${a.width || rule(net).track_width})`, `\t\t(layer "${a.layer}")`, `\t\t${tok}`, `\t\t(uuid "${randomUUID()}")`, "\t)"];
    add += lines.join(nl) + nl;
    nSeg++;
  } else {
    const lines = ["\t(via", `\t\t(at ${r(a.position.x)} ${r(a.position.y)})`, `\t\t(size ${a.size || rule(net).via_diameter})`, `\t\t(drill ${a.drill || rule(net).via_drill})`, '\t\t(layers "F.Cu" "B.Cu")', `\t\t${tok}`, `\t\t(uuid "${randomUUID()}")`, "\t)"];
    add += lines.join(nl) + nl;
    nVia++;
  }
}
const end = t.lastIndexOf(")");
t = t.slice(0, end) + add + t.slice(end);
writeFileSync(P.pcb, t);
console.log(`${nSeg} segment(s), ${nVia} via(s) written to the board${skipped ? `; ${skipped} other call(s) skipped` : ""}`);
