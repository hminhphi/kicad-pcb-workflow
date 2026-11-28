// Removes track segments (and, by net, vias) from the board file. The MCP's delete_trace by position takes the
// nearest track, which is not always the one meant.
//   node drop_seg.mjs [--project <folder|.kicad_pro>] "x1,y1,x2,y2[,F.Cu]" ...   segments with exactly these end points
//                                                     (either direction, 0.01 mm tolerance), optionally on one layer
//   node drop_seg.mjs "net:/NET"                      every segment and via of the net
//   node drop_seg.mjs "net:/NET@x0,y0,x1,y1[,F.Cu]"   those with both ends (a via: its centre) inside the box; with a
//                                                     layer, only that layer's segments (no vias)
// Coordinates in board frame mm (origin = top-left corner of the Edge.Cuts outline). NET as on the board ("/GND"; a
// name without the "/" also matches).
// Writes <project>.kicad_pcb in place; close the board in KiCad first and reopen it in the MCP afterwards.
// Locked tracks ("(locked yes)" between width and layer) are matched too - the original regex skipped them.
import { readFileSync, writeFileSync } from "node:fs";
import { VIA_RE, boardFrame, project } from "./lib/kproj.mjs";
import { netTable } from "./lib/board_items.mjs";
import { lineStart, parseSegment, sameNet, topBlocks } from "./lib/pcb_edit.mjs";

const P = project();
let t = readFileSync(P.pcb, "utf8");
const F = boardFrame(t);
const nt = netTable(t);
const args = process.argv.slice(2);
const boxes = args.filter((a) => a.startsWith("net:")).map((a) => {
  const [, net, box] = /^net:([^@]+)(?:@(.*))?$/.exec(a);
  const b = box ? box.split(",") : null;
  return { net, b: b ? b.slice(0, 4).map(Number) : null, layer: b ? b[4] : undefined, hit: 0 };
});
const want = args.filter((a) => !a.startsWith("net:")).map((a) => {
  const p = a.split(",");
  return { a: [+p[0], +p[1]], b: [+p[2], +p[3]], layer: p[4], arg: a, hit: 0 };
});
const inBox = (q, x, y) => !q.b || (x >= q.b[0] && x <= q.b[2] && y >= q.b[1] && y <= q.b[3]);
const near = (p, q) => Math.abs(p[0] - q[0]) < 0.011 && Math.abs(p[1] - q[1]) < 0.011;

// cut ranges: [start of the preceding line break, end of the record]
const cuts = [];
const cutRec = (r) => cuts.push([lineStart(t, r), r.end]);
for (const r of topBlocks(t, "segment")) {
  const s = parseSegment(r.text, F, nt);
  if (!s) continue;
  const q = boxes.find((q) => sameNet(s.net, q.net) && (!q.layer || q.layer === s.layer) && inBox(q, s.x1, s.y1) && inBox(q, s.x2, s.y2));
  if (q) {
    q.hit++;
    cutRec(r);
    continue;
  }
  const e1 = [s.x1, s.y1], e2 = [s.x2, s.y2];
  const w = want.find((q) => (!q.layer || q.layer === s.layer) && ((near(e1, q.a) && near(e2, q.b)) || (near(e1, q.b) && near(e2, q.a))));
  if (w) {
    w.hit++;
    cutRec(r);
  }
}
if (boxes.length)
  for (const r of topBlocks(t, "via")) {
    const m = new RegExp(VIA_RE.source).exec(r.text);
    if (!m) continue;
    const net = m[7] ?? nt.get(m[6]) ?? "";
    const q = boxes.find((q) => sameNet(net, q.net) && !q.layer && inBox(q, m[1] - F.ox, m[2] - F.oy));
    if (q) {
      q.hit++;
      cutRec(r);
    }
  }
cuts.sort((a, b) => b[0] - a[0]);
for (const [a, b] of cuts) t = t.slice(0, a) + t.slice(b);
writeFileSync(P.pcb, t);
for (const q of boxes) console.log(`${q.net}${q.b ? " in box" : ""}: ${q.hit} item(s) removed`);
for (const w of want) if (!w.hit) console.log(`not found: ${w.arg}`);
console.log(`${want.reduce((n, w) => n + w.hit, 0)} segment(s) removed`);
