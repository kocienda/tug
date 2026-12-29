/**
 * cards-session-cell.tsx — the session *monitor* row, as it appears for a
 * single-card session pane in the Cards card:
 *
 *   [dot] <session name>                        <slot layout>
 *   ^<arc> ⚒ 7/12                                 <activity sparkline>
 *     — or: 14 turns, 6.8 MB. Last updated: …     <activity sparkline>
 *   <description>
 *
 * The title is the name and the slots, and nothing else. The arc — its
 * `^<arc>` run and its lifecycle mark — stands on a line of its own
 * under it, and a session on no arc says its standing facts there instead, so
 * every row carries the line and binding an arc never changes a row's height
 * ([D141] as amended). The tape rides that line's trailing end.
 *
 * There is no activity line. At rest it said only `Ready.` or `Done.`, which
 * the dot already says, and during a turn the description's top rung is the
 * Observer's current line — so the one sentence under the standing line is
 * the session's moving sentence whenever it has one, and the row is three
 * lines tall in every state. The description runs the row's whole width, to
 * {@link CARDS_SESSION_ROW_PROSE_LINES} line(s).
 *
 * All of it is `SessionIdentityRow`'s and `TugSessionRow`'s own doing, asked
 * for by `standingLine`, `activityLine` and `proseLines`, so the row here has
 * nothing arc-shaped to assemble.
 *
 * The middle line is the agent's rolling description of the session, with the
 * session's creation date standing in until one is written — so the row is the
 * same height whatever the session is doing, and a deck with no model sees a row
 * that says something true rather than one that collapses. The standing-goal
 * level that used to sit here is gone: the description already says what the
 * session is for, and a goal beside it read as an echo.
 *
 * The name is the session identity's Line tier, resolved through
 * `useSessionIdentity` like every other identity surface. The row itself is
 * `TugSessionRow`, the shape the masthead and the new-session picker also wear:
 * how it divides a rail's width between the dot, the title, the slots, and the
 * activity with its tape is that component's decision, so what the gallery
 * approves is what the Cards card wears, by construction rather than by two files
 * agreeing.
 *
 * The row carries `data-session-id` (which session this is) alongside the
 * uniform `data-cards-row-id` every pane row wears (the reorder's handle).
 *
 * Laws: [L02] every store enters React through `useSyncExternalStore`; [L06]
 * appearance (dot, sparkline) is CSS on engine attributes, never React state.
 *
 * @module components/cards/cards-session-cell
 */

import React from "react";
import { useSyncExternalStore } from "@/lib/gesture-scope";

import { CardsRowSlot } from "./cards-row-slot";
import { CardsSlotBadge } from "./cards-slot-badge";
import { CARDS_PANE_ROW_INDENT, cardsIndentStyle, groupRunKey } from "./cards-groups";
import { SessionIdentityRow } from "@/components/tugways/cards/session-identity-row";
import { AnnotationScope } from "@/components/tugways/annotation-scope";
import {
  NO_SLASH_COMMANDS,
  useAnnotationContextFor,
} from "@/components/tugways/use-annotation-context";
import {
  cardSessionBindingStore,
  useLedgerSegmentForCard,
} from "@/lib/card-session-binding-store";
import {
  TUG_SESSION_ROW_INDICATOR_SIZE,
  TugSessionRow,
} from "@/components/tugways/tug-session-row";
import { TugCallsign } from "@/components/tugways/tug-callsign";
import { TugProgressIndicator } from "@/components/tugways/tug-progress-indicator";
import { SessionActivitySparkline } from "@/components/tugways/cards/session-activity-sparkline";
import { renderFilterHighlight } from "@/components/tugways/filter-highlight";
import { useSeedPath } from "@/components/tugways/cards/session-picker-seed";
import { projectLeafName } from "@/lib/session-identity";
import { joinSessionPair } from "@/lib/session-atom-shape";
import type { Callsign } from "@/lib/callsign";

/** A card with no session has neither an emblem nor a lane. */
const NO_CALLSIGN: Callsign = { emblem: null, tint: null, lane: null, cycleId: null };

/**
 * How many lines the description may wrap to on a Workspaces row before it
 * elides. One: the row's height is spent on the name and the standing line,
 * and the rail is read by scanning. TUNE HERE.
 */
export const CARDS_SESSION_ROW_PROSE_LINES = 1;

