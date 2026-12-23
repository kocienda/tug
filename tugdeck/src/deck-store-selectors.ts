/**
 * deck-store-selectors.ts — derived predicates over `DeckState`.
 *
 * A selector here is a pure function of `DeckState` plus its inputs
 * (typically a `cardId`). No side effects, no memoization, no imports
 * from React. Consumers pick the subscription shape that fits:
 *
 *   - React components subscribe through `useSyncExternalStore` — see
 *     `deck-store-hooks.ts` for the `use*` wrappers built on these
 *     selectors (upholds [L02]).
 *   - Non-React singletons (e.g. the `selectionGuard`, app-lifecycle
 *     plumbing) subscribe to the deck store directly and re-run the
 *     selector inside their subscription callback:
 *
 *     ```ts
 *     const unsubscribe = deckStore.subscribe(() => {
 *       if (isFocusDestination(cardId, deckStore.getSnapshot())) {
 *         // react to the current card being the focus destination
 *       }
 *     });
 *     ```
 *
 * Keeping these derivations pure means the same predicate is reused
 * from both pathways without forking the logic per consumer — the
 * foundation [A1] establishes for [A3] / [A4] in later steps.
 */

import type { DeckState, RailAsk, TugPaneState } from "./layout-tree";
import {
  getAllRegistrations,
  getRegistration,
  getStackSizePolicy,
  isSidebarCard,
} from "./card-registry";
import {
  allocatePlaceHeights,
  applyRailAsk,
  clampSlot,
  slotModeOf,
  DEFAULT_CONTENT_WIDTH,
  effectiveSlotOrder,
  effectiveRailOrder,
  impositionGapPx,
  isRailRemembered,
  isSidebarPinned,
  isSidebarSeated,
  RAIL_SEAM_PX,
  railWeightOf,
  resolveBullseyeWidths,
  sidebarSide,
  stripPositions,
  impositionLayout,
  resolveContentWidthPx,
  slotCount,
  vacancyExtent,
  type BullseyeWidths,
  type SlotMode,
  type FlowSlotExtent,
  type FlowStrip,
  type PlaceAllocation,
  type PlaceMember,
  type SidebarSide,
} from "./lib/layout-imposer";

/** The registered `componentId` of a Session card. */
export const SESSION_COMPONENT_ID = "session";

/**
 * `isFocusDestination(cardId, state)` — returns true iff `cardId`
 * identifies the card that currently deserves the OS keyboard caret
 * ([A1]). Three conditions, all of which must hold:
 *
 *   1. The app is foreground (`state.hasFocus === true`). When the
 *      tugdeck window is blurred, no card is the focus destination —
 *      restoring focus into the DOM while another app owns the caret
 *      would steal focus back (the [R07] class of bugs).
 *   2. The card's host pane is the active pane
 *      (`state.activePaneId === card.paneId`).
 *   3. The card is the active card of that pane
 *      (`pane.activeCardId === cardId`).
 *
 * Returns `false` for unknown `cardId` (card not in the deck, card
 * with no containing pane, pane missing) — the selector degrades
 * quietly in transient states that show up during deck mutations.
 *
 * Pure: the same inputs always produce the same output. Safe to call
 * from any context — React render, effect, non-React subscribe
 * callback.
 */
export function isFocusDestination(
  cardId: string,
  state: DeckState,
): boolean {
  if (!state.hasFocus) return false;
  const pane = state.panes.find((p) => p.cardIds.includes(cardId));
  if (!pane) return false;
  if (state.activePaneId !== pane.id) return false;
  return pane.activeCardId === cardId;
}

/**
 * `findSidebarPane(state, componentId)` — the pane hosting a sidebar card, or
 * `undefined` when that card is closed.
 *
 * A sidebar pane carries no marker of its own: it is the pane holding the card
 * registered under `componentId`. A sidebar card is a singleton and its pane
 * hosts nothing else (`acceptsFamilies: []` and an un-mergeable family), so the
 * derivation is single-valued. This is the one predicate every consumer that
 * needs "which pane is the rail / the Jots card" goes through.
 */
export function findSidebarPane(
  state: DeckState,
  componentId: string,
): TugPaneState | undefined {
  const cardIds = new Set(
    state.cards.filter((c) => c.componentId === componentId).map((c) => c.id),
  );
  if (cardIds.size === 0) return undefined;
  return state.panes.find((p) => p.cardIds.some((cid) => cardIds.has(cid)));
}

/**
 * Every pane hosting a sidebar-role card, paired with the componentId it hosts.
 * The order is the panes array's own (z-order); callers that need a spatial
 * order sort by the side each card holds.
 */
export function findSidebarPanes(
  state: DeckState,
): readonly { componentId: string; pane: TugPaneState }[] {
  const byCardId = new Map<string, string>();
  for (const card of state.cards) {
    if (isSidebarCard(card.componentId)) byCardId.set(card.id, card.componentId);
  }
  if (byCardId.size === 0) return [];
  const out: { componentId: string; pane: TugPaneState }[] = [];
  for (const pane of state.panes) {
    for (const cid of pane.cardIds) {
      const componentId = byCardId.get(cid);
      if (componentId !== undefined) {
        out.push({ componentId, pane });
        break;
      }
    }
  }
  return out;
}

/**
 * The panes that are the workspace's own — every pane except the rail's.
 *
 * A sidebar card is furniture: every workspace is given a rail when it is
 * made, and the rail is not the user's work. So "the cards in a workspace",
 * wherever it is counted or listed, means these panes. The Workspaces list
 * builds its rows from them and the delete confirm counts them, and the two
 * must agree.
 */
export function workspacePanes(state: DeckState): readonly TugPaneState[] {
  const rail = new Set(findSidebarPanes(state).map(({ pane }) => pane.id));
  return state.panes.filter((pane) => !rail.has(pane.id));
}

/**
 * `isSidebarParked(state, componentId)` — the card is on the deck, pinned, and
 * named in its side's hidden memory: a rail hidden whole keeps its members
 * mounted and seats none of them ({@link isRailRemembered}).
 */
export function isSidebarParked(state: DeckState, componentId: string): boolean {
  return (
    state.cards.some((card) => card.componentId === componentId) &&
    isSidebarPinned(state.imposition, componentId) &&
    isRailRemembered(state.imposition, componentId)
  );
}

/**
 * `isSidebarStanding(state, componentId)` — the sidebar card is open: on the
 * deck and not parked.
 *
 * **Presence alone is not "open".** A rail hidden whole parks its members, so
 * a sidebar card can be present and hidden. Every reader asking whether a
 * sidebar card is showing — the Window menu's marks, the Layout card's open
 * set, the toggles' "is it standing" — asks this. A reader asking whether the
 * card EXISTS (a find-or-mint, the workspace's own panes) keeps presence.
 */
export function isSidebarStanding(state: DeckState, componentId: string): boolean {
  return (
    state.cards.some((card) => card.componentId === componentId) &&
    !isSidebarParked(state, componentId)
  );
}

/** The ids of the panes hosting a parked sidebar card. */
export function parkedSidebarPaneIds(state: DeckState): ReadonlySet<string> {
  const parked = new Set<string>();
  for (const { componentId, pane } of findSidebarPanes(state)) {
    if (isSidebarParked(state, componentId)) parked.add(pane.id);
  }
  return parked;
}

