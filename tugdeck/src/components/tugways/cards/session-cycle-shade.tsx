/**
 * SessionCycleShade — what the Session card's shade shows of a cycle.
 *
 * It is `CycleSurface`, the one drawing of a cycle, fed the one reading of
 * it: `readCycle` over the cycle on the wire, the frame's arc rows and this
 * card's session. The header, the map, the rows and the footer are the
 * surface's, and so is which rows are open. What the shade adds is what a
 * shade is:
 *
 *   - it lowers: the header's chevron calls the host's `onLower`, and sits on
 *     the focus seat the shade's frame keeps for it, since this form has no
 *     Done for the key view to land on;
 *   - it holds a height: the surface fills it and its list is the one
 *     scroller. A press never moves the map for a beat; then the shade makes
 *     one movement to the height that shows what the press opened, and a
 *     change of view waits out the same beat, so the new rows and the new
 *     height arrive together (the shade's `ArcShadeAdjustContext`);
 *   - it holds this session's arc: that entry's open row is the arc's own
 *     live body, its reading, its ledger and its verbs, so nothing about
 *     stopping or landing an arc is lost by drawing it as an entry.
 *
 * Every other running entry's open row has the verbs its arc has on the
 * Cycles & Arcs card (`CycleEntryVerbs`), aimed at this card: a Bind binds
 * the arc here, and an outcome speaks on this card's bulletin.
 *
 * The view (All, Pending, Active) is this card's, kept under its id, and
 * starts at Active. The keeper's changes someone has opened are the cycle's,
 * shared with every surface that draws it. Start leaves the ready entry's arc
 * command in this card's prompt, unsent. A host that shows another cycle
 * remounts this component by key, which clears the open rows.
 *
 * Laws: [L02] the frame's arc rows and the line store enter through
 *       `useSyncExternalStore`, [L06] nothing here paints: the surface's
 *       `data-*` do, [L11] the chevron emits and the host owns the shade's
 *       state, [L16] no colour of its own, [L19] component authoring guide,
 *       [L24] the view and the seen changes are
 *       local data kept in tugbank, since the rows the surface shows read them
 *
 * @module components/tugways/cards/session-cycle-shade
 */

import "./session-cycle-shade.css";

import React, { useCallback, useContext, useId, useMemo, useRef } from "react";

import { ArcVerbsHost, CycleEntryVerbs } from "@/components/arcs/arc-row-verbs";
import { cycleEntryRows } from "@/components/arcs/arcs-projection";
import { cycleArcLookup, readCycle, type CycleReadEntry } from "@/components/tugways/cycle-surface/cycle-read";
import { CycleSurface } from "@/components/tugways/cycle-surface/cycle-surface";
import { CYCLE_ITSELF, sendCycleDrop, sendCycleDropAll, sendCycleShelve, sendCycleUnshelve, useCycleDropRefusal } from "@/lib/cycle-drop";
import { TugPushButton } from "@/components/tugways/tug-push-button";
import { cycleLandedText } from "./session-cycle-shade-model";
import { sendCycleProposal, type CycleProposalAnswer } from "@/lib/cycle-proposal";
import type { CycleView } from "@/components/tugways/cycle-surface/cycle-surface-view";
import { FollowedCardContext } from "@/components/tugways/followed-card";
import { useResponderForm } from "@/components/tugways/use-responder-form";
import { ARC_COMMAND, arcCommandArgs, entryStatedArc } from "@/lib/arc-statement";
import { CardIdContext } from "@/lib/card-id-context";
import { useChangesetAll } from "@/lib/changeset-all-store";
import type { CycleWire } from "@/lib/changeset-types";
import { markCycleSeen, useCycleSeen } from "@/lib/cycle-seen-store";
import { useCycleView, writeCycleView } from "@/lib/cycle-view-pref";
import { useSyncExternalStore } from "@/lib/gesture-scope";
import { seedCommandInCard } from "@/components/tugways/seed-command-in-card";
import { sessionLineStore } from "@/lib/session-line-store";
import { openCitedSession } from "@/lib/session-open";

