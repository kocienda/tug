/**
 * settings-diagnostics-body.tsx — the Diagnostics settings panel.
 *
 * One per-instance switch decides whether this app answers any probe, eval
 * or remote control: the master at the head of the panel, default off
 * (`lib/diagnostics-switch.ts`). Off, tugcast refuses every diagnostic route
 * and every action outside the scripting vocabulary, and the deck installs
 * none of its diagnostic handles.
 *
 * **Turning it on is an acknowledgement.** The switch's press does not write;
 * it asks, in a popover over the master row, saying what other programs can
 * then do, and only a confirmation writes the key. Turning it off writes at
 * once. While it is on, the "Diagnostics on" pill stands at the window's
 * edge in every page (`components/chrome/diagnostics-pill.tsx`), so the state
 * is never out of sight.
 *
 * **Every tool is a captioned row drawn from the manifest** in `tugproto`
 * (`DIAGNOSTIC_TOOLS`), so a new tool is a new entry there and never a
 * change here. A switch row shows the tool's own setting, its default when
 * nothing is written, and is disabled while the master is off. A state row
 * shows what the Mac app reported for this launch, and a button row does one
 * thing now (`lib/diagnostics-host-report.ts`); a button is disabled while
 * the master is off, and a host button until the host offers it.
 *
 * Laws: every stored value, the host's report included, is external state
 * read through `useTugbankValue` ([L02]); the switches
 * dispatch `toggle` through the chain to this panel's responder ([L11] via
 * `useResponderForm`); layout lives in settings-diagnostics-body.css [L06].
 *
 * @module components/tugways/cards/settings-diagnostics-body
 */

import { useCallback, useId, useRef } from "react";

import {
  DIAGNOSTIC_TOOLS,
  DIAGNOSTICS_DOMAIN,
  DIAGNOSTICS_ENABLED_KEY,
  type DiagnosticTool,
} from "@tugproto/diagnostics-tools";

import { TugSettingsGroup, TugSettingsRow, TugSettingsStack } from "../tug-settings-group";
import { TugSwitch } from "../tug-switch";
import { TugLabel } from "../tug-label";
import { TugPushButton } from "../tug-push-button";
import { useResponderForm } from "../use-responder-form";
import { useTugConfirm } from "../use-tug-confirm";
import { useTugbankValue } from "@/lib/use-tugbank-value";
import { readSwitchValue } from "@/lib/diagnostics-switch";
import {
  pressHostButton,
  useDiagnosticsHostButton,
  useDiagnosticsHostState,
} from "@/lib/diagnostics-host-report";
import { dispatchCommand } from "@/command-dispatch";
import { TUG_ACTIONS } from "@/lib/action-vocabulary";
import { putDiagnosticTool, putDiagnosticsEnabled } from "@/settings-api";
import type { TaggedValue } from "@/lib/tugbank-client";
import "./settings-diagnostics-body.css";

/** What the confirmation says before the master is written on. */
export const DIAGNOSTICS_CONFIRM_MESSAGE =
  "While Diagnostics is on, other programs on this Mac can inspect Tug and control it: read what is on screen, run code inside it, and drive it. Turn it off when you are done.";

/** A stored switch, or `undefined` when nothing readable is written. */
function parseSwitch(entry: TaggedValue | undefined): boolean | undefined {
  return readSwitchValue(entry);
}

/** Each tool row's own class, which the panel spaces. */
const ROW_CLASS = "settings-diagnostics-tool";

/** The button a row offers, by tool id. */
const BUTTON_LABELS: Readonly<Record<string, string>> = {
  "capture-frames": "Capture",
  devtools: "Open",
};

/** The buttons this page carries out itself rather than the host. */
const DECK_BUTTONS = new Set(["devtools"]);

/** Press tool `id`'s button. */
function pressButton(id: string): void {
  if (id === "devtools") {
    dispatchCommand(TUG_ACTIONS.SHOW_DEVTOOLS);
    return;
  }
  pressHostButton(id);
}

