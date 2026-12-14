/**
 * component-reach — how feature CSS reaches into the component library.
 *
 * A mode of the component checker, run by `audit-components.ts --reach`. It
 * reads every stylesheet under `tugdeck/src` and sorts each feature selector
 * that names a `tug-` class three ways:
 *
 *  - **not reach**: every `tug-` class it names is one no library stylesheet
 *    defines (the prefix alone), or is the feature's own;
 *  - **placement**: its last compound is a library root, joined to the
 *    consumer's own class, directly under it (`>`) or following it (`+`,
 *    `~`), and every declaration is on {@link PLACEMENT_PROPERTIES};
 *  - **true reach**: everything else.
 *
 * Terms:
 *
 *  - A **library stylesheet** is a `.css` at the top level of
 *    `components/tugways/`, under `internal/`, or under a primitive's split
 *    directory `tug-<name>/`. Every other stylesheet under `tugdeck/src` is a
 *    **feature stylesheet**.
 *  - A class a library stylesheet **defines** is one that appears in any of
 *    its selectors. Only `tug-` classes are read; the census is of the
 *    library's prefix.
 *  - A class is **the feature's own** in a feature stylesheet when a `.ts` or
 *    `.tsx` file in the stylesheet's own directory writes the class name — in
 *    code, as a token, not after a `.` (a selector querying it) or a `/` (an
 *    import path) — and
 *    either no library module writes it, or the module named for the
 *    stylesheet (`session-identity.tsx` beside `session-identity.css`) does:
 *    the feature styles an element it renders, even when the class wears the
 *    prefix and a library stylesheet also names it. A class a library module
 *    writes is the library's however many features mention it.
 *  - A **library root** is a class that is a primitive's name, `tug-<name>`.
 *  - A selector's **target** is the primitive a library class belongs to: the
 *    longest primitive name the class begins with, else the class itself.
 *
 * Sorting by want stays a person's reading; the report sorts true reach by
 * target and by file, which is what a want is found from.
 *
 * Every function is a pure function of paths and text, so the tests drive
 * them over real selectors from the tree.
 *
 * @module scripts/component-reach
 */

import path from "path";

import { codeOf, inLibrary } from "./component-conformance";

export { inLibrary };

/**
 * Prefix terms, for the feature-prefix sort ({@link featurePrefixNames}):
 *
 *  - A name is **prefixed** when it wears `tug-`, the library's prefix.
 *  - A class or `data-slot` value is the **library's** when a library
 *    stylesheet names it in a selector, or a library module writes it as a
 *    token of code. Every other prefixed class or slot is a feature's, and
 *    wears a prefix the law keeps for the library.
 *  - Feature code **writes a class** where the name stands in a class
 *    context: `className` or a prop that hands one on (`toolbarClassName`),
 *    `cn(…)`, `classList`, a `class:` key, or after a `.` in a selector
 *    string. It **writes a slot** where the name is the value of a
 *    `data-slot` attribute or key, a prop that hands one on (`overlaySlot`,
 *    `slot`), or a `dataset.slot`.
 *  - A **stem** is a class written as the head of a template literal,
 *    `tug-margin-cap--${side}`: the head is renamed with the classes it
 *    expands to, when one of them is a feature's.
 */

/**
 * The properties a placement may set: where a library root sits in its
 * parent's layout and how much room it takes, never how it draws inside.
 * Flex-item, grid-item, margin, outer-size and order properties.
 */
export const PLACEMENT_PROPERTIES: readonly string[] = [
  // flex item
  "flex",
  "flex-grow",
  "flex-shrink",
  "flex-basis",
  "align-self",
  "justify-self",
  "place-self",
  // grid item
  "grid-area",
  "grid-row",
  "grid-row-start",
  "grid-row-end",
  "grid-column",
  "grid-column-start",
  "grid-column-end",
  // margin
  "margin",
  "margin-top",
  "margin-right",
  "margin-bottom",
  "margin-left",
  "margin-block",
  "margin-block-start",
  "margin-block-end",
  "margin-inline",
  "margin-inline-start",
  "margin-inline-end",
  // outer size
  "width",
  "height",
  "min-width",
  "max-width",
  "min-height",
  "max-height",
  "inline-size",
  "block-size",
  "min-inline-size",
  "max-inline-size",
  "min-block-size",
  "max-block-size",
  // order
  "order",
];

