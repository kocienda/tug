/**
 * Pure-logic tests for which Read headers carry a preview thumbnail.
 *
 * `readPreviewKind` decides it: a path the deck can display (an image or a
 * PDF, per `lib/file-kinds.ts`) gets one, unless the read failed; any other
 * path keeps the plain file ref. `previewKindOf` is the path half, shared
 * with any other surface that wants the thumbnail.
 *
 * No DOM: per the project's testing policy these are `bun:test` pure-logic
 * assertions, not fake-DOM render tests.
 */

import { describe, expect, test } from "bun:test";

import { readPreviewKind } from "../read-tool-block";
import { previewKindOf } from "../../file-preview-sheet";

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
