/**
 * CycleShadePager — the cycle shade's page switch: one named segment per
 * page, at the leading edge of the shade's foot.
 *
 * It is a `TugSegmentedControl`, so each page is a worded segment of full control
 * height, in the theme's own paint, and the segment for the page picked is
 * the one the indicator stands on. The group is one stop in the shade's Tab
 * walk, and its arrows commit live, so each arrow turns the page; a press on
 * a segment turns to it. The group says its choice through the responder
 * chain ([L11]); the switch hosts the one responder that hears it and tells
 * the shade which page was asked for.
 *
 * Laws: [L11] the choice arrives as `selectValue` through the chain;
 *       [L19] component authoring guide; [L20] composes `TugSegmentedControl`
 *       and sets none of its tokens.
 *
 * @module components/tugways/cycle-surface/cycle-shade-pager
 */

import React, { useId, useMemo, useRef } from "react";

import { TUG_ACTIONS } from "@/components/tugways/action-vocabulary";
import {
  cycleShadePageName,
  type CycleShadePage,
  type CycleShadePageName,
} from "@/components/tugways/cycle-surface/cycle-shade-pages";
import type { ActionEvent } from "@/components/tugways/responder-chain";
import { TugSegmentedControl, type TugSegmentedControlItem } from "@/components/tugways/tug-segmented-control";
import { useResponder } from "@/components/tugways/use-responder";

export interface CycleShadePagerProps {
  /** The pages, in the order offered. */
  pages: readonly CycleShadePage[];
  /** The page picked: its segment is the current one. */
  current: CycleShadePageName;
  /** Turn to a page. */
  onPick: (name: CycleShadePageName) => void;
  /** The switch's seat in the shade's Tab walk. Absent, it joins no walk. */
  focus?: { group: string; order: number };
}

export function CycleShadePager({ pages, current, onPick, focus }: CycleShadePagerProps): React.ReactElement {
  const id = useId();
  const senderId = `cycle-shade-pager:${id}`;
  // Read live by the responder, which is registered once.
  const onPickRef = useRef(onPick);
  onPickRef.current = onPick;
  const { ResponderScope, responderRef } = useResponder({
    id: senderId,
    actions: {
      [TUG_ACTIONS.SELECT_VALUE]: (event: ActionEvent) => {
        if (event.sender !== senderId) return;
        const name = cycleShadePageName(event.value);
        if (name !== null) onPickRef.current(name);
      },
    },
  });
  const items = useMemo<TugSegmentedControlItem[]>(() => pages.map((p) => ({ value: p.name, label: p.label })), [pages]);
  return (
    <ResponderScope>
      <div
        ref={responderRef as (el: HTMLDivElement | null) => void}
        className="tug-cycle-shade-pager"
        data-slot="cycle-shade-pager"
        data-page={current}
      >
        <TugSegmentedControl
          items={items}
          value={current}
          senderId={senderId}
          size="xs"
          sidePadding="sm"
          commit="live"
          aria-label="Page"
          {...(focus !== undefined ? { focusGroup: focus.group, focusOrder: focus.order } : {})}
        />
      </div>
    </ResponderScope>
  );
}
