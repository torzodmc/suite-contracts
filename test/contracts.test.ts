import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';

import {
  HASHED_CLICK_MIN_PROTOCOL,
  fromTagged,
  isValidPrediction,
  toJsonSafe,
  validateRecord,
} from '../dist/index.js';

function fixture(name: string): unknown {
  return JSON.parse(readFileSync(new URL(`../fixtures/${name}`, import.meta.url), 'utf8'));
}

test('every fixture validates against its contract', () => {
  const files = readdirSync(new URL('../fixtures/', import.meta.url)).filter((entry) =>
    entry.endsWith('.json'),
  );
  assert.ok(files.length > 0, 'fixtures directory is empty');
  for (const file of files) {
    const result = validateRecord(fixture(file));
    assert.equal(result.ok, true, `${file}: ${result.errors.join('; ')}`);
  }
});

test('safe predictions cannot smuggle changed slots', () => {
  const intent = fixture('click-intent-safe.json') as {
    prediction: { kind: string; changedSlots: unknown[]; cursorItem: unknown };
  };
  intent.prediction.changedSlots = [{ slot: 0, item: null }];
  const result = validateRecord(intent);
  assert.equal(result.ok, false);
  assert.match(result.errors.join(' '), /safe predictions/);
});

test('window snapshots must be dense', () => {
  const snapshot = fixture('window-snapshot.json') as {
    slots: unknown[];
    slotCount: number;
  };
  snapshot.slotCount = snapshot.slots.length + 1;
  const result = validateRecord(snapshot);
  assert.equal(result.ok, false);
  assert.match(result.errors.join(' '), /length must equal slotCount/);
});

test('replayable requires captured bytes', () => {
  const packet = fixture('packet-open-window.json') as { replayable: boolean };
  packet.replayable = true;
  const result = validateRecord(packet);
  assert.equal(result.ok, false);
  assert.match(result.errors.join(' '), /requires raw bytes/);
});

test('canonical JSON encodes bytes, bigints, dates, and undefined', () => {
  const encoded = toJsonSafe({
    bytes: new Uint8Array([1, 2, 3]),
    big: 10n,
    when: new Date('2026-12-13T00:00:00.000Z'),
    missing: undefined,
    list: [undefined, 'kept'],
  }) as Record<string, unknown>;

  assert.deepEqual(encoded, {
    bytes: { $b64: 'AQID' },
    big: { $bigint: '10' },
    when: { $date: '2026-12-13T00:00:00.000Z' },
    list: [null, 'kept'],
  });

  const decoded = fromTagged(encoded as never) as Record<string, unknown>;
  assert.equal((decoded.bytes as Uint8Array).length, 3);
  assert.equal(decoded.big, 10n);
  assert.ok(decoded.when instanceof Date);
});

test('1.21.5 capabilities never claim exact prediction without a hasher', () => {
  const capability = fixture('capability-1.21.5.json') as {
    protocolVersion: number;
    exactClickPrediction: boolean;
    items: { hashedClickSlots: boolean; componentHash: string };
  };

  assert.equal(capability.protocolVersion, HASHED_CLICK_MIN_PROTOCOL);
  assert.equal(capability.items.hashedClickSlots, true);
  assert.equal(capability.items.componentHash, 'none');
  assert.equal(capability.exactClickPrediction, false);
});

test('prediction helper rejects a non-empty safe prediction', () => {
  const safe = {
    kind: 'safe' as const,
    changedSlots: [{ slot: 0, item: null }],
    cursorItem: null,
    basis: 'none' as const,
    warnings: [],
  };
  assert.equal(isValidPrediction(safe), false);
});
