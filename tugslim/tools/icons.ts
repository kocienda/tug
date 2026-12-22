#!/usr/bin/env bun
/**
 * icons — compile lucide's icons and Tug's own glyphs into slim's C icon table.
 *
 *   bun tugslim/tools/icons.ts           write tugslim/core/gen/icons.c
 *   bun tugslim/tools/icons.ts --check   exit 1 when the checked-in table is stale
 *
 * The source is the `lucide-react` the deck draws from, at the version its
 * lockfile installs, so slim and the deck cannot disagree on an icon. Each of
 * its icon modules exports `__iconNode`, the tags and attributes the icon is
 * made of; a module without one is an old name that re-exports a current icon.
 * The export's name marks it as internal, so a module that is neither, a tag
 * or an attribute this does not know, or a path it cannot read is an error
 * here, never an icon quietly missing from slim. Tug's own glyphs come from
 * `TUG_ICON_NODES` in tugdeck/src/components/tugways/tug-icons.tsx.
 *
 * Slim parses no SVG as it runs: every shape becomes moves, lines and Bézier
 * curves in absolute coordinates on the 24 × 24 grid (`slim_path_op` in
 * tugslim/core/slim.h). An arc becomes cubics of a quarter turn or less, and a
 * circle, an ellipse and a rounded corner a cubic per quarter.
 *
 * The table is checked in, so building slim never needs bun, and `--check` is
 * the staleness lint `just lint` runs: a lucide upgrade that is not
 * regenerated fails it.
 */
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const ROOT = join(import.meta.dir, "..", "..");
export const LUCIDE = join(ROOT, "tugdeck", "node_modules", "lucide-react");
export const LUCIDE_ICONS = join(LUCIDE, "dist", "esm", "icons");
export const TUG_ICONS = join(ROOT, "tugdeck", "src", "components", "tugways", "tug-icons.tsx");
export const OUT = join(ROOT, "tugslim", "core", "gen", "icons.c");

export type Attrs = Record<string, string | number>;
export type IconNode = [tag: string, attrs: Attrs][];

/** Path steps, by the names `slim_path_op` gives them. */
export type Op = "MOVE" | "LINE" | "QUAD" | "CUBIC" | "CLOSE";

export interface Part {
  ops: Op[];
  coords: number[];
  /** The part is filled as well as stroked. */
  filled: boolean;
  /** Its own stroke width, or 0 for the icon's. */
  strokeWidth: number;
}

export interface IconSet {
  /** Each icon's own name and its node. */
  icons: Map<string, IconNode>;
  /** Each old name and the current name it stands for. */
  aliases: Map<string, string>;
}

/** How `slim_icon_named` compares names: `file-text` and `FileText` are one. */
export function foldName(name: string): string {
  return name.replace(/-/g, "").toLowerCase();
}

// ---------------------------------------------------------------------------
// Shapes to paths
// ---------------------------------------------------------------------------

/** Control-point distance of a cubic quarter circle of radius 1. */
const KAPPA = 0.5522847498307936;

class Path {
  ops: Op[] = [];
  coords: number[] = [];
  push(op: Op, ...coords: number[]): void {
    this.ops.push(op);
    this.coords.push(...coords);
  }
}

/** An SVG arc from (x1, y1) to (x2, y2), as cubics: the endpoint-to-centre
 * conversion of SVG 2's appendix B.2.4, radii scaled up when too small. */
