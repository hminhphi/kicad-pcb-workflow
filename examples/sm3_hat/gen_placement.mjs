// NOVA SM3 hat - footprint placement as data, for the 95 x 60 mm bay.
// Reads build/design.json (from gen_schematic.mjs), checks the placement for courtyard overlaps itself, and
// writes calls/40_place.json (KiCad MCP batch_move_components).
//   node gen_placement.mjs            exit code 1 if something overlaps or leaves the board
// Board frame: x to the robot's right, y to the rear, origin at the front-left corner, seen from above.
// KiCad sheet position = board position + (100, 100) mm.
//
// Floor plan (owner 2026-11-26: bay 95 x 60, DevKit may lie across, small parts allowed under DevKit and IMU, one
// expansion row beside the DevKit; owner 2026-11-27: DevKit to the front-right corner, antenna at the right edge, buck
// module beside the battery pads, IMU under the DevKit):
//   y  0..34   DevKit across x 31..88 on J1 (front) / J3 (rear), turned 180 deg: pin 1 and the antenna at the right,
//              USB at the left; J2 = expansion row in front of J1. Under it: the IMU (right, under the ESP32 module, its
//              header beside J1), the logic supply and the not-populated fallback buck (left, under the USB end)
//   x  0..31   front-left: battery solder pads (J10), main switch pads (J11), the buck module, J15 (5 V aux)
//   x  0..17   left edge further back: the battery input parts; rail L LED and test point behind
//   x 76..95   right, behind the DevKit: UART passives, the UART / I2C connectors, rail R LED
// Two copper layers (owner 2026-11-26), so the 6.8 V current runs on the outer layers, symmetric about the middle:
//   x 42..53   6.8 V wire pads J13 at the rear edge (GND at the edge, +6V8 in front), RAIL_IN column up to the fuses
//   y 33..41   F2 (rail L, turned 180 deg) and F3 (rail R) with their RAIL_IN poles facing the column
//              (the servo-enable P-FETs and their bypass links were removed on 2026-11-26)
//   bottom     rail L chain runs leftwards from F2 (fuse -> shunt -> VSERVO_L), rail R rightwards; each
//              rail's VSERVO pour then spreads under its six headers
//   y 44..51   per servo, in line with its header: 1 k (vertical), 47 k (horizontal, GND pad beside the column)
//   y 51..60   servo headers along the rear edge: FL RL at the left (x 20..38), FR RR at the right (x 57..75),
//              ground pin at the edge
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const design = JSON.parse(readFileSync(join(here, "..", "build", "design.json"), "utf8"));
const W = 95, H = 60, OX = 100, OY = 100;

