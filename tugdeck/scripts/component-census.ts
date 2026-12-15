/**
 * component-census — the component library's public surface, read from the
 * tree and written as one checked-in file.
 *
 * The census is a mode of the component checker: it reads the same files
 * `component-conformance.ts` reads, with the same notion of a primitive, and
 * `audit-components.ts` runs it. For each primitive — a top-level
 * `components/tugways/tug-*.tsx`, or one under `internal/` — it records:
 *
 *  - its **tier**: `primitive` at the top level, `internal` for a building
 *    block under `internal/`;
 *  - the component the file exports, when it exports one, and the type its
 *    `forwardRef` exposes as the ref;
 *  - its **data-slot**: the root slot `tug-<name>` when an element carries
 *    it, and every other `tug-…` slot literal the file and its own parts
 *    write;
 *  - every exported **surface type**: an interface or type alias named
 *    `…Props`, `…Handle` or `…Delegate`, declared in the file or re-exported
 *    by it from a module the tree holds, with its `extends` clause and each
 *    member's declaration.
 *
 * A member's declaration is its full type text with whitespace normalised, so
 * a changed union or a changed callback signature is a changed surface and
 * shows as a diff of the snapshot.
 *
 * Each member of a `…Props` interface whose component is drawn as JSX
 * somewhere in the tree also carries its **caller count**: how many JSX tags
 * of that component outside the gallery and the tests pass the prop by name
 * (`size?: TugSize // 12 callers`). A prop passed only through a spread is
 * not counted. The counts move with every feature that draws a primitive, so
 * the staleness check reads the snapshot without them: they are refreshed
 * each time the snapshot is written, and a stale count never fails the audit.
 *
 * The snapshot is one file, one block per primitive sorted by path, each block
 * opening on its own `## ` heading. Two arcs that change different primitives
 * change disjoint blocks, and a conflict in the file is resolved by
 * regenerating it rather than by hand.
 *
 * Beside the snapshot the census has a canonical JSON form (`surfaceJson`)
 * and a per-entry hash (`censusEntryHash`), both without caller counts, for
 * programs that read the surface rather than people.
 *
 * Every function here is a pure function of paths and source text, so the
 * tests drive them over fixture strings.
 *
 * @module scripts/component-census
 */

import { createHash } from "node:crypto";
import path from "path";

import {
  blankComments,
  componentName,
  exportsComponent,
  forwardRefTypes,
  isPrimitive,
  NAMED_REEXPORT_RE,
  ownParts,
  resolveSpecifier,
  slotTags,
} from "./component-conformance";

/** The snapshot's path, relative to `tugdeck/`. */
export const SURFACE_FILE = "scripts/component-surface.md";

/** The command that regenerates the snapshot, run from `tugdeck/`. */
export const SURFACE_WRITE_COMMAND = "bun run census:write";

/** One member of a surface type: its name, whether optional, and its declaration. */
export interface SurfaceMember {
  name: string;
  optional: boolean;
  /** The whole declaration, whitespace-normalised: `size?: TugSize`. */
  text: string;
}

/** One exported surface type: a `…Props`, `…Handle` or `…Delegate`. */
export interface SurfaceType {
  name: string;
  kind: "interface" | "type";
  /** Where it is declared, repo-relative; the primitive's own file or a part. */
  declaredIn: string;
  /** The `extends` clause of an interface, normalised, or `""`. */
  heritage: string;
  /** An interface's members, in source order; empty for an alias. */
  members: SurfaceMember[];
  /** An alias's right-hand side, normalised; `""` for an interface. */
  alias: string;
}

/** One primitive's public surface. */
export interface PrimitiveSurface {
  /** Repo-relative path of the primitive's file. */
  path: string;
  /** `tug-button`, or `internal/tug-box-context` for a building block. */
  id: string;
  tier: "primitive" | "internal";
  /** The component the file exports, or `null` for a module that exports none. */
  component: string | null;
  /** The types its `forwardRef` calls expose, sorted. */
  refs: string[];
  /** The root slot `tug-<name>` when an element carries it, else `null`. */
  rootSlot: string | null;
  /** Every other `tug-…` slot literal written by the file and its parts, sorted. */
  slots: string[];
  types: SurfaceType[];
}

