# The component library outside Tug.app: what three engines did

**Purpose:** Answer "how tied to WebKit are our components?" with a measurement instead of an estimate. Every Component Gallery page was built as a standalone page, with no deck, no tugcast and no host, and loaded in WebKit, Chromium and Firefox. This report names every break and sorts each primitive into one of two piles: runs on the web, or does not.

**Readings taken 2026-12-14** with `tugdeck/scripts/gallery-engines.ts` over the build of `tugdeck/vite.gallery.config.ts`, using Playwright 1.66's engines: WebKit 27.2, Chromium 160.0.8195.19 and Firefox 162.0. Each page was loaded alone (`gallery.html?page=<componentId>`). For every page the script recorded:

- whether it mounted;
- every console error and warning, uncaught error and failed request;
- the result of pressing the card's first enabled button;
- the result of typing three characters into the card's first text field.

---

## The answer {#answer}

**The engine tie is light, and the app tie is real but small.**

- **Mounting:** all 98 gallery pages mount in all three engines, and none throws an uncaught error in any of them.
- **Engine breaks:** six pages read differently between engines, and five of those six are one cause: the CodeMirror editors.
- **App ties:** what fails everywhere fails because tugcast or the host is not there. That is an app tie, not an engine tie.

| Reading | WebKit | Chromium | Firefox |
|---|---|---|---|
| Pages mounted | 98 / 98 | 98 / 98 | 98 / 98 |
| Uncaught page errors | 0 | 0 | 0 |
| Pages with a button pressed | 52 | 52 | 52 |
| … the press landed | 50 | 50 | 50 |
| … the card's markup changed | 28 | 27 | 28 |
| Pages with a text field typed into | 18 | 18 | 18 |
| … what the field holds changed | 14 | 14 | 9 |

The raw readings, one JSON document per engine, are kept with the arc that took them (`gallery-standalone`), under `readings/`.

---

## What a page was mounted under {#providers}

A page gets the providers a body page sets up around a card, cut to the ones whose hooks refuse to run without them. `tugdeck/src/gallery-standalone.tsx` states the full set.

- **The deck is the one stub.** `useCardDeck` throws without a deck, so the page gets a stand-in deck that answers `subscribe` and an empty `getSnapshot`, and records every member a page asks for. In no engine did any page ask it for a member, not even those two: the alert's page takes the deck, and read nothing from it during the run.
- **No page was left out.** Every other card context (the card, app, sheet and banner lifecycles, usage, state preservation, the deck view) is nullable, and its readers take the null a page with no card gives them.
- **The connection is never set.** The connection singleton stays unset, so the prompt entry and the text editor take the fallback they take before a connection resolves.

---

## Breaks {#breaks}

### In one engine {#engine-breaks}

**Firefox: typing does not reach a CodeMirror editor.** On five pages a keystroke landed but the field held what it held before, in Firefox only:

- `gallery-text-editor` (TugTextEditor)
- `gallery-tug-message-editor` (TugMessageEditor)
- `gallery-tug-text-card-editor` (TugTextCardEditor)
- `gallery-tug-composer-accessories`, whose field is a TugTextEditor
- `gallery-prompt-entry`, whose field is the prompt entry's editor

All five are built on CodeMirror 6 through `tug-text-editor` or directly. WebKit and Chromium change the field on every one of them.

- **Cause:** not determined. The arc read the field's text after typing; it did not look inside CodeMirror's input handling.
- **Known before it is called a defect:** whether real typing behaves the same as Playwright's synthesized keys in Firefox.

**Chromium: one press changed nothing.** On `gallery-tug-markdown-block` the press on the first button landed in all three engines, but only in Chromium did the card's markup stay the same 300 ms later.

- **Cause:** not determined.
- **Could be timing rather than an engine difference.** The reading is one sample against a fixed settle time.

### In every engine {#everywhere}

These read the same in WebKit, Chromium and Firefox, so they are not engine breaks. They are what the components do without the app behind them.

- **`GET /api/host` returns 404 on every page.** The host-facts store (`tugdeck/src/lib/host-facts-store.ts`) fetches it once when the module loads, and the gallery's module graph imports that store. The store holds null and nothing on screen depends on it here.
- **`GET /api/fs/complete` returns 404 on `gallery-file-chooser`, three times.** TugFileChooser's path completion asks tugcast for completions (`tugdeck/src/lib/fs-complete.ts`), and without tugcast it offers none.
- **`GET /api/prompt-history` returns 404 on `gallery-prompt-entry`,** which also warns "GalleryPromptEntry: connection not available at render" and runs on its fallback providers.
- **Two presses time out on every engine.**
  - `gallery-list-view-filter` ("Clear filter").
  - `gallery-prompt-entry` ("Send prompt").
  - Playwright waited 3 s for each button to become clickable and it never did. *Guess, not verified:* each control is inert in its starting state: nothing to clear, nothing to send.
- **Typing into four fields changed nothing in any engine.**
  - The value inputs on `gallery-tug-arc-gauge` and `gallery-tug-linear-gauge`.
  - The editable regions on `gallery-tug-code-view` and `gallery-tug-find-bar`.
  - Because the engines agree, the script's choice of field, not an engine difference, explains these. *Guess, not verified:* a number input refuses letters, and the code view is read-only.
- **The markdown engine's start warns** "using deprecated parameters for the initialization function" on every page. The standalone entry starts it as the share page does, with a bare URL in place of an options object.

---

## The two piles {#piles}

A primitive is placed by what it did in all three engines. A primitive that draws but needs the host or tugcast to act is in the second pile, marked as drawing.

### Runs on the web {#runs}

These mount, draw and take their scripted press or typing alike in WebKit, Chromium and Firefox.