// Courtyard boxes at rotation 0, relative to the footprint anchor: [xmin, xmax, ymin, ymax] (tools/fp_sizes.py).
const CY = {
  R_0805_2012Metric: [-1.68, 1.68, -0.95, 0.95], C_0805_2012Metric: [-1.7, 1.7, -0.98, 0.98], C_1206_3216Metric: [-2.3, 2.3, -1.15, 1.15],
  LED_0805_2012Metric: [-1.68, 1.68, -0.95, 0.95], "CP_EIA-7343-31_Kemet-D": [-4.41, 4.41, -2.4, 2.4], "CP_EIA-7343-43_Kemet-X": [-4.41, 4.41, -2.4, 2.4],
  R_2512_6332Metric: [-3.83, 3.83, -1.93, 1.93], D_SMA: [-3.5, 3.5, -1.75, 1.75], D_SMB: [-3.65, 3.65, -2.25, 2.25],
  "SOT-23": [-1.93, 1.93, -1.7, 1.7], "SOT-23-6": [-2.05, 2.05, -1.7, 1.7], "TSOT-23-6": [-2.05, 2.05, -1.7, 1.7], "SOT-323_SC-70": [-1.45, 1.45, -1.1, 1.1],
  "TDSON-8-1": [-3.58, 3.58, -2.83, 2.83], "AO_DFN-8-1EP_5.55x5.2mm_P1.27mm_EP4.12x4.6mm": [-3.33, 3.33, -2.85, 2.85],
  "TSSOP-10_3x3mm_P0.5mm": [-3.13, 3.13, -1.75, 1.75], "TSSOP-14_4.4x5mm_P0.65mm": [-3.85, 3.85, -2.75, 2.75],
  Fuse_1206_3216Metric: [-2.28, 2.28, -1.13, 1.13], Fuse_1812_4532Metric: [-2.95, 2.95, -1.95, 1.95], "L_Taiyo-Yuden_NR-50xx": [-2.8, 2.8, -2.75, 2.75],
  Fuseholder_Blade_Mini_Keystone_3568: [-3.29, 13.21, -1.92, 5.32],
  "AMASS_XT60PW-M_1x02_P7.20mm_Horizontal": [-4.65, 11.85, -16.85, 2.55],
  "AMASS_XT30PW-M_1x02_P2.50mm_Horizontal": [-9.65, 4.65, -13.6, 2.25],
  "AMASS_XT30PW-F_1x02_P2.50mm_Horizontal": [-4.65, 9.65, -14.55, 2.25],
  "PinSocket_1x22_P2.54mm_Vertical": [-1.77, 1.77, -1.77, 55.11], "PinHeader_1x22_P2.54mm_Vertical": [-1.77, 1.77, -1.78, 55.12],
  "PinHeader_1x10_P2.54mm_Vertical": [-1.77, 1.77, -1.77, 24.63], "PinHeader_1x04_P2.54mm_Vertical": [-1.77, 1.77, -1.77, 9.39],
  "PinHeader_1x03_P2.54mm_Vertical": [-1.77, 1.77, -1.77, 6.85], "PinHeader_1x02_P2.54mm_Vertical": [-1.77, 1.77, -1.77, 4.32],
  "JST_GH_BM04B-GHS-TBT_1x04-1MP_P1.25mm_Vertical": [-4.73, 4.73, -3.3, 3.3],
  "SolderJumper-2_P1.3mm_Bridged_RoundedPad1.0x1.5mm": [-1.65, 1.65, -1.25, 1.25], "SolderJumper-3_P1.3mm_Bridged12_Pad1.0x1.5mm": [-2.3, 2.3, -1.25, 1.25],
  "TestPoint_Pad_D1.5mm": [-1.25, 1.25, -1.25, 1.25], "MountingHole_3.2mm_M3": [-3.45, 3.45, -3.45, 3.45],
  "BuckModule_22.2x17_8pad": [-11.35, 11.35, -8.75, 8.75], WireLink_P6mm: [-5.1, 5.1, -2.4, 2.4], SolderPads_2x_4x6mm: [-5.3, 5.3, -3.3, 3.3],
  "TerminalBlock_Phoenix_MKDS-1,5-2-5.08_1x02_P5.08mm_Horizontal": [-3.04, 8.13, -5.71, 5.1],
  "WirePads_2x_THT_D2.3mm_Stacked": [-3.5, 3.5, -9.95, 2.35],
};
// Through-hole pads (they also occupy the bottom side): [x, y, radius] at rotation 0.
const pins = (n) => Array.from({ length: n }, (_, i) => [0, 2.54 * i, 0.85]);
const THT = {
  "PinSocket_1x22_P2.54mm_Vertical": pins(22), "PinHeader_1x22_P2.54mm_Vertical": pins(22), "PinHeader_1x10_P2.54mm_Vertical": pins(10),
  "PinHeader_1x04_P2.54mm_Vertical": pins(4), "PinHeader_1x03_P2.54mm_Vertical": pins(3), "PinHeader_1x02_P2.54mm_Vertical": pins(2),
  "AMASS_XT60PW-M_1x02_P7.20mm_Horizontal": [[0, 0, 2.05], [7.2, 0, 2.05], [-3.15, -6, 1], [10.35, -6, 1]],
  "AMASS_XT30PW-M_1x02_P2.50mm_Horizontal": [[0, 0, 1.75], [-5, 0, 1.75], [-8, -10, 0.7], [3, -10, 0.7]],
  "AMASS_XT30PW-F_1x02_P2.50mm_Horizontal": [[0, 0, 1.75], [5, 0, 1.75], [-3, -5, 0.7], [8, -5, 0.7]],
  Fuseholder_Blade_Mini_Keystone_3568: [[0, 0, 1.39], [0, 3.4, 1.39], [9.92, 0, 1.39], [9.92, 3.4, 1.39]],
  WireLink_P6mm: [[-3, 0, 2.1], [3, 0, 2.1]],
  "BuckModule_22.2x17_8pad": [9.4, -9.4].flatMap((x) => [-6.8, -4.26, 4.26, 6.8].map((y) => [x, y, 1.05])),
  "MountingHole_3.2mm_M3": [[0, 0, 3.45]],
  "TerminalBlock_Phoenix_MKDS-1,5-2-5.08_1x02_P5.08mm_Horizontal": [[0, 0, 1.3], [5.08, 0, 1.3]],
  "WirePads_2x_THT_D2.3mm_Stacked": [[0, 0, 3.25], [0, -7.2, 2.5]],
};

