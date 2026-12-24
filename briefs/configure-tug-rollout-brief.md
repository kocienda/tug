<!-- tug-brief: 8fba70b2 -->
# Configure Tug: room, fewer words, Codex and GitHub, and a folder that says what it is

**Purpose:** Configure Tug crowds its rows, says too much, and puts its controls in different places. Codex setup is split between it and Settings, Lookout's `gh` has no place in it, and it treats a folder full of projects as a project. The improved design was tried as a spike and confirmed; this brief rolls it out.

---

## Purpose {#purpose}

The user asked for the Codex setup interface to move out of the app-wide Settings and into Configure Tug, and for Configure Tug to be improved on the way, naming three recurring faults:

- "Sections too small vertically for their content."
- "Too verbose in its directions, including in button text (which Ideally I would like to be limited to one or two words at most)."
- "Inconsistent use of components and affordances."

They also asked for an optional section for installing `gh`, for the Lookout card: optional in that "the user might need to expand a section since Lookout is not yet part of the mainline feature set."

And for issue #184 (https://github.com/kocienda/tug/issues/184). Its reporter chose `~/Code`, the folder their projects live in, as the default project directory. Tug opened a session in it and the Changes tab offered to make the whole folder one repository.

**This is an improvement, not a redesign.** A first spike that rearranged the wizard into nested sections was rejected: "I didn't say I wanted to redesign. I said I wanted to improve." The second, built on the shipped rows, was confirmed: "OK. This looks good. Brief this to roll it out to the codebase."

---

## Evidence {#evidence}

**[F01] The confirmed design is in the tree as a spike** — `tugdeck/src/spikes/spike-configure-tug.{tsx,css}`, landed in `7fa911569`. Its Improved side is the reference for rows, words and control placement, across New Mac, Midway, Trouble and Revisit and across the three kinds of folder; its Today side draws the shipped copy for comparison. Everything in it is pretend, so it shows the look and settles no behaviour behind it. **(verified)**

**[F02] The rows are crowded because they have no padding of their own** — `TugStepRow` had zero block padding over a minimum height, so a row with a two-line detail left 2 px between its text and its edge (measured in headless WebKit, on a 68 px row). `7fa911569` added the knob `--tugx-step-row-pad`, default `0px`, so shipped rows are unchanged. With `--tugx-step-row-h: 44px`, `--tugx-step-row-pad: 10px` and `--tugx-step-row-body-space-above: 6px`, a plain row is still 68 px and every row keeps at least 10 px. The padding adds to the floor, because the row is content-box. **(verified)**

**[F03] The project directory row has a fixed height of its own, 104 px** — in `tugdeck/src/components/chrome/configure-tug.css`, to stop the panel moving as the step settles. **(verified)**

**[F04] The panel has no maximum height and no scroll** — `tugdeck/src/components/tugways/tug-wizard.css` and `tug-modal-panel.css`. More rows on a short window run off it. `update-tug.tsx` draws on the same `TugWizard`, and an app-test, `tests/app-test/at0632-step-row-holds-its-height.test.ts`, asserts that its rows hold one height at every stage. **(verified)**

**[F05] Codex setup is drawn in two places by two composers** — `useCodexSetupRows` feeds Configure Tug and `CodexSetupRows` draws the same rows in Settings, in the "OpenAI Codex" group of `tugdeck/src/components/tugways/cards/settings-session-card-body.tsx`. The Default Engine control is in a different group, "AI Model". The rows' trailing slot is composed apart from the wizard's, with outlined buttons in plain case and the key field squeezed into the trailing edge. **(verified)**

**[F06] OpenAI fixes some of the wording** — `[B23]` of `briefs/second-session-engine-brief.md`: the sign-in button reads "Continue with ChatGPT", plan sessions say "Using ChatGPT plan" with a "Manage usage" link, and a first sign-in shows a one-time notice. `tests/app-test/at1002-configure-tug-codex-rows.test.ts` pins the exact button label. **(verified)**

