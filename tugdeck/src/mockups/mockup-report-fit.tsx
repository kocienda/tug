/**
 * mockup-report-fit.tsx — how does a report's row give its name, its bar and
 * its count each enough room, and move none of them when the words change?
 *
 * The one 24 px row cannot do all of it: a count as wide as its words moves the
 * rule before it, room kept for the widest words leaves a short bar, and a
 * column of one width cuts a long name or a long count. This mockup draws the
 * calls that showed it, three ways:
 *
 *   - **A. One line, numbers only.** The count is `done/total`, and red when
 *     some failed; the nouns are the foot line's. Its column is as wide as its
 *     total written twice, known from the first report, so it never changes.
 *     The name is whole, and the bar is nine tenths of what is left.
 *   - **B. Two lines.** The name, the count in words and the time on one line,
 *     and the bar under them at the full width. Nothing is beside the bar, so
 *     nothing can move it, and it is the same length in every block. What is in
 *     hand, or the next act, follows the name, and no line stands under the rows.
 *   - **Today**, the product's own row, for comparison: one line again, with its
 *     bar behind its words, which is the design that replaced B.
 *
 * Under those, B alone draws the rest of what a report holds: a run opened on
 * its results, the counters of a loop, failures with their words, and one run
 * in a place as narrow as the Jobs placard.
 *
 * Nothing here moves: the specimens are poses at one instant.
 */

import "./mockup.css";
import "./mockup-report-fit.css";

import { ChevronDown } from "lucide-react";
import React, { useLayoutEffect, useRef } from "react";

import { TugBadge } from "@/components/tugways/tug-badge";
import { TugMiddleCut } from "@/components/tugways/tug-middle-cut";
import {
  TugProgressIndicator,
  type TugProgressIndicatorState,
  type TugProgressIndicatorTone,
} from "@/components/tugways/tug-progress-indicator";
import { TugProgressRow, TugProgressTable } from "@/components/tugways/tug-progress-table";
import { isProgressBand, progressTrackMarks, type TugProgressSingleTrack } from "@/lib/progress-track";

import type { MockupDef } from "./mockup-registry";

// ---------------------------------------------------------------------------
// The specimens: the calls in the screenshots
// ---------------------------------------------------------------------------

type State = "running" | "passed" | "failed";

interface Run {
  name: string;
  state: State;
  track: TugProgressSingleTrack;
  /** What it counts, singular. */
  unit: string;
  done: number;
  /** Absent for a run that counts no known number of things. */
  total?: number;
  failed?: number;
  time: string;
  /** The count as the product words it today. */
  today: string;
  /** What B says after the name: what is in hand, or the next act. */
  says?: string;
  depth?: number;
}

interface Call {
  runs: readonly Run[];
  /** A's one line under its rows. */
  foot: string;
}

interface Specimen {
  title: string;
  note: string;
  calls: readonly Call[];
}

const counted = (total: number, passed: number, failed = 0): TugProgressSingleTrack => ({
  kind: "items",
  total,
  passed,
  failed,
});

const DOCS: Run = {
  name: "bun test tugplug-docs",
  state: "passed",
  track: counted(23, 23),
  unit: "test",
  done: 23,
  total: 23,
  time: "0s",
  today: "23 tests",
};

