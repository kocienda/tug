/**
 * arc-join-register — the one sentence the join says, state by state.
 *
 * Three surfaces render this: the Arcs card Arcs row, the Changes shade's arc
 * row, and the composer's status row. They agree because they all call this
 * derivation — so what is pinned here is the whole state→sentence table, and,
 * just as load-bearing, the ORDER the arms are tried in. Precedence is where a
 * status derivation goes wrong: a green verdict announced over a blocker, or a
 * "ready to join" shown while the wire is down, is a true fact in a place where
 * it reads as a lie.
 */

import { describe, test, expect } from "bun:test";

import {
  ARC_JOIN_READY_CELL_WORD,
  ARC_JOIN_READY_WORD,
  arcJoinReadyLine,
  arcJoinRegister,
  staleAuditFacts,
} from "../arc-join-register";
import type { ArcJoinStateWire } from "../changeset-types";

const BASE = { arc: "imposer2", base: "main", stage: "built" };

const reg = (
  join: ArcJoinStateWire | null,
  over: Partial<Parameters<typeof arcJoinRegister>[0]> = {},
): ReturnType<typeof arcJoinRegister> =>
  arcJoinRegister({ ...BASE, join, ...over });

/** A ready arc — its audit stands on the live base, so the server offers its
 *  join, and that is all the readiness there is to have. */
const reconciled = (): ArcJoinStateWire => ({
  phase: "previewed",
  offer: {
    request_id: "imposer2:b:h",
    base_sha: "b",
    arc_head: "h",
    work_id: "w",
  },
});

