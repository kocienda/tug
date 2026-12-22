/**
 * codex-setup-rows — the optional OpenAI Codex section: an install row, a
 * ChatGPT sign-in row and an API-key row, shown in Configure Tug after
 * Claude's rows and in Settings → Session Card, built on the one `TugStepRow`
 * both surfaces use.
 *
 * {@link useCodexSetupRows} is the section's single reading: the rows' state,
 * words and presses, from `openaiAuthStore` and the copy in
 * `configure-tug-copy.ts`. ConfigureTug folds the rows into its wizard;
 * {@link CodexSetupRows} draws them as a list for Settings. Neither surface
 * holds a user back for them: the section is optional ([B14]).
 *
 * The install row offers the README's commands as text to run and a Recheck
 * that asks tugcast for the version again; Tug runs neither command ([B14]).
 * The sign-in row's button reads "Continue with ChatGPT" ([B23]); signed in it
 * names the account and plan and offers Sign Out, which sends
 * `openai_sign_out`. While a sign-in waits on the browser the row offers
 * Cancel; the store gives the wait its own deadline and ends it on a lost
 * connection, and a press with no connection says so ([B04]). A first
 * sign-in shows OpenAI's one-time notice, anchored on the account line.
 *
 * The two account rows are the choice between the accounts: the one Codex
 * sessions run on wears the check, and the other offers to be used. The
 * API-key row's field is uncontrolled, so the key is in the field alone until
 * it is sent, and the field is emptied as it goes.
 *
 * Laws: [L02] the store through `useSyncExternalStore`; [L11] every press
 * here is private to its row; [L19] `.tsx`/`.css` pair with `data-slot`;
 * [L20], [L43] composes `TugStepRow`, `TugInput` and `TugPushButton`.
 *
 * @module components/chrome/codex-setup-rows
 */

import "./codex-setup-rows.css";

import React, { useRef, useState, type ReactElement, type ReactNode } from "react";

import { getConnection } from "@/lib/connection-singleton";
import { openaiAuthStore, useOpenaiAuth } from "@/lib/openai-auth-store";
import { TugInput } from "../tugways/tug-input";
import { TugPushButton } from "../tugways/tug-push-button";
import { TugStepRow, type TugStepRowState } from "../tugways/tug-step-row";
import { TugWizardStepCheck } from "../tugways/tug-wizard";
import { OpenaiFirstSignInNotice } from "./chatgpt-plan";
import {
  chatgptSignInRowCopy,
  codexInstallRowCopy,
  openaiKeyRowCopy,
  type CodexRowAction,
  type CodexRowCopy,
} from "./configure-tug-copy";

/** One button on a Codex row. */
export interface CodexRowButton {
  label: string;
  onClick: () => void;
}

/** One Codex row, ready for either surface to draw. */
export interface CodexSetupRow {
  key: "codex-install" | "codex-signin" | "codex-key";
  status: TugStepRowState;
  label: string;
  detail?: ReactNode;
  cta?: CodexRowButton;
  secondaryCta?: CodexRowButton;
  keyField?: CodexRowCopy["keyField"];
}

function press(action: CodexRowAction): () => void {
  switch (action) {
    case "recheck":
      return () => getConnection()?.sendControlFrame("check_codex_version");
    case "sign-in":
      return () => openaiAuthStore.requestSignIn(getConnection());
    case "cancel-sign-in":
      return () => openaiAuthStore.cancelSignIn(getConnection());
    case "sign-out":
      return () => getConnection()?.sendControlFrame("openai_sign_out");
    case "use-plan":
      return () => openaiAuthStore.chooseAccount(getConnection(), "plan");
    case "use-key":
      return () => openaiAuthStore.chooseAccount(getConnection(), "key");
    case "remove-key":
      return () => openaiAuthStore.removeKey(getConnection());
  }
}

function button(copy: CodexRowCopy["cta"]): CodexRowButton | undefined {
  return copy === undefined ? undefined : { label: copy.label, onClick: press(copy.action) };
}

