/**
 * CycleSketch — a sketch of a cycle as a seal that presses, and the reading a
 * press raises.
 *
 * No sketch text is drawn inline on the sidebar or the shade. A sketch is its
 * seal: a control and a keyboard stop, ringed in its want's colour, wearing
 * the corner dot its seal on the map wears. A press raises the sketch to be
 * read, and the reading is the only place a sketch's text stands.
 *
 * Four parts, which both surfaces mount:
 *
 *   - `CycleSketchSeal`: the seal as a button, for a surface that draws no
 *     map. It reports the press with the element pressed, as the map's own
 *     seals do, so the host hangs the reading from it.
 *   - `CycleSketchReading`: what is read, text first. The head (seal,
 *     `Sketch`, how many versions, what it follows, the arcs that came from
 *     it); the text; a waiting proposal with its two answers, or why the
 *     sketch is a want of its own; the turns it was written from; the sketch
 *     it follows and those that follow it; its earlier versions, each
 *     opening in place; the keeper's account; and, last, Show in Card, on the sidebar card,
 *     and Drop, for a sketch no entry came from. Mounting it is opening the sketch: the keeper's changes to
 *     that sketch are marked seen.
 *   - `CycleSketchPopover`: the reading as a popover hung from the pressed
 *     seal, as wide as `CYCLE_READING_WIDTH` and as tall as its text up to
 *     three fifths of the box it is read within, scrolling past that.
 *     Escape or a press outside dismisses it. A press on the seal it hangs
 *     from is the seal's own, which its surface answers by taking the
 *     reading down: the popover does not also dismiss on it, or the same
 *     press would lower the reading and raise it again.
 *   - `CycleSketchSide`: the reading for a surface too narrow to hold it,
 *     the sidebar card. The reading is rendered here, hidden, and the
 *     overlay draws it beside the card's pane at the popover's size
 *     (`lib/surface-mirror.ts`), so it is never boxed to the sidebar's
 *     width. A press in the drawn copy is a press on the reading's own
 *     tree. In a page with no overlay to draw through, it is the popover.
 *
 * What the reading is made of, the full-size card's opened sketch mounts too:
 * `CycleSketchWant` (a waiting proposal and its answers, or why the sketch is
 * a want of its own), `CycleSketchVersions`, `CycleSketchDrop`, and the words
 * a dropped sketch wears.
 *
 * Laws: [L02] reads a drop's refusal through its hook; [L03] the drawn
 *       reading is shown in a layout effect, so the overlay hears of it in
 *       the commit that raised it; [L06] the dot's kind,
 *       the hue and a raised reading are `data-*` and CSS, while which
 *       earlier versions stand open is structure and is React state;
 *       [L16] pairings declared; [L19] component authoring guide; [L20] owns
 *       `--tugx-cycle-sketch-*` and composes `TugSeal`, `TugPopover` and
 *       the surface's shared parts with their own tokens; [L31] a Drop that
 *       is refused says why under the button.
 *
 * @module components/tugways/cycle-surface/cycle-sketch
 */

import "./cycle-surface.css";
import "./cycle-sketch.css";

import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { TugLabel } from "../tug-label";

import { recordBody } from "@/components/tugways/cards/session-arc-record";
import { NO_PICKS } from "@/components/tugways/cycle-surface/cycle-map-layout";
import { TugSeal } from "@/components/tugways/tug-seal";
import {
  CYCLE_READING_WIDTH,
  cycleReadingMaxBlock,
  cycleSealDot,
  cycleSealName,
  cycleSketchOwnWant,
  cycleSketchRelated,
  cycleSketchUnseen,
  cycleSketchVersionsWords,
} from "@/components/tugways/cycle-surface/cycle-lines";
import {
  CycleHostPartsContext,
  CycleKeeperBlocks,
  CycleSourceLine,
  CycleVersionRow,
} from "@/components/tugways/cycle-surface/cycle-parts";
import {
  cycleDropName,
  cycleMayDrop,
  type CycleRead,
  type CycleReadSketch,
} from "@/components/tugways/cycle-surface/cycle-read";
import { CycleWaits } from "@/components/tugways/cycle-surface/cycle-waits";
import { TugFoldHeader } from "@/components/tugways/tug-fold-header";
import { TugPopover, TugPopoverAnchor, TugPopoverContent } from "@/components/tugways/tug-popover";
import { TugPressable } from "@/components/tugways/tug-pressable";
import { TugPushButton } from "@/components/tugways/tug-push-button";
import { TugTooltip } from "@/components/tugways/tug-tooltip";
import { useFocusTrap } from "@/components/tugways/use-focus-trap";
import { useCycleDropRefusal } from "@/lib/cycle-drop";
import { getSurfaceHost, type SurfaceHost } from "@/lib/surface-mirror";

