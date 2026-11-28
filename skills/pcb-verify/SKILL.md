---
name: pcb-verify
description: Verification gates for a KiCad board made with an agent - ERC, KiCad netlist vs. the designed netlist, DRC with refilled zones grouped by type and net, schematic parity at every severity, GND copper connectivity, power-copper audits (thin necks, foreign tracks in pours), silkscreen and 3D checks - and how to read each result. Use after any schematic or board change, before reporting a board as done, and before exporting fabrication files.
---

# PCB verification gates

Scripts: sibling skill `pcb-design-workflow/scripts/` (`--project` on each). Run them in this order; each gate must
pass (or every remaining item be explained) before the next stage and before fab files.

| # | gate | command | pass |
|---|---|---|---|
| 1 | ERC | `node erc.mjs` | 0 errors; warnings explained |
| 2 | netlist == design | `node verify_netlist.mjs [--stacked f.json] [--pinmap f.json]` | every designed pin on its net (`324 of 324`); prints the GPIO table read back from KiCad |
| 3 | DRC | `node drc.mjs --refill [--nets]` | 0 errors, 0 unrouted; warnings listed by type |
| 4 | schematic parity | `kicad-cli pcb drc --schematic-parity --severity-all` (`drc.mjs --parity`, and the gate of `export_fab.py`) | 0 issues of any severity |
| 5 | GND one piece | `node gnd_graph.mjs` | one copper piece; else `--apply --tie` / `--near x,y,r` |
| 6 | pour islands | `node islands.mjs` | none without a via / THT pad |
| 7 | power widths | `node power_audit.mjs classes.json` (or `--from-project`) | no run narrower than its class on a power net (or each explained: e.g. between header pins) |
| 8 | foreign copper in pours | `node zone_crossings.mjs` | none that cut a pour across its current path |
| 9 | current capacity | skill `pcb-current-check` | drop / loss / A/mm accepted for the worst case at the ordered copper |
| 10 | pictures | `render_board.py`, `kicad-cli pcb render --side top/bottom` | looked at: placement, copper per layer, 3D (labels hidden under bodies) |

## Reading the results

* `verify_netlist.mjs`: pins stacked under one symbol pin (a MOSFET's three source pins) are not in the designed
  netlist; list them with `--stacked` or they show as EXTRA. `--pinmap` prints which module pin (GPIO) landed on which
  net - the answer to "is pin 8 the servo or I2C?" (say whether you mean GPIO or header pin numbers).

* `drc.mjs --refill` refills zones with kicad-cli and **saves the board** - the MCP must reopen it afterwards. Without
  a refill DRC judges stale fills (islands and unconnected items that are not real, or real ones hidden).
* kicad-cli exits non-zero when it finds violations; the JSON report is still there - read it.
* Unrouted items from a **zone** report the zone's first corner as their position, not the gap: look at the net's pads.
* Warnings matter too: `via_dangling`, `holes_co_located`, `hole_to_hole` were left-over router vias; silkscreen
  warnings (over copper, overlapping, at the edge) are usually acceptable once listed - the fab clips silk off pads
  (`--subtract-soldermask`).
* Parity issues come from board-only edits: a footprint swapped in pcbnew without the symbol's fields (MPN,
  Description) is a `footprint_symbol_field_mismatch`; a pad net changed on the board only is a net mismatch. Fix on
  the board (copy fields, `set_pad_net.mjs`) or update the PCB from the schematic.
* Starved thermals on a GND pin fed from the other layer: a project rule in `<name>.kicad_dru`, e.g.
  `(rule "GND header pins: one spoke" (condition "A.Type == 'Pad' && A.NetName == '/GND' && A.memberOfFootprint('J17')") (constraint min_resolved_spokes 1))`
  - `A.Parent.Reference` never matched; test a rule's condition on its own first.
* Thin-looking power: signal tracks are 0.2 mm on purpose; current runs in the pours. Show the copper per layer and the
  current-density maps instead of arguing.

## Report

A status table in the project README: ERC, netlist, DRC (errors / unrouted / warnings by type), parity, GND pieces,
vias, segments, track length, footprints per side, plus what was **not** checked (Gerber viewer, STEP, a part without a
3D model). Numbers as measured by the tools; "computed" for the current check.
