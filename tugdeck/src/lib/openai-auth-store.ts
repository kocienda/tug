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
  /** The last sign-in from this page ended without a sign-in. */
  signInFailed: boolean;
  /**
   * OpenAI's one-time notice is owed: the sign-in this page started was the
   * first to store a credential on this machine ([B23]). Cleared when the
   * user dismisses it.
   */
  firstSignInNotice: boolean;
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
  signInFailed: false,
  firstSignInNotice: false,
};

class OpenaiAuthStore extends Subscribable {
  private _snapshot: OpenaiAuthSnapshot = INITIAL;

  getSnapshot = (): OpenaiAuthSnapshot => this._snapshot;

  applyVersion(installed: string | null, floor: string | null): void {
    this._snapshot = { ...this._snapshot, installed, floor, versionProbed: true };
    this.notify();
  }

  /**
   * An `openai_auth_result`. When a sign-in from this page was waiting, this
   * answer is its outcome: a sign-in that did not land marks the row failed,
   * and a first one owes the notice. Only the page that pressed the button
   * shows the notice, so a page with no sign-in row never holds one to pop
   * later.
   */
  applyAuth(
    signedIn: boolean | null,
    email: string | null,
    planType: string | null,
    reason: string | null = null,
    firstSignIn = false,
  ): void {
    const answered = this._snapshot.signingIn;
    this._snapshot = {
      ...this._snapshot,
      signedIn,
      email,
      planType,
      reason: signedIn === true ? null : reason,
      authProbed: true,
      signingIn: false,
      signInFailed: answered ? signedIn !== true : signedIn === true ? false : this._snapshot.signInFailed,
      firstSignInNotice:
        this._snapshot.firstSignInNotice || (answered && signedIn === true && firstSignIn),
    };
    this.notify();
  }

  /** A Continue with ChatGPT press: the row waits on the browser. */
  setSigningIn(): void {
    this._snapshot = { ...this._snapshot, signingIn: true, signInFailed: false };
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

/** Apply an `openai_auth_result` CONTROL payload (`{signedIn, reason, email, planType, firstSignIn}`). */
export function applyOpenaiAuthPayload(payload: Record<string, unknown>): void {
  const signedIn = typeof payload.signedIn === "boolean" ? payload.signedIn : null;
  openaiAuthStore.applyAuth(
    signedIn,
    str(payload.email),
    str(payload.planType),
    str(payload.reason),
    payload.firstSignIn === true,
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