const PLACEMENT = new Set(PLACEMENT_PROPERTIES);

/** Whether a stylesheet is the library's: top level, `internal/`, or a `tug-<name>/` directory. */
export function isLibraryStylesheet(file: string): boolean {
  return file.endsWith(".css") && inLibrary(file);
}

/** One declaration of a rule. */
export interface Declaration {
  property: string;
  value: string;
}

/** One selector of a rule, `&` resolved, with the rule's declarations. */
export interface CssRule {
  selector: string;
  declarations: Declaration[];
  /** The 1-based line of the rule's prelude. */
  line: number;
}

const GROUPING_AT_RULES = new Set(["media", "supports", "container", "layer", "scope", "document"]);

/** Split on a character at the text's own level: outside `()`, `[]` and quotes. */
export function splitTop(text: string, sep: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let quote: string | null = null;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quote !== null) {
      if (c === "\\") i++;
      else if (c === quote) quote = null;
    } else if (c === '"' || c === "'") quote = c;
    else if (c === "(" || c === "[") depth++;
    else if (c === ")" || c === "]") depth--;
    else if (depth === 0 && c === sep) {
      out.push(text.slice(start, i));
      start = i + 1;
    }
  }
  out.push(text.slice(start));
  return out;
}

/** A nested selector resolved against its parent: `&` replaced, else a descendant. */
function nest(parent: string, child: string): string {
  return child.includes("&") ? child.replaceAll("&", parent) : `${parent} ${child}`;
}

/**
 * Every style rule in a stylesheet, one per selector, inside `@media`,
 * `@supports`, `@container` and `@layer` and through native nesting.
 * `@keyframes`, `@font-face`, `@property` and every other at-rule block are
 * not style rules and are skipped.
 */
export function parseCss(source: string): CssRule[] {
  const text = source.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "));
  const lineAt = (offset: number) => text.slice(0, offset).split("\n").length;
  const out: CssRule[] = [];

  // Parse the statements of [from, to) under the given parent selectors,
  // returning the block's own declarations.
  const block = (from: number, to: number, parents: string[] | null): Declaration[] => {
    const decls: Declaration[] = [];
    let i = from;
    let start = from;
    let quote: string | null = null;
    let paren = 0;
    while (i < to) {
      const c = text[i];
      if (quote !== null) {
        if (c === "\\") i++;
        else if (c === quote) quote = null;
        i++;
        continue;
      }
      if (c === '"' || c === "'") quote = c;
      else if (c === "(") paren++;
      else if (c === ")") paren--;
      else if (paren === 0 && c === ";") {
        const decl = declarationOf(text.slice(start, i));
        if (decl !== null && parents !== null) decls.push(decl);
        start = i + 1;
      } else if (paren === 0 && c === "{") {
        const end = closeBrace(text, i + 1, to);
        const prelude = text.slice(start, i).trim();
        const at = /^@([\w-]+)/.exec(prelude);
        if (at !== null) {
          // A grouping at-rule nested in a style rule (`.a { @media … { color: red } }`)
          // declares for the enclosing selectors, so its declarations are theirs.
          if (GROUPING_AT_RULES.has(at[1].toLowerCase())) decls.push(...block(i + 1, end - 1, parents));
        } else if (prelude !== "") {
          const selectors = splitTop(prelude, ",")
            .map((s) => s.trim())
            .filter((s) => s !== "")
            .flatMap((s) => (parents === null ? [s] : parents.map((p) => nest(p, s))));
          const own = block(i + 1, end - 1, selectors);
          const line = lineAt(start + (text.slice(start, i).length - text.slice(start, i).trimStart().length));
          for (const selector of selectors) out.push({ selector: selector.replace(/\s+/g, " "), declarations: own, line });
        }
        i = end;
        start = end;
        continue;
      }
      i++;
    }
    const tail = declarationOf(text.slice(start, to));
    if (tail !== null && parents !== null) decls.push(tail);
    return decls;
  };

  block(0, text.length, null);
  return out.sort((a, b) => a.line - b.line);
}

