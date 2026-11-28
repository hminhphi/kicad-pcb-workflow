// route_list.mjs - routes a list of point-to-point connections in order with route_net.mjs, applying each one before
// the next, so that later routes see (and avoid) the earlier ones.
//
//   node route_list.mjs --project <dir|.kicad_pro> <list.txt> [--direct] [--dry]
//
// Each line of the list file (board frame, mm; # starts a comment):
//   NET x1 y1 LAYER1 x2 y2 LAYER2 [extra route_net options, e.g. --width 0.3 --single-layer]
// Applying: through the KiCad MCP bridge (mcp_bridge.mjs on $KICAD_BRIDGE_PORT, default 8791; the project is opened
// with project().pro and saved after each route), or with --direct straight into the board file by apply_calls.mjs
// (no MCP; the board must be closed in KiCad's PCB editor). --dry only runs route_net for each line and prints the
// result; nothing is applied, so the lines do not see each other's tracks.
// Order matters: route the hard, constrained connections first. A line that fails is reported and skipped.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { project } from "./lib/kproj.mjs";
import { applyCalls, tryScript } from "./lib/board_items.mjs";

const P0 = project();
const argv = process.argv.slice(2);
const listFile = argv.find((a) => !a.startsWith("--"));
if (!listFile) {
  console.log("usage: route_list.mjs --project P <list.txt> [--direct] [--dry]");
  process.exit(2);
}
const DIRECT = argv.includes("--direct"), DRY = argv.includes("--dry");
const callFile = join(P0.build, "calls", "_route_list.json");
const lines = readFileSync(listFile, "utf8").split(/\r?\n/).map((l) => l.replace(/#.*/, "").trim()).filter(Boolean);
let ok = 0;
for (const line of lines) {
  const r = tryScript("route_net.mjs", [...line.split(/\s+/), "--fresh", "--out", callFile]);
  const last = r.out.trim().split("\n").pop();
  if (!r.ok) {
    console.log(`FAIL ${line}: ${last}`);
    continue;
  }
  if (DRY) {
    console.log(`dry  ${line}: ${last}`);
    ok++;
    continue;
  }
  const calls = JSON.parse(readFileSync(callFile, "utf8"));
  const bad = await applyCalls(calls, { direct: DIRECT, file: callFile });
  console.log(`${bad.length ? "MCP-ERR" : "ok  "} ${line}: ${last}${bad.length ? " " + bad.map((b) => b.text.slice(0, 100)).join(" | ") : ""}`);
  if (!bad.length) ok++;
}
console.log(`${ok}/${lines.length} ${DRY ? "found a path (dry)" : "routed"}`);
