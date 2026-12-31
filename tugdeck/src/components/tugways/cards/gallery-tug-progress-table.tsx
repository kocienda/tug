/**
 * gallery-tug-progress-table.tsx — `TugProgressTable` demo tab for the
 * Component Gallery.
 *
 * Each shape of work as one table of its four states, then what stands under a
 * run: its results, more of them than show at once, its counters, a run under
 * it, a phase that failed and its failures. Then the row where it says no time.
 * Every row on the page is one height, and only work in hand has a bar behind
 * its words.
 *
 * @shows tug-progress-table
 * @shows tug-middle-cut
 *
 * @module components/tugways/cards/gallery-tug-progress-table
 */

import React, { useId, useState } from "react";

import { TugLabel } from "@/components/tugways/tug-label";
import {
  TugProgressRow,
  TugProgressRowGroup,
  TugProgressTable,
  type TugProgressRowProps,
} from "@/components/tugways/tug-progress-table";
import type { TugProgressItemStatus, TugProgressTrack } from "@/lib/progress-track";

const STATES = ["running", "passed", "failed", "stopped"] as const;

type State = (typeof STATES)[number];
type Words = Pick<TugProgressRowProps, "count" | "failed" | "time">;

interface Shape {
  id: string;
  title: string;
  label: string;
  /** What it says after its name while it runs. */
  inHand: string;
  /** The widest its count will be, where its total is known. */
  room?: string;
  track: (state: State) => TugProgressTrack;
  words: Record<State, Words>;
}

/** `done` of `total` landed; a failed run's last one in is red. */
function cells(total: number, done: number, state: State): TugProgressItemStatus[] {
  const landed = state === "passed" ? total : done;
  return Array.from({ length: total }, (_, i) => {
    if (i < landed) return state === "failed" && i === landed - 1 ? "fail" : "pass";
    if (state === "running") return i === landed ? "running" : "pending";
    return state === "stopped" && i === landed ? "unreported" : "pending";
  });
}

const fill = (state: State): number => (state === "passed" ? 1 : 0.46);

const SHAPES: readonly Shape[] = [
  {
    id: "items",
    title: "Items — named things, each with a result",
    label: "app-test",
    inHand: "at0323-card.test.ts and 2 more · ~1m 46s left",
    room: "28/28 files",
    track: (state) => ({ kind: "items", items: cells(28, 13, state) }),
    words: {
      running: { count: "13/28 files", time: "1m 30s" },
      passed: { count: "28 files", time: "3m 16s" },
      failed: { count: "13/28 files", failed: 1, time: "1m 30s" },
      stopped: { count: "13/28 files", time: "1m 30s" },
    },
  },
  {
    id: "band",
    title: "Items — too many to draw one by one",
    label: "rust",
    inHand: "session_ledger · ~40s left",
    room: "1,204/1,204 tests",
    track: (state) => ({
      kind: "items",
      total: 1204,
      passed: state === "passed" ? 1204 : 550,
      failed: state === "failed" ? 3 : 0,
    }),
    words: {
      running: { count: "550/1,204 tests", time: "34s" },
      passed: { count: "1,204 tests", time: "1m 14s" },
      failed: { count: "553/1,204 tests", failed: 3, time: "34s" },
      stopped: { count: "550/1,204 tests", time: "34s" },
    },
  },
  {
    id: "stages",
    title: "Stages — a fixed order of unlike steps",
    label: "build",
    inHand: "compile · ~50s left",
    room: "4/4 stages",
    track: (state) => {
      const done = state === "passed";
      return {
        kind: "stages",
        stages: [
          { name: "generate", weight: 6, status: "pass" },
          done || state === "failed"
            ? { name: "compile", weight: 58, status: done ? "pass" : "fail" }
            : { name: "compile", weight: 58, status: state === "running" ? "running" : "pending", fill: 0.7 },
          { name: "bundle", weight: 24, status: done ? "pass" : "pending" },
          { name: "sign", weight: 9, status: done ? "pass" : "pending" },
        ],
      };
    },
    words: {
      running: { count: "1/4 stages", time: "47s" },
      passed: { count: "4 stages", time: "1m 37s" },
      failed: { count: "1/4 stages", failed: 1, time: "47s" },
      stopped: { count: "1/4 stages", time: "47s" },
    },
  },
  {
    id: "amount",
    title: "Amount — how much of how much",
    label: "model",
    inHand: "38 MB/s · ~1m 57s left",
    room: "99.9 MB/8.2 GB",
    track: (state) => ({ kind: "amount", fill: fill(state) }),
    words: {
      running: { count: "3.8 GB/8.2 GB", time: "1m 39s" },
      passed: { count: "8.2 GB", time: "3m 36s" },
      failed: { count: "3.8 GB/8.2 GB", time: "1m 39s" },
      stopped: { count: "3.8 GB/8.2 GB", time: "1m 39s" },
    },
  },
  {
    id: "wait",
    title: "Wait — the time spent of the time allowed",
    label: "quiet",
    inHand: "swift-frontend at 212% of a core",
    track: (state) => {
      const spent = state === "failed" ? 1 : state === "passed" ? 0.6 : 0.46;
      return {
        kind: "wait",
        fill: spent,
        tries: Array.from({ length: Math.floor(spent * 20) + 1 }, (_, i) => i / 20),
      };
    },
    words: {
      running: { count: "10 tries", time: "2m 18s" },
      passed: { count: "held after 13 tries", time: "3m 00s" },
      failed: { count: "21 tries", time: "5m 00s" },
      stopped: { count: "10 tries", time: "2m 18s" },
    },
  },
  {
    id: "open",
    title: "Open — work of unknown size",
    label: "crawl",
    inHand: "",
    track: () => ({ kind: "open" }),
    words: {
      running: { count: "414 pages", time: "1m 23s" },
      passed: { count: "900 pages", time: "3m 00s" },
      failed: { count: "414 pages", failed: 1, time: "1m 23s" },
      stopped: { count: "414 pages", time: "1m 23s" },
    },
  },
];

