/**
 * The migration's drift guard.
 *
 * Converting the re-dispatch loops in `action-dispatch.ts` into table rows
 * is mechanical but voluminous, and a mis-transcribed `routing` turns a
 * working command into a silent no-op that no type checker catches. The
 * table below records, per command, the mechanism the pre-funnel call site
 * used — read off `action-dispatch.ts` before the loops were deleted — and
 * asserts the entry still routes that way.
 *
 * The second half is the coverage question from the other side: every wire
 * `AppDelegate.swift` can send has to land somewhere. The fixture is the
 * deduplicated `sendControl(` list from the Swift source; each wire is
 * declared a command, a bridge (a wire whose parameter selects a per-value
 * command), or a data frame, and the test holds the registry to it.
 */

import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";

import {
  COMMANDS,
  COMMANDS_BY_ID,
  commandWire,
  type CommandRouting,
} from "../command-registry";
import { type Chord } from "../command-registry";
import { formatChord } from "../chord-format";
import { keymapRegistry } from "../keymap-registry";
import { TUG_ACTIONS } from "../action-vocabulary";

/**
 * command id → the mechanism the pre-migration code used.
 *
 * `first-responder` was `sendToFirstResponder` or, for the menu-command
 * adapter group, `sendToFirstResponderForContinuation` with the
 * continuation invoked immediately. `key-card` was `sendToKeyCard`.
 * `registry` means the body lived in `action-dispatch.ts` itself.
 */
const PRE_MIGRATION_MECHANISM: Readonly<Record<string, CommandRouting>> = {
  // The save-verb loop.
  [TUG_ACTIONS.SAVE]: "first-responder",
  [TUG_ACTIONS.SAVE_AS]: "first-responder",
  [TUG_ACTIONS.SAVE_A_COPY]: "first-responder",
  [TUG_ACTIONS.REVERT_TO_SAVED]: "first-responder",
  [TUG_ACTIONS.RELOAD_FROM_DISK]: "first-responder",
  // The zoom loop.
  [TUG_ACTIONS.ZOOM_IN]: "first-responder",
  [TUG_ACTIONS.ZOOM_OUT]: "first-responder",
  [TUG_ACTIONS.ZOOM_ACTUAL]: "first-responder",
  // The menu-command adapter loop (continuation-aware).
  [TUG_ACTIONS.FIND]: "first-responder",
  [TUG_ACTIONS.FIND_NEXT]: "first-responder",
  [TUG_ACTIONS.FIND_PREVIOUS]: "first-responder",
  [TUG_ACTIONS.UNDO]: "first-responder",
  [TUG_ACTIONS.REDO]: "first-responder",
  [TUG_ACTIONS.NEXT_TAB]: "first-responder",
  [TUG_ACTIONS.PREVIOUS_TAB]: "first-responder",
  [TUG_ACTIONS.PASTE_AS_QUOTE]: "first-responder",
  [TUG_ACTIONS.PASTE_AS_PLAIN_TEXT]: "first-responder",
  [TUG_ACTIONS.COPY_ALTERNATE]: "first-responder",
  // The key-card loop.
  [TUG_ACTIONS.FOCUS_PROMPT]: "key-card",
  [TUG_ACTIONS.CYCLE_PERMISSION_MODE]: "key-card",
  [TUG_ACTIONS.INTERRUPT_SESSION]: "key-card",
  [TUG_ACTIONS.TOGGLE_CHANGES_VIEW]: "key-card",
  [TUG_ACTIONS.TOGGLE_HISTORY_VIEW]: "key-card",
  // Standalone first-responder adapters.
  [TUG_ACTIONS.CLAIM_ALL_CHANGES]: "first-responder",
  [TUG_ACTIONS.DISCLAIM_ALL_CHANGES]: "first-responder",
  [TUG_ACTIONS.CLOSE]: "first-responder",
  [TUG_ACTIONS.CLOSE_ALL]: "first-responder",
  [TUG_ACTIONS.ADD_CARD_TO_ACTIVE_PANE]: "first-responder",
  [TUG_ACTIONS.SHOW_COMPONENT_GALLERY]: "first-responder",
  [TUG_ACTIONS.REVEAL_STACK]: "first-responder",
  // The depth pair replaced Cycle Stack in the Window-menu rework; both are
  // pane-answered like the rest of the stack family.
  [TUG_ACTIONS.PREVIOUS_STACK_CARD]: "first-responder",
  [TUG_ACTIONS.NEXT_STACK_CARD]: "first-responder",
  // Wires with real bodies in action-dispatch.ts.
  "new-text-card": "registry",
  [TUG_ACTIONS.OPEN_FILE]: "registry",
  [TUG_ACTIONS.OPEN_DIFF]: "registry",
  [TUG_ACTIONS.OPEN_COMMIT]: "registry",
  [TUG_ACTIONS.OPEN_HELP]: "registry",
  "open-quickly": "registry",
  "clear-recent-documents": "registry",
  "next-theme": "registry",
  "set-theme": "registry",
  "show-card": "registry",
  "focus-pane": "registry",
  "configure-tug": "registry",
  logout: "registry",
  reload: "registry",
  // Maker ▸ Reload All Modules: one post to the host, which owns the build
  // and every page's reload, like source-tree.
  "reload-all-modules": "registry",
  // The coverage pass found this one is senderless: the wire has a registry
  // body, but Maker ▸ Source Tree… runs its panel in the host and never
  // sends it, so the entry claims no menu item.
  "source-tree": "registry",
  "set-imposition": "registry",
  // Was `set-imposition-lens` before sidebars became a taxonomy: same command,
  // same routing, a payload that now names which sidebar card it moves.
  "set-sidebar-side": "registry",
  "assign-slot": "registry",
  "focus-session-card": "registry",
  "bring-session-card": "registry",
};

/**
 * Commands deliberately re-homed after the behavior-neutral migration.
 *
 * Each had its body in `action-dispatch.ts` and so existed nowhere the
 * responder chain could see: not dispatchable in browser dev, not askable
 * for validity, not shadowable. Each acts on the deck, and DeckCanvas is the
 * deck's responder, so the body moved there and the routing moved with it.
 *
 * This is a routing change, which is exactly what the table above exists to
 * catch — so it is declared here rather than by editing the history. The
 * pre-migration slot stays honest, and a move nobody declared still fails.
 */
