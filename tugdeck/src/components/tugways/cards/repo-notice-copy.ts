/**
 * repo-notice-copy — pure copy for both kinds of {@link RepoNotice}, split out
 * from the CSS-bearing `.tsx` so the wording is unit-testable ([D106], the
 * same split `configure-tug-copy` uses).
 *
 * @module components/tugways/cards/repo-notice-copy
 */

import { COMMAND_LINE_TOOLS_SIZE } from "@/components/chrome/configure-tug-copy";

// Both surfaces that offer the Command Line Tools say the size out loud
// ([D171]), and it is one number rather than two: a second declaration here
// would be a string that has to agree with the wizard's row and nothing to
// make it. Re-exported so this module is still the whole of the notice's copy
// for its reader and its tests.
export { COMMAND_LINE_TOOLS_SIZE };

export interface RepoNoticeCopy {
  title: string;
  detail: string;
  /** The button's label, or `undefined` when there is no button to press. */
  action?: string;
}

/**
 * What the shades say on a machine whose git Tug cannot use.
 *
 * This is the same offer ConfigureTug's row makes, in the place the need is
 * actually felt — which is what makes a remembered skip in the wizard honest
 * rather than a dead end. Four readings:
 *
 *   - **installing** — the offer is in flight, so the block waits with Apple's
 *     installer rather than inviting a second press.
 *   - **failed** — the offer could not run, and the block offers a retry.
 *   - **too old** — a git that answered but is below the floor. Apple's git is
 *     fixed by the same install; a third-party git the user manages themselves
 *     is not, so that reading names the path and offers no button, because
 *     installing Apple's tools would leave the older git first on `PATH`.
 *   - **absent** — no git at all, and the offer proper.
 */
export function noGitNoticeCopy(tools: {
  gitVersion: string | null;
  gitPath: string | null;
  developerDir: string | null;
  gitFloor: string | null;
  offering: boolean;
  offerError: string | null;
}): RepoNoticeCopy {
  const floor = tools.gitFloor ?? "2.23";

  if (tools.offering) {
    return {
      title: "Installing git…",
      detail: `Apple's installer is running — ${COMMAND_LINE_TOOLS_SIZE} to download`,
    };
  }

  if (tools.offerError !== null) {
    return {
      title: "Couldn't start the git install.",
      detail: tools.offerError,
      action: "Retry",
    };
  }

  if (tools.gitVersion !== null) {
    // `developerDir` is set only when the probe had to ask about it, which is
    // exactly the case where the git in question is Apple's.
    const applesGit = tools.developerDir !== null;
    return {
      title: `git ${tools.gitVersion} is too old.`,
      detail: applesGit
        ? `Requires git ${floor} or newer — Apple's Command Line Tools carry it, ${COMMAND_LINE_TOOLS_SIZE}`
        : `Requires git ${floor} or newer — update the git at ${tools.gitPath ?? "an unknown path"}`,
      ...(applesGit ? { action: "Install" } : {}),
    };
  }

  return {
    title: "git isn't installed.",
    detail: `Tracking changes and making commits needs git — Apple's Command Line Tools carry it, ${COMMAND_LINE_TOOLS_SIZE}`,
    action: "Install",
  };
}

/**
 * What the shades say in a directory that is not a git repository yet: the
 * offer to make it one. The button's hint while a turn runs says why it is
 * unavailable — initializing is a durable verb, and it waits for the turn to
 * end, the same gate the Changes shade kept after its commit and join verbs
 * moved to the composer.
 */
export const NON_REPO_NOTICE_COPY: Readonly<RepoNoticeCopy & { action: string; turnGateHint: string }> = {
  title: "Not a git repository.",
  detail: "Initialize a new repository in this directory",
  action: "Initialize",
  turnGateHint: "Unavailable while a turn is running",
};

/**
 * What the shades say in the folder projects live in, which is not a
 * repository and must not be made one: a repository there would swallow the
 * ones inside it. Both readings offer Choose Session, which lists what the
 * folder holds and can make a new project in it.
 */
export function projectsFolderNoticeCopy(folder: {
  repositories: readonly unknown[];
}): RepoNoticeCopy & { action: string } {
  const action = "Choose Session";
  return folder.repositories.length > 0
    ? { title: "This folder holds repositories.", detail: "Choose one of them to work in", action }
    : { title: "This folder is for projects.", detail: "There are none in it yet", action };
}
