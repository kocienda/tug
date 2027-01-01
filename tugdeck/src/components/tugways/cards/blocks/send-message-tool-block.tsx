/**
 * `SendMessageToolBlock` — Layer-2 wrapper for the `SendMessage` tool.
 *
 * `SendMessage` is the assistant writing to another agent: a
 * background subagent it spawned (continuing it from its transcript),
 * a teammate, `main`, or another Claude session on this machine or
 * elsewhere. It is the second round of an `Agent` call — the launch
 * renders through `TaskToolBlock`, and without this wrapper the
 * instruction the model sent in between would be an `unknown tool`
 * caution over a JSON tree, followed by a completion notification
 * arriving from nowhere. The call carries content the user reads:
 * the recipient, the message, and a `summary` the harness asks the
 * model to write *for this transcript row*.
 *
 * Input shape (`ToolSearch select:SendMessage`, v2.1.311):
 * `{ to, message, summary?, notify_when_idle? }`. The result is a
 * short delivery text — "Message sent", a cross-session delivery
 * notice, or an error naming the recipient that did not resolve.
 *
 * Composition (Spec S03, [#bk-conformance]):
 *  - `BlockChrome` owns the frame: the tool name, the status stripe,
 *    the inline `SessionCautionBadge` (when the dispatch flagged
 *    drift), and the error band.
 *  - **Header** — the recipient as a `<code>` plus the row's label
 *    beside it: the `summary` when the model wrote one, else the
 *    first line of the message (the recipient's own preview rule).
 *    Mirrors the `Agent` header's type-plus-description reading.
 *  - **Body** — `to:` row + `summary:` row when present + `message:`
 *    (stacked `BlockPre`) + `notify when idle:` when set + the
 *    delivery result (stacked `BlockPre`).
 *  - **Chrome-level fold + copy** — collapsed by default per
 *    `tool-collapse-defaults` (the header carries the recipient and
 *    the summary, which is what the user scans). Copy collects the
 *    message text.
 *
 * A restarted run ([B04]): a `SendMessage` to a background agent that
 * had finished restarts it, and claude starts the new run under this
 * call's id. The block then draws that run as the `Agent` block draws a
 * launched one: `useAgentRun` reads the run's JOBS row and its calls,
 * keyed by this call's `toolUseId`, and the embedded
 * `AgentTranscriptBlock` draws them as they arrive and then the run's
 * final report, beneath the message rows; the header carries the
 * call count. The block mounts collapsed, as every `SendMessage`
 * does, before its answer says whether it restarted anything, so it
 * opens itself once when its run first appears in this mount; a reload
 * mounts it open through `collapseDefaultForMessage`, which reads the
 * call's `resumedAgentId` echo. A `SendMessage` that restarts nothing
 * has no run and stays the plain block.
 *
 * Streaming / error (Spec S03):
 *  - `status === "streaming"` → body is `null` (the header dot is the in-flight signal).
 *  - `status === "error"` → chrome paints the error band; body
 *    still renders the input rows.
 *  - `status === "ready"` → header + body.
 *
 * Laws:
 *  - [L02] the run's JOBS row enters through `useAgentRun`'s
 *    `useSyncExternalStore` read.
 *  - [L06] no React state for appearance; the one open-on-run is the
 *    collapse handle's own body mount, not a style.
 *  - [L19] `data-slot="send-message-tool-block"`. The paired `.css`
 *    file carries only the header's two-part args layout.
 *  - [L20] reuses the chrome's `--tugx-block-*` and the body-bits'
 *    shared layout values; introduces no new tokens.
 *
 * Decisions:
 *  - [D05] two-layer hybrid.
 *  - [D101] visibility policy — `sendmessage` is bespoke; it never
 *    appears in `TOOL_VISIBILITY_POLICY`.
 *
 * @module components/tugways/cards/blocks/send-message-tool-block
 */

import "./send-message-tool-block.css";

import React from "react";

import { TugTooltip } from "@/components/tugways/tug-tooltip";
import {
  AgentTranscriptBlock,
  type AgentTranscriptData,
} from "@/components/tugways/body-kinds/agent-transcript-block";
import { ToolBlockCollapseContext } from "@/components/tugways/blocks/collapse-context";
import type { JobItem } from "@/lib/code-session-store/select-jobs";

