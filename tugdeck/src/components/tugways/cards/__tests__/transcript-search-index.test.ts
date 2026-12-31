/**
 * transcript-search-index — pure-logic coverage for the DOM-free row
 * projections and the per-unit search shape.
 *
 * Markdown-rendered kinds (assistant text, thinking, user bodies, scheduled
 * notes) reduce block HTML to text through a scratch DOM element, so their
 * fidelity is covered by the find fidelity app-test, not here (no fake DOM —
 * banned). This file pins the DOM-free behavior: which kinds project at all
 * (ghost/tool excluded; shell command+output as two expansion-gated units),
 * ANSI stripping and the terminal line cap, the rows↔numberOfItems
 * alignment, and `searchSegments` ordering semantics.
 */

import { beforeAll, describe, expect, test } from "bun:test";

import { buildTranscriptSearchSegments } from "../transcript-search-index";
import { searchSegments, type RowSegment } from "@/lib/transcript-search";
import { stripAnsi } from "@/lib/ansi/strip-ansi";
import {
  _resetToolBlockRegistryForTests,
  registerToolBlock,
} from "@/components/tugways/cards/session-assistant-renderer-dispatch";
import { BashToolBlock } from "@/components/tugways/cards/blocks/bash-tool-block";
import { ReadToolBlock } from "@/components/tugways/cards/blocks/read-tool-block";
import { EditToolBlock } from "@/components/tugways/cards/blocks/edit-tool-block";
import type { TranscriptView } from "@/lib/transcript-view-store";
import { workStretchKey } from "@/lib/transcript-rows/work-summary";
import { ToolBlockExpansionState } from "@/components/tugways/blocks/expansion-state";
import { ReportStore } from "@/lib/report-store";
import type { SessionTranscriptDataSource, SessionRowDescriptor } from "@/lib/session-transcript-data-source";
import type { PropertyStore } from "@/lib/property-store";

// The tool-block registry is populated by an app-boot side-effect module the
// test process never imports; the index resolves wrappers through it, so seed
// the one entry these projections key on.
beforeAll(() => {
  _resetToolBlockRegistryForTests();
  registerToolBlock("bash", BashToolBlock);
  registerToolBlock("read", ReadToolBlock);
  registerToolBlock("edit", EditToolBlock);
});

const NO_OPTIONS = { caseSensitive: false, wholeWord: false, grep: false };

/** Minimal PropertyStore stand-in: the index only calls `get`. */
const emptyStore = { get: () => undefined } as unknown as PropertyStore;

/** Fixture data source over a fixed descriptor list. */
function fixtureSource(rows: SessionRowDescriptor[]): SessionTranscriptDataSource {
  return {
    numberOfItems: () => rows.length,
    rowAt: (i: number) => rows[i],
  } as unknown as SessionTranscriptDataSource;
}

function buildRows(
  rows: SessionRowDescriptor[],
  expansion: ToolBlockExpansionState = new ToolBlockExpansionState(),
): string[][] {
  // Projection assertions compare unit TEXTS; the segment kind is `dom` for
  // everything this file covers (editor segments are app-test territory).
  return buildTranscriptSearchSegments(fixtureSource(rows), emptyStore, expansion).map(
    (segments) => segments.map((seg) => seg.text),
  );
}

/** Wrap plain strings as `dom` segments for `searchSegments` fixtures. */
function domRows(rows: readonly (readonly string[])[]): RowSegment[][] {
  return rows.map((parts) => parts.map((text) => ({ kind: "dom" as const, text })));
}

function ghostRow(): SessionRowDescriptor {
  return { kind: "ghost", turnKey: "g1" } as unknown as SessionRowDescriptor;
}

function shellRow(): SessionRowDescriptor {
  return {
    kind: "shell",
    turnKey: "s1",
    turn: {
      turnKey: "s1",
      messages: [
        {
          kind: "shell_exchange",
          messageKey: "m1",
          exchangeId: "sh-1",
          command: "ls -la",
          output: "total 0",
        },
      ],
    },
  } as unknown as SessionRowDescriptor;
}

