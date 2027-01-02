# @sao-vue/app-kit

Shared session/login shell for standalone [`@sao-vue/sdk`](../sdk) apps —
the boilerplate every app needs exactly once.

```ts
const kit = useSession({ database: 'demo8.2' })

// wraps any SDK call: maps RpcError 'unauthorized' → re-auth, then retries
const rows = await kit.guard(session => loadThings(session))
```

```vue
<SaoAuthGate :kit="kit" :database="database" @signed-in="reload">
  <!-- app content; replaced by a login form while loginRequired -->
</SaoAuthGate>
```

- `useSession(options)` — `session`, `identity`, `loginRequired`,
  `loginBusy`, `loginError`, `signIn(name, password)`, `renewService()`,
  `switchUser()`, `guard(fn)`
- `signIn` runs the SDK login (challenge loop incl. device cookie) and
  renews/stores the device cookie in `localStorage` (`sao_device_cookies`,
  same shape as the client — cookies are shared)
- **Session renewal:** `guard` holds a call that hits `unauthorized` when an
  `identity` is known. The gate then shows a re-auth prompt — password only
  (login name kept) or a "Sign in with \<service\>" button that reopens the
  SSO popup (`renew` is verified, so only the same user can resume). A new
  session resolves the hold and the original call is retried once;
  concurrent 401s share one renewal. `switchUser()` abandons the hold and
  shows the full login form instead. With no `identity` yet, `guard` just
  sets `loginRequired` and rethrows — the app decides (`errorText` /
  `isUnauthorized` helpers).
- `options.session` injects an existing `DataSession` (tests, embedding);
  `options.openPopup` swaps the SSO popup opener (tests)

`packages/app-inventory` uses this for its whole auth flow.
