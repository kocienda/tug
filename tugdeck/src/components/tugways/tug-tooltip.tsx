/**
 * TugTooltip — Hover/focus tooltip wrapping @radix-ui/react-tooltip.
 *
 * Provides TugTooltipProvider (shared delay config) and TugTooltip (inline
 * API: child element becomes the trigger, content + optional shortcut badge
 * rendered inside the tooltip bubble). Supports truncation-aware mode where
 * the tooltip is suppressed when the trigger content is not actually clipped —
 * measured at the open transition, so hover and focus opens are gated alike.
 *
 * ## Keyboard model — passive, never a focus stop
 *
 * Per the keyboard model, the tooltip is purely passive: it
 * **never takes the key view** and is **not a Tab stop**. The bubble is Radix
 * tooltip content — non-interactive, no `tabIndex`, no `useFocusable`
 * registration — so the engine never routes keystrokes to it and the ring never
 * moves onto it. It opens on the *trigger's* focus (Radix's focus/hover open
 * path); the trigger is the real focusable and keeps the key view and the ring
 * the whole time the tooltip is showing. There is nothing to trap, descend
 * into, or restore — the surface is display-only.
 *
 * ## Dismissal through the shared contract
 *
 * While the tooltip is open, TugTooltip takes part in
 * `useTransientDismissal`: its card deactivating, moving or folding, the
 * app resigning, and any action flowing through the responder
 * chain — a keyboard shortcut, a button click elsewhere, a programmatic
 * dispatch — dismisses the tooltip. Rationale: a click that triggers
 * unrelated app activity is a strong signal the user is no longer
 * interested in the hovered content, and matches the macOS convention
 * of hover-surfaced affordances evaporating on any deliberate action.
 *
 * Tooltips never self-dispatch (they are display-only), so no blinkRef
 * guard is needed. When rendered outside a ResponderChainProvider
 * (standalone previews, unit tests that don't mount a provider),
 * the chain is not heard, and
 * Radix's own hover/focus dismissal keeps working unchanged.
 *
 * ## One bubble on screen, ever
 *
 * Radix closes other tooltips when one opens, but it hears about the open from
 * a document event whose listener mounts with the bubble's content — so two
 * tooltips that open in the same tick never learn of each other. Nested
 * triggers do exactly that: `pointermove` bubbles, so one motion arms both
 * timers at once and both bubbles paint. `lib/open-tooltip-registry` arbitrates
 * at the open edge instead, before anything renders, and prefers the more
 * specific bubble — the one whose trigger sits inside the other's.
 *
 * ## Input gestures and open menus
 *
 * Two more gates sit beside that one. A click, right-click, or wheel ends a
 * hover wherever it lands, heard at the document in the capture phase
 * (`lib/tooltip-dismiss`) — the chain never sees a right-click that only
 * raises a menu. A `scroll` is heard there too but scoped to scrollers the
 * trigger sits inside, because a scroller nobody touched is not an act.
 * And no bubble opens at all while a menu is on screen
 * (`lib/open-menu-registry`): a menu and a tooltip float over the same region
 * describing the same target, and the one the user did not ask for gives way.
 *
 * To gate the subscription and close the tooltip from JS, TugTooltip
 * now always tracks a local mirror of Radix's open state via
 * `onOpenChange`. In pure uncontrolled mode this is a no-op relative
 * to prior behavior — Radix still calls `onOpenChange(true/false)`
 * during hover/focus, we update the mirror, and Radix sees the mirror
 * flow back through the `open` prop. Truncation suppression and
 * controlled-mode forwarding behave exactly as before.
 *
 * Laws: [L06] appearance via CSS/DOM — truncation measured off the live
 *       element at the open edge, not state,
 *       [L11] controls emit actions; responders handle actions,
 *       [L13] motion compliance — animation durations scale via --tug-timing,
 *       [L14] Radix Presence owns DOM lifecycle — use CSS keyframes,
 *       [L16] pairings declared, [L19] component authoring guide
 */

import "./tug-tooltip.css";

