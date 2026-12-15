/**
 * page-host.test.ts — a page with no host behind it asks the host for
 * nothing: every client of tugcast's `/api/*` routes answers its empty
 * answer without making a request, and a page with a host still asks.
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { fetchPathCompletions } from "@/lib/fs-complete";
import { HostFactsStore } from "@/lib/host-facts-store";
import { __setPageHasHostForTest, pageHasHost } from "@/lib/page-host";
import {
  __resetPromptHistoryOutbox,
  appendPromptHistory,
  fetchPromptHistoryPage,
  patchPromptAtomPath,
  pendingAppendCount,
} from "@/lib/prompt-history-api";

const realFetch = globalThis.fetch;
let requested: string[] = [];

beforeEach(() => {
  requested = [];
  globalThis.fetch = (async (url: string | URL | Request) => {
    requested.push(String(url));
    return { ok: true, status: 200, json: async () => ({}) } as unknown as Response;
  }) as unknown as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
  __setPageHasHostForTest(null);
  __resetPromptHistoryOutbox();
});

describe("pageHasHost", () => {
  test("a context with no document reads as having a host", () => {
    expect(pageHasHost()).toBe(true);
  });
});

describe("a page with no host", () => {
  beforeEach(() => __setPageHasHostForTest(false));

  test("host facts stay empty and are never fetched", async () => {
    const asked: string[] = [];
    const store = new HostFactsStore(async (url) => {
      asked.push(url);
      return { ok: true, json: async () => ({ hostname: "h", shell: "zsh" }) };
    });
    await store.ready();
    expect(asked).toEqual([]);
    expect(store.getSnapshot()).toBeNull();
  });

  test("path completion answers nothing", async () => {
    expect(await fetchPathCompletions("/proj", "p")).toEqual([]);
    expect(requested).toEqual([]);
  });

  test("prompt history reads an empty page, appends nothing and patches nothing", async () => {
    expect(await fetchPromptHistoryPage("s1")).toEqual({ entries: [], hasMore: false, before: null });
    const entry = {
      id: "e1",
      sessionId: "s1",
      projectPath: "/proj",
      route: ">",
      text: "hello",
      atoms: [],
      timestamp: 1,
    };
    expect(await appendPromptHistory(entry as Parameters<typeof appendPromptHistory>[0])).toBeNull();
    expect(pendingAppendCount()).toBe(0);
    expect(await patchPromptAtomPath("e1", "a1", "/p")).toBe(false);
    expect(requested).toEqual([]);
  });
});

describe("a page with a host", () => {
  test("still asks the host", async () => {
    const asked: string[] = [];
    const store = new HostFactsStore(async (url) => {
      asked.push(url);
      return { ok: true, json: async () => ({ hostname: "h", shell: "zsh" }) };
    });
    await store.ready();
    expect(asked).toEqual(["/api/host"]);
    expect(store.getSnapshot()?.hostname).toBe("h");
    await fetchPathCompletions("/proj", "p");
    expect(requested).toEqual(["/api/fs/complete?base=%2Fproj&partial=p&kind=directory"]);
  });
});
