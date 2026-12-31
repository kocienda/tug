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
 *     nothing can move it, and it is the same length in every block.
 *   - **Today**, the product's own row, for comparison.
 *
 * Nothing here moves: the specimens are poses at one instant.
 */

import "./mockup.css";
import "./mockup-report-fit.css";

import React, { useLayoutEffect, useRef } from "react";

import { TugBadge } from "@/components/tugways/tug-badge";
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
  depth?: number;
}

interface Call {
  runs: readonly Run[];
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

/** B. Two lines: the words on one, and the bar under them at the full width. */
function TwoLines({ call }: { call: Call }): React.ReactElement {
  return (
    <div className="mrf-report mrf-b">
      {call.runs.map((run) => (
        <div key={run.name} className="mrf-b-row" style={{ "--mrf-depth": run.depth ?? 0 } as React.CSSProperties}>
          <div className="mrf-b-top">
            <Lead run={run} />
            <span className="mrf-b-count">
              <Said>
                {words(run)}
                {(run.failed ?? 0) > 0 ? <span className="mrf-failed"> · {n(run.failed ?? 0)} failed</span> : null}
              </Said>
            </span>
            <span className="mrf-b-time">
              <Said>{run.time}</Said>
            </span>
          </div>
          <div className="mrf-b-under">
            <Bar run={run} />
          </div>
        </div>
      ))}
      <div className="mrf-foot">{call.foot}</div>
    </div>
  );
}

/** The product's own table. */
function Today({ call }: { call: Call }): React.ReactElement {
  return (
    <div className="mrf-report">
      <TugProgressTable foot={call.foot}>
        {call.runs.map((run) => (
          <TugProgressRow
            key={run.name}
            label={run.name}
            state={run.state}
            track={run.track}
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
