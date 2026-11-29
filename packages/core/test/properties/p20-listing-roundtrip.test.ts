// Feature: basic-core, Property 20: Listing-parser round trip
//
// For all ListingLines with a `code` of the chosen length over the chosen
// alphabet and `text` with no leading/trailing or doubled whitespace,
// formatting `${lineNo} ${text} ${code}` and parsing it back yields a
// ListingLine with equal `lineNo`, `text`, and `code`.
//
// **Validates: Requirements 9.1**
// - 9.1: a trimmed line splitting into at least two tokens, whose first token
//   is 1–5 ASCII digits with value 0–63999 and whose final token is a valid
//   code token, parses to `lineNo` = the first token's decimal value (leading
//   zeros allowed), `code` = the final token, `text` = the exact substring
//   from the second token through the second-to-last token with interior
//   runs of spaces preserved verbatim, and no `confidence` field.
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { parseListingLine } from '../../src/listing'

/** Printable ASCII other than space: `!` (0x21) through `~` (0x7E). */
const printableNonSpace = fc.integer({ min: 0x21, max: 0x7e }).map((c) => String.fromCharCode(c))

/** A non-empty code alphabet of distinct printable non-space characters. */
const alphabet = fc
  .uniqueArray(printableNonSpace, { minLength: 1, maxLength: 20 })
  .map((chars) => chars.join(''))

/** Alphabet, code length 1–8, and a code of that length over the alphabet. */
const codeSetup = fc
  .tuple(alphabet, fc.integer({ min: 1, max: 8 }))
  .chain(([alpha, codeLength]) =>
    fc
      .array(fc.constantFrom(...alpha), { minLength: codeLength, maxLength: codeLength })
      .map((chars) => ({ alpha, codeLength, code: chars.join('') })),
  )

/** Line number 0–63999 written with 0+ leading zeros, at most 5 digits total. */
const lineNumber = fc
  .integer({ min: 0, max: 63999 })
  .chain((lineNo) =>
    fc
      .integer({ min: String(lineNo).length, max: 5 })
      .map((width) => ({ lineNo, lineNoText: String(lineNo).padStart(width, '0') })),
  )

/** A text token: 1–10 characters, none of them space, tab, CR or LF. */
const textToken = fc
  .array(printableNonSpace, { minLength: 1, maxLength: 10 })
  .map((chars) => chars.join(''))

/** 0–6 text tokens joined by single spaces (no leading/trailing/doubled whitespace). */
const singleSpacedText = fc.array(textToken, { maxLength: 6 }).map((tokens) => tokens.join(' '))

/** 2–6 text tokens joined by runs of 1–4 spaces. */
const multiSpacedText = fc
  .array(fc.tuple(textToken, fc.integer({ min: 1, max: 4 })), { minLength: 2, maxLength: 6 })
  .map((parts) =>
    parts.map(([token, gap], i) => (i === 0 ? token : ' '.repeat(gap) + token)).join(''),
  )

function format(lineNoText: string, text: string, code: string): string {
  return text === '' ? `${lineNoText} ${code}` : `${lineNoText} ${text} ${code}`
}

function checkRoundTrip(
  { lineNo, lineNoText }: { lineNo: number; lineNoText: string },
  text: string,
  { alpha, codeLength, code }: { alpha: string; codeLength: number; code: string },
): void {
  const parsed = parseListingLine(format(lineNoText, text, code), alpha, codeLength)
  expect(parsed).toStrictEqual({ lineNo, text, code })
  expect(parsed !== null && 'confidence' in parsed).toBe(false)
}

describe('Property 20: listing-parser round trip', () => {
  it('format then parse returns equal lineNo, text and code with no confidence', () => {
    fc.assert(fc.property(lineNumber, singleSpacedText, codeSetup, checkRoundTrip), {
      numRuns: 500,
    })
  })

  it('preserves interior runs of spaces in text verbatim', () => {
    fc.assert(fc.property(lineNumber, multiSpacedText, codeSetup, checkRoundTrip), {
      numRuns: 500,
    })
  })
})
