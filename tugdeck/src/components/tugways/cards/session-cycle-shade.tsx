/**
 * SessionCycleShade — what the Session card's shade shows of a cycle.
 *
 * It is `CycleSurface`, the one drawing of a cycle, fed the one reading of
 * it: `readCycle` over the cycle on the wire, the frame's arc rows and this
 * card's session. The header, the map and the one arc line under it are the
 * surface's, and so is which arc is on the line. What the shade adds is what
 * a shade is:
 *
 *   - it lowers: the header's chevron calls the host's `onLower`, and sits on
 *     the focus seat the shade's frame keeps for it, since this form has no
 *     Done for the key view to land on;
 *   - it holds a height: the surface fills it and the line under the map is
 *     the one scroller. A press never moves the map for a beat; then the
 *     shade makes one movement to the height that shows what the press
 *     opened (the shade's `ArcShadeAdjustContext`);
 *   - it holds this session's arc: that arc's line opens to the arc's own
 *     live ledger, its re-audit and its steps, and its foot carries the
 *     arc's own verbs, so nothing about stopping, joining or landing an arc
 *     is lost by drawing it as a line. The line draws the arc's title and
 *     track, so the live body draws neither.
 *
 * Every other running entry's opened line has the verbs its arc has on the
 * Cycles & Arcs card (`CycleEntryVerbs`), aimed at this card: a Bind binds
 * the arc here, and an outcome speaks on this card's bulletin.
 *
 * The keeper's changes someone has opened are the cycle's, shared with every
 * surface that draws it. Start leaves the ready entry's arc command in this
 * card's prompt, unsent. A host that shows another cycle remounts this
 * component by key, which returns the line to the arc in hand.
 *
 * Laws: [L02] the frame's arc rows and the line store enter through
 *       `useSyncExternalStore`, [L06] nothing here paints: the surface's
 *       `data-*` do, [L11] the chevron emits and the host owns the shade's
 *       state, [L16] no colour of its own, [L19] component authoring guide,
 *       [L24] the seen changes are local data kept in tugbank, since the
 *       dots the surface shows read them
 *
 * @module components/tugways/cards/session-cycle-shade
 */

import "./session-cycle-shade.css";

import React, { useCallback, useContext, useMemo } from "react";
import { TugBadge } from "../tug-badge";

import { ArcVerbsHost } from "@/components/arcs/arc-row-verbs";
import { cycleEntryRows } from "@/components/arcs/arcs-projection";
import { dispatchCommand } from "@/command-dispatch";
import { TUG_ACTIONS } from "@/components/tugways/action-vocabulary";
import { cycleActs, useCycleEntryVerbs } from "@/components/arcs/cycle-hosting";
import { cycleArcLookup, readCycle, type CycleReadEntry } from "@/components/tugways/cycle-surface/cycle-read";
import { CycleSurface } from "@/components/tugways/cycle-surface/cycle-surface";
import { CYCLE_ITSELF, sendCycleUnshelve, useCycleDropRefusal } from "@/lib/cycle-drop";
import { TugPushButton } from "@/components/tugways/tug-push-button";
import { cycleCountText, cycleWireCounts } from "./session-cycle-shade-model";
import { FollowedCardContext } from "@/components/tugways/followed-card";
import { cycleStartCommand, cycleStartsIn } from "@/components/tugways/cycle-surface/cycle-lines";
import { CardIdContext } from "@/lib/card-id-context";
import { cardSessionBindingStore } from "@/lib/card-session-binding-store";
import { useChangesetAll } from "@/lib/changeset-all-store";
import type { CycleWire } from "@/lib/changeset-types";
import { markCycleSeen, useCycleSeen } from "@/lib/cycle-seen-store";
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
        <span className="session-cycle-shelved-mark">
          <TugBadge emphasis="outlined" role="inherit" size="xs" data-slot="session-cycle-shelved-mark">
            Shelved
          </TugBadge>
        </span>
      </div>
      <div className="session-cycle-shelved-line">
        <span className="session-cycle-shelved-landed" data-slot="session-cycle-shelved-landed">
          {cycleCountText(cycleWireCounts(cycle))}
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
   * The live ledger of the arc this session is bound to: its re-audit and
   * its steps. Drawn under that arc's opened line in place of the entry's
   * plain steps.
   */
  hereBody?: React.ReactNode;
  /**
   * The verbs of the arc this session is bound to, as this card performs
   * them. Placed in that arc's foot in place of the verbs another card would
   * have for it, so the line that is this session's work is also where it is
   * stopped, joined and landed.
   */
  hereVerbs?: React.ReactNode;
}

export function SessionCycleShade({
  cycle,
  sessionId,
  boundOwnerId,
  onLower,
  hereBody,
  hereVerbs,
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

  const cardId = useContext(CardIdContext);
  // A press waits out the shade's beat, so what it opens and the shade's
  // height reach the screen in one frame.
  const adjust = useContext(ArcShadeAdjustContext);

  // The keeper's changes someone has opened. They are the cycle's, shared
  // with every surface that draws it.
  const seen = useCycleSeen(cycle.id);
  const markSeen = useCallback((ids: readonly string[]) => markCycleSeen(cycle.id, ids), [cycle.id]);

  // Start leaves the ready entry's arc command in this card's prompt, unsent.
  // An entry of another project than this card's cannot run here, so it opens
  // a new Session card on its own, with the command in that prompt.
  const start = useCallback(
    (entry: CycleReadEntry) => {
      if (cardId === null) return;
      const command = cycleStartCommand(read, entry);
      if (cycleStartsIn(read, entry, cardSessionBindingStore.getBinding(cardId)?.projectDir)) {
        seedCommandInCard(cardId, command.name, command.args);
      } else {
        dispatchCommand(TUG_ACTIONS.OPEN_IN_NEW_SESSION, { ...command, originCardId: cardId });
      }
    },
    [cardId, read],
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
  // The card they aim at is this one. This session's own arc has the verbs
  // this card performs.
  const rows = useMemo(() => cycleEntryRows(aggregate), [aggregate]);
  const entryVerbs = useCycleEntryVerbs(rows);
  const verbsOf = useCallback(
    (entry: CycleReadEntry): React.ReactNode =>
      entry.where === "here" && hereVerbs !== undefined ? hereVerbs : entryVerbs(entry),
    [entryVerbs, hereVerbs],
  );

  // An answer to a proposal, a drop and a shelve are control actions on this
  // cycle. None fills a prompt, and the record's change comes back on the
  // cycle feed. The shade takes no Move To Completed: the card files a cycle.
  const acts = useMemo(() => cycleActs(cycle.project_dir, cycle.id), [cycle.project_dir, cycle.id]);

  return (
    <FollowedCardContext value={cardId}>
    <ArcVerbsHost verbKey={`cycle-shade:${cardId ?? sessionId ?? ""}`}>
      <div className="session-cycle-shade" data-slot="session-cycle-shade" data-cycle={cycle.id}>
        <CycleSurface
          read={read}
          host="shade"
          seen={seen}
          onSeen={markSeen}
          verbs={verbsOf}
          body={body}
          onLower={onLower}
          lowerFocus={lowerSeat}
          onOpenSession={openCitedSession}
          onProposal={acts.onProposal}
          onDrop={acts.onDrop}
          onDropAll={acts.onDropAll}
          onShelve={acts.onShelve}
          {...(cardId !== null ? { onStart: start } : {})}
          {...(adjust !== null ? { adjust } : {})}
        />
      </div>
    </ArcVerbsHost>
    </FollowedCardContext>
  );
}