/**
 * `railMembersToPark(state, side)` — what a hide of `side` writes into its
 * memory: every pinned member on the side, seated or already parked, back to
 * front in the deck's z-order. Empty when nothing on the side is seated, since
 * then there is nothing to hide.
 *
 * Already-parked members are named too. A card can come to stand beside a
 * parked rail — summoned by its own chord, or dropped on the vacancy the
 * parked rail leaves open — and a memory naming only that newcomer would stop
 * remembering the parked members, which would then STAND at the very hide
 * meant to put the side away.
 */
export function railMembersToPark(
  state: DeckState,
  side: SidebarSide,
): readonly string[] {
  const imposition = state.imposition;
  const pinned = findSidebarPanes(state).filter(
    ({ componentId }) =>
      isSidebarPinned(imposition, componentId) &&
      sidebarSide(imposition, componentId) === side,
  );
  if (!pinned.some(({ componentId }) => isSidebarSeated(imposition, componentId))) {
    return [];
  }
  return pinned.map(({ componentId }) => componentId);
}

/**
 * `slotStackOf(state, slot)` — every pane holding `slot`, in z-order
 * (last = topmost, the order `DeckState.panes` itself carries). Empty when
 * the slot is unoccupied.
 *
 * `undefined` never matches: a free pane and the rail hold no slot, so they
 * stand in no stack. The membership and the order are both fully determined
 * by state the deck already owns, which is why nothing here is stored — a
 * stored copy could only ever disagree with the array it was copied from.
 */
export function slotStackOf(
  state: DeckState,
  slot: number | undefined,
): readonly TugPaneState[] {
  if (slot === undefined) return [];
  return state.panes.filter((p) => p.slot === slot);
}

/**
 * `paneFoldedOf(state, paneId)` — whether that pane wears its folded
 * form. A pane id naming no live pane reads false, as an absent flag does:
 * the field is additive-optional and its absence is the resting state, so
 * there is nothing here for a caller to distinguish ([P01]).
 */
export function paneFoldedOf(state: DeckState, paneId: string): boolean {
  return state.panes.find((p) => p.id === paneId)?.folded === true;
}

/**
 * `cardFoldedOf(state, cardId)` — whether the pane HOSTING that card is
 * folded. The flag is the pane's ([L09]), so every tab of a folded pane
 * reads true; a card in no pane reads false.
 */
export function cardFoldedOf(state: DeckState, cardId: string): boolean {
  return (
    state.panes.find((p) => p.cardIds.includes(cardId))?.folded === true
  );
}

/**
 * `cardArrivingOf(state, cardId)` — whether the pane HOSTING that card is
 * still ARRIVING: opened by the deck and held hidden until its reveal commit
 * ([B04]). The mark is the pane's, keyed by pane id in `state.arriving`, so it
 * is read the way the fold is; a card in no pane reads false, and so does
 * every card once the reveal has cleared the mark.
 */
export function cardArrivingOf(state: DeckState, cardId: string): boolean {
  const pane = state.panes.find((p) => p.cardIds.includes(cardId));
  return pane !== undefined && state.arriving?.[pane.id] === true;
}

// A pane's display name is NOT derived here. It is the string that pane's own
// title bar renders — registry title, multi-tab group prefix, and the live
// `cardTitleStore` override composed together — and it lives in exactly one
// place, `lib/pane-title.ts`. A simpler rule used to live here (the
// `CardState.title` fallback chain) and it disagreed with the title bar for
// every card whose identity is dynamic: a Session card bound to a project read
// `test-repo/petit-thaw` on its title bar and `Untitled` in every list.

/**
 * One row of a stack's picker, already resolved for display.
 *
 * A slot's stack and a stacked rail are ordered topmost-first, matching the
 * host menu-state convention. A SPLIT rail is ordered top to bottom instead —
 * nothing is occluded there, so depth is not what the rows are about.
 *
 * The title bar renders its picker from these and never reaches for the deck
 * store: it has no access to one, and chrome driven entirely by props is what
 * keeps chrome and content in their lanes ([L10]).
 */
export interface SlotStackEntry {
  /** The pane this row raises. */
  paneId: string;
  /**
   * The card id to activate — the pane's `activeCardId`, resolved at
   * projection time so the raise needs no second store read.
   */
  cardId: string;
  /** Display title, from {@link paneDisplayTitle}. */
  title: string;
  /**
   * The pane's icon, as a `lucide-react` name — the same `CardMeta.icon` its
   * own title bar draws, resolved here so a picker row reads as a miniature of
   * the title bar it stands for rather than as a bare list of strings.
   * Absent when the card's registration declares no icon.
   */
  icon?: string;
  /**
   * True for the row the picker checks — which is a different pane by
   * arrangement, and that is why the field is not named for either one. In a
   * stack it is the pane at the front, the only one you can see. In a split
   * every member is visible, so it is the FOCUSED member instead, and no row
   * is checked when focus rests outside the rail.
   */
  selected: boolean;
}

/**
 * `bullseyePaneIdOf(state)` — the pane standing in bullseye, or `null`.
 *
 * The stored `state.bullseyePaneId` is an input to this derivation, not its
 * answer. The id is honored only when a pane with that id still exists AND
 * the current first responder is in that pane or in a sidebar card. The
 * responder is the one `DeckManager.getFirstResponderCardId()` states
 * (`activePaneId` names the pane; that pane's `activeCardId` is the
 * responder), reproduced here rather than imported so the selector stays a
 * pure function of a snapshot.
 *
 * A sidebar card counts because the rails stay standing through bullseye, so
 * using one is not leaving the card in the center. A sidebar pane itself never
 * takes the posture, so an id naming one answers `null`.
 *
 * Deriving is what makes the focus-shaped exits hold by construction: raising
 * another content pane, the depth and lateral rings, and the
 * canvas-background deselect all move the first responder, and every one of
 * them stops this from matching without any of them knowing bullseye exists.
 * A raw id may therefore linger after focus moves; it is unreadable through
 * here and is overwritten by the next toggle.
 *
 * Note the pane, not the card, is the subject: switching tabs within a
 * multi-card bullseyed pane keeps the posture, because the user is still
 * working in the card they bullseyed.
 */
export function bullseyePaneIdOf(state: DeckState): string | null {
  const paneId = state.bullseyePaneId;
  if (paneId === undefined) return null;
  const pane = state.panes.find((p) => p.id === paneId);
  if (pane === undefined || showsSidebarCard(state, paneId)) return null;
  if (state.activePaneId !== paneId && !showsSidebarCard(state, state.activePaneId)) return null;
  return pane.cardIds.includes(pane.activeCardId) ? paneId : null;
}

/** Whether the pane `paneId` names shows a sidebar card. */
function showsSidebarCard(state: DeckState, paneId: string | undefined): boolean {
  const pane = state.panes.find((p) => p.id === paneId);
  const card = state.cards.find((c) => c.id === pane?.activeCardId);
  return card !== undefined && isSidebarCard(card.componentId);
}

/**
 * The pane the Bullseye chord, View ▸ Bullseye and its check mark are about,
 * or `null` when the command does not apply.
 *
 * It is the pane the first responder is in, except in a sidebar card. A rail
 * never takes the posture, so from there the command means the card already
 * in the center, and with none in the center it means nothing.
 */
