/**
 * component-audit-gather — what `audit-components` reads from a checkout.
 *
 * Walks a repository root the way the audit does: every `.ts`/`.tsx` under
 * `tugdeck/src`, every stylesheet under `tugdeck/src` and directly under
 * `tugdeck/styles` (the themes, in a subdirectory, are not read), and the
 * `@covers` lines of `tests/app-test`. From them it computes the census, the
 * reach, token and prefix sorts, and every violation the tree holds. The
 * audit holds the result against its allowlist and baseline; a test runs the
 * same gathering over a fixture tree on disk, so the wiring between the
 * walk and the checks is tested rather than assumed.
 *
 * @module scripts/component-audit-gather
 */

import fs from "fs";
import path from "path";

import {
  checkConsumerCss,
  checkFeatureBare,
  checkFeaturePrefix,
  checkNewPrimitiveTests,
  checkTree,
  heldCovers,
  importSpecifiers,
  isTopLevelPrimitive,
  type Violation,
} from "./component-conformance";
import { census, type PrimitiveSurface } from "./component-census";
import { type BareName, featureBareNames, featurePrefixNames, libraryReachSites, type PrefixName, reachSites, type ReachSite } from "./component-reach";
import { publishedTokens, type TokenSite, tokenSites } from "./component-tokens";

/**
 * The code of each module a test imports by a relative path: its fixtures and
 * gestures, which a test reaches its primitive through as often as by a
 * selector of its own. One hop, and only files that exist.
 */
function helperCode(test: string, source: string): string[] {
  const out: string[] = [];
  for (const spec of importSpecifiers(source)) {
    if (!spec.startsWith(".")) continue;
    const base = path.resolve(path.dirname(test), spec);
    const found = [base, `${base}.ts`, `${base}.tsx`, path.join(base, "index.ts")].find(
      (p) => fs.existsSync(p) && fs.statSync(p).isFile(),
    );
    if (found !== undefined) out.push(fs.readFileSync(found, "utf8"));
  }
  return out;
}

/** A file the audit read, by repo-relative path. */
export interface SourceFile {
  path: string;
  source: string;
}

export interface Gathered {
  files: SourceFile[];
  primitives: PrimitiveSurface[];
  stylesheets: SourceFile[];
  sources: Map<string, string>;
  reach: ReachSite[];
  libraryReach: ReachSite[];
  tokens: TokenSite[];
  prefixNames: PrefixName[];
  bareNames: BareName[];
  /** Every path an app-test holds a cover of ({@link heldCovers}). */
  covered: Set<string>;
  violations: Violation[];
}

function walk(dir: string, out: string[], ext = /\.tsx?$/): string[] {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== "node_modules") walk(full, out, ext);
    } else if (ext.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

/**
 * Gather the audit's reading of the checkout at `repo`. `baseline` is the set
 * of primitives the baseline lists, which N01 reads.
 */
export function gather(repo: string, baseline: ReadonlySet<string>): Gathered {
  const read = (full: string): SourceFile => ({
    path: path.relative(repo, full).split(path.sep).join("/"),
    source: fs.readFileSync(full, "utf8"),
  });
  const src = path.join(repo, "tugdeck/src");
  const styles = path.join(repo, "tugdeck/styles");
  const files = walk(src, []).map(read);
  const primitives = census(files);
  // The deck's global stylesheets (`tugdeck/styles/*.css`, not the themes) are
  // feature stylesheets too: they style classes feature code writes, so the
  // reach, token and prefix sorts read them beside `tugdeck/src`.
  const globalStylesheets = fs.existsSync(styles)
    ? fs
        .readdirSync(styles, { withFileTypes: true })
        .filter((e) => e.isFile() && e.name.endsWith(".css"))
        .map((e) => read(path.join(styles, e.name)))
    : [];
  const stylesheets = [...walk(src, [], /\.css$/).map(read), ...globalStylesheets];
  const names = primitives.map((p) => path.posix.basename(p.path, ".tsx"));
  const sources = new Map(files.map((f) => [f.path, f.source]));
  const reach = reachSites(stylesheets, sources, names);
  const publicNames = primitives
    .filter((p) => isTopLevelPrimitive(p.path))
    .map((p) => path.posix.basename(p.path, ".tsx"));
  const libraryReach = libraryReachSites(stylesheets, sources, names, publicNames);
  const tokens = tokenSites(stylesheets, publishedTokens(sources.values()));
  const prefixNames = featurePrefixNames(stylesheets, sources);
  const bareNames = featureBareNames(stylesheets, sources);
  const primitiveNames = new Set(names);
  const covered = new Set(
    walk(path.join(repo, "tests/app-test"), [], /\.test\.ts$/).flatMap((f) => {
      const source = fs.readFileSync(f, "utf8");
      return heldCovers(source, primitiveNames, helperCode(f, source));
    }),
  );
  const violations = [
    ...checkTree(files),
    ...checkConsumerCss(reach, tokens, libraryReach),
    ...checkFeaturePrefix(prefixNames),
    ...checkFeatureBare(bareNames),
    ...checkNewPrimitiveTests(files, baseline, covered),
  ];
  return { files, primitives, stylesheets, sources, reach, libraryReach, tokens, prefixNames, bareNames, covered, violations };
}
