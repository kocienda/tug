/**
 * Pure-logic coverage for ConfigureTug's subscription copy ([D105]). The signed-in
 * step's subscription line can only be exercised live for whatever tier the
 * golden-run test account happens to hold, so the per-tier wording is pinned
 * here instead — covering the nodes a VM run can't reach without an account of
 * each tier. Also pins the pending open-step copy's zero-card vs open-cards
 * branch.
 */

import { describe, expect, test } from "bun:test";

import {
  subscriptionLabel,
  logoutConfirmMessage,
  logoutActionFor,
  logoutStepSentence,
  logoutUnavailableCopy,
  logoutRemainingCopy,
  signedInRowCopy,
  type LoginFacts,
  pendingOpenStepCopy,
  claudeInstalledCopy,
  claudeTooOldCopy,
  claudeTooOldOfflineCopy,
  claudeTooOldTurnRefusal,
  sessionTurnRefusal,
  isClaudeBelowMinimum,
  MIN_CLAUDE_CODE_VERSION,
  compareVersions,
  isLoginOnlyWizard,
  hostToolsCopy,
  returnHomeStepKey,
  authOfflineCopy,
  deriveProbingHold,
  deriveConfigureTugRequired,
  deriveFirstRunComplete,
  shellAuthVarsCopy,
  PAID_LOGIN_DETAIL,
  planName,
  CHATGPT_SIGN_IN_LABEL,
  CHATGPT_PLAN_LABEL,
  API_SPEND_LIMIT_TITLE,
  MANAGE_USAGE_LABEL,
  OPENAI_ACCOUNT_LABEL,
  OPENAI_USAGE_LINK,
  MANAGE_USAGE_URL,
  chatgptPlanName,
  chatgptLogoutConfirmMessage,
  chatgptSignInRowCopy,
  codexInstallRowCopy,
  OPENAI_ENVIRONMENT_KEY_NOTE,
  openaiKeyRowCopy,
  ghInstallRowCopy,
  ghLoginRowCopy,
  folderAnswer,
  folderFinding,
} from "../configure-tug-copy";
import type { Folder } from "@/lib/folder-store";
import { ghVersionWanted, type GhSetupSnapshot } from "@/lib/gh-setup-store";
import type { GhView } from "@/lib/gh-view";
import type { OpenaiAuthSnapshot } from "@/lib/openai-auth-store";

describe("what a folder turned out to be", () => {
  const folder = (found: Partial<Folder>, repositories = 0): Folder => ({
    path: "/code",
    kind: null,
    source: null,
    partial: false,
    ...found,
    repositories: Array.from({ length: repositories }, (_, i) => ({ name: `r${i}`, path: `/code/r${i}` })),
  });

  test("nothing is said until something is known", () => {
    expect(folderFinding(undefined)).toBeUndefined();
    expect(folderFinding(null)).toBeUndefined();
    expect(folderFinding(folder({}))).toBeUndefined();
  });

  test("one project reads the same whoever said so", () => {
    expect(folderFinding(folder({ kind: "project", source: "disk" }))).toBe("One project");
    expect(folderFinding(folder({ kind: "project", source: "user" }))).toBe("One project");
  });

  test("where projects live counts what the look found, or repeats the answer", () => {
    const found = { kind: "projects", source: "disk" } as const;
    expect(folderFinding(folder(found, 14))).toBe("Holds 14 repositories");
    expect(folderFinding(folder(found, 1))).toBe("Holds 1 repository");
    expect(folderFinding(folder({ ...found, partial: true }, 200))).toBe("Holds at least 200 repositories");
    expect(folderFinding(folder({ kind: "projects", source: "user" }))).toBe("Where projects live");
  });
});

describe("the answer that stands for a folder", () => {
  const kept: Folder = { path: "/a", kind: "projects", source: "user", repositories: [], partial: false };

  test("the user's own, given now or on an earlier visit", () => {
    expect(folderAnswer("/a", null, kept)).toBe("projects");
    expect(folderAnswer("/a", { path: "/a", kind: "project" }, kept)).toBe("project");
  });

  test("none for a path whose look has not landed, or that another path was answered for", () => {
    expect(folderAnswer("/b", null, undefined)).toBeNull();
    expect(folderAnswer("/b", { path: "/a", kind: "projects" }, undefined)).toBeNull();
  });

  test("none from the disk", () => {
    expect(folderAnswer("/a", null, { ...kept, source: "disk" })).toBeNull();
  });
});

