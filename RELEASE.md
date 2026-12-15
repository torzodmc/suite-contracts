# Release and packaging

`@torzodmc/suite-contracts` is distributed as ESM JavaScript plus TypeScript
declarations. It has no runtime dependencies.

## Package gate

```sh
pnpm install --frozen-lockfile
npm run check
pnpm pack --pack-destination release
```

`npm run check` builds `dist/`, typechecks source/tests, and runs all seven
conformance tests against the compiled output. The tarball contains only
`dist/`, schemas, fixtures, `README.md`, `LICENSE`, `package.json`, and the
normative `plugin-specs.md`.

For a clean install smoke test, install the generated tarball in a new project
and import the package. Do not use the source workspace as proof of installability.

## Live CI

- `ci`: runs the package gate and `npm pack --dry-run`.
- `live-acceptance`: checks out `packet-journal`, `window-audit`,
  `packet-mutator`, and `protocol-proxy`, builds all four layers and this package,
  verifies pinned Paper 1.21.4/1.21.11 jars, and runs the exact and observational
  acceptance lanes. Results and journals are uploaded for 14 days.

First published workflow evidence: run `49526237577` passed all steps, including
both live acceptance lanes and artifact upload. The fast `ci` run `49526237485`
also passed.

## Cross-package install evidence (2026-12-15)

A clean temporary project installed this package and the following generated
artifacts: `packet-journal`, `packet-mutator`, `@torzodmc/protocol-proxy`, and
all six public `@window-audit/*` packages. Imports and the window-audit CLI passed.
Local tarball overrides were used for the scoped workspace siblings because they
had not yet been published to npm; this verifies the packed artifacts without
pretending that registry publication already happened.

No npm release is implied by this document. The public GitHub repository and CI
are the distribution source of truth until a release is tagged and published.
