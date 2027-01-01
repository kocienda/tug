/**
 * attachment-preview.tsx — the general-purpose attachment-preview
 * facility, shared by the transcript (read-only) and the prompt-entry
 * editor (compose phase, deletable).
 *
 * It has two faces, both driven by the per-card {@link AtomBytesStore}:
 *
 *  - the **strip** ({@link AttachmentPreview}): a row of thumbnail
 *    tiles, one per image atom, mounted below a user-row body in the
 *    transcript (a fixed-width, wrapping grid) OR as the prompt-entry's Z4C
 *    zone while composing (a single-row, fixed-HEIGHT strip — see the CSS
 *    pair for the two layouts and why the compose one is height-driven).
 *    Each tile paints, in order: the baked `thumbnailDataUrl`; else the
 *    full-resolution bytes the moment they land (the replay window, before
 *    the bake); else a transparent reserved slot — never a dark box.
 *  - the **lightbox**: a click on an image tile opens the preview lightbox
 *    (`preview-lightbox.tsx`) on that image, paging across the strip's
 *    images. The strip is the lightbox's adapter: it turns its atoms and
 *    the bytes store into lightbox items, and keeps them subscribed to the
 *    store so a late thumbnail or late bytes still land while it is open.
 *    A consumer drops in `<AttachmentPreview …/>` and gets click-to-zoom
 *    for free.
 *
 * Delete: when `deletable` is set (the compose phase — you can't delete an
 * attachment already committed to the transcript), each tile grows a ✕
 * affordance and the lightbox a Delete action. Both are [L11] controls: they
 * dispatch `REMOVE_ATTACHMENT` (the atom id on `value`) through the chain
 * to the parent responder, which owns the substrate (editor doc + bytes
 * store) and performs the removal. The strip holds no delete state; it
 * re-renders from the shrunken atom array the responder produces.
 *
 * Density: `compact` steps the tiles down for a surface a few hundred pixels
 * wide (the Overview rail). It is a size, never a different design: same
 * tiles, same captions, same preview, same gestures. The default is the
 * card's. The preview itself is the window's, whatever the strip's size.
 *
 * The bytes-store IS external state: its contents grow on the live path
 * (drop / paste / synthesize) and on the replay path (synthesizer mints
 * entries from JSONL content blocks; thumbnail bake fires fire-and-forget
 * and updates the entry when complete). Both faces subscribe via
 * `useSyncExternalStore` so a late-arriving thumbnail lands as a
 * re-render rather than leaving a tile stuck on its placeholder.
 *
 * Laws:
 *  - [L02] external state (the bytes store) enters React via
 *    `useSyncExternalStore`; the strip snapshot is the per-atom
 *    thumbnail-data-URL projection, stable across quiescent rebuilds, and
 *    the lightbox reads the same store through the item source the strip
 *    hands it.
 *  - [L06] appearance via CSS — tile dimensions, gap, caption
 *    typography, placeholder and hover wash flow from this component's
 *    slot family + CSS.
 *  - [L11] the ✕ / Delete are controls — they dispatch `REMOVE_ATTACHMENT`
 *    through the chain; the parent responder owns the delete state.
 *  - [L19] file pair, module docstring, exported props interface,
 *    `data-slot="attachment-preview"` on the strip root.
 *  - [L20] one component-token slot family (`--tugx-attachment-*`).
 *
 * @module components/tugways/cards/attachment-preview
 */

import "./attachment-preview.css";

import * as React from "react";
import { TugPressable } from "@/components/tugways/tug-pressable";
import { useSyncExternalStore } from "@/lib/gesture-scope";
import { AlertTriangle, File as FileIcon, ImageOff, X } from "lucide-react";

import type { AtomSegment } from "@/lib/tug-atom-img";
import type { AtomBytesStore } from "@/lib/atom-bytes-store";
import { blobUrl, elideFileName } from "@/lib/file-kinds";
import type { PreviewLightboxItem, PreviewLightboxItemSource } from "./preview-lightbox";
import { openAppPreview, PREVIEW_KEY_ATTR } from "./open-app-preview";
import { useCardId } from "@/components/tugways/use-card-state-preservation";
import {
  osThumbnailFor,
  requestOSThumbnail,
  subscribeToOSThumbnails,
} from "@/lib/os-thumbnail-store";
import { decorateChipLabel } from "./atom-text-body";
import type { TurnAddress } from "../tug-transcript-entry";
import { useFocusable } from "@/components/tugways/use-focusable";
import type { FocusPolicy } from "@/components/tugways/focus-manager";
import { useControlDispatch } from "@/components/tugways/use-control-dispatch";
import { TUG_ACTIONS } from "@/components/tugways/action-vocabulary";
import { registerAttachmentPreviewOpener } from "@/lib/attachment-preview-open";

