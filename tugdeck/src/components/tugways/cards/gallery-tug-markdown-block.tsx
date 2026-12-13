/**
 * gallery-tug-markdown-block.tsx — `TugMarkdownBlock` page for the Component
 * Gallery.
 *
 * Markdown rendered as a block, as the Overview card's posts, an agent's
 * transcript and the update wizard's release notes render it: headings,
 * prose with inline code and links, lists, a quote, a table and a fenced
 * block, from one `initialText`.
 *
 * @shows tug-markdown-block
 * @module components/tugways/cards/gallery-tug-markdown-block
 */

import React from "react";

import { TugMarkdownBlock } from "@/components/tugways/tug-markdown-block";
import { TugLabel } from "@/components/tugways/tug-label";
import { TugSeparator } from "@/components/tugways/tug-separator";

const RELEASE_NOTES = `## What's new

- The Component Gallery shows **every** library component once.
- Demos sit under their own heading.

Read [the authoring guide](https://example.com) before adding a component.`;

const POST = `### The gallery check

A primitive with no page, or two, fails \`just lint\`. Each page names what it shows:

\`\`\`ts
/**
 * @shows tug-state-line
 */
\`\`\`

> A page is the component as the app uses it.

| Kind | Pages |
|---|---|
| Primitive | one |
| Family | one, naming each member |

1. Write the page.
2. Name it with \`@shows\`.
3. Register it.`;

export function GalleryTugMarkdownBlock() {
  return (
    <div className="cg-content" data-testid="gallery-tug-markdown-block">
      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">Release notes</TugLabel>
        <div style={{ maxWidth: "520px" }}>
          <TugMarkdownBlock initialText={RELEASE_NOTES} />
        </div>
      </div>

      <TugSeparator />

      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">A post — code, a quote, a table, a list</TugLabel>
        <div style={{ maxWidth: "520px" }}>
          <TugMarkdownBlock initialText={POST} />
        </div>
      </div>
    </div>
  );
}
