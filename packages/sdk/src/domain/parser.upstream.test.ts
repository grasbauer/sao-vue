// Assertions ported from Tryton's sao/tests/sao.js; see COPYRIGHT and LICENSE.
import { readFileSync } from 'node:fs'
import { afterAll, expect, test } from 'vitest'
import { fixedClock } from '../core/values/clock'
import { Decimal } from '../core/values/decimal'
import { Duration } from '../core/values/duration'
import { DateOnly, DateTime, Time } from '../core/values/temporal'
import { formatDate, formatDateTime } from '../core/values/temporal-format'
import { loadLocale } from '../i18n/locale'
import { DomainLexer, DomainParser } from './index'
import type { Domain, DomainLeaf, SearchField } from './index'

const completed: string[] = []
function port(name: string, run: () => void) {
  test(name, () => {
    run()
    completed.push(name)
  })
}

afterAll(() => {
  const rig = new URL('../../../../test-rig/oracle/', import.meta.url)
  const rows = (file: string) => readFileSync(new URL(file, rig), 'utf8').trim().split('\n').slice(1)
  const upstream = rows('upstream-cases.tsv').filter(row => /\tDomainParser\./.test(row))
  const mapping = rows('domain-parser-ports.tsv').map(row => row.split('\t'))
  expect(upstream).toHaveLength(15)
  expect(mapping.map(([line, name]) => [line, name].join('\t')).sort()).toEqual(upstream.sort())
  const ids = mapping.map(([, , id]) => id)
  expect(new Set(ids).size).toBe(15)
  expect(completed.sort()).toEqual(ids.sort())
})

function marked<const T extends unknown[]>(clause: T): T & { clause: true } {
  return Object.defineProperty(clause, 'clause', { value: true }) as T & { clause: true }
}

function dateParts(year: number, month: number, day: number) {
  const date = new Date(0)
  date.setUTCFullYear(year, month, day)
  return { year: date.getUTCFullYear(), month: date.getUTCMonth(), day: date.getUTCDate() }
}

function date(year: number, month: number, day: number) {
  return new DateOnly(dateParts(year, month, day))
}

function dateTime(year: number, month: number, day: number, hour = 0, minute = 0) {
  return DateTime.fromLocal({ ...dateParts(year, month, day), hour, minute })
}

function time(hour: number, minute: number, second: number) {
  return new Time({ hour, minute, second })
}

function duration(days = 0, seconds = 0) {
  return new Duration({ days, seconds })
}

function valueOf(value: unknown) {
  return value instanceof Duration ? value.asSeconds() * 1000 : value!.valueOf()
}

port('DomainParser.group_operator', () => {
  const parser = new DomainParser()
  expect(parser.group_operator(['a', '>', '=']), "group_operator(['a', '>', '='])").toEqual(['a', '>='])
  expect(parser.group_operator(['>', '=', 'b']), "group_operator(['>', '=', 'b'])").toEqual(['>=', 'b'])
  expect(parser.group_operator(['a', '=', 'b']), "group_operator(['a', '=', 'b'])").toEqual(['a', '=', 'b'])
  expect(parser.group_operator(['a', '>', '=', 'b']), "group_operator(['a', '>', '=', 'b'])").toEqual(['a', '>=', 'b'])
  expect(parser.group_operator(['a', '>', '=', '=']), "group_operator(['a', '>', '=', '='])").toEqual(['a', '>=', '='])
})

port('DomainParser.parenthesize', () => {
  const parser = new DomainParser()
  ;[
  [['a'], ['a']],
  [['a', 'b'], ['a', 'b']],
  [['(', 'a', ')'], [['a']]],
  [['a', 'b', '(', 'c', '(', 'd', 'e', ')', 'f', ')', 'g'],
    ['a', 'b', ['c', ['d', 'e'], 'f'], 'g']],
  [['a', 'b', '(', 'c'], ['a', 'b', ['c']]],
  [['a', 'b', '(', 'c', '(', 'd', 'e', ')', 'f'],
    ['a', 'b', ['c', ['d', 'e'], 'f']]],
  [['a', 'b', ')'], ['a', 'b']],
  [['a', 'b', ')', 'c', ')', 'd)'], ['a', 'b']]
  ].forEach(function(test) {
    const value = test[0]
    const result = test[1]
    expect(parser.parenthesize(value as string[]), 'parenthesize(' + JSON.stringify(value) + ')').toEqual(result)
  })
})

