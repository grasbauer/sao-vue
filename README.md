# Sao Vue

**Live demo: [https://sao-vue.vercel.app/](https://sao-vue.vercel.app/)**

Log in as `demo` with an empty password, then open **Sales → Sales** in the
sidebar. The app connects to [Tryton's public 8.2 demo](https://demo8.2.tryton.org/)
through a proxy. Explore the shared sample data without entering private data
or changing records.

## Connect your own Tryton database

Sao Vue connects to a running Tryton server, not directly to PostgreSQL.
On Vercel, set these variables in your project's **Settings → Environment
Variables** and redeploy. For the [standalone proxy](deploy/README.md), set
them in the proxy's environment and restart it.

| Variable | Example | Purpose |
| --- | --- | --- |
| `TRYTON_BACKEND_URL` | `https://tryton.example.com/` | Base URL of your Tryton server, including any path prefix. The proxy must be able to reach it. |
| `TRYTON_DATABASE` | `my_company` | Optional comma-separated list of allowed database names. Leave it unset to allow any valid name on that server. |

Use a Tryton server whose major and minor version match the client build
(8.2 for the included Vercel and GitHub Pages builds). Open your Sao Vue
deployment, choose or enter the database in the **Database** field, and sign
in with your Tryton credentials. You can also open it directly by adding
`#my_company` to your Sao Vue URL.

## What this is (and isn't)

Sao Vue is an AI-assisted experiment in building a generic Tryton web client
with Vue 3 and TypeScript. It renders XML view definitions supplied by the
Tryton server and uses Tryton's JSON-RPC protocol rather than hard-coding
screens for individual business modules. It is not production-ready, and
there is no promise of ongoing maintenance or support.

## Screenshots

![Sales list with navigation, search and populated rows](docs/screenshot-list.png)

*Sales list in the public Tryton 8.2 demo.*

![Open sale with record fields, toolbar and order lines](docs/screenshot-form.png)

*Sale form with details and order lines in the same demo.*

## Parity test suite and status

The reproducible [parity catalog](test-rig/parity/scenarios.tsv) maps **831
scenarios** to executable evidence for a pinned Tryton 8.3 target. It defines
what must pass, not a claim that every Sao workflow is covered.

| Area | Scenarios | What the tests verify |
| --- | ---: | --- |
| Unit | 670 | Vitest checks for client behavior, including views, records, workspace, search, and protocol handling. |
| Browser | 78 | Playwright scenarios in Chromium, Firefox, and WebKit using fixture pages and stubbed responses. |
| Upstream oracle | 74 | Original Sao QUnit cases and their Vitest ports for PYSON, domain parsing and inversion, core values, HTML sanitization, and RPC. |
| Tryton 8.3 fixture | 6 | Real-backend checks for session/RPC, CSV round trips, email, database restore, packaged-client login, and a sales workflow. |
| Deployment | 3 | Asset paths, reproducible packaging, and a packaged browser smoke test. |

| Outside the verified scope | Status |
| --- | --- |
| Full end-to-end workflows across all Tryton business modules | Not established by the suite. |
| Arbitrary custom XML views and third-party extensions | Not covered in general; the tests exercise specific cases. |
| Production hardening and long-term support | Out of scope. |
| Parity beyond the pinned Tryton 8.3 target | Not established. The live 8.2 demo is a preview, not a parity target. |

Pull request CI runs the suites and checks their reports against the catalog.
To reproduce the release gate, generate the reports as described in the
[test rig guide](test-rig/README.md), then run `pnpm run test:matrix:release`.
The matrix command checks existing evidence; it does not run the test suites.

## Local development and testing

Use Node.js **24.15 or later in the 24.x series**.

```sh
corepack enable
pnpm install --frozen-lockfile
pnpm run dev
```

Vite serves the frontend only. To log in locally, serve the client and the
[pinned Tryton 8.3 backend](test-rig/tryton-revision) through the same origin,
routing RPC and session requests to Tryton. The
[release guide](docs/RELEASE.md) documents the reverse proxy and cookie path
rewrite needed when serving under a subpath.

```sh
pnpm test
pnpm exec playwright install --with-deps chromium firefox webkit
pnpm run test:browser
pnpm run lint
pnpm run typecheck
pnpm run build
```

Unit and browser fixture tests do not require a running Tryton server.
See the [test rig guide](test-rig/README.md) to run the upstream oracle and
real-backend checks or restore a local demo database.

## License

GNU General Public License version 3 or later (`GPL-3.0-or-later`).
See [LICENSE](LICENSE) and [COPYRIGHT](COPYRIGHT) for terms and upstream notices.
