/**
 * `tugpromptTransformer` — carries a `tugprompt` fence's project onto its
 * `<code>`.
 *
 * A prompt offer's opening line may name the checkout the prompt runs in,
 * as `project=<absolute path>`. pulldown-cmark keeps only the info string's
 * first word, the language, so the rest of the line never reaches the DOM
 * the offer's frame is built from. This transformer reads the opening line
 * from the block's own source and stamps the project it names on the
 * `<code>` as `data-tug-project`, which the frame reads. A fence that names
 * no project, and every other block, passes through untouched; the block
 * stays a `code` block either way.
 *
 * It runs after the sanitizer, so the attribute it adds is not one the
 * sanitizer would have to allow. The `tugmark` port in
 * `tugdeck/crates/tugmark/src/transform.rs` matches it; the drift golden
 * holds them together.
 */

import type { BlockTransformer } from "./index";
import { parsePromptFenceInfo } from "@/lib/prompt-offer-text";

/** The fence language that declares a prompt offer. */
export const PROMPT_OFFER_LANG = "tugprompt";

/** The attribute a prompt offer's `<code>` carries its project in. */
export const PROMPT_PROJECT_ATTR = "data-tug-project";

/** The opening `<pre><code class="language-XXX">` pulldown-cmark emits. */
const FENCE_OPEN_RE = /^<pre><code\s+class="language-([^"]+)"\s*>/i;

/** A fence's opening line: indent, fence run, info string. */
const OPENER_RE = /^[ ]{0,3}(?:`{3,}|~{3,})(.*)\r?$/;

function escapeAttr(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** The project a `tugprompt` block's opening line names, or `null`. */
export function promptBlockProject(source: string): string | null {
  const firstLine = source.split("\n", 1)[0] ?? "";
  const opener = OPENER_RE.exec(firstLine);
  if (opener === null) return null;
  return parsePromptFenceInfo(opener[1]).project;
}

export const tugpromptTransformer: BlockTransformer = {
  name: "tugprompt",
  transform(block, ctx) {
    if (block.type !== "code") return [block];
    const open = block.html.match(FENCE_OPEN_RE);
    if (open === null || open[1].toLowerCase() !== PROMPT_OFFER_LANG) return [block];
    const project = promptBlockProject(ctx.source);
    if (project === null) return [block];
    const opener = `<pre><code class="language-${open[1]}" ${PROMPT_PROJECT_ATTR}="${escapeAttr(project)}">`;
    return [{ ...block, html: opener + block.html.slice(open[0].length) }];
  },
};
