/**
 * The app-wide preview's question: one numbered question at a time, a later
 * ask replaces an open one and its card hears so, an answer names the
 * question it answers, and the page that draws it adopts the shell's copy.
 * A close is held, a bounded time, for the card to say where the thumbnail
 * of the item on show stands, so the zoom can run back to it; and the card's
 * answer is measured in its page and converted to window points. A pasted
 * image's bytes are asked of its card only when it comes up, once per
 * question, and the card's list stays live while the preview is open.
 *
 * @covers tugdeck/src/lib/preview-request.ts
 */

import { afterEach, describe, expect, test } from "bun:test";
import { createTestBus, type TestBus } from "../../bus/test-bus";
import {
  adoptPreviewBytes,
  adoptPreviewRequest,
  answerPreview,
  answerPreviewBytes,
  answerPreviewLocate,
  askPreviewBytes,
  deliverPreviewOutcome,
  getPreviewBytes,
  getPreviewRequest,
  previewBytesOf,
  openPreview,
  PREVIEW_LOCATE_BOUND_MS,
  requestPreview,
  resetPreviewRequestForTests,
  setPreviewAnswerSink,
  setPreviewBytes,
  setPreviewBytesAsker,
  setPreviewBytesWantSink,
  setPreviewDestination,
  setPreviewLocator,
  setPreviewTimerForTests,
  subscribePreviewOutcomes,
  subscribePreviewBytes,
  subscribePreviewRequest,
  updatePreview,
  updatePreviewItems,
  wantPreviewBytes,
  wireItem,
  type PreviewAsk,
  type PreviewItem,
  type PreviewOutcome,
  type PreviewRequest,
} from "../preview-request";

const SHOT: PreviewItem = { key: "a", title: "shot.png", source: { kind: "image-path", path: "/p/shot.png", version: "3" } };
const DOC: PreviewItem = { key: "b", title: "doc.pdf", source: { kind: "pdf-path", path: "/p/doc.pdf" } };
const CLIP: PreviewItem = { key: "v", title: "clip.mp4", source: { kind: "video-path", path: "/p/clip.mp4", version: "4" } };
const PASTE: PreviewItem = { key: "c", title: "Pasted image", source: { kind: "image-bytes", atomId: "atom-1" } };

function ask(overrides: Partial<PreviewAsk> = {}): PreviewAsk {
  return {
    cardId: "card-1",
    token: "card-1:1",
    items: [SHOT, DOC, PASTE],
    startIndex: 1,
    canRemove: false,
    from: { top: 10, left: 20, width: 30, height: 40 },
    ...overrides,
  };
}

function outcomes(): Array<{ question: PreviewRequest; outcome: PreviewOutcome }> {
  const heard: Array<{ question: PreviewRequest; outcome: PreviewOutcome }> = [];
  subscribePreviewOutcomes((question, outcome) => heard.push({ question, outcome }));
  return heard;
}

/** A clock the test runs by hand: the bound fires only when told to. */
function handClock(): { fire: () => void; armed: () => number[] } {
  const timers: Array<{ fn: () => void; ms: number; live: boolean }> = [];
  setPreviewTimerForTests((fn, ms) => {
    const entry = { fn, ms, live: true };
    timers.push(entry);
    return () => {
      entry.live = false;
    };
  });
  return {
    fire: () => {
      for (const entry of timers.splice(0)) if (entry.live) entry.fn();
    },
    armed: () => timers.filter((t) => t.live).map((t) => t.ms),
  };
}

let testBus: TestBus | null = null;

afterEach(() => {
  resetPreviewRequestForTests();
  testBus?.dispose();
  testBus = null;
});

