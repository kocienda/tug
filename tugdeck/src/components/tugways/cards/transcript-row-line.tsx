/**
 * TranscriptRowLine — the words in the head of a grouped row, and in the head
 * of a finished turn's folded work.
 *
 * What finished work came to is shown whole, on as many lines as it takes. The
 * words of a call at work are held to one line, since they change with every
 * call and a command can be any length.
 *
 * So the line can come to need less room than it had: a new call joins a row
 * whose title took two lines, or a short written line replaces a long counted
 * one. The head keeps the room it reached, so that a row never gets shorter by
 * itself ([L44]). It is given up when the header's width changes, and by a
 * head drawn anew.
 *
 * Laws: [L03] the room is measured in a layout effect, before the new words
 * are painted; [L06] it is a style on the element and never React state;
 * [L44] only the reader makes a row shorter.
 *
 * @module components/tugways/cards/transcript-row-line
 */

import React from "react";

import { ToolHeaderDetail } from "@/components/tugways/blocks/tool-header-detail";

export interface TranscriptRowLineProps {
  line: string;
  /** The line names a call at work, and does not yet say what the work came to. */
  atWork?: boolean;
  /** The words as the head draws them. */
  children: React.ReactNode;
}

/** Keeps the element as many lines tall as it has been at the header's present width. */
function useRoomReached(line: string, atWork: boolean): React.RefObject<HTMLElement | null> {
  const ref = React.useRef<HTMLElement>(null);
  const width = React.useRef(0);
  const keep = React.useCallback(() => {
    const el = ref.current;
    const across = el?.closest(".tool-call-header")?.clientWidth ?? 0;
    // Nothing to measure while hidden, and Find's whole text is for the moment.
    if (el === null || across === 0 || el.hasAttribute("data-tugx-find-unclamp")) return;
    if (across !== width.current) el.style.minHeight = "";
    width.current = across;
    const lines = Math.round(el.offsetHeight / parseFloat(getComputedStyle(el).lineHeight));
    el.style.minHeight = `${lines}lh`;
  }, []);
  React.useLayoutEffect(keep, [keep, line, atWork]);
  React.useLayoutEffect(() => {
    if (ref.current === null) return;
    const sized = new ResizeObserver(keep);
    sized.observe(ref.current);
    return () => sized.disconnect();
  }, [keep]);
  return ref;
}

export function TranscriptRowLine({ line, atWork = false, children }: TranscriptRowLineProps): React.ReactElement {
  const ref = useRoomReached(line, atWork);
  return (
    <ToolHeaderDetail ref={ref} data-slot="transcript-row-line" tooltip={line}>
      <span data-at-work={atWork ? "" : undefined}>{children}</span>
    </ToolHeaderDetail>
  );
}
