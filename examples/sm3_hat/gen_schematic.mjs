// NOVA SM3 controller hat - the schematic as data.
// Writes calls/10_schematic.json (KiCad MCP tool calls) and build/design.json (the netlist the other tools read).
//   node gen_schematic.mjs && node mcp.mjs batch calls/10_schematic.json --quiet
// Pin map = firmware/esp32s3_idf/main/config.h; spec = docs/notes/pcb_hat_prompt.md.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const proj = join(here, "..").replaceAll("\\", "/");
const SCH = `${proj}/sm3_hat.kicad_sch`;
const SYMLIB = `${proj}/SM3_Hat.kicad_sym`;
const FPLIB = `${proj}/SM3_Hat.pretty`;

const FP = {
  // Owner, 2026-11-26: resistors and capacitors are 0805 (10 uF / 25 V stays 1206, bulk and shunts as they are).
  R: "Resistor_SMD:R_0805_2012Metric",
  C: "Capacitor_SMD:C_0805_2012Metric",
  C0805: "Capacitor_SMD:C_0805_2012Metric",
  C1206: "Capacitor_SMD:C_1206_3216Metric",
  // Bulk capacitors are polymer chips (7343, at most 4.3 mm tall): five 10 x 10.5 mm cans do not fit a 95 x 60 mm
  // board next to five XT connectors, and chips can go on the bottom side or under the DevKit.
  CP_D: "Capacitor_Tantalum_SMD:CP_EIA-7343-31_Kemet-D",
  CP_X: "Capacitor_Tantalum_SMD:CP_EIA-7343-43_Kemet-X",
  SHUNT: "Resistor_SMD:R_2512_6332Metric",
  LED: "LED_SMD:LED_0805_2012Metric",
  SMA: "Diode_SMD:D_SMA",
  SMB: "Diode_SMD:D_SMB",
  SOT23: "Package_TO_SOT_SMD:SOT-23",
  SOT236: "Package_TO_SOT_SMD:SOT-23-6",
  TSOT236: "Package_TO_SOT_SMD:TSOT-23-6",
  SC70: "Package_TO_SOT_SMD:SOT-323_SC-70",
  TDSON8: "Package_TO_SOT_SMD:TDSON-8-1",
  DFN5x6: "Package_DFN_QFN:AO_DFN-8-1EP_5.55x5.2mm_P1.27mm_EP4.12x4.6mm",
  MSOP10: "Package_SO:TSSOP-10_3x3mm_P0.5mm",
  TSSOP14: "Package_SO:TSSOP-14_4.4x5mm_P0.65mm",
  FUSE1206: "Fuse:Fuse_1206_3216Metric",
  PTC1812: "Fuse:Fuse_1812_4532Metric",
  BLADE: "Fuse:Fuseholder_Blade_Mini_Keystone_3568",
  L5050: "Inductor_SMD:L_Taiyo-Yuden_NR-50xx",
  // KiCad's AMASS footprints: pad 1 is the MINUS contact, pad 2 the PLUS (silkscreen "-" / "+" in the footprint).
  XT60M: "Connector_AMASS:AMASS_XT60PW-M_1x02_P7.20mm_Horizontal",
  XT30M: "Connector_AMASS:AMASS_XT30PW-M_1x02_P2.50mm_Horizontal",
  // Owner 2026-11-26: the 6.8 V input was a 2-pole screw terminal (KF301, 10-16 A). Owner 2026-11-28: 20 A servo supply,
  // so two plated wire pads (AWG 14 soldered in), stacked: GND at the rear edge, +6V8 in front of it.
  TB2: "SM3_Hat:WirePads_2x_THT_D2.3mm_Stacked",
  XT30F: "Connector_AMASS:AMASS_XT30PW-F_1x02_P2.50mm_Horizontal",
  SOCK22: "Connector_PinSocket_2.54mm:PinSocket_1x22_P2.54mm_Vertical",
  // The IMU sits under the DevKit, soldered on its own pin header (2.5 mm above the hat), not on a socket.
  HDR10: "Connector_PinHeader_2.54mm:PinHeader_1x10_P2.54mm_Vertical",
  HDR2: "Connector_PinHeader_2.54mm:PinHeader_1x02_P2.54mm_Vertical",
  HDR22: "Connector_PinHeader_2.54mm:PinHeader_1x22_P2.54mm_Vertical",
  HDR3: "Connector_PinHeader_2.54mm:PinHeader_1x03_P2.54mm_Vertical",
  HDR4: "Connector_PinHeader_2.54mm:PinHeader_1x04_P2.54mm_Vertical",
  GH4: "Connector_JST:JST_GH_BM04B-GHS-TBT_1x04-1MP_P1.25mm_Vertical", // top entry: needs no board edge
  SJ2: "Jumper:SolderJumper-2_P1.3mm_Bridged_RoundedPad1.0x1.5mm",
  SJ3: "Jumper:SolderJumper-3_P1.3mm_Bridged12_Pad1.0x1.5mm",
  TP: "TestPoint:TestPoint_Pad_D1.5mm",
  M3: "MountingHole:MountingHole_3.2mm_M3",
  BUCKMOD: "SM3_Hat:BuckModule_22.2x17_8pad",
  BATPADS: "SM3_Hat:SolderPads_2x_4x6mm",
  LINK: "SM3_Hat:WireLink_P6mm",
};

