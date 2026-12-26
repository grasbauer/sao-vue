import moment from 'moment'

type Catalog = Readonly<Record<string, readonly string[]>>
type Value = string | number

export type Direction = 'ltr' | 'rtl'

export interface Locale {
  language: string
  direction: Direction
  gettext(message: string, ...values: Value[]): string
  ngettext(singular: string, plural: string, count: number, ...values: Value[]): string
}

const catalogs = import.meta.glob<Catalog>('../../../../locale/*.po', { import: 'default' })
const momentLocales: Partial<Record<string, () => Promise<unknown>>> = import.meta.glob('../../../../node_modules/moment/dist/locale/*.js')
const rtlScripts = new Set(['Arab', 'Hebr', 'Nkoo', 'Rohg', 'Samr', 'Syrc', 'Thaa', 'Adlm'])
const placeholders = /%([1-9]\d*)/g

function argumentsIn(message: string) {
  return [...new Set(message.match(placeholders))].sort().join()
}

function translate(source: string, translation: string | undefined, values: Value[]) {
  const message = translation && argumentsIn(translation) === argumentsIn(source)
    ? translation
    : source
  return message.replace(placeholders, (match, index: string) => {
    const value = values[Number(index) - 1]
    return value === undefined ? match : String(value)
  })
}

function pluralIndex(language: string, n: number): number {
  const units = n % 10
  const hundreds = n % 100
  // The pinned PO files omit Plural-Forms; match the order of their gettext slots.
  switch (language) {
    case 'id':
    case 'lo':
    case 'zh': return 0
    case 'fa':
    case 'fr':
    case 'pt': return Number(n > 1)
    case 'cs': return n === 1 ? 0 : n >= 2 && n <= 4 ? 1 : 2
    case 'lt': return units === 1 && hundreds !== 11 ? 0
      : units >= 2 && (hundreds < 10 || hundreds >= 20) ? 1 : 2
    case 'pl': return n === 1 ? 0
      : units >= 2 && units <= 4 && (hundreds < 12 || hundreds > 14) ? 1 : 2
    case 'ro': return n === 1 ? 0 : n === 0 || (hundreds >= 1 && hundreds <= 19) ? 1 : 2
    case 'ru':
    case 'uk': return units === 1 && hundreds !== 11 ? 0
      : units >= 2 && units <= 4 && (hundreds < 12 || hundreds > 14) ? 1 : 2
    case 'sl': return hundreds === 1 ? 0 : hundreds === 2 ? 1
      : hundreds === 3 || hundreds === 4 ? 2 : 3
    default: return Number(n !== 1)
  }
}

function normalizeLanguage(language: string) {
  try {
    return new Intl.Locale(language.replaceAll('_', '-'))
  } catch {
    return new Intl.Locale('en')
  }
}

function createLocale(tag: Intl.Locale, catalog: Catalog = {}, direction?: Direction): Locale {
  function lookup(message: string, index: number) {
    return Object.hasOwn(catalog, message) ? catalog[message][index] : undefined
  }
  return {
    language: tag.baseName,
    direction: direction ?? (rtlScripts.has(tag.maximize().script ?? '') ? 'rtl' : 'ltr'),
    gettext(message, ...values) {
      return translate(message, lookup(message, 0), values)
    },
    ngettext(singular, plural, count, ...values) {
      return translate(count === 1 ? singular : plural,
        lookup(singular, pluralIndex(tag.language, count)), values)
    },
  }
}

export const english = createLocale(new Intl.Locale('en'))

export interface DynamicLocale extends Locale {
  setLocale(locale: Locale): void
}

export interface LocaleReference {
  value: Locale
}

export type LocaleReferenceFactory = (value: Locale) => LocaleReference

const plainLocaleReference: LocaleReferenceFactory = value => ({ value })

export function createDynamicLocale(
  initial: Locale = english,
  createReference: LocaleReferenceFactory = plainLocaleReference,
): DynamicLocale {
  const current = createReference(initial)
  return {
    get language() { return current.value.language },
    get direction() { return current.value.direction },
    gettext(message, ...values) {
      return current.value.gettext(message, ...values)
    },
    ngettext(singular, plural, count, ...values) {
      return current.value.ngettext(singular, plural, count, ...values)
    },
    setLocale(locale) {
      current.value = locale
    },
  }
}

export function isDynamicLocale(locale: Locale): locale is DynamicLocale {
  return typeof (locale as Partial<DynamicLocale>).setLocale === 'function'
}

async function loadMomentLocale(tag: Intl.Locale): Promise<void> {
  if (tag.language === 'en') return
  const exact = tag.baseName.toLowerCase()
  const exactLoad = momentLocales[`../../../../node_modules/moment/dist/locale/${exact}.js`]
  const baseLoad = momentLocales[`../../../../node_modules/moment/dist/locale/${tag.language}.js`]
  const load = exactLoad ?? baseLoad
  if (!load) return
  const activeLocale = moment.locale()
  try {
    if (exactLoad && exact !== tag.language && baseLoad) await baseLoad()
    await load()
  } finally {
    moment.locale(activeLocale)
  }
}

export async function loadLocale(language: string, direction?: Direction): Promise<Locale> {
  const tag = normalizeLanguage(language)
  await loadMomentLocale(tag)
  const parts = tag.baseName.split('-')
  const candidates = parts.map((_, index) => parts.slice(0, parts.length - index).join('_'))
  if (tag.script && tag.region) candidates.splice(-1, 0, `${tag.language}_${tag.region}`)
  for (const candidate of candidates) {
    const load = catalogs[`../../../../locale/${candidate}.po`]
    if (load) return createLocale(normalizeLanguage(candidate), await load(), direction)
  }
  return direction ? createLocale(new Intl.Locale('en'), undefined, direction) : english
}
