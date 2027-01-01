# @sao-vue/sdk

Framework-neutral SDK for [Tryton](https://www.tryton.org/) JSON-RPC: sessions,
models, records and domains — no Vue, no DOM required beyond `fetch`.

## The 10-minute path

```ts
import { createSession, login } from '@sao-vue/sdk'

// Password login (challenge loop: TOTP etc. via `ask`)
const session = await login({
  database: 'demo8.2',
  login: 'demo',
  password: 'demo',
  ask: async challenge => prompt(challenge.message), // optional
})

// …or attach to an existing cookie/session:
const attached = createSession({ database: 'demo8.2' })

// Read data
const parties = session.getModel('party.party')   // shared, memoized
await parties.fieldsGet()                        // fields_get → typed fields
const group = await parties.searchGroup([['name', 'ilike', 'a%']])
for (const party of group) {
  party.fieldGet('name')            // raw value: 'Albright Memorial Library'
  party.fieldGetClient('categories') // display value: rec_name / formatted
}

// Write data
party.fieldSetClient('name', 'New name')  // marks dirty, runs on_change
await party.save()                        // write + _timestamp + reload
```

Model methods mirror their RPC counterparts 1:1 — what you call is what the
server sees (`model.<name>.<method>`):

| SDK | RPC |
| --- | --- |
| `model.fieldsGet(names?)` | `fields_get` |
| `model.search(domain, {offset,limit,order})` | `search` |
| `model.searchCount(domain)` | `search_count` |
| `model.searchRead(domain, fields)` | `search_read` |
| `model.read(ids, fields)` | `read` |
| `model.create([values])` | `create` |
| `model.write(ids, values)` | `write` |
| `model.delete(ids)` | `delete` |
| `model.copy(records)` | `copy` |
| `model.defaultGet(fields)` | `default_get` |
| `model.execute(method, params)` | any other `model.X.<method>` |

### `fieldGet` vs `fieldGetClient`

`fieldGet` returns the stored value (id, `Decimal`, `DateOnly`, `Group`).
`fieldGetClient` returns what a user would see (rec_name, formatted number,
selection label). For relations:

```ts
line.fieldGet('product')        // 7          (the id)
line.fieldGetClient('product')  // '[SYN-1] Synthetic alpha'  (rec_name)
line.fieldGetClient('lines')    // Group of child records (one2many/many2many)
```

`record.model.fields[name]` tells you whether a field exists — no separate
capability probing needed.

### Children (one2many)

```ts
const lines = record.fieldGetClient('lines') // Group, lazily materialized
await lines.model.fieldsGet()               // no-op once fields are loaded
const FIELDS = ['product', 'quantity']       // what your UI actually needs
await Promise.all([...lines].map(line => line.load(FIELDS)))
```

Records returned by `group.load()` / `searchGroup()` are stubs — `record.load`
fetches them (sibling records are batched into one `read` when possible).

`load('*')` fetches **every** field including lazy computed ones — convenient,
but a broken server-side function field fails the whole `read` (the record ends
up `record.exception` with `null` values). Prefer naming the fields you use;
unknown names are ignored. `record.save()` reloads `'*'` by default — use
`save(false)` + `load(fields)` to reload only what you render.

### Errors

Every failure is an `RpcError` with a typed `failure.kind`:

```ts
import { RpcError } from '@sao-vue/sdk'
try { … } catch (e) {
  if (e instanceof RpcError && e.failure.kind === 'unauthorized') showLogin()
}
// kinds: network | unreachable | unauthorized | unavailable | http |
//        invalid-response | server | user-warning | concurrency
```

### Dev proxy

Tryton validates `Origin` against `Host`. For a Vite dev server:

```ts
// vite.config.ts
const backend = process.env.TRYTON_BACKEND // e.g. https://demo8.2.tryton.org
export default defineConfig({
  server: backend === undefined ? {} : {
    proxy: {
      '/demo8.2/': {
        target: backend, changeOrigin: true,
        headers: { Origin: backend },
      },
    },
  },
})
```

`TRYTON_BACKEND=… vite dev` — requests to `/demo8.2/*` go to the server,
same-origin from the browser's perspective (cookies just work).

### SSO

```ts
import { authenticationServices, openServicePopup, serviceSession } from '@sao-vue/sdk'
const services = await authenticationServices({ baseUrl: '/' })
const identity = await openServicePopup(window, { database, service: services[0].url })
const session = identity ? await serviceSession(identity) : null
```

On the `next` callback page, call `handleServiceCallback(window)` first — it
posts the identity back to the opener and closes itself.

### Testing

`DataSession` is a two-member interface — fakes are three lines:

```ts
const session: DataSession = {
  context: {},
  call: async request => { /* switch on request.method */ },
}
```

## Full example

`packages/app-inventory` is a complete app (~1k lines incl. UI) built on this
SDK — list records, drill into children, write values back.
