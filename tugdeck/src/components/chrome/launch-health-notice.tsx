/**
 * LaunchHealthNotice — tells the user, once, that this launch came up without
 * some of its startup steps. Mounted once as a deck-root sibling of
 * ConfigureTugRequest (under the alert provider); renders nothing.
 *
 * tugcast runs each startup step it can serve without under `boot::guard`, so
 * a panic in one costs that step rather than the launch (issue #178). The
 * steps it skipped are read from tugcast ({@link useLaunchHealth}) and shown
 * in the app's own alert, with a way to the log that says why.
 *
 * "OK" is the confirm, the default at the bottom right, and "Show Log" sits
 * beside it as the cancel. Escape and Cmd-. resolve an alert as its cancel,
 * so they too show the log.
 *
 * @module components/chrome/launch-health-notice
 */

import { useEffect } from "react";
import { TriangleAlert } from "lucide-react";

import { claimLaunchNotice, launchNoticeMessage, useLaunchHealth } from "@/lib/launch-health-store";
import { openPathInOS } from "@/lib/os-open";
import { useTugConfirm } from "../tugways/use-tug-confirm";

export function LaunchHealthNotice(): null {
  const health = useLaunchHealth();
  const { ask } = useTugConfirm();

  useEffect(() => {
    if (health === null || health.skipped.length === 0 || !claimLaunchNotice()) return;
    void (async () => {
      const ok = await ask({
        title: "Tug Started Without Some of Its Parts",
        message: launchNoticeMessage(health.skipped),
        confirmLabel: "OK",
        cancelLabel: "Show Log",
        icon: <TriangleAlert />,
      }, "alert");
      if (!ok) openPathInOS(health.logDir, "folder");
    })();
  }, [health, ask]);

  return null;
}
