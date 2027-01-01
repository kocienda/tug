/**
 * SessionUsageLimitNotice — the transcript's row for a turn Claude Code
 * refused at a usage limit.
 *
 * Claude Code answers a refused turn with a synthetic assistant message
 * ("You've hit your session limit · resets 9:10pm (America/Los_Angeles)")
 * carrying `error: "rate_limit"`. Drawn as prose it reads like a reply; this
 * draws it as what it is — a stop — with a bold title naming the window and
 * a line saying when it resets. tugcode tags the block (`api_error`, on its
 * minting `content_block_start`) on both the live and the resume path, so a
 * reopened session draws the same row.
 *
 * When the tag carries no reset time, the message line is Claude Code's own
 * text, read from the streaming store like any assistant prose.
 *
 * A Codex session refused at its ChatGPT plan's limit is tagged
 * `usageLimitExceeded` by tugcode and draws the same stop, titled for the
 * plan, with Codex's text and the Manage usage link in place of a reset time
 * the plan does not report ([B23], [F32]). One refused at a spend limit on an
 * API key, its project or its organization draws it too, titled for the spend
 * limit and linked to the API's usage page.
 *
 * Beneath it stands the auto-resume offer ([B10]) when the scheduler's entry
 * for the session is this refusal's — the notice whose message the refusal
 * was. An arc's entry is drawn on its stop receipt instead, so in an arc
 * session this notice stays passive.
 *
 * Laws: [L02] store via `useSyncExternalStore`, [L06] appearance via CSS.
 */

import { Hourglass } from "lucide-react";
import "./session-usage-limit-notice.css";

import React from "react";

import type { AssistantApiError } from "@tugproto/outbound";
import type { PropertyStore } from "@/lib/property-store";
import { TugInlineAlert } from "@/components/tugways/tug-inline-alert";
import { useSyncExternalStore } from "@/lib/gesture-scope";
import { usageLimitResetLine, usageLimitTitle } from "@/lib/rate-limit";
import type { AutoResumeEntry } from "@/lib/auto-resume-store";
import { AutoResumeOffer } from "./auto-resume-offer";
import { OpenaiUsageLink } from "@/components/chrome/chatgpt-plan";
import { API_SPEND_LIMIT_TITLE, CHATGPT_PLAN_LIMIT_TITLE } from "@/components/chrome/configure-tug-copy";
import type { OpenaiAccount } from "@/lib/openai-auth-store";

/** tugcode's tags for a Codex turn refused at a limit, and the account each limit is on. */
const CODEX_LIMIT_ACCOUNTS: ReadonlyMap<string, OpenaiAccount> = new Map([
  ["usageLimitExceeded", "plan"],
  ["apiKeySpendLimitExceeded", "key"],
  ["projectSpendLimitExceeded", "key"],
  ["organizationSpendLimitExceeded", "key"],
]);

/** The OpenAI account a refused Codex turn met the limit of; `null` for any other error. */
export function codexLimitAccount(error: string | undefined): OpenaiAccount | null {
  return error === undefined ? null : (CODEX_LIMIT_ACCOUNTS.get(error) ?? null);
}

/** The `api_error` tags drawn as a usage-limit stop: Claude's and Codex's. */
export function isUsageLimitError(error: string | undefined): boolean {
  return error === "rate_limit" || codexLimitAccount(error) !== null;
}

/**
 * Whether an auto-resume entry is this notice's: a plain session's entry,
 * anchored on the refused message, whose key is `<msg_id>-b<index>`. Pure and
 * exported for the deck's tests.
 */
export function noticeOwnsAutoResume(entry: AutoResumeEntry, messageKey: string): boolean {
  return entry.kind === "turn" && entry.anchor.length > 0 && messageKey.startsWith(`${entry.anchor}-b`);
}

export interface SessionUsageLimitNoticeProps {
  apiError: AssistantApiError;
  streamingStore: PropertyStore;
  streamingPath: string;
  /** The refused message's key, which the auto-resume entry is anchored on. */
  messageKey: string;
}

export const SessionUsageLimitNotice: React.FC<SessionUsageLimitNoticeProps> = ({
  apiError,
  streamingStore,
  streamingPath,
  messageKey,
}) => {
  const subscribe = React.useCallback(
    (onStoreChange: () => void) =>
      streamingStore.observe(streamingPath, onStoreChange),
    [streamingStore, streamingPath],
  );
  const claudeText = useSyncExternalStore(subscribe, () => {
    const value = streamingStore.get(streamingPath);
    return typeof value === "string" ? value : "";
  });
  const info = apiError.rate_limit_info;
  const resetLine = usageLimitResetLine(info?.resetsAt, Date.now());
  const limitAccount = codexLimitAccount(apiError.error);
  const matches = React.useCallback(
    (entry: AutoResumeEntry) => noticeOwnsAutoResume(entry, messageKey),
    [messageKey],
  );
  return (
    <>
      <TugInlineAlert
        className="session-usage-limit-notice"
        title={
          limitAccount === null
            ? usageLimitTitle(info?.rateLimitType)
            : limitAccount === "key"
              ? API_SPEND_LIMIT_TITLE
              : CHATGPT_PLAN_LIMIT_TITLE
        }
        message={
          limitAccount !== null ? (
            <span className="session-usage-limit-plan">
              {claudeText.length > 0 ? <span>{claudeText}</span> : null}
              <OpenaiUsageLink account={limitAccount} testId="session-usage-limit-manage-usage" />
            </span>
          ) : (
            resetLine ?? (claudeText.length > 0 ? claudeText : undefined)
          )
        }
        icon={<Hourglass />}
        tone="caution"
        accent
        typeByRole
      />
      <AutoResumeOffer matches={matches} />
    </>
  );
};