// ---- firmware pin map -------------------------------------------------------------------------
const LEGS = { FL: [4, 5, 6], FR: [7, 15, 16], RL: [1, 2, 42], RR: [41, 40, 39] };
const JOINTS = ["HIP", "THIGH", "KNEE"];
const RAIL = { FL: "VSERVO_L", RL: "VSERVO_L", FR: "VSERVO_R", RR: "VSERVO_R" };
const channels = [];
for (const leg of Object.keys(LEGS)) JOINTS.forEach((j, i) => channels.push({ name: `${leg}_${j}`, leg, gpio: LEGS[leg][i] }));
const GPIO_NET = { 8: "I2C_SDA", 9: "I2C_SCL", 10: "IMU_SCK", 11: "IMU_MISO", 12: "IMU_MOSI", 13: "IMU_CS", 14: "IMU_INT", 18: "IMU_RST", 17: "U1TX", 21: "U1RX", 47: "IMU_WAKE" }; // GPIO 38 (servo enable) unused since 2026-11-26
for (const c of channels) GPIO_NET[c.gpio] = `PWM_${c.name}`;
// ESP32-S3-DevKitC-1 headers, pin 1 at the antenna end (Espressif user guide; the owner's pinout picture agrees).
const J1_PINS = ["+3V3", "+3V3", "RST", 4, 5, 6, 7, 15, 16, 17, 18, 8, 3, 46, 9, 10, 11, 12, 13, 14, "+5V", "GND"];
const J3_PINS = ["GND", 43, 44, 1, 2, 42, 41, 40, 39, 38, 37, 36, 35, 0, 45, 48, 47, 21, 20, 19, "GND", "GND"];

// ---- placement helpers ------------------------------------------------------------------------
const G = 2.54;
const snap = (v) => Math.round(v / G) * G;
const comps = [];
const noConnects = [];
const texts = [];
const dnp = [];
const props = {};
const counters = {};
const next = (p) => `${p}${(counters[p] = (counters[p] || 9) + 1)}`;
const VERTICAL = new Set(["Device:R", "Device:C", "Device:C_Polarized", "Device:Fuse", "Device:Polyfuse", "Device:L"]);

