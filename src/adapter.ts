import type { ClickIntent, PredictionKind } from './click.js';
import type { CapabilityProfile } from './capabilities.js';
import type { JsonValue } from './json.js';
import type { FooterRecord, MarkerRecord } from './marker.js';
import type { PacketRecord, SessionHeader } from './packet.js';
import type { WindowSnapshot } from './window.js';

/**
 * Adapters translate between a tool's native shapes and suite/1. They must not
 * add policy, prediction, or transport behavior.
 */

export type SuiteRecord = PacketRecord | MarkerRecord | FooterRecord;

export interface JournalReader {
  readonly header: SessionHeader;
  records(): AsyncIterable<SuiteRecord>;
}

export interface StateInterpreter {
  ingest(record: PacketRecord): void;
  snapshot(windowId: number): WindowSnapshot | null;
  capabilities(): CapabilityProfile;
}

export interface BuiltClick {
  packetName: string;
  payload: JsonValue;
  predictionKind: PredictionKind;
  warnings: string[];
}

export interface ActionBuilder {
  build(intent: ClickIntent): BuiltClick;
}

export interface PacketTransport {
  send(packetName: string, payload: JsonValue): Promise<void>;
}
