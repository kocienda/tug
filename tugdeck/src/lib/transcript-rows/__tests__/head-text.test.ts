/**
 * What a grouped row's head says, from the calls behind it.
 */

import { describe, expect, test } from "bun:test";

import type { ToolUseMessage } from "@/lib/code-session-store";
import { formatRunningTime } from "@/lib/session-telemetry-format";

import {
  callStanding,
  type CallStanding,
  callWords,
  CLOCK_FROM_MS,
  currentCall,
  inputCompleteAt,
  type MemberState,
  namedCall,
  recordsLine,
  recordsTrouble,
  type RowCalls,
  rowFiles,
  rowLine,
  rowPaths,
  rowPhase,
  rowSummary,
  workedLine,
} from "../head-text";
import type { CheckHistory } from "../checks";
import type { GroupKind } from "../rows";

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

const rowOf = (
  kind: GroupKind,
  calls: readonly ToolUseMessage[],
  { standings = [], checks = [] }: { standings?: CallStanding[]; checks?: CheckHistory[] } = {},
): RowCalls => ({ kind, calls, standings: calls.map((_, at) => standings[at] ?? "done"), checks });
const readOf = (path: string): ToolUseMessage => call("Read", { file_path: path });

describe("a row at work", () => {
  const [first, second] = [readOf("/w/a.ts"), readOf("/w/b.ts")];
  const named = (row: RowCalls): [number, string | undefined] => [namedCall(row, {}), rowLine(row, {})];

  test("names its current call, then says the whole, then names the next", () => {
    expect(named(rowOf("read", [first], { standings: ["working"] }))).toEqual([0, "a.ts"]);
    expect(named(rowOf("read", [first]))).toEqual([-1, "Read a.ts"]);
    expect(named(rowOf("read", [first, second], { standings: ["done", "working"] }))).toEqual([1, "b.ts"]);
    expect(named(rowOf("read", [first, second]))).toEqual([-1, "Read 2 files · a.ts and b.ts"]);
  });

  test("names the one still running when a later one has ended", () => {
    expect(named(rowOf("read", [first, second], { standings: ["working", "done"] }))).toEqual([0, "a.ts"]);
  });

  test("keeps its line while a call's input is still to come", () => {
    expect(named(rowOf("read", [first, call("Read", {})], { standings: ["done", "working"] }))).toEqual([-1, "Read a.ts"]);
    expect(named(rowOf("read", [call("Read", {})], { standings: ["working"] }))).toEqual([-1, undefined]);
  });

  test("a call is at work while it waits or its background job runs", () => {
    expect(callStanding("in_flight")).toBe("working");
    expect(callStanding("awaiting")).toBe("working");
    expect(callStanding("success", { status: "running" })).toBe("working");
    expect(callStanding("success", { status: "completed" })).toBe("done");
    expect([callStanding("error"), callStanding("interrupted"), callStanding("steered")]).toEqual(["undone", "undone", "undone"]);
  });
});

describe("a reading row at rest", () => {
  const grep = (pattern: string) => call("Grep", { pattern });
  const line = (...calls: ToolUseMessage[]) => rowLine(rowOf("read", calls), {});

  test("counts its lookups by kind, then names the files", () => {
    const files = ["a.ts", "b.css", "c.ts", "d.ts"].map((name) => readOf(`/w/${name}`));
    const list = call("Bash", { command: "ls" });
    expect(line(files[0], grep("x"), files[1], list, grep("y"), files[2], grep("z"), list, files[3])).toBe(
      "Read 4 files, searched 3 times, listed 2 · a.ts, b.css and 2 more",
    );
    expect(line(...files.slice(0, 3))).toBe("Read 3 files · a.ts, b.css and c.ts");
  });

  test("says one of a kind by what it was", () => {
    expect(line(grep("trailing\n  comma"))).toBe("Searched for trailing comma");
    expect(line(readOf("/w/a.ts"), grep("foo"))).toBe("Read a.ts, searched for foo");
    expect(line(call("Bash", { command: "ls src/lib" }))).toBe("Listed lib");
    expect(line(call("Bash", { command: "git log -3" }))).toBe("Ran git log -3");
    expect(line(call("Bash", { command: "git log -3" }), call("Bash", { command: "git status" }))).toBe("Ran 2 commands");
  });

  test("counts a file once however often it was read", () => {
    expect(line(readOf("/w/src/a.ts"), call("Bash", { command: "cat src/a.ts" }), readOf("/w/src/a.ts"))).toBe("Read a.ts");
  });

  test("tells two files of one name apart", () => {
    expect(line(readOf("/w/one/index.ts"), readOf("/w/two/index.ts"))).toBe("Read 2 files · one/index.ts and two/index.ts");
  });

  test("counts no call that failed or was stopped, and says what it tried when all were", () => {
    const calls = [readOf("/w/a.ts"), readOf("/w/b.ts")];
    expect(rowLine(rowOf("read", calls, { standings: ["done", "undone"] }), {})).toBe("Read a.ts");
    expect(rowLine(rowOf("read", calls, { standings: ["undone", "undone"] }), {})).toBe(
      "Tried to read 2 files · a.ts and b.ts",
    );
    expect(rowLine(rowOf("read", [grep("foo")], { standings: ["undone"] }), {})).toBe("Tried to search for foo");
  });
});