const place = {}; // ref -> {x, y, rot, side}
const fpName = (ref) => design.parts[ref].footprint.split(":")[1];
function put(ref, x, y, rot = 0, side = "top") {
  if (!design.parts[ref]) throw new Error(`no part ${ref}`);
  if (place[ref]) throw new Error(`${ref} placed twice`);
  place[ref] = { x, y, rot, side };
}
// Select parts of a block by footprint and by a net they touch.
function pick(group, fp, net) {
  const out = Object.entries(design.parts).filter(([ref, p]) => p.group === group && !place[ref] && (!fp || p.footprint.endsWith(fp)) && (!net || Object.values(p.nets).includes(net))).map(([ref]) => ref);
  if (!out.length) throw new Error(`nothing matches ${group} ${fp || ""} ${net || ""}`);
  return out;
}
const one = (group, fp, net) => pick(group, fp, net)[0];

// ---- DevKit, expansion row, IMU, buck module -------------------------------------------------------------------
// Owner 2026-11-27: DevKit to the front-right corner with the antenna at the right edge, the buck module out from under
// it to the front-left corner beside the battery pads. The DevKit is turned 180 deg (it can only be turned), so J1 is the
// front row, J3 the rear row and pin 1 is at the right; the IMU turns with it, so its header stays beside J1 and the SPI
// pins keep their order. J2 (= J1) goes in front of J1, at the front edge. DK_X = 86.0: J2 pin 1's courtyard clears H2.
const DK_X = 86.0, J2_Y = 2.5, J1_Y = J2_Y + 3.6, J3_Y = J1_Y + 25.4; // pin n at x DK_X - 2.54 (n - 1)
put("J1", DK_X, J1_Y, 270);
put("J3", DK_X, J3_Y, 270);
put("J2", DK_X, J2_Y, 270); // 3.6 mm, not 2.54: the two rows' courtyards (3.54 mm wide) must not overlap
// GY-BNO08X (tools/measure_imu_photo.py): header across the board at the front of the breakout (beside J1), VCC at the
// right, mounting holes 10.66 mm towards the rear, 1.41 and 21.56 mm along the header from pin 1. Turned with the
// DevKit, and 6.9 mm behind J1 (not 3.84 as before): the five SPI lines run from J1 to the header's front side as
// parallel tracks on F.Cu between the two rows, without vias.
const IMU_X = DK_X - 7.17, IMU_Y = J1_Y + 6.9;
put("J19", IMU_X, IMU_Y, 270);
put("H5", IMU_X - 1.41, IMU_Y + 10.66);
put("H6", IMU_X - 21.56, IMU_Y + 10.66);
// buck module turned 270 deg: IN pads at the rear (x 25.66 / 28.2, y 21.9) facing the battery chain, OUT pads at the
// front (y 3.1) next to the DevKit's 5V pin (J1-21 at x 35.2), GND pads at the left
put("U5", 21.4, 12.5, 270);

