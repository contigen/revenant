// Feature: repair-loop, Property 9: Split round trip.
// For all lines with a line number 0-63999, an MVP_Charset text with no
// leading or trailing space, and a Code_Length code of Code_Alphabet letters,
// splitting `formatRawLine` of the line (with extra spaces or tabs added
// between tokens and at both ends and any letters lowercased) yields a
// Reading whose line number, text and code equal the line.
//
// **Validates: Requirements 4.1, 4.2, 4.8**
// - 4.1: the Reading splits into line-number, text and code positions, and
//   each position records the raw index of its character.
// - 4.2: the Text_Field keeps its inner spaces exactly as read.
// - 4.8: the round trip itself.
//
// Texts are drawn both over the whole MVP_Charset (spaces and quotation marks
// weighted up, empty text included) and from the shared BASIC statement
// templates. All text is generated; none is a magazine listing.
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { computeC64Proofreader2 as dialect } from '@revenant/dialects'
import {
  codeLength,
  formatRawLine,
  splitRawLine,
  type Position,
} from '../../src/split.ts'
import { programText, type TruthLine } from '../arbitraries.ts'

const NUM_RUNS = 300

/** MVP_Charset ($20-$5F) as single characters. */
const MVP_CHARS: string[] = Array.from({ length: 0x5f - 0x20 + 1 }, (_, i) =>
  String.fromCharCode(0x20 + i),
)

/** MVP_Charset text with no leading or trailing space; may be empty. */
const mvpText: fc.Arbitrary<string> = fc
  .string({
    unit: fc.oneof(
      { weight: 6, arbitrary: fc.constantFrom(...MVP_CHARS) },
      { weight: 2, arbitrary: fc.constant(' ') },
      { weight: 1, arbitrary: fc.constant('"') },
    ),
    maxLength: 60,
  })
  .map(text => text.trim())

/** A line: line number, text and a Code_Length code over the Code_Alphabet. */
const line: fc.Arbitrary<TruthLine> = fc.record({
  lineNo: fc.oneof(
    fc.integer({ min: 0, max: 63999 }),
    fc.constantFrom(0, 9, 10, 9999, 10000, 63999),
  ),
  text: fc.oneof(mvpText, programText),
  code: fc
    .array(fc.constantFrom(...dialect.codeAlphabet), {
      minLength: codeLength(dialect),
      maxLength: codeLength(dialect),
    })
    .map(letters => letters.join('')),
})

/** Extra whitespace: zero or more spaces and tabs. */
const extra: fc.Arbitrary<string> = fc.string({
  unit: fc.constantFrom(' ', '\t'),
  maxLength: 4,
})

/** One flag per character: lowercase it when it is a letter. */
const lowerMask: fc.Arbitrary<boolean[]> = fc.array(fc.boolean(), {
  maxLength: 80,
})

/**
 * `formatRawLine(truth)` with `before` after the line number's separator,
 * `after` before the code, `lead`/`trail` at the ends, and the letters
 * picked by `mask` lowercased.
 */
function misspace(
  truth: TruthLine,
  lead: string,
  before: string,
  after: string,
  trail: string,
  mask: readonly boolean[],
): string {
  const formatted = formatRawLine(truth)
  const lineNoEnd = String(truth.lineNo).length + 1
  const codeStart = formatted.length - truth.code.length
  // When the text is empty both insertion points are the same separator.
  const spaced =
    lineNoEnd === codeStart
      ? `${formatted.slice(0, lineNoEnd)}${before}${after}${formatted.slice(codeStart)}`
      : `${formatted.slice(0, lineNoEnd)}${before}${formatted.slice(lineNoEnd, codeStart)}${after}${formatted.slice(codeStart)}`
  const cased = spaced
    .split('')
    .map((ch, i) => (mask[i] === true && ch >= 'A' && ch <= 'Z' ? ch.toLowerCase() : ch))
    .join('')
  return `${lead}${cased}${trail}`
}

const readOf = (positions: readonly Position[]): string =>
  positions.map(p => p.read).join('')

describe('Property 9: Split round trip', () => {
  it('splitting a re-spaced, lowercased formatRawLine yields the line', () => {
    fc.assert(
      fc.property(
        line,
        extra,
        extra,
        extra,
        extra,
        lowerMask,
        (truth, lead, before, after, trail, mask) => {
          const rawText = misspace(truth, lead, before, after, trail, mask)
          const result = splitRawLine({ text: rawText }, dialect)
          expect(result.ok).toBe(true)
          if (!result.ok) return
          const { reading } = result

          // Req 4.8: line number, text and code equal the line.
          expect(readOf(reading.lineNoPositions)).toBe(String(truth.lineNo))
          expect(readOf(reading.textPositions)).toBe(truth.text)
          expect(readOf(reading.codePositions)).toBe(truth.code)

          // Req 4.2: the Text_Field keeps its spaces exactly.
          expect(reading.textSpacing).toBe(truth.text)

          // Req 4.1: each position records its kind and the raw index of a
          // character that normalises to its `read`.
          const all = [
            ...reading.lineNoPositions.map(p => ['lineNo', p] as const),
            ...reading.textPositions.map(p => ['text', p] as const),
            ...reading.codePositions.map(p => ['code', p] as const),
          ]
          let previous = -1
          for (const [kind, p] of all) {
            expect(p.kind).toBe(kind)
            expect(p.rawIndex).toBeGreaterThan(previous)
            previous = p.rawIndex
            const rawChar = rawText.charAt(p.rawIndex)
            const normalised = /\s/.test(rawChar) ? ' ' : rawChar.toUpperCase()
            expect(normalised).toBe(p.read)
          }
        },
      ),
      { numRuns: NUM_RUNS },
    )
  })
})
