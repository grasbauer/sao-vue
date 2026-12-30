import { expect, test } from '@playwright/test'
import type { BrowserContext, Page } from '@playwright/test'

interface RequestData {
  id: number
  method: string
  params: unknown[]
}

const menuAction = JSON.stringify({
  type: 'ir.action.act_window',
  name: 'Menu',
  res_model: 'ir.ui.menu',
  views: [[10, 'tree']],
  pyson_context: '{}',
  pyson_domain: '[["parent","=",null]]',
  pyson_order: 'null',
  pyson_search_value: '[]',
  domains: [],
})

const svg = '<svg xmlns="http://www.w3.org/2000/svg"><path d="M1 1h2v2H1z"/></svg>'

function preferences(contextOnly: boolean, language = 'en') {
  const base = {
    language,
    language_direction: 'ltr',
    'company.rec_name': 'Fixture',
    locale: { grouping: [] },
  }
  return contextOnly ? base : {
    ...base,
    company: 1,
    company_filter: 'current',
    status_bar: 'Demo User',
    actions: [],
    pyson_menu: menuAction,
  }
}

async function tryton(context: BrowserContext, options: {
  stale?: boolean
  denied?: boolean
  manual?: boolean
  noPartyAccess?: boolean
  notificationCount?: number
  notifications?: Record<string, unknown>[]
  bus?: boolean
  busCount?: number
  board?: boolean
  preferenceLanguage?: string
} = {}) {
  const requests: { path: string; body: RequestData }[] = []
  let authenticated = false
  let preferenceLanguage = options.preferenceLanguage ?? 'en'
  if (options.bus) {
    let sentUserNotification = false
    await context.route(/\/fixture\/bus$/, async route => {
      const body = route.request().postDataJSON() as { channels?: string[] }
      if (!body.channels?.includes('notification:12')) return route.fulfill({ status: 204 })
      if (sentUserNotification) return new Promise(() => {})
      sentUserNotification = true
      return route.fulfill({
        json: {
          channel: 'notification:12',
          message: {
            message_id: 'notification-message-1',
            type: 'user-notification',
            count: options.busCount ?? options.notificationCount ?? 1,
            content: ['Browser notification body'],
          },
        },
      })
    })
  }
  await context.route(/\/(rpc\/|session\/(?:login|logout))$/, async route => {
    const path = new URL(route.request().url()).pathname
    const body = route.request().postDataJSON() as RequestData
    requests.push({ path, body })
    const result = (result: unknown) => route.fulfill({ json: { id: body.id, result } })
    const challenge = (name: string, message: string, type: string) => route.fulfill({
      json: { id: body.id, error: ['LoginException', [name, message, type]] },
    })
    if (path.endsWith('/session/logout')) {
      expect(body).toEqual({})
      authenticated = false
      return result(null)
    }
    switch (body.method) {
      case 'common.server.version':
        expect(body.params).toEqual([])
        return result('8.3')
      case 'common.db.list':
        expect(body.params).toEqual([])
        return options.manual ? route.fulfill({ status: 403 }) : result(['fixture', 'other'])
      case 'common.authentication.services':
        expect(body.params).toEqual([])
        return result([{ name: 'Example provider', url: '/auth/example', icon: null }])
      case 'common.db.login': {
        expect(path).toBe('/fixture/session/login')
        const [login, params, language] = body.params as [string, Record<string, string | null>, string]
        expect([login, language]).toEqual(['demo', 'en'])
        expect(params.device_cookie).toBe(options.stale ? 'old-device' : null)
        if (options.denied) return route.fulfill({ status: 401 })
        if (!params.password) return challenge('password', 'Password?', 'password')
        if (params.password === 'wrong-password') return route.fulfill({ status: 401 })
        expect(params.password).toBe('fixture-password')
        if (!params.code) return challenge('code', 'Verification code?', 'char')
        expect(params.code).toBe('fixture-code')
        authenticated = true
        return result([12, options.bus ? new URL('/', route.request().url()).href : null])
      }
      case 'common.db.reset_password':
        expect(path).toBe('/fixture/rpc/')
        expect(body.params).toEqual(['demo', 'en'])
        return result(null)
      case 'model.res.user.get_preferences': {
        expect(path).toBe('/fixture/rpc/')
        const contextOnly = body.params[0] === true
        expect(body.params[1]).toMatchObject({ client: expect.any(String) })
        if (authenticated) return result(preferences(contextOnly, preferenceLanguage))
        expect(route.request().headers()['x-requested-with']).toBe('XMLHttpRequest')
        return route.fulfill({ status: 401 })
      }
      case 'model.res.user.get_preferences_fields_view':
        return result({
          type: 'form',
          view_id: 60,
          model: 'res.user',
          arch: `<form>
            <label name="language"/><field name="language" widget="selection"/><newline/>
            <label name="company"/>
            <group id="company" col="-1">
              <field name="company" widget="selection"/>
              <label name="company_filter"/><field name="company_filter"/>
            </group>
          </form>`,
          fields: {
            company: { type: 'selection', string: 'Current Company', selection: [[1, 'Dunder Mifflin']] },
            company_filter: { type: 'selection', string: 'Company Filter', selection: [['current', 'Current']] },
            language: {
              context: '{}',
              loading: 'eager',
              name: 'language',
              on_change: [],
              on_change_with: [],
              readonly: false,
              required: false,
              states: '{"readonly":{"__class__":"Not","v":{"__class__":"Eval","v":"active","d":true}}}',
              type: 'selection',
              searchable: true,
              sortable: true,
              string: 'Language',
              help: '',
              datetime_field: null,
              search_context: '{}',
              search_order: 'null',
              create: true,
              delete: true,
              selection: [['en', 'English'], ['de', 'Deutsch']],
            },
          },
        })
      case 'model.res.user.set_preferences': {
        const values = body.params[0] as Record<string, unknown>
        if (typeof values.language === 'string') preferenceLanguage = values.language
        return result(null)
      }
      case 'model.res.user.device.renew':
        expect(path).toBe('/fixture/rpc/')
        expect(body.params[0]).toBe(options.stale ? 'old-device' : null)
        expect(body.params[1]).toMatchObject({ client: expect.any(String) })
        return result('new-device')
      case 'model.res.notification.get_count':
        expect(body.params).toEqual([expect.objectContaining({ client: expect.any(String) })])
        return result(options.notificationCount ?? 0)
      case 'model.res.notification.get':
        expect(body.params).toEqual([expect.objectContaining({ client: expect.any(String) })])
        return result(options.notifications ?? [])
      case 'model.res.notification.mark_read':
        expect(body.params[0]).toHaveLength(1)
        return result(null)
      case 'model.ir.model.list_history':
      case 'model.ir.chat.channel.get_models':
        return result([])
      case 'model.ir.model.list_models':
        return result(options.noPartyAccess
          ? ['ir.model', 'ir.ui.menu', 'res.user', 'res.notification', 'example']
          : ['ir.model', 'ir.ui.menu', 'res.user', 'res.notification', 'party.party', 'example'])
      case 'model.ir.model.get_names':
        return result({ 'party.party': 'Party', example: 'Example', 'res.notification': 'Notification' })
      case 'model.ir.model.get_notification':
        return result({})
      case 'model.ir.model.access.get_access':
        return result(Object.fromEntries((body.params[0] as string[]).map(model => [model, {
          read: true,
          write: !(model === 'party.party' && options.noPartyAccess),
          create: !(model === 'party.party' && options.noPartyAccess),
          delete: !(model === 'party.party' && options.noPartyAccess),
        }])))
      case 'model.ir.ui.menu.search_read': {
        expect(body.params[0]).toEqual([['parent', '=', null]])
        expect(body.params[4]).toEqual(['name', 'icon', 'favorite', 'childs'])
        return result(options.board
          ? [
            { id: 1, name: 'Administration', icon: 'tryton-settings', favorite: false, childs: [] },
            { id: 5, name: 'Dashboard', icon: null, favorite: false, childs: [] },
          ]
          : [
            { id: 1, name: 'Administration', icon: 'tryton-settings', favorite: false, childs: [2] },
            { id: 3, name: 'Parties', icon: 'tryton-folder', favorite: true, childs: [] },
          ])
      }
      case 'model.ir.ui.menu.read': {
        expect(body.params[0]).toEqual([2])
        return result([
          { id: 2, name: 'Parties', icon: 'tryton-launch', favorite: false, childs: [] },
        ])
      }
      case 'model.ir.ui.icon.list_icons':
        return result([[1, 'tryton-settings'], [2, 'tryton-folder']])
      case 'model.ir.ui.icon.read':
        return result((body.params[0] as number[]).map((id, index) => ({
          id, name: ['tryton-settings', 'tryton-folder'][index] ?? 'tryton-folder', icon: svg,
        })))
      case 'model.ir.ui.menu.favorite.get':
        return result([[3, 'Parties', 'tryton-folder']])
      case 'model.ir.ui.menu.favorite.set':
      case 'model.ir.ui.menu.favorite.unset':
        return result(null)
      case 'model.ir.model.global_search':
        expect(body.params.slice(0, 3)).toEqual(['Example', 1000, 'ir.ui.menu'])
        return result([
          [0.9, 'party.party', 'Party', 4, 'Example Party', 'tryton-users'],
          [0.8, 'ir.ui.menu', 'Menu', 2, 'Administration / Users', 'tryton-users'],
        ])
      case 'model.ir.action.keyword.get_keyword':
        expect(body.params[0]).toBe('tree_open')
        return result([options.board
          ? {
            id: 21,
            type: 'ir.action.act_window',
            name: 'Dashboard',
            res_model: null,
            view_id: [11, 'board'],
            pyson_context: '{}',
            pyson_domain: '[]',
            pyson_order: 'null',
            pyson_search_value: '[]',
            domains: [],
          }
          : {
            id: 20,
            type: 'ir.action.act_window',
            name: 'Parties',
            res_model: 'party.party',
            views: [[30, 'tree'], [31, 'form']],
            pyson_context: '{}',
            pyson_domain: '[]',
            pyson_order: 'null',
            pyson_search_value: '[]',
            domains: [],
          }])
      case 'model.ir.ui.view.view_get':
        expect(body.params[0]).toBe(11)
        return result({ arch: '<board><action name="parties"/></board>', view_id: 11 })
      case 'model.ir.action.act_window.get':
        expect(body.params[0]).toBe('parties')
        return result({
          type: 'ir.action.act_window',
          name: 'Parties',
          res_model: 'party.party',
          views: [[30, 'tree']],
          pyson_context: '{}',
          pyson_domain: '[]',
          pyson_order: 'null',
          pyson_search_value: '[]',
          domains: [],
          limit: null,
        })
      case 'model.party.party.fields_view_get': {
        const type = body.params[1]
        return result(type === 'form'
          ? { type: 'form', view_id: 31, arch: '<form><field name="name"/></form>', fields: { name: { name: 'name', type: 'char', string: 'Name' } } }
          : { type: 'tree', view_id: 30, arch: '<tree><field name="name"/></tree>', fields: { name: { name: 'name', type: 'char', string: 'Name' } } })
      }
      case 'model.party.party.search':
        return result([4])
      case 'model.ir.lang.search_read':
        return result([{ code: 'en', name: 'English' }])
      case 'model.party.party.fields_get':
        return result({
          name: { name: 'name', type: 'char', string: 'Name', translate: true },
        })
      case 'model.ir.export.get':
        return result([])
      case 'model.party.party.read':
        return result((body.params[0] as number[]).map(id => ({
          id, name: 'Example Party', rec_name: 'Example Party', _timestamp: '2024-01-01T00:00:00', _write: true, _delete: true,
        })))
      case 'model.res.notification.fields_view_get': {
        const type = body.params[1]
        const fields = {
          label: { name: 'label', type: 'char', string: 'Label' },
          description: { name: 'description', type: 'char', string: 'Description' },
        }
        return result(type === 'form'
          ? { type: 'form', view_id: 42, arch: '<form><field name="label"/><field name="description"/></form>', fields }
          : { type: 'tree', view_id: 41, arch: '<tree><field name="label"/><field name="description"/></tree>', fields })
      }
      case 'model.res.notification.search':
        return result((options.notifications ?? []).map(row => row.id).filter(id => typeof id === 'number'))
      case 'model.res.notification.read':
        return result((body.params[0] as number[]).map(id => ({
          id,
          label: 'Notification',
          description: 'Description',
          rec_name: 'Notification',
          _timestamp: '2024-01-01T00:00:00',
          _write: true,
          _delete: true,
        })))
      case 'model.party.party.resources':
        return result({})
      case 'wizard.account_invoice.approve.create':
        return result([77, 'start', 'end'])
      case 'wizard.account_invoice.approve.execute':
        expect(body.params[0]).toBe(77)
        return result({
          view: {
            fields_view: {
              type: 'form',
              view_id: 50,
              model: 'account_invoice.approve',
              arch: '<form><label name="reason"/><field name="reason"/></form>',
              fields: {
                reason: { name: 'reason', type: 'char', string: 'Reason' },
              },
            },
            defaults: { reason: '' },
            values: {},
            buttons: [{ state: 'end', icon: 'tryton-cancel', default: false, validate: false, string: 'Cancel' }],
            state: 'start',
          },
          actions: [],
        })
      case 'wizard.account_invoice.approve.delete':
        expect(body.params[0]).toBe(77)
        return result('reload menu')
      case 'model.account_invoice.approve.default_get':
        expect(body.params[0]).toEqual(['reason'])
        return result({ reason: '' })
      case 'model.example.fields_view_get':
        return result({ type: 'form', view_id: 40, arch: '<form><field name="name"/></form>', fields: { name: { name: 'name', type: 'char', string: 'Name' } } })
      case 'model.example.read':
        return result((body.params[0] as number[]).map(id => ({
          id, name: 'Example', rec_name: 'Example', _timestamp: '2024-01-01T00:00:00', _write: true, _delete: true,
        })))
      case 'model.example.resources':
        return result({})
      default:
        throw new Error(`Unexpected fixture method: ${body.method}`)
    }
  })
  return { requests, signIn: () => { authenticated = true } }
}

