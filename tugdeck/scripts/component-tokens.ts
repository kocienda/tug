/**
 * component-tokens — which library tokens feature CSS assigns.
 *
 * A mode of the component checker, run by `audit-components.ts --tokens`. It
 * reads every stylesheet under `tugdeck/src` and the deck's global
 * stylesheets, and lists each assignment of a `--tugx-*` custom property in a
 * feature stylesheet, telling the feature's own token from a library one.
 *
 * Terms:
 *
 *  - Library and feature stylesheets are as `component-reach.ts` defines them.
 *  - A **library token** is a `--tugx-*` name a library stylesheet assigns
 *    or reads with `var()`: the library either sets it or leaves it as a knob
 *    for others to set.
 *  - Every other `--tugx-*` name a feature assigns is **the feature's own**: a
 *    token it sets for its own rules to read.
 *  - A **knob** is a library token the library offers to be set from outside,
 *    ruled so by an `@knob --tugx-<name> — <what a host sets it for>` line in a
 *    comment of a library stylesheet that assigns or reads it: the owner's own
 *    docblock is the ruling, so the documentation and the count cannot part.
 *    Every other library token a feature assigns is an **override**: the
 *    feature reaching into a value the library sets for itself.
 *  - A **deck-wide definition** is an assignment in one of the deck's global
 *    stylesheets (`tugdeck/styles/`) on the document itself — `:root`,
 *    `html` or `body`, qualified by attributes alone. The global stylesheet
 *    is where such a token is defined for the library to read (the focus
 *    ring's geometry, the block and header metrics), so it is the deck's
 *    own and never an override.
 *  - A knob is **set through an alias** when its value reads another
 *    `--tugx-*` token: the host routes the value through a token of its own
 *    rather than setting it, which is [L17] seen from the host's side. A knob
 *    is set to a value.
 *  - A knob is **scoped to its instance** when its owner registers it with
 *    `@property … { inherits: false }`, so it stops at the element a host
 *    sets it on; a knob meant for every instance under the host that sets it
 *    is **the inheriting kind**, tagged `@knob --tugx-<name> (inherits) — …`.
 *    A stylesheet that scopes one knob says which kind every other is.
 *
 * Every function is a pure function of paths and text, so the tests drive
 * them over fixtures.
 *
 * @module scripts/component-tokens
 */

import path from "path";

import { isLibraryStylesheet, parseCss } from "./component-reach";

const TOKEN_RE = /--tugx-[\w-]+/g;
const KNOB_RE = /@knob\s+(--tugx-[\w-]+)/g;
const INHERITS_RE = /@knob\s+(--tugx-[\w-]+)\s+\(inherits\)/g;
const PROPERTY_RE = /@property\s+(--tugx-[\w-]+)\s*\{([^}]*)\}/g;
const GLOBAL_STYLES = "tugdeck/styles/";
const DOCUMENT_ROOT = /^(?::root|html|body)(?:\[[^\]]*\])*$/;

/** Whether an assignment is a deck-wide definition: a global stylesheet's rule on the document itself. */
export function isDeckWideDefinition(file: string, selector: string): boolean {
  return file.startsWith(GLOBAL_STYLES) && DOCUMENT_ROOT.test(selector.trim());
}

/**
 * One assignment of a `--tugx-*` token in a feature stylesheet: one
 * declaration, however many selectors its rule lists.
 */
export interface TokenSite {
  file: string;
  line: number;
  /** The rule's selectors, `, `-joined. */
  selector: string;
  token: string;
  value: string;
  /** Whether a library stylesheet assigns or reads the token. */
  library: boolean;
  /** Whether the token is a knob its owner offers; only a library token can be. */
  knob: boolean;
  /**
   * Whether the value reads a feature's own `--tugx-*` token: a knob set
   * through an alias. A library token the value reads is the library's
   * number, and a token code publishes (a measurement written at runtime)
   * has no value to restate, so neither is an alias.
   */
  alias: boolean;
}

/**
 * Every knob, with the library stylesheets whose comments rule it so. A tag
 * is read from the raw source, since comments are where a docblock lives.
 */
