/**
 * arcs-card.tsx — the **Cycles & Arcs** card: every cycle and every arc in
 * every open project, in every state, always on.
 *
 * Cycles come first. Every cycle is one `CycleSurface`, the same mount point
 * the Session card's cycle shade uses, fed the same reading (`readCycle`)
 * with the session this card follows as its session; here it draws a ledger,
 * the cycle's own line over a line for each arc in hand, and a cycle of one
 * entry is a ledger like any other. The card adds the hosts' parts: which
 * keeper changes have been seen, and an opened arc's verbs. An arc a
 * cycle's entry names is drawn there and nowhere else. The arcs no cycle
 * names follow, drawn as they always were, and the rest of this comment is
 * about them.
 *
 * The card is a fixed address. It used to show only unbound arcs and to
 * vanish entirely at zero — and the coming and going was the wart: a surface
 * with no fixed place cannot be glanced at. Now the card is always there, every
 * arc is a row, and the empty state is one quiet line that costs ~24px and
 * buys the card its address.
 *
 * Each arc is a two-line block in one grammar, the same grammar the Changes
 * shade's collapsed arc row wears:
 *
 *   [^arc-atom] ───────────────────────── [worker atom]
 *     track · glyph · fraction · note · divergence
 *
 * Every row is one `ArcLifecycleBlock`, the grammar every arc surface wears.
 * Its EYEBROW holds the identities and nothing else: the arc atom at the
 * left, the hairline, the "who" at the right — each bound worker as a mini
 * atom (no callsign, no arc run: the row already names both). The arc pill
 * wears no review tint here: that yellow is the WAITING color, and an arc is
 * not waiting for anyone. Beneath it, the lifecycle line carries everything
 * the arc is DOING, phase glyph included, and at ITS trailing edge stand the
 * row's controls — the transport, then the fold cue — in the block's
 * `lineTrailing` slot. They rode the eyebrow's end for a while, and at the
 * sidebar's width the two names paid for them in characters: every row
 * elided both pills. The eyebrow is the names' now, and the arc pill has
 * priority over the worker's when the two still cannot fit ([D200]).
 *
 * **And the row FOLDS to the arc's ledger.** An arc whose entry carries steps
 * wears the tool-call header's own `BlockFoldCue` at the line's end, and
 * opens over the plan's step rows — `ArcStepItems`, the very component the
 * `ARC` placard mounts, so the row and the placard cannot disagree about one
 * arc's steps ([D176]). The bit is held HERE, in `ArcsBody`, keyed by the arc's
 * owner key: a bit inside a cell would be lost the moment virtualization
 * recycled it or a changeset beat replaced the row, which on a card that
 * re-projects on every beat is a row folding itself shut while you read it.
 * The fold opens over the ledger AND over what is in the arc's way — the
 * warning and error sentences the line used to paint, which took their width
 * from the phase word beside them. The line carries a tone mark in their slot
 * now, and the sentences get a row each below the steps. A row with neither
 * a ledger nor a message draws the cue disabled — present, never absent, so
 * every row's chevron sits at the same edge — but a message alone is enough
 * to make a row expandable, because a mark whose text nobody can reach is
 * half a reading.
 *
 * An arc with no branch yet — a brief being written, a plan being devised or
 * reviewed — is the SAME block, over the arc's own shape, with its track
 * model from `documentArcTrackModel` so a plan already under way reads
 * `implement` with the ledger's own counts. It carries neither the menu, which
 * is a live arc's, nor the fold, which reads a ledger a waiting document's
 * entry does not carry — only the transport, which is how paperwork becomes an
 * arc.
 *
 * `ChangesetAllStore` is the account-global snapshot, so this card is a
 * projection of it and nothing more. Rows key on the arc's **owner key**, which makes two
 * incarnations of a reused name distinct for free.
 *
 * The verbs stand under the block, in the one {@link ArcVerbRow} every arc
 * surface wears ([B01]): the arc's next step, then Changes — the row
 * activation's own destination, drawn as a button — then Bind or Unbind,
 * Replay and Discard. Bind mates an unbound arc to the card's followed card, or
 * carries its refusal on the hover ([L31]); Unbind releases the bound card's
 * hold, so the binding verb reads the same here as on every other surface
 * ([B09]); Discard destroys the arc behind a confirm anchored to the row
 * element; Replay moves the arc's rounds onto a base that has advanced, on the
 * same terms for every row. The row's right-click stays as a second door onto
 * the same housekeeping verbs ([B08]), composed from the Changes shade's own
 * {@link useArcRowMenu} — never the only door.
 *
 * Both destructive verbs destroy the surface they are pressed on — the success
 * path, not an edge case — so Bind reports nothing locally: a refusal arrives on
 * the card-level bind-error surface, which outlives the row, and a replay's
 * outcome on its sibling.
 *
 * Rows are totally ordered: nearest-to-done first, then freshest first, then
 * by name. Stage leads because a `draft-ready` arc is one gesture from
 * landing; freshness is the tiebreak a person actually wants; name is the
 * final tiebreak rather than snapshot order, which is git-enumeration order.
 *
 * Beneath the arcs the card lists the **waiting paperwork**: plan
 * documents sitting in each project's configured docs directory, which the
 * aggregate now carries. The back half of the arc was already machine-visible —
 * an arc reads `implementing (i/N)`, the join arms itself, the shade summons —
 * while the front half was a file only `ls` could find. A plan row is the same
 * two-line block one tone quieter, and that is the whole of it.
 *
 * **A plan row wears the same verb row.** Its next step is the transport — a
 * server verb, never a composed `/tugplug:…` line — and a Start that has
 * nowhere to land wears its reason and speaks it ([D178], [L31]). Its Discard is
 * the documents' delete, the same act on an arc that has nothing else to lose
 * ([B07]), and a bound plan row offers Unbind as a live one does.
 *
 * Live work outranks waiting paperwork, so arcs come first and plans follow;
 * plans are listed for every open project, exactly as arcs are.
 *
 * Laws: [L02] the aggregate enters React through `useSyncExternalStore`;
 * [L06] tones are CSS on DOM attributes, never React state; [L19] rows compose
 * `TugListView` / `TugListRow` rather than hand-rolling list focus; [L20] the
 * blocks compose `ArcLifecycleBlock`, which owns the atom, the bound worker as
 * a mini atom when there is one, and the line.
 *
 * @module components/arcs/arcs-card
 */

