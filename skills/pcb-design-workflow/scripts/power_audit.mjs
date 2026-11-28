// Power copper audit: per high-current net, the tracks narrower than its class width, chained into runs.
//   node power_audit.mjs [--project <folder|.kicad_pro>] <classes.json | inline JSON>
//   node power_audit.mjs [--project ...] --from-project       every non-Default net class of the .kicad_pro with an
//                                                              explicit net list (netclass_assignments)
// classes = {"<class name>": [<min width mm>, ["NET", ...]], ...}; nets without the root sheet's "/". sm3_hat:
//   {"Bat12V": [1.0, ["BAT_RAW","BAT_IN","VBAT_P","VBAT","VBAT_LOGIC"]],
//    "Servo6V8": [2.0, ["RAIL_IN","VSL_F","VSERVO_L","VSR_F","VSERVO_R"]]}
// Output: per net the number of segments, how many are thinner than the class width and their length, then each run
// of thin segments joined end to end (layer, narrowest width, length, bounding box in board frame mm).
// A thin track on a power net is fine where no load current flows (current-sense lines, a capacitor's own pad); it is
// not where it is the only path between source and load. This lists them so each can be judged. Locked tracks count.
import { existsSync, readFileSync } from "node:fs";
import { boardFrame, project } from "./lib/kproj.mjs";
import { readSegments } from "./lib/board_items.mjs";

const P = project();
const arg = process.argv[2];
let CLASS;
if (arg === "--from-project") {
  const ns = JSON.parse(readFileSync(P.pro, "utf8")).net_settings || {};
  CLASS = {};
  for (const c of ns.classes || []) {
    if (c.name === "Default") continue;
    const nets = Object.entries(ns.netclass_assignments || {}).filter(([, v]) => (Array.isArray(v) ? v : [v]).includes(c.name)).map(([n]) => n.replace(/^\//, ""));
    if (nets.length) CLASS[c.name] = [c.track_width, nets];
  }
  if (!Object.keys(CLASS).length) console.log("no net class with assigned nets in the .kicad_pro (patterns / schematic directives are not read): pass a classes JSON");
} else if (arg) CLASS = JSON.parse(existsSync(arg) ? readFileSync(arg, "utf8") : arg);
else {
  console.log('usage: power_audit.mjs <classes.json | \'{"Class":[width,["NET",...]]}\'> | --from-project');
  process.exit(2);
}
const board = readFileSync(P.pcb, "utf8");
const segs = readSegments(board, boardFrame(board)).map((s) => ({ ...s, net: s.net.replace(/^\//, "") }));
const f = (v) => v.toFixed(2);
for (const [cls, [w, nets]] of Object.entries(CLASS)) {
  console.log(`== ${cls} (class width ${w} mm)`);
  for (const net0 of nets) {
    const net = net0.replace(/^\//, "");
    const s = segs.filter((q) => q.net === net);
    const thin = s.filter((q) => q.w < w - 1e-6);
    const len = thin.reduce((a, q) => a + Math.hypot(q.x2 - q.x1, q.y2 - q.y1), 0);
    console.log(`${net}: ${s.length} segments, ${thin.length} thinner than ${w} (${f(len)} mm in total)`);
    // chains of thin segments joined end to end, so each run is printed once
    const left = new Set(thin);
    while (left.size) {
      const run = [left.values().next().value];
      left.delete(run[0]);
      let grew = true;
      while (grew) {
        grew = false;
        for (const q of left) {
          if (run.some((r) => [[r.x1, r.y1], [r.x2, r.y2]].some(([x, y]) => [[q.x1, q.y1], [q.x2, q.y2]].some(([u, v]) => Math.hypot(x - u, y - v) < 0.02)))) {
            run.push(q);
            left.delete(q);
            grew = true;
          }
        }
      }
      const pts = run.flatMap((r) => [[r.x1, r.y1], [r.x2, r.y2]]);
      const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
      const L = run.reduce((a, q) => a + Math.hypot(q.x2 - q.x1, q.y2 - q.y1), 0);
      console.log(`   run ${run[0].layer} w${Math.min(...run.map((r) => r.w))} ${f(L)} mm, box (${f(Math.min(...xs))},${f(Math.min(...ys))})-(${f(Math.max(...xs))},${f(Math.max(...ys))})`);
    }
  }
}
