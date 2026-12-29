<!-- tug-brief: 56e5fa67 -->
# Session marks: a pulse that pulses, and one border

**Purpose:** The border round a session's dot, emblem and number caps the dot's pulse until it barely shows, and in the session atom that border stops after the number, so one session reads as two things. The user tuned a replacement in the Session Emblems mockup and accepted every default; this brief carries it to the product.

---

## Purpose {#purpose}

After living with the marks, the user reported that neither works:

- The dot, emblem and number "constrains the pulse of the dot in an undesirable fashion. I want to see this bordered element grow so we have more room". Inline in text the height has to stay, so there "reduce the overall size of the dot so its pulse is more fully realized".
- For the atom, "the entire colored border must extend to entire atom. The division I asked for is no good. Make this one bordered element that includes the name."
- Then, of the pulse itself: "we lost the amount of splash or expansion that we were getting from pulsing dots previously. I want that back. The pulsing dot needs to really pulse."
- "The circled number arcs are good as is, and should remain unchanged."

On the finished mockup: "you *nailed it* with these slider defaults. I didn't change any of them."

---

## Evidence {#evidence}

**[F01] The pulse was cut on 2026-12-19.** The change that fitted the pulse inside the pill and the capsule, `292b03b11`, made `tug-callsign.css` publish `--tugx-progress-pulsing-dot-emit-reach` at 0.9375 to 1.25. Left alone, a dot in a 16px box throws its ring to 1.75 times the box, 28px. Capped, it reaches 19px in the masthead and 15px in a Workspaces row. The atom was capped earlier, on 2026-08-31, and `292b03b11` tightened it from 4/3 to 5/4: 15px. **(verified)**

**[F02] With the cap removed the original pulse returns.** Rendered in a browser and frozen at the same instant, the mockup's proposed capsules and a bare, unbordered dot had the same ring, 26.2px, against 18.2px and 14.6px for the two capsules the product draws. **(verified)**

**[F03] Two of the accepted defaults are what the product already does.** Dot swell 1.5 and ring weight 1.6 are the small treatment's own `SMALL_PEAK` and the stylesheet's `pulse-weight` fallback. The 1.75 splash is its own `REACH_MAX`. Only the caps, the heights, the inline dot and the inline splash change. **(verified)**

**[F04] The accepted geometry.** Read from section 1 of `tugdeck/src/mockups/mockup-session-emblems.tsx` and its stylesheet. That revision was uncommitted when this was written, so the table is the record. **(verified)**

| | Masthead capsule | Workspaces capsule | Atom standing alone | Atom in text |
|---|---|---|---|---|
| Height | 32px (was 26) | 28px (was 22) | 26px (was 22) | 22px (same) |
| Dot, and its box | 8px in 16px | 8px in 16px | 6px in 12px | 4px in 8px (was 6 in 12) |
| Splash, times the box | 1.75 | 1.75 | 1.75 | 2.25 |
| Ring at its widest | 28px | 28px | 21px | 18px |
| Where the ring ends | 0.5px inside the border | the border's outer edge | 1px inside | 0.5px inside |
| Dot box to emblem | 6.5px | 4.5px | 5.5px | 5.5px |
| Emblem, number | 16px, 15px | 16px, 15px (was 14, 13) | 14px, 13px | 14px, 13px |

The lane's border is 1.5px everywhere, and a mark with no lane keeps the neutral 1px edge. The dot is centered in the left cap. In the atom the name stands 5px after the mark, with 10px of padding at the right end.

**[F05] A taller capsule needs a taller title line in Workspaces.** That row's second line runs under the capsule, so the mockup gives the title line the capsule's height. The mockup's row grew from 85.8px to 95.6px. The masthead row did not grow at 30px; its other lines hang beside the capsule. It was not measured at the final 32px. **(verified, except as said)**

**[F06] An inline atom at 22px does not move its text.** The second line of a wrapped sentence sat at the same offset with today's atom and with the proposed one. **(verified)**

**[F07] A law forbids a second atom size.** `tuglaws/entity-presentation.md`, *An atom's size is its surface's register, never a call site's choice*, holds one row, and records that a 24px second row was retired on 2026-09-04: a per-call-site `register` prop let the same session stand at two heights in sibling surfaces with nothing checking it. `at0513-atom-surfaces-one-height` measures 22px on the Arcs card, the ARC placard, the Changes shade, the arc receipt and prose. In the first four the session atom sits on a line beside an arc's atom. **(verified)**

**[F08] The same law and three tests require 2px of air round the ring.** The law's *A mark inside an enclosure is sized by its envelope* paragraph, `atom-register.test.ts`, `at0985-tug-callsign-draws` (`ringContained`) and `at0619-session-dot-overlay` (reach 5/4) all hold the cap this work removes. `at0985` also asserts the inner stadium (`atomFlush`). **(verified)**

