/**
 * Example tests for the listing-line parser (Req 9.1, 9.2, 9.4, 9.5).
 * Properties live in `properties/p20-*` and `properties/p21-*`.
 *
 * Unless stated otherwise every case uses code alphabet `ABCD` and code
 * length 2, matching the Req 9.4 examples.
 */
import { describe, expect, it } from 'vitest'
import { ListingParserConfigError, parseListingLine } from '../src/listing'

const ALPHABET = 'ABCD'
const LENGTH = 2

const parse = (raw: string) => parseListingLine(raw, ALPHABET, LENGTH)

describe('parseListingLine: accepted lines (Req 9.1, 9.4)', () => {
  it('treats only the final token as the code: `10 GOTO AB CD`', () => {
    expect(parse('10 GOTO AB CD')).toStrictEqual({ lineNo: 10, text: 'GOTO AB', code: 'CD' })
  })

  it('returns empty text for exactly two tokens: `10 AB`', () => {
    expect(parse('10 AB')).toStrictEqual({ lineNo: 10, text: '', code: 'AB' })
  })

  it('accepts leading zeros in the line number: `00010 …` yields 10', () => {
    expect(parse('00010 PRINT AB')).toStrictEqual({ lineNo: 10, text: 'PRINT', code: 'AB' })
  })

  it('accepts line numbers 0 and 63999', () => {
    expect(parse('0 X AB')).toStrictEqual({ lineNo: 0, text: 'X', code: 'AB' })
    expect(parse('63999 X AB')).toStrictEqual({ lineNo: 63999, text: 'X', code: 'AB' })
  })

  it('splits on tabs as well as spaces', () => {
    expect(parse('10\tPRINT\tX\tAB')).toStrictEqual({ lineNo: 10, text: 'PRINT\tX', code: 'AB' })
  })

  it('trims leading and trailing space, tab, CR and LF', () => {
    expect(parse(' \t 10 PRINT AB \t\r\n')).toStrictEqual({ lineNo: 10, text: 'PRINT', code: 'AB' })
    expect(parse('\r\n10 PRINT AB\n')).toStrictEqual({ lineNo: 10, text: 'PRINT', code: 'AB' })
  })

  it('preserves interior space and tab runs in text verbatim', () => {
    expect(parse(' 00010\tGOTO  AB CD\r\n')).toStrictEqual({ lineNo: 10, text: 'GOTO  AB', code: 'CD' })
    expect(parse('10   PRINT "A    B" \t X     AB')).toStrictEqual({
      lineNo: 10,
      text: 'PRINT "A    B" \t X',
      code: 'AB',
    })
  })

  it('returns no `confidence` key', () => {
    const result = parse('10 PRINT AB')
    expect(result).not.toBeNull()
    expect(Object.keys(result!).sort()).toStrictEqual(['code', 'lineNo', 'text'])
    expect(result).not.toHaveProperty('confidence')
  })
})

describe('parseListingLine: rejected lines return null (Req 9.2, 9.4)', () => {
  it('rejects a final token with a character outside the alphabet: `10 PRINT AB X1`', () => {
    expect(parse('10 PRINT AB X1')).toBeNull()
  })

  it('rejects line numbers above 63999: `64000 X AB`', () => {
    expect(parse('64000 X AB')).toBeNull()
    expect(parse('64000 PRINT AB')).toBeNull()
  })

  it('rejects a first token with 6 digits, even with value in range', () => {
    expect(parse('000010 X AB')).toBeNull()
    expect(parse('100000 X AB')).toBeNull()
  })

  it('rejects a non-digit first token', () => {
    expect(parse('X10 PRINT AB')).toBeNull()
    expect(parse('1O PRINT AB')).toBeNull()
    expect(parse('+10 PRINT AB')).toBeNull()
    expect(parse('PRINT AB')).toBeNull()
  })

  it('rejects a CR or LF inside the trimmed line', () => {
    expect(parse('10 PRINT\rX AB')).toBeNull()
    expect(parse('10 PRINT\nX AB')).toBeNull()
    expect(parse('10 PRINT\r\nX AB')).toBeNull()
  })

  it('rejects a wrong-case code (case-sensitive alphabet)', () => {
    expect(parse('10 PRINT ab')).toBeNull()
    expect(parse('10 PRINT Ab')).toBeNull()
  })

  it('rejects a code of the wrong length', () => {
    expect(parse('10 PRINT A')).toBeNull()
    expect(parse('10 PRINT ABC')).toBeNull()
  })

  it('rejects empty and whitespace-only lines', () => {
    expect(parse('')).toBeNull()
    expect(parse('   ')).toBeNull()
    expect(parse(' \t\r\n ')).toBeNull()
  })

  it('rejects a single token', () => {
    expect(parse('10')).toBeNull()
    expect(parse('  10  ')).toBeNull()
  })
})

describe('parseListingLine: invalid configuration throws (Req 9.5)', () => {
  const captureError = (fn: () => unknown): unknown => {
    try {
      fn()
    } catch (e) {
      return e
    }
    return undefined
  }

  it('throws ListingParserConfigError `empty-alphabet` for an empty alphabet', () => {
    const err = captureError(() => parseListingLine('10 AB', '', LENGTH))
    expect(err).toBeInstanceOf(ListingParserConfigError)
    expect((err as ListingParserConfigError).kind).toBe('empty-alphabet')
  })

  it.each([0, 9, 1.5, Number.NaN, -1, Number.POSITIVE_INFINITY])(
    'throws ListingParserConfigError `bad-code-length` for code length %s',
    (len) => {
      const err = captureError(() => parseListingLine('10 AB', ALPHABET, len))
      expect(err).toBeInstanceOf(ListingParserConfigError)
      expect((err as ListingParserConfigError).kind).toBe('bad-code-length')
    },
  )

  it('throws even when the raw line would otherwise return null', () => {
    expect(() => parseListingLine('', '', LENGTH)).toThrow(ListingParserConfigError)
    expect(() => parseListingLine('', ALPHABET, 0)).toThrow(ListingParserConfigError)
  })

  it('accepts code lengths 1 and 8', () => {
    expect(parseListingLine('10 X A', ALPHABET, 1)).toStrictEqual({ lineNo: 10, text: 'X', code: 'A' })
    expect(parseListingLine('10 X ABCDABCD', ALPHABET, 8)).toStrictEqual({
      lineNo: 10,
      text: 'X',
      code: 'ABCDABCD',
    })
  })
})
