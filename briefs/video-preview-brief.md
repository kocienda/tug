<!-- tug-brief: d23ebfb9 -->
# Video previews in the transcript

**Purpose:** A video the transcript names gets nothing an image gets: no thumbnail, no preview, no player. It should get all three, and a video path in the assistant's prose should link to its preview the way an image path does.

---

## Purpose {#purpose}

The user: "preview for images/PDFs, etc, *does not work for video* and it should … also add video links to videos we mention in the transcript, as we do for images."

Today a Read of `contact.png` shows a thumbnail in its header, a click opens the app-wide preview, and a confirmed image path in prose carries a chip that does the same. A `.mp4` in any of those places is treated as a text file: no chip, no preview, and Open puts it in a Text card.

---

## Evidence {#evidence}

**[F01] Previewability is one closed allowlist, and it has no video.** `tugdeck/src/lib/file-kinds.ts` declares `FileKind = "text" | "image" | "pdf"` and `VIEWABLE_EXTENSIONS` lists image extensions and `pdf`; anything unlisted is `"text"`. Every preview surface keys off `classifyFileKind` / `previewKindOf`: the Read/Write/Edit header thumbnail (`tool-header-thumbnail.tsx`, `read-tool-block.tsx`), confirmed prose paths and the transcript's preview walk (`transcript-previews.ts`), Glob and path-list rows (`path-list-block.tsx`), search results, chart reports, file atoms (`path-preview-mark.tsx`), and the viewer card (`file-view-card.tsx`). **(verified)**

**[F02] The list is mirrored in two more places that must move with it.** tugcast's `mime_for_extension` in `tugrust/crates/tugcast/src/fs_blob.rs` refuses any extension outside the table with `415`, and its test `mime_table_covers_exactly_the_viewable_extensions` asserts `mp4` is refused. `tugapp/Sources/OpenableFiles.swift` `viewableContentTypes` lists the `UTType`s Tug offers to open, building AVIF by identifier with `compactMap`. The file-kinds header says all three move together. **(verified)**

**[F03] The blob route already serves what `<video>` needs.** `fs_blob.rs` streams the file, answers a single `Range: bytes=` request with `206` and `Content-Range`, and sends `ETag`/`304`. Seeking in a `<video>` depends on exactly that. **(verified, by reading; not yet exercised with a video)**

**[F04] Thumbnails already come from QuickLook for non-image kinds.** `useFileThumbnailSrc` in `file-preview-sheet.tsx` takes the QuickLook path (`os-thumbnail-store`, through the host bridge) when `kind === "pdf"` or a bridge exists; QuickLook renders a poster frame for movies. **(verified for the code path; QuickLook's video frame is platform behaviour, not exercised here)**

**[F05] The preview has a fixed set of item sources, mirrored across pages.** `PreviewLightboxSource` in `preview-lightbox.tsx` is `image-bytes | image-path | pdf-path`, and `PreviewItem` in `tugdeck/src/lib/preview-request.ts` carries the same kinds across to the preview page. The well draws `<img>` or `PdfView`; `lightboxVerbs` decides Copy, Open, Open in Default App and Show in Finder per item. **(verified)**

**[F06] Prose links follow from the kind.** A path in assistant text is marked when the annotator confirms it, and `transcript-previews.ts` adds a confirmed path whose `previewKindOf` is non-null to the walk, keyed by `pathPreviewKey`, the key the chip beside the path carries. So a video path gains its chip and joins the walk once its kind is `video`, with no change in the annotator. **(verified by reading; not exercised)**

**[F07] Claude Code's Read does not open video.** So a video will rarely appear as a Read header; the common places are prose paths, Write/Bash-produced files named in prose, and Glob rows. **(inference from the Read tool's documented scope)**

**[F08] The screenshot's `contact.png` preview is an empty well, and its cause is not established.** The header thumbnail painted (QuickLook) while the lightbox `<img>` (blob route) showed nothing. The blob route does not scope paths to the open project — its guards are absolute or `~`-anchored, no `..`, and the secret filter (`fs_blob.rs` header) — so the file being in another checkout (`collage/.build/debug`) is not the cause. The file is no longer on disk now, which a `404` would explain if it was already gone when the preview opened; a QuickLook thumbnail cached by path and version would still paint. **(the route's policy and the file's absence are verified; the cause is inference)**

