/**
 * tug-text-editor-completion-suppress.test.ts —
 * Regression test for the `suppressCompletionDetection` annotation.
 *
 * Exercises the real completion extension (`tugCompletionExt`) headlessly:
 * the typeahead transaction-extender runs inside `EditorState.update`,
 * which needs no DOM, so we can build a state, dispatch transactions,
 * and read back the live `completionField`.
 *
 * The bug this guards against: recalling a `/command` (or `@file`) entry
 * from prompt history swaps the whole document in via
 * `buildEditStateTransaction`. The restored text begins with a trigger
 * character, so the extender's rejoin detection would reopen the
 * typeahead popup — and the now-active popup's high-precedence keymap
 * then swallows the next Enter / Shift+Return as an accept instead of a
 * submit. `buildEditStateTransaction` stamps the transaction with
 * `suppressCompletionDetection`, which the extender honors by leaving
 * the session inactive.
 *
 * Suppressing the *open* is necessary but not sufficient: paste into a
 * trigger run, or live `/command` composition, legitimately leave the
 * popup active, and Shift+Return must STILL submit. The load-bearing
 * guarantee lives in {@link completionConsumesEnter}: the active-popup
 * keymap only claims a modifier-free Enter as an accept and yields any
 * modifier-bearing Enter (Shift/Cmd/Ctrl/Alt) to the submit keymap.
 */

import { describe, expect, test } from "bun:test";

import { EditorSelection, EditorState } from "@codemirror/state";

import type { CompletionItem, CompletionProvider } from "@/lib/tug-text-types";
import {
  completionConsumesEnter,
  completionField,
  completionPopupIsInteractive,
  completionQueryMatchesSelection,
  suppressCompletionDetection,
  tugCompletionExt,
} from "../editor-kit/completion-extension";

/** A trivial synchronous `/` provider that always offers one item. */
const slashProvider: CompletionProvider = (_query: string): CompletionItem[] => [
  {
    label: "permissions",
    atom: { kind: "atom", type: "command", label: "permissions", value: "permissions" },
  },
];

function makeState(): EditorState {
  return EditorState.create({
    doc: "",
    extensions: [tugCompletionExt(() => ({ "/": slashProvider }))],
  });
}

/** Replace the whole doc with `text`, caret at end, optionally suppressed. */
function replaceDoc(state: EditorState, text: string, suppress: boolean): EditorState {
  return state.update({
    changes: { from: 0, to: state.doc.length, insert: text },
    selection: EditorSelection.cursor(text.length),
    ...(suppress
      ? { annotations: suppressCompletionDetection.of(true) }
      : {}),
  }).state;
}

describe("suppressCompletionDetection", () => {
  test("a plain whole-doc replace of `/command` text reopens the popup (rejoin)", () => {
    // Baseline: WITHOUT the annotation, the rejoin path activates the
    // popup — this is the behavior the prompt-entry history recall must
    // suppress.
    const next = replaceDoc(makeState(), "/permissions", false);
    expect(next.field(completionField).active).toBe(true);
  });

  test("the same replace stamped with the annotation leaves typeahead inactive", () => {
    const next = replaceDoc(makeState(), "/permissions", true);
    expect(next.field(completionField).active).toBe(false);
  });

  test("a PROGRAMMATIC caret move into a recalled `/command` does NOT reopen the popup", () => {
    // A selection change with no `select` userEvent is not the user
    // aiming their caret — restore/recall plumbing must never reopen
    // the popup and let it steal the next submit.
    const recalled = replaceDoc(makeState(), "/permissions", true);
    expect(recalled.field(completionField).active).toBe(false);

    const moved = recalled.update({ selection: EditorSelection.cursor(5) }).state;
    expect(moved.field(completionField).active).toBe(false);
  });

  test("a USER caret move (click / arrow) into a recalled `/command` DOES reopen the popup", () => {
    // Picking up an edit anywhere in an unaccepted trigger run must
    // re-engage completion. User selection transactions carry the
    // `select` userEvent (`select.pointer` for clicks).
    const recalled = replaceDoc(makeState(), "/permissions", true);
    expect(recalled.field(completionField).active).toBe(false);

    const clicked = recalled.update({
      selection: EditorSelection.cursor(5),
      userEvent: "select.pointer",
    }).state;
    const field = clicked.field(completionField);
    expect(field.active).toBe(true);
    // Word-savvy: the query is the whole token, not trigger-to-caret.
    expect(field.query).toBe("permissions");
  });

  test("typing within a recalled `/command` still reopens the popup", () => {
    // The composition case rejoin exists for: an actual edit inside the
    // run reopens completion (a doc change), unlike a bare caret move.
    const recalled = replaceDoc(makeState(), "/permission", true);
    expect(recalled.field(completionField).active).toBe(false);

    const typed = recalled.update({
      changes: { from: 11, insert: "s" },
      selection: EditorSelection.cursor(12),
    }).state;
    expect(typed.field(completionField).active).toBe(true);
  });

  test("an annotated replace cancels an already-active session", () => {
    // Type `/` so the popup opens, then a suppressed whole-doc swap
    // (history nav landing on a different entry) must close it.
    const opened = makeState().update({
      changes: { from: 0, insert: "/" },
      selection: EditorSelection.cursor(1),
    }).state;
    expect(opened.field(completionField).active).toBe(true);

    const swapped = replaceDoc(opened, "/permissions", true);
    expect(swapped.field(completionField).active).toBe(false);
  });
});

