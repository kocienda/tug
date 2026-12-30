/**
 * Which calls of a turn ran the same check, and how each one went.
 */

import { describe, expect, test } from "bun:test";

import type { Message, ToolUseMessage } from "@/lib/code-session-store";
import type { Report, Run } from "@/lib/report-store";

import { type CheckEnd, checkHistories, checkOutcome, checksLeft, madeGood, turnChecks } from "../checks";

const bash = (id: string, command: string, more: Partial<ToolUseMessage> = {}): ToolUseMessage => ({
  kind: "tool_use",
  messageKey: `m-${id}`,
  createdAt: 0,
  toolUseId: id,
  toolName: "Bash",
  input: { command },
  status: "done",
  result: "",
  structuredResult: null,
  toolWallMs: 1,
  ...more,
});

const checksOf = (messages: readonly Message[]) => turnChecks(messages, (call) => call.result === "corrected");

/** For each command, the places in the list of its earlier runs. */
function history(...commands: string[]): number[][] {
  const checks = checksOf(commands.map((command, at) => bash(String(at), command)));
  return commands.map((_, at) => (checks.get(String(at))?.earlierRuns ?? []).map((call) => Number(call.toolUseId)));
}

/** Whether two commands, each the first of its turn, run the same check. */
const same = (a: string, b: string): boolean =>
  checksOf([bash("a", a)]).get("a")?.key === checksOf([bash("b", b)]).get("b")?.key;

describe("the same check", () => {
  test("whatever leads it, redirects it or filters it", () => {
    expect(same("bun test src", "CI=1 bun test src 2>&1 | tail -3")).toBe(true);
    expect(same("bun  test src", "bun test 'src' > /dev/null; echo done")).toBe(true);
  });

  test("not with other arguments, or another check beside it", () => {
    expect(same("bun test src", "bun test src/lib")).toBe(false);
    expect(same("bun test 'a b'", "bun test a b")).toBe(false);
    expect(same("bun test", "bunx tsc && bun test")).toBe(false);
  });

  test("in the directory of the last cd before it", () => {
    expect(same("cd /w && bun test", "cd /w/ ; bun test")).toBe(true);
    expect(same("cd /w && bun test", "cd /v && bun test")).toBe(false);
    expect(same("cd /w && cd a && bun test", "cd /w/a && bun test")).toBe(true);
    // A move after the check is not where it ran.
    expect(same("bun test && cd /w", "bun test")).toBe(true);
  });

  test("an unknown directory is the same only as an unknown one", () => {
    expect(same("bun test", "bun test")).toBe(true);
    expect(same("bun test", "cd /w && bun test")).toBe(false);
    expect(same("cd /w; cd -; bun test", "bun test")).toBe(true);
  });
});

describe("a check's earlier runs", () => {
  test("none, then one, then two", () => {
    expect(history("bun test", "ls", "bun test | tail -3", "bun test src", "bun test")).toEqual([[], [], [0], [], [0, 2]]);
  });

  test("a directory carries over from an earlier call, whatever that call did", () => {
    expect(history("cd /w && bun test", "bun test", "cd /v && ls", "bun test", "cd /w && bun test")).toEqual([
      [],
      [0],
      [],
      [],
      [0, 1],
    ]);
  });

  test("a call that never ran and a subagent's are not among them", () => {
    const checks = checksOf([
      bash("a", "cd /w && bun test", { result: "corrected", status: "error" }),
      bash("b", "cd /w && bun test", { parentToolUseId: "agent" }),
      bash("c", "bun test"),
      bash("d", "bun test"),
    ]);
    expect([...checks.keys()]).toEqual(["c", "d"]);
    expect(checks.get("d")?.earlierRuns.map((call) => call.toolUseId)).toEqual(["c"]);
  });
});

describe("how a row's checks went", () => {
  type Ran = [command: string, end: CheckEnd["phase"] | CheckEnd];
  /** `name: states` for the calls from `from` on, which are a turn's last row. */
  const went = (ran: Ran[], from = 0): string[] => {
    const calls = ran.map(([command], at) => bash(String(at), command));
    const histories = checkHistories(calls.slice(from), checksOf(calls), ({ toolUseId }) => {
      const end = ran[Number(toolUseId)][1];
      return { end: typeof end === "string" ? { phase: end } : end, report: null };
    });
    return histories.map(({ name, states }) => `${name}: ${states.join(" ")}`);
  };

  test("each by name, in the order they first ran", () => {
    expect(went([["bunx tsc", "error"], ["bun test", "success"], ["bunx tsc", "success"]])).toEqual([
      "type check: red green",
      "tests: green",
    ]);
  });

  test("a green selection does not make another selection's red good", () => {
    expect(went([["bun test a", "error"], ["bun test b", "success"]])).toEqual(["tests: red red"]);
    expect(went([["bun test a", "error"], ["bun test b", "success"], ["bun test a", "success"]])).toEqual([
      "tests: red red green",
    ]);
  });

  test("a call that ended with nothing known of it says how it ended", () => {
    expect(went([["bun test", "interrupted"], ["bun test", "steered"], ["bun test | tail -3", "success"]])).toEqual([
      "tests: stopped refused unknown",
    ]);
  });

  test("a call still running is left out, its background job's run included", () => {
    expect(went([["bun test", "in_flight"]])).toEqual([]);
    expect(went([["bun test", { phase: "success", job: { status: "running" } }]])).toEqual([]);
    expect(went([["bun test", { phase: "success", job: { status: "failed" } }]])).toEqual(["tests: red"]);
  });

  test("one call's several checks went one way together", () => {
    expect(went([["bunx tsc && bun test", "error"]])).toEqual(["type check and tests: red"]);
  });

  test("an earlier row's red is no part of this one", () => {
    expect(went([["bun test", "error"], ["bun test", "success"]], 1)).toEqual(["tests: green"]);
  });
});