// ---------------------------------------------------------------------------
// Strip props
// ---------------------------------------------------------------------------

/** How much room the hosting surface can spare. See {@link AttachmentPreviewProps.density}. */
export type AttachmentPreviewDensity = "comfortable" | "compact";

export interface AttachmentPreviewProps {
  /**
   * Transcript entry address, threaded through to each tile's caption so
   * the strip and the inline chip share an identical label. Omitted
   * (`undefined`) for a surface with no committed turn yet — the
   * prompt-entry compose phase, or a queued (ghost) send — in which case
   * the caption is the atom's bare `image-N` label, matching the inline
   * chip on that same surface.
   */
  address?: TurnAddress;
  /**
   * Image atoms from the surface's substrate, already filtered to
   * `type === "image"` by the caller. Order is the same order the inline
   * chips appear in.
   */
  atoms: ReadonlyArray<AtomSegment>;
  /**
   * Per-card bytes-store handle. Both the strip and the sheet subscribe
   * to it via `useSyncExternalStore` so a late-arriving thumbnail bake
   * re-renders the affected tile without external orchestration.
   */
  bytesStore: AtomBytesStore;
  /**
   * Compose-phase delete affordance. When `true`, each tile grows a ✕ and
   * the preview sheet a Delete button; activating either dispatches the
   * `REMOVE_ATTACHMENT` action (carrying the atom id) through the chain to
   * the parent responder — which owns the substrate (editor doc + bytes
   * store) and performs the removal ([L11]). The strip itself holds no
   * delete state; it re-renders from the shrunken `atoms` array the
   * responder produces. Omitted (`false`) on the transcript — a committed
   * attachment can't be deleted.
   * @selector [data-deletable]
   */
  deletable?: boolean;
  /**
   * How much room the surface can spare for pictures.
   *
   * `comfortable` (the default) is the Session card's: a card read at a
   * document's width, where a thumbnail can be big enough to recognize at a
   * glance.
   *
   * `compact` is for a RAIL — a surface a few hundred pixels wide, where the
   * comfortable tile eats the composer: the strip's tiles step down a size
   * (`[data-density]` in `attachment-preview.css`). Nothing else changes —
   * same tiles, same captions, same preview, same gestures.
   * @selector [data-density="compact"]
   * @default "comfortable"
   */
  density?: AttachmentPreviewDensity;
  /**
   * Set the captions by the transcript's type roles, for a strip that stands in
   * one: each a muted `literal` inside a block (`tuglaws/transcript-type.md`).
   * @default false
   */
  typeByRole?: boolean;
  /** Forwarded to the strip root element. */
  className?: string;
  /**
   * The asset list of the transcript this strip sits in. When set, a tile
   * opens the lightbox on the transcript's whole list at its own image, so
   * the arrows walk to the assets before and after it in the conversation
   * rather than only across this strip. Omitted on the composer and on a
   * queued send, whose images are not in the transcript yet, and ignored
   * when {@link deletable}: a Delete has to know which strip it edits.
   */
  transcriptPreviews?: PreviewLightboxItemSource | null;
  /** Forwarded to the strip root element (for test anchoring). */
  "data-testid"?: string;
  /**
   * Author the strip's tiles into a focus group ([P10]) — when set, **each
   * tile is its own leaf cycle stop** (Tab moves tile-to-tile, no
   * arrow-roving), like the Z2 status cells. The engine drives DOM focus onto
   * the tile's open press during the walk; the press is a native button, so
   * Return / Space open its preview sheet. Supplied by the
   * prompt-entry's compose-phase Z4C zone; omitted in the read-only transcript
   * strip, where the tiles are not Tab stops.
   */
  focusGroup?: string;
  /**
   * Order of the FIRST tile within {@link focusGroup}; tiles take consecutive
   * orders left→right in `atoms` order. Defaults to 0.
   */
  focusOrderBase?: number;
  /** Walk policy when registered (`accept` default; `skip` = a11y-only). */
  focusPolicy?: FocusPolicy;
  /**
   * Activating a tile that has no pixels — a non-image attachment, or one
   * whose attach failed. The image lightbox has nothing to show for either, so
   * the click is the host's to interpret: the Text card reveals the link in
   * the document, or retries the failed upload. Omit and such a tile is inert.
   */
  onActivateFile?: (atom: AtomSegment) => void;
  /**
   * Measure whether the tile row overflows, and mark the strip when it does so
   * the stylesheet can pay for the scrollbar out of the tile height.
   *
   * This belongs to the **prompt entry's compose strip** specifically — a
   * fixed-HEIGHT single row, where shrinking the tiles is the only place the
   * scrollbar's pixels can come from. It used to be inferred from
   * {@link deletable}, which happened to be true for exactly that one surface
   * and stopped being a safe proxy the moment a second surface wanted a ✕: the
   * measurement writes an attribute that changes the row's size, so on a strip
   * whose height is *not* fixed the `ResizeObserver` re-fires on its own write
   * and spins.
   *
   * A strip that scrolls by ordinary CSS — the Text card's — wants none of it.
   * @default false
   */
  measureRowOverflow?: boolean;
}

