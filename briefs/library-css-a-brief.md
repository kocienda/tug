<!-- tug-brief: 444bc03b -->
# Library CSS, stage A: the session row in a title bar

**Purpose:** Three mastheads seat a session row in a pane's title bar, and to make it look right there the masthead frame restyles the row and its activity line from outside. This stage gives the row a masthead presentation of its own, so the frame seats it and stops repainting it.

---

## Purpose {#purpose}

CSS stage A of the roadmap in `briefs/component-library-baseline-brief.md`, the owed piece "session row in a title bar". The user, on the feature CSS that restyles library parts: "Let's get those exceptions down." The findings and shared rulings are in that brief; labels below prefixed *baseline* are its own. [B01] was put to the user and confirmed as proposed; the rest apply it and were made in writing this brief.

---

## Evidence {#evidence}

Paths are under `tugdeck/src/components/`. From `bun run census:reach` and `bun run census:tokens` after `library-names-5` joined, and a reading of each rule.

**[F01] The masthead reach is 16 selectors and 3 token overrides in two stylesheets.** `library-adopt-1` gathered the three mastheads' copies into `chrome/masthead-frame.css`, against `.tug-masthead-frame-row`, the class all three rows wear. True reach is now 9 selectors there, 7 in `tugways/cards/session-masthead.css`, and one each in `chrome/card-masthead.css` and `tugways/cards/session-identity-row.css`. **(verified, from the report)**

**[F02] The reach is four wants.** **(verified, read at each rule)**

| Want | Rules |
|---|---|
| **Chrome ink.** The title takes the pane's title colour, the description 85% of it, a stand-in description 60%, the activity line 65%, the activity's stand-in 45%, and the activity's trailing tape the full colour | five in the frame, one in the session masthead, and the frame's override of `--tugx-activity-line-activity-color` |
| **The controls reserve.** The name and description lines pad their end by the pane's measured `--tugx-pane-controls-width` plus a gap; the session tier gives the name line back its tape inset, and its description clears the tape instead | one in the frame, two in the session masthead |
| **The grab-dot field.** On a non-sidebar title bar the title stops growing and the grab handle takes the slack, with a gap before it | two in the frame |
| **The session tier's activity.** A two-line clamp on the activity, a line box that grows to it, the tape placed in the row's band rather than on the flex line, and the run's reserve against it | four in the session masthead |

The frame also overrides `--tugx-list-row-indicator-gutter`, the flush hover, pressed and selected-pressed backgrounds, to nothing, and `--tugx-session-row-dot-advance` and `--tugx-session-row-leading-inset`. **(verified, from the token report)**

**[F03] The row already has the masthead's parts.** `TugSessionRow` takes `grabHandle`, `activity`, `activityLine`, `sparkline`, `trailing` and `trailingReveal`, and has no `presentation`. `TugListView` takes `presentation?: "default" | "rail"`, the table's "List presentation" row. `TugActivityLine` takes `truncate`, `activity` and `trailing`, and no line limit. **(verified, from `tugdeck/scripts/component-surface.md`)**

---

## Decisions {#decisions}

**[B01] `TugSessionRow` and `TugActivityLine` take `presentation="masthead"`.** The presentation axis already names where a component is seated, `rail` being the precedent, and a row in a title bar is a third place. The row then owns its look there, as the library-use law's second clause requires (`tuglaws/library-use.md`). Rejected: a knob per ink step and per reserve set by the frame, which leaves the masthead's look assembled outside the row.

**[B02] The chrome ink is the row's own rules under the masthead presentation.** The steps, 100%, 85%, 60%, 65% and 45% of the title colour, become component-tier aliases in the row's and the line's stylesheets that resolve to the chrome title tokens in one hop ([L17]). The flush row's hover, pressed and selected backgrounds and its indicator gutter are nothing under it, which removes the frame's overrides of them.

**[B03] The controls reserve is a declared knob.** The pane measures its control cluster at run time, so the reserve is not the row's to know. The row offers `--tugx-session-row-end-reserve`, declared with an `@knob` line as the law requires, read by the name and description lines under the masthead presentation; the frame sets it from `--tugx-pane-controls-width`. The session tier's two adjustments (the name line giving back its tape inset, the description clearing the tape) become the row's own rules for a row with a sparkline, since the tape is the row's.

**[B04] The grab-dot field is the row's rule when it is given a `grabHandle` under the masthead presentation.** The title stops growing and the handle takes the slack. Whether the bar is a sidebar's stays the pane's fact; the row reads it as an attribute on its ancestor, which is placement-shaped context, not reach into the row.

**[B05] The two-line activity is `maxLines` on `TugActivityLine`.** The clamp, the growing line box and the tape placed in the row's band follow from a line limit above one. `maxLines` follows the spelling the list row already uses for a line limit (`titleMaxLines`, `descriptionMaxLines`).

**[B06] The three mastheads pass the presentation and stop restyling.** The frame and the session masthead keep only placement and their own elements. The census's true reach for the two stylesheets goes to zero, or each rule that stays is named in the arc with the reason it cannot move, and the token overrides of [F02] go.

**[B07] Nothing a user sees moves.** Baseline [B10]. The mastheads' app-tests and their gallery pages are the verdict, and the session row's gallery page gains the masthead presentation as a case.

---

## Non-goals {#non-goals}

- **The Cards rail's session rows.** They mount the same component in the rail, and their restyles are in CSS stage B.
- **The pane's title bar.** Only what it seats is in scope.

---

## Exit {#exit}

**An arc**, `library-css-a`, filling entry 9 of *Component library baseline*. A likely shape: the presentation prop on both components and its ink; the reserve knob and the tape adjustments; the grab field; `maxLines`; then the three mastheads moved onto it, with the census before and after as the report.