const RE_HOMED_ONTO_THE_CHAIN: ReadonlySet<string> = new Set([
  TUG_ACTIONS.NEW_TEXT_CARD,
  TUG_ACTIONS.OPEN_FILE,
  TUG_ACTIONS.OPEN_QUICKLY,
  TUG_ACTIONS.CLEAR_RECENT_DOCUMENTS,
  TUG_ACTIONS.FOCUS_PANE,
]);

describe("the commands that left AppKit", () => {
  test("quit-application routes through the registry, so its chord reaches the quit guard", () => {
    // Not in the pre-migration table, which records mechanisms that had a body
    // in `action-dispatch.ts`; this one was performed natively. A live page's
    // funnel takes ⌘Q ahead of AppKit once it is routable, so routing back to
    // native would quietly send the chord around the guard.
    const quit = COMMANDS_BY_ID.get("quit-application");
    expect(quit?.routing).toBe("registry");
    expect(quit?.menuItemId).toBe("app.quit");
    expect(quit?.bindings?.map((b) => formatChord(b.chord))).toEqual(["⌘Q"]);
  });
});

describe("routing matches the pre-migration mechanism", () => {
  for (const [id, mechanism] of Object.entries(PRE_MIGRATION_MECHANISM)) {
    const expected = RE_HOMED_ONTO_THE_CHAIN.has(id) ? "first-responder" : mechanism;
    const why = RE_HOMED_ONTO_THE_CHAIN.has(id)
      ? `routes ${expected}, re-homed from ${mechanism}`
      : `still routes ${mechanism}`;
    test(`${id} ${why}`, () => {
      expect(COMMANDS_BY_ID.get(id)?.routing).toBe(expected);
    });
  }

  test("every re-homed command is one the pre-migration table records", () => {
    // A re-homing declared for a command the drift guard never covered
    // would be a claim about a migration that did not happen to it.
    for (const id of RE_HOMED_ONTO_THE_CHAIN) {
      expect(PRE_MIGRATION_MECHANISM[id], `${id} is in the drift table`).toBe("registry");
    }
  });

  test("the fold pair routes the way [P02] declares", () => {
    // Not in the pre-migration table above: neither command existed before
    // the migration, so there is no historical mechanism for them to have
    // drifted from. What CAN drift is the pair's own split — the user-facing
    // toggle answered at the root of the first responder's walk (the canvas,
    // which every walk reaches, where only some card types register a
    // `card-content` responder for a key-card walk to start at), and
    // the setter it dispatches handled in the registry — and that split is the
    // whole of why there are two.
    const toggle = COMMANDS_BY_ID.get(TUG_ACTIONS.TOGGLE_CARD_FOLD);
    expect(toggle?.routing).toBe("first-responder");
    expect(toggle?.menuItemId).toBe("view.foldCard");
    expect(toggle?.mirrored).toBe(true);
    expect(toggle?.internal ?? false).toBe(false);

    const setter = COMMANDS_BY_ID.get(TUG_ACTIONS.SET_CARD_FOLDED);
    expect(setter?.routing).toBe("registry");
    expect(setter?.internal).toBe(true);
    // Internal: its doors are the toggle, the button and the bar, so it
    // carries no chord and no menu item of its own.
    expect(setter?.bindings ?? []).toHaveLength(0);
    expect(setter?.menuItemId).toBeUndefined();
  });

  test("the Markdown preview is the key card's, on ⌥⌘P and a View row", () => {
    // Key-card with no predicate: only a Text card's card-content responder
    // registers the handler, so the chain walk is the whole gate and the row
    // is dark over every other card. Mirrored, so that answer and the check
    // mark reach the host.
    const preview = COMMANDS_BY_ID.get(TUG_ACTIONS.TOGGLE_MARKDOWN_PREVIEW);
    expect(preview?.routing).toBe("key-card");
    expect(preview?.title).toBe("Show Markdown Preview");
    expect(preview?.menuItemId).toBe("view.markdownPreview");
    expect(preview?.mirrored).toBe(true);
    expect(preview?.validate).toBeUndefined();
    expect(preview?.bindings?.map((b) => formatChord(b.chord))).toEqual(["⌥⌘P"]);
    expect(preview?.bindings?.[0]?.menuEligible).toBe(true);
    // Plain ⌘P stays in reserve.
    expect(
      COMMANDS.flatMap((e) => e.bindings ?? []).map((b) => formatChord(b.chord)),
    ).not.toContain("⌘P");
  });

  test("the card's fold is ⌃⌘Y and the window's minimize is still ⌘M", () => {
    // The fold left the ⌥ tier because AppKit claims ⌥⌘M, and landed on a
    // free letter in the Tug tier, read as a shape. The two are asserted
    // together because the pair is the point — the fold must never be
    // rebound onto anything that would take the window's minimize with it.
    const card = COMMANDS_BY_ID.get(TUG_ACTIONS.TOGGLE_CARD_FOLD);
    expect(card?.bindings?.map((b) => formatChord(b.chord))).toEqual(["⌃⌘Y"]);
    expect(card?.bindings?.[0]?.menuEligible).toBe(true);

    const windowMinimize = COMMANDS_BY_ID.get(TUG_ACTIONS.MINIMIZE);
    expect(windowMinimize?.routing).toBe("native");
    expect(windowMinimize?.bindings?.map((b) => formatChord(b.chord))).toEqual([
      "⌘M",
    ]);
  });

  test("the four workspace verbs are table commands routed at the chain", () => {
    // NOT in the pre-migration table and NOT in RE_HOMED_ONTO_THE_CHAIN:
    // neither set fits, because these four were never registry commands. They
    // were in ACTIONS_OUTSIDE_THE_TABLE — the declared escape for a verb whose
    // target is "the thing the right-click landed on" — and that premise is
    // what [P02] changed rather than the routing: each takes an OPTIONAL
    // spaceId and means the ACTIVE workspace without one, which is a target
    // the Window menu can name, so they are ordinary table commands answered
    // at the chain root beside `activate-space`.
    //
    // What can drift is that shape: an entry going missing (back outside the
    // table), a routing that stops reaching the root, or a title diverging
    // from the one door that shows it.
    const verbs: [string, string][] = [
      [TUG_ACTIONS.NEW_SPACE, "New Workspace"],
      [TUG_ACTIONS.RENAME_SPACE, "Rename Workspace…"],
      [TUG_ACTIONS.DUPLICATE_SPACE, "Duplicate Workspace"],
      [TUG_ACTIONS.DELETE_SPACE, "Delete Workspace"],
    ];
    for (const [id, title] of verbs) {
      const entry = COMMANDS_BY_ID.get(id);
      expect(entry, `${id} has a command entry`).toBeDefined();
      expect(entry?.routing, `${id} routes to the chain`).toBe(
        "first-responder",
      );
      expect(entry?.title, `${id}'s title`).toBe(title);
      // Not parameterized: `activate-space` is, because its payload set is the
      // runtime workspace list. These four take one optional id and have a
      // default, so there is no per-value row to build.
      expect(entry?.parameterized ?? false, `${id} is not parameterized`).toBe(
        false,
      );
    }

    // `activate-space` is their sibling and is unchanged — the one that DOES
    // name its target by id every time, and is parameterized for it.
    const activate = COMMANDS_BY_ID.get(TUG_ACTIONS.ACTIVATE_SPACE);
    expect(activate?.routing).toBe("first-responder");
    expect(activate?.parameterized).toBe(true);
  });

  test("the per-value families inherit the mechanism their wire used", () => {
    // The slash bridges were one key-card re-dispatch each before they were
    // rows. The four permission-mode rows were the other such family; they
    // left with the submenu whose checkmarks were their only reason to exist.
    const perValue = COMMANDS.filter((e) => e.id.includes(":"));
    const slash = perValue.filter((e) => commandWire(e) === TUG_ACTIONS.RUN_SLASH_COMMAND);

    expect(slash.length).toBe(23);
    for (const entry of slash) {
      expect(entry.routing).toBe("key-card");
      expect(entry.menuItemId).toBeDefined();
    }
  });

  test("the nine slot commands carry their own digit and dispatch one action", () => {
    const slots = COMMANDS.filter((e) => commandWire(e) === TUG_ACTIONS.MOVE_TO_SLOT);
    expect(slots.length).toBe(9);
    for (const entry of slots) {
      expect(entry.routing).toBe("first-responder");
      expect(entry.action).toBe(TUG_ACTIONS.MOVE_TO_SLOT);
    }
    expect(slots.map((e) => e.payload)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
  });
});

/**
 * Every `sendControl(` wire in `AppDelegate.swift`, deduplicated.
 *
 * - `command` — the wire is itself a registry id.
 * - `{ bridgeFor }` — the wire's parameter selects a per-value command; the
 *   entries are `<bridgeFor>:<value>`.
 * - `data` — a tugcast/host data frame, deliberately outside the table
 *   ([P03]).
 *
 * `run-card-command` is a command of its own — the key card's, so a body
 * card's runs in its body — whose handler bridges to a different name than
 * the wire's (`run-slash-command:<name>`); both halves are checked below.
 */
type WireKind = "command" | "data" | { readonly bridgeFor: string };

const SWIFT_WIRES: Readonly<Record<string, WireKind>> = {
  "app-lifecycle": "data",
  "voiceover-changed": "data",
  "open-file": "command",
  "show-card": "command",
  "show-settings": "command",
  // Tug ▸ Diagnostics On…: Settings, opened on the section the frame names.
  "reveal-settings": "command",
  "show-keyboard-shortcuts": "command",
  "configure-tug": "command",
  logout: "command",
  "set-theme": "command",
  reload: "command",
  "toggle-jots": "command",
  "toggle-arcs": "command",
  "toggle-cards": "command",
  "toggle-layout": "command",
  "toggle-overview": "command",
  "toggle-lookout": "command",
  "new-jot": "command",
  "zoom-actual": "command",
  "zoom-in": "command",
  "zoom-out": "command",
  "focus-pane": "command",
  "activate-space": "command",
  "show-component-gallery": "command",
  "open-quickly": "command",
  "clear-recent-documents": "command",
  save: "command",
  "save-as": "command",
  "save-a-copy": "command",
  "revert-to-saved": "command",
  "reload-from-disk": "command",
  "new-text-card": "command",
  "new-cycles-card": "command",
  "next-theme": "command",
  "apply-theme-to-all-workspaces": "command",
  "add-card-to-active-pane": "command",
  close: "command",
  "close-all": "command",
  "focus-prompt": "command",
  "insert-file": "command",
  "interrupt-session": "command",
  "cycle-permission-mode": "command",
  "toggle-history-view": "command",
  "toggle-changes-view": "command",
  "toggle-card-fold": "command",
  "toggle-markdown-preview": "command",
  undo: "command",
  redo: "command",
  "copy-alternate": "command",
  "select-all": "command",
  "paste-as-quote": "command",
  "paste-as-plain-text": "command",
  "make-uppercase": "command",
  "make-lowercase": "command",
  "increase-quote-level": "command",
  "decrease-quote-level": "command",
  find: "command",
  "find-next": "command",
  "find-previous": "command",
  "find-selection": "command",
  "find-replace": "command",
  "find-replace-next": "command",
  "find-replace-all": "command",
  "previous-tab": "command",
  "next-tab": "command",
  "reveal-stack": "command",
  "previous-stack-card": "command",
  "next-stack-card": "command",
  "previous-turn": "command",
  "next-turn": "command",
  "first-turn": "command",
  "last-turn": "command",
  "open-command-picker": "command",
  "toggle-dictation": "command",
  "stop-dictation-and-send": "command",
  "next-keyboard-focus": "command",
  "previous-keyboard-focus": "command",
  "cycle-focus-mode": "command",
  "show-devtools": "command",
  "toggle-line-comment": "command",
  "toggle-block-comment": "command",
  "add-line-breaks": "command",
  "remove-line-breaks": "command",
  "educate-quotes": "command",
  "straighten-quotes": "command",
  "strip-quotes": "command",
  "zap-gremlins": "command",
  "run-card-command": "command",
  // The parameter picks the command.
  "set-pane-width": { bridgeFor: TUG_ACTIONS.SET_PANE_WIDTH },
  "set-session-engine": { bridgeFor: TUG_ACTIONS.SET_SESSION_ENGINE },
  "go-to-slot": { bridgeFor: TUG_ACTIONS.GO_TO_SLOT },
  "focus-card": { bridgeFor: TUG_ACTIONS.FOCUS_CARD },
  "go-back": "command",
  "go-forward": "command",
  "toggle-bullseye": "command",
  "toggle-slot-split": "command",
  "move-in-slot": { bridgeFor: TUG_ACTIONS.MOVE_IN_SLOT },
  "toggle-rail": { bridgeFor: TUG_ACTIONS.TOGGLE_RAIL },
  "toggle-sidebars": "command",
  "resize-sidebars-to-fit": "command",
  "equalize-heights": "command",
  "equalize-all-heights": "command",
  // A command in its own right rather than a bridge, though the Window
  // menu's per-card rows do carry per-value entries: the wire's handler
  // takes the card and the side out of one payload, and the Layout card's
  // own controls send exactly the same frame.
  "set-sidebar-side": "command",
  // The Window menu's four workspace verbs. Each sends its wire with NO
  // parameters, which is what makes it act on the active workspace ([P02]) —
  // so they are plain commands rather than bridges, even though the same
  // wires carry an optional `spaceId` when the Workspaces card's own doors
  // send them.
  "new-space": "command",
  "rename-space": "command",
  "duplicate-space": "command",
  "delete-space": "command",
};

describe("SWIFT_WIRES is derived, not remembered", () => {
  // The fixture's completeness claim is checked against the Swift source
  // itself: every `sendControl("…")` literal in AppDelegate.swift must be
  // classified above, so a new wire added in Swift fails here instead of
  // silently under-covering the sweep. (This is the drift that actually
  // happened: the step-16 promotions added seven wires the fixture missed.)
  const swift = readFileSync(
    join(import.meta.dir, "../../../../../tugapp/Sources/AppDelegate.swift"),
    "utf8",
  );

  test("every sendControl literal in AppDelegate.swift is classified", () => {
    // `\s*` because two frames pass the wire on the call's next line; the
    // one non-literal send (a ternary choosing between two wires) is caught
    // by the reverse check below instead.
    const wires = new Set<string>();
    for (const match of swift.matchAll(/sendControl\(\s*"([^"]+)"/g)) {
      wires.add(match[1]);
    }
    expect(wires.size).toBeGreaterThan(40);
    const unclassified = [...wires].filter((wire) => !(wire in SWIFT_WIRES));
    expect(unclassified).toEqual([]);
  });

  test("no fixture wire has vanished from the Swift source", () => {
    // Loose on purpose (any quoted occurrence): a wire may be sent through
    // a ternary rather than a literal call, and the point here is only to
    // keep dead rows from accreting in the fixture.
    const stale = Object.keys(SWIFT_WIRES).filter(
      (wire) => !swift.includes(`"${wire}"`),
    );
    expect(stale).toEqual([]);
  });
});

describe("every Swift wire lands somewhere", () => {
  const wiresWithEntries = new Set(COMMANDS.map(commandWire));

  test("run-card-command's handler bridges to the run-slash-command family", () => {
    expect(wiresWithEntries.has(TUG_ACTIONS.RUN_SLASH_COMMAND)).toBe(true);
  });

  for (const [wire, kind] of Object.entries(SWIFT_WIRES)) {
    const label = typeof kind === "string" ? kind : `bridge to ${kind.bridgeFor}`;
    test(`${wire} resolves as a ${label}`, () => {
      if (kind === "command") {
        expect(COMMANDS_BY_ID.has(wire)).toBe(true);
      } else if (kind === "data") {
        expect(COMMANDS_BY_ID.has(wire)).toBe(false);
      } else {
        // Not a command itself; its per-value entries carry the family.
        expect(COMMANDS_BY_ID.has(wire)).toBe(false);
        expect(wiresWithEntries.has(kind.bridgeFor)).toBe(true);
      }
    });
  }
});


/**
 * Every chord the deleted static map held, and the command it must reach.
 *
 * The map was the key pipeline's only source of chords; the table is now.
 * That is a migration of forty facts, and a mis-transcribed modifier turns a
 * working chord into one that fires the wrong command — or nothing — with
 * nothing to catch it. So the map's contents are transcribed here as an
 * expectation, read off the file before it was deleted, and resolved through
 * the pipeline's actual entry point rather than by reading the table back.
 */
const SHIPPED_CHORDS: ReadonlyArray<readonly [chord: string, commandId: string]> = [
  ["⌃`", "cycle-card"],
  ["⌘A", TUG_ACTIONS.SELECT_ALL],
  ["⌘X", TUG_ACTIONS.CUT],
  ["⌘C", TUG_ACTIONS.COPY],
  ["⌥⇧⌘C", TUG_ACTIONS.COPY_ALTERNATE],
  ["⌘V", TUG_ACTIONS.PASTE],
  ["⌥⌘V", TUG_ACTIONS.PASTE_AS_QUOTE],
  ["⌥⇧⌘V", TUG_ACTIONS.PASTE_AS_PLAIN_TEXT],
  ["⌘Z", TUG_ACTIONS.UNDO],
  ["⇧⌘Z", TUG_ACTIONS.REDO],
  ["⌘W", TUG_ACTIONS.CLOSE],
  ["⌥⌘W", TUG_ACTIONS.CLOSE_ALL],
  ["⌘T", TUG_ACTIONS.ADD_CARD_TO_ACTIVE_PANE],
  ["⌘K", TUG_ACTIONS.FOCUS_PROMPT],
  ["⌘,", TUG_ACTIONS.SHOW_SETTINGS],
  ["⌘L", "focus-lens"],
  ["⌥⌘L", "toggle-lens"],
  ["⌘.", TUG_ACTIONS.CANCEL_DIALOG],
  ["⎋", TUG_ACTIONS.CANCEL_DIALOG],
  ["⌘F", TUG_ACTIONS.FIND],
  ["⌘G", TUG_ACTIONS.FIND_NEXT],
  ["⇧⌘G", TUG_ACTIONS.FIND_PREVIOUS],
  ["⌘S", TUG_ACTIONS.SAVE],
  ["⌘{", TUG_ACTIONS.PREVIOUS_TAB],
  ["⌘}", TUG_ACTIONS.NEXT_TAB],
  ["⌃⌘P", `${TUG_ACTIONS.SELECT_COMPOSER_ROUTE}:prompt`],
  ["⌃⌥⌘P", TUG_ACTIONS.CYCLE_PERMISSION_MODE],
  ["⌘/", TUG_ACTIONS.OPEN_COMMAND_PICKER],
  ["⌥⌘/", TUG_ACTIONS.TOGGLE_LINE_COMMENT],
  ["⌃⌘C", TUG_ACTIONS.TOGGLE_CHANGES_VIEW],
  ["⌃⌘H", TUG_ACTIONS.TOGGLE_HISTORY_VIEW],
  ["⌃⌘T", "next-theme"],
  ["⌃⌘I", TUG_ACTIONS.INSERT_FILE],
  ["⌃⌘K", TUG_ACTIONS.SHOW_KEYBOARD_SHORTCUTS],
  ["⌥⇥", TUG_ACTIONS.CYCLE_FOCUS_MODE],
  ["⌥⌘↑", TUG_ACTIONS.PREVIOUS_TURN],
  ["⌥⌘↓", TUG_ACTIONS.NEXT_TURN],
  ["⌥⇧⌘↑", TUG_ACTIONS.FIRST_TURN],
  ["⌥⇧⌘↓", TUG_ACTIONS.LAST_TURN],
  ...Array.from(
    { length: 9 },
    (_unused, i) => [`⌘${i + 1}`, `${TUG_ACTIONS.MOVE_TO_SLOT}:${i + 1}`] as const,
  ),
];

/**
 * Chords that have moved since the map was transcribed, keyed by command.
 *
 * Declared here rather than edited into `SHIPPED_CHORDS`, for the same reason
 * `RE_HOMED_ONTO_THE_CHAIN` is declared rather than back-written: the
 * historical slot is only worth having while it stays historical, and a move
 * nobody declared should still fail.
 *
 * Insert File gave the ⌃ seat on I to AI Model and kept the letter, moving to
 * ⇧⌘I. Sharing a letter is deliberate: both are composer gestures reached from
 * the same seat, and neither has a better initial than I.
 */
const MOVED_SINCE_THE_MAP: ReadonlyMap<string, string> = new Map([
  [TUG_ACTIONS.INSERT_FILE, "⇧⌘I"],
  // A theme has no ⌘T base to be a variant of, so next-theme is free to sit
  // anywhere — which is how it came to hold ⇧⌘T rather than ⌃⌘T.
  ["next-theme", "⇧⌘T"],
  // The turn family moved off the arrows and onto the brackets ([D184]): a
  // bracket steps a series and a transcript is one, so directional card focus
  // could take the whole ⌥⌘ arrow band — the band that moves the reader
  // through the deck's geometry. The ⇧ pair renders as ⌃⌘{ / ⌃⌘} because a
  // shifted-pair key spends its ⇧ on the character.
  [TUG_ACTIONS.PREVIOUS_TURN, "⌃⌘["],
  [TUG_ACTIONS.NEXT_TURN, "⌃⌘]"],
  [TUG_ACTIONS.FIRST_TURN, "⌃⌘{"],
  [TUG_ACTIONS.LAST_TURN, "⌃⌘}"],
]);

/**
 * Commands retired since the map — their chords bind nothing today. Cycle
 * Panes (`cycle-card`, ⌃`) fell with the Window-menu rework: the lateral /
 * depth card-navigation quartet supersedes it, and its removal returned the
 * ⌃-backtick grandfathered exception to the closed set.
 */
const RETIRED_SINCE_THE_MAP: ReadonlySet<string> = new Set([
  "cycle-card",
  // The Lens card was dissolved into the sidebar cards, and its two commands
  // went with it. ⌘L and ⌥⌘L returned to their pools; nothing
  // answers either wire, so a keymap entry naming one is dropped on load.
  "focus-lens",
  "toggle-lens",
]);

/**
 * Chords added after the map, which by construction it cannot record: their
 * commands did not exist when it was written — plus the five sidebar-toggle
 * chords ([D172]), which are here rather than in the transcription because
 * two of them sit on letters the map never gave them: Cards on W, against its
 * coming rename to Workspaces, and Layout on L.
 */
const ADDED_SINCE_THE_MAP: ReadonlyArray<readonly [chord: string, commandId: string]> = [
  ["⌘J", TUG_ACTIONS.NEW_JOT],
  // ⌘D — the Z5 mic on a key. Plain ⌘ because it is a composer verb the
  // hand reaches for mid-sentence, and the letter was free on every layer it
  // crosses: no registry chord, no AppKit key equivalent, and `@codemirror/search`'s
  // own Mod-d is installed in the code view alone, never in a composer.
  ["⌘D", TUG_ACTIONS.TOGGLE_DICTATION],
  // ⇧⌘D — the mic's own chord with one more step on the end: finish, then
  // send once the settled reading has landed.
  ["⇧⌘D", TUG_ACTIONS.STOP_DICTATION_AND_SEND],
  // ⇧⌥⌘/ — Un/Comment Block on the slash key beside ⌥⌘/ Lines. RENDERS as
  // ⌥⌘? because the shifted key spends its ⇧ on the character.
  ["⌥⌘?", TUG_ACTIONS.TOGGLE_BLOCK_COMMENT],
  ["⌃⌘R", TUG_ACTIONS.TOGGLE_ARCS],
  // ⌥⌘R — the Session card's arc shade, on the Arcs card's letter and the
  // one modifier pair no other R chord held.
  ["⌥⌘R", TUG_ACTIONS.TOGGLE_ARC_SHADE],
  ["⌃⌘W", TUG_ACTIONS.TOGGLE_CARDS],
  ["⌃⌘J", TUG_ACTIONS.TOGGLE_JOTS],
  ["⌃⌘L", TUG_ACTIONS.TOGGLE_LAYOUT],
  ["⌃⌘O", TUG_ACTIONS.TOGGLE_OVERVIEW],
  // A letter of its own noun, as R is the Arcs card's.
  ["⌃⌘T", TUG_ACTIONS.TOGGLE_LOOKOUT],
  ["⌥⌘[", TUG_ACTIONS.PREVIOUS_STACK_CARD],
  ["⌥⌘]", TUG_ACTIONS.NEXT_STACK_CARD],
  // The card's fold, in the Tug tier. Y is a shape rather than an initial:
  // two arms meeting and continuing as one stem is the open card closing onto
  // its one bar. It is not ⌥⌘M — AppKit claims that — and not ⌃⌘M, which is
  // the commit message.
  ["⌃⌘Y", TUG_ACTIONS.TOGGLE_CARD_FOLD],
  // The slash bridges that earned a chord. The family is reachable by typing
  // its names, which is why the rest carry none; these are reached often
  // enough that typing the name is the slow path. ⌃⌘V is the Visualize Data
  // sheet's, under a name of its own because `/viz` stays the skill's, and
  // ⌃⌘X is the Explain Code sheet's, beside `/explain`, in the same way.
  // ⌃⌘I opened the model picker until the three AI settings became one sheet;
  // the chord kept its letter and moved to the sheet that now owns the model.
  ["⌃⌘I", `${TUG_ACTIONS.RUN_SLASH_COMMAND}:ai`],
  ["⌃⌘U", `${TUG_ACTIONS.RUN_SLASH_COMMAND}:usage`],
  ["⌃⌘V", `${TUG_ACTIONS.RUN_SLASH_COMMAND}:visualize-data`],
  ["⌃⌘X", `${TUG_ACTIONS.RUN_SLASH_COMMAND}:explain-code`],
  // ⌃⌘' is Share Turns', the quote mark for passing turns along; it was a
  // user binding on ⌃⌘T until Lookout took T.
  ["⌃⌘'", `${TUG_ACTIONS.RUN_SLASH_COMMAND}:share`],
  // The Go to Slot row. ⌘ digits send the CARD to a place, ⌃⌘ digits send
  // the READER to one — one tier apart, both indexing the same ordered set,
  // which is a tighter fit for the pair than the card widths that held ⌃⌘1/2/3
  // before them. The widths kept their Window rows and lost their chords.
  ["⌃⌘1", `${TUG_ACTIONS.GO_TO_SLOT}:1`],
  ["⌃⌘2", `${TUG_ACTIONS.GO_TO_SLOT}:2`],
  ["⌃⌘3", `${TUG_ACTIONS.GO_TO_SLOT}:3`],
  ["⌃⌘4", `${TUG_ACTIONS.GO_TO_SLOT}:4`],
  ["⌃⌘5", `${TUG_ACTIONS.GO_TO_SLOT}:5`],
  ["⌃⌘6", `${TUG_ACTIONS.GO_TO_SLOT}:6`],
  // Directional card focus. ⌃⌘ arrows move the FURNITURE — a rail on that side,
  // a card up its slot — and ⌥⌘ arrows move the READER through that same
  // geometry, so on the horizontal pair the two read as a pair: ⌃⌘← opens the
  // left side, ⌥⌘← walks into it ([D184]). All four or none: the family's only
  // mnemonic is the geometry itself, and ⌥⌘↑/↓ is what the turn family vacated
  // when it moved to the bracket row.
  ["⌥⌘←", `${TUG_ACTIONS.FOCUS_CARD}:left`],
  ["⌥⌘→", `${TUG_ACTIONS.FOCUS_CARD}:right`],
  ["⌥⌘↑", `${TUG_ACTIONS.FOCUS_CARD}:above`],
  ["⌥⌘↓", `${TUG_ACTIONS.FOCUS_CARD}:below`],
  // Bullseye — a card's POSTURE on the deck, one tier-mate of the width row
  // above: ⌃⌘ carries Tug's layout and card-posture vocabulary generally,
  // of which the sidebar toggles are one family.
  ["⌃⌘B", TUG_ACTIONS.TOGGLE_BULLSEYE],
  // The nudge pair, on ⌃⌥⌘[/]: a granted exception to that set's closure on
  // two keys Keyboard Maestro does not hold. It sat on ⌥⇧⌘[/], both twists of
  // the lateral ring, until the user gave that seat to Back and Forward and
  // the two pairs swapped ([D232]). Reaching the web view past the promoted
  // bracket neighbours is the part worth pinning: AppKit's key-equivalent scan
  // matches modifier masks exactly, so a promoted chord shadows itself and not
  // the chords one modifier away from it.
  ["⌃⌥⌘[", `${TUG_ACTIONS.NUDGE_SLOT}:left`],
  ["⌃⌥⌘]", `${TUG_ACTIONS.NUDGE_SLOT}:right`],
  // The case pair — an anomaly by the algebra (⌥ composes on no base) and
  // recorded as one in chord-tiers.md; a mnemonic pair, U for upper and L
  // for lower.
  ["⌥⌘U", TUG_ACTIONS.MAKE_UPPERCASE],
  ["⌥⌘L", TUG_ACTIONS.MAKE_LOWERCASE],
  // The quote pair — ⌘' a plain-⌘ grant from the free pool's punctuation,
  // ⇧⌘' its counterpart on the same key (R1), shown as ⌘".
  ["⌘'", TUG_ACTIONS.INCREASE_QUOTE_LEVEL],
  ["⌘\"", TUG_ACTIONS.DECREASE_QUOTE_LEVEL],
  // The split family. ⌃⌘ is the layout tier the width row and Bullseye
  // already sit in, and S is unoccupied there. The arrows are R1-exempt, and
  // ⌃⌘ arrows are neither bound in Tug nor on the macOS never-bind list,
  // which reserves plain ⌃-arrows for Spaces rather than the ⌘ composition.
  // ⌃⇧⌘ is the counterpart set of the ⌃⌘ base — top/bottom is the ⇧-extreme
  // of up/down, the same shape ⌃⇧⌘[/] First/Last Turn has one key class over.
  ["⌃⌘/", TUG_ACTIONS.TOGGLE_SLOT_SPLIT],
  ["⌃⌘↑", `${TUG_ACTIONS.MOVE_IN_SLOT}:up`],
  ["⌃⌘↓", `${TUG_ACTIONS.MOVE_IN_SLOT}:down`],
  ["⌃⇧⌘↑", `${TUG_ACTIONS.MOVE_IN_SLOT}:top`],
  ["⌃⇧⌘↓", `${TUG_ACTIONS.MOVE_IN_SLOT}:bottom`],
  // The rail pair, completing the same axis horizontally: ⌃⌘↑/↓ moves a card
  // within a place, ⌃⌘←/→ shows or hides a whole side. The never-bind list
  // reserves plain ⌃-arrows, not the ⌘ composition — the argument the split
  // family above already made.
  ["⌃⌘←", `${TUG_ACTIONS.TOGGLE_RAIL}:left`],
  ["⌃⌘→", `${TUG_ACTIONS.TOGGLE_RAIL}:right`],
  // The rails as rails, and the pair they make: ⌃⌘S takes both sides away and
  // brings them back — S for *Sidebars*, on the layout tier, in the seat Split
  // or Stack Slot vacated for ⌃⌘/ — and ⌥⇧⌘S stands the cards left on a
  // rail at their content heights, the same key under a different set. Resize
  // held ⌃⌥⌘R and then ⌃⌥⌘S, neither of which a Keyboard Maestro machine ever
  // delivered, and ⌃⇧⌘S briefly, which the hand would not form.
  ["⌃⌘S", TUG_ACTIONS.TOGGLE_SIDEBARS],
  ["⌥⇧⌘S", TUG_ACTIONS.RESIZE_SIDEBARS_TO_FIT],
  // The slot's division, on the same key-twice shape: ⌃⌘E equalizes the
  // slot the selection stands in — E for *Equalize*, on the layout tier
  // beside ⌃⌘/ — and ⌥⇧⌘E every split slot, the deck-wide form on the set
  // ⌥⇧⌘S already reads as one. ⌃⇧⌘E is the hand shape the user declines.
  ["⌃⌘E", TUG_ACTIONS.EQUALIZE_HEIGHTS],
  ["⌥⇧⌘E", TUG_ACTIONS.EQUALIZE_ALL_HEIGHTS],
  // The Text card's Markdown preview: the ⌥ variant of the reserved print
  // key, Print Preview read as a chord, and Xcode's preview canvas.
  ["⌥⌘P", TUG_ACTIONS.TOGGLE_MARKDOWN_PREVIEW],
  // Back and Forward along the cards the reader had focused: the bracket
  // row's reading of [ and ], on ⌥⇧⌘[/], the seat the user chose ([D232]). It
  // RENDERS as ⌥⌘{ / ⌥⌘} because a shifted-pair key spends its ⇧ on the
  // character, the rule Zoom In (⌘+) and Previous Card (⌘{) already read by.
  ["⌥⌘{", TUG_ACTIONS.GO_BACK],
  ["⌥⌘}", TUG_ACTIONS.GO_FORWARD],
];

/** The map as it reads today: transcription, minus retirements, plus moves and additions. */
const EXPECTED_CHORDS: ReadonlyArray<readonly [chord: string, commandId: string]> = [
  ...SHIPPED_CHORDS.filter(
    ([, commandId]) =>
      !RETIRED_SINCE_THE_MAP.has(commandId),
  ).map(
    ([rendering, commandId]) =>
      [MOVED_SINCE_THE_MAP.get(commandId) ?? rendering, commandId] as const,
  ),
  ...ADDED_SINCE_THE_MAP,
];

describe("every chord the static map held reaches the same command", () => {
  // Keyed by the rendered chord rather than by a modifier record, so the
  // expectation reads the way the keymap pane will show it and a wrong
  // modifier is visible in the row itself.
  const byRendering = new Map<string, { commandId: string; chord: Chord }>();
  for (const entry of COMMANDS) {
    for (const binding of entry.bindings ?? []) {
      if (binding.scope.kind !== "global") continue;
      byRendering.set(formatChord(binding.chord), {
        commandId: entry.id,
        chord: binding.chord,
      });
    }
  }

  for (const [rendering, commandId] of EXPECTED_CHORDS) {
    test(`${rendering} fires ${commandId}`, () => {
      const found = byRendering.get(rendering);
      expect(found, `${rendering} is bound`).toBeDefined();
      expect(found?.commandId).toBe(commandId);
      // …and the pipeline's own lookup agrees, so this is a statement about
      // what the app does rather than about what the table says.
      const chord = found!.chord;
      const event = {
        code: chord.key,
        ctrlKey: chord.ctrl === true,
        metaKey: chord.meta === true,
        shiftKey: chord.shift === true,
        altKey: chord.alt === true,
      } as KeyboardEvent;
      expect(keymapRegistry.matchChord(event)?.commandId).toBe(commandId);
    });
  }

  /**
   * Chords AppKit performs while the table states them, so the sweep can
   * write them onto the item. Most got here by migration — spelled as an
   * `NSMenuItem` key equivalent and nowhere else until the table claimed
   * them — and each gained a JS twin as a consequence, which is the point:
   * one table, both sides. ⌘I was authored this way from the start: the
   * open panel that produces its path is the host's, so the item has to
   * be what the chord reaches.
   */
  const HOST_DERIVED_CHORDS: ReadonlyMap<string, string> = new Map([
    ["⌘I", TUG_ACTIONS.INSERT_FILE],
    // ⌘E arrived after the static map was retired, so it was never in it:
    // Edit ▸ Find ▸ Use Selection for Find spells the key equivalent the way
    // the rest of that submenu does, and the table states the same chord so
    // the keymap pane can show it.
    ["⌘E", TUG_ACTIONS.FIND_SELECTION],
    // ⌥⌘F arrived the same way and for the same reason: Edit ▸ Find ▸ Find
    // and Replace… spells its key equivalent beside ⌘E's.
    ["⌥⌘F", TUG_ACTIONS.FIND_REPLACE],
    // ⌥⌘G and ⌥⇧⌘G, Replace and Replace All, beside it in the same submenu
    // and spelled the same way.
    ["⌥⌘G", TUG_ACTIONS.FIND_REPLACE_NEXT],
    ["⌥⇧⌘G", TUG_ACTIONS.FIND_REPLACE_ALL],
    ["⇧⌘S", TUG_ACTIONS.SAVE_AS],
    ["⌘R", TUG_ACTIONS.REVEAL_STACK],
    ["⌘+", TUG_ACTIONS.ZOOM_IN],
    ["⌘=", TUG_ACTIONS.ZOOM_IN],
    ["⌘-", TUG_ACTIONS.ZOOM_OUT],
    ["⌘0", TUG_ACTIONS.ZOOM_ACTUAL],
    // ⌥⌘0 was authored this way: the remembered level it returns to is the
    // host's, so the View item is what the chord reaches.
    ["⌥⌘0", TUG_ACTIONS.ZOOM_TOGGLE_ACTUAL],
    // Named here since the quit guard: it left `native` so a live page's chord
    // reaches the guard, and it remains the one chord a dead page must not lose,
    // because its item is the host's and stays enabled with no deck.
    ["⌘Q", "quit-application"],
  ]);

  test("the global layer holds nothing the map did not, except the host's own", () => {
    // The table also names Hide, Minimize and Full Screen so the keymap
    // UI can show them. They are `native`: represented, never JS-routed.
    const extra = [...byRendering.entries()].filter(
      ([rendering]) => !EXPECTED_CHORDS.some(([r]) => r === rendering),
    );
    for (const [rendering, { commandId }] of extra) {
      const derived = HOST_DERIVED_CHORDS.get(rendering);
      if (derived !== undefined) {
        expect(commandId, `${rendering} is the host's, swept from the table`).toBe(derived);
        continue;
      }
      expect(COMMANDS_BY_ID.get(commandId)?.routing, `${commandId} is AppKit's`).toBe(
        "native",
      );
    }
  });
});

describe("every registry-routed command has a body to run", () => {
  // `routing: "registry"` means `dispatchCommand` looks the wire up in the
  // action-dispatch registry — a handler declared nowhere else. A command
  // with the routing and no `registerAction` is a chord and a menu item that
  // both warn and do nothing, which is exactly the drift that happened when
  // the Overview toggle shipped with only its chain handler: the deck-canvas
  // actions map serves the responder chain, and registry routing never
  // consults it.
  //
  // Derived from the source rather than a fixture, for the same reason
  // SWIFT_WIRES is: a remembered list is one nobody updates.
  const dispatchPath = join(import.meta.dir, "../../../action-dispatch.ts");
  const dispatchSource = readFileSync(dispatchPath, "utf8");

  const registered = new Set<string>();
  // A wire registered under a named constant (`registerAction(SEED_COMMAND_IN_CARD, …)`)
  // is read from the module that exports it: the import line names the module,
  // and the module's `export const NAME = "wire"` names the wire. A constant
  // the scan cannot follow is collected rather than skipped, so a shape this
  // reader does not know fails below instead of reading as a missing handler.
  const unresolved: string[] = [];
  for (const match of dispatchSource.matchAll(/registerAction\(\s*([A-Z][A-Z0-9_]*)\s*,/g)) {
    const name = match[1]!;
    const from = new RegExp(`import\\s*\\{[^}]*\\b${name}\\b[^}]*\\}\\s*from\\s*"([^"]+)"`).exec(
      dispatchSource,
    )?.[1];
    const wire =
      from === undefined || !from.startsWith(".")
        ? undefined
        : new RegExp(`export const ${name}\\s*=\\s*"([^"]+)"`).exec(
            readFileSync(join(dirname(dispatchPath), `${from}.ts`), "utf8"),
          )?.[1];
    if (wire === undefined) unresolved.push(name);
    else registered.add(wire);
  }
  for (const match of dispatchSource.matchAll(
    /registerAction\(\s*(?:"([^"]+)"|TUG_ACTIONS\.([A-Z_]+))/g,
  )) {
    if (match[1] !== undefined) registered.add(match[1]);
    else if (match[2] !== undefined) {
      const wire = (TUG_ACTIONS as Record<string, string>)[match[2]];
      if (wire !== undefined) registered.add(wire);
    }
  }

  test("the scan found the registry it is checking against", () => {
    // A regex that stopped matching would otherwise turn this whole suite
    // green by finding nothing to contradict.
    expect(registered.size).toBeGreaterThan(20);
  });

  test("every constant a registration is keyed by resolves to its wire", () => {
    expect(unresolved).toEqual([]);
  });

  for (const entry of COMMANDS.filter((c) => c.routing === "registry")) {
    const wire = commandWire(entry);
    test(`${wire} is registered in action-dispatch`, () => {
      expect(registered.has(wire)).toBe(true);
    });
  }

  // The same gap one door over, and the one that actually shipped. A
  // `{ bridgeFor }` wire is a bare host name that is NOT a command id, so
  // `dispatchAction` resolves it through the handler map — the map
  // `registerAction` writes — and hands off to the per-value id from there.
  // The routing on those per-value entries says nothing about it: they can be
  // `first-responder` and still be unreachable, because the frame never gets
  // that far. `focus-card` shipped with four Window rows, four key
  // equivalents, a live per-direction gate, and no handler under the bare
  // wire; AppKit fired, the frame arrived, `dispatchAction` warned "unknown
  // action", and the whole feature did nothing from either the menu or the
  // keyboard. Nothing else in this file could see it.
  for (const [wire, kind] of Object.entries(SWIFT_WIRES)) {
    if (typeof kind === "string") continue;
    test(`${wire} has a bridge in action-dispatch`, () => {
      expect(registered.has(wire)).toBe(true);
    });
  }
});

/**
 * The other end of the same wire, and the one that actually bit.
 *
 * `dispatchCommand` looks its id up in `COMMANDS_BY_ID` FIRST and
 * warns-and-returns-false on a miss — so a `registerAction` body with no entry
 * beside it is unreachable through the call every chain handler uses to reach
 * it. The handler exists, a direct `dispatchAction` finds it, and the chord
 * does nothing. `nudge-slot-selection` shipped that way for an afternoon.
 *
 * The check is NOT "every registered wire needs an entry": most of them are
 * host-originated control frames (`app-lifecycle`, `voiceover-changed`, …)
 * that arrive through `dispatchAction`, which resolves the handler map
 * directly and never consults the registry. The invariant is narrower and
 * exact — every id tugdeck hands to `dispatchCommand` as a literal must
 * resolve.
 */
describe("every dispatchCommand literal names a real command", () => {
  const root = join(import.meta.dir, "../../..");
  const ids = new Map<string, string>();
  for (const rel of new Bun.Glob("**/*.{ts,tsx}").scanSync({ cwd: root })) {
    if (rel.includes("__tests__")) continue;
    const text = readFileSync(join(root, rel), "utf8");
    // Both spellings a call site uses: a bare wire string for the internal
    // registry actions, and `TUG_ACTIONS.NAME` for the ones with a vocabulary
    // constant. Template forms (`${TUG_ACTIONS.X}:${runtime}`) resolve to an
    // id nothing static can name and are left to their own tests.
    for (const m of text.matchAll(
      /dispatchCommand\(\s*(?:"([^"]+)"|TUG_ACTIONS\.([A-Z_]+))\s*[,)]/g,
    )) {
      const id =
        m[1] ?? (TUG_ACTIONS as Record<string, string>)[m[2] as string];
      if (id !== undefined) ids.set(id, rel);
    }
  }

  test("the scan found call sites to check", () => {
    // A canary on the regex, not a target: a rewrite that stopped matching
    // would otherwise turn every assertion below into a loop over nothing.
    expect(ids.size).toBeGreaterThan(10);
  });

  for (const [id, rel] of ids) {
    test(`${id} resolves (${rel})`, () => {
      expect(
        COMMANDS.some((c) => c.id === id),
        `dispatchCommand("${id}") in ${rel} has no CommandEntry — it warns and returns false`,
      ).toBe(true);
    });
  }
});
