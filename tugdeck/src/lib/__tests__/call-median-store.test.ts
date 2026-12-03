/**
 * call-median-store — narrowing the call-median route's answer.
 */

import { describe, expect, test } from "bun:test";

import { narrowCallMedian } from "@/lib/call-median-store";

describe("narrowCallMedian", () => {
  test("accepts the route's answer", () => {
    expect(narrowCallMedian({ status: "ok", head: "cargo nextest", medianMs: 125_000, calls: 14 })).toEqual({
      head: "cargo nextest",
      medianMs: 125_000,
      calls: 14,
    });
  });

  test("a head with too few calls has no median", () => {
    expect(narrowCallMedian({ status: "ok", head: "just lint", medianMs: null, calls: 2 })?.medianMs).toBeNull();
  });

  test("rejects a malformed answer", () => {
    expect(narrowCallMedian({ status: "ok", head: "x", medianMs: 5, calls: "3" })).toBeNull();
    expect(narrowCallMedian({ status: "ok", head: "x", medianMs: "5", calls: 3 })).toBeNull();
    expect(narrowCallMedian({ status: "error", message: "no command" })).toBeNull();
    expect(narrowCallMedian(null)).toBeNull();
  });
});
