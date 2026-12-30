/**
 * The rules a turn's rows keep, checked at every beat of two real turns.
 */

import { describe, expect, test } from "bun:test";

import type { Message, ToolUseMessage } from "@/lib/code-session-store";

import { bash, beatsOf, GREEN, read, say, think, tool, TROUBLED } from "./recorded-turns";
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

const note = (source: "arc" | "other"): Message => ({
  kind: "system_note",
  messageKey: `note-${source}`,
  createdAt: 0,
  text: "note",
  source,
});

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
