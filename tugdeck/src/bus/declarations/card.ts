/**
 * What the shell and one body tell each other about the body's card.
 *
 * The shell's: `card.context` is the card's place in the shell's deck
 * (`cardContextFor` in `lib/body-shell.ts`). `card.crossing` is the crossing
 * its pane stands under, which moves with every mark a fold or settle
 * writes, so it travels apart from the context and never resends it.
 * `card.inspected` says a devtools card follows the card, and
 * `devtools.inspection` is what a devtools card is shown of the card it
 * follows.
 *
 * The card's, set by its body (`body/body-publisher.ts`) and read in the
 * shell with `getFor`: what the card shows the chrome (`card.facts`), what
 * the chrome asks of it synchronously at gesture time (`card.holds`), the
 * room it asks for (`card.reservations`), the rail height it asks for
 * (`card.railAsk`), the surface it raises past its content box, its first
 * painted frame, its cold restore, its content reading, its keyboard-focus
 * paint, and its session inspection. The ones a page holds only while it
 * stands clear when the shell detaches the card; the rest stand until the
 * reloaded page replaces them.
 *
 * One pair goes both ways: a rail card's page asks for a member height with
 * `card.railAsk`, and the shell tells the card its room — its height at
 * rest, the most it could stand at, its height now, and whether an ask of
 * its stands — with `card.railRoom`, so the card knows its room before it
 * asks and nothing is settled in a second pass after the rail has moved.
 *
 * The orders a reader relies on are declared with `after`, not left to
 * declaration order: `card.painted` goes after `card.facts`, so a body that
 * attaches sends its facts first (and the shell's paint gate waits for the
 * facts besides), and `card.context` goes after `card.crossing`, so a body
 * reads its crossing before its context.
 *
 * A card's move and resize reach its body as counts in its context
 * (`geometry`), which the body's deck fires its lifecycle events from as
 * they rise: the same place the card learns its fold and its key state.
 *
 * @module bus/declarations/card
 */

import type { CardIdentityFacts } from "../../card-registry";
import type { RailRoom } from "../../deck-store-selectors";
import type { CardMastheadPayload } from "../../lib/card-title-store";
import type { CrossingMirror } from "../../lib/fold-crossing";
import type { PaneTitleBarItem } from "../../lib/pane-title-bar-items-store";
import type { TelemetryInspection } from "../../lib/telemetry-inspection-store";
import { arr, bool, literal, nullable, num, obj, opaque, optional, rec, str } from "../codec";
import { defineSharedStore } from "../shared-store";

/** A card's place in the shell's deck, as its body reads it. */
export interface CardContextValue {
  folded: boolean;
  arriving: boolean;
  firstResponderCardId: string | null;
  /**
   * Whether the card is its own workspace's focused card: the deck's first
   * responder while its workspace is shown, and the card its workspace was
   * left focused on while it is parked. A parked card is not told it lost
   * focus, so its deck still names its pane active; its activation notices
   * read `firstResponderCardId`, which is the keyboard's.
   */
  focused: boolean;
  /**
   * Whether the card's pane is its own workspace's focused pane, whichever of
   * the pane's cards is active — shown or parked, by the same rule as
   * `focused`. A body draws its focused look from this (the frame's
   * `data-focused`): a page is seen only while its card is its pane's active
   * one, so a hidden tab sibling draws the look it will be seen with, and a
   * tab switch — the host trading which sibling is opaque — shows the
   * arriving card's tab lit from its first frame, not one frame of it dim
   * while the shell's word reaches its page (`at0746`). A switch back to a
   * parked workspace shows it lit as it was left.
   */
  paneFocused: boolean;
  layerShown: boolean;
  spaceId: string | null;
  /**
   * The deck edge a rail card stands pinned to. Absent for a card that is not
   * a pinned rail — a content card, or a rail dragged loose — which paints
   * the content surface; a pinned rail paints the rail's own.
   */
  railSide?: "left" | "right";
  /**
   * Whether the card stands in the deck's flow strip: the deck is in flow and
   * the card's pane holds a slot. Absent for a card that does not — a rail,
   * a free pane, a deck in fit — and its page then never hands a swipe to the
   * strip (`body/body-swipe-claim.ts`).
   */
  inFlow?: boolean;
  /**
   * How many moves and resizes the shell's deck has committed for the card
   * since its body attached. A body fires `cardDidResize`, then `cardDidMove`,
   * for each that rose over the context before; the first context a page
   * reads sets the baseline and fires nothing.
   */
  geometry: CardGeometryCounts;
}

/** The counts of a card's committed moves and resizes, as `card.context` carries them. */
export interface CardGeometryCounts {
  moves: number;
  resizes: number;
}

/** No move and no resize yet. */
export const NO_CARD_GEOMETRY: CardGeometryCounts = { moves: 0, resizes: 0 };