describe("completionConsumesEnter — submit override yields past the popup", () => {
  const noMods = { shiftKey: false, metaKey: false, ctrlKey: false, altKey: false };

  test("a modifier-free Enter is claimed as a completion accept", () => {
    expect(completionConsumesEnter(noMods)).toBe(true);
  });

  test("Shift+Enter is NOT consumed — it yields to the submit keymap", () => {
    // The invariant the user mandates: caret in a prompt-entry ⇒
    // Shift+Return submits, even while the popup is open.
    expect(completionConsumesEnter({ ...noMods, shiftKey: true })).toBe(false);
  });

  test("Cmd+Enter (forced submit) also yields", () => {
    expect(completionConsumesEnter({ ...noMods, metaKey: true })).toBe(false);
  });

  test("Ctrl+Enter and Alt+Enter yield as well", () => {
    expect(completionConsumesEnter({ ...noMods, ctrlKey: true })).toBe(false);
    expect(completionConsumesEnter({ ...noMods, altKey: true })).toBe(false);
  });

  test("any modifier combination with Enter yields", () => {
    expect(
      completionConsumesEnter({ shiftKey: true, metaKey: true, ctrlKey: false, altKey: false }),
    ).toBe(false);
  });
});

describe("completionPopupIsInteractive — only an on-screen popup owns keys", () => {
  test("active with items: the popup owns navigation / accept keys", () => {
    expect(completionPopupIsInteractive({ active: true, itemCount: 3 })).toBe(true);
  });

  test("active but empty: invisible popup owns nothing (keys fall through)", () => {
    // The mid-text `/` paste case: rejoin activates a session, the
    // position-0 gate yields zero items, the popup is `display:none`.
    // It must NOT swallow Shift+Return / Enter / arrows.
    expect(completionPopupIsInteractive({ active: true, itemCount: 0 })).toBe(false);
  });

  test("inactive: never owns keys", () => {
    expect(completionPopupIsInteractive({ active: false, itemCount: 0 })).toBe(false);
    expect(completionPopupIsInteractive({ active: false, itemCount: 5 })).toBe(false);
  });
});

describe("completionQueryMatchesSelection — Space accepts only on an exact match", () => {
  const item = (label: string) => ({ label });

  test("query equal to the highlighted label is an exact match (Space accepts)", () => {
    expect(
      completionQueryMatchesSelection({
        query: "tugplug:commit",
        filtered: [item("tugplug:commit")],
        selectedIndex: 0,
      }),
    ).toBe(true);
  });

  test("a strict prefix is NOT a match — Space stays a literal character", () => {
    // Tab would complete this; Space must not, so the space inserts and the
    // query keeps going.
    expect(
      completionQueryMatchesSelection({
        query: "tug",
        filtered: [item("tugplug:commit"), item("tugplug:devise")],
        selectedIndex: 0,
      }),
    ).toBe(false);
  });

  test("the comparison tracks the highlighted item, not the first one", () => {
    // Arrowing to a non-exact item makes Space yield, even when another
    // filtered item would have matched exactly.
    expect(
      completionQueryMatchesSelection({
        query: "git",
        filtered: [item("git"), item("github")],
        selectedIndex: 1,
      }),
    ).toBe(false);
    expect(
      completionQueryMatchesSelection({
        query: "git",
        filtered: [item("git"), item("github")],
        selectedIndex: 0,
      }),
    ).toBe(true);
  });

  test("an out-of-range selection never matches", () => {
    expect(
      completionQueryMatchesSelection({
        query: "git",
        filtered: [],
        selectedIndex: 0,
      }),
    ).toBe(false);
  });

  test("the unqualified leaf of a plugin command is an exact match", () => {
    // `/devise ` accepts the `tugplug:devise` chip: the user typed the leaf in
    // full, so Space should complete it just like the full namespaced name.
    expect(
      completionQueryMatchesSelection({
        query: "devise",
        filtered: [item("tugplug:devise")],
        selectedIndex: 0,
      }),
    ).toBe(true);
  });

  test("a strict prefix of the leaf is still NOT a match", () => {
    // Only the FULL leaf accepts on Space; a partial leaf keeps the query alive.
    expect(
      completionQueryMatchesSelection({
        query: "dev",
        filtered: [item("tugplug:devise")],
        selectedIndex: 0,
      }),
    ).toBe(false);
  });
});

describe("popup survives a char to the right of the caret", () => {
  test("inserting a closing char after the caret does not cancel the popup", () => {
    // A non-whitespace character to the right of the caret must NOT
    // dismiss the popup — it is part of the token, so word-savvy
    // derivation folds it into the query instead. A closing quote is
    // trailing punctuation, so the query it folds into is the trimmed
    // one and the command still matches.
    const active = replaceDoc(makeState(), "/permissions", false);
    expect(active.field(completionField).active).toBe(true);

    // Insert a closing quote at the caret and keep the caret put, so the
    // quote lands to the RIGHT of the caret.
    const withRightChar = active.update({
      changes: { from: 12, insert: '"' },
      selection: EditorSelection.cursor(12),
    }).state;

    expect(withRightChar.doc.toString()).toBe('/permissions"');
    const field = withRightChar.field(completionField);
    expect(field.active).toBe(true);
    expect(field.query).toBe("permissions");
  });
});
