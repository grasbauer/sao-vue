import moment from 'moment'
import { expect, test } from 'vitest'
import { createDynamicLocale, english, isDynamicLocale, loadLocale } from './locale'

const locales = [
  'bg', 'ca', 'cs', 'de', 'es', 'es_419', 'et', 'fa', 'fi', 'fr', 'hu', 'id',
  'it', 'lo', 'lt', 'nl', 'pl', 'pt', 'ro', 'ru', 'sl', 'tr', 'uk', 'zh_CN',
]
const catalogs = import.meta.glob<Record<string, string[]>>('../../../../locale/*.po', { import: 'default' })

test('ships exactly the 24 pinned PO catalogs', () => {
  expect(Object.keys(catalogs).sort()).toEqual(locales.map(code => `../../../../locale/${code}.po`).sort())
})

test.each(locales)('compiles the %s catalog with translations', async (code) => {
  const catalog = await catalogs[`../../../../locale/${code}.po`]()
  expect(Object.values(catalog).some(forms => forms.some(Boolean))).toBe(true)
})

test('loads Moment locales without changing the global formatting locale', async () => {
  const activeLocale = moment.locale()

  await loadLocale('fa')

  expect(moment.locale()).toBe(activeLocale)
  expect(moment.utc(Date.UTC(2020, 0, 2, 3, 4, 5)).format('YYYY-MM-DD HH:mm:ss'))
    .toBe('2020-01-02 03:04:05')
})

test('loads the parent Moment locale needed by a regional catalog fallback', async () => {
  const activeLocale = moment.locale()

  await loadLocale('fr-CA')

  expect(moment.utc(Date.UTC(2020, 0, 2)).locale('fr').format('dddd D MMMM YYYY'))
    .toBe('jeudi 2 janvier 2020')
  expect(moment.locale()).toBe(activeLocale)
})

test('normalizes regional locales, falls back for an absent catalog, and keeps direction independent', async () => {
  const regional = await loadLocale('es_419')
  const fallback = await loadLocale('fr-CA')
  const persian = await loadLocale('fa-IR')
  expect(regional.language).toBe('es-419')
  expect(regional.ngettext('Note (%1/%2)', 'Notes (%1/%2)', 2, 0, 2)).toBe('Nota (0/2)')
  expect(fallback.language).toBe('fr')
  expect(fallback.gettext('Close')).toBe('Fermer')
  expect(persian.direction).toBe('rtl')
  expect((await loadLocale('fa', 'ltr')).direction).toBe('ltr')
  expect(await loadLocale('he-IL')).toMatchObject({ language: 'en', direction: 'ltr' })
  expect((await loadLocale('!')).language).toBe('en')
})

test('interpolates positional arguments once and falls back for a broken catalog placeholder', async () => {
  const regional = await loadLocale('es-419')
  expect(english.gettext('%2, %1, %2: %12, %3', '%2', 0)).toBe('0, %2, 0: %12, %3')
  expect(regional.ngettext('%1 record imported', '%1 records imported', 4, 4)).toBe('4 records imported')
})

test('finds the regional Chinese catalog for a browser locale with a script', async () => {
  const chinese = await loadLocale('zh-Hans-CN')
  expect(chinese.gettext('Close')).toBe('关闭')
  expect(chinese.language).toBe('zh-CN')
})

test('a dynamic locale delegates to the catalog selected after creation', async () => {
  const locale = createDynamicLocale(english)
  expect(isDynamicLocale(locale)).toBe(true)
  expect(locale.gettext('Close')).toBe('Close')
  locale.setLocale(await loadLocale('de'))
  expect(locale.language).toBe('de')
  expect(locale.direction).toBe('ltr')
  expect(locale.gettext('Close')).toBe('Schließen')
})

test('selects the actual one-, two-, three- and four-form PO slots', async () => {
  const [zh, fr, pl, sl] = await Promise.all(['zh-CN', 'fr', 'pl', 'sl'].map(code => loadLocale(code)))
  const imported = (locale: typeof english, count: number) =>
    locale.ngettext('%1 record imported', '%1 records imported', count, count)

  expect([1, 5].map(count => imported(zh, count))).toEqual(['1 记录已导入', '5 记录已导入'])
  expect([0, 2].map(count => imported(fr, count))).toEqual([
    '0 enregistrement importé', '2 enregistrements importés',
  ])
  expect([1, 22, 12].map(count => imported(pl, count))).toEqual([
    '1 rekord zaimportowano', '22 rekordy zaimportowano', '12 rekordów zaimportowano',
  ])
  expect([101, 102, 103, 105].map(count => imported(sl, count))).toEqual([
    '101 zapis uvožen', '102 zapisa uvožena', '103 zapisi uvoženi', '105 zapisov uvoženih',
  ])
  expect(imported(english, 0)).toBe('0 records imported')
})
