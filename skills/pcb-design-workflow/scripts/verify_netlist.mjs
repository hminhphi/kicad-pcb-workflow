// Exports the netlist KiCad computes from the schematic and compares it, pin by pin, with the intended design
// (build/design.json, as a schematic generator writes it). Optionally prints a connector pin -> function -> net table
// read back from KiCad's netlist (e.g. which GPIO of a module header ended up on which net).
//   node verify_netlist.mjs [--project <folder|.kicad_pro>] [--design <design.json>] [--stacked <json|file>] [--pinmap <json|file>]
// design.json: { "nets": {"NET": ["REF.PIN", ...]}, "noConnects": [{"componentRef": "J3", "pinName": "2"}],
//                "stacked": {...}, "pinmap": {...} }      (stacked / pinmap optional, the options override them)
//   stacked: pins that share a symbol position with a labelled pin (stacked source / mounting pins) and so must carry
//            the same net as it, {REF: {pin: samePin}}. sm3_hat: {"Q1":{"2":1,"3":1},"Q2":{"2":1,"3":1},"Q3":{"2":1,"3":1}}
//   pinmap:  labels per connector pin, pin 1 first; numbers print as GPIO<n>. sm3_hat (ESP32-S3 DevKit headers):
//            {"J1":["3V3","3V3","RST",4,5,6,7,15,16,17,18,8,3,46,9,10,11,12,13,14,"5V","GND"],
//             "J3":["GND",43,44,1,2,42,41,40,39,38,37,36,35,0,45,48,47,21,20,19,"GND","GND"]}
// Pins of power symbols ("#PWR", "#FLG") are skipped: they are not in a netlist. Net names are compared without the
// root sheet's "/" prefix. A no-connect pin may sit on KiCad's "unconnected-(...)" net.
// Output: build/netlist.xml; MISMATCH / EXTRA lines; exit code 1 on any mismatch.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { kicadCli, project } from "./lib/kproj.mjs";

const P = project();
const argv = process.argv.slice(2);
const opt = (n, d) => (argv.includes(n) ? argv[argv.indexOf(n) + 1] : d);
const loadJson = (s) => JSON.parse(existsSync(s) ? readFileSync(s, "utf8") : s);
mkdirSync(P.build, { recursive: true });
const xmlPath = join(P.build, "netlist.xml");
execFileSync(kicadCli(), ["sch", "export", "netlist", "--format", "kicadxml", "-o", xmlPath, P.sch], { stdio: "pipe" });
const xml = readFileSync(xmlPath, "utf8");

const got = new Map(); // "REF.PIN" -> net
for (const m of xml.matchAll(/<net code="\d+" name="([^"]*)"[^>]*>([\s\S]*?)<\/net>/g)) {
  const net = m[1].replace(/^\//, "");
  for (const n of m[2].matchAll(/<node ref="([^"]+)" pin="([^"]+)"/g)) got.set(`${n[1]}.${n[2]}`, net);
}
const design = loadJson(opt("--design", join(P.build, "design.json")));
const STACKED = argv.includes("--stacked") ? loadJson(opt("--stacked")) : design.stacked || {};
const PINMAP = argv.includes("--pinmap") ? loadJson(opt("--pinmap")) : design.pinmap || null;
let bad = 0;
let checked = 0;
for (const [net0, pins] of Object.entries(design.nets)) {
  const net = net0.replace(/^\//, "");
  for (const p of pins) {
    if (p.startsWith("#")) continue; // PWR_FLAG and other power symbols are not in a netlist
    checked++;
    const g = got.get(p);
    if (g !== net) {
      bad++;
      console.log(`MISMATCH ${p}: designed ${net}, KiCad has ${g ?? "nothing"}`);
    }
  }
}
const wanted = new Set(Object.values(design.nets).flat());
for (const [ref, map] of Object.entries(STACKED))
  for (const [pin, same] of Object.entries(map)) {
    wanted.add(`${ref}.${pin}`);
    if (got.get(`${ref}.${pin}`) !== got.get(`${ref}.${same}`)) (bad++, console.log(`MISMATCH stacked ${ref}.${pin}`));
  }
const nc = new Set((design.noConnects || []).map((n) => `${n.componentRef}.${n.pinName}`));
for (const [p, net] of got)
  if (!wanted.has(p) && !(nc.has(p) && net.startsWith("unconnected-"))) {
    bad++;
    console.log(`EXTRA ${p} on ${net}`);
  }
const comps = [...xml.matchAll(/<comp ref="([^"]+)"/g)].map((m) => m[1]);
console.log(`${checked} designed pins checked, ${got.size} pins in the KiCad netlist, ${comps.length} components, ${bad} mismatches`);

if (PINMAP) {
  const rows = [];
  for (const [ref, pins] of Object.entries(PINMAP))
    pins.forEach((p, i) => {
      const net = got.get(`${ref}.${i + 1}`) || "";
      rows.push(`${ref}-${String(i + 1).padStart(2)}  ${String(typeof p === "number" ? "GPIO" + p : p).padEnd(7)} ${net.startsWith("unconnected-") ? "-" : net}`);
    });
  console.log(rows.join("\n"));
}
process.exitCode = bad ? 1 : 0;
