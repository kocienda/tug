/**
 * mockup-report-audit-fixtures.ts — one recorded pose of every kind of run the
 * report tool draws, as the wire's own `Report`.
 *
 * Each is fed unchanged to the frozen `TodayFigures` and to the mockup's
 * proposed rows, so the two drawings are of the same data. The first two are
 * the calls in the screenshot the audit started from.
 */

import type { Report, Run, RunUnit } from "@/lib/report-store";

/** A fixed clock: the specimens are poses, not runs. */
export const NOW_MS = 1_798_000_000_000;

export interface Specimen {
  id: string;
  /** What kind of run it is, in the audit's words. */
  kind: string;
  /** What posts it. */
  posts: string;
  /** What the product's drawing does with it that the audit objects to. */
  note: string;
  entry: Report;
  live: boolean;
  callFailed?: boolean;
}

const ago = (secs: number): number => NOW_MS - secs * 1000;

function report(runs: Run[]): Report {
  return { toolUseId: null, runs: runs.map((run, ord) => ({ ord, ...run })), reportAtMs: NOW_MS };
}

/** A lane of `just ci` that counts its tests and sends rows only for its reds. */
function lane(
  label: string,
  unit: string,
  done: number,
  total: number,
  startedSecsAgo: number,
  more: Partial<Run> = {},
): Run {
  const finished = done >= total;
  return {
    runId: `ci-${label}`,
    label,
    unit,
    done,
    total,
    failures: 0,
    firstAtMs: ago(startedSecsAgo),
    reportAtMs: finished ? ago(Math.round(startedSecsAgo * 0.35)) : NOW_MS,
    ...(finished ? { finished: true } : {}),
    ...more,
  };
}

// ---------------------------------------------------------------------------
// The two calls in the screenshot
// ---------------------------------------------------------------------------

const SMOKE: Report = report([
  {
    runId: "smoke",
    label: "app-test",
    unit: "file",
    done: 1,
    total: 1,
    finished: true,
    firstAtMs: ago(11),
    reportAtMs: NOW_MS,
    units: [{ name: "at0001-smoke.test.ts", index: 0, status: "pass", passed: 3, total: 3, secs: 11, median: 17 }],
  },
]);

const AUDIT_PHASES: RunUnit[] = [
  "audit-tokens",
  "audit-components",
  "audit-pairings",
  "audit-motion",
  "audit-laws",
  "third-party-notices",
  "audit-docs",
].map((name, index) => ({
  name,
  index,
  status: index === 1 ? "fail" : index < 5 ? "pass" : index === 5 ? "running" : "pending",
  median: 20,
  ...(index < 5 ? { secs: 18 + index } : {}),
  ...(index === 5 ? { startedAtMs: ago(12) } : {}),
}));

const CI: Report = report([
  { runId: "ci-audit", label: "audit", unit: "phase", done: 5, total: 7, units: AUDIT_PHASES, firstAtMs: ago(155), reportAtMs: NOW_MS },
  lane("lint-audit", "check", 23, 23, 155, {
    failures: 1,
    finished: false,
    reportAtMs: NOW_MS,
    text: "third-party-notices",
    units: [{ name: "audit-components", index: 7, status: "fail" }],
  }),
  lane("lint-ts", "check", 6, 6, 127, { text: "app-test-lint" }),
  lane("lint-rust", "check", 2, 2, 124, { text: "fmt" }),
  lane("rust", "test", 5833, 5833, 123, {
    text: "tugcast::bin/tugcast turn_engine::tests::engine_matches_tugcode_segmentation_over_real_corpus",
  }),
  lane("bun test · tugproto", "test", 92, 92, 71),
  lane("bun test · tugcode", "test", 1577, 1577, 71),
  lane("bun test · tugembed", "test", 10, 10, 70),
  lane("bun test · app-test-logic", "test", 353, 353, 68),
  lane("bun test · tugdeck-scripts", "test", 648, 648, 67),
  lane("bun test · tugdeck", "test", 2012, 15855, 19),
]);

// ---------------------------------------------------------------------------
// One of every kind
// ---------------------------------------------------------------------------

const FILES = Array.from({ length: 28 }, (_, i) => `at${String(310 + i).padStart(4, "0")}-card.test.ts`);

