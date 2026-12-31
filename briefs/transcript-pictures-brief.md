<!-- tug-brief: 2d501aa1 -->
# Pictures and videos a turn made, back in the transcript

**Purpose:** Since the transcript began grouping and folding a turn's work, the pictures and videos a session makes are no longer on screen. They should stand with each turn's answer, whatever is folded.

---

## Purpose {#purpose}

The user's report: "now that we have this reduced content in the transcript … I no longer see images being created, or videos either, by session like this `liven:bushy-braid`, which is surely creating images and video. We need a way to bring those back." And on the proposal: "Brief this. Bring those pictures back!"

A session that renders pictures is judged by its pictures. A transcript that shows a line saying the turn worked, and none of what it drew, hides the one thing the reader came to see.

---

## Evidence {#evidence}

**[F01] The fold keeps charts and nothing else.** `workedRow` in `tugdeck/src/components/tugways/cards/transcript-worked.ts` folds every top-level call of a finished turn, the heads over them, the thinking, and the text said before the last call. Its one exception is `drewChart`: a Bash call whose output carried a chart, and the grouped row it sits in. A call that showed a picture has no such exception. **(verified, read)**

**[F02] A picture's only place in a tool block is its header thumbnail.** `toolHeaderThumbnail` in `tugdeck/src/components/tugways/cards/blocks/tool-header-thumbnail.tsx` gives Read, Write, Edit and NotebookEdit a thumbnail when the file is an image, a PDF or a video, keyed and versioned by the call's tool-use id. It folds with its block. **(verified, read)**

**[F03] A grouped row's head draws no pictures.** `transcript-row-head.tsx` does not appear among the files that draw a thumbnail, so a Read of a PNG inside a "Read" row is a line of text even while the turn is open. `briefs/grouped-transcript-brief.md` [B06] says "The Read and Changed rows are path lists", and no decision in that brief, `briefs/work-summaries-brief.md` or `briefs/report-rows-brief.md` mentions pictures: they were not weighed, not ruled out. **(verified, grep and read)**

**[F04] The list of a transcript's pictures is intact, and is read from the snapshot.** `transcriptPreviewItems` in `tugdeck/src/components/tugways/cards/transcript-previews.ts` lists, in order: a user message's image attachments, a finished Read, Write, Edit or NotebookEdit of a previewable file, and a confirmed path to one in the assistant's text. It reads the session's snapshot and never the DOM, so a folded row's picture is still in the lightbox's walk. What is missing is anything on screen to press. **(verified, read)**

