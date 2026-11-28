---
name: pcb-design-workflow
description: The standard procedure for designing a PCB in KiCad with an AI agent and the KiCad MCP server, from the owner's spec to Gerbers - spec and decisions, schematic as data, placement, power copper, routing, verification gates (ERC, netlist, DRC, parity, GND connectivity, current capacity), fabrication files - with the scripts for every step and the mistakes already made once. Use at the start of any PCB / KiCad board task, when resuming one, or when unsure what to do next on a board.
---

# PCB design workflow (KiCad + MCP)

This is the master skill. The steps link to the skills that hold the details:

| step | skill |
|---|---|
| MCP server, batch calls, quirks | `kicad-mcp` |
| schematic as data, ERC, netlist check, custom parts, measuring modules | `pcb-schematic` |
| floor plan and placement | `pcb-placement` |
| power copper, routing ("self-wiring"), fixes | `pcb-routing` |
| DRC, parity, GND connectivity, audits | `pcb-verify` |
| current capacity of the power copper | `pcb-current-check` |
| Gerbers, drill, BOM, positions, stackup | `pcb-fab-export` |

Scripts: `scripts/` of this skill (Node 18+ `.mjs`, KiCad-Python `.py`), all with `--project <folder|.kicad_pro>`.
`scripts/README.md` lists them. `references/lessons.md` is the list of mistakes made once and the rule each one left;
**read it before routing or editing a board file**. `references/owner-defaults.md` holds the design preferences
collected from one owner; ask yours which of them apply. `references/case-study-sm3.md` is the pipeline as it ran on one
board, with timings and before / after numbers; `examples/sm3_hat/` of the repository holds its generators and data.

## 0. Working rules

* **Say how long a step takes before starting it**, run anything over ~2 min in the background, and show a picture
  early (`render_board.py`). Long silent steps made the owner ask whether it hung, and why each re-route took hours.
* Prefer **small direct edits** (`board_edit.py` JSON, `drop_seg.mjs`) over re-running a whole pipeline for a local
  fix; re-run the pipeline only to start over, and keep a copy of the board before each stage (`build/`).
* **Measure, never assume** dimensions: footprint files (`fp_sizes.py`), datasheets, photos with a known pitch as
  the ruler (`measure_photo.py`). Write "not measured" where a number is a guess.
* Record every owner decision with its date in the project README, and every computed number as "computed".
* The board and schematic must be **closed in KiCad** while tools write them; tell the owner to revert / reload after.
* Commit only when asked. Keep the generators and fix files in the project so the board can be rebuilt and explained.

## 1. Spec and decisions

Write the spec as a file (`docs/.../spec.md`): function, interfaces and pin map (the firmware's), board outline and
mounting holes, layer count, supplies and their currents, connectors / solder pads, assembly (hand or machine), and
what is still open. Ask the owner the questions that change the layout (see `owner-defaults.md` for the usual ones:
layers, connector vs. solder pads, which module goes where, antenna orientation, current per rail). Use multiple
choice questions with a recommendation.

## 2. Schematic as data -> `pcb-schematic`

`gen_schematic.mjs` (project-specific; template in `examples/sm3_hat/`) writes the MCP calls and `build/design.json`
(the designed netlist). Build through the bridge, then gates: **ERC 0 errors** (`erc.mjs`), **netlist == design**
(`verify_netlist.mjs`), DNP set (`set_dnp.mjs`), BOM fields (MPN, Manufacturer) on ICs and connectors.

## 3. Board, outline, placement -> `pcb-placement`

New board from the schematic (MCP), outline and holes, then a placement generator writing `placement.json` (board
frame) and `place.py` as the gate (real courtyards, outline) and to apply it (`--apply`, or `--mcp` - then run that
batch twice on a fresh board: bottom-side rotation quirk). Show `render_board.py`
pictures of both sides to the owner before routing: placement changes later cost a full re-route.

## 4. Power copper, then routing -> `pcb-routing`

Net classes and power pours as data (`gen_copper.mjs`), zone details on disk (`patch_zones.mjs`), refill. Then route
in this order: tight analog / sense lines, **hand-planned structural routes** (power at width, buses with no
crossings) written locked, GND ties, keep-outs + Freerouting for the rest, unlock, leftovers with the grid router,
GND pieces tied, local fixes as JSON.

## 5. Verification gates -> `pcb-verify`, `pcb-current-check`

Every one must pass before fab files:

| gate | tool | pass |
|---|---|---|
| DRC | `drc.mjs --refill` | 0 errors, 0 unrouted (silkscreen warnings listed and accepted) |
| schematic parity | `drc.mjs --parity` (and the gate of `export_fab.py`) | 0 issues of **any** severity |
| GND | `gnd_graph.mjs` | one copper piece |
| power copper | `power_audit.mjs`, `zone_crossings.mjs` | no neck narrower than its class, no foreign track through a pour |
| current | `pcb-current-check` | drop / loss / A/mm accepted for the worst load case, at the copper weight that will be ordered |

## 6. Fabrication -> `pcb-fab-export`

Stackup with the ordered copper (`set_stackup.mjs`), place origin, then `export_fab.py`: DRC-gated Gerbers + drill
zip, BOM to buy, full BOM, positions, order notes (copper weight, minimum track / hole).

## 7. Hand-over

Update the project README: status table (ERC / DRC / parity / vias / tracks), decisions with dates, "chosen by me,
not confirmed" items, measured vs. not measured dimensions, the to-confirm list, how to rebuild. Pictures in the
project. Nothing committed unless asked.