/** The app-test batch with `done` files landed, `reds` of them red, `flying` in flight. */
function batch(done: number, reds: readonly number[], flying: number): RunUnit[] {
  return FILES.map((name, index): RunUnit => {
    if (reds.includes(index)) {
      return {
        name,
        index,
        status: "fail",
        passed: 1,
        total: 3,
        secs: 14,
        median: 7,
        title: "the row count after a reload",
        message:
          index === reds[0]
            ? Array.from({ length: 14 }, (_, i) => `  at step ${i + 1}: expected 3 rows, found 2 (waited 4000 ms)`).join("\n")
            : "expected 3 rows, found 2",
        history: "green in the last 9 runs",
      };
    }
    if (index < done) return { name, index, status: "pass", passed: 3, total: 3, secs: 5 + (index % 4), median: 7 };
    if (index < done + flying) return { name, index, status: "running", median: 7, startedAtMs: ago(3 + index - done) };
    return { name, index, status: "pending", median: 7 };
  });
}

const BUILD_PHASES: RunUnit[] = [
  { name: "generate", index: 0, status: "pass", secs: 6, median: 6 },
  { name: "compile", index: 1, status: "running", median: 58, startedAtMs: ago(41) },
  { name: "bundle", index: 2, status: "pending", median: 24 },
  { name: "sign", index: 3, status: "pending", median: 9 },
  { name: "launch", index: 4, status: "pending", median: 5 },
];

export const SCREENSHOT: readonly Specimen[] = [
  {
    id: "smoke",
    kind: "One file, passed",
    posts: "just app-test-smoke",
    note: "Four rows of chrome to say one file passed in 11 s.",
    entry: SMOKE,
    live: false,
  },
  {
    id: "ci",
    kind: "Ten lanes of one call, mid-run",
    posts: "just ci",
    note: "Every lane is a whole figure, and a lane that has finished still breathes blue and holds an empty line.",
    entry: CI,
    live: true,
  },
];

