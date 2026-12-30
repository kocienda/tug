/**
 * mockup-transcript-evolution-model.ts — the rules by which a running turn's
 * events become rows, as one pure function, and the two real scripts the
 * Transcript Evolution mockup plays through it.
 *
 * The rules:
 *
 *   1. A row is born where its first call starts, and it never moves.
 *   2. The next call of the same kind joins the row while nothing else has
 *      come between. A sentence, or a call of another kind, closes it for good.
 *   3. A row only gains: a call, a count, a dot. Nothing is taken from it.
 *   4. A red stays where it happened. A later run that makes it good changes
 *      the red row's mark and nothing else about it.
 *
 * `rowsAt` reads the events up to a beat and returns the rows, so the same
 * prefix always gives the same rows and a longer prefix never reorders them.
 */

export type Kind = "read" | "check" | "edit" | "record" | "other";
/** `refused`: the call never ran. It is trouble, and it is not a test's red. */
export type Outcome = "good" | "bad" | "refused";

interface At {
  /** Seconds into the turn, when the record has them. */
  at?: number;
}

export type TurnEvent =
  | (At & {
      type: "call";
      id: string;
      kind: Kind;
      /** The call's line in plain words. */
      line: string;
      /** A Read or Write tool's file. */
      path?: string;
      /** What a check checks, by which its runs are told apart. */
      check?: string;
      /** A record's few words, for its quiet line. */
      label?: string;
      detail?: string;
      diff?: { file: string; added: number; removed: number };
    })
  | (At & {
      type: "done";
      id: string;
      outcome?: Outcome;
      /** A check's result in words. */
      verdict?: string;
      /** Other checks this run also settled: a suite names the file that was red. */
      also?: readonly { check: string; outcome: Outcome }[];
    })
  | (At & { type: "say"; text: string })
  | (At & { type: "answer" })
  | (At & { type: "next" });

export interface CallState {
  id: string;
  kind: Kind;
  line: string;
  path?: string;
  check?: string;
  label?: string;
  detail?: string;
  diff?: { file: string; added: number; removed: number };
  running: boolean;
  outcome?: Outcome;
  verdict?: string;
  also?: readonly { check: string; outcome: Outcome }[];
}

/** One check's outcomes across the turn so far, oldest first. */
export interface CheckHistory {
  name: string;
  items: Outcome[];
}

export type Row =
  | {
      type: "group";
      key: string;
      kind: "read" | "check" | "edit";
      calls: CallState[];
      /** A check row's own checks, each with its whole history to this row. */
      history: CheckHistory[];
      /** Every red in this row was made good by a later run. */
      madeGood: boolean;
    }
  | { type: "records"; key: string; calls: CallState[] }
  | { type: "other"; key: string; call: CallState }
  | { type: "say"; key: string; text: string }
  | { type: "answer"; key: string };

export interface TurnState {
  rows: Row[];
  /** Calls so far: the blocks the transcript would hold today. */
  calls: number;
  /** The next prompt has been sent. */
  next: boolean;
  /** Seconds into the turn at the latest event, when the record has them. */
  at?: number;
}

/** The last of a list, or nothing. */
export function lastOf<T>(list: readonly T[] | undefined): T | undefined {
  return list === undefined ? undefined : list[list.length - 1];
}

/** The checks a call settled, its own and any it names. */
function settled(call: CallState): { check: string; outcome: Outcome }[] {
  if (call.running || call.outcome === undefined) return [];
  const own = call.check !== undefined ? [{ check: call.check, outcome: call.outcome }] : [];
  return [...own, ...(call.also ?? [])];
}

