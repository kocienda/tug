/**
 * chatgpt-plan — OpenAI's required surfaces for a session on a ChatGPT plan
 * ([B23]): the "Using ChatGPT plan" line with its "Manage usage" link, the
 * link alone, and the one-time notice a first sign-in owes.
 *
 * Every string is `configure-tug-copy.ts`'s, so the wording OpenAI's
 * guidelines fix is pinned by one unit test rather than spread across the
 * surfaces that show it. Tug shows no plan meter anywhere: the plan's limits
 * are not readable under Tug's token ([F32]).
 *
 * Laws: [L02] the notice reads {@link openaiAuthStore} through
 * `useSyncExternalStore`; [L19] `.tsx`/`.css` pair with `data-slot`s;
 * [L20] composes `TugPushButton` and `TugPopover`, restyling neither.
 *
 * @module components/chrome/chatgpt-plan
 */

import "./chatgpt-plan.css";

import React, { type ReactElement, type ReactNode } from "react";

import { openaiAuthStore, useOpenaiAuth } from "@/lib/openai-auth-store";
import { openUrlInOS } from "@/lib/os-open";
import { TugPushButton } from "../tugways/tug-push-button";
import { TugPopover, TugPopoverAnchor, TugPopoverContent } from "../tugways/tug-popover";
import {
  CHATGPT_PLAN_LABEL,
  MANAGE_USAGE_LABEL,
  MANAGE_USAGE_URL,
  OPENAI_FIRST_SIGN_IN_NOTICE,
} from "./configure-tug-copy";

/** The "Manage usage" link: opens ChatGPT's usage page in the browser. */
export function ManageUsageLink({ testId }: { testId?: string }): ReactElement {
  return (
    <TugPushButton
      size="sm"
      emphasis="ghost"
      role="action"
      labelCase="plain"
      neverDefaultButton
      className="chatgpt-manage-usage"
      data-slot="chatgpt-manage-usage"
      data-href={MANAGE_USAGE_URL}
      data-testid={testId ?? "chatgpt-manage-usage"}
      onClick={() => openUrlInOS(MANAGE_USAGE_URL)}
    >
      {MANAGE_USAGE_LABEL}
    </TugPushButton>
  );
}

/** "Using ChatGPT plan" beside its Manage usage link, as one line. */
export function ChatgptPlanLine(): ReactElement {
  return (
    <div className="chatgpt-plan-line" data-slot="chatgpt-plan-line" data-testid="chatgpt-plan-line">
      <span className="chatgpt-plan-line-label">{CHATGPT_PLAN_LABEL}</span>
      <ManageUsageLink />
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
            <ManageUsageLink testId="chatgpt-notice-manage-usage" />
            <TugPushButton size="sm" emphasis="primary" role="action" onClick={dismiss}>
              {OPENAI_FIRST_SIGN_IN_NOTICE.ok}
            </TugPushButton>
          </div>
        </div>
      </TugPopoverContent>
    </TugPopover>
  );
}
