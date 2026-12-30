/**
 * The rules a turn's rows keep, checked at every beat of two real turns.
 */

import { describe, expect, test } from "bun:test";

import type { Message, ToolUseMessage } from "@/lib/code-session-store";

import { rowItems, type RowReaders, transcriptRows, type TranscriptRow } from "../rows";

const readers: RowReaders = {
  textOf: (message) => message.text,
  neverPaints: (call) => call.toolName === "ToolSearch",
  corrected: (call) => call.result === "corrected",
};

const rowsOf = (messages: readonly Message[], turnOver = false): TranscriptRow[] =>
  transcriptRows(rowItems(messages, readers, turnOver));

/** Rows in short: `read:2`, `records:1`, `other:1`. */
const shape = (rows: readonly TranscriptRow[]): string[] =>
  rows.map((row) => `${row.type === "group" ? row.kind : row.type}:${row.callIds.length}`);

const tool = (id: string, toolName: string, input: unknown, more: Partial<ToolUseMessage> = {}): ToolUseMessage => ({
  kind: "tool_use",
  messageKey: `m-${id}`,
  createdAt: 0,
  toolUseId: id,
  toolName,
  input,
  status: "pending",
  result: null,
  structuredResult: null,
  toolWallMs: null,
  ...more,
});
const bash = (id: string, command: string): ToolUseMessage => tool(id, "Bash", { command });
const read = (id: string, path = "a.ts"): ToolUseMessage => tool(id, "Read", { file_path: path });
const say = (text: string): Message => ({ kind: "assistant_text", messageKey: `say-${text}`, createdAt: 0, text });
const think = (text: string): Message => ({ kind: "assistant_thinking", messageKey: `think-${text}`, createdAt: 0, text });
const note = (source: "arc" | "other"): Message => ({
  kind: "system_note",
  messageKey: `note-${source}`,
  createdAt: 0,
  text: "note",
  source,
});

/** One turn event: a message arrives, bare as it is minted, then with its input. */
type Beat = (messages: Message[]) => Message[];

/** `script` as beats: a call is minted empty, filled, and done before the next. */
function beatsOf(script: readonly Message[]): Beat[] {
  return script.flatMap((message): Beat[] => {
    if (message.kind !== "tool_use") return [(before) => [...before, message]];
    const last = (next: Message): Beat => (before) => [...before.slice(0, -1), next];
    return [
      (before) => [...before, { ...message, input: {} }],
      last(message),
      last({ ...message, status: "done", result: "" }),
    ];
  });
}

/** A step of an arc: 21 calls and three sentences, then an answer. */
const GREEN: readonly Message[] = [
  read("r1", "/p/doctrine.md"),
  bash("r2", "tugtool arc config --json; tugtool arc documents a; tugtool plan status a"),
  bash("r3", "cat /p/.tug/arcs/a/*.md tuglaws/arc-supplement.md"),
  bash("r4", "grep -n '^export' src/cycle-map-layout.ts"),
  read("r5"),
  read("r6"),
  read("r7"),
  bash("r8", "cd src && rg -n layoutInput . | head -40; ls __tests__"),
  bash("r9", "sed -n 1,80p src/cycle-read.ts"),
  bash("r10", "grep -rn ports src; sed -n 1,40p src/__tests__/cycle-map-layout.test.ts"),
  say("I'm opening step 1. First the baseline."),
  bash("c1", "tugtool arc step a start 1 --through 4; tugtool session show abc --last 1; cd web && bunx tsc --noEmit"),
  bash("c2", "cd web && bun test src/cycle-surface 2>&1 | tail -3"),
  tool("w1", "Write", { file_path: "/p/.tug/arcs/a/baseline.md", content: "x" }),
  bash("r11", "tugtool cycle show 7a1b2c3d --json | jq .entries"),
  bash("e1", "tugtool file edit <<'EDIT'\nfile a.ts\n  delete 1 .. 2\nEDIT"),
  say("The planes function is in; now its tests."),
  bash("e2", "tugtool file edit <<'EDIT'\nfile a.test.ts\n  delete 1 .. 2\nEDIT"),
  tool("e3", "Edit", { file_path: "/p/.tug/worktrees/a/src/a.test.ts" }),
  bash("c3", "cd web && bunx tsc --noEmit"),
  bash("c4", "cd web && bun test src/cycle-surface 2>&1 | tail -3"),
  bash("w2", "tugtool arc commit a --message 'x' --json <<'EOF'\n{\"summary\":\"y\"}\nEOF"),
  say("The round is committed; closing the step."),
  bash("w3", "tugtool arc step a done 1 --commit 7b293af5b && git status --short"),
  say("Step 1 closed."),
];

/** A stretch of an audit: one red test, one stale test app, 10 calls. */
const TROUBLED: readonly Message[] = [
  bash("v1", "tugtool arc verify a"),
  say("One red. I'll rerun it alone."),
  bash("v2", "just app-test at1050.test.ts"),
  read("a1"),
  bash("a2", "tugtool apptest history at1050; git log --oneline -3"),
  bash("a3", "git merge-base HEAD main; ls -l build"),
  bash("b1", "just app-test-build"),
  bash("v3", "just app-test at1.test.ts at2.test.ts"),
  bash("a4", "git diff --name-only main...HEAD"),
  bash("v4", "just app-test at1.test.ts at2.test.ts"),
  say("All green on the real build."),
  bash("v5", "tugtool arc verify a"),
];