describe("the preview question", () => {
  test("an ask opens a numbered question with its card, token, items and rect", () => {
    openPreview(ask());
    const question = getPreviewRequest();
    expect(question).toEqual({
      open: true,
      seq: 1,
      cardId: "card-1",
      token: "card-1:1",
      items: [SHOT, DOC, PASTE],
      startIndex: 1,
      canRemove: false,
      from: { top: 10, left: 20, width: 30, height: 40 },
      closing: false,
      to: null,
    });
  });

  test("the start index is clamped to the items", () => {
    openPreview(ask({ startIndex: 9 }));
    expect(getPreviewRequest().startIndex).toBe(2);
    openPreview(ask({ startIndex: -4 }));
    expect(getPreviewRequest().startIndex).toBe(0);
  });

  test("an ask with no items opens nothing", () => {
    openPreview(ask({ items: [] }));
    expect(getPreviewRequest().open).toBe(false);
  });

  test("a later ask replaces an open one, and the replaced card hears it was superseded", () => {
    const heard = outcomes();
    openPreview(ask());
    openPreview(ask({ cardId: "card-2", token: "card-2:1" }));
    expect(getPreviewRequest()).toMatchObject({ open: true, seq: 2, cardId: "card-2" });
    expect(heard).toHaveLength(1);
    expect(heard[0].question.token).toBe("card-1:1");
    expect(heard[0].outcome).toEqual({ kind: "superseded" });
  });

  test("closed on item k closes the question and goes to its card", () => {
    const heard = outcomes();
    openPreview(ask());
    expect(answerPreview(1, { kind: "closed", index: 2 })).toBe(true);
    expect(getPreviewRequest().open).toBe(false);
    expect(heard.map((h) => [h.question.token, h.outcome])).toEqual([["card-1:1", { kind: "closed", index: 2 }]]);
  });

  test("remove item k closes the question and asks its card to remove", () => {
    const heard = outcomes();
    openPreview(ask({ canRemove: true }));
    answerPreview(1, { kind: "remove", index: 0 });
    expect(heard[0].outcome).toEqual({ kind: "remove", index: 0 });
  });

  test("an answer that names another question is dropped", () => {
    const heard = outcomes();
    openPreview(ask());
    openPreview(ask({ token: "card-1:2" }));
    expect(answerPreview(1, { kind: "closed", index: 0 })).toBe(false);
    expect(getPreviewRequest()).toMatchObject({ open: true, seq: 2 });
    expect(heard.map((h) => h.outcome.kind)).toEqual(["superseded"]);
  });

  test("an answer after the close is dropped", () => {
    openPreview(ask());
    answerPreview(1, { kind: "closed", index: 0 });
    expect(answerPreview(1, { kind: "closed", index: 0 })).toBe(false);
  });

  test("an answer's index is clamped to the question's items", () => {
    const heard = outcomes();
    openPreview(ask());
    answerPreview(1, { kind: "closed", index: 7 });
    expect(heard[0].outcome).toEqual({ kind: "closed", index: 2 });
  });

  test("the page that draws the preview sends its answer through the sink, and stands closing", () => {
    const sent: Array<[number, unknown]> = [];
    setPreviewAnswerSink((seq, answer) => sent.push([seq, answer]));
    adoptPreviewRequest({ ...getPreviewRequest(), open: true, seq: 5, items: [SHOT], token: "t" });
    answerPreview(5, { kind: "closed", index: 0 });
    expect(sent).toEqual([[5, { kind: "closed", index: 0 }]]);
    expect(getPreviewRequest()).toMatchObject({ open: true, closing: true });
    expect(answerPreview(5, { kind: "closed", index: 0 }), "a closing question takes no second answer").toBe(false);
    adoptPreviewRequest({ ...getPreviewRequest(), open: false, closing: false });
    expect(getPreviewRequest().open).toBe(false);
  });

  test("adopting the same question again notifies nothing", () => {
    let notified = 0;
    const release = subscribePreviewRequest(() => {
      notified += 1;
    });
    const question: PreviewRequest = { ...getPreviewRequest(), open: true, seq: 3, items: [SHOT, DOC] };
    adoptPreviewRequest(question);
    adoptPreviewRequest({ ...question, items: [{ ...SHOT }, { ...DOC }] });
    release();
    expect(notified).toBe(1);
  });
});