// ---------------------------------------------------------------------------
// The seal
// ---------------------------------------------------------------------------

export interface CycleSketchSealProps {
  sketch: CycleReadSketch;
  read: CycleRead;
  /** The keeper changes somebody has already opened: they draw no dot. */
  seen: ReadonlySet<string>;
  /**
   * Whether this sketch's reading is raised.
   * @selector [data-reading]
   * @default false
   */
  reading?: boolean;
  /** A press on the seal, with the sketch's letter and the seal pressed. */
  onPress: (letter: string, el: HTMLElement) => void;
}

/** A sketch as a seal that presses. */
export function CycleSketchSeal({
  sketch,
  read,
  seen,
  reading = false,
  onPress,
}: CycleSketchSealProps): React.ReactElement {
  const dot = cycleSealDot(read, seen, sketch);
  return (
    <TugTooltip content={sketch.want !== "" ? sketch.want : `Sketch ${sketch.letter}`}>
      {/* The fold header is the press that carries whether what it opens is
          open; the reading is a dialog, so it draws no chevron. */}
      <TugFoldHeader
        className="cycle-sketch-seal"
        data-slot="cycle-sketch-seal"
        data-letter={sketch.letter}
        data-reading={reading || undefined}
        aria-label={cycleSealName(sketch)}
        aria-haspopup="dialog"
        open={reading}
        chevron="none"
        onOpenChange={(_open, e) => onPress(sketch.letter, e.currentTarget)}
      >
        <TugSeal hue={read.hues.get(sketch.letter)}>{sketch.letter}</TugSeal>
        {dot !== undefined ? <span className="cycle-sketch-dot" data-kind={dot} aria-hidden="true" /> : null}
      </TugFoldHeader>
    </TugTooltip>
  );
}

// ---------------------------------------------------------------------------
// What a sketch's reading is made of
// ---------------------------------------------------------------------------

/** What a dropped sketch says of itself. */
export const CYCLE_SKETCH_DROPPED = "Dropped. No arc will come from it unless an entry names it.";

/**
 * A waiting proposal that a sketch is a want of its own, with its two answers;
 * or, once the user confirmed one, why it is. A host that takes no answer, as
 * a closed cycle's on the full-size card does not, is offered none.
 */
export function CycleSketchWant({
  sketch,
  read,
}: {
  sketch: CycleReadSketch;
  read: CycleRead;
}): React.ReactElement | null {
  const { onProposal } = React.useContext(CycleHostPartsContext);
  const own = cycleSketchOwnWant(sketch, cycleSketchRelated(read, sketch).parent);
  if (own === null) return null;
  if (own.kind === "confirmed") {
    return (
      <div className="cycle-surface-block" data-slot="cycle-sketch-own">
        <TugLabel size="2xs" volume="eyebrow" className="cycle-surface-eyebrow">A want of its own because</TugLabel>
        <span className="cycle-surface-line">{own.reason}</span>
        <span className="cycle-surface-line cycle-surface-quiet">{own.words}</span>
      </div>
    );
  }
  return (
    <div className="cycle-surface-block" data-slot="cycle-sketch-proposal">
      <TugLabel size="2xs" volume="eyebrow" className="cycle-surface-eyebrow">Proposed as a want of its own</TugLabel>
      <span className="cycle-surface-line cycle-surface-quiet">{own.reason}</span>
      {onProposal !== undefined ? (
        <span className="cycle-surface-line">
          <TugPushButton size="2xs" subtype="text" emphasis="outlined" onClick={() => onProposal(sketch.letter, "own")}>
            Make it a want of its own
          </TugPushButton>
          <TugPushButton size="2xs" subtype="text" emphasis="ghost" onClick={() => onProposal(sketch.letter, "follows")}>
            {`Keep following ${own.parent}`}
          </TugPushButton>
        </span>
      ) : null}
    </div>
  );
}