// ---- power in, mounting holes ---------------------------------------------------------------------------------------
// Owner 2026-11-26: battery on two solder pads (AWG 18), a main switch on two pads, battery-out pads for the external
// 6.8 V buck, one 6.8 V screw terminal.
// J13: pin 1 GND, pin 2 RAIL_IN.
// Owner 2026-11-28: 20 A, so wire pads instead of the screw terminal: GND pad at the rear edge (on the rear GND bus),
// +6V8 pad 7.2 mm in front of it at the foot of the RAIL_IN column, 2.7 mm or more from every other part.
put("J13", 47.25, 57.2, 0);
put("H1", 3.5, 3.5);
put("H2", W - 3.5, 3.5);
put("H3", 3.5, H - 3.5);
put("H4", W - 3.5, H - 3.5);
// The battery chain runs down the left edge on F.Cu, plus at x 8.5, minus at the edge (and on B.Cu):
//   J10 battery (GND x 2.5 | BAT_RAW x 8.5) -> J11 main switch (BAT_RAW y 19 | BAT_IN y 25) -> TVS D1 + ideal diode Q1
//   (sources at the top, drain below) -> shunt R1 -> J12 battery out (GND x 5 | VBAT x 11) for the 6.8 V buck.
// Pad pairs: pad 1 is minus / the downstream side, pad 2 plus / upstream (SolderPads_2x_4x6mm: pad 1 at -3, pad 2 at +3).
put("J10", 5.5, 12.0, 0);
put("J11", 8.5, 22.0, 90); // pad 2 (BAT_RAW) at y 19, pad 1 (BAT_IN) at y 25
put("D1", 2.8, 29.5, 270); // TVS: BAT_IN pad at the top, GND pad below
put("Q1", 8.5, 31.0, 270); // ideal-diode FET: source pins on the top row, drain pad below, gate at the top right
put("U1", 14.0, 30.0); // LM74700
put(one("bat", "C_0805_2012Metric", "VCAP"), 14.0, 33.2);
put("R1", 8.5, 39.0, 270); // battery shunt: VBAT_P pad at the top, VBAT below
put("U2", 14.0, 38.0, 90); // INA226 0x40
put(one("bat", "C_0805_2012Metric", "+3V3"), 14.0, 42.6);
pick("bat", "C_1206_3216Metric").forEach((c, i) => put(c, 2.0 + 2.6 * i, 37.5, 90)); // VBAT 10 uF
put("J12", 8.0, 47.0, 0); // GND pad x 5, VBAT pad x 11
put("F1", 15.0, 46.0, 90); // logic fuse

// ---- rails: fuse holders with their RAIL_IN poles facing the middle column (top) ----------------------------------------
// The rail geometry is the earlier left-to-right rail (fuse pole 1 at x 23.79) mapped through RAIL.L / RAIL.R:
// rail L mirrored about x 33.895 (pole 1 -> 44.0), rail R shifted by 27.21 (pole 1 -> 51.0).
const RAIL = { L: { X: (x) => +(67.79 - x).toFixed(3), r: (a) => (a + 180) % 360 }, R: { X: (x) => +(x + 27.21).toFixed(3), r: (a) => a } };
put("F2", 44.0, 38.7, 180); // pole 1 (RAIL_IN) at x 44.0, pole 2 (VSL_F) at 34.08; pads at y 35.3 / 38.7
put("F3", 51.0, 35.3, 0); // pole 1 (RAIL_IN) at x 51.0, pole 2 (VSR_F) at 60.92

// ---- servo headers along the rear edge, each with its 1 k / 47 k in line (top) -----------------------------------------
// FL RL | FR RR (design.channels order is FL FR RL RR, each hip / thigh / knee). Since 2026-11-27 each leg's three
// headers run knee, thigh, hip from the left: the turned DevKit has the knee GPIO at the left of each triple, so the
// lines keep their order and need no crossing.
// FL / RL run as one bus under the DevKit to its USB end and turn down to the left headers, which reverses RL: so the
// left headers are FL knee, thigh, hip, RL hip, thigh, knee; the right ones FR knee, thigh, hip, RR knee, thigh, hip.
const ROW = [2, 1, 0, 6, 7, 8, 5, 4, 3, 11, 10, 9];
const SERVO_PITCH = 3.55, SERVO_Y = 53.0, SERVO_X = (k) => (k < 6 ? 20.0 + SERVO_PITCH * k : 57.25 + SERVO_PITCH * (k - 6));
ROW.forEach((ci, k) => {
  const ch = design.channels[ci].name;
  const x = +SERVO_X(k).toFixed(3);
  put(`J${20 + ci}`, x, SERVO_Y, 0);
  put(pick("servo", "R_0805_2012Metric", `PWM_${ch}`)[0], x, 45.8, 270); // 1 k: GPIO side towards the DevKit
  // 47 k horizontal: its SIG pad in the column, its GND pad beside it, so SIG runs straight down to the header
  put(pick("servo", "R_0805_2012Metric", `SIG_${ch}`)[0], +(x + 0.9125).toFixed(4), 49.9, 0);
});

