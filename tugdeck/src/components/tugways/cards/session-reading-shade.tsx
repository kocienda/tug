/**
 * SessionReadingShade — the pushup shade a STATE, TIME, CONTEXT or JOBS cell
 * raises: that cell's reading, under a header with its title and a lowering
 * chevron.
 *
 * It is the cycle shade's frame (`session-arc-shade.tsx`) in its plain form,
 * and wears the same classes: it stands on the bottom of the transcript slot,
 * above the status row, and the transcript gives up the height it takes and
 * stays live. A reading is a glance sized by what it holds: no Done footer, no
 * grip and no kept height. It takes the height of its body up to four fifths
 * of the slot, and past that the body scrolls.
 *
 * One element serves the four readings. Which one it shows is the card's
 * shade store's value; the cycle's kind is the other shade's, and while that
 * one or none is up this shade is lowered. The body is mounted when its kind
 * rises and kept through the fall, so the shade falls with what it showed.
 *
 * A change of shade is not a fall. When the cycle shade takes this one's
 * place it is gone at once, and when one reading takes another's the shade
 * drops to the floor in that frame and plays its whole rise with the new
 * body, the transcript's push with it (`shade-displace.ts`).
 *
 * While raised and not covered it holds a focus mode of its own, as the cycle
 * shade does: the key view moves to the lowering chevron, Escape lowers the
 * shade, and lowering hands the keyboard back. It lowers by its cell, its
 * chevron or Escape, and never on a press outside it: the transcript above is
 * live, so a press there is a press on the transcript.
 *
 * Laws: [L02] the raised kind enters through `useSyncExternalStore`,
 *       [L03] the focus mode is set in a layout effect, [L06] the rise and
 *       fall are CSS on a data attribute, [L11] the chevron emits and the
 *       card's store owns the state, [L13] the motion is a declarative
 *       transition, [L19] component authoring guide, [L20] composed children
 *       keep their tokens, [L22] the transcript's push is a direct DOM write
 */

import "./session-arc-shade.css";

import React, { useCallback, useContext, useId, useLayoutEffect, useRef, useState } from "react";
import { TugLabel } from "../tug-label";

import { ChevronDown } from "lucide-react";

import { FocusManagerContext } from "@/components/tugways/focus-manager";
import { TugPushButton } from "@/components/tugways/tug-push-button";
import { TugTooltip } from "@/components/tugways/tug-tooltip";
import { useFocusTrap } from "@/components/tugways/use-focus-trap";
import { type ArcShadeController, type ReadingShadeKind, readingShadeOf } from "@/lib/arc-shade-controller";
import { CardIdContext } from "@/lib/card-id-context";
import { useSyncExternalStore } from "@/lib/gesture-scope";
import { layoutPxOf } from "@/lib/page-zoom-store";

import { cardChromeAround, naturalShadePx, reportShadeHeight } from "@/lib/shade-reservation";

import { snapShadeDown } from "./shade-displace";

/** Focus order of the header's lowering control, the shade's landing stop. */
const LOWER_FOCUS_ORDER = 0;
/** The shade's height, written on the transcript pane it pushes. */
const READING_SHADE_PUSH_PROPERTY = "--tugx-reading-shade-push";
/** What times this shade's share of the pane's push; zeroed while it is displaced. */
const READING_SHADE_RISE_PROPERTY = "--tugx-reading-shade-rise";
const LOWER_LABEL = "Lower the shade";

/** Whether `el` has a transition on `property` that takes any time. */
function transitions(el: HTMLElement, property: string): boolean {
  const style = getComputedStyle(el);
  const props = style.transitionProperty.split(",").map((p) => p.trim());
  const durations = style.transitionDuration.split(",").map((d) => parseFloat(d) || 0);
  return props.some((p, i) => (p === property || p === "all") && (durations[i % durations.length] ?? 0) > 0);
}

export interface SessionReadingShadeProps {
  /** The card's pushup shade store; this shade is raised while its value is a reading's kind. */
  controller: ArcShadeController;
  /** The header's title for each reading. */
  titles: Record<ReadingShadeKind, string>;
  /** The body for each reading. Only the shown one is mounted. */
  bodies: Record<ReadingShadeKind, React.ReactNode>;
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
}