/** A sketch's earlier versions, newest first, each opening in place. Nothing for a sketch with one text. */
export function CycleSketchVersions({ sketch }: { sketch: CycleReadSketch }): React.ReactElement | null {
  const [open, setOpen] = useState<ReadonlySet<string>>(NO_PICKS);
  const versions = sketch.versions ?? [];
  if (versions.length === 0) return null;
  const toggle = (id: string): void =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  return (
    <div className="cycle-surface-block" data-slot="cycle-sketch-versions">
      <TugLabel size="2xs" volume="eyebrow" className="cycle-surface-eyebrow">Earlier versions</TugLabel>
      {versions.map((version, i) => (
        <CycleVersionRow
          key={version.id}
          version={version}
          n={versions.length - i}
          open={open.has(version.id)}
          onToggle={() => toggle(version.id)}
        />
      ))}
    </div>
  );
}

/** Drop, for a sketch no entry came from, and why the last one was refused. */
export function CycleSketchDrop({ sketch, read }: { sketch: CycleReadSketch; read: CycleRead }): React.ReactElement {
  const { onDrop } = React.useContext(CycleHostPartsContext);
  const item = cycleDropName(sketch);
  const refusal = useCycleDropRefusal(read.id, item);
  return (
    <>
      {cycleMayDrop(sketch) && onDrop !== undefined ? (
        <span className="cycle-sketch-foot" data-slot="cycle-surface-drop">
          <TugPushButton size="2xs" subtype="text" emphasis="ghost" onClick={() => onDrop(item)}>
            Drop
          </TugPushButton>
        </span>
      ) : null}
      {refusal !== null ? (
        <span className="cycle-surface-note" data-slot="cycle-surface-drop-refused" role="status">
          {refusal}
        </span>
      ) : null}
    </>
  );
}

// ---------------------------------------------------------------------------
// The reading
// ---------------------------------------------------------------------------

export interface CycleSketchReadingProps {
  sketch: CycleReadSketch;
  read: CycleRead;
  /** The keeper changes somebody has already opened. */
  seen: ReadonlySet<string>;
  /** Told of the keeper's changes to this sketch the reading has just shown. */
  onSeen: (ids: readonly string[]) => void;
  /**
   * Read another sketch of the cycle: the one this follows, or one that
   * follows it. Absent, those are named and do not press.
   */
  onSketch?: (letter: string) => void;
}

/** A sketch named in another's reading: the one it follows, or one that follows it. */
function Related({
  word,
  sketch,
  read,
  onSketch,
}: {
  word: string;
  sketch: CycleReadSketch;
  read: CycleRead;
  onSketch: ((letter: string) => void) | undefined;
}): React.ReactElement {
  const inner = (
    <>
      <TugLabel size="2xs" volume="eyebrow" className="cycle-surface-eyebrow">{word}</TugLabel>
      <TugSeal hue={read.hues.get(sketch.letter)}>{sketch.letter}</TugSeal>
      <span className="cycle-surface-related-want">{sketch.want}</span>
    </>
  );
  return onSketch !== undefined ? (
    <TugPressable
      className="cycle-surface-related-press"
      data-slot="cycle-sketch-related"
      onClick={() => onSketch(sketch.letter)}
    >
      {inner}
    </TugPressable>
  ) : (
    <span className="cycle-surface-line" data-slot="cycle-sketch-related">
      {inner}
    </span>
  );
}