async function expectAuthenticatedShell(page: Page) {
  await expect(page.locator("details[data-kind='account'] > summary")).toHaveAttribute('title', 'Demo User')
  await expect(page.getByRole('navigation', { name: /^(Menu|Menü)$/ })).toContainText('Administration')
}

async function logout(page: Page) {
  await page.locator("details[data-kind='account'] > summary").click()
  await page.getByRole('menuitem', { name: 'Logout' }).click()
}

async function startLogin(page: Page, { manualDatabase = false } = {}) {
  if (!manualDatabase) {
    await page.getByRole('combobox', { name: 'Database' }).selectOption('fixture')
  }
  await page.getByRole('textbox', { name: 'User name' }).fill(' demo ')
  await page.getByRole('button', { name: 'Login', exact: true }).click()
}

async function answerChallenges(page: Page, reset = false) {
  const password = page.getByRole('dialog', { name: 'Password?' })
  const input = password.getByLabel('Password?')
  await expect(input).toBeFocused()
  await expect(input).toHaveAttribute('type', 'password')
  if (reset) {
    await password.getByRole('button', { name: 'Reset forgotten password' }).click()
    await expect(password.getByRole('status')).toContainText('Please check your mailbox.')
  }
  await input.fill('fixture-password')
  await input.press('Enter')
  const code = page.getByRole('dialog', { name: 'Verification code?' })
  const verification = code.getByRole('textbox', { name: 'Verification code?' })
  await expect(verification).toBeFocused()
  await verification.fill('fixture-code')
  await code.getByRole('button', { name: 'OK', exact: true }).click()
}

