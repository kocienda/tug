/**
 * `useFileTipPortals` — a confirmed path in prose gets the app's file hover.
 *
 * The last of the three entity kinds to be answered in the app's own bubble.
 * A commit run got {@link useCommitTipPortals}, a session run got the live
 * citation chip, and a path run got nothing at all: an underline saying it
 * could be opened, and no way to see the whole of what would open. A path in
 * prose is nearly always partial — the agents write a basename, or a repo
 * path with the root implied — so the one fact the ink cannot carry is the
 * one the hover exists to state.
 *
 * The technique is {@link useCommitTipPortals}'s, and so is its cost: the
 * annotator is a DOM pass, so the only way to mount a React component into a
 * run it marked is to empty the host and portal into it. **What goes back is
 * the run's own characters**, unchanged — a path is what the writer wrote,
 * and unlike a sha it has no uniform spelling to normalize toward. The tip
 * carries the resolved absolute path instead, which is the fact the prose
 * elided rather than a second version of what it said.
 *
 * **Emptying the host is not free here, and `dropStaleWraps` is why.** A path
 * wrap is re-checked every pass — a file can be deleted, and a link whose
 * file has stopped resolving should stop being a link — and that check reads
 * the element's own text. An emptied host would read as `""`, resolve to
 * nothing, and unwrap every path mark on the next verdict batch. So the words
 * are preserved on {@link FILE_TEXT_ATTRIBUTE} before the host is emptied,
 * and the re-check reads them from there, exactly as the session arm already
 * does with {@link SESSION_TEXT_ATTRIBUTE}.
 *
 * **An image or a PDF carries its chip.** A path whose file the preview can
 * show gets a small thumbnail beside its words ({@link PathPreviewChip}),
 * inside the run, so a click on the chip is a click on the path, which opens
 * the preview. A surface that cannot hold a box in its line (the session
 * description band) asks for the words alone with `fileMark: "mention"`.
 * A path written in backticks is stamped on its `<code>` rather than wrapped,
 * and keeps its words, so its chip is portalled into an empty host span set
 * at the code's end ({@link CHIP_HOST_ATTRIBUTE}): the span holds no text,
 * so the annotator's re-check of the code's words reads them unchanged.
 * A surface that walks its previews (the transcript) passes the `scope` its
 * ink sits in, the message, and each chip's key and version are scoped to it
 * (`pathPreviewKey`), which is how the walk finds the chip and opens on it.
 *
 * **Annotator wraps only.** The selector is scoped to
 * {@link WRAPPED_ATTRIBUTE}, because a self-stamping {@link TugAtomRef}
 * carries the same `file-path` annotation and is not a run of prose: it owns
 * its own tip already, and emptying it would throw away its glyph and label.
 *
 * Laws:
 *  - [L03] collection runs in the block's layout effect, before paint.
 *  - [L06] nothing here is appearance state — the hosts are IDENTITY (which
 *    element, which path); how the bubble looks is the tooltip's business.
 *  - [L27] `onAnnotated` is a registration and hands back its release.
 *
 * @module components/tugways/cards/file-tip-portals
 */

import React from "react";

import { fileTip } from "@/components/tugways/cards/entity-tips";
import { PathPreviewChip, previewKindOf } from "@/components/tugways/cards/file-preview-sheet";
import { pathPreviewKey } from "@/components/tugways/cards/open-app-preview";
import { TugTooltip } from "@/components/tugways/tug-tooltip";
import { FILE_TEXT_ATTRIBUTE } from "@/lib/annotator/annotate-content";
import { WRAPPED_ATTRIBUTE } from "@/lib/annotator/wrap-matches";
import { useSpanPortals } from "@/components/tugways/use-span-portals";

/**
 * Every confirmed path run the annotator has marked in a container — files
 * and directories alike, since both name something on disk the ink elides.
 */
const PATH_SPANS = [
  `[${WRAPPED_ATTRIBUTE}][data-tug-annotation="file-path"]`,
  `[${WRAPPED_ATTRIBUTE}][data-tug-annotation="directory"]`,
].join(", ");

/**
 * Which form a confirmed path takes: its words with the chip beside an image
 * or a PDF, or its words alone.
 */
export type FileMark = "chip" | "mention";

/**
 * The empty span a backticked path's chip is portalled into, at the end of
 * its `<code>`. It carries the path as `data-path`, as a wrap does.
 */
export const CHIP_HOST_ATTRIBUTE = "data-tugx-path-chip-host";

/** Where a chip host's (empty) words are kept, so the portal never empties it. */
const CHIP_HOST_TEXT_ATTRIBUTE = "data-tugx-path-chip-text";

