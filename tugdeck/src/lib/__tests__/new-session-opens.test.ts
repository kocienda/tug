/**
 * new-session-opens: what a stored answer reads as, and the project a new
 * session opens in without asking.
 */

import { describe, expect, test } from "bun:test";

import { newSessionProject, parseNewSessionOpens } from "@/lib/new-session-opens";

const WORKSPACE = ["/code/here", "/code/behind"];
const RECENTS = ["/code/elsewhere", "/code/here"];

describe("the stored answer", () => {
  test("last is last, and anything else asks", () => {
    expect(parseNewSessionOpens({ kind: "string", value: "last" })).toBe("last");
    expect(parseNewSessionOpens({ kind: "string", value: "ask" })).toBe("ask");
    expect(parseNewSessionOpens({ kind: "string", value: "newest" })).toBe("ask");
    expect(parseNewSessionOpens({ kind: "bool", value: true })).toBe("ask");
    expect(parseNewSessionOpens(undefined)).toBe("ask");
  });
});

describe("the project a new session opens in", () => {
  test("asking names none, whatever has been worked in", () => {
    expect(newSessionProject("ask", WORKSPACE, RECENTS)).toBe("");
  });

  test("the workspace's frontmost project leads the most recent one", () => {
    expect(newSessionProject("last", WORKSPACE, RECENTS)).toBe("/code/here");
  });

  test("an empty workspace opens in the most recent project", () => {
    expect(newSessionProject("last", [], RECENTS)).toBe("/code/elsewhere");
  });

  test("with nothing worked in there is none", () => {
    expect(newSessionProject("last", [], [])).toBe("");
  });
});
