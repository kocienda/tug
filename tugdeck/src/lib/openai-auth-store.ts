/**
 * openai-auth-store.ts — what the deck knows of OpenAI Codex on this machine:
 * whether `codex` is installed and how new it is, whether the user is signed
 * in with ChatGPT, whether an API key is stored, which of the two accounts
 * Codex sessions run on, and the account's listed models.
 *
 * Fed by three CONTROL answers — `codex_version_result`, `openai_auth_result`
 * and `openai_models_result` — which the deck asks for when it connects, as it
 * asks Claude's. No surface here ever holds a token: tugcast's answers carry
 * none. The listed models are kept as Codex's catalog, so AI Model Settings
 * can offer them before any Codex session has run.
 *
 * An API key passes through {@link OpenaiAuthStore.requestAddKey} on its way
 * to tugcast and is never kept here: the snapshot holds its last four
 * characters, as tugcast tells them. `openai_account_result` answers a change
 * to the accounts, and only the page that asked reads it as its own.
 *
 * **Laws:** [L02] external state enters React through `useSyncExternalStore`.
 *
 * @module lib/openai-auth-store
 */

import { useSyncExternalStore } from "@/lib/gesture-scope";
import { Subscribable } from "@/lib/subscribable";
import { persistModelCatalog } from "@/lib/model-catalog";
import type { CapabilityModel } from "@/lib/session-metadata-store";

/** The accounts a Codex session can run on: the ChatGPT plan, or an API key. */
export type OpenaiAccount = "plan" | "key";

/** A change to the accounts, by the name tugcast answers it with. */
export type AccountRequest = "add_key" | "remove_key" | "choose";

/** A change that was not made, and why, as a sentence. */
export interface AccountError {
  request: AccountRequest;
  message: string;
}

/** What an `openai_auth_result` says of the accounts beside the sign-in. */
export interface AccountStatus {
  account: OpenaiAccount | null;
  keyLastFour: string | null;
  environmentKey: boolean;
}

export interface OpenaiAuthSnapshot {
  /** The installed `codex` version, or `null` when none is installed. */
  installed: string | null;
  /** The oldest `codex` Tug runs against. */
  floor: string | null;
  /**
   * The one command that installs `codex` on this Mac, or updates the one
   * here; `null` when there is nothing to run. tugcast chooses it.
   */
  command: string | null;
  /** True once a `codex_version_result` has landed. */
  versionProbed: boolean;
  /** Whether a ChatGPT sign-in with plan usage is held; `null` when the check failed. */
  signedIn: boolean | null;
  /** The signed-in account's email, when known. */
  email: string | null;
  /** The account's plan, when known. */
  planType: string | null;
  /**
   * Why the user is not signed in, as tugcast said it: `signed_out`,
   * `no_plan_usage` (signed in, but the account has no plan Codex runs on) or
   * `probe_failed`. `null` when signed in or not yet probed.
   */
  reason: string | null;
  /** True once an `openai_auth_result` has landed. */
  authProbed: boolean;
  /** What Codex sessions run on; `null` when the chosen account cannot be used. */
  account: OpenaiAccount | null;
  /** The end of the stored API key; `null` when none is stored. */
  keyLastFour: string | null;
  /** `OPENAI_API_KEY` is set where tugcast runs. Tug does not use it. */
  environmentKey: boolean;
  /** A key sent from this page is being checked. */
  addingKey: boolean;
  /** The key this page added was stored without OpenAI having confirmed it. */
  keyUnchecked: boolean;
  /** Why this page's last change to the accounts was not made; `null` when it was. */
  accountError: AccountError | null;
  /** A Continue with ChatGPT press from this page is waiting on the browser. */
  signingIn: boolean;
  /**
   * The press found a sign-in already waiting, whose page tugcast brought
   * forward: the row says to finish it there.
   */
  signInAlreadyOpen: boolean;
  /** The last sign-in from this page ended without a sign-in. */
  signInFailed: boolean;
  /** Why it ended, as a sentence, when that is known. */
  signInError: string | null;
  /**
   * OpenAI's one-time notice is owed: the sign-in this page started was the
   * first to store a credential on this machine ([B23]). Cleared when the
   * user dismisses it.
   */
  firstSignInNotice: boolean;
}