import React from "react";
import * as Tooltip from "@radix-ui/react-tooltip";
import { cn } from "@/lib/utils";
import { useCanvasOverlay } from "@/lib/use-canvas-overlay";
import { observeOffscreen } from "@/lib/motion-guard/offscreen";
import { observeTooltipDismiss } from "@/lib/tooltip-dismiss";
import { anyMenuOpen, observeOpenMenus } from "@/lib/open-menu-registry";
import {
  claimSoleTooltip,
  releaseSoleTooltip,
  type TooltipClaim,
} from "@/lib/open-tooltip-registry";
import { useTransientDismissal } from "@/components/tugways/use-environment";
import { composeRefs, refOfElement } from "@/components/tugways/compose-refs";
import { TugModalStackingContext } from "@/components/tugways/tug-sheet-stacking-context";
import { nativeTooltipDelayMs, tooltipsOff, useTooltipDelay } from "@/lib/tooltip-delay";
import { postToHost } from "@/host/channel";
import { tooltipDelayToHost } from "@/host/declarations/services";
import { useSyncExternalStore } from "@/lib/gesture-scope";
import { commandShortcut, keymapRegistry } from "@/components/tugways/keymap-registry";

/* ---------------------------------------------------------------------------
 * TugTooltipProvider
 * ---------------------------------------------------------------------------*/

/** TugTooltipProvider props. */
export interface TugTooltipProviderProps {
  /**
   * A fixed delay in ms before a tooltip appears on hover, in place of the
   * user's Tooltip Delay setting (`lib/tooltip-delay.ts`). Absent, which is
   * every app root, the setting decides.
   */
  delayDuration?: number;
  /**
   * Window in ms after closing where the next tooltip opens instantly. Zero:
   * every control pays the full delay, so sweeping a toolbar stays quiet.
   * @default 0
   */
  skipDelayDuration?: number;
  /**
   * Whether this provider also carries the delay to the host, for the OS
   * tooltips WebKit draws for a `title` attribute. Only the shell's does: the
   * host takes the message from the shell alone, and once is enough.
   * @default false
   */
  syncHost?: boolean;
  /** App subtree. */
  children: React.ReactNode;
}

/**
 * Thin wrapper around Radix Tooltip.Provider. Place once at the app root
 * near other top-level providers (TugThemeProvider, ResponderChainProvider).
 * The delay it hands Radix is the user's Tooltip Delay, read through
 * `useSyncExternalStore` ([L02]); Radix reads it from context at each open,
 * so a changed setting reaches the next hover with no remount.
 */
export function TugTooltipProvider({
  delayDuration,
  skipDelayDuration = 0,
  syncHost = false,
  children,
}: TugTooltipProviderProps) {
  const setting = useTooltipDelay();
  React.useEffect(() => {
    if (syncHost) postToHost(tooltipDelayToHost, { delayMs: nativeTooltipDelayMs(setting) });
  }, [syncHost, setting]);
  return (
    <Tooltip.Provider
      // Under Never no bubble opens at all (`TugTooltip` refuses the open);
      // Radix still needs a delay to hold, and a negative one is not one.
      delayDuration={delayDuration ?? (tooltipsOff(setting) ? 0 : setting)}
      skipDelayDuration={skipDelayDuration}
      // A leave closes the bubble at once. Radix's hoverable content keeps it
      // up across a grace area (the hull of the exit point and the bubble) so
      // a reader can travel onto it, and refuses every other open while the
      // pointer is inside. A label bubble wider than its button covers the
      // buttons beside it, so a pointer resting on a masthead neighbour left
      // the old bubble stuck and the neighbour's never came. Tug's bubbles
      // are labels with nothing in them to reach.
      disableHoverableContent
    >
      {children}
    </Tooltip.Provider>
  );
}

/* ---------------------------------------------------------------------------
 * TugTooltip
 * ---------------------------------------------------------------------------*/

/** The subscription a tooltip with no `action` takes: nothing to hear. */
function subscribeNothing(): () => void {
  return () => {};
}
function snapshotNothing(): number {
  return 0;
}

