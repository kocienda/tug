#!/usr/bin/env bun
/**
 * select-tests.ts — resolve changed source paths to the app-test files that cover them.
 *
 * Every `*.test.ts` under `tests/app-test/` declares the source it exercises with `@covers`
 * lines in its header docblock:
 *
 *     /**
 *      * at0241-jots-editor.test.ts — ...prose...
 *      *
 *      * @covers tugdeck/src/components/jots/
 *      * @covers tugdeck/src/components/cards/cards-store/
 *      *\/
 *
 * A `@covers` value is either a repo-relative path prefix (a trailing `/` means the whole
 * subtree) or a glob. A changed file selects a test when it matches any of that test's
 * `@covers` values.
 *
 * A test that takes the screen also declares that, with `@foreground` on its own docblock
 * line, followed by the reason it does from a closed list: `@foreground activation` when
 * activation is the test's subject or its events can only route through the active app
 * (WindowServer delivering to another process, or moving the user's cursor). The
 * `app-test` recipe reads the declaration before it launches
 * anything, so it can tell the developer that a run is about to seize the machine; the
 * reason is what lets a reader audit the screen-takers without opening each file, and
 * `--foreground-check` refuses a bare tag and a word outside the list.
 *
 * The one way a test takes the screen is the `foreground` launch option, which puts the app
 * in the activating event mode. The app-lifecycle verbs do not: in a background launch they
 * move the app's believed activation in-process (`HarnessLifecycle` in the app) and
 * activate nothing, so a file calling one runs in the background like any other.
 *
 * A test that samples motion or a settle declares that with `@motion`. Those files read
 * frame timing, and a frame read under a batch of other apps launching is a reading of the
 * batch: they go red in batches and green alone. The recipe runs them after the batched
 * set, one at a time, so the reading is of the gesture. The per-gesture settle files —
 * named `atNNNN-settle-…` — are the motion files by construction, and `--check` refuses one
 * that does not carry the tag.
 *
 * A test that samples nothing but still cannot share the machine declares `@alone`, and runs
 * in the same one-at-a-time queue. Two shapes earn it: a test that reads state every app
 * instance writes (a `defaults` domain all launches share, where a neighbour's launch
 * overwrites the value mid-read), and one that holds the app to a wall-clock window a batch's
 * load eats. The tag is about the machine, not the motion, so it is not spelled `@motion`.
 *
 * A test that changes something the whole login session shares — selecting a keyboard
 * input source, which changes the keyboard of every app the user is running — declares
 * `@lab`, and runs only in a lab guest (`just lab-app-test`, which sets `TUG_LAB=1`). On the
 * host no derived selection, no `--core` tier and no `--all` sweep ever names one, so a
 * `@covers` match cannot carry it onto the user's machine; in a lab run (`TUG_LAB=1`) the same
 * selection keeps it. Naming one by hand on the host still runs it, and the file itself
 * skips when the flag is absent.
 *
 * Usage:
 *   bun scripts/select-tests.ts                  # derive changed paths from this session's changes
 *   bun scripts/select-tests.ts <path>...        # explicit changed paths
 *   bun scripts/select-tests.ts --print          # print the whole ranking, not just the first MAX_SELECTED
 *   bun scripts/select-tests.ts --check          # lint: @covers present, resolving, and scoped
 *   bun scripts/select-tests.ts --core           # the core tier's file list
 *   bun scripts/select-tests.ts --all            # every file a sweep runs here (no `@lab` file on the host)
 *   bun scripts/select-tests.ts --foreground <f>...   # the @foreground subset of <f>...
 *   bun scripts/select-tests.ts --foreground-check    # lint: @foreground matches behavior
 *   bun scripts/select-tests.ts --queues <f>...       # each of <f>... with the queue it runs in
 *   bun scripts/select-tests.ts --reach [<f>...]      # each test's executed share of what it covers
 *
 * Selected test filenames go to stdout, one per line (feed straight to `just app-test`).
 * Reasons, advisories, and diagnostics go to stderr.
 *
 * ## The cut
 *
 * A derived selection is only useful if it stays small. Past MAX_SELECTED files the run
 * stops being "the tests for my change" and becomes a sweep in disguise — twenty minutes
 * of serialized Tug.app launches nobody asked for. So MAX_SELECTED is a hard limit, and
 * the answer to a selection over it is a ranking, not a refusal: the candidates are
 * ordered by how relevant they are to the change and the first MAX_SELECTED run.
 *
 * The order is the tuple `rank.ts` documents — changed symbols the test reaches, then
 * whether a recorded map ruled it out, then changed files it declares, then its current
 * red streak, then its last duration, then its name. "Reaches" is resolved from the
 * hunks: `changed-symbols.ts` names the functions each hunk falls inside. When the test
 * has a reach map in the results ledger (recorded by an instrumented run), the map
 * decides: a function it hit is reached, and one the map's tree had but did not hit is
 * ruled out. A function the map's tree never had falls back to text — the test reaches it
 * when its text spells the function, a caller of it in the same module, or a test-surface
 * verb that calls either. Every candidate prints on stderr with its rank and reason, the
 * excluded ones below a `cap` divider, so a wrong cut is visible rather than silent.
 *
 * There is deliberately NO flag that raises the limit. A limit with an override is not a
 * limit — the override becomes the habit. Naming files by hand to get past the cut is the
 * same override spelled differently.
 *
 * `--check` enforces the same ceiling ahead of time: no single source path may fan out to
 * more than MAX_SELECTED tests. Today's hub files already exceed it and are recorded in
 * ACCEPTED_FANOUT as known debt, and the lint holds that line: it compares each entry
 * against the same entry in the COMMITTED file and fails when a number went up, so the
 * recorded debt can be paid down but never quietly refinanced. A NEW hub fails the check
 * on the commit that creates it, and a new ACCEPTED_FANOUT key is the deliberate — and
 * visible — way to accept one.
 *
 * ## Families
 *
 * A file too slow for the 20 s file budget is split along its own tests, and its pieces
 * still exercise every source the whole file did. Counting them as separate tests would
 * punish the split twice: the fan-out lint would see one hub path suddenly selected seven
 * times, and the cut would spend seven of its places on one subject. So the pieces of a
 * split declare one family —
 *
 *      * @family at0330-eviction
 *
 * — and every count above is a count of FAMILIES: a file that declares none is a family of
 * its own. The fan-out lint counts the families naming a path, and the cut runs the first
 * MAX_SELECTED families in rank order, each with every member that ranked inside it. A
 * family is a claim about where a file came from, so the lint holds it to its name: every
 * member's file name starts with `<family>-`, and a family has at least two members.
 * Narrowing a piece's `@covers` to dodge the count is the thing this exists to make
 * unnecessary.
 */

import { Glob } from "bun";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { changedSymbols, describeChanged, mentionSet, reachOf, type MapEvidence } from "./changed-symbols";
import { lostOn, rank, reportLine, type Ranked, type RankInput } from "./rank";
import { historyRows } from "./wedge-cap";

const APP_TEST_DIR = resolve(dirname(import.meta.dir));
const REPO_ROOT = resolve(APP_TEST_DIR, "..", "..");

/**
 * The few paths whose breakage a `@covers` line genuinely cannot scope: they run before
 * any test's first assertion, so a mistake there takes the whole corpus down at once
 * rather than failing the tests that named them.
 *
 * The answer is the CORE TIER (`just app-test`, ~20 tests, one per load-bearing
 * surface) — NOT the full corpus. The core tier is what "did I break everything?"
 * actually asks, and it costs a minute rather than twenty.
 *
 * This list is deliberately tiny and stays that way. An ordinary component — even a
 * heavily-used one like the session card, the transcript, or the text editor — does NOT
 * belong here: those are covered by name, they change constantly, and flagging them
 * turned the advisory into noise that fired on every substantial diff. If a component's
 * honest `@covers` fan-out is too wide, that is the selection budget's problem to state,
 * not this list's.
 */
const CORE_TIER_TRIGGERS = [
    "tests/app-test/_harness/",
    "tugapp/Sources/TestHarness/",
    "tugdeck/src/main.tsx",
    "tugdeck/src/entry.ts",
    "tugdeck/index.html",
];

/**
 * The CORE tier: one test per load-bearing surface, not a sweep. Everyday work should run
 * `just app-test-changed` (coverage-derived from your diff) — this list is the broad smoke
 * you reach for when you want a fast read on whether the app still works at all.
 *
 * It lives here rather than in the `justfile` because the `app-test` recipe has to know
 * which files a bare `just app-test` will run BEFORE it takes the machine-wide gate, and
 * the recipe's own file list is not resolved until well after that point.
 */
const CORE_TIER = [
    "harness-smoke/smoke.test.ts", // bridge floor: boot, handshake, close
    "harness-smoke/smoke-native-trusted-click.test.ts", // native CGEvent gesture pipeline (smoke-native split)
    "harness-smoke/smoke-native-type.test.ts",
    "harness-smoke/smoke-native-key-window.test.ts",
    "harness-smoke/smoke-native-session-tap.test.ts",
    "harness-smoke/smoke-native-cmd-a.test.ts",
    "harness-smoke/smoke-native-drag.test.ts",
    "harness-smoke/smoke-native-double-click.test.ts",
    "harness-smoke/smoke-cold-boot.test.ts", // two-process tugbank round-trip
    "at0024-prompt-state-roundtrip-session.test.ts", // prompt state across reload + relaunch
    "at0084-session-lifecycle-coordination.test.ts", // session lifecycle state-to-zone matrix
    "at0145-permission-dialog-keyboard.test.ts", // card-modal dialog keyboard model
    "at0165-activation-first-responder-tab-close.test.ts", // responder-chain accelerators (at0165 split)
    "at0165-activation-first-responder-dialog-round-trip.test.ts",
    "at0165-activation-first-responder-pane-promotion.test.ts",
    "at0165-activation-first-responder-next-tab.test.ts",
    "at0165-activation-first-responder-canvas-root.test.ts",
    "at0191-turns-end-to-end.test.ts", // canonical turns through the transcript
    "body-grounding/row-07-focus.test.ts", // the keyboard follows the key card across bodies
    "at0209-text-card-live-autosave-loop.test.ts", // Text card core loop on real files
    "at0216-shell-exchange.test.ts", // $ shell route end-to-end
    "at0231-sidebar-toggle.test.ts", // sidebar rail toggle + focus + reload
    "at0253-commit-dialog.test.ts", // commit mode open/dismiss
];

/**
 * The most test families a derived selection runs (a file outside any family is its own):
 * the ranked candidates are cut here. Sized to the core tier (~20 files, a few minutes). A
 * hard limit — there is no flag that raises it, because a limit with an override is not a
 * limit.
 */
const MAX_SELECTED = 20;

/**
 * Source paths already fanning out past {@link MAX_SELECTED}, with the count observed when
 * each was recorded. These are real coupling, not sloppy `@covers` — `focus-manager.ts` is
 * genuinely exercised by most focus tests — so the lint accepts them at their CURRENT number
 * and fails if it climbs. Lower a number when the fan-out shrinks; adding an entry should be
 * a deliberate, argued act, not a reflex to make the lint quiet.
 */
