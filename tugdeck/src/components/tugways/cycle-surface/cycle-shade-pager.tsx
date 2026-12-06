/**
 * CycleShadePager — the cycle shade's pager: one dot per page shown, in the
 * shade's foot between the next step and the icon verbs.
 *
 * It is the attachment preview's pager, met again: a roving item-container
 * ([P01]) whose dots are its cursor members. The container is one stop in the
 * shade's Tab walk, and Left and Right Arrow rove the dots with a live commit,
 * so each arrow turns the page; Home and End go to the first and the last. A
 * press on a dot picks its page at once, and moves the cursor there too, so
 * pointer and keyboard share one selection. The set rings as a whole, as the
 * preview's does: the dots are too small to ring one by one.
 *
 * With one page shown there is nothing to turn to, and the pager draws
 * nothing.
 *
 * Laws: [L03] the cursor's range is synced in a layout effect, before events
 *       fire; [L06] the current page is `data-active` and `aria-selected`;
 *       [L19] component authoring guide; [L20] the dots' look is
 *       `cycle-mapped.css`'s.
 *
 * @module components/tugways/cycle-surface/cycle-shade-pager
 */

import React, { useId, useLayoutEffect, useRef } from "react";

import type { CycleShadePage, CycleShadePageName } from "@/components/tugways/cycle-surface/cycle-shade-pages";
import { useItemGroupKeyboard } from "@/components/tugways/use-item-group-keyboard";

export interface CycleShadePagerProps {
  /** The pages shown, in the order offered. */
  pages: readonly CycleShadePage[];
  /** The page picked: its dot is the current one. */
  current: CycleShadePageName;
  /** Turn to the page at `index` of {@link pages}. */
  onPick: (index: number) => void;
  /** The pager's seat in the shade's Tab walk. Absent, its dots are plain stops. */
  focus?: { group: string; order: number };
}

export function CycleShadePager({ pages, current, onPick, focus }: CycleShadePagerProps): React.ReactElement | null {
  const id = useId();
  const dotRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const count = pages.length;
  const shown = count > 1;
  const at = Math.max(0, pages.findIndex((p) => p.name === current));
  const pager = useItemGroupKeyboard({
    id,
    group: focus?.group ?? "",
    order: focus?.order ?? 0,
    register: shown && focus !== undefined,
    commit: "live",
    collectItems: () => dotRefs.current.slice(0, count),
    initialIndex: () => at,
    onSelect: (_el, i) => onPick(i),
    onMove: (_el, i) => onPick(i),
  });
  const syncItems = pager.syncItems;
  useLayoutEffect(() => {
    syncItems();
  }, [count, syncItems]);
  if (!shown) return null;
  return (
    <div
      ref={pager.attachRoot}
      onKeyDown={pager.onKeyDown}
      className="tug-cycle-shade-pager"
      data-slot="cycle-shade-pager"
      role="tablist"
      aria-label="Page"
    >
      {pages.map((page, i) => (
        <button
          key={page.name}
          ref={(el) => {
            dotRefs.current[i] = el;
          }}
          type="button"
          className="tug-cycle-shade-pager-dot"
          data-page={page.name}
          data-active={i === at || undefined}
          role="tab"
          aria-selected={i === at}
          aria-label={page.label}
          title={page.label}
          onClick={() => {
            pager.setCursor(i);
            onPick(i);
          }}
        />
      ))}
    </div>
  );
}
