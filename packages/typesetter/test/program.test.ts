/**
 * Example and edge tests for the Program_File parser, printer and validator
 * (Req 4.2, 4.11, 4.12, 5.1, 11.12, 15.4).
 */
import { describe, expect, it } from 'vitest'
import {
  TYPED_LIMIT,
  TypesetInputError,
  formatProgram,
  isListingCanonical,
  parseProgram,
  typedLine,
  type TypesetInputErrorKind,
} from '../src/program.ts'

/** Runs `parseProgram` and returns the TypesetInputError it must throw. */
function thrown(source: string): TypesetInputError {
  try {
    parseProgram(source)
  } catch (error) {
    if (error instanceof TypesetInputError) return error
    throw error
  }
  throw new Error('parseProgram did not throw')
}

/** Builds a Program_File from typed lines, LF-terminated. */
function file(...lines: string[]): string {
  return lines.map(l => `${l}\n`).join('')
}

const GOOD = 'PRINT"HI"'

describe('parseProgram: valid input', () => {
  it('returns one Program_Line per text line, in order', () => {
    expect(parseProgram(file(`10 ${GOOD}`, '20 GOTO 10'))).toEqual([
      { lineNo: 10, text: GOOD },
      { lineNo: 20, text: 'GOTO 10' },
    ])
  })

  it('accepts CRLF terminators, mixed with LF', () => {
    const lf = parseProgram(`10 ${GOOD}\n20 END\n`)
    expect(parseProgram(`10 ${GOOD}\r\n20 END\r\n`)).toEqual(lf)
    expect(parseProgram(`10 ${GOOD}\r\n20 END\n`)).toEqual(lf)
  })

  it('makes the final terminator optional', () => {
    expect(parseProgram(`10 ${GOOD}\n20 END`)).toEqual(
      parseProgram(`10 ${GOOD}\n20 END\n`),
    )
    expect(parseProgram(`0 END\r\n`)).toEqual([{ lineNo: 0, text: 'END' }])
  })

  it('keeps interior spacing, `?` inside quotes, and a typed line of exactly 79', () => {
    const quoted = 'PRINT "WHO?  ME"'
    expect(parseProgram(`5 ${quoted}`)).toEqual([{ lineNo: 5, text: quoted }])
    const longest = `63999 ${'A'.repeat(TYPED_LIMIT - 6)}`
    expect(longest).toHaveLength(TYPED_LIMIT)
    expect(parseProgram(longest)[0]?.lineNo).toBe(63999)
  })
})

describe('parseProgram: one example per TypesetInputError kind', () => {
  const cases: [TypesetInputErrorKind, string, number][] = [
    ['empty-program', '', 1],
    ['syntax', file('10 END', '', '20 END'), 2],
    ['syntax', file('10 END', '010 END'), 2],
    ['syntax', file('10END'), 1],
    ['syntax', file('123456 END'), 1],
    ['syntax', file('END'), 1],
    ['empty-text', file('10 END', '20'), 2],
    ['empty-text', file('20 '), 1],
    ['line-number-range', file('64000 END'), 1],
    ['line-order', file('20 END', '20 END'), 2],
    ['line-order', file('20 END', '10 END'), 2],
    ['leading-space', file('10  END'), 1],
    ['leading-digit', file('10 5END'), 1],
    ['trailing-space', file('10 END '), 1],
    ['too-long', `1 ${'A'.repeat(TYPED_LIMIT - 1)}`, 1],
    ['not-canonical', file('10 ?"HI"'), 1],
  ]
  it.each(cases)('%s: %j at source line %i', (kind, source, sourceLine) => {
    const error = thrown(source)
    expect(error.kind).toBe(kind)
    expect(error.sourceLine).toBe(sourceLine)
    expect(error.message).toContain(`${sourceLine}`)
    expect(error.message).toContain(kind)
    expect(error.message).toContain(error.description)
  })

  it('charset: reports the 1-based column and the code point', () => {
    const error = thrown(file('10 END', '20 print'))
    expect(error.kind).toBe('charset')
    expect(error.sourceLine).toBe(2)
    expect(error.column).toBe(4)
    expect(error.codePoint).toBe(0x70)
    expect(error.message).toContain('U+0070')
  })

  it('charset: a lone CR inside a line is not a terminator', () => {
    const error = thrown('10 END\rX\n')
    expect(error.kind).toBe('charset')
    expect(error.column).toBe(7)
    expect(error.codePoint).toBe(0x0d)
  })

  it('too-long: states the length and the limit', () => {
    const error = thrown(`10 ${'A'.repeat(TYPED_LIMIT)}`)
    expect(error.kind).toBe('too-long')
    expect(error.description).toContain(`${TYPED_LIMIT + 3}`)
    expect(error.description).toContain(`${TYPED_LIMIT}`)
  })

  it('not-canonical: names `?` as the likely abbreviation', () => {
    expect(thrown(file('10 ?"HI"')).description).toContain('?')
  })

  it('records the BASIC line number once it is known', () => {
    expect(thrown(file('10 END', '30 END ')).lineNo).toBe(30)
    expect(thrown(file('10 END', 'END')).lineNo).toBeUndefined()
  })
})

describe('parseProgram: fixed check order (Req 4.11)', () => {
  it('reports the earlier check when one line has two defects', () => {
    // Leading space and trailing space: leading-space is checked first.
    expect(thrown(file('10  END ')).kind).toBe('leading-space')
    // Out of order and too long: line-order is checked first.
    expect(thrown(file('20 END', `10 ${'A'.repeat(TYPED_LIMIT)}`)).kind).toBe(
      'line-order',
    )
    // Lowercase and not canonical: charset is checked first.
    expect(thrown(file('10 ?a')).kind).toBe('charset')
  })

  it('reports the first invalid line in file order', () => {
    const error = thrown(file('10 END', '20 END ', '30 ?'))
    expect(error.sourceLine).toBe(2)
    expect(error.kind).toBe('trailing-space')
  })
})

describe('Latin-1 input (Req 11.12)', () => {
  it('reports a byte above $7E at its own column', () => {
    // The command decodes one character per byte; parseProgram takes the string.
    const bytes = Uint8Array.from([0x31, 0x30, 0x20, 0x41, 0xe9, 0x42, 0x0a])
    const error = thrown(Buffer.from(bytes).toString('latin1'))
    expect(error.kind).toBe('charset')
    expect(error.column).toBe(5)
    expect(error.codePoint).toBe(0xe9)
  })
})

describe('printer and helpers', () => {
  it('typedLine joins the line number and text with one space', () => {
    expect(typedLine({ lineNo: 10, text: GOOD })).toBe(`10 ${GOOD}`)
    expect(typedLine({ lineNo: 7, text: '' })).toBe('7')
  })

  it('formatProgram writes each Typed_Line plus one LF', () => {
    expect(formatProgram([])).toBe('')
    expect(
      formatProgram([
        { lineNo: 10, text: GOOD },
        { lineNo: 20, text: 'END' },
      ]),
    ).toBe(`10 ${GOOD}\n20 END\n`)
  })

  it('isListingCanonical rejects `?` outside quotes and non-MVP text', () => {
    expect(isListingCanonical('PRINT"?"')).toBe(true)
    expect(isListingCanonical('REM ?')).toBe(true)
    expect(isListingCanonical('?"HI"')).toBe(false)
    expect(isListingCanonical('print')).toBe(false)
  })
})
