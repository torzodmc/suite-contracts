/**
 * Canonical JSON encoding for values that JSON cannot represent directly.
 * One encoding for every tool in the suite.
 */

export type JsonValue =
  | null
  | boolean
  | number
  | string
  | JsonValue[]
  | { [key: string]: JsonValue };

export interface TaggedBase64 {
  $b64: string;
}

export interface TaggedBigInt {
  $bigint: string;
}

export interface TaggedDate {
  $date: string;
}

export type TaggedValue = TaggedBase64 | TaggedBigInt | TaggedDate;

export function isJsonValue(value: unknown): value is JsonValue {
  if (value === null) return true;
  switch (typeof value) {
    case 'boolean':
    case 'string':
      return true;
    case 'number':
      return Number.isFinite(value);
    case 'object':
      if (Array.isArray(value)) return value.every((entry) => isJsonValue(entry));
      return Object.values(value as Record<string, unknown>).every((entry) => isJsonValue(entry));
    default:
      return false;
  }
}

/**
 * Convert a runtime value into canonical JSON. Bytes become `$b64`, bigints
 * become `$bigint`, dates become `$date`, and `undefined` is omitted from
 * objects and becomes `null` inside arrays.
 */
export function toJsonSafe(value: unknown, seen = new WeakSet<object>()): JsonValue {
  if (value === undefined) return null;
  if (value === null) return null;
  if (typeof value === 'boolean' || typeof value === 'string') return value;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new TypeError('Canonical JSON cannot represent NaN or Infinity');
    }
    return value;
  }
  if (typeof value === 'bigint') return { $bigint: value.toString() };
  if (typeof value === 'function' || typeof value === 'symbol') {
    throw new TypeError(`Canonical JSON cannot represent a ${typeof value}`);
  }
  if (value instanceof Date) return { $date: value.toISOString() };
  if (value instanceof Uint8Array) {
    return { $b64: Buffer.from(value).toString('base64') };
  }
  if (Array.isArray(value)) {
    return value.map((entry) => (entry === undefined ? null : toJsonSafe(entry, seen)));
  }
  if (typeof value === 'object') {
    if (seen.has(value)) throw new TypeError('Canonical JSON cannot represent a cycle');
    seen.add(value);
    const output: Record<string, JsonValue> = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      if (entry === undefined) continue;
      output[key] = toJsonSafe(entry, seen);
    }
    seen.delete(value);
    return output;
  }
  throw new TypeError(`Canonical JSON cannot represent ${String(value)}`);
}

/** Decode a tagged value. Non-tagged values are returned unchanged. */
export function fromTagged(value: JsonValue): unknown {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(fromTagged);
  if (typeof value.$b64 === 'string') return Buffer.from(value.$b64, 'base64');
  if (typeof value.$bigint === 'string') return BigInt(value.$bigint);
  if (typeof value.$date === 'string') return new Date(value.$date);
  const output: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) output[key] = fromTagged(entry);
  return output;
}