export function bullseyeCommandPaneIdOf(state: DeckState): string | null {
  if (showsSidebarCard(state, state.activePaneId)) return bullseyePaneIdOf(state);
  return state.panes.find((p) => p.id === state.activePaneId)?.id ?? null;
}

/**
 * `paneRenderWidthOf(state, pane)` — the width a pane PAINTS at: its stored
 * width raised to its stack's size floor.
 *
 * A stored width below the floor is a number the frame never shows, so any
 * geometry packed on it — a band inset from a rail, a strip of slots — would
 * run under an edge the deck actually draws.
 */
export function paneRenderWidthOf(
  state: DeckState,
  pane: TugPaneState,
): number {
  return Math.max(
    pane.size.width,
    getStackSizePolicy(
      state.cards
        .filter((card) => pane.cardIds.includes(card.id))
        .map((card) => card.componentId),
    ).min.width,
  );
}

/**
 * Whether `pane` holds a Session card that is open and bound, so its
 * transcript may hold a figure that needs more room than text does.
 *
 * Asked of the whole stack rather than the front card, so switching tabs in
 * bullseye does not move the frame. A folded pane shows no transcript. A
 * reservation standing on the pane is a Session card's own picker, by the
 * rule {@link isUnboundMember} rests on, so it accounts for one unbound
 * Session card and the pane needs another beside it.
 */
function holdsOpenSession(state: DeckState, pane: TugPaneState): boolean {
  if (pane.folded === true) return false;
  const sessions = state.cards.filter(
    (card) =>
      card.componentId === SESSION_COMPONENT_ID && pane.cardIds.includes(card.id),
  ).length;
  const unbound = state.sheetReservations?.[pane.id] !== undefined ? 1 : 0;
  return sessions > unbound;
}

/**
 * `bullseyeWidthsOf(state, band)` — the widths the pane standing in bullseye
 * is drawn by, or `null` when none stands there. `band` is
 * `DeckManager.getBandWidth()`.
 *
 * Derived at every read and stored nowhere ([D131]): it follows the band and
 * the figures while bullseye is held, and leaving restores nothing.
 */
export function bullseyeWidthsOf(
  state: DeckState,
  band: number | null,
): BullseyeWidths | null {
  const paneId = bullseyePaneIdOf(state);
  const pane = state.panes.find((p) => p.id === paneId);
  if (pane === undefined) return null;
  const policy = getStackSizePolicy(
    state.cards
      .filter((card) => pane.cardIds.includes(card.id))
      .map((card) => card.componentId),
    { folded: pane.folded === true, unbound: isUnboundMember(state, pane.id) },
  );
  return resolveBullseyeWidths({
    ownWidth: Math.max(pane.size.width, policy.min.width),
    band,
    minWidth: policy.min.width,
    maxWidth: policy.max?.width,
    transcript: holdsOpenSession(state, pane)
      ? {
          // The widest across the stack, for the reason the question above is
          // asked of the stack: a tab switch moves nothing.
          figureWidth: Math.max(
            0,
            ...state.cards.filter((card) => pane.cardIds.includes(card.id)).map((card) => card.figureWidth ?? 0),
          ),
        }
      : null,
  });
}

/**
 * `deckFlowStrip(state)` — where the occupied slots stand when the deck is in
 * flow, or `null` when it is not.
 *
 * **This is the deck's one strip.** Flow spends the placement invariant that
 * makes a slot resolvable from its own pane (see `ImposedPlacement`), so the
 * resolution has to be paid in a single place or the frames and the reveal
 * would be reading two strips that agree only by luck. Both callers come here:
 * `deck-canvas.tsx` to place the frames, and `DeckManager` to compute what the
 * next activation reveals.
 *
 * A slot's extent is its WIDEST member's render width — panes sharing a slot
 * share its place, exactly as they do in fit.
 *
 * **Every slot the kind defines stands here, empty or not.** An unoccupied one
 * reserves the width a card opening in it would take — the deck's content-width
 * preset, which is the same number a freshly opened card will arrive at — so
 * the arrangement reads by its own numbering and a card assigned to slot 4
 * stands at slot 4 whether or not slot 3 holds anything.
 */
export function deckFlowStrip(state: DeckState): FlowStrip | null {
  if (impositionLayout(state.imposition) !== "flow") return null;
  return deckSlotStrip(state, 0);
}

/**
 * `deckSlotStrip(state, band)` — where this deck's slots stand under whichever
 * geometry it is in, or `null` when it has no numbered places at all.
 *
 * The layout-blind twin of {@link deckFlowStrip}, and the reason it exists is
 * the rail's plan: the drawing has to place a block per slot in both modes, and
 * before this it could only ask about flow. So it derived fit itself, out of
 * nominal units, and the two pictures did not agree — the plan visibly jumped
 * when the layout toggled even though nothing about the deck had moved that
 * far. One resolution, dispatched inside {@link stripPositions}, is the fix
 * and the guarantee.
 *
 * The band is fit's input alone; flow lays its strip out in its own length and
 * meets the band later, through an offset. Pass 0 when the answer is only
 * wanted for a flow deck.
 */
export function deckSlotStrip(
  state: DeckState,
  band: number,
): FlowStrip | null {
  if (state.imposition.kind === undefined) return null;
  const occupied: FlowSlotExtent[] = [];
  for (const pane of state.panes) {
    if (pane.slot === undefined) continue;
    // A pane still marked ARRIVING takes no place in the strip, for the same
    // reason it takes no share of its slot's run ([B08]): it is drawn
    // hidden at the seat it will occupy, and nobody can see it. Counted, its
    // render width became its slot's extent the instant the card was added —
    // so a newcomer wider than the sitter it is joining slid every slot to its
    // right across the deck on the HIDDEN commit, a motion with no cause on
    // screen and a beat of its own before the arrival the reader watches.
    // Its width arrives with the rest of it, at the reveal, inside the one
    // settle that carries the room and the entrance.
    if (state.arriving?.[pane.id] === true) continue;
    // Clamped to the kind, exactly as `resolvePlacement` clamps it, so the
    // strip is keyed by the slot a pane actually stands in. A stored slot past
    // the kind's last one pulls in rather than opening a place of its own —
    // and two panes pulled onto the same slot share it, widest extent winning.
    occupied.push({
      slot: clampSlot(state.imposition.kind, pane.slot),
      width: paneRenderWidthOf(state, pane),
    });
  }
  return stripPositions(impositionLayout(state.imposition), occupied, {
    band,
    vacancy: {
      count: slotCount(state.imposition.kind),
      extent: deckVacancyExtent(state),
    },
  });
}

/**
 * `deckVacancyExtent(state)` — what a held-open empty slot reserves on this
 * deck: the widest card standing in the chain, or the deck's content width when
 * nothing stands in it. The rule is {@link vacancyExtent}'s; this is the deck's
 * one reading of the inputs, so the strip, the allocator and the vacancy tile
 * cannot reserve three different numbers.
 */
export function deckVacancyExtent(state: DeckState): number {
  const occupied: { slot: number; width: number }[] = [];
  for (const pane of state.panes) {
    if (pane.slot === undefined) continue;
    occupied.push({ slot: pane.slot, width: paneRenderWidthOf(state, pane) });
  }
  return vacancyExtent(
    occupied,
    resolveContentWidthPx(
      state.imposition.contentWidth ?? DEFAULT_CONTENT_WIDTH,
      0,
    ),
  );
}