describe("a red made good", () => {
  type Unit = [name: string, status: "pass" | "fail"];
  /** An app-test batch: every file named, with how it went. */
  const batch = (...units: Unit[]): Run => ({
    runId: "r",
    label: "app-test",
    unit: "file",
    done: units.length,
    total: units.length,
    failures: units.filter(([, status]) => status === "fail").length,
    units: units.map(([name, status], index) => ({ name, status, index })),
    finished: true,
  });
  /** A test run: counts, and only its reds by name. */
  const tests = (total: number, ...reds: string[]): Run => ({
    runId: "r",
    label: "bun test",
    unit: "test",
    done: total,
    total,
    failures: reds.length,
    units: reds.map((name) => ({ name, status: "fail" })),
    finished: true,
  });
  interface Ran {
    command: string;
    runs?: Run[];
    phase?: CheckEnd["phase"];
  }
  /** The marks of a turn that made these calls, by their place in it. */
  const marksOf = (...ran: Ran[]): Record<string, string> => {
    const checks = checksOf(ran.map(({ command }, at) => bash(String(at), command)));
    return Object.fromEntries(
      madeGood(checks, ({ toolUseId }) => {
        const { phase = "success", runs } = ran[Number(toolUseId)];
        return { end: { phase }, report: runs === undefined ? null : { toolUseId, runs } };
      }),
    );
  };
  const red: Ran = { command: "cd /w && bun test src", runs: [tests(40, "adds")], phase: "error" };
  const green = (command: string): Ran => ({ command, runs: [tests(40)] });

  test("by the same check gone green, in its own words", () => {
    expect(marksOf(red, green("bun test src | tail -3"))).toEqual({ 0: "Made good later: 40 tests passed" });
  });

  test("not by another selection, or another directory", () => {
    expect(marksOf(red, green("bun test src/lib"))).toEqual({});
    expect(marksOf(red, green("cd /v && bun test src"))).toEqual({});
  });

  test("not by a run before it, nor by one still going", () => {
    expect(marksOf(green(red.command), red)).toEqual({});
    expect(marksOf(red, { ...green(red.command), phase: "in_flight" })).toEqual({});
  });

  test("a later red leaves the mark, and has none of its own", () => {
    expect(Object.keys(marksOf(red, green(red.command), red))).toEqual(["0"]);
    expect(Object.keys(marksOf(red, red, green(red.command)))).toEqual(["0", "1"]);
  });

  test("with no recorded run, by an exit status that is the check's own", () => {
    const failed: Ran = { command: "bunx tsc", phase: "error" };
    expect(marksOf(failed, { command: "bunx tsc" })).toEqual({ 0: "Made good later" });
    expect(marksOf(failed, { command: "bunx tsc | tail -3" })).toEqual({});
  });

  test("a type check's green run counts no errors", () => {
    const errors = (n: number): Run => ({
      runId: "r",
      label: "tsc",
      unit: "error",
      done: n,
      total: n,
      failures: n,
      units: [],
      finished: true,
    });
    expect(
      marksOf(
        { command: "bunx tsc", runs: [errors(2)], phase: "error" },
        { command: "bunx tsc", runs: [errors(0)] },
      ),
    ).toEqual({ 0: "Made good later: no errors" });
  });

  describe("by the units it named", () => {
    const pair: Ran = { command: "just app-test a b c", runs: [batch(["a", "fail"], ["b", "fail"], ["c", "pass"])] };
    const alone = (...units: Unit[]): Ran => ({
      command: `just app-test ${units.map(([name]) => name).join(" ")}`,
      runs: [batch(...units)],
    });

    test("only once every one has passed", () => {
      expect(marksOf(pair, alone(["a", "pass"]))).toEqual({});
      expect(marksOf(pair, alone(["a", "pass"]), alone(["b", "pass"]))).toEqual({ 0: "Made good later: 1 file passed" });
    });

    test("a run red elsewhere can finish it, and is not quoted", () => {
      const last = alone(["a", "pass"], ["b", "pass"], ["d", "fail"]);
      expect(marksOf(pair, last)).toEqual({ 0: "Made good later" });
    });

    test("not in another directory, nor under another label", () => {
      const both = alone(["a", "pass"], ["b", "pass"]);
      expect(marksOf(pair, { ...both, command: `cd /v && ${both.command}` })).toEqual({});
      expect(marksOf(pair, { ...both, runs: [{ ...both.runs![0], label: "unit" }] })).toEqual({});
    });

    test("not while a red it counted has no name", () => {
      const counted = { ...pair, runs: [{ ...pair.runs![0], failures: 3 }] };
      expect(marksOf(counted, alone(["a", "pass"], ["b", "pass"]))).toEqual({});
    });
  });

  test("a troubled turn is marked when its green runs land, and not before", () => {
    const verify = "tugtool arc verify x";
    const turn: Ran[] = [
      { command: verify, runs: [{ ...batch(["app-tests", "fail"]), label: "verify" }], phase: "error" },
      { command: "just app-test at1050", runs: [batch(["at1050", "fail"])], phase: "error" },
      { command: "just app-test at1046 at1050", phase: "steered" },
      { command: "just app-test at1046 at1050", runs: [batch(["at1046", "pass"], ["at1050", "pass"])] },
      { command: verify, runs: [{ ...batch(["app-tests", "pass"]), label: "verify" }] },
    ];
    const marked = turn.map((_, at) => Object.keys(marksOf(...turn.slice(0, at + 1))));
    expect(marked).toEqual([[], [], [], ["1"], ["0", "1"]]);
  });
});