/** A sketch, read: everything the cycle holds about it, text first. */
export function CycleSketchReading({
  sketch,
  read,
  seen,
  onSeen,
  onSketch,
}: CycleSketchReadingProps): React.ReactElement {
  // The reading is up, so the keeper's changes to this sketch have been shown.
  useEffect(() => {
    const ids = cycleSketchUnseen(read, seen, sketch);
    if (ids.length > 0) onSeen(ids);
  }, [read, seen, sketch, onSeen]);
  const { parent, followers } = cycleSketchRelated(read, sketch);
  const { onShowInCard } = React.useContext(CycleHostPartsContext);
  return (
    <div className="cycle-sketch-reading" data-slot="cycle-sketch-reading" data-sketch={sketch.letter}>
      <div className="cycle-sketch-head" data-slot="cycle-sketch-head">
        <TugSeal hue={read.hues.get(sketch.letter)}>{sketch.letter}</TugSeal>
        <span className="cycle-sketch-word">Sketch</span>
        <span className="cycle-sketch-count">{cycleSketchVersionsWords(sketch)}</span>
        {parent !== undefined ? (
          <span className="cycle-surface-line">
            <TugLabel size="2xs" volume="eyebrow" className="cycle-surface-eyebrow">Follows</TugLabel>
            <TugSeal hue={read.hues.get(parent.letter)}>{parent.letter}</TugSeal>
          </span>
        ) : null}
        {sketch.entries.length > 0 ? (
          <span className="cycle-sketch-arcs">
            <CycleWaits label="Arcs" items={sketch.entries.map((n) => ({ n, met: true }))} checks={false} />
          </span>
        ) : null}
      </div>
      <div className="cycle-sketch-text" data-slot="cycle-sketch-text">
        {recordBody(sketch.text)}
      </div>
      <CycleSketchWant sketch={sketch} read={read} />
      {sketch.sources !== undefined && sketch.sources.length > 0 ? (
        <div className="cycle-surface-block" data-slot="cycle-sketch-sources">
          <TugLabel size="2xs" volume="eyebrow" className="cycle-surface-eyebrow">Written from</TugLabel>
          {sketch.sources.map((source) => (
            <CycleSourceLine key={`${source.session}-${source.turn}`} source={source} />
          ))}
        </div>
      ) : null}
      {parent !== undefined || followers.length > 0 ? (
        <div className="cycle-surface-block">
          {parent !== undefined ? <Related word="Follows" sketch={parent} read={read} onSketch={onSketch} /> : null}
          {followers.map((s) => (
            <Related key={s.letter} word="Followed by" sketch={s} read={read} onSketch={onSketch} />
          ))}
        </div>
      ) : null}
      <CycleSketchVersions sketch={sketch} />
      <CycleKeeperBlocks read={read} on={sketch.key} />
      {sketch.dropped === true ? (
        <span className="cycle-surface-line cycle-surface-quiet">{CYCLE_SKETCH_DROPPED}</span>
      ) : null}
      <div className="cycle-sketch-acts">
        {onShowInCard !== undefined ? (
          <span data-slot="cycle-sketch-show">
            <TugPushButton size="2xs" subtype="text" emphasis="ghost" onClick={() => onShowInCard(sketch.key)}>
              Show in Card
            </TugPushButton>
          </span>
        ) : null}
        <CycleSketchDrop sketch={sketch} read={read} />
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// The reading as a popover
// ---------------------------------------------------------------------------

export interface CycleSketchPopoverProps {
  read: CycleRead;
  /** The sketch being read, or null when no reading is raised. */
  sketch: CycleReadSketch | null;
  /** The seal that was pressed: the reading hangs from it. */
  anchor: HTMLElement | null;
  /**
   * The box the reading is read within: it stays inside it, and stands no
   * taller than three fifths of it. Absent, that is the viewport.
   */
  within?: Element | null;
  seen: ReadonlySet<string>;
  onSeen: (ids: readonly string[]) => void;
  /** Read another sketch of the cycle from this reading. */
  onSketch?: (letter: string) => void;
  /** Escape, or a press outside: take the reading down. */
  onClose: () => void;
}

/** A sketch's reading, hung from the seal that was pressed. */
export function CycleSketchPopover({
  read,
  sketch,
  anchor,
  within,
  seen,
  onSeen,
  onSketch,
  onClose,
}: CycleSketchPopoverProps): React.ReactElement {
  // The popover reads its anchor through a ref on every placement, so the
  // seal pressed last is the one it hangs from.
  const anchorRef = useRef<HTMLElement | null>(anchor);
  anchorRef.current = anchor;
  // Whether the press now under way began on the seal the reading hangs
  // from. That press is the seal's, which the surface answers; were it also
  // read as a press outside, the reading would come down on the press and go
  // straight back up on its click.
  const onSealRef = useRef(false);
  const up = sketch !== null && anchor !== null;
  useEffect(() => {
    if (!up || anchor === null) return;
    const down = (event: PointerEvent): void => {
      onSealRef.current = event.target instanceof Node && anchor.contains(event.target);
    };
    document.addEventListener("pointerdown", down, true);
    return () => {
      document.removeEventListener("pointerdown", down, true);
      onSealRef.current = false;
    };
  }, [up, anchor]);
  // The reading's box, written once as it mounts: its width, and three
  // fifths of the box it is read within.
  const size = (el: HTMLDivElement | null): void => {
    if (el === null) return;
    el.style.setProperty("--tugx-cycle-sketch-inline", `${CYCLE_READING_WIDTH}px`);
    // A box with no height of its own (one laid out as `display: contents`)
    // bounds nothing, and would hold the reading to a hairline.
    if (within !== undefined && within !== null && within.clientHeight > 0) {
      el.style.setProperty("--tugx-cycle-sketch-max-block", `${cycleReadingMaxBlock(within.clientHeight)}px`);
    }
  };
  return (
    <TugPopover
      open={up}
      // The reading's own presses answer a proposal or drop the sketch, and
      // neither takes the reading down.
      dismissOnChainActivity={false}
      onOpenChange={(open) => {
        if (open) return;
        if (onSealRef.current) {
          onSealRef.current = false;
          return;
        }
        onClose();
      }}
    >
      <TugPopoverAnchor virtualRef={anchorRef} />
      <TugPopoverContent
        ref={size}
        side="bottom"
        align="start"
        sticky="always"
        collisionPadding={8}
        collisionBoundary={within !== undefined && within !== null && within.clientHeight > 0 ? within : undefined}
        className="cycle-sketch-pop"
      >
        {sketch !== null ? (
          <CycleSketchReading
            // Another sketch read from this one is a reading of its own.
            key={sketch.letter}
            sketch={sketch}
            read={read}
            seen={seen}
            onSeen={onSeen}
            onSketch={onSketch}
          />
        ) : null}
      </TugPopoverContent>
    </TugPopover>
  );
}

// ---------------------------------------------------------------------------
// The reading beside a narrow surface
// ---------------------------------------------------------------------------

/** The class the overlay's panel wears for a sketch's reading: `cycle-sketch.css` sizes it. */
const SIDE_PANEL_CLASS = "cycle-sketch-side";

/**
 * A sketch's reading for a surface too narrow to hold it: drawn by the
 * overlay beside the surface's pane, its top on the pressed seal's line. In
 * a page with no overlay to draw through, it is the popover.
 */
export function CycleSketchSide(props: CycleSketchPopoverProps): React.ReactElement {
  const host = getSurfaceHost();
  return host === null ? <CycleSketchPopover {...props} /> : <CycleSketchDrawn host={host} {...props} />;
}

/** The reading rendered hidden, and shown through the page's surface host. */
function CycleSketchDrawn({
  host,
  read,
  sketch,
  anchor,
  seen,
  onSeen,
  onSketch,
  onClose,
}: CycleSketchPopoverProps & { host: SurfaceHost }): React.ReactElement {
  const sourceRef = useRef<HTMLDivElement | null>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const letter = sketch?.letter ?? null;
  const title = sketch !== null ? cycleSealName(sketch) : "";
  // Raised: the overlay draws what is rendered here, placed off the seal as
  // it stands at each publish, so a card that scrolls or resizes moves it.
  useLayoutEffect(() => {
    const source = sourceRef.current;
    if (letter === null || anchor === null || source === null) return;
    return host.show(
      source,
      () => {
        const seal = anchor.getBoundingClientRect();
        return {
          title,
          className: SIDE_PANEL_CLASS,
          growth: "down",
          placement: "beside",
          anchorX: seal.left,
          lineY: seal.top,
        };
      },
      () => closeRef.current(),
    );
  }, [host, letter, anchor, title]);
  // A press in this page is a press outside the drawn reading, and takes it
  // down. A press on its own seal is the seal's, which the surface answers.
  useEffect(() => {
    if (letter === null || anchor === null) return;
    const down = (event: PointerEvent): void => {
      if (event.target instanceof Node && anchor.contains(event.target)) return;
      closeRef.current();
    };
    document.addEventListener("pointerdown", down, true);
    return () => document.removeEventListener("pointerdown", down, true);
  }, [letter, anchor]);
  // Escape here takes it down. It is raised by a pointer and nothing in the
  // drawn copy takes the keyboard, so it engages no keyboard mode.
  useFocusTrap({ active: sketch !== null, onEscapeDismiss: () => closeRef.current(), kbf: false });
  return (
    <div className="cycle-sketch-source" data-slot="cycle-sketch-source" ref={sourceRef}>
      {sketch !== null ? (
        <CycleSketchReading
          key={sketch.letter}
          sketch={sketch}
          read={read}
          seen={seen}
          onSeen={onSeen}
          onSketch={onSketch}
        />
      ) : null}
    </div>
  );
}
