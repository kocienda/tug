/**
 * lookout-model.test.ts — the Lookout card's parts and words, from snapshots.
 */

import { describe, expect, test } from "bun:test";

import { TUG_ACTIONS } from "@/components/tugways/action-vocabulary";

import {
  EMPTY_LOOKOUT_SNAPSHOT,
  type LookoutCheck,
  type LookoutPr,
  type LookoutSnapshot,
} from "@/lib/lookout-store";
import {
  buildLookoutRows,
  checksBar,
  checksTally,
  emptyState,
  failedChecks,
  filterByForge,
  filteredEmpty,
  prRef,
  prTitle,
  shortRepo,
  showsForgeFilter,
  ghStop,
  hiddenPrsLine,
  canHand,
  handOf,
  handPrompt,
  handRoute,
  lookoutMenuItems,
  parseHand,
  prFlags,
  prSessionLabel,
  statusLine,
  tilesStale,
  troubleStrips,
  whereWords,
  worstOutcome,
} from "../lookout-model";

function check(name: string, outcome: LookoutCheck["outcome"]): LookoutCheck {
  return { name, workflow: "CI", outcome, jobId: 1, runId: 2, url: null, reason: null };
}

function pr(repo: string, number: number, over: Partial<LookoutPr> = {}): LookoutPr {
  return {
    forge: "github",
    host: "github.com",
    repo,
    number,
    title: `PR ${number}`,
    url: `https://github.com/${repo}/pull/${number}`,
    isDraft: false,
    headRef: `branch-${number}`,
    headOid: "abc",
    baseRef: "main",
    mergeable: "MERGEABLE",
    reviewDecision: null,
    updatedAt: "2026-12-19T10:00:00Z",
    checksState: null,
    checks: [],
    checksHidden: 0,
    projects: [],
    session: null,
    ...over,
  };
}

function snap(over: Partial<LookoutSnapshot>): LookoutSnapshot {
  return { ...EMPTY_LOOKOUT_SNAPSHOT, received: true, ...over };
}

const SIGNED_IN = {
  state: "signedIn" as const,
  path: "/opt/homebrew/bin/gh",
  account: "someone",
  detail: null,
  offer: null,
  download: null,
};

const MISSING = {
  state: "missing" as const,
  path: null,
  account: null,
  detail: null,
  offer: "brew install gh",
  download: null,
};

const clock = (ms: number): string => `@${ms}`;

describe("buildLookoutRows", () => {
  test("a tile per PR, in the order the read carried them, each id distinct", () => {
    const rows = buildLookoutRows([pr("a/one", 3), pr("b/two", 7), pr("a/one", 1)]);
    expect(rows.map((r) => r.id)).toEqual(["pr:a/one#3", "pr:b/two#7", "pr:a/one#1"]);
    expect(rows.every((r) => r.kind === "pr")).toBe(true);
  });

  test("no PRs is no rows", () => {
    expect(buildLookoutRows([])).toEqual([]);
  });
});

