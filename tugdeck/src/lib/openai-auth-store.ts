/**
 * openai-auth-store.ts — what the deck knows of OpenAI Codex on this machine:
 * whether `codex` is installed and how new it is, whether the user is signed
 * in with ChatGPT, and the account's listed models.
 *
 * Fed by three CONTROL answers — `codex_version_result`, `openai_auth_result`
 * and `openai_models_result` — which the deck asks for when it connects, as it
 * asks Claude's. No surface here ever holds a token: tugcast's answers carry
 * none. The listed models are kept as Codex's catalog, so AI Model Settings
 * can offer them before any Codex session has run.
 *
 * **Laws:** [L02] external state enters React through `useSyncExternalStore`.
 *
 * @module lib/openai-auth-store
 */

import { useSyncExternalStore } from "@/lib/gesture-scope";
import { Subscribable } from "@/lib/subscribable";
import { persistModelCatalog } from "@/lib/model-catalog";
import type { CapabilityModel } from "@/lib/session-metadata-store";

export interface OpenaiAuthSnapshot {
  /** The installed `codex` version, or `null` when none is installed. */
  installed: string | null;
  /** The oldest `codex` Tug runs against. */
  floor: string | null;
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
  versionProbed: false,
  signedIn: null,
  email: null,
  planType: null,
  reason: null,
  authProbed: false,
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

/** What the store needs of the connection: a send that says whether it went, and the disconnect watch. */
export interface SignInConnection {
  trySendControlFrame(action: "openai_sign_in" | "openai_sign_in_cancel"): boolean;
  onDisconnectState(callback: (state: { disconnected: boolean }) => void): () => void;
}

/** tugcast's error, as the row's sentence: capitalised and ended. */
function sentence(error: string): string {
  const s = error.charAt(0).toUpperCase() + error.slice(1);
  return /[.!?]$/.test(s) ? s : `${s}.`;
}

class OpenaiAuthStore extends Subscribable {
  private _snapshot: OpenaiAuthSnapshot = INITIAL;
  /** The busy state's own deadline and disconnect watch, while it waits. */
  private _deadline: ReturnType<typeof setTimeout> | null = null;
  private _unwatchConnection: (() => void) | null = null;

  getSnapshot = (): OpenaiAuthSnapshot => this._snapshot;

  /** Stop the deadline and the disconnect watch: the wait is over. */
  private _endWait(): void {
    if (this._deadline !== null) clearTimeout(this._deadline);
    this._deadline = null;
    this._unwatchConnection?.();
    this._unwatchConnection = null;
  }

  /** Start (or restart) the deadline, and watch the connection once. */
  private _startWait(connection: SignInConnection | null, deadlineMs: number): void {
    if (this._deadline !== null) clearTimeout(this._deadline);
    this._deadline = setTimeout(() => this.stopWaiting(SIGN_IN_DEADLINE_PASSED), deadlineMs);
    if (this._unwatchConnection === null && connection !== null) {
      this._unwatchConnection = connection.onDisconnectState((state) => {
        if (state.disconnected) this.stopWaiting(SIGN_IN_CONNECTION_LOST);
      });
    }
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

  applyVersion(installed: string | null, floor: string | null): void {
    this._snapshot = { ...this._snapshot, installed, floor, versionProbed: true };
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
  ): void {
    const status = {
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

  /** Test-only: back to nothing known. */
  _resetForTest(): void {
    this._endWait();
    this._snapshot = INITIAL;
    this.notify();
  }
}

export const openaiAuthStore = new OpenaiAuthStore();

export function useOpenaiAuth(): OpenaiAuthSnapshot {
  return useSyncExternalStore(openaiAuthStore.subscribe, openaiAuthStore.getSnapshot);
}

const str = (v: unknown): string | null => (typeof v === "string" && v.length > 0 ? v : null);

/** Apply a `codex_version_result` CONTROL payload (`{installed, floor, latest, path}`). */
export function applyCodexVersionPayload(payload: Record<string, unknown>): void {
  openaiAuthStore.applyVersion(str(payload.installed), str(payload.floor));
}

/**
 * Apply an `openai_auth_result` CONTROL payload (`{signedIn, reason, email,
 * planType}`, and on a reply that answers a sign-in `signIn`, with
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
  );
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
 * signed in with ChatGPT. When it cannot, the reason is the one thing to do
 * next, in the order the user must do them.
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
  if (snapshot.signedIn !== true) return { available: false, reason: "Sign in with ChatGPT" };
  return { available: true };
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
  if (snapshot.signedIn !== true) return "Sign in";
  return null;
}