const SPECIMENS: readonly Specimen[] = [
  {
    title: "Two blocks, one after the other",
    note: "The bars of two blocks should end at one place, and neither should be short.",
    calls: [
      {
        runs: [
          {
            name: "bunx tsc",
            state: "passed",
            track: { kind: "amount", fill: 1 },
            unit: "error",
            done: 0,
            time: "0s",
            today: "no errors",
          },
        ],
        foot: "Passed",
      },
      {
        runs: [
          {
            name: "cargo nextest run",
            state: "passed",
            track: counted(543, 543),
            unit: "test",
            done: 543,
            total: 543,
            time: "2m 07s",
            today: "543 tests",
          },
        ],
        foot: "543 tests passed",
      },
    ],
  },
  {
    title: "One call, while it runs and after one test failed",
    note: "Between the two poses nothing should move but the words, and no name or count should be cut.",
    calls: [
      {
        runs: [
          {
            name: "bun test tugdeck",
            state: "running",
            track: counted(16_019, 12_351),
            unit: "test",
            done: 12_351,
            total: 16_019,
            time: "50s",
            today: "12,351 of 16,019 tests",
            says: "src/lib/report-model.test.ts · ~14s left",
          },
          DOCS,
        ],
        foot: "src/lib/report-model.test.ts · ~14s left",
      },
      {
        runs: [
          {
            name: "bun test tugdeck",
            state: "failed",
            track: counted(16_019, 16_018, 1),
            unit: "test",
            done: 16_019,
            total: 16_019,
            failed: 1,
            time: "59s",
            today: "16,019 tests",
            says: "→ tugtool test last --failures",
          },
          DOCS,
        ],
        foot: "2 runs · 1 passed · 1 failed · → tugtool test last --failures",
      },
    ],
  },
  {
    title: "A few files, one of them red",
    note: "“2 files · 1 failed” is eighteen characters for two numbers.",
    calls: [
      {
        runs: [
          {
            name: "app-test",
            state: "failed",
            track: { kind: "items", items: ["fail", "pass"] },
            unit: "file",
            done: 2,
            total: 2,
            failed: 1,
            time: "17s",
            today: "2 files",
            says: "→ tugtool test last --failures",
          },
        ],
        foot: "1 of 2 files failed · → tugtool test last --failures",
      },
    ],
  },
  {
    title: "Runs under a run",
    note: "An indented name has less room than any other, and is the first to be cut.",
    calls: [
      {
        runs: [
          {
            name: "slim lab",
            state: "running",
            track: { kind: "items", items: ["running"] },
            unit: "system",
            done: 0,
            total: 1,
            time: "5m 19s",
            today: "0 of 1 system",
            says: "golden-gate",
          },
          {
            name: "golden-screen-gate",
            state: "running",
            track: {
              kind: "stages",
              stages: [
                { name: "build", weight: 1, status: "pass" },
                { name: "boot", weight: 1, status: "pass" },
                { name: "render", weight: 1, status: "pass" },
                { name: "compare", weight: 1, status: "running", fill: 0.5 },
                { name: "report", weight: 1, status: "pending" },
              ],
            },
            unit: "step",
            done: 3,
            total: 5,
            time: "5m 19s",
            today: "3 of 5 steps",
            depth: 1,
          },
          {
            name: "golden-gate tests",
            state: "running",
            track: counted(581, 447),
            unit: "case",
            done: 447,
            total: 581,
            time: "4m 48s",
            today: "447 of 581 cases",
            depth: 1,
          },
        ],
        foot: "golden-gate",
      },
    ],
  },
];

// ---------------------------------------------------------------------------
// The words
// ---------------------------------------------------------------------------

const NUMBER = new Intl.NumberFormat("en-US");
const n = (value: number): string => NUMBER.format(value);
const plural = (unit: string, count: number): string => (count === 1 ? unit : `${unit}s`);

/** A: `12,351/16,019` while it runs, `16,019` once all passed, `16,018/16,019` when some did not. */
function numbers(run: Run): string {
  if (run.total === undefined) return run.today;
  const failed = run.failed ?? 0;
  if (run.state === "running") return `${n(run.done)}/${n(run.total)}`;
  return failed > 0 ? `${n(run.total - failed)}/${n(run.total)}` : n(run.total);
}

/** A: the widest its count will ever be, which is its total written twice. */
const widest = (run: Run): string => (run.total === undefined ? run.today : `${n(run.total)}/${n(run.total)}`);

/** B: the same count with its noun, since a line of its own has the room. */
function words(run: Run): string {
  if (run.total === undefined) return run.today;
  const noun = plural(run.unit, run.total);
  return run.state === "running" ? `${n(run.done)}/${n(run.total)} ${noun}` : `${n(run.total)} ${noun}`;
}

