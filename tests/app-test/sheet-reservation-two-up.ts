/**
 * sheet-reservation-two-up.ts — the split two-up deck the at0569 files seed,
 * and the readers they measure it with.
 *
 * A `hello` card and an unbound Session card share slot 0's column, with a
 * second `hello` card spanning slot 1 beside them, and the Session card arrives
 * carrying a seeded opening bid. `at0569-sheet-reservation` pins the case where
 * the column's share is too small for the card, and
 * `at0569-sheet-reservation-share-lifts` the case where it is large enough to
 * lift it; the doctrine both of them pin is the first file's header. The two
 * were one file until it outgrew the 20 s file budget.
 */

import { expect } from "bun:test";

import { note, type App } from "./_harness";
import { bodyOfKind, kindBody } from "./_harness/card-reach";
import { PIXEL_TOL } from "./_harness/tolerances";
import { IMPOSITION_GAP_PX } from "../../tugdeck/src/lib/layout-imposer";
import {
  PICKER_FORM,
  REPORTER_DRIFT,
  SHEET_PANEL,
  SHEET_PANEL_TO_MEMBER_PX,
  landed,
  reservations,
} from "./sheet-reservation-fixture";
import {
  describePickerFit,
  pickerFit,
  pickerFitProblems,
  pickerListScrolls,
  pickerPanelNaturalHeight,
  pointPickerAt,
  type PickerSessionsFixture,
} from "./picker-sessions-fixture";

/**
 * The Session card's own stack floor (`session-card-registration.tsx`). Named
 * here because the pin standing somewhere the floor would not put the card is
 * what separates a pin from a reservation, and that is asserted rather than
 * assumed.
 */
export const SESSION_FLOOR_PX = 600;

/**
 * The opening bid this fixture SEEDS. It is no longer a copy of anything in
 * the app, because there is nothing left to copy: the declared unbound height
 * is gone, and `addCard` measures the card's opening form and bids what it
 * reads. This file seeds its deck rather than adding to it, so the number
 * below is one this fixture chose — large enough to clear both the stack floor
 * and the share the hand gives the member, which is what makes a reading here
 * distinguishable from either.
 *
 * And it is deliberately above what the picker first reports here. Every test
 * launches on a quiet project ({@link launchOnQuietProject}), so the picker
 * raises one empty group, and its claim sits well under this number. A seeded
 * bid is a number nobody measured, so that first live report disagrees with
 * it — and the first-report rule refusing that report, with a row in the
 * trace naming both numbers, is what this file asserts below ([P04],
 * [Spec S04]).
 *
 * It is NOT above every picker. The grouped picker with its list at the cap
 * claims more than this, which is the honest update {@link assertFitAtListCap}
 * makes: a report that follows a genuine change to the picker, landing over
 * the bid ([P05]).
 */
export const SEEDED_OPENING_BID_PX = 640;

export interface Rect {
  top: number;
  bottom: number;
  height: number;
}

/**
 * A two-up whose slot 0 is SPLIT between a plain card and a Session card, with
 * the shares the caller names.
 *
 * The upper member is a `hello` card rather than a second Session card for one
 * reason: an unbound Session card raises its picker the moment it activates,
 * and a fixture with two of them has two pickers up and two claims against one
 * run — which is a case the brief left open rather than the one under test.
 *
 * `openingBids` is SEEDED because this fixture seeds rather than adds:
 * `addCard` is the only thing that writes a pin, and nothing here calls it. See
 * the header for what that does and does not leave proven. The field is the
 * OPENING BID a card arrives carrying ([B02]): a floor for the arrival window,
 * cleared by a claim at least as high as it and by the sheet going.
 */
export function deckShape(shares: Record<string, number>) {
  const pane = (id: string, cardId: string, slot: number) => ({
    id,
    position: { x: 40, y: 40 },
    size: { width: 600, height: 400 },
    cardIds: [cardId],
    activeCardId: cardId,
    title: "",
    acceptsFamilies: ["maker"],
    slot,
  });
  return {
    cards: [
      { id: "A", componentId: "hello", title: "Card A", closable: true },
      { id: "B", componentId: "session", title: "Session", closable: true },
      { id: "C", componentId: "hello", title: "Card C", closable: true },
    ],
    panes: [
      pane("p1", "A", 0),
      pane("p2", "B", 0),
      pane("p3", "C", 1),
    ],
    activePaneId: "p1",
    imposition: {
      kind: "two-up",
      sidebars: {},
      slots: { 0: { mode: "split", order: ["p1", "p2"], shares } },
    },
    openingBids: { p2: SEEDED_OPENING_BID_PX },
    hasFocus: true,
  };
}

