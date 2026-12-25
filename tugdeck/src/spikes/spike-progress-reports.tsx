/**
 * spike-progress-reports.tsx — can every kind of progress a command reports
 * be drawn as one figure?
 *
 * Today a report is drawn one of several ways, by which verb posted it: a
 * panel with cells, a panel with a thin band, step rows, or, for a count that
 * names no unit, a small ring beside `label · 12/240 · text` in the code
 * face, which is gone when the call ends. Counters inside counters have no
 * shape at all, so both engines write them into a sentence.
 *
 * The idea here: a run is one of six shapes, and all six share one
 * anatomy — a dot, a name, a count in words, the time, and one track of one
 * height. Only the track's fill changes:
 *
 *   - `items`  a cell per named thing, up to 64; a band past that
 *   - `stages` a segment per phase, as wide as the time it is expected to take
 *   - `amount` a bar filled to how much of how much (a count, or bytes)
 *   - `levels` a track per counter, outermost first, for loops inside loops
 *   - `wait`   the time spent of the time allowed, a tick per try
 *   - `open`   a moving bar, for work whose size nobody knows
 *
 * Colour says one thing each: blue is work in hand, green and red are
 * verdicts. So an amount fills blue and turns green only when the run says it
 * passed, and a wait is never drawn as a tally of passes.
 *
 * One slider and one outcome drive every specimen, and each stands beside
 * today's drawing of the same run, made by the product's own components.
 *
 * The second question is what a figure does when its call ends. Today a
 * running block shows things it will not keep, and gives their height back,
 * some of it in a 180 ms tween, so the reader watches the transcript fold
 * itself. "Settling" plays one short turn both ways and measures it, under
 * the rules in `RULES`.
 */

import "./spike.css";
import "./spike-progress-reports.css";

import React, { useEffect, useId, useLayoutEffect, useRef, useState } from "react";

import { BlockChrome } from "@/components/tugways/blocks/block-chrome";
import { BlockNoticeBand } from "@/components/tugways/blocks/block-notice";
import { BlockHeightCrossing } from "@/components/tugways/cards/blocks/block-height-crossing";
import { ReportPanels, ReportStrips } from "@/components/tugways/cards/blocks/report-panel";
import { TugBlockFoldCue } from "@/components/tugways/tug-block-fold-cue";
import {
  TugProgressIndicator,
  type TugProgressIndicatorState,
  type TugProgressIndicatorTone,
} from "@/components/tugways/tug-progress-indicator";
import { TugLabel } from "@/components/tugways/tug-label";
import { TugPushButton } from "@/components/tugways/tug-push-button";
import { TugSegmentedControl } from "@/components/tugways/tug-segmented-control";
import { TugSlider } from "@/components/tugways/tug-slider";
import { TugStateLine } from "@/components/tugways/tug-state-line";
import { useResponderForm } from "@/components/tugways/use-responder-form";
import { formatSecs } from "@/lib/report-panel-model";
import { formatReportLine, type Report, type Run, type RunUnit } from "@/lib/report-store";
import { formatBytes } from "@/lib/transfer-rate";
import { createNumberFormatter } from "@/lib/tug-format";

import type { SpikeDef } from "./spike-registry";

// ---------------------------------------------------------------------------
// The one model
// ---------------------------------------------------------------------------

type Outcome = "running" | "passed" | "failed" | "stopped";
type CellStatus = "pending" | "running" | "pass" | "fail";

interface Stage {
  name: string;
  /** Seconds it is expected to take; the segment's width. */
  secs: number;
  status: CellStatus;
  /** How much of the segment is filled, 0…1. */
  fill: number;
}

type Track =
  | { kind: "cells"; cells: readonly CellStatus[] }
  | { kind: "band"; pass: number; fail: number }
  | { kind: "stages"; stages: readonly Stage[] }
  | { kind: "amount"; fill: number }
  | { kind: "wait"; fill: number; tries: number }
  | { kind: "open" };

/** One counter of a nested run. */
interface Level {
  name: string;
  count: string;
  now: string;
  track: Track;
}

interface Figure {
  name: string;
  outcome: Outcome;
  /** The count in words; never `N/M`. */
  count: string;
  /** How far the whole run is, 0…1; null when nobody knows. */
  fraction: number | null;
  failed: number;
  /** What is in hand, or how it ended. */
  now: string;
  time: string;
  track: Track;
  levels?: readonly Level[];
}

interface Specimen {
  id: string;
  shape: string;
  when: string;
  /** What a model writes to get it. */
  writes: string;
  /** True when no verb posts this shape yet. */
  proposed?: boolean;
  figure: (p: number, outcome: Outcome) => Figure;
  today: (p: number, outcome: Outcome) => React.ReactNode;
}

const NUM = createNumberFormatter({ decimals: 0, grouping: true });
const n = (v: number): string => NUM.format(v);

/** `12 of 28 files`, or `28 files` once every one is in. */
function ofWords(done: number, total: number, unit: string): string {
  return done >= total ? `${n(total)} ${unit}` : `${n(done)} of ${n(total)} ${unit}`;
}

