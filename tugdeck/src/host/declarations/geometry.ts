/**
 * Placement and gestures: the messages that say where every card's view is
 * and what the host carries in its hand.
 *
 * Every message here is typed field by field ([B02]): its codec names each
 * field the writer writes and the reader reads, a field the writer always
 * writes is required, and a payload that does not decode is refused whole —
 * by the page that wrote it in a dev or test build (`postToHost`), and by
 * the host's `Decodable` twin in `HostMessages.swift`, never defaulted field
 * by field.
 *
 * @module host/declarations/geometry
 */

import { INVALID, arr, bool, literal, nullable, num, obj, oneOf, opaque, optional, str, type Codec } from "../../bus/codec";
import type { ResizeEdge } from "../../bus/declarations/pane";
import type { CardPlan } from "../../lib/card-plan";
import type { CardInsets, PlaceCards } from "../../lib/card-placement";
import type { CardGestureReport } from "../../lib/host-card-gesture";
import type { RailTravel, RailWidthLimits } from "../../lib/rail-width";
import { defineToHost, defineToPage } from "../declare";

const rect = obj({ x: num, y: num, width: num, height: num });
const point = obj({ x: num, y: num });

/** A flag the writer sets only when it is true: `true`, or absent. */
const trueFlag: Codec<true | undefined> = optional(opaque((value: unknown): value is true => value === true, true));

const edge: Codec<ResizeEdge> = literal("n", "s", "e", "w", "nw", "ne", "sw", "se");

/** Exactly two numbers: a beat's start and end opacity. */
const pair: Codec<readonly [number, number]> = {
  decode: (value) => {
    if (!Array.isArray(value) || value.length !== 2) return INVALID;
    const [a, b] = value as unknown[];
    const da = num.decode(a);
    const db = num.decode(b);
    return da === INVALID || db === INVALID ? INVALID : [da, db];
  },
  sample: [0, 1],
};

const cardInsets: Codec<CardInsets> = obj({ top: num, right: num, bottom: num, left: num });

const railTravelCodec: Codec<RailTravel> = oneOf(
  obj({ kind: literal("fit"), fraction: num, slotWidth: num }),
  obj({ kind: literal("flow") }),
);

const railLimits: Codec<RailWidthLimits> = obj({ min: num, max: num });

const cardPlanCodec: Codec<CardPlan> = obj({
  planId: num,
  startWallMs: num,
  solves: bool,
  cards: arr(
    obj({
      cardId: str,
      landing: rect,
      crossing: optional(obj({ width: num, height: num })),
      arrives: trueFlag,
      beats: arr(
        obj({
          kind: literal("depart", "room", "shrink", "move", "grow", "arrive"),
          delayMs: num,
          durationMs: num,
          from: rect,
          to: rect,
          opacity: optional(pair),
          progress: arr(num),
          easing: optional(literal("linear", "ease", "ease-in", "ease-out", "ease-in-out")),
        }),
      ),
    }),
  ),
});

const placeCardsCodec: Codec<PlaceCards> = obj({
  apron: num,
  canvas: nullable(rect),
  zoom: num,
  gap: num,
  cards: arr(
    obj({
      cardId: str,
      x: num,
      y: num,
      width: num,
      height: num,
      view: rect,
      insets: cardInsets,
      shell: arr(rect),
      visible: bool,
      spaceId: optional(str),
      staged: bool,
      title: str,
      kind: str,
      folded: trueFlag,
      sibling: trueFlag,
      z: num,
      grips: arr(edge),
      free: bool,
      min: obj({ width: num, height: num }),
      maxHeight: optional(num),
      planId: optional(num),
      rail: optional(obj({ side: literal("left", "right"), index: num })),
      railTravel: optional(railTravelCodec),
    }),
  ),
  rails: obj({ left: optional(railLimits), right: optional(railLimits) }),
  band: obj({ band: num, flow: nullable(obj({ offset: num, strip: num })) }),
  held: optional(arr(str)),
  spaces: arr(obj({ id: str, theme: nullable(str), focusedCardId: nullable(str) })),
  activeSpaceId: str,
});

/** A card's page has taken a title-bar or grip press for the host to carry (`body-chrome.ts`). */
export interface CardGestureBegin {
  readonly phase: "begin";
  readonly kind: "move" | "resize" | "rail";
  /** The edge or corner a resize is from; a resize without one is refused by the host. */
  readonly edge?: ResizeEdge;
  /** Where the press landed, in the page's viewport. */
  readonly x: number;
  readonly y: number;
  readonly meta: boolean;
  readonly alt: boolean;
  /** A rail's edge: how long a release past a limit springs back, ms, at the
   *  page's timing scale; 0 under reduced motion or a scale of zero. */
  readonly springMs?: number;
}

