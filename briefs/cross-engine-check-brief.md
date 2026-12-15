<!-- tug-brief: 78a7ae11 -->
# Cross-engine fixes and a standing browser check

**Purpose:** The component gallery was measured once in WebKit, Chromium and Firefox, and nothing keeps that reading true. Fix the breaks the measurement found, quiet what the components ask of an app that is not there, and hold the result with a check that runs in all three engines.

The shared findings and decisions are in `library-showcase-brief.md`; this brief cites them as `[F..]` and `[B..]` of that brief where it says "direction". The measurement is `gallery-standalone-report.md`, cited as "the report".

---

## Purpose {#purpose}

The direction brief promised this piece and gave it its scope: "Cross-engine fixes and a standing browser check. Its scope is the list `gallery-standalone` reports." The `gallery-standalone` arc fixed nothing per primitive and added no standing check, saying both "belong with the fixes this report scopes".

The report's last section lists what it leaves: a Firefox typing break in the CodeMirror editors, one Chromium reading that wants a second sample, app ties that "need an answer per tie", and "Nothing here is held by a standing check."

On the app ties the recommendation was that the showcase never grows a web host, and that the editors' prompt-history and completion features are simply absent on the web. The user: "confirmed. these are resonable limitation."

---

## Evidence {#evidence}

How it was established: every finding below is read from `briefs/gallery-standalone-report.md` (readings of 2026-12-14, Playwright 1.66: WebKit 27.2, Chromium 160, Firefox 162) and from the commits that landed since. Nothing was run again for this brief.

**[F01] Every gallery page mounts in every engine.** All 98 pages mount in WebKit, Chromium and Firefox, and none throws an uncaught error. **(verified, by the report)**

**[F02] Typing does not reach a CodeMirror editor in Firefox.** On five pages a keystroke landed and the field held what it held before, in Firefox only: `gallery-text-editor`, `gallery-tug-message-editor`, `gallery-tug-text-card-editor`, `gallery-tug-composer-accessories` and `gallery-prompt-entry`. The cause was not determined, and the report did not establish whether real typing behaves as Playwright's synthesized keys do. **(measured with synthesized keys only)**

**[F03] The project carries its own changes near CodeMirror's input path.** A bun patch on `@codemirror/view` (for scale under zoom), and the engine-specific calls direction [F02] counted: `execCommand` in eleven files, `CSS.highlights` in five, `caretRangeFromPoint` in one. Whether any of them causes [F02] is not known. **(a guess at where to look, not a finding about the cause)**

**[F04] One Chromium press changed nothing.** On `gallery-tug-markdown-block` the press landed in all three engines, and only in Chromium was the card's markup unchanged 300 ms later. One sample against a fixed settle time. **(measured once; may be timing)**

**[F05] The components fetch from an app that is not there.** In every engine: `GET /api/host` returns 404 on every page, fetched once at module load by `tugdeck/src/lib/host-facts-store.ts`; `GET /api/fs/complete` returns 404 on `gallery-file-chooser` (`tugdeck/src/lib/fs-complete.ts`); `GET /api/prompt-history` returns 404 on `gallery-prompt-entry`, which also warns "GalleryPromptEntry: connection not available at render". **(verified, by the report)**

**[F06] Two primitives need the host to act or to draw.** TugFileChooser draws, offers no completions and hides its native Browse picker. TugDictationButton renders nothing when no host handler answers it, by its source; the readings did not look for the mic. **(file chooser verified by the report; dictation read from source)**

**[F07] The driver's choice of target makes noise.** In every engine alike: the presses on `gallery-list-view-filter` ("Clear filter") and `gallery-prompt-entry` ("Send prompt") time out, and typing changes nothing in the value inputs of `gallery-tug-arc-gauge` and `gallery-tug-linear-gauge` or the regions on `gallery-tug-code-view` and `gallery-tug-find-bar`. The report's guess, not verified: the buttons are inert in their starting state, a number input refuses letters, and the code view is read-only. **(readings verified; causes guessed)**

**[F08] The markdown engine warns on every page.** "using deprecated parameters for the initialization function", because `tugdeck/src/gallery-standalone.tsx` starts it with a bare URL in place of an options object. **(verified, by the report)**

**[F09] The tools exist.** `tugdeck/vite.gallery.config.ts` builds the gallery to `dist-gallery/`; `tugdeck/scripts/gallery-engines.ts` serves it on loopback and drives one engine through Playwright, a tugdeck dev dependency. The script is in no `just` recipe and records to no ledger; its raw readings were kept only in the arc's archive. **(verified, read in `fd3f2cdad`)**

**[F10] A plate already says when a primitive does not act on the web.** The pilot's TugFileChooser page carries a note that outside Tug.app it offers no completions and hides its Browse button (`5ac038b8c`), and the live plate has a still mode for a primitive that cannot draw (live-plate [B09]). **(verified, read)**

