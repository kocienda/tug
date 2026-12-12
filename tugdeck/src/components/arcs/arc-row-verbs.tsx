/**
 * arc-row-verbs.tsx — the verbs an arc's row offers, wherever the row is
 * drawn: a loose row of the Cycles & Arcs card, and an open entry of a cycle
 * on that card or on a Session card's cycle shade.
 *
 * One home, so an arc cannot lose a verb by being drawn as a cycle's entry
 * and the two cycle hosts cannot drift: {@link CycleEntryVerbs} is what both
 * hand `CycleSurface` as an open arc row's verbs.
 *
 * A host mounts {@link ArcVerbsHost} around its rows. It holds the one armed
 * confirm and the replay round trip, so Discard, the documents' delete and
 * Replay have somewhere to act; a row outside one offers neither. Which card
 * a Bind aims at and whose bulletin an outcome speaks on is the followed
 * card (`FollowedCardContext`): the sidebar card's followed Session card, and
 * a Session card's own self.
 *
 * Laws: [L02] the binding store and the verb stores enter through
 *       `useSyncExternalStore`, [L06] nothing here paints but through CSS,
 *       [L11] a verb emits and its host owns the act, [L19] component
 *       authoring guide, [L20] composes `ArcVerbRow` and
 *       `ArcJoinRegisterView`, which keep their own tokens
 *
 * @module components/arcs/arc-row-verbs
 */

import "./arc-row-verbs.css";

import React, { useMemo, useState } from "react";

import { ArcJoinRegisterView } from "@/components/tugways/arc-join-register";
import { ArcVerbRow, type ArcSurfaceVerbKind } from "@/components/tugways/arc-verb-row";
import {
  replayDisabledReason,
  useArcRowMenu,
} from "@/components/tugways/cards/session-changes/arc-row-menu";
import { useFollowedCard } from "@/components/tugways/followed-card";
import { TugConfirmPopover } from "@/components/tugways/tug-confirm-popover";
import { useCardTransportFacts } from "@/components/tugways/use-card-transport-facts";
import { dispatchCommand } from "@/command-dispatch";
import { arcJoinRegister, staleAuditFacts } from "@/lib/arc-join-register";
import { pressArcJoin, sessionEntryKey } from "@/lib/arc-join-press";
import { arcBranchFacts } from "@/lib/arc-meta-facts";
import type { FollowedCardFacts } from "@/lib/arc-transport";
import { arcVerbs, discardConfirm, NO_JOIN_GATE, type ArcVerbSet } from "@/lib/arc-verbs";
import {
  cardIdForSession,
  cardSessionBindingStore,
  useCardIdForSession,
} from "@/lib/card-session-binding-store";
import { useChangesetJoinLand } from "@/lib/changeset-join-store";
import type { ArcRunState } from "@/lib/changeset-types";
import {
  useChangesetDeleteDocuments,
  useChangesetDiscard,
  useChangesetJoin,
  useChangesetReplay,
} from "@/lib/changeset-verb-store";
import { getConnection } from "@/lib/connection-singleton";
import { useSyncExternalStore } from "@/lib/gesture-scope";

import type { ArcRow, DocumentArcRow } from "./arcs-projection";

/**
 * What the wheel is waiting for on this arc, or `null`.
 *
 * Pure, and shared by both row kinds on purpose: a branch row and a
 * paperwork row read the same field off the same record, and a helper that
 * served one of them would be the second face this line exists to avoid. A
 * planned arc has no branch for the whole of devise and review, so a wait
 * read there lands on the paperwork row and nowhere else.
 *
 * An empty sentence reads as no wait: the server sends the field only when it
 * has something to say, and a blank line of row height says nothing.
 */
export function arcRowWaiting(arc: ArcRunState | null | undefined): string | null {
  const waiting = arc?.waiting;
  return waiting !== undefined && waiting.trim() !== "" ? waiting : null;
}

// ---------------------------------------------------------------------------
// The verbs
// ---------------------------------------------------------------------------

/** Where a Bind press would send this arc, or why it cannot. Exactly one of
 *  the two is non-null. */
export interface BindTarget {
  tugSessionId: string | null;
  reason: string | null;
}

/**
 * Resolve Bind's target from the Arcs card's followed card (Table T01) — pure, so
 * its whole truth table is a unit test rather than a DOM one.
 *
 * The ladder stops at the followed card deliberately. Reaching past it to some
 * other open card would make Bind succeed more often at the cost of making its
 * destination invisible: a press could bind an arc into a card the reader was
 * not looking at. Every refusal names what is missing, because a control that
 * declines without saying why is the failure this section already had.
 */
