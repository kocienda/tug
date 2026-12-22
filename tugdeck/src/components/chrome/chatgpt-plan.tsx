/**
 * chatgpt-plan — which OpenAI account a session is on: OpenAI's required
 * surfaces for the ChatGPT plan ([B23]), the "Using ChatGPT plan" line with
 * its "Manage usage" link, the link alone, and the one-time notice a first
 * sign-in owes; and the same line and link for a session on an API key.
 *
 * Every string is `configure-tug-copy.ts`'s, so the wording OpenAI's
 * guidelines fix is pinned by one unit test rather than spread across the
 * surfaces that show it. Tug shows no plan meter anywhere: the plan's limits
 * are not readable under Tug's token ([F32]).
 *
 * Laws: [L02] the notice reads {@link openaiAuthStore}, and the line the
 * session's metadata store, through `useSyncExternalStore`; [L19] `.tsx`/`.css` pair with `data-slot`s;
 * [L20] composes `TugPushButton` and `TugPopover`, restyling neither.
 *
 * @module components/chrome/chatgpt-plan
 */

import "./chatgpt-plan.css";

import React, { type ReactElement, type ReactNode } from "react";

import { useSyncExternalStore } from "@/lib/gesture-scope";
import { openaiAuthStore, useOpenaiAuth, type OpenaiAccount } from "@/lib/openai-auth-store";
import { openUrlInOS } from "@/lib/os-open";
import type { ReadableMetadataStore } from "@/lib/session-metadata-store";
import { TugPushButton } from "../tugways/tug-push-button";
import { TugPopover, TugPopoverAnchor, TugPopoverContent } from "../tugways/tug-popover";
import {
  OPENAI_ACCOUNT_LABEL,
  OPENAI_FIRST_SIGN_IN_NOTICE,
  OPENAI_USAGE_LINK,
} from "./configure-tug-copy";

/** The link to an account's usage page at OpenAI, opened in the browser. */
export function OpenaiUsageLink({
  account,
  testId,
}: {
  account: OpenaiAccount;
  testId?: string;
}): ReactElement {
  const { label, url } = OPENAI_USAGE_LINK[account];
  return (
    <TugPushButton
      size="sm"
      emphasis="ghost"
      role="action"
      labelCase="plain"
      neverDefaultButton
      className="chatgpt-manage-usage"
      data-slot="chatgpt-manage-usage"
      data-href={url}
      data-testid={testId ?? "chatgpt-manage-usage"}
      onClick={() => openUrlInOS(url)}
    >
      {label}
    </TugPushButton>
  );
}

/**
 * The account a session is on beside its usage link, as one line; nothing for
 * a session on no OpenAI account. It reads the session live, so a change of
 * account shows while the line is up.
 */
export function OpenaiAccountLine({
  sessionMetadataStore,
}: {
  sessionMetadataStore: ReadableMetadataStore;
}): ReactElement | null {
  const { account } = useSyncExternalStore(
    sessionMetadataStore.subscribe,
    sessionMetadataStore.getSnapshot,
  );
  if (account === null) return null;
  return (
    <div
      className="chatgpt-plan-line"
      data-slot="chatgpt-plan-line"
      data-testid="chatgpt-plan-line"
      data-account={account}
    >
      <span className="chatgpt-plan-line-label">{OPENAI_ACCOUNT_LABEL[account]}</span>
      <OpenaiUsageLink account={account} />
    </div>
  );
}

/**
 * OpenAI's one-time notice, anchored on `children` (the sign-in row's
 * account line). It opens when the sign-in this page started was the first
 * on this machine, and closes for good on OK, Escape or a press outside.
 */
export function OpenaiFirstSignInNotice({ children }: { children: ReactNode }): ReactElement {
  const { firstSignInNotice } = useOpenaiAuth();
  const dismiss = (): void => openaiAuthStore.dismissFirstSignInNotice();
  return (
    <TugPopover
      open={firstSignInNotice}
      onOpenChange={(next) => {
        if (!next) dismiss();
      }}
    >
      <TugPopoverAnchor>
        <span className="chatgpt-notice-anchor">{children}</span>
      </TugPopoverAnchor>
      <TugPopoverContent side="bottom" align="start" sideOffset={8} showArrow>
        <div className="chatgpt-notice" data-slot="chatgpt-notice" data-testid="chatgpt-first-sign-in-notice">
          <p className="chatgpt-notice-title">{OPENAI_FIRST_SIGN_IN_NOTICE.title}</p>
          {OPENAI_FIRST_SIGN_IN_NOTICE.paragraphs.map((paragraph) => (
            <p key={paragraph}>{paragraph}</p>
          ))}
          <div className="chatgpt-notice-actions">
            <OpenaiUsageLink account="plan" testId="chatgpt-notice-manage-usage" />
            <TugPushButton size="sm" emphasis="primary" role="action" onClick={dismiss}>
              {OPENAI_FIRST_SIGN_IN_NOTICE.ok}
            </TugPushButton>
          </div>
        </div>
      </TugPopoverContent>
    </TugPopover>
  );
}