const ACCEPTED_FANOUT: Record<string, number> = {
    // The session store's reducer: every live-turn behavior the Session card
    // shows is decided here, so each test that drives a turn end to end names
    // it. Recorded at 21 for `at0912`, the one witness of a message sent
    // during a turn's last command being acted on in view: it seats a real
    // claude behind `TUG_REAL_CLAUDE`, so a derived selection that picks it
    // spends no launch, and nothing narrower than the reducer is what it
    // exercises.
    "tugdeck/src/lib/code-session-store/reducer.ts": 21,

    // The style census reader. Every census file reads its family's computed
    // style through `censusRead`/`expectCensus` and compares it with its
    // recorded baseline, so an edit here changes what every census holds, and
    // each census names it because nothing narrower is what it exercises.
    // Recorded at 21 when the four control-contract censuses (segmented
    // controls, tab strips, the modal input field, the title-bar cluster)
    // joined the seven before them.
    "tests/app-test/_harness/style-census.ts": 21,

    // The navigator. Every surface that can hold the keyboard names it, so it is
    // the one path with structural coupling wide enough to outrun the budget.
    // It was 68 while the suite carried a test per widget for the same ring
    // contract; retiring those clones took it to 26 without giving up a single
    // behavior the engine actually owns.
    //
    // 26 → 29, deliberately, for three suites that pin KBF-mode invariants no
    // other file drives: at0397 (the paint keys on the ROUTE — a granted caret
    // stands the marks down while the mode stays engaged), at0399 (a covered
    // stop leaves the walk; a shade signal carries its name), and at0402 (a
    // live caret owns its caret keys). The first two were graded deletable as
    // pixel cosmetics and restored when that grading was found wrong: they read
    // computed style, but what they assert is an engine rule, and the phase's
    // recorded failure mode is exactly an attribute-green/pixel-dark ring.
    // All three were deleted on 2026-10-16 with the rest of the corpus's
    // focus-engine files (briefs/app-test-corpus-cut-brief.md [B06]), and the
    // module's fan-out is under the budget again.
    "tugdeck/src/components/tugways/focus-manager.ts": 29,

    // The deck's one canvas. Re-keyed rather than raised: this ratchet compares
    // against `git show HEAD`, so an entry edited in place is a refinancing
    // however well argued, and the delete-and-re-add is what puts the decision in
    // the diff instead of hiding it in a changed digit. The key was deleted in the
    // round before this one for exactly that reason.
    //
    // Every arrangement rule the deck has is expressed in this file — the frames'
    // placements, the seam elements, and every custom property the imposer's
    // `calc()`s read — so a test that asserts geometry in pixels has nowhere else
    // to name. The number's history: 20 by luck, 21 (at0456's overflow column),
    // held at 21 across the ⌃⌘-digit handover, 22 (at0594's column-mode cover),
    // 23 (at0622's settle frame record), 24 (at0624's reveal-after-arrival), 25
    // (at0626's rail sash drag), 26 (at0632's jot-row press, which arrived in
    // `f98397bb2` without the number moving and was named rather than absorbed
    // when the next raise found it), 27 (at0640's cut, whose five absences are all
    // claims about the switch layout effect and about nothing narrower), 28
    // (at0643's frame record, whose sampler, gesture origin and `enableKind` gate
    // all live in the switch layout effect here). Each of those was argued when
    // it landed and the arguments are in this file's git history rather than
    // re-copied here.
    //
    // The 29th is at0644, and it pins the memo boundary around `LayerPanes`: a
    // workspace that stays parked across a switch commits ZERO times. The
    // boundary is this file's — the component, the props threaded to it, and the
    // discipline that keeps a switch-varying value (the workspace list, last
    // time) off its prop list all live here, and the counter that reads it is a
    // layout effect inside the same component. `deck-trace.ts`, which at0644
    // also names, carries the kind and the gate but not the boundary; naming only
    // it would leave the one prop list the zero depends on covered by nothing.
    //
    // 29 → 22, paid down when the settle left this file for `settle-engine.ts`:
    // the seven tests whose subject is the settle — its beats, its frame record,
    // its covers, its still crossings, its arrivals and its reveal — name the
    // engine now, and what they still need of the canvas (the arrangement it
    // renders) is pinned by the arrangement tests that stay here.
    //
    // Raised to 23 for at0841 (go back and forward flash the card a step
    // arrives on). The flash is this file's: the go-back/go-forward handlers
    // here take the arrival card id the manager returns and light that card's
    // pane, across a workspace boundary as within one. A test that named only
    // `deck-manager.ts` would leave the ring it waits for covered by nothing.
    //
    // Raised to 24 for at0977 (a swipe on a zoomed deck stays under the
    // fingers). The wheel handler here divides each delta and the hump by the
    // page zoom and reads the hand's speed from each event's own timestamp; no
    // narrower file carries that, so the replay names this one.
    // Raised in place, as `SpikeBodyHandlers` was: the refinance rule reads the
    // key out of `HEAD`, so it trips until this commits.
    "tugdeck/src/components/chrome/deck-canvas.tsx": 24,

    // The body hand-off, both halves. Every card is a body, so every
    // body-grounding row — arrival, departure, focus, menus, workspaces,
    // folds, eviction, dormancy — drives the shell's `body-shell.ts` (it asks
    // for a card's body, tells it its facts, and hears its state) and the
    // host's `BodyViewController.swift` (it makes, places, shows, covers and
    // evicts the view). A row names them because what it asserts is their
    // contract, and no narrower file carries it: they are the one seam every
    // body crosses. Recorded at their counts on 2026-10-21; both were past
    // the budget (22 and 25 families) before the dormancy and eviction rows
    // joined them.
    // Deleted and re-added across two commits at 26 (from 24) on 2026-10-22:
    // the base had reached 25, and row 44's switch hand-over pieces are body
    // rows like the rest.
    // Deleted and re-added across two commits at 27 (from 26) on 2026-11-28:
    // a rail card's ask reaches the deck through the shell's watcher alone,
    // and `at0915` is the one test that drives it.
    "tugdeck/src/lib/body-shell.ts": 27,
    // Deleted and re-added across two commits at 28 (from 27) for the rows
    // whose subject is the host's own reading: a body never shown reports
    // not shown, and an eviction whose snapshot never answers goes on at its
    // deadline. Both assert what this file decides, and nothing narrower
    // carries it.
    // Deleted and re-added again at 30 (from 28) on 2026-10-22: the base had
    // reached 29, and row 44's first-visit piece names it for the hand-over
    // the host plans there.
    // Raised in place to 31 for `at0940`, whose subject is this file's
    // `reloadAllPages`: Reload All Modules reloads every card's body through
    // the scoped-reload path and replaces the spare, and nothing narrower
    // carries it. Raised in place, which trips the refinance rule until it is
    // committed.
    // Deleted and re-added across two commits at 32 (from 31) for `at0981`,
    // whose subject is this file's parked-paint horizon: a page parked by a
    // cut paints until it, then is hidden behind its last frame. The decision
    // lives here, and nothing narrower carries it.
    "tugapp/Sources/BodyViewController.swift": 32,

    // The transcript. Every row kind a session can paint — user, assistant,
    // shell, refs, ghost — renders through this one host, so a test that
    // asserts what a transcript ROW looks like has nowhere narrower to name.
    // It sat at exactly 20 until at0507 arrived pinning the quiet-row branch
    // of `ShellTurnCell` (an arc-note row renders as one sentence, not as an
    // exchange entry) — that branch lives here, so the declaration is honest
    // and the alternative was leaving the new row shape covered by nothing.
    // Recorded at 22 when at0821 (share turns rendered to the PDF page)
    // arrived: `SessionShareTranscript`, the share page's own transcript,
    // lives in this file and renders shell and refs rows through its cells,
    // so the share render has nowhere narrower to name either.
    "tugdeck/src/components/tugways/cards/session-card-transcript.tsx": 22,

    // The composer. It is the single field every route types into — the plain
    // prompt, the `$` shell route, the `/` command route, commit mode and the
    // landing draft — so a test that drives the app the way a user does has to
    // reach through this file to say anything at all. The fan-out is the price
    // of one entry point rather than five, and splitting it per route to quiet
    // the lint would trade a real design for a smaller number.
    //
    // Recorded at 21 when at0497 (the landing stream's scroll: the wave stays
    // in view while the scribe writes) and at0496 (a join press leaves the
    // Changes shade) arrived. Both drive the shipping composer through real
    // control frames, so neither could name a narrower module honestly.
    "tugdeck/src/components/tugways/cards/prompt-entry.tsx": 21,

    // The deck itself. Every card the deck can stand — free, slotted, or on a
    // rail — is created, activated, closed and persisted through this one
    // manager, so an app-test that asserts what the deck DID has nowhere
    // narrower to name. It sat at exactly 20 for a long time, which was the
    // budget holding by luck rather than by design.
    //
    // Recorded at 21 when at0506 (the factory rail: a fresh install's first
    // card stands all four sidebar cards, Cards frontmost) arrived. The rail's
    // plan is a pure function a unit test already covers; what the app-test
    // pins is the commit — four panes appended in one state change, in the
    // z-order that settles which member a stack draws — and that lives here.
    //
    // Re-recorded at 22, deleted and re-added rather than raised in place,
    // for at0624 (a file opened outside the band travels on its own curve).
    // The reveal it pins is `_revealAfterArrival` → `onceCardDidArrive` →
    // `revealCard`, all three of which live in this manager; the second beat
    // exists BECAUSE the manager stands it off the arrival's own end, and a
    // test that named only the door it came through would leave that rule
    // covered by nothing.
    //
    // Raised to 23 for at0681 (the deck's content width lands on its preset).
    // `setContentWidth` builds every content pane's width inline and re-solves
    // the rails in the same commit, and both halves are this manager's; a test
    // that named only the imposer's clamp would leave the landing covered by
    // nothing.
    //
    // Raised to 24 for at0846 (a workspace switch's arrival card is held
    // provisionally). `activateSpace` marks its landing as an arrival through
    // `_noteLanding(..., true)`, and that mark is what lets the reader's next
    // chosen card replace it on the trail; both are this manager's, and a test
    // that named only `focus-trail.ts` would leave the marking covered by
    // nothing.
    "tugdeck/src/deck-manager.ts": 24,

    // The Session card. Every session surface the app has — picker, transcript
    // host, composer wiring, the card's own close policy — hangs off this one
    // module, so a test that drives a session names it or names nothing. It sat
    // at exactly 20, which was the budget holding by luck rather than by design.
    //
    // Recorded at 21 when at0522 (an empty Session card waives its close
    // confirm) arrived. The pane asks a live waiver at close time and this file
    // is what answers — "has this card ever attached, and has it ever been sent
    // a message" is knowledge only the session card holds — so naming a
    // narrower module would be a fiction.
    "tugdeck/src/components/tugways/cards/session-card.tsx": 21,

    // The pane frame. Every card in the deck is drawn inside one, and every
    // structural fact the deck has about a pane — its chrome tier, its rail
    // role, its slot membership, its bullseye posture — is stamped on that
    // frame as an attribute, so a test that reads ANY of them by selector
    // names this module. It sat at exactly 20, which is the budget holding by
    // luck rather than by design.
    //
    // Recorded at 21 when at0551 (the folded Session card's form) arrived.
    // The folded form is one more attribute on the frame and a chrome tier
    // derived from it, both written here; the CSS files that turn the
    // attribute into a form are named beside it, but the stamp itself has no
    // narrower home to name.
    "tugdeck/src/components/chrome/tug-pane.tsx": 21,

    // The list. Every keyboard-navigable list the app stands — the Jots rail
    // card, the Cards card, the pickers, the rail filter — is one instance of
    // this module, and the behaviors a test can actually see (the cursor, the
    // ring, selection on pointerdown, activation on double-click, windowing)
    // are all expressed here rather than in any consumer. It sat at exactly
    // 20, which is the budget holding by luck rather than by design.
    //
    // Recorded at 21 when at0632 (a press on a jot row holds the card's
    // scroll) arrived. What that test pins is the list's OWN pointerdown
    // re-place — the one call that promotes the container to the keyboard key
    // view — and the suppression it now carries. The Jots card it drives is
    // named beside it, but the card is the fixture; the handler the assertion
    // is about lives nowhere but here, and naming only the card would leave
    // the press covered by nothing.
    //
    // Deleted at 21 and re-added at 22 when at0708 (the column pin at the
    // set-up) arrived, which is what the ratchet asks of a widening. What
    // that test pins is the transcript's bottom pin across a split and a
    // stack, and the door that pays it at a shrink's land —
    // `onStillCrossingClosed` — is this module's and nobody else's; the
    // settle engine and the crossing module that open the other two doors
    // are named beside it.
    "tugdeck/src/components/tugways/tug-list-view.tsx": 22,

    // The menu bar's validator and every item's action. The 21st is the
    // grounding bar's row 6 (`body-grounding/row-06-menus`), whose subject is
    // this file's `validateMenuItem` with a body web view as the responder —
    // the registry tier, the live Undo/Redo pair read off the first
    // responder's undo manager, and the `sendControl` each action ends in.
    // No narrower path carries that: the item's action and its validation are
    // both here, and a test of "every menu item performs with a body first
    // responder" has nothing else to name.
    // Raised in place to 22 for `at0940`, whose subject is this file's
    // `reloadAllModules` and the validation of the Maker item that performs
    // it; raised in place on the same terms as the body hand-off's entry.
    // Raised in place to 23 for `at0941`, whose moved-source-tree case pins
    // `loadPreferences` dropping a saved tree path that no longer exists
    // (issue #178): the check lives in this file and nowhere narrower. Raised
    // in place, which trips the refinance rule until it is committed.
    "tugapp/Sources/AppDelegate.swift": 23,

    // The Cycles & Arcs card. Every surface it draws — its cycles, its loose
    // rows, its Shelved, Completed and Dropped folds, and now its card-wide
    // `⋯` menu — is rendered and wired here, so each test of one names it.
    // The 21st is at0929, the one witness of the card's menu: the responder
    // that answers its rows' enablement and titles, and the fold, map and
    // section state the card holds so one press reaches every cycle, live in
    // `useArcsCommands` and `ArcsBody` here and nowhere narrower.
    // The 22nd is at0913, whose second test presses the sidebar's Start:
    // what Start does there, opening a new Session card with the arc command
    // seeded and unsent, is the `start` callback in `ArcsCycles` here, and
    // nowhere narrower. Raised in place, which trips the refinance rule until
    // it is committed.
    "tugdeck/src/components/arcs/arcs-card.tsx": 22,
};

