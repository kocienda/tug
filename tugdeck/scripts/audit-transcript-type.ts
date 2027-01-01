#!/usr/bin/env bun
/**
 * audit-transcript-type.ts — no transcript stylesheet sets type of its own.
 *
 * `tuglaws/transcript-type.md` gives every piece of transcript text one of ten
 * roles, and `styles/tug-type.css` is the one place a role gets its face, size,
 * weight, style, tracking or case. This is that law's static half: it reads the
 * stylesheets that draw inside a transcript ({@link REACH}) and refuses a
 * declaration of any of those six properties, or of the `font` shorthand that
 * sets four of them at once.
 *
 * What it finds is held against `audit-transcript-type-ratchet.json` both ways.
 * A file with more declarations of a property than its entry allows fails, and
 * so does a file with fewer, whose entry must come down in the same change. So
 * the list can only shrink. An entry stands only for a file that says, in
 * {@link REACH}, where else it draws.
 *
 * `styles/tugx-md.css` is the one named exception. The Markdown renderer emits
 * bare elements that cannot carry an attribute, so that file maps them to the
 * roles, and there a declaration built from the role file's own `--tug-type-*`
 * values and nothing else is allowed.
 *
 * **What this cannot see.** A text node with no role, a size inherited from
 * outside the transcript, and type set by a shared control (`TugBadge`,
 * `TugLabel`, a button) that a transcript component mounts. Those are facts
 * about the drawn text rather than about one stylesheet, so a green run does
 * not say that every piece of text wears a role.
 *
 * Run: `cd tugdeck && bun run audit:transcript-type`.
 */

import fs from "fs";
import path from "path";

const TUGDECK = path.resolve(import.meta.dir, "..");
const RATCHET_PATH = path.join(import.meta.dir, "audit-transcript-type-ratchet.json");

/** The one file that sets type. It is not read. */
const ROLE_FILE = "styles/tug-type.css";

/** The file that maps bare Markdown elements to the role file's values. */
export const MARKDOWN_FILE = "styles/tugx-md.css";

/** The properties only the role file may set. */
const REFUSED = new Set([
  "font",
  "font-family",
  "font-size",
  "font-weight",
  "font-style",
  "letter-spacing",
  "text-transform",
]);

/** One stylesheet, or one directory of them, that draws inside a transcript. */
export interface ReachEntry {
  /** Relative to `tugdeck/`. A trailing `/` is a directory, read recursively. */
  readonly path: string;
  /** Where else the file draws, when its type outside the transcript is its own. */
  readonly alsoDraws?: string;
}

const TUGWAYS = "src/components/tugways";

/**
 * Every stylesheet that draws the text of a transcript. A stated list, so what
 * is outside it is a decision: controls the whole app shares (`TugBadge`,
 * `TugLabel`, buttons, menus), the dialogs a session raises, the sharing marks
 * and the status row beneath the transcript are not on it.
 *
 * A file that also draws elsewhere says where. When its type there must not
 * change, that is the reason its ratchet entry may stay, and a file that says
 * nothing may have none ({@link unexplained}).
 */
