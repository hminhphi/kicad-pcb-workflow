# Lessons: every mistake made once, and the rule it left

From the design of a 95 x 60 mm two-layer robot controller board (ESP32-S3 DevKit, 12 servo headers, BNO08x IMU, 5 V
buck, two fused 15 A servo rails, three INA226) with KiCad 10.0.8, KiCAD-MCP-Server v2.9.0, Freerouting 2.5.0, on
Windows 11, 2026-11-26 .. 28. Script names refer to `../scripts/` (the original project's `tools/`). Format:
what happened -> cause -> fix -> **rule**.

## Mistakes and fixes

Format: what happened -> cause -> fix -> rule.

### 2a. MCP server / bridge

1. Session could not call `mcp__kicad__*` tools after adding `.mcp.json` -> the Claude Code session started before the
   server was configured -> wrote `tools/mcp_bridge.mjs` (keeps the server alive, HTTP on 127.0.0.1:8791: `/health`,
   `/schema?names=`, `/call`, `/batch`) + `tools/mcp.mjs` client (`schema`, `call`, `batch <calls.json>
   [--keep-going] [--max N] [--quiet] [--from N]`) -> **rule: a new MCP config needs a new session; a bridge lets
   scripts call the tools and makes every step a replayable JSON call file.**
2. `node mcp.mjs call create_project '{\"path\":...}'` -> `SyntaxError: Expected property name` -> PowerShell
   mangles inline JSON quoting for native args -> put every call in `calls/NN_name.json` -> **rule: never pass JSON
   inline through PowerShell; use call files.**
3. First schematic batch: `fetch failed ... UND_ERR_HEADERS_TIMEOUT` -> Node fetch gives up after 300 s without
   response headers; the batch ran longer (server kept going) -> mcp.mjs switched to `node:http`, one request per call
   -> **rule: long MCP calls (autoroute 10+ min, big batches) need a client without the 300 s header timeout; send one
   call per request.**
4. `batch_add_and_connect` ignored `unit` -> every 74AHCT125 gate became unit A; ERC 113 errors (pin_not_connected,
   pin_not_driven on U7/U8 pin 2) -> verified on a scratch schematic (`build/unit_test.json`), then split
   into `batch_add_components` (with unit) + `batch_connect` (labels) in chunks of 20 -> **rule: test multi-unit parts
   on a scratch schematic; do not use batch_add_and_connect for multi-unit symbols.**
5. MCP `run_erc` prints only the first 30 violations -> `erc.mjs` runs `kicad-cli sch erc` and groups all -> **rule:
   use kicad-cli for ERC/DRC reports.**
6. No MCP tool for DNP -> `set_dnp.mjs` writes `(dnp yes)` into the .kicad_sch for parts listed in `design.json`
   ("26 symbol units changed; 14 parts marked DNP") -> **rule: DNP by text edit after the build.**
7. `update_symbol_from_library` call failed until `libraryName` was given (schema printed); the
   `lib_symbol_mismatch` warning on the project buck symbol U5 remained to the end (1 warning in every ERC).
8. Each schematic label costs ~2 s (MCP rewrites the whole file per label): 165 symbols / ~440 labels = 8-10 min per
   rebuild; the owner asked "is it hanging?" -> monitored file size / symbol / label counts and reported progress
   ("140/165 symbols, 346 labels, ~3 min left") -> **rule: batch schematic changes; announce rebuild time; patch small
   schematic changes in place (e.g. `batch_connect` two labels, `edit_schematic_component`) instead of rebuilding.**
9. Bottom-side placement: `batch_move_components` mirrors the rotation when it flips a part to B.Cu -> apply
   `calls/40_place.json` **twice** on a fresh board (second pass sets the angle as given) -> rule recorded in
   `gen_placement.mjs`.
10. KiCad GUI had the board open (`~sm3_hat.kicad_pcb.lck`) -> `batch_move_components is unavailable for an IPC-owned
    session`(`sessionBackend: ipc`); earlier, tracks deleted on disk reappeared (KiCad's save overwrote the file
    edits) -> asked the owner to close the PCB editor without saving, then `open_project` again -> **rule: check for
    `*.lck` before any write; the GUI owning the board switches the MCP to IPC mode and a GUI save overwrites disk
    edits.**
11. The MCP keeps its own in-memory board and `save_project` writes it; after a disk edit (scripts) the MCP would write
    back the old board. Later server versions refuse: `Refusing batch move: the on-disk board changed externally.
    Reload the board` -> after every disk edit run `calls/35_reopen.json` (`open_project`) -> **rule: disk edit
    -> reopen in MCP -> MCP edit -> save -> disk edit ... never interleave without a reopen.**
12. `delete_trace` by position deleted the nearest track, not the intended one ("MCP xoá nhầm") -> wrote
    `drop_seg.mjs` (exact end points, 0.01 mm tolerance; `net:/NET` and `net:/NET@box[,layer]`) and `drop_via.mjs` ->
    **rule: delete copper by exact coordinates in the file, not by MCP position lookup.** Also: the MCP deletes vias
    only per net; `drop_seg` net-box did not remove vias (needed `drop_via` separately); duplicate vias resulted.
13. `route_keepouts.mjs add` wrote a malformed zone (polygon points regex) -> `Failed to load board: Expecting net,
    layer/layers ... Got 'zone' ... line 32510` and then `open_project loaded the board but the SWIG proxy is dehydrated
    and recovery failed ... restart the MCP server` -> fixed the parser to collect `(xy ..)` items of a balanced
    `(polygon` block; killed the bridge and the server's python, restored `build/sm3_hat.zones.kicad_pcb`, restarted
    -> **rule: after any file writer, load-check the board with kicad-cli (`pcb drc`) before handing it to the MCP; a
    bad file poisons the MCP's python (restart needed). Keep a backup before every step.**
14. The original background chain of that failed attempt was never stopped; its `route_keepouts.mjs
    remove` hung for ~8 h CPU and had a save step behind it. Found only when the owner asked "đang chạy đúng không" ->
    `TaskStop`, `fc /b` board vs. `build/sm3_hat.final_2layer.kicad_pcb` = identical -> **rule: when abandoning a
    chain, stop every background task of it; list node/python/java processes before declaring done.**
15. The bridge background task later exited with code 1 (2026-11-28 09:20); fab export did not need it -> restart only
    when MCP work resumes.
16. MCP `add_gnd_stitching_vias` does not know the antenna keep-out or power zones -> own `stitch.mjs` (reads zones and
    keep-outs from the board, 0.7 mm margin).
17. MCP cannot set zone pad connection per type or per pad, nor keep-out rule areas -> `patch_zones.mjs` (GND
    `connect_pads thru_hole_only`, antenna keep-out) and per-pad `(zone_connect 2)` by text edit.
18. MCP has no tool to change a pad's net after a pin swap -> `set_pad_net.mjs U3.9=/VSL_F ...`.
19. "the MCP's own refill can crash" -> `drc.mjs --refill` uses `kicad-cli pcb drc --refill-zones --save-board`.

### 2b. Freerouting (through MCP `autoroute`)

20. First 4-layer run (with the optional 5 V buffer block): 645 s, 1626 tracks, 171 vias, 56 unrouted, then
    **199 track_width errors**: Freerouting necks tracks to 0.10-0.15 mm at fine-pitch pins (3 x 0.1, 5 x 0.12,
    280 x 0.15 mm) although the DSN said width 200 -> `patch_rules.mjs` widens every segment < 0.2 to 0.2 and
    sets copper-to-edge 0.3 mm; that created 18 clearance errors (0.17-0.19 mm) -> `fix_clearance.mjs` narrows exactly
    the reported segments by twice the shortfall (not below 0.15) and lowers the board's min track width to the
    narrowest left -> **rule: always post-process Freerouting widths; prefer DRC-guided narrowing over blanket rules.**
21. Freerouting ignores copper zones as obstacles: 217 foreign segments/vias inside power pours (`zone_crossings.mjs`),
    cutting pours apart -> `route_keepouts.mjs add|remove` puts temporary rule areas (no tracks, no vias, pour allowed)
    over every power zone on outer layers before autoroute and removes them after (35 crossings left) -> **rule: keep-
    outs over pours during autorouting.** Later added `add_keepout.mjs` boxes over servo header rows (F.Cu GND must stay
    one piece) and the rear-edge GND bus (B.Cu).
22. Second/third passes with `routeNets` + `In2.Cu` at `layerTraceCosts {In2.Cu: 8}` still left ~56 unrouted; the grid
    router then reported NO PATH for 15 connections including main PWM nets -> removed the optional 5 V buffer block
    (3 x 74AHCT125 DNP, 12 jumpers, 12 pull-downs) -> Freerouting time dropped from 13 min to < 3 min, 27 unrouted
    -> **rule: optional/DNP circuitry still costs routing space; drop it when the board is congested (with owner OK).**
23. A longer run (`maxPasses 100`, timeout 1500) from the pre-routed board gave a worse result (33 open) than the best
    patched board -> restored `build/sm3_hat.run3_patched.kicad_pcb` -> **rule: more passes is not better; keep the
    best board file and compare.**
24. Re-layout run: Freerouting finished in about one minute but left 38 open; the SES had no route at all for some nets
    (e.g. PWM_RL_HIP). Direct run of the jar with 200 passes, log read: fanout passes add vias (95 SMD pins fanned out
    in pass 1), the auto-router stops after ~18 passes without improvement (started 136 unrouted, 53.84 s, final 31
    unrouted), and **"Skipping optimization stage: the board has 31 unrouted connection(s) (optimizer only runs on
    completely routed boards)"**; the log also reported "the job allocated 32.16 GB of memory so far". Settings file:
    `%APPDATA%\freerouting\freerouting.json` -> **rule: Freerouting alone does not finish a dense 2-layer board and
    never optimises an incomplete one; hand-plan the structural nets first.**
