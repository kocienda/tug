/**
 * mockup-report-audit-live.tsx — the filled row, played.
 *
 * A run is one 24 px row, and its bar is the row: it fills behind the words
 * while the run goes, and is gone when the run ends, since the dot and the
 * count already say how it went. Each call is played on a clock of its own,
 * faster than life: three runs one after another, ten lanes at once with a
 * phase of one of them failing, a call whose words are long, an opened run with
 * its results and its failures, a loop's counters, a wait beside work of
 * unknown size, and the Jobs placard.
 *
 * The filled part of a row is a wash of its colour, with the colour itself
 * along its lower edge. The bar starts at the name and leaves the
 * dot outside it. Once the fill has gone, every other row keeps a faint
 * ground in the bar's box, to lead the eye from a name to its count. A
 * result's wall time is a measure and not progress, so it stays, in the text's
 * colour.
 *
 * The count's column is as wide as the widest a count will get, known from
 * its total, so nothing beside it moves while the numbers change. The time's
 * column is as wide as the longest time showing.
 */

import { ChevronDown } from "lucide-react";
import React, { useEffect, useMemo } from "react";

import "./mockup-report-audit-live.css";

import { TugBadge } from "@/components/tugways/tug-badge";
import { TugMiddleCut } from "@/components/tugways/tug-middle-cut";
import {
  TugProgressIndicator,
  type TugProgressIndicatorState,
  type TugProgressIndicatorTone,
} from "@/components/tugways/tug-progress-indicator";
import { TugPushButton } from "@/components/tugways/tug-push-button";
import { useSyncExternalStore } from "@/lib/gesture-scope";
import {
  isProgressBand,
  progressTrackMarks,
  type TugProgressItemStatus,
  type TugProgressSingleTrack,
} from "@/lib/progress-track";

type State = "running" | "passed" | "failed";
/** How a row stands. Only a result waits its turn. */
type Standing = State | "pending";

interface Run {
  name: string;
  state: State;
  track: TugProgressSingleTrack;
  /** The count in words. */
  count: string;
  failed?: number;
  time?: string;
  /** Words after the name: what is in hand, or what it usually takes. */
  says?: string;
  /** Whether a press opens it. */
  opens?: boolean;
}

// ---------------------------------------------------------------------------
// The clock
// ---------------------------------------------------------------------------

const TICK_MS = 100;

/** A call's own time, in its seconds, played `speed` times faster than life. */
class Playback {
  private at = 0;
  private timer: ReturnType<typeof setInterval> | null = null;
  private readonly listeners = new Set<() => void>();

  constructor(
    private readonly length: number,
    private readonly speed: number,
  ) {}

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): number => this.at;

  /** From the start. */
  play = (): void => {
    this.stop();
    this.move(0);
    this.timer = setInterval(() => {
      this.move(Math.min(this.length, this.at + (this.speed * TICK_MS) / 1000));
      if (this.at >= this.length) this.stop();
    }, TICK_MS);
  };

  stop = (): void => {
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
  };

  private move(at: number): void {
    this.at = at;
    for (const listener of this.listeners) listener();
  }
}

// ---------------------------------------------------------------------------
// The calls
// ---------------------------------------------------------------------------

interface Lane {
  name: string;
  unit: string;
  /** How many it counts, or the names of its phases. */
  of: number | readonly string[];
  /** When it starts and how long it takes, in the call's seconds. */
  start: number;
  takes: number;
  /** The phases or items that fail, by place. */
  fails?: readonly number[];
  /** What it usually takes, said after its name. */
  usually?: string;
  /** What is in hand, in turn, for a lane that names no phases. */
  hands?: readonly string[];
  /** What is said once it has ended. */
  after?: string;
  opens?: boolean;
}

interface Call {
  title: string;
  note: string;
  command: string;
  speed: number;
  lanes: readonly Lane[];
  /** Drawn a second time in a narrow place. */
  narrow?: boolean;
}

