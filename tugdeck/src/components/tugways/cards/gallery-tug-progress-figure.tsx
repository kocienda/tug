/**
 * gallery-tug-progress-figure.tsx — `TugProgressFigure` demo tab for the
 * Component Gallery.
 *
 * Shows each shape of work in all four states, in the `track` layout, then the
 * same runs in the `line` layout as a sidebar lists them. A shape is one
 * height in every state, which is what the four side by side are for.
 *
 * @shows tug-progress-figure
 * @shows tug-middle-cut
 *
 * @module components/tugways/cards/gallery-tug-progress-figure
 */

import React from "react";

import { TugLabel } from "@/components/tugways/tug-label";
import {
  TugProgressFigure,
  type TugProgressFigureProps,
  type TugProgressFigureState,
} from "@/components/tugways/tug-progress-figure";
import { TugSeparator } from "@/components/tugways/tug-separator";
import type { TugProgressItemStatus, TugProgressTrack } from "@/lib/progress-track";

const STATES: readonly TugProgressFigureState[] = ["running", "passed", "failed", "stopped"];

type Words = Pick<TugProgressFigureProps, "count" | "description" | "failed" | "time">;

interface Shape {
  id: string;
  title: string;
  label: string;
  track: (state: TugProgressFigureState) => TugProgressTrack;
  words: Record<TugProgressFigureState, Words>;
}

/** `done` of `total` landed; a failed run's last one in is red. */
function cells(total: number, done: number, state: TugProgressFigureState): TugProgressItemStatus[] {
  const landed = state === "passed" ? total : done;
  return Array.from({ length: total }, (_, i) => {
    if (i < landed) return state === "failed" && i === landed - 1 ? "fail" : "pass";
    if (state === "running") return i === landed ? "running" : "pending";
    return state === "stopped" && i === landed ? "unreported" : "pending";
  });
}

const fill = (state: TugProgressFigureState): number => (state === "passed" ? 1 : 0.46);

