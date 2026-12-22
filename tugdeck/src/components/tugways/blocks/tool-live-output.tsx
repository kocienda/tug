/**
 * What a running tool call has printed so far, on an engine that streams it
 * (the `tool_output_stream` claim): the newest lines, kept at their end as
 * more arrive.
 *
 * It rides a block's live band, so it is on screen whether or not the block
 * is collapsed. The text is painted from the session's `ReportStore` onto
 * its element, since output lands many times a second [L06]; only whether
 * there is any enters React [L02]. The call's result drops the stream from
 * the store, this goes with it, and the block's body shows the whole output
 * the result carried. With no stream it renders nothing, so a block on an
 * engine that sends none looks as it always has.
 */

import "./tool-live-output.css";

import React from "react";

import { useHasLiveOutput, useReportStore } from "./report-context";

/** How much of a running call's output the live view holds: the newest. */
const LIVE_OUTPUT_SHOWN_CHARS = 16 * 1024;

export const ToolLiveOutput: React.FC<{ toolUseId: string }> = ({ toolUseId }) => {
  const store = useReportStore();
  const shown = useHasLiveOutput(toolUseId);
  const [pre, setPre] = React.useState<HTMLPreElement | null>(null);
  React.useLayoutEffect(() => {
    if (store === null || pre === null) return;
    const paint = (): void => {
      const text = store.getOutput(toolUseId);
      if (text === null) return;
      pre.textContent = liveOutputTail(text, LIVE_OUTPUT_SHOWN_CHARS);
      pre.scrollTop = pre.scrollHeight;
    };
    paint();
    return store.subscribe(toolUseId, paint);
  }, [store, pre, toolUseId]);
  if (!shown) return null;
  return (
    <pre
      ref={setPre}
      data-slot="tool-live-output"
      className="tool-live-output"
      aria-label="Output so far"
    />
  );
};

/**
 * The end of `text`, at most `max` characters, begun at a line's start when
 * the cut falls inside one, and without the newline the stream ended on.
 */
export function liveOutputTail(text: string, max: number): string {
  let tail = text;
  if (tail.length > max) {
    tail = tail.slice(-max);
    const lineStart = tail.indexOf("\n");
    if (lineStart >= 0 && lineStart < tail.length - 1) tail = tail.slice(lineStart + 1);
  }
  return tail.endsWith("\n") ? tail.slice(0, -1) : tail;
}