export function resolveBindTarget(input: {
  followedCardId: string | null;
  binding: { tugSessionId: string; projectDir: string } | undefined;
  projectDir: string;
  projectLabel: string;
}): BindTarget {
  if (input.followedCardId === null) {
    return { tugSessionId: null, reason: "Focus a session card to bind this arc" };
  }
  if (input.binding === undefined) {
    return { tugSessionId: null, reason: "The focused card has no session" };
  }
  // An arc can only be bound by a session in its own project — the bind names a
  // project dir, and the server resolves the arc within it.
  if (input.binding.projectDir !== input.projectDir) {
    return {
      tugSessionId: null,
      reason: `This arc belongs to ${input.projectLabel}`,
    };
  }
  return { tugSessionId: input.binding.tugSessionId, reason: null };
}

/**
 * The open card working this arc, or null — the destination a row activation
 * routes to.
 *
 * `bound_session` is the one live session mated to the arc — an arc is bound
 * to at most one live card — and the card bound to it is the card whose
 * Changes shade shows this arc's lane.
 *
 * The lookup is the deck's own `cardIdForSession` and nothing narrower, which
 * is the whole of this hook. A private walk over `binding.tugSessionId` lived
 * here and compared the arc's segment against each card's *spawn address* —
 * two ids that are the same string only until the card's first rotation
 * ([P01]). The Wheel moves `bound_session` forward on every rotation, so a
 * card that had rotated even once stopped matching: the row lost
 * `data-activatable`, presented as inert, and the click did nothing at all.
 * `cardIdForSession` answers for the LINE, which a rotation does not move.
 *
 * Null is the common case, not an error: the Arcs card lists every arc in every
 * open project, so an arc nobody holds — or one whose worker's card is closed —
 * simply has no room to open. That is what makes the row inert, and what the
 * row's own affordance has to advertise.
 */
export function useWorkerCard(entry: { bound_session?: string }): string | null {
  const boundSession = entry.bound_session ?? null;
  // Called unconditionally on every row, bound or not — hooks have no branch.
  // The empty string is never any card's session, so an unbound arc's answer
  // is null by both paths; the explicit guard is what says so.
  const cardId = useCardIdForSession(boundSession ?? "");
  return boundSession === null ? null : cardId;
}

/**
 * The tug session of the card the Arcs card is following, or null.
 *
 * Where this section's answers go. Bind's target is narrower — it refuses a
 * card in another project — but a replay's outcome has to reach a reader even
 * when a bind from the same row would be refused, so the notice is aimed at the
 * followed card itself rather than at Bind's resolved target.
 */
export function useFollowedSessionId(): string | null {
  const followedCardId = useFollowedCard();
  const bindings = useSyncExternalStore(
    cardSessionBindingStore.subscribe,
    cardSessionBindingStore.getSnapshot,
  );
  if (followedCardId === null) return null;
  return bindings.get(followedCardId)?.tugSessionId ?? null;
}

/** {@link resolveBindTarget} against the live followed card and its binding. */
function useBindTarget(row: ArcRow): BindTarget {
  const followedCardId = useFollowedCard();
  const bindings = useSyncExternalStore(
    cardSessionBindingStore.subscribe,
    cardSessionBindingStore.getSnapshot,
  );
  const binding =
    followedCardId !== null ? bindings.get(followedCardId) : undefined;
  return resolveBindTarget({
    followedCardId,
    binding,
    projectDir: row.projectDir,
    projectLabel: row.projectLabel,
  });
}

/**
 * The card the Arcs card is following, as the transport verbs read it — or
 * null when there is no followed card, or it holds no session
 * ({@link useCardTransportFacts}).
 */
function useFollowedCardFacts(): FollowedCardFacts | null {
  return useCardTransportFacts(useFollowedCard());
}

/** What a row may ask of the section around it. */
interface ArcVerbs {
  requestDiscard: (row: ArcRow, anchor: HTMLElement | null) => void;
  /**
   * Arm the delete of a paperwork row's documents — the verb `discard` refuses
   * outright, because a branchless arc has no git state for it to end ([B05]).
   */
  requestDeleteDocuments: (
    row: DocumentArcRow,
    anchor: HTMLElement | null,
  ) => void;
  /** Send `changeset_replay`; the outcome speaks on the followed card. */
  requestReplay: (row: ArcRow, tugSessionId: string | null) => void;
  /** Why every Replay in this section is unavailable right now, or null. */
  replayDisabledReason: string | null;
}