/**
 * One slot: the panes standing in it, how they stand against one
 * another, and — when they divide the run — where the seams fall.
 *
 * The content-side twin of `deck-canvas.tsx`'s `SidebarRail`, and deliberately
 * the same shape: both are a place several panes either take turns in or
 * divide.
 */
export interface DeckSlot {
  slot: number;
  mode: SlotMode;
  /** The members' pane ids, top to bottom when split. */
  members: readonly string[];
  /** Where the gaps fall, as fractions of the run: `members.length - 1` values
   *  in split mode, empty in a stack (a stack has no gaps to place). */
  seams: readonly number[];
  /** How the slot divides its run among its members, or `null` when it has
   *  nothing to divide — a stack, or a canvas with no measured run. */
  allocation: PlaceAllocation | null;
}

/**
 * `deckSlotsOf(state)` — the occupied slots of the imposed chain, in slot
 * order, each with the arrangement its panes stand under.
 *
 * **This is the deck's one reading of its slots**, for the reason
 * {@link deckFlowStrip} is the deck's one strip: the frames' member pins, the
 * seam handles, the arrangement signature, and the seam-property writer all
 * have to agree about which member is at which index, and four independent
 * derivations would agree only by luck.
 *
 * Empty when nothing is imposed: a slot is a place in an arrangement, and a
 * free deck has none.
 *
 * The fallback order — what a slot with no stored `order` gets — is the
 * slot's panes **sorted by pane id**, NOT their order in `state.panes`. That
 * array is z-order, and `activateCard` rewrites it: taking it here would make
 * two unarranged members of a split slot trade places when the user clicked
 * the lower one. Sorting by id is arbitrary between two panes that arrived
 * together and, far more importantly, is fixed under a raise. It is the same
 * hazard `sidebarRailsOf` avoids by sorting into registration order; a pane has
 * no registration to sort into, and its id is what it has instead.
 *
 * A split slot normally never reaches that fallback anyway:
 * `DeckManager.setSlotMode` materializes the order in the same commit that
 * writes the split, so the members land in the front-to-back order they stood
 * in at the moment of the split, and the stored order governs from there.
 */
export function deckSlotsOf(
  state: DeckState,
  slotRun: number | null,
): readonly DeckSlot[] {
  const kind = state.imposition.kind;
  if (kind === undefined) return [];
  const bySlot = slotStandingBySlot(state, kind);
  const deckSlots: DeckSlot[] = [];
  for (const slot of [...bySlot.keys()].sort((a, b) => a - b)) {
    const members = effectiveSlotOrder(
      state.imposition,
      slot,
      [...(bySlot.get(slot) ?? [])].sort(),
    );
    const mode = slotModeOf(state.imposition, slot);
    const allocation =
      mode === "split" ? slotAllocationOf(state, slot, slotRun) : null;
    deckSlots.push({
      slot,
      mode,
      members,
      allocation,
      seams:
        mode === "split" ? placeSeamFractions(allocation, members) : [],
    });
  }
  return deckSlots;
}

/** Every occupied slot's panes, keyed by the slot they actually stand in —
 *  clamped exactly as the strip and `resolvePlacement` clamp it, so a slot
 *  and a placement never disagree about which slot a pane is in.
 *
 *  An ARRIVING pane is not standing ([B08]): it is mounted hidden at the seat
 *  it will take, and the slot divides its run among the members the user
 *  can see. Leaving it out here, at the one place membership is read, is what
 *  keeps every derivation downstream — the order, the allocation, the seams,
 *  the move chords — agreeing that nothing moved when it was appended. */
function slotStandingBySlot(
  state: DeckState,
  kind: NonNullable<DeckState["imposition"]["kind"]>,
): Map<number, string[]> {
  const bySlot = new Map<number, string[]>();
  for (const pane of state.panes) {
    if (pane.slot === undefined) continue;
    if (state.arriving?.[pane.id] === true) continue;
    const slot = clampSlot(kind, pane.slot);
    const members = bySlot.get(slot);
    if (members) members.push(pane.id);
    else bySlot.set(slot, [pane.id]);
  }
  return bySlot;
}

/** One slot's members in the slot's own top-to-bottom order — what
 *  {@link deckSlotsOf} reads for that slot, without building the rest. */
export function slotMembersOf(
  state: DeckState,
  slot: number,
): readonly string[] {
  const kind = state.imposition.kind;
  if (kind === undefined) return [];
  const standing = slotStandingBySlot(state, kind).get(slot);
  if (standing === undefined) return [];
  return effectiveSlotOrder(state.imposition, slot, [...standing].sort());
}

/** The slots Equalize Heights has something to do in: split, with two or more
 *  members standing. A stacked slot draws every member over the same run, and
 *  a lone member takes the whole of it, so neither has a division to write —
 *  the same rule {@link DeckManager.equalizeSlot} refuses on. Ascending. */
export function equalizableSlotsOf(state: DeckState): readonly number[] {
  const kind = state.imposition.kind;
  if (kind === undefined) return [];
  const bySlot = slotStandingBySlot(state, kind);
  return [...bySlot.keys()]
    .filter(
      (slot) =>
        slotModeOf(state.imposition, slot) === "split" &&
        (bySlot.get(slot)?.length ?? 0) >= 2,
    )
    .sort((a, b) => a - b);
}

/**
 * The runs the deck's two kinds of place divide, measured — the pair every
 * allocation is derived against ([P06]).
 *
 * `null` is a canvas with no height to speak of: a place with no run has no
 * allocation, and the frames fall back to the equal division their `var()`
 * fallbacks have always carried.
 *
 * `band` is the one horizontal measurement beside them: the width between the
 * rails, which a pane in bullseye is sized within ({@link bullseyeWidthsOf}).
 * Only the readers that draw or settle that frame give it.
 */
export interface PlaceRuns {
  rail: number | null;
  slot: number | null;
  band?: number | null;
}

/**
 * Whether a place's run has moved far enough since `last` that the deck has to
 * re-derive its allocations — [P11]'s decision, in one place so it can be
 * stated once and tested.
 *
 * A run of `null` on either side means nobody has measured that place yet, and
 * an unmeasured run is not a MOVED one — on either side of the comparison. The
 * answer at boot is that nothing has changed, and the first measurement is
 * what a later comparison is against.
 *
 * The threshold is a whole pixel, the same one the width allocator's own
 * `moves` check uses, because a sub-pixel run change moves nothing anybody
 * draws and re-allocating for it would arm a settle over frames that are
 * already where they belong.
 */
export function placeRunsMoved(last: PlaceRuns, next: PlaceRuns): boolean {
  const moved = (was: number | null, is: number | null): boolean =>
    was !== null && is !== null && Math.abs(is - was) >= 1;
  return moved(last.rail, next.rail) || moved(last.slot, next.slot);
}