describe("a PR's tile", () => {
  test("the badges ask something of the user: draft, the review, conflicts", () => {
    expect(prFlags(pr("a/one", 1))).toEqual([]);
    expect(
      prFlags(pr("a/one", 2, { isDraft: true, reviewDecision: "CHANGES_REQUESTED", mergeable: "CONFLICTING" })),
    ).toEqual([
      { text: "Draft", tone: "neutral" },
      { text: "Changes requested", tone: "caution" },
      { text: "Conflicts", tone: "danger" },
    ]);
    expect(prFlags(pr("a/one", 3, { reviewDecision: "APPROVED", mergeable: "UNKNOWN" }))).toEqual([
      { text: "Approved", tone: "success" },
    ]);
    expect(prFlags(pr("a/one", 4, { reviewDecision: "REVIEW_REQUIRED" }))).toEqual([
      { text: "Review required", tone: "neutral" },
    ]);
  });

  test("only failed checks get rows; the bar shows every check, worst first", () => {
    const p = pr("a/one", 1, {
      checks: [check("lint", "passed"), check("e2e", "pending"), check("build", "failed"), check("docs", "failed")],
    });
    expect(failedChecks(p).map((c) => c.name)).toEqual(["build", "docs"]);
    expect(checksBar(p)).toEqual(["failed", "failed", "pending", "passed"]);
    expect(worstOutcome(p)).toBe("failed");
    expect(worstOutcome(pr("a/one", 2))).toBe("none");
  });

  test("the tally counts the rest, the failures left to their rows", () => {
    expect(checksTally(pr("a/one", 1))).toBe("No checks");
    expect(checksTally(pr("a/one", 1, { checks: [check("a", "passed"), check("b", "passed")] }))).toBe(
      "All 2 passed",
    );
    expect(
      checksTally(
        pr("a/one", 1, {
          checks: [check("a", "failed"), check("b", "pending"), check("c", "passed"), check("d", "skipped")],
        }),
      ),
    ).toBe("1 running · 1 passed · 1 skipped");
  });

  test("checks and PRs past what a read carries are counted, never dropped", () => {
    // With checks unread, "all passed" is never claimed from the ones read.
    expect(checksTally(pr("a/one", 1, { checks: [check("x", "passed")], checksHidden: 129 }))).toBe(
      "1 passed · 129 more",
    );
    expect(checksTally(pr("a/one", 1, { checksHidden: 3 }))).toBe("3 more");
    expect(hiddenPrsLine(snap({ prsHidden: 0 }))).toBeNull();
    expect(hiddenPrsLine(snap({ prsHidden: 3 }))).toBe("3 more open pull requests not shown.");
    expect(hiddenPrsLine(snap({ prsHidden: 1 }))).toBe("1 more open pull request not shown.");
  });
});

describe("prSessionLabel", () => {
  const session = {
    sessionId: "s1",
    lineId: "l1",
    callsign: "mighty-cabin" as string | null,
    name: "Throttle work" as string | null,
    via: "created" as const,
  };

  test("a linked PR names its line by callsign, else by name", () => {
    expect(prSessionLabel(pr("a/one", 1, { session }))).toBe("mighty-cabin");
    expect(prSessionLabel(pr("a/one", 1, { session: { ...session, callsign: null } }))).toBe(
      "Throttle work",
    );
  });

  test("an unlinked PR names no session", () => {
    expect(prSessionLabel(pr("a/one", 1))).toBeNull();
    expect(
      prSessionLabel(pr("a/one", 1, { session: { ...session, callsign: null, name: null } })),
    ).toBeNull();
  });
});

describe("ghStop", () => {
  test("missing and signed out each carry the command that fixes them", () => {
    const missing = ghStop(snap({ gh: MISSING }));
    expect(missing).toMatchObject({ kind: "missing", tone: "caution", title: "Install the GitHub CLI" });
    expect(missing?.command).toBe("brew install gh");
    expect(missing?.message).toContain("Run this in a terminal, then check again.");
    const out = ghStop(
      snap({
        gh: { state: "signedOut", path: "/x/gh", account: null, detail: "not logged in", offer: "gh auth login", download: null },
      }),
    );
    expect(out).toMatchObject({ kind: "signedOut", title: "Log in to GitHub", command: "gh auth login" });
  });

  test("with no command to offer, the stop does not tell the user to run one", () => {
    const page = "https://example.com/install";
    const missing = ghStop(snap({ gh: { ...MISSING, offer: null, download: page } }));
    expect(missing?.download).toBe(page);
    expect(missing?.command).toBeNull();
    expect(missing?.message).not.toContain("Run this");
    expect(missing?.message).toContain("Download it from GitHub, then check again.");
  });

  test("unknown says what gh said, offers no command, and is the danger tone", () => {
    const stop = ghStop(
      snap({ gh: { state: "unknown", path: "/x/gh", account: null, detail: "timed out", offer: null, download: null } }),
    );
    expect(stop).toMatchObject({ kind: "unknown", tone: "danger", command: null, detail: "timed out", action: "Try Again" });
  });

  test("signed in, or not yet probed, is no stop", () => {
    expect(ghStop(snap({ gh: SIGNED_IN }))).toBeNull();
    expect(ghStop(snap({ gh: null }))).toBeNull();
  });
});