class Col {
  constructor(x, y = 30) {
    this.x = x;
    this.y = y;
  }
  title(t) {
    texts.push({ text: t, position: { x: this.x - 20, y: this.y - 4 }, fontSize: 2, bold: true });
    this.y += 6;
    return this;
  }
  gap(h = 5) {
    this.y += h;
    return this;
  }
  grp(name) {
    this.group = name; // which block of the board the next parts belong to (read by gen_placement.mjs)
    return this;
  }
  add(symbol, reference, value, footprint, nets, h, o = {}) {
    const c = { symbol, reference, value, footprint, position: { x: snap(this.x), y: snap(this.y + h / 2) }, rotation: o.rotation ?? 0, nets, group: o.group || this.group || "misc" };
    if (o.unit) c.unit = o.unit;
    comps.push(c);
    if (o.dnp) dnp.push(reference);
    if (o.props) props[reference] = { ...(props[reference] || {}), ...o.props };
    for (const [pin, net] of Object.entries(nets)) if (net === "NC") (delete nets[pin], noConnects.push({ componentRef: reference, pinName: String(pin) }));
    this.y += h;
    return reference;
  }
  two(symbol, reference, value, footprint, n1, n2, o = {}) {
    return this.add(symbol, reference, value, footprint, { 1: n1, 2: n2 }, 7.62, { rotation: VERTICAL.has(symbol) ? 90 : 0, ...o });
  }
  R(value, n1, n2, o = {}) {
    return this.two("Device:R", o.ref || next("R"), value, o.fp || FP.R, n1, n2, o);
  }
  C(value, n1, n2, o = {}) {
    return this.two(o.pol ? "Device:C_Polarized" : "Device:C", o.ref || next("C"), value, o.fp || FP.C, n1, n2, o);
  }
  flag(net) {
    return this.add("power:PWR_FLAG", `#FLG${(counters.flg = (counters.flg || 0) + 1)}`, "PWR_FLAG", "", { 1: net }, 10.16);
  }
}

// ---- column 0-2: DevKit, IMU, UART, I2C --------------------------------------------------------
// J2 repeats J1 pin for pin (owner, 2026-11-26: a parallel row of holes for later peripherals), so the J1 pins the hat
// does not use get a net of their own.
const EXP = { RST: "ESP_RST", 3: "GPIO3_STRAP", 46: "GPIO46_STRAP" };
const hdrNets = (pins, named = {}) => Object.fromEntries(pins.map((p, i) => [i + 1, typeof p === "string" ? (p === "RST" ? named.RST || "NC" : p) : GPIO_NET[p] || named[p] || "NC"]));
let c0 = new Col(50).grp("devkit").title("ESP32-S3-DevKitC-1 N16R8 sockets J1, J3 (rows 25.4 mm apart, owner 2026-11-26)");
c0.add("Connector_Generic:Conn_01x22", "J1", "DevKit_J1", FP.SOCK22, hdrNets(J1_PINS, EXP), 66);
c0.gap(8).grp("imu").title("BNO08x breakout (SPI)");
c0.add("Connector_Generic:Conn_01x10", "J19", "GY-BNO08X", FP.HDR10, { 1: "+3V3", 2: "GND", 3: "IMU_SCK", 4: "IMU_MISO", 5: "IMU_MOSI", 6: "IMU_CS", 7: "IMU_INT", 8: "IMU_RST", 9: "+3V3", 10: "IMU_PS0" }, 36);
c0.gap(8).grp("uart").title("UART1 to the Linux computer");
c0.add("Connector_Generic_MountingPin:Conn_01x04_MountingPin", "J16", "UART_GH", FP.GH4, { 1: "GND", 2: "U1TX_C", 3: "U1RX_C", 4: "UART_VREF", MP: "GND" }, 28);
c0.add("Connector_Generic:Conn_01x04", "J17", "UART_HDR", FP.HDR4, { 1: "GND", 2: "U1TX_C", 3: "U1RX_C", 4: "UART_VREF" }, 22);
c0.gap(8).grp("i2c").title("I2C expansion");
c0.add("Connector_Generic_MountingPin:Conn_01x04_MountingPin", "J18", "I2C_GH", FP.GH4, { 1: "+3V3", 2: "I2C_SDA", 3: "I2C_SCL", 4: "GND", MP: "GND" }, 28);

