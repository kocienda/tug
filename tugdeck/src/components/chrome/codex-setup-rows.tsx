/**
 * codex-setup-rows — the optional OpenAI Codex rows of Configure Tug: an
 * install row and a ChatGPT login row, after Claude's. Codex is set up here
 * and nowhere else.
 *
 * {@link useCodexSetupRows} is their single reading: each row's state, words
 * and presses, from `openaiAuthStore` and the copy in `configure-tug-copy.ts`,
 * in the shape the wizard composes its own rows from. So a button stands on
 * the trailing edge, and a command takes the row's second line with its button
 * beside it. Nothing in setup waits on these rows ([B14]).
 *
 * The install row shows the one command tugcast chose for this Mac, to copy
 * and run, and a Recheck that asks for the version again; Tug never runs it
 * ([B14]). Until `codex` is installed the login row is dimmed, unless an
 * account is already here. Its button reads "Continue with
 * ChatGPT" ([B23]); logged in it names the account and plan and offers Log
 * Out…, which asks first, as Claude's does, and then sends
 * `openai_sign_out`. While a login waits on the browser the
 * row offers Cancel; the store gives the wait its own deadline and ends it on
 * a lost connection, and a press with no connection says so ([B04]). A first
 * sign-in shows OpenAI's one-time notice, anchored on the account line.
 *
 * Setup asks for an account and never for an OpenAI API key. A key stored
 * earlier still runs Codex sessions, and then the login row offers Use, which
 * moves them to the plan.
 *
 * Laws: [L02] the store through `useSyncExternalStore`; [L11] every press
 * here is private to its row; [L20], [L43] composes `SetupCommand`.
 *
 * @module components/chrome/codex-setup-rows
 */

import type { ReactElement, ReactNode } from "react";

import { getConnection } from "@/lib/connection-singleton";
import { openaiAuthStore, useOpenaiAuth } from "@/lib/openai-auth-store";
import type { TugStepRowState } from "../tugways/tug-step-row";
import { useTugConfirm } from "../tugways/use-tug-confirm";
import { OpenaiFirstSignInNotice } from "./chatgpt-plan";
import {
  chatgptLogoutConfirmMessage,
  chatgptSignInRowCopy,
  codexInstallRowCopy,
  type CodexRowAction,
  type CodexRowCopy,
} from "./configure-tug-copy";
import { SetupCommand } from "./setup-command";

/** One button on a Codex row. */
export interface CodexRowButton {
  label: string;
  onClick: () => void;
}

/** One Codex row, for the wizard to draw as it draws its own. */
export interface CodexSetupRow {
  key: "codex-install" | "codex-signin";
  status: TugStepRowState;
  label: string;
  detail?: ReactNode;
  /** The row's second line: the command. */
  body?: () => ReactElement;
  cta?: CodexRowButton;
  secondaryCtas?: readonly CodexRowButton[];
}

function press(action: CodexRowAction, logOut: () => void): () => void {
  switch (action) {
    case "recheck":
      return () => getConnection()?.sendControlFrame("check_codex_version");
    case "sign-in":
      return () => openaiAuthStore.requestSignIn(getConnection());
    case "cancel-sign-in":
      return () => openaiAuthStore.cancelSignIn(getConnection());
    case "sign-out":
      return logOut;
    case "use-plan":
      return () => openaiAuthStore.chooseAccount(getConnection(), "plan");
  }
}

function rowFrom(key: CodexSetupRow["key"], copy: CodexRowCopy, logOut: () => void): CodexSetupRow {
  const { command, cta, secondaryCta } = copy;
  return {
    key,
    status: copy.status,
    label: copy.label,
    detail: copy.detail,
    ...(command !== undefined
      ? { body: () => <SetupCommand command={command} testId={key} onRecheck={press("recheck", logOut)} /> }
      : {}),
    ...(cta !== undefined ? { cta: { label: cta.label, onClick: press(cta.action, logOut) } } : {}),
    ...(secondaryCta !== undefined
      ? { secondaryCtas: [{ label: secondaryCta.label, onClick: press(secondaryCta.action, logOut) }] }
      : {}),
  };
}

/** The two rows, from the store. */
export function useCodexSetupRows(): CodexSetupRow[] {
  const snapshot = useOpenaiAuth();
  const { ask } = useTugConfirm();
  const logOut = (): void => {
    void (async () => {
      const confirmed = await ask({
        title: "Log Out of ChatGPT?",
        message: chatgptLogoutConfirmMessage(openaiAuthStore.getSnapshot()),
        confirmLabel: "Log Out",
        cancelLabel: "Cancel",
        confirm: { role: "danger" },
      }, "alert");
      if (confirmed) getConnection()?.sendControlFrame("openai_sign_out");
    })();
  };
  const signIn = rowFrom("codex-signin", chatgptSignInRowCopy(snapshot), logOut);
  return [
    rowFrom("codex-install", codexInstallRowCopy(snapshot), logOut),
    // The notice points at the account line it is about.
    signIn.status === "done"
      ? { ...signIn, detail: <OpenaiFirstSignInNotice>{signIn.detail}</OpenaiFirstSignInNotice> }
      : signIn,
  ];
}
