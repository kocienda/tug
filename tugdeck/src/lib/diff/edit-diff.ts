/**
 * edit-diff — the diff an edit call made, from its input and its result.
 *
 * The edit block draws it, and a grouped row's head sums its counts.
 *
 * Pure.
 *
 * @module lib/diff/edit-diff
 */

import {
  countDiffStats,
  type DiffData,
  type DiffHunk,
  type DiffLine,
} from "@/lib/diff/types";
import { parseUnifiedDiffText } from "@/lib/diff/parse-unified-diff";

/** 1-based inclusive lines of a file as a change left it. */
export interface LineRange {
  startLine: number;
  endLine: number;
}

/**
 * Edit tool input — the wire fields under `tool_use.input`. `Edit` and
 * `MultiEdit` share this shape closely enough that one narrowing
 * serves both: `MultiEdit` carries an `edits[]` array rather than a
 * single `old_string` / `new_string`, but its `structured_result`
 * still emits a unified `structuredPatch`, which is the wrapper's
 * canonical source — so the per-edit input fields are only the
 * fallback's backstop.
 */
export interface EditToolInput {
  file_path?: string;
  old_string?: string;
  new_string?: string;
  replace_all?: boolean;
  /** The file's unified diff, from an engine that reports a change as a patch. */
  diff?: string;
}

/**
 * One hunk of the `diff` package's `structuredPatch` — the shape
 * Claude Code's Edit `structured_result` carries. `lines` are the raw
 * hunk lines, each prefixed with `" "` (context) / `"+"` (add) /
 * `"-"` (remove); a `"\"`-prefixed line is the "No newline at end of
 * file" sentinel (patch metadata, not content).
 */
export interface EditPatchHunk {
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
  lines: string[];
}

/**
 * Edit tool structured result — the wire shape under
 * `tool_use_structured.structured_result`. Every field is optional and
 * defensively narrowed: the wrapper degrades gracefully when a
 * partial / drifted event arrives. `structuredPatch` is the canonical
 * diff source; `oldString` / `newString` feed the fallback.
 */
export interface EditStructuredResult {
  filePath?: string;
  oldString?: string;
  newString?: string;
  structuredPatch?: EditPatchHunk[];
}

/** Narrow the wrapper-side `unknown` input to {@link EditToolInput}. */
export function narrowEditInput(value: unknown): EditToolInput {
  if (value === null || typeof value !== "object") return {};
  const v = value as Record<string, unknown>;
  return {
    file_path: typeof v.file_path === "string" ? v.file_path : undefined,
    old_string: typeof v.old_string === "string" ? v.old_string : undefined,
    new_string: typeof v.new_string === "string" ? v.new_string : undefined,
    replace_all:
      typeof v.replace_all === "boolean" ? v.replace_all : undefined,
    diff: typeof v.diff === "string" ? v.diff : undefined,
  };
}

/**
 * Narrow one raw `structuredPatch` entry. Returns `null` when any of
 * the four numeric counters is missing or `lines` is not an array —
 * a malformed hunk is dropped rather than rendered half-formed.
 */
function narrowPatchHunk(value: unknown): EditPatchHunk | null {
  if (value === null || typeof value !== "object") return null;
  const v = value as Record<string, unknown>;
  if (
    typeof v.oldStart !== "number" ||
    typeof v.oldLines !== "number" ||
    typeof v.newStart !== "number" ||
    typeof v.newLines !== "number" ||
    !Array.isArray(v.lines)
  ) {
    return null;
  }
  return {
    oldStart: v.oldStart,
    oldLines: v.oldLines,
    newStart: v.newStart,
    newLines: v.newLines,
    lines: v.lines.filter((l): l is string => typeof l === "string"),
  };
}

/** Narrow the wrapper-side `unknown` structured result. */
export function narrowEditStructured(value: unknown): EditStructuredResult {
  if (value === null || typeof value !== "object") return {};
  const v = value as Record<string, unknown>;
  const rawPatch = v.structuredPatch;
  const structuredPatch = Array.isArray(rawPatch)
    ? rawPatch
        .map(narrowPatchHunk)
        .filter((h): h is EditPatchHunk => h !== null)
    : undefined;
  return {
    filePath: typeof v.filePath === "string" ? v.filePath : undefined,
    oldString: typeof v.oldString === "string" ? v.oldString : undefined,
    newString: typeof v.newString === "string" ? v.newString : undefined,
    structuredPatch:
      structuredPatch !== undefined && structuredPatch.length > 0
        ? structuredPatch
        : undefined,
  };
}

/**
 * Convert the `diff` package's `structuredPatch` hunks to the
 * `DiffHunk[]` shape `DiffBlock` consumes. Walks each hunk's prefixed
 * `lines`, classifying by the leading marker and advancing the
 * per-side 1-based line counters:
 *
 *   - `" "` (or any unrecognized prefix — defensive) → `context`,
 *     both counters advance.
 *   - `"+"` → `add`, `before_lineno` is `null`, `after` advances.
 *   - `"-"` → `remove`, `after_lineno` is `null`, `before` advances.
 *   - `"\"` → the "No newline at end of file" sentinel; skipped — it
 *     is patch metadata, never a `DiffLine`.
 *
 * `structuredPatch` carries no trailing `@@` header text, so
 * `header` is `""`.
 */