function timeWords(outcome: Outcome, spent: number, left: number | null): string {
  if (outcome !== "running") return formatSecs(spent);
  return left === null ? formatSecs(spent) : `${formatSecs(spent)} · ~${formatSecs(left)} left`;
}

function endWords(outcome: Outcome, running: string, failed: string): string {
  if (outcome === "running") return running;
  if (outcome === "passed") return "Finished";
  return outcome === "failed" ? failed : `Stopped at ${running}`;
}

const DOT: Record<Outcome, { tone: TugProgressIndicatorTone; state: TugProgressIndicatorState }> = {
  running: { tone: "action", state: "running" },
  passed: { tone: "success", state: "completed" },
  failed: { tone: "danger", state: "aborted" },
  stopped: { tone: "caution", state: "stopped" },
};

/** The cells of `total` items with `done` landed; a failed run's last one in is red. */
function cellsOf(total: number, done: number, outcome: Outcome): CellStatus[] {
  return Array.from({ length: total }, (_, i) => {
    if (i < done) return outcome === "failed" && i === done - 1 ? "fail" : "pass";
    return i === done && outcome === "running" ? "running" : "pending";
  });
}

// ---------------------------------------------------------------------------
// Today's drawing, from the product's own parts
// ---------------------------------------------------------------------------

/** A fixed clock: the specimens are poses, not a run. */
const NOW_MS = 1_798_000_000_000;

function TodayPanel({ run, outcome }: { run: Omit<Run, "runId">; outcome: Outcome }): React.ReactElement {
  const running = outcome === "running";
  const entry: Report = {
    toolUseId: null,
    runs: [{ ...run, runId: `sp-${run.label ?? ""}`, finished: outcome === "passed" || outcome === "failed" }],
  };
  return (
    <ReportPanels
      entry={entry}
      state={running ? "running" : "finished"}
      nowMs={NOW_MS}
      callFailed={outcome === "failed"}
    />
  );
}

/** A count that names no unit: the notice band's line, and nothing after. */
function TodayLine({ run, outcome }: { run: Omit<Report, "toolUseId" | "runs">; outcome: Outcome }): React.ReactElement {
  if (outcome !== "running") return <TugStateLine>Nothing is kept once the call ends</TugStateLine>;
  return (
    <BlockNoticeBand
      tone="progress"
      maxLines={1}
      text={formatReportLine({ ...run, toolUseId: null, runs: [] })}
      icon={
        run.total !== undefined ? (
          <TugProgressIndicator
            variant="ring"
            size={14}
            tone="action"
            state="running"
            value={run.done}
            max={run.total}
            aria-label="Progress"
          />
        ) : undefined
      }
    />
  );
}

function unitsOf(names: readonly string[], cells: readonly CellStatus[], secs = 7): RunUnit[] {
  return names.map((name, index) => {
    const status = cells[index] ?? "pending";
    return {
      name,
      index,
      status,
      median: secs,
      ...(status === "pass" || status === "fail" ? { secs } : {}),
      ...(status === "running" ? { startedAtMs: NOW_MS - 3000 } : {}),
      ...(status === "fail" ? { title: "expected 3 rows, found 2" } : {}),
    };
  });
}

// ---------------------------------------------------------------------------
// The specimens
// ---------------------------------------------------------------------------

const FILES = Array.from({ length: 28 }, (_, i) => `at${String(310 + i).padStart(4, "0")}-card.test.ts`);

const PHASES = [
  { name: "generate", secs: 6 },
  { name: "compile", secs: 58 },
  { name: "bundle", secs: 24 },
  { name: "sign", secs: 9 },
  { name: "launch", secs: 5 },
] as const;

function stagesAt(p: number, outcome: Outcome): Stage[] {
  const all = PHASES.reduce((sum, s) => sum + s.secs, 0);
  let before = 0;
  return PHASES.map((s) => {
    const fill = Math.min(1, Math.max(0, (p * all - before) / s.secs));
    const here = p * all >= before && fill < 1;
    before += s.secs;
    if (fill >= 1) return { ...s, fill, status: "pass" };
    if (!here) return { ...s, fill: 0, status: "pending" };
    if (outcome === "failed") return { ...s, fill: 1, status: "fail" };
    return { ...s, fill, status: outcome === "running" ? "running" : "pending" };
  });
}

const MOVIES = ["s1", "fixed1", "listeners1", "s2", "fixed2", "listeners2", "s4", "fixed4", "listeners4", "s8", "fixed8", "listeners8", "h1", "h2", "h4", "h8", "still", "pause", "bare", "beads", "rings", "veins", "marble", "denim", "slab", "shell", "relief", "morph"];
const PASSES = ["playback · base", "playback · new", "serial · base", "serial · new", "export · base", "export · new"];
const RUNS = 3;
const DOWNLOAD_BYTES = 8.2e9;
const WAIT_SECS = 300;

