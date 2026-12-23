<!-- tug-brief: 4d2dcc7b -->
# Tug takes slim as a Swift package, and `tugslim` goes

**Purpose:** Tug carries a whole copy of slim, 96,826 lines, to draw the ground behind its cards. Slim is now a project of its own, so Tug should name the version it wants and hold none of it.

---

## Purpose {#purpose}

The user's words: "Let's use this Swift Package Manager approach … Let's give slim what it needs, then trim down Tug to take what it needs from slim... which probably means doing away with `tugslim` completely, yes?" Yes.

It must cost a developer nothing. The question this began with was what someone who builds Tug from source would have to do once Tug depends on slim, and the answer has to be: what they do now.

This replaces `briefs/tugslim-trim-brief.md`, which would have kept a small frozen copy in Tug until a later adoption. What slim itself needs first is `briefs/slim-package-brief.md` in `kocienda/slim`.

---

## Evidence {#evidence}

**[F01] Tug already gets a library this way.** `Tug.xcodeproj` names Sparkle by address and version, `xcodebuild` fetches it, and the committed `Package.resolved` pins the commit. No recipe or document asks a developer to do anything for it. **(verified, read from the project)**

**[F02] The app uses slim in one place.** `tugapp/Sources/BodyStages.swift` draws the active workspace's ground with one `SlimView` and `slim_canvas_draw`. `tugapp/Sources/Tug-Bridging-Header.h` exists only to import slim's headers. **(verified)**

**[F03] The package draws the same ground.** A scratch package made from slim, used by git URL from a small Swift app, drew the ground byte for byte as `libtugslim.a` does, built by SwiftPM and by `xcodebuild`. It was not tried inside `Tug.xcodeproj`. **(verified, as far as that)**

**[F04] The app does not strip dead code, and slim makes that matter.** `DEAD_CODE_STRIPPING` is `NO` for the Tug target in Release. The small app came to 2.6 MB without stripping and 117 KB with it. Today's archive avoids this, since the linker takes only the objects it needs. **(verified)**

**[F05] What else in Tug knows slim.** **(verified, by grep)**

- `tugapp/Tug.xcodeproj`: the "Check libtugslim" phase, the header search paths and the linker flags, in the app and test targets.
- `Justfile`: the slim recipes, the library's build before the app's in three recipes, `test-slim` as the one lab lane of `ci-full`, and `tugslim/scripts` in the shellcheck list.
- `tugrust/scripts/build-release-inputs.sh` and `tests/build-info/test-info-plist.sh`: both build the library.
- `scripts/lint-checks.sh`: the token and icon staleness checks.
- `.tugtool/config.toml`: the lab runners and the `slim` surface.
- `scripts/lab/`: `lab-slim`, `lab-slim-matrix`, `guest-slim`, and slim's parts of `lab-lib.sh`. The rest serves Tug's app-tests.
- `tugdeck/`: the WebKit oracle, its two scripts, its page, its entry in `vite.gallery.config.ts` and its pixel tests.
- `THIRD_PARTY_NOTICES.md`: Lucide's entry names `libtugslim.a`.
- `.gitignore`, `CLAUDE.md`, and comments in `.github/workflows/`.

**[F06] The notices check refuses a Swift package it does not know.** `scripts/third-party-notices.ts` holds a table of them, with Sparkle alone in it. **(verified)**

**[F07] App-tests already cover the ground.** Sixteen files under `tests/app-test/` name `BodyStages.swift` or `tugslim`, three of them readings. `at0982-stage-ground-is-opaque.test.ts` is the ground's own. **(verified, by grep; not run here)**

---

## Decisions {#decisions}

**[B01] The arc opens once `kocienda/slim` has the tag `0.1.0` on GitHub.** Before that there is nothing to name.

**[B02] Tug names slim in `Tug.xcodeproj`, as it names Sparkle, and takes the `Slim` product alone.** Not a copy, a submodule, a fetch script or a sibling checkout: each was considered, and each asks something of every developer or leaves a second slim in Tug.

**[B03] The version is exact.** Slim's API still changes, so taking a new version is a commit somebody meant to make.

**[B04] Building Tug never needs a checkout of slim.** A fresh clone, the three `bun install`s and `just app-debug` make a running app, as now. The network is needed the first time a version is fetched, as it is for Sparkle.

**[B05] `tugslim/` is deleted whole, with everything of [F05].** Slim is developed, tested and demonstrated in its own repository. What is left in Tug is a package reference, an import, and one Swift file.

**[B06] The app strips dead code, and that is judged as a change to the whole app.** It is needed to keep slim's unused fonts and tables out [F04], and it reaches past slim: code found only by name at run time could be removed. Debug and Release are both built and run, and the size before and after is recorded.

**[B07] The WebKit oracle is deleted.** Slim is no longer judged against WebKit.

**[B08] The lab scripts Tug's app-tests use stay as they are, and so do the gates `lab-vm-1` and `lab-vm-2`.** Slim's repository takes the same two gates. `just ci-full` then has no lab lane, so its lab argument goes too, along with what the workflows and the release recipe say about it.

**[B09] Working on both at once is written down, and tried.** Somebody changing slim for Tug's sake builds Tug against their own clone of slim, without committing that. `DEVELOPING.md` says how, and the way it gives has been seen to work with `just app-debug`.

**[B10] The words follow the code.** `CLAUDE.md` loses *Slim is tested in the lab* and its repository row, and says where slim lives and how its version is raised. The notices gain slim, under MIT [F06], and Lucide's entry drops its slim paragraph if stripping does leave the icon table out of the app. Slim's briefs stay here as history.

**[B11] The ground looks and behaves exactly as before.** The app-tests that cover it are the verdict [F07].

---

## Open Questions {#open-questions}

- **Which way of using a local slim works from the command line?** Xcode lets a local package stand in for a remote one, but Tug's recipes drive `xcodebuild` on the project. The step for [B09] settles it by trying.

---

## Non-goals {#non-goals}

- **A trimmed copy of slim in Tug, even for a while.** That was `briefs/tugslim-trim-brief.md`. The package makes it work thrown away.
- **Slak in Tug.** Nothing in the app uses it yet. The first native card adds the product.
- **Faster drawing.** It comes with a later version of slim.
- **Returning the ground to Core Graphics.** `briefs/slim-canvas-brief.md` settled that slim draws it.

---

## Exit {#exit}

**An arc**, `slim-adopt`, after slim's `0.1.0` is on GitHub [B01]. A sketch of its steps, in order:

1. Name the package, import it, and remove the bridging header, the check phase, the search paths and the library's builds [B02], [B03].
2. Dead-code stripping, with both configurations built and run [B06].
3. Delete `tugslim/`, its recipes, and its lint, runner and surface declarations [B05].
4. Delete the oracle and slim's lab scripts, and the lab lane of `ci-full` [B07], [B08].
5. Tug against a local slim, tried and written down [B09].
6. The documents and notices [B10].
7. The verdict: a fresh clone builds with no slim beside it, and the ground's app-tests pass [B04], [B11].