const SHAPES: readonly Shape[] = [
  {
    id: "items",
    title: "Items — named things, each with a result",
    label: "app-test",
    track: (state) => ({ kind: "items", items: cells(28, 13, state) }),
    words: {
      running: { count: "13 of 28 files", description: "at0323-card.test.ts and 2 more", time: "1m 30s · ~1m 46s left" },
      passed: { count: "28 files", description: "Finished", time: "3m 16s" },
      failed: { count: "13 of 28 files", failed: 1, description: "at0322-card.test.ts: expected 3 rows, found 2", time: "1m 30s" },
      stopped: { count: "13 of 28 files", description: "Stopped at at0323-card.test.ts", time: "1m 30s" },
    },
  },
  {
    id: "band",
    title: "Items — too many to draw one by one",
    label: "rust",
    track: (state) => ({
      kind: "items",
      total: 1204,
      passed: state === "passed" ? 1204 : 550,
      failed: state === "failed" ? 3 : 0,
    }),
    words: {
      running: { count: "550 of 1,204 tests", description: "session_ledger", time: "34s · ~40s left" },
      passed: { count: "1,204 tests", description: "Finished", time: "1m 14s" },
      failed: { count: "553 of 1,204 tests", failed: 3, description: "session_ledger::a_segment_keeps_its_name", time: "34s" },
      stopped: { count: "550 of 1,204 tests", description: "Stopped at session_ledger", time: "34s" },
    },
  },
  {
    id: "stages",
    title: "Stages — a fixed order of unlike steps",
    label: "build",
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
      running: { count: "1 of 4 stages", description: "compile", time: "47s · ~50s left" },
      passed: { count: "4 stages", description: "Finished", time: "1m 37s" },
      failed: { count: "1 of 4 stages", failed: 1, description: "compile failed", time: "47s" },
      stopped: { count: "1 of 4 stages", description: "Stopped at compile", time: "47s" },
    },
  },
  {
    id: "amount",
    title: "Amount — how much of how much",
    label: "model",
    track: (state) => ({ kind: "amount", fill: fill(state) }),
    words: {
      running: { count: "3.8 GB of 8.2 GB", description: "38 MB/s", time: "1m 39s · ~1m 57s left" },
      passed: { count: "8.2 GB", description: "Finished", time: "3m 36s" },
      failed: { count: "3.8 GB of 8.2 GB", description: "The connection closed", time: "1m 39s" },
      stopped: { count: "3.8 GB of 8.2 GB", description: "Stopped", time: "1m 39s" },
    },
  },
  {
    id: "levels",
    title: "Levels — loops inside loops",
    label: "bench",
    track: (state) => ({
      kind: "levels",
      fill: fill(state),
      levels: [
        { name: "Movie", description: "h1", track: { kind: "items", items: cells(28, 13, state) } },
        { name: "Pass", description: "serial, base", track: { kind: "items", items: cells(6, 2, state) } },
        { name: "Run", description: "run 3", track: { kind: "items", items: cells(3, 2, state) } },
      ],
    }),
    words: {
      running: { count: "242 of 504 readings", description: "h1, serial, base", time: "41m 24s · ~48m 36s left" },
      passed: { count: "504 readings", description: "Finished", time: "90m 00s" },
      failed: { count: "242 of 504 readings", failed: 1, description: "h1: a frame differs from the base", time: "41m 24s" },
      stopped: { count: "242 of 504 readings", description: "Stopped at h1, serial, base", time: "41m 24s" },
    },
  },
  {
    id: "wait",
    title: "Wait — the time spent of the time allowed",
    label: "quiet",
    track: (state) => {
      const spent = state === "failed" ? 1 : state === "passed" ? 0.6 : 0.46;
      return {
        kind: "wait",
        fill: spent,
        tries: Array.from({ length: Math.floor(spent * 20) + 1 }, (_, i) => i / 20),
      };
    },
    words: {
      running: { count: "10 tries", description: "swift-frontend at 212% of a core", time: "2m 18s of 5m 00s" },
      passed: { count: "held after 13 tries", description: "The machine is quiet", time: "3m 00s of 5m 00s" },
      failed: { count: "21 tries", description: "Still busy at the limit", time: "5m 00s of 5m 00s" },
      stopped: { count: "10 tries", description: "Stopped", time: "2m 18s of 5m 00s" },
    },
  },
  {
    id: "open",
    title: "Open — work of unknown size",
    label: "crawl",
    track: () => ({ kind: "open" }),
    words: {
      running: { count: "414 pages so far", description: "docs/layout/painter", time: "1m 23s" },
      passed: { count: "900 pages", time: "3m 00s" },
      failed: { count: "414 pages", failed: 1, description: "docs/layout/painter: 404", time: "1m 23s" },
      stopped: { count: "414 pages", description: "Stopped at docs/layout/painter", time: "1m 23s" },
    },
  },
];

/** The ground a figure is drawn on, and the columns a list of lines shares. */
const PLATE = {
  display: "flex",
  flexDirection: "column",
  gap: 14,
  padding: 12,
  borderRadius: "var(--tug-radius-md)",
  background: "var(--tug7-surface-global-primary-normal-sunken-rest)",
} as const;

export function GalleryTugProgressFigure() {
  return (
    <div className="cg-content" data-testid="gallery-tug-progress-figure">
      {SHAPES.map((shape) => (
        <div key={shape.id} className="cg-section" data-specimen={shape.id}>
          <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">{shape.title}</TugLabel>
          <div style={PLATE}>
            {STATES.map((state) => (
              <TugProgressFigure
                key={state}
                label={shape.label}
                state={state}
                track={shape.track(state)}
                {...shape.words[state]}
              />
            ))}
          </div>
        </div>
      ))}

      <div className="cg-section" data-testid="progress-figure-long-name">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">A name longer than its line gives up its middle</TugLabel>
        <div style={{ ...PLATE, inlineSize: 320 }}>
          <TugProgressFigure
            label="rust"
            state="running"
            count="3,410 of 5,583 tests"
            time="1m 04s"
            track={{ kind: "items", total: 5583, passed: 3410, failed: 0 }}
            description="tugtool::folio_cli folio_render_writes_an_svg_and_a_png_of_both_specimens"
          />
        </div>
      </div>

      <TugSeparator />

      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">Line — layout=line</TugLabel>
        <div style={{ ...PLATE, gap: 0, maxInlineSize: 420 }}>
          {SHAPES.map((shape) => (
            <div key={shape.id} data-specimen={shape.id}>
              {STATES.map((state) => (
                <TugProgressFigure
                  key={state}
                  layout="line"
                  label={shape.label}
                  state={state}
                  track={shape.track(state)}
                  {...shape.words[state]}
                />
              ))}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
