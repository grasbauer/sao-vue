// Ported from Tryton's sao/src/common.js; see COPYRIGHT and LICENSE.
const punctuation = ':><=!";()'
const whitespace = ' \t\r\n'

export class DomainLexer implements Iterable<string> {
  private offset = 0

  constructor(private readonly input: string) {}

  next(): string | null {
    let token = ''
    let quoted = false
    let inQuote = false
    while (this.offset < this.input.length) {
      const char = this.input[this.offset]
      if (char === '"') {
        inQuote = !inQuote
        quoted = true
      } else if (char === '\\') {
        const escaped = this.input[++this.offset]
        if (escaped === undefined) throw new SyntaxError('no escaped character')
        if (inQuote && escaped !== '\\' && escaped !== '"') token += char
        token += escaped
      } else if (!inQuote && whitespace.includes(char)) {
        if (token || quoted) {
          this.offset++
          return token
        }
      } else if (!inQuote && punctuation.includes(char)) {
        if (token) return token
        this.offset++
        return char
      } else {
        token += char
      }
      this.offset++
    }
    if (inQuote) throw new SyntaxError('no closing quotation')
    return token || quoted ? token : null
  }

  *[Symbol.iterator](): IterableIterator<string> {
    for (let token = this.next(); token !== null; token = this.next()) yield token
  }
}
