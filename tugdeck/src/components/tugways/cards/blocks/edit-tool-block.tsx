/**
 * `EditToolBlock` — Layer-2 wrapper for the Edit / MultiEdit tools.
 *
 * Composes `BlockChrome` (header / status / error band) around a
 * `DiffBlock` body kind. Per [Spec S03] / [Table T02] / [D05]:
 *
 *   - **Header:** file-pen icon + tool name + an atom-chip showing
 *     the file's basename as an inline `<TugAtomRef>` (a muted file
 *     glyph + basename in the header's code font, no box — the display
 *     form that replaced the boxed atom chip) + an inline `+N −M`
 *     change count computed from the diff. `MultiEdit` resolves
 *     to this wrapper through the `multiedit → edit` alias ([D16]);
 *     the header shows whatever name the wire carried, so a MultiEdit
 *     call reads as "MultiEdit" — honest over relabelled.
 *   - **Body:** `DiffBlock` composed `embedded={true}` — the wrapper
 *     chrome owns identity, so `DiffBlock`'s own path/stats header is
 *     suppressed and its fold / view-toggle affordances portal into
 *     the chrome's actions slot.
 *
 * Diff composition (`composeEditDiffData`):
 *
 *   - **Primary — `structuredPatch`.** Claude Code's Edit tool emits a
 *     `structured_result` carrying `structuredPatch: StructuredPatchHunk[]`
 *     (the `diff` package's hunk shape). It already reflects the full
 *     edit — a single replacement AND a `replace_all` that changed N
 *     occurrences are both just "every changed hunk across the file."
 *     `structuredPatchToHunks` converts it to `DiffHunk[]` and the body
 *     renders via `DiffData{source:"hunks"}` — synchronous, first-paint
 *     ready, no WASM. This supersedes the original step text's
 *     "`(old_string, new_string)` or full-file diff if `replace_all`"
 *     branch: `structuredPatch` is the full-file diff, uniformly.
 *   - **The input's own `diff`.** An engine that reports a change as a
 *     patch (Codex) sends the file's unified diff in `tool_use.input.diff`
 *     and no structured result. It is parsed to hunks, so the body, the
 *     change counts and the file ref's range all read as they do for a
 *     `structuredPatch`.
 *   - **Fallback — `two-text`.** When neither is present
 *     (drift / an older catalog / a partial structured event), the
 *     wrapper falls back to `DiffData{source:"two-text"}` built from
 *     `(oldString, newString)` — preferring the structured result's
 *     copies, with `tool_use.input` as the backstop. `DiffBlock`
 *     lazy-loads `tugdiff-wasm` for that source. In this degraded path
 *     a `replace_all` edit shows the representative single replacement
 *     (there is no full-file content to do better with); the change
 *     count is omitted because the counts aren't known wrapper-
 *     side until the body computes them.
 *
 * Streaming / error:
 *
 *   - `status === "streaming"` → header shows whatever input fragment
 *     has arrived; body is `null` (the header dot is the in-flight signal).
 *   - `status === "error"` → chrome paints the error stripe and the
 *     plain-text `tool_result.output` (the edit-failure message)
 *     renders inline; the body is dropped so the failure reads as the
 *     primary content (mirrors `ReadToolBlock`).
 *   - `status === "ready"` → steady-state render.
 *
 * Registration:
 *
 *   `session-assistant-renderer-dispatch.ts` imports this module and calls
 *   `registerToolBlock("edit", EditToolBlock)` from its own
 *   bottom-of-file initialization — the `multiedit` alias resolves
 *   there too. Routing registration through dispatch (rather than
 *   self-registering) keeps the import graph one-directional:
 *   dispatch → wrapper → chrome / body kind → types.
 *
 * Laws:
 *  - [L06] no React state for appearance; chrome owns DOM attributes;
 *    body composition is pure props derived via `useMemo`.
 *  - [L19] file pair (`.tsx` + `.css`), exported props interface,
 *    `data-slot="edit-tool-block"` (delegated via the chrome's
 *    `rootSlot`).
 *  - [L20] reuses the chrome's `--tugx-block-*` and the body's
 *    `--tugx-diff-*`; the change count's `+N −M` pair of measures renders
 *    monochrome, no add / remove tint (the
 *    house monochrome doctrine, [P27]). No new tokens.
 *
 * Decisions:
 *  - [D05] two-layer hybrid — `DiffBlock` owns diff rendering, the
 *    wrapper owns chrome and the tool-specific change-count summary.
 *  - [D16] `multiedit → edit` alias — one wrapper renders both tools.
 *
 * @module components/tugways/cards/blocks/edit-tool-block
 */

