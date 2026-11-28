# Case study: the SM3 hat pipeline as it was run

The board this procedure was learnt on. The generators are in `examples/sm3_hat/` of the repository; scripts in
`../scripts/`. Numbers are measured from the run unless marked computed.

## 1. The pipeline as actually run

Folder: `hardware/sm3_hat/` (`tools/`, `tools/calls/`, `tools/lists/`, `build/` backups, `fab/`, `render3d/`).

0. **Setup**: `.mcp.json` entry; `node tools/mcp_bridge.mjs` (background); `mcp.mjs schema <tools>` to read schemas.
1. **Design as data**: `gen_schematic.mjs` holds every part, value, footprint, MPN, DNP and net (from the spec and the
   firmware pin map) -> `calls/10_schematic.json` + `build/design.json`; checks no single-pin nets.
   Column helper places symbols in blocks with titles; A2 sheet (paper set by text edit).
2. **Schematic build**: `build_schematic.ps1` writes an empty KiCad 10 skeleton (`version 20260101`, A2), runs the
   call file through the bridge (~10 min), `set_dnp.mjs`, `erc.mjs`.
   * Gate **ERC**: `kicad-cli sch erc` -> 0 errors, 1 warning (`lib_symbol_mismatch` U5).
   * Gate **netlist**: `verify_netlist.mjs` exports KiCad's netlist and compares pin by pin with `design.json`
     (324/324 final; earlier 434/434, 453/453, 443/443) and prints the GPIO -> function table read back from KiCad.
   * `kicad-cli sch export pdf` -> `sm3_hat_schematic.pdf`; previews rendered and looked at.
3. **Floor plan approval**: SVG floor-plan widget for the owner (first), later AskUserQuestion with ASCII previews;
   placement pictures `placement_top.png` / `placement_bottom.png` (`render_board.py placement`, kicad-cli PDF ->
   PyMuPDF) sent before routing.
4. **Placement**: `gen_placement.mjs` (all positions in board frame, own courtyard/THT tables, overlap and outline
   check) -> `calls/40_place.json`; `calls/30_board.json` (new board from schematic, outline, rules) then
   `40_place.json` applied twice; `check_courtyard_overlaps`; `kicad-cli pcb drc` on the placed board (no courtyard /
   hole / clearance errors).
5. **Power copper**: `pads.mjs` -> `gen_copper.mjs` -> `calls/60_copper.json` (net classes, pours, stubs, cap vias, SIG
   stubs) -> `patch_zones.mjs` (GND thru_hole_only, antenna keep-out on both outer layers) -> reopen -> `drc.mjs
   --refill`.
6. **Pre-routing** (tight and structural nets): `route_list.mjs lists/sense.txt` (INA226 Kelvin lines), `hand_route.py`
   (logic power at width, IMU SPI, PWM bus, FR/RR, U1TX/U1RX; locked), reopen, `tie_gnd.mjs` (GND via per enclosed
   GND pad/island).
7. **Autoroute**: `route_keepouts.mjs add` + `add_keepout.mjs` (header rows F.Cu, rear GND bus B.Cu, left strip B.Cu)
   -> `calls/70_autoroute.json` (Freerouting, excludeNets power + GND, maxPasses 40, timeout 1200) ->
   `route_keepouts.mjs remove` -> `patch_rules.mjs` (widen < 0.2, edge 0.3) -> `unlock_tracks.mjs` -> reopen.
8. **Leftovers**: `route_leftovers.mjs` with `ROUTE_AVOID` boxes; GND pieces: 3 rounds of `drc.mjs --refill` +
   `gnd_graph.mjs --apply --tie`; final `drc.mjs --refill --nets`, `gnd_graph.mjs`.
   `route_all.ps1` runs 4-8 (~15 min); re-running it discards later hand fixes.
9. **Hand fixes as JSON** (after the pipeline): `calls/81..89` (MCP calls / `apply_calls.mjs`), then
   `calls/90_fix.json ... 96b_fb.json` via `board_edit.py` (drop_seg, drop_net_box, drop_via, path, via) -> reopen,
   DRC after each. Backups `build/sm3_hat.pre90 / pre92 / ... .kicad_pcb` before each.
10. **Gates on the board**:
    * **DRC**: `kicad-cli pcb drc --refill-zones --save-board` -> 0 errors, 0 unrouted (76 silk warnings left).
    * **Parity**: `kicad-cli pcb drc --schematic-parity` -> 0 issues.
    * **GND connectivity**: `gnd_graph.mjs` -> one copper piece (union-find over filled polygons, pads incl. ring test
      for THT, vias, tracks).
    * **Power audit**: `power_audit.mjs` (thin runs on power nets judged one by one).
    * **Current check**: `current_check.py` (now the `kicad-power` plugin skill `pcb-current-check`, cases in
      `tools/current_cases.json`): RAIL_IN 30 A 8 mV 0.25 W peak 13.5 A/mm (0.4 mm2 > 7); VSL_F/VSR_F 15 A 3 mV;
      VSERVO_L/R 15 A 7-7.5 mV; GND 50 A 20 mV 0.67 W 15 A/mm (0.7 mm2 > 7); battery nets 20 A 1-4 mV. Computed.
    * **Visual**: `render_board.py copper` (cu_F/cu_B), crops around problem areas, `kicad-cli pcb render --side
      top|bottom --quality high` (+ iso) into `render3d/` (minutes; DevKit/IMU/buck have no 3D models).
