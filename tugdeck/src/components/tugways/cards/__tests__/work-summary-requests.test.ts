/**
 * When a grouped row is asked about, what is said of it, and when the answer
 * is its title.
 */

import { beforeAll, describe, expect, test } from "bun:test";

import {
  _resetToolBlockRegistryForTests,
  registerToolBlock,
} from "@/components/tugways/cards/session-assistant-renderer-dispatch";
import { BashToolBlock } from "@/components/tugways/cards/blocks/bash-tool-block";
import { EditToolBlock } from "@/components/tugways/cards/blocks/edit-tool-block";
import { ReadToolBlock } from "@/components/tugways/cards/blocks/read-tool-block";
import type { CodeSessionSnapshot, Message, ToolUseMessage } from "@/lib/code-session-store";
import type { JobItem } from "@/lib/code-session-store/select-jobs";
import { turnEntry, userMessage } from "@/lib/code-session-store/__tests__/_helpers/messages";
import { bash, read, say, tool } from "@/lib/transcript-rows/__tests__/recorded-turns";
import { type WorkSummaryRequest, workStretchKey } from "@/lib/transcript-rows/work-summary";
import { TRANSCRIPT_VIEW_OFF, type TranscriptView } from "@/lib/transcript-view-store";
import { UnsettledWorkStore } from "@/lib/unsettled-work-store";

import { type CheckRecords, rowTitle } from "../reds-made-good";
import { workedTitle } from "../transcript-worked";
import { type WatchedSession, watchFinishedWork } from "../work-summary-requests";

beforeAll(() => {
  _resetToolBlockRegistryForTests();
  registerToolBlock("bash", BashToolBlock);
  registerToolBlock("read", ReadToolBlock);
  registerToolBlock("edit", EditToolBlock);
});

const GROUPED: TranscriptView = {
  ...TRANSCRIPT_VIEW_OFF,
  group_reading: true,
  group_checks: true,
  group_edits: true,
  quiet_records: true,
};
const NO_REPORTS = { get: () => null, getSettled: () => null };

const done = (call: ToolUseMessage, more: Partial<ToolUseMessage> = {}): ToolUseMessage => ({
  ...call,
  status: "done",
  result: "",
  ...more,
});

/** A session a test moves by hand, and what it was asked. */
class FakeSession {
  readonly asked: WorkSummaryRequest[] = [];
  readonly unsettled = new UnsettledWorkStore();
  isOn = true;
  isPrivate = false;
  view = GROUPED;
  private readonly heard = new Set<() => void>();
  private readonly spoken = new Set<() => void>();
  private readonly streamed = new Map<string, string>();
  private snapshot = {
    phase: "tool_work",
    transportState: "online",
    activeTurn: null,
    transcript: [],
    jobs: [],
    commandDescriptions: {},
    workSummaries: {},
  } as unknown as CodeSessionSnapshot;

  private readonly session = {
    subscribe: (listener: () => void) => {
      this.heard.add(listener);
      return () => this.heard.delete(listener);
    },
    observeStreamText: (listener: () => void) => {
      this.spoken.add(listener);
      return () => this.spoken.delete(listener);
    },
    getSnapshot: () => this.snapshot,
    streamingDocument: { get: (path: string) => this.streamed.get(path) },
    reports: NO_REPORTS,
    unsettledWork: this.unsettled,
    askWorkSummary: (request: WorkSummaryRequest) => this.asked.push(request),
  } as unknown as WatchedSession;

  watch(): this {
    watchFinishedWork(
      this.session,
      () => this.isOn,
      () => this.isPrivate,
      () => this.view,
    );
    return this;
  }

  set(next: Partial<CodeSessionSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...next };
    for (const listener of this.heard) listener();
  }

  /** The running turn holds `messages`. */
  turn(messages: readonly Message[], turnKey = "t1"): void {
    this.set({ activeTurn: { turnKey, messages, suppressed: false } as unknown as CodeSessionSnapshot["activeTurn"] });
  }

  /** The running turn ends with `messages`. */
  end(messages: readonly Message[], turnEndReason: "complete" | "interrupted" = "complete", turnKey = "t1"): void {
    const ended = { ...turnEntry({ turnKey, msgId: turnKey, messages: [...messages] }), turnEndReason };
    this.set({ activeTurn: null, phase: "idle", transcript: [...this.snapshot.transcript, ended] });
  }

  stream(turnKey: string, messageKey: string, text: string): void {
    this.streamed.set(`turn.${turnKey}.message.${messageKey}.text`, text);
    for (const listener of this.spoken) listener();
  }

  get stretches(): string[] {
    return this.asked.map(({ firstCall, lastCall }) => `${firstCall}-${lastCall}`);
  }
}