/** What an `openai_auth_result` that answers a sign-in says of it. */
export interface SignInAnswer {
  /** The sign-in was the first to store a credential on this machine. */
  first?: boolean;
  /** tugcast's reason the sign-in did not finish. */
  error?: string | null;
  /** The user cancelled it. */
  cancelled?: boolean;
  /** A sign-in was already waiting, and its page was brought forward. */
  signInOpen?: boolean;
}

const INITIAL: OpenaiAuthSnapshot = {
  installed: null,
  floor: null,
  command: null,
  versionProbed: false,
  signedIn: null,
  email: null,
  planType: null,
  reason: null,
  authProbed: false,
  account: null,
  keyLastFour: null,
  environmentKey: false,
  addingKey: false,
  keyUnchecked: false,
  accountError: null,
  signingIn: false,
  signInAlreadyOpen: false,
  signInFailed: false,
  signInError: null,
  firstSignInNotice: false,
};

/**
 * How long the row waits on a sign-in before it stops waiting: tugcast's own
 * wait for the browser (five minutes) and a margin for its answer to arrive.
 * Past it the answer was lost, and the row offers the sign-in again.
 */
export const SIGN_IN_DEADLINE_MS = 330_000;

/** The sentences a sign-in ends on when tugcast is not the one ending it. */
export const SIGN_IN_NOT_CONNECTED = "Tug isn’t connected, so the sign-in couldn’t start.";
export const SIGN_IN_CONNECTION_LOST = "The connection to Tug was lost during the sign-in.";
export const SIGN_IN_DEADLINE_PASSED = "No answer came back from the sign-in.";

/**
 * How long the row waits on a key being checked: tugcast gives OpenAI thirty
 * seconds, and the rest is for its answer to arrive.
 */
export const ADD_KEY_DEADLINE_MS = 45_000;

/** The sentences a change to the accounts ends on when tugcast did not answer it. */
export const ACCOUNT_NOT_CONNECTED = "Tug isn’t connected, so nothing was changed.";
export const ADD_KEY_CONNECTION_LOST = "The connection to Tug was lost while the key was being checked.";
export const ADD_KEY_DEADLINE_PASSED = "No answer came back about the key.";

/** What the store needs of the connection: a send that says whether it went, and the disconnect watch. */
export interface SignInConnection {
  trySendControlFrame(
    action:
      | "openai_sign_in"
      | "openai_sign_in_cancel"
      | "openai_add_key"
      | "openai_remove_key"
      | "openai_choose_account",
    params?: Record<string, unknown>,
  ): boolean;
  onDisconnectState(callback: (state: { disconnected: boolean }) => void): () => void;
}

/** tugcast's error, as the row's sentence: capitalised and ended. */
function sentence(error: string): string {
  const s = error.charAt(0).toUpperCase() + error.slice(1);
  return /[.!?]$/.test(s) ? s : `${s}.`;
}

/** A busy state's own deadline and disconnect watch, while it waits. */
class AnswerWait {
  private _deadline: ReturnType<typeof setTimeout> | null = null;
  private _unwatchConnection: (() => void) | null = null;

  /** The wait is over. */
  end(): void {
    if (this._deadline !== null) clearTimeout(this._deadline);
    this._deadline = null;
    this._unwatchConnection?.();
    this._unwatchConnection = null;
  }