describe("what the register says", () => {
  test("ready is an offer that stands — nothing is built here", () => {
    const ready = reg(reconciled());
    expect(ready?.phase).toBe("success");
    expect(ready?.line).toBe("Ready to join to main");
    expect(ready?.word).toBe("ready");

    // The base is interpolated, not spelled: on the Arcs card this sentence is
    // the only thing naming the branch the offer is about, because a ready
    // arc's row draws no register band under it. Two bases, so a hard-coded
    // `main` cannot pass.
    expect(reg(reconciled(), { base: "release/7" })?.line).toBe("Ready to join to release/7");
    expect(reg(reconciled(), { base: "trunk" })?.line).toBe("Ready to join to trunk");
  });

  test("the ready word and sentence are the ones other surfaces read", () => {
    // The Z2 ARC cell says the word ([B08]) and the masthead beat composes the
    // sentence ([B10]), each off the export rather than off its own spelling.
    // Pinning the arm against the helpers is what makes that one derivation
    // instead of three strings that agree today.
    const ready = reg(reconciled());
    expect(ready?.word).toBe(ARC_JOIN_READY_WORD);
    // And the cell's rendering of that word is the register's, capitalized —
    // derived, so the two can never name different states.
    expect(ARC_JOIN_READY_CELL_WORD).toBe("Ready");
    expect(ARC_JOIN_READY_CELL_WORD.toLowerCase()).toBe(ARC_JOIN_READY_WORD);
    expect(ready?.line).toBe(arcJoinReadyLine("main"));
    expect(reg(reconciled(), { base: "release/7" })?.line).toBe(
      arcJoinReadyLine("release/7"),
    );
  });

  test("an arc whose session is still working is not offered", () => {
    // The same arc, same standing offer — the only difference is that
    // whoever built it has not stopped. A turn ends when the model stops
    // speaking; the tests it backgrounded are still deciding whether the work
    // is any good, and "Ready to join" in that window invites the user to land
    // something nobody has finished checking.
    const working = reg(reconciled(), { holdersBusy: true });
    expect(working?.phase).toBe("in_flight");
    expect(working?.line).toBe("imposer2 is still working — the join waits for it to finish");
    expect(working?.word).toBe("working");

    // And it holds the pre-candidate arm shut too, which is the one a freshly
    // finished arc actually passes through.
    expect(reg(null, { holdersBusy: true })?.word).toBe("working");
  });

  test("a join already in motion outranks the holder still working", () => {
    // Busyness gates an *offer*. A join in flight, a blocker, a question and a
    // stated refusal each report something that has already happened, and none
    // of them is an offer — so none of them is held.
    expect(
      reg(reconciled(), {
        holdersBusy: true,
        landBeat: { beat: "squash", status: "ok" },
      })?.word,
    ).toBe("joining");
    expect(
      reg({ phase: "blocked", blockers: [{ kind: "base-dirt", title: "Base work in the way", detail: "commit or stash main's changes first" }] }, {
        holdersBusy: true,
      })?.word,
    ).toBe("blocked");
    expect(
      reg({ phase: "blocked", run: "resolve-base" }, { holdersBusy: true })?.word,
    ).toBe("committing");
  });

  test("an arc that asked a question waits on a person, on its card", () => {
    const asked = reg(null, {
      stage: "implementing",
      run: { stage: "implement", stopped: "needs a decision", stopped_stage: "implement" },
    });
    // `awaiting` is the caution pulse — work that has stopped for somebody.
    expect(asked?.phase).toBe("awaiting");
    // `Asked`, never `stopped`: a question waiting is not a fault.
    expect(asked?.line).toBe("imposer2 asked a question — answer it on its card");
    expect(asked?.word).toBe("asked");
  });

  test("a live join names the arc, the base, and the beat", () => {
    const joining = reg(reconciled(), {
      landBeat: { beat: "teardown", status: "start" },
    });
    expect(joining?.phase).toBe("in_flight");
    expect(joining?.line).toBe("Joining imposer2 into main — removing the arc worktree");
    expect(joining?.word).toBe("joining");

    // A beat this table has not learned still renders as itself rather than
    // disappearing: an unknown beat is a real thing happening.
    const unknown = reg(reconciled(), { landBeat: { beat: "polishing", status: "start" } });
    expect(unknown?.line).toBe("Joining imposer2 into main — polishing");
  });

  test("the front of the run has words too, and they outrank the standing offer", () => {
    // Both beats describe the span before the squash: `requested` is written
    // by the press itself, `preflight` by the server the moment it accepts
    // one. Without them this same input rests on the standing offer and
    // reads "Ready to join" while the join is running.
    const pressed = reg(reconciled(), {
      landBeat: { beat: "requested", status: "start" },
    });
    expect(pressed?.phase).toBe("in_flight");
    expect(pressed?.line).toBe("Joining imposer2 into main — starting");

    const accepted = reg(reconciled(), {
      landBeat: { beat: "preflight", status: "start" },
    });
    expect(accepted?.line).toBe("Joining imposer2 into main — checking the base");
  });

  test("blocked speaks the blocker's own sentence", () => {
    // Composing a sentence here would be a second, worse copy of one the
    // server already wrote — and the server's names the act that clears it.
    const blocked = reg({
      phase: "blocked",
      blockers: [{ kind: "base-dirt", title: "Base work in the way", detail: "commit or stash main's changes first" }],
    });
    expect(blocked?.phase).toBe("error");
    expect(blocked?.line).toBe("commit or stash main's changes first");
    expect(blocked?.word).toBe("blocked");
  });

  test("a dropped wire says so, and does not claim the run died", () => {
    const offline = reg(reconciled(), { connected: false });
    expect(offline?.phase).toBe("idle");
    expect(offline?.line).toBe("Connection dropped — the run continues on the server");
    expect(offline?.word).toBe("offline");
  });

  test("an arc still being worked has no join, and mounts nothing", () => {
    expect(reg(null, { stage: "implementing" })).toBeNull();
    expect(reg({ phase: "previewed" }, { stage: "implementing" })).toBeNull();
  });

  test("a `ready` arc has the same arc a `built` one does", () => {
    // The gate this pins used to be `stage === "built"`, which meant an arc
    // that armed from its own recorded facts ([D147]) got the modal and a dark
    // register — a face contradicting the arc. All three joinable words reach
    // the same states now.
    for (const stage of ["ready", "built", "audited"]) {
      expect(reg(reconciled(), { stage })?.word).toBe("ready");
      // With no offer standing there is nothing to promise.
      expect(reg({ phase: "previewed" }, { stage })).toBeNull();
    }
  });

  test("an unbound ready arc is still offered", () => {
    // The offer is a fact about the arc, not about who holds it.
    expect(reg({ phase: "previewed" }, { stage: "ready", bound: false })).toBeNull();
    expect(
      reg(reconciled(), { stage: "ready", bound: false })?.word,
    ).toBe("ready");
  });

  test("a fresh arc's `empty` blocker is not a join refusal", () => {
    // An arc created a moment ago has no rounds, so the board reports an
    // `empty` blocker meaning "nothing here yet". Read as a join failure it
    // would put a red register on every new arc in the Arcs card — the arc has not
    // begun, so the register says nothing at all.
    const fresh = reg(
      {
        phase: "blocked",
        blockers: [{ kind: "empty", title: "Nothing to join", detail: "nothing to join" }],
      },
      { stage: "created" },
    );
    expect(fresh).toBeNull();

    // The same blocker on an arc that IS built is a real refusal.
    const built = reg({
      phase: "blocked",
      blockers: [{ kind: "empty", title: "Nothing to join", detail: "nothing to join" }],
    });
    expect(built?.word).toBe("blocked");
  });

  test("anything that implies somebody acted speaks whatever the stage says", () => {
    // A fold, a beat and a question cannot happen to an arc nobody has
    // touched, so each is worth saying even before the arc reaches `built`.
    const folding = reg({ phase: "blocked", run: "resolve-base" }, { stage: "implementing" });
    expect(folding?.word).toBe("committing");

    const joining = reg(null, {
      stage: "implementing",
      landBeat: { beat: "squash", status: "start" },
    });
    expect(joining?.word).toBe("joining");
  });
});

