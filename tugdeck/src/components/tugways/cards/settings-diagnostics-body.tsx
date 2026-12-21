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
 * it asks, in an alert sheet on the Settings card saying what other programs
 * can then do, and only a confirmation writes the key. Turning it off writes
 * at once. While it is on, the "Diagnostics on" pill stands at the window's
 * top edge in every page (`components/chrome/diagnostics-pill.tsx`) until the
 * user hides it, and Tug ▸ Diagnostics On… stands in the app menu, so the
 * state is never out of reach.
 *
 * **Every tool is a row drawn from the manifest** in `tugproto`
 * (`DIAGNOSTIC_TOOLS`), so a new tool is a new entry there and never a
 * change here. The switch and state tools sit in Tools, under an All tools
 * switch that turns every switch tool on or off at once and reads on only
 * while all of them are. A switch row shows the tool's own setting, its
 * default when nothing is written, and is disabled while the master is off. A
 * state row shows what the Mac app reported for this launch. The button tools
 * sit apart in Commands, each a button with its title beside it, since they
 * do one thing now rather than hold a setting
 * (`lib/diagnostics-host-report.ts`); a button is disabled while the master
 * is off, and a host button until the host offers it. Every row carries an
 * info mark whose tooltip gives the tool's fuller account.
 *
 * Laws: every stored value, the host's report included, is external state
 * read through `useTugbankValue` or `useSyncExternalStore` ([L02]); the
 * switches dispatch `toggle` through the chain to this panel's responder
 * ([L11] via `useResponderForm`); layout lives in
 * settings-diagnostics-body.css [L06].
 *
 * @module components/tugways/cards/settings-diagnostics-body
 */

import { useCallback, useId } from "react";
import { Info } from "lucide-react";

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
import { TugTooltip } from "../tug-tooltip";
import { useTugSheet } from "../tug-sheet";
import { useResponderForm } from "../use-responder-form";
import { useTugConfirm } from "../use-tug-confirm";
import { useTugbankValue } from "@/lib/use-tugbank-value";
import { useSyncExternalStore } from "@/lib/gesture-scope";
import { getTugbankClient } from "@/lib/tugbank-singleton";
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

/** The confirmation's title. */
export const DIAGNOSTICS_CONFIRM_TITLE = "Turn on Diagnostics?";

/** What the confirmation says before the master is written on. */
export const DIAGNOSTICS_CONFIRM_MESSAGE =
  "While Diagnostics is on, other programs on this Mac can inspect Tug and control it: read what is on screen, run code inside it, and drive it. Turn it off when you are done.";

/** A stored switch, or `undefined` when nothing readable is written. */
function parseSwitch(entry: TaggedValue | undefined): boolean | undefined {
  return readSwitchValue(entry);
}

/** The tools that hold a setting, which the All tools switch writes. */
const SWITCH_TOOLS = DIAGNOSTIC_TOOLS.filter((tool) => tool.kind === "switch");
const STATE_TOOLS = DIAGNOSTIC_TOOLS.filter((tool) => tool.kind === "state");
const BUTTON_TOOLS = DIAGNOSTIC_TOOLS.filter((tool) => tool.kind === "button");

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

/** Whether every switch tool is on, each read as its stored value or its default. */
function allSwitchToolsOn(): boolean {
  const client = getTugbankClient();
  return SWITCH_TOOLS.every((tool) => {
    const stored = client === null ? undefined : readSwitchValue(client.get(DIAGNOSTICS_DOMAIN, tool.id));
    return stored ?? tool.defaultOn;
  });
}

function subscribeDiagnosticsDomain(onChange: () => void): () => void {
  const client = getTugbankClient();
  if (!client) return () => {};
  return client.onDomainChanged((domain) => {
    if (domain === DIAGNOSTICS_DOMAIN) onChange();
  });
}

/** The (i) mark beside a tool's title; its tooltip is the tool's fuller account. */
function InfoMark(props: { tool: DiagnosticTool }) {
  const { tool } = props;
  return (
    <TugTooltip content={tool.detail} side="top">
      <span
        className="settings-diagnostics-info"
        role="img"
        aria-label={`About ${tool.label}: ${tool.detail}`}
        data-testid={`settings-diagnostics-${tool.id}-info`}
      >
        <Info aria-hidden="true" />
      </span>
    </TugTooltip>
  );
}

function describe(tool: DiagnosticTool): string {
  return `${tool.caption} Exposes ${tool.exposes}.`;
}

/** A switch tool's row: the switch, its info mark, and the caption under it. */
function SwitchToolRow(props: { tool: DiagnosticTool; enabled: boolean; senderId: string }) {
  const { tool, enabled, senderId } = props;
  const stored = useTugbankValue<boolean | undefined>(DIAGNOSTICS_DOMAIN, tool.id, parseSwitch, undefined);
  const testId = `settings-diagnostics-${tool.id}`;
  return (
    <TugSettingsRow layout="stacked" description={describe(tool)} className={ROW_CLASS} data-testid={testId}>
      <div className="settings-diagnostics-title">
        <TugSwitch
          size="sm"
          label={tool.label}
          checked={stored ?? tool.defaultOn}
          disabled={!enabled}
          senderId={senderId}
          data-testid={`${testId}-switch`}
        />
        <InfoMark tool={tool} />
      </div>
    </TugSettingsRow>
  );
}