25. Hand routes written **locked** (`t.SetLocked(True)`) so Freerouting exports them as protected -> Freerouting then
    left 13-15 open instead of 31, hand routes intact. **But** `(locked yes)` is written between `(width)` and `(layer)`
    in KiCad 10, so the regexes of route_net / gnd_graph / power_audit / widen_net did not see those tracks ->
    `tie_gnd` and the grid router put GND vias / +3V3 tracks across them: `shorting_items Via [/GND] ... Track
    [/PWM_RL_HIP]`, `Track [/+3V3] ... Track [/VBAT_LOGIC]` -> `unlock_tracks.mjs` after Freerouting,
    restored the pre-step board, re-applied -> **rule ("locked-track trap"): parse KiCad records as balanced
    s-expressions with fields in any order, or unlock before running text tools.**

### 2c. Own grid router and tie tools

26. `route_net.mjs` first version: `FATAL ERROR ... JavaScript heap out of memory` after 225 s -> Float32
    gScore rounded costs, `g + c < gScore` stayed true, nodes re-pushed forever -> Float64 + closed set + 1e-9 epsilon;
    the same query then answered in 1 s -> **rule: A* needs a closed set and float64 costs.**
27. `route_leftovers.mjs` loop exceeded 600 s and was moved to background; also NO PATH often because the start point
    sat on a pad of a fenced pin -> `--why "x,y;..."` diagnostic mode (what blocks each cell), `--probe` via spots with
    exact pad shapes, `ROUTE_AVOID` env boxes, `--single-layer`, `--pierce`/`--inner-vias` for 4-layer.