describe("precedence — the part that gets re-derived wrongly", () => {
  test("a wire drop outranks a running fold", () => {
    const dropped = reg({ phase: "blocked", run: "resolve-base" }, {
      connected: false,
    });
    expect(dropped?.word).toBe("offline");
  });

  test("a blocker outranks a green verdict", () => {
    // A tree that builds still cannot land onto a dirty base, and announcing
    // "Ready to join" over a blocker is how a press comes to be refused by
    // something the row never mentioned.
    const both = reg({
      ...reconciled(),
      blockers: [{ kind: "base-dirt", title: "Base work in the way", detail: "commit or stash main's changes first" }],
    });
    expect(both?.word).toBe("blocked");
  });

  test("a live join outranks a blocker", () => {
    // The 2026-08-24 flash: a join writes its own resume journal while it runs,
    // the server reported that journal as "a previous join is incomplete", and
    // the register painted the refusal red over a join that was seconds from
    // landing. The server no longer sends that blocker, and the arm order means
    // no future blocker can paint over a run in flight either — a blocker
    // answers whether a join may start, which a running join has settled.
    const midJoin = reg(
      {
        ...reconciled(),
        run: "join",
        blockers: [
          {
            kind: "stale-journal",
            title: "A join left a teardown behind",
            detail: "A previous join of arc 'd' is incomplete.",
          },
        ],
      },
      { landBeat: { beat: "squash", status: "start" } },
    );
    expect(midJoin?.word).toBe("joining");
    expect(midJoin?.phase).toBe("in_flight");

    // A blocker with no join running still speaks — the arm moved, it did not
    // go away.
    const notJoining = reg({
      ...reconciled(),
      blockers: [
        { kind: "stale-journal", title: "A join left a teardown behind", detail: "A previous join of arc 'd' is incomplete." },
      ],
    });
    expect(notJoining?.word).toBe("blocked");
  });

  test("a live join outranks everything but a wire drop", () => {
    const overDrop = reg(reconciled(), {
      landBeat: { beat: "squash", status: "start" },
      connected: false,
    });
    expect(overDrop?.word).toBe("offline");
  });

  test("a join that finished says so, and keeps saying so", () => {
    // The whole reason the terminal beat settles instead of clearing: frames
    // arrive in batches, so on a join fast enough to finish inside one, every
    // in-flight beat is overwritten before a single paint. The settled state
    // is the one reading that survives batching — and it is also simply the
    // most useful sentence the register ever shows.
    const landed = reg(reconciled(), {
      landBeat: { beat: "joined", status: "done", terminal: true },
    });
    expect(landed?.word).toBe("joined");
    expect(landed?.phase).toBe("success");
    expect(landed?.line).toContain("main");
  });

  test("a settled failure outranks the verdict that permitted the press", () => {
    // A green left standing over a join that did not land reads as an
    // invitation to do the thing that just failed.
    const failed = reg(reconciled(), {
      landBeat: { beat: "failed", status: "error", terminal: true },
    });
    expect(failed?.word).toBe("join-failed");
    expect(failed?.phase).toBe("error");
  });

  test("but a blocker outranks the failure, because it explains it", () => {
    const blocked = reg(
      {
        phase: "previewed",
        blockers: [{ kind: "base-dirt", title: "Base work in the way", detail: "Commit or stash src/x.ts" }],
      },
      { landBeat: { beat: "failed", status: "error", terminal: true } },
    );
    expect(blocked?.word).toBe("blocked");
    expect(blocked?.line).toContain("src/x.ts");
  });
});

