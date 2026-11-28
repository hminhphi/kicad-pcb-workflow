// fix_clearance.mjs - narrows exactly the track segments that DRC reports in a clearance violation, by twice the
// shortfall (shared when two tracks are involved; not below --min-width), and lowers the board's minimum track width
// rule to the narrowest track left if needed. For the last few clearance errors after widening a router's neck-downs
// (sm3_hat: patch_rules widened them to 0.2 mm and a few sat 0.17-0.19 mm from a neighbour). It does not move
// anything: a shortfall bigger than the track can give stays, and DRC still shows it.
//
//   node drc.mjs --refill ; node fix_clearance.mjs --project <dir|.kicad_pro> [--min-width 0.15] [--dry] ; node drc.mjs --refill
//
// Reads <project>/build/drc.json (kicad-cli pcb drc --format json --units mm, as drc.mjs writes it; --run-drc makes
// it here first). The segment is found by net, layer, length (consecutive segments share end points, so the length
// is matched too) and the end point nearest the reported position. Locked tracks are matched as well ("(locked yes)"
// may sit between width and layer). --dry prints what it would change. Edits the board and the .kicad_pro in place:
// close the board in KiCad's PCB editor first and reopen it in the MCP after.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { project } from "./lib/kproj.mjs";
import { netTable, runDrc } from "./lib/board_items.mjs";

const P0 = project();
const argv = process.argv.slice(2);
const opt = (n, d) => (argv.includes(n) ? argv[argv.indexOf(n) + 1] : d);
const MINW = +opt("--min-width", 0.15), DRY = argv.includes("--dry");
let t = readFileSync(P0.pcb, "utf8");
const rep = argv.includes("--run-drc") ? runDrc(true) : JSON.parse(readFileSync(join(P0.build, "drc.json"), "utf8"));
if (argv.includes("--run-drc")) t = readFileSync(P0.pcb, "utf8"); // the refill saved the board
const nt = netTable(t);
const num = "(-?[\\d.]+)";
const LK = "(?:\\(locked yes\\)\\s*)?";
const re = new RegExp(`(\\(segment\\s+${LK}\\(start ${num} ${num}\\)\\s*\\(end ${num} ${num}\\)\\s*\\(width )${num}(\\)\\s*${LK}\\(layer "([^"]+)"\\)\\s*${LK}\\(net (?:(\\d+)|"([^"]*)")\\))`, "g");
const segs = [...t.matchAll(re)].map((m) => ({ index: m.index, len: m[0].length, head: m[1], x1: +m[2], y1: +m[3], x2: +m[4], y2: +m[5], w: +m[6], tail: m[7], layer: m[8], net: m[10] ?? nt.get(m[9]) ?? "" }));
const want = new Map(); // segment index -> new width
for (const v of rep.violations || []) {
  if (v.type !== "clearance") continue;
  const actual = +(/actual ([\d.]+) mm/.exec(v.description) || [])[1];
  const need = +(/clearance ([\d.]+) mm/.exec(v.description) || [])[1];
  if (!(actual < need)) continue;
  const tracks = v.items.filter((i) => /^Track/.test(i.description));
  for (const it of tracks) {
    const net = /\[([^\]]+)\]/.exec(it.description)?.[1], layer = / on ((?:[FB]|In\d+)\.Cu)/.exec(it.description)?.[1];
    const len = +(/length ([\d.]+) mm/.exec(it.description) || [])[1];
    const s = segs
      .filter((q) => q.net === net && q.layer === layer && Math.abs(Math.hypot(q.x2 - q.x1, q.y2 - q.y1) - len) < 0.002)
      .sort((a, b) => Math.min(Math.hypot(a.x1 - it.pos.x, a.y1 - it.pos.y), Math.hypot(a.x2 - it.pos.x, a.y2 - it.pos.y)) - Math.min(Math.hypot(b.x1 - it.pos.x, b.y1 - it.pos.y), Math.hypot(b.x2 - it.pos.x, b.y2 - it.pos.y)))[0];
    if (!s) {
      console.log(`no segment found for: ${it.description}`);
      continue;
    }
    const w = Math.max(MINW, +(s.w - (2 * (need - actual)) / tracks.length - 0.006).toFixed(3));
    want.set(s.index, Math.min(want.get(s.index) ?? s.w, w));
  }
}
let out = "", last = 0, n = 0;
for (const s of segs) {
  if (!want.has(s.index) || want.get(s.index) >= s.w) continue;
  if (DRY) console.log(`${s.net} ${s.layer} (${s.x1},${s.y1})-(${s.x2},${s.y2}): ${s.w} -> ${want.get(s.index)} mm`);
  out += t.slice(last, s.index) + s.head + want.get(s.index) + s.tail;
  last = s.index + s.len;
  n++;
}
t = out + t.slice(last);
const minW = Math.min(...[...t.matchAll(re)].map((m) => +m[6]));
const pro = JSON.parse(readFileSync(P0.pro, "utf8"));
const rules = pro.board.design_settings.rules;
const newMin = Math.min(rules.min_track_width ?? minW, minW);
if (DRY) {
  console.log(`--dry: ${n} segments would be narrowed; minimum-width rule ${rules.min_track_width} -> ${newMin}`);
  process.exit(0);
}
writeFileSync(P0.pcb, t);
rules.min_track_width = newMin;
writeFileSync(P0.pro, JSON.stringify(pro, null, 2));
console.log(`${n} segments narrowed; narrowest track on the board ${minW} mm (minimum-width rule ${newMin} mm)`);