28. Grid router drew a +3V3 stub 0.087 mm from a GND pad (start point already too close) -> redrew by hand
    (`fix_3v3_stub.mjs`) -> **rule: start/end points inside a clearance zone defeat the router; snap to pad centres.**
29. The grid router ignored the 1.0 mm width of VBAT_LOGIC (it read locked tracks wrongly, see 25) -> short.
30. Grid-router output is a 0.1 mm staircase (many tiny segments, 45-degree steps); used for power pre-routes in
    `lists/power.txt` it looked poor -> replaced by `hand_route.py` straight polylines.
31. U3's +3V3 leftover: router produced a 43.5 mm detour with 4 vias -> rejected, replaced by a short hand path
    (`calls/92_u3.json`) -> **rule: review every router result's length and via count; reject detours.**
32. `gnd_graph --apply --tie` tied a stray GND pad with an 81.2 mm track and 8 vias, and its call filter kept
    only `route_trace` calls, dropping the `add_via` layer changes -> broken multi-layer tracks -> restored the
    autorouted board; tie now `--single-layer`, rejects anything > 10 mm, keeps all calls -> **rule: a GND tie is a
    short stub, never a detour; apply router output as a whole.**
33. `stitch.mjs` crashed (no pad radius for the TerminalBlock footprint) but the pipeline then applied the **stale**
    `calls/80_stitch.json` from an earlier board -> 5 vias in wrong places -> removed them; radius added; apply
    only if the generator exited 0 -> **rule: generators must delete/overwrite their call file or the pipeline must
    check the exit code before applying.**
