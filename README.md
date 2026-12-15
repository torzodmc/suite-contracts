# @torzodmc/suite-contracts

The `suite/1` spine for the Minecraft research toolkit. No runtime
dependencies; TypeScript types, JSON Schema, validators, and fixtures.

This package exists because four tools were built with four different journal
formats. A suite is defined by shared contracts, not by a shared GitHub
organization.

## What is here

```text
src/            TypeScript types + hand-written validators
schemas/        JSON Schema (draft 2020-12) for every record
fixtures/       One valid example per contract
test/           Node test-runner conformance tests
acceptance/     Live Paper 1.21.4 exact + 1.21.11 observational gates
```

Contract versions:

- `suite.session/1`
- `suite.packet/1`
- `suite.item/1`
- `suite.window/1`
- `suite.click/1`
- `suite.capabilities/1`
- `suite.marker/1`
- `suite.footer/1`

## Use

```ts
import {
  type PacketRecord,
  type ClickIntent,
  validateRecord,
  toJsonSafe,
} from '@torzodmc/suite-contracts';

const record: PacketRecord = {
  v: 'suite.packet/1',
  seq: 1,
  t: 16.5,
  dir: 'c2s',
  state: 'play',
  name: 'window_click',
  payload: toJsonSafe({ windowId: 2, slot: 0, mode: 0, button: 0 }),
  stream: 'observed',
  origin: 'client',
  replayable: false,
};

const result = validateRecord(record);
if (!result.ok) throw new Error(result.errors.join('\n'));
```

The package builds to ESM JavaScript with TypeScript declarations. It has no
runtime dependencies. Tests build first and run against `dist/` on Node 22.18+.

## Install

```bash
npm install @torzodmc/suite-contracts
```

For a GitHub checkout, use `pnpm install && npm run build`. `npm pack` includes
only `dist/`, schemas, fixtures, the README, license, and the normative spec. See
[`RELEASE.md`](RELEASE.md) for the release and cross-package install evidence.

## CI

- `ci`: install, typecheck, tests, build, and package dry-run.
- `live-acceptance`: checks out all four layers, builds them, runs the Paper
  1.21.4 exact and 1.21.11 observational lanes, and uploads journals/results for
  14 days. It also runs weekly and on demand.

## Invariants

1. **One time unit:** `t` is milliseconds since session start, monotonic.
2. **One direction vocabulary:** `c2s` / `s2c`.
3. **JSON-safe only:** bytes are `$b64`, bigints are `$bigint`, dates are
   `$date`. No `Buffer`, `BigInt`, or `Date` objects on the wire.
4. **Empty slots are `null`**, never a zero-count item.
5. **`replayable: true` requires `raw` bytes.** A decoded payload alone is not
   byte-exact.
6. **`safe` predictions have empty `changedSlots` and a null cursor.** A
   component-bearing item is never encoded as an empty hash array.
7. **`exactClickPrediction` is per implementation + version**, not a version
   string. A parser that cannot hash components must report `false` on 1.21.5+.

## Not in this package

- A CRC32C `ComponentHasher`. It needs a real-client differential test before it
  can claim `exact` on 1.21.5+.
- A runtime schema validator dependency. `validateRecord` is intentionally small
  and dependency-free; use the JSON Schema when you need full draft validation.
- Transport, state, or mutation code. Those belong to the canonical layers.

## Verify

```bash
npm install
npm run check
```

`npm run check` typechecks the source, builds ESM/declarations, and runs every
fixture through the validators against the compiled output.

For the real-server integration gate, see [`acceptance/README.md`](acceptance/README.md).
`npm run acceptance` requires the four sibling repository builds and local Paper
1.21.4/1.21.11 jars; it is separate from the fast contract tests.

## Spec

The normative document is [`plugin-specs.md`](plugin-specs.md). If the code
and the spec disagree, the spec wins until one of them is fixed deliberately.
