---
name: pcb-schematic
description: Build a KiCad schematic as data through the KiCad MCP server - a generator script that holds every part, footprint, net and BOM field, custom symbols / footprints, DNP marking, then ERC and a pin-by-pin check of KiCad's netlist against the designed one. Use when starting a schematic, changing parts or nets of a generated one, adding a custom part, or when ERC / netlist results need checking.
---

# Schematic as data

Tools: sibling skill `pcb-design-workflow/scripts/` (`--project` on each). Worked example:
`examples/sm3_hat/gen_schematic.mjs` (121 parts, 64 nets, one A2 sheet) and `build_schematic.ps1`.

## The generator

One script (`gen_schematic.mjs`) in the project holds the design:

* a footprint table (`FP`) - choose footprints once, with the reason in a comment (0805 for hand assembly, 7343 polymer
  for bulk, top-entry JST-GH so no board edge is needed, ...);
* the **pin map from the firmware** (GPIO -> net), with the source file named; module pinouts from the vendor's guide
  (pin 1 at which end - check against a photo);
* blocks placed in columns on the sheet (labels instead of long wires: every pin gets a net label);
* `props`: MPN / Manufacturer / Notes per reference (they become BOM columns and must also reach the footprints);
* `dnp`: parts not populated (fallback circuits);
* outputs: `calls/10_schematic.json` (MCP calls) and **`build/design.json`** (parts, footprints, nets, groups) - the
  netlist every later tool checks against.

Build (about 10 min for ~120 parts; each label costs ~2 s - say so and run it in the background):

```
node gen_schematic.mjs
node mcp.mjs batch calls/10_schematic.json --quiet       # through mcp_bridge.mjs
node set_dnp.mjs                                          # (dnp yes) from design.json: the MCP has no DNP tool
node erc.mjs                                              # every ERC violation, grouped (MCP run_erc shows 30)
node verify_netlist.mjs                                   # KiCad's netlist == design.json, pin by pin
```

Start from a fresh schematic skeleton (keep the previous one in `build/`): rebuilding into an existing sheet doubles
parts. Close the schematic in KiCad while it builds.

## Custom parts

* Create symbols / footprints through the MCP (`create_symbol`, `create_footprint`, `register_symbol_library`) or write
  the `.kicad_mod` directly when the MCP cannot express it (e.g. stacked plated wire pads with `zone_connect 2`).
* Take dimensions from measurements, not listings: `measure_photo.py` (holes of a known pitch as the ruler, fit error
  printed), footprint files (`fp_sizes.py`). Write "not measured" for a guessed number and put it on the to-confirm list.
* For high current use pads, not small connectors: two bare SMD pads for battery wires, plated wire pads (2.3 mm hole
  for AWG 14) above ~15 A.

## Gates

| check | pass |
|---|---|
| `erc.mjs` | 0 errors; each warning explained (a `lib_symbol_mismatch` on a project symbol is acceptable) |
| `verify_netlist.mjs` | every designed pin on its net in KiCad's netlist (`324 of 324`) |
| BOM fields | MPN + manufacturer on ICs and connectors; the rest value + footprint |

## Pitfalls met

* `batch_add_and_connect` ignores `unit` - multi-unit symbols need separate calls.
* A pin swapped in the schematic after the board exists: the board pads keep the old nets - `set_pad_net.mjs` or update
  the PCB from the schematic, then check parity (`kicad-cli pcb drc --schematic-parity`).
* Replacing a footprint on the board by hand (`swap_footprint.py`) must copy the symbol's fields (Value, Description,
  MPN, Manufacturer): a missing field is a parity warning that blocks the fab export.
* Net names gain the sheet path on the board (`/GND`); labels in the schematic are without it.
* Editing the `.kicad_sch` text directly (fields, values) is fine for small changes; keep a copy and run ERC after.
