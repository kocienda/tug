/**
 * The rules of Configure Tug: where each section stands, what claims the app
 * and what Start and Done wait on, which groups open by themselves, which
 * button is Return's, and what the projects folder comes to.
 */

import { describe, expect, test } from "bun:test";

import type { AuthAccount } from "@/lib/auth-store";
import type { Folder } from "@/lib/folder-store";
import type { GhView } from "@/lib/gh-view";
import type { OpenaiAuthSnapshot } from "@/lib/openai-auth-store";
import type { ProjectFolder } from "@/lib/project-folders-store";
import { parseSetupGroup } from "@/lib/configure-tug-request-store";
import {
  choiceFromReading,
  claudeLogoutView,
  claudeStanding,
  codexLogoutView,
  codexLooking,
  codexReady,
  firstSessionIn,
  folderChoices,
  folderOutcome,
  gitStanding,
  homeRelative,
  hostReady,
  NO_VISIT,
  openingAfter,
  openingAsked,
  openingFolded,
  openingFor,
  optionalStanding,
  projectsStanding,
  raisedBy,
  requirementMet,
  returnHome,
  setupClaim,
  standingBadge,
  stillNeeded,
  stillNeededLine,
  visitAfter,
  type ClaimFacts,
  type FolderChoice,
  type SectionId,
  type SectionState,
  type Standing,
} from "../configure-tug-sections";

const at = (id: SectionId, state: SectionState, looking = false): Standing => ({ id, state, looking });
const looking = (id: SectionId): Standing => at(id, "busy", true);

/** Every section, all that is required met and nothing optional in use, but for `over`. */
function panel(...over: Standing[]): Standing[] {
  const rest: Standing[] = [
    at("claude", "done"),
    at("codex", "off"),
    at("projects", "done"),
    at("git", "done"),
    at("github", "off"),
    at("gitlab", "off"),
  ];
  return rest.map((s) => over.find(({ id }) => id === s.id) ?? s);
}