const cardGestureBeginCodec: Codec<CardGestureBegin> = obj({
  phase: literal("begin"),
  kind: literal("move", "resize", "rail"),
  edge: optional(edge),
  x: num,
  y: num,
  meta: bool,
  alt: bool,
  springMs: optional(num),
});

const SAMPLE_RECT = { x: 121, y: 96, width: 398, height: 483 };

/** A sample card's stage facts: a rail member (`c1`) names no workspace; `c5` is the parked workspace's. */
function sampleStage(cardId: string): { spaceId?: string; staged: boolean; title: string; kind: string; folded?: true } {
  if (cardId === "c1") return { staged: true, title: "Files", kind: "files" };
  if (cardId === "c5") return { spaceId: "s2", staged: true, title: "Notes", kind: "text", folded: true };
  return { spaceId: "s1", staged: cardId !== "c2", title: "Session", kind: "session" };
}

const SAMPLE_SPACES = [
  { id: "s1", theme: "ironclad", focusedCardId: "c3" },
  { id: "s2", theme: null, focusedCardId: null },
];

export const placeCardsToHost = defineToHost<PlaceCards>({
  name: "placeCards",
  from: "shell",
  codec: placeCardsCodec,
  samples: [
    {
      apron: 10,
      canvas: { x: 0, y: 28, width: 1440, height: 872 },
      zoom: 1,
      gap: 15,
      cards: [
        {
          cardId: "c1",
          ...SAMPLE_RECT,
          ...sampleStage("c1"),
          view: { x: 111, y: 86, width: 418, height: 503 },
          insets: { top: 10, right: 10, bottom: 10, left: 10 },
          shell: [{ x: 117, y: 96, width: 8, height: 483 }],
          visible: true,
          z: 1,
          grips: ["e", "s", "se"],
          free: true,
          min: { width: 240, height: 160 },
          rail: { side: "left", index: 0 },
        },
        {
          cardId: "c3",
          ...SAMPLE_RECT,
          ...sampleStage("c3"),
          view: { x: 111, y: 86, width: 419, height: 503 },
          insets: { top: 10, right: 10.5, bottom: 10, left: 10 },
          shell: [],
          visible: true,
          z: 2,
          grips: ["s", "e"],
          free: false,
          min: { width: 400, height: 145 },
          maxHeight: 820,
          planId: 12,
          railTravel: { kind: "fit", fraction: 0.5, slotWidth: 400 },
        },
        {
          cardId: "c2",
          ...SAMPLE_RECT,
          ...sampleStage("c2"),
          view: { x: 111, y: 86, width: 418, height: 503 },
          insets: { top: 10, right: 10, bottom: 10, left: 10 },
          shell: [],
          visible: false,
          sibling: true,
          z: 1,
          grips: [],
          free: false,
          min: { width: 0, height: 0 },
          railTravel: { kind: "flow" },
        },
        {
          cardId: "c5",
          ...SAMPLE_RECT,
          ...sampleStage("c5"),
          view: { x: 111, y: 86, width: 418, height: 503 },
          insets: { top: 10, right: 10, bottom: 10, left: 10 },
          shell: [],
          visible: false,
          z: 0,
          grips: [],
          free: false,
          min: { width: 0, height: 0 },
        },
        {
          cardId: "c4",
          ...SAMPLE_RECT,
          ...sampleStage("c4"),
          view: { x: 111, y: 86, width: 418, height: 503 },
          insets: { top: 10, right: 10, bottom: 10, left: 10 },
          shell: [],
          visible: false,
          z: 3,
          grips: [],
          free: false,
          min: { width: 0, height: 0 },
        },
      ],
      rails: { left: { min: 320, max: 675 } },
      band: { band: 980, flow: null },
      held: ["c1"],
      spaces: SAMPLE_SPACES,
      activeSpaceId: "s1",
    },
    { apron: 10, canvas: null, zoom: 1.25, gap: 5, cards: [], rails: {}, band: { band: 0, flow: null }, spaces: [], activeSpaceId: "" },
  ],
  refused: [
    [{ cardId: "c1" }],
    { apron: 10, canvas: null, zoom: 1 },
    {
      apron: 10,
      canvas: null,
      zoom: 1,
      cards: [
        {
          cardId: "c1",
          ...SAMPLE_RECT,
          ...sampleStage("c1"),
          view: SAMPLE_RECT,
          insets: { top: 0, right: 0, bottom: 0, left: 0 },
          shell: [],
          visible: true,
          z: 1,
          grips: ["middle"],
          free: true,
          min: { width: 0, height: 0 },
        },
      ],
    },
  ],
});

