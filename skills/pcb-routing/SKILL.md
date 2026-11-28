---
name: pcb-routing
description: Route a KiCad board with an agent ("self-wiring") - power copper as pours and net classes, hand-planned structural routes written straight into the board, Freerouting through the KiCad MCP with keep-outs, an own A* grid router for the leftovers, GND ties and stitching, and local fixes as JSON edits; with the order of steps, the traps (locked tracks, Freerouting necks and zone crossings, stale call files, detours) and how to judge a result. Use when routing or re-routing a board, when Freerouting leaves connections open, or to fix a few tracks without re-running everything.
---

# PCB routing ("self-wiring") with KiCad + MCP

Scripts: sibling skill `pcb-design-workflow/scripts/` (all take `--project`). Coordinates are **board frame** mm
(origin = top-left of the outline) unless a script says page coordinates. Read `pcb-design-workflow/references/lessons.md`
sections 2b and 2c before a routing session.

## Why not just autoroute

Freerouting on a dense two-layer board, measured: it routed through the power pours (217 foreign segments / vias in
them), necked tracks to 0.10-0.15 mm at fine-pitch pins, added fan-out vias, stopped after ~18 passes without
improvement with 31-38 connections open, and never ran its optimiser (it only optimises a fully routed board). More
passes made it worse. What worked: **plan the structural routes yourself, lock them, let Freerouting do the rest
around them, finish with a grid router and hand fixes** - 102 -> 80 vias, 0 unrouted.

## Order of work

1. **Power copper first** (`gen_copper.mjs` pattern): net classes (e.g. signal 0.2, logic power 0.5, battery 1.0,
   motor 2.0 mm, clearance 0.2), power pours with priority above GND, GND pours on both layers (priority 0). On two
   layers a wide pour goes on **one** layer only - a column on both split the board and left nets with no path.
   Zone details the MCP cannot set: `patch_zones.mjs` (GND pads: thru-hole thermals, SMD solid; keep-out under an
   antenna); a 20-30 A pad gets a solid connection (`zone_connect 2`), not four spokes. Then reopen, `drc.mjs --refill`.
2. **Tight analog lines by hand** (Kelvin sense pairs of a shunt monitor), in a non-crossing order:
   `route_list.mjs lists/sense.txt` or `board_edit.py`.
3. **Hand-planned structural routes** with `board_edit.py` (JSON `path` / `via`, `"replace_nets"` to re-run cleanly,
   `"lock": true`): supply tracks at their width end to end, buses as parallel lanes in pin order (a planar bus: the
   connector order follows the MCU pin order, so no crossings), one via per signal where a layer change is unavoidable.
   Layer swaps at through-hole pins cost no via; a crossing that ends at an SMD pad costs one. Draw short stubs that sit
   inside a later keep-out now (signal stubs between header rows).
4. **GND vias for enclosed GND pads**: `tie_gnd.mjs`. On two layers plan one via per SMD GND pin at placement; strap
   pins (I2C address pins) can be re-chosen to free a path.
