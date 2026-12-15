import type { JsonValue } from './json.js';

export const MARKER_CONTRACT = 'suite.marker/1' as const;
export const FOOTER_CONTRACT = 'suite.footer/1' as const;

export type MarkerKind =
  | 'marker'
  | 'session'
  | 'audit'
  | 'mutation'
  | 'annotation'
  | 'drop'
  | 'error'
  | 'metrics';

export interface MarkerRecord {
  v: typeof MARKER_CONTRACT;
  seq: number;
  t: number;
  wall?: string;
  kind: MarkerKind;
  label: string;
  data: JsonValue;
}

export interface FooterRecord {
  v: typeof FOOTER_CONTRACT;
  endedAt: string;
  reason: string;
  counts: Record<string, number>;
  sha256?: string;
}