async function seedStaleSession(context: BrowserContext, loginService: string | null = null) {
  await context.addInitScript(service => {
    localStorage.setItem('sao_session_fixture', JSON.stringify({
      login: 'demo', user_id: 12, bus_url_host: null, login_service: service,
    }))
    localStorage.setItem('sao_device_cookies', JSON.stringify({ fixture: { demo: 'old-device' } }))
  }, loginService)
}

test('discovers databases, completes password and text challenges, restores and logs out', async ({ page, context }) => {
  const { requests } = await tryton(context)
  await page.goto('/')
  await expect(page.getByRole('combobox', { name: 'Database' })).toBeVisible()
  const login = page.getByRole('button', { name: 'Login', exact: true })
  await expect(login).toHaveCSS('color', 'rgb(255, 255, 255)')
  await login.hover()
  await login.evaluate(button => Promise.all(button.getAnimations().map(animation => animation.finished)))
  await expect(login).toHaveCSS('color', 'rgb(255, 255, 255)')
  await startLogin(page)
  await answerChallenges(page, true)
  await expectAuthenticatedShell(page)
  await expect(page.locator('.sao-menu > header').getByRole('img', { name: 'Tryton' })).toHaveCount(0)
  await expect(page.locator(".sao-menu > footer details[data-kind='account'] span[dir='auto']")).toHaveText('Fixture')
  await expect(page).toHaveURL(/#fixture$/)
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('sao_device_cookies')!)))
    .toEqual({ fixture: { demo: 'new-device' } })
  expect(await page.evaluate(() => JSON.parse(sessionStorage.getItem('sao_context_fixture')!)))
    .toEqual({ language: 'en', language_direction: 'ltr' })
  const beforeReload = requests.length
  await page.reload()
  await expectAuthenticatedShell(page)
  const restoredPreference = requests.slice(beforeReload).filter(({ path, body }) =>
    path !== '/rpc/' && body.method === 'model.res.user.get_preferences' && body.params[0] === true).at(-1)
  expect(restoredPreference?.body.params).toEqual([
    true, { client: expect.any(String), language: 'en', language_direction: 'ltr' },
  ])
  expect(requests.filter(request => request.body.method === 'common.db.login')).toHaveLength(3)
  await logout(page)
  await expect(page.getByRole('heading', { name: 'Login' })).toBeVisible()
  expect(requests.at(-1)?.path).toBe('/fixture/session/logout')
  expect(await page.evaluate(() => [localStorage.getItem('sao_session_fixture'), sessionStorage.getItem('sao_context_fixture')]))
    .toEqual([null, null])
})