let c1 = new Col(105).grp("devkit").gap(6);
c1.add("Connector_Generic:Conn_01x22", "J3", "DevKit_J3", FP.SOCK22, hdrNets(J3_PINS), 66);
c1.gap(14).grp("imu");
c1.C("100n", "+3V3", "GND");
c1.C("10u", "+3V3", "GND", { fp: FP.C0805 });
c1.add("Jumper:SolderJumper_3_Bridged12", "JP3", "PS0: 3V3 | WAKE", FP.SJ3, { 1: "+3V3", 2: "IMU_PS0", 3: "IMU_WAKE" }, 18);
c1.gap(14).grp("uart");
c1.R("1k", "U1TX", "U1TX_C");
c1.R("1k", "U1RX", "U1RX_C");
c1.R("1k", "+3V3", "UART_VREF");
c1.R("100k", "+3V3", "U1RX");
c1.add("Power_Protection:TPD2E2U06DCK", "U10", "TPD2E2U06DCK", FP.SC70, { 1: "U1TX_C", 2: "U1RX_C", 3: "GND" }, 26);
c1.gap(14).grp("i2c");
c1.R("4k7", "+3V3", "I2C_SDA");
c1.R("4k7", "+3V3", "I2C_SCL");

let c2 = new Col(160).grp("devkit").gap(6);
c2.add("Connector_Generic:Conn_01x22", "J2", "EXP = J1", FP.HDR22, hdrNets(J1_PINS, EXP), 66);
c2.gap(14).grp("tp").title("Test points, mounting");
for (const [i, net] of ["GND", "+3V3", "+5V", "VBAT", "VSERVO_L", "VSERVO_R"].entries()) c2.add("Connector:TestPoint", `TP${i + 1}`, net, FP.TP, { 1: net }, 15);
c2.grp("mount");
for (let i = 1; i <= 4; i++) c2.add("Mechanical:MountingHole", `H${i}`, "M3", FP.M3, {}, 10);
for (let i = 5; i <= 6; i++) c2.add("Mechanical:MountingHole", `H${i}`, "IMU standoff, M2.5 screw", FP.M3, {}, 10);

// ---- column 3: battery input -------------------------------------------------------------------
let c3 = new Col(215).grp("bat").title("Battery in, INA226 0x40");
// Owner, 2026-11-26: the battery wires (AWG 18) are soldered to two pads, as on a drone board.
// The battery current to the servo buck runs through the switch pads, the ideal diode and the shunt (about 18 A peak).
c3.add("Connector_Generic:Conn_01x02", "J10", "BAT pads AWG18", FP.BATPADS, { 1: "GND", 2: "BAT_RAW" }, 16);
// Owner, 2026-11-26 (later): a main power switch (a large one, wired to pads) right after the battery, and battery-out
// pads that feed the external 6.8 V buck from VBAT, i.e. after the switch, the reverse protection and the battery shunt.
c3.add("Connector_Generic:Conn_01x02", "J11", "MAIN SWITCH pads", FP.BATPADS, { 1: "BAT_IN", 2: "BAT_RAW" }, 16);
c3.add("Connector_Generic:Conn_01x02", "J12", "VBAT out to 6V8 buck", FP.BATPADS, { 1: "GND", 2: "VBAT" }, 16);
c3.two("Device:D_TVS", "D1", "SMBJ15CA", FP.SMB, "BAT_IN", "GND");
c3.C("100n 50V", "VCAP", "BAT_IN");
c3.add("Power_Management:LM74700", "U1", "LM74700QDBVRQ1", FP.SOT236, { 1: "VCAP", 2: "GND", 3: "BAT_IN", 4: "VBAT_P", 5: "Q1_G", 6: "BAT_IN" }, 46);
c3.add("Transistor_FET:BSC028N06LS3", "Q1", "BSC028N06LS3", FP.TDSON8, { 1: "BAT_IN", 4: "Q1_G", 5: "VBAT_P" }, 30);
c3.R("2m 3W", "VBAT_P", "VBAT", { ref: "R1", fp: FP.SHUNT });
c3.add("Sensor_Energy:INA226", "U2", "INA226", FP.MSOP10, { 1: "GND", 2: "GND", 3: "NC", 4: "I2C_SDA", 5: "I2C_SCL", 6: "+3V3", 7: "GND", 8: "VBAT", 9: "VBAT", 10: "VBAT_P" }, 50);
c3.C("100n", "+3V3", "GND");
c3.C("10u 25V", "VBAT", "GND", { fp: FP.C1206 });
c3.C("10u 25V", "VBAT", "GND", { fp: FP.C1206 });
c3.grp("flag");
for (const n of ["BAT_IN", "GND", "+3V3", "+5V"]) c3.flag(n);

