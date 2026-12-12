<!-- tug-brief: 6d2b426c -->
<!-- brief-skeleton v1 -->

# Retire the design spikes

**Purpose:** `tugdeck/src/spikes/` holds 32 design spikes whose surfaces have all shipped. They are 24,000 lines the library work would otherwise have to carry, count and keep compiling.

Shared findings and the behaviour rule are in `briefs/component-library-refinement-brief.md` (the direction brief).

---

## Purpose {#purpose}

Asked whether the spikes could go, the user answered: "We can retire the spikes. There are none outstanding now."

---

## Evidence {#evidence}

**[F01] The spikes are 32 TSX files and 29 stylesheets.** 17,032 lines of TSX and 7,206 of CSS under `tugdeck/src/spikes/`. **(verified, by count)**

**[F02] They load through the maker tooling.** `tugdeck/src/card-kinds.ts:73-79` imports the gallery, spike and fixture registrations together, and `spikes/spike-registry.tsx` registers the spike cards. **(verified)**

**[F03] Library code is imported by spikes, and one spike was added the day before this brief.** `git log` shows `1ee085901` (2026-12-11) adding the arc-lanes spike and `60f624735` (2026-12-12) touching the directory. Some primitives count spikes among their few importers: `tug-slot-layout`, `tug-popup-list`, `tug-slider`. **(verified)**

**[F04] Spike stylesheets import library CSS.** `masthead-frame.css` and `tug-pane.css` are imported by spike stylesheets (`spike-light-chrome.css`, `spike-commit-surfaces.css`, `spike-card-chrome.css`). **(verified, by search)**

---

## Decisions {#decisions}

**[B01] Every file under `tugdeck/src/spikes/` is deleted, with the spike registry, its loader in `card-kinds.ts`, and the Maker menu's spike items.** The user confirmed none is outstanding, including the two most recent ([F03]).

**[B02] A restored pane that held a spike card must fail soft.** `card-kinds.ts:67` notes that a missing registration loses every restored gallery or spike pane. The arc reads what a saved layout naming an unregistered spike kind does today and keeps that path working; a saved spike pane disappearing is the intended result.

**[B03] Anything left with no importer once the spikes are gone is reported, not deleted here.** A primitive whose last consumers were spikes is `library-boundary`'s call, under its own rule for unused components.

**[B04] This is maker tooling, outside the behaviour rule.** Direction [B06]. Nothing a user of the shipped app sees changes.

---

## Non-goals {#non-goals}

- **Keeping any spike as documentation.** The shipped surface is the record.
- **Touching the gallery or the fixtures.** `gallery-conformance` owns the gallery.

---

## Exit {#exit}

An arc, and a short one. Delete the directory, the registry and the loader branch; remove the menu items; search for the string `spike` across `tugdeck/`, `tugapp/`, `tests/` and `tuglaws/` for references and `@covers` lines that no longer resolve; run `just app-test-covers-check` and the fast lane; list the newly orphaned modules for [B03].
