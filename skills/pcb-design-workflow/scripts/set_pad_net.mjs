// Sets the net of footprint pads in the board file, e.g. after a pin swap in the schematic (no MCP tool does this
// without re-importing the whole netlist).
//   node set_pad_net.mjs [--project <folder|.kicad_pro>] REF.PAD=NET [REF.PAD=NET ...]     e.g. U3.9=/VSL_F U3.10=/VSL_S
// NET is written as given (board nets of a flat schematic carry the root sheet's "/": "/VSL_F"); a name the board does
// not use yet is reported as NEW. Every pad with that number is changed (stacked pads share a number).
// Writes <project>.kicad_pcb in place. Close the board in KiCad first and reopen it in the MCP afterwards; tracks still
// attached to the pad keep their old net until rerouted (DRC shows them as shorts).
// Old-format boards (net numbers, KiCad <= 8): the pad gets `(net N "name")` with N from the board's net table.
import { readFileSync, writeFileSync } from "node:fs";
import { project } from "./lib/kproj.mjs";
import { block, netNames, netTable } from "./lib/board_items.mjs";

const P = project();
let t = readFileSync(P.pcb, "utf8");
const nets = netNames(t);
const table = netTable(t);
for (const arg of process.argv.slice(2)) {
  const a = /^([^.]+)\.([^=]+)=(.+)$/.exec(arg);
  if (!a) {
    console.log(`${arg}: not REF.PAD=NET`);
    continue;
  }
  const [, ref, pad, net] = a;
  let tok = `(net "${net}")`;
  if (table.size) {
    const n = [...table].find(([, nm]) => nm === net)?.[0];
    if (n === undefined) {
      console.log(`${arg}: net ${net} is not in the board's net table (old format): add it in KiCad`);
      continue;
    }
    tok = `(net ${n} "${net}")`;
  }
  let done = 0;
  for (const m of t.matchAll(/\n\t\(footprint "/g)) {
    const start = m.index + 2;
    const fb = block(t, start);
    if (!fb.includes(`(property "Reference" "${ref}"`)) continue;
    let nb = fb;
    for (const pm of fb.matchAll(new RegExp(`\\n\\t\\t\\(pad "${pad.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}" `, "g"))) {
      const pb = block(fb, pm.index + 3);
      // a pad without a net (e.g. a mounting pad) gets one before its uuid
      const nn = /\(net(?: \d+)? "[^"]*"\)/.test(pb) ? pb.replace(/\(net(?: \d+)? "[^"]*"\)/, () => tok) : pb.replace(/(\r?\n)(\t\t\t\(uuid )/, (m, e, u) => `${e}\t\t\t${tok}${e}${u}`);
      nb = nb.replace(pb, () => nn);
      done++;
    }
    t = t.slice(0, start) + nb + t.slice(start + fb.length);
    break;
  }
  console.log(`${arg}: ${done ? `set (${done} pad${done > 1 ? "s" : ""})` : "NOT FOUND"}${done && !nets.has(net) ? " - NEW net name on this board" : ""}`);
}
writeFileSync(P.pcb, t);
