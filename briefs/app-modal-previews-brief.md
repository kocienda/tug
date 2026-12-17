<!-- tug-brief: b1061bc3 -->
# App-modal previews

**Purpose:** The image and PDF preview opens inside the card that asked for it, where it is often too small to read, and only a few surfaces offer it at all. Make it an app-wide preview that zooms open over the whole window, and offer it everywhere an image or PDF path is shown.

---

## Purpose {#purpose}

The user, on the transcript's image previews:

> I think it's an unfortunate limitation to show these images in the card modal space. Many times the images are too small to really see to the extent that I want to see them. And so I think we should probably change to an app modal model where when we click on one of these images that we show, the image at larger size, in the whole app space.

> Basically, any time we ever show a path to an image or a previewable resource, we should provide this little link to the resource with the thumbnail in the way that we do now. And that we should limit this to Images and PDFs.

> I want the *zoom rect* animation (like we use for new workspaces and app updates), both as we show the app modal preview and as we dismiss it.

---

## Evidence {#evidence}

**[F01] The lightbox is a card sheet, so it can never be larger than its card.** `tugdeck/src/components/tugways/cards/preview-lightbox.tsx` builds on `useTugSheet`, rests on the card's modal rest line, and sizes itself by `SHEET_GEOMETRY`: at most 90% of the host card (`comfortable`) or 84% (`compact`, for rail-width cards). Since cards became separate web views, a card's page cannot draw past its own box. **(verified)**

**[F02] The app already has a layer for app-wide modals, and a dialog that crosses to it from a card.** The overlay page is the transparent page above every card (`tugdeck/src/overlay/overlay-census.ts`). The version gate, restore gate, setup wizard, update wizard and the new-workspace naming dialog are drawn there. The naming dialog is the template for this work: the shell holds a numbered question (`tugdeck/src/lib/workspace-name-request.ts`), relays it to the overlay as `overlay.workspaceName`, and takes answers back as `overlay.workspaceNameAnswer` (`tugdeck/src/bus/declarations/overlay.ts`). A card measures the control that raised it and sends that rect with its card id (`zoomSourceOf` in `tugdeck/src/lib/workspace-name-zoom.ts`), and the shell converts it to window points (`windowRectOf`). For the run back, the shell asks a card to locate a row on screen and waits a bounded time for the answer. **(verified)**

**[F03] Zoom rects are one shared run.** `tugdeck/src/components/chrome/zoom-rects.ts` draws eight outline frames in 350 ms on an ease-out, with the arriving surface fading in over the run's last two-fifths and a departing one fading out from its start. It runs in the overlay's canvas root, plants nothing under reduced motion, and is pure decoration that nothing waits on. The update pill and the naming dialog both use it. **(verified)**

**[F04] Today's callers of the lightbox.** The Read tool header's thumbnail (`tugdeck/src/components/tugways/cards/blocks/read-tool-block.tsx`, via `FilePreviewThumbnail` in `file-preview-sheet.tsx`). The session card's attachment strip (`attachment-preview.tsx`), which also offers Delete. Pasted-image atoms in the transcript (`registerAnnotationKind("image")` in `tugdeck/src/lib/annotator/registry.ts`, via `openAttachmentPreview`). From the transcript, ← → walk every Read and image attachment in conversation order (`transcript-previews.ts`), and the list is built from the session's record rather than from the rows on screen. **(verified)**

**[F05] Pasted images exist only as bytes in the session card's page.** A lightbox item is `image-bytes` (a `data:` URL held in JS, from `AtomBytesStore`), `image-path` (painted from `/api/fs/blob`) or `pdf-path` (drawn by `PdfView`). Path items cross between pages as strings; a pasted image has no path, and its bytes live only in the card page that holds them. **(verified)**

**[F06] Paths in the transcript are marked, but only Read headers show a thumbnail.** The annotator marks confirmed file paths in rendered text. A click on one dispatches `OPEN_FILE` (`registerAnnotationKind("file-path")`), and its menu offers Open in Editor and Show in Finder. Paths are also drawn by Write, Edit and NotebookEdit headers, the Glob and Grep result rows (`path-list-block.tsx`, `search-result-block.tsx`), a commit's file rows (`commit-block.tsx`), file atoms in user messages, and `file:` refs in chart reports. ⌘-click follows a path in editors (`editor-kit/annotation-links.ts`) and in a Text card's preview (`lib/open-attachment.ts`), which opens images and PDFs in a viewer card. **(verified)**

**[F07] Image thumbnails load the full file.** `FilePreviewThumbnail` paints an image from `/api/fs/blob`, the whole file; only PDFs use QuickLook (`tugdeck/src/lib/os-thumbnail-store.ts`). That store keys its cache by path alone, so a file rewritten in place keeps showing its old thumbnail. **(verified)**

**[F08] What counts as previewable is already defined.** `VIEWABLE_EXTENSIONS` in `tugdeck/src/lib/file-kinds.ts`: png, jpg, jpeg, jfif, gif, webp, heic, heif, avif, tiff, tif, bmp, ico, and pdf. SVG is not on the list; it is classified as text. **(verified)**

---

## Decisions {#decisions}

**[B01] The preview is an app-wide modal drawn by the overlay page.** It follows the naming dialog's pattern ([F02]). A card asks the shell, sending the items, the item to start on, and the clicked thumbnail's rect with its card id. The shell holds one numbered question at a time and relays it to the overlay. Answers come back over the bus: closed on item *k*, and remove item *k*. A second ask while one is open replaces it. The card sheet lightbox goes away once every caller has moved; there is one preview in the app, as there is today.

