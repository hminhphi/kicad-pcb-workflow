// route_net.mjs - a small grid router for the connections an autorouter (Freerouting) leaves open: A* on F.Cu / B.Cu
// between two points of one net, around every pad, track, via, priority (power) zone and keep-out of the other nets.
// Writes KiCad MCP calls (route_trace, add_via) to a call file; it never edits the board itself.
//
//   node route_net.mjs --project <dir|.kicad_pro> <net> <x1> <y1> <layer1> <x2> <y2> <layer2> [options]
//   node route_net.mjs --project P --probe <net> "x,y;x,y;..." [--pierce]   JSON list of the points where a via of the
//        net clears everything (exact pad rectangles); --pierce lets it go through another net's pour (an anti-pad).
//   node route_net.mjs --project P <net> 0 0 F.Cu 0 0 F.Cu --why "x,y;x,y"   which obstacle maps block each point
//
// Coordinates in the board frame (mm from the top-left corner of Edge.Cuts; kproj.boardFrame). The net may be given
// without its sheet path ("GND" for "/GND"). Apply the calls with
//   node apply_calls.mjs <call file>          (straight into the file; board closed in KiCad's PCB editor), or
//   node mcp.mjs batch <call file> --quiet    (through the MCP bridge; then save / reopen as usual)
// Options (defaults from the net's net class in the .kicad_pro, i.e. what the MCP's add_via will place):
//   --width W        track width                         (class track_width; sm3_hat: 0.2)
//   --clearance C    copper clearance                    (class clearance;   sm3_hat: 0.2)
//   --via D/d        via diameter / drill, e.g. 0.6/0.3  (class via size;    sm3_hat: 0.6/0.3)
//   --grid G         grid step                           (0.1)
//   --edge E         track centre to board edge          (min_copper_edge_clearance + width/2 + 0.05; sm3_hat: 0.45)
//                    (a via centre keeps min_copper_edge_clearance + via radius)
//   --via-cost N     cost of a via in grid steps         (25)
//   --avoid "x0,y0,x1,y1,F.Cu;..."  areas a route must not use on that layer (no vias there either), e.g. a header
//                    row where a GND pour has to stay in one piece; $ROUTE_AVOID is read too.
//   --single-layer   no vias.   --inner-vias  vias may pierce pours on inner layers (a 1.1 mm hole in a plane).
//   --pierce         vias may pierce pours on any layer.
//   --out FILE       call file (default <project>/build/calls/75_manual.json); appended to unless --fresh.
//
// Traps it guards against:
//   - Locked tracks: KiCad writes "(locked yes)" between width and layer. The first regex here expected layer right
//     after width, skipped every locked track, and the router went straight through them (shorts). SEGMENT_RE/VIA_RE.
//   - Float32 cost arrays: the stored cost is rounded, "g + c < gScore" stays true and nodes are pushed again without
//     end (out of memory). Float64 plus a closed set.
//   - The end points sit on own-net copper (a pad or a track end): a small disc around them is freed on their layer.
//   - No via inside an own-net SMD pad; a via is on every layer, so it keeps out of other nets' SMD pads on both sides.
//   - Pad rectangles come from the board file (footprint rotation applied; a pad's angle in the file already includes
//     the footprint's). If <project>/build/pads.json (MCP pads dump) exists, the positions are compared with it and a
//     mismatch is reported (a stale dump after a footprint move, or a transform bug).
// Limits: rectangular board assumed (Edge.Cuts bounding box); round pads are treated as their square. The freed
// 0.4 mm disc at each end lets the first grid steps pass a neighbouring pad closer than the clearance (seen: 0.18 mm
// to the next pad when re-routing a 45-degree pad exit): run DRC after applying (route_leftovers does) and fix with
// fix_clearance.mjs or drop_seg.mjs + a shorter re-route.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { boardFrame, project } from "./lib/kproj.mjs";
import { netRules, readPads, readSegments, readVias, readZones, resolveNet } from "./lib/board_items.mjs";

