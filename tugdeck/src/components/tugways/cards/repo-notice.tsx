/**
 * `RepoNotice` — what the Changes and History shades say when there is no git
 * repository to show: either this machine has no git Tug can use
 * (`kind="no-git"`), or this directory is not a repository
 * (`kind="non-repo"`). Both are one `TugInlineAlert` with no icon: the title,
 * the detail as its message, the button in its action row, and a failed git
 * init's error as its description line. It is not a `TugStepRow`: a step row leads
 * with a status dot, and a notice has no status to show. Rendered in both
 * shades so the state reads identically on either route.
 *
 * **No git takes precedence over non-repo**, and that ordering is the point
 * rather than a detail: a machine with no git cannot `git init` anything, so
 * offering Initialize there would be a button that cannot work. A missing git
 * is the more fundamental fact, and it is stated first —
 * {@link shouldShowNoGitNotice} is decided ahead of the non-repo reading.
 *
 * - **no-git** sends the same `offer_host_tools` action ConfigureTug's git row
 *   sends. Tug ships no git of its own — git is GPLv2-only and Tug takes on no
 *   GPL obligations ([D171]) — so the offer points at Apple's Command Line
 *   Tools and the user installs them from Apple. This is also what makes the
 *   wizard's remembered **Skip** honest: the offer comes back where
 *   the need is real, so deferring it is a deferral rather than a dead end.
 * - **non-repo** owns the git-init round trip via {@link useChangesetGitInit}
 *   (keyed by `projectDir`): the button sends the CONTROL request; on success
 *   the server recomputes the aggregate and the project self-heals to a clean
 *   repo, dropping this affordance. An in-flight request disables the button;
 *   an error surfaces as the alert's description line, in the danger tone.
 *   Where projects live the offer is Choose Session instead: a repository made
 *   there would swallow the ones inside it, and the server refuses to make it.
 *   Nothing is offered until the folder has been looked at.
 *
 * Laws: [L02] the host-tools state, the folder and the git-init verb store
 * enter React through `useSyncExternalStore` (inside their hooks); [L03] the
 * fresh look is asked for in a layout effect; [L06] no appearance
 * state in React; [L20] composes `TugInlineAlert` and `TugPushButton`, which
 * keep their own tokens.
 *
 * @module components/tugways/cards/repo-notice
 */

import "./repo-notice.css";

import { useLayoutEffect, type ReactElement, type ReactNode } from "react";

import { dispatchCommand } from "@/command-dispatch";
import { TugInlineAlert } from "@/components/tugways/tug-inline-alert";
import { TugPushButton } from "@/components/tugways/tug-push-button";
import { TugStateLine } from "@/components/tugways/tug-state-line";
import { useCardId } from "@/components/tugways/use-card-state-preservation";
import { useChangesetGitInit } from "@/lib/changeset-verb-store";
import { getConnection } from "@/lib/connection-singleton";
import { folderStore, holdsProjects, useFolder, type FolderRepository } from "@/lib/folder-store";
import { hostToolsStore, useHostTools } from "@/lib/host-tools-store";
import { NON_REPO_NOTICE_COPY, noGitNoticeCopy, projectsFolderNoticeCopy } from "./repo-notice-copy";

/** Props for {@link RepoNotice}: which state, and what the non-repo kind needs. */
export type RepoNoticeProps =
  | { kind: "no-git" }
  | {
      kind: "non-repo";
      /** Repo-relative project directory to initialize. */
      projectDir: string;
      /** Gate the durable git-init verb while a turn runs (Changes shade only). */
      turnInProgress?: boolean;
    };

/** The shades' no-repository notice. */
export function RepoNotice(props: RepoNoticeProps): ReactElement {
  return props.kind === "no-git" ? (
    <NoGitNotice />
  ) : (
    <NonRepoNotice projectDir={props.projectDir} turnInProgress={props.turnInProgress ?? false} />
  );
}

