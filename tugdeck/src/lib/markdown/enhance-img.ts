/**
 * `enhanceImg` — DOM-walks a markdown block container after its
 * `innerHTML` is set, finds every `<img>` produced by
 * pulldown-cmark / DOMPurify, and applies the project's
 * inline-image affordances:
 *
 *  1. `loading="lazy"` (browser-native lazy-load — defers the fetch
 *     until the image scrolls near the viewport).
 *  2. `decoding="async"` so decode doesn't block paint.
 *  3. `cursor: zoom-in` + a click handler that opens a portal-mounted
 *     fullscreen overlay (a thin imperative twin of the `ImageBlock`
 *     React component's overlay — it can't host React inside the
 *     imperative-DOM markdown pipeline, but the affordance is
 *     identical and dismisses on Escape / backdrop click).
 *
 * Why this lives outside `parseMarkdownToSanitizedBlocks`:
 *  - The click handler must be a live element with an event listener,
 *    not a string spliced into HTML.
 *  - `TugMarkdownBlock` calls this right after it assigns `innerHTML`,
 *    so every rendered image is enhanced the same way.
 *
 * A paragraph of the block's own that holds only images is a **figure**: it
 * is marked `data-tugx-figure` and carries the width its images ask for, once
 * they have loaded, which is what lets a host with width to spare give it
 * room past the prose (`tugx-md.css`). An image among words is not one, and
 * neither is an image in a list or a quote, which keeps its parent's width.
 *
 * Idempotent: an `<img>` already marked with
 * `data-tugx-img-enhanced="true"` is skipped on re-walks.
 *
 * No listener cleanup is needed — when a parent block element is
 * replaced (the same `el.innerHTML = ...` write, or the windowing
 * engine's prune step), the images and their listeners are detached
 * and garbage-collected together.
 *
 * Laws: [L06] appearance via DOM, not React state. The overlay's
 *       open/closed visual flows through `display:flex` / removal of
 *       the overlay element from the deck root, not via a render.
 *
 * @module lib/markdown/enhance-img
 */

import { isCancelChordEvent } from "@/lib/keymap-source";
import { deckRootElement } from "@/lib/page-zoom-store";
import { buildPressable } from "@/lib/pressable-dom";

import { buildIcon, type IconChild } from "./enhance-block-chrome";

/** Lucide `X`. */
const CLOSE_ICON: ReadonlyArray<IconChild> = [
  { tag: "path", attrs: { d: "M18 6 6 18" } },
  { tag: "path", attrs: { d: "m6 6 12 12" } },
];

const ENHANCED_ATTR = "data-tugx-img-enhanced";

/** On a top-level paragraph that holds only images. */
export const IMAGE_FIGURE_ATTR = "data-tugx-figure";

/** The width, a CSS length, the images of such a paragraph ask for. */
const IMAGE_FIGURE_WIDTH_PROPERTY = "--tugx-image-figure-w";

/**
 * The width the widest of `lines` asks for, each the widths of the images
 * that stand on it, with a space between neighbours. An image not loaded
 * yet has a width of zero and asks for nothing.
 */
export function imageFigureWidth(lines: ReadonlyArray<readonly number[]>): string {
  const each = lines.map((widths) => {
    const shown = widths.filter((w) => w > 0);
    return `${shown.reduce((sum, w) => sum + w, 0)}px + ${Math.max(0, shown.length - 1)}ch`;
  });
  return each.length === 0 ? "0px" : `max(${each.join(", ")})`;
}

/** The images of `paragraph` by the line they stand on, or null when it holds anything but images. */
function imagesAlone(paragraph: Element): HTMLImageElement[][] | null {
  const lines: HTMLImageElement[][] = [[]];
  for (const node of Array.from(paragraph.childNodes)) {
    if (node.nodeName === "BR") {
      lines.push([]);
      continue;
    }
    // An image that is a link is still an image.
    const inner = node.nodeName === "A" && node.childNodes.length === 1 ? node.firstChild : node;
    if (inner?.nodeName === "IMG") lines[lines.length - 1].push(inner as HTMLImageElement);
    else if (node.nodeName !== "#text" || (node.textContent ?? "").trim() !== "") return null;
  }
  return lines.some((line) => line.length > 0) ? lines : null;
}

/** What one image asks for: the width its markup names, else its own. */
function askedWidth(img: HTMLImageElement): number {
  const named = /^\s*(\d+(?:\.\d+)?)(?:px)?\s*$/.exec(img.getAttribute("width") ?? "");
  return named !== null ? Number(named[1]) : img.naturalWidth;
}

