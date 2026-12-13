/**
 * TugAlertSheet — a pane-modal alert with TugAlert's look.
 *
 * `TugAlert` (Radix `AlertDialog`) is app-modal: it portals to the canvas
 * overlay and installs a document-global focus trap. Inside a pane that trap
 * would leak across panes (the cross-pane modality hazard the sheet machinery
 * was hardened against). Rather than re-implement pane-modality on
 * `AlertDialog`, `TugAlertSheet` composes the *proven* pane-modal substrate —
 * `TugSheet` (pane-frame portal + pane scrim + `inert`, no global trap [D15])
 * — and renders `TugAlert`'s exact visual (the shared `.tug-alert-*` layout
 * classes, whose tokens are defined globally on `body`).
 *
 * Presented through any card's `showSheet` host with `showHeader: false` so the
 * alert owns the whole panel (icon left, title + message right, actions
 * bottom-right — the classic HIG layout).
 *
 * Two forms:
 *
 * - **Confirm** ({@link presentAlertSheet}, {@link presentAlertSheetWithCheckbox}):
 *   a confirm button, an optional Cancel and an optional checkbox. The
 *   confirm button is the sheet's default (Enter); Escape dismisses
 *   (resolves `false`).
 * - **Choices** ({@link presentAlertSheetChoice}): an ordered row of choices,
 *   at most one of them drawn alone at the leading edge, aligned to the text
 *   column, with the rest grouped at the trailing edge. The array is the Tab
 *   order; the arrow ring walks the drawing. Resolves the chosen id, or
 *   `null` on Escape / ⌘.
 *
 * Laws: [L11] the buttons are controls whose press closes the sheet with a
 * decision; [L19] component authoring guide; [L20] each composed
 * TugPushButton keeps its own tokens.
 *
 * @module components/tugways/tug-alert-sheet
 */

import "./tug-alert.css";

import React from "react";
import { Info } from "lucide-react";

import { TugPushButton } from "@/components/tugways/tug-push-button";
import type { TugAlertChoice } from "@/components/tugways/tug-alert";
import type { ShowSheetOptions } from "@/components/tugways/tug-sheet";
import type { TugConfirmOptions } from "@/components/tugways/use-tug-confirm";
import { MODAL_REST_LINE } from "./tug-modal-rest-line";
import { useSeedKeyView } from "@/components/tugways/use-focusable";
import { useSpatialOrder } from "@/components/tugways/use-spatial-order";
import type { SpatialOrder } from "@/components/tugways/spatial-order";
import { TugCheckbox } from "@/components/tugways/tug-checkbox";
import { useResponderForm } from "@/components/tugways/use-responder-form";

/**
 * The confirmation options, with the title required. Defaults here: the
 * icon is an info glyph (`null` omits it), the confirm is an `action` "OK",
 * and `cancelLabel` is `null` (a single-button alert). `signal` closes the
 * sheet this presenter opened, and the promise resolves as a dismissal.
 */
export type AlertSheetOptions = TugConfirmOptions & {
  title: string;
  /**
   * A checkbox under the message, unchecked at open, or `null` for none. It
   * qualifies the confirm rather than adding a choice, so the buttons stay
   * simple actions. Read through {@link presentAlertSheetWithCheckbox}.
   * @default null
   */
  checkboxLabel?: string | null;
};

/** One button in the alert sheet's choice form. */
export interface TugAlertSheetChoice extends TugAlertChoice {
  /** Drawn alone at the leading edge, aligned to the text column. At most one. */
  placement?: "leading";
}

export interface AlertSheetChoiceOptions {
  title: string;
  message?: React.ReactNode;
  /** @default an Info glyph; null for none. */
  icon?: React.ReactNode | null;
  /** In Tab order. */
  choices: TugAlertSheetChoice[];
  /** Test ids are `${testIdPrefix}-${choice.id}`. @default "alert-choice" */
  testIdPrefix?: string;
  /** The root's data-slot. @default "tug-alert-sheet" */
  slot?: string;
  /**
   * How the sheet is shown. Replaces the default whole when given.
   * @default { size: "sm", presentation: "rise", bottomAnchorSelector: MODAL_REST_LINE }
   * (what `presentAlertSheet` passes)
   */
  sheet?: Pick<ShowSheetOptions, "size" | "presentation" | "bottomAnchorSelector">;
}

type TugAlertSheetConfirmProps = Omit<AlertSheetOptions, "signal"> & {
  /** Called with the checkbox's state; `false` when there is none. */
  onConfirm: (checked: boolean) => void;
  onCancel: () => void;
};