const CALLS: readonly Call[] = [
  {
    title: "Three runs, one after another",
    note: "The call in the screenshot. A run's fill is gone the moment it ends.",
    command: "just app-test-build && cargo nextest run && just app-test …",
    speed: 10,
    lanes: [
      { name: "build-app", unit: "phase", of: ["render", "deck", "rust", "swift", "sign"], start: 0, takes: 36, opens: true },
      { name: "cargo nextest run", unit: "test", of: 1229, start: 36, takes: 81 },
      { name: "app-test", unit: "file", of: 2, start: 117, takes: 16, usually: "usually 8s", opens: true },
    ],
  },
  {
    title: "Ten lanes of one call",
    note: "Finished lanes go quiet, so the eye is left with the ones still running. A phase that fails is a row under its lane.",
    command: "just ci",
    speed: 12,
    lanes: [
      {
        name: "lint-audit",
        unit: "phase",
        of: ["audit-tokens", "audit-components", "audit-motion", "audit-visibility", "theme-contrast", "third-party-notices", "test-shape-lint"],
        start: 0,
        takes: 182,
        fails: [1],
        opens: true,
      },
      { name: "lint-ts", unit: "check", of: 6, start: 0, takes: 83 },
      { name: "lint-rust", unit: "check", of: 2, start: 0, takes: 81 },
      { name: "rust", unit: "test", of: 5833, start: 0, takes: 80 },
      { name: "bun test · tugproto", unit: "test", of: 92, start: 0, takes: 46 },
      { name: "bun test · tugcode", unit: "test", of: 1577, start: 0, takes: 46 },
      { name: "bun test · tugembed", unit: "test", of: 10, start: 0, takes: 45 },
      { name: "bun test · app-test-logic", unit: "test", of: 353, start: 0, takes: 44 },
      { name: "bun test · tugdeck-scripts", unit: "test", of: 648, start: 0, takes: 44 },
      { name: "bun test · tugdeck", unit: "test", of: 15_855, start: 46, takes: 128 },
    ],
  },
  {
    title: "Long words after a name",
    note: "What is in hand is cut in its middle and ends short of the count, with no rule between them. A name gives way only when the words after it are gone. The second drawing is 400 px wide.",
    command: "just test",
    speed: 6,
    narrow: true,
    lanes: [
      {
        name: "cargo nextest run",
        unit: "test",
        of: 4188,
        start: 0,
        takes: 80,
        hands: [
          "tugcast::feeds::agent_supervisor::tests::dispatch_one_keeps_when_a_prompt_was_pressed_past_the_turns_end",
          "tugcast::session_ledger::tests::a_press_goes_with_the_session_that_ran_it_and_not_the_card",
          "tugbank_core::schema::tests::the_version_three_migration_writes_verbose_and_deletes_the_old_keys",
        ],
      },
      {
        name: "bun test · tugdeck",
        unit: "test",
        of: 15_855,
        start: 0,
        takes: 74,
        fails: [9000, 12_000],
        hands: [
          "src/components/tugways/cards/__tests__/transcript-search-index.test.ts › a finished turn's condensed work",
          "src/lib/__tests__/session-transcript-data-source.test.ts › a prompt queued while the turn ran condenses nothing",
          "src/lib/code-session-store/__tests__/reducer.steering.test.ts › each way out carries the press",
        ],
        after: "→ tugtool test last --call toolu_01HERiJq1EqRyAey2HzjhSrZ --failures",
      },
      {
        name: "app-test",
        unit: "file",
        of: [
          "at1054-grouped-turn-finished-and-reopened.test.ts",
          "at1059-changed-row-names-open-files.test.ts",
          "at1062-transcript-relaunched.test.ts",
        ],
        start: 10,
        takes: 60,
        opens: true,
      },
      {
        name: "bun test · tests/app-test/_harness/__tests__/transcript-view-and-back-again.test.ts",
        unit: "test",
        of: 12,
        start: 20,
        takes: 30,
      },
    ],
  },
];

// ---------------------------------------------------------------------------
// A lane at a moment
// ---------------------------------------------------------------------------

const NUMBER = new Intl.NumberFormat("en-US");
const n = (value: number): string => NUMBER.format(value);
const plural = (unit: string, count: number): string => (count === 1 ? unit : `${unit}s`);

function clock(secs: number): string {
  const whole = Math.floor(secs);
  return whole < 60 ? `${whole}s` : `${Math.floor(whole / 60)}m ${String(whole % 60).padStart(2, "0")}s`;
}

/** Past this many, a lane is drawn as one band and not a cell each. */
const CELLS_UP_TO = 64;

interface Drawn extends Run {
  /** The widest its count will be while nothing has failed. */
  widest: string;
  /** The phases that have failed so far. */
  reds: readonly string[];
}

