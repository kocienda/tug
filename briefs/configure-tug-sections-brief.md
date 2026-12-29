<!-- tug-brief: 0fdc8a7c -->
# Configure Tug as groups of sections, with Log Out inside it

**Purpose:** Two engines, git and two code hosts have overloaded Configure Tug's checklist of step rows, the default project folder is still read two ways (issue 184), and logging out is a separate alert. A grouped, folding design was worked out as a mockup over fifteen rounds and confirmed; this brief settles how it reaches the product.

---

## Purpose {#purpose}

The user's report: "Having two AI engines and two git tool experiences has overloaded the ConfigureTug experience. It's too confusing now." They asked for expandable sections that give "better visibility and control over what they want and how they wish to configure Tug", for the Log Out… experience to come into Configure Tug, and for a clearer default project directory, with Tug suggesting paths: "We have not achieved the clarity I want for this" (https://github.com/kocienda/tug/issues/184).

One rule the user stated governs the whole design: "This tool *is not about hiding data or making assumptions*."

When asking for the rollout they added: "we should retire the old logout screen. We should keep the logout menu command in the Swift menu, but when the user selects it, they should go to the configure tug component, and the AI sections should be expanded."

---

## Evidence {#evidence}

**[F01] The confirmed design is a mockup on disk.** `tugdeck/src/mockups/mockup-configure-tug.tsx` and `mockup-configure-tug.css` hold the design the user iterated to and accepted ("I think we might be close", then the request to roll it out). It runs on a pretend machine with three scenarios and three ways in (first launch, later, log out). The mockup shows git as optional; [B05] overrides that. **(verified, read)**

**[F02] The real panel is a `TugWizard` of step rows.** `tugdeck/src/components/chrome/configure-tug.tsx` (1,159 lines) builds its rows on `TugWizard` under [D106], with Codex and `gh` rows from `codex-setup-rows.tsx` and `gh-setup-rows.tsx`, the folder row from `project-dir-row.tsx`, and copy from `configure-tug-copy.ts`. `TugWizard` is also used by `update-tug.tsx` and the gallery. **(verified, read)**

**[F03] Log Out is a separate alert with three callers.** `tugdeck/src/components/chrome/logout.tsx` confirms through `TugAlert` (`useTugConfirm`), interrupts live turns, sends the logout, and reports a timeout, a failure, or a login that remains. It is raised by `requestLogout` in `tugdeck/src/lib/logout-store.ts`, which is called from the Swift menu item `app.logout` (`tugapp/Sources/MenuBarBuilder.swift`, through `tugdeck/src/action-dispatch.ts`), from `/logout`, and from `session-card.tsx`. **(verified, read)**

**[F04] Opening Configure Tug on demand passes a gate that stops live turns.** `requestConfigureTug` in `tugdeck/src/lib/configure-tug-request-store.ts` is answered by `configure-tug-request.tsx`, which confirms and interrupts turns in flight before the panel opens. **(verified, read)**

**[F05] git is a row the user can skip today.** `configure-tug.tsx` stores a skip (`HOST_TOOLS_SKIP_DOMAIN`/`HOST_TOOLS_SKIP_KEY`, `putHostToolsSkipped` in `tugdeck/src/settings-api.ts`) and hides the git row once it is set, unless git is found. No other tool has a stored answer for whether it is in use. **(verified, read)**

**[F06] The folder store reads one folder at a time.** `folderStore` and `useProjectDirRow` describe the folder the user has chosen; nothing in tugcast finds candidate project folders or says what each holds. The mockup's list of found folders, and its "in the project you last worked in" way of opening a session, are invented product behaviour with no code behind them. **(verified for the absence in the files read; no wider search of tugcast was made)**

