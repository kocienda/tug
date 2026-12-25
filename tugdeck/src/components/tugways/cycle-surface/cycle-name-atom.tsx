/**
 * `CycleNameAtom` — a cycle's name, as the place its atom is picked up.
 *
 * A cycle's name is drawn in four places: the head of an open cycle on the
 * Cycles & Arcs card, the head of the Session card shade's cycle, and a row of
 * the card's Shelved, Completed and Dropped folds. Each is this span. It
 * wears the annotator's `cycle` contract (`.tugx-annotation` plus
 * `data-tug-annotation="cycle"` and the payload's dataset), so a right-click
 * on it opens the registry's cycle menu — `Copy as Atom`, `Copy Cycle Id`,
 * and `Insert Atom into Prompt` where a composer is in reach — the same menu
 * any annotated entity offers, rather than a menu of its own.
 *
 * The span hosts that menu itself, because none of the four surfaces it sits
 * on mounts an annotation menu: a cycle head and a fold row are controls, not
 * text surfaces. The host answers only a press that landed on the stamped
 * name, so a right-click anywhere else on the row reaches whatever it reached
 * before. The `cycle` kind registers no click, so a plain press on the name
 * still opens or folds the cycle as it always did.
 *
 * **Laws:** [L06] — the contract is DOM attributes rendered by JSX; whether
 * the name looks pickable is CSS reading them, never React state. [L11] — the
 * menu's items are typed actions dispatched to this span's responder.
 *
 * **The atom.** Given `atom`, the name is drawn as a cycle's atom in running
 * text: the cycle's emblem, its name, and how many entries have landed out of
 * all of them, as `1/6`, with its stubs after it as `+14`. The whole count,
 * open questions and checked items included, is on hover. It wears the
 * session atom's skin (the 1px outline in the text colour at 30%, the 999px
 * radius, `--tugx-atom-height` and `--tugx-atom-font-size`), and the contract
 * moves to the pill so the whole of it is the place the atom is picked up. A
 * cycle has no lane, so the emblem stands bare, with no hue and no stadium.
 * The cycle's tint, a series hue 1 to 8 when it has one, colours the emblem
 * alone, as `data-tint` on the pill ([L06]).
 * The name keeps the `className` and `data-slot` it is given, inside the pill.
 *
 * @module components/tugways/cycle-surface/cycle-name-atom
 */

import "./cycle-name-atom.css";

import React, { useCallback, useRef } from "react";

import { TugTooltip } from "@/components/tugways/tug-tooltip";
import { useAnnotationMenu } from "@/components/tugways/use-annotation-menu";
import { useTextSurfaceContextMenu } from "@/components/tugways/use-text-surface-context-menu";
import { useOptionalResponder } from "@/components/tugways/use-responder";
import type { PromptInsertTarget } from "@/components/tugways/prompt-insert-target";
import { annotationFromEvent } from "@/lib/annotator/annotation-element";
import { dataAttributesForPayload, type CyclePayload } from "@/lib/annotator/payloads";
import { ANNOTATION_CLASS } from "@/lib/annotator/types";
import { emblemById, emblemTint } from "@/lib/emblems";
import { cn } from "@/lib/utils";

/** What a cycle's atom says beside its name. */
export interface CycleAtomFacts {
  /** The cycle's emblem id; absent while it has none yet. */
  emblem?: string;
  /** The emblem's tint, a series hue 1 to 8; absent or null for the ink. */
  tint?: number | null;
  /** How many entries have landed. */
  landed: number;
  /** How many arcs there are: stubs, spikes and checklists left out. */
  total: number;
  /** How many entries are stubs, drawn as `+n` when any are. */
  stubs: number;
  /** The whole count in words, which the drawn fraction says on hover. */
  countText: string;
}

/** The atom's count: `1/6`, and `+14` when entries wait for a brief. */
export function cycleAtomCount(facts: Pick<CycleAtomFacts, "landed" | "total" | "stubs">): {
  landed: string;
  stubs: string | null;
} {
  return {
    landed: `${facts.landed}/${facts.total}`,
    stubs: facts.stubs > 0 ? `+${facts.stubs}` : null,
  };
}

