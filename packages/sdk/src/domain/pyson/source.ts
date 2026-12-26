// Safe parser for Sao's PYSON display syntax; see sao/src/view/form.js eval_pyson.
import { Encoder } from './codec'
import {
  And, Bool, Date, DateTime, Equal, Eval, Expression, Get, Greater, If, In, Len, Less, Not, Or, TimeDelta,
} from './ast'

const constructors = {
  Eval: (...args: unknown[]) => new Eval(...args as ConstructorParameters<typeof Eval>),
  Not: (...args: unknown[]) => new Not(...args as ConstructorParameters<typeof Not>),
  Bool: (...args: unknown[]) => new Bool(...args as ConstructorParameters<typeof Bool>),
  And: (...args: unknown[]) => new And(...args),
  Or: (...args: unknown[]) => new Or(...args),
  Equal: (...args: unknown[]) => new Equal(...args as ConstructorParameters<typeof Equal>),
  Greater: (...args: unknown[]) => new Greater(...args as ConstructorParameters<typeof Greater>),
  Less: (...args: unknown[]) => new Less(...args as ConstructorParameters<typeof Less>),
  If: (...args: unknown[]) => new If(...args as ConstructorParameters<typeof If>),
  Get: (...args: unknown[]) => new Get(...args as ConstructorParameters<typeof Get>),
  In: (...args: unknown[]) => new In(...args as ConstructorParameters<typeof In>),
  Date: (...args: unknown[]) => new Date(...args as ConstructorParameters<typeof Date>),
  DateTime: (...args: unknown[]) => new DateTime(...args as ConstructorParameters<typeof DateTime>),
  TimeDelta: (...args: unknown[]) => new TimeDelta(...args as ConstructorParameters<typeof TimeDelta>),
  Len: (...args: unknown[]) => new Len(...args as ConstructorParameters<typeof Len>),
} as const

class SourceParser {
  #offset = 0

  constructor(private readonly source: string) {}

  parse(): unknown {
    const value = this.value()
    this.space()
    if (!this.eof()) throw new SyntaxError(`Unexpected token at ${this.#offset + 1}`)
    return value
  }

  private eof(): boolean {
    return this.#offset >= this.source.length
  }

