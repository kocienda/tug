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
 * `--census-json` prints the census in its canonical JSON form
 * (`surfaceJson` of `component-census.ts`): every primitive's surface with
 * its keys in a fixed order and no caller counts, for programs to read.
 *
 * Usage: bun run scripts/audit-components.ts [--write-surface | --census-json | --props | --reach | --tokens | --prefix [--json]]
 */

import fs from "fs";
import path from "path";

import { gather } from "./component-audit-gather";
import {
  type Allowlist,
  allowlistBaseline,
  type Baseline,
  baselineStaleness,
  bornClean,
  checkFeatureBare,
  checkFeaturePrefix,
  checkGuide,
  kitDoorFloor,
  kitDoorReaches,
  machineryStaleness,
  ratchet,
  uncoveredFloor,
  uncoveredPrimitives,
} from "./component-conformance";
import { callerCounts, propNames, renderPropNames, renderSurface, SURFACE_FILE, surfaceJson, surfaceStaleness } from "./component-census";
import { isLibraryStylesheet, namesInUse, prefixRenames, renderPrefix, renderReach } from "./component-reach";
import { knobInheritance, libraryTokens, renderTokens, staleKnobs, stateWordKnobs } from "./component-tokens";

const TUGDECK = path.resolve(import.meta.dir, "..");
const REPO = path.dirname(TUGDECK);
const ALLOWLIST = path.join(import.meta.dir, "component-conformance-allowlist.json");
const BASELINE = path.join(import.meta.dir, "component-baseline.json");
const GUIDE = path.join(REPO, "tuglaws/component-authoring.md");
const SURFACE = path.join(TUGDECK, SURFACE_FILE);

const allowlist = JSON.parse(fs.readFileSync(ALLOWLIST, "utf8")) as Allowlist;
const baselineFile = JSON.parse(fs.readFileSync(BASELINE, "utf8")) as Baseline;
const baseline = new Set(baselineFile.primitives);
const { files, primitives, stylesheets, sources, reach, tokens, prefixNames, bareNames, covered, violations } = gather(REPO, baseline);
const surface = renderSurface(primitives, callerCounts(primitives, files));

if (process.argv.includes("--census-json")) {
  // Synchronous, so the whole document reaches a pipe before the exit.
  fs.writeSync(1, surfaceJson(primitives));
  process.exit(0);
}

if (process.argv.includes("--props")) {
  console.log(renderPropNames(propNames(primitives)));
  process.exit(0);
}

if (process.argv.includes("--reach")) {
  console.log(renderReach(reach, stylesheets.filter((s) => !isLibraryStylesheet(s.path)).length, checkFeaturePrefix(prefixNames).length + checkFeatureBare(bareNames).length));
  process.exit(0);
}

if (process.argv.includes("--tokens")) {
  console.log(renderTokens(tokens, libraryTokens(stylesheets)));
  process.exit(0);
}

if (process.argv.includes("--prefix")) {
  const renames = prefixRenames(prefixNames, namesInUse(stylesheets, sources));
  console.log(process.argv.includes("--json") ? JSON.stringify(renames, null, 2) : renderPrefix(renames));
  process.exit(0);
}

if (process.argv.includes("--write-surface")) {
  fs.writeFileSync(SURFACE, surface);
  console.log(`audit-components: wrote tugdeck/${SURFACE_FILE}`);
  process.exit(0);
}

const checkedIn = fs.existsSync(SURFACE) ? fs.readFileSync(SURFACE, "utf8") : null;
// The census of primitives no app-test reaches by name: N01 refuses a new one, and the
// baseline's untested remainder is a number that may only fall.
const uncovered = uncoveredPrimitives(files, covered);
const problems = [
  ...ratchet(violations, allowlist),
  ...bornClean(allowlist, baseline),
  ...allowlistBaseline(allowlist, baselineFile.allowlisted ?? {}),
  ...baselineStaleness(baseline, files),
  ...uncoveredFloor(uncovered.length, baselineFile.uncovered ?? 0),
  // The imports that reach past the editor kit's front door: a count that may only fall.
  ...kitDoorFloor(kitDoorReaches(files).length, baselineFile.kitPastDoor ?? 0),
  ...machineryStaleness(files),
  ...checkGuide(fs.readFileSync(GUIDE, "utf8")),
  ...surfaceStaleness(checkedIn, surface),
  ...staleKnobs(stylesheets),
  ...stateWordKnobs(stylesheets),
  ...knobInheritance(stylesheets),
];

if (problems.length > 0) {
  for (const line of problems) console.log(line);
  console.log(`audit-components: ${problems.length} problem(s)`);
  process.exit(1);
}
const internal = uncovered.filter((p) => path.posix.basename(path.posix.dirname(p)) === "internal").length;
console.log(
  `audit-components: ${uncovered.length} primitive(s) no app-test reaches by name (${uncovered.length - internal} top-level, ${internal} internal)`,
);
for (const p of uncovered) console.log(`  ${p}`);
const pairs = new Set(violations.map((v) => `${v.rule} ${v.path}`)).size;
console.log(`audit-components: PASS (${pairs} allowlisted file-rule pair(s), ${violations.length} violation(s); surface current)`);
