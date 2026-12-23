<!-- tug-brief: cb1ce925 -->
# Tugslim trimmed to what Tug draws with it

**Purpose:** Slim is moving to a repository of its own, `kocienda/slim`. Tug draws one thing with it, the deck's ground, and carries the whole of it to do so. This brief settles what stays in Tug until Tug adopts the new repository.

---

## Purpose {#purpose}

The user's words: "Eventually, `tugslim` should get retired and adopt *plain* `slim`. TBD. That said, can we trim down `tugslim` just to to parts Tug needs? No need to carry extra baggage for components it doesn't use, eh?"

---

## Evidence {#evidence}

**[F01] Tug's app uses slim in one place.** `tugapp/Sources/BodyStages.swift` draws the active workspace's ground with one `SlimView` and `slim_canvas_draw`. The bridging header imports `slim.h`, `slim_components.h`, `SlimRenderer.h` and `SlimView.h`. **(verified, by grep)**

**[F02] That takes 4,198 of 96,826 lines.** A program that makes the same view and draws the same canvas links nine objects: the display list, the canvas, the shadow, the renderer, its fonts, symbols and vectors, the view and the embedded shaders. The same files compiled by themselves, with no other slim source, build and run. **(verified)**

**[F03] What else in Tug knows slim.** **(verified, by grep)**

- `Justfile`: the slim recipes, and the build of the library before the app.
- `.tugtool/config.toml`: the lab runners and the `slim` surface.
- `scripts/lint-checks.sh`: the token and icon staleness checks.
- `scripts/lab/`: `lab-slim`, `lab-slim-matrix`, `guest-slim`, and slim's parts of `lab-lib.sh`. The rest serves Tug's app-tests.
- `tugdeck/`: the WebKit oracle, its script, its page and its pixel tests.
- `tugrust/scripts/build-release-inputs.sh` and `tests/build-info/test-info-plist.sh`: both build the library.
- `THIRD_PARTY_NOTICES.md`: Lucide's entry names `core/gen/icons.c`, which the app links.
- `CLAUDE.md`: the repository table and *Slim is tested in the lab*.

**[F04] The ground is already covered from the app's side.** Eight app-tests declare that they cover `BodyStages.swift` or `tugslim`, among them `at0982-stage-ground-is-opaque.test.ts`. **(verified, by grep; not run here)**

---

## Decisions {#decisions}

**[B01] Nothing is removed until the new repository stands.** The arc `slim-move` in `kocienda/slim` has joined, with its lab run green on macOS 15, 26 and 27, and is pushed. Until then Tug's copy is the only whole one.

**[B02] Tug keeps the files of [F02] and nothing more.** The display list, the canvas, the shadow, the renderer with its fonts, symbols, vectors and shaders, the view, their headers, and the script that builds the library. Slak, the other components, the icon and token tables, the gallery, demo, reference window, driver, readings and tools go.

**[B03] The kept sources are not edited.** They are the same files the new repository started from, and they are frozen: slim's development happens there. An edit here would be a second slim. `slim_components.h` therefore still declares components that are no longer built, which harms nothing, since nothing in Tug calls them.

**[B04] The kept code keeps its tests, and they run on the host.** The display list, canvas, shadow and pipeline tests stay, along with the canvas's fidelity check, cut to what the kept files can answer. They open no window and post no input, so the rule that slim is tested only in the lab, which exists for slak's readings, goes with slak. They join `just ci`.

**[B05] The WebKit oracle is deleted, not moved.** Slim is no longer judged against WebKit.

**[B06] The lab scripts Tug's app-tests use stay as they are.** Only slim's own go. The gates `lab-vm-1` and `lab-vm-2` keep their names, because the new repository takes the same two.

**[B07] The ground looks and behaves exactly as before.** The app is rebuilt and the app-tests of [F04] are the verdict.

**[B08] The words follow the code.** `CLAUDE.md`, the runner and surface declarations, the lint checks and the notices say what is left. Lucide's entry drops its slim paragraph, since the app no longer links that table; the deck's own use of Lucide keeps the rest. Slim's briefs stay here as history, since the new repository takes copies.

---

## Non-goals {#non-goals}

- **Tug adopting `kocienda/slim` as a dependency.** The user left it "TBD". It is the later work that retires `tugslim`.
- **Carrying improvements back.** The faster drawing reaches Tug with that adoption and not before. The ground is one still pattern and has no need of it.
- **Returning the ground to Core Graphics.** `briefs/slim-canvas-brief.md` settled that slim draws it.

---

## Exit {#exit}

**An arc**, `tugslim-trim`, after `slim-move` has joined in `kocienda/slim` [B01]. A sketch of its steps, in order:

1. Confirm the gate: the new repository's join, its lab verdict and its push.
2. Cut `tugslim/` to the kept files and shorten its build script [B02], [B03].
3. The kept tests on the host, in `just ci` [B04].
4. Remove the oracle, slim's lab scripts, its recipes, and its lint, runner and surface declarations [B05], [B06].
5. The documents and notices [B08].
6. The verdict: the app built in both configurations, and the ground's app-tests [B07].
