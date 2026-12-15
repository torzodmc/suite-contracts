import { CAPABILITIES_CONTRACT } from './capabilities.js';
import { CLICK_CONTRACT } from './click.js';
import { ITEM_CONTRACT } from './item.js';
import { FOOTER_CONTRACT, MARKER_CONTRACT } from './marker.js';
import { PACKET_CONTRACT, SESSION_CONTRACT } from './packet.js';
import { WINDOW_CONTRACT } from './window.js';
import { isJsonValue } from './json.js';

export interface ValidationResult {
  ok: boolean;
  errors: string[];
}

type Obj = Record<string, unknown>;

const DIRECTIONS = new Set(['c2s', 's2c']);
const STATES = new Set(['handshake', 'status', 'login', 'configuration', 'play']);
const STREAMS = new Set(['observed', 'effective', 'synthetic']);
const ORIGINS = new Set(['client', 'server', 'rule', 'mutator', 'replay', 'synthetic']);
const MARKER_KINDS = new Set([
  'marker',
  'session',
  'audit',
  'mutation',
  'annotation',
  'drop',
  'error',
  'metrics',
]);
const PREDICTION_KINDS = new Set(['exact', 'safe', 'none']);
const PREDICTION_BASES = new Set(['simulated', 'client-echo', 'hashed', 'none']);

