/**
 * folder-store: one ask per path, the last reading kept over a failure and a
 * late reply, and every page asking again when the user's answer changes.
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { FolderStore, holdsProjects, parseFolder } from "@/lib/folder-store";
import { getTugbankClient, setTugbankClient } from "@/lib/tugbank-singleton";
import type { TugbankClient } from "@/lib/tugbank-client";

interface Ask {
  body: { path: string; answer?: string };
  reply: (folder: Record<string, unknown> | null) => Promise<void>;
}

const realFetch = globalThis.fetch;
const realClient = getTugbankClient();
let asks: Ask[] = [];

const settled = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

const folder = (path: string, over: Record<string, unknown> = {}) => ({
  path,
  kind: null,
  source: null,
  repositories: [],
  partial: false,
  ...over,
});

const HOLDER = folder("/code", {
  kind: "projects",
  source: "disk",
  repositories: [{ name: "tug", path: "/code/tug" }],
});

beforeEach(() => {
  asks = [];
  setTugbankClient(null);
  globalThis.fetch = ((_url: string, init: RequestInit) =>
    new Promise<Response>((resolve) => {
      asks.push({
        body: JSON.parse(init.body as string),
        reply: (answer) => {
          resolve(Response.json(answer ?? { error: "bad_path" }, { status: answer ? 200 : 400 }));
          return settled();
        },
      });
    })) as unknown as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
  setTugbankClient(realClient);
});

describe("reading", () => {
  test("the first read asks once, and the reading lands for every reader", async () => {
    const store = new FolderStore();
    let notified = 0;
    store.subscribe(() => (notified += 1));

    expect(store.read("/code")).toBeUndefined();
    expect(store.read("/code")).toBeUndefined();
    expect(asks.map((ask) => ask.body.path)).toEqual(["/code"]);

    await asks[0].reply(HOLDER);
    expect(notified).toBe(1);
    expect(holdsProjects(store.read("/code"))).toBe(true);
    expect(store.read("/code")).toBe(store.read("/code"));
    expect(asks).toHaveLength(1);
  });

  test("no path is not asked about", () => {
    expect(new FolderStore().read("")).toBeNull();
    expect(asks).toHaveLength(0);
  });

  test("a folder that could not be asked about is not asked again on every read", async () => {
    const store = new FolderStore();
    store.read("/code");
    await asks[0].reply(null);
    expect(store.read("/code")).toBeNull();
    expect(asks).toHaveLength(1);
  });

  test("a refresh keeps the last reading until it lands, and over a failure", async () => {
    const store = new FolderStore();
    store.read("/code");
    await asks[0].reply(HOLDER);
    void store.refresh("/code");
    expect(holdsProjects(store.read("/code"))).toBe(true);
    await asks[1].reply(null);
    expect(holdsProjects(store.read("/code"))).toBe(true);
  });

  test("a late reply does not replace a newer one", async () => {
    const store = new FolderStore();
    store.read("/code");
    void store.refresh("/code");
    await asks[1].reply(HOLDER);
    await asks[0].reply(folder("/code"));
    expect(holdsProjects(store.read("/code"))).toBe(true);
  });
});

describe("answering", () => {
  test("the answer rides the ask, and the reply is the new reading", async () => {
    const store = new FolderStore();
    store.read("/code");
    await asks[0].reply(folder("/code"));

    const answered = store.answer("/code", "projects");
    expect(asks[1].body).toEqual({ path: "/code", answer: "projects" });
    await asks[1].reply(folder("/code", { kind: "projects", source: "user" }));
    expect((await answered)?.source).toBe("user");
    expect(holdsProjects(store.read("/code"))).toBe(true);
  });

  test("an answer given on another page has this one ask again", async () => {
    let value: unknown = undefined;
    let changed: (domain: string) => void = () => {};
    setTugbankClient({
      get: () => (value === undefined ? undefined : { kind: "json", value }),
      onDomainChanged: (callback: (domain: string) => void) => {
        changed = callback;
        return () => {};
      },
    } as unknown as TugbankClient);
    const store = new FolderStore();
    store.read("/code");
    await asks[0].reply(folder("/code"));

    // Another setting in the domain, then another domain: nothing to ask.
    changed("dev.tugapp.app");
    changed("dev.tugapp.deck");
    expect(asks).toHaveLength(1);

    value = { path: "/code", kind: "projects" };
    changed("dev.tugapp.app");
    expect(asks.map((ask) => ask.body)).toEqual([{ path: "/code" }, { path: "/code" }]);
  });
});

describe("parseFolder", () => {
  test("an unknown kind is unknown, which is not where projects live", () => {
    const parsed = parseFolder(folder("/code", { kind: "monorepo" }));
    expect(parsed?.kind).toBeNull();
    expect(holdsProjects(parsed)).toBe(false);
    expect(parseFolder({ error: "denied" })).toBeNull();
  });
});
