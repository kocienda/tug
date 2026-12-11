/**
 * tugprompt-transformer.test — a prompt offer's project reaches its `<code>`.
 *
 * The expected values are the ones the `tugmark` port's tests in
 * `tugdeck/crates/tugmark/src/transform.rs` assert, so the two render sides
 * read an opening line alike; the drift golden holds them together over the
 * corpus.
 */

import { describe, expect, test } from "bun:test";

import type { SanitizedMarkdownBlock } from "../parse-markdown-to-sanitized-blocks";
import { promptBlockProject, tugpromptTransformer } from "../block-transformers/tugprompt";

const HTML = '<pre><code class="language-tugprompt">Do &lt;it&gt;.\n</code></pre>\n';

function block(html: string, type = "code"): SanitizedMarkdownBlock {
  return { html, type, startChar: 0, endChar: 0, depth: 0, itemCount: 0, rowCount: 0, contentHash: 0n };
}

function run(html: string, source: string, type = "code"): SanitizedMarkdownBlock[] {
  return tugpromptTransformer.transform(block(html, type), { isComplete: true, index: 0, source });
}

describe("promptBlockProject", () => {
  test("reads the opening line's project", () => {
    expect(promptBlockProject("```tugprompt project=/work/eucit\nx\n```")).toBe("/work/eucit");
    expect(promptBlockProject('~~~tugprompt project="/work/my app"\nx')).toBe("/work/my app");
    expect(promptBlockProject("   ```tugprompt project=/a\n")).toBe("/a");
    expect(promptBlockProject("```tugprompt project=/a\r\nx")).toBe("/a");
  });

  test("names nothing without a fence or a project", () => {
    expect(promptBlockProject("```tugprompt\nx\n```")).toBeNull();
    expect(promptBlockProject("```tugprompt project=rel\nx")).toBeNull();
    expect(promptBlockProject("    ```tugprompt project=/a\n")).toBeNull();
    expect(promptBlockProject("")).toBeNull();
  });
});

describe("tugpromptTransformer", () => {
  test("stamps the project on the code and keeps the block a code block", () => {
    const [out] = run(HTML, "```tugprompt project=/w/a&b\nDo <it>.\n```\n");
    expect(out.type).toBe("code");
    expect(out.html).toBe(
      '<pre><code class="language-tugprompt" data-tug-project="/w/a&amp;b">Do &lt;it&gt;.\n</code></pre>\n',
    );
  });

  test("leaves a prompt with no project, another language and another kind untouched", () => {
    for (const source of ["```tugprompt\nDo <it>.\n```\n", "```tugprompt project=rel\nDo <it>.\n```\n"]) {
      expect(run(HTML, source)[0].html).toBe(HTML);
    }
    const json = '<pre><code class="language-json">a\n</code></pre>\n';
    expect(run(json, "```json project=/a\na\n```\n")[0].html).toBe(json);
    expect(run(HTML, "```tugprompt project=/a\n", "paragraph")[0].html).toBe(HTML);
  });
});
