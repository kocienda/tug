/**
 * share-turns.test.ts — the pure core of sharing turns: the selection edits,
 * the slice, the strings walk the scrub round trip rides, the header, the
 * signature that gates the outward actions, the Markdown, and the render
 * document's decoder. Plus the `/export` golden: the Markdown archive's bytes
 * do not move when it is routed through the share serializer.
 */

import { describe, expect, test } from "bun:test";

import type {
  CodeSessionSnapshot,
  Message,
  ToolUseMessage,
  TurnEntry,
} from "@/lib/code-session-store/types";
import type { SessionIdentity } from "@/lib/session-identity";
import type { TaggedValue } from "@/lib/tugbank-client";
import {
  applyOfferRunStrings,
  applyShareStrings,
  buildShareRenderDocument,
  buildShareFigureDocument,
  buildShareSlice,
  collectOfferRunStrings,
  collectShareStrings,
  compressTurnNumbers,
  decodeShareDocument,
  decodeShareRenderDocument,
  extendTo,
  selectableEntryKeys,
  shareEntryKey,
  shareEntryTurnKey,
  shareDocumentMarkdown,
  shareExpansionOverrides,
  shareHeader,
  shareOfferRuns,
  shareSignature,
  shareTurnNumbers,
  shareTurnTokens,
  shareEntryAddresses,
  shareSelectionLine,
  toggleTurn,
  toolCallSummaryLine,
  type ShareHeader,
  type ShareSelection,
} from "@/lib/share-turns";
import { transcriptToMarkdown } from "@/lib/transcript-export";
import { turnEntryToMarkdown } from "@/lib/turn-entry-markdown";
import { hashCommand, runOfferKey, type RunOfferRun } from "@/lib/run-offer-store";
import { ShareTurnsStore, type ShareArtifact } from "@/lib/share-turns-store";
import { DEFAULT_SHARE_SETTINGS, memoryShareSettings, parseShareSettings } from "@/lib/share-settings";
import { seedPathsFor } from "@/lib/code-session-store";

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

function turn(
  turnKey: string,
  origin: string,
  endedAt: number,
  messages: Message[],
): TurnEntry {
  return { turnKey, msgId: `m-${turnKey}`, origin, endedAt, messages } as unknown as TurnEntry;
}

function user(key: string, text: string): Message {
  return {
    kind: "user_message",
    text,
    attachments: [],
    origin: "user",
    submitAt: 1,
    messageKey: key,
    createdAt: 1,
  };
}

function prose(key: string, text: string): Message {
  return { kind: "assistant_text", text, messageKey: key, createdAt: 2 };
}

function tool(
  toolUseId: string,
  toolName: string,
  input: unknown,
  extra: Partial<ToolUseMessage> = {},
): ToolUseMessage {
  return {
    kind: "tool_use",
    toolUseId,
    toolName,
    input,
    status: "done",
    result: null,
    structuredResult: null,
    toolWallMs: 1,
    messageKey: `k-${toolUseId}`,
    createdAt: 3,
    ...extra,
  };
}

function thinking(key: string, text: string): Message {
  return { kind: "assistant_thinking", text, messageKey: key, createdAt: 4 };
}

function shellExchange(key: string, command: string, output: string, exitCode: number | null): Message {
  return {
    kind: "shell_exchange",
    exchangeId: `x-${key}`,
    command,
    output,
    exitCode,
    cwd: "/Users/u/src/tug",
    cwdAfter: "/Users/u/src/tug",
    startedAtMs: 1,
    settledAtMs: 2,
    messageKey: key,
    createdAt: 1,
  } as unknown as Message;
}

function refsRun(key: string, command: string): Message {
  return {
    kind: "refs_result",
    runId: `r-${key}`,
    opKind: "match",
    command,
    root: "/Users/u/src/tug",
    refs: [
      { index: 0, path: "src/a.ts", line: 12, columns: [], preview: { lineLen: 9, segments: [{ col: 0, text: "const a=1" }], elidedMatches: 0 } },
      { index: 1, path: "src/b.ts", line: null, columns: [], preview: null },
    ],
    inFlight: false,
    cancelled: false,
    notice: null,
    startedAtMs: 1,
    settledAtMs: 2,
    messageKey: key,
    createdAt: 1,
  } as unknown as Message;
}

const EMPTY: ShareSelection = { selected: new Set(), anchor: null };

/** Every entry key of the named turns of `transcript`: those turns, whole. */
function whole(transcript: ReadonlyArray<TurnEntry>, ...turnKeys: string[]): Set<string> {
  return new Set(selectableEntryKeys(transcript).filter((key) => turnKeys.includes(shareEntryTurnKey(key))));
}
const ORDER = ["a", "b", "c", "d", "e"];

function keys(state: ShareSelection): string[] {
  return [...state.selected].sort();
}

function snapshotAt(firstLoadedTurnIndex: number | null): CodeSessionSnapshot {
  return {
    replayWindow: firstLoadedTurnIndex === null ? null : { firstLoadedTurnIndex },
  } as unknown as CodeSessionSnapshot;
}

function identity(): SessionIdentity {
  return {
    project: "tug",
    projectDir: "/Users/u/src/tug",
    branch: null,
    tag: "curly-apple",
    customName: "Share work",
    description: null,
    state: null,
    id: "0f3c1e5a-0000-0000-0000-000000000000",
    shortId: "0f3c1e5a",
    resolved: true,
  } as unknown as SessionIdentity;
}

/** Noon on a local calendar day, so the date never straddles midnight. */
function localNoon(year: number, month: number, day: number): number {
  return new Date(year, month - 1, day, 12).getTime();
}

