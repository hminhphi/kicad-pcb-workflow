// Writes the board's physical stackup into the board file (setup section): copper weight, board thickness, FR4,
// solder mask, finish. It goes into the Gerber job file the fab reads, and a current-capacity check should assume the
// same copper. sm3_hat: 2 layers, 1.6 mm FR4, 2 oz (70 um) copper both sides, for its 20 A servo supply:
//   node set_stackup.mjs [--project <folder|.kicad_pro>] --oz 2 --thickness 1.6
// Options: --oz <outer copper oz, default 1> (1 oz = 35 um), --inner-oz <default 0.5> (boards with inner layers),
//          --thickness <board mm, default 1.6>, --mask <solder mask mm, default 0.01>, --finish "<HAL lead-free>",
//          --er <4.5> --loss <0.02> (FR4).
// The copper layers come from the board's layer table (2, 4, 6 ...). Dielectric = thickness - copper - 2 x mask, split
// evenly; with inner layers they alternate prepreg / core starting from the top (F.Cu - prepreg - In1 - core - ...).
// Any earlier stackup is replaced; (general (thickness ..)) is set to the board thickness too.
// Writes <project>.kicad_pcb in place (line endings kept); close the board in KiCad first.
import { readFileSync, writeFileSync } from "node:fs";
import { project } from "./lib/kproj.mjs";
import { copperLayers } from "./lib/board_items.mjs";
import { stackOrder } from "./lib/pcb_edit.mjs";

const P = project();
const argv = process.argv.slice(2);
const opt = (n, d) => (argv.includes(n) ? argv[argv.indexOf(n) + 1] : d);
const OZ = +opt("--oz", 1), IOZ = +opt("--inner-oz", 0.5), TH = +opt("--thickness", 1.6), MASK = +opt("--mask", 0.01);
const FINISH = opt("--finish", "HAL lead-free"), ER = +opt("--er", 4.5), LOSS = +opt("--loss", 0.02);
const r4 = (v) => +v.toFixed(4);
let s = readFileSync(P.pcb, "utf8");
const cu = stackOrder(copperLayers(s));
const cuT = (l) => r4((l === "F.Cu" || l === "B.Cu" ? OZ : IOZ) * 0.035);
const nDiel = cu.length - 1;
const diel = r4((TH - cu.reduce((a, l) => a + cuT(l), 0) - 2 * MASK) / nDiel);
if (diel <= 0) throw new Error(`no room for the dielectric: ${TH} mm board, ${cu.length} copper layers`);
const rows = ['(layer "F.SilkS" (type "Top Silk Screen"))', '(layer "F.Paste" (type "Top Solder Paste"))', `(layer "F.Mask" (type "Top Solder Mask") (thickness ${MASK}))`];
cu.forEach((l, i) => {
  rows.push(`(layer "${l}" (type "copper") (thickness ${cuT(l)}))`);
  if (i < nDiel) rows.push(`(layer "dielectric ${i + 1}" (type "${nDiel === 1 || i % 2 === 1 ? "core" : "prepreg"}") (thickness ${diel}) (material "FR4") (epsilon_r ${ER}) (loss_tangent ${LOSS}))`);
});
rows.push(`(layer "B.Mask" (type "Bottom Solder Mask") (thickness ${MASK}))`, '(layer "B.Paste" (type "Bottom Solder Paste"))', '(layer "B.SilkS" (type "Bottom Silk Screen"))', `(copper_finish "${FINISH}")`, "(dielectric_constraints no)");
const stackup = `\t\t(stackup\n${rows.map((x) => `\t\t\t${x}\n`).join("")}\t\t)\n`;
const eol = s.includes("\r\n") ? "\r\n" : "\n";
s = s.replaceAll("\r\n", "\n");
s = s.replace(/\t\t\(stackup\n[\s\S]*?\n\t\t\)\n/, ""); // replace an earlier one
if (!s.includes("\t(setup\n")) throw new Error("no setup section");
s = s.replace("\t(setup\n", () => "\t(setup\n" + stackup);
s = s.replace(/(\n\t\(general\n\t\t\(thickness )[\d.]+\)/, (m, a) => `${a}${TH})`);
writeFileSync(P.pcb, s.replaceAll("\n", eol));
console.log(`stackup written: ${cu.length} layers, ${cu.map(cuT).map((v) => v * 1000).join("/")} um copper, ${nDiel} x ${diel} mm dielectric, ${TH} mm board`);
