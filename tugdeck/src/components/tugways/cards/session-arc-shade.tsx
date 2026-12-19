/**
 * SessionArcShade — the shade that rises from the bottom of the Session card's
 * transcript and shows the card's cycle, or its arc when it has no cycle.
 *
 * Stays mounted for the life of the card and is raised and lowered by one data
 * attribute, which the CSS reads, so a raise builds nothing. Raised, it
 * stands on the
 * bottom of the transcript slot, never taller than four fifths of the slot,
 * and it pushes: the transcript gives up the height the shade takes, so its
 * last rows stand on the shade's top edge, as the two halves of a split view
 * do. This reverses the earlier rule that the shade lay over the transcript.
 * The transcript above it stays live while the shade is up, so a file it
 * names opens as it would with the shade down. This reverses the earlier
 * rule that it was made inert.
 * Lowered, the shade itself is inert and translated out of its clipping
 * pane, and the transcript has the whole slot.
 *
 * A cycle's shade takes its height when it rises: what it holds, or the
 * height the user set with the grip on its top edge, which the card keeps
 * (`cycleShadeHeightKey`, in the shade-height domain). That is its rest. A
 * press inside it never moves the map for a beat, so the press is answered
 * under the pointer; then the shade makes one movement to the height that
 * shows what the press opened, up into the transcript as far as leaves 72 px
 * of it showing, and back to its rest when what was open closes. This
 * reverses the earlier rule that a press in the shade never moved the map at
 * all. The adjustment is never kept: the grip, a lowering and a new rest each
 * drop it.
 *
 * Whether it is raised is read from the card's `ArcShadeController`, and the
 * arc it shows from the session's binding. While raised and not covered by
 * another shade it holds a focus mode of its own: the key view moves into the
 * shade, Escape lowers it, and lowering restores the key view that was
 * current when it rose and puts the keyboard back on it, ring or caret; with
 * none to return to, the card is asked to take the keyboard. The composer
 * below stays live.
 *
 * It reads `Cycle` when the session has a cycle and `Arc` when it has none.
 * A bound arc always has a cycle to show: its own, or the cycle of one it is
 * about to be. The control that lowers it is in the header in every form.
 * For the hint, which a session with no cycle and no arc is shown, the
 * header, the footer and the frame are this component's and the body is its
 * children: the footer carries Done at its trailing edge, as the History
 * shade's does, and the key view lands there. For a cycle, a cycle of one
 * included, the body brings its own header and its own two-line footer,
 * which stand where this component's would; a shelved cycle's header alone
 * carries its one verb, Unshelve, and the frame draws no Done under it. The
 * body's lowering control
 * takes the focus seat this component hands down through
 * `ArcShadeLowerContext`, and the key view lands on it.
 *
 * A Changes or History shade stands over a raised shade without lowering it
 * (`covered`). Covered, the shade is inert and gives up its focus mode, and
 * takes both back when the other shade leaves.
 * Composes `TugPushButton` and `TugTooltip`, which keep their own
 * tokens.
 *
 * Laws: [L02] the raised state enters through `useSyncExternalStore`,
 *       [L03] the focus mode is set in a layout effect, [L06] the rise and fall are CSS on a data attribute,
 *       [L11] the header's buttons emit and the card's store owns the state,
 *       [L13] the motion is a declarative transition, [L16] pairings declared,
 *       [L19] component authoring guide, [L20] composed children keep their
 *       tokens, [L22] the transcript's push is a direct DOM write
 */

import "./session-arc-shade.css";

import React, { createContext, useCallback, useContext, useId, useLayoutEffect, useMemo, useRef } from "react";
import { TugLabel } from "../tug-label";

import { ChevronDown } from "lucide-react";