export interface CycleNameAtomProps {
  /** The cycle id: what the atom's value and `tugtool cycle show` read. */
  id: string;
  /** The cycle's name: what is drawn, and what the atom wears. */
  name: string;
  /** The checkout whose cycle store holds it. */
  projectDir: string;
  /** The composer `Insert Atom into Prompt` seeds; absent, the item is not offered. */
  insertTarget?: PromptInsertTarget;
  /** Draw the name as the cycle's atom, with its emblem and its count. */
  atom?: CycleAtomFacts;
  className?: string;
  "data-slot"?: string;
  title?: string;
}

/** The annotation a cycle's name carries, as JSX attributes. */
export function cycleNameAnnotationAttributes(cycle: {
  id: string;
  name: string;
  projectDir: string;
}): Record<string, string> {
  const payload: CyclePayload = {
    kind: "cycle",
    id: cycle.id,
    name: cycle.name,
    root: cycle.projectDir,
  };
  return { "data-tug-annotation": "cycle", ...dataAttributesForPayload(payload) };
}

export function CycleNameAtom({
  id,
  name,
  projectDir,
  insertTarget,
  atom,
  className,
  "data-slot": dataSlot,
  title,
}: CycleNameAtomProps): React.ReactElement {
  const rootRef = useRef<HTMLSpanElement | null>(null);
  const annotation = useAnnotationMenu({
    originRef: rootRef,
    ...(insertTarget !== undefined ? { insertTarget } : {}),
  });
  const responderId = React.useId();
  const { ResponderScope, responderRef } = useOptionalResponder({
    id: responderId,
    actions: annotation.actions,
  });
  const { onMouseDown, onContextMenu, menu } = useTextSurfaceContextMenu({
    adapterRef: null,
    extraEntries: annotation.extraEntries,
    hideStandardItems: annotation.hideStandardItems,
    wholeEntityTarget: annotation.wholeEntityTarget,
  });
  const setRef = useCallback(
    (node: HTMLSpanElement | null): void => {
      rootRef.current = node;
      (responderRef as (node: HTMLElement | null) => void)(node);
    },
    [responderRef],
  );
  // Only a press on the stamped name opens the cycle's menu, and it is the
  // name's alone: it stops here so the row under it does not open its own.
  const handleContextMenu = useCallback(
    (event: React.MouseEvent): void => {
      if (annotationFromEvent(event.nativeEvent) === null) return;
      event.preventDefault();
      event.stopPropagation();
      onContextMenu(event.nativeEvent);
    },
    [onContextMenu],
  );
  // The projectDir is left off when unknown: a cycle with no checkout has no
  // atom to pick up, so it is drawn as plain text.
  const stamped = projectDir !== "" && id !== "";
  const stamp = stamped ? cycleNameAnnotationAttributes({ id, name, projectDir }) : {};
  const press = {
    onContextMenu: stamped ? handleContextMenu : undefined,
    onMouseDown: stamped ? (event: React.MouseEvent) => onMouseDown(event.nativeEvent) : undefined,
  };
  if (atom !== undefined) {
    const Icon = emblemById(atom.emblem)?.icon;
    const count = cycleAtomCount(atom);
    return (
      <ResponderScope>
        <span
          ref={setRef}
          className={cn("cycle-atom", stamped ? ANNOTATION_CLASS : undefined)}
          data-slot="cycle-atom"
          title={title}
          data-tint={emblemTint(atom.tint) ?? undefined}
          {...stamp}
          {...press}
        >
          {Icon !== undefined ? (
            <span className="cycle-atom-emblem" aria-hidden="true">
              <Icon size="1em" strokeWidth={2} aria-hidden="true" />
            </span>
          ) : null}
          <TugTooltip content={name} truncated>
            <span className={cn("cycle-atom-name", className)} data-slot={dataSlot}>
              {name}
            </span>
          </TugTooltip>
          <TugTooltip content={atom.countText}>
            <span className="cycle-atom-count" data-slot="cycle-atom-count">
              {count.landed}
              {count.stubs !== null ? (
                <span className="cycle-atom-stubs" data-slot="cycle-atom-stubs">
                  {count.stubs}
                </span>
              ) : null}
            </span>
          </TugTooltip>
        </span>
        {menu}
      </ResponderScope>
    );
  }
  return (
    <ResponderScope>
      <span
        ref={setRef}
        className={cn(stamped ? ANNOTATION_CLASS : undefined, className)}
        data-slot={dataSlot}
        title={title}
        {...stamp}
        {...press}
      >
        {name}
      </span>
      {menu}
    </ResponderScope>
  );
}
