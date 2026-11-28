// Board-file readers shared by the self-routing scripts (route_net, stitch, tie_gnd, tie_pins, route_leftovers, ...):
// pads with their exact rectangles, tracks, vias and zones in the board frame, net names, net-class rules from the
// .kicad_pro, pour islands, DRC through kicad-cli, and applying MCP calls (bridge or straight into the file).
//
// Everything here reads the .kicad_pcb text directly, so it needs neither KiCad nor the MCP running. Positions are in
// the board frame of kproj.boardFrame() (mm from the top-left corner of Edge.Cuts); `toPage` converts back.
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { SEGMENT_RE, VIA_RE, boardFrame, kicadCli, project } from "./kproj.mjs";

const here = dirname(fileURLToPath(import.meta.url));
export const NUM = "(-?[\\d.]+)";

// The balanced s-expression starting at text[i] === "(" (strings with escaped quotes are skipped).
export function block(text, i) {
  let d = 0, j = i;
  do {
    const c = text[j++];
    if (c === "(") d++;
    else if (c === ")") d--;
    else if (c === '"') while (text[j++] !== '"') if (text[j - 1] === "\\") j++;
  } while (d > 0 && j < text.length);
  return text.slice(i, j);
}

export const inPoly = (x, y, poly) => {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
};
export const distSeg = (px, py, s) => {
  const dx = s.x2 - s.x1, dy = s.y2 - s.y1, l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, ((px - s.x1) * dx + (py - s.y1) * dy) / l2)) : 0;
  return Math.hypot(px - s.x1 - t * dx, py - s.y1 - t * dy);
};

