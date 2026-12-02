/**
 * spike-login-copy.tsx — how short can Configure Tug's login row say what it
 * has to say?
 *
 * The row grew one clause per finding ([B01]–[B08]): where a login comes from,
 * who it bills, that it overrides a stored subscription, how to undo it, and
 * what the shell's auth variables do. Each clause was true; together they turn
 * the row into a paragraph of plumbing. This spike walks every state the row
 * can take and sets today's copy — computed by the real helpers in
 * `configure-tug-copy.ts`, so it cannot drift from what ships — beside a
 * proposed rewrite held to three rules:
 *
 *   1. The label says where you stand. The detail is one short line, or none.
 *   2. The row names only what the user cares about: whether it works, and
 *      whether it costs money. Mechanism (settings.json, env blocks, the ant
 *      CLI, "probes") never appears in the row.
 *   3. How to undo a login is the Log Out button's job. Its alert already
 *      exists ([B02]) and is where the steps belong.
 */

import "./spike.css";
import "./spike-login-copy.css";

import React from "react";
import { Info } from "lucide-react";

import { TugIconButton } from "@/components/tugways/tug-icon-button";
import { TugLabel } from "@/components/tugways/tug-label";
import {
  TugPopover,
  TugPopoverContent,
  TugPopoverTrigger,
} from "@/components/tugways/tug-popover";
import { TugPushButton } from "@/components/tugways/tug-push-button";
import {
  ANT_LOGOUT_COMMAND,
  authOfflineCopy,
  logoutActionFor,
  logoutStepSentence,
  MIN_CLAUDE_CODE_VERSION,
  signedInRowCopy,
  type LoginFacts,
} from "@/components/tugways/configure-tug-copy";

import type { SpikeDef } from "./spike-registry";
import { SetupStepRow, type SetupStepModel } from "./spike-configure-tug";

// ---------------------------------------------------------------------------
// Sample logins
// ---------------------------------------------------------------------------

const BASE: LoginFacts = {
  email: null,
  loginSource: "subscription",
  subscriptionType: null,
  authMethod: null,
  apiKeySource: null,
  orgName: null,
  profile: null,
  subscriptionStored: false,
};

const SUBSCRIPTION: LoginFacts = { ...BASE, email: "ken@example.com", subscriptionType: "max" };
const SUBSCRIPTION_NO_EMAIL: LoginFacts = { ...BASE, subscriptionType: "max" };
const CONSOLE_PROFILE: LoginFacts = {
  ...BASE,
  loginSource: "console_profile",
  subscriptionStored: true,
  profile: {
    name: "work",
    configDir: "~/.config/anthropic",
    authType: null,
    organizationId: null,
    workspaceId: null,
  },
};
const API_KEY: LoginFacts = { ...BASE, loginSource: "environment_key", apiKeySource: "ANTHROPIC_API_KEY" };
const AUTH_TOKEN: LoginFacts = { ...BASE, loginSource: "environment_token" };
const KEY_HELPER: LoginFacts = { ...BASE, loginSource: "settings_helper" };
const UNKNOWN: LoginFacts = { ...BASE, loginSource: "unknown", authMethod: "oauth_bridge" };

// ---------------------------------------------------------------------------
// Today's row, assembled the way configure-tug.tsx assembles it
// ---------------------------------------------------------------------------

function note(text: string, button?: string): (returnHome: boolean) => React.ReactElement {
  return () => (
    <>
      <span className="sp-login-copy-note">{text}</span>
      {button && (
        <TugPushButton size="sm" emphasis="ghost" neverDefaultButton>
          {button}
        </TugPushButton>
      )}
    </>
  );
}

