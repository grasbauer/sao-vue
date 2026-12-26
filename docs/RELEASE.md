# Release, deployment, and rollback

This repository releases the Vue/TypeScript Sao client as a static distribution. The release is validated against the pinned Tryton backend revision `9a1584eb97468065c37b9be1b73cf4a9654de697`; keep the server on that revision unless a later release explicitly repins it.

## Reproducible distribution

Build from the exact release commit in a clean checkout:

```sh
corepack enable
pnpm install --frozen-lockfile
pnpm run lint
pnpm run typecheck
SAO_DEPLOY_BASE=/sao/ pnpm run test:deployment
```

The deployment gate writes `.artifacts/deployment/sao-vue-dist.tar.gz` plus three evidence reports:

- `artifact-report.json` — emitted files are confined to the configured base path;
- `package-report.json` — package byte count and SHA-256 digest, with a byte-identical repeat-build digest;
- `smoke-report.json` — Chromium smoke of the production assets below `/sao/`.

The archive is reproducible for an unchanged source tree: the deployment gate builds the client twice, compares both output trees, archives each result with sorted entries, numeric zero ownership and Unix epoch timestamps, and requires identical byte counts and SHA-256 digests. Rebuilding the same commit in a clean checkout must produce the same SHA-256 recorded in `package-report.json`.

Before installing a downloaded or copied archive, verify it against the digest from the release evidence:

```sh
sha256sum sao-vue-dist.tar.gz
printf '%s  sao-vue-dist.tar.gz\n' '<sha256 from package-report.json>' | sha256sum -c -
```

## Installation layout

Use a versioned installation so rollback does not require rebuilding:

```sh
release=/var/www/sao-vue/releases/$(jq -r .sha256 .artifacts/deployment/package-report.json)
install -d "$release"
tar -xzf .artifacts/deployment/sao-vue-dist.tar.gz -C "$release"
ln -sfn "$release" /var/www/sao-vue/current
```

Keep the symlink target immutable after activation. To deploy another build, unpack it into a new directory and move only the `current` symlink. Optional site hooks may be overlaid as `custom.js` and `custom.css` inside the release directory before activation; they are loaded by `index.html` when present.

Serve the distribution at the same base used at build time. For the default build that base is `/sao/`; using another base requires rebuilding with `SAO_DEPLOY_BASE=/your/base/`.

## Reverse proxy requirements

The browser must reach the static client and the Tryton JSON-RPC endpoints on one origin below the deployment base. The proxy must strip the base prefix before forwarding to Tryton and must rewrite session cookie paths back under the base. Without that rewrite, Tryton emits cookies such as `Path=/database`, which the browser will not send to `/sao/database/...`.

An nginx deployment can use this shape:

```nginx
location /sao/ {
    alias /var/www/sao-vue/current/;
    index index.html;
    try_files $uri $uri/ @sao_backend;
}

location @sao_backend {
    rewrite ^/sao(/.*)$ $1 break;
    proxy_pass http://127.0.0.1:8000;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_cookie_path / /sao/;
    proxy_read_timeout 11m;
    proxy_buffering off;
}
```

The long timeout accommodates Tryton's long-polling bus endpoint. Hashed files under `assets/` may be cached immutably; `index.html`, `custom.js`, and `custom.css` should be served with no-cache revalidation so activating a symlink is visible immediately.

## Production smoke

The release gate includes a production smoke that uses the packaged production assets rather than the Vite development server. It restores a disposable fixture database for the pinned backend, serves the production build below `/sao/`, reverse-proxies JSON-RPC/session traffic to real `trytond`, verifies the cookie-path rewrite, signs in through Chromium, reloads preferences, and rejects browser errors, escaped asset URLs, failed requests, and backend 5xx responses.

Run it locally with:

```sh
bash test-rig/fixture/run.sh production-smoke
```

The detailed evidence is `.artifacts/fixture/production-smoke-report.json`; the suite-level release evidence is the `production-smoke` entry in `.artifacts/fixture/report.json`.

## Verification gates

A release candidate must run every gate from the same source tree and then the release-mode matrix:

```sh
corepack enable
pnpm install --frozen-lockfile
pnpm run lint
pnpm run typecheck
pnpm run test:unit:report
pnpm run test:browser
pnpm run test:deployment
bash test-rig/oracle/run.sh
bash test-rig/fixture/run.sh setup
bash test-rig/fixture/run.sh smoke
bash test-rig/fixture/run.sh handshake
bash test-rig/fixture/run.sh csv
bash test-rig/fixture/run.sh email
bash test-rig/fixture/run.sh production-smoke
bash test-rig/fixture/run.sh sales
pnpm run test:matrix:release
```

`pnpm run test:matrix:release` passes `--release true` to the matrix checker. Release mode requires every catalogued scenario ID to have passing current-tree evidence, all three browser projects, all 74 upstream oracle cases and their unit ports, every fixture suite, all deployment checks, zero failed/skipped/todo/flaky/retry-only results, this release document, and no remaining incomplete-feature placeholder in `src`.

Archive these files with the release revision:

- `.artifacts/unit/vitest-results.json`
- `.artifacts/parity/playwright-results.json`
- `.artifacts/oracle/report.json`
- `.artifacts/fixture/report.json`
- `.artifacts/fixture/seed-manifest.json`
- `.artifacts/fixture/production-smoke-report.json`
- `.artifacts/deployment/artifact-report.json`
- `.artifacts/deployment/package-report.json`
- `.artifacts/deployment/smoke-report.json`
- `.artifacts/parity/matrix-report.json` and `matrix-report.tsv`
- `sao-vue-dist.tar.gz`

## Rollback

The distribution is client-only and does not migrate the Tryton database. Rolling back the client is therefore an atomic static-file operation:

1. Confirm that the previous release directory still exists and that its archive digest was verified when it was installed.
2. Point the symlink back to it:

   ```sh
   ln -sfn /var/www/sao-vue/releases/<previous-release> /var/www/sao-vue/current
   ```

3. Clear or bypass any shared cache for `index.html`, `custom.js`, and `custom.css`; hashed asset files do not need invalidation.
4. Repeat the production smoke or an equivalent login/navigation check against the pinned backend.
5. Keep the failed release directory for diagnosis until the replacement release is verified, then remove it according to normal retention policy.

If a deployment also changed the Tryton server or database, roll those back with the server/database backup procedure that owns them before rolling back this static client. Do not point an older client at a database schema newer than the Tryton revision it was validated against.