// ---------------------------------------------------------------------------
// useSyncExternalStore subscription (strip)
// ---------------------------------------------------------------------------

interface TileSnapshot {
  readonly atomId: string;
  readonly label: string;
  readonly value: string;
  /**
   * The atom's own type. `"image"` for everything the prompt entry puts in a
   * strip; the Text card's projection also mints `"file"` for a non-image
   * attachment, which has no pixels and must not be mistaken for an image
   * whose bytes have not landed yet.
   */
  readonly type: string;
  readonly thumbnailDataUrl: string | undefined;
  /**
   * Full-resolution bytes + media type when the store entry is present.
   * Used as the paint fallback before the thumbnail bake lands (the replay
   * window, where `put` writes content first and the thumbnail follows) so
   * a tile shows the real image rather than an empty box.
   */
  readonly content: string | undefined;
  readonly mediaType: string | undefined;
  /**
   * Absolute path of the file behind the entry, when it has one.
   *
   * The Text card's strip paints from this rather than from base64: its tiles
   * stand for files already on disk, so holding their bytes in JS would park a
   * whole document's assets in memory to draw thumbnails. `/api/fs/blob`
   * streams, revalidates by `ETag`, and is what the viewer card already reads.
   * The prompt entry's tiles keep painting from `content`, which genuinely has
   * to exist in JS because it goes on the wire.
   */
  readonly path: string | undefined;
  /**
   * The atom resolves to a bytes-store entry that carries nothing paintable —
   * no thumbnail, no content, no path. This is the "broken image" state: a
   * recalled history atom whose bytes are gone and whose durable thumbnail was
   * never captured (re-seeded as an empty marker), or a projected link whose
   * file is missing. Distinct from the pre-pixel drop window (no entry at all),
   * which stays a transparent reserved slot.
   */
  readonly broken: boolean;
}

function buildSnapshot(
  atoms: ReadonlyArray<AtomSegment>,
  bytesStore: AtomBytesStore,
): ReadonlyArray<TileSnapshot> {
  const out: TileSnapshot[] = [];
  for (const atom of atoms) {
    const id = atom.id ?? "";
    const entry = id.length > 0 ? bytesStore.get(id) : null;
    const hasThumb = (entry?.thumbnailDataUrl ?? "").length > 0;
    const hasContent = (entry?.content ?? "").length > 0;
    const hasPath = (entry?.path ?? "").length > 0;
    out.push({
      atomId: id,
      label: atom.label,
      value: atom.value,
      type: atom.type,
      thumbnailDataUrl: entry?.thumbnailDataUrl,
      content: entry?.content,
      mediaType: entry?.mediaType,
      path: entry?.path,
      // A file tile is never broken for want of pixels — it has none by
      // nature. Only an image with nothing to paint is.
      broken:
        atom.type === "image" &&
        entry !== null &&
        !hasThumb &&
        !hasContent &&
        !hasPath,
    });
  }
  return out;
}

/**
 * `Object.is`-stable snapshot key for the strip's `useSyncExternalStore`
 * contract. Recomputed only when the atoms array reference changes or any
 * tile's thumbnail-data-URL changes; without it every `getSnapshot` would
 * allocate a fresh array and React would tear under concurrent renders.
 */
function snapshotKey(snap: ReadonlyArray<TileSnapshot>): string {
  let key = "";
  for (const t of snap) {
    // Content presence (not the bytes themselves) joins the key so the
    // tile re-renders when content lands ahead of its thumbnail — without
    // hashing the whole base64 string on every snapshot. `broken` joins it
    // too so a same-id atom flipping from broken-marker to real bytes (or
    // back) busts the cache even though its presence flags didn't move.
    // `type` and `path` join it because both decide which branch of the src
    // ladder a tile takes, and neither is implied by the presence flags.
    key += `${t.atomId}|${t.type}|${t.thumbnailDataUrl ?? ""}|${
      (t.content ?? "").length > 0 ? "c" : ""
    }|${t.path ?? ""}|${t.broken ? "b" : ""}|`;
  }
  return key;
}

