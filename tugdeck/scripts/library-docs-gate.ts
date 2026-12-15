/**
 * library-docs-gate — refuse a showcase page that has fallen behind the
 * library it describes.
 *
 * The gate launches no browser and regenerates nothing. It reads the checked-in
 * page documents under `tugdeck/library-docs/generated/`, the page sources
 * under `tugdeck/library-docs/pages/` and the component census, and fails on:
 *
 *  - a **stale output**: a page document whose recorded `inputs` is not the
 *    hash its page source and census entries give now, or a page source with
 *    no document at all;
 *  - an **orphaned output**: a page document with no page source;
 *  - a **page source missing a file**: no `page.md` or no `plate.json`;
 *  - **unreviewed prose**: a `page.md` whose census stamp is missing or is
 *    not its primitive's `censusEntryHash` now;
 *  - a **dead callout**: a live callout in a `plate.json` naming a slot the
 *    census no longer lists for that primitive;
 *  - a **missing or orphaned page**: a primitive on the coverage list with no
 *    page source, a page source whose primitive is gone from the census, or a
 *    page source the coverage list does not name.
 *
 * The coverage list, `tugdeck/library-docs/coverage.txt`, names the
 * primitives the showcase covers, one census id per line. It only grows:
 * once a primitive is on it, its page may not be removed while the primitive
 * lives. A public primitive off the list is not a failure until the list
 * reaches every public primitive.
 *
 * Each failure is one line, `<file>: <field>: <message>`, followed by what to
 * do to repair it, so the line that fails a lint run says how to make it pass.
 *
 *     bun run scripts/library-docs-gate.ts
 *
 * Every check is a pure function over the census and the files' text, so the
 * tests drive them over fixture strings; only {@link readGateInput} reads the
 * disk.
 *
 * @module scripts/library-docs-gate
 */

import fs from "node:fs";
import path from "node:path";

import { gather } from "./component-audit-gather";
import { censusEntryHash, type PrimitiveSurface } from "./component-census";
import {
  type DocsError,
  formatDocsError,
  GENERATED_DIR,
  generatorHash,
  PAGES_DIR,
  type PageSource,
  primitiveFor,
  readPageSource,
  readStamp,
  sourceInputHash,
} from "./library-docs";
import { pageIds } from "./library-docs-generate";

/** One way a page has fallen behind: where, what, and how to put it right. */
export interface GateFailure extends DocsError {
  /** What to run or do to repair it: `just library-docs tug-badge`. */
  repair: string;
}

/** The one-line form a failure is reported in: the error, then its repair. */
export function formatGateFailure(f: GateFailure): string {
  return `${formatDocsError(f)} — repair: ${f.repair}`;
}

/** The command that regenerates one page's document. */
export function regenerateCommand(id: string): string {
  return `just library-docs ${id}`;
}

/** The command that re-stamps one page's prose after it has been read against its census entry. */
export function restampCommand(id: string): string {
  return `just library-docs-stamp ${id}`;
}

/** The command that regenerates every page and removes the documents no page source makes. */
export const REGENERATE_ALL = "just library-docs";

/** A checked-in page document: its id (the file name less `.json`) and its text. */
export interface GeneratedDocument {
  id: string;
  text: string;
}

/** Everything the gate reads. */
export interface GateInput {
  /** The generator hash the documents are compared under. */
  generator: string;
  /** The census. */
  surface: PrimitiveSurface[];
  /** Every page source directory. */
  sources: PageSource[];
  /** Every page document. */
  generated: GeneratedDocument[];
  /** The text of the coverage list, or `null` when it is missing. */
  coverage: string | null;
}

/** The coverage list, relative to the repo root. */
export const COVERAGE_FILE = "tugdeck/library-docs/coverage.txt";

/** A census id as the coverage list writes one: lowercase words joined by hyphens, under an optional `internal/`. */
const COVERAGE_ID = /^(internal\/)?[a-z0-9]+(-[a-z0-9]+)*$/;

/**
 * Read the coverage list: one census id per line, in the order written;
 * blank lines and lines opening on `#` are skipped. A line that is not an
 * id, and an id given twice, are failures at their line.
 */
export function parseCoverage(text: string): { ids: string[]; failures: GateFailure[] } {
  const ids: string[] = [];
  const failures: GateFailure[] = [];
  text
    .replace(/\r\n/g, "\n")
    .split("\n")
    .forEach((raw, i) => {
      const line = raw.trim();
      if (line === "" || line.startsWith("#")) return;
      const field = `line ${i + 1}`;
      if (!COVERAGE_ID.test(line)) {
        failures.push({ file: COVERAGE_FILE, field, message: `\`${line}\` is not a census id`, repair: "write one primitive's census id per line" });
      } else if (ids.includes(line)) {
        failures.push({ file: COVERAGE_FILE, field, message: `\`${line}\` is given twice`, repair: "remove the second line" });
      } else {
        ids.push(line);
      }
    });
  return { ids, failures };
}

/** The repo-relative path of a page document. */
function documentFile(id: string): string {
  return `${GENERATED_DIR}/${id}.json`;
}

