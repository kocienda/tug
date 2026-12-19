/**
 * Pure-logic tests for the preview lightbox's item contract and the
 * attachment strip's adapter onto it.
 *
 * The lightbox is a React surface; per the project's no-fake-DOM rule its
 * render is the app-tests' to read. What is pinned here is the seam it
 * stands on: which verbs an item earns, which URL an item paints from, and
 * how the strip projects atoms and its bytes store into items — including
 * that the item source keeps its array stable until something changes, which
 * `useSyncExternalStore` depends on.
 */

import { describe, expect, test } from "bun:test";

import {
  itemImageUrl,
  itemPath,
  lightboxShownIndex,
  lightboxVerbs,
  pagerWindow,
  type PreviewLightboxItem,
} from "../preview-lightbox";
import { pathSource } from "../preview-path-source";
import {
  attachmentLightboxItem,
  attachmentLightboxSource,
} from "../attachment-preview";
import { createAtomBytesStore } from "@/lib/atom-bytes-store";
import type { AtomSegment } from "@/lib/tug-atom-img";

function imageAtom(id: string, label = "image-1"): AtomSegment {
  return { kind: "atom", type: "image", label, value: label, id };
}

function fileAtom(id: string, name: string): AtomSegment {
  return { kind: "atom", type: "file", label: name, value: name, id };
}

const bytesItem: PreviewLightboxItem = {
  key: "a",
  title: "image-1",
  source: { kind: "image-bytes", dataUrl: "data:image/png;base64,AAAA" },
};

const pathItem: PreviewLightboxItem = {
  key: "b",
  title: "shot.png",
  source: { kind: "image-path", path: "/tmp/shot.png" },
};

describe("pagerWindow — at most five dots", () => {
  test("a short list shows every dot", () => {
    expect(pagerWindow(0, 2)).toEqual({ first: 0, last: 1 });
    expect(pagerWindow(4, 5)).toEqual({ first: 0, last: 4 });
  });

  test("a long list shows five, centred on the current item", () => {
    expect(pagerWindow(10, 30)).toEqual({ first: 8, last: 12 });
  });

  test("near either end the window holds against it", () => {
    expect(pagerWindow(0, 30)).toEqual({ first: 0, last: 4 });
    expect(pagerWindow(1, 30)).toEqual({ first: 0, last: 4 });
    expect(pagerWindow(29, 30)).toEqual({ first: 25, last: 29 });
    expect(pagerWindow(28, 30)).toEqual({ first: 25, last: 29 });
  });
});

describe("lightboxShownIndex — the item on show is followed by its key", () => {
  const item = (key: string): PreviewLightboxItem => ({
    key,
    title: key,
    source: { kind: "image-path", path: `/tmp/${key}.png` },
  });

  test("a list that grows ahead of the item keeps the same item on show", () => {
    const after = [item("a"), item("new"), item("b"), item("c")];
    expect(lightboxShownIndex(after, { index: 1, key: "b" })).toBe(2);
  });

  test("an item that left the list falls back to its old place, clamped", () => {
    expect(lightboxShownIndex([item("a"), item("c")], { index: 1, key: "b" })).toBe(1);
    expect(lightboxShownIndex([item("a")], { index: 3, key: "gone" })).toBe(0);
  });

  test("with no key yet the place is used", () => {
    expect(lightboxShownIndex([item("a"), item("b")], { index: 1, key: null })).toBe(1);
    expect(lightboxShownIndex([], { index: 2, key: null })).toBe(0);
  });
});

describe("lightboxVerbs — what each verb can do", () => {
  test("a lone image from bytes can be copied, and has no file to open", () => {
    expect(lightboxVerbs(bytesItem, 1, false)).toEqual({
      copy: true,
      delete: false,
      pager: false,
      open: false,
      openInApp: false,
      reveal: false,
    });
  });

  test("Delete follows the caller's ability to remove", () => {
    expect(lightboxVerbs(bytesItem, 1, true).delete).toBe(true);
  });

  test("the pager appears for more than one item", () => {
    expect(lightboxVerbs(bytesItem, 2, false).pager).toBe(true);
  });

  test("Open needs a file behind the item, whoever shows it", () => {
    expect(lightboxVerbs(pathItem, 1, false).open).toBe(true);
    // A sent attachment's bytes carry their file, so it opens too.
    const withFile: PreviewLightboxItem = {
      ...bytesItem,
      source: { kind: "image-bytes", dataUrl: "data:image/png;base64,AAAA", path: "/att/a.png" },
    };
    expect(lightboxVerbs(withFile, 1, false).open).toBe(true);
  });

  test("an item with no pixels yet has nothing to copy", () => {
    const empty: PreviewLightboxItem = { ...bytesItem, source: { kind: "image-bytes", dataUrl: null } };
    expect(lightboxVerbs(empty, 1, false).copy).toBe(false);
  });

  test("with no item on show, only the pager can apply", () => {
    expect(lightboxVerbs(undefined, 0, true)).toEqual({
      copy: false,
      delete: false,
      pager: false,
      open: false,
      openInApp: false,
      reveal: false,
    });
  });
});

describe("lightboxVerbs — a PDF", () => {
  const pdfItem: PreviewLightboxItem = {
    key: "p",
    title: "spec.pdf",
    source: { kind: "pdf-path", path: "/tmp/spec.pdf" },
  };

  test("a PDF can be copied and opened", () => {
    expect(lightboxVerbs(pdfItem, 1, false)).toEqual({
      copy: true,
      delete: false,
      pager: false,
      open: true,
      openInApp: true,
      reveal: true,
    });
  });

  test("a PDF has no pixels of its own to paint, and opens its path", () => {
    expect(itemImageUrl(pdfItem)).toBeNull();
    expect(itemPath(pdfItem)).toBe("/tmp/spec.pdf");
  });
});

