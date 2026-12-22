/**
 * `toolInputDiffData` — what a file tool's input says it will do, as a diff.
 * The patch here is the two-file one recorded from Codex: a file added and a
 * file updated, each as the tool use the transcript draws for it.
 */

import { describe, expect, test } from "bun:test";

import { countDiffStats } from "../types";
import { addedTextHunks, toolInputDiffData } from "../tool-input-diff";

const ADDED = { file_path: "/p/patch-a.txt", content: "alpha\n" };
const UPDATED = {
  file_path: "/p/patch-b.txt",
  diff: "@@ -1,3 +1,3 @@\n one\n-two\n+deux\n three\n",
};

describe("toolInputDiffData", () => {
  test("an Edit that carries a unified diff is drawn from its hunks", () => {
    const data = toolInputDiffData("Edit", UPDATED);
    expect(data?.source).toBe("hunks");
    if (data?.source !== "hunks") return;
    expect(data.filePath).toBe("/p/patch-b.txt");
    expect(data.hunks).toHaveLength(1);
    expect(data.hunks[0]!.lines.map((l) => [l.kind, l.content])).toEqual([
      ["context", "one"],
      ["remove", "two"],
      ["add", "deux"],
      ["context", "three"],
    ]);
    expect(countDiffStats(data.hunks)).toEqual({ added: 1, removed: 1 });
  });

  test("a Write is every line of its text, added", () => {
    const data = toolInputDiffData("Write", ADDED);
    expect(data).toEqual({
      source: "hunks",
      filePath: "/p/patch-a.txt",
      hunks: [
        {
          before_start: 0,
          before_count: 0,
          after_start: 1,
          after_count: 1,
          header: "",
          lines: [{ kind: "add", content: "alpha", before_lineno: null, after_lineno: 1 }],
        },
      ],
    });
  });

  test("an Edit with the text replaced and its replacement is a two-text diff", () => {
    expect(toolInputDiffData("edit", { file_path: "/p/gone.txt", old_string: "bye\n", new_string: "" })).toEqual({
      source: "two-text",
      before: "bye\n",
      after: "",
      filePath: "/p/gone.txt",
    });
  });

  test("the diff is never read out of new_string", () => {
    // A diff smuggled through the replacement text would draw as added text.
    const data = toolInputDiffData("Edit", { file_path: "/p/b.txt", old_string: "", new_string: UPDATED.diff });
    expect(data?.source).toBe("two-text");
  });

  test("a tool that changes no file, or says nothing drawable, has no diff", () => {
    expect(toolInputDiffData("Bash", { command: "ls" })).toBeUndefined();
    expect(toolInputDiffData("Edit", { file_path: "/p/a.txt" })).toBeUndefined();
    expect(toolInputDiffData("Write", { file_path: "/p/a.txt" })).toBeUndefined();
    expect(toolInputDiffData("Edit", null)).toBeUndefined();
  });
});

describe("addedTextHunks", () => {
  test("a final newline ends the last line and starts no other", () => {
    expect(addedTextHunks("a\nb\n")[0]!.lines.map((l) => l.content)).toEqual(["a", "b"]);
    expect(addedTextHunks("a\nb")[0]!.lines.map((l) => l.content)).toEqual(["a", "b"]);
    expect(addedTextHunks("a\n\n")[0]!.lines.map((l) => l.content)).toEqual(["a", ""]);
  });

  test("empty text has no hunk", () => {
    expect(addedTextHunks("")).toEqual([]);
  });
});