/** The context before the shell's has arrived: an unfolded card, nobody key, its layer hidden. */
export const NO_CARD_CONTEXT: CardContextValue = {
  folded: false,
  arriving: false,
  firstResponderCardId: null,
  focused: false,
  paneFocused: false,
  layerShown: false,
  spaceId: null,
  geometry: NO_CARD_GEOMETRY,
};

/**
 * The crossing the card's pane stands under — a fold, a settle's height
 * tween, a sash drag — written into the card's body so it holds its card
 * root through it, as the shell holds an in-document card's. `card.context`
 * names it in `after`, so a body that attaches reads its crossing first.
 */
export const cardCrossing = defineSharedStore<CrossingMirror | null>({
  key: "card.crossing",
  owner: "shell",
  scope: { card: true },
  codec: nullable(
    obj({
      still: nullable(num),
      settled: bool,
      width: bool,
      heightFree: bool,
      fold: nullable(num),
      held: rec(str),
    }),
  ),
  initial: null,
});

export const cardContext = defineSharedStore<CardContextValue>({
  key: "card.context",
  owner: "shell",
  scope: { card: true },
  after: [cardCrossing],
  codec: obj({
    folded: bool,
    arriving: bool,
    firstResponderCardId: nullable(str),
    focused: bool,
    paneFocused: bool,
    layerShown: bool,
    spaceId: nullable(str),
    railSide: optional(literal("left", "right")),
    inFlow: optional(bool),
    geometry: obj({ moves: num, resizes: num }),
  }),
  initial: NO_CARD_CONTEXT,
});

/**
 * The theme the card's body wears: its own workspace's, projected by the
 * shell, never the theme on screen. A parked body keeps its workspace's
 * look while another workspace's theme is shown, so the switch back shows
 * it in its own tint from the first frame. Null until the shell has
 * projected one.
 */
export const cardTheme = defineSharedStore<string | null>({
  key: "card.theme",
  owner: "shell",
  scope: { card: true },
  codec: nullable(str),
  initial: null,
});

// ---- The card's own ----

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A card's masthead, as `cardTitleStore` holds one: anything with a `kind`. */
export const cardMasthead = opaque(
  (v: unknown): v is CardMastheadPayload => isRecord(v) && typeof v.kind === "string",
  { kind: "document-masthead" } as unknown as CardMastheadPayload,
);

/** What a card holds, as a live identity resolver answers it. */
export const cardIdentity = opaque(
  (v: unknown): v is CardIdentityFacts => isRecord(v) && typeof v.title === "string",
  { title: "" },
);

/** What a card shows the chrome about itself. */
export interface CardFactsValue {
  title: string;
  masthead: CardMastheadPayload | null;
  /** The session phase key `useSessionPhase` computes (`SessionPhaseKey`), or null with no session. */
  activity: string | null;
  /** What the card holds, as its own page's live identity resolver answers, or null. */
  identity: CardIdentityFacts | null;
  /** The controls the card contributes to its pane's title bar, each enabled as its own chain answers. */
  titleBar: PaneTitleBarItem[] | null;
  /** Whether the card's session is mid-turn. */
  canInterrupt: boolean;
  /** Whether the card's session has been compacted. */
  compacted: boolean;
  /**
   * The folders the card's session may read and write beyond its project
   * directory, as its metadata store holds them (`additionalDirectories`):
   * the Session Summary's Directories row reads them from here for a body
   * card. Empty with no session, or none granted.
   */
  directories: string[];
  /**
   * Whether the card's page is dormant: hidden past its delay, its session
   * subscription dropped, until it has caught up on being shown.
   */
  dormant: boolean;
}

export const cardFacts = defineSharedStore<CardFactsValue | null>({
  key: "card.facts",
  owner: "card",
  scope: { card: true },
  codec: nullable(
    obj({
      title: str,
      masthead: nullable(cardMasthead),
      activity: nullable(str),
      identity: nullable(cardIdentity),
      titleBar: nullable(
        arr(
          opaque((v: unknown): v is PaneTitleBarItem => isRecord(v) && typeof v.commandId === "string", {
            commandId: "",
          }),
        ),
      ),
      canInterrupt: bool,
      compacted: bool,
      directories: arr(str),
      dormant: bool,
    }),
  ),
  initial: null,
});

/** What the chrome asks of the card synchronously at gesture time, and what holds it. */
export interface CardHoldsValue {
  /** The card's close advice: true when a close need not confirm. */
  waive: boolean;
  /** The card's fold guard: true when a fold may proceed. */
  guarded: boolean;
  /** Whether the card's close guard would ask, or null when it registered none. */
  closeGuardAsks: boolean | null;
  /**
   * Whether `closeGuardAsks` is the guard's answer: false while the page is
   * still learning it — a page brought back after an eviction, reading back
   * what the evicted page set aside. On a card with no guard, whether its
   * page has painted: by then a guard would stand, so none is the answer.
   */
  closeGuardAnswered: boolean;
  /** The modal run holding the card — `/compact` in flight — or null. */
  modalHold: { reason: string; admitsFold: boolean } | null;
  /** Whether a chord capture is armed in the card, which parks the host's menu bar. */
  captureArmed: boolean;
}