describe("lightboxVerbs — a video", () => {
  const videoItem: PreviewLightboxItem = {
    key: "v",
    title: "clip.mp4",
    source: { kind: "video-path", path: "/tmp/clip.mp4" },
  };

  test("a video opens, opens in its app and shows in Finder, and is never copied", () => {
    expect(lightboxVerbs(videoItem, 1, false)).toEqual({
      copy: false,
      delete: false,
      pager: false,
      open: true,
      openInApp: true,
      reveal: true,
    });
  });

  test("a video paints no pixels of its own, and opens its path", () => {
    expect(itemImageUrl(videoItem)).toBeNull();
    expect(itemPath(videoItem)).toBe("/tmp/clip.mp4");
  });
});

describe("pathSource — a file on disk by its kind", () => {
  test("an image and a video carry the look's version; a PDF does not", () => {
    expect(pathSource("image", "/p/a.png", "v1")).toEqual({ kind: "image-path", path: "/p/a.png", version: "v1" });
    expect(pathSource("video", "/p/a.mp4", "v1")).toEqual({ kind: "video-path", path: "/p/a.mp4", version: "v1" });
    expect(pathSource("pdf", "/p/a.pdf", "v1")).toEqual({ kind: "pdf-path", path: "/p/a.pdf" });
  });

  test("with no version, none is set", () => {
    expect(pathSource("video", "/p/a.webm")).toEqual({ kind: "video-path", path: "/p/a.webm" });
    expect(pathSource("image", "/p/a.png")).toEqual({ kind: "image-path", path: "/p/a.png" });
  });
});

describe("item paths and pixels", () => {
  test("an image from a path paints from the blob route", () => {
    expect(itemImageUrl(pathItem)).toBe(
      `/api/fs/blob?path=${encodeURIComponent("/tmp/shot.png")}`,
    );
    expect(itemPath(pathItem)).toBe("/tmp/shot.png");
  });

  test("an image from bytes paints its data URL and opens its file when it has one", () => {
    expect(itemImageUrl(bytesItem)).toBe("data:image/png;base64,AAAA");
    expect(itemPath(bytesItem)).toBeNull();
    expect(
      itemPath({
        ...bytesItem,
        source: { kind: "image-bytes", dataUrl: null, path: "/tmp/x.png" },
      }),
    ).toBe("/tmp/x.png");
  });
});

describe("attachmentLightboxItem — the strip's projection", () => {
  test("full bytes win, then the thumbnail, then the file, then nothing", () => {
    const store = createAtomBytesStore();
    store.put("full", {
      content: "AAAA",
      mediaType: "image/png",
      thumbnailDataUrl: "data:image/png;base64,THUMB",
      path: "/att/full.png",
    });
    store.put("thumb", { content: "", mediaType: "", thumbnailDataUrl: "data:image/png;base64,THUMB" });
    store.put("disk", { content: "", mediaType: "", path: "/docs/assets/a.png" });
    store.put("broken", { content: "", mediaType: "" });

    const full = attachmentLightboxItem(imageAtom("full"), store);
    expect(full.source).toEqual({
      kind: "image-bytes",
      dataUrl: "data:image/png;base64,AAAA",
      path: "/att/full.png",
    });
    expect(attachmentLightboxItem(imageAtom("thumb"), store).source).toEqual({
      kind: "image-bytes",
      dataUrl: "data:image/png;base64,THUMB",
    });
    expect(attachmentLightboxItem(imageAtom("disk"), store)).toEqual({
      key: "disk",
      title: "image-1",
      alt: "image-1",
      source: { kind: "image-path", path: "/docs/assets/a.png" },
    });
    expect(attachmentLightboxItem(imageAtom("broken"), store).source).toEqual({
      kind: "image-bytes",
      dataUrl: null,
    });
    expect(attachmentLightboxItem(imageAtom("absent"), store).source).toEqual({
      kind: "image-bytes",
      dataUrl: null,
    });
  });
});

describe("attachmentLightboxSource — items over the live store", () => {
  test("only image atoms become items", () => {
    const store = createAtomBytesStore();
    const source = attachmentLightboxSource(
      [imageAtom("a", "image-1"), fileAtom("f", "notes.zip"), imageAtom("b", "image-2")],
      store,
    );
    expect(source.getItems().map((i) => i.key)).toEqual(["a", "b"]);
  });

  test("the array is stable until an item changes, and a late thumbnail reaches it", () => {
    const store = createAtomBytesStore();
    const source = attachmentLightboxSource([imageAtom("a")], store);
    let notified = 0;
    const unsubscribe = source.subscribe(() => {
      notified += 1;
    });

    const before = source.getItems();
    expect(source.getItems()).toBe(before);
    expect(itemImageUrl(before[0] as PreviewLightboxItem)).toBeNull();

    store.put("a", { content: "", mediaType: "", thumbnailDataUrl: "data:image/png;base64,LATE" });
    expect(notified).toBe(1);
    const after = source.getItems();
    expect(after).not.toBe(before);
    expect(itemImageUrl(after[0] as PreviewLightboxItem)).toBe("data:image/png;base64,LATE");
    expect(source.getItems()).toBe(after);
    unsubscribe();
  });
});
