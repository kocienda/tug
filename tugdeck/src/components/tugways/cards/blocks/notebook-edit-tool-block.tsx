/**
 * `NotebookEditToolBlock` — Layer-2 wrapper for the `NotebookEdit` tool.
 *
 * `NotebookEdit` mutates a single cell in a Jupyter notebook. It
 * supports three `edit_mode` variants: `replace` (default — overwrite
 * the cell's source), `insert` (add a new cell after the target), and
 * `delete` (remove the cell). The user's reading attention anchors
 * on three things: (a) *which notebook + cell* was touched, (b) *what
 * kind of edit*, and (c) for `replace`, *what changed*.
 *
 * Composition (per [Spec S03] / [Table T02] / [#bk-conformance]):
 *
 *  - **Header** — a `Notebook` icon + tool name + an atom-chip showing
 *    the notebook's basename as an inline `<TugAtomRef>` (a muted
 *    notebook glyph + basename in the header's code font, no box — the
 *    display form that replaced the boxed atom chip) + a `· cell {cellId}`
 *    segment when a cell id is known + a small `edit_mode` chip
 *    (`replace` / `insert` / `delete`) and a `cell_type` chip (`code`
 *    / `markdown`) when present.
 *
 *  - **Body** — for `replace`, embedded `DiffBlock` over the cell's
 *    before / after source (the `two-text` source per [Q01]'s generic
 *    v1: `DiffBlock` lazy-loads `tugdiff-wasm` for the diff compute).
 *    For `insert`, embedded `FileBlock` over the new cell source.
 *    For `delete`, no body at all — the header's edit mode
 *    ("delete") and success dot report the outcome ([D02]). For all
 *    three, a partial structured event (or no structured event at all)
 *    renders an empty body; the chrome's header chips still surface the
 *    per-cell context.
 *
 * Streaming / error ([Spec S03]):
 *
 *  - `status === "streaming"` → header still shows whatever input
 *    fragment has arrived; body is `null` (the header dot is the in-flight signal).
 *  - `status === "error"` → chrome paints the error band from the
 *    plain-text `tool_result.output`; body is dropped so the failure
 *    reads as the primary content.
 *  - `status === "ready"` → steady-state render.
 *
 * Wire shape (`input` and `structuredResult`):
 *
 *  - `input`: `{ notebook_path: string, new_source: string, cell_id?,
 *    cell_type?, edit_mode? }`. The notebook path is required; the
 *    other fields are optional.
 *  - `structuredResult`: `{ notebookPath?, cellId?, cellType?,
 *    editMode?, oldSource?, newSource? }`. `oldSource` is what makes
 *    the `replace` diff possible — it's the pre-edit cell source.
 *    Defensively narrowed.
 *
 * Laws:
 *  - [L06] no React state for appearance.
 *  - [L19] file pair (`.tsx` + `.css`),
 *    `data-slot="notebook-edit-tool-block"` (delegated to chrome via
 *    `rootSlot`).
 *  - [L20] reuses the chrome's `--tugx-block-*`, `DiffBlock`'s
 *    `--tugx-diff-*`, `FileBlock`'s `--tugx-file-*`; the mode and the
 *    cell type are the header's measures.
 *
 * Decisions:
 *  - [D05] two-layer hybrid — body kinds own diff / file render; the
 *    wrapper owns chrome + the per-cell context.
 *  - [Q01] generic `DiffBlock` v1 — no notebook-specific diff styling
 *    today; the `two-text` source handles `replace` by computing the
 *    cell-source diff via `tugdiff-wasm`.
 *  - [D101] visibility policy — `notebookedit` moves from
 *    `default-intent` to bespoke in this change; the policy entry is
 *    removed in the same commit.
 *
 * @module components/tugways/cards/blocks/notebook-edit-tool-block
 */

import "./notebook-edit-tool-block.css";

import React from "react";
import { NotebookPen } from "lucide-react";

import { DiffBlock } from "@/components/tugways/body-kinds/diff-block";
import { FileBlock } from "@/components/tugways/body-kinds/file-block";

import { BlockChrome } from "../../blocks/block-chrome";
import { ToolHeaderFile } from "@/components/tugways/blocks/tool-header-detail";
import { TugAtomRef } from "../../tug-atom-ref";
import { toolHeaderThumbnail } from "./tool-header-thumbnail";
import type { ToolResultSummary } from "../../blocks/tool-result-summary";
import type { ToolBlockProps } from "../../blocks/types";

// ---------------------------------------------------------------------------
// Wire-shape narrowings
// ---------------------------------------------------------------------------

export type NotebookEditMode = "replace" | "insert" | "delete";
export type NotebookCellType = "code" | "markdown";

const KNOWN_EDIT_MODES: ReadonlySet<string> = new Set([
  "replace",
  "insert",
  "delete",
]);

const KNOWN_CELL_TYPES: ReadonlySet<string> = new Set(["code", "markdown"]);

/** `NotebookEdit` tool input — the wire fields under `tool_use.input`. */
export interface NotebookEditInput {
  notebook_path?: string;
  new_source?: string;
  cell_id?: string;
  cell_type?: NotebookCellType;
  edit_mode?: NotebookEditMode;
}

/**
 * `NotebookEdit` tool structured result — the wire shape under
 * `tool_use_structured.structured_result`. Every field is optional
 * and defensively narrowed: a partial / drifted event degrades
 * gracefully. `oldSource` is the pre-edit cell content that makes
 * the `replace` diff possible.
 */
export interface NotebookEditStructured {
  notebookPath?: string;
  cellId?: string;
  cellType?: NotebookCellType;
  editMode?: NotebookEditMode;
  oldSource?: string;
  newSource?: string;
}

