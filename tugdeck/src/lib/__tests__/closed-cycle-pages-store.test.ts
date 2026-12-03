/**
 * The closed-cycle page store: one ask per project at a time, pages that
 * append without holding a cycle twice, and a refusal that lets the next
 * press ask again.
 */

import { describe, expect, test } from "bun:test";

import { ClosedCyclePagesStore } from "@/lib/closed-cycle-pages-store";
import type { CycleWire } from "@/lib/changeset-types";

const cycle = (id: string): CycleWire =>
  ({ id, name: id, created: "", updated: "", project_dir: "/p", entries: [], landed: 0 }) as CycleWire;

function storeWithLog(): { store: ClosedCyclePagesStore; asks: [string, number, number][] } {
  const asks: [string, number, number][] = [];
  const store = new ClosedCyclePagesStore((dir, offset, limit) => {
    asks.push([dir, offset, limit]);
    return true;
  });
  return { store, asks };
}

describe("closed-cycle pages", () => {
  test("a project is asked once while its page is on its way", () => {
    const { store, asks } = storeWithLog();
    store.request("/p", 20);
    store.request("/p", 20);
    expect(asks).toEqual([["/p", 20, 20]]);
    store.applyPage({ projectDir: "/p", offset: 20, cycles: [cycle("a")], more: 3 });
    store.request("/p", 21);
    expect(asks).toEqual([
      ["/p", 20, 20],
      ["/p", 21, 20],
    ]);
  });

  test("pages append, and a cycle already held is not held twice", () => {
    const { store } = storeWithLog();
    store.applyPage({ projectDir: "/p", offset: 20, cycles: [cycle("a"), cycle("b")], more: 5 });
    store.applyPage({ projectDir: "/p", offset: 22, cycles: [cycle("b"), cycle("c")], more: 3 });
    const held = store.getSnapshot().get("/p");
    expect(held?.cycles.map((c) => c.id)).toEqual(["a", "b", "c"]);
    expect(held?.more).toBe(3);
    expect(held?.next).toBe(24);
  });

  test("a refusal lets the next press ask again", () => {
    const { store, asks } = storeWithLog();
    store.request("/p", 20);
    store.applyFailed("/p");
    store.request("/p", 20);
    expect(asks.length).toBe(2);
  });

  test("a page landing changes the snapshot; forgetting clears it", () => {
    const { store } = storeWithLog();
    const before = store.getSnapshot();
    store.applyPage({ projectDir: "/p", offset: 20, cycles: [cycle("a")], more: 0 });
    expect(store.getSnapshot()).not.toBe(before);
    store.forgetAll();
    expect(store.getSnapshot().size).toBe(0);
  });
});
