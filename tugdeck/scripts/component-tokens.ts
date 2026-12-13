/**
 * component-tokens — which library tokens feature CSS assigns.
 *
 * A mode of the component checker, run by `audit-components.ts --tokens`. It
 * reads every stylesheet under `tugdeck/src` and lists each assignment of a
 * `--tugx-*` custom property in a feature stylesheet, telling the feature's
 * own token from a library one.
 *
 * Terms:
 *
 *  - Library and feature stylesheets are as `component-reach.ts` defines them.
 *  - A **library token** is a `--tugx-*` name a library stylesheet assigns
 *    or reads with `var()`: the library either sets it or leaves it as a knob
 *    for others to set.
 *  - Every other `--tugx-*` name a feature assigns is **the feature's own**: a
 *    token it sets for its own rules to read.
 *
 * Every function is a pure function of paths and text, so the tests drive
 * them over fixtures.
 *
 * @module scripts/component-tokens
 */

import path from "path";

import { isLibraryStylesheet, parseCss } from "./component-reach";

const TOKEN_RE = /--tugx-[\w-]+/g;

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

/** Every `--tugx-*` assignment in a feature stylesheet, by file and line; a selector list is one site. */
export function tokenSites(stylesheets: { path: string; source: string }[]): TokenSite[] {
  const library = libraryTokens(stylesheets);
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
        const fresh: TokenSite = {
          file: s.path,
          line: rule.line,
          selector: rule.selector,
          token: d.property,
          value: d.value,
          library: library.has(d.property),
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
 * the library stylesheets that own it and every site that assigns it.
 */
export function renderTokens(sites: TokenSite[], library: Map<string, string[]>): string {
  const lib = sites.filter((s) => s.library);
  const byToken = new Map<string, TokenSite[]>();
  for (const s of lib) byToken.set(s.token, [...(byToken.get(s.token) ?? []), s]);
  const lines = [
    `tokens: ${sites.length} --tugx-* assignments in ${new Set(sites.map((s) => s.file)).size} feature stylesheets; ${sites.length - lib.length} the features' own; ${lib.length} assign a library token, across ${byToken.size} distinct tokens in ${new Set(lib.map((s) => s.file)).size} stylesheets`,
    "",
    "library tokens assigned in feature CSS:",
  ];
  for (const [token, of] of [...byToken].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))) {
    const owners = (library.get(token) ?? []).map((f) => path.posix.basename(f)).join(", ");
    lines.push(`  ${token} (${of.length}; library: ${owners})`);
    for (const s of of) lines.push(`    ${s.file}:${s.line}  ${s.selector}  = ${s.value}`);
  }
  return lines.join("\n");
}