const SPECIMENS: readonly Specimen[] = [
  {
    id: "items",
    shape: "Items",
    when: "Named things, each with its own result: files, pages, targets.",
    writes: "tugtool report unit plan app-test --unit file --of …",
    figure: (p, outcome) => {
      const done = Math.floor(p * FILES.length);
      const failed = outcome === "failed" ? 1 : 0;
      return {
        name: "app-test",
        outcome,
        count: ofWords(done, FILES.length, "files"),
        fraction: p,
        failed,
        now: endWords(outcome, FILES[Math.min(done, FILES.length - 1)], `${FILES[Math.max(0, done - 1)]}: expected 3 rows, found 2`),
        time: timeWords(outcome, p * 196, (1 - p) * 196),
        track: { kind: "cells", cells: cellsOf(FILES.length, done, outcome) },
      };
    },
    today: (p, outcome) => {
      const done = Math.floor(p * FILES.length);
      return (
        <TodayPanel
          outcome={outcome}
          run={{ label: "app-test", unit: "file", done, total: FILES.length, units: unitsOf(FILES, cellsOf(FILES.length, done, outcome)) }}
        />
      );
    },
  },
  {
    id: "many",
    shape: "Many items",
    when: "Too many to name: a suite's tests. The reds keep their marks.",
    writes: "cargo nextest run     (wrapped by the hook)",
    figure: (p, outcome) => {
      const total = 1204;
      const done = Math.floor(p * total);
      const failed = outcome === "failed" ? 3 : 0;
      return {
        name: "rust",
        outcome,
        count: ofWords(done, total, "tests"),
        fraction: p,
        failed,
        now: endWords(outcome, "tugcast session_ledger", "session_ledger::a_segment_keeps_its_callsign"),
        time: timeWords(outcome, p * 74, (1 - p) * 74),
        track: { kind: "band", pass: Math.max(0, done - failed) / total, fail: failed / total },
      };
    },
    today: (p, outcome) => {
      const total = 1204;
      const units: RunUnit[] =
        outcome === "failed"
          ? [{ name: "session_ledger::a_segment_keeps_its_callsign", status: "fail", index: 0, title: "left: 2, right: 3" }]
          : [];
      return (
        <TodayPanel
          outcome={outcome}
          run={{ label: "rust", unit: "test", done: Math.floor(p * total), total, failures: outcome === "failed" ? 3 : 0, units }}
        />
      );
    },
  },
  {
    id: "stages",
    shape: "Stages",
    when: "A fixed order of unlike steps. Each is as wide as the time it takes.",
    writes: "tugtool report phase build-app 1 compile",
    figure: (p, outcome) => {
      const stages = stagesAt(p, outcome);
      const done = stages.filter((s) => s.status === "pass").length;
      const at = stages[Math.min(done, stages.length - 1)];
      return {
        name: "build-app",
        outcome,
        count: ofWords(done, stages.length, "stages"),
        fraction: p,
        failed: outcome === "failed" ? 1 : 0,
        now: endWords(outcome, at.name, `${at.name} failed`),
        time: timeWords(outcome, p * 102, (1 - p) * 102),
        track: { kind: "stages", stages },
      };
    },
    today: (p, outcome) => {
      const stages = stagesAt(p, outcome);
      return (
        <TodayPanel
          outcome={outcome}
          run={{
            label: "build-app",
            unit: "phase",
            done: stages.filter((s) => s.status === "pass").length,
            total: stages.length,
            units: unitsOf(stages.map((s) => s.name), stages.map((s) => s.status), 20),
          }}
        />
      );
    },
  },
  {
    id: "count",
    shape: "Amount",
    when: "How much of how much, with nothing to name.",
    writes: "tugtool report count --label traces --unit trace --done 96 --total 240 …",
    figure: (p, outcome) => ({
      name: "tube traces",
      outcome,
      count: ofWords(Math.floor(p * 240), 240, "traces"),
      fraction: p,
      failed: outcome === "failed" ? 1 : 0,
      now: endWords(outcome, "B3a from its formulas", "B3a: the formula has no root"),
      time: timeWords(outcome, p * 310, (1 - p) * 310),
      track: { kind: "amount", fill: p },
    }),
    today: (p, outcome) => (
      <TodayLine outcome={outcome} run={{ label: "tube traces", done: Math.floor(p * 240), total: 240, text: "B3a from its formulas" }} />
    ),
  },
  {
    id: "bytes",
    shape: "Amount, in bytes",
    when: "A download or a file being filled.",
    writes: "tugtool report wait --label model --watch <path> --expect 8.2G",
    figure: (p, outcome) => ({
      name: "model",
      outcome,
      count: p >= 1 ? formatBytes(DOWNLOAD_BYTES) : `${formatBytes(p * DOWNLOAD_BYTES)} of ${formatBytes(DOWNLOAD_BYTES)}`,
      fraction: p,
      failed: 0,
      now: endWords(outcome, "38 MB/s", "The connection closed"),
      time: timeWords(outcome, p * 216, (1 - p) * 216),
      track: { kind: "amount", fill: p },
    }),
    today: (p, outcome) => (
      <TodayPanel
        outcome={outcome}
        run={{ label: "model", unit: "byte", done: Math.round(p * DOWNLOAD_BYTES), total: DOWNLOAD_BYTES, text: "38 MB/s" }}
      />
    ),
  },
  {
    id: "levels",
    shape: "Levels",
    when: "Loops inside loops: one track for each counter, outermost first.",
    writes: "tugtool report level bench movie 13 28 h1",
    proposed: true,
    figure: (p, outcome) => {
      const total = MOVIES.length * PASSES.length * RUNS;
      const done = Math.min(total, Math.floor(p * total));
      const at = Math.min(done, total - 1);
      const movie = Math.floor(at / (PASSES.length * RUNS));
      const pass = Math.floor(at / RUNS) % PASSES.length;
      const run = at % RUNS;
      const all = done >= total;
      // The counter in hand is the one that failed, at every level.
      const inner = (size: number, i: number): CellStatus[] =>
        outcome === "failed" ? cellsOf(size, i + 1, "failed") : cellsOf(size, all ? size : i, outcome);
      return {
        name: "bench",
        outcome,
        count: ofWords(done, total, "readings"),
        fraction: p,
        failed: outcome === "failed" ? 1 : 0,
        now: endWords(outcome, `${MOVIES[movie]}, ${PASSES[pass]}`, `${MOVIES[movie]}: a frame differs from the base`),
        time: timeWords(outcome, p * 5400, (1 - p) * 5400),
        track: { kind: "amount", fill: p },
        levels: [
          { name: "Movie", count: ofWords(all ? 28 : movie, 28, "movies"), now: MOVIES[movie], track: { kind: "cells", cells: inner(28, movie) } },
          { name: "Pass", count: ofWords(all ? 6 : pass, 6, "passes"), now: PASSES[pass], track: { kind: "cells", cells: inner(6, pass) } },
          { name: "Run", count: ofWords(all ? 3 : run, 3, "runs"), now: `run ${run + 1}`, track: { kind: "cells", cells: inner(3, run) } },
        ],
      };
    },
    today: (p, outcome) => {
      const total = MOVIES.length * PASSES.length * RUNS;
      const at = Math.min(Math.floor(p * total), total - 1);
      const movie = Math.floor(at / (PASSES.length * RUNS));
      const line = (i: number): string => {
        const m = Math.floor(i / (PASSES.length * RUNS));
        return `default · ${m + 1}/28 · ${MOVIES[m]} · ${PASSES[Math.floor(i / RUNS) % PASSES.length]} · run ${(i % RUNS) + 1}/3 · ${i}/${total} worker triplets`;
      };
      const cells = cellsOf(28, p >= 1 ? 28 : movie, outcome);
      return (
        <>
          <TodayPanel outcome={outcome} run={{ label: "paired-default", unit: "movie", done: p >= 1 ? 28 : movie, total: 28, units: unitsOf(MOVIES, cells) }} />
          {outcome === "running" && (
            <pre className="sp-pr-stream">{[at - 2, at - 1, at].filter((i) => i >= 0).map(line).join("\n")}</pre>
          )}
        </>
      );
    },
  },
  {
    id: "wait",
    shape: "Wait",
    when: "A condition nothing announces. The track is the time allowed.",
    writes: "tugtool report wait --label quiet --until '…' --for 300",
    figure: (p, outcome) => {
      // A wait fails only by reaching its limit, and holds before it.
      const at = outcome === "failed" ? 1 : outcome === "passed" ? 0.6 : p;
      const spent = at * WAIT_SECS;
      const tries = Math.floor(spent / 15) + 1;
      return {
        name: "quiet",
        outcome,
        count: outcome === "passed" ? `held after ${n(tries)} tries` : `${n(tries)} ${tries === 1 ? "try" : "tries"}`,
        fraction: at,
        failed: 0,
        now:
          outcome === "passed" ? "The machine is quiet" : outcome === "failed" ? "Still busy at the limit" : "swift-frontend at 212% of a core",
        time: `${formatSecs(spent)} of ${formatSecs(WAIT_SECS)}`,
        track: { kind: "wait", fill: at, tries },
      };
    },
    today: (p, outcome) => (
      <TodayPanel
        outcome={outcome}
        run={{
          label: "quiet",
          unit: "probe",
          done: Math.floor((p * WAIT_SECS) / 15) + 1,
          text: `waited ${formatSecs(p * WAIT_SECS)} · not yet · exit 1`,
        }}
      />
    ),
  },
  {
    id: "open",
    shape: "Open",
    when: "Work whose size nobody knows. It says how many so far, and guesses nothing.",
    writes: "tugtool report count --label crawl --unit page --done 412 …",
    figure: (p, outcome) => ({
      name: "crawl",
      outcome,
      count: `${n(Math.floor(p * 900))} pages${outcome === "running" ? " so far" : ""}`,
      fraction: null,
      failed: outcome === "failed" ? 1 : 0,
      now: endWords(outcome, "docs/layout/painter", "docs/layout/painter: 404"),
      time: timeWords(outcome, p * 180, null),
      track: { kind: "open" },
    }),
    today: (p, outcome) => (
      <TodayLine outcome={outcome} run={{ label: "crawl", done: Math.floor(p * 900), text: "docs/layout/painter" }} />
    ),
  },
];