// ---- column 4: logic supply --------------------------------------------------------------------
let c4 = new Col(270).grp("logic").title("Logic 5 V");
c4.two("Device:Fuse", "F1", "2A", FP.FUSE1206, "VBAT", "VBAT_LOGIC");
c4.add("SM3_Hat:BuckModule_5V", "U5", "MiniBuck_5V", FP.BUCKMOD, { 1: "VBAT_LOGIC", 2: "GND", 3: "+5V_BUCK", 4: "GND" }, 26);
c4.C("22u 10V", "+5V_BUCK", "GND", { fp: FP.C0805 });
c4.two("Device:D_Schottky", "D2", "SS34", FP.SMA, "+5V", "+5V_BUCK");
c4.C("10u", "+5V", "GND", { fp: FP.C0805 });
c4.two("Device:Polyfuse", "F4", "1.1A", FP.PTC1812, "+5V_BUCK", "+5V_AUX");
c4.add("Connector_Generic:Conn_01x02", "J15", "5V_AUX", FP.HDR2, { 1: "+5V_AUX", 2: "GND" }, 16);
c4.R("1k", "+5V_BUCK", "LED5_A");
c4.two("Device:LED", "D3", "GREEN", FP.LED, "GND", "LED5_A");
c4.gap(8).grp("fallback").title("Fallback buck (DNP)");
c4.add("Regulator_Switching:AP63205WU", "U6", "AP63205WU-7", FP.TSOT236, { 1: "+5V_BUCK", 2: "NC", 3: "VBAT_LOGIC", 4: "GND", 5: "BUCK_SW", 6: "BUCK_BST" }, 34, { dnp: true });
c4.two("Device:L", "L1", "6u8 3A", FP.L5050, "BUCK_SW", "+5V_BUCK", { dnp: true });
c4.C("100n", "BUCK_BST", "BUCK_SW", { dnp: true });
c4.C("10u 25V", "VBAT_LOGIC", "GND", { fp: FP.C1206, dnp: true });
c4.C("22u 10V", "+5V_BUCK", "GND", { fp: FP.C0805, dnp: true });
c4.grp("flag").flag("VBAT_LOGIC");

// ---- columns 5-6: servo rails -------------------------------------------------------------------
// Owner 2026-11-26: no servo-enable switch (the P-FETs, their drivers and the bypass links are gone). Each rail runs
// RAIL_IN -> 15 A fuse -> 2 mOhm shunt -> VSERVO -> six headers; the INA226 reads the shunt (IN+ fuse side, IN- and
// bus pin on VSERVO). GPIO 38 (SERVO_EN) is free again.
function rail(col, s, o) {
  const V = `VSERVO_${s}`;
  col.grp(`rail${s}`).title(`Rail ${s} (${o.legs}), INA226 ${o.addr}`);
  // Owner, 2026-11-26: one 6.8 V input. It feeds both rails; each rail keeps its own fuse, shunt and monitor.
  if (o.jin) col.add("Connector_Generic:Conn_01x02", o.jin, "6V8 wire pads AWG14", FP.TB2, { 1: "GND", 2: "RAIL_IN" }, 16);
  col.two("Device:Fuse", o.fuse, "15A mini blade", FP.BLADE, "RAIL_IN", `VS${s}_F`);
  col.R("2m 3W", `VS${s}_F`, V, { ref: o.shunt, fp: FP.SHUNT });
  col.add("Sensor_Energy:INA226", o.ina, "INA226", FP.MSOP10, { 1: o.a1, 2: o.a0, 3: "NC", 4: "I2C_SDA", 5: "I2C_SCL", 6: "+3V3", 7: "GND", 8: V, 9: V, 10: `VS${s}_F` }, 50);
  col.C("100n", "+3V3", "GND");
  for (let i = 0; i < 3; i++) col.C("330u 10V", V, "GND", { pol: true, fp: FP.CP_D }); // 990 uF per rail, in front of its six headers
  for (let i = 0; i < 3; i++) col.C("10u 16V", V, "GND", { fp: FP.C0805 });
  col.R("2k2", V, `LED${s}_A`);
  col.two("Device:LED", o.led, "GREEN", FP.LED, "GND", `LED${s}_A`);
}
const c5 = new Col(325);
rail(c5, "L", { legs: "FL + RL", addr: "0x41", jin: "J13", fuse: "F2", shunt: "R2", ina: "U3", a1: "GND", a0: "+3V3", led: "D4" });
const c6 = new Col(380);
rail(c6, "R", { legs: "FR + RR", addr: "0x42", fuse: "F3", shunt: "R3", ina: "U4", a1: "GND", a0: "I2C_SDA", led: "D5" });