import {
  RAIL_CARD_CLASS,
  RAIL_CARD_CONTENT_CLASS,
} from "@/components/tugways/cards/rail-card-shell";
import { TugEmptyLine } from "@/components/tugways/tug-empty-line";
import "./arcs-card.css";

import React, {
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useSyncExternalStore } from "@/lib/gesture-scope";

import { RAIL_LIST_PRESENTATION } from "@/components/tugways/rail-list-presentation";
import { ArcLifecycleBlock } from "@/components/tugways/arc-lifecycle-block";
import { openCitedSession } from "@/lib/session-open";
import { ArcStepItems } from "@/components/tugways/arc-step-list";
import { arcTrackModelFromEntry } from "@/components/tugways/tug-arc-track";
import { documentArcTrackModel } from "@/lib/document-arc-entry";
import { ArcJoinRegisterView } from "@/components/tugways/arc-join-register";
import { ArcVerbRow } from "@/components/tugways/arc-verb-row";
import { BlockFoldCue } from "@/components/tugways/body-kinds/affordances/block-fold-cue";
import { TugProgressIndicator } from "@/components/tugways/tug-progress-indicator";
import { toolCallPhaseVisual } from "@/lib/code-session-store/tool-call-phase-visual";
import { TugListRow } from "@/components/tugways/tug-list-row";
import { TugListView } from "@/components/tugways/tug-list-view";
import type {
  TugListViewCellProps,
  TugListViewCellRenderer,
  TugListViewDataSource,
  TugListViewDelegate,
} from "@/components/tugways/tug-list-view";
import {
  FollowedCardContext,
  useTrackFollowedCard,
} from "@/components/tugways/followed-card";
import { useSeedKeyView } from "@/components/tugways/use-focusable";
import { useChangesetAll } from "@/lib/changeset-all-store";
import {
  documentArcIsBegun,
  listArcsCard,
  projectArcsCard,
  type ArcRow,
  type ArcsCardItem,
  type CycleEntryRows,
} from "./arcs-projection";
import {
  arcRowWaiting,
  ArcVerbsHost,
  CycleEntryVerbs,
  openArcRoom,
  PlanVerbRow,
  useArcJoinReading,
  useArcRowVerbs,
  useFollowedSessionId,
  useWorkerCard,
} from "./arc-row-verbs";
import {
  cycleArcLookup,
  cycleWhenText,
  readCycle,
  type CycleRead,
  type CycleReadEntry,
} from "@/components/tugways/cycle-surface/cycle-read";
import { CycleRail } from "@/components/tugways/cycle-surface/cycle-rail";
import {
  CYCLE_LOOKS_REST,
  cycleLookOf,
  withCycleLook,
  withEveryCycleLook,
  type CycleLook,
  type CycleLooks,
} from "@/components/tugways/cycle-surface/cycle-look";
import { CycleSurface } from "@/components/tugways/cycle-surface/cycle-surface";
import { CycleNameAtom } from "@/components/tugways/cycle-name-atom";
import { CYCLE_ITSELF, sendCycleDrop, sendCycleDropAll, sendCycleShelve, sendCycleUnshelve, useCycleDropRefusal } from "@/lib/cycle-drop";
import { TugDisclosure } from "@/components/tugways/tug-disclosure";
import { TugPushButton } from "@/components/tugways/tug-push-button";
import { CLOSED_PAGE_SIZE, closedCyclePagesStore, useClosedCyclePages } from "@/lib/closed-cycle-pages-store";
import type { ClosedCycle, ClosedMore, ShelvedCycle } from "./arcs-projection";
import { sendCycleProposal } from "@/lib/cycle-proposal";
import { useAnnotationClicks } from "@/components/tugways/use-annotation-clicks";
import { ARC_COMMAND, arcCommandArgs, entryStatedArc } from "@/lib/arc-statement";
import { markCycleSeen, useCycleSeen } from "@/lib/cycle-seen-store";
import { dispatchCommand } from "@/command-dispatch";
import { sessionLineStore } from "@/lib/session-line-store";
import { getCardDeck } from "@/lib/deck-store-registry";
import { paneTitleBarItemsStore } from "@/lib/pane-title-bar-items-store";
import { TUG_ACTIONS } from "@/components/tugways/action-vocabulary";
import { useResponder } from "@/components/tugways/use-responder";
import { layoutPxOf } from "@/lib/page-zoom-store";
import { ARCS_CARD_ID } from "@/lib/arcs-card-id";
import {
  useCycleAdjust,
  type CycleAdjustHost,
  type CycleAdjustPort,
} from "@/components/tugways/cycle-surface/cycle-adjust";

/** The card's focus group — every stop it offers lives here. */
const ARCS_FOCUS_GROUP = "arcs-card";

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
// The list
// ---------------------------------------------------------------------------

/**
 * A flat, immutable list over one projection pass: the arcs no cycle names,
 * then the waiting paperwork. A new projection makes a new source; there is
 * no mutation to subscribe to.
 *
 * The view rides here because it is the host's: which arcs show their steps
 * is `ArcsBody`'s, and this source is how a cell reaches it. A bit inside a
 * cell would be lost the moment a changeset beat replaced the row.
 */
class CockpitRowsDataSource implements TugListViewDataSource {
  constructor(
    readonly items: readonly ArcsCardItem[],
    /** The owner keys of the loose arcs whose fold is picked: the cue shows it at once. */
    readonly picked: ReadonlySet<string>,
    /** The owner keys of the loose arcs whose steps are drawn, at the beat's end. */
    readonly expanded: ReadonlySet<string>,
    /** Flip one arc's bit, by the same owner key the rows are identified by. */
    readonly toggle: (ownerId: string) => void,
  ) {}
  numberOfItems(): number {
    return this.items.length;
  }
  idForIndex(index: number): string {
    return this.items[index]!.id;
  }
  kindForIndex(index: number): string {
    return this.items[index]!.kind;
  }
  subscribe(): () => void {
    return () => {};
  }
  getVersion(): unknown {
    // The source itself: one instance per projection pass, so identity is
    // exactly the version the list needs.
    return this;
  }
}

const ArcCell: TugListViewCellRenderer<CockpitRowsDataSource> = ({
  index,
  dataSource,
}: TugListViewCellProps<CockpitRowsDataSource>) => {
  const item = dataSource.items[index];
  if (item?.kind !== "arc") return null;
  return <ArcRowCell row={item.row} dataSource={dataSource} />;
};