const P0 = project();
const argv = process.argv.slice(2);
const opt = (n, d) => (argv.includes(n) ? argv[argv.indexOf(n) + 1] : d);
const PROBE = argv[0] === "--probe";
const pos = argv.filter((a, i) => !a.startsWith("--") && !(i > 0 && argv[i - 1].startsWith("--") && !["--fresh", "--single-layer", "--inner-vias", "--pierce", "--probe"].includes(argv[i - 1])));
const [netArg, x1, y1, l1, x2, y2, l2] = PROBE ? [argv[1], 0, 0, "F.Cu", 0, 0, "F.Cu"] : pos;
if (!netArg) {
  console.error("usage: route_net.mjs --project P <net> x1 y1 F.Cu|B.Cu x2 y2 F.Cu|B.Cu [--width W] [--fresh] ... (see header)");
  process.exit(2);
}
const board = readFileSync(P0.pcb, "utf8");
const F = boardFrame(board);
const NET = resolveNet(board, netArg);
const R = netRules(NET);
const [viaD] = String(opt("--via", `${R.via_diameter}/${R.via_drill}`)).split("/").map(Number);
const WIDTH = +opt("--width", R.track_width), CLR = +opt("--clearance", R.clearance), VIA_R = viaD / 2, RES = +opt("--grid", 0.1);
const EDGE_CLR = R.rules.min_copper_edge_clearance ?? 0.3;
const EDGE = +opt("--edge", +(EDGE_CLR + WIDTH / 2 + 0.05).toFixed(3)), EDGE_V = Math.max(EDGE, EDGE_CLR + VIA_R);
const W = F.w, H = F.h;
const LAYERS = ["F.Cu", "B.Cu"];
const NX = Math.round(W / RES) + 1, NY = Math.round(H / RES) + 1;

// ---- read the board -------------------------------------------------------------------------------------------------
const pads = readPads(board, F);
const dump = join(P0.build, "pads.json");
if (existsSync(dump) && !PROBE) {
  const off = JSON.parse(readFileSync(dump, "utf8")).filter((c) => !pads.some((p) => p.ref === c.ref && p.pad === c.pad && Math.hypot(p.x - c.x, p.y - c.y) < 0.02));
  if (off.length) console.error(`warning: ${off.length} pad(s) not where build/pads.json has them (${off.slice(0, 4).map((c) => `${c.ref}.${c.pad}`).join(" ")}): stale dump or a transform bug`);
}
const segs = readSegments(board, F);
const vias = readVias(board, F);
const zones = readZones(board, F).filter((z) => z.keepout || z.priority >= 1);

