/**
 * Unit tests for the BASIC V2 token table (Requirement 2).
 */
import { describe, expect, it } from 'vitest'
import {
  KEYWORDS_BY_FIRST_CHAR,
  KEYWORD_BY_BYTE,
  PI_TEXT,
  TOKEN_TABLE,
  placeholder,
} from '../src/tokens'

/** The keyword list from Req 2.1, in byte order starting at `$80`. */
const EXPECTED_KEYWORDS = [
  'END',
  'FOR',
  'NEXT',
  'DATA',
  'INPUT#',
  'INPUT',
  'DIM',
  'READ',
  'LET',
  'GOTO',
  'RUN',
  'IF',
  'RESTORE',
  'GOSUB',
  'RETURN',
  'REM',
  'STOP',
  'ON',
  'WAIT',
  'LOAD',
  'SAVE',
  'VERIFY',
  'DEF',
  'POKE',
  'PRINT#',
  'PRINT',
  'CONT',
  'LIST',
  'CLR',
  'CMD',
  'SYS',
  'OPEN',
  'CLOSE',
  'GET',
  'NEW',
  'TAB(',
  'TO',
  'FN',
  'SPC(',
  'THEN',
  'NOT',
  'STEP',
  '+',
  '-',
  '*',
  '/',
  '^',
  'AND',
  'OR',
  '>',
  '=',
  '<',
  'SGN',
  'INT',
  'ABS',
  'USR',
  'FRE',
  'POS',
  'SQR',
  'RND',
  'LOG',
  'EXP',
  'COS',
  'SIN',
  'TAN',
  'ATN',
  'PEEK',
  'LEN',
  'STR$',
  'VAL',
  'ASC',
  'CHR$',
  'LEFT$',
  'RIGHT$',
  'MID$',
  'GO',
]

