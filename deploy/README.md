# GitHub Pages + official Tryton demo

The Vue frontend is static and hosted by GitHub Pages. The proxy runs on a
separate HTTPS host with a **stable outbound IP**; Tryton binds sessions to that
IP. The proxy defaults to the official `https://demo8.2.tryton.org/` backend
and serves only the required RPC/session/bus routes. No Tryton secrets are
needed for the demo. This is shared public data, reset daily; use read-only
exploration.

## 1. Start the proxy

From a checkout of this repository, with Node.js 24:

```sh
SAO_DEMO_ORIGIN=https://grasbauer.github.io node deploy/demo-proxy.mjs
```

To use another Tryton server, set `TRYTON_BACKEND_URL` to its HTTP(S) base URL,
including any path prefix. Set `TRYTON_DATABASE` to a comma-separated list of
allowed database names; if unset or empty, any valid database name is accepted.
These variables also configure the Vercel proxy. The database list applies
to database-scoped routes, not to the server-level `/rpc/` endpoint.

The process listens on `127.0.0.1:8787`. Keep it running using your existing
process supervisor. Or, if Docker Compose is already available:

```sh
docker compose -f deploy/compose.yaml up -d --build
```

For a custom backend or allowlist with Compose, add these variables to the
`proxy` service's `environment` section.

Put it behind your existing HTTPS reverse proxy. For Caddy, replace
`tryton-proxy.example.org` in `deploy/Caddyfile` with your proxy hostname and
include that block in your existing Caddy configuration. Do not replace your
server's existing configuration or expose port 8787 publicly. The hostname
must resolve to this server and have a valid TLS certificate.

With nginx, forward the complete request path to `http://127.0.0.1:8787` and
allow responses to take at least 60 seconds (bus polls can take 55 seconds).
Never log `X-Sao-Demo-Session` headers or request/response bodies. Allow only
the Pages origin: `https://grasbauer.github.io`, without `/sao-vue/` or a
trailing slash. For a custom Pages domain, change `SAO_DEMO_ORIGIN` accordingly.

Check liveness and the browser preflight (replace the hostname):

```sh
curl --fail https://tryton-proxy.example.org/healthz
curl -i -X OPTIONS https://tryton-proxy.example.org/demo8.2/session/login \
  -H 'Origin: https://grasbauer.github.io' \
  -H 'Access-Control-Request-Method: POST' \
  -H 'Access-Control-Request-Headers: content-type,x-requested-with,x-sao-demo-session'
```

Expect `ok`, then HTTP 204 and the exact `Access-Control-Allow-Origin`.
Send the public **HTTPS URL** to whoever configures Pages; SSH access is not
required if you start the proxy yourself.

## 2. Enable GitHub Pages

1. In [Pages settings](https://github.com/grasbauer/sao-vue/settings/pages),
   select **GitHub Actions** as the build/deployment source.
2. In [Actions variables](https://github.com/grasbauer/sao-vue/settings/variables/actions),
   add the repository variable `TRYTON_DEMO_PROXY_URL`, for example
   `https://tryton-proxy.example.org/`. This is public configuration, not a secret.
   It must be an HTTPS origin, with no credentials, path prefix, query or fragment.
3. Run [GitHub Pages demo](https://github.com/grasbauer/sao-vue/actions/workflows/pages.yml)
   manually on `main`. Future pushes to `main` publish
   automatically; CI runs only on pull requests. Without the variable, the deployment workflow is skipped.
4. Open `https://grasbauer.github.io/sao-vue/#demo8.2`, log in as `demo`
   (currently no password), and confirm business modules load. The URL is only
   live after the first successful Pages deployment, not merely after merging.

The workflow uses the base path reported by GitHub Pages, sets
`VITE_TRYTON_SERIES=8.2` and `VITE_TRYTON_DEMO_PROXY_URL`, and uploads only `dist`.
For a local equivalent build:

```sh
VITE_TRYTON_SERIES=8.2 VITE_TRYTON_DEMO_PROXY_URL=https://tryton-proxy.example.org/ \
  npm run build -- --base=/sao-vue/
```

## Session and deployment boundaries

Pages and the proxy are different sites. Relying on cross-site cookies would
break browsers that block third-party cookies. The demo instead uses a random
256-bit bearer token in the frontend tab's `sessionStorage` and sends it only
to the configured proxy origin. It survives a reload but is not placed in URLs
or localStorage. Treat it as a session secret; JavaScript on the frontend origin
can access it. Redirects are rejected and browser cookies are never sent.

The proxy retains only the upstream `tryton_session` cookie in process memory,
never returns `Set-Cookie` to the browser, and never forwards browser cookies,
authorization headers or the demo token to Tryton. Sessions expire after four
hours and on logout, with a limit of 500 stored sessions and a 2 MiB request
limit. Restarting the process logs everyone out; run one process, without a
load balancer spreading requests across replicas. An idle bus poll ends with
204. This is not a production authentication gateway or an arbitrary URL proxy.

Normal builds without `VITE_TRYTON_DEMO_PROXY_URL` retain the existing
same-origin HttpOnly-cookie flow and Tryton 8.3 version check. Vercel's existing
same-origin deployment remains available independently.

## Rollback

Automatic publication only deploys the current `main` revision. If a newer
commit is building or failed, the existing live demo stays unchanged rather
than publishing an older revision later. For an intentional rollback, use
**Re-run all jobs** on the last known-good Pages workflow run: explicit reruns
(`run_attempt > 1`) may republish that already-selected revision. Keep the
repository variable set during the rollback; remove it afterwards if you want
to stop automatic publication. Stop the standalone
proxy with your process supervisor (or `docker compose -f deploy/compose.yaml down`).
The private same-origin installation is unaffected.