export const KINDS: readonly Specimen[] = [
  {
    id: "items-cells",
    kind: "Items · a cell each",
    posts: "tugtool report unit · just app-test",
    note: "The whole list is behind an “All results” row of its own.",
    entry: report([
      { runId: "cells", label: "app-test", unit: "file", jobs: 3, done: 13, total: 28, units: batch(13, [], 3), firstAtMs: ago(90) },
    ]),
    live: true,
  },
  {
    id: "items-tally",
    kind: "Items · a tally",
    posts: "cargo nextest run · bun test (the hook wraps them)",
    note: "Drawn from the same track kind as cells, by whether rows came with the count.",
    entry: report([
      { runId: "tally", label: "rust", unit: "test", done: 550, total: 1204, failures: 0, text: "session_ledger", firstAtMs: ago(34) },
    ]),
    live: true,
  },
  {
    id: "reds",
    kind: "Items · ended red",
    posts: "just app-test",
    note: "Five things stack under the figure: the fold, a card, a fold of cards, a fold of output, a sentence.",
    entry: report([
      {
        runId: "reds",
        label: "app-test",
        unit: "file",
        done: 28,
        total: 28,
        finished: true,
        units: batch(28, [4, 11, 19], 0),
        firstAtMs: ago(196),
        reportAtMs: NOW_MS,
      },
    ]),
    live: false,
    callFailed: true,
  },
  {
    id: "stages",
    kind: "Stages",
    posts: "tugtool report phase · just build-app",
    note: "Its rows are a different row component from every other list here.",
    entry: report([
      { runId: "stages", label: "build-app", unit: "phase", done: 1, total: 5, units: BUILD_PHASES, firstAtMs: ago(47) },
    ]),
    live: true,
  },
  {
    id: "phased",
    kind: "Phases riding a unit run",
    posts: "just lint-audit",
    note: "The head counts 23 checks and the fold counts 7 phases; the red is a phase.",
    entry: report([CI.runs[0], CI.runs[1]]),
    live: true,
  },
  {
    id: "nested",
    kind: "Runs under a run's units",
    posts: "a reporter with --nests · tugtool arc verify",
    note: "A child is a second layout of the figure, and opens to a third.",
    entry: report([
      {
        runId: "verify",
        label: "verify",
        unit: "surface",
        nests: true,
        done: 1,
        total: 3,
        firstAtMs: ago(140),
        units: [
          { name: "rust", index: 0, status: "pass", secs: 74, median: 70 },
          { name: "deck", index: 1, status: "running", median: 90, startedAtMs: ago(66) },
          { name: "app", index: 2, status: "pending", median: 200 },
        ],
      },
      {
        runId: "verify-rust",
        label: "rust",
        unit: "test",
        done: 1204,
        total: 1204,
        failures: 0,
        finished: true,
        under: { runId: "verify", slot: 0 },
        firstAtMs: ago(140),
        reportAtMs: ago(66),
      },
      {
        runId: "verify-deck",
        label: "bun test · tugdeck",
        unit: "test",
        done: 9120,
        total: 15855,
        failures: 0,
        under: { runId: "verify", slot: 1 },
        firstAtMs: ago(66),
      },
    ]),
    live: true,
  },
  {
    id: "errors",
    kind: "A build's errors",
    posts: "cargo build · tsc · swift build (the hook wraps them)",
    note: "A magic unit, `error`, makes it an open track with no total.",
    entry: report([
      {
        runId: "errors",
        label: "cargo",
        unit: "error",
        failures: 2,
        finished: true,
        firstAtMs: ago(38),
        reportAtMs: NOW_MS,
        units: [
          { name: "tugcast/src/turn_engine.rs:412", index: 0, status: "error", title: "mismatched types: expected `u64`, found `usize`" },
          { name: "tugcast/src/turn_engine.rs:455", index: 1, status: "error", title: "unused variable: `prior`" },
        ],
      },
    ]),
    live: false,
    callFailed: true,
  },
  {
    id: "amount",
    kind: "Amount · a count",
    posts: "tugtool report count --total",
    note: "The same three rows as every other figure.",
    entry: report([
      { runId: "amount", label: "import", unit: "row", done: 1200, total: 8000, text: "customers.csv", firstAtMs: ago(21) },
    ]),
    live: true,
  },
  {
    id: "bytes",
    kind: "Amount · bytes",
    posts: "tugtool report wait --watch --expect · a job's own download bar",
    note: "Two magic units, `byte` and `percent`, and a `job` flag choose its words.",
    entry: report([
      {
        runId: "bytes",
        label: "model",
        unit: "byte",
        done: 3.8e9,
        total: 8.2e9,
        text: "waiting 99s · 3.8 GB of 8.2 GB · 38 MB/s · ~1m 57s left",
        firstAtMs: ago(99),
      },
    ]),
    live: true,
  },
  {
    id: "levels",
    kind: "Levels",
    posts: "tugtool report level",
    note: "The one shape that is taller than the others: a row for every counter, in a fourth grid.",
    entry: report([
      {
        runId: "levels",
        label: "bench",
        unit: "movie",
        done: 12,
        total: 28,
        firstAtMs: ago(2484),
        levels: [
          { name: "movie", n: 13, total: 28, item: "h1", pass: 0, failed: [4] },
          { name: "pass", n: 3, total: 6, item: "serial · base", pass: 12, failed: [] },
          { name: "run", n: 3, total: 3, item: "run 3", pass: 74, failed: [] },
        ],
      },
    ]),
    live: true,
  },
  {
    id: "wait",
    kind: "Wait",
    posts: "tugtool report wait --until --for",
    note: "A magic unit, `probe`; its words are parsed back out of the reporter's sentence.",
    entry: report([
      {
        runId: "wait",
        label: "server",
        unit: "probe",
        done: 10,
        limitMs: 300_000,
        text: "waiting 138s · not yet · exit 7",
        firstAtMs: ago(138),
        reportAtMs: ago(0),
      },
    ]),
    live: true,
  },
  {
    id: "open",
    kind: "Open",
    posts: "tugtool report count (no --total)",
    note: "The same three rows, for a bar that says only that it moves.",
    entry: report([
      { runId: "open", label: "crawl", unit: "page", done: 414, text: "docs/layout/painter", firstAtMs: ago(83) },
    ]),
    live: true,
  },
];
