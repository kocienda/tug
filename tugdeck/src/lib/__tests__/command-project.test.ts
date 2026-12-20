/**
 * command-project.test.ts — the project a slash command's arguments name.
 *
 * The rule Open in New Session reads: a command whose `@` arguments lie in
 * one checkout other than the origin card's opens there; anything else opens
 * on the origin's project, as it always did.
 */

import { describe, expect, test } from "bun:test";

import {
  CheckoutStore,
  commandPathArguments,
  decideCommandProject,
  projectName,
  type CheckoutLookup,
} from "@/lib/command-project";

const HOME = "/Users/tito";

/** Arthur and Meerkat side by side, and a scratch file in neither. */
const CHECKOUTS: Record<string, string | null> = {
  "/Users/tito/src/arthur/briefs/fix-sync-brief.md": "/Users/tito/src/arthur",
  "/Users/tito/src/arthur/notes.md": "/Users/tito/src/arthur",
  "/Users/tito/src/meerkat/briefs/tidy-logs-brief.md": "/Users/tito/src/meerkat",
  "/Users/tito/src/meerkat": "/Users/tito/src/meerkat",
  "/Users/tito/src/meerkat/app": "/Users/tito/src/meerkat",
  "/tmp/scratch/scratch-brief.md": null,
};

const lookup: CheckoutLookup = (path) => CHECKOUTS[path];

const decide = (args: string, origin = "/Users/tito/src/meerkat") =>
  decideCommandProject(args, origin, HOME, lookup);

describe("commandPathArguments", () => {
  test("reads each @ argument, without the @ or trailing punctuation", () => {
    expect(commandPathArguments("fix-sync @~/src/arthur/x.md, @/a/b.md)")).toEqual([
      "~/src/arthur/x.md",
      "/a/b.md",
    ]);
    expect(commandPathArguments("the last three commits")).toEqual([]);
    expect(commandPathArguments("@ alone")).toEqual([]);
  });
});

describe("decideCommandProject", () => {
  test("a brief in another checkout opens there (Tito's case)", () => {
    expect(decide("fix-sync @~/src/arthur/briefs/fix-sync-brief.md")).toEqual({
      kind: "elsewhere",
      projectDir: "/Users/tito/src/arthur",
      name: "arthur",
    });
    expect(decide("fix-sync @/Users/tito/src/arthur/briefs/fix-sync-brief.md").kind).toBe(
      "elsewhere",
    );
  });

  test("a brief in the origin's own checkout stays here", () => {
    expect(decide("tidy-logs @~/src/meerkat/briefs/tidy-logs-brief.md")).toEqual({ kind: "here" });
  });

  test("an origin in a subdirectory of the checkout is the same checkout", () => {
    expect(
      decide("tidy-logs @~/src/meerkat/briefs/tidy-logs-brief.md", "/Users/tito/src/meerkat/app"),
    ).toEqual({ kind: "here" });
  });

  test("a relative argument names the origin's project", () => {
    expect(decide("tidy-logs @briefs/tidy-logs-brief.md")).toEqual({ kind: "here" });
  });

  test("a command with no @ argument stays here", () => {
    expect(decide("the last three commits")).toEqual({ kind: "here" });
  });

  test("a path in no checkout is no evidence", () => {
    expect(decide("scratch @/tmp/scratch/scratch-brief.md")).toEqual({ kind: "here" });
  });

  test("paths in two checkouts are no answer", () => {
    expect(
      decide("x @~/src/arthur/notes.md @~/src/meerkat/briefs/tidy-logs-brief.md"),
    ).toEqual({ kind: "here" });
  });

  test("a lookup not yet answered is unknown", () => {
    expect(decide("x @~/src/wombat/brief.md")).toEqual({ kind: "unknown" });
    expect(decide("x @~/src/arthur/notes.md", "/Users/tito/src/wombat")).toEqual({
      kind: "unknown",
    });
  });

  test("with no home known, a ~/ argument is no evidence", () => {
    expect(
      decideCommandProject("x @~/src/arthur/notes.md", "/Users/tito/src/meerkat", "", lookup),
    ).toEqual({ kind: "here" });
  });
});

describe("projectName", () => {
  test("is the directory's last segment", () => {
    expect(projectName("/Users/tito/src/arthur")).toBe("arthur");
    expect(projectName("/Users/tito/src/arthur/")).toBe("arthur");
  });
});

describe("CheckoutStore", () => {
  test("asks once per path, caches the answer, and reads a left-out path as no checkout", async () => {
    const asked: string[][] = [];
    const store = new CheckoutStore(async (paths) => {
      asked.push([...paths]);
      return { "/a/x.md": "/a" };
    });
    expect(store.peek("/a/x.md")).toBeUndefined();
    await Promise.all([store.resolve(["/a/x.md", "/b/y.md"]), store.resolve(["/a/x.md"])]);
    expect(asked).toEqual([["/a/x.md", "/b/y.md"]]);
    expect(store.peek("/a/x.md")).toBe("/a");
    expect(store.peek("/b/y.md")).toBeNull();
    await store.resolve(["/a/x.md"]);
    expect(asked.length).toBe(1);
  });

  test("a failed ask is not cached, so the next one tries again", async () => {
    let calls = 0;
    const store = new CheckoutStore(async () => {
      calls += 1;
      return calls === 1 ? null : { "/a/x.md": "/a" };
    });
    await store.resolve(["/a/x.md"]);
    expect(store.peek("/a/x.md")).toBeUndefined();
    await store.resolve(["/a/x.md"]);
    expect(store.peek("/a/x.md")).toBe("/a");
  });
});
