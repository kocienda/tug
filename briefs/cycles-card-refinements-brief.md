<!-- tug-brief: f8e5473f -->
# The Cycles & Arcs card sees every project, moves once per press, and can be reordered

**Purpose:** After the card became one accordion (`ecad0d2a1`), three faults showed in use. At launch it shows nothing from workspaces not yet visited. Every press judders. And its sections cannot be put in the order the user wants.

---

## Purpose {#purpose}

The user's reports, after joining `cycles-card-accordion` and relaunching:

> Where are my existing/open arcs?
>
> When I relaunch, the app *does not* visit inactive workspaces. Once I visited them manually, the cycles and arcs populated. Maybe the app should visit these workspaces to find the arcs it contains?
>
> Also, the *animate on beat* looks terrible. A judder-fest.
>
> Also, I can't reorder the items in this accordion? Really? I should be able to do that!

A fourth report, that a line's trailing **Ready** was cut off, is fixed in the base checkout and is not this brief's [F06].

The user settled the three remaining issues in conversation. For the first, they took the read-only registration over visiting: "Your plan is better. Let's do that." For the second: "rebuild it into one motion as you suggest". For the third: "implement". All three are one piece of work.

---

## Evidence {#evidence}

Paths are under `tugdeck/src/` unless they say otherwise, as of `ecad0d2a1`.

**[F01] The card's cross-project data comes only from projects with a mounted Session card.** `ChangesetAllFeed` (`tugrust/crates/tugcast/src/feeds/changeset_all.rs`) enumerates `WorkspaceRegistry::project_dirs()` on each recompute. A project enters the registry through `get_or_create` when a session card binds to it (`tugrust/crates/tugcast/src/feeds/workspace_registry.rs`). The card projects its cycles, loose arcs and closed cycles from that snapshot (`projectArcsCard` in `components/arcs/arcs-projection.ts`). **(verified)** by reading. The user saw the consequence: with workspaces unvisited after a relaunch, the card held only Completed, and visiting them filled it in. At the time, `buckaroo` held two open cycles and `liven` one (`tugtool cycle list` in each).

**[F02] The registry already has a hold that is not a session.** `acquire_for_browse` marks an entry `browse_only`, which shares refcounting with the session path and keeps the entry out of `project_dirs()`. A browse hold is promoted to a full one when a session acquires the same directory, never the reverse. **(verified)** It is the shape a second kind of hold would take, with the opposite answer to `project_dirs()`.

**[F03] The shell can name the project of every card in every workspace without mounting it.** `cardIdentity` (`lib/card-identity.ts`) answers for any card id, mounted or parked, from the registration's live or parked identity, and carries `projectDir`. Its stated invariant is that a card says what it holds "in every workspace, from the first frame after boot, whether or not anything of that card is standing". **(verified)**

**[F04] A press on the card runs two motions in two pages, out of phase.** The accordion animates a section's height in the card's own page with CSS keyframes (`tug-accordion-expand` and `-collapse` in `components/tugways/tug-accordion.css`). `useRailFit` (`components/tugways/use-rail-fit.ts`) asks the shell for one height in the press's frame, and the settle engine tweens the rail frames on the section's duration and easing (`roomOnSection` in `components/chrome/settle-engine.ts`). The arc's own sample, in the `ecad0d2a1` message: the frame "moves in about 185 ms but starts 130 to 150 ms after the press, because the shell resizes the card's own page first". So the section is most of the way open inside the old frame before the frame starts, and the page resize lands while the section is moving. A fit that would move the card's top waits for the sections' animations to finish and then moves the frame: two movements for one press. **(verified)** by reading and from the arc's sample. The user's verdict: "A judder-fest."

**[F05] There is a reorder primitive, and the card does not use it.** `useBlockReorder` (`components/tugways/block-reorder.ts`) makes a whole row the handle. It arms on a pointerdown off a control and engages past a distance threshold, so the row keeps its click below it. It carries a block of rows as one, shifts the siblings and shows `BlockDropCaret`, and commits one store write on drop. The Cards and Jots cards use it. **(verified)**

**[F06] A line's trailing state was clipped because accordion triggers could not shrink.** `.tug-accordion-trigger` and `.tug-accordion-trigger-content` are flex items with no `min-width: 0`, so an arc's title never elided and the row overflowed past its **Ready**. The two rules are added in the base checkout's working tree, uncommitted. The fix is not built or app-tested; the card's style census samples neither element. **(verified)** by reading.

**[F07] What is open on the card is held and saved in one record.** `ArcsOpen` (`components/arcs/arcs-open.ts`) holds the outer sections flipped from their start, every nested accordion's open set, and the hidden maps. It is kept through component state preservation, and the fitted height is saved beside the rail's shares. The outer sections are drawn in projection order: cycles, Arcs, Shelved, Completed, Dropped. **(verified)**