describe("where a section stands", () => {
  const auth = {
    loggedIn: true as boolean | null,
    reason: null as "claude_missing" | "logged_out" | "probe_failed" | null,
    signingIn: false,
    installing: false,
    verifyingInstall: false,
  };
  const now = { tooOld: false, updating: false, overdue: false };

  test("Claude Code: missing, logged out, too old and a failed probe all need the user", () => {
    expect(claudeStanding(auth, now).state).toBe("done");
    for (const reason of ["claude_missing", "logged_out"] as const) {
      expect(claudeStanding({ ...auth, loggedIn: false, reason }, now).state).toBe("needs");
    }
    expect(claudeStanding(auth, { ...now, tooOld: true }).state).toBe("needs");
    const failed = claudeStanding({ ...auth, loggedIn: null, reason: "probe_failed" }, now);
    expect(failed).toEqual(at("claude", "needs"));
  });

  test("Claude Code: silence is looking, until it has gone on too long", () => {
    const silent = { ...auth, loggedIn: null };
    expect(claudeStanding(silent, now)).toEqual(looking("claude"));
    expect(claudeStanding(silent, { ...now, overdue: true })).toEqual(at("claude", "needs"));
  });

  test("Claude Code: work under way is busy, but an update nothing waits on leaves it settled", () => {
    const out = { ...auth, loggedIn: false, reason: "logged_out" as const };
    expect(claudeStanding({ ...out, signingIn: true }, now).state).toBe("busy");
    expect(claudeStanding({ ...out, installing: true }, now).state).toBe("busy");
    expect(claudeStanding(auth, { ...now, tooOld: true, updating: true }).state).toBe("busy");
    expect(claudeStanding(auth, { ...now, updating: true }).state).toBe("done");
  });

  test("git: looked for, missing, being installed, and never off", () => {
    const tools = { probed: true, usable: false, offering: false };
    expect(gitStanding({ ...tools, probed: false }, false)).toEqual(looking("git"));
    expect(gitStanding({ ...tools, probed: false }, true)).toEqual(at("git", "needs"));
    expect(gitStanding(tools, false).state).toBe("needs");
    expect(gitStanding({ ...tools, offering: true }, false).state).toBe("busy");
    expect(gitStanding({ ...tools, usable: true }, false).state).toBe("done");
  });

  test("the projects folder is settled by being stored, not by being suggested", () => {
    expect(projectsStanding("", false).state).toBe("needs");
    expect(projectsStanding("", true).state).toBe("busy");
    expect(projectsStanding("/code", false).state).toBe("done");
  });

  test("an optional tool not in use is off, whatever was found of it", () => {
    for (const ready of [true, false, null]) {
      expect(optionalStanding("github", { inUse: false, ready, looking: false }).state).toBe("off");
    }
    const used = { inUse: true, ready: null, looking: false };
    expect(optionalStanding("github", { ...used, ready: true }).state).toBe("done");
    expect(optionalStanding("github", { ...used, ready: false }).state).toBe("needs");
    expect(optionalStanding("github", used).state).toBe("needs");
    expect(optionalStanding("github", { ...used, looking: true })).toEqual(looking("github"));
    expect(optionalStanding("codex", { ...used, ready: false, working: true }).state).toBe("busy");
  });

  test("Codex is ready on an account it can run on, and unknown until both probes answer", () => {
    const openai: OpenaiAuthSnapshot = {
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
      reason: null,
      authProbed: true,
      signingIn: false,
      signInAlreadyOpen: false,
      signInFailed: false,
      signInError: null,
      firstSignInNotice: false,
    };
    const out = { ...openai, signedIn: false, account: null };
    expect(codexReady(openai)).toBe(true);
    expect(codexReady({ ...out, account: "key" })).toBe(true);
    expect(codexReady(out)).toBe(false);
    expect(codexReady({ ...out, installed: null })).toBe(false);
    expect(codexReady({ ...out, versionProbed: false })).toBeNull();
    expect(codexReady({ ...out, authProbed: false })).toBeNull();
    // The check ran and could not tell, which says nothing about the user.
    expect(codexReady({ ...out, signedIn: null })).toBeNull();
    expect(codexLooking({ ...out, authProbed: false })).toBe(true);
    expect(codexLooking({ ...out, installed: null, authProbed: false })).toBe(false);
    expect(codexLooking({ ...out, signedIn: null })).toBe(false);
  });

  test("a host is ready when its CLI is logged in, and unknown when it could not say", () => {
    const cli = (state: GhView["state"]): GhView => ({
      state,
      path: null,
      account: null,
      detail: null,
      offer: null,
      download: null,
    });
    expect(hostReady(cli("signedIn"))).toBe(true);
    expect(hostReady(cli("signedOut"))).toBe(false);
    expect(hostReady(cli("missing"))).toBe(false);
    expect(hostReady(cli("unknown"))).toBeNull();
    expect(hostReady(null)).toBeNull();
  });

  test("a requirement nobody has answered is neither met nor unmet", () => {
    expect(requirementMet(at("git", "done"))).toBe(true);
    expect(requirementMet(at("git", "needs"))).toBe(false);
    expect(requirementMet(at("git", "busy"))).toBe(false);
    expect(requirementMet(looking("git"))).toBeNull();
  });
});

describe("a group header's badges", () => {
  const said = (s: Standing): string => `${standingBadge(s).look}: ${standingBadge(s).text}`;

  test("required and optional, in each state", () => {
    expect(said(at("claude", "done"))).toBe("settled: Claude Code ready");
    expect(said(at("projects", "done"))).toBe("settled: Projects folder ready");
    expect(said(at("codex", "done"))).toBe("settled: Codex in use");
    expect(said(at("github", "off"))).toBe("offered: GitHub optional");
    expect(said(at("projects", "needs"))).toBe("todo: Set up projects folder");
    expect(said(at("git", "busy"))).toBe("todo: Set up git");
    expect(said(at("gitlab", "needs"))).toBe("todo: Set up GitLab");
  });

  test("a question still out is not a call to action", () => {
    expect(said(looking("git"))).toBe("offered: Checking git");
    // One that is not in use is on offer whether or not Tug has looked.
    expect(said(at("codex", "off", true))).toBe("offered: Codex optional");
  });
});

