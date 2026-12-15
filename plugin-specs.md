# Suite Contract & Plugin Specs

**Status:** Draft 1 — 2026-12-13
**Contract version:** `suite/1`
**Applies to:** `packet-journal`, `window-audit`, `packet-mutator`, `protocol-proxy`
**Implementation:** `E:\mineflayer\island-vault-plan\contracts\`

This document is the interface the four tools were missing. It is intentionally
implementation-first: every contract has a TypeScript type, a JSON Schema, and a
fixture. A tool is not "integrated" until it passes the fixtures in this repo.

---

## 1. The rule

One canonical implementation per layer:

| Layer | Canonical tool | Owns | Must never own |
|---|---|---|---|
| Recorder | `packet-journal` | Bytes, sequence, timing, session header | State, prediction, mutation policy |
| Interpreter | `window-audit` | Slots, cursor, state IDs, pending clicks, resyncs | Recording, socket transport, rule engine |
| Action semantics | `packet-mutator` | Click intents, version-shaped params, prediction | Recording, sockets, audit state |
| Transport | `protocol-proxy` | Connections, forwarding, rules, replay | Click semantics, prediction, state truth |

Anything else is an adapter, a legacy mode, or deleted. A duplicate engine is a
future semantic divergence, not a feature.

**Hard boundary:** the recorder never interprets; the interpreter never mutates;
the action layer never opens sockets; the transport never predicts.

---

## 2. Canonical JSON rules

All contracts are JSON-safe. No language-specific values cross a boundary.

| In memory | Canonical JSON |
|---|---|
| `Uint8Array` / `Buffer` | `{"$b64":"<base64>"}` |
| `bigint` | `{"$bigint":"<decimal>"}` |
| `Date` | `{"$date":"<ISO-8601>"}` |
| `undefined` | omitted in objects, `null` in arrays |
| `NaN` / `Infinity` | rejected, never serialized |

Readers must ignore unknown fields. Writers must not reuse a field name with a
different meaning inside a contract version.

**Time:** `t` is a non-negative number of milliseconds since the session start,
monotonic. Wall-clock time is a separate ISO-8601 string. No microseconds, no
per-record units. `t` may carry fractional milliseconds; consumers must not
assume integers.

**Direction:** exactly `c2s` (client to server) or `s2c` (server to client).
Never `in`/`out`, `clientbound`/`serverbound`, or `up`/`down` inside a canonical
record.

**Sequence:** non-negative integer, strictly increasing per session. Gaps are
allowed and meaningful (drops). Control records may share the sequence space or
carry no `seq`; they must not reorder packet records.

---

## 3. Contract types

### 3.1 `suite.session/1` — session header

First line of a canonical journal.

```ts
interface SessionHeader {
  v: 'suite.session/1';
  sessionId: string;              // stable id, any format, unique per capture
  startedAt: string;              // ISO-8601 UTC
  timeUnit: 'ms';
  minecraftVersion: string;
  protocolVersion: number | null;
  generator: { name: string; version: string };
  direction: 'both' | 'c2s' | 's2c';
  recording: 'all' | 'containers' | 'custom';
  connection?: {
    remote?: string;
    local?: string;
    username?: string;
  };
  redaction?: {
    level: 'none' | 'default' | 'strict';
    fields: string[];
  };
  rotation?: {
    sequence: number;
    previousFile?: string;
  };
  notes?: string;
}
```

Invariants:

- `protocolVersion` may be `null` only when the recorder attached before the
  handshake and never learned it. Action building requires a number.
- A redacted session may still be interpreted; it may not be replayed unless
  every packet is marked replayable.

### 3.2 `suite.packet/1` — one network packet

```ts
interface PacketRecord {
  v: 'suite.packet/1';
  seq: number;
  t: number;                      // ms since startedAt
  wall?: string;                  // ISO-8601
  dir: 'c2s' | 's2c';
  state: 'handshake' | 'status' | 'login' | 'configuration' | 'play';
  name: string;                   // minecraft-protocol packet name
  id?: number;                    // numeric packet id, when known
  payload: JsonValue;             // decoded params, canonical JSON
  bytes?: number;
  stream: 'observed' | 'effective' | 'synthetic';
  origin: 'client' | 'server' | 'rule' | 'mutator' | 'replay' | 'synthetic';
  sourceSeq?: number;             // seq of the observed packet this was derived from
  raw?: string;                   // base64 of exact packet bytes, when captured
  rawComplete?: boolean;          // raw covers the whole packet, not a fragment
  replayable: boolean;
  truncated?: boolean;
  redacted?: string[];
  annotations?: Record<string, JsonValue>;
}
```

Definitions:

- `observed`: captured on a boundary, before rules or mutation.
- `effective`: actually emitted after rules or mutation. A proxy's `forward`
  record is effective; its `packet` record is observed.
- `synthetic`: produced by a tool without being observed on a wire.
- `replayable` means "the bytes can be re-emitted as-is". Decoded payloads are
  replayable only if the receiving serializer can rebuild them exactly; when in
  doubt, `false`.

`payload` must be the decoded object, never a pre-serialized JSON string.

### 3.3 `suite.item/1` — canonical item stack

```ts
interface CanonicalItem {
  v: 'suite.item/1';
  itemId: number;                 // numeric registry id
  itemKey?: string;               // namespaced id when known
  count: number;                  // 0 is invalid; use null for empty slots
  components?: {
    added?: ComponentEntry[];
    removed?: string[];           // namespaced component ids
  };
  nbt?: JsonValue;                // pre-1.20.5 item NBT
}

