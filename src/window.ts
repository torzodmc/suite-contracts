import type { CapabilityProfile } from './capabilities.js';
import type { CanonicalItem } from './item.js';
import type { JsonValue } from './json.js';

export const WINDOW_CONTRACT = 'suite.window/1' as const;

export interface WindowSnapshot {
  v: typeof WINDOW_CONTRACT;
  sessionId: string;
  revision: number;
  /** Milliseconds since the session started. */
  at: number;
  windowId: number;
  menuType: string;
  title: JsonValue;
  slotCount: number;
  /** Must have exactly `slotCount` entries. Empty slots are `null`. */
  slots: Array<CanonicalItem | null>;
  cursor: CanonicalItem | null;
  stateId: number | null;
  actionId: number | null;
  source: 'server' | 'predicted' | 'resynced';
  capabilities: CapabilityProfile;
}