port('DomainParser.group', () => {
  const parser = new DomainParser({
    'name': {
      'string': 'Name'
    },
    'firstname': {
      'string': 'First Name'

    },
    'surname': {
      'string': '(Sur)Name'
    },
    'relation': {
      'string': "Relation",
      'relation': 'relation',
      'relation_fields': {
        'name': {
          'string': "Name",
        },
      },
    },
  })
  const udlex = (input: string) => [...new DomainLexer(input)]
  ;[
  ['Name: Doe', [marked(['Name', null, 'Doe'])]],
  ['"(Sur)Name": Doe', [marked(['(Sur)Name', null, 'Doe'])]],
  ['Name: Doe Name: John', [
    marked(['Name', null, 'Doe']),
    marked(['Name', null, 'John'])
    ]],
  ['Name: Name: John', [
    marked(['Name', null, null]),
    marked(['Name', null, 'John'])
    ]],
  ['First Name: John', [marked(['First Name', null, 'John'])]],
  ['Name: Doe First Name: John', [
    marked(['Name', null, 'Doe']),
    marked(['First Name', null, 'John'])
    ]],
  ['First Name: John Name: Doe', [
    marked(['First Name', null, 'John']),
    marked(['Name', null, 'Doe'])
    ]],
  ['First Name: John First Name: Jane', [
    marked(['First Name', null, 'John']),
    marked(['First Name', null, 'Jane'])
    ]],
  ['Name: John Doe', [
    marked(['Name', null, 'John']),
    marked(['Doe'])
    ]],
  ['Name: "John Doe"', [marked(['Name', null, 'John Doe'])]],
  ['Doe Name: John', [marked(['Doe']), marked(['Name', null, 'John'])]],
  ['Name: =Doe', [['Name', '=', 'Doe']]],
  ['Name: =Doe Name: >John', [
    marked(['Name', '=', 'Doe']),
    marked(['Name', '>', 'John'])
    ]],
  ['First Name: =John First Name: =Jane', [
    marked(['First Name', '=', 'John']),
    marked(['First Name', '=', 'Jane'])
    ]],
  ['Name: John;Jane', [marked(['Name', null, ['John', 'Jane']])]],
  ['Name: John;', [marked(['Name', null, ['John']])]],
  ['Name: John;Jane Name: Doe', [
    marked(['Name', null, ['John', 'Jane']]),
    marked(['Name', null, 'Doe'])
    ]],
  ['Name: John; Name: Doe', [
    marked(['Name', null, ['John']]),
    marked(['Name', null, 'Doe'])
    ]],
  ['Name:', [marked(['Name', null, null])]],
  ['Name: =', [marked(['Name', '=', null])]],
  ['Name: =""', [marked(['Name', '=', ''])]],
  ['Name: = ""', [marked(['Name', '=', ''])]],
  ['Name: = Name: Doe', [
    marked(['Name', '=', null]),
    marked(['Name', null, 'Doe'])
    ]],
  ['Name: \\"foo\\"', [
    marked(['Name', null, '"foo"'])
    ]],
  ['Name: "" <', [
    marked(['Name', '', '<'])
    ]],
  ['Relation.Name: Test', [
    marked(['Relation.Name', null, 'Test']),
  ]],
  ].forEach(function(test) {
    const value = test[0]
    const result = test[1]
    const parsed = parser.group(udlex(String(value)))
    expect(parsed, 'group(udlex(' + JSON.stringify(value) + ')').toEqual(result)
    parsed.forEach(function(clause) {
      expect(Array.isArray(clause) && 'clause' in clause && clause.clause, JSON.stringify(clause)).toBe(true)
    })
  })
})

port('DomainParser.operatorize', () => {
  const parser = new DomainParser()
  const a = marked(['a', 'a', 'a'])
  const b = marked(['b', 'b', 'b'])
  const c = marked(['c', 'c', 'c'])
  const null_ = marked(['d', null, 'x'])
  const double_null_ = marked(['e', null, null])


  ;[
  [['a'], ['a']],
  [['a', '|', 'b'], [['OR', 'a', 'b']]],
  [['a', '|', 'b', '|', 'c'], [['OR', ['OR', 'a', 'b'], 'c']]],
  [['a', 'b', '|', 'c'], ['a', ['OR', 'b', 'c']]],
  [['a', '|', 'b', 'c'], [['OR', 'a', 'b'], 'c']],
  [['a', ['b', 'c']], ['a', ['b', 'c']]],
  [['a', ['b', 'c'], 'd'], ['a', ['b', 'c'], 'd']],
  [['a', '|', ['b', 'c']], [['OR', 'a', ['b', 'c']]]],
  [['a', '|', ['b', 'c'], 'd'],
    [['OR', 'a', ['b', 'c']], 'd']],
  [['a', ['b', 'c'], '|', 'd'],
    ['a', ['OR', ['b', 'c'], 'd']]],
  [['a', '|', ['b', '|', 'c']],
    [['OR', 'a', [['OR', 'b', 'c']]]]],
  [['|'], []],
  [['|', 'a'], ['a']],
  [['a', ['|', 'b']], ['a', ['b']]],
  [['a', '|', '|', 'b'], [['OR', 'a', 'b']]],
  [['|', '|', 'a'], ['a']],
  [['|', '|', 'a', 'b'], ['a', 'b']],
  [['|', '|', 'a', '|', 'b'], [['OR', 'a', 'b']]],
  [['a', ['b', '|', 'c']], ['a', [['OR', 'b', 'c']]]],
  [[a, [b, ['|'], c]], [a, [['OR', b, c]]]],
  [['a', ['b', '|']], ['a', [['OR', 'b']]]],
  [[null_], [null_]],
  [[null_, '|', double_null_], [['OR', null_, double_null_]]]
  ].forEach(function(test) {
    const value = test[0]
    const result = test[1]
    expect(parser.operatorize(value as Parameters<DomainParser['operatorize']>[0]), 'operatorize(' + JSON.stringify(value) + ')').toEqual(result)
  })
})