interface ComponentEntry {
  type: string;                   // namespaced component id
  data?: JsonValue;               // full codec value, when available
  hash?: string;                  // lowercase hex CRC32C, hash-only form
}
```

Rules:

- An empty slot is `null`, never `{count: 0}`.
- `components.added` entries must carry `data` for an **exact** prediction, or
  `hash` for a **hashed** prediction. Never send an entry with neither.
- `hash` is derived evidence. A hash-only item cannot be expanded back into
  `data`; do not pretend it can.
- NBT and components are never mixed on one item. The version determines which
  field is populated.

### 3.4 `suite.window/1` — canonical window snapshot

```ts
interface WindowSnapshot {
  v: 'suite.window/1';
  sessionId: string;
  revision: number;
  at: number;                     // ms since startedAt
  windowId: number;
  menuType: string;               // registry id or legacy name
  title: JsonValue;
  slotCount: number;
  slots: Array<CanonicalItem | null>; // length must equal slotCount
  cursor: CanonicalItem | null;
  stateId: number | null;
  actionId: number | null;        // legacy pre-1.17.1 action number
  source: 'server' | 'predicted' | 'resynced';
  capabilities: CapabilityProfile;
}
```

Invariants:

- `slots.length === slotCount`. No sparse arrays.
- `source: 'predicted'` snapshots are hypotheses and must not be used as the
  authoritative "before" state for a new click.
- `revision` increases on every state-changing ingest; equal revisions mean
  identical state.

### 3.5 `suite.click/1` — canonical click intent

```ts
type ClickMode = 0 | 1 | 2 | 3 | 4 | 5 | 6;

interface ClickIntent {
  v: 'suite.click/1';
  sessionId: string;
  id: string;                     // stable id, e.g. ulid
  at: number;
  windowId: number;
  slot: number;
  mode: ClickMode;
  button: number;
  stateId?: number;
  actionId?: number;
  prediction: {
    kind: 'exact' | 'safe' | 'none';
    changedSlots: Array<{ slot: number; item: CanonicalItem | null }>;
    cursorItem: CanonicalItem | null;
    basis: 'simulated' | 'client-echo' | 'hashed' | 'none';
    warnings: string[];
  };
  requireSettlement: boolean;
}
```

Prediction kinds:

| Kind | Meaning | Allowed when |
|---|---|---|
| `exact` | Every changed slot and the cursor are fully specified and match the server's expected post-state | Full items on ≤1.21.4, or complete CRC32C hashes on ≥1.21.5 |
| `safe` | `changedSlots: []`, `cursorItem: null`; protocol-valid, server corrects | Any version whose click fields exist |
| `none` | Do not send a prediction; replay or raw bytes only | Always |

A tool must never label an empty-hash prediction `exact`. That is the bug this
contract exists to prevent.

### 3.6 `suite.capabilities/1` — capability profile

```ts
interface CapabilityProfile {
  v: 'suite.capabilities/1';
  minecraftVersion: string;
  protocolVersion: number;
  window: {
    stateId: boolean;
    changedSlots: boolean;
    cursorItem: boolean;
    legacyActionId: boolean;
    menuRegistry: 'none' | 'numeric' | 'registry';
  };
  items: {
    shape: 'nbt' | 'components';
    hashedClickSlots: boolean;
    componentHash: 'none' | 'crc32c';
  };
  exactClickPrediction: boolean;
  packets: {
    openWindow: string;
    closeWindow: string;
    content: string;
    setSlot: string;
    click: string;
    creativeSlot: string | null;
    transaction: string | null;
  };
  limitations: string[];
}
```

`exactClickPrediction` is a property of the **implementation plus version**, not
the version string alone. A tool that cannot compute CRC32C must report `false`
for 1.21.5+ even though it can parse those packets.

### 3.7 `suite.marker/1` and `suite.footer/1`

```ts
interface MarkerRecord {
  v: 'suite.marker/1';
  seq: number;
  t: number;
  wall?: string;
  kind: 'marker' | 'session' | 'audit' | 'mutation' | 'annotation' | 'drop' | 'error' | 'metrics';
  label: string;
  data: JsonValue;
}

