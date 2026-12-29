/**
 * ConfigureTug — the app-modal panel where Tug is set up, drawn on
 * `TugModalPanel`: three groups that fold (AI; Projects; git and code hosts),
 * each holding framed sections. Mounted once at the deck root; while it is up
 * nothing behind it is reachable. [D106]
 *
 * **What is required and what is not.** Claude Code, the projects folder and
 * git are what Tug cannot run without. OpenAI Codex, GitHub and GitLab are the
 * user's to add: nothing is assumed from what is installed, and each keeps one
 * stored answer (`tool-use`).
 *
 * **What opens by itself is what Tug cannot run without.** The panel comes up
 * on the group of the first requirement that is unmet, or on the first group
 * when none is, and meeting a requirement opens the group of the next. A
 * folded group still says where each of its sections stands. Folding is the
 * accordion's alone, and every answer in a section is a button.
 *
 * **The claim and the wait.** Setup that is not done claims the app: the panel
 * raises itself and cannot be left. That stands only on what Tug knows is
 * missing and the user can put right now, so with no network the claim lets
 * go. Start, on a first run, and Done, later, wait on all three requirements.
 * A panel whose claim has been met stays up until the user leaves it.
 *
 * **Ways in.** The panel raises itself, or the user asks for it: Tug ▸
 * Configure Tug…, through `ConfigureTugRequest`, which stops any live turns
 * first; buttons that name the group they are about; and Log Out…, which opens
 * the AI group and stops nothing (`logout-store`).
 *
 * **Logging out is asked in its section.** Its button row becomes the question,
 * one at a time across the panel, and Escape answers Cancel before it closes
 * anything. While Claude Code's logout runs the panel cannot be left.
 *
 * The rules are pure functions in `configure-tug-sections.ts`, the words are in
 * `configure-tug-copy.ts`, and each section is a file of its own. A group that
 * is folded is unmounted, so every section's wait, probe and pick is a hook
 * called here, and a section's view holds nothing that must outlive a fold.
 *
 * Transport down mid-setup replaces the groups with a calm "Reconnecting…". It
 * is no part of whether the panel is open, so a blip never raises setup over an
 * app that is set up. While the version gate is open the panel steps aside, so
 * the two app-modals never stack.
 *
 * Laws: [L02]/[L24] every fact is read from its store, and what is open and
 * what is picked are the panel's own; [L11] folds and picks arrive through the
 * responder chain; [L14] the panel owns its exit; [L33] no hold here is without
 * an end.
 *
 * @module components/chrome/configure-tug
 */

import "./configure-tug.css";

import { useId, useState, type ReactElement, type ReactNode } from "react";
import { Rocket } from "lucide-react";

import { usePublishAppModalOpen } from "@/lib/app-modal-store";
import { useAuth } from "@/lib/auth-store";
import {
  closeConfigureTugOnDemand,
  useConfigureTugOnDemand,
  type SetupGroup,
} from "@/lib/configure-tug-request-store";
import { useGateDeck, useWorkCardCount } from "@/lib/gate-deck";
import { deriveConfigureTugOpen, useVersionGateOpen } from "@/lib/macos-support";
import { useNetworkPath } from "@/lib/network-path-store";
import type { NewSessionOpens } from "@/lib/new-session-opens";
import { answerOnLeavingSetup, readToolAnswer, writeToolAnswer } from "@/lib/tool-use";
import { useAppTransportState } from "@/lib/transport-state-store";
import { getTugbankClient } from "@/lib/tugbank-singleton";
import { useLiveTurns } from "@/lib/live-turns-store";
import { useOpenaiAuth } from "@/lib/openai-auth-store";
import { getConnection } from "@/lib/connection-singleton";
import { putSetupSeen, readSetupSeen, readSetupSuppressed } from "@/settings-api";
import { TugAccordion } from "../tugways/tug-accordion";
import { TugModalPanel, TugModalPanelFooter } from "../tugways/tug-modal-panel";
import { TugProgressIndicator } from "../tugways/tug-progress-indicator";
import { TugPushButton } from "../tugways/tug-push-button";
import { TugSectionGroup } from "../tugways/tug-section-group";
import { useResponderForm, type TugResponderFormBindings } from "../tugways/use-responder-form";
import { ClaudeSection, useClaudeSection } from "./configure-tug-claude";
import { CodexSection, useCodexSection } from "./configure-tug-codex";
import { Body, CONFIGURE_FOCUS_GROUP, Secondary, StandingBadge } from "./configure-tug-fact";
import { GitSection, useGitSection } from "./configure-tug-git";
import {
  HostSection,
  useGithubSection,
  useGithubVersion,
  useGitlabSection,
} from "./configure-tug-host";
import { ProjectsSection, useProjectsSection } from "./configure-tug-projects";
import {
  claudeLogoutView,
  codexLogoutView,
  GROUPS,
  NO_VISIT,
  openingFolded,
  raisedBy,
  returnHome,
  SECTIONS,
  setupClaim,
  stillNeeded,
  stillNeededLine,
  visitAfter,
  type LogoutId,
  type Raised,
} from "./configure-tug-sections";
import { useClaudeLogout } from "./use-claude-logout";