34. `tie_gnd` / tie_pins could not reach INA226 GND pins (U2.7, U3.7, U4.7) and U10.3: boxed in by sense / +3V3 tracks
    on both layers ("NO SPOT for a via within 4.5 mm") -> hand fixes: GND under the chip to a via, lift the fencing
    track and re-route it, change U4's address pins (0x44 -> 0x42, A1 = GND, A0 = SDA) so +3V3 no longer had to run
    between U3 and U4 and split the GND pour (also `set_pad_net.mjs` + schematic label edit + generator) -> **rule:
    on 2 layers, every SMD GND pin needs its own via planned at placement; strap pins can be re-chosen to free
    routing (when firmware does not depend on them).**
35. Header keep-out over the servo header rows also blocked the 12 signal stubs 1 k/47 k -> header pin 1 (NO PATH for
    SIG_*) -> SIG stubs pre-drawn in `gen_copper.mjs` (F.Cu, width 0.3) -> **rule: draw the stubs inside a keep-out
    before adding the keep-out.**
36. RAIL_IN column poured on both F.Cu and B.Cu split the board in two (I2C / +3V3 / PWM NO PATH) -> F.Cu column
    removed; B.Cu column alone 9.8 mm (28 A at 20 degC, 2 oz) -> **rule: on 2 layers a wide power pour on one layer
    only; keep the other layer free for crossings.**
37. INA226 sense lines unroutable in the wrong order -> route the fuse-side (Kelvin) pins first, `lists/sense.txt`
    with `route_list.mjs`, plus `gen_sense.mjs`; later swapped U3 IN+/IN- (pins 9/10) to uncross, then reverted when
    the FETs were removed -> **rule: route Kelvin sense pairs by hand first, in a non-crossing order.**
38. Starved thermals: J19.2 and J17.1 GND on B.Cu (1 spoke, or spoke to an isolated island), J2-22 on F.Cu -> custom
    rule file `sm3_hat.kicad_dru`: `(rule "GND header pins: one spoke" (condition "A.Type == 'Pad' && A.NetName ==
    '/GND' && (A.memberOfFootprint('J17') || A.memberOfFootprint('J19'))") (constraint min_resolved_spokes 1))`.
    `A.Parent.Reference == 'J17'` never matched (tested condition by condition) -> **rule: in .kicad_dru use
    memberOfFootprint(); test a rule with a global version first.**
39. Duplicate / dangling vias left by routers (`via_dangling`, `holes_co_located`, `hole_to_hole` warnings) -> dropped by
    position (`calls/95_dangling.json`) -> **rule: read DRC warnings, not only errors, after each routing step.**

### 2d. Placement / footprints / measurements