function narrowEditMode(value: unknown): NotebookEditMode | undefined {
  if (typeof value !== "string") return undefined;
  return KNOWN_EDIT_MODES.has(value)
    ? (value as NotebookEditMode)
    : undefined;
}

function narrowCellType(value: unknown): NotebookCellType | undefined {
  if (typeof value !== "string") return undefined;
  return KNOWN_CELL_TYPES.has(value)
    ? (value as NotebookCellType)
    : undefined;
}

/** Narrow the wrapper-side `unknown` input to {@link NotebookEditInput}. */
export function narrowNotebookEditInput(value: unknown): NotebookEditInput {
  if (value === null || typeof value !== "object") return {};
  const v = value as Record<string, unknown>;
  return {
    notebook_path:
      typeof v.notebook_path === "string" ? v.notebook_path : undefined,
    new_source:
      typeof v.new_source === "string" ? v.new_source : undefined,
    cell_id: typeof v.cell_id === "string" ? v.cell_id : undefined,
    cell_type: narrowCellType(v.cell_type),
    edit_mode: narrowEditMode(v.edit_mode),
  };
}

/** Narrow the wrapper-side `unknown` structured result. */
export function narrowNotebookEditStructured(
  value: unknown,
): NotebookEditStructured {
  if (value === null || typeof value !== "object") return {};
  const v = value as Record<string, unknown>;
  return {
    notebookPath:
      typeof v.notebookPath === "string" ? v.notebookPath : undefined,
    cellId: typeof v.cellId === "string" ? v.cellId : undefined,
    cellType: narrowCellType(v.cellType),
    editMode: narrowEditMode(v.editMode),
    oldSource: typeof v.oldSource === "string" ? v.oldSource : undefined,
    newSource: typeof v.newSource === "string" ? v.newSource : undefined,
  };
}

/**
 * Resolve the edit mode the wrapper renders against. Prefers the
 * structured result, falls back to the input, defaults to `replace`
 * (the default on the wire). Pure and exported for tests.
 */
export function resolveNotebookEditMode(
  input: NotebookEditInput,
  structured: NotebookEditStructured,
): NotebookEditMode {
  return structured.editMode ?? input.edit_mode ?? "replace";
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export const NotebookEditToolBlock: React.FC<ToolBlockProps> = ({
  toolUseId,
  toolName,
  input,
  structuredResult,
  textOutput,
  status,
  phase,
  caution,
}) => {
  const editInput = React.useMemo(
    () => narrowNotebookEditInput(input),
    [input],
  );
  const structured = React.useMemo(
    () => narrowNotebookEditStructured(structuredResult),
    [structuredResult],
  );
  const editMode = React.useMemo(
    () => resolveNotebookEditMode(editInput, structured),
    [editInput, structured],
  );
  const notebookPath = structured.notebookPath ?? editInput.notebook_path;
  const newSource = structured.newSource ?? editInput.new_source;
  const oldSource = structured.oldSource;

  // Identity: the inline notebook ref (a notebook glyph instead of the
  // generic file glyph). The trailing result summary (edit mode) is
  // computed above as `resultSummary`.
  const identity =
    notebookPath !== undefined && notebookPath.length > 0 ? (
      <ToolHeaderFile>
        <TugAtomRef
          entity={{ kind: "file", path: notebookPath }}
          icon={<NotebookPen />}
          data-slot="notebook-edit-tool-block-path"
          ellipsis="end"
        />
      </ToolHeaderFile>
    ) : undefined;
  // Trailing info: the edit mode as a quiet one-line summary (plain text,
  // same style as every other tool). Cell id / cell type live in the body.
  const resultSummary: ToolResultSummary | undefined =
    editMode !== undefined ? { kind: "text", text: editMode } : undefined;

  let body: React.ReactNode;
  if (status === "streaming") {
    body = null;
  } else if (status === "error") {
    body = null;
  } else if (editMode === "delete") {
    // Delete has no source to display. The header's edit mode
    // ("delete") names the operation and the success dot confirms it
    // happened ([D02]), so the body stays empty — no redundant
    // "status: deleted" confirmation row.
    body = null;
  } else if (editMode === "replace") {
    // Replace renders a `two-text` diff between the pre-edit and
    // post-edit cell source. `DiffBlock` lazy-loads `tugdiff-wasm`
    // and computes the hunks once it's ready ([D10]).
    if (oldSource !== undefined && newSource !== undefined) {
      body = (
        <DiffBlock
          data={{
            source: "two-text",
            before: oldSource,
            after: newSource,
            filePath: notebookPath,
          }}
          embedded
          className="notebook-edit-tool-block-diff"
          componentStatePreservationKey={`${toolUseId}-body`}
        />
      );
    } else if (newSource !== undefined) {
      // No `oldSource` — show the post-edit source as a FileBlock so
      // the user still sees what landed in the cell. Degraded path
      // (drift or an older catalog without the pre-edit echo).
      body = (
        <FileBlock
          data={{ filePath: notebookPath ?? "", content: newSource }}
          embedded
          className="notebook-edit-tool-block-file"
          componentStatePreservationKey={`${toolUseId}-body`}
        />
      );
    } else {
      body = null;
    }
  } else {
    // insert — render the new cell source as a FileBlock.
    if (newSource !== undefined) {
      body = (
        <FileBlock
          data={{ filePath: notebookPath ?? "", content: newSource }}
          embedded
          className="notebook-edit-tool-block-file"
          componentStatePreservationKey={`${toolUseId}-body`}
        />
      );
    } else {
      body = null;
    }
  }

  return (
    <BlockChrome
      rootSlot="notebook-edit-tool-block"
      toolName={toolName}
      identity={identity}
      headerAccessory={toolHeaderThumbnail(notebookPath, toolUseId, status)}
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