function assistantRow(messages: unknown[]): SessionRowDescriptor {
  return {
    kind: "assistant",
    turnKey: "t1",
    messageStart: 0,
    messageEnd: messages.length,
    turn: { turnKey: "t1", messages },
  } as unknown as SessionRowDescriptor;
}

describe("buildTranscriptSearchRows — DOM-free projections", () => {
  test("rows array aligns 1:1 with numberOfItems", () => {
    const rows = buildRows([ghostRow(), shellRow(), ghostRow()]);
    expect(rows.length).toBe(3);
  });

  test("ghost rows project no units", () => {
    const rows = buildRows([ghostRow()]);
    expect(rows[0]).toEqual([]);
  });

  test("an expanded shell row projects command + output as two units", () => {
    const rows = buildRows([shellRow()]);
    expect(rows[0]).toEqual(["ls -la", "total 0"]);
  });

  test("a collapsed shell row keeps its header command, drops the output", () => {
    const expansion = new ToolBlockExpansionState();
    expansion.set("sh-1", true, false); // user collapsed the exchange
    const rows = buildRows([shellRow()], expansion);
    expect(rows[0]).toEqual(["ls -la"]);
  });

  /** A shell row over one exchange's raw output. */
  function shellOutputRow(output: string): SessionRowDescriptor {
    return {
      kind: "shell",
      turnKey: "s2",
      turn: {
        turnKey: "s2",
        messages: [
          {
            kind: "shell_exchange",
            messageKey: "m1",
            exchangeId: "sh-2",
            command: "noise",
            output,
          },
        ],
      },
    } as unknown as SessionRowDescriptor;
  }

  test("terminal lines are joined with NOTHING — the DOM holds no separator", () => {
    // `renderTerminal` gives each line its own `div.tugx-term-line`, so
    // `.tugx-term-content`'s text runs the lines together. A separator here
    // would shift every offset past the first line boundary by one per line.
    expect(buildRows([shellOutputRow("one\ntwo\nthree")])[0]![1]!).toBe(
      "onetwothree",
    );
  });

  test("a blank terminal line projects the nbsp the DOM renders in its place", () => {
    // `buildLineElement` renders an empty line as `&nbsp;` so it keeps its
    // line box; that character is a text node the painter's walk reaches.
    expect(buildRows([shellOutputRow("one\n\ntwo")])[0]![1]!).toBe("one two");
  });

  test("a stream's trailing empty line is dropped, as parseTerminalLines drops it", () => {
    expect(buildRows([shellOutputRow("one\ntwo\n")])[0]![1]!).toBe("onetwo");
  });

  test("shell output is ANSI-stripped and capped to the LAST retained lines", () => {
    const noisy =
      "[31mred[0m line\n" +
      Array.from({ length: 12_000 }, (_, i) => `l${i}`).join("\n");
    const output = buildRows([shellOutputRow(noisy)])[0]![1]!;
    expect(output.includes("red line")).toBe(false);
    // The 10k retention cap keeps the END, which is the end `renderTerminal`
    // keeps — taking the first counted text no amount of scrolling could
    // ever reveal.
    expect(output.startsWith("l2000")).toBe(true);
    expect(output.endsWith("l11999")).toBe(true);
  });

  function bashMessage(overrides: Record<string, unknown> = {}): unknown {
    return {
      kind: "tool_use",
      messageKey: "m1",
      toolUseId: "tu1",
      toolName: "Bash",
      input: { command: "echo hi" },
      status: "done",
      result: "hi out",
      structuredResult: null,
      toolWallMs: 1,
      ...overrides,
    };
  }

  /** Expansion state with `tu1` expanded (replayed tool blocks default collapsed). */
  function expandedTu1(): ToolBlockExpansionState {
    const expansion = new ToolBlockExpansionState();
    expansion.set("tu1", false, true);
    return expansion;
  }

  test("a collapsed tool_use projects its header — name + target — only", () => {
    const rows = buildRows([assistantRow([bashMessage()])]);
    expect(rows[0]).toEqual(["Bash", "echo hi"]);
  });

  test("an expanded Bash call projects header + terminal output", () => {
    const rows = buildRows([assistantRow([bashMessage()])], expandedTu1());
    expect(rows[0]).toEqual(["Bash", "echo hi", "hi out"]);
  });

  test("expanded Bash with structured streams projects stdout then stderr", () => {
    const rows = buildRows(
      [
        assistantRow([
          bashMessage({
            structuredResult: { stdout: "out line", stderr: "err line" },
          }),
        ]),
      ],
      expandedTu1(),
    );
    // Joined with nothing, exactly as `renderTerminal` lays the two streams
    // out: one `div.tugx-term-line` each, no separator character between.
    expect(rows[0]).toEqual(["Bash", "echo hi", "out lineerr line"]);
  });

  test("a streaming Bash call projects the header only (no body yet)", () => {
    const rows = buildRows(
      [assistantRow([bashMessage({ status: "pending", result: null })])],
      expandedTu1(),
    );
    expect(rows[0]).toEqual(["Bash", "echo hi"]);
  });

  test("a diff-routed Bash body projects the header only", () => {
    const diff = [
      "diff --git a/f.txt b/f.txt",
      "index 000..111 100644",
      "--- a/f.txt",
      "+++ b/f.txt",
      "@@ -1,1 +1,1 @@",
      "-old",
      "+new",
    ].join("\n");
    const rows = buildRows(
      [
        assistantRow([
          bashMessage({ input: { command: "git diff" }, result: diff }),
        ]),
      ],
      expandedTu1(),
    );
    expect(rows[0]).toEqual(["Bash", "git diff"]);
  });

  test("a commit receipt projects its composed name and the command it keeps", () => {
    const rows = buildRows(
      [
        assistantRow([
          bashMessage({
            input: { command: 'git commit -m "msg"' },
            result: "[main abc1234] msg\n 1 file changed",
          }),
        ]),
      ],
      expandedTu1(),
    );
    expect(rows[0]).toEqual(["Git Commit", 'git commit -m "msg"']);
  });

  test("an expanded Read call projects its file content as an editor segment", () => {
    const row = assistantRow([
      bashMessage({
        toolName: "Read",
        input: { file_path: "/tmp/x.ts" },
        result: "     1\tline",
        structuredResult: {
          type: "text",
          file: { content: "const x = 1;\nconst y = 2;", filePath: "/tmp/x.ts" },
        },
      }),
    ]);
    const segments = buildTranscriptSearchSegments(
      fixtureSource([row]),
      emptyStore,
      expandedTu1(),
    );
    expect(segments[0]).toEqual([
      { kind: "dom", text: "Read" },
      // The header identity is a `TugAtomRef`, which displays the basename.
      { kind: "dom", text: "x.ts" },
      { kind: "editor", key: "tu1", text: "const x = 1;\nconst y = 2;" },
    ]);
  });

  test("a Read call without structured file content projects its header only", () => {
    const row = assistantRow([
      bashMessage({
        toolName: "Read",
        input: { file_path: "/tmp/x.ts" },
        result: "ENOENT",
        status: "error",
        structuredResult: null,
      }),
    ]);
    const segments = buildTranscriptSearchSegments(
      fixtureSource([row]),
      emptyStore,
      expandedTu1(),
    );
    expect(segments[0]).toEqual([
      { kind: "dom", text: "Read" },
      { kind: "dom", text: "x.ts" },
    ]);
  });

  test("keyed dom segments ride through to matches (terminal fold targets)", () => {
    const rows = buildTranscriptSearchSegments(
      fixtureSource([shellRow()]),
      emptyStore,
      new ToolBlockExpansionState(),
    );
    expect(rows[0]).toEqual([
      { kind: "dom", text: "ls -la" },
      { kind: "dom", text: "total 0", key: "sh-1" },
    ]);
  });

  test("a subagent child tool call projects nothing even when expanded", () => {
    const rows = buildRows(
      [assistantRow([bashMessage({ parentToolUseId: "agent-1" })])],
      expandedTu1(),
    );
    expect(rows[0]).toEqual([]);
  });

  test("compact system notes project their divider label verbatim", () => {
    const row = assistantRow([
      { kind: "system_note", messageKey: "m1", source: "compact", text: "Compacted 12 turns" },
    ]);
    const rows = buildRows([row]);
    expect(rows[0]).toEqual(["Compacted 12 turns"]);
  });

  // Thinking: the fold selects WHICH text is on screen, so the projection
  // follows it. (The expanded branch renders markdown through a scratch DOM
  // element, which this DOM-free file can't exercise — the app-test covers
  // it; here the collapsed branch and the empty case are the pure logic.)
  function thinkingRow(text: string): SessionRowDescriptor {
    return assistantRow([
      { kind: "assistant_thinking", messageKey: "m1", text },
    ]);
  }

  test("a collapsed thinking block projects its label and visible preview", () => {
    const expansion = new ToolBlockExpansionState();
    expansion.set("thinking:turn.t1.message.m1.text", true, false);
    const rows = buildRows(
      [thinkingRow("Weighing the two designs.\nSecond line stays hidden.")],
      expansion,
    );
    expect(rows[0]).toEqual(["Thinking", "Weighing the two designs."]);
  });

  test("an empty thinking block projects nothing — its chrome is display:none", () => {
    const rows = buildRows([thinkingRow("")]);
    expect(rows[0]).toEqual([]);
  });

  test("unrendered system notes (source: other) project nothing", () => {
    const row = assistantRow([
      { kind: "system_note", messageKey: "m1", source: "other", text: "invisible text" },
    ]);
    const rows = buildRows([row]);
    expect(rows[0]).toEqual([]);
  });

  test("a user row with no message projects nothing", () => {
    const row = { kind: "user", turnKey: "t1" } as unknown as SessionRowDescriptor;
    const rows = buildRows([row]);
    expect(rows[0]).toEqual([]);
  });
});

