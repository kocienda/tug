<!-- tug-brief: 6f947e9c -->
# The compositor at rest

**Purpose:** WindowServer spends a third of a core on a Tug that is doing nothing, and what Tug asks it to composite grows with layers and pages nobody can see. This brief settles the rule those are cut by. Which ones are cut first waits on a finding that does not exist yet.

---

## Purpose {#purpose}

From the reporter's readings: "At rest, WindowServer used ~33% of a core and the GPU ~23%, while the deck reported 0 rendering updates/s and no animations. What is being composited at rest is unexplained." And from 2026-09-27, the user on an earlier form of the same cost: "We should be paying *zero* for this content not on screen."

The shared report and findings are in `briefs/constrained-mac-brief.md`, cited here as direction [F01] to [F10] and [B01] to [B04]. **This brief is written before its gate.** `briefs/fullscreen-stall-cause-brief.md` ends by writing its finding here; until then the evidence below is what the code shows could cost, not what was measured to.

---

## Evidence {#evidence}

**[F01] Pages nobody sees keep painting at the display's rate** — direction [F07]. Each case in `applyVisibility` has a stated reason: a page loaded into a hidden view runs no frame callback, so a body not yet shown must paint to say it has painted; a parked body paints so the cut back finds its layer current; a tab sibling paints so a tab switch is immediate. **(verified by reading `tugapp/Sources/BodyViewController.swift:1002`)**

**[F02] Loops that can be on screen at rest** — the caret blink in a focused editor (`tugdeck/src/components/tugways/editor-kit/caret-layer.ts`), stepped with linear holds so Core Animation runs it; the arc lifecycle mark's breath (`tugdeck/src/components/arcs/arc-lifecycle-mark.css`) and the arc track's active cell (`tugdeck/src/components/tugways/tug-arc-track.css`) for any arc not stopped, including one waiting on the user. Each is an opacity loop the compositor runs. That each forces a composite of the whole stack above it at 120 Hz is inference. **(the loops were read by sweep)**

**[F03] Standing layers inside each page** — `will-change: transform` on every pane, permanently (`tugdeck/src/components/tugways/tug-pane.css`); two full-pane `mix-blend-mode` pseudo-elements per pane, at opacity 0 when the pane is focused, and a second pair in a body page (`tugdeck/src/body/body-page.css`). **(read by sweep)**

**[F04] Standing layers in the host** — direction [F06]: two full-window transparent web views with the cards between them, one empty full-window stage view per workspace, a ground view that fills and is not marked opaque, and finished reveal animations retained with fill forwards on four layers (`tugapp/Sources/MainWindow.swift:2719`). **(read by sweep)**

**[F05] The earlier at-rest work measured pages, not the window server** — `briefs/animations-zero-at-rest-brief.md` set the invariant as zero rendering updates at rest in a page. A deck can meet it and still have WindowServer compositing every frame, which is direction [F08]. **(verified by reading that brief)**

**[F06] The finding from `fullscreen-stall-cause`** — not yet written.

---

## Decisions {#decisions}

**[B01] The gauge is WindowServer's own share of a core with the deck still, and it should not differ from WindowServer's share with Tug hidden.** Read under direction [B01], fullscreen, with a caret in a composer and an arc waiting on the user, since that is the deck people leave open. This is the statement [F05] was missing.

**[B02] A page nobody can see does not paint, and each exception is bounded in time.** The three reasons in [F01] are real, so each keeps its page painting for as long as its reason holds and no longer: until a not-yet-shown body has said it painted, for a stated horizon after a workspace parks, and for the tab siblings the arc's readings show a switch actually needs.

**[B03] Nothing loops at rest that makes the window server composite.** A caret that blinks and an arc mark that breathes are wanted; a composite of the whole window 120 times a second to draw them is not. How each is drawn so that its cost is its own area, twice a second, is the arc's to find and read.

**[B04] A layer exists while it has something to draw.** The overlay page is present while it draws something. Inactive stages are hidden. A surface that fills is marked opaque. `will-change` is on a pane during its motion. A blend layer is on a pane that is receded. Finished animations come off their layers.

**[B05] The order of the cuts is the finding's ranking.** [B02] to [B04] are the candidates the code shows. The first arc step reads [F06] and orders them by what the switches measured; a candidate the finding shows costs nothing is dropped and named as dropped.

---

## Open Questions {#open-questions}

- **What the finding says.** If the cause of the fullscreen stalls is none of [F01] to [F04], this brief's decisions still stand for the at-rest cost, and the stalls get what the finding names, written here as a decision before the arc opens.
- **Whether a tab sibling needs to paint at all.** [B02] leaves it to a reading: the time to first frame on a tab switch with the sibling hidden.

---

## Non-goals {#non-goals}

- **Changing the shell-over-bodies architecture.** Shell, bodies and overlay stay three kinds of page (`tuglaws/shell-and-bodies.md`). This work changes when each is present and opaque.
- **Removing the caret blink or the arc mark's breath.** [B03] keeps them.
- **tugcast, the composer, and launch.** `briefs/background-work-diet-brief.md`.

---

## Exit {#exit}

An arc, `compositor-at-rest`, opened after the user has read the finding from `fullscreen-stall-cause`. A shape for its steps:

1. Read the finding and order the cuts ([B05]); take the before reading ([B01]).
2. Hidden pages and their bounded exceptions ([B02]).
3. The at-rest loops ([B03]).
4. The overlay page's presence, hidden stages and the opaque ground ([B04]).
5. `will-change` and the blend layers inside pages ([B04]).
6. Retained animations ([B04]).
7. The after reading at rest, and the fullscreen matrix's worst cell again with the recorder.
8. The doctrine: the at-rest invariant in `tuglaws/animation-doctrine.md` gains the window server's reading.