/** A watched session whose turn has begun. */
function begun(prepare: (session: FakeSession) => void = () => {}): FakeSession {
  const session = new FakeSession();
  prepare(session);
  session.watch().turn([]);
  return session;
}

describe("when a row is asked about", () => {
  const pair = [done(read("r1")), done(read("r2", "b.ts"))];

  test("at rest and followed, once", () => {
    const session = begun();
    session.turn([read("r1")]);
    session.turn(pair.slice(0, 1));
    session.turn(pair);
    expect(session.stretches).toEqual([]);
    session.turn([...pair, say("Found it.")]);
    expect(session.stretches).toEqual(["r1-r2"]);
    session.turn([...pair, say("Found it."), say("More.")]);
    session.end([...pair, say("Found it."), say("More.")]);
    expect(session.stretches).toEqual(["r1-r2"]);
  });

  test("when the turn ends with nothing after it, cut short or not", () => {
    for (const reason of ["complete", "interrupted"] as const) {
      const session = begun();
      session.turn(pair);
      session.end(pair, reason);
      expect(session.stretches).toEqual(["r1-r2"]);
    }
  });

  test("when a call of another kind or the user's words follow it", () => {
    const session = begun();
    session.turn([...pair, tool("e1", "Edit", { file_path: "a.ts" })]);
    expect(session.stretches).toEqual(["r1-r2"]);
    const steered = begun();
    steered.turn([...pair, userMessage({ turnKey: "t1", text: "Wait" })]);
    expect(steered.stretches).toEqual(["r1-r2"]);
  });

  test("not while the call that follows is still to say what it is", () => {
    const session = begun();
    session.turn([...pair, tool("b1", "Bash", {})]);
    expect(session.stretches).toEqual([]);
  });

  test("as soon as a sentence begins to stream after it", () => {
    const session = begun();
    session.turn([...pair, { ...say(""), messageKey: "s1" }]);
    expect(session.stretches).toEqual([]);
    session.stream("t1", "s1", "Fo");
    session.stream("t1", "s1", "Found");
    expect(session.stretches).toEqual(["r1-r2"]);
  });

  test("only when its background job ends, though the turn is over", () => {
    const session = begun();
    const job = { toolUseId: "c1", status: "running" } as JobItem;
    const check = [done(bash("c1", "bun test src"))];
    session.set({ jobs: [job] });
    session.turn(check);
    session.end(check);
    expect(session.stretches).toEqual([]);
    session.set({ jobs: [{ ...job, status: "completed" }] });
    session.set({ jobs: [] });
    expect(session.stretches).toEqual(["c1-c1"]);
  });

  test("again when a turn taken up again gives it another call", () => {
    const session = begun();
    session.turn(pair);
    session.end(pair);
    session.set({ transcript: [] });
    session.turn(pair);
    session.turn([...pair, done(read("r3"))]);
    session.end([...pair, done(read("r3"))]);
    expect(session.stretches).toEqual(["r1-r2", "r1-r3"]);
  });
});

describe("what is never asked about", () => {
  const work = [done(read("r1")), say("Found it.")];

  test("a private session's rows, even once it is private no longer", () => {
    const session = begun((made) => (made.isPrivate = true));
    session.turn(work);
    session.isPrivate = false;
    session.end(work);
    expect(session.stretches).toEqual([]);
  });

  test("rows that finish while the setting is off, unlike the ones after it is on", () => {
    const session = begun((made) => (made.isOn = false));
    session.turn(work);
    session.isOn = true;
    session.turn([...work, done(read("r2")), say("And there.")]);
    expect(session.stretches).toEqual(["r2-r2"]);
  });

  test("a replay's rows, while it runs and when it has all arrived", () => {
    const session = begun((made) => made.set({ phase: "replaying" }));
    session.turn(work);
    session.end(work);
    session.set({ phase: "idle" });
    expect(session.stretches).toEqual([]);
  });

  test("rows that had finished before their turn was first seen, unlike the ones after", () => {
    const session = new FakeSession().watch();
    session.turn(work);
    expect(session.stretches).toEqual([]);
    session.turn([...work, done(read("r2")), say("And there.")]);
    expect(session.stretches).toEqual(["r2-r2"]);
  });

  test("rows that are not drawn, and stretches of work records", () => {
    const session = begun((made) => (made.view = TRANSCRIPT_VIEW_OFF));
    session.turn(work);
    expect(session.stretches).toEqual([]);
    const records = begun();
    records.turn([done(bash("w1", "tugtool arc commit x")), say("Done.")]);
    expect(records.stretches).toEqual([]);
  });
});