export interface CardsSessionRowProps {
  cardId: string;
  tugSessionId: string;
  projectDir: string;
  /** The pane-row identity the reorder matches on. */
  orderKey: string;
  filterQuery: string;
  onRowPointerDown: (orderKey: string, event: React.PointerEvent) => void;
  /** This row's card is in the layout selection. */
  selected: boolean;
  /** The workspace holding this row, and whether it is the one on screen —
   *  the workspace run's block key and the where-you-are mark ([P09], [P10]). */
  spaceId: string;
  spaceActive: boolean;
  /** Where the row lives, drawn before the slots — the Activity view's
   *  workspace chip, which no header above the row says for it. */
  place?: React.ReactNode;
}

/** One monitor row: the shared `SessionIdentityRow`, at the Cards card's settings.
 *  Every decision about what the row SAYS — the description ladder, the
 *  activity ladder, the beat grammar — and about how it PACKS belongs to that
 *  component, so what ships here is what the gallery approved. What is left
 *  here is what is genuinely the Cards card's: the slot picker, the reorder handle,
 *  and the filter query. The `TugListView` cell wrapper still owns cursor /
 *  selection / click. */
export function CardsSessionRow({
  cardId,
  tugSessionId,
  projectDir,
  orderKey,
  filterQuery,
  onRowPointerDown,
  selected,
  spaceId,
  spaceActive,
  place,
}: CardsSessionRowProps): React.ReactElement {
  // The binding's workspace key — the row already holds the project directory,
  // and the key is what scopes the file index the annotator's path resolver
  // consults. Read here rather than threaded as a prop: the cell is the one
  // that needs it, and its `cardId` is the whole address.
  const workspaceKey = useSyncExternalStore(
    cardSessionBindingStore.subscribe,
    React.useCallback(
      () => cardSessionBindingStore.getBinding(cardId)?.workspaceKey ?? "",
      [cardId],
    ),
  );
  // The row's facts — turn count, last prompt, last-used time — come from the
  // segment the card is seated on, which a rewind fork moves off the address.
  // The address still names the session everywhere else on the row.
  const ledgerSessionId = useLedgerSegmentForCard(cardId, tugSessionId);
  // The description line is prose about the session, and it names files. Same
  // terms as the masthead's ([B02]): the row's own project is both the file
  // index's root and the root a relative path in the prose is counted from,
  // and there is no command catalog behind a monitor rail. The clicks are the
  // card's, mounted once at its content root ([B05]).
  const annotation = useAnnotationContextFor({
    projectDir: projectDir.length > 0 ? projectDir : null,
    workspaceKey: workspaceKey.length > 0 ? workspaceKey : null,
    sessionId: tugSessionId,
    cwd: projectDir.length > 0 ? projectDir : null,
    isKnownSlashCommand: NO_SLASH_COMMANDS,
  });
  return (
    <AnnotationScope value={annotation}>
      <SessionIdentityRow
        selected={selected}
        className="session-row-content cards-row"
        sessionId={tugSessionId}
        ledgerSessionId={ledgerSessionId}
        cardId={cardId}
        projectDir={projectDir}
        // The monitor rail's large indicator, and the ONLY place in the app that
        // takes the dot's period jitter: a list of separate sessions, each doing
        // its own work. On one exact period a column of them reads as a single
        // mechanism with several heads.
        dotSize={TUG_SESSION_ROW_INDICATOR_SIZE}
        // Led by the session's callsign at a row's 28px, in place of the bare
        // dot ([B08]); the dot rides in its left end.
        callsign={28}
        drift
        // Outdented from the title, not flush with it: a title inset measured off
        // the 28px glyph above is a wide indent to spend on a rail this narrow.
        subAlign="edge"
        tape
        // The arc on a line of its own under the title, or the session's
        // standing facts there when no arc holds it, with the tape at its
        // end; and no activity line under the description.
        standingLine
        activityLine={false}
        proseLines={CARDS_SESSION_ROW_PROSE_LINES}
        // A monitor row answers a right-click with the session's copies — the
        // atom, the citation, the id, the description, the newest beat — over
        // its whole surface, the same menu the masthead offers. A rail is where
        // a reader is most likely to be gathering a session to name it
        // somewhere else, and it is the surface with the least room to show the
        // description it holds.
        identityMenu
        highlight={filterQuery}
        // The slot the card holds, then where it stands inside that slot — the
        // same outward-in reading the pane's own control cluster has. Both
        // resolve their own facts from the deck store, so the row keeps taking
        // everything as props.
        slots={
          <>
            {place}
            <CardsRowSlot cardId={cardId} />
            <CardsSlotBadge cardId={cardId} />
          </>
        }
        // The row is its own reorder handle — a vertical drag from anywhere on
        // it that is not the slot picker carries it — in every workspace,
        // whether or not it is the one on screen ([P09], [B01]). The arm is
        // also what defers the press's selection to the click, so a session
        // row in a parked workspace no longer goes there on mousedown.
        onPointerDown={(e) => onRowPointerDown(orderKey, e)}
        // The row's click fronts its card, so the press claims nothing: the
        // click is the one focus change, and a bullseyed card is left by that
        // click's cut or raise rather than by a settle the press started.
        data-no-activate=""
        data-session-id={tugSessionId}
        data-cards-row-id={orderKey}
        style={cardsIndentStyle(CARDS_PANE_ROW_INDENT)}
        data-cards-row-group="sessions"
        data-cards-group-run={groupRunKey(spaceId, "sessions")}
        data-cards-space-run={spaceId}
        {...(spaceActive ? {} : { "data-cards-space-inactive": "true" })}
        state={spaceActive ? undefined : "dimmed"}
      />
    </AnnotationScope>
  );
}

