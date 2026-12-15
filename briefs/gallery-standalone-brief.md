<!-- tug-brief: 99633288 -->
# Standalone gallery: build it, and measure it in three engines

**Purpose:** Nobody knows what happens when the component library runs outside Tug.app. Build the gallery pages as a page of their own, load it in Chrome, Firefox and WebKit, and turn "might run into trouble" into a list.

The shared findings and decisions are in `library-showcase-brief.md`; this brief cites them as `[F..]` and `[B..]` of that brief where it says "direction".

---

## Purpose {#purpose}

The user: "I understand that we might run into some trouble about how tied to WebKit we are with our components. How can we address this?" The answer offered was a measurement, "That turns 'might run into trouble' into a list", and the user's reply was "yep. Let's do this".

---

## Evidence {#evidence}

**[F01] The engine tie looks light and the app tie is real** (direction [F02], [F03]). The estimate is by grep; no page has been loaded in another engine. **(not measured)**

**[F02] A gallery page reaches for the app's context.** `tugdeck/src/components/tugways/cards/gallery-checkbox.tsx` binds its checkboxes through `useResponderForm` and the responder chain, as every app call site does. A standalone page therefore has to supply at least a responder chain and a theme. **(verified, read for one page; the other 98 were not read)**

**[F03] There is no standalone entry point today.** The gallery appears in `tugdeck/src/card-kinds.ts` and `tugdeck/src/card-registry.ts` as a card kind. **(by grep; the registration was not read)**

---

## Decisions {#decisions}

**[B01] The standalone gallery is one build of the existing gallery pages with no deck and no tugcast** (direction [B03]). It mounts each page under the smallest set of providers that page needs, with the real theme stylesheets and fonts. The gallery pages themselves are not rewritten for it.

**[B02] Its first job is the measurement.** The arc loads every gallery page in Chromium, Firefox and WebKit and records, per page and per engine, whether it mounts, what it logs, and what a scripted press or keystroke does where the page has one.

**[B03] The arc's deliverable includes a report.** It names every break with its page, engine and cause where known, and sorts each primitive into one of two piles: runs on the web, or does not. A primitive that draws but needs the host to act (a native panel, dictation) is in the second pile and the report says it draws.

**[B04] The arc fixes only what stops the build or the mount of the page as a whole.** A break in one primitive in one engine is reported, not fixed here; the fixes are the promised cross-engine piece, scoped from this report.

**[B05] Loading three engines needs a headless browser as a development dependency.** Playwright is proposed: it drives all three, and it is Apache-licensed, which the project's no-GPL rule allows. It is a development dependency only and nothing in the bundle carries it.

---

## Open Questions {#open-questions}

- **How much provider context a gallery page needs.** [F02] is from one page. If many pages need the deck manager or a connection, the arc has to choose between stubbing those and leaving the pages out, and the report says which it did.
- **Where the standalone entry lives.** `tugdeck/src/gallery-standalone.tsx` was proposed; the arc may find a better home.

---

## Non-goals {#non-goals}

- **Fixing cross-engine breaks.** See [B04].
- **A standing cross-engine check in `just ci`.** It belongs with the fixes, once there is something green to hold.
- **The site embedding.** The demo bundle's export is `library-docs-export`.

---

## Exit {#exit}

**An arc, `gallery-standalone`.** A first shape:

1. Add the standalone entry and its build, with the providers a gallery page needs.
2. Get every gallery page mounting in WebKit, the engine the app uses.
3. Load the same build in Chromium and Firefox and record what each page does.
4. Write the report: the breaks, and the two piles.
