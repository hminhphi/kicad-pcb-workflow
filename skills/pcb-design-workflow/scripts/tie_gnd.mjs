// tie_gnd.mjs - ties every remaining pour island and open pad of a plane net (GND) to the plane, one at a time:
//  - an island with room: a via at the deepest interior point where it clears all other copper on every layer
//    (route_net.mjs --probe, exact pad rectangles; it may pierce a power pour on another layer: --pierce)
//  - an island without room, or a lone pad DRC reports open: a short track on the pad's layer to the nearest spot
//    within 4.5 mm where a via fits, plus that via
//  - an island without a pad and without room is left: KiCad's island removal deletes copper that touches nothing.
//
//   node tie_gnd.mjs --project <dir|.kicad_pro> [--net GND] [--refill] [--skip-layer In1.Cu] [--direct] [--dry]
// (islands.mjs lists the same islands without touching anything; its output feeds stitch.mjs --no-grid --at.)
// Repeat (with --refill) until DRC reports nothing unrouted for the net: each tie changes the fills.
//
// An island is a filled polygon of a zone of the net (fills as saved in the file - --refill runs kicad-cli DRC with
// --refill-zones --save-board first, the MCP's own refill can crash) holding no via and no through-hole pad of the
// net (lib/board_items.mjs findIslands, as islands.mjs). --skip-layer names layers whose fill is the plane itself
// (sm3_hat's 4-layer version: In1.Cu).
// Lone pads come from <project>/build/drc.json (unconnected items of the net).
// Applying: MCP bridge (project().pro, saved after each tie) or --direct with apply_calls.mjs straight into the file
// (board closed in KiCad's PCB editor). --dry prints the plan and applies nothing (then later ties do not see earlier
// ones). Vias: whatever the MCP's add_via / apply_calls places (the net class's via).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { boardFrame, project } from "./lib/kproj.mjs";
import { applyCalls, findIslands, readPads, resolveNet, runDrc, runScript, toPage, tryScript } from "./lib/board_items.mjs";

const P0 = project();
const argv = process.argv.slice(2);
const opt = (n, d) => (argv.includes(n) ? argv[argv.indexOf(n) + 1] : d);
const DIRECT = argv.includes("--direct"), DRY = argv.includes("--dry");
const callFile = join(P0.build, "calls", "_tie_gnd.json");
const report = (bad) => bad.length && console.log("  MCP: " + bad.map((x) => x.text.slice(0, 120)).join(" | "));
const drcRep = argv.includes("--refill") ? runDrc(true) : null;
let board = readFileSync(P0.pcb, "utf8");
const F = boardFrame(board);
const NET = resolveNet(board, opt("--net", "GND"));
const skipLayers = opt("--skip-layer", "").split(",").filter(Boolean);
const islands = findIslands(board, NET, { skipLayers, f: F });
const probe = (pts) => (pts.length ? JSON.parse(runScript("route_net.mjs", ["--probe", NET, pts.map((p) => p.join(",")).join(";"), "--pierce"]).trim().split("\n").pop()) : []);
const apply = async (calls) => (DRY ? [] : applyCalls(calls, { direct: DIRECT, file: callFile }));

const todoPads = [];
let nVia = 0, nTrack = 0;
for (const isl of islands) {
  const ok = probe(isl.pts);
  if (ok.length) {
    report(await apply([{ name: "add_via", arguments: { position: toPage(F, ...ok[0]), net: NET } }]));
    console.log(`island on ${isl.layer} (${isl.pads.join(" ") || "no pad"}): via at (${ok[0]})${DRY ? " (dry)" : ""}`);
    nVia++;
  } else if (isl.pads.length) todoPads.push(isl.pads[0]);
  else console.log(`island on ${isl.layer} at (${isl.centre}) without pad and without room: left (KiCad removes copper that touches nothing)`);
}
// lone pads that DRC reports open
const drc = drcRep || JSON.parse(readFileSync(join(P0.build, "drc.json"), "utf8"));
const esc = NET.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
for (const u of drc.unconnected_items || [])
  for (const it of u.items) {
    const m = new RegExp(`^(?:PTH pad|Pad) (\\S+) \\[${esc}\\] of (\\S+)`).exec(it.description);
    if (m && !todoPads.includes(`${m[2]}.${m[1]}`)) todoPads.push(`${m[2]}.${m[1]}`);
  }
for (const name of todoPads) {
  board = readFileSync(P0.pcb, "utf8");
  const p = readPads(board, F).find((q) => `${q.ref}.${q.pad}` === name);
  if (!p) continue;
  const layer = p.fpLayer === "B.Cu" ? "B.Cu" : "F.Cu";
  const ring = [];
  for (let r = 0.9; r <= 4.5; r += 0.15) for (let a = 0; a < 360; a += 15) ring.push([+(p.x + r * Math.cos((a * Math.PI) / 180)).toFixed(2), +(p.y + r * Math.sin((a * Math.PI) / 180)).toFixed(2)]);
  let done = false;
  for (const spot of probe(ring).slice(0, 40)) {
    const r = tryScript("route_net.mjs", [NET, p.x.toFixed(3), p.y.toFixed(3), layer, spot[0], spot[1], layer, "--fresh", "--out", callFile]);
    if (!r.ok) continue;
    const calls = JSON.parse(readFileSync(callFile, "utf8")).filter((c) => c.name === "route_trace"); // same layer: no vias
    report(await apply([...calls, { name: "add_via", arguments: { position: toPage(F, ...spot), net: NET } }]));
    console.log(`${name}: track to a via at (${spot}), ${r.out.trim().split("\n").pop().replace(`${NET}: `, "")}${DRY ? " (dry)" : ""}`);
    nTrack++;
    done = true;
    break;
  }
  if (!done) console.log(`${name}: NO SPOT for a via within 4.5 mm that a track on ${layer} can reach`);
}
console.log(`${nVia} island vias, ${nTrack} pad ties${DRY ? " planned (dry)" : ""}`);