// ---- signal connectors at the right rear, test points, LEDs (top) --------------------------------------------------------
put("J16", 83.5, 40.0, 0);
put("J18", 83.5, 46.9, 0);
put("J17", 90.8, 38.8, 0);
put("J15", 9.7, 1.9, 0); // 5 V aux at the front-left corner, beside the buck module (pin 1 +5V_AUX at the front)
// Test points and LEDs: rail L at the left rear, rail R at the right rear, 5 V and the logic LED beside the buck.
put("TP5", 15.6, 52.0); // VSERVO_L
put(one("railL", "R_0805_2012Metric", "LEDL_A"), 11.5, 52.0);
put(one("railL", "LED_0805_2012Metric"), 11.5, 54.3);
put("TP1", 76.7, 35.4); // GND
put("TP2", 76.7, 38.1); // +3V3
put("TP3", 26.8, 26.5); // +5V, behind the buck module at the DevKit's USB end
put("TP4", 3.5, 41.5); // VBAT, beside the battery chain
put("TP6", 77.25, 46.9); // VSERVO_R
put(one("logic", "LED_0805_2012Metric"), 24.5, 31.5, 0);
put(one("logic", "R_0805_2012Metric", "LED5_A"), 24.5, 29.0, 0);
put(one("railR", "LED_0805_2012Metric"), 82.5, 52.0, 0);
put(one("railR", "R_0805_2012Metric", "LEDR_A"), 82.5, 54.4, 0);
// IMU decoupling and the PS0 jumper, on top under the breakout, behind its header (the SPI lines come in from the
// front): caps beside VCC / GND, JP3 turned 180 deg so its +3V3 pad faces PS1 and its WAKE pad faces J3-17
put(pick("imu", "C_0805_2012Metric")[0], 77.6, 16.9, 90); // GND pad at the front (beside the header's GND pin), +3V3 behind
put(pick("imu", "C_0805_2012Metric")[0], 74.0, 17.0, 90);
put("JP3", 55.5, 16.8, 180);

// ---- bottom side -----------------------------------------------------------------------------------------------------
// The rotation given here is the footprint's orientation value on B.Cu. The MCP's move tool mirrors the angle when it
// flips a part to the bottom, so on a fresh board apply calls/40_place.json TWICE: the second pass sets the angle as is.
const B = "bottom";
// rails, laid out so the current runs straight on the bottom copper under the top row:
//   fuse pole 2 -> shunt -> VSERVO, then down to the polymer chips and the six headers (no enable switch since
//   2026-11-26). Coordinates are those of a rail running to the right from a fuse at x 23.79, mapped through RAIL.L / R.
function railBottom(g, s, ina, shunt, map, ceramicX, ceramicRot, polymerX) {
  const { X, r } = map;
  put(shunt, X(36.5), 42.6, r(0), B); // fuse side under the fuse's pole 2
  put(one(g, "C_0805_2012Metric", "+3V3"), X(28.0), 41.65, r(0), B);
  put(ina, X(28.9), 44.4, r(0), B); // INA226 next to the shunt's fuse-side pad
  // 10 uF ceramics at the outer edge of the VSERVO pour, polymer chips in front of the six headers
  pick(g, "C_0805_2012Metric", `VSERVO_${s}`).forEach((c, i) => put(c, ceramicX, 41.6 + 1.98 * i, ceramicRot, B));
  pick(g, "CP_EIA-7343-31_Kemet-D").forEach((c, i) => put(c, polymerX[i], 49.0, 0, B));
}
railBottom("railL", "L", "U3", "R2", RAIL.L, 17.0, 180, [19.4, 28.42, 37.44]);
railBottom("railR", "R", "U4", "R3", RAIL.R, 77.0, 0, [56.9, 65.92, 74.94]);
// ---- under the DevKit's USB end (x 31..37): the logic supply after the buck module, beside J1-21 (5V) -----------------
put("D2", 33.0, 13.5, 270); // +5V pad at the front (y 11.5), +5V_BUCK pad behind it (y 15.5)
put(one("logic", "C_0805_2012Metric", "+5V_BUCK"), 33.0, 18.9, 270); // +5V_BUCK pad at the front, next to D2
put(one("logic", "C_0805_2012Metric", "+5V"), 35.9, 10.4, 270);
// ---- bottom, under the buck module: the aux fuse and the not-populated fallback buck, which uses the module's own
// IN / OUT / GND holes (it replaces the module, so the two are never fitted together) -----------------------------------
put("F4", 21.0, 7.0, 180, "bottom"); // between the module's OUT holes and J15
// AP63205 layout: input cap across VIN / GND (north), inductor at the SW side (east), BST cap across BST / SW (south),
// output cap at the inductor; FB (pin 1) is taken from F4's +5V_BUCK pad north of the chip, so it crosses nothing.
put("U6", 21.0, 14.0, 0, "bottom");
put("L1", 26.2, 13.0, 0, "bottom");
put(one("fallback", "C_0805_2012Metric", "BUCK_BST"), 22.6, 17.0, 0, "bottom");
put(one("fallback", "C_1206_3216Metric"), 21.0, 10.6, 0, "bottom"); // VIN cap above U6's VIN / GND pins
put(one("fallback", "C_0805_2012Metric", "+5V_BUCK"), 28.4, 17.6, 270, "bottom");
// I2C pull-ups under the DevKit, beside SCL (J1-15)
pick("i2c", "R_0805_2012Metric").forEach((r, i) => put(r, 47.0 + 2.4 * i, 18.5, 90));
put("U10", 93.3, 35.0);
pick("uart", "R_0805_2012Metric").forEach((r, i) => put(r, 79.8 + 3.4 * i, 35.0));

