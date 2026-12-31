/**
 * TranscriptWorkedHead — the "Worked" row over a finished turn's work: one
 * block that says what the turn did, standing where its first part was.
 *
 * The work stays where it is in the transcript's flat list, each part the
 * element it always was, and the stylesheet hides it while the fold is
 * closed. What folds and what stays is `transcript-worked`'s to say.
 *
 * Its dot is red when the work left a check red, since the check itself is
 * out of sight.
 *
 * Laws: [L02] the fold, the jobs, the checks and the written line through
 * `useSyncExternalStore`; [L06] the parts are hidden by the stylesheet;
 * [L23] the fold is the card's, so one the reader opened stays open; [L26]
 * the head is keyed by its fold and mounts beside the parts; [L43] composed
 * from library parts.
 *
 * @module components/tugways/cards/transcript-worked-head
 */

import "./transcript-worked-head.css";

import React from "react";

import { BlockChrome } from "@/components/tugways/blocks/block-chrome";
import type { ToolResultSummary } from "@/components/tugways/blocks/tool-result-summary";
import { useTranscriptRowFold } from "@/components/tugways/blocks/transcript-row-context";
import { TugBlockFoldCue } from "@/components/tugways/tug-block-fold-cue";
import type { CodeSessionStore, Message } from "@/lib/code-session-store";
import { formatDurationMs } from "@/lib/session-telemetry-format";
import { useShownSummaries } from "@/lib/summarize-work-store";
import { WORKED_NAME } from "@/lib/transcript-rows/head-text";
import { useWorkUnsettled } from "@/lib/unsettled-work-store";

import { useWorkLeftChecks } from "./reds-made-good";
import { useAnyJobRunning } from "./transcript-row-head";
import { TranscriptRowLine } from "./transcript-row-line";
import { type WorkedRow, workedStretch, workedTitle } from "./transcript-worked";

export interface TranscriptWorkedHeadProps {
  work: WorkedRow;
  /** The whole turn's messages: a check's directory can come from an earlier row. */
  turnMessages: readonly Message[];
  turnInterrupted: boolean;
  /** How long the turn took, when this row is all of it and that is known. */
  wallMs?: number;
  session: CodeSessionStore;
}

export function TranscriptWorkedHead({
  work,
  turnMessages,
  turnInterrupted,
  wallMs,
  session,
}: TranscriptWorkedHeadProps): React.ReactElement {
  const { open, setOpen } = useTranscriptRowFold(work.key);
  const checks = useWorkLeftChecks(turnMessages, work.calls, session, turnInterrupted);
  const jobRunning = useAnyJobRunning(session, work.calls);
  const line = workedTitle(work, checks, useShownSummaries(session));
  const unsettled = useWorkUnsettled(session, workedStretch(work));
  const summary: ToolResultSummary[] = [{ kind: "count", count: work.calls.length, noun: "call" }];
  if (wallMs !== undefined) summary.push({ kind: "text", text: formatDurationMs(wallMs) });
  return (
    <BlockChrome
      rootSlot="transcript-worked-head"
      toolName={WORKED_NAME}
      command={
        line !== undefined ? (
          <TranscriptRowLine line={line} passing={unsettled}>{line}</TranscriptRowLine>
        ) : undefined
      }
      flowTrailing
      resultSummary={summary}
      phase={jobRunning ? "in_flight" : checks === "red" ? "error" : "success"}
      headerActionsTrailing={
        <TugBlockFoldCue
          open={open}
          onOpenChange={setOpen}
          subtype="icon"
          size="xs"
          collapsedLabel="Expand"
          expandedLabel="Collapse"
          collapsedAriaLabel="Show the turn's work"
          expandedAriaLabel="Hide the turn's work"
          data-slot="transcript-worked-fold"
        />
      }
    >
      {null}
    </BlockChrome>
  );
}