import {
  BlockBody,
  BlockPre,
} from "../../blocks/block-bits";
import { TugKeyValueRow } from "@/components/tugways/tug-key-value-row";
import { BlockChrome } from "../../blocks/block-chrome";
import type { ToolResultSummary } from "../../blocks/tool-result-summary";
import type { ToolBlockProps } from "../../blocks/types";
import { useAgentRun, type AgentToolInput } from "./task-tool-block";

// ---------------------------------------------------------------------------
// Wire-shape narrowing
// ---------------------------------------------------------------------------

/** `SendMessage` tool input (from `tool_use.input`). */
export interface SendMessageInput {
  /** Recipient — an agent name, `main`, a `name [ref]`, or a raw agentId. */
  to?: string;
  /** Plain-text message body. */
  message?: string;
  /** 5–10 word label the model wrote for this transcript row. */
  summary?: string;
  /** One-shot idle subscription on a session on this machine. */
  notify_when_idle?: boolean;
}

/**
 * Narrow the wrapper-side `unknown` input to `SendMessageInput`.
 * Defensive: returns `{}` for non-object inputs, drops mistyped
 * fields silently, and treats an empty string as absent so the
 * header never paints an empty `<code>`.
 */
export function narrowSendMessageInput(value: unknown): SendMessageInput {
  if (value === null || typeof value !== "object") return {};
  const v = value as Record<string, unknown>;
  const str = (field: unknown): string | undefined =>
    typeof field === "string" && field.length > 0 ? field : undefined;
  return {
    to: str(v.to),
    message: str(v.message),
    summary: str(v.summary),
    notify_when_idle:
      typeof v.notify_when_idle === "boolean" ? v.notify_when_idle : undefined,
  };
}

// ---------------------------------------------------------------------------
// Header composition
// ---------------------------------------------------------------------------

/**
 * The header's label beside the recipient: the `summary` when the
 * model wrote one, else the first non-empty line of the message —
 * the same line the recipient's human sees as a preview. `undefined`
 * when neither exists (a pure idle subscription carries no message).
 */
export function composeSendMessageLabel(
  input: SendMessageInput,
): string | undefined {
  if (input.summary !== undefined) return input.summary.trim() || undefined;
  if (input.message === undefined) return undefined;
  const firstLine = input.message
    .split("\n")
    .map((line) => line.trim())
    .find((line) => line.length > 0);
  return firstLine;
}

/**
 * The header text as one searchable unit — recipient then label,
 * adjacent, the shape the projection mirrors. `undefined` when the
 * input carries neither.
 */
export function composeSendMessageHeaderTarget(
  input: SendMessageInput,
): string | undefined {
  const label = composeSendMessageLabel(input);
  const target = `${input.to ?? ""}${label ?? ""}`;
  return target === "" ? undefined : target;
}

// ---------------------------------------------------------------------------
// The restarted run
// ---------------------------------------------------------------------------

/**
 * Whether this call restarted an agent run the block should draw: a
 * JOBS row for an agent keyed by this call, or any of the run's calls
 * or report already in hand (a reload, where no row survives). A
 * `SendMessage` to a teammate or a session has neither.
 */
export function sendMessageHasRun(
  job: JobItem | undefined,
  transcriptData: AgentTranscriptData | undefined,
): boolean {
  if (job !== undefined && job.kind === "agent") return true;
  return transcriptData !== undefined && transcriptData.entries.length > 0;
}