/** `lane` at `at` seconds into its call, or `null` before it starts. */
function drawn(lane: Lane, at: number): Drawn | null {
  if (at < lane.start) return null;
  const total = typeof lane.of === "number" ? lane.of : lane.of.length;
  const share = Math.min(1, (at - lane.start) / lane.takes);
  const over = share >= 1;
  const landed = over ? total : Math.floor(share * total);
  const fails = lane.fails ?? [];
  const failed = fails.filter((place) => place < landed).length;
  const status = (place: number): TugProgressItemStatus =>
    place < landed ? (fails.includes(place) ? "fail" : "pass") : place === landed ? "running" : "pending";

  let track: TugProgressSingleTrack;
  if (typeof lane.of !== "number") {
    track = {
      kind: "stages",
      stages: lane.of.map((name, place) => ({
        name,
        weight: 1,
        status: status(place),
        fill: place === landed ? share * total - landed : undefined,
      })),
    };
  } else if (total <= CELLS_UP_TO) {
    track = { kind: "items", items: Array.from({ length: total }, (_, place) => status(place)) };
  } else {
    track = { kind: "items", total, passed: landed - failed, failed };
  }

  const noun = plural(lane.unit, total);
  const phases = typeof lane.of === "number" ? [] : lane.of;
  const inHand = over ? undefined : phases[landed];
  return {
    name: lane.name,
    state: !over ? "running" : failed > 0 ? "failed" : "passed",
    track,
    count: over ? `${n(total)} ${noun}` : `${n(landed)}/${n(total)} ${noun}`,
    widest: `${n(total)}/${n(total)} ${noun}`,
    failed,
    time: clock(Math.min(at - lane.start, lane.takes)),
    says: over
      ? (lane.after ?? lane.usually)
      : (inHand ?? lane.hands?.[Math.min(lane.hands.length - 1, Math.floor(share * lane.hands.length))] ?? lane.usually),
    opens: lane.opens,
    reds: fails.filter((place) => place < landed && place < phases.length).map((place) => phases[place]),
  };
}

// ---------------------------------------------------------------------------
// The drawing
// ---------------------------------------------------------------------------

const DOT: Record<Standing, { tone: TugProgressIndicatorTone; state: TugProgressIndicatorState }> = {
  pending: { tone: "inherit", state: "stopped" },
  running: { tone: "action", state: "running" },
  passed: { tone: "success", state: "completed" },
  failed: { tone: "danger", state: "aborted" },
};

/** As big as a dot can be with its pulse inside a 24 px row: the pulse reaches 1.75 of it. */
const DOT_PX = 13;

const percent = (fraction: number): string => `${Math.min(1, Math.max(0, fraction)) * 100}%`;

/** A run's track, behind its row's words. */
function Fill({ track, state }: { track: TugProgressSingleTrack; state: Standing }): React.ReactElement {
  return (
    <span
      className="mrl-fill"
      data-band={isProgressBand(track) ? "" : undefined}
      data-kind={track.kind}
      data-state={state}
      aria-hidden="true"
    >
      {progressTrackMarks(track).map((mark, i) => {
        switch (mark.part) {
          case "cell":
            return <span key={i} className="mrl-cell" data-status={mark.status} style={{ flexGrow: mark.grow }} />;
          case "stage":
            return (
              <span key={i} className="mrl-cell" data-status="pending" style={{ flexGrow: mark.grow }}>
                <span className="mrl-part" data-status={mark.status} style={{ width: percent(mark.fill) }} />
              </span>
            );
          case "fill":
            return <span key={i} className="mrl-part" style={{ width: percent(mark.fill) }} />;
          case "try":
            return <span key={i} className="mrl-try" style={{ left: percent(mark.at) }} />;
        }
      })}
      {track.kind === "open" && state === "running" ? (
        <span className="mrl-moving">
          <TugProgressIndicator variant="bar" state="running" tone="action" size={3} />
        </span>
      ) : null}
    </span>
  );
}

/** A result's wall time against the longest in its list, with a tick at what it usually takes. */
function Wall({ spent, usual }: { spent: number; usual: number }): React.ReactElement {
  return (
    <span className="mrl-fill" data-kind="wall" aria-hidden="true">
      <span className="mrl-wall" style={{ width: percent(spent) }} />
      <span className="mrl-tick" style={{ left: percent(usual) }} />
    </span>
  );
}