  /** Start (or restart) the deadline, and watch the connection once. */
  start(
    connection: SignInConnection | null,
    deadlineMs: number,
    stop: (why: "deadline" | "disconnected") => void,
  ): void {
    if (this._deadline !== null) clearTimeout(this._deadline);
    this._deadline = setTimeout(() => stop("deadline"), deadlineMs);
    if (this._unwatchConnection === null && connection !== null) {
      this._unwatchConnection = connection.onDisconnectState((state) => {
        if (state.disconnected) stop("disconnected");
      });
    }
  }
}

/** A refusal tugcast named, as the row's sentence. */
function accountRefusal(code: string | null, error: string | null): string {
  switch (code) {
    case "not_a_key":
      return "That isn’t an OpenAI API key.";
    case "key_refused":
      return "OpenAI didn’t accept that key.";
    default:
      return error === null ? "The change couldn’t be made." : sentence(error);
  }
}

class OpenaiAuthStore extends Subscribable {
  private _snapshot: OpenaiAuthSnapshot = INITIAL;
  private readonly _signInWait = new AnswerWait();
  private readonly _keyWait = new AnswerWait();
  /** The change this page asked for and has not been answered on. */
  private _asked: AccountRequest | null = null;
  /** The key was stored, and the status that names it is still to come. */
  private _keyStored = false;

  getSnapshot = (): OpenaiAuthSnapshot => this._snapshot;

  /** Stop the deadline and the disconnect watch: the wait is over. */
  private _endWait(): void {
    this._signInWait.end();
  }

  /** Start (or restart) the deadline, and watch the connection once. */
  private _startWait(connection: SignInConnection | null, deadlineMs: number): void {
    this._signInWait.start(connection, deadlineMs, (why) =>
      this.stopWaiting(why === "deadline" ? SIGN_IN_DEADLINE_PASSED : SIGN_IN_CONNECTION_LOST),
    );
  }

  /**
   * A Continue with ChatGPT press: ask tugcast to sign in, and wait on the
   * browser with a deadline of its own and an eye on the connection. With no
   * connection the press states that, and nothing waits.
   */
  requestSignIn(connection: SignInConnection | null, deadlineMs = SIGN_IN_DEADLINE_MS): void {
    if (connection === null || !connection.trySendControlFrame("openai_sign_in")) {
      this._endWait();
      this._snapshot = {
        ...this._snapshot,
        signingIn: false,
        signInAlreadyOpen: false,
        signInFailed: true,
        signInError: SIGN_IN_NOT_CONNECTED,
      };
      this.notify();
      return;
    }
    this.setSigningIn();
    this._startWait(connection, deadlineMs);
  }

  /**
   * The row's Cancel: ask tugcast to end the sign-in, and give the row back
   * now. A cancel is not a failure, and tugcast's answer to it changes nothing
   * more.
   */
  cancelSignIn(connection: SignInConnection | null): void {
    connection?.trySendControlFrame("openai_sign_in_cancel");
    this._endWait();
    if (!this._snapshot.signingIn) return;
    this._snapshot = {
      ...this._snapshot,
      signingIn: false,
      signInAlreadyOpen: false,
      signInFailed: false,
      signInError: null,
    };
    this.notify();
  }

  /**
   * The wait ended without tugcast's answer: the deadline passed or the
   * connection was lost. The row offers the sign-in again, saying why. A
   * no-op when no sign-in is waiting.
   */
  stopWaiting(why: string): void {
    this._endWait();
    if (!this._snapshot.signingIn) return;
    this._snapshot = {
      ...this._snapshot,
      signingIn: false,
      signInAlreadyOpen: false,
      signInFailed: true,
      signInError: why,
    };
    this.notify();
  }

  applyVersion(installed: string | null, floor: string | null, command: string | null): void {
    this._snapshot = { ...this._snapshot, installed, floor, command, versionProbed: true };
    this.notify();
  }

