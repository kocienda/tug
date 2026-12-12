/**
 * CloseRefusedBanner — the banner a refused close stands on a card's pane.
 *
 * Two pages draw it: the shell's placeholder for a card whose page did not
 * answer its close (`card-host.tsx`), and the card's own page when the shell
 * never took the × (`body-chrome-frame.tsx`), which is when the shell could
 * not have drawn it. Both draw this one component, so a refused close has one
 * label, one register and one message table ([L31]). The refusal is read
 * through `useSyncExternalStore` ([L02]).
 *
 * The message's fallback key is `"silent"`, the store's own default reason;
 * it is read only while the banner is closed, so it never shows.
 */

import React from "react";
import { CircleAlert } from "lucide-react";
import { useSyncExternalStore } from "@/lib/gesture-scope";
import { TugPanePortalContext } from "./tug-pane";
import { TugPaneBanner } from "@/components/tugways/tug-pane-banner";
import { TugPushButton } from "@/components/tugways/tug-push-button";
import { CardIdContext } from "@/lib/card-id-context";
import { CLOSE_REFUSAL_LABEL, CLOSE_REFUSAL_MESSAGES, closeRefusalStore } from "@/lib/close-refusal-store";

export interface CloseRefusedBannerProps {
  /** The card whose refused close the banner reports. */
  cardId: string;
  /** The pane root the banner portals into. */
  rootEl: HTMLDivElement | null;
  /** Whether the card is the active one in its pane; an inactive card's banner stays closed. */
  active?: boolean;
}

export function CloseRefusedBanner({ cardId, rootEl, active = true }: CloseRefusedBannerProps): React.ReactElement {
  const refused = useSyncExternalStore(closeRefusalStore.subscribe, () => closeRefusalStore.reasonOf(cardId));
  return (
    <TugPanePortalContext value={rootEl}>
      <CardIdContext value={cardId}>
        <TugPaneBanner
          open={refused !== null && active}
          kind="status"
          tone="caution"
          icon={<CircleAlert />}
          label={CLOSE_REFUSAL_LABEL}
          message={CLOSE_REFUSAL_MESSAGES[refused ?? "silent"]}
          footer={
            <TugPushButton emphasis="outlined" onClick={() => closeRefusalStore.clear(cardId)}>
              Dismiss
            </TugPushButton>
          }
        />
      </CardIdContext>
    </TugPanePortalContext>
  );
}