const SURFACE_SUFFIX = /(?:Props|Handle|Delegate)$/;

/** Collapse whitespace and tidy the spacing brackets and separators leave. */
export function normalizeType(text: string): string {
  return text
    .replace(/\s+/g, " ")
    .replace(/([(<[{])\s+/g, "$1")
    .replace(/\s+([)>\]}])/g, "$1")
    .replace(/[;,]\s*([)>\]}])/g, "$1")
    .replace(/:\s*\|\s*/g, ": ")
    .replace(/=\s*\|\s*/g, "= ")
    .trim()
    .replace(/^[|&]\s*/, "")
    .replace(/[;,]$/, "");
}

/**
 * The offset just past the bracket that closes the one opened before
 * `from`, reading `{ ( [ <` as openers, skipping quoted strings, and reading
 * the `>` of `=>` as no closer. `text.length` when it never closes.
 */
function closeOf(text: string, from: number): number {
  let depth = 1;
  let quote: string | null = null;
  for (let i = from; i < text.length; i++) {
    const c = text[i];
    if (quote !== null) {
      if (c === "\\") i++;
      else if (c === quote) quote = null;
      continue;
    }
    if (c === '"' || c === "'" || c === "`") quote = c;
    else if (c === "{" || c === "(" || c === "[" || c === "<") depth++;
    else if (c === "}" || c === ")" || c === "]" || (c === ">" && text[i - 1] !== "=")) {
      depth--;
      if (depth === 0) return i + 1;
    }
  }
  return text.length;
}

/**
 * The head of a member declaration: an optional `readonly`, the name (bare,
 * quoted or computed), an optional `?`, and the `:` of a property or the
 * `(`/`<` of a method signature.
 */
export const MEMBER_HEAD = /^(readonly\s+)?(\[[^\]]*\]|"[^"]*"|'[^']*'|[\w$]+)(\?)?\s*([:(<])/;

/**
 * The members of an interface body (the text between its braces, comments
 * blanked). A member ends at a `;` or `,` at the body's own level, or at a
 * line break there when the text so far is complete — it does not end on a
 * `|`, `&`, `=>` or `:`, and the next line does not continue it with `|` or
 * `&`.
 */
