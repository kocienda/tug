/**
 * engine-settings — each engine keeps its own model, effort, mode and
 * catalog; Codex is offered only when installed, new enough and signed in;
 * and an engine's own effort scale survives ordering.
 */

import { afterEach, describe, expect, test } from "bun:test";

import { setTugbankClient } from "@/lib/tugbank-singleton";
import type { TaggedValue } from "@/lib/tugbank-client";
import {
  engineCatalogKey,
  engineDefaultKey,
  engineDomain,
  engineDomains,
  effectiveDefaultEngine,
  readDefaultEngine,
  SUFFIXED_ENGINES,
} from "../engine-settings";
import { readModelCatalog } from "../model-catalog";
import { orderEffortLevels } from "../effort";
import { codexAvailability, compareDottedVersions, type OpenaiAuthSnapshot } from "../openai-auth-store";
import { ENGINES } from "../engines";

/** A tugbank cache holding `values`, keyed `domain/key`. */
function bank(values: Record<string, TaggedValue>) {
  return {
    get: (domain: string, key: string) => values[`${domain}/${key}`],
    setLocalValue: () => {},
    onDomainChanged: () => () => {},
  };
}

afterEach(() => setTugbankClient(null));

describe("the per-engine keys", () => {
  test("Claude keeps every key it had", () => {
    expect(engineDomain("dev.model", "claude")).toBe("dev.model");
    expect(engineDefaultKey("claude")).toBe("default");
    expect(engineCatalogKey("claude")).toBe("catalog");
  });

  test("Codex's keys carry its suffix", () => {
    expect(engineDomain("dev.model", "codex")).toBe("dev.model.codex");
    expect(engineDomain("dev.effort", "codex")).toBe("dev.effort.codex");
    expect(engineDomain("dev.permission-mode", "codex")).toBe("dev.permission-mode.codex");
    expect(engineDefaultKey("codex")).toBe("default.codex");
    expect(engineCatalogKey("codex")).toBe("catalog.codex");
  });

  test("every engine in the list but Claude Code is suffixed, so a new one's keys are swept", () => {
    expect(["claude", ...SUFFIXED_ENGINES]).toEqual(ENGINES.map(({ name }) => name));
  });

  test("every engine's per-card domain is named for the sweep", () => {
    expect(engineDomains("dev.model")).toEqual(["dev.model", "dev.model.codex"]);
  });

  test("a new session runs on the Default Engine, Claude Code when unset", () => {
    expect(readDefaultEngine()).toBe("claude");
    setTugbankClient(bank({}) as never);
    expect(readDefaultEngine()).toBe("claude");
    setTugbankClient(
      bank({
        "dev.tugapp.engine/default": { kind: "string", value: "codex" },
        "dev.tugapp.app/setup-seen": { kind: "bool", value: true },
      }) as never,
    );
    expect(readDefaultEngine()).toBe("codex");
  });

  test("a default of Codex waits while Codex is not in use, and comes back with it", () => {
    const stored = { "dev.tugapp.engine/default": { kind: "string", value: "codex" } } as const;
    // Not in use by answer, and by a first run that has not asked yet.
    setTugbankClient(
      bank({
        ...stored,
        "dev.tugapp.app/setup-seen": { kind: "bool", value: true },
        "dev.tugapp.tools/codex": { kind: "bool", value: false },
      }) as never,
    );
    expect(readDefaultEngine()).toBe("claude");
    setTugbankClient(bank(stored) as never);
    expect(readDefaultEngine()).toBe("claude");
    setTugbankClient(
      bank({ ...stored, "dev.tugapp.tools/codex": { kind: "bool", value: true } }) as never,
    );
    expect(readDefaultEngine()).toBe("codex");
    expect(effectiveDefaultEngine("claude", false)).toBe("claude");
    expect(effectiveDefaultEngine(null, true)).toBe("claude");
  });

  test("each engine's catalog is read from its own key", () => {
    const claude = [{ value: "opus", displayName: "Opus" }];
    const codex = [{ value: "gpt-5.5", displayName: "GPT-5.5" }];
    setTugbankClient(
      bank({
        "dev.tugapp.models/catalog": { kind: "json", value: claude },
        "dev.tugapp.models/catalog.codex": { kind: "json", value: codex },
      }) as never,
    );
    expect(readModelCatalog()?.map((m) => m.value)).toEqual(["opus"]);
    expect(readModelCatalog("codex")?.map((m) => m.value)).toEqual(["gpt-5.5"]);
  });
});

describe("codexAvailability", () => {
  const base: OpenaiAuthSnapshot = {
    installed: "0.179.0",
    floor: "0.166.0",
    command: null,
    versionProbed: true,
    signedIn: true,
    email: null,
    planType: null,
    account: "plan",
    keyLastFour: null,
    environmentKey: false,
    addingKey: false,
    keyUnchecked: false,
    accountError: null,
    authProbed: true,
    reason: null,
    signingIn: false,
    signInAlreadyOpen: false,
    signInFailed: false,
    signInError: null,
    firstSignInNotice: false,
  };

  test("missing", () => {
    expect(codexAvailability({ ...base, installed: null })).toEqual({
      available: false,
      reason: "Install Codex",
    });
  });

  test("below the floor", () => {
    expect(codexAvailability({ ...base, installed: "0.160.2" })).toEqual({
      available: false,
      reason: "Codex 0.160.2 is older than 0.166.0",
    });
  });

  test("no account", () => {
    expect(codexAvailability({ ...base, signedIn: false, account: null })).toEqual({
      available: false,
      reason: "Log in to ChatGPT",
    });
  });

  test("logged in and not in use is there to choose; a key that is not in use is not", () => {
    expect(codexAvailability({ ...base, account: null })).toEqual({
      available: false,
      reason: "Choose your ChatGPT account",
    });
    expect(codexAvailability({ ...base, signedIn: false, account: null, keyLastFour: "wxyz" })).toEqual({
      available: false,
      reason: "Log in to ChatGPT",
    });
  });

  test("ready on a key, signed in or not", () => {
    expect(
      codexAvailability({ ...base, signedIn: false, account: "key", keyLastFour: "wxyz" }),
    ).toEqual({ available: true });
  });

  test("ready", () => {
    expect(codexAvailability(base)).toEqual({ available: true });
  });

  test("versions compare by number, not by text", () => {
    expect(compareDottedVersions("0.99.0", "0.166.0")).toBeLessThan(0);
    expect(compareDottedVersions("0.166.0", "0.166.0")).toBe(0);
    expect(compareDottedVersions("1.0.0-alpha", "0.166.0")).toBeGreaterThan(0);
  });
});

describe("orderEffortLevels", () => {
  test("Claude's levels are put in the canonical order", () => {
    expect(orderEffortLevels(["max", "low", "high"])).toEqual(["low", "high", "max"]);
  });

  test("Codex's scale is kept whole, in the order given", () => {
    expect(orderEffortLevels(["minimal", "low", "medium", "high", "xhigh"])).toEqual([
      "minimal",
      "low",
      "medium",
      "high",
      "xhigh",
    ]);
  });
});