/** Every named pane's live frame, in viewport coordinates. */
export async function rects(app: App, paneIds: string[]): Promise<Record<string, Rect>> {
  // card-dom: shell
  return app.evalJS<Record<string, Rect>>(
    `(function () {
      var out = {};
      ${JSON.stringify(paneIds)}.forEach(function (id) {
        var el = document.querySelector('.tug-pane[data-pane-id="' + id + '"]');
        if (el === null) return;
        var r = el.getBoundingClientRect();
        out[id] = { top: r.top, bottom: r.bottom, height: r.height };
      });
      return out;
    })()`,
  );
}

/**
 * The panel's natural height as the SHEET computes it — `scrollHeight` plus its
 * borders and its own margins — the overflow of that natural height against the
 * room the panel actually has, and how far the panel's own bottom edge sits
 * INSIDE the pane frame around it.
 *
 * The first two are the contract the reservation rests on: `scrollHeight` is
 * what the panel wants whether or not a cap is biting, which is what makes the
 * number stable against the room it wins, and an overflow above a pixel is the
 * panel capped short.
 *
 * `bottomSlack` is here for the PIN, and the two readings catch different
 * failures. The panel is capped against the CANVAS rather than against the pane
 * ([`clampSheetToCanvas`]), so a frame too short to hold it clips the panel with
 * the clip's own `overflow: hidden` and leaves `scrollHeight` untouched —
 * invisible to the overflow reading, and exactly the failure a height constant
 * one pixel too small produces. Negative slack is the panel hanging past the
 * frame's bottom edge.
 *
 * The panel is in the Session card's body and the frame is the shell's, so
 * `bottomSlack` compares the two edges in screen coordinates, each mapped
 * from its own page (as `panelFit` in `picker-card-arrival-fixture.ts` does).
 */
export async function panelMeasure(app: App): Promise<{
  natural: number;
  overflow: number;
  bottomSlack: number;
} | null> {
  const body = await bodyOfKind(app, "session");
  const own = await body.evalJS<{ natural: number; overflow: number } | null>(
    `(function () {
      var el = document.querySelector(${JSON.stringify(SHEET_PANEL)});
      if (el === null) return null;
      var cs = getComputedStyle(el);
      var px = function (v) { return parseFloat(v) || 0; };
      return {
        natural:
          el.scrollHeight +
          px(cs.borderTopWidth) +
          px(cs.borderBottomWidth) +
          px(cs.marginTop) +
          px(cs.marginBottom),
        overflow: el.scrollHeight - el.clientHeight,
      };
    })()`,
  );
  if (own === null) return null;
  const frameSel = await paneOfCard(app, body.cardId);
  if (frameSel === null) return { ...own, bottomSlack: -1 };
  // card-dom: shell
  const frame = await app.getElementScreenBounds(frameSel);
  const panel = await body.getElementScreenBounds(SHEET_PANEL);
  return { ...own, bottomSlack: frame.y + frame.height - (panel.y + panel.height) };
}

/** The selector of the shell's pane frame holding `cardId`'s body, or null. */
async function paneOfCard(app: App, cardId: string): Promise<string | null> {
  return app.evalJS<string | null>(
    `(function () {
      var lid = document.querySelector('[data-body-placeholder][data-card-id=${JSON.stringify(cardId)}]');
      var pane = lid === null ? null : lid.closest('.tug-pane');
      return pane === null ? null : '.tug-pane[data-pane-id="' + pane.getAttribute("data-pane-id") + '"]';
    })()`,
  );
}

/** The run slot 0's column divides, as the two frames report it. */
export function runOf(frames: Record<string, Rect>): number {
  return frames.p1.height + IMPOSITION_GAP_PX + frames.p2.height;
}

/**
 * How much run is left BENEATH the column's last member, read against slot
 * 1's frame — one member spanning the same vertical run, so the reading is
 * independent of the two heights the claims are about. {@link runOf} sums
 * those two and could never see a band; this is what can.
 *
 * A band is the failure from the screenshot: both members held at ceilings
 * with no weight, their heights adding up to less than the run, and the
 * surplus left as dead pixels under the lower card ([F01]).
 */