const ArcVerbsContext = React.createContext<ArcVerbs | null>(null);

/**
 * Open an arc's room: front the card working it and reveal that card's Changes
 * shade, which is where every decision about an arc already lives ([D152]).
 * The row's activation and its Changes verb are one act, so both call this.
 *
 * The raise comes FIRST and unconditionally, exactly as a click on this
 * session's Cards row would: front the pane, promote the chain, flash the
 * header once. It is not the reveal's tail — a card whose content responder is
 * momentarily absent (mid-mount, mid-rotation) used to swallow the whole
 * gesture, which is a dead click on a control that advertised itself as a
 * door.
 */
export function openArcRoom(boundSession: string | null): void {
  if (boundSession === null) return;
  // `cardIdForSession`, which answers for the line rather than for a spawn
  // address a rotation has left behind. Read live here rather than through
  // the hook, because a press is an event and the binding may have moved
  // since render.
  const cardId = cardIdForSession(boundSession);
  if (cardId === null) return;
  // The shell raises the card and sends the reveal to its content, in
  // whichever page that card's content lives — never this card's own.
  dispatchCommand("reveal-session-changes", { cardId });
}

/**
 * The row an element sits in — the anchor every confirm hangs off: a loose
 * row's section on the Cycles & Arcs card (`.arcs-row`), a list cell where a
 * surface lists its arcs, or a cycle's entry. Never the pressed control: the
 * confirm outlives the press, and a recycled cell would strand a popover hung
 * off a control inside it.
 */
export function cellOf(element: HTMLElement | null): HTMLElement | null {
  return (
    (element?.closest('.arcs-row, .tug-list-view-cell, [data-slot="cycle-surface-asset"]') as HTMLElement | null) ?? null
  );
}

/**
 * Release the hold a card has on an arc. Unbinding names no arc: the frame
 * carries the holding session, and the server drops whatever it holds — the
 * same frame the Changes shade's lane sends for its own card.
 */
function sendUnbind(boundSession: string | null): void {
  if (boundSession === null) return;
  getConnection()?.sendControlFrame("unbind_arc", {
    tug_session_id: boundSession,
  });
}

/**
 * An arc row's verbs — the {@link ArcVerbRow} under its block, and the
 * right-click menu that is a second door onto the same housekeeping verbs
 * ([B08]), composed from the Changes shade's own {@link useArcRowMenu}.
 *
 * Both doors perform through the same callbacks, so they cannot drift. Bind's
 * refusals arrive verbatim from {@link resolveBindTarget} ([L31]); a bound row
 * offers Unbind instead, the binding verb in the word the arc's state reads
 * ([B09]).
 *
 * The press reports **nothing locally** for a bind: on success the worker's atom
 * arrives on the eyebrow, so a pending state would be reporting into a control
 * that is about to change. A server-side refusal arrives on the card-level
 * `arc-bind-error-store` surface, which outlives the row — and a replay's
 * outcome on its sibling, for the same reason.
 */
