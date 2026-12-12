/**
 * GalleryChainActions -- chain-action button demos.
 *
 * Demonstrates chain-action TugButton mode: buttons whose visibility and
 * enablement depend on the responder chain. Also includes an ActionEvent
 * dispatch demo showing explicit-target dispatch via sendToTarget.
 *
 * **Authoritative reference:** [D01] gallery-chain-actions componentId.
 *
 * @module components/tugways/cards/gallery-chain-actions
 */

import React, { useState } from "react";
import { useRequiredResponderChain } from "@/components/tugways/responder-chain-provider";
import { useResponder } from "@/components/tugways/use-responder";
import { useFocusable } from "@/components/tugways/use-focusable";
import { useKeybindings } from "@/components/tugways/use-keybindings";
import type { ActionEvent, GalleryAction } from "@/components/tugways/responder-chain";
import { TUG_ACTIONS, TUG_GALLERY_ACTIONS } from "@/components/tugways/action-vocabulary";
import { TugButton } from "@/components/tugways/internal/tug-button";
import { TugPushButton } from "@/components/tugways/tug-push-button";
import { TugLabel } from "@/components/tugways/tug-label";
import { TugSeparator } from "@/components/tugways/tug-separator";

// ---------------------------------------------------------------------------
// ActionEventDemo
// ---------------------------------------------------------------------------

/**
 * ActionEventDemo -- demonstrates explicit-target dispatch via sendToTarget.
 *
 * Registers a local responder node with id "action-event-demo" that handles
 * the "demo-action" action. A TugButton in direct-action mode (onClick) calls
 * manager.sendToTarget("action-event-demo", { action: TUG_GALLERY_ACTIONS.DEMO_ACTION, phase: "discrete" })
 * to deliver the event directly to the local responder, bypassing the chain walk.
 *
 * The handler receives the full ActionEvent and stores a display string showing
 * its fields (action, phase). A status line below the button shows the last
 * received event, or "No event received" initially.
 *
 * Rules of Tugways compliance:
 * - [D41] useResponder internally uses useLayoutEffect for registration
 * - [D40] Local display state uses useState -- local component state, not
 *   external store state, so useSyncExternalStore does not apply
 * - [D01] ActionEvent is the sole dispatch currency
 * - [D03] sendToTarget throws on unregistered target (ensured by layout-effect
 *   registration before any click can fire)
 *
 * Note on stale closures: the demoAction handler closes over the useState
 * setter. This is safe because React guarantees setter identity stability
 * across re-renders -- the setter never changes.
 *
 * **Authoritative reference:** [D01] ActionEvent dispatch, [D03] sendToTarget.
 */
function ActionEventDemo() {
  const manager = useRequiredResponderChain();
  const [lastEventText, setLastEventText] = useState<string | null>(null);

  // Register a local responder that handles "demo-action".
  // useResponder uses useLayoutEffect internally ([D41]), so the node is
  // registered before any click event can fire.
  // The setter is stable across re-renders, so the closure is never stale.
  //
  // The `<GalleryAction>` type parameter opts into the demo-only
  // vocabulary — "demo-action" is not in the production `TugAction`
  // union, and passing GalleryAction as the Extra type widens the
  // action map's key set to include it.
  useResponder<GalleryAction>({
    id: "action-event-demo",
    actions: {
      [TUG_GALLERY_ACTIONS.DEMO_ACTION]: (event: ActionEvent<GalleryAction>) => {
        setLastEventText(`action: "${event.action}", phase: "${event.phase}"`);
      },
    },
  });

  const handleDispatch = () => {
    manager.sendToTarget<GalleryAction>("action-event-demo", {
      action: TUG_GALLERY_ACTIONS.DEMO_ACTION,
      phase: "discrete",
    });
  };

  return (
    <div className="cg-section" data-testid="action-event-demo">
      <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">ActionEvent Dispatch</TugLabel>
      <TugLabel size="2xs" volume="calm">Click the button to dispatch directly to a local responder node via sendToTarget. The handler receives the full ActionEvent and displays its fields below.</TugLabel>
      <div className="cg-variant-row">
        <TugPushButton
          size="md"
          onClick={handleDispatch}
        >
          Dispatch demoAction
        </TugPushButton>
      </div>
      <TugLabel size="2xs" volume="calm" data-testid="action-event-demo-status">{lastEventText !== null ? lastEventText : "No event received"}</TugLabel>
    </div>
  );
}

// ---------------------------------------------------------------------------
// KeybindingDemo
// ---------------------------------------------------------------------------

/**
 * KeybindingDemo -- demonstrates a dynamic, context-scoped keybinding ([P11]).
 *
 * A responder (`keybinding-demo`) registers a `useKeybindings` chord (⇧⌘Y →
 * `submit`, handled locally to bump a counter) that is live **only while this
 * panel's responder is in context** — i.e. while it (or a descendant) is the
 * first responder. Click the panel to make it first responder, then ⇧⌘Y bumps
 * the count; with focus elsewhere the same chord resolves to nothing.
 *
 * The panel is a **focus destination**, so it says so: it registers as a
 * focusable, which is what lets a click park the key view on it (the engine
 * places what it can name, and a bare `data-responder-id` with no focus
 * contract names nothing). Its policy is `skip`, so it is addressable by
 * pointer without joining the standard Tab walk — the FocusWalkDemo below is
 * the walk demo, and its cycle is deliberately just its own two accept stops.
 * In `accessibility` mode `skip` stops rejoin the walk, so it stays reachable
 * where reachability matters. It renders no `tabindex`: an engine-routed stop
 * never holds DOM focus, and not rendering one removes WebKit's
 * focus-the-nearest-tabindex'd-ancestor steal by construction.
 *
 * The `useKeybindings` call lives inside the `ResponderScope` so it registers
 * under this responder's id (its `ResponderParentContext`).
 */