/**
 * TugTooltip props. The tooltip renders no element of its own around its
 * trigger — the child is the Radix trigger via `asChild` — and its bubble is
 * portalled; the Radix root takes the rest.
 *
 * @no-element
 */
export interface TugTooltipProps
  extends Omit<
    React.ComponentPropsWithoutRef<typeof Tooltip.Root>,
    "open" | "defaultOpen" | "onOpenChange" | "delayDuration" | "children"
  > {
  /**
   * Content rendered inside the tooltip bubble. Accepts ReactNode for rich
   * multi-line tooltips.
   */
  content: React.ReactNode;
  /**
   * Keyboard shortcut string rendered as a styled kbd badge alongside content.
   * @selector .tug-tooltip-shortcut
   */
  shortcut?: string;
  /**
   * The command whose bound chord the bubble shows — a `TUG_ACTIONS` member,
   * or a parameterized command id (`"select-composer-route:prompt"`). The
   * chord is read from the keymap registry and follows a rebind without a
   * reload; a command holding no binding shows no chip. Wins over
   * {@link shortcut} when both are passed.
   */
  action?: string;
  /**
   * What kind of thing the bubble is saying, which decides its measure and
   * flow. `label` is the default — a phrase, optionally with a chord chip,
   * laid out as one centered row. `entity` is a block of facts about a
   * commit, a session, or a file (see `entity-tips.tsx`): it flows as a
   * block and takes a wider cap, because a file roster in a 300px column
   * wraps every path.
   * @selector [data-variant="label"] | [data-variant="entity"]
   * @default "label"
   */
  variant?: "label" | "entity";
  /**
   * Which side of the trigger to place the tooltip.
   * @selector [data-side="top"] | [data-side="bottom"] | [data-side="left"] | [data-side="right"]
   * @default "top"
   */
  side?: "top" | "bottom" | "left" | "right";
  /**
   * Alignment along the side axis.
   * @selector [data-align="start"] | [data-align="center"] | [data-align="end"]
   * @default "center"
   */
  align?: "start" | "center" | "end";
  /**
   * Distance in px from the trigger element.
   * @default 6
   */
  sideOffset?: number;
  /**
   * Render the directional arrow pointer.
   * @default true
   */
  showArrow?: boolean;
  /**
   * Override the delay for this specific tooltip. A tip tuned to answer
   * sooner than a label passes `useTooltipDelayAtMost(itsOwn)`, so it never
   * waits longer than the user's Tooltip Delay either.
   */
  delayDuration?: number;
  /**
   * Only show when the trigger content is visually clipped (overflow ellipsis).
   * Measures scrollWidth vs clientWidth (and scrollHeight vs clientHeight) at
   * the open transition. Suppresses open when content fits; never blocks close.
   * Reads the live element, no React state, no re-render. [L06]
   *
   * Measured at the OPEN EDGE rather than on pointerenter, which is where this
   * started. Two things were wrong with the earlier point. React synthesizes
   * `onPointerEnter` from `pointerover`, so the handler was subject to an event
   * the caller never dispatches directly and a synthetic hover skipped the
   * measurement entirely — leaving the previous measurement standing. And a
   * tooltip opened by FOCUS never sees a pointer at all, so a keyboard user got
   * the bubble whether or not anything was clipped. The open edge is the one
   * moment both paths pass through, and it is when the answer is wanted.
   *
   * A trigger whose cut happens in a part inside it (an atom that elides the
   * name it holds) gives a selector instead: the bubble opens when any part
   * matching it is clipped.
   * @default false
   */
  truncated?: boolean | string;
  /**
   * Optional predicate invoked at each open-transition with the current
   * trigger element. Returning `true` suppresses the open; returning `false`
   * allows it. Evaluated only on the open edge — never blocks close.
   *
   * Intended for callers that need to gate the tooltip on an appearance-zone
   * attribute (e.g. `data-overflow="collapsed"`) without escaping into React
   * state. Read directly from the live DOM — no ref, no re-render. [L06]
   */
  suppressOpen?: (trigger: Element) => boolean;
  /** Controlled open state. */
  open?: boolean;
  /**
   * Stand the bubble open as a status report rather than a hover answer.
   *
   * A control whose act is in flight says so in its own bubble ("Stopping…"),
   * outside itself, so it keeps its size under every interaction
   * (`briefs/stable-verb-buttons-brief.md` [B04]). While pinned, the bubble is
   * open whatever the hover says, and nothing that ends a hover ends it: not a
   * click, a scroll, a menu, a chain action, Escape, or another bubble opening.
   * It takes no part in the one-bubble rule (it is a report beside the hover
   * tips, not one of them), and it opens even when tooltips are turned off,
   * because a report is not a tip. It is hidden while its trigger is out of
   * view (scrolled out, or in a lowered shade that stays mounted): the bubble
   * portals past every clip its trigger is under, and would otherwise float
   * over whatever stands there. It takes no pointer. A hover over the
   * trigger while pinned is ignored, so unpinning closes the bubble. The
   * caller passes the report as `content` for as long as it pins.
   * @selector [data-pinned="true"]
   * @default false
   */
  pinned?: boolean;
  /**
   * Seed the initial open state for uncontrolled mode. Useful for tests
   * that want to render a pre-opened tooltip without driving pointer
   * events through Radix. Ignored in controlled mode (the consumer owns
   * the state via `open`).
   * @default false
   */
  defaultOpen?: boolean;
  /** Controlled state callback. */
  onOpenChange?: (open: boolean) => void;
  /** The trigger element. Rendered with Radix asChild — no wrapper div. */
  children: React.ReactElement;
}