  /**
   * An `openai_auth_result`. Only one that carries an `answer` is the outcome
   * of a sign-in: a status read is broadcast to every page whenever any page
   * asks, so it updates what is known, and a page waiting on the browser goes
   * on waiting. When a sign-in from this page was waiting, its answer settles
   * the row: one that did not land marks it failed, and a first one owes the
   * notice. Only the page that pressed the button shows the notice, so a page
   * with no sign-in row never holds one to pop later.
   */
  applyAuth(
    signedIn: boolean | null,
    email: string | null,
    planType: string | null,
    reason: string | null = null,
    answer: SignInAnswer | null = null,
    accounts: AccountStatus = { account: null, keyLastFour: null, environmentKey: false },
  ): void {
    // The status that follows a stored key ends its wait, so the row goes from
    // checking to the key with nothing between.
    if (this._keyStored) this._endKeyWait();
    const status = {
      ...accounts,
      addingKey: this._keyWaiting,
      keyUnchecked: this._snapshot.keyUnchecked && accounts.keyLastFour !== null,
      // A key come or gone leaves an earlier refusal with nothing to say.
      accountError:
        accounts.keyLastFour === this._snapshot.keyLastFour ? this._snapshot.accountError : null,
      signedIn,
      email,
      planType,
      reason: signedIn === true ? null : reason,
      authProbed: true,
    };
    const waiting = this._snapshot.signingIn;
    if (waiting && answer === null) {
      this._snapshot = { ...this._snapshot, ...status };
      this.notify();
      return;
    }
    // A sign-in was already waiting: this press is answered by that one, so
    // the row keeps waiting, now saying where.
    if (waiting && answer?.signInOpen === true) {
      this._snapshot = { ...this._snapshot, ...status, signInAlreadyOpen: true };
      this._startWait(null, SIGN_IN_DEADLINE_MS);
      this.notify();
      return;
    }
    // A cancel ends the sign-in and is not a failure.
    const failed = waiting && signedIn !== true && answer?.cancelled !== true;
    this._endWait();
    this._snapshot = {
      ...this._snapshot,
      ...status,
      signingIn: false,
      signInAlreadyOpen: false,
      signInFailed: waiting ? failed : signedIn === true ? false : this._snapshot.signInFailed,
      signInError: waiting
        ? failed && answer?.error
          ? sentence(answer.error)
          : null
        : signedIn === true
          ? null
          : this._snapshot.signInError,
      firstSignInNotice:
        this._snapshot.firstSignInNotice || (waiting && signedIn === true && answer?.first === true),
    };
    this.notify();
  }

  /** The row waits on the browser. {@link requestSignIn} is the press; this is its state alone. */
  setSigningIn(): void {
    this._snapshot = {
      ...this._snapshot,
      signingIn: true,
      signInAlreadyOpen: false,
      signInFailed: false,
      signInError: null,
    };
    this.notify();
  }

  /** The user has read OpenAI's one-time notice. */
  dismissFirstSignInNotice(): void {
    if (!this._snapshot.firstSignInNotice) return;
    this._snapshot = { ...this._snapshot, firstSignInNotice: false };
    this.notify();
  }

  private _keyWaiting = false;

  private _endKeyWait(): void {
    this._keyWait.end();
    this._keyWaiting = false;
    this._keyStored = false;
  }

  /** Send one change to the accounts. Returns whether it went. */
  private _ask(
    connection: SignInConnection | null,
    request: AccountRequest,
    send: (connection: SignInConnection) => boolean,
  ): boolean {
    const sent = connection !== null && send(connection);
    this._asked = sent ? request : null;
    this._keyWaiting = sent && request === "add_key";
    this._snapshot = {
      ...this._snapshot,
      addingKey: this._keyWaiting,
      keyUnchecked: request === "add_key" ? false : this._snapshot.keyUnchecked,
      accountError: sent ? null : { request, message: ACCOUNT_NOT_CONNECTED },
    };
    this.notify();
    return sent;
  }

