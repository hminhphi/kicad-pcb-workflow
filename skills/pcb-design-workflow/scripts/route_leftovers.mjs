// route_leftovers.mjs - routes the connections DRC still reports open, one at a time, with route_net.mjs (A* around
// pads, tracks, vias and power zones), applying each before the next so that later routes see earlier ones; DRC (with
// a zone refill) runs again after every route, so the list is always current.
//
//   node route_leftovers.mjs --project <dir|.kicad_pro> [--plane-net GND] [--gnd] [--only NET,NET] [--direct] [--dry]
//   node route_leftovers.mjs --project P --pads R39.2,D3.1    ties the given plane-net pads to the nearest via /
//                                                             through-hole pad of their net (for pour islands, which
//                                                             DRC reports without a usable position)
//
// Skipped: zone-to-zone items (pour islands: stitching vias / tie_gnd.mjs handle those) and, without --gnd, every item
// of the plane net (--plane-net, default GND: its pads normally reach the pour through a via, see tie_gnd.mjs).
// A zone end point has no useful position (DRC gives the zone's first corner), so it is replaced by the nearest pad of
// the net - for the plane net only a through-hole pad: an SMD pad may sit on a pour island of its own. A track end
// point (DRC gives some point on the track) is moved to the end of that segment nearest the other item.
// A connection that found no path is tried again after any other one went in. A through-hole end is tried on both
// layers. Up to 80 rounds.
// Applying: MCP bridge (project().pro, saved after each route) or --direct with apply_calls.mjs straight into the file
// (board closed in KiCad's PCB editor). --dry routes the first open connection, prints it, and moves on without
// applying (each later one sees the board as it was). DRC is kicad-cli (refill + save on every round: on --dry too,
// which therefore rewrites the board's fills).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { boardFrame, project } from "./lib/kproj.mjs";
import { applyCalls, distSeg, readPads, readSegments, readVias, resolveNet, runDrc, tryScript } from "./lib/board_items.mjs";

const P0 = project();
const argv = process.argv.slice(2);
const opt = (n, d) => (argv.includes(n) ? argv[argv.indexOf(n) + 1] : d);
const DIRECT = argv.includes("--direct"), DRY = argv.includes("--dry");
const callFile = join(P0.build, "calls", "_leftovers.json");
let board = readFileSync(P0.pcb, "utf8");
const F = boardFrame(board);
let PLANE = null;
try {
  PLANE = resolveNet(board, opt("--plane-net", "GND"));
} catch {}
const report = (bad) => bad.length && console.log("   MCP: " + bad.map((x) => x.text.slice(0, 160)).join(" | "));
const layerOf = (d) => (/on B\.Cu/.test(d) ? "B.Cu" : "F.Cu");
const item = (i) => ({ x: +(i.pos.x - F.ox).toFixed(3), y: +(i.pos.y - F.oy).toFixed(3), layer: layerOf(i.description), zone: /^Zone/.test(i.description), pth: /PTH pad/.test(i.description), d: i.description });
const only = argv.includes("--only") ? opt("--only", "").split(",").map((n) => resolveNet(board, n)) : null;
const route = (net, a, la, b, lb, extra = []) => tryScript("route_net.mjs", [net, a.x, a.y, la, b.x, b.y, lb, "--fresh", "--out", callFile, ...extra]);
const apply = async () => (DRY ? [] : applyCalls(JSON.parse(readFileSync(callFile, "utf8")), { direct: DIRECT, file: callFile }));

if (argv.includes("--pads")) {
  // Pads on a pour island: connect each to the nearest via or through-hole pad of its net, applying one at a time.
  for (const w of opt("--pads", "").split(",")) {
    board = readFileSync(P0.pcb, "utf8");
    const pads = readPads(board, F);
    const p = pads.find((q) => `${q.ref}.${q.pad}` === w);
    if (!p) throw new Error(`no pad ${w}`);
    const vias = readVias(board, F).filter((v) => v.net === p.net);
    const tht = pads.filter((q) => q.net === p.net && q.tht && q !== p);
    const targets = [...vias, ...tht].map((q) => ({ x: +q.x.toFixed(3), y: +q.y.toFixed(3), d: Math.hypot(q.x - p.x, q.y - p.y) })).filter((q) => q.d > 0.3).sort((a, b) => a.d - b.d).slice(0, 6);
    const la = p.fpLayer === "B.Cu" ? "B.Cu" : "F.Cu";
    let done = false;
    for (const tg of targets) {
      for (const lb of [la, la === "F.Cu" ? "B.Cu" : "F.Cu"]) {
        const r = route(p.net, { x: p.x.toFixed(3), y: p.y.toFixed(3) }, la, tg, lb, ["--inner-vias"]);
        if (!r.ok) continue;
        report(await apply());
        console.log(`${w} -> (${tg.x.toFixed(2)}, ${tg.y.toFixed(2)}) ${lb}: ${r.out.trim().split("\n").pop()}${DRY ? " (dry)" : ""}`);
        done = true;
        break;
      }
      if (done) break;
    }
    if (!done) console.log(`${w}: NO PATH to any of ${targets.length} nearby ${p.net} points`);
  }
  process.exit(0);
}

