/**
 * lookout-store.test.ts — the LOOKOUT frame as the deck reads it, and the
 * store's once-per-store first read.
 *
 * The wire sample is the shape tugcast's `LookoutSnapshot` serializes to
 * (camelCase, `gh` flattened with its `state` tag and `offer`), with the
 * values of the recorded response its Rust tests map.
 */

import { describe, expect, it } from "bun:test";

import {
  EMPTY_LOOKOUT_SNAPSHOT,
  LookoutStore,
  encodeModeAsk,
  encodeShownAsk,
  encodeRefreshAsk,
  parseLookoutFrame,
} from "@/lib/lookout-store";

const WIRE = {
  reading: false,
  readAtMs: 1766180000000,
  prsReadAtMs: 1766170000000,
  gh: { state: "signedIn", path: "/opt/homebrew/bin/gh", account: "octo", offer: null },
  repos: [{ nameWithOwner: "octo/tug", projects: ["/u/tug"], forge: "github", host: "github.com" }],
  prs: [
    {
      repo: "octo/tug",
      number: 165,
      title: "Tuglaws Tidy-Up",
      url: "https://github.com/octo/tug/pull/165",
      isDraft: false,
      headRef: "tugplan/tuglaws-tidyup-20250427-225114",
      headOid: "8e9f6d0b151aef9083ccfb37dc53d312bbc0dc04",
      baseRef: "main",
      mergeable: "MERGEABLE",
      reviewDecision: "APPROVED",
      updatedAt: "2026-04-28T00:13:08Z",
      checksState: "FAILURE",
      checks: [
        {
          name: "build",
          workflow: "CI",
          outcome: "failed",
          jobId: 73295670771,
          runId: 25025522958,
          url: "https://github.com/octo/tug/actions/runs/25025522958/job/73295670771",
        },
        { name: "ci/legacy", workflow: null, outcome: "pending", jobId: null, runId: null, url: null },
      ],
      projects: ["/u/tug"],
      session: {
        sessionId: "048e4155-f644-46f7-a839-d22ac02a564f",
        lineId: "line-1",
        callsign: "mighty-cabin",
        name: null,
        via: "created",
      },
    },
  ],
  error: null,
  rateLimit: { cost: 1, remaining: 4993 },
  mode: "automatic",
  timer: "running",
  eventsOff: null,
};

describe("parseLookoutFrame", () => {
  it("reads a signed-in reading into rows with their checks", () => {
    const snap = parseLookoutFrame(WIRE);
    expect(snap).not.toBeNull();
    if (snap === null) return;
    expect(snap.received).toBe(true);
    expect(snap.readAtMs).toBe(1766180000000);
    expect(snap.prsReadAtMs).toBe(1766170000000);
    expect(snap.gh?.state).toBe("signedIn");
    expect(snap.gh?.account).toBe("octo");
    // A frame that does not say reads as both services in use.
    expect(snap.uses).toEqual({ github: true, gitlab: true });
    expect(parseLookoutFrame({ ...WIRE, uses: { github: false, gitlab: true } })?.uses).toEqual({
      github: false,
      gitlab: true,
    });
    expect(snap.repos).toEqual([{ nameWithOwner: "octo/tug", projects: ["/u/tug"], forge: "github", host: "github.com" }]);
    expect(snap.prs).toHaveLength(1);
    const pr = snap.prs[0];
    expect(pr.number).toBe(165);
    expect(pr.reviewDecision).toBe("APPROVED");
    expect(pr.checks.map((c) => [c.name, c.outcome, c.jobId])).toEqual([
      ["build", "failed", 73295670771],
      ["ci/legacy", "pending", null],
    ]);
    expect(snap.rateLimit).toEqual({ cost: 1, remaining: 4993 });
    expect(pr.session).toEqual({
      sessionId: "048e4155-f644-46f7-a839-d22ac02a564f",
      lineId: "line-1",
      callsign: "mighty-cabin",
      name: null,
      via: "created",
    });
    expect(snap.mode).toBe("automatic");
    expect(snap.eventsOff).toBeNull();
    expect(snap.timer).toBe("running");
    // A tugcast that counts nothing past what it read reads as nothing hidden.
    expect(snap.prsHidden).toBe(0);
    expect(pr.checksHidden).toBe(0);
  });

  it("reads the counts past what a read carried", () => {
    const wirePr = (WIRE.prs as Record<string, unknown>[])[0];
    const gitlab = parseLookoutFrame({
      ...WIRE,
      notices: ["Couldn't read git.acme.test"],
      prs: [{ ...wirePr, forge: "gitlab", host: "git.acme.test" }],
    });
    expect(gitlab?.prs[0]?.forge).toBe("gitlab");
    expect(gitlab?.prs[0]?.host).toBe("git.acme.test");
    // A frame from before the field names github.com.
    expect(parseLookoutFrame(WIRE)?.prs[0]?.host).toBe("github.com");
    expect(gitlab?.notices).toEqual(["Couldn't read git.acme.test"]);
    // A check's reason is read when one is given, and is null in a frame without it.
    const why = { name: "pipeline", outcome: "failed", reason: "The user is not verified." };
    const failed = parseLookoutFrame({ ...WIRE, prs: [{ ...wirePr, checks: [why] }] });
    expect(failed?.prs[0]?.checks[0]?.reason).toBe("The user is not verified.");
    expect(parseLookoutFrame(WIRE)?.prs[0]?.checks[0]?.reason).toBeNull();
    const snap = parseLookoutFrame({ ...WIRE, prsHidden: 7, prs: [{ ...wirePr, checksHidden: 129 }] });
    expect(snap?.prsHidden).toBe(7);
    expect(snap?.prs[0].checksHidden).toBe(129);
  });

  it("reads the mode and how the timer stands, and nothing it does not know", () => {
    const manual = parseLookoutFrame({ ...WIRE, mode: "manual", timer: null });
    expect(manual?.mode).toBe("manual");
    expect(manual?.timer).toBeNull();
    expect(parseLookoutFrame({ ...WIRE, timer: "idle" })?.timer).toBe("idle");
    expect(parseLookoutFrame({ ...WIRE, timer: "stopped" })?.timer).toBe("stopped");
    expect(parseLookoutFrame({ ...WIRE, timer: "ticking" })?.timer).toBeNull();
    expect(parseLookoutFrame({ ...WIRE, eventsOff: "HTTP 403" })?.eventsOff).toBe("HTTP 403");
    // From a tugcast with another mode, or none, no mode.
    expect(parseLookoutFrame({ ...WIRE, mode: "live" })?.mode).toBeNull();
    expect(parseLookoutFrame({ ...WIRE, mode: null })?.mode).toBeNull();
  });

  it("reads a PR tugcast tied to no session, or to one it cannot name, as unlinked", () => {
    const base = WIRE.prs[0];
    const unlinked = parseLookoutFrame({ ...WIRE, prs: [{ ...base, session: null }] });
    expect(unlinked?.prs[0].session).toBeNull();
    const unknownVia = parseLookoutFrame({
      ...WIRE,
      prs: [{ ...base, session: { ...base.session, via: "guessed" } }],
    });
    expect(unknownVia?.prs[0].session).toBeNull();
  });

  it("reads the unread frame tugcast seeds its watch with", () => {
    const snap = parseLookoutFrame({
      reading: false,
      readAtMs: null,
      gh: null,
      repos: [],
      prs: [],
      error: null,
      rateLimit: null,
    });
    expect(snap).toEqual({ ...EMPTY_LOOKOUT_SNAPSHOT, received: true });
  });

  it("carries a signed-out gh with the command that fixes it", () => {
    const snap = parseLookoutFrame({
      ...WIRE,
      prs: [],
      gh: {
        state: "signedOut",
        path: "/opt/homebrew/bin/gh",
        detail: "You are not logged into any GitHub hosts.",
        offer: "gh auth login",
      },
    });
    expect(snap?.gh).toEqual({
      download: null,
      state: "signedOut",
      path: "/opt/homebrew/bin/gh",
      account: null,
      detail: "You are not logged into any GitHub hosts.",
      offer: "gh auth login",
    });
  });

  it("drops a row missing what identifies it and keeps the rest", () => {
    const snap = parseLookoutFrame({
      ...WIRE,
      prs: [{ title: "no repo, no number" }, ...WIRE.prs],
    });
    expect(snap?.prs.map((p) => p.number)).toEqual([165]);
  });

  it("refuses what is not a LOOKOUT frame", () => {
    expect(parseLookoutFrame(null)).toBeNull();
    expect(parseLookoutFrame([])).toBeNull();
    expect(parseLookoutFrame({ prs: [] })).toBeNull();
  });
});