/** The callsign run an unconnected card wears where a session's would sit. */
export const UNCONNECTED_SESSION_LABEL = "unconnected-session";

export interface CardsUnconnectedSessionRowProps {
  cardId: string;
  /** The pane-row identity the reorder matches on. */
  orderKey: string;
  filterQuery: string;
  onRowPointerDown: (orderKey: string, event: React.PointerEvent) => void;
  selected: boolean;
  spaceId: string;
  spaceActive: boolean;
  /** Where the row lives — the Activity view's workspace chip. */
  place?: React.ReactNode;
}

/**
 * A Session card that has not connected to a session yet — its picker is up.
 *
 * It wears the monitor row's shape, its lines and the same dot, so adding a
 * Session card does not drop a one-line row into a column of monitor rows
 * and then grow it when the card connects. The title reads like a connected
 * row's `<project>:<callsign>`: the project is the one the card's picker opens
 * on ({@link useSeedPath}), and the callsign's place says it has none yet.
 * The dot is the idle phase's, still, because nothing is running, and the
 * tape is the flatline a session with no activity draws. Nothing is added
 * that a connected row does not carry — no close box — so the two pack the
 * same furniture into the same width.
 */
export function CardsUnconnectedSessionRow({
  cardId,
  orderKey,
  filterQuery,
  onRowPointerDown,
  selected,
  spaceId,
  spaceActive,
  place,
}: CardsUnconnectedSessionRowProps): React.ReactElement {
  const seedPath = useSeedPath();
  const project = seedPath.length > 0 ? projectLeafName(seedPath) : "";
  const title = joinSessionPair(project, UNCONNECTED_SESSION_LABEL);
  return (
    <TugSessionRow
      selected={selected}
      className="session-row-content cards-row"
      subAlign="edge"
      // The capsule a connected row leads with, holding the dot alone.
      indicator={
        <TugCallsign
          size={28}
          callsign={NO_CALLSIGN}
          dot={
            <TugProgressIndicator
              variant="pulsing-dot"
              size={16}
              tone="inherit"
              state="stopped"
              aria-hidden
            />
          }
        />
      }
      indicatorFit="content"
      name={renderFilterHighlight(title, filterQuery)}
      // The connected row's standing line, held empty: nothing stands yet.
      standing={null}
      activityLine={false}
      proseLines={CARDS_SESSION_ROW_PROSE_LINES}
      description="Not connected to a session"
      descriptionStandIn
      activity="Choose a session in the card"
      sparkline={<SessionActivitySparkline sessionId="" />}
      slots={
        <>
          {place}
          <CardsRowSlot cardId={cardId} />
          <CardsSlotBadge cardId={cardId} />
        </>
      }
      onPointerDown={(e) => onRowPointerDown(orderKey, e)}
      // Fronts its card on the click, as a connected row does.
      data-no-activate=""
      data-testid="cards-unconnected-session-row"
      data-cards-row-id={orderKey}
      style={cardsIndentStyle(CARDS_PANE_ROW_INDENT)}
      data-cards-row-group="sessions"
      data-cards-group-run={groupRunKey(spaceId, "sessions")}
      data-cards-space-run={spaceId}
      {...(spaceActive ? {} : { "data-cards-space-inactive": "true" })}
      state={spaceActive ? undefined : "dimmed"}
    />
  );
}