// ---------------------------------------------------------------------------
// The one track
// ---------------------------------------------------------------------------

/** Every shape's fill, on one line of one height. */
function FigureTrack({ track, outcome, label }: { track: Track; outcome: Outcome; label: string }): React.ReactElement {
  const pct = (v: number): string => `${Math.min(1, Math.max(0, v)) * 100}%`;
  if (track.kind === "open" && outcome === "running") {
    return <TugProgressIndicator variant="bar" state="running" tone="action" size={8} aria-label={label} className="sp-pr-open" />;
  }
  return (
    <div className="sp-pr-track" data-kind={track.kind} data-outcome={outcome} role="img" aria-label={label}>
      {track.kind === "cells" && track.cells.map((status, i) => <span key={i} className="sp-pr-cell" data-status={status} />)}
      {track.kind === "stages" &&
        track.stages.map((s) => (
          <span key={s.name} className="sp-pr-stage" data-status={s.status} title={`${s.name} · ~${s.secs}s`} style={{ flexGrow: s.secs }}>
            <span className="sp-pr-fill" style={{ width: pct(s.fill) }} />
          </span>
        ))}
      {track.kind === "band" && (
        <>
          <span className="sp-pr-fill" data-status="pass" style={{ width: pct(track.pass) }} />
          {track.fail > 0 && <span className="sp-pr-fill sp-pr-fill-red" data-status="fail" style={{ width: pct(track.fail) }} />}
        </>
      )}
      {track.kind === "amount" && <span className="sp-pr-fill" style={{ width: pct(track.fill) }} />}
      {track.kind === "wait" && (
        <>
          <span className="sp-pr-fill" style={{ width: pct(track.fill) }} />
          {Array.from({ length: track.tries }, (_, i) => (
            <span key={i} className="sp-pr-try" style={{ left: pct((i * 15) / WAIT_SECS) }} />
          ))}
        </>
      )}
      {track.kind === "open" && <span className="sp-pr-fill" style={{ width: "100%" }} />}
    </div>
  );
}