/**
 * `isUnboundMember(state, memberId)` — true when the member is a card standing
 * in its UNBOUND form, and its height floor is therefore its own sheet's rather
 * than the ordinary floor its card type declares ([D195], [B01]).
 *
 * The form is DERIVED from what the deck already holds, not stored ([B03]): a
 * pane holding exactly ONE card, whose card type declares
 * {@link CardRegistration.openingForm}, with a sheet reservation STANDING on
 * the member. No binding store is read — binding lives in
 * `cardSessionBindingStore`, which notifies separately, and a slot that
 * re-divides one notify after the card bound is a motion ([F05], [B03]).
 *
 * The invariant it rests on, and the reason the derivation is sound rather
 * than lucky: on the Session card, `session-card.tsx` enrols
 * `reportNaturalHeight` on the PICKER sheet and no other — "No other sheet on
 * this card is enrolled: a blanket reservation would couple the deck's
 * division to the height of content nobody bounded" — so on a card type that
 * declares an opening form, a standing reservation means the opening sheet is
 * up, by that card's own declared rule. A SECOND enrolment on such a card type
 * would break this reading, and this comment is where it collides with the
 * fact that it does.
 *
 * It stands from the hidden sheet's first report until
 * `reserveSheetHeightForCard(cardId, null)` clears it at binding or teardown,
 * which is the span [B02] asks for: the floor is the picker's from its first
 * frame to its last, and the card never grows back to its ordinary floor while
 * the picker is up. The opening BID cannot carry the fact — `sheetClaimWith`
 * clears it on the first report at least as high, which is the picker's own
 * first live report ([F04]).
 *
 * Resolves the member through `state.panes`, so a pinned sidebar member — keyed
 * by componentId rather than by pane id — finds no pane and answers false. No
 * sidebar card type declares an opening form, so that is the right answer
 * rather than a gap.
 */
export function isUnboundMember(state: DeckState, memberId: string): boolean {
  if (state.sheetReservations?.[memberId] === undefined) return false;
  const pane = state.panes.find((p) => p.id === memberId);
  if (pane === undefined || pane.cardIds.length !== 1) return false;
  const card = state.cards.find((c) => c.id === pane.cardIds[0]);
  if (card === undefined) return false;
  return getRegistration(card.componentId)?.openingForm !== undefined;
}

/**
 * Each member of a place, as the allocator reads it: its floor from the stack
 * size policy, and the weight the user's own seam drags stored.
 *
 * A rail member is named by componentId and a slot member by pane id, which
 * is the one thing the two places differ by here — a sidebar card is a
 * singleton, and a slot holds panes that may each be a tab stack.
 *
 * There is nothing above the floor to read, and one narrow exception below it
 * ([B08]). A rail divides its run by the hand's own weights ([B03]), and the
 * one algorithm that reads a card's content height runs on request rather than
 * from a settled mirror of a measurement store. The exception is a member
 * hosting a modal surface that has STATED the height it needs: its floor is
 * the greater of its stack policy's and that reservation, for as long as the
 * sheet is up ([B01]). It stays narrow because the number is DECLARED rather
 * than sampled — only a sheet whose natural height is content-bounded takes
 * one, and it says so at its own call site ([B02]) — so the allocator still
 * reads no measurement it did not ask a surface to vouch for. And a floor is
 * not a target: a member whose stored share already exceeds its reservation
 * does not move ([B07]).
 *
 * A card that is standing UNBOUND declares its own height the same way and
 * reads into the same `Math.max` ([B01]). It used to be read ahead of both of
 * these as an exact height — floor, ceiling, and no share of the run — which
 * is what held a new Session card at its declared number while the slot
 * around it had hundreds of pixels to spare. It is a floor now: the largest
 * thing standing on the member wins, the member keeps its weight, and the
 * measurement that arrives a commit later supersedes the declaration by being
 * larger or by making it moot.
 *
 * And an unbound member reads its stack policy in the UNBOUND form
 * ({@link isUnboundMember}, [D195]), which is the term that used to defeat all
 * of this: the ordinary floor is the TRANSCRIPT's, an unbound card has no
 * transcript, and a 600 read for one held every new Session card above the
 * height its own picker measured. With the unbound policy's zero height floor
 * the ladder is the reservation and the bid, which is to say the picker's own
 * height and nothing else.
 *
 * The one member that reads differently is a FOLDED slot member ([P05]).
 * Its floor is its stack's folded policy, its ceiling is the same number —
 * the two together are what pin it at its tier — and its weight is zero
 * whatever the stored shares say, because a folded card asks for no share of
 * the run. All three are DERIVED from the flag on every allocation, so the
 * stored share is never written from the folded height and comes back the
 * moment the card is open again — unless a seam elsewhere in the same slot
 * is dragged while the card is folded, which re-inverts the WHOLE place's
 * heights ({@link placeSharesFromHeights} through `handleSeamCommit`) and
 * records the tier's fraction for the folded member along with the two the
 * hand actually moved. The floor ladder catches that on the next show — the
 * card comes back at its floor rather than at the share it remembered — so
 * the cost is a forgotten share and never a broken division.
 */
export function placeMembers(
  state: DeckState,
  kind: "rail" | "slot",
  memberIds: readonly string[],
  shares: Readonly<Record<string, number>> | undefined,
): PlaceMember[] {
  // An arriving pane is drawn but not divided ([B08]): the slot's readers
  // already leave it out of `memberIds`, and a caller that hands one in
  // anyway gets the standing members back, so the division never sees it.
  const standing =
    kind === "slot" && state.arriving !== undefined
      ? memberIds.filter((id) => state.arriving?.[id] !== true)
      : memberIds;
  return standing.map((id) => {
    const pane =
      kind === "rail"
        ? findSidebarPane(state, id)
        : state.panes.find((p) => p.id === id);
    const componentIds =
      pane === undefined
        ? []
        : state.cards
            .filter((card) => pane.cardIds.includes(card.id))
            .map((card) => card.componentId);
    // Rails do not fold (`setPaneFolded` refuses one), so this is a
    // slot-only reading and the rail branch is untouched by it.
    const folded = kind === "slot" && pane?.folded === true;
    if (folded) {
      const policy = getStackSizePolicy(componentIds, { folded: true });
      // No reservation is read here, and that is deliberate: a folded card
      // asks for no share of the run and pins at its tier, so a claim on one
      // would be a contradiction rather than a case. A sheet does not stand
      // on a folded card.
      return {
        id,
        floor: policy.min.height,
        ceiling: policy.max?.height ?? policy.min.height,
        weight: 0,
      };
    }
    // An unbound card's DECLARED height is one more contributor to the floor
    // ([B01]), not a band: the member keeps its weight, so a slot with room
    // to spare gives it to the card that can use it. It is read AFTER the
    // folded branch because folding is the stronger statement: a folded card
    // is not showing the sheet the declaration was written for, so its tier
    // wins.
    //
    // The guard is a GUARD rather than a required drop: the height is declared
    // for a card standing alone in a slot member, and a pane that has since
    // gained a second card is a box that has to fit them both. Making the
    // writer drop it on every such transition would put the condition in two
    // places and leave a stale binding wherever one was missed; ignoring it
    // here is the same answer with one reader.
    const declared =
      kind === "slot" && pane?.cardIds.length === 1
        ? state.openingBids?.[id]
        : undefined;
    // An UNBOUND member reads its card type's unbound policy rather than its
    // ordinary one ([B01], [F01]). `getUnboundSizePolicy` answers a ZERO height
    // floor for a card type declaring `unboundWidthPolicy`, so the ladder below
    // collapses to `max(reservation, bid)` — the picker's own height, which is
    // what [D195] decided. The 600 that used to win here is the TRANSCRIPT's
    // floor, and an unbound card has no transcript.
    //
    // Read after the folded branch and on the same one-card guard the declared
    // bid takes, for the same two reasons: folding is the stronger statement,
    // and an unbound height is the one card's own sheet rather than a box that
    // has to fit two.
    const unbound = kind === "slot" && isUnboundMember(state, id);
    // The sheet's claim and the opening bid are the picker's WANT rather than
    // its floor ([B07], [B08]): the height the card asks for when the run has
    // room, paid only after every member's hard floor. A slot too short to
    // pay it gives the card less, and the picker lays out for less — its list
    // gives way — instead of the slot overflowing into a strip with the
    // card's bottom off the canvas.
    //
    // A raised shade's claim is the same kind of want and joins the same
    // `Math.max`: one want per member, the larger of whatever stands on it.
    const floor = getStackSizePolicy(componentIds, { unbound }).min.height;
    const want = Math.max(
      state.sheetReservations?.[id] ?? 0,
      state.shadeReservations?.[id] ?? 0,
      declared ?? 0,
    );
    return {
      id,
      floor,
      ...(want > floor ? { want } : {}),
      weight: railWeightOf(shares, id),
    };
  });
}