interface TugAlertSheetChoiceProps
  extends Omit<AlertSheetChoiceOptions, "sheet"> {
  /** Called with the pressed choice's id. */
  onChoose: (id: string) => void;
}

export type TugAlertSheetViewProps = TugAlertSheetConfirmProps | TugAlertSheetChoiceProps;

/**
 * The alert's body, rendered inside a `TugSheet` panel. Reuses the
 * `.tug-alert-*` layout classes so it is visually identical to `TugAlert`.
 * Props carrying `choices` draw the choice form; the rest draw the confirm
 * form.
 */
export function TugAlertSheetView(props: TugAlertSheetViewProps): React.ReactElement {
  return "choices" in props ? (
    <AlertSheetChoiceForm {...props} />
  ) : (
    <AlertSheetConfirmForm {...props} />
  );
}

/** The icon + title + message block both forms share. */
function AlertSheetBody({
  title,
  message,
  iconNode,
  children,
}: {
  title: string;
  message?: React.ReactNode;
  iconNode: React.ReactNode | null;
  children?: React.ReactNode;
}): React.ReactElement {
  const hasMessage = message !== undefined && message !== null && message !== "";
  return (
    <div
      className="tug-alert-body"
      data-scale="alert"
      data-has-message={hasMessage ? "true" : undefined}
    >
      {iconNode !== null ? (
        <div className="tug-alert-icon" aria-hidden="true">
          {iconNode}
        </div>
      ) : null}
      <div className="tug-alert-text">
        <h2 className="tug-alert-title">{title}</h2>
        {hasMessage ? <p className="tug-alert-message">{message}</p> : null}
        {children}
      </div>
    </div>
  );
}

function AlertSheetConfirmForm({
  title,
  message,
  icon,
  confirmLabel = "OK",
  confirm,
  cancelLabel = null,
  checkboxLabel = null,
  onConfirm,
  onCancel,
}: TugAlertSheetConfirmProps): React.ReactElement {
  const confirmButtonRole = confirm?.role ?? "action";
  const iconNode =
    icon === undefined ? <Info aria-hidden="true" /> : icon;
  // Author the actions into the sheet's trapped focus mode: Tab walks Cancel →
  // confirm, with the confirm button seeded as the live default so it opens
  // filled+ring (an action confirm promotes its `primary` tint to the role
  // fill). Danger keeps Return safe by seeding Cancel when present — same
  // rule as TugAlert — so Return can't fire a destructive confirm; the
  // danger fill stays on the confirm as role signaling. Single-button
  // alerts seed the lone confirm.
  const focusGroup = React.useId();
  // The checkbox, when there is one, is the first Tab stop: it sits above
  // the actions, in the text column.
  const CHECKBOX_ORDER = 0;
  const CANCEL_ORDER = 1;
  const CONFIRM_ORDER = 2;
  const seedOrder =
    confirmButtonRole === "danger" && cancelLabel !== null ? CANCEL_ORDER : CONFIRM_ORDER;
  useSeedKeyView(`${focusGroup}:${seedOrder}`);
  // The checkbox reports through the chain ([L11]); the form scope catches
  // its toggle and keeps the state the confirm reads.
  const [checked, setChecked] = React.useState(false);
  const checkboxId = React.useId();
  const { ResponderScope, responderRef } = useResponderForm({
    toggle: { [checkboxId]: setChecked },
  });
  return (
    <ResponderScope>
    <div className="tug-alert-sheet" ref={responderRef as React.Ref<HTMLDivElement>}>
      <AlertSheetBody title={title} message={message} iconNode={iconNode}>
        {checkboxLabel !== null ? (
          <div className="tug-alert-checkbox">
            <TugCheckbox
              size="sm"
              checked={checked}
              senderId={checkboxId}
              label={checkboxLabel}
              data-testid="alert-checkbox"
              focusGroup={focusGroup}
              focusOrder={CHECKBOX_ORDER}
            />
          </div>
        ) : null}
      </AlertSheetBody>
      <div className="tug-alert-actions">
        {cancelLabel !== null ? (
          <TugPushButton
            size="sm"
            emphasis="outlined"
            role="action"
            onClick={onCancel}
            data-testid="alert-cancel"
            focusGroup={focusGroup}
            focusOrder={CANCEL_ORDER}
          >
            {cancelLabel}
          </TugPushButton>
        ) : null}
        <TugPushButton
          size="sm"
          emphasis={confirmButtonRole === "action" ? "primary" : "filled"}
          role={confirmButtonRole}
          onClick={() => onConfirm(checked)}
          data-testid="alert-confirm"
          focusGroup={focusGroup}
          focusOrder={CONFIRM_ORDER}
        >
          {confirmLabel}
        </TugPushButton>
      </div>
    </div>
    </ResponderScope>
  );
}

