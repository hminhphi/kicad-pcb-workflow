---
name: pcb-placement
description: Floor plan and footprint placement for a KiCad board as data - where blocks go (power entry, regulators, MCU module and antenna, connectors, big pads vs. small parts, bottom side), placement JSON in board-frame mm, courtyard / outline checks against the real footprints, applying it to the board or as a KiCad MCP batch, pictures for the owner. Use when placing parts on a new board, re-laying out a board, or checking a placement before routing.
---

# PCB placement

Tools (sibling skill `pcb-design-workflow/scripts/`, KiCad's Python for `.py`):

| tool | what |
|---|---|
| `place.py --dump placement.json` | the board's current placement as JSON (a start, or a record before a re-layout) |
| `place.py placement.json` | check against the real courtyards: overlaps per side (through-hole pads count on both sides), outside the outline, parts not placed; exit 1 on a problem |
| `place.py placement.json --apply` / `--mcp calls/40_place.json` | write the board (copy in `build/`) / write a KiCad MCP batch |
| `fp_sizes.py` | courtyard box and pad positions of footprints from the `.kicad_mod` files (sizes for a generator) |
| `render_board.py` | top / bottom pictures (bottom mirrored) to show the owner |
| `measure_photo.py` | dimensions of a module from a photo, a known pitch as the ruler (header holes 2.54 mm) |

**Board frame**: mm from the top-left corner of the Edge.Cuts outline, x right, y down. Write placements in it, never
in page coordinates (KiCad's page = frame + the outline's corner, often (100, 100)). Say in the generator which board
edge is "front" for the product.

## Placement as a generator

For more than a handful of parts, keep a `gen_placement.mjs` (or `.py`) in the project that computes positions from
named constants (module origin, row pitch) and writes `placement.json`; run `place.py` on it as the gate. A change
then moves a whole block consistently. Example with comments for every decision: `examples/sm3_hat/gen_placement.mjs`.

## Floor-plan rules (from real reviews)

1. **Power entry first**: battery / supply pads at an edge; the regulator or buck module **right beside them**; the
   supply then runs as a pour or a wide track, never thinned between header pins. (A buck 50 mm from the battery with
   its input track squeezed between MCU pins was rejected; moving it beside the pads cut that net from 101 mm at 0.2 mm
   to 27 mm at 1.0 mm with no via.)
2. **MCU module at a corner, antenna at the board edge**, with a copper keep-out (both layers) under the antenna. A
   module can only be turned, not mirrored; turning it changes the pin order, the order of everything it drives and the
   orientation of a sensor under it (IMU mount calibration in firmware - say so).
3. **Order connectors by the MCU pin order** so no track crosses another (servo headers ordered as the turned DevKit's
   PWM pins come: knee, thigh, hip | hip, thigh, knee ...). Label each on the silkscreen.
4. **Big power pads (wire pads, terminals) keep small parts away**: soldering them heats the copper around and shifts a
   neighbour. Stack two wire pads in line (GND at the edge, + in front) instead of side by side when width is short.
5. Through-hole parts only on top; small passives may go on the bottom and **under plug-in modules** when the owner
   allows; bulk capacitors as low chips (7343 polymer) where cans do not fit.
6. Keep a mounting hole reachable: if a module covers it, the screw goes in first (write it in the README).
7. Parts of one current path in a line along the path (fuse -> shunt -> bulk caps -> headers), on the layer the pour runs.
8. Leave room for the router where buses leave a module: a header row is a wall on both layers.

## Applying

* `place.py --apply` writes through pcbnew: rotations are applied as given, bottom parts flipped. Then reopen the board
  in the MCP (it keeps its own copy) and refill zones.
* Through the MCP (`batch_move_components`): it **mirrors the rotation when it flips a part to the bottom**, so on a
  fresh board run the batch twice. It refuses when the board changed on disk since it opened it: reopen first.
* The board must be closed in KiCad's PCB editor (the MCP cannot move footprints while it is open).
* After applying: `render_board.py` both sides, show the owner, and get the layout accepted **before routing** - a
  placement change after routing means a re-route (15+ min plus every hand fix).
