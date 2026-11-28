// Lists the tracks and vias of other nets that lie inside a power zone's outline (Freerouting does not treat zones as
// obstacles, so its signal tracks can cut a pour in two).
//   node zone_crossings.mjs [--project <folder|.kicad_pro>] [--min-priority 1] [--zone-nets VBAT,RAIL_IN] [--nets]
// Power zones: zones with a net, not keep-outs, with priority >= --min-priority (default 1: the convention that power
// pours get a priority above the GND pour), or, with --zone-nets, the zones of those nets whatever their priority.
// A segment counts when one of 5 points along it (ends, quarters, middle) is inside the zone outline on the same layer;
// a via (through) counts on every layer of the zone. --nets also prints the offending nets on one line (to reroute).
// Reads the board file; locked tracks count. No coordinates are printed.
import { readFileSync } from "node:fs";
import { boardFrame, project } from "./lib/kproj.mjs";
import { inPoly, readSegments, readVias, readZones, resolveNet } from "./lib/board_items.mjs";

const P = project();
const argv = process.argv.slice(2);
const opt = (n, d) => (argv.includes(n) ? argv[argv.indexOf(n) + 1] : d);
const board = readFileSync(P.pcb, "utf8");
const F = boardFrame(board);
const minPrio = +opt("--min-priority", 1);
const zoneNets = argv.includes("--zone-nets") ? new Set(opt("--zone-nets").split(",").map((n) => resolveNet(board, n))) : null;
const zones = [];
for (const z of readZones(board, F)) {
  if (z.keepout || !z.net || (zoneNets ? !zoneNets.has(z.net) : z.priority < minPrio)) continue;
  for (const layer of z.layers) zones.push({ net: z.net, layer, poly: z.poly });
}
const hits = new Map();
let n = 0;
for (const s of readSegments(board, F))
  for (const z of zones) {
    if (z.layer !== s.layer || z.net === s.net) continue;
    if ([0, 0.25, 0.5, 0.75, 1].some((t) => inPoly(s.x1 + t * (s.x2 - s.x1), s.y1 + t * (s.y2 - s.y1), z.poly))) {
      const k = `${s.net} cuts ${z.net} on ${z.layer}`;
      hits.set(k, (hits.get(k) || 0) + 1);
      n++;
    }
  }
for (const v of readVias(board, F))
  for (const z of zones)
    if (z.net !== v.net && inPoly(v.x, v.y, z.poly)) {
      const k = `via ${v.net} in ${z.net} on ${z.layer}`;
      hits.set(k, (hits.get(k) || 0) + 1);
      n++;
    }
console.log(`${zones.length} power zones, ${n} foreign segments / vias inside them`);
for (const [k, v] of [...hits].sort()) console.log(`  ${String(v).padStart(3)}  ${k}`);
if (argv.includes("--nets")) console.log([...new Set([...hits.keys()].map((k) => k.replace(/^via /, "").split(" ")[0]))].join(" "));
