/**
 * project-folders-store: what a reply is read as, and the last list kept over a
 * failure and a late reply.
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { parseProjectFolders, ProjectFoldersStore } from "@/lib/project-folders-store";

const CODE = {
  path: "/home/Code",
  kind: "holds",
  projects: 14,
  partial: false,
  worked: 6,
  last_worked: "/home/Code/meerkat",
};

const paths = (store: ProjectFoldersStore) => store.getSnapshot()?.map((folder) => folder.path);

describe("parsing", () => {
  test("a folder is read whole", () => {
    expect(parseProjectFolders({ folders: [CODE] })).toEqual([
      {
        path: "/home/Code",
        kind: "holds",
        projects: 14,
        partial: false,
        worked: 6,
        lastWorked: "/home/Code/meerkat",
      },
    ]);
  });

  test("a missing or odd detail reads as none", () => {
    const odd = { path: "/a", kind: "new", projects: "3", worked: -1, last_worked: 7 };
    expect(parseProjectFolders({ folders: [odd] })).toEqual([
      { path: "/a", kind: "new", projects: 0, partial: false, worked: 0, lastWorked: null },
    ]);
  });

  test("a folder that cannot be read is left out and the rest stand", () => {
    const folders = [null, "x", { kind: "holds" }, { path: "/a", kind: "odd" }, CODE];
    expect(parseProjectFolders({ folders })?.map((folder) => folder.path)).toEqual(["/home/Code"]);
  });

  test("what is not a reply is null, and an empty list is a list", () => {
    for (const body of [null, "x", [], {}, { folders: 3 }]) {
      expect(parseProjectFolders(body)).toBeNull();
    }
    expect(parseProjectFolders({ folders: [] })).toEqual([]);
  });
});

describe("reading", () => {
  const realFetch = globalThis.fetch;
  let replies: ((folders: unknown[] | null) => void)[] = [];

  beforeEach(() => {
    replies = [];
    globalThis.fetch = (() =>
      new Promise<Response>((resolve) => {
        replies.push((folders) =>
          resolve(Response.json({ folders }, { status: folders ? 200 : 500 })),
        );
      })) as unknown as typeof fetch;
  });

  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  test("nothing is known until the reply lands, and then every reader hears", async () => {
    const store = new ProjectFoldersStore();
    let heard = 0;
    store.subscribe(() => heard++);
    const asked = store.refresh();
    expect(store.getSnapshot()).toBeUndefined();
    replies[0]([CODE]);
    await asked;
    expect(paths(store)).toEqual(["/home/Code"]);
    expect(heard).toBe(1);
  });

  test("a first failure is null, and a later one keeps the list", async () => {
    const store = new ProjectFoldersStore();
    for (const [reply, expected] of [
      [null, undefined],
      [[CODE], ["/home/Code"]],
      [null, ["/home/Code"]],
    ] as const) {
      const asked = store.refresh();
      replies[replies.length - 1](reply as unknown[] | null);
      await asked;
      expect(paths(store)).toEqual(expected as string[] | undefined);
    }
  });

  test("an older reply landing late is dropped", async () => {
    const store = new ProjectFoldersStore();
    const first = store.refresh();
    const second = store.refresh();
    replies[1]([CODE]);
    await second;
    replies[0]([{ ...CODE, path: "/old" }]);
    await first;
    expect(paths(store)).toEqual(["/home/Code"]);
  });
});
