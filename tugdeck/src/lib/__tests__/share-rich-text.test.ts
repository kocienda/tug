/**
 * `shareRichTextHtml`: the standalone HTML a Rich Text share is converted
 * from — the transcript's plain rendering of the Markdown under the mail
 * stylesheet, carrying no theme.
 *
 * @covers tugdeck/src/lib/share-rich-text.ts
 */

import { dirname, join } from "node:path";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { beforeAll, describe, expect, test } from "bun:test";

import { initSync } from "../../../crates/tugmark-wasm/pkg/tugmark_wasm.js";

import { SHARE_RICH_TEXT_STYLE, shareRichTextHtml } from "../share-rich-text";

const __dir = dirname(fileURLToPath(import.meta.url));

beforeAll(() => {
  initSync({ module: readFileSync(join(__dir, "../../../crates/tugmark-wasm/pkg/tugmark_wasm_bg.wasm")) });
});

describe("shareRichTextHtml", () => {
  const markdown = "# A <title>\n\n## You\n\nWhy **this**?\n\n## Claude\n\n```ts\nconst x = 1;\n```\n";

  test("is one standalone document under the mail stylesheet", () => {
    const html = shareRichTextHtml(markdown, "A <title>");
    expect(html.startsWith("<!DOCTYPE html>")).toBe(true);
    expect(html).toContain('<meta charset="utf-8">');
    expect(html).toContain(`<style>\n${SHARE_RICH_TEXT_STYLE}\n</style>`);
    expect(html).toContain("<title>A &lt;title&gt;</title>");
    expect(html.trimEnd().endsWith("</body></html>")).toBe(true);
  });

  test("carries the Markdown's structure as plain HTML", () => {
    const html = shareRichTextHtml(markdown);
    expect(html).toMatch(/<h2[^>]*>You<\/h2>/);
    expect(html).toContain("<strong>this</strong>");
    expect(html).toMatch(/<pre[^>]*><code[^>]*>const x = 1;/);
  });

  test("names faces every Mac has and no theme colour", () => {
    expect(SHARE_RICH_TEXT_STYLE).toContain("Helvetica Neue");
    expect(SHARE_RICH_TEXT_STYLE).toContain("Menlo");
    expect(SHARE_RICH_TEXT_STYLE).not.toContain("var(");
    expect(SHARE_RICH_TEXT_STYLE).not.toContain("oklch");
  });
});
