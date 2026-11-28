# Two-layer board pipeline from the schematic to a routed board (start mcp_bridge.mjs first; about 15 minutes).
#   powershell -File route_all.ps1
# 1. new PCB from the schematic, placement (applied twice, see gen_placement.mjs)
# 2. power copper (gen_copper.mjs), GND zone pad mode + antenna keep-out (patch_zones.mjs)
# 3. the tight connections first, with the grid router: INA226 sense / bus lines (lists/sense.txt); then the
#    hand-planned routes (hand_route.py: logic power at width, IMU SPI, PWM bus, U1TX / U1RX), written locked; then a
#    GND via for every GND pad the pours do not reach (tie_gnd.mjs)
# 4. keep-outs over the power pours, the servo header rows (F.Cu GND must stay in one piece there) and the rear-edge
#    GND bus (B.Cu); Freerouting routes the rest; keep-outs removed, thin necks widened
# 5. hand routes unlocked (unlock_tracks.mjs: the scripts' regexes skip locked tracks), leftovers with the grid
#    router (same areas avoided), GND pieces tied with vias (gnd_graph.mjs), DRC
# Intermediate boards are kept in build/. The board must not be open in KiCad's PCB editor.
# The board of 2026-11-27 has fixes on top of this (calls/90..96b, applied with board_edit.py; see ../README.md):
# running this again discards them.
$ErrorActionPreference = "Stop"
$tools = Split-Path -Parent $MyInvocation.MyCommand.Path
$proj = Split-Path -Parent $tools
$AVOID = "17.5,50.65,42.3,59.8,F.Cu;55.2,50.65,77.0,59.8,F.Cu;17.0,56.65,78.0,59.8,B.Cu;0.5,8.5,6.5,50.5,B.Cu"
Push-Location $tools
try {
    function Step([string]$what, [scriptblock]$cmd) {
        Write-Output "== $what"
        & $cmd
        if ($LASTEXITCODE -ne 0) { throw "$what failed" }
    }
    Step "new board from the schematic" { node mcp.mjs batch calls/30_board.json --quiet }
    Step "placement" { node gen_placement.mjs }
    Step "apply placement (1)" { node mcp.mjs batch calls/40_place.json --quiet }
    Step "apply placement (2)" { node mcp.mjs batch calls/40_place.json --quiet }
    Copy-Item (Join-Path $proj "sm3_hat.kicad_pcb") (Join-Path $proj "build\sm3_hat.placed.kicad_pcb") -Force
    Step "read pads" { node pads.mjs }
    Step "power copper" { node gen_copper.mjs }
    Step "apply power copper" { node mcp.mjs batch calls/60_copper.json --quiet }
    Step "GND pad mode, antenna keep-out" { node patch_zones.mjs }
    Step "reopen" { node mcp.mjs batch calls/35_reopen.json --quiet }
    Write-Output "== refill + DRC before routing"
    node drc.mjs --refill
    Copy-Item (Join-Path $proj "sm3_hat.kicad_pcb") (Join-Path $proj "build\sm3_hat.zones.kicad_pcb") -Force

    Write-Output "== INA226 sense and bus lines"
    node route_list.mjs lists/sense.txt
    Write-Output "== hand-planned routes (hand_route.py; replaces lists/power.txt)"
    & "C:\Program Files\KiCad\10.0\bin\python.exe" hand_route.py
    Step "reopen" { node mcp.mjs batch calls/35_reopen.json --quiet }
    Write-Output "== GND vias for enclosed GND pads"
    node drc.mjs --refill | Select-Object -First 1
    node pads.mjs | Out-Null
    node tie_gnd.mjs
    Copy-Item (Join-Path $proj "sm3_hat.kicad_pcb") (Join-Path $proj "build\sm3_hat.prerouted.kicad_pcb") -Force

    Step "routing keep-outs: pours" { node route_keepouts.mjs add }
    Step "routing keep-outs: header rows, rear GND bus" { node add_keepout.mjs "17.5,50.65,42.3,59.8,F.Cu" "55.2,50.65,77.0,59.8,F.Cu" "17.0,56.65,78.0,59.8,B.Cu" "0.5,8.5,6.5,50.5,B.Cu" }
    Step "autoroute" { node mcp.mjs batch calls/70_autoroute.json --quiet --max 400 }
    Step "remove routing keep-outs" { node route_keepouts.mjs remove }
    Step "widen thin necks" { node patch_rules.mjs }
    Step "unlock the hand routes" { node unlock_tracks.mjs }
    Step "reopen" { node mcp.mjs batch calls/35_reopen.json --quiet }
    Copy-Item (Join-Path $proj "sm3_hat.kicad_pcb") (Join-Path $proj "build\sm3_hat.autorouted.kicad_pcb") -Force

    Write-Output "== leftovers"
    node drc.mjs --refill | Select-Object -First 1
    node pads.mjs | Out-Null
    $env:ROUTE_AVOID = $AVOID
    node route_leftovers.mjs
    Remove-Item Env:ROUTE_AVOID
    Write-Output "== GND pieces"
    foreach ($i in 1..3) {
        node drc.mjs --refill | Select-Object -First 1
        node gnd_graph.mjs --apply --tie
    }
    Write-Output "== DRC"
    node drc.mjs --refill --nets
    node gnd_graph.mjs
    $global:LASTEXITCODE = 0
} finally { Pop-Location }
