/**
 * question-walk-fixture.ts — one keyboard walk through the question dialog,
 * run against whichever host mounts it.
 *
 * The question dialog has two hosts: a turn's `AskUserQuestion` tool block
 * and an arc's stop receipt. They mount the same `QuestionWizard`, and the
 * claim the `at0911` files make is that the keys and clicks are the same in
 * both. So the walk lives here once and each file runs it against its host:
 * a divergence in either host is a red in that host's file, against the same
 * assertions the other passes.
 *
 * The walk reads the focus engine's own marks ([P07]): `[data-key-view]` is
 * where the keyboard is, `[data-key-cursor]` is the option the list's cursor
 * rests on, and `aria-checked` is what is selected. Every key is a native
 * keystroke and every click a native click, so the app's own event path
 * carries them.
 *
 * (Comments inside the evaluated sources below must not use backticks: they
 * are template literals.)
 */

import { expect } from "bun:test";

import type { App } from "./_harness";

/** One mounted dialog: the card it holds, and the dialog itself. */
export interface WalkHost {
  /** The card's host, e.g. `[data-card-id="A"]`. */
  card: string;
  /** The dialog's root, inside the host's block. */
  dialog: string;
}

/** Where the keyboard is, named by the dialog's part that holds it. */
export type KeyPlace = "options" | "freetext" | "chat" | "none" | "outside" | `button:${string}`;

function keyPlaceExpr(h: WalkHost): string {
  return `(function(){
  var kv = document.querySelector(${JSON.stringify(`${h.card} [data-key-view]`)});
  if (kv === null) return "none";
  var dlg = document.querySelector(${JSON.stringify(h.dialog)});
  if (dlg === null || !dlg.contains(kv)) return "outside";
  if (kv.closest(".session-question-dialog-options-list") !== null) return "options";
  if (kv.querySelector(".session-question-dialog-options-list") !== null) return "options";
  if (kv.closest('[data-slot="session-question-dialog-freetext"]') !== null) return "freetext";
  if (kv.closest('[data-slot="session-question-dialog-chat-about"]') !== null) return "chat";
  var b = kv.closest("button") || kv;
  return "button:" + (b.textContent || "").trim();
})()`;
}

export function keyPlace(app: App, h: WalkHost): Promise<KeyPlace> {
  return app.body("A").evalJS<KeyPlace>(keyPlaceExpr(h));
}

/** Wait for the keyboard to rest on `place`, then assert it does. */
export async function expectKeyAt(app: App, h: WalkHost, place: KeyPlace, why: string): Promise<void> {
  await app
    .body("A")
    .waitForCondition<boolean>(`${keyPlaceExpr(h)} === ${JSON.stringify(place)}`, { timeoutMs: 5_000 })
    .catch(() => undefined);
  expect(await keyPlace(app, h), why).toBe(place);
}

function labelOf(el: string): string {
  return `(function(n){
  if (n === null) return null;
  var o = n.closest("[data-option-label]") || n.querySelector("[data-option-label]");
  return o === null ? null : o.getAttribute("data-option-label");
})(${el})`;
}

/** The option the list's cursor rests on. */
function cursorExpr(h: WalkHost): string {
  return labelOf(`document.querySelector(${JSON.stringify(`${h.dialog} [data-key-cursor]`)})`);
}

/** The option that is selected. The panel's hidden sizers render the same
 *  rows against an empty selection, so a checked row is always the live one. */
function checkedExpr(h: WalkHost): string {
  return labelOf(
    `document.querySelector(${JSON.stringify(`${h.dialog} [data-option-label][aria-checked="true"]`)})`,
  );
}

async function expectRead(
  app: App,
  expr: string,
  want: string,
  why: string,
): Promise<void> {
  await app
    .body("A")
    .waitForCondition<boolean>(`${expr} === ${JSON.stringify(want)}`, { timeoutMs: 5_000 })
    .catch(() => undefined);
  expect(await app.body("A").evalJS<string | null>(expr), why).toBe(want);
}

/** The live options' labels, in the order the dialog shows them. */
export function optionLabels(app: App, h: WalkHost): Promise<string[]> {
  return app.body("A").evalJS<string[]>(`(function(){
  var cur = document.querySelector(${JSON.stringify(`${h.dialog} [data-key-cursor]`)});
  var list = cur === null ? null : cur.closest(".session-question-dialog-options-list");
  var root = list || document.querySelector(${JSON.stringify(h.dialog)});
  if (root === null) return [];
  var seen = [];
  root.querySelectorAll("[data-option-label]").forEach(function(n){
    var l = n.getAttribute("data-option-label");
    if (seen.indexOf(l) === -1) seen.push(l);
  });
  return seen;
})()`);
}

/**
 * The composer is stood down: the card is held card-modal, the entry pane
 * takes no pointer, and the keyboard is nowhere in the composer.
 */