---

## Decisions {#decisions}

**[B01] `video` is a third viewable kind, for `mp4`, `m4v`, `mov` and `webm`.** These are what Tug's web view plays; the allowlist stays closed, so a type is added only when the deck can render it ([F01]). The user chose to include `webm`.

**[B02] All three mirrors move together.** tugcast's table gains `video/mp4`, `video/x-m4v`, `video/quicktime` and `video/webm`, and its refusal test stops naming `mp4`; `OpenableFiles.viewableContentTypes` gains the movie `UTType`s, with webm by identifier as AVIF is built ([F02]).

**[B03] A video's thumbnail is QuickLook's poster frame.** Video takes the path a PDF takes; with no host bridge (a browser tab) the chip shows a film glyph, never an `<img>` pointed at a movie ([F04]).

**[B04] The preview gets a `video-path` item, drawn as a player.** A new source in `PreviewLightboxSource` and its mirror in `PreviewItem` ([F05]). The well draws a `<video>` from `blobUrl`, takes its aspect from the video's metadata, and offers Open, Open in Default App and Show in Finder; Copy is off for video.

**[B05] A video never autoplays; it waits for a press, behind a play HUD.** It opens paused on its first frame with a play glyph as an overlay centred on the video. A press on the overlay, or Space while the player has focus, plays it; the overlay fades while playing and returns on pause and at the end. Standard media controls ride the player: play/pause, scrubber, time, volume and mute, fullscreen. The user decided this.

**[B06] Keys belong to the player only while it has focus.** Arrows and Space are the pager's until the reader clicks into the player, the same hand-off a PDF in the lightbox already makes.

**[B07] The viewer card plays video too.** `file-view-card.tsx` gains a video branch with the same player and a kind label such as "MP4 video", so Open in Tug lands somewhere that plays it.

**[B08] Video links in prose come from the kind, and the arc verifies them rather than building them.** Per [F06], nothing in the annotator changes; the arc proves a confirmed video path in assistant text carries a chip and opens the walk at that video.

**[B09] An empty preview well says why it is empty.** Whatever [F08]'s cause turns out to be, a well with nothing in it and no words is a defect for images and video alike: a file that is gone, or a load that failed twice, is named in the well. The arc reproduces the `contact.png` case first and fixes its cause if it is not a missing file.

---

## Open Questions {#open-questions}

- **What blanked the `contact.png` well?** [F08] narrows it to a missing file or an unknown load failure. Reproducing with a file deleted after its Read, and with one present, settles it; it is the first thing the [B09] step does.

---

## Non-goals {#non-goals}

- **Autoplay, muted or not.** Rejected by the user: a preview waits for a press ([B05]).
- **Formats WebKit does not play natively** (`avi`, `mkv`, `wmv`, …). The allowlist admits only what renders ([B01]); transcoding is out.
- **Copying a video to the clipboard.** The host's copy path takes images and PDFs as `NSImage`; a movie has no such path, so Copy is off ([B04]).
- **Audio files.** Same machinery could carry them, but nobody asked; a later brief if wanted.

---

## Exit {#exit}

**An arc**, one, `video-preview`. Steps, roughly in order:

1. Add the `video` kind and its four extensions in the deck, tugcast's MIME table and test, and `OpenableFiles` ([B01], [B02]).
2. Thumbnail: video through QuickLook, film glyph without a bridge ([B03]).
3. Lightbox `video-path` item on both sides of `preview-request.ts`; the player with the play HUD and standard controls; focus hand-off for keys; verbs ([B04]–[B06]).
4. Viewer card video branch ([B07]).
5. Reproduce the blank `contact.png` well, fix its cause, and make an empty well name why ([B09]).
6. App-test over a small fixture video named in assistant prose: the chip appears, a click opens the lightbox on a paused `<video>` with the overlay, and its metadata loads ([B08]).
