<!-- tug-brief: 684e01cd -->
# One preview lightbox for every viewable file

**Purpose:** The Read header's preview opens a sheet of its own, written beside the attachment lightbox rather than through it. Every place that previews a file should open the one lightbox, and the lightbox should grow to do every job those places ask of it.

---

## Purpose {#purpose}

`59ad60986` gave a Read of an image or a PDF a thumbnail in its header, and a click on it opens the file in a sheet. That sheet is a new component, `FilePreviewSheet`, and the user's verdict on it: "the image sheet as a custom new component is undesirable." The prompt entry already has the gesture readers know — click an attachment tile and the image opens in a lightbox over the card — and the Read preview should be that lightbox, not a second one that looks almost the same and behaves a little differently.

The lightbox could not take the job because it was built for one kind of thing. The work is to make it take a list of things to show, so the attachment strips and the Read header are all callers of one surface.

---

## Evidence {#evidence}

**[F01] The lightbox is private to the attachment strip and driven by atoms.** `AttachmentPreviewSheet` is an unexported function in `tugdeck/src/components/tugways/cards/attachment-preview.tsx` (about line 1008). It takes `atoms`, a `startIndex` and the per-card `AtomBytesStore`, and paints each atom through `buildPreviewSnapshot`, which looks the atom's id up in the store. It is opened only from `AttachmentPreview`'s own `openPreview`, via `useTugSheet`. Nothing outside that file can open it. **(verified, read from the code)**

**[F02] It shows only images; anything else is handed back.** `openPreview` returns early for an atom whose `type` is not `"image"` and calls the strip's `onActivateFile` instead. The Text card uses that hook to reveal a non-image link in its document or retry a failed upload. A PDF has nowhere to be shown. **(verified)**

**[F03] Path-backed images already work.** `buildPreviewSnapshot` falls back to `blobUrl(entry.path)` for an entry with a path and no bytes — the Text card's projection — and `copyImageToClipboard` already takes a blob-route URL: a `data:` URL goes to the native pasteboard directly, anything else is fetched and re-encoded to PNG. So an image on disk can be shown and copied with no new code path. **(verified)**

**[F04] Its callers are the prompt entry, the transcript's user rows, the Overview rail and the Text card.** `<AttachmentPreview>` is mounted in `prompt-entry.tsx` (compose, `deletable`), `session-card-transcript.tsx` (twice, read-only), `overview/overview-card.tsx` (twice, `density="compact"`) and `text-card.tsx` (path-backed, with `onActivateFile`). **(verified, by grep outside `spikes/` and the gallery)**

**[F05] The lightbox's chrome and geometry.** A top bar carries the title and a Copy button (`BlockCopyButton`). Below it is an image area that is the sheet's aspect-lock region: its `--preview-aspect` is written from the image's natural size on load, and the sheet opens with `aspectLockContent`. The footer is three cells: Delete on the left (compose only), the pager dots in the centre (only for more than one image; a roving item-container where ←/→ page the image), and Done on the right, seeded as the key view and wearing the persistent default ring. It opens with `presentation: "rise"` on `MODAL_REST_LINE`, at the `xl` width tier and 90% of the card (`sm` and 84% under `compact`). **(verified)**

**[F06] The Read preview's sheet is a separate component.** `tugdeck/src/components/tugways/cards/file-preview-sheet.tsx` holds `FilePreviewThumbnail` (the 33 px header thumbnail), `FilePreviewSheet` and `useFilePreviewSheet`. The sheet shows an image by `blobUrl` or a PDF in `PdfView`, has Open (dispatches `OPEN_FILE`) and Done, and opens with `presentation: "scale-fade"` on `MODAL_REST_LINE` at 95% of the card. `ReadToolBlock` calls `useFilePreviewSheet` and mounts its `renderSheet()`. **(verified, landed in `59ad60986`)**

**[F07] The PDF surface binds arrow keys of its own.** `PdfView` (`cards/pdf-view.tsx`) is a responder that registers the navigation keys — arrows, PageUp/Down, Home/End — and claims the host's zoom commands for the card id it is given. Its props are `path`, `cardId`, and optional state, page gap, inversion and a document-info callback that reports the page count. **(verified)**

---

## Decisions {#decisions}

**[B01] The lightbox becomes a module of its own, opened by a hook, and every preview goes through it.** It moves out of `attachment-preview.tsx` into its own file pair (`preview-lightbox.tsx`, say), with a hook that returns an open function and a `renderSheet`. `AttachmentPreview` becomes one caller of it, and the Read header another. One surface means one look, one set of gestures, and one place to change either; two near-identical sheets drift apart, which is the problem this brief is answering.