/** The `inputs` a page document records, or `null` when the text does not carry one. */
export function recordedInputs(text: string): string | null {
  try {
    const doc: unknown = JSON.parse(text);
    if (typeof doc !== "object" || doc === null || Array.isArray(doc)) return null;
    const inputs = (doc as Record<string, unknown>).inputs;
    return typeof inputs === "string" ? inputs : null;
  } catch {
    return null;
  }
}

/** A hash short enough to read in a failure line: `sha256:` and twelve hex digits. */
function short(hash: string): string {
  return hash.slice(0, "sha256:".length + 12);
}

/**
 * The page sources that lack a file: one failure per missing `page.md` or
 * `plate.json`. Such a page has no input hash, so the stale check cannot read
 * it, and the generator would refuse it.
 */
export function missingFiles(sources: PageSource[]): GateFailure[] {
  const out: GateFailure[] = [];
  for (const s of sources) {
    for (const [name, text] of [
      ["page.md", s.page],
      ["plate.json", s.plate],
    ] as const) {
      if (text !== null) continue;
      out.push({
        file: `${s.dir}/${name}`,
        field: "(file)",
        message: "is missing; a page source holds a `page.md` and a `plate.json`",
        repair: `write it (see ${PAGES_DIR}/README.md), then ${regenerateCommand(s.id)}`,
      });
    }
  }
  return out;
}

/**
 * The stale and orphaned outputs: a page document whose recorded `inputs` is
 * not its page source's input hash now; a page source with no document; and a
 * document with no page source. A page source whose hash cannot be taken (its
 * primitive is gone, or a file is missing) is left to the checks that name
 * that cause.
 */
export function staleOutputs(input: GateInput): GateFailure[] {
  const out: GateFailure[] = [];
  const sources = new Map(input.sources.map((s) => [s.id, s]));
  const documented = new Set(input.generated.map((g) => g.id));

  for (const g of input.generated) {
    const file = documentFile(g.id);
    const source = sources.get(g.id);
    if (source === undefined) {
      out.push({
        file,
        field: "(file)",
        message: `has no page source (expected ${PAGES_DIR}/${g.id}/)`,
        repair: `${REGENERATE_ALL}, which removes a document no page source makes`,
      });
      continue;
    }
    const current = sourceInputHash(source, input.surface, input.generator);
    if (current === null) continue;
    const recorded = recordedInputs(g.text);
    if (recorded === null) {
      out.push({ file, field: "inputs", message: "is not recorded; the document is not one the generator wrote", repair: regenerateCommand(g.id) });
    } else if (recorded !== current) {
      out.push({
        file,
        field: "inputs",
        message: `records ${short(recorded)} but its page source and census entries now hash to ${short(current)}; the page is stale`,
        repair: regenerateCommand(g.id),
      });
    }
  }

  for (const s of input.sources) {
    if (documented.has(s.id)) continue;
    out.push({
      file: documentFile(s.id),
      field: "(file)",
      message: `is missing; the page source ${s.dir} has never been generated`,
      repair: regenerateCommand(s.id),
    });
  }
  return out;
}

/**
 * The dead callouts of one page source: each live callout in its `plate.json`
 * whose `slot` is not the primitive's root slot or one of its other slots as
 * the census lists them now. The plate is read leniently, since its shape is
 * the generator's to check; a plate that does not parse is one failure, and a
 * page source whose primitive is gone has nothing to check against.
 */
export function deadCallouts(source: PageSource, surface: PrimitiveSurface[]): GateFailure[] {
  const entry = primitiveFor(source.id, surface);
  if (entry === null || source.plate === null) return [];
  const file = `${source.dir}/plate.json`;
  let plate: unknown;
  try {
    plate = JSON.parse(source.plate);
  } catch (e) {
    return [{ file, field: "(json)", message: `does not parse: ${(e as Error).message}`, repair: `fix it, then ${regenerateCommand(source.id)}` }];
  }
  const window = typeof plate === "object" && plate !== null ? (plate as Record<string, unknown>).window : undefined;
  const callouts = typeof window === "object" && window !== null ? (window as Record<string, unknown>).callouts : undefined;
  if (!Array.isArray(callouts)) return [];

  const slots = [...(entry.rootSlot === null ? [] : [entry.rootSlot]), ...entry.slots];
  const listed = slots.length === 0 ? "none" : slots.map((s) => `\`${s}\``).join(", ");
  const out: GateFailure[] = [];
  callouts.forEach((c: unknown, i: number) => {
    if (typeof c !== "object" || c === null) return;
    const slot = (c as Record<string, unknown>).slot;
    if (typeof slot !== "string" || slots.includes(slot)) return;
    out.push({
      file,
      field: `window.callouts[${i}].slot`,
      message: `\`${slot}\` is not a part the census lists for ${entry.id} (it lists ${listed})`,
      repair: `point the callout at a listed slot or remove it, then ${regenerateCommand(source.id)}`,
    });
  });
  return out;
}

