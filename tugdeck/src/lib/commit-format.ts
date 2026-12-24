/**
 * Commit formatting — the one vocabulary for stating a commit's shape.
 *
 * "What did this commit touch?" is answered on five surfaces: the hover over
 * a sha, the History shade's rows, the `/commit` receipt's stat badges, the
 * Changes sheet header, and the copy payload. Each grew its own spelling of
 * the same three facts — a status mark, a ± pair, and a file count — so the
 * same commit could read `33 files changed, +3461 −128` in one place and
 * `33 files changed +3461 −128` two inches away.
 *
 * This module owns the parts, and the sentences are assembled from them here
 * rather than at each call site. Three status vocabularies arrive at the door
 * — `git show`'s words (`modified`), porcelain's codes (`??`, `RM`), and a
 * bare letter that is already a mark — so {@link statusMark} accepts all three
 * and answers in the house's own three letters ([D118]).
 *
 * Pure and presentation-only: nothing here knows where its facts came from.
 *
 * @module lib/commit-format
 */

import { projectLeafOf } from "./record-atom-shape";

/**
 * A changed file, as any surface knows it. Structural on purpose — the
 * commit-files store, the receipt parser, and the annotator's facts all
 * satisfy it without importing each other's types.
 */
export interface CommitFileShape {
  /** Path relative to the repo root (rename destination when renamed). */
  path: string;
  /** A status word (`modified`) or an already-abbreviated mark (`M`). */
  status: string;
  /** Added line count; `0` for a binary file. */
  added: number;
  /** Removed line count; `0` for a binary file. */
  removed: number;
}

/** Short display form of a sha — git's own abbreviation length. */
export const COMMIT_LABEL_LENGTH = 8;

/**
 * The label a commit atom carries — `commit:<8ch>`, or
 * `commit:<project>/<8ch>` for a commit of another project than the surface's
 * own, whose hash would otherwise be read as one of this repository's.
 *
 * The whole app's one spelling for naming a commit: what the pill prints, what
 * `Copy Short Hash` writes, and what an atom copy's `text/plain` flavor
 * carries. Eight bare hex characters name nothing a reader can act on, and a
 * small glyph was judged not to rescue them — an atom stands with no sentence
 * around it, so the work a sentence would have done moves into the label.
 *
 * It lives here beside {@link COMMIT_LABEL_LENGTH} rather than in a component,
 * because the clipboard paths and the annotator's atom vocabulary both need it
 * and neither may import a `components/` module.
 *
 * A slash parts the two because `<project>:<8 hex>` is how a session is
 * written.
 */
export function commitAtomLabel(sha: string, project?: string): string {
  const hash = sha.slice(0, COMMIT_LABEL_LENGTH);
  return project === undefined ? `commit:${hash}` : `commit:${project}/${hash}`;
}

/**
 * The project a label written by {@link commitAtomLabel} for `sha` names, or
 * `undefined` when it names none, or was not written by it.
 */
export function projectOfCommitLabel(label: string, sha: string): string | undefined {
  const lead = "commit:";
  const tail = `/${sha.slice(0, COMMIT_LABEL_LENGTH)}`;
  if (!label.startsWith(lead) || !label.endsWith(tail)) return undefined;
  const project = label.slice(lead.length, -tail.length);
  return project === "" ? undefined : project;
}

/**
 * The project a commit atom's label names on a surface whose project is
 * `projectDir`, or `undefined` for a commit of that project.
 *
 * It is decided where the atom is read, because an atom travels: a commit
 * copied in its own project is another project's once it is pasted in a card
 * elsewhere, and the reverse. The two directories' own names are what is
 * compared, since one directory can be spelled two ways and both end in the
 * same name; where the names agree and the paths do not, the label the atom
 * was made with is the better witness, and is kept. An atom with no recorded
 * root has only that label.
 */
export function projectOfCommitAtom(
  atom: { value: string; label?: string; commit?: { projectDir: string } },
  projectDir: string | null,
): string | undefined {
  const labelled = atom.label === undefined ? undefined : projectOfCommitLabel(atom.label, atom.value);
  const root = atom.commit?.projectDir ?? "";
  if (root === "" || projectDir === null) return labelled;
  if (root === projectDir) return undefined;
  const leaf = projectLeafOf(root);
  return leaf === projectLeafOf(projectDir) ? labelled : leaf;
}

/** How many files a hover lists before it starts counting instead. */
export const HOVER_FILE_LIMIT = 8;

/**
 * The house status letters ([D118]): green **N** (new — untracked or added),
 * yellow **M** (changed — modified, moved, renamed, copied, type-changed), red
 * **D** (deleted).
 *
 * Three letters, not git's seven. A roster is a glance, and the reader's
 * question at a glance is *did this file appear, change, or go away* — which
 * is exactly three answers. A rename is a file that changed; that it changed
 * its name rather than its lines is a fact for the row's own hover, not for
 * the column two characters wide.
 */
export type StatusMark = "N" | "M" | "D";

