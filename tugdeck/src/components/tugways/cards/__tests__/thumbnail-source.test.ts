/**
 * Where a file's thumbnail comes from, by kind and by whether the host's
 * QuickLook bridge is there. Only an image may paint from the blob route; a
 * PDF or a video always asks QuickLook, so without a bridge it shows its glyph
 * rather than an `<img>` pointed at bytes it cannot draw.
 */

import { describe, expect, test } from "bun:test";

import { previewKindOf, thumbnailSourceFor } from "../file-preview-sheet";

describe("thumbnailSourceFor", () => {
  test("with the host bridge, every kind is drawn by QuickLook", () => {
    expect(thumbnailSourceFor("image", true)).toBe("quicklook");
    expect(thumbnailSourceFor("pdf", true)).toBe("quicklook");
    expect(thumbnailSourceFor("video", true)).toBe("quicklook");
  });

  test("without it, only an image paints from the blob route", () => {
    expect(thumbnailSourceFor("image", false)).toBe("blob");
    expect(thumbnailSourceFor("pdf", false)).toBe("quicklook");
    expect(thumbnailSourceFor("video", false)).toBe("quicklook");
  });

  test("a movie path has a preview kind, so every chip surface shows it", () => {
    expect(previewKindOf("/tmp/clip.mp4")).toBe("video");
    expect(previewKindOf("/tmp/clip.MOV")).toBe("video");
    expect(previewKindOf("/tmp/clip.avi")).toBeNull();
  });
});