**[F08] The host already shows a resized card's page only through its moving frame, and the frame waits for the page to go quiet.** Every rail fit that changes the card's height is a *solving crossing*: `planCards` (`lib/card-plan.ts`) gives the resized card a `crossing` at its landing size and marks the plan `solves`. `BodyBeatsRunner.run` (`tugapp/Sources/BodyBeatsRunner.swift`) then holds the container at its first rect and tells the page `bodyCrossing` `begin` with `solve`. `crossingReady` sets the web view to the landing size once, top-left pinned in the flipped `BodyContainerView`, which clips to its bounds (`masksToBounds`), so the container's bounds track shows the page only as far as the frame has reached. The plan starts when the page says `crossingSolved` (`body/crossing-solve.ts`), which it says on the first frame with no `ResizeObserver` delivery and no React commit, or at the host's 600 ms guard. Recorded on the built card, frame by frame in both pages (`tests/app-test/at0915-cycles-card-press-frames.test.ts`, `--tug-timing` 1, ms from the press):

| Press | Section moves in the card's page | Page resized | Frame moves |
|---|---|---|---|
| Tile opens a line (grow) | at once, in one frame | 65 | 165 → 352 |
| Same tile closes it (shrink) | at once, in one frame | 44 | 161 → 328 |
| Name line folds the cycle | 24 → 191 (accordion keyframes) | 74 | 275 → 442 |
| Name line unfolds it | 19 → 202 | 69 | 285 → 452 |
| Tile opens a line, no room | at once | none | none; reveal scroll 49 → 149 |

In every case the frame moved in one run with no stall and a last step under 2.1 px, so the judder is not inside the frame's tween. It is two motions in sequence. The card's content changes at the press, inside the old frame, and the frame follows 100 to 190 ms later. A header press shows it whole: the frame starts only after the section's own animation, about 170 ms, ends, because each animated frame delivers `ResizeObserver` entries and the solve waits for a frame without one. On a shrink the page takes its smaller landing size at 44 ms, so for the 120 ms before the frame moves everything below the landing height is gone while the frame still stands over it. **(verified)** by reading and by the recording.

---

## Decisions {#decisions}

### Every project, from the first frame

**[B01] The shell tells tugcast the projects of every saved workspace, and tugcast holds them for reading only.** The shell reads each card's project with `cardIdentity` [F03], across the active workspace and every parked one, and sends the whole set whenever it changes. tugcast acquires each as a new kind of hold beside the session's and the browse hold [F02], one that is listed in `project_dirs()` and binds no session, starts no Claude process and mounts nothing in the shell. So the card's data holds every project's cycles and arcs from launch [F01]. The user chose this over visiting each workspace at launch, which would mount every card in every workspace to learn what one card needs to read.

**[B02] The held set is the shell's statement of what remains, and tugcast reconciles to it.** A project left out of a new set has its read hold released. The entry goes when its last hold goes, a session's included, under the registry's existing refcounting. Sending the same set twice changes nothing. A workspace deleted, or its last card on a project closed, takes that project out. A project's read hold never demotes or ends a session's hold on it.

### One motion per press

**[B03] A press on the card is set up, then moved once, then landed.** Every cost is paid before the first frame: the React commit of the new open set, the section's layout at its end state, and the card page's resize. Then one tween in the shell moves the card's frame and its neighbours, and nothing lands inside it. This replaces the two out-of-phase motions of [F04]. It is the user's standing rule for motion: pay the work up front, and never judder or pause mid-motion for work that could have been planned.

**[B04] When the rail moves the frame, the frame is the motion and the section does not animate its height.** Opening: the section stands open at its full height, under the frame's edge, before the move, and the frame's bottom edge travels down to reveal it. Closing: the frame travels up to cover the section, and the section collapses when the move lands, under cover. The chevron still turns, on the same duration and easing as the frame. *Resolved in building: the card is a whole card, so the host shows its move as a picture of the card split at one row, and a picture cannot turn a chevron; the chevron turns at the press, so the picture and the page agree on it at the land. How the section is revealed and covered is the split, below.*

**[B05] When the frame does not move, the section's own animation is the one motion.** This is the case when the card has no room to grow, stands alone on its rail, or is loose. The accordion animates as it does elsewhere in the app.

**[B06] A scroll the press needs moves with the frame, never after it.** If a press must scroll to bring what it opened into view, the scroll is set before the move or runs on the same tween. A press never ends in a second movement.

**[B07] There is no beat.** A fit that moves the card's top edge is the same single motion as one that moves its bottom. The pressed header travels with the card's top, which happens only when the members below are at their floors. The shell still pays a fit from below first. This reverses `briefs/cycles-card-accordion-brief.md` [B13] and [B14] and the "waits the beat" rule `ecad0d2a1` wrote into `tuglaws/cycles.md`, and the reversal is written there. It is my reading of "one motion", and the user did not rule on it separately.

**[B08] The verdict is a frame recording on the built card.** Before and after the change, a passive frame recorder reads a press that grows the card, one that shrinks it, and one with no room. Pass means one movement per press, no gap over one frame mid-motion, and no snap at the land. Figures are tuned only after the recording shows the construction is right.

### Reordering

