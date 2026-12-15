/**
 * library-docs-generate — write the component showcase's page documents.
 *
 * Reads every page source under `tugdeck/library-docs/pages/<id>/`, validates
 * it against the component census and the gallery, and writes one page
 * document per source to `tugdeck/library-docs/generated/<id>.json`.
 *
 *     bun run scripts/library-docs-generate.ts [<primitive>]
 *
 * With a primitive id the run builds that page alone; without one it builds
 * every page and removes any document whose page source is gone. A document
 * is written only when its bytes change, so a second run reports `current`
 * for every page. If any page source has an error, the run names every error
 * as `<file>: <field>: <message>`, writes nothing, and exits 1.
 *
 * `just library-docs [<primitive>]` runs it from the repo root.
 *
 * @module scripts/library-docs-generate
 */

import fs from "node:fs";
import path from "node:path";

import { gather } from "./component-audit-gather";
import {
  buildPage,
  type DocsError,
  formatDocsError,
  GENERATED_DIR,
  generatorHash,
  PAGES_DIR,
  readPageSource,
  REGISTRATIONS_FILE,
} from "./library-docs";

/** The ids of the page source directories under `repo`, sorted. */
export function pageIds(repo: string): string[] {
  const dir = path.join(repo, PAGES_DIR);
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => e.name)
    .sort();
}

/**
 * Generate the page documents of the checkout at `repo`. `argv` is the
 * arguments after the script: empty for a full run, or one primitive id.
 * Returns the exit code and the lines to print.
 */
export function run(repo: string, argv: string[]): { code: number; lines: string[] } {
  if (argv.length > 1) {
    return { code: 1, lines: [`library-docs: takes one primitive id or none, not ${argv.length} (${argv.join(" ")})`] };
  }
  const ids = pageIds(repo);
  const wanted = argv[0];
  if (wanted !== undefined && !ids.includes(wanted)) {
    return { code: 1, lines: [`library-docs: no page source for ${wanted} (expected ${PAGES_DIR}/${wanted}/)`] };
  }
  const selected = wanted === undefined ? ids : [wanted];

  const surface = gather(repo, new Set()).primitives;
  const registrationsPath = path.join(repo, REGISTRATIONS_FILE);
  const registrations = fs.existsSync(registrationsPath) ? fs.readFileSync(registrationsPath, "utf8") : "";
  const generator = generatorHash();

  const errors: DocsError[] = [];
  const built: { id: string; text: string }[] = [];
  for (const id of selected) {
    const source = readPageSource(repo, id);
    const sourceDir = path.join(repo, source.dir);
    const out = buildPage(
      source,
      surface,
      {
        registrations,
        pictureExists: (p) => {
          const full = path.join(sourceDir, p);
          return fs.existsSync(full) && fs.statSync(full).isFile();
        },
      },
      generator,
    );
    if ("errors" in out) errors.push(...out.errors);
    else built.push({ id, text: out.text });
  }

  if (errors.length > 0) {
    const lines = errors.map(formatDocsError);
    lines.push(`library-docs: ${errors.length} error(s); nothing written`);
    return { code: 1, lines };
  }

  const outDir = path.join(repo, GENERATED_DIR);
  fs.mkdirSync(outDir, { recursive: true });
  const lines: string[] = [];
  for (const { id, text } of built) {
    const file = path.join(outDir, `${id}.json`);
    const rel = `${GENERATED_DIR}/${id}.json`;
    if (fs.existsSync(file) && fs.readFileSync(file, "utf8") === text) {
      lines.push(`current ${rel}`);
    } else {
      fs.writeFileSync(file, text);
      lines.push(`wrote ${rel}`);
    }
  }
  if (wanted === undefined) {
    const keep = new Set(ids);
    for (const name of fs.readdirSync(outDir).sort()) {
      if (!name.endsWith(".json") || keep.has(name.slice(0, -".json".length))) continue;
      fs.rmSync(path.join(outDir, name));
      lines.push(`removed ${GENERATED_DIR}/${name}`);
    }
  }
  return { code: 0, lines };
}

if (import.meta.main) {
  const repo = path.resolve(import.meta.dir, "../..");
  const { code, lines } = run(repo, process.argv.slice(2));
  // Synchronous, so every line reaches a pipe before the exit.
  if (lines.length > 0) fs.writeSync(code === 0 ? 1 : 2, lines.join("\n") + "\n");
  process.exit(code);
}
