/**
 * An eight-character run that could be a session's short id or a commit's
 * short sha: which of the two keeps it. The decision is `sessionMatch`'s; the
 * DOM pass that acts on it is proven in the app (project policy: no jsdom).
 */

import { describe, expect, test } from "bun:test";

import { sessionMatch } from "../annotate-content";
import type { CommitVerdict } from "../commit-resolution";
import type { SessionVerdict } from "../session-resolution";
import type { AnnotationContext } from "../types";

const SHORT = "63de5762";
const UUID = "63de5762-f644-46f7-a839-d22ac02a564f";
const RUN = { target: SHORT, start: 4, end: 12 };

const SESSION: SessionVerdict = { state: "confirmed", sessionId: UUID, provenance: "here" };

function commit(elsewhere: boolean): CommitVerdict {
  return {
    state: "confirmed",
    sha: "63de5762a9c1d2e3f4a5b6c7d8e9f0a1b2c3d4e5",
    root: elsewhere ? "/other" : "/repo",
    elsewhere,
    paths: [],
    facts: { subject: "s", author: "a", date: "2026-11-16", files: [] },
  };
}

function context(session: SessionVerdict, commitVerdict: CommitVerdict): AnnotationContext {
  return {
    isKnownSlashCommand: () => false,
    resolvePath: () => ({ state: "unknown" }),
    resolveCommit: () => commitVerdict,
    commitRoot: "/repo",
    resolveSession: () => session,
  };
}

describe("a short id that is both a session and a commit", () => {
  test("a commit of the card's own repository takes the run", () => {
    expect(sessionMatch(RUN, context(SESSION, commit(false)))).toBeNull();
  });

  test("a commit found in another project leaves the run to the session", () => {
    expect(sessionMatch(RUN, context(SESSION, commit(true)))).toEqual({
      start: 4,
      end: 12,
      payload: { kind: "session", target: UUID },
    });
  });

  test("the run is held while either answer is out", () => {
    expect(sessionMatch(RUN, context(SESSION, { state: "pending" }))?.reserved).toBe(true);
    expect(sessionMatch(RUN, context({ state: "pending" }, commit(true)))?.reserved).toBe(true);
  });

  test("with no such session the run goes to the commit, wherever it is", () => {
    expect(sessionMatch(RUN, context({ state: "refuted" }, commit(true)))).toBeNull();
  });
});
