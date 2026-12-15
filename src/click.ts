import type { CanonicalItem } from './item.js';

export const CLICK_CONTRACT = 'suite.click/1' as const;

export type ClickMode = 0 | 1 | 2 | 3 | 4 | 5 | 6;
export type PredictionKind = 'exact' | 'safe' | 'none';

export interface PredictedSlot {
  slot: number;
  item: CanonicalItem | null;
}

export interface ClickPrediction {
  kind: PredictionKind;
  changedSlots: PredictedSlot[];
  cursorItem: CanonicalItem | null;
  basis: 'simulated' | 'client-echo' | 'hashed' | 'none';
  warnings: string[];
}

export interface ClickIntent {
  v: typeof CLICK_CONTRACT;
  sessionId: string;
  id: string;
  /** Milliseconds since the session started. */
  at: number;
  windowId: number;
  slot: number;
  mode: ClickMode;
  button: number;
  stateId?: number;
  actionId?: number;
  prediction: ClickPrediction;
  requireSettlement: boolean;
}

/**
 * `exact` requires full item data (≤1.21.4) or complete component hashes
 * (1.21.5+ with a CRC32C hasher). `safe` is the documented empty prediction.
 */
export function isValidPrediction(prediction: ClickPrediction): boolean {
  if (prediction.kind === 'safe') {
    return prediction.changedSlots.length === 0 && prediction.cursorItem === null;
  }
  if (prediction.kind === 'none') return true;
  return prediction.changedSlots.every((entry) => entry.item === null || entry.item.count > 0);
}
