/**
 * configure-tug-codex — Configure Tug's OpenAI Codex section, the one place
 * Codex is set up. It is optional: not in use, it says what Tug found and has
 * one button; in use, it shows Codex's version and the ChatGPT account.
 *
 * Tug shows the one command tugcast chose for this Mac, to copy and run, and a
 * Recheck; it never runs it ([B14]). The login's button reads "Continue with
 * ChatGPT" ([B23]). While a login waits on the browser the line offers Cancel;
 * the store gives the wait its own deadline and ends it on a lost connection
 * ([B04]). A first login shows OpenAI's one-time notice, anchored on the
 * account.
 *
 * The section asks for an account and never for an OpenAI API key. A key
 * stored earlier still runs Codex sessions, and then the account offers Use,
 * which moves them to the plan. Log Out… turns the section's button row into
 * the question ([B08]).
 *
 * Laws: [L02] the store through `useSyncExternalStore`; [L11] every press here
 * is private to its section; [L20], [L43] composes `SetupCommand`.
 *
 * @module components/chrome/configure-tug-codex
 */

import { useEffect, type ReactElement } from "react";
import { Bot } from "lucide-react";

import { getConnection } from "@/lib/connection-singleton";
import { openaiAuthStore, useOpenaiAuth } from "@/lib/openai-auth-store";
import { toolInUse, useToolAnswer, writeToolAnswer } from "@/lib/tool-use";
import { OpenaiFirstSignInNotice } from "./chatgpt-plan";
import {
  CODEX_ABOUT,
  chatgptAccountCopy,
  codexFound,
  codexVersionCopy,
  unansweredCopy,
  type CodexAction,
  type CodexFactCopy,
} from "./configure-tug-copy";
import {
  Fact,
  FactCommand,
  LogoutAnswers,
  logoutWords,
  OptionalFooter,
  SetupSection,
  useOverdue,
  Verb,
} from "./configure-tug-fact";
import {
  codexLooking,
  codexReady,
  optionalStanding,
  type LogoutView,
  type Standing,
} from "./configure-tug-sections";

export interface CodexSectionModel {
  standing: Standing;
  ready: boolean | null;
  overdue: boolean;
  recheck: () => void;
}

const lookAgain = (): void => {
  getConnection()?.sendControlFrame("check_codex_version");
  getConnection()?.sendControlFrame("openai_check");
};

export function useCodexSection({
  asking,
  setupSeen,
}: {
  /** The panel is up and connected. */
  asking: boolean;
  setupSeen: boolean;
}): CodexSectionModel {
  const openai = useOpenaiAuth();
  const answer = useToolAnswer("codex");
  const unanswered = codexLooking(openai);
  // Asked as the app starts; asked again only when that was never answered.
  useEffect(() => {
    if (asking && unanswered) lookAgain();
  }, [asking, unanswered]);
  const { overdue, askedAgain } = useOverdue(asking && unanswered);
  const ready = codexReady(openai);
  return {
    standing: optionalStanding("codex", {
      inUse: toolInUse(answer, setupSeen, ready),
      ready,
      looking: unanswered && !overdue,
      working: openai.signingIn,
    }),
    ready,
    overdue,
    recheck: () => {
      askedAgain();
      lookAgain();
    },
  };
}

function press(action: CodexAction): void {
  switch (action) {
    case "recheck":
      return lookAgain();
    case "sign-in":
      return openaiAuthStore.requestSignIn(getConnection());
    case "cancel-sign-in":
      return openaiAuthStore.cancelSignIn(getConnection());
    case "use-plan":
      return openaiAuthStore.chooseAccount(getConnection(), "plan");
  }
}

function factVerb({ cta }: CodexFactCopy, testId: string): ReactElement | undefined {
  if (cta === undefined) return undefined;
  const { label, action } = cta;
  return <Verb label={label} main={action === "sign-in"} onPress={() => press(action)} testId={testId} />;
}

export function CodexSection({
  section,
  logout,
  onAsk,
  onCancel,
  onLogOut,
}: {
  section: CodexSectionModel;
  logout: LogoutView;
  onAsk: () => void;
  onCancel: () => void;
  onLogOut: () => void;
}): ReactElement {
  const openai = useOpenaiAuth();
  const { standing, overdue } = section;
  const off = standing.state === "off";
  const version = codexVersionCopy(openai);
  const account = chatgptAccountCopy(openai);
  const loggedIn = openai.signedIn === true && !openai.signingIn;
  return (
    <SetupSection
      standing={standing}
      icon={<Bot />}
      title="Use OpenAI Codex too?"
      description={overdue ? unansweredCopy("Codex") : off ? codexFound(openai) : CODEX_ABOUT}
      question={logoutWords("codex", logout)}
      footer={
        logout.row === "answers" ? (
          <LogoutAnswers id="codex" onCancel={onCancel} onLogOut={onLogOut} />
        ) : (
          <OptionalFooter
            standing={standing}
            ready={section.ready === true}
            overdue={overdue}
            onUse={(inUse) => writeToolAnswer("codex", inUse)}
            onRecheck={section.recheck}
          >
            {logout.row === "offer" ? (
              <Verb label="Log Out…" danger onPress={onAsk} testId="codex-signin-secondary" />
            ) : null}
          </OptionalFooter>
        )
      }
    >
      {off || overdue ? undefined : (
        <>
          <Fact
            id="codex-version"
            name="Version"
            detail={version.detail}
            verbs={factVerb(version, "codex-install-cta")}
          >
            {version.command !== undefined ? (
              <FactCommand command={version.command} testId="codex-install" onRecheck={lookAgain} />
            ) : undefined}
          </Fact>
          {account !== null ? (
            <Fact
              id="codex-account"
              name="Account"
              detail={
                loggedIn ? (
                  <OpenaiFirstSignInNotice>{account.detail}</OpenaiFirstSignInNotice>
                ) : (
                  account.detail
                )
              }
              bar={account.working ? "running" : account.cta?.action === "sign-in" ? "room" : undefined}
              verbs={factVerb(account, "codex-signin-cta")}
            />
          ) : null}
        </>
      )}
    </SetupSection>
  );
}