describe("searchSegments — per-unit semantics", () => {
  test("matches order by row, then segment, then offset — and carry segment tags", () => {
    const rows = domRows([["b a", "a"], [], ["a b a"]]);
    const matches = searchSegments(rows, "a", NO_OPTIONS);
    expect(matches.map((m) => m.row)).toEqual([0, 0, 2, 2]);
    // Segment-relative offsets: row 0 segment 0 hit at 2, segment 1 hit at 0.
    expect(matches[0]).toEqual({
      row: 0, start: 2, end: 3, segment: 0, segmentKind: "dom", segmentKey: undefined,
    });
    expect(matches[1]).toEqual({
      row: 0, start: 0, end: 1, segment: 1, segmentKind: "dom", segmentKey: undefined,
    });
  });

  test("editor segments carry their owning key", () => {
    const rows: RowSegment[][] = [
      [
        { kind: "dom", text: "prose a" },
        { kind: "editor", key: "tu9", text: "file a" },
      ],
    ];
    const matches = searchSegments(rows, "a", NO_OPTIONS);
    expect(matches).toHaveLength(2);
    expect(matches[0]!.segmentKind).toBe("dom");
    expect(matches[1]).toMatchObject({
      segment: 1, segmentKind: "editor", segmentKey: "tu9",
    });
  });

  test("a query never matches across segment boundaries", () => {
    const rows = domRows([["prefix-end", "start-suffix"]]);
    expect(searchSegments(rows, "endstart", NO_OPTIONS)).toEqual([]);
    expect(searchSegments(rows, "end", NO_OPTIONS)).toHaveLength(1);
    expect(searchSegments(rows, "start", NO_OPTIONS)).toHaveLength(1);
  });

  test("invalid grep and empty query yield zero matches", () => {
    const rows = domRows([["anything"]]);
    expect(searchSegments(rows, "", NO_OPTIONS)).toEqual([]);
    expect(
      searchSegments(rows, "(", { ...NO_OPTIONS, grep: true }),
    ).toEqual([]);
  });

  test("the match limit caps the walk", () => {
    const rows = domRows([["aaaa", "aaaa"]]);
    expect(searchSegments(rows, "a", NO_OPTIONS, 5)).toHaveLength(5);
  });
});