/** Prose, a tool call, and a thinking block — one turn each. */
function goldenTranscript(): TurnEntry[] {
  return [
    turn("t1", "user", 1000, [
      user("t1-user", "What is in the README?"),
      prose("m1-b0", "It describes **Tug**."),
    ]),
    turn("t2", "user", 2000, [
      user("t2-user", "Read the config"),
      {
        kind: "tool_use",
        toolUseId: "tu-1",
        toolName: "Read",
        input: { file_path: "/Users/u/proj/config.toml" },
        status: "done",
        result: '[tugtool]\nname = "x"',
        structuredResult: null,
        toolWallMs: 12,
        messageKey: "m2-b0",
        createdAt: 3,
      },
      prose("m2-b1", "The config names `x`."),
    ]),
    turn("t3", "user", 3000, [
      user("t3-user", "Think about it"),
      { kind: "assistant_thinking", text: "hmm, secret thoughts", messageKey: "m3-b0", createdAt: 4 },
      prose("m3-b1", "Done thinking."),
    ]),
  ];
}

// ---------------------------------------------------------------------------
// The /export golden
// ---------------------------------------------------------------------------

describe("/export Markdown", () => {
  test("is byte-identical to the archive it has always written", () => {
    expect(transcriptToMarkdown(goldenTranscript())).toBe(
      [
        "# Session transcript",
        "",
        "## You",
        "",
        "What is in the README?",
        "",
        "## Claude",
        "",
        "It describes **Tug**.",
        "",
        "## You",
        "",
        "Read the config",
        "",
        "## Claude",
        "",
        "## Tool: Read",
        "",
        "Input:",
        "```json",
        "{",
        '  "file_path": "/Users/u/proj/config.toml"',
        "}",
        "```",
        "",
        "Output:",
        "```",
        "[tugtool]",
        'name = "x"',
        "```",
        "",
        "## Response",
        "",
        "The config names `x`.",
        "",
        "## You",
        "",
        "Think about it",
        "",
        "## Claude",
        "",
        "Done thinking.",
        "",
      ].join("\n"),
    );
  });
});

// ---------------------------------------------------------------------------
// Selection
// ---------------------------------------------------------------------------

describe("selection edits", () => {
  test("a click toggles a turn and anchors there", () => {
    const on = toggleTurn(EMPTY, "b");
    expect(keys(on)).toEqual(["b"]);
    expect(on.anchor).toBe("b");
    const off = toggleTurn(on, "b");
    expect(keys(off)).toEqual([]);
    expect(off.anchor).toBe("b");
  });

  test("a shift-click extends forward and backward from the anchor", () => {
    const anchored = toggleTurn(EMPTY, "b");
    expect(keys(extendTo(anchored, "d", ORDER))).toEqual(["b", "c", "d"]);
    const back = toggleTurn(EMPTY, "d");
    expect(keys(extendTo(back, "a", ORDER))).toEqual(["a", "b", "c", "d"]);
  });

  test("an extend moves no anchor", () => {
    const anchored = toggleTurn(EMPTY, "c");
    const first = extendTo(anchored, "e", ORDER);
    expect(first.anchor).toBe("c");
    expect(keys(extendTo(first, "a", ORDER))).toEqual(["a", "b", "c", "d", "e"]);
  });

  test("an extend with no anchor is a toggle that sets one", () => {
    const state = extendTo(EMPTY, "c", ORDER);
    expect(keys(state)).toEqual(["c"]);
    expect(state.anchor).toBe("c");
  });

  test("picks may be non-contiguous", () => {
    const state = toggleTurn(toggleTurn(toggleTurn(EMPTY, "a"), "c"), "e");
    expect(keys(state)).toEqual(["a", "c", "e"]);
  });

  test("every entry is selectable, each on its own — ink and wheel turns too", () => {
    const transcript = [
      turn("u", "user", 1, [user("u-u", "ask"), prose("u-a", "answer")]),
      turn("s", "shell", 2, [shellExchange("x1", "ls", "", 0)]),
      turn("w", "wheel", 3, [user("w-u", "wheel asks"), prose("w-a", "answer")]),
      turn("r", "refs", 4, [refsRun("rr1", "/match a")]),
      turn("m", "user", 5, [user("m-u1", "one"), prose("m-a1", "A"), user("m-u2", "steer"), prose("m-a2", "B")]),
    ];
    expect(selectableEntryKeys(transcript)).toEqual([
      "u#0", "u#1", "s#0", "w#0", "w#1", "r#0", "m#0", "m#1", "m#2", "m#3",
    ]);
    expect(shareEntryKey("u", 1)).toBe("u#1");
    expect(shareEntryTurnKey("a#b#12")).toBe("a#b");
  });
});

// ---------------------------------------------------------------------------
// The slice
// ---------------------------------------------------------------------------