11. **Silkscreen**: `silk_labels.json` + `silk_labels.py` (group `pin_notes`, hides replaced references), DRC silk
    check, 3D render check.
12. **Fab**: `set_stackup.mjs` (2 layers, 1.6 mm, 2 oz) -> `export_fab.ps1` (~20 s): DRC gate (`--refill-zones
    --schematic-parity --severity-all`; stops on errors, unrouted or parity), Gerbers (`--check-zones
    --subtract-soldermask`, F/B Cu, Paste, SilkS, Mask, Edge.Cuts), Excellon drill (mm, absolute origin, PTH/NPTH
    separate, report), zip, BOM to buy (grouped, DNP and board-only items removed, connectors merged) + full BOM with
    DNP column, position CSV (both sides, mm, `--exclude-dnp --use-drill-file-origin`), `fab/README.md` order notes.
    Gerbers not checked in a Gerber viewer (said so). STEP not made. LCSC numbers not looked up.
13. **Docs / memory**: `README.md` (status table, tool table, measured dimensions, layout decisions, routing plan,
    net classes, current check, pin notes, pin map read back from the netlist, circuit, numbers, differences from the
    spec, to-confirm list); memory `pcb-hat-preferences.md`; nothing committed.
14. **Packaging**: `plugins/kicad-power` (skill `pcb-current-check`: `SKILL.md`, `scripts/current_check.py`,
    `scripts/net_pads.py`), `.claude-plugin/marketplace.json`, `.claude/settings.json` enabling it; standalone repo
    `kicad-power` with `install.py` (Claude, Codex `~/.agents/skills/`, OpenCode
    `~/.config/opencode/skills/`, Antigravity `~/.gemini/config/skills/`), `scan_secrets` clean, `gh auth login --web`
    (token had expired), `gh repo create --public`, `gh auth setup-git` (first push failed without git credentials),
    MIT LICENSE.

Timings summary: schematic build 8-10 min; board pipeline ~15 min; Freerouting 1-13 min; route_leftovers can exceed
10 min; current check ~20 min for 10 nets at 0.1 mm (GND ~10 min); 3D render a few minutes; fab export ~20 s; a hand
fix by `board_edit.py` / `apply_calls.mjs` a few seconds (vs. minutes through MCP).

---------------------------------------------------------------------------------------------------------------------

## 2. Routing methods ("self-wiring")

### 5a. Freerouting via MCP
See 3c. Used for the bulk of signal nets after pre-routing. Needs: excludeNets for poured nets, temporary keep-outs
over pours / header rows / GND bus, locked hand routes, post-widening of necks, unlock afterwards. Alone on the
re-layout it left 31-38 open; with locked hand routes 13-15.

### 5b. Own A* grid router `route_net.mjs`
* 0.1 mm grid, F.Cu / B.Cu, clearance 0.2, via 0.6/0.3, own-net copper free to cross; obstacles: every pad (exact
  shapes for via probes), track, via, zone of priority >= 1 (power pours), antenna keep-out, rule areas.
* Usage `node route_net.mjs <net> x1 y1 L1 x2 y2 L2 [--width w] [--fresh] [--single-layer]`; appends `route_trace` /
  `add_via` calls to `calls/75_manual.json`; apply through MCP (`mcp.mjs batch`) or straight into the file
  (`apply_calls.mjs`, seconds; sheet coordinates).
* `--probe <net> "x,y;..." [--pierce]` lists via spots that clear everything; `--why "x,y;..."` prints what blocks each
  point; `ROUTE_AVOID="x0,y0,x1,y1,Layer;..."` extra no-go boxes; `--inner-vias` (4-layer).
* Wrappers: `route_list.mjs <list.txt>` (ordered list, each applied before the next), `route_leftovers.mjs [--gnd]
  [--only NET,..] [--pads R39.2,..]` (everything DRC reports open, one at a time), `tie_pins.mjs U3.7 .. [--drop
  "x,y;.."]` (pin to nearest via / THT pad of its net, optionally ripping the fencing track).
* Weak points: staircase output; slow per connection (reloads the board); NO PATH on boxed-in pins; long detours
  (43.5 mm / 4 vias, 81 mm / 8 vias) must be rejected; misses locked tracks (regex).

### 5c. GND tools
* `tie_gnd.mjs`: GND via per pour island at its deepest interior point (probe-checked; may pierce a power pour on
  the other layer), or short track from a lone pad to the nearest via spot.