**[F07] Two core stylesheets were changed for the mockup and are already on `main`.** The commit that added the sections mockup, `1774119e0`, also changed `tugdeck/src/components/tugways/tug-accordion.css` (a larger, heavier chevron; the end chevron no longer overhangs its header and keeps a 6px inset when the header has no padding of its own) and `tug-radio-group.css` (every radio dot aligns to the top of its label). The end chevron is also used by `arcs/own-work.tsx`, `arcs/arcs-card.tsx` and `cycle-surface/cycle-rail.tsx`. Type check, build and the accordion unit tests are green; **no app-test has been run over these changes.** Eighteen app-tests touch accordions or radio groups. **(verified)**

**[F08] Sixteen app-tests cover the surfaces this replaces.** By their `@covers` lines: `at0440`, `at0441`, `at0598`, `at0627`, `at0817`, `at0836`, `at0866`, `at0867`, `at0930`, `at1002`, `at1004`, `at1011`, `at1012`, and three `at1014` files, plus the unit test `tugdeck/src/components/chrome/__tests__/configure-tug-copy.test.ts`. **(verified by grep of `@covers`)**

**[F09] Apple's guidance differs from the design in two places.** The Human Interface Guidelines put disclosure controls at the leading edge and reserve the destructive button style for actions the person did not deliberately choose. The design has chevrons at the right and a red Log Out in its confirm. **(verified, read from Apple's published guidelines)**

---

## Decisions {#decisions}

**[B01] Configure Tug is three groups that fold, each holding sections.** AI holds Claude Code and OpenAI Codex; Projects holds the projects folder; git and code hosts holds git, GitHub and GitLab. Each group is a `TugAccordion` section headed by an eyebrow label at the left, with one badge per section at the right saying where it stands, and the chevron at the far right. The badge is kept visibly apart from the label because it is a call to action and the label is a name. This is the mockup's `Panel` [F01].

**[B02] What opens by itself is what Tug cannot run without.** One group is always open when the panel comes up: the first that holds something required and unmet, or the first group when nothing is unmet. When a requirement is met, the group holding the next unmet one opens beneath it. A group holding only met requirements or optional things stays closed for the user to open. The user stated each part of this rule; it is what keeps a first launch from showing everything at once.

**[B03] Folding belongs to the accordion alone.** No switch and no inner chevron opens anything. Every answer inside a section is a button. The user ruled switches out by name.

**[B04] A section is the sheet's header in a frame.** `TugSheetHeader` carries the icon (its tone is the section's state), the title, the description and a Required or Optional badge; the content stands under the title; the buttons are in `TugSheetActions` at the bottom right. Sections and group headers are built as library components, not as private markup in `configure-tug.tsx`, by the graduation rule in `tuglaws/library-use.md`.

**[B05] Claude Code, the projects folder and git are required. Codex, GitHub and GitLab are optional.** Start (first launch) and Done (later) wait on the three required things and on nothing else. Tug cannot run on Codex alone, so Claude Code stays required. git being required reverses today's Skip [F05]: the Skip button is removed and the stored skip no longer hides the section or satisfies the requirement. The git detection order of [D171] is unchanged.

**[B06] First launch assumes nothing about an optional tool.** An optional tool is not in use until the user says so, even when it is installed and logged in. A section not in use says what Tug found ("Tug found Codex …, logged in as …") and has one button, Use X or Set Up X. A section in use shows its rows and Stop Using X. Each optional tool's answer is stored, one per tool, in tugbank.

**[B07] The projects folder is two answers.** "Where do your projects live?" lists the folders Tug found, each with what it holds, the best guess selected, and "Another folder…" opening the file chooser. "A new session opens…" (by asking which project, or in the project last worked in) is asked only when the chosen folder holds several projects. One sentence under both says what the answers come to. This is the answer to issue 184. It needs a new reading in tugcast for candidate folders and a new way for a session to open [F06].

**[B08] The Log Out alert is retired and its work moves into the AI sections.** Log Out… is a button in the section's action row; pressing it turns that same row into the question, with Cancel and a red Log Out. No dialog opens inside the dialog. Everything `logout.tsx` does today [F03] happens in the section: the interrupt of live turns, the logout and its timeout, the failure, and a login that remains afterwards. A login Tug cannot clear (a Console profile, a key, a token or a helper) is stated in the section, with the command to copy where one applies.