**[F07] `gh`'s state is known only to Lookout's feed** — `tugcore::host_tools::gh_probe` returns missing, signed out, unknown or signed in, each with the command that fixes it (`brew install gh`, `gh auth login`). It runs as part of a Lookout read, which also reads repositories and pull requests. The page Configure Tug runs in subscribes to `CONTROL` frames and does not read the `LOOKOUT` feed. **(verified)** by reading; that nothing else on that page carries `gh` state is from a search, not a run.

**[F08] Tug has nothing that says what a folder is** — `/api/fs/stat` answers only whether a path exists. The one near-relation is `is_within_git_worktree`, which the changeset feed uses to mark a project `no_repo`. I found no code that looks for repositories inside a folder. **(verified by search)**

**[F09] Start always spawns into the chosen folder** — `handleOpenSession` calls `deck.openFirstSession(projectPathValue)`, which reaches `openFirstSession` in `tugdeck/src/lib/shell-gate-deck.ts` over the bus declaration `overlay.openFirstSession`. With an empty path it opens the Session card on its picker, so the route to Choose Session exists. **(verified)**

**[F10] Choose Session lists only projects it has been told of** — `pickerGroupSpecsFrom` in `session-picker-groups.ts` takes the workspace's projects, then recents, then a fallback, then a typed directory. A repository that never had a session is in none of these. Identity is the server's canonical spelling ([L29]). **(verified)**

**[F11] Tug can initialize a repository, but only in an open project** — `do_changeset_git_init` refuses a directory that is not an open workspace. So a new project cannot be made with it as it stands. Creating a directory is `/api/fs/mkdir`, where an existing directory counts as success. **(verified)**

**[F12] Two surfaces offer Initialize** — the Changes tab and the History tab both draw `RepoNotice kind="non-repo"`. The issue names only Changes. **(verified)**

**[F13] The default project directory can also be changed in Settings › General** — `settings-general-body.tsx`, and it is read by the picker's seed, Open Quickly, the masthead and the default workspace. So what the folder is cannot be something only setup knows. **(verified)**

---

**[F14] Codex has an installer of its own that needs nothing else on the Mac** — its README leads with `curl -fsSL https://chatgpt.com/codex/install.sh | sh`, ahead of npm and Homebrew. The script puts `codex` in `~/.local/bin`, adds that directory to the shell's `PATH`, and offers to uninstall a copy that npm or Homebrew manages. Tug does not look in `~/.local/bin` for `codex`: `codex_path` in `tugrust/crates/tugcast/src/feeds/openai_auth.rs` tries `PATH` and then Homebrew's two prefixes, and `GH_FALLBACKS` for `gh` is the same. **(verified by reading; the script was not run)**

**[F15] `gh` has no installer script, and its package is unsigned** — GitHub's install page for macOS gives Homebrew and precompiled downloads as the official ways, and lists the rest (MacPorts, Conda and others) as unofficial. The `.pkg` for 2.108.0 has no signature and Gatekeeper rejects it. The `gh` inside the `.zip` is signed by GitHub, and one line, `curl -fsSL <zip> | tar -xf - -C <dir> --strip-components 2 '*/bin/gh' && chmod +x <dir>/gh`, put it in a directory where it ran, with no administrator password. The `chmod` is needed: unpacked from a pipe, the file is not executable. The download's name carries the version, so there is no fixed "latest" link; `github.com/cli/cli/releases/latest` redirects to the newest version. **(verified on Apple silicon)**

---

## Decisions {#decisions}

### The wizard

**[B01] The shipped design stays.** The header, the `TugStepRow` plinths, the dots, the green check on a settled step, and the rows with their labels and order are unchanged. *Reversed in part after landing: the Codex rows now stand after Claude's login and before the project directory, and every account row names its service in the label and its account in the detail.* Where this brief and the spike's Improved side disagree on look, the spike wins; where the spike is silent, [B06] applies.

**[B02] A row's height comes from its content plus padding, and no row sets a height of its own.** Every Configure Tug row takes the three values in [F02], and the 104 px in [F03] goes. A row may grow when its content does; the crowding is the fault being fixed. This is scoped to Configure Tug: Update Tug's rows and its fixed-height guarantee ([F04]) do not change.