function KeybindingDemo() {
  const [fired, setFired] = useState(0);
  const { ResponderScope, responderRef } = useResponder({
    id: "keybinding-demo",
    actions: {
      [TUG_ACTIONS.SUBMIT]: () => {
        setFired((n) => n + 1);
      },
    },
  });
  const { focusableRef } = useFocusable({
    id: "gallery-keybinding-demo",
    group: "gallery-keybinding",
    order: 0,
    policy: "skip",
  });
  const panelRef = React.useCallback(
    (el: HTMLDivElement | null) => {
      responderRef(el);
      focusableRef(el);
    },
    [responderRef, focusableRef],
  );
  return (
    <div className="cg-section" data-testid="keybinding-demo">
      <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">Dynamic Keybinding</TugLabel>
      <TugLabel size="2xs" volume="calm">
        Focus this panel and press ⇧⌘Y — the binding is live via useKeybindings
        only while this panel&apos;s responder is in context.
      </TugLabel>
      <div
        ref={panelRef}
        data-testid="keybinding-demo-target"
        className="cg-variant-row"
      >
        <ResponderScope>
          <KeybindingDemoBinding />
        </ResponderScope>
        <TugLabel size="2xs" volume="calm" data-testid="keybinding-demo-count">
          {String(fired)}
        </TugLabel>
      </div>
    </div>
  );
}

/**
 * The `useKeybindings` registrant. Separated so it sits inside
 * KeybindingDemo's `ResponderScope` and registers under the `keybinding-demo`
 * responder id. Renders nothing.
 */
function KeybindingDemoBinding() {
  useKeybindings([
    {
      key: "KeyY",
      meta: true,
      shift: true,
      action: TUG_ACTIONS.SUBMIT,
      preventDefaultOnMatch: true,
    },
  ]);
  return null;
}

// ---------------------------------------------------------------------------
// FocusWalkDemo
// ---------------------------------------------------------------------------

/**
 * FocusWalkDemo -- exercises the base button's focus-engine integration
 * ([P01], [P10]). Three buttons are authored into one focus group: two
 * `accept` stops and one `skip`. Because they register as focusables, Tab in
 * this card is engine-driven and walks Alpha → Beta (Gamma is skipped in
 * standard mode), wrapping. Each button keeps the default no-steal-on-click
 * (`data-tug-focus="refuse"`), so clicking one never moves the key view.
 *
 * This is the controlled app-test scenario: authoring focusables here makes the
 * walk non-empty for this card only, which is exactly the end-state model — a
 * control joins the Tab walk when its surface authors a focus group for it.
 */
function FocusWalkDemo() {
  return (
    <div className="cg-section" data-testid="focus-walk-demo">
      <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">Focus Language</TugLabel>
      <TugLabel size="2xs" volume="calm">
        Three buttons authored into one focus group. Tab walks the two
        `accept` stops (Gamma is `skip`); clicking a button never moves the key
        view.
      </TugLabel>
      <div className="cg-variant-row">
        <TugButton
          onClick={() => {}}
          focusGroup="gallery-focus-walk"
          focusOrder={0}
          data-testid="focus-walk-alpha"
        >
          Alpha
        </TugButton>
        <TugButton
          onClick={() => {}}
          focusGroup="gallery-focus-walk"
          focusOrder={1}
          data-testid="focus-walk-beta"
        >
          Beta
        </TugButton>
        <TugButton
          onClick={() => {}}
          focusGroup="gallery-focus-walk"
          focusOrder={2}
          focusPolicy="skip"
          data-testid="focus-walk-gamma"
        >
          Gamma
        </TugButton>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// GalleryChainActions
// ---------------------------------------------------------------------------

/**
 * GalleryChainActions -- chain-action button demos.
 *
 * Demonstrates chain-action TugButton mode: buttons whose visibility and
 * enablement depend on the responder chain. Also includes an ActionEvent
 * dispatch demo showing explicit-target dispatch via sendToTarget.
 *
 * **Authoritative reference:** [D01] gallery-chain-actions componentId.
 */
export function GalleryChainActions() {
  return (
    <div className="cg-content" data-testid="gallery-chain-actions">
      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">Chain-Action Buttons</TugLabel>
        <div className="cg-variant-row">
          <TugButton action="next-tab">
            Next Card
          </TugButton>
          <TugButton action="show-component-gallery">
            Show Gallery
          </TugButton>
        </div>
      </div>

      <TugSeparator />

      <ActionEventDemo />

      <TugSeparator />

      <KeybindingDemo />

      <TugSeparator />

      <FocusWalkDemo />
    </div>
  );
}
