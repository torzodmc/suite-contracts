/**
 * Cross-repo acceptance fixture for suite/1.
 *
 * Runs one real Paper session through protocol-proxy and checks that:
 *   packet-journal  -> suite/1 packet records from the proxy journal
 *   window-audit    -> reconstructs the chest, predicts both clicks, settles them
 *   packet-mutator  -> rebuilds the exact clicks the server accepted
 *   protocol-proxy  -> transports the mutator-built clicks and journals them
 *
 * The client is mineflayer only to drive the UI (open the chest, close/reopen);
 * every click sent to the server is the packet built by packet-mutator.
 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { delay, startPaper } from './paper-server.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const require = createRequire(join(ROOT, 'repos/packet-journal/package.json'));
const mineflayer = require('mineflayer');
const { Vec3 } = require('vec3');

const PP = pathToFileURL(join(ROOT, 'repos/protocol-proxy/dist')).href;
const WA_CORE = pathToFileURL(join(ROOT, 'repos/window-audit/packages/core/dist/index.js')).href;
const WA_PROTO = pathToFileURL(join(ROOT, 'repos/window-audit/packages/protocol/dist/index.js')).href;
const PM = pathToFileURL(join(ROOT, 'repos/packet-mutator/dist/index.js')).href;

const { readJournal } = await import(`${PP}/journal/reader.js`);
const { toSuiteJournal, fromSuiteJournal } = await import(`${PP}/journal/contract.js`);
const { defaultConfig } = await import(`${PP}/config/schema.js`);
const { createProxy } = await import(`${PP}/factory.js`);
const { createLogger } = await import(`${PP}/core/logger.js`);
const { WindowAudit, ingestSuiteRecord } = await import(WA_CORE);
const { resolveCapabilities } = await import(WA_PROTO);
const { createProfile, createSession, createClickAction } = await import(PM);

const VERSION = '1.21.4';
const PAPER_PORT = 25579;
const RUN_ID = new Date().toISOString().replace(/[:.]/g, '-');
const OUT_DIR = join(ROOT, 'contracts/acceptance/artifacts', `run-${RUN_ID}`);
const JOURNAL_DIR = join(OUT_DIR, 'journal');
const RESULT_PATH = join(OUT_DIR, 'result.json');
mkdirSync(JOURNAL_DIR, { recursive: true });
const rulesPath = join(OUT_DIR, 'rules.yml');
writeFileSync(rulesPath, 'schemaVersion: 1\nrules: []\n');

const evidence = {
  contract: 'suite/1',
  version: VERSION,
  protocol: 769,
  runId: RUN_ID,
  startedAt: new Date().toISOString(),
  steps: [],
};
const note = (step, data = {}) => evidence.steps.push({ step, at: new Date().toISOString(), ...data });

function walkFiles(dir) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkFiles(full));
    else out.push(full);
  }
  return out;
}

function latestJournal() {
  const files = walkFiles(JOURNAL_DIR).filter((file) => file.endsWith('.jsonl'));
  if (files.length === 0) return null;
  return files.sort((a, b) => statSync(a).mtimeMs - statSync(b).mtimeMs).at(-1);
}

function loadSuite() {
  const file = latestJournal();
  if (!file) return null;
  return toSuiteJournal(readJournal(file));
}

function replay(suite, onRecord) {
  const audit = new WindowAudit({ version: VERSION, timers: 'manual', now: () => 0 });
  const cap = resolveCapabilities(VERSION);
  let ingested = 0;
  for (const record of suite.records) {
    if (record.v !== 'suite.packet/1') continue;
    onRecord?.(record, audit);
    if (ingestSuiteRecord(audit, cap, record)) ingested += 1;
  }
  return { audit, ingested };
}

function latestStateId(suite) {
  let stateId = 0;
  for (const record of suite.records) {
    if (record.v !== 'suite.packet/1' || record.stream !== 'observed') continue;
    if (record.name !== 'window_items' && record.name !== 'set_slot') continue;
    if (Number.isFinite(record.payload?.stateId)) stateId = record.payload.stateId;
  }
  return stateId;
}

function toPmItem(item) {
  if (item === null || item === undefined) return null;
  return {
    itemId: item.id,
    count: item.count,
    ...(item.nbt ? { nbt: JSON.parse(item.nbt) } : {}),
    ...(item.components ? { components: { added: JSON.parse(item.components), removed: [] } } : {}),
  };
}

const PROFILE = createProfile(VERSION);

function buildPlan(snapshot, stateId, slot) {
  const session = createSession({
    profile: PROFILE,
    window: {
      windowId: snapshot.id,
      type: 'minecraft:generic_9x3',
      slotCount: snapshot.slotCount,
      slots: snapshot.serverSlots.map(toPmItem),
      cursor: toPmItem(snapshot.cursor),
      stateId,
    },
    strictConfirmation: true,
  });
  return {
    session,
    plan: createClickAction(session, 'click', { mode: 0, slot, button: 0 }),
  };
}

function wireItem(item) {
  if (!item || (item.itemCount ?? item.count ?? 0) === 0) return null;
  return { id: item.itemId ?? item.id, count: item.itemCount ?? item.count };
}

function wireItems(items) {
  return (items ?? []).map(wireItem);
}

function pmItems(items) {
  return (items ?? []).map((item) => (item ? { id: item.itemId, count: item.count } : null));
}

function auditItems(items) {
  return (items ?? []).map((item) => (item ? { id: item.id, count: item.count } : null));
}

function mineflayerItems(items) {
  return (items ?? []).map((item) => (item && item.type !== null && item.count > 0 ? { id: item.type, count: item.count } : null));
}

async function waitFor(label, predicate, timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return true;
    await delay(100);
  }
  throw new Error(`timed out waiting for ${label}`);
}

async function captureFailure(error) {
  evidence.failedAt = new Date().toISOString();
  evidence.error = error instanceof Error ? { message: error.message, stack: error.stack } : String(error);
  try {
    const file = latestJournal();
    if (file) evidence.journalPath = file;
  } catch {}
  writeFileSync(RESULT_PATH, `${JSON.stringify(evidence, null, 2)}\n`);
}

const paper = await startPaper({
  dir: join(ROOT, 'paper/1.21.4'),
  port: PAPER_PORT,
  jarPath: join(ROOT, 'paper/1.21.4/paper.jar'),
  log: process.env.PAPER_LOG === '1',
});
let proxy;
let bot;
let botWindow;

try {
  await paper.waitFor(/Done \(/);
  note('paper-ready');

  const config = defaultConfig();
  config.proxy.listen.host = '127.0.0.1';
  config.proxy.listen.port = 0;
  config.proxy.upstream.host = '127.0.0.1';
  config.proxy.upstream.port = PAPER_PORT;
  config.proxy.minecraft.version = VERSION;
  config.proxy.auth.upstream = 'offline';
  config.proxy.auth.username = 'SuiteBot';
  config.journal.enabled = true;
  config.journal.dir = JOURNAL_DIR;
  config.rules.files = [rulesPath];
  config.rules.watch = false;
  config.logging.level = 'silent';
  config.logging.format = 'json';
  config.audit.enabled = true;
  config.audit.pendingClickTimeoutMs = 10_000;

  const logger = createLogger({ level: 'silent', format: 'json' });
  proxy = await createProxy({ config, logger });
  const address = await proxy.start();
  note('proxy-listening', { port: address.port, journalDir: JOURNAL_DIR });

  bot = mineflayer.createBot({
    host: '127.0.0.1',
    port: address.port,
    username: 'SuiteBot',
    auth: 'offline',
    version: VERSION,
    hideErrors: true,
  });
  bot.on('error', (error) => console.error('bot error', error.message));
  bot.on('kicked', (reason) => console.error('kicked', JSON.stringify(reason)));
  await new Promise((resolveSpawn, rejectSpawn) => {
    bot.once('spawn', resolveSpawn);
    bot.once('error', rejectSpawn);
  });
  note('bot-spawned', { position: bot.entity.position.toString() });
  await delay(500);

  const p = bot.entity.position;
  const x = Math.floor(p.x);
  const y = Math.floor(p.y);
  const z = Math.floor(p.z);
  await paper.command(`fill ${x - 2} ${y - 1} ${z - 2} ${x + 2} ${y - 1} ${z + 2} minecraft:stone`);
  await paper.command(`fill ${x - 2} ${y} ${z - 2} ${x + 2} ${y + 2} ${z + 2} minecraft:air`);
  await paper.command(`tp SuiteBot ${x + 0.5} ${y} ${z + 0.5} -90 0`);
  await paper.command('clear SuiteBot');
  await paper.command(`setblock ${x + 1} ${y} ${z} minecraft:chest`);
  await paper.command(`item replace block ${x + 1} ${y} ${z} container.0 with minecraft:stone 5`);
  await delay(600);

  const chestPosition = { x: x + 1, y, z };
  const chest = bot.blockAt(new Vec3(chestPosition.x, chestPosition.y, chestPosition.z));
  assert.equal(chest?.name, 'chest', 'chest block should be loaded client-side');
  botWindow = await bot.openContainer(chest);
  await delay(300);
  assert.equal(botWindow.slots[0]?.name, 'stone', 'chest slot 0 should start with stone');
  assert.equal(botWindow.slots[0]?.count, 5, 'chest slot 0 should start with 5 stone');
  note('chest-opened', {
    windowId: botWindow.id,
    slot0: { name: botWindow.slots[0]?.name, count: botWindow.slots[0]?.count },
    chest: chestPosition,
  });

  async function planFromJournal(slot, ready = () => true) {
    const deadline = Date.now() + 3000;
    let last;
    while (Date.now() < deadline) {
      const suite = loadSuite();
      if (suite) {
        const { audit } = replay(suite);
        const snapshot = audit.snapshot(botWindow.id);
        if (snapshot && ready(snapshot)) {
          const stateId = latestStateId(suite);
          const { plan } = buildPlan(snapshot, stateId, slot);
          assert.equal(plan.prediction, 'exact', `mutator must predict click on slot ${slot} exactly`);
          const intent = plan.intents?.[0] ?? plan.packets?.[0];
          assert.ok(intent, 'mutator plan must contain one packet');
          return { suite, audit, snapshot, stateId, plan, params: intent.params };
        }
      }
      last = suite;
      await delay(100);
    }
    throw new Error(`journal never exposed a ready snapshot for slot ${slot}: ${last ? 'records=' + last.records.length : 'no journal'}`);
  }

  async function sendUntilApplied(slot, applied) {
    let last;
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      const planned = await planFromJournal(slot, (snapshot) => {
        if (slot === 0) return snapshot.serverSlots[0]?.count === 5;
        return snapshot.serverSlots[0] === null && snapshot.cursor?.count === 5;
      });
      last = planned;
      note('click-planned', {
        slot,
        attempt,
        stateId: planned.stateId,
        prediction: planned.plan.prediction,
        packet: planned.params,
        before: {
          slots0: planned.snapshot.slots[0] && { id: planned.snapshot.slots[0].id, count: planned.snapshot.slots[0].count },
          slots2: planned.snapshot.slots[2] && { id: planned.snapshot.slots[2].id, count: planned.snapshot.slots[2].count },
          cursor: planned.snapshot.cursor && { id: planned.snapshot.cursor.id, count: planned.snapshot.cursor.count },
          pending: planned.snapshot.pending.length,
        },
      });
      bot._client.write('window_click', planned.params);
      const ok = await waitFor(`slot ${slot} to update`, applied, 4000).then(
        () => true,
        () => false,
      );
      if (ok) return planned;
    }
    throw new Error(`server did not apply click on slot ${slot}: ${JSON.stringify(last?.params)}`);
  }

  const click1 = await sendUntilApplied(0, () => botWindow.slots[0] === null);
  note('click1-applied', { stateId: click1.stateId, params: click1.params });
  await delay(350);

  const click2 = await sendUntilApplied(2, () => botWindow.slots[2]?.name === 'stone' && botWindow.slots[2]?.count === 5);
  note('click2-applied', { stateId: click2.stateId, params: click2.params });
  await delay(350);

  assert.equal(botWindow.slots[0], null, 'chest slot 0 should be empty after moving the stack');
  assert.equal(botWindow.slots[2]?.name, 'stone', 'chest slot 2 should hold the moved stone');
  assert.equal(botWindow.slots[2]?.count, 5, 'chest slot 2 should hold all five stone');
  note('session-final-window', {
    windowId: botWindow.id,
    slot0: botWindow.slots[0],
    slot2: botWindow.slots[2] && { name: botWindow.slots[2].name, count: botWindow.slots[2].count },
    serverSlots: botWindow.slots.length,
  });

  bot.quit('suite_done');
  bot = undefined;
  await delay(500);
  await proxy.stop();
  proxy = undefined;

  // Server oracle: a second, unproxied client confirms the chest contents
  // survived the session (this is the only proof that matters).
  const oracle = mineflayer.createBot({
    host: '127.0.0.1',
    port: PAPER_PORT,
    username: 'OracleBot',
    auth: 'offline',
    version: VERSION,
    hideErrors: true,
  });
  oracle.on('error', (error) => console.error('oracle error', error.message));
  await new Promise((resolveSpawn, rejectSpawn) => {
    oracle.once('spawn', resolveSpawn);
    oracle.once('error', rejectSpawn);
  });
  await delay(300);
  await paper.command(`tp OracleBot ${x + 0.5} ${y} ${z + 0.5} -90 0`);
  await paper.command('clear OracleBot');
  await delay(600);
  const oracleChest = oracle.blockAt(new Vec3(chestPosition.x, chestPosition.y, chestPosition.z));
  assert.equal(oracleChest?.name, 'chest', 'oracle should see the chest block');
  const oracleWindow = await oracle.openContainer(oracleChest);
  await delay(300);
  assert.equal(oracleWindow.slots[0], null, 'server oracle slot 0 should be empty');
  assert.equal(oracleWindow.slots[2]?.name, 'stone', 'server oracle slot 2 should hold stone');
  assert.equal(oracleWindow.slots[2]?.count, 5, 'server oracle slot 2 should hold five stone');
  const oracleSlots = oracleWindow.slots.slice();
  note('server-oracle', {
    windowId: oracleWindow.id,
    slot0: oracleWindow.slots[0],
    slot2: oracleWindow.slots[2] && { name: oracleWindow.slots[2].name, count: oracleWindow.slots[2].count },
    serverSlots: oracleWindow.slots.length,
  });
  oracle.quit('oracle_done');
  await delay(300);

  const journalFile = latestJournal();
  assert.ok(journalFile, 'journal file must exist after the session');
  evidence.journalPath = journalFile;
  const suite = toSuiteJournal(readJournal(journalFile));
  note('journal-loaded', {
    path: journalFile,
    records: suite.records.length,
    header: suite.header,
  });

  // ---------------------------------------------------------------------
  // packet-journal -> window-audit: replay the full session.
  // ---------------------------------------------------------------------
  const clickStates = [];
  const { audit, ingested } = replay(suite, (record, liveAudit) => {
    if (record.stream !== 'observed' || record.dir !== 'c2s' || record.name !== 'window_click') return;
    const before = liveAudit.snapshot(record.payload.windowId);
    clickStates.push({ record, before });
  });
  // Record after-states by replaying again and snapshotting immediately after each click.
  {
    const cap = resolveCapabilities(VERSION);
    const live = new WindowAudit({ version: VERSION, timers: 'manual', now: () => 0 });
    let index = 0;
    for (const record of suite.records) {
      if (record.v !== 'suite.packet/1') continue;
      ingestSuiteRecord(live, cap, record);
      if (record.stream === 'observed' && record.dir === 'c2s' && record.name === 'window_click') {
        clickStates[index].after = live.snapshot(record.payload.windowId);
        index += 1;
      }
    }
  }

  note('audit-replayed', {
    ingested,
    clicks: clickStates.map((state) => ({
      stateId: state.record.payload.stateId,
      slot: state.record.payload.slot,
      before: state.before && {
        slot0: state.before.slots[0],
        slot2: state.before.slots[2],
        cursor: state.before.cursor,
      },
      after: state.after && {
        slot0: state.after.slots[0],
        slot2: state.after.slots[2],
        cursor: state.after.cursor,
      },
    })),
    stats: audit.stats(),
    diagnostics: audit.diagnostics().map((diagnostic) => diagnostic.code),
  });

  assert.ok(audit.stats().byOutcome.accepted >= 2, 'audit should settle both clicks as accepted');
  assert.equal(audit.ghosts().length, 0, 'audit should have no unresolved ghost items');
  assert.equal(
    audit.stats().ghostsOpened,
    audit.stats().ghostsResolved,
    'transient set-slot ghosts should be resolved by the following full-content update',
  );
  assert.equal(audit.stats().byOutcome.resynced, 0, 'audit should not resync clicks');

  const allowedDiagnostics = new Set(['STALE_CLICK_STATE']);
  const unexpected = audit.diagnostics().filter((diagnostic) => !allowedDiagnostics.has(diagnostic.code));
  assert.deepEqual(
    unexpected.map((diagnostic) => diagnostic.code),
    [],
    'only per-window stateId diagnostics are allowed',
  );

  // Final audit snapshot: the chest window keeps the server state.
  const windows = audit.windows();
  const open = windows.filter((window) => window.open && window.id !== 0);
  assert.equal(open.length, 1, 'exactly one chest window should remain open');
  const finalSnapshot = audit.snapshot(open[0].id);
  assert.ok(finalSnapshot, 'final snapshot must exist');
  assert.equal(finalSnapshot.serverSlots[0], null, 'audit final slot 0 should be empty');
  assert.equal(finalSnapshot.serverSlots[2]?.id, 1, 'audit final slot 2 should contain stone');
  assert.equal(finalSnapshot.serverSlots[2]?.count, 5, 'audit final slot 2 should contain five stone');

  // Compare the audit snapshot to the independent server oracle.
  assert.deepEqual(
    auditItems(finalSnapshot.serverSlots.slice(0, 27)),
    mineflayerItems(oracleSlots.slice(0, 27)),
    'audit final container slots must equal the unproxied server oracle chest',
  );

  // ---------------------------------------------------------------------
  // packet-mutator -> recorded clicks: rebuild each click from the audit
  // state and compare the packet the server actually accepted.
  // ---------------------------------------------------------------------
  const comparisons = clickStates.map(({ record, before, after }) => {
    assert.ok(before, 'audit must have a before snapshot for every click');
    assert.ok(after, 'audit must have an after snapshot for every click');
    const { plan } = buildPlan(before, record.payload.stateId, record.payload.slot);
    assert.equal(plan.prediction, 'exact', 'replayed click must reproduce an exact prediction');
    const intent = plan.intents?.[0] ?? plan.packets?.[0];
    assert.ok(intent, 'replayed plan must contain a packet');

    assert.equal(intent.params.windowId, record.payload.windowId, 'windowId mismatch');
    assert.equal(intent.params.slot, record.payload.slot, 'slot mismatch');
    assert.equal(intent.params.mouseButton, record.payload.mouseButton, 'button mismatch');
    assert.equal(intent.params.mode, record.payload.mode, 'mode mismatch');
    assert.equal(intent.params.stateId, record.payload.stateId, 'stateId mismatch');
    assert.deepEqual(
      wireItems(intent.params.changedSlots?.map((entry) => entry.item)),
      wireItems(record.payload.changedSlots?.map((entry) => entry.item)),
      'changedSlots mismatch',
    );
    assert.deepEqual(
      wireItem(intent.params.cursorItem),
      wireItem(record.payload.cursorItem),
      'cursorItem mismatch',
    );

    const predicted = plan.click.after;
    assert.ok(predicted, 'plan must expose its predicted snapshot');
    assert.deepEqual(
      pmItems(predicted.slots),
      auditItems(after.slots),
      'mutator predicted slots must equal audit client slots after the click',
    );
    assert.deepEqual(
      predicted.cursor ? { id: predicted.cursor.itemId, count: predicted.cursor.count } : null,
      after.cursor ? { id: after.cursor.id, count: after.cursor.count } : null,
      'mutator predicted cursor must equal audit cursor after the click',
    );

    return {
      slot: record.payload.slot,
      stateId: record.payload.stateId,
      prediction: plan.prediction,
      packet: intent.params,
      predicted: {
        slot0: predicted.slots[0],
        slot2: predicted.slots[2],
        cursor: predicted.cursor,
      },
    };
  });
  note('mutator-matches', comparisons);

  // ---------------------------------------------------------------------
  // protocol-proxy journal adapter: suite/1 -> journal -> suite/1.
  // ---------------------------------------------------------------------
  const roundTrip = toSuiteJournal(fromSuiteJournal(suite));
  const observed = (records) =>
    records.filter((record) => record.v === 'suite.packet/1' && record.stream === 'observed');
  assert.equal(observed(roundTrip.records).length, observed(suite.records).length, 'round-trip observed count mismatch');
  const originalClicks = observed(suite.records).filter((record) => record.name === 'window_click');
  const roundTripClicks = observed(roundTrip.records).filter((record) => record.name === 'window_click');
  assert.deepEqual(
    roundTripClicks.map((record) => ({ dir: record.dir, name: record.name, payload: record.payload })),
    originalClicks.map((record) => ({ dir: record.dir, name: record.name, payload: record.payload })),
    'round-trip click payloads mismatch',
  );
  note('proxy-round-trip', {
    observed: observed(roundTrip.records).length,
    clicks: roundTripClicks.length,
  });

  evidence.passed = true;
  evidence.finishedAt = new Date().toISOString();
  evidence.summary = {
    journalRecords: suite.records.length,
    auditIngested: ingested,
    auditStats: audit.stats(),
    acceptedClicks: comparisons.length,
    finalWindowId: finalSnapshot.id,
    finalSlot0: finalSnapshot.serverSlots[0],
    finalSlot2: finalSnapshot.serverSlots[2],
  };
  writeFileSync(RESULT_PATH, `${JSON.stringify(evidence, null, 2)}\n`);
  console.log('ACCEPTANCE PASSED');
  console.log(JSON.stringify(evidence.summary, null, 2));
  console.log(`evidence: ${RESULT_PATH}`);
} catch (error) {
  await captureFailure(error);
  console.error('ACCEPTANCE FAILED:', error);
  console.error(`paper tail:\n${paper.output.slice(-4000)}`);
  process.exitCode = 1;
} finally {
  if (bot) {
    try {
      bot.quit('cleanup');
    } catch {}
  }
  if (proxy) {
    try {
      await proxy.stop();
    } catch {}
  }
  try {
    await paper.stop();
  } catch {}
}
