# Live cross-repository acceptance

This is the real-server gate for the four-layer `suite/1` toolkit. It uses only
local, offline Paper servers owned by the test process. Do not point these
runners at a production or third-party server.

The two lanes are deliberately different:

| Lane | Server | Click contract | What must be proved |
|---|---|---|---|
| `run.mjs` | Paper 1.21.4, protocol 769 | `exact` | Journal → audit → mutator reproduces both accepted clicks; the transported result persists; suite/1 proxy round-trip is lossless for the observed clicks. |
| `run-observational.mjs` | Paper 1.21.11, protocol 774 | `safe` | `exactClickPrediction` is false; without a `ComponentHasher`, plans are server-authoritative and intents are `safe`; Paper still accepts the conservative packets. |

Neither lane is a backend replica or an exploit scenario. The fixture moves five
stone between two slots in one chest and uses a second, direct client as an
independent server oracle.

## Prerequisites

- Node 22.18+ and Java 21.
- The four repositories checked out as siblings under `repos/`:
  `packet-journal`, `window-audit`, `packet-mutator`, and `protocol-proxy`.
- Dependencies installed and distribution files built:

  ```sh
  npm --prefix repos/packet-journal ci
  npm --prefix repos/packet-mutator ci
  npm --prefix repos/packet-mutator run build
  npm --prefix repos/protocol-proxy ci
  npm --prefix repos/protocol-proxy run build
  pnpm --dir repos/window-audit install
  pnpm --dir repos/window-audit -r run build
  pnpm --dir contracts install
  ```

- Paper jars at `paper/1.21.4/paper.jar` and `paper/1.21.11/paper.jar`.
  Use the PaperMC Fill v3 API, not the retired v2 downloads API:

  ```text
  https://fill.papermc.io/v3/projects/paper/versions/1.21.4/builds
  https://fill.papermc.io/v3/projects/paper/versions/1.21.11/builds
  ```

  Choose a stable build's `server:default` download and verify its SHA-256.
  The recorded local lane used Paper 1.21.4 build 232 and 1.21.11 build 133.
- Minecraft's EULA must be accepted. The server helper writes `eula=true` in
  each local Paper directory, overwrites only the test `server.properties`, and
  starts with `online-mode=false` on loopback.

## Run

From the workspace root:

```sh
npm --prefix contracts run acceptance
```

Or run one lane:

```sh
npm --prefix contracts run acceptance:exact
npm --prefix contracts run acceptance:observational
```

Set `PAPER_LOG=1` to stream Paper's console. The runner allocates an ephemeral
proxy port, uses Paper ports 25579 and 25580, stops its bots/proxy/server in
`finally`, and exits nonzero on any failed assertion. Paper startup can be slow
on a cold or resource-constrained machine; the readiness timeout is five
minutes.

A CI integration job should perform the same build steps, cache the verified
Paper jars, and run `npm --prefix contracts run acceptance`. The four public
repositories retain their standalone CI; this workspace-level command is the
cross-repository gate. A green unit-test run is not a substitute for it.

The implemented workflow is [`.github/workflows/live-acceptance.yml`](../.github/workflows/live-acceptance.yml).
It checks out all four layers, verifies pinned jars, runs both lanes on every
`main` push and weekly, and uploads evidence for 14 days. Run `49526237577`
completed successfully; run `49534510892` verifies the same gate with
`actions/setup-java@v5`.

## Evidence

Each invocation creates a timestamped directory under `acceptance/artifacts/`:

```text
run-<timestamp>/                 # exact 1.21.4 lane
  result.json
  rules.yml
  journal/session-*.mcjournal.jsonl
observational-<timestamp>/       # safe 1.21.11 lane
  result.json
  rules.yml
  journal/session-*.mcjournal.jsonl
```

A passing run has `passed: true`, a `finishedAt` timestamp, and a summary. Keep
`result.json` and its referenced journal together; the step log records the
packets, plans, audit statistics, and independent oracle observation. Failed
runs also write `result.json` with `error` and print the Paper console tail.

Important assertions and interpretations:

1. **Exact lane:** two clicks settle as accepted, no ghosts remain unresolved,
   the final audit container slots equal the direct server oracle, and the
   mutator's packets and post-click predictions match the observed journal.
   Transient ghosts between `set_slot` and the following `window_items` are
   allowed only when they resolve. `STALE_CLICK_STATE` diagnostics are allowed
   because Paper's serverbound click state is a global container counter while
   the audit tracks the per-window counter separately.
2. **Observational lane:** `plan.prediction === 'server'`, the suite/1 intent is
   `safe`, `changedSlots` is empty, and `cursorItem` is null. The direct oracle
   proves both clicks persisted. Safe packets carry no slot diff, so audit
   clicks may remain pending; the runner forbids invented corrections, ghosts,
   or exact predictions instead of fabricating a settlement outcome.
3. Only the 27 chest slots are compared with the oracle. The remaining slots
   are the two bots' player inventories and are not expected to match.
4. The proxy adapter round-trip must preserve observed click direction, name,
   and payload. Decoded packets remain `replayable: false`; this is not a claim
   of byte-exact replay.

Artifacts are local evidence and are excluded from version control. Do not
upload journals from a real server without reviewing their connection metadata
and redaction fields.