/**
 * Whether an element is showing less than it holds — the question `truncated`
 * mode asks. One synchronous read of both axes, so an element clipped by a
 * `nowrap` line and one clipped by a `max-height` both answer yes.
 */
function isClipped(el: Element): boolean {
  return el.scrollWidth > el.clientWidth || el.scrollHeight > el.clientHeight;
}

/** Whether a `truncated` tooltip's trigger is cut: itself, or a part its selector names. */
function isCut(trigger: Element, truncated: true | string): boolean {
  return truncated === true ? isClipped(trigger) : [...trigger.querySelectorAll(truncated)].some(isClipped);
}

/**
 * The room a bubble keeps from the edge of the pane it is bounded by, in px.
 */
const PANE_COLLISION_PADDING_PX = 4;

/**
 * The pane a trigger stands in, which bounds its bubble.
 *
 * A card's content runs in its own page, whose view is the pane outset by the
 * apron (`lib/chrome-placement.ts`). Radix keeps a bubble inside the page's
 * viewport, which is that whole view, so a card standing at the window's edge
 * put its bubble in the apron that hangs past the window, and the window cut
 * it off. Bounding the bubble by the pane keeps it on the deck canvas, where
 * the pane always stands. A trigger in no pane (the shell's own chrome) is
 * bounded by the viewport, which is the window.
 */
function paneBoundaryOf(trigger: Element | null): Element | null {
  return trigger?.closest(".tug-pane") ?? null;
}

/**
 * Inline tooltip API. Wrap any element to give it a tooltip:
 *
 * ```tsx
 * <TugTooltip content="Save document" shortcut="⌘S">
 *   <button>💾</button>
 * </TugTooltip>
 * ```
 *
 * Does not use forwardRef — TugTooltip is a wrapper, not a DOM element.
 */
