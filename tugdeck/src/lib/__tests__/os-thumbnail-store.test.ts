/**
 * os-thumbnail-store — the cache key carries a version, and a key is asked of
 * the host at most once.
 *
 * The host bridge is faked the way the page meets it: a `thumbnailPath`
 * handler under `webkit.messageHandlers` that records each post, and the
 * reply delivered through `__tugBridge.onThumbnail`.
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import {
  _resetOSThumbnailsForTest,
  onceOnScreen,
  osThumbnailFor,
  osThumbnailKey,
  requestOSThumbnail,
  subscribeToOSThumbnails,
} from "../os-thumbnail-store";

interface Posted {
  requestId: string;
  path: string;
  size: number;
}

type Scope = {
  webkit?: { messageHandlers?: Record<string, { postMessage(value: unknown): void }> };
  __tugBridge?: Record<string, unknown>;
};

const scope = globalThis as unknown as Scope;
let posted: Posted[] = [];
let savedWebkit: Scope["webkit"];

function reply(requestId: string, dataUrl: string | null): void {
  const member = scope.__tugBridge?.onThumbnail as (payload: unknown) => void;
  member({ requestId, dataUrl });
}

beforeEach(() => {
  _resetOSThumbnailsForTest();
  posted = [];
  savedWebkit = scope.webkit;
  scope.webkit = {
    messageHandlers: {
      thumbnailPath: { postMessage: (value: unknown) => posted.push(JSON.parse(value as string) as Posted) },
    },
  };
});

afterEach(() => {
  scope.webkit = savedWebkit;
  _resetOSThumbnailsForTest();
});

describe("osThumbnailKey", () => {
  test("no version keys on the path alone", () => {
    expect(osThumbnailKey("/a/chart.png")).toBe("/a/chart.png");
    expect(osThumbnailKey("/a/chart.png", "")).toBe("/a/chart.png");
  });

  test("two versions of one path are two keys, and neither is the bare path", () => {
    const first = osThumbnailKey("/a/chart.png", "toolu_1");
    const second = osThumbnailKey("/a/chart.png", "toolu_2");
    expect(first).not.toBe(second);
    expect(first).not.toBe("/a/chart.png");
  });

  test("a path and a version cannot run together into another pair's key", () => {
    expect(osThumbnailKey("/a/b", "c")).not.toBe(osThumbnailKey("/a/", "bc"));
  });
});

describe("requestOSThumbnail", () => {
  test("a key is asked once, and its answer is what every read returns", () => {
    requestOSThumbnail("/a/chart.png", 96, "toolu_1");
    requestOSThumbnail("/a/chart.png", 96, "toolu_1");
    expect(posted).toHaveLength(1);
    expect(posted[0]).toMatchObject({ path: "/a/chart.png", size: 96 });
    expect(osThumbnailFor("/a/chart.png", "toolu_1")).toBeNull();

    let notified = 0;
    const release = subscribeToOSThumbnails(() => notified++);
    reply(posted[0].requestId, "data:image/png;base64,AAAA");
    release();
    expect(notified).toBe(1);
    expect(osThumbnailFor("/a/chart.png", "toolu_1")).toBe("data:image/png;base64,AAAA");

    requestOSThumbnail("/a/chart.png", 96, "toolu_1");
    expect(posted).toHaveLength(1);
  });

  test("a new version of a rewritten file is asked again and keeps its own picture", () => {
    requestOSThumbnail("/a/chart.png", 96, "toolu_1");
    reply(posted[0].requestId, "data:image/png;base64,OLD");
    requestOSThumbnail("/a/chart.png", 96, "toolu_2");
    expect(posted).toHaveLength(2);
    reply(posted[1].requestId, "data:image/png;base64,NEW");
    expect(osThumbnailFor("/a/chart.png", "toolu_1")).toBe("data:image/png;base64,OLD");
    expect(osThumbnailFor("/a/chart.png", "toolu_2")).toBe("data:image/png;base64,NEW");
    expect(osThumbnailFor("/a/chart.png")).toBeNull();
  });

  test("no thumbnail settles to null and is not asked again", () => {
    requestOSThumbnail("/gone.png", 96, "v");
    reply(posted[0].requestId, null);
    requestOSThumbnail("/gone.png", 96, "v");
    expect(posted).toHaveLength(1);
    expect(osThumbnailFor("/gone.png", "v")).toBeNull();
  });

  test("without a host bridge nothing is asked", () => {
    scope.webkit = undefined;
    requestOSThumbnail("/a/chart.png", 96, "v");
    expect(posted).toHaveLength(0);
  });
});

describe("onceOnScreen", () => {
  test("runs at once where the page has no IntersectionObserver", () => {
    const saved = (globalThis as { IntersectionObserver?: unknown }).IntersectionObserver;
    (globalThis as { IntersectionObserver?: unknown }).IntersectionObserver = undefined;
    let runs = 0;
    onceOnScreen({} as Element, () => runs++);
    (globalThis as { IntersectionObserver?: unknown }).IntersectionObserver = saved;
    expect(runs).toBe(1);
  });

  test("runs at the first sighting only, and the release disconnects", () => {
    const saved = (globalThis as { IntersectionObserver?: unknown }).IntersectionObserver;
    let callback: (entries: { isIntersecting: boolean }[]) => void = () => {};
    let disconnects = 0;
    (globalThis as { IntersectionObserver?: unknown }).IntersectionObserver = class {
      constructor(cb: (entries: { isIntersecting: boolean }[]) => void) {
        callback = cb;
      }
      observe(): void {}
      disconnect(): void {
        disconnects++;
      }
    };
    let runs = 0;
    const release = onceOnScreen({} as Element, () => runs++);
    callback([{ isIntersecting: false }]);
    expect(runs).toBe(0);
    callback([{ isIntersecting: true }]);
    expect(runs).toBe(1);
    expect(disconnects).toBe(1);
    release();
    (globalThis as { IntersectionObserver?: unknown }).IntersectionObserver = saved;
    expect(disconnects).toBe(2);
  });
});