describe('TOKEN_TABLE', () => {
  it('has exactly 76 entries', () => {
    expect(TOKEN_TABLE).toHaveLength(76)
  })

  it('covers bytes $80-$CB in ascending, contiguous order', () => {
    TOKEN_TABLE.forEach((entry, i) => {
      expect(entry.byte).toBe(0x80 + i)
    })
    expect(TOKEN_TABLE[0]?.byte).toBe(0x80)
    expect(TOKEN_TABLE[TOKEN_TABLE.length - 1]?.byte).toBe(0xcb)
  })

  it('repeats no keyword spelling', () => {
    const spellings = TOKEN_TABLE.map(entry => entry.text)
    expect(new Set(spellings).size).toBe(spellings.length)
  })

  it('matches the Req 2.1 keyword list byte for byte', () => {
    expect(EXPECTED_KEYWORDS).toHaveLength(76)
    expect(TOKEN_TABLE.map(entry => entry.text)).toEqual(EXPECTED_KEYWORDS)
  })

  it.each([
    [0x80, 'END'],
    [0x84, 'INPUT#'],
    [0x85, 'INPUT'],
    [0x89, 'GOTO'],
    [0x99, 'PRINT'],
    [0xa3, 'TAB('],
    [0xa4, 'TO'],
    [0xaa, '+'],
    [0xb2, '='],
    [0xc4, 'STR$'],
    [0xcb, 'GO'],
  ])('maps byte %i to %s', (byte, text) => {
    expect(TOKEN_TABLE.find(entry => entry.byte === byte)?.text).toBe(text)
  })

  it('orders longer spellings before their prefixes so first match is the ROM choice', () => {
    const indexOf = (text: string) =>
      TOKEN_TABLE.findIndex(entry => entry.text === text)
    expect(indexOf('INPUT#')).toBeLessThan(indexOf('INPUT'))
    expect(indexOf('PRINT#')).toBeLessThan(indexOf('PRINT'))
    expect(indexOf('GOTO')).toBeLessThan(indexOf('GO'))
    expect(indexOf('GOSUB')).toBeLessThan(indexOf('GO'))
  })

  it('uses only uppercase letters and the listed punctuation in spellings', () => {
    for (const entry of TOKEN_TABLE) {
      expect(entry.text).toMatch(/^(?:[A-Z]+[#($]?|[-+*/^><=])$/)
    }
  })

  it('is frozen, including each entry', () => {
    expect(Object.isFrozen(TOKEN_TABLE)).toBe(true)
    for (const entry of TOKEN_TABLE) {
      expect(Object.isFrozen(entry)).toBe(true)
    }
  })

  it('does not contain the pi token $FF', () => {
    expect(TOKEN_TABLE.some(entry => entry.byte === 0xff)).toBe(false)
    expect(TOKEN_TABLE.some(entry => entry.text === PI_TEXT)).toBe(false)
  })
})

describe('PI_TEXT', () => {
  it('is the single character U+03C0', () => {
    expect(PI_TEXT).toBe('\u03C0')
    expect(PI_TEXT).toHaveLength(1)
    expect(PI_TEXT.codePointAt(0)).toBe(0x03c0)
  })
})

describe('placeholder', () => {
  it('renders $CC as {$CC}', () => {
    expect(placeholder(0xcc)).toBe('{$CC}')
  })

  it('uses two-digit uppercase hex', () => {
    expect(placeholder(0xfe)).toBe('{$FE}')
    expect(placeholder(0x8a)).toBe('{$8A}')
    expect(placeholder(0x05)).toBe('{$05}')
  })

  it('renders every byte $CC-$FE as {$XX}', () => {
    for (let byte = 0xcc; byte <= 0xfe; byte++) {
      expect(placeholder(byte)).toMatch(/^\{\$[0-9A-F]{2}\}$/)
      expect(Number.parseInt(placeholder(byte).slice(2, 4), 16)).toBe(byte)
    }
  })
})

describe('KEYWORD_BY_BYTE', () => {
  it('has one entry per table entry and agrees with TOKEN_TABLE', () => {
    expect(KEYWORD_BY_BYTE.size).toBe(TOKEN_TABLE.length)
    for (const entry of TOKEN_TABLE) {
      expect(KEYWORD_BY_BYTE.get(entry.byte)).toBe(entry.text)
    }
  })

  it('has no entry outside $80-$CB', () => {
    expect(KEYWORD_BY_BYTE.has(0x7f)).toBe(false)
    expect(KEYWORD_BY_BYTE.has(0xcc)).toBe(false)
    expect(KEYWORD_BY_BYTE.has(0xff)).toBe(false)
  })
})

describe('KEYWORDS_BY_FIRST_CHAR', () => {
  it('buckets every table entry exactly once, under its first character', () => {
    const bucketed = [...KEYWORDS_BY_FIRST_CHAR.entries()].flatMap(
      ([firstChar, bucket]) =>
        bucket.map(entry => {
          expect(entry.text.charCodeAt(0)).toBe(firstChar)
          return entry
        }),
    )
    expect(bucketed).toHaveLength(TOKEN_TABLE.length)
    expect(new Set(bucketed)).toEqual(new Set(TOKEN_TABLE))
  })

  it('keeps ascending byte order within each bucket', () => {
    for (const bucket of KEYWORDS_BY_FIRST_CHAR.values()) {
      const bytes = bucket.map(entry => entry.byte)
      expect(bytes).toEqual([...bytes].sort((a, b) => a - b))
    }
  })

  it('matches the table order filtered by first character', () => {
    for (const [firstChar, bucket] of KEYWORDS_BY_FIRST_CHAR) {
      const expected = TOKEN_TABLE.filter(
        entry => entry.text.charCodeAt(0) === firstChar,
      )
      expect(bucket).toEqual(expected)
    }
  })

  it('puts INPUT# before INPUT and GOTO, GOSUB before GO in their buckets', () => {
    const texts = (ch: string) =>
      (KEYWORDS_BY_FIRST_CHAR.get(ch.charCodeAt(0)) ?? []).map(
        entry => entry.text,
      )
    expect(texts('I')).toEqual(['INPUT#', 'INPUT', 'IF', 'INT'])
    expect(texts('G')).toEqual(['GOTO', 'GOSUB', 'GET', 'GO'])
  })
})
