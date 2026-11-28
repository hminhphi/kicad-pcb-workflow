// add_keepout.mjs - temporary rectangular routing keep-outs (rule areas: no tracks, no vias; pads, pour and
// footprints allowed), for steering Freerouting or route_net.mjs away from an area - e.g. a header row where a GND
// pour must stay in one piece, or a gap between pours a signal must not cut.
//
//   node add_keepout.mjs --project <dir|.kicad_pro> "x0,y0,x1,y1,F.Cu" ["x0,y0,x1,y1,B.Cu" ...]
//
// Rectangles in the board frame (mm from the top-left corner of Edge.Cuts; kproj.boardFrame). The layer may be
// "F.Cu+B.Cu" for both. They are named "route-keepout extra N", so `node route_keepouts.mjs remove` takes them out
// again together with the power-pour keep-outs - remove them before the final DRC: the board's own tracks inside them
// would be violations. Edits the board file in place: close it in KiCad's PCB editor first, reopen it in the MCP after.
// route_net.mjs honours keep-outs too (and has --avoid for the same thing without touching the board).
import { readFileSync, writeFileSync } from "node:fs";
import { boardFrame, project } from "./lib/kproj.mjs";
import { insertZones, keepoutZone } from "./lib/board_items.mjs";

const file = project().pcb;
const rects = process.argv.slice(2).filter((a) => !a.startsWith("--"));
if (!rects.length) {
  console.log('usage: add_keepout.mjs --project P "x0,y0,x1,y1,F.Cu" ["x0,y0,x1,y1,B.Cu" ...]   (board frame, mm)');
  process.exit(2);
}
let t = readFileSync(file, "utf8");
const nl = t.includes("\r\n") ? "\r\n" : "\n";
const f = boardFrame(t);
const have = [...t.matchAll(/\(name "route-keepout extra (\d+)"\)/g)].reduce((n, m) => Math.max(n, +m[1]), 0);
const out = [];
for (const a of rects) {
  const [x0, y0, x1, y1, layer] = a.split(",");
  if ([x0, y0, x1, y1].some((v) => !Number.isFinite(+v)) || !layer) throw new Error(`bad rectangle "${a}": want x0,y0,x1,y1,LAYER`);
  const P = (x, y) => `(xy ${(+x + f.ox).toFixed(3)} ${(+y + f.oy).toFixed(3)})`;
  for (const l of layer.split("+")) out.push(keepoutZone(l, `route-keepout extra ${have + out.length + 1}`, `${P(x0, y0)} ${P(x1, y0)} ${P(x1, y1)} ${P(x0, y1)}`, nl));
}
t = insertZones(t, out, nl);
writeFileSync(file, t);
console.log(`${out.length} keep-outs added`);