/**
 * One arc's row, for a row that exists. The guard above stays in `ArcCell`
 * so every hook below runs on every render of this component: a hook after
 * an early return changes the hook order the render that flips it sees.
 */
function ArcRowCell({
  row,
  dataSource,
}: {
  row: ArcRow;
  dataSource: CockpitRowsDataSource;
}): React.ReactElement {
  const entry = row.entry;
  const worker = entry.bound_session ?? null;
  // What a click on this row would do — and therefore what the row is allowed
  // to look like. A row with no open worker card has no room to open, and a
  // dead click on something that presented as live is the failure this
  // attribute exists to prevent ([L06]: the pointer and hover treatment are
  // CSS on this bit, never React state). An inert row never invited the press,
  // so it owes no refusal.
  const activatable = useWorkerCard(entry) !== null;
  const model = arcTrackModelFromEntry(entry);
  // The ledger the row can fold open to, and whether it is open. An arc with a
  // brief alone — or one still being devised — carries no steps. The cue is
  // drawn either way and disabled when there is nothing to fold, so every row
  // in the list ends at the same edge and the column never goes ragged.
  const steps = entry.steps ?? [];
  // The fold's hover, in the plural the count takes.
  const foldWord = `${steps.length} step${steps.length === 1 ? "" : "s"}`;
  const expanded = dataSource.picked.has(row.ownerId);
  const drawn = dataSource.expanded.has(row.ownerId);
  // Every verb the arc offers, in the row under the block — and the same
  // housekeeping verbs again on the row's second button ([B08]).
  const verbs = useArcRowVerbs(row, activatable);
  // What this arc's JOIN is doing. Read here, on the row: do not re-split it
  // into a child — the row needs the reading to decide its own shape.
  const register = useArcJoinReading(row);
  // A READY arc says so in the lifecycle line's own words, and draws no band
  // ([P08]). The register's third line was chrome restating a settled fact one
  // line below the line that could have carried it — and only for this one
  // reading, which is why the override is scoped to `ready` and every other
  // reading keeps its band untouched ([Q01]).
  const ready = register?.word === "ready";
  // What the wheel is waiting for on this arc's seat, if anything.
  const waiting = arcRowWaiting(entry.arc);
  return (
    <TugListRow
      className="arcs-row"
      variant="flush"
      density="compact"
      data-slot="arcs-row"
      data-arc={entry.display_name}
      data-owner={row.ownerId}
      // What this arc's join reads as, on the row itself. The register band
      // below carries the same word in its own `data-word`, but a READY row
      // draws no band at all — so the row is the one element that states the
      // reading whichever shape it takes.
      data-join-word={register?.word}
      data-bound={worker !== null ? "true" : undefined}
      data-activatable={activatable ? "true" : undefined}
      onContextMenu={verbs.onContextMenu}
    >
      <span className="arcs-block">
        {/* The arc's whole life in the one block: line one the identities,
            line two the track, the phase glyph, the fraction, and the word.
            The pill wears no review tint — that yellow
            means WAITING, and an arc is not waiting for anyone.

            Every row answers the same menu, held or not: Replay reaches a
            bound arc on the same terms as an unbound one, and a menu that
            came and went with the binding would be the section's old wart in
            miniature. */}
        <ArcLifecycleBlock
          name={entry.display_name}
          worker={worker}
          model={model}
          stepTitle={entry.step_title ?? null}
          {...(ready && register !== null
            ? {
                note: register.line,
                // The settled green dot the transcript already means `done`
                // by, standing where the phase glyph stands. A ready arc is
                // waiting on a person rather than on work, which no phase of
                // the model says — so the host says it ([P06]).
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
          // The cue rides the LINE's trailing slot rather than the eyebrow's:
          // at the sidebar's width the eyebrow could not hold two names and a
          // control, and the names were what elided. The verbs stand in their
          // own row under the block.
          lineTrailing={
            <>
              {/* The tool-call header's own cue, in the slot the block
                  reserved for it: same icon pair, same `xs` icon-only shape,
                  and the default scroll stabilization, because this list
                  scrolls exactly as the transcript does. No `stopPropagation`
                  and no selection guard — the list excuses any descendant that
                  refuses focus, so a press here never picks the row.

                  The hover names the fold in the count's own terms, because
                  `subtype="icon"` means the chevron carries no label of its
                  own and its direction is the only thing saying which way the
                  press goes. An arc with no steps draws the cue DOM-disabled,
                  which takes no pointer events — so that one row is the one
                  with no bubble, and it is also the row with nothing to say
                  beyond the emptiness the lifecycle line already states. */}
              <BlockFoldCue
                collapsed={!expanded}
                onToggle={() => dataSource.toggle(row.ownerId)}
                collapsedLabel="Expand"
                expandedLabel="Collapse"
                ariaLabelExpand={`Expand steps for arc ${entry.display_name}`}
                ariaLabelCollapse={`Collapse steps for arc ${entry.display_name}`}
                tooltip={expanded ? `Hide ${foldWord}` : `Show ${foldWord}`}
                size="xs"
                subtype="icon"
                // Disabled when the fold would open over nothing at all.
                disabled={steps.length === 0}
                data-slot="arcs-steps-fold"
              />
            </>
          }
        />
        {/* The verbs, under the block ([B01]): the next step, Changes, then
            the housekeeping verbs at the trailing edge. */}
        <span className="arcs-verb-row">
          <ArcVerbRow
            arc={entry.display_name}
            verbs={verbs.set}
            voice={verbs.voice}
            onVerb={verbs.onVerb}
            labels="on-hover"
          />
        </span>
        {verbs.menu}
        {/* And what its JOIN is doing, in the one shared register — the same
            sentence the shade and the composer show, because all three call
            one derivation. Renders nothing until there is a join, and nothing
            for a ready arc, which said it one line up. */}
        {ready ? null : (
          <span className="arcs-register">
            <ArcJoinRegisterView register={register} altitude="section" />
          </span>
        )}
        {/* And what the wheel is waiting for, beneath the register: the one
            sentence the runner composed, which no face can derive — the line
            above says `implementing (i/N)` whether the boundary is moving or
            held on a job launched two steps ago. */}
        {waiting !== null ? (
          <span className="arcs-waiting" data-slot="arcs-row-waiting">
            {waiting}
          </span>
        ) : null}
        {/* And, folded open, the plan's own ledger — the same component the
            `ARC` placard mounts, so the row and the placard cannot disagree
            about one arc's steps. Structure rather than appearance: the rows
            mount while open and unmount when folded, so an arc nobody has
            opened costs no ledger DOM at all. */}
        {drawn && steps.length > 0 ? (
          <span className="arcs-steps" data-slot="arcs-steps">
            <ArcStepItems steps={steps} live={model.live} />
          </span>
        ) : null}
      </span>
    </TugListRow>
  );
}

/**
 * A waiting plan document, in the section's own two-line grammar: an eyebrow
 * naming the document and carrying its affordances, over a meta line saying
 * what it is and how far it goes.
 *
 * The affordances are the verb row under the block ({@link PlanVerbRow}),
 * never row activation ([D142]): a plan row has no room to open, and pressing
 * anywhere on it must not start anything. Its first verb is the transport, and
 * pressing Start opens the arc on the followed card through the server's own
 * `arc_run`. The press names no kind: the server derives that from the arc's
 * documents at the opening ([D178] as amended, [P03]). A press that cannot land
 * is not disabled: it stays pressable and speaks its reason ([L31], [P07]).
 *
 * No fold cue beside either: [D176] left the plan rows out of the fold,
 * because the ledger a fold opens is one a waiting document's entry does not
 * carry.
 */
const PlanCell: TugListViewCellRenderer<CockpitRowsDataSource> = ({
  index,
  dataSource,
}: TugListViewCellProps<CockpitRowsDataSource>) => {
  const item = dataSource.items[index];
  if (item?.kind !== "plan") return null;
  const row = item.row;
  const entry = row.entry;
  const begun = documentArcIsBegun(entry);
  // The counted steps, never the composed ones: `arcTrackModelFromEntry` over
  // the adapted entry would find no `steps` at all and read `review` for a
  // plan already half walked.
  const model = documentArcTrackModel(entry);
  // The same wait, on the row a planned arc wears for the whole of devise and
  // review — the stages where a seated tick most often decides nothing.
  const waiting = arcRowWaiting(entry.arc);
  return (
    <TugListRow
      className="arcs-row"
      variant="flush"
      density="compact"
      data-slot="arc-document-row"
      data-arc={entry.display_name}
      data-review={entry.review}
      data-begun={begun ? "true" : "false"}
    >
      <span className="arcs-block">
        <ArcLifecycleBlock
          name={entry.display_name}
          worker={entry.bound_session ?? null}
          model={model}
        />
        <PlanVerbRow row={row} />
        {waiting !== null ? (
          <span className="arcs-waiting" data-slot="arcs-row-waiting">
            {waiting}
          </span>
        ) : null}
      </span>
    </TugListRow>
  );
};

const ARC_CELL_RENDERERS = {
  arc: ArcCell,
  plan: PlanCell,
};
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
      <ArcsBody cardId={cardId} />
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
  const seen = useCycleSeen(read.id);
  const markSeen = useCallback((ids: readonly string[]) => markCycleSeen(read.id, ids), [read.id]);
  return <CycleSurface {...surface} read={read} host="rail" seen={seen} onSeen={markSeen} />;
}

/**
 * The nearest ancestor of `el` that scrolls up and down: on the card, its
 * root, which is the card's one scroller.
 */
function scrollerOf(el: HTMLElement): HTMLElement | null {
  let scroller = el.parentElement;
  while (scroller !== null && !/auto|scroll/.test(getComputedStyle(scroller).overflowY)) {
    scroller = scroller.parentElement;
  }
  return scroller;
}

/**
 * Click, then adjust, for the whole card: one port every press on the card
 * goes through, the cycles' and the folds' and the loose arcs' alike.
 */
function useArcsAdjust(cardId: string): CycleAdjustPort {
  // The card is a member of a rail, and its height is the rail's division; a
  // beat after a press that changes what the card shows it asks the shell
  // for the height of what it then shows, and the shell pays it out of its
  // neighbours' slack, the card below first, or gives what it frees back to
  // them. The ask is never stored, and the card is told its room
  // (`railRoomOf`) before it asks, so the scroll starts in the frame the rail
  // starts to move. With no room (the card alone on its rail, or loose) the
  // card scrolls and nothing moves. One port serves every press on the card:
  // the subject is the element last pressed, so two presses inside one beat
  // end in one movement.
  //
  // The chrome — the member's height less its scroller's — is read at the
  // first settle from rest and kept while the adjustment stands: a frame
  // still moving toward `room.now` would misread it. The hand wins: when the
  // shell no longer holds the ask (a sash drag, Resize Sidebars to Fit, a
  // change of members) the port forgets its adjustment and settles from the
  // new rest.
  const chromeRef = useRef<number | null>(null);
  const adjustedRef = useRef(false);
  const adjustHost = useMemo<CycleAdjustHost>(
    () => ({
      fits: true,
      scroller: scrollerOf,
      subjectTop: (surface, scroller) =>
        layoutPxOf(surface.getBoundingClientRect().top - scroller.getBoundingClientRect().top) + scroller.scrollTop,
      spans: (_surface, scroller) => {
        const room = getCardDeck()?.railRoomOf(cardId) ?? null;
        if (room === null) {
          const height = scroller.clientHeight;
          return { chrome: 0, rest: height, room: height };
        }
        if (!room.asked && adjustedRef.current) {
          adjustedRef.current = false;
          chromeRef.current = null;
        }
        if (chromeRef.current === null) chromeRef.current = Math.max(0, room.now - scroller.clientHeight);
        return { chrome: chromeRef.current, rest: room.rest, room: Math.max(room.rest, room.room) };
      },
      grant: (height) => {
        const deck = getCardDeck();
        if (deck === null) return;
        if (height === null) {
          adjustedRef.current = false;
          chromeRef.current = null;
          deck.setRailAsk(ARCS_CARD_ID, null);
          return;
        }
        adjustedRef.current = true;
        deck.setRailAsk(ARCS_CARD_ID, height);
      },
    }),
    [cardId],
  );
  return useCycleAdjust(adjustHost);
}

/**
 * A press's two readings on the card, for a choice the card holds itself (a
 * fold, a loose arc's steps): what is picked shows at once on the control
 * pressed, and what is drawn follows at the beat's end, so the card's content
 * and its height change together and nothing moves under the pointer a beat
 * before the card makes room for it. `pick` takes the next value from the
 * one picked last, and names the element pressed as the subject.
 */
function useHeldChoice<T>(
  initial: T,
  adjust: CycleAdjustPort,
): readonly [picked: T, drawn: T, pick: (next: (prev: T) => T, subject: HTMLElement | null) => void] {
  const [picked, setPicked] = useState(initial);
  const [drawn, setDrawn] = useState(initial);
  const pickedRef = useRef(initial);
  // One slot per choice: a later press of it inside the beat takes the
  // earlier one's place, and a press of another choice runs too.
  const slot = useRef({}).current;
  const pick = useCallback(
    (next: (prev: T) => T, subject: HTMLElement | null) => {
      pickedRef.current = next(pickedRef.current);
      setPicked(pickedRef.current);
      adjust.hold(subject, () => setDrawn(pickedRef.current), slot);
    },
    [adjust, slot],
  );
  return [picked, drawn, pick] as const;
}

/** Every cycle's fold and map on the card, and the two ways to change them. */
interface CardCycleLooks {
  picked: CycleLooks;
  drawn: CycleLooks;
  /** Change one cycle's look: its name line's press, its `…` menu's map item. */
  pickOne(id: string, change: (look: CycleLook) => CycleLook, subject: HTMLElement | null): void;
  /**
   * Change every cycle in `ids` in one hold, so the card moves once for the
   * whole press rather than once per cycle.
   */
  pickEvery(ids: readonly string[], change: (look: CycleLook) => CycleLook, subject: HTMLElement | null): void;
}

/**
 * Whether each cycle is folded and its map put away, held by the card and
 * keyed by cycle id, so a command for the whole card reaches every cycle.
 * One held choice for all of them: a press on any cycle is drawn at the
 * beat's end with whatever else was picked by then, and the card moves once.
 * A cycle with no entry stands at rest, which is how one arriving later shows.
 */
function useCycleLooks(adjust: CycleAdjustPort): CardCycleLooks {
  const [picked, drawn, pick] = useHeldChoice<CycleLooks>(CYCLE_LOOKS_REST, adjust);
  return useMemo(
    () => ({
      picked,
      drawn,
      pickOne: (id, change, subject) => pick((prev) => withCycleLook(prev, id, change), subject),
      pickEvery: (ids, change, subject) => pick((prev) => withEveryCycleLook(prev, ids, change), subject),
    }),
    [picked, drawn, pick],
  );
}

/** A fold the card holds for a section: picked, drawn, and the press. */
type HeldFold = readonly [picked: boolean, open: boolean, pick: (next: (prev: boolean) => boolean, subject: HTMLElement | null) => void];

/** What the card's menu reads and changes: its cycles' looks and its foot sections' folds. */
interface ArcsMenu {
  cycleIds: readonly string[];
  looks: CardCycleLooks;
  /** The Shelved section's fold, or `null` while nothing is shelved and the section is not drawn. */
  shelved: HeldFold | null;
  /** The Completed section's fold, or `null` while no cycle has completed. */
  completed: HeldFold | null;
}

/** The element a press from the menu names as its beat's subject. */
function menuSubject(slot: string): HTMLElement | null {
  return document.querySelector<HTMLElement>(`[data-slot="${slot}"]`);
}

/**
 * The card's own commands: a card-content responder in the card's page, and
 * the rows its title bar's `⋯` menu shows ([L25] — the chrome draws them; this
 * card only says they belong there).
 *
 * Resize to Fit stands the card at its content's height on its rail, once, by
 * the deck's `fitRailMember`, which drops any standing ask. It answers false
 * while the card is loose or alone on its rail (`railRoomOf` is `null`), where
 * there is no division to write, and the row says why.
 *
 * Fold All and Hide All Maps set every cycle on the card at the press, in one
 * hold, and are not modes: a cycle that arrives later stands at rest. Show
 * Shelved and Show Completed change the same open state the sections' heads
 * change, and each is listed only while its section is drawn. Every row's
 * title names its next press, from the state this responder answers; the rows
 * are published again whenever that answer moves, so the title bar redraws.
 */
function useArcsCommands(cardId: string, menu: ArcsMenu): ReturnType<typeof useResponder> {
  const { cycleIds, looks, shelved, completed } = menu;
  const hasCycles = cycleIds.length > 0;
  const allFolded = hasCycles && cycleIds.every((id) => cycleLookOf(looks.picked, id).folded);
  const allHidden = hasCycles && cycleIds.every((id) => cycleLookOf(looks.picked, id).mapHidden);
  const hasShelved = shelved !== null;
  const shelvedOpen = shelved?.[0] ?? false;
  const hasCompleted = completed !== null;
  const completedOpen = completed?.[0] ?? false;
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
  useLayoutEffect(() => () => paneTitleBarItemsStore.set(cardId, null), [cardId]);
  return useResponder({
    id: `${cardId}-card-content`,
    kind: "card-content",
    actions: {
      [TUG_ACTIONS.RESIZE_TO_FIT]: () => {
        getCardDeck()?.fitRailMember(cardId);
      },
      [TUG_ACTIONS.TOGGLE_ALL_CYCLES_FOLDED]: () => {
        if (!hasCycles) return;
        looks.pickEvery(cycleIds, (look) => ({ ...look, folded: !allFolded }), menuSubject("cycle-surface"));
      },
      [TUG_ACTIONS.TOGGLE_ALL_CYCLE_MAPS]: () => {
        if (!hasCycles) return;
        looks.pickEvery(cycleIds, (look) => ({ ...look, mapHidden: !allHidden }), menuSubject("cycle-surface"));
      },
      [TUG_ACTIONS.TOGGLE_SHELVED]: () => {
        shelved?.[2]((open) => !open, menuSubject("arcs-shelved"));
      },
      [TUG_ACTIONS.TOGGLE_COMPLETED]: () => {
        completed?.[2]((open) => !open, menuSubject("arcs-completed"));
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

/**
 * The card's cycles: one `CycleSurface` each, above the loose arcs. Mounted
 * only while there is a cycle.
 */
function ArcsCycles({
  cycles,
  dirs,
  rows,
  adjust,
  looks,
}: {
  cycles: readonly CycleRead[];
  dirs: ReadonlyMap<string, string>;
  rows: CycleEntryRows;
  adjust: CycleAdjustPort;
  looks: CardCycleLooks;
}): React.ReactElement {
  const cyclesRef = useRef<HTMLDivElement | null>(null);

  // Start opens a new Session card on the cycle's project with the ready
  // entry's arc command in its prompt, unsent, on the deck's default model:
  // the user reads it, changes the model if they want, and presses Return.
  // The card is rung where it lands ([P04]), placed from the card this one
  // follows when there is one.
  const followedCardId = useContext(FollowedCardContext);
  const start = useCallback(
    (entry: CycleReadEntry, projectDir: string) => {
      dispatchCommand(TUG_ACTIONS.RUN_COMMAND_IN_NEW_SESSION, {
        name: ARC_COMMAND,
        args: arcCommandArgs(entryStatedArc(entry)),
        seed: true,
        ...(projectDir !== "" ? { projectDir } : {}),
        ...(followedCardId !== null ? { originCardId: followedCardId } : {}),
      });
    },
    [followedCardId],
  );

  // An open arc row's verbs: the ones the arc has as a loose row, from the
  // row behind the entry's owner key.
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

  // The cycles stand outside the list, so they mount the layer that services
  // a file atom's press themselves: the brief's atom in an open entry opens
  // the brief.
  useAnnotationClicks(cyclesRef, {});

  return (
    <div className="arcs-cycles" data-slot="arcs-cycles" ref={cyclesRef}>
      {cycles.map((read) => (
        <ArcsCycle
          key={read.id}
          read={read}
          adjust={adjust}
          look={{
            picked: cycleLookOf(looks.picked, read.id),
            drawn: cycleLookOf(looks.drawn, read.id),
            pick: (change, subject) => looks.pickOne(read.id, change, subject),
          }}
          verbs={verbsOf}
          onOpenSession={openCitedSession}
          onProposal={(letter, answer) => {
            const dir = dirs.get(read.id);
            if (dir !== undefined) sendCycleProposal(dir, read.id, letter, answer);
          }}
          onDrop={(item) => {
            const dir = dirs.get(read.id);
            if (dir !== undefined) sendCycleDrop(dir, read.id, item);
          }}
          onDropAll={() => {
            const dir = dirs.get(read.id);
            if (dir !== undefined) sendCycleDropAll(dir, read.id);
          }}
          onShelve={() => {
            const dir = dirs.get(read.id);
            if (dir !== undefined) sendCycleShelve(dir, read.id);
          }}
          onStart={(entry) => start(entry, read.projectDir || (dirs.get(read.id) ?? ""))}
        />
      ))}
    </div>
  );
}

/**
 * One shelved cycle's row: its name, its project, how much has landed, and
 * Unshelve. The press is a control action on the cycle; the record's change
 * comes back on the cycle feed, and the cycle is then drawn in its tray
 * again. A refusal is shown on the row in the writer's words.
 */
function ArcsShelvedRow({ cycle }: { cycle: ShelvedCycle }): React.ReactElement {
  const refusal = useCycleDropRefusal(cycle.id, CYCLE_ITSELF);
  return (
    <div className="arcs-shelved-row" data-slot="arcs-shelved-row" data-cycle={cycle.id}>
      <div className="arcs-shelved-line">
        <CycleNameAtom
          className="arcs-shelved-name"
          data-slot="arcs-shelved-name"
          id={cycle.id}
          name={cycle.name}
          projectDir={cycle.dir}
        />
        <span className="arcs-shelved-project" data-slot="arcs-shelved-project" title={cycle.project}>
          {cycle.project}
        </span>
      </div>
      <div className="arcs-shelved-line">
        <span className="arcs-shelved-landed" data-slot="arcs-shelved-landed">{cycle.landedText}</span>
        <span className="arcs-shelved-spacer" />
        <TugPushButton size="2xs" subtype="text" emphasis="ghost" onClick={() => sendCycleUnshelve(cycle.dir, cycle.id)}>
          Unshelve
        </TugPushButton>
      </div>
      {refusal !== null ? (
        <span className="arcs-shelved-refused" data-slot="arcs-shelved-refused" role="status">
          {refusal}
        </span>
      ) : null}
    </div>
  );
}

/**
 * The Shelved disclosure at the card's foot: the one place the card lists a
 * cycle that is out of view. Mounted only while a cycle is shelved. It is
 * folded by default and shows its count; whether it is open is the card's
 * own view scope, as an arc's fold is, and closing the card forgets it.
 */
function ArcsShelved({
  shelved,
  fold,
}: {
  shelved: readonly ShelvedCycle[];
  fold: HeldFold;
}): React.ReactElement {
  // The head shows the press at once; the rows follow at the beat's end. The
  // card holds the fold, so its menu's Show Shelved changes this same state.
  const [picked, open, pick] = fold;
  const rootRef = useRef<HTMLDivElement | null>(null);
  return (
    <div className="arcs-shelved" data-slot="arcs-shelved" data-open={open || undefined} ref={rootRef}>
      <button
        type="button"
        className="arcs-shelved-head"
        data-slot="arcs-shelved-head"
        aria-expanded={picked}
        onClick={() => pick((o) => !o, rootRef.current)}
      >
        <TugDisclosure expanded={picked} size={14} />
        <span className="arcs-shelved-title">Shelved</span>
        <span className="arcs-shelved-count" data-slot="arcs-shelved-count">{shelved.length}</span>
      </button>
      {open ? shelved.map((cycle) => <ArcsShelvedRow key={cycle.id} cycle={cycle} />) : null}
    </div>
  );
}

/**
 * A closed cycle, read-only, in the form every cycle on the card takes: its
 * name line, its map, and a line for each arc pressed open, every atom live
 * and no control. No Start, Drop, Drop All, Shelve, proposal answer or arc
 * verb is passed, so the cycle draws none and its name line has no chevron;
 * a closed cycle is a record, and nothing undrops.
 */
function ArcsClosedLedger({ cycle, adjust }: { cycle: ClosedCycle; adjust: CycleAdjustPort }): React.ReactElement {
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
  return (
    <div className="arcs-closed-ledger" data-slot="arcs-closed-ledger">
      <CycleRail read={read} closed seen={seen} onSeen={markSeen} onOpenSession={openCitedSession} adjust={adjust} />
    </div>
  );
}

/**
 * One closed cycle's row: its name, its project, how much landed and when it
 * closed. The row is the press, and it opens the cycle's ledger beneath it;
 * it carries no control of its own, since a closed cycle is reopened only by
 * new work and nothing undrops.
 */
function ArcsClosedRow({
  cycle,
  open,
  picked,
  onToggle,
  adjust,
}: {
  cycle: ClosedCycle;
  open: boolean;
  picked: boolean;
  onToggle: (id: string) => void;
  adjust: CycleAdjustPort;
}): React.ReactElement {
  return (
    <div className="arcs-closed-item" data-slot="arcs-closed-item" data-cycle={cycle.id} data-open={open || undefined}>
      <button
        type="button"
        className="arcs-closed-row"
        data-slot="arcs-closed-row"
        aria-expanded={picked}
        onClick={() => onToggle(cycle.id)}
      >
        <span className="arcs-shelved-line">
          <CycleNameAtom
            className="arcs-shelved-name"
            data-slot="arcs-closed-name"
            id={cycle.id}
            name={cycle.name}
            projectDir={cycle.dir}
          />
          <span className="arcs-shelved-project" data-slot="arcs-closed-project" title={cycle.project}>
            {cycle.project}
          </span>
        </span>
        <span className="arcs-shelved-line">
          <span className="arcs-shelved-landed" data-slot="arcs-closed-landed">{cycle.landedText}</span>
          <span className="arcs-shelved-spacer" />
          <span className="arcs-shelved-landed" data-slot="arcs-closed-when" title={cycle.closedAt}>
            {`closed ${cycleWhenText(cycle.closedAt)}`}
          </span>
        </span>
      </button>
      {open ? <ArcsClosedLedger cycle={cycle} adjust={adjust} /> : null}
    </div>
  );
}

/**
 * A fold of closed cycles at the card's foot, Completed or Dropped: built as
 * Shelved is, folded by default with its count beside its title, and mounted
 * only while it has a cycle. Which rows are open, and whether the fold is,
 * is the card's own view scope; closing the card forgets it.
 *
 * A fold shows twenty rows at a time and ends in Show More while it holds
 * more, or a project has closed cycles not yet read. A project can close
 * hundreds, so the frame sends its twenty most recent and the rest are read
 * a page at a time, one page ahead of the rows shown, so a press of Show
 * More draws rows already held and resizes the card with them at the beat.
 * The count is how many are held, with a `+` while some are not yet read.
 */
function ArcsClosed({
  slot,
  title,
  cycles,
  more,
  adjust,
  fold,
}: {
  slot: "completed" | "dropped";
  title: string;
  cycles: readonly ClosedCycle[];
  more: readonly ClosedMore[];
  adjust: CycleAdjustPort;
  /** The section's own fold, held by the card so its menu can reach it. */
  fold: HeldFold;
}): React.ReactElement {
  // The fold and each closed cycle's row show the press at once; what they
  // open follows at the beat's end.
  const [picked, open, pick] = fold;
  const [pickedRows, opened, pickRow] = useHeldChoice<ReadonlySet<string>>(new Set(), adjust);
  const [, shown, pickShown] = useHeldChoice(CLOSED_PAGE_SIZE, adjust);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const toggle = useCallback(
    (id: string) => {
      const row = rootRef.current?.querySelector<HTMLElement>(`[data-slot="arcs-closed-item"][data-cycle="${CSS.escape(id)}"]`);
      pickRow((prev) => {
        const next = new Set(prev);
        if (!next.delete(id)) next.add(id);
        return next;
      }, row ?? rootRef.current);
    },
    [pickRow],
  );
  // An opened ledger's brief atom opens the brief, as it does in an open
  // cycle; the fold mounts the layer itself because it stands outside both.
  useAnnotationClicks(rootRef, {});
  // Keep a page ahead of the rows shown: once the fold is open and holds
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
    // The foot would not do, since the last page takes it away.
    const rows = rootRef.current?.querySelectorAll<HTMLElement>(`[data-slot="arcs-closed-item"]`);
    const last = rows !== undefined && rows.length > 0 ? rows[rows.length - 1]! : null;
    pickShown((n) => n + CLOSED_PAGE_SIZE, last ?? rootRef.current);
  };
  return (
    <div
      className="arcs-shelved arcs-closed"
      data-slot={`arcs-${slot}`}
      data-open={open || undefined}
      ref={rootRef}
    >
      <button
        type="button"
        className="arcs-shelved-head"
        data-slot={`arcs-${slot}-head`}
        aria-expanded={picked}
        onClick={() => pick((o) => !o, rootRef.current)}
      >
        <TugDisclosure expanded={picked} size={14} />
        <span className="arcs-shelved-title">{title}</span>
        <span className="arcs-shelved-count" data-slot={`arcs-${slot}-count`}>{unread ? `${cycles.length}+` : cycles.length}</span>
      </button>
      {open
        ? cycles.slice(0, shown).map((cycle) => (
            <ArcsClosedRow
              key={cycle.id}
              cycle={cycle}
              open={opened.has(cycle.id)}
              picked={pickedRows.has(cycle.id)}
              onToggle={toggle}
              adjust={adjust}
            />
          ))
        : null}
      {open && (cycles.length > shown || unread) ? (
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
    </div>
  );
}

function ArcsBody({ cardId }: { cardId: string }): React.ReactElement {
  const snapshot = useChangesetAll();
  // The session of the card this one follows is every cycle's session: it
  // decides which running entry is here, and what the footer says runs now.
  const followedSession = useFollowedSessionId();
  // Here and elsewhere are read through the session's line, which moves on
  // its own beat.
  const lines = useSyncExternalStore(sessionLineStore.subscribe, sessionLineStore.getVersion);
  // Closed cycles read past the frame's, a page at a time, by the folds.
  const pages = useClosedCyclePages();
  const projection = useMemo(
    () => projectArcsCard(snapshot, { session: followedSession }, pages),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `lines` is the invalidation key: here and elsewhere are read from the line store
    [snapshot, followedSession, lines, pages],
  );
  // Which arcs are showing their steps. Card-local view scope: closing the
  // card forgets every fold, which is the right lifetime for a reading. The
  // set is keyed by the arc's owner key — the same key the list identifies its
  // cells by — and it lives up here rather than in the cell because a cell
  // recycled by virtualization, or replaced when a changeset beat recomputes
  // the snapshot, would drop a bit held inside it, and a rail card that
  // re-projects on every beat would be a row folding itself shut while you
  // read it.
  //
  // Every press on the card goes through one port, so it waits the beat and
  // then fits the card: the cue shows the press at once, and the steps are
  // drawn at the beat's end.
  const adjust = useArcsAdjust(cardId);
  const looks = useCycleLooks(adjust);
  // The foot sections' folds, held here so the card's menu changes the same
  // state their heads do. Closing the card forgets them, as it does every fold.
  const shelvedFold = useHeldChoice(false, adjust);
  const completedFold = useHeldChoice(false, adjust);
  const droppedFold = useHeldChoice(false, adjust);
  const cycleIds = useMemo(() => projection.cycles.map((read) => read.id), [projection.cycles]);
  const { ResponderScope, responderRef } = useArcsCommands(cardId, {
    cycleIds,
    looks,
    shelved: projection.shelved.length > 0 ? shelvedFold : null,
    completed: projection.completed.length > 0 ? completedFold : null,
  });
  const [picked, expanded, pickExpanded] = useHeldChoice<ReadonlySet<string>>(new Set(), adjust);
  const toggle = useCallback(
    (ownerId: string) => {
      const row = document.querySelector<HTMLElement>(`[data-slot="arcs-row"][data-owner="${CSS.escape(ownerId)}"]`);
      pickExpanded((prev) => {
        const next = new Set(prev);
        if (!next.delete(ownerId)) next.add(ownerId);
        return next;
      }, row);
    },
    [pickExpanded],
  );
  const items = useMemo(() => listArcsCard(projection), [projection]);
  const dataSource = useMemo(
    () => new CockpitRowsDataSource(items, picked, expanded, toggle),
    [items, picked, expanded, toggle],
  );
  // Whether the keyboard has a row to walk onto: the loose arcs and the
  // paperwork. A card of cycles alone has surfaces and no list.
  const listed = items.length > 0;

  // The opening key view lands on a real row, never on emptiness: an empty list
  // is not a focus stop, and `useSeedKeyView` re-arms while the key is null, so
  // the first arc to arrive takes the cursor ([P02]).
  useSeedKeyView(listed ? `${ARCS_FOCUS_GROUP}:0` : null);

  // Activation opens the arc's ROOM: it fronts the card working the arc and
  // reveals that card's Changes shade, which is where every decision about a
  // arc already lives ([D152]). Navigation, never a verb — the mutating acts
  // stay on the row's own buttons, because status is not a control ([D142]).
  //
  // Click and Enter are the same act here, unlike the Cards card's split:
  // there, a click both selects and fronts, so the two doors differ. An arc row
  // has one destination and no second meaning to give the keyboard.
  //
  // A row with no open worker card does nothing — and says so before the press
  // rather than after, through the row's own activatable attribute.
  const delegate = useMemo<TugListViewDelegate>(() => {
    const activate = (index: number): void => {
      const item = items[index];
      // A plan row has no room to open.
      if (item?.kind === "arc") openArcRoom(item.row.entry.bound_session ?? null);
    };
    return { onSelect: activate, onActivate: activate };
  }, [items]);

  // The empty state keeps the card, reading exactly as every other rail card's
  // does: the shared word, centered, on one row's worth of height.
  // An arc starts in a session card, so there is nothing to press here and no
  // way in to name — the card is a fixed address to glance at, not a door.
  if (projection.empty) {
    return (
      <ResponderScope>
        <div
          className={`${RAIL_CARD_CLASS} arcs-section`}
          data-slot="arcs-section"
          data-crossing-scroller=""
          ref={responderRef as (el: HTMLDivElement | null) => void}
        >
          <div
            className={`${RAIL_CARD_CONTENT_CLASS} arcs-card-content`}
            data-testid="arcs-card-content"
            data-card-content=""
          >
            <TugEmptyLine className="arcs-empty" data-slot="arcs-empty">
              None
            </TugEmptyLine>
          </div>
        </div>
      </ResponderScope>
    );
  }

  return (
    <ResponderScope>
    <div
      className={`${RAIL_CARD_CLASS} arcs-section`}
      data-slot="arcs-section"
      // The card's one scroller, named for the host: a crossing's cover is
      // split at its bottom, so the old face's bottom edge rides the moving
      // edge instead of standing mid-card while the card grows.
      data-crossing-scroller=""
      ref={responderRef as (el: HTMLDivElement | null) => void}
    >
      {/* The host of every verb on the card: one armed confirm, anchored to
          whichever row armed it, for the cycles' entries and the loose rows
          alike. */}
      <ArcVerbsHost verbKey={ARCS_VERB_KEY}>
        {/* The content element ([B01]): everything the card draws, as one
            in-flow column inside the scroller ([B02]). */}
        <div
          className={`${RAIL_CARD_CONTENT_CLASS} arcs-card-content`}
          data-testid="arcs-card-content"
          data-card-content=""
        >
          {projection.cycles.length > 0 ? (
            <ArcsCycles
              cycles={projection.cycles}
              dirs={projection.dirs}
              rows={projection.rows}
              adjust={adjust}
              looks={looks}
            />
          ) : null}
          {listed ? (
            <TugListView<CockpitRowsDataSource>
              dataSource={dataSource}
              delegate={delegate}
              cellRenderers={ARC_CELL_RENDERERS}
              scrollKey="dashes"
              inline
              rowLayout="flush"
              focusGroup={ARCS_FOCUS_GROUP}
              {...RAIL_LIST_PRESENTATION}
              className="arcs-list"
            />
          ) : null}
          {projection.shelved.length > 0 ? <ArcsShelved shelved={projection.shelved} fold={shelvedFold} /> : null}
          {projection.completed.length > 0 ? (
            <ArcsClosed
              slot="completed"
              title="Completed"
              cycles={projection.completed}
              more={projection.closedMore}
              adjust={adjust}
              fold={completedFold}
            />
          ) : null}
          {projection.dropped.length > 0 ? (
            <ArcsClosed
              slot="dropped"
              title="Dropped"
              cycles={projection.dropped}
              more={projection.closedMore}
              adjust={adjust}
              fold={droppedFold}
            />
          ) : null}
        </div>
      </ArcVerbsHost>
    </div>
    </ResponderScope>
  );
}
