/**
 * LayoutShadePages — the Layout card's Shade Pages control: which pages every
 * Session card's cycle shade offers, and in what order.
 *
 * Each page is its show checkbox, in the order the shade's dots offer them,
 * and every page but the first has a press before it that moves it one place
 * earlier. The page left shown alone cannot be hidden, and its checkbox says
 * so by being disabled. The whole is one deck-wide setting
 * (`cycle-shade-pages.ts`), which the checkboxes write through the card's
 * responder (their `toggle`) and the presses write themselves.
 *
 * The row is one stop in the card's Tab walk, as the places row under the
 * strip is: its checkboxes and presses are items the cursor walks with the
 * arrows, and Space commits the one it stands on. A stop per affordance would
 * make Tab crawl the row.
 *
 * Laws: [L03] the cursor's range is synced in a layout effect; [L11] a
 * checkbox emits `toggle` through the responder chain; [L19] composes
 * `TugCheckbox` and `TugPushButton`.
 *
 * @module components/layout/layout-shade-pages
 */

import React, { useCallback, useId, useLayoutEffect, useRef } from "react";
import { ChevronLeft } from "lucide-react";

import {
  cycleShadePage,
  cycleShadeSettingMove,
  writeCycleShadePageSetting,
  type CycleShadePageSetting,
} from "@/components/tugways/cycle-surface/cycle-shade-pages";
import { TugCheckbox } from "@/components/tugways/tug-checkbox";
import { TugPushButton } from "@/components/tugways/tug-push-button";
import { useItemGroupKeyboard } from "@/components/tugways/use-item-group-keyboard";

/** A page's checkbox sends `toggle` with this prefix and the page's name. */
export const SHADE_PAGE_SENDER_PREFIX = "layout-card-shade-page:";

export interface LayoutShadePagesProps {
  /** The deck's setting, as it stands. */
  setting: CycleShadePageSetting;
  /** The id of the caption naming the row. */
  labelledBy: string;
  /** The row's seat in the card's Tab walk. */
  focusGroup?: string;
  focusOrder?: number;
}

export function LayoutShadePages({ setting, labelledBy, focusGroup, focusOrder = 0 }: LayoutShadePagesProps): React.ReactElement {
  const rootId = useId();
  const rootRef = useRef<HTMLDivElement | null>(null);
  // Read live by a press, so a press made before the next render moves the
  // setting as it now stands.
  const settingRef = useRef(setting);
  settingRef.current = setting;

  const items = useCallback(
    (): Element[] =>
      Array.from(rootRef.current?.querySelectorAll('[data-slot="tug-checkbox"], [data-slot="tug-push-button"]') ?? []),
    [],
  );
  const { attachRoot, onKeyDown, syncItems } = useItemGroupKeyboard({
    id: rootId,
    group: focusGroup ?? "",
    order: focusOrder,
    register: focusGroup !== undefined,
    collectItems: items,
    initialIndex: () => 0,
    // The item carries its own act: a checkbox toggles, a press moves.
    onSelect: (element) => {
      if (element instanceof HTMLElement && !element.hasAttribute("disabled")) element.click();
    },
  });
  const signature = setting.order.join(",");
  useLayoutEffect(() => {
    syncItems();
  }, [signature, syncItems]);
  const setRootRef = useCallback(
    (node: HTMLDivElement | null) => {
      rootRef.current = node;
      attachRoot(node);
    },
    [attachRoot],
  );

  return (
    <div
      ref={setRootRef}
      className="layouts-shade-pages"
      role="group"
      aria-labelledby={labelledBy}
      data-testid="layout-card-shade-pages"
      tabIndex={focusGroup !== undefined ? 0 : undefined}
      onKeyDown={onKeyDown}
    >
      {setting.order.map((name, index) => {
        const page = cycleShadePage(name);
        const shown = !setting.hidden.includes(name);
        const only = shown && setting.hidden.length === setting.order.length - 1;
        return (
          <span className="layouts-shade-page" data-page={name} key={name}>
            {index > 0 ? (
              <TugPushButton
                size="2xs"
                subtype="icon"
                emphasis="ghost"
                icon={<ChevronLeft size={12} />}
                aria-label={`Move ${page.label} earlier`}
                tabIndex={-1}
                onClick={() => writeCycleShadePageSetting(cycleShadeSettingMove(settingRef.current, name, -1))}
              />
            ) : null}
            <TugCheckbox
              size="sm"
              label={page.label}
              checked={shown}
              disabled={only}
              tabIndex={-1}
              senderId={`${SHADE_PAGE_SENDER_PREFIX}${name}`}
            />
          </span>
        );
      })}
    </div>
  );
}
