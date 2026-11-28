// Board DRC with kicad-cli: violations grouped by type, unrouted connections grouped by net.
//   node drc.mjs [--project <folder|.kicad_pro>] [--refill] [--parity] [--all] [--nets]
// --refill refills every zone and SAVES the board first (the MCP's own refill can crash); --all lists every violation
// of every type (default: the first 6 of each error type); --nets lists the unrouted nets with their counts;
// --parity adds the schematic parity check (every severity counts: a parity warning blocks the fab export too).
// Output: <project>/build/drc.json (kicad-cli's report; widen_net.mjs reads it). Positions printed in board frame mm.
// Exit code 1 if there are errors. kicad-cli exits non-zero when it finds violations; the report is read anyway.
// Trap: the board must not be open with unsaved changes in KiCad / the MCP when --refill saves it.
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { boardFrame, kicadCli, project } from "./lib/kproj.mjs";

const P = project();
const F = boardFrame();
mkdirSync(P.build, { recursive: true });
const out = join(P.build, "drc.json");
const args = ["pcb", "drc", "--format", "json", "--severity-all", "--units", "mm", "-o", out];
if (process.argv.includes("--refill")) args.push("--refill-zones", "--save-board");
if (process.argv.includes("--parity")) args.push("--schematic-parity");
try {
  execFileSync(kicadCli(), [...args, P.pcb], { stdio: "pipe" });
} catch (e) {
  if (!e.stdout) throw e;
}
const rep = JSON.parse(readFileSync(out, "utf8"));
const groups = new Map();
for (const v of rep.violations || []) {
  const key = `${v.severity} ${v.type}`;
  (groups.get(key) || groups.set(key, []).get(key)).push(v);
}
const errors = (rep.violations || []).filter((v) => v.severity === "error").length;
const parity = rep.schematic_parity || [];
console.log(`DRC: ${errors} errors, ${(rep.violations || []).length - errors} warnings, ${(rep.unconnected_items || []).length} unrouted` +
  (process.argv.includes("--parity") ? `, ${parity.length} parity issues` : ""));
for (const v of parity) console.log(`  parity ${v.severity} ${v.type}: ${v.description} ${(v.items || []).map((i) => i.description).join(" | ")}`.slice(0, 260));
const pos = (i) => (i.pos ? `(${(i.pos.x - F.ox).toFixed(2)},${(i.pos.y - F.oy).toFixed(2)})` : "");
for (const [k, vs] of [...groups].sort((a, b) => b[1].length - a[1].length)) {
  console.log(`${String(vs.length).padStart(4)}  ${k}`);
  if (k.startsWith("error") || process.argv.includes("--all"))
    for (const v of process.argv.includes("--all") ? vs : vs.slice(0, 6)) console.log(`        ${v.description || ""} ${(v.items || []).map((i) => `${i.description} ${pos(i)}`).join(" | ")}`.slice(0, 260));
}
if (process.argv.includes("--nets")) {
  const byNet = new Map();
  for (const u of rep.unconnected_items || []) {
    const m = /\[([^\]]+)\]/.exec((u.items || [])[0]?.description || "");
    const net = m ? m[1] : "?";
    byNet.set(net, (byNet.get(net) || 0) + 1);
  }
  console.log([...byNet].sort((a, b) => b[1] - a[1]).map(([n, c]) => `${n}:${c}`).join("  "));
}
process.exitCode = errors || parity.length ? 1 : 0;