// ---- obstacle maps ----------------------------------------------------------------------------------------------------
// blockT[l]: a track centre may not be here on layer l.  blockV: a via centre may not be here (any layer).
const blockT = LAYERS.map(() => new Uint8Array(NX * NY));
const blockV = new Uint8Array(NX * NY);
const idx = (ix, iy) => iy * NX + ix;
function fillRect(map, x0, x1, y0, y1) {
  for (let iy = Math.max(0, Math.ceil(y0 / RES)); iy <= Math.min(NY - 1, Math.floor(y1 / RES)); iy++)
    for (let ix = Math.max(0, Math.ceil(x0 / RES)); ix <= Math.min(NX - 1, Math.floor(x1 / RES)); ix++) map[idx(ix, iy)] = 1;
}
function fillCapsule(map, a, r) {
  const x0 = Math.min(a.x1, a.x2) - r, x1 = Math.max(a.x1, a.x2) + r, y0 = Math.min(a.y1, a.y2) - r, y1 = Math.max(a.y1, a.y2) + r;
  const dx = a.x2 - a.x1, dy = a.y2 - a.y1, l2 = dx * dx + dy * dy;
  for (let iy = Math.max(0, Math.ceil(y0 / RES)); iy <= Math.min(NY - 1, Math.floor(y1 / RES)); iy++)
    for (let ix = Math.max(0, Math.ceil(x0 / RES)); ix <= Math.min(NX - 1, Math.floor(x1 / RES)); ix++) {
      const px = ix * RES, py = iy * RES;
      const t = l2 ? Math.max(0, Math.min(1, ((px - a.x1) * dx + (py - a.y1) * dy) / l2)) : 0;
      if (Math.hypot(px - a.x1 - t * dx, py - a.y1 - t * dy) <= r) map[idx(ix, iy)] = 1;
    }
}
const inPoly = (x, y, poly) => {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
};
const T = WIDTH / 2 + CLR + 0.03, V = VIA_R + CLR + 0.03; // 0.03 mm margin for the grid and rounding
for (const p of pads) {
  if (p.net === NET) continue;
  for (const [li, l] of LAYERS.entries()) if (p.layers.includes(l)) fillRect(blockT[li], p.x - p.hw - T, p.x + p.hw + T, p.y - p.hh - T, p.y + p.hh + T);
  fillRect(blockV, p.x - p.hw - V, p.x + p.hw + V, p.y - p.hh - V, p.y + p.hh + V); // a via is on every layer
}
for (const p of pads) if (p.net === NET && !p.tht) fillRect(blockV, p.x - p.hw, p.x + p.hw, p.y - p.hh, p.y + p.hh); // no via in an own SMD pad
for (const s of segs) {
  if (s.net === NET) continue;
  const li = LAYERS.indexOf(s.layer);
  if (li >= 0) fillCapsule(blockT[li], s, s.w / 2 + T);
  fillCapsule(blockV, s, s.w / 2 + V); // includes inner-layer tracks
}
for (const v of vias) {
  if (v.net === NET) continue;
  const c = { x1: v.x, y1: v.y, x2: v.x, y2: v.y };
  for (const m of blockT) fillCapsule(m, c, v.r + T);
  fillCapsule(blockV, c, v.r + V);
}
for (const z of zones) {
  if (z.net === NET && !z.keepout) continue;
  if (!z.poly.length) continue;
  const xs = z.poly.map((q) => q[0]), ys = z.poly.map((q) => q[1]);
  const g = z.keepout ? 0.1 : T;
  for (let iy = Math.max(0, Math.floor((Math.min(...ys) - g) / RES)); iy <= Math.min(NY - 1, Math.ceil((Math.max(...ys) + g) / RES)); iy++)
    for (let ix = Math.max(0, Math.floor((Math.min(...xs) - g) / RES)); ix <= Math.min(NX - 1, Math.ceil((Math.max(...xs) + g) / RES)); ix++) {
      const x = ix * RES, y = iy * RES;
      // inside the outline, or within the clearance of it (sampled on a ring)
      const hit = inPoly(x, y, z.poly) || [0, 45, 90, 135, 180, 225, 270, 315].some((a) => inPoly(x + g * Math.cos((a * Math.PI) / 180), y + g * Math.sin((a * Math.PI) / 180), z.poly));
      if (!hit) continue;
      for (const [li, l] of LAYERS.entries()) if (z.keepout || z.layers.includes(l)) blockT[li][idx(ix, iy)] = 1;
      // a via would pierce the power pour, also the ones on the inner layers (--inner-vias allows those)
      if (z.keepout || (!argv.includes("--pierce") && (!argv.includes("--inner-vias") || z.layers.some((l) => LAYERS.includes(l))))) blockV[idx(ix, iy)] = 1;
    }
}
for (const a of [process.env.ROUTE_AVOID, opt("--avoid", "")].join(";").split(";").filter(Boolean)) {
  const [ax0, ay0, ax1, ay1, layer] = a.split(",");
  const li = LAYERS.indexOf(layer);
  if (li >= 0) fillRect(blockT[li], +ax0, +ax1, +ay0, +ay1);
  fillRect(blockV, +ax0, +ax1, +ay0, +ay1);
}
for (const [m, e] of [...blockT.map((m) => [m, EDGE]), [blockV, EDGE_V]]) {
  fillRect(m, -1, e, -1, H + 1);
  fillRect(m, W - e, W + 1, -1, H + 1);
  fillRect(m, -1, W + 1, -1, e);
  fillRect(m, -1, W + 1, H - e, H + 1);
}

