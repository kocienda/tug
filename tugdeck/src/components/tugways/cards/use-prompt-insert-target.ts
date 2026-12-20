/**
 * `useSessionPromptInsertTarget` — the Session card's {@link PromptInsertTarget},
 * built where the deck and the card id are in scope.
 *
 * The adapter itself is pure (`sessionPromptInsertTarget`); what needs React
 * is `raise`, which activates the annotation's own card. Read from context
 * rather than props: every surface that shows annotations already renders
 * inside a card host, and threading the deck down through a cell tree would be
 * ceremony. Read optionally, because a gallery fixture mounts these surfaces
 * outside a deck and an entity menu is not the thing that should refuse to
 * exist there.
 *
 * Returns `undefined` for a surface with no live session, which is how the
 * menu knows not to offer `Insert into Prompt` at all rather than to offer it
 * dead.
 *
 * @module components/tugways/cards/use-prompt-insert-target
 */

import { useContext, useMemo } from "react";

import { CardDeckContext } from "@/card-deck-context";
import { useCardId } from "@/components/tugways/use-card-state-preservation";
import type { CodeSessionStore } from "@/lib/code-session-store";
import { cardSessionBindingStore } from "@/lib/card-session-binding-store";
import {
  sessionPromptInsertTarget,
  type PromptInsertTarget,
} from "@/components/tugways/prompt-insert-target";

export function useSessionPromptInsertTarget(
  codeSessionStore: CodeSessionStore,
): PromptInsertTarget;
export function useSessionPromptInsertTarget(
  codeSessionStore?: CodeSessionStore,
): PromptInsertTarget | undefined;
export function useSessionPromptInsertTarget(
  codeSessionStore?: CodeSessionStore,
): PromptInsertTarget | undefined {
  const deck = useContext(CardDeckContext);
  const cardId = useCardId();
  return useMemo(() => {
    if (codeSessionStore === undefined) return undefined;
    return {
      ...sessionPromptInsertTarget(codeSessionStore, () => {
        if (cardId !== null && deck !== null) deck.activateCard(cardId);
      }),
      // The card's binding, read per call, since it lands after the target
      // is built and moves when the card changes project.
      projectDir: () =>
        cardId === null ? null : (cardSessionBindingStore.getBinding(cardId)?.projectDir ?? null),
    };
  }, [codeSessionStore, cardId, deck]);
}
