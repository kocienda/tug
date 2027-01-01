/**
 * `SavePluginToolBlock` — Layer-2 wrapper for the `SavePlugin` tool.
 *
 * `SavePlugin` (Claude Code 2.1.353) uploads a plugin folder on this
 * machine to My Uploads on the user's own claude.ai account, replacing
 * the plugin of the same name there. The tool lists the folder's files,
 * shows the user what goes, and asks once; nothing is sent before a yes,
 * in any permission mode. Its input is the folder (`path`), an optional
 * `description` for a manifest it writes when the folder has none, and
 * a `question` the tool fills in itself: the plugin's name and version,
 * whether it is new or replaces one, the organization, and the count and
 * size of what is sent. The result is a few lines saying where the
 * plugin stands.
 *
 * Composition (Spec S03, [#bk-conformance]):
 *  - `BlockChrome` owns the frame: the tool name `SavePlugin`, the
 *    status stripe, the inline `SessionCautionBadge`, and the error band.
 *  - **Header** — the args slot carries the folder `path`.
 *  - **Body** — `plugin:` (name and version), `mode:`, `organization:`
 *    and `sends:` rows when the tool filled its question, a
 *    `description:` row when the model passed one, and the result as a
 *    tailed `BlockPre`. The file list itself is not expanded: it is the
 *    question's reading, not the transcript's.
 *  - **Chrome-level fold + copy** — collapsed by default. Copy
 *    collects the result.
 *
 * Streaming / error (Spec S03):
 *  - `status === "streaming"` → body is `null`.
 *  - `status === "error"` → chrome paints the error band; body
 *    still renders the input rows.
 *  - `status === "ready"` → header + body.
 *
 * Laws:
 *  - [L06] no React state for appearance.
 *  - [L19] `data-slot="save-plugin-tool-block"`. No paired `.css`.
 *  - [L20] no new tokens.
 *
 * Decisions:
 *  - [D05] two-layer hybrid.
 *  - [D101] visibility policy — `saveplugin` is bespoke.
 *
 * @module components/tugways/cards/blocks/save-plugin-tool-block
 */

import React from "react";

import { ToolHeaderDetail } from "../../blocks/tool-header-detail";

import {
  BlockBody,
  BlockPre,
} from "../../blocks/block-bits";
import { TugKeyValueRow } from "@/components/tugways/tug-key-value-row";
import { BlockChrome } from "../../blocks/block-chrome";
import type { ToolBlockProps } from "../../blocks/types";
import { formatBytes } from "@/lib/transfer-rate";

// ---------------------------------------------------------------------------
// Wire-shape narrowing
// ---------------------------------------------------------------------------

/** `SavePlugin` tool input (from `tool_use.input`), the fields the rows read. */
export interface SavePluginInput {
  path?: string;
  description?: string;
  pluginName?: string;
  pluginVersion?: string;
  /** `new` or `replace`: whether a plugin of this name is replaced. */
  mode?: string;
  organization?: string;
  sendsFiles?: number;
  sendsBytes?: number;
}

function optionalString(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function optionalCount(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? value
    : undefined;
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

/**
 * Narrow the wrapper-side `unknown` input to `SavePluginInput`.
 * Defensive: a non-object input yields an empty shape; mistyped fields
 * are dropped; the organization reads its name, else its id.
 */
export function narrowSavePluginInput(value: unknown): SavePluginInput {
  const v = record(value);
  if (v === undefined) return {};
  const question = record(v.question);
  const plugin = record(question?.plugin);
  const organization = record(question?.organization);
  const sends = record(question?.sends);
  return {
    path: optionalString(v.path),
    description: optionalString(v.description),
    pluginName: optionalString(plugin?.name),
    pluginVersion: optionalString(plugin?.version),
    mode: optionalString(question?.mode),
    organization:
      optionalString(organization?.name) ?? optionalString(organization?.id),
    sendsFiles: optionalCount(sends?.files),
    sendsBytes: optionalCount(sends?.bytes),
  };
}

// ---------------------------------------------------------------------------
// Row composition
// ---------------------------------------------------------------------------

/** `name 0.1.0` when both are known, the name alone otherwise. */
export function composeSavePluginPlugin(
  input: SavePluginInput,
): string | undefined {
  if (input.pluginName === undefined) return undefined;
  return input.pluginVersion === undefined
    ? input.pluginName
    : `${input.pluginName} ${input.pluginVersion}`;
}

/** `12 files, 48.3 kB` — the count and size of what is sent. */
export function composeSavePluginSends(
  input: SavePluginInput,
): string | undefined {
  if (input.sendsFiles === undefined) return undefined;
  const files = `${input.sendsFiles} ${input.sendsFiles === 1 ? "file" : "files"}`;
  return input.sendsBytes === undefined
    ? files
    : `${files}, ${formatBytes(input.sendsBytes)}`;
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export const SavePluginToolBlock: React.FC<ToolBlockProps> = ({
  input,
  textOutput,
  status,
  phase,
  caution,
}) => {
  const saveInput = React.useMemo(() => narrowSavePluginInput(input), [input]);

  const argsSummary =
    saveInput.path !== undefined ? (
      <ToolHeaderDetail data-slot="save-plugin-tool-block-target" tooltip={saveInput.path}>
        {saveInput.path}
      </ToolHeaderDetail>
    ) : undefined;

  const body =
    status === "streaming"
      ? null
      : renderSavePluginBody({ input: saveInput, textOutput });

  const copyText =
    textOutput !== undefined && textOutput.length > 0 ? textOutput : undefined;

  return (
    <BlockChrome
      rootSlot="save-plugin-tool-block"
      toolName="SavePlugin"
      argsSummary={argsSummary}
      flowTrailing
      status={status}
      phase={phase}
      caution={caution}
      notice={
        status === "error" && textOutput !== undefined && textOutput.length > 0
          ? { tone: "error", text: textOutput }
          : undefined
      }
      copyText={copyText}
    >
      {body}
    </BlockChrome>
  );
};

interface RenderBodyArgs {
  input: SavePluginInput;
  textOutput: string | undefined;
}

function renderSavePluginBody({
  input,
  textOutput,
}: RenderBodyArgs): React.ReactNode {
  const plugin = composeSavePluginPlugin(input);
  const sends = composeSavePluginSends(input);
  const hasResult = textOutput !== undefined && textOutput.length > 0;
  const rows: Array<readonly [label: string, value: string]> = [];
  if (plugin !== undefined) rows.push(["plugin", plugin]);
  if (input.mode !== undefined) rows.push(["mode", input.mode]);
  if (input.organization !== undefined) {
    rows.push(["organization", input.organization]);
  }
  if (sends !== undefined) rows.push(["sends", sends]);
  if (rows.length === 0 && input.description === undefined && !hasResult) {
    return null;
  }
  return (
    <BlockBody>
      {rows.map(([label, value]) => (
        <TugKeyValueRow key={label} label={label}>
          <code data-type-role="literal">{value}</code>
        </TugKeyValueRow>
      ))}
      {input.description !== undefined ? (
        <TugKeyValueRow label="description">{input.description}</TugKeyValueRow>
      ) : null}
      {hasResult ? (
        <TugKeyValueRow label="result" layout="stacked">
          <BlockPre>{textOutput}</BlockPre>
        </TugKeyValueRow>
      ) : null}
    </BlockBody>
  );
}