interface FooterRecord {
  v: 'suite.footer/1';
  endedAt: string;
  reason: string;
  counts: Record<string, number>;
  sha256?: string;
}
```

Markers preserve evidence that is not a packet: rule applications, audit
events, journal drops, session open/close. Do not throw them away during
conversion.

---

## 4. Adapter interfaces

Adapters are thin and stateless. They translate shapes; they do not add policy.

```ts
interface JournalReader {
  readonly header: SessionHeader;
  records(): AsyncIterable<PacketRecord | MarkerRecord | FooterRecord>;
}

interface StateInterpreter {
  ingest(record: PacketRecord): void;
  snapshot(windowId: number): WindowSnapshot | null;
  capabilities(): CapabilityProfile;
}

interface ActionBuilder {
  build(intent: ClickIntent): BuiltClick;
}

interface BuiltClick {
  packetName: string;
  payload: JsonValue;
  predictionKind: 'exact' | 'safe' | 'none';
  warnings: string[];
}

interface PacketTransport {
  send(packetName: string, payload: JsonValue): Promise<void>;
}
```

Contract rules for adapters:

1. An adapter may rename fields and convert units. It may not change semantics.
2. An adapter may reject a record with a typed error. It may not guess.
3. An adapter must round-trip `seq`, `t`, `dir`, `state`, `name`, and `payload`
   without loss.
4. An adapter that cannot preserve `raw` must set `replayable: false`. Never
   claim byte-exact replay from a decoded payload alone.

---

## 5. Version policy

### 5.1 Exact-prediction target

**1.21.4 (protocol 769) is the exact-prediction target.** It is the last
version where `window_click.changedSlots` and `cursorItem` are full item stacks.

### 5.2 1.21.5+ (protocol 770+)

`changedSlots` and `cursorItem` are `option<HashedSlot>`:

```text
HashedSlot { itemId, itemCount, components: [{ type, hash }], removeComponents: [{ type }] }
```

Rules:

- Parsing and auditing are allowed. Action building is capability-gated.
- Without a `ComponentHasher`, the only legal prediction is `safe`
  (`changedSlots: []`, `cursorItem: null`).
- A component-bearing item must never be encoded with empty hash arrays. Refuse
  it loudly; do not let the server "correct" a silent misprediction into a false
  research result.
- `exact` requires a CRC32C implementation plus a differential test against a
  real client and a real server for custom names, lore, enchantments, and
  container components.

### 5.3 What counts as version support

A row in a support table means all four are true:

1. Capability resolution succeeds.
2. A fixture encodes and decodes the relevant packet shape.
3. An action test builds the intended packet and a real server accepts it.
4. A correction/ghost test proves the prediction is not silently wrong.

Anything less is "parses", not "supports".

---

## 6. Mapping from the existing formats

These tables are the migration reference. They are intentionally lossless where
the source carries evidence, and explicit where it does not.

### 6.1 packet-journal (`docs/FORMAT.md`)

| Source | Canonical |
|---|---|
| `header` | `SessionHeader`; `sid` → `sessionId`; `createdAt` → `startedAt`; `client.minecraftVersion`/`protocolVersion`; `recorder` → `generator`; `timeUnit: 'ms'` |
| `packet.t` (µs) | `t = t / 1000` (keep fraction) |
| `packet.wall` (epoch ms) | `wall` ISO-8601 |
| `dir: "in"` | `dir: "s2c"`, `origin: "server"` |
| `dir: "out"` | `dir: "c2s"`, `origin: "client"` |
| `state: "handshaking"` | `state: "handshake"` |
| `payload` | `payload` unchanged |
| `bytes` | `bytes` |
| `replayable` (absent = unknown) | `false` unless a matching `raw` record proves otherwise |
| `raw` (outbound bytes only) | `raw` base64, `rawComplete: true`, `replayable: false` (source says so) |
| `marker` | `MarkerRecord` kind `marker` |
| `session_info` | `MarkerRecord` kind `session`, merged into the header by readers |
| `drop` | `MarkerRecord` kind `drop` |
| `error` | `MarkerRecord` kind `error` |
| `footer` | `FooterRecord` |

**Fidelity note:** packet-journal stores decoded inbound payloads, not inbound
bytes. Canonical conversion must not claim byte-exact inbound replay.

### 6.2 window-audit (`docs/journal-schema.md`)

| Source | Canonical |
|---|---|
| header | `SessionHeader`; `journalId` → `sessionId`; `generator`; `time.epochMs` → `startedAt` when present |
| `packet.t` | already ms; copy |
| `dir: "clientbound"` | `dir: "s2c"`, `origin: "server"` |
| `dir: "serverbound"` | `dir: "c2s"`, `origin: "client"` |
| `data` | `payload` |
| `session` record | `MarkerRecord` kind `session`, label = `action` |
| `marker` | `MarkerRecord` kind `marker`, label = `label` |
| `$b64` | canonical `$b64` |
| `$n` | canonical `$bigint` |

### 6.3 packet-mutator (`schemas/journal.schema.json`)

| Source | Canonical |
|---|---|
| header | `SessionHeader`; `createdAt` → `startedAt`; `library` → `generator.name` |
| `snapshot.at` | `WindowSnapshot.at` |
| `snapshot.slots`/`cursor` | `CanonicalItem`/`null` |
| `snapshot.menuType` | `menuType` |
| `snapshot.stateId`/`actionId` | `stateId`/`actionId` |
| `action` | `ClickIntent`; `actionId` → `id`; `at` → `at`; `action` fields → slot/mode/button |
| `packet.direction` | `serverbound` → `c2s`, `clientbound` → `s2c` |
| `packet.params` | `payload` |
| `packet.origin` | `observed` → `stream: "observed"`, `synthetic`/`mutation` → `stream: "synthetic"` |
| `mutation` | `MarkerRecord` kind `mutation` with `before`/`after` |
| `annotation` | `MarkerRecord` kind `annotation` |
| `end` | `FooterRecord` with `sha256` |

### 6.4 protocol-proxy (`docs/journal.md`, `src/journal/schema.ts`)

| Source | Canonical |
|---|---|
| header | `SessionHeader`; `createdAt` → `startedAt`; `proxyVersion` → `generator.version`; `mode` → annotation |
| `packet` | `PacketRecord` `stream: "observed"`, `origin` from direction |
| `forward` | `PacketRecord` `stream: "effective"`, `origin` from `record.origin`, `sourceSeq` from `from` |
| `audit` | `MarkerRecord` kind `audit`, label = `event` |
| `marker` | `MarkerRecord` kind `marker` |
| `action`/`metrics` | `MarkerRecord` kind `annotation`/`metrics` |
| `footer` | `FooterRecord` |
| `$buffer` | canonical `$b64` |
| `$bigint` | canonical `$bigint` |
| `$date` | canonical `$date` |
| `$undefined` | canonical `null` in arrays, omitted in objects |

---

## 7. Cross-repo acceptance fixture

The workflow that proves the suite is real:

```text
Paper 1.21.4 (offline, flat world)
  → packet-journal records a session
  → contract adapter validates every line as suite/1
  → window-audit ingests the packet stream
  → snapshot matches the server's final chest contents
  → packet-mutator builds a click intent
  → protocol-proxy sends it (or a direct bot writes it)
  → server + audit agree on the post-state
  → no ghost, no correction, no unexpected resync