export function bandBeneath(frames: Record<string, Rect>): number {
  return frames.p3.bottom - frames.p2.bottom;
}

/**
 * Point the open picker at the seeded project, which stands its Sessions list
 * at its cap and raises the claim to what the picker wants, and assert the
 * picker fits the card it stands in ([B07]).
 *
 * Filling the list is a genuine change to the picker, so the report it
 * provokes is an ordinary one rather than a first one ([P05]) — which is why
 * this is where the claim lands on a fixture whose bid was seeded rather than
 * measured. The claim is the picker with its list at its preferred height,
 * the height the card asks for when it has room, and it is a want rather than
 * a floor: the run pays the neighbour's hard floor first. In this window that
 * leaves the lower member less than the claim at either division, so the card
 * stands UNDER it — beside its neighbour, inside the run, never pushing the
 * column into a strip — and that is the case [B07] lays out for: the header,
 * the filter, the trash row and the actions all wholly inside the frame, and
 * the Sessions list the element that gave way.
 *
 * Every part is read in the card's own page, against the frame that page
 * draws, so a part hanging past the frame is a reading rather than a
 * coordinate error.
 */
export async function assertFitAtListCap(
  app: App,
  fixture: PickerSessionsFixture | null,
): Promise<void> {
  if (fixture === null) throw new Error("the picker sessions fixture was not seeded");
  await pointPickerAt(kindBody(app, "session"), fixture);
  await landed(app);
  const natural = await pickerPanelNaturalHeight(kindBody(app, "session"));
  const claimed = await reservations(app);
  const frames = await rects(app, ["p1", "p2", "p3"]);
  const fit = await pickerFit(kindBody(app, "session"));
  note(
    `with the list at its cap: panel natural ${natural ?? -1}px, the deck claims ${claimed?.p2 ?? -1}px, the card stands at ${frames.p2.height.toFixed(1)}px beside ${frames.p1.height.toFixed(1)}px`,
  );
  note(`the picker in its frame: ${describePickerFit(fit)}`);
  // ── The claim is still what the member needs for this panel — the
  //    reservation's own arithmetic, with the list at its preferred height.
  //    ──
  expect(
    Math.abs((claimed?.p2 ?? -1) - ((natural ?? -1) + SHEET_PANEL_TO_MEMBER_PX)),
    "the claim is what the member needs for this panel, not the panel's own height",
  ).toBeLessThanOrEqual(REPORTER_DRIFT);
  expect(fit, "the picker's parts are all on screen").not.toBeNull();
  if (fit === null) return;
  expect(
    pickerFitProblems(fit, PIXEL_TOL),
    "the header, filter, trash row and actions all stand inside the frame",
  ).toEqual([]);
  // ── This column cannot pay the claim, which is what makes this the short
  //    card rather than one that happened to fit — and it stands inside the
  //    run beside its neighbour's floor, rather than overflowing it. ──
  expect(
    frames.p2.height,
    "the card stands under the claim — the column has less to give",
  ).toBeLessThan((claimed?.p2 ?? 0) - PIXEL_TOL);
  expect(
    Math.abs(bandBeneath(frames)),
    "and it ends where the run ends — read against slot 1's frame, which spans it",
  ).toBeLessThanOrEqual(PIXEL_TOL);
  expect(
    pickerListScrolls(fit, PIXEL_TOL),
    "and the Sessions list is the element that gave way",
  ).toBe(true);
}

// Shared by the at0569 files that seed this deck; every other file's `seed`
// builds its own deck and waits on its own readiness.
/** Seed the deck, wait for all three frames, and let the imposer settle. */
export async function seed(app: App, shares: Record<string, number>): Promise<void> {
  await app.seedDeckState({ state: deckShape(shares), focusCardId: "A" });
  await app.waitForCondition<boolean>(
    `document.querySelector('.tug-pane[data-pane-id="p3"]') !== null`,
    { timeoutMs: 8_000 },
  );
  await landed(app);
}

/** Activate the Session card by its title bar, in its own page, and wait for its picker. */
export async function raisePicker(app: App): Promise<void> {
  await kindBody(app, "session").nativeClickAtElement('[data-testid="tug-pane-title-bar"]');
  // The picker is in the Session card's body.
  await kindBody(app, "session").waitForCondition<boolean>(
    `document.querySelector(${JSON.stringify(PICKER_FORM)}) !== null`,
    { timeoutMs: 8_000 },
  );
  await landed(app);
}
