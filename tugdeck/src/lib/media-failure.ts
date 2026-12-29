/**
 * media-failure.ts — why a preview well has nothing to show, in words.
 *
 * A picture or a video that will not load leaves its well empty, and an empty
 * well with no words reads as the app having broken. So once a load has
 * failed for good (its one retry spent), the well asks the blob route what it
 * answers for the file and names the reason: the file is gone (the route's
 * `404`), or it is there and still could not be shown.
 *
 * The ask is a `HEAD`, so it costs a header exchange and never a second copy
 * of the bytes, and it is made once, caused by the failure itself.
 *
 * @module lib/media-failure
 */

/** Why the well is empty: the file is gone, or it could not be shown. */
export type MediaFailure = "missing" | "unreadable";

/** What a blob route status says about a failed load. `null` is no answer at all. */
export function mediaFailureOf(status: number | null): MediaFailure {
  return status === 404 || status === 410 ? "missing" : "unreadable";
}

/** The line the well shows for `failure` over a file of `kind`. */
export function mediaFailureText(failure: MediaFailure, kind: "image" | "video" | "pdf"): string {
  if (failure === "missing") return "This file is no longer on disk.";
  if (kind === "pdf") return "This PDF couldn’t be opened.";
  return kind === "video" ? "This video couldn’t be played." : "This image couldn’t be loaded.";
}

/** Ask the blob route at `url` why a load failed. Never rejects. */
export async function probeMediaFailure(url: string): Promise<MediaFailure> {
  try {
    const response = await fetch(url, { method: "HEAD" });
    return response.ok ? "unreadable" : mediaFailureOf(response.status);
  } catch {
    return mediaFailureOf(null);
  }
}
