// route_keepouts.mjs - temporary routing keep-outs over the power pours, for Freerouting.
//
// Freerouting does not treat copper zones as obstacles: left alone it runs signal tracks through the power pours and
// cuts them apart. This adds a temporary rule area (no tracks, no vias; pads, copper pour and footprints allowed) over
// every power zone on the routing layers before autorouting, and removes them again afterwards - the board's own stubs
// and vias inside the pours would otherwise violate them. Every keep-out it (or add_keepout.mjs) adds is named
// "route-keepout ..."; `remove` takes out exactly those, nothing else.
//
//   node route_keepouts.mjs --project <dir|.kicad_pro> add [--min-priority 1] [--nets A,B] [--layers F.Cu,B.Cu]
//   node route_keepouts.mjs --project P remove
//   node route_keepouts.mjs --project P list
//
// Which zones count as "power": priority >= --min-priority (default 1; the convention of sm3_hat: GND pour priority 0,
// power pours 1-2), or, with --nets, the zones of those nets (sheet path optional). Only layers in --layers (default
// F.Cu,B.Cu - the layers Freerouting routes on); a zone on several layers gets one keep-out per layer.
// Order of operations: add -> export DSN / autoroute / import SES -> remove -> refill (drc.mjs --refill).
// The board file is edited in place: close it in KiCad's PCB editor first, and reopen it in the MCP after either step.
import { readFileSync, writeFileSync } from "node:fs";
import { project } from "./lib/kproj.mjs";
import { block, insertZones, keepoutZone } from "./lib/board_items.mjs";

const file = project().pcb;
const argv = process.argv.slice(2);
const opt = (n, d) => (argv.includes(n) ? argv[argv.indexOf(n) + 1] : d);
let t = readFileSync(file, "utf8");
const nl = t.includes("\r\n") ? "\r\n" : "\n";

const zoneStarts = (text) => [...text.matchAll(/\r?\n\t\(zone\r?\n/g)].map((m) => m.index);
const cmd = argv.find((a) => ["add", "remove", "list"].includes(a));
if (cmd === "remove") {
  let n = 0;
  for (const s of zoneStarts(t).reverse()) {
    const i = t.indexOf("(zone", s);
    const b = block(t, i);
    if (b.includes('(name "route-keepout')) ((t = t.slice(0, s) + t.slice(i + b.length)), n++);
  }
  writeFileSync(file, t);
  console.log(`${n} routing keep-outs removed`);
} else if (cmd === "list") {
  for (const s of zoneStarts(t)) {
    const b = block(t, t.indexOf("(zone", s));
    const name = /\(name "([^"]*)"\)/.exec(b)?.[1] || "", net = /\n\t\t\(net (?:\d+ )?"?([^")]*)"?\)/.exec(b)?.[1] || "";
    const layers = (/\n\t\t\(layers? ([^)]*)\)/.exec(b)?.[1] || "").replaceAll('"', "");
    console.log(`${b.includes("(keepout") ? "keep-out" : "zone    "} ${layers.padEnd(12)} prio ${/\(priority (\d+)\)/.exec(b)?.[1] || 0}  ${net || "-"}  ${name}`);
  }
} else if (cmd === "add") {
  const minPrio = +opt("--min-priority", 1);
  const nets = opt("--nets", null)?.split(",").map((n) => n.replace(/^\//, ""));
  const layers = opt("--layers", "F.Cu,B.Cu").split(",");
  const out = [];
  for (const s of zoneStarts(t)) {
    const b = block(t, t.indexOf("(zone", s));
    if (b.includes("(keepout")) continue;
    const prio = +(/\(priority (\d+)\)/.exec(b)?.[1] || 0);
    const net = (/\n\t\t\(net (?:\d+ )?"([^"]*)"\)/.exec(b)?.[1] || "").replace(/^\//, "");
    if (nets ? !nets.includes(net) : prio < minPrio) continue;
    const zl = [...(/\n\t\t\(layers? ([^)]*)\)/.exec(b)?.[1] || "").matchAll(/"([^"]+)"/g)].map((q) => q[1]);
    const pts = [...block(b, b.indexOf("(polygon")).matchAll(/\(xy -?[\d.]+ -?[\d.]+\)/g)].map((m) => m[0]).join(" ");
    for (const layer of zl.filter((l) => layers.includes(l))) out.push(keepoutZone(layer, `route-keepout ${out.length + 1}`, pts, nl));
  }
  t = insertZones(t, out, nl);
  writeFileSync(file, t);
  console.log(`${out.length} routing keep-outs added`);
} else console.log("usage: route_keepouts.mjs --project P add [--min-priority N] [--nets A,B] [--layers F.Cu,B.Cu] | remove | list");
