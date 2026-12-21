/**
 * SessionEngineRetryOffer — the offer to send a turn again after the
 * engine's sign-in was renewed, drawn at the transcript's live edge beneath
 * the turn that failed.
 *
 * tugcast restarts a Codex child whose token was refused and pushes the
 * offer; this draws it while {@link engineRetryOfferStore} holds one for the
 * card's session. Send Again resubmits the failed turn's prompt through the
 * store's ordinary `send`, which clears the offer as every submission does.
 *
 * Laws: [L02] the store through `useSyncExternalStore`.
 */

import React, { useCallback } from "react";
import { KeyRound } from "lucide-react";

import { TugInlineAlert } from "@/components/tugways/tug-inline-alert";
import { TugPushButton } from "@/components/tugways/tug-push-button";
import type { CodeSessionStore } from "@/lib/code-session-store";
import { engineRetryOfferStore, failedTurnPrompt } from "@/lib/code-session-store/retry-offer";
import { useSyncExternalStore } from "@/lib/gesture-scope";

export const ENGINE_RETRY_OFFER_TITLE = "Your ChatGPT sign-in was renewed";
export const ENGINE_RETRY_OFFER_MESSAGE = "Send the turn again?";

export function SessionEngineRetryOffer({
  codeSessionStore,
}: {
  codeSessionStore: CodeSessionStore;
}): React.ReactElement | null {
  const session = codeSessionStore.tugSessionId;
  const offered = useSyncExternalStore(
    engineRetryOfferStore.subscribe,
    () => engineRetryOfferStore.has(session),
    () => false,
  );
  const sendAgain = useCallback(() => {
    const prompt = failedTurnPrompt(codeSessionStore.getSnapshot().transcript);
    if (prompt !== null) codeSessionStore.send(prompt.text, prompt.atoms);
    engineRetryOfferStore.clear(session);
  }, [codeSessionStore, session]);
  if (!offered) return null;
  return (
    <TugInlineAlert
      className="session-engine-retry-offer"
      title={ENGINE_RETRY_OFFER_TITLE}
      message={ENGINE_RETRY_OFFER_MESSAGE}
      icon={<KeyRound />}
      tone="caution"
      live="status"
      trailing={
        <TugPushButton
          emphasis="primary"
          role="action"
          size="xs"
          onClick={sendAgain}
          data-testid="engine-retry-send-again"
        >
          Send Again
        </TugPushButton>
      }
    />
  );
}
