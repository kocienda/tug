/**
 * codex-setup-rows — the optional OpenAI Codex rows of Configure Tug: an
 * install row, a ChatGPT login row and an API-key row, after Claude's.
 * Codex is set up here and nowhere else.
 *
 * {@link useCodexSetupRows} is their single reading: each row's state, words
 * and presses, from `openaiAuthStore` and the copy in `configure-tug-copy.ts`,
 * in the shape the wizard composes its own rows from. So a button stands on
 * the trailing edge, and a command or the key's field takes the row's second
 * line with its button beside it. Nothing in setup waits on these rows
 * ([B14]).
 *
 * The install row shows the one command tugcast chose for this Mac, to copy
 * and run, and a Recheck that asks for the version again; Tug never runs it
 * ([B14]). Until `codex` is installed the two account rows are dimmed, unless
 * an account is already here. The login row's button reads "Continue with
 * ChatGPT" ([B23]); logged in it names the account and plan and offers Log
 * Out…, which asks first, as Claude's does, and then sends
 * `openai_sign_out`. While a login waits on the browser the
 * row offers Cancel; the store gives the wait its own deadline and ends it on
 * a lost connection, and a press with no connection says so ([B04]). A first
 * sign-in shows OpenAI's one-time notice, anchored on the account line.
 *
 * The two account rows are the choice between the accounts: the one Codex
 * sessions run on wears the check, and the other offers to be used. The
 * API-key row's field is uncontrolled, so the key is in the field alone until
 * it is sent, and the field is emptied as it goes.
 *
 * Laws: [L02] the store through `useSyncExternalStore`; [L11] every press
 * here is private to its row; [L19] `.tsx`/`.css` pair with `data-slot`;
 * [L20], [L43] composes `TugInput`, `TugPushButton` and `SetupCommand`.
 *
 * @module components/chrome/codex-setup-rows
 */

import "./codex-setup-rows.css";

import { useRef, useState, type ReactElement, type ReactNode } from "react";

import { getConnection } from "@/lib/connection-singleton";
import { openaiAuthStore, useOpenaiAuth } from "@/lib/openai-auth-store";
import { TugInput } from "../tugways/tug-input";
import { TugPushButton } from "../tugways/tug-push-button";
import type { TugStepRowState } from "../tugways/tug-step-row";
import { useTugConfirm } from "../tugways/use-tug-confirm";
import { OpenaiFirstSignInNotice } from "./chatgpt-plan";
import {
  chatgptLogoutConfirmMessage,
  chatgptSignInRowCopy,
  codexInstallRowCopy,
  openaiKeyRowCopy,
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
  key: "codex-install" | "codex-signin" | "codex-key";
  status: TugStepRowState;
  label: string;
  detail?: ReactNode;
  /** The row's second line: the command, or the key's field. */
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
    case "use-key":
      return () => openaiAuthStore.chooseAccount(getConnection(), "key");
    case "remove-key":
      return () => openaiAuthStore.removeKey(getConnection());
  }
}

/** The detail line: the copy's words, then its note on a line of its own. */
function detailNode(copy: CodexRowCopy, key: CodexSetupRow["key"]): ReactNode {
  if (copy.note === undefined) return copy.detail;
  return (
    <>
      {copy.detail}
      <span className="codex-setup-note" data-testid={`${key}-note`}>
        {copy.note}
      </span>
    </>
  );
}

function rowFrom(key: CodexSetupRow["key"], copy: CodexRowCopy, logOut: () => void): CodexSetupRow {
  const { command, keyField, cta, secondaryCta } = copy;
  return {
    key,
    status: copy.status,
    label: copy.label,
    detail: detailNode(copy, key),
    ...(command !== undefined
      ? { body: () => <SetupCommand command={command} testId={key} onRecheck={press("recheck", logOut)} /> }
      : keyField !== undefined
        ? { body: () => <OpenaiKeyField waiting={keyField === "waiting"} /> }
        : {}),
    ...(cta !== undefined ? { cta: { label: cta.label, onClick: press(cta.action, logOut) } } : {}),
    ...(secondaryCta !== undefined
      ? { secondaryCtas: [{ label: secondaryCta.label, onClick: press(secondaryCta.action, logOut) }] }
      : {}),
  };
}

/** The three rows, from the store. */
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
    rowFrom("codex-key", openaiKeyRowCopy(snapshot), logOut),
  ];
}

/**
 * The masked field a key is pasted into, with its Add button. The text lives
 * in the element and nowhere else; React knows only whether there is any.
 */
function OpenaiKeyField({ waiting }: { waiting: boolean }): ReactElement {
  const fieldRef = useRef<HTMLInputElement | null>(null);
  const [empty, setEmpty] = useState(true);
  const add = (): void => {
    const field = fieldRef.current;
    if (field === null || waiting) return;
    const key = field.value.trim();
    if (key === "") return;
    if (openaiAuthStore.requestAddKey(getConnection(), key)) {
      field.value = "";
      setEmpty(true);
    }
  };
  return (
    <>
      <TugInput
        ref={fieldRef}
        className="codex-key-field"
        size="md"
        type="password"
        autoComplete="off"
        spellCheck={false}
        placeholder="sk-…"
        aria-label="OpenAI API key"
        data-testid="codex-key-field"
        disabled={waiting}
        onChange={(event) => setEmpty(event.target.value.trim() === "")}
        onKeyDown={(event) => {
          if (event.key !== "Enter") return;
          event.preventDefault();
          add();
        }}
      />
      <TugPushButton
        size="sm"
        emphasis="outlined"
        role="action"
        neverDefaultButton
        disabled={waiting || empty}
        data-testid="codex-key-add"
        onClick={add}
      >
        Add
      </TugPushButton>
    </>
  );
}
