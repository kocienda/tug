/**
 * `TugMarkdownText` — read-only markdown-styled text.
 *
 * A block of prose (a commit message body, a note) painted with the same
 * markdown styling the editing surfaces use — heading / strong / emphasis /
 * inline-code tones, and a hanging indent under wrapped list items — with
 * the raw syntax left in place. Read-only: no editor, no gestures, no
 * selection model of its own beyond the browser's.
 *
 * Styling is a synchronous filter ({@link applyMarkdownTextStyle}), so the first
 * paint is the styled paint. Text renders verbatim, whitespace preserved.
 *
 * `highlightQuery` paints a list filter's matches over the styled text — the
 * marks nest INSIDE the syntax runs (`renderFilterHighlightSpans`), so a match
 * inside inline code keeps the code tone and wears the highlight. Matching runs
 * per LINE, which is also the only correct grain: a query term cannot span a
 * newline.
 *
 * **Annotated.** This is prose, and prose in a transcript names things — a
 * commit message body is mostly backticked paths. So it opts into the content
 * annotator (`useAnnotatedElement`), which marks the entities in the text it
 * renders, and drives {@link useAnnotationPortals} over its own marks so a
 * confirmed path earns the app's file bubble rather than only an underline.
 * Inert outside an {@link AnnotationScope}, so a consumer painting this
 * somewhere with no session behind it is unaffected.
 *
 * **One shape: a block, one element per source line**, so a hanging indent
 * has something to hang on and a blank line holds its gap. There was a second
 * register once — a single run in a `<span>`, for a line that elides — and a
 * session row's description was its only consumer. That line renders through
 * `TugMarkdownBlock` now, the same call the Overview makes, because a styler
 * whose contract is that raw syntax is never hidden and a pipeline that
 * consumes it are two representations of one sentence. A register kept for
 * nobody is the seed of the next second renderer, so it went with it.
 *
 * Laws: [L06] every tone comes from the shared highlight classes and the
 * component's own CSS; nothing here is React state. [L03] the annotation pass
 * runs in a layout effect, before any gesture can land on it. [L19] component
 * authoring guide.
 *
 * @module components/tugways/tug-markdown-text
 */

import "./tug-markdown-text.css";

import { useMemo } from "react";
import { useSyncExternalStore } from "@/lib/gesture-scope";
import React from "react";

import { renderFilterHighlightSpans } from "@/components/tugways/filter-highlight";
import { useAnnotatedElement } from "@/components/tugways/annotation-scope";
import { useAnnotationPortals } from "@/components/tugways/cards/annotation-portals";
import {
  getMarkdownGrammarRevision,
  subscribeMarkdownGrammars,
} from "@/lib/markdown-text-style-grammar";
import { applyMarkdownTextStyle } from "@/lib/markdown-text-styling";
import { cn } from "@/lib/utils";
import { composeRefs } from "./compose-refs";

export interface TugMarkdownTextProps extends Omit<React.HTMLAttributes<HTMLDivElement>, "children"> {
  /** The markdown to style. Rendered verbatim — nothing is hidden. */
  text: string;
  /**
   * A list filter's live query. Its matches are marked inside the styled runs.
   * Empty / absent ⇒ no marks and DOM identical to the unfiltered render.
   */
  highlightQuery?: string;
  /** The block element's `data-slot`. @default "tug-markdown-text" */
  "data-slot"?: string;
  /**
   * Stamps `data-tugx-findable` on the root, opting the rendered lines into
   * transcript Find. The painter walks the marked container and re-runs the
   * matcher over its live text, so whoever sets this owes the search index a
   * projection of the SAME text — for a receipt row that is its
   * registration's `findParts` ({@link session-command-block-registry}).
   */
  findable?: boolean;
  /**
   * The text stands in a transcript, so its type is by role
   * (`tuglaws/transcript-type.md`): the block is a `line` and its code a
   * `literal`. Off, the type is the host's.
   * @default false
   */
  typed?: boolean;
}

/**
 * The text {@link TugMarkdownText} will put on screen for `text`, one entry
 * per rendered line — the projection half of its `findable` marker. It runs
 * the SAME styler the component does, so a surface that marks the block
 * findable and projects this into the transcript's search index cannot
 * count a line the painter will not see.
 */
export function markdownTextParts(text: string): string[] {
  return applyMarkdownTextStyle(text).map((line) => line.text);
}

export const TugMarkdownText = React.forwardRef<HTMLDivElement, TugMarkdownTextProps>(function TugMarkdownText(
  { text, highlightQuery = "", className, "data-slot": dataSlot = "tug-markdown-text", findable = false, typed = false, ...rest },
  ref,
) {
  // A fenced block's grammar loads lazily, and the filter is synchronous, so
  // its first pass over a ```ts fence returns a flat body. The revision
  // changes when a grammar arrives, which re-runs the filter — by then the
  // description has its support cached and the body tokenizes. [L02].
  const grammarRevision = useSyncExternalStore(
    subscribeMarkdownGrammars,
    getMarkdownGrammarRevision,
    getMarkdownGrammarRevision,
  );
  const lines = useMemo(
    () => applyMarkdownTextStyle(text),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `grammarRevision` re-styles the text when the grammar changes under it
    [text, grammarRevision],
  );
  // The rendered text is what the annotator scans, so the pass re-runs when
  // that text changes — including the filter query, which rewrites the spans
  // the marks are split out of.
  //
  // The portals ride the same pass: the marks are made in a DOM walk, so the
  // only moment a React component can be mounted into one is just after the
  // walk that made it. `onAnnotated` is that moment, for the late verdict
  // batches as much as for the first paint.
  const { onAnnotated, portals } = useAnnotationPortals();
  const annotatedRef = useAnnotatedElement<HTMLDivElement>(
    [lines, highlightQuery],
    onAnnotated,
  );
  const setRootRef = useMemo(() => composeRefs<HTMLDivElement>(annotatedRef, ref), [annotatedRef, ref]);
  return (
    <div
      ref={setRootRef}
      className={cn("tug-markdown-text", className)}
      data-slot={dataSlot}
      {...rest}
      data-type-role={typed ? "line" : undefined}
      data-tugx-findable={findable ? "" : undefined}
    >
      {lines.map((line, i) => (
        <div
          key={i}
          className={
            line.code
              ? "tug-markdown-text-line tug-markdown-text-line-code"
              : "tug-markdown-text-line"
          }
          data-type-role={typed && line.code ? "literal" : undefined}
          // The hanging indent: the block indents by the marker width so
          // wrapped lines start there, and the first visual line pulls back
          // by the same amount so the marker itself still reads flush.
          style={
            line.indent > 0
              ? {
                  paddingLeft: `${line.indent}ch`,
                  textIndent: `-${line.indent}ch`,
                }
              : undefined
          }
        >
          {renderFilterHighlightSpans(line.spans, line.text, highlightQuery, typed && !line.code ? "literal" : undefined)}
        </div>
      ))}
      {portals}
    </div>
  );
});