/** A result that recovered says so after its name. */
const RECOVERED: TugProgressRowProps = {
  label: "at0321-card.test.ts",
  state: "pass",
  verdict: "PASS",
  count: "2/2 tests",
  time: "4s",
  description: "recovered · red in the last 2 recorded runs",
  wall: { spent: 0.2, usual: 0.25 },
};

const RESULTS: readonly TugProgressRowProps[] = [
  RECOVERED,
  { label: "at0322-card.test.ts", state: "pass", verdict: "PASS", count: "4/4 tests", time: "8s", wall: { spent: 0.4, usual: 0.35 } },
  { label: "at0966-library-drawn-primitives.test.ts", state: "fail", verdict: "FAIL", count: "1/2 tests", time: "20s", wall: { spent: 1, usual: 0.45 } },
  { label: "at0323-card.test.ts", state: "error", verdict: "ERROR", time: "3s", wall: { spent: 0.15 } },
  { label: "at0324-card.test.ts", state: "stalled", verdict: "STALLED", time: "18s", wall: { spent: 0.9, usual: 0.3 } },
  { label: "at0325-card.test.ts", state: "running", verdict: "running" },
  { label: "at0326-card.test.ts", state: "skipped", verdict: "skipped" },
  { label: "at0327-card.test.ts", state: "unreported", verdict: "no report" },
  ...Array.from({ length: 6 }, (_, i): TugProgressRowProps => ({
    label: `at033${i}-card.test.ts`,
    state: "pending",
    verdict: "pending",
  })),
];

const REDS: readonly TugProgressRowProps[] = [
  { label: "at0322-card.test.ts", state: "fail", verdict: "FAIL", time: "8s", description: "expected 3 rows, found 2" },
  { label: "at0323-card.test.ts", state: "error", verdict: "ERROR", time: "3s", description: "the app never launched" },
];

/** The ground a table is drawn on. */
const PLATE = {
  paddingInline: 6,
  borderRadius: "var(--tug-radius-md)",
  background: "var(--tug7-surface-global-primary-normal-sunken-rest)",
} as const;

