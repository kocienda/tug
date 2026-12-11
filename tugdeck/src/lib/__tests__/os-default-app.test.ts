/**
 * Pure-logic tests for what Open in Default App says. The host names the app
 * that opens a file; the button says that name, and the generic words until
 * it has one.
 */

import { describe, expect, test } from "bun:test";

import { openInDefaultAppLabel } from "../os-default-app";

describe("openInDefaultAppLabel", () => {
  test("names the app once the host has", () => {
    expect(openInDefaultAppLabel({ exists: true, appName: "Preview" })).toBe("Open in Preview");
  });

  test("says Default App before an answer, and when no app claims the file", () => {
    expect(openInDefaultAppLabel(undefined)).toBe("Open in Default App");
    expect(openInDefaultAppLabel({ exists: true, appName: null })).toBe("Open in Default App");
    expect(openInDefaultAppLabel({ exists: true, appName: "" })).toBe("Open in Default App");
    expect(openInDefaultAppLabel({ exists: false, appName: null })).toBe("Open in Default App");
  });
});