function Said({ children }: { children: React.ReactNode }): React.ReactElement {
  return (
    <TugBadge emphasis="ghost" role="inherit" size="sm" className="mrl-said">
      {children}
    </TugBadge>
  );
}

interface LineProps {
  name: string;
  state: Standing;
  /** Set in the code face: a file, a test or a phase. */
  mono?: boolean;
  /** How many rows it stands under. */
  depth?: number;
  /** A counter of a loop has no dot, and keeps its place. */
  dot?: boolean;
  /** What is drawn behind the words. */
  fill?: React.ReactNode;
  says?: string;
  /** How a result came out, in the state's colour. */
  verdict?: string;
  count?: string;
  /** The widest the count will get. */
  widest?: string;
  failed?: number;
  time?: string;
  /** Whether what it opens is open; absent, it opens nothing. */
  open?: boolean;
}

/** One 24 px row, whatever it stands for. */
function Line({
  name,
  state,
  mono = false,
  depth = 0,
  dot = true,
  fill,
  says,
  verdict,
  count,
  widest,
  failed = 0,
  time,
  open,
}: LineProps): React.ReactElement {
  return (
    <div
      className="mrl-row"
      data-state={state}
      data-mono={mono ? "" : undefined}
      data-dot={dot ? undefined : "none"}
      style={{ "--mrl-depth": depth } as React.CSSProperties}
    >
      {fill}
      <span className="mrl-lead">
        <span className="mrl-dot">
          {dot ? (
            <TugProgressIndicator variant="pulsing-dot" size={DOT_PX} {...DOT[state]} aria-label={state} />
          ) : null}
        </span>
        <TugMiddleCut text={name} className="mrl-name" />
        {says === undefined || says === "" ? null : <TugMiddleCut text={says} className="mrl-says" />}
      </span>
      <span className="mrl-count">
        {widest === undefined ? null : (
          <span className="mrl-sizer" aria-hidden="true">
            <Said>{widest}</Said>
          </span>
        )}
        {verdict === undefined && count === undefined ? null : (
          <Said>
            {verdict === undefined ? null : <span className="mrl-verdict">{verdict}</span>}
            {verdict !== undefined && count !== undefined ? " · " : null}
            {count}
            {failed > 0 ? <span className="mrl-red"> · {failed} failed</span> : null}
          </Said>
        )}
      </span>
      <span className="mrl-time">{time === undefined ? null : <Said>{time}</Said>}</span>
      <span className="mrl-chevron" data-open={open === true ? "" : undefined}>
        {open === undefined ? null : <ChevronDown aria-hidden="true" />}
      </span>
    </div>
  );
}

/** Rows that belong to another. They alternate among themselves, so those outside keep their grounds. */
function Group({ children }: { children: React.ReactNode }): React.ReactElement {
  return <div className="mrl-group">{children}</div>;
}

function LaneRow({ run }: { run: Drawn }): React.ReactElement {
  return (
    <>
      <Line
        name={run.name}
        state={run.state}
        fill={<Fill track={run.track} state={run.state} />}
        says={run.says}
        count={run.count}
        widest={run.widest}
        failed={run.failed}
        time={run.time}
        open={run.opens === true ? false : undefined}
      />
      {run.reds.length === 0 ? null : (
        <Group>
          {run.reds.map((red) => (
            <Line key={red} name={red} state="failed" mono depth={1} verdict="FAIL" />
          ))}
        </Group>
      )}
    </>
  );
}

/** The rows of a call whose every run is a lane. */
const laneRows =
  (lanes: readonly Lane[]): Scene["rows"] =>
  (at) =>
    lanes.map((lane) => {
      const run = drawn(lane, at);
      return run === null ? null : <LaneRow key={run.name} run={run} />;
    });

// ---------------------------------------------------------------------------
// An opened run, and its failures
// ---------------------------------------------------------------------------

interface Result {
  name: string;
  tests: number;
  secs: number;
  usual: number;
  /** What the record said of a green that had been red. */
  recovered?: string;
  /** The first lines of its failure. */
  failure?: { title: string; message: string };
}