import "./edit-tool-block.css";

import React from "react";

import { DiffBlock } from "@/components/tugways/body-kinds/diff-block";
import {
  composeEditChangeCounts,
  composeEditDiffData,
  firstChangedLineRange,
  narrowEditInput,
  narrowEditStructured,
} from "@/lib/diff/edit-diff";

import { BlockChrome } from "../../blocks/block-chrome";
import { ToolHeaderFile } from "@/components/tugways/blocks/tool-header-detail";
import { TugAtomRef } from "../../tug-atom-ref";
import { toolHeaderThumbnail } from "./tool-header-thumbnail";
import type { ToolResultSummary } from "../../blocks/tool-result-summary";
import type { ToolBlockProps } from "../../blocks/types";

export {
  composeEditChangeCounts,
  composeEditDiffData,
  firstChangedLineRange,
  narrowEditInput,
  narrowEditStructured,
  structuredPatchToHunks,
  type EditPatchHunk,
  type EditStructuredResult,
  type EditToolInput,
} from "@/lib/diff/edit-diff";

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export const EditToolBlock: React.FC<ToolBlockProps> = ({
  toolUseId,
  toolName,
  input,
  structuredResult,
  textOutput,
  status,
  phase,
  caution,
}) => {
  const editInput = React.useMemo(() => narrowEditInput(input), [input]);
  const structured = React.useMemo(
    () => narrowEditStructured(structuredResult),
    [structuredResult],
  );
  const diffData = React.useMemo(
    () => composeEditDiffData(editInput, structured),
    [editInput, structured],
  );
  const changeCounts = React.useMemo(
    () => composeEditChangeCounts(diffData),
    [diffData],
  );

  const filePath = structured.filePath ?? editInput.file_path;
  // The first hunk's changed line(s) — clicking the file ref jumps to
  // and flashes exactly these lines (not the surrounding context).
  const firstHunkRange = React.useMemo(
    () => firstChangedLineRange(diffData),
    [diffData],
  );
  // Identity: the inline file ref. Meta: the `+N −M` change summary via the
  // shared diff-stat primitive ([D06]) — the bespoke two-span markup is
  // gone.
  const identity =
    filePath !== undefined && filePath.length > 0 ? (
      <ToolHeaderFile>
        <TugAtomRef
          entity={{ kind: "file", path: filePath, range: firstHunkRange }}
          data-slot="edit-tool-block-path"
          ellipsis="end"
        />
      </ToolHeaderFile>
    ) : undefined;
  // Errored edits carry the failure message in `textOutput` (e.g.
  // "old_string not found"). When errored, prefer the chrome's error
  // band — don't double-render through the body.
  // Body: streaming → none (header dot is the in-flight cue); error →
  // none (the chrome's error band is the primary content); ready → the
  // embedded DiffBlock when there is something to diff.
  let body: React.ReactNode;
  if (status === "streaming") {
    body = null;
  } else if (status === "error") {
    body = null;
  } else if (diffData !== undefined) {
    body = (
      <DiffBlock
        data={diffData}
        embedded
        className="edit-tool-block-diff"
        componentStatePreservationKey={`${toolUseId}-body`}
      />
    );
  } else {
    body = null;
  }

  // Collapsed-header one-line result ([P09]): the diff stat.
  const resultSummary: ToolResultSummary | undefined =
    changeCounts !== undefined
      ? { kind: "diff", added: changeCounts.added, removed: changeCounts.removed }
      : undefined;

  return (
    <BlockChrome
      rootSlot="edit-tool-block"
      toolName={toolName}
      identity={identity}
      headerAccessory={toolHeaderThumbnail(filePath, toolUseId, status)}
      resultSummary={resultSummary}
      status={status}
      phase={phase}
      caution={caution}
      notice={
        status === "error" && textOutput !== undefined && textOutput.length > 0
          ? { tone: "error", text: textOutput }
          : undefined
      }
    >
      {body}
    </BlockChrome>
  );
};
