/**
 * runLatched — one asynchronous step at a time behind a latch that clears
 * whether the step fulfils, rejects, or throws before it returns a promise.
 */

import { describe, expect, test } from "bun:test";
import { runLatched, type Latch } from "../single-flight-latch";

const settled = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

describe("runLatched", () => {
  test("a second run while the first is pending is swallowed", async () => {
    const latch: Latch = { current: false };
    let resolve!: (v: string) => void;
    const got: string[] = [];
    expect(runLatched(latch, () => new Promise<string>((r) => (resolve = r)), (v) => got.push(v), () => {})).toBe(true);
    expect(runLatched(latch, () => Promise.resolve("second"), (v) => got.push(v), () => {})).toBe(false);
    resolve("first");
    await settled();
    expect(got).toEqual(["first"]);
    expect(latch.current).toBe(false);
  });

  test("a rejection clears the latch and is reported, so the next run goes", async () => {
    const latch: Latch = { current: false };
    const failures: unknown[] = [];
    runLatched(latch, () => Promise.reject(new Error("lost")), () => {}, (r) => failures.push(r));
    await settled();
    expect(latch.current).toBe(false);
    expect(failures).toHaveLength(1);

    const got: string[] = [];
    expect(runLatched(latch, () => Promise.resolve("again"), (v) => got.push(v), () => {})).toBe(true);
    await settled();
    expect(got).toEqual(["again"]);
  });

  test("a step that throws before returning a promise is a rejection too", async () => {
    const latch: Latch = { current: false };
    const failures: unknown[] = [];
    runLatched(
      latch,
      () => {
        throw new Error("sync");
      },
      () => {},
      (r) => failures.push(r),
    );
    await settled();
    expect(latch.current).toBe(false);
    expect(failures).toHaveLength(1);
  });
});