describe("what claims the app", () => {
  const fine: ClaimFacts = {
    suppressed: false,
    firstRun: false,
    unmet: false,
    loginUnknown: false,
    loggedIn: true,
    reason: null,
    claudeTooOld: false,
    gitMissing: false,
    pathStatus: null,
  };
  const loggedOut: ClaimFacts = { ...fine, loggedIn: false, reason: "logged_out", unmet: true };
  const claims: Record<string, ClaimFacts> = {
    "logged out": loggedOut,
    "Claude Code missing": { ...loggedOut, reason: "claude_missing" },
    "Claude Code too old": { ...fine, claudeTooOld: true, unmet: true },
    "git missing": { ...fine, gitMissing: true, unmet: true },
    "a first run": { ...fine, firstRun: true },
  };

  test("each thing known to be missing, and an unfinished first run", () => {
    expect(setupClaim(fine)).toBe("none");
    for (const [name, facts] of Object.entries(claims)) {
      expect(setupClaim(facts), name).toBe("standing");
    }
  });

  test("suppression beats every one of them", () => {
    for (const [name, facts] of Object.entries(claims)) {
      expect(setupClaim({ ...facts, suppressed: true }), name).toBe("none");
    }
  });

  test("a set-up user with no stored folder, or a probe still out, is not held", () => {
    expect(setupClaim({ ...fine, unmet: true })).toBe("none");
    expect(setupClaim({ ...fine, unmet: true, loggedIn: null })).toBe("none");
  });

  test("a login probe that could not tell claims nothing", () => {
    const unknown = { ...fine, loggedIn: null, reason: "probe_failed" as const, loginUnknown: true, unmet: true };
    expect(setupClaim(unknown)).toBe("none");
  });

  test("no route relaxes what only a download can put right", () => {
    for (const name of ["logged out", "Claude Code too old", "git missing"]) {
      expect(setupClaim({ ...claims[name], pathStatus: "unsatisfied" }), name).toBe("relaxed");
    }
    const all = { ...loggedOut, claudeTooOld: true, gitMissing: true, pathStatus: "unsatisfied" };
    expect(setupClaim(all)).toBe("relaxed");
    // A missing Claude Code keeps its claim, and holds the others' with it.
    expect(setupClaim({ ...all, reason: "claude_missing" })).toBe("standing");
  });

  test("only the believed negative relaxes: a route, or no report, leaves the claim", () => {
    // `satisfied` is what captive wifi reports while nothing gets through, and
    // `null` is a host that has said nothing.
    for (const pathStatus of ["satisfied", "requiresConnection", null]) {
      for (const [name, facts] of Object.entries(claims)) {
        expect(setupClaim({ ...facts, pathStatus }), `${name}, ${pathStatus}`).toBe("standing");
      }
    }
  });

  test("a first run claims while its probes are out, and lets go when it cannot be finished", () => {
    const first = { ...fine, firstRun: true, unmet: true, loggedIn: null };
    expect(setupClaim(first)).toBe("standing");
    expect(setupClaim({ ...first, pathStatus: "unsatisfied" })).toBe("relaxed");
    expect(setupClaim({ ...first, loginUnknown: true })).toBe("relaxed");
    // Offline with nothing missing, Start can still be pressed.
    expect(setupClaim({ ...claims["a first run"], pathStatus: "unsatisfied" })).toBe("standing");
  });

  test("a panel whose claim is met stays up, and one whose claim is relaxed goes", () => {
    expect(raisedBy("no", "none")).toBe("no");
    expect(raisedBy("no", "standing")).toBe("claimed");
    expect(raisedBy("claimed", "none")).toBe("met");
    expect(raisedBy("met", "none")).toBe("met");
    expect(raisedBy("claimed", "relaxed")).toBe("no");
    // A claim answered after it was let go raises nothing.
    expect(raisedBy(raisedBy("claimed", "relaxed"), "none")).toBe("no");
  });
});