function isObj(value: unknown): value is Obj {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isNonNegativeInteger(value: unknown): value is number {
  return Number.isInteger(value) && (value as number) >= 0;
}

function check(
  errors: string[],
  condition: boolean,
  path: string,
  message: string,
): void {
  if (!condition) errors.push(`${path}: ${message}`);
}

function validateItemAt(value: unknown, path: string, errors: string[]): void {
  if (!isObj(value)) {
    errors.push(`${path}: must be an object`);
    return;
  }
  check(errors, value.v === ITEM_CONTRACT, `${path}.v`, `must be "${ITEM_CONTRACT}"`);
  check(errors, isNonNegativeInteger(value.itemId), `${path}.itemId`, 'must be a non-negative integer');
  check(errors, isNonNegativeInteger(value.count) && value.count > 0, `${path}.count`, 'must be a positive integer');
  if (value.itemKey !== undefined) {
    check(errors, isNonEmptyString(value.itemKey), `${path}.itemKey`, 'must be a non-empty string');
  }
  if (value.nbt !== undefined) {
    check(errors, isJsonValue(value.nbt), `${path}.nbt`, 'must be canonical JSON');
  }
  if (value.components !== undefined) {
    if (!isObj(value.components)) {
      errors.push(`${path}.components: must be an object`);
      return;
    }
    const added = value.components.added;
    const removed = value.components.removed;
    if (added !== undefined) {
      if (!Array.isArray(added)) {
        errors.push(`${path}.components.added: must be an array`);
      } else {
        added.forEach((entry, index) => {
          const entryPath = `${path}.components.added[${index}]`;
          if (!isObj(entry)) {
            errors.push(`${entryPath}: must be an object`);
            return;
          }
          check(errors, isNonEmptyString(entry.type), `${entryPath}.type`, 'must be a non-empty string');
          check(
            errors,
            entry.data !== undefined || entry.hash !== undefined,
            `${entryPath}`,
            'must carry data or hash',
          );
          if (entry.data !== undefined) {
            check(errors, isJsonValue(entry.data), `${entryPath}.data`, 'must be canonical JSON');
          }
          if (entry.hash !== undefined) {
            check(
              errors,
              typeof entry.hash === 'string' && /^[0-9a-f]{8}$/.test(entry.hash),
              `${entryPath}.hash`,
              'must be 8 lowercase hex characters',
            );
          }
        });
      }
    }
    if (removed !== undefined) {
      check(
        errors,
        Array.isArray(removed) && removed.every((entry) => isNonEmptyString(entry)),
        `${path}.components.removed`,
        'must be an array of namespaced ids',
      );
    }
  }
}

export function validateCanonicalItem(value: unknown): ValidationResult {
  const errors: string[] = [];
  validateItemAt(value, 'item', errors);
  return { ok: errors.length === 0, errors };
}

export function validateSessionHeader(value: unknown): ValidationResult {
  const errors: string[] = [];
  if (!isObj(value)) return { ok: false, errors: ['header: must be an object'] };

  check(errors, value.v === SESSION_CONTRACT, 'header.v', `must be "${SESSION_CONTRACT}"`);
  check(errors, isNonEmptyString(value.sessionId), 'header.sessionId', 'must be a non-empty string');
  check(errors, isNonEmptyString(value.startedAt), 'header.startedAt', 'must be an ISO-8601 string');
  check(errors, value.timeUnit === 'ms', 'header.timeUnit', 'must be "ms"');
  check(errors, isNonEmptyString(value.minecraftVersion), 'header.minecraftVersion', 'must be a string');
  check(
    errors,
    value.protocolVersion === null || isNonNegativeInteger(value.protocolVersion),
    'header.protocolVersion',
    'must be null or a non-negative integer',
  );
  check(
    errors,
    isNonEmptyString(value.direction) &&
      (value.direction === 'both' || DIRECTIONS.has(value.direction)),
    'header.direction',
    'must be "both", "c2s", or "s2c"',
  );
  check(
    errors,
    value.recording === 'all' || value.recording === 'containers' || value.recording === 'custom',
    'header.recording',
    'must be "all", "containers", or "custom"',
  );

  const generator = value.generator;
  check(
    errors,
    isObj(generator) && isNonEmptyString(generator.name) && isNonEmptyString(generator.version),
    'header.generator',
    'must carry name and version',
  );

  if (value.connection !== undefined) {
    const connection = value.connection;
    check(errors, isObj(connection), 'header.connection', 'must be an object');
    if (isObj(connection)) {
      for (const key of ['remote', 'local', 'username'] as const) {
        if (connection[key] !== undefined) {
          check(errors, typeof connection[key] === 'string', `header.connection.${key}`, 'must be a string');
        }
      }
    }
  }

  if (value.redaction !== undefined) {
    const redaction = value.redaction;
    check(errors, isObj(redaction), 'header.redaction', 'must be an object');
    if (isObj(redaction)) {
      check(
        errors,
        redaction.level === 'none' || redaction.level === 'default' || redaction.level === 'strict',
        'header.redaction.level',
        'must be "none", "default", or "strict"',
      );
      check(
        errors,
        Array.isArray(redaction.fields) && redaction.fields.every((entry) => typeof entry === 'string'),
        'header.redaction.fields',
        'must be an array of strings',
      );
    }
  }

  return { ok: errors.length === 0, errors };
}

export function validatePacketRecord(value: unknown): ValidationResult {
  const errors: string[] = [];
  if (!isObj(value)) return { ok: false, errors: ['packet: must be an object'] };

  check(errors, value.v === PACKET_CONTRACT, 'packet.v', `must be "${PACKET_CONTRACT}"`);
  check(errors, isNonNegativeInteger(value.seq), 'packet.seq', 'must be a non-negative integer');
  check(errors, isFiniteNumber(value.t) && value.t >= 0, 'packet.t', 'must be a non-negative number of milliseconds');
  check(errors, DIRECTIONS.has(String(value.dir)), 'packet.dir', 'must be "c2s" or "s2c"');
  check(errors, STATES.has(String(value.state)), 'packet.state', 'is not a protocol state');
  check(errors, isNonEmptyString(value.name), 'packet.name', 'must be a non-empty string');
  check(errors, isJsonValue(value.payload), 'packet.payload', 'must be canonical JSON');
  check(errors, STREAMS.has(String(value.stream)), 'packet.stream', 'must be observed, effective, or synthetic');
  check(errors, ORIGINS.has(String(value.origin)), 'packet.origin', 'is not a known origin');
  check(errors, typeof value.replayable === 'boolean', 'packet.replayable', 'must be a boolean');

  if (value.t === undefined || value.seq === undefined) {
    // already reported above
  }
  if (value.raw !== undefined) {
    check(errors, isNonEmptyString(value.raw), 'packet.raw', 'must be base64 text');
  }
  if (value.rawComplete !== undefined) {
    check(errors, typeof value.rawComplete === 'boolean', 'packet.rawComplete', 'must be a boolean');
  }
  if (value.wall !== undefined) {
    check(errors, isNonEmptyString(value.wall), 'packet.wall', 'must be an ISO-8601 string');
  }
  if (value.annotations !== undefined) {
    check(errors, isObj(value.annotations), 'packet.annotations', 'must be an object');
  }
  check(
    errors,
    !(value.replayable === true && value.raw === undefined),
    'packet.replayable',
    'true requires raw bytes; decoded payloads alone are not byte-exact',
  );

  return { ok: errors.length === 0, errors };
}

export function validateCapabilityProfile(value: unknown): ValidationResult {
  const errors: string[] = [];
  if (!isObj(value)) return { ok: false, errors: ['capabilities: must be an object'] };

  check(errors, value.v === CAPABILITIES_CONTRACT, 'capabilities.v', `must be "${CAPABILITIES_CONTRACT}"`);
  check(errors, isNonEmptyString(value.minecraftVersion), 'capabilities.minecraftVersion', 'must be a string');
  check(errors, isNonNegativeInteger(value.protocolVersion), 'capabilities.protocolVersion', 'must be an integer');
  check(errors, typeof value.exactClickPrediction === 'boolean', 'capabilities.exactClickPrediction', 'must be a boolean');

  const window = value.window;
  check(errors, isObj(window), 'capabilities.window', 'must be an object');
  if (isObj(window)) {
    for (const key of ['stateId', 'changedSlots', 'cursorItem', 'legacyActionId'] as const) {
      check(errors, typeof window[key] === 'boolean', `capabilities.window.${key}`, 'must be a boolean');
    }
    check(
      errors,
      window.menuRegistry === 'none' || window.menuRegistry === 'numeric' || window.menuRegistry === 'registry',
      'capabilities.window.menuRegistry',
      'must be "none", "numeric", or "registry"',
    );
  }

  const items = value.items;
  check(errors, isObj(items), 'capabilities.items', 'must be an object');
  if (isObj(items)) {
    check(errors, items.shape === 'nbt' || items.shape === 'components', 'capabilities.items.shape', 'must be "nbt" or "components"');
    check(errors, typeof items.hashedClickSlots === 'boolean', 'capabilities.items.hashedClickSlots', 'must be a boolean');
    check(
      errors,
      items.componentHash === 'none' || items.componentHash === 'crc32c',
      'capabilities.items.componentHash',
      'must be "none" or "crc32c"',
    );
  }

  const packets = value.packets;
  check(errors, isObj(packets), 'capabilities.packets', 'must be an object');
  if (isObj(packets)) {
    for (const key of ['openWindow', 'closeWindow', 'content', 'setSlot', 'click'] as const) {
      check(errors, isNonEmptyString(packets[key]), `capabilities.packets.${key}`, 'must be a packet name');
    }
    for (const key of ['creativeSlot', 'transaction'] as const) {
      check(
        errors,
        packets[key] === null || isNonEmptyString(packets[key]),
        `capabilities.packets.${key}`,
        'must be a packet name or null',
      );
    }
  }

  check(
    errors,
    Array.isArray(value.limitations) && value.limitations.every((entry) => typeof entry === 'string'),
    'capabilities.limitations',
    'must be an array of strings',
  );

  return { ok: errors.length === 0, errors };
}

export function validateWindowSnapshot(value: unknown): ValidationResult {
  const errors: string[] = [];
  if (!isObj(value)) return { ok: false, errors: ['window: must be an object'] };

  check(errors, value.v === WINDOW_CONTRACT, 'window.v', `must be "${WINDOW_CONTRACT}"`);
  check(errors, isNonEmptyString(value.sessionId), 'window.sessionId', 'must be a non-empty string');
  check(errors, isNonNegativeInteger(value.revision), 'window.revision', 'must be a non-negative integer');
  check(errors, isFiniteNumber(value.at) && value.at >= 0, 'window.at', 'must be a non-negative number');
  check(errors, isNonNegativeInteger(value.windowId), 'window.windowId', 'must be a non-negative integer');
  check(errors, isNonEmptyString(value.menuType), 'window.menuType', 'must be a non-empty string');
  check(errors, isJsonValue(value.title), 'window.title', 'must be canonical JSON');
  check(errors, isNonNegativeInteger(value.slotCount), 'window.slotCount', 'must be a non-negative integer');

  if (Array.isArray(value.slots)) {
    check(
      errors,
      value.slots.length === value.slotCount,
      'window.slots',
      'length must equal slotCount',
    );
    value.slots.forEach((entry, index) => {
      if (entry !== null) validateItemAt(entry, `window.slots[${index}]`, errors);
    });
  } else {
    errors.push('window.slots: must be an array');
  }

  if (value.cursor !== null) validateItemAt(value.cursor, 'window.cursor', errors);
  check(
    errors,
    value.stateId === null || isNonNegativeInteger(value.stateId),
    'window.stateId',
    'must be null or a non-negative integer',
  );
  check(
    errors,
    value.actionId === null || isNonNegativeInteger(value.actionId),
    'window.actionId',
    'must be null or a non-negative integer',
  );
  check(
    errors,
    value.source === 'server' || value.source === 'predicted' || value.source === 'resynced',
    'window.source',
    'must be server, predicted, or resynced',
  );

  const capabilities = validateCapabilityProfile(value.capabilities);
  errors.push(...capabilities.errors.map((error) => `window.capabilities.${error}`));

  return { ok: errors.length === 0, errors };
}

export function validateClickIntent(value: unknown): ValidationResult {
  const errors: string[] = [];
  if (!isObj(value)) return { ok: false, errors: ['click: must be an object'] };

  check(errors, value.v === CLICK_CONTRACT, 'click.v', `must be "${CLICK_CONTRACT}"`);
  check(errors, isNonEmptyString(value.sessionId), 'click.sessionId', 'must be a non-empty string');
  check(errors, isNonEmptyString(value.id), 'click.id', 'must be a non-empty string');
  check(errors, isFiniteNumber(value.at) && value.at >= 0, 'click.at', 'must be a non-negative number');
  check(errors, isNonNegativeInteger(value.windowId), 'click.windowId', 'must be a non-negative integer');
  check(errors, Number.isInteger(value.slot), 'click.slot', 'must be an integer');
  check(
    errors,
    Number.isInteger(value.mode) && (value.mode as number) >= 0 && (value.mode as number) <= 6,
    'click.mode',
    'must be 0..6',
  );
  check(errors, isNonNegativeInteger(value.button), 'click.button', 'must be a non-negative integer');
  check(errors, typeof value.requireSettlement === 'boolean', 'click.requireSettlement', 'must be a boolean');

  const prediction = value.prediction;
  check(errors, isObj(prediction), 'click.prediction', 'must be an object');
  if (isObj(prediction)) {
    check(
      errors,
      PREDICTION_KINDS.has(String(prediction.kind)),
      'click.prediction.kind',
      'must be exact, safe, or none',
    );
    check(
      errors,
      PREDICTION_BASES.has(String(prediction.basis)),
      'click.prediction.basis',
      'must be simulated, client-echo, hashed, or none',
    );
    check(
      errors,
      Array.isArray(prediction.warnings) &&
        prediction.warnings.every((entry) => typeof entry === 'string'),
      'click.prediction.warnings',
      'must be an array of strings',
    );

    if (Array.isArray(prediction.changedSlots)) {
      prediction.changedSlots.forEach((entry, index) => {
        const path = `click.prediction.changedSlots[${index}]`;
        if (!isObj(entry)) {
          errors.push(`${path}: must be an object`);
          return;
        }
        check(errors, Number.isInteger(entry.slot) && (entry.slot as number) >= 0, `${path}.slot`, 'must be a non-negative integer');
        if (entry.item !== null) validateItemAt(entry.item, `${path}.item`, errors);
      });
    } else {
      errors.push('click.prediction.changedSlots: must be an array');
    }

    if (prediction.cursorItem !== null) {
      validateItemAt(prediction.cursorItem, 'click.prediction.cursorItem', errors);
    }

    check(
      errors,
      !(
        prediction.kind === 'safe' &&
        ((Array.isArray(prediction.changedSlots) && prediction.changedSlots.length > 0) ||
          prediction.cursorItem !== null)
      ),
      'click.prediction',
      'safe predictions must have empty changedSlots and a null cursorItem',
    );
  }

  return { ok: errors.length === 0, errors };
}

export function validateMarkerRecord(value: unknown): ValidationResult {
  const errors: string[] = [];
  if (!isObj(value)) return { ok: false, errors: ['marker: must be an object'] };

  check(errors, value.v === MARKER_CONTRACT, 'marker.v', `must be "${MARKER_CONTRACT}"`);
  check(errors, isNonNegativeInteger(value.seq), 'marker.seq', 'must be a non-negative integer');
  check(errors, isFiniteNumber(value.t) && value.t >= 0, 'marker.t', 'must be a non-negative number');
  check(errors, MARKER_KINDS.has(String(value.kind)), 'marker.kind', 'is not a known marker kind');
  check(errors, isNonEmptyString(value.label), 'marker.label', 'must be a non-empty string');
  check(errors, isJsonValue(value.data), 'marker.data', 'must be canonical JSON');

  return { ok: errors.length === 0, errors };
}

export function validateFooterRecord(value: unknown): ValidationResult {
  const errors: string[] = [];
  if (!isObj(value)) return { ok: false, errors: ['footer: must be an object'] };

  check(errors, value.v === FOOTER_CONTRACT, 'footer.v', `must be "${FOOTER_CONTRACT}"`);
  check(errors, isNonEmptyString(value.endedAt), 'footer.endedAt', 'must be an ISO-8601 string');
  check(errors, isNonEmptyString(value.reason), 'footer.reason', 'must be a non-empty string');
  check(errors, isObj(value.counts), 'footer.counts', 'must be an object');
  if (isObj(value.counts)) {
    for (const [key, entry] of Object.entries(value.counts)) {
      check(errors, isNonNegativeInteger(entry), `footer.counts.${key}`, 'must be a non-negative integer');
    }
  }
  if (value.sha256 !== undefined) {
    check(
      errors,
      typeof value.sha256 === 'string' && /^[0-9a-f]{64}$/.test(value.sha256),
      'footer.sha256',
      'must be 64 lowercase hex characters',
    );
  }

  return { ok: errors.length === 0, errors };
}

export function validateRecord(value: unknown): ValidationResult {
  if (!isObj(value)) return { ok: false, errors: ['record: must be an object'] };
  switch (value.v) {
    case SESSION_CONTRACT:
      return validateSessionHeader(value);
    case PACKET_CONTRACT:
      return validatePacketRecord(value);
    case WINDOW_CONTRACT:
      return validateWindowSnapshot(value);
    case CLICK_CONTRACT:
      return validateClickIntent(value);
    case ITEM_CONTRACT:
      return validateCanonicalItem(value);
    case CAPABILITIES_CONTRACT:
      return validateCapabilityProfile(value);
    case MARKER_CONTRACT:
      return validateMarkerRecord(value);
    case FOOTER_CONTRACT:
      return validateFooterRecord(value);
    default:
      return { ok: false, errors: [`record.v: unknown contract version ${String(value.v)}`] };
  }
}
