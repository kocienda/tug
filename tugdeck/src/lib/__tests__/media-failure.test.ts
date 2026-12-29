import { afterEach, describe, expect, test } from "bun:test";

import { mediaFailureOf, mediaFailureText, probeMediaFailure } from "@/lib/media-failure";

describe("mediaFailureOf", () => {
  test("a 404 or 410 is a file that is gone", () => {
    expect(mediaFailureOf(404)).toBe("missing");
    expect(mediaFailureOf(410)).toBe("missing");
  });

  test("any other answer, or none, is a file that could not be shown", () => {
    expect(mediaFailureOf(403)).toBe("unreadable");
    expect(mediaFailureOf(415)).toBe("unreadable");
    expect(mediaFailureOf(500)).toBe("unreadable");
    expect(mediaFailureOf(null)).toBe("unreadable");
  });
});

describe("mediaFailureText", () => {
  test("a missing file reads the same for images and video", () => {
    expect(mediaFailureText("missing", "image")).toBe("This file is no longer on disk.");
    expect(mediaFailureText("missing", "video")).toBe("This file is no longer on disk.");
  });

  test("an unreadable file names its kind", () => {
    expect(mediaFailureText("unreadable", "image")).toBe("This image couldn’t be loaded.");
    expect(mediaFailureText("unreadable", "video")).toBe("This video couldn’t be played.");
    expect(mediaFailureText("unreadable", "pdf")).toBe("This PDF couldn’t be opened.");
  });
});

describe("probeMediaFailure", () => {
  const realFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  function answer(status: number): void {
    globalThis.fetch = (async () => new Response(null, { status })) as unknown as typeof fetch;
  }

  test("asks the route with a HEAD and reads its status", async () => {
    let method: string | undefined;
    globalThis.fetch = (async (_url: string, init?: RequestInit) => {
      method = init?.method;
      return new Response(null, { status: 404 });
    }) as unknown as typeof fetch;
    expect(await probeMediaFailure("/api/fs/blob?path=%2Fw%2Fgone.png")).toBe("missing");
    expect(method).toBe("HEAD");
  });

  test("a file the route still serves could not be shown", async () => {
    answer(200);
    expect(await probeMediaFailure("/api/fs/blob?path=%2Fw%2Fbad.png")).toBe("unreadable");
  });

  test("a request that never answers could not be shown", async () => {
    globalThis.fetch = (async () => {
      throw new Error("offline");
    }) as unknown as typeof fetch;
    expect(await probeMediaFailure("/api/fs/blob?path=%2Fw%2Fclip.mp4")).toBe("unreadable");
  });
});