describe("what Start and Done wait on", () => {
  test("the three required things and nothing optional", () => {
    expect(stillNeeded(panel())).toEqual([]);
    expect(stillNeeded(panel(at("codex", "needs"), at("github", "busy"), at("gitlab", "needs")))).toEqual([]);
    const needed = stillNeeded(panel(at("claude", "needs"), at("projects", "needs"), at("git", "needs")));
    expect(needed).toEqual(["claude", "projects", "git"]);
    expect(stillNeededLine(needed)).toBe("Still needed: Claude Code, projects folder, git.");
    expect(stillNeededLine([])).toBe("");
  });

  test("a probe still out holds them too", () => {
    expect(stillNeeded(panel(looking("git")))).toEqual(["git"]);
  });
});

describe("what opens by itself", () => {
  const comesUp = (...over: Standing[]) => openingAfter(openingFor(null), [], panel(...over));

  test("the first group holding something required and unmet, or the first group", () => {
    expect(comesUp().open).toEqual(["ai"]);
    expect(comesUp(at("git", "needs")).open).toEqual(["git"]);
    expect(comesUp(at("projects", "needs"), at("git", "needs")).open).toEqual(["projects"]);
    expect(comesUp(at("claude", "needs"), at("git", "needs")).open).toEqual(["ai"]);
    expect(comesUp(at("codex", "needs"), at("github", "needs")).open).toEqual(["ai"]);
  });

  test("the group it was asked for, whatever is unmet", () => {
    const opening = openingAfter(openingFor("git"), [], panel(at("claude", "needs")));
    expect(opening.open).toEqual(["git"]);
  });

  test("the choice waits for the probes ahead of it, and shows the first group meanwhile", () => {
    const early = panel(looking("claude"), at("projects", "needs"), looking("git"));
    const waiting = openingAfter(openingFor(null), [], early);
    expect(waiting).toMatchObject({ open: ["ai"], chosen: false });
    // Claude Code turns out ready, so the first thing unmet is the folder. git
    // is still out, and is not waited for.
    const later = panel(at("projects", "needs"), looking("git"));
    const chosen = openingAfter(waiting, early, later);
    expect(chosen).toMatchObject({ open: ["projects"], chosen: true });
    // The answer about git then makes it unmet, and its group opens beneath.
    const last = panel(at("projects", "needs"), at("git", "needs"));
    expect(openingAfter(chosen, later, last).open).toEqual(["projects", "git"]);
    expect(openingAfter(openingFolded(["projects"]), later, last).open).toEqual(["projects"]);
  });

  test("meeting a requirement opens the group of the next one unmet, and closes nothing", () => {
    const before = panel(at("claude", "needs"), at("projects", "needs"), at("git", "needs"));
    const after = panel(at("projects", "needs"), at("git", "needs"));
    const opening = openingAfter(openingFor(null), [], before);
    const next = openingAfter(opening, before, after);
    expect(next.open).toEqual(["ai", "projects"]);
    expect(openingAfter(next, after, panel(at("git", "needs"))).open).toEqual(["ai", "projects", "git"]);
    // It does so for a user who has folded groups too: this is what is next.
    expect(openingAfter(openingFolded([]), before, after).open).toEqual(["projects"]);
    // The last one met leaves nothing to open.
    expect(openingAfter(openingFolded(["git"]), panel(at("git", "needs")), panel()).open).toEqual(["git"]);
  });

  test("an optional tool opens nothing", () => {
    const opening = openingAfter(openingFor(null), [], panel());
    expect(openingAfter(opening, panel(), panel(at("github", "needs")))).toBe(opening);
  });

  test("a request over a panel already up adds its group", () => {
    const opening = openingFor("git");
    expect(openingAsked(opening, "ai").open).toEqual(["git", "ai"]);
    expect(openingAsked(opening, null)).toBe(opening);
  });

  test("a visit begins afresh, hears each request once, and holds still as it closes", () => {
    const standings = panel();
    const ask = { open: true, seq: 1, group: "git" as const };
    const first = visitAfter(NO_VISIT, { up: true, asked: ask, standings });
    expect(first.opening.open).toEqual(["git"]);
    expect(visitAfter(first, { up: true, asked: ask, standings: panel() })).toBe(first);
    const second = visitAfter(first, { up: true, asked: { ...ask, seq: 2, group: "ai" }, standings });
    expect(second.opening.open).toEqual(["git", "ai"]);
    const down = { ...ask, open: false, seq: 2 };
    const closed = visitAfter(second, { up: false, asked: down, standings });
    expect(closed.opening).toBe(second.opening);
    // The next time it raises itself, so the last request's group is not its.
    const raised = visitAfter(closed, { up: true, asked: down, standings: panel(at("claude", "needs")) });
    expect(raised.opening.open).toEqual(["ai"]);
  });

  test("a request's group is one of the panel's, or none", () => {
    expect(parseSetupGroup("git")).toBe("git");
    expect(parseSetupGroup("lookout")).toBeNull();
    expect(parseSetupGroup(undefined)).toBeNull();
  });
});