describe("an edit row at rest", () => {
  test("names the files, each once, and counts those past three", () => {
    const edits = ["a.ts", "b.ts", "a.ts", "c.ts", "d.ts"].map((name) => edit(`/w/${name}`, 1, 0));
    expect(rowLine(rowOf("edit", edits.slice(0, 1)), {})).toBe("a.ts");
    expect(rowLine(rowOf("edit", edits), {})).toBe("a.ts, b.ts and 2 more");
  });

  test("says which command ran when it named no file", () => {
    const format = call("Bash", { command: "cargo fmt" });
    expect(rowLine(rowOf("edit", [format]), {})).toBe("Ran cargo fmt");
    expect(rowLine(rowOf("edit", [edit("/w/a.ts", 1, 0), format]), {})).toBe("a.ts · ran cargo fmt");
  });

  test("says a lone command by the words it has, given or written, and never by its text", () => {
    const own = call("Bash", { command: "cd /w && sed -n 1,9p x > y", description: "Copy the head of x" });
    const bare = call("Bash", { command: "cd /w && sed -n 1,9p x > y" });
    expect(rowLine(rowOf("edit", [own]), {})).toBe("Ran a command: Copy the head of x");
    const log = call("Bash", { command: "git log -3", description: "Show the log" });
    expect(rowLine(rowOf("read", [log]), {})).toBe("Ran a command: Show the log");
    expect(rowLine(rowOf("edit", [bare]), { [bare.toolUseId]: "Copy it" })).toBe("Ran a command: Copy it");
    expect(rowLine(rowOf("edit", [edit("/w/a.ts", 1, 0), own]), {})).toBe("a.ts · ran a command: Copy the head of x");
    expect(rowLine(rowOf("edit", [own], { standings: ["undone"] }), {})).toBe(
      "Tried to run a command: Copy the head of x",
    );
  });

  test("claims no change that failed", () => {
    const failed = call("Edit", { file_path: "/w/b.ts" }, { status: "error" });
    expect(rowLine(rowOf("edit", [edit("/w/a.ts", 1, 0), failed], { standings: ["done", "undone"] }), {})).toBe("a.ts");
    expect(rowLine(rowOf("edit", [failed], { standings: ["undone"] }), {})).toBe("Tried to change b.ts");
  });
});

describe("a row of checks at rest", () => {
  const calls = [call("Bash", { command: "bun test", description: "Run the tests" })];
  const line = (...checks: CheckHistory[]) => rowLine(rowOf("check", calls, { checks }), {});

  test("says each check and how it went", () => {
    expect(line({ name: "tests", states: ["green"] })).toBe("Tests green");
    expect(line({ name: "tests", states: ["green"] }, { name: "type check", states: ["red", "red", "green"] })).toBe(
      "Tests green, type check red then green",
    );
  });

  test("claims no outcome nobody knows", () => {
    expect(line({ name: "tests", states: ["unknown"] })).toBe("Tests run");
    expect(line({ name: "tests", states: ["red", "unknown"] })).toBe("Tests red then run again");
    expect(line({ name: "build", states: ["stopped"] }, { name: "lint", states: ["refused"] })).toBe(
      "Build stopped, lint not run",
    );
  });

  test("keeps its call's words when no check can be read from it", () => {
    expect(line()).toBe("Run the tests");
  });
});