/** The detail line: the copy's sentence, the commands as code to copy, then the note. */
function detailNode(copy: CodexRowCopy, testId: string): ReactNode {
  if (copy.detail === undefined) return undefined;
  const commands = copy.commands ?? [];
  return (
    <span className="codex-setup-detail" data-testid={testId}>
      {copy.detail}
      {commands.map((command, index) => (
        <React.Fragment key={command}>
          {index === 0 ? " " : " or "}
          <code className="codex-setup-command" data-testid="codex-install-command">
            {command}
          </code>
        </React.Fragment>
      ))}
      {copy.note !== undefined && (
        <span className="codex-setup-note" data-testid={`${testId}-note`}>
          {copy.note}
        </span>
      )}
    </span>
  );
}

/** The section's three rows, from the store. */
export function useCodexSetupRows(): CodexSetupRow[] {
  const snapshot = useOpenaiAuth();
  const install = codexInstallRowCopy(snapshot);
  const signIn = chatgptSignInRowCopy(snapshot);
  const apiKey = openaiKeyRowCopy(snapshot);
  const signInDetail = detailNode(signIn, "codex-signin-detail");
  return [
    {
      key: "codex-install",
      status: install.status,
      label: install.label,
      detail: detailNode(install, "codex-install-detail"),
      cta: button(install.cta),
      secondaryCta: button(install.secondaryCta),
    },
    {
      key: "codex-signin",
      status: signIn.status,
      label: signIn.label,
      // The notice points at the account line it is about.
      detail:
        signIn.status === "done" ? (
          <OpenaiFirstSignInNotice>{signInDetail}</OpenaiFirstSignInNotice>
        ) : (
          signInDetail
        ),
      cta: button(signIn.cta),
      secondaryCta: button(signIn.secondaryCta),
    },
    {
      key: "codex-key",
      status: apiKey.status,
      label: apiKey.label,
      detail: detailNode(apiKey, "codex-key-detail"),
      cta: button(apiKey.cta),
      secondaryCta: button(apiKey.secondaryCta),
      keyField: apiKey.keyField,
    },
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
    <div className="codex-key-entry" data-slot="codex-key-entry">
      <TugInput
        ref={fieldRef}
        size="sm"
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
        labelCase="plain"
        neverDefaultButton
        disabled={waiting || empty}
        data-testid="codex-key-add"
        onClick={add}
      >
        Add
      </TugPushButton>
    </div>
  );
}

/**
 * A Codex row's trailing slot, the same shape ConfigureTug gives its own
 * settled rows: the quiet secondary button, then the offer or the green
 * check. The API-key row's field stands there too, so the row is no taller
 * for having one. Every button here is outlined and never Return's home, because the
 * section is optional and nothing waits on it.
 */
export function codexRowTrailing(row: CodexSetupRow): ReactNode {
  if (row.keyField !== undefined) return <OpenaiKeyField waiting={row.keyField === "waiting"} />;
  const secondary = row.secondaryCta && (
    <TugPushButton
      size="sm"
      emphasis="ghost"
      labelCase="plain"
      neverDefaultButton
      data-testid={`${row.key}-secondary`}
      onClick={row.secondaryCta.onClick}
    >
      {row.secondaryCta.label}
    </TugPushButton>
  );
  if (row.status === "done" && !row.cta) {
    return (
      <>
        {secondary}
        <TugWizardStepCheck className="codex-setup-check" />
      </>
    );
  }
  if (!row.cta && !secondary) return null;
  return (
    <>
      {secondary}
      {row.cta && (
        <TugPushButton
          size="sm"
          emphasis="outlined"
          role={row.status === "error" ? "danger" : "action"}
          labelCase="plain"
          disabled={row.status === "busy"}
          neverDefaultButton
          data-testid={`${row.key}-cta`}
          onClick={row.cta.onClick}
        >
          {row.cta.label}
        </TugPushButton>
      )}
    </>
  );
}

/** The section as a list of step rows, for Settings → Session Card. */
export function CodexSetupRows(): ReactElement {
  const rows = useCodexSetupRows();
  return (
    <ol className="codex-setup-rows" data-slot="codex-setup-rows" data-testid="codex-setup-rows">
      {rows.map((row) => (
        <TugStepRow
          key={row.key}
          className="codex-setup-row"
          stepKey={row.key}
          state={row.status}
          label={row.label}
          detail={row.detail}
          trailing={codexRowTrailing(row)}
        />
      ))}
    </ol>
  );
}