describe("LookoutStore", () => {
  it("starts empty and takes each frame whole", () => {
    const store = new LookoutStore(null);
    expect(store.getSnapshot()).toBe(EMPTY_LOOKOUT_SNAPSHOT);
    let notified = 0;
    store.subscribe(() => {
      notified += 1;
    });
    store.applyFrame(WIRE);
    expect(notified).toBe(1);
    expect(store.getSnapshot().prs).toHaveLength(1);
    store.applyFrame({ ...WIRE, prs: [], reading: true });
    expect(store.getSnapshot().reading).toBe(true);
    expect(store.getSnapshot().prs).toEqual([]);
  });

  it("ignores a frame that does not parse, leaving the snapshot as it was", () => {
    const store = new LookoutStore(null);
    store.applyFrame(WIRE);
    const before = store.getSnapshot();
    store.applyFrame({ nonsense: true });
    expect(store.getSnapshot()).toBe(before);
  });

  it("asks for the first read once per store", () => {
    const store = new LookoutStore(null);
    expect(store.askedFirstRead).toBe(false);
    store.requestFirstRead();
    store.requestFirstRead();
    expect(store.askedFirstRead).toBe(true);
  });

  it("asks for a read in the shape tugcast reads", () => {
    expect(JSON.parse(new TextDecoder().decode(encodeRefreshAsk()))).toEqual({ kind: "refresh" });
  });

  it("asks for a mode in the shape tugcast reads", () => {
    expect(JSON.parse(new TextDecoder().decode(encodeModeAsk("automatic")))).toEqual({
      kind: "mode",
      mode: "automatic",
    });
  });

  it("says the card is on screen in the shape tugcast reads, and only a change", () => {
    expect(JSON.parse(new TextDecoder().decode(encodeShownAsk(true)))).toEqual({
      kind: "shown",
      shown: true,
    });
    const sent: unknown[] = [];
    const fake = {
      onFrame: () => () => {},
      onDisconnectState: () => () => {},
      trySend: (_feed: number, bytes: Uint8Array) => {
        sent.push(JSON.parse(new TextDecoder().decode(bytes)));
        return true;
      },
    };
    const store = new LookoutStore(fake as unknown as ConstructorParameters<typeof LookoutStore>[0]);
    store.reportShown(true);
    store.reportShown(true);
    store.reportShown(false);
    expect(sent).toEqual([
      { kind: "shown", shown: true },
      { kind: "shown", shown: false },
    ]);
  });
});