5. **Keep-outs, then Freerouting**: `route_keepouts.mjs add` (rule areas over every outer power pour: no tracks, no
   vias), `add_keepout.mjs` boxes (header rows whose F.Cu GND must stay whole, a GND bus); MCP `autoroute` with
   `excludeNets` = power + GND, `maxPasses` ~40, timeout generous (it runs 1-15 min: background, say so);
   `route_keepouts.mjs remove`; `patch_rules.mjs` (widen Freerouting's necks), `fix_clearance.mjs` for the few that then
   touch a neighbour.
6. **Unlock**: `unlock_tracks.mjs`. Locked tracks carry `(locked yes)` between `width` and `layer`; tools with a naive
   regex do not see them and route through them (shorts). The bundled scripts tolerate it; unlock anyway before mixing
   tools. Reopen the board in the MCP.
7. **Leftovers**: `route_leftovers.mjs` (everything DRC still reports open, one at a time, A* on 0.1 mm grid,
   `ROUTE_AVOID` boxes for areas to spare), `tie_pins.mjs` (a pad to the nearest via / THT pad of its net).
8. **GND into one piece** (vias default to the net class's size; GND in no class = 0.6 / 0.3, pass `--via 0.8` for
   bigger): rounds of `drc.mjs --refill` + `gnd_graph.mjs --apply --tie` until `gnd_graph.mjs` says one
   piece; `stitch.mjs` for a stitching grid away from other nets, keep-outs and power zones; `islands.mjs` lists pour
   islands without a via.
9. **Local fixes as JSON** (`calls/9x_*.json` + `board_edit.py`): drop by exact end points (`drop_seg`), by net in a box
   (`drop_net_box`), vias (`drop_via`), new paths and vias. Seconds per fix instead of a 15-minute re-run. Keep a copy
   of the board before each (`build/`), DRC after each, reopen in the MCP.

A full pipeline script (`examples/sm3_hat/route_all.ps1`) runs steps 1-8 in ~15 min; re-running it discards step 9's
fixes, so after the first complete board work only with fix files.

## The grid router (`route_net.mjs`)

* `node route_net.mjs --project P <net> x1 y1 L1 x2 y2 L2 [--width w] [--single-layer] [--fresh] [--avoid boxes]`
  -> MCP calls (`route_trace` / `add_via`) appended to `build/calls/75_manual.json`; apply with `apply_calls.mjs`
  (straight into the file, seconds) or `mcp.mjs batch`. Width, clearance and via size default to the net's class in
  the `.kicad_pro`. Obstacles: every pad (exact shapes), track (locked ones too), via, power zone, keep-out, avoid boxes.
  The wrappers (`route_list`, `route_leftovers`, `tie_pins`, `tie_gnd`) take `--direct` (write the file, no MCP) and
  `--dry` (plan only).
* The router frees 0.4 mm around each end point, so its first steps can pass a neighbouring pad at 0.18-0.19 mm: run
  `drc.mjs --refill` after routing and `fix_clearance.mjs` on what it reports.
* `--probe <net> "x,y;..."` via spots that clear everything; `--why "x,y;..."` what blocks a point (use it on every
  NO PATH: usually the start sits inside a fenced pin's clearance - start from the pad centre).
* Its output is a 0.1 mm staircase: fine for leftovers, poor for power or visible buses - draw those as straight
  polylines (`board_edit.py`).
* **Review every result**: reject detours (a +3V3 leftover came back as 43.5 mm with 4 vias; a GND "tie" as 81 mm with
  8 vias) and redraw short by hand. A GND tie is a short stub or a via, never a detour (`--tie` rejects > 10 mm).
* Apply a router's output as a whole: filtering its calls (keeping only tracks) dropped the vias and broke layer changes.

## Traps (each happened)

| trap | rule |
|---|---|
| A generator crashed and the pipeline applied the **stale** call file from the previous board (5 vias in wrong places) | generators delete / overwrite their output first; the pipeline checks exit codes before applying |
| A writer produced a malformed zone; the MCP then loaded it, its Python state broke, it needed a restart | after every file writer, load-check with `kicad-cli pcb drc` before the MCP sees the file; keep a backup per step |
| An abandoned background chain kept running for hours with a save step behind it | stop every task of an abandoned chain; list node / python / java processes; compare the board with its backup |
| Edits made on disk while the board was open in KiCad: KiCad's save brought the old tracks back | check for the `.lck` file; ask the owner to close the board (without saving), revert after |
| `delete_trace` (MCP) by position removed the neighbouring track | delete by exact coordinates in the file |
| Zone outlines edited by regex: stored coordinates had float noise (133.699999) | edit zones through pcbnew, or match with a tolerance |
| `kicad-cli pcb drc` exits non-zero when it finds errors; a script's catch skipped the report | read the JSON report whatever the exit code |
| PowerShell `cmd | Select-Object -First 1` killed a writer mid-run | never truncate the output of a command that writes files |
| A keep-out over header rows also blocked their signal stubs | draw stubs before adding the keep-out |
| Optional circuitry (a buffer block, an enable FET) left 56 connections open | offer the owner to drop optional blocks on a congested board (Freerouting 13 min -> 3 min after) |

## Judging a routed board

Vias (count per group), track length per net group, longest detours, supply widths along their whole length
(`power_audit.mjs`), foreign tracks in pours (`zone_crossings.mjs`), GND one piece (`gnd_graph.mjs`), DRC warnings
too (dangling / co-located vias). Then the `pcb-current-check` skill for the power nets. Compare with the previous
board in a table (the owner reads numbers: "vias 102 -> 80, VBAT_LOGIC 101 mm at 0.2 mm -> 27 mm at 1.0 mm").