export function useArcRowVerbs(
  row: ArcRow,
  workerCardOpen: boolean,
): {
  set: ArcVerbSet;
  voice: string | null;
  onVerb: (kind: ArcSurfaceVerbKind, anchor: HTMLElement | null) => void;
  onContextMenu: (event: React.MouseEvent) => void;
  menu: React.ReactNode;
} {
  const verbs = React.useContext(ArcVerbsContext);
  const target = useBindTarget(row);
  const followedSessionId = useFollowedSessionId();
  const followed = useFollowedCardFacts();
  const entry = row.entry;
  const name = entry.display_name;
  const bound = entry.bound_session ?? null;
  const rowRef = React.useRef<HTMLElement | null>(null);
  // The bound card's join round trip, which a Join from this row rides.
  const joinVerb = useChangesetJoin(sessionEntryKey(bound ?? ""));

  const bind = (): void => {
    if (target.tugSessionId === null) return;
    // The same frame the Changes shade's lane sends, so there is one binding
    // path. `bind_arc_ok` stays the only mover of `cardSessionBindingStore`:
    // a refused bind leaves the card bound to whatever it was.
    getConnection()?.sendControlFrame("bind_arc", {
      tug_session_id: target.tugSessionId,
      project_dir: row.projectDir,
      arc: name,
    });
  };
  const unbind = (): void => sendUnbind(bound);
  const bindingRefusal = bound !== null ? null : target.reason;
  const replayRefusal = verbs?.replayDisabledReason ?? null;
  // The outcome reports on the followed card — the same card a Bind from this
  // row aims at, so the section's verbs answer in one place rather than
  // sending the reader hunting.
  const replay = (): void => verbs?.requestReplay(row, followedSessionId);

  const rowMenu = useArcRowMenu({
    binding: {
      bound: bound !== null,
      disabledReason: bindingRefusal,
      perform: bound !== null ? unbind : bind,
    },
    discard:
      verbs === null
        ? null
        : {
            disabledReason: null,
            // The menu unmounts on selection, so the anchor is the row's cell.
            perform: () => verbs.requestDiscard(row, cellOf(rowRef.current)),
          },
    replay:
      verbs === null
        ? null
        : {
            label: `Replay onto ${entry.base}`,
            disabledReason: replayRefusal ?? replayDisabledReason(entry),
            perform: replay,
          },
  });

  const set = arcVerbs({
    surface: "arcs",
    arc: name,
    projectDir: row.projectDir,
    run: entry.arc ?? null,
    documents: entry.documents,
    boundSession: bound,
    boundCardOpen: workerCardOpen,
    stage: entry.stage,
    restamp: entry.restamp ?? null,
    draft: entry.draft?.message ?? null,
    joinGate: {
      state: entry.join ?? null,
      holderBusy: entry.holders_busy === true,
      // The bound card's turn is not visible from here; its holder's busy
      // bit, which a turn sets, is.
      turnInProgress: false,
      pending: joinVerb.phase === "pending",
    },
    branch: arcBranchFacts(entry),
    followed,
    reach: {
      binding: { bound: bound !== null, refusal: bindingRefusal },
      replay: verbs === null ? null : { refusal: replayRefusal },
      discard: verbs === null ? null : { refusal: null },
    },
  });

  const onVerb = (kind: ArcSurfaceVerbKind, anchor: HTMLElement | null): void => {
    switch (kind) {
      case "changes":
        openArcRoom(bound);
        return;
      case "bind":
        bind();
        return;
      case "unbind":
        unbind();
        return;
      case "replay":
        replay();
        return;
      case "discard":
        verbs?.requestDiscard(row, cellOf(anchor));
        return;
      case "join":
        // Offered unrefused only with a bound card open and a draft to land
        // ([B05]); the guard restates that for the type.
        if (bound !== null && entry.draft !== undefined) {
          pressArcJoin({
            workspaceKey: row.workspaceKey,
            arc: name,
            boundSession: bound,
            message: entry.draft.message,
            voice: followed?.tugSessionId ?? bound,
          });
        }
        return;
      default:
        // Diff is the lane's view, never offered here.
        return;
    }
  };

  const onContextMenu = (event: React.MouseEvent): void => {
    if (rowMenu.menu === null) return;
    event.preventDefault();
    event.stopPropagation();
    rowRef.current = event.currentTarget as HTMLElement;
    rowMenu.openMenuAt(event.clientX, event.clientY);
  };

  return {
    set,
    // The bulletin a refused transport press speaks on — the followed card,
    // or the card working the arc when this card follows none.
    voice: followed?.tugSessionId ?? bound,
    onVerb,
    onContextMenu,
    menu:
      rowMenu.menu === null ? null : (
        <span
          className="arcs-verbs"
          data-slot="arcs-verbs"
          aria-label={`Actions for arc ${name}`}
        >
          {rowMenu.menu}
        </span>
      ),
  };
}

/**
 * A plan row's verb row: the transport, Changes, Unbind on a bound row, and
 * Discard — the documents' delete ([B07]).
 *
 * Discard arms the card's one {@link TugConfirmPopover} rather than acting: the
 * delete removes the working documents, and `.tug/` is excluded from git, so
 * the archive the engine copies them into first is the only way back to them.
 * A branchless arc offers no Bind: Start is what seats it on a card.
 */