/**
 * Subtree `@covers` declarations, with how many SOURCE files each claimed when it was
 * recorded. A subtree form — `@covers tugdeck/src/lib/annotator/` — makes every sibling
 * module equal, which is how a change to one verdict key selected a slash-command test.
 *
 * It is not banned: `@covers tugdeck/src/components/jots/` is honest for a card, where the
 * card genuinely is the unit. But it is DEBT, and it gets the same rule the fan-out numbers
 * get — a recorded width may fall, never climb, and a subtree pattern that is not recorded
 * here fails the check on the commit that introduces it. Adding a key is the deliberate and
 * visible way to accept one; a directory quietly growing under an existing declaration is
 * the thing this catches, because that growth widens what a test claims to cover without
 * anybody writing a line.
 *
 * Lower a number when the subtree shrinks. `just app-test-covers-check` prints each
 * pattern's current width when it refuses, so the numbers never have to be guessed.
 */
const ACCEPTED_SUBTREES: Record<string, number> = {
    // Nothing under `tests/app-test/` is a source, so this claims no files at all; the
    // harness's blast radius is CORE_TIER_TRIGGERS' business, not a declaration's.
    "tests/app-test/_harness/": 0,
    // The host side of the harness: its socket, its verbs and their bridge.
    // A test naming it is naming the transport every verb rides, which is one
    // unit whichever file a verb lives in.
    //
    // 9 → 10 for `SpikeBodyHandlers.swift`, the `spikeBody` verb that puts a
    // child web view beneath the deck. It is a verb like the others in the
    // directory, reached through the same connection and dispatch. Raised in
    // place, as `internal/` below was: the delete-then-re-add needs two commits
    // for a key already in `HEAD`. The argument is written here.
    //
    // 10 → 11 for `BeepTripwire.swift`, the test-mode beep tripwire behind the
    // `beepReport` verb: a verb's host half like the rest, on the same
    // connection. Deleted and re-added across two commits.
    // 11 → 12 for `LabInputSource.swift`, the host half of the keyboard-layout
    // verbs (`inputSources`, `selectInputSource`): a verb's host half like the
    // rest, dispatched on the same connection. Raised in place, as `SpikeBodyHandlers`
    // was: the refinance rule reads the key out of `HEAD`, so it trips until this
    // commits. The argument is written here.
    // 12 → 14 for `SubjectDoor.swift` and `SubjectDoorConnection.swift`, the
    // subject door: a second vocabulary on the same harness socket, chosen by a
    // connection's first request and built over the same handlers as the test
    // verbs. It is the same transport, so the subtree is still one unit. Raised
    // in place; the argument is written here.
    "tugapp/Sources/TestHarness/": 14,

    // The bridge. A single binary with no interior a test could name instead.
    //
    // 85 → 92 for the session split (`eb2dc9c71`), which carved `session.ts`
    // into `active-turn.ts`, `claude-process.ts`, `event-mapping.ts`,
    // `journal.ts`, `replay-runner.ts`, `rewind.ts`, `spawn-config.ts` and
    // `timer-set.ts`. Nothing joined the bridge that was not already in it;
    // the same code now sits in more files, and the tests naming this subtree
    // drive turns, replay and respawn end to end through all of them. Raised
    // in place, which trips the refinance rule until it is committed, for the
    // reason the `tug-text-editor/` entry below gives.
    //
    // 92 → 42 when `isSource` stopped counting `tugcode/probes/`: the
    // slash-parity captures (`66946039a`) had pushed it to 104 without a line
    // of the bridge changing. Debt paid down, not refinanced.
    //
    // 42 → 43 for `activity-accumulator.ts` (`22056d686`), the per-channel
    // counters moved off `active-turn.ts` into one the session owns. The same
    // code in one more file; the bridge is still one unit to the tests that
    // name it.
    //
    // 43 → 44 for `teardown.ts` (`ad3afbf25`), the one teardown every kill of
    // the claude child goes through, gathered out of `session.ts` and
    // `main.ts`. The bridge's own lifecycle in one more file; still one unit.
    //
    // 44 → 45 for `engine.ts`, the interface `main.ts` routes every inbound
    // verb through, which `SessionManager` and the stub replay engine both
    // implement. It declares what the bridge already did; the tests naming
    // this subtree drive the same turns through it, so it is still one unit.
    //
    // 45 → 51 for `codex/` (`client.ts`, `engine.ts`, `home.ts`,
    // `journal-writer.ts`, `mapping.ts`, `modes.ts`), the second engine behind
    // that same interface. `main.ts` imports it at load and picks the engine per
    // spawn, so a broken module there fails every session the bridge starts,
    // Claude's included: the binary is still the unit. Raised in place; the
    // argument is written here.
    //
    // 51 → 52 for `handover.ts`, the Claude engine's half of an engine
    // switch: the turns a session carries in from Codex, riding the next
    // message. It is the bridge's own turn path in one more file, so the
    // binary is still the unit.
    //
    // 52 → 53 for `codex/protocol.ts`, the types of the Codex methods and
    // notifications the engine speaks. It holds no behaviour of its own: the
    // modules already counted here read their wire shapes from it, so the
    // binary is still the unit. Raised in place; the argument is written here.
    //
    // 53 → 54 for `codex/key-models.ts`, which asks OpenAI which models an API
    // key can call so the engine lists only those. The launch path is its one
    // caller, so the binary is still the unit. Raised in place.
    //
    // 54 → 56 for `codex/skills.ts`, which starts Tug's skills on Codex, and
    // `codex/access.ts`, which decides which of Codex's approval requests Tug
    // answers itself. The engine is what calls both, and both have unit tests
    // of their own, so the binary is still the unit. Raised in place.
    //
    // 56 → 57 for `codex/windows.ts`, which reads the size of a Codex model's
    // window from the installed Codex. The engine is its one caller and it has
    // unit tests of its own, so the binary is still the unit. Raised in place.
    //
    // 57 → 63 for the judge of Auto on Codex: `codex/auto-rules.md` and its
    // loader `codex/auto-rules.ts`, `codex/judge.ts`, `codex/hook-door.ts`,
    // `codex/record.ts`, and `text-modules.d.ts`, which types the loader's
    // import. The Codex engine is what reaches them, they have unit tests of
    // their own, and `just codex-auto-check` runs them in a real session, so
    // the binary is still the unit. Raised in place.
    //
    // 63 → 65 for `replay-batcher.ts`, which packs a replay's events into
    // batches limited by count and bytes, and `fit-event.ts`, which shortens
    // one event too large for the wire. Every line the bridge writes passes
    // through them and both have unit tests of their own, so the binary is
    // still the unit. Raised in place.
    "tugcode/": 65,

    // Cards and editors, where the directory genuinely IS the unit — the card is what the
    // test drives, and naming one module inside it would be the narrower fiction.
    "tugdeck/src/components/cards/cards-store/": 3,
    // `tugdeck/src/components/jots/` was here at 4 and is gone: the directory
    // grew to 5 with `jot-row-menu.tsx`, and the one declaration claiming it —
    // `at0247`'s, since deleted — was narrowed to the three modules that test drove
    // rather than refinanced upward. Debt paid down, which is the remedy this
    // ratchet asks for first.
    "tugdeck/src/components/tugways/hooks/": 11,
    // Raised from 36 by `tug-popup-menu-activation.ts`, the popup menu's
    // pick-versus-blink sequencing, split out of `tug-popup-menu.tsx` so it
    // could be unit-tested with no DOM. It is that menu's own code, so a test
    // that drives the menu still drives it.
    // Raised in place, which trips the refinance rule for the reason the
    // `tug-text-editor/` entry below gives: the delete-then-re-add needs two
    // commits for a key already in `HEAD`. The argument is written here.
    // Raised from 37 by `list-view-height-persist.ts`, the list view's
    // persisted-height payload: capture, seed and coercion, split out of
    // `tug-list-view.tsx` as pure helpers so they could be unit-tested with
    // no DOM. It is the list view's own code, so a test that drives the list
    // drives it; raised in place on the same terms.
    // Raised from 38 by `list-view-keyed-ledger.ts`, the key-keyed height
    // ledger the Overview column windows on, beside `HeightIndex`: it is the
    // list view's window math held by row key, so a test that drives either
    // windowed surface drives it; raised in place on the same terms.
    // Re-added at 40 (deleted at 39 in `d51ef224b`) for
    // `list-view-reveal-drift.ts`: the range reveal's judgement of whether the
    // scroller moved under it, a pure helper split out of `tug-list-view.tsx`,
    // so a test that drives a reveal drives it ([B08b] of
    // `briefs/app-test-corpus-cut-brief.md`).
    // 40 → 31: the list view's nine window, height and helper modules left
    // for `tug-list-view/`, below.
    "tugdeck/src/components/tugways/internal/": 31,
    // The list view, split into parts beside its entry `tug-list-view.tsx`.
    // It is one component in several files: every part is the list's own
    // code, reached only through the entry, so a test that drives the list
    // drives all of them, which is the argument `tug-text-editor/` and
    // `tug-text-card-editor/` are accepted on. Every test that names the
    // entry names this directory too, so moving code between them never
    // changes a selection. It holds the module-level parts (types, constants,
    // helpers, the row wrapper, the probe registry and the attribute-write
    // queue), the nine pure window, height and drawing helpers, and the ten
    // body parts the render function calls in place.
    // 25 → 27: `list-view-scroll-thumb.ts` and `use-scroll-thumb.ts`, the
    // list's own scrollbar thumb, are two more of its parts, mounted by the
    // entry for every list, so a test that drives the list drives them.
    "tugdeck/src/components/tugways/tug-list-view/": 27,
    // Raised from 5 by `empty-line-selection.ts`, the File card editor's
    // blank-line selection paint: a CM6 extension the editor installs, so the
    // text-card tests that drive the editor drive it too. Raised in place, on
    // the same terms as `internal/` above.
    // Re-added at 7 (deleted at 6 in `d51ef224b`) for
    // `find-reveal.ts`: the Text card find's rule for how far to scroll a
    // match into view, a pure helper split out of the editor, so a test that
    // drives the editor's find drives it ([B08b]).
    "tugdeck/src/components/tugways/tug-text-card-editor/": 7,
    // Re-added at 32 rather than raised from 31, which is what the ratchet
    // below asks for. Two modules have joined this directory since the
    // figure was last argued: `session-dot-layer.tsx`, the layer that seats a
    // session chip's live phase dot over the well its bake leaves unpainted,
    // and `smart-insert.ts`, the one padding decision every insert door in
    // this editor asks before it writes a run. The subtree is still one unit
    // because what either one answers for is only observable through the
    // editing surface: the dot stays registered while typing moves the chip
    // and leaves when the chip is deleted; a dropped chip either lands welded
    // to the word beside it or does not. Neither is assertable against the
    // module alone — the tests that make those claims drive the whole editor,
    // which is what the declaration already says.
    //
    // 33 rather than 32, for `dictation-span.ts` — the region a live dictation
    // session owns and the dimmed provisional tail inside it. It belongs to this
    // unit on the same reading the two above did: what the module answers for is
    // where dictated text lands relative to a draft the user is also editing,
    // whether the unsettled part is visibly unsettled, and whether that part is
    // dropped rather than kept when the session closes — none of it observable
    // except through the editing surface. Its own pure logic is pinned off the
    // editor entirely, in
    // `tugdeck/src/components/tugways/__tests__/dictation-span.test.ts`.
    //
    // This raise trips the refinance rule, which asks for a delete-then-re-add
    // so the decision lands in the diff. No single commit can do that for a key
    // that is already committed — the rule reads the key out of `HEAD`, so the
    // delete and the re-add are two commits, and the first of them leaves this
    // lint red on an unrecorded subtree. The argument is written here instead,
    // which is what the rule is actually for.
    //
    // 44 rather than 33, for the editor's split by concern: `compartments.ts`,
    // `extensions.ts`, `types.ts`, `completion-overlay.tsx` and the seven
    // `use-*.ts` hooks the component body became. Nothing joined the editor
    // that was not already in it; the same code moved verbatim out of
    // `tug-text-editor.tsx` into this directory, and the tests naming the
    // subtree drive the whole editor through every one of them. Raised in
    // place on the same terms as the raise above.
    //
    // 44 → 22: the CodeMirror kit every editor shares left for
    // `editor-kit/`, which no test claims as a subtree. A test that drives a
    // kit module names it, as `at0229` and `at0269` name
    // `editor-kit/markdown-text-styling.ts`.
    "tugdeck/src/components/tugways/tug-text-editor/": 22,

    // The annotator. This is the declaration [F06] was written about: a change to one
    // verdict key selected a slash-command test, because every sibling module here is equal
    // to every other. It is the first entry to pay down if per-symbol `@covers` is ever
    // built, and this number is what will say whether it still needs to be.
    //
    // Re-added at 21 rather than raised from 20, which is what the ratchet
    // asks for. The module that joined is `written-paths.ts`, the reading
    // that turns a `Write` result or a `TUG-FILE-RECEIPT` into the paths a
    // tool call put on disk, which the resolver then holds as confirmed. It
    // is one unit with the rest of this directory for the reason the whole
    // entry exists: what it answers for is only observable through an
    // annotation — whether the link over a path the same turn wrote is live,
    // and whether the Run rows over a hand-off line naming it are dimmed.
    // Both of the tests declaring this subtree, `at0225` over the
    // slash-command menu and `at0307` over transcript path links, assert
    // exactly that, so the declaration already names its true subject.
    //
    // Raised to 24 for three modules that are one unit with the rest for the
    // same reason: `detect-arc-ref.ts` and `arc-resolution.ts`, which make an
    // `arc:<name>` in prose a mark the arc log confirms, and `chart-refs.ts`,
    // which resolves a chart's refs through the same resolvers and stamps the
    // same annotation contract. Each is observable only as an annotation on
    // ink: whether a run or an atom is a live link. Raised in place, which
    // trips the refinance rule until it is committed.
    //
    // Raised to 25 for `entity-key.ts`, which arrived with `chart-refs.ts` and
    // was not counted then: it is the one key under which a prose mark and a
    // chart mark name the same file, commit or session, read only from the
    // payload the resolvers stamp, and what it decides is observable only as
    // two annotations lighting together.
    "tugdeck/src/lib/annotator/": 25,

    // Raised from 30 for `hooks/use-session-fields.ts`, which is not new
    // reach: it is the store's own field selector, the one door every session
    // subscriber now reads the snapshot through, so a test declaring this
    // subtree already exercises it on every render it asserts over. Raised in
    // place, which trips the refinance rule until it is committed, as the
    // bridge's entry above was.
    //
    // Raised from 31 for `session-engine.ts`, which is not new reach either:
    // it is the half of the store that reduces, split out so it can run in
    // the ingest Worker, and every frame a test declaring this subtree drives
    // is reduced there. Raised in place, on the same terms.
    //
    // Raised from 32 for `render-tracker.ts`, the render-tracking state
    // machine split out of `session-engine.ts` so it has unit tests of its
    // own: the engine calls it on every dispatch, so it is the same reach.
    // Raised in place, on the same terms.
    //
    // Raised from 33 for `catch-up-log.ts` and `turn-reconcile.ts`, which are
    // the same reach again: the first is the one log line every catch-up
    // writes when it ends, the second the rule the reducer runs at every
    // catch-up's close, latch reading and reconnect. Both run on frames a test
    // declaring this subtree already drives. Deleted and re-added across two
    // commits, as the ratchet asks.
    //
    // Raised from 35 for `retry-offer.ts`, the offer to send a turn again after
    // a renewed sign-in: `send()` clears it on every turn a test declaring this
    // subtree drives, so it is the same reach. Raised in place.
    //
    // Raised from 36 for `hooks/use-command-description.ts`, the one-key read
    // of the line written for a Bash call: every Bash block a test declaring
    // this subtree draws subscribes through it, so it is the same reach.
    // Raised in place.
    "tugdeck/src/lib/code-session-store/": 37,

    // Raised from 19 for `streaming-flush.ts`, which is not new reach: it is
    // the streaming block's frame coalescer, lifted out of
    // `tug-markdown-block.tsx` when its reconcile learned to wait for the
    // motion gate, and `at0225` — this subtree's one declarer — already names
    // that component. The declaration keeps exactly the reach it had over
    // that code before the split. Raised in place, as `internal/` above was:
    // the delete-then-re-add needs two commits for a key already in `HEAD`.
    // Raised again, to 22, for two files of the same pipeline:
    // `rendered-record.ts`, the streaming block's display rule for tugcast's
    // renders, which every reconcile asks before it parses, and
    // `sanitize-allowlist.json`, the sanitizer's allow-list lifted out of
    // `dompurify-instance.ts` as data so tugcast reads the same file. Each is
    // code the subtree's declarers already drove before it moved.
    // Re-keyed at 24 for two files of the chart fence, which is the same
    // pipeline: `block-transformers/tugchart.ts`, the transformer that runs in
    // `applyBlockTransformers` beside `math.ts`, and
    // `enhance-chart.ts`, the enhancer in the post-`innerHTML` pass that
    // `render-incremental.ts` runs over every block beside `enhance-math.ts`.
    // `at0225` names `tug-markdown-block.tsx`, whose every reconcile runs both
    // passes, so the declaration's reach is unchanged. Mermaid's transformer
    // and enhancer have since left the subtree, so it holds 22 files under a
    // ceiling of 24.
    // Re-keyed at 26 for the `tugarcs` fence's frame,
    // `enhance-arc-statement.ts` and its sheet, which `enhanceFencedCode`
    // builds in the same post-`innerHTML` pass as the run offer's frame. The
    // declarers drive that pass already, so the reach is unchanged.
    // Raised in place to 29 for the `tugprompt` fence: its frame,
    // `enhance-prompt-offer.ts` and its sheet, which `enhanceFencedCode`
    // builds in the same pass beside the run offer's and the arc statement's,
    // and `block-transformers/tugprompt.ts`, which runs in
    // `applyBlockTransformers` beside `math.ts` and `tugchart.ts`. Every
    // reconcile `at0225` drives runs both passes, so the reach is unchanged.
    // Raised in place, which trips the refinance rule until it is committed.
    "tugdeck/src/lib/markdown/": 29,

    // `tugdeck/styles/themes/` was here at 7 and is gone: the directory grew to
    // ten themes, and its one declaration — `at0109`'s, since deleted — booted under the base
    // theme and never switched, so it was narrowed to `ironclad.css` rather than
    // refinanced upward.

    "tugrust/crates/tugbank-core/": 10,
    "tugrust/crates/tugbank/": 3,

    "tugrust/crates/tugchanges-core/": 12,
    "tugrust/crates/tuggram/": 13,
};

