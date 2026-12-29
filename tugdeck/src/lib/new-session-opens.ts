/**
 * new-session-opens.ts — what a new session opens with: Choose Session, or
 * straight in the project last worked in.
 *
 * The answer is a tugbank String. Setup writes `last` only when the user's
 * folder holds several projects, so whoever opens a session reads this one
 * setting and never asks about the folder. Anything else stored, or nothing,
 * is `ask`.
 *
 * **Laws:** [L02] the answer enters React through `useTugbankValue`, a
 * `useSyncExternalStore` read.
 *
 * @module lib/new-session-opens
 */

import { seedPathFrom } from "@/lib/session-picker-seed";
import type { TaggedValue } from "./tugbank-client";
import { getTugbankClient } from "./tugbank-singleton";
import { useTugbankValue } from "./use-tugbank-value";

/** `ask` shows Choose Session; `last` opens in the project last worked in. */
export type NewSessionOpens = "ask" | "last";

export const NEW_SESSION_OPENS_DOMAIN = "dev.tugapp.app";
export const NEW_SESSION_OPENS_KEY = "new-session-opens";

/** Read a stored answer; anything but `last` is `ask`. */
export function parseNewSessionOpens(entry: TaggedValue | undefined): NewSessionOpens {
  return entry?.kind === "string" && entry.value === "last" ? "last" : "ask";
}

/**
 * The project a new session opens in without asking, or `""` to show Choose
 * Session. The workspace's frontmost project leads, then the most recent: the
 * recents are shared by every workspace, so alone they could open a session in
 * another workspace's project.
 */
export function newSessionProject(
  opens: NewSessionOpens,
  workspaceDirs: readonly string[],
  recents: readonly string[],
): string {
  return opens === "last" ? seedPathFrom(workspaceDirs, recents, "", "", undefined) : "";
}

/** The stored answer, read outside a render. */
export function readNewSessionOpens(): NewSessionOpens {
  return parseNewSessionOpens(
    getTugbankClient()?.get(NEW_SESSION_OPENS_DOMAIN, NEW_SESSION_OPENS_KEY),
  );
}

/** Persist the answer: an optimistic cache write and a PUT. */
export function writeNewSessionOpens(opens: NewSessionOpens): void {
  const value: TaggedValue = { kind: "string", value: opens };
  getTugbankClient()?.put(NEW_SESSION_OPENS_DOMAIN, NEW_SESSION_OPENS_KEY, value, "new-session-opens");
}

/** React read of the stored answer. */
export function useNewSessionOpens(): NewSessionOpens {
  return useTugbankValue<NewSessionOpens>(
    NEW_SESSION_OPENS_DOMAIN,
    NEW_SESSION_OPENS_KEY,
    parseNewSessionOpens,
    "ask",
  );
}