describe("statusLine", () => {
  test("live, every 30 s, paused and manual, each with the sentence behind it", () => {
    const base = { gh: SIGNED_IN, readAtMs: 42 };
    expect(statusLine(snap({ ...base, mode: "automatic", timer: "idle" }), clock)).toMatchObject({
      status: "live",
      word: "Live",
      read: "Updated @42",
    });
    const off = statusLine(snap({ ...base, mode: "automatic", eventsOff: "HTTP 403" }), clock);
    expect(off).toMatchObject({ status: "polling", word: "Every 30 s" });
    expect(off.title).toContain("HTTP 403");
    expect(statusLine(snap({ ...base, mode: "automatic", timer: "stopped" }), clock)).toMatchObject({
      status: "paused",
      word: "Paused after 6 h",
    });
    expect(statusLine(snap({ ...base, mode: "manual" }), clock)).toMatchObject({ status: "manual", word: "Manual" });
  });

  test("a read in flight, and a gh that cannot read, come before the mode", () => {
    expect(statusLine(snap({ gh: SIGNED_IN, mode: "automatic", reading: true, readAtMs: 42 }), clock)).toMatchObject({
      status: "reading",
      word: "Reading…",
      read: "Updated @42",
    });
    expect(statusLine(snap({ gh: MISSING, mode: "automatic", readAtMs: 42 }), clock)).toMatchObject({
      status: "offline",
      word: "Not connected",
    });
  });

  test("before first use chooses, the card reads only as Manual does; never read is no time", () => {
    expect(statusLine(snap({}), clock)).toMatchObject({ status: "manual", read: "" });
  });
});

describe("troubleStrips", () => {
  const prs = [pr("a/one", 1)];

  test("a failed read says how old the tiles are, with what came back", () => {
    const strips = troubleStrips(snap({ gh: SIGNED_IN, prs, error: "HTTP 502", prsReadAtMs: 7 }), clock);
    expect(strips).toEqual([
      { kind: "error", tone: "danger", text: "Couldn't reach GitHub. Showing @7.", detail: "HTTP 502", action: "retry" },
    ]);
    expect(tilesStale(snap({ prs, error: "HTTP 502" }))).toBe(true);
    // With nothing on show there is no time to give.
    expect(troubleStrips(snap({ gh: SIGNED_IN, error: "HTTP 502" }), clock)[0].text).toBe("Couldn't reach GitHub.");
  });

  test("a spent rate limit is caution, not danger", () => {
    const [strip] = troubleStrips(
      snap({ gh: SIGNED_IN, prs, error: "API rate limit exceeded for user", prsReadAtMs: 7 }),
      clock,
    );
    expect(strip).toMatchObject({ kind: "rateLimit", tone: "caution", text: "GitHub's rate limit is spent. Showing @7." });
  });

  test("events off is information with GitHub's reason behind Why?, and only in Automatic", () => {
    const [strip] = troubleStrips(snap({ gh: SIGNED_IN, mode: "automatic", eventsOff: "HTTP 403" }), clock);
    expect(strip).toEqual({
      kind: "eventsOff",
      tone: "info",
      text: "Live updates are off; checking every 30 s.",
      detail: "GitHub said: HTTP 403",
      action: "why",
    });
    expect(troubleStrips(snap({ gh: SIGNED_IN, mode: "manual", eventsOff: "HTTP 403" }), clock)).toEqual([]);
  });

  test("under a stop there are no strips: the stop says it all", () => {
    expect(troubleStrips(snap({ gh: MISSING, error: "HTTP 502" }), clock)).toEqual([]);
  });
});