/**
 * The receipt's register — what a join leaves behind once the live one is gone.
 *
 * `SessionJoinReceiptBlock` mounts the register over facts parsed from the
 * persisted receipt, so a reader scrolling back finds the same row that stood
 * while the join ran, settled, immediately above the commit it presaged. It
 * passes no wire state at all: the receipt's existence IS the terminal beat.
 */
describe("the register a landed receipt reproduces", () => {
  test("a terminal ok beat with nothing else settles on the joined sentence", () => {
    const settled = arcJoinRegister({
      arc: "imposer2",
      base: "main",
      stage: "ready",
      landBeat: { beat: "record", status: "ok", terminal: true },
    });
    expect(settled?.phase).toBe("success");
    expect(settled?.line).toBe("Joined imposer2 into main");
    expect(settled?.word).toBe("joined");
  });
});

/**
 * The arc's own word — what the register says while a wheel is still seated.
 *
 * The arm sits immediately above the candidate arm, and that position is the
 * whole of it: a running audit commits fixup rounds, so a candidate that stands
 * is describing a tree that is still moving. The tests below make the position
 * falsifiable rather than leaving it to be read off the `if`s.
 */
describe("a live arc holds the offer", () => {
  test("an audit in flight outranks a standing offer", () => {
    const auditing = reg(reconciled(), { run: { stage: "audit" } });
    expect(auditing?.phase).toBe("in_flight");
    expect(auditing?.line).toBe("imposer2 is being audited — the join waits for it");
    expect(auditing?.word).toBe("auditing");
  });

  test("another live stage names itself and still waits for the audit", () => {
    const implementing = reg(reconciled(), { run: { stage: "implement" } });
    expect(implementing?.phase).toBe("in_flight");
    expect(implementing?.line).toBe("imposer2 is in implement — the join waits for the audit");
  });

  test("a stopped wheel holds the surface until the audit marks", () => {
    // A stop at the seam — every step closed, the audit not yet seated — is
    // the same fact as a stop in the audit: nothing audited the tree. The
    // offer is not released whatever the stop's reason, and the sentence
    // names the seam rather than an audit that never began.
    for (const stopped of ["stalled", "stopped by user"]) {
      const seam = reg(reconciled(), {
        run: { stage: "implement", stopped, stopped_stage: "implement" },
        runComplete: true,
      });
      expect(seam?.phase).toBe("awaiting");
      expect(seam?.line).toBe("imposer2 stopped before its audit — resume it, or land it unaudited");
      expect(seam?.word).toBe("unaudited");
    }
  });

  test("a stopped audit is unaudited, not ready", () => {
    // The stop means the audit did not mark. The word is the caution pulse the
    // register already uses for work waiting on a person, and the sentence
    // names both ways out — neither of which is `Ready to join`.
    for (const stopped of ["audit did not mark", "stalled", "stopped by user"]) {
      const unaudited = reg(reconciled(), {
        run: { stage: "audit", stopped, stopped_stage: "audit" },
      });
      expect(unaudited?.phase).toBe("awaiting");
      expect(unaudited?.line).toBe("imposer2's audit stopped — resume it, or land it unaudited");
      expect(unaudited?.word).toBe("unaudited");
    }
  });

  test("the server's not-ready blocker waits under the readings that explain it", () => {
    const notReady = {
      kind: "not-ready",
      title: "Not audited",
      detail: "arc 'imposer2' has not been audited yet",
    };
    // A stop before the audit marked explains the shut join better than the
    // blocker restating it: the row reads unaudited, never blocked.
    const stopped = reg(
      { phase: "blocked", blockers: [notReady] },
      {
        stage: "implementing",
        run: { stage: "audit", stopped: "audit did not mark", stopped_stage: "audit" },
      },
    );
    expect(stopped?.word).toBe("unaudited");
    // So does a wheel still running its audit.
    const auditing = reg({ phase: "blocked", blockers: [notReady] }, { run: { stage: "audit" } });
    expect(auditing?.word).toBe("auditing");
    // With nothing above to say why, the blocker speaks in its own words.
    const alone = reg({ phase: "blocked", blockers: [notReady] });
    expect(alone?.word).toBe("blocked");
    expect(alone?.line).toBe("arc 'imposer2' has not been audited yet");
    // An act elsewhere still outranks every reading below it.
    const dirtFirst = reg(
      {
        phase: "blocked",
        blockers: [
          notReady,
          { kind: "base-dirt", title: "Base work", detail: "main has uncommitted a.ts" },
        ],
      },
      { run: { stage: "audit" } },
    );
    expect(dirtFirst?.word).toBe("blocked");
  });

  test("a stopped audit speaks below the joinable stages, where the server now holds it", () => {
    // `join_ready` is shut over a stopped audit, so the feed's stage reads
    // `implementing` and there is no candidate. The early gate would answer
    // null for that stage on any other arc; here the stop is the act, and the
    // sentence is the point.
    const held = reg(null, {
      stage: "implementing",
      run: { stage: "audit", stopped: "stopped by user", stopped_stage: "audit" },
    });
    expect(held?.phase).toBe("awaiting");
    expect(held?.word).toBe("unaudited");
    // A stop mid-walk at the same stage stays silent: the arc is simply
    // unfinished, and there is nothing yet for a person to decide.
    const early = reg(null, {
      stage: "implementing",
      run: { stage: "implement", stopped: "stopped by user", stopped_stage: "implement" },
    });
    expect(early).toBeNull();
    // The same stop with the walk over is the seam, and the seam speaks.
    const seam = reg(null, {
      stage: "implementing",
      run: { stage: "implement", stopped: "stopped by user", stopped_stage: "implement" },
      runComplete: true,
    });
    expect(seam?.phase).toBe("awaiting");
    expect(seam?.line).toBe("imposer2 stopped before its audit — resume it, or land it unaudited");
    expect(seam?.word).toBe("unaudited");
  });

  test("a stopped audit that had already signed off is still ready", () => {
    // The derived stage is `audited` only for the declaration that arms the
    // join, so a stop landing after the mark changes nothing about the offer.
    const signed = reg(reconciled(), {
      stage: "audited",
      run: { stage: "audit", stopped: "stopped by user", stopped_stage: "audit" },
    });
    expect(signed?.line).toBe("Ready to join to main");
    expect(signed?.word).toBe("ready");
  });

  test("a finished wheel reads ready, which is what the audit signing off means", () => {
    const done = reg(reconciled(), { run: { stage: "audit", done: true } });
    expect(done?.line).toBe("Ready to join to main");
  });

  test("an unbound arc under a live wheel says so, where today it says nothing", () => {
    // The `Reconciling` fall-through is silent for an unbound arc because the
    // wheel never drives one. A running audit is a fact about the work, not a
    // promise about the wheel, so it speaks whoever is holding the arc.
    expect(reg(null, { bound: false })).toBeNull();
    const auditing = reg(null, { bound: false, run: { stage: "audit" } });
    expect(auditing?.word).toBe("auditing");
  });

  test("no arc at all leaves every other reading exactly as it was", () => {
    expect(reg(reconciled())?.line).toBe("Ready to join to main");
    expect(reg(reconciled(), { run: null })?.line).toBe("Ready to join to main");
    expect(reg(reconciled(), { run: undefined })?.line).toBe("Ready to join to main");
  });

  test("an audit that has signed off still waits for the arc to be done", () => {
    // The audit writes its mark mid-turn, and the wheel stays live until
    // `arc-done` follows it. A join pressed in that window landed the work
    // while the wheel was still running, and the wheel re-seated an audit
    // over an empty copy of the arc. So the server holds the offer until the
    // arc is done, and the register reads the window as a wait — in words
    // that do not claim the audit is still deciding.
    const signed = reg(reconciled(), { stage: "audited", run: { stage: "audit" } });
    expect(signed?.phase).toBe("in_flight");
    expect(signed?.line).toBe("imposer2 is finishing its audit — the join opens when it is done");
    expect(signed?.word).toBe("finishing");
    // The same mark under a finished wheel is the offer.
    const done = reg(reconciled(), { stage: "audited", run: { stage: "audit", done: true } });
    expect(done?.line).toBe("Ready to join to main");
  });

  test("a record with no rotated stage names nothing, because nothing is seated", () => {
    // The window between `arc-start` and the first `arc-stage` line: the record
    // is live and has no seat. The arm must not fire, or the sentence
    // interpolates the absent stage into the user's face.
    const unseated = reg(reconciled(), { run: { done: false } });
    expect(unseated?.line).toBe("Ready to join to main");
    expect(reg(reconciled(), { run: { stage: "" } })?.line).toBe("Ready to join to main");
  });

  test("a busy holder still outranks the arc, and a blocker outranks both", () => {
    const busy = reg(reconciled(), { run: { stage: "audit" }, holdersBusy: true });
    expect(busy?.word).toBe("working");

    const blocked = reg(
      {
        phase: "blocked",
        blockers: [
          { kind: "base_dirty", title: "Base is dirty", detail: "main has uncommitted src/x.ts" },
        ],
      },
      { run: { stage: "audit" } },
    );
    expect(blocked?.word).toBe("blocked");
  });
});

