/**
 * hunk-election — reconciling a persisted hunk election against a file's
 * current hunks.
 *
 * An election names hunks by content id, and content moves. The persisted set
 * is therefore a *claim* about a file, not a fact about it, and the row has to
 * resolve the two before it can render either the checkboxes or the badge.
 *
 * One exported function, called from both places, is what makes them unable to
 * disagree: the count in the badge is the count of the boxes, by construction.
 * It lives here rather than beside the component because the component module
 * imports its own CSS, and a pure-logic test should not have to load the
 * component graph to ask what an empty intersection means.
 *
 * The reconciliation is for **display only**. The controller keeps sending the
 * persisted election unreconciled, and the engine's typed drift refusal stays
 * the authority at land time — silently dropping ids on the way to a landing
 * would land something the user never elected.
 */

/**
 * What a file lands when the user has stated nothing.
 *
 * Whole-file, unless the server placed this session in particular hunks
 * ([P12]) — a file two sessions share is *theirs* in the parts they wrote, so
 * the honest default is this session's own regions rather than everything.
 * `own_hunks` arrives only for contended paths, so an uncontended file keeps
 * the whole-file default it always had.
 *
 * A default that does not intersect the file falls back to whole-file rather
 * than reading as stale: `stale` means the *user's* stated election drifted,
 * and there is no statement to have drifted here.
 *
 * Exported because the toggle has to know what the default means: what to
 * persist after a click depends on whether clearing the entry would render
 * as whole-file or as this narrower default ({@link electionToPersist}). The
 * controller's wire side sends the server's `own_hunks` directly when no
 * election is stated — the server minted them, so there is nothing to
 * reconcile there.
 */
export function defaultElection(
  ids: readonly string[],
  ownHunks?: readonly string[],
): HunkElectionDisplay {
  const own = ownHunks ?? [];
  if (own.length === 0) {
    return { elected: ids, partial: null, stale: false };
  }
  const current = new Set(ids);
  const elected = own.filter((id) => current.has(id));
  if (elected.length === 0 || elected.length === ids.length) {
    return { elected: ids, partial: null, stale: false };
  }
  return {
    elected,
    partial: { elected: elected.length, total: ids.length },
    stale: false,
  };
}

/**
 * What the toggle should persist after a click leaves `next` checked.
 *
 * Every box checked is whole-file landing, and clearing the entry (`null`)
 * usually says the same thing more simply. But `null` defers to
 * {@link defaultElection}, and on a contended path the default is this
 * session's own hunks — narrower than all-checked. Clearing there would make
 * checking the last box *revert* the election instead of completing it, so the
 * full list is persisted whenever the default and whole-file disagree.
 */
export function electionToPersist(
  ids: readonly string[],
  next: readonly string[],
  ownHunks?: readonly string[],
): readonly string[] | null {
  if (next.length !== ids.length) {
    return next;
  }
  return defaultElection(ids, ownHunks).partial === null ? null : next;
}

/**
 * What to persist so that a file lands whole, or `undefined` when it already
 * does.
 *
 * For a file whose hunks cannot be shown. It has no boxes to check, yet its
 * landing may be narrowed all the same, by an election made while it was
 * smaller or by this session's own hunks on a contended path, so the row
 * offers the one choice that is left.
 */
export function wholeFileElection(
  ids: readonly string[],
  persisted: readonly string[] | null,
  ownHunks?: readonly string[],
): readonly string[] | null | undefined {
  const display = reconcileHunkElection(ids, persisted, ownHunks);
  if (display.partial === null && !display.stale) return undefined;
  return electionToPersist(ids, ids, ownHunks);
}

/** What the row should render for one file's election. */
export interface HunkElectionDisplay {
  /** The ids whose boxes are checked. */
  elected: readonly string[];
  /** The `N of M hunks` badge's numbers, or `null` when the file lands whole. */
  partial: { elected: number; total: number } | null;
  /** Every elected id has drifted out of the file — nothing addressable is
   *  elected, and the landing will refuse until the user re-elects. */
  stale: boolean;
}

/**
 * Resolve a persisted election against the file's current hunk ids.
 *
 * `persisted === null` means the user has stated nothing, which defers to
 * {@link defaultElection} — whole-file, or this session's own hunks on a
 * contended path. Otherwise the election is intersected with `ids`, and a
 * partial intersection renders as that subset.
 *
 * An **empty** intersection is the interesting case. Every box renders checked,
 * because "nothing addressable is elected" has no other coherent rendering —
 * but `stale` says so, and the row's badge carries that instead of a count. A
 * checked-everywhere row with no other signal would be asserting a whole-file
 * landing the engine is about to refuse, which is the resting lie this rule
 * exists to prevent. Rewriting the empty intersection back to `null` was the
 * other candidate and was rejected: it discards the user's stated intent behind
 * their back, and a row is not a settle gesture.
 */
export function reconcileHunkElection(
  ids: readonly string[],
  persisted: readonly string[] | null,
  ownHunks?: readonly string[],
): HunkElectionDisplay {
  if (persisted === null) {
    return defaultElection(ids, ownHunks);
  }
  const current = new Set(ids);
  const elected = persisted.filter((id) => current.has(id));
  if (elected.length === 0) {
    // A file with no hunks at all (created, binary) is not drift — there was
    // never anything to elect, so it reads as whole-file rather than stale.
    if (ids.length === 0) {
      return { elected: ids, partial: null, stale: false };
    }
    return { elected: ids, partial: null, stale: true };
  }
  return {
    elected,
    partial:
      elected.length < ids.length
        ? { elected: elected.length, total: ids.length }
        : null,
    stale: false,
  };
}