/** The rows the first `beat` events make. */
export function rowsAt(events: readonly TurnEvent[], beat: number): TurnState {
  const timed = new Set(events.flatMap((event) => (event.type === "done" ? [event.id] : [])));
  const rows: Row[] = [];
  const byId = new Map<string, CallState>();
  let calls = 0;
  let next = false;
  let at: number | undefined;

  events.slice(0, beat).forEach((event, index) => {
    if (event.at !== undefined) at = event.at;
    const last = lastOf(rows);
    switch (event.type) {
      case "call": {
        calls += 1;
        const call: CallState = { ...event, running: timed.has(event.id), outcome: timed.has(event.id) ? undefined : "good" };
        byId.set(call.id, call);
        if (call.kind === "other") rows.push({ type: "other", key: `other-${index}`, call });
        else if (call.kind === "record") {
          if (last?.type === "records") last.calls.push(call);
          else rows.push({ type: "records", key: `records-${index}`, calls: [call] });
        } else if (last?.type === "group" && last.kind === call.kind) last.calls.push(call);
        else rows.push({ type: "group", key: `${call.kind}-${index}`, kind: call.kind, calls: [call], history: [], madeGood: false });
        break;
      }
      case "done": {
        const call = byId.get(event.id);
        if (call === undefined) break;
        call.running = false;
        call.outcome = event.outcome ?? "good";
        call.verdict = event.verdict;
        call.also = event.also;
        break;
      }
      case "say":
        rows.push({ type: "say", key: `say-${index}`, text: event.text });
        break;
      case "answer":
        rows.push({ type: "answer", key: `answer-${index}` });
        break;
      case "next":
        next = true;
        break;
    }
  });

  // A check row draws each of its checks with every run of it so far.
  const sofar = new Map<string, Outcome[]>();
  for (const row of rows) {
    if (row.type !== "group" || row.kind !== "check") continue;
    const names: string[] = [];
    for (const call of row.calls) {
      for (const one of settled(call)) {
        sofar.set(one.check, [...(sofar.get(one.check) ?? []), one.outcome]);
        if (!names.includes(one.check)) names.push(one.check);
      }
    }
    row.history = names.map((name) => ({ name, items: [...(sofar.get(name) ?? [])] }));
  }
  // A red is made good when the latest run of everything red in its row is green.
  for (const row of rows) {
    if (row.type !== "group" || row.kind !== "check") continue;
    const reds = row.calls.flatMap(settled).filter((one) => one.outcome !== "good");
    row.madeGood = reds.length > 0 && reds.every((one) => lastOf(sofar.get(one.check)) === "good");
  }
  return { rows, calls, next, at };
}

// ---- The scripts ----

const SURFACE = "tugdeck/src/components/tugways/cycle-surface";
export const LAYOUT = `${SURFACE}/cycle-map-layout.ts`;
export const LAYOUT_TEST = `${SURFACE}/__tests__/cycle-map-layout.test.ts`;

/**
 * Step 1 of the `stub-order-map` arc, event by event with its recorded
 * seconds: 21 calls, three sentences, an answer.
 */
