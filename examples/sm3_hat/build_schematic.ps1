# Rebuilds sm3_hat.kicad_sch from gen_schematic.mjs through the KiCad MCP bridge (start mcp_bridge.mjs first).
# The old schematic is kept as build/sm3_hat.prev.kicad_sch. Close the schematic in KiCad before running.
$ErrorActionPreference = "Stop"
$tools = Split-Path -Parent $MyInvocation.MyCommand.Path
$proj = Split-Path -Parent $tools
$sch = Join-Path $proj "sm3_hat.kicad_sch"
New-Item -ItemType Directory -Force (Join-Path $proj "build") | Out-Null
if (Test-Path $sch) { Copy-Item $sch (Join-Path $proj "build\sm3_hat.prev.kicad_sch") -Force }
$uuid = [guid]::NewGuid().ToString()
$skeleton = "(kicad_sch (version 20260101) (generator `"eeschema`") (generator_version `"10.0`")`n`n  (uuid $uuid)`n`n  (paper `"A2`")`n`n  (lib_symbols`n  )`n`n  (sheet_instances`n    (path `"/`" (page `"1`"))`n  )`n)`n"
[IO.File]::WriteAllText($sch, $skeleton)
Push-Location $tools
try {
    node gen_schematic.mjs
    node mcp.mjs batch calls/10_schematic.json --quiet --max 1200
    if ($LASTEXITCODE -ne 0) { throw "schematic build failed" }
    node set_dnp.mjs
    node erc.mjs
} finally { Pop-Location }
