/**
 * `SessionErrorBlock` — inline chrome for an `error` event in the
 * transcript flow.
 *
 * The wire `error` event carries `{ message: string, recoverable:
 * boolean }`. Two readings, two affordances:
 *
 *  - **`recoverable: true`** — a `caution`-toned alert + a Retry
 *    button. The user can re-issue the failed action without
 *    leaving the conversation.
 *  - **`recoverable: false`** — a `danger`-toned alert + a
 *    Copy-error button. The error is final; the user copies the
 *    message text to escalate (paste into a bug, share with a
 *    teammate).
 *
 * Composition (Table T03 / [#bk-conformance]):
 *  - **Inline transcript flow** — a `TugInlineAlert` that sits in the
 *    transcript stream where the error landed. The enclosing
 *    transcript provides position.
 *  - **Tone-driven** — the alert's `tone` warms its border and its
 *    accent bar and icon; the icon and action label match.
 *
 * `onRetry` is the optional consumer callback for the recoverable
 * Retry path. When omitted, the Retry button is not rendered — the
 * recoverable banner becomes a status-only banner. The Copy button
 * has no consumer callback; it writes to the system clipboard via
 * `navigator.clipboard.writeText`.
 *
 * Laws:
 *  - [L06] no React state for appearance — the Copy "Copied!"
 *    confirmation flips a `data-copied` attribute and rotates back
 *    via CSS / a short setTimeout.
 *  - [L19] this docstring; the look is the composed alert's, so the
 *    block has no stylesheet of its own.
 *  - [L20] composes `TugInlineAlert` and `TugPushButton`, which keep
 *    their own tokens.
 *
 * @module components/tugways/chrome/session-error-block
 */

import React from "react";
import { AlertCircle, AlertTriangle, Copy, RotateCw } from "lucide-react";

import { TugInlineAlert } from "@/components/tugways/tug-inline-alert";
import { TugPushButton } from "@/components/tugways/tug-push-button";

/**
 * `RenderInput` for the `error` kind, mirrored here as the props
 * shape so the dispatch can route to the component without an
 * adapter.
 */
export interface SessionErrorBlockInputProps {
  kind: "error";
  message: string;
  recoverable: boolean;
}

export interface SessionErrorBlockProps {
  input: SessionErrorBlockInputProps;
  /**
   * Optional Retry callback. Only consulted when
   * `input.recoverable === true`. When omitted on a recoverable
   * error, the banner renders without a Retry button (status-only).
   */
  onRetry?: () => void;
}

/**
 * Briefly-visible label after Copy succeeds. Pure constant — exported
 * for tests.
 */
export const COPIED_FLASH_MS = 1200;

export const SessionErrorBlock: React.FC<SessionErrorBlockProps> = ({
  input,
  onRetry,
}) => {
  const tone = input.recoverable ? "caution" : "danger";
  const [copied, setCopied] = React.useState(false);

  const onCopy = React.useCallback(() => {
    void navigator.clipboard.writeText(input.message);
    setCopied(true);
    const timer = window.setTimeout(() => setCopied(false), COPIED_FLASH_MS);
    return () => window.clearTimeout(timer);
  }, [input.message]);

  // A recoverable error offers Retry when the caller can retry; a final
  // one offers Copy, so the user can carry the message elsewhere.
  let action: React.ReactNode = undefined;
  if (input.recoverable && onRetry !== undefined) {
    action = (
      <TugPushButton
        subtype="icon-text"
        emphasis="outlined"
        size="xs"
        icon={<RotateCw aria-hidden="true" />}
        onClick={onRetry}
        data-slot="session-error-block-retry"
      >
        Retry
      </TugPushButton>
    );
  } else if (!input.recoverable) {
    action = (
      <TugPushButton
        subtype="icon-text"
        emphasis="outlined"
        size="xs"
        icon={<Copy aria-hidden="true" />}
        onClick={onCopy}
        data-copied={copied ? "true" : undefined}
        data-slot="session-error-block-copy"
      >
        {copied ? "Copied" : "Copy error"}
      </TugPushButton>
    );
  }

  return (
    <TugInlineAlert
      className="session-error-block"
      tone={tone}
      accent
      live={input.recoverable ? "status" : "alert"}
      icon={input.recoverable ? <AlertCircle /> : <AlertTriangle />}
      title={input.recoverable ? "Something went wrong" : "The session hit an error"}
      message={input.message}
      trailing={action}
    />
  );
};