test('preferences follow and change the user language', async ({ page, context }) => {
  const { requests } = await tryton(context, { preferenceLanguage: 'de' })
  await page.goto('/')
  await startLogin(page)
  await answerChallenges(page)
  await expectAuthenticatedShell(page)
  await expect(page.locator('html')).toHaveAttribute('lang', 'de')
  const initialMenu = requests.filter(({ body }) => body.method === 'model.ir.ui.menu.search_read').at(-1)
  expect(initialMenu?.body.params.at(-1)).toMatchObject({ language: 'de' })

  await page.locator("details[data-kind='account'] > summary").click()
  const preferencesItem = page.getByRole('menuitem', { name: 'Einstellungen...' })
  await expect(preferencesItem).toBeVisible()
  await preferencesItem.click()
  const dialog = page.getByRole('dialog', { name: 'Preferences' })
  await expect(dialog).toBeVisible()
  expect((await dialog.boundingBox())?.width).toBeGreaterThan(700)
  const language = dialog.getByLabel('Language')
  await expect(language).toHaveValue('"de"')
  await expect(language.locator('option', { hasText: 'Deutsch' })).toHaveCount(1)
  await expect(language.locator('option', { hasText: 'English' })).toHaveCount(1)
  await expect(dialog.getByRole('button', { name: 'Abbrechen' })).toBeVisible()
  const viewRequest = requests.filter(({ body }) => body.method === 'model.res.user.get_preferences_fields_view').at(-1)
  expect(viewRequest?.body.params.at(-1)).toMatchObject({ language: 'de' })

  await language.selectOption({ label: 'English' })
  await dialog.getByRole('button', { name: 'OK', exact: true }).click()
  await expect(dialog).toBeHidden()
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
  await page.locator("details[data-kind='account'] > summary").click()
  await expect(page.getByRole('menuitem', { name: 'Preferences...' })).toBeVisible()
  const saved = requests.filter(({ body }) => body.method === 'model.res.user.set_preferences').at(-1)
  expect(saved?.body.params[0]).toMatchObject({ language: 'en' })
  const reloadedMenu = requests.filter(({ body }) => body.method === 'model.ir.ui.menu.search_read').at(-1)
  expect(reloadedMenu?.body.params.at(-1)).toMatchObject({ language: 'en' })
})

test('preferences align inline and stacked company selects', async ({ page, context }) => {
  await tryton(context)
  await page.goto('/')
  await startLogin(page)
  await answerChallenges(page)
  await expectAuthenticatedShell(page)
  await page.locator("details[data-kind='account'] > summary").click()
  await page.getByRole('menuitem', { name: 'Preferences...' }).click()

  const dialog = page.getByRole('dialog', { name: 'Preferences' })
  const company = dialog.getByRole('combobox', { name: 'Current Company:' })
  const filter = dialog.getByRole('combobox', { name: 'Company Filter' })
  await expect(company).toHaveValue('1')
  await expect(filter).toHaveValue('"current"')
  const companyBox = (await company.boundingBox())!
  const filterBox = (await filter.boundingBox())!
  expect(companyBox.x + companyBox.width).toBeLessThanOrEqual(filterBox.x)
  expect(Math.abs(companyBox.y + companyBox.height - filterBox.y - filterBox.height)).toBeLessThanOrEqual(1)
})

