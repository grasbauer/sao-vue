# Upstream oracle and Tryton fixture

Both rigs use the Heptapod revision in [tryton-revision](tryton-revision). CI fetches the original component archives from the GitHub Release tagged `tryton-upstream-<revision>` and checks their SHA-256 digests against [tryton-checksums.sha256](tryton-checksums.sha256) before extracting them. On a rebaseline, publish the new archives and update the pin, checksums, manifests and dependency locks together.

Locally, use an authenticated `gh` to download from the same release, or set `TRYTON_ARCHIVE_DIR` to a directory containing the release archives. Set `TRYTON_ARCHIVE_SOURCE=heptapod` to use the upstream API directly; the fetcher also uses it when `gh` is unavailable. All sources are subject to the same checksum check.

## Upstream Sao oracle

Requires Bash, tar, sha256sum, Node.js 24, npm and the system libraries for Puppeteer's Chromium. The direct Heptapod download also requires curl. From the repository root:

```sh
bash test-rig/oracle/run.sh
```

The script fetches the original client, installs its locked dependencies with `npm ci`, uses upstream Grunt to build JS/CSS/catalogs and runs its unmodified QUnit tests in headless Chromium with UTC. The Grunt wrapper records QUnit's runtime cases and totals to `.artifacts/oracle/report.json` rather than relying on upstream's empty JUnit XML. CI uploads that JSON in the `oracle-evidence` artifact.

The report checker requires all 74 distinct cases in [the upstream manifest](oracle/upstream-cases.tsv), with no failed, skipped or todo cases, and the runner checks their names and line numbers against the actual pinned source. Lines refer to `sao/tests/sao.js`; later ports can map Vitest IDs to these manifest entries. Recheck a saved report with:

```sh
node test-rig/oracle/check-report.mjs .artifacts/oracle/report.json
```

The first eight Vue ports are mapped in [core-value-ports.tsv](oracle/core-value-ports.tsv).
`pnpm test` checks the mapping against the pinned manifest, runs the ports in UTC, and
also runs separate non-UTC/DST, fixed-clock and decimal-precision fixtures.
The legacy JSON round-trip is mapped in [rpc-ports.tsv](oracle/rpc-ports.tsv)
and checked by `pnpm test` alongside the new protocol fixtures.
The 22 legacy domain inversion cases are mapped in
[domain-inversion-ports.tsv](oracle/domain-inversion-ports.tsv) and checked by
`pnpm test` alongside reference-domain fixtures for model routing, hierarchy
targets, and evaluation.
The 15 legacy search parser cases, including localized values and references,
are mapped in [domain-parser-ports.tsv](oracle/domain-parser-ports.tsv) and
checked by `pnpm test`.
The legacy HTML sanitizer fixture is mapped in
[html-sanitizer-ports.tsv](oracle/html-sanitizer-ports.tsv), checked by `pnpm test`,
and also runs unchanged in Chromium through `pnpm run test:browser`.


## Deployment and parity matrix

The deployment rig builds the production client twice for the `/sao/` subpath, verifies that emitted HTML, module chunks, locales, images and sounds stay below that base, requires byte-identical output trees and package digests, packages the distribution reproducibly, and smoke-tests the package in Chromium with loopback JSON-RPC. It also verifies the optional `custom.js` and `custom.css` deployment hooks and writes a browser screenshot beside the JSON reports under `.artifacts/deployment/`.

```sh
bash test-rig/deployment/run.sh
```

`pnpm run test:unit:report` writes the annotated Vitest report to `.artifacts/unit/vitest-results.json`. `pnpm run test:browser` runs every Playwright scenario in Chromium, Firefox and WebKit and writes the annotated report to `.artifacts/parity/playwright-results.json`. `SAO_BROWSER_PROJECTS=chromium` (or a comma-separated subset) selects a local subset; CI always uses the full matrix.

[parity/scenarios.tsv](parity/scenarios.tsv) is the release parity catalog. Its stable IDs are derived from the executable evidence keys: every Vitest test, every browser scenario, all 74 upstream oracle cases and their mapped ports, the five trytond fixture suites, and the three deployment checks. Regenerate it intentionally after adding or renaming evidence with:

