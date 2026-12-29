/**
 * use-claude-logout — running a Claude logout the user has confirmed in
 * Configure Tug.
 *
 * Every turn in flight is stopped first, so none is mid-flight when the login
 * goes and each one's end says it was stopped by the logout. Then the command
 * is sent, whatever became of the stop: a session that will not settle must
 * not keep the user logged in. The section shows the work from the press.
 *
 * `ConfigureTug` holds this, not the section, because a section is unmounted
 * when its group folds and the wait has to end all the same.
 *
 * Laws: [L02] the flight, the failure and what remains are `authStore`'s;
 * [L27] the limit is released with the flight; [L33] the stop and the command
 * each have a horizon.
 *
 * @module components/chrome/use-claude-logout
 */

import { useEffect, useState } from "react";

import { authStore, useAuth } from "@/lib/auth-store";
import { getConnection } from "@/lib/connection-singleton";
import { useGateDeck } from "@/lib/gate-deck";

/**
 * How long after the command is sent to wait for its result (ms). It is a
 * quick local command, so a longer silence is a wire or a CLI that is stuck.
 */
const LOGOUT_TIMEOUT_MS = 30_000;

/** Stop every turn, then send the logout, even when the stop failed. */
export async function stopTurnsThenLogOut(
  stopTurns: () => Promise<unknown>,
  sendLogout: () => void,
): Promise<void> {
  authStore.setLoggingOut(true);
  try {
    await stopTurns();
  } catch {
    // The logout goes ahead; its own result is what the user hears.
  }
  sendLogout();
}

/** `shown` is whether the panel is up: what the last logout came to is said until it closes. */
export function useClaudeLogout(shown: boolean): { run: () => void } {
  const deck = useGateDeck();
  const { loggingOut } = useAuth();
  // The limit is on the command, so it starts when the command goes.
  const [sent, setSent] = useState(false);
  useEffect(() => {
    if (!loggingOut || !sent) return;
    const timer = window.setTimeout(() => authStore.markLogoutTimedOut(), LOGOUT_TIMEOUT_MS);
    return () => window.clearTimeout(timer);
  }, [loggingOut, sent]);
  useEffect(() => {
    if (shown) return;
    authStore.clearLogoutError();
    authStore.clearLogoutRemaining();
  }, [shown]);
  return {
    run: () => {
      if (authStore.getSnapshot().loggingOut) return;
      setSent(false);
      void stopTurnsThenLogOut(
        () => deck.interruptLiveSessions("logout"),
        () => {
          getConnection()?.sendControlFrame("claude_logout");
          setSent(true);
        },
      );
    },
  };
}
