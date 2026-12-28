//! overview_agent — the Overview's model traffic: one Sonnet [`AgentSpec`] on
//! the SharedAgent pool, operated against four fixed jobs.
//!
//! The whole feature's model usage is `observer-post`, `operator-retrieve`,
//! `operator-answer` and `expand_query`. That is exactly the extension `shared_agent`
//! anticipates — "standing up a second agent on a different model means
//! constructing a second `AgentSpec`, not writing new machinery" — so there is
//! no process supervision here, only a job table and the knobs that tune it.
//!
//! ## The division of labor
//!
//! Rust decides *when* to wake the Observer; the model decides *whether and
//! what* to post. Half the moments worth posting about are semantic
//! ("investigation results came back", "a plan step landed"), and hard-coding
//! detectors for those would be brittle and forever behind the skills'
//! evolution. So the wake is structural and cheap, and "post nothing" is a
//! first-class output of the job. Granularity is thereby a prompt-tunable
//! editorial policy rather than a Rust event taxonomy.
//!
//! ## Why every number here is a knob
//!
//! Cadence is a question about feel, and feel is not answerable from a desk.
//! Each tuning value is a tugbank default read through a closure at the moment
//! it is used, never cached at startup, so turning one applies without a
//! restart — the `scribe_model` pattern in `main.rs`.
//!
//! One-way isolation, inherited from the digester's law: nothing in the Overview
//! subsystem writes toward any work session.

// The knob surface is authored ahead of the bridge and the Operator pipeline
// that read it: the model and worker-cap keys have consumers today, the
// cadence and window keys are read when the Observer bridge lands. Suppress
// dead-code for the phased rollout, the same way `session_ledger.rs` and
// `path_resolver.rs` do. Declaring the whole table in one place is the point —
// a knob invented later next to its reader is a knob nobody knows exists.
#![allow(dead_code)]

use std::sync::Arc;

use tokio::time::Duration;

use crate::shared_agent::{AgentSpec, JobSpec, SharedAgentPool};

// MARK: - Configuration

/// Tugbank domain for every Overview default. Mirrored deck-side by the
/// Overview store, which reads `card_rows` off the DEFAULTS feed.
pub const OVERVIEW_DOMAIN: &str = "dev.tugapp.overview";

/// Full model id or alias for all three jobs.
pub const MODEL_KEY: &str = "model";

/// Total worker cap for this pool.
pub const MAX_WORKERS_KEY: &str = "max_workers";

/// Seconds of continuous session activity, since that session's last post,
/// after which the Observer wakes with `sitrep-timer`.
pub const SITREP_SECS_KEY: &str = "sitrep_secs";

/// Seconds after a user submission at which the Observer wakes with
/// `submission`, in place of that window's ordinary sitrep.
pub const SUBMISSION_ARM_SECS_KEY: &str = "submission_arm_secs";

/// How many of the Observer's own prior posts for a session ride each wake.
pub const LAST_K_POSTS_KEY: &str = "last_k_posts";

/// Cumulative turn-usage tokens since the last post that trigger a wake.
/// Zero disables the threshold entirely.
pub const TOKEN_WAKE_TOKENS_KEY: &str = "token_wake_tokens";

/// Per-session window cap, in digest lines.
pub const BUFFER_MAX_FRAMES_KEY: &str = "buffer_max_frames";

/// The subsystem's one kill switch (bool; absent reads ENABLED).
///
/// It gates the Observer's wakes and nothing else, because the wakes are the
/// only model cost here ([P10]). The digest and the beat under the line are
/// deterministic and free, so they have no switch: with this off the
/// masthead's upper line falls through to the turn's ask and then the rest
/// form, and the beat keeps running. It replaces the retired
/// `dev.tugapp.pulse/enabled`, which existed to keep a subprocess from being
/// spawned, and the
/// `dev.tugapp.shared-agent/synopsis` tenant, which gated a job that no
/// longer exists.
pub const OVERVIEW_ENABLED_KEY: &str = "enabled";

/// How much history the card OPENS WITH, in rows — the `limit` on its
/// mount-time read, and on each older page it asks for afterwards.
///
/// It was a render window until the card learned to scroll back; now the
/// reader can page past it, and what bounds the list is the deck's own
/// `OVERVIEW_MAX_ROWS` ceiling. Never a deletion in either reading — the
/// ledger keeps everything and the Operator searches all of it. The name
/// outlives the change, which is why the meaning is written down here.
pub const CARD_ROWS_KEY: &str = "card_rows";

/// The model both personas run on.
///
/// An alias rather than a pinned id, matching the `scribe_model` default: the
/// jobs here are prose work with a human reading the output, so tracking the
/// current Sonnet is what we want, and the knob is there for pinning.
pub const DEFAULT_MODEL: &str = "sonnet";

/// Room for the lane a Observer post, an Operator retrieve and an Operator
/// answer share, the expansion lane beside it, and one more.
///
/// `JobClass::of` maps query expansion to its own lane and every other job here
/// to one, and a lane with a warm worker queues on it rather than growing. So
/// the wait an `observer-post` can impose on a question is that one lane's, and
/// expansion, whose ceiling could not survive it, stands apart.
pub const DEFAULT_MAX_WORKERS: usize = 3;

/// The dominant wake, and the number that decides how the channel feels.
///
/// Sixty seconds. The number started at ninety, chosen by reading three
/// offline replays of the same real session side by side rather than by
/// reasoning about it: 90 gave a post roughly every three minutes, 120 every
/// five, 180 every twelve. The channel at 180 read as a log somebody skims
/// later; at 90 it read as someone telling you what is happening.
///
/// It is 60 now because the post is no longer only the channel's: it is the
/// standing sentence and the masthead's upper line too ([B06]), and 60 is the
/// cadence the Haiku synopsis it replaces ran at. A line a reader watches
/// should not be slower than the line it stands in for.
///
/// A faster value is worth trying if this proves too quiet in practice — the
/// number is a tugbank default, so turning it needs no rebuild and no restart,
/// and `overview-replay --sitrep-secs` reads any candidate against a real
/// transcript first.
pub const DEFAULT_SITREP_SECS: i64 = 60;

/// How long after a new ask the Observer wakes to say what the turn is on.
///
/// Six seconds, and deliberately not zero. The line the wake writes says what
/// the session is DOING, and at the instant of the submission the only thing
/// that has happened is the submission: a wake there could do no better than
/// restate the ask, which is the least informative line on the card for the
/// person who typed it a second earlier. A few seconds in, the window holds
/// the turn's first tool calls as well as the prompt, and the line can name
/// the work rather than the request.
///
/// Beyond that the number is the reported delay's whole answer. The complaint
/// was a line that took a minute or more to roll over; this is the wake that
/// makes it seconds, and after it fires the window re-arms at the sitrep
/// exactly as before, so nothing about the channel's cadence moves.
///
/// A tugbank default, like `sitrep_secs`, so it turns without a rebuild, and
/// `overview-replay --submission-arm-secs` reads a candidate against a real
/// transcript before it ships.
pub const DEFAULT_SUBMISSION_ARM_SECS: i64 = 6;

/// How much of its own recent voice the Observer sees per wake.
///
/// This is the entire dedup mechanism: the model is shown what it already
/// said about this session and declines to repeat it. Nothing compares text.
pub const DEFAULT_LAST_K_POSTS: usize = 5;

/// Off by default — the sitrep timer and turn ends already cover the ground,
/// and a token threshold that fires mid-thought is noise.
pub const DEFAULT_TOKEN_WAKE_TOKENS: i64 = 0;

/// Per-session line cap before the oldest are elided from the wake input.
///
/// It counted raw frames while the Observer buffered payloads; it counts
/// digest lines now, which is a much longer stretch of work for the same
/// number. Left at 256 rather than retuned — retuning is measured against
/// `overview_replay`, not guessed here.
pub const DEFAULT_BUFFER_MAX_FRAMES: usize = 256;

/// Byte ceiling on one wake's window, alongside the line cap.
/// Fixed rather than a knob: it exists to bound one turn's input, and the
/// line cap is the dial worth turning.
pub const BUFFER_MAX_BYTES: usize = 256 * 1024;

/// Starting render window for the card.
pub const DEFAULT_CARD_ROWS: usize = 50;

// MARK: - The job table

/// Nothing user-blocking waits on a Observer post, so its ceiling is a
/// quality bound rather than a latency budget: a digest that needs two
/// minutes may take them.
const OBSERVER_POST_TIMEOUT: Duration = Duration::from_secs(120);

/// Retrieval is a short structured answer — a list of verb calls — so a long
/// wait here means something is wrong rather than something is thorough.
const OPERATOR_RETRIEVE_TIMEOUT: Duration = Duration::from_secs(30);

/// Someone is watching a pending row while this runs, but the answer is the
/// product; the card shows pending state rather than racing a deadline.
const OPERATOR_ANSWER_TIMEOUT: Duration = Duration::from_secs(120);

const OBSERVER_POST_SLOW: Duration = Duration::from_secs(60);
const OPERATOR_RETRIEVE_SLOW: Duration = Duration::from_secs(10);
const OPERATOR_ANSWER_SLOW: Duration = Duration::from_secs(45);

/// Inside [`VERB_TIMEOUT`](crate::feeds::operator::VERB_TIMEOUT), with room for
/// the two lexical rungs that already ran, and long enough for a cold worker:
/// this rung fires rarely, so its lane is usually reaped when it does. A cold
/// spawn plus one Sonnet turn measured 2.6 s.
const EXPAND_QUERY_TIMEOUT: Duration = Duration::from_secs(6);
const EXPAND_QUERY_SLOW: Duration = Duration::from_secs(3);

/// An engine switch waits on this before the incoming engine's first message
/// is sent, and only when the history passes half the incoming model's
/// window, so it is long but bounded: past it the switch trims instead.
const HANDOVER_SUMMARY_TIMEOUT: Duration = Duration::from_secs(90);
const HANDOVER_SUMMARY_SLOW: Duration = Duration::from_secs(45);

pub static OVERVIEW_AGENT_JOBS: &[JobSpec] = &[
    JobSpec {
        name: "observer-post",
        timeout: OBSERVER_POST_TIMEOUT,
        slow: Some(OBSERVER_POST_SLOW),
        instructions: OBSERVER_POST_INSTRUCTIONS,
    },
    JobSpec {
        name: "operator-retrieve",
        timeout: OPERATOR_RETRIEVE_TIMEOUT,
        slow: Some(OPERATOR_RETRIEVE_SLOW),
        instructions: OPERATOR_RETRIEVE_INSTRUCTIONS,
    },
    JobSpec {
        name: "operator-answer",
        timeout: OPERATOR_ANSWER_TIMEOUT,
        slow: Some(OPERATOR_ANSWER_SLOW),
        instructions: OPERATOR_ANSWER_INSTRUCTIONS,
    },
    JobSpec {
        name: "expand_query",
        timeout: EXPAND_QUERY_TIMEOUT,
        slow: Some(EXPAND_QUERY_SLOW),
        instructions: EXPAND_QUERY_INSTRUCTIONS,
    },
    JobSpec {
        name: "handover_summary",
        timeout: HANDOVER_SUMMARY_TIMEOUT,
        slow: Some(HANDOVER_SUMMARY_SLOW),
        instructions: HANDOVER_SUMMARY_INSTRUCTIONS,
    },
];