/** The control and caption of one tool's row. */
function ToolRow(props: { tool: DiagnosticTool; enabled: boolean; senderId: string }) {
  const { tool, enabled, senderId } = props;
  const stored = useTugbankValue<boolean | undefined>(DIAGNOSTICS_DOMAIN, tool.id, parseSwitch, undefined);
  const hostState = useDiagnosticsHostState(tool.id);
  const hostOffers = useDiagnosticsHostButton(tool.id);
  const description = `${tool.caption} Exposes ${tool.exposes}.`;
  const testId = `settings-diagnostics-${tool.id}`;

  if (tool.kind === "switch") {
    return (
      <TugSettingsRow layout="stacked" description={description} className={ROW_CLASS} data-testid={testId}>
        <TugSwitch
          size="sm"
          label={tool.label}
          checked={stored ?? tool.defaultOn}
          disabled={!enabled}
          senderId={senderId}
          data-testid={`${testId}-switch`}
        />
      </TugSettingsRow>
    );
  }

  if (tool.kind === "state") {
    return (
      <TugSettingsRow
        layout="stacked"
        label={tool.label}
        description={description}
        className={ROW_CLASS}
        data-testid={testId}
      >
        <TugLabel size="sm" data-testid={`${testId}-state`}>
          {hostState ?? "Not reported by the Mac app"}
        </TugLabel>
      </TugSettingsRow>
    );
  }

  const offered = DECK_BUTTONS.has(tool.id) || hostOffers;
  return (
    <TugSettingsRow
      layout="stacked"
      label={tool.label}
      description={description}
      className={ROW_CLASS}
      data-testid={testId}
    >
      <div className="settings-diagnostics-button">
        <TugPushButton
          size="xs"
          disabled={!enabled || !offered}
          data-testid={`${testId}-button`}
          onClick={() => pressButton(tool.id)}
        >
          {BUTTON_LABELS[tool.id] ?? "Run"}
        </TugPushButton>
      </div>
    </TugSettingsRow>
  );
}

export function SettingsDiagnosticsBody() {
  const enabled =
    useTugbankValue<boolean | undefined>(DIAGNOSTICS_DOMAIN, DIAGNOSTICS_ENABLED_KEY, parseSwitch, undefined) ===
    true;

  const masterId = useId();
  const toolSenderBase = useId();
  const senderOf = (tool: DiagnosticTool): string => `${toolSenderBase}:${tool.id}`;

  const masterRowRef = useRef<HTMLDivElement | null>(null);
  const { ask, confirmPopover } = useTugConfirm({
    side: "bottom",
    align: "start",
    collisionPadding: 6,
    showArrow: true,
    "data-testid": "settings-diagnostics-confirm",
  });

  // On asks first and writes only on a yes; off writes at once.
  const setMaster = useCallback(
    (on: boolean) => {
      if (!on) {
        putDiagnosticsEnabled(false);
        return;
      }
      const anchor = masterRowRef.current;
      if (anchor === null) return;
      void ask(
        {
          message: DIAGNOSTICS_CONFIRM_MESSAGE,
          confirmLabel: "Turn On",
          confirm: { role: "action" },
        },
        { anchor },
      ).then((yes) => {
        if (yes) putDiagnosticsEnabled(true);
      });
    },
    [ask],
  );

  const toolToggles: Record<string, (on: boolean) => void> = {};
  for (const tool of DIAGNOSTIC_TOOLS) {
    if (tool.kind === "switch") toolToggles[senderOf(tool)] = (on: boolean) => putDiagnosticTool(tool.id, on);
  }

  const { ResponderScope, responderRef } = useResponderForm({
    toggle: {
      [masterId]: setMaster,
      ...toolToggles,
    },
  });

  return (
    <ResponderScope>
      <TugSettingsStack
        legendRoom
        className="settings-diagnostics"
        data-testid="settings-diagnostics"
        data-enabled={enabled ? "" : undefined}
        ref={responderRef as (el: HTMLDivElement | null) => void}
      >
        <TugSettingsGroup label="Diagnostics">
          <TugSettingsRow
            ref={masterRowRef}
            layout="stacked"
            description="Lets other programs on this Mac inspect Tug and control it, through the tools below. While it is off, every probe, eval and remote control is refused."
            data-testid="settings-diagnostics-master"
          >
            <TugSwitch
              size="sm"
              label="Allow diagnostics"
              checked={enabled}
              senderId={masterId}
              data-testid="settings-diagnostics-master-switch"
            />
          </TugSettingsRow>
        </TugSettingsGroup>

        <TugSettingsGroup label="Tools">
          {DIAGNOSTIC_TOOLS.map((tool) => (
            <ToolRow key={tool.id} tool={tool} enabled={enabled} senderId={senderOf(tool)} />
          ))}
        </TugSettingsGroup>
      </TugSettingsStack>
      {confirmPopover}
    </ResponderScope>
  );
}