/** The offset just past the `}` closing a block opened before `from`. */
function closeBrace(text: string, from: number, to: number): number {
  let depth = 1;
  let quote: string | null = null;
  for (let i = from; i < to; i++) {
    const c = text[i];
    if (quote !== null) {
      if (c === "\\") i++;
      else if (c === quote) quote = null;
    } else if (c === '"' || c === "'") quote = c;
    else if (c === "{") depth++;
    else if (c === "}" && --depth === 0) return i + 1;
  }
  return to;
}

function declarationOf(text: string): Declaration | null {
  const colon = text.indexOf(":");
  if (colon < 0) return null;
  const property = text.slice(0, colon).trim().toLowerCase();
  if (!/^-{0,2}[a-z][\w-]*$/.test(property)) return null;
  return { property, value: text.slice(colon + 1).trim().replace(/\s+/g, " ") };
}

/** A selector's compounds and the combinators before each (`" "`, `>`, `+`, `~`; `""` for the first). */
export function compoundsOf(selector: string): { combinator: string; compound: string }[] {
  const out: { combinator: string; compound: string }[] = [];
  let depth = 0;
  let quote: string | null = null;
  let current = "";
  let combinator = "";
  let pending: string | null = null;
  const push = () => {
    if (current !== "") {
      out.push({ combinator: out.length === 0 ? "" : (pending ?? combinator), compound: current });
      current = "";
      pending = null;
      combinator = "";
    }
  };
  for (let i = 0; i < selector.length; i++) {
    const c = selector[i];
    if (quote !== null) {
      current += c;
      if (c === quote) quote = null;
      continue;
    }
    if (depth === 0 && (c === " " || c === ">" || c === "+" || c === "~")) {
      if (current !== "") push();
      if (c !== " ") pending = c;
      else if (pending === null) combinator = " ";
      continue;
    }
    if (c === '"' || c === "'") quote = c;
    else if (c === "(" || c === "[") depth++;
    else if (c === ")" || c === "]") depth--;
    current += c;
  }
  push();
  return out;
}

/** The classes a compound carries at its own level, outside `[…]` and `(…)`. */
export function ownClasses(compound: string): string[] {
  let level = "";
  let depth = 0;
  for (const c of compound) {
    if (c === "(" || c === "[") depth++;
    else if (c === ")" || c === "]") depth--;
    else if (depth === 0) level += c;
  }
  return [...level.matchAll(/\.(-?[_a-zA-Z][\w-]*)/g)].map((m) => m[1]);
}

/** Every class a selector names, at any depth, `:is()` and `:not()` included. */
export function allClasses(selector: string): string[] {
  return [...selector.replace(/\[[^\]]*\]/g, "").matchAll(/\.(-?[_a-zA-Z][\w-]*)/g)].map((m) => m[1]);
}

/**
 * How a feature selector naming a `tug-` class sorts. `own` is the one
 * not-reach bucket: the selector names only library classes the feature
 * writes or styles as its own element, or a `tug-` class no library
 * stylesheet defines. A feature name wearing the prefix is no longer a
 * bucket here; U04 counts it, and the report states that count.
 */
export type ReachKind = "own" | "placement" | "reach";

/** One feature selector that names a `tug-` class, and how it sorts. */
export interface ReachSite {
  file: string;
  line: number;
  selector: string;
  kind: ReachKind;
  /** The primitives (or library classes) it reaches, for `placement` and `reach`. */
  targets: string[];
}

