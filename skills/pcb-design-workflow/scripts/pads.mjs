// Every footprint's pads (number, net, position, footprint side) -> <project>/build/pads.json in board frame mm (origin
// = top-left corner of the Edge.Cuts outline), and the pads of the nets asked for.
//   node pads.mjs [--project <folder|.kicad_pro>] [--offline | --open] [NET ...]
// Default: through the MCP bridge (get_component_list with pads; mcp_bridge.mjs on $KICAD_BRIDGE_PORT, default 8791),
// i.e. the board as the MCP has it open - --open first opens the project's .kicad_pro there (unsaved MCP edits are lost).
// --offline (or when the bridge is not running): read the board file directly, same fields plus "tht".
// pads.json = [{ref, pad, net, x, y, layer}], layer = the footprint's side. NET may omit the root sheet's "/".
// Trap: pads.json is a snapshot. After a footprint moves it is stale (it once put a moved connector 5 mm off), so the
// check scripts here (near, islands, gnd_graph) read the board file instead, and route_net only compares with it.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { boardFrame, project } from "./lib/kproj.mjs";
import { readPads } from "./lib/board_items.mjs";

const P = project();
const argv = process.argv.slice(2);
const F = boardFrame();
const base = `http://127.0.0.1:${process.env.KICAD_BRIDGE_PORT || 8791}`;
const call = async (name, args) => (await fetch(`${base}/call`, { method: "POST", body: JSON.stringify({ name, arguments: args }) })).json();
let pads = null, source = "board file";
if (!argv.includes("--offline")) {
  try {
    if (argv.includes("--open")) {
      const o = await call("open_project", { filename: P.pro.replaceAll("\\", "/") });
      if (!o.ok) throw new Error(`open_project failed: ${o.text.slice(0, 300)}`);
    }
    const r = await call("get_component_list", { includePads: true, unit: "mm" });
    const data = JSON.parse(r.text);
    const comps = data.components || data.footprints || [];
    pads = [];
    for (const c of comps) {
      const ref = c.reference || c.ref;
      for (const p of c.pads || []) {
        const pos = p.position || p;
        pads.push({ ref, pad: String(p.number ?? p.name ?? ""), net: p.net || p.netName || "", x: +(pos.x - F.ox).toFixed(3), y: +(pos.y - F.oy).toFixed(3), layer: c.layer || "" });
      }
    }
    source = `MCP, ${comps.length} footprints`;
    if (!pads.length) console.log("no pads in the MCP answer; sample:", JSON.stringify(comps[0]).slice(0, 600));
  } catch (e) {
    if (argv.includes("--open") || !/fetch failed|ECONNREFUSED/.test(String(e.message) + String(e.cause?.code))) throw e;
    console.error(`bridge not reachable at ${base}: reading the board file`);
    pads = null;
  }
}
if (!pads) pads = readPads(readFileSync(P.pcb, "utf8"), F).map((p) => ({ ref: p.ref, pad: p.pad, net: p.net, x: +p.x.toFixed(3), y: +p.y.toFixed(3), layer: p.fpLayer, tht: p.tht }));
mkdirSync(P.build, { recursive: true });
writeFileSync(join(P.build, "pads.json"), JSON.stringify(pads, null, 0));
console.log(`${pads.length} pads (${source}) -> build/pads.json`);
for (const net of argv.filter((a) => !a.startsWith("--"))) {
  const ps = pads.filter((p) => p.net === net || p.net === "/" + net); // board nets carry the sheet path "/"
  console.log(`${net}: ` + ps.map((p) => `${p.ref}.${p.pad}@(${p.x},${p.y})${p.layer === "B.Cu" ? "B" : ""}`).join(" "));
}