**[B03] The step list scrolls when the window is too short, and the header and footer stay.** The scroll belongs to `TugWizard`, so Update Tug gains it too, with no difference when its rows fit.

**[B04] A detail is a few words or is absent, and a button is one or two words.** A button never narrates work: the bar and the detail do that. The one exception is "Continue with ChatGPT", which OpenAI requires ([F06]); it keeps its own case through `CHATGPT_SIGN_IN_LABEL`, and every other button takes the default case. The words:

| Row | Detail | Buttons |
|---|---|---|
| git, missing | From Apple, about 3 GB | Skip, Install |
| git, installing | Installing from Apple… | Recheck |
| Claude Code, missing | none | Install |
| Claude Code, installed | Version X | none, or Update when one is offered |
| Claude Code, paused | Paused at 84 MB of 210 MB | Cancel, Resume |
| Claude Code, failed | the reason alone | Retry |
| Claude login, waiting | Waiting for the browser… | none |
| Claude login, failed | Login didn’t finish. | Retry |
| Start a session | none, or Choose a project next ([B13]) | as today |
| ChatGPT, signed out | Uses your ChatGPT plan | Continue with ChatGPT |
| ChatGPT, no plan | This account’s plan doesn’t include Codex. | as the spike |
| API key, none | Billed per token | Add |
| API key, added | Ends in 4f2a · Not in use, or · Billed per token | Use, Remove |

"Use ChatGPT Plan" and "Use API Key" both become Use. Remove and Log Out… keep their words. *Reversed after landing: Sign Out becomes Log Out…, with a confirm, so both engines match. The API-key row is gone: setup asks for an account alone.*

**[B05] Each kind of control has one place.** A button is on the row's trailing edge. A field or a command takes the row's own second line, with its button beside it. So the project directory, the API key and the install commands all look alike, and the Codex rows use the wizard's own row composition instead of a second one ([F05]).

**[B06] States the spike does not draw follow the same rules.** These are Claude Code too old, offline, the note about credentials set in the shell, the login-only visit, reconnecting, the first ChatGPT sign-in notice and the note about `OPENAI_API_KEY`. Each keeps its behaviour and its facts; its words are cut to [B04] and its controls placed by [B05]. Wording OpenAI requires is not cut.

### Codex and GitHub

**[B07] Codex is set up in Configure Tug and nowhere else.** The "OpenAI Codex" group leaves Settings, with `CodexSetupRows`. Settings keeps Default Engine, which is a preference and not setup, and a Configure button beside it opens Configure Tug by its existing command. Without that button a user choosing an engine that is not ready would have no way forward from where they stand. The three rows stay visible, not folded; the two account rows are dimmed until `codex` is installed. Codex remains optional and Claude Code remains required to start.

**[B08] Tug looks at what the Mac has and shows the one command that suits it, and it never suggests installing Homebrew.** Homebrew is a system for managing software, not an app, and taking it on is not a step toward `codex` or `gh`. So its commands are shown only to someone who already has it:

| The Mac has | Codex | GitHub CLI |
|---|---|---|
| Homebrew | `brew install --cask codex` | `brew install gh` |
| No Homebrew | OpenAI's own installer ([F14]) | one line that puts GitHub's signed `gh` in `~/.local/bin`, creating the directory when it is absent ([F15]) |

One command is shown, never a choice of several. Homebrew is found by looking for `brew` on `PATH` and in its two prefixes, and is not run. The npm command goes from the install offer: OpenAI's installer covers a Mac without Homebrew and does not need Node. A `codex` that is too old is offered the update for the way it was installed, npm included, since a second copy installed another way could lose to the old one on `PATH`. Tug still runs none of these ([B14] of `briefs/second-session-engine-brief.md`).

For `gh`, Tug fills in the newest version and the Mac's processor, reading the version from GitHub when the fold is open, `gh` is missing and there is no Homebrew. If it can't, the row offers Download, which opens GitHub's install page. A long command is cut to one line in the row, and Copy takes all of it.