describe("grouped rows", () => {
  const call = (id: string, toolName: string, input: unknown, more: Record<string, unknown> = {}): unknown => ({
    kind: "tool_use",
    messageKey: `m-${id}`,
    toolUseId: id,
    toolName,
    input,
    status: "done",
    result: "",
    structuredResult: null,
    ...more,
  });
  const turn = assistantRow([
    call("r1", "Read", { file_path: "/w/one.ts" }),
    call("r2", "Read", { file_path: "/w/two.ts" }),
    call("e1", "Edit", { file_path: "/w/three.ts" }),
    call("b1", "Bash", { command: "rm -r out" }),
  ]);
  const project = (view?: TranscriptView, expansion = new ToolBlockExpansionState(), row = turn): string[] =>
    buildTranscriptSearchSegments(fixtureSource([row]), emptyStore, expansion, undefined, view)[0].map((s) => s.text);
  const opened = (...keys: string[]): ToolBlockExpansionState => {
    const expansion = new ToolBlockExpansionState();
    for (const key of keys) expansion.set(key, false, true);
    return expansion;
  };
  const EVERY_BLOCK = ["Read", "one.ts", "Read", "two.ts", "Edit", "three.ts", "Bash", "rm -r out"];
  const READ_BOTH = "Read 2 files · one.ts and two.ts";

  test("in a verbose transcript, each call projects its own header", () => {
    expect(project()).toEqual(EVERY_BLOCK);
    expect(project("verbose")).toEqual(EVERY_BLOCK);
  });

  test("a closed row projects its head and none of its calls", () => {
    expect(project("condensed")).toEqual(["Read", READ_BOTH, "Changed", "three.ts", "rm -r out"]);
  });

  test("a row with a line written for its calls projects that line", () => {
    const summaries = { [workStretchKey({ scope: "row", firstCall: "r1", lastCall: "r2" })]: "Traced the inset" };
    const lines = { written: {}, summaries };
    const [segments] = buildTranscriptSearchSegments(
      fixtureSource([turn]),
      emptyStore,
      new ToolBlockExpansionState(),
      lines,
      "condensed",
    );
    expect(segments.map((segment) => segment.text).slice(0, 2)).toEqual(["Read", "Traced the inset"]);
  });

  test("an open row projects its head, its changed files, then its calls", () => {
    expect(project("condensed", opened("row:r1", "row:e1"))).toEqual([
      ...["Read", READ_BOTH, "Read", "one.ts", "Read", "two.ts"],
      ...["Changed", "three.ts", "three.ts", "Edit", "three.ts"],
      "rm -r out",
    ]);
  });

  test("a row of checks projects how each went, and open its calls too", () => {
    const row = assistantRow([
      call("c1", "Bash", { command: "bunx tsc --noEmit" }),
      call("c2", "Bash", { command: "bun test src" }),
    ]);
    expect(project("condensed", undefined, row)).toEqual(["Checks", "Type check green, tests green"]);
    expect(project("condensed", opened("row:c1"), row)).toEqual([
      ...["Checks", "Type check green, tests green"],
      ...["bunx tsc --noEmit", "bun test src"],
    ]);
  });

  test("consecutive work records project one line, and another call parts them", () => {
    const row = assistantRow([
      call("w1", "Bash", { command: "tugtool arc commit x", description: "Commit the round" }),
      call("w2", "Bash", { command: "tugtool arc step x done 1", description: "Close the step" }),
      call("r1", "Read", { file_path: "/w/one.ts" }),
      call("w3", "Edit", { file_path: "/w/.tug/arcs/x/baseline.md" }),
    ]);
    const line = "Commit the round · Close the step";
    expect(project("condensed", undefined, row)).toEqual([line, "Read", "Read one.ts", "baseline.md"]);
  });

  test("a red made good projects its mark, under the head of a closed row or in its own block, and not when verbose", () => {
    const row = assistantRow([
      call("c1", "Bash", { command: "bunx tsc" }, { status: "error", result: "Exit code 2" }),
      call("c2", "Bash", { command: "bunx tsc" }),
    ]);
    const records = { reports: { get: () => null, getSettled: () => null }, jobs: [] };
    const marked = (view: TranscriptView, expansion = new ToolBlockExpansionState()): string[] =>
      buildTranscriptSearchSegments(
        fixtureSource([row]),
        emptyStore,
        expansion,
        undefined,
        view,
        records,
      )[0].map((s) => s.text);
    expect(marked("condensed")).toEqual(["Checks", "Type check red then green", "Made good later"]);
    expect(marked("condensed", opened("row:c1"))).toEqual([
      ...["Checks", "Type check red then green"],
      ...["bunx tsc", "Made good later", "bunx tsc"],
    ]);
    expect(marked("verbose")).toEqual(["Bash", "bunx tsc", "Bash", "bunx tsc"]);
  });

  test("a call not placed yet is not on screen, and projects nothing", () => {
    const messages = [call("r1", "Read", { file_path: "/w/one.ts" }), call("b1", "Bash", {}, { status: "pending" })];
    const live = {
      kind: "assistant",
      turnKey: "t1",
      messageStart: 0,
      messageEnd: messages.length,
      activeTurn: { turnKey: "t1", messages },
    } as unknown as SessionRowDescriptor;
    expect(project("condensed", undefined, live)).toEqual(["Read", "Read one.ts"]);
    messages[0] = call("r1", "Read", { file_path: "/w/one.ts" }, { status: "pending" });
    expect(project("condensed", undefined, live)).toEqual(["Read", "one.ts"]);
  });
});