// ---------------------------------------------------------------------------
// The lightbox adapter
// ---------------------------------------------------------------------------

/**
 * The lightbox item for one image atom, projected from its bytes-store entry.
 *
 * Pixels come, in order, from the full-resolution bytes; else the durable
 * thumbnail (a recalled preview-only entry, whose full bytes are gone but
 * whose thumbnail rode history); else the file on disk (the Text card's
 * projection, whose tiles never hold bytes); else none, which the lightbox
 * paints as its empty state.
 */
export function attachmentLightboxItem(
  atom: AtomSegment,
  bytesStore: AtomBytesStore,
): PreviewLightboxItem {
  const id = atom.id ?? "";
  const entry = id.length > 0 ? bytesStore.get(id) : null;
  const path =
    entry?.path !== undefined && entry.path.length > 0 ? entry.path : undefined;
  const base = { key: id, title: atom.value, alt: atom.label };
  if (entry !== null && entry.content.length > 0 && entry.mediaType.length > 0) {
    return {
      ...base,
      source: {
        kind: "image-bytes",
        dataUrl: `data:${entry.mediaType};base64,${entry.content}`,
        ...(path !== undefined ? { path } : {}),
      },
    };
  }
  const thumb = entry?.thumbnailDataUrl;
  if (thumb !== undefined && thumb.length > 0) {
    return {
      ...base,
      source: {
        kind: "image-bytes",
        dataUrl: thumb,
        ...(path !== undefined ? { path } : {}),
      },
    };
  }
  if (path !== undefined) {
    return { ...base, source: { kind: "image-path", path } };
  }
  return { ...base, source: { kind: "image-bytes", dataUrl: null } };
}

function sameItem(a: PreviewLightboxItem, b: PreviewLightboxItem): boolean {
  if (
    a.key !== b.key ||
    a.title !== b.title ||
    a.alt !== b.alt ||
    a.source.kind !== b.source.kind ||
    a.source.path !== b.source.path
  ) {
    return false;
  }
  return a.source.kind !== "image-bytes" ||
    b.source.kind !== "image-bytes" ||
    a.source.dataUrl === b.source.dataUrl;
}

/**
 * The strip's images as a lightbox item source over the bytes store, so a
 * late thumbnail or late bytes reach the open lightbox ([L02]). Only image
 * atoms are items: a tile with no pixels is the host's to handle, never a
 * page of the lightbox. `getItems` returns the same array until an item
 * changes, as `useSyncExternalStore` requires.
 */
export function attachmentLightboxSource(
  atoms: ReadonlyArray<AtomSegment>,
  bytesStore: AtomBytesStore,
): PreviewLightboxItemSource {
  const images = atoms.filter((a) => a.type === "image");
  let last: ReadonlyArray<PreviewLightboxItem> | null = null;
  return {
    subscribe: (listener) => bytesStore.subscribe(listener),
    getItems: () => {
      const next = images.map((a) => attachmentLightboxItem(a, bytesStore));
      const prev = last;
      if (
        prev !== null &&
        prev.length === next.length &&
        next.every((item, i) => sameItem(item, prev[i] as PreviewLightboxItem))
      ) {
        return prev;
      }
      last = next;
      return next;
    },
  };
}

// ---------------------------------------------------------------------------
// Does the row fit?
// ---------------------------------------------------------------------------

/** The flag the compose strip's stylesheet keys its scrolling pose on. */
const SCROLLS_ATTR = "data-scrolls";

/**
 * Mark the compose strip when its row does not fit, so the stylesheet can pay
 * for the scrollbar out of the tile height.
 *
 * A DOM write, never React state ([L06]) — this is appearance, and nothing
 * above the strip has any use for the answer.
 *
 * **The flag is decided at the row's NATURAL size, always.** That is the whole
 * subtlety: the flag SHRINKS the tiles, and a shorter tile is a narrower tile
 * (width follows the image's aspect), so a row measured while already flagged
 * can easily be found to fit — clear the flag, the tiles grow back, it
 * overflows again, and the strip flickers between the two forever. Dropping
 * the flag before the read makes the answer a pure function of the images and
 * the box's width, so it converges in one pass and stays converged. The read
 * is synchronous and nothing paints between the two writes.
 *
 * Observed rather than computed-once because both inputs move on their own: the
 * card resizes, and a tile has no width at all until its image decodes (the
 * `<img>` is `width: auto` over a data URL). Watching the cells covers the
 * second — their widths are exactly what changes when pixels land.
 */
