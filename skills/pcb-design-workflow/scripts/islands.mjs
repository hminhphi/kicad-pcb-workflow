// Finds the pour islands of a net (default GND) that are not tied to the rest: a filled polygon of one of the net's
// zones that contains no via of the net and no through-hole pad of the net. For each, prints the point deepest inside
// it, as the JSON list stitch.mjs takes with --at:
//   node drc.mjs --refill; node islands.mjs > build/islands.json; node stitch.mjs --no-grid --at "$(cat build/islands.json)"
//   node islands.mjs [--project <folder|.kicad_pro>] [--net GND] [--skip-layer In1.Cu,...] [--room 0.42] [--candidates]
// --skip-layer: layers whose fills are not checked, e.g. a solid reference plane on In1.Cu of a 4-layer board.
// --room: minimum distance from the chosen point to the fill's edge (0.42 = a 0.6 mm via plus a little).
// --candidates prints, per island, every interior point with that room, deepest first: [{layer, pads, pts}].
// Points in board frame mm (origin = top-left corner of the Edge.Cuts outline). The zone fills are the ones saved in
// the board file: run drc.mjs --refill first. Islands too small for a via are listed on stderr.
// Through-hole pads are recognised from the pad type in the board file (not from reference prefixes).
import { readFileSync } from "node:fs";
import { project } from "./lib/kproj.mjs";
import { findIslands, resolveNet } from "./lib/board_items.mjs";

const P = project();
const argv = process.argv.slice(2);
const opt = (n, d) => (argv.includes(n) ? argv[argv.indexOf(n) + 1] : d);
const board = readFileSync(P.pcb, "utf8");
const NET = resolveNet(board, opt("--net", "GND"));
const ROOM = +opt("--room", 0.42);
const skip = opt("--skip-layer", "").split(",").filter(Boolean);
const isl = findIslands(board, NET, { skipLayers: skip, room: ROOM });
const out = [];
for (const i of isl) {
  if (i.pts.length) out.push({ layer: i.layer, x: i.pts[0][0], y: i.pts[0][1], room: i.room, pads: i.pads });
  else console.error(`island on ${i.layer} at (${i.centre[0].toFixed(1)}, ${i.centre[1].toFixed(1)}), ${i.size[0].toFixed(1)} x ${i.size[1].toFixed(1)} mm, pads ${i.pads.join(" ") || "none"}: no room for a via (${i.room.toFixed(2)} mm)`);
}
for (const o of out) console.error(`island on ${o.layer} at (${o.x}, ${o.y}), room ${o.room} mm, pads ${o.pads.join(" ") || "none"}`);
console.log(JSON.stringify(argv.includes("--candidates") ? isl.map((i) => ({ layer: i.layer, pads: i.pads, pts: i.pts })) : out.map((o) => [o.x, o.y])));
