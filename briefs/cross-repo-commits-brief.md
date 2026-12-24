<!-- tug-brief: efb91849 -->
# Commits from other repos

**Purpose:** A commit hash in a transcript is labelled only when the commit is in the session's own repo. Sessions often talk about commits in other repos on the same machine, and those show as bare hex that tells the reader nothing.

---

## Purpose {#purpose}

Tito reported a Thinking block that read: *"The installed Arthur Server.app predates the join, so I'll wait for Meerkat's test of 2591deee to finish before installing Arthur Server alone."* The user's response: *"We can't be showing unattributed hashes to humans using Tug."* And, on learning that Tug looks only in the session's own repo: *"it almost certainly does belong to another repo! Can't we track, manage, find those commits? I mean, these projects are in the world of the sessions Tito was working on."*

---

## Evidence {#evidence}

**[F01] The Thinking block is already annotated.** `SessionThinkingBlock` renders through `TugMarkdownBlock`, which takes its annotation context from the `AnnotationScope` around the transcript. The hash was scanned like any other prose. **(verified, read from code)**

**[F02] A hash is looked up in one repo.** `CommitResolutionStore` (`tugdeck/src/lib/annotator/commit-resolution.ts`) sends `{root, requestId, sha}` with the card's project as `root`. `build_commit_files_snapshot` (`tugrust/crates/tugcast/src/feeds/git.rs`) runs one `git show` there. No files back means `missing`, and the hash stays as written. **(verified, read from code)**

**[F03] That `2591deee` belongs to another repo is an inference.** It is in none of the repos on the user's machine, and Tito's machine was not read. A real commit with no changed files would also read as `missing`. **(not verified; asking Tito which repo holds it would settle it)**

**[F04] Tug records which other projects a session has edited.** Rows of `file_events` in `changes.db` are stamped with the project the file belongs to, not the session's own. Leaving arc worktrees out, 53 of 1,829 recorded lines of work on the user's machine edited more than one project directory. **(verified)**

**[F05] Tug knows every project on the machine that has had a session.** `session_index.db` holds a `project_dir` per session. On the user's machine that is 44 directories, 22 still on disk, in 15 distinct repos after folding worktrees by git common directory. Asking all 15 about one hash took about 90 ms, one after another. **(verified)**

**[F06] The confirmed payload names its repo, but takes it from the card.** `payloadForCommit` (`tugdeck/src/lib/annotator/annotate-content.ts`) sets `root` to `context.commitRoot`, and `OPEN_COMMIT` carries `{root, sha}`. So the click can address another repo once the verdict supplies the root. Opening a commit card on a repo with no open card has not been tried. **(verified from code; the card's behaviour is not)**

**[F07] A commit atom does not record its repo.** `payloadForAtom` (`tugdeck/src/lib/annotator/payloads.ts`) resolves a commit atom's sha against the card's own project. An arc atom records its checkout; a commit atom does not. A commit from another repo, copied as an atom, would point at the wrong repo. **(verified, read from code)**

**[F08] Eight hex characters may also be a session.** `sessionMatch` in `annotate-content.ts` gives a short id to the commit when the commit is confirmed, and otherwise to the session. A wider commit search could take a run that names a session today. **(verified, read from code)**

**[F09] Most hashes asked about are not commits.** The comment on `build_commit_files_snapshot` says so, and the server caches a miss for 60 s. A wider search multiplies the cost of each miss by the number of repos. **(verified, read from code)**

---

## Decisions {#decisions}

**[B01] When the session's own repo does not hold the commit, the server looks further, in two levels.** First the repos the session's line of work has edited ([F04]), then every other project in the session index that is still on disk ([F05]). The search stops at the first level with a match. The own repo is always first, so nothing that resolves today changes.

**[B02] A level answers only when it finds exactly one commit.** Repos are folded by git common directory, and matches by full sha, so worktrees and clones holding the same commit count as one match. Two different commits at one level leave the hash plain, and the search does not go on to the next level. A wrong label is worse than none.

**[B03] The server does the search.** It reads both ledgers already and has the cache. The query gains the session's id, and the answer gains the full sha and the root where the commit was found. A surface with no session, such as an Overview post, skips the first level.

**[B04] The verdict carries the root, and everything downstream uses it.** Payload, card, diff and menu take the root from the verdict, not from the card's project ([F06]).

**[B05] A commit from another repo reads `commit:<project>/<8ch>`.** `<project>` is the directory name of the project, as in a session's `project:callsign`. A slash is used because `<project>:<8 hex>` would read as a session reference. When the sentence already ends in the word "commit", the label drops its own word as it does today and keeps the project. Commits in the session's own repo keep `commit:<8ch>`.

**[B06] The hover gives the subject and the project's path; the click opens the commit's card.** The path is there because two projects can share a directory name.

**[B07] A commit atom records its repo.** Copy as Atom and Insert Atom into Prompt keep the root, as an arc atom keeps its checkout ([F07]). An atom with no recorded root resolves against the card's project, as now.

**[B08] A session beats a commit from another repo.** The own-repo commit still beats the session ([F08]). A match found by a wider search is weaker evidence, so it never takes a run that names a real session.

**[B09] A miss costs the machine little.** The wide search runs only after a miss at home, runs git only in directories that still exist, limits how many git processes run at once, and caches its misses. Because the first level depends on the session, an answer found by the wide search is cached for that session, not for the whole workspace.

**[B10] The writing rule stays, and its wording is corrected.** A label says which commit a hash is, never why the session is waiting on it. The lines in `tugplug/transcript-prose.md` and `tuglaws/entity-presentation.md` that say a commit outside the session's project cannot be labelled become wrong with this work and are rewritten in it.

---

## Open Questions {#open-questions}

- **Does the commit card open on a repo no card has open?** [F06] says the address is right. Trying it early in the arc settles whether the card needs work too.

---

## Non-goals {#non-goals}

- **Searching the projects of sessions named in the conversation as a level of its own.** The machine-wide level already covers them whenever the match is unique. It would only break ties, and it means reading the conversation for names.
- **Finding commits that are not on this machine.** No fetch, and no question to a remote host. A repo that has never had a Tug session is not searched for on disk either.
- **Writing the subject into the sentence.** The subject belongs to the hover and the card. Saying what the commit is in prose is the author's job, by the writing rule.
- **Marking hashes that resolve nowhere.** They stay as written.

---

## Exit {#exit}

**An arc**, `cross-repo-commits`. A sketch of its steps:

1. The server search: the two levels, folding, the one-match rule, and the caches. Tests use two scratch repos and an isolated session index and changes ledger.
2. The wire and the resolver: the session's id in the query, the root and full sha in the answer, and answers cached per session.
3. The payload, the click, the menu, and the order between a session and a commit. Try the commit card on a repo with no open card here.
4. The label and the hover, in the transcript, the Thinking block and Overview posts.
5. The commit atom's recorded repo, through copy, paste and send.
6. The corrected lines in the prose rule and the entity law.

The first step can land alone. Steps 3 to 5 need step 2.

The prose rule and its law line were written in the conversation this brief came from and were uncommitted when it was written. They need to be on `main` before the arc opens, or step 6 will not find them.
