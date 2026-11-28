// Shared by every Node script of this skill: which KiCad project to work on, where its files are, the board frame,
// and the KiCad command-line tools.
//
// Project: `--project <folder | .kicad_pro | .kicad_pcb>` on the command line (taken out of process.argv, so the
// scripts' own argument parsing never sees it), else $KICAD_PROJECT, else the only *.kicad_pro in the current folder.
//
// Board frame: board coordinates in mm with the origin at the top-left corner of the Edge.Cuts outline (x right,
// y down, as KiCad draws it). KiCad's page coordinates = board frame + (ox, oy). Scripts take and print board-frame
// numbers so that a design can be written without knowing where the board sits on the sheet.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { execFileSync } from "node:child_process";

function takeArg(name) {
  const i = process.argv.indexOf(name);
  if (i < 0) return null;
  const v = process.argv[i + 1];
  process.argv.splice(i, 2);
  return v;
}

let cached = null;
export function project() {
  if (cached) return cached;
  let p = takeArg("--project") || process.env.KICAD_PROJECT || null;
  if (!p) {
    const pros = readdirSync(process.cwd()).filter((f) => f.endsWith(".kicad_pro"));
    if (pros.length !== 1) {
      console.error(`no project: pass --project <folder|.kicad_pro>, set KICAD_PROJECT, or run in a folder with one .kicad_pro (found ${pros.length})`);
      process.exit(2);
    }
    p = pros[0];
  }
  p = resolve(p);
  let dir, name;
  if (existsSync(p) && statSync(p).isDirectory()) {
    const pros = readdirSync(p).filter((f) => f.endsWith(".kicad_pro"));
    if (pros.length !== 1) (console.error(`${p}: ${pros.length} .kicad_pro files, name one`), process.exit(2));
    dir = p;
    name = pros[0].replace(/\.kicad_pro$/, "");
  } else {
    dir = dirname(p);
    name = basename(p).replace(/\.kicad_(pro|pcb|sch)$/, "");
  }
  cached = {
    dir,
    name,
    pro: join(dir, `${name}.kicad_pro`),
    pcb: join(dir, `${name}.kicad_pcb`),
    sch: join(dir, `${name}.kicad_sch`),
    dru: join(dir, `${name}.kicad_dru`),
    build: join(dir, "build"),
  };
  process.env.KICAD_PROJECT = cached.pro; // child scripts (execFileSync) inherit the project
  return cached;
}

// Bounding box of the Edge.Cuts outline from the board text: {ox, oy, w, h} in mm (page coordinates of the corner).
export function boardFrame(text) {
  text ??= readFileSync(project().pcb, "utf8");
  const xs = [], ys = [];
  // top-level drawings: KiCad writes them at one tab, closing ")" at one tab (graphics inside footprints sit deeper)
  for (const [rec] of text.matchAll(/\r?\n\t\((?:gr_line|gr_rect|gr_arc|gr_poly|gr_circle)\b[\s\S]*?\r?\n\t\)/g)) {
    if (!rec.includes('(layer "Edge.Cuts")')) continue;
    if (rec.includes("(gr_circle")) {
      const c = rec.match(/\(center ([-\d.]+) ([-\d.]+)\)/), e = rec.match(/\(end ([-\d.]+) ([-\d.]+)\)/);
      if (c && e) {
        const r = Math.hypot(e[1] - c[1], e[2] - c[2]);
        xs.push(+c[1] - r, +c[1] + r), ys.push(+c[2] - r, +c[2] + r);
      }
      continue;
    }
    for (const p of rec.matchAll(/\((?:start|end|mid|xy) ([-\d.]+) ([-\d.]+)\)/g)) (xs.push(+p[1]), ys.push(+p[2]));
  }
  if (!xs.length) throw new Error("no Edge.Cuts outline in the board");
  const ox = Math.min(...xs), oy = Math.min(...ys);
  return { ox, oy, w: Math.max(...xs) - ox, h: Math.max(...ys) - oy };
}

// kicad-cli: $KICAD_CLI, next to $KICAD_PYTHON, the usual install folders, or the PATH.
export function kicadCli() {
  const c = [process.env.KICAD_CLI];
  if (process.env.KICAD_PYTHON) c.push(join(dirname(process.env.KICAD_PYTHON), process.platform === "win32" ? "kicad-cli.exe" : "kicad-cli"));
  if (process.platform === "win32") {
    const pf = process.env.ProgramFiles || "C:\\Program Files";
    if (existsSync(join(pf, "KiCad")))
      for (const v of readdirSync(join(pf, "KiCad")).sort().reverse()) c.push(join(pf, "KiCad", v, "bin", "kicad-cli.exe"));
  } else if (process.platform === "darwin") c.push("/Applications/KiCad/KiCad.app/Contents/MacOS/kicad-cli");
  for (const p of c) if (p && existsSync(p)) return p;
  try {
    execFileSync(process.platform === "win32" ? "where" : "which", ["kicad-cli"], { stdio: "pipe" });
    return "kicad-cli";
  } catch {
    throw new Error("kicad-cli not found: set KICAD_CLI");
  }
}

// KiCad's Python (has pcbnew): $KICAD_PYTHON, then the usual install folders.
export function kicadPython() {
  const c = [process.env.KICAD_PYTHON];
  if (process.platform === "win32") {
    const pf = process.env.ProgramFiles || "C:\\Program Files";
    if (existsSync(join(pf, "KiCad")))
      for (const v of readdirSync(join(pf, "KiCad")).sort().reverse()) c.push(join(pf, "KiCad", v, "bin", "python.exe"));
  } else if (process.platform === "darwin") c.push("/Applications/KiCad/KiCad.app/Contents/Frameworks/Python.framework/Versions/Current/bin/python3");
  else c.push("/usr/bin/python3");
  for (const p of c) if (p && existsSync(p)) return p;
  throw new Error("KiCad's Python not found: set KICAD_PYTHON");
}

// Track and via records of a board file, whether or not they carry "(locked yes)" (KiCad writes it between width and
// layer, which broke every regex that expected layer right after width).
export const SEGMENT_RE = /\(segment\s+(?:\(locked yes\)\s*)?\(start ([-\d.]+) ([-\d.]+)\)\s*\(end ([-\d.]+) ([-\d.]+)\)\s*\(width ([\d.]+)\)\s*(?:\(locked yes\)\s*)?\(layer "([^"]+)"\)\s*(?:\(locked yes\)\s*)?\(net (?:(\d+)|"([^"]*)")\)/g;
export const VIA_RE = /\(via\s+(?:\(locked yes\)\s*)?\(at ([-\d.]+) ([-\d.]+)\)\s*\(size ([\d.]+)\)\s*\(drill ([\d.]+)\)\s*\(layers ([^)]*)\)[\s\S]*?\(net (?:(\d+)|"([^"]*)")\)/g;
