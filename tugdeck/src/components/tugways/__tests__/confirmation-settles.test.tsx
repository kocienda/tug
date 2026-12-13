/**
 * Every confirmation promise settles, and the library's silent refusals speak
 * or cannot be written.
 *
 * - An abort that arrives before an alert sheet's content renders still
 *   closes the sheet once the content binds its `close`.
 * - Asking by anchor through a `useTugConfirm()` that was given no popover
 *   placement is refused at once rather than waiting forever. The hook is
 *   rendered on the server, which runs its body and hands back its `ask`
 *   without any DOM.
 * - A menu's blink guard comes down, and the menu closes, when the picked
 *   item's dispatch throws.
 * - `TugFoldHeader` takes no chain `action`, and the base button takes no
 *   caller `aria-disabled`: the `@ts-expect-error` lines below are what the
 *   type checker refuses if either type takes them again.
 *
 * A sheet host that unmounts with a question pending is an app-test
 * (`at0962-sheet-host-unmount-settles`), because only a mounted host unmounts.
 */

import { describe, expect, test } from "bun:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { withdrawOnAbort } from "../tug-alert-sheet";
import { useTugConfirm, type TugConfirmAsk } from "../use-tug-confirm";
import { dispatchAfterBlink } from "../tug-menu-item-blink";
import type { TugFoldHeaderProps } from "../tug-fold-header";
import type { TugButtonProps } from "../internal/tug-button";
import { TUG_ACTIONS } from "../action-vocabulary";

/** Wait one task, so a `setTimeout(…, 0)` and every microtask before it run. */
const nextTask = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

/** Whether `p` has settled one task from now, and how. */
async function stateAfterATask(p: Promise<unknown>): Promise<"resolved" | "rejected" | "pending"> {
  let state: "resolved" | "rejected" | "pending" = "pending";
  p.then(
    () => {
      state = "resolved";
    },
    () => {
      state = "rejected";
    },
  );
  await nextTask();
  return state;
}

describe("alert sheet abort", () => {
  test("an abort before the content renders still closes the sheet", async () => {
    const controller = new AbortController();
    const withdraw = withdrawOnAbort(controller.signal);
    controller.abort();
    let closes = 0;
    withdraw.bind(() => {
      closes += 1;
    });
    // Rendering again binds again; the sheet still closes once.
    withdraw.bind(() => {
      closes += 1;
    });
    await nextTask();
    expect(closes).toBe(1);
  });

  test("an abort after the content renders closes it at once", () => {
    const controller = new AbortController();
    const withdraw = withdrawOnAbort(controller.signal);
    let closes = 0;
    withdraw.bind(() => {
      closes += 1;
    });
    controller.abort();
    expect(closes).toBe(1);
  });
});

describe("useTugConfirm by anchor", () => {
  test("with no popover placement, the ask is refused at once", async () => {
    const asks: TugConfirmAsk[] = [];
    function Asker({ onAsk }: { onAsk: (ask: TugConfirmAsk) => void }): null {
      onAsk(useTugConfirm().ask);
      return null;
    }
    renderToStaticMarkup(<Asker onAsk={(ask) => asks.push(ask)} />);
    expect(asks.length).toBe(1);
    const anchor = { getBoundingClientRect: () => ({ x: 0, y: 0, width: 1, height: 1 }) };
    const answer = asks[0](
      { message: "Delete it?" },
      { anchor: anchor as unknown as HTMLElement },
    );
    expect(await stateAfterATask(answer)).toBe("rejected");
  });
});

describe("menu blink guard", () => {
  test("a dispatch that throws still lowers the guard and closes the menu", async () => {
    const guard = { current: true };
    let dismissed = false;
    const done = dispatchAfterBlink(
      Promise.resolve(),
      guard,
      () => {
        throw new Error("the action failed");
      },
      () => {
        dismissed = true;
      },
    );
    await expect(done).rejects.toThrow("the action failed");
    expect(guard.current).toBe(false);
    expect(dismissed).toBe(true);
  });

  test("the dispatch runs while the guard is still up", async () => {
    const guard = { current: true };
    let upDuringDispatch = false;
    await dispatchAfterBlink(
      Promise.resolve(),
      guard,
      () => {
        upDuringDispatch = guard.current;
      },
      () => {},
    );
    expect(upDuringDispatch).toBe(true);
    expect(guard.current).toBe(false);
  });
});

describe("props the library refuses by type", () => {
  test("the refusals are checked by the type checker", () => {
    // Never called: these lines are for `tsc`, which fails on an unused
    // `@ts-expect-error` if either type takes the prop again.
    function refused(): void {
      // @ts-expect-error a fold header toggles; it takes no chain action
      const fold: Partial<TugFoldHeaderProps> = { action: TUG_ACTIONS.SELECT_TAB };
      // @ts-expect-error the base button writes aria-disabled itself; `refused` is the door
      const button: Partial<TugButtonProps> = { "aria-disabled": true };
      void fold;
      void button;
    }
    expect(typeof refused).toBe("function");
  });
});