**[B09] The open cycles and the Arcs section can be dragged into any order among themselves.** The card uses `useBlockReorder` [F05]. A section header is the handle. A press below the threshold still toggles the section, and a drag carries the section with whatever is open under it. Shelved, Completed and Dropped stay at the foot in that order. A cycle's arc lines keep their number order, because that order is the cycle's own.

**[B10] The order is saved with what is open.** It is kept in the same preserved record as `ArcsOpen` [F07] and restored at relaunch. A cycle the saved order does not name (new, or newly visible after [B01]) stands at the top in projection order, so new work is seen first. A named cycle that has closed or been shelved drops out of the order, and its place is kept if it comes back. The new-cycles-at-the-top rule is my default and was not put to the user.

**[B11] Reordering has a keyboard door and a menu door, not only a drag.** Each cycle's options menu gains Move Up and Move Down, and the card's keyboard cursor moves a section with the same chords the Cards card uses for its rows. A drag is never the only way to do something.

*Resolved in building: the Cards card has no chords for its rows, so there was none to share. The chord is ⌥↑ / ⌥↓ on the card's accordion, read by the accordion itself while the cursor is on a header that moves, and bound in no registry: ⌃⌘↑/↓ is Move Card in Slot, a menu chord that would move the card itself, and ⌥⌘ arrows move the keyboard between cards, while a bare ⌥ arrow means nothing on a header. Arcs has no options menu, so it moves by drag or by the chord; the menu's rows are the pointer's door, since a header's controls are not keyboard stops. A move by menu or chord slides the sections with the drop's own settle.*

---

## Open Questions {#open-questions}

None open. How a body page is clipped to its frame while the frame tweens was read, and is [F08]. The answer: the page can be made its end height first and shown only through the moving frame, and the host already does that. It decides the mechanism of [B04] as follows.

*Revised in building.* The bullets first written here planned a crossing without `solve` for an opening and the `keepsPage` path for a closing. Reading `BodyBeatsRunner.run` further showed both are wrong for this card: every placed card is *whole* (its page draws its pane's chrome), and a whole card that changes size takes its new size only under a cover, a snapshot of its last frame, split at a row the page names (`readCrossingAnchor` in `lib/crossing-band.ts`). The head above the row hangs from the card's top and the tail below it rides the moving edge (`rideSplit`), and a whole card kept to the land with no cover would show its bottom chrome standing still while the frame moved. So the mechanism is the cover's split, and what the card controls is what the picture shows and where it splits:

- **The hold.** When the fit moves the frame, the one section the press changed is held as it stood before the press, in the press's frame: a section's own accordion animation paused at its start, a line drawn new held at no height, or a copy of a line the press removed standing where it stood. The card asks in the same frame. The host takes its picture of the pre-press card and tells the page `begin`; the card sets the section at its end under the picture, and a needed scroll with it.
- **The split.** The card marks the held section (`data-crossing-split-after`, or `data-crossing-split-before` on the row below a removed line) and the page names that row as the split. Opening, the rows below the section ride the edge down and the page between reveals it; closing, they ride the edge up over it. When the card shows everything in both forms, what lies below the row is the same distance from the bottom in both, so the land changes nothing. A press that changes several sections draws them at once and splits at the scroller's bottom, as before.
- **Verdict.** The `at0915-cycles-card-press-frames` recording, taken again: for every press that moves the frame, one run, no stall inside it over a frame and a half, no snap at the land, and the section in the card's page taking its end in one frame, under the picture, rather than animating. The section's change in the page now comes before the frame's first move, by the solve's quiet frame, and is not seen, because the picture stands over it.

---

## Non-goals {#non-goals}

- **Visiting every workspace at launch.** Rejected by the user in favour of [B01]: it mounts every card in every workspace and spawns their pages to learn what one card reads.
- **Reordering arc lines inside a cycle, or the foot sections.** A cycle's numbering is its order, and the foot is the card's record of work out of view.
- **Retuning durations and easings before the construction is fixed.** [B08] measures first.
- **Changing the Session card's cycle shade.** It keeps `cycle-adjust` and its own motion.
- **Other rail cards adopting the fit.** `useRailFit` stays general, and only this card uses it.

---

## Exit {#exit}

**An arc.** One arc carries all three changes, as the user asked, in this order:

1. **Every project** [B01], [B02]: the read hold in `WorkspaceRegistry` with its unit tests, the shell's set from `cardIdentity` and its message, and the card showing a parked workspace's cycles at launch.
2. **One motion** [B03]–[B08]: the frame recording on today's build first, the reading of the open question, the rebuilt press, the law's reversal, and the recording again as the verdict.
3. **Reordering** [B09]–[B11]: the drag, the saved order, Move Up and Move Down, and the keyboard chords.

Step 1 is independent and can land first. Steps 2 and 3 both touch the outer accordion's headers, so 2 goes before 3, and the reorder's own lift and drop are built on the motion that step 2 leaves. The base checkout's uncommitted accordion clip fix [F06] should land before the arc opens, so the arc's worktree carries it.