export function knobTokens(stylesheets: { path: string; source: string }[]): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const s of stylesheets) {
    if (!isLibraryStylesheet(s.path)) continue;
    for (const comment of s.source.match(/\/\*[\s\S]*?\*\//g) ?? []) {
      for (const m of comment.matchAll(KNOB_RE)) {
        const of = out.get(m[1]) ?? [];
        if (!of.includes(s.path)) of.push(s.path);
        out.set(m[1], of);
      }
    }
  }
  return out;
}

/**
 * Each `@knob` tag that rules nothing: a token no library stylesheet assigns
 * or reads, or one tagged in a stylesheet that does not name it outside its
 * comments. A stale tag would sanction an assignment the library ignores.
 */
export function staleKnobs(stylesheets: { path: string; source: string }[]): string[] {
  const library = libraryTokens(stylesheets);
  const out: string[] = [];
  for (const [token, files] of knobTokens(stylesheets)) {
    for (const file of files) {
      if (!(library.get(token) ?? []).includes(file)) {
        out.push(`knob: ${file} tags ${token}, which that stylesheet neither assigns nor reads`);
      }
    }
  }
  return out.sort();
}

/**
 * The words that name a state a component answers: a colour for one is the
 * component's own answer, never a host's to set, so no knob carries one.
 */
export const STATE_WORDS = ["hover", "active", "press", "pressed", "pressing", "engaged", "selected", "focus", "checked"];

/**
 * One problem for each `@knob` whose name carries a state word
 * ({@link STATE_WORDS}) as one of its hyphenated parts. A host that needs a
 * different answer to a state gets a prop spelled from the vocabulary.
 */
export function stateWordKnobs(stylesheets: { path: string; source: string }[]): string[] {
  const out: string[] = [];
  for (const [token, files] of knobTokens(stylesheets)) {
    const word = token.slice("--tugx-".length).split("-").find((part) => STATE_WORDS.includes(part));
    if (word === undefined) continue;
    for (const file of files) {
      out.push(`knob: ${file} offers ${token}, a state colour (\`${word}\`); the state is the component's to answer, so offer a prop instead`);
    }
  }
  return out.sort();
}

/**
 * One problem for each knob whose kind its stylesheet leaves unsaid or says
 * twice. In a library stylesheet that registers any knob `inherits: false`,
 * every knob it tags is either so registered or tagged `(inherits)`; and no
 * knob is both. A stylesheet that scopes none of its knobs is left alone:
 * its knobs inherit, as every custom property does.
 */
