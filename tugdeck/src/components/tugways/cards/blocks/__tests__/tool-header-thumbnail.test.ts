/**
 * Which file-tool headers carry a preview thumbnail, and what it is keyed by.
 *
 * Read, Write, Edit and NotebookEdit share `toolHeaderThumbnail`, so these
 * assertions are made once over the helper the four headers call. They read
 * the element the helper returns rather than rendering it: whether there is a
 * thumbnail, which file it shows, and that its version and preview key are the
 * call's tool-use id, the key the transcript's preview walk gives the call.
 */

import { describe, expect, test } from "bun:test";

import {
  ToolHeaderThumbnail,
  toolHeaderThumbnail,
  type ToolHeaderThumbnailProps,
} from "../tool-header-thumbnail";

function propsOf(el: unknown): ToolHeaderThumbnailProps {
  const element = el as { type: unknown; props: ToolHeaderThumbnailProps };
  expect(element.type).toBe(ToolHeaderThumbnail);
  return element.props;
}

describe("toolHeaderThumbnail", () => {
  test("a header naming an image or a PDF carries a thumbnail keyed by its call", () => {
    expect(propsOf(toolHeaderThumbnail("/repo/shot.png", "tu-1", "ready"))).toEqual({
      path: "/repo/shot.png",
      toolUseId: "tu-1",
      status: "ready",
    });
    expect(propsOf(toolHeaderThumbnail("/repo/spec.pdf", "tu-2", "ready")).path).toBe(
      "/repo/spec.pdf",
    );
  });

  test("a call still running carries one too, and the thumbnail waits for it", () => {
    expect(propsOf(toolHeaderThumbnail("/repo/shot.png", "tu-3", "streaming")).status).toBe(
      "streaming",
    );
  });

  test("a failed call, a text file, or no path carries none", () => {
    expect(toolHeaderThumbnail("/repo/shot.png", "tu-4", "error")).toBeUndefined();
    expect(toolHeaderThumbnail("/repo/src/app.ts", "tu-5", "ready")).toBeUndefined();
    expect(toolHeaderThumbnail("/repo/analysis.ipynb", "tu-6", "ready")).toBeUndefined();
    expect(toolHeaderThumbnail(undefined, "tu-7", "ready")).toBeUndefined();
    expect(toolHeaderThumbnail("", "tu-8", "ready")).toBeUndefined();
  });
});
