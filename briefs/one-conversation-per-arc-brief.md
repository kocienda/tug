<!-- tug-brief: b5d6d6ed -->
# One Conversation per Arc

**Purpose:** An arc's stages can end up in a different conversation from the one that opened the arc, so its notes and receipts disappear from the card and the card changes its name. Every stage should stay in the conversation that opened the arc, and the arcs already split should be put back together.

---

## Purpose {#purpose}

The arc `folded-card-forms` was opened in `tug:hale-gift` on 2026-12-29. Its implement and audit stages ran in another conversation, `tug:chic-rock`. When the user looked at the card after the app restarted, the arc's `/arc-run` and `/arc-join` receipts were not there. They had been kept, but in the first conversation, where the card no longer looks.

The user asked why this happens, what else it affects, and what must change to stop it.

In this document a *line* is a conversation: a row in `lines`, with one callsign. A *segment* is one engine session within it: a row in `sessions`, naming its line. An arc stage, a rewind and a fork each add a segment.

---

## Evidence {#evidence}

**[F01] The split needs a restart before the card's first prompt** — `5abf982e`, the session that opened `folded-card-forms`, was spawned at 12:11:59 with nothing typed. The app restarted at 13:24, and at 13:26:17 the card's page spawned the same session again in mode `new`. The first stage, `64778b39`, was announced at 13:29:33 as a rotation of `5abf982e` and was recorded on a new line. **(verified in the log and the ledger)**

**[F02] The card's page makes up a line id** — each Session card has its own page, which starts with an empty `sessionLineStore`. `fireFreshSpawn` in `tugdeck/src/lib/session-restore.ts` hands the page a `fresh` intent that names the session and not its line. `provisionSpawnLine` in `tugdeck/src/lib/session-lifecycle.ts` then finds no line and mints a uuid. `fireNewSpawn`, beside it, does pass the line. **(verified: a temporary test saw no line in the intent, and a random uuid in the spawn that followed)**

**[F03] The server lets that id replace the right one** — at boot, `rebind_from_ledger` seats the recorded line in the server's memory. `do_spawn_session` in `tugrust/crates/tugcast/src/feeds/agent_supervisor/spawn.rs` then overwrites it with whatever line the spawn names. The ledger does not follow: `record_spawn` keeps the row's own line. So the record is right and the memory is wrong, and nothing is logged. **(verified: a temporary test recorded a session on `line-1`, spawned it again naming `line-2`, and found `line-1` in the record and `line-2` in memory)**

**[F04] The next stage is recorded on the wrong line** — the bridge records a rotation on the line the server's memory holds, in `tugrust/crates/tugcast/src/feeds/agent_bridge.rs`. **(verified: a temporary test with the parent recorded on `line-1` and `line-2` in memory recorded the stage on `line-2`)** That the page minted the very id the stages of `folded-card-forms` were filed under is inference, since the log does not record the line a spawn names.

**[F05] Thirteen arcs are split, and all of them this way** — of 1,712 stage rotations in the release ledger, 13 crossed lines, between 2026-10-31 and 2026-12-29. Each opener was spawned again as `new` after a restart and before its first prompt. Fifteen sessions had such a respawn and went on to run stages. The two that did not split had been resumed again before their first stage. In all 13 the opening line has one segment and no name the user gave it, and the later lines hold 44 segments between them. **(verified)**

**[F06] The other cross-line sessions are correct** — 24 more sessions are on a different line from their parent. Every one is a move to another directory, which starts a conversation on purpose. None of the 23 rewinds is split, and none of the 15 Codex sessions. The other instances on this machine that hold data have no rotations at all. **(verified)**

**[F07] Other paths read the same wrong value** — a rewind, a fork and an engine switch also join the line the server's memory holds. `do_spawn_session` uses the named line earlier still, to find a running session to reuse and to close the ones the card left. No recorded case went wrong there. **(verified by reading; the failure itself is inference)**

**[F08] What a split breaks** — the receipts and notes leave the view: all 27 kept for `folded-card-forms` are on the opening line, and after a restart the card's restore returned none. The callsign and the card's name change. The arc's binding stays on the opening line. The transcript and the prompt history survive, because they follow parent links. **(verified, except the binding's effect on a restart partway through an arc, which is from reading)**

**[F09] The fault is old and was half closed once** — the server has taken the named line since `1df91510b` (2026-08-27). The `fresh` intent has lacked a line since `52714669b` (2026-10-13), which fits the first split on 2026-10-31. `f00cc88f2` (2026-10-25) seeded lines from the card bindings, but not on this path. **(verified in the history; that the second commit is what opened the fault to users is inference)**

**[F10] An existing test covers the stage and misses the fault** — `a_rotation_segment_joins_the_entrys_line` starts with the right line in memory. **(verified)**

