// Removes the via(s) at given positions from the board file (the MCP deletes vias only per net).
//   node drop_via.mjs [--project <folder|.kicad_pro>] "x,y" ["x,y" ...]
// Positions in board frame mm (origin = top-left corner of the Edge.Cuts outline), 0.02 mm tolerance; one via per
// position. Locked vias are matched too. Writes <project>.kicad_pcb in place; close the board in KiCad first and reopen
// it in the MCP afterwards.
import { readFileSync, writeFileSync } from "node:fs";
import { boardFrame, project } from "./lib/kproj.mjs";
import { lineStart, topBlocks } from "./lib/pcb_edit.mjs";

const P = project();
let t = readFileSync(P.pcb, "utf8");
const F = boardFrame(t);
let n = 0;
for (const a of process.argv.slice(2)) {
  const [x, y] = a.split(",").map(Number);
  const hit = topBlocks(t, "via").find((r) => {
    const m = /\(at (-?[\d.]+) (-?[\d.]+)\)/.exec(r.text);
    return m && Math.hypot(m[1] - F.ox - x, m[2] - F.oy - y) <= 0.02;
  });
  if (!hit) {
    console.log(`no via at (${a})`);
    continue;
  }
  t = t.slice(0, lineStart(t, hit)) + t.slice(hit.end);
  n++;
}
writeFileSync(P.pcb, t);
console.log(`${n} via(s) removed`);