describe("the fold has its own sentence ([P07])", () => {
  const dirt = (paths: string[]) => ({
    kind: "base-dirt",
    title: "Base work in the way",
    detail: `main has uncommitted ${paths.join(", ")}`,
    paths,
  });

  test("a fold in flight reads as committing base work, above the blocker", () => {
    // The blocker is still on the entry — the recompute that removes it is the
    // one that ends the fold — and the refusal must not paint over the act
    // clearing it. Same precedence a live join has, for the same reason.
    const folding = reg({
      phase: "blocked",
      run: "resolve-base",
      blockers: [dirt(["a.ts", "b.ts", "c.ts"])],
    });
    expect(folding?.phase).toBe("in_flight");
    expect(folding?.line).toBe("Committing base work · 3 files");
    expect(folding?.word).toBe("committing");

    // One file is one file.
    const single = reg({
      phase: "blocked",
      run: "resolve-base",
      blockers: [dirt(["a.ts"])],
    });
    expect(single?.line).toBe("Committing base work · 1 file");

    // And a fold with no paths to count says what it is doing rather than
    // claiming a count it does not have.
    const countless = reg({ phase: "blocked", run: "resolve-base" });
    expect(countless?.line).toBe("Committing base work");
  });

  test("the client's own act stands in before the feed shows the hold", () => {
    // The press goes out, the server takes the hold, the recompute follows.
    // Between the first and the third the entry says nothing is running, and a
    // register that waited for it would leave the blocker's refusal standing
    // over an act already under way.
    const pressed = reg(
      { phase: "blocked", blockers: [dirt(["a.ts", "b.ts"])] },
      { resolveAct: "resolve-base", resolvePhase: "resolving" },
    );
    expect(pressed?.line).toBe("Committing base work · 2 files");
    expect(pressed?.word).toBe("committing");
  });

  test("a fold speaks on an arc whose stage would not have spoken at all", () => {
    // `acted` is what lets a not-yet-joinable arc say anything, and a press is
    // somebody acting. Without the act in that predicate the register returns
    // null and the fold runs behind a silent row.
    const working = arcJoinRegister({
      arc: "imposer2",
      base: "main",
      stage: "implementing",
      join: { phase: "blocked", blockers: [dirt(["a.ts"])] },
      resolveAct: "resolve-base",
      resolvePhase: "resolving",
    });
    expect(working?.word).toBe("committing");
  });

  test("a fold outranks the blocker but not a dropped wire", () => {
    const offline = reg(
      { phase: "blocked", run: "resolve-base", blockers: [dirt(["a.ts"])] },
      { connected: false },
    );
    expect(offline?.word).toBe("offline");
  });
});