```

Required assertions:

1. Every canonical record validates against `contracts/schemas/suite-1.schema.json`.
2. `t` is monotonic and expressed in milliseconds.
3. The interpreter's snapshot after replay equals the live snapshot taken before
   the click.
4. The built click is byte-equal to a real client click for the same intent on
   1.21.4.
5. The server's post-state equals the predicted state for `kind: "exact"`.
6. On 1.21.5+ with a component-bearing item, the action layer refuses or emits
   `safe`, never `exact`.

The fixture lives in `contracts/fixtures/` plus a runner in `contracts/test/`.
It starts with recorded data; the live Paper half is the release gate.

---

## 8. Definition of done for a tool

A tool is integrated when:

- It imports the contract types instead of defining its own journal record.
- Its reader/writer passes the contract fixtures.
- Its duplicate layer is either deleted or explicitly marked `legacy` and
  excluded from the default path.
- Its CI runs the shared fixture plus its own unit tests.
- Its README states the exact-prediction target (1.21.4) and the 1.21.5+ policy.

Until then it is a standalone product, and the suite claim is false.

---

## 9. Migration order

1. **Freeze:** no new journal field without a contract change.
2. **Adapters:** implement `suite/1` readers/writers for all four formats.
3. **Canonical path:** `packet-journal` writes `suite.packet/1` natively behind a
   flag; the old format stays readable.
4. **Interpreter:** `window-audit` accepts `PacketRecord` directly; its own
   journal writer becomes an adapter.
5. **Action:** `packet-mutator` emits `ClickIntent`; `protocol-proxy` consumes it
   through the action adapter. The proxy stops building clicks itself.
6. **Fixture:** record → audit → mutate → proxy → assert on Paper 1.21.4.
7. **Retire:** delete or quarantine the duplicated engines after the fixture is
   green for two consecutive releases.

No step may skip the fixture. No new feature work during migration unless it is
needed to make the fixture pass.