test('denied login leaves the deep-linked form usable when listing databases is forbidden', async ({ page, context }) => {
  const { requests } = await tryton(context, { denied: true, manual: true })
  await page.goto('/#!fixture/model/example/2')
  await expect(page.getByRole('textbox', { name: 'Database' })).toHaveValue('fixture')
  await startLogin(page, { manualDatabase: true })
  await expect(page.getByRole('alert')).toHaveText('Access denied.')
  await expect(page.getByRole('textbox', { name: 'User name' })).toBeFocused()
  await expect(page).toHaveURL(/#!fixture\/model\/example\/2$/)
  expect(requests.filter(request => request.body.method === 'common.db.login')).toHaveLength(2)
  expect(await page.evaluate(() => localStorage.getItem('sao_session_fixture'))).toBeNull()
})

test('a rejected password is explained in the reopened dialog and a correction signs in', async ({ page, context }) => {
  await tryton(context)
  await page.goto('/#fixture')
  await expect(page.getByRole('combobox', { name: 'Database' })).toBeVisible()
  await startLogin(page)
  const password = page.getByRole('dialog', { name: 'Password?' })
  const input = password.getByLabel('Password?')
  await expect(password.getByRole('alert')).toHaveCount(0)
  await input.fill('wrong-password')
  await input.press('Enter')
  await expect(password.getByRole('alert')).toHaveText('Wrong login or password.')
  await expect(input).toHaveValue('')
  await answerChallenges(page)
  await expectAuthenticatedShell(page)
})

test('a stale restored session renews, rotates its device and retries the rejected RPC', async ({ page, context }) => {
  await seedStaleSession(context)
  const { requests } = await tryton(context, { stale: true })
  await page.goto('/#fixture/model/example/2')
  await answerChallenges(page)
  await expectAuthenticatedShell(page)
  await expect(page).toHaveURL(/#fixture\/model\/example\/2/)
  expect(requests.filter(({ path }) => path !== '/rpc/').map(({ body }) => body.method).slice(0, 6)).toEqual([
    'model.res.user.get_preferences', 'common.db.login', 'common.db.login', 'common.db.login',
    'model.res.user.device.renew', 'model.res.user.get_preferences',
  ])
})

test('cancelling stale session renewal clears it and returns to the login form', async ({ page, context }) => {
  await seedStaleSession(context)
  const { requests } = await tryton(context, { stale: true })
  await page.goto('/#fixture')
  await page.getByRole('dialog', { name: 'Password?' }).getByRole('button', { name: 'Cancel' }).click()
  await expect(page.getByRole('alert')).toHaveText('Your session has expired. Please log in again.')
  await expect(page.getByRole('heading', { name: 'Login' })).toBeVisible()
  expect(requests.at(-1)?.path).toBe('/fixture/session/logout')
  expect(await page.evaluate(() => localStorage.getItem('sao_session_fixture'))).toBeNull()
})

async function provider(context: BrowserContext, userId: number, onRedirect: (next: URL) => void) {
  const documentRedirect = context.browser()?.browserType().name() === 'webkit'
  await context.route('**/fixture/auth/example?*', route => {
    const url = new URL(route.request().url())
    const next = new URL(url.searchParams.get('next')!)
    onRedirect(next)
    next.searchParams.set('database', 'fixture')
    next.searchParams.set('login', 'demo')
    next.searchParams.set('user_id', String(userId))
    // Playwright WebKit cannot fulfill a redirect response.
    if (documentRedirect) {
      return route.fulfill({
        status: 200,
        contentType: 'text/html',
        body: `<script>location.replace(${JSON.stringify(next.href)})</script>`,
      })
    }
    return route.fulfill({ status: 302, headers: { Location: next.href } })
  })
}

test('the service popup returns to the opener and restores its accepted identity', async ({ page, context }) => {
  const { signIn } = await tryton(context)
  await provider(context, 12, next => {
    expect(next.searchParams.get('login_service')).toBe('/auth/example')
    expect(next.searchParams.has('renew')).toBe(false)
    signIn()
  })
  await page.goto('/#fixture')
  await page.getByRole('button', { name: 'Example provider' }).click()
  await expectAuthenticatedShell(page)
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('sao_session_fixture')!))).toMatchObject({
    user_id: 12, login_service: '/auth/example',
  })
})

test('the service renewal rejects a callback for a different user', async ({ page, context }) => {
  await seedStaleSession(context, '/auth/example')
  const { requests } = await tryton(context, { stale: true })
  await provider(context, 99, next => {
    expect(next.searchParams.get('login_service')).toBe('/auth/example')
    expect(next.searchParams.get('renew')).toBe('12')
  })
  await page.goto('/#fixture')
  await page.getByRole('dialog', { name: 'Renew session' }).getByRole('button', { name: 'OK' }).click()
  await expect(page.getByRole('alert')).toHaveText('Your session has expired. Please log in again.')
  expect(requests.at(-1)?.path).toBe('/fixture/session/logout')
  expect(await page.evaluate(() => localStorage.getItem('sao_session_fixture'))).toBeNull()
})


