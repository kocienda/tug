/**
 * What a running tool call has printed so far, on an engine that streams it
 * (the `tool_output_stream` claim): the newest lines, followed as more
 * arrive.
 *
 * It is the body of a running block that passes `BlockChrome` `holdsOutput`,
 * so it is drawn only once the user opens the block, in the chrome's output
 * box, which scrolls and keeps its height when the result's output takes this
 * one's place. The text is painted from the session's `ReportStore` onto its
 * element, since output lands many times a second [L06]; only whether there
 * is any enters React [L02]. Until there is, and for the whole call on an
 * engine that sends no stream, it says that nothing has come yet. The store
 * drops the stream at the call's result, and what is drawn stays until the
 * block replaces it, so the box is never empty between the two.
 *
 * The reader's scroll and selection are theirs [L23]. New output is appended
 * to the text already there rather than replacing it, so a selection stands;
 * the view follows the end only while it is at the end; and old lines are
 * dropped from the top only when nobody is reading or selecting them.
 */

import "./tool-live-output.css";

import React from "react";

import { LIVE_OUTPUT_CAP } from "@tugproto/outbound";

import type { ReportStore } from "@/lib/report-store";

import { FOLLOWS_END_ATTRIBUTE, OUTPUT_BOX_ATTRIBUTE } from "./output-box";
import { useHasLiveOutput, useReportStore } from "./report-context";


/** How much of a running call's output the live view opens on and is trimmed to: the newest. */
export const LIVE_OUTPUT_SHOWN_CHARS = 16 * 1024;

/** How near its end, in px, a view counts as at it. */
const AT_END_PX = 4;

export const ToolLiveOutput: React.FC<{ toolUseId: string }> = ({ toolUseId }) => {
  const store = useReportStore();
  const shown = useHasLiveOutput(toolUseId);
  const [begun, setBegun] = React.useState(shown);
  if (shown && !begun) setBegun(true);
  const [pre, setPre] = React.useState<HTMLPreElement | null>(null);
  React.useLayoutEffect(() => {
    if (store === null || pre === null) return;
    return followOutput(store, toolUseId, pre);
  }, [store, pre, toolUseId]);
  if (!begun) {
    return (
      <p className="tool-block-chrome-no-output" data-type-role="aside">
        No output yet
      </p>
    );
  }
  return (
    <pre
      ref={setPre}
      data-slot="tool-live-output"
      className="tool-live-output"
      data-type-role="literal"
      aria-label="Output so far"
    />
  );
};

/**
 * Keep `pre` showing what the call prints, painting at most once a frame
 * however many deltas a frame brings. Returns what stops it.
 */
function followOutput(store: ReportStore, toolUseId: string, pre: HTMLPreElement): () => void {
  // The chrome's box scrolls; standing alone, the text scrolls itself.
  const box = pre.closest<HTMLElement>(`[${OUTPUT_BOX_ATTRIBUTE}]`) ?? pre;
  const node = pre.ownerDocument.createTextNode("");
  pre.replaceChildren(node);
  /** How much of all the call has printed is on screen or has been trimmed off it. */
  let drawn = 0;
  /** The view is at its end, so it moves with the output. */
  let following = true;
  /** Where the view was last seen, to tell a reader scrolling up from the end moving away. */
  let top = 0;
  let frame: number | null = null;

  const paint = (): void => {
    frame = null;
    const output = store.getOutput(toolUseId);
    if (output === null) return;
    // The newline the stream ended on is held back: drawn, it is an empty
    // last line until something follows it.
    const text = output.text.endsWith("\n") ? output.text.slice(0, -1) : output.text;
    const end = output.total - (output.text.length - text.length);
    const fresh = end - drawn;
    if (fresh === 0) return;
    if (drawn === 0 || fresh < 0 || fresh > text.length) {
      // The first of it, or a stream that began again or ran past what is held.
      node.data = text.slice(tailStart(text, LIVE_OUTPUT_SHOWN_CHARS));
    } else {
      node.appendData(text.slice(text.length - fresh));
    }
    drawn = end;
    trim();
    if (following) box.scrollTop = box.scrollHeight;
    top = box.scrollTop;
  };

  /**
   * Drop old lines once twice the opening length is drawn. While someone is
   * reading or selecting them they stay, up to the most the store holds;
   * past that they go, and the lines in view keep their place.
   */
  const trim = (): void => {
    if (node.length <= 2 * LIVE_OUTPUT_SHOWN_CHARS) return;
    const inUse = !following || selectionIn(pre);
    if (inUse && node.length <= LIVE_OUTPUT_CAP) return;
    const keep = inUse ? LIVE_OUTPUT_CAP / 2 : LIVE_OUTPUT_SHOWN_CHARS;
    const height = following ? 0 : box.scrollHeight;
    const at = box.scrollTop;
    node.deleteData(0, tailStart(node.data, keep));
    if (!following) box.scrollTop = at - (height - box.scrollHeight);
  };

  const onScroll = (): void => {
    const now = box.scrollTop;
    const atEnd = box.scrollHeight - now - box.clientHeight <= AT_END_PX;
    // Output that lands before this event is read also takes the view off
    // its end; only a view that moved up was moved by its reader.
    if (atEnd) following = true;
    else if (now < top) following = false;
    top = now;
  };

  const schedule = (): void => {
    if (frame === null) frame = requestAnimationFrame(paint);
  };

  paint();
  box.addEventListener("scroll", onScroll, { passive: true });
  const unsubscribe = store.subscribe(toolUseId, schedule);
  return () => {
    unsubscribe();
    box.removeEventListener("scroll", onScroll);
    if (frame !== null) cancelAnimationFrame(frame);
    if (following) box.setAttribute(FOLLOWS_END_ATTRIBUTE, "");
  };
}

/** Whether the user has text of `el` selected. */
function selectionIn(el: HTMLElement): boolean {
  const selection = el.ownerDocument.getSelection();
  return selection !== null && !selection.isCollapsed && el.contains(selection.anchorNode);
}

/**
 * Where the last `max` characters of `text` begin, moved on to a line's
 * start when the cut falls inside one.
 */
export function tailStart(text: string, max: number): number {
  if (text.length <= max) return 0;
  const cut = text.length - max;
  const lineEnd = text.indexOf("\n", cut);
  return lineEnd >= 0 && lineEnd < text.length - 1 ? lineEnd + 1 : cut;
}
