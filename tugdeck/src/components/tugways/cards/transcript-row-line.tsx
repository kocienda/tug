/**
 * TranscriptRowLine — the words in the head of a grouped row, and in the head
 * of a finished turn's condensed work.
 *
 * A title that is still to change is held to one line: the words of a call at
 * work, and the count of what ended calls came to until the line written for
 * them is answered for. The title that stays is shown whole, on as many lines
 * as it takes. So a row starts at one line and only grows, and no long title
 * leaves empty room under a short one ([L44]).
 *
 * Should a title that was shown whole be replaced after all, as when a turn
 * is taken up again, the head keeps the room it reached. It is given up when
 * the header's width changes, and by a head drawn anew.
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
  /** The line is still to change, and is held to one line until it does. */
  passing?: boolean;
  /** The words as the head draws them. */
  children: React.ReactNode;
}

/** Keeps the element as many lines tall as it has been at the header's present width. */
function useRoomReached(line: string, passing: boolean): React.RefObject<HTMLElement | null> {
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
  React.useLayoutEffect(keep, [keep, line, passing]);
  React.useLayoutEffect(() => {
    if (ref.current === null) return;
    const sized = new ResizeObserver(keep);
    sized.observe(ref.current);
    return () => sized.disconnect();
  }, [keep]);
  return ref;
}

export function TranscriptRowLine({ line, passing = false, children }: TranscriptRowLineProps): React.ReactElement {
  const ref = useRoomReached(line, passing);
  return (
    <ToolHeaderDetail ref={ref} data-slot="transcript-row-line" tooltip={line} says="line">
      <span data-passing={passing ? "" : undefined}>{children}</span>
    </ToolHeaderDetail>
  );
}