test('menu, pinned items and global search open shared workspace URLs', async ({ page, context }) => {
  const { requests } = await tryton(context)
  await page.goto('/#fixture')
  await startLogin(page)
  await answerChallenges(page)
  await expectAuthenticatedShell(page)

  await page.getByRole('button', { name: /Expand/ }).click()
  const entries = page.getByRole('treeitem')
  await expect(entries).toHaveCount(3)
  await entries.nth(1).getByRole('button', { name: 'Parties', exact: true }).click()
  await expect(page.getByRole('tab', { name: /Parties/ })).toBeVisible()
  await expect(page).toHaveURL(/#fixture\/model\/party\.party/)

  const sidebarHeader = page.locator('.sao-menu > header')
  const footer = page.locator('.sao-menu > footer')
  const account = footer.locator("details[data-kind='account'] > summary")
  const bell = footer.getByLabel('Notifications', { exact: true })
  const accountBounds = (await account.boundingBox())!
  const bellBounds = (await bell.boundingBox())!
  expect(bellBounds.x).toBeGreaterThanOrEqual(accountBounds.x + accountBounds.width)
  expect(accountBounds.y + accountBounds.height / 2).toBeCloseTo(bellBounds.y + bellBounds.height / 2)
  await expect(footer.getByRole('button', { name: 'Favorites' })).toHaveCount(0)
  await expect(footer.getByRole('button', { name: 'Show this help' })).toHaveCount(0)
  const tabStrip = page.locator('.sao-workspace-tabs > header')
  const hamburger = sidebarHeader.getByRole('button', { name: 'Menu', exact: true })
  const search = sidebarHeader.getByRole('searchbox', { name: 'Global search' })
  const headerBounds = (await sidebarHeader.boundingBox())!
  const tabBounds = (await tabStrip.boundingBox())!
  const hamburgerBounds = (await hamburger.boundingBox())!
  const searchBounds = (await search.boundingBox())!
  expect(headerBounds.y).toBe(tabBounds.y)
  expect(headerBounds.height).toBe(tabBounds.height)
  expect(searchBounds.y - headerBounds.y).toBeGreaterThanOrEqual(6)
  expect((headerBounds.y + headerBounds.height) - (searchBounds.y + searchBounds.height)).toBeGreaterThanOrEqual(6)
  expect(searchBounds.x - (hamburgerBounds.x + hamburgerBounds.width)).toBeGreaterThanOrEqual(8)
  expect((headerBounds.x + headerBounds.width) - (searchBounds.x + searchBounds.width)).toBeGreaterThanOrEqual(10)
  await expect(sidebarHeader).toHaveCSS('border-bottom-width', '1px')
  await hamburger.click()
  await expect(hamburger).toHaveAttribute('aria-expanded', 'false')
  await expect(search).toBeHidden()
  await expect(page.getByRole('button', { name: 'Global search' })).toBeVisible()
  await expect(account.locator(':scope > span:first-of-type')).toBeVisible()
  await expect(account.locator("span[dir='auto']")).toHaveCount(0)
  expect((await bell.boundingBox())!.y).toBeGreaterThan((await account.boundingBox())!.y)
  await bell.click()
  await expect(footer.getByRole('menuitem', { name: 'All Notifications...' })).toBeVisible()
  await expect(footer.getByRole('menuitem', { name: 'Logout' })).toHaveCount(0)
  const railHeader = (await sidebarHeader.boundingBox())!
  expect(railHeader.y).toBe(tabBounds.y)
  expect(railHeader.height).toBe(tabBounds.height)
  await hamburger.click()
  await expect(hamburger).toHaveAttribute('aria-expanded', 'true')
  await expect(search).toBeVisible()

  const navigation = page.getByRole('navigation')
  const searchHint = sidebarHeader.locator("form[role='search'] kbd")
  await navigation.evaluate(menu => menu.style.inlineSize = '0')
  await expect(searchHint).toBeHidden()
  await expect(search).toHaveCSS('padding-inline-end', '8px')
  await navigation.evaluate(menu => menu.style.inlineSize = '22rem')
  await expect(searchHint).toBeVisible()
  await expect(search).toHaveCSS('padding-inline-end', '60px')
  await navigation.evaluate(menu => menu.style.removeProperty('inline-size'))

  const pinned = navigation.locator('ul[data-pinned]').getByRole('button', { name: 'Parties' })
  await expect(pinned).toBeInViewport({ ratio: 1 })
  const hamburgerIconX = (await hamburger.locator('.sao-icon').boundingBox())!.x
  const pinnedHeadingX = (await navigation.locator('h2').boundingBox())!.x
  const pinnedIconX = (await pinned.locator('.sao-icon').boundingBox())!.x
  const topLevelIconX = (await entries.first().locator('button').first().locator('.sao-icon').boundingBox())!.x
  const avatarX = (await account.locator(':scope > span:first-of-type').boundingBox())!.x
  expect(pinnedHeadingX).toBeCloseTo(hamburgerIconX, 1)
  expect(pinnedIconX).toBeCloseTo(hamburgerIconX, 1)
  expect(topLevelIconX).toBeCloseTo(hamburgerIconX, 1)
  expect(avatarX).toBeCloseTo(hamburgerIconX, 1)
  const menuActions = () => requests.filter(({ body }) => body.method === 'model.ir.action.keyword.get_keyword')
  const actionCount = menuActions().length
  await pinned.click()
  await expect.poll(() => menuActions().length).toBe(actionCount + 1)
  await expect(page).toHaveURL(/#fixture\/model\/party\.party/)

  await page.getByRole('searchbox', { name: 'Global search' }).fill('Example')
  await expect(page.getByRole('option', { name: 'Example Party' })).toBeVisible()
  const sidebar = (await page.getByRole('navigation').boundingBox())!
  const results = (await page.locator('#search-results').boundingBox())!
  expect(results.x + results.width).toBeGreaterThan(sidebar.x + sidebar.width)
  await page.getByRole('option', { name: 'Example Party' }).click()
  await expect(page).toHaveURL(/#fixture\/model\/party\.party\/4/)
})

test('workspace commands open the wired CSV import and export dialogs', async ({ page, context }) => {
  const { requests } = await tryton(context)
  await page.goto('/#fixture')
  await startLogin(page)
  await answerChallenges(page)
  await expectAuthenticatedShell(page)

  await page.getByRole('button', { name: /Expand/ }).click()
  await page.getByRole('treeitem').nth(1).getByRole('button', { name: 'Parties', exact: true }).click()
  await expect(page.getByRole('tab', { name: /Parties/ })).toBeVisible()

  const titleMenu = page.locator('.sao-record-toolbar > details')
  await titleMenu.locator('summary').click()
  await titleMenu.getByRole('menuitem', { name: 'Import...' }).click()
  const importDialog = page.getByRole('dialog', { name: 'CSV Import: Parties' })
  await expect(importDialog).toBeVisible()
  await expect(importDialog.locator('.sao-csv-panel').first()).toContainText('Name')
  await importDialog.getByRole('button', { name: 'Cancel' }).click()
  await expect(importDialog).toBeHidden()

  await titleMenu.locator('summary').click()
  await titleMenu.getByRole('menuitem', { name: 'Export...' }).click()
  const exportDialog = page.getByRole('dialog', { name: 'CSV Export: Parties' })
  await expect(exportDialog).toBeVisible()
  await expect(exportDialog.locator('.sao-csv-selected-list')).toContainText('Name')
  await exportDialog.getByRole('button', { name: 'Close' }).click()
  await expect(exportDialog).toBeHidden()

  const methods = requests.map(({ body }) => body.method)
  expect(methods).toContain('model.ir.lang.search_read')
  expect(methods).toContain('model.party.party.fields_get')
  expect(methods).toContain('model.ir.export.get')
})

test('a board menu action opens its linked pane in the authenticated shell', async ({ page, context }) => {
  const { requests } = await tryton(context, { board: true })
  await page.goto('/#fixture')
  await startLogin(page)
  await answerChallenges(page)
  await expectAuthenticatedShell(page)

  await page.getByRole('treeitem').nth(1).getByRole('button', { name: 'Dashboard', exact: true }).click()
  await expect(page.getByRole('tab', { name: /Dashboard/ })).toBeVisible()
  await expect(page.locator('.sao-board')).toBeVisible()
  await expect(page.locator('.sao-board-action > header h3')).toContainText('Parties')
  await expect(page.locator('.sao-board')).toContainText('Example Party')
  expect(requests.map(({ body }) => body.method)).toContain('model.ir.ui.view.view_get')
  expect(requests.map(({ body }) => body.method)).toContain('model.ir.action.act_window.get')
})

test('model access filtering disables creation in a menu-opened workspace', async ({ page, context }) => {
  await tryton(context, { noPartyAccess: true })
  await page.goto('/#fixture')
  await startLogin(page)
  await answerChallenges(page)
  await expectAuthenticatedShell(page)

  await page.getByRole('button', { name: /Expand/ }).click()
  await page.getByRole('treeitem').nth(1).getByRole('button', { name: 'Parties', exact: true }).click()
  await expect(page.getByRole('tab', { name: /Parties/ })).toBeVisible()
  await expect(page.getByRole('button', { name: 'New' })).toBeDisabled()
})

test('notification menu lists, opens, marks read and opens all notifications', async ({ page, context }) => {
  const { requests } = await tryton(context, {
    notificationCount: 2,
    notifications: [{
      id: 55,
      label: 'Invoice approved',
      description: 'Invoice INV-0001 was approved',
      icon: 'tryton-notification',
      unread: true,
      model: 'party.party',
      records: [4],
      action: null,
    }],
  })
  await page.goto('/#fixture')
  await startLogin(page)
  await answerChallenges(page)
  await expectAuthenticatedShell(page)

  const bell = page.getByLabel('Notifications', { exact: true })
  const badge = bell.locator('.notification-badge')
  await expect(badge).toHaveText('2')
  await bell.click()
  const item = page.getByRole('menuitem', { name: /Invoice approved/ })
  await expect(item).toBeVisible()
  await expect(item).toContainText('Invoice INV-0001 was approved')
  await expect(badge).toHaveCount(0)

  await item.click()
  await expect(page).toHaveURL(/#fixture\/model\/party\.party\/4/)
  await expect.poll(() => requests.filter(({ body }) => body.method === 'model.res.notification.mark_read')
    .map(({ body }) => body.params[0])).toEqual([[55]])

  await bell.click()
  await page.getByRole('menuitem', { name: 'All Notifications...' }).click()
  await expect(page).toHaveURL(/#fixture\/model\/res\.notification/)
})

test('the phone drawer keeps account actions and scrollable notifications on short screens', async ({ page, context }) => {
  await tryton(context, {
    notificationCount: 10,
    notifications: Array.from({ length: 10 }, (_, index) => ({
      id: index + 1,
      label: `Invoice ${index + 1}`,
      description: 'Approved',
      icon: 'tryton-notification',
      unread: false,
      model: 'party.party',
      records: [4],
      action: null,
    })),
  })
  await page.goto('/#fixture')
  await startLogin(page)
  await answerChallenges(page)
  await expectAuthenticatedShell(page)

  await page.setViewportSize({ width: 390, height: 480 })
  const bar = page.locator('.sao-shell > header')
  const drawerToggle = bar.getByRole('button', { name: 'Menu' })
  await expect(drawerToggle.locator('.notification-badge')).toHaveText('9+')
  await expect(bar.getByRole('button', { name: 'Global search' })).toBeVisible()
  await drawerToggle.click()
  const footer = page.locator('.sao-menu > footer')
  const account = footer.locator("details[data-kind='account'] > summary")
  const bell = footer.getByLabel('Notifications', { exact: true })
  await expect(account).toBeInViewport({ ratio: 1 })
  await expect(account.locator("span[dir='auto']")).toHaveText('Fixture')
  await expect(bell).toBeInViewport({ ratio: 1 })
  await expect(footer.getByRole('button', { name: 'Show this help' })).toHaveCount(0)
  await bell.click()
  await expect(page.getByRole('menuitem', { name: 'Invoice 1', exact: false }).first()).toBeVisible()
  const allNotifications = page.getByRole('menuitem', { name: 'All Notifications...' })
  await expect(allNotifications).not.toBeInViewport()
  await allNotifications.scrollIntoViewIfNeeded()
  await expect(allNotifications).toBeInViewport({ ratio: 1 })
  await account.click()
  const logoutItem = page.getByRole('menuitem', { name: 'Logout' })
  await expect(logoutItem).toBeInViewport({ ratio: 1 })
  await footer.getByRole('menuitem', { name: 'Help...' }).click()
  const help = page.getByRole('dialog', { name: 'Help' })
  await expect(help).toBeVisible()
  await help.getByRole('button', { name: 'Close' }).click()
  await expect(help).toBeHidden()
  await expect(account).toBeVisible()
})

test('a notification wizard action opens the wizard in the authenticated shell', async ({ page, context }) => {
  const { requests } = await tryton(context, {
    notificationCount: 1,
    notifications: [{
      id: 56,
      label: 'Wizard required',
      description: 'Run the approval wizard',
      icon: 'tryton-notification',
      unread: true,
      action: {
        type: 'ir.action.wizard',
        name: 'Approve invoices',
        wiz_name: 'account_invoice.approve',
      },
    }],
  })
  await page.goto('/#fixture')
  await startLogin(page)
  await answerChallenges(page)
  await expectAuthenticatedShell(page)

  await page.getByLabel('Notifications', { exact: true }).click()
  await page.getByRole('menuitem', { name: /Wizard required/ }).click()
  const wizard = page.getByRole('dialog', { name: 'Approve invoices' })
  await expect(wizard).toBeVisible()
  await expect(wizard.getByLabel('Reason')).toBeVisible()
  expect(requests.map(({ body }) => body.method)).toContain('wizard.account_invoice.approve.create')

  await wizard.getByRole('button', { name: 'Cancel' }).click()
  await expect(wizard).toBeHidden()
  await expect.poll(() => requests.filter(({ body }) => body.method === 'model.res.notification.mark_read')
    .map(({ body }) => body.params[0])).toEqual([[56]])
  await expect.poll(() => requests.filter(({ body }) => body.method === 'model.ir.ui.menu.search_read')).toHaveLength(2)
})

test('user-notification bus messages update the count and use granted browser permission', async ({ page, context }) => {
  await context.addInitScript(() => {
    const target = window as unknown as {
      __permissionRequests: number
      __browserNotifications: unknown[]
    }
    target.__permissionRequests = 0
    target.__browserNotifications = []
    class MockNotification {
      static permission = 'granted'
      static requestPermission() {
        target.__permissionRequests += 1
        return Promise.resolve('granted')
      }
      constructor(title: string, options?: unknown) {
        target.__browserNotifications.push([title, options])
      }
    }
    Object.defineProperty(window, 'Notification', { value: MockNotification, configurable: true })
  })
  await tryton(context, { notificationCount: 1, notifications: [], bus: true, busCount: 3 })
  await page.goto('/#fixture')
  await startLogin(page)
  await answerChallenges(page)
  await expectAuthenticatedShell(page)

  const bell = page.getByLabel('Notifications', { exact: true })
  await expect(bell.locator('.notification-badge')).toHaveText('3')
  await expect.poll(() => page.evaluate(() =>
    (window as unknown as { __permissionRequests: number }).__permissionRequests)).toBe(1)
  await expect.poll(() => page.evaluate(() =>
    (window as unknown as { __browserNotifications: unknown[] }).__browserNotifications))
    .toEqual([['Tryton', { body: 'Browser notification body' }]])

  await bell.click()
  await expect(page.getByText('No notifications at this time')).toBeVisible()
  await expect(page.getByRole('menuitem', { name: 'Preferences...' })).toBeHidden()
  await page.locator("details[data-kind='account'] > summary").click()
  await expect(page.getByText('No notifications at this time')).toBeHidden()
  await expect(page.getByRole('menuitem', { name: 'Preferences...' })).toBeVisible()
})
