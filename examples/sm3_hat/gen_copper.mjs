// NOVA SM3 hat - power copper as data, two copper layers: net classes, copper zones, the vias and stubs of the
// polymer capacitors. Writes calls/60_copper.json (KiCad MCP calls). Run after the placement is on the board.
//   node pads.mjs && node gen_copper.mjs && node mcp.mjs batch calls/60_copper.json --quiet
//
// Owner 2026-11-26: two layers, wider copper for the 12 V and 6.8 V supplies.
//   F.Cu  GND everywhere (and the twelve SIG stubs, drawn here so the header rows can be a keep-out for the router)
//   B.Cu  RAIL_IN column (screw terminal -> both fuses' RAIL_IN poles); per rail VSx_F (fuse -> shunt), VSERVO
//         (shunt -> polymer chips -> the six headers' V+ pins); GND everywhere else, including the strip
//         along the rear edge that joins the headers' GND pins to the terminal's GND pin
// Classes: Servo6V8 2.0 mm, Bat12V 1.0 mm, Power 0.5 mm, default 0.2 mm (signals). Clearance 0.2 mm in every class:
// the INA226 sense pins (0.5 mm pitch) are 0.2 mm apart. The power pours keep 0.3 mm (zone clearance).
// Board frame: origin front-left; KiCad sheet = board + (100, 100).
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const pads = JSON.parse(readFileSync(join(here, "..", "build", "pads.json"), "utf8"));
const OX = 100, OY = 100;
const N = (n) => "/" + n; // board net names carry the root sheet path
const pt = ([x, y]) => ({ x: +(x + OX).toFixed(3), y: +(y + OY).toFixed(3) });
const calls = [];
const zone = (layer, net, poly, priority, padConnection = "solid") =>
  calls.push({ name: "add_copper_pour", arguments: { layer, net: N(net), outline: poly.map(pt), priority, padConnection, clearance: 0.3, minWidth: 0.25 } });

const SERVO = ["RAIL_IN", "VSL_F", "VSERVO_L", "VSR_F", "VSERVO_R"];
const BAT = ["BAT_RAW", "BAT_IN", "VBAT_P", "VBAT", "VBAT_LOGIC"];
const POWER = ["+5V", "+5V_BUCK", "+5V_AUX", "+3V3", "BUCK_SW", "GND"];
calls.push({ name: "create_netclass", arguments: { name: "Servo6V8", traceWidth: 2.0, clearance: 0.2, viaDiameter: 0.6, viaDrill: 0.3, nets: SERVO.map(N) } });
calls.push({ name: "create_netclass", arguments: { name: "Bat12V", traceWidth: 1.0, clearance: 0.2, viaDiameter: 0.8, viaDrill: 0.4, nets: BAT.map(N) } });
calls.push({ name: "create_netclass", arguments: { name: "Power", traceWidth: 0.5, clearance: 0.2, viaDiameter: 0.8, viaDrill: 0.4, nets: POWER.map(N) } });

// ---- RAIL_IN column on B.Cu: +6V8 wire pad (47.25, 50.0) up to the fuse poles at x 44.0 / 51.0 ------------------------
// 9.8 mm of 2 oz copper: about 0.5 mOhm, 0.45 W at 30 A. F.Cu stays free here, so signals can cross the middle of the
// board and the F.Cu GND pour is one piece from left to right (a column on both layers split the board in two).
const RAIL_IN = [[42.5, 33.7], [52.5, 33.7], [52.5, 53.3], [42.5, 53.3]]; // to the +6V8 wire pad (2026-11-28); the GND pad sits on the rear GND bus below
zone("B.Cu", "RAIL_IN", RAIL_IN, 2);

// ---- per-rail chain on B.Cu ------------------------------------------------------------------------------------------
// rail L runs leftwards from F2 (pole 2 at x 34.08), rail R rightwards from F3 (pole 2 at 60.92)
zone("B.Cu", "VSL_F", [[35.84, 33.7], [32.44, 33.7], [32.44, 44.5], [35.09, 44.5], [35.09, 40.4], [35.84, 40.4]], 2);
zone("B.Cu", "VSERVO_L", [[17.4, 40.6], [19.4, 40.6], [19.4, 40.3], [30.24, 40.3], [30.24, 46.6], [41.9, 46.6], [41.9, 56.6], [14.6, 56.6], [14.6, 46.6], [17.4, 46.6]], 2);
zone("B.Cu", "VSR_F", [[59.16, 33.7], [62.56, 33.7], [62.56, 44.5], [59.91, 44.5], [59.91, 40.4], [59.16, 40.4]], 2);
zone("B.Cu", "VSERVO_R", [[64.76, 40.3], [75.2, 40.3], [75.2, 40.6], [76.6, 40.6], [76.6, 46.6], [79.7, 46.6], [79.7, 56.6], [53.1, 56.6], [53.1, 46.6], [64.76, 46.6]], 2);

