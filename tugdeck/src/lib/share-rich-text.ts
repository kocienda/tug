/**
 * share-rich-text.ts — the HTML a Rich Text share is converted from.
 *
 * A Rich Text share is for a mail message or a TextEdit document: styled
 * text, not a picture of the card. So it is made from the share's scrubbed
 * Markdown, never from the card's themed rendering: the Markdown is drawn
 * through the transcript's own parse→sanitize pipeline
 * ({@link transcriptMarkdownToHtml}, the same plain HTML a transcript copy
 * writes), and wrapped here in a small stylesheet of system faces on a white
 * page. The host converts that document to RTF with AppKit's own HTML
 * importer (`ShareRenderOutput.richText`), which is the styled text Mail and
 * TextEdit read and write themselves.
 *
 * The stylesheet names fonts every Mac has — Helvetica Neue for prose, Menlo
 * for code — and dark ink on no ground, so a message reads the same in a
 * light or a dark mail window; a code block alone carries a pale ground.
 *
 * @module lib/share-rich-text
 */

import { transcriptMarkdownToHtml } from "./markdown/transcript-copy-html";

/** The rules every Rich Text share is drawn under. */
export const SHARE_RICH_TEXT_STYLE = [
  "body { font-family: 'Helvetica Neue', Helvetica, sans-serif; font-size: 13px; color: #1d1d1f; }",
  "h1 { font-size: 20px; font-weight: bold; margin: 0 0 6px 0; }",
  "h2 { font-size: 16px; font-weight: bold; margin: 18px 0 6px 0; }",
  "h3, h4, h5, h6 { font-size: 14px; font-weight: bold; margin: 14px 0 4px 0; }",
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

/**
 * `markdown` as one standalone HTML document for the host's RTF conversion:
 * the transcript's plain rendering under {@link SHARE_RICH_TEXT_STYLE}.
 */
export function shareRichTextHtml(markdown: string, title = "Shared turns"): string {
  return [
    "<!DOCTYPE html>",
    '<html><head><meta charset="utf-8">',
    `<title>${escapeHtml(title)}</title>`,
    `<style>\n${SHARE_RICH_TEXT_STYLE}\n</style>`,
    "</head><body>",
    transcriptMarkdownToHtml(markdown),
    "</body></html>",
  ].join("\n");
}