**[B09] The Log Out… menu item stays and opens the panel on its AI group.** The Swift item keeps its title and identifier. `requestLogout`, for all three callers [F03], opens Configure Tug with the AI group expanded. It does **not** pass the stop-live-turns gate [F04]: opening the panel to look interrupts nothing, and turns are interrupted only when the user confirms the logout inside the section. Tug ▸ Configure Tug… keeps the gate as it is.

**[B10] `ConfigureTug` leaves `TugWizard`; [D106] is rewritten for it.** The step-row checklist and the fold of the "Codex and GitHub" decision are reversed for this panel, and `tuglaws/design-decisions.md` says so in the same work. `UpdateTug` keeps `TugWizard`.

**[B11] Five text roles and no others.** Title, eyebrow, body, secondary (body's size in muted ink) and badge, all through `TugLabel` and `TugBadge`. Body and secondary are 16px and section titles 18px; the user sent small text back three times. Whether the larger header sizes become the shared scale in `tugdeck/styles/tugx-header.css` or stay local to this panel is decided when the section component is built; the sizes themselves are settled.

**[B12] The design stands where it departs from Apple's guidance.** Chevrons at the right and a red Log Out in the confirm are kept [F09]. The user's words: "Apple's guidance is merely that."

**[B13] The mockup stays until the user has seen the real panel and confirmed it.** `mockup-configure-tug.tsx` is the reference for the work. The earlier design, `mockup-configure-tug-path.tsx`, is deleted only when the user says so.

---

## Open Questions {#open-questions}

- **What does Stop Using mean for each optional tool?** The mockup shows the button and not its effect. A defensible reading is that Codex leaves the engine choices and a code host leaves Lookout, with the login left alone; whether a running Codex session is stopped is not settled.
- **What happens to a user who skipped git before?** [B05] makes git required, so the stored skip stops counting. Whether Tug raises the panel at the next launch for that user, as it does for a missing Claude login, or waits until they open it, needs the user's call. The install is large, so it is not a mechanical choice.
- **Which folders does Tug look in for suggestions, and how does it rank them?** The mockup pretends. The list of places and what makes one the best guess have to be chosen before [B07] can be built.
- **The icons are stand-ins.** The mockup uses general-purpose icons for the engines and hosts. Whether brand marks are wanted, and may be used, is open.

---

## Non-goals {#non-goals}

- **Running on Codex alone.** Tug cannot today, and this work does not change it.
- **A second level of folding inside a group.** Each section is always shown whole inside its open group. A fold per tool was considered and not asked for.
- **A switch that turns a tool on.** Rejected by the user; see [B03].
- **An alert inside the panel for any confirm.** Rejected by the user; see [B08].
- **Changing `UpdateTug` or `TugWizard` itself.** Only Configure Tug leaves the wizard.
- **Following Apple's guidance on disclosure placement or destructive styling.** See [B12].

---

## Exit {#exit}

**An arc.** Steps, in the order they are meant to land:

1. Run the app-tests that cover accordions and radio groups over the core stylesheet changes already on `main` [F07], and fix what they find.
2. Build the section frame and the group header as library components [B04], with the text roles of [B11].
3. Store each optional tool's in-use answer and read it where the tool is offered [B06]; retire git's Skip [B05].
4. Add the candidate-folder reading to tugcast and `folderStore`, and the "last project" way of opening a session [B07].
5. Rebuild `ConfigureTug` on the groups: the opening rule [B02], the badges [B01], each section's states from the existing stores and `configure-tug-copy.ts`, and Start and Done [B05].
6. Move Log Out into the Claude Code and Codex sections, point `requestLogout` at the panel without the gate, and delete the alert path from `logout.tsx` [B08] [B09].
7. Rewrite the sixteen covering app-tests and the copy unit test [F08], each keeping the guarantee it was written for, and run the selection once.
8. Rewrite [D106] and the "Codex and GitHub" decision, and update the module docs [B10].