export function SessionReadingShade({
  controller,
  titles,
  bodies,
  transcriptPaneRef,
  covered = false,
  onReturnKeyboard,
}: SessionReadingShadeProps): React.ReactElement {
  const kind = readingShadeOf(useSyncExternalStore(controller.subscribe, controller.getSnapshot));
  const raised = kind !== null;
  // The reading shown: the raised one, or the last one through its fall.
  const [held, setHeld] = useState<ReadingShadeKind | null>(null);
  if (kind !== null && held !== kind) setHeld(kind);
  const shown = kind ?? held;
  // Lower whichever reading is up, and never the cycle shade.
  const lower = useCallback(() => {
    const up = readingShadeOf(controller.getSnapshot());
    if (up !== null) controller.lower(up);
  }, [controller]);
  // The shade is in use while it is raised and nothing stands over it.
  const live = raised && !covered;

  // The shade's own focus mode. Pushed before the placement below runs, so
  // the key view the mode restores on pop is the one current before the rise.
  const { FocusModeScope } = useFocusTrap({ active: live, onEscapeDismiss: lower });

  const focusGroup = useId();
  const manager = useContext(FocusManagerContext);
  const cardId = useContext(CardIdContext);
  const rootRef = useRef<HTMLElement | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  // Read through a ref so a fresh closure from the card never re-runs the
  // effect that raises and lowers ([L07]).
  const onReturnKeyboardRef = useRef(onReturnKeyboard);
  onReturnKeyboardRef.current = onReturnKeyboard;
  useLayoutEffect(() => {
    if (!live || manager === null) return;
    const root = rootRef.current;
    // The chevron holds the key view as a plain ghost button, as the cycle's
    // does: a keyboard placement would paint it as the shade's default act.
    manager.place(
      cardId,
      { kind: "focus-key", focusKey: `${focusGroup}:${LOWER_FOCUS_ORDER}` },
      { modality: "pointer" },
    );
    // The hand-back, made a microtask after the trap's pop for the reason the
    // cycle shade gives (`session-arc-shade.tsx`): the gesture that lowered
    // the shade parks the keyboard after the pop. A shade still up, this one
    // covered or another raised in its place, keeps the keyboard; so does a
    // field the caret has already gone to.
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
  }, [live, manager, cardId, focusGroup, controller]);

  // The push. The transcript pane is told this shade's height as it changes,
  // and the CSS gives the pane that much less of the slot while the shade is
  // raised, on the rise's own curve. DOM writes, never React state ([L06],
  // [L22]).
  useLayoutEffect(() => {
    const root = rootRef.current;
    const pane = transcriptPaneRef.current;
    if (root === null || pane === null) return;
    const observer = new ResizeObserver((entries) => {
      const box = entries[entries.length - 1]?.borderBoxSize[0];
      if (box !== undefined) pane.style.setProperty(READING_SHADE_PUSH_PROPERTY, `${box.blockSize}px`);
    });
    observer.observe(root);
    return () => {
      observer.disconnect();
      pane.style.removeProperty(READING_SHADE_PUSH_PROPERTY);
    };
  }, [transcriptPaneRef]);

  // A change of shade. One reading taking another's place puts the shade on
  // the floor first, so the outgoing reading is gone in this frame and the
  // incoming one plays the whole rise; the cycle shade taking a reading's
  // place leaves this shade gone at once, with no fall. Declared ahead of the
  // push below, so on a change of reading the pane is told to give way only
  // after it has had the whole slot back ([L06], [L22]: all DOM writes, in
  // the commit that changed the kind).
  const lastKindRef = useRef(kind);
  useLayoutEffect(() => {
    const last = lastKindRef.current;
    lastKindRef.current = kind;
    const root = rootRef.current;
    if (root === null || last === null || last === kind) return;
    const pane = transcriptPaneRef.current;
    if (kind !== null) {
      // Reading to reading: React has left the shade marked raised, so it is
      // marked lowered for the snap and raised again for the rise.
      root.dataset.raised = "false";
      snapShadeDown(root, pane, READING_SHADE_RISE_PROPERTY);
      root.dataset.raised = "true";
      return;
    }
    if (controller.anyRaised()) snapShadeDown(root, pane, READING_SHADE_RISE_PROPERTY);
  }, [kind, controller, transcriptPaneRef]);

  // Raised, the transcript gives way by the height the shade rises at, read
  // in the commit that mounted its body.
  useLayoutEffect(() => {
    const root = rootRef.current;
    const pane = transcriptPaneRef.current;
    if (root === null || pane === null || !raised) return;
    // A log that follows its newest row says so on its scroller
    // (`data-stick-to-bottom`). A reading taller than the shade opens with
    // that scroller's foot at the body's foot, so the newest row is in view
    // and what stands beneath it is a scroll away ([L06]: a DOM scroll).
    const body = bodyRef.current;
    const follower = body?.querySelector<HTMLElement>("[data-stick-to-bottom]") ?? null;
    if (body !== null && follower !== null) {
      const over = follower.getBoundingClientRect().bottom - body.getBoundingClientRect().bottom;
      if (over > 0) body.scrollTop += layoutPxOf(over);
    }
    pane.style.setProperty(READING_SHADE_PUSH_PROPERTY, `${layoutPxOf(root.getBoundingClientRect().height)}px`);
    pane.dataset.readingShadePushed = "true";
    return () => {
      delete pane.dataset.readingShadePushed;
    };
  }, [raised, kind, transcriptPaneRef]);

  // Raised, the shade asks its card's slot for the room that holds it whole:
  // its natural height, what its body holds with no cap over it, and the
  // card's chrome around the slot. The report supersedes the bid the click
  // made, and follows the reading as it grows or shrinks; the card drops the
  // claim when no shade is up. A folded card's slot is shut and reports
  // nothing. Observed by DOM measurement, never React state ([L06], [L22]).
  useLayoutEffect(() => {
    const root = rootRef.current;
    const body = bodyRef.current;
    if (root === null || body === null || kind === null) return;
    const report = (): void => {
      // A resize delivered after the lower, before this effect is torn down,
      // must not claim the room back.
      if (readingShadeOf(controller.getSnapshot()) !== kind) return;
      const chrome = cardChromeAround(root);
      if (chrome === null) return;
      reportShadeHeight(cardId, kind, naturalShadePx(root, body), chrome);
    };
    const observer = new ResizeObserver(report);
    observer.observe(root);
    observer.observe(body);
    for (const child of body.children) observer.observe(child);
    const slot = root.closest(".session-view-slot");
    if (slot !== null) observer.observe(slot);
    report();
    return () => observer.disconnect();
  }, [kind, cardId, controller]);

  // Lowered, the body leaves once the fall has ended, or at once when there
  // is no fall to wait for: no transition, or the cycle shade in its place.
  useLayoutEffect(() => {
    if (raised || held === null) return;
    const root = rootRef.current;
    if (root === null || controller.anyRaised() || !transitions(root, "transform")) {
      setHeld(null);
      return;
    }
    const onEnd = (e: TransitionEvent): void => {
      if (e.target !== root || e.propertyName !== "transform") return;
      setHeld(null);
    };
    root.addEventListener("transitionend", onEnd);
    root.addEventListener("transitioncancel", onEnd);
    return () => {
      root.removeEventListener("transitionend", onEnd);
      root.removeEventListener("transitioncancel", onEnd);
    };
  }, [raised, held, controller]);

  const title = shown !== null ? titles[shown] : undefined;
  return (
    <section
      ref={rootRef}
      data-slot="session-reading-shade"
      className="session-arc-shade"
      data-raised={raised ? "true" : "false"}
      data-form="reading"
      data-kind={shown ?? undefined}
      data-covered={raised && covered ? "true" : undefined}
      aria-label={title}
      aria-hidden={!live}
      inert={!live}
    >
      <FocusModeScope>
        <header className="session-arc-shade-head" data-slot="session-reading-shade-head">
          <TugLabel size="2xs" volume="eyebrow" className="session-arc-shade-label" data-slot="session-reading-shade-label">
            {title}
          </TugLabel>
          <span className="session-arc-shade-lower" data-slot="session-reading-shade-lower">
            <TugTooltip content={LOWER_LABEL}>
              <TugPushButton
                size="xs"
                subtype="icon"
                emphasis="ghost"
                icon={<ChevronDown size={16} />}
                aria-label={LOWER_LABEL}
                focusGroup={focusGroup}
                focusOrder={LOWER_FOCUS_ORDER}
                onClick={lower}
              />
            </TugTooltip>
          </span>
        </header>
        <div ref={bodyRef} className="session-arc-shade-body" data-slot="session-reading-shade-body">
          {shown !== null ? bodies[shown] : null}
        </div>
      </FocusModeScope>
    </section>
  );
}
