/**
 * A background job's download as a run of its call.
 *
 * tugcast follows a running background Bash job's output and sends the
 * newest progress line it finds there — tqdm's, curl's — parsed into a
 * {@link JobProgressReading}. {@link jobRun} makes the run a command would
 * have reported had it counted for itself, so a download is drawn, kept and
 * given back on a reload as every other run is. A recorded call carries the
 * reading itself, so this is the one place that words it.
 *
 * Bytes are counted as `byte`s and anything else in the tool's own unit. A
 * line that says only how full its bar is counts in `percent`.
 */

import type { JobProgressReading } from "@tugproto/outbound-decoders";

import { unitWord } from "./report-model";
import type { Run } from "./report-store";
import { narrowRunShape } from "./run-shape";
import { createNumberFormatter } from "./tug-format";
import { formatRate } from "./transfer-rate";

export type { JobProgressReading };

const NUMBER = createNumberFormatter({ decimals: 1, grouping: true });

function finite(v: number | undefined): v is number {
  return typeof v === "number" && Number.isFinite(v);
}

/** Narrow an untyped reading off the wire; `null` if it is not one. */
export function narrowJobProgressReading(raw: unknown): JobProgressReading | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.format !== "string") return null;
  return raw as JobProgressReading;
}

/** What is counted, as a run names it: tqdm's `it` is an item, its `files` a file. */
function unitOf(reading: JobProgressReading): string {
  const said = reading.unit?.trim() ?? "";
  if (said === "B") return "byte";
  if (said === "" || said === "it") return "item";
  return said.replace(/([^s])s$/, "$1");
}

type Counted = Pick<Run, "done" | "total" | "unit">;

function countedBy(reading: JobProgressReading): Counted {
  const total = finite(reading.total) && reading.total > 0 ? reading.total : undefined;
  if (finite(reading.done) && (total !== undefined || !finite(reading.percent))) {
    return { done: reading.done, unit: unitOf(reading), ...(total !== undefined ? { total } : {}) };
  }
  if (!finite(reading.percent)) return {};
  // Floored, so a transfer still running never reads 100%.
  const percent = Math.floor(Math.min(100, Math.max(0, reading.percent)) + 1e-9);
  return { done: percent, total: 100, unit: "percent" };
}

/**
 * The seconds left: the tool's own estimate when it gave one, else what the
 * rate and the remainder imply, else nothing.
 */
function secondsLeft(reading: JobProgressReading): number | undefined {
  if (finite(reading.leftSecs)) return reading.leftSecs;
  if (finite(reading.done) && finite(reading.total) && finite(reading.rate) && reading.rate > 0) {
    return Math.max(0, (reading.total - reading.done) / reading.rate);
  }
  return undefined;
}

/** `200 MB/s`: how fast it goes, which is all a bar has to say of what is in hand. */
function lineOf(reading: JobProgressReading): string {
  if (!finite(reading.rate) || reading.rate <= 0) return "";
  const unit = unitOf(reading);
  return unit === "byte" ? formatRate(reading.rate) : `${NUMBER.format(reading.rate)} ${unitWord(unit, reading.rate)}/s`;
}

/** The run a job's newest reading makes, first and last read at these times. */
export function jobRun(reading: JobProgressReading, firstAtMs: number, atMs: number): Run {
  const shape = narrowRunShape(reading.shape);
  const left = secondsLeft(reading);
  return {
    runId: "job",
    job: true,
    ...(shape !== undefined ? { shape } : {}),
    label: reading.name !== undefined && reading.name.length > 0 ? reading.name : "download",
    text: lineOf(reading),
    ...countedBy(reading),
    ...(left !== undefined ? { leftMs: left * 1000 } : {}),
    // It was there before anything the command reported.
    ord: -1,
    firstAtMs,
    reportAtMs: atMs,
  };
}
