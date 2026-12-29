/**
 * ConfigureTugRequest — the gate in front of Configure Tug on demand. Mounted
 * once as a deck-root sibling of ConfigureTug (under `TugAlertProvider`); renders
 * nothing. It watches the configure-tug-request nonce ({@link useConfigureTugRequest}) and
 * decides whether the panel may open:
 *
 *   nothing running                 → open the panel
 *   turns in flight → confirm       → interrupt every turn → open the panel
 *                   → cancel        → nothing happens
 *
 * The panel is app-modal and can install, update and log in, so it must not
 * come up over live work. What is running is
 * `liveTurnsStore`'s answer, and what stops it is the deck's own
 * `interruptLiveSessions`, so both reach the sessions that live in their
 * cards' own pages. Log Out… opens the same panel past this gate
 * (`logout-store.ts`): it stops turns only once the user confirms there.
 *
 * @module components/chrome/configure-tug-request
 */

import { useEffect, useRef } from "react";

import { useConfigureTugRequest, openConfigureTugOnDemand } from "@/lib/configure-tug-request-store";
import { getConnection } from "@/lib/connection-singleton";
import { liveTurnsStore } from "@/lib/live-turns-store";
import { useCardDeck } from "@/card-deck-context";
import { useTugConfirm } from "../tugways/use-tug-confirm";

export function ConfigureTugRequest(): null {
  const { seq, group } = useConfigureTugRequest();
  const deck = useCardDeck();
  const { ask } = useTugConfirm();
  const handledRef = useRef(0);

  useEffect(() => {
    if (seq === 0 || seq === handledRef.current) return;
    handledRef.current = seq;

    // Re-probe the Claude Code version pair on the way in. The launch probe
    // could be days old on a long-lived app, and the install row is about to
    // tell the user whether they are current — a stale answer there is worse
    // than a late one. Imperative on a transition, not a component effect
    // ([L02]/[L24]); the answering frame updates the store.
    getConnection()?.sendControlFrame("check_claude_version");

    const { count } = liveTurnsStore.getSnapshot();
    if (count === 0) {
      openConfigureTugOnDemand(group);
      return;
    }

    let cancelled = false;
    void (async () => {
      const plural = count === 1 ? "session is" : "sessions are";
      const confirmed = await ask({
        title: "Stop Work and Open Setup?",
        message: `${count} ${plural} still working. Setup takes over the whole app, so those turns will stop.`,
        confirmLabel: "Stop and Open Setup",
        cancelLabel: "Cancel",
        confirm: { role: "danger" },
      }, "alert");
      if (cancelled || !confirmed) return;
      // Stop the turns as the panel covers them, so nothing is left running
      // behind a modal the user can't see past. The panel does not wait for
      // them to settle: a session that is slow to stop must not strand it.
      void deck.interruptLiveSessions("configure-tug");
      openConfigureTugOnDemand(group);
    })();

    return () => {
      cancelled = true;
    };
  }, [seq, group, ask, deck]);

  return null;
}
