import type { JsonValue } from './json.js';

export const ITEM_CONTRACT = 'suite.item/1' as const;

/**
 * One item component. `data` carries the full codec value; `hash` carries the
 * lowercase hex CRC32C hash when only a hash is available. An entry must have
 * at least one of them.
 */
export interface ComponentEntry {
  type: string;
  data?: JsonValue;
  hash?: string;
}

export interface ComponentPatch {
  added?: ComponentEntry[];
  removed?: string[];
}

/**
 * Canonical item stack. Empty slots are `null`, never a zero-count item.
 */
export interface CanonicalItem {
  v: typeof ITEM_CONTRACT;
  itemId: number;
  itemKey?: string;
  count: number;
  components?: ComponentPatch;
  nbt?: JsonValue;
}

/** True when every added component carries full data, not just a hash. */
export function hasFullComponentData(item: CanonicalItem): boolean {
  const added = item.components?.added ?? [];
  return added.every((entry) => entry.data !== undefined);
}

/** True when the item carries a component patch (added or removed). */
export function hasComponentPatch(item: CanonicalItem): boolean {
  return (item.components?.added?.length ?? 0) > 0 || (item.components?.removed?.length ?? 0) > 0;
}