// ---- check --------------------------------------------------------------------------------------------------------------
const missing = Object.keys(design.parts).filter((r) => !r.startsWith("#") && !place[r]);
const rotPt = (x, y, rot) => {
  const t = (rot * Math.PI) / 180;
  return [x * Math.cos(t) + y * Math.sin(t), -x * Math.sin(t) + y * Math.cos(t)]; // KiCad: counter-clockwise on screen, y down
};
const boxes = { top: [], bottom: [] };
let bad = 0;
for (const [ref, p] of Object.entries(place)) {
  const fp = fpName(ref);
  const c = CY[fp];
  if (!c) throw new Error(`no courtyard for ${fp} (${ref})`);
  const corners = [[c[0], c[2]], [c[1], c[2]], [c[0], c[3]], [c[1], c[3]]].map(([x, y]) => rotPt(x, y, p.rot));
  const xs = corners.map((q) => q[0] + p.x), ys = corners.map((q) => q[1] + p.y);
  const box = { ref, x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
  // Connector mouths are flush with the edge; every other courtyard stays inside the outline.
  const edge = /AMASS|TerminalBlock/.test(fp) ? -0.15 : 0.04; // connector mouths may overhang the edge slightly
  if (box.x0 < edge || box.y0 < edge || box.x1 > W - edge || box.y1 > H - edge) (bad++, console.log(`OUTSIDE ${ref}: x ${box.x0.toFixed(2)}..${box.x1.toFixed(2)} y ${box.y0.toFixed(2)}..${box.y1.toFixed(2)}`));
  boxes[p.side].push(box);
  if (THT[fp]) {
    if (p.side !== "top") throw new Error(`${ref}: through-hole part on the bottom`);
    for (const [x, y, r] of THT[fp]) {
      const [px, py] = rotPt(x, y, p.rot);
      const g = r + 0.4; // pad plus clearance, as seen from the bottom side
      boxes.bottom.push({ ref: `${ref}.pad`, x0: p.x + px - g, x1: p.x + px + g, y0: p.y + py - g, y1: p.y + py + g, pad: true });
    }
  }
}
for (const side of ["top", "bottom"]) {
  const b = boxes[side];
  for (let i = 0; i < b.length; i++)
    for (let j = i + 1; j < b.length; j++) {
      if (b[i].pad && b[j].pad) continue;
      const ox = Math.min(b[i].x1, b[j].x1) - Math.max(b[i].x0, b[j].x0), oy = Math.min(b[i].y1, b[j].y1) - Math.max(b[i].y0, b[j].y0);
      if (ox > 0.005 && oy > 0.005) (bad++, console.log(`OVERLAP ${side}: ${b[i].ref} / ${b[j].ref} by ${ox.toFixed(2)} x ${oy.toFixed(2)} mm`));
    }
}
if (missing.length) (bad++, console.log(`NOT PLACED: ${missing.join(" ")}`));

const moves = {};
for (const [ref, p] of Object.entries(place)) moves[ref] = { x: +(p.x + OX).toFixed(3), y: +(p.y + OY).toFixed(3), unit: "mm", rotation: p.rot, layer: p.side === "top" ? "F.Cu" : "B.Cu" };
writeFileSync(join(here, "calls", "40_place.json"), JSON.stringify([{ name: "batch_move_components", arguments: { moves, save: true } }], null, 1));
writeFileSync(join(here, "..", "build", "placement.json"), JSON.stringify({ W, H, place, boxes }, null, 1));
const n = Object.values(place);
console.log(`${n.length} footprints placed: ${n.filter((p) => p.side === "top").length} top, ${n.filter((p) => p.side === "bottom").length} bottom; ${bad} problems`);
process.exitCode = bad ? 1 : 0;
