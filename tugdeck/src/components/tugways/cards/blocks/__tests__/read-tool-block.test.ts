/**
 * Pure-logic tests for which Read headers carry a preview thumbnail.
 *
 * `readPreviewKind` decides it: a path the deck can display (an image or a
 * PDF, per `lib/file-kinds.ts`) gets one, unless the read failed; any other
 * path keeps the plain file ref. `previewKindOf` is the path half, shared
 * with any other surface that wants the thumbnail. `readLightboxItem` is
 * what a click on the thumbnail opens: the file as one lightbox item,
 * whose verbs `lightboxVerbs` reads.
 *
 * No DOM: per the project's testing policy these are `bun:test` pure-logic
 * assertions, not fake-DOM render tests.
 */

import { describe, expect, test } from "bun:test";

import { readLightboxItem, readPreviewKind } from "../read-tool-block";
import { previewKindOf } from "../../file-preview-sheet";
import { itemImageUrl, lightboxVerbs } from "../../preview-lightbox";
import { blobUrl } from "@/lib/file-kinds";

describe("previewKindOf", () => {
  test("images and PDFs are previewable, case-insensitively", () => {
    expect(previewKindOf("/repo/reels/out/skull.png")).toBe("image");
    expect(previewKindOf("/repo/photo.JPEG")).toBe("image");
    expect(previewKindOf("/repo/shot.heic")).toBe("image");
    expect(previewKindOf("/repo/docs/License.pdf")).toBe("pdf");
  });

  test("text and extensionless paths are not", () => {
    expect(previewKindOf("/repo/src/app.ts")).toBeNull();
    expect(previewKindOf("/repo/Makefile")).toBeNull();
    expect(previewKindOf("/repo/.env")).toBeNull();
  });

  test("no path is no preview", () => {
    expect(previewKindOf(undefined)).toBeNull();
    expect(previewKindOf("")).toBeNull();
  });
});

describe("readPreviewKind", () => {
  test("a finished or running read of an image or PDF carries a thumbnail", () => {
    expect(readPreviewKind({ file_path: "/repo/a.png" }, "ready")).toBe("image");
    expect(readPreviewKind({ file_path: "/repo/a.pdf" }, "streaming")).toBe("pdf");
  });

  test("a failed read carries none", () => {
    expect(readPreviewKind({ file_path: "/repo/missing.png" }, "error")).toBeNull();
  });

  test("a read of a text file carries none", () => {
    expect(readPreviewKind({ file_path: "/repo/src/app.ts" }, "ready")).toBeNull();
    expect(readPreviewKind({}, "ready")).toBeNull();
  });
});

describe("readLightboxItem", () => {
  test("an image opens from its path, with Copy and Open", () => {
    const item = readLightboxItem("/repo/reels/skull.png", "image");
    expect(item.key).toBe("/repo/reels/skull.png");
    expect(item.title).toBe("skull.png");
    expect(item.source).toEqual({ kind: "image-path", path: "/repo/reels/skull.png" });
    expect(lightboxVerbs(item, 1, false)).toEqual({
      copy: true,
      delete: false,
      pager: false,
      open: true,
      openInApp: true,
      reveal: true,
    });
  });

  test("each Read's image asks by its own URL, and the lightbox by the thumbnail's", () => {
    // WebKit reuses an image already loaded for a URL anywhere in the page,
    // so two Reads of a file rewritten between them must not share one.
    const first = readLightboxItem("/repo/out/face.png", "image", "toolu_1");
    const second = readLightboxItem("/repo/out/face.png", "image", "toolu_2");
    expect(itemImageUrl(first)).toBe(blobUrl("/repo/out/face.png", "toolu_1"));
    expect(itemImageUrl(first)).not.toBe(itemImageUrl(second));
    expect(blobUrl("/repo/out/face.png", "toolu_1")).toBe(
      "/api/fs/blob?path=%2Frepo%2Fout%2Fface.png&v=toolu_1",
    );
    expect(blobUrl("/repo/out/face.png")).toBe("/api/fs/blob?path=%2Frepo%2Fout%2Fface.png");
  });

  test("a PDF opens from its path, with Open and no Copy", () => {
    const item = readLightboxItem("/repo/docs/License.pdf", "pdf");
    expect(item.title).toBe("License.pdf");
    expect(item.source).toEqual({ kind: "pdf-path", path: "/repo/docs/License.pdf" });
    expect(lightboxVerbs(item, 1, false)).toEqual({
      copy: true,
      delete: false,
      pager: false,
      open: true,
      openInApp: true,
      reveal: true,
    });
  });
});
