// Copper connectivity of one net (default GND): which filled polygons, pads, vias and tracks of the net form one copper
// piece, and where a via would tie each stray piece to the main (largest) one. Run after a zone refill
// (node drc.mjs --refill): the fills are read from the board file.
//   node gnd_graph.mjs [--project <folder|.kicad_pro>] [--net GND]       report only
//   node gnd_graph.mjs ... --apply        add one via per stray piece through the MCP bridge (then refill, run again)
//   node gnd_graph.mjs ... --tie          for a piece with no via spot: a short track from one of its pads to a via
//                                         inside the main piece (route_net.mjs, then the MCP bridge)
//   node gnd_graph.mjs ... --near x,y[,r] main-piece vias / through-hole pads within r (default 8) of a point, and the
//                                         nearest point inside each main-piece fill: targets for a hand-made tie
// Board frame mm in and out (origin = top-left corner of the Edge.Cuts outline); MCP calls get page coordinates.
// A via spot must lie inside the stray polygon and inside a main-piece polygon on another copper layer, at least 0.6 mm
// from both outlines, and pass route_net.mjs --probe (exact clearance to every other net's copper).
// --apply / --tie need mcp_bridge.mjs running ($KICAD_BRIDGE_PORT, default 8791); they open the project's .kicad_pro,
// add the copper and save. --tie writes its route_net calls to build/calls/_gnd_tie.json (not the manual call file).
// Through-hole pads (from the pad type in the board file) sit in a thermal-relief hole of the fill, so a ring just
// outside the pad is tested as well (0.3 and 0.6 mm beyond its outline); SMD pads are tested at their centre and on a
// 0.6 mm ring. Tracks join fills at their ends, and each other at shared end points (0.01 mm).
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { boardFrame, project } from "./lib/kproj.mjs";
import { copperLayers, inPoly, readPads, readSegments, readVias, readZones, resolveNet, scriptsDir } from "./lib/board_items.mjs";
import { edgeDist, stackOrder, viaLayers } from "./lib/pcb_edit.mjs";

const P = project();
const argv = process.argv.slice(2);
const opt = (n, d) => (argv.includes(n) ? argv[argv.indexOf(n) + 1] : d);
const board = readFileSync(P.pcb, "utf8");
const F = boardFrame(board);
const NET = resolveNet(board, opt("--net", "GND"));
const STACK = stackOrder(copperLayers(board));
const port = process.env.KICAD_BRIDGE_PORT || 8791;
const routeNet = (args) => execFileSync(process.execPath, [join(scriptsDir, "route_net.mjs"), ...args.map(String)], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64e6 });
const probe = (pts) => JSON.parse(routeNet(["--probe", NET, pts.map((c) => `${c[0]},${c[1]}`).join(";")]).trim().split("\n").pop());
const page = (x, y) => ({ x: +(x + F.ox).toFixed(2), y: +(y + F.oy).toFixed(2), unit: "mm" });
const openCall = { name: "open_project", arguments: { filename: P.pro.replaceAll("\\", "/") } };

// ---- nodes ---------------------------------------------------------------------------------------------------------
const nodes = []; // {kind, layer | layers, x, y, poly?}
for (const z of readZones(board, F)) {
  if (z.net !== NET || z.keepout) continue;
  for (const { layer, poly } of z.filled) {
    if (poly.length < 3) continue;
    const xs = poly.map((p) => p[0]), ys = poly.map((p) => p[1]);
    nodes.push({ kind: "zone", layer, poly, bb: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] });
  }
}
for (const p of readPads(board, F).filter((q) => q.net === NET)) nodes.push({ kind: "pad", name: `${p.ref}.${p.pad}`, x: p.x, y: p.y, hw: p.hw, hh: p.hh, tht: p.tht, layers: p.tht ? STACK : p.layers.length ? p.layers : [p.fpLayer] });
for (const v of readVias(board, F)) if (v.net === NET) nodes.push({ kind: "via", x: v.x, y: v.y, r: v.r, layers: viaLayers(v, STACK) });
for (const s of readSegments(board, F)) if (s.net === NET) nodes.push({ kind: "seg", x1: s.x1, y1: s.y1, x2: s.x2, y2: s.y2, layer: s.layer });