export async function expectStoodDown(app: App, h: WalkHost, when: string): Promise<void> {
  const read = await app.body("A").evalJS<{ held: boolean; inert: boolean; keyInComposer: boolean }>(
    `(function(){
  var root = document.querySelector(${JSON.stringify(`${h.card} [data-slot="session-card"]`)});
  var pane = document.querySelector(${JSON.stringify(`${h.card} .session-card-entry-pane`)});
  var entry = document.querySelector(${JSON.stringify(`${h.card} [data-slot="tug-prompt-entry"]`)});
  var kv = document.querySelector(${JSON.stringify(`${h.card} [data-key-view]`)});
  var active = document.activeElement;
  return {
    held: root !== null && root.hasAttribute("data-inline-dialog-pending"),
    inert: pane !== null && getComputedStyle(pane).pointerEvents === "none",
    keyInComposer: entry !== null && ((kv !== null && entry.contains(kv)) || (active !== null && entry.contains(active))),
  };
})()`,
  );
  expect(read.held, `${when}: the card is held card-modal`).toBe(true);
  expect(read.inert, `${when}: the entry pane takes no pointer`).toBe(true);
  expect(read.keyInComposer, `${when}: the keyboard is not in the composer`).toBe(false);
}

/** Click the live option that reads `label`, with a real click. */
async function clickOption(app: App, h: WalkHost, label: string): Promise<void> {
  await app.body("A").waitForCondition<boolean>(
    `(function(){
  var cur = document.querySelector(${JSON.stringify(`${h.dialog} [data-key-cursor]`)});
  var list = cur === null ? null : cur.closest(".session-question-dialog-options-list");
  if (list === null) return false;
  var hit = Array.from(list.querySelectorAll("[data-option-label]")).find(function(n){
    return n.getAttribute("data-option-label") === ${JSON.stringify(label)};
  });
  if (hit === undefined) return false;
  hit.setAttribute("data-at-target", "at0911-option");
  var r = hit.getBoundingClientRect();
  var under = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
  if (under !== null && (under === hit || hit.contains(under))) return true;
  hit.scrollIntoView({ block: "center" });
  return false;
})()`,
    { timeoutMs: 10_000 },
  );
  await app.body("A").nativeClickAtElement(`[data-at-target="at0911-option"]`);
}

/**
 * Walk the dialog to a sent answer, and return the label sent.
 *
 * The key view opens on the options, with the cursor and the selection on
 * the first; Down moves the cursor and Space selects under it; Shift-Tab and
 * Tab cycle the dialog's own stops and wrap inside it; a click on an option
 * selects it and leaves the keyboard in the dialog; Return commits and lands
 * on Submit; Return sends. The composer is stood down at every stop.
 */
export async function walkToSend(app: App, h: WalkHost): Promise<string> {
  await expectKeyAt(app, h, "options", "OPEN: the key view opens on the options");
  await expectStoodDown(app, h, "OPEN");
  const labels = await optionLabels(app, h);
  expect(labels.length, "OPEN: the dialog offers at least two options").toBeGreaterThanOrEqual(2);
  const [first, second] = labels as [string, string];
  await expectRead(app, cursorExpr(h), first, "OPEN: the cursor rests on the first option");
  await expectRead(app, checkedExpr(h), first, "OPEN: the first option starts selected");

  await app.nativeKey("ArrowDown");
  await expectRead(app, cursorExpr(h), second, "ARROWS: Down moves the cursor to the next option");
  await expectKeyAt(app, h, "options", "ARROWS: the keyboard stays on the options");

  await app.nativeKey(" ");
  await expectRead(app, checkedExpr(h), second, "SPACE: Space selects the option under the cursor");

  await app.nativeKey("Tab", ["shift"]);
  await expectKeyAt(app, h, "button:Submit", "TAB: Shift-Tab from the options reaches Submit");
  await app.nativeKey("Tab", ["shift"]);
  await expectKeyAt(app, h, "button:Cancel", "TAB: Shift-Tab from Submit reaches Cancel");
  await app.nativeKey("Tab", ["shift"]);
  await expectKeyAt(app, h, "chat", "TAB: Shift-Tab from Cancel wraps to the dialog's last stop");
  await expectStoodDown(app, h, "TAB");
  await app.nativeKey("Tab");
  await expectKeyAt(app, h, "button:Cancel", "TAB: Tab from the last stop wraps to Cancel");
  await app.nativeKey("Tab");
  await expectKeyAt(app, h, "button:Submit", "TAB: Tab from Cancel reaches Submit");
  await app.nativeKey("Tab");
  await expectKeyAt(app, h, "options", "TAB: Tab from Submit returns to the options");

  await clickOption(app, h, first);
  await expectRead(app, checkedExpr(h), first, "CLICK: a click selects the option");
  await expectKeyAt(app, h, "options", "CLICK: the keyboard stays in the dialog, on the options");
  await expectStoodDown(app, h, "CLICK");

  await app.nativeKey("Return");
  await expectKeyAt(app, h, "button:Submit", "RETURN: Return commits the option and lands on Submit");
  await expectRead(app, checkedExpr(h), first, "RETURN: the committed option is the one clicked");

  await app.nativeKey("Return");
  return first;
}

/**
 * Walk the dialog to a cancel: the key view opens on the options with the
 * composer stood down, and Escape cancels. What a cancel does is the host's
 * to assert.
 */
export async function walkToCancel(app: App, h: WalkHost): Promise<void> {
  await expectKeyAt(app, h, "options", "OPEN: the key view opens on the options");
  await expectStoodDown(app, h, "OPEN");
  await app.nativeKey("Escape");
}