  /**
   * Send a pasted key to tugcast, which checks and stores it. The key is
   * passed on and not kept; `true` says it went, and the field that held it
   * can be emptied.
   */
  requestAddKey(
    connection: SignInConnection | null,
    key: string,
    deadlineMs = ADD_KEY_DEADLINE_MS,
  ): boolean {
    this._endKeyWait();
    const sent = this._ask(connection, "add_key", (c) => c.trySendControlFrame("openai_add_key", { key }));
    if (sent) {
      this._keyWait.start(connection, deadlineMs, (why) =>
        this._stopAddingKey(why === "deadline" ? ADD_KEY_DEADLINE_PASSED : ADD_KEY_CONNECTION_LOST),
      );
    }
    return sent;
  }

  /** The wait on a key ended without tugcast's answer. */
  private _stopAddingKey(message: string): void {
    this._endKeyWait();
    this._asked = null;
    this._snapshot = {
      ...this._snapshot,
      addingKey: false,
      accountError: { request: "add_key", message },
    };
    this.notify();
  }

  /** Remove the stored key. */
  removeKey(connection: SignInConnection | null): void {
    this._ask(connection, "remove_key", (c) => c.trySendControlFrame("openai_remove_key"));
  }

  /** Make `account` what Codex sessions run on. */
  chooseAccount(connection: SignInConnection | null, account: OpenaiAccount): void {
    this._ask(connection, "choose", (c) => c.trySendControlFrame("openai_choose_account", { account }));
  }

  /**
   * An `openai_account_result`. Every page hears it, and only the one that
   * asked for that change reads it. The state it left arrives after it, as an
   * `openai_auth_result`.
   */
  applyAccountAnswer(answer: { request: string | null; refusal: string | null; unchecked: boolean }): void {
    const request = this._asked;
    if (request === null || answer.request !== request) return;
    this._asked = null;
    if (answer.refusal !== null) {
      if (request === "add_key") this._endKeyWait();
      this._snapshot = {
        ...this._snapshot,
        addingKey: this._keyWaiting,
        accountError: { request, message: answer.refusal },
      };
      this.notify();
      return;
    }
    if (request !== "add_key") return;
    this._keyStored = true;
    this._snapshot = { ...this._snapshot, keyUnchecked: answer.unchecked };
    this.notify();
  }

  /** Test-only: back to nothing known. */
  _resetForTest(): void {
    this._endWait();
    this._endKeyWait();
    this._asked = null;
    this._snapshot = INITIAL;
    this.notify();
  }
}

export const openaiAuthStore = new OpenaiAuthStore();

export function useOpenaiAuth(): OpenaiAuthSnapshot {
  return useSyncExternalStore(openaiAuthStore.subscribe, openaiAuthStore.getSnapshot);
}

const str = (v: unknown): string | null => (typeof v === "string" && v.length > 0 ? v : null);

/** Apply a `codex_version_result` CONTROL payload (`{installed, floor, latest, path, command}`). */
export function applyCodexVersionPayload(payload: Record<string, unknown>): void {
  openaiAuthStore.applyVersion(str(payload.installed), str(payload.floor), str(payload.command));
}

/**
 * Apply an `openai_auth_result` CONTROL payload (`{signedIn, reason, email,
 * planType, account, keyLastFour, environmentKey}`, where the first four are
 * the ChatGPT sign-in's alone; and on a reply that answers a sign-in `signIn`, with
 * `firstSignIn`, `error`, `cancelled`, or `signInOpen` when a sign-in was
 * already waiting).
 */
export function applyOpenaiAuthPayload(payload: Record<string, unknown>): void {
  const signedIn = typeof payload.signedIn === "boolean" ? payload.signedIn : null;
  openaiAuthStore.applyAuth(
    signedIn,
    str(payload.email),
    str(payload.planType),
    str(payload.reason),
    payload.signIn === true
      ? {
          first: payload.firstSignIn === true,
          error: str(payload.error),
          cancelled: payload.cancelled === true,
          signInOpen: payload.signInOpen === true,
        }
      : null,
    {
      account: payload.account === "plan" || payload.account === "key" ? payload.account : null,
      keyLastFour: str(payload.keyLastFour),
      environmentKey: payload.environmentKey === true,
    },
  );
}