/**
 * The part of the panel that scrolls, which hears its folds and its picks. It
 * is a component so that it registers from inside the panel: an Escape it does
 * not answer then reaches the panel's own Cancel.
 */
function SetupForm({
  bindings,
  children,
}: {
  bindings: TugResponderFormBindings;
  children: ReactNode;
}): ReactElement {
  const { ResponderScope, responderRef } = useResponderForm(bindings);
  return (
    <ResponderScope>
      <div className="configure-tug-body" ref={responderRef as (el: HTMLDivElement | null) => void}>
        {children}
      </div>
    </ResponderScope>
  );
}

export function ConfigureTug(): ReactElement {
  const auth = useAuth();
  const { loggedIn, loggingOut, reason } = auth;
  const openai = useOpenaiAuth();
  const working = useLiveTurns().count;
  const { status: pathStatus } = useNetworkPath();
  const online = useAppTransportState() === "online";
  const deck = useGateDeck();
  // The rail stands at its pin on any deck, so it is not counted: this asks
  // whether the deck already holds work.
  const workCards = useWorkCardCount();
  const asked = useConfigureTugOnDemand();
  // The version gate takes precedence, so the two app-modals never stack.
  const gateOpen = useVersionGateOpen();

  // Both read once at mount, when tugbank is ready. The harness suppresses
  // setup so it never opens under a test that is about something else.
  const [suppressed] = useState(() => {
    const client = getTugbankClient();
    return client ? readSetupSuppressed(client) : false;
  });
  const [firstRun, setFirstRun] = useState(() => {
    const client = getTugbankClient();
    return client ? !readSetupSeen(client) : false;
  });

  // ---- The sections that say whether the panel is up ----

  const claude = useClaudeSection();
  const git = useGitSection();

  // What a claim has done, which outlives the claim: a panel whose claim is
  // met stays until the user leaves it.
  const [raised, setRaised] = useState<Raised>("no");
  const [wasUp, setWasUp] = useState(false);
  const projects = useProjectsSection({ up: wasUp });
  const claim = setupClaim({
    suppressed,
    firstRun,
    unmet: stillNeeded([claude.standing, projects.standing, git.standing]).length > 0,
    loginUnknown: claude.loginUnknown,
    loggedIn,
    reason,
    claudeTooOld: claude.tooOld,
    gitMissing: git.missing,
    pathStatus,
  });
  const nowRaised = raisedBy(raised, claim);
  if (nowRaised !== raised) setRaised(nowRaised);
  const up = deriveConfigureTugOpen(gateOpen, nowRaised !== "no" || asked.open);
  if (up !== wasUp) setWasUp(up);
  // Freeze the deck's card count while the panel is up ([D201]).
  usePublishAppModalOpen("configure-tug", up);

  // ---- The optional sections ----

  const ask = { asking: up && online, setupSeen: !firstRun };
  const codex = useCodexSection(ask);
  const github = useGithubSection(ask);
  const gitlab = useGitlabSection(ask);

  const standings = [
    claude.standing,
    codex.standing,
    projects.standing,
    git.standing,
    github.standing,
    gitlab.standing,
  ];

  // ---- What is open ----

  const [visit, setVisit] = useState(NO_VISIT);
  const nowVisit = visitAfter(visit, { up, asked, standings });
  if (nowVisit !== visit) setVisit(nowVisit);
  const { open } = nowVisit.opening;
  useGithubVersion(ask.asking && open.includes("git") && github.standing.state !== "off");

  // ---- Logging out ----

  const claudeLogout = useClaudeLogout(up);
  const [leaving, setLeaving] = useState<LogoutId | null>(null);
  const logout = {
    claude: claudeLogoutView(auth, { asked: leaving === "claude", working }),
    // Not in use, or not answering, the section has no Log Out… to have asked.
    codex: codexLogoutView(
      openai,
      leaving === "codex" && codex.standing.state !== "off" && !codex.overdue,
    ),
  };
  // A question that is no longer on show is one nobody can answer: the login
  // went, the group was folded, or the panel closed under it.
  const asking =
    leaving !== null && up && online && open.includes("ai") && logout[leaving].row === "answers"
      ? leaving
      : null;
  if (leaving !== asking) setLeaving(asking);
  const cancelLogout = (): void => setLeaving(null);

  // Start or Done is held through the exit, so the button does not change its
  // word as it fades.
  const [showsStart, setShowsStart] = useState(firstRun);
  if (up && showsStart !== firstRun) setShowsStart(firstRun);

  const base = useId();
  const groupsId = `${base}-groups`;
  const ids = { pick: `${base}-pick`, opens: `${base}-opens` };
  const bindings: TugResponderFormBindings = {
    toggleSectionMulti: {
      [groupsId]: (groups: string[]) =>
        setVisit((now) => ({ ...now, opening: openingFolded(groups as SetupGroup[]) })),
    },
    selectValue: {
      [ids.pick]: projects.setPick,
      [ids.opens]: (value: string) => projects.setOpens(value as NewSessionOpens),
    },
  };

  // ---- Leaving ----

  const needed = stillNeeded(standings);
  const [starting, setStarting] = useState(false);
  const canFinish = needed.length === 0 && online && !starting && !loggingOut;

  const close = (): void => {
    setRaised("no");
    closeConfigureTugOnDemand();
  };
  // What a section showed is what the user leaves with, where its probe gave a
  // definite answer. A first run keeps "not in use" for all it was not told of.
  const keepAnswers = (): void => {
    for (const [tool, { ready }] of [
      ["codex", codex],
      ["github", github],
      ["gitlab", gitlab],
    ] as const) {
      const stored = readToolAnswer(tool);
      const answer = answerOnLeavingSetup(stored, !firstRun, ready);
      if (answer !== null && answer !== stored) writeToolAnswer(tool, answer);
    }
  };
  const finish = async (): Promise<void> => {
    if (!canFinish) return;
    if (firstRun) {
      setStarting(true);
      const project = await projects.firstSession();
      setStarting(false);
      keepAnswers();
      putSetupSeen(true);
      setFirstRun(false);
      if (workCards === 0) deck.openFirstSession(project);
    } else {
      keepAnswers();
    }
    close();
  };
  // Escape and ⌘. — `cancelDialog`, answered by the panel's `responder` cancel
  // (#173). It answers a question that is up with Cancel, and leaves the panel
  // open. A claim has no way out, and neither has a logout under way, so the
  // press is taken and nothing happens; `up` too, so a press during the exit
  // does nothing more.
  const handleCancel = (): void => {
    if (asking !== null) cancelLogout();
    else if (up && claim !== "standing" && !loggingOut) close();
  };

  // A question that is up is answered first, so its Cancel is Return's.
  const home =
    asking !== null
      ? null
      : returnHome(
          standings,
          online ? open : [],
          { claude: claude.wants, projects: projects.wants, git: git.wants },
          canFinish,
        );

  const sections: Record<SetupGroup, ReactElement> = {
    ai: (
      <>
        <ClaudeSection
          section={claude}
          logout={logout.claude}
          onAsk={() => setLeaving("claude")}
          onCancel={cancelLogout}
          onLogOut={() => {
            cancelLogout();
            claudeLogout.run();
          }}
          home={home === "claude"}
          firstRun={showsStart}
        />
        <CodexSection
          section={codex}
          logout={logout.codex}
          onAsk={() => setLeaving("codex")}
          onCancel={cancelLogout}
          onLogOut={() => {
            cancelLogout();
            getConnection()?.sendControlFrame("openai_sign_out");
          }}
        />
      </>
    ),
    projects: <ProjectsSection section={projects} home={home === "projects"} ids={ids} />,
    git: (
      <>
        <GitSection section={git} home={home === "git"} />
        <HostSection section={github} />
        <HostSection section={gitlab} />
      </>
    ),
  };

  return (
    <TugModalPanel
      // The panel runs the overlays' shared exit: Radix stays open through the
      // fade and closes when it settles, or at its deadline. `up` is still the
      // one answer, and the app-modal publish above follows it, not the fade.
      open={up}
      cancel={{ via: "responder", onCancel: handleCancel }}
      initialFocus={null}
      icon={<Rocket />}
      iconTone="action"
      title="Configure Tug"
      headerSize="lg"
      width="xwide"
      className="configure-tug"
      data-slot="configure-tug"
    >
      <SetupForm bindings={bindings}>
        {online ? (
          <TugAccordion
            type="multiple"
            variant="plain"
            chevron="end"
            contentInset="none"
            focusGroup={CONFIGURE_FOCUS_GROUP}
            senderId={groupsId}
            value={[...open]}
          >
            {GROUPS.map(({ id, label }) => (
              <TugSectionGroup
                key={id}
                value={id}
                label={label}
                data-group={id}
                trailing={standings
                  .filter((standing) => SECTIONS[standing.id].group === id)
                  .map((standing) => (
                    <StandingBadge key={standing.id} standing={standing} />
                  ))}
              >
                {sections[id]}
              </TugSectionGroup>
            ))}
          </TugAccordion>
        ) : (
          <div className="configure-tug-reconnecting" role="status">
            <Body>Reconnecting…</Body>
            <Secondary>Lost the connection to Tug. Setup will resume.</Secondary>
            <TugProgressIndicator variant="bar" state="running" size={6} aria-label="Working" />
          </div>
        )}
      </SetupForm>
      <TugModalPanelFooter className="configure-tug-footer">
        <Secondary className="configure-tug-status" data-testid="configure-tug-status">
          {stillNeededLine(needed)}
        </Secondary>
        <TugPushButton
          size="sm"
          focusGroup={CONFIGURE_FOCUS_GROUP}
          focusOrder={1}
          emphasis={showsStart ? "filled" : "primary"}
          role="action"
          disabled={!canFinish}
          persistentDefaultRing={home === "leave"}
          neverDefaultButton={home !== "leave"}
          data-testid={showsStart ? "configure-tug-start" : "configure-tug-done"}
          onClick={() => void finish()}
        >
          {showsStart ? "Start" : "Done"}
        </TugPushButton>
      </TugModalPanelFooter>
    </TugModalPanel>
  );
}
