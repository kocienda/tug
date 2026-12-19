<!-- tug-brief: f897393a -->
# Lookout: a sidebar card for the pull requests sessions produce

**Purpose:** A user with several sessions open, often in different repos, has to leave Tug for the browser to learn which of their pull requests are waiting on CI, which failed and which have reviews. Tug should show that in one place, as it shows every session in the Overview.

---

## Purpose {#purpose}

From [issue 185](https://github.com/kocienda/tug/issues/185), "PR Lookout":

> I usually have several sessions open at once, often in different repos, and most of them end in a pull request on GitHub. Right now I go back and forth between Tug and the browser to see which PRs are waiting on CI, which have failed, and which have reviews. Tug already gives me one place to watch every session (the Overview), and I'd love the same for the PRs those sessions produce.

The report asks for five things: a sidebar card listing the user's open PRs across open projects with title, repo, branch and the session each came from; live CI status per check; review state and mergeability; a way to hand a failed check to the session that made the PR "without copying logs around"; and optionally a notification when CI finishes or fails. It leaves open whether to build on `gh`, the GitHub API or something else.

---

## Evidence {#evidence}

**[F01] Tug has no GitHub code today, and it has two precedents for leaning on a tool the user installed.** `tugrust/crates/tugcast/src/feeds/claude_usage.rs` shells out to the user's `claude` rather than hold its token, and `tugcore::host_tools` detects the user's git and offers the install when it is missing. A search of `tugrust/crates`, `tugdeck/src`, `tugapp/Sources` and `tugcode/src` for `gh` calls and GitHub API hosts found only release-notes links. **(verified)**

**[F02] One request returns everything the card shows.** A single `gh api graphql` search for the viewer's PRs across a list of repos returned, for each PR, its number, title, state, head branch, head commit, mergeability, review decision, and every check run with its status, conclusion, id and details URL. The response reported a rate-limit cost of 1 against 5,000 an hour. Run against `kocienda/tug` on 2026-12-19. **(verified)**

**[F03] GitHub can tell a desktop client that a PR changed.** GitHub Event Streams entered public preview on 2026-11-17: a server-sent-event stream per pull request that needs no public endpoint. `gh` 2.105.0 fronts it as `gh event listen`, which prints one JSON event per line on stdout and status messages on stderr. Read from `gh event listen --help` on this machine and from GitHub's docs page `using-github-event-streams`. **(verified)**

**[F04] The stream carries five event types, and each is thin.** A review submitted; state changed (merged, closed, reopened, ready for review, converted to draft); head changed; a merge conflict; and a check suite on the head commit completed, with its conclusion. An event points at what changed and is answered by a read. A check suite reports only its completion, never a job inside it. From the command's help; the JSON an event carries was not captured, because no PR was open to listen on. **(verified from the help text; not exercised)**

**[F05] The stream's limits.** GitHub's docs: the preview is subject to breaking change at short notice; github.com only, not Enterprise Server or GHE.com; one subscription per PR; up to 100 active subscriptions per token, a further one answered `422` "Subscription limit exceeded"; a subscription expires 24 hours after it is created; nothing is replayed, so events during a disconnect are lost. **(verified against the docs)**

**[F06] Eligibility can be read without creating anything.** An account outside the preview gets `403`, "Event subscriptions are not enabled for this account", on every route (`cli/cli` v2.105.0, `pkg/cmd/event/client/client.go`, `previewNotEnabledMessage`). So `gh event subscription list` is a read-only check: it exits 0 for an enrolled account. It exited 0 for this machine's account on 2026-12-19. No other account was checked. **(verified)**

**[F07] `gh event listen --follow` outlives the expiry and a dropped stream by itself.** In `pkg/cmd/event/listen/listen.go` at v2.105.0: on a stream end of `subscription_ended` with reason `expired` it prints "Subscription expired, creating it again." and carries on; it reconnects a dropped stream with a backoff from 1 s to 30 s; it prints a status line to stderr each time the stream attaches; and it returns only on an error it will not retry, namely the preview refusal, the subscription limit, a host that is not github.com, or a PR it cannot read. It does not delete its subscription when it exits (GitHub's docs). **(read from source; not run)**

**[F08] Every other GitHub channel either polls or is not open to Tug.** `gh webhook forward` needs repo admin, allows one forwarder per repo, and GitHub's docs say it "is not supported for use in production environments". GitHub Desktop's websocket is an internal, undocumented endpoint. The Notifications and Events REST APIs are poll-only. GraphQL has no subscriptions. `gh pr checks --watch` and `gh run watch` are sleep loops. **(verified against docs and source by a research pass; the Desktop and forwarder claims were not exercised)**

**[F09] A push is already visible to tugcast.** Remote refs move under `.git`, which the workspace's one file watch sees; `feeds/git_watch.rs` already reads that stream for HEAD moves. **(verified by reading the code; no ref-move handler exists yet)**

**[F10] A `/push` leaves a receipt that names its line and its branch.** `AgentSupervisor` records a `/push` landing receipt through `record_landing_receipt_off_worker` with the session, the project directory and the text of `format_push_summary`, which carries the branch, the upstream and both shas at ten characters (`agent_supervisor/control/changeset.rs`, `feeds/changeset.rs`). The row lives in `shell_exchanges` with `line_id` and `cwd` (`shell_ledger.rs`). A commit or push a session makes through its own Bash call leaves no receipt. **(verified)**

**[F11] tugcast holds a Bash call's command, session and result at the moment it ends.** `AgentSupervisor::close_run` in `feeds/agent_supervisor/mod.rs` is handed the `tool_result` payload and holds the `OpenRun` with the command as the call spelled it, the session id and the project directory. That is where a `gh pr create` and the URL it printed can be read together. **(verified by reading the code)**

**[F12] `gh` is found the way `claude` is.** Tug.app resolves the login shell's PATH at launch (`ProcessManager.resolveShellPATH`) and its children inherit it; `claude_executable()` walks that PATH. Run with `PATH=/usr/bin:/bin:/usr/sbin:/sbin`, `/opt/homebrew/bin/gh` still read its sign-in from the keychain and answered a GraphQL query. The PATH is cached across launches, so a `gh` installed into a directory new to the PATH is not seen until the cache is refreshed. **(verified)**

**[F13] The title bar already has the menu.** `CardVerbMenu` in `tugdeck/src/components/chrome/card-title-bar.tsx` draws a `⋯` menu from the active card's `placement: "menu"` items, and two sidebar cards contribute rows to it today, Arcs (`arcs/arcs-card.tsx`) and Overview (`overview/overview-card.tsx`). **(verified)**

**[F14] The notifier posts two moments and is built for a third.** `tugdeck/src/lib/session-notify.ts` decides "complete" and "input" on an edge, a first reading only sets the baseline, each has its own Settings rows, and `tugapp/Sources/SessionNotifier.swift` acts only while Tug is not frontmost. A notification carries the card it opens. **(verified)**

**[F15] A prompt can already be put in a composer unsent.** `use-prompt-offers.ts` inserts into a card's own composer through its prompt insert target and opens a new session with a prompt through `OPEN_IN_NEW_SESSION`. Inserting into another, already open card's composer from outside it was not traced. **(the two existing paths verified; the cross-card insert is not)**

**[F16] Sidebar cards register in one place and are ranked for space.** `registerCardKinds` in `tugdeck/src/card-kinds.ts` registers every sidebar card unconditionally before the deck restores its layout, and `card-registry.ts` ranks the five by `greedRank`. **(verified)**

---

## Decisions {#decisions}

**[B01] The card is a sixth sidebar card named Lookout.** It is registered with the other sidebar cards so its rail survives a reload, and it takes a greed rank among the lists. The name is the reporter's, shortened, and it sits with Tug's other names.

**[B02] Lookout is built on the user's own `gh`.** `gh` holds the sign-in, so Tug holds no token and bundles nothing, as with `claude` and git [F01]. `gh` joins the host-tools probe: found on the login PATH or not, signed in or not. Missing or signed out is an offer row in the card, with the command to run in a terminal. This answers the report's open question. Revisit only if Tug needs something `gh` cannot reach.

**[B03] GitHub only; PRs the user authored; in the repos of open projects.** The repo set is each open workspace's `origin` when it is a GitHub remote. PRs awaiting the user's review, other forges, and repos with no open project are out [see Non-goals].

**[B04] Every read is the one query of [F02], and it produces one snapshot.** The card, the notifier and the hand-off all read that snapshot. No per-PR or per-check requests are made to draw a row.

**[B05] The user chooses what causes a read, from three update modes.** Settled by the user on 2026-12-19.

- **Live.** One `gh event listen --follow` child per open PR, started when the PR is first read and ended, with its subscription deleted, when the PR merges or closes or the mode changes. Every event causes one read, and so does every attach line on stderr, which covers what a disconnect lost [F05] [F07].
- **Every 60 s.** One read a minute while at least one PR is open, and none otherwise.
- **Manual.** A read when the card first loads and when Refresh is pressed, never otherwise.

**[B06] The mode is set from the card's `⋯` menu in the title bar.** Three checked rows under an Updates heading, contributed as `placement: "menu"` items [F13]. The setting is one value for the card, kept in tugbank. The user proposed this home, and the menu already exists on sidebar cards.

**[B07] Choosing Live runs the eligibility check first.** The check is `gh event subscription list` [F06]. A pass takes the mode. A refusal leaves the mode where it was and says why in the card, in the refusal's own words: not enabled for this account, or not github.com.

**[B08] The default is Live when the check passes on first use, and Manual when it does not.** The timer is never a default and never a fallback.

**[B09] The timer has one interval, 60 s, and its menu row says so.** The row reads "Every 60 s", not a named speed. More intervals can be further rows later, each labelled with its time. Sixty reads an hour against 5,000 leaves the limit untouched [F02].

**[B10] The timer mode is a stated exception to the rule that the product does not poll.** It is allowed because the user chooses it, it is labelled with its interval, and it is neither a default nor a fallback. The arc records it as a design decision in `tuglaws/design-decisions.md`, beside [D236], so the exception is not read later as a licence.

**[B11] A listener that exits is not restarted on a timer.** `gh` already retries what can be retried [F07], so an exit is final. A preview refusal or the subscription limit drops the card to Manual with the reason shown. Any other exit shows its reason on that PR's row, and Refresh starts the listener again.

**[B12] The card always says its mode in words, beside a Refresh button that is there in every mode.** The line also gives the time of the last read as a clock time, so nothing on the card needs a ticking relative time.

**[B13] In Live, a running suite reads as running until its completion event.** A job that fails inside a suite still running shows at the next read, whatever causes it [F04]. The card does not add requests to close that gap.

**[B14] A PR is tied to a session by two facts, strongest first, and never by a guess.** First, the session whose Bash call ran `gh pr create` and whose result carries the PR's URL [F11]. Second, the line whose `/push` receipt carries the PR's head branch in the same project [F10]. A PR with neither shows no session. Matching by head commit was dropped, because a session's own `git commit` leaves no receipt [F10]. A private session is never linked.

**[B15] Hand to session passes a reference, not a log.** On a failed check, the verb puts a short prompt in the linked session's composer, unsent, naming the PR, the check and the command that reads its failure, `gh run view --job <id> --log-failed`. The session's model reads the log itself. With no linked session, or one that is not open, it opens a new session in that project with the same prompt, also unsent. The prompt is plain text; no new reference kind is added.

**[B16] The notification is a third moment, "checks finished".** It is posted when a PR seen pending passes or fails, never on a first reading, and it has its own bounce and banner rows in Settings beside complete and input [F14]. Clicking it opens the linked session's card, or the Lookout card when there is none. It works in Live and timer modes; in Manual it cannot fire, and its Settings row says so.

---

## Open Questions {#open-questions}

- **What an event's JSON carries, and what the attach line reads as.** [F04] and [F07] come from help text and source, not from a run, because no PR was open. The arc's Live step has to listen on a real PR before it parses either. If the attach line is not reliably distinguishable on stderr, [B05]'s read-on-attach needs another signal.
- **Whether a prompt can be inserted into another open card's composer from the Lookout card.** [F15] verified only the card's own composer and a new session. If the cross-card insert has no path, [B15] either adds one or always raises the session's card and inserts there.
- **Whether other accounts are enrolled in the preview.** It cannot be read from here [F06]. It changes nothing in the design, since [B07] and [B08] answer for each user, but it decides how many users see Live on day one.

---

## Non-goals {#non-goals}

- **A hidden or fallback timer.** The first sketch proposed a 30 s timer while checks were pending. The user rejected polling as a default, and the event stream made it unnecessary. The only timer is the mode the user picks [B10].
- **`gh webhook forward`.** It needs repo admin, allows one forwarder per repo, and GitHub does not support it in production [F08].
- **GitHub Desktop's websocket.** Internal and undocumented [F08].
- **Calling the GitHub API directly with a token Tug holds.** `gh` already holds the sign-in, the keychain entry and the host list [B02].
- **Copying CI logs into Tug or into a prompt.** The session reads its own log [B15].
- **PRs awaiting the user's review, and PRs in repos with no open project.** Later work; the report asks for "my open PRs".
- **Other forges.** GitHub only.
- **Per-job freshness inside a running suite.** The stream does not send it, and the card does not poll for it [B13].
- **Merging, approving or commenting from the card.** Lookout reads; the only thing it writes on GitHub is its own event subscriptions.

---

## Exit {#exit}

**An arc**, `lookout`. Its steps, in the order they build on each other:

1. `gh` in host tools: found on the login PATH, signed in or not, with the offer rows [B02].
2. The feed: the repo set from open workspaces, the one query, one snapshot frame, a deck store [B03] [B04].
3. The card: registered as a sidebar card, with PR rows, check rows, empty states, the mode line and Refresh [B01] [B12].
4. The session link [B14].
5. The update modes: the `⋯` rows, the eligibility check, the listeners, the timer, the fall to Manual, and the design-decision entry [B05]–[B11] [B13].
6. Hand to session [B15].
7. The notification moment and its Settings rows [B16].
