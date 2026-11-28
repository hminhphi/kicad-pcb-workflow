// What copper is around a point: pads, track segments and vias within a square box.
//   node near.mjs [--project <folder|.kicad_pro>] <x> <y> [half-size mm, default 3] [layer, e.g. F.Cu]
// Board frame mm in and out (origin = top-left corner of the Edge.Cuts outline). With a layer: SMD pads of footprints
// on that side, through-hole pads (they are on every layer), and that layer's tracks; vias always.
// Reads the board file directly (locked tracks included; no MCP, no build/pads.json - a stale pads dump once put a
// moved connector in the wrong place).
import { readFileSync } from "node:fs";
import { boardFrame, project } from "./lib/kproj.mjs";
import { readPads, readSegments, readVias } from "./lib/board_items.mjs";

const P = project();
const [cx, cy, r = 3, layer] = process.argv.slice(2).map((v, i) => (i < 3 ? +v : v));
if (!Number.isFinite(cx) || !Number.isFinite(cy)) (console.log("usage: near.mjs <x> <y> [half-size] [layer]"), process.exit(2));
const board = readFileSync(P.pcb, "utf8");
const F = boardFrame(board);
const inBox = (x, y) => Math.abs(x - cx) <= r && Math.abs(y - cy) <= r;
const f = (v) => (+v).toFixed(2);
for (const p of readPads(board, F)) if (inBox(p.x, p.y) && (!layer || p.fpLayer === layer || p.tht)) console.log(`pad  ${p.ref}.${p.pad} ${p.net} (${f(p.x)},${f(p.y)}) ${p.fpLayer}`);
for (const s of readSegments(board, F))
  if ((inBox(s.x1, s.y1) || inBox(s.x2, s.y2) || inBox((s.x1 + s.x2) / 2, (s.y1 + s.y2) / 2)) && (!layer || s.layer === layer)) console.log(`seg  ${s.net} ${s.layer} (${f(s.x1)},${f(s.y1)})-(${f(s.x2)},${f(s.y2)}) w${s.w}`);
for (const v of readVias(board, F)) if (inBox(v.x, v.y)) console.log(`via  ${v.net} (${f(v.x)},${f(v.y)}) d${+(v.r * 2).toFixed(4)}`);
