// Full ERC with kicad-cli (the MCP run_erc tool prints only the first 30 violations).
//   node erc.mjs [--project <folder|.kicad_pro>] [--all]      --all prints every item instead of the first 8 per type
// Output: <project>/build/erc.json, and the violations grouped by type on stdout. Exit code 1 if there are errors.
// kicad-cli exits non-zero when it finds violations; the report is read anyway.
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { kicadCli, project } from "./lib/kproj.mjs";

const P = project();
mkdirSync(P.build, { recursive: true });
const out = join(P.build, "erc.json");
try {
  execFileSync(kicadCli(), ["sch", "erc", "--format", "json", "--severity-all", "-o", out, P.sch], { stdio: "pipe" });
} catch (e) {
  if (!e.stdout) throw e;
}
const rep = JSON.parse(readFileSync(out, "utf8"));
const groups = new Map();
let errors = 0;
let warnings = 0;
for (const sheet of rep.sheets || [])
  for (const v of sheet.violations || []) {
    v.severity === "error" ? errors++ : warnings++;
    const key = `${v.severity} ${v.type}`;
    (groups.get(key) || groups.set(key, []).get(key)).push((v.items || []).map((i) => i.description).join(" / "));
  }
console.log(`ERC: ${errors} errors, ${warnings} warnings`);
for (const [k, v] of groups) {
  console.log(`${String(v.length).padStart(4)}  ${k}`);
  for (const d of process.argv.includes("--all") ? v : v.slice(0, 8)) console.log(`        ${d}`);
}
process.exitCode = errors ? 1 : 0;