// ---- columns 7-8: servo outputs ----------------------------------------------------------------------
// GPIO -> 1 k -> header pin 1, 47 k to GND at the header. The spec's optional (not populated) 5 V buffer with its
// bypass jumpers was dropped on 2026-11-26: its 24 extra lines to the header row could not be routed on the two
// signal layers of the 95 x 60 mm board. The servos take 3.3 V pulses today.
const c7 = new Col(435).grp("servo").title("Servos FL / FR (1 SIG, 2 V+)");
const c8 = new Col(490).grp("servo").title("Servos RL / RR");
channels.forEach((ch, i) => {
  const col = i < 6 ? c7 : c8;
  col.R("1k", `PWM_${ch.name}`, `SIG_${ch.name}`);
  col.R("47k", `SIG_${ch.name}`, "GND");
  col.add("Connector_Generic:Conn_01x03", `J${20 + i}`, ch.name, FP.HDR3, { 1: `SIG_${ch.name}`, 2: RAIL[ch.leg], 3: "GND" }, 16);
  col.gap(3);
});
// ---- BOM fields --------------------------------------------------------------------------------
Object.assign(props, {
  U1: { MPN: "LM74700QDBVRQ1", Manufacturer: "Texas Instruments" },
  Q1: { MPN: "BSC028N06LS3 G", Manufacturer: "Infineon" },
  U2: { MPN: "INA226AIDGSR", Manufacturer: "Texas Instruments" },
  U3: { MPN: "INA226AIDGSR", Manufacturer: "Texas Instruments" },
  U4: { MPN: "INA226AIDGSR", Manufacturer: "Texas Instruments" },
  U6: { MPN: "AP63205WU-7", Manufacturer: "Diodes Inc." },
  U10: { MPN: "TPD2E2U06DCKR", Manufacturer: "Texas Instruments" },
  D1: { MPN: "SMBJ15CA", Manufacturer: "Littelfuse" },
  D2: { MPN: "SS34", Manufacturer: "generic" },
  F2: { MPN: "3568", Manufacturer: "Keystone", Notes: "holder; fuse = low-profile mini blade 15 A" },
  F3: { MPN: "3568", Manufacturer: "Keystone", Notes: "holder; fuse = low-profile mini blade 15 A" },
  J13: { MPN: "", Manufacturer: "bare pads, AWG 14 silicone wire soldered in" },
  J16: { MPN: "BM04B-GHS-TBT", Manufacturer: "JST" },
  J18: { MPN: "BM04B-GHS-TBT", Manufacturer: "JST" },
});

