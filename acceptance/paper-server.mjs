import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function ensurePaperConfig(dir, port) {
  mkdirSync(dir, { recursive: true });
  const eula = join(dir, 'eula.txt');
  if (!existsSync(eula)) writeFileSync(eula, 'eula=true\n');

  const properties = {
    'server-port': String(port),
    'online-mode': 'false',
    'enforce-secure-profile': 'false',
    'level-name': 'world',
    'level-type': 'minecraft:flat',
    'generate-structures': 'false',
    'spawn-protection': '0',
    'view-distance': '4',
    'simulation-distance': '4',
    'max-players': '4',
    motd: 'suite acceptance',
    gamemode: 'survival',
    difficulty: 'peaceful',
    'allow-nether': 'false',
    'enable-command-block': 'false',
    'sync-chunk-writes': 'false',
    'pause-when-empty-seconds': '0',
    'network-compression-threshold': '256',
  };
  writeFileSync(
    join(dir, 'server.properties'),
    `${Object.entries(properties)
      .map(([key, value]) => `${key}=${value}`)
      .join('\n')}\n`,
  );
}

/**
 * Spawn a Paper server and expose its console.
 *
 * The acceptance runner owns the process so it can place the fixture chest,
 * teleport the bot, and stop the server without a plugin or RCON.
 */
export async function startPaper({ dir, port, jarPath, log = false, memory = '1G', javaPath = 'java' }) {
  ensurePaperConfig(dir, port);

  const child = spawn(
    javaPath,
    [`-Xms512M`, `-Xmx${memory}`, '-jar', jarPath, '--nogui'],
    { cwd: dir, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true },
  );

  let output = '';
  let exited = false;
  const exitPromise = new Promise((resolve) => {
    child.once('exit', (code) => {
      exited = true;
      resolve(code);
    });
  });

  const append = (chunk) => {
    const text = chunk.toString();
    output += text;
    if (log) process.stdout.write(text.replace(/^/gm, '[paper] '));
  };
  child.stdout.on('data', append);
  child.stderr.on('data', append);
  child.on('error', (error) => {
    output += `\n[spawn error] ${error.message}\n`;
  });

  async function waitFor(pattern, timeoutMs = 300_000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (pattern.test(output)) return output;
      if (exited) throw new Error(`Paper exited before matching ${pattern}`);
      await delay(100);
    }
    throw new Error(`Timed out waiting for ${pattern}\n${output.slice(-4000)}`);
  }

  async function command(command) {
    if (exited) throw new Error('Paper is not running');
    child.stdin.write(`${command}\n`);
    await delay(75);
  }

  async function stop() {
    if (exited) return;
    child.stdin.write('stop\n');
    const code = await Promise.race([exitPromise, delay(30_000).then(() => 'timeout')]);
    if (code === 'timeout' && !exited) {
      child.kill();
      await exitPromise;
    }
  }

  return {
    child,
    waitFor,
    command,
    stop,
    get output() {
      return output;
    },
    get exited() {
      return exited;
    },
  };
}
