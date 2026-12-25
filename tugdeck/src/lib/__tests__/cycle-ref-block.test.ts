/**
 * Pin the cycle reference block: one line per verdict and state, `null` for
 * nothing, and a parse that recovers the name and the checkout from what the
 * builder wrote, as `sketch-ref-block.test.ts` pins the sketch's.
 */

import { describe, expect, test } from "bun:test";

import {
  buildCycleRefBlock,
  isCycleRefBlock,
  parseCycleRefBlock,
  CYCLE_REFS_MARKER,
} from "@/lib/cycle-ref-block";

const HEADING =
  "Cycle references in this message (read one with the command shown; do not guess at what a reference means):";

describe("buildCycleRefBlock", () => {
  test("no entries is no block", () => {
    expect(buildCycleRefBlock([])).toBeNull();
  });

  test("each verdict and state says itself", () => {
    const block = buildCycleRefBlock([
      {
        value: "7a1b2c3d",
        verdict: "here",
        name: "Finished work",
        projectDir: "/u/src/tug",
        landed: 2,
        entries: 3,
        state: "closed",
      },
      {
        value: "1a2b3c4d",
        verdict: "elsewhere",
        name: "Search",
        projectDir: "/u/src/eucit",
        landed: 0,
        entries: 2,
        state: "open",
      },
      {
        value: "2a2b3c4d",
        verdict: "here",
        name: "Later",
        projectDir: "/u/src/tug",
        landed: 1,
        entries: 4,
        state: "shelved",
      },
      {
        value: "bbf92d4d",
        verdict: "here",
        name: "Library",
        projectDir: "/u/src/tug",
        landed: 3,
        entries: 3,
        stubs: 14,
        state: "open",
      },
      {
        value: "3a2b3c4d",
        verdict: "here",
        name: "Just landed",
        projectDir: "/u/src/tug",
        landed: 3,
        entries: 3,
        state: "finished",
      },
      {
        value: "4a2b3c4d",
        verdict: "here",
        name: "Gates",
        projectDir: "/u/src/tug",
        landed: 2,
        entries: 5,
        questions: 1,
        checked: 3,
        items: 7,
        stubs: 1,
        state: "open",
      },
      { value: "00ff00ff", verdict: "absent" },
      { value: "12ab34cd", verdict: "unverified", name: "Pending" },
      { value: "13ab34cd", verdict: "unverified" },
    ]);
    expect(block).toBe(
      [
        CYCLE_REFS_MARKER,
        HEADING,
        "- @cycle:7a1b2c3d — name \"Finished work\", project /u/src/tug, 2 of 3 landed, closed, verdict: here — read: tugtool cycle show 7a1b2c3d",
        "- @cycle:1a2b3c4d — name \"Search\", project /u/src/eucit, 0 of 2 landed, open, verdict: elsewhere — read: tugtool cycle show 1a2b3c4d",
        "- @cycle:2a2b3c4d — name \"Later\", project /u/src/tug, 1 of 4 landed, shelved, verdict: here — read: tugtool cycle show 2a2b3c4d",
        "- @cycle:bbf92d4d — name \"Library\", project /u/src/tug, 3 of 3 landed, 14 stubs, open, verdict: here — read: tugtool cycle show bbf92d4d",
        "- @cycle:3a2b3c4d — name \"Just landed\", project /u/src/tug, 3 of 3 landed, finished, verdict: here — read: tugtool cycle show 3a2b3c4d",
        "- @cycle:4a2b3c4d — name \"Gates\", project /u/src/tug, 2 of 5 landed, 1 open question, 3/7 checked, 1 stub, open, verdict: here — read: tugtool cycle show 4a2b3c4d",
        "- @cycle:00ff00ff — verdict: absent — this cycle is not on this machine",
        "- @cycle:12ab34cd — name \"Pending\", verdict: unverified — check: tugtool cycle show 12ab34cd",
        "- @cycle:13ab34cd — verdict: unverified — check: tugtool cycle show 13ab34cd",
      ].join("\n"),
    );
  });
});

test("a line sent before stubs had their name still gives its checkout", () => {
  const block = [
    CYCLE_REFS_MARKER,
    HEADING,
    "- @cycle:bbf92d4d — name \"Library\", project /u/src/tug, 3 of 3 landed, 14 to brief, open, verdict: here — read: tugtool cycle show bbf92d4d",
  ].join("\n");
  expect(parseCycleRefBlock(block)[0]!.projectDir).toBe("/u/src/tug");
});

test("what stands beside the landed count is never read as part of the checkout", () => {
  const entry = { value: "4a2b3c4d", verdict: "here", projectDir: "/u/src/tug", landed: 2, entries: 5, state: "open" } as const;
  for (const beside of [{ questions: 2 }, { checked: 0, items: 4 }, { questions: 1, checked: 3, items: 7, stubs: 1 }]) {
    const block = buildCycleRefBlock([{ ...entry, ...beside }])!;
    expect(parseCycleRefBlock(block)[0]!.projectDir).toBe("/u/src/tug");
  }
});

describe("parseCycleRefBlock", () => {
  test("recovers the name and the checkout the builder wrote", () => {
    const block = buildCycleRefBlock([
      {
        value: "7a1b2c3d",
        verdict: "here",
        name: "Ship it, \"now\"",
        projectDir: "/u/src/my, repo",
        landed: 1,
        entries: 1,
        state: "closed",
      },
      {
        value: "bbf92d4d",
        verdict: "here",
        name: "Library",
        projectDir: "/u/src/tug",
        landed: 3,
        entries: 3,
        stubs: 14,
        state: "open",
      },
      { value: "00ff00ff", verdict: "absent" },
      { value: "12ab34cd", verdict: "unverified", name: "Pending" },
    ])!;
    expect(isCycleRefBlock(block)).toBe(true);
    expect(parseCycleRefBlock(block)).toEqual([
      {
        value: "7a1b2c3d",
        name: "Ship it, \"now\"",
        projectDir: "/u/src/my, repo",
        verdict: "here",
      },
      { value: "bbf92d4d", name: "Library", projectDir: "/u/src/tug", verdict: "here" },
      { value: "00ff00ff", verdict: "absent" },
      { value: "12ab34cd", name: "Pending", verdict: "unverified" },
    ]);
  });

  test("a block of another kind parses to nothing", () => {
    expect(parseCycleRefBlock("<!-- tug:sketch-refs -->\n- @sketch:0a1b2c3d — verdict: absent")).toEqual([]);
  });
});