interface TestCoverage {
    file: string;
    covers: string[];
    /** Declared by `@foreground`: this file takes the screen for its duration. */
    foreground: boolean;
    /**
     * The reason after `@foreground`, trimmed — `activation`, a word outside the list,
     * or `""` for a bare tag. `null` when the file carries no tag.
     */
    foregroundReason: string | null;
    /** Declared by `@visible`: this file needs a rendering viewport, and launches `visible: true`. */
    visible: boolean;
    /** Declared by `@motion` (samples motion or a settle) or `@alone` (cannot share the machine): runs alone. */
    motion: boolean;
    /** Passes a possibly-true `foreground` launch option at some launch site. */
    foregroundOption: boolean;
    /** Passes a possibly-true `visible` launch option at some launch site. */
    visibleOption: boolean;
    /** Declared by `@lab`: changes session-global state, so it runs only in a lab guest. */
    lab: boolean;
    /** Declared by `@family`: the split this file is one piece of, or null. */
    family: string | null;
}

/** Repo-relative paths of every app-test file, in run order (smoke first). */
function testFiles(): string[] {
    const bare = readdirSync(APP_TEST_DIR)
        .filter((n) => n.endsWith(".test.ts"))
        .sort();
    const smoke = readdirSync(join(APP_TEST_DIR, "harness-smoke"))
        .filter((n) => n.endsWith(".test.ts"))
        .sort()
        .map((n) => `harness-smoke/${n}`);
    // The body grounding bar (`body-grounding/README.md`): one file per row,
    // each on the app's own event path. Walked here so `@covers`,
    // `app-test-changed` and the covers check reach them like any other file.
    const grounding = readdirSync(join(APP_TEST_DIR, "body-grounding"))
        .filter((n) => n.endsWith(".test.ts"))
        .sort()
        .map((n) => `body-grounding/${n}`);
    return [...smoke, ...bare, ...grounding];
}

const COVERS_LINE = /^\s*\*?\s*@covers\s+(\S+)/;
const FOREGROUND_LINE = /^\s*\*?\s*@foreground\b(.*)$/;
const VISIBLE_LINE = /^\s*\*?\s*@visible\b/;
const MOTION_LINE = /^\s*\*?\s*@motion\b/;
const ALONE_LINE = /^\s*\*?\s*@alone\b/;
const LAB_LINE = /^\s*\*?\s*@lab\b/;
const FAMILY_LINE = /^\s*\*?\s*@family\s+(\S+)/;

/**
 * The launch option the `@foreground` tag declares. Matched anywhere in the file body.
 *
 * Anything that is not literally `false` counts. A launch site may compute the flag
 * (`foreground: SOAK_SECS === 0`), and a static read cannot know which way it lands — so
 * the safe reading is "this file might take the screen, declare it." Only an explicit
 * `foreground: false` is exempt, because that one says what it means.
 */
const FOREGROUND_OPTION = /\bforeground:\s*(?!false\b)\S/;

/**
 * The launch option the `@visible` tag declares, read the same way — anything not literally
 * `false` counts — but only inside a `launchTugApp({ … })` call, because `visible:` is also
 * the name of a field on the body snapshots and deck states tests read all the time.
 */
