# Scripts

Node 18+ (`.mjs`, no npm packages) and KiCad's Python (`.py`, has `pcbnew`; `measure_photo.py`, `fp_sizes.py` and
`export_fab.py` run on any Python 3). Every script takes `--project <folder | .kicad_pro | .kicad_pcb>`, or reads
`$KICAD_PROJECT`, or uses the single `.kicad_pro` in the current folder; child scripts inherit it. Each file starts
with its usage, inputs, outputs and the traps it guards against - read the header before using a script.

**Board frame**: mm from the top-left corner of the Edge.Cuts outline (x right, y down). Scripts take and print it,
except where a header says page coordinates (MCP calls use page coordinates). The board is assumed rectangular.
Calls files written by the routers go to `<project>/build/calls/`. kicad-cli / KiCad Python are found next to each
other, in the usual install folders, or through `$KICAD_CLI` / `$KICAD_PYTHON`.

| area | script | what |
|---|---|---|
| MCP | `mcp_bridge.mjs` | keeps the KiCad MCP server alive on 127.0.0.1:8791 (`--server`, `$KICAD_MCP_SERVER` or a `.mcp.json` `kicad` entry) |
| | `mcp.mjs` | `schema`, `call`, `open`, `batch <calls.json> [--open --save --keep-going --quiet --from N]` |
| | `pads.mjs` | every pad (net, position, layer, size) from the MCP or `--offline` from the file |
| schematic | `erc.mjs` | full ERC with kicad-cli, grouped |
| | `verify_netlist.mjs` | KiCad netlist vs. `build/design.json`, pin by pin; `--stacked`, `--pinmap` |
| | `set_dnp.mjs` | `(dnp yes)` from design.json or `--yes/--no REF` |
| placement | `place.py` | placement JSON: check against real courtyards, `--apply`, `--mcp`, `--dump` |
| | `fp_sizes.py` | courtyard / pads of library footprints from the `.kicad_mod` text |
| | `measure_photo.py` | module dimensions from a photo (row pitch, known points or overall size as the ruler) |
| | `render_board.py` | `placement` / `copper` / `all` pictures, cropped to the outline |
| copper | `patch_zones.mjs` | zone pad connection per net, keep-out polygons (antenna) |
| | `set_stackup.mjs` | stackup: `--oz`, `--inner-oz`, `--thickness`, `--finish` ... |
| | `widen_net.mjs` | widen a net's tracks as far as DRC allows |
| routing | `board_edit.py` | JSON edits: `replace_nets`, `drop_seg`, `drop_net_box`, `drop_via`, `path`, `via`, `lock` (hand routes, fixes) |
| | `route_net.mjs` | A* grid router F/B, `--probe`, `--why`, `--avoid`, widths from the net class |
| | `route_list.mjs` | a list of connections in order (`--direct` into the file, `--dry`) |
| | `route_leftovers.mjs` | everything DRC still reports open, one at a time |
| | `tie_pins.mjs` / `tie_gnd.mjs` | pads to the nearest via / THT pad of their net; GND vias for islands and enclosed pads |
| | `gnd_graph.mjs` | GND connectivity (union-find over fills, pads, vias, tracks); `--apply`, `--tie`, `--near` |
| | `stitch.mjs` | stitching vias away from other nets, keep-outs and power zones |
| | `route_keepouts.mjs` | `add` / `remove` / `list` temporary keep-outs over power pours (for Freerouting) |
| | `add_keepout.mjs` | keep-out boxes (`x0,y0,x1,y1,F.Cu[+B.Cu]`) |
| | `patch_rules.mjs` | after Freerouting: widen its necks (`--widen 0.2`), set board rules |
| | `fix_clearance.mjs` | narrow exactly the segments DRC reports too close |
| | `unlock_tracks.mjs` | remove `(locked yes)` from tracks / vias / arcs |
| | `apply_calls.mjs` | write `route_trace` / `add_via` calls straight into the board file |
| | `drop_seg.mjs` / `drop_via.mjs` | remove tracks by end points or net-in-box / vias by position |
| | `set_pad_net.mjs` | change a pad's net on the board (after a pin swap) |
| | `near.mjs` | what copper is around a point |
| | `swap_footprint.py` | replace a footprint, keeping reference, schematic link, nets and every symbol field |
| | `silk_labels.py` | pin-note texts from a JSON, in a group, replaced references hidden |
| checks | `drc.mjs` | DRC with kicad-cli (`--refill` refills and saves), grouped by type / net |
| | `islands.mjs` | pour islands without a via or THT pad |
| | `power_audit.mjs` | tracks thinner than their class on power nets (`classes.json` or `--from-project`) |
| | `zone_crossings.mjs` | other nets' tracks / vias inside power pours |
| fab | `export_fab.py` | DRC-gated Gerbers + drill zip, BOM to buy, full BOM, positions (`--set-origin`) |

`lib/`: `kproj.mjs` / `kproj.py` (project, board frame, tool finders, locked-tolerant track regexes),
`board_items.mjs` (pads, tracks, vias, zones, net-class rules, islands, DRC run, call application),
`pcb_edit.mjs` (record-level board-file edits).

Windows / Git Bash: with `MSYS_NO_PATHCONV=1` (needed for net names like `/GND`) give node the script as a Windows
path (`C:\...\route_net.mjs`), or use PowerShell.