function useComposeStripScrolls(
  stripRef: React.RefObject<HTMLDivElement | null>,
  active: boolean,
  // Re-observes when the tile set changes: cells come and go with it.
  tiles: ReadonlyArray<TileSnapshot>,
): void {
  React.useLayoutEffect(() => {
    const strip = stripRef.current;
    if (strip === null || !active) return;

    const measure = (): void => {
      strip.removeAttribute(SCROLLS_ATTR);
      // Forces the layout that the removal above invalidated, which is the
      // point: this is the natural row's width, not the flagged row's.
      const overflows = strip.scrollWidth > strip.clientWidth;
      strip.toggleAttribute(SCROLLS_ATTR, overflows);
    };

    measure();

    const observer = new ResizeObserver(measure);
    observer.observe(strip);
    for (const cell of strip.querySelectorAll(
      ".attachment-preview__cell",
    )) {
      observer.observe(cell);
    }
    return () => observer.disconnect();
  }, [stripRef, active, tiles]);
}

// ---------------------------------------------------------------------------
// Strip component — the public face
// ---------------------------------------------------------------------------

/**
 * The attachment-preview strip. See the module docstring for the
 * substrate, subscription model, and the laws this honours.
 *
 * Returns `null` when `atoms` is empty (no DOM is rendered, so the
 * containing surface's height accounting sees no strip contribution —
 * the transcript row collapses to body-only, and the prompt-entry Z4C
 * zone takes no vertical space).
 */
export const AttachmentPreview = React.forwardRef<
  HTMLDivElement,
  AttachmentPreviewProps
