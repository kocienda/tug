import { describe, expect, test } from "bun:test";

import { fileKindLabel, fileMastheadIcon } from "@/lib/file-kind-label";

describe("fileKindLabel", () => {
  test("names a video by its container", () => {
    expect(fileKindLabel("/w/clip.mp4", null)).toBe("MP4 video");
    expect(fileKindLabel("/w/clip.mov", null)).toBe("MOV video");
    expect(fileKindLabel("/w/clip.webm", null)).toBe("WEBM video");
    expect(fileKindLabel("/w/clip.m4v", null)).toBe("M4V video");
  });

  test("names an image and a PDF as before", () => {
    expect(fileKindLabel("/w/shot.png", null)).toBe("PNG image");
    expect(fileKindLabel("/w/doc.pdf", null)).toBe("PDF");
    expect(fileKindLabel("/w/doc.pdf", 1)).toBe("PDF · 1 page");
    expect(fileKindLabel("/w/doc.pdf", 3)).toBe("PDF · 3 pages");
  });

  test("a text file is its extension", () => {
    expect(fileKindLabel("/w/notes.md", null)).toBe("MD");
  });
});

describe("fileMastheadIcon", () => {
  test("wears the glyph of its kind", () => {
    expect(fileMastheadIcon("/w/clip.mp4")).toBe("Film");
    expect(fileMastheadIcon("/w/shot.png")).toBe("Image");
    expect(fileMastheadIcon("/w/doc.pdf")).toBe("FileText");
  });
});