function arc(
  path: Path,
  x1: number,
  y1: number,
  rxIn: number,
  ryIn: number,
  degrees: number,
  large: boolean,
  sweep: boolean,
  x2: number,
  y2: number,
): void {
  let rx = Math.abs(rxIn);
  let ry = Math.abs(ryIn);
  if (x1 === x2 && y1 === y2) return;
  if (rx === 0 || ry === 0) {
    path.push("LINE", x2, y2);
    return;
  }
  const phi = (degrees * Math.PI) / 180;
  const cos = Math.cos(phi);
  const sin = Math.sin(phi);
  const dx = (x1 - x2) / 2;
  const dy = (y1 - y2) / 2;
  const px = cos * dx + sin * dy;
  const py = -sin * dx + cos * dy;
  const lambda = (px * px) / (rx * rx) + (py * py) / (ry * ry);
  if (lambda > 1) {
    rx *= Math.sqrt(lambda);
    ry *= Math.sqrt(lambda);
  }
  const over = rx * rx * py * py + ry * ry * px * px;
  const root = Math.sqrt(Math.max(0, (rx * rx * ry * ry - over) / over));
  const factor = large === sweep ? -root : root;
  const cxp = (factor * rx * py) / ry;
  const cyp = (-factor * ry * px) / rx;
  const cx = cos * cxp - sin * cyp + (x1 + x2) / 2;
  const cy = sin * cxp + cos * cyp + (y1 + y2) / 2;
  const start = Math.atan2((py - cyp) / ry, (px - cxp) / rx);
  let turn = Math.atan2((-py - cyp) / ry, (-px - cxp) / rx) - start;
  if (sweep && turn < 0) turn += 2 * Math.PI;
  if (!sweep && turn > 0) turn -= 2 * Math.PI;
  /* A hair over a quarter, so a quarter that rounds up stays one curve. */
  const segments = Math.max(1, Math.ceil(Math.abs(turn) / (Math.PI / 2 + 0.001)));
  const step = turn / segments;
  const handle = (4 / 3) * Math.tan(step / 4);
  const at = (u: number, v: number): [number, number] => [
    cx + cos * rx * u - sin * ry * v,
    cy + sin * rx * u + cos * ry * v,
  ];
  for (let i = 0; i < segments; i++) {
    const a = start + i * step;
    const b = a + step;
    const [ca, sa, cb, sb] = [Math.cos(a), Math.sin(a), Math.cos(b), Math.sin(b)];
    const end: [number, number] = i === segments - 1 ? [x2, y2] : at(cb, sb);
    path.push("CUBIC", ...at(ca - handle * sa, sa + handle * ca), ...at(cb + handle * sb, sb - handle * cb), ...end);
  }
}

/** How many arguments each path command takes. */
const ARITY: Record<string, number> = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7, Z: 0 };

/** Reads an SVG path's `d` into absolute moves, lines, curves and closes. */
export function parsePath(d: string): Path {
  const path = new Path();
  let at = 0;
  const skip = () => {
    while (at < d.length && /[\s,]/.test(d[at])) at++;
  };
  const number = (): number => {
    skip();
    const m = /^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/i.exec(d.slice(at));
    if (!m) throw new Error(`expected a number at ${at} in path: ${d}`);
    at += m[0].length;
    return Number(m[0]);
  };
  /* An arc's flags are one digit each and may run into what follows. */
  const flag = (): number => {
    skip();
    if (d[at] !== "0" && d[at] !== "1") throw new Error(`expected an arc flag at ${at} in path: ${d}`);
    return Number(d[at++]);
  };
  let [x, y, startX, startY] = [0, 0, 0, 0];
  /* The last curve's far control, which S and T reflect. */
  let control: { kind: "cubic" | "quad"; x: number; y: number } | null = null;
  let closed = false;
  let command = "";
  for (skip(); at < d.length; skip()) {
    if (/[a-z]/i.test(d[at])) {
      command = d[at++];
      if (ARITY[command.toUpperCase()] === undefined) throw new Error(`unknown command ${command} in path: ${d}`);
    } else if (command === "" || command === "Z" || command === "z") {
      throw new Error(`expected a command at ${at} in path: ${d}`);
    } else if (command === "M") command = "L";
    else if (command === "m") command = "l";
    const kind = command.toUpperCase();
    if (path.ops.length === 0 && kind !== "M") throw new Error(`a path starts with a move: ${d}`);
    const relative = command !== kind;
    const args: number[] = [];
    for (let i = 0; i < ARITY[kind]; i++) args.push(kind === "A" && (i === 3 || i === 4) ? flag() : number());
    const [bx, by] = relative ? [x, y] : [0, 0];
    if (closed && kind !== "M" && kind !== "Z") path.push("MOVE", x, y);
    closed = false;
    const previous = control;
    control = null;
    switch (kind) {
      case "M":
        [x, y] = [bx + args[0], by + args[1]];
        [startX, startY] = [x, y];
        path.push("MOVE", x, y);
        break;
      case "L":
        [x, y] = [bx + args[0], by + args[1]];
        path.push("LINE", x, y);
        break;
      case "H":
        x = bx + args[0];
        path.push("LINE", x, y);
        break;
      case "V":
        y = by + args[0];
        path.push("LINE", x, y);
        break;
      case "C":
      case "S": {
        const first: [number, number] =
          kind === "C"
            ? [bx + args[0], by + args[1]]
            : previous?.kind === "cubic"
              ? [2 * x - previous.x, 2 * y - previous.y]
              : [x, y];
        const [c2x, c2y, ex, ey] = args.slice(-4);
        control = { kind: "cubic", x: bx + c2x, y: by + c2y };
        [x, y] = [bx + ex, by + ey];
        path.push("CUBIC", ...first, control.x, control.y, x, y);
        break;
      }
      case "Q":
      case "T": {
        const [cx, cy]: [number, number] =
          kind === "Q"
            ? [bx + args[0], by + args[1]]
            : previous?.kind === "quad"
              ? [2 * x - previous.x, 2 * y - previous.y]
              : [x, y];
        const [ex, ey] = args.slice(-2);
        control = { kind: "quad", x: cx, y: cy };
        [x, y] = [bx + ex, by + ey];
        path.push("QUAD", cx, cy, x, y);
        break;
      }
      case "A": {
        const [ex, ey] = [bx + args[5], by + args[6]];
        arc(path, x, y, args[0], args[1], args[2], args[3] === 1, args[4] === 1, ex, ey);
        [x, y] = [ex, ey];
        break;
      }
      case "Z":
        path.push("CLOSE");
        [x, y] = [startX, startY];
        closed = true;
        break;
    }
  }
  return path;
}