/** A restart names no agent type or description of its own. */
const NO_AGENT_INPUT: AgentToolInput = {};

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export const SendMessageToolBlock: React.FC<ToolBlockProps> = ({
  toolUseId,
  input,
  structuredResult,
  textOutput,
  status,
  phase,
  caution,
  depth = 0,
  childToolCallsByParent,
  turnInterrupted = false,
  session,
}) => {
  const messageInput = React.useMemo(
    () => narrowSendMessageInput(input),
    [input],
  );
  const label = composeSendMessageLabel(messageInput);

  // The run this call restarted, if any: the same composition the
  // `Agent` block reads, keyed by this call. The call's own structured
  // result is the restart echo, which narrows to nothing, so a reload's
  // answer can still land through it.
  const run = useAgentRun(
    session,
    toolUseId,
    childToolCallsByParent,
    NO_AGENT_INPUT,
    structuredResult,
  );
  const hasRun = sendMessageHasRun(run.job, run.transcriptData);

  // Open once when the run first appears in this mount. The block
  // mounted collapsed before its answer said it restarted anything; a
  // block that mounts with its run already in hand was placed by the
  // expansion record or the reload default, and is left as it is.
  const collapse = React.useContext(ToolBlockCollapseContext);
  const sawRun = React.useRef(hasRun);
  React.useLayoutEffect(() => {
    if (!hasRun || sawRun.current) return;
    sawRun.current = true;
    if (collapse !== null && collapse.collapsed) collapse.toggle(false);
  }, [hasRun, collapse]);

  const argsSummary =
    messageInput.to !== undefined || label !== undefined ? (
      <TugTooltip
        content={composeSendMessageHeaderTarget(messageInput) ?? ""}
        side="bottom"
        truncated
      >
        <span
          className="send-message-tool-block-args tool-call-header-clamp tool-call-header-strut"
          data-tugx-findable=""
        >
          {messageInput.to !== undefined ? (
            <code data-slot="send-message-tool-block-to" data-type-role="literal">{messageInput.to}</code>
          ) : null}
          {label !== undefined ? (
            <span
              data-slot="send-message-tool-block-label"
              className="send-message-tool-block-label"
              data-type-role="line"
            >
              {label}
            </span>
          ) : null}
        </span>
      </TugTooltip>
    ) : undefined;

  let body: React.ReactNode;
  if (status === "streaming") {
    body = null;
  } else {
    body = renderSendMessageBody({ input: messageInput, textOutput });
  }
  const hasEntries =
    run.transcriptData !== undefined && run.transcriptData.entries.length > 0;
  if (hasRun && hasEntries && status !== "error") {
    body = (
      <>
        {body}
        <AgentTranscriptBlock
          data={run.transcriptData}
          depth={depth}
          childToolCallsByParent={childToolCallsByParent}
          turnInterrupted={turnInterrupted}
          embedded
          className="send-message-tool-block-run"
          componentStatePreservationKey={`${toolUseId}-run`}
        />
      </>
    );
  }
  const resultSummary: ToolResultSummary | undefined =
    hasRun && run.nestedCallCount > 0
      ? { kind: "count", count: run.nestedCallCount, noun: "call" }
      : undefined;

  const copyText = messageInput.message;

  return (
    <BlockChrome
      rootSlot="send-message-tool-block"
      toolName="SendMessage"
      argsSummary={argsSummary}
      flowTrailing
      resultSummary={resultSummary}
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
  input: SendMessageInput;
  textOutput: string | undefined;
}

function renderSendMessageBody({
  input,
  textOutput,
}: RenderBodyArgs): React.ReactNode {
  const hasTo = input.to !== undefined;
  const hasSummary = input.summary !== undefined;
  const hasMessage = input.message !== undefined;
  const hasNotify = input.notify_when_idle === true;
  const hasResult = textOutput !== undefined && textOutput.length > 0;
  if (!hasTo && !hasSummary && !hasMessage && !hasNotify && !hasResult) {
    return null;
  }
  return (
    <BlockBody>
      {hasTo ? (
        <TugKeyValueRow label="to">
          <code data-type-role="literal">{input.to}</code>
        </TugKeyValueRow>
      ) : null}
      {hasSummary ? (
        <TugKeyValueRow label="summary">
          <span>{input.summary}</span>
        </TugKeyValueRow>
      ) : null}
      {hasNotify ? (
        <TugKeyValueRow label="notify when idle">
          <code data-type-role="literal">true</code>
        </TugKeyValueRow>
      ) : null}
      {hasMessage ? (
        <TugKeyValueRow label="message" layout="stacked">
          <BlockPre>{input.message}</BlockPre>
        </TugKeyValueRow>
      ) : null}
      {hasResult ? (
        <TugKeyValueRow label="result" layout="stacked">
          <BlockPre>{textOutput}</BlockPre>
        </TugKeyValueRow>
      ) : null}
    </BlockBody>
  );
}