**[B02] The panel takes the window, not the card.** It fills the window minus a margin and keeps the item's proportions. An image is drawn at up to its natural pixel size and never scaled up past it. PDFs keep `PdfView`, so paging, zoom and the text layer come along. The `comfortable` / `compact` sizes ([F01]) are retired.

**[B03] Its controls stay the same.** The pager with ← →, Open in Tug, Open in Default App, Show in Finder, Copy, and Done. Delete appears only for callers that can remove, which today is the attachment strip; the overlay answers "remove item *k*" and the card does the removal from where it lives ([L11]). **Space dismisses**, as it does in Quick Look, beside Return and Escape.

**[B04] It zooms open from the thumbnail and back to it.** Opening runs the shared zoom rects ([F03]) from the clicked thumbnail to the panel. On dismiss, the shell asks the card where the thumbnail of the item *now on show* is, since paging may have moved to another item, and waits a bounded time like the naming dialog does. If that thumbnail is on screen, the rects run back to it; if not, the panel just fades. Reduced motion runs no rects. Focus returns to the card that opened the preview.

**[B05] Pasted-image bytes are sent when their item comes up, not when the preview opens.** Path items carry their path ([F05]). An `image-bytes` item carries its atom id and the card that holds it, and the overlay asks for that item's bytes only when it is shown. That way, a transcript with many pasted images does not send every one of them across pages when the preview opens. The list of items may change while the preview is open, as a Read finishes or a thumbnail's bytes arrive. The card publishes the new list against the open question's number, so it stays live as it is today ([L02]).

**[B06] A plain click on an image or PDF path opens the preview; opening it in its own card stays one gesture away.** This holds for every surface where a path is clickable. Open in Tug in the preview's footer and Open in Editor in the path's context menu still open the file as a card of its own. Other files keep today's behaviour.

**[B07] Every image or PDF path the app shows gets a thumbnail.** In transcript text, a confirmed path gets a small thumbnail chip beside it; the path text stays. On structured surfaces the thumbnail sits where the Read header's does: Write, Edit and NotebookEdit headers, Glob and Grep rows, a commit's file rows, file atoms in user messages, and `file:` rows in chart reports ([F06]). Editors (jots and other CodeMirror buffers) get the gesture but no inline thumbnail: ⌘-click on an image or PDF opens the preview. Putting a widget on an editor line risks the composer's line-height measurement loop. A link in a Text card's preview opens the preview the same way.

**[B08] Thumbnails come from QuickLook, with a version, loaded as they scroll into view.** Images join PDFs on the host's thumbnail service at a fixed small size, so a transcript full of chips never loads a large image whole ([F07]). The cache key carries a version, so a rewritten file shows its new picture. A thumbnail is requested only when its row is on screen, and only for a path the resolver has confirmed. A file that is gone shows the file glyph, as today.

**[B09] Previewable means images and PDFs, as `file-kinds.ts` defines them.** SVG stays out for now ([F08]).

**[B10] The ← → walk takes in every previewable item in the transcript.** Besides Reads and image attachments, it takes in Writes, Edits and confirmed paths in the text, still in conversation order and still read from the session's record rather than from what is on screen ([F04]). The same file shown at two points in the conversation is two items, each with its own version, as it is for two Reads today.

---

## Open Questions {#open-questions}

- **How confirmed text paths enter the walk.** Confirmed paths come from a pass over the rendered text plus the resolver's verdicts, not from the session's record. The walk may need to run the path grammar (`scanPathReferences`) over message text and keep only paths the resolver has confirmed. Reading `tugdeck/src/lib/annotator/` settles which.

---

## Non-goals {#non-goals}

- **SVG.** It is text to the deck today, and opening it as an image is a separate call ([B09]).
- **The other card sheets.** The data-visualization and explain-code sheets stay card sheets. Only the file preview moves.
- **Thumbnails inside editor lines.** The gesture comes to editors, the inline chip does not ([B07]).
- **Taking away the own-card route.** Opening a file as its own card stays, in the footer and the menu ([B06]).

---

## Exit {#exit}

One arc, `app-modal-previews`. The steps, roughly in this order:

1. The preview question the shell holds, the messages to and from the overlay, and the overlay surface with the window-sized panel and its controls, Space included ([B01]–[B03]).
2. Zoom rects in, and the locate-and-run-back on dismiss with its time limit ([B04]).
3. Pasted-image bytes sent on demand, and the open preview's list kept live ([B05]).
4. The Read header, the attachment strip and image atoms moved onto it, and the card sheet lightbox removed.
5. QuickLook thumbnails for images, with a version, loaded as they scroll into view ([B08]).
6. The thumbnail chip beside confirmed image and PDF paths in transcript text, and a plain click on such a path opening the preview, with Open in Editor kept in the menu ([B06], [B07]).
7. The ← → walk widened to every previewable item in the transcript ([B10]).
8. Thumbnails on the Write, Edit and NotebookEdit headers.
9. Thumbnails on Glob, Grep and commit rows, file atoms, and `file:` rows in chart reports.
10. ⌘-click in editors and links in a Text card's preview open the preview.
11. The overlay census and the app-tests that cover the lightbox brought up to date with the new surface.