function ellipse(cx: number, cy: number, rx: number, ry: number): Path {
  const p = new Path();
  const [kx, ky] = [rx * KAPPA, ry * KAPPA];
  p.push("MOVE", cx + rx, cy);
  p.push("CUBIC", cx + rx, cy + ky, cx + kx, cy + ry, cx, cy + ry);
  p.push("CUBIC", cx - kx, cy + ry, cx - rx, cy + ky, cx - rx, cy);
  p.push("CUBIC", cx - rx, cy - ky, cx - kx, cy - ry, cx, cy - ry);
  p.push("CUBIC", cx + kx, cy - ry, cx + rx, cy - ky, cx + rx, cy);
  p.push("CLOSE");
  return p;
}

function rect(x: number, y: number, w: number, h: number, rxIn?: number, ryIn?: number): Path {
  const p = new Path();
  /* SVG's rule: one radius given stands for both, each held to half a side. */
  const rx = Math.min(rxIn ?? ryIn ?? 0, w / 2);
  const ry = Math.min(ryIn ?? rxIn ?? 0, h / 2);
  const [r, b] = [x + w, y + h];
  if (rx <= 0 || ry <= 0) {
    p.push("MOVE", x, y);
    p.push("LINE", r, y);
    p.push("LINE", r, b);
    p.push("LINE", x, b);
    p.push("CLOSE");
    return p;
  }
  const [kx, ky] = [rx * (1 - KAPPA), ry * (1 - KAPPA)];
  p.push("MOVE", x + rx, y);
  p.push("LINE", r - rx, y);
  p.push("CUBIC", r - kx, y, r, y + ky, r, y + ry);
  p.push("LINE", r, b - ry);
  p.push("CUBIC", r, b - ky, r - kx, b, r - rx, b);
  p.push("LINE", x + rx, b);
  p.push("CUBIC", x + kx, b, x, b - ky, x, b - ry);
  p.push("LINE", x, y + ry);
  p.push("CUBIC", x, y + ky, x + kx, y, x + rx, y);
  p.push("CLOSE");
  return p;
}

function polyline(points: string, close: boolean): Path {
  const n = points.trim().split(/[\s,]+/).map(Number);
  if (n.length < 4 || n.length % 2 !== 0 || n.some(Number.isNaN)) throw new Error(`bad points: ${points}`);
  const p = new Path();
  for (let i = 0; i < n.length; i += 2) p.push(i === 0 ? "MOVE" : "LINE", n[i], n[i + 1]);
  if (close) p.push("CLOSE");
  return p;
}

/** The geometry attributes each tag must have, and those it may. */
const GEOMETRY: Record<string, { required: string[]; optional: string[] }> = {
  path: { required: ["d"], optional: [] },
  circle: { required: ["cx", "cy", "r"], optional: [] },
  ellipse: { required: ["cx", "cy", "rx", "ry"], optional: [] },
  rect: { required: ["width", "height", "x", "y"], optional: ["rx", "ry"] },
  line: { required: ["x1", "y1", "x2", "y2"], optional: [] },
  polyline: { required: ["points"], optional: [] },
  polygon: { required: ["points"], optional: [] },
};