export function structuredPatchToHunks(
  patch: readonly EditPatchHunk[],
): DiffHunk[] {
  return patch.map((h) => {
    const lines: DiffLine[] = [];
    let beforeLine = h.oldStart;
    let afterLine = h.newStart;
    for (const raw of h.lines) {
      const marker = raw.charAt(0);
      if (marker === "\\") continue;
      const content = raw.slice(1);
      if (marker === "+") {
        lines.push({
          kind: "add",
          content,
          before_lineno: null,
          after_lineno: afterLine,
        });
        afterLine += 1;
      } else if (marker === "-") {
        lines.push({
          kind: "remove",
          content,
          before_lineno: beforeLine,
          after_lineno: null,
        });
        beforeLine += 1;
      } else {
        lines.push({
          kind: "context",
          content,
          before_lineno: beforeLine,
          after_lineno: afterLine,
        });
        beforeLine += 1;
        afterLine += 1;
      }
    }
    return {
      before_start: h.oldStart,
      before_count: h.oldLines,
      after_start: h.newStart,
      after_count: h.newLines,
      header: "",
      lines,
    };
  });
}

/**
 * Compose the `DiffData` payload `DiffBlock` renders. `structuredPatch`
 * is the canonical source — it reflects both single edits and
 * `replace_all` uniformly, renders synchronously, and needs no WASM.
 * An input that carries the file's unified diff is drawn from it. The
 * `two-text` fallback covers the case where neither is present.
 * Returns `undefined` when there is nothing to diff (the wrapper then
 * drops the body).
 */
export function composeEditDiffData(
  input: EditToolInput,
  structured: EditStructuredResult,
): DiffData | undefined {
  const rawPath = structured.filePath ?? input.file_path ?? "";
  const filePath = rawPath === "" ? undefined : rawPath;

  if (
    structured.structuredPatch !== undefined &&
    structured.structuredPatch.length > 0
  ) {
    return {
      source: "hunks",
      hunks: structuredPatchToHunks(structured.structuredPatch),
      filePath,
    };
  }

  if (input.diff !== undefined) {
    return {
      source: "hunks",
      hunks: parseUnifiedDiffText(input.diff),
      filePath,
    };
  }

  const before = structured.oldString ?? input.old_string;
  const after = structured.newString ?? input.new_string;
  if (before !== undefined && after !== undefined) {
    return { source: "two-text", before, after, filePath };
  }

  return undefined;
}

/**
 * Total add / remove counts for the header badge. Only the `hunks`
 * source carries counts the wrapper can read directly; the `two-text`
 * fallback computes its diff inside `DiffBlock` and reports nothing
 * back, so this returns `undefined` there and the badge is omitted.
 */
export function composeEditChangeCounts(
  data: DiffData | undefined,
): { added: number; removed: number } | undefined {
  if (data === undefined || data.source !== "hunks") return undefined;
  return countDiffStats(data.hunks);
}

/**
 * The 1-based inclusive line range of the first hunk's *changed* lines
 * in the after file — the tight span of its `add` lines, NOT the whole
 * hunk (context included). Clicking the file ref flashes exactly these
 * lines. A pure deletion (no add lines) flashes the line where content
 * was removed. Only the `hunks` source carries line numbers.
 */
export function firstChangedLineRange(data: DiffData | undefined): LineRange | undefined {
  if (data === undefined || data.source !== "hunks") return undefined;
  const first = data.hunks[0];
  if (first === undefined) return undefined;
  let min = Infinity;
  let max = -Infinity;
  for (const line of first.lines) {
    if (line.kind === "add" && line.after_lineno !== null) {
      if (line.after_lineno < min) min = line.after_lineno;
      if (line.after_lineno > max) max = line.after_lineno;
    }
  }
  if (min === Infinity) {
    // Pure deletion — no after-file lines changed; flash where the
    // removed content sat (the hunk's after-side start).
    return { startLine: first.after_start, endLine: first.after_start };
  }
  return { startLine: min, endLine: max };
}

/** A file's header in a unified diff, up to its first hunk. */
const FILE_HEADER = /^--- .*\r?\n\+\+\+ (?:b\/)?([^\t\r\n]+).*\r?\n(?=@@ )/gm;

/**
 * Where each file of the unified diffs a command printed was first changed, in
 * the order printed. `tugtool file edit` prints one above its receipt. A file
 * the diff creates is left out: every line of it is new, so no place is.
 */
export function printedChanges(output: string): { path: string; range: LineRange }[] {
  const headers = [...output.matchAll(FILE_HEADER)];
  return headers.flatMap((header, at) => {
    const [first] = parseUnifiedDiffText(output.slice(header.index + header[0].length, headers[at + 1]?.index));
    if (first === undefined || first.before_count === 0) return [];
    // A lone hunk may run on into whatever was printed after the diff.
    let before = 0;
    let after = 0;
    const lines = first.lines.filter((line) => {
      if (before >= first.before_count && after >= first.after_count) return false;
      if (line.kind !== "add") before += 1;
      if (line.kind !== "remove") after += 1;
      return true;
    });
    const range = firstChangedLineRange({ source: "hunks", hunks: [{ ...first, lines }] });
    return range === undefined ? [] : [{ path: header[1], range }];
  });
}