function FigureDot({ outcome, size }: { outcome: Outcome; size: number }): React.ReactElement {
  return <TugProgressIndicator variant="pulsing-dot" size={size} {...DOT[outcome]} aria-label={outcome} />;
}

function Failed({ figure }: { figure: Figure }): React.ReactElement | null {
  return figure.failed > 0 ? <span className="sp-pr-failed">{n(figure.failed)} failed</span> : null;
}

// ---------------------------------------------------------------------------
// Three arrangements of it
// ---------------------------------------------------------------------------

type Treatment = "track" | "line" | "dial";

/** The full figure: words over a full-width track, what is in hand under it. */
function TrackFigure({ figure }: { figure: Figure }): React.ReactElement {
  return (
    <div className="sp-pr-figure">
      <div className="sp-pr-head">
        <FigureDot outcome={figure.outcome} size={10} />
        <span className="sp-pr-name">{figure.name}</span>
        <span className="sp-pr-count">{figure.count}</span>
        <Failed figure={figure} />
        <span className="sp-pr-time">{figure.time}</span>
      </div>
      {figure.levels === undefined ? (
        <FigureTrack track={figure.track} outcome={figure.outcome} label={figure.count} />
      ) : (
        <div className="sp-pr-levels">
          {figure.levels.map((l) => (
            <React.Fragment key={l.name}>
              <span className="sp-pr-level-name">{l.name}</span>
              <FigureTrack track={l.track} outcome={figure.outcome} label={l.count} />
              <span className="sp-pr-level-now">{l.now}</span>
            </React.Fragment>
          ))}
        </div>
      )}
      {/* Always here, so the figure that ends is as tall as the one that ran. */}
      <div className="sp-pr-now">{figure.now}</div>
    </div>
  );
}

/** The figure on one line: for a list, a nested run, or a folded block. */
function LineFigure({ figure }: { figure: Figure }): React.ReactElement {
  return (
    <div className="sp-pr-line">
      <FigureDot outcome={figure.outcome} size={10} />
      <span className="sp-pr-name">{figure.name}</span>
      <FigureTrack track={figure.track} outcome={figure.outcome} label={figure.count} />
      <span className="sp-pr-count">{figure.count}</span>
    </div>
  );
}