// Old board files (KiCad <= 8) number their nets and keep a table "(net 3 "/GND")" at the top; KiCad 9+ write names.
export function netTable(text) {
  const t = new Map();
  for (const m of text.matchAll(/\n\t\(net (\d+) "([^"]*)"\)/g)) t.set(m[1], m[2]);
  return t;
}
export function netNames(text) {
  const s = new Set(netTable(text).values());
  for (const m of text.matchAll(/\(net (?:\d+ )?"([^"]*)"\)/g)) s.add(m[1]);
  s.delete("");
  return s;
}
// A net named on the command line: exactly as in the board, or without the sheet path ("GND" for "/GND").
export function resolveNet(text, arg) {
  const names = netNames(text);
  if (names.has(arg)) return arg;
  const bare = arg.replace(/^\//, "");
  for (const n of [`/${bare}`, bare]) if (names.has(n)) return n;
  const tail = [...names].filter((n) => n.split("/").pop() === bare);
  if (tail.length === 1) return tail[0];
  throw new Error(`net "${arg}" is not on the board${tail.length ? ` (ambiguous: ${tail.join(", ")})` : ""}`);
}

// Pads of every footprint with their copper rectangle (axis-aligned bounding box of the rotated pad).
//   {ref, pad, net, x, y, hw, hh, rmax, shape, fp (library id), type, tht, layers: copper layers it is on, fpLayer: "F.Cu" | "B.Cu"}
export function readPads(text, f = boardFrame(text), copper = ["F.Cu", "B.Cu"]) {
  const rot = (x, y, a) => {
    const t = (a * Math.PI) / 180;
    return [x * Math.cos(t) + y * Math.sin(t), -x * Math.sin(t) + y * Math.cos(t)];
  };
  const pads = [];
  for (const m of text.matchAll(/\n\t\(footprint "/g)) {
    const b = block(text, m.index + 2);
    const at = new RegExp(`\\n\\t\\t\\(at ${NUM} ${NUM}(?: ${NUM})?\\)`).exec(b);
    const fx = +at[1], fy = +at[2], fr = +(at[3] || 0);
    const ref = /\(property "Reference" "([^"]+)"/.exec(b)?.[1] || "?";
    const fp = /^\(footprint "([^"]*)"/.exec(b)?.[1] || "";
    const fpLayer = /\n\t\t\(layer "([^"]+)"\)/.exec(b)?.[1] || "F.Cu";
    for (const pm of b.matchAll(/\n\t\t\(pad "/g)) {
      const pb = block(b, pm.index + 3);
      const head = /^\(pad "([^"]*)" (\w+) (\w+)/.exec(pb);
      const pat = new RegExp(`\\(at ${NUM} ${NUM}(?: ${NUM})?\\)`).exec(pb);
      const size = new RegExp(`\\(size ${NUM} ${NUM}\\)`).exec(pb);
      const net = /\(net (?:\d+ )?"([^"]*)"\)/.exec(pb)?.[1] || "";
      const lay = /\(layers ([^)]*)\)/.exec(pb)?.[1] || "";
      const [dx, dy] = rot(+pat[1], +pat[2], fr);
      const ang = +(pat[3] || 0); // a pad's angle in the file already includes the footprint's rotation
      const t = (ang * Math.PI) / 180, sx = +size[1], sy = +size[2];
      const bw = Math.abs(sx * Math.cos(t)) + Math.abs(sy * Math.sin(t)), bh = Math.abs(sx * Math.sin(t)) + Math.abs(sy * Math.cos(t));
      const tht = head[2] !== "smd" && head[2] !== "connect";
      const layers = lay.includes("*.Cu") || tht ? [...copper] : copper.filter((l) => lay.includes(`"${l}"`));
      // rmax: the farthest copper from the centre (a circle or an oval reaches only half its long side)
      const rmax = head[3] === "circle" || head[3] === "oval" ? Math.max(sx, sy) / 2 : Math.hypot(sx, sy) / 2;
      pads.push({ ref, pad: head[1], num: head[1], net, x: fx + dx - f.ox, y: fy + dy - f.oy, hw: +(bw / 2).toFixed(4), hh: +(bh / 2).toFixed(4), rmax, shape: head[3], fp, type: head[2], tht, layers, fpLayer });
    }
  }
  return pads;
}

// Tracks and vias, also locked ones (SEGMENT_RE / VIA_RE tolerate "(locked yes)"; regexes that did not, missed locked
// tracks, and the router then routed straight through them and made shorts).
export function readSegments(text, f = boardFrame(text)) {
  const nt = netTable(text);
  return [...text.matchAll(SEGMENT_RE)].map((m) => ({ x1: m[1] - f.ox, y1: m[2] - f.oy, x2: m[3] - f.ox, y2: m[4] - f.oy, w: +m[5], layer: m[6], net: m[8] ?? nt.get(m[7]) ?? "" }));
}
export function readVias(text, f = boardFrame(text)) {
  const nt = netTable(text);
  return [...text.matchAll(VIA_RE)].map((m) => ({ x: m[1] - f.ox, y: m[2] - f.oy, r: m[3] / 2, drill: +m[4], layers: [...m[5].matchAll(/"([^"]+)"/g)].map((q) => q[1]), net: m[7] ?? nt.get(m[6]) ?? "" }));
}
// Zones: {net, name, layers, priority, keepout, poly (outline), filled: [{layer, poly}]}.
export function readZones(text, f = boardFrame(text)) {
  const nt = netTable(text);
  const zones = [];
  for (const m of text.matchAll(/\n\t\(zone\r?\n/g)) {
    const b = block(text, m.index + 2);
    const nm = /\n\t\t\(net (?:(\d+)|"([^"]*)")\)/.exec(b);
    const net = nm ? (nm[2] ?? nt.get(nm[1]) ?? "") : "";
    const layers = [...(/\n\t\t\(layers? ([^)]*)\)/.exec(b)?.[1] || "").matchAll(/"([^"]+)"/g)].map((q) => q[1]);
    const pts = (s) => [...s.matchAll(new RegExp(`\\(xy ${NUM} ${NUM}\\)`, "g"))].map((q) => [q[1] - f.ox, q[2] - f.oy]);
    const pi = b.indexOf("(polygon");
    const filled = [...b.matchAll(/\(filled_polygon/g)].map((q) => {
      const fb = block(b, q.index);
      return { layer: /\(layer "([^"]+)"\)/.exec(fb)?.[1], poly: pts(fb) };
    });
    zones.push({ net, name: /\(name "([^"]*)"\)/.exec(b)?.[1] || "", layers, priority: +(/\(priority (\d+)\)/.exec(b)?.[1] || 0), keepout: b.includes("(keepout"), poly: pi >= 0 ? pts(block(b, pi)) : [], filled });
  }
  return zones;
}

// Copper layers of the board, outer first ("F.Cu", "B.Cu", "In1.Cu", ...).
export function copperLayers(text) {
  const l = [...(/\(layers\s([\s\S]*?)\n\t\)/.exec(text)?.[1] || "").matchAll(/\(\d+ "([^"]+\.Cu)"/g)].map((m) => m[1]);
  return ["F.Cu", "B.Cu", ...l.filter((x) => x !== "F.Cu" && x !== "B.Cu")];
}

// Net-class rules of a net from the .kicad_pro: explicit assignments, then patterns (KiCad wildcards * and ?), then
// "Default". {class, clearance, track_width, via_diameter, via_drill} plus the board-wide rules as `rules`.
export function netRules(net) {
  const pro = JSON.parse(readFileSync(project().pro, "utf8"));
  const ns = pro.net_settings || {}, classes = ns.classes || [];
  const rules = pro.board?.design_settings?.rules || {};
  let cls = ns.netclass_assignments?.[net];
  if (Array.isArray(cls)) cls = cls[0];
  if (!cls)
    for (const p of ns.netclass_patterns || []) {
      const re = new RegExp("^" + p.pattern.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".") + "$");
      if (re.test(net)) {
        cls = p.netclass;
        break;
      }
    }
  const def = classes.find((c) => c.name === "Default") || {};
  const c = classes.find((k) => k.name === (cls || "Default")) || def;
  const v = (k, d) => c[k] ?? def[k] ?? d;
  return { class: c.name || "Default", clearance: v("clearance", 0.2), track_width: v("track_width", 0.2), via_diameter: v("via_diameter", 0.6), via_drill: v("via_drill", 0.3), rules };
}

// Pour islands of a net: filled polygons (on the given layers) that hold no via and no through-hole pad of the net.
// For each: {layer, pads: SMD pads of the net inside it, pts: interior points with >= `room` mm to the fill's edge,
// deepest first (candidates for a via)}. The fills are the ones saved in the file: refill first (runDrc(true)).
export function findIslands(text, net, { skipLayers = [], room = 0.42, f = boardFrame(text) } = {}) {
  const pads = readPads(text, f).filter((p) => p.net === net);
  const anchors = [...readVias(text, f).filter((v) => v.net === net).map((v) => [v.x, v.y]), ...pads.filter((p) => p.tht).map((p) => [p.x, p.y])];
  const edgeDist = (x, y, poly) => {
    let best = Infinity;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) best = Math.min(best, distSeg(x, y, { x1: poly[j][0], y1: poly[j][1], x2: poly[i][0], y2: poly[i][1] }));
    return best;
  };
  const out = [];
  for (const z of readZones(text, f)) {
    if (z.net !== net || z.keepout) continue;
    for (const { layer, poly } of z.filled) {
      if (skipLayers.includes(layer) || poly.length < 3) continue;
      const xs = poly.map((p) => p[0]), ys = poly.map((p) => p[1]);
      const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
      if (anchors.some(([x, y]) => x >= x0 && x <= x1 && y >= y0 && y <= y1 && inPoly(x, y, poly))) continue;
      const cand = [];
      let best = 0;
      const step = Math.max(0.1, Math.min(0.25, (x1 - x0) / 40, (y1 - y0) / 40) || 0.1);
      for (let y = y0; y <= y1; y += step)
        for (let x = x0; x <= x1; x += step) {
          if (!inPoly(x, y, poly)) continue;
          const d = edgeDist(x, y, poly);
          best = Math.max(best, d);
          if (d >= room) cand.push([+x.toFixed(2), +y.toFixed(2), d]);
        }
      const padsIn = pads.filter((p) => (p.layers.includes(layer) || p.tht) && inPoly(p.x, p.y, poly)).map((p) => `${p.ref}.${p.pad}`);
      out.push({ layer, centre: [+((x0 + x1) / 2).toFixed(2), +((y0 + y1) / 2).toFixed(2)], size: [+(x1 - x0).toFixed(2), +(y1 - y0).toFixed(2)], room: +best.toFixed(2), pads: padsIn, pts: cand.sort((a, b) => b[2] - a[2]).slice(0, 400).map(([x, y]) => [x, y]) });
    }
  }
  return out;
}

// DRC with kicad-cli into <project>/build/drc.json (refill = refill every zone and save the board first; the MCP's
// own refill can crash). Returns the parsed report; item positions in it are page coordinates.
export function runDrc(refill = false) {
  const p = project();
  mkdirSync(p.build, { recursive: true });
  const out = join(p.build, "drc.json");
  const args = ["pcb", "drc", "--format", "json", "--severity-all", "--units", "mm", "-o", out];
  if (refill) args.push("--refill-zones", "--save-board");
  try {
    execFileSync(kicadCli(), [...args, p.pcb], { stdio: "pipe" });
  } catch (e) {
    if (!existsSync(out)) throw e; // kicad-cli exits non-zero when it finds violations
  }
  return JSON.parse(readFileSync(out, "utf8"));
}

export const toPage = (f, x, y) => ({ x: +(x + f.ox).toFixed(3), y: +(y + f.oy).toFixed(3), unit: "mm" });

// Run a sibling script of this skill (the project travels in $KICAD_PROJECT, which project() set).
export const scriptsDir = join(here, "..");
export function runScript(script, args) {
  return execFileSync(process.execPath, [join(scriptsDir, script), ...args.map(String)], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64e6 });
}
export function tryScript(script, args) {
  try {
    return { ok: true, out: runScript(script, args) };
  } catch (e) {
    return { ok: false, out: (e.stdout || "") + (e.stderr || "") };
  }
}

// Apply MCP calls (route_trace / add_via / delete_trace ...). Through the MCP bridge (mcp_bridge.mjs, port
// $KICAD_BRIDGE_PORT or 8791): open_project, the calls, save_project, in one /batch request; returns the failed
// results. direct = true writes route_trace / add_via straight into the board file with apply_calls.mjs instead (no
// MCP; the board must not be open in KiCad's PCB editor; delete_trace is not supported that way).
export async function applyCalls(calls, { direct = false, file } = {}) {
  if (!calls.length) return [];
  if (direct) {
    if (calls.some((c) => c.name !== "route_trace" && c.name !== "add_via")) throw new Error("--direct applies only route_trace / add_via");
    file ??= join(project().build, "calls", "_direct.json");
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify(calls));
    runScript("apply_calls.mjs", [file]);
    return [];
  }
  const port = process.env.KICAD_BRIDGE_PORT || 8791;
  const full = [{ name: "open_project", arguments: { filename: project().pro.replaceAll("\\", "/") } }, ...calls, { name: "save_project", arguments: {} }];
  const res = await (await fetch(`http://127.0.0.1:${port}/batch`, { method: "POST", body: JSON.stringify(full) })).json();
  return res.filter((x) => !x.ok);
}

// The rule-area record (also used by add_keepout.mjs). pts = "(xy x y) (xy x y) ..." in page coordinates.
export function keepoutZone(layer, name, pts, eol = "\n") {
  return [
    "\t(zone",
    `\t\t(layers "${layer}")`,
    `\t\t(uuid "${randomUUID()}")`,
    `\t\t(name "${name}")`,
    "\t\t(hatch edge 0.5)",
    "\t\t(connect_pads",
    "\t\t\t(clearance 0)",
    "\t\t)",
    "\t\t(min_thickness 0.25)",
    "\t\t(keepout",
    "\t\t\t(tracks not_allowed)",
    "\t\t\t(vias not_allowed)",
    "\t\t\t(pads allowed)",
    "\t\t\t(copperpour allowed)",
    "\t\t\t(footprints allowed)",
    "\t\t)",
    "\t\t(placement",
    "\t\t\t(enabled no)",
    '\t\t\t(sheetname "")',
    "\t\t)",
    "\t\t(fill",
    "\t\t\t(thermal_gap 0.5)",
    "\t\t\t(thermal_bridge_width 0.5)",
    "\t\t)",
    "\t\t(polygon",
    "\t\t\t(pts",
    `\t\t\t\t${pts}`,
    "\t\t\t)",
    "\t\t)",
    "\t)",
  ].join(eol);
}
// Insert zone records before the first zone (KiCad keeps zones together), or before the board's closing ")".
export function insertZones(text, records, eol = "\n") {
  if (!records.length) return text;
  const i = text.search(/\r?\n\t\(zone\r?\n/);
  const at = i >= 0 ? i : text.lastIndexOf(")") - 1;
  return text.slice(0, at) + eol + records.join(eol) + text.slice(at);
}