describe("Return's home", () => {
  const all = ["ai", "projects", "git"] as const;
  const wantsAll = { claude: true, projects: true, git: true };

  test("the first required section that wants something, and only one", () => {
    expect(returnHome(panel(), all, wantsAll, true)).toBe("claude");
    expect(returnHome(panel(), all, { projects: true, git: true }, true)).toBe("projects");
  });

  test("a folded section's button is not on show, so it is never the home", () => {
    expect(returnHome(panel(), ["git"], wantsAll, false)).toBe("git");
    expect(returnHome(panel(), [], wantsAll, false)).toBeNull();
  });

  test("never an optional section, whatever it wants", () => {
    expect(returnHome(panel(), all, { codex: true, github: true, gitlab: true }, false)).toBeNull();
    expect(returnHome(panel(), all, { codex: true }, true)).toBe("leave");
  });
});

describe("the projects folder", () => {
  const HOME = "/Users/sam";
  const suggestion = (path: string, over: Partial<ProjectFolder> = {}): ProjectFolder => ({
    path,
    kind: "holds",
    projects: 3,
    partial: false,
    worked: 0,
    lastWorked: null,
    ...over,
  });
  const read = (over: Partial<Folder>, repositories = 0): Folder => ({
    path: "/x",
    kind: null,
    source: null,
    partial: false,
    ...over,
    repositories: Array.from({ length: repositories }, (_, i) => ({ name: `r${i}`, path: `/x/r${i}` })),
  });
  const facts = {
    stored: "",
    storedReading: undefined,
    suggested: undefined,
    home: HOME,
    picked: null,
  };
  const paths = (choices: readonly FolderChoice[]): string[] => choices.map(({ path }) => path);

  test("a folder read by itself: one project, a folder of them, or where they will live", () => {
    expect(choiceFromReading("/x", undefined)).toBeNull();
    expect(choiceFromReading("/x", null)).toBeNull();
    expect(choiceFromReading("/x", read({ kind: "project", source: "disk" }))?.kind).toBe("one");
    expect(choiceFromReading("/x", read({ kind: "projects", source: "disk" }, 4))).toMatchObject({
      kind: "holds",
      projects: 4,
      found: "4 projects.",
    });
    // Neither a repository nor any inside: not asked about, and said in words.
    expect(choiceFromReading("/x", read({}))).toMatchObject({
      kind: "new",
      found: "No projects yet. Each project gets a folder inside.",
    });
  });

  test("while Tug looks there is nothing to offer but what is stored", () => {
    expect(folderChoices(facts)).toEqual([]);
    expect(folderChoices({ ...facts, stored: "/code" })[0]).toMatchObject({ path: "/code", found: "Looking at it…" });
  });

  test("the stored folder leads, once, whether or not it was suggested", () => {
    const suggested = [suggestion("/a"), suggestion("/b")];
    expect(paths(folderChoices({ ...facts, suggested }))).toEqual(["/a", "/b"]);
    expect(paths(folderChoices({ ...facts, suggested, stored: "/b" }))).toEqual(["/b", "/a"]);
    const elsewhere = folderChoices({ ...facts, suggested, stored: "/c", storedReading: read({ kind: "project" }) });
    expect(paths(elsewhere)).toEqual(["/c", "/a", "/b"]);
    expect(elsewhere[0].kind).toBe("one");
  });

  test("with nothing found, or nobody to ask, a folder to be made", () => {
    for (const suggested of [[], null]) {
      expect(folderChoices({ ...facts, suggested })).toMatchObject([{ path: `${HOME}/Developer`, kind: "new" }]);
    }
    expect(paths(folderChoices({ ...facts, suggested: null, stored: "/code" }))).toEqual(["/code"]);
    expect(folderChoices({ ...facts, suggested: [], home: null })).toEqual([]);
  });

  test("a pick a later look no longer finds is kept", () => {
    const [picked] = folderChoices({ ...facts, suggested: [suggestion("/a")] });
    expect(paths(folderChoices({ ...facts, suggested: [suggestion("/b")], picked }))).toEqual(["/b", "/a"]);
  });

  test("the home directory reads as ~, and only as a whole name", () => {
    expect(homeRelative(`${HOME}/Code`, HOME)).toBe("~/Code");
    expect(homeRelative(HOME, HOME)).toBe("~");
    expect(homeRelative(`${HOME}uel/Code`, HOME)).toBe(`${HOME}uel/Code`);
    expect(homeRelative("/code", null)).toBe("/code");
  });

  test("the sentence says what the answers come to", () => {
    const holds = { kind: "holds" as const, projects: 14, partial: false };
    expect(folderOutcome(holds, "ask", "~/Code")).toBe(
      "Each new session asks which of the 14 projects in ~/Code to open. New projects go in ~/Code.",
    );
    // A count that may be short is not given as the number to choose among.
    expect(folderOutcome({ ...holds, partial: true }, "ask", "~/Code")).toStartWith(
      "Each new session asks which project in ~/Code to open.",
    );
    expect(folderOutcome(holds, "last", "~/Code")).toBe(
      "A new session opens in the project you last worked in. New projects go in ~/Code.",
    );
    for (const opens of ["ask", "last"] as const) {
      expect(folderOutcome({ ...holds, kind: "new", projects: 0 }, opens, "~/Dev")).toBe(
        "Your first session starts a new project inside ~/Dev. Nothing is ever opened in ~/Dev itself.",
      );
      expect(folderOutcome({ ...holds, kind: "one", projects: 1 }, opens, "~/src/m")).toBe(
        "Every new session opens in ~/src/m. Tug never asks which project.",
      );
    }
  });

  test("Start opens one project itself, the last one worked in when asked to, and otherwise the picker", () => {
    const holds = { path: "/code", kind: "holds" as const, lastWorked: "/code/meerkat" };
    expect(firstSessionIn({ ...holds, kind: "one" }, "ask")).toBe("/code");
    expect(firstSessionIn(holds, "last")).toBe("/code/meerkat");
    expect(firstSessionIn(holds, "ask")).toBe("");
    expect(firstSessionIn({ ...holds, lastWorked: null }, "last")).toBe("");
    expect(firstSessionIn({ ...holds, kind: "new" }, "last")).toBe("");
  });
});