/** A dial in place of the track: smaller, and it cannot show which item failed. */
function DialFigure({ figure }: { figure: Figure }): React.ReactElement {
  const { tone, state } = DOT[figure.outcome];
  return (
    <div className="sp-pr-dial">
      <TugProgressIndicator
        variant="ring"
        size={34}
        tone={tone}
        state={state}
        {...(figure.fraction !== null ? { value: figure.fraction } : {})}
        aria-label={figure.count}
      />
      <div className="sp-pr-dial-words">
        <div className="sp-pr-head">
          <span className="sp-pr-name">{figure.name}</span>
          <span className="sp-pr-count">{figure.count}</span>
          <Failed figure={figure} />
          <span className="sp-pr-time">{figure.time}</span>
        </div>
        <div className="sp-pr-now">{figure.now}</div>
      </div>
    </div>
  );
}

const TREATMENTS: Record<Treatment, React.ComponentType<{ figure: Figure }>> = {
  track: TrackFigure,
  line: LineFigure,
  dial: DialFigure,
};

// ---------------------------------------------------------------------------
// Settling: one short turn, today and under the rules
// ---------------------------------------------------------------------------

const RULES: readonly { rule: string; so: string }[] = [
  { rule: "Only your press makes a block shorter.", so: "A call that ends, a report that finishes and a turn that closes never do." },
  { rule: "A running block shows only what it will keep.", so: "Its figure is the same height running and ended. If something will not be kept, it is not drawn." },
  { rule: "Raw output waits behind the fold.", so: "Claude's and Codex's blocks alike start folded, and the header counts the lines as they arrive. Open one and it stays open when the call ends." },
  { rule: "Ending changes colour and words, in place.", so: "The dot turns, the track takes its verdict, and the last line says how it went. A late result is added below." },
  { rule: "Height animates only to answer a press.", so: "Nothing else in the transcript moves on its own." },
];

const BEATS = [
  "The turn begins",
  "A search runs",
  "The search ends",
  "The tests run",
  "The tests go on",
  "The tests end",
  "A crawl runs",
  "The crawl ends",
  "The answer",
] as const;
const LAST_BEAT = BEATS.length - 1;
const BEAT_MS = 1300;
/** A shrink this soon after a press inside the transcript is the press's. */
const PRESS_MS = 400;

const SEARCH_LINES = FILES.slice(0, 14).map((f, i) => `tests/app-test/${f}:${41 + i * 17}:  await card.settled();`);
const TEST_LINES = FILES.slice(0, 14).map((f, i) => `✓ ${f} (${3 + (i % 5)} tests) ${(2.1 + (i % 7) * 0.6).toFixed(1)}s`);
const CRAWL_LINES = Array.from({ length: 14 }, (_, i) => `GET /docs/layout/painter/${i + 1} 200`);

interface Call {
  id: string;
  command: string;
  /** The beat it starts on, and the one it ends on. */
  from: number;
  to: number;
  lines: readonly string[];
  /** Its report, when it makes one: the specimen, and how far along each beat finds it. */
  report?: { specimen: string; at: Readonly<Record<number, number>> };
}

const CALLS: readonly Call[] = [
  { id: "search", command: "rg -n 'card.settled' tests", from: 1, to: 2, lines: SEARCH_LINES },
  { id: "tests", command: "just app-test-changed", from: 3, to: 5, lines: TEST_LINES, report: { specimen: "items", at: { 3: 0.2, 4: 0.7 } } },
  { id: "crawl", command: "bun crawl.ts docs", from: 6, to: 7, lines: CRAWL_LINES, report: { specimen: "open", at: { 6: 0.4 } } },
];

function reportOf(call: Call, beat: number): { specimen: Specimen; p: number; outcome: Outcome } | null {
  const specimen = SPECIMENS.find((s) => s.id === call.report?.specimen);
  if (specimen === undefined || call.report === undefined) return null;
  const ended = beat >= call.to;
  return { specimen, p: ended ? 1 : (call.report.at[beat] ?? 0), outcome: ended ? "passed" : "running" };
}

/** As the product draws it: the live band stands while the call runs, then goes. */
function TodayCall({ call, beat }: { call: Call; beat: number }): React.ReactElement {
  const live = beat < call.to;
  const report = reportOf(call, beat);
  const strip = call.id === "tests" && !live;
  const band = live ? (
    <>
      {report?.specimen.today(report.p, "running")}
      <pre className="sp-pr-stream sp-pr-stream-live">{call.lines.slice(0, 12).join("\n")}</pre>
    </>
  ) : strip ? (
    <ReportStrips
      entry={{
        toolUseId: null,
        runs: [
          {
            runId: "sp-settled",
            label: "app-test",
            unit: "file",
            done: FILES.length,
            total: FILES.length,
            finished: true,
            units: unitsOf(FILES, cellsOf(FILES.length, FILES.length, "passed")),
          },
        ],
      }}
    />
  ) : null;
  return (
    <BlockChrome
      toolName="Bash"
      command={<code>{call.command}</code>}
      resultSummary={live ? undefined : { kind: "count", count: call.lines.length, noun: "line" }}
      status={live ? "streaming" : "ready"}
      phase={live ? "in_flight" : "success"}
      liveBand={band !== null ? <BlockHeightCrossing crossKey={live ? "live" : "settled"}>{band}</BlockHeightCrossing> : undefined}
    >
      {null}
    </BlockChrome>
  );
}

