/**
 * GalleryTabBar — the tab strips, for the Component Gallery.
 *
 * An interactive PaneTabBar with tab select/close/add, overflow status
 * display, and bulk-add/reset controls; a horizontal TugTabs over a fixed
 * set; and a TugTabView with its vertical list.
 */

import React, { useId, useState, useRef } from "react";
import { PaneTabBar } from "@/components/chrome/pane-tab-bar";
import { TugTabs, renderTabIcon, type TugTabsItem } from "@/components/tugways/tug-tabs";
import { TugTabView, TugTabViewItem } from "@/components/tugways/tug-tab-view";
import { TugPushButton } from "@/components/tugways/tug-push-button";
import { useResponderForm } from "@/components/tugways/use-responder-form";
import { getRegistration } from "@/card-registry";
import type { CardState } from "@/layout-tree";
import { TugLabel } from "@/components/tugways/tug-label";

// ---------------------------------------------------------------------------
// PaneTabBarDemo
// ---------------------------------------------------------------------------

/**
 * Seed tabs used by the PaneTabBar gallery demo.
 *
 * Six initial tabs give enough content to trigger collapse/overflow in a
 * reasonably sized card without requiring the user to add tabs manually.
 * Defined at module scope to avoid recreation on each render.
 */
const DEMO_INITIAL_TABS: readonly CardState[] = [
  { id: "demo-tab-1", componentId: "hello", title: "Hello",    closable: true },
  { id: "demo-tab-2", componentId: "hello", title: "World",    closable: true },
  { id: "demo-tab-3", componentId: "hello", title: "Tugways",  closable: true },
  { id: "demo-tab-4", componentId: "hello", title: "Overflow",  closable: true },
  { id: "demo-tab-5", componentId: "hello", title: "Demo",     closable: true },
  { id: "demo-tab-6", componentId: "hello", title: "Tab Six",  closable: true },
];

/**
 * PaneTabBarDemo -- standalone PaneTabBar demo with overflow status display.
 *
 * Renders a PaneTabBar with enough initial tabs to demonstrate progressive
 * collapse. An "Add 5 tabs" button adds five tabs at once so overflow
 * is quickly reached. A status line below the bar shows the current overflow
 * stage ("none" | "collapsed" | "overflow") and the count of overflow tabs.
 *
 * The status line is driven by the `onOverflowChange` callback prop, which
 * PaneTabBar calls whenever the structural-zone overflow state changes.
 *
 * Tab select, close, and add are wired to local state for full interactivity.
 */
export function PaneTabBarDemo() {
  const [tabs, setTabs] = useState<CardState[]>(() => DEMO_INITIAL_TABS.map((t) => ({ ...t })));
  const [activeTabId, setActiveTabId] = useState<string>(DEMO_INITIAL_TABS[0].id);
  const [lastSelected, setLastSelected] = useState<string | null>(null);
  const [overflowStage, setOverflowStage] = useState<"none" | "collapsed" | "overflow">("none");
  const [overflowCount, setOverflowCount] = useState<number>(0);
  const nextTabIndexRef = useRef(DEMO_INITIAL_TABS.length + 1);

  // L11 migration via useResponderForm — PaneTabBar dispatches selectTab
  // and closeTab through the chain. The gensym'd sender id is bound to
  // wrapper setters that drive the local demo state and the
  // last-selected status line.
  const tabBarId = useId();
  const handleTabSelect = (id: string) => {
    setActiveTabId(id);
    setLastSelected(id);
  };

  const handleTabClose = (id: string) => {
    setTabs((prev) => {
      const remaining = prev.filter((t) => t.id !== id);
      if (remaining.length === 0) return prev;
      if (activeTabId === id) {
        const closedIndex = prev.findIndex((t) => t.id === id);
        const newIndex = closedIndex > 0 ? closedIndex - 1 : 0;
        setActiveTabId(remaining[newIndex].id);
      }
      return remaining;
    });
  };

  // PaneTabBar dispatches `addTab` through the chain with the chosen
  // componentId as the payload. The demo uses that componentId to
  // build a real tab of that type — looking up the registration for
  // the title so the new tab reflects the user's pick. The sequential
  // `demo-tab-new-<n>` id keeps tab ids unique within the demo session.
  // Falls back to "hello" if the componentId is somehow unregistered
  // (e.g. empty string), which should not happen in the production
  // code path but keeps the demo robust. [Punch #3]
  const handleTabAdd = (componentId: string) => {
    const n = nextTabIndexRef.current++;
    const registration = getRegistration(componentId);
    const resolvedComponentId = registration ? componentId : "hello";
    const resolvedTitle =
      registration?.defaultMeta.title ?? `Tab ${n}`;
    const newTab: CardState = {
      id: `demo-tab-new-${n}`,
      componentId: resolvedComponentId,
      title: resolvedTitle,
      closable: true,
    };
    setTabs((prev) => [...prev, newTab]);
    setActiveTabId(newTab.id);
  };

  const { ResponderScope, responderRef } = useResponderForm({
    selectTab: { [tabBarId]: handleTabSelect },
    closeTab: { [tabBarId]: handleTabClose },
    addTab: { [tabBarId]: handleTabAdd },
  });

  /** Add five tabs at once to quickly trigger overflow. */
  const handleAddFive = () => {
    const newTabs: CardState[] = Array.from({ length: 5 }, () => {
      const n = nextTabIndexRef.current++;
      return {
        id: `demo-tab-new-${n}`,
        componentId: "hello",
        title: `Tab ${n}`,
        closable: true,
      };
    });
    setTabs((prev) => [...prev, ...newTabs]);
    setActiveTabId(newTabs[newTabs.length - 1].id);
  };

  /** Reset to initial seed tabs. */
  const handleReset = () => {
    setTabs(DEMO_INITIAL_TABS.map((t) => ({ ...t })));
    setActiveTabId(DEMO_INITIAL_TABS[0].id);
    setLastSelected(null);
    nextTabIndexRef.current = DEMO_INITIAL_TABS.length + 1;
  };

  const handleOverflowChange = (
    stage: "none" | "collapsed" | "overflow",
    count: number,
  ) => {
    setOverflowStage(stage);
    setOverflowCount(count);
  };

  return (
    <ResponderScope>
    <div
      className="cg-tab-bar-demo"
      ref={responderRef as (el: HTMLDivElement | null) => void}
    >
      <PaneTabBar
        stackId="gallery-demo-card"
        cards={tabs}
        activeCardId={activeTabId}
        senderId={tabBarId}
        onOverflowChange={handleOverflowChange}
        focusGroup="gallery-tabbar-focus"
        focusOrder={0}
      />
      <div className="cg-demo-controls">
        <TugPushButton size="sm" onClick={handleAddFive}>
          Add 5 tabs
        </TugPushButton>
        <TugPushButton size="sm" emphasis="outlined" onClick={handleReset}>
          Reset
        </TugPushButton>
      </div>
      <TugLabel size="2xs" volume="calm" data-testid="demo-overflow-status">{overflowCount > 0 ? `Overflow stage: ${overflowStage} — ${overflowCount} tab${overflowCount !== 1 ? "s" : ""} in overflow` : `Overflow stage: ${overflowStage}`}</TugLabel>
      {lastSelected !== null && (
        <TugLabel size="2xs" volume="calm">{`Last selected: ${lastSelected}`}</TugLabel>
      )}
    </div>
    </ResponderScope>
  );
}