/** The signed-in row on an on-demand visit, as shipped. */
function nowSignedIn(account: LoginFacts, paidConfirmed = false): SetupStepModel {
  const copy = signedInRowCopy(account);
  const step = logoutStepSentence(account);
  const action = logoutActionFor(account);
  const detail = step ? `${copy.detail ?? ""} ${step}`.trim() : copy.detail;
  return {
    key: "signin",
    status: "done",
    label: copy.label,
    detail,
    ...(action === "offer_command"
      ? { secondaryCta: { label: "Copy Logout Command" } }
      : action === "logout"
        ? { secondaryCta: { label: "Log Out…" } }
        : {}),
    ...(paidConfirmed
      ? {
          body: note(
            "You confirmed that sessions may run on a pay-per-token login.",
            "Forget Confirmation",
          ),
        }
      : {}),
  };
}

/**
 * The detail line with an (i) beside it. The line says what; the popover says
 * why, for whoever wants to know. It names the variable the user set, since
 * that is the word they will recognise.
 */
function detailWithInfo(
  text: string,
  info: readonly string[],
): (returnHome: boolean) => React.ReactElement {
  return () => (
    <>
      <span className="sp-login-copy-note">{text}</span>
      <TugPopover>
        <TugPopoverTrigger asChild>
          <TugIconButton
            icon={<Info size={18} />}
            aria-label="Why Tug doesn’t use your shell’s API key"
            size="sm"
            emphasis="ghost"
          />
        </TugPopoverTrigger>
        <TugPopoverContent side="bottom" align="start" sideOffset={8} arrow>
          <div className="sp-login-copy-info">
            {info.map((paragraph) => (
              <p key={paragraph}>{paragraph}</p>
            ))}
          </div>
        </TugPopoverContent>
      </TugPopover>
    </>
  );
}

/** What the (i) on the shell-key row says. */
const SHELL_KEY_INFO = [
  "Your shell sets ANTHROPIC_API_KEY. Tug leaves it out of your sessions, so they run on your Claude plan and aren’t billed per token to that key.",
  "claude in a terminal still uses the key, so it may be logged in to a different account.",
] as const;

const offline = authOfflineCopy("logged_out_offline");
const probeFailed = authOfflineCopy("probe_failed");
/** The shell note as it shipped before the rewrite; the helper that wrote it is gone. */
const SHELL_NOTE =
  "Your shell sets ANTHROPIC_API_KEY. Tug's sessions ignore it, but claude run in a shell uses it, so it may be logged in differently from your sessions.";

// ---------------------------------------------------------------------------
// The states, now and proposed
// ---------------------------------------------------------------------------

interface LoginState {
  key: string;
  /** What state this is, for the reader of the spike. */
  title: string;
  now: SetupStepModel;
  proposed: SetupStepModel;
  /** Why the proposal says what it says, when it is not self-evident. */
  why?: string;
}

const PAID = "Billed per token, not your Claude plan.";