---

## Decisions {#decisions}

**[B01] The Firefox typing break is fixed in this arc, after finding out whether it is real.** The arc first establishes whether typing fails in Firefox outside Playwright's synthesized keys ([F02]). If real typing fails, it is a product defect and the arc fixes it, starting from [F03]. If only synthesized keys fail, the fix is to the driver and the three editors move to the report's "runs on the web" pile. Either way the arc ends with typing reaching all five pages in Firefox, under the check. The one stop is a cause inside upstream CodeMirror with no workaround on our side; then the editors' plates say they do not take typing in Firefox, as direction [B08] allows, and the check records that one exception by name.

**[B02] The showcase never grows a web host.** Confirmed by the user. This is a showcase and not an installable library (direction [B01]), so nothing justifies a web stand-in for tugcast or the host. Prompt history, path completion, the native picker and dictation are absent on the web, and that is a stated limitation, not a defect.

**[B03] A component with no connection asks for nothing.** The fetches of [F05] are not made when there is no host or connection behind the page, and the prompt entry's warning goes with them. A 404 in a visitor's console reads as a broken site. The app's own behaviour, with a connection, does not change.

**[B04] TugFileChooser and TugDictationButton stay in the "does not run" pile, and their plates say so.** The file chooser's note stands as the pilot wrote it ([F10]). Dictation draws nothing, so its page, when it is written, is a still plate. This arc writes no showcase page; it records the answer for the piece that does.

**[B05] The standing check holds mount and interaction, per page and per engine.** It asserts that each page mounts, throws no uncaught error, logs no console error, makes no failed request, and that its scripted press and typing land. "No failed request" and "no console error" are why [B03] and [B08]'s fix come first.

**[B06] The check compares the engines with each other, not with a recorded baseline.** A page passes when all three engines do the same thing. A baseline file would be one more generated thing to keep current, and the claim the showcase makes is that the engines agree.

**[B07] The check runs in `just ci-full`, not `just ci`.** Three engine launches over 98 pages is a slow layer, and the fast lane should not need Playwright's browser downloads. A WebKit-only pass in `just ci` is not added now; it can be once the full check has stayed green.

**[B08] The driver picks an honest target, so the check carries no list of known noise.** It presses the first button that is enabled and can act, types into the first field that accepts text, and waits on the change it expects in place of a fixed 300 ms. The readings of [F07] and [F04] should then disappear. One that does not is a real difference between engines and falls under the same rule as [B01]: fixed here.

**[B09] The markdown engine's deprecation warning is fixed in the standalone entry** ([F08]), because the check asserts a clean console.

**[B10] The check records to the test ledger.** It is a declared runner, one unit per engine and page, so its block reports as it runs and `tugtool test last --failures` names the red engine and page. The raw JSON readings stop being an artifact anyone keeps.

**[B11] The report is brought up to date.** `briefs/gallery-standalone-report.md` gains a dated note of what this arc changed: which pile the three editors are in, and that the check now holds the readings. It is not rewritten.

---

## Open Questions {#open-questions}

- **Whether real typing fails in Firefox** ([F02]). It decides whether [B01] is a product fix or a driver fix, and it cannot be settled without running Firefox. The arc settles it first.
- **How Playwright's browsers reach the machine that runs `just ci-full`.** They are a download of some hundreds of megabytes. Whether the recipe installs them when absent or refuses with the command to run is the arc's to settle; the check must not fail silently for want of them.

---

## Non-goals {#non-goals}

- **A web host: stand-ins for tugcast's endpoints or the host's panels.** Rejected by [B02].
- **Mobile engines.** The claim is the three desktop engines the report measured.
- **The exported site's pages in `tug-site`.** `showcase-site-pages` is building them. This check runs over the gallery build in this checkout.
- **A recorded baseline of readings.** Rejected by [B06].
- **A cross-engine step in the fast lane.** See [B07].
- **Showcase pages for the editors, the file chooser or dictation.** They belong to the remaining public-tier pages.

---

## Exit {#exit}

**An arc, `cross-engine-check`.** A first shape:

1. Settle whether real typing fails in Firefox's CodeMirror editors, and fix whichever of the product or the driver is at fault ([B01]).
2. Stop the connectionless fetches and the prompt entry's warning, and fix the markdown engine's start ([B03], [B09]).
3. Teach the driver to choose an honest target and to wait on the change ([B08]); fix any difference between engines that remains.
4. Turn the driver into the check: the assertions of [B05] and [B06], declared as a runner that records to the ledger ([B10]), in `just ci-full` ([B07]).
5. Note what changed in the report ([B11]).

Step 4 lands last among the code steps, since the check is red until the first three are done.