describe("whose title is still to change", () => {
  const pair = [done(read("r1")), done(read("r2", "b.ts"))];
  const followed = [...pair, say("Found it.")];
  const key = workStretchKey({ scope: "row", firstCall: "r1", lastCall: "r2" });
  const passing = (session: FakeSession): boolean => session.unsettled.has(key);
  const asked = (): FakeSession => {
    const session = begun();
    session.turn(followed);
    expect(passing(session)).toBe(true);
    return session;
  };

  test("a row's from its work until its line is written", () => {
    const session = begun();
    session.turn([pair[0], read("r2", "b.ts")]);
    expect(passing(session)).toBe(true);
    session.turn(pair);
    expect(passing(session)).toBe(true);
    session.turn(followed);
    session.end(followed);
    expect(passing(session)).toBe(true);
    session.set({ workSummaries: { [key]: "Traced the inset" } });
    expect(passing(session)).toBe(false);
  });

  test("not once it is known that no line was written", () => {
    const session = asked();
    session.set({ workSummaries: { [key]: "" } });
    expect(passing(session)).toBe(false);
  });

  test("not once the connection that would bring the answer is lost", () => {
    const session = asked();
    session.set({ transportState: "offline" });
    expect(passing(session)).toBe(false);
  });

  test("not a finished row that is never asked about", () => {
    for (const prepare of [
      (made: FakeSession) => void (made.isPrivate = true),
      (made: FakeSession) => void (made.isOn = false),
      (made: FakeSession) => made.set({ phase: "replaying" }),
    ]) {
      const session = begun(prepare);
      session.turn(pair);
      expect(passing(session)).toBe(true);
      session.turn(followed);
      expect(passing(session)).toBe(false);
    }
  });
});

describe("what is said of a row", () => {
  test("its calls in their own words or by tool and subject, and what came before", () => {
    const session = begun();
    session.set({ commandDescriptions: { b1: "List the sources" } });
    session.turn([
      say("First."),
      say("Now the inset."),
      done(tool("r1", "Read", { file_path: "/w/cell.tsx" })),
      done(bash("b1", "ls src")),
      done(tool("g1", "Grep", { pattern: "inset" }), { status: "error" }),
      say("Found it."),
    ]);
    expect(session.asked).toEqual([
      {
        scope: "row",
        firstCall: "r1",
        lastCall: "g1",
        work: ["Read: cell.tsx", "List the sources", "Grep: inset (failed)"],
        said: "Now the inset.",
      },
    ]);
  });

  test("how each check went", () => {
    const session = begun();
    session.turn([
      done(bash("c1", "bunx tsc"), { status: "error", result: "Exit code 2" }),
      done(bash("c2", "bunx tsc")),
      say("Green."),
    ]);
    expect(session.asked.map(({ work, said }) => ({ work, said }))).toEqual([
      { work: ["Bash: bunx tsc (failed)", "Bash: bunx tsc (passed)"], said: undefined },
    ]);
  });

  test("the end of a long say, where it names what comes next", () => {
    const session = begun();
    session.turn([say(`${"x".repeat(900)} Now the inset.`), done(read("r1")), say("Found it.")]);
    const said = session.asked[0].said ?? "";
    expect(said.length).toBe(600);
    expect(said.endsWith("x Now the inset.")).toBe(true);
  });
});

