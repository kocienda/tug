/**
 * What the app-modal wizards ask of the deck, and nothing more.
 *
 * The setup wizard (`configure-tug.tsx`) and the update wizard
 * (`update-tug.tsx`) are mounted in the overlay page wherever the host keeps
 * one ([B07]), and in the shell only where it does not. Neither reads the
 * arrangement: the setup wizard counts the deck's work cards and opens the
 * first session, the update wizard ends the turns in flight, and the naming
 * modal answers the workspace-name question the shell asked. So they read
 * the deck through this narrow seam instead of `useCardDeck()`, and each page
 * supplies it from what it holds — the shell from its own deck, the overlay
 * from `deck.cards` and the shell's verbs.
 *
 * @module lib/gate-deck
 */

import { createContext, useContext } from "react";
import { useSyncExternalStore } from "./gesture-scope";
import type { InterruptReason } from "./code-session-store/types";
import type { SettingsSectionId } from "./settings-sections-pref";

export interface GateDeck {
  /** How many cards the deck holds that are not rails: whether the deck already holds work. */
  readonly workCards: { subscribe(listener: () => void): () => void; getSnapshot(): number };
  /** Open a Session card, spawned in `projectDir`, or presenting its picker when `projectDir` is empty. */
  openFirstSession(projectDir: string): void;
  /** End every turn in flight, for `reason`; resolves once the deck has answered, or given up asking. */
  interruptLiveSessions(reason?: InterruptReason | null): Promise<unknown>;
  /** Answer the naming modal's question `seq` with a name, or `null` to cancel (`workspace-name-request.ts`). */
  answerWorkspaceName(seq: number, name: string | null): void;
  /** Open or raise the Settings card on `section`, in whichever page holds it. */
  revealSettings(section: SettingsSectionId): void;
}

export const GateDeckContext = createContext<GateDeck | null>(null);

/** The page's gate deck. Mounted wherever a wizard is. */
export function useGateDeck(): GateDeck {
  const deck = useContext(GateDeckContext);
  if (deck === null) throw new Error("useGateDeck must be used within a GateDeckContext");
  return deck;
}

/** The deck's work-card count, read in React ([L02]). */
export function useWorkCardCount(): number {
  const deck = useGateDeck();
  return useSyncExternalStore(deck.workCards.subscribe, deck.workCards.getSnapshot);
}