// ---- custom library parts ----------------------------------------------------------------------
const lib = [
  { name: "create_symbol", arguments: { libraryPath: SYMLIB, name: "BuckModule_5V", referencePrefix: "U", overwrite: true,
      description: "Mini step-down module, 22.2 x 17 mm, four corner pads, fixed 5 V", keywords: "buck module MP1584", footprint: FP.BUCKMOD,
      rectangles: [{ x1: -7.62, y1: 5.08, x2: 7.62, y2: -5.08 }],
      pins: [
        { name: "IN+", number: "1", type: "power_in", at: { x: -10.16, y: 2.54, angle: 0 } },
        { name: "IN-", number: "2", type: "power_in", at: { x: -10.16, y: -2.54, angle: 0 } },
        { name: "OUT+", number: "3", type: "power_out", at: { x: 10.16, y: 2.54, angle: 180 } },
        { name: "OUT-", number: "4", type: "passive", at: { x: 10.16, y: -2.54, angle: 180 } },
      ] } },
  { name: "register_symbol_library", arguments: { libraryPath: SYMLIB, libraryName: "SM3_Hat", scope: "project", projectPath: proj } },
  // Hole positions from tools/measure_buck_photo.py (seller photo, about 0.3 mm): two holes 2.54 mm apart at each
  // corner, 18.8 mm between the IN and OUT columns. IN at +x, plus at -y, seen from the component side.
  { name: "create_footprint", arguments: { libraryPath: FPLIB, name: "BuckModule_22.2x17_8pad", overwrite: true,
      description: "Mini buck module 22.2 x 17 x 4.4 mm, fixed 5 V: two holes per corner, IN+ IN- at +x, OUT+ OUT- at -x", tags: "buck module",
      pads: [
        { number: "1", type: "thru_hole", shape: "rect", at: { x: 9.4, y: -6.8 }, size: { w: 2.1, h: 2.1 }, drill: 1.2 },
        { number: "1", type: "thru_hole", shape: "circle", at: { x: 9.4, y: -4.26 }, size: { w: 2.1, h: 2.1 }, drill: 1.2 },
        { number: "2", type: "thru_hole", shape: "circle", at: { x: 9.4, y: 4.26 }, size: { w: 2.1, h: 2.1 }, drill: 1.2 },
        { number: "2", type: "thru_hole", shape: "circle", at: { x: 9.4, y: 6.8 }, size: { w: 2.1, h: 2.1 }, drill: 1.2 },
        { number: "3", type: "thru_hole", shape: "circle", at: { x: -9.4, y: -6.8 }, size: { w: 2.1, h: 2.1 }, drill: 1.2 },
        { number: "3", type: "thru_hole", shape: "circle", at: { x: -9.4, y: -4.26 }, size: { w: 2.1, h: 2.1 }, drill: 1.2 },
        { number: "4", type: "thru_hole", shape: "circle", at: { x: -9.4, y: 4.26 }, size: { w: 2.1, h: 2.1 }, drill: 1.2 },
        { number: "4", type: "thru_hole", shape: "circle", at: { x: -9.4, y: 6.8 }, size: { w: 2.1, h: 2.1 }, drill: 1.2 },
      ],
      courtyard: { x1: -11.35, y1: -8.75, x2: 11.35, y2: 8.75, width: 0.05 },
      silkscreen: { x1: -11.1, y1: -8.5, x2: 11.1, y2: 8.5, width: 0.12 },
      fabLayer: { x1: -11.1, y1: -8.5, x2: 11.1, y2: 8.5, width: 0.1 },
      refPosition: { x: 0, y: -2 }, valuePosition: { x: 0, y: 2 } } },
  { name: "create_footprint", arguments: { libraryPath: FPLIB, name: "SolderPads_2x_4x6mm", overwrite: true,
      description: "Two bare pads 4 x 6 mm, 6 mm apart, for soldering the battery wires (AWG 18): pad 1 minus, pad 2 plus", tags: "solder pads wire battery",
      pads: [
        { number: "1", type: "smd", shape: "roundrect", at: { x: -3, y: 0 }, size: { w: 4, h: 6 }, layers: ["F.Cu", "F.Mask"] },
        { number: "2", type: "smd", shape: "roundrect", at: { x: 3, y: 0 }, size: { w: 4, h: 6 }, layers: ["F.Cu", "F.Mask"] },
      ],
      courtyard: { x1: -5.3, y1: -3.3, x2: 5.3, y2: 3.3, width: 0.05 },
      silkscreen: { x1: -5.2, y1: -3.2, x2: 5.2, y2: 3.2, width: 0.12 },
      refPosition: { x: 0, y: -4.2 }, valuePosition: { x: 0, y: 4.2 } } },
  { name: "create_footprint", arguments: { libraryPath: FPLIB, name: "WireLink_P6mm", overwrite: true,
      description: "Two pads for a soldered wire link (16 AWG) that bypasses the servo-enable FET", tags: "wire link jumper",
      pads: [
        { number: "1", type: "thru_hole", shape: "roundrect", at: { x: -3, y: 0 }, size: { w: 3.6, h: 4.2 }, drill: 1.7 },
        { number: "2", type: "thru_hole", shape: "roundrect", at: { x: 3, y: 0 }, size: { w: 3.6, h: 4.2 }, drill: 1.7 },
      ],
      courtyard: { x1: -5.1, y1: -2.4, x2: 5.1, y2: 2.4, width: 0.05 },
      silkscreen: { x1: -5, y1: -2.3, x2: 5, y2: 2.3, width: 0.12 },
      refPosition: { x: 0, y: -3.2 }, valuePosition: { x: 0, y: 3.2 } } },
  { name: "register_footprint_library", arguments: { libraryPath: FPLIB, libraryName: "SM3_Hat", scope: "project", projectPath: proj } },
];

