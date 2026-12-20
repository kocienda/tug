/**
 * lookout-model.test.ts — the Lookout card's rows and words, from snapshots.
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
  checksSummary,
  emptyLine,
  ghNotice,
  hiddenPrsLine,
  canHand,
  handOf,
  handPrompt,
  handRoute,
  lookoutMenuItems,
  parseHand,
  modeLine,
  modeWords,
  prDescription,
  prSessionLabel,
} from "../lookout-model";

function check(name: string, outcome: LookoutCheck["outcome"]): LookoutCheck {
  return { name, workflow: "CI", outcome, jobId: 1, runId: 2, url: null };
}

function pr(repo: string, number: number, over: Partial<LookoutPr> = {}): LookoutPr {
  return {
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
};

describe("buildLookoutRows", () => {
  test("one section per repo in the order its newest PR came, each PR followed by its checks", () => {
    const rows = buildLookoutRows([
      pr("a/one", 3, { checks: [check("lint", "passed"), check("build", "failed")] }),
      pr("b/two", 7),
      pr("a/one", 1),
    ]);
    expect(rows.map((r) => r.kind)).toEqual(["repo", "pr", "check", "check", "pr", "repo", "pr"]);
    expect(rows[0]).toMatchObject({ kind: "repo", repo: "a/one" });
    expect(rows[5]).toMatchObject({ kind: "repo", repo: "b/two" });
    // Failures first.
    const checkNames = rows.flatMap((r) => (r.kind === "check" ? [r.check.name] : []));
    expect(checkNames).toEqual(["build", "lint"]);
    // Every id is distinct.
    expect(new Set(rows.map((r) => r.id)).size).toBe(rows.length);
  });

  test("no PRs is no rows", () => {
    expect(buildLookoutRows([])).toEqual([]);
  });
});

describe("words", () => {
  test("a PR's line names its branch, draft, review and mergeability", () => {
    expect(prDescription(pr("a/one", 1))).toBe("branch-1 → main · No review · Mergeable");
    expect(
      prDescription(
        pr("a/one", 2, { isDraft: true, reviewDecision: "CHANGES_REQUESTED", mergeable: "CONFLICTING" }),
      ),
    ).toBe("branch-2 → main · Draft · Changes requested · Conflicts");
    expect(prDescription(pr("a/one", 3, { reviewDecision: "APPROVED", mergeable: "UNKNOWN" }))).toBe(
      "branch-3 → main · Approved · Mergeability unknown",
    );
  });

  test("the checks roll up to failures, then running, then passed", () => {
    expect(checksSummary([])).toEqual({ text: "No checks", tone: "none" });
    expect(
      checksSummary([check("a", "failed"), check("b", "failed"), check("c", "pending")]),
    ).toEqual({ text: "2 failed", tone: "failed" });
    expect(checksSummary([check("a", "pending"), check("b", "passed")])).toEqual({
      text: "1 running",
      tone: "pending",
    });
    expect(checksSummary([check("a", "passed"), check("b", "skipped")])).toEqual({
      text: "Checks passed",
      tone: "passed",
    });
  });

  test("a PR with no checks says so plainly, whatever the mode", () => {
    expect(checksSummary([], 0, null)).toEqual({ text: "No checks", tone: "none" });
    expect(buildLookoutRows([pr("a/one", 1)])[1]).toMatchObject({ kind: "pr" });
  });

  test("with checks past those read, passed is the roll-up's word, never the read ones'", () => {
    const passed = [check("a", "passed")];
    expect(checksSummary(passed, 30, "FAILURE")).toEqual({ text: "Failed", tone: "failed" });
    expect(checksSummary(passed, 30, "PENDING")).toEqual({ text: "Running", tone: "pending" });
    expect(checksSummary(passed, 30, "SUCCESS")).toEqual({ text: "Checks passed", tone: "passed" });
    expect(checksSummary([check("a", "failed")], 30, "SUCCESS")).toEqual({
      text: "1 failed",
      tone: "failed",
    });
  });

  test("checks and PRs past what a read carries are counted, never dropped", () => {
    const rows = buildLookoutRows([pr("a/one", 1, { checks: [check("x", "passed")], checksHidden: 129 })]);
    expect(rows.map((r) => r.kind)).toEqual(["repo", "pr", "check", "more"]);
    const more = rows[3];
    expect(more.kind === "more" ? more.text : null).toBe("129 more checks not shown");
    const one = buildLookoutRows([pr("a/one", 1, { checksHidden: 1 })]);
    expect(one[one.length - 1]).toMatchObject({
      kind: "more",
      text: "1 more check not shown",
    });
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

describe("ghNotice", () => {
  test("missing and signed out each carry the command that fixes them", () => {
    const missing = ghNotice(
      snap({ gh: { state: "missing", path: null, account: null, detail: null, offer: "brew install gh" } }),
    );
    expect(missing?.command).toBe("brew install gh");
    const out = ghNotice(
      snap({
        gh: { state: "signedOut", path: "/x/gh", account: null, detail: "not logged in", offer: "gh auth login" },
      }),
    );
    expect(out?.command).toBe("gh auth login");
    expect(out?.text).toContain("not signed in");
  });

  test("unknown says what gh said and offers nothing", () => {
    const notice = ghNotice(
      snap({ gh: { state: "unknown", path: "/x/gh", account: null, detail: "timed out", offer: null } }),
    );
    expect(notice).toEqual({
      text: "The GitHub CLI did not say whether it is signed in: timed out",
      command: null,
    });
  });

  test("signed in, or not yet probed, is no notice", () => {
    expect(ghNotice(snap({ gh: SIGNED_IN }))).toBeNull();
    expect(ghNotice(snap({ gh: null }))).toBeNull();
  });
});

describe("emptyLine", () => {
  test("before any frame, and during the first read, it is busy", () => {
    expect(emptyLine(EMPTY_LOOKOUT_SNAPSHOT)).toEqual({ text: "Reading…", busy: true });
    expect(emptyLine(snap({ reading: true }))).toEqual({ text: "Reading…", busy: true });
  });

  test("no GitHub repo among the open projects, and no open PRs, are different lines", () => {
    expect(emptyLine(snap({ gh: SIGNED_IN, readAtMs: 1 }))?.text).toBe(
      "No open project has a GitHub origin.",
    );
    expect(
      emptyLine(snap({ gh: SIGNED_IN, readAtMs: 1, repos: [{ nameWithOwner: "a/one", projects: ["/p"] }] }))
        ?.text,
    ).toBe("No open pull requests.");
  });

  test("a gh notice or an error stands alone, and rows mean no empty line", () => {
    expect(
      emptyLine(
        snap({ readAtMs: 1, gh: { state: "missing", path: null, account: null, detail: null, offer: "brew install gh" } }),
      ),
    ).toBeNull();
    expect(emptyLine(snap({ gh: SIGNED_IN, readAtMs: 1, error: "HTTP 502" }))).toBeNull();
    expect(emptyLine(snap({ gh: SIGNED_IN, readAtMs: 1, prs: [pr("a/one", 1)] }))).toBeNull();
  });
});

describe("modeLine", () => {
  const clock = (ms: number): string => `@${ms}`;

  test("says the mode in words beside the last read as a clock time", () => {
    expect(modeLine(snap({ readAtMs: 42, mode: "manual" }), clock)).toEqual({
      mode: "Manual",
      modeTitle: null,
      read: "Read at @42",
    });
    expect(modeLine(snap({ readAtMs: 42, mode: "automatic" }), clock).mode).toBe("Automatic");
  });

  test("Automatic adds what its checks timer is doing, and nothing while it idles", () => {
    const words = (timer: "running" | "idle" | "stopped"): string =>
      modeLine(snap({ readAtMs: 42, mode: "automatic", timer }), clock).mode;
    expect(words("idle")).toBe("Automatic");
    expect(words("running")).toBe("Automatic · checks every 30 s");
    expect(words("stopped")).toBe("Automatic · checks timer stopped after 6 h, Refresh resumes");
    expect(modeLine(snap({ readAtMs: 42, mode: "manual", timer: null }), clock).mode).toBe("Manual");
  });

  test("Automatic with the event stream off says so, with GitHub's words on hover", () => {
    const reason = "HTTP 403: Event subscriptions are not enabled for this account";
    const line = modeLine(snap({ readAtMs: 42, mode: "automatic", timer: "running", eventsOff: reason }), clock);
    expect(line.mode).toBe("Automatic · checks every 30 s · no live events");
    expect(line.modeTitle).toBe(reason);
  });

  test("before first use chooses, the card reads only as Manual does and says so", () => {
    expect(modeWords(null)).toBe("Manual");
  });

  test("a running read and a card never read say so", () => {
    expect(modeLine(snap({ reading: true, readAtMs: 42 }), clock).read).toBe("Reading…");
    expect(modeLine(snap({}), clock).read).toBe("Not read yet");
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
  const failed: LookoutCheck = { name: "build", workflow: "CI", outcome: "failed", jobId: 73295670771, runId: 9, url: null };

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
