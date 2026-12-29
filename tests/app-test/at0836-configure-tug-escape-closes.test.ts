/**
 * at0836-configure-tug-escape-closes — Escape closes a Configure Tug the user
 * opened, the way it closes every other dialog (issue #173).
 *
 * Opened from Tug ▸ Configure Tug… on a set-up machine the panel is the user's
 * to close: it shows Done, and Escape is the same act. The keyboard's Escape
 * reaches the overlay page as the `cancelDialog` command, dispatched at
 * capture, which the panel answers as a chain responder; before it did, the
 * overlay forwarded the command to the shell and the panel stayed up.
 *
 * It closes a panel the user has already clicked in, too. A click makes the
 * panel's form the first responder, and an Escape the form does not answer has
 * to reach the panel's own Cancel from there.
 *
 * Gating: `describe.skipIf(!SHOULD_RUN)`. Needs a logged-in machine.
 *
 * @covers tugdeck/src/components/chrome/configure-tug.tsx
 */

import { describe, test } from "bun:test";

import { inPanel, openGroup, openPanel, PANEL_GONE, panelReads } from "./configure-tug-fixture";

const SHOULD_RUN = process.env.TUGAPP_APP_TEST === "1";
const TEST_TIMEOUT_MS = 60_000;

describe.skipIf(!SHOULD_RUN)("AT0836: Escape closes a Configure Tug the user opened", () => {
  test(
    "a native Escape takes the panel down and frees the app",
    async () => {
      await inPanel("at0836-configure-tug-escape-closes", {}, async (app, overlay) => {
        await panelReads(overlay, { leave: { label: "Done", disabled: false } }, "the panel is the user's to close");
        await app.nativeKey("Escape");
        const freed = `${PANEL_GONE} && document.body.style.pointerEvents !== "none"`;
        await overlay.waitForCondition<boolean>(freed, { timeoutMs: 3_000 });

        await openPanel(app, overlay);
        await openGroup(overlay, "projects");
        await app.nativeKey("Escape");
        await overlay.waitForCondition<boolean>(freed, { timeoutMs: 3_000 });
      });
    },
    TEST_TIMEOUT_MS,
  );
});
