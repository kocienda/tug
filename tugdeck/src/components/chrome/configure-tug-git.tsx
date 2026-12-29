/**
 * configure-tug-git — Configure Tug's git section. Tug shells out to `git`
 * everywhere and ships none of its own, so git is required: a machine with no
 * usable one is offered Apple's Command Line Tools, at the size they are.
 *
 * What it shows is `hostToolsStore`'s reading. The probe order behind it is
 * load-bearing and must not be collapsed into a bare `git --version`: see
 * [D171] and `tugcore::host_tools`.
 *
 * Laws: [L02] the store through `useSyncExternalStore`; [L11] every press here
 * is private to its section; [L33] the wait for the probe has an end.
 *
 * @module components/chrome/configure-tug-git
 */

import type { ReactElement } from "react";
import { GitBranch } from "lucide-react";

import { getConnection } from "@/lib/connection-singleton";
import { hostToolsStore, useHostTools } from "@/lib/host-tools-store";
import { hostToolsCopy, unansweredCopy } from "./configure-tug-copy";
import { Fact, SetupSection, useOverdue, Verb } from "./configure-tug-fact";
import { gitStanding, type Standing } from "./configure-tug-sections";

export interface GitSectionModel {
  standing: Standing;
  /** There is a button here that Tug is waiting on. */
  wants: boolean;
  /** git was looked for, and there is none Tug can use. */
  missing: boolean;
  overdue: boolean;
  recheck: () => void;
}

export function useGitSection(): GitSectionModel {
  const tools = useHostTools();
  const { overdue, askedAgain } = useOverdue(!tools.probed);
  const standing = gitStanding(tools, overdue);
  return {
    standing,
    wants: standing.state === "needs",
    missing: tools.probed && !tools.usable,
    overdue,
    recheck: () => {
      askedAgain();
      getConnection()?.sendControlFrame("check_host_tools");
    },
  };
}

/**
 * Ask macOS to install the Command Line Tools. The offer's own result only
 * says Apple's panel came up; the probe that follows, and the one the /Library
 * watch fires when the download finishes, is what settles the section.
 */
function offerGit(): void {
  hostToolsStore.setOffering(true);
  getConnection()?.sendControlFrame("offer_host_tools");
}

export function GitSection({ section, home }: { section: GitSectionModel; home: boolean }): ReactElement {
  const { standing, overdue } = section;
  const { detail, working, cta, recheck } = hostToolsCopy(useHostTools());
  return (
    <SetupSection
      standing={standing}
      icon={<GitBranch />}
      title="git"
      description={
        overdue
          ? unansweredCopy("git")
          : standing.looking
            ? "Tug is looking for git…"
            : "How Tug shows, saves and undoes changes."
      }
      footer={
        overdue ? (
          <Verb label="Recheck" onPress={section.recheck} main home={home} testId="git-ask-again" />
        ) : undefined
      }
    >
      {overdue || standing.looking ? undefined : (
        <Fact
          id="git-version"
          name="Version"
          detail={detail}
          // A barber pole while Apple's installer runs, and no Pause beside it
          // ([B15]): Tug owns neither the bytes nor the process, so it has no
          // number to draw and nothing to stop.
          bar={working ? "running" : cta !== undefined ? "room" : undefined}
          verbs={
            cta !== undefined ? (
              <Verb label={cta} onPress={offerGit} main home={home} testId="host-tools-cta" />
            ) : recheck ? (
              <Verb label="Recheck" onPress={section.recheck} home={home} testId="host-tools-secondary" />
            ) : undefined
          }
        />
      )}
    </SetupSection>
  );
}