export function TugTooltip({
  content,
  shortcut: shortcutProp,
  action,
  variant = "label",
  side = "top",
  align = "center",
  sideOffset = 6,
  showArrow = true,
  delayDuration,
  truncated = false,
  suppressOpen,
  open: controlledOpen,
  pinned = false,
  defaultOpen,
  onOpenChange: controlledOnOpenChange,
  children,
  ...rest
}: TugTooltipProps) {
  const overlayRoot = useCanvasOverlay();
  const inModal = React.useContext(TugModalStackingContext);
  // A tooltip that names a command re-renders when a binding changes, so a
  // rebind reaches it without a reload [L02]. Called unconditionally: with no
  // `action` the subscription is a no-op and the snapshot a constant.
  useSyncExternalStore(
    action !== undefined ? keymapRegistry.subscribe : subscribeNothing,
    action !== undefined ? keymapRegistry.getSnapshot : snapshotNothing,
    snapshotNothing,
  );
  const shortcut = action !== undefined ? commandShortcut(action) : shortcutProp;
  // Settings ▸ General ▸ Tooltip Delay. Under Never, no bubble opens.
  const delaySetting = useTooltipDelay();

  // Local mirror of Radix's open state. Always tracked (not just in
  // truncated mode) so the observeDispatch effect below has a stable
  // boolean to gate on and a setter to drive chain-reactive dismissal.
  // Radix is bound to this via `open` / `onOpenChange` below, so hover /
  // focus events still flow through Radix's delay machinery normally —
  // Radix calls `onOpenChange(true)` after the delay, we update the
  // mirror, and the mirror flows back into Radix through the `open`
  // prop on the next render.
  const [openMirror, setOpenMirror] = React.useState<boolean>(defaultOpen ?? false);

  // Ref to the trigger DOM element — read by the open-edge gates
  // (truncation, `suppressOpen`) and by the sole-tooltip registry, which
  // needs it to tell a nested trigger from an unrelated one.
  const triggerElRef = React.useRef<Element | null>(null);

  // This tooltip's standing claim to being the one bubble on screen. The
  // object identity is what the registry tracks, so it is created once and
  // its fields are kept current — `close` is re-pointed at each render so it
  // calls the live `handleOpenChange`.
  const claimRef = React.useRef<TooltipClaim | null>(null);
  if (claimRef.current === null) {
    claimRef.current = { trigger: null, close: () => {} };
  }
  const claim = claimRef.current;
  claim.trigger = triggerElRef.current;
  claim.close = () => dismissBubble();

  // A tooltip unmounted while its bubble stands — a row scrolled out from
  // under the pointer, a shade dismissed — never sees a close, so the claim
  // is dropped here as well.
  React.useEffect(() => () => releaseSoleTooltip(claim), [claim]);

  // Determine whether we operate in controlled or uncontrolled mode.
  // Controlled = the consumer owns the open state via the `open` prop.
  // `onOpenChange` alone does not make the component controlled — a
  // consumer may observe state changes without owning the value.
  const isControlled = controlledOpen !== undefined;

  // The effective open value handed to Radix. In controlled mode the
  // consumer owns it; otherwise we use our local mirror. Truncation
  // suppression is applied inside handleOpenChange at the open
  // transition, not here.
  // A pinned bubble stands whatever the hover says.
  const hoverOpen = isControlled ? controlledOpen : openMirror;
  const effectiveOpen = pinned || hoverOpen;

  // How many closes `handleOpenChange` has heard — read by `dismissBubble`
  // to learn, synchronously, whether Radix's own close path ran.
  const closesHeardRef = React.useRef(0);

  function handleOpenChange(nextOpen: boolean) {
    // A pinned bubble answers to `pinned` alone: Radix's own closes (a press
    // on the trigger, a scroll, Escape, another bubble opening) and its hover
    // opens are both ignored, so unpinning is what ends it.
    if (pinned) return;
    // Never block close — only suppress open when a gate says so. [L06]
    if (nextOpen === true) {
      // Tooltips are off: Settings ▸ General ▸ Tooltip Delay says Never.
      if (tooltipsOff(delaySetting)) {
        return;
      }
      // A menu is up: the user is answering a question, not asking one. No
      // bubble opens over an open menu, whatever the hover says.
      if (anyMenuOpen()) {
        return;
      }
      if (truncated && triggerElRef.current !== null && !isCut(triggerElRef.current, truncated)) {
        return;
      }
      if (suppressOpen && triggerElRef.current && suppressOpen(triggerElRef.current)) {
        return;
      }
      // One bubble on screen, ever. A tooltip whose trigger wraps the one
      // already standing keeps quiet; anything else displaces it. [L22]
      claim.trigger = triggerElRef.current;
      if (!claimSoleTooltip(claim)) {
        return;
      }
    } else {
      releaseSoleTooltip(claim);
    }
    if (!isControlled) {
      setOpenMirror(nextOpen);
    }
    if (!nextOpen) closesHeardRef.current += 1;
    controlledOnOpenChange?.(nextOpen);
  }

  /**
   * Close the bubble from outside Radix — a click, a dispatch, a menu, another
   * bubble displacing this one.
   *
   * Radix re-arms its provider's delay only when it closes a bubble itself.
   * Turning the `open` prop off from outside skips that, and the provider
   * then opens the next bubble in this page at once — every tooltip after a
   * click ignored the Tooltip Delay setting. So the close goes through Radix
   * first: `tooltip.open` is the document event Radix fires when one bubble
   * replaces another, and every standing bubble answers it with its own
   * close, which runs the provider's. One bubble stands at a time ([L22]),
   * so it reaches only this one. The direct close after it is the fallback
   * for a bubble whose content never mounted, and runs only when Radix's
   * path closed nothing, so a controlled consumer hears one close, not two.
   */
  function dismissBubble(): void {
    const heard = closesHeardRef.current;
    document.dispatchEvent(new CustomEvent("tooltip.open"));
    if (closesHeardRef.current === heard) handleOpenChange(false);
  }

  // A pinned bubble is hidden while its trigger is out of view. One act can be
  // reported by several buttons at once, and one of them may be mounted out of
  // sight, as the lowered arc shade's Resume is. The bubble portals out of the
  // clip that hides its button, so the clip is read here instead: the page's
  // one observer computes a crossing through every clipping ancestor, and the
  // answer is written on the bubble as an attribute the CSS reads. [L03] [L06]
  const contentElRef = React.useRef<HTMLDivElement | null>(null);
  const triggerHiddenRef = React.useRef(false);
  const contentCallbackRef = React.useCallback((el: HTMLDivElement | null) => {
    contentElRef.current = el;
    el?.toggleAttribute("data-trigger-hidden", triggerHiddenRef.current);
  }, []);
  React.useLayoutEffect(() => {
    const trigger = triggerElRef.current;
    if (!pinned || trigger === null) return;
    const write = (hidden: boolean): void => {
      triggerHiddenRef.current = hidden;
      contentElRef.current?.toggleAttribute("data-trigger-hidden", hidden);
    };
    const release = observeOffscreen(trigger, (visible) => write(!visible));
    return () => {
      // The release reports the trigger visible again, which is not a
      // crossing: a bubble hidden as it unpins stays hidden through its exit.
      const hidden = triggerHiddenRef.current;
      release();
      write(hidden);
      triggerHiddenRef.current = false;
    };
  }, [pinned]);

  // The shared dismissal contract: the card deactivating, moving or folding,
  // the app resigning, and any action flowing through the chain. Tooltips
  // never self-dispatch, so no blink guard is needed — any action dismisses.
  // Outside a ResponderChainProvider the chain is not heard and Radix's own
  // hover/focus dismissal keeps working unchanged. [L11]
  // A pinned bubble is a report, and nothing that ends a hover ends it.
  useTransientDismissal({ open: hoverOpen && !pinned, close: dismissBubble });

  // Input-gesture dismissal. [L06]
  //
  // Click, right-click, and wheel end a hover wherever they land.
  // observeDispatch above catches the deliberate act that reaches
  // the responder chain; this catches the gestures that never get there: a
  // right-click that only raises a menu, a press on a surface owning its own
  // pointer handling, a wheel over the transcript. The subscription is
  // capture-phase at the document, so the bubble is gone before the menu
  // that gesture opens can paint beside it.
  //
  // `scroll` is the one that is scoped, because it is the one that is not a
  // gesture. A transcript following its bottom scrolls itself every time a
  // streaming session appends a row, and a bubble standing over the Cards card
  // across the window was being torn down by it several times a second with
  // the pointer never moving. The rule a scroll is standing for is that the
  // target moved out from under the pointer, so only a scroller the trigger
  // sits INSIDE can invoke it — which the document itself always does, so a
  // page scroll still dismisses everything.
  React.useLayoutEffect(() => {
    if (!effectiveOpen || pinned) return;
    return observeTooltipDismiss((ev) => {
      if (ev !== null && ev.type === "scroll") {
        const trigger = triggerElRef.current;
        const scroller = ev.target;
        if (trigger !== null && scroller instanceof Node && !scroller.contains(trigger)) return;
      }
      dismissBubble();
    });
    // Same narrowing as above: handleOpenChange is a fresh closure per
    // render but stable in behavior, and re-subscribing every render would churn.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the same narrowing as above
  }, [effectiveOpen, pinned]);

  // A menu appearing takes the bubble down with it.
  //
  // The open gate above keeps a bubble from opening while a menu stands; this
  // handles the other order — a menu raised while a bubble is already up. Most
  // of those arrive as a right-click, which the gesture subscription above
  // already caught, but a menu raised by a chord or by another surface's code
  // has no pointer press to hear. Subscribing closes that gap, so "never both
  // at once" holds however the menu came to be.
  React.useLayoutEffect(() => {
    if (!effectiveOpen || pinned) return;
    return observeOpenMenus(() => {
      if (anyMenuOpen()) dismissBubble();
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the same narrowing as above
  }, [effectiveOpen, pinned]);

  // Callback ref that captures the trigger DOM element for measurement.
  // Merged onto the Radix Trigger child via React.cloneElement on the asChild path.
  const triggerCallbackRef = React.useCallback((el: Element | null) => {
    triggerElRef.current = el;
  }, []);

  // Radix Root props: always bind open + onOpenChange to our mirror so
  // the observeDispatch effect has a stable gate and a programmatic
  // close path. delayDuration is forwarded only when the caller
  // overrides the provider-level default.
  const rootProps: React.ComponentPropsWithoutRef<typeof Tooltip.Root> = {
    // A ceiling read under Never comes back negative; the open gate refuses
    // the open, and Radix is never handed a negative delay.
    ...(delayDuration !== undefined && delayDuration >= 0 ? { delayDuration } : {}),
    open: effectiveOpen,
    onOpenChange: handleOpenChange,
  };

  // Clone the child to attach the callback ref, so everything that reads the
  // live trigger element can — the open-edge gates (truncation measurement,
  // the caller's `suppressOpen`) and the sole-tooltip registry's containment
  // test, which is why this is unconditional rather than gated on the two
  // opt-in props: a tooltip that cannot name its trigger cannot tell a nested
  // bubble from an unrelated one. The Radix asChild trigger merges the ref
  // with its own. Nothing else is added: the child keeps its own handlers
  // untouched. [L06]
  //
  // COMPOSED, never assigned: a `ref` in the clone's props replaces the
  // child's own, and a trigger that has been given a tooltip must not lose the
  // node it was already reporting. A choice segment's ref is what puts it in
  // the array its group's movement cursor moves over, so an assignment here
  // costs the whole group its keyboard cursor while everything still looks
  // right on screen.
  const trigger = React.cloneElement(children, {
    ref: composeRefs(refOfElement<Element>(children), triggerCallbackRef),
  } as Record<string, unknown>);

  // Read off the live trigger while the bubble stands, which is the only time
  // the content renders ([L06]).
  const paneBoundary = effectiveOpen ? paneBoundaryOf(triggerElRef.current) : null;

  return (
    <Tooltip.Root {...rest} {...rootProps}>
      <Tooltip.Trigger asChild>{trigger}</Tooltip.Trigger>
      <Tooltip.Portal container={overlayRoot}>
        <Tooltip.Content
          ref={contentCallbackRef}
          data-slot="tug-tooltip"
          data-variant={variant}
          data-pinned={pinned ? "true" : undefined}
          className={cn("tug-tooltip-content", inModal && "tug-tooltip-in-modal")}
          side={side}
          align={align}
          sideOffset={sideOffset}
          collisionBoundary={paneBoundary ?? []}
          collisionPadding={paneBoundary !== null ? PANE_COLLISION_PADDING_PX : 0}
        >
          {content}
          {shortcut && <kbd className="tug-tooltip-shortcut">{shortcut}</kbd>}
          {showArrow && <Tooltip.Arrow className="tug-tooltip-arrow" />}
        </Tooltip.Content>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}
