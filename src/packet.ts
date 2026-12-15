import type { JsonValue } from './json.js';

export const SESSION_CONTRACT = 'suite.session/1' as const;
export const PACKET_CONTRACT = 'suite.packet/1' as const;

export type Direction = 'c2s' | 's2c';
export type ProtocolState =
  | 'handshake'
  | 'status'
  | 'login'
  | 'configuration'
  | 'play';
export type PacketStream = 'observed' | 'effective' | 'synthetic';
export type PacketOrigin =
  | 'client'
  | 'server'
  | 'rule'
  | 'mutator'
  | 'replay'
  | 'synthetic';

export interface SessionHeader {
  v: typeof SESSION_CONTRACT;
  sessionId: string;
  startedAt: string;
  timeUnit: 'ms';
  minecraftVersion: string;
  protocolVersion: number | null;
  generator: { name: string; version: string };
  direction: 'both' | Direction;
  recording: 'all' | 'containers' | 'custom';
  connection?: {
    remote?: string;
    local?: string;
    username?: string;
  };
  redaction?: {
    level: 'none' | 'default' | 'strict';
    fields: string[];
  };
  rotation?: {
    sequence: number;
    previousFile?: string;
  };
  notes?: string;
}

export interface PacketRecord {
  v: typeof PACKET_CONTRACT;
  seq: number;
  /** Milliseconds since the session started. Monotonic. */
  t: number;
  wall?: string;
  dir: Direction;
  state: ProtocolState;
  name: string;
  id?: number;
  payload: JsonValue;
  bytes?: number;
  stream: PacketStream;
  origin: PacketOrigin;
  /** Observed packet this effective/synthetic record was derived from. */
  sourceSeq?: number;
  /** Base64 of exact packet bytes, when captured. */
  raw?: string;
  rawComplete?: boolean;
  replayable: boolean;
  truncated?: boolean;
  redacted?: string[];
  annotations?: Record<string, JsonValue>;
}
