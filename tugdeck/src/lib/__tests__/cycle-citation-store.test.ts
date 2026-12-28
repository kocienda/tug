/**
 * Pin the cache in front of `resolve_cycles`, as
 * `sketch-citation-store.test.ts` pins the one in front of `resolve_sketches`:
 * driven through the constructor's `send` seam, whose record is the store's
 * output.
 */

import { describe, expect, test } from "bun:test";

import { CycleCitationStore } from "@/lib/cycle-citation-store";
import { decodeResolveCyclesOk } from "@/protocol";

function storeWithWire() {
  const sent: { projectDir: string; ids: string[] }[] = [];
  const store = new CycleCitationStore((projectDir, ids) => {
    sent.push({ projectDir, ids: [...ids] });
    return true;
  });
  return { store, sent };
}

const flush = () => new Promise<void>((resolve) => queueMicrotask(resolve));

describe("cycle citation store", () => {
  test("asks once per id, batched per asking project", async () => {
    const { store, sent } = storeWithWire();
    store.request("/repo", "7a1b2c3d");
    store.request("/repo", "7a1b2c3e");
    store.request("/repo", "7a1b2c3d");
    store.request("/other", "7a1b2c3f");
    await flush();
    expect(sent).toEqual([
      { projectDir: "/repo", ids: ["7a1b2c3d", "7a1b2c3e"] },
      { projectDir: "/other", ids: ["7a1b2c3f"] },
    ]);
    store.request("/other", "7a1b2c3d");
    await flush();
    expect(sent.length).toBe(2);
  });

  test("caches the found and the missing, and names the ids that moved", () => {
    const { store } = storeWithWire();
    const notified: string[][] = [];
    store.subscribe((ids) => notified.push([...ids]));
    const reply = decodeResolveCyclesOk({
      action: "resolve_cycles_ok",
      project_dir: "/repo",
      found: [
        {
          id: "7a1b2c3d",
          name: "Finished work",
          project_dir: "/elsewhere",
          landed: 1,
          entries: 2,
          stubs: 3,
          questions: 1,
          checked: 3,
          items: 7,
          state: "closed",
        },
        // A row with no state it can read back is dropped by the decoder.
        { id: "7a1b2c3e", name: "x", project_dir: "/repo", state: "gone" },
      ],
      missing: ["00ff00ff"],
    });
    store.applyResolved(reply!);
    expect(store.getAnswer("7a1b2c3d")).toEqual({
      status: "found",
      name: "Finished work",
      projectDir: "/elsewhere",
      landed: 1,
      entries: 2,
      questions: 1,
      checked: 3,
      items: 7,
      stubs: 3,
      state: "closed",
    });
    expect(store.getAnswer("7a1b2c3e")).toEqual({ status: "pending" });
    expect(store.getAnswer("00ff00ff")).toEqual({ status: "missing" });
    expect(notified).toEqual([["7a1b2c3d", "00ff00ff"]]);
    // A finished cycle waiting to be moved is an answer like any other.
    const finished = decodeResolveCyclesOk({
      action: "resolve_cycles_ok",
      project_dir: "/repo",
      found: [{ id: "7a1b2c3e", name: "x", project_dir: "/repo", state: "finished", questions: 1, checked: 3, items: 7 }],
    });
    expect(finished!.found[0]).toMatchObject({ state: "finished", questions: 1, checked: 3, items: 7 });
  });

  test("a cached miss is not asked again", async () => {
    const { store, sent } = storeWithWire();
    store.applyResolved({ projectDir: "/repo", found: [], missing: ["00ff00ff"] });
    store.request("/repo", "00ff00ff");
    await flush();
    expect(sent).toEqual([]);
  });

  test("a refusal forgets the asks in flight without caching a miss", async () => {
    const { store, sent } = storeWithWire();
    store.request("/repo", "7a1b2c3d");
    await flush();
    store.applyFailed();
    expect(store.getAnswer("7a1b2c3d")).toEqual({ status: "pending" });
    store.request("/repo", "7a1b2c3d");
    await flush();
    expect(sent.length).toBe(2);
  });

  test("no transport claims nothing, so the next ask goes out", async () => {
    let up = false;
    const sent: string[][] = [];
    const store = new CycleCitationStore((_dir, ids) => {
      if (!up) return false;
      sent.push([...ids]);
      return true;
    });
    store.request("/repo", "7a1b2c3d");
    await flush();
    up = true;
    store.request("/repo", "7a1b2c3d");
    await flush();
    expect(sent).toEqual([["7a1b2c3d"]]);
  });

  test("forgetting on reconnect names every id it dropped", () => {
    const { store } = storeWithWire();
    store.applyResolved({ projectDir: "/repo", found: [], missing: ["00ff00ff"] });
    const notified: string[][] = [];
    store.subscribe((ids) => notified.push([...ids]));
    store.forgetAll();
    expect(notified).toEqual([["00ff00ff"]]);
    expect(store.getAnswer("00ff00ff")).toEqual({ status: "pending" });
  });
});