describe("buildShareSlice", () => {
  const transcript = (): TurnEntry[] => [
    turn("t1", "user", 1, [user("t1-u", "one"), thinking("t1-th", "private"), prose("t1-a", "first")]),
    turn("t2", "user", 2, [
      user("t2-u", "two"),
      tool("tu-a", "Bash", { command: "ls" }),
      tool("tu-b", "Read", { file_path: "x" }, { parentToolUseId: "tu-a" }),
      prose("t2-a", "second"),
    ]),
    turn("t3", "shell", 3, [prose("t3-a", "shell row")]),
    turn("t4", "user", 4, [user("t4-u", "four"), prose("t4-a", "fourth")]),
  ];

  test("removes thinking and keeps transcript order whatever the set order", () => {
    const slice = buildShareSlice(transcript(), whole(transcript(), "t4", "t1"), "full");
    expect(slice.map((t) => t.turnKey)).toEqual(["t1", "t4"]);
    expect(slice[0].messages.map((m) => m.kind)).toEqual(["user_message", "assistant_text"]);
  });

  test("honours each tool mode", () => {
    const full = buildShareSlice(transcript(), whole(transcript(), "t2"), "full");
    const summaries = buildShareSlice(transcript(), whole(transcript(), "t2"), "summaries");
    const response = buildShareSlice(transcript(), whole(transcript(), "t2"), "response");
    expect(full[0].messages.filter((m) => m.kind === "tool_use")).toHaveLength(2);
    expect(summaries[0].messages.filter((m) => m.kind === "tool_use")).toHaveLength(2);
    expect(response[0].messages.map((m) => m.kind)).toEqual(["user_message", "assistant_text"]);
  });

  test("response only keeps an answer's text after its last tool call, and drops the narration before it", () => {
    const answer = [
      turn("w", "user", 1, [
        user("w-u", "chart it"),
        prose("w-n1", "Let me look."),
        tool("w-t1", "Write", { file_path: "a" }),
        prose("w-n2", "Now run it."),
        tool("w-t2", "Bash", { command: "x" }),
        thinking("w-th", "hmm"),
        prose("w-r1", "Here is the chart."),
        prose("w-r2", "```tugchart\n{}\n```"),
      ]),
    ];
    const slice = buildShareSlice(answer, whole(answer, "w"), "response");
    expect(slice[0].messages.map((m) => m.messageKey)).toEqual(["w-u", "w-r1", "w-r2"]);
  });

  test("response only keeps an answer's last run of text when it ends on a tool call", () => {
    const answer = [
      turn("e", "user", 1, [
        user("e-u", "go"),
        prose("e-n1", "First."),
        tool("e-t1", "Read", { file_path: "a" }),
        prose("e-r1", "Second,"),
        thinking("e-th", "hmm"),
        prose("e-r2", "and more."),
        tool("e-t2", "Bash", { command: "x" }),
      ]),
    ];
    const slice = buildShareSlice(answer, whole(answer, "e"), "response");
    expect(slice[0].messages.map((m) => m.messageKey)).toEqual(["e-u", "e-r1", "e-r2"]);
  });

  test("response only keeps an answer with no tool calls whole, and a prompt and an ink turn whole", () => {
    const live = transcript();
    const slice = buildShareSlice(live, whole(live, "t1", "t3", "t4"), "response");
    expect(slice.map((t) => t.messages.map((m) => m.messageKey))).toEqual([
      ["t1-u", "t1-a"],
      ["t3-a"],
      ["t4-u", "t4-a"],
    ]);
    // The prompt alone, under response, is still the prompt.
    const promptOnly = buildShareSlice(live, new Set(["t2#0"]), "response");
    expect(promptOnly[0].messages.map((m) => m.kind)).toEqual(["user_message"]);
  });

  test("response only leaves out an answer with no text at all", () => {
    const answer = [turn("n", "user", 1, [user("n-u", "go"), tool("n-t", "Bash", { command: "x" })])];
    const slice = buildShareSlice(answer, new Set(["n#1"]), "response");
    expect(slice).toEqual([]);
  });

  test("an entry is shared alone: a prompt without its answer, an answer without its prompt", () => {
    const promptOnly = buildShareSlice(transcript(), new Set(["t1#0"]), "full");
    expect(promptOnly.map((t) => t.turnKey)).toEqual(["t1"]);
    expect(promptOnly[0].messages.map((m) => m.kind)).toEqual(["user_message"]);

    const answerOnly = buildShareSlice(transcript(), new Set(["t2#1"]), "full");
    expect(answerOnly[0].messages.map((m) => m.kind)).toEqual(["tool_use", "tool_use", "assistant_text"]);

    // One turn's prompt and another's answer: nothing between them rides along.
    const mixed = buildShareSlice(transcript(), new Set(["t4#1", "t1#0"]), "full");
    expect(mixed.map((t) => t.messages.map((m) => m.kind))).toEqual([["user_message"], ["assistant_text"]]);
    expect(
      shareDocumentMarkdown({ turns: mixed, toolMode: "full", header: { title: "T", project: "", dates: "", turns: "" } }),
    ).toBe("# T\n\n## You\n\none\n\n## Claude\n\nfourth\n");
  });

  test("holds a marked ink turn and never touches the live transcript", () => {
    const live = transcript();
    const slice = buildShareSlice(live, whole(live, "t1", "t3"), "full");
    expect(slice.map((t) => t.turnKey)).toEqual(["t1", "t3"]);
    (slice[0].messages[0] as { text: string }).text = "changed";
    expect((live[0].messages[0] as { text: string }).text).toBe("one");
    expect(live[0].messages).toHaveLength(3);
  });

  test("shareExpansionOverrides collapses top-level calls under summaries and opens them under full", () => {
    const slice = buildShareSlice(transcript(), whole(transcript(), "t2"), "full");
    expect(shareExpansionOverrides(slice, "summaries")).toEqual({ "tu-a": true });
    expect(shareExpansionOverrides(slice, "full")).toEqual({ "tu-a": false });
    expect(shareExpansionOverrides(slice, "response")).toEqual({});
  });
});

// ---------------------------------------------------------------------------
// The strings walk
// ---------------------------------------------------------------------------

