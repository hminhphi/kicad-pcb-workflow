# Example: SM3 hat (95 x 60 mm, two layers)

The robot controller board this procedure was learnt on (ESP32-S3 DevKit, 12 servo headers, BNO08x IMU, 5 V buck
module, two fused 15 A servo rails, three INA226). These are the project's own generators and data, copied as they
were; they use the board frame of that project (origin front-left, KiCad page = board + (100, 100)) and its file
names. Read them as worked examples; adapt, do not run them on another board.

| file | what |
|---|---|
| `spec_prompt.md` | the owner's written spec |
| `gen_schematic.mjs` | the schematic as data: footprints, firmware pin map, blocks, BOM fields, DNP -> MCP calls + design.json |
| `build_schematic.ps1` | schematic build: skeleton, MCP batch, DNP, ERC |
| `gen_placement.mjs` | placement as data with the floor-plan reasons in comments |
| `gen_copper.mjs` | net classes, power pours, stubs |
| `route_all.ps1` | the routing pipeline in order (keep-outs, Freerouting, unlock, leftovers, GND ties) |
| `hand_routes.json` | the hand-planned structural routes for `board_edit.py` (49 paths, 13 vias, locked) |
| `silk_labels.json` | pin notes for `silk_labels.py` |
| `power_classes.json` | power net classes for `power_audit.mjs` |
| `netlist_stacked.json`, `netlist_pinmap.json` | `verify_netlist.mjs` options (stacked MOSFET pins, DevKit header GPIO map) |
| `current_cases.json` | load cases for `pcb-current-check` |
| `buck_photo.json` | `measure_photo.py` input: the buck module's holes from a seller photo |