describe("emptyState", () => {
  test("before any frame, and during the first read, it is reading", () => {
    expect(emptyState(EMPTY_LOOKOUT_SNAPSHOT)?.kind).toBe("reading");
    expect(emptyState(snap({ reading: true }))?.kind).toBe("reading");
  });

  test("no GitHub repo among the open projects, and no open PRs, say different things", () => {
    expect(emptyState(snap({ gh: SIGNED_IN, readAtMs: 1 }))).toEqual({
      kind: "noRepos",
      title: "No open project has a GitHub or GitLab origin",
      where: null,
    });
    expect(
      emptyState(snap({ gh: SIGNED_IN, readAtMs: 1, repos: [{ nameWithOwner: "a/one", projects: ["/p"], forge: "github" as const, host: "github.com" }] })),
    ).toEqual({ kind: "noPrs", title: "No open pull requests", where: "in a/one" });
  });

  test("where it looked names two repos and counts the rest", () => {
    expect(whereWords(["a/one", "b/two"])).toBe("in a/one and b/two");
    expect(whereWords(["a/one", "b/two", "c/three", "d/four"])).toBe("in a/one, b/two and 2 more");
  });

  test("a stop or a failed read stands alone, and tiles mean no empty state", () => {
    expect(emptyState(snap({ readAtMs: 1, gh: MISSING }))).toBeNull();
    expect(emptyState(snap({ gh: SIGNED_IN, readAtMs: 1, error: "HTTP 502" }))).toBeNull();
    expect(emptyState(snap({ gh: SIGNED_IN, readAtMs: 1, prs: [pr("a/one", 1)] }))).toBeNull();
  });
});

describe("the services in use", () => {
  const read = { readAtMs: 5, mode: "automatic" as const, timer: "idle" as const };
  const only = (forge: "github" | "gitlab"): LookoutSnapshot["uses"] => ({
    github: forge === "github",
    gitlab: forge === "gitlab",
  });
  const neither = { github: false, gitlab: false };

  test("with neither, the card says so and nothing else, whatever `gh` was", () => {
    const s = snap({ mode: "automatic", uses: neither, gh: MISSING });
    expect(emptyState(s)).toEqual({
      kind: "notInUse",
      title: "Lookout isn't using GitHub or GitLab",
      where: null,
    });
    expect(ghStop(s)).toBeNull();
    expect(troubleStrips(s, clock)).toEqual([]);
    const line = statusLine(s, clock);
    expect([line.status, line.word, line.read]).toEqual(["offline", "Not in use", ""]);
    expect(statusLine({ ...s, mode: "manual" }, clock).word).toBe("Not in use");
  });

  test("with GitHub alone, its stop stands and only it is named", () => {
    const s = snap({ ...read, uses: only("github"), gh: SIGNED_IN });
    expect(ghStop({ ...s, gh: MISSING })?.kind).toBe("missing");
    expect(emptyState(s)?.title).toBe("No open project has a GitHub origin");
    expect(statusLine(s, clock).word).toBe("Live");
    expect(statusLine({ ...s, reading: true }, clock).title).toBe("Reading GitHub now.");
  });

  test("with GitLab alone, `gh` stops nothing, and the timer is all there is before any project", () => {
    const s = snap({ ...read, uses: only("gitlab") });
    expect(ghStop({ ...s, gh: MISSING })).toBeNull();
    expect(emptyState(s)?.title).toBe("No open project has a GitLab origin");
    const line = statusLine(s, clock);
    expect([line.status, line.word]).toEqual(["polling", "Every 30 s"]);
    expect(line.title).not.toContain("GitHub");
    expect(statusLine({ ...s, reading: true }, clock).title).toBe("Reading GitLab now.");
  });

  test("with both, both are named and GitHub's events are live", () => {
    const s = snap({ ...read, gh: SIGNED_IN });
    expect(emptyState(s)?.title).toBe("No open project has a GitHub or GitLab origin");
    expect(statusLine(s, clock).word).toBe("Live");
  });
});

describe("the update-mode menu", () => {
  test("two rows under an Updates heading, in order, the mode that holds checked", () => {
    const items = lookoutMenuItems("automatic");
    expect(items.map((i) => [i.commandId, i.selected, i.heading ?? null, i.placement])).toEqual([
      [TUG_ACTIONS.LOOKOUT_MODE_AUTOMATIC, true, "Updates", "menu"],
      [TUG_ACTIONS.LOOKOUT_MODE_MANUAL, false, null, "menu"],
    ]);
  });

  test("before first use chooses, no row is checked", () => {
    expect(lookoutMenuItems(null).some((i) => i.selected === true)).toBe(false);
  });
});