// ---------------------------------------------------------------------------
// The parts
// ---------------------------------------------------------------------------

const DOT: Record<State, { tone: TugProgressIndicatorTone; state: TugProgressIndicatorState }> = {
  running: { tone: "action", state: "running" },
  passed: { tone: "success", state: "completed" },
  failed: { tone: "danger", state: "aborted" },
};

/** The dots of B's rows: a run's, and those only a result has. */
const ROW_DOT = {
  ...DOT,
  pending: { tone: "inherit", state: "stopped" },
} as const satisfies Record<string, { tone: TugProgressIndicatorTone; state: TugProgressIndicatorState }>;

const percent = (fraction: number): string => `${Math.min(1, Math.max(0, fraction)) * 100}%`;

/** One line of marks, 6 px tall, from the library's own reading of a track. */
function Bar({ run }: { run: Run }): React.ReactElement {
  const { track } = run;
  return (
    <span
      className="mrf-bar"
      data-kind={track.kind}
      data-band={isProgressBand(track) ? "" : undefined}
      data-state={run.state}
      aria-hidden="true"
    >
      {progressTrackMarks(track).map((mark, i) => {
        if (mark.part === "cell") {
          return <span key={i} className="mrf-cell" data-status={mark.status} style={{ flexGrow: mark.grow }} />;
        }
        if (mark.part === "stage") {
          return (
            <span key={i} className="mrf-cell" data-status="pending" style={{ flexGrow: mark.grow }}>
              <span className="mrf-fill" data-status={mark.status} style={{ width: percent(mark.fill) }} />
            </span>
          );
        }
        if (mark.part === "fill") return <span key={i} className="mrf-fill" style={{ width: percent(mark.fill) }} />;
        return null;
      })}
    </span>
  );
}

/** A block header's trailing section: its badge, at its size. */
function Said({ children, red }: { children: React.ReactNode; red?: boolean }): React.ReactElement {
  return (
    <TugBadge emphasis="ghost" role="inherit" size="sm" className="mrf-said" data-red={red ? "" : undefined}>
      {children}
    </TugBadge>
  );
}

function Lead({ run }: { run: Run }): React.ReactElement {
  return (
    <span className="mrf-lead" style={{ "--mrf-depth": run.depth ?? 0 } as React.CSSProperties}>
      <TugProgressIndicator variant="pulsing-dot" size={10} {...DOT[run.state]} aria-label={run.state} />
      <span className="mrf-name">{run.name}</span>
    </span>
  );
}

// ---------------------------------------------------------------------------
// The three drawings
// ---------------------------------------------------------------------------

/** A. One line: the name whole, the bar nine tenths of the middle, numbers in a column that never changes. */
function OneLine({ call }: { call: Call }): React.ReactElement {
  return (
    <div className="mrf-report mrf-a">
      {call.runs.map((run) => (
        <div key={run.name} className="mrf-a-row">
          <Lead run={run} />
          <span className="mrf-a-middle">
            <Bar run={run} />
          </span>
          <span className="mrf-a-count">
            <span className="mrf-a-sizer" aria-hidden="true">
              <Said>{widest(run)}</Said>
            </span>
            <Said red={(run.failed ?? 0) > 0}>{numbers(run)}</Said>
          </span>
          <span className="mrf-a-time">
            <Said>{run.time}</Said>
          </span>
        </div>
      ))}
      <div className="mrf-foot">{call.foot}</div>
    </div>
  );
}

interface TwoLineRowProps {
  name: string;
  /** Absent for a counter, which stands for the run above it and has no dot. */
  dot?: keyof typeof ROW_DOT;
  depth?: number;
  /** A result's or a failure's name, which is a file's or a test's. */
  code?: boolean;
  /** Words after the name: what is in hand, the next act, or why it failed. */
  why?: string;
  count?: React.ReactNode;
  /** Empty keeps the column; absent where the place says no times at all. */
  time?: string;
  /** Given, the row opens, and wears a chevron. */
  open?: boolean;
  /** The second line. `null` keeps it and draws nothing in it; absent, the row is one line. */
  under?: React.ReactNode;
}