// ---- emit --------------------------------------------------------------------------------------
// batch_add_and_connect ignores "unit" (every 74AHCT125 gate became unit A), so place and label in two steps.
const calls = [...lib];
const CHUNK = 20;
for (let i = 0; i < comps.length; i += CHUNK) {
  const part = comps.slice(i, i + CHUNK);
  calls.push({ name: "batch_add_components", arguments: { schematicPath: SCH, components: part.map(({ nets, group, ...c }) => c) } });
  const connections = {};
  for (const c of part) if (Object.keys(c.nets).length) Object.assign((connections[c.reference] ||= {}), c.nets);
  calls.push({ name: "batch_connect", arguments: { schematicPath: SCH, labelType: "label", connections } });
}
calls.push({ name: "update_symbol_from_library", arguments: { schematicPath: SCH, libraryName: "SM3_Hat", symbols: ["BuckModule_5V"] } });
calls.push({ name: "batch_add_no_connects", arguments: { schematicPath: SCH, pins: noConnects } });
for (const t of texts) calls.push({ name: "add_schematic_text", arguments: { schematicPath: SCH, ...t } });
for (const [reference, properties] of Object.entries(props)) calls.push({ name: "edit_schematic_component", arguments: { schematicPath: SCH, reference, properties } });

mkdirSync(join(here, "calls"), { recursive: true });
mkdirSync(join(here, "..", "build"), { recursive: true });
writeFileSync(join(here, "calls", "10_schematic.json"), JSON.stringify(calls, null, 1));
const parts = {}; // one entry per reference (the units of a multi-unit part merged)
for (const c of comps) {
  const p = (parts[c.reference] ||= { footprint: c.footprint, value: c.value, group: c.group, dnp: dnp.includes(c.reference), nets: {} });
  Object.assign(p.nets, c.nets);
}
const nets = {};
for (const c of comps) for (const [pin, net] of Object.entries(c.nets)) (nets[net] ||= []).push(`${c.reference}.${pin}`);
writeFileSync(join(here, "..", "build", "design.json"), JSON.stringify({ channels, dnp, nets, noConnects, refs: [...new Set(comps.map((c) => c.reference))], parts }, null, 1));
console.log(`${comps.length} symbol units, ${new Set(comps.map((c) => c.reference)).size} parts, ${Object.keys(nets).length} nets, ${noConnects.length} no-connects, ${calls.length} calls`);
const single = Object.entries(nets).filter(([, p]) => p.length < 2);
if (single.length) console.log("single-pin nets:", single.map(([n, p]) => `${n}(${p})`).join(" "));
