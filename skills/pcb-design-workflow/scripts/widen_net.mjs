// Widens the tracks of one net as far as DRC allows: sets every thinner segment to the new width, runs DRC
// (drc.mjs, kicad-cli), puts the segments near a new clearance error of that net back to their old width, and repeats
// (at most 8 rounds) until DRC shows no track error on the net.
//   node widen_net.mjs [--project <folder|.kicad_pro>] <net> <width mm>        e.g. node widen_net.mjs VBAT_LOGIC 0.4
// The net may be given without the root sheet's "/". Writes <project>.kicad_pcb in place (and build/drc.json); close
// the board in KiCad first and reopen it in the MCP afterwards. Locked segments are widened too.
// A segment is put back when a DRC error item of the net lies within the new width of it (DRC positions are page
// coordinates, compared with the segment's page coordinates as written).
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { project } from "./lib/kproj.mjs";
import { distSeg, netTable, resolveNet, scriptsDir } from "./lib/board_items.mjs";
import { parseSegment, topBlocks } from "./lib/pcb_edit.mjs";

const P = project();
if (process.argv.length < 4) (console.log("usage: widen_net.mjs <net> <width mm>"), process.exit(2));
let t = readFileSync(P.pcb, "utf8");
const NET = resolveNet(t, process.argv[2]);
const WIDTH = +process.argv[3];
const ZERO = { ox: 0, oy: 0 }; // keep page coordinates: they key the segments and match the DRC positions
// rewrite the width of the net's segments: fn(seg, key) -> new width string or null
function edit(fn) {
  const nt = netTable(t);
  const recs = topBlocks(t, "segment");
  let out = "", last = 0;
  for (const r of recs) {
    const s = parseSegment(r.text, ZERO, nt);
    if (!s || s.net !== NET) continue;
    const w = fn(s, s.raw.join(","));
    if (w == null) continue;
    out += t.slice(last, r.start) + r.text.replace(`(width ${s.widthRaw})`, `(width ${w})`);
    last = r.end;
  }
  t = out + t.slice(last);
}
const old = new Map();
edit((s, key) => {
  if (s.w >= WIDTH) return null;
  old.set(key, s.widthRaw);
  return String(WIDTH);
});
writeFileSync(P.pcb, t);
console.log(`${old.size} segment(s) of ${NET} set to ${WIDTH} mm`);
const drc = () => {
  // drc.mjs exits non-zero when there are errors; the report is written either way
  try {
    execFileSync(process.execPath, [join(scriptsDir, "drc.mjs")], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  } catch {}
  return JSON.parse(readFileSync(join(P.build, "drc.json"), "utf8"));
};
for (let round = 0; round < 8; round++) {
  const bad = drc().violations.filter((v) => v.severity === "error").flatMap((v) => v.items).filter((i) => i.description.includes(`[${NET}]`) && /^Track/.test(i.description));
  if (!bad.length) {
    console.log(`round ${round}: no clearance error on ${NET}`);
    break;
  }
  let n = 0;
  t = readFileSync(P.pcb, "utf8");
  edit((s, key) => {
    if (!old.has(key)) return null;
    if (!bad.some((i) => distSeg(i.pos.x, i.pos.y, s) < WIDTH)) return null;
    n++;
    const w0 = old.get(key);
    old.delete(key);
    return w0;
  });
  writeFileSync(P.pcb, t);
  console.log(`round ${round}: ${bad.length} error item(s), ${n} segment(s) put back`);
  if (!n) break;
}
console.log(`${old.size} segment(s) of ${NET} stay at ${WIDTH} mm`);
