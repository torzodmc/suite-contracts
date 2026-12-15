/**
 * Observational probe for 1.21.11: can a vanilla mineflayer client open a chest
 * and will the server accept a safe-encoded (no hasher) pickup click?
 *
 * This is a capability probe, not the suite/1 acceptance path. It exists to
 * confirm that 1.21.5+ stays observational: no exact slot prediction is made.
 */
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { delay, startPaper } from './paper-server.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const require = createRequire(join(ROOT, 'repos/packet-journal/package.json'));
const mineflayer = require('mineflayer');
const { Vec3 } = require('vec3');

const VERSION = '1.21.11';
const PAPER_DIR = join(ROOT, `paper/${VERSION}`);
const PAPER_PORT = 25580;

const paper = await startPaper({
  dir: PAPER_DIR,
  port: PAPER_PORT,
  jarPath: join(PAPER_DIR, 'paper.jar'),
  log: process.env.PAPER_LOG === '1',
});

let bot;
try {
  await paper.waitFor(/Done \(/);
  console.log('paper ready');

  bot = mineflayer.createBot({
    host: '127.0.0.1',
    port: PAPER_PORT,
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
  console.log('bot spawned at', bot.entity.position.toString());
  await delay(500);

  const p = bot.entity.position;
  const x = Math.floor(p.x);
  const y = Math.floor(p.y);
  const z = Math.floor(p.z);
  await paper.command(`fill ${x - 2} ${y - 1} ${z - 2} ${x + 2} ${y - 1} ${z + 2} minecraft:stone`);
  await paper.command(`fill ${x - 2} ${y} ${z - 2} ${x + 2} ${y + 2} ${z + 2} minecraft:air`);
  await paper.command(`tp ObserveBot ${x + 0.5} ${y} ${z + 0.5} -90 0`);
  await paper.command(`setblock ${x + 1} ${y} ${z} minecraft:chest`);
  await paper.command(`item replace block ${x + 1} ${y} ${z} container.0 with minecraft:stone 5`);
  await delay(600);

  const chest = bot.blockAt(new Vec3(x + 1, y, z));
  console.log('chest block', chest?.name);
  const window = await bot.openContainer(chest);
  console.log('window', window.type, window.slots.length, 'slot0', window.slots[0]?.name, window.slots[0]?.count);
  if (window.slots[0]?.name !== 'stone' || window.slots[0]?.count !== 5) {
    throw new Error('chest slot 0 did not contain 5 stone');
  }

  // Send mineflayer's own click (it encodes the version's hashed slot form).
  await bot.clickWindow(0, 0, 0);
  await delay(1000);
  console.log('after click slot0', window.slots[0]?.name, window.slots[0]?.count);
  console.log('after click slot2', window.slots[2]?.name, window.slots[2]?.count);
  if (window.slots[0] !== null && window.slots[0] !== undefined) {
    throw new Error('server did not accept the hashed pickup click');
  }
  await bot.clickWindow(2, 0, 0);
  await delay(1000);
  console.log('after place slot2', window.slots[2]?.name, window.slots[2]?.count);
  if (window.slots[2]?.name !== 'stone' || window.slots[2]?.count !== 5) {
    throw new Error('server did not accept the hashed place click');
  }

  console.log('OBSERVATIONAL PROBE PASSED');
} finally {
  if (bot) bot.quit('probe_done');
  await paper.stop();
}
