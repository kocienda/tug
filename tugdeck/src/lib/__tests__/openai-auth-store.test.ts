/**
 * The OpenAI auth store's sign-in outcome: a press from this page waits on the
 * browser, the answer settles it, and only the sign-in this page started can
 * owe OpenAI's one-time notice ([B23]). Then the changes to the accounts: a
 * key passes through and is never kept, and only the page that asked for a
 * change reads the answer to it.
 */

import { afterEach, describe, expect, test } from "bun:test";

import {
  ACCOUNT_NOT_CONNECTED,
  ADD_KEY_CONNECTION_LOST,
  ADD_KEY_DEADLINE_PASSED,
  applyOpenaiAccountPayload,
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

describe("the API key and the choice of account", () => {
  const KEY = "sk-test-0123456789abcdwxyz";
  const onKey = { signedIn: false, reason: "signed_out", account: "key", keyLastFour: "wxyz" };

  /** A connection that also keeps what each frame carried. */
  function recording() {
    const frames: { action: string; params?: Record<string, unknown> }[] = [];
    const base = fakeConnection();
    return Object.assign(base, {
      frames,
      trySendControlFrame(action: string, params?: Record<string, unknown>) {
        frames.push({ action, params });
        return true;
      },
    });
  }

  test("a status read says which account is in use, and what is stored", () => {
    applyOpenaiAuthPayload({ ...onKey, environmentKey: true });
    expect(openaiAuthStore.getSnapshot()).toMatchObject({
      account: "key",
      keyLastFour: "wxyz",
      environmentKey: true,
      signedIn: false,
    });
    applyOpenaiAuthPayload({ signedIn: true, account: "plan", keyLastFour: null, environmentKey: false });
    expect(openaiAuthStore.getSnapshot()).toMatchObject({ account: "plan", keyLastFour: null, environmentKey: false });
  });

  test("a key is sent once and never kept, and the row waits until it is named", () => {
    const connection = recording();
    expect(openaiAuthStore.requestAddKey(connection, KEY)).toBe(true);
    expect(connection.frames).toEqual([{ action: "openai_add_key", params: { key: KEY } }]);
    expect(openaiAuthStore.getSnapshot().addingKey).toBe(true);
    expect(JSON.stringify(openaiAuthStore.getSnapshot())).not.toContain(KEY);
    // A status another page asked for does not end the wait.
    applyOpenaiAuthPayload({ signedIn: false, reason: "signed_out" });
    expect(openaiAuthStore.getSnapshot().addingKey).toBe(true);
    applyOpenaiAccountPayload({ request: "add_key", ok: true });
    expect(openaiAuthStore.getSnapshot().addingKey).toBe(true);
    applyOpenaiAuthPayload(onKey);
    expect(openaiAuthStore.getSnapshot()).toMatchObject({
      addingKey: false,
      keyLastFour: "wxyz",
      keyUnchecked: false,
      accountError: null,
    });
    expect(connection.watchers).toBe(0);
    expect(JSON.stringify(openaiAuthStore.getSnapshot())).not.toContain(KEY);
  });

  test("a key OpenAI refuses, and text that is no key, each say so", () => {
    for (const [code, message] of [
      ["key_refused", "OpenAI didn’t accept that key, so it wasn’t added."],
      ["not_a_key", "That isn’t an OpenAI API key."],
    ] as const) {
      const connection = recording();
      openaiAuthStore.requestAddKey(connection, KEY);
      applyOpenaiAccountPayload({ request: "add_key", ok: false, code, error: "raw" });
      expect(openaiAuthStore.getSnapshot()).toMatchObject({
        addingKey: false,
        accountError: { request: "add_key", message },
      });
      expect(connection.watchers).toBe(0);
      // The status that follows leaves the refusal standing.
      applyOpenaiAuthPayload({ signedIn: false, reason: "signed_out" });
      expect(openaiAuthStore.getSnapshot().accountError?.message).toBe(message);
    }
  });

  test("a key stored unchecked says so until it is gone", () => {
    openaiAuthStore.requestAddKey(recording(), KEY);
    applyOpenaiAccountPayload({ request: "add_key", ok: true, unchecked: "OpenAI answered HTTP 403" });
    applyOpenaiAuthPayload(onKey);
    expect(openaiAuthStore.getSnapshot().keyUnchecked).toBe(true);
    applyOpenaiAuthPayload({ signedIn: false, reason: "signed_out" });
    expect(openaiAuthStore.getSnapshot().keyUnchecked).toBe(false);
  });

  test("a wait on a key ends with the connection, or at its deadline", async () => {
    const dropped = recording();
    openaiAuthStore.requestAddKey(dropped, KEY);
    dropped.drop();
    expect(openaiAuthStore.getSnapshot()).toMatchObject({
      addingKey: false,
      accountError: { message: ADD_KEY_CONNECTION_LOST },
    });
    openaiAuthStore.requestAddKey(recording(), KEY, 0);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(openaiAuthStore.getSnapshot()).toMatchObject({
      addingKey: false,
      accountError: { message: ADD_KEY_DEADLINE_PASSED },
    });
  });

  test("choosing and removing ask tugcast, and change nothing here themselves", () => {
    applyOpenaiAuthPayload({ signedIn: true, account: "plan", keyLastFour: "wxyz" });
    const connection = recording();
    openaiAuthStore.chooseAccount(connection, "key");
    openaiAuthStore.removeKey(connection);
    expect(connection.frames).toEqual([
      { action: "openai_choose_account", params: { account: "key" } },
      { action: "openai_remove_key", params: undefined },
    ]);
    expect(openaiAuthStore.getSnapshot()).toMatchObject({ account: "plan", keyLastFour: "wxyz" });
  });

  test("a press with no connection says so, and the key did not go", () => {
    expect(openaiAuthStore.requestAddKey(null, KEY)).toBe(false);
    expect(openaiAuthStore.getSnapshot()).toMatchObject({
      addingKey: false,
      accountError: { request: "add_key", message: ACCOUNT_NOT_CONNECTED },
    });
  });

  test("another page's refusal is not this page's", () => {
    applyOpenaiAccountPayload({ request: "add_key", ok: false, code: "key_refused" });
    expect(openaiAuthStore.getSnapshot().accountError).toBeNull();
    openaiAuthStore.removeKey(recording());
    applyOpenaiAccountPayload({ request: "choose", ok: false, code: "no_key" });
    expect(openaiAuthStore.getSnapshot().accountError).toBeNull();
  });
});