describe("the strings walk", () => {
  const header: ShareHeader = { title: "Title /Users/u", project: "tug", dates: "d", turns: "#1" };
  const slice = (): TurnEntry[] => [
    turn("t1", "user", 1, [
      user("t1-u", "prompt"),
      tool("tu-1", "Edit", { file_path: "/a", edits: [{ old: "x", nested: { deep: "y" } }], n: 3 }, {
        result: "out",
        structuredResult: { lines: ["s1", "s2"] },
      }),
      prose("t1-a", "reply"),
    ]),
  ];

  test("collects every shown string, the header's title first", () => {
    expect(collectShareStrings(slice(), header)).toEqual([
      "Title /Users/u",
      "prompt",
      "/a",
      "x",
      "y",
      "out",
      "s1",
      "s2",
      "reply",
    ]);
  });

  test("round-trips unchanged", () => {
    const texts = collectShareStrings(slice(), header);
    const back = applyShareStrings(slice(), header, texts);
    expect(back).not.toBeNull();
    expect(back?.slice).toEqual(slice());
    expect(back?.header).toEqual(header);
  });

  test("an altered string lands at its place, deep in a tool input and in the title", () => {
    const texts = collectShareStrings(slice(), header);
    texts[0] = "Title ~";
    texts[4] = "[secret]";
    const back = applyShareStrings(slice(), header, texts);
    expect(back?.header?.title).toBe("Title ~");
    const call = back?.slice[0].messages[1] as ToolUseMessage;
    expect(call.input).toEqual({ file_path: "/a", edits: [{ old: "x", nested: { deep: "[secret]" } }], n: 3 });
  });

  test("an answer of the wrong length is refused", () => {
    expect(applyShareStrings(slice(), header, ["just one"])).toBeNull();
  });

  test("a boundary note's drawn facts ride the walk, not only its text", () => {
    const note = {
      kind: "system_note",
      source: "relocation",
      text: "Moved",
      relocation: { fromDir: "/Users/u/a", toDir: "/Users/u/b" },
      messageKey: "n1",
      createdAt: 5,
    } as Message;
    const turns = [turn("t1", "assistant", 1, [note])];
    expect(collectShareStrings(turns, null)).toEqual(["Moved", "/Users/u/a", "/Users/u/b"]);
    const back = applyShareStrings(turns, null, ["Moved", "~/a", "~/b"]);
    const moved = back?.slice[0].messages[0] as { relocation: { fromDir: string; toDir: string } };
    expect(moved.relocation).toEqual({ fromDir: "~/a", toDir: "~/b" });
  });

  test("a shell exchange's and a refs run's shown strings ride the walk", () => {
    const turns = [
      turn("s", "shell", 1, [shellExchange("sx", "cat .env", "TOKEN=abc", 0)]),
      turn("r", "refs", 2, [refsRun("rr", "/match const")]),
    ];
    expect(collectShareStrings(turns, null)).toEqual([
      "cat .env",
      "TOKEN=abc",
      "/Users/u/src/tug",
      "/Users/u/src/tug",
      "/match const",
      "/Users/u/src/tug",
      "src/a.ts",
      "const a=1",
      "src/b.ts",
    ]);
  });
});

// ---------------------------------------------------------------------------
// Summary lines, header, signature
// ---------------------------------------------------------------------------

describe("toolCallSummaryLine", () => {
  test("reads the first string among the summary keys, in key order", () => {
    expect(toolCallSummaryLine(tool("1", "Bash", { description: "list", command: "ls -la" }))).toBe(
      "→ Bash(ls -la)",
    );
    expect(toolCallSummaryLine(tool("2", "Grep", { pattern: "foo", path: "/x" }))).toBe("→ Grep(foo)");
    expect(toolCallSummaryLine(tool("3", "Task", { prompt: "  go\nnow  " }))).toBe("→ Task(go now)");
    expect(toolCallSummaryLine(tool("4", "Mystery", { n: 1 }))).toBe("→ Mystery()");
    expect(toolCallSummaryLine(tool("5", "Odd", null))).toBe("→ Odd()");
  });

  test("cuts at 80 characters with an ellipsis", () => {
    const long = "é".repeat(85);
    expect(toolCallSummaryLine(tool("1", "Read", { file_path: long }))).toBe(`→ Read(${"é".repeat(80)}…)`);
    const exact = "a".repeat(80);
    expect(toolCallSummaryLine(tool("2", "Read", { file_path: exact }))).toBe(`→ Read(${exact})`);
  });
});

describe("the header", () => {
  test("compresses turn numbers to ranges", () => {
    expect(compressTurnNumbers([3, 4, 5, 9])).toBe("#3–5, #9");
    expect(compressTurnNumbers([9, 3, 4, 4])).toBe("#3–4, #9");
    expect(compressTurnNumbers([7])).toBe("#7");
    expect(compressTurnNumbers([])).toBe("");
  });

  test("numbers turns as the card does and dates them locally", () => {
    const transcript = [
      turn("t1", "user", localNoon(2026, 11, 12), []),
      turn("s", "shell", localNoon(2026, 11, 12), []),
      turn("t2", "user", localNoon(2026, 11, 12), []),
      turn("t3", "assistant", localNoon(2026, 11, 13), []),
    ];
    const header = shareHeader({
      identity: identity(),
      transcript,
      selected: new Set(["t1#0", "t3#0"]),
      snapshot: snapshotAt(10),
    });
    expect(header.project).toBe("tug");
    expect(header.title.length).toBeGreaterThan(0);
    expect(header.turns).toBe("#11, #14");
    expect(header.dates).toBe("2026-11-12 – 2026-11-13");

    const oneDay = shareHeader({
      identity: identity(),
      transcript,
      selected: new Set(["t1#0", "t2#1"]),
      snapshot: snapshotAt(null),
    });
    expect(oneDay.turns).toBe("#1, #3");
    expect(oneDay.dates).toBe("2026-11-12");
  });
});

