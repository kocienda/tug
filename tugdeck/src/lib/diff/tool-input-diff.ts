/**
 * The diff a file tool's input describes, before the tool has run.
 *
 * A permission dialog shows what a call would do from its input alone, and
 * an `Edit` block draws from its input when the engine gives no structured
 * result. The input says it one of three ways:
 *
 *   - `diff` — a unified diff of the file, which an engine that reports a
 *     change as a patch sends. It is parsed here, so the hunks carry their
 *     line numbers and counts.
 *   - `old_string` / `new_string` — the text replaced and its replacement.
 *   - `content` — the whole text of a file a `Write` creates, drawn as every
 *     line added.
 *
 * @module lib/diff/tool-input-diff
 */

import { parseUnifiedDiffText } from "./parse-unified-diff";
import type { DiffData, DiffHunk } from "./types";

function stringField(input: unknown, key: string): string | undefined {
  if (input === null || typeof input !== "object") return undefined;
  const value = (input as Record<string, unknown>)[key];
  return typeof value === "string" ? value : undefined;
}

/** Every line of `text` as one hunk of added lines. Empty text has no hunk. */
export function addedTextHunks(text: string): DiffHunk[] {
  if (text.length === 0) return [];
  const lines = text.split("\n");
  // A final newline ends the last line; it does not start another.
  if (lines[lines.length - 1] === "") lines.pop();
  return [
    {
      before_start: 0,
      before_count: 0,
      after_start: 1,
      after_count: lines.length,
      header: "",
      lines: lines.map((content, n) => ({
        kind: "add" as const,
        content,
        before_lineno: null,
        after_lineno: n + 1,
      })),
    },
  ];
}

/**
 * What `toolName` called with `input` would do to its file, as a diff to
 * draw. `undefined` when the tool is not a file change or its input says
 * nothing that can be drawn.
 */
export function toolInputDiffData(
  toolName: string,
  input: unknown,
): DiffData | undefined {
  const filePath = stringField(input, "file_path");
  const lower = toolName.toLowerCase();
  if (lower === "write") {
    const content = stringField(input, "content");
    if (content === undefined) return undefined;
    return { source: "hunks", hunks: addedTextHunks(content), filePath };
  }
  if (lower !== "edit" && lower !== "multiedit") return undefined;
  const diff = stringField(input, "diff");
  if (diff !== undefined) {
    return { source: "hunks", hunks: parseUnifiedDiffText(diff), filePath };
  }
  const before = stringField(input, "old_string");
  const after = stringField(input, "new_string");
  if (before !== undefined && after !== undefined) {
    return { source: "two-text", before, after, filePath };
  }
  return undefined;
}