// ---- union-find ----------------------------------------------------------------------------------------------------
const parent = nodes.map((_, i) => i);
const find = (i) => (parent[i] === i ? i : (parent[i] = find(parent[i])));
const unite = (a, b) => (parent[find(a)] = find(b));
const zonesOn = (layer) => nodes.map((n, i) => [n, i]).filter(([n]) => n.kind === "zone" && n.layer === layer);
const zoneAt = (layer, x, y) => zonesOn(layer).filter(([n]) => x >= n.bb[0] && x <= n.bb[2] && y >= n.bb[1] && y <= n.bb[3] && inPoly(x, y, n.poly)).map(([, i]) => i);
const pointNodes = nodes.map((n, i) => [n, i]).filter(([n]) => n.kind === "pad" || n.kind === "via");
const rad = (a) => (a * Math.PI) / 180;
nodes.forEach((n, i) => {
  if (n.kind === "pad" || n.kind === "via") {
    const pts = [[n.x, n.y]];
    if (n.kind === "pad" && n.tht) {
      // ring just outside the pad's outline: a circle for a round / square pad, the grown rectangle otherwise
      for (const dr of [0.3, 0.6])
        for (let a = 0; a < 360; a += 22.5) {
          if (Math.abs(n.hw - n.hh) < 1e-6) pts.push([n.x + (n.hw + dr) * Math.cos(rad(a)), n.y + (n.hw + dr) * Math.sin(rad(a))]);
          else {
            const c = Math.cos(rad(a)), s = Math.sin(rad(a)), k = Math.min((n.hw + dr) / Math.abs(c || 1e-9), (n.hh + dr) / Math.abs(s || 1e-9));
            pts.push([n.x + k * c, n.y + k * s]);
          }
        }
    } else if (n.kind === "pad") for (let a = 0; a < 360; a += 45) pts.push([n.x + 0.6 * Math.cos(rad(a)), n.y + 0.6 * Math.sin(rad(a))]);
    for (const L of n.layers) for (const [x, y] of pts) for (const z of zoneAt(L, x, y)) unite(i, z);
  }
  if (n.kind === "seg") {
    for (const [x, y] of [[n.x1, n.y1], [n.x2, n.y2]]) {
      for (const z of zoneAt(n.layer, x, y)) unite(i, z);
      for (const [q, j] of pointNodes) if (q.layers.includes(n.layer) && Math.hypot(q.x - x, q.y - y) < 0.3) unite(i, j);
    }
  }
});
// tracks touching tracks (shared end points)
for (let a = 0; a < nodes.length; a++)
  for (let b = a + 1; b < nodes.length; b++) {
    const p = nodes[a], q = nodes[b];
    if (p.kind !== "seg" || q.kind !== "seg" || p.layer !== q.layer) continue;
    const e = [[p.x1, p.y1], [p.x2, p.y2]], f = [[q.x1, q.y1], [q.x2, q.y2]];
    if (e.some(([x, y]) => f.some(([u, v]) => Math.hypot(x - u, y - v) < 0.01))) unite(a, b);
  }
const groups = new Map();
nodes.forEach((_, i) => (groups.get(find(i)) || groups.set(find(i), []).get(find(i))).push(i));
const size = (g) => g.reduce((s, i) => s + (nodes[i].kind === "zone" ? Math.abs((nodes[i].bb[2] - nodes[i].bb[0]) * (nodes[i].bb[3] - nodes[i].bb[1])) : 0.01), 0);
const sorted = [...groups.values()].sort((a, b) => size(b) - size(a));
if (!sorted.length) (console.log(`no copper on ${NET}`), process.exit(0));
const main = new Set(sorted[0]);
const strays = sorted.slice(1);
console.log(`${nodes.length} ${NET.replace(/^\//, "")} items, ${groups.size} copper pieces; main piece has ${sorted[0].length} items; ${strays.length} stray pieces`);

// ---- --near: targets for a hand-made tie -----------------------------------------------------------------------------
if (argv.includes("--near")) {
  const [nx, ny, nr = 8] = opt("--near").split(",").map(Number);
  const hits = [...main].map((i) => nodes[i]).filter((n) => (n.kind === "via" || (n.kind === "pad" && n.tht)) && Math.hypot(n.x - nx, n.y - ny) <= nr);
  hits.sort((a, b) => Math.hypot(a.x - nx, a.y - ny) - Math.hypot(b.x - nx, b.y - ny));
  console.log(hits.map((n) => `${n.kind === "via" ? "via" : n.name} (${n.x.toFixed(2)},${n.y.toFixed(2)}) d=${Math.hypot(n.x - nx, n.y - ny).toFixed(1)}`).join("\n") || "none");
  // the nearest point of each main-piece fill within reach: a target inside the pour, 0.4 mm in from its edge
  for (const n of [...main].map((i) => nodes[i]).filter((q) => q.kind === "zone")) {
    if (nx < n.bb[0] - nr || nx > n.bb[2] + nr || ny < n.bb[1] - nr || ny > n.bb[3] + nr) continue;
    let best = [1e9];
    for (let k = 0; k < n.poly.length; k++) {
      const [x1, y1] = n.poly[k], [x2, y2] = n.poly[(k + 1) % n.poly.length];
      const dx = x2 - x1, dy = y2 - y1, l2 = dx * dx + dy * dy;
      const t = l2 ? Math.max(0, Math.min(1, ((nx - x1) * dx + (ny - y1) * dy) / l2)) : 0;
      const px = x1 + t * dx, py = y1 + t * dy, d = Math.hypot(nx - px, ny - py);
      if (d < best[0]) best = [d, px, py];
    }
    if (best[0] > nr) continue;
    let [, px, py] = best; // step 0.4 mm into the fill
    for (const a of [0, 45, 90, 135, 180, 225, 270, 315]) {
      const qx = px + 0.4 * Math.cos(rad(a)), qy = py + 0.4 * Math.sin(rad(a));
      if (inPoly(qx, qy, n.poly) && edgeDist(qx, qy, n.poly) >= 0.35) {
        px = qx;
        py = qy;
        break;
      }
    }
    console.log(`fill ${n.layer} (${px.toFixed(2)},${py.toFixed(2)}) d=${best[0].toFixed(1)}`);
  }
  process.exit(0);
}

