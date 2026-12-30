/**
 * The charts drawn from a transcript's own record.
 */

import { beforeAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { runMeasureLoop } from "@/lib/chart/chart-measure";
import type { Message, ToolUseMessage } from "@/lib/code-session-store";
import type { ChartRound } from "@/lib/lazy/load-tuggraphics";

import { compile_round, initSync } from "../../../../crates/tuggraphics-wasm/pkg/tuggraphics_wasm.js";
import type { CheckOutcome } from "../checks";
import { type SessionTurn, sessionHeadSpec, type TimedTurn, turnTimeSpec } from "../figures";
import { rowItems, transcriptRows } from "../rows";

const ENGINE = join(import.meta.dir, "../../../../crates/tuggraphics-wasm/pkg/tuggraphics_wasm_bg.wasm");

beforeAll(() => {
  initSync({ module: readFileSync(ENGINE) });
});

/** The turn's start on the clock. */
const BEGAN = 1_700_000_000_000;

const COMMANDS = {
  read: "ls",
  check: "bun test",
  edit: "tugtool file rm a.ts",
  record: "tugtool arc commit a",
  other: "node a.js",
} as const;

/** Calls in order, each at its second of the turn. */
type Script = readonly (readonly [at: number, kind: keyof typeof COMMANDS])[];

const call = (id: string, at: number, command: string): ToolUseMessage => ({
  kind: "tool_use",
  messageKey: `m-${id}`,
  createdAt: BEGAN + at * 1000,
  toolUseId: id,
  toolName: "Bash",
  input: { command },
  status: "done",
  result: "",
  structuredResult: null,
  toolWallMs: 1,
});

/** A turn of `script`'s calls, each named by its place, that took `took` seconds. */
const turnOf = (script: Script, took: number): TimedTurn => ({
  messages: script.map(([at, kind], index) => call(String(index), at, COMMANDS[kind])),
  endedAt: BEGAN + took * 1000,
  wallClockMs: took * 1000,
  activeMs: took * 1000,
});

interface Spec {
  form: string;
  title: string;
  subtitle?: string;
  items?: { label: string; start: number; end: number; status?: string }[];
  categories?: string[];
  series?: { values: number[] }[];
}

/** `source` read back, once the chart engine itself has drawn it. */
function compiled(source: string | null): Spec | null {
  if (source === null) return null;
  const opts = JSON.stringify({ id_prefix: "t", motion: false, layers: "chart" });
  const round = runMeasureLoop(
    (table) => compile_round(source, opts, JSON.stringify(table)) as ChartRound,
    (_role, text) => ({ w: text.length * 6, a: 10, d: 3 }),
  );
  expect(round.status).toBe("done");
  return JSON.parse(source) as Spec;
}

/** Where the turn's time went, drawn. */
function drawn(turn: TimedTurn, outcomes: Readonly<Record<string, CheckOutcome>> = {}): Spec | null {
  const readers = {
    textOf: (message: { text: string }) => message.text,
    neverPaints: () => false,
    corrected: (one: ToolUseMessage) => one.result === "corrected",
  };
  const rows = transcriptRows(rowItems(turn.messages, readers, true));
  return compiled(turnTimeSpec(turn, rows, new Map(Object.entries(outcomes))));
}

/** Items in short: `Reading 10-68 accent`. */
const items = (spec: Spec | null): string[] =>
  (spec?.items ?? []).map(({ label, start, end, status }) => `${label} ${start}-${end}${status ? ` ${status}` : ""}`);

/** A step of an arc, in 241 seconds. */
const GREEN: Script = [
  [10, "read"], [30, "read"], [68, "check"], [80, "check"], [93, "read"],
  [118, "edit"], [150, "edit"], [195, "check"], [214, "record"], [230, "record"],
];

describe("where a turn's time went", () => {
  test("is its stretches of one kind, end to end", () => {
    const spec = drawn(turnOf(GREEN, 241), { "2": "green", "3": "green", "7": "green" });
    expect(items(spec)).toEqual([
      "Before the first call 0-10",
      "Reading 10-68 accent",
      "Checks 68-93 good",
      "Reading 93-118",
      "Edits 118-195",
      "Checks 195-214 good",
      "Record keeping 214-241",
    ]);
    // Two stretches of reading come to more than the one longer stretch of edits.
    expect(spec?.title).toBe("Reading took a third of the turn's 4m 01s");
  });

  test("words between two calls of a kind do not part their stretch", () => {
    const turn = turnOf([[0, "read"], [20, "read"], [40, "read"]], 60);
    const said: Message = { kind: "assistant_text", messageKey: "s", createdAt: BEGAN + 10_000, text: "So." };
    const [first, ...rest] = turn.messages;
    const spec = drawn({ ...turn, messages: [first, said, ...rest] });
    expect(items(spec)).toEqual(["Reading 0-60 accent"]);
    expect(spec?.title).toBe("Reading took nearly all of the turn's 1m 00s");
  });

  test("a stretch of checks is red for one red, and plain when nobody can say", () => {
    const turn = turnOf([[10, "check"], [30, "check"], [50, "edit"]], 60);
    const checks = (outcomes: Readonly<Record<string, CheckOutcome>>) => items(drawn(turn, outcomes))[1];
    expect(checks({ "0": "red", "1": "green" })).toBe("Checks 10-50 bad");
    expect(checks({ "0": "green", "1": null })).toBe("Checks 10-50");
    expect(drawn(turn)?.title).toBe("Checks took two thirds of the turn's 1m 00s");
  });

  test("a share no plain fraction is true of is a percentage", () => {
    expect(drawn(turnOf([[0, "read"], [42, "edit"], [71, "other"]], 100))?.title).toBe(
      "Reading took 42% of the turn's 1m 40s",
    );
  });

  test("past ten stretches it is each kind's total, the most first", () => {
    const script = Array.from({ length: 12 }, (_, at): Script[number] => [at * 10, at % 2 === 0 ? "read" : "edit"]);
    expect(drawn(turnOf(script.slice(0, 10), 100))?.form).toBe("spans");
    const spec = drawn(turnOf(script, 125));
    expect(spec?.form).toBe("bar");
    expect(spec?.categories).toEqual(["Edits", "Reading"]);
    expect(spec?.series?.[0].values).toEqual([65, 60]);
  });

  test("a call the hook corrected has no stretch", () => {
    const turn = turnOf([[0, "read"], [20, "check"], [40, "read"], [50, "read"]], 60);
    const messages = turn.messages.map((one, at) =>
      at === 1 ? { ...(one as ToolUseMessage), result: "corrected" } : one,
    );
    expect(items(drawn({ ...turn, messages }))).toEqual(["Reading 0-60 accent"]);
  });
});

describe("a turn whose time is not drawn", () => {
  test("one of two calls, or under half a minute of work", () => {
    expect(drawn(turnOf([[1, "read"], [20, "edit"]], 60))).toBeNull();
    const short = turnOf([[1, "read"], [5, "edit"], [9, "check"]], 60);
    expect(drawn(short)).not.toBeNull();
    // The rest of the minute was spent waiting for the user.
    expect(drawn({ ...short, activeMs: 29_000 })).toBeNull();
  });

  test("one with a call stamped outside it", () => {
    expect(drawn(turnOf([[1, "read"], [5, "edit"], [90, "check"]], 60))).toBeNull();
    expect(drawn(turnOf([[-1, "read"], [5, "edit"], [9, "check"]], 60))).toBeNull();
    // A later call of a stretch, whose own time is not on the chart.
    expect(drawn(turnOf([[1, "read"], [5, "edit"], [90, "edit"]], 60))).toBeNull();
  });
});

describe("the session's turns", () => {
  /** Finished turns that worked for `secs` each, all settled but the last. */
  const turnsOf = (secs: readonly number[]): SessionTurn[] =>
    secs.map((sec, at) => ({ origin: "user", activeMs: sec * 1000, settled: at < secs.length - 1 }));
  const head = (turns: readonly SessionTurn[], first = 1): Spec | null => compiled(sessionHeadSpec(turns, first));

  test("say so when a few of them took over half the time", () => {
    const spec = head(turnsOf([106, 327, 18, 1134, 29, 328, 675, 63, 145, 201]));
    expect(spec?.title).toBe("2 of these 10 turns took over half the time");
    expect(spec?.subtitle).toBeUndefined();
    expect(spec?.categories).toEqual(["1", "2", "3", "4", "5", "6", "7", "8", "9", "10"]);
    expect(spec?.series?.[0].values.slice(0, 2)).toEqual([106, 327]);
  });

  test("are counted, with their time in all, when none stand out", () => {
    expect(head(turnsOf([60, 60, 60]))?.title).toBe("3 turns, 3m 00s of work");
    // Two of four is more than a third of them.
    expect(head(turnsOf([90, 90, 60, 60]))?.title).toBe("4 turns, 5m 00s of work");
    // A session kept from before turns were timed still draws.
    expect(head(turnsOf([0, 0, 0]))?.title).toBe("3 turns, 0ms of work");
  });

  test("leave out the shell's, which keep their numbers", () => {
    const turns = turnsOf([10, 20, 30, 40, 50]);
    turns[1] = { ...turns[1], origin: "shell" };
    turns[2] = { ...turns[2], origin: "refs" };
    expect(head(turns)?.categories).toEqual(["1", "4", "5"]);
  });

  test("are the latest sixty, and say which", () => {
    const spec = head(turnsOf(Array.from({ length: 100 }, () => 10)));
    expect(spec?.categories).toHaveLength(60);
    expect(spec?.subtitle).toBe("Turns 41 to 100");
    expect(spec?.title).toBe("60 turns, 10m 00s of work");
  });

  test("keep the session's numbers when only its later ones are loaded", () => {
    const spec = head(turnsOf([10, 20, 30]), 41);
    expect(spec?.categories).toEqual(["41", "42", "43"]);
    expect(spec?.subtitle).toBe("Turns 41 to 43");
  });

  test("are not drawn until two have settled", () => {
    expect(head([])).toBeNull();
    expect(head(turnsOf([10]))).toBeNull();
    expect(head(turnsOf([10, 20]))).toBeNull();
    expect(head(turnsOf([10, 20]).map((turn) => ({ ...turn, settled: true })))).not.toBeNull();
    // A shell exchange settles nothing.
    const [one, two] = turnsOf([10, 20]);
    expect(head([one, { ...one, origin: "shell" }, two])).toBeNull();
  });
});