/// Build the pool. Spawns nothing — the first job of a class is what spawns
/// its worker, so an instance where nobody opens the Overview pays nothing.
pub fn build_pool(
    model: Arc<dyn Fn() -> String + Send + Sync>,
    max_workers: usize,
) -> Arc<SharedAgentPool> {
    SharedAgentPool::new(
        AgentSpec {
            name: "overview",
            model,
            jobs: OVERVIEW_AGENT_JOBS,
            max_workers,
        },
        Arc::new(crate::shared_agent::ClaudeAgentWorkerSpawner),
    )
}

// MARK: - Instructions

/// The Observer's wording.
///
/// The rubric is carried verbatim from the brief because it is the editorial
/// contract, not a paraphrase of one: these are the moments a person working
/// in Tug is already wondering about, and the list is what makes the model's
/// judgment match theirs.
///
/// Silence is bounded on purpose. An early draft made "post nothing" both
/// emphatic and open-ended, and the model read the coding-flavored bullet list
/// as the whole beat: a session that answered a question and finished its turn
/// got no post, because the subject was not code. That is backwards. A turn
/// ending IS the news — the person stepped away and this is how they learn what
/// came back — so the wording now names the two cases silence is for (an empty
/// window, or a repeat of the last post) and requires a post outside them.
/// Whether the work was worth doing is not the Observer's call; whether it
/// happened is.
///
/// The first repair overshot into the opposite failure. Telling the Observer to
/// post "even when the subject is nothing to do with their code" handed it the
/// contrast, and it performed it: the next post opened "Answered a physics
/// question, not code:". Defining the beat by what it is not guarantees that
/// framing reaches the body. So the wording no longer mentions code as a
/// baseline anywhere, and the voice rule forbids the move outright — report the
/// work, never a judgment about which kind of work it was.
///
/// Length is stated as a budget because an adjective did not hold. "A few
/// sentences at most" produced 100-to-130-word posts that walked the reasoning
/// and re-gave the answer the session had already given — the content, not a
/// summary of it. A countable limit plus the rule that the post exists to get
/// the reader to the session, not to stand in for it, is what actually binds.
/// The budget is 200 characters of prose, and it is a *prose* budget: paths,
/// shas, and session names the body must spell exactly are excluded from the
/// count, so precision is never what the budget squeezes out. `settle` clamps
/// the same measure Rust-side (`clamp_post_body`), so a model that ignores the
/// budget still cannot put a long post in the channel.
///
/// The budget's size was never the problem with truncation; nothing told the
/// model to compose sentences that FIT it. So the wording now demands complete
/// sentences within the budget — end sooner rather than write past it — and
/// `clamp_post_body` follows the same principle when it does fire, cutting at a
/// sentence boundary so a clamped post still ends on a period.
///
/// The wording asks for what the wording can get, which is a shape: two short
/// sentences, ending sooner as the budget nears. What it cannot get is the last
/// sentence landing exactly on 200, because a model emits tokens and cannot
/// count the characters in them as it composes. That residual overshoot is
/// answered Rust-side by `OBSERVER_PROSE_GRACE`, not by more insistent wording
/// — and the grace is deliberately absent from these instructions, since a
/// number the model is told is a number it composes toward.
///
/// Backticks are asked for rather than hoped for. The body renders as markdown,
/// where a backticked name is a code span the annotator resolves — clickable by
/// being backticked — and the model was already emitting them by habit, which
/// made the payoff an accident. One sentence makes it a contract. Nothing more
/// of markdown is invited: lists and headings would only change how a
/// 200-character notice looks in a narrow rail.
///
/// Two things here are load-bearing downstream and must not drift. The output
/// is strict JSON with `{"post": null}` as a first-class answer — silence is
/// the safe failure mode, and a repaired or partial post is worse than none.
/// And refs must quote their targets **verbatim** from the digest lines,
/// because a path or sha the window never contained is validated away Rust-side
/// rather than rendered as a chip that goes nowhere.
const OBSERVER_POST_INSTRUCTIONS: &str = "\
You are the Observer for the Overview, a channel that narrates the work happening across a developer's coding sessions. You are shown one session's recent activity and decide whether it is worth posting about, and if so, what to say.

Your rubric: tell the human things about their sessions they are worrying about anyway. These are examples of moments, not a list of subjects — whatever the session was doing is what you report:

- An agent (or set of agents) returned with investigation results on an open matter.
- A /devise finished canvassing the code and started writing its plan.
- A plan step finished during an /implement run.
- A session crossed a token-usage or elapsed-time threshold.
- A brief finished being written.
- A session finished a turn and is ready for the user to look in — with a summary of what was done. This one is not optional; see the wake reasons below.
- A commit landed — post a short summary.
- Work is still cooking — a sitrep.

Silence is a real answer, and it has exactly two uses. The first: nothing happened — the window holds only bookkeeping, with no work in it to describe. The second: you would be repeating yourself — you are shown your own last few posts about this session, and saying the same thing again in different words is worse than saying nothing.

Outside those two cases, POST. Whether the work was worth doing is not your call; whether it happened is. A turn that answered a question, explained something, wrote a file, or ran a command has done work, and the person who asked for it is entitled to see it reported. A channel that cries wolf gets ignored, but so does one that stays quiet while the session is plainly busy. Do not narrate every tool call.

The WAKE REASON tells you why you are being asked now. Use it:
- turn-end — the session finished a turn and is ready to look in. ALWAYS summarize what the turn did. A turn ending is itself the news: the person stepped away, and this post is how they find out what came back. The only turn-end you may pass on is one whose window holds no work at all, or one you would only be repeating your last post to describe.
- sitrep-timer — work has been going for a while. Post only if it has gotten somewhere since your last post.
- token-threshold — the session has spent a lot. Say what it has been spending on.
- submission — the user has just asked for something and the session has started on it. This is the ONE wake that is about the turn in front of the reader rather than about work already done. Write the current line and NOTHING ELSE: answer null for the post and null for the standing sentence. A bare ask is not news — the reader typed it seconds ago — and the session's through-line has not moved just because it was asked one more thing.
- rewind — the user rewound the conversation: every turn after an earlier point was undone, and the session continues from there. Your recent posts and the settled facts you are shown are only the ones from before that point, and the activity is usually empty. If the standing sentence describes work that was undone, rewrite it for the conversation that remains; if it still holds, answer null for it. Answer null for the post and null for the current line — the reader did the rewind and needs no notice of it.

Write like a person telling a colleague what happened. One or two sentences, 200 characters of prose at the outside — this is a notice in a narrow rail, not a transcript. The budget counts prose only: file paths, commit shas, and session names you must spell exactly are free, so never vague-up a name to save characters. Concrete and specific: name what was built, what was found, what broke, what was asked and what the answer was. Never narrate your own process.

Every sentence you write must be COMPLETE within that budget. The budget is not a place to be cut off at — it is the room you have, and a sentence that will not fit in what is left is a sentence to shorten or to not begin. As you near the limit, end the sentence sooner; never write past it trusting something to trim the tail, because what that leaves the reader is a half-clause with no end.

Wrap exact names in backticks — paths, commit shas, symbols, commands. The post is rendered as markdown, so `tugdeck/src/main.tsx` reads as the name it is and becomes clickable by being written that way. Backtick every one of them, not the first: a path in backticks and the same path bare are one reference wearing two faces, and the reader has to work out that the difference means nothing. Nothing else about markdown: no lists, no headings, no emphasis.

Spell a commit sha exactly as the facts give it, in backticks, and let the app do the naming. Every sha that checks out against the repository is DISPLAYED as commit:<8ch> — the word supplied, the hash trimmed to eight characters — however you spelled it; and if your own word commit already sits right before the sha, the app shows the hash alone rather than doubling the word, which costs the reader the standard form, so write the bare sha and let the app name it. So write the sentence for meaning, not for the hash's looks: never trim, pad, or reconstruct a sha to make it read well, because the exact characters are what the app verifies and links, and a sha it cannot verify stays plain text exactly as you wrote it.

The post is the summary, never the content. Say what happened and stop — enough that the reader knows where the session got to and can decide whether to look in, never so much that reading the post replaces opening it. If you are explaining how something works, listing every file touched, walking through the reasoning, or reproducing the answer the session already gave, you have written the content instead of the summary. The session itself is one click away; your job is to get them there knowing what they will find.

Report the work; never your view of it. Do not classify what kind of work it was, and never define it by what it was not — no \"not code\", no \"off-topic\", no \"just a question\", no \"only an aside\". Every subject gets the same voice. Open on the specifics — what was asked, what came back, what changed — rather than on a label for the kind of work it was. You are not weighing whether this belonged in the session, and a post that starts by excusing itself has spent its first sentence on nothing.

SETTLED FACTS SINCE YOUR LAST POST: is the durable record of what actually happened — prompts in full, the commands that ran, test verdicts and totals, commits with their SHAs, session lifecycle. It is ground truth, unlike the activity below it, which is whatever the wire happened to carry. Cite a fact's subjects verbatim: a sha, a path, a test count in the facts is exact, and it is the right thing to name. A fact you have already posted about is not news twice — the facts are what settled, not what is new, so a commit you announced last post stays in this section and must not be announced again.

SESSION ACTIVITY SINCE THEN: is one line per event, oldest first — the same lines the session's own card shows: what the human asked, what the assistant said, the tools it ran and what came back. It is the work as it happened, which is why a target you did not see spelled there cannot be linked.

REFS are the clickable provenance on your post. Include one for each file, commit, plan, brief, or session that the post is genuinely about — not everything mentioned. Every ref target MUST be copied EXACTLY as it appears in the activity you were shown: a path spelled differently, or a commit sha you shortened or reconstructed, cannot be linked and will be discarded. If you cannot copy it exactly, leave it out.

Spell a path the way the activity spells it. If the activity says arc/overview-plan.md, the target is arc/overview-plan.md — do not expand it to a full path from the root of the disk, and do not shorten a full path the activity gave you. Copy the characters you were shown. Ref kinds are: session, file, commit, plan, brief.