>(function AttachmentPreview(
  {
    address,
    atoms,
    bytesStore,
    deletable = false,
    density = "comfortable",
    typeByRole = false,
    className,
    "data-testid": dataTestid,
    focusGroup,
    focusOrderBase = 0,
    focusPolicy,
    onActivateFile,
    measureRowOverflow = false,
    transcriptPreviews = null,
  },
  ref,
) {
  // [L11] control side: the ✕ / Delete dispatch `REMOVE_ATTACHMENT` (the
  // atom id on `value`) to the parent responder, which owns the substrate
  // and performs the removal. The strip holds no delete state itself. The
  // dispatch resolves the parent responder at THIS render location (inside
  // the prompt-entry's `ResponderScope`), so it targets the prompt-entry
  // even for the Delete button that renders in the portaled lightbox.
  const { dispatch: controlDispatch } = useControlDispatch();
  const removeSenderId = React.useId();
  const dispatchRemove = React.useCallback(
    (atom: AtomSegment): void => {
      if (atom.id === undefined) return;
      controlDispatch({
        action: TUG_ACTIONS.REMOVE_ATTACHMENT,
        value: atom.id,
        sender: removeSenderId,
        phase: "discrete",
      });
    },
    [controlDispatch, removeSenderId],
  );

  // Read at click time so `openPreview` — memoized on the atom set — does not
  // have to be rebuilt when the host passes a fresh closure ([L07]).
  const onActivateFileRef = React.useRef(onActivateFile);
  onActivateFileRef.current = onActivateFile;

  const cacheRef = React.useRef<{
    atoms: ReadonlyArray<AtomSegment>;
    key: string;
    snap: ReadonlyArray<TileSnapshot>;
  } | null>(null);

  const subscribe = React.useCallback(
    (listener: () => void) => bytesStore.subscribe(listener),
    [bytesStore],
  );
  const getSnapshot = React.useCallback((): ReadonlyArray<TileSnapshot> => {
    const candidate = buildSnapshot(atoms, bytesStore);
    const key = snapshotKey(candidate);
    const cached = cacheRef.current;
    if (cached !== null && cached.atoms === atoms && cached.key === key) {
      return cached.snap;
    }
    cacheRef.current = { atoms, key, snap: candidate };
    return candidate;
  }, [atoms, bytesStore]);

  const tiles = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

  // A tile click opens the app-wide preview on that image, zooming from its
  // tile, and stepping across the strip's other images. The window holds one
  // preview at a time, whichever strip asked.
  const cardId = useCardId();
  const openPreview = React.useCallback(
    (atom: AtomSegment): void => {
      // A tile with no pixels has nothing for the preview to show, so the
      // click goes to the host instead of opening an empty panel.
      if (atom.type !== "image") {
        onActivateFileRef.current?.(atom);
        return;
      }
      const images = atoms.filter((a) => a.type === "image");
      const key = atom.id ?? "";
      const from =
        key === ""
          ? null
          : (Array.from(stripRef.current?.querySelectorAll(`[${PREVIEW_KEY_ATTR}]`) ?? []).find(
              (el) => el.getAttribute(PREVIEW_KEY_ATTR) === key,
            ) ?? null);
      // In the transcript the walk is the whole conversation's, when this
      // image is in it; otherwise it is this strip's.
      if (transcriptPreviews !== null && !deletable) {
        const at = key === "" ? -1 : transcriptPreviews.getItems().findIndex((i) => i.key === key);
        if (at >= 0) {
          openAppPreview({ cardId, items: transcriptPreviews, startIndex: at, from });
          return;
        }
      }
      openAppPreview({
        cardId,
        items: attachmentLightboxSource(atoms, bytesStore),
        startIndex: Math.max(images.indexOf(atom), 0),
        from,
        onRemove: deletable
          ? (item) => {
              const target = images.find((a) => (a.id ?? "") === item.key);
              if (target !== undefined) dispatchRemove(target);
            }
          : undefined,
      });
    },
    [cardId, atoms, bytesStore, deletable, dispatchRemove, transcriptPreviews],
  );

  // A transcript image chip is an annotation, and its click reaches the
  // delegated layer — a plain function that cannot call `useTugSheet`. So
  // the strip offers itself: asked for an atom it holds, it opens the same
  // preview a thumbnail click opens, zooming from its tile. Registered in a layout effect
  // ([L03]) because the gesture that asks can land in the frame the strip
  // first paints.
  React.useLayoutEffect(() => {
    return registerAttachmentPreviewOpener((atomId) => {
      const index = atoms.findIndex((a) => a.id === atomId);
      if (index === -1) return false;
      openPreview(atoms[index] as AtomSegment);
      return true;
    });
  }, [atoms, openPreview]);

  // The strip needs its own handle on its root to measure the row, and the
  // host may have asked for one too — so the callback feeds both.
  const stripRef = React.useRef<HTMLDivElement | null>(null);
  const setStripEl = React.useCallback(
    (el: HTMLDivElement | null): void => {
      stripRef.current = el;
      if (typeof ref === "function") ref(el);
      else if (ref !== null && ref !== undefined) ref.current = el;
    },
    [ref],
  );
  useComposeStripScrolls(stripRef, measureRowOverflow, tiles);

  // Empty atoms → no DOM. The host surface sees no strip contribution.
  if (tiles.length === 0) return null;

  return (
    <div
      ref={setStripEl}
      data-slot="attachment-preview"
      data-deletable={deletable ? "" : undefined}
      data-density={density === "compact" ? "compact" : undefined}
      data-type-depth={typeByRole ? "inner" : undefined}
      className={className}
      data-testid={dataTestid}
    >
      {tiles.map((tile, i) => (
        <AttachmentPreviewTile
          key={tile.atomId.length > 0 ? `id-${tile.atomId}` : `pos-${i}`}
          tile={tile}
          caption={decorateChipLabel(atoms[i] as AtomSegment, address)}
          deletable={deletable}
          typeByRole={typeByRole}
          onOpen={() => openPreview(atoms[i] as AtomSegment)}
          onRemove={() => dispatchRemove(atoms[i] as AtomSegment)}
          focusGroup={focusGroup}
          focusOrder={focusOrderBase + i}
          focusPolicy={focusPolicy}
        />
      ))}
    </div>
  );
});

// ---------------------------------------------------------------------------
// Tile — one thumbnail (internal)
// ---------------------------------------------------------------------------

interface AttachmentPreviewTileProps {
  tile: TileSnapshot;
  caption: string;
  deletable: boolean;
  /** The caption wears a type role. */
  typeByRole: boolean;
  /** Open this tile's full-resolution preview sheet. */
  onOpen: () => void;
  /** Dispatch `REMOVE_ATTACHMENT` for this tile (compose phase). */
  onRemove: () => void;
  /** Cycle focus group when the strip is authored into one; else undefined. */
  focusGroup?: string;
  /** This tile's order within {@link focusGroup}. */
  focusOrder: number;
  /** Walk policy when registered. */
  focusPolicy?: FocusPolicy;
}

/**
 * How many characters of a caption are shown before it is elided.
 *
 * A prompt attachment's caption is the minted `image-N` and always fits. A
 * document asset's is the file's real name, which routinely does not — and the
 * compose cell is `width: auto`, so an un-elided one does not overflow, it
 * makes the tile as wide as the name and shoves the rest of the strip off the
 * end. This budget pairs with `--tugx-attachment-tile-max-width` (112px): at
 * the compose caption's monospaced 0.7rem it comes to a hair under that cap, so
 * the caption can never be what decides a tile's width. Retune the two together.
 * The CSS clips as well, which is what covers the narrower transcript tile.
 */