port('DomainParser.likify', () => {
  const parser = new DomainParser()

  ;[
    ['', '%'],
    ['foo', '%foo%'],
    ['foo%', 'foo%'],
    ['foo_bar', 'foo_bar'],
    ['foo\\%', '%foo\\%%'],
    ['foo\\_bar', '%foo\\_bar%'],
  ].forEach(function(test) {
    const value = test[0]
    const result = test[1]
    expect(parser.likify(String(value)), 'likify(' + JSON.stringify(value) + ')').toEqual(result)
  })
})

port('DomainParser.quote', () => {
  const parser = new DomainParser()

  ;[
  ['test', 'test'],
  ['foo bar', '"foo bar"'],
  ['"foo"', '\\"foo\\"'],
  ['foo\\bar', 'foo\\\\bar']
  ].forEach(function(test) {
    const value = test[0]
    const result = test[1]
    expect(parser.quote(value), 'quote(' + JSON.stringify(value) + ')').toEqual(result)
  })
})

port('DomainParser.split_target_value', () => {
  const parser = new DomainParser()

  const field: SearchField = {
    'type': 'reference',
    'selection': [
      ['spam', 'Spam'],
      ['ham', 'Ham'],
      ['e', 'Eggs']
    ]
  }

  const test_func = function(this: SearchField, test: unknown[]) {
    const value = test[0]
    const result = test[1]
    expect(parser.split_target_value(this, value), 'split_target_value(' + JSON.stringify(this) + ', ' +
        JSON.stringify(value) + ')').toEqual(result)
  }

  ;[
  ['Spam', [null, 'Spam']],
  ['foo', [null, 'foo']],
  ['Spam,', ['spam', '']],
  ['Ham,bar', ['ham', 'bar']],
  ['Eggs,foo', ['e', 'foo']]
  ].forEach(test_func, field)
})

port('DomainParser.convert_value', () => {
  const parser = new DomainParser()
  const context = {
    'date_format': '%Y-%m-%d',
  }


  const test_func = function(this: SearchField, test: unknown[]) {
    const value = test[0]
    const result = test[1]
    expect(parser.convert_value(this, value, context), 'convert_value(' + JSON.stringify(this) + ', ' +
      JSON.stringify(value) + ', ' + JSON.stringify(context) + ')').toBe(result)
  }

  const test_valueOf_func = function(this: SearchField, test: unknown[]) {
    const value = test[0]
    const result = test[1]
    expect(valueOf(parser.convert_value(this, value, context)), 'convert_value(' + JSON.stringify(this) + ', ' +
      JSON.stringify(value) + ', ' + JSON.stringify(context) + ')').toBe(valueOf(result))
  }

  let field: SearchField = {
    'type': 'boolean'
  }
  ;[
  ['Y', true],
  ['yes', true],
  ['t', true],
  ['1', true],
  ['N', false],
  ['False', false],
  ['no', false],
  ['0', false],
  [null, null],
  ].forEach(test_func, field)

  field = {
    'type': 'float'
  }
  ;[
  ['1', 1.0],
  ['1.5', 1.5],
  ['', null],
  ['test', null],
  [null, null]
  ].forEach(test_func, field)

  test_func.call({'type': 'float', 'factor': '100'}, ['42', 0.42])

  field = {
    'type': 'integer'
  }
  ;[
  ['1', 1],
  ['1.5', 1],
  ['', null],
  ['test', null],
  [null, null]
  ].forEach(test_func, field)

  test_func.call({'type': 'integer', 'factor': '2'}, ['6', 3])

  const test_func_numeric = function(this: SearchField, test: unknown[]) {
    let value = test[0]
    let result = test[1]
    value = parser.convert_value(this, value)
    if (value != null) {
      value = value.toString()
    }
    if (result != null) {
      result = result.toString()
    }
    expect(value, 'convert_value(' + JSON.stringify(this) + ', ' +
        JSON.stringify(test[0]) + ')').toBe(result)
  }

  field = {
    'type': 'numeric'
  }
  ;[
  ['1', new Decimal('1')],
  ['1.5', new Decimal('1.5')],
  ['', null],
  ['test', null],
  [null, null]
  ].forEach(test_func_numeric, field)

  test_func_numeric.call(
    {'type': 'numeric', 'factor': '5'},
    ['1', new Decimal('0.2')])

  field = {
    'type': 'selection',
    'selection': [
      ['male', 'Male'],
      ['female', 'Female']
    ]
  }
  const field_with_empty: SearchField = { ...field, selection: field.selection ?? [['', '']] }
  const tests = [
  ['Male', 'male'],
  ['male', 'male'],
  ['test', 'test'],
  [null, null],
  ['', '']
  ]
  tests.forEach(test_func, field)

  tests.forEach(test_func, field_with_empty)

  field = {
    'type': 'datetime',
    'format': '"%H:%M:%S"'
  }
  ;[
  ['2002-12-04', dateTime(2002, 11, 4)],
  ['2002-12-04 12:30:00', dateTime(2002, 11, 4, 12, 30)]
  ].forEach(test_valueOf_func, field)
  ;[
  ['test', null],
  [null, null]
  ].forEach(test_func, field)

  field = {
    'type': 'date'
  }
  ;[
  ['2002-12-04', date(2002, 11, 4)]
  ].forEach(test_valueOf_func, field)
  ;[
  ['test', null],
  [null, null]
  ].forEach(test_func, field)

  field = {
    'type': 'time',
    'format': '"%H:%M:%S"'
  }
  ;[
  ['12:30:00', time(12, 30, 0)],
  ].forEach(test_valueOf_func, field)
  ;[
  ['test', null],
  [null, null]
  ].forEach(test_func, field)

  field = {
    'type': 'timedelta'
  }
  ;[
  ['1d 2:00', duration(1, 2 * 60 * 60)],
  ['foo', duration()],
  ].forEach(test_valueOf_func, field)
  ;[
  [null, null]
  ].forEach(test_func, field)
})