/**
 * `railMembersOf(state, side)` — the members standing on one edge, in the
 * rail's own vertical order, each paired with the pane hosting it.
 *
 * The componentIds are sorted into **registration** order before the
 * imposition's stored order is applied. That is `effectiveRailOrder`'s caller
 * contract, and it cannot be met by accident: `findSidebarPanes` walks
 * `state.panes`, the array `activateCard` reorders, so handing its order
 * straight in would make a split rail with no stored order follow the last
 * raise — click the lower member and the two would swap places. Registration
 * is a boot step, so the order this sorts into is fixed for the session.
 *
 * It lives here rather than in the canvas because the allocation needs it and
 * the canvas is not its only reader: a rail's membership is a fact about the
 * deck, and two derivations of it would agree only by luck.
 */
export function railMembersOf(
  state: DeckState,
  side: SidebarSide,
): readonly { componentId: string; paneId: string }[] {
  const pinned = findSidebarPanes(state).filter(({ componentId }) =>
    isSidebarSeated(state.imposition, componentId),
  );
  if (pinned.length === 0) return [];
  const paneByComponentId = new Map(
    pinned.map(({ componentId, pane }) => [componentId, pane]),
  );
  const registered = [...getAllRegistrations().keys()].filter((componentId) =>
    paneByComponentId.has(componentId),
  );
  const members: { componentId: string; paneId: string }[] = [];
  const order = effectiveRailOrder(state.imposition, side, registered);
  for (const componentId of order) {
    const pane = paneByComponentId.get(componentId);
    if (pane === undefined) continue;
    members.push({ componentId, paneId: pane.id });
  }
  return members;
}

/**
 * How one side's rail divides `run` among its members, or `null` when there is
 * nothing to divide: no rail on that side, or a canvas with no run.
 *
 * A rail is always divided ([B01]), so the only question here is whether there
 * is a run and anybody standing in it.
 */
export function railAllocationOf(
  state: DeckState,
  side: SidebarSide,
  run: number | null,
  opts?: { readonly asks?: boolean },
): PlaceAllocation | null {
  if (run === null || !(run > 0)) return null;
  const members = railMembersOf(state, side);
  if (members.length === 0) return null;
  const ids = members.map((member) => member.componentId);
  const placed = placeMembers(state, "rail", ids, state.imposition.rails?.[side]?.shares);
  const rest = allocatePlaceHeights(placed, run, RAIL_SEAM_PX);
  if (opts?.asks === false) return rest;
  // A standing ask, applied over the division at rest ([B18] of
  // `briefs/cycle-click-then-adjust-brief.md`): one member at most, and only
  // while the rail's members are the ones the ask named, in that order — an
  // ask made of another rail is ignored, and the commit that moved the rail
  // drops it (`sweptRailAsks`).
  const asks = state.railAsks;
  if (asks === undefined) return rest;
  for (let k = 0; k < ids.length; k += 1) {
    const ask = asks[ids[k]];
    if (ask === undefined || !sameMembers(ask.members, ids)) continue;
    return applyRailAsk(rest, placed, k, ask.height);
  }
  return rest;
}

function sameMembers(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((id, i) => id === b[i]);
}

/**
 * `state` without any rail ask whose rail has changed under it: an ask
 * stands only while its member stands on a rail of exactly the members it
 * named, in that order ([B18] of `briefs/cycle-click-then-adjust-brief.md`:
 * a change of the rail's members drops the ask). Swept at every commit, as
 * the arriving marks are, so a membership change drops the ask in the commit
 * that made it, and the same members coming back in the same order can never
 * revive an ask nobody pressed for ([B11], [B19]). Identity when nothing is
 * dropped; the field goes away with its last entry.
 */
export function sweptRailAsks(state: DeckState): DeckState {
  const asks = state.railAsks;
  if (asks === undefined) return state;
  const rails = (["left", "right"] as const).map((side) =>
    railMembersOf(state, side).map((member) => member.componentId),
  );
  let kept: Record<string, RailAsk> | null = null;
  for (const [id, ask] of Object.entries(asks)) {
    if (rails.some((ids) => ids.includes(id) && sameMembers(ask.members, ids))) continue;
    kept ??= { ...asks };
    delete kept[id];
  }
  if (kept === null) return state;
  const { railAsks: _dropped, ...rest } = state;
  return Object.keys(kept).length === 0 ? rest : { ...rest, railAsks: kept };
}

/**
 * `railAsks` with `memberId`'s ask set to `height`, or dropped with `null` —
 * the pure half of `DeckManager.setRailAsk`, returned by IDENTITY when nothing
 * changes so the manager can skip the notify, exactly as `sheetReservationsWith`
 * is for a sheet's claim.
 *
 * An ask is dropped rather than set for a height that is not finite and
 * positive, and for a member standing on no SHARED rail: an overflowing rail
 * has nothing to give ([B09]), and a card that is not a seated rail member has
 * no rail to ask. The ask records the rail's members as they stand, which is
 * what {@link railAllocationOf} checks it against later.
 */
export function railAskWith(
  state: DeckState,
  memberId: string,
  height: number | null,
  run: number | null,
): DeckState["railAsks"] {
  const standing = state.railAsks;
  const side = isSidebarSeated(state.imposition, memberId) ? sidebarSide(state.imposition, memberId) : undefined;
  const members = side === undefined ? [] : railMembersOf(state, side).map((m) => m.componentId);
  const rest = side === undefined ? null : railAllocationOf(state, side, run, { asks: false });
  const shared = members.includes(memberId) && rest !== null && rest.standing === "shared";
  if (height === null || !shared || !Number.isFinite(height) || height <= 0) {
    if (standing === undefined || !(memberId in standing)) return standing;
    const { [memberId]: _dropped, ...kept } = standing;
    return Object.keys(kept).length === 0 ? undefined : kept;
  }
  const prior = standing?.[memberId];
  if (prior !== undefined && prior.height === height && sameMembers(prior.members, members)) return standing;
  return { ...standing, [memberId]: { height, members } };
}

/** `railAsks` without any ask of `memberIds` — what a sash release, Resize
 *  Sidebars to Fit and a membership change drop ([B18]). Identity when none of
 *  them held one; `undefined` when the last ask goes. */