describe("how a turn's work left its checks", () => {
  /** Each command with whether its call failed; `among` picks the calls asked about. */
  const left = (ran: [command: string, failed?: "failed"][], among = ran.map((_, at) => at)) =>
    checksLeft(
      checksOf(ran.map(([command], at) => bash(String(at), command))),
      ({ toolUseId }) => ({ end: { phase: ran[Number(toolUseId)][1] ? "error" : "success" }, report: null }),
      new Set(among.map(String)),
    );

  test("by the latest run of every check", () => {
    expect(left([["bun test", "failed"], ["bunx tsc"], ["bun test"]])).toBe("green");
    expect(left([["bun test"], ["bunx tsc"], ["bun test", "failed"]])).toBe("red");
    expect(left([["bun test", "failed"], ["bunx tsc"]])).toBe("red");
  });

  test("a run nobody can judge changes nothing, and nothing known says nothing", () => {
    expect(left([["bun test", "failed"], ["bun test | tail -3"]])).toBe("red");
    expect(left([["bun test | tail -3"]])).toBeNull();
    expect(left([["ls"]])).toBeNull();
  });

  test("only the calls asked about count", () => {
    expect(left([["bunx tsc", "failed"], ["bun test"]], [1])).toBe("green");
  });
});

describe("how a check went", () => {
  const run = (more: Partial<Run>): Run => ({
    runId: "r",
    label: "bun test",
    unit: "test",
    done: 4,
    total: 4,
    failures: 0,
    units: [],
    finished: true,
    ...more,
  });
  const report = (...runs: Run[]): Report => ({ toolUseId: "a", runs });
  const green = run({});
  const red = run({ runId: "s", failures: 1, units: [{ name: "t", status: "fail" }] });
  const cut = run({ runId: "u", done: 2, finished: undefined });
  const went = (command: string, end: CheckEnd = { phase: "success" }, reported: Report | null = null) =>
    checkOutcome(bash("a", command), end, reported);

  test("by its runs: red if any is, green if all are, otherwise unknown", () => {
    expect(went("bun test", undefined, report(green))).toBe("green");
    expect(went("bun test", undefined, report(red, green))).toBe("red");
    expect(went("bun test", undefined, report(green, cut))).toBeNull();
  });

  test("a red run is red under a filter's clean exit", () => {
    expect(went("bun test | tail -3", undefined, report(red))).toBe("red");
  });

  test("with no run, by an exit status that is its own", () => {
    expect(went("bunx tsc")).toBe("green");
    expect(went("cd /w && bunx tsc")).toBe("green");
    expect(went("bunx tsc", { phase: "error" })).toBe("red");
    expect(went("bunx tsc | tail -3")).toBeNull();
    expect(went("bunx tsc | tail -3", { phase: "error" })).toBeNull();
    expect(went("bunx tsc; echo done")).toBeNull();
    expect(went("bunx tsc; bun test")).toBeNull();
  });

  test("not while it runs, nor when it was cut short or never ran", () => {
    expect(went("bunx tsc", { phase: "in_flight" }, report(red))).toBeNull();
    expect(went("bunx tsc", { phase: "interrupted" })).toBeNull();
    expect(went("bunx tsc", { phase: "steered" })).toBeNull();
  });

  test("a background launch says nothing until its job ends", () => {
    expect(went("bunx tsc", { phase: "success", job: { status: "running" } })).toBeNull();
    expect(went("bunx tsc", { phase: "success", job: { status: "completed" } })).toBe("green");
    expect(went("bunx tsc", { phase: "success", job: { status: "failed" } })).toBe("red");
    const launch = bash("a", "bunx tsc", { input: { command: "bunx tsc", run_in_background: true } });
    expect(checkOutcome(launch, { phase: "success" }, null)).toBeNull();
  });
});