describe("a row's clock", () => {
  test("times the latest call still running, and nothing once none is", () => {
    const [ended, first, second, writing] = [
      call("Read", { file_path: "a.ts" }),
      call("Read", { file_path: "b.ts" }, { status: "pending" }),
      call("Read", { file_path: "c.ts" }, { status: "pending" }),
      call("Read", {}, { status: "pending" }),
    ];
    const landed = { [ended.toolUseId]: 1, [first.toolUseId]: 2, [second.toolUseId]: 3 };
    expect(currentCall([ended, first, second], landed)).toBe(second);
    expect(currentCall([first, ended], landed)).toBe(first);
    expect(currentCall([ended], landed)).toBeUndefined();
    // A call still being written is not running yet.
    expect(currentCall([first, writing], landed)).toBe(first);
    expect(currentCall([ended, writing], landed)).toBeUndefined();
  });

  test("times a call told again after a reload, whose input nothing saw land", () => {
    const running = call("Bash", { command: "bun test" }, { status: "pending", createdAt: 7 });
    expect(currentCall([running], {})).toBe(running);
    expect(inputCompleteAt(running, {})).toBe(7);
    expect(inputCompleteAt(running, { [running.toolUseId]: 9 })).toBe(9);
  });

  test("shows once the call has run five seconds", () => {
    expect(formatRunningTime(4_999, CLOCK_FROM_MS)).toBeNull();
    expect(formatRunningTime(5_000, CLOCK_FROM_MS)).toBe("0m 05s");
    expect(formatRunningTime(65_000, CLOCK_FROM_MS)).toBe("1m 05s");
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
    expect(rowFiles([edit("/w/a.ts", 2, 1), edit("/w/b.ts", 1, 0), edit("/w/a.ts", 3, 3)])).toMatchObject([
      { path: "/w/a.ts", size: { added: 5, removed: 4 } },
      { path: "/w/b.ts", size: { added: 1, removed: 0 } },
    ]);
  });

  test("say where the latest change to each was", () => {
    const editAt = (path: string, line: number): ToolUseMessage => {
      const hunk = { oldStart: line - 1, oldLines: 2, newStart: line - 1, newLines: 2, lines: [" x", "-y", "+z"] };
      return call("Edit", { file_path: path }, { structuredResult: { filePath: path, structuredPatch: [hunk] } });
    };
    const ranges = (...calls: ToolUseMessage[]) => rowFiles(calls).map(({ range }) => range);
    expect(ranges(editAt("/w/a.ts", 40), editAt("/w/b.ts", 7), editAt("/w/a.ts", 90))).toEqual([
      { startLine: 90, endLine: 90 },
      { startLine: 7, endLine: 7 },
    ]);
    // A later call that does not say leaves what an earlier one said.
    expect(ranges(editAt("/w/a.ts", 40), receipt({ op: "modified", path: "/w/a.ts" }))).toEqual([
      { startLine: 40, endLine: 40 },
    ]);
  });

  test("of a file edit are placed by the diff it printed", () => {
    const ops = ["src/a.ts", "src/b.ts", "src/new.ts"].map((path) => ({ op: "modified", path: `/w/${path}` }));
    const result = [
      "a line of its own",
      "--- a/src/a.ts",
      "+++ b/src/a.ts",
      "@@ -10,3 +10,4 @@",
      " x",
      "-y",
      "+z",
      "+z",
      " x",
      "@@ -50,1 +51,1 @@",
      "-y",
      "+z",
      "--- a/src/b.ts",
      "+++ b/src/b.ts",
      "@@ -3,1 +3,1 @@",
      "-y",
      "+z",
      "+ printed by the next command",
      "--- a/src/new.ts",
      "+++ b/src/new.ts",
      "@@ -0,0 +1,2 @@",
      "+one",
      "+two",
      `TUG-FILE-RECEIPT: ${JSON.stringify({ ops })}`,
    ].join("\n");
    expect(rowFiles([call("Bash", { command: "tugtool file edit" }, { result })])).toEqual([
      { path: "/w/src/a.ts", range: { startLine: 11, endLine: 12 } },
      { path: "/w/src/b.ts", range: { startLine: 3, endLine: 3 } },
      { path: "/w/src/new.ts" },
    ]);
  });

  test("a receipt names files and no sizes", () => {
    const row = [receipt({ op: "modified", path: "/w/a.ts" }, { op: "deleted", path: "/w/gone.ts" })];
    expect(rowFiles(row)).toEqual([{ path: "/w/a.ts" }]);
    expect(rowSummary("edit", row, 0)).toEqual([{ kind: "count", count: 1, noun: "file" }]);
  });

  test("a path from the root and the same path in full are one file", () => {
    expect(rowFiles([receipt({ op: "modified", path: "src/a.ts" }), edit("/w/src/a.ts", 1, 1)])).toMatchObject([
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