if (argv.includes("--why")) {
  for (const s of opt("--why", "").split(";").filter(Boolean)) {
    const [x, y] = s.split(",").map(Number);
    const k = idx(Math.round(x / RES), Math.round(y / RES));
    const why = [];
    for (const p of pads) if (p.net !== NET && Math.abs(x - p.x) <= p.hw + V && Math.abs(y - p.y) <= p.hh + V) why.push(`pad ${p.ref}.${p.pad} ${p.net}`);
    for (const sg of segs)
      if (sg.net !== NET) {
        const dx = sg.x2 - sg.x1, dy = sg.y2 - sg.y1, l2 = dx * dx + dy * dy;
        const tt = l2 ? Math.max(0, Math.min(1, ((x - sg.x1) * dx + (y - sg.y1) * dy) / l2)) : 0;
        const d = Math.hypot(x - sg.x1 - tt * dx, y - sg.y1 - tt * dy);
        if (d <= sg.w / 2 + V) why.push(`seg ${sg.net} ${sg.layer} d=${d.toFixed(2)}`);
      }
    for (const v of vias) if (v.net !== NET && Math.hypot(x - v.x, y - v.y) <= v.r + V) why.push(`via ${v.net} (${v.x.toFixed(2)},${v.y.toFixed(2)})`);
    for (const z of zones) if ((z.net !== NET || z.keepout) && inPoly(x, y, z.poly)) why.push(z.keepout ? `keep-out "${z.name}" ${z.layers.join("+")}` : `zone ${z.net} ${z.layers.join("+")}`);
    if (x < EDGE_V || y < EDGE_V || x > W - EDGE_V || y > H - EDGE_V) why.push("board edge");
    console.log(`(${x},${y}) track F:${blockT[0][k]} B:${blockT[1][k]} via:${blockV[k]}  ${why.slice(0, 6).join(", ")}`);
  }
  process.exit(0);
}
if (PROBE) {
  const okPts = (argv[2] || "").split(";").filter(Boolean).map((s) => s.split(",").map(Number)).filter(([x, y]) => x > EDGE_V && y > EDGE_V && x < W - EDGE_V && y < H - EDGE_V && !blockV[idx(Math.round(x / RES), Math.round(y / RES))]);
  console.log(JSON.stringify(okPts));
  process.exit(0);
}
// ---- A* -------------------------------------------------------------------------------------------------------------
const start = { ix: Math.round(x1 / RES), iy: Math.round(y1 / RES), l: LAYERS.indexOf(l1) };
const goal = { ix: Math.round(x2 / RES), iy: Math.round(y2 / RES), l: LAYERS.indexOf(l2) };
if (start.l < 0 || goal.l < 0) throw new Error("layers must be F.Cu or B.Cu");
// The end points sit on own-net copper (a pad or a track end): free a small disc around them.
for (const e of [start, goal])
  for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) if (dx * dx + dy * dy <= 16 && e.ix + dx >= 0 && e.ix + dx < NX && e.iy + dy >= 0 && e.iy + dy < NY) blockT[e.l][idx(e.ix + dx, e.iy + dy)] = 0;