const CAPTION_MAX_CHARS = 16;

/**
 * The edge, in points, a QuickLook thumbnail is asked for. Comfortably over
 * both tile sizes (56px compose, 64px transcript) so the same cached render
 * serves either without upscaling, and the host multiplies it by the window's
 * backing factor on the way out.
 */
const QUICKLOOK_REQUEST_POINTS = 96;

/**
 * One attachment thumbnail. A leaf in the focus language ([P10]): when the
 * strip authors a `focusGroup`, the tile registers as a cycle stop and the
 * engine drives DOM focus onto its open press during the walk; the press is a
 * native button, so Return / Space open the preview sheet with no handler of
 * its own (the engine leaves a leaf's act keys to the native pipeline —
 * `responder-chain-provider`). The open press is laid over the whole tile
 * rather than wrapping it, because the compose-phase delete is a press inside
 * the thumbnail and a button may not hold another. Each tile is its own
 * component so the per-tile {@link useFocusable} call is a top-level hook, not
 * a hook inside `.map` ([L19]).
 */
function AttachmentPreviewTile({
  tile,
  caption,
  deletable,
  typeByRole,
  onOpen,
  onRemove,
  focusGroup,
  focusOrder,
  focusPolicy,
}: AttachmentPreviewTileProps): React.ReactElement {
  const registered = focusGroup !== undefined;
  const focusableId = React.useId();
  const { focusableRef } = useFocusable({
    id: focusableId,
    group: focusGroup ?? "",
    order: focusOrder,
    policy: focusPolicy,
    register: registered,
  });

  // Paint order, FOUC-free: the baked thumbnail when present; else the
  // full-resolution bytes the moment they land (the replay window, where
  // content arrives before the thumbnail bake); else `undefined` — render a
  // transparent reserved slot, NEVER a dark box, for the brief drop-time
  // window before any pixels exist. If a bake never lands (corrupt / exotic
  // codec on replay), the content fallback persists — the tile shows the
  // original scaled down rather than an empty box. Heavier than a thumbnail,
  // but rare and strictly better than the alternative.
  //
  // A fourth rung sits below content: an entry that names a file on disk
  // paints straight from `/api/fs/blob`. That is how the Text card's strip
  // renders a whole document's assets without holding any of their bytes.
  const isFile = tile.type !== "image";
  const isFailed = tile.type === "failed";
  // A non-image attachment has no pixels of its own, but macOS can usually draw
  // it: QuickLook renders a page of the text, the first page of the PDF, the
  // slide of the deck. Asked for once per path and cached across mounts, so a
  // strip that re-renders on every keystroke does not re-render the file
  // ([L02] — external state through `useSyncExternalStore`, never an effect
  // writing component state).
  const quickLookPath = isFile && !isFailed && tile.path !== undefined
    ? tile.path
    : "";
  const quickLook = useSyncExternalStore(
    subscribeToOSThumbnails,
    () => osThumbnailFor(quickLookPath),
    () => null,
  );
  React.useEffect(() => {
    if (quickLookPath === "") return;
    requestOSThumbnail(quickLookPath, QUICKLOOK_REQUEST_POINTS);
  }, [quickLookPath]);
  const hasThumb =
    tile.thumbnailDataUrl !== undefined && tile.thumbnailDataUrl.length > 0;
  const hasContent =
    tile.content !== undefined &&
    tile.content.length > 0 &&
    tile.mediaType !== undefined &&
    tile.mediaType.length > 0;
  const hasPath = tile.path !== undefined && tile.path.length > 0;
  const src = isFile
    ? (quickLook ?? undefined)
    : hasThumb
      ? tile.thumbnailDataUrl
      : hasContent
        ? `data:${tile.mediaType};base64,${tile.content}`
        : hasPath
          ? blobUrl(tile.path as string)
          : undefined;

  // The tooltip the whole tile shows. The open press is laid over the tile,
  // so the hover lands on it and never on the thumbnail's glyphs or the
  // caption beneath: the press carries what they would have said. A failed
  // file says why and what a click does, a broken image says so, and every
  // other tile names its value, which holds the full name the caption elides.
  const tileTitle = isFailed
    ? `${tile.value} — attach failed. Click to retry.`
    : src === undefined && !isFile && tile.broken
      ? "Image unavailable"
      : tile.value;
  // The tile's one accessible name, carried by the open press laid over it:
  // the thumbnail's glyphs and the elided caption are hidden from the
  // accessibility tree, so the tile is announced once, with its state.
  const tileName = isFailed
    ? `${caption} — attach failed`
    : src === undefined && !isFile && tile.broken
      ? `${caption} — image unavailable`
      : caption;

  return (
    <div
      data-slot="attachment-preview__cell"
      className="attachment-preview__cell"
    >
      <div
        data-slot="attachment-preview__tile"
        className="attachment-preview__tile"
      >
        <span
          data-slot="attachment-preview__thumb"
          className="attachment-preview__thumb"
          // The preview zooms from this tile, and back to it when it closes on this image.
          data-preview-key={tile.atomId.length > 0 ? tile.atomId : undefined}
          // The frame (border + fill) is gated on this in CSS, so the
          // pre-pixel window shows nothing instead of an empty box.
          data-has-image={src !== undefined || isFile ? "" : undefined}
        >
          {src !== undefined ? (
            <img
              className="attachment-preview__thumb-img"
              src={src}
              alt=""
            />
          ) : isFile ? (
            // A non-image attachment — a zip, an archive, a spreadsheet. It
            // has no pixels by nature, so it gets a glyph and its name rather
            // than the reserved slot an image-with-no-bytes-yet gets. Without
            // this branch the tile would be an invisible gap with no delete
            // affordance.
            <span
              data-slot="attachment-preview__file"
              className="attachment-preview__file"
              // Appearance via an attribute + CSS, never React state ([L06]).
              // A failed tile is the same tile in the caution tone: the file
              // it stands for is named right below it, which is the whole
              // reason this reads better than a banner could.
              data-failed={isFailed ? "" : undefined}
              aria-hidden="true"
            >
              {isFailed ? (
                <AlertTriangle aria-hidden="true" />
              ) : (
                <FileIcon aria-hidden="true" />
              )}
            </span>
          ) : tile.broken ? (
            // Broken image: the atom points at a bytes-store entry with no
            // pixels — a recalled history image whose bytes are gone and whose
            // durable thumbnail was never captured. A broken-image glyph
            // reads as "this image is broken" rather than a blank slot that
            // looks like it's still loading.
            <span
              data-slot="attachment-preview__broken"
              className="attachment-preview__broken"
              aria-hidden="true"
            >
              <ImageOff aria-hidden="true" />
            </span>
          ) : (
            // No pixels yet (the brief pre-bake drop window): a transparent,
            // reserved slot — never a dark box. The fixed-height zone already
            // holds the space, so the image simply pops in when the bake lands.
            <span
              data-slot="attachment-preview__placeholder"
              className="attachment-preview__placeholder"
              aria-hidden="true"
            />
          )}
          {deletable && (src !== undefined || tile.broken || isFile) && (
            // Compose-phase delete. A bare press (no button face of its own)
            // pinned to the thumbnail's own top-right corner, so it
            // stays flush regardless of cell/caption width. It is an [L11]
            // control — the click dispatches `REMOVE_ATTACHMENT` through the
            // chain — and the press's focus refusal keeps focus on the editor.
            // It sits above the tile's open press, so its click never reaches
            // the sheet; `stopPropagation` keeps it out of any strip handler.
            <TugPressable
              data-slot="attachment-preview__delete"
              className="attachment-preview__delete"
              aria-label={`Remove ${tile.value}`}
              onClick={(e) => {
                e.stopPropagation();
                onRemove();
              }}
            >
              <X size={12} strokeWidth={2.5} aria-hidden="true" />
            </TugPressable>
          )}
        </span>
        <span
          data-slot="attachment-preview__caption"
          className="attachment-preview__caption"
          data-type-role={typeByRole ? "literal" : undefined}
          data-type-tone={typeByRole ? "muted" : undefined}
          aria-hidden="true"
        >
          {elideFileName(caption, CAPTION_MAX_CHARS)}
        </span>
        <TugPressable
          ref={focusableRef as (el: HTMLButtonElement | null) => void}
          // The engine drives DOM focus here during the cycle walk (a
          // `tabIndex=-1` element is programmatically focusable); a native `0`
          // when the strip is not authored into a cycle (the transcript).
          tabIndex={registered ? -1 : 0}
          // A pure preview trigger: a click while focus-cycling must not pull
          // card focus to the editor (the pane-focus-controller's activate →
          // apply-focus path), matching the Z2 status cells.
          data-no-activate={registered ? "" : undefined}
          data-slot="attachment-preview__open"
          className="attachment-preview__open"
          onClick={onOpen}
          // The visible caption is elided and hidden; this name is whole.
          aria-label={tileName}
          title={tileTitle}
        />
      </div>
    </div>
  );
}