const LAUNCH_CALL = /launchTugApp\(\{[\s\S]*?\}\)/g;
const VISIBLE_OPTION = /\bvisible:\s*(?!false\b)\S/;

function passesVisibleOption(text: string): boolean {
    for (const call of text.match(LAUNCH_CALL) ?? []) {
        if (VISIBLE_OPTION.test(call)) return true;
    }
    return false;
}

/**
 * The reasons a `@foreground` tag may carry. `activation`: the test's events can only route
 * through the really active app — keys WindowServer delivers to another process, such as the
 * host's remote open panel, or a drag that moves the user's cursor. Nothing else earns the
 * screen — not a chord, a menu, focus or the app's lifecycle (pid mode's real key window and
 * in-process lifecycle carry those), not a viewport (that is the visible tier) — so the list
 * is closed and a word outside it is refused.
 */
const FOREGROUND_REASONS: ReadonlySet<string> = new Set(["activation"]);

function readCoverage(file: string): TestCoverage {
    const text = readFileSync(join(APP_TEST_DIR, file), "utf8");
    const covers: string[] = [];
    let foreground = false;
    let foregroundReason: string | null = null;
    let visible = false;
    let motion = false;
    let lab = false;
    let family: string | null = null;
    for (const line of text.split("\n")) {
        const m = COVERS_LINE.exec(line);
        if (m) covers.push(m[1]);
        const fg = FOREGROUND_LINE.exec(line);
        if (fg) {
            foreground = true;
            foregroundReason = fg[1].trim();
        }
        if (VISIBLE_LINE.test(line)) visible = true;
        if (MOTION_LINE.test(line) || ALONE_LINE.test(line)) motion = true;
        if (LAB_LINE.test(line)) lab = true;
        const f = FAMILY_LINE.exec(line);
        if (f) family = f[1];
        // Declarations live in the header docblock; stop at the first import.
        if (/^import\s/.test(line)) break;
    }
    return {
        file,
        covers,
        foreground,
        foregroundReason,
        visible,
        motion,
        foregroundOption: FOREGROUND_OPTION.test(text),
        visibleOption: passesVisibleOption(text),
        lab,
        family,
    };
}

/** Whether a file takes the screen: it passes a possibly-true `foreground` launch option. */
function takesScreen(c: TestCoverage): boolean {
    return c.foregroundOption;
}

/** A `@covers` value matches a changed path by subtree prefix or by glob. */
function matches(pattern: string, path: string): boolean {
    if (pattern.endsWith("/")) return path === pattern.slice(0, -1) || path.startsWith(pattern);
    if (!/[*?[\]{}]/.test(pattern)) return path === pattern || path.startsWith(`${pattern}/`);
    if (new Glob(pattern).match(path)) return true;
    // `dir/**` should also match `dir` itself and its direct children.
    if (pattern.endsWith("/**")) {
        const base = pattern.slice(0, -3);
        return path === base || path.startsWith(`${base}/`);
    }
    return false;
}

/**
 * Whether a changed path is a SOURCE — something the app runs, whose edit could have
 * changed what a test observes. Only a source resolves through anybody's `@covers`.
 *
 * Five kinds of path are not, and each is excluded for its own reason:
 *
 *   - `__tests__` subtrees and `*.test.ts` files — a `bun:test` unit file is not something
 *     the app runs, so editing one cannot change app behaviour. They were selecting
 *     app-tests only by sitting inside a subtree somebody declared with a trailing `/`.
 *   - Anything under `tests/app-test/` — an app-test you edited still runs; it is NAMED,
 *     not selected (see `namedTests`). Resolving one through a sibling's `@covers` is the
 *     same mistake one level over.
 *   - `tugdeck/src/test-surface.ts` — the harness's own surface, and nobody changes it
 *     speculatively: an accessor is added BECAUSE a test being written needs it, and that
 *     test is in the same diff and names itself. So the launches it provokes buy nothing
 *     that naming the test would not have bought. The residual risk is real and stated:
 *     changing an EXISTING accessor's semantics could break a caller now not selected.
 *     `tsc` catches the shape, and such a change is deliberate work on the harness, where
 *     naming the affected test is the natural gesture.
 *   - `tugcode/probes/` — research scripts and the captures they wrote, run by hand
 *     against `claude` to settle a question about its wire. None is bundled into the
 *     bridge binary, so editing one cannot change what a test observes. Counted as
 *     sources they had widened the `tugcode/` subtree by every capture checked in.
 *
 * This is the SELECTION side only. CORE_TIER_TRIGGERS still reads the whole changed list,
 * so a `tests/app-test/_harness/` edit still raises CORE TIER ADVISED — that advisory
 * exists precisely for the paths no `@covers` line can scope.
 */
function isSource(path: string): boolean {
    if (path.includes("/__tests__/") || path.startsWith("__tests__/")) return false;
    if (path.endsWith(".test.ts")) return false;
    if (matches("tests/app-test/", path)) return false;
    if (path === "tugdeck/src/test-surface.ts") return false;
    if (path.startsWith("tugcode/probes/")) return false;
    return true;
}

/**
 * The `tugtool` this checkout built, resolved by absolute path from `REPO_ROOT`.
 *
 * Never by bare name: `~/.local/bin/tugtool` symlinks into the main checkout, so a
 * `PATH` lookup from a worktree silently answers about a different tree — which is
 * exactly the mis-scoping this whole path exists to end.
 */
function tugtoolPath(): string | null {
    for (const profile of ["debug", "release"]) {
        const p = join(REPO_ROOT, "tugrust", "target", profile, "tugtool");
        if (existsSync(p)) return p;
    }
    return null;
}

/** What the results ledger says about one candidate, as the ranker reads it. */
interface LedgerAnswer {
    word: string;
    recentRed: number;
    lastSecs: number | null;
}

/**
 * Recent red and last seconds per file, from one `tugtool apptest history` call.
 *
 * Telemetry, never a gate: no binary, a non-zero exit, or JSON without a `files` array
 * each print one stderr line and return an empty map, and the ranker reads every file as
 * `ledger unavailable` — those two axes unknown, the rest unchanged.
 */
function ledgerHistory(files: string[]): Map<string, LedgerAnswer> {
    const answers = new Map<string, LedgerAnswer>();
    const unavailable = (why: string) => {
        process.stderr.write(`[select-tests] ledger unavailable (${why}) — ranking without recent red or seconds\n`);
        return answers;
    };
    const bin = tugtoolPath();
    if (bin === null) return unavailable("no built tugtool under tugrust/target");
    const proc = Bun.spawnSync([bin, "apptest", "history", "--root", REPO_ROOT, "--json", ...files], {
        cwd: REPO_ROOT,
        stdout: "pipe",
        stderr: "pipe",
    });
    if (proc.exitCode !== 0) return unavailable(`apptest history exited ${proc.exitCode}`);
    let parsed: unknown;
    try {
        parsed = JSON.parse(proc.stdout.toString());
    } catch {
        return unavailable("unreadable JSON");
    }
    const rows = historyRows(parsed);
    if (rows === null) return unavailable("unreadable JSON");
    for (const row of rows as { file?: string; answer?: string; count?: number; lastSecs?: number }[]) {
        if (typeof row.file !== "string") continue;
        const red = row.answer === "red-streak" ? (row.count ?? 1) : 0;
        answers.set(row.file, {
            word: red > 0 ? `red-streak (${red})` : row.answer === "last-green" ? "last green" : "no history",
            recentRed: red,
            lastSecs: typeof row.lastSecs === "number" ? row.lastSecs : null,
        });
    }
    return answers;
}

/** A test's recorded reach map, as `tugtool apptest reach show` prints it. */
interface RecordedMap {
    headSha: string;
    map: MapEvidence["map"];
}

/**
 * The recorded reach map per file, from one `tugtool apptest reach show` call.
 *
 * Telemetry, like the history: any failure prints one stderr line and returns an empty
 * map, and every candidate is ranked on its text alone — exactly as if no map had ever
 * been recorded.
 */
function recordedMaps(files: string[]): Map<string, RecordedMap> {
    const maps = new Map<string, RecordedMap>();
    const unavailable = (why: string) => {
        process.stderr.write(`[select-tests] reach maps unavailable (${why}) — ranking on textual reach\n`);
        return maps;
    };
    const bin = tugtoolPath();
    if (bin === null) return maps;
    const proc = Bun.spawnSync([bin, "apptest", "reach", "show", "--root", REPO_ROOT, ...files], {
        cwd: REPO_ROOT,
        stdout: "pipe",
        stderr: "pipe",
    });
    if (proc.exitCode !== 0) return unavailable(`apptest reach show exited ${proc.exitCode}`);
    let parsed: unknown;
    try {
        parsed = JSON.parse(proc.stdout.toString());
    } catch {
        return unavailable("unreadable JSON");
    }
    const rows = (parsed as { files?: unknown })?.files;
    if (!Array.isArray(rows)) return unavailable("unreadable JSON");
    for (const row of rows as { file?: unknown; headSha?: unknown; map?: unknown }[]) {
        if (typeof row.file !== "string" || typeof row.headSha !== "string") continue;
        if (row.map === null || typeof row.map !== "object") continue;
        maps.set(row.file, { headSha: row.headSha, map: row.map as RecordedMap["map"] });
    }
    return maps;
}

/** `git show <sha>:<path>`, once per pair for the run; null when git cannot show it. */
const textAtSha = new Map<string, string | null>();
function showAt(sha: string, path: string): string | null {
    const key = `${sha}:${path}`;
    if (!textAtSha.has(key)) {
        const proc = Bun.spawnSync(["git", "show", key], { cwd: REPO_ROOT, stdout: "pipe", stderr: "pipe" });
        textAtSha.set(key, proc.exitCode === 0 ? proc.stdout.toString() : null);
    }
    return textAtSha.get(key) ?? null;
}

/**
 * The changed paths this run selects from.
 *
 * The session's own changes when the ledger can name them, and the whole working tree
 * when it cannot. A whole-tree read is every concurrent session's work at once, so it
 * selects tests that have nothing to do with this session — correct but wildly
 * over-broad. The ledger's classification narrows it to what this session touched.
 *
 * The `foreign` bucket is never consulted: those files are another session's to test.
 * That includes a foreign entry flagged `elsewhere` — every owner rooted on another
 * repo, so no card of theirs shows it here. It is still somebody else's work until
 * this session claims it, and a claim makes it attributed, which this selection reads.
 * The `unattributed` bucket contributes only entries carrying a this-session hint
 * (`origin !== "none"`), because an unattributed file with no hint at all is as likely
 * to be the user's own hand-save as anything this session did.
 *
 * Every fallback says which one it took and why — a selection that silently changed
 * its own meaning is worse than no selection.
 */
