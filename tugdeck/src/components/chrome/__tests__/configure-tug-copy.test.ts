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
  claudeLogoutQuestion,
  logoutActionFor,
  logoutStepSentence,
  logoutUnavailableCopy,
  logoutRemainingCopy,
  claudeAccountLine,
  type LoginFacts,
  claudeInstalledCopy,
  claudeTooOldCopy,
  claudeTooOldOfflineCopy,
  claudeTooOldTurnRefusal,
  sessionTurnRefusal,
  isClaudeBelowMinimum,
  MIN_CLAUDE_CODE_VERSION,
  compareVersions,
  hostToolsCopy,
  authOfflineCopy,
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
  chatgptAccountCopy,
  codexFound,
  codexVersionCopy,
  HOST_WORDS,
  hostAbout,
  hostAccountCopy,
  hostFound,
  hostVersionCopy,
  type HostCli,
  projectFolderFound,
} from "../configure-tug-copy";
import { ghVersionWanted } from "@/lib/gh-setup-store";
import type { GhView } from "@/lib/gh-view";
import type { OpenaiAuthSnapshot } from "@/lib/openai-auth-store";
import type { ProjectFolder } from "@/lib/project-folders-store";

describe("what a suggested folder holds", () => {
  const said = (found: Partial<ProjectFolder>): string =>
    projectFolderFound({
      path: "/code",
      kind: "holds",
      projects: 0,
      partial: false,
      worked: 0,
      lastWorked: null,
      ...found,
    });

  test("the projects held, and how many were worked in", () => {
    expect(said({ projects: 14, worked: 6 })).toBe(
      "14 projects. You have worked in 6 of them with Claude Code or Codex.",
    );
    expect(said({ projects: 3 })).toBe("3 projects.");
    expect(said({ projects: 1 })).toBe("1 project.");
    expect(said({ projects: 1, worked: 1 })).toBe(
      "1 project. You have worked in it with Claude Code or Codex.",
    );
  });

  test("a look that stopped early says there may be more", () => {
    expect(said({ projects: 14, partial: true })).toBe("At least 14 projects.");
    expect(said({ projects: 14, worked: 6, partial: true })).toBe(
      "At least 14 projects. You have worked in 6 of them with Claude Code or Codex.",
    );
  });

  test("one project, and a folder yet to be made", () => {
    expect(said({ kind: "one", projects: 1, worked: 1 })).toBe(
      "One project. Every session opens in it.",
    );
    expect(said({ kind: "new" })).toBe(
      "New. Tug makes it, and each project gets a folder inside.",
    );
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
    expect(copy).toBe(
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
    expect(copy).toBe(
      `Your subscription login was removed, but Claude Code is still logged in through the ant CLI's "work" Console profile. It is billed per token to its Console organization. To log out of it, run ant auth logout in a terminal.`,
    );
  });

  test("a subscription still in place after a logout is said plainly", () => {
    const copy = logoutRemainingCopy({ email: "user@example.com", loginSource: "subscription" });
    expect(copy).toContain("still logged in with your Claude subscription");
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

describe("claudeLogoutQuestion", () => {
  test("leads with the sessions a logout would stop, and says nothing of none", () => {
    const account: LoginFacts = { email: "a@b.com", loginSource: "subscription" };
    const rest = logoutConfirmMessage(account);
    expect(claudeLogoutQuestion(account, 0)).toBe(`Log out of Claude? ${rest}`);
    expect(claudeLogoutQuestion(account, 1)).toBe(`Log out of Claude? 1 session is working. ${rest}`);
    expect(claudeLogoutQuestion(account, 3)).toBe(`Log out of Claude? 3 sessions are working. ${rest}`);
  });
});

describe("claudeAccountLine", () => {
  const profile = {
    name: "default",
    configDir: "/Users/u/.config/anthropic",
    authType: "user_oauth",
    organizationId: "org-1",
    workspaceId: null,
  };

  test("a subscription reads as its email and plan, and is never left empty", () => {
    expect(
      claudeAccountLine({ email: "a@b.com", loginSource: "subscription", subscriptionType: "max" }),
    ).toBe("a@b.com · Claude Max");
    expect(claudeAccountLine({ email: null, loginSource: "subscription" })).toBe("Your Claude subscription");
    expect(claudeAccountLine(null)).toBe("Logged in");
  });

  test("every other source names what it is and that it is billed per token, not to the plan", () => {
    expect(claudeAccountLine({ email: null, loginSource: "console_profile", profile })).toBe(
      "Console profile “default” · Billed per token, not your Claude plan",
    );
    expect(
      claudeAccountLine({ email: null, loginSource: "environment_key", apiKeySource: "ANTHROPIC_API_KEY" }),
    ).toBe(`API key · ${PAID_LOGIN_DETAIL}`);
    expect(claudeAccountLine({ email: null, loginSource: "environment_token" })).toBe(
      `Auth token · ${PAID_LOGIN_DETAIL}`,
    );
    expect(claudeAccountLine({ email: null, loginSource: "settings_helper" })).toBe(
      `Key helper · ${PAID_LOGIN_DETAIL}`,
    );
  });

  test("unknown is said plainly, and says it may be billed per token", () => {
    expect(claudeAccountLine({ email: null, loginSource: "unknown", authMethod: "oauth_token" })).toBe(
      "Unknown account. It may be billed per token.",
    );
  });

  test("a source outranking a stored subscription still says it is not the plan", () => {
    expect(
      claudeAccountLine({ email: null, loginSource: "settings_helper", subscriptionStored: true }),
    ).toEndWith(PAID_LOGIN_DETAIL);
    expect(
      claudeAccountLine({ email: "a@b.com", loginSource: "subscription", subscriptionStored: true }),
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
  test("behind the channel → names both versions and offers the update", () => {
    expect(claudeInstalledCopy("2.1.222", "2.1.226")).toEqual({
      detail: "2.1.222 · 2.1.226 is available",
      updatable: true,
    });
  });

  test("current, or ahead of the channel → up to date, never offered a downgrade", () => {
    expect(claudeInstalledCopy("2.1.226", "2.1.226")).toEqual({
      detail: "2.1.226 · Up to date",
      updatable: false,
    });
    expect(claudeInstalledCopy("2.2.0", "2.1.226")).toEqual({
      detail: "2.2.0 · Up to date",
      updatable: false,
    });
  });

  test("no channel answer → names what is installed and says no more", () => {
    expect(claudeInstalledCopy("2.1.222", null)).toEqual({ detail: "2.1.222", updatable: false });
  });

  test("no version read → no version claimed, and nothing offered", () => {
    expect(claudeInstalledCopy(null, null)).toEqual({ detail: "Installed", updatable: false });
    expect(claudeInstalledCopy(null, "2.1.226")).toEqual({ detail: "Installed", updatable: false });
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

  test("the line names the floor and what is installed", () => {
    expect(claudeTooOldCopy("2.1.200")).toBe("2.1.200 · Tug needs 2.1.285 or later");
  });

  test("offline, the line names the network as why the update cannot run", () => {
    const said = claudeTooOldOfflineCopy("2.1.200");
    expect(said).toContain("needs 2.1.285 or later");
    expect(said).toContain("This Mac has 2.1.200");
    expect(said).toContain("offline");
    // What is still possible, and what is not — never a bare failure.
    expect(said).toContain("can read your sessions");
    expect(said).toContain("a turn needs");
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

  test("says it is looking before the probe has answered, and offers nothing", () => {
    expect(hostToolsCopy({ ...probed, probed: false })).toEqual({ detail: "Looking for git…" });
  });

  test("a machine with no git gets the offer and its size", () => {
    // The number is the point: an Install button that does not say what it
    // costs is an ambush.
    expect(hostToolsCopy(probed)).toEqual({
      detail: "Not installed. It comes with Apple’s Command Line Tools, about 3 GB.",
      cta: "Install",
    });
  });

  test("a git at the floor is settled and asks nothing", () => {
    expect(
      hostToolsCopy({
        ...probed,
        gitVersion: "2.39.5",
        gitPath: "/usr/bin/git",
        developerDir: "/Library/Developer/CommandLineTools",
        usable: true,
      }),
    ).toEqual({ detail: "2.39.5" });
  });

  test("an old Apple git is offered the same install, and names the floor on the wire", () => {
    const old = {
      ...probed,
      gitVersion: "2.19.1",
      gitPath: "/usr/bin/git",
      developerDir: "/Library/Developer/CommandLineTools",
    };
    expect(hostToolsCopy(old)).toEqual({ detail: "2.19.1 · Tug needs 2.23 or later", cta: "Install" });
    expect(hostToolsCopy({ ...old, gitFloor: "2.30" }).detail).toContain("2.30");
  });

  test("an old third-party git is named, not offered a button that cannot work", () => {
    // Installing Apple's tools would leave the older git first on PATH and
    // change nothing, so the line points at the path instead of pretending.
    const copy = hostToolsCopy({ ...probed, gitVersion: "2.19.1", gitPath: "/opt/homebrew/bin/git" });
    expect(copy.detail).toContain("/opt/homebrew/bin/git");
    expect(copy.cta).toBeUndefined();
    // Setup waits on git, so the one who updates it by hand has a way to say so.
    expect(copy.recheck).toBe(true);
  });

  test("an accepted offer waits with Apple's installer and offers a recheck", () => {
    expect(hostToolsCopy({ ...probed, offering: true })).toEqual({
      detail: "Follow Apple’s installer.",
      working: true,
      recheck: true,
    });
  });

  test("an offer that genuinely failed says so and offers a retry", () => {
    expect(hostToolsCopy({ ...probed, offerError: "no network" })).toEqual({
      detail: "no network",
      cta: "Retry",
    });
  });
});

describe("authOfflineCopy", () => {
  test("an unanswered probe says it does not know, rather than that you are logged out", () => {
    const said = authOfflineCopy("probe_failed");
    expect(said).toContain("didn’t answer");
    expect(said.toLowerCase()).not.toContain("logged out");
  });

  test("a known logout while offline names the network as the reason", () => {
    expect(authOfflineCopy("logged_out_offline")).toBe("Logged out. You’re offline.");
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

describe("the Codex section ([B14])", () => {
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

  const plan = {
    ...known,
    signedIn: true,
    reason: null,
    email: "a@example.com",
    planType: "plus",
    account: "plan" as const,
  };

  test("no codex: the one command tugcast chose, to run — never an Install", () => {
    expect(codexVersionCopy({ ...known, installed: null, command: "brew install --cask codex" })).toEqual({
      detail: "Not installed. Run this in a terminal:",
      command: "brew install --cask codex",
    });
  });

  test("below the floor: the update tugcast chose, and what Tug needs", () => {
    const command = "npm install -g @openai/codex@latest";
    expect(codexVersionCopy({ ...known, installed: "0.150.0", command })).toEqual({
      detail: "0.150.0 · Tug needs 0.166.0 or later. Run this in a terminal:",
      command,
    });
  });

  test("with no command to show, the line still rechecks", () => {
    expect(codexVersionCopy({ ...known, installed: null })).toEqual({
      detail: "Not installed.",
      cta: { label: "Recheck", action: "recheck" },
    });
  });

  test("installed and current: its version, and no button", () => {
    expect(codexVersionCopy(known)).toEqual({ detail: "0.179.0" });
    expect(codexVersionCopy({ ...known, versionProbed: false })).toEqual({ detail: "Looking for Codex…" });
  });

  test("until codex is installed there is no account line, unless an account is already here", () => {
    for (const versionProbed of [true, false]) {
      expect(chatgptAccountCopy({ ...known, installed: null, versionProbed, environmentKey: true })).toBeNull();
    }
    expect(chatgptAccountCopy({ ...plan, installed: null })?.detail).toBe("a@example.com · Plus");
  });

  test("logged out: the button reads Continue with ChatGPT", () => {
    expect(chatgptAccountCopy(known)).toEqual({
      detail: "Logged out",
      cta: { label: "Continue with ChatGPT", action: "sign-in" },
    });
  });

  test("logged in: the account and its plan, and nothing to press", () => {
    expect(chatgptAccountCopy(plan)).toEqual({ detail: "a@example.com · Plus" });
  });

  test("the Log Out confirm names the account and what it does to Codex sessions", () => {
    expect(chatgptLogoutConfirmMessage(plan)).toBe(
      "You're logged in as a@example.com. Your Codex sessions can't take another turn until you log in again.",
    );
    expect(chatgptLogoutConfirmMessage({ ...plan, account: "key", keyLastFour: "wxyz" })).toContain("so they carry on.");
  });

  test("failed, no plan and a failed check each say so and keep the button", () => {
    const said = (over: Partial<OpenaiAuthSnapshot>): string => {
      const copy = chatgptAccountCopy({ ...known, ...over });
      expect(copy?.cta?.label).toBe("Continue with ChatGPT");
      return copy?.detail ?? "";
    };
    expect(said({ signInFailed: true })).toBe("Login didn’t finish.");
    const why = "Tug isn’t connected, so the login couldn’t start.";
    expect(said({ signInFailed: true, signInError: why })).toBe(why);
    expect(said({ signedIn: null, reason: "probe_failed" })).toBe("Couldn’t check your login.");
    const noPlan = "This account’s plan doesn’t include Codex.";
    expect(said({ reason: "no_plan_usage" })).toBe(noPlan);
    // The login that found it out finished with no error of its own.
    expect(said({ reason: "no_plan_usage", signInFailed: true })).toBe(noPlan);
  });

  test("a waiting login offers Cancel, and says where an open one is", () => {
    const waiting = chatgptAccountCopy({ ...known, signingIn: true });
    expect(waiting).toEqual({
      detail: "Finish in your browser.",
      working: true,
      cta: { label: "Cancel", action: "cancel-sign-in" },
    });
    expect(chatgptAccountCopy({ ...known, signingIn: true, signInAlreadyOpen: true })?.detail).toBe(
      "Finish the login already open in your browser.",
    );
  });

  test("logging in while on a key says that it moves sessions to the plan", () => {
    expect(chatgptAccountCopy({ ...known, account: "key", keyLastFour: "wxyz" })?.detail).toBe(
      "Codex is on an API key. Logging in moves it to your ChatGPT plan.",
    );
  });

  test("a key stored earlier in use: the account offers the plan, and says why a move failed", () => {
    const onKey = { ...plan, planType: null, keyLastFour: "wxyz", account: "key" as const };
    expect(chatgptAccountCopy(onKey)).toEqual({
      detail: "a@example.com · Not in use",
      cta: { label: "Use", action: "use-plan" },
    });
    const message = "Tug isn’t connected, so nothing was changed.";
    expect(chatgptAccountCopy({ ...onKey, accountError: { request: "choose", message } })).toMatchObject({
      detail: message,
      cta: { action: "use-plan" },
    });
  });

  test("not in use, it says what Tug found, and claims nothing it could not check", () => {
    expect(codexFound({ ...known, versionProbed: false })).toBe("Tug is looking for Codex…");
    expect(codexFound({ ...known, installed: null })).toStartWith("Tug didn’t find Codex on this Mac.");
    expect(codexFound(plan)).toBe("Tug found Codex 0.179.0, logged in as a@example.com on ChatGPT Plus.");
    expect(codexFound(known)).toBe("Tug found Codex 0.179.0. Nobody is logged in to it.");
    expect(codexFound({ ...known, account: "key" })).toBe("Tug found Codex 0.179.0, on an API key.");
    expect(codexFound({ ...known, signedIn: null })).toBe(
      "Tug found Codex 0.179.0. It couldn’t check who is logged in.",
    );
    expect(codexFound({ ...known, authProbed: false })).toContain("checking its login");
  });
});

describe("the code hosts' sections", () => {
  const PAGE = "https://example.com/install";
  const answer = (cli: Partial<GhView>, rest: Partial<HostCli> = {}): HostCli => ({
    cli: { state: "missing", path: null, account: null, detail: null, offer: null, download: null, ...cli },
    version: null,
    checking: false,
    ...rest,
  });
  const silent: HostCli = { cli: null, version: null, checking: true };

  test("before an answer there is nothing to press and no account", () => {
    expect(hostVersionCopy(silent)).toEqual({ detail: "Looking for it…" });
    expect(hostAccountCopy(silent)).toBeNull();
  });

  test("a missing CLI shows the one command, and there is no account yet", () => {
    const missing = answer({ offer: "brew install gh" });
    expect(hostVersionCopy(missing)).toEqual({
      detail: "Not installed. Run this in a terminal:",
      command: "brew install gh",
    });
    expect(hostAccountCopy(missing)).toBeNull();
  });

  test("with no command the version is wanted once, and Download stands in when GitHub can't say", () => {
    const { cli } = answer({ download: PAGE });
    expect(ghVersionWanted({ gh: cli, version: null, versionAsked: false, checking: false })).toBe(true);
    expect(ghVersionWanted({ gh: cli, version: null, versionAsked: true, checking: false })).toBe(false);
    expect(
      ghVersionWanted({
        gh: answer({ offer: "brew install gh" }).cli,
        version: null,
        versionAsked: false,
        checking: false,
      }),
    ).toBe(false);
    expect(hostVersionCopy(answer({ download: PAGE }, { checking: true })).detail).toBe(
      "Finding the newest version…",
    );
    expect(hostVersionCopy(answer({ download: PAGE })).download).toBe(PAGE);
    expect(hostVersionCopy(answer({})).recheck).toBe(true);
  });

  test("a CLI that is here says its version, and logged out shows its command", () => {
    const out = answer({ state: "signedOut", offer: "/Users/a/.local/bin/gh auth login" }, { version: "2.108.0" });
    expect(hostVersionCopy(out)).toEqual({ detail: "2.108.0" });
    expect(hostAccountCopy(out)).toEqual({
      detail: "Logged out. Run this in a terminal:",
      command: "/Users/a/.local/bin/gh auth login",
    });
    expect(hostAccountCopy(answer({ state: "signedIn", account: "someone on git.acme.test" }))).toEqual({
      detail: "someone on git.acme.test",
    });
  });

  test("an unknown state gives its reason and a recheck, and never says the CLI is missing", () => {
    const unknown = answer({ state: "unknown", detail: "error connecting to api.github.com" });
    expect(hostVersionCopy(unknown)).toEqual({ detail: "Installed" });
    expect(hostAccountCopy(unknown)).toEqual({ detail: "error connecting to api.github.com", recheck: true });
    expect(hostAccountCopy({ ...unknown, checking: true })).toEqual({ detail: "Checking your login…" });
    expect(hostFound(HOST_WORDS.github, unknown)).toBe(
      "Tug found the GitHub CLI. It couldn’t check who is logged in.",
    );
  });

  test("each host says what it gives, in use or not", () => {
    expect(hostAbout(HOST_WORDS.github)).toBe("Pull requests and reviews, in the Lookout card.");
    expect(hostFound(HOST_WORDS.gitlab, answer({}))).toBe(
      "Tug didn’t find the GitLab CLI. With it, the Lookout card shows merge requests and reviews.",
    );
    expect(hostFound(HOST_WORDS.github, answer({ state: "signedIn", account: "octo" }))).toBe(
      "Tug found the GitHub CLI, logged in as octo.",
    );
  });
});
