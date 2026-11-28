// Record-level helpers for the scripts that edit a .kicad_pcb as text (drop_seg, drop_via, unlock_tracks, widen_net,
// set_pad_net, apply_calls, patch_*), plus a few geometry helpers of the check scripts. The readers (pads, tracks,
// vias, zones, net names) are in board_items.mjs; this file only adds what editing needs.
import { SEGMENT_RE } from "./kproj.mjs";
import { block, netTable } from "./board_items.mjs";

// Top-level records of one kind ("segment", "via", "segment|arc|via", "zone", "footprint" ...): KiCad writes them at
// one tab. -> [{start, end, text}], start = index of "(", end = index after the closing ")".
export function topBlocks(text, kind) {
  const out = [];
  for (const m of text.matchAll(new RegExp(`\\n\\t\\((?:${kind})(?=[\\s)])`, "g"))) {
    const start = m.index + 2;
    const b = block(text, start);
    out.push({ start, end: start + b.length, text: b });
  }
  return out;
}
// Start of the line break before a record (so that cutting [lineStart, end) leaves no empty line).
export const lineStart = (text, r) => (text[r.start - 3] === "\r" ? r.start - 3 : r.start - 2);

export const eolOf = (text) => (text.includes("\r\n") ? "\r\n" : "\n");

// One segment record -> {x1,y1,x2,y2 (frame), w, layer, net, raw: [x1,y1,x2,y2 as written], widthRaw} or null.
// SEGMENT_RE tolerates "(locked yes)" between width and layer.
export function parseSegment(rec, f, nt = new Map()) {
  const m = new RegExp(SEGMENT_RE.source).exec(rec);
  if (!m) return null;
  return { x1: m[1] - f.ox, y1: m[2] - f.oy, x2: m[3] - f.ox, y2: m[4] - f.oy, w: +m[5], layer: m[6], net: m[8] ?? nt.get(m[7]) ?? "", raw: [m[1], m[2], m[3], m[4]], widthRaw: m[5] };
}

// `(net "name")` for a KiCad 9+ file, `(net N)` for an old file with a net table (N looked up; throws if unknown).
export function netToken(text, name) {
  const t = netTable(text);
  if (!t.size) return `(net "${name}")`;
  for (const [n, nm] of t) if (nm === name) return `(net ${n})`;
  throw new Error(`net ${name} is not in the board's net table`);
}
// net names without the root sheet's "/" compare equal
export const sameNet = (a, b) => a === b || a.replace(/^\//, "") === b.replace(/^\//, "");

// Copper layers in stack order F.Cu, In1.Cu .. InN.Cu, B.Cu (board_items.copperLayers lists the outer ones first).
export const stackOrder = (layers) => {
  const rank = (n) => (n === "F.Cu" ? -1 : n === "B.Cu" ? 1e9 : +(/In(\d+)/.exec(n)?.[1] || 0));
  return [...layers].sort((a, b) => rank(a) - rank(b));
};
// Copper layers a via connects: a through via (F.Cu .. B.Cu) reaches every layer between its two named layers.
export function viaLayers(v, stack) {
  const i = stack.indexOf(v.layers[0]), j = stack.indexOf(v.layers[v.layers.length - 1]);
  return i < 0 || j < 0 ? v.layers : stack.slice(Math.min(i, j), Math.max(i, j) + 1);
}

export const bbox = (poly) => {
  const xs = poly.map((p) => p[0]), ys = poly.map((p) => p[1]);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
};
// distance from a point to a polygon's outline
export const edgeDist = (x, y, poly) => {
  let best = Infinity;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [x1, y1] = poly[j], [x2, y2] = poly[i];
    const dx = x2 - x1, dy = y2 - y1, l2 = dx * dx + dy * dy;
    const t = l2 ? Math.max(0, Math.min(1, ((x - x1) * dx + (y - y1) * dy) / l2)) : 0;
    best = Math.min(best, Math.hypot(x - x1 - t * dx, y - y1 - t * dy));
  }
  return best;
};