describe("logging out", () => {
  const account = (loginSource: AuthAccount["loginSource"]): AuthAccount =>
    ({ email: "a@b.com", loginSource, profile: null, subscriptionStored: true }) as AuthAccount;
  const auth = {
    loggedIn: true,
    account: account("subscription"),
    loggingOut: false,
    logoutError: null,
    logoutRemaining: null,
  };
  const quiet = { asked: false, working: 0 };
  const asked = { asked: true, working: 2 };

  test("a login Tug can clear is offered, and asked about in its own row", () => {
    expect(claudeLogoutView(auth, quiet)).toEqual({
      words: undefined,
      running: false,
      command: false,
      row: "offer",
    });
    const question = claudeLogoutView(auth, asked);
    expect(question.row).toBe("answers");
    expect(question.words).toStartWith("Log out of Claude? 2 sessions are working.");
  });

  test("under way it says so and offers no button, whatever else stands", () => {
    const view = claudeLogoutView({ ...auth, loggingOut: true, logoutError: "Boom" }, asked);
    expect(view).toEqual({ words: "Logging out…", running: true, command: false, row: "none" });
  });

  test("a failure is said with Log Out… still there, and gives way to the next question", () => {
    const failed = { ...auth, logoutError: "Logout timed out." };
    expect(claudeLogoutView(failed, quiet).words).toBe("Logout timed out. You’re still logged in.");
    expect(claudeLogoutView({ ...auth, logoutError: "logout failed" }, quiet).words).toBe(
      "logout failed. You’re still logged in.",
    );
    expect(claudeLogoutView(failed, quiet).row).toBe("offer");
    expect(claudeLogoutView(failed, asked).words).toStartWith("Log out of Claude?");
  });

  test("a login that remains is said, with a button only where Tug can clear it", () => {
    const still = claudeLogoutView({ ...auth, logoutRemaining: auth.account }, quiet);
    expect(still.words).toContain("still logged in with your Claude subscription");
    expect(still.row).toBe("offer");
    const profile = account("console_profile");
    const left = claudeLogoutView({ ...auth, account: profile, logoutRemaining: profile }, quiet);
    expect(left.words).toStartWith("Your subscription login was removed");
    expect(left).toMatchObject({ command: true, row: "none" });
  });

  test("a login Tug can't clear is stated and never asked about, with a command only for a profile", () => {
    for (const [source, command] of [
      ["console_profile", true],
      ["environment_key", false],
      ["environment_token", false],
      ["settings_helper", false],
    ] as const) {
      const view = claudeLogoutView({ ...auth, account: account(source) }, asked);
      expect(view.words).toContain("which Tug can't remove");
      expect(view).toMatchObject({ command, row: "none", running: false });
    }
  });

  test("logged out, there is nothing to say or press", () => {
    const out = { ...auth, loggedIn: false, account: null };
    expect(claudeLogoutView(out, asked)).toEqual({ running: false, command: false, row: "none" });
  });

  test("ChatGPT is asked about the same way, and not while a login waits", () => {
    const openai = { signedIn: true, signingIn: false, email: "c@d.com", account: "plan" } as OpenaiAuthSnapshot;
    expect(codexLogoutView(openai, false).row).toBe("offer");
    expect(codexLogoutView(openai, true)).toMatchObject({
      row: "answers",
      words: expect.stringContaining("Log out of ChatGPT? You're logged in as c@d.com."),
    });
    expect(codexLogoutView({ ...openai, signingIn: true }, true).row).toBe("none");
    expect(codexLogoutView({ ...openai, signedIn: false }, true).row).toBe("none");
  });
});