/** The `tug-` classes a library stylesheet defines, over all of them. */
export function libraryClasses(stylesheets: { path: string; source: string }[]): Set<string> {
  const out = new Set<string>();
  for (const s of stylesheets) {
    if (!isLibraryStylesheet(s.path)) continue;
    for (const rule of parseCss(s.source)) {
      for (const c of allClasses(rule.selector)) if (c.startsWith("tug-")) out.add(c);
    }
  }
  return out;
}

/** The primitive a library class belongs to: the longest primitive name it begins with. */
export function targetOf(cls: string, primitives: readonly string[]): string {
  let best = "";
  for (const p of primitives) {
    if ((cls === p || cls.startsWith(`${p}-`) || cls.startsWith(`${p}__`)) && p.length > best.length) best = p;
  }
  return best === "" ? cls : best;
}

/** What one feature selector does with the library, given the classes in reach. */
export function classifySelector(
  rule: CssRule,
  library: Set<string>,
  own: (cls: string) => boolean,
  primitives: readonly string[],
): { kind: ReachKind; targets: string[] } | null {
  const named = allClasses(rule.selector).filter((c) => c.startsWith("tug-"));
  if (named.length === 0) return null;
  const reached = [...new Set(named.filter((c) => library.has(c) && !own(c)))];
  if (reached.length === 0) {
    return { kind: "own", targets: [] };
  }
  const targets = [...new Set(reached.map((c) => targetOf(c, primitives)))].sort();
  const compounds = compoundsOf(rule.selector);
  const last = compounds[compounds.length - 1];
  const roots = new Set(primitives);
  const consumer = (c: string) => !library.has(c) || own(c);
  const placementShape = (() => {
    if (last === undefined || /[:[]/.test(last.compound)) return false;
    const lastClasses = ownClasses(last.compound);
    const libraryHere = lastClasses.filter((c) => !consumer(c));
    if (libraryHere.length !== 1 || !roots.has(libraryHere[0])) return false;
    // Only the root may reach; nothing earlier in the selector names the library.
    const earlier = compounds.slice(0, -1).flatMap((c) => allClasses(c.compound));
    if (earlier.some((c) => !consumer(c))) return false;
    if (lastClasses.some(consumer)) return true;
    // Under the consumer's class, or after it as a sibling: who sits where is
    // the consumer's layout, and a follower's margin is the gap it chose.
    const parent = compounds[compounds.length - 2];
    return (
      (last.combinator === ">" || last.combinator === "+" || last.combinator === "~") &&
      parent !== undefined &&
      ownClasses(parent.compound).some(consumer)
    );
  })();
  const placementBody =
    rule.declarations.length > 0 && rule.declarations.every((d) => PLACEMENT.has(d.property));
  return { kind: placementShape && placementBody ? "placement" : "reach", targets };
}

/**
 * Every feature selector that names a `tug-` class, sorted. `sources` holds
 * the `.ts`/`.tsx` files, by path, that say which classes are each feature's
 * own; `primitives` is the primitives' names, `tug-<name>`.
 */
export function reachSites(
  stylesheets: { path: string; source: string }[],
  sources: Map<string, string>,
  primitives: readonly string[],
): ReachSite[] {
  const library = libraryClasses(stylesheets);
  const textByDir = new Map<string, string>();
  let libraryText = "";
  for (const [file, text] of sources) {
    if (/\.test\.tsx?$/.test(file)) continue;
    const code = codeOf(text);
    if (inLibrary(file)) libraryText += `\n${code}`;
    const dir = path.posix.dirname(file);
    textByDir.set(dir, `${textByDir.get(dir) ?? ""}\n${code}`);
  }
  // A class is written when its name stands as a token of code: not after a
  // `.` (a selector that queries it) or a `/` (an import path that names a
  // module after it).
  const writes = (text: string, cls: string) =>
    new RegExp(`(?<![\\w./-])${cls.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w-])`).test(text);
  const libraryMemo = new Map<string, boolean>();
  const libraryWrites = (cls: string) => {
    let v = libraryMemo.get(cls);
    if (v === undefined) libraryMemo.set(cls, (v = writes(libraryText, cls)));
    return v;
  };
  const out: ReachSite[] = [];
  for (const s of stylesheets) {
    if (isLibraryStylesheet(s.path)) continue;
    const beside = textByDir.get(path.posix.dirname(s.path)) ?? "";
    const stem = s.path.replace(/\.css$/, "");
    const named = codeOf(sources.get(`${stem}.tsx`) ?? sources.get(`${stem}.ts`) ?? "");
    const memo = new Map<string, boolean>();
    const own = (cls: string) => {
      let v = memo.get(cls);
      if (v === undefined) {
        v = writes(beside, cls) && (!libraryWrites(cls) || writes(named, cls));
        memo.set(cls, v);
      }
      return v;
    };
    for (const rule of parseCss(s.source)) {
      const sorted = classifySelector(rule, library, own, primitives);
      if (sorted !== null) out.push({ file: s.path, line: rule.line, selector: rule.selector, ...sorted });
    }
  }
  return out.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);
}

