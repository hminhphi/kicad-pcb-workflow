# kicad-pcb-workflow

Agent skills for designing a PCB in **KiCad** with an AI coding agent and the
[KiCad MCP server](https://github.com/mixelpixx/KiCAD-MCP-Server). It covers the whole path from the owner's spec to
Gerbers, as a standard procedure. It includes about 40 scripts and the 72 mistakes made on a real board, each with the
rule it left.

It was learnt on a real board: a 95 x 60 mm, two-layer robot controller with an ESP32-S3 DevKit, 12 servo headers, an
IMU, a 5 V buck and two fused 15 A servo rails. It was designed with KiCad 10, KiCAD-MCP-Server 2.9 and Freerouting.
After a re-layout and a hand-planned route it reached 0 DRC errors with 80 vias, down from 102. Its generators and data
are in [`examples/sm3_hat/`](examples/sm3_hat).

## What it did on the example board

**Re-layout after the owner's review.** The owner pointed out that the battery supply ran thin between the MCU header
pins and that the buck sat 50 mm from the battery. The board was then re-laid out: the buck went next to the battery,
the DevKit moved to the corner with its antenna at the edge, and the servo headers were put in MCU pin order so no
track crosses another. The main structural tracks were drawn by hand and locked, and only then routed.

![top copper before and after the re-layout](docs/relayout_before_after.png)

| | before | after |
|---|---|---|
| vias | 102 | 80 |
| VBAT_LOGIC (battery to buck) | 101 mm at 0.2 mm, 4 vias | 27 mm at 1.0 mm, no via |
| PWM vias / IMU SPI vias / +3V3 vias | 16 / 5 / 16 | 9 / 0 / 7 |
| DRC | 0 errors, 0 unrouted | 0 errors, 0 unrouted |

**20 A servo supply.** The 6.8 V input moved from a screw terminal to stacked plated wire pads (AWG 14), placed away
from small parts so soldering heat does not shift them. The current check confirms the change:

![3D render before and after](docs/render3d_before_after.png)

![RAIL_IN current density, screw terminal vs wire pads](docs/current_rail_in.png)

**Hot spots that looked fine on the layout.** A battery pour had narrowed to 1.8 mm. The current check found it at
19.2 A/mm, and it was widened:

![VBAT neck before and after](docs/current_vbat_neck.png)

![GND current map of the finished board](docs/map_GND.png)

Current values are computed (DC), not measured. Board renders come from KiCad; the DevKit, IMU and buck module have no
3D models.

## Skills

| skill | use it for |
|---|---|
| [`pcb-design-workflow`](skills/pcb-design-workflow/SKILL.md) | **start here**: the procedure step by step, the gates, the working rules, `scripts/`, and `references/` (lessons, owner defaults, case study) |
| [`kicad-mcp`](skills/kicad-mcp/SKILL.md) | installing and registering the MCP server in each agent, batch calls through a bridge, and the server's quirks and gaps |
| [`pcb-schematic`](skills/pcb-schematic/SKILL.md) | the schematic as a generator script, custom parts, DNP, ERC, KiCad's netlist checked against the design |
| [`pcb-placement`](skills/pcb-placement/SKILL.md) | floor-plan rules, placement JSON checked against the real courtyards, applying it, pictures |
| [`pcb-routing`](skills/pcb-routing/SKILL.md) | "self-wiring": power pours, hand-planned routes, Freerouting with keep-outs, an A* grid router, GND ties and stitching, fixes as JSON |
| [`pcb-verify`](skills/pcb-verify/SKILL.md) | ERC, netlist, DRC, parity, GND connectivity, power audits, and how to read each one |
| [`pcb-current-check`](skills/pcb-current-check/SKILL.md) | DC current flow in the power copper: voltage drop, loss, A/mm hot spots (the same skill as the [kicad-power](https://github.com/hminhphi/kicad-power) repo) |
| [`pcb-fab-export`](skills/pcb-fab-export/SKILL.md) | DRC-gated Gerbers and drill files, BOM to buy, full BOM, position file, stackup, order notes |

The skills follow the [Agent Skills](https://agentskills.io) format, so they work in Claude Code, OpenAI Codex,
OpenCode and Google Antigravity. The scripts live in `skills/pcb-design-workflow/scripts/` and the other skills refer to
that folder. **Install all the skills together**, as `install.py` does.

## Requirements

- **KiCad** with its Python (`pcbnew`). Tested on 10.0.8 / Windows 11; KiCad 9 is the server's minimum.
- **Node.js 18+**. The scripts need no npm packages.
- **PyMuPDF and numpy** in KiCad's Python, for the current check and the pictures:
  `"<KiCad python>" -m pip install pymupdf numpy`.
- The **KiCad MCP server**: clone it, then run `npm install && npm run build`. Registering it in each agent is
  covered in [`skills/kicad-mcp/SKILL.md`](skills/kicad-mcp/SKILL.md).
- Optional: Java, for Freerouting (the MCP server's `autoroute` downloads the jar).

## Install

```
git clone https://github.com/hminhphi/kicad-pcb-workflow.git
cd kicad-pcb-workflow
python install.py                                  # all agents, user scope
python install.py --agent codex antigravity        # some of them
python install.py --project path/to/your/project   # one project only
python install.py --link                           # symlinks: a git pull updates the skills
python install.py --uninstall
```

| agent | user scope | project scope |
|---|---|---|
| Claude Code | `~/.claude/skills/` (or the plugin, below) | `.claude/skills/` |
| OpenAI Codex | `~/.agents/skills/` | `.agents/skills/` |
| OpenCode | `~/.config/opencode/skills/` (it also reads the Claude and `.agents` folders) | `.opencode/skills/` |
| Google Antigravity | `~/.gemini/config/skills/` (older builds: `~/.gemini/antigravity/skills/`) | `.agents/skills/` |

Restart the agent, or open a new session, if a skill is not listed.

**Claude Code as a plugin:**

```
/plugin marketplace add hminhphi/kicad-pcb-workflow
/plugin install kicad-pcb-workflow@kicad-pcb-workflow
```

In the desktop app:

1. Click **+** next to the prompt box, then **Plugins**.
2. Choose **Add marketplace** and enter `hminhphi/kicad-pcb-workflow`.
3. Choose **Add plugin**.

To share it with a project team, use `.claude/settings.json`:

```json
{
  "extraKnownMarketplaces": { "kicad-pcb-workflow": { "source": { "source": "github", "repo": "hminhphi/kicad-pcb-workflow" } } },
  "enabledPlugins": { "kicad-pcb-workflow@kicad-pcb-workflow": true }
}
```

If you already have [kicad-power](https://github.com/hminhphi/kicad-power) installed, `pcb-current-check` is there
twice. Keep one: `python install.py` skips a folder it did not install itself.

## Using it

Ask the agent for a board, for example "design a two-layer carrier for an ESP32-S3 DevKit with 12 servo headers,
following the pcb-design-workflow skill". It reads the procedure, asks the layout questions, and works through the
gates. The scripts also run on their own:

```
node skills/pcb-design-workflow/scripts/drc.mjs --project path/to/board --refill --parity
node skills/pcb-design-workflow/scripts/gnd_graph.mjs --project path/to/board
"<KiCad python>" skills/pcb-design-workflow/scripts/export_fab.py --project path/to/board --set-origin
```

The scripts index is [`skills/pcb-design-workflow/scripts/README.md`](skills/pcb-design-workflow/scripts/README.md).
Every script's header gives its usage, inputs, outputs and traps.

## Limits

- Two-layer boards are the tested case. The scripts read inner layers, but nothing has been tested on a 4-layer board.
- The board outline is taken as its bounding box. A non-rectangular outline works for most tools, but the grid router
  and the stitcher treat the whole box as the board.
- Results of the current check are computed, not measured.
- The examples belong to one board and are there to read and adapt. They are not a library.

## License

MIT, see [LICENSE](LICENSE).