port('DomainParser.parse_clause', () => {
  const parser = new DomainParser({
    'name': {
      'string': 'Name',
      'name': 'name',
      'type': 'char'
    },
    'integer': {
      'string': 'Integer',
      'name': 'integer',
      'type': 'integer'
    },
    'timestamp': {
      'name': 'timestamp',
      'string': 'Timestamp',
      'type': 'timestamp',
      'format': '"%H:%M:%S"',
    },
    'selection': {
      'string': 'Selection',
      'name': 'selection',
      'type': 'selection',
      'selection': [
        ['male', 'Male'],
        ['female', 'Female']
      ]
    },
    'multiselection': {
      'string': "MultiSelection",
      'type': 'multiselection',
      'selection': [
        ['foo', "Foo"],
        ['bar', "Bar"],
        ['baz', "Baz"],
      ],
    },
    'reference': {
      'string': 'Reference',
      'name': 'reference',
      'type': 'reference',
      'selection': [
        ['spam', 'Spam'],
        ['ham', 'Ham']
      ]
    },
    'many2one': {
      'string': "Many2One",
      'name': 'many2one',
      'type': 'many2one',
    },

    'relation': {
      'string': "Relation",
      'name': 'relation',
      'type': 'many2one',
      'relation_fields': {
        'name': {
          'string': "Name",
          'name': 'name',
          'type': 'char',
        },
        'm2o': {
          'string': "M2O",
          'name': 'm2o',
          'type': 'many2one',
          'relation_fields': {
            'foo': {
              'string': "Foo",
              'name': 'foo',
              'type': 'integer',
            },
          },
        },
      },
    },
  })
  ;[
  [[marked(['John'])], [['rec_name', 'ilike', '%John%']]],
  [[marked(['Name', null, null])], [['name', 'ilike', '%']]],
  [[marked(['Name', '', null])], [['name', 'ilike', '%']]],
  [[marked(['Name', '=', null])], [['name', '=', null]]],
  [[marked(['Name', '=', ''])], [['name', '=', '']]],
  [[marked(['Name', null, 'Doe'])], [['name', 'ilike', '%Doe%']]],
  [[marked(['Name', '!', 'Doe'])], [marked(['name', 'not ilike', '%Doe%'])]],
  [[marked(['Name', null, ['John', 'Jane']])],
    [marked(['name', 'in', ['John', 'Jane']])]],
  [[marked(['Name', '!', ['John', 'Jane']])],
    [marked(['name', 'not in', ['John', 'Jane']])]],
  [[marked(['Selection', null, null])], [marked(['selection', '=', null])]],
  [[marked(['Selection', null, ''])], [marked(['selection', '=', ''])]],
  [[marked(['Selection', null, ['Male', 'Female']])],
    [marked(['selection', 'in', ['male', 'female']])]],
  [[marked(['MultiSelection', null, null])],
    [marked(['multiselection', '=', null])]],
  [[marked(['MultiSelection', null, ''])],
    [marked(['multiselection', 'in', ['']])]],
  [[marked(['MultiSelection', '=', ''])],
    [marked(['multiselection', '=', ['']])]],
  [[marked(['MultiSelection', '!', ''])],
    [marked(['multiselection', 'not in', ['']])]],
  [[marked(['MultiSelection', '!=', ''])],
    [marked(['multiselection', '!=', ['']])]],
  [[marked(['MultiSelection', null, ['Foo', 'Bar']])],
    [marked(['multiselection', 'in', ['foo', 'bar']])]],
  [[marked(['MultiSelection', '=', ['Foo', 'Bar']])],
    [marked(['multiselection', '=', ['foo', 'bar']])]],
  [[marked(['MultiSelection', '!', ['Foo', 'Bar']])],
    [marked(['multiselection', 'not in', ['foo', 'bar']])]],
  [[marked(['MultiSelection', '!=', ['Foo', 'Bar']])],
    [marked(['multiselection', '!=', ['foo', 'bar']])]],
  [[marked(['Integer', null, null])], [marked(['integer', '=', null])]],
  [[marked(['Integer', null, '3..5'])], [[
    marked(['integer', '>=', 3]),
    marked(['integer', '<=', 5])
    ]]],
  [[marked(['Timestamp', null, null])], [marked(['timestamp', '=', null])]],
  [[marked(['Reference', null, 'foo'])],
    [marked(['reference', 'ilike', '%foo%'])]],
  [[marked(['Reference', null, 'Spam'])],
    [marked(['reference', 'ilike', '%spam%'])]],
  [[marked(['Reference', null, 'Spam,bar'])], [
    marked(['reference.rec_name', 'ilike', '%bar%', 'spam'])
    ]],
  [[marked(['Reference', null, 'Spam,'])], [
    marked(['reference.rec_name', 'ilike', '%', 'spam'])
    ]],
  [[marked(['Reference', null, ['foo', 'bar']])], [
    marked(['reference', 'in', ['foo', 'bar']])
    ]],
  [['OR', marked(['Name', null, 'John']), marked(['Name', null, 'Jane'])],
    ['OR', marked(['name', 'ilike', '%John%']),
      marked(['name', 'ilike', '%Jane%'])
    ]],
  [[marked(['Many2One', null, 'John'])],
    [['many2one.rec_name', 'ilike', '%John%']]],
  [[marked(['Many2One', null, ['John', 'Jane']])],
    [['many2one.rec_name', 'in', ['John', 'Jane']]]],
  [[marked(['Many2One', '=', null])], [['many2one', '=', null]]],
  [[marked(['Many2One', '=', ''])], [['many2one', '=', null]]],
  [[[marked(['John'])]], [[['rec_name', 'ilike', '%John%']]]],
  [[marked(['Relation', null, 'John'])],
    [['relation.rec_name', 'ilike', '%John%']]],
  [[marked(['Relation.Name', null, "Test"])],
    [['relation.name', 'ilike', "%Test%"]]],
  [[marked(['Relation.M2O', null, "Foo"])],
    [['relation.m2o.rec_name', 'ilike', "%Foo%"]]],
  [[marked(['Relation.M2O.Foo', null, "42"])],
    [['relation.m2o.foo', '=', 42]]],
  [[marked(['OR'])], [['rec_name', 'ilike', "%OR%"]]],
  [[marked(['AND'])], [['rec_name', 'ilike', "%AND%"]]],
  ].forEach(function(test) {

    const value = test[0]
    const result = test[1]
    expect(parser.parse_clause(value as Parameters<DomainParser['parse_clause']>[0]), 'parse_clause(' + JSON.stringify(value) + ')').toEqual(result)
  })

  let clause = parser.parse_clause([marked(
    ['Timestamp', '=', formatDate('%x', date(2002, 12, 4))])])
  expect((clause[0] as DomainLeaf[]).length).toBe(2)
  let [ , operator, value] = (clause[0] as DomainLeaf[])[0]
  expect(operator).toBe('>=')
  expect(valueOf(value)).toBe(valueOf(dateTime(2002, 12, 4)))
  ;[ , operator, value] = (clause[0] as DomainLeaf[])[1]
  expect(operator).toBe('<')
  expect(valueOf(value)).toBe(valueOf(dateTime(2002, 12, 5)))

  clause = parser.parse_clause([marked(
    ['Timestamp', '=',
      formatDateTime('%x %X', dateTime(2002, 12, 4, 12, 30))])])
  ;[ , operator, value] = clause[0] as DomainLeaf
  expect(operator).toBe('=')
  expect(valueOf(value)).toBe(valueOf(dateTime(2002, 12, 4, 12, 30)))

  clause = parser.parse_clause([marked(
    ['Timestamp', null, [
          `${formatDate('%x', date(2002, 12, 4))}`,
          `${formatDate('%x', date(2002, 12, 5))}`,
          ] as string[]])])
  ;[ , operator, value] = clause[0] as DomainLeaf
  expect(operator).toBe('in')
  expect(valueOf((value as DateTime[])[0])).toBe(valueOf(dateTime(2002, 12, 4)))
  expect(valueOf((value as DateTime[])[1])).toBe(valueOf(dateTime(2002, 12, 5)))
})