import { ArcShadeAdjustContext, ArcShadeLowerContext } from "./session-arc-shade";

/**
 * The session's cycle while it is shelved: its header alone. The cycle's
 * name, marked Shelved, how much has landed, and Unshelve; no map and no
 * rows, since a shelved cycle is out of view. The press is a control action
 * on the cycle, and the record's change comes back on the cycle feed, when
 * the shade draws the cycle whole again.
 */
export function SessionShelvedCycle({ cycle }: { cycle: CycleWire }): React.ReactElement {
  const refusal = useCycleDropRefusal(cycle.id, CYCLE_ITSELF);
  const unshelve = useCallback(() => sendCycleUnshelve(cycle.project_dir, cycle.id), [cycle.project_dir, cycle.id]);
  return (
    <div className="session-cycle-shelved" data-slot="session-cycle-shelved" data-cycle={cycle.id}>
      <div className="session-cycle-shelved-line">
        <span className="session-cycle-shelved-name" data-slot="session-cycle-shelved-name">{cycle.name}</span>
        <span className="session-cycle-shelved-mark" data-slot="session-cycle-shelved-mark">Shelved</span>
      </div>
      <div className="session-cycle-shelved-line">
        <span className="session-cycle-shelved-landed" data-slot="session-cycle-shelved-landed">
          {cycleLandedText(cycle.landed, cycle.entries.length)}
        </span>
        <span className="session-cycle-shelved-spacer" />
        <TugPushButton size="xs" subtype="text" emphasis="outlined" onClick={unshelve}>
          Unshelve
        </TugPushButton>
      </div>
      {refusal !== null ? (
        <span className="session-cycle-shelved-refused" data-slot="session-cycle-shelved-refused" role="status">
          {refusal}
        </span>
      ) : null}
    </div>
  );
}

export interface SessionCycleShadeProps {
  /** The cycle shown: one entry or more. */
  cycle: CycleWire;
  /** The card's session segment, or null while it has none. */
  sessionId: string | null;
  /** The owner key of the arc this session is bound to, or null. */
  boundOwnerId: string | null;
  /** Lower the shade: the header's control. */
  onLower: () => void;
  /**
   * The live body of the arc this session is bound to: its reading, its
   * ledger and its verbs. Drawn under that arc's open entry in place of the
   * entry's plain steps, so the entry that is this session's work is also
   * where it is stopped and landed.
   */
  hereBody?: React.ReactNode;
}

