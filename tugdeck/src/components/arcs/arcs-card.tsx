/**
 * arcs-card.tsx — the **Cycles & Arcs** card: every cycle and every arc in
 * every open project, in every state, always on.
 *
 * The card is one accordion. Its sections, in order: each open cycle, Arcs
 * (the arcs no cycle names and the waiting plans, with a count), Open
 * Questions and Checklists (the project's own, on no cycle), Shelved,
 * Completed and Dropped. Inside a cycle stand its map and an accordion of its
 * arc lines; inside Arcs, an accordion of arc rows and plan rows; inside Open
 * Questions and Checklists, an accordion of rows (`own-work`); inside
 * Completed and Dropped, an accordion of closed cycles, each the same cycle
 * read-only. Every header is drawn alike: a leading chevron, the line, and
 * its live parts; a row with nothing to open keeps its chevron, dimmed, so
 * every row's edge is the same.
 *
 * **A press on a header toggles that section and nothing else.** Nothing
 * closes because something else opened, and no modifier changes the rule. A
 * press on a map tile toggles that arc by the same rule, and the arc opens on
 * the map, across the card under the tile's row; a loose arc
 * row's press toggles its steps, and its room is opened by its Changes verb.
 * Bulk moves are named menu rows: the card's menu has Fold All, Hide All
 * Maps, Show Shelved and Show Completed, and each cycle's menu has Close All
 * Arcs. Option-press on a header opens or closes all its siblings, as a
 * macOS outline does; it is the menu rows' accelerator, never the only door.
 * The keyboard is the accordion's: Tab lands on it, arrows move, Space
 * toggles, Return descends into an open section.
 *
 * **What is open is the card's, and it persists.** The card holds every
 * accordion's open set (`arcs-open`) and takes each accordion's
 * `toggleSection` on its responder; the whole of it is kept through
 * component state preservation and restored at relaunch, beside the fitted
 * height the shell keeps, so a view is arranged once.
 *
 * **A section opens or closes at once, in place, by the accordion's own
 * animation,** and in the press's own frame the card sends the shell one
 * fitted height (`useRailFit`): the height it will hold once the section has
 * finished, paid from the card below first and then above. A toggle cannot
 * move its own header, since a section's content is below it, so nothing
 * waits a beat for the rail. With no room (the card alone on its rail, or
 * loose) the card scrolls and nothing moves.
 *
 * Cycles come first. Every cycle is one `CycleSurface`, the same mount point
 * the Session card's cycle shade uses, fed the same reading (`readCycle`)
 * with the session this card follows as its session. The card adds the
 * hosts' parts: which keeper changes have been seen, and an opened arc's
 * verbs. An arc a cycle's entry names is drawn there and nowhere else.
 *
 * The card is a fixed address: always there, every arc a row, and the empty
 * state one quiet line that costs ~24px and buys the card its address.
 *
 * Each loose arc is a two-line block in one grammar, the same grammar the
 * Changes shade's collapsed arc row wears:
 *
 *   [^arc-atom] ───────────────────────── [worker atom]
 *     track · glyph · fraction · note · divergence
 *
 * Every row is one `ArcLifecycleBlock`. Its EYEBROW holds the identities and
 * nothing else: the arc atom at the left, the hairline, each bound worker as
 * a mini atom at the right ([D200]). Beneath it the lifecycle line carries
 * everything the arc is DOING. The block is the header's line, beside the
 * chevron and outside the trigger's button, because its atoms are live.
 *
 * **The row opens to the arc's ledger.** An arc whose entry carries steps
 * opens over the plan's step rows — `ArcStepItems`, the very component the
 * `ARC` placard mounts, so the row and the placard cannot disagree about one
 * arc's steps ([D176]). An arc with no steps keeps its chevron, dimmed.
 *
 * An arc with no branch yet — a brief being written, a plan being devised or
 * reviewed — is the SAME block, over the arc's own shape, with its track
 * model from `documentArcTrackModel` so a plan already under way reads
 * `implement` with the ledger's own counts. It has nothing to open.
 *
 * `ChangesetAllStore` is the account-global snapshot, so this card is a
 * projection of it and nothing more. Rows key on the arc's **owner key**,
 * which makes two incarnations of a reused name distinct for free.
 *
 * The verbs stand under the block, in the one {@link ArcVerbRow} every arc
 * surface wears ([B01]): the arc's next step, then Changes — which opens the
 * arc's room, the one destination a row has — then Bind or Unbind, Replay
 * and Discard. Bind mates an unbound arc to the card's followed card, or
 * carries its refusal on the hover ([L31]); Unbind releases the bound card's
 * hold ([B09]); Discard destroys the arc behind a confirm anchored to the row
 * element; Replay moves the arc's rounds onto a base that has advanced. The
 * row's right-click stays as a second door onto the same housekeeping verbs
 * ([B08]), composed from the Changes shade's own {@link useArcRowMenu} —
 * never the only door.
 *
 * Both destructive verbs destroy the surface they are pressed on — the success
 * path, not an edge case — so Bind reports nothing locally: a refusal arrives on
 * the card-level bind-error surface, which outlives the row, and a replay's
 * outcome on its sibling.
 *
 * Rows are totally ordered: nearest-to-done first, then freshest first, then
 * by name. Live work outranks waiting paperwork, so arcs come first and the
 * plans in each project's docs directory follow. A plan row wears the same
 * verb row: its next step is the transport — a server verb, never a composed
 * `/tugplug:…` line — and a Start that has nowhere to land wears its reason
 * and speaks it ([D178], [L31]).
 *
 * Laws: [L02] the aggregate and the saved open sets enter React through
 * `useSyncExternalStore`; [L06] tones and openness are CSS on DOM attributes;
 * [L11] every accordion's press reaches the card's responder as
 * `toggleSection`; [L19] the sections compose `TugAccordion` rather than
 * hand-rolling disclosure and focus; [L20] the blocks compose
 * `ArcLifecycleBlock`, which owns the atom, the bound worker as a mini atom
 * when there is one, and the line.
 *
 * @module components/arcs/arcs-card
 */

import {
  TugRailCard,
  TugRailCardContent,
  TugRailCardListWrap,
} from "@/components/tugways/tug-rail-card-shell";
import { TugStateLine } from "@/components/tugways/tug-state-line";
import "./arcs-card.css";