/** One `[tag, attrs]` of an icon node, as a part of a slim shape. */
export function compilePart(tag: string, attrs: Attrs): Part {
  const known = GEOMETRY[tag];
  if (!known) throw new Error(`unknown tag <${tag}>`);
  for (const name of known.required) {
    if (attrs[name] === undefined) throw new Error(`<${tag}> has no ${name}`);
  }
  const n = (name: string): number => {
    const v = attrs[name] === "" ? NaN : Number(attrs[name]);
    if (!Number.isFinite(v)) throw new Error(`<${tag}> ${name} is not a number: ${attrs[name]}`);
    return v;
  };
  const optional = (name: string): number | undefined => (attrs[name] === undefined ? undefined : n(name));
  let filled = false;
  let strokeWidth = 0;
  for (const [name, value] of Object.entries(attrs)) {
    if (name === "key" || known.required.includes(name) || known.optional.includes(name)) continue;
    if (name === "fill" && (value === "currentColor" || value === "none")) filled = value === "currentColor";
    else if (name === "stroke-width" && n(name) > 0) strokeWidth = n(name);
    else throw new Error(`<${tag}> has ${name}="${value}", which slim's table cannot hold`);
  }
  let path: Path;
  switch (tag) {
    case "path":
      path = parsePath(String(attrs.d));
      break;
    case "circle":
      path = ellipse(n("cx"), n("cy"), n("r"), n("r"));
      break;
    case "ellipse":
      path = ellipse(n("cx"), n("cy"), n("rx"), n("ry"));
      break;
    case "rect":
      path = rect(n("x"), n("y"), n("width"), n("height"), optional("rx"), optional("ry"));
      break;
    case "line":
      path = new Path();
      path.push("MOVE", n("x1"), n("y1"));
      path.push("LINE", n("x2"), n("y2"));
      break;
    default:
      path = polyline(String(attrs.points), tag === "polygon");
  }
  return { ops: path.ops, coords: path.coords, filled, strokeWidth };
}

// ---------------------------------------------------------------------------
// Reading the sources
// ---------------------------------------------------------------------------

/** Every icon module in `dir`: its shapes, or the name it re-exports. */
export async function readLucide(dir: string = LUCIDE_ICONS): Promise<IconSet> {
  const icons = new Map<string, IconNode>();
  const aliases = new Map<string, string>();
  const names = readdirSync(dir)
    .filter((f) => f.endsWith(".mjs") && f !== "index.mjs")
    .map((f) => f.slice(0, -".mjs".length))
    .sort();
  if (names.length === 0) throw new Error(`no icon modules in ${dir}`);
  for (const name of names) {
    const file = join(dir, `${name}.mjs`);
    const reexport = /^export \{ default \} from '\.\/([\w-]+)\.mjs';$/m.exec(readFileSync(file, "utf8"));
    if (reexport) {
      aliases.set(name, reexport[1]);
      continue;
    }
    const node = ((await import(file)) as { __iconNode?: IconNode }).__iconNode;
    if (!Array.isArray(node) || node.length === 0) {
      throw new Error(`${name}.mjs has neither shapes (__iconNode) nor a name it re-exports`);
    }
    icons.set(name, node);
  }
  return { icons, aliases };
}

/** Lucide's icons and Tug's own glyphs, one set. */
export async function readAll(): Promise<IconSet> {
  const set = await readLucide();
  const { TUG_ICON_NODES } = (await import(TUG_ICONS)) as { TUG_ICON_NODES: Record<string, IconNode> };
  for (const [name, node] of Object.entries(TUG_ICON_NODES)) {
    if (set.icons.has(name) || set.aliases.has(name)) throw new Error(`lucide now has an icon named ${name}`);
    set.icons.set(name, node);
  }
  return set;
}

/** Every name with the icon it stands for, sorted as the C lookup compares.
 * Two names that fold together (`grid-2x2` and `grid-2-x-2`) must be one icon. */
export function nameTable(set: IconSet): { name: string; icon: string }[] {
  const rows = [...set.icons.keys()].map((name) => ({ name, icon: name }));
  for (const [name, target] of set.aliases) {
    if (!set.icons.has(target)) throw new Error(`${name} re-exports ${target}, which is not an icon`);
    rows.push({ name, icon: target });
  }
  const key = (name: string) => `${foldName(name)} ${name}`;
  rows.sort((a, b) => (key(a.name) < key(b.name) ? -1 : 1));
  for (let i = 1; i < rows.length; i++) {
    const [a, b] = [rows[i - 1], rows[i]];
    if (foldName(a.name) === foldName(b.name) && a.icon !== b.icon) {
      throw new Error(`${a.name} and ${b.name} read as one name and are two icons`);
    }
  }
  return rows;
}