/** Under the rules: what stands while it runs is what stands after. */
function RuledCall({ call, beat }: { call: Call; beat: number }): React.ReactElement {
  const [open, setOpen] = useState(false);
  const live = beat < call.to;
  const report = reportOf(call, beat);
  const count = live ? Math.min(call.lines.length, 5 + (beat - call.from) * 6) : call.lines.length;
  return (
    <BlockChrome
      toolName="Bash"
      command={<code>{call.command}</code>}
      resultSummary={{ kind: "count", count, noun: "line" }}
      status={live ? "streaming" : "ready"}
      phase={live ? "in_flight" : "success"}
      liveBand={
        report !== null ? (
          <div className="sp-pr-kept">
            <TrackFigure figure={report.specimen.figure(report.p, report.outcome)} />
          </div>
        ) : undefined
      }
      headerActionsTrailing={
        <TugBlockFoldCue
          open={open}
          onOpenChange={setOpen}
          subtype="icon"
          size="xs"
          collapsedLabel="Output"
          collapsedAriaLabel={`Show the output of ${call.command}`}
          expandedAriaLabel={`Hide the output of ${call.command}`}
          stabilizeScroll={false}
        />
      }
    >
      {open ? <pre className="sp-pr-stream sp-pr-stream-open">{call.lines.slice(0, count).join("\n")}</pre> : null}
    </BlockChrome>
  );
}

/**
 * A short transcript held at its end, and a reading of the height it gave back
 * with no press. The reading is painted onto its element, not held in state.
 */
