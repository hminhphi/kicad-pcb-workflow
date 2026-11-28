---
name: kicad-mcp
description: Set up and drive the KiCad MCP server (mixelpixx/KiCAD-MCP-Server) for schematic and PCB work - registering it in Claude Code, Codex, OpenCode or Antigravity, calling its tools in reproducible batches from scripts through a local bridge, and the quirks that cost time (reopen after disk edits, close the KiCad editor, bottom-side rotation, net names with "/", tools it lacks). Use before any KiCad MCP session, when an MCP call fails or acts oddly, or when a design step should be scripted instead of clicked through chat.
---

# KiCad MCP: setup, batch calls, quirks

The scripts named here are in the sibling skill folder `pcb-design-workflow/scripts/` (Node 18+, no npm packages).
Every script takes `--project <folder | .kicad_pro>` (or `$KICAD_PROJECT`, or runs in the project folder).

## 1. Install the server once

```
git clone --branch stable https://github.com/mixelpixx/KiCAD-MCP-Server.git
cd KiCAD-MCP-Server
npm install && npm run build                     # -> dist/index.js
"<KiCad python>" -m pip install -r requirements.txt   # Windows: setup-windows.ps1 does the checks
```

It needs KiCad 9 or 10 and runs its Python side with KiCad's Python (`pcbnew`). Two environment variables:
`KICAD_PYTHON` = KiCad's python executable, `PYTHONPATH` = its `site-packages` (Windows:
`C:\Program Files\KiCad\10.0\bin\python.exe` and `C:\Program Files\KiCad\10.0\bin\Lib\site-packages`). Tested with
v2.9.0 on KiCad 10.0.8 / Windows 11.

## 2. Register it in the agent

| agent | where | entry |
|---|---|---|
| Claude Code | `claude mcp add --scope user kicad --env KICAD_PYTHON=... --env PYTHONPATH=... -- node <server>/dist/index.js`, or a project `.mcp.json` | `{"mcpServers": {"kicad": {"type": "stdio", "command": "node", "args": ["<server>/dist/index.js"], "env": {"KICAD_PYTHON": "...", "PYTHONPATH": "..."}}}}` |
| Codex | `~/.codex/config.toml` | `[mcp_servers.kicad]` with `command = "node"`, `args = ["<server>/dist/index.js"]`, `env = { KICAD_PYTHON = "...", PYTHONPATH = "..." }` |
| OpenCode | `opencode.json` (project) or `~/.config/opencode/opencode.json` | `"mcp": {"kicad": {"type": "local", "command": ["node", "<server>/dist/index.js"], "environment": {...}}}`; the server ships `setup-windows-opencode.ps1` |
| Antigravity | agent panel -> MCP servers -> manage -> raw config (`mcp_config.json`) | `{"mcpServers": {"kicad": {"command": "node", "args": [...], "env": {...}}}}` |

About 250 tools: set `KICAD_MCP_TOOLBOXES=core` (or `schematic,drc,routing`) in its env when the client caps or
struggles with the count; `KICAD_MCP_OPERATING_MODE=readonly` for review-only sessions.

## 3. Prefer batches from scripts over chat calls

A design step done as dozens of chat tool calls is slow, costs context and cannot be repeated. Generate the calls as
data and run them in one go:

```
node mcp_bridge.mjs [--server <server>/dist/index.js]   # keeps the server alive on 127.0.0.1:8791 (KICAD_BRIDGE_PORT)
node mcp.mjs schema add_copper_pour,move_component         # exact argument schemas before writing calls
node mcp.mjs open                                          # open_project on the project
node mcp.mjs call get_board_info '{}'                      # in PowerShell pass JSON as a file, not inline
node mcp.mjs batch calls/40_place.json [--open] [--save] [--keep-going] [--quiet] [--from N]
```

* A calls file is `[{"name": "<tool>", "arguments": {...}}, ...]`. Start it with
  `{"name": "open_project", "arguments": {"filename": "<abs path>.kicad_pro"}}` and end it with `save_project`.
* The bridge finds the server through `--server`, `$KICAD_MCP_SERVER` or the `kicad` entry of a `.mcp.json` above the
  project. It uses `node:http` without a timeout: an autoroute call runs for minutes (fetch gives up after 300 s).
* Keep the generators (`gen_schematic.mjs`, `gen_placement.mjs`, `gen_copper.mjs`) in the project: the design becomes
  data that can be diffed, re-run and explained. Worked example: `examples/sm3_hat/` of this repository.
* Run long batches in the background and **say how long they take** before starting (the owner asked "is it hanging?"
  during a silent 10-minute build): schematic of ~120 parts ~10 min (each label ~2 s), placement ~1 min, Freerouting
  5-15 min.

## 4. Quirks and gaps (each cost real time)

| what happens | rule |
|---|---|
| The MCP holds its own copy of the board and saves it over the file. An edit made on disk (by a script, `kicad-cli --save-board`, pcbnew Python) is lost at the MCP's next save, and `batch_move_components` is refused when the file changed on disk | after every disk edit run a reopen batch (`open_project` again) before the next MCP call; never interleave disk edits and MCP edits without it |
| The board is open in KiCad's PCB editor | the MCP cannot move footprints and the editor overwrites tool edits: ask the owner to close the board (schematic too) while tools write; after tools write, File -> Revert in KiCad |
| `move_component` to the bottom side mirrors the rotation you pass | on a fresh board apply the placement batch **twice**: the second pass sets the angle as given |
| Net names on the board carry the sheet path: `/GND`, `/VBAT` | write `"/" + name` in every board call; schematic labels are without it |
| `batch_add_and_connect` ignores `unit` (multi-unit symbols) | place and wire multi-unit parts with separate calls |
| No tool for DNP, pad nets, locked flags, stackup, zone pad connection, keep-out rule areas | edit the file: `set_dnp.mjs`, `set_pad_net.mjs`, `unlock_tracks.mjs`, `set_stackup.mjs`, `patch_zones.mjs`, `add_keepout.mjs` (then reopen) |
| `delete_trace` by position takes the nearest track, sometimes the wrong one | `drop_seg.mjs` (exact end points) or `board_edit.py` (`drop_seg`, `drop_net_box`) on disk |
| `run_erc` prints the first 30 violations only | `erc.mjs` (kicad-cli, all of them, grouped) |
| Autoroute (Freerouting) ignores copper zones as obstacles, adds fan-out vias, stops after ~18 passes without improvement, optimises only a fully routed board, exports locked tracks as protected | see the `pcb-routing` skill: keep-outs over pours, hand-planned structural routes written locked first, own router for leftovers |
| Track records written locked get `(locked yes)` **between** `width` and `layer` | any regex expecting `layer` right after `width` misses them: the bundled scripts use `SEGMENT_RE` / `VIA_RE` of `lib/kproj.mjs`; still run `unlock_tracks.mjs` after Freerouting |
| Zones are stored unfilled or stale after edits | `drc.mjs --refill` (kicad-cli refills and saves) before reading copper from the file |
| A worker crash or a stuck call | restart the bridge (stop its process first); the server restarts its Python worker itself |

## 5. Windows shell traps met on the way

* Git Bash turns `/VBAT` into a path: `MSYS_NO_PATHCONV=1` or PowerShell.
* PowerShell `Set-Content` without `-Encoding utf8` corrupts Python / JSON; `Import-Csv f | Export-Csv f` empties f.
* `$PSScriptRoot` as a `param()` default is empty under `powershell -File`.
* Heredocs through several shells mangle backslashes in paths: write files with the editor tool or Node.