export const REACH: readonly ReachEntry[] = [
  // Blocks and their bodies.
  { path: `${TUGWAYS}/blocks/` },
  { path: `${TUGWAYS}/body-kinds/` },
  { path: `${TUGWAYS}/body-kinds/chart-block.css`, alsoDraws: "the text inside a figure, which the engine measures in the faces set here, and a mark's hover bubble, which is a tooltip" },
  { path: `${TUGWAYS}/cards/blocks/` },
  { path: `${TUGWAYS}/cards/shell-exchange-block.css` },
  { path: `${TUGWAYS}/cards/shell-live-band.css` },
  { path: `${TUGWAYS}/cards/refs-result-block.css` },
  { path: `${TUGWAYS}/cards/chart-ref-report.css` },
  { path: `${TUGWAYS}/cards/question-summary-list.css`, alsoDraws: "the question dialog" },
  { path: `${TUGWAYS}/tug-code-view.css` },
  { path: `${TUGWAYS}/tug-key-value-row.css`, alsoDraws: "the telemetry popovers and the masthead" },
  { path: `${TUGWAYS}/tug-meta-run.css`, alsoDraws: "the Changes shade, the arc picker and the usage sheet" },
  { path: `${TUGWAYS}/tug-syntax-classes.css`, alsoDraws: "every code surface: a syntax slot's weight and slant are the theme's" },
  // Entries: the head, the rows, the foot.
  { path: `${TUGWAYS}/tug-transcript-entry.css` },
  { path: `${TUGWAYS}/cards/session-transcript-type.css` },
  { path: `${TUGWAYS}/cards/session-card.css`, alsoDraws: "the session picker, the restoring face and the card's error" },
  { path: `${TUGWAYS}/cards/transcript-row-head.css` },
  { path: `${TUGWAYS}/cards/transcript-worked-head.css` },
  { path: `${TUGWAYS}/cards/transcript-turn-strip.css` },
  { path: `${TUGWAYS}/cards/session-card-z1b.css` },
  { path: `${TUGWAYS}/cards/z1b-words.css`, alsoDraws: "the foot of an Overview post" },
  { path: `${TUGWAYS}/cards/z1b-copy-cluster.css`, alsoDraws: "the foot of an Overview post" },
  { path: `${TUGWAYS}/cards/session-card-z1c.css` },
  { path: `${TUGWAYS}/cards/session-head-figure.css` },
  { path: `${TUGWAYS}/cards/session-context-attachments.css` },
  { path: `${TUGWAYS}/cards/attachment-preview.css`, alsoDraws: "the prompt entry, the text card and the Overview, whose captions are their own" },
  { path: `${TUGWAYS}/tug-state-mark.css`, alsoDraws: "the cards that list arcs, where a state run into its host's sentence is told apart by weight alone" },
  // Thoughts and reports.
  { path: `${TUGWAYS}/chrome/session-thinking-block.css` },
  { path: `${TUGWAYS}/tug-progress-table.css`, alsoDraws: "the telemetry popovers" },
  // Prose.
  { path: MARKDOWN_FILE, alsoDraws: "every other Markdown surface" },
  { path: `${TUGWAYS}/tug-markdown-block.css`, alsoDraws: "every other Markdown surface" },
  { path: `${TUGWAYS}/tug-markdown-text.css`, alsoDraws: "the Commit card, whose code runs take their face here" },
  { path: `${TUGWAYS}/cards/atom-markdown-body.css` },
  { path: `${TUGWAYS}/cards/atom-text-body.css` },
  { path: "src/lib/markdown/enhance-arc-statement.css" },
  { path: "src/lib/markdown/enhance-prompt-offer.css" },
  // Record lines, quiet lines and boundaries.
  { path: `${TUGWAYS}/tug-quiet-line.css` },
  { path: `${TUGWAYS}/cards/transcript-records-line.css` },
  { path: `${TUGWAYS}/cards/session-arc-note-block.css` },
  { path: `${TUGWAYS}/cards/session-boundary.css` },
  { path: `${TUGWAYS}/cards/session-wheel-turn.css` },
  { path: `${TUGWAYS}/cards/session-usage-limit-notice.css` },
  // Receipts and commits.
  { path: `${TUGWAYS}/cards/receipt-header.css` },
  { path: `${TUGWAYS}/cards/base-motion-receipt-block.css` },
  { path: `${TUGWAYS}/cards/session-arc-receipt-block.css` },
  { path: `${TUGWAYS}/cards/session-commit-receipt-block.css` },
  { path: `${TUGWAYS}/cards/session-join-receipt-block.css` },
  { path: `${TUGWAYS}/cards/session-push-receipt-block.css` },
  { path: `${TUGWAYS}/cards/session-reaudit-block.css` },
  { path: `${TUGWAYS}/cards/session-landing-progress-row.css` },
  { path: "src/components/arcs/arc-join-register.css", alsoDraws: "the Arcs card and the Changes shade" },
  { path: "src/components/arcs/reaudit-rows.css", alsoDraws: "the telemetry popovers" },
  { path: `${TUGWAYS}/cards/session-changes/session-changes-arc-fold.css`, alsoDraws: "the Changes shade, whose fold it is" },
  { path: `${TUGWAYS}/cards/commit-presentation.css`, alsoDraws: "the Commit card and the shades, whose commit scale is what its entry holds; a receipt's text is typed by role" },
  // Atoms.
  { path: "src/lib/tug-atom-chip.css", alsoDraws: "the prompt editor" },
  { path: "styles/tug-annotation.css", alsoDraws: "every annotated surface" },
  { path: `${TUGWAYS}/tug-atom-ref.css`, alsoDraws: "every surface that names an entity, where its face is pinned and its size the host's" },
  { path: `${TUGWAYS}/tug-arc-atom.css`, alsoDraws: "every surface that names an arc" },
  { path: `${TUGWAYS}/tug-commit-atom.css`, alsoDraws: "every surface that names a commit, where its face is the host's and its figures are spaced" },
  { path: `${TUGWAYS}/tug-commit-sha-text.css`, alsoDraws: "every surface that names a commit" },
  { path: `${TUGWAYS}/cards/session-identity.css`, alsoDraws: "every surface that names a session" },
  { path: `${TUGWAYS}/tug-callsign.css`, alsoDraws: "every surface that names a session" },
];

