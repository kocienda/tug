/**
 * landed-arc-index — the arc a session's row on the Workspaces card names
 * after it has joined, and that it never reads as a binding.
 */

import { afterEach, describe, expect, test } from "bun:test";

import golden from "@/__tests__/fixtures/workspaces-changeset-snapshot.golden.json";
import type {
  ArcChangesetEntry,
  LandedArcWire,
  ProjectChangeset,
  WorkspacesChangesetSnapshot,
} from "@/lib/changeset-types";
import { arcForSession, buildArcSessionIndex } from "../arc-session-index";
import { landedArcForSession } from "../landed-arc-index";
import { sessionLineStore } from "../session-line-store";

const PROJECT = (golden as WorkspacesChangesetSnapshot).projects[0]!;
const ARC = PROJECT.changesets.find((entry): entry is ArcChangesetEntry => entry.kind === "arc")!;

const landed = (name: string, landed_at: string, over: Partial<LandedArcWire> = {}): LandedArcWire => ({
  name,
  line_id: "lai-line",
  session_id: "lai-stage",
  landed_at,
  ...over,
});

const project = (landed_arcs: LandedArcWire[], live: ArcChangesetEntry[] = []): ProjectChangeset => ({
  ...PROJECT,
  changesets: live,
  document_arcs: [],
  landed_arcs,
});

const EARLY = "2026-12-20T10:00:00Z";
const LATE = "2026-12-21T10:00:00Z";

afterEach(() => {
  for (const id of ["lai-stage", "lai-root"]) sessionLineStore.forgetSession(id);
});

describe("landedArcForSession", () => {
  test("a session names the arc it landed", () => {
    const data = { projects: [project([landed("live-list", EARLY)])] };
    expect(landedArcForSession(data, "lai-stage")).toEqual({ name: "live-list", landedAt: EARLY });
  });

  test("every segment of the line names it", () => {
    sessionLineStore.bind("lai-root", "lai-line");
    sessionLineStore.seat("lai-stage", "lai-line");
    const data = { projects: [project([landed("live-list", EARLY)])] };
    expect(landedArcForSession(data, "lai-root")?.name).toBe("live-list");
  });

  test("the newest arc wins, whichever project it landed in", () => {
    const early = project([landed("first", EARLY)]);
    const late = project([landed("second", LATE)]);
    expect(landedArcForSession({ projects: [early, late] }, "lai-stage")?.name).toBe("second");
    expect(landedArcForSession({ projects: [late, early] }, "lai-stage")?.name).toBe("second");
  });

  test("a live arc takes the landed one's place", () => {
    const live: ArcChangesetEntry = { ...ARC, bound_session: "lai-stage" };
    const data = { projects: [project([landed("live-list", EARLY)], [live])] };
    expect(landedArcForSession(data, "lai-stage")).toBeNull();
    expect(arcForSession(data, "lai-stage")?.name).toBe(ARC.display_name);
  });

  test("a session the wire does not name, as a private one is not, names none", () => {
    const data = { projects: [project([landed("live-list", EARLY)])] };
    expect(landedArcForSession(data, "lai-private")).toBeNull();
    expect(landedArcForSession(data, null)).toBeNull();
    expect(landedArcForSession({ projects: [PROJECT] }, "lai-stage")).toBeNull();
  });

  test("a landed arc is never a binding", () => {
    const data = { projects: [project([landed("live-list", EARLY)])] };
    expect(buildArcSessionIndex(data).size).toBe(0);
    expect(arcForSession(data, "lai-stage")).toBeNull();
  });
});