**[F09] The atom is drawn by two renderers.** The live pill is `session-identity.css` with `tug-callsign.css`. The composer's chip is a canvas bake, `ATOM_CALLSIGN` and `callsignMarkLayout` in `tug-atom-img.ts`, with a live dot laid over it by `session-dot-layer.tsx`. Both are inline atoms, and both draw the inner stadium today. **(verified)**

**[F10] Other marks read the atom's dot size.** `--tugx-atom-dot-size` (6px) also sizes the commit atom's static ring (`tug-commit-atom.css`) and a mark in `tug-completion-menu.css`. **(verified)**

**[F11] `markRingEnvelope` treats a reach above the automatic one as no longer a pulse.** It takes the smaller of the two, while the stylesheet paints whatever reach is published. The inline 2.25 is above the automatic 1.75, so today's arithmetic would report 14px for a ring that paints at 18px. **(verified)**

**[F12] The pill's hover replaces its border color** with a mix of the text color (`session-identity.css`). On a border that is the lane's color, that would drop the lane on hover. **(verified)**

---

## Decisions {#decisions}

**[B01] The marks take the numbers in [F04], exactly.** The user tuned for them and accepted them unchanged. A number that cannot be held in the product is reported, never quietly adjusted.

**[B02] The dot's pulse is not capped by the border round it.** The enclosure is sized for the pulse instead. This reverses the 2px clearance rule and `292b03b11`. What replaces it is weaker and still checkable: at its widest, a ring ends no further out than its border's outer edge. The Workspaces capsule meets that exactly. The law, the module comments and the tests that hold the old rule change in the open, each saying it was reversed and why.

**[B03] The atom has one border, round the dot, the emblem, the number and the name.** It is the lane's color at 1.5px when the session runs an arc on a cycle, and the neutral edge otherwise. The callsign inside draws no stadium of its own. An arc's `^name`, where an atom shows one, is inside the same border. Hover keeps the lane's color. The dashed missing pill and the muted elsewhere pill keep their looks.

**[B04] There are two atom sizes, and the surface decides which, never a call site.** This reverses [F07]'s single row, narrowly. An atom *stands alone* when it is the value of a labeled row holding nothing but session atoms. Today that is the Session fact in the Cycles & Arcs card and the ATOM row of the masthead's popover. Those take 26px. Everywhere else, including every line where a session atom sits beside text, an arc or a commit, it is 22px. The host surface publishes the register, there is no `size` or `register` prop, and a test names the hosts that publish it. That is what the retired second row lacked. `at0513` keeps its 22px assertion on all five surfaces.

**[B05] The composer's baked chip matches the live inline atom.** One border, the 4px dot, the same gaps, and a dot overlay with the same 2.25 splash. A session must not change shape when a message is sent.

**[B06] Only the session's dot shrinks inline.** The commit's ring and the completion menu's mark stay at 6px. They do not pulse, so nothing is gained, and the user did not ask for them to change.

**[B07] The unconnected Workspaces row and the loose session follow their capsule.** Both wear the same capsule with no lane, so they take the same height and pulse. Rows in one list would otherwise start their titles at different heights.

---

## Non-goals {#non-goals}

- **The circled numbers.** The cycle map's 28px tiles, their badges, and the lane disc in the Cycle:Arc shade are right as they are.
- **The step list's own cap.** `arc-step-list.css` caps its pulse at 1.3 so it does not reach the dot in the row below. That bound is a neighbor, not a border, and stays.
- **Bare dots.** Line-tier dots, tool headers and status cells were never capped and do not change.
- **Pulse controls in the product.** The sliders were for choosing the numbers.
- **Clipping the ring at the border.** It would hide the travel this work exists to restore.
- **26px for every atom outside a sentence.** On a line with an arc's or a commit's 22px atom it would bring back the mismatch [F07] records.
- **Deleting the Session Emblems mockup.** It is the reference while this is built. Retiring it afterward is the user's call.

---

## Exit {#exit}

**An arc.** Its steps, in the order they depend on each other:

1. **The register and the pulse.** The two atom rows and their dots, the inline splash, the session's dot size separated from the static marks' ([F10]), and an envelope calculation that is honest above the automatic reach ([F11]), with the unit tests restated to [B02].
2. **The capsule.** 32px and 28px, the caps removed, the gaps from [F04], and the Workspaces title line.
3. **The live atom.** One border, both sizes, hover, and the two hosts that publish 26px.
4. **The composer's chip.** The bake and its dot overlay, matched to step 3.
5. **The record.** `tuglaws/entity-presentation.md` and `tuglaws/cycles.md`, the gallery's callsign and atom pages, and the app-tests in [F08] restated to the new guarantee, plus one that holds [B04]'s list of hosts.

The verdict includes a look at all four marks pulsing in the real Tug.app. The mockup was only ever checked in a browser.
