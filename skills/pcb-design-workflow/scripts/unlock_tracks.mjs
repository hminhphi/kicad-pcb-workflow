// Removes "(locked yes)" from every track (segment / arc) and via of the board file.
//   node unlock_tracks.mjs [--project <folder|.kicad_pro>]
// Why: a hand router can write its routes locked so that Freerouting routes around them; afterwards they are unlocked
// so that the GUI and the MCP can move them. (The track / via regexes of these scripts - kproj.mjs SEGMENT_RE / VIA_RE -
// accept locked records; older scripts that expected "(width ..)" right before "(layer ..)" silently skipped locked
// tracks, which caused shorts.) Writes <project>.kicad_pcb in place; reopen the board in the MCP afterwards.
// Handles both the multi-line form KiCad 10 writes ("\t\t(locked yes)" on its own line) and the inline form.
import { readFileSync, writeFileSync } from "node:fs";
import { project } from "./lib/kproj.mjs";
import { topBlocks } from "./lib/pcb_edit.mjs";

const P = project();
let t = readFileSync(P.pcb, "utf8");
let n = 0;
const recs = topBlocks(t, "segment|arc|via").filter((r) => r.text.includes("(locked yes)"));
for (const r of recs.sort((a, b) => b.start - a.start)) {
  const nb = r.text.replace(/\r?\n\t\t\(locked yes\)(?=\r?\n)/, "").replace(/\s*\(locked yes\)/, "");
  t = t.slice(0, r.start) + nb + t.slice(r.end);
  n++;
}
writeFileSync(P.pcb, t);
console.log(`${n} tracks / vias unlocked`);