describe("a finished turn's condensed work", () => {
  let made = 0;
  const call = (toolName: string, input: unknown, more: Record<string, unknown> = {}): Record<string, unknown> => {
    made += 1;
    return {
      kind: "tool_use",
      messageKey: `m-${made}`,
      toolUseId: `w-${made}`,
      toolName,
      input,
      status: "done",
      result: "",
      structuredResult: null,
      ...more,
    };
  };
  const said = (text: string, more: Record<string, unknown> = {}): unknown => {
    made += 1;
    return { kind: "assistant_text", messageKey: `m-${made}`, text, ...more };
  };
  const note = (text: string): unknown => ({ kind: "system_note", messageKey: `n-${text}`, source: "arc", text });
  const thought = { kind: "assistant_thinking", messageKey: "m-thought", text: "hmm" };

  /** The row's units; prose, which is projected elsewhere, reads as `¶`. */
  const project = (
    messages: unknown[],
    {
      view = "condensed",
      open,
      workCondensed = true,
      reported = [],
    }: { view?: TranscriptView; open?: string; workCondensed?: boolean; reported?: unknown[] } = {},
  ): string[] => {
    const expansion = new ToolBlockExpansionState();
    if (open !== undefined) expansion.set(open, false, true);
    const row = { ...assistantRow(messages), workCondensed };
    const settled = new ReportStore();
    for (const id of reported) settled.restoreSettled(String(id), [{ run_id: "r", text: "done", finished: true }], 1);
    const records = { reports: settled, jobs: [] };
    return buildTranscriptSearchSegments(fixtureSource([row]), emptyStore, expansion, undefined, view, records)[0].map(
      (s) => (s.kind === "dom" && s.pending === true ? "¶" : s.text),
    );
  };

  const read = call("Read", { file_path: "/w/one.ts" });
  const check = call("Bash", { command: "bun test" });
  const turn = [said("Looking."), read, note("step started"), thought, check, said("Done.")];
  const CHECKS = ["Checks", "Tests green"];
  const WORKED = ["Worked", "Read once"];
  const EVERYTHING = ["¶", "Read", "one.ts", "step started", "Thinking", "¶", "Bash", "bun test", "¶"];
  const GROUPED = ["¶", "Read", "Read one.ts", "step started", "Thinking", "¶", "Checks", "Tests green", "¶"];

  test("closed, the answer, the notes and the checks stand under one line", () => {
    expect(project(turn)).toEqual([...WORKED, "step started", ...CHECKS, "¶"]);
  });

  test("a call that reported stands, with the whole of the row it is in", () => {
    const wait = call("Bash", { command: "rm -r out" });
    expect(project([read, wait, said("Done.")])).toEqual([...WORKED, "¶"]);
    expect(project([read, wait, said("Done.")], { reported: [wait.toolUseId] })).toEqual([...WORKED, "rm -r out", "¶"]);
    const [one, two] = [call("Read", { file_path: "/w/two.ts" }), call("Bash", { command: "ls src" })];
    const edited = call("Edit", { file_path: "/w/three.ts" });
    const units = project([one, two, edited, said("Done.")], { reported: [two.toolUseId] });
    expect([units.slice(0, 3), units.length]).toEqual([["Worked", "Changed 1 file", "Read"], 5]);
  });

  test("a subagent that reported keeps the block it is drawn in", () => {
    const agent = call("Agent", { description: "Review the parser" });
    const inside = call("Bash", { command: "rm -r out" }, { parentToolUseId: agent.toolUseId });
    expect(project([agent, inside, said("Done.")])[0]).toBe("Worked");
    expect(project([agent, inside, said("Done.")], { reported: [inside.toolUseId] })[0]).not.toBe("Worked");
  });

  test("a turn whose every call reported, or that only checked, is not condensed", () => {
    const wait = call("Bash", { command: "rm -r out" });
    expect(project([said("Looking."), wait, said("Done.")], { reported: [wait.toolUseId] })).toEqual(["¶", "rm -r out", "¶"]);
    expect(project([said("Looking."), check, said("Done.")])).toEqual(["¶", ...CHECKS, "¶"]);
  });

  test("open, the work follows its line", () => {
    expect(project(turn, { open: `worked:${String(read.toolUseId)}` })).toEqual([...WORKED, ...GROUPED]);
  });

  test("nothing is condensed when verbose, or before the user moves on", () => {
    expect(project(turn, { view: "verbose" })).toEqual(EVERYTHING);
    expect(project(turn, { workCondensed: false })).toEqual(GROUPED);
  });

  test("a turn with no answer after its last call is not condensed", () => {
    expect(project([said("Looking."), read])).toEqual(["¶", "Read", "Read one.ts"]);
    const refused = said("You've hit your limit", { apiError: { error: "rate_limit" } });
    expect(project([read, refused])).toEqual(["Read", "Read one.ts", "¶"]);
  });

  test("thinking after the last call is work, and prose there is the answer", () => {
    expect(project([read, thought, said("One."), said("Two.")])).toEqual(["Worked", "Read once", "¶", "¶"]);
  });

  test("a call that drew a chart stands, and a turn that did nothing else is not condensed", () => {
    const spec = JSON.stringify({ tugchart: 1, form: "sparkline", values: [1, 2, 3] });
    const chart = call(
      "Bash",
      { command: "tugtool chart commits" },
      { result: `TUG-CHART: ${spec}`, structuredResult: { stdout: `TUG-CHART: ${spec}`, stderr: "" } },
    );
    const units = project([read, chart, said("Done.")]);
    expect(units.slice(0, 3)).toEqual(["Worked", "Read once", "tugtool chart commits"]);
    expect(units[units.length - 1]).toBe("¶");
    expect(project([chart, said("Done.")])[0]).toBe("tugtool chart commits");
  });

  test("a grouped row's head is condensed with its calls, and is still closed when the work is open", () => {
    const reads = [read, call("Read", { file_path: "/w/two.ts" }), said("Done.")];
    expect(project(reads)).toEqual(["Worked", "Read 2 times", "¶"]);
    expect(project(reads, { open: `worked:${String(read.toolUseId)}` })).toEqual([
      ...["Worked", "Read 2 times"],
      ...["Read", "Read 2 files · one.ts and two.ts", "¶"],
    ]);
  });
});

describe("stripAnsi", () => {
  test("plain text passes through untouched (fast path)", () => {
    expect(stripAnsi("no escapes here")).toBe("no escapes here");
  });

  test("SGR color sequences are removed", () => {
    expect(stripAnsi("\u001b[31mred\u001b[0m and \u001b[1;32mgreen\u001b[0m")).toBe(
      "red and green",
    );
  });

  test("OSC hyperlinks and titles are removed", () => {
    expect(stripAnsi("\u001b]8;;https://x\u0007label\u001b]8;;\u0007")).toBe("label");
    expect(stripAnsi("\u001b]0;title\u0007body")).toBe("body");
  });

  test("cursor movement and two-character escapes are removed", () => {
    expect(stripAnsi("a\u001b[2Kb\u001b[1Ac")).toBe("abc");
    expect(stripAnsi("x\u001b=y")).toBe("xy");
  });
});
