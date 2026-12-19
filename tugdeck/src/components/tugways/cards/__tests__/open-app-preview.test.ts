/**
 * A card opens the app-wide preview on the lightbox items it already has:
 * each crosses by its key with no bytes, a pasted image's bytes are read from
 * the card's source only when the preview asks for them, the source is
 * followed while the preview is open, and a Delete reaches the caller with
 * the item it names.
 *
 * @covers tugdeck/src/components/tugways/cards/open-app-preview.ts
 */

import { afterEach, describe, expect, test } from "bun:test";

import { createTestBus, type TestBus } from "../../../../bus/test-bus";
import {
  answerPreview,
  askPreviewBytes,
  deliverPreviewOutcome,
  getPreviewBytes,
  getPreviewRequest,
  openPreview,
  previewBytesOf,
  resetPreviewRequestForTests,
  setPreviewBytesAsker,
  answerPreviewBytes,
  subscribePreviewOutcomes,
} from "../../../../lib/preview-request";
import {
  openAppPreview,
  openPathPreview,
  pathPreviewKey,
  previewItemOf,
  registerPreviewWalk,
} from "../open-app-preview";
import { annotationEntryFor } from "../../../../lib/annotator/registry";
import type { PreviewLightboxItem } from "../preview-lightbox";

const PASTE: PreviewLightboxItem = {
  key: "atom-1",
  title: "image-1",
  alt: "a pasted image",
  source: { kind: "image-bytes", dataUrl: "data:image/png;base64,AAAA", path: "/p/a.png" },
};
const SHOT: PreviewLightboxItem = { key: "tu-1", title: "shot.png", source: { kind: "image-path", path: "/p/shot.png", version: "tu-1" } };
const DOC: PreviewLightboxItem = { key: "tu-2", title: "doc.pdf", source: { kind: "pdf-path", path: "/p/doc.pdf" } };

let testBus: TestBus | null = null;

afterEach(() => {
  resetPreviewRequestForTests();
  testBus?.dispose();
  testBus = null;
});

/**
 * Stand up the shell's half in this page: the ask is opened as the shell
 * would, its bytes are asked of this card, and its outcome comes back here.
 */
function shell(): void {
  testBus = createTestBus();
  testBus.install(testBus.shell());
  setPreviewBytesAsker((question, atomId) => answerPreviewBytes(question.token, atomId));
  subscribePreviewOutcomes((question, outcome) => deliverPreviewOutcome(question.token, outcome));
}

describe("an item as it crosses", () => {
  test("a pasted image crosses by its key with no bytes; a path keeps its path and version", () => {
    expect(previewItemOf(PASTE)).toEqual({
      key: "atom-1",
      title: "image-1",
      alt: "a pasted image",
      source: { kind: "image-bytes", atomId: "atom-1", path: "/p/a.png" },
    });
    expect(previewItemOf(SHOT)).toEqual({ key: "tu-1", title: "shot.png", source: { kind: "image-path", path: "/p/shot.png", version: "tu-1" } });
    expect(previewItemOf(DOC)).toEqual({ key: "tu-2", title: "doc.pdf", source: { kind: "pdf-path", path: "/p/doc.pdf" } });
    const clip: PreviewLightboxItem = { key: "tu-3", title: "clip.mov", source: { kind: "video-path", path: "/p/clip.mov", version: "tu-3" } };
    expect(previewItemOf(clip)).toEqual({ key: "tu-3", title: "clip.mov", source: { kind: "video-path", path: "/p/clip.mov", version: "tu-3" } });
  });
});