/** The holds before the card's page has said: the answers an in-shell card gives. */
export const NO_CARD_HOLDS: CardHoldsValue = {
  waive: false,
  guarded: true,
  closeGuardAsks: null,
  closeGuardAnswered: false,
  modalHold: null,
  captureArmed: false,
};

export const cardHolds = defineSharedStore<CardHoldsValue>({
  key: "card.holds",
  owner: "card",
  scope: { card: true },
  clearOnDetach: true,
  codec: obj({
    waive: bool,
    guarded: bool,
    closeGuardAsks: nullable(bool),
    closeGuardAnswered: bool,
    modalHold: nullable(obj({ reason: str, admitsFold: bool })),
    captureArmed: bool,
  }),
  initial: NO_CARD_HOLDS,
});

/**
 * Whether the card's close asks on the word of a page that is gone: a page
 * that said its guard would ask, then was evicted. The detach clears that
 * page's `card.holds` with everything else it held, but the card's close must
 * still ask, so the shell keeps the word — and persists it, so a shell reload
 * reads it back — until the card's next page has answered for itself
 * (`closeGuardAnswered`), either way.
 */
export const cardGuardAsks = defineSharedStore<boolean>({
  key: "card.guardAsks",
  owner: "shell",
  scope: { card: true },
  codec: bool,
  initial: false,
});

/**
 * The room the card asks of its pane: a sheet's floor, the opening bid of an
 * arriving card, and a raised shade's want. Each is already the MEMBER's
 * height — the deck's chrome added — so the shell only names the member.
 */
export interface CardReservationsValue {
  sheetPx: number | null;
  openingBidPx: number | null;
  shadePx: number | null;
}

export const cardReservations = defineSharedStore<CardReservationsValue>({
  key: "card.reservations",
  owner: "card",
  scope: { card: true },
  codec: obj({ sheetPx: nullable(num), openingBidPx: nullable(num), shadePx: nullable(num) }),
  initial: { sheetPx: null, openingBidPx: null, shadePx: null },
});

/**
 * A surface a body asks to have drawn over the deck: one that stands
 * outside its card's content box, which is all a body's viewport is. The
 * body keeps rendering it, hidden, and the overlay draws `html` — the
 * surface's content as the body rendered it — in a panel of `className`
 * placed as `placement` says. Absent or `line`, the panel hangs off the line
 * at `lineY`, centred on `anchorX` and kept inside its card's pane. `beside`
 * stands it beside the pane, on the side with room, its top at `lineY`,
 * bounded by the visible canvas and scrolling inside itself; `growth` and
 * `anchorX` play no part in it. Coordinates are the body's viewport points.
 * `scroll` is where each scroller in the content stood when it was first
 * drawn, by its child-index path. The shell hears it as `card.surface` and
 * relays it, with the card's rest geometry, as `overlay.surfaces`.
 */
export interface CardSurface {
  title: string;
  className: string;
  growth: "up" | "down";
  anchorX: number;
  lineY: number;
  placement?: CardSurfacePlacement;
  html: string;
  scroll: Array<{ path: number[]; top: number }>;
}

/** Where a drawn surface's panel stands: hung off its line, or beside its card's pane. */
export type CardSurfacePlacement = "line" | "beside";

/** A {@link CardSurface} on the bus. */
export const cardSurfaceCodec = obj({
  title: str,
  className: str,
  growth: literal("up", "down"),
  anchorX: num,
  lineY: num,
  placement: optional(literal("line", "beside")),
  html: str,
  scroll: arr(obj({ path: arr(num), top: num })),
});

/** What the card raises past its content box — the Z2 placard — for the overlay to draw over the deck. */
export const cardSurface = defineSharedStore<CardSurface | null>({
  key: "card.surface",
  owner: "card",
  scope: { card: true },
  clearOnDetach: true,
  codec: nullable(cardSurfaceCodec),
  initial: null,
});

/**
 * A transient mark a body draws over the deck at an exact place: a cycle
 * map tile's hover copy, which must lie over its tile in register and may
 * run past the card's edge. It takes no pointer and asks for nothing: the
 * overlay draws `html` inside a box of class `className` with inline
 * `style`, its corner at (`x`, `y`) in the body's viewport points, and takes
 * it down when the body sends null or the card moves.
 */
export interface CardFloat {
  html: string;
  className: string;
  style: string;
  x: number;
  y: number;
}

