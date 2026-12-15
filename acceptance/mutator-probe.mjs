import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const PP = 'file:///E:/mineflayer/island-vault-plan/repos/protocol-proxy/dist';
const WA = 'file:///E:/mineflayer/island-vault-plan/repos/window-audit/packages/core/dist/index.js';
const WAPROTO = 'file:///E:/mineflayer/island-vault-plan/repos/window-audit/packages/core/node_modules/@window-audit/protocol/dist/index.js';
const PM = 'file:///E:/mineflayer/island-vault-plan/repos/packet-mutator/dist/index.js';

const { readJournal } = await import(`${PP}/journal/reader.js`);
const { toSuiteJournal } = await import(`${PP}/journal/contract.js`);
const { WindowAudit, ingestSuiteRecord } = await import(WA);
const { resolveCapabilities } = await import(WAPROTO);
const { createProfile, createSession, createClickAction } = await import(PM);

const journalPath = process.argv[2];
if (!journalPath) throw new Error('usage: node mutator-probe.mjs <journal>');
const suite = toSuiteJournal(readJournal(journalPath));
const cap = resolveCapabilities('1.21.4');

const audit = new WindowAudit({ version: '1.21.4', timers: 'manual', now: () => 0 });
const states = [];
for (const record of suite.records) {
  if (record.v !== 'suite.packet/1') continue;
  const isClick = record.stream === 'observed' && record.dir === 'c2s' && record.name === 'window_click';
  if (isClick) {
    const before = audit.snapshot(record.payload.windowId);
    states.push({ kind: 'before', snapshot: before, click: record.payload });
  }
  ingestSuiteRecord(audit, cap, record);
  if (isClick) {
    const after = audit.snapshot(record.payload.windowId);
    states.push({ kind: 'after', snapshot: after, click: record.payload });
  }
}
console.log(
  'states',
  states.map((s) => ({
    kind: s.kind,
    slot: s.click.slot,
    stateId: s.click.stateId,
    slots0: s.snapshot?.slots?.[0],
    slots2: s.snapshot?.slots?.[2],
    server0: s.snapshot?.serverSlots?.[0],
    server2: s.snapshot?.serverSlots?.[2],
    cursor: s.snapshot?.cursor,
    pending: s.snapshot?.pending.length,
  })),
);

const toPmItem = (item) =>
  item === null || item === undefined
    ? null
    : {
        itemId: item.id,
        count: item.count,
        ...(item.nbt ? { nbt: JSON.parse(item.nbt) } : {}),
        ...(item.components ? { components: { added: JSON.parse(item.components), removed: [] } } : {}),
      };

function planFor(state, slot) {
  const profile = createProfile('1.21.4');
  const session = createSession({
    profile,
    window: {
      windowId: state.snapshot.id,
      type: 'minecraft:generic_9x3',
      slotCount: state.snapshot.slotCount,
      slots: state.snapshot.serverSlots.map(toPmItem),
      cursor: toPmItem(state.snapshot.cursor),
      stateId: state.click.stateId,
    },
    strictConfirmation: true,
  });
  return createClickAction(session, 'click', { mode: 0, slot, button: 0 });
}

for (const state of states.filter((s) => s.kind === 'before')) {
  const plan = planFor(state, state.click.slot);
  console.log(
    'plan',
    'slot',
    state.click.slot,
    'prediction',
    plan.prediction,
    'packet',
    JSON.stringify(plan.intents?.[0]?.params ?? plan.packets?.[0]?.params),
    'after',
    JSON.stringify({
      slots0: plan.click?.after?.slots?.[0],
      slots2: plan.click?.after?.slots?.[2],
      cursor: plan.click?.after?.cursor,
    }),
  );
}
