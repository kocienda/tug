/**
 * share-rich-text.ts — the HTML a Rich Text share is converted from.
 *
 * A Rich Text share is for a mail message or a TextEdit document: styled
 * text, not a picture of the card. So it is made from the share's scrubbed
 * Markdown, never from the card's themed rendering: the Markdown is drawn
 * through the transcript's own parse→sanitize pipeline, the same plain HTML a
 * transcript copy writes, and wrapped here in a small stylesheet of system faces on a white
 * page. The host converts that document to RTF with AppKit's own HTML
 * importer (`ShareRenderOutput.richText`), which is the styled text Mail and
 * TextEdit read and write themselves.
 *
 * The stylesheet names fonts every Mac has — Helvetica Neue for prose, Menlo
 * for code — and dark ink on no ground, so a message reads the same in a
 * light or a dark mail window; a code block alone carries a pale ground.
 *
 * A heading is bold at the body's own size, with the body's own margins. Mail
 * pastes RTF with each paragraph's size on the paragraph itself, and deleting
 * the lines above a paragraph moves its text into the first of them. Under a
 * larger title the text that was kept would stand in a line as tall as the
 * title, which nothing in Mail can undo.
 *
 * A chart or a diagram is the exception: its source is no use to a reader, so
 * each is a picture. The caller renders {@link shareRichTextFigures} and
 * hands the files back, and the host attaches them to the text.
 *
 * @module lib/share-rich-text
 */

import type { ChartLayers } from "./lazy/load-tuggraphics";
import { extractTugchartSource, fenceIsClosed } from "./markdown/block-transformers/tugchart";
import { parseMarkdownToSanitizedBlocks } from "./markdown/parse-markdown-to-sanitized-blocks";

/** The rules every Rich Text share is drawn under. */
export const SHARE_RICH_TEXT_STYLE = [
  "body { font-family: 'Helvetica Neue', Helvetica, sans-serif; font-size: 13px; color: #1d1d1f; }",
  "h1, h2, h3, h4, h5, h6 { font-size: 13px; font-weight: bold; margin: 0 0 10px 0; }",
  "p { margin: 0 0 10px 0; }",
  "code { font-family: Menlo, monospace; font-size: 12px; }",
  "pre { font-family: Menlo, monospace; font-size: 12px; background-color: #f2f2f4; padding: 8px; margin: 0 0 10px 0; }",
  "pre code { font-size: 12px; }",
  "blockquote { color: #6e6e73; margin: 0 0 10px 16px; }",
  "table { border-collapse: collapse; margin: 0 0 10px 0; }",
  "th, td { border: 1px solid #d2d2d7; padding: 3px 6px; }",
  "a { color: #0066cc; }",
].join("\n");

/** Escape `text` for an HTML title. */
function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** A figure in the Markdown: its spec, and the door its fence names. */
export interface ShareRichTextFigure {
  source: string;
  layers: ChartLayers;
}

/** `markdown`'s blocks as HTML, each with the figure it is, if it is one. */
function richTextBlocks(markdown: string): { html: string; figure: ShareRichTextFigure | null }[] {
  return parseMarkdownToSanitizedBlocks(markdown).map((block) => {
    const fence = extractTugchartSource(block.html);
    if (fence === null || !fenceIsClosed(markdown.slice(block.startChar, block.endChar))) {
      return { html: block.html, figure: null };
    }
    const layers = fence.lang === "tugdiagram" ? "diagram" : "chart";
    return { html: block.html, figure: { source: fence.source, layers } };
  });
}

/** The charts and diagrams in `markdown`, in order. */
export function shareRichTextFigures(markdown: string): ShareRichTextFigure[] {
  return richTextBlocks(markdown).flatMap(({ figure }) => (figure === null ? [] : [figure]));
}

/** The `file:` URL of an absolute path. */
function fileUrl(path: string): string {
  return `file://${path.split("/").map(encodeURIComponent).join("/")}`;
}

/**
 * `markdown` as one standalone HTML document for the host's RTF conversion:
 * the transcript's plain rendering under {@link SHARE_RICH_TEXT_STYLE}.
 * `pictures` are the rendered files of {@link shareRichTextFigures}, in its
 * order; a figure with none, because it did not render, keeps its source.
 */
export function shareRichTextHtml(
  markdown: string,
  pictures: ReadonlyArray<string | null> = [],
  title = "Shared turns",
): string {
  let next = 0;
  const body = richTextBlocks(markdown).map(({ html, figure }) => {
    if (figure === null) return html;
    const picture = pictures[next++] ?? null;
    return picture === null ? html : `<p><img src="${fileUrl(picture)}"></p>`;
  });
  return [
    "<!DOCTYPE html>",
    '<html><head><meta charset="utf-8">',
    `<title>${escapeHtml(title)}</title>`,
    `<style>\n${SHARE_RICH_TEXT_STYLE}\n</style>`,
    "</head><body>",
    body.join("\n"),
    "</body></html>",
  ].join("\n");
}