const KIND_LABEL: Record<ReachKind, string> = {
  own: "not reach (the feature's own element)",
  placement: "placement",
  reach: "true reach",
};

/**
 * The reach report: totals, U04's count of feature names wearing the
 * prefix, the property list, per-file counts, and true reach by target and
 * by file.
 */
export function renderReach(sites: ReachSite[], featureStylesheets: number, prefixViolations: number): string {
  const count = (k: ReachKind, of = sites) => of.filter((s) => s.kind === k).length;
  const lines: string[] = [];
  const files = new Set(sites.filter((s) => s.kind === "placement" || s.kind === "reach").map((s) => s.file));
  lines.push(
    `reach: ${sites.length} feature selectors name a tug- class, in ${featureStylesheets} feature stylesheets; ${files.size} stylesheets reach the library`,
  );
  for (const k of ["own", "placement", "reach"] as const) lines.push(`  ${KIND_LABEL[k]}: ${count(k)}`);
  lines.push(`  feature prefix (U04): ${prefixViolations}`);
  lines.push("", `placement properties: ${PLACEMENT_PROPERTIES.join(", ")}`);

  lines.push("", "per file (not reach / placement / true reach):");
  const byFile = new Map<string, ReachSite[]>();
  for (const s of sites) byFile.set(s.file, [...(byFile.get(s.file) ?? []), s]);
  for (const [file, of] of [...byFile].sort((a, b) => count("reach", b[1]) - count("reach", a[1]) || a[0].localeCompare(b[0]))) {
    lines.push(`  ${file}: ${count("own", of)} / ${count("placement", of)} / ${count("reach", of)}`);
  }

  const reach = sites.filter((s) => s.kind === "reach");
  lines.push("", "true reach by target (a selector reaching two targets counts for each):");
  const byTarget = new Map<string, ReachSite[]>();
  for (const s of reach) for (const t of s.targets) byTarget.set(t, [...(byTarget.get(t) ?? []), s]);
  for (const [target, of] of [...byTarget].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))) {
    const where = [...new Set(of.map((s) => path.posix.basename(s.file)))].sort().join(", ");
    lines.push(`  ${target} (${of.length}): ${where}`);
  }

  lines.push("", "true reach by file:");
  for (const s of reach) lines.push(`  ${s.file}:${s.line}  ${s.selector}`);
  return lines.join("\n");
}

/** Where a prefixed feature name is styled or written. */
export interface PrefixSite {
  file: string;
  line: number;
}

/** One prefixed feature name: a class, a `data-slot` value, or a template stem. */
export interface PrefixName {
  name: string;
  kind: "class" | "slot" | "stem";
  /** Every site, feature stylesheets first, then feature code, each by file and line. */
  sites: PrefixSite[];
}

/**
 * A prefixed token starts a name: `configure-tug-chooser` is a class built
 * on the file's own stem and wears no prefix, so `tug-` inside a longer
 * name is not a match.
 */