- **Buttons:** TugBlockFoldCue, TugFoldHeader, TugIconButton, TugJumpToBottomButton, TugLink, TugPopupButton, TugPressable, TugPushButton.
- **Data views:** TugAtomRef, TugChip, TugCommitShaText, TugFilterField, TugKeyValueRow, TugListRow, TugListView, TugMetaRun, TugPath, TugSeal, TugSessionRow.
- **Feedback & status:** Arc marks (TugArcTrack), TugArcGauge, TugBadge, TugBanner, TugBulletin, TugEdgePill, TugInlineAlert, TugLinearGauge, TugPaneBanner, TugPaneBulletin, TugProgressIndicator, TugQuietLine, TugSparkline, TugStateLine, TugStatusMark, TugStepFraction, TugStepRow.
- **Layout & structure:** TugAccordion, TugAtom, TugBox, TugDisclosure, TugIcons, TugNamedIcon, TugRailCard, TugSectionLabel, TugSeparator, TugSettingsGroup, TugSlot, TugSlotBadge, TugSlotLayout, TugSpriteIcon, TugTabs and TugTabView.
- **Overlays:** TugAlert, TugAlertSheet, TugConfirmPopover, TugContextMenu, TugDialogButton, TugEditorContextMenu, TugModalPanel, TugPopover, TugPopupList, TugPopupMenu, TugSheet, TugSheetActions, TugSheetHeader, TugSheetScaffold, TugTooltip, TugWizard.
- **Selection:** TugCheckbox, TugRadioGroup, TugSegmentedControl, TugSlider, TugSwitch.
- **Text input:** TugCodeView, TugComboBox, TugEntryShell, TugFindBar, TugInlineMarkdown, TugInput, TugLabel, TugMarkdownBlock, TugMarkdownText, TugTranscriptEntry, TugValueInput.

Three entries carry a note:

- **TugTooltip** posts its delay to the host when one is present (`postToHost`), which off the host does nothing. The tooltip itself is web.
- **TugFilterField**'s "Clear filter" press times out the same way in every engine; see [in every engine](#everywhere).
- **TugMarkdownBlock** carries the one Chromium press reading above. It draws, and its press lands, in all three engines.

### Does not run on the web {#does-not}

| Primitive | Draws? | Why |
|---|---|---|
| TugTextEditor | draws | Typing does not reach it in Firefox (CodeMirror). |
| TugMessageEditor | draws | Typing does not reach it in Firefox (CodeMirror, through TugTextEditor). |
| TugTextCardEditor | draws | Typing does not reach it in Firefox (CodeMirror). |
| TugFileChooser | draws | Completion asks tugcast (`/api/fs/complete`). The native "Browse…" picker is hidden off the host (`tugdeck/src/lib/native-path-picker.ts`). |
| TugDictationButton | **does not draw** | By its source (`tugdeck/src/components/tugways/tug-dictation-button.tsx`), it renders nothing when no host handler answers it; the readings did not look for the mic itself. Dictation is the host's. |

---

## Demos {#demos}

The gallery's demos are not primitives, so they are listed apart. All ten mount in all three engines:

- Chart Recipes
- JsonTreeBlock
- Motion bench, in four variants
- PromptEntry
- Scale & Timing
- State Preservation
- Theme Accessibility

**PromptEntry** is the one demo with breaks:

- the Firefox typing break, from its CodeMirror field;
- the `/api/prompt-history` 404 and the warning that no connection is available;
- a Send press that times out in every engine.

---

## What this leaves for the cross-engine work {#next}

- **The Firefox CodeMirror break is the only engine break that blocks a primitive.** It covers three primitives and both prompt surfaces. The first question is whether real typing in Firefox shows it, or only synthesized keys do.
- **The Chromium markdown-block reading wants a second sample** before it is called a break.
- **The app ties need an answer per tie,** not a fix:
  - the file chooser's completion and native picker;
  - dictation;
  - the module-load `GET /api/host`.

  Each is either a capability a web host supplies, or a control the web build leaves out.
- **Nothing here is held by a standing check.** A standing check in `just ci` is a non-goal of this arc and belongs with the fixes.

---

## Since this report (2026-12-15) {#since}

The cross-engine work answered what this report left open. The sections above stand as they were measured; this note says what changed.

- **The three editors now run on the web.** TugTextEditor, TugMessageEditor and TugTextCardEditor move from [does not run](#does-not) to [runs on the web](#runs), and the prompt surfaces with them. The break was not Firefox's and not CodeMirror's: real typing failed in every engine, because the standalone mount named no key card, so the focus engine never granted a clicked editor its focus and parked the keyboard one task later. Playwright's synthesized keys in WebKit and Chromium landed a letter before the park and read as typing. The mount's card frame is now the page's key card, and typing reaches all five editor pages in all three engines.
- **A page with no app behind it asks the app for nothing.** The gallery pages mark themselves as having no host, and host facts, path completion and prompt history make no request there, so the `/api/host`, `/api/fs/complete` and `/api/prompt-history` 404s and the prompt entry's connection warning are gone. TugFileChooser and TugDictationButton stay in the second pile: what they lack on the web is the host itself.
- **The markdown engine's deprecation warning is gone**, and so is the noise in the readings: the Chromium markdown-block press was a clipboard permission headless Chromium refuses, and the presses and typing that changed nothing were the driver typing after it pressed and into fields that take no letters.
- **The readings are now held by a check.** `just test-gallery-engines`, in `just ci-full`, mounts every page in WebKit, Chromium and Firefox, types and presses on it, and fails a page that throws, logs an error, makes a failed request, takes no typing, or whose press does not land, or on which the engines do different things. It records to the test ledger as one unit per engine and page, 294 units, all green when this note was written.
