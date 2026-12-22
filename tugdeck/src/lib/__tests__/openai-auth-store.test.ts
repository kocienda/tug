/**
 * The OpenAI auth store's sign-in outcome: a press from this page waits on the
 * browser, the answer settles it, and only the sign-in this page started can
 * owe OpenAI's one-time notice ([B23]).
 */

import { afterEach, describe, expect, test } from "bun:test";

import {
  applyOpenaiAuthPayload,
  openaiAuthStore,
  SIGN_IN_CONNECTION_LOST,
  SIGN_IN_DEADLINE_PASSED,
  SIGN_IN_NOT_CONNECTED,
  type SignInConnection,
} from "../openai-auth-store";

afterEach(() => openaiAuthStore._resetForTest());

describe("the ChatGPT sign-in outcome", () => {
  test("a first sign-in from this page owes the notice, until it is dismissed", () => {
    openaiAuthStore.setSigningIn();
    expect(openaiAuthStore.getSnapshot().signingIn).toBe(true);
    applyOpenaiAuthPayload({ signIn: true, signedIn: true, email: "a@example.com", planType: "plus", firstSignIn: true });
    const s = openaiAuthStore.getSnapshot();
    expect(s.signingIn).toBe(false);
    expect(s.signedIn).toBe(true);
    expect(s.firstSignInNotice).toBe(true);
    openaiAuthStore.dismissFirstSignInNotice();
    expect(openaiAuthStore.getSnapshot().firstSignInNotice).toBe(false);
  });

  test("a first sign-in another page started owes this page nothing", () => {
    applyOpenaiAuthPayload({ signIn: true, signedIn: true, firstSignIn: true });
    expect(openaiAuthStore.getSnapshot().firstSignInNotice).toBe(false);
  });

  test("a sign-in that did not land marks the row failed, and keeps the reason", () => {
    openaiAuthStore.setSigningIn();
    applyOpenaiAuthPayload({ signIn: true, signedIn: false, reason: "no_plan_usage" });
    const s = openaiAuthStore.getSnapshot();
    expect(s.signInFailed).toBe(true);
    expect(s.reason).toBe("no_plan_usage");
    openaiAuthStore.setSigningIn();
    expect(openaiAuthStore.getSnapshot().signInFailed).toBe(false);
  });

  test("a plain check does not mark a failure", () => {
    applyOpenaiAuthPayload({ signedIn: false, reason: "signed_out" });
    expect(openaiAuthStore.getSnapshot().signInFailed).toBe(false);
  });
});

/** A connection the test drives: what was sent, and a disconnect to fire. */
function fakeConnection(open = true): SignInConnection & {
  sent: string[];
  watchers: number;
  drop(): void;
} {
  const callbacks = new Set<(state: { disconnected: boolean }) => void>();
  return {
    sent: [],
    get watchers() {
      return callbacks.size;
    },
    trySendControlFrame(action) {
      if (!open) return false;
      this.sent.push(action);
      return true;
    },
    onDisconnectState(callback) {
      callbacks.add(callback);
      return () => callbacks.delete(callback);
    },
    drop() {
      for (const callback of [...callbacks]) callback({ disconnected: true });
    },
  };
}