/**
 * The index of the choice that rests as Return's default: the choice flagged
 * `isDefault` (else the first), except that a destructive default hands
 * Return to the leading choice when there is one, so Enter can't fire it.
 */
export function alertSheetDefaultIndex(choices: readonly TugAlertSheetChoice[]): number {
  const flagged = choices.findIndex((c) => c.isDefault);
  const nominal = flagged === -1 ? 0 : flagged;
  const leading = choices.findIndex((c) => c.placement === "leading");
  return choices[nominal]?.role === "danger" && leading !== -1 ? leading : nominal;
}

function AlertSheetChoiceForm({
  title,
  message,
  icon,
  choices,
  testIdPrefix = "alert-choice",
  slot = "tug-alert-sheet",
  onChoose,
}: TugAlertSheetChoiceProps): React.ReactElement {
  const iconNode =
    icon === undefined ? <Info aria-hidden="true" /> : icon;
  const focusGroup = React.useId();
  const defaultIndex = alertSheetDefaultIndex(choices);
  useSeedKeyView(`${focusGroup}:${defaultIndex}`);

  const leadingIndex = choices.findIndex((c) => c.placement === "leading");
  // Arrow-plane ring over the row in VISUAL order (the leading choice, then
  // the trailing group) so Left/Right and Up/Down walk the choices as drawn,
  // while Tab keeps the array's order. This view renders inside the sheet's
  // FocusModeScope, so the ring binds to the sheet's trapped focus mode. [L03]
  const spatialOrder = React.useMemo<SpatialOrder>(() => {
    const visual = [
      ...(leadingIndex !== -1 ? [leadingIndex] : []),
      ...choices.map((_, i) => i).filter((i) => i !== leadingIndex),
    ];
    const nodes = visual.map((i) => `${focusGroup}:${i}`);
    return {
      rings: [
        { axis: "horizontal", nodes, closed: true },
        { axis: "vertical", nodes, closed: true },
      ],
    };
  }, [focusGroup, choices, leadingIndex]);
  useSpatialOrder(spatialOrder);

  const renderChoice = (choice: TugAlertSheetChoice, index: number) => {
    const role = choice.role ?? "action";
    const emphasis =
      choice.emphasis ??
      (index === defaultIndex
        ? choice.role && choice.role !== "action"
          ? "filled"
          : "primary"
        : "outlined");
    return (
      <TugPushButton
        size="sm"
        key={choice.id}
        emphasis={emphasis}
        role={role}
        onClick={() => onChoose(choice.id)}
        data-testid={`${testIdPrefix}-${choice.id}`}
        focusGroup={focusGroup}
        focusOrder={index}
      >
        {choice.label}
      </TugPushButton>
    );
  };

  const trailing = choices
    .map((choice, index) => ({ choice, index }))
    .filter(({ index }) => index !== leadingIndex);

  return (
    <div className="tug-alert-sheet" data-slot={slot}>
      <AlertSheetBody title={title} message={message} iconNode={iconNode} />
      {leadingIndex !== -1 ? (
        <div
          className="tug-alert-actions"
          data-has-leading="true"
          data-has-icon={iconNode !== null ? "true" : undefined}
        >
          <div>{renderChoice(choices[leadingIndex], leadingIndex)}</div>
          <div className="tug-alert-actions-trailing">
            {trailing.map(({ choice, index }) => renderChoice(choice, index))}
          </div>
        </div>
      ) : (
        <div className="tug-alert-actions">
          {trailing.map(({ choice, index }) => renderChoice(choice, index))}
        </div>
      )}
    </div>
  );
}

/**
 * Ties a sheet a presenter opened to an `AbortSignal`: the sheet's `close`,
 * captured when its content renders, is what an abort calls, so a taken-back
 * question closes its own sheet and resolves as a dismissal. The listener is
 * dropped once the sheet settles, whichever way.
 *
 * An abort can arrive after the sheet is asked for and before its content
 * renders, when there is no `close` to call yet. The abort is not spent on
 * nothing: the content's first render finds the signal aborted and closes the
 * sheet then, one task later, so the close never runs inside a render.
 */
