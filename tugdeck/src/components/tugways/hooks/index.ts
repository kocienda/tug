/**
 * Tugways Hooks -- Barrel Export
 *
 * The library's card-data, property-store and selection hooks.
 *
 * **Governing rules:** [L24] three-zone architecture and [L01]-[L05]
 * structure-zone rules (in `tuglaws/tuglaws.md`).
 *
 * ## Zone Classification Quick Reference
 *
 * Every UI mutation in tugways belongs to exactly one zone. The zone
 * determines the mechanism -- the choice is mechanical, not a judgment call.
 *
 * | Zone       | Mechanism                                     | Hooks / Tools                                         | Re-renders              |
 * |------------|-----------------------------------------------|-------------------------------------------------------|-------------------------|
 * | Appearance | CSS custom properties, CSS classes, DOM style | refs + direct DOM writes, RAF                          | Never                   |
 * | Local data | External mutable store + selective subscriptions | useSyncExternalStore, useState (local)              | Subscribing component only |
 * | Structure  | React state at the right ancestor level       | useState, useReducer, split contexts                  | The affected subtree    |
 *
 * ## Five Structure-Zone Rules
 *
 * All new tugways code from Phase 4 forward must follow these rules.
 * Violations in older code are fixed when that code is next touched.
 *
 * | Rule | Statement                                                  | Anti-pattern |
 * |------|------------------------------------------------------------|--------------|
 * | 1    | State lives at the lowest common ancestor, not higher      | Lifting card-local state to deck canvas |
 * | 2    | Split contexts by domain and frequency                     | Mixing connection status and feed data in one context |
 * | 3    | Never derive state in useEffect                            | `useEffect(() => setFiltered(items.filter(...)))` |
 * | 4    | Never define components inside components                  | `function Card() { const Inner = () => <div/>; }` |
 * | 5    | Never create objects/arrays/functions inline in JSX props  | `<Child style={{ color: 'red' }} />` without stable ref |
 *
 * @module hooks
 */

export { useCardData } from "./use-card-data";
export { useSelectionBoundary } from "./use-selection-boundary";
export { usePropertyStore, CardPropertyContext } from "./use-property-store";
export type { UsePropertyStoreOptions, PropertyStoreRegistrar } from "./use-property-store";
export { useCardPropertyStore } from "./use-card-property-store";
export type { UseCardPropertyStoreResult } from "./use-card-property-store";
export { useCardFeedStore } from "./use-card-feed-store";
export { useCardDirtyState } from "./use-card-dirty-state";
export type { UseCardDirtyStateArgs } from "./use-card-dirty-state";
