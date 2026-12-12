/**
 * `usePromptOffers` — make the prompt offers in one markdown block live.
 *
 * A `tugprompt` fence is drawn by the markdown enhance pass, which knows
 * nothing of the card it is in, so the frame it builds can only be copied.
 * This hook is the card's half: handed to the block as part of its
 * `onAnnotated`, it adopts the frames after every pass, enables Use here,
 * Run and Edit first once the turn that wrote the prompt has finished, and
 * on a press puts the prompt where the control says.
 *
 * Use here puts the prompt in this card's own composer, unsent, through the
 * card's own prompt insert target, as a drop on the composer does: an empty
 * composer takes it as it is, and a draft in progress keeps its text and
 * gets the prompt on a line of its own. It is the prompt for this session
 * to take next, such as the one to send after a compaction.
 *
 * Run and Edit first go through the shell's `run-command-in-new-session`, the one
 * door that opens a card for a first turn: the card is placed by the deck's
 * opening rule from this card, flashed, and spawned in the fence's project,
 * or this card's when the fence names none. Run sends the prompt as the new
 * session's first turn; Edit first leaves it in the new card's composer,
 * unsent. The prompt rides the new card's opening command, which its own
 * services send or seed once the session can submit, so nothing waits on
 * the composer being born.
 *
 * Outside a card (the share page) there is no card to open beside, so the
 * hook adopts nothing and the offer stays a block that can be copied.
 *
 * Laws:
 *  - [L06] the controls' presence and enablement are DOM, written on every
 *    pass, never React state.
 *  - [L03] the sync on the turn settling runs in a layout effect.
 *  - [L07] the click reads the card and the turn's state through a ref.
 *  - [L27] the click listener hands back a release, called when the block
 *    unmounts or moves to another container.
 *
 * @module components/tugways/cards/use-prompt-offers
 */

import React from "react";

import { dispatchCommand } from "@/command-dispatch";
import { TUG_ACTIONS } from "@/components/tugways/action-vocabulary";
import { useCardId } from "@/components/tugways/use-card-state-preservation";
import { useSessionPromptInsertTarget } from "@/components/tugways/cards/use-prompt-insert-target";
import type { CodeSessionStore } from "@/lib/code-session-store";
import { promptOfferFrames, promptOfferPress, syncPromptOfferFrame } from "@/lib/markdown/enhance-prompt-offer";

/**
 * `promptsFinal` is whether the message the block renders has finished
 * streaming; until it has, the prompt may still change, so the controls
 * stay off. `session` is the card's own session, whose composer Use here
 * writes into.
 *
 * Returns the callback to hand `TugMarkdownBlock` as (part of) `onAnnotated`.
 */
export function usePromptOffers(promptsFinal: boolean, session: CodeSessionStore): (container: HTMLElement) => void {
  const cardId = useCardId();
  const insertTarget = useSessionPromptInsertTarget(session);
  const live = React.useRef({ cardId, promptsFinal, insertTarget });
  live.current = { cardId, promptsFinal, insertTarget };

  const listening = React.useRef<{ container: HTMLElement; release: () => void } | null>(null);

  const sync = React.useCallback((): void => {
    const container = listening.current?.container;
    if (container === undefined || live.current.cardId === null) return;
    for (const frame of promptOfferFrames(container)) {
      syncPromptOfferFrame(frame, live.current.promptsFinal);
    }
  }, []);

  const onAnnotated = React.useCallback(
    (container: HTMLElement): void => {
      if (listening.current?.container !== container) {
        listening.current?.release();
        const onClick = (event: MouseEvent): void => {
          const origin = live.current.cardId;
          if (origin === null) return;
          const press = promptOfferPress(event.target, container);
          if (press === null) return;
          event.preventDefault();
          if (press.action === "here") {
            live.current.insertTarget.raise();
            live.current.insertTarget.insertText(press.prompt, [], null);
            return;
          }
          dispatchCommand(TUG_ACTIONS.RUN_COMMAND_IN_NEW_SESSION, {
            prompt: press.prompt,
            originCardId: origin,
            ...(press.project !== null ? { projectDir: press.project } : {}),
            ...(press.action === "edit" ? { seed: true } : {}),
          });
        };
        container.addEventListener("click", onClick);
        listening.current = {
          container,
          release: () => container.removeEventListener("click", onClick),
        };
      }
      sync();
    },
    [sync],
  );

  // The message settling is what enables the controls, and no store says so.
  React.useLayoutEffect(() => {
    sync();
  }, [cardId, promptsFinal, sync]);

  React.useLayoutEffect(
    () => () => {
      listening.current?.release();
      listening.current = null;
    },
    [],
  );

  return onAnnotated;
}
