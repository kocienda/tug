/**
 * TranscriptWorkedHead — the "Worked" row over a finished turn's work: one
 * block that says what the turn did, standing where its first part was.
 *
 * The work stays where it is in the transcript's flat list, each part the
 * element it always was, and the stylesheet hides it while the row is
 * closed. What is condensed and what stays is `transcript-worked`'s to say. The
 * turn's checks stay, so the row says nothing of how they went.
 *
 * Laws: [L02] the fold, the jobs and the written line through
 * `useSyncExternalStore`; [L06] the parts are hidden by the stylesheet;
 * [L23] the fold is the card's, so one the reader opened stays open; [L26]
 * the head is keyed by its row and mounts beside the parts; [L43] composed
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
import type { CodeSessionStore } from "@/lib/code-session-store";
import { useSyncExternalStore } from "@/lib/gesture-scope";
import { formatDurationMs } from "@/lib/session-telemetry-format";
import { WORKED_NAME } from "@/lib/transcript-rows/head-text";
import { useWorkUnsettled } from "@/lib/unsettled-work-store";

import { useAnyJobRunning } from "./transcript-row-head";
import { TranscriptRowLine } from "./transcript-row-line";
import { type WorkedRow, workedStretch, workedTitle } from "./transcript-worked";

export interface TranscriptWorkedHeadProps {
  work: WorkedRow;
  /** How long the turn took, when this row is all of it and that is known. */
  wallMs?: number;
  session: CodeSessionStore;
}

export function TranscriptWorkedHead({
  work,
  wallMs,
  session,
}: TranscriptWorkedHeadProps): React.ReactElement {
  const { open, setOpen } = useTranscriptRowFold(work.key);
  const jobRunning = useAnyJobRunning(session, work.calls);
  const summaries = useSyncExternalStore(session.subscribe, () => session.getSnapshot().workSummaries);
  const line = workedTitle(work, summaries);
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
      phase={jobRunning ? "in_flight" : "success"}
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