```sh
node test-rig/parity/generate-scenarios.mjs \
  --unit .artifacts/unit/vitest-results.json \
  --browser .artifacts/parity/playwright-results.json \
  --output test-rig/parity/scenarios.tsv
```

After the unit, browser, oracle, fixture and deployment evidence exists, verify the release gate locally with:

```sh
pnpm run test:matrix:release
```

The checker rejects missing catalog entries, uncatalogued tests, skipped/todo/flaky or retry-only results, missing browser projects, absent oracle ports, fixture probes not executed exactly once, failed deployment evidence, and evidence whose source-tree stamp does not match the current checkout. Release mode (`--release true`, used by CI and `pnpm run test:matrix:release`) additionally requires the release/rollback documentation and rejects incomplete-feature placeholder text in `packages/client/src`. It writes both `.artifacts/parity/matrix-report.json` and `.artifacts/parity/matrix-report.tsv`; CI archives those with the upstream and candidate reports, browser smoke screenshot, deployment package, production-smoke report and seed manifest in `parity-matrix-evidence`.

## Tryton demo database

Requires Bash, tar, sha256sum and Python 3.12 with venv/pip. The direct Heptapod download also requires curl. The browser-backed production smoke additionally requires the workspace dependencies and Playwright Chromium (`pnpm exec playwright install --with-deps chromium`, as in CI). The fixture installs the pinned trytond source and locked Python dependencies into a local virtualenv. The starter SQLite snapshot initializes the core `ir` and `res` modules and seeds two related groups, a non-admin demo user and the fixture records used by the transport, CSV, email and production-smoke probes. Only the sales check activates and seeds optional business modules.

```sh
bash test-rig/fixture/run.sh setup
bash test-rig/fixture/run.sh seed
bash test-rig/fixture/run.sh restore legacy-demo
bash test-rig/fixture/run.sh restore vue-demo
bash test-rig/fixture/run.sh serve vue-demo
```

The local-only fixture accounts are `admin` and `demo`, both with password `sao-fixture-only`. The server binds to `127.0.0.1:8000` (`FIXTURE_PORT` overrides the port). The seed and working copies stay under `.artifacts/fixture/`. Stop Tryton before replacing a database; restore overwrites that named fixture copy. Use separate restores for mutating runs to start with the same data.

```sh
bash test-rig/fixture/run.sh smoke
```

The CI smoke seeds and restores the database, starts loopback trytond, logs in via the session endpoint, and changes a seeded record via JSON-RPC. It then restarts with a clean restore and checks through authenticated RPC that the mutation is gone.

After fixture setup and `pnpm install --frozen-lockfile` (Node.js 24), run the TypeScript transport
handshake with:

```sh
bash test-rig/fixture/run.sh handshake
```

The handshake logs into a separate restored database, makes cookie-authenticated
requests through the Vue client's transport, and sends a datetime decoded from a
seeded record back in a search domain. CI runs it after the fixture smoke.

The CSV round-trip check uses the same setup:

```sh
bash test-rig/fixture/run.sh csv
```

It exports the seeded groups through the Vue CSV controller, parses the file back,
imports renamed copies through the real server, compares the database rows and
relation, checks invalid input rejection, and creates, reloads and deletes an
`ir.export` template. CI runs it after the transport handshake.

The email check composes a message through the real server and verifies the SMTP
envelope, body and attachments in a loopback sink:

```sh
bash test-rig/fixture/run.sh email
```

The production smoke uses the packaged production client, not the Vite server.
It serves the build below `/sao/`, reverse-proxies session and JSON-RPC traffic
to a restored database on the pinned backend, rewrites the session cookie path,
and signs in through Chromium:

```sh
bash test-rig/fixture/run.sh production-smoke
```

It writes `.artifacts/fixture/production-smoke-report.json` and records the
`production-smoke` suite in `.artifacts/fixture/report.json` for the release matrix.

The sales workflow check needs the same setup as the production smoke:

```sh
bash test-rig/fixture/run.sh sales
```

It installs the pinned Tryton `sale` module and its dependencies into the fixture
virtualenv, activates them in a separate restored database, seeds a company,
customer and goods, and lets trytond serve the built client. Playwright then
enters a sale with three lines, quotes and confirms it, and opens the shipment
and invoice through Relate.
