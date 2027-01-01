/**
 * TranscriptRecordsLine — a stretch of calls that only kept a record of the
 * work, as one quiet line above the calls themselves, which stay hidden.
 *
 * The line is every call's words in order, so a new one is added at its end.
 * It is always one line tall, the whole of it in the tooltip, because a call's
 * words can be replaced by shorter ones once a side model has described it,
 * and nothing in a turn gets shorter by itself ([L44]).
 *
 * A record that was not kept is not quiet: the line says why beneath, in the
 * danger tone unless a hook declined the call, which is no failure.
 *
 * Laws: [L02] the written descriptions through `useSyncExternalStore`; [L06]
 * the calls are hidden by the stylesheet; [L26] the line is keyed by its row
 * and mounts beside its calls; [L43] composed from library parts.
 *
 * @module components/tugways/cards/transcript-records-line
 */

import "./transcript-records-line.css";

import { BookCheck } from "lucide-react";
import React from "react";

import { ToolHeaderDetail } from "@/components/tugways/blocks/tool-header-detail";
import { useWorkedPartAttributes } from "@/components/tugways/blocks/transcript-row-context";
import { TugQuietLine } from "@/components/tugways/tug-quiet-line";
import type { CodeSessionStore } from "@/lib/code-session-store";
import type { ToolCallPhase } from "@/lib/code-session-store/tool-call-phase-visual";
import { useSyncExternalStore } from "@/lib/gesture-scope";
import { recordsLine, recordsTrouble } from "@/lib/transcript-rows/head-text";

import { extractTextOutput } from "./session-assistant-renderer-dispatch";
import type { RecordsRow } from "./transcript-turn-rows";

export interface TranscriptRecordsLineProps {
  row: RecordsRow;
  /** Each call's own phase, parallel to the row's calls. */
  phases: readonly ToolCallPhase[];
  session: CodeSessionStore;
}

export function TranscriptRecordsLine({ row, phases, session }: TranscriptRecordsLineProps): React.ReactElement {
  const written = useSyncExternalStore(session.subscribe, () => session.getSnapshot().commandDescriptions);
  const workedPart = useWorkedPartAttributes();
  const line = recordsLine(row.calls, written);
  const { tone, detail } = recordsTrouble(
    row.calls.map((call, at) => ({ phase: phases[at], output: extractTextOutput(call.result) })),
  );
  return (
    <TugQuietLine
      className="transcript-records-line"
      icon={<BookCheck size={16} aria-hidden="true" />}
      description={
        <ToolHeaderDetail data-slot="transcript-records-words" tooltip={line} says="aside">
          {line}
        </ToolHeaderDetail>
      }
      detail={detail}
      detailIsWords
      tone={tone}
      {...workedPart}
    />
  );
}
