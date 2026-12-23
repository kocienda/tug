/**
 * Unit tests for what a refused new project says: each reason tugcast names
 * reads as a sentence about the name or the folder, and git's own words are
 * passed on.
 */

import { describe, expect, it } from "bun:test";

import { newProjectRefusal } from "../new-project";

describe("newProjectRefusal", () => {
  const why = (error: unknown, detail?: unknown): string =>
    newProjectRefusal("/Users/k/Code", "atlas", error, detail);

  it("says what is wrong with the name or the folder", () => {
    expect(why("already_exists")).toBe("“atlas” already exists");
    expect(why("bad_name")).toBe("Can't use that name");
    expect(why("not_found")).toBe("Code doesn't exist");
    expect(why("inside_project")).toBe("Code is a project itself");
    expect(why("permission_denied")).toBe("No permission to write in Code");
    expect(why("no_git")).toBe("git isn't installed");
  });

  it("passes on what git said", () => {
    expect(why("git_failed", "fatal: no room")).toBe("git failed: fatal: no room");
    expect(why("git_failed")).toBe("git failed");
  });

  it("still says something when the reason is unknown", () => {
    expect(why(undefined)).toBe("Couldn't make the project");
  });
});