  private current(): string {
    return this.source[this.#offset] ?? ''
  }

  private space(): void {
    while (/\s/.test(this.current())) this.#offset += 1
  }

  private consume(expected: string): void {
    this.space()
    if (this.current() !== expected) throw new SyntaxError(`Expected '${expected}' at ${this.#offset + 1}`)
    this.#offset += 1
  }

  private value(): unknown {
    this.space()
    let value: unknown
    const char = this.current()
    if (char === '"' || char === "'") value = this.string()
    else if (char === '[') value = this.array()
    else if (char === '{') value = this.object()
    else if (char === '-' || char === '+' || /[0-9.]/.test(char)) value = this.number()
    else if (/[A-Za-z_]/.test(char)) value = this.identifierValue()
    else throw new SyntaxError(`Unexpected token at ${this.#offset + 1}`)
    return this.postfix(value)
  }

  private postfix(value: unknown): unknown {
    for (;;) {
      this.space()
      if (this.current() !== '.') return value
      this.#offset += 1
      const method = this.identifier()
      this.consume('(')
      const args = this.arguments()
      if (!(value instanceof Expression)) throw new TypeError('PYSON methods require an expression')
      switch (method) {
        case 'get':
          value = value.get(args[0], args.length > 1 ? args[1] : '')
          break
        case 'in_':
          value = value.in_(args[0])
          break
        case 'includes':
        case 'contains':
          value = value.includes(args[0])
          break
        default:
          throw new SyntaxError(`Unsupported PYSON method '${method}'`)
      }
    }
  }

  private array(): unknown[] {
    this.consume('[')
    const result: unknown[] = []
    this.space()
    if (this.current() === ']') {
      this.#offset += 1
      return result
    }
    for (;;) {
      result.push(this.value())
      this.space()
      if (this.current() !== ',') break
      this.#offset += 1
      this.space()
      if (this.current() === ']') break
    }
    this.consume(']')
    return result
  }

  private object(): Record<string, unknown> {
    this.consume('{')
    const result: Record<string, unknown> = {}
    this.space()
    if (this.current() === '}') {
      this.#offset += 1
      return result
    }
    for (;;) {
      this.space()
      const char = this.current()
      let key: string
      if (char === '"' || char === "'") key = this.string()
      else if (/[A-Za-z_$]/.test(char)) key = this.identifier()
      else if (/[0-9+-]/.test(char)) key = String(this.number())
      else throw new SyntaxError(`Expected object key at ${this.#offset + 1}`)
      this.consume(':')
      result[key] = this.value()
      this.space()
      if (this.current() !== ',') break
      this.#offset += 1
      this.space()
      if (this.current() === '}') break
    }
    this.consume('}')
    return result
  }

  private arguments(): unknown[] {
    const result: unknown[] = []
    this.space()
    if (this.current() === ')') {
      this.#offset += 1
      return result
    }
    for (;;) {
      result.push(this.value())
      this.space()
      if (this.current() !== ',') break
      this.#offset += 1
      this.space()
      if (this.current() === ')') break
    }
    this.consume(')')
    return result
  }

  private identifierValue(): unknown {
    const name = this.identifier()
    if (name === 'True' || name === 'true') return true
    if (name === 'False' || name === 'false') return false
    if (name === 'null') return null
    this.space()
    if (this.current() !== '(') throw new SyntaxError(`Unknown PYSON name '${name}'`)
    const constructor = constructors[name as keyof typeof constructors] as ((...args: unknown[]) => unknown) | undefined
    if (typeof constructor !== 'function') throw new SyntaxError(`Unknown PYSON constructor '${name}'`)
    this.#offset += 1
    return constructor(...this.arguments())
  }

  private identifier(): string {
    this.space()
    const match = /^[A-Za-z_$][A-Za-z0-9_$]*/.exec(this.source.slice(this.#offset))
    if (!match) throw new SyntaxError(`Expected identifier at ${this.#offset + 1}`)
    this.#offset += match[0].length
    return match[0]
  }

  private number(): number {
    const match = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/.exec(this.source.slice(this.#offset))
    if (!match) throw new SyntaxError(`Expected number at ${this.#offset + 1}`)
    this.#offset += match[0].length
    return Number(match[0])
  }

  private string(): string {
    const quote = this.current()
    this.#offset += 1
    let result = ''
    while (!this.eof()) {
      const char = this.current()
      this.#offset += 1
      if (char === quote) return result
      if (char !== '\\') {
        result += char
        continue
      }
      if (this.eof()) break
      const escaped = this.current()
      this.#offset += 1
      switch (escaped) {
        case 'b': result += '\b'; break
        case 'f': result += '\f'; break
        case 'n': result += '\n'; break
        case 'r': result += '\r'; break
        case 't': result += '\t'; break
        case 'v': result += '\v'; break
        case '0': result += '\0'; break
        case 'x': {
          const hex = this.source.slice(this.#offset, this.#offset + 2)
          if (!/^[0-9A-Fa-f]{2}$/.test(hex)) throw new SyntaxError('Invalid hexadecimal escape')
          result += String.fromCharCode(Number.parseInt(hex, 16))
          this.#offset += 2
          break
        }
        case 'u': {
          const hex = this.source.slice(this.#offset, this.#offset + 4)
          if (!/^[0-9A-Fa-f]{4}$/.test(hex)) throw new SyntaxError('Invalid unicode escape')
          result += String.fromCharCode(Number.parseInt(hex, 16))
          this.#offset += 4
          break
        }
        default: result += escaped
      }
    }
    throw new SyntaxError('Unterminated string')
  }
}

export function parsePysonSource(source: string): unknown {
  return new SourceParser(source).parse()
}

export function encodePysonSource(source: string, encoder = new Encoder()): string | null {
  if (!source) return source
  try {
    return encoder.encode(parsePysonSource(source))
  } catch {
    return null
  }
}
