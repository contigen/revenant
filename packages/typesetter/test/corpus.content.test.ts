/**
 * Content checks for the Corpus_Program `corpus/game.bas` (Req 12.1, 12.2,
 * 12.3, 12.4, 12.6). The program is read from the repository; no program
 * text is repeated here (Req 15.5).
 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { TOKEN_TABLE, crunch, lintOk } from '@revenant/core'
import {
  TYPED_LIMIT,
  isListingCanonical,
  parseProgram,
  typedLine,
  type ProgramLine,
} from '../src/program.ts'

const CORPUS = new URL('../../../corpus/game.bas', import.meta.url)
/** The title the program prints first (also the corpus page title). */
const TITLE = 'SEANCE'

const lines: ProgramLine[] = parseProgram(readFileSync(CORPUS, 'latin1'))

/** Token byte of a keyword, from core's table. */
function token(keyword: string): number {
  const entry = TOKEN_TABLE.find(e => e.text === keyword)
  if (entry === undefined) throw new Error(`no token for ${keyword}`)
  return entry.byte
}

/** True when some line crunches to a body holding the keyword's token. */
function usesKeyword(keyword: string): boolean {
  const byte = token(keyword)
  return lines.some(l => crunch(l.text).includes(byte))
}

/** The number lists of the DATA lines, split on commas. */
const dataLists: string[][] = lines
  .filter(l => l.text.startsWith('DATA'))
  .map(l => l.text.slice('DATA'.length).trim().split(','))

describe('corpus/game.bas content', () => {
  it('parses as a Valid_Program of 26 to 34 lines (Req 12.1, 12.2)', () => {
    expect(lines.length).toBeGreaterThanOrEqual(26)
    expect(lines.length).toBeLessThanOrEqual(34)
  })

  it('has every line lint clean (Req 12.6)', () => {
    const dirty = lines.filter(l => !lintOk(l.text)).map(typedLine)
    expect(dirty).toEqual([])
  })

  it('keeps every Typed_Line within the Typed_Limit (Req 12.2)', () => {
    const long = lines.filter(l => typedLine(l).length > TYPED_LIMIT)
    expect(long.map(typedLine)).toEqual([])
  })

  it('has every line Listing_Canonical, with no text starting with a digit or ending with a space (Req 12.2)', () => {
    for (const l of lines) {
      expect(isListingCanonical(l.text), typedLine(l)).toBe(true)
      expect(l.text, typedLine(l)).not.toMatch(/^[0-9]|[ ]$/)
    }
  })

  it('uses only uppercase MVP_Charset and none of \\ ^ _ [ ] (Req 12.2, 12.4)', () => {
    for (const l of lines) {
      expect(l.text, typedLine(l)).toMatch(/^[\x20-\x5f]*$/)
      expect(l.text, typedLine(l)).not.toMatch(/[\\^_[\]]/)
    }
  })

  it('contains the required constructs (Req 12.3)', () => {
    expect(
      lines.some(l => new RegExp(`^PRINT\\b[^"]*"${TITLE}`).test(l.text)),
      'a title printed with PRINT',
    ).toBe(true)
    for (const keyword of ['FOR', 'NEXT', 'IF', 'THEN', 'GOSUB', 'RETURN'])
      expect(usesKeyword(keyword), keyword).toBe(true)
    expect(
      lines.some(l => /"[^"]*[^" ] +[^" ][^"]*"/.test(l.text)),
      'a string literal with spaces inside the quotes',
    ).toBe(true)
  })

  it('has at least 3 DATA lines of 8 to 10 numbers (Req 12.3)', () => {
    expect(dataLists.length).toBeGreaterThanOrEqual(3)
    for (const list of dataLists) {
      expect(list.length).toBeGreaterThanOrEqual(8)
      expect(list.length).toBeLessThanOrEqual(10)
      for (const item of list) expect(item).toMatch(/^[0-9]+$/)
    }
  })

  it('holds each of the digits 0, 1, 5 and 8 at least 5 times in its DATA (Req 12.3)', () => {
    const digits = dataLists.flat().join('')
    for (const d of ['0', '1', '5', '8']) {
      const count = digits.split('').filter(c => c === d).length
      expect(count, `digit ${d}`).toBeGreaterThanOrEqual(5)
    }
  })
})
