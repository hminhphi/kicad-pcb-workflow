// tie_pins.mjs - connects single pads to the nearest existing via / through-hole pad of their own net with
// route_net.mjs, trying the nearest --targets (8) points on both layers, and applies each tie before the next.
// For pads an autorouter left open whose net has a plane or a pour reachable by a via (GND, a supply).
//
//   node tie_pins.mjs --project <dir|.kicad_pro> U3.7 U4.7 [--drop "x,y;x,y"] [--targets 8] [--direct] [--dry]
//
// Pads by REF.PAD; their position, layer and net come from the board file (no MCP pads dump needed).
// --drop "x,y;x,y" (board frame) first deletes the track nearest each point on the first pad's layer (MCP
// delete_trace), for a route that fences a pin in; not with --direct (use drop_seg.mjs on the file instead).
// Applying: MCP bridge (project().pro opened, saved after each tie), or --direct with apply_calls.mjs straight into
// the file (board closed in KiCad's PCB editor). --dry prints the tie route_net found and applies nothing.
// Traps: the target is an existing via, so the route's own via on top of it is dropped (a second via there is a
// drill-to-drill violation); route_net runs with --inner-vias (a via may pierce an inner-layer pour, not an outer one).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { boardFrame, project } from "./lib/kproj.mjs";
import { applyCalls, readPads, readVias, toPage, tryScript } from "./lib/board_items.mjs";

const P0 = project();
const argv = process.argv.slice(2);
const opt = (n, d) => (argv.includes(n) ? argv[argv.indexOf(n) + 1] : d);
const DIRECT = argv.includes("--direct"), DRY = argv.includes("--dry"), NT = +opt("--targets", 8);
const callFile = join(P0.build, "calls", "_tie_pins.json");
const report = (bad) => bad.length && console.log("  MCP: " + bad.map((x) => x.text.slice(0, 120)).join(" | "));
let board = readFileSync(P0.pcb, "utf8");
const F = boardFrame(board);
const names = argv.filter((a) => /^[A-Za-z_]+\d*\.[\w+-]+$/.test(a));
const padOf = (pads, name) => pads.find((q) => `${q.ref}.${q.pad}` === name);
if (!names.length) {
  console.log('usage: tie_pins.mjs --project P REF.PAD [REF.PAD ...] [--drop "x,y;..."] [--direct] [--dry]');
  process.exit(2);
}
const layerOf = (p) => (p.fpLayer === "B.Cu" ? "B.Cu" : "F.Cu"); // the footprint's side (a THT pad is on both)
if (argv.includes("--drop")) {
  if (DIRECT) throw new Error("--drop needs the MCP (delete_trace); with --direct remove the track with drop_seg.mjs first");
  const first = padOf(readPads(board, F), names[0]);
  const calls = opt("--drop", "").split(";").filter(Boolean).map((s) => ({ name: "delete_trace", arguments: { position: toPage(F, ...s.split(",").map(Number)), layer: layerOf(first) } }));
  if (!DRY) report(await applyCalls(calls));
}
for (const name of names) {
  board = readFileSync(P0.pcb, "utf8"); // earlier ties are on the board now
  const pads = readPads(board, F);
  const p = padOf(pads, name);
  if (!p) {
    console.log(`${name}: no such pad`);
    continue;
  }
  if (!p.net) {
    console.log(`${name}: pad has no net`);
    continue;
  }
  const vias = readVias(board, F).filter((v) => v.net === p.net);
  const tht = pads.filter((q) => q.net === p.net && q.tht && q !== p);
  const targets = [...vias, ...tht].map((q) => ({ x: +q.x.toFixed(3), y: +q.y.toFixed(3), d: Math.hypot(q.x - p.x, q.y - p.y) })).filter((q) => q.d > 0.3).sort((a, b) => a.d - b.d).slice(0, NT);
  const la = layerOf(p);
  let done = false;
  for (const tg of targets) {
    for (const lb of [la, la === "F.Cu" ? "B.Cu" : "F.Cu"]) {
      const r = tryScript("route_net.mjs", [p.net, p.x.toFixed(3), p.y.toFixed(3), la, tg.x, tg.y, lb, "--fresh", "--inner-vias", "--out", callFile]);
      if (!r.ok) continue;
      // no second via on the target via
      const calls = JSON.parse(readFileSync(callFile, "utf8")).filter((c) => !(c.name === "add_via" && Math.hypot(c.arguments.position.x - F.ox - tg.x, c.arguments.position.y - F.oy - tg.y) < 0.05));
      if (!DRY) report(await applyCalls(calls, { direct: DIRECT, file: callFile }));
      console.log(`${name} -> (${tg.x}, ${tg.y}) ${lb}: ${r.out.trim().split("\n").pop()}${DRY ? " (dry)" : ""}`);
      done = true;
      break;
    }
    if (done) break;
  }
  if (!done) console.log(`${name}: NO PATH to the ${targets.length} nearest points of ${p.net}`);
}
