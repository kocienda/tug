/**
 * What a grouped row's head says, from the calls behind it.
 */

import { describe, expect, test } from "bun:test";

import type { ToolUseMessage } from "@/lib/code-session-store";

import {
  callWords,
  type MemberState,
  recordsLine,
  recordsTrouble,
  rowFiles,
  rowLine,
  rowPaths,
  rowPhase,
  rowSummary,
  workedLine,
} from "../head-text";

let made = 0;
const call = (toolName: string, input: unknown, more: Partial<ToolUseMessage> = {}): ToolUseMessage => {
  made += 1;
  return {
    kind: "tool_use",
    messageKey: `m-${made}`,
    createdAt: 0,
    toolUseId: `t-${made}`,
    toolName,
    input,
    status: "done",
    result: "",
    structuredResult: null,
    toolWallMs: 1,
    ...more,
  };
};

const patch = (added: number, removed: number) => ({
  structuredPatch: [
    {
      oldStart: 1,
      oldLines: removed,
      newStart: 1,
      newLines: added,
      lines: [...Array<string>(removed).fill("-x"), ...Array<string>(added).fill("+y")],
    },
  ],
});
const edit = (path: string, added: number, removed: number): ToolUseMessage =>
  call("Edit", { file_path: path }, { structuredResult: { filePath: path, ...patch(added, removed) } });
const receipt = (...ops: { op: string; path: string }[]): ToolUseMessage =>
  call("Bash", { command: "tugtool file edit" }, { result: `diff\nTUG-FILE-RECEIPT: ${JSON.stringify({ ops })}\n` });

describe("a call's words", () => {
  test("its own description comes before one written for it", () => {
    const own = call("Bash", { command: "ls", description: " List the files " });
    expect(callWords(own, { [own.toolUseId]: "written" })).toBe("List the files");
    const bare = call("Bash", { command: "ls" });
    expect(callWords(bare, { [bare.toolUseId]: "written" })).toBe("written");
  });

  test("with neither, what it is about", () => {
    expect(callWords(call("Read", { file_path: "/w/src/a.ts" }), {})).toBe("a.ts");
    expect(callWords(call("NotebookEdit", { notebook_path: "/w/n.ipynb" }), {})).toBe("n.ipynb");
    expect(callWords(call("Grep", { pattern: "foo", path: "/w/src" }), {})).toBe("foo");
    expect(callWords(call("WebFetch", { url: "https://example.com" }), {})).toBe("https://example.com");
    expect(callWords(call("Bash", { command: "\ngrep a b\nwc -l" }), {})).toBe("grep a b");
  });

  test("none while no input has arrived", () => {
    expect(callWords(call("Read", {}), {})).toBeUndefined();
  });
});

describe("a row's line", () => {
  test("is its latest call's", () => {
    expect(rowLine([call("Read", { file_path: "a.ts" }), call("Read", { file_path: "b.ts" })], {})).toBe("b.ts");
  });

  test("holds until the next call has words", () => {
    expect(rowLine([call("Read", { file_path: "a.ts" }), call("Read", {})], {})).toBe("a.ts");
    expect(rowLine([call("Read", {})], {})).toBeUndefined();
  });
});

describe("a stretch of work records", () => {
  test("is one line of every call's words", () => {
    const calls = [
      call("Bash", { command: "tugtool arc commit x", description: "Commit the round" }),
      call("Write", {}),
      call("Write", { file_path: "/w/.tug/arcs/x/baseline.md" }),
    ];
    expect(recordsLine(calls, {})).toBe("Commit the round · baseline.md");
  });

  const kept = { phase: "success", output: "ok\nerror" } as const;

  test("is quiet while every record was kept, or still may be", () => {
    const pending = { phase: "in_flight", output: undefined } as const;
    expect(recordsTrouble([kept, pending, { ...pending, phase: "awaiting" }])).toEqual({ tone: "quiet" });
  });

  test("is not when one failed, and gives the first line of its error that says something", () => {
    const failing = (output: string | undefined) => recordsTrouble([kept, { phase: "error", output }]);
    expect(failing("Exit code 3\n\n\u001b[31merror: no such arc\u001b[0m\nmore")).toEqual({
      tone: "danger",
      detail: "error: no such arc",
    });
    expect(failing("Exit code 3").detail).toBe("Exit code 3");
    expect(failing(undefined).detail).toBe("Failed");
  });

  test("gives every reason, a stopped call's among them", () => {
    expect(recordsTrouble([{ phase: "error", output: "not open" }, { phase: "interrupted", output: "partial" }])).toEqual({
      tone: "danger",
      detail: "not open · Interrupted",
    });
  });

  test("says why a hook declined a call, which is no failure", () => {
    const output = "PreToolUse:Bash hook error: Close the step first.\nThen go on.";
    expect(recordsTrouble([{ phase: "steered", output }])).toEqual({ tone: "quiet", detail: "Close the step first." });
  });
});