describe("the sign-in never strands its row", () => {
  test("a status reply another page asked for does not end the wait", () => {
    const connection = fakeConnection();
    openaiAuthStore.requestSignIn(connection);
    // A page opening asks for the state, and the reply reaches every page.
    applyOpenaiAuthPayload({ signedIn: false, reason: "signed_out" });
    let s = openaiAuthStore.getSnapshot();
    expect(s.signingIn).toBe(true);
    expect(s.signInFailed).toBe(false);
    expect(s.reason).toBe("signed_out");
    expect(connection.watchers).toBe(1);
    applyOpenaiAuthPayload({ signIn: true, signedIn: true, firstSignIn: true });
    s = openaiAuthStore.getSnapshot();
    expect(s.signingIn).toBe(false);
    expect(s.signedIn).toBe(true);
    expect(s.firstSignInNotice).toBe(true);
  });

  test("a press asks tugcast and waits, watching the connection", () => {
    const connection = fakeConnection();
    openaiAuthStore.requestSignIn(connection);
    expect(connection.sent).toEqual(["openai_sign_in"]);
    expect(openaiAuthStore.getSnapshot().signingIn).toBe(true);
    expect(connection.watchers).toBe(1);
  });

  test("a press with no connection says so, and nothing waits", () => {
    openaiAuthStore.requestSignIn(null);
    let s = openaiAuthStore.getSnapshot();
    expect(s.signingIn).toBe(false);
    expect(s.signInFailed).toBe(true);
    expect(s.signInError).toBe(SIGN_IN_NOT_CONNECTED);
    // A connection whose socket is not open is no connection.
    openaiAuthStore.requestSignIn(fakeConnection(false));
    s = openaiAuthStore.getSnapshot();
    expect(s.signingIn).toBe(false);
    expect(s.signInError).toBe(SIGN_IN_NOT_CONNECTED);
  });

  test("a lost connection ends the wait and says why", () => {
    const connection = fakeConnection();
    openaiAuthStore.requestSignIn(connection);
    connection.drop();
    const s = openaiAuthStore.getSnapshot();
    expect(s.signingIn).toBe(false);
    expect(s.signInFailed).toBe(true);
    expect(s.signInError).toBe(SIGN_IN_CONNECTION_LOST);
    expect(connection.watchers).toBe(0);
  });

  test("the wait has its own deadline", async () => {
    const connection = fakeConnection();
    openaiAuthStore.requestSignIn(connection, 0);
    await new Promise((resolve) => setTimeout(resolve, 0));
    const s = openaiAuthStore.getSnapshot();
    expect(s.signingIn).toBe(false);
    expect(s.signInError).toBe(SIGN_IN_DEADLINE_PASSED);
    expect(connection.watchers).toBe(0);
  });

  test("the answer ends the wait, and a late deadline changes nothing", () => {
    const connection = fakeConnection();
    openaiAuthStore.requestSignIn(connection);
    applyOpenaiAuthPayload({ signIn: true, signedIn: true, email: "a@example.com" });
    expect(connection.watchers).toBe(0);
    openaiAuthStore.stopWaiting(SIGN_IN_DEADLINE_PASSED);
    const s = openaiAuthStore.getSnapshot();
    expect(s.signedIn).toBe(true);
    expect(s.signInFailed).toBe(false);
  });

  test("tugcast's reason is the row's sentence", () => {
    openaiAuthStore.requestSignIn(fakeConnection());
    applyOpenaiAuthPayload({
      signIn: true,
      signedIn: false,
      reason: "signed_out",
      error: "the sign-in was declined; nothing was changed",
    });
    const s = openaiAuthStore.getSnapshot();
    expect(s.signInFailed).toBe(true);
    expect(s.signInError).toBe("The sign-in was declined; nothing was changed.");
  });

  test("Cancel asks tugcast to end it and gives the row back, with no failure", () => {
    const connection = fakeConnection();
    openaiAuthStore.requestSignIn(connection);
    openaiAuthStore.cancelSignIn(connection);
    expect(connection.sent).toEqual(["openai_sign_in", "openai_sign_in_cancel"]);
    let s = openaiAuthStore.getSnapshot();
    expect(s.signingIn).toBe(false);
    expect(s.signInFailed).toBe(false);
    expect(connection.watchers).toBe(0);
    // tugcast's answer to the cancel changes nothing more.
    applyOpenaiAuthPayload({
      signIn: true,
      signedIn: false,
      reason: "signed_out",
      cancelled: true,
      error: "the sign-in was cancelled; nothing was changed",
    });
    s = openaiAuthStore.getSnapshot();
    expect(s.signInFailed).toBe(false);
    expect(s.signInError).toBeNull();
  });

  test("a cancel tugcast reports is not a failure either", () => {
    openaiAuthStore.requestSignIn(fakeConnection());
    applyOpenaiAuthPayload({ signIn: true, signedIn: false, reason: "signed_out", cancelled: true });
    const s = openaiAuthStore.getSnapshot();
    expect(s.signingIn).toBe(false);
    expect(s.signInFailed).toBe(false);
  });

  test("a second press finds the open sign-in: the row keeps waiting and says where", () => {
    const connection = fakeConnection();
    openaiAuthStore.requestSignIn(connection);
    applyOpenaiAuthPayload({ signIn: true, signedIn: false, reason: "signed_out", signInOpen: true });
    let s = openaiAuthStore.getSnapshot();
    expect(s.signingIn).toBe(true);
    expect(s.signInAlreadyOpen).toBe(true);
    expect(connection.watchers).toBe(1);
    // The open sign-in's own answer then settles the row.
    applyOpenaiAuthPayload({ signIn: true, signedIn: true, email: "a@example.com" });
    s = openaiAuthStore.getSnapshot();
    expect(s.signingIn).toBe(false);
    expect(s.signInAlreadyOpen).toBe(false);
    expect(s.signedIn).toBe(true);
  });
});