function MiniTranscript({ beat, ruled }: { beat: number; ruled: boolean }): React.ReactElement {
  const column = useRef<HTMLDivElement>(null);
  const reading = useRef<HTMLSpanElement>(null);
  const pressedAt = useRef(-Infinity);

  useLayoutEffect(() => {
    const el = column.current;
    const out = reading.current;
    if (el === null || out === null) return;
    let last = el.getBoundingClientRect().height;
    let lost = 0;
    const observer = new ResizeObserver(() => {
      const h = el.getBoundingClientRect().height;
      if (h < last && performance.now() - pressedAt.current > PRESS_MS) lost += last - h;
      last = h;
      out.dataset.lost = String(Math.round(lost));
      out.textContent = lost < 1 ? "Gave back nothing" : `Gave back ${n(Math.round(lost))} px on its own`;
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const CallBlock = ruled ? RuledCall : TodayCall;
  return (
    <div className="sp-pr-side" data-slot="settling-side" data-ruled={ruled ? "true" : "false"}>
      <div className="sp-pr-settle-head">
        <TugLabel size="2xs" volume="eyebrow">{ruled ? "With the rules" : "Today"}</TugLabel>
        <span ref={reading} className="sp-pr-reading" data-slot="settling-reading">Gave back nothing</span>
      </div>
      <div className="sp-pr-window">
        <div
          ref={column}
          className="sp-pr-column"
          onClickCapture={() => {
            pressedAt.current = performance.now();
          }}
        >
          <p>The card settles in two places, and only one of them waits for the web view. That is the race the report describes.</p>
          <p>I moved the wait into the shared helper, so every caller gets it. Nothing else reads that flag.</p>
          <p>Next I'll look for callers I missed, run the tests that cover it, and check the docs for the old name.</p>
          {CALLS.filter((c) => beat >= c.from).map((c) => (
            <CallBlock key={c.id} call={c} beat={beat} />
          ))}
          {beat >= LAST_BEAT && <p>All 28 files pass, and no page in the docs uses the old name.</p>}
        </div>
      </div>
    </div>
  );
}

function Settling(): React.ReactElement {
  const [beat, setBeat] = useState(0);
  const [playing, setPlaying] = useState(false);
  // A new take remounts both transcripts, so each reading starts from nothing.
  const [take, setTake] = useState(0);

  useEffect(() => {
    if (!playing) return;
    if (beat >= LAST_BEAT) {
      setPlaying(false);
      return;
    }
    const timer = setTimeout(() => setBeat(beat + 1), BEAT_MS);
    return () => clearTimeout(timer);
  }, [playing, beat]);

  const restart = (): void => {
    setTake((t) => t + 1);
    setBeat(0);
  };

  return (
    <section className="sp-section" data-slot="settling-section">
      <h2 className="sp-section-title">Settling: when a call ends</h2>
      <ol className="sp-pr-rules">
        {RULES.map((r) => (
          <li key={r.rule}>
            <strong>{r.rule}</strong> {r.so}
          </li>
        ))}
      </ol>
      <div className="sp-pr-controls">
        <TugPushButton
          size="sm"
          emphasis="filled"
          role="action"
          disabled={playing}
          onClick={() => {
            if (beat > 0) restart();
            setPlaying(true);
          }}
        >
          Play the Turn
        </TugPushButton>
        <TugPushButton size="sm" emphasis="outlined" disabled={playing || beat >= LAST_BEAT} onClick={() => setBeat(beat + 1)}>
          Step
        </TugPushButton>
        <TugPushButton size="sm" emphasis="outlined" disabled={playing || beat === 0} onClick={restart}>
          Start Over
        </TugPushButton>
        <span className="sp-pr-when" data-slot="settling-beat" data-beat={beat}>{BEATS[beat]}</span>
      </div>
      <div className="sp-pr-specimen">
        <div className="sp-pr-pair">
          <MiniTranscript key={`today-${take}`} beat={beat} ruled={false} />
          <MiniTranscript key={`ruled-${take}`} beat={beat} ruled />
        </div>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// The card
// ---------------------------------------------------------------------------

const TREATMENT_ITEMS = [
  { value: "track", label: "Track" },
  { value: "line", label: "Line" },
  { value: "dial", label: "Dial" },
];
const OUTCOME_ITEMS = [
  { value: "running", label: "Running" },
  { value: "passed", label: "Passed" },
  { value: "failed", label: "Failed" },
  { value: "stopped", label: "Stopped" },
];
const PERCENT = createNumberFormatter({ decimals: 0, grouping: false, suffix: "%" });

export function SpikeProgressReports({
  initialOutcome = "running",
  initialTreatment = "track",
}: {
  initialOutcome?: Outcome;
  initialTreatment?: Treatment;
}): React.ReactElement {
  const [treatment, setTreatment] = useState<Treatment>(initialTreatment);
  const [outcome, setOutcome] = useState<Outcome>(initialOutcome);
  const [percent, setPercent] = useState(46);
  const treatmentId = useId();
  const outcomeId = useId();
  const percentId = useId();
  const { ResponderScope, responderRef } = useResponderForm({
    selectValue: {
      [treatmentId]: (v) => setTreatment(v as Treatment),
      [outcomeId]: (v) => setOutcome(v as Outcome),
    },
    setValueNumber: { [percentId]: setPercent },
  });
  const p = outcome === "passed" ? 1 : percent / 100;
  const Treated = TREATMENTS[treatment];

  return (
    <ResponderScope>
      <div className="sp-content" ref={responderRef as (el: HTMLDivElement | null) => void}>
        <section className="sp-section">
          <h2 className="sp-section-title">Try it</h2>
          <div className="sp-pr-controls">
            <TugSegmentedControl size="sm" items={TREATMENT_ITEMS} value={treatment} senderId={treatmentId} />
            <TugSegmentedControl size="sm" items={OUTCOME_ITEMS} value={outcome} senderId={outcomeId} />
            <div className="sp-pr-slider">
              <TugSlider
                value={percent}
                senderId={percentId}
                min={0}
                max={99}
                step={1}
                label="Progress"
                size="sm"
                formatter={PERCENT}
                disabled={outcome === "passed"}
              />
            </div>
          </div>
        </section>

        <Settling />

        <section className="sp-section">
          <h2 className="sp-section-title">Every shape, today and as one figure</h2>
          {SPECIMENS.map((s) => (
            <article key={s.id} className="sp-pr-specimen" data-slot="progress-specimen" data-shape={s.id}>
              <header className="sp-pr-caption">
                <TugLabel size="sm" volume="strong">{s.shape}</TugLabel>
                <span className="sp-pr-when">{s.when}</span>
              </header>
              <div className="sp-pr-pair">
                <div className="sp-pr-side">
                  <TugLabel size="2xs" volume="eyebrow">Today</TugLabel>
                  <div className="sp-pr-today">{s.today(p, outcome)}</div>
                </div>
                <div className="sp-pr-side">
                  <TugLabel size="2xs" volume="eyebrow">One figure</TugLabel>
                  <div className="sp-pr-plate">
                    <Treated figure={s.figure(p, outcome)} />
                  </div>
                </div>
              </div>
              <div className="sp-pr-writes">
                <code>{s.writes}</code>
                {s.proposed === true && <span className="sp-pr-proposed">No verb for this yet</span>}
              </div>
            </article>
          ))}
        </section>

        <section className="sp-section">
          <h2 className="sp-section-title">The same runs in a sidebar</h2>
          <div className="sp-pr-plate sp-pr-sidebar" data-slot="progress-sidebar">
            {SPECIMENS.map((s) => (
              <LineFigure key={s.id} figure={s.figure(p, outcome)} />
            ))}
          </div>
        </section>
      </div>
    </ResponderScope>
  );
}

export const spike: SpikeDef = {
  name: "progress-reports",
  title: "Progress Reports",
  blurb: "Can every kind of progress be drawn as one figure, one that holds still when its call ends?",
  icon: "ChartNoAxesGantt",
  size: { min: { width: 420, height: 400 }, preferred: { width: 980, height: 820 } },
  component: () => <SpikeProgressReports />,
};