/** One refused declaration. */
export interface TypeHit {
  readonly file: string;
  readonly line: number;
  readonly property: string;
  readonly value: string;
}

/** Per file, per property, how many declarations are allowed. */
export type TypeRatchet = Record<string, Record<string, number>>;

/**
 * Blank comments and the insides of strings, keeping every offset, so that
 * neither a quoted rule nor a `;` in a `content` string reads as code.
 */
function blankInert(css: string): string {
  return css.replace(
    /\/\*[\s\S]*?\*\/|"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'/g,
    (match) =>
      match.startsWith("/*")
        ? match.replace(/[^\n]/g, " ")
        : `${match[0]}${"_".repeat(match.length - 2)}${match[0]}`,
  );
}

/**
 * Whether a value is built from the role file's values and nothing else:
 * `var(--tug-type-*)`, alone or in a `calc()` of several. A fallback is a value
 * of its own, so `var(--tug-type-size, 14px)` is not.
 */
export function readsRoleFileOnly(value: string): boolean {
  const reads = /var\(\s*--tug-type-[a-z0-9-]+\s*\)/g;
  if (!reads.test(value)) return false;
  return /^(?:calc|[\s()+-])*$/.test(value.replace(reads, ""));
}

/**
 * Every refused declaration in one stylesheet. `file` is relative to
 * `tugdeck/`, and is what decides whether the Markdown exception applies.
 *
 * Reads by splitting on `;`, `{` and `}` rather than by rule, so a declaration
 * beside a nested rule is seen as readily as one in a flat rule. A segment that
 * runs into `{` is a selector (`a:hover`), never a declaration.
 */
export function scanType(css: string, file: string): TypeHit[] {
  const text = blankInert(css);
  const hits: TypeHit[] = [];
  for (const segment of text.matchAll(/([^;{}]+)(?=([;}])|$)/g)) {
    const declaration = /^(\s*)([a-z-]+)\s*:([\s\S]*)$/i.exec(segment[1]);
    if (declaration === null) continue;
    const property = declaration[2].toLowerCase();
    if (!REFUSED.has(property)) continue;
    const value = declaration[3].replace(/\s+/g, " ").trim();
    if (file === MARKDOWN_FILE && readsRoleFileOnly(value.replace(/\s*!important$/, ""))) continue;
    const at = (segment.index ?? 0) + declaration[1].length;
    hits.push({ file, line: text.slice(0, at).split("\n").length, property, value });
  }
  return hits;
}

/** Count hits per file, per property: the shape the ratchet records. */
export function countHits(hits: readonly TypeHit[]): TypeRatchet {
  const counts: TypeRatchet = {};
  for (const hit of hits) {
    const byProperty = (counts[hit.file] ??= {});
    byProperty[hit.property] = (byProperty[hit.property] ?? 0) + 1;
  }
  return counts;
}