* `gnd_graph.mjs`: union-find over GND fills, pads, vias, tracks; reports stray pieces; `--apply` one via per stray
  piece where a spot lies inside the stray polygon and a main polygon on the other layer (>= 0.6 mm from both
  outlines, probe-checked); `--tie` short single-layer stub <= 10 mm; `--near x,y,r` lists main-GND vias / THT pads /
  fill points for hand ties.
* `stitch.mjs [--pitch 4] [--no-grid --at "<json>"]`: stitching grid away from other nets, keep-outs and power zones
  (4-layer: 173 planned at 4 mm; 2-layer: 155). `islands.mjs`: GND islands without via / THT pad.
* GND pour priority 0, `connect_pads thru_hole_only` (solid SMD, thermal THT), J13 GND solid (`zone_connect 2`);
  `.kicad_dru` min_resolved_spokes 1 for J17/J19 GND pins.

### 5d. Hand routes `hand_route.py` (pcbnew)
Polylines per net on one layer, a via changes layer; removes earlier tracks of the same nets (re-runnable); written
locked. Plan for the re-layout: VBAT_LOGIC 1.0 mm F.Cu 27 mm no via; +5V_BUCK / +5V 0.8 mm F.Cu; +5V_AUX 0.8 mm B.Cu
under the module; IMU SPI five parallel F.Cu lanes (0 vias, was 5); RST on B.Cu; FL/RL six-lane B.Cu bus under the
DevKit to six vias then F.Cu fan to the 1 k pads; FR B.Cu through the IMU header gaps, one via each; RR straight F.Cu
diagonals; U1TX/U1RX lanes; +3V3 0.4 mm beside the keep-out. First apply had one conflict (VBAT_LOGIC vs C13) fixed by
a jog; result 180 segments, 10-13 vias, 0 DRC errors before Freerouting.

### 5e. JSON board edits `board_edit.py` and friends
`{"drop_seg": [[NET,x1,y1,x2,y2]], "drop_net_box": [[NET,x0,y0,x1,y1]], "drop_via": [[NET,x,y]], "path": [[NET,"F"|"B",
w,[[x,y],..]]], "via": [[NET,x,y]]}` (board frame, vias 0.6/0.3). Fix files 90 (U1/U2 sense + supply copied from the
old board, +3V3 branch moved, U1RX via), 91 (rear-right +3V3 over B.Cu between FL tracks, 2 vias), 92/93 (U3 corner like
the old board: GND under the chip to a via, VS/A0 on B.Cu, SDA vias; RL-K shifted 0.75 mm), 94 (GND via, island via
dropped), 95 (dangling vias), 96/96b (fallback buck under the module, FB track moved to y 9.2). Reusing the old board's
tracks for an unchanged area ("reuse what the old board had there") saved iterations. Other file tools: `drop_seg.mjs`,
`drop_via.mjs`, `set_pad_net.mjs`, `widen_net.mjs <net> <w>` (DRC-guided), `fix_clearance.mjs`, `apply_calls.mjs`,
`unlock_tracks.mjs`, `swap_j13.py` (footprint swap keeping path, nets, fields), `near.mjs x y r [layer]` (copper
around a point).

### 5f. Keep-outs for Freerouting
`route_keepouts.mjs add|remove` (rule areas named "route-keepout ..." over every outer-layer power zone; tracks and
vias not allowed, pour allowed); `add_keepout.mjs "x0,y0,x1,y1,Layer" ...` (pipeline boxes: `17.5,50.65,42.3,59.8,F.Cu`,
`55.2,50.65,77.0,59.8,F.Cu`, `17.0,56.65,78.0,59.8,B.Cu`, `0.5,8.5,6.5,50.5,B.Cu`). Pitfalls: malformed zone writer
corrupted the board (2a.13); keep-outs must be removed before DRC; stubs inside them pre-drawn (2c.35).

### 5g. Numbers before / after
* 4-layer attempt (11-26 morning): ~180 GND stitching vias + 24 polymer-cap vias; DRC 1 error / 1 unrouted at the
  usage-limit stop; later 0 unrouted, 1 error; kept as `build/sm3_hat.4layer_final.kicad_pcb`.
* First finished 2-layer board (11-26 13:36): DRC 0/0, 1246 segments, 102 vias (some 0.15 mm tracks).
* Re-layout (11-27): 819 segments, 80 vias (79 after dangling removal; fab README says 79), total track 1945 -> 2004 mm.
  Per group (before -> after): PWM 502 mm/16 vias -> 681 mm/9; IMU SPI/RST 214/5 -> 212/0; I2C 255/11 -> 296/11; UART
  163/6 -> 157/7; +3V3 233/16 -> 242/7; VBAT_LOGIC 101 mm/4 vias at 0.2 mm -> 27 mm/0 vias at 1.0 mm; GND
  stitching/ties 32 -> 34.
* Unrouted after Freerouting on the re-layout: 38 (alone) -> 22 with locked hand routes (incl. GND) -> 0 after
  leftovers, ties and fix files 90-96b.