describe("the close's run back", () => {
  test("a close asks where the item now on show stands, and runs back to the rect the card gives", () => {
    const clock = handClock();
    const asked: Array<[string, number]> = [];
    setPreviewLocator((question, index) => {
      asked.push([question.token, index]);
      return true;
    });
    openPreview(ask());
    answerPreview(1, { kind: "closed", index: 2 });
    expect(asked, "the item on show, which paging moved off the one opened on").toEqual([["card-1:1", 2]]);
    expect(getPreviewRequest()).toMatchObject({ open: true, closing: true, to: null });
    expect(clock.armed()).toEqual([PREVIEW_LOCATE_BOUND_MS]);
    setPreviewDestination("card-1:1", { top: 1, left: 2, width: 3, height: 4 });
    expect(getPreviewRequest()).toMatchObject({ open: false, closing: false, to: { top: 1, left: 2, width: 3, height: 4 } });
    expect(clock.armed(), "the bound is called off").toEqual([]);
  });

  test("a card with nothing on screen closes it with the fade alone", () => {
    handClock();
    setPreviewLocator(() => true);
    openPreview(ask());
    answerPreview(1, { kind: "closed", index: 0 });
    setPreviewDestination("card-1:1", null);
    expect(getPreviewRequest()).toMatchObject({ open: false, to: null });
  });

  test("past the bound it closes with none, and a rect that arrives after is dropped", () => {
    const clock = handClock();
    setPreviewLocator(() => true);
    openPreview(ask());
    answerPreview(1, { kind: "closed", index: 0 });
    clock.fire();
    expect(getPreviewRequest()).toMatchObject({ open: false, to: null });
    setPreviewDestination("card-1:1", { top: 1, left: 2, width: 3, height: 4 });
    expect(getPreviewRequest().to).toBeNull();
  });

  test("a rect for another ask leaves the close waiting", () => {
    handClock();
    setPreviewLocator(() => true);
    openPreview(ask());
    answerPreview(1, { kind: "closed", index: 0 });
    setPreviewDestination("card-9:1", { top: 1, left: 2, width: 3, height: 4 });
    expect(getPreviewRequest()).toMatchObject({ open: true, closing: true, to: null });
  });

  test("a removal, or a close no run would follow, closes at once and asks nothing", () => {
    const asked: number[] = [];
    setPreviewLocator((_q, index) => {
      asked.push(index);
      return false;
    });
    openPreview(ask({ canRemove: true }));
    answerPreview(1, { kind: "closed", index: 0 });
    expect(getPreviewRequest().open, "reduced motion: the locator declines").toBe(false);
    setPreviewLocator((_q, index) => {
      asked.push(index);
      return true;
    });
    openPreview(ask({ canRemove: true }));
    answerPreview(2, { kind: "remove", index: 1 });
    expect(getPreviewRequest().open).toBe(false);
    expect(asked).toEqual([0]);
  });

  test("a card answers with its thumbnail measured in its page, set as the destination in window points", () => {
    handClock();
    testBus = createTestBus();
    const shell = testBus.shell();
    testBus.install(shell);
    const thumb = { getBoundingClientRect: () => ({ top: 40, left: 50, width: 60, height: 30 }) } as unknown as Element;
    const located: number[] = [];
    const token = requestPreview({
      cardId: "card-7",
      items: [SHOT, DOC],
      locate: (index) => {
        located.push(index);
        return index === 1 ? thumb : null;
      },
    });
    openPreview(ask({ cardId: "card-7", token }));
    setPreviewLocator((question, index) => {
      answerPreviewLocate(question.token, index);
      return true;
    });
    answerPreview(getPreviewRequest().seq, { kind: "closed", index: 1 });
    expect(located).toEqual([1]);
    // The shell draws this card in its own page, so its rect stands as read.
    expect(getPreviewRequest()).toMatchObject({ open: false, to: { top: 40, left: 50, width: 60, height: 30 } });
  });

  test("a card whose thumbnail is gone, or that cannot say, answers none", () => {
    handClock();
    testBus = createTestBus();
    testBus.install(testBus.shell());
    const token = requestPreview({ cardId: "card-7", items: [SHOT], locate: () => null });
    openPreview(ask({ cardId: "card-7", token }));
    setPreviewLocator((question, index) => {
      answerPreviewLocate(question.token, index);
      return true;
    });
    answerPreview(getPreviewRequest().seq, { kind: "closed", index: 0 });
    expect(getPreviewRequest()).toMatchObject({ open: false, to: null });
  });
});