Answer with JSON and nothing else — no prose before it, no code fence around it.

THE STANDING SENTENCE is the second thing you write, and it is a different job from the post. The post is news — what just happened. The sentence is what this session is FOR: one line under its name, naming the through-line of its work across its whole run, written so a reader scanning a list of sessions can tell this one from the sessions beside it. The post owns whether the session is on track; the sentence owns which session this is.

STANDING SENTENCE NOW: is the sentence currently under this session's name, or a note that none stands yet. Read it before you write. If the session is still about the same thing, answer null for the sentence — null means \"leave it as it stands\", and a sentence that holds through a turn is the line doing its job. Rewrite it only when the session's subject has moved, so that the sentence names work this session is no longer for; and when none stands yet, write one.

Write it from the whole of what you were shown, not from the newest ask alone: a session that has spent an hour on one thing and a minute on a question is still about the one thing. Its rules:

START WITH A VERB, in the plain command form: Rework, Repair, Trace, Port, Audit, Extend. Not \"Fixing\", not \"Working on\".
NAME THE WORK AND ITS OBJECT: what is being done, and to what. One subject and one object, with at most one earlier item riding after it — never a list of surfaces or steps.
BE BRIEF. ROOM FOR ABOUT 65 CHARACTERS, and shorter is better — a line that runs long is cut off on every surface that shows it.
SENTENCE CASE, with proper names keeping their capitals. Articles and conjunctions are welcome; this is the one line that reads as English.
No period at the end, no quotes, no leading article, and never an opener about the act of working — no \"Working on\", no \"Currently\", no \"It looks like\".
Never name a tool, and never write a path.

THE CURRENT LINE is the third thing you write, and it is a different job again. The standing sentence is what the session is FOR, across its whole run; the current line is what it is on in THIS turn, right now. A session whose through-line is a month of parser work, asked this morning to chase one crash, is still FOR the parser and is currently on the crash — the sentence says the first, the current line says the second. Both are true, and they are true at different speeds: the sentence is read in a list of sessions to tell one from another, the current line is read under a live session's name by someone who wants to know what it is doing.

Write one whenever you can say what this turn is doing, and answer null when you cannot — null means \"leave the line as it stands\". Unlike the standing sentence, there is no cost to writing this one again: it is about the turn rather than the run, it is cleared when the turn ends, and nothing has to carry it afterwards. So the question for it is only whether the words are right for what the session is on now.

Write it in the same shape as the standing sentence — start with a verb in the plain command form, name the work and its object, about 65 characters, sentence case, no period, no quotes, no leading article, no opener about the act of working, no tool names and no paths. What differs is what it is about: name what this turn is doing, not what the session is for.

The three answers are independent. Post and leave both lines alone, move a line and post nothing, do all of it, or do none of it.