const RESULTS: readonly Result[] = [
  { name: "at0707-bash-live-progress.test.ts", tests: 9, secs: 6.1, usual: 6 },
  { name: "at0966-library-drawn-primitives.test.ts", tests: 14, secs: 6.8, usual: 6.4 },
  { name: "at1028-a-turn-never-shrinks.test.ts", tests: 5, secs: 4.6, usual: 5, recovered: "red in 2 of the last 9 runs" },
  {
    name: "at1054-grouped-turn-finished-and-reopened.test.ts",
    tests: 4,
    secs: 11.9,
    usual: 5.2,
    failure: {
      title: "a finished turn reopens where the reader left it",
      message:
        "expected the row's top to stay at 412, and it moved to 436\n    at settled (tests/app-test/at1054-grouped-turn-finished-and-reopened.test.ts:118:24)",
    },
  },
  { name: "at1058-report-rows-measured.test.ts", tests: 7, secs: 4.9, usual: 5 },
  {
    name: "at1062-transcript-relaunched.test.ts",
    tests: 3,
    secs: 8.2,
    usual: 7.5,
    failure: { title: "timed out after 5000 ms waiting for the transcript's last row", message: "" },
  },
];

const RESULTS_SECS = RESULTS.reduce((sum, result) => sum + result.secs, 0);
const LONGEST = Math.max(...RESULTS.map((result) => Math.max(result.secs, result.usual)));

function openedRows(at: number): React.ReactNode {
  let start = 0;
  const results = RESULTS.map((result) => {
    const from = start;
    start += result.secs;
    const spent = Math.min(result.secs, at - from);
    // The last result's end is the call's, whatever the sum of tenths came to.
    const landed = spent >= result.secs || at >= RESULTS_SECS;
    const state: Standing =
      at < from ? "pending" : !landed ? "running" : result.failure === undefined ? "passed" : "failed";
    return { result, state, spent };
  });
  const landed = results.filter(({ state }) => state === "passed" || state === "failed");
  const reds = landed.filter(({ state }) => state === "failed");
  const over = landed.length === RESULTS.length;
  const hand = results.find(({ state }) => state === "running")?.result.name;
  const status = (state: Standing): TugProgressItemStatus =>
    state === "passed" ? "pass" : state === "failed" ? "fail" : state;
  return (
    <>
      <LaneRow run={drawn({ name: "build-app", unit: "phase", of: 5, start: -36, takes: 36, opens: true }, at)!} />
      <Line
        name="app-test"
        state={!over ? "running" : reds.length > 0 ? "failed" : "passed"}
        fill={
          <Fill
            track={{ kind: "items", items: results.map(({ state }) => status(state)) }}
            state={over ? "failed" : "running"}
          />
        }
        says={over ? "1 recovered · → tugtool test last --failures" : hand}
        count={over ? `${RESULTS.length} files` : `${landed.length}/${RESULTS.length} files`}
        widest={`${RESULTS.length}/${RESULTS.length} files`}
        failed={reds.length}
        time={clock(at)}
        open
      />
      <Group>
        {results.map(({ result, state, spent }) => {
          const ended = state === "passed" || state === "failed";
          const passed = result.failure === undefined ? result.tests : result.tests - 1;
          return (
            <Line
              key={result.name}
              name={result.name}
              state={state}
              mono
              depth={1}
              fill={ended ? <Wall spent={result.secs / LONGEST} usual={result.usual / LONGEST} /> : null}
              says={state === "passed" && result.recovered !== undefined ? `recovered · ${result.recovered}` : undefined}
              verdict={ended ? (state === "passed" ? "PASS" : "FAIL") : state}
              count={ended ? `${passed}/${result.tests} tests` : undefined}
              widest={`PASS · ${result.tests}/${result.tests} tests`}
              time={state === "pending" ? undefined : ended ? `${result.secs.toFixed(1)}s` : clock(spent)}
            />
          );
        })}
      </Group>
      <LaneRow run={drawn({ name: "lint-ts", unit: "check", of: 6, start: 0, takes: 30 }, at)!} />
      <LaneRow run={drawn({ name: "lint-audit", unit: "check", of: 23, start: 0, takes: 38 }, at)!} />
      {reds.length === 0 ? null : (
        <Group>
          {reds.map(({ result }, i) => (
            <React.Fragment key={result.name}>
              <Line
                name={result.name}
                state="failed"
                mono
                says={i === 0 ? undefined : result.failure?.title}
                verdict="FAIL"
                time={`${result.secs.toFixed(1)}s`}
                open={false}
              />
              {i > 0 ? null : (
                <div className="mrl-failure">
                  <div>{result.failure?.title}</div>
                  <div className="mrl-failure-message">{result.failure?.message}</div>
                </div>
              )}
            </React.Fragment>
          ))}
        </Group>
      )}
    </>
  );
}