function NoGitNotice(): ReactElement {
  const tools = useHostTools();
  const copy = noGitNoticeCopy(tools);
  const offer = (): void => {
    hostToolsStore.setOffering(true);
    getConnection()?.sendControlFrame("offer_host_tools");
  };
  return (
    <RepoNoticeAlert
      kind="no-git"
      title={copy.title}
      detail={copy.detail}
      trailing={
        copy.action !== undefined ? (
          <TugPushButton
            size="sm"
            emphasis="filled"
            role="action"
            onClick={offer}
            data-testid="tug-no-git-notice-install"
          >
            {copy.action}
          </TugPushButton>
        ) : null
      }
    />
  );
}

function NonRepoNotice({
  projectDir,
  turnInProgress,
}: {
  projectDir: string;
  turnInProgress: boolean;
}): ReactElement {
  const { phase, error, init } = useChangesetGitInit(projectDir);
  const folder = useFolder(projectDir);
  const refused = phase === "error";
  // Repositories come and go on disk with nothing to say so: look again each
  // time the notice opens, and when Initialize is refused, since a folder that
  // came to hold projects meanwhile is a reason to refuse it. A first look,
  // still on its way, is new enough.
  useLayoutEffect(() => {
    if (folderStore.read(projectDir) !== undefined) void folderStore.refresh(projectDir);
  }, [projectDir, refused]);
  if (folder === undefined) {
    return <TugStateLine layout="fill" kind="busy">Looking at this folder…</TugStateLine>;
  }
  if (folder !== null && holdsProjects(folder)) {
    return <ProjectsFolderNotice repositories={folder.repositories} />;
  }
  return (
    <RepoNoticeAlert
      kind="non-repo"
      title={NON_REPO_NOTICE_COPY.title}
      detail={NON_REPO_NOTICE_COPY.detail}
      trailing={
        <TugPushButton
          size="sm"
          emphasis="filled"
          role="action"
          onClick={init}
          disabled={phase === "pending" || turnInProgress}
          title={turnInProgress ? NON_REPO_NOTICE_COPY.turnGateHint : undefined}
          data-testid="tug-non-repo-notice-init"
        >
          {NON_REPO_NOTICE_COPY.action}
        </TugPushButton>
      }
      error={phase === "error" ? error : null}
    />
  );
}

/** The folder projects live in: the way to one of them, by the ⌘N door. */
function ProjectsFolderNotice({
  repositories,
}: {
  repositories: readonly FolderRepository[];
}): ReactElement {
  const originCardId = useCardId();
  const copy = projectsFolderNoticeCopy({ repositories });
  return (
    <RepoNoticeAlert
      kind="projects-folder"
      title={copy.title}
      detail={copy.detail}
      trailing={
        <TugPushButton
          size="sm"
          emphasis="filled"
          role="action"
          onClick={() =>
            dispatchCommand("show-card", {
              component: "session",
              ...(originCardId !== null ? { originCardId } : {}),
            })
          }
          data-testid="tug-projects-folder-notice-choose"
        >
          {copy.action}
        </TugPushButton>
      }
    />
  );
}

/** The alert every reading stands on. */
function RepoNoticeAlert({
  kind,
  title,
  detail,
  trailing,
  error = null,
}: {
  kind: RepoNoticeProps["kind"] | "projects-folder";
  title: string;
  detail: string;
  trailing: ReactNode;
  error?: string | null;
}): ReactElement {
  return (
    <TugInlineAlert
      className="repo-notice"
      data-kind={kind}
      data-testid={`tug-${kind}-notice`}
      icon={null}
      title={title}
      message={detail}
      description={error ?? undefined}
      tone={error !== null ? "danger" : "muted"}
      live={error !== null ? "alert" : "status"}
      trailing={trailing ?? undefined}
    />
  );
}

/**
 * Whether the shades should show the no-git notice instead of anything else
 * they would otherwise render. False until the probe has answered: a shade
 * that flashed "no git" during the round trip would be wrong on every machine
 * that has one, which is nearly all of them.
 */
export function shouldShowNoGitNotice(tools: {
  probed: boolean;
  usable: boolean;
}): boolean {
  return tools.probed && !tools.usable;
}
