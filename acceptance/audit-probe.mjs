import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const PP = 'file:///E:/mineflayer/island-vault-plan/repos/protocol-proxy/dist';
const WA = 'file:///E:/mineflayer/island-vault-plan/repos/window-audit/packages';
const WAPROTO = 'file:///E:/mineflayer/island-vault-plan/repos/window-audit/packages/core/node_modules/@window-audit/protocol/dist/index.js';

const { readJournal } = await import(`${PP}/journal/reader.js`);
const { toSuiteJournal } = await import(`${PP}/journal/contract.js`);
const { WindowAudit, ingestSuiteRecord } = await import(`${WA}/core/dist/index.js`);
const { resolveCapabilities } = await import(WAPROTO);

const journalPath = process.argv[2] ?? join(
  ROOT,
  'contracts/acceptance/artifacts/probe/journal/session-20261214-103428-5cc6d863.mcjournal.jsonl',
);

const contents = readJournal(journalPath);
console.log('journal', contents.records.length, 'records');
const suite = toSuiteJournal(contents);
console.log('suite', suite.records.length, 'records', suite.header.minecraftVersion, suite.header.protocolVersion);

const audit = new WindowAudit({ version: '1.21.4', timers: 'manual', now: () => 0 });
const cap = resolveCapabilities('1.21.4');
let ingested = 0;
let clicks = 0;
for (const record of suite.records) {
  if (record.v === 'suite.packet/1') {
    const before = audit
      .windows()
      .map((w) => w.id);
    try {
      if (ingestSuiteRecord(audit, cap, record)) ingested += 1;
    } catch (error) {
      console.error('ingest failed at seq', record.seq, record.dir, record.state, record.name, error.message);
      throw error;
    }
    if (record.dir === 'c2s' && record.name === 'window_click') {
      clicks += 1;
      const snapshot = audit.snapshot(record.payload.windowId);
      console.log(
        'click',
        record.seq,
        'window',
        record.payload.windowId,
        'slot',
        record.payload.slot,
        'stateId',
        record.payload.stateId,
        'snapshot slots',
        snapshot?.slots.map((item, i) => (item ? `${i}:${item.id}x${item.count}` : null)).filter(Boolean).slice(0, 6),
        'cursor',
        snapshot?.cursor && `${snapshot.cursor.id}x${snapshot.cursor.count}`,
      );
    }
  }
}
console.log('ingested', ingested, 'clicks', clicks);
console.log('windows', audit.windows());
console.log('stats', audit.stats());