/** Status words — `git show`'s vocabulary, and the receipt parser's. */
const STATUS_WORD_MARK: Record<string, StatusMark> = {
  created: "N",
  added: "N",
  untracked: "N",
  modified: "M",
  renamed: "M",
  moved: "M",
  copied: "M",
  deleted: "D",
};

/**
 * The house letter for a file's status, from any vocabulary that arrives at
 * the door: a status word (`created`), a porcelain code (`??`, ` M`, `RM`), or
 * a single letter that is already a mark (`A`). Falls back to `M`, the status
 * a file most often has — an unknown code still means the file is in the
 * commit, and *changed* is the honest reading of that.
 *
 * This is the one place the mapping lives. Every surface that shows a changed
 * file — the Changes shade's rows, the `/commit` receipt, a commit hover, the
 * copy payload — asks here, so none of them can invent a fourth letter.
 */
export function statusMark(status: string): StatusMark {
  const trimmed = status.trim();
  // Porcelain's untracked pair, which is not a letter and not a word.
  if (trimmed.startsWith("?")) return "N";
  const word = STATUS_WORD_MARK[trimmed.toLowerCase()];
  if (word !== undefined) return word;
  // A porcelain code is one or two letters in an XY pair; the first letter
  // that is not a dot or a space is the change that happened.
  switch (trimmed.replace(/[.\s]/g, "").charAt(0).toUpperCase()) {
    case "A":
      return "N";
    case "D":
      return "D";
    default:
      return "M";
  }
}

/**
 * `+12 −3`, dropping a side that contributed nothing, and empty when the
 * file changed no lines at all (a binary, a pure rename). Uses the real
 * minus sign (U+2212) so the pair aligns under a tabular font.
 */
export function deltaCounts(added: number, removed: number): string {
  const parts: string[] = [];
  if (added > 0) parts.push(`+${added}`);
  if (removed > 0) parts.push(`−${removed}`);
  return parts.join(" ");
}

/** `3 files` / `1 file` — the count with its noun agreeing. */
export function fileCountLabel(count: number): string {
  return `${count} ${count === 1 ? "file" : "files"}`;
}

/** The ± totals across a roster. */
export function totalsOf(files: readonly CommitFileShape[]): {
  added: number;
  removed: number;
} {
  let added = 0;
  let removed = 0;
  for (const file of files) {
    added += file.added;
    removed += file.removed;
  }
  return { added, removed };
}

/**
 * `3 files changed, +40 −12` — the commit's shape in one line, and the
 * sentence every surface states it with. The tail is dropped when nothing
 * changed textually, leaving `3 files changed`.
 */
export function statLineFrom(count: number, added: number, removed: number): string {
  const counts = deltaCounts(added, removed);
  const head = `${fileCountLabel(count)} changed`;
  return counts === "" ? head : `${head}, ${counts}`;
}

/** {@link statLineFrom} over a roster, which carries its own totals. */
export function statLine(files: readonly CommitFileShape[]): string {
  const { added, removed } = totalsOf(files);
  return statLineFrom(files.length, added, removed);
}

/** One roster line's parts: `M  path/to/file  +12 −3`. */
export interface RosterEntry {
  path: string;
  mark: StatusMark;
  /** `+12 −3`, or empty when the file changed no lines — the text spelling,
   *  for a copy payload. A rendered surface uses the two numbers instead, so
   *  its counts come from the shared `DiffSummaryBadges` atom ([P27]). */
  counts: string;
  added: number;
  removed: number;
}

/**
 * The roster a glance shows: up to `limit` files, and how many were left
 * out. A hover is a glance, not a diff — so the list is capped, and a capped
 * list says how many it dropped rather than trailing off, so the reader
 * knows the shape of what they are not seeing.
 */
export function commitRoster(
  files: readonly CommitFileShape[],
  limit: number = HOVER_FILE_LIMIT,
): { entries: RosterEntry[]; hidden: number } {
  const entries = files.slice(0, limit).map((file) => ({
    path: file.path,
    mark: statusMark(file.status),
    counts: deltaCounts(file.added, file.removed),
    added: file.added,
    removed: file.removed,
  }));
  return { entries, hidden: Math.max(0, files.length - limit) };
}

/** How much of the clock a stamp states. */
export type CommitStampGrain =
  /** `12:51:25` — the time alone. */
  | "time"
  /** `2026-07-24` — the date alone. */
  | "date"
  /** `2026-07-24 12:51:25` — sortable date + time, the full row stamp. */
  | "datetime"
  /** `Friday, July 24, 2026 at 12:51:25 PM` — the expanded detail's stamp. */
  | "full";

/**
 * Format a strict-ISO commit date at one of three grains. Returns the input
 * verbatim when it doesn't parse (a truncated record still shows something),
 * and the empty string for empty input.
 */
export function formatCommitStamp(iso: string, grain: CommitStampGrain): string {
  if (iso.length === 0) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  if (grain === "full") {
    return d.toLocaleString(undefined, {
      weekday: "long",
      year: "numeric",
      month: "long",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
      second: "2-digit",
    });
  }
  const time = d.toLocaleTimeString(undefined, {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
  if (grain === "time") return time;
  const date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  return grain === "date" ? date : `${date} ${time}`;
}