/** A run that opens to its results. */
function OpenedRun(): React.ReactElement {
  const [open, setOpen] = useState(true);
  const id = useId();
  return (
    <>
      <TugProgressRow
        label="app-test"
        state="running"
        track={{ kind: "items", items: cells(14, 4, "running") }}
        count="4/14 files"
        description="at0325-card.test.ts · ~1m 46s left"
        failed={2}
        time="49s"
        open={open}
        onOpenChange={setOpen}
        controls={id}
      />
      <TugProgressRowGroup id={id} hidden={!open} maxRows={12}>
        {RESULTS.map((result) => (
          <TugProgressRow key={result.label} mono depth={1} {...result} />
        ))}
      </TugProgressRowGroup>
    </>
  );
}

export function GalleryTugProgressTable() {
  return (
    <div className="cg-content" data-testid="gallery-tug-progress-table">
      {SHAPES.map((shape) => (
        <div key={shape.id} className="cg-section" data-specimen={shape.id}>
          <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">{shape.title}</TugLabel>
          <TugProgressTable style={PLATE}>
            {STATES.map((state) => (
              <TugProgressRow
                key={state}
                label={shape.label}
                state={state}
                track={shape.track(state)}
                description={state === "running" ? shape.inHand : ""}
                countRoom={shape.room}
                {...shape.words[state]}
              />
            ))}
          </TugProgressTable>
        </div>
      ))}

      <div className="cg-section" data-specimen="call">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">A call — results, counters, a run under a run, failures</TugLabel>
        <TugProgressTable style={PLATE}>
          <TugProgressRow label="build" state="passed" track={{ kind: "amount", fill: 1 }} count="412 crates" time="1m 37s" />
          <OpenedRun />
          <TugProgressRow label="bench" state="running" track={{ kind: "amount", fill: 0.46 }} count="242/504 readings" time="41m 24s" />
          <TugProgressRow label="Movie" state="running" showDot={false} depth={1} track={{ kind: "items", items: cells(28, 13, "running") }} description="h1" />
          <TugProgressRow label="Pass" state="running" showDot={false} depth={1} track={{ kind: "items", items: cells(6, 2, "running") }} description="serial" />
          <TugProgressRow label="unit · tugdeck" state="passed" depth={1} track={{ kind: "items", items: cells(9, 9, "passed") }} count="9 files" time="12s" />
          <TugProgressRow
            label="deck"
            state="running"
            track={{
              kind: "stages",
              stages: [
                { name: "types", weight: 1, status: "pass" },
                { name: "lint", weight: 1, status: "fail" },
                { name: "bundle", weight: 1, status: "running", fill: 0.4 },
              ],
            }}
            description="bundle"
            count="2/3 phases"
            countRoom="3/3 phases"
            failed={1}
            time="21s"
          />
          <TugProgressRow label="lint" state="failed" mono depth={1} verdict="FAIL" time="6s" />
          <TugProgressRowGroup>
            {REDS.map((red) => (
              <TugProgressRow key={red.label} mono {...red} />
            ))}
          </TugProgressRowGroup>
        </TugProgressTable>
      </div>

      <div className="cg-section" data-specimen="no-time">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">With no time to say, as on the Jobs placard, the count ends at the edge</TugLabel>
        <TugProgressTable showTime={false} style={{ ...PLATE, inlineSize: 340 }}>
          <TugProgressRow
            label="app-test"
            state="running"
            track={{ kind: "items", items: cells(20, 7, "running") }}
            count="7/20 files"
            countRoom="20/20 files"
          />
        </TugProgressTable>
      </div>

      <div className="cg-section" data-specimen="narrow">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">In a narrow place the bar takes no width from the words; what follows a name gives way first, then the name, each by its middle</TugLabel>
        <TugProgressTable style={{ ...PLATE, inlineSize: 360 }}>
          <TugProgressRow
            label="tugtool::folio_cli folio_render_writes_an_svg_and_a_png_of_both_specimens"
            state="running"
            track={{ kind: "items", total: 5583, passed: 3410, failed: 0 }}
            count="3,410/5,583 tests"
            time="1m 04s"
          />
          <TugProgressRow
            label="deck"
            state="running"
            track={{ kind: "items", total: 5583, passed: 987, failed: 0 }}
            description="components/tugways/cards/blocks/report-figures.test.tsx keeps a fold the user opened"
            count="987/5,583 tests"
            countRoom="5,583/5,583 tests"
            time="31s"
          />
        </TugProgressTable>
      </div>
    </div>
  );
}