export const STEP_ONE: readonly TurnEvent[] = [
  { type: "call", at: 2, id: "r1", kind: "read", line: "arc-work-doctrine.md", path: "tugplug/doctrine/arc-work-doctrine.md" },
  { type: "call", at: 3, id: "r2", kind: "read", line: "Read the arc's config, documents and plan status" },
  { type: "call", at: 6, id: "r3", kind: "read", line: "Read the arc's brief, task list, sketch and the project's supplement" },
  { type: "call", at: 9, id: "r4", kind: "read", line: "Outline the cycle map layout file" },
  { type: "call", at: 11, id: "r5", kind: "read", line: "cycle-map-layout.ts", path: LAYOUT },
  { type: "call", at: 12, id: "r6", kind: "read", line: "cycle-map-layout.ts", path: LAYOUT },
  { type: "call", at: 13, id: "r7", kind: "read", line: "cycle-map-layout.ts", path: LAYOUT },
  { type: "call", at: 17, id: "r8", kind: "read", line: "See how the read builds the map's input and how the tests are laid out" },
  { type: "call", at: 20, id: "r9", kind: "read", line: "Read how the read and the map build the graph's input" },
  { type: "call", at: 65, id: "r10", kind: "read", line: "Find who reads a band's ports, and read the test helpers" },
  {
    type: "say",
    at: 68,
    text: "The task list follows from the brief, so I'm opening step 1: a pure function that splits a cycle into the briefed plane and the stubs' plane, with ports for waits that cross. First the baseline.",
  },
  { type: "call", at: 70, id: "c1", kind: "check", check: "Type check", line: "Open step 1, check the sketch's source, and type-check the baseline" },
  { type: "call", at: 71, id: "c2", kind: "check", check: "Unit tests", line: "Run the cycle surface's unit tests as the baseline" },
  { type: "done", at: 85, id: "c1", verdict: "Type check green" },
  { type: "done", at: 89, id: "c2", verdict: "398 tests, none failed" },
  { type: "call", at: 93, id: "w1", kind: "record", line: "Write baseline.md", label: "Baseline kept", detail: "baseline.md" },
  { type: "call", at: 118, id: "r11", kind: "read", line: "Read the Liven cycle's recorded waits" },
  {
    type: "call",
    at: 140,
    id: "e1",
    kind: "edit",
    line: "Add the planes function and let the band cut carry the other plane's ports",
    diff: { file: LAYOUT, added: 103, removed: 2 },
  },
  { type: "say", at: 144, text: "The planes function is in; now its tests, with the Liven cycle's recorded waits as the first case." },
  { type: "call", at: 174, id: "e2", kind: "edit", line: "Add the planes' tests to the layout test file", diff: { file: LAYOUT_TEST, added: 140, removed: 0 } },
  { type: "call", at: 194, id: "e3", kind: "edit", line: "Make the fold test wait on one port from two bands", diff: { file: LAYOUT_TEST, added: 14, removed: 10 } },
  { type: "call", at: 195, id: "c3", kind: "check", check: "Type check", line: "Type-check the deck" },
  { type: "call", at: 196, id: "c4", kind: "check", check: "Unit tests", line: "Run the cycle surface's unit tests" },
  { type: "done", at: 210, id: "c3", verdict: "Type check green" },
  { type: "done", at: 214, id: "c4", verdict: "406 tests, none failed" },
  { type: "call", at: 221, id: "w2", kind: "record", line: "Commit the round on the arc's worktree", label: "Round committed", detail: "7b293af5b" },
  { type: "done", at: 235, id: "w2" },
  { type: "say", at: 236, text: "The round is committed; closing the step." },
  { type: "call", at: 237, id: "w3", kind: "record", line: "Close step 1 with its commit", label: "Step 1 closed", detail: "7b293af5b" },
  { type: "answer", at: 241 },
  { type: "next" },
];

/** A stretch of an audit turn of the same week: one red test, one stale test app. */
export const AUDIT: readonly TurnEvent[] = [
  { type: "call", id: "v1", kind: "check", check: "Whole verify", line: "Verify everything the arc would land" },
  { type: "done", id: "v1", outcome: "bad", verdict: "One app-test red", also: [{ check: "at1050", outcome: "bad" }] },
  { type: "say", text: "One red: `at1050`, which arrived with the base's newest commit. I'll read it and rerun it alone." },
  { type: "call", id: "v2", kind: "check", check: "at1050", line: "Reproduce the one failing app-test alone" },
  { type: "done", id: "v2", outcome: "bad", verdict: "at1050 red again" },
  { type: "call", id: "a1", kind: "read", line: "Read the failing test" },
  { type: "call", id: "a2", kind: "read", line: "Read the test's history and the feature behind it" },
  { type: "call", id: "a3", kind: "read", line: "Check whether the tested app holds this branch's code" },
  { type: "call", id: "b1", kind: "other", line: "Rebuild the app the app-tests launch" },
  { type: "done", id: "b1" },
  { type: "call", id: "v3", kind: "check", check: "21 selected app-tests", line: "Run the arc's app-test selection on the fresh build" },
  { type: "done", id: "v3", outcome: "refused", verdict: "The call was refused" },
  { type: "call", id: "a4", kind: "read", line: "List the paths the arc changes" },
  { type: "call", id: "v4", kind: "check", check: "21 selected app-tests", line: "Run the arc's app-test selection on the fresh build" },
  { type: "done", id: "v4", verdict: "21 app-tests, none failed", also: [{ check: "at1050", outcome: "good" }] },
  {
    type: "say",
    text: "All 21 are green on the real build, `at1050` and the arc's own `at1046` included. Now the verify that records it, plus a check for anything left behind.",
  },
  { type: "call", id: "v5", kind: "check", check: "Whole verify", line: "Record the fit at this head" },
  { type: "done", id: "v5", verdict: "The fit is green at this head" },
];