/**
 * Hold hits against the ratchet, both ways. Returns the lines to print; empty
 * means they agree. A file over its allowance names every declaration of that
 * property in it, since a count cannot say which one is new.
 */
export function holdToRatchet(hits: readonly TypeHit[], ratchet: TypeRatchet): string[] {
  const problems: string[] = [];
  const counts = countHits(hits);
  for (const file of [...new Set([...Object.keys(counts), ...Object.keys(ratchet)])].sort()) {
    const have = counts[file] ?? {};
    const allowed = ratchet[file] ?? {};
    for (const property of [...new Set([...Object.keys(have), ...Object.keys(allowed)])].sort()) {
      const n = have[property] ?? 0;
      const limit = allowed[property] ?? 0;
      if (n > limit) {
        problems.push(
          `${file}: ${n} \`${property}\` declaration(s), and the ratchet allows ${limit}:`,
          ...hits
            .filter((hit) => hit.file === file && hit.property === property)
            .map((hit) => `    ${hit.file}:${hit.line} ${hit.property}: ${hit.value}`),
        );
      } else if (n < limit || limit === 0) {
        problems.push(
          n === 0
            ? `${file}: the ratchet allows ${limit} \`${property}\` but the file has none; remove the entry`
            : `${file}: the ratchet allows ${limit} \`${property}\` but the file has ${n}; lower the entry to ${n}`,
        );
      }
    }
  }
  return problems;
}

/** A problem for each ratchet entry whose file {@link REACH} gives no reason for. */
export function unexplained(ratchet: TypeRatchet, reach: readonly ReachEntry[]): string[] {
  return Object.keys(ratchet)
    .filter((file) => !reach.some((entry) => entry.path === file && entry.alsoDraws !== undefined))
    .map((file) => `${file}: on the ratchet, but the audit's reach does not say where else it draws; give its text roles`);
}

/**
 * The stylesheets {@link REACH} names, given every stylesheet there is, and a
 * problem for each entry that names none, so a renamed file leaves the audit
 * loudly rather than silently.
 */
export function resolveReach(
  reach: readonly ReachEntry[],
  stylesheets: readonly string[],
): { files: string[]; problems: string[] } {
  const files = new Set<string>();
  const problems: string[] = [];
  for (const entry of reach) {
    const found = stylesheets.filter((file) =>
      entry.path.endsWith("/") ? file.startsWith(entry.path) : file === entry.path,
    );
    if (found.length === 0) problems.push(`${entry.path}: in the audit's reach, but no such stylesheet exists`);
    for (const file of found) if (file !== ROLE_FILE) files.add(file);
  }
  return { files: [...files].sort(), problems };
}

function main(): void {
  const stylesheets = [...new Bun.Glob("{src,styles}/**/*.css").scanSync({ cwd: TUGDECK })];
  const { files, problems } = resolveReach(REACH, stylesheets);
  const hits = files.flatMap((file) => scanType(fs.readFileSync(path.join(TUGDECK, file), "utf8"), file));
  const { allowed } = JSON.parse(fs.readFileSync(RATCHET_PATH, "utf8")) as { allowed: TypeRatchet };
  problems.push(...holdToRatchet(hits, allowed), ...unexplained(allowed, REACH));

  if (problems.length > 0) {
    for (const line of problems) console.log(line);
    console.log(
      `\naudit:transcript-type FAILED.\n` +
        `  A transcript stylesheet sets no type. Name what the text is with \`data-type-role\` in the ` +
        `markup, and let \`${ROLE_FILE}\` say how that looks. A stale entry comes down in ` +
        `\`scripts/${path.basename(RATCHET_PATH)}\`; never raise one.\n` +
        `  The law is \`tuglaws/transcript-type.md\`.`,
    );
    process.exit(1);
  }
  console.log(
    `audit:transcript-type ok (${files.length} stylesheets; ${hits.length} declarations still on the ratchet, ` +
      `in ${Object.keys(allowed).length} files)`,
  );
}

if (import.meta.main) {
  main();
}