/** A {@link CardFloat} on the bus. */
export const cardFloatCodec = obj({ html: str, className: str, style: str, x: num, y: num });

/** What the card floats over the deck — a hover copy — for the overlay to draw. */
export const cardFloat = defineSharedStore<CardFloat | null>({
  key: "card.float",
  owner: "card",
  scope: { card: true },
  clearOnDetach: true,
  codec: nullable(cardFloatCodec),
  initial: null,
});

/** The card's first frame of content has gone to the compositor, set after the facts it was drawn with. */
export const cardPainted = defineSharedStore<boolean>({
  key: "card.painted",
  owner: "card",
  scope: { card: true },
  after: [cardFacts],
  clearOnDetach: true,
  codec: bool,
  initial: false,
});

/** A body's cold restore as the restore gate counts it: still to come, or holding the gate. */
export type RestoreHoldState = "waiting" | "holding";

/** The card's cold restore as the restore gate counts it: still to come, holding, or nothing. */
export const cardRestoreHold = defineSharedStore<RestoreHoldState | null>({
  key: "card.restoreHold",
  owner: "card",
  scope: { card: true },
  clearOnDetach: true,
  codec: nullable(literal("waiting", "holding")),
  initial: null,
});

/** A rail card's content height and what its scroller shows, for the shell's Resize Sidebars to Fit. */
export const cardContent = defineSharedStore<{ content: number; shown: number } | null>({
  key: "card.content",
  owner: "card",
  scope: { card: true },
  codec: nullable(obj({ content: num, shown: num })),
  initial: null,
});

/**
 * The member height a seated rail card asks for, in layout px, or null when
 * it asks nothing and the rail's division stands. The shell holds it beside
 * the imposition and pays it out of its neighbours' slack when the rail's
 * shares become heights (`DeckManager.setRailAsk`); it is cleared with the
 * page when the shell detaches the card.
 */
export const cardRailAsk = defineSharedStore<number | null>({
  key: "card.railAsk",
  owner: "card",
  scope: { card: true },
  clearOnDetach: true,
  codec: nullable(num),
  initial: null,
});

/**
 * The card width, in layout px, that holds the card's widest figure, or null
 * with no figure to hold (`lib/figure-width.ts`). The shell sizes a card in
 * bullseye by it, and reads it nowhere else.
 */
export const cardFigureWidth = defineSharedStore<number | null>({
  key: "card.figureWidth",
  owner: "card",
  scope: { card: true },
  clearOnDetach: true,
  codec: nullable(num),
  initial: null,
});

/**
 * A seated rail member's room, as the shell reads it (`CardDeck.railRoomOf`):
 * its height at rest, the most it could stand at with every neighbour at its
 * floor, its height now, whether an ask of its stands, and where its top edge
 * holds (`below`, `last`). Null for a card
 * that is not a seated member of a shared rail. Set beside `card.context`,
 * on every deck change and at a page's hello.
 */
export const cardRailRoom = defineSharedStore<RailRoom | null>({
  key: "card.railRoom",
  owner: "shell",
  scope: { card: true },
  codec: nullable(obj({ rest: num, room: num, now: num, asked: bool })),
  initial: null,
});

/** Whether the card's page paints keyboard-focus mode, once its focus engine stands; null before. */
export const cardKbfPaint = defineSharedStore<boolean | null>({
  key: "card.kbfPaint",
  owner: "card",
  scope: { card: true },
  codec: nullable(bool),
  initial: null,
});

const inspection = nullable(
  opaque(
    (v: unknown): v is TelemetryInspection =>
      isRecord(v) && typeof v.cardId === "string" && isRecord(v.fields) && isRecord(v.state),
    { cardId: "", name: "", fields: {}, state: {} } as unknown as TelemetryInspection,
  ),
);

/** The card's session inspection, published while `card.inspected` says a devtools card follows it. */
export const cardInspection = defineSharedStore<TelemetryInspection | null>({
  key: "card.inspection",
  owner: "card",
  scope: { card: true },
  clearOnDetach: true,
  codec: inspection,
  initial: null,
});

// ---- The shell's, for the devtools card ----

/** Whether a devtools card follows the card, so it publishes its inspection. */
export const cardInspected = defineSharedStore<boolean>({
  key: "card.inspected",
  owner: "shell",
  scope: { card: true },
  codec: bool,
  initial: false,
});

/**
 * The inspection of the card a devtools card follows, or null when it follows
 * none that publishes. The shell sets the followed card's replica as it
 * stands, and a replica keeps its object until its value moves, so identity
 * is the change.
 */
export const devtoolsInspection = defineSharedStore<TelemetryInspection | null>({
  key: "devtools.inspection",
  owner: "shell",
  scope: { card: true },
  equals: (a, b) => a === b,
  codec: inspection,
  initial: null,
});