export function railAsksWithout(
  railAsks: DeckState["railAsks"],
  memberIds: readonly string[],
): DeckState["railAsks"] {
  if (railAsks === undefined) return railAsks;
  const drop = memberIds.filter((id) => id in railAsks);
  if (drop.length === 0) return railAsks;
  const kept: Record<string, RailAsk> = {};
  for (const [id, ask] of Object.entries(railAsks)) {
    if (!drop.includes(id)) kept[id] = ask;
  }
  return Object.keys(kept).length === 0 ? undefined : kept;
}

/**
 * What a seated rail member can ask for: its height at REST (the stored
 * division, no asks), the most ROOM it could stand at with every neighbour at
 * its floor, its height NOW (the division with asks applied), and whether an
 * ask of its own stands. `null` for a card standing on no shared rail of two
 * or more members, where there is nothing to ask. On an overflow standing the
 * room equals the rest: a strip has nothing to give ([B09]), so only the map
 * gives there ([B04]).
 */
export interface RailRoom {
  readonly rest: number;
  readonly room: number;
  readonly now: number;
  readonly asked: boolean;
}

export function railRoomFor(
  state: DeckState,
  componentId: string,
  run: number | null,
): RailRoom | null {
  if (!isSidebarSeated(state.imposition, componentId)) return null;
  const side = sidebarSide(state.imposition, componentId);
  const members = railMembersOf(state, side).map((m) => m.componentId);
  const k = members.indexOf(componentId);
  if (k < 0 || members.length < 2) return null;
  const rest = railAllocationOf(state, side, run, { asks: false });
  const now = railAllocationOf(state, side, run);
  if (rest === null || now === null) return null;
  const restHeight = rest.heights[k];
  let room = restHeight;
  if (rest.standing === "shared") {
    const placed = placeMembers(state, "rail", members, state.imposition.rails?.[side]?.shares);
    const others = placed.reduce((sum, m, i) => (i === k ? sum : sum + m.floor), 0);
    const ceiling = placed[k]?.ceiling ?? Number.POSITIVE_INFINITY;
    room = Math.max(restHeight, Math.min(ceiling, rest.run - (members.length - 1) * rest.seam - others));
  }
  const ask = state.railAsks?.[componentId];
  return {
    rest: restHeight,
    room,
    now: now.heights[k],
    asked: ask !== undefined && sameMembers(ask.members, members),
  };
}

/** {@link railAllocationOf}'s slot-keyed twin, over a slot's panes and the
 *  gap a slot divides at. */
export function slotAllocationOf(
  state: DeckState,
  slot: number,
  run: number | null,
): PlaceAllocation | null {
  if (run === null || !(run > 0)) return null;
  if (slotModeOf(state.imposition, slot) !== "split") return null;
  const members = slotMembersOf(state, slot);
  if (members.length === 0) return null;
  return allocatePlaceHeights(
    placeMembers(
      state,
      "slot",
      members,
      state.imposition.slots?.[slot]?.shares,
    ),
    run,
    impositionGapPx(),
  );
}

/**
 * A place's allocation as one string — how it stands, and the heights it gave
 * its members, rounded to the pixel they are drawn at.
 *
 * The arrangement signature's rail and slot terms, and the reason they are
 * the HEIGHTS rather than the weights behind them: what a settle interpolates
 * is frames, and a place crossing between sharing its run and stacking a strip
 * moves every one of them without any weight changing at all. Rounding is what
 * keeps sub-pixel allocation arithmetic from arming a settle nobody can see.
 *
 * A place with no allocation — a stack, or an unmeasured run — contributes the
 * empty term, which is what it contributed before allocations existed.
 */
export function placeAllocationTerm(
  allocation: PlaceAllocation | null,
): string {
  return `${allocation?.standing ?? "-"}:${
    allocation?.heights.map((height) => Math.round(height)).join("+") ?? ""
  }`;
}

/** The equal division's seam fractions for `count` members: `j + 1` of `count`,
 *  which is exactly the `var()` fallback every member pin already carries. It
 *  is what a place with no measured run has to answer — there is no run to take
 *  the members' floors and weights against yet, and the frame the browser draws
 *  before the properties land is drawn from the fallbacks anyway. */
function equalSeamFractions(count: number): readonly number[] {
  if (count < 2) return [];
  return Array.from({ length: count - 1 }, (_, j) => (j + 1) / count);
}

/**
 * The seam fractions an allocation means: boundary `j` sits where member
 * `j + 1`'s top is, less the half-seam that member surrendered.
 *
 * The inverse of the pins' own arithmetic, so a fraction published from an
 * allocation lands the frame exactly where the allocation put it ([P07]). An
 * overflowing place has no fractions at all — it publishes strip coordinates
 * instead — and a place with no allocation because its run is not measured yet
 * falls back to the equal division, which is what the frames' `var()` fallbacks
 * draw in that frame anyway.
 */
export function placeSeamFractions(
  allocation: PlaceAllocation | null,
  members: readonly string[],
): readonly number[] {
  if (allocation === null) return equalSeamFractions(members.length);
  if (allocation.standing !== "shared") return [];
  const fractions: number[] = [];
  for (let i = 1; i < allocation.tops.length; i += 1) {
    fractions.push((allocation.tops[i] - allocation.seam / 2) / allocation.run);
  }
  return fractions;
}

/**
 * `slotDrawsSplit(slot)` — whether the slot is DRAWING as a split, which
 * is not the same question as whether `mode` says split.
 *
 * A slot of one renders its member across the whole undivided run, and it
 * does so identically in either mode — membership churn never destroys the
 * arrangement, so a slot that was split and lost a member keeps `mode:
 * "split"` waiting for the member to come back. Nothing about that slot is
 * divided while it stands alone, and anything describing what is ON SCREEN has
 * to say so.
 *
 * It exists as a function because the frames, the seams and the focus walk
 * were each deciding it for themselves and drifted. This is GEOMETRY's
 * question and only geometry's: a lone member takes the undivided run in
 * either mode, and every reader that allocates, pins, or walks bands reads
 * this one answer.
 *
 * **The badges do not read it.** A badge names the arrangement the place is
 * SET to — `slotBadgeFactsOf` asks `slotModeOf` — for the same reason the
 * Layout card's marks do: a slot set to split and standing one card deep is a
 * split slot, the user having just said so, and a badge answering `1` there
 * reported the act as having failed. The two surfaces that once contradicted
 * each other about that lone card now agree in the other direction: both `A`.
 */
export function slotDrawsSplit(deckSlot: DeckSlot): boolean {
  return deckSlot.mode === "split" && deckSlot.members.length >= 2;
}

/** What a slot badge draws for one card: which kind of place it stands in,
 *  how many panes share that place, and — for a split — which band it is. */
export interface SlotBadgeFacts {
  kind: "stack" | "split";
  count: number;
  /** 0-based, front of the run first: a split's topmost band, a stack's
   *  frontmost card. */
  index: number;
}