describe("hand to session", () => {
  const linked = pr("acme/rocket", 12, {
    title: "Throttle the second stage",
    projects: ["/work/rocket", "/work/rocket-wt"],
    session: { sessionId: "s-1", lineId: "line-1", callsign: "mighty-cabin", name: null, via: "created" },
  });
  const failed: LookoutCheck = { name: "build", workflow: "CI", outcome: "failed", jobId: 73295670771, runId: 9, url: null, reason: null };

  test("only a failure with a job to read can be handed", () => {
    expect(canHand(failed)).toBe(true);
    expect(canHand({ ...failed, jobId: null })).toBe(false);
    expect(canHand(check("lint", "passed"))).toBe(false);
    expect(canHand(check("deploy", "pending"))).toBe(false);
  });

  test("the prompt names the PR and the check and points at the log, never carrying it", () => {
    expect(handPrompt(linked, failed)).toBe(
      'The check "build" failed on acme/rocket#12, "Throttle the second stage" ' +
        "(https://github.com/acme/rocket/pull/12). " +
        "Read its log with: gh run view --job 73295670771 --log-failed --repo acme/rocket",
    );
  });

  test("a hand-off carries the linked session and the PR's first project, and reads back whole", () => {
    const hand = handOf(linked, failed);
    expect(hand).toEqual({
      prompt: handPrompt(linked, failed),
      sessionId: "s-1",
      lineId: "line-1",
      projectDir: "/work/rocket",
    });
    expect(parseHand({ ...hand })).toEqual(hand);
    expect(handOf(pr("acme/site", 3), failed)).toMatchObject({ sessionId: null, lineId: null, projectDir: null });
    expect(parseHand({ sessionId: "s-1" })).toBeNull();
  });

  test("the card on the session's line takes it, else the card on the session, else a new session", () => {
    const hand = handOf(linked, failed);
    const none = (): string | null => null;
    expect(handRoute(hand, (line) => (line === "line-1" ? "B" : null), none)).toEqual({ kind: "card", cardId: "B" });
    expect(handRoute(hand, none, (sid) => (sid === "s-1" ? "C" : null))).toEqual({ kind: "card", cardId: "C" });
    expect(handRoute(hand, none, none)).toEqual({ kind: "new", projectDir: "/work/rocket" });
    expect(handRoute({ ...hand, sessionId: null, lineId: null, projectDir: null }, none, none)).toEqual({
      kind: "nowhere",
    });
  });
});

describe("a company GitHub server", () => {
  const repo = { nameWithOwner: "a/one", projects: ["/p"], forge: "github" as const, host: "github.acme.test" };
  const mine = pr("a/one", 1, {
    host: "github.acme.test",
    url: "https://github.acme.test/a/one/pull/1",
  });

  test("its rows are told apart from github.com's by the host", () => {
    const rows = buildLookoutRows([pr("a/one", 1), mine]);
    expect(rows.map((r) => r.id)).toEqual(["pr:a/one#1", "pr:github.acme.test/a/one#1"]);
  });

  test("it polls, and a gh that is not signed in to github.com never stops the card", () => {
    const snapshot = snap({ gh: MISSING, mode: "automatic", readAtMs: 1, repos: [repo], prs: [mine] });
    expect(ghStop(snapshot)).toBeNull();
    expect(troubleStrips(snapshot)).toEqual([]);
    expect(statusLine(snapshot).word).toBe("Every 30 s");
    expect(statusLine(snapshot).title).toStartWith("Automatic: GitHub Enterprise sends no live events");
  });

  test("a failed check is handed over with the host in the command", () => {
    expect(handPrompt(mine, check("unit", "failed"))).toContain("--repo github.acme.test/a/one");
  });
});