export function PlanVerbRow({
  row,
  inCycle = false,
}: {
  row: DocumentArcRow;
  /** Under a cycle's open entry: larger, and only the next step worded. */
  inCycle?: boolean;
}): React.ReactElement {
  const verbs = React.useContext(ArcVerbsContext);
  const followed = useFollowedCardFacts();
  const entry = row.entry;
  const bound = entry.bound_session ?? null;
  const workerCardOpen = useWorkerCard(entry) !== null;
  const set = arcVerbs({
    surface: "arcs",
    arc: entry.display_name,
    projectDir: row.projectDir,
    run: entry.arc ?? null,
    documents: entry.documents,
    boundSession: bound,
    boundCardOpen: workerCardOpen,
    stage: undefined,
    draft: null,
    joinGate: NO_JOIN_GATE,
    branch: null,
    followed,
    reach: {
      binding: bound === null ? null : { bound: true, refusal: null },
      replay: null,
      discard: verbs === null ? null : { refusal: null },
    },
  });
  const onVerb = (kind: ArcSurfaceVerbKind, anchor: HTMLElement | null): void => {
    switch (kind) {
      case "changes":
        openArcRoom(bound);
        return;
      case "unbind":
        sendUnbind(bound);
        return;
      case "discard":
        verbs?.requestDeleteDocuments(row, cellOf(anchor));
        return;
      default:
        return;
    }
  };
  return (
    <span className="arcs-verb-row">
      <ArcVerbRow
        arc={entry.display_name}
        verbs={set}
        voice={followed?.tugSessionId ?? bound}
        onVerb={onVerb}
        labels={inCycle ? "lead-only" : "on-hover"}
        leadAt={inCycle ? "end" : "start"}
        size={inCycle ? "xs" : "2xs"}
      />
    </span>
  );
}

// ---------------------------------------------------------------------------
// The block
// ---------------------------------------------------------------------------

/**
 * What an arc's JOIN is doing, in the one shared sentence — the same
 * derivation the shade and the composer call. A hook of the row rather than
 * of a child because the row needs the reading to decide its own shape, and
 * per row so a beat of one arc's join re-renders that row and no other.
 */
export function useArcJoinReading(row: ArcRow): ReturnType<typeof arcJoinRegister> {
  const entry = row.entry;
  const landBeat = useChangesetJoinLand(row.workspaceKey, entry.display_name);
  return arcJoinRegister({
    arc: entry.display_name,
    base: entry.base ?? "main",
    stage: entry.stage,
    join: entry.join,
    holdersBusy: entry.holders_busy === true,
    landBeat,
    // The Arcs card is the one surface that renders arcs nobody is holding,
    // so it is the one that has to hand the register that fact ([D147]).
    bound: entry.bound_session !== undefined,
    ...staleAuditFacts(entry),
    // A live wheel outranks the offer: the section shows the stage that is
    // running rather than a readiness the audit has not signed off on.
    run: entry.arc ?? null,
    // …and whether that wheel's walk is over, which is what tells a stop
    // mid-walk from a stop at the seam before the audit.
    runComplete: entry.run_complete === true,
  });
}

// ---------------------------------------------------------------------------
// A cycle entry's verbs
// ---------------------------------------------------------------------------

/**
 * An entry whose arc is live: the verbs, the join register, what the wheel
 * waits on and the right-click menu the arc has as a loose row. The same
 * hooks and the same components, so the two rows cannot disagree.
 */
function LiveEntryVerbs({ arc }: { arc: ArcRow }): React.ReactElement {
  const activatable = useWorkerCard(arc.entry) !== null;
  const verbs = useArcRowVerbs(arc, activatable);
  const register = useArcJoinReading(arc);
  const waiting = arcRowWaiting(arc.entry.arc);
  return (
    <span
      className="arc-cycle-verbs"
      data-slot="arc-cycle-verbs"
      data-arc={arc.entry.display_name}
      onContextMenu={verbs.onContextMenu}
    >
      <span className="arcs-verb-row">
        <ArcVerbRow
          arc={arc.entry.display_name}
          verbs={verbs.set}
          voice={verbs.voice}
          onVerb={verbs.onVerb}
          labels="lead-only"
          leadAt="end"
          size="xs"
        />
      </span>
      {verbs.menu}
      <span className="arcs-register">
        <ArcJoinRegisterView register={register} altitude="section" />
      </span>
      {waiting !== null ? (
        <span className="arc-cycle-verbs-waiting" data-slot="arcs-row-waiting">
          {waiting}
        </span>
      ) : null}
    </span>
  );
}

/**
 * An open cycle entry's verbs, in the shape its arc calls for: a live arc's,
 * the paperwork's while the arc is documents and no branch, or nothing.
 *
 * What a cycle host hands `CycleSurface` as its `verbs` part, from the rows
 * `cycleEntryRows` finds for the entry's owner key.
 */
