// Command-line client for mcp_bridge.mjs (port: $KICAD_BRIDGE_PORT, default 8791).
//   node mcp.mjs schema <tool>[,<tool>...]                       description + arguments (* = required)
//   node mcp.mjs call <tool> [args.json | inline-json]
//   node mcp.mjs open [--project <folder|.kicad_pro>]             open_project on the project's .kicad_pro
//   node mcp.mjs batch <calls.json> [--keep-going] [--quiet] [--from N] [--open] [--save]
//                                                                 calls.json = [{name, arguments}, ...]
// --open puts open_project (the project's .kicad_pro) before the calls, --save puts save_project after them.
// Prints each result cut to --max characters (default 1500); exit code 1 if a call failed.
// Coordinates in MCP calls are KiCad page coordinates (board frame + the frame origin), not board frame.
// Trap: one HTTP request per call - a long batch in one request runs into fetch's 300 s header timeout, so node:http
// is used and the batch is sent call by call (--from N resumes after a failure).
import { existsSync, readFileSync } from "node:fs";
import { request } from "node:http";
import { project } from "./lib/kproj.mjs";

const base = `http://127.0.0.1:${process.env.KICAD_BRIDGE_PORT || 8791}`;
const hasProject = process.argv.includes("--project");
const proj = hasProject ? project() : null; // takes --project out of argv
const argv = process.argv.slice(2);
const flag = (n) => argv.includes(n);
const opt = (n, d) => (argv.includes(n) ? argv[argv.indexOf(n) + 1] : d);
const max = Number(opt("--max", 1500));
const cut = (s) => (s.length > max ? s.slice(0, max) + ` ...[+${s.length - max}]` : s);
const post = (path, body) =>
  new Promise((resolve, reject) => {
    const req = request(base + path, { method: "POST" }, (res) => {
      let s = "";
      res.on("data", (d) => (s += d));
      res.on("end", () => resolve(JSON.parse(s)));
    });
    req.on("error", (e) => reject(new Error(`bridge not reachable at ${base} (start mcp_bridge.mjs): ${e.message}`)));
    req.end(JSON.stringify(body));
  });
const loadJson = (s) => JSON.parse(existsSync(s) ? readFileSync(s, "utf8") : s);
const openCall = () => ({ name: "open_project", arguments: { filename: (proj || project()).pro.replaceAll("\\", "/") } });

const [cmd, a, b] = argv;
if (cmd === "schema") {
  for (const t of await (await fetch(`${base}/schema?names=${a}`)).json()) {
    if (t.missing) {
      console.log(`## ${t.name}: MISSING`);
      continue;
    }
    console.log(`## ${t.name}: ${cut(t.description || "")}`);
    const props = t.inputSchema?.properties || {};
    const req = new Set(t.inputSchema?.required || []);
    for (const [k, v] of Object.entries(props)) {
      const type = v.type || (v.anyOf ? v.anyOf.map((x) => x.type).join("|") : "?");
      const extra = v.enum ? ` enum=${JSON.stringify(v.enum)}` : v.items ? ` items=${JSON.stringify(v.items).slice(0, 400)}` : v.properties ? ` props=${JSON.stringify(v.properties).slice(0, 400)}` : "";
      console.log(`  ${req.has(k) ? "*" : " "}${k}: ${type}${extra} - ${(v.description || "").slice(0, 260)}`);
    }
  }
} else if (cmd === "call" || cmd === "open") {
  const c = cmd === "open" ? openCall() : { name: a, arguments: b && !b.startsWith("--") ? loadJson(b) : {} };
  const r = await post("/call", c);
  console.log(`${r.ok ? "OK " : "ERR"} ${r.name}: ${cut(r.text)}`);
  process.exitCode = r.ok ? 0 : 1;
} else if (cmd === "batch") {
  let calls = loadJson(a);
  if (flag("--open")) calls = [openCall(), ...calls];
  if (flag("--save")) calls = [...calls, { name: "save_project", arguments: {} }];
  const from = Number(opt("--from", 0));
  let bad = 0;
  let run = 0;
  for (let i = from; i < calls.length; i++) {
    const t0 = Date.now();
    const r = await post("/call", calls[i]);
    run++;
    if (!r.ok) bad++;
    if (!r.ok || !flag("--quiet")) console.log(`[${i}] ${r.ok ? "OK " : "ERR"} ${r.name} (${((Date.now() - t0) / 1000).toFixed(1)} s): ${cut(r.text)}`);
    if (!r.ok && !flag("--keep-going")) break;
  }
  console.log(`${run}/${calls.length - from} calls run, ${bad} failed`);
  process.exitCode = bad ? 1 : 0;
} else {
  console.log("usage: mcp.mjs schema <tools> | call <tool> [json] | open | batch <calls.json> [--open] [--save] [--keep-going] [--quiet] [--from N] [--max N]");
}