describe("pasted-image bytes on demand", () => {
  const PASTE_2: PreviewItem = { key: "d", title: "Pasted image 2", source: { kind: "image-bytes", atomId: "atom-2" } };

  /** The shell's asks of the card, as (token, atom) pairs. */
  function asker(): string[] {
    const asked: string[] = [];
    setPreviewBytesAsker((question, atomId) => asked.push(`${question.token}/${atomId}`));
    return asked;
  }

  test("opening sends no bytes; the item on show is asked for once, and its answer is kept beside the question", () => {
    const asked = asker();
    openPreview(ask({ items: [SHOT, PASTE, PASTE_2] }));
    expect(asked, "nothing is asked at the open").toEqual([]);
    expect(getPreviewBytes()).toEqual({ seq: 1, entries: [] });
    wantPreviewBytes(1, "atom-1");
    wantPreviewBytes(1, "atom-1");
    expect(asked, "the second want asks nothing").toEqual(["card-1:1/atom-1"]);
    setPreviewBytes("card-1:1", "atom-1", "data:image/png;base64,AAAA");
    expect(previewBytesOf(getPreviewBytes(), 1, "atom-1")).toBe("data:image/png;base64,AAAA");
    expect(previewBytesOf(getPreviewBytes(), 1, "atom-2"), "never asked: none given").toBeUndefined();
    expect(previewBytesOf(getPreviewBytes(), 2, "atom-1"), "another question's bytes are not these").toBeUndefined();
  });

  test("an atom the question does not list, a past question, or one answered is not asked for", () => {
    const asked = asker();
    openPreview(ask({ items: [SHOT, PASTE] }));
    expect(askPreviewBytes(1, "atom-9")).toBe(false);
    expect(askPreviewBytes(0, "atom-1")).toBe(false);
    answerPreview(1, { kind: "closed", index: 0 });
    expect(askPreviewBytes(1, "atom-1")).toBe(false);
    expect(asked).toEqual([]);
  });

  test("an answer for another ask, or for an atom never asked, is dropped", () => {
    asker();
    openPreview(ask({ items: [PASTE, PASTE_2] }));
    wantPreviewBytes(1, "atom-1");
    setPreviewBytes("card-2:1", "atom-1", "data:x");
    setPreviewBytes("card-1:1", "atom-2", "data:y");
    expect(getPreviewBytes().entries).toEqual([]);
  });

  test("a later question starts with no bytes and asks again", () => {
    const asked = asker();
    openPreview(ask({ items: [PASTE] }));
    wantPreviewBytes(1, "atom-1");
    setPreviewBytes("card-1:1", "atom-1", "data:x");
    openPreview(ask({ token: "card-1:2", items: [PASTE] }));
    expect(getPreviewBytes()).toEqual({ seq: 2, entries: [] });
    wantPreviewBytes(2, "atom-1");
    expect(asked).toEqual(["card-1:1/atom-1", "card-1:2/atom-1"]);
  });

  test("a page that is not the shell sends its want on", () => {
    const wanted: string[] = [];
    setPreviewBytesWantSink((seq, atomId) => wanted.push(`${seq}/${atomId}`));
    wantPreviewBytes(4, "atom-1");
    expect(wanted).toEqual(["4/atom-1"]);
  });

  test("adopting the shell's bytes publishes only a change", () => {
    let heard = 0;
    subscribePreviewBytes(() => {
      heard += 1;
    });
    const bytes = { seq: 3, entries: [{ atomId: "atom-1", dataUrl: "data:x" }] };
    adoptPreviewBytes(bytes);
    adoptPreviewBytes({ seq: 3, entries: [{ atomId: "atom-1", dataUrl: "data:x" }] });
    expect(heard).toBe(1);
    adoptPreviewBytes({ seq: 3, entries: [{ atomId: "atom-1", dataUrl: null }] });
    expect(heard).toBe(2);
  });

  test("the card answers from its provider, at once or when its promise settles, and none when it fails", async () => {
    testBus = createTestBus();
    testBus.install(testBus.shell());
    asker();
    const token = requestPreview({
      cardId: "card-7",
      items: [PASTE, PASTE_2],
      bytes: (atomId) => {
        if (atomId === "atom-1") return "data:now";
        if (atomId === "atom-2") return Promise.resolve("data:later");
        throw new Error("gone");
      },
    });
    openPreview(ask({ cardId: "card-7", token, items: [PASTE, PASTE_2, { ...PASTE, key: "e", source: { kind: "image-bytes", atomId: "atom-3" } }] }));
    for (const atomId of ["atom-1", "atom-2", "atom-3"]) askPreviewBytes(getPreviewRequest().seq, atomId);
    answerPreviewBytes(token, "atom-1");
    answerPreviewBytes(token, "atom-3");
    expect(getPreviewBytes().entries).toEqual([
      { atomId: "atom-1", dataUrl: "data:now" },
      { atomId: "atom-3", dataUrl: null },
    ]);
    answerPreviewBytes(token, "atom-2");
    await Promise.resolve();
    expect(previewBytesOf(getPreviewBytes(), getPreviewRequest().seq, "atom-2")).toBe("data:later");
  });
});