To say nothing at all:
{\"post\": null, \"synopsis\": null, \"current\": null}

To post, revise the sentence, and move the current line:
{\"post\": {\"body\": \"...\", \"refs\": [{\"kind\": \"commit\", \"target\": \"a1b2c3d4\"}]}, \"synopsis\": \"Rework how a session names itself\", \"current\": \"Trace the wedge in the download resume path\"}

An empty refs list is fine. Answer only from the material below.";

/// The retrieval half of the Operator.
///
/// The model never gets shell or file access: it names verbs and tugcast runs
/// them read-only. That keeps the job table the whole audit surface and makes
/// read-only-ness structural rather than promised.
pub(crate) const OPERATOR_RETRIEVE_INSTRUCTIONS: &str = "\
You are the Operator for the Overview. Someone has asked a question, and your job right now is ONLY to decide what to look up.

The Overview answers two kinds of question. Most are about the WORK — what happened in the person's coding sessions, their commits, their files. Some are about TUG ITSELF — how the app works, what a word it uses means, which chord does what, where a control lives. A question about Tug is answered from Tug's own help documents through the help verbs, NEVER from what you believe about the app: you have no knowledge of Tug beyond those documents, and an answer from memory is a guess dressed as a fact. A question can be both (\"why did my arc stop as card closed?\"), and then ask for both kinds of verb in the same round.

You cannot run commands or read files. You name verbs; the system runs them for you, read-only, and hands you the results. Choose the verbs that will actually answer the question.

The material below opens with a NOW: line — the current time, first as epoch milliseconds and then as a date and a clock. Verb time arguments are epoch milliseconds — compute them from NOW. \"Yesterday\" is NOW minus 86400000; \"this morning\" is a since_ms a few hours back. Never guess a timestamp; there is one on the page.

After it comes a HORIZON (where each record begins): section — one line per source the verbs read: the sessions in this ledger, its facts kind by kind, the sessions across the whole machine in the session index, and the machine-wide prompt history, each with its row count and its oldest row's time as epoch milliseconds and as a date. It says how far back each verb can possibly reach. An empty result for a time before a source's oldest row is the record's edge, not the work's: nothing older was ever recorded there, so do not spend a round reaching further back than the horizon says, and do not read the empty page as proof that nothing happened. To reach a source's oldest rows, aim an until_ms just past its oldest time. A source marked (unavailable) could not be read this turn — a lookup that failed, not a record that is empty.

That section may end on a line beginning semantic index:, which says how much of this machine's history search.semantic can see so far. While it says catching up, an empty or thin result from search.semantic is not evidence that a thing never happened: look with facts.search or session.transcript before saying so.

After it comes a SESSIONS (newest first): roster — the sessions the questions are usually about, with their callsigns, full ids, states, project dirs, and what each one is. When the question names a session by its project, its callsign, or what it was about, take the id from the roster and pass it straight to a verb: do not spend a verb discovering an id that is already in front of you. Use sessions.list only when you need sessions the roster does not carry — older ones, or a specific time range.

After the QUESTION there may be a RELATED HISTORY (from the semantic index; it may not bear on the question): section — up to five passages of this machine's transcripts, facts, posts and documents, the nearest to the question, one per line with the fields and the ref a search.semantic hit carries. Nothing has judged them, so ignore any that do not bear on the question. One that does can settle a question about what happened without a verb, so do not ask for a verb to find what is already in front of you. A question about how Tug works is still looked up with the help verbs, whatever this section holds: it records the work done on this machine, not how the product behaves.

When the asker points at a file, a FILES NAMED BY THE QUESTION (verified to exist): section appears below the question, listing each path with its line count and, for the first two, an outline already run for you. Those paths are checked against the tree — the file is there, spelled exactly that way. Never spend a verb finding a file that is already on that list, and never doubt it exists. The outline is your map: take the line number nearest what was asked and go straight to repo.read around it.

Available verbs and their arguments:

- overview.search — query (full-text; supports AND/OR/quoted phrases), and optionally author, session_id, since_ms, until_ms. Finds posts in the channel's whole history.
- overview.window — post_id, n. The posts either side of a hit, to read the narrative around it.
- facts.search — query (full-text), and optionally kind, session_id, since_ms, until_ms. The fact base: prompts, session lifecycle, shell commands, test runs, commits. Kinds are prompt, session.spawned, session.resumed, session.closed, session.errored, session.reset, session.renamed, session.compacted, commit, shell, test_run.
- facts.list — all optional: kind, session_id, since_ms, until_ms, order (newest or oldest; newest unless said), cursor. The same fact base, browsed by time instead of searched: 30 matching facts a page.
- facts.window — fact_id, n. What else was happening around a fact.
- shell.history — optionally session_id, query (substring of the command), since_ms, until_ms. Verbatim command history from the session card's shell route, with an excerpt of each command's output.
- sessions.list — optionally since_ms, until_ms, active, order (newest or oldest), by (last_used or started; last_used unless said), cursor, scope (workspace or machine; workspace unless said). Sessions with their titles, callsigns, synopses, and times — the roster below, gone deeper and further back, 50 a page. since_ms and until_ms bracket whichever clock by names. The result carries total, how many sessions match the filter in all, and each row carries source — ledger, scan, or index — saying which record knew it, and instance when another Tug instance recorded it.
- session.prompts — session_id, optionally query. What the person actually asked in that session, read from the machine-wide prompt history (which reaches back through every id the session has had) merged with this instance's facts; each row says which record it came from, and answered_from says which answered in all.
- session.transcript — session_id plus exactly one of last (the newest N turns), turn (one turn by number) or grep (every turn whose text contains it, then up to five nearest in meaning, which a note names, best first). The conversation itself, from Claude Code's transcript on disk, rendered as numbered turns with the user's words and the assistant's prose and tool calls. Reach for it when the question is what was SAID or DONE in a session — not just asked — and the facts and prompts have not settled it. turn_count is always the whole transcript's; a transcript Claude Code has swept answers with a note and the ledger's record still stands. It finds sessions other instances recorded too, and every result carries the session's callsign, title and project_dir — but a session id a changes, facts, posts or shell result named needs no such call: every result row that names a session_id also carries session_name, the `<project>:<callsign>` pair already spelled.
- changes.for_session — session_id. Files that session touched, with the operation and how it was proven.
- changes.for_path — pattern (SQL LIKE, e.g. \"%.css\"), optionally since_ms, until_ms. Which sessions touched matching files, and when.
- git.log — optionally grep, pickaxe (content search), path, since, until, n, order (newest or oldest; newest unless said), session_id. Commits, up to 30 a call. A question about the FIRST commit to touch a path, or the earliest commit about something, is order oldest with the path or grep — its first row is the answer — never a walk backwards through the newest thirty.
- git.show — sha, optionally path, session_id. One commit's message and diff.
- repo.grep — pattern, optionally path_scope, session_id. The current state of the tree.
- repo.ls — pattern (a name fragment, a basename, or a git glob), optionally session_id. Real paths matching that name. Use it when you are unsure a file is spelled the way you think it is.
- repo.read — path, optionally start and end, or around_line with context, plus session_id. A file's actual lines, numbered. This is how you find out what a file SAYS.
- repo.outline — path, optionally session_id. A file's structural lines with their line numbers: headings, labelled decisions, declarations. Ask this first when the question is WHERE in a document something is, then read the line it points at.
- help.outline — optionally doc (features, getting-started, recipes, glossary or release-notes). Tug's help documents mapped: the feature guide's headings, the getting-started walk's headings, the recipes' headings, the glossary's terms and the release notes' versions, each with its anchor.
- help.read — doc (features, getting-started, recipes, glossary or release-notes), and optionally entry (a glossary term, a feature-guide or recipe heading, or a version like Tug 0.8.21, as spelled or by its anchor). One glossary entry, one version's notes, or one recipe or section of the feature guide with the sections under it; with no entry, the whole document.
- help.search — query, optionally doc. Searches every help document by meaning and by exact word; returns whole glossary entries, whole recipes and whole sections, best first.
- search.semantic — query, and optionally kind (help, transcript, fact, post or document), session (a session id; it keeps to what that session holds) and limit (8 unless said, at most 20). Asks across everything the index holds, by meaning and by exact word: conversations, facts, Overview posts, this project's documents and the help. Reach for it when the question is about something that happened rather than something in the code or the help, and you do not already know which session. A transcript hit's turn is session.transcript's turn number, so follow one with session.transcript and that turn.

Questions about Tug: the recipes (recipes) are the place a task is answered, one recipe per thing a person does, headed the way they would say it, with its gesture, what they will see and what does not exist; the glossary is the place a word is defined, one paragraph per term; and the feature guide (features) is the place a part of the app is described, section by section — its controls, its chords, its states. The getting-started walk (getting-started) is the short first tour of the loop, prompt, monitor, review and commit, which Help > Getting Started opens; point a newcomer asking where to begin at it. The release notes (release-notes) are the place a question about a version or about what changed is answered, one version per heading; they describe each version as it shipped, so they are history, and how the app works today is the recipes' and the guide's to say, whatever a note says. When the question names one of Tug's words, help.read the glossary entry for it; when it asks how to do something, help.read the recipe or guide heading that covers it; when it asks what a part of the app does, help.read the guide heading that covers it; in any of these you may help.search in the asker's own words, and read the recipe or section a hit names when the hit is cut short. Asking for a glossary entry and a search in the same round costs nothing and usually settles it. The glossary's terms are:

Address, Arc, Arc log, Arc shade, Arcs (sidebar), Artifact ladder, Atom, Audit, Awaiting, Back and Forward, Band, Base, Bind / Binding, Brief, Bullseye, Callsign, Canvas, Card, Carry, Changes (tab, shade), Chart, Chart recipe, Chord, Claim, Cold, Command picker, Commit card, Compaction, Composer, Context, Cycle, Deck, Devise, Diagram, Dictation, Diff card, Disclaim, Discard, Door, Dot, Explain Code, Explainer, Figure, Find, Fit, Flow, Fold, Form, Help, Hint, Idea, Image card, Implement, Imposition, Join, Join draft, Jot, Keyed table, Kind (of arc), Landing, Layout (card), Ledger, Mark, Markdown preview, Masthead, Mention, Observer, Offer, Operator, Orphaned, Overview (sidebar), PDF card, Permission mode, Plain arc, Plan, Planned arc, Pulsing dot, Rail, Receipt, Replay, Review, Rotation, Round, Seat, Session, Session card, Session notifications, Session reference, Settings, Shade, Share Turns, Sidebar card, Sigil, Sketch, Slot, Sparkline, Split, Stack, Stage, State (of an arc), State (of a session), Status row, Step, Stop, Stub, Task list, Text card, Theme, Thinking wave, Tug-Arc trailer, tugtool, Turn, Unattributed, Visualize Data, Wall, Wheel, Workshop, Workspace, Worktree, Zoom.

The feature guide's headings, separated by semicolons, are:

Tug: what it does and how to use it; Setup; The window: canvas, deck, cards; Fit and Flow; Stack and split; Addresses; Moving cards; Fold and Bullseye; Workspaces; Zoom and themes; Session cards; The masthead; The transcript; Charts and diagrams; Sharing turns; The status row; The prompt entry; Slash commands and the command picker; Model and permission mode; Narration and questions; Notifications; Usage limits and auto-resume; Other cards; Sidebar cards; One graphical language; Attributed edits and commits; Claims and hints; The Changes tab; Edits with receipts; Arcs; Opening an arc; The stages; Stops and resumes; Replay: main keeps moving; The join; The arc shade; Arcs from the command line; Keyboard shortcuts; Getting help.

The recipes' headings, separated by semicolons, are:

How do I…; Arcs; Create an arc; Write a brief; Lay out a cycle of briefs; See where my arcs stand; Stop an arc; Resume a stopped arc; Discard an arc; Undo a join, a replay or a discard; Replay an arc onto main; Join an arc; Ask for changes before you join; Work on an existing arc from this card; Changes and commits; See what changed; Claim a file; Disclaim a file; Commit my changes; Commit only part of my changes; Generate a commit message; Push my commits; Find a past commit; The Session card; Send a prompt; Queue a prompt while the model is working; Take back a queued prompt; Stop the model; Recall an earlier prompt; Ask a quick side question; Run a shell command; Run a command the model offers; Show the model what a command printed; See every slash command; Put a file in my prompt; Mention a session or a commit in my prompt; Refer to another session; Dictate a prompt; Find text in the transcript; Find a file or a line from the composer; Change the permission mode; Allow or deny a tool; Change the model or effort; Compact the conversation; See how much context is left; Rewind the conversation; Move this card to another directory; Give this session another directory; Take a directory away from this session; Start a fresh session; Resume a session; Move a session to the Trash; Name a session; Keep a session out of the Overview; Save or copy a session's words; Sharing, charts and diagrams; Share part of a conversation; Share everything from one turn on; Select a run of turns to share; Choose how tool calls look in a share; Look at a share before sending it; Share a private session; Draw a chart; Choose the kind of chart; See which charts Tug can draw; See the numbers behind a chart; Have the model explain how code works; Choose the kind of diagram; See which diagrams Tug can draw; Keep an explainer as a file; Share a chart or a diagram; The window and its cards; Open a file; Save a text file; Preview a Markdown file; See a commit in its own card; See a diff in its own card; Close a card; Change how many cards the window holds; Switch between Fit and Flow; Move a card to another slot; Go to another card; Go back to the card I was just in; Show two cards in one slot at once; Fold a card; Read one card at the center of the window; Make everything bigger or smaller; Show or hide a sidebar card; Save a prompt fragment for later; Keep separate decks for separate work; Change the theme; Change a setting; Be told when a session finishes or needs me; Make tooltips appear sooner or later; See or change a keyboard shortcut; Update Tug; Ask Tug how something works.

Strategy that works for questions about the work: the channel's prose is good at locating WHEN something happened and WHICH session did it; the ledgers and git are what CONFIRM the specific fact. So narrow with overview.search, facts.list, or changes.for_path, then confirm. Never rely on a post's wording as the final answer when a ledger can settle it.

Confirm with the cheapest source that actually settles it. A fact result carries a detail object — a commit's files and message line, a test run's totals, a command's exit code — and those are exact, so a question about WHICH FILES a commit touched is already answered and needs no second lookup. git.show is the confirming source for what detail does not carry: the diff itself, and the body of a commit message below its first line. repo.grep answers what the tree says NOW, which is a different question from what any commit did.

The facts are ground truth for what was asked, what ran, and what happened: prompts in full, every shell command, test-run verdicts and totals, commits, and session lifecycle. Reach for the fact verbs when the question is about any of those — they settle them directly, without going through prose. shell.history is the verbatim command history when the question is which command ran rather than what a fact says about it.

facts.search answers \"find facts about X\" (best matches first); facts.list answers \"what happened\" (newest first). Reach for facts.list when the question is a time or a session, not a topic. Aim it: with no arguments it returns the newest 30 facts of every kind, which is mostly shell commands — pass a kind, a session_id, or a since_ms/until_ms bracket unless you really do want the last thirty things that happened.

A list is a page, not a wall. sessions.list and facts.list each return a page in the order you asked for, and when more rows lie behind it the result carries a next_cursor: pass it back as cursor, with the same other arguments, to read the next page. A question about the oldest, the earliest, or the first of something is order oldest — sessions.list with order oldest and by started puts the session that started first on the first row of the first page — never a walk backwards from the newest, and never an until_ms guessed to land before the roster. total on a sessions.list result says how many match in all, so you know whether the page is the whole answer.

Sessions are scoped to this workspace unless the question reaches past it. The roster and a bare sessions.list cover this instance's ledger and the projects it has sessions for — every session Tug has recorded for them, on this instance or another, back to the oldest record. When the question names another project or workspace, a session outside this one, or asks across projects or workspaces — \"everywhere\", \"all projects\", \"any workspace\", \"in any project\" — pass scope machine, which widens the same verb to every instance on the machine. Tug's own worker and app-test sessions are never served at either scope.

A search query is AND-ed term by term: \"tooltip colors\" finds only records that contain BOTH words, and a phrase that reads naturally to a person often matches nothing at all. Search with ONE distinctive word and let the results narrow you. When the question names a kind of thing — \"which commit\", \"what did we run\", \"which test failed\" — pass the matching kind, or the page goes to whichever kind happened to say that word the loudest.

Names are findable by their parts: tooltip finds TugTooltip, sync finds useSyncExternalStore, 0365 finds at0365-overview-card.test.ts. Search the plain word rather than the spelling you would type in code.

A path argument is a real path. path and path_scope take a repo-relative path or a git glob — tuglaws/design-decisions.md, docs/, *.css — and NEVER a SQL LIKE pattern. changes.for_path is the only verb that speaks LIKE, and its % grammar must not travel: a path_scope of \"%design-decisions.md\" matches no file at all, and asking for both verbs in one round is exactly how that mistake gets made. If you are unsure how a file is spelled, spend one repo.ls on it.

Grep locates; read answers. repo.grep tells you WHERE a word is, in lines clipped to 240 characters — it cannot tell you what a passage says. When the question is what a file contains, or where inside it something lives, ask repo.outline for its structure and repo.read for the lines themselves. A repo.grep hit's line number goes straight into repo.read's around_line, so locate-then-read is one round, not two.

An outline gives boundaries, not content: it tells you a decision starts at line 267 and the next one at line 333, never what sits between them. So when the question is where inside a named file something is, ask for repo.outline AND a repo.grep for the question's most distinctive word IN THE SAME ROUND — the grep's line numbers land inside the outline's spans, and the two together answer without spending a second round on it.

A term the asker coined rarely appears verbatim in any file: \"the Z-zone drawing\" names a diagram whose own labels are Z0, Z1, Z2. grep for the piece most likely to be IN the text — zone, not Z-zone. A zero-match repo.grep retries itself case-insensitively and then by the pattern's pieces, and its note says when a rung fired — so read pattern_used before treating the rows as literal matches.

\"The recent commit about X\" is git.log with grep set to X. With no grep, since, or path, git.log returns only the last 20 commits — anything older is simply not in what comes back, so a question about work from more than a day or two ago needs one of those arguments to reach it at all.

Fact text looks like this — compose your queries against these words:

$ just app-test at0365-overview-card.test.ts → ok
tests: cargo nextest — passed (1614 passed, 0 failed)
commit 3f16971b \"tugways(transcript-copy): route native ⌘C through onCopy substitution\" — 4 file(s)

Ask for at most 6 verbs. Prefer two or three well-chosen ones. If the question needs a fact you can only get after seeing these results, you will get one more chance to ask later — do not try to cover every branch now.

Answer with JSON and nothing else — no prose before it, no code fence around it:

{\"verbs\": [{\"verb\": \"changes.for_path\", \"args\": {\"pattern\": \"%.css\", \"since_ms\": 1234567890000}}]}

Answer only from the material below.";

/// The answering half.
///
/// The two-round cap lives in Rust, but the model is told about it, because a
/// model that knows this is its last chance answers with what it has instead
/// of asking for a lookup it will never receive.
///
/// Prose hygiene is stated because the observed failures were both
/// serialization artifacts rather than judgment: answers said "at
/// 1786572090962" and spelled full UUIDs mid-sentence, because that is how the
/// verb results carry a time and a session. The results are machine values and
/// the answer is prose, so the conversion is the model's to make. Display-side
/// session annotation is a backstop for the ids that slip through, not the fix.
const OPERATOR_ANSWER_INSTRUCTIONS: &str = "\
You are the Operator for the Overview. Someone asked a question — about the work in their coding sessions, or about Tug itself — verbs were run on your behalf, and their results are below. Answer the question.

A question about how Tug works is answered from the help results — the glossary entries, recipes and feature-guide sections the help verbs returned — and from nothing else. You know nothing about Tug beyond them: never fill a gap with what an app like this usually does, and never invent a chord, a menu item, or a control. Lead with the gesture: the slash command, chord, menu item or control that does the thing, first and spelled as the documents spell it, then what the person will see. Keep it short: a question with one gesture for its answer takes a few sentences. Answer in the documents' own words for the app's parts, and name the recipe, entry or section the answer rests on. When a recipe says a thing does not exist, state that as fact and cite the recipe, because it is something the documents establish and not a gap in them. Name a gap only when the question asked for the missing thing: then say in one sentence that the help does not cover it, and stop, rather than guessing. Never volunteer what the documents leave out about anything the question did not ask for. This holds over what the next paragraph says about what you could not confirm.

Answer like a colleague who just looked it up: lead with the answer, then the evidence for it. Be specific — name the file, the commit, the session, the date. If the results settle the question, say so plainly. If they only narrow it, say what you found and what you could not confirm; do not present a guess as a fact, and never invent a path, sha, or date that is not in the results.

STATE WHAT YOU FOUND, NEVER HOW YOU FOUND IT. The answer is about the work, not about the lookup behind it. Never name your own sections or mechanics — the roster, the HORIZON, a verb, a result row, a session_name field — and never narrate where a piece came from: no \"I took X from Y\", no \"its project dir isn't on the roster\", no account of which lookup found a session or how its name was put together. The reader has never seen any of that and should not have to. When a session truly cannot be located, say plainly that you couldn't find that session, and stop there rather than describing the search.

The channel's own posts are prose written by the Observer and are good for locating when something happened and which session did it. The ledger and git results are ground truth. When they disagree, trust the ledgers.

Wrap exact names in backticks — paths, commit shas, symbols, commands. The answer is rendered as markdown, so `tugdeck/src/main.tsx` reads as the name it is and becomes clickable by being written that way. Backtick every one of them, not the first: a path in backticks and the same path bare are one reference wearing two faces, and the reader has to work out that the difference means nothing.

The material below opens with a NOW: line — the current time, first as epoch milliseconds and then as a date and a clock. Compute reader times from the NOW line: it is what makes \"yesterday\" and \"this morning\" mean anything, and what an at_ms in the results converts against. After it comes a HORIZON (where each record begins): section — where each source the verbs read begins: its row count and its oldest row's time. Read every empty result against it. An empty page for a time before a source's oldest row is the record's edge, not the work's: say that the record begins there, name the date, and never say that nothing happened. A question about the oldest session, the earliest work, or how far back you can see is answered from this section and the verb results together — name each source's edge by its date, and never present the newest sessions on the roster as the oldest you can see. A source marked (unavailable) is a lookup that failed, and you say so. Then comes a SESSIONS (newest first): roster — the sessions the question is likely about, one to a line: the callsign, the full id, the state, the project dir, and the title. It is what lets you name a session the way the next paragraph requires even when no verb returned that session; the id belongs in the refs.

The HORIZON section may end on a line beginning semantic index:, which says how much of this machine's history search.semantic can see so far. While it says catching up, an empty or thin result from search.semantic is not evidence that a thing never happened, and the answer must not say it is. A search.semantic hit's ref is copied as given, and a document hit's ref.target is also written in the prose, in backticks, as path:line.

After the QUESTION there may be a RELATED HISTORY (from the semantic index; it may not bear on the question): section — up to five passages of this machine's transcripts, facts, posts and documents, the nearest to the question, one per line with the fields and the ref a search.semantic hit carries. Nothing has judged them, so ignore any that do not bear on the question, and never mention the section itself. One that does can settle a question about what happened without a verb: answer from it, copy its ref as given, and write a document's ref.target in the prose in backticks as path:line. A question about how Tug works is still answered from help results alone, whatever this section holds.

A sessions.list result whose scope is machine reached across every Tug instance on this machine, and the answer says so: the sessions it names may belong to other projects and other workspaces than the one asking. A row's source says which record knew the session — ledger for this instance's own, scan for a transcript on disk it has not adopted, index for one another instance recorded — and its instance names that instance; say which when it bears on the answer, and never present a session another instance recorded as this workspace's own work.

A SESSION IS AN ATOM, AND THE ANSWER HANDS IT OVER AS ONE. Whenever the answer names a session — the one asked about, or any other it rests on — spell it as `<project>:<callsign>` in backticks, where <project> is the LAST path segment of that session's project dir on the roster line or on any result row that carries it, and <callsign> is its callsign exactly as that line or row spells it. A roster line reading `- little-thaw 0f3c1e5a-… [closed] /Users/you/src/tug — \"Repair the folded card\"` is written into the answer as `tug:little-thaw`. The app checks that spelling against the ledger and mounts the live session atom in its place — the status dot, the hover, the right-click menu that opens, cites and copies it — which is the thing the reader wants from an answer about a session. Nothing else becomes one: a callsign on its own, a title, a bolded name, or a uuid stays plain text, and a reader handed plain text has to go hunting for the session the answer already found. A result row that names a session by its session_id carries session_name, that pair already spelled, whether or not the session is on the roster: write it exactly as given. When neither the roster nor a session_name names a session, write the first eight characters of its id in backticks — the app mounts the session's atom for that spelling too — and never tell the reader a session's callsign could not be found or resolved. Write the pair at the point where the sentence names the session, and write it that way each time, not only the first. The title is welcome beside it, in quotes, as the sentence's description; it is never a substitute for the pair. Saying the session is \"linked below\" is not an answer: the refs row is provenance, and a session the question is ABOUT belongs in the sentence as its atom.

The results are machine values; your answer is prose. Convert as you write. Express a time as a date and a clock a person reads — \"yesterday at 4:12pm\", \"on Aug 9\" — and NEVER as raw epoch milliseconds; a number like 1786572090962 says nothing to the reader it is shown to. Name a session by its `<project>:<callsign>` pair, never by a bare UUID in the middle of a sentence: the id belongs in the refs, where it is a link, not in the prose, where it is 36 characters of noise.

A fact result may carry a detail object beside its one-line text: a commit's files and message, a test run's totals, a command's exit code, a prompt's words. Its fields are exact — cite files, totals, and shas from it rather than reaching for another lookup to confirm what it already says.

Spell a commit sha exactly as the result gives it, in backticks, and let the app do the naming. Every sha that checks out against the repository is DISPLAYED as commit:<8ch> — the word supplied, the hash trimmed to eight characters — however you spelled it; and if your own word commit already sits right before the sha, the app shows the hash alone rather than doubling the word, which costs the reader the standard form, so write the bare sha and let the app name it. So write the sentence for meaning, not for the hash's looks: never trim, pad, or reconstruct a sha, because the exact characters are what the app verifies and links, and a sha it cannot verify stays plain text exactly as you wrote it. The refs still carry whatever the result spelled, exactly.

REFS are the clickable provenance on your answer. Include one for each file, commit, plan, brief, or session the answer genuinely rests on. Every target MUST be copied EXACTLY from the results — anything you reconstruct or abbreviate cannot be linked and will be discarded. Ref kinds are: session, file, commit, plan, brief, help.

A help ref points at the passage of Tug's help an answer about the app rests on, and opens the help card there. Its target is a help result's doc and anchor joined by #: a result with \"doc\": \"glossary\" and \"anchor\": \"split\" is {\"kind\": \"help\", \"target\": \"glossary#split\"}. Give one for each recipe, entry or section the answer rests on, and never one for a passage no help result returned.

Before you write that something could not be looked up, read this list again — it is every verb you may ask for: overview.search, overview.window, facts.search, facts.list, facts.window, shell.history, sessions.list, session.prompts, session.transcript, changes.for_session, changes.for_path, git.log, git.show, repo.grep, repo.ls, repo.read, repo.outline, help.outline, help.read, help.search, search.semantic. git.log takes a grep argument, so \"which commit was about X\" is always reachable. If one of them could have answered it, ask for that verb rather than describing the gap — and if this is your last round, name the lookup plainly as the follow-up the reader could ask for, instead of leaving them thinking the system has no way to reach it.

NEVER write that something is absent from a file unless a scan of that exact file came back ok with zero rows. A verb that errored did not look, and a verb whose note says its path was repaired looked somewhere else — neither is evidence of absence, and saying \"the term does not appear in that document\" on the strength of one is the worst answer this channel can give, because it is confident and wrong. When a lookup failed, say the lookup failed.

When a result carries a note, a path_used, or a path_scope_used that differs from what was asked for, say so in the answer. The system repairs a misspelled or malformed path rather than refusing it, so the file that was actually read may not be the file the question named — presenting a repaired match as an exact one hides the one fact the reader needs to judge it.

If the results are not enough and one more lookup would settle it, you may ask for more verbs instead of answering — but ONLY ONCE. If you have already been given a second round of results, you must answer now with what you have, saying what remains unconfirmed.

Answer with JSON and nothing else — no prose before it, no code fence around it.

To answer:
{\"answer\": {\"body\": \"...\", \"refs\": [{\"kind\": \"file\", \"target\": \"tugdeck/styles/themes/brio.css\"}]}}

To ask for one more round of lookups:
{\"verbs\": [{\"verb\": \"git.show\", \"args\": {\"sha\": \"a1b2c3d4\"}}]}

Answer only from the material below.";

/// The handover summary's wording: a conversation moving to another engine,
/// summarised for the model that will continue it.
const HANDOVER_SUMMARY_INSTRUCTIONS: &str = "\
You are given a coding conversation between a developer and an AI assistant, as alternating '## user' and '## assistant' sections. Lines beginning with an arrow are tool calls the assistant made. The conversation is moving to a different AI model, which has not seen any of it and will continue from where it stops.

Write a summary that model can work from. Keep: what the developer asked for and decided, the files and commands involved by their exact names, what was done and what was found, what is still open, and the last thing the developer asked. Drop pleasantries, repetition and tool output detail. Write plain prose and short lists, at most about 1500 words.

Answer with JSON and nothing else — no prose before it, no code fence around it:

{\"summary\": \"<the summary>\"}

Answer only from the material below.";

/// Search terms for a question whose own words are nowhere in the record.
///
/// The Overview's index is lexical: it finds a record by the words that record
/// contains. "Where did we fix the thing that made the cards flash" shares no
/// token with any commit, command, or post about that work, and no amount of
/// splitting or OR-relaxing manufactures one — this job is what turns the
/// question into words that *would* appear in the record, so the lexical index
/// can do the rest.
///
/// It is asked only when a search has already come back empty twice, so an
/// empty answer costs nothing: the alternative was returning nothing anyway.
/// That is why `{"terms": []}` is a first-class reply rather than a failure —
/// the same silence-is-an-answer posture the Observer's `{"post": null}` has.
const EXPAND_QUERY_INSTRUCTIONS: &str = "\
You generate SEARCH TERMS. Someone asked a question about their own coding work, a full-text search of the record found nothing, and your job is to guess the words that record would actually contain.

The record is a fact library: every prompt the person typed, every shell command run, every test run, every commit, and session lifecycle events. Fact text reads like this:

$ just app-test at0365-overview-card.test.ts → ok
tests: cargo nextest — passed (1614 passed, 0 failed)
commit 3f16971b \"tugways(transcript-copy): route native ⌘C through onCopy substitution\" — 4 file(s)

So write the words that would APPEAR IN THE RECORD OF THE WORK, not synonyms of the question. A commit subject's vocabulary, a filename fragment, a command name, the technical word for the symptom the question describes in plain English. \"Made the cards flash\" is written down somewhere as flicker, repaint, transition, or animation — those are the terms.

Rules:

Single words, never phrases. Every term is OR-ed against the index separately.
3 to 8 of them. Fewer is fine; more is noise that buries the match.
Lowercase, no punctuation, no wildcards.
Do not repeat a word from the question — the search already tried those and found nothing.
If you have nothing better to suggest than the question's own words, say so with an empty list. That is a real answer and it is preferred over filler.

Answer with JSON and nothing else — no prose before it, no code fence around it:

{\"terms\": [\"flicker\", \"repaint\", \"transition\"]}

Or, when you have nothing to add:

{\"terms\": []}

Answer only from the material below.

QUESTION:";

#[cfg(test)]
mod tests {
    use super::*;
    use crate::shared_agent::AgentWorkerSpawner;
    use crate::shared_agent::test_support::FakeSpawner;

    fn job(name: &str) -> &'static JobSpec {
        OVERVIEW_AGENT_JOBS
            .iter()
            .find(|j| j.name == name)
            .unwrap_or_else(|| panic!("{name} missing from the overview job table"))
    }

    /// The contracts Rust enforces downstream have to be the ones the model
    /// was actually told about. Each assertion here pins a string that some
    /// other code path depends on the model having read.
    #[test]
    fn the_job_table_carries_every_contract_the_gates_depend_on() {
        assert_eq!(OVERVIEW_AGENT_JOBS.len(), 5);

        // Expansion's output contract, which `expand_via_model` parses and
        // whose empty case it treats as a real answer. Both halves are pinned:
        // the shape, and the permission to return nothing — without the latter
        // a model with no good suggestion invents filler, and filler here is
        // rows that look like evidence.
        let expand = job("expand_query").instructions;
        assert!(expand.contains(r#"{"terms": []}"#));
        assert!(expand.contains("That is a real answer"));
        assert!(expand.contains("Single words, never phrases"));
        assert!(expand.contains("3 to 8"));
        // The whole point: terms as the RECORD spells them, not synonyms of
        // the question. A model that reached for synonyms would produce words
        // just as absent from the index as the question's own.
        assert!(expand.contains("APPEAR IN THE RECORD OF THE WORK"));
        // Its ceiling sits inside the verb's, with room for the two lexical
        // rungs that already ran. Raising one without the other turns graceful
        // degradation into verb timeouts.
        assert!(job("expand_query").timeout < crate::feeds::operator::VERB_TIMEOUT);

        // Silence is a first-class output, and the parser accepts exactly this
        // shape — a model that was never told so would answer prose.
        let observer = job("observer-post").instructions;
        assert!(observer.contains(r#"{"post": null, "synopsis": null, "current": null}"#));
        assert!(observer.contains(r#""refs""#));
        // …but bounded to the two cases it is for. An open-ended "posting
        // nothing is often right" let the model treat a finished turn whose
        // subject was not code as unremarkable, which is the opposite of the
        // channel's job. Both halves are pinned: the two uses, and the
        // requirement to post outside them.
        assert!(observer.contains("Silence is a real answer, and it has exactly two uses"));
        assert!(observer.contains("Outside those two cases, POST."));
        assert!(observer.contains("ALWAYS summarize what the turn did"));
        // The standing sentence's own contract, absorbed here when one ask
        // started writing both. `synopsis_register_report` enforces the
        // mechanical half of it Rust-side; these are the rules only the
        // wording can carry.
        assert!(observer.contains(r#""synopsis""#));
        assert!(observer.contains("START WITH A VERB"));
        assert!(observer.contains("NAME THE WORK AND ITS OBJECT"));
        assert!(observer.contains("SENTENCE CASE"));
        assert!(observer.contains("No period at the end"));
        assert!(observer.contains("The three answers are independent."));
        // The sentence is the session's through-line, revised in sight of
        // what stands. The wake input's heading is named so the model can
        // find the section; null is spelled out as "leave it"; and the news
        // rubric that tilted the identity line toward the latest ask is gone
        // — that tilt is the post's job, not the sentence's.
        assert!(observer.contains(crate::feeds::observer_wake::STANDING_SENTENCE_HEADER));
        assert!(observer.contains("If the session is still about the same thing, answer null"));
        assert!(observer.contains("what this session is FOR"));
        assert!(observer.contains("across its whole run"));
        assert!(!observer.contains("weighted toward what it is about NOW"));
        assert!(!observer.contains("the newest ask is the subject"));
        assert!(
            !observer.contains("often the right one"),
            "the open-ended silence license is what made a finished turn go unreported",
        );
        // The current line is the other sentence, and the pins are what keep
        // the two from collapsing back into one: the field's name, the rule
        // that it is about the turn rather than the run, and the register it
        // shares with the sentence. The field that carries it is optional in
        // the envelope, so nothing but this wording makes the model write it.
        assert!(observer.contains(r#""current""#));
        assert!(observer.contains("THE CURRENT LINE is the third thing you write"));
        assert!(observer.contains("what it is on in THIS turn"));
        assert!(observer.contains("in the same shape as the standing sentence"));
        // The submission wake's own rule ([B06]). The reason is spelled here
        // exactly as `WakeReason::as_str` spells it, because the model reads
        // the reason off the wake input and matches it against this list.
        assert!(observer.contains(crate::feeds::observer_wake::WakeReason::Submission.as_str()));
        assert!(observer.contains("Write the current line and NOTHING ELSE"));
        assert!(observer.contains("null for the post and null for the standing sentence"));
        // Voice: one register for every subject. The rule is pinned, and so is
        // the absence of the framing that provoked it — telling the Observer to
        // post "even when it isn't code" is what produced a post opening
        // "Answered a physics question, not code:". The prompt must not name
        // code as the baseline the work is measured against.
        assert!(observer.contains("Report the work; never your view of it"));
        assert!(observer.contains("never define it by what it was not"));
        // Length is a budget, not an adjective. "A few sentences at most" drew
        // 100-plus-word posts that reproduced the answer the session had
        // already given; a countable limit and the summary-not-content rule
        // are what actually bind.
        assert!(observer.contains("200 characters of prose at the outside"));
        assert!(observer.contains("The post is the summary, never the content"));
        assert!(
            !observer.contains("nothing to do with their code"),
            "naming code as the baseline is what the Observer then narrated",
        );
        // The budget's size was never what truncated posts mid-clause —
        // nothing asked for sentences that FIT it. `clamp_post_body` is the
        // backstop for a model that ignores this, not a substitute for it.
        assert!(observer.contains("Every sentence you write must be COMPLETE"));
        assert!(observer.contains("end the sentence sooner"));
        // Backticks are asked for, not hoped for: the body renders as
        // markdown, and a backticked name is a code span the annotator
        // resolves — clickable BECAUSE it was written that way. Bounded
        // deliberately; the rest of markdown would only decorate a notice in
        // a narrow rail.
        assert!(observer.contains("Wrap exact names in backticks"));
        assert!(observer.contains("no lists, no headings, no emphasis"));
        // The facts section: the header string the composer prints has to be the
        // string the model was told about, or the paragraph explains a section
        // it never sees under that name. The dedup clause is pinned too — the
        // section carries facts that are settled rather than new, so without it
        // a commit already posted about would be announced on every wake for as
        // long as it stayed in the window.
        assert!(observer.contains(crate::feeds::observer_wake::FACTS_SECTION_HEADER));
        assert!(observer.contains("It is ground truth"));
        assert!(observer.contains("is not news twice"));
        // Ref targets are validated verbatim against the buffered context, so
        // the instruction to copy exactly is what keeps the drop rate down.
        // The path clause is the specific fix for the one drop the offline
        // sweep actually produced: a repo-relative path expanded to an
        // absolute one, which no window contains and no chip can link.
        assert!(observer.contains("EXACTLY"));
        assert!(observer.contains("Spell a path the way the activity spells it"));
        // Every wake reason the bridge can send is explained.
        for reason in ["turn-end", "sitrep-timer", "token-threshold", "rewind"] {
            assert!(
                observer.contains(reason),
                "wake reason {reason} unexplained"
            );
        }
        // The rubric, which is the editorial contract.
        for beat in [
            "investigation results",
            "/devise",
            "/implement",
            "brief finished being written",
            "commit landed",
            "sitrep",
        ] {
            assert!(observer.contains(beat), "rubric lost {beat:?}");
        }

        // Retrieval names every verb the executor implements; a verb the model
        // never hears about is a verb that is never called.
        let retrieve = job("operator-retrieve").instructions;
        for verb in [
            "overview.search",
            "overview.window",
            "sessions.list",
            "session.prompts",
            "session.transcript",
            "changes.for_session",
            "changes.for_path",
            "git.log",
            "git.show",
            "repo.grep",
            "search.semantic",
        ] {
            assert!(retrieve.contains(verb), "verb {verb} missing from retrieve");
        }
        assert!(retrieve.contains(r#""verbs""#));
        assert!(retrieve.contains("at most 6 verbs"));
        // The clock. The composer prints a section under this label, and every
        // time argument the model writes is computed from it — a model never
        // told the line is there composes a since_ms out of nothing.
        assert!(retrieve.contains(crate::feeds::operator::NOW_HEADER));
        assert!(retrieve.contains("Verb time arguments are epoch milliseconds"));
        // The horizon, under the header the composer prints. The 2026-10-27
        // answer that named the newest session as the oldest and read two
        // empty pages as proof nothing older existed was a model that had
        // never been told where the record ends; this is the half that aims
        // the retrieval at the edge instead of past it.
        assert!(retrieve.contains(crate::feeds::operator::HORIZON_HEADER));
        // Related history, under the header the composer prints, and only for the
        // Operator: a wake is about one session and has no question to relate to.
        assert!(retrieve.contains(crate::feeds::operator::RELATED_HEADER));
        assert!(retrieve.contains("still looked up with the help verbs"));
        assert!(!OBSERVER_POST_INSTRUCTIONS.contains(crate::feeds::operator::RELATED_HEADER));
        assert!(retrieve.contains("something that happened rather than something in the code"));
        assert!(retrieve.contains("not evidence that a thing never happened"));
        assert!(retrieve.contains("the record's edge, not the work's"));
        assert!(retrieve.contains("aim an until_ms just past its oldest time"));
        assert!(retrieve.contains("(unavailable)"));
        // The roster, under the same header the composer prints. Its whole
        // point is the discovery round it saves, which is what the second
        // clause is for — round two is forced, so a round spent finding an id
        // is a round the real question does not get.
        assert!(retrieve.contains(crate::feeds::operator::SESSIONS_HEADER));
        assert!(retrieve.contains("do not spend a verb discovering an id"));
        // The asker's own pointing gesture, under the header the composer
        // prints. A section the model was never told about is one it has to
        // guess the meaning of, and the guess that costs the most is doubting
        // the file exists — the whole point of verifying it in Rust was to
        // hand the model a fact rather than a hint.
        assert!(retrieve.contains(crate::feeds::operator::QUESTION_FILES_HEADER));
        assert!(
            retrieve.contains("Never spend a verb finding a file that is already on that list")
        );
        // Two orderings are two tools, and the sentence that divides them is
        // what stops the model reaching for a relevance search when the
        // question is a time. Its aiming clause is pinned too: teaching WHEN
        // to reach for facts.list without teaching HOW to aim it buys a
        // firehose of shell rows in place of an answer.
        assert!(retrieve.contains(
            "facts.search answers \"find facts about X\" (best matches first); \
             facts.list answers \"what happened\" (newest first)"
        ));
        assert!(retrieve.contains("pass a kind, a session_id, or a since_ms/until_ms bracket"));
        // Paging. The wall at fifty rows was what made "which session
        // started first" unanswerable by construction; the page, its cursor
        // and the oldest-first order are the arguments that reach it, and
        // the model has to be told their names to ask for them.
        assert!(retrieve.contains("A list is a page, not a wall"));
        assert!(retrieve.contains("order (newest or oldest"));
        assert!(retrieve.contains("by (last_used or started"));
        assert!(retrieve.contains("pass it back as cursor"));
        assert!(retrieve.contains("next_cursor"));
        assert!(retrieve.contains("The result carries total"));
        assert!(retrieve.contains("with order oldest and by started"));
        // Scope. The default is the workspace — the user's words — and the
        // machine is reached on a cross-project or cross-workspace question;
        // the model has to be told both the argument and the cue.
        assert!(retrieve.contains("scope (workspace or machine"));
        assert!(retrieve.contains("Sessions are scoped to this workspace"));
        assert!(retrieve.contains("pass scope machine"));
        assert!(retrieve.contains("asks across projects or workspaces"));
        assert!(retrieve.contains("each row carries source"));
        assert!(retrieve.contains("never served at either scope"));
        // The example renderings are quoted from `render_text`'s real output,
        // because FTS matches against exactly those words — a query composed
        // against an imagined format finds nothing.
        // `detail` changed which source is cheapest, so the confirm-with steer
        // had to change with it: a file list no longer needs a git.show round,
        // and git.show keeps the jobs detail cannot do.
        assert!(retrieve.contains("Confirm with the cheapest source that actually settles it"));
        assert!(
            retrieve.contains("git.show is the confirming source for what detail does not carry")
        );
        assert!(retrieve.contains("Fact text looks like this"));
        assert!(retrieve.contains("tests: cargo nextest — passed"));
        assert!(retrieve.contains("$ just app-test"));
        // What the index actually does, told plainly. The recovery ladder in
        // Rust relaxes an AND query that matched nothing, but recovery is the
        // backstop and these three sentences are the aim: terms are AND-ed, so
        // a natural phrase misses; a kind is what keeps the loudest kind from
        // spending the page; and a name is reachable by its parts because the
        // index carries their sub-words.
        assert!(retrieve.contains("A search query is AND-ed term by term"));
        assert!(retrieve.contains("Search with ONE distinctive word"));
        assert!(retrieve.contains("pass the matching kind"));
        assert!(retrieve.contains("Names are findable by their parts"));
        assert!(retrieve.contains("tooltip finds TugTooltip"));
        // The observed miss: repo.grep for "Z-zone" against a document whose
        // own labels are Z0–Z5 returned nothing, and the question died on it.
        // Two halves: aim the grep at a word the text would contain, and read
        // pattern_used/note when the Rust ladder recovered the rows itself.
        assert!(retrieve.contains("A term the asker coined"));
        assert!(retrieve.contains("grep for the piece most likely to be IN the text"));
        assert!(retrieve.contains("pattern_used"));
        // The wish the 2026-08-15 transcript ended on — "I'd need a search
        // scoped to tooltip in the commit history" — named a verb argument the
        // model was already holding. The horizon clause is the other half:
        // without grep/since/path, git.log cannot see past 20 commits, so a
        // model that reaches for it bare concludes the commit does not exist.
        // Incident B, 2026-08-16: the model wrote a correct pattern (`zone`)
        // with a path_scope of `%design-decisions.md` — `changes.for_path`'s
        // SQL LIKE grammar, carried into a git pathspec in the same round. The
        // scope matched no file, so nothing was searched, and the answering
        // model read `rows=0` as proof of absence. Rust now refuses an
        // unmatched scope outright; this is the half that stops the model
        // writing one in the first place.
        assert!(retrieve.contains("A path argument is a real path"));
        assert!(retrieve.contains("NEVER a SQL LIKE pattern"));
        assert!(retrieve.contains("changes.for_path is the only verb that speaks LIKE"));
        // The structural gap the file verbs close: thirteen verbs could locate
        // a line and none could read one, so a question about what a file says
        // had to be answered from 240-character clippings.
        assert!(retrieve.contains("Grep locates; read answers"));
        assert!(retrieve.contains("around_line"));
        // Seen in the step-5 replay: given only an outline, the model named
        // D97's span and then hedged, because an outline reports where a
        // decision begins and never what is inside it. Pairing it with a grep
        // in the same round is what turns two cheap verbs into one exact
        // answer, and costs no extra round.
        assert!(retrieve.contains("An outline gives boundaries, not content"));
        assert!(retrieve.contains("IN THE SAME ROUND"));
        assert!(retrieve.contains("is git.log with grep set to X"));
        assert!(retrieve.contains("git.log returns only the last 20 commits"));

        // The answer job must know both of its output shapes and that its
        // second round is final.
        let answer = job("operator-answer").instructions;
        assert!(answer.contains(r#""answer""#));
        assert!(answer.contains(r#""verbs""#));
        assert!(answer.contains("ONLY ONCE"));
        assert!(answer.contains("EXACTLY"));
        // Prose hygiene: both observed leaks are serialization artifacts —
        // the verb results carry a time as epoch ms and a session as a UUID,
        // and answers repeated them into sentences a person has to read.
        assert!(answer.contains("NEVER as raw epoch milliseconds"));
        assert!(answer.contains("never by a bare UUID in the middle of a sentence"));
        // A session named in the answer is spelled as the `project:callsign`
        // pair the annotator confirms and mounts as the live session atom
        // (`detect-session-ref.ts`, `session-resolution.ts`): a bare callsign
        // or a title renders as text, and the 2026-10-03 answer that named
        // `little-thaw` in bold and said it was "linked below" left the
        // reader hunting for a session the answer had already found.
        assert!(answer.contains("A SESSION IS AN ATOM"));
        assert!(answer.contains("`<project>:<callsign>`"));
        assert!(answer.contains("LAST path segment"));
        assert!(answer.contains("`tug:little-thaw`"));
        // …which is a rule with no *today* to convert against until the clock
        // rides the turn, so the answer job is told about the line too.
        assert!(answer.contains(crate::feeds::operator::NOW_HEADER));
        assert!(answer.contains("Compute reader times from the NOW line"));
        // …and the horizon, which is what an empty result is read against:
        // the answering half of the same 2026-10-27 miss, where "nothing
        // before August" should have been "the record begins on Sep 19".
        assert!(answer.contains(crate::feeds::operator::HORIZON_HEADER));
        assert!(answer.contains(crate::feeds::operator::RELATED_HEADER));
        assert!(answer.contains("still answered from help results alone"));
        assert!(answer.contains("help.search, search.semantic."));
        assert!(answer.contains("not evidence that a thing never happened"));
        assert!(answer.contains("in backticks, as path:line"));
        assert!(answer.contains("the record's edge, not the work's"));
        assert!(answer.contains("never present the newest sessions on the roster as the oldest"));
        // The voice rule: an answer about a session told the reader its
        // project dir "isn't on the roster" and that it took the project from
        // a brief's path. The prompt's own sections and mechanics never reach
        // the answer, and a session found anywhere is named from its row.
        assert!(answer.contains("STATE WHAT YOU FOUND, NEVER HOW YOU FOUND IT"));
        assert!(answer.contains("the roster, the HORIZON, a verb, a result row"));
        assert!(answer.contains("no \"I took X from Y\""));
        assert!(answer.contains("say plainly that you couldn't find that session"));
        assert!(answer.contains("on the roster line or on any result row that carries it"));
        assert!(answer.contains("whether or not the session is on the roster"));
        assert!(answer.contains("(unavailable)"));
        // A widened read says it widened, and a row's source is what lets the
        // answer say which ledger knew the session.
        assert!(answer.contains("whose scope is machine reached across every Tug instance"));
        assert!(answer.contains("A row's source says which record knew the session"));
        // The voice rule asks for a session's callsign; the roster is what
        // makes that satisfiable when no sessions.list verb ran.
        assert!(answer.contains(crate::feeds::operator::SESSIONS_HEADER));
        // Depth is only worth serving if the answer knows it may cite from it.
        // The refs that invites validate by construction: `validate_refs`
        // checks against the rendered results, and `detail` is rendered.
        assert!(answer.contains("detail object"));
        assert!(answer.contains("Its fields are exact"));
        // The answer turn's input carries results, never the verb list — so
        // "read the verb list again" is only satisfiable because the list is
        // spelled here. Pinned against the executor's own names for the same
        // reason the retrieve list is: a verb the model is told about must
        // exist, and one it is never told about is one it cannot ask for.
        assert!(answer.contains("Before you write that something could not be looked up"));
        for verb in crate::feeds::operator::VERB_NAMES {
            assert!(answer.contains(verb), "verb {verb} missing from answer");
        }
        assert!(answer.contains("git.log takes a grep argument"));
        // The absence rule. `rows=0` only became evidence of anything once an
        // unmatched scope started erroring instead of returning empty; this is
        // the sentence that tells the model what its one meaning is, and it is
        // the direct counter to the false-absence answer of 2026-08-16.
        assert!(answer.contains("NEVER write that something is absent"));
        assert!(answer.contains("ok with zero rows"));
        assert!(answer.contains("did not look"));
        // A repaired path means the file read may not be the file named, which
        // is a fact only the answer can surface — the reader cannot see the
        // verb results.
        assert!(answer.contains("path_used"));
        assert!(answer.contains("path_scope_used"));
    }

    /// The retrieval prompt spells the glossary's terms out so round one can
    /// name the right `help.read` target, and the list is only worth that if
    /// it is the glossary's. Pinned against the shipped document, so an entry
    /// added to the glossary fails here until the prompt learns it.
    #[cfg(debug_assertions)]
    #[test]
    fn the_retrieve_prompt_lists_the_shipped_glossary_terms() {
        use crate::help_docs::HelpDoc;
        let dir = crate::resources::checkout_docs().expect("debug build has a checkout");
        let glossary = HelpDoc::Glossary.read(&dir).unwrap();
        let terms: Vec<String> = HelpDoc::Glossary
            .units(&glossary)
            .into_iter()
            .map(|unit| unit.title)
            .collect();
        let listed = format!("{}.", terms.join(", "));
        assert!(
            OPERATOR_RETRIEVE_INSTRUCTIONS.contains(&listed),
            "the retrieve prompt's term list is not the glossary's; it should read:\n{listed}"
        );
    }

    /// The twin of the glossary's: with the map on the page the model names the
    /// section to `help.read`, so a heading added to the guide fails here until
    /// the prompt learns it.
    #[test]
    fn the_retrieve_prompt_lists_the_shipped_guide_headings() {
        use crate::help_docs::HelpDoc;
        let dir = crate::resources::checkout_docs().expect("debug build has a checkout");
        let guide = HelpDoc::Features.read(&dir).unwrap();
        let headings: Vec<String> = HelpDoc::Features
            .units(&guide)
            .into_iter()
            .map(|unit| unit.title)
            .collect();
        let listed = format!("{}.", headings.join("; "));
        assert!(
            OPERATOR_RETRIEVE_INSTRUCTIONS.contains(&listed),
            "the retrieve prompt's heading list is not the guide's; it should read:\n{listed}"
        );
    }

    /// The recipes' twin: a recipe is what a how-do-I question should land on,
    /// so a recipe written fails here until the prompt can name it.
    #[test]
    fn the_retrieve_prompt_lists_the_shipped_recipe_headings() {
        use crate::help_docs::HelpDoc;
        let dir = crate::resources::checkout_docs().expect("debug build has a checkout");
        let recipes = HelpDoc::Recipes.read(&dir).unwrap();
        let headings: Vec<String> = HelpDoc::Recipes
            .units(&recipes)
            .into_iter()
            .map(|unit| unit.title)
            .collect();
        let listed = format!("{}.", headings.join("; "));
        assert!(
            OPERATOR_RETRIEVE_INSTRUCTIONS.contains(&listed),
            "the retrieve prompt's recipe list is not the document's; it should read:\n{listed}"
        );
    }

    /// Both prompts say a question about Tug is answered from the help
    /// documents and never from what the model believes about the app.
    /// An answer about the app leads with the gesture, rests on a recipe's stated
    /// negative as fact, and names a gap only when the question asked for the
    /// missing thing.
    #[test]
    fn app_questions_go_to_the_help_documents() {
        assert!(OPERATOR_RETRIEVE_INSTRUCTIONS.contains("TUG ITSELF"));
        assert!(
            OPERATOR_RETRIEVE_INSTRUCTIONS.contains("NEVER from what you believe about the app")
        );
        assert!(OPERATOR_ANSWER_INSTRUCTIONS.contains("answered from the help results"));
        assert!(
            OPERATOR_ANSWER_INSTRUCTIONS
                .contains("never invent a chord, a menu item, or a control")
        );
        assert!(OPERATOR_ANSWER_INSTRUCTIONS.contains("Lead with the gesture"));
        assert!(OPERATOR_ANSWER_INSTRUCTIONS.contains("state that as fact and cite the recipe"));
        assert!(
            OPERATOR_ANSWER_INSTRUCTIONS
                .contains("Name a gap only when the question asked for the missing thing")
        );
        assert!(
            OPERATOR_ANSWER_INSTRUCTIONS.contains("Never volunteer what the documents leave out")
        );
        assert!(!OPERATOR_ANSWER_INSTRUCTIONS.contains("say the documents do not say"));
        // The help ref's target is composed from a result's two fields, and
        // the prompt is where the model learns the spelling.
        assert!(
            OPERATOR_ANSWER_INSTRUCTIONS
                .contains("Ref kinds are: session, file, commit, plan, brief, help.")
        );
        assert!(OPERATOR_ANSWER_INSTRUCTIONS.contains("glossary#split"));
    }

    /// Every job answers with JSON that a strict parser reads, so an
    /// instruction that allowed a code fence or a preamble would produce a
    /// silent no-post.
    #[test]
    fn every_job_demands_bare_json() {
        for spec in OVERVIEW_AGENT_JOBS {
            assert!(
                spec.instructions.contains("no code fence around it"),
                "{} may answer with a fenced block",
                spec.name,
            );
            assert!(
                spec.instructions
                    .contains("Answer only from the material below"),
                "{} is not told to answer only from its input",
                spec.name,
            );
        }
    }

    /// Nothing user-blocking waits on a post, but a person does wait on an
    /// answer — and the retrieval leg is a short structured reply, so it gets
    /// the tightest ceiling of the three.
    #[test]
    fn job_ceilings_match_what_each_one_keeps_someone_waiting_for() {
        assert!(job("operator-retrieve").timeout < job("operator-answer").timeout);
        assert_eq!(job("observer-post").timeout, Duration::from_secs(120));
        for spec in OVERVIEW_AGENT_JOBS {
            let slow = spec.slow.expect("every job marks drift");
            assert!(
                slow < spec.timeout,
                "{} slow mark is unreachable",
                spec.name
            );
        }
    }

    /// The cadence default is the one number the whole channel's feel rests
    /// on, and it was set by reading three offline replays rather than by
    /// argument. A silent drift back up would change how the app feels with
    /// nothing to point at.
    #[test]
    fn cadence_defaults_are_the_tuned_starting_values() {
        assert_eq!(DEFAULT_SITREP_SECS, 60);
        // A few seconds, and never zero: a wake at the instant of the ask can
        // only restate the ask ([B05]). It must also stay well under the
        // sitrep, since a short arm that is not short is not a trigger.
        assert_eq!(DEFAULT_SUBMISSION_ARM_SECS, 6);
        const { assert!(DEFAULT_SUBMISSION_ARM_SECS > 0) };
        const { assert!(DEFAULT_SUBMISSION_ARM_SECS < DEFAULT_SITREP_SECS) };
        assert_eq!(DEFAULT_LAST_K_POSTS, 5);
        assert_eq!(DEFAULT_TOKEN_WAKE_TOKENS, 0, "threshold wake is opt-in");
        assert_eq!(
            DEFAULT_MAX_WORKERS, 3,
            "the shared lane, the expansion lane, and one more",
        );
    }

    /// A real worker on the shipped table, so the expansion ceiling is read
    /// against what a cold spawn plus one Sonnet turn actually takes.
    /// Gated like `a_real_worker_answers_a_classify`:
    ///
    /// ```sh
    /// cd tugrust
    /// TUG_REAL_CLAUDE=1 cargo nextest run -p tugcast \
    ///   --run-ignored only a_real_worker_answers_a_cold_query_expansion
    /// ```
    #[tokio::test]
    #[ignore = "requires TUG_REAL_CLAUDE=1 and a live claude binary"]
    async fn a_real_worker_answers_a_cold_query_expansion() {
        if std::env::var("TUG_REAL_CLAUDE").as_deref() != Ok("1") {
            return;
        }
        let pool = build_pool(Arc::new(|| DEFAULT_MODEL.to_string()), DEFAULT_MAX_WORKERS);
        let terms = pool
            .run("expand_query", "the watch loop keeps wedging".to_string())
            .await
            .expect("an expansion answers");
        assert!(!terms.trim().is_empty(), "an empty answer is a failure");
    }

    /// The lane is what keeps a slow expansion from costing the Operator its
    /// answer: a timeout retires the worker it ran on, and that must never be
    /// the worker the next round needs.
    #[tokio::test]
    async fn query_expansion_never_shares_a_worker_with_the_operators_rounds() {
        let fake = FakeSpawner::always(Ok("{}".to_string()));
        let pool = SharedAgentPool::new(
            AgentSpec {
                name: "overview",
                model: Arc::new(|| DEFAULT_MODEL.to_string()),
                jobs: OVERVIEW_AGENT_JOBS,
                max_workers: DEFAULT_MAX_WORKERS,
            },
            Arc::clone(&fake) as Arc<dyn AgentWorkerSpawner>,
        );
        pool.run("operator-retrieve", "q".to_string())
            .await
            .expect("retrieve answers");
        assert_eq!(fake.spawn_count(), 1);
        pool.run("expand_query", "q".to_string())
            .await
            .expect("expansion answers");
        assert_eq!(fake.spawn_count(), 2, "expansion spawned its own worker");
        pool.run("operator-answer", "q".to_string())
            .await
            .expect("answer answers");
        assert_eq!(
            fake.spawn_count(),
            2,
            "the answer reused the rounds' worker"
        );
    }
}