const failed = new Set();
let progress = false; // a connection that found no path is tried again after any other one went in
for (let round = 0; round < 80; round++) {
  const rep = runDrc(true);
  const todo = (rep.unconnected_items || [])
    .map((u) => ({ net: (/\[([^\]]+)\]/.exec(u.items[0].description) || [])[1], a: item(u.items[0]), b: item(u.items[1]) }))
    .filter((u) => !(u.a.zone && u.b.zone) && (argv.includes("--gnd") || u.net !== PLANE))
    .filter((u) => !only || only.includes(u.net))
    .filter((u) => !failed.has(`${u.net}|${u.a.x},${u.a.y}|${u.b.x},${u.b.y}`));
  if (!todo.length) {
    if (failed.size && progress) {
      failed.clear();
      progress = false;
      continue;
    }
    console.log(`nothing left to route (${(rep.unconnected_items || []).length} open items remain, pour islands or skipped)`);
    break;
  }
  const u = todo[0];
  const key = `${u.net}|${u.a.x},${u.a.y}|${u.b.x},${u.b.y}`;
  board = readFileSync(P0.pcb, "utf8");
  const pads = readPads(board, F).filter((p) => p.net === u.net);
  const fix = (e, other) => {
    if (!e.zone) return e;
    const c = pads.filter((p) => Math.hypot(p.x - other.x, p.y - other.y) > 0.5 && (u.net !== PLANE || p.tht)).sort((p, q) => Math.hypot(p.x - other.x, p.y - other.y) - Math.hypot(q.x - other.x, q.y - other.y))[0];
    return c ? { x: +c.x.toFixed(3), y: +c.y.toFixed(3), layer: c.fpLayer === "B.Cu" ? "B.Cu" : e.layer, zone: false, pth: c.tht, d: `${c.ref}.${c.pad}` } : e;
  };
  // A track end point: DRC gives some point on the track, not its open end; take the end of the segment under that
  // point that lies nearest the other item (route_net attaches there).
  const segs = readSegments(board, F).filter((s) => s.net === u.net);
  const snap = (e, other) => {
    if (!/^Track/.test(e.d)) return e;
    const s = segs.filter((q) => q.layer === e.layer && distSeg(e.x, e.y, q) <= q.w / 2 + 0.01)[0];
    if (!s) return e;
    const [x, y] = [[s.x1, s.y1], [s.x2, s.y2]].sort((p, q) => Math.hypot(p[0] - other.x, p[1] - other.y) - Math.hypot(q[0] - other.x, q[1] - other.y))[0];
    return { ...e, x: +x.toFixed(3), y: +y.toFixed(3) };
  };
  const a = snap(fix(u.a, u.b), u.b), b = snap(fix(u.b, u.a), u.a);
  const pairs = [[a.layer, b.layer]];
  if (a.pth) pairs.push([a.layer === "F.Cu" ? "B.Cu" : "F.Cu", b.layer]);
  if (b.pth) pairs.push([a.layer, b.layer === "F.Cu" ? "B.Cu" : "F.Cu"]);
  let done = false;
  for (const [la, lb] of pairs) {
    const r = route(u.net, a, la, b, lb);
    console.log(`${u.net}: ${a.d.slice(0, 26)} (${a.x},${a.y}) ${la} -> ${b.d.slice(0, 26)} (${b.x},${b.y}) ${lb}: ${r.out.trim().split("\n").pop()}`);
    if (!r.ok) continue;
    if (DRY) {
      done = true;
      failed.add(key); // not applied: do not pick it again
      break;
    }
    report(await apply());
    done = true;
    progress = true;
    break;
  }
  if (!done) failed.add(key);
}
if (failed.size) console.log(`${DRY ? "seen (dry) or not routed" : "not routed"}: ${[...failed].join("  ")}`);
