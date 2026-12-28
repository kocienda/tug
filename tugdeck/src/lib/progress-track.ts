/**
 * What a progress track shows, whatever kind of work it stands for — pure, so
 * a reading of a run can be made and tested without the component that draws
 * it (`tug-progress-figure.tsx`).
 *
 * A {@link TugProgressTrack} is the shape of the work and how much of it is
 * done. {@link progressTrackMarks} turns one into the marks drawn on one line
 * of one height.
 *
 * @module lib/progress-track
 */

/** Past this many items, or a wait's tries, a track draws no mark for each. */
export const PROGRESS_CELLS_UP_TO = 64;

/** `unreported` is an item its run ended without hearing from. */
export type TugProgressItemStatus =
  | "pending"
  | "running"
  | "pass"
  | "fail"
  | "stalled"
  | "skipped"
  | "unreported";

export interface TugProgressStage {
  name: string;
  /** Its share of the track beside the other stages': the time it is expected to take. */
  weight: number;
  status: TugProgressItemStatus;
  /** How much of it is done, 0…1. A landed stage is whole and any other is empty unless this says. */
  fill?: number;
}

/** Items one by one, or only how many of them landed each way. */
export type TugProgressItemsTrack =
  | { kind: "items"; items: readonly TugProgressItemStatus[] }
  | { kind: "items"; total: number; passed: number; failed: number };

/** One counter of a nested run. */
export interface TugProgressLevel {
  name: string;
  /** What this counter is on, in words. */
  description: string;
  track: TugProgressItemsTrack;
}

/** A track that is one line. */
export type TugProgressSingleTrack =
  | TugProgressItemsTrack
  | { kind: "stages"; stages: readonly TugProgressStage[] }
  | { kind: "amount"; fill: number }
  | {
      kind: "wait";
      /** The time spent of the time allowed, 0…1. */
      fill: number;
      /** When each try was made, 0…1 of the time allowed. */
      tries?: readonly number[];
    }
  | { kind: "open" };

export type TugProgressTrack =
  | TugProgressSingleTrack
  | {
      kind: "levels";
      /** The whole run, 0…1, which is all a single line has room for. */
      fill: number;
      levels: readonly TugProgressLevel[];
    };

export type ProgressMark =
  /** An item, or in a band a run of neighbours of one status, `grow` items wide. */
  | { part: "cell"; status: TugProgressItemStatus; grow: number }
  | { part: "stage"; name: string; status: TugProgressItemStatus; grow: number; fill: number }
  | { part: "fill"; fill: number }
  | { part: "try"; at: number };

/** A share of a track: never past either end, and nothing where it is not a number. */
function share(fraction: number): number {
  return Number.isFinite(fraction) ? Math.min(1, Math.max(0, fraction)) : 0;
}

/** Whether the items are drawn as one band rather than a cell each. */
export function isProgressBand(track: TugProgressTrack): boolean {
  return track.kind === "items" && !("items" in track && track.items.length <= PROGRESS_CELLS_UP_TO);
}

/** The one line that stands for a whole run: a nested one is the amount done. */
export function overallProgressTrack(track: TugProgressTrack): TugProgressSingleTrack {
  return track.kind === "levels" ? { kind: "amount", fill: track.fill } : track;
}

function itemMarks(track: TugProgressItemsTrack): ProgressMark[] {
  if (!("items" in track)) {
    const tally: [TugProgressItemStatus, number][] = [
      ["pass", track.passed],
      ["fail", track.failed],
      ["pending", track.total - track.passed - track.failed],
    ];
    return tally.flatMap(([status, grow]) => (grow > 0 ? [{ part: "cell", status, grow }] : []));
  }
  if (!isProgressBand(track)) return track.items.map((status) => ({ part: "cell", status, grow: 1 }));
  // Neighbours of one status are merged, which keeps each red where it fell.
  const band: Extract<ProgressMark, { part: "cell" }>[] = [];
  for (const status of track.items) {
    const last = band[band.length - 1];
    if (last?.status === status) last.grow += 1;
    else band.push({ part: "cell", status, grow: 1 });
  }
  return band;
}

/** The marks of one line, first to last. An `open` track has none: nothing says how far it is. */
export function progressTrackMarks(track: TugProgressSingleTrack): ProgressMark[] {
  switch (track.kind) {
    case "items":
      return itemMarks(track);
    case "stages":
      return track.stages.map(({ name, weight, status, fill }) => {
        const landed = status === "pass" || status === "fail" || status === "stalled";
        return { part: "stage", name, status, grow: Math.max(0, weight), fill: share(fill ?? (landed ? 1 : 0)) };
      });
    case "amount":
      return [{ part: "fill", fill: share(track.fill) }];
    case "wait": {
      const tries = track.tries ?? [];
      return [
        { part: "fill", fill: share(track.fill) },
        ...(tries.length <= PROGRESS_CELLS_UP_TO
          ? tries.map((at): ProgressMark => ({ part: "try", at: share(at) }))
          : []),
      ];
    }
    case "open":
      return [];
  }
}
