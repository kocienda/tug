/**
 * commit-ref-block.test.ts — the trailing block that names the repository of
 * each commit a message takes from another project, and a parse that recovers
 * it for a replay.
 */

import { describe, expect, test } from "bun:test";

import {
  COMMIT_REFS_MARKER,
  buildCommitRefBlock,
  isCommitRefBlock,
  parseCommitRefBlock,
} from "@/lib/commit-ref-block";

const HEADING =
  "Commits in this message that belong to another project than this session's (read one with the command shown):";

describe("buildCommitRefBlock", () => {
  test("no entries is no block, not an empty one", () => {
    expect(buildCommitRefBlock([])).toBeNull();
  });

  test("a commit names its project and the command that reads it there", () => {
    expect(buildCommitRefBlock([{ value: "63de5762", projectDir: "/work/arthur" }])).toBe(
      `${COMMIT_REFS_MARKER}\n${HEADING}\n`
      + "- @63de5762 — project /work/arthur — read: git -C /work/arthur show 63de5762",
    );
  });

  test("a directory the shell would split is quoted in the command alone", () => {
    expect(buildCommitRefBlock([{ value: "63de5762", projectDir: "/work/it's mine" }])).toContain(
      "- @63de5762 — project /work/it's mine — read: git -C '/work/it'\\''s mine' show 63de5762",
    );
  });
});

describe("parseCommitRefBlock", () => {
  test("recovers each commit's repository from a built block", () => {
    const entries = [
      { value: "63de5762", projectDir: "/work/arthur" },
      { value: "64747b8c9a", projectDir: "/work/a, b — c's" },
    ];
    expect(parseCommitRefBlock(buildCommitRefBlock(entries) ?? "")).toEqual(entries);
  });

  test("a line it does not know is skipped, and a message that quotes the marker is not a block", () => {
    expect(parseCommitRefBlock(`${COMMIT_REFS_MARKER}\n${HEADING}\n- something newer`)).toEqual([]);
    expect(isCommitRefBlock(`what is ${COMMIT_REFS_MARKER}?`)).toBe(false);
  });
});