export function withdrawOnAbort(signal: AbortSignal | undefined): {
  bind: (close: (result?: string) => void) => void;
  settle: <T>(shown: Promise<T>) => Promise<T>;
} {
  let close: ((result?: string) => void) | null = null;
  let withdrawn = false;
  const withdraw = (): void => {
    if (withdrawn || close === null) return;
    withdrawn = true;
    close();
  };
  const onAbort = (): void => withdraw();
  signal?.addEventListener("abort", onAbort, { once: true });
  return {
    bind: (c) => {
      close = c;
      if (signal?.aborted === true && !withdrawn) setTimeout(withdraw, 0);
    },
    settle: (shown) => shown.finally(() => signal?.removeEventListener("abort", onAbort)),
  };
}

/**
 * Present a pane-modal alert through a card's `showSheet` host. Resolves
 * `true` if confirmed, `false` if cancelled or dismissed (Escape / Cmd+.).
 *
 * The sheet opens at `sm` width with `showHeader: false` so the alert layout owns
 * the panel. The confirm path closes with `"ok"`; everything else resolves
 * `false`.
 *
 * It rests on the host card's modal rest line and settles up onto it like
 * every other modal surface there (`tuglaws/modal-rest-line.md`) — the
 * pane-modal twin of what `TugAlert` does for the app-modal case. A host with
 * no view slot (a text card, an image card) matches nothing and keeps the
 * default top anchor, which is the right answer there.
 */
export function presentAlertSheet(
  showSheet: (options: ShowSheetOptions) => Promise<string | undefined>,
  options: AlertSheetOptions,
): Promise<boolean> {
  const { signal, ...shown } = options;
  if (signal?.aborted) return Promise.resolve(false);
  const withdraw = withdrawOnAbort(signal);
  return withdraw
    .settle(
      showSheet({
        title: shown.title,
        size: "sm",
        showHeader: false,
        presentation: "rise",
        bottomAnchorSelector: MODAL_REST_LINE,
        content: (close) => {
          withdraw.bind(close);
          return (
            <TugAlertSheetView
              {...shown}
              onConfirm={() => close("ok")}
              onCancel={() => close()}
            />
          );
        },
      }),
    )
    .then((result) => result === "ok");
}

/**
 * Present a pane-modal alert with a checkbox under its message, and resolve
 * `{ checked }` when confirmed, or `null` when cancelled or dismissed.
 * Presented as {@link presentAlertSheet} is, at `md` width so a long
 * checkbox label sits on one line.
 */
export function presentAlertSheetWithCheckbox(
  showSheet: (options: ShowSheetOptions) => Promise<string | undefined>,
  options: AlertSheetOptions & { checkboxLabel: string },
): Promise<{ checked: boolean } | null> {
  const { signal, ...shown } = options;
  if (signal?.aborted) return Promise.resolve(null);
  const withdraw = withdrawOnAbort(signal);
  return withdraw
    .settle(
      showSheet({
        title: shown.title,
        size: "md",
        showHeader: false,
        presentation: "rise",
        bottomAnchorSelector: MODAL_REST_LINE,
        content: (close) => {
          withdraw.bind(close);
          return (
            <TugAlertSheetView
              {...shown}
              onConfirm={(checked) => close(checked ? "checked" : "unchecked")}
              onCancel={() => close()}
            />
          );
        },
      }),
    )
    .then((result) =>
    result === "checked" || result === "unchecked" ? { checked: result === "checked" } : null,
  );
}

/**
 * Present a pane-modal alert with a row of choices, and resolve the pressed
 * choice's id, or `null` when dismissed (Escape / ⌘.).
 *
 * Shown as {@link presentAlertSheet} is unless `options.sheet` is given,
 * which replaces the placement whole: a host that wants the default top
 * anchor passes `{ size }` and nothing else.
 */
export function presentAlertSheetChoice(
  showSheet: (options: ShowSheetOptions) => Promise<string | undefined>,
  options: AlertSheetChoiceOptions,
): Promise<string | null> {
  const { sheet, ...view } = options;
  const placement = sheet ?? {
    size: "sm",
    presentation: "rise",
    bottomAnchorSelector: MODAL_REST_LINE,
  };
  return showSheet({
    title: options.title,
    showHeader: false,
    ...placement,
    content: (close) => (
      <TugAlertSheetView {...view} onChoose={(id) => close(id)} />
    ),
  }).then((result) => result ?? null);
}