const VIA_COST = +opt("--via-cost", 25), key = (ix, iy, l) => (l * NY + iy) * NX + ix;
// Float64 and a closed set (see the header).
const gScore = new Float64Array(NX * NY * 2).fill(Infinity), from = new Int32Array(NX * NY * 2).fill(-1), closed = new Uint8Array(NX * NY * 2);
const heap = [];
const push = (f, k) => {
  heap.push([f, k]);
  for (let i = heap.length - 1; i > 0; ) {
    const p = (i - 1) >> 1;
    if (heap[p][0] <= heap[i][0]) break;
    [heap[p], heap[i]] = [heap[i], heap[p]];
    i = p;
  }
};
const pop = () => {
  const top = heap[0], last = heap.pop();
  if (heap.length) {
    heap[0] = last;
    for (let i = 0; ; ) {
      let s = i;
      const a = 2 * i + 1, b = a + 1;
      if (a < heap.length && heap[a][0] < heap[s][0]) s = a;
      if (b < heap.length && heap[b][0] < heap[s][0]) s = b;
      if (s === i) break;
      [heap[s], heap[i]] = [heap[i], heap[s]];
      i = s;
    }
  }
  return top;
};
const hDist = (ix, iy, l) => Math.hypot(ix - goal.ix, iy - goal.iy) + (l === goal.l ? 0 : VIA_COST);
const sk = key(start.ix, start.iy, start.l), gk = key(goal.ix, goal.iy, goal.l);
gScore[sk] = 0;
push(hDist(start.ix, start.iy, start.l), sk);
const DIRS = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, 1.4142], [1, -1, 1.4142], [-1, 1, 1.4142], [-1, -1, 1.4142]];
let found = false;
while (heap.length) {
  const [, k] = pop();
  if (closed[k]) continue;
  closed[k] = 1;
  if (k === gk) {
    found = true;
    break;
  }
  const l = Math.floor(k / (NX * NY)), rem = k % (NX * NY), iy = Math.floor(rem / NX), ix = rem % NX, g = gScore[k];
  for (const [dx, dy, c] of DIRS) {
    const jx = ix + dx, jy = iy + dy;
    if (jx < 0 || jy < 0 || jx >= NX || jy >= NY || blockT[l][idx(jx, jy)]) continue;
    const nk = key(jx, jy, l);
    if (!closed[nk] && g + c < gScore[nk] - 1e-9) (gScore[nk] = g + c), (from[nk] = k), push(g + c + hDist(jx, jy, l), nk);
  }
  const ol = 1 - l;
  if (!argv.includes("--single-layer") && !blockV[idx(ix, iy)] && !blockT[ol][idx(ix, iy)]) {
    const nk = key(ix, iy, ol);
    if (!closed[nk] && g + VIA_COST < gScore[nk] - 1e-9) (gScore[nk] = g + VIA_COST), (from[nk] = k), push(g + VIA_COST + hDist(ix, iy, ol), nk);
  }
}
if (!found) {
  console.log(`NO PATH for ${NET} (${x1},${y1}) ${l1} -> (${x2},${y2}) ${l2}`);
  process.exit(1);
}
// ---- path -> segments and vias ---------------------------------------------------------------------------------------
const path = [];
for (let k = gk; k !== -1; k = from[k]) {
  const l = Math.floor(k / (NX * NY)), rem = k % (NX * NY);
  path.push({ x: +((rem % NX) * RES).toFixed(3), y: +(Math.floor(rem / NX) * RES).toFixed(3), l });
}
path.reverse();
path[0] = { ...path[0], x: +x1, y: +y1 };
path[path.length - 1] = { ...path[path.length - 1], x: +x2, y: +y2 };
const calls = [];
const P = (p) => ({ x: +(p.x + F.ox).toFixed(3), y: +(p.y + F.oy).toFixed(3), unit: "mm" });
let a = 0, len = 0, nv = 0;
for (let i = 1; i <= path.length; i++) {
  const end = i === path.length, layerChange = !end && path[i].l !== path[i - 1].l;
  const turn = !end && !layerChange && i - 1 > a && (path[i].x - path[i - 1].x) * (path[i - 1].y - path[a].y) - (path[i].y - path[i - 1].y) * (path[i - 1].x - path[a].x) !== 0 && Math.abs((path[i].x - path[i - 1].x) * (path[i - 1].y - path[i - 2].y) - (path[i].y - path[i - 1].y) * (path[i - 1].x - path[i - 2].x)) > 1e-9;
  if (end || layerChange || turn) {
    if (i - 1 > a) {
      calls.push({ name: "route_trace", arguments: { start: P(path[a]), end: P(path[i - 1]), layer: LAYERS[path[a].l], width: WIDTH, net: NET } });
      len += Math.hypot(path[i - 1].x - path[a].x, path[i - 1].y - path[a].y);
    }
    if (layerChange) (calls.push({ name: "add_via", arguments: { position: P(path[i - 1]), net: NET } }), nv++, (a = i));
    else a = i - 1;
  }
}
const file = opt("--out", join(P0.build, "calls", "75_manual.json"));
mkdirSync(dirname(file), { recursive: true });
const prev = !argv.includes("--fresh") && existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : [];
writeFileSync(file, JSON.stringify([...prev, ...calls], null, 0));
console.log(`${NET}: ${len.toFixed(1)} mm, ${nv} via(s), ${calls.length} calls (file now has ${prev.length + calls.length})`);
