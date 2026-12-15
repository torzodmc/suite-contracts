import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { delay, startPaper } from './paper-server.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const require = createRequire(join(ROOT, 'repos/protocol-proxy/package.json'));
const mc = require('minecraft-protocol');

const PAPER_DIR = join(ROOT, 'paper/1.21.4');
const PAPER_PORT = 25579;

function itemText(item) {
  if (!item || (item.itemCount ?? item.count ?? 0) === 0) return 'empty';
  return `${item.itemId ?? item.id}x${item.itemCount ?? item.count}`;
}

const paper = await startPaper({
  dir: PAPER_DIR,
  port: PAPER_PORT,
  jarPath: join(PAPER_DIR, 'paper.jar'),
  log: process.env.PAPER_LOG === '1',
});

try {
  await paper.waitFor(/Done \(/);
  console.log('paper ready');

  const client = mc.createClient({
    host: '127.0.0.1',
    port: PAPER_PORT,
    version: '1.21.4',
    username: 'SmokeBot',
    auth: 'offline',
    keepAlive: true,
    hideErrors: true,
  });
  client.on('error', (error) => console.error('client error', error.message));

  let windowId = null;
  let stateId = null;
  let contents = null;
  let pos = null;
  const slots = [];
  client.on('packet', (data, meta) => {
    if (meta.state !== 'play') return;
    if (meta.name === 'position') {
      pos = { x: data.x, y: data.y, z: data.z };
      console.log('position', pos);
    }
    if (meta.name === 'open_window') {
      windowId = data.windowId;
      console.log('open_window', data.windowId, data.inventoryType);
    }
    if (meta.name === 'window_items' && data.windowId !== 0) {
      contents = data;
      stateId = data.stateId;
      console.log('window_items', data.windowId, data.stateId, data.items.length, 'slot0', itemText(data.items[0]));
    }
    if (meta.name === 'set_slot') {
      slots.push(data);
      console.log('set_slot', data.windowId, data.slot, itemText(data.item));
    }
  });

  await new Promise((resolveLogin, rejectLogin) => {
    client.once('login', resolveLogin);
    client.once('error', rejectLogin);
  });
  console.log('client logged in');

  // Wait until the server has sent the initial position and the player has landed.
  for (let i = 0; i < 200 && pos === null; i += 1) await delay(50);
  if (pos === null) throw new Error('no position packet after login');
  let last = { ...pos };
  for (let i = 0; i < 100; i += 1) {
    await delay(100);
    if (Math.abs(pos.x - last.x) < 0.001 && Math.abs(pos.y - last.y) < 0.001 && Math.abs(pos.z - last.z) < 0.001) break;
    last = { ...pos };
  }

  const p = pos;
  const x = Math.floor(p.x);
  const y = Math.floor(p.y);
  const z = Math.floor(p.z);
  console.log('bot at', JSON.stringify(p), 'block', x, y, z);

  await paper.command(`fill ${x - 2} ${y - 1} ${z - 2} ${x + 2} ${y - 1} ${z + 2} minecraft:stone`);
  await paper.command(`fill ${x - 2} ${y} ${z - 2} ${x + 2} ${y + 2} ${z + 2} minecraft:air`);
  await paper.command(`tp SmokeBot ${x + 0.5} ${y} ${z + 0.5} -90 0`);
  await delay(300);
  await paper.command(`setblock ${x + 1} ${y} ${z} minecraft:chest`);
  await paper.command(`item replace block ${x + 1} ${y} ${z} container.0 with minecraft:stone 5`);
  await paper.command(`tp SmokeBot ${x + 0.5} ${y} ${z + 0.5} -90 0`);
  await delay(300);

  const chest = { x: x + 1, y, z };
  client.write('block_place', {
    hand: 0,
    location: chest,
    direction: 4, // west face faces the bot, which stands to the west
    cursorX: 0.5,
    cursorY: 0.5,
    cursorZ: 0.5,
    insideBlock: false,
    worldBorderHit: false,
    sequence: 1,
  });
  console.log('block_place sent at', chest);

  const deadline = Date.now() + 10_000;
  while (contents === null || windowId === null) {
    if (Date.now() > deadline) {
      console.error(paper.output.slice(-4000));
      throw new Error('timed out waiting for chest contents');
    }
    await delay(50);
  }

  const click = {
    windowId,
    stateId,
    slot: 0,
    mouseButton: 0,
    mode: 0,
    changedSlots: [],
    cursorItem: { itemCount: 0 },
  };
  client.write('window_click', click);
  console.log('window_click sent', JSON.stringify(click));
  await delay(1000);

  console.log('set_slot count', slots.length);
  console.log('clicked window', windowId, 'state', stateId);
  client.end('smoke_done');
  await delay(300);
} finally {
  await paper.stop();
}
