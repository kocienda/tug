/**
 * configure-tug-host — Configure Tug's GitHub and GitLab sections. Lookout is
 * the one card that needs a code host, so both are optional: not in use, a
 * section says what Tug found and has one button; in use, it shows the host's
 * CLI and who is logged in to it.
 *
 * Each line shows the one command tugcast chose for this Mac with Copy and
 * Recheck; Tug runs neither. A CLI that is missing with no command to show
 * offers the host's own install page.
 *
 * A host is asked about as the panel comes up, when a lost connection comes
 * back under it, and on Recheck, never on a timer. GitHub is asked its
 * newest version only while the section is on show and the command needs it.
 *
 * Laws: [L02] the stores through `useSyncExternalStore`; [L11] every press
 * here is private to its section; [L20], [L43] composes `SetupCommand`.
 *
 * @module components/chrome/configure-tug-host
 */

import { useCallback, useEffect, type ReactElement } from "react";
import { GitMerge, GitPullRequest } from "lucide-react";

import { getConnection } from "@/lib/connection-singleton";
import { ghSetupStore, ghVersionWanted, useGhSetup } from "@/lib/gh-setup-store";
import { glabSetupStore, useGlabSetup } from "@/lib/glab-setup-store";
import { openUrlInOS } from "@/lib/os-open";
import { toolInUse, useToolAnswer, writeToolAnswer } from "@/lib/tool-use";
import {
  HOST_WORDS,
  hostAbout,
  hostAccountCopy,
  hostFound,
  hostVersionCopy,
  unansweredCopy,
  type HostCli,
  type HostFactCopy,
} from "./configure-tug-copy";
import { Fact, FactCommand, OptionalFooter, SetupSection, useOverdue, Verb } from "./configure-tug-fact";
import { hostReady, optionalStanding, type Standing } from "./configure-tug-sections";

export interface HostSectionModel {
  id: "github" | "gitlab";
  standing: Standing;
  ready: boolean | null;
  overdue: boolean;
  cli: HostCli;
  recheck: () => void;
}

interface HostAsk {
  /** The panel is up and connected. */
  asking: boolean;
  setupSeen: boolean;
}

function useHostSection(
  id: "github" | "gitlab",
  cli: HostCli,
  look: () => void,
  { asking, setupSeen }: HostAsk,
): HostSectionModel {
  const answer = useToolAnswer(id);
  useEffect(() => {
    if (asking) look();
  }, [asking, look]);
  const unanswered = cli.cli === null;
  const { overdue, askedAgain } = useOverdue(asking && unanswered);
  const ready = hostReady(cli.cli);
  return {
    id,
    standing: optionalStanding(id, {
      inUse: toolInUse(answer, setupSeen, ready),
      ready,
      looking: unanswered && !overdue,
    }),
    ready,
    overdue,
    cli,
    recheck: () => {
      askedAgain();
      look();
    },
  };
}

export function useGithubSection(ask: HostAsk): HostSectionModel {
  const { gh, version, checking } = useGhSetup();
  const look = useCallback(() => ghSetupStore.requestCheck(getConnection(), false), []);
  return useHostSection("github", { cli: gh, version, checking }, look, ask);
}

export function useGitlabSection(ask: HostAsk): HostSectionModel {
  const { glab, version, checking } = useGlabSetup();
  const look = useCallback(() => glabSetupStore.requestCheck(getConnection()), []);
  return useHostSection("gitlab", { cli: glab, version, checking }, look, ask);
}

/**
 * Ask GitHub its newest version when the install command on show is waiting on
 * it. The answer, whichever it is, settles the want.
 */
export function useGithubVersion(onShow: boolean): void {
  const wanted = ghVersionWanted(useGhSetup()) && onShow;
  useEffect(() => {
    if (wanted) ghSetupStore.requestCheck(getConnection(), true);
  }, [wanted]);
}

function HostFact({
  id,
  name,
  copy,
  onRecheck,
}: {
  id: string;
  name: string;
  copy: HostFactCopy;
  onRecheck: () => void;
}): ReactElement {
  const { detail, command, download, recheck } = copy;
  const again = <Verb label="Recheck" onPress={onRecheck} testId={`${id}-recheck`} />;
  return (
    <Fact
      id={id}
      name={name}
      detail={detail}
      verbs={
        download !== undefined ? (
          <>
            {again}
            <Verb label="Download" main onPress={() => openUrlInOS(download)} testId={`${id}-cta`} />
          </>
        ) : recheck === true ? (
          again
        ) : undefined
      }
    >
      {command !== undefined ? (
        <FactCommand command={command} testId={id} onRecheck={onRecheck} />
      ) : undefined}
    </Fact>
  );
}

export function HostSection({ section }: { section: HostSectionModel }): ReactElement {
  const { id, standing, overdue, cli } = section;
  const words = HOST_WORDS[id];
  const off = standing.state === "off";
  const account = hostAccountCopy(cli);
  return (
    <SetupSection
      standing={standing}
      icon={id === "github" ? <GitPullRequest /> : <GitMerge />}
      title={`Use ${words.name}?`}
      description={
        overdue ? unansweredCopy(`the ${words.name} CLI`) : off ? hostFound(words, cli) : hostAbout(words)
      }
      footer={
        <OptionalFooter
          standing={standing}
          ready={section.ready === true}
          overdue={overdue}
          onUse={(inUse) => writeToolAnswer(id, inUse)}
          onRecheck={section.recheck}
        />
      }
    >
      {off || overdue ? undefined : (
        <>
          <HostFact
            id={`${id}-cli`}
            name={`${words.name} CLI`}
            copy={hostVersionCopy(cli)}
            onRecheck={section.recheck}
          />
          {account !== null ? (
            <HostFact id={`${id}-account`} name="Account" copy={account} onRecheck={section.recheck} />
          ) : null}
        </>
      )}
    </SetupSection>
  );
}