describe("shareSignature", () => {
  const base = { selected: new Set(["a", "b"]), toolMode: "summaries" as const, format: "pdf" as const };

  test("does not move with set insertion order", () => {
    expect(shareSignature(base)).toBe(shareSignature({ ...base, selected: new Set(["b", "a"]) }));
  });

  test("moves with each of its three parts", () => {
    const sig = shareSignature(base);
    expect(shareSignature({ ...base, selected: new Set(["a"]) })).not.toBe(sig);
    expect(shareSignature({ ...base, toolMode: "full" })).not.toBe(sig);
    expect(shareSignature({ ...base, format: "png" })).not.toBe(sig);
  });
});

// ---------------------------------------------------------------------------
// Markdown and the render document
// ---------------------------------------------------------------------------

describe("shareDocumentMarkdown", () => {
  const header: ShareHeader = {
    title: "Share work:curly-apple",
    project: "tug",
    dates: "2026-11-13",
    turns: "#2",
  };

  test("opens with the title and a facts line, and writes summaries as lines", () => {
    const slice = buildShareSlice(goldenTranscript(), whole(goldenTranscript(), "t2"), "summaries");
    expect(shareDocumentMarkdown({ turns: slice, toolMode: "summaries", header })).toBe(
      [
        "# Share work:curly-apple",
        "",
        "tug · 2026-11-13 · turns #2",
        "",
        "## You",
        "",
        "Read the config",
        "",
        "## Claude",
        "",
        "→ Read(/Users/u/proj/config.toml)",
        "",
        "## Response",
        "",
        "The config names `x`.",
        "",
      ].join("\n"),
    );
  });

  test("writes no tool sections under response, and no thinking in any mode", () => {
    const slice = buildShareSlice(goldenTranscript(), whole(goldenTranscript(), "t2", "t3"), "response");
    const md = shareDocumentMarkdown({ turns: slice, toolMode: "response", header });
    expect(md).not.toContain("Tool: Read");
    expect(md).not.toContain("→ Read");
    expect(md).not.toContain("## Response");
    expect(md).toContain("## Claude\n\nThe config names `x`.");
    expect(md).not.toContain("secret thoughts");
  });

  test("writes a shell exchange whole with its ANSI stripped, a refs run as lines, and the wheel by name", () => {
    const long = "x".repeat(9000);
    const turns = [
      turn("w", "wheel", 1, [{ ...user("wu", "Run the stage"), origin: "wheel" } as Message]),
      turn("s", "shell", 2, [shellExchange("sx", "ls", `\u001b[31mred\u001b[0m\n${long}\n`, 0)]),
      turn("r", "refs", 3, [refsRun("rr", "/match const")]),
    ];
    const md = shareDocumentMarkdown({ turns, toolMode: "summaries", header });
    expect(md).toContain("## Wheel\n\nRun the stage");
    expect(md).toContain("## Shell\n\n```\n$ ls\nred\n");
    expect(md).toContain(`${long}\n[exit 0]\n\`\`\``);
    expect(md).not.toContain("\u001b");
    expect(md).not.toContain("truncated");
    expect(md).toContain("## Refs\n\n```\n/match const\nsrc/a.ts:12: const a=1\nsrc/b.ts\n```");
  });

  test("the /export archive still writes no ink turn and calls the wheel You", () => {
    const turns = [
      turn("w", "wheel", 1, [{ ...user("wu", "Run the stage"), origin: "wheel" } as Message]),
      turn("s", "shell", 2, [shellExchange("sx", "ls", "out", 0)]),
    ];
    const md = shareDocumentMarkdown({ turns, toolMode: "full", header: null });
    expect(md).toBe("# Session transcript\n\n## You\n\nRun the stage\n");
  });
});