port('DomainParser.format_value', () => {
  const parser = new DomainParser()
  const context = {
    'date_format': '%Y-%m-%d',
  }

  const test_func = function(this: SearchField, test: unknown[]) {
    const value = test[0]
    const result = test[1]
    expect(parser.format_value(this, value, null, context), 'format_value(' + JSON.stringify(this) + ', ' +
      JSON.stringify(value) + ', null, ' + JSON.stringify(context) +
      ')').toBe(result)
  }

  let field: SearchField = {
    'type': 'boolean'
  }
  ;[
  [true, 'True'],
  [false, 'False'],
  [null, '']
  ].forEach(test_func, field)

  field = {
    'type': 'integer'
  }
  ;[
  [1, '1'],
  [1.5, '1'],
  [0, '0'],
  [0.0, '0'],
  [false, ''],
  [null, '']
  ].forEach(test_func, field)

  test_func.call({'type': 'integer', 'factor': '2'}, [3, '6'])

  field = {
    'type': 'float'
  }
  ;[
  [1, '1'],
  [1.5, '1.5'],
  [1.50, '1.5'],
  [150.79, '150.79'],
  [0, '0'],
  [0.0, '0'],
  [false, ''],
  [null, ''],
  [1e-12, '0.000000000001'],
  [1.0579e-10, '0.00000000010579'],
  ].forEach(test_func, field)

  test_func.call({'type': 'float', 'factor': '100'}, [0.42, '42'])

  field = {
    'type': 'numeric'
  }
  ;[
  [new Decimal('1'), '1'],
  [new Decimal('1.5'), '1.5'],
  [new Decimal('1.50'), '1.5'],
  [new Decimal('150.79'), '150.79'],
  [new Decimal('0'), '0'],
  [new Decimal('0.0'), '0'],
  [false, ''],
  [null, '']

  ].forEach(test_func, field)

  test_func.call(
    {'type': 'numeric', 'factor': '5'},
    [new Decimal('0.2'), '1'])

  field = {
    'type': 'selection',
    'selection': [
      ['male', 'Male'],
      ['female', 'Female']
      ]
  }
  ;[
  ['male', 'Male'],
  ['test', 'test'],
  [false, ''],
  [null, '']
  ].forEach(test_func, field)

  field = {
    'type': 'datetime',
    'format': '"%H:%M:%S"'
  }
  const field_with_empty: SearchField = { ...field, selection: field.selection ?? [['', '']] }
  const tests = [
  [date(2002, 11, 4), '2002-12-04'],
  [dateTime(2002, 11, 4), '2002-12-04'],
  [dateTime(2002, 11, 4, 12, 30), '"2002-12-04 12:30:00"'],
  [false, ''],
  [null, '']
  ]
  tests.forEach(test_func, field)
  tests.forEach(test_func, field_with_empty)

  field = {
    'type': 'date'
  }
  ;[
  [date(2002, 11, 4), '2002-12-04'],
  [false, ''],
  [null, '']
  ].forEach(test_func, field)

  field = {
    'type': 'time',
    'format': '"%H:%M:%S"'
  }
  ;[
  [time(12, 30, 0), '"12:30:00"'],
  [false, ''],
  [null, '']
  ].forEach(test_func, field)

  field = {
    'type': 'timedelta'
  }
  ;[
  [duration(1, 2 * 60 * 60), '"1d 02:00"'],
  [duration(), ''],
  ['', '']
  ].forEach(test_func, field)
})

