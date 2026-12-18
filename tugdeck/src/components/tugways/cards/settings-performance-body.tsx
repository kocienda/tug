/**
 * settings-performance-body.tsx — the Performance settings panel.
 *
 * App-wide trades between how lightly Tug runs and how immediate it feels.
 * One switch so far: **Keep hidden cards live**. Off, a card nobody can see
 * goes quiet — a page in a parked workspace stops painting 30 s after it was
 * hidden and sleeps after five minutes, unless its session is working — and
 * switching back shows the frame it stopped on until the page catches up,
 * which can read as a flash. On, every hidden card keeps running and painting
 * (memory pressure can still take one), so a switch back shows the live page
 * at once, at the cost of the window server and GPU work those pages do.
 *
 * The switch is stored app-wide in tugbank (`settings-api.ts`,
 * `KEEP_HIDDEN_CARDS_LIVE_KEY`); the shell's kept watcher (`lib/body-kept.ts`)
 * hears the change and tells the host beside its kept set, so it takes effect
 * without a relaunch.
 *
 * Laws: the stored value is external state read through `useTugbankValue`
 * ([L02]); the switch dispatches through the responder chain; layout lives in
 * the shared settings group [L06].
 *
 * @module components/tugways/cards/settings-performance-body
 */

import { useId } from "react";

import { TugSettingsGroup, TugSettingsRow, TugSettingsStack } from "../tug-settings-group";
import { TugSwitch } from "../tug-switch";
import { useResponderForm } from "../use-responder-form";
import { useTugbankValue } from "@/lib/use-tugbank-value";
import {
  KEEP_HIDDEN_CARDS_LIVE_KEY,
  PERFORMANCE_DOMAIN,
  parseKeepHiddenCardsLive,
  putKeepHiddenCardsLive,
} from "@/settings-api";

export function SettingsPerformanceBody() {
  const keepLive = useTugbankValue(
    PERFORMANCE_DOMAIN,
    KEEP_HIDDEN_CARDS_LIVE_KEY,
    parseKeepHiddenCardsLive,
    false,
  );
  const keepLiveId = useId();

  const { ResponderScope, responderRef } = useResponderForm({
    toggle: {
      [keepLiveId]: (on: boolean) => putKeepHiddenCardsLive(on),
    },
  });

  return (
    <ResponderScope>
      <TugSettingsStack
        legendRoom
        className="settings-performance"
        data-testid="settings-performance"
        ref={responderRef as (el: HTMLDivElement | null) => void}
      >
        <TugSettingsGroup label="Hidden Cards">
          <TugSettingsRow
            layout="stacked"
            description="Off, a card you can’t see goes quiet after a short while, and switching back to it shows its last frame until it catches up. On, every hidden card keeps running and painting, so it is live the moment you switch to it; this costs more GPU and battery."
            data-testid="settings-keep-hidden-cards-live-field"
          >
            <TugSwitch
              size="sm"
              label="Keep hidden cards live"
              checked={keepLive}
              senderId={keepLiveId}
              data-testid="settings-keep-hidden-cards-live"
            />
          </TugSettingsRow>
        </TugSettingsGroup>
      </TugSettingsStack>
    </ResponderScope>
  );
}