export function CycleEntryVerbs({
  arc,
  plan,
}: {
  arc: ArcRow | null;
  plan: DocumentArcRow | null;
}): React.ReactElement | null {
  if (arc !== null) return <LiveEntryVerbs arc={arc} />;
  if (plan !== null) {
    return (
      <span className="arc-cycle-verbs" data-slot="arc-cycle-verbs" data-arc={plan.entry.display_name}>
        <PlanVerbRow row={plan} inCycle />
      </span>
    );
  }
  return null;
}

// ---------------------------------------------------------------------------
// The host
// ---------------------------------------------------------------------------

/**
 * What the rows inside it may ask for: the one armed confirm, anchored to
 * whichever row armed it, and the replay round trip.
 *
 * `verbKey` names the host's verb round trips. One discard and one replay at
 * a time is the right number for a host, and the state lives in a module
 * store that outlives it.
 */
export function ArcVerbsHost({
  verbKey,
  children,
}: {
  verbKey: string;
  children: React.ReactNode;
}): React.ReactElement {
  const discardVerb = useChangesetDiscard(verbKey);
  // And one documents-delete, for the reason the discard has one.
  const deleteVerb = useChangesetDeleteDocuments(verbKey);
  // One replay round trip for the host, for the reason the discard has one:
  // the state is a slot per key, and a second press would render the first's
  // phase.
  const replayVerb = useChangesetReplay(verbKey);
  // Which row armed the one confirm, which act it armed, and the element the
  // popover hangs off. View scope ([L24]): a half-armed confirm is not worth
  // remembering, and closing the host forgets it.
  //
  // One slot for two acts rather than two slots, because there is one popover
  // and a second armed confirm would have nowhere to draw. The kind rides the
  // slot so the message, the label and the frame all read the same press: a
  // discard ends an arc's git state, a delete destroys a brief, and nothing
  // here may ever confuse the two.
  const [pendingConfirm, setPendingConfirm] = useState<
    | { kind: "discard"; row: ArcRow; anchor: HTMLElement | null }
    | { kind: "delete"; row: DocumentArcRow; anchor: HTMLElement | null }
    | null
  >(null);
  const verbs = useMemo<ArcVerbs>(
    () => ({
      requestDiscard: (row, anchor) => setPendingConfirm({ kind: "discard", row, anchor }),
      requestDeleteDocuments: (row, anchor) => setPendingConfirm({ kind: "delete", row, anchor }),
      // No confirm: a replay destroys nothing, and its every refusal path
      // leaves the repository exactly as it found it. What it needs instead is
      // a voice, which is the session id: the outcome posts on that card's
      // pane bulletin, and nothing else on any surface reports a replay at
      // all. The followed card is the first choice; a host that follows
      // nothing falls back to the session working the arc, which is the other
      // card this outcome is about.
      requestReplay: (row, tugSessionId) => {
        const voice = tugSessionId ?? row.entry.bound_session ?? null;
        replayVerb.replay(row.workspaceKey, row.entry.display_name, voice ?? undefined);
      },
      replayDisabledReason: replayVerb.phase === "pending" ? "A replay is in flight" : null,
    }),
    [replayVerb],
  );
  // What the armed confirm says: the sentence every surface's Discard shares.
  const confirm = pendingConfirm === null ? null : discardConfirm(pendingConfirm.kind === "delete");
  return (
    <ArcVerbsContext value={verbs}>
      {children}
      {/* One controlled confirm for the whole host, anchored to whichever row
          armed it. `confirm={{ role: "danger" }}` puts default focus on
          Cancel, so a reflexive Return can never destroy an arc or a brief. */}
      <TugConfirmPopover
        open={pendingConfirm !== null}
        anchorEl={pendingConfirm?.anchor ?? null}
        message={confirm?.message ?? ""}
        confirmLabel={confirm?.confirmLabel ?? "Discard"}
        confirm={{ role: "danger" }}
        side="top"
        onConfirm={() => {
          const armed = pendingConfirm;
          setPendingConfirm(null);
          if (armed === null) return;
          if (armed.kind === "discard") {
            discardVerb.discard(armed.row.projectDir, armed.row.entry.display_name);
          } else {
            deleteVerb.deleteDocuments(armed.row.projectDir, armed.row.entry.display_name);
          }
        }}
        onCancel={() => setPendingConfirm(null)}
      />
    </ArcVerbsContext>
  );
}