describe("decodeShareRenderDocument", () => {
  const doc = {
    version: 1,
    theme: "ironclad",
    width: 720,
    header: { title: "t", project: "p", dates: "d", turns: "#1" },
    toolMode: "summaries",
    modelName: null,
    turns: [{ turnKey: "t1", origin: "user", messages: [] }],
    turnNumbers: [1],
    turnTokens: [{ tokens: 4200, agentTokens: 0 }],
    offerRuns: [],
  };

  test("accepts the S03 shape", () => {
    expect(decodeShareRenderDocument(JSON.stringify(doc))?.turnNumbers).toEqual([1]);
  });

  test("refuses a wrong version", () => {
    expect(decodeShareRenderDocument(JSON.stringify({ ...doc, version: 2 }))).toBeNull();
  });

  test("refuses a shape mismatch", () => {
    expect(decodeShareRenderDocument("not json")).toBeNull();
    expect(decodeShareRenderDocument(JSON.stringify({ ...doc, toolMode: "some" }))).toBeNull();
    expect(decodeShareRenderDocument(JSON.stringify({ ...doc, turnNumbers: [] }))).toBeNull();
    expect(decodeShareRenderDocument(JSON.stringify({ ...doc, turnTokens: undefined }))).toBeNull();
    expect(decodeShareRenderDocument(JSON.stringify({ ...doc, turnTokens: [] }))).toBeNull();
    expect(decodeShareRenderDocument(JSON.stringify({ ...doc, turnTokens: [{ tokens: "4.2K" }] }))).toBeNull();
    expect(decodeShareRenderDocument(JSON.stringify({ ...doc, header: { title: "t" } }))).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// The store's gate
// ---------------------------------------------------------------------------

describe("decodeShareDocument", () => {
  const turns = {
    version: 1,
    theme: "ironclad",
    width: 720,
    header: { title: "t", project: "p", dates: "d", turns: "#1" },
    toolMode: "summaries",
    modelName: null,
    turns: [{ turnKey: "t1", origin: "user", messages: [] }],
    turnNumbers: [1],
    turnTokens: [{ tokens: 4200, agentTokens: 0 }],
    offerRuns: [],
  };
  const spec = '{"tugchart": 1, "form": "sparkline", "values": [1, 2, 3]}';

  test("a figure document round-trips, for every layers a door takes", () => {
    for (const layers of ["chart", "diagram", "any"] as const) {
      const figure = buildShareFigureDocument({ theme: "sloop", source: spec, layers });
      expect(decodeShareDocument(JSON.stringify(figure))).toEqual({ kind: "figure", document: figure });
    }
  });

  test("a turns document still decodes, as turns", () => {
    const decoded = decodeShareDocument(JSON.stringify(turns));
    expect(decoded?.kind).toBe("turns");
    const direct = decodeShareRenderDocument(JSON.stringify(turns));
    expect(direct).not.toBeNull();
    expect(decoded?.document).toEqual(direct!);
  });

  test("a malformed figure document is null, and is never read as turns", () => {
    const figure = buildShareFigureDocument({ theme: "sloop", source: spec, layers: "chart" });
    expect(decodeShareDocument(JSON.stringify({ ...figure, version: 2 }))).toBeNull();
    expect(decodeShareDocument(JSON.stringify({ ...figure, source: "" }))).toBeNull();
    expect(decodeShareDocument(JSON.stringify({ ...figure, source: 7 }))).toBeNull();
    expect(decodeShareDocument(JSON.stringify({ ...figure, layers: "drawing" }))).toBeNull();
    expect(decodeShareDocument(JSON.stringify({ ...figure, theme: null }))).toBeNull();
    // A whole turns document under a figure's kind is still a bad figure.
    expect(decodeShareDocument(JSON.stringify({ ...turns, kind: "figure" }))).toBeNull();
    expect(decodeShareDocument(JSON.stringify({ ...figure, kind: "turns" }))).toBeNull();
  });

  test("a malformed turns document is null", () => {
    expect(decodeShareDocument("not json")).toBeNull();
    expect(decodeShareDocument("[]")).toBeNull();
    expect(decodeShareDocument(JSON.stringify({ ...turns, width: 480 }))).toBeNull();
    expect(decodeShareDocument(JSON.stringify({ ...turns, turnNumbers: [] }))).toBeNull();
  });

  test("the turns decode refuses a figure document", () => {
    const figure = buildShareFigureDocument({ theme: "sloop", source: spec, layers: "chart" });
    expect(decodeShareRenderDocument(JSON.stringify(figure))).toBeNull();
  });
});

describe("the render document", () => {
  const transcript = [
    turn("a", "user", 10, [user("ua", "one"), prose("pa", "A")]),
    turn("b", "user", 20, [user("ub", "two"), prose("pb", "B")]),
    turn("c", "user", 30, [user("uc", "three"), prose("pc", "C")]),
  ];

  test("a non-contiguous pick keeps the numbers the card shows, past a load window", () => {
    const slice = buildShareSlice(transcript, whole(transcript, "c", "a"), "summaries");
    expect(shareTurnNumbers(slice, transcript, snapshotAt(null))).toEqual([1, 3]);
    expect(shareTurnNumbers(slice, transcript, snapshotAt(40))).toEqual([41, 43]);
  });

  test("each picked turn keeps the token figure the card shows, not its window", () => {
    const usage = (input: number) => ({
      inputTokens: input,
      outputTokens: 0,
      cacheReadInputTokens: 0,
      cacheCreationInputTokens: 0,
    });
    const costed = [
      { ...transcript[0]!, cost: usage(200_000) },
      { ...transcript[1]!, cost: usage(204_200) },
      { ...transcript[2]!, cost: usage(212_900) },
    ] as unknown as TurnEntry[];
    const snapshot = { ...snapshotAt(null), sessionInitTokens: 20_000, jobs: [] } as unknown as CodeSessionSnapshot;
    const slice = buildShareSlice(costed, whole(costed, "c", "a"), "summaries");
    expect(shareTurnTokens(slice, costed, snapshot)).toEqual([
      { tokens: 180_000, agentTokens: 0 },
      { tokens: 8_700, agentTokens: 0 },
    ]);
  });

  test("an ink turn keeps its own #s or #r number", () => {
    const mixed = [
      turn("s1", "shell", 1, [shellExchange("x1", "ls", "", 0)]),
      turn("a", "user", 2, [user("ua", "one"), prose("pa", "A")]),
      turn("r1", "refs", 3, [refsRun("rr1", "/match a")]),
      turn("s2", "shell", 4, [shellExchange("x2", "pwd", "", 0)]),
    ];
    const slice = buildShareSlice(mixed, whole(mixed, "s2", "a", "r1"), "summaries");
    expect(shareTurnNumbers(slice, mixed, snapshotAt(null))).toEqual([2, 1, 2]);
  });

  test("decodes as built", () => {
    const slice = buildShareSlice(transcript, whole(transcript, "b"), "full");
    const doc = buildShareRenderDocument({
      theme: "ironclad",
      header: { title: "t", project: "p", dates: "d", turns: "#2" },
      toolMode: "full",
      modelName: "claude-x",
      slice,
      turnNumbers: shareTurnNumbers(slice, transcript, snapshotAt(null)),
      turnTokens: [{ tokens: 4200, agentTokens: 0 }],
      offerRuns: [],
      charts: { tables: ["h1"], opens: [{ hash: "h2", anchor: "hit|3||||", report: null }] },
    });
    expect(decodeShareRenderDocument(JSON.stringify(doc))).toEqual(doc);
    // A document with no chart state reads as one that says nothing of charts.
    expect(decodeShareRenderDocument(JSON.stringify({ ...doc, charts: undefined }))?.charts).toEqual({
      tables: [],
      opens: [],
    });
    expect(decodeShareRenderDocument(JSON.stringify({ ...doc, charts: { tables: [1], opens: [] } }))).toBeNull();
  });
});

describe("a share of runnable offers", () => {
  function run(key: string, over: Partial<RunOfferRun> = {}): RunOfferRun {
    return {
      key,
      exchangeId: `x-${key}`,
      command: "ls /Users/me",
      status: "settled",
      output: "a\nb\n",
      exitCode: 0,
      cwd: "/Users/me/proj",
      startedAtMs: 1,
      settledAtMs: 2,
      stoppedBy: null,
      refused: false,
      lastOutputAtMs: null,
      quiet: null,
      ...over,
    };
  }

  test("only the settled runs of the slice's messages ride along", () => {
    const turns = [turn("a", "user", 1, [user("ua", "go"), prose("pa", "offer")])];
    const inSlice = run(runOfferKey("pa", 0, "ls /Users/me"));
    const running = run(runOfferKey("pa", 1, "sleep 5"), { status: "running" });
    const elsewhere = run(runOfferKey("pz", 0, "ls /Users/me"));
    expect(shareOfferRuns(turns, [inSlice, running, elsewhere])).toEqual([inSlice]);
  });

  test("a scrubbed run is keyed by its scrubbed command, which is what the page reads", () => {
    const before = run(runOfferKey("pa", 2, "ls /Users/me"));
    const texts = collectOfferRunStrings([before]);
    expect(texts).toEqual(["ls /Users/me", "a\nb\n", "/Users/me/proj"]);
    const [after] = applyOfferRunStrings([before], ["ls ~", "a\nb\n", "~/proj"])!;
    expect(after!.key).toBe(`pa#2#${hashCommand("ls ~")}`);
    expect(after!.command).toBe("ls ~");
    expect(after!.cwd).toBe("~/proj");
    expect(applyOfferRunStrings([before], ["ls ~"])).toBeNull();
  });

  test("the runs decode as built", () => {
    const slice = [turn("a", "user", 1, [user("ua", "go"), prose("pa", "offer")])];
    const doc = buildShareRenderDocument({
      theme: "ironclad",
      header: { title: "t", project: "p", dates: "d", turns: "#1" },
      toolMode: "full",
      modelName: null,
      slice,
      turnNumbers: [1],
      turnTokens: [{ tokens: 0, agentTokens: 0 }],
      offerRuns: [run("m#0#00000000")],
      charts: { tables: [], opens: [] },
    });
    expect(decodeShareRenderDocument(JSON.stringify(doc))).toEqual(doc);
    expect(decodeShareRenderDocument(JSON.stringify({ ...doc, offerRuns: undefined }))).toBeNull();
  });

  test("a tugrun fence is written out as bash, and nothing else is touched", () => {
    const t = turn("a", "user", 1, [
      prose("pa", "Run it:\n\n```tugrun\nmake check\n```\n\n````TugRun extra\nx\n````\n\nA ```tugrun``` mention."),
    ]);
    expect(turnEntryToMarkdown(t)).toBe(
      "Run it:\n\n```bash\nmake check\n```\n\n````bash extra\nx\n````\n\nA ```tugrun``` mention.",
    );
  });
});

describe("seedPathsFor", () => {
  test("writes one text path per assistant_text, with its text, and none for thinking or tools", () => {
    const turns = [
      turn("t1", "user", 10, [user("u1", "hi"), thinking("th1", "private"), prose("p1", "first"), tool("tu1", "Bash", {})]),
      turn("t2", "user", 20, [user("u2", "again"), prose("p2", "second"), prose("p3", "third")]),
    ];
    expect(seedPathsFor(turns)).toEqual([
      { path: "turn.t1.message.p1.text", value: "first" },
      { path: "turn.t2.message.p2.text", value: "second" },
      { path: "turn.t2.message.p3.text", value: "third" },
    ]);
  });

  test("a turn with no prose writes nothing", () => {
    expect(seedPathsFor([turn("t1", "user", 10, [user("u1", "hi"), thinking("th1", "x")])])).toEqual([]);
  });
});

describe("ShareTurnsStore held artifact", () => {
  const artifact: ShareArtifact = { format: "markdown", markdown: "# S", path: "", html: "" };

  function holding(): ShareTurnsStore {
    const store = new ShareTurnsStore();
    store.enter(["t1", "t3"]);
    store.setFormat("markdown");
    expect(store.holdsCurrent()).toBe(false);
    store.holdArtifact(store.signature(), artifact);
    return store;
  }

  test("a share starts as a PDF of the response only", () => {
    const s = new ShareTurnsStore().getSnapshot();
    expect(s.format).toBe("pdf");
    expect(s.toolMode).toBe("response");
  });

  test("nothing held before an artifact is made, current after it", () => {
    expect(holding().holdsCurrent()).toBe(true);
  });

  test("a toggle makes it stale, and toggling back makes it current again", () => {
    const store = holding();
    store.toggle("t2");
    expect(store.holdsCurrent()).toBe(false);
    store.toggle("t2");
    expect(store.holdsCurrent()).toBe(true);
  });

  test("a tool mode or format change makes it stale", () => {
    const store = holding();
    store.setToolMode("full");
    expect(store.holdsCurrent()).toBe(false);
    store.setToolMode("response");
    expect(store.holdsCurrent()).toBe(true);
    store.setFormat("pdf");
    expect(store.holdsCurrent()).toBe(false);
  });

  test("leaving and re-entering the mode starts with nothing held", () => {
    const store = holding();
    store.confirmPrivate();
    store.leave();
    store.enter(["t1", "t3"]);
    expect(store.holdsCurrent()).toBe(false);
    expect(store.getSnapshot().lastArtifact).toBeNull();
    expect(store.getSnapshot().privateConfirmed).toBe(false);
  });

  test("the snapshot is stable between edits and moves on one", () => {
    const store = new ShareTurnsStore();
    const before = store.getSnapshot();
    expect(store.getSnapshot()).toBe(before);
    store.enter();
    expect(store.getSnapshot()).not.toBe(before);
    expect(store.getSnapshot().active).toBe(true);
  });

  test("a shift-extend marks the range from the anchor", () => {
    const store = new ShareTurnsStore();
    store.enter();
    store.toggle("t3");
    store.extendTo("t4", ["t1", "t3", "t4"]);
    expect([...store.getSnapshot().selected].sort()).toEqual(["t3", "t4"]);
  });

  test("Mark All marks every given turn and drops the anchor; Clear unmarks them and keeps the mode", () => {
    const store = new ShareTurnsStore();
    store.enter();
    store.toggle("t3");
    store.markAll(["t1", "t3", "t4"]);
    expect([...store.getSnapshot().selected].sort()).toEqual(["t1", "t3", "t4"]);
    expect(store.getSnapshot().anchor).toBeNull();
    store.clearMarks();
    expect(store.getSnapshot().selected.size).toBe(0);
    expect(store.getSnapshot().anchor).toBeNull();
    expect(store.getSnapshot().active).toBe(true);
    // Clearing nothing publishes nothing.
    const before = store.getSnapshot();
    store.clearMarks();
    expect(store.getSnapshot()).toBe(before);
  });
});

describe("the shade's two steps", () => {
  test("a share opens on step 1 unless asked for step 2, and leaving goes back to step 1", () => {
    const store = new ShareTurnsStore(memoryShareSettings());
    store.enter();
    expect(store.getSnapshot().step).toBe("pick");
    store.setStep("send");
    expect(store.getSnapshot().step).toBe("send");
    store.leave();
    expect(store.getSnapshot().step).toBe("pick");
    store.enter(["t2#1"], "t2#1", "send");
    expect(store.getSnapshot().step).toBe("send");
    expect([...store.getSnapshot().selected]).toEqual(["t2#1"]);
  });

  test("Change Turns keeps the selection", () => {
    const store = new ShareTurnsStore(memoryShareSettings());
    store.enter(["t2#1"], "t2#1", "send");
    store.setStep("pick");
    expect([...store.getSnapshot().selected]).toEqual(["t2#1"]);
  });
});

describe("the settings Share Turns used last", () => {
  test("a machine that has never shared starts on Response only, PDF and Copy", () => {
    expect(DEFAULT_SHARE_SETTINGS).toEqual({ toolMode: "response", format: "pdf", action: "copy" });
    const s = new ShareTurnsStore(memoryShareSettings()).getSnapshot();
    expect([s.toolMode, s.format, s.action]).toEqual(["response", "pdf", "copy"]);
  });

  test("each choice is written as it is made", () => {
    const port = memoryShareSettings();
    const store = new ShareTurnsStore(port);
    store.setToolMode("full");
    store.setFormat("markdown");
    store.setAction("save");
    expect(port.current).toEqual({ toolMode: "full", format: "markdown", action: "save" });
  });

  test("entering reads them again, so another card's choice is the one offered", () => {
    const port = memoryShareSettings();
    const here = new ShareTurnsStore(port);
    const there = new ShareTurnsStore(port);
    there.setFormat("png");
    there.setToolMode("summaries");
    here.enter(["a#0"], "a#0", "send");
    expect([here.getSnapshot().format, here.getSnapshot().toolMode]).toEqual(["png", "summaries"]);
  });

  test("a stored value this build does not know reads as never set", () => {
    expect(
      parseShareSettings({
        toolMode: { kind: "string", value: "none" },
        format: { kind: "string", value: "markdown" },
        action: { kind: "string", value: 7 } as unknown as TaggedValue,
      }),
    ).toEqual({ toolMode: "response", format: "markdown", action: "copy" });
  });
});

describe("the selection line", () => {
  const snap = { replayWindow: { firstLoadedTurnIndex: 16 } } as unknown as CodeSessionSnapshot;
  const transcript = (): TurnEntry[] => [
    turn("t17", "user", 1, [user("u", "q"), prose("a", "x")]),
    turn("s1", "shell", 2, [shellExchange("sx", "ls", "", 0)]),
    turn("t18", "user", 3, [user("u2", "q2"), prose("a2", "y"), user("u3", "steer"), prose("a3", "z")]),
  ];

  test("names each selected entry by the address the card shows, in transcript order", () => {
    const t = transcript();
    const all = new Set(selectableEntryKeys(t));
    expect(shareEntryAddresses(t, snap, all)).toEqual(["#u17", "#a17", "#s1", "#u19", "#a19", "#u19.2", "#a19.2"]);
    expect(shareEntryAddresses(t, snap, new Set(["t17#1"]))).toEqual(["#a17"]);
  });

  test("counts the entries and names the first few", () => {
    expect(shareSelectionLine(["#a17"])).toBe("1 turn · #a17");
    expect(shareSelectionLine(["#u17", "#a17", "#u18", "#a18"])).toBe("4 turns · #u17, #a17, #u18, #a18");
    expect(shareSelectionLine(["#u1", "#a1", "#u2", "#a2", "#u3", "#a3", "#u4", "#a4"])).toBe(
      "8 turns · #u1, #a1, #u2, #a2, #u3, #a3 and 2 more",
    );
    expect(shareSelectionLine([])).toBe("No turns selected");
  });
});