port('DomainParser.stringable', () => {
  const parser = new DomainParser({
    'name': {
      'string': 'Name',
      'type': 'char',
    },
    'multiselection': {
      'string': "MultiSelection",
      'type': 'multiselection',
      'selection': [
        ['foo', "Foo"],
        ['bar', "Bar"],
        ['baz', "Baz"],
      ],
    },
    'relation': {
      'string': 'Relation',
      'type': 'many2one',
      'relation_fields': {
        'name': {
          'string': "Name",
          'type': 'char',
        },
      },
    },
    'relations': {
      'string': 'Relations',
      'type': 'many2many',
    },
  })
  const valid: DomainLeaf = ['name', '=', 'Doe']
  const invalid: DomainLeaf = ['surname', '=', 'John']
  expect(parser.stringable([])).toBe(true)
  expect(parser.stringable([[]])).toBe(true)
  expect(parser.stringable([valid])).toBe(true)
  expect(parser.stringable([invalid])).toBe(false)

  expect(parser.stringable(['AND', valid])).toBe(true)
  expect(parser.stringable(['AND', valid, invalid])).toBe(false)
  expect(parser.stringable([[valid]])).toBe(true)
  expect(parser.stringable([[valid], [invalid]])).toBe(false)
  expect(parser.stringable([['multiselection', '=', null]])).toBe(true)
  expect(parser.stringable([['multiselection', '=', '']])).toBe(true)
  expect(parser.stringable([['multiselection', '=', 'foo']])).toBe(false)
  expect(parser.stringable([['multiselection', '=', ['foo']]])).toBe(true)
  expect(parser.stringable([['relation', '=', null]])).toBe(true)
  expect(parser.stringable([['relation', '=', 'Foo']])).toBe(true)
  expect(parser.stringable([['relation.rec_name', '=', 'Foo']])).toBe(true)
  expect(parser.stringable([['relation', '=', 1]])).toBe(false)
  expect(parser.stringable([['relations', '=', 'Foo']])).toBe(true)
  expect(parser.stringable([['relations', '=', null]])).toBe(true)
  expect(parser.stringable([['relations', 'in', ['Foo']]])).toBe(true)
  expect(parser.stringable([['relations', 'in', [42]]])).toBe(false)
  expect(parser.stringable([['relation.name', '=', "Foo"]])).toBe(true)
})