const STATES: LoginState[] = [
  {
    key: "waiting",
    title: "Waiting on a Claude Code update",
    now: {
      key: "signin",
      status: "pending",
      label: "Log in to Claude",
      detail: `Waiting for Claude Code ${MIN_CLAUDE_CODE_VERSION} or later.`,
    },
    proposed: { key: "signin", status: "pending", label: "Log in to Claude", detail: "After the update." },
    why: "The row above already names the version and holds the button.",
  },
  {
    key: "ready",
    title: "Ready to log in",
    now: {
      key: "signin",
      status: "active",
      label: "Log in to Claude",
      detail: "Sessions run on your Claude subscription.",
      cta: { label: "Log In" },
    },
    proposed: {
      key: "signin",
      status: "active",
      label: "Log in to Claude",
      detail: "Uses your Claude plan.",
      cta: { label: "Log In" },
    },
  },
  {
    key: "shell-key",
    title: "Ready to log in, shell sets an API key (the screenshot)",
    now: {
      key: "signin",
      status: "active",
      label: "Log in to Claude",
      detail: "Sessions run on your Claude subscription.",
      body: note(SHELL_NOTE),
      cta: { label: "Log In" },
    },
    proposed: {
      key: "signin",
      status: "active",
      label: "Log in to Claude",
      body: detailWithInfo("Tug doesn’t use the API key your shell sets.", SHELL_KEY_INFO),
      cta: { label: "Log In" },
    },
    why: "The line says what; the (i) says why, for whoever asks. Press it to read the suggested copy. The terminal difference moves into the popover, where it explains rather than crowds.",
  },
  {
    key: "browser",
    title: "Logging in, browser open",
    now: {
      key: "signin",
      status: "busy",
      label: "Log in to Claude",
      detail: "Use your browser to log in…",
      cta: { label: "Logging in…" },
    },
    proposed: {
      key: "signin",
      status: "busy",
      label: "Log in to Claude",
      detail: "Finish in your browser.",
      cta: { label: "Logging In…" },
    },
  },
  {
    key: "failed",
    title: "Login didn’t finish",
    now: {
      key: "signin",
      status: "error",
      label: "Log in to Claude",
      detail: "Log-in didn’t finish. The browser may have been closed.",
      cta: { label: "Try Again" },
    },
    proposed: {
      key: "signin",
      status: "error",
      label: "Log in to Claude",
      detail: "Login didn’t finish.",
      cta: { label: "Try Again" },
    },
  },
  {
    key: "offline",
    title: "Logged out and offline",
    now: {
      key: "signin",
      status: "error",
      label: offline.label,
      detail: offline.detail,
      cta: { label: offline.cta },
    },
    proposed: {
      key: "signin",
      status: "error",
      label: "Log in to Claude",
      detail: "You’re offline.",
      cta: { label: "Log In" },
    },
    why: "The label keeps the step’s name; the detail is the reason. Why a browser can’t finish offline needs no telling.",
  },
  {
    key: "probe-failed",
    title: "Couldn’t tell whether you’re logged in",
    now: {
      key: "signin",
      status: "error",
      label: probeFailed.label,
      detail: probeFailed.detail,
      cta: { label: probeFailed.cta },
    },
    proposed: {
      key: "signin",
      status: "error",
      label: "Couldn’t check your login",
      detail: "Claude Code didn’t answer.",
      cta: { label: "Try Again" },
    },
    why: "“You can keep reading your existing sessions” is true of every error state and said by none of the others.",
  },
  {
    key: "subscription",
    title: "Logged in with a subscription",
    now: nowSignedIn(SUBSCRIPTION),
    proposed: {
      key: "signin",
      status: "done",
      label: "Logged in as ken@example.com",
      detail: "Claude Max",
      secondaryCta: { label: "Log Out…" },
    },
    why: "Already good. “plan” is dropped only to match the other rows.",
  },
  {
    key: "subscription-no-email",
    title: "Logged in with a subscription, no email reported",
    now: nowSignedIn(SUBSCRIPTION_NO_EMAIL),
    proposed: {
      key: "signin",
      status: "done",
      label: "Logged in to Claude",
      detail: "Claude Max",
      secondaryCta: { label: "Log Out…" },
    },
  },
  {
    key: "console",
    title: "Console profile, over a stored subscription",
    now: nowSignedIn(CONSOLE_PROFILE),
    proposed: {
      key: "signin",
      status: "done",
      label: "Logged in with Console profile “work”",
      detail: PAID,
      secondaryCta: { label: "Log Out…" },
    },
    why: `Log Out… opens the alert that already exists; it names ${ANT_LOGOUT_COMMAND} and offers Copy. “Not your Claude plan” covers the override.`,
  },
  {
    key: "api-key",
    title: "API key in Claude Code’s settings",
    now: nowSignedIn(API_KEY),
    proposed: {
      key: "signin",
      status: "done",
      label: "Logged in with an API key",
      detail: PAID,
      secondaryCta: { label: "Log Out…" },
    },
    why: "Today this row has no button, so the steps had to live in the detail. Give it Log Out… and the alert says where the key is set.",
  },
  {
    key: "auth-token",
    title: "Auth token in Claude Code’s settings",
    now: nowSignedIn(AUTH_TOKEN),
    proposed: {
      key: "signin",
      status: "done",
      label: "Logged in with an auth token",
      detail: PAID,
      secondaryCta: { label: "Log Out…" },
    },
  },
  {
    key: "helper",
    title: "apiKeyHelper in Claude Code’s settings",
    now: nowSignedIn(KEY_HELPER),
    proposed: {
      key: "signin",
      status: "done",
      label: "Logged in with a key helper",
      detail: PAID,
      secondaryCta: { label: "Log Out…" },
    },
  },
  {
    key: "unknown",
    title: "A login Tug can’t identify",
    now: nowSignedIn(UNKNOWN),
    proposed: {
      key: "signin",
      status: "done",
      label: "Logged in to Claude",
      detail: "Tug can’t tell which account. It may be billed per token.",
      secondaryCta: { label: "Log Out…" },
    },
  },
  {
    key: "paid-confirmed",
    title: "API key, per-token billing already allowed",
    now: nowSignedIn(API_KEY, true),
    proposed: {
      key: "signin",
      status: "done",
      label: "Logged in with an API key",
      detail: PAID,
      body: note("You allowed this.", "Ask Again"),
      secondaryCta: { label: "Log Out…" },
    },
    why: "“Ask Again” says what the button does next time; “Forget Confirmation” says what it does to a record.",
  },
];