describe("opening the preview from a card", () => {
  test("the bytes are read from the card's items only when asked", () => {
    shell();
    let reads = 0;
    const items = [SHOT, PASTE];
    const token = openAppPreview({
      cardId: "card-1",
      items: {
        subscribe: () => () => {},
        getItems: () => {
          reads += 1;
          return items;
        },
      },
      startIndex: 1,
    });
    openPreview({ cardId: "card-1", token, items: items.map(previewItemOf), startIndex: 1, canRemove: false, from: null });
    const seq = getPreviewRequest().seq;
    expect(JSON.stringify(getPreviewRequest().items), "no bytes cross with the items").not.toContain("base64");
    const before = reads;
    askPreviewBytes(seq, "atom-1");
    expect(reads, "the ask reads the card's items").toBeGreaterThan(before);
    expect(previewBytesOf(getPreviewBytes(), seq, "atom-1")).toBe("data:image/png;base64,AAAA");
  });

  test("a changed source reaches the open preview, and the close lets it go", () => {
    shell();
    let items: ReadonlyArray<PreviewLightboxItem> = [SHOT];
    const listeners = new Set<() => void>();
    const token = openAppPreview({
      cardId: "card-1",
      items: {
        subscribe: (listener) => {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
        getItems: () => items,
      },
    });
    openPreview({ cardId: "card-1", token, items: items.map(previewItemOf), startIndex: 0, canRemove: false, from: null });
    items = [SHOT, DOC];
    for (const listener of listeners) listener();
    expect(getPreviewRequest().items.map((item) => item.key)).toEqual(["tu-1", "tu-2"]);
    answerPreview(getPreviewRequest().seq, { kind: "closed", index: 0 });
    expect(listeners.size).toBe(0);
  });

  test("Delete reaches the caller with the item it names", () => {
    shell();
    const removed: string[] = [];
    const token = openAppPreview({
      cardId: "card-1",
      items: [SHOT, PASTE],
      onRemove: (item) => removed.push(item.key),
    });
    openPreview({ cardId: "card-1", token, items: [SHOT, PASTE].map(previewItemOf), startIndex: 0, canRemove: true, from: null });
    expect(getPreviewRequest().canRemove).toBe(true);
    answerPreview(getPreviewRequest().seq, { kind: "remove", index: 1 });
    expect(removed).toEqual(["atom-1"]);
  });
});

describe("a path in prose opens its own file", () => {
  /** A card's page beside the shell's, and every ask it has sent, once carried. */
  function card(): () => Promise<string> {
    testBus = createTestBus();
    testBus.shell();
    testBus.install(testBus.body("card-1"));
    return async () => {
      await testBus?.flush();
      return JSON.stringify(testBus?.frames().map((frame) => frame.envelope) ?? []);
    };
  }

  test("an image path opens that file alone, keyed as the chip beside it is", async () => {
    const sent = card();
    openPathPreview({ path: "/p/chart.png", kind: "image", cardId: "card-1" });
    const asked = await sent();
    expect(asked).toContain(JSON.stringify(pathPreviewKey("/p/chart.png")));
    expect(asked).toContain(JSON.stringify({ kind: "image-path", path: "/p/chart.png" }));
  });

  test("inside a registered walk, a path's chip opens the walk on its item", async () => {
    const sent = card();
    const key = pathPreviewKey("/p/chart.png", "m1");
    const chip = {
      getAttribute: (name: string) => (name === "data-preview-key" ? key : null),
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 10, height: 10, right: 10, bottom: 10, x: 0, y: 0 }),
      closest: () => null,
    };
    const mark = { querySelector: () => chip } as unknown as Element;
    const root = { contains: (node: unknown) => node === mark } as unknown as Element;
    const walk: PreviewLightboxItem[] = [
      SHOT,
      { key, title: "chart.png", source: { kind: "image-path", path: "/p/chart.png", version: "m1" } },
    ];
    const release = registerPreviewWalk(root, { subscribe: () => () => {}, getItems: () => walk });
    openPathPreview({ path: "/p/chart.png", kind: "image", element: mark, cardId: "card-1" });
    release();
    const asked = await sent();
    expect(asked, "the walk's other items go with it").toContain(JSON.stringify("tu-1"));
    expect(asked).toContain('"startIndex":1');
  });

  test("a click on an image or a PDF path opens the preview; any other file does not", async () => {
    const sent = card();
    const click = annotationEntryFor("file-path")?.primaryClick;
    expect(click).toBeFunction();
    click?.({ kind: "file-path", path: "/p/report.pdf" }, { hostCardId: "card-1" });
    const opened = await sent();
    expect(opened).toContain(JSON.stringify({ kind: "pdf-path", path: "/p/report.pdf" }));
    click?.({ kind: "file-path", path: "/p/notes.md" }, { hostCardId: "card-1" });
    expect(await sent(), "a text file opens no preview").not.toContain("notes.md");
  });
});