describe("the files a row changed", () => {
  test("are distinct, in order, their sizes summed", () => {
    expect(rowFiles([edit("/w/a.ts", 2, 1), edit("/w/b.ts", 1, 0), edit("/w/a.ts", 3, 3)])).toEqual([
      { path: "/w/a.ts", size: { added: 5, removed: 4 } },
      { path: "/w/b.ts", size: { added: 1, removed: 0 } },
    ]);
  });

  test("a receipt names files and no sizes", () => {
    const row = [receipt({ op: "modified", path: "/w/a.ts" }, { op: "deleted", path: "/w/gone.ts" })];
    expect(rowFiles(row)).toEqual([{ path: "/w/a.ts" }]);
    expect(rowSummary("edit", row, 0)).toEqual([{ kind: "count", count: 1, noun: "file" }]);
  });

  test("a path from the root and the same path in full are one file", () => {
    expect(rowFiles([receipt({ op: "modified", path: "src/a.ts" }), edit("/w/src/a.ts", 1, 1)])).toEqual([
      { path: "/w/src/a.ts", size: { added: 1, removed: 1 } },
    ]);
    expect(rowFiles([edit("/w/src/ab.ts", 1, 1), edit("/w/src/b.ts", 1, 1)])).toHaveLength(2);
  });

  test("a new file is all added", () => {
    const write = call("Write", { file_path: "/w/a.ts" }, { structuredResult: { type: "create", content: "a\nb\n" } });
    expect(rowFiles([write])).toEqual([{ path: "/w/a.ts", size: { added: 2, removed: 0 } }]);
  });

  test("a call that failed changed none", () => {
    expect(rowFiles([call("Edit", { file_path: "/w/a.ts" }, { status: "error", result: "not found" })])).toEqual([]);
  });
});

describe("a row's facts", () => {
  test("a lone reading call has none, several are counted", () => {
    const read = call("Read", { file_path: "a.ts" });
    expect(rowSummary("read", [read], 0)).toEqual([]);
    expect(rowSummary("read", [read, read], 0)).toEqual([{ kind: "count", count: 2, noun: "call" }]);
    expect(rowSummary("check", [read, read], 0)).toEqual([{ kind: "count", count: 2, noun: "run" }]);
  });

  test("reds a later run made good are still counted, and said to be", () => {
    const summary = rowSummary("check", [call("Bash", { command: "bunx tsc" })], 1, true);
    expect(summary).toEqual([
      { kind: "text", text: "1 failed" },
      { kind: "text", text: "made good later" },
    ]);
    expect(rowSummary("check", [], 0, true)).toEqual([]);
  });

  test("failures are said on every kind", () => {
    const read = call("Read", { file_path: "a.ts" });
    expect(rowSummary("read", [read, read], 1)).toEqual([
      { kind: "count", count: 2, noun: "call" },
      { kind: "text", text: "1 failed" },
    ]);
    expect(rowSummary("edit", [edit("a.ts", 2, 1)], 1)).toEqual([
      { kind: "count", count: 1, noun: "file" },
      { kind: "diff", added: 2, removed: 1 },
      { kind: "text", text: "1 failed" },
    ]);
  });

  test("a reading row's paths are its files, each once", () => {
    const calls = ["a.ts", "b.ts", "a.ts"].map((path) => call("Read", { file_path: path }));
    expect(rowPaths([...calls, call("Grep", { pattern: "x", path: "src" })])).toEqual(["a.ts", "b.ts"]);
  });
});

describe("a finished turn's line", () => {
  const read = call("Read", { file_path: "a.ts" });
  const changed = (path: string) => call("Edit", { file_path: path });

  test("says what was read, changed and checked", () => {
    const calls = [read, read, changed("a.ts"), changed("b.ts"), changed("a.ts")];
    expect(workedLine(calls, "green")).toBe("Read 2 times, changed 2 files, and left the checks green");
  });

  test("leaves out a part there is none of", () => {
    expect(workedLine([read, changed("a.ts")], null)).toBe("Read once and changed 1 file");
    expect(workedLine([call("Bash", { command: "bun test" })], "red")).toBe("Left the checks red");
    expect(workedLine([call("Bash", { command: "rm -r out" })], null)).toBeUndefined();
  });
});

describe("a row's dot", () => {
  const done: MemberState = { phase: "success" };
  const red: MemberState = { phase: "error" };
  const running: MemberState = { phase: "in_flight" };

  test("a call waiting to be allowed wins over one still running", () => {
    expect(rowPhase("read", [{ phase: "awaiting" }, running])).toBe("awaiting");
  });

  test("any running call, or its background job, keeps the row running", () => {
    expect(rowPhase("read", [running, done])).toBe("in_flight");
    expect(rowPhase("check", [red, { phase: "success", jobRunning: true }])).toBe("in_flight");
  });

  test("a reading or edit row reads as its latest call", () => {
    expect(rowPhase("read", [red, done])).toBe("success");
    expect(rowPhase("edit", [done, red])).toBe("error");
    expect(rowPhase("edit", [done, { phase: "interrupted" }])).toBe("interrupted");
  });

  test("a row of checks is red while any red stands", () => {
    expect(rowPhase("check", [red, done])).toBe("error");
    expect(rowPhase("check", [{ ...red, madeGood: true }, done])).toBe("success");
    expect(rowPhase("check", [{ ...red, madeGood: true }])).toBe("idle");
    expect(rowPhase("check", [{ ...red, madeGood: true }, red])).toBe("error");
  });
});