function changedPaths(): string[] {
    const session = process.env.TUG_SESSION_ID;
    if (!session) {
        process.stderr.write(
            "[select-tests] no TUG_SESSION_ID — selecting from the whole working tree.\n",
        );
        return changedFromGit();
    }

    const bin = tugtoolPath();
    if (bin === null) {
        process.stderr.write(
            "[select-tests] tugtool unavailable (no built binary under tugrust/target) — " +
                "selecting from the whole working tree.\n",
        );
        return changedFromGit();
    }

    // The RAW root, never a realpath: canonicalization belongs to tugtool's [L29]
    // gateway, and a second spelling resolved here is how the two drift apart.
    const proc = Bun.spawnSync([bin, "changes", "--json", "--project", REPO_ROOT], {
        cwd: REPO_ROOT,
    });

    if (proc.exitCode === 2) {
        process.stderr.write(
            `[select-tests] session ${session} not resolvable — selecting from the whole working tree.\n`,
        );
        return changedFromGit();
    }
    if (proc.exitCode !== 0) {
        const stderr = new TextDecoder().decode(proc.stderr).trim().split("\n")[0];
        const reason = stderr.length > 0 ? stderr : `exit ${proc.exitCode}`;
        process.stderr.write(
            `[select-tests] tugtool unavailable (${reason}) — selecting from the whole working tree.\n`,
        );
        return changedFromGit();
    }

    let data: {
        files?: { path: string }[];
        unattributed?: { path: string; origin?: string }[];
        foreign?: { path: string }[];
    };
    try {
        data = JSON.parse(new TextDecoder().decode(proc.stdout)).data ?? {};
    } catch {
        process.stderr.write(
            "[select-tests] tugtool unavailable (unreadable JSON) — selecting from the whole working tree.\n",
        );
        return changedFromGit();
    }

    const attributed = (data.files ?? []).map((f) => f.path);
    const unattributed = data.unattributed ?? [];
    const hinted = unattributed.filter((f) => f.origin !== "none").map((f) => f.path);
    const foreignCount = (data.foreign ?? []).length;

    process.stderr.write(
        `[select-tests] session ${session}: ${attributed.length} attributed + ` +
            `${hinted.length} unattributed-hinted (${foreignCount} foreign ignored)\n`,
    );

    // An empty classification over a dirty tree is not a clean tree — it is the
    // signature of a --project the ledger spelled differently, which would otherwise
    // read as "nothing to run" and select nothing, forever, silently.
    if (attributed.length === 0 && unattributed.length === 0 && foreignCount === 0) {
        const dirty = changedFromGit().length;
        if (dirty > 0) {
            process.stderr.write(
                `[select-tests] the ledger classified nothing while ${dirty} file(s) are dirty.\n` +
                    "               That is a --project spelling mismatch, not a clean tree.\n" +
                    `               Asked about: ${REPO_ROOT}\n`,
            );
        }
    }

    return [...new Set([...attributed, ...hinted])];
}

/**
 * A `Record<string, number>` const as the COMMITTED file spells it, or `null` when that
 * file cannot be read — a detached or shallow checkout, or a `select-tests.ts` that is new
 * and has no committed side yet. Both ratchets read their own table through this.
 *
 * Null is not a failure. The ratchet compares against history, so a run with no history
 * to compare against has nothing to say; it warns and stands down rather than failing a
 * checkout for the shape it arrived in.
 */
function committedRecord(constName: string): Record<string, number> | null {
    const proc = Bun.spawnSync(["git", "show", "HEAD:tests/app-test/scripts/select-tests.ts"], {
        cwd: REPO_ROOT,
    });
    if (proc.exitCode !== 0) return null;
    const src = new TextDecoder().decode(proc.stdout);
    const start = src.indexOf(`const ${constName}`);
    if (start < 0) return null;
    const open = src.indexOf("{", start);
    const close = src.indexOf("\n};", open);
    if (open < 0 || close < 0) return null;
    // Line comments carry prose about the numbers; strip them so only entries are read.
    const body = src
        .slice(open, close)
        .split("\n")
        .map((l) => l.replace(/\/\/.*$/, ""))
        .join("\n");
    const out: Record<string, number> = {};
    for (const m of body.matchAll(/"([^"]+)"\s*:\s*(\d+)/g)) out[m[1]] = Number(m[2]);
    return out;
}

/** Changed paths in the working tree: staged, unstaged, and untracked. */
function changedFromGit(): string[] {
    const proc = Bun.spawnSync(["git", "status", "--porcelain", "-z", "--untracked-files=all"], {
        cwd: REPO_ROOT,
    });
    if (proc.exitCode !== 0) {
        process.stderr.write("[select-tests] git status failed — pass changed paths explicitly.\n");
        process.exit(1);
    }
    const out = new TextDecoder().decode(proc.stdout);
    const paths: string[] = [];
    // -z records are `XY <path>\0`, with renames adding a second `<origPath>\0` record.
    const records = out.split("\0").filter((r) => r.length > 0);
    for (let i = 0; i < records.length; i++) {
        const record = records[i];
        const status = record.slice(0, 2);
        paths.push(record.slice(3));
        if (status.includes("R")) i++; // skip the rename's origin record
    }
    return paths;
}

const args = process.argv.slice(2);
const printOnly = args.includes("--print");
const checkOnly = args.includes("--check");
const holesOnly = args.includes("--holes");
const coreOnly = args.includes("--core");
const allOnly = args.includes("--all");
const foregroundOnly = args.includes("--foreground");
const foregroundCheck = args.includes("--foreground-check");
const queuesOnly = args.includes("--queues");
const reachReport = args.includes("--reach");
const explicit = args.filter((a) => !a.startsWith("--"));

if (coreOnly) {
    // **A core-tier entry that names nothing is a stale list, not a red test.**
    // A missing file reaches the runner as `[ERR] (the file failed before any
    // test reported)` wrapped around bun's "filters did not match any test
    // files" — which reads as the app being broken and is instead this list
    // having outlived a rename: a tier entry kept naming a file that had been
    // renamed under it — `at0231-sidebar-toggle.test.ts` is the one that got
    // caught — and the core tier was red for everyone until somebody read the
    // message closely.
    // `@covers` paths are already checked this way; the tier itself was not.
    const missing = CORE_TIER.filter(
        (f) => !existsSync(join(APP_TEST_DIR, f)),
    );
    if (missing.length > 0) {
        process.stderr.write(
            `[select-tests] the core tier names ${missing.length} file(s) that do not exist:\n` +
                missing.map((f) => `  ${f}\n`).join("") +
                "Renamed or deleted — fix CORE_TIER in tests/app-test/scripts/select-tests.ts.\n",
        );
        process.exit(1);
    }
    // **The core tier runs on the host, so it may name no `@lab` file.** A lab file in
    // it would reach the user's machine on every bare `just app-test`.
    const labInTier = CORE_TIER.filter((f) => readCoverage(f).lab);
    if (labInTier.length > 0) {
        process.stderr.write(
            `[select-tests] the core tier names ${labInTier.length} @lab file(s), which run only in a lab guest:\n` +
                labInTier.map((f) => `  ${f}\n`).join("") +
                "Take them out of CORE_TIER in tests/app-test/scripts/select-tests.ts.\n",
        );
        process.exit(1);
    }
    for (const f of CORE_TIER) process.stdout.write(`${f}\n`);
    process.exit(0);
}

const coverage = testFiles().map(readCoverage);

/** Whether this is a lab run: `scripts/lab/guest-app-test` sets the flag, and a host run never does. */
const IS_LAB = process.env.TUG_LAB === "1";

/** Whether a sweep or a derived selection may name this file here: an `@lab` file only in a lab run. */
function runsHere(c: TestCoverage): boolean {
    return IS_LAB || !c.lab;
}

if (allOnly) {
    // Every file `app-test-all` and `app-test-reach` run, in run order.
    for (const c of coverage) if (runsHere(c)) process.stdout.write(`${c.file}\n`);
    process.exit(0);
}

/** At or above this executed share of its covered modules, a test claims nearly all it covers. */
const NEARLY_EVERYTHING = 0.8;

if (reachReport) {
    // What each test's recorded map says it executed, per `@covers` declaration: `hit/n`
    // named functions over the modules the declaration matches, a subtree aggregating its
    // modules. A test whose share across everything it covers is high claims the surface it
    // declares; a low one declares far more than it drives. It deletes nothing — pruning a
    // declaration is a hand gesture, made by reading the test.
    const named = explicit.map(normalizeTestName);
    const files = named.length > 0 ? named : coverage.map((c) => c.file);
    const maps = recordedMaps(files);
    const pct = (hit: number, n: number) => (n === 0 ? 0 : Math.round((100 * hit) / n));
    const share = (hit: number, n: number) => `${hit}/${n} (${pct(hit, n)}%)`;
    const nearly: string[] = [];
    for (const file of files) {
        const recorded = maps.get(file);
        if (recorded === undefined) {
            process.stdout.write(`${file}  no map\n`);
            continue;
        }
        const covers = coverage.find((c) => c.file === file)?.covers ?? [];
        const modules = Object.keys(recorded.map);
        const counted = new Set<string>();
        const lines: string[] = [];
        for (const q of covers) {
            const mine = modules.filter((m) => matches(q, m));
            if (mine.length === 0) continue;
            let hit = 0;
            let n = 0;
            for (const m of mine) {
                hit += recorded.map[m].hit.length;
                n += recorded.map[m].n;
                counted.add(m);
            }
            const label = mine.length === 1 && mine[0] === q ? q : `${q} (${mine.length} module${mine.length === 1 ? "" : "s"})`;
            lines.push(`  ${label}  ${share(hit, n)}`);
        }
        let hit = 0;
        let n = 0;
        for (const m of counted) {
            hit += recorded.map[m].hit.length;
            n += recorded.map[m].n;
        }
        process.stdout.write(`${file}  ${counted.size === 0 ? "no covered module in its map" : `covered ${share(hit, n)}`}\n`);
        for (const l of lines) process.stdout.write(`${l}\n`);
        if (n > 0 && hit / n >= NEARLY_EVERYTHING) nearly.push(file);
    }
    process.stdout.write(`claim nearly everything they cover: ${nearly.length > 0 ? nearly.join(", ") : "none"}\n`);
    process.exit(0);
}

/**
 * A test filename as the corpus knows it. Callers hand us whatever their shell produced —
 * a bare name, a `./` form, or the repo-root-relative path tab-completion generates — and
 * all three name the same file. Matching is on the whole name, never a prefix: `at0209`
 * alone is ambiguous between two unrelated tests.
 */