import React, { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { TugLabel } from "@/components/tugways/tug-label";
import { useSyncExternalStore } from "@/lib/gesture-scope";

import { ArcLifecycleBlock } from "@/components/arcs/arc-lifecycle-block";
import { bringSessionForward, openCitedSession } from "@/lib/session-open";
import { requestCycleCard } from "@/lib/open-cycles-in-card";
import { ArcStepItems } from "@/components/arcs/arc-step-list";
import { OwnWorkSection } from "@/components/arcs/own-work";
import { arcTrackModelFromEntry } from "@/components/tugways/tug-arc-track";
import { documentArcTrackModel } from "@/lib/document-arc-entry";
import { ArcJoinRegisterView } from "@/components/arcs/arc-join-register";
import { ArcVerbRow } from "@/components/arcs/arc-verb-row";
import { TugProgressIndicator } from "@/components/tugways/tug-progress-indicator";
import { toolCallPhaseVisual } from "@/lib/code-session-store/tool-call-phase-visual";
import { TugAccordion, TugAccordionItem } from "@/components/tugways/tug-accordion";
import { multiToggled } from "@/components/tugways/tug-accordion-press";
import {
  FollowedCardContext,
  useTrackFollowedCard,
} from "@/components/tugways/followed-card";
import { useSeedKeyView } from "@/components/tugways/use-focusable";
import {
  useComponentStatePreservation,
  useSavedComponentState,
} from "@/components/tugways/use-component-state-preservation";
import { useChangesetAll } from "@/lib/changeset-all-store";
import {
  documentArcIsBegun,
  listArcsCard,
  projectArcsCard,
  type ArcRow,
  type ArcsCardItem,
  type CycleEntryRows,
  type DocumentArcRow,
} from "./arcs-projection";
import {
  ARCS_OPEN_REST,
  ARCS_OUTER,
  ARCS_ROWS,
  ARCS_SECTION,
  arrangeSections,
  closedSet,
  cycleArcsSet,
  cycleSection,
  LIST_ROWS,
  outerOpen,
  parseArcsOpen,
  QUESTION_ROWS,
  sectionMoves,
  movedSection,
  setOf,
  toggledOf,
  withMapsHidden,
  withMapHeight,
  type CycleMapHeight,
  withOrder,
  withOuterOpen,
  withSet,
  type ArcsOpen,
} from "./arcs-open";
import {
  arcRowWaiting,
  ArcVerbsHost,
  PlanVerbRow,
  useArcJoinReading,
  useArcRowVerbs,
  useFollowedSessionId,
  useWorkerCard,
} from "./arc-row-verbs";
import {
  cycleArcLookup,
  cycleDropAllWords,
  cycleWhenText,
  readCycle,
  type CycleRead,
} from "@/components/tugways/cycle-surface/cycle-read";
import { useCycleHosting } from "@/components/arcs/cycle-hosting";
import { CycleFollowContext, useFollowMark } from "@/components/tugways/cycle-surface/cycle-follow";
import { CycleRailBody, CycleRailHeading, CycleRailOptions, type CycleRailHold } from "@/components/tugways/cycle-surface/cycle-rail";
import { CycleRailEmblem } from "@/components/tugways/cycle-surface/cycle-rail-emblem";
import { useFocusTrap } from "@/components/tugways/use-focus-trap";
import { CycleSurface } from "@/components/tugways/cycle-surface/cycle-surface";
import { CycleNameAtom } from "@/components/tugways/cycle-surface/cycle-name-atom";
import {
  CYCLE_ITSELF,
  sendCycleDropAll,
  sendCycleUncomplete,
  sendCycleUnshelve,
  useCycleDropRefusal,
} from "@/lib/cycle-drop";
import { TugPushButton } from "@/components/tugways/tug-push-button";
import { CLOSED_PAGE_SIZE, closedCyclePagesStore, useClosedCyclePages } from "@/lib/closed-cycle-pages-store";
import type { ClosedCycle, ClosedMore, ShelvedCycle } from "./arcs-projection";
import { useAnnotationClicks } from "@/components/tugways/use-annotation-clicks";
import { markCycleSeen, useCycleSeen } from "@/lib/cycle-seen-store";
import { sessionLineStore } from "@/lib/session-line-store";
import { getCardDeck } from "@/lib/deck-store-registry";
import { paneTitleBarItemsStore } from "@/lib/pane-title-bar-items-store";
import { useCardChromeTeardown } from "@/components/tugways/use-card-chrome-teardown";
import { TUG_ACTIONS } from "@/components/tugways/action-vocabulary";
import type { ActionEvent } from "@/components/tugways/responder-chain";
import { useResponder } from "@/components/tugways/use-responder";
import { ARCS_CARD_ID } from "@/lib/arcs-card-id";
import { useRailFit, type RailFitPort } from "@/components/arcs/use-rail-fit";
import { flipReorder, useBlockReorder, type BlockReorderHandle } from "@/components/tugways/block-reorder";

/** The card's focus group — every stop it offers lives here. */
const ARCS_FOCUS_GROUP = "arcs-card";

/**
 * The sections the card carries, and where a press arms a carry: a movable
 * section's own header (not a nested accordion's), with its trigger button
 * counting as the header's surface. A press below the threshold is still the
 * header's toggle.
 */
const ARCS_MOVE_SELECTOR = ".arcs-accordion > .tug-accordion-item[data-section-moves]";
/** Every outer section, movable or not: what a move by menu or chord slides. */
const ARCS_OUTER_ITEMS = ".arcs-accordion > .tug-accordion-item";
const ARCS_MOVE_HANDLE: BlockReorderHandle = {
  selector: `${ARCS_MOVE_SELECTOR} > .tug-accordion-header`,
  surface: ".tug-accordion-trigger",
};

/** Where the card keeps what is open, in its preserved component state. */
const ARCS_OPEN_KEY = "arcs-open";

// ---------------------------------------------------------------------------
// Projection
// ---------------------------------------------------------------------------

// The rows themselves are projected in `arcs-projection`, which holds no
// React; they are re-exported so the card's tests keep their address.
export {
  arcRowsFromSnapshot,
  compareArcRows,
  compareDocumentArcRows,
  documentArcIsBegun,
  documentArcRowsFromSnapshot,
  type ArcRow,
  type DocumentArcRow,
} from "./arcs-projection";

/** The stage table the order reads ([P02], Table T01) — re-exported so the
 *  card's table test keeps its address. The table lives in `lib/arc-order`. */
export { ARC_STAGE_RANK } from "@/lib/arc-order";

// The verbs' pure halves live with the verbs; re-exported for the same reason.
export { arcRowWaiting, resolveBindTarget, type BindTarget } from "./arc-row-verbs";

// ---------------------------------------------------------------------------
// The rows
// ---------------------------------------------------------------------------

/**
 * One loose arc: a section of the Arcs accordion whose header is the arc's
 * block, its verbs, what its join is doing and what the wheel is waiting
 * for, and whose content is the plan's ledger. The block and the verbs are
 * live, so they stand beside the trigger rather than in it; a press anywhere
 * on the header off them toggles the steps.
 */
function ArcRowItem({ itemId, row, open }: { itemId: string; row: ArcRow; open: boolean }): React.ReactElement {
  const entry = row.entry;
  const worker = entry.bound_session ?? null;
  // Whether the arc has a room to open: its Changes verb says so.
  const activatable = useWorkerCard(entry) !== null;
  const model = arcTrackModelFromEntry(entry);
  // The ledger the row opens to. An arc with a brief alone — or one still
  // being devised — carries no steps, and its chevron is drawn dimmed.
  const steps = entry.steps ?? [];
  // Every verb the arc offers, in the row under the block — and the same
  // housekeeping verbs again on the row's second button ([B08]).
  const verbs = useArcRowVerbs(row, activatable);
  // What this arc's JOIN is doing.
  const register = useArcJoinReading(row);
  // A READY arc says so in the lifecycle line's own words, and draws no band
  // ([P08]).
  const ready = register?.word === "ready";
  // What the wheel is waiting for on this arc's seat, if anything.
  const waiting = arcRowWaiting(entry.arc);
  const follow = useFollowMark(worker ?? undefined, open || steps.length === 0);
  return (
    <TugAccordionItem
      {...follow}
      value={itemId}
      className="arcs-row"
      fill="trailing"
      empty={steps.length === 0}
      trigger={
        <span className="arcs-sr">
          {open ? `Hide steps for arc ${entry.display_name}` : `Show steps for arc ${entry.display_name}`}
        </span>
      }
      trailing={
        <span
          className="arcs-block"
          data-slot="arcs-row"
          data-arc={entry.display_name}
          data-owner={row.ownerId}
          // What this arc's join reads as, on the row itself: a READY row
          // draws no band, so the row is the one element that states the
          // reading whichever shape it takes.
          data-join-word={register?.word}
          data-bound={worker !== null ? "true" : undefined}
          onContextMenu={verbs.onContextMenu}
        >
          <ArcLifecycleBlock
            name={entry.display_name}
            worker={worker}
            model={model}
            stepTitle={entry.step_title ?? null}
            {...(ready && register !== null
              ? {
                  note: register.line,
                  // The settled green dot the transcript already means `done`
                  // by, standing where the phase glyph stands ([P06]).
                  mark: (
                    <TugProgressIndicator
                      variant="pulsing-dot"
                      size={11}
                      phase="success"
                      phaseVisual={toolCallPhaseVisual}
                      aria-label="Ready"
                    />
                  ),
                }
              : {})}
          />
          {/* The verbs, under the block ([B01]): the next step, Changes, then
              the housekeeping verbs at the trailing edge. */}
          <span className="arcs-verb-row" data-activate="">
            <ArcVerbRow
              arc={entry.display_name}
              verbs={verbs.set}
              voice={verbs.voice}
              onVerb={verbs.onVerb}
              labels="on-hover"
            />
          </span>
          {verbs.menu}
          {/* What its JOIN is doing, in the one shared register. Nothing for a
              ready arc, which said it one line up. */}
          {ready ? null : (
            <span className="arcs-register">
              <ArcJoinRegisterView register={register} altitude="section" />
            </span>
          )}
          {waiting !== null ? (
            <span className="arcs-waiting" data-slot="arcs-row-waiting">
              {waiting}
            </span>
          ) : null}
        </span>
      }
    >
      {steps.length > 0 ? (
        <span className="arcs-steps" data-slot="arcs-steps">
          <ArcStepItems steps={steps} live={model.live} />
        </span>
      ) : null}
    </TugAccordionItem>
  );
}

/**
 * A waiting plan document, in the rows' own two-line grammar, with nothing
 * to open: its chevron is dimmed. Its affordances are the verb row under the
 * block ({@link PlanVerbRow}), never the row's press ([D142]).
 */
function PlanRowItem({ itemId, row }: { itemId: string; row: DocumentArcRow }): React.ReactElement {
  const entry = row.entry;
  const begun = documentArcIsBegun(entry);
  // The counted steps, never the composed ones.
  const model = documentArcTrackModel(entry);
  const waiting = arcRowWaiting(entry.arc);
  return (
    <TugAccordionItem
      value={itemId}
      className="arcs-row"
      fill="trailing"
      empty
      trigger={<span className="arcs-sr">{`Plan ${entry.display_name}`}</span>}
      trailing={
        <span
          className="arcs-block"
          data-slot="arc-document-row"
          data-arc={entry.display_name}
          data-review={entry.review}
          data-begun={begun ? "true" : "false"}
        >
          <ArcLifecycleBlock name={entry.display_name} worker={entry.bound_session ?? null} model={model} />
          <PlanVerbRow row={row} />
          {waiting !== null ? (
            <span className="arcs-waiting" data-slot="arcs-row-waiting">
              {waiting}
            </span>
          ) : null}
        </span>
      }
    >
      {null}
    </TugAccordionItem>
  );
}

/** One row of the Arcs section. */
function ArcsRowItem({ item, open }: { item: ArcsCardItem; open: boolean }): React.ReactElement {
  return item.kind === "arc" ? (
    <ArcRowItem itemId={item.id} row={item.row} open={open} />
  ) : (
    <PlanRowItem itemId={item.id} row={item.row} />
  );
}

/**
 * The card's verb round trips, keyed by the card rather than by row: one
 * discard and one replay at a time is the right number, and the state lives in
 * a module store that outlives this body.
 */
const ARCS_VERB_KEY = "arcs-card";

export interface ArcsContentProps {
  /** The Arcs card's id. */
  cardId: string;
}

export function ArcsContent({ cardId }: ArcsContentProps): React.ReactElement {
  // The card this one is contextually about — tracked once here, mounted the
  // whole time the pane is open, and published so every reader inside agrees
  // ([P11]).
  const followedCardId = useTrackFollowedCard(cardId);
  return (
    <FollowedCardContext value={followedCardId}>
      <CycleFollowContext value={bringSessionForward}>
        <ArcsBody cardId={cardId} />
      </CycleFollowContext>
    </FollowedCardContext>
  );
}

/**
 * One cycle on the card. The keeper's changes someone has opened are the
 * cycle's own, shared with every surface that draws it, so each cycle reads
 * its own.
 */
function ArcsCycle({
  read,
  ...surface
}: Omit<React.ComponentProps<typeof CycleSurface>, "host" | "seen" | "onSeen">): React.ReactElement {
  const doors = useCycleCardDoors({ id: read.id, name: read.name, dir: read.projectDir });
  const seen = useCycleSeen(read.id);
  const markSeen = useCallback((ids: readonly string[]) => markCycleSeen(read.id, ids), [read.id]);
  return <CycleSurface {...surface} {...doors} read={read} host="rail" seen={seen} onSeen={markSeen} />;
}

// ---------------------------------------------------------------------------
// What is open
// ---------------------------------------------------------------------------

/** What the card changes about what is open, and how it fits itself to each change. */
interface ArcsOpenPort {
  open: ArcsOpen;
  /** The outer sections drawn now, in order: the movable ones in the user's order, then the foot. */
  sections: readonly string[];
  /** The outer accordion's open sections. */
  outer: readonly string[];
  /** One accordion stands at `next`: an accordion's press, or a menu row. */
  apply(sender: string, next: readonly string[]): void;
  /** A nested accordion stands at `next`, from a press off its headers (a tile, a menu row). */
  applySet(sender: string, next: readonly string[], subject: HTMLElement | null): void;
  /** The maps of `ids` put away or shown. */
  applyMaps(ids: readonly string[], hidden: boolean, subject: HTMLElement | null): void;
  /** The map of `id` at a height set by hand, or back at its own cap when `null`. */
  applyMapHeight(id: string, height: CycleMapHeight | null, subject: HTMLElement | null): void;
  /** The movable sections drawn now set down in `visible`'s order: a drop. */
  reorder(visible: readonly string[]): void;
  /**
   * Move `section` one place up or down among the movable sections, sliding
   * them into place: Move Up, Move Down and ⌥↑/↓. `false` when it does not
   * move (the foot, or already at that end).
   */
  move(section: string, direction: "up" | "down"): boolean;
}

/** The section `value` of the accordion that dispatches as `sender`, inside `root`. */
function itemOf(root: HTMLElement | null, sender: string, value: string | undefined): HTMLElement | null {
  if (root === null || value === undefined) return null;
  return root.querySelector<HTMLElement>(
    `[data-accordion-sender="${CSS.escape(sender)}"] > .tug-accordion-item[data-accordion-item-value="${CSS.escape(value)}"]`,
  );
}

/** The cycle whose arcs `sender` holds, when they open on its map rather than under their lines. */
function openedOnMap(root: HTMLElement | null, sender: string): HTMLElement | null {
  return root?.querySelector<HTMLElement>(`[data-arcs-sender="${CSS.escape(sender)}"][data-opens="map"]`) ?? null;
}

/** The arc `key` as it stands open on a cycle's map. */
function openingOf(cycle: HTMLElement, key: string): HTMLElement | null {
  return cycle.querySelector<HTMLElement>(`[data-slot="cycle-map-under"][data-key="${CSS.escape(key)}"]`);
}

/**
 * Every accordion's open set on the card, read back from what the card saved
 * and saved again at every save the card makes, and the presses that change
 * them. Each change fits the card in the press's frame through `fit`.
 * `projected` are the sections drawn, in projection order; the port's are in the
 * order the user set the movable ones down.
 */
function useArcsOpen(projected: readonly string[], fit: RailFitPort, rootRef: React.RefObject<HTMLElement | null>): ArcsOpenPort {
  const saved = useSavedComponentState<unknown>(ARCS_OPEN_KEY);
  const [open, setOpen] = useState<ArcsOpen>(() => (saved === undefined ? ARCS_OPEN_REST : parseArcsOpen(saved)));
  useComponentStatePreservation<ArcsOpen>({ componentStatePreservationKey: ARCS_OPEN_KEY, captureState: () => open });
  const sections = useMemo(() => arrangeSections(open, projected), [open, projected]);
  // The latest of each, for presses that land between renders.
  const openRef = useRef(open);
  openRef.current = open;
  const sectionsRef = useRef(sections);
  sectionsRef.current = sections;

  const commit = useCallback((next: ArcsOpen): void => {
    openRef.current = next;
    setOpen(next);
  }, []);

  const applySet = useCallback(
    (sender: string, next: readonly string[], subject: HTMLElement | null): void => {
      const was = setOf(openRef.current, sender);
      commit(withSet(openRef.current, sender, next));
      // A section the press opened is drawn by the time the fit reads, and is
      // what it brings into view; one it closed is named as it stands now,
      // before the press is drawn; otherwise the element pressed. An arc open
      // on its cycle's map stays there until it has closed, so it is read then
      // either way.
      const opened = next.find((v) => !was.includes(v));
      const closed = was.find((v) => !next.includes(v));
      const onMap = openedOnMap(rootRef.current, sender);
      if (onMap !== null) {
        const key = opened ?? closed;
        fit.press(() => (key === undefined ? null : openingOf(onMap, key)), subject);
      } else if (opened !== undefined) fit.press(() => itemOf(rootRef.current, sender, opened) ?? subject);
      else fit.press(itemOf(rootRef.current, sender, closed) ?? subject);
    },
    [commit, fit, rootRef],
  );
  const apply = useCallback(
    (sender: string, next: readonly string[]): void => {
      const now = openRef.current;
      if (sender === ARCS_OUTER) {
        const was = outerOpen(now, sectionsRef.current);
        commit(withOuterOpen(now, sectionsRef.current, next));
        fit.press(itemOf(rootRef.current, sender, toggledOf(was, next)[0]));
        return;
      }
      const was = setOf(now, sender);
      const item = itemOf(rootRef.current, sender, toggledOf(was, next)[0]);
      // A line whose arc opens on its cycle's map is not what opens.
      if (openedOnMap(rootRef.current, sender) !== null) {
        applySet(sender, next, item);
        return;
      }
      commit(withSet(now, sender, next));
      fit.press(item);
    },
    [applySet, commit, fit, rootRef],
  );
  const applyMaps = useCallback(
    (ids: readonly string[], hidden: boolean, subject: HTMLElement | null): void => {
      commit(withMapsHidden(openRef.current, ids, hidden));
      fit.press(subject);
    },
    [commit, fit],
  );
  const applyMapHeight = useCallback(
    (id: string, height: CycleMapHeight | null, subject: HTMLElement | null): void => {
      commit(withMapHeight(openRef.current, id, height));
      fit.press(subject);
    },
    [commit, fit],
  );
  // A drop changes no height, so it fits nothing: the carry's own settle is
  // the motion, and the card's frame stands still.
  const reorder = useCallback(
    (visible: readonly string[]): void => commit(withOrder(openRef.current, visible)),
    [commit],
  );
  // A move from a menu row or a chord: the same write as a drop, and the
  // same settle, so the sections slide rather than jump. Like a drop it
  // changes no height and fits nothing.
  const move = useCallback(
    (section: string, direction: "up" | "down"): boolean => {
      const next = movedSection(sectionsRef.current.filter(sectionMoves), section, direction);
      if (next === null) return false;
      const els = Array.from(rootRef.current?.querySelectorAll<HTMLElement>(ARCS_OUTER_ITEMS) ?? []);
      flipReorder(els, () => reorder(next));
      return true;
    },
    [reorder, rootRef],
  );
  const outer = useMemo(() => outerOpen(open, sections), [open, sections]);
  return { open, sections, outer, apply, applySet, applyMaps, applyMapHeight, reorder, move };
}

/** The element a press from the card's menu names as its fit's subject. */
function menuSubject(root: HTMLElement | null, value: string | undefined): HTMLElement | null {
  return itemOf(root, ARCS_OUTER, value);
}

/**
 * The card's own commands: a card-content responder in the card's page, and
 * the rows its title bar's `⋯` menu shows ([L25] — the chrome draws them; this
 * card only says they belong there). The responder also takes every
 * accordion's `toggleSection` ([L11]): the card holds what is open.
 *
 * Resize to Fit stands the card at its content's height on its rail, once, by
 * the deck's `fitRailMember`, which drops any standing ask. It answers false
 * while the card is loose or alone on its rail (`railRoomOf` is `null`), where
 * there is no division to write, and the row says why.
 *
 * Fold All and Hide All Maps set every cycle on the card at the press, in one
 * move, and are not modes: a cycle that arrives later stands open with its
 * map. Show Shelved and Show Completed change the same open state the
 * sections' headers change, and each is listed only while its section is
 * drawn. Every row's title names its next press; the rows are published
 * again whenever that answer moves, so the title bar redraws.
 */
function useArcsCommands(
  cardId: string,
  cycleIds: readonly string[],
  port: ArcsOpenPort,
  rootRef: React.RefObject<HTMLElement | null>,
): ReturnType<typeof useResponder> {
  const { open, sections, outer, apply, applyMaps } = port;
  const cycleSections = cycleIds.map(cycleSection);
  const hasCycles = cycleIds.length > 0;
  const allFolded = hasCycles && cycleSections.every((s) => !outer.includes(s));
  const allHidden = hasCycles && cycleIds.every((id) => open.mapsHidden.includes(id));
  const hasShelved = sections.includes(ARCS_SECTION.shelved);
  const shelvedOpen = outer.includes(ARCS_SECTION.shelved);
  const hasCompleted = sections.includes(ARCS_SECTION.completed);
  const completedOpen = outer.includes(ARCS_SECTION.completed);
  useLayoutEffect(() => {
    paneTitleBarItemsStore.set(cardId, [
      {
        commandId: TUG_ACTIONS.RESIZE_TO_FIT,
        placement: "menu",
        unavailableHint: "Not on a shared sidebar",
      },
      { commandId: TUG_ACTIONS.TOGGLE_ALL_CYCLES_FOLDED, placement: "menu", separatorBefore: true },
      { commandId: TUG_ACTIONS.TOGGLE_ALL_CYCLE_MAPS, placement: "menu" },
      ...(hasShelved ? [{ commandId: TUG_ACTIONS.TOGGLE_SHELVED, placement: "menu" as const, separatorBefore: true }] : []),
      ...(hasCompleted
        ? [{ commandId: TUG_ACTIONS.TOGGLE_COMPLETED, placement: "menu" as const, separatorBefore: !hasShelved }]
        : []),
    ]);
  }, [cardId, hasCycles, allFolded, allHidden, hasShelved, shelvedOpen, hasCompleted, completedOpen]);
  useCardChromeTeardown(cardId, "titleBarItems");
  return useResponder({
    id: `${cardId}-card-content`,
    kind: "card-content",
    actions: {
      [TUG_ACTIONS.RESIZE_TO_FIT]: () => {
        getCardDeck()?.fitRailMember(cardId);
      },
      [TUG_ACTIONS.TOGGLE_SECTION]: (event: ActionEvent) => {
        if (typeof event.sender !== "string") return;
        const value = event.value;
        if (!Array.isArray(value) || !value.every((v) => typeof v === "string")) return;
        apply(event.sender, value as string[]);
      },
      [TUG_ACTIONS.TOGGLE_ALL_CYCLES_FOLDED]: () => {
        if (!hasCycles) return;
        const rest = outer.filter((s) => !cycleSections.includes(s));
        apply(ARCS_OUTER, allFolded ? [...cycleSections, ...rest] : rest);
      },
      [TUG_ACTIONS.TOGGLE_ALL_CYCLE_MAPS]: () => {
        if (!hasCycles) return;
        applyMaps(cycleIds, !allHidden, menuSubject(rootRef.current, cycleSections[0]));
      },
      [TUG_ACTIONS.TOGGLE_SHELVED]: () => {
        if (hasShelved) apply(ARCS_OUTER, multiToggled([...outer], ARCS_SECTION.shelved));
      },
      [TUG_ACTIONS.TOGGLE_COMPLETED]: () => {
        if (hasCompleted) apply(ARCS_OUTER, multiToggled([...outer], ARCS_SECTION.completed));
      },
    },
    validateAction: (action) => {
      switch (action) {
        case TUG_ACTIONS.RESIZE_TO_FIT:
          return (getCardDeck()?.railRoomOf(cardId) ?? null) !== null;
        case TUG_ACTIONS.TOGGLE_ALL_CYCLES_FOLDED:
        case TUG_ACTIONS.TOGGLE_ALL_CYCLE_MAPS:
          return hasCycles;
        case TUG_ACTIONS.TOGGLE_SHELVED:
          return hasShelved;
        case TUG_ACTIONS.TOGGLE_COMPLETED:
          return hasCompleted;
        default:
          return true;
      }
    },
    queryActionState: (action) => {
      switch (action) {
        case TUG_ACTIONS.TOGGLE_ALL_CYCLES_FOLDED:
          return allFolded;
        case TUG_ACTIONS.TOGGLE_ALL_CYCLE_MAPS:
          return allHidden;
        case TUG_ACTIONS.TOGGLE_SHELVED:
          return shelvedOpen;
        case TUG_ACTIONS.TOGGLE_COMPLETED:
          return completedOpen;
        default:
          return undefined;
      }
    },
  });
}

// ---------------------------------------------------------------------------
// The sections
// ---------------------------------------------------------------------------

/** A foot or Arcs section's header: its title and its count. */
function SectionTitle({ slot, title, count }: { slot: string; title: string; count: React.ReactNode }): React.ReactElement {
  return (
    <span className="arcs-section-title" data-slot={`arcs-${slot}-head`}>
      <TugLabel size="2xs" volume="eyebrow">{title}</TugLabel>
      <span className="arcs-shelved-count" data-slot={`arcs-${slot}-count`}>
        {count}
      </span>
    </span>
  );
}

/** Show in Card and Open in Card for one cycle: its full-size card, placed from the card this one follows. */
function useCycleCardDoors(cycle: { id: string; name: string; dir: string }): {
  onShowInCard: (key: string) => void;
  onOpenInCard: () => void;
} {
  const followedCardId = useContext(FollowedCardContext);
  const { id, name, dir } = cycle;
  return useMemo(
    () => ({
      onShowInCard: (key) => requestCycleCard({ id, name, dir }, key, followedCardId),
      onOpenInCard: () => requestCycleCard({ id, name, dir }, null, followedCardId),
    }),
    [id, name, dir, followedCardId],
  );
}

/**
 * The head of the card's accordion: one section for each open cycle, then
 * Arcs, Open Questions and Checklists, in the order the user set them down
 * (`order`, which holds only these). Each is carried by its header
 * (`onMovePointerDown`).
 */
function ArcsHead({
  cycles,
  rows,
  port,
  order,
  others,
  onMovePointerDown,
}: {
  cycles: readonly CycleRead[];
  rows: CycleEntryRows;
  port: ArcsOpenPort;
  order: readonly string[];
  /** The sections that are no cycle, by section, each drawn where `order` names it. */
  others: Readonly<Record<string, React.ReactNode>>;
  onMovePointerDown: (section: string, event: React.PointerEvent<HTMLDivElement>) => void;
}): React.ReactElement {
  const hosting = useCycleHosting(rows);
  const bySection = useMemo(() => new Map(cycles.map((read) => [cycleSection(read.id), read])), [cycles]);
  return (
    <>
      {order.map((section) => {
        const read = bySection.get(section);
        if (read === undefined) return <React.Fragment key={section}>{others[section]}</React.Fragment>;
        const arcsSender = cycleArcsSet(read.id);
        const hold: CycleRailHold = {
          section,
          open: port.outer.includes(section),
          arcs: setOf(port.open, arcsSender),
          arcsSender,
          onArcs: (next, subject) => port.applySet(arcsSender, next, subject),
          mapHidden: port.open.mapsHidden.includes(read.id),
          onMapHidden: (hidden, subject) => port.applyMaps([read.id], hidden, subject),
          ...(port.open.mapHeights[read.id] !== undefined ? { mapHeight: port.open.mapHeights[read.id] } : {}),
          onMapHeight: (height, subject) => port.applyMapHeight(read.id, height, subject),
          focusGroup: ARCS_FOCUS_GROUP,
          onPointerDown: (event) => onMovePointerDown(section, event),
          onMove: (direction) => {
            port.move(section, direction);
          },
          canMove: { up: order.indexOf(section) > 0, down: order.indexOf(section) < order.length - 1 },
        };
        return (
          <ArcsCycle
            key={read.id}
            read={read}
            rail={hold}
            {...hosting(read)}
          />
        );
      })}
    </>
  );
}

/**
 * The Arcs section: the arcs no cycle names, then the waiting paperwork, as
 * an accordion of rows. Drawn only while it holds a row.
 */
function ArcsLoose({
  items,
  port,
  onMovePointerDown,
}: {
  items: readonly ArcsCardItem[];
  port: ArcsOpenPort;
  onMovePointerDown: (section: string, event: React.PointerEvent<HTMLDivElement>) => void;
}): React.ReactElement {
  const open = setOf(port.open, ARCS_ROWS);
  return (
    <TugAccordionItem
      value={ARCS_SECTION.arcs}
      className="arcs-section-item"
      variant="section"
      data-slot="arcs-loose"
      data-section="arcs"
      data-section-moves=""
      onPointerDown={(event) => onMovePointerDown(ARCS_SECTION.arcs, event)}
      trigger={<SectionTitle slot="arcs" title="Arcs" count={items.length} />}
    >
      <TugAccordion
        type="multiple"
        value={[...open]}
        senderId={ARCS_ROWS}
        variant="plain"
        density="compact"
        chevron="end"
        contentInset="none"
        focusGroup={ARCS_FOCUS_GROUP}
        className="arcs-list"
        data-slot="arcs-list"
        data-accordion-sender={ARCS_ROWS}
        onOpenSection={(value, by) => {
          const item = items.find((one) => one.id === value);
          const session = item?.kind === "arc" ? item.row.entry.bound_session : undefined;
          if (session !== undefined && session !== null) bringSessionForward(session, by);
        }}
      >
        {items.map((item) => (
          <ArcsRowItem key={item.id} item={item} open={open.includes(item.id)} />
        ))}
      </TugAccordion>
    </TugAccordionItem>
  );
}

/**
 * One shelved cycle's row, named as an open cycle's header names it: the
 * emblem's disc, then the project and the count over the name. Its `…` menu
 * holds Unshelve and, while anything is left to drop, Drop All…, which
 * raises a confirm under the row naming what it drops; Cancel or Escape
 * takes it down. Each is a control action on the cycle; the record's change
 * comes back on the cycle feed, and an unshelved cycle is then drawn in its
 * tray again, a dropped one among the closed. A refusal is shown on the row
 * in the writer's words.
 */
function ArcsShelvedRow({ cycle }: { cycle: ShelvedCycle }): React.ReactElement {
  const refusal = useCycleDropRefusal(cycle.id, CYCLE_ITSELF);
  const [confirmUp, setConfirmUp] = useState(false);
  const confirming = confirmUp && cycle.drops !== null;
  // Escape takes the confirm down. It is raised by a pointer and has no stops
  // to ring, so it engages no keyboard mode: stack presence alone.
  useFocusTrap({ active: confirming, onEscapeDismiss: () => setConfirmUp(false), kbf: false });
  const read = {
    id: cycle.id,
    name: cycle.name,
    projectDir: cycle.dir,
    landed: cycle.landed,
    total: cycle.total,
    stubs: cycle.stubs,
    landedText: cycle.landedText,
    ...(cycle.emblem !== undefined ? { emblem: cycle.emblem } : {}),
    ...(cycle.tint !== undefined ? { tint: cycle.tint } : {}),
  };
  const items = [
    { id: "unshelve", label: "Unshelve" },
    ...(cycle.drops !== null ? [{ id: "drop-all", label: "Drop All…" }] : []),
  ];
  const choose = (id: string): void => {
    if (id === "unshelve") sendCycleUnshelve(cycle.dir, cycle.id);
    else if (id === "drop-all") setConfirmUp(true);
  };
  const pressDropAll = (): void => {
    setConfirmUp(false);
    sendCycleDropAll(cycle.dir, cycle.id);
  };
  return (
    <div className="arcs-shelved-row" data-slot="arcs-shelved-row" data-cycle={cycle.id} data-confirming={confirming || undefined}>
      <div className="arcs-shelved-main">
        <CycleRailEmblem read={read} />
        <CycleRailHeading read={read} project={cycle.project} slot="arcs-shelved" />
        <CycleRailOptions name={cycle.name} items={items} onSelect={choose} />
      </div>
      {confirming && cycle.drops !== null ? (
        <div className="arcs-shelved-confirm" data-slot="arcs-shelved-confirm">
          <span className="arcs-shelved-words" data-slot="arcs-shelved-drop-words" role="status">
            {`${cycleDropAllWords(cycle.drops)}, and close the cycle? Nothing undrops.`}
          </span>
          <span className="arcs-shelved-buttons">
            <TugPushButton size="2xs" subtype="text" emphasis="ghost" onClick={() => setConfirmUp(false)}>
              Cancel
            </TugPushButton>
            <TugPushButton size="2xs" subtype="text" emphasis="outlined" role="danger" onClick={pressDropAll}>
              Drop All
            </TugPushButton>
          </span>
        </div>
      ) : null}
      {refusal !== null ? (
        <span className="arcs-shelved-refused" data-slot="arcs-shelved-refused" role="status">
          {refusal}
        </span>
      ) : null}
    </div>
  );
}

/**
 * The Shelved section: the one place the card lists a cycle that is out of
 * view. Drawn only while a cycle is shelved; it starts closed and shows its
 * count.
 */
function ArcsShelved({ shelved, open }: { shelved: readonly ShelvedCycle[]; open: boolean }): React.ReactElement {
  return (
    <TugAccordionItem
      value={ARCS_SECTION.shelved}
      className="arcs-section-item arcs-shelved"
      variant="section"
      data-slot="arcs-shelved"
      data-section="shelved"
      data-open={open || undefined}
      trigger={<SectionTitle slot="shelved" title="Shelved" count={shelved.length} />}
    >
      {shelved.map((cycle) => (
        <ArcsShelvedRow key={cycle.id} cycle={cycle} />
      ))}
    </TugAccordionItem>
  );
}

/**
 * A closed cycle, read-only, as every cycle on the card is drawn: its map and
 * a line for each arc pressed open, every atom live and no control but Show
 * in Card, which changes nothing of the cycle's. No Start,
 * Drop, Drop All, Shelve, proposal answer or arc verb is passed, so the cycle
 * draws none; a closed cycle is a record, and nothing undrops.
 */
function ArcsClosedLedger({
  cycle,
  port,
  mapHidden,
  onMapRoom,
}: {
  cycle: ClosedCycle;
  port: ArcsOpenPort;
  mapHidden: boolean;
  onMapRoom: (toggle: boolean) => void;
}): React.ReactElement {
  const snapshot = useChangesetAll();
  const followedSession = useFollowedSessionId();
  const read = useMemo(
    () =>
      readCycle(cycle.cycle, {
        session: followedSession,
        project: cycle.project,
        lookup: cycleArcLookup(snapshot),
      }),
    [cycle, followedSession, snapshot],
  );
  const seen = useCycleSeen(cycle.id);
  const markSeen = useCallback((ids: readonly string[]) => markCycleSeen(cycle.id, ids), [cycle.id]);
  const arcsSender = cycleArcsSet(cycle.id);
  const { onShowInCard } = useCycleCardDoors(cycle);
  return (
    <CycleRailBody
      read={read}
      closed
      seen={seen}
      onSeen={markSeen}
      onOpenSession={openCitedSession}
      onShowInCard={onShowInCard}
      arcs={setOf(port.open, arcsSender)}
      arcsSender={arcsSender}
      onArcs={(next, subject) => port.applySet(arcsSender, next, subject)}
      mapHidden={mapHidden}
      {...(port.open.mapHeights[cycle.id] !== undefined ? { mapHeight: port.open.mapHeights[cycle.id] } : {})}
      onMapHeight={(height, subject) => port.applyMapHeight(cycle.id, height, subject)}
      onMapRoom={onMapRoom}
      focusGroup={ARCS_FOCUS_GROUP}
    />
  );
}

/**
 * One closed cycle: a section whose header is its name, its project, how
 * much landed and when it closed, and whose content is the cycle's ledger.
 * The header's live parts are the cycle's name and a `…` menu holding the
 * map items, Open in Card and, on a Completed row, Move Back first: it clears the move and
 * the cycle returns to the open cycles, where its band offers the move
 * again. A Dropped row has no Move Back, since all of it was dropped and it
 * would close again at once; it is reopened only by new work, and nothing
 * undrops. A refused Move Back is said under the row in the writer's words.
 */
function ArcsClosedItem({
  cycle,
  slot,
  port,
}: {
  cycle: ClosedCycle;
  slot: "completed" | "dropped";
  port: ArcsOpenPort;
}): React.ReactElement {
  const itemRef = useRef<HTMLDivElement | null>(null);
  const mapHidden = port.open.mapsHidden.includes(cycle.id);
  const refusal = useCycleDropRefusal(cycle.id, CYCLE_ITSELF);
  const { onOpenInCard } = useCycleCardDoors(cycle);
  // A cycle with no height set shows its whole map.
  const whole = (port.open.mapHeights[cycle.id] ?? "whole") === "whole";
  // Whether the whole-map toggle would change what the map shows.
  const [mapRoom, setMapRoom] = useState(true);
  return (
    <TugAccordionItem
      ref={itemRef}
      value={cycle.id}
      className="arcs-closed-item"
      data-slot="arcs-closed-item"
      data-cycle={cycle.id}
      data-open={setOf(port.open, closedSet(slot)).includes(cycle.id) || undefined}
      fill="trailing"
      trigger={<span className="arcs-sr">{`Cycle ${cycle.name}`}</span>}
      trailing={
        <span className="arcs-closed-row" data-slot="arcs-closed-row">
          <span className="arcs-shelved-line">
            <CycleNameAtom
              className="arcs-shelved-name"
              data-slot="arcs-closed-name"
              id={cycle.id}
              name={cycle.name}
              projectDir={cycle.dir}
            />
            <TugLabel
              size="2xs"
              volume="eyebrow"
              maxLines={1}
              className="arcs-shelved-project"
              data-slot="arcs-closed-project"
              title={cycle.project}
            >
              {cycle.project}
            </TugLabel>
            <CycleRailOptions
              name={cycle.name}
              items={[
                ...(slot === "completed" ? [{ id: "move-back", label: "Move Back" }, { type: "separator" } as const] : []),
                { id: "map", label: mapHidden ? "Show Map" : "Hide Map" },
                { id: "whole-map", label: whole ? "Limit Map Height" : "Show Whole Map", disabled: mapHidden || !mapRoom },
                { id: "open-in-card", label: "Open in Card" },
              ]}
              onSelect={(id) => {
                if (id === "move-back") sendCycleUncomplete(cycle.dir, cycle.id);
                else if (id === "open-in-card") onOpenInCard();
                else if (id === "whole-map") port.applyMapHeight(cycle.id, whole ? "cap" : null, itemRef.current);
                else port.applyMaps([cycle.id], !mapHidden, itemRef.current);
              }}
            />
          </span>
          <span className="arcs-shelved-line">
            <span className="arcs-shelved-landed" data-slot="arcs-closed-landed">{cycle.landedText}</span>
            <span className="arcs-shelved-spacer" />
            <span className="arcs-shelved-landed" data-slot="arcs-closed-when" title={cycle.closedAt}>
              {`closed ${cycleWhenText(cycle.closedAt)}`}
            </span>
          </span>
          {refusal !== null ? (
            <span className="arcs-shelved-refused" data-slot="arcs-closed-refused" role="status">
              {refusal}
            </span>
          ) : null}
        </span>
      }
    >
      <div className="arcs-closed-ledger" data-slot="arcs-closed-ledger">
        <ArcsClosedLedger cycle={cycle} port={port} mapHidden={mapHidden} onMapRoom={setMapRoom} />
      </div>
    </TugAccordionItem>
  );
}

/**
 * A section of closed cycles at the card's foot, Completed or Dropped: built
 * as Shelved is, closed at first with its count beside its title, and drawn
 * only while it has a cycle. Inside, an accordion of the closed cycles.
 *
 * It shows twenty rows at a time and ends in Show More while it holds more,
 * or a project has closed cycles not yet read. A project can close hundreds,
 * so the frame sends its twenty most recent and the rest are read a page at
 * a time, one page ahead of the rows shown, so a press of Show More draws
 * rows already held. The count is how many are held, with a `+` while some
 * are not yet read.
 */
function ArcsClosed({
  slot,
  title,
  cycles,
  more,
  port,
}: {
  slot: "completed" | "dropped";
  title: string;
  cycles: readonly ClosedCycle[];
  more: readonly ClosedMore[];
  port: ArcsOpenPort;
}): React.ReactElement {
  const open = port.outer.includes(slot);
  const [shown, setShown] = useState(CLOSED_PAGE_SIZE);
  const listRef = useRef<HTMLDivElement | null>(null);
  const sender = closedSet(slot);
  const openRows = setOf(port.open, sender);
  // Keep a page ahead of the rows shown: once the section is open and holds
  // fewer than the next press would show, ask each project with cycles not
  // yet read for its next page. The store asks once per project at a time.
  useEffect(() => {
    if (!open || cycles.length >= shown + CLOSED_PAGE_SIZE) return;
    for (const m of more) closedCyclePagesStore.request(m.dir, m.read);
  }, [open, shown, cycles.length, more]);
  const unread = more.length > 0;
  const pressMore = (): void => {
    // The subject is the last row showing, which stays where it is: the next
    // rows land under it, and the card grows for them when it has the room.
    const rows = listRef.current?.querySelectorAll<HTMLElement>(".tug-accordion-item");
    const last = rows !== undefined && rows.length > 0 ? rows[rows.length - 1]! : null;
    setShown((n) => n + CLOSED_PAGE_SIZE);
    port.applySet(sender, openRows, last);
  };
  return (
    <TugAccordionItem
      value={slot}
      className="arcs-section-item arcs-closed"
      variant="section"
      data-slot={`arcs-${slot}`}
      data-section={slot}
      data-open={open || undefined}
      trigger={<SectionTitle slot={slot} title={title} count={unread ? `${cycles.length}+` : cycles.length} />}
    >
      <div ref={listRef}>
        <TugAccordion
          type="multiple"
          value={[...openRows]}
          senderId={sender}
          variant="plain"
          density="compact"
          chevron="end"
          contentInset="none"
          focusGroup={ARCS_FOCUS_GROUP}
          className="arcs-closed-list"
          data-slot={`arcs-${slot}-list`}
          data-accordion-sender={sender}
        >
          {cycles.slice(0, shown).map((cycle) => (
            <ArcsClosedItem key={cycle.id} cycle={cycle} slot={slot} port={port} />
          ))}
        </TugAccordion>
      </div>
      {cycles.length > shown || unread ? (
        <div className="arcs-closed-more" data-slot={`arcs-${slot}-more`}>
          <TugPushButton
            size="2xs"
            subtype="text"
            emphasis="ghost"
            disabled={cycles.length <= shown}
            onClick={pressMore}
          >
            {cycles.length > shown ? "Show More" : "Reading…"}
          </TugPushButton>
        </div>
      ) : null}
    </TugAccordionItem>
  );
}

// ---------------------------------------------------------------------------
// The card
// ---------------------------------------------------------------------------

function ArcsBody({ cardId }: { cardId: string }): React.ReactElement {
  const snapshot = useChangesetAll();
  // The session of the card this one follows is every cycle's session: it
  // decides which running entry is here, and what the footer says runs now.
  const followedSession = useFollowedSessionId();
  // Here and elsewhere are read through the session's line, which moves on
  // its own beat.
  const lines = useSyncExternalStore(sessionLineStore.subscribe, sessionLineStore.getVersion);
  // Closed cycles read past the frame's, a page at a time, by the sections.
  const pages = useClosedCyclePages();
  const projection = useMemo(
    () => projectArcsCard(snapshot, { session: followedSession }, pages),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `lines` is the invalidation key: here and elsewhere are read from the line store
    [snapshot, followedSession, lines, pages],
  );
  const items = useMemo(() => listArcsCard(projection), [projection]);
  const listed = items.length > 0;
  const asks = projection.questions.length > 0;
  const lists = projection.lists.length > 0;
  const cycleIds = useMemo(() => projection.cycles.map((read) => read.id), [projection.cycles]);
  // The outer sections drawn now, in order.
  const sections = useMemo(
    () => [
      ...cycleIds.map(cycleSection),
      ...(listed ? [ARCS_SECTION.arcs] : []),
      ...(asks ? [ARCS_SECTION.questions] : []),
      ...(lists ? [ARCS_SECTION.lists] : []),
      ...(projection.shelved.length > 0 ? [ARCS_SECTION.shelved] : []),
      ...(projection.completed.length > 0 ? [ARCS_SECTION.completed] : []),
      ...(projection.dropped.length > 0 ? [ARCS_SECTION.dropped] : []),
    ],
    [cycleIds, listed, asks, lists, projection.shelved.length, projection.completed.length, projection.dropped.length],
  );

  // The card's one scroller, which the fit reads and every press's subject
  // is found in.
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  // Every press fits the card on its rail in the press's own frame: the
  // height it will hold once the section has finished, which the shell pays
  // from its neighbours, the card below first. The shell keeps the height
  // beside the rail's shares, so it comes back with what is open.
  const fit = useRailFit({
    scroller: () => scrollerRef.current,
    room: () => getCardDeck()?.railRoomOf(cardId) ?? null,
    ask: (height) => getCardDeck()?.setRailAsk(ARCS_CARD_ID, height),
  });
  const port = useArcsOpen(sections, fit, scrollerRef);
  const { ResponderScope, responderRef } = useArcsCommands(cardId, cycleIds, port, scrollerRef);
  const setRoot = useCallback(
    (el: HTMLDivElement | null) => {
      scrollerRef.current = el;
      (responderRef as (el: HTMLDivElement | null) => void)(el);
    },
    [responderRef],
  );

  // A file atom in an open arc opens the file: the brief's atom opens the
  // brief, in an open cycle and a closed one alike.
  const contentRef = useRef<HTMLDivElement | null>(null);
  useAnnotationClicks(contentRef, {});

  // The sections above the foot are carried by their headers and set down in any
  // order among themselves; the drop is one write of the saved order, which
  // the card draws from at once. The foot never moves.
  const caretRef = useRef<HTMLDivElement | null>(null);
  const listWrapRef = useRef<HTMLDivElement | null>(null);
  const movable = useMemo(() => port.sections.filter(sectionMoves), [port.sections]);
  const { onRowPointerDown: onMovePointerDown } = useBlockReorder({
    containerRef: listWrapRef,
    caretRef,
    getVisibleOrder: () => [...movable],
    commit: port.reorder,
    selector: ARCS_MOVE_SELECTOR,
    kindAttr: "data-accordion-item-value",
    handle: ARCS_MOVE_HANDLE,
  });

  // The opening key view lands on the card's accordion, never on emptiness:
  // `useSeedKeyView` re-arms while the key is null, so the first section to
  // arrive takes the cursor ([P02]).
  useSeedKeyView(sections.length > 0 ? `${ARCS_FOCUS_GROUP}:0` : null);

  // The empty state keeps the card, reading exactly as every other rail card's
  // does: the shared word, centered, on one row's worth of height.
  if (projection.empty) {
    return (
      <ResponderScope>
        <TugRailCard
          className="arcs-section"
          data-slot="arcs-section"
          ref={setRoot}
        >
          <TugRailCardContent
            className="arcs-card-content"
            data-testid="arcs-card-content"
          >
            <TugStateLine className="arcs-empty" data-slot="arcs-empty">
              None
            </TugStateLine>
          </TugRailCardContent>
        </TugRailCard>
      </ResponderScope>
    );
  }

  return (
    <ResponderScope>
      <TugRailCard
        className="arcs-section"
        data-slot="arcs-section"
        // The card's one scroller, named for the host: a crossing's cover is
        // split at its bottom, so the old face's bottom edge rides the moving
        // edge instead of standing mid-card while the card grows
        // (`TugRailCard` sets `data-crossing-scroller`).
        ref={setRoot}
      >
        {/* The host of every verb on the card: one armed confirm, anchored to
            whichever row armed it, for the cycles' entries and the loose rows
            alike. */}
        <ArcVerbsHost verbKey={ARCS_VERB_KEY}>
          {/* The content element ([B01]): the card's one accordion, as one
              in-flow column inside the scroller ([B02]). */}
          <TugRailCardContent
            className="arcs-card-content"
            data-testid="arcs-card-content"
            ref={contentRef}
          >
            {/* The reorder's container: the caret is placed within it. */}
            <TugRailCardListWrap className="arcs-list-wrap" ref={listWrapRef} caretRef={caretRef}>
              <TugAccordion
                type="multiple"
                value={[...port.outer]}
                senderId={ARCS_OUTER}
                variant="plain"
                density="compact"
                chevron="end"
                contentInset="none"
                stickyHeaders
                focusGroup={ARCS_FOCUS_GROUP}
                onMoveSection={port.move}
                className="arcs-accordion"
                data-slot="arcs-accordion"
                data-accordion-sender={ARCS_OUTER}
              >
                <ArcsHead
                  cycles={projection.cycles}
                  rows={projection.rows}
                  port={port}
                  order={movable}
                  others={{
                    [ARCS_SECTION.arcs]: <ArcsLoose items={items} port={port} onMovePointerDown={onMovePointerDown} />,
                    [ARCS_SECTION.questions]: (
                      <OwnWorkSection
                        section={ARCS_SECTION.questions}
                        header={<SectionTitle slot="questions" title="Open Questions" count={projection.questions.length} />}
                        rows={projection.questions}
                        sender={QUESTION_ROWS}
                        open={setOf(port.open, QUESTION_ROWS)}
                        focusGroup={ARCS_FOCUS_GROUP}
                        onPointerDown={(event) => onMovePointerDown(ARCS_SECTION.questions, event)}
                      />
                    ),
                    [ARCS_SECTION.lists]: (
                      <OwnWorkSection
                        section={ARCS_SECTION.lists}
                        header={<SectionTitle slot="lists" title="Checklists" count={projection.lists.length} />}
                        rows={projection.lists}
                        sender={LIST_ROWS}
                        open={setOf(port.open, LIST_ROWS)}
                        focusGroup={ARCS_FOCUS_GROUP}
                        onPointerDown={(event) => onMovePointerDown(ARCS_SECTION.lists, event)}
                      />
                    ),
                  }}
                  onMovePointerDown={onMovePointerDown}
                />
                {projection.shelved.length > 0 ? <ArcsShelved shelved={projection.shelved} open={port.outer.includes(ARCS_SECTION.shelved)} /> : null}
                {projection.completed.length > 0 ? (
                  <ArcsClosed
                    slot="completed"
                    title="Completed"
                    cycles={projection.completed}
                    more={projection.closedMore}
                    port={port}
                  />
                ) : null}
                {projection.dropped.length > 0 ? (
                  <ArcsClosed
                    slot="dropped"
                    title="Dropped"
                    cycles={projection.dropped}
                    more={projection.closedMore}
                    port={port}
                  />
                ) : null}
              </TugAccordion>
            </TugRailCardListWrap>
          </TugRailCardContent>
        </ArcVerbsHost>
      </TugRailCard>
    </ResponderScope>
  );
}