export function SessionCycleShade({
  cycle,
  sessionId,
  boundOwnerId,
  onLower,
  hereBody,
}: SessionCycleShadeProps): React.ReactElement {
  const aggregate = useChangesetAll();
  // Here and elsewhere are read through the session's line, which moves on
  // its own beat.
  const lines = useSyncExternalStore(sessionLineStore.subscribe, sessionLineStore.getVersion);
  const lookup = useMemo(() => cycleArcLookup(aggregate), [aggregate]);
  const read = useMemo(
    () =>
      readCycle(cycle, {
        session: sessionId,
        ...(boundOwnerId !== null ? { boundOwnerId } : {}),
        lookup,
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `lines` is the invalidation key: here and elsewhere are read from the line store
    [cycle, sessionId, boundOwnerId, lookup, lines],
  );

  // The frame's focus seat for the lowering control: the key view lands here
  // when the shade rises.
  const lowerSeat = useContext(ArcShadeLowerContext);

  // Which rows the surface shows. It is this card's own, kept under its id,
  // and outlasts the cycle drawn.
  const cardId = useContext(CardIdContext);
  const viewKey = cardId ?? sessionId ?? "";
  const view = useCycleView(viewKey);
  const viewId = useId();
  // A change of view waits out the shade's beat, so the view's rows and the
  // shade's height reach the screen in one frame.
  const adjust = useContext(ArcShadeAdjustContext);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const setView = useCallback(
    (v: CycleView) => {
      const change = (): void => writeCycleView(viewKey, v);
      if (adjust === null) change();
      else adjust.hold(rootRef.current?.querySelector<HTMLElement>('[data-slot="cycle-surface"]') ?? null, change);
    },
    [adjust, viewKey],
  );
  const { ResponderScope, responderRef } = useResponderForm({
    selectValue: { [viewId]: (value: string) => setView(value as CycleView) },
  });
  const showAll = useCallback(() => setView("all"), [setView]);
  const bindRoot = useCallback(
    (el: HTMLDivElement | null) => {
      rootRef.current = el;
      (responderRef as (el: HTMLDivElement | null) => void)(el);
    },
    [responderRef],
  );

  // The keeper's changes someone has opened. They are the cycle's, shared
  // with every surface that draws it.
  const seen = useCycleSeen(cycle.id);
  const markSeen = useCallback((ids: readonly string[]) => markCycleSeen(cycle.id, ids), [cycle.id]);

  // Start leaves the ready entry's arc command in this card's prompt, unsent.
  const start = useCallback(
    (entry: CycleReadEntry) => {
      if (cardId !== null) seedCommandInCard(cardId, ARC_COMMAND, arcCommandArgs(entryStatedArc(entry)));
    },
    [cardId],
  );

  const body = useCallback(
    (entry: CycleReadEntry): React.ReactNode =>
      entry.where === "here" && hereBody !== undefined ? (
        <div className="session-cycle-shade-here" data-slot="session-cycle-shade-here">
          {hereBody}
        </div>
      ) : null,
    [hereBody],
  );

  // Every other running entry's verbs, from the row behind its owner key.
  // The card they aim at is this one.
  const rows = useMemo(() => cycleEntryRows(aggregate), [aggregate]);
  const verbsOf = useCallback(
    (entry: CycleReadEntry): React.ReactNode => {
      const owner = entry.ownerId;
      if (owner === undefined) return null;
      const arc = rows.arcs.get(owner) ?? null;
      const plan = rows.plans.get(owner) ?? null;
      return arc !== null || plan !== null ? <CycleEntryVerbs arc={arc} plan={plan} /> : null;
    },
    [rows],
  );

  // An answer to a proposal is a control action on this cycle. It fills no
  // prompt, and the record's change comes back on the cycle feed.
  const answer = useCallback(
    (letter: string, how: CycleProposalAnswer) => sendCycleProposal(cycle.project_dir, cycle.id, letter, how),
    [cycle.project_dir, cycle.id],
  );
  // So is a drop: one item of this cycle, settled as work that will not run.
  const drop = useCallback(
    (item: string) => sendCycleDrop(cycle.project_dir, cycle.id, item),
    [cycle.project_dir, cycle.id],
  );
  // And a drop of all of it: everything of this cycle that has not started.
  const dropAll = useCallback(() => sendCycleDropAll(cycle.project_dir, cycle.id), [cycle.project_dir, cycle.id]);
  // And a shelve: the cycle out of view, with nothing dropped.
  const shelve = useCallback(() => sendCycleShelve(cycle.project_dir, cycle.id), [cycle.project_dir, cycle.id]);

  return (
    <FollowedCardContext value={cardId}>
    <ArcVerbsHost verbKey={`cycle-shade:${cardId ?? sessionId ?? ""}`}>
    <ResponderScope>
      <div
        className="session-cycle-shade"
        data-slot="session-cycle-shade"
        data-cycle={cycle.id}
        ref={bindRoot}
      >
        <CycleSurface
          read={read}
          host="shade"
          view={view}
          viewId={viewId}
          onAll={showAll}
          seen={seen}
          onSeen={markSeen}
          verbs={verbsOf}
          body={body}
          onLower={onLower}
          lowerFocus={lowerSeat}
          onOpenSession={openCitedSession}
          onProposal={answer}
          onDrop={drop}
          onDropAll={dropAll}
          onShelve={shelve}
          {...(cardId !== null ? { onStart: start } : {})}
          {...(adjust !== null ? { adjust } : {})}
        />
      </div>
    </ResponderScope>
    </ArcVerbsHost>
    </FollowedCardContext>
  );
}