**[F05] Bash is not in that list, and Bash is where the pictures are made.** `FILE_TOOLS` names four tools and Bash is not one. In `liven:bushy-braid` (uuid `7ca7ab85-163a-40a3-b9e0-8945caa7356c`), 287 of 348 calls are Bash; 8 Bash commands and 15 tool results name a picture or a video (`scratch/face-muscles/lines.png`, `scratch/face-muscles/muscles.mov`), 2 Reads do, and no assistant text does. So this gap is older than the fold, and the fold removed the few pictures that were showing. **(verified, by a count over the session's transcript file)**

**[F06] A version is a cache key, not a kept copy.** `tugdeck/src/lib/os-thumbnail-store.ts` caches a QuickLook thumbnail under the path and a version, asked for at most once per session, and `blobUrl` in `tugdeck/src/lib/file-kinds.ts` adds the version only to defeat WebKit's image cache: "The route ignores the parameter." Nothing keeps a file's earlier bytes. In a live session a thumbnail shows the file as it stood when the thumbnail was first drawn; after a reload, and always in the lightbox, every look at a path shows the file as it is now. **(verified, read)**

**[F07] Videos already preview.** `tugdeck/src/lib/file-kinds.ts` classes `mp4`, `m4v`, `mov` and `webm` as video, QuickLook draws their thumbnails, and `preview-path-source.ts` gives the lightbox a `video-path` source. **(verified, read)**

**[F08] A resolved path knows only that it exists.** A `PathVerdict` of `confirmed` carries the canonical path and whether it is a directory, no time of change. A Bash block is told no working directory. **(verified, read of `tugdeck/src/lib/annotator/path-resolution.ts` and `bash-tool-block.tsx`)**

---

## Decisions {#decisions}

**[B01] A turn that has pictures draws them as one strip of thumbnails, which the fold never hides.** One row per turn, one thumbnail per asset, oldest first. It is drawn from the list of [F04], cut to the turn's own messages, so the fold needs no new exception and Find, the lightbox and the strip agree on what the turn's pictures are. This is chosen over keeping picture-showing calls out of the fold as charts are ([F01]), which would leave whole Read rows standing in every turn and do nothing for Bash ([F05]).

**[B02] Pressing a thumbnail opens the lightbox on that asset, on the transcript's walk.** The same gesture and the same keys the header thumbnail has ([F02]), so the arrows step on to pictures in other turns.

**[B03] The strip is there while the turn runs and stays where it is when the turn ends.** A thumbnail joins when its call finishes or its path is confirmed, as an item joins the list now. Nothing in it is removed, and it holds its height from the first thumbnail on, so it obeys law L44 in `tuglaws/tuglaws.md` (nothing shown is taken away). It stands at the foot of the turn's work: above the now line while the turn runs, and between the "Worked" line and the answer once it has ended.

**[B04] A Bash call's pictures join the list.** A path to an image, a PDF or a video in a finished Bash call's command or its output is an asset once the resolver confirms it, by the same path grammar and resolver a path in the assistant's text goes through ([F04]). A relative path is tried against the session's directory and, when the command opens with a `cd` to an absolute directory, against that one ([F08]); one that confirms against neither is not an asset. An errored call contributes nothing, as an errored Read does not. This is what brings back most of the liven session's pictures and all of its videos.

**[B05] A path is one thumbnail in a turn's strip, however many calls named it.** A script that rewrites `lines.png` ten times in a turn gives one thumbnail, the latest look, because no earlier picture exists to show ([F06]); ten thumbnails would be ten copies of the last render after a reload. The walk in the lightbox keeps its present keys, so nothing there changes.

**[B06] The strip holds eight thumbnails, and the rest are a count that opens the lightbox.** A command that lists a directory of forty renders must not become forty thumbnails. The ninth and later are drawn as "+N", pressed to open the lightbox at the ninth. Eight is a first setting, to be judged on a real session.

**[B07] The strip has no switch, and the header thumbnails stay.** It is drawn in every transcript view that has a turn with assets, grouped and folded or not, so pictures are in one known place. A reader who opens the fold sees the block's own thumbnail as well, which is the same picture at the place it was made, not a second claim.

**[B08] This narrows `briefs/grouped-transcript-brief.md` [B06] and reverses nothing.** The Read and Changed rows stay path lists; the turn's strip is where their pictures show.

---

## Non-goals {#non-goals}

- **Keeping a copy of each render.** Showing every version of a file rewritten in place needs its bytes saved at each call ([F06]). That is a store with a size and a lifetime of its own, and separate work.
- **Knowing which files a command made.** With no time of change on a resolved path ([F08]), a named file that the command only read is shown too. That is accepted: the strip is the pictures the turn dealt in.
- **Thumbnails on a grouped row's head.** The turn's strip covers an open turn and a folded one alike ([B07], [B08]).
- **Inline pictures in the transcript at full size.** The strip is thumbnails; the lightbox is where a picture is looked at.
- **A tenth transcript switch.** See [B07].

---

## Exit {#exit}

**An arc.** Steps, in the order they would land:

1. **Bash in the list.** Media paths from a finished Bash call's command and output in `transcript-previews.ts`, resolved as text paths are, with the `cd` base ([B04]). Tests are pure functions over recorded messages, the liven session's among them.
2. **A turn's assets.** The list cut to one turn's messages, one item per path, capped at eight with a count ([B05], [B06]), read through `useSyncExternalStore` ([L02]).
3. **The strip.** A component drawn at the foot of the turn's work from `session-card-transcript.tsx`, outside every `WorkedPart`, with `FilePreviewThumbnail` and the lightbox's walk ([B01], [B02], [B03], [B07]).
4. **The law's tests and the words.** `tugdeck/src/__tests__/nothing-shown-is-taken-away.test.tsx` and `tests/app-test/at1028-a-turn-never-shrinks.test.ts` hold over a turn that gains a strip; a new app-test, carrying `@covers`, folds a turn that read a PNG and ran a Bash call naming a video, and finds both thumbnails standing and the lightbox opening on a press. `tuglaws/transcript-contract.md` says where a turn's pictures stand.
