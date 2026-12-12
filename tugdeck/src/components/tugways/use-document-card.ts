/**
 * use-document-card.ts — the scaffold every document card shares.
 *
 * A document card (a commit, a diff, a file, a help page, a text document)
 * shows one target, and wires the same four things around it:
 *
 *  1. **Seed and preservation.** The target arrives through the card's saved
 *     state — its initial content on open, its bag on a Maker ▸ Reload or a
 *     cross-mount — and is saved back the same way. A restored value is
 *     coerced, because a bag is untyped and may be from an older build; a
 *     value that does not coerce leaves the card unseeded.
 *  2. **Open-card registration.** While mounted, the card answers "what are you
 *     showing?" and "show this instead" to its kind's open-card registry, which
 *     is how an open request reuses a card already showing the target. A ref
 *     keeps the target live without re-registering on every change ([L07]).
 *  3. **Chrome teardown.** The title and masthead the card publishes go away
 *     with the card, and only then ([L27]), through `useCardChromeTeardown`.
 *
 * What the card publishes as its title and masthead stays in the card: it is
 * derived from what the card has loaded, not from the target alone.
 *
 * **Effect order.** Every effect here is a layout effect, declared in the order
 * the cards declared them by hand: the preservation registration, the open-card
 * registration, then the teardown. The teardown's mount body is empty, so a
 * card's own masthead publish declared after this hook runs, on mount, exactly
 * where it ran before; and on unmount the unregister still precedes the clear.
 * Call the hook where the card's target state used to be declared.
 */

import { useLayoutEffect, useRef, useState } from "react";

import { useCardChromeTeardown } from "@/components/tugways/use-card-chrome-teardown";
import { useCardStatePreservation } from "@/components/tugways/use-card-state-preservation";

/** What a document card's open-card registry is handed for one card. */
export interface DocumentCardHandle<T> {
  /** The target this card shows now, or null before it is seeded. */
  get(): T | null;
  /** Re-point this card at another target. */
  set(next: T): void;
}

/** How one kind of document card seeds, saves and registers its target. */
export interface DocumentCardKind<T> {
  /** Coerce a restored bag into a target; null leaves the card unseeded. */
  coerce: (state: unknown) => T | null;
  /** The bag to save for a seeded target. Defaults to the target itself. */
  save?: (target: T) => unknown;
  /** Enter this card into the kind's open-card registry. */
  register: (cardId: string, handle: DocumentCardHandle<T>) => void;
  /** Take this card out of the kind's open-card registry. */
  unregister: (cardId: string) => void;
}

export function useDocumentCard<T>(
  cardId: string,
  kind: DocumentCardKind<T>,
): [T | null, (next: T) => void] {
  const [target, setTarget] = useState<T | null>(null);
  const kindRef = useRef(kind);
  kindRef.current = kind;

  useCardStatePreservation<unknown>({
    onSave: () => {
      if (target === null) return undefined;
      const save = kindRef.current.save;
      return save === undefined ? target : save(target);
    },
    onRestore: (state) => {
      const restored = kindRef.current.coerce(state);
      if (restored !== null) setTarget(restored);
    },
  });

  const targetRef = useRef(target);
  targetRef.current = target;
  useLayoutEffect(() => {
    const { register, unregister } = kindRef.current;
    register(cardId, {
      get: () => targetRef.current,
      set: (next) => setTarget(next),
    });
    return () => unregister(cardId);
  }, [cardId]);

  useCardChromeTeardown(cardId, "title");

  return [target, setTarget];
}