describe("a finished turn's folded work", () => {
  const folding = (session: FakeSession): void => void (session.view = { ...GROUPED, fold_finished: true });
  const turns = (session: FakeSession): WorkSummaryRequest[] => session.asked.filter(({ scope }) => scope === "turn");
  const reads = [done(read("r1")), done(read("r2", "b.ts"))];
  const edit = done(tool("e1", "Edit", { file_path: "/w/a.ts" }), { status: "error" });
  const check = done(bash("c1", "bunx tsc"));
  const work = [say("Let me look."), ...reads, say("Now fix it."), edit, check];

  test("is asked about once, when the turn ends, by its rows' titles", () => {
    const session = begun(folding);
    session.turn(work);
    session.set({ workSummaries: { [workStretchKey({ scope: "row", firstCall: "r1", lastCall: "r2" })]: "Traced the inset" } });
    session.turn([...work, say("Done.")]);
    expect(turns(session)).toEqual([]);
    session.end([...work, say("Done.")]);
    session.set({ jobs: [] });
    expect(turns(session)).toEqual([
      {
        scope: "turn",
        firstCall: "r1",
        lastCall: "c1",
        work: ["Traced the inset", "Edits: Tried to change a.ts", "Type check green"],
        said: "Let me look.",
      },
    ]);
  });

  test("is told by its calls where they stand in no row", () => {
    const session = begun(folding);
    const agent = done(tool("a1", "Agent", { description: "Review the parser" }));
    session.end([agent, ...reads, say("Done.")]);
    expect(turns(session).map((request) => request.work)).toEqual([
      ["Review the parser", "Read 2 files · a.ts and b.ts"],
    ]);
  });

  test("is not asked about when nothing folds: the switch off, or no answer left standing", () => {
    const flat = begun();
    flat.end([...work, say("Done.")]);
    expect(turns(flat)).toEqual([]);
    const unanswered = begun(folding);
    unanswered.end(work, "interrupted");
    expect(turns(unanswered)).toEqual([]);
  });

  test("is asked about though no kind of call is grouped", () => {
    const session = begun((made) => (made.view = { ...TRANSCRIPT_VIEW_OFF, fold_finished: true }));
    session.end([...reads, say("Done.")]);
    expect(session.asked.map(({ scope }) => scope)).toEqual(["turn"]);
  });

  test("waits for a check still running in the background", () => {
    const session = begun(folding);
    const job = { toolUseId: "c1", status: "running" } as JobItem;
    session.set({ jobs: [job] });
    session.end([check, say("It is running.")]);
    expect(session.asked).toEqual([]);
    session.set({ jobs: [{ ...job, status: "completed" }] });
    expect(session.asked.map(({ scope }) => scope)).toEqual(["row", "turn"]);
  });

  test("is never asked about when any of the turn was private", () => {
    const session = begun((made) => {
      folding(made);
      made.isPrivate = true;
    });
    session.turn(reads);
    session.isPrivate = false;
    session.end([...reads, say("Looked."), check, say("Done.")]);
    expect(turns(session)).toEqual([]);
  });

  test("is titled by the line written for it, and never by a row's over the same calls", () => {
    const stretch = { firstCall: "r1", lastCall: "r2" };
    const row = { [workStretchKey({ scope: "row", ...stretch })]: "Traced the inset" };
    const turn = { [workStretchKey({ scope: "turn", ...stretch })]: "Fixed the inset" };
    expect(workedTitle({ calls: reads }, null, { ...row, ...turn })).toBe("Fixed the inset");
    expect(workedTitle({ calls: reads }, null, row)).toBe("Read 2 times");
    expect(workedTitle({ calls: [...reads, check] }, "green", turn)).toBe("Read 2 times and left the checks green");
  });
});

describe("a row's title", () => {
  const records: CheckRecords = { reports: NO_REPORTS, jobs: [] };
  const written = { [workStretchKey({ scope: "row", firstCall: "r1", lastCall: "r2" })]: "Traced the inset" };
  const line = (...calls: ToolUseMessage[]): string | undefined =>
    rowTitle({ key: "row:r1", kind: "read", calls }, null, {}, written, records, false).line;
  const [one, two, three] = [done(read("r1")), done(read("r2", "b.ts")), read("r3", "c.ts")];

  test("is the line written for exactly its calls", () => {
    expect(line(one, two)).toBe("Traced the inset");
  });

  test("is what they came to when no line could be written", () => {
    const none = { [workStretchKey({ scope: "row", firstCall: "r1", lastCall: "r2" })]: "" };
    const row = { key: "row:r1", kind: "read" as const, calls: [one, two] };
    expect(rowTitle(row, null, {}, none, records, false).line).toBe("Read 2 files · a.ts and b.ts");
  });

  test("is never a line that did not see all of them", () => {
    expect(line(one)).toBe("Read a.ts");
    expect(line(one, two, three)).toBe("c.ts");
    expect(line(one, two, done(three))).toBe("Read 3 files · a.ts, b.ts and c.ts");
  });

  test("names the call at work, though a line was written for the row", () => {
    expect(line(one, read("r2", "b.ts"))).toBe("b.ts");
  });
});
