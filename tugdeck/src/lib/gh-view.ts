/**
 * gh-view — what the host's `gh` can do and what fixes it when it cannot, as
 * tugcast tells it (`GhView` in tugcast's `feeds/gh_setup.rs`). Lookout's
 * snapshot and Configure Tug's `gh_result` both carry one, so the two surfaces
 * show the same command.
 *
 * @module lib/gh-view
 */

/** What the host's `gh` can do, as tugcast's probe found it. */
export type GhStateName = "missing" | "signedOut" | "signedIn" | "unknown";

export interface GhView {
  state: GhStateName;
  /** Where `gh` is; absent when it is missing. */
  path: string | null;
  /** The signed-in account, when `gh` named one. */
  account: string | null;
  /** `gh`'s own words when it is signed out or did not say. */
  detail: string | null;
  /** The command that fixes this state, run in a terminal. */
  offer: string | null;
  /** GitHub's install page, when `gh` is missing and there is no command. */
  download: string | null;
}

const GH_STATES: ReadonlySet<string> = new Set(["missing", "signedOut", "signedIn", "unknown"]);

const text = (v: unknown): string | null => (typeof v === "string" ? v : null);

/** Read one off the wire, or `null` when it is not one. */
export function parseGhView(value: unknown): GhView | null {
  if (typeof value !== "object" || value === null) return null;
  const v = value as Record<string, unknown>;
  if (typeof v.state !== "string" || !GH_STATES.has(v.state)) return null;
  return {
    state: v.state as GhStateName,
    path: text(v.path),
    account: text(v.account),
    detail: text(v.detail),
    offer: text(v.offer),
    download: text(v.download),
  };
}