export function parseMembers(body: string): SurfaceMember[] {
  const raw: string[] = [];
  let depth = 0;
  let quote: string | null = null;
  let current = "";
  const flush = () => {
    if (current.trim() !== "") raw.push(current);
    current = "";
  };
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (quote !== null) {
      current += c;
      if (c === "\\") current += body[++i] ?? "";
      else if (c === quote) quote = null;
      continue;
    }
    if (c === '"' || c === "'" || c === "`") quote = c;
    else if (c === "{" || c === "(" || c === "[" || c === "<") depth++;
    else if (c === "}" || c === ")" || c === "]" || (c === ">" && body[i - 1] !== "=")) depth--;
    if (depth === 0 && (c === ";" || c === ",")) {
      flush();
      continue;
    }
    if (depth === 0 && c === "\n") {
      const sofar = current.trim();
      const next = body.slice(i + 1).trimStart();
      const open = /(?:[|&:]|=>)$/.test(sofar) || /^[|&]/.test(next);
      if (sofar !== "" && !open) {
        flush();
        continue;
      }
    }
    current += c;
  }
  flush();
  const out: SurfaceMember[] = [];
  for (const text of raw.map(normalizeType)) {
    const head = MEMBER_HEAD.exec(text);
    if (head === null) continue;
    out.push({ name: head[2].replace(/^["']|["']$/g, ""), optional: head[3] === "?", text });
  }
  return out;
}

/**
 * Every exported surface type a module declares, by name: interfaces and
 * type aliases whose names end `Props`, `Handle` or `Delegate`. With
 * `names`, the declarations of those names whether exported or not, which is
 * how a type a primitive re-exports is read from the part that declares it.
 * Either way, an unexported surface type of the same module that one of
 * those extends or names in its alias is read too.
 */
export function surfaceTypesOf(file: string, source: string, names?: Set<string>): SurfaceType[] {
  const wanted = (name: string, exported: boolean) =>
    names === undefined ? exported && SURFACE_SUFFIX.test(name) : names.has(name);
  const out = typesOf(file, source, wanted);
  // A base a surface type extends, or a member of an alias, declared in the
  // same file and not exported is surface all the same: its members reach
  // every caller through the type that names it.
  const have = new Set(out.map((t) => t.name));
  for (let i = 0; i < out.length; i++) {
    const refs = `${out[i].heritage} ${out[i].alias}`.match(/[A-Za-z_$][\w$]*/g) ?? [];
    const missing = new Set(refs.filter((r) => SURFACE_SUFFIX.test(r) && !have.has(r)));
    if (missing.size === 0) continue;
    for (const t of typesOf(file, source, (name) => missing.has(name))) {
      have.add(t.name);
      out.push(t);
    }
  }
  return out;
}

/** The interfaces and type aliases of a file that `wanted` picks, by name and whether exported. */
function typesOf(file: string, source: string, wanted: (name: string, exported: boolean) => boolean): SurfaceType[] {
  const code = blankComments(source);
  const out: SurfaceType[] = [];
  for (const m of code.matchAll(/(^|\n)[ \t]*(export\s+)?interface\s+([\w$]+)/g)) {
    const name = m[3];
    if (!wanted(name, m[2] !== undefined)) continue;
    let i = (m.index ?? 0) + m[0].length;
    // Step over the generic parameters, which may hold `{}` defaults.
    if (code.slice(i).trimStart().startsWith("<")) {
      i = code.indexOf("<", i);
      i = closeOf(code, i + 1);
    }
    const brace = code.indexOf("{", i);
    if (brace < 0) continue;
    const heritage = normalizeType(code.slice(i, brace).replace(/^\s*extends\b/, ""));
    const end = closeOf(code, brace + 1);
    out.push({
      name,
      kind: "interface",
      declaredIn: file,
      heritage,
      members: parseMembers(code.slice(brace + 1, end - 1)),
      alias: "",
    });
  }
  for (const m of code.matchAll(/(^|\n)[ \t]*(export\s+)?type\s+([\w$]+)\s*(<)?/g)) {
    const name = m[3];
    if (!wanted(name, m[2] !== undefined)) continue;
    let i = (m.index ?? 0) + m[0].length;
    if (m[4] !== undefined) i = closeOf(code, i);
    const eq = code.indexOf("=", i);
    if (eq < 0 || code.slice(i, eq).trim() !== "") continue;
    // The alias runs to the first `;` at its own level, or the end.
    let depth = 0;
    let j = eq + 1;
    let quote: string | null = null;
    for (; j < code.length; j++) {
      const c = code[j];
      if (quote !== null) {
        if (c === "\\") j++;
        else if (c === quote) quote = null;
        continue;
      }
      if (c === '"' || c === "'" || c === "`") quote = c;
      else if (c === "{" || c === "(" || c === "[" || c === "<") depth++;
      else if (c === "}" || c === ")" || c === "]" || (c === ">" && code[j - 1] !== "=")) depth--;
      else if (depth === 0 && c === ";") break;
    }
    out.push({
      name,
      kind: "type",
      declaredIn: file,
      heritage: "",
      members: [],
      alias: normalizeType(code.slice(eq + 1, j)),
    });
  }
  return out;
}

/**
 * The surface types a primitive re-exports from a module the tree holds:
 * each `export { … } from "./…"` name that ends `Props`, `Handle` or
 * `Delegate`, read from the module that declares it, under the name the
 * primitive exports it as.
 */
function reexportedSurfaceTypes(file: string, source: string, sources: Map<string, string>): SurfaceType[] {
  const out: SurfaceType[] = [];
  for (const m of blankComments(source).matchAll(NAMED_REEXPORT_RE)) {
    const resolved = resolveSpecifier(file, m[2]);
    if (resolved === null) continue;
    const module = [`${resolved}.ts`, `${resolved}.tsx`].find((c) => sources.has(c));
    if (module === undefined) continue;
    const asName = new Map<string, string>();
    for (const item of m[1].split(",")) {
      const [original, exported] = item
        .replace(/^\s*type\s+/, "")
        .split(/\s+as\s+/)
        .map((s) => s.trim());
      if (original === undefined || original === "") continue;
      const name = exported ?? original;
      if (SURFACE_SUFFIX.test(name)) asName.set(original, name);
    }
    if (asName.size === 0) continue;
    for (const t of surfaceTypesOf(module, sources.get(module) ?? "", new Set(asName.keys()))) {
      out.push({ ...t, name: asName.get(t.name) ?? t.name });
    }
  }
  return out;
}

/** Every `tug-…` slot literal a source writes as a `data-slot`, JSX or object key. */
export function slotLiterals(source: string): string[] {
  const code = blankComments(source);
  const out = new Set<string>();
  for (const m of code.matchAll(/(?:\bdata-slot=|["']data-slot["']\s*:)\s*/g)) {
    let i = (m.index ?? 0) + m[0].length;
    let value: string;
    if (code[i] === "{") value = code.slice(i, closeOf(code, i + 1));
    else {
      const q = /^["'][^"']*["']/.exec(code.slice(i));
      if (q === null) continue;
      value = q[0];
    }
    for (const lit of value.matchAll(/["'](tug-[a-z0-9-]+)["']/g)) out.add(lit[1]);
    i += value.length;
  }
  return [...out].sort();
}

/** The census id of a primitive: `tug-button`, `internal/tug-box-context`. */
export function surfaceId(file: string): string {
  const base = path.posix.basename(file, ".tsx");
  return path.posix.basename(path.posix.dirname(file)) === "internal" ? `internal/${base}` : base;
}

/** The public surface of every primitive in the tree, sorted by id. */
export function census(files: { path: string; source: string }[]): PrimitiveSurface[] {
  const sources = new Map(files.map((f) => [f.path, f.source]));
  const out: PrimitiveSurface[] = [];
  for (const f of files) {
    if (!isPrimitive(f.path)) continue;
    const base = path.posix.basename(f.path, ".tsx");
    const parts = ownParts(f.path, sources);
    const root = slotTags(f.source, base).length > 0 ? base : null;
    const slots = new Set(slotLiterals(f.source));
    for (const part of parts) for (const s of slotLiterals(sources.get(part) ?? "")) slots.add(s);
    if (root !== null) slots.delete(root);
    const own = surfaceTypesOf(f.path, f.source);
    const seen = new Set(own.map((t) => t.name));
    const types = [...own];
    for (const t of reexportedSurfaceTypes(f.path, f.source, sources)) {
      if (!seen.has(t.name)) {
        seen.add(t.name);
        types.push(t);
      }
    }
    out.push({
      path: f.path,
      id: surfaceId(f.path),
      tier: path.posix.basename(path.posix.dirname(f.path)) === "internal" ? "internal" : "primitive",
      component: exportsComponent(f.path, f.source) ? componentName(f.path) : null,
      refs: [...new Set(forwardRefTypes(f.source))].sort(),
      rootSlot: root,
      slots: [...slots].sort(),
      types: types.sort((a, b) => a.name.localeCompare(b.name)),
    });
  }
  return out.sort((a, b) => a.id.localeCompare(b.id));
}

/**
 * The attribute names of each JSX opening tag of `component` in `source`, one
 * list per tag. A spread (`{...rest}`) names nothing, and a type argument
 * (`<TugListView<Source>`) is skipped.
 */
export function jsxAttributes(source: string, component: string): string[][] {
  const out: string[][] = [];
  const head = new RegExp(`<${component.replace(/\$/g, "\\$")}(?![\\w$.])`, "g");
  for (const m of source.matchAll(head)) {
    let i = (m.index ?? 0) + m[0].length;
    if (source[i] === "<") {
      let angle = 0;
      for (; i < source.length; i++) {
        if (source[i] === "<") angle++;
        else if (source[i] === ">" && --angle === 0) {
          i++;
          break;
        }
      }
    }
    const names: string[] = [];
    let depth = 0;
    let quote: string | null = null;
    for (; i < source.length; i++) {
      const c = source[i];
      if (quote !== null) {
        if (c === "\\") i++;
        else if (c === quote) quote = null;
        continue;
      }
      // A comment inside the tag (`{/* … */}`, `// …` in a handler) is skipped
      // whole, so an apostrophe in it opens no string.
      if (c === "/" && source[i + 1] === "/") {
        const end = source.indexOf("\n", i);
        i = end === -1 ? source.length : end;
        continue;
      }
      if (c === "/" && source[i + 1] === "*") {
        const end = source.indexOf("*/", i + 2);
        i = end === -1 ? source.length : end + 1;
        continue;
      }
      if (c === '"' || c === "'" || c === "`") {
        quote = c;
        continue;
      }
      if (c === "{" || c === "(" || c === "[") depth++;
      else if (c === "}" || c === ")" || c === "]") depth--;
      else if (depth === 0 && c === ">") break;
      else if (depth === 0 && /[A-Za-z_$]/.test(c) && /\s/.test(source[i - 1] ?? "")) {
        const name = /^[\w$:-]+/.exec(source.slice(i))![0];
        names.push(name);
        i += name.length - 1;
      }
    }
    out.push(names);
  }
  return out;
}

/** Whether a file's JSX is a caller the counts read: not the gallery, not a test. */
function countsAsCaller(file: string): boolean {
  return !/\/__tests__\/|\.test\.tsx?$|\/cards\/gallery-[^/]*$/.test(file);
}

/**
 * Every `…Props` member's caller count, keyed `<declaredIn> <Type>.<member>`:
 * the JSX tags of the type's component (`TugBadgeProps` → `<TugBadge`)
 * outside the gallery and the tests that pass the member by name, and the
 * tags of every component whose props interface extends it, at any remove
 * (`TugPushButton` passes the button's props, and a feature's
 * `SessionIdentityRow` the session row's). A type whose components no file in
 * the tree draws as JSX has no counts.
 */
export function callerCounts(surface: PrimitiveSurface[], files: { path: string; source: string }[]): Map<string, number> {
  const out = new Map<string, number>();
  const tagsOf = new Map<string, { anywhere: boolean; callers: string[][] }>();
  const readTags = (component: string) => {
    const known = tagsOf.get(component);
    if (known !== undefined) return known;
    let anywhere = false;
    const callers: string[][] = [];
    for (const f of files) {
      if (!f.source.includes(`<${component}`)) continue;
      const tags = jsxAttributes(f.source, component);
      if (tags.length > 0) anywhere = true;
      if (countsAsCaller(f.path)) callers.push(...tags);
    }
    const read = { anywhere, callers };
    tagsOf.set(component, read);
    return read;
  };
  const propsTypes = [
    ...surface.flatMap((p) => p.types),
    ...files.filter((f) => countsAsCaller(f.path) && !isPrimitive(f.path)).flatMap((f) => surfaceTypesOf(f.path, f.source)),
  ].filter((t) => t.kind === "interface" && t.name.endsWith("Props"));
  const extendersOf = (name: string): string[] => {
    const out = new Set<string>([name]);
    for (let grew = true; grew; ) {
      grew = false;
      for (const t of propsTypes) {
        if (out.has(t.name)) continue;
        if ([...out].some((n) => new RegExp(`\\b${n}\\b`).test(t.heritage))) {
          out.add(t.name);
          grew = true;
        }
      }
    }
    return [...out];
  };
  for (const p of surface) {
    for (const t of p.types) {
      if (t.kind !== "interface" || !t.name.endsWith("Props")) continue;
      const reads = extendersOf(t.name).map((n) => readTags(n.slice(0, -"Props".length)));
      if (!reads.some((r) => r.anywhere)) continue;
      const callers = reads.flatMap((r) => r.callers);
      for (const m of t.members) {
        out.set(`${t.declaredIn} ${t.name}.${m.name}`, callers.filter((tag) => tag.includes(m.name)).length);
      }
    }
  }
  return out;
}

/** A count's annotation on a member line. */
function callerNote(n: number): string {
  return ` // ${n} caller${n === 1 ? "" : "s"}`;
}

/** A snapshot with its caller counts taken out, which is what staleness compares. */
export function withoutCallerCounts(text: string): string {
  return text.replace(/ \/\/ \d+ callers?$/gm, "");
}

/** The snapshot's opening, above the first primitive's block. */
const SURFACE_HEADER = [
  "# Component library surface",
  "",
  `Generated by \`${SURFACE_WRITE_COMMAND}\` from \`tugdeck/scripts/component-census.ts\`; do not edit by hand. \`audit-components\` fails while it is stale. A conflict in it is resolved by regenerating it.`,
  "",
];

/** One primitive's block of the snapshot, from its heading to its last line. */
export function renderPrimitive(p: PrimitiveSurface, counts: ReadonlyMap<string, number> = new Map()): string {
  const lines = [`## ${p.id}`, ""];
  lines.push(`- tier: ${p.tier}`);
  lines.push(`- component: ${p.component === null ? "none" : `\`${p.component}\``}`);
  if (p.refs.length > 0) lines.push(`- ref: ${p.refs.map((r) => `\`${r}\``).join(", ")}`);
  lines.push(`- data-slot: ${p.rootSlot === null ? "none" : `\`${p.rootSlot}\``}`);
  if (p.slots.length > 0) lines.push(`- other slots: ${p.slots.map((s) => `\`${s}\``).join(", ")}`);
  for (const t of p.types) {
    lines.push("");
    const where = t.declaredIn === p.path ? "" : ` (in \`${t.declaredIn}\`)`;
    if (t.kind === "type") {
      lines.push(`### type ${t.name}${where}`, "", "```ts", `= ${t.alias}`, "```");
      continue;
    }
    const heritage = t.heritage === "" ? "" : ` extends \`${t.heritage}\``;
    lines.push(`### ${t.name}${heritage}${where}`, "");
    if (t.members.length === 0) lines.push("(no members of its own)");
    else {
      const note = (m: SurfaceMember) => {
        const n = counts.get(`${t.declaredIn} ${t.name}.${m.name}`);
        return n === undefined ? "" : callerNote(n);
      };
      lines.push("```ts", ...t.members.map((m) => m.text + note(m)), "```");
    }
  }
  return lines.join("\n");
}

/** The whole snapshot. */
export function renderSurface(surface: PrimitiveSurface[], counts: ReadonlyMap<string, number> = new Map()): string {
  return [...SURFACE_HEADER, ...surface.map((p) => `${renderPrimitive(p, counts)}\n`)].join("\n");
}

/** One prop name and the props interfaces that declare it. */
export interface PropNameUse {
  name: string;
  /** The `Tug…Props` interfaces that declare it, sorted. */
  interfaces: string[];
  /** The primitives those interfaces belong to, sorted. */
  primitives: string[];
}

/**
 * Every prop name the library's `Tug…Props` interfaces declare as a member
 * of their own, with the interfaces that declare it: the census the prop
 * families are read from. A name inherited through `extends` is the parent
 * interface's, and is counted there. Sorted by how many interfaces take the
 * name, most first, then by name.
 */
export function propNames(surface: PrimitiveSurface[]): PropNameUse[] {
  const byName = new Map<string, { interfaces: Set<string>; primitives: Set<string> }>();
  const seen = new Set<string>();
  for (const p of surface) {
    for (const t of p.types) {
      if (t.kind !== "interface" || !/^Tug\w*Props$/.test(t.name)) continue;
      // A type two primitives both re-export is one interface, counted once.
      const key = `${t.declaredIn} ${t.name}`;
      const first = !seen.has(key);
      seen.add(key);
      for (const m of t.members) {
        const use = byName.get(m.name) ?? { interfaces: new Set(), primitives: new Set() };
        if (first) use.interfaces.add(t.name);
        use.primitives.add(p.id);
        byName.set(m.name, use);
      }
    }
  }
  return [...byName]
    .map(([name, u]) => ({ name, interfaces: [...u.interfaces].sort(), primitives: [...u.primitives].sort() }))
    .sort((a, b) => b.interfaces.length - a.interfaces.length || a.name.localeCompare(b.name));
}

/** The prop-name report: a count line, then one line per name. */
export function renderPropNames(uses: PropNameUse[]): string {
  const interfaces = new Set(uses.flatMap((u) => u.interfaces));
  const single = uses.filter((u) => u.interfaces.length === 1).length;
  const lines = [
    `prop names: ${uses.length} distinct across ${interfaces.size} Tug…Props interfaces; ${single} declared by one interface only`,
  ];
  for (const u of uses) lines.push(`${u.name} (${u.interfaces.length}): ${u.interfaces.join(", ")}`);
  return lines.join("\n");
}

/**
 * One census entry rebuilt with its keys in a fixed order — the primitive's
 * `id, path, tier, component, refs, rootSlot, slots, types`, each type's
 * `name, kind, declaredIn, heritage, members, alias`, and each member's
 * `name, optional, text` — so its serialization does not depend on how the
 * object was built. Arrays keep the census's own order, which is already
 * sorted.
 *
 * Caller counts are left out: they move with every feature that draws a
 * primitive, so a reading keyed on them would go stale each time a feature
 * passed a prop, and nothing that reads this form — the page generator, its
 * input hash, the docs gate's prose stamp — is about the callers.
 */
export function censusEntryJson(p: PrimitiveSurface): PrimitiveSurface {
  return {
    id: p.id,
    path: p.path,
    tier: p.tier,
    component: p.component,
    refs: [...p.refs],
    rootSlot: p.rootSlot,
    slots: [...p.slots],
    types: p.types.map((t) => ({
      name: t.name,
      kind: t.kind,
      declaredIn: t.declaredIn,
      heritage: t.heritage,
      members: t.members.map((m) => ({ name: m.name, optional: m.optional, text: m.text })),
      alias: t.alias,
    })),
  };
}

/**
 * The whole census in its canonical JSON form: `{ census: 1, primitives }`,
 * each primitive rebuilt by `censusEntryJson`, two-space indented with a
 * trailing newline. The machine-readable twin of the Markdown snapshot, and
 * like `censusEntryJson` it carries no caller counts.
 */
export function surfaceJson(surface: PrimitiveSurface[]): string {
  return JSON.stringify({ census: 1, primitives: surface.map(censusEntryJson) }, null, 2) + "\n";
}

/**
 * One census entry's hash: `sha256:` and the hex SHA-256 of its
 * `censusEntryJson` serialized with no indent. It changes when anything the
 * entry records changes and on nothing else — not on another primitive, and
 * not on a caller count.
 */
export function censusEntryHash(p: PrimitiveSurface): string {
  return `sha256:${createHash("sha256").update(JSON.stringify(censusEntryJson(p))).digest("hex")}`;
}

/** A snapshot's blocks by primitive id. */
export function blocksOf(text: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const block of text.split(/\n(?=## )/).slice(1)) {
    const id = /^## (\S+)/.exec(block)?.[1];
    if (id !== undefined) out.set(id, block.trimEnd());
  }
  return out;
}

/**
 * What separates the checked-in snapshot from the tree: empty when they
 * agree, else one line naming the file, the command that regenerates it, and
 * the primitives whose blocks were added, removed or changed.
 */
export function surfaceStaleness(checkedIn: string | null, current: string): string[] {
  const where = `tugdeck/${SURFACE_FILE}`;
  if (checkedIn === null) return [`${where}: missing; run \`${SURFACE_WRITE_COMMAND}\` in tugdeck`];
  if (withoutCallerCounts(checkedIn) === withoutCallerCounts(current)) return [];
  const before = blocksOf(withoutCallerCounts(checkedIn));
  const after = blocksOf(withoutCallerCounts(current));
  const changed: string[] = [];
  for (const [id, block] of after) {
    if (!before.has(id)) changed.push(`+${id}`);
    else if (before.get(id) !== block) changed.push(id);
  }
  for (const id of before.keys()) if (!after.has(id)) changed.push(`-${id}`);
  const named = changed.length === 0 ? "the header" : changed.join(", ");
  return [`${where}: stale (${named}); run \`${SURFACE_WRITE_COMMAND}\` in tugdeck and review the diff`];
}
