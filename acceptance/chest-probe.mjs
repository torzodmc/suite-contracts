import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { delay, startPaper } from './paper-server.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const require = createRequire(join(ROOT, 'repos/packet-journal/package.json'));
const mineflayer = require('mineflayer');
const { Vec3 } = require('vec3');

const PAPER_DIR = join(ROOT, 'paper/1.21.4');
const PAPER_PORT = 25579;

const paper = await startPaper({
  dir: PAPER_DIR,
  port: PAPER_PORT,
  jarPath: join(PAPER_DIR, 'paper.jar'),
  log: process.env.PAPER_LOG === '1',
});

try {
  await paper.waitFor(/Done \(/);
  console.log('paper ready');

  const bot = mineflayer.createBot({
    host: '127.0.0.1',
    port: PAPER_PORT,
    username: 'ChestBot',
    auth: 'offline',
    version: '1.21.4',
    hideErrors: true,
  });
  bot.on('error', (error) => console.error('bot error', error.message));
  bot.on('kicked', (reason) => console.error('kicked', reason));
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
  await paper.command(`tp ChestBot ${x + 0.5} ${y} ${z + 0.5} -90 0`);
  await paper.command(`setblock ${x + 1} ${y} ${z} minecraft:chest`);
  await paper.command(`item replace block ${x + 1} ${y} ${z} container.0 with minecraft:stone 5`);
  await delay(500);

  const pos = bot.entity.position;
  const chestVec = new Vec3(x + 1, y, z);
  const block = bot.blockAt(chestVec);
  console.log('chest block', block && block.name, 'bot at', pos.toString());
  const window = await bot.openContainer(block);
  console.log('window opened', window.type, window.slots.length, 'slot0', window.slots[0]);

  const slot0 = window.slots[0];
  console.log('slot0', slot0 && `${slot0.name} x${slot0.count}`);
  await bot.clickWindow(0, 0, 0);
  await delay(1000);
  console.log('after click slot0', window.slots[0] && `${window.slots[0].name} x${window.slots[0].count}`);
  console.log('after click slot2', window.slots[2] && `${window.slots[2].name} x${window.slots[2].count}`);
  await bot.clickWindow(2, 0, 0);
  await delay(1000);
  console.log('after place slot2', window.slots[2] && `${window.slots[2].name} x${window.slots[2].count}`);

  bot.quit('probe_done');
  await delay(300);
} finally {
  await paper.stop();
}
