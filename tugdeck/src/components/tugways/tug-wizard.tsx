/**
 * TugWizard — an app-modal checklist: `TugModalPanel` at the wide width, the
 * alert header, an optional leading node, a list of `TugStepRow`s, an optional
 * fold of further ones, and a footer row.
 *
 * The setup wizards (Configure Tug, Update Tug) draw on it. Each step is a row
 * with a status dot, a label, a description line or a body control, a trailing
 * slot on the trailing edge (the step's call to action, or
 * {@link TugWizardStepCheck} on a settled step), and an optional edge strip
 * along the plinth's bottom (a download's bar). The wizard owns the list's
 * layout and the settled check's look; the caller owns what each step says
 * and does, and every policy of the panel underneath — how it cancels, where
 * focus lands, how it leaves — is passed straight through.
 *
 * A `fold` is steps the checklist can do without: a heading at the end of the
 * list that opens to rows of its own. It scrolls with the list, and opening it
 * brings its rows into view, since the list may already be scrolled full. It
 * opens the way `TugFoldHeader` does, and its owner holds whether it is open.
 *
 * Laws: [L06] appearance via CSS and DOM,
 *       [L19] component authoring guide (`data-slot`, `cn`, the rest spread),
 *       [L20] token sovereignty (composes the panel's and the row's own classes)
 *
 * @see ./tug-modal-panel.tsx
 * @see ./tug-step-row.tsx
 */

import "./tug-wizard.css";

import React from "react";
import { CircleCheck } from "lucide-react";
import { TugModalPanel, type TugModalPanelHandle, type TugModalPanelProps } from "./tug-modal-panel";
import { TugFoldHeader } from "./tug-fold-header";
import { TugStepRow, type TugStepRowState } from "./tug-step-row";
import { cn } from "@/lib/utils";

/** One row of the wizard's checklist. */
export interface TugWizardStep {
  /** The row's identity, written to `data-step-key`. */
  id: string;
  state: TugStepRowState;
  label: string;
  /** The row's secondary line (TugStepRow's `detail`). */
  description?: React.ReactNode;
  /** A control in the description's slot. */
  body?: React.ReactNode;
  /** The step's call to action, or `<TugWizardStepCheck />` on a settled step. */
  trailing?: React.ReactNode;
  /** A strip along the plinth's bottom (a progress bar). */
  edge?: React.ReactNode;
  /** The surface's own class on the row (a test hook). */
  className?: string;
}

/** Further steps under a heading, at the end of the checklist. */
export interface TugWizardFold {
  label: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The fold's rows, drawn while it is open. */
  steps: readonly TugWizardStep[];
}

/** TugWizard props. */
export interface TugWizardProps
  extends Omit<TugModalPanelProps, "width" | "message" | "messageAs" | "children"> {
  /** The checklist, top to bottom. */
  steps: readonly TugWizardStep[];
  /** Steps the checklist can do without, after the others. */
  fold?: TugWizardFold;
  /** Above the list (Update's release notes). */
  leading?: React.ReactNode;
  /** The surface's own class on the `<ol>` (a test hook). */
  stepsClassName?: string;
}

function stepRow(step: TugWizardStep): React.ReactElement {
  return (
    <TugStepRow
      key={step.id}
      className={cn("tug-wizard-step", step.className)}
      stepKey={step.id}
      state={step.state}
      label={step.label}
      detail={step.description}
      body={step.body}
      trailing={step.trailing}
      edge={step.edge}
    />
  );
}

function WizardFold({ fold }: { fold: TugWizardFold }): React.ReactElement {
  const { open } = fold;
  const stepsId = React.useId();
  const itemRef = React.useRef<HTMLLIElement>(null);
  React.useLayoutEffect(() => {
    if (open) itemRef.current?.scrollIntoView({ block: "nearest" });
  }, [open]);
  return (
    <li ref={itemRef} className="tug-wizard-fold">
      <TugFoldHeader
        className="tug-wizard-fold-header"
        chevronSize="sm"
        open={open}
        controls={stepsId}
        onOpenChange={fold.onOpenChange}
      >
        <span>{fold.label}</span>
      </TugFoldHeader>
      <ol id={stepsId} className="tug-wizard-fold-steps" hidden={!open}>
        {open ? fold.steps.map(stepRow) : null}
      </ol>
    </li>
  );
}

export const TugWizard = React.forwardRef<TugModalPanelHandle, TugWizardProps>(
  function TugWizard({ steps, fold, leading, stepsClassName, className, ...rest }, ref) {
    return (
      <TugModalPanel
        ref={ref}
        width="wide"
        className={cn("tug-wizard", className)}
        data-slot="tug-wizard"
        {...rest}
      >
        {leading}
        <ol className={cn("tug-wizard-steps", stepsClassName)}>
          {steps.map(stepRow)}
          {fold !== undefined ? <WizardFold fold={fold} /> : null}
        </ol>
      </TugModalPanel>
    );
  },
);

/** The green check that takes a settled step's trailing slot. */
export function TugWizardStepCheck({
  className,
  ...rest
}: Omit<React.SVGProps<SVGSVGElement>, "ref">): React.ReactElement {
  return (
    <CircleCheck
      className={cn("tug-wizard-step-check", className)}
      size={28}
      {...rest}
      aria-hidden="true"
    />
  );
}
