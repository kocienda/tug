/**
 * An image or PDF named in an editor or a Text card's preview opens the
 * app-wide preview.
 *
 * Two doors reach it. A Text card's preview link goes through
 * `openAttachmentPath`, which hands an image or a PDF to the preview with the
 * link as the zoom's origin and the card as its own. An editor's ⌘-click goes
 * through the registry's path click with no element, since an editor draws no
 * mark to zoom from, and its host card as the origin. Both ask the opener the
 * preview module installs; these tests stand in for it and read the ask.
 *
 * @covers tugdeck/src/lib/open-attachment.ts
 * @covers tugdeck/src/lib/annotator/registry.ts
 * @covers tugdeck/src/components/tugways/editor-kit/annotation-links.ts
 */

import { afterEach, describe, expect, test } from "bun:test";

import { openAttachmentPath } from "@/lib/open-attachment";
import { annotationEntryFor } from "@/lib/annotator/registry";
import {
  registerPathPreviewOpener,
  type PathPreviewAsk,
} from "@/lib/path-preview-open";

let release: (() => void) | null = null;
afterEach(() => {
  release?.();
  release = null;
});

/** Stand in for the preview's opener; returns the asks it received. */
function captureAsks(): PathPreviewAsk[] {
  const asks: PathPreviewAsk[] = [];
  release = registerPathPreviewOpener((ask) => asks.push(ask));
  return asks;
}

describe("a Text card's preview link", () => {
  test("an image opens the preview, zooming from the link, on the card", async () => {
    const asks = captureAsks();
    const link = {} as Element;
    await openAttachmentPath("/p/assets/shot.png", "card-7", link);
    expect(asks).toEqual([{ path: "/p/assets/shot.png", kind: "image", element: link, cardId: "card-7" }]);
  });

  test("a PDF opens the preview too, with no card when the link has none", async () => {
    const asks = captureAsks();
    await openAttachmentPath("/p/spec.pdf");
    expect(asks).toEqual([{ path: "/p/spec.pdf", kind: "pdf" }]);
  });
});

describe("an editor's ⌘-click", () => {
  test("an image path opens the preview with the host card and no mark", () => {
    const asks = captureAsks();
    const click = annotationEntryFor("file-path")?.primaryClick;
    expect(click).toBeDefined();
    click?.({ kind: "file-path", path: "/p/assets/shot.png" } as never, { hostCardId: "card-3" });
    expect(asks).toEqual([{ path: "/p/assets/shot.png", kind: "image", cardId: "card-3" }]);
  });
});