40. pcbnew `FootprintLoad` on a library footprint popped a KiCad assert dialog (`kimathLogOverflow ... Overflow
    converting value 22518277318836388`) and hung the script -> killed the python process; `fp_sizes.py` now
    parses `.kicad_mod` text (courtyard box, pads) -> **rule: read library footprints as text in automation.**
41. XT60/XT30 footprints in KiCad's library have pad 1 = minus; the first schematic had them reversed -> swapped in the
    generator after reading the footprint files -> **rule: check connector pad polarity in the footprint, never assume
    pad 1 = plus.**
42. DevKit row spacing unknown (clones: 22.86 vs 25.4 mm) -> agent first kept both rows; owner gave 10 x 2.54 = 25.4 ->
    **rule: ask for or measure module pitch before placement.**
43. IMU and buck dimensions from photos: `measure_imu_photo.py` (10 header holes at 2.54 mm as the ruler; result fits
    within 0.02 mm) first found 0 holes (colour thresholds), tuned; `measure_buck_photo.py` (reading error ~0.3 mm),
    made an enlarged gridded crop to read holes -> **rule: use a known pitch in the photo as the ruler, report the
    reading error; leave slack (3.2 mm holes for M2.5).**
44. Placement checker (`gen_placement.mjs`, own courtyard table `CY` and THT table) reported OUTSIDE for mounting holes
    and servo headers (courtyards beyond the board edge), overlaps (L1/C21 0.1 x 0.5 mm; R47/TP6; R10-R13 0.06 mm with
    3.3 mm pitch -> 3.4), wrong TestPoint courtyard, and once a comment that cut a line (`no courtyard for
    MountingHole_3.2mm_M3`) -> **rule: run an overlap/outline check on the generated placement before sending it to
    the MCP; MCP `check_courtyard_overlaps` is a second opinion.**
45. F4's real pad bbox (y 5.3-8.7) was larger than assumed: fallback-buck FB track too close (clearance error) -> read
    pad bboxes with pcbnew, moved the track to y 9.2 at 0.2 mm -> **rule: get pad geometry from the board, not
    memory.**
46. IMU caps C10/C11 rotated to put +3V3 toward the header, then back (GND toward the header) because J19-2 GND became
    isolated -> **rule: orient decoupling caps so GND faces the GND pin/pour.**
