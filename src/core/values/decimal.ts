/// <reference lib="es2023.intl" />

const decimalPattern = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/

export class Decimal {
  readonly kind = 'decimal'
  readonly #text: `${number}`

  constructor(text: string) {
    if (!decimalPattern.test(text)) {
      throw new RangeError('Invalid decimal')
    }
    this.#text = text as `${number}`
  }

  toString(): string {
    return this.#text
  }

  format(locale = 'en', options?: Intl.NumberFormatOptions): string {
    return new Intl.NumberFormat(locale, options).format(this.#text)
  }
}