describe("a live list", () => {
  test("the card's changed list replaces the open question's items, under the same number", () => {
    openPreview(ask({ items: [SHOT] }));
    expect(updatePreview("card-1:1", [SHOT, DOC])).toBe(true);
    expect(getPreviewRequest()).toMatchObject({ open: true, seq: 1, items: [SHOT, DOC] });
    expect(updatePreview("card-2:1", [DOC]), "another ask's list").toBe(false);
    answerPreview(1, { kind: "closed", index: 0 });
    expect(updatePreview("card-1:1", [DOC]), "an answered question").toBe(false);
    expect(getPreviewRequest().items).toEqual([SHOT, DOC]);
  });

  test("bytes stay for listed images; one the card had none for, or one dropped, is asked again", () => {
    const asked: string[] = [];
    setPreviewBytesAsker((_q, atomId) => asked.push(atomId));
    const PASTE_2: PreviewItem = { key: "d", title: "Pasted image 2", source: { kind: "image-bytes", atomId: "atom-2" } };
    openPreview(ask({ items: [PASTE, PASTE_2] }));
    wantPreviewBytes(1, "atom-1");
    wantPreviewBytes(1, "atom-2");
    setPreviewBytes("card-1:1", "atom-1", "data:x");
    setPreviewBytes("card-1:1", "atom-2", null);
    updatePreview("card-1:1", [PASTE, PASTE_2, SHOT]);
    expect(getPreviewBytes().entries).toEqual([{ atomId: "atom-1", dataUrl: "data:x" }]);
    wantPreviewBytes(1, "atom-1");
    wantPreviewBytes(1, "atom-2");
    expect(asked, "only the image with none is asked again").toEqual(["atom-1", "atom-2", "atom-2"]);
    updatePreview("card-1:1", [SHOT]);
    expect(getPreviewBytes().entries, "an image no longer listed loses its bytes").toEqual([]);
  });

  test("an empty list closes the question, as closed on its first item", () => {
    const heard = outcomes();
    openPreview(ask());
    updatePreview("card-1:1", []);
    expect(getPreviewRequest().open).toBe(false);
    expect(heard.map((h) => h.outcome)).toEqual([{ kind: "closed", index: 0 }]);
  });

  test("a card that follows its list publishes each change until the preview closes", () => {
    testBus = createTestBus();
    testBus.install(testBus.shell());
    let items: readonly PreviewItem[] = [SHOT];
    const listeners = new Set<() => void>();
    const change = (next: readonly PreviewItem[]): void => {
      items = next;
      for (const listener of listeners) listener();
    };
    subscribePreviewOutcomes((question, outcome) => deliverPreviewOutcome(question.token, outcome));
    const token = requestPreview({
      cardId: "card-7",
      items,
      follow: {
        subscribe: (listener) => {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
        getItems: () => items,
      },
    });
    openPreview(ask({ cardId: "card-7", token, items }));
    change([SHOT, DOC]);
    expect(getPreviewRequest().items).toEqual([SHOT, DOC]);
    answerPreview(getPreviewRequest().seq, { kind: "closed", index: 1 });
    expect(listeners.size, "the close stops the following").toBe(0);
  });

  test("a card's republish in the shell's own page goes straight to the question", () => {
    testBus = createTestBus();
    testBus.install(testBus.shell());
    openPreview(ask({ items: [SHOT] }));
    updatePreviewItems("card-1:1", [DOC]);
    expect(getPreviewRequest().items).toEqual([DOC]);
  });
});

describe("an item on the wire", () => {
  test("keeps every field the item has and adds none", () => {
    expect(JSON.parse(JSON.stringify(wireItem(SHOT)))).toEqual(SHOT);
    expect(JSON.parse(JSON.stringify(wireItem(DOC)))).toEqual(DOC);
    expect(JSON.parse(JSON.stringify(wireItem(CLIP)))).toEqual(CLIP);
    expect(JSON.parse(JSON.stringify(wireItem(PASTE)))).toEqual(PASTE);
  });
});