// ---- a via spot per stray piece --------------------------------------------------------------------------------------
const mcpBatch = async (calls) => (await (await fetch(`http://127.0.0.1:${port}/batch`, { method: "POST", body: JSON.stringify(calls) })).json());
const fixes = [];
for (const g of strays) {
  const desc = g.map((i) => nodes[i]).filter((n) => n.kind === "pad").map((n) => n.name).join(" ") || g.map((i) => nodes[i].kind).join(" ");
  const cands = [];
  for (const i of g) {
    const n = nodes[i];
    if (n.kind !== "zone") continue;
    const mains = STACK.filter((L) => L !== n.layer).flatMap((L) => zonesOn(L)).filter(([, j]) => main.has(j));
    for (let y = n.bb[1]; y <= n.bb[3]; y += 0.2)
      for (let x = n.bb[0]; x <= n.bb[2]; x += 0.2) {
        if (!inPoly(x, y, n.poly) || edgeDist(x, y, n.poly) < 0.6) continue;
        const m = mains.find(([q]) => x >= q.bb[0] && x <= q.bb[2] && y >= q.bb[1] && y <= q.bb[3] && inPoly(x, y, q.poly) && edgeDist(x, y, q.poly) >= 0.6);
        if (m) cands.push([+x.toFixed(2), +y.toFixed(2), Math.min(edgeDist(x, y, n.poly), edgeDist(x, y, m[0].poly))]);
      }
  }
  cands.sort((a, b) => b[2] - a[2]);
  let spot = null;
  for (let k = 0; k < cands.length && !spot; k += 40) {
    const ok = probe(cands.slice(k, k + 40));
    if (ok.length) spot = ok[0];
  }
  console.log(`stray piece [${desc}]: ${spot ? `via at (${spot})` : cands.length ? "no spot clears the other copper" : `no overlap with the main piece on ${STACK.length === 2 ? "the other layer" : "another layer"}`}`);
  if (spot) fixes.push(spot);
  else if (argv.includes("--tie")) {
    // a pad of the piece: short track on its layer to a spot inside a main-piece polygon (any layer) where a via fits
    const padNodes = g.map((i) => nodes[i]).filter((n) => n.kind === "pad");
    let tied = false;
    for (const p of padNodes) {
      const ring = [];
      for (let r = 0.9; r <= 5; r += 0.2)
        for (let a = 0; a < 360; a += 12) {
          const x = +(p.x + r * Math.cos(rad(a))).toFixed(2), y = +(p.y + r * Math.sin(rad(a))).toFixed(2);
          const inMain = STACK.some((L) => zonesOn(L).some(([q, j]) => main.has(j) && x >= q.bb[0] && x <= q.bb[2] && y >= q.bb[1] && y <= q.bb[3] && inPoly(x, y, q.poly) && edgeDist(x, y, q.poly) >= 0.5));
          if (inMain) ring.push([x, y]);
        }
      let ok = [];
      for (let k = 0; k < ring.length && ok.length < 30; k += 60) ok = ok.concat(probe(ring.slice(k, k + 60)));
      const tieFile = join(P.build, "calls", "_gnd_tie.json");
      for (const s of ok.slice(0, 30)) {
        for (const L of p.tht ? ["F.Cu", "B.Cu"] : [p.layers[0]]) {
          let out;
          try {
            out = routeNet([NET, p.x, p.y, L, s[0], s[1], L, "--fresh", "--single-layer", "--out", tieFile]);
            if (+((/: ([\d.]+) mm/.exec(out) || [])[1] || 99) > 10) continue; // a tie is a short stub, not a detour
          } catch {
            continue;
          }
          const calls = JSON.parse(readFileSync(tieFile, "utf8"));
          await mcpBatch([openCall, ...calls, { name: "add_via", arguments: { position: page(s[0], s[1]), net: NET } }, { name: "save_project", arguments: {} }]);
          console.log(`   tied ${p.name}: track on ${L} to a via at (${s}), ${out.trim().split("\n").pop().replace(/^[^:]+: /, "")}`);
          tied = true;
          break;
        }
        if (tied) break;
      }
      if (tied) break;
    }
    if (!tied) console.log(`   could not tie [${desc}]`);
  }
}
if (argv.includes("--apply") && fixes.length) {
  console.log(`${fixes.length} vias to add`);
  const res = await mcpBatch([openCall, ...fixes.map(([x, y]) => ({ name: "add_via", arguments: { position: page(x, y), net: NET } })), { name: "save_project", arguments: {} }]);
  console.log(`${fixes.length} vias added${res.some((r) => !r.ok) ? " (MCP errors)" : ""}`);
}