/** One row of B: its words, and its bar under them. */
function TwoLineRow({
  name,
  dot,
  depth = 0,
  code = false,
  why,
  count,
  time,
  open,
  under,
}: TwoLineRowProps): React.ReactElement {
  return (
    <div
      className="mrf-b-row"
      data-code={code ? "" : undefined}
      data-counter={dot === undefined ? "" : undefined}
      style={{ "--mrf-depth": depth } as React.CSSProperties}
    >
      <div className="mrf-b-top">
        <span className="mrf-lead">
          {dot === undefined ? (
            <span className="mrf-no-dot" />
          ) : (
            <TugProgressIndicator variant="pulsing-dot" size={10} {...ROW_DOT[dot]} aria-label={dot} />
          )}
          <TugMiddleCut text={name} className="mrf-name" />
          {why === undefined ? null : <span className="mrf-b-why">{why}</span>}
        </span>
        {count === undefined ? null : (
          <span className="mrf-b-count">
            <Said>{count}</Said>
          </span>
        )}
        {time === undefined ? null : (
          <span className="mrf-b-time">{time === "" ? null : <Said>{time}</Said>}</span>
        )}
        <span className="mrf-b-chevron" data-open={open === true ? "" : undefined}>
          {open === undefined ? null : <ChevronDown aria-hidden="true" />}
        </span>
      </div>
      {under === undefined ? null : <div className="mrf-b-under">{under}</div>}
    </div>
  );
}

/** A run's count in words, with its failures in red after it. */
function RunCount({ run }: { run: Run }): React.ReactElement {
  return (
    <>
      {words(run)}
      {(run.failed ?? 0) > 0 ? <span className="mrf-failed"> · {n(run.failed ?? 0)} failed</span> : null}
    </>
  );
}

function RunRow({ run, open }: { run: Run; open?: boolean }): React.ReactElement {
  return (
    <TwoLineRow
      name={run.name}
      dot={run.state}
      depth={run.depth}
      why={run.says}
      count={<RunCount run={run} />}
      time={run.time}
      open={open}
      under={<Bar run={run} />}
    />
  );
}