/**
 * Apply an `openai_account_result` CONTROL payload (`{request, ok}`, with
 * `code` and `error` when the change was refused, or `unchecked` when a key
 * was stored that OpenAI could not be asked about).
 */
export function applyOpenaiAccountPayload(payload: Record<string, unknown>): void {
  openaiAuthStore.applyAccountAnswer({
    request: str(payload.request),
    refusal: payload.ok === true ? null : accountRefusal(str(payload.code), str(payload.error)),
    unchecked: str(payload.unchecked) !== null,
  });
}

/**
 * Apply an `openai_models_result` CONTROL payload: keep its listed models as
 * Codex's catalog. An empty list (a failed listing) leaves the catalog held.
 */
export function applyOpenaiModelsPayload(payload: Record<string, unknown>): void {
  if (!Array.isArray(payload.models)) return;
  const models = payload.models.filter(
    (m): m is CapabilityModel =>
      typeof m === "object" &&
      m !== null &&
      typeof (m as CapabilityModel).value === "string" &&
      typeof (m as CapabilityModel).displayName === "string",
  );
  persistModelCatalog(models, "codex");
}

/**
 * Compare two dotted versions numerically (`0.166.0` vs `0.179.0`): negative
 * when `a` is older, zero when equal, positive when newer. A missing part
 * reads as 0; anything after a `-` is ignored.
 */
export function compareDottedVersions(a: string, b: string): number {
  const parts = (v: string) => v.split("-")[0]!.split(".").map((p) => Number.parseInt(p, 10) || 0);
  const pa = parts(a);
  const pb = parts(b);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

/** Whether a session can run on Codex here, and if not, what is missing. */
export type CodexAvailability = { available: true } | { available: false; reason: string };

/**
 * Whether OpenAI Codex can be chosen: installed, at or above the floor, and
 * with an account in use, the ChatGPT plan or an API key. When it cannot, the
 * reason is the one thing to do next, in the order the user must do them.
 */
export function codexAvailability(snapshot: OpenaiAuthSnapshot): CodexAvailability {
  if (!snapshot.versionProbed) return { available: false, reason: "Checking for Codex…" };
  if (snapshot.installed === null) return { available: false, reason: "Install Codex" };
  if (snapshot.floor !== null && compareDottedVersions(snapshot.installed, snapshot.floor) < 0) {
    return {
      available: false,
      reason: `Codex ${snapshot.installed} is older than ${snapshot.floor}`,
    };
  }
  if (snapshot.account === null) {
    return {
      available: false,
      reason: hasAccountToChoose(snapshot)
        ? "Choose an OpenAI account"
        : "Sign in with ChatGPT or add an API key",
    };
  }
  return { available: true };
}

/** Whether an account is here to be chosen, when none is in use. */
function hasAccountToChoose(snapshot: OpenaiAuthSnapshot): boolean {
  return snapshot.signedIn === true || snapshot.keyLastFour !== null;
}

/**
 * Why OpenAI Codex cannot be chosen, in the two or three words a badge's
 * second line holds; `null` when it can. The same order as
 * {@link codexAvailability}, whose reason is the long form.
 */
export function codexUnavailableShort(snapshot: OpenaiAuthSnapshot): string | null {
  if (!snapshot.versionProbed) return "Checking…";
  if (snapshot.installed === null) return "Not installed";
  if (snapshot.floor !== null && compareDottedVersions(snapshot.installed, snapshot.floor) < 0) {
    return "Update needed";
  }
  if (snapshot.account === null) return hasAccountToChoose(snapshot) ? "Choose account" : "Sign in";
  return null;
}