/** A backticked path stamped on its code, which is not a wrap. */
const CODE_PATHS = `code[data-tug-annotation="file-path"]:not([${WRAPPED_ATTRIBUTE}])`;

/**
 * Give every backticked image or PDF path in `container` its chip host, and
 * take the host away from a code that no longer names one (its file was
 * deleted, or the code was re-classified).
 */
export function placeChipHosts(container: HTMLElement): void {
  for (const host of Array.from(container.querySelectorAll<HTMLElement>(`[${CHIP_HOST_ATTRIBUTE}]`))) {
    const code = host.parentElement;
    const path = code?.matches(CODE_PATHS) === true ? code.getAttribute("data-path") : null;
    if (path === null || previewKindOf(path) === null) host.remove();
    else if (host.getAttribute("data-path") !== path) host.setAttribute("data-path", path);
  }
  for (const code of Array.from(container.querySelectorAll<HTMLElement>(CODE_PATHS))) {
    const path = code.getAttribute("data-path");
    if (path === null || previewKindOf(path) === null) continue;
    if (code.querySelector(`:scope > [${CHIP_HOST_ATTRIBUTE}]`) !== null) continue;
    const host = document.createElement("span");
    host.setAttribute(CHIP_HOST_ATTRIBUTE, "");
    host.setAttribute(CHIP_HOST_TEXT_ATTRIBUTE, "");
    host.setAttribute("data-path", path);
    code.appendChild(host);
  }
}

/** One mounted chip: its host span and the path it shows. */
interface ChipMount {
  host: HTMLElement;
  path: string;
}

/** One mounted tip: the emptied span, the path it names, and its words. */
interface FileTipMount {
  host: HTMLElement;
  /** The resolved absolute path — what the tip states. */
  path: string;
  /** The spelling the prose used, which is what goes back into the run. */
  text: string;
}

/**
 * Collect the confirmed path runs in `container` and portal the file tip
 * onto each.
 *
 * Returns the callback to hand `TugMarkdownBlock` as `onAnnotated`, and the
 * portals to render. The portals are React nodes with no layout of their
 * own — render them anywhere in the consumer's tree; they mount into the
 * spans.
 */
export function useFileTipPortals(mark: FileMark = "chip", scope?: string): {
  onAnnotated: (container: HTMLElement) => void;
  portals: React.ReactNode;
} {
  const tips = useSpanPortals<FileTipMount>({
    name: "file-tip",
    selector: PATH_SPANS,
    targetAttribute: "data-path",
    textAttribute: FILE_TEXT_ATTRIBUTE,
    mountFor: (host, path, text) => ({ host, path, text }),
    // A plain span, because the tooltip's trigger has to be an element and
    // the mark's own appearance is already on the host it portals into.
    render: ({ path, text }) => {
      const kind = mark === "chip" ? previewKindOf(path) : null;
      return (
        <>
          <TugTooltip variant="entity" align="start" content={fileTip({ path })}>
            <span>{text}</span>
          </TugTooltip>
          {kind !== null ? (
            <PathPreviewChip path={path} kind={kind} previewKey={pathPreviewKey(path, scope)} version={scope} />
          ) : null}
        </>
      );
    },
    // Indexed, because one post can name the same path twice — two hosts,
    // one path, and a path-only key would collide.
    keyFor: ({ path }, index) => `file-tip:${index}:${path}`,
  });
  const chips = useSpanPortals<ChipMount>({
    name: "path-chip",
    selector: `[${CHIP_HOST_ATTRIBUTE}]`,
    targetAttribute: "data-path",
    textAttribute: CHIP_HOST_TEXT_ATTRIBUTE,
    mountFor: (host, path) => ({ host, path }),
    render: ({ path }) => {
      const kind = previewKindOf(path);
      return kind === null ? null : (
        <PathPreviewChip path={path} kind={kind} previewKey={pathPreviewKey(path, scope)} version={scope} />
      );
    },
    keyFor: ({ path }, index) => `path-chip:${index}:${path}`,
  });
  const tipsAnnotated = tips.onAnnotated;
  const chipsAnnotated = chips.onAnnotated;
  const onAnnotated = React.useCallback(
    (container: HTMLElement): void => {
      if (mark === "chip") placeChipHosts(container);
      tipsAnnotated(container);
      chipsAnnotated(container);
    },
    [mark, tipsAnnotated, chipsAnnotated],
  );
  return {
    onAnnotated,
    portals: (
      <>
        {tips.portals}
        {chips.portals}
      </>
    ),
  };
}