const PREFIXED = /(?<![\w-])tug-[a-zA-Z0-9][\w-]*/g;

/** The text before an offset that says what a prefixed token is, at most this far back. */
const LOOKBACK = 120;

const CLASS_CONTEXT =
  /(?:\b\w*[cC]lassName\s*[=:]\s*\{?\s*|\bcn\([^;)]*|classList\.\w+\([^;)]*|\bclass(?:es)?\s*:\s*\[?\s*|className\s*(?:\+?=)\s*)["'`][^"'`]*$/;
const SLOT_CONTEXT =
  /(?:data-slot\s*[=:]\s*\{?\s*|\b\w*[sS]lot\s*=\s*\{?\s*|["']data-slot["']\s*\]?\s*[:,]\s*|dataset\.slot\s*={1,3}\s*)["'`]$/;

function lineOf(text: string, offset: number): number {
  let n = 1;
  for (let i = 0; i < offset; i++) if (text.charCodeAt(i) === 10) n++;
  return n;
}

/**
 * Every class a feature stylesheet names, and every class, stem and
 * `data-slot` value feature code writes, that wears `tug-` and is not the
 * library's. `sources` holds the `.ts`/`.tsx` files by repo-relative path;
 * test files are not read, since a test queries what the code writes.
 *
 * This is the sort rule U04 counts and the rename table is generated from,
 * so the two cannot drift.
 */
export function featurePrefixNames(
  stylesheets: { path: string; source: string }[],
  sources: Map<string, string>,
): PrefixName[] {
  const libraryCss = libraryClasses(stylesheets);
  let libraryText = "";
  const feature: { file: string; code: string }[] = [];
  for (const [file, text] of sources) {
    if (/\.test\.tsx?$/.test(file)) continue;
    const code = codeOf(text);
    if (inLibrary(file)) libraryText += `\n${code}`;
    else feature.push({ file, code });
  }
  const libraryWritten = new Set(libraryText.match(PREFIXED) ?? []);
  const library = (name: string) => libraryCss.has(name) || libraryWritten.has(name);

  const found = new Map<string, PrefixName>();
  const add = (name: string, kind: PrefixName["kind"], site: PrefixSite) => {
    const key = `${kind} ${name}`;
    const entry = found.get(key) ?? { name, kind, sites: [] };
    if (!entry.sites.some((s) => s.file === site.file && s.line === site.line)) entry.sites.push(site);
    found.set(key, entry);
  };

  for (const s of stylesheets) {
    if (isLibraryStylesheet(s.path)) continue;
    for (const rule of parseCss(s.source)) {
      for (const c of allClasses(rule.selector)) {
        if (c.startsWith("tug-") && !library(c)) add(c, "class", { file: s.path, line: rule.line });
      }
    }
  }

  const stems: { stem: string; site: PrefixSite }[] = [];
  for (const { file, code } of feature) {
    for (const m of code.matchAll(PREFIXED)) {
      const at = m.index ?? 0;
      const name = m[0];
      const before = code.slice(Math.max(0, at - LOOKBACK), at);
      const after = code.slice(at + name.length, at + name.length + 2);
      if (before.endsWith("--") || before.endsWith("/")) continue;
      const site = { file, line: lineOf(code, at) };
      if (after === "${" && (name.endsWith("-") || name.endsWith("_"))) {
        stems.push({ stem: name, site });
        continue;
      }
      if (library(name)) continue;
      if (SLOT_CONTEXT.test(before)) add(name, "slot", site);
      else if (before.endsWith(".") || CLASS_CONTEXT.test(before)) add(name, "class", site);
    }
  }

  const featureClasses = [...found.values()].filter((n) => n.kind === "class").map((n) => n.name);
  for (const { stem, site } of stems) {
    if (featureClasses.some((c) => c.startsWith(stem)) && ![...libraryCss].some((c) => c.startsWith(stem))) {
      add(stem, "stem", site);
    }
  }

  const order = (n: PrefixName) => ({ class: 0, slot: 1, stem: 2 })[n.kind];
  const out = [...found.values()];
  for (const n of out) {
    n.sites.sort((a, b) => Number(b.file.endsWith(".css")) - Number(a.file.endsWith(".css")) || a.file.localeCompare(b.file) || a.line - b.line);
  }
  return out.sort((a, b) => order(a) - order(b) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

/** One row of the rename table: a prefixed feature name and the name it takes. */
export interface PrefixRename {
  from: string;
  to: string;
  kind: PrefixName["kind"];
  /** The feature directory that owns the name: its first stylesheet's, else its first writer's. */
  owner: string;
  /** Set when the bare name was taken, saying what it collided with. */
  collision?: string;
}

/**
 * The rename table: each prefixed feature name loses `tug-`. Where the bare
 * name is already in use in its own namespace (a class among classes, a slot
 * among slots; a stem among classes), it takes the stem of the file that
 * owns it in front instead (`tug-info` in `configure-tug.tsx`
 * takes `configure-tug-info` when `info` is taken), and the row records
 * the collision.
 */
export function prefixRenames(names: PrefixName[], inUse: NamesInUse): PrefixRename[] {
  return names.map((n) => {
    const owner = path.posix.dirname(n.sites[0]?.file ?? "");
    const bare = n.name.slice("tug-".length);
    const taken = n.kind === "slot" ? inUse.slots : inUse.classes;
    if (n.kind === "stem" || !taken.has(bare)) return { from: n.name, to: bare, kind: n.kind, owner };
    const stem = path.posix.basename(n.sites[0].file).replace(/\.(css|tsx?)$/, "");
    return { from: n.name, to: `${stem}-${bare}`, kind: n.kind, owner, collision: bare };
  });
}

/** The classes and the `data-slot` values in use, each its own namespace. */
export interface NamesInUse {
  classes: Set<string>;
  slots: Set<string>;
}

/**
 * Every class and slot in use across the tree, prefixed or not: the classes
 * any stylesheet names or any code writes in a `className` string, and the
 * `data-slot` values any code writes. A rename must land on none of its own
 * namespace.
 */
export function namesInUse(
  stylesheets: { path: string; source: string }[],
  sources: Map<string, string>,
): NamesInUse {
  const classes = new Set<string>();
  const slots = new Set<string>();
  for (const s of stylesheets) for (const rule of parseCss(s.source)) for (const c of allClasses(rule.selector)) classes.add(c);
  for (const [, text] of sources) {
    const code = codeOf(text);
    for (const m of code.matchAll(/data-slot\s*[=:]\s*\{?\s*["'`]([\w-]+)["'`]/g)) slots.add(m[1]);
    for (const m of code.matchAll(/className\s*=\s*["']([^"']+)["']/g)) for (const c of m[1].split(/\s+/)) if (c) classes.add(c);
  }
  return { classes, slots };
}

/** The prefix report: totals, every rename by owner, and every collision. */
export function renderPrefix(renames: PrefixRename[]): string {
  const count = (k: PrefixName["kind"]) => renames.filter((r) => r.kind === k).length;
  const lines = [
    `prefix: ${renames.length} feature names wear tug- (${count("class")} classes, ${count("slot")} data-slot values, ${count("stem")} stems)`,
  ];
  const collisions = renames.filter((r) => r.collision !== undefined);
  lines.push(`collisions: ${collisions.length}`);
  for (const r of collisions) lines.push(`  ${r.from} -> ${r.to} (${r.collision} is in use)`);
  const byOwner = new Map<string, PrefixRename[]>();
  for (const r of renames) byOwner.set(r.owner, [...(byOwner.get(r.owner) ?? []), r]);
  for (const [owner, of] of [...byOwner].sort((a, b) => a[0].localeCompare(b[0]))) {
    lines.push("", `${owner} (${of.length}):`);
    for (const r of of) lines.push(`  ${r.kind} ${r.from} -> ${r.to}`);
  }
  return lines.join("\n");
}
