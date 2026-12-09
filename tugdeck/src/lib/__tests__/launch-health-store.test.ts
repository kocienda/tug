/**
 * launch-health-store — narrowing the launch-health route's answer, and the
 * notice's words.
 */

import { describe, expect, test } from "bun:test";

import { claimLaunchNotice, launchNoticeMessage, listSteps, narrowLaunchHealth } from "@/lib/launch-health-store";

describe("narrowLaunchHealth", () => {
  test("accepts the route's answer", () => {
    expect(
      narrowLaunchHealth({
        status: "ok",
        skipped: [{ step: "moving snippets to jots", panic: "panicked at a.rs:1:1: boom" }],
        logDir: "/data/Logs",
      }),
    ).toEqual({
      skipped: [{ step: "moving snippets to jots", panic: "panicked at a.rs:1:1: boom" }],
      logDir: "/data/Logs",
    });
  });

  test("a clean launch has nothing skipped", () => {
    expect(narrowLaunchHealth({ status: "ok", skipped: [], logDir: "/d" })?.skipped).toEqual([]);
  });

  test("rejects a malformed answer", () => {
    expect(narrowLaunchHealth({ status: "ok", skipped: [{ step: "x" }], logDir: "/d" })).toBeNull();
    expect(narrowLaunchHealth({ status: "ok", skipped: "x", logDir: "/d" })).toBeNull();
    expect(narrowLaunchHealth({ status: "ok", skipped: [] })).toBeNull();
    expect(narrowLaunchHealth({ status: "error", message: "forbidden" })).toBeNull();
    expect(narrowLaunchHealth(null)).toBeNull();
  });
});

describe("the notice's words", () => {
  test("steps read as one phrase", () => {
    expect(listSteps(["a"])).toBe("a");
    expect(listSteps(["a", "b"])).toBe("a and b");
    expect(listSteps(["a", "b", "c"])).toBe("a, b and c");
  });

  test("the message names the steps and agrees with their number", () => {
    const one = launchNoticeMessage([{ step: "moving snippets to jots", panic: "" }]);
    expect(one).toContain("skipped moving snippets to jots and carried on");
    expect(one).toContain("what that step set up");
    const two = launchNoticeMessage([
      { step: "opening shell history", panic: "" },
      { step: "opening search history", panic: "" },
    ]);
    expect(two).toContain("skipped opening shell history and opening search history and carried on");
    expect(two).toContain("what those steps set up");
  });

  test("the notice is shown once a page", () => {
    expect(claimLaunchNotice()).toBe(true);
    expect(claimLaunchNotice()).toBe(false);
  });
});