import { CYCLE_SHADE_TRANSCRIPT_FLOOR_PX } from "@/components/tugways/cycle-surface/cycle-adjust-model";
import {
  CYCLE_ADJUST_MOVE_PROPERTY,
  type CycleAdjustHost,
  type CycleAdjustPort,
  mapSqueezeOf,
  useCycleAdjust,
} from "@/components/tugways/cycle-surface/cycle-adjust";
import { FocusManagerContext } from "@/components/tugways/focus-manager";
import { TugPushButton } from "@/components/tugways/tug-push-button";
import { TugTooltip } from "@/components/tugways/tug-tooltip";
import { useFocusTrap } from "@/components/tugways/use-focus-trap";
import type { ArcShadeController } from "@/lib/arc-shade-controller";
import { useArcForSession } from "@/lib/arc-session-index";
import { CardIdContext } from "@/lib/card-id-context";
import { useSyncExternalStore } from "@/lib/gesture-scope";
import { layoutPxOf } from "@/lib/page-zoom-store";

import {
  readPersistedShadeFrac,
  subscribeShadeHeightDomain,
  writePersistedShadeFrac,
} from "@/components/tugways/shade-height";

import { clampCycleShadeFrac, cycleShadeForm, cycleShadeHeightKey } from "./session-cycle-shade-model";
import { cardChromeAround, naturalShadePx, reportShadeHeight } from "@/lib/shade-reservation";

import { snapShadeDown } from "./shade-displace";
import { useShadeCycle } from "./use-session-cycle";

/** Focus order of the header's lowering control, first in the shade's walk. */
const LOWER_FOCUS_ORDER = 0;
/** Focus order of the footer's Done button, where the key view lands when there is one. */
const DONE_FOCUS_ORDER = 1;
/** The shade's height, written on the transcript pane it pushes. */
const ARC_SHADE_PUSH_PROPERTY = "--tugx-arc-shade-push";
/** What times this shade's share of the pane's push; zeroed while it is displaced. */
const ARC_SHADE_RISE_PROPERTY = "--tugx-arc-shade-rise";

/**
 * The focus seat of the shade's lowering control. A body that draws its own
 * header, as a cycle of several entries does, gives its lowering control this
 * seat, so the key view the frame places on a raise lands on it.
 */
export interface ArcShadeLowerSeat {
  focusGroup: string;
  focusOrder: number;
}

export const ArcShadeLowerContext = createContext<ArcShadeLowerSeat | null>(null);

/**
 * The shade's click-then-adjust port. A cycle body hands it to its surface,
 * which tells it of each press, and routes its change of view through it.
 */
export const ArcShadeAdjustContext = createContext<CycleAdjustPort | null>(null);

/** Whether `el` has a transition on `property` that takes any time. */
function transitions(el: HTMLElement, property: string): boolean {
  const style = getComputedStyle(el);
  const props = style.transitionProperty.split(",").map((p) => p.trim());
  const durations = style.transitionDuration.split(",").map((d) => parseFloat(d) || 0);
  return props.some((p, i) => (p === property || p === "all") && (durations[i % durations.length] ?? 0) > 0);
}

export interface SessionArcShadeProps {
  /** The card's arc shade store; the shade is raised while its snapshot is true. */
  controller: ArcShadeController;
  /**
   * The card's session, or null while it has none. The arc that session is
   * bound to is named in the header.
   */
  tugSessionId: string | null;
  /**
   * The transcript pane this shade pushes. It gives up the shade's height
   * while the shade is raised, and stays live.
   */
  transcriptPaneRef: React.RefObject<HTMLElement | null>;
  /**
   * Whether another shade stands over this one. A covered shade stays raised
   * and is inert, and holds no focus mode until the other shade leaves.
   */
  covered?: boolean;
  /**
   * Take the keyboard back. Called when the shade lowers and there is no key
   * view to return to, so the caret goes home to where the card keeps it.
   */
  onReturnKeyboard?: () => void;
  /** The shade's body, beneath the header. */
  children?: React.ReactNode;
}

