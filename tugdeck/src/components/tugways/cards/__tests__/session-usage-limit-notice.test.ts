/**
 * Which refusals draw the usage-limit notice, and whose limit each one met.
 */

import { describe, expect, test } from "bun:test";

import { codexLimitAccount, isUsageLimitError } from "../session-usage-limit-notice";

describe("the refusals drawn as a usage-limit notice", () => {
  test("the plan's limit is the plan's, and each spend limit is the key's", () => {
    expect(codexLimitAccount("usageLimitExceeded")).toBe("plan");
    for (const kind of [
      "apiKeySpendLimitExceeded",
      "projectSpendLimitExceeded",
      "organizationSpendLimitExceeded",
    ]) {
      expect(codexLimitAccount(kind)).toBe("key");
      expect(isUsageLimitError(kind)).toBe(true);
    }
    expect(isUsageLimitError("usageLimitExceeded")).toBe(true);
  });

  test("Claude's limit is on no OpenAI account, and other errors are no limit", () => {
    expect(isUsageLimitError("rate_limit")).toBe(true);
    expect(codexLimitAccount("rate_limit")).toBeNull();
    expect(isUsageLimitError("httpConnectionFailed")).toBe(false);
    expect(isUsageLimitError(undefined)).toBe(false);
  });
});
