import {
  And, Bool, Date, DateTime, Equal, Eval, Get, Greater, If, In, Len, Less, Not, Or, TimeDelta,
} from './ast'

export * from './ast'
export * from './codec'
export * from './source'

export const expressions = {
  True: true,
  False: false,
  Eval: (...args: ConstructorParameters<typeof Eval>) => new Eval(...args),
  Not: (...args: ConstructorParameters<typeof Not>) => new Not(...args),
  Bool: (...args: ConstructorParameters<typeof Bool>) => new Bool(...args),
  And: (...args: ConstructorParameters<typeof And>) => new And(...args),
  Or: (...args: ConstructorParameters<typeof Or>) => new Or(...args),
  Equal: (...args: ConstructorParameters<typeof Equal>) => new Equal(...args),
  Greater: (...args: ConstructorParameters<typeof Greater>) => new Greater(...args),
  Less: (...args: ConstructorParameters<typeof Less>) => new Less(...args),
  If: (...args: ConstructorParameters<typeof If>) => new If(...args),
  Get: (...args: ConstructorParameters<typeof Get>) => new Get(...args),
  In: (...args: ConstructorParameters<typeof In>) => new In(...args),
  Date: (...args: ConstructorParameters<typeof Date>) => new Date(...args),
  DateTime: (...args: ConstructorParameters<typeof DateTime>) => new DateTime(...args),
  TimeDelta: (...args: ConstructorParameters<typeof TimeDelta>) => new TimeDelta(...args),
  Len: (...args: ConstructorParameters<typeof Len>) => new Len(...args),
} as const
