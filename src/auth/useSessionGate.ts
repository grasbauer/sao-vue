/* This file is part of Tryton. The COPYRIGHT file contains the notices and license terms. */
import { nextTick, onMounted, onUnmounted, shallowRef, ref, watch } from 'vue'
import { isDynamicLocale, loadLocale } from '../i18n/locale'
import type { Direction, Locale } from '../i18n/locale'
import { RpcError } from '../protocol/errors'
import { BusService, createBusId } from '../services/bus'
import { AuthApi, AuthCancelled, authStatus, trytonSeries } from './api'
import type { AskChallenge, AuthService, Challenge } from './api'
import { databaseFromHash, openServicePopup, popupDisabled } from './browser'
import { demoConnection } from './demo'
import { isDatabase, SessionRepository } from './repository'
import type { SessionIdentity } from './repository'
import { SessionController } from './session'

export function useSessionGate(locale: Locale) {
  const connection = demoConnection(window.location.href, window.sessionStorage)
  const api = new AuthApi(connection.baseUrl, connection.send)
  const database = ref(databaseFromHash(window.location.hash) ?? '')
  const login = ref('')
  const databases = ref<string[]>([])
  const services = ref<AuthService[]>([])
  const identity = shallowRef<SessionIdentity>()
  const busy = ref(false)
  const ready = ref(false)
  const error = ref('')
  const databaseField = ref<HTMLInputElement | HTMLSelectElement>()
  const loginField = ref<HTMLInputElement>()
  const dialog = ref<HTMLDialogElement>()
  const answer = ref('')
  const notice = ref('')
  const resetBusy = ref(false)
  const serviceDisabled = popupDisabled(window)

  type Prompt = { challenge: Challenge; reset: () => Promise<void>; finish: (value: string | null) => void }
    | { open: () => Promise<SessionIdentity | null>; finish: (value: SessionIdentity | null) => void }
  const prompt = shallowRef<Prompt>()

  const ask: AskChallenge = (challenge, reset) => new Promise(finish => {
    prompt.value = { challenge, reset, finish }
  })

  const clientId = createBusId()
  const bus = new BusService(clientId, { fetch: connection.send })
  const session = new SessionController(api, new SessionRepository(window.localStorage, window.sessionStorage),
    clientId, locale.language.replaceAll('-', '_'), ask,
    (database, service, renew) => {
      const open = () => openServicePopup(window, database, service, renew)
      if (!renew) return open()
      return new Promise(finish => { prompt.value = { open, finish } })
    }, bus)

  watch(prompt, value => {
    answer.value = ''
    notice.value = ''
    if (value) dialog.value?.showModal()
    else dialog.value?.close()
  }, { flush: 'post' })

  function cancelPrompt() {
    prompt.value?.finish(null)
    prompt.value = undefined
  }

  async function submitPrompt() {
    const current = prompt.value
    if (!current) return
    prompt.value = undefined
    if ('challenge' in current) current.finish(answer.value)
    else current.finish(await current.open())
  }

  function describe(error: unknown): string {
    if (authStatus(error, 401) || authStatus(error, 403)) return locale.gettext('Access denied.')
    if (authStatus(error, 429)) return locale.gettext('Too many requests. Try again later.')
    if (authStatus(error, 404)) return locale.gettext('Not found.')
    if (error instanceof RpcError && ['network', 'unreachable'].includes(error.failure.kind)) {
      return locale.gettext('Unable to reach the server.')
    }
    return locale.gettext('Authentication failed.')
  }

  async function resetPassword() {
    const current = prompt.value
    if (resetBusy.value || !current || !('reset' in current)) return
    resetBusy.value = true
    try {
      await current.reset()
      if (prompt.value === current) {
        notice.value = locale.gettext('A request to reset your password has been sent.\nPlease check your mailbox.')
      }
    } catch (error) {
      if (prompt.value === current) notice.value = describe(error)
    } finally {
      resetBusy.value = false
      if (prompt.value === current) dialog.value?.querySelector('input')?.focus()
    }
  }

  let localeSyncEpoch = 0

  async function syncSessionLocale() {
    if (!isDynamicLocale(locale) || !session.current) return
    const { language, language_direction: languageDirection } = session.context
    if (typeof language !== 'string' || !language) return
    const direction: Direction | undefined = languageDirection === 'rtl' || languageDirection === 'ltr'
      ? languageDirection
      : undefined
    const epoch = ++localeSyncEpoch
    try {
      const next = await loadLocale(language, direction)
      if (epoch !== localeSyncEpoch) return
      locale.setLocale(next)
      document.documentElement.lang = locale.language
      document.documentElement.dir = locale.direction
    } catch {
      // Keep the current catalog if a locale chunk cannot be loaded.
    }
  }

  async function perform(action: () => Promise<void>, restoring = false) {
    if (busy.value) return
    busy.value = true
    error.value = ''
    try {
      await action()
      await syncSessionLocale()
    } catch (cause) {
      if (cause instanceof AuthCancelled) {
        if (restoring) error.value = locale.gettext('Your session has expired. Please log in again.')
      } else {
        error.value = describe(cause)
      }
    } finally {
      identity.value = session.current
      const activeDatabase = identity.value?.database
      if (activeDatabase && databaseFromHash(window.location.hash) !== activeDatabase) {
        window.location.hash = encodeURIComponent(activeDatabase)
      }
      busy.value = false
      await nextTick()
      if (!identity.value && ready.value) {
        if (!database.value) databaseField.value?.focus()
        else loginField.value?.focus()
      }
    }
  }

  function authenticate(service?: AuthService) {
    const name = database.value.trim()
    const user = login.value.trim()
    if (!isDatabase(name)) {
      databaseField.value?.focus()
      error.value = locale.gettext('Enter a valid database name.')
      return
    }
    if (service) void perform(() => session.loginService(name, service.url))
    else if (user) void perform(() => session.login(name, user))
  }

  async function initialize() {
    await perform(async () => {
      let version: string
      try {
        version = await api.serverVersion()
      } catch {
        error.value = locale.gettext('Could not connect to the server.')
        return
      }
      if (version.split('.').slice(0, 2).join('.') !== trytonSeries) {
        error.value = locale.gettext('Incompatible version of the server.')
        return
      }
      const linkedDatabase = database.value
      const [list, authServices] = await Promise.all([
        api.databases().catch(() => []),
        api.services().catch(() => []),
      ])
      databases.value = list
      services.value = authServices
      if (!linkedDatabase && list.length === 1) database.value = list[0]
      ready.value = true
      if (linkedDatabase) await session.restore(linkedDatabase)
    }, true)
  }

  function logout() {
    return perform(() => session.logout())
  }

  const unsubscribeSession = session.subscribe(() => {
    identity.value = session.current
  })

  onMounted(initialize)
  onUnmounted(() => {
    unsubscribeSession()
    bus.dispose()
  })

  return {
    answer, authenticate, bus, busy, cancelPrompt, database, databaseField, databases, dialog, error,
    identity, initialize, login, loginField, logout, notice, prompt, ready, resetBusy, resetPassword,
    serviceDisabled, services, session, submitPrompt, syncSessionLocale,
  }
}