describe("the shell's auth variables", () => {
  test("no variable, no note", () => {
    expect(shellAuthVarsCopy([])).toBeNull();
  });

  test("an API key: the line says what, the (i) says why and what differs", () => {
    expect(shellAuthVarsCopy(["ANTHROPIC_API_KEY"])).toEqual({
      line: "Your shell’s API key isn’t used.",
      info: [
        "Your shell sets ANTHROPIC_API_KEY. Tug leaves it out of your sessions, so they run on your Claude plan and aren’t billed per token to that key.",
        "claude in a terminal still uses it, so it may be logged in to a different account.",
      ],
    });
  });

  test("anything else is a login, and the (i) names every variable the shell sets", () => {
    expect(
      shellAuthVarsCopy(["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "CLAUDE_CODE_OAUTH_TOKEN"]),
    ).toEqual({
      line: "Your shell’s Claude login isn’t used.",
      info: [
        "Your shell sets ANTHROPIC_API_KEY, ANTHROPIC_AUTH_TOKEN and CLAUDE_CODE_OAUTH_TOKEN. Tug leaves them out of your sessions, so they run on the login you make here.",
        "claude in a terminal still uses them, so it may be logged in to a different account.",
      ],
    });
    expect(shellAuthVarsCopy(["CLAUDE_CODE_OAUTH_TOKEN"])?.line).toBe(
      "Your shell’s Claude login isn’t used.",
    );
  });
});

describe("logout per source", () => {
  const profile = {
    name: "work",
    configDir: "/Users/user/.config/anthropic",
    authType: "user_oauth",
    organizationId: null,
    workspaceId: null,
  };

  test("only a subscription or an unidentified login is logged out by Tug", () => {
    expect(logoutActionFor(null)).toBe("logout");
    expect(logoutActionFor({ email: "user@example.com", loginSource: "subscription" })).toBe("logout");
    expect(logoutActionFor({ email: null, loginSource: "unknown" })).toBe("logout");
    expect(logoutActionFor({ email: null, loginSource: "console_profile", profile })).toBe("offer_command");
    expect(logoutActionFor({ email: null, loginSource: "environment_key" })).toBe("explain");
    expect(logoutActionFor({ email: null, loginSource: "environment_token" })).toBe("explain");
    expect(logoutActionFor({ email: null, loginSource: "settings_helper" })).toBe("explain");
  });

  test("a Console profile is offered the ant CLI's own command", () => {
    const copy = logoutUnavailableCopy({ email: null, loginSource: "console_profile", profile });
    expect(copy.message).toBe(
      `You're logged in through the ant CLI's "work" Console profile, which Tug can't remove. Set up by Anthropic's ant CLI, in /Users/user/.config/anthropic. To log out of it, run ant auth logout in a terminal.`,
    );
  });

  test("a key, token or helper is told where it is set", () => {
    expect(logoutStepSentence({ email: null, loginSource: "environment_key", apiKeySource: "ANTHROPIC_API_KEY" })).toBe(
      "To stop using it, remove ANTHROPIC_API_KEY from the env block of Claude Code's settings.json.",
    );
    expect(logoutStepSentence({ email: null, loginSource: "environment_token" })).toContain("ANTHROPIC_AUTH_TOKEN");
    expect(logoutStepSentence({ email: null, loginSource: "settings_helper" })).toContain("apiKeyHelper");
    expect(logoutStepSentence({ email: "user@example.com", loginSource: "subscription" })).toBe("");
  });

  test("a logout that left a profile in place names it and its step", () => {
    const copy = logoutRemainingCopy({ email: null, loginSource: "console_profile", profile });
    expect(copy.title).toBe("Still Logged In");
    expect(copy.message).toBe(
      `Your subscription login was removed, but Claude Code is still logged in through the ant CLI's "work" Console profile. It is billed per token to its Console organization. To log out of it, run ant auth logout in a terminal.`,
    );
  });

  test("a subscription still in place after a logout is said plainly", () => {
    const copy = logoutRemainingCopy({ email: "user@example.com", loginSource: "subscription" });
    expect(copy.message).toContain("still logged in with your Claude subscription");
  });
});

describe("logoutConfirmMessage", () => {
  const consequence =
    "Your in-progress turns will stop, and you'll need to log in again to continue.";
  const sub = (facts: Partial<LoginFacts>): LoginFacts => ({
    email: null,
    loginSource: "subscription",
    ...facts,
  });

  test("names the account and its plan ahead of the consequence", () => {
    expect(
      logoutConfirmMessage(sub({ email: "kocienda@mac.com", subscriptionType: "max" })),
    ).toBe(`You're logged in as kocienda@mac.com on the Claude Max plan. ${consequence}`);
  });

  test("drops the plan when the tier is unknown", () => {
    expect(logoutConfirmMessage(sub({ email: "a@b.com", subscriptionType: null }))).toBe(
      `You're logged in as a@b.com. ${consequence}`,
    );
  });

  test("names the subscription in words when there is no email", () => {
    expect(logoutConfirmMessage(null)).toBe(consequence);
    expect(logoutConfirmMessage(sub({ email: "  ", subscriptionType: "pro" }))).toBe(
      `You're logged in with your Claude subscription, on the Claude Pro plan. ${consequence}`,
    );
  });

  test("says a profile beneath the subscription is what Claude Code falls back to", () => {
    const message = logoutConfirmMessage(
      sub({
        email: "a@b.com",
        subscriptionType: "max",
        profile: {
          name: "default",
          configDir: "/Users/u/.config/anthropic",
          authType: "user_oauth",
          organizationId: "org-1",
          workspaceId: null,
        },
      }),
    );
    expect(message).toBe(
      `You're logged in as a@b.com on the Claude Max plan. Logging out removes that login, but Claude Code will then fall back to the ant CLI's "default" Console profile, which is billed per token to its Console organization. Your in-progress turns will stop.`,
    );
    expect(message).not.toContain("log in again");
  });

  test("names a login that is not the subscription, and never says nothing", () => {
    expect(
      logoutConfirmMessage({
        email: null,
        loginSource: "console_profile",
        profile: {
          name: "default",
          configDir: null,
          authType: "user_oauth",
          organizationId: null,
          workspaceId: null,
        },
      }),
    ).toBe(
      `You're logged in through the ant CLI's "default" Console profile, which is not your Claude subscription. ${consequence}`,
    );
    expect(
      logoutConfirmMessage({ email: null, loginSource: "environment_key", apiKeySource: "ANTHROPIC_API_KEY" }),
    ).toBe(
      `You're logged in through an API key from ANTHROPIC_API_KEY, which is not your Claude subscription. ${consequence}`,
    );
    expect(logoutConfirmMessage({ email: null, loginSource: "unknown" })).toBe(
      `Tug can't tell which login Claude Code is using, so it may not be your Claude subscription. ${consequence}`,
    );
  });
});

describe("signedInRowCopy", () => {
  const profile = {
    name: "default",
    configDir: "/Users/u/.config/anthropic",
    authType: "user_oauth",
    organizationId: "org-1",
    workspaceId: null,
  };

  test("a subscription reads as its email and plan", () => {
    expect(
      signedInRowCopy({ email: "a@b.com", loginSource: "subscription", subscriptionType: "max" }),
    ).toEqual({ label: "Logged in to Claude", detail: "a@b.com · Claude Max" });
    expect(signedInRowCopy({ email: null, loginSource: "subscription" })).toEqual({
      label: "Logged in to Claude",
      detail: undefined,
    });
  });

  test("every other source names what it is and that it is billed per token, not to the plan", () => {
    expect(signedInRowCopy({ email: null, loginSource: "console_profile", profile })).toEqual({
      label: "Logged in to Claude",
      detail: "Console profile “default” · Billed per token, not your Claude plan",
    });
    expect(
      signedInRowCopy({ email: null, loginSource: "environment_key", apiKeySource: "ANTHROPIC_API_KEY" }),
    ).toEqual({
      label: "Logged in to Claude",
      detail: `API key · ${PAID_LOGIN_DETAIL}`,
    });
    expect(signedInRowCopy({ email: null, loginSource: "environment_token" }).detail).toBe(
      `Auth token · ${PAID_LOGIN_DETAIL}`,
    );
    expect(signedInRowCopy({ email: null, loginSource: "settings_helper" })).toEqual({
      label: "Logged in to Claude",
      detail: `Key helper · ${PAID_LOGIN_DETAIL}`,
    });
  });

  test("unknown is said plainly, and says it may be billed per token", () => {
    expect(signedInRowCopy({ email: null, loginSource: "unknown", authMethod: "oauth_token" })).toEqual({
      label: "Logged in to Claude",
      detail: "Unknown account. It may be billed per token.",
    });
  });

  test("a source outranking a stored subscription still says it is not the plan", () => {
    // The row no longer names the override in its own sentence ([B04] is
    // carried by "not your Claude plan" here, and in full by the Log Out
    // confirm and the still-logged-in alert, pinned below).
    expect(
      signedInRowCopy({ email: null, loginSource: "settings_helper", subscriptionStored: true }).detail,
    ).toEndWith(PAID_LOGIN_DETAIL);
    expect(
      signedInRowCopy({ email: "a@b.com", loginSource: "subscription", subscriptionStored: true }).detail,
    ).toBe("a@b.com");
  });
});

describe("planName", () => {
  test("is the plan label without the word plan", () => {
    expect(planName("max")).toBe("Claude Max");
    expect(planName("startup")).toBe("Claude Startup");
    expect(planName(null)).toBeUndefined();
  });
});

describe("subscriptionLabel", () => {
  test("maps each known tier to its formal label (no trailing period)", () => {
    expect(subscriptionLabel("max")).toBe("Claude Max plan");
    expect(subscriptionLabel("pro")).toBe("Claude Pro plan");
    expect(subscriptionLabel("team")).toBe("Claude Team plan");
    expect(subscriptionLabel("enterprise")).toBe("Claude Enterprise plan");
    expect(subscriptionLabel("free")).toBe("Claude Free plan");
  });

  test("is case- and whitespace-insensitive on the wire value", () => {
    expect(subscriptionLabel("MAX")).toBe("Claude Max plan");
    expect(subscriptionLabel("  Pro  ")).toBe("Claude Pro plan");
  });

  test("omits the line when the tier is unknown/empty", () => {
    expect(subscriptionLabel(null)).toBeUndefined();
    expect(subscriptionLabel(undefined)).toBeUndefined();
    expect(subscriptionLabel("")).toBeUndefined();
    expect(subscriptionLabel("   ")).toBeUndefined();
  });

  test("title-cases an unrecognized tier rather than leaking it raw", () => {
    expect(subscriptionLabel("startup")).toBe("Claude Startup plan");
    // Never a bare lowercase token or a trailing period.
    expect(subscriptionLabel("scale")).toBe("Claude Scale plan");
  });
});

describe("compareVersions", () => {
  test("orders numerically, not lexically", () => {
    expect(compareVersions("2.1.9", "2.1.10")).toBeLessThan(0);
    expect(compareVersions("2.1.222", "2.1.226")).toBeLessThan(0);
    expect(compareVersions("2.2.0", "2.1.999")).toBeGreaterThan(0);
    expect(compareVersions("2.1.222", "2.1.222")).toBe(0);
  });

  test("a pre-release precedes its own release", () => {
    expect(compareVersions("2.2.0-rc.1", "2.2.0")).toBeLessThan(0);
    expect(compareVersions("2.2.0", "2.2.0-rc.1")).toBeGreaterThan(0);
    expect(compareVersions("2.2.0-rc.1", "2.2.0-rc.2")).toBeLessThan(0);
  });
});

describe("claudeInstalledCopy", () => {
  test("behind the channel → names the installed version and offers the update", () => {
    expect(claudeInstalledCopy("2.1.222", "2.1.226")).toEqual({
      detail: "Version 2.1.222",
      updatable: true,
    });
  });

  test("current → the version, with nothing to press", () => {
    expect(claudeInstalledCopy("2.1.226", "2.1.226")).toEqual({
      detail: "Version 2.1.226",
      updatable: false,
    });
  });

  test("ahead of the channel reads as current, never as behind", () => {
    // A locally built or pre-release `claude` must not be offered a downgrade.
    expect(claudeInstalledCopy("2.2.0", "2.1.226")).toEqual({
      detail: "Version 2.2.0",
      updatable: false,
    });
  });

  test("no channel answer → names what is installed and says no more", () => {
    expect(claudeInstalledCopy("2.1.222", null)).toEqual({
      detail: "Version 2.1.222",
      updatable: false,
    });
  });

  test("nothing probed yet → no version to claim, and nothing offered", () => {
    expect(claudeInstalledCopy(null, null)).toEqual({
      detail: undefined,
      updatable: false,
    });
    expect(claudeInstalledCopy(null, "2.1.226")).toEqual({
      detail: undefined,
      updatable: false,
    });
  });
});

describe("minimum Claude Code version", () => {
  test("the floor is 2.1.285", () => {
    expect(MIN_CLAUDE_CODE_VERSION).toBe("2.1.285");
  });

  test("below the floor is too old; at or above it is not", () => {
    expect(isClaudeBelowMinimum("2.1.284")).toBe(true);
    expect(isClaudeBelowMinimum("2.0.999")).toBe(true);
    expect(isClaudeBelowMinimum("2.1.285")).toBe(false);
    expect(isClaudeBelowMinimum("2.1.300")).toBe(false);
    expect(isClaudeBelowMinimum("2.2.0")).toBe(false);
  });

  test("a pre-release of the floor is still below it", () => {
    expect(isClaudeBelowMinimum("2.1.285-rc.1")).toBe(true);
  });

  test("an unknown version is never too old", () => {
    expect(isClaudeBelowMinimum(null)).toBe(false);
  });

  test("the row names the floor and what is installed", () => {
    expect(claudeTooOldCopy("2.1.200")).toBe(
      "Version 2.1.200 · Tug needs 2.1.285 or later",
    );
  });

  test("offline, the row names the network as why the update cannot run, and keeps its button", () => {
    const copy = claudeTooOldOfflineCopy("2.1.200");
    expect(copy.label).toBe("Can't update Claude Code right now");
    expect(copy.detail).toContain("needs 2.1.285 or later");
    expect(copy.detail).toContain("This Mac has 2.1.200");
    expect(copy.detail).toContain("offline");
    // What is still possible, and what is not — never a bare failure.
    expect(copy.detail).toContain("can read your sessions");
    expect(copy.detail).toContain("a turn needs");
    expect(copy.cta).toBe("Update");
  });

  test("a turn below the floor is refused with the two versions and where the fix is", () => {
    expect(claudeTooOldTurnRefusal("2.1.200")).toBe(
      "Can't start a turn: Tug needs Claude Code 2.1.285 or later and this Mac has 2.1.200. Update it from Tug › Configure Tug… when you're back online.",
    );
  });

  test("a turn at or above the floor, or on an unknown version, is not refused", () => {
    expect(claudeTooOldTurnRefusal("2.1.285")).toBeNull();
    expect(claudeTooOldTurnRefusal("2.1.325")).toBeNull();
    expect(claudeTooOldTurnRefusal(null)).toBeNull();
  });

  test("the floor is Claude's: a Claude session below it is refused, another engine's is not", () => {
    expect(sessionTurnRefusal("claude", "2.1.200")).toBe(claudeTooOldTurnRefusal("2.1.200"));
    expect(sessionTurnRefusal("claude", "2.1.200")).not.toBeNull();
    expect(sessionTurnRefusal("codex", "2.1.200")).toBeNull();
    expect(sessionTurnRefusal("claude", "2.1.325")).toBeNull();
  });
});

describe("isLoginOnlyWizard", () => {
  test("logged out past the first run → only the login questions", () => {
    expect(isLoginOnlyWizard(false, false)).toBe(true);
  });

  test("a first run still gets the whole checklist", () => {
    expect(isLoginOnlyWizard(false, true)).toBe(false);
  });

  test("logged in is never login-only, first run or not", () => {
    expect(isLoginOnlyWizard(true, false)).toBe(false);
    expect(isLoginOnlyWizard(true, true)).toBe(false);
  });
});

describe("pendingOpenStepCopy", () => {
  test("zero cards → first-run wording, no detail", () => {
    expect(pendingOpenStepCopy(0)).toEqual({
      label: "Start a session",
    });
  });

  test("cards open → 'Continue working' preview with a pluralized count", () => {
    expect(pendingOpenStepCopy(1)).toEqual({
      label: "Continue working",
      detail: "1 open card",
    });
    expect(pendingOpenStepCopy(3)).toEqual({
      label: "Continue working",
      detail: "3 open cards",
    });
  });
});

describe("hostToolsCopy", () => {
  // Every machine that runs this corpus has git, so five of the six readings
  // are unreachable live. They are pinned here instead.
  const probed = {
    gitVersion: null as string | null,
    gitPath: null as string | null,
    developerDir: null as string | null,
    gitFloor: "2.23",
    usable: false,
    probed: true,
    offering: false,
    offerError: null as string | null,
  };

  test("says it is looking before the probe has answered", () => {
    const copy = hostToolsCopy({ ...probed, probed: false });
    expect(copy.status).toBe("busy");
    expect(copy.cta).toBeUndefined();
    expect(copy.secondaryCta).toBeUndefined();
  });

  test("a machine with no git gets the offer, its size, and a skip", () => {
    const copy = hostToolsCopy(probed);
    expect(copy.status).toBe("active");
    expect(copy.label).toBe("Install git");
    // The number is the point: an Install button that does not say what it
    // costs is an ambush.
    expect(copy.detail).toBe("From Apple, about 3 GB");
    expect(copy.cta).toBe("Install");
    expect(copy.secondaryCta).toBe("Skip");
  });

  test("a git at the floor is settled and asks nothing", () => {
    const copy = hostToolsCopy({
      ...probed,
      gitVersion: "2.39.5",
      gitPath: "/usr/bin/git",
      developerDir: "/Library/Developer/CommandLineTools",
      usable: true,
    });
    expect(copy.status).toBe("done");
    expect(copy.detail).toBe("Version 2.39.5");
    expect(copy.cta).toBeUndefined();
  });

  test("an old Apple git is offered the same install, and names the floor", () => {
    const copy = hostToolsCopy({
      ...probed,
      gitVersion: "2.19.1",
      gitPath: "/usr/bin/git",
      developerDir: "/Library/Developer/CommandLineTools",
    });
    expect(copy.status).toBe("error");
    expect(copy.label).toBe("Update git");
    expect(copy.detail).toContain("2.23");
    expect(copy.cta).toBe("Install");
  });

  test("an old third-party git is named, not offered a button that cannot work", () => {
    // Installing Apple's tools would leave the older git first on PATH and
    // change nothing, so the row points at the path instead of pretending.
    const copy = hostToolsCopy({
      ...probed,
      gitVersion: "2.19.1",
      gitPath: "/opt/homebrew/bin/git",
    });
    expect(copy.status).toBe("error");
    expect(copy.detail).toContain("/opt/homebrew/bin/git");
    expect(copy.cta).toBeUndefined();
  });

  test("an accepted offer waits with Apple's installer and offers a recheck", () => {
    const copy = hostToolsCopy({ ...probed, offering: true });
    expect(copy.status).toBe("busy");
    expect(copy.detail).toBe("Installing from Apple…");
    // The bar and the detail say it is working; the only button is the way out.
    expect(copy.cta).toBeUndefined();
    expect(copy.secondaryCta).toBe("Recheck");
  });

  test("an offer that genuinely failed says so and offers a retry", () => {
    const copy = hostToolsCopy({ ...probed, offerError: "no network" });
    expect(copy.status).toBe("error");
    expect(copy.detail).toBe("no network");
    expect(copy.cta).toBe("Retry");
  });

  test("the floor named is the one the wire carried, not a local constant", () => {
    const copy = hostToolsCopy({
      ...probed,
      gitVersion: "2.19.1",
      gitPath: "/usr/bin/git",
      developerDir: "/Library/Developer/CommandLineTools",
      gitFloor: "2.30",
    });
    expect(copy.detail).toContain("2.30");
  });
});

describe("returnHomeStepKey", () => {
  const row = (key: string, status: string, hasAction = true) => ({ key, status, hasAction });

  test("the active row's button is Return's home, not Done", () => {
    expect(
      returnHomeStepKey([row("install", "done"), row("signin", "done"), row("project-dir", "active")]),
    ).toBe("project-dir");
  });

  test("an error row's retry is the home too", () => {
    expect(returnHomeStepKey([row("install", "error"), row("signin", "pending", false)])).toBe(
      "install",
    );
  });

  test("the first row that wants something wins, so there is only ever one", () => {
    expect(
      returnHomeStepKey([row("host-tools", "active"), row("install", "active"), row("signin", "pending", false)]),
    ).toBe("host-tools");
  });

  test("a settled row's Update offer is never the home, so Done keeps the ring", () => {
    expect(returnHomeStepKey([row("install", "done"), row("signin", "done", false)])).toBeNull();
  });

  test("busy rows and a buttonless error row are not the home", () => {
    expect(
      returnHomeStepKey([row("install", "busy"), row("host-tools", "error", false)]),
    ).toBeNull();
  });
});

// ── The offline readings ─────────────────────────────────────────────────

describe("deriveProbingHold", () => {
  const base = {
    forced: false,
    inFirstRun: true,
    loggedIn: null as boolean | null,
    reason: null as string | null,
    deadlinePassed: false,
  };

  test("holds a first run while the probe has not answered", () => {
    expect(deriveProbingHold(base)).toBe(true);
  });

  test("does not hold on a probe that answered 'could not tell'", () => {
    // `probe_failed` carries `loggedIn: null` like silence does, and it is
    // the opposite of silence: the news arrived. Holding on it put the wizard
    // back on "Looking for Claude Code…" for the whole deadline after the
    // answer was already in hand — which a real launch showed doing exactly
    // that before this clause existed.
    expect(deriveProbingHold({ ...base, reason: "probe_failed" })).toBe(false);
  });

  test("lets go at the deadline, whatever the store still says", () => {
    // The whole reason this is a function. `loggedIn` is still `null` — the
    // answer never came — and the hold ends anyway, because `probing` is a
    // term of `required` and an unbounded one holds the app shut.
    expect(deriveProbingHold({ ...base, deadlinePassed: true })).toBe(false);
  });

  test("does not hold once the probe answers, either way", () => {
    expect(deriveProbingHold({ ...base, loggedIn: true })).toBe(false);
    expect(deriveProbingHold({ ...base, loggedIn: false })).toBe(false);
  });

  test("does not hold outside a first run, or under a forced scenario", () => {
    expect(deriveProbingHold({ ...base, inFirstRun: false })).toBe(false);
    expect(deriveProbingHold({ ...base, forced: true })).toBe(false);
  });
});

describe("deriveConfigureTugRequired", () => {
  const base = {
    suppressed: false,
    forced: false,
    notReady: false,
    needsFirstSession: false,
    probing: false,
    claudeTooOld: false,
    reason: null as string | null,
    pathStatus: null as string | null,
  };

  test("a probe that could not tell does not claim the app", () => {
    // `probe_failed` carries `loggedIn: null`, so `notReady` (`loggedIn ===
    // false`) is false and the hold has ended. Nothing is left to require the
    // wizard, which is what makes the deck behind it reachable.
    expect(deriveConfigureTugRequired(base)).toBe(false);
  });

  test("a definite logged-out answer still claims it", () => {
    expect(deriveConfigureTugRequired({ ...base, notReady: true })).toBe(true);
  });

  test("the probing hold claims it, and releasing the hold releases the claim", () => {
    expect(deriveConfigureTugRequired({ ...base, probing: true })).toBe(true);
    expect(deriveConfigureTugRequired({ ...base, probing: false })).toBe(false);
  });

  test("a first session still owed claims it", () => {
    expect(deriveConfigureTugRequired({ ...base, needsFirstSession: true })).toBe(true);
  });

  test("a Claude Code below the floor claims it", () => {
    expect(deriveConfigureTugRequired({ ...base, claudeTooOld: true })).toBe(true);
  });

  test("no route relaxes a Claude Code below the floor, since the update is a download", () => {
    // This case once asserted the opposite: the claim held offline, behind an
    // Update button that could not work. The relaxation is the same one the
    // logged-out claim has, and the two drop together here.
    expect(
      deriveConfigureTugRequired({
        ...base,
        claudeTooOld: true,
        reason: "logged_out",
        notReady: true,
        pathStatus: "unsatisfied",
      }),
    ).toBe(false);
    expect(
      deriveConfigureTugRequired({ ...base, claudeTooOld: true, pathStatus: "unsatisfied" }),
    ).toBe(false);
  });

  test("only the believed negative relaxes it: a route, or no report, leaves the claim", () => {
    for (const pathStatus of ["satisfied", "requiresConnection", null]) {
      expect(
        deriveConfigureTugRequired({ ...base, claudeTooOld: true, pathStatus }),
      ).toBe(true);
    }
  });

  test("below the floor with no route relaxes nothing else the wizard is owed", () => {
    const offline = { ...base, claudeTooOld: true, pathStatus: "unsatisfied" };
    expect(deriveConfigureTugRequired({ ...offline, needsFirstSession: true })).toBe(true);
    expect(deriveConfigureTugRequired({ ...offline, probing: true })).toBe(true);
    expect(deriveConfigureTugRequired({ ...offline, forced: true })).toBe(true);
    // Logged out for a reason the network does not explain away.
    expect(
      deriveConfigureTugRequired({ ...offline, notReady: true, reason: "claude_missing" }),
    ).toBe(true);
  });

  test("suppression beats every other term", () => {
    expect(
      deriveConfigureTugRequired({
        suppressed: true,
        forced: true,
        notReady: true,
        needsFirstSession: true,
        probing: true,
        claudeTooOld: true,
        reason: "logged_out",
        pathStatus: "unsatisfied",
      }),
    ).toBe(false);
  });
});

describe("deriveConfigureTugRequired — the path hint's one use", () => {
  // The table the whole hint exists for, and the reason it is a table: the
  // relaxation must fire on exactly one combination and on nothing that
  // merely resembles it.
  const loggedOut = {
    suppressed: false,
    forced: false,
    notReady: true,
    needsFirstSession: false,
    probing: false,
    claudeTooOld: false,
    reason: "logged_out" as string | null,
    pathStatus: null as string | null,
  };

  test("logged out with no route does not claim the app", () => {
    // Tug knows the user is signed out AND knows the one fix — a browser
    // round-trip to Anthropic — cannot work. Holding the app behind a button
    // that cannot succeed is the failure this relaxes.
    expect(
      deriveConfigureTugRequired({ ...loggedOut, pathStatus: "unsatisfied" }),
    ).toBe(false);
  });

  test("logged out with a route still claims it", () => {
    // `satisfied` is not an assurance — captive wifi reports it while nothing
    // gets through — so it relaxes nothing. The user can try, and the sign-in
    // attempt's own timeout is what tells them if it went nowhere.
    expect(
      deriveConfigureTugRequired({ ...loggedOut, pathStatus: "satisfied" }),
    ).toBe(true);
  });

  test("logged out with no report yet still claims it", () => {
    // An absent hint is not an offline hint. `null` is "the host has not
    // said", which is where every deck starts and where a browser tab stays.
    expect(deriveConfigureTugRequired(loggedOut)).toBe(true);
  });

  test("requiresConnection is not the believed negative either", () => {
    // A route exists and something must be brought up first (an on-demand
    // VPN). Not "there is no network", so not this relaxation's case.
    expect(
      deriveConfigureTugRequired({
        ...loggedOut,
        pathStatus: "requiresConnection",
      }),
    ).toBe(true);
  });

  test("no route does not relax a reason that is not logged_out", () => {
    // `claude_missing` is not fixed by the network coming back — the CLI is
    // not installed — so the wizard's claim stands however the path reads.
    expect(
      deriveConfigureTugRequired({
        ...loggedOut,
        reason: "claude_missing",
        pathStatus: "unsatisfied",
      }),
    ).toBe(true);
  });

  test("no route does not relax a first session still owed", () => {
    // A different term of `required` entirely, and one the network has no
    // bearing on: the user is logged in and has no card open.
    expect(
      deriveConfigureTugRequired({
        ...loggedOut,
        notReady: false,
        needsFirstSession: true,
        pathStatus: "unsatisfied",
      }),
    ).toBe(true);
  });

  test("no route does not relax the probing hold", () => {
    expect(
      deriveConfigureTugRequired({
        ...loggedOut,
        notReady: false,
        probing: true,
        pathStatus: "unsatisfied",
      }),
    ).toBe(true);
  });

  test("a forced wizard is unaffected by the path", () => {
    // `forced` is the app-test/demo door into the wizard; the host's network
    // has nothing to say about whether a caller asked for it.
    for (const pathStatus of ["unsatisfied", "satisfied", null]) {
      expect(
        deriveConfigureTugRequired({ ...loggedOut, forced: true, pathStatus }),
      ).toBe(true);
    }
  });
});

describe("deriveFirstRunComplete", () => {
  const base = {
    inFirstRun: true,
    suppressed: false,
    required: false,
    effectiveLoggedIn: true,
  };

  test("records a first run that genuinely finished", () => {
    expect(deriveFirstRunComplete(base)).toBe(true);
  });

  test("does NOT record one on the offline path, even though nothing is required", () => {
    // The finding this test exists for. The offline case drops `required` so
    // the app is reachable; read as "setup finished" it would permanently
    // record a first run the user never completed, and the next launch would
    // hand them a login wizard for a setup they never did.
    expect(deriveFirstRunComplete({ ...base, effectiveLoggedIn: false })).toBe(false);
  });

  test("does not record while the wizard still has a claim", () => {
    expect(deriveFirstRunComplete({ ...base, required: true })).toBe(false);
  });

  test("a suppressed instance was never asked, so it answers nothing", () => {
    expect(deriveFirstRunComplete({ ...base, suppressed: true })).toBe(false);
  });

  test("nothing to record outside a first run", () => {
    expect(deriveFirstRunComplete({ ...base, inFirstRun: false })).toBe(false);
  });
});

describe("authOfflineCopy", () => {
  test("an unanswered probe says it does not know, rather than that you are signed out", () => {
    const copy = authOfflineCopy("probe_failed");
    expect(copy.label).toBe("Couldn’t check your login");
    expect(copy.detail).toBe("Claude Code didn’t answer.");
    // The claim Tug does not have must not appear in the row that is about
    // not having it.
    expect(copy.label).not.toContain("logged out");
    expect(copy.detail).not.toContain("logged out");
  });

  test("a known logout while offline names the network as the reason", () => {
    const copy = authOfflineCopy("logged_out_offline");
    expect(copy.label).toBe("Log in to Claude");
    expect(copy.detail).toBe("You’re offline.");
  });

  test("both readings keep a button, because the user has no other retry", () => {
    for (const reading of ["probe_failed", "logged_out_offline"] as const) {
      expect(authOfflineCopy(reading).cta.length).toBeGreaterThan(0);
    }
  });

  test("both readings say why — never a bare failure", () => {
    expect(authOfflineCopy("probe_failed").detail).toContain("didn’t answer");
    expect(authOfflineCopy("logged_out_offline").detail).toContain("offline");
  });
});

describe("OpenAI's required surfaces ([B23])", () => {
  test("the labels and the usage URL are exactly OpenAI's", () => {
    expect(CHATGPT_SIGN_IN_LABEL).toBe("Continue with ChatGPT");
    expect(CHATGPT_PLAN_LABEL).toBe("Using ChatGPT plan");
    expect(MANAGE_USAGE_LABEL).toBe("Manage usage");
    expect(MANAGE_USAGE_URL).toBe("https://chatgpt.com/settings/usage");
    expect(OPENAI_ACCOUNT_LABEL.plan).toBe(CHATGPT_PLAN_LABEL);
    expect(OPENAI_USAGE_LINK.plan).toEqual({ label: MANAGE_USAGE_LABEL, url: MANAGE_USAGE_URL });
  });

  test("a session on an API key is labelled for the key, and links to the API's usage", () => {
    expect(OPENAI_ACCOUNT_LABEL.key).toBe("Using API key");
    expect(OPENAI_USAGE_LINK.key).toEqual({ label: "API usage", url: "https://platform.openai.com/usage" });
    expect(API_SPEND_LIMIT_TITLE).toBe("API spend limit reached");
  });

  test("a plan is named, and an unknown one not at all", () => {
    expect(chatgptPlanName("plus")).toBe("Plus");
    expect(chatgptPlanName("pro")).toBe("Pro");
    expect(chatgptPlanName(null)).toBeUndefined();
    expect(chatgptPlanName("  ")).toBeUndefined();
  });
});

describe("the optional Codex rows ([B14])", () => {
  const known: OpenaiAuthSnapshot = {
    installed: "0.179.0",
    floor: "0.166.0",
    command: null,
    versionProbed: true,
    signedIn: false,
    email: null,
    planType: null,
    account: null,
    keyLastFour: null,
    environmentKey: false,
    addingKey: false,
    keyUnchecked: false,
    accountError: null,
    reason: "signed_out",
    authProbed: true,
    signingIn: false,
    signInAlreadyOpen: false,
    signInFailed: false,
    signInError: null,
    firstSignInNotice: false,
  };

  test("no codex: the one command tugcast chose, to run — never an Install", () => {
    const row = codexInstallRowCopy({ ...known, installed: null, command: "brew install --cask codex" });
    expect(row).toEqual({
      status: "active",
      label: "Install OpenAI Codex",
      detail: "Optional. Run in a terminal:",
      command: "brew install --cask codex",
    });
  });

  test("below the floor: the update tugcast chose, and what Tug needs", () => {
    const command = "npm install -g @openai/codex@latest";
    const row = codexInstallRowCopy({ ...known, installed: "0.150.0", command });
    expect(row.label).toBe("Update OpenAI Codex");
    expect(row.detail).toBe("Version 0.150.0 · Tug needs 0.166.0 or later. Run in a terminal:");
    expect(row.command).toBe(command);
  });

  test("with no command to show, the row still rechecks", () => {
    expect(codexInstallRowCopy({ ...known, installed: null }).cta).toEqual({ label: "Recheck", action: "recheck" });
  });

  test("until codex is installed, the account rows are dimmed and offer nothing", () => {
    for (const versionProbed of [true, false]) {
      const none = { ...known, installed: null, versionProbed, environmentKey: true };
      expect(chatgptSignInRowCopy(none)).toEqual({ status: "pending", label: "Log in to ChatGPT" });
      expect(openaiKeyRowCopy(none)).toEqual({ status: "pending", label: "Use an OpenAI API key" });
    }
    // An account already here can still be signed out of, or removed.
    const held = { ...known, installed: null, signedIn: true, reason: null, keyLastFour: "wxyz", account: "plan" as const };
    expect(chatgptSignInRowCopy(held).secondaryCta?.action).toBe("sign-out");
    expect(openaiKeyRowCopy(held).secondaryCta?.action).toBe("remove-key");
  });

  test("installed and current: settled, no button", () => {
    const row = codexInstallRowCopy(known);
    expect(row.status).toBe("done");
    expect(row.detail).toBe("Version 0.179.0");
    expect(row.cta).toBeUndefined();
  });

  test("not yet probed: looking", () => {
    expect(codexInstallRowCopy({ ...known, versionProbed: false }).status).toBe("busy");
  });

  test("signed out: the button reads Continue with ChatGPT", () => {
    const row = chatgptSignInRowCopy(known);
    expect(row.status).toBe("active");
    expect(row.cta).toEqual({ label: "Continue with ChatGPT", action: "sign-in" });
  });

  test("logged in: the row reads as Claude's does, with the same way out", () => {
    const row = chatgptSignInRowCopy({
      ...known,
      signedIn: true,
      email: "a@example.com",
      planType: "plus",
      account: "plan",
      reason: null,
    });
    expect(row.status).toBe("done");
    expect(row.label).toBe("Logged in to ChatGPT");
    expect(row.detail).toBe("a@example.com · Plus");
    expect(row.secondaryCta).toEqual({ label: "Log Out…", action: "sign-out" });
    expect(row.cta).toBeUndefined();
  });

  test("the Log Out confirm names the account and what it does to Codex sessions", () => {
    const onPlan = { ...known, signedIn: true, reason: null, email: "a@example.com", account: "plan" as const };
    expect(chatgptLogoutConfirmMessage(onPlan)).toBe(
      "You're logged in as a@example.com. Your Codex sessions can't take another turn until you log in again or add an API key.",
    );
    expect(chatgptLogoutConfirmMessage({ ...onPlan, keyLastFour: "wxyz" })).toContain("or choose your API key.");
    expect(chatgptLogoutConfirmMessage({ ...onPlan, account: "key", keyLastFour: "wxyz" })).toContain("so they carry on.");
  });

  test("waiting, failed, no plan and a failed check each say so and keep the button", () => {
    expect(chatgptSignInRowCopy({ ...known, signingIn: true }).status).toBe("busy");
    const failed = chatgptSignInRowCopy({ ...known, signInFailed: true });
    expect(failed.status).toBe("error");
    expect(failed.cta?.label).toBe("Continue with ChatGPT");
    const noPlan = chatgptSignInRowCopy({ ...known, reason: "no_plan_usage" });
    expect(noPlan.detail).toContain("plan doesn’t include Codex");
    expect(noPlan.cta?.label).toBe("Continue with ChatGPT");
    const unknown = chatgptSignInRowCopy({ ...known, signedIn: null, reason: "probe_failed" });
    expect(unknown.status).toBe("error");
    expect(unknown.cta?.label).toBe("Continue with ChatGPT");
  });

  test("a waiting sign-in offers Cancel, and says where an open one is", () => {
    const waiting = chatgptSignInRowCopy({ ...known, signingIn: true });
    expect(waiting.cta).toBeUndefined();
    expect(waiting.secondaryCta).toEqual({ label: "Cancel", action: "cancel-sign-in" });
    expect(waiting.detail).toBe("Waiting for the browser…");
    const open = chatgptSignInRowCopy({ ...known, signingIn: true, signInAlreadyOpen: true });
    expect(open.detail).toBe("Finish the login already open in your browser.");
    expect(open.secondaryCta?.action).toBe("cancel-sign-in");
  });

  test("a failed sign-in states why, when the store knows", () => {
    const why = chatgptSignInRowCopy({
      ...known,
      signInFailed: true,
      signInError: "Tug isn’t connected, so the login couldn’t start.",
    });
    expect(why.detail).toBe("Tug isn’t connected, so the login couldn’t start.");
    expect(why.cta?.action).toBe("sign-in");
  });

  test("a ChatGPT account without a usable plan says so", () => {
    const noPlan = { ...known, reason: "no_plan_usage" };
    const said = "This account’s plan doesn’t include Codex.";
    expect(chatgptSignInRowCopy(noPlan)).toMatchObject({ status: "error", detail: said });
    // The sign-in that found it out finished with no error of its own.
    expect(chatgptSignInRowCopy({ ...noPlan, signInFailed: true }).detail).toBe(said);
    // On a key already, nothing is wrong.
    const onKey = chatgptSignInRowCopy({ ...noPlan, account: "key", keyLastFour: "wxyz" });
    expect(onKey).toMatchObject({ status: "active", detail: said });
  });

  test("signing in while on a key says that it moves sessions to the plan", () => {
    expect(chatgptSignInRowCopy({ ...known, account: "key", keyLastFour: "wxyz" }).detail).toBe(
      "Moves Codex to your ChatGPT plan",
    );
  });

  test("no key: a field to add one, and what it costs", () => {
    const row = openaiKeyRowCopy(known);
    expect(row).toEqual({
      status: "active",
      label: "Use an OpenAI API key",
      detail: "Billed per token",
      note: undefined,
      keyField: "ready",
    });
    expect(openaiKeyRowCopy({ ...known, authProbed: false }).keyField).toBeUndefined();
    expect(openaiKeyRowCopy({ ...known, addingKey: true })).toMatchObject({ status: "busy", keyField: "waiting" });
  });

  test("exactly one account is in use: its row wears the check, and the other offers itself", () => {
    const both = { ...known, signedIn: true, reason: null, email: "a@example.com", keyLastFour: "wxyz" };
    const onPlan = { ...both, account: "plan" as const };
    expect(chatgptSignInRowCopy(onPlan).cta).toBeUndefined();
    expect(openaiKeyRowCopy(onPlan)).toMatchObject({
      status: "done",
      detail: "Ends in wxyz · Not in use",
      cta: { label: "Use", action: "use-key" },
      secondaryCta: { label: "Remove", action: "remove-key" },
    });
    const onKey = { ...both, account: "key" as const };
    expect(openaiKeyRowCopy(onKey)).toMatchObject({ status: "done", detail: "Ends in wxyz · Billed per token" });
    expect(openaiKeyRowCopy(onKey).cta).toBeUndefined();
    expect(chatgptSignInRowCopy(onKey)).toMatchObject({
      detail: "a@example.com · Not in use",
      cta: { label: "Use", action: "use-plan" },
      secondaryCta: { label: "Log Out…", action: "sign-out" },
    });
  });

  test("a plan that ended leaves the key offered and not used", () => {
    expect(openaiKeyRowCopy({ ...known, keyLastFour: "wxyz" })).toMatchObject({
      status: "active",
      detail: "Ends in wxyz · Not in use",
      cta: { label: "Use", action: "use-key" },
    });
  });

  test("a refusal is said, and the field or the buttons stay", () => {
    const refused = { request: "add_key" as const, message: "OpenAI didn’t accept that key." };
    expect(openaiKeyRowCopy({ ...known, accountError: refused })).toMatchObject({
      status: "error",
      detail: refused.message,
      keyField: "ready",
    });
    const unmoved = { request: "choose" as const, message: "Tug isn’t connected, so nothing was changed." };
    expect(openaiKeyRowCopy({ ...known, keyLastFour: "wxyz", accountError: unmoved })).toMatchObject({
      status: "error",
      detail: unmoved.message,
      cta: { action: "use-key" },
      secondaryCta: { action: "remove-key" },
    });
  });

  test("a key that could not be checked, and a key in the environment, are both said", () => {
    expect(openaiKeyRowCopy({ ...known, account: "key", keyLastFour: "wxyz", keyUnchecked: true }).detail).toBe(
      "Ends in wxyz · Billed per token · Not checked with OpenAI",
    );
    for (const facts of [known, { ...known, keyLastFour: "wxyz" }]) {
      expect(openaiKeyRowCopy({ ...facts, environmentKey: true }).note).toBe(OPENAI_ENVIRONMENT_KEY_NOTE);
    }
  });
});

describe("the GitHub rows", () => {
  const PAGE = "https://example.com/install";
  const answer = (gh: Partial<GhView>, rest: Partial<GhSetupSnapshot> = {}): GhSetupSnapshot => ({
    gh: { state: "missing", path: null, account: null, detail: null, offer: null, download: null, ...gh },
    version: null,
    versionAsked: false,
    checking: false,
    ...rest,
  });

  test("before an answer the row looks, and with nobody looking it offers to", () => {
    const none = { gh: null, version: null, versionAsked: false, checking: false };
    expect(ghInstallRowCopy({ ...none, checking: true })).toMatchObject({ status: "busy", detail: "Looking for gh…" });
    expect(ghInstallRowCopy(none)).toMatchObject({ status: "active", recheck: true });
    expect(ghLoginRowCopy(none)).toEqual({ status: "pending", label: "Log in to GitHub" });
  });

  test("a missing gh shows the one command, and the login waits on it", () => {
    const missing = answer({ offer: "brew install gh" });
    expect(ghInstallRowCopy(missing)).toEqual({
      status: "active",
      label: "Install the GitHub CLI",
      detail: "Run in a terminal:",
      command: "brew install gh",
    });
    expect(ghLoginRowCopy(missing).status).toBe("pending");
  });

  test("with no command the version is wanted once, and Download stands in when GitHub can't say", () => {
    const unasked = answer({ download: PAGE });
    expect(ghVersionWanted(unasked)).toBe(true);
    expect(ghInstallRowCopy({ ...unasked, checking: true })).toMatchObject({
      status: "busy",
      detail: "Finding the newest version…",
    });
    const asked = answer({ download: PAGE }, { versionAsked: true });
    expect(ghVersionWanted(asked)).toBe(false);
    expect(ghInstallRowCopy(asked)).toMatchObject({ status: "active", download: PAGE });
    expect(ghVersionWanted(answer({ offer: "brew install gh" }))).toBe(false);
  });

  test("a gh that is here settles the install row, and signed out shows its command", () => {
    const out = answer({ state: "signedOut", offer: "/Users/a/.local/bin/gh auth login" }, { version: "2.108.0" });
    expect(ghInstallRowCopy(out)).toEqual({
      status: "done",
      label: "GitHub CLI installed",
      detail: "Version 2.108.0",
    });
    expect(ghLoginRowCopy(out)).toMatchObject({ status: "active", command: "/Users/a/.local/bin/gh auth login" });
    expect(ghLoginRowCopy(answer({ state: "signedIn", account: "octo" }))).toEqual({
      status: "done",
      label: "Logged in to GitHub",
      detail: "octo",
    });
  });

  test("an unknown state gives its reason and a recheck, and never says gh is missing", () => {
    const unknown = answer({ state: "unknown", detail: "error connecting to api.github.com" });
    expect(ghInstallRowCopy(unknown).status).toBe("done");
    expect(ghLoginRowCopy(unknown)).toEqual({
      status: "error",
      label: "Couldn’t check your GitHub login",
      detail: "error connecting to api.github.com",
      recheck: true,
    });
    expect(ghLoginRowCopy({ ...unknown, checking: true })).toMatchObject({ status: "busy" });
  });
});