// ---------------------------------------------------------------------------
// Word counts — the bloat, measured
// ---------------------------------------------------------------------------

const NOTE_TEXT: Record<string, { now?: string; proposed?: string }> = {
  "shell-key": { now: SHELL_NOTE, proposed: "Tug doesn’t use the API key your shell sets." },
  "paid-confirmed": {
    now: "You confirmed that sessions may run on a pay-per-token login.",
    proposed: "You allowed this.",
  },
};

function words(text: string | undefined): number {
  return text ? text.split(/\s+/).filter(Boolean).length : 0;
}

function rowWords(step: SetupStepModel, extra?: string): number {
  return words(step.label) + words(step.detail) + words(extra);
}

function counts(state: LoginState): { now: number; proposed: number } {
  const extra = NOTE_TEXT[state.key] ?? {};
  return {
    now: rowWords(state.now, extra.now),
    proposed: rowWords(state.proposed, extra.proposed),
  };
}

// ---------------------------------------------------------------------------
// Spike
// ---------------------------------------------------------------------------

function Column({ heading, step }: { heading: string; step: SetupStepModel }): React.ReactElement {
  return (
    <div className="sp-login-copy-column">
      <TugLabel size="2xs" emphasis="calm">{heading}</TugLabel>
      <ol className="sp-configure-tug-steps">
        <SetupStepRow step={step} />
      </ol>
    </div>
  );
}

function SpikeLoginCopy(): React.ReactElement {
  const total = STATES.reduce(
    (sum, state) => {
      const c = counts(state);
      return { now: sum.now + c.now, proposed: sum.proposed + c.proposed };
    },
    { now: 0, proposed: 0 },
  );
  return (
    <div className="sp-content">
      <section className="sp-section">
        <h2 className="sp-section-title">The login row, every state</h2>
        <TugLabel size="2xs" emphasis="calm">
          {`Left is today’s copy, computed by the shipping helpers. Right is the rewrite. ${total.now} words across ${STATES.length} states becomes ${total.proposed}.`}
        </TugLabel>
      </section>
      {STATES.map((state) => {
        const c = counts(state);
        return (
          <section key={state.key} className="sp-section sp-login-copy-state">
            <div className="sp-login-copy-state-head">
              <h3 className="sp-login-copy-state-title">{state.title}</h3>
              <span className="sp-login-copy-count">{`${c.now} → ${c.proposed} words`}</span>
            </div>
            <div className="sp-login-copy-pair">
              <Column heading="Now" step={state.now} />
              <Column heading="Proposed" step={state.proposed} />
            </div>
            {state.why && <p className="sp-login-copy-why">{state.why}</p>}
          </section>
        );
      })}
    </div>
  );
}

export const spike: SpikeDef = {
  name: "login-copy",
  title: "Login Copy",
  blurb: "How short can Configure Tug’s login row say what it has to say? Every state, today’s copy beside a rewrite.",
  icon: "LogIn",
  component: () => <SpikeLoginCopy />,
};