// ---------------------------------------------------------------------------
// A loop's counters
// ---------------------------------------------------------------------------

const MOVIES = ["interview-two-shot.mov", "harbour-at-dawn-graded.mov", "titles.mov"];
const PASSES = 5;
const LOOP_SECS = 45;

function counterRows(at: number): React.ReactNode {
  const all = MOVIES.length * PASSES;
  const done = Math.min(all, Math.floor((at / LOOP_SECS) * all));
  const over = done === all;
  const state: Standing = over ? "passed" : "running";
  const movie = over ? MOVIES.length : Math.floor(done / PASSES);
  const pass = over ? PASSES : done % PASSES;
  const items = (total: number, landed: number): TugProgressSingleTrack => ({
    kind: "items",
    items: Array.from({ length: total }, (_, i) => (i < landed ? "pass" : i === landed ? "running" : "pending")),
  });
  return (
    <>
      <Line
        name="bench"
        state={state}
        fill={<Fill track={{ kind: "amount", fill: done / all }} state={state} />}
        says={over ? undefined : `${MOVIES[movie]}, run ${pass + 1}`}
        count={over ? `${MOVIES.length} movies` : `${movie}/${MOVIES.length} movies`}
        widest={`${MOVIES.length}/${MOVIES.length} movies`}
        time={clock(at)}
      />
      <Group>
        <Line
          name="Movie"
          state={state}
          dot={false}
          depth={1}
          fill={<Fill track={items(MOVIES.length, movie)} state={state} />}
          says={MOVIES[Math.min(movie, MOVIES.length - 1)]}
        />
        <Line
          name="Run"
          state={state}
          dot={false}
          depth={1}
          fill={<Fill track={items(PASSES, pass)} state={state} />}
          says={`run ${Math.min(pass + 1, PASSES)}`}
        />
      </Group>
    </>
  );
}

// ---------------------------------------------------------------------------
// A wait, and work of unknown size
// ---------------------------------------------------------------------------

const WAIT_LIMIT = 120;
const TRY_EVERY = 5;
const HELD_AT = 80;
const CRAWL_SECS = 95;

function waitRow(at: number, short = false): React.ReactElement {
  const spent = Math.min(at, HELD_AT);
  const over = at >= HELD_AT;
  const tries = Math.floor(spent / TRY_EVERY) + 1;
  const state: Standing = over ? "passed" : "running";
  return (
    <Line
      name="server"
      state={state}
      fill={
        <Fill
          track={{
            kind: "wait",
            fill: spent / WAIT_LIMIT,
            tries: Array.from({ length: tries }, (_, i) => (i * TRY_EVERY) / WAIT_LIMIT),
          }}
          state={state}
        />
      }
      says={short ? undefined : over ? "200 OK" : "not yet · exit 7"}
      count={over ? `held after ${tries} tries` : `${tries} ${tries === 1 ? "try" : "tries"}`}
      time={short ? undefined : clock(spent)}
    />
  );
}

function openRow(at: number, short = false): React.ReactElement {
  const over = at >= CRAWL_SECS;
  const state: Standing = over ? "passed" : "running";
  return (
    <Line
      name="crawl"
      state={state}
      fill={<Fill track={{ kind: "open" }} state={state} />}
      says={short ? undefined : over ? "queue empty" : `docs.example.com/reference/${Math.floor(at / 4) + 1}/index.html`}
      count={`${n(Math.floor(Math.min(at, CRAWL_SECS) * 4.34))} pages`}
      time={short ? undefined : clock(Math.min(at, CRAWL_SECS))}
    />
  );
}

function waitRows(at: number): React.ReactNode {
  return (
    <>
      {waitRow(at)}
      {openRow(at)}
    </>
  );
}

// ---------------------------------------------------------------------------
// The Jobs placard
// ---------------------------------------------------------------------------

