// Keeps one KiCad MCP server process alive and exposes its tools over HTTP on 127.0.0.1, so scripts (mcp.mjs,
// pads.mjs, gnd_graph.mjs --apply ...) and agents whose session started before the server was configured can call them.
//   node mcp_bridge.mjs [port] [--server <KiCAD-MCP-Server/dist/index.js>] [--project <folder|.kicad_pro>]
//   port: argument, else $KICAD_BRIDGE_PORT, else 8791 (clients read $KICAD_BRIDGE_PORT too)
// Which server: --server <path to dist/index.js>, else $KICAD_MCP_SERVER, else the "kicad" entry of the first .mcp.json
// found walking up from the project folder (if one is given / found) and then from the current folder. With --server or
// $KICAD_MCP_SERVER the server runs under this node with KICAD_PYTHON (and PYTHONPATH on Windows) set from kproj.
// Endpoints:
//   GET  /health                          -> {ok, tools, server}
//   GET  /schema?names=a,b                -> description + input schema of each tool
//   POST /call   {name, arguments}        -> {name, ok, text}: the tool's text result
//   POST /batch  [{name, arguments}, ...] -> [{name, ok, text}], stops at the first failure unless ?keep_going=1
// Long calls (autoroute: many minutes): the HTTP server has no request / socket timeout; mcp.mjs uses node:http,
// not fetch (fetch gives up after 300 s without response headers). A result with {"success": false} counts as an error.
// The bridge does not open a project: call open_project with the project's .kicad_pro first (mcp.mjs open does that).
import { spawn } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, join, resolve } from "node:path";
import { kicadPython, project } from "./lib/kproj.mjs";

function takeArg(name) {
  const i = process.argv.indexOf(name);
  if (i < 0) return null;
  const v = process.argv[i + 1];
  process.argv.splice(i, 2);
  return v;
}
const serverArg = takeArg("--server");
// project folder, only if one is given or obvious (the bridge itself does not need one)
let projDir = null;
if (process.argv.includes("--project") || process.env.KICAD_PROJECT || readdirSync(process.cwd()).some((f) => f.endsWith(".kicad_pro"))) {
  try {
    projDir = project().dir;
  } catch {}
}
const port = Number(process.argv[2] || process.env.KICAD_BRIDGE_PORT || 8791);

function findMcpJson(start) {
  for (let d = resolve(start); ; d = dirname(d)) {
    const f = join(d, ".mcp.json");
    if (existsSync(f)) {
      try {
        const k = JSON.parse(readFileSync(f, "utf8")).mcpServers?.kicad;
        if (k) return { ...k, from: f };
      } catch {}
    }
    if (dirname(d) === d) return null;
  }
}
function serverFromPath(p) {
  const env = {};
  try {
    const py = kicadPython();
    env.KICAD_PYTHON = py;
    const sp = join(dirname(py), "Lib", "site-packages");
    if (process.platform === "win32" && existsSync(sp)) env.PYTHONPATH = sp;
  } catch {}
  return { command: process.execPath, args: [resolve(p)], env, from: p };
}
const sp = serverArg || process.env.KICAD_MCP_SERVER;
const cfg = sp ? serverFromPath(sp) : (projDir && findMcpJson(projDir)) || findMcpJson(process.cwd());
if (!cfg) {
  console.error("no KiCad MCP server: pass --server <dist/index.js>, set KICAD_MCP_SERVER, or add a \"kicad\" entry to a .mcp.json above the project");
  process.exit(2);
}
// "node" in .mcp.json -> this node; anything else (npx, uvx, a .cmd) needs a shell on Windows
const cmd = cfg.command === "node" ? process.execPath : cfg.command;
const child = spawn(cmd, cfg.args || [], {
  env: { ...process.env, ...(cfg.env || {}) },
  stdio: ["pipe", "pipe", "pipe"],
  shell: process.platform === "win32" && cmd !== process.execPath && !/\.exe$/i.test(cmd),
});
let buf = "";
let nextId = 0;
const pending = new Map();
child.stdout.on("data", (d) => {
  buf += d.toString("utf8");
  let i;
  while ((i = buf.indexOf("\n")) >= 0) {
    const line = buf.slice(0, i).trim();
    buf = buf.slice(i + 1);
    if (!line) continue;
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      continue;
    }
    if (msg.id !== undefined && pending.has(msg.id)) {
      pending.get(msg.id)(msg);
      pending.delete(msg.id);
    }
  }
});
child.stderr.on("data", () => {});
child.on("exit", (code) => {
  console.log("kicad MCP server exited", code);
  process.exit(1);
});

const rpc = (method, params) =>
  new Promise((res) => {
    const id = ++nextId;
    pending.set(id, res);
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
  });

await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "kicad-pcb-workflow-bridge", version: "1" } });
child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");
const tools = new Map();
for (let cursor; ; ) {
  const r = (await rpc("tools/list", cursor ? { cursor } : {})).result;
  for (const t of r.tools) tools.set(t.name, t);
  if (!(cursor = r.nextCursor)) break;
}

async function callTool(name, args) {
  if (!tools.has(name)) return { name, ok: false, text: `unknown tool ${name}` };
  const r = await rpc("tools/call", { name, arguments: args || {} });
  if (r.error) return { name, ok: false, text: JSON.stringify(r.error) };
  const text = (r.result.content || []).map((c) => (c.type === "text" ? c.text : `[${c.type}]`)).join("\n");
  let ok = !r.result.isError;
  try {
    const j = JSON.parse(text);
    if (j && j.success === false) ok = false;
  } catch {}
  return { name, ok, text };
}

const readBody = (req) =>
  new Promise((res) => {
    let s = "";
    req.on("data", (d) => (s += d));
    req.on("end", () => res(s));
  });

const server = createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  const send = (obj, code = 200) => {
    res.writeHead(code, { "content-type": "application/json; charset=utf-8" });
    res.end(JSON.stringify(obj));
  };
  try {
    if (url.pathname === "/health") return send({ ok: true, tools: tools.size, server: cfg.from });
    if (url.pathname === "/schema") {
      const names = (url.searchParams.get("names") || "").split(",").filter(Boolean);
      return send(names.map((n) => (tools.has(n) ? { name: n, description: tools.get(n).description, inputSchema: tools.get(n).inputSchema } : { name: n, missing: true })));
    }
    if (url.pathname === "/call") {
      const { name, arguments: args } = JSON.parse(await readBody(req));
      return send(await callTool(name, args));
    }
    if (url.pathname === "/batch") {
      const keepGoing = url.searchParams.get("keep_going") === "1";
      const out = [];
      for (const c of JSON.parse(await readBody(req))) {
        const r = await callTool(c.name, c.arguments);
        out.push(r);
        if (!r.ok && !keepGoing) break;
      }
      return send(out);
    }
    send({ error: "not found" }, 404);
  } catch (e) {
    send({ error: String(e && e.message) }, 500);
  }
});
// no time limit on a request: an autoroute call can run for many minutes
server.requestTimeout = 0;
server.headersTimeout = 0;
server.timeout = 0;
server.keepAliveTimeout = 0;
server.listen(port, "127.0.0.1", () => console.log(`kicad MCP bridge on 127.0.0.1:${port}, ${tools.size} tools (${cfg.from})`));
