/**
 * Rows that name an image or a PDF carry its thumbnail, inside a file-path
 * mark, so a press on the thumbnail opens the preview as a press on the path
 * does.
 *
 * A Glob row is its own mark and takes the chip where its icon stands. A row
 * that is not a mark (a commit receipt's file) gets a mark of its own, and a
 * commit names its files relative to the repository, so its thumbnail waits
 * for the transcript's annotator to confirm which file it is.
 *
 * @covers tugdeck/src/components/tugways/cards/path-preview-mark.tsx
 * @covers tugdeck/src/components/tugways/body-kinds/path-list-block.tsx
 * @covers tugdeck/src/components/tugways/body-kinds/commit-block.tsx
 */

import { afterAll, describe, expect, test } from "bun:test";
import React from "react";

import { installJsdom } from "../../../../__tests__/jsdom-deck";
import type { AnnotationContext } from "@/lib/annotator/types";
import type { PathVerdict } from "@/lib/annotator/path-resolution";

const substrate = installJsdom();
afterAll(() => substrate.restore());

async function render(el: React.ReactElement): Promise<{
  host: HTMLElement;
  act: (fn: () => void) => Promise<void>;
  unmount: () => Promise<void>;
}> {
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { TugTooltipProvider } = await import("@/components/tugways/tug-tooltip");
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  await act(async () => root.render(<TugTooltipProvider>{el}</TugTooltipProvider>));
  return {
    host,
    act: async (fn) => act(async () => fn()),
    unmount: async () => {
      await act(async () => root.unmount());
      host.remove();
    },
  };
}

const CHIP = '[data-slot="path-preview-chip"]';

describe("a Glob row", () => {
  test("an image takes its thumbnail where the icon stands, inside the row's mark", async () => {
    const { PathListBlock } = await import("@/components/tugways/body-kinds/path-list-block");
    const { host, unmount } = await render(
      <PathListBlock data={{ paths: ["/p/shot.png", "/p/notes.md"] }} embedded />,
    );
    const rows = [...host.querySelectorAll<HTMLElement>('[data-slot="path-list-row"]')];
    const row = (path: string) => rows.find((r) => r.getAttribute("data-path") === path);
    const chip = row("/p/shot.png")?.querySelector(CHIP);
    expect(chip?.getAttribute("data-preview-key")).toBe("path:/p/shot.png");
    expect(chip?.closest('[data-tug-annotation="file-path"]')).toBe(row("/p/shot.png") ?? null);
    expect(row("/p/notes.md")?.querySelector(CHIP)).toBeNull();
    await unmount();
  });
});

describe("a preview mark", () => {
  test("is a file-path mark holding the chip", async () => {
    const { PathPreviewMark } = await import("../path-preview-mark");
    const { host, unmount } = await render(<PathPreviewMark path="/p/spec.pdf" kind="pdf" />);
    const mark = host.querySelector<HTMLElement>('[data-slot="path-preview-mark"]');
    expect(mark?.getAttribute("data-tug-annotation")).toBe("file-path");
    expect(mark?.getAttribute("data-path")).toBe("/p/spec.pdf");
    expect(mark?.querySelector(CHIP)?.getAttribute("data-kind")).toBe("pdf");
    expect(mark?.textContent).toBe("");
    await unmount();
  });
});

describe("a commit's file", () => {
  /** An annotator that confirms each path under `/repo` once told to. */
  function annotator(): { context: AnnotationContext; confirm: () => void } {
    let confirmed = false;
    const listeners = new Set<(keys: readonly string[]) => void>();
    const context = {
      resolvePath: (reference: { path: string }): PathVerdict =>
        confirmed
          ? { state: "confirmed", canonical: `/repo/${reference.path}`, isDir: false }
          : { state: "pending" },
      subscribe: (listener: (keys: readonly string[]) => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    } as unknown as AnnotationContext;
    return {
      context,
      confirm: () => {
        confirmed = true;
        for (const listener of listeners) listener([]);
      },
    };
  }

  // The receipt draws each file row's thumbnail through this, inside its fold.
  const FILES = (
    <>
      <CommitFilePreviewFor path="assets/shot.png" />
      <CommitFilePreviewFor path="src/app.ts" />
    </>
  );

  function CommitFilePreviewFor({ path }: { path: string }): React.ReactElement | null {
    return React.createElement(commitFilePreview, { path });
  }

  let commitFilePreview: React.FC<{ path: string }>;

  test("carries its thumbnail once the transcript confirms which file it is", async () => {
    const { AnnotationScope } = await import("@/components/tugways/annotation-scope");
    ({ CommitFilePreview: commitFilePreview } = await import("@/components/tugways/body-kinds/commit-block"));
    const { context, confirm } = annotator();
    const { host, act, unmount } = await render(
      <AnnotationScope value={context}>{FILES}</AnnotationScope>,
    );
    expect(host.querySelector('[data-slot="path-preview-mark"]')).toBeNull();
    await act(confirm);
    const marks = [...host.querySelectorAll('[data-slot="path-preview-mark"]')];
    expect(marks.map((mark) => mark.getAttribute("data-path"))).toEqual(["/repo/assets/shot.png"]);
    await unmount();
  });

  test("draws nothing outside a transcript, where no annotator can confirm it", async () => {
    ({ CommitFilePreview: commitFilePreview } = await import("@/components/tugways/body-kinds/commit-block"));
    const { host, unmount } = await render(FILES);
    expect(host.querySelector('[data-slot="path-preview-mark"]')).toBeNull();
    await unmount();
  });
});