export function SessionArcShade({
  controller,
  tugSessionId,
  transcriptPaneRef,
  covered = false,
  onReturnKeyboard,
  children,
}: SessionArcShadeProps): React.ReactElement {
  // The card's one store says which pushup shade is up; this one is the
  // cycle's, and lowers only itself.
  const raised = useSyncExternalStore(controller.subscribe, controller.getSnapshot) === "cycle";
  const lower = useCallback(() => controller.lower("cycle"), [controller]);
  const arc = useArcForSession(tugSessionId);
  // Which body the shade holds: the cycle body for any cycle, the stand-in
  // for a bound arc no cycle holds included, and the hint otherwise.
  const cycle = useShadeCycle(tugSessionId, arc);
  const form = cycleShadeForm(cycle);
  const several = form === "several";
  // A shelved cycle's body carries its one verb, Unshelve, at the trailing
  // edge of its last line, so the frame draws no Done under it: two buttons
  // stacked at one edge read as two defaults. Escape and the header's
  // chevron lower it, as they lower a cycle body.
  const ownsFoot = several || form === "shelved";
  const noun = cycle !== null ? "Cycle" : "Arc";
  const lowerLabel = cycle !== null ? "Lower the cycle" : "Lower the arc";
  // The shade is in use while it is raised and nothing stands over it.
  const live = raised && !covered;

  // The shade's own focus mode. Pushed before the seed below runs, so the key
  // view the mode restores on pop is the one that was current before the rise.
  const { FocusModeScope } = useFocusTrap({ active: live, onEscapeDismiss: lower });

  const focusGroup = useId();
  const lowerSeat = useMemo<ArcShadeLowerSeat>(
    () => ({ focusGroup, focusOrder: LOWER_FOCUS_ORDER }),
    [focusGroup],
  );
  // Where the key view lands: Done when the frame carries it, and the
  // lowering control when the body stands in Done's place.
  const landingOrder = ownsFoot ? LOWER_FOCUS_ORDER : DONE_FOCUS_ORDER;
  const manager = useContext(FocusManagerContext);
  const cardId = useContext(CardIdContext);
  const rootRef = useRef<HTMLElement | null>(null);
  // Read through a ref so a fresh closure from the card never re-runs the
  // effect that raises and lowers ([L07]).
  const onReturnKeyboardRef = useRef(onReturnKeyboard);
  onReturnKeyboardRef.current = onReturnKeyboard;
  useLayoutEffect(() => {
    if (!live || manager === null) return;
    const root = rootRef.current;
    manager.place(
      cardId,
      { kind: "focus-key", focusKey: `${focusGroup}:${landingOrder}` },
      // The cycle's lowering control holds the key view as a plain ghost
      // button: a keyboard placement would promote it to the filled role
      // style, and a chevron that rises filled reads as the shade's default
      // act. Tab from it paints the ring as any keyboard move does. Done is
      // the default act, so it lands with its ring.
      { modality: ownsFoot ? "pointer" : "keyboard" },
    );
    // The shade took the keyboard when it rose, so it owes it back when it
    // lowers. The trap's pop, which runs before this cleanup, restores the key
    // view and grants it. But the shade is most often lowered from inside one
    // of the engine's own gestures, Escape or a press on a stop, and the
    // engine ends such a gesture by parking the keyboard on its sink, after
    // the pop and over the grant it made. So the hand-back is made a
    // microtask later, when that gesture has finished: the restored key view
    // is projected through the engine, ring or caret, and with no key view to
    // return to the card is asked to take the keyboard. A caret that has
    // already gone somewhere of its own, a field the user clicked into or one
    // a surface rising in the shade's place has claimed, is left where it is,
    // and a shade raised again in the meantime keeps what it took. A shade
    // that is still raised was only covered: the shade over it has the
    // keyboard now, and there is nothing to hand back.
    return () => {
      queueMicrotask(() => {
        if (controller.anyRaised()) return;
        const active = document.activeElement;
        const inAField =
          active instanceof HTMLElement &&
          root?.contains(active) !== true &&
          (active.isContentEditable || active.matches("input, textarea"));
        if (inAField) return;
        if (manager.keyView() !== null) manager.focusKeyView();
        else onReturnKeyboardRef.current?.();
      });
    };
  }, [live, manager, cardId, focusGroup, landingOrder, ownsFoot, controller]);

  // The transcript above the shade stays live: the shade pushes it rather
  // than lying over it, so the two are the halves of a split view, and a
  // file named in the transcript opens with the shade up.
  // The shade pushes. The transcript pane is told the shade's height for as
  // long as the card lives, and the CSS gives the pane that much less of the
  // slot while the shade is raised, on the rise's own curve. So the
  // transcript's last rows stand on the shade's top edge through the rise,
  // an adjustment and a drag of the grip. DOM writes, never React state
  // ([L06], [L22]).
  useLayoutEffect(() => {
    const root = rootRef.current;
    const pane = transcriptPaneRef.current;
    if (root === null || pane === null) return;
    const write = (px: number): void => pane.style.setProperty(ARC_SHADE_PUSH_PROPERTY, `${px}px`);
    const observer = new ResizeObserver((entries) => {
      const box = entries[entries.length - 1]?.borderBoxSize[0];
      if (box !== undefined) write(box.blockSize);
    });
    observer.observe(root);
    return () => {
      observer.disconnect();
      pane.style.removeProperty(ARC_SHADE_PUSH_PROPERTY);
    };
  }, [transcriptPaneRef]);

  // A cycle's rest, taken as it rises. The height the user set with the grip
  // is the card's, and wins; otherwise the shade takes what it holds,
  // measured once as it rises, and the CSS cap keeps either under four
  // fifths. A press never moves the map for a beat; then the shade adjusts
  // above this rest (below) and comes back to it. A shade that lowers falls
  // at the height it stands at and is back at its rest by the next rise.
  // DOM writes, never React state ([L06]); the stored height enters through
  // `useSyncExternalStore` ([L02]).
  const heightKey = cardId !== null ? cycleShadeHeightKey(cardId) : null;
  const getSetFrac = useCallback(
    () => (heightKey !== null ? readPersistedShadeFrac(heightKey) : null),
    [heightKey],
  );
  const setFrac = useSyncExternalStore(subscribeShadeHeightDomain, getSetFrac);
  const cycleId = cycle?.id ?? null;

  // Click, then adjust. The rest is whatever the height effect below wrote;
  // the first grant records it, and a grant of null writes it back. The
  // adjustment lifts the four-fifths cap to leave the transcript its floor,
  // and is never written to the stored height ([L06]: all DOM writes).
  const restRef = useRef<{ px: number; style: string } | null>(null);
  const restEndRef = useRef<(() => void) | null>(null);
  // Whether the rest is only what the shade holds (no height set with the
  // grip). Such a rest follows what it holds: when what a press opened
  // closes, the shade comes back to fit what is left, not to the height it
  // happened to rise at.
  const fitRef = useRef(false);
  // What a several-cycle shade holds, uncapped: its chrome, its list's rows
  // and the list's padding. The fitting rest is this under the cap, and the
  // room the shade asks of its card's slot is this whole. Every term is read
  // from the same fractional boxes, so the answer is the same at any height
  // the shade stands at: read in whole pixels, the chrome moved by a pixel
  // with the height, and the fit written at a movement's end could differ
  // from the one read a frame later, which stepped the shade again.
  const holdsOf = useCallback((root: HTMLElement): number | null => {
    const list = root.querySelector<HTMLElement>('[data-slot="cycle-surface-list"]');
    if (list === null) return null;
    const surface = list.closest<HTMLElement>('[data-slot="cycle-surface"]');
    const chrome =
      layoutPxOf(root.getBoundingClientRect().height - list.getBoundingClientRect().height) +
      (surface !== null ? mapSqueezeOf(surface) : 0);
    const first = list.firstElementChild;
    const last = list.lastElementChild;
    const style = getComputedStyle(list);
    const pads = (Number.parseFloat(style.paddingBlockStart) || 0) + (Number.parseFloat(style.paddingBlockEnd) || 0);
    const content =
      first === null || last === null ? 0 : layoutPxOf(last.getBoundingClientRect().bottom - first.getBoundingClientRect().top);
    return chrome + content + pads;
  }, []);
  const fitOf = useCallback((root: HTMLElement): number | null => {
    const pane = root.parentElement;
    if (!fitRef.current || pane === null) return null;
    const holds = holdsOf(root);
    if (holds === null) return null;
    // The CSS cap at rest: four fifths of the pane.
    const cap = layoutPxOf(pane.getBoundingClientRect().height) * 0.8;
    return Math.ceil(Math.min(holds, cap));
  }, [holdsOf]);
  const adjustHost = useMemo<CycleAdjustHost>(
    () => ({
      leads: true,
      scroller: (surface) => surface.querySelector<HTMLElement>('[data-slot="cycle-surface-list"]'),
      subjectTop: () => 0,
      spans: (surface, list) => {
        const root = rootRef.current;
        const pane = root?.parentElement ?? null;
        if (root === null || pane === null || !root.isConnected) return null;
        // The pin stands in the shade's chrome, so a map squeezed by an earlier
        // press is counted at its own height.
        const chrome = root.offsetHeight - list.clientHeight + mapSqueezeOf(surface);
        const fit = fitOf(root);
        const rest = fit ?? restRef.current?.px ?? root.offsetHeight;
        const room = layoutPxOf(pane.getBoundingClientRect().height) - CYCLE_SHADE_TRANSCRIPT_FLOOR_PX;
        return { chrome, rest, room: Math.max(rest, room) };
      },
      grant: (height, moveMs) => {
        const root = rootRef.current;
        if (root === null) return;
        restEndRef.current?.();
        restEndRef.current = null;
        root.style.setProperty(CYCLE_ADJUST_MOVE_PROPERTY, `${moveMs}ms`);
        if (height !== null) {
          if (restRef.current === null) restRef.current = { px: root.offsetHeight, style: root.style.height };
          root.dataset.adjusting = "true";
          root.dataset.adjusted = "true";
          root.style.height = `${height}px`;
          return;
        }
        const rest = restRef.current;
        restRef.current = null;
        // A fitting rest is read now, from what the shade holds now.
        const fit = fitOf(root);
        if (rest === null && fit === null) return;
        const target = fit ?? rest!.px;
        const now = root.offsetHeight;
        if (rest === null && Math.abs(now - target) < 0.5) return;
        root.dataset.adjusting = "true";
        root.style.height = fit !== null ? `${fit}px` : rest!.style;
        const finish = (): void => {
          delete root.dataset.adjusted;
          delete root.dataset.adjusting;
        };
        // The cap comes back only once the height is under it again. With no
        // movement to wait for, no `transitionend` would ever come.
        if (moveMs <= 0 || Math.abs(now - target) < 0.5 || !transitions(root, "height")) {
          finish();
          return;
        }
        const onEnd = (e: TransitionEvent): void => {
          if (e.target !== root || e.propertyName !== "height") return;
          root.removeEventListener("transitionend", onEnd);
          restEndRef.current = null;
          finish();
        };
        root.addEventListener("transitionend", onEnd);
        restEndRef.current = () => root.removeEventListener("transitionend", onEnd);
      },
    }),
    [fitOf],
  );
  const adjust = useCycleAdjust(adjustHost);

  // A shade that lowers drops its adjustment where nobody sees it: a beat
  // still pending is dropped at once, so it never grants a height during the
  // fall, and the rest goes back once the fall's transform has ended. A
  // shade another took the place of has no fall to wait for.
  useLayoutEffect(() => {
    if (raised) return;
    adjust.cancel();
    const root = rootRef.current;
    if (root === null || restRef.current === null || controller.anyRaised() || !transitions(root, "transform")) {
      adjust.reset();
      return;
    }
    const onEnd = (e: TransitionEvent): void => {
      if (e.target !== root || e.propertyName !== "transform") return;
      root.removeEventListener("transitionend", onEnd);
      adjust.reset();
    };
    root.addEventListener("transitionend", onEnd);
    return () => root.removeEventListener("transitionend", onEnd);
  }, [raised, adjust, controller]);

  useLayoutEffect(() => {
    const root = rootRef.current;
    if (root === null || !raised) return;
    // A new rest drops any adjustment before it is written.
    adjust.reset();
    fitRef.current = several && setFrac === null;
    if (!several) {
      root.style.height = "";
      return;
    }
    if (setFrac !== null) {
      root.style.height = `${clampCycleShadeFrac(setFrac) * 100}%`;
      return;
    }
    root.style.height = "";
    root.style.height = `${root.offsetHeight}px`;
  }, [raised, several, setFrac, cycleId, adjust]);

  // Raised, the transcript gives way. This runs after the rest is written
  // above, so the height the transcript is pushed by is the height the shade
  // rises at, read in the frame it rises.
  useLayoutEffect(() => {
    const root = rootRef.current;
    const pane = transcriptPaneRef.current;
    if (root === null || pane === null || !raised) return;
    pane.style.setProperty(ARC_SHADE_PUSH_PROPERTY, `${layoutPxOf(root.getBoundingClientRect().height)}px`);
    pane.dataset.arcShadePushed = "true";
    return () => {
      delete pane.dataset.arcShadePushed;
    };
  }, [raised, several, setFrac, cycleId, transcriptPaneRef]);

  // Raised, the shade asks its card's slot for the room that holds its rest
  // whole, and a fitting rest follows the room it is given. The rest is what
  // the shade holds (`holdsOf`) for several cycles, or the shade's body for a
  // single one; a height set with the grip is a share of the slot, so it asks
  // for nothing past the click's bid. When the slot grows under a fitting
  // rest that the cap had cut short, the rest is fitted again, so the shade
  // stands whole in the room it asked for. The card drops the claim when no
  // shade is up. DOM measurement and writes, never React state ([L06],
  // [L22]).
  useLayoutEffect(() => {
    const root = rootRef.current;
    const pane = root?.parentElement ?? null;
    if (root === null || pane === null || !raised || setFrac !== null) return;
    const report = (): void => {
      // A resize delivered after the lower must not claim the room back.
      if (!controller.isRaised("cycle")) return;
      if (fitRef.current && root.dataset.adjusted === undefined) {
        const fit = fitOf(root);
        if (fit !== null && Math.abs(fit - root.offsetHeight) >= 0.5) root.style.height = `${fit}px`;
      }
      const chrome = cardChromeAround(root);
      if (chrome === null) return;
      const holds = several
        ? holdsOf(root)
        : naturalShadePx(root, root.querySelector<HTMLElement>(".session-arc-shade-body"));
      if (holds === null) return;
      reportShadeHeight(cardId, "cycle", Math.ceil(holds), chrome);
    };
    const observer = new ResizeObserver(report);
    observer.observe(pane);
    const list = root.querySelector<HTMLElement>('[data-slot="cycle-surface-list"]');
    if (list !== null) for (const row of list.children) observer.observe(row);
    const body = root.querySelector<HTMLElement>(".session-arc-shade-body");
    if (body !== null) for (const child of body.children) observer.observe(child);
    report();
    return () => observer.disconnect();
  }, [raised, several, setFrac, cycleId, cardId, controller, fitOf, holdsOf]);

  // Displaced. A reading raised in this shade's place makes it disappear at
  // once: the fall is skipped and the transcript has the whole slot again in
  // the same frame, before the reading's rise pushes it. Lowered with
  // nothing in its place, the shade falls as it always has. This runs after
  // the push above has been taken off the pane, in the commit that lowered
  // the shade ([L06], [L22]).
  const wasRaisedRef = useRef(raised);
  useLayoutEffect(() => {
    const was = wasRaisedRef.current;
    wasRaisedRef.current = raised;
    const root = rootRef.current;
    if (!was || raised || root === null || !controller.anyRaised()) return;
    snapShadeDown(root, transcriptPaneRef.current, ARC_SHADE_RISE_PROPERTY);
  }, [raised, controller, transcriptPaneRef]);

  // The grip on a cycle's top edge: dragged, it sets the shade's height, and
  // the card keeps the height it was let go at.
  const onGripDown = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (event.button !== 0) return;
      const root = rootRef.current;
      const pane = root?.parentElement ?? null;
      if (root === null || pane === null) return;
      // A drag from an adjusted height starts from there and drops the
      // adjustment: where it is let go is the new rest.
      const from = root.offsetHeight;
      adjust.reset();
      root.style.height = `${from}px`;
      const rect = pane.getBoundingClientRect();
      if (rect.height <= 0) return;
      event.preventDefault();
      const grip = event.currentTarget;
      grip.setPointerCapture(event.pointerId);
      let frac = clampCycleShadeFrac(from / rect.height);
      const onMove = (move: PointerEvent): void => {
        frac = clampCycleShadeFrac((rect.bottom - move.clientY) / rect.height);
        root.style.height = `${frac * 100}%`;
      };
      const onUp = (): void => {
        grip.removeEventListener("pointermove", onMove);
        grip.removeEventListener("pointerup", onUp);
        grip.removeEventListener("pointercancel", onUp);
        if (heightKey !== null) writePersistedShadeFrac(heightKey, frac);
      };
      grip.addEventListener("pointermove", onMove);
      grip.addEventListener("pointerup", onUp);
      grip.addEventListener("pointercancel", onUp);
    },
    [heightKey, adjust],
  );

  return (
    <section
      ref={rootRef}
      data-slot="session-arc-shade"
      className="session-arc-shade"
      data-raised={raised ? "true" : "false"}
      data-form={form}
      data-covered={raised && covered ? "true" : undefined}
      aria-label={noun}
      aria-hidden={!live}
      inert={!live}
    >
      <FocusModeScope>
        {several ? (
          <div
            className="session-arc-shade-grip"
            data-slot="session-arc-shade-grip"
            aria-hidden
            onPointerDown={onGripDown}
          >
            <span className="session-arc-shade-grip-handle" />
          </div>
        ) : null}
        {several ? null : (
          <header className="session-arc-shade-head" data-slot="session-arc-shade-head">
            <TugLabel size="2xs" volume="eyebrow" className="session-arc-shade-label" data-slot="session-arc-shade-label">
              {noun}
            </TugLabel>
            <span className="session-arc-shade-lower" data-slot="session-arc-shade-lower">
              <TugTooltip content={lowerLabel}>
                <TugPushButton
                  size="xs"
                  subtype="icon"
                  emphasis="ghost"
                  icon={<ChevronDown size={16} />}
                  aria-label={lowerLabel}
                  focusGroup={focusGroup}
                  focusOrder={LOWER_FOCUS_ORDER}
                  onClick={lower}
                />
              </TugTooltip>
            </span>
          </header>
        )}
        <div className="session-arc-shade-body" data-slot="session-arc-shade-body">
          <ArcShadeLowerContext.Provider value={lowerSeat}>
            <ArcShadeAdjustContext.Provider value={several ? adjust : null}>{children}</ArcShadeAdjustContext.Provider>
          </ArcShadeLowerContext.Provider>
        </div>
        {ownsFoot ? null : (
          <footer className="session-arc-shade-foot" data-slot="session-arc-shade-foot">
            <TugPushButton
              size="sm"
              minWidth="action"
              emphasis="primary"
              role="action"
              focusGroup={focusGroup}
              focusOrder={DONE_FOCUS_ORDER}
              persistentDefaultRing
              onClick={lower}
            >
              Done
            </TugPushButton>
          </footer>
        )}
      </FocusModeScope>
    </section>
  );
}