port('DomainParser.string', () => {
  const parser = new DomainParser({
    'name': {
      'string': 'Name',
      'type': 'char'
    },
    'surname': {
      'string': '(Sur)Name',
      'type': 'char'
    },
    'date': {
      'string': 'Date',
      'type': 'date'
    },
    'selection': {
      'string': 'Selection',
      'type': 'selection',
      'selection': [
        ['male', 'Male'],
        ['femal', 'Femal']
      ]
    },
    'multiselection': {
      'string': "MultiSelection",
      'type': 'multiselection',
      'selection': [
        ['foo', "Foo"],
        ['bar', "Bar"],
        ['baz', "Baz"],
      ],
    },
    'reference': {
      'string': 'Reference',
      'type': 'reference',
      'selection': [
        ['spam', 'Spam'],
        ['ham', 'Ham']
      ]
    },
    'many2one': {
      'string': "Many2One",
      'name': 'many2one',
      'type': 'many2one',
      'relation_fields': {
        'name': {
          'string': "Name",
          'type': 'char',
        },
        'rec_name': {
          'string': "Record Name",
          'type': 'char',
        },
      },
    },
  })

  ;[
  [[['name', '=', 'Doe']], 'Name: =Doe'],
  [[['name', '=', null]], 'Name: ='],
  [[['name', '=', '']], 'Name: =""'],
  [[['name', 'ilike', '%']], 'Name: '],
  [[['name', 'ilike', '%Doe%']], 'Name: Doe'],
  [[['name', 'ilike', '%<%']], 'Name: "" "<"'],
  [[['name', 'ilike', 'Doe']], 'Name: =Doe'],
  [[['name', 'ilike', 'Doe%']], 'Name: Doe%'],
  [[['name', 'ilike', 'Doe\\%']], 'Name: =Doe%'],
  [[['name', 'not ilike', '%Doe%']], 'Name: !Doe'],
  [[['name', 'in', ['John', 'Jane']]], 'Name: John;Jane'],
  [[['name', 'in', ['John', '']]], 'Name: John;""'],
  [[['name', 'in', ['John']]], 'Name: =John'],
  [[['name', 'not in', ['John', 'Jane']]], 'Name: !John;Jane'],
  [[['name', 'not in', ['John']]], 'Name: !=John'],
  [[
    ['name', 'ilike', '%Doe%'],
    ['name', 'ilike', '%Jane%']
    ], 'Name: Doe Name: Jane'],
  [['AND',
    ['name', 'ilike', '%Doe%'],
    ['name', 'ilike', '%Jane%']
    ], 'Name: Doe Name: Jane'],
  [['OR',

    ['name', 'ilike', '%Doe%'],
    ['name', 'ilike', '%Jane%']
    ], 'Name: Doe | Name: Jane'],
  [[
    ['name', 'ilike', '%Doe%'],
    ['OR',
      ['name', 'ilike', '%John%'],
      ['name', 'ilike', '%Jane%']
      ]
    ], 'Name: Doe (Name: John | Name: Jane)'],
  [[], ''],
  [[['surname', 'ilike', '%Doe%']], '"(Sur)Name": Doe'],
  //[[['date', '>=', new Date(2012, 10, 24)]], 'Date: >=10/24/2012'],
  [[['selection', '=', '']], 'Selection: '],
  [[['selection', '=', null]], 'Selection: '],
  [[['selection', '!=', '']], 'Selection: !""'],
  [[['selection', '=', 'male']], 'Selection: Male'],
  [[['selection', '!=', 'male']], 'Selection: !Male'],
  [[['multiselection', '=', null]], "MultiSelection: ="],
  [[['multiselection', '=', '']], "MultiSelection: ="],
  [[['multiselection', '!=', '']], "MultiSelection: !="],
  [[['multiselection', '=', ['foo']]], "MultiSelection: =Foo"],
  [[['multiselection', '!=', ['foo']]], "MultiSelection: !=Foo"],
  [[['multiselection', '=', ['foo', 'bar']]], "MultiSelection: =Foo;Bar"],
  [[['multiselection', '!=', ['foo', 'bar']]], "MultiSelection: !=Foo;Bar"],
  [[['multiselection', 'in', ['foo']]], "MultiSelection: Foo"],
  [[['multiselection', 'not in', ['foo']]], "MultiSelection: !Foo"],
  [[['multiselection', 'in', ['foo', 'bar']]], "MultiSelection: Foo;Bar"],
  [[['multiselection', 'not in', ['foo', 'bar']]], "MultiSelection: !Foo;Bar"],
  [[['reference', 'ilike', '%foo%']], 'Reference: foo'],
  [[['reference', 'ilike', '%bar%', 'spam']], 'Reference: Spam,bar'],
  [[['reference.rec_name', '=', null, 'spam']], 'Reference: =Spam,'],
  [[['reference', 'in', ['foo', 'bar']]], 'Reference: foo;bar'],
  [[['many2one', 'ilike', '%John%']], 'Many2One: John'],
  [[['many2one.rec_name', 'in', ['John', 'Jane']]], 'Many2One: John;Jane'],
  [[['many2one.rec_name', '=', 'John']], 'Many2One: =John'],
  [[['many2one.rec_name', '=', '']], '"Many2One.Record Name": =""'],
  [[['many2one.rec_name', '=', null]], '"Many2One.Record Name": ='],
  [[['many2one.name', 'ilike', '%Foo%']], 'Many2One.Name: Foo'],
  ].forEach(function(test) {
    const value = test[0]
    const result = test[1]
    expect(parser.string(value as Domain), 'string(' + JSON.stringify(value) + ')').toBe(result)
  })
})

port('DomainParser.contains_without_diacritics', () => {
  const parser = new DomainParser()
  for (const [main, sub, expected] of [
    ["Café au lait", "cafe", true],
    ["Café au lait", "café", true],
    ["Café au lait", "lait", true],
    ["Café au lait", "the", false],
    ["Héllò Wörld", "hello", true],
    ["Héllò Wörld", "world", true],
    ["Héllò Wörld", "hallo", false],
  ]) {
    expect(parser.contains_without_diacritics(String(main), String(sub)), 'contains_without_diacritics('
      + JSON.stringify(main) + ',' + JSON.stringify(sub) + ')').toBe(expected)
  }

})