Lookout never asks GitHub for the version itself. On a Mac without Homebrew it offers Download until Configure Tug has read the version, and then shows the same command.

**[B19] Tug looks for both tools in `~/.local/bin`.** Without it, a user who follows the offer and presses Recheck could still be told the tool is missing ([F14]). When `gh` is somewhere the terminal's `PATH` may not reach, the login row's command names it by its full path.

**[B09] GitHub is a fold, closed by default, headed "GitHub, for Lookout".** It holds two rows: Install the GitHub CLI, then Log in to GitHub, each showing its command with Copy and Recheck, and each settling to a check. It never holds the wizard back. The commands come from `tugcore::host_tools`, by [B08], so Lookout and Configure Tug cannot disagree, and Lookout stops telling a Mac without Homebrew to use it. An unknown state shows its reason and Recheck, and never claims `gh` is missing.

**[B10] `gh` is probed for Configure Tug on its own, without a Lookout read.** Setup needs one fact, and a Lookout read also queries GitHub ([F07]). The answer goes to the wizard the way the git probe's does. It runs when the wizard opens and on Recheck, never on a timer. A `gh` that Configure Tug finds ready is made known to Lookout, so its card does not go on saying it is missing.

### What the folder is (#184)

**[B11] Tug looks at the folder first and asks only when looking can't tell.** One server-side answer, given for a path:

| On disk | It is | The row says |
|---|---|---|
| The folder is a repository, or inside one | One project | One project |
| It is not, and holds repositories | Where projects live | Holds 14 repositories |
| Neither, including a folder with files in it or one not made yet | Unknown, so ask | What is this folder? |

The question has two answers, "One project" and "Where my projects live", with neither preselected and Choose disabled until one is picked. *Reversed after landing: "One project" is picked beforehand and Choose never waits, because setup should not force a choice.* The row settles to the path and the finding. The look is one level deep, reads directory entries rather than running git per child, and is bounded, so a huge or slow folder cannot hold up setup. The step keeps its label, "Choose a default project directory". *Reversed in part after landing: "One project" said too little, so the row says "New sessions open in this folder", or "New sessions ask which project to open" where the user answered, and an (i) beside every finding explains it.*

The look passes over folders whose names start with a dot, which are tools' own checkouts such as `~/.oh-my-zsh`. When the folder is the home directory it also passes over the ones macOS guards, such as Documents, because a silent look must not raise a permission dialog. A look that stops at its bound says so, and still counts what it found.

A folder the user has already answered for shows the question with that answer picked when setup is opened again, since that is the one place to change it. When the server cannot say anything about a folder, nothing is asked, because no answer could be kept, and the folder is chosen as one project.

**[B12] The user's answer is stored with the path it was given for, and disk outranks it.** It is used only while [B11] finds nothing. A different directory chosen in Settings › General ([F13]) does not inherit it. A folder that is unknown and unanswered behaves as one project, which is today's behaviour, so existing users see no change they did not cause. Every surface below asks the same one answer; none works it out for itself.

**[B13] Where projects live, Start opens Choose Session instead of a session.** Its row says "Choose a project next". For one project, Start spawns straight into the folder as it does now.

**[B14] Choose Session lists the repositories inside that folder.** They are groups in the existing sheet, after the ones it already shows and without repeating any of them by canonical path. Ones that never had a session are included. None of them is selected for the user when the sheet is opened from setup. A session in the folder itself stays possible, as a quiet last option: the user holds that working across several repositories at once is a real use.

The sheet need not know that setup opened it: a group that is there only because of the folder is never unfolded or selected for the user, wherever the sheet is opened from. A project they already have open, or a recent one, still leads and is selected as before. The folder's own group reads "whole folder".

**[B15] New project in *folder*… makes a project inside it.** The user names it; Tug creates the subfolder, initializes a repository and opens the session there. In an empty folder it is the first thing seen. The server does the create and the initialize as one operation: it takes the parent and a single folder name, refuses a name that already exists rather than adopting it, and says why when it fails. It is a new operation because the existing one works only on open projects ([F11]), and that guard should stay. With no usable git the offer gives way to the existing notice about installing it.