// ---------------------------------------------------------------------------
// The C table
// ---------------------------------------------------------------------------

function num(n: number): string {
  const s = String(Math.round(n * 1e4) / 1e4 + 0);
  return s.includes(".") ? `${s}f` : s;
}

/** `items` as comma-separated lines of at most 100 columns. */
function wrap(items: string[]): string[] {
  const lines: string[] = [];
  let line = "   ";
  for (const item of items) {
    if (line.length + item.length + 2 > 100) {
      lines.push(line);
      line = "   ";
    }
    line += ` ${item},`;
  }
  lines.push(line);
  return lines;
}

/** The C source of the table for `set`. */
export function emit(set: IconSet, version: string): string {
  const icons = [...set.icons.keys()].sort();
  const index = new Map(icons.map((name, i) => [name, i]));
  const ops: Op[] = [];
  const coords: number[] = [];
  const parts: string[] = [];
  const shapes: string[] = [];
  for (const name of icons) {
    const first = parts.length;
    for (const [tag, attrs] of set.icons.get(name)!) {
      let part: Part;
      try {
        part = compilePart(tag, attrs);
      } catch (e) {
        throw new Error(`${name}: ${(e as Error).message}`);
      }
      const paint = part.filled ? "SLIM_PAINT_BOTH" : "SLIM_PAINT_INHERIT";
      parts.push(
        `    {ops + ${ops.length}, ${part.ops.length}, coords + ${coords.length}, ${paint}, ${num(part.strokeWidth)}},`,
      );
      ops.push(...part.ops);
      coords.push(...part.coords);
    }
    shapes.push(`    {24, 24, parts + ${first}, ${parts.length - first}}, /* ${name} */`);
  }
  const names = nameTable(set);
  const letter: Record<Op, string> = { MOVE: "M", LINE: "L", QUAD: "Q", CUBIC: "C", CLOSE: "Z" };
  return [
    "/*",
    " * icons.c — GENERATED by tugslim/tools/icons.ts from the icons of",
    ` * lucide-react ${version} and Tug's own in tugdeck/src/components/tugways/tug-icons.tsx.`,
    " * Do not edit: run `bun tugslim/tools/icons.ts`. `just lint` fails when this is stale.",
    " *",
    " * Lucide is ISC, copyright Lucide Icons and Contributors; the icons it derives",
    " * from Feather are MIT, copyright Cole Bemis. THIRD_PARTY_NOTICES.md has both texts.",
    " */",
    '#include "slim_icons.h"',
    "",
    ...(Object.keys(letter) as Op[]).map((op) => `#define ${letter[op]} SLIM_PATH_${op}`),
    "",
    "static const uint8_t ops[] = {",
    ...wrap(ops.map((op) => letter[op])),
    "};",
    "",
    "static const float coords[] = {",
    ...wrap(coords.map(num)),
    "};",
    "",
    "static const slim_shape_part parts[] = {",
    ...parts,
    "};",
    "",
    `const size_t slim_icon_shape_count = ${shapes.length};`,
    "",
    "const slim_shape slim_icon_shapes[] = {",
    ...shapes,
    "};",
    "",
    `const size_t slim_icon_name_count = ${names.length};`,
    "",
    "/* Every name, old ones included, sorted as slim_icon_named compares them. */",
    "const slim_icon_name slim_icon_names[] = {",
    ...names.map(({ name, icon }) => `    {"${name}", ${index.get(icon)}},`),
    "};",
    "",
  ].join("\n");
}

export function lucideVersion(): string {
  return (JSON.parse(readFileSync(join(LUCIDE, "package.json"), "utf8")) as { version: string }).version;
}

/** True when the table at `path` is not `source`. */
export function isStale(path: string, source: string): boolean {
  return !existsSync(path) || readFileSync(path, "utf8") !== source;
}

async function main(): Promise<number> {
  const source = emit(await readAll(), lucideVersion());
  if (process.argv.includes("--check")) {
    if (isStale(OUT, source)) {
      console.error(
        "slim-icons: tugslim/core/gen/icons.c is stale against lucide-react and tug-icons.tsx — " +
          "run `bun tugslim/tools/icons.ts` and commit the result",
      );
      return 1;
    }
    console.log("slim-icons: tugslim/core/gen/icons.c matches lucide-react and tug-icons.tsx");
    return 0;
  }
  writeFileSync(OUT, source);
  console.log(`slim-icons: wrote ${OUT}`);
  return 0;
}

if (import.meta.main) process.exit(await main());