**[F11] Commits cite a line by its callsign and by the first eight characters of its id** — the `Tug-Session:` trailer carries both. `resolve_session_ids` finds a retired callsign through `minted_tags`, but finds a line's short id only while segments are on that line. A repair that empties a line would break the second. **(verified by reading)**

**[F12] There is a precedent for the repair** — `tugrust/crates/tugcast/src/ink_backfill.rs` runs one-time passes at boot, before any card restores. Its `reanchor_rotated_lines` already places receipts after the turn they followed. **(verified)**

---

## Decisions {#decisions}

**[B01] The recorded line of a session is the only answer to which line it is on.** A spawn may repeat that answer and can never replace it. A line named by the page is used only for a session the ledger does not know, which is how a new conversation begins.

**[B02] The server settles the line once, before anything else in a spawn.** It does so before it looks for a running session to reuse, closes the ones the card left, or hands over to another engine, because each of those reads the line ([F07]). Everything after uses the settled value. When the page named a different line, the server logs both ids as a warning, so a new cause shows itself.

**[B03] The bridge goes on reading the server's memory.** [D167] rules out a lookup there, and with [B01] and [B02] the memory is right. So the fix is in the spawn and not in the rotation.

**[B04] The app window tells a returning card which line it is on.** The `fresh` intent carries the line and its callsign, as the `new` one does. The server's rule is enough to stop the split. This removes the made-up id, and with it the wrong name a card can show until the server answers.

**[B05] Only a new session or a move to another directory starts a line.** A stage, a rewind, a fork and an engine switch stay on the line they came from. So does a Codex session that restarts empty and returns under a new thread id.

**[B06] A one-time repair rejoins the arcs already split, and nothing else.** It takes a stage whose parent is on a different line in the same directory, with every later segment of the stage's line. A directory move is told apart by its kind and its directory, and is left alone ([F06]). The repair runs once at boot, before any card restores, and keeps a copy of each ledger it changes first.

**[B07] The opening line survives.** The segments move onto it, and it keeps its callsign and takes over the card. The later callsign and the later line's short id both still find the conversation, because commits already cite them ([F11]).

**[B08] The repair covers every record that names a line.** Those are in the session, change, shell and search ledgers, the session index and the settings a card's page keeps: segments, minted callsigns, wheel prompts, line runs, automatic resumes, scan rows, file changes, shell exchanges, landing marks, pull request links, search runs, index rows, side questions and staged context. Where a table allows one row per line and both lines have one, the later line's row wins, since it is the newer state. A landing mark is the exception: the higher of the two stands, because its number is the ledger's and not the line's, and a lower one would tell the model again of landings it was already told. Each receipt and note is placed after the turn it followed.

**[B09] The rule for filing receipts does not change.** Filing by the arc's binding instead would not have helped, because the binding stays behind in a split too ([F08]).

---

## Non-goals {#non-goals}

- **Having the bridge look the parent's line up at each rotation.** It would hide a wrong line in memory from the stages and leave every other reader with it. It also goes against [D167].
- **Fixing only the page.** The server would still accept a wrong line from any other path that names one.
- **Rejoining the 24 directory moves.** They are separate conversations by design.
- **Changing what a card does when the user closes a session and resumes it on another card.** That happened on the day of the report and is unrelated.

---

## Exit {#exit}

**One arc**, `one-conversation-per-arc`. The repair comes last, since a repair made before the fix could be undone by the next restart. Its steps, in order:

1. **The failing tests.** On the server: a session recorded on one line, bound at boot, then spawned as `new` naming another keeps the recorded line in memory, and a stage that follows is recorded there. On the card side: a `fresh` intent names the line the app window holds, and a page with no line of its own spawns on the one it was handed. The temporary tests of [F02] and [F03] are these, and both were seen to fail. The one in [F04] put the wrong line in memory by hand, which [B03] leaves as it is, so its place is taken by a test that goes from the spawn through to the stage.
2. **The server settles the line first**, by [B01] and [B02], with the warning.
3. **The hand-off carries the line and callsign**, by [B04]. One existing test in `tugdeck/src/lib/__tests__/body-handoff.test.ts` states the whole intent and will need to state the line.
4. **The other ways a session continues**, by [B05]: the same restart followed by a rewind, a fork, an engine switch, and an empty Codex restart, each staying on its line; and a move to another directory still starting its own.
5. **An app-test of the whole path**: a card restarts before its first prompt, runs an arc through its join, restarts again, and shows its receipts under the same callsign.
6. **The repair**, by [B06] to [B08], tested on ledgers built with a split arc, a directory move and an ordinary arc: the first is rejoined, the other two are untouched, and a second boot changes nothing. Its result is also checked on a copy of the release ledger, where it should rejoin exactly the 13 arcs of [F05] and any split since.

`tuglaws/design-decisions.md` gains the rule of [B01] and [B02] as an amendment to [D167].