// ---------------------------------------------------------------------------
// TugTabsDemo / TugTabViewDemo
// ---------------------------------------------------------------------------

const DEMO_FIXED_TABS: readonly TugTabsItem[] = [
  { value: "one", label: "One", icon: renderTabIcon("Diamond") },
  { value: "two", label: "Two", icon: renderTabIcon("Star") },
  { value: "three", label: "Three", icon: renderTabIcon("Circle") },
  { value: "four", label: "Disabled", icon: renderTabIcon(undefined), disabled: true },
];

/** A horizontal `TugTabs` over a fixed set, its selection in local state. */
export function TugTabsDemo() {
  const [value, setValue] = useState("one");
  const senderId = useId();
  const { ResponderScope, responderRef } = useResponderForm({
    selectTab: { [senderId]: setValue },
  });
  return (
    <ResponderScope>
      <div ref={responderRef as (el: HTMLDivElement | null) => void}>
        <TugTabs
          items={DEMO_FIXED_TABS}
          value={value}
          senderId={senderId}
          focusGroup="gallery-tugtabs-focus"
          data-testid="gallery-tugtabs"
        />
        <TugLabel size="2xs" volume="calm">{`Selected: ${value}`}</TugLabel>
      </div>
    </ResponderScope>
  );
}

/** A `TugTabView`: the vertical list and the selected panel. */
export function TugTabViewDemo() {
  const [value, setValue] = useState("general");
  const senderId = useId();
  const { ResponderScope, responderRef } = useResponderForm({
    selectTab: { [senderId]: setValue },
  });
  return (
    <ResponderScope>
      <div
        ref={responderRef as (el: HTMLDivElement | null) => void}
        style={{ height: 220 }}
        data-testid="gallery-tugtabview"
      >
        <TugTabView value={value} senderId={senderId} focusGroup="gallery-tugtabview-focus">
          <TugTabViewItem value="general" label="General" icon={renderTabIcon("Settings")}>
            <TugLabel size="sm">The General panel.</TugLabel>
          </TugTabViewItem>
          <TugTabViewItem value="appearance" label="Appearance" icon={renderTabIcon("Palette")}>
            <TugLabel size="sm">The Appearance panel.</TugLabel>
          </TugTabViewItem>
          <TugTabViewItem value="advanced" label="Advanced" icon={renderTabIcon(undefined)} disabled>
            <TugLabel size="sm">Never shown.</TugLabel>
          </TugTabViewItem>
        </TugTabView>
      </div>
    </ResponderScope>
  );
}

// ---------------------------------------------------------------------------
// GalleryTabBar
// ---------------------------------------------------------------------------

/** GalleryTabBar — top-level gallery card entry point for the tab strips. */
export function GalleryTabBar() {
  return (
    <div className="cg-content" data-testid="gallery-tabbar">
      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title" data-testid="tabbar-demo-title">PaneTabBar — Interactive Demo</TugLabel>
        <PaneTabBarDemo />
      </div>
      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">TugTabs — a fixed set</TugLabel>
        <TugTabsDemo />
      </div>
      <div className="cg-section">
        <TugLabel size="2xs" volume="eyebrow" className="cg-section-title">TugTabView — a vertical list</TugLabel>
        <TugTabViewDemo />
      </div>
    </div>
  );
}
