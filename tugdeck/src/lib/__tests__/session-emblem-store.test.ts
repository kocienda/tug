/**
 * A line's own emblem: seeded from the rows that carry it, never cleared by a
 * row that lacks it, and read onto the session's identity by its line.
 */

import { describe, expect, test } from "bun:test";

import { sessionEmblemStore } from "@/lib/session-emblem-store";
import { composeSessionIdentity, resolveSessionIdentity } from "@/lib/session-identity";

describe("sessionEmblemStore", () => {
  test("takes a real emblem, ignores a blank one, and takes a change", () => {
    const line = "emblem-line-0001";
    expect(sessionEmblemStore.getEmblem(line)).toBeNull();

    sessionEmblemStore.seedEmblem(line, "anchor");
    expect(sessionEmblemStore.getEmblem(line)).toBe("anchor");

    const version = sessionEmblemStore.getVersion();
    sessionEmblemStore.seedEmblem(line, null);
    sessionEmblemStore.seedEmblem(line, undefined);
    sessionEmblemStore.seedEmblem(line, "  ");
    sessionEmblemStore.seedEmblem(line, "anchor");
    expect(sessionEmblemStore.getEmblem(line)).toBe("anchor");
    expect(sessionEmblemStore.getVersion()).toBe(version);

    sessionEmblemStore.seedEmblem(line, "bolt");
    expect(sessionEmblemStore.getEmblem(line)).toBe("bolt");
    expect(sessionEmblemStore.getVersion()).toBe(version + 1);
  });
});

describe("the identity's emblem", () => {
  test("is the line's own, or null when none is known", () => {
    const base = { sessionId: "s", name: null, synopsis: null, tag: "odd-kiln" };
    expect(composeSessionIdentity(base).emblem).toBeNull();
    expect(composeSessionIdentity({ ...base, emblem: " fish " }).emblem).toBe("fish");
  });

  test("resolves through the store by the session's line", () => {
    const session = "bbbbbbbb-0000-4000-8000-000000000042";
    expect(resolveSessionIdentity(session).emblem).toBeNull();
    sessionEmblemStore.seedEmblem(session, "pine");
    expect(resolveSessionIdentity(session).emblem).toBe("pine");
  });
});