port('DomainParser.complete_value', () => {
  const parser = new DomainParser()
  let field: SearchField

  const test_func = function(this: SearchField, test: unknown[]) {
    const value = test[0]
    const result = test[1]
    expect(parser.complete_value(this, value), 'complete_value(' + JSON.stringify(this) +
          ', ' + JSON.stringify(value) + ')').toEqual(result)
  }

  field = {
    'type': 'boolean',
  }
  ;[
    [null, [true, false]],
    [true, [false]],
    [false, [true]],
  ].forEach(test_func, field)

  field = {
    'type': 'selection',
    'selection': [
      ['male', 'Male'],
      ['female', 'Female'],
      ],
  }
  ;[
    ['f', ['female']],
    ['test', []],
    ['', ['male', 'female']],
    [null, ['male', 'female']],
    [['male', 'f'], [['male', 'female']]],
    [['male', null], [['male', 'male'], ['male', 'female']]],
  ].forEach(test_func, field)

  field = {

    'type': 'selection',
    'selection': [
      ['male', 'Male'],
      ['female', 'Female'],
      ['', ''],
      ],
  }
  ;[
    ['f', ['female']],
    ['test', []],
    ['', ['male', 'female', '']],
    [null, ['male', 'female', '']],
    [['male', 'f'], [['male', 'female']]],
  ].forEach(test_func, field)

  field = {
    'type': 'reference',
    'selection': [
      ['spam', 'Spam'],
      ['ham', 'Ham'],
      ['', ''],
    ]
  }
  ;[
    ['s', ['%spam%']],
    ['test', []],
    ['', ['%spam%', '%ham%', '%']],
    [null, ['%spam%', '%ham%', '%']],
    [['spam', 'h'], [['spam', 'ham']]],
  ].forEach(test_func, field)

})

port('DomainParser.completion', () => {
  let parser = new DomainParser({
    'name': {
      'string': 'Name',
      'name': 'name',
      'type': 'char'
    }
  })

  ;[
  ['Nam', ["Name: "]],
  ['Name:', ['Name: ']],
  ['Name: foo', []],
  ['Name: !=', []],
  ['Name: !=foo', []],
  ['', ["Name: "]],
  [' ', ["", "Name: "]],
  ["Name: foo |", ["Name: foo"]],
  ['Name: foo (Name: foo | N', ["Name: foo (Name: foo | Name: "]],
  ].forEach(function(test) {
    const value = test[0]
    const expected = test[1]
    expect(parser.completion(String(value)), 'completion(' + value + ')').toEqual(expected)
  })

  parser = new DomainParser({
    'relation': {
      'name': 'relation',
      'string': "Relation",
      'type': 'many2one',
      'relation_fields': {
        'name': {
          'name': 'name',
          'string': "Name",
          'type': 'char',
        },
      },
    },
  })
  expect(parser.completion('Relatio')).toEqual(["Relation: ", "Relation.Name: "])

  parser = new DomainParser({
    'name': {
      'string': "Active",
      'name': 'active',
      'type': 'boolean',
    },
  })
  expect(parser.completion("Act")).toEqual(["Active: "])
  expect(parser.completion("Active:")).toEqual(["Active: ", "Active: True", "Active: False"])
  expect(parser.completion("Active: t")).toEqual(["Active: True", "Active: False"])
  expect(parser.completion("Active: f")).toEqual(["Active: False", "Active: True"])
})

test('search lexing handles quotes, escapes, and incomplete input', () => {
  const parser = new DomainParser({ name: { string: 'Name', type: 'char' } })
  expect([...new DomainLexer(String.raw`Name: "a\"b";""`)]).toEqual(['Name', ':', 'a"b', ';', ''])
  expect([...new DomainLexer(' \t\n')]).toEqual([])
  expect(parser.parse('')).toEqual([])
  expect(parser.parse('Name: "two words')).toEqual([['name', 'ilike', '%two words%']])
  expect(() => [...new DomainLexer('"unfinished')]).toThrow('no closing quotation')
  expect(() => parser.parse('Name: trailing\\')).toThrow('no escaped character')
})

test('localized search converts and formats boolean, numeric, date, and reference values', async () => {
  const locale = await loadLocale('fr')
  const clock = fixedClock(new Date(2024, 6, 2, 13, 14, 15).valueOf())
  const parser = new DomainParser({
    active: { string: 'Actif', type: 'boolean' },
    amount: { string: 'Montant', type: 'float' },
    date: { string: 'Date', type: 'date' },
    origin: { string: 'Origine', type: 'reference', selection: [['sale.sale', 'Vente']] },
  }, {}, { locale, clock, localeDateFormat: '%d/%m/%Y' })
  const input = 'Actif: Vrai Montant: 1\u202f234,5 Origine: Vente,abc'
  const domain = parser.parse(input)
  expect(domain).toEqual([['active', '=', true], ['amount', '=', 1234.5],
    ['origin.rec_name', 'ilike', '%abc%', 'sale.sale']])
  expect(parser.string(domain)).toBe(input)
  expect(parser.completion('Actif: o')).toEqual(['Actif: Vrai', 'Actif: Faux'])
  expect(parser.completion('Date:')).toEqual(['Date: ', 'Date: 02/07/2024'])
  expect(parser.parse('Montant: inconnu')).toEqual([['amount', '=', null]])
})