export function knobInheritance(stylesheets: { path: string; source: string }[]): string[] {
  const out: string[] = [];
  for (const s of stylesheets) {
    if (!isLibraryStylesheet(s.path)) continue;
    const comments = s.source.match(/\/\*[\s\S]*?\*\//g) ?? [];
    const knobs = new Set<string>();
    const inherits = new Set<string>();
    for (const comment of comments) {
      for (const m of comment.matchAll(KNOB_RE)) knobs.add(m[1]);
      for (const m of comment.matchAll(INHERITS_RE)) inherits.add(m[1]);
    }
    const code = s.source.replace(/\/\*[\s\S]*?\*\//g, "");
    const scoped = new Set<string>();
    for (const m of code.matchAll(PROPERTY_RE)) {
      if (knobs.has(m[1]) && /inherits\s*:\s*false/.test(m[2])) scoped.add(m[1]);
    }
    for (const token of [...inherits].filter((t) => scoped.has(t)).sort()) {
      out.push(`knob: ${s.path} tags ${token} (inherits) and registers it inherits: false; it is one kind or the other`);
    }
    if (scoped.size === 0) continue;
    for (const token of [...knobs].filter((t) => !scoped.has(t) && !inherits.has(t)).sort()) {
      out.push(`knob: ${s.path} scopes its knobs to the instance but leaves ${token} unsaid; register it inherits: false, or tag it (inherits)`);
    }
  }
  return out.sort();
}

/** Every library token, with the library stylesheets that assign or read it. */
export function libraryTokens(stylesheets: { path: string; source: string }[]): Map<string, string[]> {
  const out = new Map<string, Set<string>>();
  const add = (token: string, file: string) => {
    const of = out.get(token) ?? new Set<string>();
    of.add(file);
    out.set(token, of);
  };
  for (const s of stylesheets) {
    if (!isLibraryStylesheet(s.path)) continue;
    for (const rule of parseCss(s.source)) {
      for (const d of rule.declarations) {
        if (d.property.startsWith("--tugx-")) add(d.property, s.path);
        for (const m of d.value.matchAll(TOKEN_RE)) add(m[0], s.path);
      }
    }
  }
  return new Map([...out].map(([token, files]) => [token, [...files].sort()]));
}

/** The `--tugx-*` tokens code writes by name, as a quoted string: the measurements it publishes. */
export function publishedTokens(sources: Iterable<string>): Set<string> {
  const out = new Set<string>();
  for (const source of sources) {
    for (const m of source.matchAll(/["'`](--tugx-[\w-]+)["'`]/g)) out.add(m[1]);
  }
  return out;
}

/**
 * Every `--tugx-*` assignment in a feature stylesheet, by file and line; a
 * selector list is one site. `published` names the tokens code writes
 * ({@link publishedTokens}).
 */
export function tokenSites(
  stylesheets: { path: string; source: string }[],
  published: ReadonlySet<string> = new Set(),
): TokenSite[] {
  const library = libraryTokens(stylesheets);
  const knobs = knobTokens(stylesheets);
  const out: TokenSite[] = [];
  for (const s of stylesheets) {
    if (isLibraryStylesheet(s.path)) continue;
    // The rules of one selector list share their declarations, so a
    // declaration seen before is the same assignment under another selector.
    const seen = new Map<object, TokenSite>();
    for (const rule of parseCss(s.source)) {
      for (const d of rule.declarations) {
        if (!d.property.startsWith("--tugx-")) continue;
        const site = seen.get(d);
        if (site !== undefined) {
          site.selector += `, ${rule.selector}`;
          continue;
        }
        const ofLibrary = library.has(d.property) && !isDeckWideDefinition(s.path, rule.selector);
        const fresh: TokenSite = {
          file: s.path,
          line: rule.line,
          selector: rule.selector,
          token: d.property,
          value: d.value,
          library: ofLibrary,
          knob: ofLibrary && knobs.has(d.property),
          alias: [...d.value.matchAll(/var\(\s*(--tugx-[\w-]+)/g)].some((m) => !library.has(m[1]) && !published.has(m[1])),
        };
        seen.set(d, fresh);
        out.push(fresh);
      }
    }
  }
  return out.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line || a.token.localeCompare(b.token));
}

/**
 * The token report: totals, then each library token feature CSS assigns, with
 * the library stylesheets that own it and every site that assigns it — the
 * overrides first, since they are what the ratchet counts, then the knobs.
 */
export function renderTokens(sites: TokenSite[], library: Map<string, string[]>): string {
  const lib = sites.filter((s) => s.library);
  const byToken = new Map<string, TokenSite[]>();
  for (const s of lib) byToken.set(s.token, [...(byToken.get(s.token) ?? []), s]);
  const overrides = lib.filter((s) => !s.knob);
  const lines = [
    `tokens: ${sites.length} --tugx-* assignments in ${new Set(sites.map((s) => s.file)).size} feature stylesheets; ${sites.length - lib.length} the features' own; ${lib.length} assign a library token, across ${byToken.size} distinct tokens in ${new Set(lib.map((s) => s.file)).size} stylesheets`,
    `  ${lib.length - overrides.length} set a knob the library offers; ${overrides.length} override a library token, across ${new Set(overrides.map((s) => s.token)).size} distinct tokens in ${new Set(overrides.map((s) => s.file)).size} stylesheets`,
  ];
  const sorted = [...byToken].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]));
  for (const [heading, knob] of [["library tokens overridden in feature CSS:", false], ["knobs set in feature CSS:", true]] as const) {
    lines.push("", heading);
    for (const [token, of] of sorted.filter(([, of]) => of[0].knob === knob)) {
      const owners = (library.get(token) ?? []).map((f) => path.posix.basename(f)).join(", ");
      lines.push(`  ${token} (${of.length}; library: ${owners})`);
      for (const s of of) lines.push(`    ${s.file}:${s.line}  ${s.selector}  = ${s.value}`);
    }
  }
  return lines.join("\n");
}
