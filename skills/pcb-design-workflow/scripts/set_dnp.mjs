// Sets the "do not populate" attribute, (dnp yes|no), of schematic symbols (the MCP server has no tool for it).
//   node set_dnp.mjs [--project <folder|.kicad_pro>] [--design <design.json>]   the "dnp" list of build/design.json is the
//                                                     complete DNP set: listed refs -> yes, every other symbol -> no
//   node set_dnp.mjs [--project ...] --yes R5 C7 [--no R9 ...]                  change only the named refs
// Writes <project>.kicad_sch in place (every unit of a multi-unit symbol); prints the number of units changed and refs
// that were not found. Close the schematic in KiCad / the MCP first, reopen it afterwards.
// Format: KiCad writes "(dnp ..)" at two tabs before the symbol's "(property "Reference" ..)"; library symbols in
// lib_symbols sit deeper and are not touched.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { project } from "./lib/kproj.mjs";

const P = project();
const argv = process.argv.slice(2);
const listAfter = (flag) => {
  const i = argv.indexOf(flag);
  if (i < 0) return [];
  const out = [];
  for (let j = i + 1; j < argv.length && !argv[j].startsWith("--"); j++) out.push(argv[j]);
  return out;
};
const want = new Map(); // ref -> "yes" | "no"
let complete = false;
if (argv.includes("--yes") || argv.includes("--no")) {
  for (const r of listAfter("--yes")) want.set(r, "yes");
  for (const r of listAfter("--no")) want.set(r, "no");
} else {
  const f = argv.includes("--design") ? argv[argv.indexOf("--design") + 1] : join(P.build, "design.json");
  if (!existsSync(f)) (console.error(`${f} not found: pass --design or --yes/--no refs`), process.exit(2));
  for (const r of JSON.parse(readFileSync(f, "utf8")).dnp || []) want.set(r, "yes");
  complete = true;
}
const lines = readFileSync(P.sch, "utf8").split("\n");
let dnpLine = -1;
let changed = 0;
const seen = new Set();
for (let i = 0; i < lines.length; i++) {
  if (/^\t\(symbol\s*$/.test(lines[i])) dnpLine = -1;
  else if (/^\t\t\(dnp (no|yes)\)/.test(lines[i])) dnpLine = i;
  else {
    const m = /^\t\t\(property "Reference" "([^"]+)"/.exec(lines[i]);
    if (m && dnpLine >= 0) {
      const w = want.get(m[1]) ?? (complete ? "no" : null);
      seen.add(m[1]);
      if (w && !lines[dnpLine].includes(`(dnp ${w})`)) {
        lines[dnpLine] = lines[dnpLine].replace(/\(dnp \w+\)/, `(dnp ${w})`);
        changed++;
      }
      dnpLine = -1;
    }
  }
}
writeFileSync(P.sch, lines.join("\n"));
const missing = [...want.keys()].filter((r) => !seen.has(r));
const nYes = [...want.values()].filter((v) => v === "yes").length;
console.log(`${changed} symbol units changed; ${nYes} parts marked DNP${missing.length ? `; NOT FOUND: ${missing.join(" ")}` : ""}`);
