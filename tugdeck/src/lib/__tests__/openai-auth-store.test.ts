/**
 * The OpenAI auth store's sign-in outcome: a press from this page waits on the
 * browser, the answer settles it, and only the sign-in this page started can
 * owe OpenAI's one-time notice ([B23]).
 */

import { afterEach, describe, expect, test } from "bun:test";

import { applyOpenaiAuthPayload, openaiAuthStore } from "../openai-auth-store";

afterEach(() => openaiAuthStore._resetForTest());

describe("the ChatGPT sign-in outcome", () => {
  test("a first sign-in from this page owes the notice, until it is dismissed", () => {
    openaiAuthStore.setSigningIn();
    expect(openaiAuthStore.getSnapshot().signingIn).toBe(true);
    applyOpenaiAuthPayload({ signedIn: true, email: "a@example.com", planType: "plus", firstSignIn: true });
    const s = openaiAuthStore.getSnapshot();
    expect(s.signingIn).toBe(false);
    expect(s.signedIn).toBe(true);
    expect(s.firstSignInNotice).toBe(true);
    openaiAuthStore.dismissFirstSignInNotice();
    expect(openaiAuthStore.getSnapshot().firstSignInNotice).toBe(false);
  });

  test("a first sign-in another page started owes this page nothing", () => {
    applyOpenaiAuthPayload({ signedIn: true, firstSignIn: true });
    expect(openaiAuthStore.getSnapshot().firstSignInNotice).toBe(false);
  });

  test("a sign-in that did not land marks the row failed, and keeps the reason", () => {
    openaiAuthStore.setSigningIn();
    applyOpenaiAuthPayload({ signedIn: false, reason: "no_plan_usage" });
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