export const cardGestureToHost = defineToHost<CardGestureBegin>({
  name: "cardGesture",
  from: "body",
  codec: cardGestureBeginCodec,
  samples: [
    { phase: "begin", kind: "move", x: 140, y: 12, meta: false, alt: false },
    { phase: "begin", kind: "resize", edge: "e", x: 518, y: 300, meta: false, alt: true },
    { phase: "begin", kind: "rail", edge: "e", x: 300, y: 400, meta: false, alt: false, springMs: 220 },
  ],
  refused: [
    null,
    { phase: "begin", kind: "move", meta: false, alt: false },
    { phase: "begin", kind: "fling", x: 1, y: 2, meta: false, alt: false },
  ],
});

/** `claimSwipe`: a card's page has taken a sideways swipe for the flow strip. */
export interface ClaimSwipe {
  /** The strip-axis delta the page took, DOM-signed as `WheelEvent.deltaX` is. */
  readonly delta: number;
}

/**
 * A card in the flow strip has read a gesture as the strip's and taken the
 * event (`body/body-swipe-claim.ts`). The first of a gesture is the claim:
 * the host latches the rest of that gesture to the shell's web view. Any
 * that reach the page before the latch is in place carry their delta, so
 * the shell's gesture loses no travel. Only a body posts it.
 */
export const claimSwipeToHost = defineToHost<ClaimSwipe>({
  name: "claimSwipe",
  from: "body",
  codec: obj({ delta: num }),
  samples: [{ delta: 20 }, { delta: -3.5 }],
  refused: [null, {}, { delta: "20" }],
});

/** `flowSlide`: whether the flow strip's release slide is running. */
export interface FlowSlide {
  readonly sliding: boolean;
}

/**
 * The shell's flow strip started or ended a release slide. While one runs a
 * touch anywhere but a sidebar catches the strip, so the host sends the
 * touch to the shell and latches that gesture to it rather than handing it
 * to the card under the hand. Only the shell posts it.
 */
export const flowSlideToHost = defineToHost<FlowSlide>({
  name: "flowSlide",
  from: "shell",
  codec: obj({ sliding: bool }),
  samples: [{ sliding: true }, { sliding: false }],
  refused: [null, {}, { sliding: 1 }],
});

/** `spaceCut`: show this workspace's stage. */
export interface SpaceCut {
  readonly spaceId: string;
  /** The serial of the host cut the shell is following; absent for a switch that began in the shell, and always from a page. */
  readonly cut?: number;
}

/**
 * A workspace switch, which the host makes: its stages cut in one native
 * transaction, before any page renders the switch. The shell posts it in the
 * task that swaps its deck, before the swap — carrying the serial of the host
 * cut it is following, which the host ignores, or none for a switch that
 * began in the shell, which the host cuts on. A body page posts it in place
 * of a deck command (the Workspaces card): the host cuts and tells the shell
 * to follow.
 */
export const spaceCutToHost = defineToHost<SpaceCut>({
  name: "spaceCut",
  from: "any",
  codec: obj({ spaceId: str, cut: optional(num) }),
  samples: [{ spaceId: "s1" }, { spaceId: "s2", cut: 3 }],
  refused: [null, { spaceId: 1 }, { spaceId: "s1", cut: "3" }],
});

/**
 * A settle's whole-card plan: each carried card's view, beat by beat, on
 * the clock both sides share (`lib/card-plan.ts`, the one producer).
 */