/**
 * The unreviewed prose of one page source: a `page.md` whose census stamp is
 * missing, or is not the `censusEntryHash` of its primitive now. A page
 * source whose primitive is gone, or with no `page.md`, has nothing to check
 * against.
 */
export function unreviewedProse(source: PageSource, surface: PrimitiveSurface[]): GateFailure[] {
  const entry = primitiveFor(source.id, surface);
  if (entry === null || source.page === null) return [];
  const file = `${source.dir}/page.md`;
  const stamp = readStamp(source.page);
  const current = censusEntryHash(entry);
  if (stamp === current) return [];
  const message =
    stamp === null
      ? `is missing; the prose has never been stamped as read against ${entry.id}'s census entry`
      : `is ${short(stamp)} but ${entry.id}'s census entry now hashes to ${short(current)}; read the prose against what changed`;
  return [{ file, field: "census stamp", message, repair: restampCommand(source.id) }];
}

/**
 * The missing and orphaned pages: a primitive on the coverage list with no
 * page source; a listed id that names no primitive in the census; a page
 * source whose primitive is gone from the census; and a page source the list
 * does not name. A public primitive off the list is not a failure.
 */
export function coverageFailures(input: GateInput): GateFailure[] {
  if (input.coverage === null) {
    return [{ file: COVERAGE_FILE, field: "(file)", message: "is missing; it names the primitives the showcase covers", repair: "restore it" }];
  }
  const { ids, failures } = parseCoverage(input.coverage);
  const out = [...failures];
  const sources = new Set(input.sources.map((s) => s.id));
  const listed = new Set(ids);
  for (const id of ids) {
    const lives = primitiveFor(id, input.surface) !== null;
    if (!lives && !sources.has(id)) {
      out.push({ file: COVERAGE_FILE, field: id, message: `names no primitive in the census`, repair: `remove its line from ${COVERAGE_FILE}` });
    } else if (lives && !sources.has(id)) {
      out.push({
        file: COVERAGE_FILE,
        field: id,
        message: `is covered but has no page source (expected ${PAGES_DIR}/${id}/); a covered primitive's page stays while the primitive lives`,
        repair: `write ${PAGES_DIR}/${id}/ (see ${PAGES_DIR}/README.md), then ${regenerateCommand(id)}`,
      });
    }
  }
  for (const s of input.sources) {
    if (primitiveFor(s.id, input.surface) === null) {
      out.push({
        file: s.dir,
        field: "(id)",
        message: `no primitive in the census is named \`${s.id}\`; its primitive is gone`,
        repair: `remove ${s.dir}/ and its line in ${COVERAGE_FILE}, then ${REGENERATE_ALL}`,
      });
    } else if (!listed.has(s.id)) {
      out.push({ file: s.dir, field: "(coverage)", message: `is not on the coverage list`, repair: `add \`${s.id}\` to ${COVERAGE_FILE}` });
    }
  }
  return out;
}

/** Every failure the gate finds, sorted by file and then field. */
export function gate(input: GateInput): GateFailure[] {
  const out = [
    ...coverageFailures(input),
    ...missingFiles(input.sources),
    ...staleOutputs(input),
    ...input.sources.flatMap((s) => unreviewedProse(s, input.surface)),
    ...input.sources.flatMap((s) => deadCallouts(s, input.surface)),
  ];
  return out.sort((a, b) => a.file.localeCompare(b.file) || a.field.localeCompare(b.field));
}

/** Read what the gate checks from the checkout at `repo`, running the census once. */
export function readGateInput(repo: string): GateInput {
  const sources = pageIds(repo).map((id) => readPageSource(repo, id));
  const dir = path.join(repo, GENERATED_DIR);
  const generated = fs.existsSync(dir)
    ? fs
        .readdirSync(dir)
        .filter((name) => name.endsWith(".json"))
        .sort()
        .map((name) => ({ id: name.slice(0, -".json".length), text: fs.readFileSync(path.join(dir, name), "utf8") }))
    : [];
  const coverageFile = path.join(repo, COVERAGE_FILE);
  const coverage = fs.existsSync(coverageFile) ? fs.readFileSync(coverageFile, "utf8") : null;
  return { generator: generatorHash(), surface: gather(repo, new Set()).primitives, sources, generated, coverage };
}

/** Run the gate over a checkout: the exit code and the lines to print. */
export function run(input: GateInput): { code: number; lines: string[] } {
  const failures = gate(input);
  if (failures.length === 0) {
    return { code: 0, lines: [`library-docs-gate: ${input.sources.length} page(s) current`] };
  }
  const lines = failures.map(formatGateFailure);
  lines.push(`library-docs-gate: ${failures.length} failure(s)`);
  return { code: 1, lines };
}

if (import.meta.main) {
  const repo = path.resolve(import.meta.dir, "../..");
  const { code, lines } = run(readGateInput(repo));
  // Synchronous, so every line reaches a pipe before the exit.
  fs.writeSync(code === 0 ? 1 : 2, lines.join("\n") + "\n");
  process.exit(code);
}