function normalizeTestName(name: string): string {
    return name.replace(/^\.\//, "").replace(/^tests\/app-test\//, "");
}

/**
 * The declarations of a file named on the command line, wherever it lives. The corpus
 * table covers the three swept directories; a reading under `readings/` is never swept
 * and is only ever named, and its `@foreground` and `@motion` still decide its queue.
 */
const corpusByFile = new Map(coverage.map((c) => [c.file, c]));
function namedCoverage(name: string): TestCoverage | undefined {
    const known = corpusByFile.get(name);
    if (known !== undefined) return known;
    return existsSync(join(APP_TEST_DIR, name)) ? readCoverage(name) : undefined;
}

if (foregroundOnly) {
    for (const name of explicit.map(normalizeTestName)) {
        if (namedCoverage(name)?.foreground) process.stdout.write(`${name}\n`);
    }
    process.exit(0);
}

/**
 * The queue each file runs in, in the order given. Three queues, run in this order:
 * `batch` runs `TUG_APPTEST_JOBS` at a time; `motion` runs after it, one at a time, so its
 * frame readings are of the gesture and not of the batch; `foreground` runs last, one at a
 * time, after the question about the screen. A file that is both motion and foreground is
 * `foreground` — that queue is already serial, and it is the one that needs the answer.
 */
type Queue = "batch" | "motion" | "foreground";

function queueOf(c: TestCoverage | undefined): Queue {
    if (c?.foreground) return "foreground";
    if (c?.motion) return "motion";
    return "batch";
}

if (queuesOnly) {
    for (const name of explicit.map(normalizeTestName)) {
        process.stdout.write(`${queueOf(namedCoverage(name))}\t${name}\n`);
    }
    process.exit(0);
}

if (foregroundCheck) {
    // Two findings, for two different harms. A tag with no screen-taking behavior prompts
    // about a test that never takes the screen — noise that trains dismissal. Screen-taking
    // behavior with no tag runs unannounced, which is the harm the tag exists to prevent.
    const undeclared = coverage.filter((c) => !c.foreground && takesScreen(c));
    const overdeclared = coverage.filter((c) => c.foreground && !takesScreen(c));
    // The visible tier's two-way check, and its one exclusion: a file is background,
    // visible or foreground, never two of them — a visible launch that also takes the
    // screen is a foreground launch wearing the quieter tag.
    const visibleUndeclared = coverage.filter((c) => !c.visible && c.visibleOption);
    const visibleOverdeclared = coverage.filter((c) => c.visible && !c.visibleOption);
    const visibleAndForeground = coverage.filter((c) => (c.visible || c.visibleOption) && (c.foreground || takesScreen(c)));
    // The reason check: every tag says why, from the closed list. A bare tag is a
    // screen-taker nobody has justified; an unknown word is a reason the list does not accept.
    const bareTag = coverage.filter((c) => c.foreground && c.foregroundReason === "");
    const unknownReason = coverage.filter(
        (c) => c.foreground && c.foregroundReason !== "" && !FOREGROUND_REASONS.has(c.foregroundReason ?? ""),
    );

    if (undeclared.length > 0) {
        process.stderr.write(
            `[select-tests] ${undeclared.length} test file(s) take the screen but carry no\n` +
                `               @foreground tag — they would seize it unannounced:\n`,
        );
        for (const c of undeclared) process.stderr.write(`  ${c.file}\n`);
    }
    if (overdeclared.length > 0) {
        process.stderr.write(
            `[select-tests] ${overdeclared.length} test file(s) declare @foreground but neither pass a\n` +
                `               foreground launch option — they would prompt for nothing:\n`,
        );
        for (const c of overdeclared) process.stderr.write(`  ${c.file}\n`);
    }
    if (visibleUndeclared.length > 0) {
        process.stderr.write(
            `[select-tests] ${visibleUndeclared.length} test file(s) launch \`visible: true\` but carry no\n` +
                `               @visible tag — the tier they need is undeclared:\n`,
        );
        for (const c of visibleUndeclared) process.stderr.write(`  ${c.file}\n`);
    }
    if (visibleOverdeclared.length > 0) {
        process.stderr.write(
            `[select-tests] ${visibleOverdeclared.length} test file(s) declare @visible but pass no\n` +
                `               \`visible: true\` launch option — the tag says what no launch does:\n`,
        );
        for (const c of visibleOverdeclared) process.stderr.write(`  ${c.file}\n`);
    }
    if (visibleAndForeground.length > 0) {
        process.stderr.write(
            `[select-tests] ${visibleAndForeground.length} test file(s) are both visible and foreground —\n` +
                `               a launch that takes the screen already has a viewport, so it is\n` +
                `               @foreground alone:\n`,
        );
        for (const c of visibleAndForeground) process.stderr.write(`  ${c.file}\n`);
    }
    if (bareTag.length > 0) {
        process.stderr.write(
            `[select-tests] ${bareTag.length} test file(s) declare @foreground with no reason — the tag\n` +
                `               says \`@foreground activation\`:\n`,
        );
        for (const c of bareTag) process.stderr.write(`  ${c.file}\n`);
    }
    if (unknownReason.length > 0) {
        process.stderr.write(
            `[select-tests] ${unknownReason.length} test file(s) give @foreground a reason outside the list\n` +
                `               (\`activation\`) — nothing else earns the screen:\n`,
        );
        for (const c of unknownReason) process.stderr.write(`  ${c.file} (${c.foregroundReason})\n`);
    }
    if (
        undeclared.length === 0 &&
        overdeclared.length === 0 &&
        visibleUndeclared.length === 0 &&
        visibleOverdeclared.length === 0 &&
        visibleAndForeground.length === 0 &&
        bareTag.length === 0 &&
        unknownReason.length === 0
    ) {
        const n = coverage.filter((c) => c.foreground).length;
        const v = coverage.filter((c) => c.visible).length;
        process.stderr.write(
            `[select-tests] @foreground matches behavior across ${coverage.length} test files.\n` +
                `               ${n} take the screen; ${v} run visible but inactive; the other ${coverage.length - n - v} run in the background.\n`,
        );
        process.exit(0);
    }
    process.exit(1);
}

/** A `@covers` value that resolves to nothing on disk can never select its test. */
function resolvesOnDisk(pattern: string): boolean {
    const literal = pattern.endsWith("/") ? pattern.slice(0, -1) : pattern.replace(/\/?\*\*?$/, "");
    if (existsSync(join(REPO_ROOT, literal))) return true;
    if (!/[*?[\]{}]/.test(pattern)) return false;
    const dir = literal.includes("/") ? literal.slice(0, literal.lastIndexOf("/")) : "";
    return existsSync(join(REPO_ROOT, dir));
}

/**
 * A concrete changed-file path standing in for a `@covers` value, so a pattern's fan-out can
 * be measured with the same {@link matches} the real selection uses. A subtree pattern is
 * probed with a file inside it; a bare path is probed as itself.
 */
function representativePath(pattern: string): string {
    if (pattern.endsWith("/")) return `${pattern}__probe__.ts`;
    return pattern.replace(/\/?\*\*?$/, "/__probe__.ts");
}

/** What the budget counts a file as: its family, or itself when it declares none. */
function unitOf(c: TestCoverage): string {
    return c.family ?? c.file;
}

/** How many test families a change to `path` would select. */
function fanOut(path: string): number {
    return new Set(coverage.filter((c) => c.covers.some((q) => matches(q, path))).map(unitOf)).size;
}

/**
 * Families that do not hold to their name: a member whose file name does not start with
 * `<family>-`, or a family with a single member, which is a file wearing a family's name.
 */
function familyFaults(): string[] {
    const members = new Map<string, string[]>();
    for (const c of coverage) {
        if (c.family === null) continue;
        members.set(c.family, [...(members.get(c.family) ?? []), c.file]);
    }
    const faults: string[] = [];
    for (const [family, files] of members) {
        for (const file of files) {
            const base = file.slice(file.lastIndexOf("/") + 1);
            if (!base.startsWith(`${family}-`)) faults.push(`${file}  →  @family ${family}, but its name does not start with '${family}-'`);
        }
        if (files.length < 2) faults.push(`${files[0]}  →  @family ${family} has one member; a family of one is a file`);
    }
    return faults;
}

/** Whether a `@covers` value claims a whole subtree rather than a named file. */
function isSubtree(pattern: string): boolean {
    return pattern.endsWith("/") || pattern.endsWith("/**");
}

/** Every tracked repo path, read once — what a subtree declaration's width counts over. */
let trackedCache: string[] | null = null;
function trackedFiles(): string[] {
    if (trackedCache === null) {
        const proc = Bun.spawnSync(["git", "ls-files", "-z"], { cwd: REPO_ROOT });
        trackedCache =
            proc.exitCode !== 0
                ? []
                : new TextDecoder()
                      .decode(proc.stdout)
                      .split("\0")
                      .filter((p) => p.length > 0);
    }
    return trackedCache;
}

/**
 * How many SOURCE files a subtree declaration claims — the width recorded in
 * {@link ACCEPTED_SUBTREES}. Counted through {@link isSource} so it measures what the
 * declaration can actually select, not every file that happens to sit in the directory.
 */
function subtreeWidth(pattern: string): number {
    return trackedFiles().filter((p) => isSource(p) && matches(pattern, p)).length;
}

/**
 * Source roots an app-test can meaningfully cover. Everything outside these is either not
 * app-test territory (Rust unit-tested crates, build scripts) or is a CORE_TIER_TRIGGER,
 * whose blast radius no `@covers` line can scope anyway.
 */
const HOLE_ROOTS = ["tugdeck/src/", "tugdeck/styles/", "tugcode/src/"];

/** Source files no app-test selects — a change there runs nothing. */
function coverageHoles(): string[] {
    const proc = Bun.spawnSync(["git", "ls-files", "-z", ...HOLE_ROOTS], { cwd: REPO_ROOT });
    if (proc.exitCode !== 0) return [];
    return new TextDecoder()
        .decode(proc.stdout)
        .split("\0")
        .filter((p) => /\.(ts|tsx|css)$/.test(p))
        .filter((p) => !p.includes("/__tests__/") && !p.endsWith(".test.ts"))
        // Retired code nothing mounts — a "hole" there is not a gap to close.
        .filter((p) => !p.includes("/_archive/"))
        .filter((p) => !CORE_TIER_TRIGGERS.some((t) => matches(t, p)))
        .filter((p) => fanOut(p) === 0);
}

if (holesOnly) {
    const holes = coverageHoles();
    const byDir = new Map<string, number>();
    for (const h of holes) {
        const dir = h.slice(0, h.lastIndexOf("/") + 1);
        byDir.set(dir, (byDir.get(dir) ?? 0) + 1);
    }
    process.stderr.write(
        `[select-tests] ${holes.length} source file(s) no app-test selects, by directory:\n`,
    );
    for (const [dir, n] of [...byDir].sort((a, b) => b[1] - a[1])) {
        process.stderr.write(`  ${String(n).padStart(4)}  ${dir}\n`);
    }
    for (const h of holes) process.stdout.write(`${h}\n`);
    process.exit(0);
}

if (checkOnly) {
    const missing = coverage.filter((c) => c.covers.length === 0);
    const families = familyFaults();
    const dangling = coverage.flatMap((c) =>
        c.covers.filter((p) => !resolvesOnDisk(p)).map((p) => ({ file: c.file, pattern: p })),
    );

    // Every distinct declared path, measured for blast radius.
    const patterns = [...new Set(coverage.flatMap((c) => c.covers))];
    const overBudget: { pattern: string; count: number; accepted: number | undefined }[] = [];
    for (const pattern of patterns) {
        const count = fanOut(representativePath(pattern));
        if (count <= MAX_SELECTED) continue;
        const accepted = ACCEPTED_FANOUT[pattern];
        if (accepted !== undefined && count <= accepted) continue;
        overBudget.push({ pattern, count, accepted });
    }

    // The ratchet: an ACCEPTED_FANOUT number may fall, never rise. Raising one in place
    // turns recorded debt into a rubber stamp, because the edit that widens a hub is the
    // same edit that raises its ceiling and the widening never has to be argued.
    const raised: { pattern: string; from: number; to: number }[] = [];
    const committed = committedRecord("ACCEPTED_FANOUT");
    if (committed === null) {
        process.stderr.write(
            "[select-tests] WARNING: the committed select-tests.ts is unreadable (detached, shallow,\n" +
                "               or newly added) — BOTH ratchets against history stand down this run: a\n" +
                "               raised ACCEPTED_FANOUT or ACCEPTED_SUBTREES number will pass. The subtree\n" +
                "               widths are still checked against the tree, which needs no history.\n",
        );
    } else {
        for (const [pattern, to] of Object.entries(ACCEPTED_FANOUT)) {
            const from = committed[pattern];
            if (from !== undefined && to > from) raised.push({ pattern, from, to });
        }
    }

    if (raised.length > 0) {
        process.stderr.write(
            `[select-tests] ${raised.length} accepted fan-out number(s) went UP. Recorded debt may be\n` +
                "               paid down, never refinanced in place:\n",
        );
        for (const r of raised) {
            process.stderr.write(`  ${r.pattern}  →  ${r.from} raised to ${r.to}\n`);
        }
        process.stderr.write(
            "               Narrow the @covers lines that name it, or split the module. If the wider\n" +
                "               coupling is genuinely right, delete the entry and re-add it — a new key is\n" +
                "               not subject to this rule, and the delete-then-re-add is what makes the\n" +
                "               decision visible in the diff instead of hiding it in a changed digit.\n",
        );
    }

    if (overBudget.length > 0) {
        process.stderr.write(
            `[select-tests] ${overBudget.length} path(s) fan out past the ${MAX_SELECTED}-family selection\n` +
                `               budget — a one-line edit there turns 'app-test-changed' into a sweep:\n`,
        );
        for (const o of overBudget) {
            const was = o.accepted === undefined ? "not accepted" : `accepted at ${o.accepted}`;
            process.stderr.write(`  ${o.pattern}  →  ${o.count} families (${was})\n`);
        }
        process.stderr.write(
            `               Narrow the @covers lines that name it, split the module, or — if the\n` +
                `               coupling is real — record it in ACCEPTED_FANOUT with its count.\n`,
        );
    }

    // The subtree ratchet, on the same rule and for the same reason: a recorded width may
    // fall, never climb, and an unrecorded subtree declaration fails on the commit that
    // writes it. What it catches that the fan-out ratchet cannot is a directory GROWING
    // under a declaration nobody edited — the test's claim widens with no line to argue.
    const subtreePatterns = [...new Set(patterns.filter(isSubtree))].sort();
    const subtreeUnrecorded: { pattern: string; width: number }[] = [];
    const subtreeWidened: { pattern: string; width: number; accepted: number }[] = [];
    const subtreeRefinanced: { pattern: string; from: number; to: number }[] = [];
    const committedSubtrees = committedRecord("ACCEPTED_SUBTREES");
    for (const pattern of subtreePatterns) {
        const accepted = ACCEPTED_SUBTREES[pattern];
        if (accepted === undefined) {
            subtreeUnrecorded.push({ pattern, width: subtreeWidth(pattern) });
            continue;
        }
        const width = subtreeWidth(pattern);
        if (width > accepted) subtreeWidened.push({ pattern, width, accepted });
        const from = committedSubtrees?.[pattern];
        if (from !== undefined && accepted > from) {
            subtreeRefinanced.push({ pattern, from, to: accepted });
        }
    }

    if (subtreeUnrecorded.length > 0) {
        process.stderr.write(
            `[select-tests] ${subtreeUnrecorded.length} subtree @covers declaration(s) are not recorded.\n` +
                "               A subtree form makes every sibling module equal, so it is debt that has\n" +
                "               to be argued rather than assumed. Name a file instead, or add each to\n" +
                "               ACCEPTED_SUBTREES at the width printed here:\n",
        );
        for (const s of subtreeUnrecorded) {
            process.stderr.write(`  "${s.pattern}": ${s.width},\n`);
        }
    }
    if (subtreeWidened.length > 0) {
        process.stderr.write(
            `[select-tests] ${subtreeWidened.length} subtree @covers declaration(s) now claim MORE source\n` +
                "               files than the width recorded for them — the directory grew, and every\n" +
                "               test naming it silently widened with it:\n",
        );
        for (const s of subtreeWidened) {
            process.stderr.write(`  ${s.pattern}  →  ${s.width} sources (recorded at ${s.accepted})\n`);
        }
        process.stderr.write(
            "               Name the files the tests actually exercise, or raise the number in the\n" +
                "               same change that argues why the whole subtree is still one unit.\n",
        );
    }
    if (subtreeRefinanced.length > 0) {
        process.stderr.write(
            `[select-tests] ${subtreeRefinanced.length} accepted subtree width(s) went UP. Recorded debt may be\n` +
                "               paid down, never refinanced in place:\n",
        );
        for (const s of subtreeRefinanced) {
            process.stderr.write(`  ${s.pattern}  →  ${s.from} raised to ${s.to}\n`);
        }
        process.stderr.write(
            "               Delete the entry and re-add it — a new key is not subject to this rule,\n" +
                "               and the delete-then-re-add is what puts the decision in the diff.\n",
        );
    }

    if (families.length > 0) {
        process.stderr.write(
            `[select-tests] ${families.length} @family declaration(s) do not hold to their name — a\n` +
                `               family is counted once, so it must be what its name says it is:\n`,
        );
        for (const f of families) process.stderr.write(`  ${f}\n`);
    }
    if (missing.length > 0) {
        process.stderr.write(
            `[select-tests] ${missing.length} test file(s) declare no @covers — they can never be\n` +
                `               selected by 'just app-test-changed'. Add @covers to each:\n`,
        );
        for (const m of missing) process.stderr.write(`  ${m.file}\n`);
    }
    if (dangling.length > 0) {
        process.stderr.write(
            `[select-tests] ${dangling.length} @covers path(s) resolve to nothing on disk — a moved or\n` +
                `               mistyped path silently stops selecting its test:\n`,
        );
        for (const d of dangling) process.stderr.write(`  ${d.file}  →  ${d.pattern}\n`);
    }
    if (
        missing.length === 0 &&
        families.length === 0 &&
        dangling.length === 0 &&
        overBudget.length === 0 &&
        raised.length === 0 &&
        subtreeUnrecorded.length === 0 &&
        subtreeWidened.length === 0 &&
        subtreeRefinanced.length === 0
    ) {
        const worst = patterns
            .map((p) => ({ p, n: fanOut(representativePath(p)) }))
            .sort((a, b) => b.n - a.n)
            .slice(0, 3);
        const widest = subtreePatterns
            .map((p) => ({ p, n: subtreeWidth(p) }))
            .sort((a, b) => b.n - a.n)
            .slice(0, 2);
        process.stderr.write(
            `[select-tests] ${coverage.length} test files: @covers present, resolving, and\n` +
                `               within the ${MAX_SELECTED}-family budget. Widest fan-out: ` +
                `${worst.map((w) => `${w.p} (${w.n})`).join(", ")}\n` +
                `               ${subtreePatterns.length} subtree declaration(s) at their recorded width. ` +
                `Widest: ${widest.map((w) => `${w.p} (${w.n} sources)`).join(", ")}\n`,
        );
        process.exit(0);
    }
    process.exit(1);
}

const changed = explicit.length > 0 ? explicit : changedPaths();

if (changed.length === 0) {
    process.stderr.write("[select-tests] no changed files — nothing to select.\n");
    process.exit(0);
}

const tripped = changed.filter((p) => CORE_TIER_TRIGGERS.some((t) => matches(t, p)));

/**
 * The app-test files the change edited, by their corpus name. An edited app-test runs
 * because it was edited: a fix to a test is proved by running that test, and nobody else
 * is going to name it — `tugtool arc verify` passes the paths that moved, so a fix round
 * that touched only a test file used to select nothing and the fix was never re-run. A
 * named file is ahead of the cut and never counted against it; a deleted one, or an
 * `@lab` file on the host, is skipped.
 */
function namedTests(paths: string[]): string[] {
    const prefix = "tests/app-test/";
    const named: string[] = [];
    for (const p of paths) {
        if (!p.startsWith(prefix) || !p.endsWith(".test.ts")) continue;
        const c = corpusByFile.get(p.slice(prefix.length));
        if (c !== undefined && runsHere(c) && !named.includes(c.file)) named.push(c.file);
    }
    return named;
}
const named = namedTests(changed);
if (named.length > 0) {
    process.stderr.write(
        `[select-tests] ${named.length} changed app-test file(s) run by name: ` +
            `${named.slice(0, 3).join(", ")}${named.length > 3 ? ", …" : ""}\n`,
    );
}

// Only sources resolve through `@covers`; see `isSource`. `changed` itself stays whole,
// because the core-tier advisory above is about exactly the paths excluded here.
const sources = changed.filter(isSource);
const setAside = changed.filter(
    (p) => !isSource(p) && !named.some((n) => p === `tests/app-test/${n}`),
);

const selected: { file: string; because: string[] }[] = [];
const labSetAside: string[] = [];
for (const c of coverage) {
    if (named.includes(c.file)) continue;
    const because = sources.filter((p) => c.covers.some((pattern) => matches(pattern, p)));
    if (because.length === 0) continue;
    if (runsHere(c)) selected.push({ file: c.file, because });
    else labSetAside.push(c.file);
}
if (labSetAside.length > 0) {
    process.stderr.write(
        `[select-tests] ${labSetAside.length} @lab file(s) cover the change and run only in a lab guest ` +
            `(just lab-app-test): ${labSetAside.join(", ")}\n`,
    );
}

const units = new Set(selected.map((s) => unitOf(corpusByFile.get(s.file)!))).size;
const running = Math.min(units, MAX_SELECTED);
process.stderr.write(
    `[select-tests] ${sources.length} changed source file(s) → ${selected.length} candidate test file(s)` +
        (units !== selected.length ? ` in ${units} families` : "") +
        (selected.length > 0 ? `, ranked; running ${running} (cap ${MAX_SELECTED})` : "") +
        "\n",
);

// What the change touched, by name: the hunks of every changed source that selected
// something, resolved to the named functions they fall inside.
const selecting = sources.filter((p) => selected.some((s) => s.because.includes(p)));
const changedFiles = changedSymbols(selecting, REPO_ROOT);
const sets = mentionSet(changedFiles, REPO_ROOT);
if (changedFiles.length > 0) {
    process.stderr.write(`[select-tests] changed symbols:\n`);
    for (const f of changedFiles) process.stderr.write(`  ${describeChanged(f, sets)}\n`);
}

const histories = selected.length > 0 ? ledgerHistory(selected.map((s) => s.file)) : new Map<string, LedgerAnswer>();
const maps = selected.length > 0 && changedFiles.length > 0 ? recordedMaps(selected.map((s) => s.file)) : new Map<string, RecordedMap>();
const ranked = rank(
    selected.map((s): RankInput => {
        const text = readFileSync(join(APP_TEST_DIR, s.file), "utf8");
        const recorded = maps.get(s.file);
        const evidence: MapEvidence | undefined = recorded === undefined
            ? undefined
            : { map: recorded.map, textAtHead: (path) => showAt(recorded.headSha, path) };
        const { reach, negative, note } = reachOf(text, changedFiles.filter((f) => s.because.includes(f.path)), sets, evidence);
        const h = histories.get(s.file) ?? { word: histories.size > 0 ? "no history" : "ledger unavailable", recentRed: 0, lastSecs: null };
        return {
            file: s.file,
            because: s.because,
            reach,
            negative,
            reachNote: note,
            recentRed: h.recentRed,
            history: h.word,
            lastSecs: h.lastSecs,
        };
    }),
);
const width = Math.max(0, ...ranked.map((r) => r.file.length));
// The cut counts families: the first MAX_SELECTED distinct families in rank order are in,
// and every member of one of them runs, wherever it ranked.
const unitOfFile = (file: string): string => unitOf(corpusByFile.get(file)!);
const inUnits = new Set<string>();
for (const r of ranked) {
    if (inUnits.size === MAX_SELECTED) break;
    inUnits.add(unitOfFile(r.file));
}
const isIn = (r: Ranked): boolean => inUnits.has(unitOfFile(r.file));
let dividerShown = false;
// An excluded file lost to the last file that ran above it: a family member ranked below
// the line still runs, and nothing lost to it.
let lastIn: Ranked | undefined;
for (const r of ranked) {
    if (!isIn(r) && !dividerShown) {
        dividerShown = true;
        process.stderr.write(`---- cap: ${MAX_SELECTED} — below the line, in rank order ----\n`);
    }
    const lost = !isIn(r) && lastIn !== undefined ? lostOn(r, lastIn) : undefined;
    if (isIn(r)) lastIn = r;
    process.stderr.write(`${reportLine(r, width, lost)}\n`);
}

if (setAside.length > 0) {
    process.stderr.write(
        `[select-tests] ${setAside.length} changed file(s) select nothing (test files and the\n` +
            `               harness surface are not sources): ${setAside.slice(0, 3).join(", ")}${setAside.length > 3 ? ", …" : ""}\n`,
    );
}

const uncovered = changed.filter(
    (p) => isSource(p) && !selected.some((s) => s.because.includes(p)),
);
if (uncovered.length > 0) {
    process.stderr.write(`[select-tests] no app-test covers these changed files:\n`);
    for (const p of uncovered) process.stderr.write(`  ${p}\n`);
}

if (tripped.length > 0) {
    process.stderr.write(
        `\n[select-tests] CORE TIER ADVISED — these changed paths run before any test's\n` +
            `               first assertion, so no \`@covers\` line can scope them:\n`,
    );
    for (const p of tripped) process.stderr.write(`  ${p}\n`);
    process.stderr.write(
        `               Add 'just app-test' (the ~20-file core tier) to this run.\n\n`,
    );
}

// The cut. Bare mode is what `app-test-changed` runs, so it gets the first MAX_SELECTED
// families in rank order; `--print` shows the whole ranking. Everything below the line was
// already printed above with its rank and the axis it lost on. The named files come first.
for (const f of named) process.stdout.write(`${f}\n`);
for (const r of printOnly ? ranked : ranked.filter(isIn)) process.stdout.write(`${r.file}\n`);