describe("a running turn's rows", () => {
  for (const [name, script] of [
    ["the green turn", GREEN],
    ["the troubled turn", TROUBLED],
  ] as const) {
    test(`${name}: no row moves, leaves or loses a call, at any beat`, () => {
      let messages: Message[] = [];
      let before: TranscriptRow[] = [];
      for (const beat of beatsOf(script)) {
        messages = beat(messages);
        const after = rowsOf(messages);
        expect(after.length).toBeGreaterThanOrEqual(before.length);
        before.forEach((row, index) => {
          expect(after[index].key).toBe(row.key);
          expect(after[index].type).toBe(row.type);
          expect(after[index].callIds.slice(0, row.callIds.length)).toEqual([...row.callIds]);
          // Only the last row that was there may gain a call.
          if (index < before.length - 1) expect(after[index].callIds.length).toBe(row.callIds.length);
        });
        before = after;
      }
      expect(before).toEqual(rowsOf(messages, true));
    });
  }

  test("the green turn ends as six rows and three quiet lines", () => {
    const rows = rowsOf(GREEN);
    expect(shape(rows)).toEqual([
      "read:10", "check:2", "records:1", "read:1", "edit:1", "edit:2", "check:2", "records:1", "records:1",
    ]);
    expect(rows.flatMap((row) => row.callIds)).toHaveLength(21);
  });

  test("the troubled turn ends as seven rows, its rebuild a check among them", () => {
    const rows = rowsOf(TROUBLED);
    expect(shape(rows)).toEqual(["check:1", "check:1", "read:3", "check:2", "read:1", "check:1", "check:1"]);
    expect(rows.flatMap((row) => row.callIds)).toHaveLength(10);
  });
});

describe("what closes a row", () => {
  test("what never paints does not", () => {
    const silent: Message[] = [
      say(""), say("\n"), think(""), note("other"), tool("h", "ToolSearch", {}),
      tool("n", "Bash", { command: "bun test" }, { parentToolUseId: "agent" }),
    ];
    expect(shape(rowsOf([read("a"), ...silent, read("b")]))).toEqual(["read:2"]);
  });

  test("anything that paints does", () => {
    for (const painted of [say("So."), think("Hm."), note("arc"), bash("c", "bun test")]) {
      const rows = rowsOf([read("a"), painted, read("b")]);
      expect(rows[0].callIds).toEqual(["a"]);
      expect(rows[rows.length - 1].callIds).toEqual(["b"]);
    }
  });

  test("calls of no kind stand alone, side by side", () => {
    expect(shape(rowsOf([bash("a", "node a.js"), bash("b", "node b.js")]))).toEqual(["other:1", "other:1"]);
  });
});

describe("a call whose input has not arrived", () => {
  test("is in no row, then joins the right one", () => {
    const waiting = [read("a"), tool("b", "Bash", {})];
    expect(shape(rowsOf(waiting))).toEqual(["read:1"]);
    expect(shape(rowsOf([read("a"), bash("b", "ls")]))).toEqual(["read:2"]);
    expect(shape(rowsOf([read("a"), bash("b", "bun test")]))).toEqual(["read:1", "check:1"]);

    const edit = tool("e", "Edit", { file_path: "a.ts" });
    expect(shape(rowsOf([edit, tool("w", "Write", {})]))).toEqual(["edit:1"]);
    expect(shape(rowsOf([edit, tool("w", "Write", { file_path: "b.ts" })]))).toEqual(["edit:2"]);
    expect(shape(rowsOf([edit, tool("w", "Write", { file_path: ".tug/arcs/a/b.md" })]))).toEqual(["edit:1", "records:1"]);
  });

  test("holds back the calls after it, which its kind may part", () => {
    expect(shape(rowsOf([read("a"), tool("b", "Bash", {}), read("c")]))).toEqual(["read:1"]);
    expect(shape(rowsOf([read("a"), bash("b", "bun test"), read("c")]))).toEqual(["read:1", "check:1", "read:1"]);
  });

  test("stands alone once the turn is over", () => {
    expect(shape(rowsOf([read("a"), tool("b", "Bash", {}), read("c")], true))).toEqual(["read:1", "other:1", "read:1"]);
  });
});

describe("a call Tug's hook corrected", () => {
  const corrected = (call: ToolUseMessage): ToolUseMessage => ({ ...call, status: "error", result: "corrected" });

  test("leaves its row, and is the one call that may", () => {
    const [row] = rowsOf([read("a"), corrected(bash("b", "ls")), read("c")]);
    expect(row.callIds).toEqual(["a", "c"]);
  });

  test("still parts the rows it stood between", () => {
    const pending = rowsOf([read("a"), bash("b", "bun test"), read("c")]);
    const after = rowsOf([read("a"), corrected(bash("b", "bun test")), read("c")]);
    expect(after.map((row) => row.key)).toEqual(pending.map((row) => row.key));
    expect(shape(after)).toEqual(["read:1", "check:0", "read:1"]);
  });

  test("leaves the key of a row it opened as it was", () => {
    const [row] = rowsOf([corrected(bash("a", "ls")), read("b")]);
    expect(row).toEqual({ type: "group", kind: "read", key: "row:a", callIds: ["b"] });
  });
});