/** About a space between two images on one line, in px. */
const IMAGE_SPACE_PX = 9;

/** The px `paragraph`'s images ask for, as its {@link IMAGE_FIGURE_WIDTH_PROPERTY} says it to the stylesheet. */
export function imageFigureNaturalWidth(paragraph: Element): number {
  const widths = (imagesAlone(paragraph) ?? []).map((line) => {
    const shown = line.map(askedWidth).filter((w) => w > 0);
    return shown.reduce((sum, w) => sum + w, 0) + Math.max(0, shown.length - 1) * IMAGE_SPACE_PX;
  });
  return Math.max(0, ...widths);
}

function markImageFigures(container: HTMLElement): void {
  for (const paragraph of container.querySelectorAll<HTMLElement>(":scope > p")) {
    if (paragraph.querySelector("img") === null) continue;
    const lines = imagesAlone(paragraph);
    if (lines === null) continue;
    const tell = (): void => {
      paragraph.style.setProperty(
        IMAGE_FIGURE_WIDTH_PROPERTY,
        imageFigureWidth(lines.map((line) => line.map(askedWidth))),
      );
    };
    paragraph.setAttribute(IMAGE_FIGURE_ATTR, "");
    tell();
    for (const img of lines.flat()) img.addEventListener("load", tell);
  }
}

/**
 * Walk every `<img>` in `container` and apply the inline-image
 * affordances described in the module docstring. Skips images that
 * have already been enhanced.
 */
export function enhanceImg(container: HTMLElement): void {
  markImageFigures(container);
  const images = container.querySelectorAll<HTMLImageElement>(
    `img:not([${ENHANCED_ATTR}])`,
  );
  for (const img of images) {
    img.setAttribute(ENHANCED_ATTR, "true");
    // Browser-native lazy-load + async decode. Already-set attributes
    // are honored (e.g. an `<img loading="eager">` written by a host
    // that wants eager loading stays eager).
    if (!img.hasAttribute("loading")) {
      img.setAttribute("loading", "lazy");
    }
    if (!img.hasAttribute("decoding")) {
      img.setAttribute("decoding", "async");
    }
    img.classList.add("tugx-md-img");
    img.addEventListener("click", openImgOverlay);
  }
}

/**
 * Click handler — opens a portal-style fullscreen overlay built
 * imperatively under `document.body`. The overlay:
 *  - paints a high-contrast scrim so the image foregrounds against
 *    the page,
 *  - dismisses on Escape / backdrop click / close-button click,
 *  - removes itself from the DOM on dismiss (no leaked nodes).
 *
 * Exported for tests.
 */
export function openImgOverlay(event: Event): void {
  const target = event.currentTarget;
  if (!(target instanceof HTMLImageElement)) return;
  const src = target.currentSrc !== "" ? target.currentSrc : target.src;
  const alt = target.alt;
  buildOverlay(src, alt);
}

function buildOverlay(src: string, alt: string): void {
  const overlay = document.createElement("div");
  overlay.className = "tugx-md-img-overlay";
  overlay.setAttribute("role", "dialog");
  overlay.setAttribute("aria-modal", "true");
  overlay.setAttribute(
    "aria-label",
    alt.length > 0 ? alt : "Image preview",
  );

  const close = (): void => {
    overlay.remove();
    document.removeEventListener("keydown", onKey);
  };

  const onKey = (e: KeyboardEvent): void => {
    if (e.key === "Escape" || isCancelChordEvent(e)) close();
  };

  overlay.addEventListener("click", (e) => {
    if (e.target === overlay) close();
  });
  document.addEventListener("keydown", onKey);

  const button = buildPressable({ className: "tugx-md-img-overlay-close" });
  button.setAttribute("aria-label", "Close image preview");
  button.appendChild(buildIcon(CLOSE_ICON, "tugx-md-img-overlay-close-icon", "default"));
  button.addEventListener("click", close);

  const img = document.createElement("img");
  img.src = src;
  img.alt = alt;
  img.className = "tugx-md-img-overlay-img";

  overlay.appendChild(button);
  overlay.appendChild(img);
  // Inside the deck root, so it scales with View › Zoom and its `fixed`
  // inset covers the deck's box rather than the bare window.
  deckRootElement().appendChild(overlay);
}