describe("a stale audit takes the offer down and says where the re-audit is", () => {
  const stale = { stage: "audit-stale" };

  test("the sentence leads with which side moved", () => {
    const facts = { ...stale, run: { stage: "audit", done: true }, bound: false };
    expect(reg(reconciled(), { ...facts, auditStaleness: "head" })?.line).toBe(
      "a round landed on imposer2 after its audit — waiting for a card: bind one, or tugtool arc run imposer2",
    );
    expect(reg(reconciled(), { ...facts, auditStaleness: "base" })?.line).toBe(
      "main moved under imposer2's audit — waiting for a card: bind one, or tugtool arc run imposer2",
    );
    expect(reg(reconciled(), { ...facts, auditStaleness: "both" })?.line).toBe(
      "imposer2's audit is stale — waiting for a card: bind one, or tugtool arc run imposer2",
    );
  });

  test("nobody holds it: waiting for a card", () => {
    const waiting = reg(reconciled(), {
      ...stale,
      run: { stage: "audit", done: true },
      bound: false,
    });
    expect(waiting?.phase).toBe("awaiting");
    expect(waiting?.line).toBe(
      "imposer2's audit is stale — waiting for a card: bind one, or tugtool arc run imposer2",
    );
    expect(waiting?.word).toBe("audit-stale");
  });

  test("a card holds it: the re-audit is about to be seated there", () => {
    const seating = reg(reconciled(), {
      ...stale,
      run: { stage: "audit", done: true },
      bound: true,
    });
    expect(seating?.phase).toBe("in_flight");
    expect(seating?.line).toBe(
      "imposer2's audit is stale — the re-audit starts on its card, or press Re-audit",
    );
    const named = reg(reconciled(), {
      ...stale,
      run: { stage: "audit", done: true },
      bound: true,
      boundCallsign: "odd-kiln",
    });
    expect(named?.line).toBe(
      "imposer2's audit is stale — the re-audit starts on odd-kiln, or press Re-audit",
    );
  });

  test("reopened: re-auditing", () => {
    const running = reg(reconciled(), { ...stale, run: { stage: "audit" } });
    expect(running?.phase).toBe("in_flight");
    expect(running?.line).toBe("imposer2's audit is stale — re-auditing on its card");
    expect(running?.word).toBe("re-auditing");
    const named = reg(reconciled(), {
      ...stale,
      run: { stage: "audit" },
      boundCallsign: "odd-kiln",
    });
    expect(named?.line).toBe("imposer2's audit is stale — re-auditing on odd-kiln");
  });

  test("the engine's re-audit running: the machine is answering, no card needed", () => {
    for (const bound of [true, false]) {
      const restamping = reg(reconciled(), {
        ...stale,
        run: { stage: "audit", done: true },
        bound,
        restampRunning: true,
        restampTrigger: { sha: "9ac1e0f2aa", subject: "Draw the lid", arc: "lid" },
      });
      expect(restamping?.phase).toBe("in_flight");
      expect(restamping?.word).toBe("re-auditing");
      expect(restamping?.line).toBe(
        "imposer2's audit is stale — re-auditing it on main 9ac1e0f (after lid joined)",
      );
    }
    // A plain commit names no joined arc, and a horizon closes the line.
    const plain = reg(reconciled(), {
      ...stale,
      run: { stage: "audit", done: true },
      restampRunning: true,
      restampTrigger: { sha: "9ac1e0f2aa", subject: "Fix a typo" },
      restampDeadline: "2026-10-29T10:30:00Z",
    });
    expect(plain?.line?.startsWith("imposer2's audit is stale — re-auditing it on main 9ac1e0f, ends by ")).toBe(
      true,
    );
  });

  test("the engine's re-audit waiting: the wait's own sentence", () => {
    const waiting = reg(reconciled(), {
      ...stale,
      run: { stage: "audit", done: true },
      restampWaiting: "waiting for the arc's worktree to be clean",
    });
    expect(waiting?.phase).toBe("in_flight");
    expect(waiting?.word).toBe("waiting");
    expect(waiting?.line).toBe(
      "imposer2's audit is stale — the re-audit is waiting for the arc's worktree to be clean",
    );
  });

  test("the stale facts read a wait and a run off the entry", () => {
    const waiting = staleAuditFacts({
      restamp: { phase: "waiting", waiting: "waiting for x", run_id: "r" },
    });
    expect(waiting.restampWaiting).toBe("waiting for x");
    expect(waiting.restampRunning).toBe(false);
    const running = staleAuditFacts({
      restamp: {
        running_since: "2026-10-29T10:00:00Z",
        deadline: "2026-10-29T10:30:00Z",
        trigger: { sha: "abc", subject: "s" },
      },
    });
    expect(running.restampRunning).toBe(true);
    expect(running.restampWaiting).toBeNull();
    expect(running.restampDeadline).toBe("2026-10-29T10:30:00Z");
    expect(running.restampTrigger?.sha).toBe("abc");
  });

  test("a re-audit stopped with a question reads as the question", () => {
    const stopped = reg(reconciled(), {
      ...stale,
      run: { stage: "audit", stopped: "needs a decision", stopped_stage: "audit" },
    });
    expect(stopped?.word).toBe("asked");
  });

  test("it is never an offer, whatever offer the wire still carries", () => {
    const line = reg(reconciled(), { ...stale, run: { stage: "audit", done: true } });
    expect(line?.phase).not.toBe("success");
  });
});
