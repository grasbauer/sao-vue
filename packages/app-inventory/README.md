# @sao-vue/app-inventory

Reference app for the [`@sao-vue/sdk`](../sdk) — a standalone inventory-counting
client (`stock.inventory`), intentionally **not** part of the main client.
It exists to prove that a minimal app needs only the SDK: session, login,
models, records, writes.

- `src/inventory.ts` — the whole data layer (~130 lines): `getModel` →
  `searchGroup` → `fieldGetClient` children → `fieldSetClient` + `save`
- `src/App.vue` — login shell + navigation (~230 lines)
- `src/Inventur.vue` — the counting UI

```bash
TRYTON_BACKEND=https://demo8.2.tryton.org pnpm dev   # http://localhost:5199
pnpm test
```
