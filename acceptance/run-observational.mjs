/**
 * Observational acceptance for 1.21.11 (protocol 774).
 *
 * 1.21.5+ encodes click changed-slots as CRC32C component hashes. Without a
 * ComponentHasher, packet-mutator must not claim exact slot prediction: the
 * plan is server-authoritative and the suite/1 click intent is `safe`.
 *
 * This runner proves the observation path against a real Paper 1.21.11:
 *   packet-journal  -> live suite/1 records through protocol-proxy
 *   window-audit    -> reconstructs the chest and records the click states
 *   packet-mutator  -> builds a safe click (no hasher), never an exact one
 *   protocol-proxy  -> transports the safe click
 *   Paper           -> applies it, proving the safe encoding is accepted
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
const { toSuiteJournal } = await import(`${PP}/journal/contract.js`);
const { defaultConfig } = await import(`${PP}/config/schema.js`);
const { createProxy } = await import(`${PP}/factory.js`);
const { createLogger } = await import(`${PP}/core/logger.js`);
const { WindowAudit, ingestSuiteRecord } = await import(WA_CORE);
const { resolveCapabilities } = await import(WA_PROTO);
const { createProfile, createSession, createClickAction, toClickIntent } = await import(PM);

const VERSION = '1.21.11';
const PAPER_PORT = 25580;
const RUN_ID = new Date().toISOString().replace(/[:.]/g, '-');
const OUT_DIR = join(ROOT, 'contracts/acceptance/artifacts', `observational-${RUN_ID}`);
const JOURNAL_DIR = join(OUT_DIR, 'journal');
const RESULT_PATH = join(OUT_DIR, 'result.json');
mkdirSync(JOURNAL_DIR, { recursive: true });
const rulesPath = join(OUT_DIR, 'rules.yml');
writeFileSync(rulesPath, 'schemaVersion: 1\nrules: []\n');

const evidence = {
  contract: 'suite/1',
  mode: 'observational',
  version: VERSION,
  protocol: 774,
  exactClickPrediction: false,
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

async function waitFor(label, predicate, timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return true;
    await delay(100);
  }
  throw new Error(`timed out waiting for ${label}`);
}

const caps = resolveCapabilities(VERSION);
assert.equal(caps.exactClickPrediction, false, '1.21.11 must never claim exact click prediction');
note('capability-gate', {
  protocol: caps.protocolVersion,
  exactClickPrediction: caps.exactClickPrediction,
  clickSlotShape: caps.clickSlotShape,
});

const paper = await startPaper({
  dir: join(ROOT, `paper/${VERSION}`),
  port: PAPER_PORT,
  jarPath: join(ROOT, `paper/${VERSION}/paper.jar`),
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
  config.proxy.auth.username = 'ObserveBot';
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
    username: 'ObserveBot',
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
  await paper.command(`tp ObserveBot ${x + 0.5} ${y} ${z + 0.5} -90 0`);
  await paper.command('clear ObserveBot');
  await paper.command(`setblock ${x + 1} ${y} ${z} minecraft:chest`);
  await paper.command(`item replace block ${x + 1} ${y} ${z} container.0 with minecraft:stone 5`);
  await delay(600);

  const chest = bot.blockAt(new Vec3(x + 1, y, z));
  assert.equal(chest?.name, 'chest', 'chest block should be loaded client-side');
  botWindow = await bot.openContainer(chest);
  await delay(300);
  assert.equal(botWindow.slots[0]?.name, 'stone', 'chest slot 0 should start with stone');
  assert.equal(botWindow.slots[0]?.count, 5, 'chest slot 0 should start with 5 stone');
  note('chest-opened', {
    windowId: botWindow.id,
    slot0: { name: botWindow.slots[0]?.name, count: botWindow.slots[0]?.count },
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
          assert.equal(plan.prediction, 'server', `1.21.11 click on slot ${slot} must be server-authoritative`);
          assert.deepEqual(plan.intents[0]?.params.changedSlots, [], 'safe mode must send no changedSlots');
          assert.equal(plan.intents[0]?.params.cursorItem, null, 'safe mode must send a null cursorItem');
          assert.ok(
            plan.warnings.some((warning) => warning.code === 'HASHED_CLICK_SAFE_MODE'),
            'hashed safe mode warning must be present',
          );
          const intent = toClickIntent(plan, { sessionId: `observational-${RUN_ID}`, at: Date.now() });
          assert.equal(intent.prediction.kind, 'safe', 'suite/1 intent must be safe, not exact');
          assert.equal(intent.prediction.basis, 'none');
          return { suite, audit, snapshot, stateId, plan, params: plan.intents[0].params, intent };
        }
      }
      last = suite;
      await delay(100);
    }
    throw new Error(
      `journal never exposed a ready snapshot for slot ${slot}: ${last ? 'records=' + last.records.length : 'no journal'}`,
    );
  }

  async function sendUntilApplied(slot, applied) {
    let last;
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      const planned = await planFromJournal(slot, (snapshot) => {
        if (slot === 0) return snapshot.serverSlots[0]?.count === 5;
        return snapshot.serverSlots[0] === null;
      });
      last = planned;
      note('safe-click-planned', {
        slot,
        attempt,
        stateId: planned.stateId,
        prediction: planned.plan.prediction,
        intent: planned.intent.prediction.kind,
        packet: planned.params,
      });
      bot._client.write('window_click', planned.params);
      const ok = await waitFor(`slot ${slot} to update`, applied, 6000).then(
        () => true,
        () => false,
      );
      if (ok) return planned;
    }
    throw new Error(`server did not apply safe click on slot ${slot}: ${JSON.stringify(last?.params)}`);
  }

  const click1 = await sendUntilApplied(0, () => botWindow.slots[0] === null);
  note('safe-click1-applied', { stateId: click1.stateId, intent: click1.intent.prediction.kind });
  await delay(400);

  const click2 = await sendUntilApplied(
    2,
    () => botWindow.slots[2]?.name === 'stone' && botWindow.slots[2]?.count === 5,
  );
  note('safe-click2-applied', { stateId: click2.stateId, intent: click2.intent.prediction.kind });
  await delay(400);

  assert.equal(botWindow.slots[0], null, 'chest slot 0 should be empty');
  assert.equal(botWindow.slots[2]?.name, 'stone', 'chest slot 2 should hold stone');
  assert.equal(botWindow.slots[2]?.count, 5, 'chest slot 2 should hold five stone');
  const clientFinalSlots = botWindow.slots.slice();

  bot.quit('observational_done');
  bot = undefined;
  await delay(500);
  await proxy.stop();
  proxy = undefined;

  // Independent server oracle: a direct client re-reads the chest.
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
  const oracleChest = oracle.blockAt(new Vec3(x + 1, y, z));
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
  });
  oracle.quit('oracle_done');
  await delay(300);

  const journalFile = latestJournal();
  assert.ok(journalFile, 'journal file must exist after the session');
  evidence.journalPath = journalFile;
  const suite = toSuiteJournal(readJournal(journalFile));
  note('journal-loaded', { path: journalFile, records: suite.records.length });

  const clickStates = [];
  let auditStats;
  {
    const cap = resolveCapabilities(VERSION);
    const live = new WindowAudit({ version: VERSION, timers: 'manual', now: () => 0 });
    for (const record of suite.records) {
      if (record.v !== 'suite.packet/1') continue;
      const isClick = record.stream === 'observed' && record.dir === 'c2s' && record.name === 'window_click';
      if (isClick) clickStates.push({ record, before: live.snapshot(record.payload.windowId) });
      ingestSuiteRecord(live, cap, record);
      if (isClick) clickStates.at(-1).after = live.snapshot(record.payload.windowId);
    }
    note('audit-replayed', {
      stats: live.stats(),
      diagnostics: live.diagnostics().map((diagnostic) => diagnostic.code),
      windows: live.windows(),
    });

    // The safe clicks were accepted by the server (proven by the client and
    // independent oracle above), but their packets contain no slot diff for
    // window-audit to match. They may therefore remain pending rather than
    // being guessed into an `accepted`/`resynced` outcome. The audit's job in
    // observational mode is to preserve the authoritative server state without
    // inventing a prediction or ghost items.
    assert.equal(live.stats().clicksSent, clickStates.length, 'audit should record every safe click');
    assert.equal(live.stats().ghostsOpened, 0, 'audit should not open ghosts');
    assert.equal(live.stats().byOutcome.resynced, 0, 'audit should not invent a click correction');
    assert.equal(live.stats().byOutcome['timed-out'], 0, 'manual replay should not time out safe clicks');
    auditStats = live.stats();

    const open = live.windows().filter((window) => window.open && window.id !== 0);
    assert.equal(open.length, 1, 'exactly one chest window should remain open');
    const finalSnapshot = live.snapshot(open[0].id);
    assert.ok(finalSnapshot, 'final snapshot must exist');
    assert.equal(finalSnapshot.serverSlots[0], null, 'audit final slot 0 should be empty');
    assert.equal(finalSnapshot.serverSlots[2]?.id, 1, 'audit final slot 2 should contain stone');
    assert.equal(finalSnapshot.serverSlots[2]?.count, 5, 'audit final slot 2 should contain five stone');
    assert.deepEqual(
      finalSnapshot.serverSlots.slice(0, 27).map((item) => (item ? { id: item.id, count: item.count } : null)),
      oracleSlots.slice(0, 27).map((item) =>
        item && item.type !== null && item.count > 0 ? { id: item.type, count: item.count } : null,
      ),
      'audit final container slots must equal the direct server oracle',
    );

    // Every observed click must rebuild as safe, never exact.
    for (const state of clickStates) {
      assert.ok(state.before, 'click must have a before snapshot');
      assert.ok(state.after, 'click must have an after snapshot');
      const { plan } = buildPlan(state.before, state.record.payload.stateId, state.record.payload.slot);
      assert.equal(plan.prediction, 'server', 'observational click must not claim exact prediction');
      const intent = toClickIntent(plan, { sessionId: `observational-${RUN_ID}`, at: 0 });
      assert.equal(intent.prediction.kind, 'safe');
      assert.equal(intent.prediction.changedSlots.length, 0);
      assert.equal(intent.prediction.cursorItem, null);
    }
  }

  evidence.passed = true;
  evidence.finishedAt = new Date().toISOString();
  evidence.summary = {
    journalRecords: suite.records.length,
    serverAcceptedSafeClicks: clickStates.length,
    auditStats,
    exactClickPrediction: caps.exactClickPrediction,
    clickSlotShape: caps.clickSlotShape,
    finalWindowId: 1,
    finalSlot0: null,
    finalSlot2: { id: 1, count: 5 },
    clientFinalSlot2: clientFinalSlots[2] && { name: clientFinalSlots[2].name, count: clientFinalSlots[2].count },
  };
  writeFileSync(RESULT_PATH, `${JSON.stringify(evidence, null, 2)}\n`);
  console.log('OBSERVATIONAL ACCEPTANCE PASSED');
  console.log(JSON.stringify(evidence.summary, null, 2));
  console.log(`evidence: ${RESULT_PATH}`);
} catch (error) {
  evidence.failedAt = new Date().toISOString();
  evidence.error = error instanceof Error ? { message: error.message, stack: error.stack } : String(error);
  try {
    const file = latestJournal();
    if (file) evidence.journalPath = file;
  } catch {}
  writeFileSync(RESULT_PATH, `${JSON.stringify(evidence, null, 2)}\n`);
  console.error('OBSERVATIONAL ACCEPTANCE FAILED:', error);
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
