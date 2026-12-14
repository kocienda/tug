/**
 * audit-components — hold `tugdeck/src` to the component rules.
 *
 * Walks every `.ts`/`.tsx` file under `tugdeck/src`, applies the checks of
 * `component-conformance.ts`, and compares the result against
 * `component-conformance-allowlist.json` both ways. Each entry records how
 * many violations of its rule its file holds: a violation the allowlist does
 * not name fails, a file whose count rises fails, a file whose count falls
 * fails until its entry is lowered, and an entry that no longer violates
 * fails until it is removed. The allowlist can therefore only shrink — a
 * change that fixes a violation lowers or deletes its entry in the same
 * commit.
 *
 * It also holds the fenced code of `tuglaws/component-authoring.md` to the
 * [L11] callback list, with nothing allowlisted, so the guide cannot teach a
 * props interface the checker refuses in a primitive.
 *
 * Prints one line per problem and exits 1, or a `PASS` line with the count of
 * allowlisted violations.
 *
 * It holds the library's public surface too: the census of
 * `component-census.ts` is rendered and compared with the checked-in
 * `scripts/component-surface.md`, and a snapshot that no longer matches the
 * tree is a problem naming the primitives whose blocks moved. `--write-surface`
 * regenerates the snapshot instead of checking it, and `--props` prints the
 * prop-name report: every prop name the `Tug…Props` interfaces declare, with
 * the interfaces that declare it. `--reach` prints the reach report of
 * `component-reach.ts`: every feature selector that names a `tug-` class,
 * sorted as not reach, placement or true reach. `--tokens` prints the token
 * report of `component-tokens.ts`: every `--tugx-*` token feature CSS assigns,
 * the features' own told from the library's and a ruled knob from an override,
 * with each library token's sites. Every run also refuses an `@knob` tag that
 * rules a token its stylesheet does not name. `--prefix` prints the prefix
 * report: every class and `data-slot` value a feature styles or writes that
 * wears `tug-` and is not the library's, with the name it takes without the
 * prefix and any collision; `--prefix --json` prints the same as a table.
 *
 * Usage: bun run scripts/audit-components.ts [--write-surface | --props | --reach | --tokens | --prefix [--json]]
 */

import fs from "fs";
import path from "path";

import {
  type Allowlist,
  baselineStaleness,
  bornClean,
  checkConsumerCss,
  checkFeaturePrefix,
  checkGuide,
  checkNewPrimitiveTests,
  checkTree,
  coversOf,
  ratchet,
  uncoveredPrimitives,
} from "./component-conformance";
import { census, propNames, renderPropNames, renderSurface, SURFACE_FILE, surfaceStaleness } from "./component-census";
import {
  featurePrefixNames,
  isLibraryStylesheet,
  namesInUse,
  prefixRenames,
  reachSites,
  renderPrefix,
  renderReach,
} from "./component-reach";
import { libraryTokens, renderTokens, staleKnobs, tokenSites } from "./component-tokens";

const TUGDECK = path.resolve(import.meta.dir, "..");
const REPO = path.dirname(TUGDECK);
const SRC = path.join(TUGDECK, "src");
const STYLES = path.join(TUGDECK, "styles");
const ALLOWLIST = path.join(import.meta.dir, "component-conformance-allowlist.json");
const BASELINE = path.join(import.meta.dir, "component-baseline.json");
const APP_TESTS = path.join(REPO, "tests/app-test");
const GUIDE = path.join(REPO, "tuglaws/component-authoring.md");
const SURFACE = path.join(TUGDECK, SURFACE_FILE);