// ---- battery chain on F.Cu (left edge, see gen_placement.mjs): about 18 A peak when the 6.8 V buck runs from J12 ------
zone("F.Cu", "BAT_RAW", [[6.2, 8.7], [10.8, 8.7], [10.8, 16.7], [11.8, 16.7], [11.8, 21.3], [5.2, 21.3], [5.2, 16.7], [6.2, 16.7]], 2); // J10.2 - J11.2
zone("F.Cu", "BAT_IN", [[5.2, 22.7], [11.8, 22.7], [11.8, 28.7], [7.3, 28.7], [7.3, 27.5], [4.3, 27.5], [4.3, 28.9], [1.3, 28.9], [1.3, 25.8], [5.2, 25.8]], 2); // J11.1, D1, Q1 sources
zone("F.Cu", "VBAT_P", [[6.0, 29.3], [11.0, 29.3], [11.0, 37.0], [6.0, 37.0]], 2); // Q1 drain - R1.1
zone("F.Cu", "VBAT", [[1.0, 37.9], [6.5, 37.9], [6.5, 41.0], [11.9, 41.0], [11.9, 43.7], [13.3, 43.7], [13.3, 46.0], [16.0, 46.0], [16.0, 50.3], [7.35, 50.3], [7.35, 43.7], [6.5, 43.7], [6.5, 43.4], [1.0, 43.4]], 2); // R1.2 - J12.2, F1 pad 1, C14 / C15 / TP4 (2026-11-27)
// the minus pads of J10 and J12 carry the same current: four vias each to the B.Cu GND pour
for (const [x, y] of [[1.5, 10.5], [3.5, 10.5], [1.5, 13.5], [3.5, 13.5], [4.0, 45.5], [6.0, 45.5], [4.0, 48.5], [6.0, 48.5]])
  calls.push({ name: "add_via", arguments: { position: { ...pt([x, y]), unit: "mm" }, net: N("GND") } });

// ---- GND pours fill what is left on both layers ----------------------------------------------------------------------
const BOARD = [[0.3, 0.3], [94.7, 0.3], [94.7, 59.7], [0.3, 59.7]];
zone("F.Cu", "GND", BOARD, 0, "thermal");
zone("B.Cu", "GND", BOARD, 0, "thermal");

// ---- polymer chips: their GND pad (inside the VSERVO pour on B.Cu) gets two vias to the F.Cu GND strip at y 51.4,
// between the 47 k resistors and the header pins; the vias keep 0.72 mm from every servo signal column --------------------
const VIA_Y = 51.4;
const columns = pads.filter((p) => /^J(2\d|3[01])$/.test(p.ref) && p.pad === "1").map((p) => p.x);
const freeX = (x) => columns.every((c) => Math.abs(c - x) >= 0.72) && !(x > 41.9 && x < 53.1);
let nVia = 0;
for (const p of pads.filter((q) => /^C\d+$/.test(q.ref) && q.layer === "B.Cu" && Math.abs(q.y - 49.0) < 0.01 && q.net === "/GND")) {
  const xs = [0, -0.9, 0.9, -1.4, 1.4, -1.9, 1.9].map((d) => +(p.x + d).toFixed(3)).filter(freeX).slice(0, 2);
  if (xs.length < 2) throw new Error(`no room for two vias under ${p.ref}`);
  for (const x of xs) (calls.push({ name: "add_via", arguments: { position: { ...pt([x, VIA_Y]), unit: "mm" }, net: N("GND") } }), nVia++);
  const route = (a, b) => calls.push({ name: "route_trace", arguments: { start: { ...pt(a), unit: "mm" }, end: { ...pt(b), unit: "mm" }, layer: "B.Cu", width: 1.0, net: N("GND") } });
  route([p.x, 50.0], [p.x, VIA_Y]);
  if (xs[0] !== p.x) route([p.x, VIA_Y], [xs[0], VIA_Y]);
  route([xs[0], VIA_Y], [xs[1], VIA_Y]);
}
// ---- SIG stubs: 47 k pad 1 (x, 49.9) straight down to header pin 1 (x, 53.0) on F.Cu --------------------------------------
for (const h of pads.filter((q) => /^J(2\d|3[01])$/.test(q.ref) && q.pad === "1"))
  calls.push({ name: "route_trace", arguments: { start: { ...pt([h.x, 49.9]), unit: "mm" }, end: { ...pt([h.x, h.y]), unit: "mm" }, layer: "F.Cu", width: 0.3, net: h.net } });

calls.push({ name: "save_project", arguments: {} });
writeFileSync(join(here, "calls", "60_copper.json"), JSON.stringify(calls, null, 1));
console.log(`${calls.length} calls: ${calls.filter((c) => c.name === "add_copper_pour").length} zones, ${nVia} vias, ${columns.length} servo columns`);