**[B02] The lightbox is fed a list of items, not atoms.** An item is a title and a source, and a source is one of three:
- **an image from bytes** — a data URL from the bytes store or its baked thumbnail, as drafted and sent attachments are today;
- **an image from a path** — a file on disk, painted by `/api/fs/blob` and never held in JS;
- **a PDF from a path** — the new kind.

The attachment strip becomes an adapter from its atoms and store to items, and it keeps subscribing to the store so a late thumbnail or late bytes still land while the lightbox is open ([L02]). The Read header is an adapter that hands over one item. The lightbox knows nothing about atoms, ids or the bytes store.

**[B03] Each verb appears only when it applies, and the layout stays as it is.**
- **Copy**, in the top bar, only for an image. Copying a PDF to the clipboard is not a gesture worth offering here.
- **Delete**, in the footer's left cell, only when the caller can remove the item (the prompt's drafts). It still dispatches `REMOVE_ATTACHMENT` through the chain ([L11]).
- **The pager**, in the centre, only for more than one item.
- **Open**, in the footer's right cell before Done, only for an item its caller marks openable. It dispatches `OPEN_FILE` with the path, so the file becomes a card of its own.
- **Done**, last, is the default: seeded and wearing the persistent default ring, so Return dismisses.

Open is the caller's to offer rather than inferred from a path, because a sent or drafted attachment also has a path, under a UUID in the instance's attachment folder, and opening that file as a card is not something a reader wants. The Read header and the Text card mark their items openable; the prompt, the transcript's user rows and the rail do not.

**[B04] Every lightbox fades in place, resting on the modal rest line.** The presentation is `scale-fade` with `bottomAnchorSelector: MODAL_REST_LINE`, for every caller. This changes the prompt's and the user rows' entrance from `rise` to a fade; the user settled the fade for the Read preview and accepted it for all of them, so there is one entrance. A host with no view slot keeps the top anchor, as now.

**[B05] A PDF is the PDF card's own surface, aspect-locked to its first page.** It is shown by `PdfView` in the area an image takes, so paging, zoom and the text layer come with it, and it is given the hosting card's id. The area's aspect is the first page's proportions, so the sheet keeps its sizing and resizing behaviour; a fixed tall area that ignored the aspect lock was considered and set aside.

**[B06] The pager owns ←/→ only while it has focus.** With a PDF among several items, arrows page between items while the dots have focus, which is how the pager works today, and go to the PDF once the reader clicks into it. A single item — every Read — has no pager, so its PDF has the arrows from the start.

**[B07] Density is unchanged.** `compact` still steps the sheet down to the narrow tier and the smaller button scale on the rail. It is a size, never a different design.

**[B08] The Read header's own sheet is removed.** `FilePreviewSheet` and `useFilePreviewSheet` go, and `ReadToolBlock` opens the lightbox with its one item. `FilePreviewThumbnail`, the header centring rule and `previewKindOf` stay as they are: the thumbnail is right, only what it opens changes. The Read preview gains Copy for images as a result.

---

## Non-goals {#non-goals}

- **Previewing PDFs from the Text card.** Once the lightbox shows PDFs, the Text card could open a linked PDF in it instead of revealing the link. That is a choice about the Text card's behaviour, not part of making the lightbox general, and it is left for later.
- **New thumbnails or a new header design.** The 33 px header thumbnail and the centred header row were settled in the Transcript Previews spike and landed in `59ad60986`; this work does not reopen them.
- **A pure fade with no scale.** The sheet has no plain-fade presentation; `scale-fade` is the fade it has, and adding another is not wanted here.
- **More file kinds.** The viewable kinds stay those `lib/file-kinds.ts` names (images and PDFs).

---

## Exit {#exit}

**An arc** that makes the lightbox general and moves every caller onto it.

The first steps, roughly in order:

1. Lift the lightbox out of `attachment-preview.tsx` into its own file pair with the item list ([B02]) and the conditional verbs ([B03]), images only, and make `AttachmentPreview` its first caller with no visible change but the fade ([B04]). The existing attachment app-tests are the verdict that nothing else moved.
2. Teach it PDFs ([B05], [B06]).
3. Move the Read header onto it and delete `FilePreviewSheet` and `useFilePreviewSheet` ([B08]); at0722 still holds for the header, and a preview opened from a Read shows Copy for an image and Open for both kinds.