function walk(dir: string, out: string[], ext = /\.tsx?$/): string[] {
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

/** A file under `tugdeck/src`, by repo-relative path. */
function read(full: string): { path: string; source: string } {
  return { path: path.relative(REPO, full).split(path.sep).join("/"), source: fs.readFileSync(full, "utf8") };
}

const allowlist = JSON.parse(fs.readFileSync(ALLOWLIST, "utf8")) as Allowlist;
const files = walk(SRC, []).map(read);
const primitives = census(files);
const surface = renderSurface(primitives);
const stylesheets = walk(SRC, [], /\.css$/).map(read);
// The deck's global stylesheets (`tugdeck/styles/*.css`, not the themes) are
// feature stylesheets too: they style classes feature code writes, so the
// prefix sort reads them beside `tugdeck/src`.
const globalStylesheets = fs
  .readdirSync(STYLES, { withFileTypes: true })
  .filter((e) => e.isFile() && e.name.endsWith(".css"))
  .map((e) => read(path.join(STYLES, e.name)));
const names = primitives.map((p) => path.posix.basename(p.path, ".tsx"));
const sources = new Map(files.map((f) => [f.path, f.source]));
const reach = reachSites(stylesheets, sources, names);
const tokens = tokenSites(stylesheets);
const prefixNames = featurePrefixNames([...stylesheets, ...globalStylesheets], sources);

if (process.argv.includes("--props")) {
  console.log(renderPropNames(propNames(primitives)));
  process.exit(0);
}

if (process.argv.includes("--reach")) {
  console.log(renderReach(reach, stylesheets.filter((s) => !isLibraryStylesheet(s.path)).length, checkFeaturePrefix(prefixNames).length));
  process.exit(0);
}

if (process.argv.includes("--tokens")) {
  console.log(renderTokens(tokens, libraryTokens(stylesheets)));
  process.exit(0);
}

if (process.argv.includes("--prefix")) {
  const renames = prefixRenames(prefixNames, namesInUse([...stylesheets, ...globalStylesheets], sources));
  console.log(process.argv.includes("--json") ? JSON.stringify(renames, null, 2) : renderPrefix(renames));
  process.exit(0);
}

if (process.argv.includes("--write-surface")) {
  fs.writeFileSync(SURFACE, surface);
  console.log(`audit-components: wrote tugdeck/${SURFACE_FILE}`);
  process.exit(0);
}

const baseline = new Set((JSON.parse(fs.readFileSync(BASELINE, "utf8")) as { primitives: string[] }).primitives);
const covered = new Set(walk(APP_TESTS, [], /\.test\.ts$/).flatMap((f) => coversOf(fs.readFileSync(f, "utf8"))));
const violations = [
  ...checkTree(files),
  ...checkConsumerCss(reach, tokens),
  ...checkFeaturePrefix(prefixNames),
  ...checkNewPrimitiveTests(files, baseline, covered),
];
const checkedIn = fs.existsSync(SURFACE) ? fs.readFileSync(SURFACE, "utf8") : null;
const problems = [
  ...ratchet(violations, allowlist),
  ...bornClean(allowlist, baseline),
  ...baselineStaleness(baseline, files),
  ...checkGuide(fs.readFileSync(GUIDE, "utf8")),
  ...surfaceStaleness(checkedIn, surface),
  ...staleKnobs(stylesheets),
];

if (problems.length > 0) {
  for (const line of problems) console.log(line);
  console.log(`audit-components: ${problems.length} problem(s)`);
  process.exit(1);
}
// The census of primitives no app-test covers: a count, never a rule. N01
// refuses only a new one; the baseline's untested remainder is named here so
// it stays in view until a stage chooses to test it.
const uncovered = uncoveredPrimitives(files, covered);
const internal = uncovered.filter((p) => path.posix.basename(path.posix.dirname(p)) === "internal").length;
console.log(
  `audit-components: ${uncovered.length} primitive(s) no app-test covers (${uncovered.length - internal} top-level, ${internal} internal)`,
);
for (const p of uncovered) console.log(`  ${p}`);
const pairs = new Set(violations.map((v) => `${v.rule} ${v.path}`)).size;
console.log(`audit-components: PASS (${pairs} allowlisted file-rule pair(s), ${violations.length} violation(s); surface current)`);