/** B. Two lines: the words on one, and the bar under them at the full width. */
function TwoLines({ call }: { call: Call }): React.ReactElement {
  return (
    <div className="mrf-report mrf-b">
      {call.runs.map((run) => (
        <RunRow key={run.name} run={run} />
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// B, the rest of a report
// ---------------------------------------------------------------------------

interface Result {
  name: string;
  state: keyof typeof ROW_DOT;
  verdict: string;
  tests?: string;
  time?: string;
  /** Its wall time and what it usually takes, as shares of the longest in the list. */
  spent?: number;
  usual?: number;
  /** What the record said of it, for a green that was red. */
  history?: string;
}

const RESULTS: readonly Result[] = [
  {
    name: "bash-live-progress.test.ts",
    state: "passed",
    verdict: "PASS",
    tests: "2/2 tests",
    time: "7s",
    spent: 0.47,
    usual: 0.33,
  },
  {
    name: "report-rows-measured.test.ts",
    state: "failed",
    verdict: "FAIL",
    tests: "0/1 test",
    time: "15s",
    spent: 1,
    usual: 0.33,
  },
  {
    name: "a-turn-never-shrinks.test.ts",
    state: "passed",
    verdict: "PASS",
    tests: "1/1 test",
    time: "4s",
    history: "recovered · red in the 2 runs before this one",
  },
  { name: "library-drawn-primitives.test.ts", state: "running", verdict: "running", time: "3s" },
  { name: "grouped-rows-while-running.test.ts", state: "pending", verdict: "pending" },
];

const OPENED: Run = {
  name: "app-test",
  state: "running",
  track: { kind: "items", items: ["pass", "fail", "pass", "running", "pending"] },
  unit: "file",
  done: 3,
  total: 5,
  failed: 1,
  time: "29s",
  today: "3 of 5 files",
  says: "library-drawn-primitives.test.ts · ~8s left",
};

/** A result's second line: its wall time with a tick at what it usually takes, or what the record said. */
function ResultUnder({ result }: { result: Result }): React.ReactElement | null {
  if (result.history !== undefined) return <span className="mrf-b-history">{result.history}</span>;
  if (result.spent === undefined) return null;
  return (
    <span className="mrf-wall" data-state={result.state} aria-hidden="true">
      <span className="mrf-wall-bar" style={{ width: percent(result.spent) }} />
      {result.usual === undefined ? null : (
        <span className="mrf-wall-tick" style={{ left: percent(result.usual) }} />
      )}
    </span>
  );
}

function ResultRow({ result }: { result: Result }): React.ReactElement {
  return (
    <TwoLineRow
      name={result.name}
      dot={result.state}
      depth={1}
      code
      count={
        <>
          <span className="mrf-verdict" data-state={result.state}>
            {result.verdict}
          </span>
          {result.tests === undefined ? null : ` · ${result.tests}`}
        </>
      }
      time={result.time ?? ""}
      under={<ResultUnder result={result} />}
    />
  );
}

/** A run a press has opened, over one that opens and has not been, and one with nothing to open. */
function OpenedRun(): React.ReactElement {
  return (
    <div className="mrf-report mrf-b">
      <RunRow run={OPENED} open />
      {RESULTS.map((result) => (
        <ResultRow key={result.name} result={result} />
      ))}
      <RunRow run={DOCS} open={false} />
      <RunRow run={{ ...DOCS, name: "bun test tugcode" }} />
    </div>
  );
}

const BENCH: Run = {
  name: "bench",
  state: "running",
  track: { kind: "amount", fill: 7 / 15 },
  unit: "run",
  done: 7,
  total: 15,
  time: "1m 12s",
  today: "7 of 15 runs",
  says: "b.mov",
};

/** One level of a loop: which it is on, of how many. */
function CounterRow({ unit, done, total }: { unit: string; done: number; total: number }): React.ReactElement {
  return (
    <TwoLineRow
      name={unit}
      depth={1}
      count={`${done}/${total} ${plural(unit, total)}`}
      time=""
      under={<Bar run={{ ...BENCH, track: counted(total, done) }} />}
    />
  );
}

/** A loop inside a loop: the run, and a counter to each level of it. */
function Counters(): React.ReactElement {
  return (
    <div className="mrf-report mrf-b">
      <RunRow run={BENCH} />
      <CounterRow unit="movie" done={1} total={3} />
      <CounterRow unit="run" done={2} total={5} />
    </div>
  );
}

const TWO_RED: Run = {
  name: "bun test tugdeck",
  state: "failed",
  track: counted(16_019, 16_017, 2),
  unit: "test",
  done: 16_019,
  total: 16_019,
  failed: 2,
  time: "59s",
  today: "16,019 tests",
  says: "→ tugtool test last --failures",
};

/** A run with two failures: the first with its first lines under it, the next with one in its row. */
function Failures(): React.ReactElement {
  return (
    <div className="mrf-report mrf-b">
      <RunRow run={TWO_RED} />
      <div className="mrf-b-reds">
        <TwoLineRow
          name="a run that ended red keeps its count"
          dot="failed"
          code
          count={<span className="mrf-failed">FAIL</span>}
          time="0s"
          open={false}
        />
        <div className="mrf-red-text">
          <div>expect(received).toBe(expected)</div>
          <div className="mrf-red-more">{'Expected: "16,019 tests"\nReceived: "16,018 tests"'}</div>
        </div>
        <TwoLineRow
          name="a red run names its next act"
          dot="failed"
          code
          why="expect(received).toContain(expected)"
          count={<span className="mrf-failed">FAIL</span>}
          time="0s"
          open={false}
        />
      </div>
    </div>
  );
}

/** One run in the Jobs placard: no time, no words after the name, and nothing to open. */
function Placard(): React.ReactElement {
  const run = SPECIMENS[1].calls[0].runs[0];
  return (
    <div className="mrf-report mrf-b mrf-placard">
      <TwoLineRow name={run.name} dot={run.state} count={<RunCount run={run} />} under={<Bar run={run} />} />
    </div>
  );
}

const REST: readonly (readonly [string, string, () => React.ReactElement])[] = [
  [
    "A run opened on its results",
    "A result is the same two lines, its wall time under its name. One that has no bar yet keeps the line.",
    OpenedRun,
  ],
  ["The counters of a loop", "A counter has no dot, and reads quieter than its run.", Counters],
  ["Failures", "A failure has no bar and is one line, with its words under it or after its name.", Failures],
  ["The Jobs placard", "One run in a narrow place that says no time.", Placard],
];

/** The product's own table. */
function Today({ call }: { call: Call }): React.ReactElement {
  return (
    <div className="mrf-report mrf-today">
      <TugProgressTable>
        {call.runs.map((run) => (
          <TugProgressRow
            key={run.name}
            label={run.name}
            state={run.state}
            track={run.track}
            description={run.says ?? ""}
            count={run.today}
            failed={run.failed}
            time={run.time}
            depth={run.depth}
          />
        ))}
      </TugProgressTable>
    </div>
  );
}

// ---------------------------------------------------------------------------
// The page
// ---------------------------------------------------------------------------

/** A drawing of a specimen's calls, with its height written beside its name [L06]. */
function Plate({ label, children }: { label: string; children: React.ReactNode }): React.ReactElement {
  const box = useRef<HTMLDivElement | null>(null);
  const out = useRef<HTMLSpanElement | null>(null);
  useLayoutEffect(() => {
    const el = box.current;
    if (el === null) return;
    const write = (): void => {
      if (out.current !== null) out.current.textContent = `${Math.round(el.getBoundingClientRect().height)} px`;
    };
    const observer = new ResizeObserver(write);
    observer.observe(el);
    write();
    return () => observer.disconnect();
  }, []);
  return (
    <figure className="mrf-plate">
      <figcaption className="mrf-plate-caption">
        <span>{label}</span>
        <span ref={out} className="mrf-plate-height" />
      </figcaption>
      <div ref={box} className="mrf-plate-box">{children}</div>
    </figure>
  );
}

const DRAWINGS: readonly (readonly [string, (props: { call: Call }) => React.ReactElement])[] = [
  ["A · one line, numbers only", OneLine],
  ["B · two lines", TwoLines],
  ["Today", Today],
];

function MockupReportFit(): React.ReactElement {
  return (
    <div className="mk-content">
      {SPECIMENS.map((specimen) => (
        <section key={specimen.title} className="mk-section">
          <h2 className="mk-section-title">{specimen.title}</h2>
          <p className="mrf-note">{specimen.note}</p>
          {DRAWINGS.map(([label, Drawing]) => (
            <Plate key={label} label={label}>
              {specimen.calls.map((call, i) => (
                <Drawing key={i} call={call} />
              ))}
            </Plate>
          ))}
        </section>
      ))}
      {REST.map(([title, note, Drawing]) => (
        <section key={title} className="mk-section">
          <h2 className="mk-section-title">{title}</h2>
          <p className="mrf-note">{note}</p>
          <Plate label="B · two lines">
            <Drawing />
          </Plate>
        </section>
      ))}
    </div>
  );
}

export const mockup: MockupDef = {
  name: "report-fit",
  title: "Report Fit",
  blurb: "How does a report's row fit its name, bar and count, and move none of them when the words change?",
  icon: "ListChecks",
  size: { min: { width: 420, height: 420 }, preferred: { width: 760, height: 860 } },
  component: () => <MockupReportFit />,
};