export const cardPlanToHost = defineToHost<CardPlan>({
  name: "cardPlan",
  from: "shell",
  codec: cardPlanCodec,
  samples: [
    {
      planId: 1,
      startWallMs: 1760000000000.5,
      solves: true,
      cards: [
        {
          cardId: "c1",
          landing: SAMPLE_RECT,
          beats: [
            {
              kind: "move",
              delayMs: 0,
              durationMs: 300,
              from: { ...SAMPLE_RECT, x: 421 },
              to: SAMPLE_RECT,
              progress: [0, 0.32, 0.71, 0.93, 1.03, 1.01, 1],
            },
          ],
        },
        {
          cardId: "c2",
          landing: SAMPLE_RECT,
          crossing: { width: 398, height: 483 },
          arrives: true,
          beats: [
            {
              kind: "arrive",
              delayMs: 0,
              durationMs: 120,
              from: SAMPLE_RECT,
              to: SAMPLE_RECT,
              opacity: [0, 1],
              progress: [0, 1],
              easing: "ease-out",
            },
          ],
        },
      ],
    },
  ],
  refused: [
    { planId: "x", startWallMs: 0, solves: false, cards: [] },
    { startWallMs: 0, solves: false, cards: [] },
    { planId: 1, startWallMs: 0, solves: false, bodies: [] },
    { planId: 1, startWallMs: 0, solves: false, cards: [{ cardId: "c1", landing: SAMPLE_RECT }] },
    { planId: 1, startWallMs: 0, cards: [] },
  ],
});

// Host → page.

const gestureReportCodec: Codec<CardGestureReport> = obj({
  cardId: str,
  kind: literal("move", "resize", "rail"),
  phase: literal("move", "end", "cancel"),
  rect,
  pointer: point,
  start: point,
  moved: bool,
  meta: bool,
  alt: bool,
  edge: optional(edge),
  snap: optional(obj({ x: nullable(num), y: nullable(num) })),
  rail: optional(obj({ width: num, shown: num, limit: nullable(literal("floor", "ceiling")) })),
});

const gestureReport: CardGestureReport = {
  cardId: "c1",
  kind: "move",
  phase: "move",
  rect: { x: 40, y: 60, width: 480, height: 320 },
  pointer: { x: 200, y: 80 },
  start: { x: 180, y: 70 },
  moved: true,
  meta: false,
  alt: false,
};

/** Where a gesture the host carries stands, told to the shell. */
export const cardGestureToPage = defineToPage<CardGestureReport>({
  member: "onCardGesture",
  to: "shell",
  codec: gestureReportCodec,
  samples: [
    gestureReport,
    { ...gestureReport, kind: "resize", phase: "end", edge: "se", snap: { x: 40, y: null } },
    { ...gestureReport, phase: "cancel", moved: false },
    { ...gestureReport, kind: "rail", edge: "e", rail: { width: 360, shown: 360, limit: null } },
    { ...gestureReport, kind: "rail", phase: "end", edge: "w", rail: { width: 675, shown: 701.5, limit: "ceiling" } },
  ],
  refused: ["move", { ...gestureReport, phase: "begin" }, { ...gestureReport, start: undefined }],
});

/** Where a whole card's pane stands in its body's view. */
export const cardInsetsToPage = defineToPage<CardInsets>({
  member: "onCardInsets",
  to: "body",
  codec: cardInsets,
  samples: [{ top: 6, right: 6.5, bottom: 6, left: 6 }],
  refused: [28, { top: 6, right: 6, bottom: 6 }],
});

/**
 * A crossing's beats begin over the body — the size its box is carried to
 * and the plan's span — or have landed. A `begin` with `solve` asks the page
 * to lay itself out at the crossing size before the motion starts and say
 * `crossingSolved`; one without it is a page the host keeps at its size to
 * the land.
 */
export interface BodyCrossing {
  readonly phase: "begin" | "land";
  readonly width?: number;
  readonly height?: number;
  readonly durationMs?: number;
  readonly solve?: boolean;
}

export const bodyCrossingToPage = defineToPage<BodyCrossing>({
  member: "onBodyCrossing",
  to: "body",
  codec: obj({
    phase: literal("begin", "land"),
    width: optional(num),
    height: optional(num),
    durationMs: optional(num),
    solve: optional(bool),
  }),
  samples: [
    { phase: "begin", width: 480, height: 320, durationMs: 240 },
    { phase: "begin", solve: true, width: 480, height: 320, durationMs: 240 },
    { phase: "land" },
  ],
  refused: ["land", { phase: "pause" }, { phase: "begin", width: "wide" }, { phase: "begin", solve: "yes" }],
});

/**
 * The window's own resize is bracketed: a live drag of its edge or a
 * full-screen transition began, or ended. The canvas re-tunes the rail
 * allocation once, at the `end`, rather than on every size the bracket
 * passes through.
 */
export interface WindowResize {
  readonly phase: "begin" | "end";
}

export const windowResizeToPage = defineToPage<WindowResize>({
  member: "onWindowResize",
  to: "shell",
  codec: obj({ phase: literal("begin", "end") }),
  samples: [{ phase: "begin" }, { phase: "end" }],
  refused: ["end", { phase: "pause" }, {}],
});