/** A run in a placard's row says no time and no words after its name. */
function placardRun(lane: Lane, at: number): React.ReactElement {
  const run = drawn(lane, at)!;
  return <LaneRow run={{ ...run, says: undefined, time: undefined, opens: false, reds: [] }} />;
}

const PLACARD: readonly { job: string; row: (at: number) => React.ReactElement }[] = [
  {
    job: "Run the deck's tests",
    row: (at) => placardRun({ name: "bun test · tugdeck", unit: "test", of: 15_855, start: 0, takes: 74, fails: [9000] }, at),
  },
  {
    job: "Build the app",
    row: (at) => placardRun({ name: "build-app", unit: "phase", of: ["render", "deck", "rust", "swift", "sign"], start: 0, takes: 60 }, at),
  },
  { job: "Wait for the server", row: (at) => waitRow(at, true) },
  { job: "Crawl the reference", row: (at) => openRow(at, true) },
];

function Placard({ at }: { at: number }): React.ReactElement {
  return (
    <div className="mrl-placard">
      {PLACARD.map(({ job, row }) => (
        <div key={job}>
          <div className="mrl-job">{job}</div>
          <div className="mrl-rows">{row(at)}</div>
        </div>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// The page
// ---------------------------------------------------------------------------

interface Scene {
  title: string;
  note: string;
  command?: string;
  length: number;
  speed: number;
  /** The call's rows, `at` seconds into it. */
  rows: (at: number) => React.ReactNode;
  /** Drawn a second time in a narrow place. */
  narrow?: boolean;
  /** Drawn as the Jobs placard, and not as a report. */
  placard?: boolean;
}

const SCENES: readonly Scene[] = [
  ...CALLS.map(({ lanes, ...call }) => ({
    ...call,
    length: Math.max(...lanes.map((lane) => lane.start + lane.takes)),
    rows: laneRows(lanes),
  })),
  {
    title: "An opened run, and its failures",
    note: "A result's wall time is behind its name, against the slowest in the list, with a tick at what it usually takes. It is a measure, so it stays, and it is the text's colour, never green or red. The first failure shows its first lines; a later one says its first in the row. The rows a run opens alternate among themselves.",
    command: "just app-test-changed",
    length: RESULTS_SECS,
    speed: 5,
    rows: openedRows,
    narrow: true,
  },
  {
    title: "A loop inside a loop",
    note: "A counter has no dot and keeps its place. What it is on follows its name.",
    command: "scripts/bench-movies",
    length: LOOP_SECS,
    speed: 4,
    rows: counterRows,
  },
  {
    title: "A wait, and work of unknown size",
    note: "A wait fills with the time spent of the time allowed, cut where each try was made. Work of unknown size moves along its lower edge.",
    command: "tugtool report wait …; scripts/crawl",
    length: CRAWL_SECS,
    speed: 6,
    rows: waitRows,
  },
  {
    title: "The Jobs placard",
    note: "The same row at the placard's width, with no time and no words after the name.",
    length: CRAWL_SECS,
    speed: 6,
    rows: () => null,
    placard: true,
  },
];

function Played({ scene }: { scene: Scene }): React.ReactElement {
  const playback = useMemo(() => new Playback(scene.length, scene.speed), [scene]);
  const at = useSyncExternalStore(playback.subscribe, playback.getSnapshot);
  useEffect(() => {
    playback.play();
    return playback.stop;
  }, [playback]);
  return (
    <section className="mk-section">
      <h2 className="mk-section-title">{scene.title}</h2>
      <p className="mrl-note">{scene.note}</p>
      <div className="mrl-controls">
        <code className="mrl-command">{scene.command}</code>
        <span className="mrl-clock">{clock(at)}</span>
        <TugPushButton size="xs" emphasis="outlined" onClick={playback.play}>
          Replay
        </TugPushButton>
      </div>
      {scene.placard === true ? (
        <Placard at={at} />
      ) : (
        (scene.narrow === true ? [false, true] : [false]).map((narrow) => (
          <div key={String(narrow)} className="mrl-report mrl-rows" data-narrow={narrow ? "" : undefined}>
            {scene.rows(at)}
          </div>
        ))
      )}
    </section>
  );
}

/** The filled row, played over each call. */
export function LiveRows(): React.ReactElement {
  return (
    <>
      {SCENES.map((scene) => (
        <Played key={scene.title} scene={scene} />
      ))}
    </>
  );
}
