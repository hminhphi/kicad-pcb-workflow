// Board fixes after autorouting:
//  1. --widen W: Freerouting necks tracks down (0.10-0.15 mm) at fine-pitch pins; every segment thinner than W is set to
//     W (DRC then shows where that does not fit). With 2 oz outer copper the fab minimum was taken as 0.2 mm.
//  2. key=value: board design rules in the .kicad_pro (board.design_settings.rules), e.g. the copper-to-edge clearance
//     (KiCad's default 0.5 mm; Freerouting keeps about 0.35 mm).
//   node patch_rules.mjs [--project <folder|.kicad_pro>] [--widen W] [rule=value ...]
// sm3_hat: node patch_rules.mjs --widen 0.2 min_copper_edge_clearance=0.3 min_track_width=0.2 min_clearance=0.2
// Writes <project>.kicad_pcb (with --widen) and <project>.kicad_pro (with rules) in place; close the board in KiCad
// first and reopen it in the MCP afterwards. Locked segments are widened too. Unknown rule names are written as given
// (KiCad ignores them): check the spelling against the rules already in the .kicad_pro, which are listed on a typo.
import { readFileSync, writeFileSync } from "node:fs";
import { project } from "./lib/kproj.mjs";
import { parseSegment, topBlocks } from "./lib/pcb_edit.mjs";

const P = project();
const argv = process.argv.slice(2);
const widen = argv.includes("--widen") ? +argv[argv.indexOf("--widen") + 1] : null;
const sets = argv.filter((a) => /^[a-z_]+=/.test(a)).map((a) => a.split("="));
if (widen == null && !sets.length) (console.log("usage: patch_rules.mjs [--widen W] [rule=value ...]"), process.exit(2));
const msgs = [];
if (widen != null) {
  let t = readFileSync(P.pcb, "utf8");
  let out = "", last = 0, widened = 0;
  for (const r of topBlocks(t, "segment")) {
    const s = parseSegment(r.text, { ox: 0, oy: 0 });
    if (!s || s.w >= widen) continue;
    out += t.slice(last, r.start) + r.text.replace(`(width ${s.widthRaw})`, `(width ${widen})`);
    last = r.end;
    widened++;
  }
  writeFileSync(P.pcb, out + t.slice(last));
  msgs.push(`${widened} segments widened to ${widen} mm`);
}
if (sets.length) {
  const raw = readFileSync(P.pro, "utf8");
  const pro = JSON.parse(raw);
  pro.board ||= {};
  pro.board.design_settings ||= {};
  const rules = (pro.board.design_settings.rules ||= {});
  const known = Object.keys(rules);
  for (const [k, v] of sets) {
    if (known.length && !known.includes(k)) msgs.push(`NOTE: ${k} is not among the existing rules (${known.join(", ")})`);
    rules[k] = v === "true" ? true : v === "false" ? false : Number.isFinite(+v) ? +v : v;
  }
  const eol = raw.includes("\r\n") ? "\r\n" : "\n";
  writeFileSync(P.pro, JSON.stringify(pro, null, 2).replaceAll("\n", eol) + (raw.endsWith("\n") ? eol : ""));
  msgs.push(`rules set: ${sets.map(([k, v]) => `${k}=${v}`).join(" ")}`);
}
console.log(msgs.join("; "));