The offer is a row of the list, at the head of the folder's own groups. Picking it puts a name field where the project directory field stands, and Open makes the project. It is selected for the user only when the folder holds no repository and nothing else is listed, because then there is nothing to choose among. The row stays on a Mac with no usable git and the notice takes the name field's place, so a user who skipped git in setup meets it when they ask for a project and not every time the sheet opens. A name starting with a dot is refused, since [B11] would never list it, and so is a folder inside a repository.

**[B16] The Changes and History tabs stop offering Initialize on a folder where projects live.** They say that it holds repositories and offer to choose one, which opens Choose Session. When the folder is known to be for projects and is still empty, they say so and offer the same door. History is included because it draws the same notice ([F12]). The server refuses to initialize such a folder as well, so a stale button cannot do it.

The notice reads whichever folder the session is in, not only the default project directory, and looks again each time it opens and when Initialize is refused. Until the first look answers it offers nothing, so Initialize never shows on such a folder and then goes. The button opens a new Session card on its sheet, as ⌘N does, and is live while a turn runs, since it touches nothing in the folder. By [B14] the folder leads that sheet when a session is open in it, with its repositories listed after it.

### Finishing

**[B17] The spike is retired in this arc.** The user has confirmed it, so once the real wizard matches, both spike files and the two registry lines go. A deck with the spike open in a saved layout loses that pane at next launch.

**[B18] Tests and documents move with the behaviour.** Tests that pin shipped words or the Settings rows (`at0440`, `at0441`, `at0598`, `at1002`, `at1004`, and `configure-tug-copy.test.ts`) assert the same guarantees in the new words and the new place. `tuglaws/engine-divergences.md` stops saying the Codex rows are in Settings. `docs/features.md` covers the folder behaviour, and `[D106]` in `tuglaws/design-decisions.md` is brought into line. Row fit is measured in a test, with the longest wording each row can show.

---

## Open Questions {#open-questions}

None.

---

## Non-goals {#non-goals}

- **Rearranging the wizard.** Nested or grouped sections for the main steps were tried and rejected.
- **A "Which engine?" choice, or starting with Codex alone.** It appeared only in the rejected spike.
- **Running the install commands for the user.** Tug shows them and checks the result.
- **Suggesting Homebrew, or an unofficial package of `gh`.** [B08] gives the reason for the first, and GitHub does not stand behind the second. GitHub's unsigned `.pkg` is out too ([F15]).
- **Renaming the step to "Where do your projects live?"** It is the wrong question for someone pointing Tug at one repository.
- **Forbidding a session in a folder that holds repositories.** The reporter suggested it; [B14] says why not.
- **A default location for new projects beyond the chosen folder.** The issue's reporter called it over-engineered.
- **Bringing Lookout into the mainline.** The fold is there because it is not.
- **The rest of Codex parity.** Approvals, rewind, `/btw`, plan approval, and the skills, hooks, memory and permissions sheets are separate work, listed in `tuglaws/engine-divergences.md`.

---

## Exit {#exit}

One arc, `configure-tug-rollout`. Nothing divides it: no part waits on a judgment of the user's, and setup's Start is right only once Choose Session can list the repositories. A sketch of its steps:

1. The room: padding, no per-row heights, and a list that scrolls ([B02], [B03]).
2. The words and the one place for each control, across every state ([B04], [B05], [B06]).
3. Codex on the wizard's own rows, out of Settings, with the command that suits the Mac ([B07], [B08], [B19]).
4. The `gh` probe for setup, its command, and the GitHub fold ([B08], [B09], [B10], [B19]).
5. The server's answer to what a folder is, with the stored answer beside it ([B11], [B12]).
6. The project directory row and Start ([B11], [B13]).
7. Repositories in Choose Session, and the folder itself as the last option ([B14]).
8. New project, server and sheet ([B15]).
9. The Changes and History notices, and the server's refusal ([B16]).
10. The spike retired, and the documents brought up to date ([B17], [B18]).

Step 5 comes before 6 to 9, and step 7 before Start relies on it in a build anyone uses. Tests move in the step that moves what they assert.