/**
 * `slotBadgeFactsOf(state, cardId)` — what the card's place is, for the badge
 * that says so. `null` when there is nothing to say: no host pane, or no
 * imposition to stand in.
 *
 * **A place one card deep is still a place**, and it reads `1` — or `A`. The
 * pane's own cluster has said the first since the badge became unconditional
 * there, and a rail row that went blank for the same card said the opposite
 * about it — one surface claiming the card stands somewhere and the other
 * claiming it stands nowhere. The absence also cost the reader the one case
 * where the badge is a door worth opening: a lone card is exactly the card
 * whose place can still be split, and a row with no badge on it gives no hint
 * that it can.
 *
 * **The kind is the arrangement the place is SET to, not what the geometry is
 * drawing** — `slotModeOf`, never {@link slotDrawsSplit}. Splitting a slot
 * that holds one card is a legal act committing `mode: "split"`, and a badge
 * gated on a second member left the masthead reading `1` afterwards: the user
 * pressed Split, nothing on the badge moved, and the letter arrived only when
 * a neighbour did. The arrangement is the fact this badge is for; the
 * undivided run a lone member takes is geometry's business, and geometry says
 * so by drawing the one card across the whole slot.
 *
 * Read over {@link deckSlotsOf} and nothing else, which is the deck's one
 * reading of its slots — so a rail row and the pane's own cluster cannot
 * disagree about which member is at which index.
 *
 * **Rails are deliberately out of reach here, and do not need to be in it.**
 * `DeckManager.assignCardsToSlots` and `movePaneToSlot` both refuse a
 * sidebar-hosted pane, so a rail pane carries no `slot` and can never appear in
 * a slot; the rails' own membership lives behind `sidebarRailsOf`, which is
 * module-private to `components/chrome/deck-canvas.tsx` and reads the boot-time
 * card registry rather than deck state — not something a pure `(state, cardId)`
 * selector can call without dragging the registry into this layer. It would buy
 * nothing either way: the only sidebar-hosted cards are the rail, Jots, and
 * Overview, none of which is a Session row, and a rail member's badge is
 * already drawn on its own pane from `sidebarStack`.
 */
export function slotBadgeFactsOf(
  state: DeckState,
  cardId: string,
): SlotBadgeFacts | null {
  const host = state.panes.find((pane) => pane.cardIds.includes(cardId));
  if (host === undefined) return null;
  // The badge is about membership and standing, never about heights, so it
  // reads the members alone rather than allocating a run it does not have.
  const kind = state.imposition.kind;
  if (kind === undefined || host.slot === undefined) return null;
  const members = slotMembersOf(state, clampSlot(kind, host.slot));
  if (!members.includes(host.id)) return null;
  const count = members.length;
  // Where the card stands in its place, for BOTH kinds. A stack answered 0
  // flat once, which meant every row of a three-deep slot drew the same badge
  // and the one thing a reader of a list wants to know — which of these is in
  // front — was the one thing it would not say.
  //
  // Read through `slotMoveOrder` rather than off `slot.members`, because
  // for a stack those are different orders and only one of them is visible:
  // members is the split band order (panes sorted by id), while a stack's only
  // perceptible ordering is z. It is also the order *Move Up in Slot*
  // walks, so the marked end and the direction that verb travels agree by
  // construction rather than by two functions happening to match.
  const index = Math.max(slotMoveOrder(state, host.id).indexOf(host.id), 0);
  const split =
    slotModeOf(state.imposition, clampSlot(kind, host.slot)) === "split";
  return { kind: split ? "split" : "stack", count, index };
}

/**
 * `slotMoveOrder(state, paneId)` — the sequence a move-in-slot verb walks
 * for the pane, or empty when the pane stands in no slot.
 *
 * Split, that is the slot's member order, top to bottom. Stacked, nothing is
 * above anything — every member draws the same rect — so the only ordering the
 * user can see is z, reversed so index 0 is the front and "up" is one index
 * earlier in both arrangements.
 *
 * One reading, because two callers ask: `DeckManager.moveInSlot` performs the
 * move, and the menu's `slot` fact says whether the move would be refused. A
 * fact derived from a second walk would disagree with the verb exactly at the
 * ends, which is the only place either answer is interesting.
 */
export function slotMoveOrder(
  state: DeckState,
  paneId: string,
): readonly string[] {
  const kind = state.imposition.kind;
  if (kind === undefined) return [];
  const pane = state.panes.find((p) => p.id === paneId);
  if (pane?.slot === undefined) return [];
  const slot = clampSlot(kind, pane.slot);
  if (slotModeOf(state.imposition, slot) === "split") {
    return slotMembersOf(state, slot);
  }
  return state.panes
    .filter((p) => p.slot !== undefined && clampSlot(kind, p.slot) === slot)
    .map((p) => p.id)
    .reverse();
}

/**
 * `countWorkCards(state)` — how many cards the user is working in, i.e. every
 * card that is not a rail. The sidebar cards are app furniture (they open by
 * factory default), so anything asking "does this deck hold work yet" — the
 * setup wizard's "start a session" step, the copy that reads a deck as busy —
 * counts through here rather than off `state.cards.length`.
 */
export function countWorkCards(state: DeckState): number {
  return state.cards.filter((c) => !isSidebarCard(c.componentId)).length;
}

/** One member of a side's rail, in the rail's own vertical order: the order the
 *  imposition records, falling back to registration order — never z-order. */
export interface SidebarRailMember {
  componentId: string;
  paneId: string;
}

/**
 * A side's rail: the pinned sidebar panes standing on it, the width they share,
 * and how they stand against one another.
 *
 * They divide the run at `seams`, always, and every one is visible ([B01]).
 */
export interface SidebarRail {
  side: SidebarSide;
  width: number;
  members: readonly SidebarRailMember[];
  /** Where the gaps fall, as fractions of the run: `members.length - 1`
   *  values. */
  seams: readonly number[];
  /** How the rail divides its run among its members, or `null` on a canvas
   *  with no measured run. */
  allocation: PlaceAllocation | null;
}

/**
 * The rails standing on the deck's edges, at most one per side — the picture
 * the band is inset from, and the order each side's members stand in.
 *
 * Same-side cards share ONE rail, so a side contributes one width however many
 * cards stand on it: the widest member's render width, since a rail narrower
 * than a member would run the chain under the edge that member paints.
 *
 * The componentIds are sorted into **registration** order before the
 * imposition's stored order is applied. That is `effectiveRailOrder`'s caller
 * contract, and it cannot be met by accident: `findSidebarPanes` walks
 * `state.panes`, the array `activateCard` reorders, so handing its order
 * straight in would make a split rail with no stored order follow the last
 * raise — click the lower member and the two would swap places. Registration is
 * a boot step, so the order this sorts into is fixed for the session.
 */
export function sidebarRailsOf(
  state: DeckState,
  runs: PlaceRuns,
): readonly SidebarRail[] {
  const paneById = new Map(state.panes.map((pane) => [pane.id, pane]));
  const rails: SidebarRail[] = [];
  for (const side of ["left", "right"] as const) {
    const order = railMembersOf(state, side);
    if (order.length === 0) continue;
    let width = 0;
    const members: SidebarRailMember[] = [];
    for (const { componentId, paneId } of order) {
      const pane = paneById.get(paneId);
      if (pane === undefined) continue;
      width = Math.max(width, paneRenderWidthOf(state, pane));
      members.push({ componentId, paneId: pane.id });
    }
    if (members.length === 0) continue;
    const allocation = railAllocationOf(state, side, runs.rail);
    rails.push({
      side,
      width,
      members,
      allocation,
      seams:
        placeSeamFractions(
          allocation,
          members.map((member) => member.componentId),
        ),
    });
  }
  return rails;
}