47. Owner's complaint (item 22): VBAT_LOGIC 101 mm, 0.2 mm between header pins; buck 50 mm from the battery ->
    re-layout: buck beside the battery pads, DevKit at a corner turned 180 deg (antenna at the edge, 5 V pin next to
    the buck): VBAT_LOGIC 27 mm of 1.0 mm, no via; vias 102 -> 80. Consequence: IMU turned 180 deg -> firmware IMU
    mount must be recalibrated (owner's earlier "holes toward the head" reversed). **Rule: place the power chain in
    flow order next to its input; check which pins of a module face which way before fixing its orientation.**
48. Servo header order changed to follow the turned DevKit's pin order (FL K,T,H | RL H,T,K | FR K,T,H | RR K,T,H) so
    no PWM track crosses another (PWM vias 16 -> 9; PWM length 502 -> 681 mm). **Rule: order connector pins by the
    MCU pin order to make a planar bus.**
49. J13 6.8 V input: XT30 ("15 A cont / 30 A peak from memory, not checked") -> KF301 / Phoenix MKDS 5.08 mm terminal
    (listings 10-16 A, not verified) -> at 20 A replaced by `WirePads_2x_THT_D2.3mm_Stacked` (GND 6.5 x 4.2, +6V8 5 x 5,
    2.3 mm holes, 7.2 mm apart, stacked not side by side so >= 2.7 mm from polymer caps, 3 mm from INA226, 4 mm from
    0805s; both pads `(zone_connect 2)` solid) via `swap_j13.py` -> **rule: connector current ratings must be
    looked up; above ~15 A use plated wire pads; keep >= 3 mm from small parts.**
50. HY1707 MOSFET: web search gave 70 V, 80 A, TO-220 but not RDS(on)/Vth; a web-fetch subagent got 6 mOhm typ at
    Vgs 10 V; threshold / thermal data not found -> answer flagged as partial (10 V gate drive, ~17 V for high side,
    2.4-4 W at 20 A, needs heatsink; suggested buck EN pin instead).

### 2e. Copper / current

51. Power copper looked thin to the owner ("vì sao các dây đều nhỏ thế"): signal tracks are 0.2 mm on purpose; load
    current is in pours; the copper render coloured the whole board one colour -> render F/B separately; wrote
    `power_audit.mjs` (thin segments on power nets, as runs) and the IR-drop solver `current_check.py`.
52. Solver found real necks: VBAT pour 1.8 mm between R1 and J12 (20 A/mm) -> 4.5 mm (8.5 A/mm); RAIL_IN notch at J13
    (2.3 mm2 over limit -> 1.0); J13 GND pin with 4 thermal spokes carrying 30 A (2.7 mm2 -> 1.1 mm2 after solid
    connection) -> **rule: run an IR-drop / current-density check on every power net; thermal spokes on a 30 A pad are a
    hot spot.**
53. Editing zone outlines by regex failed: coordinates stored with float noise (133.699999 for 133.7) ->
    `outline not found` -> line-based `sed` on exact lines, later pcbnew zone outline edits -> **rule: edit zone
    outlines through pcbnew or match numbers with tolerance.**
54. `widen_net.mjs` first reported "no clearance error" while DRC had 5: `execFileSync` throws on DRC's non-zero exit
    and the catch skipped reading `drc.json` -> catch and read the report anyway; reset widths and rerun (12 of 20
    VBAT_LOGIC segments to 0.5 mm, 8 between header pins kept 0.2) -> **rule: kicad-cli drc exits non-zero when it
    finds errors; the JSON is still written.**
55. Class clearance 0.3 on Servo6V8 flagged gaps between INA226 pads -> class clearance 0.2, pour clearance 0.3.
56. Current-check runtime mis-estimated (blamed the zone refill; it takes ~1 s): at 0.1 mm grid a small net ~1 min, GND
    ~10 min, all 10 nets ~20 min; `--res 0.2` GND in 75 s with drop/loss within ~5 % but peak density 7.5 vs 17.6 A/mm
    -> hot spots must be read at 0.1 mm; run in background (Bash 600 s limit).

### 2f. Silkscreen, fab export

57. `silk_labels.py` second run crashed `'SwigPyObject' object has no attribute 'Reference'` after removing the old
    group (`board.Remove()` leaves raw proxies) -> hide references first, iterate `board.GetFootprints()` again; filter
    "swig/python detected a memory leak" noise -> **rule: in pcbnew scripts do footprint operations before removals.**
58. Labels at 0.7 mm below the 0.8 mm minimum; labels over header outlines / 47 k pads / reference fields; UART/I2C
    labels hidden under JST bodies (seen by the owner in the 3D render) -> heights 0.8-0.9 mm, moved, hid replaced
    references (J10-J13, J16-J18, J20-J31, TP*, R19-R42, J1/J2) -> silk warnings 131 -> 94 (later 76) -> **rule: after
    labels, filter DRC silk warnings that name the new texts; check the 3D render.**
59. Fab export DRC gate stopped on 1 parity issue: `footprint_symbol_field_mismatch` "Missing symbol field 'MPN' in
    footprint" J13 (the footprint swapped in by pcbnew lacked the symbol's fields) -> copy MPN / Manufacturer fields onto
    the footprint (`swap_j13.py` updated) -> **rule: after replacing a footprint in pcbnew, copy all symbol fields; run
    `--schematic-parity` before fab.**
60. Position file origin wrong on the first export -> aux axis origin set to the board's lower-left (sheet 100, 160)
    and `--use-drill-file-origin` -> **rule: set the place/drill origin explicitly.**
61. BOM: board-only items (mounting holes, test points, solder jumpers, wire/solder pads) and DNP removed; connectors
    with function values (FL_HIP...) merged per footprint + MPN -> 31 lines, 94 parts; LCSC numbers not looked up.
62. Stackup: pcbnew `GetStackupDescriptor().GetList()` -> `'SwigPyObject' object has no attribute 'GetList'` ->
    `set_stackup.mjs` writes the 2-layer 1.6 mm, 2 oz stackup as text (first version threw "no setup section" because of
    the line format, fixed) -> the Gerber job file then says 2 oz.

### 2g. Shell / tool-harness quirks (Windows)

63. PowerShell: inline JSON args broken (2); `Invoke-Expression: Missing '=' operator after key in hash literal`,
    `$(subexpression) is missing the closing ')'`, `Array index expression is missing or not valid` when embedding JS
    with `${}`/`[...]` in PowerShell strings -> use the Bash tool for `node -e` / python heredocs.
64. PowerShell `node x | Select-Object -First 1` stops the upstream native process early: it killed `gnd_graph --apply`
    mid-way -> never truncate the output of a command that writes files; truncate only report commands.
65. Git Bash converted `"/VBAT"` net arguments into Windows paths -> `MSYS_NO_PATHCONV=1`.
66. Bash `sleep 240; ...` blocked by the harness -> run long jobs with `run_in_background` and wait on notifications
    (or Monitor until-loops).
67. Commands > 600 s were moved to background automatically (current check, route_leftovers) -> start long steps in
    background from the beginning and say how long they take.
68. Python heredoc in Bash mangled backslashes in a `.ps1` line (`C:\Program Files\...`) -> rewrote the line with node
    and checked with `sed -n '43l'`.
69. `sed -n "$(grep ...)"` with an empty grep -> `unknown command: ','`; `sed -i` with a bad option -> guard greps.
70. Relative paths after a `cd` in an earlier Bash call: `Cannot find module ...\hardware\sm3_hat\widen_net.mjs`
    -> use absolute paths / Set-Location explicitly.
71. Edit/Write refused "File has been modified since read" (several times) -> re-read before writing.
72. Usage limit reached mid-routing (08:42) -> stop with a status: what is done, what is left; resumed later with
    `/model` switch.

## KiCad MCP server specifics (as used)

### 3a. Setup

* `.mcp.json` entry `kicad`: `type stdio, command node, args [<server>\dist\index.js],
  env {KICAD_PYTHON: C:\Program Files\KiCad\10.0\bin\python.exe, PYTHONPATH: C:\Program Files\KiCad\10.0\bin\Lib\
  site-packages, LOG_LEVEL: info}`. Smoke test with a small node client: server v2.9.0, protocol 2025-06-18, 250 tools.
* Server python deps checked in KiCad's python: kipy, sexpdata, skip (kicad-skip), PIL, fitz present; `cairosvg`
  missing (no libcairo-2.dll) - not needed for this work.
* Tools reached through `tools/mcp_bridge.mjs` (port 8791) + `tools/mcp.mjs` because the session predated the config.
  Every step is a JSON call list in `tools/calls/NN_*.json` (00 project ... 96b fixes), replayable with
  `node mcp.mjs batch calls/X.json --quiet --max N [--keep-going]`.
* Coordinates: the outline was added at x 100, y 100 (rounded rectangle 95 x 60, r 2), so KiCad sheet = board frame
  + (100, 100); board frame used by all scripts: origin front-left, x right, y to the rear.

### 3b. Tools used and how

| stage | MCP tools (count in the call files) | notes |
|---|---|---|
| project | `create_project` | then library search |
| library lookup | `search_symbols`, `batch_list_symbol_pins`, `search_footprints`, `get_symbol_info`, `schema` reads | used to choose symbols / footprints before writing the generator |
| schematic | `create_symbol` (buck module), `register_symbol_library`, `create_footprint` x3 + `register_footprint_library` (BuckModule_22.2x17_8pad, WireLink, SolderPads), `batch_add_components` x7 (chunks of 20, with `unit`), `batch_connect` x7 (net labels at pins, `labelType: label`), `batch_add_no_connects`, `add_schematic_text` x12 (block titles), `edit_schematic_component` x14 (MPN / fields / footprint), `update_symbol_from_library` | ~2 s per label; batch_connect warns about missing PWR_FLAG |
| checks | `validate_schematic`, `run_erc` (first 30 only) | full ERC by kicad-cli |
| board | `create_board_from_schematic` (overwrite) or `sync_schematic_to_board` (9.1 s), `open_project`, `add_board_outline` (rounded_rectangle), `add_layer` (In1/In2 for the 4-layer try), `set_design_rules` (clearance 0.2, track 0.25, via 0.7/0.3, min track 0.15), `save_project`, `get_board_info`, `get_layer_list` | `calls/30_board.json` |
| placement | `batch_move_components` (one call with all parts; twice for bottom parts) | refused in IPC mode and when the file changed on disk |
| pads | `get_component_list {includePads: true, unit: mm}` -> `pads.mjs` -> `build/pads.json` | basis for all own tools |
| copper | `create_netclass` x3 (Servo6V8 2.0, Bat12V 1.0, Power 0.5), `add_copper_pour` x11 (`priority 2`, `padConnection solid`, `clearance 0.3`, `minWidth 0.25` for power; GND priority 0), `add_via` x20, `route_trace` x24 (stubs) | `calls/60_copper.json` from `gen_copper.mjs` |
| routing | `check_freerouting`, `autoroute`, `route_trace`, `add_via`, `delete_trace` (by net with `includeVias`, or position - unreliable) | |
| checks | `check_courtyard_overlaps` | |

### 3c. `autoroute` (Freerouting) parameters and behaviour

* Parameters used: `boardPath`, `signalLayers` (`["F.Cu","B.Cu"]`; 4-layer try also `In2.Cu` with
  `layerTraceCosts {"In2.Cu": 8}`), `maxPasses` (20 default; 40 in the pipeline; 60-100 tried), `timeout` (s per
  attempt; 600-1500), `keepArtifacts: true` (keeps `sm3_hat.dsn`, `.ses`, `_best.ses`), `excludeNets` (power + GND),
  `routeNets` (rest passes). Also available: `attempts` (best-of-N with `passSchedule`).
* Result: `mode: direct`, `tracksKeptOffLayers` (In1/In2 on the 4-layer board), `board_stats {tracks, vias}`,
  `netClasses.applied`.
* Timings: 4-layer with buffer block 645 s; rest pass 130 s / 127 s; with keep-outs 811 s; after buffer removal < 3 min;
  2-layer runs 1-5 min (70 s for two nets, 138-146 s for five nets / a long run); re-layout ~1 min.
* Behaviour: fanout step adds vias; necks tracks to 0.1-0.15 mm; ignores zones (route through pours); skips some nets
  entirely in the SES; gives up after ~18 non-improving passes; optimiser only on 100 % routed boards; honours locked
  tracks as protected (and keep-out rule areas).

### 3d. Gaps and quirks (summary)

* No DNP tool; no pad-net change; no per-pad zone connection; no zone `connect_pads` mode; no keep-out rule areas;
  `add_gnd_stitching_vias` blind to keep-outs/power zones; `delete_trace` by position takes the nearest track; vias
  deleted only per net; `batch_add_and_connect` ignores `unit`; `run_erc` truncates at 30.
* MCP holds its own board copy -> reopen after disk edits; refuses moves when the disk file changed; IPC mode when the
  KiCad GUI owns the board; a malformed board file corrupts the server's SWIG state (restart).
* Schematic edits refused while the schematic is open in KiCad (server README).
* Each schematic label write ~2 s; full schematic build 8-10 min (165 symbol units, ~440 labels, 27 no-connects,
  58-59 calls).
* Bottom placement mirrors the angle once (apply twice).
