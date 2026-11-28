---
name: pcb-fab-export
description: Produce fabrication files from a KiCad board behind a DRC gate - stackup with the copper weight that will be ordered, place / drill origin, Gerbers and Excellon drill zipped for upload, a BOM of what to buy (DNP and board-only items out, connectors merged), the full BOM, the position file, and order notes. Use when the owner asks for Gerbers, BOM, a position / CPL file, or to order a board.
---

# Fabrication export

Scripts: sibling skill `pcb-design-workflow/scripts/` (`--project` on each). About 20 s for a 95 x 60 mm board.

```
node set_stackup.mjs --oz 2 --thickness 1.6      # the copper the current check assumed -> Gerber job file says it
"<KiCad python>" export_fab.py [--set-origin]    # -> <project>/fab/
```

`export_fab.py`:

1. **DRC gate**: refilled zones, schematic parity, all severities; it stops on any error, unrouted item or parity issue
   (a parity *warning* stopped the first SM3 export: a swapped footprint lacked the symbol's MPN / Description fields).
2. **Gerbers**: F/B Cu, Paste, SilkS, Mask, Edge.Cuts; `--check-zones` (refill for the plot), `--subtract-soldermask`
   (silkscreen clipped off exposed copper). **Drill**: Excellon, mm, absolute origin (same as the Gerbers), PTH and NPTH
   in separate files, drill report. All zipped: `fab/<name>_gerber.zip` (upload this).
3. **BOM to buy**: fields Reference, Value, Footprint, MPN, Manufacturer, Notes, Qty; DNP parts out; board-only
   footprints out (mounting holes, test points, solder jumpers, solder / wire pads); connector lines merged per
   footprint + MPN (twelve servo headers = one line, qty 12). **Full BOM** with the DNP column.
4. **Position file**: CSV, mm, both sides, DNP out, from the place origin. Set the origin to the board's lower-left
   corner first (`--set-origin`), or the positions come out in page coordinates.
5. `fab/README.md` with the order settings.

## Order notes to give the owner

Layers, size, thickness, **copper weight** (2 oz when a rail carries 10 A or more - and say what 1 oz would do to the
current check), smallest track / clearance (check the fab's minimums for that copper weight), smallest via and largest
plated hole, number of unplated holes, finish, parts on both sides or one, and what is *not* in the BOM but must be
bought (fuses for fuse holders, plug-in modules, wire gauges). LCSC / supplier numbers: say whether they were looked up.

## Not covered unless asked

STEP export (`kicad-cli pcb export step`), a Gerber viewer check (say it was not done; suggest the fab's online viewer
or KiCad GerbView), JLC-format CPL (column names differ), panelisation.
