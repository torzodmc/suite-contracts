import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdirSync, writeFileSync } from 'node:fs';
import { delay, startPaper } from './paper-server.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const require = createRequire(join(ROOT, 'repos/packet-journal/package.json'));
const mineflayer = require('mineflayer');
const { Vec3 } = require('vec3');

const { defaultConfig } = await import('file:///E:/mineflayer/island-vault-plan/repos/protocol-proxy/dist/config/schema.js');
const { createProxy } = await import('file:///E:/mineflayer/island-vault-plan/repos/protocol-proxy/dist/factory.js');
const { createLogger } = await import('file:///E:/mineflayer/island-vault-plan/repos/protocol-proxy/dist/core/logger.js');

const PAPER_DIR = join(ROOT, 'paper/1.21.4');
const PAPER_PORT = 25579;
const OUT_DIR = join(ROOT, 'contracts/acceptance/artifacts/probe');
const JOURNAL_DIR = join(OUT_DIR, 'journal');

mkdirSync(OUT_DIR, { recursive: true });
mkdirSync(JOURNAL_DIR, { recursive: true });
const rulesPath = join(OUT_DIR, 'rules.yml');
writeFileSync(rulesPath, 'schemaVersion: 1\nrules: []\n');

const paper = await startPaper({
  dir: PAPER_DIR,
  port: PAPER_PORT,
  jarPath: join(PAPER_DIR, 'paper.jar'),
  log: process.env.PAPER_LOG === '1',
});
let proxy;
let bot;

try {
  await paper.waitFor(/Done \(/);
  console.log('paper ready');

  const config = defaultConfig();
  config.proxy.listen.host = '127.0.0.1';
  config.proxy.listen.port = 0;
  config.proxy.upstream.host = '127.0.0.1';
  config.proxy.upstream.port = PAPER_PORT;
  config.proxy.minecraft.version = '1.21.4';
  config.journal.enabled = true;
  config.journal.dir = JOURNAL_DIR;
  config.rules.files = [rulesPath];
  config.rules.watch = false;
  config.logging.level = 'silent';
  config.logging.format = 'json';

  const logger = createLogger({ level: 'silent', format: 'json' });
  proxy = await createProxy({ config, logger });
  const address = await proxy.start();
  console.log('proxy listening', address);

  bot = mineflayer.createBot({
    host: '127.0.0.1',
    port: address.port,
    username: 'ProxyChestBot',
    auth: 'offline',
    version: '1.21.4',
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
  await paper.command(`tp ProxyChestBot ${x + 0.5} ${y} ${z + 0.5} -90 0`);
  await paper.command(`setblock ${x + 1} ${y} ${z} minecraft:chest`);
  await paper.command(`item replace block ${x + 1} ${y} ${z} container.0 with minecraft:stone 5`);
  await delay(500);

  const window = await bot.openContainer(bot.blockAt(new Vec3(x + 1, y, z)));
  console.log('window', window.type, 'slot0', window.slots[0] && `${window.slots[0].name} x${window.slots[0].count}`);
  await bot.clickWindow(0, 0, 0);
  await delay(500);
  await bot.clickWindow(2, 0, 0);
  await delay(500);
  console.log('final slot2', window.slots[2] && `${window.slots[2].name} x${window.slots[2].count}`);

  bot.quit('probe_done');
  bot = undefined;
  await delay(500);
  await proxy.stop();
  proxy = undefined;

  const { readdirSync, statSync } = await import('node:fs');
  const files = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else files.push({ full, size: statSync(full).size });
    }
  };
  walk(JOURNAL_DIR);
  console.log('journal files', files);
} finally {
  if (bot) bot.quit('cleanup');
  if (proxy) await proxy.stop();
  await paper.stop();
}
