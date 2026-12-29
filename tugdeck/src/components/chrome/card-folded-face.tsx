/**
 * card-folded-face.tsx — how a card type supplies a folded face of its own.
 *
 * A folded card shows the top of its own body, clipped, unless its card type
 * draws a face: a small picture of what the card holds, for a card whose body
 * opens on controls or a margin. The card renders {@link CardFoldedFace}
 * anywhere in its own tree, so the face reads the state the card already has,
 * and it is portaled into the slot the card host keeps beside the body.
 *
 * The face is always mounted and is shown by CSS alone, keyed on the settled
 * mark `lib/folded-body.ts` writes on the host ([L06], `card-folded-face.css`).
 * The body stays mounted and laid out under it, so an editor, a list and every
 * scroll position are as they were on the unfold ([L23], [L26]).
 *
 * Across the fold's motion the face rides the moving edge, up over the body on
 * a fold and off it on an unfold (`lib/crossing-band.ts`), so it neither snaps
 * in at the land nor stands over the opening card.
 *
 * The host is `inert` while folded and the face stands inside it, so a face is
 * a picture. It holds no control. A face fills the pane's content box, which
 * must not itself be scrolled: a card that draws one scrolls inside its own
 * root.
 *
 * A card that renders no face, or has none to draw yet, leaves the slot empty
 * and folds to its clipped body. Any child at all replaces the body, so a card
 * with nothing to say renders no face rather than an empty one.
 *
 * @module components/chrome/card-folded-face
 */

import "./card-folded-face.css";

import React, { createContext, useContext } from "react";
import { createPortal } from "react-dom";

import { CROSSING_FACE_ATTR } from "@/lib/crossing-band";

/** The enclosing card host's face slot; `null` before it is on the page, and outside any card. */
export const CardFoldedFaceSlotContext = createContext<HTMLElement | null>(null);

/** The host's slot, rendered ahead of the body so CSS can hide the body by it. */
export function CardFoldedFaceSlot({
  ref,
}: {
  ref: React.Ref<HTMLDivElement>;
}): React.ReactElement {
  return <div ref={ref} className="card-folded-face" data-slot="card-folded-face" {...{ [CROSSING_FACE_ATTR]: "" }} />;
}

/** The card's folded face: `children` fill the band while the card is folded. */
export function CardFoldedFace({
  children,
}: {
  children: React.ReactNode;
}): React.ReactElement | null {
  const slot = useContext(CardFoldedFaceSlotContext);
  return slot === null ? null : createPortal(children, slot);
}