/** A state tool's row: its title and info mark, what is in force, and the caption. */
function StateToolRow(props: { tool: DiagnosticTool }) {
  const { tool } = props;
  const hostState = useDiagnosticsHostState(tool.id);
  const testId = `settings-diagnostics-${tool.id}`;
  return (
    <TugSettingsRow layout="stacked" description={describe(tool)} className={ROW_CLASS} data-testid={testId}>
      <div className="settings-diagnostics-title">
        <TugLabel size="sm" volume="strong">
          {tool.label}
        </TugLabel>
        <InfoMark tool={tool} />
      </div>
      <TugLabel size="sm" data-testid={`${testId}-state`}>
        {hostState ?? "Not reported by the Mac app"}
      </TugLabel>
    </TugSettingsRow>
  );
}

/** A command: the button at the leading edge, its title beside it, the caption under the title. */
function CommandRow(props: { tool: DiagnosticTool; enabled: boolean }) {
  const { tool, enabled } = props;
  const hostOffers = useDiagnosticsHostButton(tool.id);
  const offered = DECK_BUTTONS.has(tool.id) || hostOffers;
  const testId = `settings-diagnostics-${tool.id}`;
  return (
    <div className="settings-diagnostics-command" data-testid={testId}>
      <TugPushButton
        size="xs"
        className="settings-diagnostics-command-button"
        disabled={!enabled || !offered}
        data-testid={`${testId}-button`}
        onClick={() => pressButton(tool.id)}
      >
        {BUTTON_LABELS[tool.id] ?? "Run"}
      </TugPushButton>
      <div className="settings-diagnostics-title settings-diagnostics-command-title">
        <TugLabel size="sm" volume="strong">
          {tool.label}
        </TugLabel>
        <InfoMark tool={tool} />
      </div>
      <TugLabel size="sm" volume="calm" className="settings-diagnostics-command-description">
        {describe(tool)}
      </TugLabel>
    </div>
  );
}

export function SettingsDiagnosticsBody() {
  const enabled =
    useTugbankValue<boolean | undefined>(DIAGNOSTICS_DOMAIN, DIAGNOSTICS_ENABLED_KEY, parseSwitch, undefined) ===
    true;
  const allOn = useSyncExternalStore(subscribeDiagnosticsDomain, allSwitchToolsOn);

  const masterId = useId();
  const allId = useId();
  const toolSenderBase = useId();
  const senderOf = (tool: DiagnosticTool): string => `${toolSenderBase}:${tool.id}`;

  const { showSheet, renderSheet } = useTugSheet();
  const { ask } = useTugConfirm();

  // On asks first, in a sheet on this card, and writes only on a yes; off
  // writes at once.
  const setMaster = useCallback(
    (on: boolean) => {
      if (!on) {
        putDiagnosticsEnabled(false);
        return;
      }
      void ask(
        {
          title: DIAGNOSTICS_CONFIRM_TITLE,
          message: DIAGNOSTICS_CONFIRM_MESSAGE,
          confirmLabel: "Turn On",
          confirm: { role: "action" },
          cancelLabel: "Cancel",
        },
        { sheet: showSheet },
      ).then((yes) => {
        if (yes) putDiagnosticsEnabled(true);
      });
    },
    [ask, showSheet],
  );

  // All tools writes every switch tool, so each reads its own key afterwards.
  const setAll = useCallback((on: boolean) => {
    for (const tool of SWITCH_TOOLS) putDiagnosticTool(tool.id, on);
  }, []);

  const toolToggles: Record<string, (on: boolean) => void> = {};
  for (const tool of SWITCH_TOOLS) toolToggles[senderOf(tool)] = (on: boolean) => putDiagnosticTool(tool.id, on);

  const { ResponderScope, responderRef } = useResponderForm({
    toggle: {
      [masterId]: setMaster,
      [allId]: setAll,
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
          <TugSettingsRow
            layout="stacked"
            description="Turns every tool below on or off at once."
            className={`${ROW_CLASS} settings-diagnostics-all`}
            data-testid="settings-diagnostics-all"
          >
            <TugSwitch
              size="sm"
              label="All tools"
              checked={allOn}
              disabled={!enabled}
              senderId={allId}
              data-testid="settings-diagnostics-all-switch"
            />
          </TugSettingsRow>
          {SWITCH_TOOLS.map((tool) => (
            <SwitchToolRow key={tool.id} tool={tool} enabled={enabled} senderId={senderOf(tool)} />
          ))}
          {STATE_TOOLS.map((tool) => (
            <StateToolRow key={tool.id} tool={tool} />
          ))}
        </TugSettingsGroup>

        <TugSettingsGroup label="Commands" data-testid="settings-diagnostics-commands">
          {BUTTON_TOOLS.map((tool) => (
            <CommandRow key={tool.id} tool={tool} enabled={enabled} />
          ))}
        </TugSettingsGroup>
      </TugSettingsStack>
      {renderSheet()}
    </ResponderScope>
  );
}