describe("GitHub and GitLab together", () => {
  const github = { nameWithOwner: "a/one", projects: ["/p"], forge: "github" as const, host: "github.com" };
  const gitlab = { nameWithOwner: "g/sub/two", projects: ["/q"], forge: "gitlab" as const, host: "git.acme.test" };
  const mr = pr("g/sub/two", 4, {
    forge: "gitlab",
    host: "git.acme.test",
    title: "Throttle",
    url: "https://git.acme.test/g/sub/two/-/merge_requests/4",
  });
  const both = snap({ gh: SIGNED_IN, readAtMs: 1, repos: [github, gitlab], prs: [pr("a/one", 1), mr] });

  test("a merge request is written the way GitLab writes it", () => {
    expect(prRef(mr)).toBe("g/sub/two!4");
    expect(prRef(pr("a/one", 1))).toBe("a/one#1");
  });

  test("the filter is offered only with both services, and narrows the list", () => {
    expect(showsForgeFilter(both)).toBe(true);
    expect(filterByForge(both, "gitlab")).toEqual([mr]);
    expect(filterByForge(both, "all")).toHaveLength(2);
    const alone = snap({ repos: [gitlab], prs: [mr] });
    expect(showsForgeFilter(alone)).toBe(false);
    expect(filterByForge(alone, "github")).toEqual([mr]);
  });

  test("a filter that leaves nothing says which service is empty", () => {
    const none = snap({ repos: [github, gitlab], prs: [mr] });
    expect(filteredEmpty(none, "github")?.title).toBe("No open pull requests on GitHub");
    expect(filteredEmpty(none, "all")).toBeNull();
  });

  test("a missing gh is a strip, not a stop, when GitLab is in use", () => {
    const snapshot = snap({ gh: MISSING, readAtMs: 1, repos: [github, gitlab], prs: [mr] });
    expect(ghStop(snapshot)).toBeNull();
    expect(troubleStrips(snapshot)[0]?.text).toStartWith("GitHub: Install the GitHub CLI.");
    expect(troubleStrips(snap({ gh: MISSING, repos: [gitlab], prs: [mr] }))).toEqual([]);
  });

  test("GitLab alone polls, and a host that cannot be read says why", () => {
    const alone = snap({ mode: "automatic", repos: [gitlab], notices: ["glab is not signed in"] });
    expect(statusLine(alone).word).toBe("Every 30 s");
    expect(troubleStrips(alone).map((s) => s.text)).toEqual(["glab is not signed in"]);
    expect(emptyState(alone)).toBeNull();
  });

  test("the header says how the filtered tiles are updated", () => {
    const live = { ...both, mode: "automatic" as const };
    const clock = (): string => "9:18";
    expect(statusLine(live, clock, "all").word).toBe("Live");
    expect(statusLine(live, clock, "github").word).toBe("Live");
    expect(statusLine(live, clock, "gitlab")).toMatchObject({ status: "polling", word: "Every 30 s" });
    expect(statusLine(live, clock, "gitlab").title).toStartWith("Automatic: GitLab sends no live events");
    // What stops or holds every read still comes first.
    expect(statusLine({ ...live, mode: "manual" }, clock, "gitlab").word).toBe("Manual");
    expect(statusLine({ ...live, timer: "stopped" }, clock, "gitlab").word).toBe("Paused after 6 h");
    // A saved filter with no control to undo it does not apply.
    const alone = snap({ gh: SIGNED_IN, mode: "automatic", repos: [github], prs: [pr("a/one", 1)] });
    expect(statusLine(alone, clock, "gitlab").word).toBe("Live");
  });

  test("a failed job is handed over with the command that reads it on GitLab", () => {
    expect(handPrompt(mr, check("unit", "failed"))).toBe(
      'The job "unit" failed on g/sub/two!4, "Throttle" (https://git.acme.test/g/sub/two/-/merge_requests/4). ' +
        "Read its log with: glab ci trace 1 -R https://git.acme.test/g/sub/two",
    );
  });
});

describe("a tile's words", () => {
  test("a deep group path keeps only the project", () => {
    expect(shortRepo("org/area/common/tools")).toBe("…/tools");
    expect(shortRepo("owner/repo")).toBe("owner/repo");
    expect(shortRepo("group/sub")).toBe("group/sub");
  });

  test("a GitLab draft drops the prefix its badge repeats", () => {
    const draft = pr("g/two", 1, { forge: "gitlab", isDraft: true, title: "Draft: Add setup" });
    expect(prTitle(draft)).toBe("Add setup");
    expect(prTitle({ ...draft, isDraft: false })).toBe("Draft: Add setup");
    expect(prTitle({ ...draft, forge: "github" })).toBe("Draft: Add setup");
  });
});
