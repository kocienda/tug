/**
 * What a background job's progress line says, as the job's block draws it.
 *
 * tugcast follows a running background Bash job's output and sends the
 * newest progress line it finds there — tqdm's, curl's — parsed into a
 * {@link JobProgressReading}. This module turns one reading into the two
 * things the block's band shows: how full the bar is, and the line beside
 * it (`vae.safetensors · 408.0 MB of 1.0 GB · 200.0 MB/s · a few seconds
 * left`). Pure, so the shape of the line is tested without a block.
 *
 * Bytes read the way every other transfer on the deck reads them, through
 * `transfer-rate`'s formatters. A count of anything else reads as the
 * tool counted it, with its unit.
 */

import type { JobProgressReading } from "@tugproto/outbound-decoders";

import { formatBytes, formatRemaining } from "./transfer-rate";

export type { JobProgressReading };

function finite(v: number | undefined): v is number {
  return typeof v === "number" && Number.isFinite(v);
}

/** Narrow an untyped reading off the progress patch; `null` if it is not one. */
export function narrowJobProgressReading(raw: unknown): JobProgressReading | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.format !== "string") return null;
  return raw as JobProgressReading;
}

/**
 * How full the bar is, 0…1, or `null` when the line gives no total to
 * measure against: tqdm counting with no total has no percent, and its bar is
 * the indeterminate one rather than a made-up zero.
 */
export function jobProgressFraction(reading: JobProgressReading): number | null {
  if (finite(reading.percent)) return clamp01(reading.percent / 100);
  if (finite(reading.done) && finite(reading.total) && reading.total > 0) {
    return clamp01(reading.done / reading.total);
  }
  return null;
}

function clamp01(v: number): number {
  return Math.min(1, Math.max(0, v));
}

function isBytes(reading: JobProgressReading): boolean {
  return reading.unit === "B";
}

/** A count in the reading's unit: bytes as bytes, anything else as counted. */
function amount(value: number, reading: JobProgressReading): string {
  if (isBytes(reading)) return formatBytes(value);
  const shown = Number.isInteger(value) ? String(value) : value.toFixed(1);
  return reading.unit === undefined ? shown : `${shown} ${reading.unit}`;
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

/**
 * The band's line. Each term joins only when the reading has it, so a line
 * grows as the tool says more: the name, how much of how much, the rate, the
 * time left. With nothing but a percent it is the percent.
 */
export function jobProgressLine(reading: JobProgressReading): string {
  const parts: string[] = [];
  if (reading.name !== undefined && reading.name !== "") parts.push(reading.name);
  if (finite(reading.done)) {
    parts.push(
      finite(reading.total)
        ? `${amount(reading.done, reading)} of ${amount(reading.total, reading)}`
        : amount(reading.done, reading),
    );
  } else if (finite(reading.percent)) {
    parts.push(`${Math.round(reading.percent)}%`);
  }
  if (finite(reading.rate) && reading.rate > 0) parts.push(`${amount(reading.rate, reading)}/s`);
  const left = secondsLeft(reading);
  if (left !== undefined) {
    const said = formatRemaining(left);
    if (said !== "") parts.push(said);
  }
  return parts.join(" · ");
}
