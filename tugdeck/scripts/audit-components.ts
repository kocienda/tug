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
 * the features' own told from the library's, with each library token's sites.
 *
 * Usage: bun run scripts/audit-components.ts [--write-surface | --props | --reach | --tokens]
 */

import fs from "fs";
import path from "path";

import { type Allowlist, checkGuide, checkTree, ratchet } from "./component-conformance";
import { census, propNames, renderPropNames, renderSurface, SURFACE_FILE, surfaceStaleness } from "./component-census";
import { isLibraryStylesheet, reachSites, renderReach } from "./component-reach";
import { libraryTokens, renderTokens, tokenSites } from "./component-tokens";

const TUGDECK = path.resolve(import.meta.dir, "..");
const REPO = path.dirname(TUGDECK);
const SRC = path.join(TUGDECK, "src");
const ALLOWLIST = path.join(import.meta.dir, "component-conformance-allowlist.json");
const GUIDE = path.join(REPO, "tuglaws/component-authoring.md");
const SURFACE = path.join(TUGDECK, SURFACE_FILE);

function walk(dir: string, out: string[], ext = /\.tsx?$/): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out, ext);
    else if (ext.test(entry.name)) out.push(full);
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

if (process.argv.includes("--props")) {
  console.log(renderPropNames(propNames(primitives)));
  process.exit(0);
}

if (process.argv.includes("--reach")) {
  const stylesheets = walk(SRC, [], /\.css$/).map(read);
  const names = primitives.map((p) => path.posix.basename(p.path, ".tsx"));
  const sites = reachSites(stylesheets, new Map(files.map((f) => [f.path, f.source])), names);
  console.log(renderReach(sites, stylesheets.filter((s) => !isLibraryStylesheet(s.path)).length));
  process.exit(0);
}

if (process.argv.includes("--tokens")) {
  const stylesheets = walk(SRC, [], /\.css$/).map(read);
  console.log(renderTokens(tokenSites(stylesheets), libraryTokens(stylesheets)));
  process.exit(0);
}

if (process.argv.includes("--write-surface")) {
  fs.writeFileSync(SURFACE, surface);
  console.log(`audit-components: wrote tugdeck/${SURFACE_FILE}`);
  process.exit(0);
}

const violations = checkTree(files);
const checkedIn = fs.existsSync(SURFACE) ? fs.readFileSync(SURFACE, "utf8") : null;
const problems = [
  ...ratchet(violations, allowlist),
  ...checkGuide(fs.readFileSync(GUIDE, "utf8")),
  ...surfaceStaleness(checkedIn, surface),
];

if (problems.length > 0) {
  for (const line of problems) console.log(line);
  console.log(`audit-components: ${problems.length} problem(s)`);
  process.exit(1);
}
const pairs = new Set(violations.map((v) => `${v.rule} ${v.path}`)).size;
console.log(`audit-components: PASS (${pairs} allowlisted file-rule pair(s), ${violations.length} violation(s); surface current)`);
